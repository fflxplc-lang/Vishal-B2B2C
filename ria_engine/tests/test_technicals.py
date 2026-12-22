"""The technical & intraday trade setup: pivots, ATR, stops and targets, R:R and the setup kind — from made-up candles.

    python3 -m unittest ria_engine.tests.test_technicals -v
"""
import datetime
import math
import re
import unittest

from ria_engine.research import technicals as TX

BAD = re.compile(r'\b(buy|sell|buying|selling|buyers?|sellers?)\b', re.I)


def sessions(n, end='2026-12-02'):
    d, out = datetime.date.fromisoformat(end), []
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d -= datetime.timedelta(days=1)
    return out[::-1]


def daily(closes, spread=0.006, vol=1_000_000, last_vol=None, end='2026-12-02'):
    """[date, open, high, low, close, volume] from closes: open at the previous close, a small range around the body."""
    days, out = sessions(len(closes), end), []
    for i, c in enumerate(closes):
        o = closes[i - 1] if i else c
        out.append([days[i], round(o, 2), round(max(o, c) * (1 + spread), 2), round(min(o, c) * (1 - spread), 2), round(c, 2), vol])
    if last_vol:
        out[-1][5] = last_vol
    return out


def intraday(day_closes, day='2026-12-02', vol=50_000):
    """15-minute candles for sessions ending on `day`: {date: [closes…]} in order → [ISO UTC time, o, h, l, c, v]."""
    out = []
    for d, cl in day_closes:
        t = datetime.datetime.fromisoformat(d + 'T03:45:00')        # 09:15 IST
        for i, c in enumerate(cl):
            o = cl[i - 1] if i else c
            out.append([(t + datetime.timedelta(minutes=15 * i)).strftime('%Y-%m-%dT%H:%M:%S.000Z'), o, max(o, c) + 0.5, min(o, c) - 0.5, c, vol])
    return {'interval': '15m', 'range': '5d', 'bars': out}


def qd(bars, price=None, time='2026-12-02T10:00:00Z', intra=None):
    p = price if price is not None else bars[-1][4]
    d = {'quote': {'symbol': 'ZZTEST.NS', 'price': p, 'time': time}, 'ohlc': bars, 'source': 'Yahoo Finance', 'fetchedAt': time}
    if intra is not None:
        d['intraday'] = intra
    return d


def uptrend_breakout():
    up = [1000 + i * 1.25 + 12 * math.sin(i / 1.6) for i in range(240)]
    flat = [up[-1] + 6 * math.sin(i) for i in range(20)]
    return daily(up + flat + [flat[-1] * 1.03], last_vol=3_000_000)


def downtrend_breakdown():
    dn = [1300 - i * 1.25 + 12 * math.sin(i / 1.6) for i in range(240)]
    flat = [dn[-1] + 6 * math.sin(i) for i in range(20)]
    return daily(dn + flat + [flat[-1] * 0.97], last_vol=3_000_000)


def sideways():
    return daily([1000 + 25 * math.sin(i / 3.0) for i in range(255)])


def washout_then_bounce():
    base = [1200 + 8 * math.sin(i / 2.0) for i in range(200)]
    fall = [base[-1] * (1 - 0.012 * (i + 1)) for i in range(40)]
    bounce = [fall[-1] * (1 + 0.015 * (i + 1)) for i in range(3)]
    return daily(base + fall + bounce)


class FormulaTest(unittest.TestCase):
    def test_classic_pivots(self):
        p = TX.classic_pivots(110, 90, 100)
        self.assertEqual({k: round(v, 4) for k, v in p.items()}, {'P': 100, 'R1': 110, 'S1': 90, 'R2': 120, 'S2': 80})
        p = TX.classic_pivots(1452.4, 1418.1, 1440.0)              # P = (H+L+C)/3, R1 = 2P−L, S1 = 2P−H, R2 = P+(H−L), S2 = P−(H−L)
        P = (1452.4 + 1418.1 + 1440.0) / 3
        self.assertAlmostEqual(p['P'], P)
        self.assertAlmostEqual(p['R1'], 2 * P - 1418.1)
        self.assertAlmostEqual(p['S1'], 2 * P - 1452.4)
        self.assertAlmostEqual(p['R2'], P + 34.3)
        self.assertAlmostEqual(p['S2'], P - 34.3)

    def test_camarilla(self):
        c = TX.camarilla(110, 90, 100)
        self.assertEqual({k: round(v, 4) for k, v in c.items()}, {'H3': 105.5, 'L3': 94.5, 'H4': 111, 'L4': 89})

    def test_atr_is_wilders(self):
        flat = [(100, 101, 99, 100)] * 20                            # every true range is 2
        self.assertAlmostEqual(TX.atr(flat), 2.0)
        self.assertIsNone(TX.atr(flat[:14]))                        # needs 14 ranges after the first bar
        gap = flat[:15] + [(104, 106, 103, 105)]                    # true range max(3, |106−100|, |103−100|) = 6
        self.assertAlmostEqual(TX.atr(gap), (2.0 * 13 + 6) / 14)

    def test_rsi_and_vwap(self):
        self.assertEqual(TX.rsi_series(list(range(100, 120)))[-1], 100.0)
        zig = [100 + (i % 2) for i in range(40)]                    # equal rises and falls
        self.assertAlmostEqual(TX.rsi_series(zig)[-1], 50.0, delta=4)
        bars = [['t', 0, 11, 9, 10, 100], ['t', 0, 22, 18, 20, 300]]   # typical prices 10 and 20
        self.assertAlmostEqual(TX.vwap(bars), (10 * 100 + 20 * 300) / 400)
        self.assertIsNone(TX.vwap([['t', 0, 11, 9, 10, 0]]))          # an index has no volume: no VWAP


class PlanTest(unittest.TestCase):
    """Stops, targets and R:R from given zones — every number worked by hand."""

    def state(self, zones, trend='Bullish'):
        R = sorted([z for z in zones if z[0] > 100], key=lambda z: z[0])[:2]
        S = sorted([z for z in zones if z[0] < 100], key=lambda z: -z[0])[:2]
        return {'price': 100.0, 'atr': 2.0, 'zones': zones, 'R': R, 'S': S, 'trend': {'label': trend},
                'setup': {'kind': 'Range', 'side': 0, 'level': None}}

    def test_range_long_and_short(self):
        s = self.state([(96, 'a', 1), (98.9, 'b', 1), (101, 'r1', 1), (104, 'r2', 1), (108, 'x', 1)])
        lg = TX._plan(s, 1)
        # trigger: R1 101 + 0.1×ATR; the stop below R1 is only 0.4 away, so it widens to 0.4×ATR = 0.8
        self.assertAlmostEqual(lg['entry'], 101.2)
        self.assertAlmostEqual(lg['sl'], 100.4)
        self.assertEqual(lg['clamp'], 'floor')
        self.assertEqual(lg['t1'][0], 104)
        self.assertEqual(lg['t2'][0], 108)
        self.assertAlmostEqual(lg['rr1'], 3.5)                       # (104 − 101.2) / 0.8
        self.assertAlmostEqual(lg['rr2'], 8.5)
        self.assertFalse(lg['weak'])
        self.assertFalse(lg['against'])
        sh = TX._plan(s, -1)
        self.assertAlmostEqual(sh['entry'], 98.7)                     # S1 98.9 − 0.2
        self.assertAlmostEqual(sh['sl'], 99.5)
        self.assertEqual(sh['t1'][0], 96)
        self.assertAlmostEqual(sh['t2'][0], 94.0)                     # no zone below: the farther of T1 − ATR and entry − 2×ATR
        self.assertIn('ATR(14) projection', sh['t2'][1])
        self.assertAlmostEqual(sh['rr1'], 2.7 / 0.8)
        self.assertTrue(sh['against'])                               # short against a bullish daily trend

    def test_stop_is_capped_at_one_atr(self):
        s = self.state([(90, 'far', 1), (101, 'r1', 1), (106, 'r2', 1)])
        s['setup'] = {'kind': 'Reversal', 'side': 1, 'level': 90}
        s['S'] = [(90, 'far', 1), (85, 'ATR', 0)]
        lg = TX._plan(s, 1)
        self.assertAlmostEqual(lg['entry'], 100.0)                    # a reversal is taken around the LTP
        self.assertAlmostEqual(lg['sl'], 98.0)                        # S1 at 90 is 5 ATR away: capped at 1×ATR
        self.assertEqual(lg['clamp'], 'cap')

    def test_capped_stop_is_worded_as_the_atr_stop(self):
        s = self.state([(90, 'far', 1), (101, 'r1', 1), (106, 'r2', 1)])
        s['setup'] = {'kind': 'Reversal', 'side': 1, 'level': 90}
        s['S'] = [(90, 'far', 1), (85, 'ATR', 0)]
        st = dict(s, rsi=40.0, macd=(1, 0.5, 0.5), intraday=None, vol_d=None)
        en = '\n'.join(TX._plan_lines(st, TX._plan(s, 1), 'en'))
        self.assertIn('**Stop-loss:** ₹98.00 (−2.00%) — 1× ATR from the entry (S1 ₹90.00, below, is farther than 1× ATR)', en)
        hi = '\n'.join(TX._plan_lines(st, TX._plan(s, 1), 'hi'))
        self.assertIn('jab tak S1 ₹90.00 ke upar rahe', hi)
        self.assertNotRegex(hi, r'\b(the|while|holds|below|above)\b')

    def test_rr_below_one_and_a_half_is_flagged(self):
        s = self.state([(98.9, 'b', 1), (101, 'r1', 1), (102, 'near', 1)])
        lg = TX._plan(s, 1)
        self.assertEqual(lg['t1'][0], 102)
        self.assertAlmostEqual(lg['rr1'], 1.0)                       # (102 − 101.2) / 0.8
        self.assertTrue(lg['weak'])
        # the entry that would give exactly 1:1.5 to T1: (102 + 1.5 × 100.4) / 2.5
        b = lg['better']
        self.assertAlmostEqual(b, 101.04)
        self.assertAlmostEqual((102 - b) / (b - lg['sl']), 1.5)
        lines = '\n'.join(TX._plan_lines(dict(s, rsi=55.0, macd=(1, 0.5, 0.5), intraday=None, vol_d=1.1), lg, 'en'))
        self.assertIn('⚠️ R:R 1:1 is below 1:1.5', lines)
        self.assertIn('an entry near ₹101.04 would give 1:1.5', lines)
        self.assertEqual([TX._x(v) for v in (0.75, 3.5, 2.0, 1.875)], ['0.75', '3.5', '2', '1.88'])

    def test_targets_follow_the_table_levels(self):
        # 101.6 is too close to R1 (101) to be a level of its own, so T1 is the next one, 104
        s = self.state([(98.9, 'b', 1), (101, 'r1', 1), (101.6, 'close', 1), (104, 'r2', 1)])
        self.assertEqual(TX._plan(s, 1)['t1'][0], 104)


class SetupTest(unittest.TestCase):
    def test_breakout(self):
        s = TX.compute(qd(uptrend_breakout()))
        self.assertEqual(s['setup']['kind'], 'Breakout')
        self.assertEqual(s['trend']['label'], 'Bullish')
        self.assertGreater(s['price'], s['hi20'])
        self.assertTrue(s['setup']['vol'].startswith('volume-confirmed (3.0× average)'), s['setup']['vol'])   # a completed session at 3× volume
        lg = s['long']
        self.assertTrue(lg['at_ltp'])
        self.assertLess(lg['sl'], lg['entry'])
        self.assertLess(lg['entry'], lg['t1'][0])
        self.assertLess(lg['t1'][0], lg['t2'][0])
        self.assertGreaterEqual(lg['risk'], 0.4 * s['atr'] - 1e-9)
        self.assertLessEqual(lg['risk'], 1.0 * s['atr'] + 1e-9)
        self.assertAlmostEqual(lg['rr1'], (lg['t1'][0] - lg['entry']) / (lg['entry'] - lg['sl']))
        sh = s['short']
        self.assertGreater(sh['sl'], sh['entry'])
        self.assertGreater(sh['entry'], sh['t1'][0])
        self.assertTrue(sh['against'])

    def test_breakdown(self):
        s = TX.compute(qd(downtrend_breakdown()))
        self.assertEqual(s['setup']['kind'], 'Breakdown')
        self.assertEqual(s['trend']['label'], 'Bearish')
        self.assertLess(s['price'], s['lo20'])
        self.assertTrue(s['short']['at_ltp'])
        self.assertTrue(s['short']['with_trend'])

    def test_reversal(self):
        s = TX.compute(qd(washout_then_bounce()))
        self.assertEqual((s['setup']['kind'], s['setup']['side']), ('Reversal', 1))
        self.assertIn('bullish reversal', s['setup']['what'])

    def test_range(self):
        s = TX.compute(qd(sideways()))
        self.assertEqual(s['setup']['kind'], 'Range')
        self.assertEqual(s['trend']['label'], 'Sideways (Mixed)')

    def test_supports_below_and_resistances_above(self):
        for bars in (uptrend_breakout(), downtrend_breakdown(), sideways(), washout_then_bounce()):
            s = TX.compute(qd(bars))
            p = s['price']
            self.assertTrue(s['S'][1][0] < s['S'][0][0] < p < s['R'][0][0] < s['R'][1][0])

    def test_pivots_come_from_the_last_completed_session(self):
        bars = sideways()
        # 13:30 IST: today's bar is still trading, so yesterday's session sets the pivots
        s = TX.compute(qd(bars, time='2026-12-02T08:00:00Z'))
        h, lo, c = bars[-2][2], bars[-2][3], bars[-2][4]
        self.assertEqual(s['ref_day'], bars[-2][0])
        self.assertAlmostEqual(s['pivots']['P'], (h + lo + c) / 3)
        # after the close, today's session sets the next session's pivots
        s = TX.compute(qd(bars, time='2026-12-02T10:05:00Z'))
        self.assertEqual(s['ref_day'], bars[-1][0])

    def test_no_candles_no_setup(self):
        self.assertIsNone(TX.compute({'quote': {'price': 100, 'time': '2026-12-02T10:00:00Z'}}))
        self.assertIsNone(TX.compute(qd(sideways()[:20])))
        self.assertEqual(TX.section({'quote': {'price': 100}}, 'en'), ([], None))


class WordsTest(unittest.TestCase):
    def test_sections_in_order_with_intraday(self):
        bars = uptrend_breakout()
        p = bars[-1][4]
        days = sessions(5)
        intra = intraday([(d, [p * (0.99 + 0.0004 * i) for i in range(25)]) for d in days])
        lines, s = TX.section(qd(bars, time='2026-12-02T08:00:00Z', intra=intra), 'en', 'As of 02-Dec-2026 13:30 IST · Source: Yahoo Finance')
        t = '\n'.join(lines)
        heads = ['**📈 Technical & Intraday Trade Setup**', '**1 · Market Trend — Bullish**', '**2 · Trade Setup — Breakout**', '**3 · Support & Resistance**',
                 '**4 · Intraday Bullish (Long) Setup**', '**5 · Intraday Bearish (Short) Setup**']
        at = [t.index(h) for h in heads]
        self.assertEqual(at, sorted(at))
        for k in ('| R2 |', '| R1 |', '| **LTP** |', '| S1 |', '| S2 |', 'Classic pivots (from the 01-Dec-2026 session)', 'Camarilla: H3',
                  'VWAP ₹', 'ATR(14) 15-min ₹', 'ATR(14) daily ₹', 'RSI(14)', 'MACD', 'ADX', 'DMA alignment: LTP', 'Entry / trigger', 'Stop-loss', 'T1 ₹', 'T2 ₹',
                  'Risk : reward:** 1:', 'a 15-minute candle closes below', 'Computed from 5 sessions of 15-minute candles', 'As of 02-Dec-2026 13:30 IST · Source: Yahoo Finance'):
            self.assertIn(k, t)
        self.assertIsNone(BAD.search(t))
        self.assertEqual(s['intraday']['sessions'], 5)
        sess = intra['bars'][-25:]
        self.assertAlmostEqual(s['intraday']['vwap'], sum((b[2] + b[3] + b[4]) / 3 * b[5] for b in sess) / sum(b[5] for b in sess))

    def test_daily_only_says_so(self):
        lines, s = TX.section(qd(sideways()), 'en', 'As of x')
        t = '\n'.join(lines)
        self.assertIn('Computed from daily OHLCV — no intraday candles from the feed', t)
        self.assertIn('a daily close above', t)
        self.assertNotIn('VWAP ₹', t)
        self.assertIsNone(s['intraday'])

    def test_hinglish(self):
        lines, _ = TX.section(qd(sideways()), 'hi', '')
        t = '\n'.join(lines)
        for k in ('**📈 Technical aur Intraday Trade Setup**', '**3 · Support aur Resistance**', '**4 · Intraday Bullish (Long) Setup**',
                  '**5 · Intraday Bearish (Short) Setup**', 'Confirmation (tabhi jab)', 'Sirf daily OHLCV se nikala gaya'):
            self.assertIn(k, t)
        self.assertIsNone(BAD.search(t))
        self.assertIn('Sirf educational / advisor reference', '\n'.join(TX.footer('hi')))
        self.assertIn('Educational / advisor reference only', '\n'.join(TX.footer('en')))


if __name__ == '__main__':
    unittest.main()
