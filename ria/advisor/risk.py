"""Portfolio risk from history, and scenarios.

History: for the schemes BOSS can match to AMFI, daily NAVs give the
portfolio's own volatility, worst fall and how its holdings move together
(the weights are today's values; platform snapshots without schemes have no
history and are left out of these figures, which say so).

Scenarios are arithmetic, not predictions: an equity fall applied through
each holding's beta (measured against the NIFTY 50 when its history allows,
else a category default), a rate rise through each debt category's typical
duration, a gold fall, and inflation running hotter for the goals.
"""
import math

import numpy as np
import pandas as pd

from . import funds

BETA_DEFAULT = {'small cap': 1.2, 'mid cap': 1.1, 'large and mid': 1.05, 'large cap': 0.95, 'index': 1.0, 'focused': 1.0, 'value': 1.0,
                'contra': 1.0, 'flexi cap': 1.0, 'multi cap': 1.05, 'elss': 1.0}
DURATION = {'liquid': 0.1, 'overnight': 0.0, 'ultra short': 0.4, 'money market': 0.4, 'low duration': 0.8, 'short term': 2.5, 'floater': 1.0,
            'medium duration': 3.5, 'corporate bond': 2.5, 'banking psu': 2.5, 'credit risk': 2.5, 'dynamic bond': 5.0, 'gilt': 7.0,
            'arbitrage': 0.1, 'equity savings': 1.0, 'baf': 2.0, 'aggressive hybrid': 2.0, 'multi asset': 2.0}


def history_stats(pf, market, years=3):
    """-> dict or None: volatility, drawdown, return vs NIFTY 50, correlation matrix."""
    ps = [p for p in pf.scheme_positions() if p.code]
    if not ps or not market:
        return None
    series = {}
    for p in ps:
        s = market.history(p.code)
        if len(s) > 250:
            series[p.name] = (s, p.value)
    if not series:
        return None
    start = max(s.index[0] for s, _ in series.values())
    start = max(start, pd.Timestamp.today() - pd.DateOffset(years=years))
    rets = pd.DataFrame({n: s[s.index >= start].pct_change() for n, (s, _) in series.items()}).dropna(how='all').fillna(0)
    if len(rets) < 60:
        return None
    w = np.array([series[n][1] for n in rets.columns], dtype=float)
    w = w / w.sum()
    port = rets.values @ w
    pr = pd.Series(port, index=rets.index)
    level = (1 + pr).cumprod()
    covered = sum(series[n][1] for n in rets.columns) / pf.total * 100 if pf.total else 0
    out = {'volatility': float(pr.std() * math.sqrt(252) * 100), 'max_drawdown': float((level / level.cummax() - 1).min() * 100),
           'return_ann': float((level.iloc[-1] ** (252 / len(level)) - 1) * 100), 'from': rets.index[0].date().isoformat(),
           'covered_pct': covered, 'n': len(rets.columns)}
    b, meta = market.prices('^NSEI')
    if len(b) > 250:
        br = b[b.index >= rets.index[0]].pct_change().dropna()
        j = pd.concat([pr, br], axis=1, join='inner').dropna()
        if len(j) > 60:
            bl = (1 + j.iloc[:, 1]).cumprod()
            out['bench'] = {'name': 'NIFTY 50', 'return_ann': float((bl.iloc[-1] ** (252 / len(bl)) - 1) * 100),
                            'volatility': float(j.iloc[:, 1].std() * math.sqrt(252) * 100),
                            'max_drawdown': float((bl / bl.cummax() - 1).min() * 100),
                            'beta': float(np.cov(j.iloc[:, 0], j.iloc[:, 1])[0, 1] / np.var(j.iloc[:, 1], ddof=1))}
    if len(rets.columns) >= 2:
        out['corr'] = rets.corr().round(2)
    return out


def betas(pf, market):
    out = {}
    b, _ = market.prices('^NSEI') if market else (pd.Series(dtype=float), None)
    for p in pf.positions:
        beta = None
        if p.code and len(b) > 250:
            s = market.history(p.code)
            if len(s) > 250:
                _, beta = funds.alpha_beta(s, b, 6.5, years=3)
        out[id(p)] = beta if beta is not None else BETA_DEFAULT.get(p.cat_id, 1.0)
    return out


def scenarios(pf, market, a, equity_fall=10, rate_rise=1.0, gold_fall=10):
    """-> list of {name, impact, pct, detail, by_member}."""
    t = pf.total
    if not t:
        return []
    bt = betas(pf, market)
    rows = []

    def add(name, per_pos, detail):
        by = {}
        for p, loss in per_pos:
            by[p.owner_name] = by.get(p.owner_name, 0) + loss
        tot = sum(l for _, l in per_pos)
        rows.append({'name': name, 'impact': tot, 'pct': tot / t * 100, 'detail': detail, 'by_member': by})

    eq = [(p, -(p.value * (p.mix[0] if p.mix else (1 if p.cls == 'equity' else 0))) * bt[id(p)] * equity_fall / 100) for p in pf.positions]
    add(f'Equity market falls {equity_fall}%', eq, 'Each holding\'s equity share × its beta to the NIFTY 50 (measured over 3 years where the history allows, else a category default).')
    rr = [(p, -(p.value * (p.mix[1] if p.mix else (1 if p.cls in ('debt',) else 0))) * DURATION.get(p.cat_id, 2.0 if p.cls == 'debt' else 0) * rate_rise / 100)
          for p in pf.positions]
    add(f'Interest rates rise {rate_rise:g} percentage point', rr, 'Each debt holding × its category\'s typical duration (liquid 0.1 … gilt 7 years); price change ≈ −duration × rate change.')
    gd = [(p, -(p.value * (p.mix[2] if p.mix else (1 if p.cls == 'gold' else 0))) * gold_fall / 100) for p in pf.positions]
    add(f'Gold falls {gold_fall}%', gd, 'Each holding\'s gold share.')
    combo = [(p, 2 * l1 + l2) for (p, l1), (_, l2) in zip(eq, rr)]
    add(f'Both: equity −{equity_fall * 2}% and rates +{rate_rise:g} pt', combo,
        'A sharper correction with rising rates: twice the equity fall, plus the rate move.')
    return rows


def inflation_stress(goal_plans, a, extra=2.0):
    """How much more each goal needs if inflation runs `extra` points hotter."""
    from .planning import fv, sip_needed
    out = []
    for g in goal_plans:
        if g.get('insufficient') or g.get('inflation') is None:
            continue
        base = g['future']
        hot = fv(g['goal']['amount'], g['inflation'] + extra, g['years'])
        out.append({'goal': g['goal'].get('name'), 'base': base, 'hot': hot,
                    'sip_base': g['sip']['base'], 'sip_hot': sip_needed(hot, g['years'], g['return'], g['corpus'])})
    return out
