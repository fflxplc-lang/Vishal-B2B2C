"""Technical & intraday trade setup for one stock, worked out from the candles Node fetched. Standard library only.

In: the quote (LTP and its time), the year's daily candles [date, open, high, low, close, volume] and, when the feed
has them, 15-minute candles [ISO time, open, high, low, close, volume]. Every level below comes from those candles;
a figure that cannot be worked out is left out, never estimated. With no 15-minute candles the setup is worked out
from the daily candles alone and says so.

Wording: Bullish (Long) / Bearish (Short), entry / trigger, stop-loss, targets. Never the words for placing orders.
"""
import datetime
import math

N = 14                  # RSI, ATR, ADX
SWING = 3               # a swing high / low is the extreme of the 3 sessions either side of it
LOOKBACK = 120          # sessions searched for swing levels
MIN_RR = 1.5            # below 1:1.5 the setup is flagged
SL_MIN, SL_MAX = 0.4, 1.0   # the stop sits between 0.4× and 1× the daily ATR from the entry


# ---------------------------------------------------------------------------
# indicators
# ---------------------------------------------------------------------------

def sma(xs, n):
    return sum(xs[-n:]) / n if len(xs) >= n else None


def ema_series(xs, n):
    if len(xs) < n:
        return []
    k = 2.0 / (n + 1)
    e = sum(xs[:n]) / n
    out = [None] * (n - 1) + [e]
    for x in xs[n:]:
        e = x * k + e * (1 - k)
        out.append(e)
    return out


def rsi_series(closes, n=N):
    """Wilder's RSI, one value per close (None until there are n changes)."""
    out = [None] * len(closes)
    if len(closes) <= n:
        return out
    ch = [closes[i] - closes[i - 1] for i in range(1, len(closes))]
    ag = sum(max(c, 0) for c in ch[:n]) / n
    al = sum(max(-c, 0) for c in ch[:n]) / n

    def val(g, lo):
        return 100.0 if lo == 0 else 100 - 100 / (1 + g / lo)
    out[n] = val(ag, al)
    for i in range(n, len(ch)):
        ag = (ag * (n - 1) + max(ch[i], 0)) / n
        al = (al * (n - 1) + max(-ch[i], 0)) / n
        out[i + 1] = val(ag, al)
    return out


def macd_series(closes):
    """[(macd, signal, histogram)] for each close once the 26-period EMA and the 9-period signal exist."""
    e12, e26 = ema_series(closes, 12), ema_series(closes, 26)
    if not e26:
        return []
    line = [a - b for a, b in zip(e12[25:], e26[25:])]
    sig = ema_series(line, 9)
    return [(m, s, m - s) for m, s in zip(line[8:], sig[8:])] if sig else []


def true_ranges(bars):
    """bars: [(open, high, low, close)]. The first bar has no previous close, so its range is high − low."""
    out = []
    for i, b in enumerate(bars):
        h, lo = b[1], b[2]
        if i == 0:
            out.append(h - lo)
        else:
            pc = bars[i - 1][3]
            out.append(max(h - lo, abs(h - pc), abs(lo - pc)))
    return out


def atr(bars, n=N):
    """Wilder's average true range; None with fewer than n + 1 bars."""
    tr = true_ranges(bars)[1:]
    if len(tr) < n:
        return None
    a = sum(tr[:n]) / n
    for x in tr[n:]:
        a = (a * (n - 1) + x) / n
    return a


def adx(bars, n=N):
    """Wilder's ADX with +DI and −DI: (adx, plus_di, minus_di), or None with fewer than 2n + 1 bars."""
    if len(bars) < 2 * n + 1:
        return None
    tr, pdm, mdm = [], [], []
    for i in range(1, len(bars)):
        h, lo, ph, pl, pc = bars[i][1], bars[i][2], bars[i - 1][1], bars[i - 1][2], bars[i - 1][3]
        up, dn = h - ph, pl - lo
        pdm.append(up if up > dn and up > 0 else 0.0)
        mdm.append(dn if dn > up and dn > 0 else 0.0)
        tr.append(max(h - lo, abs(h - pc), abs(lo - pc)))
    s_tr, s_p, s_m = sum(tr[:n]), sum(pdm[:n]), sum(mdm[:n])
    dxs, pdi, mdi = [], 0.0, 0.0
    for i in range(n, len(tr) + 1):
        if i > n:
            s_tr = s_tr - s_tr / n + tr[i - 1]
            s_p = s_p - s_p / n + pdm[i - 1]
            s_m = s_m - s_m / n + mdm[i - 1]
        pdi = 100 * s_p / s_tr if s_tr else 0.0
        mdi = 100 * s_m / s_tr if s_tr else 0.0
        dxs.append(100 * abs(pdi - mdi) / (pdi + mdi) if pdi + mdi else 0.0)
    if len(dxs) < n:
        return None
    a = sum(dxs[:n]) / n
    for x in dxs[n:]:
        a = (a * (n - 1) + x) / n
    return a, pdi, mdi


def classic_pivots(h, lo, c):
    p = (h + lo + c) / 3
    return {'P': p, 'R1': 2 * p - lo, 'S1': 2 * p - h, 'R2': p + (h - lo), 'S2': p - (h - lo)}


def camarilla(h, lo, c):
    r = h - lo
    return {'H3': c + r * 1.1 / 4, 'L3': c - r * 1.1 / 4, 'H4': c + r * 1.1 / 2, 'L4': c - r * 1.1 / 2}


def vwap(bars):
    """Volume-weighted average of the typical price; None when the feed gives no volume (an index)."""
    v = sum(b[5] for b in bars)
    return sum((b[2] + b[3] + b[4]) / 3 * b[5] for b in bars) / v if v > 0 else None


def swings(bars, k=SWING):
    """Swing highs and lows: [(level, 'high'|'low')], from bars [date, o, h, l, c, v]. The last k bars cannot be confirmed yet."""
    out = []
    for i in range(k, len(bars) - k):
        win = bars[i - k:i + k + 1]
        if bars[i][2] >= max(b[2] for b in win) and bars[i][2] > max(b[2] for b in win[:k]):
            out.append((bars[i][2], 'high'))
        if bars[i][3] <= min(b[3] for b in win) and bars[i][3] < min(b[3] for b in win[:k]):
            out.append((bars[i][3], 'low'))
    return out


def cluster(points, tol):
    """Group levels within `tol` of the group's first level. points: [(level, label, weight)] → [(level, [labels], weight)]."""
    out = []
    for lv, lab, w in sorted(points, key=lambda x: x[0]):
        if out and lv - out[-1]['first'] <= tol:
            g = out[-1]
            g['lv'].append(lv)
            g['w'] += w
            if lab not in g['labels']:
                g['labels'].append(lab)
        else:
            out.append({'first': lv, 'lv': [lv], 'labels': [lab], 'w': w})
    return [(sum(g['lv']) / len(g['lv']), g['labels'], g['w']) for g in out]


# ---------------------------------------------------------------------------
# the setup
# ---------------------------------------------------------------------------

def _ist(iso):
    try:
        t = datetime.datetime.fromisoformat(str(iso).replace('Z', '+00:00'))
    except (TypeError, ValueError):
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=datetime.timezone.utc)
    return (t + datetime.timedelta(hours=5, minutes=30)).replace(tzinfo=None)


def _ok(b, first=str):
    try:
        return isinstance(b[0], first) and all(isinstance(x, (int, float)) and x == x for x in b[1:5]) and b[2] >= b[3] > 0
    except (TypeError, IndexError):
        return False


CLOSE = datetime.time(15, 30)


def compute(qd):
    """The whole setup as numbers, or None (with no daily candles there is nothing to work from)."""
    q = (qd or {}).get('quote') or {}
    price = q.get('price')
    daily = [[b[0], float(b[1]), float(b[2]), float(b[3]), float(b[4]), float(b[5] or 0) if len(b) > 5 else 0.0]
             for b in ((qd or {}).get('ohlc') or []) if _ok(b)]
    if not isinstance(price, (int, float)) or price <= 0 or len(daily) < 30:
        return None
    qt = _ist(q.get('time'))
    qday = qt.date().isoformat() if qt else daily[-1][0]
    forming = False         # is the last daily bar a session still trading (or a bar made up from the LTP alone)?
    if daily[-1][0] == qday:
        b = daily[-1]
        b[4] = price
        b[2], b[3] = max(b[2], price), min(b[3], price)
        forming = bool(qt and qt.time() < CLOSE)
    elif qday > daily[-1][0]:
        daily.append([qday, price, price, price, price, 0.0])
        forming = True
    ref = daily[-2] if forming else daily[-1]           # the last completed session: the pivots come from it
    cur = daily[-1]
    bars = [(b[1], b[2], b[3], b[4]) for b in daily]
    closes = [b[4] for b in daily]
    atr_d = atr(bars)
    if not atr_d:
        return None
    s = {'price': price, 'time': q.get('time'), 'qday': qday, 'forming': forming, 'ref_day': ref[0],
         'sma20': sma(closes, 20), 'sma50': sma(closes, 50), 'sma200': sma(closes, 200), 'atr': atr_d}
    rs = rsi_series(closes)
    s['rsi'] = rs[-1]
    s['rsi5'] = [x for x in rs[-5:] if x is not None]
    mc = macd_series(closes)
    s['macd'] = mc[-1] if mc else None
    s['macd_hist'] = [x[2] for x in mc[-4:]]
    s['adx'] = adx(bars)
    # volume: the last completed session against the 20 before it
    ri = len(daily) - (2 if forming else 1)
    prev20 = [b[5] for b in daily[max(0, ri - 20):ri]]
    avg = sum(prev20) / len(prev20) if len(prev20) == 20 else 0
    s['vol_d'] = daily[ri][5] / avg if avg > 0 and daily[ri][5] > 0 else None
    # the 20 sessions before the current one: the band a breakout or breakdown leaves
    band = daily[-21:-1]
    s['hi20'], s['lo20'] = max(b[2] for b in band), min(b[3] for b in band)
    s['pivots'] = classic_pivots(ref[2], ref[3], ref[4])
    s['cam'] = camarilla(ref[2], ref[3], ref[4])
    s['prev'] = {'high': ref[2], 'low': ref[3], 'close': ref[4]}
    # 15-minute candles: VWAP and the day's range for the latest session, intraday ATR and volume
    ib = [[b[0], float(b[1]), float(b[2]), float(b[3]), float(b[4]), float(b[5] or 0) if len(b) > 5 else 0.0]
          for b in (((qd or {}).get('intraday') or {}).get('bars') or []) if _ok(b) and _ist(b[0])]
    s['intraday'] = None
    if len(ib) >= N + 1:
        last_day = _ist(ib[-1][0]).date()
        sess = [b for b in ib if _ist(b[0]).date() == last_day]
        iv20 = [b[5] for b in ib[-21:-1]]
        iavg = sum(iv20) / len(iv20) if len(iv20) == 20 else 0
        s['intraday'] = {'interval': ((qd or {}).get('intraday') or {}).get('interval') or '15m', 'bars': len(ib), 'sessions': len({_ist(b[0]).date() for b in ib}),
                         'day': last_day.isoformat(), 'atr': atr([(b[1], b[2], b[3], b[4]) for b in ib]), 'vwap': vwap(sess),
                         'day_high': max(b[2] for b in sess), 'day_low': min(b[3] for b in sess),
                         'vol': ib[-1][5] / iavg if iavg > 0 and ib[-1][5] > 0 else None, 'last_time': ib[-1][0]}
    s['trend'] = _trend(s)
    s['zones'] = _zones(s, daily, ri)
    s['setup'] = _setup(s)
    s['long'] = _plan(s, 1)
    s['short'] = _plan(s, -1)
    return s


def _trend(s):
    p, votes, why = s['price'], 0, []

    def vote(cond, yes, no):
        nonlocal votes
        votes += 1 if cond else -1
        why.append(yes if cond else no)
    for n in (20, 50, 200):
        if s['sma%d' % n]:
            vote(p > s['sma%d' % n], 'above the %d-DMA' % n, 'below the %d-DMA' % n)
    if s['sma50'] and s['sma200']:
        vote(s['sma50'] > s['sma200'], '50-DMA above the 200-DMA', '50-DMA below the 200-DMA')
    if s['macd']:
        vote(s['macd'][0] > s['macd'][1], 'MACD above its signal', 'MACD below its signal')
    if s['rsi'] is not None:
        vote(s['rsi'] >= 50, 'RSI(14) above 50', 'RSI(14) below 50')
    if s['adx'] and s['adx'][0] >= 20:
        vote(s['adx'][1] > s['adx'][2], '+DI above −DI with ADX %d' % round(s['adx'][0]), '−DI above +DI with ADX %d' % round(s['adx'][0]))
    above50 = s['sma50'] is None or p > s['sma50']
    label = 'Bullish' if votes >= 4 and above50 else 'Bearish' if votes <= -4 and not above50 else 'Sideways (Mixed)'
    stack = [('LTP', p)] + [('%d-DMA' % n, s['sma%d' % n]) for n in (20, 50, 200) if s['sma%d' % n]]
    order = [x[0] for x in sorted(stack, key=lambda x: -x[1])]
    names = [x[0] for x in stack]
    align = 'bullish stack' if order == names else 'bearish stack' if order == names[::-1] else 'mixed'
    return {'label': label, 'votes': votes, 'why': why, 'order': order, 'align': align}


def _zones(s, daily, ri):
    """Candidate levels merged into zones: [(level, basis, weight)], low to high."""
    a, p = s['atr'], s['price']
    pts = []
    past = daily[max(0, ri + 1 - LOOKBACK):ri + 1]
    for lv, labels, w in cluster([(lv, 'swing ' + kind, 1) for lv, kind in swings(past)], max(0.25 * a, p * 0.002)):
        kinds = sorted({x.split()[1] for x in labels})
        kind = '/'.join(kinds) if len(kinds) > 1 else kinds[0]
        pts.append((lv, 'swing %s ×%d' % (kind if len(kinds) > 1 else kind + 's', w) if w > 1 else 'swing ' + kind, 1 + w))
    for k, v in s['pivots'].items():
        pts.append((v, 'pivot ' + k, 1))
    for k in ('H3', 'L3', 'H4', 'L4'):
        pts.append((s['cam'][k], 'Camarilla ' + k, 1))
    for n in (20, 50, 200):
        if s['sma%d' % n]:
            pts.append((s['sma%d' % n], '%d-DMA' % n, 2 if n > 20 else 1))
    pts.append((s['prev']['high'], 'previous high', 1))
    pts.append((s['prev']['low'], 'previous low', 1))
    pts.append((s['hi20'], '20-session high', 1))
    pts.append((s['lo20'], '20-session low', 1))
    pts.append((max(b[2] for b in daily), '52-week high', 2))      # from the year of daily candles the feed gave
    pts.append((min(b[3] for b in daily), '52-week low', 2))
    if s['intraday'] and s['intraday']['vwap']:
        pts.append((s['intraday']['vwap'], 'VWAP', 1))
    zones = []
    for lv, labels, w in cluster([(lv, lab, w) for lv, lab, w in pts], max(0.25 * a, p * 0.002)):
        zones.append((lv, ' + '.join(labels[:4]), w))
    return zones


def _ladder(s, side):
    """Zones above (side +1) or below (side −1) the LTP, nearest first, each at least half an ATR beyond the one before."""
    a, p = s['atr'], s['price']
    zs = sorted([z for z in s['zones'] if (z[0] - p) * side > 0.1 * a], key=lambda z: abs(z[0] - p))
    out = []
    for z in zs:
        if not out or (z[0] - out[-1][0]) * side >= 0.5 * a:
            out.append(z)
    return out


def _levels(s, side):
    """Two supports below (side −1) or two resistances above (side +1) the LTP, nearest first; ATR projections where none."""
    a, p = s['atr'], s['price']
    out = _ladder(s, side)[:2]
    while len(out) < 2:
        base = out[-1][0] if out else p
        out.append((base + side * a, 'ATR(14) projection — no %s in the data' % ('resistance above' if side > 0 else 'support below'), 0))
    return out


def _setup(s):
    p, a = s['price'], s['atr']
    s['R'], s['S'] = _levels(s, 1), _levels(s, -1)
    vol = s['intraday']['vol'] if s['intraday'] and s['intraday']['vol'] is not None else s['vol_d']
    volnote = None if vol is None else ('volume-confirmed (%.1f× average)' % vol if vol >= 1.5 else 'not volume-confirmed yet (%.1f× average)' % vol)
    hist = s['macd_hist']
    cross_up = any(hist[i - 1] <= 0 < hist[i] for i in range(1, len(hist)))
    cross_dn = any(hist[i - 1] >= 0 > hist[i] for i in range(1, len(hist)))
    rsi, r5 = s['rsi'], s['rsi5']
    if p > s['hi20']:
        return {'kind': 'Breakout', 'side': 1, 'level': s['hi20'], 'vol': volnote,
                'what': 'LTP is above the prior 20-session high %s' % rs(s['hi20'])}
    if p < s['lo20']:
        return {'kind': 'Breakdown', 'side': -1, 'level': s['lo20'], 'vol': volnote,
                'what': 'LTP is below the prior 20-session low %s' % rs(s['lo20'])}
    near_low, near_high = p - s['lo20'] <= 2 * a, s['hi20'] - p <= 2 * a
    if near_low and ((r5 and min(r5) <= 35 and rsi is not None and rsi > min(r5) + 3) or (cross_up and s['macd'] and s['macd'][0] < 0)):
        why = 'RSI(14) turned up from %.0f' % min(r5) if r5 and min(r5) <= 35 and rsi > min(r5) + 3 else 'MACD crossed above its signal below zero'
        return {'kind': 'Reversal', 'side': 1, 'level': s['S'][0][0], 'vol': volnote,
                'what': 'bullish reversal near the 20-session low %s — %s' % (rs(s['lo20']), why)}
    if near_high and ((r5 and max(r5) >= 70 and rsi is not None and rsi < max(r5) - 3) or (cross_dn and s['macd'] and s['macd'][0] > 0)):
        why = 'RSI(14) turned down from %.0f' % max(r5) if r5 and max(r5) >= 70 and rsi < max(r5) - 3 else 'MACD crossed below its signal above zero'
        return {'kind': 'Reversal', 'side': -1, 'level': s['R'][0][0], 'vol': volnote,
                'what': 'bearish reversal near the 20-session high %s — %s' % (rs(s['hi20']), why)}
    weak = s['adx'] and s['adx'][0] < 20
    return {'kind': 'Range', 'side': 0, 'level': None, 'vol': volnote,
            'what': 'LTP is inside its 20-session band %s – %s%s' % (rs(s['lo20']), rs(s['hi20']), ' (ADX %.0f: no strong trend)' % s['adx'][0] if weak else '')}


def _plan(s, side):
    """One side's plan: entry / trigger, stop-loss, T1 / T2 and R:R, all from the zones and the daily ATR."""
    p, a, st = s['price'], s['atr'], s['setup']
    buf = 0.1 * a
    near = s['R'][0] if side > 0 else s['S'][0]
    if st['side'] == side and st['kind'] == 'Breakout' or st['side'] == side and st['kind'] == 'Breakdown':
        entry, at_ltp, hold = p, True, st['level']
        struct = hold - side * buf
        hold_what = ('broken', 'high' if side > 0 else 'low', rs(hold))
    elif st['kind'] == 'Reversal' and st['side'] == side:
        far = s['S'][0] if side > 0 else s['R'][0]
        entry, at_ltp, hold = p, True, far[0]
        struct = far[0] - side * buf
        hold_what = ('level', 'S1' if side > 0 else 'R1', rs(far[0]))
    else:
        entry, at_ltp, hold = near[0] + side * buf, False, near[0]
        struct = near[0] - side * buf
        hold_what = ('level', 'R1' if side > 0 else 'S1', rs(near[0]))
    d = (entry - struct) * side
    clamp = 'floor' if d < SL_MIN * a else 'cap' if d > SL_MAX * a else None
    d = min(max(d, SL_MIN * a), SL_MAX * a)
    sl = entry - side * d
    ahead = [z for z in _ladder(s, side) if (z[0] - entry) * side >= 0.25 * a]      # the same levels as the S / R table, and beyond
    t1 = ahead[0] if ahead else (entry + side * a, 'ATR(14) projection', 0)
    rest = [z for z in ahead[1:] if (z[0] - t1[0]) * side >= 0.5 * a]
    t2 = rest[0] if rest else (max(t1[0] + side * a, entry + side * 2 * a) if side > 0 else min(t1[0] + side * a, entry + side * 2 * a), 'ATR(14) projection', 0)
    rr1, rr2 = (t1[0] - entry) * side / d, (t2[0] - entry) * side / d
    # the entry that would give 1:1.5 to T1, when this one does not
    better = (t1[0] + MIN_RR * sl) / (1 + MIN_RR) if rr1 < MIN_RR else None
    return {'side': side, 'entry': entry, 'at_ltp': at_ltp, 'hold': hold, 'hold_what': hold_what, 'sl': sl, 'risk': d, 'clamp': clamp,
            't1': t1, 't2': t2, 'rr1': rr1, 'rr2': rr2, 'weak': rr1 < MIN_RR, 'better': better,
            'with_trend': (s['trend']['label'] == 'Bullish') if side > 0 else (s['trend']['label'] == 'Bearish'),
            'against': s['trend']['label'] == ('Bearish' if side > 0 else 'Bullish'),
            'multi_day': abs(t2[0] - entry) > a}


# ---------------------------------------------------------------------------
# the words
# ---------------------------------------------------------------------------

def rs(v):
    return '—' if v is None else '₹{:,.2f}'.format(v)


def pc(v, base, sign=True):
    x = (v / base - 1) * 100
    s = ('%+.2f' if sign else '%.2f') % x
    return s.replace('-', '−') + '%'


W = {
    'en': {'title': '📈 Technical & Intraday Trade Setup', 'trend': '1 · Market Trend', 'setup': '2 · Trade Setup', 'sr': '3 · Support & Resistance',
           'long': '4 · Intraday Bullish (Long) Setup', 'short': '5 · Intraday Bearish (Short) Setup',
           'rest': '6 · Fundamentals, Trendlyne & client exposure', 'foot': '7 · Risk & compliance',
           'entry': 'Entry / trigger', 'sl': 'Stop-loss', 'tg': 'Targets', 'rr': 'Risk : reward', 'conf': 'Confirmation',
           'level': 'Level', 'dist': 'From LTP', 'basis': 'Basis', 'side_with': 'Trend-aligned side', 'none_side': 'neither — the daily trend is mixed',
           'data_daily': 'Computed from daily OHLCV — no intraday candles from the feed, so intraday VWAP and 15-minute confirmation are not available',
           'data_intra': 'Computed from %d sessions of 15-minute candles and a year of daily OHLCV'},
    'hi': {'title': '📈 Technical aur Intraday Trade Setup', 'trend': '1 · Market Trend', 'setup': '2 · Trade Setup', 'sr': '3 · Support aur Resistance',
           'long': '4 · Intraday Bullish (Long) Setup', 'short': '5 · Intraday Bearish (Short) Setup',
           'rest': '6 · Fundamentals, Trendlyne aur client exposure', 'foot': '7 · Risk aur compliance',
           'entry': 'Entry / trigger', 'sl': 'Stop-loss', 'tg': 'Targets', 'rr': 'Risk : reward', 'conf': 'Confirmation (tabhi jab)',
           'level': 'Level', 'dist': 'LTP se', 'basis': 'Basis', 'side_with': 'Trend ki taraf wala side', 'none_side': 'koi nahi — daily trend mixed hai',
           'data_daily': 'Sirf daily OHLCV se nikala gaya — feed se intraday candles nahi mile, isliye intraday VWAP aur 15-minute confirmation available nahi hai',
           'data_intra': '%d sessions ke 15-minute candles aur ek saal ke daily OHLCV se nikala gaya'},
}

FOOT = {
    'en': 'Educational / advisor reference only — levels are computed mechanically from the feed’s candles; this is not a personalised recommendation '
          'or an instruction to trade. Intraday positions carry high risk: any trade needs the advisor’s judgement, the client’s suitability and approval, '
          'and the stop-loss honoured. Not for client reports.',
    'hi': 'Sirf educational / advisor reference — levels feed ke candles se mechanically nikale gaye hain; yeh personalised recommendation ya trade karne '
          'ka instruction nahi hai. Intraday positions mein risk zyada hai: koi bhi trade advisor ke judgement, client ki suitability aur approval ke saath, '
          'aur stop-loss maan kar hi. Client reports ke liye nahi.',
}


def _conf(s, pl, lang):
    side, hi = pl['side'], lang == 'hi'
    intra = s['intraday']
    out = []
    lvl = rs(pl['entry'] if not pl['at_ltp'] else pl['hold'])
    if intra:
        if pl['at_ltp']:
            out.append(('15-minute candles %s ke %s hi rahein' % (lvl, 'upar' if side > 0 else 'neeche')) if hi else
                       '15-minute candles hold %s %s' % ('above' if side > 0 else 'below', lvl))
        else:
            out.append('a 15-minute candle closes %s %s' % ('above' if side > 0 else 'below', lvl) if not hi else
                       '15-minute candle %s ke %s close ho' % (lvl, 'upar' if side > 0 else 'neeche'))
        if intra['vwap']:
            now = ('upar' if hi else 'above') if s['price'] > intra['vwap'] else ('neeche' if hi else 'below')
            out.append(('price VWAP %s ke %s rahe (abhi %s)' % (rs(intra['vwap']), 'upar' if side > 0 else 'neeche', now)) if hi else
                       'price stays %s VWAP %s (now %s)' % ('above' if side > 0 else 'below', rs(intra['vwap']), now))
        v = intra['vol']
        out.append(('trigger candle ka volume apne 20-bar average ka 1.5× ya zyada ho%s' if hi else 'the trigger candle’s volume is at least 1.5× its 20-bar average%s')
                   % (' (last 15-minute bar: %.1f×)' % v if v is not None else ''))
    else:
        out.append(('daily close %s ke %s ho' % (lvl, 'upar' if side > 0 else 'neeche')) if hi else 'a daily close %s %s' % ('above' if side > 0 else 'below', lvl))
        if s['vol_d'] is not None:
            out.append(('volume 20-session average ka 1.5× ya zyada ho (last session: %.1f×)' if hi else 'volume at least 1.5× the 20-session average (last session: %.1f×)') % s['vol_d'])
    if s['rsi'] is not None:
        out.append(('RSI(14) %s 50 rahe (abhi %.1f)' % ('>' if side > 0 else '<', s['rsi'])) if hi else 'RSI(14) %s 50 (now %.1f)' % ('above' if side > 0 else 'below', s['rsi']))
    if s['macd']:
        now = ('upar' if hi else 'above') if s['macd'][0] > s['macd'][1] else ('neeche' if hi else 'below')
        out.append(('MACD signal line ke %s ho (abhi %s)' % ('upar' if side > 0 else 'neeche', now)) if hi else 'MACD %s its signal line (now %s)' % ('above' if side > 0 else 'below', now))
    return out


def _plan_lines(s, pl, lang):
    T, hi = W[lang], lang == 'hi'
    side, e = pl['side'], pl['entry']
    kind, lab, lv = pl['hold_what']
    hw = ('tode gaye 20-session %s %s' if hi else 'the broken 20-session %s %s') % (lab, lv) if kind == 'broken' else '%s %s' % (lab, lv)
    up = ('ke upar' if side > 0 else 'ke neeche') if hi else ('above' if side > 0 else 'below')
    if pl['at_ltp']:
        entry = ('%s (LTP ke paas), jab tak %s %s rahe' % (rs(e), hw, up)) if hi else '%s (around the LTP), while it holds %s %s' % (rs(e), up, hw)
    else:
        entry = ('%s %s — %s %s break par' % (rs(e), up, hw, up)) if hi else '%s %s — a break %s %s' % (up, rs(e), up, hw)
    if pl['clamp'] == 'cap':        # the level is farther than 1× ATR: the stop is the ATR one, short of the level
        why = ('entry se 1× ATR (%s %s, 1× ATR se door hai)' % (hw, up)) if hi else '1× ATR from the entry (%s, %s, is farther than 1× ATR)' % (hw, 'below' if side > 0 else 'above')
    elif hi:
        why = '%s %s%s' % (hw, 'ke neeche' if side > 0 else 'ke upar', ', 0.4× ATR tak chauda kiya' if pl['clamp'] else '')
    else:
        why = '%s %s%s' % ('below' if side > 0 else 'above', hw, ', widened to 0.4× ATR' if pl['clamp'] else '')
    sl = '%s (%s) — %s' % (rs(pl['sl']), pc(pl['sl'], e), why)
    t1, t2 = pl['t1'], pl['t2']
    tg = 'T1 %s (%s) — %s · T2 %s (%s) — %s' % (rs(t1[0]), pc(t1[0], e), t1[1], rs(t2[0]), pc(t2[0], e), t2[1])
    if pl['multi_day']:
        tg += ' (T2 is beyond one day’s ATR — may need more than one session)' if not hi else ' (T2 ek din ke ATR se aage hai — ek se zyada session lag sakte hain)'
    rr = '1:%s to T1 · 1:%s to T2 (risk %s = %s per share)' % (_x(pl['rr1']), _x(pl['rr2']), pc(pl['sl'], e, False).replace('−', ''), rs(pl['risk']))
    out = ['- **%s:** %s' % (T['entry'], entry), '- **%s:** %s' % (T['sl'], sl), '- **%s:** %s' % (T['tg'], tg), '- **%s:** %s' % (T['rr'], rr)]
    if pl['weak']:
        out.append(('- ⚠️ R:R 1:%s, 1:1.5 se kam hai — is entry par setup kamzor hai; %s ke aas-paas entry 1:1.5 deti, warna chhod dein.' if hi else
                    '- ⚠️ R:R 1:%s is below 1:1.5 — a weak setup at this entry; an entry near %s would give 1:1.5, otherwise let it pass.') % (_x(pl['rr1']), rs(pl['better'])))
    out.append('- **%s:** %s.' % (T['conf'], '; '.join(_conf(s, pl, lang))))
    if pl['against']:
        out.append('- Counter-trend to the daily trend (%s) — lower conviction.' % s['trend']['label'] if not hi else
                   '- Daily trend (%s) ke ulta — conviction kam.' % s['trend']['label'])
    return out


def section(qd, lang, as_of=''):
    """Sections 1–5 as markdown lines, or [] when the candles are not there (the caller then keeps its short technical line)."""
    s = compute(qd)
    if not s:
        return [], None
    T = W[lang if lang in W else 'en']
    lang = lang if lang in W else 'en'
    p, tr, st = s['price'], s['trend'], s['setup']
    out = ['', '**%s**' % T['title']]
    # 1 · trend
    out += ['', '**%s — %s** — %s.' % (T['trend'], tr['label'], ', '.join(tr['why']) or 'too little history')]
    stack = ' > '.join('%s %s' % (k, rs(p if k == 'LTP' else s['sma' + k.split('-')[0]])) for k in tr['order'])
    out.append('DMA alignment: %s (%s).' % (stack, tr['align']))
    data = []
    if s['rsi'] is not None:
        data.append('RSI(14) %.1f%s' % (s['rsi'], ' — overbought' if s['rsi'] > 70 else ' — oversold' if s['rsi'] < 30 else ''))
    if s['macd']:
        data.append('MACD %s vs signal %s (%s)' % (_n(s['macd'][0]), _n(s['macd'][1]), 'above' if s['macd'][0] > s['macd'][1] else 'below'))
    if s['adx']:
        data.append('ADX %.0f (+DI %.0f / −DI %.0f)' % s['adx'])
    if s['vol_d'] is not None:
        data.append('volume %.1f× its 20-session average (last session)' % s['vol_d'])
    data.append('ATR(14) daily %s (%.2f%%)' % (rs(s['atr']), s['atr'] / p * 100))
    it = s['intraday']
    if it:
        if it['atr']:
            data.append('ATR(14) 15-min %s' % rs(it['atr']))
        if it['vwap']:
            data.append('VWAP %s (%s)' % (rs(it['vwap']), 'LTP above' if p > it['vwap'] else 'LTP below'))
        data.append('day range %s – %s' % (rs(it['day_low']), rs(it['day_high'])))
    out.append(' · '.join(data) + '.')
    # 2 · setup
    with_side = {'Bullish': 'Long', 'Bearish': 'Short'}.get(tr['label'], T['none_side'])
    out += ['', '**%s — %s%s** — %s%s.' % (T['setup'], st['kind'], (' (%s)' % ('bullish' if st['side'] > 0 else 'bearish')) if st['kind'] == 'Reversal' else '',
                                           st['what'], ('; ' + st['vol']) if st['vol'] and st['kind'] in ('Breakout', 'Breakdown') else '')]
    out.append('%s: %s.' % (T['side_with'], with_side))
    # 3 · support & resistance
    out += ['', '**%s**' % T['sr'], '', '| %s | ₹ | %s | %s |' % (T['level'], T['dist'], T['basis']), '|---|---|---|---|']
    for lab, z in (('R2', s['R'][1]), ('R1', s['R'][0])):
        out.append('| %s | %s | %s | %s |' % (lab, rs(z[0]), pc(z[0], p), z[1]))
    out.append('| **LTP** | **%s** | — | %s |' % (rs(p), 'live' if s['forming'] else 'last close'))
    for lab, z in (('S1', s['S'][0]), ('S2', s['S'][1])):
        out.append('| %s | %s | %s | %s |' % (lab, rs(z[0]), pc(z[0], p), z[1]))
    pv, cm = s['pivots'], s['cam']
    out.append('Classic pivots (from the %s session): P %s · S1 %s · S2 %s · R1 %s · R2 %s. Camarilla: H3 %s / L3 %s · H4 %s / L4 %s.' % (
        _day(s['ref_day']), rs(pv['P']), rs(pv['S1']), rs(pv['S2']), rs(pv['R1']), rs(pv['R2']), rs(cm['H3']), rs(cm['L3']), rs(cm['H4']), rs(cm['L4'])))
    # 4 / 5 · the two sides
    out += ['', '**%s**' % T['long']] + _plan_lines(s, s['long'], lang)
    out += ['', '**%s**' % T['short']] + _plan_lines(s, s['short'], lang)
    src = T['data_intra'] % it['sessions'] if it else T['data_daily']
    out.append('_%s · %s._' % (as_of, src) if as_of else '_%s._' % src)
    return out, s


def footer(lang):
    lang = lang if lang in FOOT else 'en'
    return ['', '**%s** — %s' % (W[lang]['foot'], FOOT[lang])]


def _x(v):
    """A ratio: 3.5, 0.75, 2 — two decimals at most, rounded half up."""
    s = '%.2f' % (math.floor(v * 100 + 0.5 + 1e-9) / 100)
    return s.rstrip('0').rstrip('.')


def _n(v):
    return ('%.2f' % v).replace('-', '−')


def _day(iso):
    try:
        return datetime.date.fromisoformat(str(iso)[:10]).strftime('%d-%b-%Y')
    except ValueError:
        return str(iso)
