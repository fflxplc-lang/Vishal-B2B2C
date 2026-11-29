"""Financial planning: the client's financial health, goals, retirement and a
multi-year strategy.

The inputs are what BOSS records: the client's annual income, the latest
financial-plan round (income, expenses, loans, assets, dependents), goals
(the Goals tab and the plan's goals), insurance policies, and the portfolio.
Every projection uses the assumptions an administrator keeps (inflation,
expected returns), states them, and shows a lower and a higher case: a
projection is arithmetic on assumptions, never a promise.
"""
import math

import pandas as pd

from .portfolio import num

MODE_PER_MONTH = {'monthly': 1, 'month': 1, 'yearly': 1 / 12, 'annual': 1 / 12, 'annually': 1 / 12, 'year': 1 / 12,
                  'quarterly': 1 / 3, 'half yearly': 1 / 6, 'half-yearly': 1 / 6, 'weekly': 52 / 12, 'one time': 0, 'once': 0}


def fv(pv, rate_pct, years):
    return pv * (1 + rate_pct / 100) ** years


def sip_needed(target, years, rate_pct, corpus=0.0, step_up_pct=0.0):
    """Monthly SIP (end of month) that grows `corpus` + SIPs to `target` in `years`."""
    n = int(round(years * 12))
    if n <= 0:
        return max(0.0, target - corpus)
    r = (1 + rate_pct / 100) ** (1 / 12) - 1
    need = target - corpus * (1 + r) ** n
    if need <= 0:
        return 0.0
    if not step_up_pct:
        return need * r / ((1 + r) ** n - 1) if r else need / n
    # With a yearly step-up: solve by bisection.
    lo, hi = 0.0, need
    for _ in range(80):
        mid = (lo + hi) / 2
        if sip_fv(mid, years, rate_pct, step_up_pct) < need:
            lo = mid
        else:
            hi = mid
    return hi


def sip_fv(sip, years, rate_pct, step_up_pct=0.0):
    r = (1 + rate_pct / 100) ** (1 / 12) - 1
    n = int(round(years * 12))
    total, amt = 0.0, sip
    for m in range(n):
        if m and m % 12 == 0:
            amt *= 1 + step_up_pct / 100
        total += amt * (1 + r) ** (n - m - 1)
    return total


def lumpsum_needed(target, years, rate_pct):
    return target / (1 + rate_pct / 100) ** years if years > 0 else target


def blended_return(mix, a):
    """Expected return of an equity/debt/gold mix (%), from the assumptions."""
    e, d, g = [x / 100 for x in mix]
    return e * a.get('ret_equity', 12) + d * a.get('ret_debt', 7) + g * a.get('ret_gold', 8)


def health(pf, a):
    """-> dict of components, each with value, benchmark, status and the data it came from."""
    h = pf.head()
    plan = h.get('plan') or {}
    comps, missing = [], []
    income_y = sum(num(x.get('gross')) for x in plan.get('income') or []) or num(h.get('annualIncome'))
    if pf.scope == 'family':
        income_y = sum((sum(num(x.get('gross')) for x in (m.get('plan') or {}).get('income') or []) or num(m.get('annualIncome'))) for m in pf.members) or income_y
    exp_m = sum(num(x.get('amt')) * MODE_PER_MONTH.get(str(x.get('mode') or 'monthly').lower(), 1) for x in plan.get('expenses') or [])
    emi_m = sum(num(x.get('emi')) for x in plan.get('loans') or [])
    loans_out = sum(num(x.get('out')) for x in plan.get('loans') or [])
    assets_other = num(plan.get('assetsTotal'))
    bank = num(plan.get('bank'))
    income_m = income_y / 12 if income_y else 0
    if income_m and exp_m:
        save = income_m - exp_m - emi_m
        rate = save / income_m * 100
        comps.append({'name': 'Savings rate', 'value': f'{rate:.0f}% (₹{save:,.0f}/month)', 'benchmark': '20% or more',
                      'status': 'good' if rate >= 20 else 'watch' if rate >= 10 else 'risk', 'score': min(100, max(0, rate * 4))})
    else:
        missing.append('monthly income and expenses (financial plan)')
    if income_m:
        dti = emi_m / income_m * 100
        comps.append({'name': 'EMIs vs income', 'value': f'{dti:.0f}%', 'benchmark': 'under 35%',
                      'status': 'good' if dti < 35 else 'watch' if dti < 50 else 'risk', 'score': max(0, 100 - dti * 2)})
    liq = pf.liquidity()['liquid'] + bank
    if exp_m:
        months = liq / (exp_m + emi_m) if (exp_m + emi_m) else 0
        comps.append({'name': 'Emergency fund', 'value': f'{months:.1f} months of expenses', 'benchmark': '6 months',
                      'status': 'good' if months >= 6 else 'watch' if months >= 3 else 'risk', 'score': min(100, months / 6 * 100)})
    life = sum(num(p.get('sumAssured')) for m in pf.members for p in m.get('insurance') or [] if 'life' in str(p.get('category') or p.get('type') or '').lower() or 'term' in str(p.get('plan') or '').lower())
    health_cover = sum(num(p.get('sumAssured')) for m in pf.members for p in m.get('insurance') or [] if 'health' in str(p.get('category') or p.get('type') or '').lower())
    if income_y:
        need = income_y * 10 + loans_out
        comps.append({'name': 'Life cover', 'value': f'₹{life:,.0f}', 'benchmark': f'about ₹{need:,.0f} (10× income + loans)',
                      'status': 'good' if life >= need else 'watch' if life >= need / 2 else 'risk', 'score': min(100, life / need * 100) if need else 0})
    n_people = max(1, len(pf.members) + len((plan.get('dependents') or [])))
    want_health = 500000 * n_people
    comps.append({'name': 'Health cover', 'value': f'₹{health_cover:,.0f}', 'benchmark': f'about ₹{want_health:,.0f} (₹5 L a person)',
                  'status': 'good' if health_cover >= want_health else 'watch' if health_cover else 'risk', 'score': min(100, health_cover / want_health * 100)})
    alloc, _ = pf.allocation()
    target = pf.policy.target_for(pf.profile())
    if target:
        eq, (lo, hi) = alloc['Equity'], target['eq']
        ok = lo <= eq <= hi
        comps.append({'name': 'Allocation vs risk profile', 'value': f'equity {eq:.0f}%', 'benchmark': f'{lo}–{hi}% for {pf.profile()}',
                      'status': 'good' if ok else 'risk', 'score': 100 if ok else 40})
    else:
        missing.append('risk profile')
    net = pf.total + assets_other + bank - loans_out
    scored = [c['score'] for c in comps]
    score = round(sum(scored) / len(scored)) if scored else None
    return {'components': comps, 'score': score, 'missing': missing, 'net_worth': net, 'income_y': income_y, 'expenses_m': exp_m,
            'emi_m': emi_m, 'loans': loans_out, 'life_cover': life, 'health_cover': health_cover}


def goal_plan(goal, pf, a, corpus=0.0):
    """One goal: the amount needed, the monthly SIP for it, and a lower/higher case."""
    years = goal.get('years')
    amount = goal.get('amount') or 0
    if years is None or not amount:
        return {'goal': goal, 'insufficient': 'needs a target amount and a target date'}
    if years < 1 / 12:
        return {'goal': goal, 'insufficient': 'the target date has passed or is this month — it needs the money now, not a SIP'}
    infl_key = 'inflation_education' if 'educat' in str(goal.get('name') or '').lower() else 'inflation'
    infl = a.get(infl_key, 6)
    # A plan goal carries today's value (pv); a Goals-tab target is the amount needed then.
    future = fv(amount, infl, years) if goal.get('pv') or goal.get('fromPlan') else amount
    tenure = pf.policy.mix_for_tenure(years)
    prof = pf.profile() or 'Moderate'
    mix = (pf.policy.target_for(prof) or {'mix': [55, 31, 14]})['mix'] if years >= 5 else ([35, 65, 0] if years >= 3 else [0, 100, 0])
    base = blended_return(mix, a)
    cases = {}
    for label, delta in (('lower', -2), ('base', 0), ('higher', 2)):
        cases[label] = sip_needed(future, years, base + delta, corpus)
    return {'goal': goal, 'years': years, 'future': future, 'inflation': infl if (goal.get('pv') or goal.get('fromPlan')) else None,
            'mix': mix, 'return': base, 'sip': cases, 'lumpsum': lumpsum_needed(max(0, future - fv(corpus, base, years)), years, base),
            'step_up_sip': sip_needed(future, years, base, corpus, 10), 'tenure': tenure, 'corpus': corpus}


def retirement(age, retire_age, monthly_expense, a, corpus=0.0, life=85, post_ret=None):
    infl = a.get('inflation', 6)
    pre = blended_return([60, 35, 5], a)
    post = post_ret if post_ret is not None else a.get('ret_debt', 7)
    years = max(0, retire_age - age)
    exp_then = monthly_expense * 12 * (1 + infl / 100) ** years
    n = max(1, life - retire_age)
    g = (1 + post / 100) / (1 + infl / 100) - 1         # real return in retirement
    need = exp_then * ((1 - (1 + g) ** -n) / g if g else n)
    out = {'years': years, 'expense_then_y': exp_then, 'corpus_needed': need, 'pre_return': pre, 'post_return': post, 'inflation': infl,
           'life': life, 'corpus': corpus}
    out['sip'] = {k: sip_needed(need, years, pre + d, corpus) for k, d in (('lower', -2), ('base', 0), ('higher', 2))}
    out['step_up_sip'] = sip_needed(need, years, pre, corpus, 10)
    return out


def projection(pf, a, years=10, extra_sip=0.0):
    """Year-by-year value of today's portfolio plus its live SIPs, at the
    assumption returns for its current mix, in a lower/base/higher case."""
    alloc, _ = pf.allocation()
    mix = [alloc['Equity'], alloc['Debt'] + alloc['Other / unsplit'], alloc['Gold']]
    base = blended_return(mix, a)
    sip = pf.sip_monthly() + extra_sip
    rows = []
    for y in range(0, years + 1):
        row = {'year': y}
        for label, d in (('lower', -2), ('base', 0), ('higher', 2)):
            r = base + d
            row[label] = fv(pf.total, r, y) + sip_fv(sip, y, r)
        rows.append(row)
    return {'rows': rows, 'return': base, 'sip': sip, 'mix': mix}
