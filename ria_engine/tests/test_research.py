"""Research answers: deep-dive, comparison, screeners and client impact — from recorded data, no network.

    python3 -m unittest discover -s ria_engine/tests -v
"""
import json
import os
import re
import tempfile
import unittest

from ria_engine import db as dbmod
from ria_engine import server
from ria_engine.research import data as D
from ria_engine.research import router
from ria_engine.research.text import lang_of

SHEET = {'meta': {'file': 'zz.csv', 'asOf': '2026-11-30', 'rows': 6}, 'rows': [
    {'isin': 'INE467B01029', 'nse': 'TCS', 'name': 'Tata Consultancy Services Ltd', 'sector': 'Software & Services', 'industry': 'IT Services',
     'durability': 90, 'valuation': 35, 'momentum': 50, 'roe': 48, 'roa': 30, 'pe': 30, 'pb': 15, 'piotroski': 7, 'de': 0, 'mcap': 1300000,
     'promoter': 71.8, 'promoterChg': 0, 'fii': 12.4, 'fiiChg': -0.6, 'pledge': 0, 'patGrowth': 8.2},
    {'isin': 'INE009A01021', 'nse': 'INFY', 'name': 'Infosys Ltd', 'sector': 'Software & Services', 'industry': 'IT Services',
     'durability': 85, 'valuation': 50, 'momentum': 60, 'roe': 31, 'roa': 20, 'pe': 24, 'pb': 7.5, 'piotroski': 8, 'de': 0.1},
    {'isin': 'INE860A01027', 'nse': 'HCLTECH', 'name': 'HCL Technologies Ltd', 'sector': 'Software & Services', 'industry': 'IT Services',
     'durability': 80, 'valuation': 55, 'momentum': 70, 'roe': 24, 'roa': 17, 'pe': 22, 'pb': 5.5, 'piotroski': 7, 'de': 0.1},
    {'isin': 'INE040A01034', 'nse': 'HDFCBANK', 'name': 'HDFC Bank Ltd', 'sector': 'Banking & Finance', 'industry': 'Private Bank',
     'durability': 85, 'valuation': 55, 'momentum': 65, 'roe': 16, 'roa': 1.9, 'pe': 19, 'pb': 2.8, 'piotroski': 7, 'de': 0},
    {'isin': 'INE090A01021', 'nse': 'ICICIBANK', 'name': 'ICICI Bank Ltd', 'sector': 'Banking & Finance', 'industry': 'Private Bank',
     'durability': 88, 'valuation': 50, 'momentum': 75, 'roe': 18, 'roa': 2.3, 'pe': 18, 'pb': 3.1, 'piotroski': 8, 'de': 0},
    {'isin': 'INE998D01015', 'nse': 'ZZDIST', 'name': 'ZZ Distressed Infra Ltd', 'sector': 'Construction', 'industry': 'Infrastructure',
     'durability': 10, 'valuation': 20, 'momentum': 15, 'roe': -40, 'de': 5, 'status': 'Under CIRP (NCLT)'}]}


def quote(sym, price, sma200, rsi=55, year=12.0):
    return {'quote': {'symbol': sym, 'name': sym, 'price': price, 'time': '2026-12-01T10:00:00Z', 'changePct': 1.2, 'returnsPct': {'week': 2.1, 'month': -3.4, 'year': year},
                      'high52': price * 1.2, 'low52': price * 0.8, 'fromHigh52Pct': -16.7, 'rsi14': rsi, 'sma50': price * 0.98, 'sma200': sma200,
                      'trend': 'uptrend: above the 50-day average, which is above the 200-day',
                      'technical': {'macd': {'state': 'above its signal line and above zero: bullish momentum'}, 'levels': {'low20': price * 0.95, 'high20': price * 1.04}, 'volumeVsAvg20': 1.8}},
            'source': 'Yahoo Finance', 'fetchedAt': '2026-12-01T10:00:05Z'}


QUOTES = {'TCS': quote('TCS.NS', 3500, 3300), 'INFY': quote('INFY.NS', 1500, 1600, rsi=72, year=-4.0), 'HDFCBANK': quote('HDFCBANK.NS', 1700, 1600), 'ICICIBANK': quote('ICICIBANK.NS', 1300, 1200, year=22.0)}
BAD = re.compile(r'\b(buy|sell)\b', re.I)


def growth_history(rate, start='2019-01-01', end='2026-11-28', base=50.0, dip=None):
    """A daily NAV history (mfapi.in's shape: newest first, dd-mm-yyyy) growing at `rate` a year; `dip` = (peak date, trough date, fall)."""
    import datetime as dt
    d0, d1 = dt.date.fromisoformat(start), dt.date.fromisoformat(end)
    out, d = [], d0
    while d <= d1:
        v = base * (1 + rate) ** ((d - d0).days / 365.25)
        if dip:
            p, tr, fall = dt.date.fromisoformat(dip[0]), dt.date.fromisoformat(dip[1]), dip[2]
            if p < d <= tr:
                v = base * (1 + rate) ** ((p - d0).days / 365.25) * (1 - fall * (d - p).days / (tr - p).days)
            elif d > tr:
                v = base * (1 + rate) ** ((p - d0).days / 365.25) * (1 - fall) * (1 + rate) ** ((d - tr).days / 365.25)
        out.append([d.strftime('%d-%m-%Y'), '%.4f' % v])
        d += dt.timedelta(days=1)
    return list(reversed(out))


FUNDS = {'MF:Parag Parikh Flexi Cap Reg Gr': {'nav': {'code': '122640', 'scheme': 'Parag Parikh Flexi Cap Fund - Regular Plan - Growth', 'nav': 78.1234, 'date': '28-Nov-2026'},
                                             'history': growth_history(0.12), 'source': 'AMFI · mfapi.in', 'fetchedAt': '2026-12-01T10:00:00Z'},
         'MF:Quant Flexi Cap Gr Reg Plan': {'nav': {'code': '120843', 'scheme': 'quant Flexi Cap Fund - Growth Option - Regular Plan', 'nav': 99.5, 'date': '28-Nov-2026'},
                                           'history': growth_history(0.10, dip=('2024-01-01', '2024-07-01', 0.30)), 'source': 'AMFI · mfapi.in', 'fetchedAt': '2026-12-01T10:00:00Z'}}
PULSE = dict({'IDX:NIFTY50': quote('^NSEI', 22811.35, 23500), 'IDX:SENSEX': quote('^BSESN', 74550.1, 76000), 'IDX:BANKNIFTY': quote('^NSEBANK', 48100.5, 47000),
              'IDX:IT': dict(quote('^CNXIT', 35000, 34000)), 'IDX:METAL': quote('^CNXMETAL', 8000, 8500)},
             FIIDII={'rows': [{'category': 'DII', 'date': '30-Nov-2026', 'buyValue': '21393.33', 'sellValue': '23698.88', 'netValue': '-2305.55'},
                              {'category': 'FII/FPI', 'date': '30-Nov-2026', 'buyValue': '15000.10', 'sellValue': '12000.00', 'netValue': '3000.10'}],
                     'source': 'NSE', 'fetchedAt': '2026-12-01T10:00:00Z'})
PULSE['IDX:IT']['quote'] = dict(PULSE['IDX:IT']['quote'], changePct=1.8)
PULSE['IDX:METAL']['quote'] = dict(PULSE['IDX:METAL']['quote'], changePct=-1.4)


class ResearchTest(unittest.TestCase):
    def setUp(self):
        self.store = dbmod.Store(os.path.join(tempfile.mkdtemp(), 'ria.sqlite'))

    def tearDown(self):
        self.store.close()

    def ask(self, q, quotes=QUOTES, **kw):
        req = dict({'q': q, 'trendlyne': json.loads(json.dumps(SHEET)), 'stores': {}}, **kw)
        first = router.answer(dict(req), self.store)
        if not first.get('need'):
            return first, None
        need = first['need']
        got = {n['key']: quotes[n['key']] for n in need if n['key'] in quotes}
        return router.answer(dict(req, quotes=got), self.store), need

    def test_deepdive_two_steps_with_sources(self):
        a, need = self.ask('TCS kaisa hai?')
        self.assertEqual(need, [{'key': 'TCS', 'symbol': 'TCS.NS', 'query': None, 'bars': True}])
        t = a['answer']
        self.assertTrue(a['handled'])
        self.assertEqual(a['mode'], 'deepdive')
        self.assertEqual(a['lang'], 'hi')
        self.assertIn('**🔎 Tata Consultancy Services Ltd (TCS)** — Software & Services · IT Services', t)
        self.assertIn('**Price aur trend** — ₹3,500 (+1.20% aaj)', t)
        self.assertIn('_As of 01-Dec-2026 15:30 IST · Source: Yahoo Finance_', t)
        self.assertIn('_As of 2026-11-30 · Source: Trendlyne export (firm upload)_', t)
        self.assertIn('P/E 30 vs peer median 23 (30% premium)', t)            # INFY 24, HCL 22 → median 23
        self.assertIn('FII 12.4% (−0.60% QoQ)', t)
        self.assertIn('High return on equity (RoE 48.0%).', t)
        self.assertIn('Price above its 200-day average (₹3300).', t)
        self.assertIn('| TCS | 9 | 9.2 | 3.5 | 5 | **7.16** |', t)            # same rule as the demat rating
        self.assertIn('**Signal: Watch**', t)
        self.assertIn('human advisor & client approval is mandatory', t)
        self.assertIsNone(BAD.search(json.dumps(a)))
        self.assertTrue(any(x['label'].startswith('⚖️ Compare with top peer') for x in a['actions']))

    def test_indicator_words_are_never_a_stock(self):
        # "price, RSI, 50/200 DMA aur valuation" around a name: one deep-dive of that stock, and "DMA" is never looked up
        a, need = self.ask('TCS ka price, RSI, 50/200 DMA aur valuation batao')
        self.assertEqual(need, [{'key': 'TCS', 'symbol': 'TCS.NS', 'query': None, 'bars': True}])
        self.assertTrue(a['handled'])
        self.assertEqual(a['mode'], 'deepdive')
        self.assertEqual([e['key'] for e in a['entities']], ['TCS'])
        self.assertIn('**🔎 Tata Consultancy Services Ltd (TCS)**', a['answer'])
        self.assertNotRegex(a['answer'], r'DMART|Avenue Supermarts')
        a2, need2 = self.ask('HDFC Bank ka 20 EMA, MACD aur P/E batao')
        self.assertEqual([n['key'] for n in need2], ['HDFCBANK'])
        for q in ('Infosys ka 50 DMA', 'ICICI Bank ka 200 DMA aur RSI kya hai'):
            self.assertNotIn('DMA', router._clean_frag(q).upper().split())

    def test_quartile_sheet_is_intact(self):
        from ria_engine import reference
        q = reference.quartiles()
        self.assertEqual(len(q.rows), 1968)
        self.assertEqual(len(q.by_sec), 67)
        self.assertEqual((q.years[0], q.years[-1], q.latest), (2013, 2023, '2023 YTD'))
        self.assertIn('1,968 schemes in 67 peer groups', q.source)

    def test_fund_research_shows_the_full_quartile_record(self):
        a, _ = self.ask('Parag Parikh Flexi Cap Fund kaisa hai', quotes={})
        t = a['answer']
        self.assertIn('**Quartile record (last 5 years):** 2019 Top · 2020 Top · 2021 Top · 2022 Bottom · 2023 YTD Bottom', t)
        self.assertIn('**Full record (2013 – 2023 YTD):** 2013 — · 2014 Lower Mid · 2015 Top · 2016 Lower Mid · 2017 Bottom · 2018 Top · 2019 Top · 2020 Top · 2021 Top · 2022 Bottom · 2023 YTD Bottom'
                      ' — Top 5 · Upper Mid 0 · Lower Mid 2 · Bottom 3 of 10 ranked year(s).', t)
        self.assertRegex(t, r'\*\*Peer group:\*\* Flexi cap — \d+ schemes in the firm’s sheet, \d+ ranked in 2023 YTD\.')
        b, _ = self.ask('Parag Parikh Flexi Cap vs HDFC Flexi Cap', quotes={})
        self.assertIn('| All ranked years (2013 – 2023 YTD) | Top 5 · Upper Mid 0 · Lower Mid 2 · Bottom 3 (of 10) | Top 1 · Upper Mid 4 · Lower Mid 2 · Bottom 3 (of 10) |', b['answer'])
        self.assertIn('2021 Upper Mid', b['answer'])                       # the sheet's words, not "UM"
        self.assertNotRegex(b['answer'], r'\b(UM|LM)\b')

    def test_scores_match_the_demat_rule(self):
        sheet = D.Sheet(SHEET)
        s = D.scores(sheet.by_nse['HDFCBANK'])
        self.assertEqual(D.scores(sheet.by_nse['ZZDIST'])['d'], 1.0)            # 10 on Trendlyne's 0–100 is 1 / 10
        self.assertEqual((s['d'], s['q'], s['v'], s['t'], s['composite']), (8.5, 7.1, 5.5, 6.5, 7.08))   # the demat suite's HDFC figures

    def test_failed_fetch_says_so_then_uses_the_last_good_quote_labelled(self):
        a, _ = self.ask('analyze TCS', quotes={})
        self.assertIn('Live price could not be fetched', a['answer'])
        self.ask('analyze TCS')                                                  # a good fetch is kept
        b, _ = self.ask('analyze TCS', quotes={})
        self.assertIn('last good fetch; the live feed did not answer just now', b['answer'])

    def test_name_not_in_sheet_and_not_found_is_not_handled(self):
        a, need = self.ask('analyze qwerty widgets', quotes={})
        self.assertEqual(need[0]['query'], 'qwerty widgets')
        self.assertFalse(a['handled'])
        self.assertFalse(router.answer({'q': 'current vs target allocation', 'trendlyne': SHEET, 'stores': {}})['handled'])

    def test_stock_comparison(self):
        a, need = self.ask('HDFC Bank vs ICICI Bank')
        self.assertEqual([n['key'] for n in need], ['HDFCBANK', 'ICICIBANK'])
        t = a['answer']
        self.assertIn('| Metric | HDFC Bank Ltd | ICICI Bank Ltd |', t)
        self.assertIn('| Composite | **7.08** | **7.48** |', t)
        self.assertIn('**Better on** — firm composite: ICICI Bank Ltd; valuation (lower P/E): ICICI Bank Ltd; quality (RoE): ICICI Bank Ltd; 1-year momentum: ICICI Bank Ltd.', t)
        self.assertIsNone(BAD.search(t))

    def test_fund_comparison_from_the_quartile_sheet(self):
        a, need = self.ask('Parag Parikh Flexi Cap vs Quant Flexi Cap fund', quotes=FUNDS)
        self.assertEqual([n['kind'] for n in need], ['fund', 'fund'])
        self.assertEqual(need[0]['names'], ['parag parikh flexi cap'])
        t = a['answer']
        self.assertIn('| Fund | Parag Parikh Flexi Cap Reg Gr | Quant Flexi Cap Gr Reg Plan |', t)
        self.assertIn('2019 Top · 2020 Top · 2021 Top · 2022 Bottom · 2023 YTD Bottom', t)
        self.assertIn('| Firm verdict | Switch |', t)
        self.assertIn('| 3Y CAGR | +12.0% | −3.9% |', t)                # the second fund never fully recovered its 30% fall
        self.assertIn('| Max drawdown | 0.0% (5 years) | −30.0% (5 years) |', t)
        self.assertIn('NAV as of 28-Nov-2026 · Source: AMFI (NAVAll.txt)', t)
        self.assertIn('Source: mfapi.in', t)

    def test_stock_screener(self):
        a, _ = self.ask('Low debt high ROE IT stocks')
        t = a['answer']
        self.assertEqual(a['mode'], 'screen')
        self.assertIn('**🧮 Screener — 3 stock(s)** (sector matching “it”; RoE ≥ 20%; D/E ≤ 0.5)', t)
        self.assertLess(t.index('Infosys'), t.index('HCL'))                     # ranked by composite: 7.6, 7.57, 7.16
        self.assertLess(t.index('HCL'), t.index('Tata Consultancy'))
        self.assertNotIn('HDFC Bank', t)

    def test_fund_screener(self):
        a, _ = self.ask('4/5 years top quartile flexi cap funds')
        self.assertIn('Top quartile in 4+ of the last 5 years · flexi cap', a['answer'])
        self.assertIn('| # | Fund | Category | Last 5 years | Top | Top / Upper Mid | AUM |', a['answer'])

    def test_client_impact_and_client_screener(self):
        up = {'who': 'ZZ Statement', 'holdings': [{'name': 'Tata Consultancy Services Ltd', 'isin': 'INE467B01029', 'value': 300000, 'pnl': 50000, 'pnl_pct': 20},
                                                  {'name': 'Infosys Ltd', 'isin': 'INE009A01021', 'value': 100000},
                                                  {'name': 'ZZ Distressed Infra Ltd', 'isin': 'INE998D01015', 'value': 4000}, {'name': 'ZZ Unknown Co', 'value': 96000}]}
        a, _ = self.ask('analyze TCS', upload=up)
        t = a['answer']
        self.assertIn('ZZ Statement holds Tata Consultancy Services Ltd worth ₹3,00,000 — 60% of the portfolio, gain ₹50,000 (+20.0%).', t)
        self.assertIn('Overlap: 1 other holding(s) in IT Services — ₹4,00,000 together (80% of the portfolio).', t)
        self.assertIn('**Reduce** — 60% of the portfolio — above the 25% single-position cap', t)
        self.assertEqual(a['held'], 'Reduce')
        b, _ = self.ask('client ke portfolio me kaunse stocks weak ya overvalued hain', upload=up)
        s = b['answer']
        self.assertIn('ZZ Statement: 2 holding(s) flagged', s)
        self.assertIn('| ZZ Distressed Infra Ltd | ₹4,000 | 0.8% | — | 1 | 1.5 | 2 | 1.5 | 1.45 |', s)     # Trendlyne's 10 / 100 is 1, not 10
        self.assertNotIn('| Infosys Ltd |', s)
        self.assertIn('Not in the Trendlyne sheet (unrated): ZZ Unknown Co.', s)
        self.assertIsNone(BAD.search(s))

    def test_languages(self):
        self.assertEqual(lang_of('Analyze Tata Motors'), 'en')
        self.assertEqual(lang_of('tell me about TCS'), 'en')
        self.assertEqual(lang_of('TCS kaisa hai'), 'hi')
        self.assertEqual(lang_of('टीसीएस कैसा है'), 'hi')

    def test_no_personal_details_reach_the_answer(self):
        stores = {'clients': [{'id': 'c1', 'cmsName': 'ZZ Ravi', 'pan': 'ZZZPR1234Z', 'mobile': '9876543210', 'email': 'zz@x.test'}],
                  'platformHoldings': [{'id': 'h1', 'clientId': 'c1', 'schemeName': 'Parag Parikh Flexi Cap Reg Gr', 'invested': 100000, 'current': 150000},
                                       {'id': 'h2', 'clientId': 'c1', 'schemeName': 'ICICI Pru Corp Bond Gr', 'invested': 400000, 'current': 450000}]}
        a, _ = self.ask('Parag Parikh Flexi Cap fund kaisa hai', stores=stores, client_id='c1')
        blob = json.dumps(a)
        for v in ('ZZZPR1234Z', '9876543210', 'zz@x.test'):
            self.assertNotIn(v, blob)
        self.assertIn('ZZ Ravi holds Parag Parikh Flexi Cap Reg Gr worth ₹1,50,000', a['answer'])
        self.assertIn('**Switch** — bottom quartile in 2 of the last 3 years', a['answer'])

    def test_market_pulse(self):
        a, need = self.ask('market update', quotes=PULSE)
        self.assertEqual(a['mode'], 'pulse')
        self.assertIn({'key': 'FIIDII', 'kind': 'fiidii'}, need)
        self.assertIn({'key': 'IDX:NIFTY50', 'kind': 'quote', 'symbol': '^NSEI', 'query': None}, need)
        t = a['answer']
        self.assertIn('| Nifty 50 | 22,811.35 | +1.20% |', t)
        self.assertIn('**Sectors today** — leading: IT +1.80%, Metal −1.40%; lagging: Metal −1.40%, IT +1.80% (1 of 2 sectors up).', t)
        self.assertIn('| DII | 21,393.33 | 23,698.88 | **−2,305.55** |', t)
        self.assertIn('| FII/FPI | 15,000.10 | 12,000.00 | **+3,000.10** |', t)
        self.assertIn('DII: net outflow of ₹2,306 cr. FII/FPI: net inflow of ₹3,000 cr.', t)
        self.assertIn('Not available from the feed just now: Nifty Midcap 50, Nifty Smallcap 100', t)
        self.assertIn('GIFT Nifty and global cues: not available', t)
        self.assertIn('_As of 30-Nov-2026 · Source: NSE (provisional FII / DII cash-market data)_', t)
        self.assertIn('Source: Yahoo Finance', t)
        self.assertIsNone(BAD.search(t))
        hi, _ = self.ask('aaj market kaisa hai', quotes=PULSE)
        self.assertIn('**📈 Market Pulse — aaj ka haal**', hi['answer'])
        self.assertIn('Nifty 50 aaj upar 22,811.35 par (+1.20%).', hi['answer'])
        self.assertEqual(self.ask('nifty kaisa hai', quotes=PULSE)[0]['mode'], 'pulse')     # an index is the pulse, not a stock deep-dive

    def test_pulse_fii_fetch_failure_says_so_then_reuses_labelled(self):
        noflow = {k: v for k, v in PULSE.items() if k != 'FIIDII'}
        a, _ = self.ask('FII DII data', quotes=dict(noflow, FIIDII={'error': 'NSE did not answer'}))
        self.assertIn('FII / DII cash flows: not available — NSE did not answer.', a['answer'])
        self.ask('FII DII data', quotes=PULSE)
        b, _ = self.ask('FII DII data', quotes=noflow)
        self.assertIn('last good fetch; NSE did not answer just now', b['answer'])

    def test_mf_metrics(self):
        from ria_engine.research import mf
        m = mf.metrics(growth_history(0.12))
        for n in (1, 3, 5):
            self.assertAlmostEqual(m['cagr'][n], 12.0, delta=0.05)
        self.assertAlmostEqual(m['dd']['pct'], 0.0, delta=0.01)
        d = mf.metrics(growth_history(0.10, dip=('2024-01-01', '2024-07-01', 0.30)))
        self.assertAlmostEqual(d['dd']['pct'], -30.0, delta=0.05)
        self.assertEqual((str(d['dd']['peak']), str(d['dd']['trough'])), ('2024-01-01', '2024-07-01'))
        short = mf.metrics(growth_history(0.12, start='2024-06-01'))
        self.assertIsNone(short['cagr'][3])
        self.assertEqual(mf.fmt_cagr(short['cagr'][5]), 'not enough history')
        self.assertEqual(mf.amfi_names('ICICI Pru Corp Bond Gr'), ['icici prudential corporate bond'])

    def test_fund_deepdive_with_returns_and_peer(self):
        a, need = self.ask('Parag Parikh Flexi Cap fund kaisa hai', quotes=FUNDS)
        self.assertEqual([n['key'] for n in need], ['MF:Parag Parikh Flexi Cap Reg Gr', 'MF:Quant Flexi Cap Gr Reg Plan'])   # the best peer comes along
        t = a['answer']
        self.assertIn('**🔎 Parag Parikh Flexi Cap Reg Gr** — Flexi cap', t)
        self.assertIn('| Returns | Parag Parikh Flexi Cap Reg Gr | Quant Flexi Cap Gr Reg Plan (best peer) |', t)
        self.assertIn('| Latest NAV | ₹78.1234 (28-Nov-2026) | ₹99.5 (28-Nov-2026) |', t)
        self.assertIn('| 5Y CAGR | +12.0% | +1.5% |', t)
        self.assertIn('**Firm verdict: Switch**', t)
        self.assertIn('**Signal: Avoid fresh exposure**', t)
        self.assertTrue(any(x['label'].startswith('⚖️ Compare with Quant Flexi Cap') for x in a['actions']))
        nofetch, _ = self.ask('Parag Parikh Flexi Cap fund kaisa hai', quotes={})
        self.assertIn('last good fetch', nofetch['answer'])          # the earlier good fetch, labelled

    def test_endpoint(self):
        e = server.Engine(self.store)
        r = e.research({'q': 'Low debt high ROE IT stocks', 'trendlyne': SHEET, 'stores': {}})
        self.assertTrue(r['handled'])


if __name__ == '__main__':
    unittest.main()
