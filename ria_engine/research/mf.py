"""Mutual fund numbers: the latest NAV (AMFI NAVAll.txt) and returns from the NAV history (mfapi.in), as Node fetched them.

CAGR over 1 / 3 / 5 years from the NAV on (or just before) the date N years back; maximum drawdown over the last
5 years (or the history there is). A period the history does not cover is "not enough history", never estimated.
"""
import datetime
import re

from .. import reference

PLAN_WORDS = {'reg', 'regular', 'gr', 'growth', 'plan', 'option', 'dir', 'direct', 'idcw', 'div', 'dividend', 'payout', 'reinvestment', 'fund', 'mf'}
ABBR = {'pru': 'prudential', 'absl': 'aditya birla sun life', 'corp': 'corporate', 'adv': 'advantage', 'advtg': 'advantage', 'eq': 'equity',
        'opp': 'opportunities', 'opps': 'opportunities', 'st': 'short term', 'tech': 'technology', 'infra': 'infrastructure', 'govt': 'government'}


def amfi_names(name):
    """The name to look the scheme up by in AMFI's list: the sheet's short name written out, plan / option words left out
    (the matcher prefers the regular plan's growth option)."""
    t = re.sub(r'[^a-z0-9& ]+', ' ', reference.q_expand(name).lower())
    words = []
    for w in t.split():
        if w in PLAN_WORDS:
            continue
        words.extend(ABBR.get(w, w).split())
    full = ' '.join(words)
    # no looser fallback: "aditya birla sun" would match dozens of schemes, and a wrong NAV is worse than none
    return [full] if full else []


def need(fund_ents):
    return [{'key': e['key'], 'kind': 'fund', 'names': amfi_names(e['label'])} for e in fund_ents][:4]


def _date(s):
    for fmt in ('%d-%m-%Y', '%Y-%m-%d', '%d-%b-%Y'):
        try:
            return datetime.datetime.strptime(str(s).strip(), fmt).date()
        except ValueError:
            continue
    return None


def series(history):
    pts = []
    for d, v in history or []:
        dd = _date(d)
        try:
            vv = float(v)
        except (TypeError, ValueError):
            continue
        if dd and vv > 0:
            pts.append((dd, vv))
    pts.sort()
    return pts


def _on_or_before(pts, day):
    best = None
    for d, v in pts:
        if d <= day:
            best = (d, v)
        else:
            break
    return best


def metrics(history):
    """{'latest': (date, nav), 'cagr': {1: x, 3: x, 5: x}, 'dd': {'pct', 'peak', 'trough'}, 'since': date}."""
    pts = series(history)
    if len(pts) < 2:
        return None
    last_d, last_v = pts[-1]
    out = {'latest': (last_d, last_v), 'since': pts[0][0], 'cagr': {}, 'abs1y': None}
    for n in (1, 3, 5):
        try:
            back = last_d.replace(year=last_d.year - n)
        except ValueError:
            back = last_d - datetime.timedelta(days=365 * n)
        if pts[0][0] > back:
            out['cagr'][n] = None
            continue
        old = _on_or_before(pts, back)
        days = (last_d - old[0]).days
        out['cagr'][n] = ((last_v / old[1]) ** (365.25 / days) - 1) * 100 if days > 0 else None
        if n == 1:
            out['abs1y'] = (last_v / old[1] - 1) * 100
    start = last_d.replace(year=last_d.year - 5) if last_d.month != 2 or last_d.day != 29 else last_d - datetime.timedelta(days=1826)
    peak, peak_d, dd, dd_peak, dd_trough = None, None, 0.0, None, None
    for d, v in pts:
        if d < start:
            continue
        if peak is None or v > peak:
            peak, peak_d = v, d
        fall = (v / peak - 1) * 100
        if fall < dd:
            dd, dd_peak, dd_trough = fall, peak_d, d
    out['dd'] = {'pct': dd, 'peak': dd_peak, 'trough': dd_trough, 'window': '5 years' if pts[0][0] <= start else 'since %s' % pts[0][0].strftime('%b %Y')}
    return out


def fmt_cagr(v):
    return 'not enough history' if v is None else ('%+.1f%%' % v).replace('-', '−')


def source_line(fd):
    if not fd:
        return ''
    parts = []
    nav = fd.get('nav') or {}
    if nav.get('nav') is not None:
        parts.append('NAV as of %s · Source: AMFI (NAVAll.txt)' % nav.get('date', ''))
    if fd.get('history'):
        m = series(fd['history'])
        if m:
            parts.append('returns from the NAV history to %s · Source: mfapi.in' % m[-1][0].strftime('%d-%b-%Y'))
    s = ' · '.join(parts)
    return s + (' — last good fetch; the feed did not answer just now' if fd.get('stale') else '')
