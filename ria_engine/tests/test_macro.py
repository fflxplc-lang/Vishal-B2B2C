"""Market valuation & macro insights: Then & Now, MVM, up-probability, gold, earnings, yield regimes — from made-up data.

    python3 -m unittest ria_engine.tests.test_macro -v
"""
import datetime
import json
import math
import os
import re
import tempfile
import unittest

from ria_engine import db as dbmod
from ria_engine.research import macro as M
from ria_engine.research import router

BAD = re.compile(r'\b(buy|sell|buying|selling)\b', re.I)
MATRIX = ['Expensive (stretched valuation): Column 1 invest in Debt/Arbitrage; Columns 2-3 invest through STP in Equities/Hybrid.',
          'Fair Value Plus (trading at premium): Column 1 STP in Equities/Hybrid.',
          'Fair Value (near long-period averages): Column 1 invest partially in Hybrids.',
          'Attractive (moderately undervalued): Columns 1-2 invest (+ switch) in Pure Equities.',
          'Undervalued (high margin of safety): all columns invest (+ switch) in Pure Equities aggressively.']


def months(start, n):
    y, m, out = int(start[:4]), int(start[5:7]), []
    for _ in range(n):
        out.append(datetime.date(y, m, 1).isoformat())
        m += 1
        if m > 12:
            y, m = y + 1, 1
    return out


def mvm_series():
    xs = months('2010-01', 203)                    # Jan-2010 … Nov-2026
    ys = [round(12 * math.sin(i / 9.0) - 3, 2) for i in range(len(xs))]
    ys[123] = -38.0                                 # a crash (Apr-2020)
    out = [[x, y] for x, y in zip(xs, ys)]
    out[-1] = ['2026-11-18', -6.0]
    return out


SHEET = {
    'meta': {'file': 'zz-macro.xlsx', 'source': 'ZZ Research', 'asOf': '2026-11-23', 'uploadedAt': '2026-11-24T10:00:00Z'},
    'thenNow': [
        {'metric': 'Nifty 50 Close', 'thenDate': '2024-09-06', 'then': 25940.40, 'nowDate': '2026-11-23', 'now': 25349.70},
        {'metric': 'Nifty 50 P/E (x)', 'thenDate': '2024-09-06', 'then': 24.12, 'nowDate': '2026-11-23', 'now': 20.65},
        {'metric': 'Nifty 50 P/B (x)', 'thenDate': '2024-09-06', 'then': 3.83, 'nowDate': '2026-11-23', 'now': 3.11},
        {'metric': 'Bank credit growth (YoY)', 'thenDate': '2024-09-06', 'then': 13.3, 'nowDate': '2026-10-31', 'now': 19.5},
        {'metric': 'Bank deposit growth (YoY)', 'thenDate': '2024-09-06', 'then': 11.1, 'nowDate': '2026-10-31', 'now': 16.9},
        {'metric': 'India 10Y G-Sec yield', 'thenDate': '2024-09-06', 'then': 6.76, 'nowDate': '2026-11-23', 'now': 7.20},
        {'metric': 'Brent crude futures (USD/bbl)', 'thenDate': '2024-09-06', 'then': 75.17, 'nowDate': '2026-11-23', 'now': 89.37},
        {'metric': 'RBI policy repo rate', 'thenDate': '2024-09-06', 'then': 6.50, 'nowDate': '2026-11-23', 'now': 5.50}],
    'mvm': mvm_series(),
    'mvmProb': [[-40, 100], [-20, 93.4], [-10, 75.8], [-7, 68.1], [-5, 63.9], [0, 48.5], [10, 14.9], [27, 0]],
    'mvmBands': [{'state': 'Expensive', 'from': 15, 'to': None}, {'state': 'Fair Value Plus', 'from': 5, 'to': 15}, {'state': 'Fair Value', 'from': -5, 'to': 5},
                 {'state': 'Attractive', 'from': -15, 'to': -5}, {'state': 'Undervalued', 'from': None, 'to': -15}],
    'gold': [[x, round(30 * math.sin(i / 12.0), 2)] for i, x in enumerate(months('2010-01', 202))] + [['2026-11-20', 29.0]],
    'earnings': [
        {'index': 'Nifty 500', 'horizon': 'Quarterly', 'period': 'Jun 2026 – Sep 2026', 'revenue': 5.2, 'op': 5.24, 'pat': 5.7},
        {'index': 'Nifty 100', 'horizon': 'Quarterly', 'revenue': 5.8, 'op': 5.88, 'pat': 5.4},
        {'index': 'Nifty Midcap 150', 'horizon': 'Quarterly', 'revenue': 5.3, 'op': 3.94, 'pat': 4.6},
        {'index': 'Nifty Smallcap 250', 'horizon': 'Quarterly', 'revenue': 5.1, 'op': 5.49, 'pat': 6.0},
        {'index': 'Nifty 500', 'horizon': 'Annual', 'period': 'Sep 2025 – Sep 2026', 'revenue': 15.9, 'op': 13.5, 'pat': 15.1},
        {'index': 'Nifty 100', 'horizon': '1Y', 'revenue': 16.8, 'op': 16.2, 'pat': 13.1},
        {'index': 'Nifty Midcap 150', 'horizon': '1Y', 'revenue': 15.8, 'op': 11.1, 'pat': 4.1},
        {'index': 'Nifty Smallcap 250', 'horizon': '1Y', 'revenue': 15.8, 'op': 13.4, 'pat': 19.6},
        {'index': 'Nifty 500', 'horizon': '3Y CAGR', 'period': 'Sep 2023 – Sep 2026', 'revenue': 10.8, 'op': 12.2, 'pat': 13.0},
        {'index': 'Nifty 100', 'horizon': '3Y', 'revenue': 13.9, 'op': 14.9, 'pat': 14.5},
        {'index': 'Nifty Midcap 150', 'horizon': '3Y CAGR', 'revenue': 11.3, 'op': 12.2, 'pat': 14.1},
        {'index': 'Nifty Smallcap 250', 'horizon': '3Y CAGR', 'revenue': 9.9, 'op': 11.4, 'pat': 12.3}],
    'regimes': [{'from': '2001-09-01', 'to': '2010-12-31', 'label': 'High yield'}, {'from': '2010-12-31', 'to': '2023-12-31', 'label': 'Low yield'},
                {'from': '2023-12-31', 'to': '2026-11-30', 'label': 'High yield', 'spx': 9.9, 'nifty500': 8.8}],
}


def growth(start, n, base, rate):
    return [[d, round(base * (1 + rate) ** i, 6)] for i, d in enumerate(months(start, n))]


def live():
    t = '2026-12-03T06:00:00Z'
    yl = [[d, round(4.6 if d < '2010-12' else 2.4 if d < '2024-01' else 4.4, 3)] for d in months('2001-09', 303)]
    spx = growth('2001-09', 303, 1000, 0.002)
    for i, (d, _) in enumerate(spx):                      # 0.2% a month to 2010, then 1% a month to 2023, then 0.5%
        if d >= '2011-01':
            spx[i][1] = round(spx[111][1] * 1.01 ** (i - 111), 6)
    return {'MAC:NIFTY': {'quote': {'price': 25412.5, 'time': '2026-12-03T06:00:00Z'}, 'source': 'Yahoo Finance', 'fetchedAt': t},
            'MAC:BRENT': {'quote': {'price': 88.1, 'time': '2026-12-03T06:00:00Z'}, 'source': 'Yahoo Finance', 'fetchedAt': t},
            'MAC:TNX': {'series': yl, 'source': 'Yahoo Finance', 'fetchedAt': t},
            'MAC:SPX': {'series': spx, 'source': 'Yahoo Finance', 'fetchedAt': t},
            'MAC:N500': {'series': growth('2005-09', 255, 2000, 0.02), 'source': 'Yahoo Finance', 'fetchedAt': t},
            'MAC:USDINR': {'series': growth('2001-09', 303, 45, 0.005), 'source': 'Yahoo Finance', 'fetchedAt': t},
            'MAC:GOLDBEES': {'series': growth('2010-01', 203, 20, 0.012), 'source': 'Yahoo Finance', 'fetchedAt': t},
            'MAC:NIFTYM': {'series': growth('2010-01', 203, 5000, 0.009), 'source': 'Yahoo Finance', 'fetchedAt': t}}


class ThenNowTest(unittest.TestCase):
    def test_implied_roe_is_pb_over_pe(self):
        self.assertAlmostEqual(M.implied_roe(3.83, 24.12), 3.83 / 24.12 * 100)
        self.assertAlmostEqual(M.implied_roe(3.11, 20.65), 15.0605, places=3)
        self.assertIsNone(M.implied_roe(3.11, 0))
        self.assertIsNone(M.implied_roe(None, 20))

    def test_arrows_follow_whether_the_change_is_favourable(self):
        self.assertEqual(M.arrow(24.12, 20.65, 'lower'), '▲')       # cheaper P/E
        self.assertEqual(M.arrow(6.76, 7.20, 'lower'), '▼')         # higher yield (+6.5%)
        self.assertEqual(M.arrow(13.3, 19.5, 'higher'), '▲')
        self.assertEqual(M.arrow(6.50, 5.50, 'lower'), '▲')
        self.assertEqual(M.arrow(15.8, 15.1, 'higher'), '═')        # −4.4%: inside 5%
        self.assertEqual(M.arrow(100, 105.5, 'higher', 5), '▲')
        self.assertEqual(M.arrow(25940.4, 25349.7, 'neutral'), '')
        self.assertEqual(M.arrow(None, 5, 'lower'), '')

    def test_table_from_the_sheet(self):
        rows = {r['key']: r for r in M.then_now(SHEET, {})}
        self.assertEqual([rows[k]['arrow'] for k in ('nifty', 'pe', 'pb', 'credit', 'deposit', 'gsec', 'brent', 'repo')], ['', '▲', '▲', '▲', '▲', '▼', '▼', '▲'])
        # computed 15.88% → 15.06% is −5.2%: outside the 5% band
        self.assertAlmostEqual(rows['roe']['then'], 15.879, places=2)
        self.assertEqual(rows['roe']['arrow'], '▼')
        t = '\n'.join(M.then_now_lines(M.then_now(SHEET, {}), SHEET))
        for k in ('| Metric | Sep-2024 | Nov-2026 | |', '| Nifty 50 P/E (×) | 24.12 | **20.65** | ▲ |', '| Nifty 50 implied ROE (%) | 15.9% | **15.1%** | ▼ |',
                  '| RBI policy repo rate | 6.50% | **5.50%** | ▲ |', '| Brent crude futures (USD/bbl) | 75.17 | **89.37** | ▼ |', 'Implied ROE is P/B ÷ P/E'):
            self.assertIn(k, t)

    def test_a_tolerance_row_for_implied_roe(self):
        sh = dict(SHEET, thenNow=SHEET['thenNow'] + [{'metric': 'Implied ROE', 'tol': 6}])
        self.assertEqual({r['key']: r for r in M.then_now(sh, {})}['roe']['arrow'], '═')

    def test_live_fills_only_what_the_sheet_lacks(self):
        q = live()
        rows = {r['key']: r for r in M.then_now(SHEET, q)}
        self.assertEqual(rows['nifty']['now'], 25349.70)                # the uploaded snapshot stays
        self.assertIn('live 25,412.50 on 03-Dec-2026', rows['nifty']['live'])
        sh = dict(SHEET, thenNow=[r for r in SHEET['thenNow'] if 'Brent' not in r['metric']])
        rows = {r['key']: r for r in M.then_now(sh, q)}
        self.assertEqual((rows['brent']['now'], rows['brent']['then'], rows['brent']['arrow']), (88.1, None, ''))
        t = '\n'.join(M.then_now_lines(M.then_now(sh, q), sh))
        self.assertIn('| Brent crude futures (USD/bbl) | Not in uploaded macro sheet | **88.10 (live)** |', t)

    def test_nse_rbi_and_us10y_fill_an_empty_now(self):
        q = dict(live(), **{'MAC:NSEVAL': {'value': {'pe': 21.4, 'pb': 3.3, 'date': '2026-12-03'}, 'source': 'NSE', 'fetchedAt': '2026-12-03T10:00:00Z'},
                            'MAC:REPO': {'value': {'repo': 5.25, 'date': '2026-12-04'}, 'source': 'RBI', 'fetchedAt': '2026-12-04T05:00:00Z'}})
        # nothing uploaded: every figure BOSS can read is filled, labelled; the rest stay "Not in uploaded macro sheet"
        rows = {r['key']: r for r in M.then_now({}, q)}
        self.assertEqual((rows['pe']['now'], rows['pe']['src']), (21.4, 'live · NSE'))
        self.assertEqual((rows['pb']['now'], rows['repo']['now'], rows['repo']['src']), (3.3, 5.25, 'live · RBI'))
        self.assertEqual((rows['us10y']['now'], rows['us10y']['src']), (4.4, 'live · Yahoo Finance · monthly close'))
        self.assertAlmostEqual(rows['roe']['now'], 3.3 / 21.4 * 100)
        self.assertEqual(rows['roe']['src'], 'computed: P/B ÷ P/E (live)')
        self.assertIsNone(rows['gsec']['now'])
        self.assertIsNone(rows['credit']['now'])
        t = '\n'.join(M.then_now_lines(M.then_now({}, q), {}))
        for k in ('| Nifty 50 P/E (×) | Not in uploaded macro sheet | **21.40 (live)** |', '| RBI policy repo rate | Not in uploaded macro sheet | **5.25% (live)** |',
                  '| US 10Y Treasury yield | Not in uploaded macro sheet | **4.40% (live)** |', '| India 10Y G-Sec yield | Not in uploaded macro sheet | **Not in uploaded macro sheet** |',
                  'Nifty 50 P/E (×), Nifty 50 P/B (×): NSE', 'RBI policy repo rate: RBI'):
            self.assertIn(k, t)
        # the upload always wins; what BOSS read is only noted beside it
        rows = {r['key']: r for r in M.then_now(SHEET, q)}
        self.assertEqual((rows['pe']['now'], rows['pe']['src'], rows['repo']['now']), (20.65, 'uploaded', 5.50))
        self.assertIn('live 5.25% on 04-Dec-2026 (RBI)', rows['repo']['live'])
        self.assertEqual(rows['roe']['src'], 'computed: P/B ÷ P/E')
        # a US 10Y row in the sheet is not taken for the India G-Sec, nor the other way round
        sh = dict(SHEET, thenNow=SHEET['thenNow'] + [{'metric': 'US 10Y Treasury yield %', 'then': 3.8, 'now': 4.2}])
        rows = {r['key']: r for r in M.then_now(sh, q)}
        self.assertEqual((rows['us10y']['now'], rows['us10y']['src'], rows['gsec']['now']), (4.2, 'uploaded', 7.20))
        self.assertEqual(rows['us10y']['arrow'], '▼')

    def test_a_failed_nse_or_rbi_read_is_not_estimated(self):
        q = dict(live(), **{'MAC:NSEVAL': {'error': 'NSE answered 403'}, 'MAC:REPO': {'error': 'RBI did not answer'}})
        rows = {r['key']: r for r in M.then_now({}, q)}
        self.assertEqual([rows[k]['now'] for k in ('pe', 'pb', 'roe', 'repo')], [None] * 4)

    def test_nothing_uploaded(self):
        t = '\n'.join(M.then_now_lines(M.then_now({}, {}), {}))
        self.assertIn('Not in uploaded macro sheet', t)


class MvmTest(unittest.TestCase):
    def test_interpolation(self):
        c = SHEET['mvmProb']
        self.assertEqual(M.interp(c, -5), (63.9, None))
        self.assertAlmostEqual(M.interp(c, -6)[0], 66.0)                 # halfway between −7 (68.1) and −5 (63.9)
        self.assertAlmostEqual(M.interp(c, 5)[0], (48.5 + 14.9) / 2)
        self.assertEqual(M.interp(c, -60), (100, 'below'))
        self.assertEqual(M.interp(c, 40), (0, 'above'))
        self.assertEqual(M.interp([], 3), (None, None))

    def test_bands_and_the_policy_line(self):
        b = SHEET['mvmBands']
        self.assertEqual([M.band_of(b, v) for v in (20, 15, 5, 0, -5, -6, -15, -38)],
                         ['Expensive', 'Expensive', 'Fair Value Plus', 'Fair Value', 'Fair Value', 'Attractive', 'Attractive', 'Undervalued'])
        self.assertTrue(M.matrix_line(MATRIX, 'Fair Value').startswith('Fair Value (near'))      # not "Fair Value Plus"
        self.assertTrue(M.matrix_line(MATRIX, 'Fair Value Plus').startswith('Fair Value Plus'))
        self.assertIsNone(M.band_of([], 3))

    def test_mvm_section(self):
        m = M.mvm_state(SHEET, MATRIX)
        self.assertEqual((m['value'], m['state'], m['date'].isoformat()), (-6.0, 'Attractive', '2026-11-18'))
        self.assertAlmostEqual(m['prob'], 66.0)
        self.assertIn((datetime.date(2020, 4, 1), -38.0, 'trough'), m['turns'])
        lines, chart = M.mvm_lines(m, SHEET)
        t = '\n'.join(lines)
        self.assertIn('MVM is **−6%** as on 18-Nov-2026 — below its long-period average', t)
        self.assertIn('[policy-valuation-matrix] Attractive (moderately undervalued)', t)
        self.assertEqual((chart['kind'], chart['zones']['above'], chart['badge']['y']), ('band', 'Valuations: Above Long Period Averages', -6.0))
        self.assertTrue(any(n['label'] == "Apr'20 −38%" for n in chart['notes']))
        lines, chart = M.prob_lines(m)
        self.assertIn('**66.0% probability of an up move**', '\n'.join(lines))
        self.assertEqual([r['x'] for r in chart['refs']], [-20, -10, 10])
        self.assertEqual(chart['current'], {'x': -6.0, 'y': 66.0, 'label': '66.0% (−6% discount)'})

    def test_turning_points(self):
        pts = [(datetime.date(2020, 1, i + 1), v) for i, v in enumerate([0, 5, 12, 4, -9, -2, 8, 3])]
        self.assertEqual([(p[1], p[2]) for p in M.turning_points(pts, 10)], [(0, 'trough'), (12, 'peak'), (-9, 'trough')])


class EarningsTest(unittest.TestCase):
    def test_matrix_and_summary(self):
        em = M.earnings_matrix(SHEET)
        self.assertEqual(em['order'], M.INDICES)
        self.assertEqual(em['cells']['Nifty 500']['1Y'], {'revenue': 15.9, 'op': 13.5, 'pat': 15.1})     # "Annual" → 1Y
        self.assertEqual(em['cells']['Nifty 100']['3Y CAGR']['pat'], 14.5)                               # "3Y" → 3Y CAGR
        s = M.earnings_summary(em)
        self.assertEqual((s['1Y']['lead'], s['1Y']['lag']), (('Nifty Smallcap 250', 19.6), ('Nifty Midcap 150', 4.1)))
        self.assertEqual(s['3Y CAGR']['leverage'], M.INDICES)
        later = dict(SHEET, earnings=SHEET['earnings'] + [{'index': 'Nifty 500', 'horizon': 'Quarterly', 'revenue': 1, 'op': 2, 'pat': 3}])
        self.assertEqual(M.earnings_matrix(later)['cells']['Nifty 500']['Quarterly']['pat'], 3)       # a later row replaces
        lines, chart = M.earnings_lines(em)
        t = '\n'.join(lines)
        self.assertIn('| Nifty Midcap 150 | 5.3% | 3.9% | 4.6% | 15.8% | 11.1% | 4.1% | 11.3% | 12.2% | 14.1% |', t)
        self.assertIn('1Y PAT: highest Nifty Smallcap 250 (19.6%), lowest Nifty Midcap 150 (4.1%)', t)
        self.assertEqual(chart['shade'], [2, 5, 8])
        self.assertEqual(len(chart['rows'][0]['values']), 9)

    def test_missing(self):
        self.assertIn('Not in uploaded macro sheet', M.earnings_lines(M.earnings_matrix({}))[0][0])


class RegimeTest(unittest.TestCase):
    def test_cagr_and_dollar_terms(self):
        pts = M._series(growth('2001-09', 120, 100, 0.01))
        self.assertAlmostEqual(M.cagr(pts, datetime.date(2001, 9, 1), datetime.date(2011, 8, 1)), (1.01 ** 12 - 1) * 100, places=1)   # months are not equal lengths
        self.assertIsNone(M.cagr(pts, datetime.date(1995, 1, 1), datetime.date(2011, 8, 1)))           # the data does not reach back
        u = M.usd(M._series(growth('2005-09', 24, 100, 0.02)), M._series(growth('2005-09', 24, 50, 0.005)))
        self.assertAlmostEqual(u[1][1] / u[0][1], 1.02 / 1.005)
        self.assertEqual(M.tnx([(datetime.date(2020, 1, 1), 42.5)])[0][1], 4.25)

    def test_regimes_live_and_uploaded(self):
        rg = M.regimes(SHEET, live())['regimes']
        self.assertEqual([r['spx_src'] for r in rg], ['live', 'live', 'live'])
        self.assertAlmostEqual(rg[1]['spx'], (1.01 ** 12 - 1) * 100, places=1)
        self.assertEqual(rg[0]['n500_src'], None)                     # Nifty 500 history starts in 2005: not live, nothing uploaded
        self.assertEqual(rg[2]['n500_src'], 'live')
        self.assertAlmostEqual(rg[0]['avg'], (111 * 4.6 + 2.4) / 112)          # Sep-2001 … Dec-2010, the last month already low
        lines, chart = M.yield_lines({'yield': M.tnx(M._series(live()['MAC:TNX']['series'])), 'regimes': rg})
        t = '\n'.join(lines)
        self.assertIn('**Higher bond yield, lower return', t)
        self.assertEqual(chart['caption'], 'Higher Bond Yield, Lower Return')
        rg2 = M.regimes(SHEET, {})['regimes']
        self.assertEqual((rg2[2]['spx'], rg2[2]['spx_src'], rg2[0]['spx']), (9.9, 'uploaded', None))


class AnswerTest(unittest.TestCase):
    def setUp(self):
        self.store = dbmod.Store(os.path.join(tempfile.mkdtemp(), 'ria.sqlite'))

    def tearDown(self):
        self.store.close()

    def ask(self, q, sheet=SHEET, quotes=None):
        first = M.answer({'q': q, 'macro': sheet, 'matrix': MATRIX}, self.store)
        if not first.get('need'):
            return first
        return M.answer({'q': q, 'macro': sheet, 'matrix': MATRIX, 'quotes': live() if quotes is None else quotes}, self.store)

    def test_routing(self):
        self.assertEqual(M.asks('market valuation'), M.ORDER)
        self.assertEqual(M.asks('MVM kya hai'), ['mvm', 'prob'])
        self.assertEqual(M.asks('then and now macro'), ['thennow'])
        self.assertEqual(M.asks('gold vs equity valuation'), ['gold'])
        self.assertEqual(M.asks('up market probability'), ['prob'])
        self.assertEqual(M.asks('index earnings growth'), ['earnings'])
        self.assertEqual(M.asks('alpha strategy comparison'), ['strategy'])
        self.assertEqual(M.asks('US 10Y yield and market returns'), ['yields'])
        for q in ('valuation matrix policy kya hai', 'market valuation matrix', 'SBI Gold Fund kaisa hai', 'TCS kaisa hai', 'Reliance ka price'):
            self.assertEqual(M.asks(q), [], q)
        self.assertFalse(router.answer({'q': 'market valuation', 'trendlyne': {}, 'stores': {}})['handled'])

    def test_full_answer(self):
        a = self.ask('market valuation & macro outlook')
        t = a['answer']
        heads = ['**📊 Market Valuation, Macro & Asset-Allocation Insights**', 'Market backdrop: MVM −6% (18-Nov-2026) — Attractive; gold +29% vs its long-term average (Trim / Reduce Gold zone).']
        heads += ['**%s**' % M.TITLES[k] for k in M.ORDER]
        at = [t.index(h) for h in heads]
        self.assertEqual(at, sorted(at))
        self.assertEqual([c['kind'] for c in a['charts']], ['band', 'scurve', 'band', 'heat', 'regime', 'spectrum'])
        self.assertEqual(len(a['sections']), 7)
        for k in ('Sources — Macro sheet: ZZ Research, as of 23-Nov-2026', 'Live: Yahoo Finance', 'Past performance may or may not be sustained',
                  'human advisor & client approval is mandatory', 'Illustrative — not measured data', 'Live cross-check (not the firm’s model)'):
            self.assertIn(k, t)
        self.assertIsNone(BAD.search(json.dumps(a)))
        self.assertEqual(a['state']['band'], 'Attractive')

    def test_focused_answer_keeps_the_whole_report(self):
        a = self.ask('gold vs equity valuation')
        self.assertEqual(a['focus'], ['gold'])
        self.assertIn('**📊 Gold Relative Valuation**', a['answer'])
        self.assertNotIn('Then & Now', a['answer'])
        self.assertEqual([c['id'] for c in a['charts']], ['gold'])
        self.assertEqual(len(a['sections']), 7)                     # the PDF report is always whole
        self.assertEqual(a['actions'][0]['q'], 'market valuation & macro outlook')

    def test_nothing_uploaded_and_feed_down(self):
        a = self.ask('market valuation', sheet={}, quotes={})
        t = a['answer']
        self.assertGreaterEqual(t.count('Not in uploaded macro sheet'), 6)
        self.assertIn('US 10Y yield history: not available from the live feed', t)
        self.assertIn('Live: the feed did not answer', t)
        self.assertEqual([c['kind'] for c in a['charts']], ['spectrum'])
        self.assertIsNone(BAD.search(t))

    def test_last_good_live_fetch_is_reused_and_labelled(self):
        self.ask('market valuation')
        a = self.ask('market valuation', quotes={})
        self.assertIn('some series from the last good fetch', a['answer'])
        self.assertIn('US 10Y Treasury yield: **4.40%**', a['answer'])


if __name__ == '__main__':
    unittest.main()
