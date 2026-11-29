"""Fund research, by the firm's own SOP (policy-sop-rolling, policy-sop-risk).

From a scheme's daily NAV history (and its category peers' and benchmark's):
  · trailing returns (1M … 10Y, CAGR beyond a year) and calendar-year returns
  · rolling returns over the SOP window (equity 5Y, hybrid 3Y, debt 1Y; a
    shorter window, said so, when the history is too short), with the share
    of periods above 12% and below 0%
  · Stage 4/5: average rolling return vs the category average, and the share
    of rolling points at or above it (Consistent ≥60%, Super Consistent ≥80%)
  · Stage 7/8: the same against the benchmark index
  · Stage 10: Sortino (3Y, monthly, risk-free from the assumptions) ranked in
    the category; Stage 11: Jensen's alpha (3Y, annualised); Stage 12:
    up/down capture (5Y, monthly); Stage 13: calendar-year quartiles
  · volatility and maximum drawdown
The stages that need data no NAV holds (AUM, fund age per SEBI records,
expense ratio, manager tenure, portfolio disclosure) are listed as "needs
data", never passed by default.
"""
import math

import numpy as np
import pandas as pd

WINDOW_YEARS = {'equity': 5, 'hybrid': 3, 'debt': 1, 'gold': 3}


def asset_class(cat):
    """The policy category's main asset (from its equity/debt/gold mix)."""
    if not cat:
        return 'unknown'
    mix = cat.get('mix') or [0, 0, 0]
    if cat['id'] in ('aggressive hybrid', 'baf', 'equity savings', 'multi asset'):
        return 'hybrid'
    if mix[2] >= 0.99:
        return 'gold'
    if mix[0] >= 0.99:
        return 'equity'
    if mix[1] >= 0.99:
        return 'debt'
    return 'hybrid'


def cagr(a, b, years):
    if not a or not b or years <= 0 or a <= 0:
        return None
    return ((b / a) ** (1 / years) - 1) * 100


def trailing(s):
    """-> {'1M', '3M', '6M', '1Y', '3Y', '5Y', '10Y'}: % (CAGR for 1Y+)."""
    if s is None or len(s) < 2:
        return {}
    end, last = s.index[-1], float(s.iloc[-1])
    out = {}
    for label, off, years in (('1M', pd.DateOffset(months=1), 0), ('3M', pd.DateOffset(months=3), 0), ('6M', pd.DateOffset(months=6), 0),
                              ('1Y', pd.DateOffset(years=1), 1), ('3Y', pd.DateOffset(years=3), 3), ('5Y', pd.DateOffset(years=5), 5),
                              ('10Y', pd.DateOffset(years=10), 10)):
        start = end - off
        if s.index[0] > start + pd.Timedelta(days=7):
            continue
        prev = s[s.index <= start]
        if prev.empty:
            continue
        p = float(prev.iloc[-1])
        out[label] = cagr(p, last, years) if years >= 1 else (last / p - 1) * 100
    return out


def calendar_years(s, n=10):
    if s is None or len(s) < 30:
        return {}
    ye = s.groupby(s.index.year).last()
    out = {}
    years = list(ye.index)
    for i, y in enumerate(years):
        if i == 0:
            continue
        if y == pd.Timestamp.now().year:
            continue                     # the current year is not complete
        out[int(y)] = (ye.iloc[i] / ye.iloc[i - 1] - 1) * 100
    return dict(list(out.items())[-n:])


def rolling(s, years):
    """CAGR over every window of `years` ending on each month-end."""
    if s is None or len(s) < 30:
        return pd.Series(dtype=float)
    m = s.resample('ME').last().dropna()
    k = int(round(12 * years))
    if len(m) <= k:
        return pd.Series(dtype=float)
    r = ((m / m.shift(k)) ** (1 / years) - 1) * 100
    return r.dropna()


def monthly(s):
    return s.resample('ME').last().pct_change().dropna() if s is not None and len(s) > 40 else pd.Series(dtype=float)


def volatility(s):
    d = s.pct_change().dropna() if s is not None else pd.Series(dtype=float)
    d = d[-756:]
    return float(d.std() * math.sqrt(252) * 100) if len(d) > 30 else None


def max_drawdown(s, years=None):
    if s is None or len(s) < 2:
        return None
    if years:
        s = s[s.index >= s.index[-1] - pd.DateOffset(years=years)]
    peak = s.cummax()
    dd = (s / peak - 1).min() * 100
    return float(dd)


def sortino(s, rf_pct, years=3):
    m = monthly(s)
    m = m[m.index >= m.index[-1] - pd.DateOffset(years=years)] if len(m) else m
    if len(m) < 24:
        return None
    rf_m = (1 + rf_pct / 100) ** (1 / 12) - 1
    ex = m - rf_m
    down = ex[ex < 0]
    dd = math.sqrt((down ** 2).sum() / len(ex)) if len(ex) else 0
    if not dd:
        return None
    return float(ex.mean() / dd * math.sqrt(12))


def alpha_beta(s, b, rf_pct, years=3):
    m, bm = monthly(s), monthly(b)
    j = pd.concat([m, bm], axis=1, join='inner').dropna()
    j = j[j.index >= j.index[-1] - pd.DateOffset(years=years)] if len(j) else j
    if len(j) < 24:
        return None, None
    rf_m = (1 + rf_pct / 100) ** (1 / 12) - 1
    y, x = j.iloc[:, 0] - rf_m, j.iloc[:, 1] - rf_m
    beta = float(np.cov(y, x)[0, 1] / np.var(x, ddof=1)) if np.var(x) else None
    if beta is None:
        return None, None
    alpha_m = y.mean() - beta * x.mean()
    return float(((1 + alpha_m) ** 12 - 1) * 100), beta


def capture(s, b, years=5):
    m, bm = monthly(s), monthly(b)
    j = pd.concat([m, bm], axis=1, join='inner').dropna()
    j = j[j.index >= j.index[-1] - pd.DateOffset(years=years)] if len(j) else j
    if len(j) < 24:
        return None, None
    up, down = j[j.iloc[:, 1] > 0], j[j.iloc[:, 1] < 0]
    geo = lambda r: (np.prod(1 + r) ** (12 / len(r)) - 1) if len(r) else None
    uc = geo(up.iloc[:, 0]) / geo(up.iloc[:, 1]) * 100 if len(up) and geo(up.iloc[:, 1]) else None
    dc = geo(down.iloc[:, 0]) / geo(down.iloc[:, 1]) * 100 if len(down) and geo(down.iloc[:, 1]) else None
    return (float(uc) if uc is not None else None), (float(dc) if dc is not None else None)


def consistency(r_fund, r_ref):
    j = pd.concat([r_fund, r_ref], axis=1, join='inner').dropna()
    if len(j) < 6:
        return None, None, 0
    share = float((j.iloc[:, 0] >= j.iloc[:, 1]).mean() * 100)
    return share, float(j.iloc[:, 0].mean() - j.iloc[:, 1].mean()), len(j)


def grade(share):
    if share is None:
        return 'n/a'
    return 'Super Consistent' if share >= 80 else 'Consistent' if share >= 60 else 'Not consistent'


def research(name, s, cls, peers=None, bench=None, bench_name='', rf=6.5):
    """Everything the SOP computes for one scheme. peers: {name: series}."""
    peers = peers or {}
    out = {'name': name, 'class': cls, 'points': int(len(s)) if s is not None else 0, 'stages': []}
    if s is None or len(s) < 30:
        out['insufficient'] = 'No usable NAV history.'
        return out
    years_avail = (s.index[-1] - s.index[0]).days / 365.25
    out['history_years'] = round(years_avail, 1)
    out['first'], out['last'] = s.index[0].date().isoformat(), s.index[-1].date().isoformat()
    out['trailing'] = trailing(s)
    out['calendar'] = calendar_years(s)
    out['volatility'] = volatility(s)
    out['max_drawdown'] = max_drawdown(s)
    out['max_drawdown_3y'] = max_drawdown(s, 3)
    want = WINDOW_YEARS.get(cls, 3)
    win = want if years_avail >= want + 1 else (3 if years_avail >= 4 else 1 if years_avail >= 2 else None)
    out['window_years'], out['window_wanted'] = win, want
    stages = out['stages']
    if not win:
        stages.append({'stage': '4-9 Rolling returns', 'result': 'needs data', 'detail': f'{years_avail:.1f} years of NAV — too short for a rolling window.'})
    else:
        r = rolling(s, win)
        out['rolling'] = {'avg': float(r.mean()) if len(r) else None, 'above12': float((r > 12).mean() * 100) if len(r) else None,
                          'below0': float((r < 0).mean() * 100) if len(r) else None, 'points': int(len(r))}
        note = '' if win == want else f' ({win}-year window; the SOP asks for {want} years, and the history is {years_avail:.1f} years)'
        # Category: the mean of the peers' rolling returns, point by point.
        pr = [rolling(ps, win) for ps in peers.values() if ps is not None and len(ps) > 30]
        pr = [x for x in pr if len(x) > 6]
        if len(pr) >= 3:
            cat = pd.concat(pr, axis=1).mean(axis=1, skipna=True)
            share, gap, n = consistency(r, cat)
            out['vs_category'] = {'share': share, 'gap': gap, 'points': n, 'peers': len(pr), 'grade': grade(share)}
            stages.append({'stage': '4 Average rolling return vs category', 'result': 'pass' if gap is not None and gap >= 0 else 'fail',
                           'detail': f'{gap:+.2f} pts against the average of {len(pr)} peers{note}' if gap is not None else 'not enough overlap'})
            stages.append({'stage': '5 Consistency vs category', 'result': 'pass' if share is not None and share >= 60 else 'fail',
                           'detail': f'At or above the category in {share:.0f}% of {n} rolling points — {grade(share)}' if share is not None else 'not enough overlap'})
        else:
            stages.append({'stage': '4-5 Category comparison', 'result': 'needs data', 'detail': f'{len(pr)} peer histories available; at least 3 are needed.'})
        if bench is not None and len(bench) > 30:
            br = rolling(bench, win)
            share, gap, n = consistency(r, br)
            out['vs_benchmark'] = {'share': share, 'gap': gap, 'points': n, 'grade': grade(share), 'benchmark': bench_name}
            stages.append({'stage': '7 Average rolling return vs benchmark', 'result': 'pass' if gap is not None and gap >= 0 else 'fail',
                           'detail': f'{gap:+.2f} pts against {bench_name} (price index; TRI is not on the current feed){note}' if gap is not None else 'not enough overlap'})
            stages.append({'stage': '8 Consistency vs benchmark', 'result': 'pass' if share is not None and share >= 60 else 'fail',
                           'detail': f'At or above {bench_name} in {share:.0f}% of {n} rolling points — {grade(share)}' if share is not None else 'not enough overlap'})
        else:
            stages.append({'stage': '7-8 Benchmark comparison', 'result': 'needs data', 'detail': 'No benchmark history available.'})
    so = sortino(s, rf)
    out['sortino'] = so
    if so is not None and peers:
        ps = [x for x in (sortino(p, rf) for p in peers.values() if p is not None) if x is not None]
        if len(ps) >= 3:
            q = quartile(so, ps)
            out['sortino_quartile'] = q
            stages.append({'stage': '10 Sortino (3Y) quartile', 'result': 'pass' if q <= 2 else 'fail', 'detail': f'Sortino {so:.2f}, Q{q} of {len(ps) + 1} in the category'})
    if 'sortino_quartile' not in out:
        stages.append({'stage': '10 Sortino (3Y) quartile', 'result': 'needs data', 'detail': f'Sortino {so:.2f}' if so is not None else 'Under 3 years of monthly data'})
    if bench is not None and len(bench) > 30:
        al, be = alpha_beta(s, bench, rf)
        out['alpha'], out['beta'] = al, be
        if al is not None:
            stages.append({'stage': '11 Alpha (3Y, Jensen)', 'result': 'pass' if al > 0 else 'fail', 'detail': f'{al:+.2f}% a year against {bench_name}; beta {be:.2f}'})
        uc, dc = capture(s, bench)
        out['up_capture'], out['down_capture'] = uc, dc
        if uc is not None and dc is not None:
            ok = uc >= 100 and dc <= 90
            stages.append({'stage': '12 Up/down capture (5Y)', 'result': 'pass' if ok else 'fail',
                           'detail': f'Up {uc:.0f}% / down {dc:.0f}% (the SOP wants ≥100% up and ≤90% down)'})
    if out['calendar'] and peers:
        grid = {}
        for y, v in out['calendar'].items():
            pv = [calendar_years(p).get(y) for p in peers.values() if p is not None]
            pv = [x for x in pv if x is not None]
            if len(pv) >= 3:
                grid[y] = quartile(v, pv)
        if grid:
            out['quartiles'] = grid
            top = sum(1 for q in grid.values() if q <= 2)
            run = longest_run([q == 4 for q in grid.values()])
            stages.append({'stage': '13 Calendar-year quartiles', 'result': 'pass' if top >= 0.7 * len(grid) and run <= 2 else 'fail',
                           'detail': f'Q1/Q2 in {top} of {len(grid)} years; longest Q4 run {run}'})
    stages.append({'stage': '2 AUM, fund age, expense ratio, manager tenure', 'result': 'needs data',
                   'detail': 'Not in the NAV feeds — add a scheme-master source to check the SOP eligibility stage.'})
    passed = [x for x in stages if x['result'] == 'pass']
    failed = [x for x in stages if x['result'] == 'fail']
    out['score'] = {'pass': len(passed), 'fail': len(failed), 'needs': len([x for x in stages if x['result'] == 'needs data'])}
    return out


def quartile(v, others):
    allv = sorted(others + [v], reverse=True)
    rank = allv.index(v) + 1
    return min(4, int(math.ceil(rank / len(allv) * 4)))


def longest_run(flags):
    best = cur = 0
    for f in flags:
        cur = cur + 1 if f else 0
        best = max(best, cur)
    return best


def verdict(res):
    """The research summed up: strong / adequate / weak / insufficient."""
    if res.get('insufficient'):
        return 'insufficient'
    sc = res.get('score') or {}
    vc, vb = (res.get('vs_category') or {}).get('share'), (res.get('vs_benchmark') or {}).get('share')
    shares = [x for x in (vc, vb) if x is not None]
    if not shares:
        return 'insufficient'
    if min(shares) < 40 and sc.get('fail', 0) >= 2:
        return 'weak'
    if min(shares) >= 60 and sc.get('fail', 0) <= 1:
        return 'strong'
    return 'adequate'
