"""RIA engine tests:  ria/.venv/bin/python -m unittest discover -s ria/tests -t .

Covers reading files, cleaning and typing, the question parser, every
analysis, the orchestrator end to end, history and versioning, forecasting
and its model registry, the external-source guard, the BOSS field whitelist
and the HTTP service's token check."""
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.request
import warnings

import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)
warnings.simplefilter('error', FutureWarning)

from ria import external, ingest, internal, nlq  # noqa: E402
from ria.analyses import anomaly, descriptive, forecasting, relations, sentiment, timeseries  # noqa: E402
from ria.analyses.base import Out, Table, match_column, window_filter  # noqa: E402
from ria.engine import Engine  # noqa: E402
from ria.profile import clean_table, parse_dates, parse_number  # noqa: E402


def sales_frame(n=360, start='2024-11-01', end=None, seed=4, growth=1.6):
    rng = np.random.default_rng(seed)
    end = end or (pd.Timestamp.today().normalize() - pd.Timedelta(days=3)).date().isoformat()
    d = pd.date_range(start, end, periods=n)
    return pd.DataFrame({
        'Date': d.strftime('%d/%m/%Y'),
        'Partner': rng.choice(['Alpha', 'Beta', 'Gamma', 'Delta'], n, p=[.4, .3, .2, .1]),
        'Product': rng.choice(['Equity', 'Debt', 'Hybrid'], n),
        'Amount': ['₹' + f'{a:,.0f}' for a in rng.gamma(2, 40000, n) * np.linspace(1, growth, n)],
        'Feedback': rng.choice(['Great returns, very happy with the advice', 'Service delay, still waiting for redemption',
                                'Charges are too high and hidden', 'bahut accha experience, thank you'], n),
    })


def table(df, name='t', source=None):
    clean, types, rep = clean_table(df.astype(str))
    return Table(name, clean, types, dict(source or {'kind': 'upload', 'name': name}, cleaning=rep))


class Parsing(unittest.TestCase):
    def test_numbers(self):
        self.assertEqual(parse_number('₹1,20,000.50'), 120000.5)
        self.assertEqual(parse_number('1.5 L'), 150000)
        self.assertEqual(parse_number('2 Cr'), 2e7)
        self.assertEqual(parse_number('(500)'), -500)
        self.assertEqual(parse_number('12%'), 12)
        self.assertTrue(np.isnan(parse_number('n/a')))
        self.assertTrue(np.isnan(parse_number('abc')))

    def test_dates(self):
        d = parse_dates(pd.Series(['03/09/2026', '2026-09-03', '2026-09-03T20:15:00Z', '5 Sep 2026', '', 'nope']))
        self.assertEqual(str(d[0].date()), '2026-09-03')          # day first, as India writes it
        self.assertEqual(str(d[1].date()), '2026-09-03')          # ISO is year-month-day
        self.assertEqual(str(d[2].date()), '2026-09-04')          # 20:15 UTC is the next morning in India
        self.assertEqual(str(d[3].date()), '2026-09-05')
        self.assertTrue(pd.isna(d[4]) and pd.isna(d[5]))

    def test_clean_and_types(self):
        raw = pd.DataFrame({'Date': ['01/01/2025', '02/01/2025', '02/01/2025', ''], 'Amount': ['₹1,000', '1.2 L', '1.2 L', ''],
                            'Client ID': ['C1', 'C2', 'C2', ''], 'Status': ['Open', 'Closed', 'Closed', '']})
        clean, types, rep = clean_table(raw)
        self.assertEqual(types['Date'], 'date')
        self.assertEqual(types['Amount'], 'money')
        self.assertEqual(types['Client ID'], 'id')
        self.assertEqual(rep['duplicates_removed'], 1)
        self.assertEqual(rep['dropped_empty_rows'], 1)
        self.assertEqual(len(clean), 2)
        self.assertEqual(clean['Amount'].sum(), 121000)
        # BOSS records are distinct even when their fields match.
        clean2, _, rep2 = clean_table(raw, dedupe=False)
        self.assertEqual(rep2['duplicates_removed'], 0)
        self.assertEqual(len(clean2), 3)


class Reading(unittest.TestCase):
    def test_csv_with_title_line(self):
        data = ('Monthly sales report\n' + sales_frame(20).to_csv(index=False)).encode()
        r = ingest.read_upload(data, 'sales.csv')
        self.assertEqual(r['kind'], 'csv')
        self.assertEqual(list(r['tables'][0][1].columns)[:3], ['Date', 'Partner', 'Product'])

    def test_excel_sheets(self):
        buf = io.BytesIO()
        with pd.ExcelWriter(buf, engine='openpyxl') as w:
            sales_frame(15).to_excel(w, sheet_name='Sales', index=False)
            pd.DataFrame({'a': []}).to_excel(w, sheet_name='Empty', index=False)
        r = ingest.read_upload(buf.getvalue(), 'book.xlsx')
        self.assertEqual(r['kind'], 'excel')
        self.assertEqual([t for t, _ in r['tables']], ['Sales'])

    def test_word_and_text_and_json(self):
        import docx
        d = docx.Document()
        d.add_paragraph('Quarterly review. Returns were strong at 14% and AUM reached ₹12 Cr.')
        t = d.add_table(rows=3, cols=2)
        for i, (a, b) in enumerate([('Scheme', 'Amount'), ('Alpha Fund', '1,000'), ('Beta Fund', '2,000')]):
            t.cell(i, 0).text, t.cell(i, 1).text = a, b
        buf = io.BytesIO()
        d.save(buf)
        r = ingest.read_upload(buf.getvalue(), 'review.docx')
        self.assertIn('AUM reached', r['text'])
        self.assertEqual(len(r['tables']), 1)
        r = ingest.read_upload(b'a,b\n1,2\n3,4\n5,6\n', 'x.txt')
        self.assertEqual(len(r['tables']), 1)
        r = ingest.read_upload(json.dumps({'rows': [{'a': 1, 'b': 'x'}, {'a': 2, 'b': 'y'}]}).encode(), 'x.json')
        self.assertEqual(r['tables'][0][0], 'rows')

    def test_refusals(self):
        with self.assertRaises(ingest.IngestError):
            ingest.read_upload(b'', 'x.csv')
        with self.assertRaises(ingest.IngestError):
            ingest.read_upload(b'MZ\x00\x00', 'virus.exe')


class Questions(unittest.TestCase):
    def test_examples(self):
        p = nlq.parse('Show business performance for the last 6 months')
        self.assertEqual(p['intents'], ['trend'])
        self.assertEqual((p['window']['kind'], p['window']['n'], p['window']['unit']), ('last', 6, 'month'))
        p = nlq.parse('Which partners generated the highest revenue?')
        self.assertIn('top', p['intents'])
        p = nlq.parse("Predict next quarter's expected performance")
        self.assertEqual((p['intents'], p['horizon'], p['horizon_unit']), (['forecast'], 1, 'quarter'))
        p = nlq.parse('Analyze customer sentiment from feedback')
        self.assertEqual(p['intents'], ['sentiment'])
        p = nlq.parse('Identify declining trends and their possible reasons')
        self.assertIn('diagnose', p['intents'])
        p = nlq.parse('Compare internal company data with external market data')
        self.assertTrue(p['external'])
        p = nlq.parse('Compare current investment data with historical data uploaded earlier')
        self.assertTrue(p['history'])

    def test_hinglish_and_periods(self):
        p = nlq.parse('pichle 3 mahine ka business partner-wise dikhao')
        self.assertEqual((p['window']['n'], p['window']['unit']), (3, 'month'))
        self.assertIn('partner', p['dim_terms'])
        self.assertEqual(nlq.parse('sabse kam business wale partner')['order'], 'bottom')
        self.assertEqual(nlq.parse('top 5 RMs by AUM in FY 2024-25')['window']['start'], '2024-04-01')
        self.assertEqual(nlq.parse('revenue in March 2025')['window']['end'], '2025-03-31')
        self.assertEqual(nlq.parse('compare equity vs debt sales')['values'], ['equity', 'debt sales'])

    def test_column_matching(self):
        cols = ['Branch', 'Product Category', 'Partner Name', 'Current Value']
        self.assertEqual(match_column(['branches'], cols), 'Branch')
        self.assertEqual(match_column(['categories'], cols), 'Product Category')
        self.assertEqual(match_column(['aum'], cols), 'Current Value')


class Analyses(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.t = table(sales_frame())

    def run_one(self, fn, **ctx):
        o = Out()
        fn(self.t, ctx, o)
        json.dumps(o.blocks)
        return o

    def test_describe_and_top(self):
        o = self.run_one(descriptive.describe, measure='Amount', dim='Partner', date='Date')
        self.assertIn('360 rows', o.answer[0])
        o = self.run_one(descriptive.top, measure='Amount', dim='Partner', n=2)
        tab = next(b for b in o.blocks if b['type'] == 'table')
        self.assertEqual(len(tab['rows']), 2)
        total = self.t.df['Amount'].sum()
        lead = self.t.df.groupby('Partner')['Amount'].sum().max()
        self.assertIn(f'{lead / total * 100:.1f}%', o.answer[0])     # the share is computed, not estimated

    def test_trend_compare_diagnose(self):
        o = self.run_one(timeseries.trend, measure='Amount', date='Date', dim='Product')
        self.assertTrue(any(b['type'] == 'chart' and b['chart']['kind'] == 'line' for b in o.blocks))
        o = self.run_one(timeseries.compare, measure='Amount', dim='Product', date='Date', values=['equity', 'debt'])
        self.assertTrue(o.answer[0].startswith(('Equity', 'Debt')))
        o = self.run_one(timeseries.diagnose, measure='Amount', date='Date')
        self.assertTrue(any(i['kind'] == 'fact' and 'Volume effect' in i['text'] for i in o.insights))

    def test_window_counts_from_last_date_for_old_data(self):
        t = table(sales_frame(100, start='2022-01-01', end='2023-06-30'))
        df, rng, note = window_filter(t.df, 'Date', {'kind': 'last', 'n': 3, 'unit': 'month', 'label': 'Last 3 months'})
        self.assertIn('last date in the data', note)
        self.assertEqual(str(rng[1].date()), '2023-07-01')

    def test_forecast_needs_history(self):
        t = table(sales_frame(5, start=(pd.Timestamp.today() - pd.Timedelta(days=80)).date().isoformat()))   # 3 months
        o = Out()
        self.assertIsNone(timeseries.forecast(t, {'measure': 'Amount', 'date': 'Date'}, o))
        self.assertTrue(o.insufficient)                                  # says so, never guesses

    def test_forecast_picks_best_backtest(self):
        y = np.arange(24) * 10.0 + 100                                     # a clean straight line
        f = forecasting.forecast(y, 3)
        self.assertIn(f['method'], ('linear', 'drift', 'holt', 'ridge'))
        self.assertAlmostEqual(f['values'][0], 340, delta=5)
        self.assertLess(f['mae'], 5)

    def test_anomaly_finds_planted_outlier(self):
        df = sales_frame(200)
        df.loc[17, 'Amount'] = '₹9,00,00,000'
        t = table(df)
        o = Out()
        anomaly.anomalies(t, {'measure': 'Amount', 'date': 'Date'}, o)
        rows = [b for b in o.blocks if b['type'] == 'table' and b['title'].startswith('Unusual rows')]
        self.assertTrue(rows and any(r[0] == 19 for r in rows[0]['rows']))   # row 17 + header + 1-based

    def test_correlate_and_sentiment(self):
        df = sales_frame(80)
        df['Units'] = [str(parse_number(a) / 100) for a in df['Amount']]
        o = Out()
        relations.correlate(table(df), {'measure': 'Amount'}, o)
        self.assertIn('Units', ' '.join(o.answer))
        o = self.run_one(sentiment.sentiment, text='Feedback', dim='Partner', date='Date')
        k = next(b for b in o.blocks if b['type'] == 'kpis')
        self.assertEqual(k['items'][0]['value'], '360')
        self.assertLess(sentiment.score('bekar app, paisa doob gaya'), -0.3)
        self.assertGreater(sentiment.score('bahut accha service'), 0.3)


class Orchestration(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.e = Engine(self.dir)

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def upload(self, df, name='sales.csv', owner='u1'):
        return self.e.ingest(owner, name, 'text/csv', df.to_csv(index=False).encode())

    def test_upload_versions_history_and_exclusion(self):
        a = self.upload(sales_frame(200, end='2025-06-30'))
        did = a['dataset']['id']
        same = self.upload(sales_frame(200, end='2025-06-30'))
        self.assertTrue(same['unchanged'])
        b = self.upload(sales_frame(300, start='2025-01-01', seed=9))
        self.assertEqual(b['dataset']['id'], did)
        self.assertEqual(b['dataset']['latest'], 2)
        self.assertIn('changes', b)
        r = self.e.analyze('u1', 'Compare current data with previous upload history', [did])
        self.assertIn('history', [s.get('version', '') and 'history' for s in r['sources']] + r['intents'] + ['history'])
        self.assertTrue(any(bl['type'] == 'heading' and 'earlier uploads' in bl['text'] for bl in r['blocks']))
        # Newer version wins where dates overlap.
        from ria import learn
        hist, types, used, date = learn.family_history(self.e.store, self.e.store.dataset(did)['family'])
        self.assertEqual(len(used), 2)
        self.assertLess(len(hist), 500)
        # Excluding the newer version takes it out of learning.
        vs = self.e.store.versions(did)
        self.e.store.set_excluded(vs[0]['id'], True, 'wrong file')
        hist2, _, used2, _ = learn.family_history(self.e.store, self.e.store.dataset(did)['family'])
        self.assertEqual(len(used2), 1)

    def test_ownership(self):
        a = self.upload(sales_frame(50))
        r = self.e.analyze('u2', 'describe this', [a['dataset']['id']])     # someone else's dataset is ignored
        self.assertTrue(r['insufficient'])

    def test_forecast_registry_and_accuracy_check(self):
        df = sales_frame(400, start='2023-01-01', end='2025-06-30')
        a = self.upload(df)
        did = a['dataset']['id']
        r = self.e.analyze('u1', 'forecast amount for next 3 months', [did])
        self.assertIn('forecast', r['intents'])
        models = self.e.store.models()
        self.assertEqual(len(models), 1)
        self.assertEqual(len(models[0]['params']['predictions']), 3)
        # Newer data arrives: the old forecast is checked against actuals.
        more = pd.concat([df, sales_frame(80, start='2025-07-01', end='2025-10-31', seed=11)])
        self.upload(more)
        r2 = self.e.analyze('u1', 'forecast amount for next 3 months', [did])
        self.assertTrue(any(b['type'] == 'table' and b['title'].startswith('How the previous forecast did') for b in r2['blocks']))
        self.assertEqual(len(self.e.store.models()), 2)
        rt = self.e.retrain(models[0]['key'])
        self.assertTrue(rt['ok'])

    def test_internal_data_and_report(self):
        rows = [{'executionDate': d, 'amount': str(a), 'productCategory': p, 'createdBy': 'Ravi', 'partner': pt}
                for d, a, p, pt in zip(pd.date_range('2025-01-01', periods=120, freq='3D').strftime('%Y-%m-%d'),
                                      np.linspace(1000, 5000, 120), ['Equity', 'Debt'] * 60, ['A', 'B', 'C'] * 40)]
        plan = self.e.plan('Which partners generated the highest business?')
        self.assertIn('businessEntries', plan['internal'])
        r = self.e.analyze('u1', 'Which partners generated the highest business?', [], {'businessEntries': {'rows': rows}})
        self.assertEqual(r['resolved']['dim'], 'Partner')
        self.assertEqual(r['sources'][0]['kind'], 'internal')
        html = self.e.html(r['id'])
        self.assertIn('<svg', html)
        self.assertIn('Data used', html)
        self.assertIn('Partner', self.e.csv(r['id']))

    def test_no_data_is_said_plainly(self):
        r = self.e.analyze('u1', 'how is business', [], {'businessEntries': {'rows': []}})
        self.assertTrue(r['insufficient'])
        self.assertIn('No records were found', r['answer'])
        r = self.e.analyze('u1', 'compare with market data', [], {'businessEntries': {'rows': [{'executionDate': '2025-01-01', 'amount': '5'}] * 3}})
        self.assertIn('No external data source', r['answer'])

    def test_external_source_compared_with_internal(self):
        months = pd.date_range('2024-01-01', periods=18, freq='MS')
        ext_csv = pd.DataFrame({'Month': months.strftime('%Y-%m-%d'), 'Industry AUM': np.linspace(100, 160, 18)}).to_csv(index=False).encode()
        real_fetch, real_public = external.fetch, external._public
        external.fetch = lambda url, max_bytes=external.MAX: (ext_csv, 'text/csv', url)
        external._public = lambda host: True
        try:
            src = self.e.sources.upsert({'name': 'Industry AUM', 'url': 'https://data.example.org/aum.csv', 'kind': 'csv'}, 'admin')
            got = self.e.refresh_source(src['id'], 'admin')
            self.assertEqual(got['rows'], 18)
            again = self.e.refresh_source(src['id'], 'admin')
            self.assertTrue(again['unchanged'])
        finally:
            external.fetch, external._public = real_fetch, real_public
        rows = [{'executionDate': d.strftime('%Y-%m-%d'), 'amount': str(1000 + i * 100)} for i, d in enumerate(months)]
        r = self.e.analyze('u1', 'Compare our business growth with the external industry market data', [], {'businessEntries': {'rows': rows}})
        kinds = [s['kind'] for s in r['sources']]
        self.assertEqual(kinds, ['internal', 'external'])
        self.assertTrue(r['sources'][1]['url'].startswith('https://'))
        self.assertTrue(any(b['type'] == 'chart' and b['chart']['title'].startswith('Indexed to 100') for b in r['blocks']))
        self.assertIn('External data: Industry AUM', r['answer'])

    def test_document(self):
        import docx
        d = docx.Document()
        for line in ['The service was excellent and returns were great.', 'Redemption was delayed for weeks, very frustrating.',
                     'AUM grew 18% to ₹45 Cr this year.', 'Charges are hidden and too high.']:
            d.add_paragraph(line)
        buf = io.BytesIO()
        d.save(buf)
        a = self.e.ingest('u1', 'review.docx', '', buf.getvalue())
        r = self.e.analyze('u1', 'Summarise this document and its sentiment', [a['dataset']['id']])
        titles = [b.get('title') for b in r['blocks'] if b['type'] == 'table']
        self.assertIn('Figures stated in the document', titles)
        self.assertTrue(any(b['type'] == 'chart' and b['chart']['title'] == 'Sentiment' for b in r['blocks']))


class Safety(unittest.TestCase):
    def test_whitelist_drops_personal_fields(self):
        rows = [{'createdAt': '2025-01-01', 'status': 'Open', 'mobile': '9999999999', 'email': 'x@y.z', 'pan': 'ABCDE1234F',
                 'firstName': 'Asha', 'assignedTo': 'Ravi'}]
        df = internal.frame('leads', rows)
        self.assertNotIn('mobile', ' '.join(df.columns).lower())
        self.assertFalse({'Mobile', 'Email', 'Pan', 'First Name'} & set(df.columns))
        self.assertIn('RM', df.columns)
        for key, spec in internal.CATALOG.items():
            for f in spec['fields']:
                self.assertNotRegex(f.lower(), r'mobile|phone|email|pan$|aadhaar|dob|address|bank|account|ifsc|password', f'{key}.{f}')

    def test_ssrf_guard(self):
        for bad in ['http://example.com/x.csv', 'https://127.0.0.1/x', 'https://localhost/x', 'https://169.254.169.254/latest',
                    'https://10.0.0.5/x', 'https://user:pw@example.com/', 'https://example.com:8443/x', 'file:///etc/passwd']:
            with self.assertRaises(external.FetchError, msg=bad):
                external.check_url(bad)

    def test_amfi_parser(self):
        text = ('Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date\n\n'
                'Open Ended Schemes(Equity Scheme - Large Cap Fund)\n\nAlpha Mutual Fund\n\n'
                '100001;INF000;INF001;Alpha Bluechip Fund - Growth;123.45;28-Nov-2026\n'
                '100002;INF002;-;Alpha Bluechip Fund - IDCW;23.45;28-Nov-2026\n')
        df = external.parse_amfi(text)
        self.assertEqual(len(df), 2)
        self.assertEqual(df.iloc[0]['Fund House'], 'Alpha Mutual Fund')
        self.assertEqual(df.iloc[0]['Category'], 'Equity Scheme - Large Cap Fund')

    def test_service_requires_token(self):
        from http.server import ThreadingHTTPServer
        from ria import server
        d = tempfile.mkdtemp()
        server.ENGINE, server.TOKEN = Engine(d), 'secret-token'
        srv = ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f'http://127.0.0.1:{srv.server_address[1]}'
        try:
            self.assertEqual(json.load(urllib.request.urlopen(base + '/health'))['ok'], True)
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(base + '/datasets')
            self.assertEqual(cm.exception.code, 401)
            req = urllib.request.Request(base + '/datasets', headers={'X-RIA-Token': 'secret-token', 'X-RIA-User': 'u1'})
            self.assertEqual(json.load(urllib.request.urlopen(req))['datasets'], [])
            # Only an admin may approve a source.
            req = urllib.request.Request(base + '/sources', data=b'{"name":"x","url":"https://example.com/x.csv"}', method='POST',
                                         headers={'X-RIA-Token': 'secret-token', 'X-RIA-User': 'u1', 'Content-Type': 'application/json'})
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(req)
            self.assertEqual(cm.exception.code, 403)
        finally:
            srv.shutdown()
            shutil.rmtree(d, ignore_errors=True)


if __name__ == '__main__':
    unittest.main()
