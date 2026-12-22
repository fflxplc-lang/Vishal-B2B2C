"""Market valuation, macro & asset-allocation insights (POST /macro).

Two sources, each labelled on every figure:
  1. The firm's macro & valuation workbook, uploaded in Setup → Market Valuation & Macro Data (Node keeps it beside the
     data and sends it as `macro`): Then & Now snapshots, the Market Valuation Monitor (MVM) series, its up-probability
     curve and valuation bands, the gold relative-valuation series, the index earnings matrix and the US 10Y regimes.
  2. Live series Node reads from Yahoo Finance (cached): Nifty 50 and Brent quotes; monthly history of the US 10Y yield,
     the S&P 500, the Nifty 500, USD/INR, a gold ETF and the Nifty 50. Plus the Nifty 50 P/E and P/B from NSE and the
     policy repo rate from RBI. These fill an empty "Now" in Then & Now (the upload always wins), each labelled.

Nothing is estimated. A field the workbook does not have is shown as "Not in uploaded macro sheet"; a live series the
feed did not give is shown as not available. Two calls, as for research: the first (no `quotes`) says which live
series it needs; the second answers. Words: Increase / Add and Trim / Reduce — never the words for placing orders.
"""
import datetime
import re

from . import cache
from .text import GOVERNANCE, tidy

NOT_IN = 'Not in uploaded macro sheet'
TOL = 5.0                 # Then & Now: a change smaller than 5% (relative) is ═
SETUP = 'Setup → Market Valuation & Macro Data'

DISCLAIMER = ('For information and education only — not a recommendation. Past performance may or may not be sustained in future and is not a guarantee '
              'of any future returns. Index performance does not signify scheme performance.')

# ---------------------------------------------------------------------------
# what is asked
# ---------------------------------------------------------------------------

TOPICS = [
    ('thennow', re.compile(r'then\s*(and|&|n|vs\.?)\s*now|macro\s+(comparison|snapshot|data|indicators?|dashboard)|india\s+macro', re.I)),
    ('mvm', re.compile(r'\bmvm\b|(market\s+)?valuation\s+monitor', re.I)),
    ('prob', re.compile(r'(up|down)[- ]?market\s+probabilit\w*|probabilit\w*\s+of\s+(an?\s+)?(up|down)|up\s*(vs\.?|versus|or)\s*down\s+market', re.I)),
    ('gold', re.compile(r'\bgold\s*(vs\.?|versus|relative|valuation|to\s+equity|premium|discount|allocation\s+(framework|model))|gold.{0,20}equity\s+valuation', re.I)),
    ('earnings', re.compile(r'\b(index|corporate|nifty)\s+earnings|earnings\s+(growth|matrix)', re.I)),
    ('yields', re.compile(r'\bus\s*10\s*-?\s*y(ea)?r?\b|treasury\s+yields?|bond\s+yields?.{0,20}(market\s+)?returns?|yield\s+regimes?', re.I)),
    ('strategy', re.compile(r'alpha\s+(strateg\w*|consistency|magnitude|spectrum)|strategy\s+spectrum|consistency\s+(vs\.?|versus|and)\s+magnitude|'
                            r'flexi\s*(cap)?\s*(vs\.?|->|→|to)\s*(special|contra)', re.I)),
]
FULL = re.compile(r'\bmarket\s+valuations?\b(?!\s+(action\s+)?matrix)|macro\s+(outlook|report|view|update)|valuation\s*(&|and)\s*macro|'
                  r'asset[- ]allocation\s+(backdrop|view|outlook)', re.I)
ORDER = ['thennow', 'mvm', 'prob', 'gold', 'earnings', 'yields', 'strategy']


def asks(q):
    """The sections asked for ([] when the question is not about market valuation / macro)."""
    q = str(q or '')
    hit = [k for k, rx in TOPICS if rx.search(q)]
    if FULL.search(q):
        return list(ORDER)
    if 'mvm' in hit and 'prob' not in hit:
        hit.append('prob')
    return [k for k in ORDER if k in hit]


# ---------------------------------------------------------------------------
# small helpers
# ---------------------------------------------------------------------------

def _f(v):
    try:
        x = float(str(v).replace(',', '').replace('%', '').replace('−', '-').strip())
        return x if x == x else None
    except (TypeError, ValueError):
        return None


def _d(v):
    try:
        return datetime.date.fromisoformat(str(v)[:10])
    except (TypeError, ValueError):
        return None


def _series(rows):
    """[[date, value], …] → sorted [(date, value)] with bad rows dropped."""
    out = []
    for r in rows or []:
        if isinstance(r, (list, tuple)) and len(r) >= 2:
            d, v = _d(r[0]), _f(r[1])
            if d and v is not None:
                out.append((d, v))
    out.sort()
    return out


def mon(d):
    return d.strftime("%b'%y")


def day(d):
    return d.strftime('%d-%b-%Y') if d else '—'


def sp(v, d=None):
    """+5%, −27.5% (signed): one decimal unless it is .0 — or exactly `d` decimals when given."""
    if v is None:
        return '—'
    if d is None:
        t = '%+.1f' % v
        return (t[:-2] if t.endswith('.0') else t) + '%'
    return ('%+.' + str(d) + 'f%%') % v


def _sp(v, d=None):
    return sp(v, d).replace('-', '−')


def _n(v, d=2):
    return '—' if v is None else ('{:,.%df}' % d).format(v).replace('-', '−')


def downsample(pts, n=360):
    """At most ~n points for a chart: the last value of each bucket (the extremes are annotated from the full series)."""
    if len(pts) <= n:
        return pts
    step = len(pts) / float(n)
    out, i = [], 0
    while i < n:
        out.append(pts[min(len(pts) - 1, int((i + 1) * step) - 1)])
        i += 1
    if out[-1] != pts[-1]:
        out.append(pts[-1])
    return out


def turning_points(pts, th):
    """Peaks and troughs that reversed by at least `th` points: [(date, value, 'peak'|'trough')]. The open end is not one."""
    if len(pts) < 3:
        return []
    out, trend = [], 0
    hi = lo = ext = pts[0]
    for p in pts[1:]:
        if trend == 0:
            if p[1] > hi[1]:
                hi = p
            if p[1] < lo[1]:
                lo = p
            if p[1] - lo[1] >= th and lo[0] < p[0]:
                out.append((lo[0], lo[1], 'trough'))
                trend, ext = 1, p
            elif hi[1] - p[1] >= th and hi[0] < p[0]:
                out.append((hi[0], hi[1], 'peak'))
                trend, ext = -1, p
        elif trend > 0:
            if p[1] > ext[1]:
                ext = p
            elif ext[1] - p[1] >= th:
                out.append((ext[0], ext[1], 'peak'))
                trend, ext = -1, p
        else:
            if p[1] < ext[1]:
                ext = p
            elif p[1] - ext[1] >= th:
                out.append((ext[0], ext[1], 'trough'))
                trend, ext = 1, p
    return out


def interp(curve, x):
    """Linear interpolation on [(x, y)]; outside the curve the nearest end, flagged. → (y, None | 'below' | 'above')."""
    c = sorted((a, b) for a, b in curve if a is not None and b is not None)
    if not c or x is None:
        return None, None
    if x < c[0][0]:
        return c[0][1], 'below'
    if x > c[-1][0]:
        return c[-1][1], 'above'
    for (x0, y0), (x1, y1) in zip(c, c[1:]):
        if x0 <= x <= x1:
            return (y0 if x1 == x0 else y0 + (y1 - y0) * (x - x0) / (x1 - x0)), None
    return c[-1][1], None


def band_of(bands, v):
    """The valuation state an MVM reading falls in, from the uploaded bands ({state, from, to}; open ends allowed)."""
    if v is None:
        return None
    for b in bands or []:
        lo, hi = _f(b.get('from')), _f(b.get('to'))
        if (lo is None or v >= lo) and (hi is None or v < hi) and b.get('state'):
            return str(b['state']).strip()
    return None


def matrix_line(matrix, state):
    """The policy-valuation-matrix step for a state: the line that starts with it ("Fair Value (" is not "Fair Value Plus (")."""
    if not state:
        return None
    for s in matrix or []:
        t = str(s)
        if re.match(re.escape(state) + r'\s*[(:—-]', t, re.I):
            return t
    return None


# ---------------------------------------------------------------------------
# 1 · Then & Now
# ---------------------------------------------------------------------------

THEN_NOW = [  # key, label, better when, how the uploaded metric is recognised, decimals, unit
    ('nifty', 'Nifty 50 Close', 'neutral', r'nifty.*(close|level)', 2, ''),
    ('pe', 'Nifty 50 P/E (×)', 'lower', r'\bp\s*/?\s*e\b|price\s*(to|/)\s*earn', 2, ''),
    ('pb', 'Nifty 50 P/B (×)', 'lower', r'\bp\s*/?\s*b\b|price\s*(to|/)\s*book', 2, ''),
    ('roe', 'Nifty 50 implied ROE (%)', 'higher', None, 1, '%'),
    ('credit', 'Bank credit growth (YoY)', 'higher', r'credit', 1, '%'),
    ('deposit', 'Bank deposit growth (YoY)', 'higher', r'deposit', 1, '%'),
    ('gsec', 'India 10Y G-Sec yield', 'lower', r'g\s*-?\s*sec|gilt|india.*10\s*y', 2, '%'),
    ('brent', 'Brent crude futures (USD/bbl)', 'lower', r'brent|crude', 2, ''),
    ('repo', 'RBI policy repo rate', 'lower', r'repo', 2, '%'),
    ('us10y', 'US 10Y Treasury yield', 'lower', r'\bus\b.*10|10\s*-?\s*y.*\bus\b|treasury', 2, '%'),
]


def arrow(then, now, better, tol=TOL):
    """▲ when the change is favourable, ▼ when not, ═ when smaller than `tol`% (relative); '' for a neutral metric or a missing side."""
    if then is None or now is None or better == 'neutral':
        return ''
    if then == 0:
        return '═' if now == 0 else ('▲' if (now < 0) == (better == 'lower') else '▼')
    if abs((now - then) / abs(then) * 100) < tol:
        return '═'
    return '▲' if (now < then if better == 'lower' else now > then) else '▼'


def implied_roe(pb, pe):
    """Implied ROE = P/B ÷ P/E, as a percentage."""
    return pb / pe * 100 if pb is not None and pe not in (None, 0) else None


def _better(v, default):
    s = str(v or '').strip().lower()
    return 'lower' if s.startswith('low') else 'higher' if s.startswith('high') else 'neutral' if s.startswith(('neu', 'none', '-')) else default


def _auto(key, quotes):
    """What BOSS read itself for a Then & Now row's "Now": (value, date, source) or None. Never estimated."""
    q = quotes or {}
    qk = {'nifty': 'MAC:NIFTY', 'brent': 'MAC:BRENT'}.get(key)
    if qk:
        d = q.get(qk) or {}
        lq = d.get('quote') or {}
        if lq.get('price') is None:
            return None
        return float(lq['price']), _d(str(lq.get('time') or '')[:10]), (d.get('source') or 'Yahoo Finance') + (' · last good fetch' if d.get('stale') else '')
    vk = {'pe': ('MAC:NSEVAL', 'pe'), 'pb': ('MAC:NSEVAL', 'pb'), 'repo': ('MAC:REPO', 'repo')}.get(key)
    if vk:
        d = q.get(vk[0]) or {}
        v = _f((d.get('value') or {}).get(vk[1]))
        if v is None:
            return None
        return v, _d((d.get('value') or {}).get('date')) or _d(str(d.get('fetchedAt') or '')[:10]), (d.get('source') or '') + (' · last good fetch' if d.get('stale') else '')
    if key == 'us10y':
        d = q.get('MAC:TNX') or {}
        pts = tnx(_series(d.get('series')))
        if not pts:
            return None
        return pts[-1][1], pts[-1][0], (d.get('source') or 'Yahoo Finance') + ' · monthly close' + (' · last good fetch' if d.get('stale') else '')
    return None


def then_now(macro, quotes):
    up = (macro or {}).get('thenNow') or []
    got = {}
    for key, label, better, rx, dec, unit in THEN_NOW:
        if not rx:
            continue
        for r in up:
            m = str(r.get('metric') or '')
            if re.search(rx, m, re.I) and not re.search(r'implied|roe', m, re.I):
                if key == 'pe' and re.search(r'p\s*/?\s*b|book', m, re.I):
                    continue
                if key == 'gsec' and re.search(r'\bus\b|treasury', m, re.I):
                    continue
                got[key] = r
                break
    rows = []
    for key, label, better, rx, dec, unit in THEN_NOW:
        if key == 'roe':
            rows.append(None)            # P/B ÷ P/E, worked out below from the P/E and P/B rows as they end up
            continue
        r = got.get(key) or {}
        b = _better(r.get('better'), better)
        tol = _f(r.get('tol'))
        t, n = _f(r.get('then')), _f(r.get('now'))
        td, nd = _d(r.get('thenDate')), _d(r.get('nowDate'))
        src = 'uploaded' if n is not None or t is not None else None
        live_note = None
        a = _auto(key, quotes)
        if a:
            if n is None:            # the upload always wins; a figure BOSS read fills only an empty "Now"
                n, nd, src = a[0], a[1], 'live · ' + a[2]
            else:
                live_note = 'live %s%s on %s (%s)' % (_n(a[0], dec), unit, day(a[1]), a[2])
        rows.append({'key': key, 'label': label, 'then': t, 'now': n, 'thenDate': td, 'nowDate': nd, 'arrow': arrow(t, n, b, TOL if tol is None else tol),
                     'dec': dec, 'unit': unit, 'src': src, 'live': live_note, 'better': b})
    by = {x['key']: x for x in rows if x}
    pe, pb = by.get('pe') or {}, by.get('pb') or {}
    t, n = implied_roe(pb.get('then'), pe.get('then')), implied_roe(pb.get('now'), pe.get('now'))
    # an "Implied ROE" row may set its tolerance or direction; its values are never used — it is always P/B ÷ P/E
    cfg = next((r for r in up if re.search(r'implied|\broe\b', str(r.get('metric') or ''), re.I)), {})
    tol = _f(cfg.get('tol'))
    live = any(str(x.get('src') or '').startswith('live') for x in (pe, pb) if n is not None)
    roe = {'key': 'roe', 'label': next(l for k, l, *_ in THEN_NOW if k == 'roe'), 'then': t, 'now': n, 'thenDate': pe.get('thenDate'), 'nowDate': pe.get('nowDate'),
           'arrow': arrow(t, n, _better(cfg.get('better'), 'higher'), TOL if tol is None else tol), 'dec': 1, 'unit': '%',
           'src': ('computed: P/B ÷ P/E' + (' (live)' if live else '')) if t is not None or n is not None else None}
    return [roe if x is None else x for x in rows]


def _cell(v, dec, unit):
    return NOT_IN if v is None else _n(v, dec) + unit


def then_now_lines(rows, macro):
    if not any(r['then'] is not None or r['now'] is not None for r in rows):
        return ['_%s — upload the Then & Now sheet in %s._' % (NOT_IN, SETUP)]
    td = next((r['thenDate'] for r in rows if r['thenDate']), None)
    nd = next((r['nowDate'] for r in rows if r['nowDate'] and r['src'] == 'uploaded'), None) or next((r['nowDate'] for r in rows if r['nowDate']), None)
    out = ['| Metric | %s | %s | |' % (td.strftime('%b-%Y') if td else 'Prior snapshot', nd.strftime('%b-%Y') if nd else 'Latest snapshot'), '|---|---|---|---|']
    for r in rows:
        if r['key'] == 'credit':
            out.append('| | | | |')
        now = _cell(r['now'], r['dec'], r['unit'])
        if r['src'] and r['src'].startswith('live'):
            now += ' (live)'
        out.append('| %s | %s | **%s** | %s |' % (r['label'], _cell(r['then'], r['dec'], r['unit']), now, r['arrow']))
    notes = []
    seen = {}
    for r in rows:              # grouped by their pair of dates, in the table's order
        if r['thenDate'] or r['nowDate']:
            seen.setdefault((r['thenDate'], r['nowDate']), []).append(r['label'])
    if len(seen) == 1:
        (a, b), _ = next(iter(seen.items()))
        notes.append('Snapshots: %s and %s.' % (day(a), day(b)))
    else:
        for (a, b), labs in seen.items():
            notes.append('%s: %s and %s.' % (', '.join(labs), day(a), day(b)))
    notes.append('Implied ROE is P/B ÷ P/E, shown as a percentage. ▲ favourable · ▼ unfavourable · ═ within %s%% (relative).' % _n(TOL, 0))
    live = [r['label'] + ' — ' + r['live'] for r in rows if r.get('live')]
    if live:
        notes.append('Live today: ' + '; '.join(live) + '.')
    auto = {}
    for r in rows:
        if r['src'] and r['src'].startswith('live'):
            auto.setdefault(r['src'][len('live · '):], []).append(r['label'])
    if auto:
        notes.append('(live) = not in the uploaded sheet; read by BOSS itself — ' + '; '.join('%s: %s' % (', '.join(v), k) for k, v in auto.items()) + '.')
    return out + [''] + ['_%s_' % n for n in notes]


# ---------------------------------------------------------------------------
# 2 / 3 · MVM and the up-probability curve
# ---------------------------------------------------------------------------

def mvm_state(macro, matrix=None):
    pts = _series((macro or {}).get('mvm'))
    if not pts:
        return None
    cur = pts[-1]
    st = band_of((macro or {}).get('mvmBands'), cur[1])
    curve = [(_f(r[0]), _f(r[1])) for r in ((macro or {}).get('mvmProb') or []) if isinstance(r, (list, tuple)) and len(r) >= 2]
    curve = [(a, b) for a, b in curve if a is not None and b is not None]
    prob, edge = interp(curve, cur[1]) if curve else (None, None)
    return {'pts': pts, 'date': cur[0], 'value': cur[1], 'state': st, 'matrix': matrix_line(matrix, st), 'curve': sorted(curve), 'prob': prob, 'edge': edge,
            'turns': turning_points(pts, 10.0)}


def mvm_lines(m, macro):
    if not m:
        return ['_%s — upload the MVM sheet (date, MVM %%) in %s._' % (NOT_IN, SETUP)], None
    hi = max(m['pts'], key=lambda p: p[1])
    lo = min(m['pts'], key=lambda p: p[1])
    zone = 'below' if m['value'] < 0 else 'above' if m['value'] > 0 else 'at'
    out = ['MVM is **%s** as on %s — %s its long-period average (0%%). Range since %s: %s (%s) to %s (%s).' % (
        _sp(m['value']), day(m['date']), {'below': 'below', 'above': 'above', 'at': 'at'}[zone], m['pts'][0][0].strftime('%b-%Y'),
        _sp(lo[1]), mon(lo[0]), _sp(hi[1]), mon(hi[0]))]
    if m['state']:
        out.append('Valuation state (firm bands): **%s**.' % m['state'])
        out.append(('[policy-valuation-matrix] %s' % m['matrix']) if m['matrix'] else '[policy-valuation-matrix] no step for “%s” in the policy text.' % m['state'])
    else:
        out.append('_Valuation bands: %s — the policy-valuation-matrix step cannot be matched to the MVM reading._' % NOT_IN)
    chart = {'kind': 'band', 'id': 'mvm', 'title': 'Market Valuation Monitor (MVM) — %s as on %s' % (_sp(m['value']), day(m['date'])), 'fmt': 'pct',
             'xs': [p[0].isoformat() for p in downsample(m['pts'])], 'ys': [round(p[1], 2) for p in downsample(m['pts'])],
             'zones': {'above': 'Valuations: Above Long Period Averages', 'below': 'Valuations: Below Long Period Averages', 'tone': 'mvm'},
             'zeroLabel': 'Median (0%)', 'notes': [{'x': d.isoformat(), 'y': round(v, 1), 'label': '%s %s' % (mon(d), _sp(v)), 'kind': k} for d, v, k in m['turns'][-14:]],
             'badge': {'x': m['date'].isoformat(), 'y': round(m['value'], 1), 'label': '%s · %s' % (day(m['date']), _sp(m['value']))}}
    return out, chart


def prob_lines(m):
    if not m:
        return ['_%s — the up-probability curve needs the MVM series and the MVM_Probability sheet (%s)._' % (NOT_IN, SETUP)], None
    if not m['curve']:
        return ['_Up-probability curve: %s — upload MVM_Probability (MVM %%, probability of an up move %%) in %s._' % (NOT_IN, SETUP)], None
    refs = []
    for x in (-20, -10, 10):
        if m['curve'][0][0] <= x <= m['curve'][-1][0]:
            refs.append({'x': x, 'y': round(interp(m['curve'], x)[0], 1)})
    edge = {'below': ' (below the uploaded curve — its lowest point)', 'above': ' (above the uploaded curve — its highest point)'}.get(m['edge'], '')
    out = ['At the current MVM of **%s**, the uploaded curve gives a **%s probability of an up move**%s (and %s of a down move).' % (
        _sp(m['value']), _n(m['prob'], 1) + '%', edge, _n(100 - m['prob'], 1) + '%')]
    if refs:
        out.append('Reference points: ' + ' · '.join('MVM %s → %s%%' % (_sp(r['x']), _n(r['y'], 1)) for r in refs) + '.')
    out.append('_Read across: the cheaper the market against its long-period average, the higher the historical odds of an up move — a tendency, not a forecast._')
    chart = {'kind': 'scurve', 'id': 'prob', 'title': 'Probability of Up vs Down Market', 'xLabel': 'MVM Premium / Discount (%)', 'yLabel': 'Probability of up move (%)',
             'points': [[round(a, 2), round(b, 2)] for a, b in m['curve']], 'refs': refs,
             'current': {'x': round(m['value'], 2), 'y': round(m['prob'], 1), 'label': '%s%% (%s)' % (_n(m['prob'], 1), ('%s discount' % _sp(m['value'])) if m['value'] < 0 else ('%s premium' % _sp(m['value'])))}}
    return out, chart


# ---------------------------------------------------------------------------
# 4 · gold relative valuation
# ---------------------------------------------------------------------------

def gold_state(macro, quotes):
    pts = _series((macro or {}).get('gold'))
    g = {'pts': pts, 'turns': turning_points(pts, 25.0) if pts else []}
    if pts:
        g['date'], g['value'] = pts[-1]
        g['zone'] = 'Trim / Reduce Gold' if pts[-1][1] > 0 else 'Increase / Add Gold' if pts[-1][1] < 0 else 'at the long-term average'
    # the live ratio (not the firm's model): a gold ETF against the Nifty 50, month by month, against its own average
    ge, nf = _series(((quotes or {}).get('MAC:GOLDBEES') or {}).get('series')), _series(((quotes or {}).get('MAC:NIFTYM') or {}).get('series'))
    nm = {d.strftime('%Y-%m'): v for d, v in nf}
    ratio = [(d, v / nm[d.strftime('%Y-%m')]) for d, v in ge if nm.get(d.strftime('%Y-%m'))]
    if len(ratio) >= 24:
        avg = sum(v for _, v in ratio) / len(ratio)
        g['live'] = {'from': ratio[0][0], 'to': ratio[-1][0], 'prem': (ratio[-1][1] / avg - 1) * 100}
    return g


def gold_lines(g):
    out, chart = [], None
    if g['pts']:
        peak = max(g['pts'], key=lambda p: p[1])
        out.append('Gold vs equity is at **%s** to its long-term average as on %s — the model’s **%s** zone%s.' % (
            _sp(g['value']), day(g['date']), g['zone'], (' (down from %s at %s)' % (_sp(peak[1]), mon(peak[0]))) if peak[0] != g['date'] and peak[1] - g['value'] >= 5 else ''))
        chart = {'kind': 'band', 'id': 'gold', 'title': 'Gold Relative Valuation — Premium / Discount to Long-Term Average (Gold vs Equity)', 'fmt': 'pct',
                 'xs': [p[0].isoformat() for p in downsample(g['pts'])], 'ys': [round(p[1], 2) for p in downsample(g['pts'])],
                 'zones': {'above': 'Trim / Reduce Gold', 'below': 'Increase / Add Gold', 'tone': 'gold'}, 'zeroLabel': 'Long-period average (0%)',
                 'notes': [{'x': d.isoformat(), 'y': round(v, 1), 'label': mon(d), 'kind': k} for d, v, k in g['turns'][-12:]],
                 'badge': {'x': g['date'].isoformat(), 'y': round(g['value'], 1), 'label': '%s · %s' % (day(g['date']), _sp(g['value']))}}
    else:
        out.append('_Gold relative valuation: %s — upload the Gold sheet (date, premium / discount %%) in %s._' % (NOT_IN, SETUP))
    if g.get('live'):
        lv = g['live']
        out.append('Live cross-check (not the firm’s model): the gold ETF ÷ Nifty 50 ratio is %s against its own average since %s (Yahoo Finance, monthly to %s).' % (
            _sp(lv['prem']), lv['from'].strftime('%b-%Y'), lv['to'].strftime('%b-%Y')))
    return out, chart


# ---------------------------------------------------------------------------
# 5 · corporate earnings growth matrix
# ---------------------------------------------------------------------------

INDICES = ['Nifty 500', 'Nifty 100', 'Nifty Midcap 150', 'Nifty Smallcap 250']
HORIZONS = ['Quarterly', '1Y', '3Y CAGR']
MEASURES = [('revenue', 'Revenue'), ('op', 'Operating Profit'), ('pat', 'PAT')]


def _horizon(s):
    s = str(s or '').lower()
    if re.search(r'q(tr|uarter)?|qoq', s):
        return 'Quarterly'
    if re.search(r'3\s*y|cagr|three', s):
        return '3Y CAGR'
    if re.search(r'1\s*y|annual|yoy|year', s):
        return '1Y'
    return None


def _index(s):
    t = re.sub(r'\s+', ' ', str(s or '')).strip()
    for k in INDICES:
        if re.sub(r'\s', '', k).lower() == re.sub(r'\s', '', t).lower():
            return k
    return t or None


def earnings_matrix(macro):
    """{index: {horizon: {revenue, op, pat}}}, the period of each horizon, and the indices in order. A later row for the same
    index and horizon replaces an earlier one."""
    cells, periods = {}, {}
    for r in (macro or {}).get('earnings') or []:
        ix, hz = _index(r.get('index')), _horizon(r.get('horizon'))
        if not ix or not hz:
            continue
        vals = {k: _f(r.get(k)) for k, _ in MEASURES}
        if all(v is None for v in vals.values()):
            continue
        cells.setdefault(ix, {})[hz] = vals
        if r.get('period'):
            periods[hz] = str(r['period']).strip()
    order = [i for i in INDICES if i in cells] + sorted(i for i in cells if i not in INDICES)
    return {'cells': cells, 'periods': periods, 'order': order}


def earnings_summary(em):
    """Per horizon: the PAT leader and laggard, and where profit grew faster than revenue (operating leverage)."""
    out = {}
    for hz in HORIZONS:
        rows = [(ix, em['cells'][ix][hz]) for ix in em['order'] if hz in em['cells'][ix] and em['cells'][ix][hz].get('pat') is not None]
        if not rows:
            continue
        lead = max(rows, key=lambda x: x[1]['pat'])
        lag = min(rows, key=lambda x: x[1]['pat'])
        lev = [ix for ix, v in rows if v.get('revenue') is not None and v['pat'] > v['revenue']]
        out[hz] = {'lead': (lead[0], lead[1]['pat']), 'lag': (lag[0], lag[1]['pat']), 'leverage': lev, 'n': len(rows)}
    return out


def earnings_lines(em):
    if not em['order']:
        return ['_Corporate earnings growth: %s — upload the Earnings sheet (index, horizon, period, revenue %%, operating profit %%, PAT %%) in %s._' % (NOT_IN, SETUP)], None
    hz = [h for h in HORIZONS if any(h in em['cells'][ix] for ix in em['order'])]
    head = ['Index'] + ['%s %s' % (h, lab) for h in hz for _, lab in MEASURES]
    out = ['| ' + ' | '.join(head) + ' |', '|' + '---|' * len(head)]
    for ix in em['order']:
        row = [ix]
        for h in hz:
            v = em['cells'][ix].get(h) or {}
            row += [('%s%%' % _n(v[k], 1)) if v.get(k) is not None else '—' for k, _ in MEASURES]
        out.append('| ' + ' | '.join(row) + ' |')
    if em['periods']:
        out.append('_Periods: ' + ' · '.join('%s: %s' % (h, em['periods'][h]) for h in hz if em['periods'].get(h)) + '._')
    sm = earnings_summary(em)
    for h in hz:
        s = sm.get(h)
        if s and s['n'] > 1:
            out.append('- %s PAT: highest %s (%s%%), lowest %s (%s%%)%s.' % (h, s['lead'][0], _n(s['lead'][1], 1), s['lag'][0], _n(s['lag'][1], 1),
                       ('; profit grew faster than revenue in ' + ', '.join(s['leverage'])) if s['leverage'] else ''))
    chart = {'kind': 'heat', 'id': 'earnings', 'title': 'Corporate Earnings Growth — Revenue, Operating Profit and PAT', 'groups': [{'label': h + (' · ' + em['periods'][h] if em['periods'].get(h) else ''), 'cols': [lab for _, lab in MEASURES]} for h in hz],
             'rows': [{'label': ix, 'values': [((em['cells'][ix].get(h) or {}).get(k)) for h in hz for k, _ in MEASURES]} for ix in em['order']],
             'shade': [i for i, (h, (k, _)) in enumerate([(h, m) for h in hz for m in MEASURES]) if k == 'pat']}
    return out, chart


# ---------------------------------------------------------------------------
# 6 · US 10Y yield and market-return regimes
# ---------------------------------------------------------------------------

def _mkey(d):
    return d.strftime('%Y-%m')


def cagr(pts, d0, d1, slack=45):
    """Annualised return between the first point on / after d0 and the last on / before d1, each within `slack` days; else None."""
    a = next((p for p in pts if p[0] >= d0), None)
    b = next((p for p in reversed(pts) if p[0] <= d1), None)
    if not a or not b or (a[0] - d0).days > slack or (d1 - b[0]).days > slack or b[0] <= a[0] or a[1] <= 0:
        return None
    yrs = (b[0] - a[0]).days / 365.25
    return ((b[1] / a[1]) ** (1 / yrs) - 1) * 100 if yrs >= 0.5 else None


def usd(pts, fx):
    """A rupee series in dollars, month by month (months without an exchange rate are left out)."""
    m = {_mkey(d): v for d, v in fx}
    return [(d, v / m[_mkey(d)]) for d, v in pts if m.get(_mkey(d))]


def tnx(pts):
    """The feed's 10Y index in percent (some feeds quote it ×10)."""
    if not pts:
        return pts
    vals = sorted(v for _, v in pts)
    return [(d, v / 10.0) for d, v in pts] if vals[len(vals) // 2] > 20 else pts


def regimes(macro, quotes):
    q = quotes or {}
    yl = tnx(_series((q.get('MAC:TNX') or {}).get('series')))
    spx = _series((q.get('MAC:SPX') or {}).get('series'))
    n500 = usd(_series((q.get('MAC:N500') or {}).get('series')), _series((q.get('MAC:USDINR') or {}).get('series')))
    out = []
    for r in (macro or {}).get('regimes') or []:
        d0, d1 = _d(r.get('from')), _d(r.get('to'))
        if not d0 or not d1 or d1 <= d0:
            continue
        lab = str(r.get('label') or '').strip() or 'Regime'
        win = [v for d, v in yl if d0 <= d <= d1]
        rs, rn = cagr(spx, d0, d1), cagr(n500, d0, d1)
        out.append({'from': d0, 'to': d1, 'label': lab, 'high': bool(re.search(r'high', lab, re.I)), 'low': bool(re.search(r'low', lab, re.I)),
                    'avg': sum(win) / len(win) if win else None,
                    'spx': rs if rs is not None else _f(r.get('spx')), 'spx_src': 'live' if rs is not None else ('uploaded' if _f(r.get('spx')) is not None else None),
                    'n500': rn if rn is not None else _f(r.get('nifty500')), 'n500_src': 'live' if rn is not None else ('uploaded' if _f(r.get('nifty500')) is not None else None)})
    return {'yield': yl, 'regimes': out}


def regime_takeaway(rg):
    hi = [r for r in rg if r['high'] and r['spx'] is not None]
    lo = [r for r in rg if r['low'] and r['spx'] is not None]
    if not hi or not lo:
        return None
    a, b = sum(r['spx'] for r in hi) / len(hi), sum(r['spx'] for r in lo) / len(lo)
    if a < b:
        return 'Higher bond yield, lower return: in these windows the S&P 500 compounded %s%% a year in high-yield regimes against %s%% in low-yield ones.' % (_n(a, 1), _n(b, 1))
    return 'In these windows, higher US bond yields did not come with lower S&P 500 returns (%s%% a year in high-yield regimes, %s%% in low-yield ones).' % (_n(a, 1), _n(b, 1))


def yield_lines(y):
    rg, yl = y['regimes'], y['yield']
    out, chart = [], None
    if yl:
        out.append('US 10Y Treasury yield: **%s%%** (Yahoo Finance, month of %s); %s%% at the start of the data (%s).' % (_n(yl[-1][1], 2), yl[-1][0].strftime('%b-%Y'), _n(yl[0][1], 2), yl[0][0].strftime('%b-%Y')))
    else:
        out.append('_US 10Y yield history: not available from the live feed just now._')
    if rg:
        out += ['', '| Regime | Window | Avg US 10Y | US S&P 500 (a year) | India Nifty 500 (a year, USD) |', '|---|---|---|---|---|']
        for r in rg:
            def cell(v, src):
                return '—' if v is None else '%s%%%s' % (_n(v, 2), '' if src == 'live' else ' (uploaded)')
            out.append('| %s | %s – %s | %s | %s | %s |' % (r['label'], day(r['from']), day(r['to']), (_n(r['avg'], 2) + '%') if r['avg'] is not None else '—',
                                                         cell(r['spx'], r['spx_src']), cell(r['n500'], r['n500_src'])))
        out.append('_Returns are annualised price returns in dollar terms (Nifty 500 converted at USD/INR), live from Yahoo Finance unless marked uploaded._')
        tk = regime_takeaway(rg)
        if tk:
            out.append('**%s**' % tk)
    else:
        out.append('_Yield regimes: %s — upload the Regimes sheet (from, to, label) in %s._' % (NOT_IN, SETUP))
    if yl:
        pts = downsample(yl)
        chart = {'kind': 'regime', 'id': 'yields', 'title': 'US 10 Year Treasury Yield & Market Return', 'fmt': 'pct2',
                 'xs': [p[0].isoformat() for p in pts], 'ys': [round(p[1], 3) for p in pts],
                 'boxes': [{'from': r['from'].isoformat(), 'to': r['to'].isoformat(), 'label': r['label'], 'tone': 'high' if r['high'] else 'low' if r['low'] else 'mid',
                            'lines': [x for x in ['US S&P 500: %s%%' % _n(r['spx'], 2) if r['spx'] is not None else None,
                                                  'India Nifty 500: %s%%' % _n(r['n500'], 2) if r['n500'] is not None else None] if x]} for r in rg],
                 'caption': 'Higher Bond Yield, Lower Return' if (regime_takeaway(rg) or '').startswith('Higher') else ''}
    return out, chart


# ---------------------------------------------------------------------------
# 7 · strategy spectrum (illustrative)
# ---------------------------------------------------------------------------

STRATEGIES = [{'label': 'Flexi Cap', 'mean': 0.22, 'spread': 0.08}, {'label': 'Special Opportunity', 'mean': 0.45, 'spread': 0.17}, {'label': 'Contra', 'mean': 0.68, 'spread': 0.3}]


def strategy_lines():
    out = ['Alpha has two dimensions: **consistency** and **magnitude**. From consistency to magnitude: **Flexi Cap → Special Opportunity → Contra**.',
           'Contra has the strongest tilt towards alpha magnitude — higher potential alpha, with greater variability along the way; Flexi Cap aims for steadier, smaller excess returns.',
           '_Illustrative — not measured data. Each fund’s own quartile record is the evidence: see the consistency screens below._']
    chart = {'kind': 'spectrum', 'id': 'strategy', 'title': 'Strategy Spectrum — Alpha Consistency vs Magnitude (illustrative)', 'xLabel': 'Volatility of alpha',
             'yLabel': 'Magnitude of alpha', 'items': STRATEGIES, 'illustrative': True}
    return out, chart


# ---------------------------------------------------------------------------
# the answer
# ---------------------------------------------------------------------------

TITLES = {'thennow': '1 · Then & Now — Nifty 50 & India Macro', 'mvm': '2 · Market Valuation Monitor (MVM)', 'prob': '3 · Probability of Up vs Down Market',
          'gold': '4 · Gold Relative Valuation', 'earnings': '5 · Corporate Earnings Growth', 'yields': '6 · US 10Y Treasury Yield & Market Return',
          'strategy': '7 · Strategy Spectrum — Alpha Consistency vs Magnitude'}

LIVE = [('MAC:NIFTY', 'quote', '^NSEI'), ('MAC:BRENT', 'quote', 'BZ=F'), ('MAC:TNX', 'series', '^TNX'), ('MAC:SPX', 'series', '^GSPC'),
        ('MAC:N500', 'series', '^CRSLDX'), ('MAC:USDINR', 'series', 'INR=X'), ('MAC:GOLDBEES', 'series', 'GOLDBEES.NS'), ('MAC:NIFTYM', 'series', '^NSEI'),
        ('MAC:NSEVAL', 'value', 'NIFTY 50'), ('MAC:REPO', 'value', 'repo')]


def need():
    return [{'key': k, 'kind': kind, 'symbol': s, 'query': None} for k, kind, s in LIVE]


def _live(req, store):
    """Live series as Node fetched them; a failed fetch falls back to the last good one (a day for a quote, three for history), labelled."""
    got, out = req.get('quotes') or {}, {}
    for key, kind, _ in LIVE:
        qd = got.get(key)
        good = qd and qd.get({'quote': 'quote', 'series': 'series'}.get(kind, 'value'))
        if good:
            out[key] = qd
            cache.put(store, 'macro', key, qd)
        else:
            old = cache.get(store, 'macro', key, 24 * 3600 if kind == 'quote' else 3 * 86400)
            if old:
                out[key] = dict(old, stale=True)
    return out


def sources_line(macro, live):
    m = (macro or {}).get('meta') or {}
    parts = []
    if m:
        parts.append('Macro sheet: %s%s (uploaded %s)' % (m.get('source') or m.get('file') or 'firm upload', (', as of ' + day(_d(m.get('asOf')))) if _d(m.get('asOf')) else '',
                                                        day(_d(m.get('uploadedAt')))))
    else:
        parts.append('Macro sheet: %s' % NOT_IN.lower().replace('not in uploaded', 'none uploaded —') + ' (' + SETUP + ')')
    if live:
        t = max((str(v.get('fetchedAt') or '') for v in live.values()), default='')
        names = []
        for v in live.values():
            n = v.get('source') or 'Yahoo Finance'
            if n not in names:
                names.append(n)
        parts.append('Live: %s%s%s' % (', '.join(names), (' · fetched ' + day(_d(t[:10]))) if t else '', ' (some series from the last good fetch)' if any(v.get('stale') for v in live.values()) else ''))
    else:
        parts.append('Live: the feed did not answer')
    return 'Sources — ' + ' · '.join(parts)


def build(macro, quotes, matrix=None):
    """Every section, whatever was asked: [{id, title, lines, chart}] plus the MVM / gold state for a one-line backdrop."""
    m = mvm_state(macro, matrix)
    g = gold_state(macro, quotes)
    secs = []
    rows = then_now(macro, quotes)
    secs.append({'id': 'thennow', 'title': TITLES['thennow'], 'lines': then_now_lines(rows, macro), 'chart': None, 'rows': rows})
    for sid, fn in (('mvm', lambda: mvm_lines(m, macro)), ('prob', lambda: prob_lines(m)), ('gold', lambda: gold_lines(g)),
                    ('earnings', lambda: earnings_lines(earnings_matrix(macro))), ('yields', lambda: yield_lines(regimes(macro, quotes))), ('strategy', strategy_lines)):
        lines, chart = fn()
        secs.append({'id': sid, 'title': TITLES[sid], 'lines': lines, 'chart': chart})
    return secs, m, g


def backdrop(m, g):
    """One line for an allocation / rebalancing answer."""
    bits = []
    if m:
        bits.append('MVM %s (%s)%s' % (_sp(m['value']), day(m['date']), (' — ' + m['state']) if m['state'] else ''))
    if g and g.get('pts'):
        bits.append('gold %s vs its long-term average (%s zone)' % (_sp(g['value']), g['zone']))
    return ('Market backdrop: ' + '; '.join(bits) + '.') if bits else None


def answer(req, store=None):
    q = str(req.get('q') or '').strip()[:400]
    focus = asks(q) or (list(ORDER) if req.get('full') else [])
    if not focus:
        return {'handled': False}
    if req.get('quotes') is None:
        return {'handled': True, 'need': need(), 'mode': 'macro'}
    macro = req.get('macro') or {}
    live = _live(req, store)
    secs, m, g = build(macro, live, req.get('matrix'))
    full = focus == ORDER
    out = ['**📊 Market Valuation, Macro & Asset-Allocation Insights**' if full else '**📊 ' + ' · '.join(TITLES[f].split(' · ', 1)[1] for f in focus) + '**']
    if full:
        bd = backdrop(m, g)
        if bd:
            out += ['', bd]
    for s in secs:
        if s['id'] in focus:
            out += ['', '**%s**' % s['title']] + s['lines']
    out += ['', '_%s_' % sources_line(macro, live), '', '_%s_' % DISCLAIMER, '', '_' + GOVERNANCE + '_']
    acts = []
    if not full:
        acts.append({'label': '📊 Full Market Valuation & Macro Outlook', 'q': 'market valuation & macro outlook'})
    if 'strategy' in focus:
        acts += [{'label': '🧮 Consistent flexi cap funds', 'q': '4/5 years top quartile flexi cap funds'},
                 {'label': '🧮 Consistent contra funds', 'q': '4/5 years top quartile contra funds'}]
    return {'handled': True, 'mode': 'macro', 'answer': tidy('\n'.join(out)), 'focus': focus,
            'charts': [s['chart'] for s in secs if s['id'] in focus and s['chart']],
            'sections': [{'id': s['id'], 'title': s['title'], 'text': tidy('\n'.join(s['lines'])), 'chart': s['chart']} for s in secs],
            'sources': sources_line(macro, live), 'disclaimer': DISCLAIMER, 'governance': GOVERNANCE,
            'state': {'mvm': round(m['value'], 2) if m else None, 'mvmDate': m['date'].isoformat() if m else None, 'band': m['state'] if m else None,
                      'prob': round(m['prob'], 1) if m and m['prob'] is not None else None, 'gold': round(g['value'], 2) if g.get('pts') else None,
                      'goldZone': g.get('zone'), 'backdrop': backdrop(m, g)},
            'actions': acts}
