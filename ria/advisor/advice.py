"""Recommendations: BUY · HOLD · ADD · PARTIAL SELL · EXIT · SWITCH · REVIEW.

Each holding is read, in this order, against:
  1. the firm's policy — the recommended list (most recommended / recommended
     / not on the list), the funds named as not recommended;
  2. the SOP numbers from its NAV history (rolling returns against category
     and benchmark, consistency, Sortino, alpha, capture) — over years, never
     weeks: a scheme with under three years of history is sent to REVIEW
     rather than judged;
  3. the portfolio: its weight (concentration), its asset class against the
     risk profile's strategic mix and the valuation zone the firm has set,
     its fit with the client's risk profile, and the timing of the goals.
Every recommendation lists the rules that produced it with their data, the
alternatives (from the firm's list first), the tax and exit-load estimate,
a confidence with its limits, and a review date. It is a draft for an
authorised professional to review — never advice sent, never a trade.
"""
import datetime as dt

import pandas as pd

from ..util import fmt_num, fmt_pct
from . import funds, market as mk

ACTIONS = ['BUY', 'HOLD', 'ADD', 'PARTIAL SELL', 'EXIT', 'SWITCH', 'REVIEW']
DEFAULT_RULES = {'max_single_pct': 20.0, 'crowded_funds': 3, 'drift_band_pct': 5.0, 'min_history_years': 3.0, 'review_days': 90}
RISK_LEVEL = {'small cap': 'Very high', 'mid cap': 'Very high', 'credit risk': 'Moderately high', 'large cap': 'High', 'flexi cap': 'High',
              'multi cap': 'High', 'large and mid': 'High', 'focused': 'High', 'value': 'High', 'contra': 'High', 'elss': 'High', 'index': 'High',
              'aggressive hybrid': 'Moderately high', 'baf': 'Moderate', 'multi asset': 'Moderate', 'equity savings': 'Moderate', 'arbitrage': 'Low',
              'liquid': 'Low', 'overnight': 'Low', 'ultra short': 'Low to moderate', 'money market': 'Low to moderate', 'low duration': 'Low to moderate',
              'short term': 'Moderate', 'floater': 'Moderate', 'medium duration': 'Moderate', 'corporate bond': 'Moderate', 'banking psu': 'Moderate',
              'dynamic bond': 'Moderate', 'gilt': 'Moderate', 'gold': 'Moderately high'}
UNSUITABLE_FOR = {'Conservative': {'small cap', 'mid cap', 'credit risk', 'focused', 'contra', 'value'}, 'Moderate': {'credit risk'}, 'Aggressive': set()}


class Rec(dict):
    pass


def money(v):
    return fmt_num(v, money=True)


def _tax(p, sell_value, a):
    """Tax and charges for selling `sell_value` of a position (estimate, both holding-period cases)."""
    if not sell_value:
        return None
    gain = None
    if p.invested and p.value:
        gain = (p.value - p.invested) * (sell_value / p.value)
    cls = p.cls
    load = a.get('exit_load_equity', 1.0)
    if gain is None:
        return {'text': 'Gain unknown (no purchase value on record) — tax cannot be estimated. Check the exit load in the scheme document.', 'gain': None}
    if gain <= 0:
        return {'text': f'No gain on the amount sold (a loss of {money(-gain)}), so no capital-gains tax; a loss can be set off against other gains.', 'gain': gain}
    if cls in ('equity', 'hybrid') and (p.mix or [0])[0] >= 0.65:
        lt = max(0.0, gain - a.get('tax_ltcg_exempt', 125000)) * a.get('tax_ltcg_equity', 12.5) / 100
        st = gain * a.get('tax_stcg_equity', 20) / 100
        return {'gain': gain, 'text': f'Gain on the amount sold ≈ {money(gain)}. If held over 1 year: LTCG {a.get("tax_ltcg_equity", 12.5):g}% above the '
                f'{money(a.get("tax_ltcg_exempt", 125000))} yearly exemption ≈ {money(lt)}. If held 1 year or less: STCG {a.get("tax_stcg_equity", 20):g}% ≈ {money(st)}'
                f' plus an exit load of about {load:g}% ({money(sell_value * load / 100)}). Holding dates are not on record, so both cases are shown.'}
    slab = a.get('tax_slab', 30)
    return {'gain': gain, 'text': f'Gain on the amount sold ≈ {money(gain)}, taxed at the income-tax slab (assumed {slab:g}%) ≈ {money(gain * slab / 100)} '
            '(debt funds bought after 1 Apr 2023 have no indexation). Check the scheme\'s exit load.'}


def research_for(p, market, a, peers_n=8):
    """The SOP research for a matched scheme, with its peers and benchmark."""
    if not p.code or not market:
        return None
    s = market.history(p.code)
    if len(s) < 30:
        return None
    peers = {}
    for r in market.peers(p.code, peers_n)[:peers_n]:
        ps = market.history(r['code'])
        if len(ps) > 250:
            peers[r['name']] = ps
    bench_sym = mk.BENCHMARK.get(p.cat_id)
    bench, bname = (None, '')
    if bench_sym:
        bs, meta = market.prices(bench_sym)
        if len(bs) > 250:
            bench, bname = bs, dict(mk.INDICES).get(bench_sym, bench_sym)
    res = funds.research(p.name, s, p.cls, peers, bench, bname, a.get('risk_free', 6.5))
    res['cross_check'] = market.cross_check(p.code)
    res['peer_names'] = list(peers)
    return res


def alternatives(p, policy, market, a, n=3):
    """The firm's recommended funds in the same category, matched to AMFI and
    measured; or, with no list for the category, the best peers by the SOP."""
    out = []
    names = [x for x in policy.best_in(p.cat_id) if x]
    for name in names[:5]:
        hit = market.match(name) if market else None
        if hit and p.code and hit['code'] == p.code:
            continue
        alt = {'name': hit['name'] if hit else name, 'why': 'On the firm\'s recommended list for ' + (p.category or 'this category'), 'code': hit['code'] if hit else None}
        if hit and market:
            s = market.history(hit['code'])
            if len(s) > 250:
                tr = funds.trailing(s)
                alt['metrics'] = {k: tr.get(k) for k in ('1Y', '3Y', '5Y')}
                alt['volatility'] = funds.volatility(s)
                alt['max_drawdown'] = funds.max_drawdown(s)
        out.append(alt)
        if len(out) >= n:
            break
    return out


def recommend(pf, market, a, rules=None, research_cache=None):
    """-> (recs, moves, context). recs: per holding; moves: asset-level rebalancing and new money."""
    rules = dict(DEFAULT_RULES, **(rules or {}))
    pol = pf.policy
    total = pf.total
    profile = pf.profile()
    target = pol.target_for(profile)
    zone = (pol.zone or {}).get('zone')
    alloc, amounts = pf.allocation()
    goals = pf.goals()
    near = [g for g in goals if g.get('years') is not None and g['years'] <= 3 and g.get('amount')]
    research_cache = research_cache if research_cache is not None else {}
    today = dt.date.today()
    recs = []
    cat_count = {}
    for p in pf.scheme_positions():
        if p.cat_id:
            cat_count.setdefault(p.cat_id, []).append(p)

    # Equity drift against the strategic mix (and the zone's lean), as LEXI reads it.
    eq_excess = 0.0
    if target and total:
        te, (lo, hi) = target['mix'][0], target['eq']
        drift = alloc['Equity'] - te
        band = rules['drift_band_pct']
        lean_down = zone in ('Expensive', 'Fair Value Plus')
        lean_up = zone in ('Attractive', 'Undervalued')
        if alloc['Equity'] > hi or (lean_down and drift > 0) or (not lean_up and drift > band):
            eq_excess = (alloc['Equity'] - (min(te, hi) if not lean_down else min(te, hi))) / 100 * total
        elif alloc['Equity'] < lo or (lean_up and drift < 0) or (not lean_down and drift < -band):
            eq_excess = (alloc['Equity'] - max(te, lo)) / 100 * total
    eq_positions = [p for p in pf.scheme_positions() if p.mix and p.mix[0] >= 0.65]

    for p in pf.scheme_positions():
        v = p.verdict or {'status': 'unknown'}
        st = v.get('status')
        w = p.value / total * 100 if total else 0
        reasons, rule_ids, limits = [], [], []
        action, amount, alt = 'HOLD', None, []
        key = p.code or p.name
        if key not in research_cache:
            research_cache[key] = research_for(p, market, a)
        res = research_cache[key]
        rv = funds.verdict(res) if res else 'insufficient'
        hist_ok = res is not None and (res.get('history_years') or 0) >= rules['min_history_years']
        evid = {}
        if res and not res.get('insufficient'):
            evid = {'trailing': res.get('trailing'), 'vs_category': res.get('vs_category'), 'vs_benchmark': res.get('vs_benchmark'),
                    'sortino': res.get('sortino'), 'alpha': res.get('alpha'), 'up_capture': res.get('up_capture'), 'down_capture': res.get('down_capture'),
                    'max_drawdown': res.get('max_drawdown'), 'volatility': res.get('volatility'), 'history_years': res.get('history_years'),
                    'stages': res.get('stages'), 'cross_check': res.get('cross_check'), 'verdict': rv}
        else:
            limits.append('No NAV history matched for this scheme' if not p.code else 'NAV history unavailable')
        pol_txt = {'most': 'Most recommended in ' + (p.category or '') + ' on the firm\'s list',
                   'rec': 'Recommended in ' + (p.category or '') + ' on the firm\'s list',
                   'not': 'Named in the policy as not recommended',
                   'unlisted': 'Not on the firm\'s recommended list for ' + (p.category or 'its category'),
                   'none': 'The policy recommends no fund in ' + (p.category or 'this category') + ' at present',
                   'elss': 'ELSS: hold through the 3-year lock-in (the list has no ELSS category)',
                   'nolist': (p.category or 'This category') + ': the policy keeps no list for it',
                   'unknown': 'The category could not be read from the scheme name'}.get(st, '')
        reasons.append({'rule': 'policy', 'text': pol_txt})

        if st == 'unknown' and not res:
            action = 'REVIEW'
            reasons.append({'rule': 'data', 'text': 'Neither the category nor the NAV history could be established, so no recommendation is made.'})
        elif st == 'not':
            alt = alternatives(p, pol, market, a)
            action = 'SWITCH' if alt else 'EXIT'
            amount = p.value
            rule_ids.append('policy-not-recommended')
        elif st == 'elss':
            action = 'HOLD'
            rule_ids.append('policy-elss')
        elif rv == 'weak' and st != 'most':
            if not hist_ok:
                action = 'REVIEW'
                reasons.append({'rule': 'sop', 'text': f'The SOP numbers are weak but the history is under {rules["min_history_years"]:g} years — too short to act on.'})
            else:
                alt = alternatives(p, pol, market, a)
                action = 'SWITCH' if alt else 'EXIT'
                amount = p.value
                rule_ids.append('sop-weak')
                reasons.append({'rule': 'sop', 'text': _sop_line(res)})
        elif st == 'unlisted':
            if rv == 'strong':
                action = 'HOLD'
                reasons.append({'rule': 'sop', 'text': 'Passes the SOP numbers although it is not on the list — worth raising with the research team.'})
                rule_ids.append('sop-strong-unlisted')
            else:
                alt = alternatives(p, pol, market, a)
                action = 'SWITCH' if alt else 'REVIEW'
                amount = p.value if alt else None
                rule_ids.append('policy-unlisted')
                if res and not res.get('insufficient'):
                    reasons.append({'rule': 'sop', 'text': _sop_line(res)})
        elif st == 'none':
            action = 'REVIEW'
            rule_ids.append('policy-none')
        else:
            action = 'HOLD'
            rule_ids.append('policy-listed')
            if res and not res.get('insufficient'):
                reasons.append({'rule': 'sop', 'text': _sop_line(res)})

        # Suitability: a category the profile should not hold.
        if profile and p.cat_id in UNSUITABLE_FOR.get(profile, set()) and action in ('HOLD', 'ADD'):
            action = 'PARTIAL SELL'
            amount = p.value * 0.5
            rule_ids.append('suitability')
            reasons.append({'rule': 'suitability', 'text': f'{p.category} carries {RISK_LEVEL.get(p.cat_id, "high")} risk, which does not suit a {profile} profile; reduce it.'})
        # Concentration.
        if w > rules['max_single_pct'] and action in ('HOLD', 'ADD'):
            action = 'PARTIAL SELL'
            amount = (w - rules['max_single_pct']) / 100 * total
            rule_ids.append('concentration')
            reasons.append({'rule': 'concentration', 'text': f'{w:.1f}% of the portfolio in one scheme, above the {rules["max_single_pct"]:g}% limit; '
                                                            f'reducing by about {money(amount)} brings it to the limit.'})
        # Crowded category: several funds doing the same job.
        crowd = cat_count.get(p.cat_id) or []
        if len({x.name for x in crowd}) >= rules['crowded_funds']:
            reasons.append({'rule': 'overlap', 'text': f'{len({x.name for x in crowd})} funds are held in {p.category}; they largely overlap — consolidate into the strongest one or two.'})
            weakest = sorted(crowd, key=lambda x: (x.verdict or {}).get('status') in ('most', 'rec'))[0]
            if weakest is p and action == 'HOLD':
                action = 'SWITCH' if pol.best_in(p.cat_id) else 'REVIEW'
                amount = p.value
                alt = alt or alternatives(p, pol, market, a)
                rule_ids.append('overlap')
        # Asset-allocation drift, spread over the equity holdings.
        if eq_excess and p in eq_positions and action in ('HOLD', 'ADD'):
            share = p.value / sum(x.value for x in eq_positions) if eq_positions else 0
            if eq_excess > 0:
                action, amount = 'PARTIAL SELL', eq_excess * share
                rule_ids.append('allocation-over')
                reasons.append({'rule': 'allocation', 'text': f'Equity is {alloc["Equity"]:.0f}% against a strategic {target["mix"][0]}% for a {profile} profile'
                                + (f' (market marked {zone})' if zone else '') + f'; this holding\'s share of the reduction is about {money(amount)}.'})
            elif st in ('most', 'rec') and rv != 'weak':
                action, amount = 'ADD', -eq_excess * share
                rule_ids.append('allocation-under')
                reasons.append({'rule': 'allocation', 'text': f'Equity is {alloc["Equity"]:.0f}% against a strategic {target["mix"][0]}%'
                                + (f' (market marked {zone})' if zone else '') + f'; adding about {money(amount)} here moves it toward the target.'})
        # Goals due soon, held in equity.
        if near and p.mix and p.mix[0] >= 0.65 and action == 'HOLD':
            need = sum(g['amount'] for g in near)
            safe = amounts['Debt']
            if need > safe:
                reasons.append({'rule': 'goals', 'text': f'{len(near)} goal(s) fall due within 3 years needing about {money(need)}, more than the {money(safe)} held in debt; '
                                                        'the money for them should move out of equity as the date nears (policy-debt-tenure).'})
                rule_ids.append('goal-timing')

        tax = _tax(p, amount, a) if action in ('PARTIAL SELL', 'EXIT', 'SWITCH') and amount else None
        if not hist_ok and res:
            limits.append(f'{res.get("history_years")} years of NAV history')
        if p.valued_at == 'statement':
            limits.append('valued at the statement value' + (f' as of {str(p.asof)[:10]}' if p.asof else ''))
        if res and (res.get('cross_check') or {}).get('status') == 'mismatch':
            limits.append('NAV sources disagree — see the data notes')
        conf = 'High' if (rv in ('strong', 'weak') and st in ('most', 'rec', 'not', 'unlisted') and hist_ok and not limits) else 'Medium' if (res or st in ('most', 'rec', 'not')) else 'Low'
        if action == 'REVIEW':
            conf = 'Low'
        days = 30 if action == 'REVIEW' else rules['review_days']
        if near and action == 'HOLD':
            days = min(days, 60)
        suit = suitability(p.cat_id, profile, near, action)
        recs.append(Rec(id=f'R{len(recs) + 1}', owner=p.owner, owner_name=p.owner_name, product=p.name, category=p.category, kind='holding', suitability=suit,
                        value=p.value, alloc_pct=w, action=action, amount=amount, reasons=reasons, evidence=evid, alternatives=alt,
                        risk_level=RISK_LEVEL.get(p.cat_id, '—'), tax=tax, confidence={'level': conf, 'limits': limits},
                        review_date=(today + dt.timedelta(days=days)).isoformat(), rules=rule_ids, code=p.code,
                        market={'zone': zone, 'nav_date': p.nav_date}))

    # Asset-level moves: for snapshots without schemes, and new money.
    moves = []
    if target and total and eq_excess and not eq_positions:
        moves.append(Rec(id=f'M{len(moves) + 1}', kind='allocation', product='Equity (across holdings)', action='PARTIAL SELL' if eq_excess > 0 else 'BUY',
                         amount=abs(eq_excess), alloc_pct=alloc['Equity'], category='Asset allocation', value=amounts['Equity'], owner_name='',
                         reasons=[{'rule': 'allocation', 'text': f'Equity is {alloc["Equity"]:.0f}% against a strategic {target["mix"][0]}% '
                                   f'(allowed {target["eq"][0]}–{target["eq"][1]}%) for a {profile} profile' + (f'; market marked {zone}' if zone else '')
                                   + ('. Move about ' + money(abs(eq_excess)) + (' from equity to debt.' if eq_excess > 0 else ' into equity' + (' through an STP.' if zone in ('Expensive', 'Fair Value Plus') else '.')))}],
                         confidence={'level': 'Medium', 'limits': ['the holdings are platform snapshots without scheme detail']}, risk_level='—',
                         review_date=(today + dt.timedelta(days=rules['review_days'])).isoformat(), rules=['allocation'], alternatives=[], evidence={}, tax=None))
    if target and total and alloc['Gold'] > 25:
        moves.append(Rec(id=f'M{len(moves) + 1}', kind='allocation', product='Gold', action='PARTIAL SELL', amount=(alloc['Gold'] - target['mix'][2]) / 100 * total,
                         category='Asset allocation', value=amounts['Gold'], alloc_pct=alloc['Gold'], owner_name='',
                         reasons=[{'rule': 'allocation', 'text': f'Gold is {alloc["Gold"]:.0f}%, above the 25% the policy allows; bring it toward {target["mix"][2]}%.'}],
                         confidence={'level': 'Medium', 'limits': []}, risk_level='Moderately high', review_date=(today + dt.timedelta(days=rules['review_days'])).isoformat(),
                         rules=['allocation-gold'], alternatives=[], evidence={}, tax=None))
    # BUY: a target asset class with nothing in it, from the firm's list.
    if target and total:
        held_cats = {p.cat_id for p in pf.scheme_positions()}
        if target['mix'][2] > 0 and alloc['Gold'] < target['mix'][2] / 2 and 'gold' not in held_cats:
            moves.append(Rec(id=f'M{len(moves) + 1}', kind='new', product='Gold (fund or ETF)', action='BUY', amount=(target['mix'][2] - alloc['Gold']) / 100 * total,
                             category='Gold', value=amounts['Gold'], alloc_pct=alloc['Gold'], owner_name='',
                             reasons=[{'rule': 'allocation', 'text': f'Gold is {alloc["Gold"]:.1f}% against {target["mix"][2]}% in the {profile} strategic mix; '
                                       'a gold fund or ETF brings it toward the target (the policy keeps no fund list for gold).'}],
                             confidence={'level': 'Medium', 'limits': ['no named scheme: the policy has no gold list']}, risk_level='Moderately high',
                             review_date=(today + dt.timedelta(days=rules['review_days'])).isoformat(), rules=['allocation-gold-missing'], alternatives=[], evidence={}, tax=None))
        if eq_excess < 0 and not any(r['action'] == 'ADD' for r in recs):
            cat = 'flexi cap' if zone in ('Attractive', 'Undervalued', None) else 'baf'
            names = pol.best_in(cat)
            moves.append(Rec(id=f'M{len(moves) + 1}', kind='new', product=(names[0] if names else pol.cat(cat)['label'] if pol.cat(cat) else cat), action='BUY',
                             amount=-eq_excess, category=(pol.cat(cat) or {'label': cat})['label'], value=0, alloc_pct=0, owner_name='',
                             reasons=[{'rule': 'allocation', 'text': f'Equity is below the strategic level; new money into {(pol.cat(cat) or {"label": cat})["label"]}'
                                       + (f' (market marked {zone}' + ('; through an STP' if zone in ('Expensive', 'Fair Value Plus') else '') + ')' if zone else '')
                                       + ' from the firm\'s most recommended list.'}],
                             alternatives=[{'name': n, 'why': 'On the firm\'s list'} for n in names[1:4]], confidence={'level': 'Medium', 'limits': []},
                             risk_level=RISK_LEVEL.get(cat, 'High'), review_date=(today + dt.timedelta(days=rules['review_days'])).isoformat(),
                             rules=['allocation-under-buy'], evidence={}, tax=None))
    for m in moves:
        m.setdefault('suitability', suitability({'Gold (fund or ETF)': 'gold'}.get(m['product'], None) if m['kind'] == 'new' else None, profile, near, m['action']))
    ctx = {'profile': profile, 'target': target, 'zone': zone, 'zone_label': pol.zone_label(), 'zone_note': pol.zone_note(), 'alloc': alloc,
           'policy_version': pol.version, 'list_version': pol.list_version, 'rules': rules, 'near_goals': len(near)}
    return recs, moves, ctx


def suitability(cat_id, profile, near_goals, action):
    """Does this product suit this client? Risk profile against the category's risk, and goals due soon."""
    if not profile:
        return {'ok': None, 'text': 'Not assessed: no risk profile is recorded for the client.'}
    risk = RISK_LEVEL.get(cat_id, '—')
    if cat_id in UNSUITABLE_FOR.get(profile, set()):
        return {'ok': False, 'text': f'{risk} risk does not suit a {profile} profile.'}
    if near_goals and risk in ('Very high', 'High') and action in ('BUY', 'ADD'):
        return {'ok': False, 'text': f'{risk} risk while {len(near_goals)} goal(s) fall due within 3 years.'}
    return {'ok': True, 'text': f'{risk} risk is within what a {profile} profile may hold' + (' (equity share checked against the strategic mix).' if risk in ('Very high', 'High') else '.')}


def _sop_line(res):
    bits = []
    vc, vb = res.get('vs_category') or {}, res.get('vs_benchmark') or {}
    if vc.get('share') is not None:
        bits.append(f'at or above its category in {vc["share"]:.0f}% of rolling {res.get("window_years")}-year periods ({vc.get("grade")})')
    if vb.get('share') is not None:
        bits.append(f'above {vb.get("benchmark")} in {vb["share"]:.0f}%')
    t = res.get('trailing') or {}
    if t.get('3Y') is not None:
        bits.append(f'3-year CAGR {t["3Y"]:.1f}%')
    if res.get('sortino') is not None:
        bits.append(f'Sortino {res["sortino"]:.2f}')
    if res.get('alpha') is not None:
        bits.append(f'alpha {res["alpha"]:+.1f}%')
    sc = res.get('score') or {}
    return 'SOP: ' + ('; '.join(bits) if bits else 'no comparable figures') + f' — {sc.get("pass", 0)} stages passed, {sc.get("fail", 0)} failed.'
