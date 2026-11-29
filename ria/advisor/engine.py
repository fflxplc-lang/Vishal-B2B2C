"""The advisor: from a question about a client, a family or the market to a
complete, explained answer — the same result shape as the data analyst's
(answer, KPIs, charts, tables, findings, next steps, limits, calculations,
data used), plus the recommendation list a professional reviews.
"""
import datetime as dt
import time

import pandas as pd

from ..analyses.base import Out
from ..storage import new_id, now
from ..util import fmt_num, fmt_pct, jsonable
from . import advice as adv, funds, intents, market as mk, planning, risk
from .policy import Policy
from .portfolio import Portfolio, num
from .views import Views


def money(v):
    return fmt_num(v, money=True)


class Advisor(Views):
    def __init__(self, root, store):
        self.market = mk.Market(root)
        from .workflow import Workflow
        self.flow = Workflow(root)
        self.store = store

    # ---- entry ---------------------------------------------------------------------
    def answer(self, owner, question, bundle=None, policy_data=None, opts=None):
        t0 = time.time()
        opts = opts or {}
        pol = Policy(policy_data)
        found = intents.detect(question) or ['portfolio']
        o = Out()
        res = {'id': new_id('RUN'), 'created': now(), 'question': question, 'intents': found, 'blocks': [], 'insights': [], 'calculations': [],
               'warnings': [], 'insufficient': [], 'sources': [], 'followups': [], 'recommendations': [], 'kind': 'advisor'}
        a = {k: float(v['value']) for k, v in self.market.assumptions().items()}
        pf = None
        if bundle and bundle.get('members'):
            pf = Portfolio(bundle, pol, self.market)
            res['client'] = {'id': bundle.get('clientId'), 'name': pf.head_name(), 'scope': pf.scope, 'members': [m.get('name') for m in pf.members]}
            for w in pf.warnings:
                o.warn(w)
        f = set(found)
        if bundle and bundle.get('book'):
            self._book(bundle, pol, a, o, res)
        elif 'stock' in f and not (pf and f & {'portfolio', 'family', 'overview'}):
            self._stock(question, pf, a, o)
        elif 'sip_calc' in f and not pf:
            self._sip_calc(question, a, o)
        elif 'fi' in f and pf:
            self._fi(pf, a, o)
        elif 'retirement' in f:
            self._retirement(question, pf, a, o)
        elif 'market' in f and not (f & {'portfolio', 'family', 'risk'}):
            self._market(pf, pol, a, o)
        elif 'compare_funds' in f and not pf:
            self._compare(question, pol, a, o)
        elif not pf:
            o.cannot('Choose a client first (⋯ → Choose a client, or name them in the question): this question is about a portfolio.')
        else:
            if 'overview' in f and not (f & {'scenario', 'report'}):
                self._overview(pf, a, o, res)
            elif 'performance' in f:
                self._performance(pf, a, o)
            elif 'scenario' in f:
                self._scenarios(question, pf, a, o)
            elif 'health' in f and not (f & {'portfolio', 'report'}):
                self._health(pf, a, o)
            elif 'goals' in f and not (f & {'portfolio', 'report', 'strategy'}):
                self._goals(pf, a, o)
            elif 'strategy' in f:
                self._strategy(question, pf, a, o, res)
            elif 'risk' in f and not (f & {'report'}):
                self._risk(pf, a, o)
            elif 'overlap' in f:
                self._overlap(pf, o)
            elif 'market' in f:
                self._market(pf, pol, a, o)
            elif 'compare_funds' in f:
                self._alternatives_view(pf, a, o, res)
            else:
                only = next((x for x in ('underperform', 'exit', 'sell', 'hold') if x in f), None)
                self._review(pf, a, o, res, only=only, full='report' in f or 'portfolio' in f or 'family' in f)
        self._sources(pf, res)
        if pf and pf.total and 'overview' not in f:
            self._snapshot(pf, a)
        return self._finish(res, o, owner, t0)

    # ---- portfolio review (the full one) ---------------------------------------------------
    def _summary(self, pf, a, o):
        t = pf.total
        gain, gain_pct = pf.gain()
        x = pf.xirr()
        alloc, amounts = pf.allocation()
        who = pf.head_name() + (f' family ({len(pf.members)} members)' if pf.scope == 'family' else '')
        o.kpis([{'label': 'Portfolio value', 'value': money(t)},
                {'label': 'Invested (where recorded)', 'value': money(pf.invested) if pf.invested else '—'},
                {'label': 'Gain', 'value': (money(gain) + (f' ({fmt_pct(gain_pct)})' if gain_pct is not None else '')) if pf.invested else '—', 'delta': gain_pct},
                {'label': 'XIRR (value-weighted)', 'value': f'{x:.1f}%' if x is not None else '—'},
                {'label': 'Live SIPs a month', 'value': money(pf.sip_monthly())},
                {'label': 'Risk profile', 'value': pf.profile() or 'not recorded'}], title=who)
        o.chart('donut', 'Asset allocation', [k for k, v in amounts.items() if v], [{'name': 'Value', 'data': [round(v) for v in amounts.values() if v]}], unit='money')
        target = pf.policy.target_for(pf.profile())
        if target:
            o.table('Allocation against the policy', ['Asset', 'Now', f'Strategic ({pf.profile()})', 'Gap'],
                    [[k, f'{alloc[k]:.1f}%', f'{v}%', f'{alloc[k] - v:+.1f} pts'] for k, v in zip(['Equity', 'Debt', 'Gold'], target['mix'])],
                    note=f'Equity allowed {target["eq"][0]}–{target["eq"][1]}%; gold up to 25% (policy-risk-allocation). Market zone: {pf.policy.zone_label()}.')
        elif t:
            o.warn('No risk profile is recorded, so the allocation cannot be checked against the policy. Record the ISEQ / risk profile on the client.')
        if pf.scope == 'family':
            bm = pf.by_member()
            o.chart('bar', 'By family member', [m['name'] for m in bm.values()], [{'name': 'Value', 'data': [round(m['value']) for m in bm.values()]}], unit='money')
            o.table('Family members', ['Member', 'Relation', 'Value', 'Share', 'Positions', 'Live SIPs / month'],
                    [[m['name'], m['relation'] or '—', money(m['value']), f'{m["value"] / t * 100:.1f}%' if t else '—', m['positions'], money(m['sip_monthly'])] for m in bm.values()],
                    note='Each investment stays with its owner; the family total adds distinct holdings only.')
        rows = []
        for p in sorted(pf.positions, key=lambda p: -(p.value or 0)):
            rows.append([p.owner_name if pf.scope == 'family' else None, p.name, p.category, money(p.value), f'{p.value / t * 100:.1f}%' if t else '—',
                         money(p.invested) if p.invested else '—', f'{p.xirr:.1f}%' if p.xirr is not None else '—',
                         (f'AMFI NAV {p.nav_date}' if p.valued_at == 'AMFI NAV' else f'statement {str(p.asof or "")[:10]}')])
        cols = ['Owner', 'Holding', 'Category', 'Value', 'Share', 'Invested', 'XIRR', 'Valued at']
        if pf.scope != 'family':
            cols = cols[1:]
            rows = [r[1:] for r in rows]
        if rows:
            o.table('Holdings', cols, rows[:80])
        sch = [p for p in pf.positions if p.kind == 'scheme']
        if pf.positions and not sch:
            o.warn('BOSS holds this portfolio as platform snapshots (asset-class sleeves), not scheme by scheme; scheme-level research and '
                   'buy/hold/sell per fund need scheme holdings (a manual holding, a PMS import or an uploaded statement).')
        conc = pf.concentration()
        if conc:
            o.calc(f'Concentration: largest position {conc["top_share"]:.1f}% ({conc["top"].name}); top five {conc["top5_share"]:.1f}%; '
                   f'effectively {conc["effective_n"]:.1f} equal positions' + (f'; largest fund house {conc["house"]} {conc["house_share"]:.1f}%.' if conc.get('house') else '.'))
        liq = pf.liquidity()
        if t:
            o.insight('fact', f'Liquid within days: {money(liq["liquid"])} ({liq["liquid_pct"]:.0f}%); hard to sell quickly (PMS/AIF/structured): '
                              f'{money(liq["illiquid"])} ({liq["illiquid_pct"]:.0f}%)' + (f'; ELSS under lock-in rules: {money(liq["elss"])}.' if liq['elss'] else '.'))
        o.calc('Values: units × the latest AMFI NAV where units are on file, otherwise the statement value and its date. '
               'Allocation: each fund category\'s equity/debt/gold split from the firm\'s policy (multi asset 40/45/15, BAF 50/50, …); platform sleeves by their asset class.')
        return t

    def _review(self, pf, a, o, res, only=None, full=True):
        t = pf.total
        if full or not only:
            o.heading('Portfolio')
            self._summary(pf, a, o)
        if not t and not pf.sips:
            o.cannot('No investments are on record in BOSS for ' + pf.head_name() + '.')
            return
        dup, crowded = pf.overlap()
        if full and (dup or crowded):
            self._overlap(pf, o, quiet=True)
        o.heading('Recommendations')
        rv, rules = self.flow.rules()
        recs, moves, ctx = adv.recommend(pf, self.market, a, rules)
        items = recs + moves
        if only:
            want = {'underperform': {'SWITCH', 'EXIT', 'REVIEW'}, 'exit': {'EXIT', 'SWITCH'}, 'sell': {'PARTIAL SELL', 'EXIT'}, 'hold': {'HOLD', 'ADD'}}[only]
            shown = [r for r in items if r['action'] in want]
            if only == 'underperform':
                shown = [r for r in recs if (r.get('evidence') or {}).get('verdict') == 'weak' or r['action'] in ('SWITCH', 'EXIT')]
        else:
            shown = items
        counts = {}
        for r in items:
            counts[r['action']] = counts.get(r['action'], 0) + 1
        o.kpis([{'label': k.title(), 'value': str(v)} for k, v in sorted(counts.items(), key=lambda kv: adv.ACTIONS.index(kv[0]))], title='Across the portfolio')
        o.blocks.append({'type': 'recs', 'title': {'underperform': 'Underperforming or off-policy holdings', 'exit': 'Holdings that may warrant a complete exit or switch',
                                                   'sell': 'Holdings to reduce', 'hold': 'Holdings to continue'}.get(only, 'Recommendation for each holding'),
                         'items': jsonable(shown), 'context': jsonable(ctx)})
        if not shown:
            o.say({'underperform': 'No holding is underperforming by the SOP measures or off the firm\'s list.', 'exit': 'No holding calls for a complete exit.',
                   'sell': 'No holding needs reducing.', 'hold': 'No holding is a plain hold.'}.get(only, 'No recommendations.'))
        # Research table (the SOP numbers) for the matched schemes.
        rtab = []
        for r in recs:
            e = r.get('evidence') or {}
            if not e:
                continue
            tr = e.get('trailing') or {}
            rtab.append([r['product'], tr.get('1Y'), tr.get('3Y'), tr.get('5Y'), (e.get('vs_category') or {}).get('share'), (e.get('vs_benchmark') or {}).get('share'),
                         e.get('sortino'), e.get('alpha'), e.get('max_drawdown'), e.get('verdict')])
        if rtab:
            f1 = lambda v, s='%': '—' if v is None else (f'{v:.1f}{s}' if s else f'{v:.2f}')
            o.table('Fund research (the SOP measures)', ['Scheme', '1Y', '3Y CAGR', '5Y CAGR', 'Rolling ≥ category', 'Rolling ≥ benchmark', 'Sortino 3Y', 'Alpha 3Y', 'Max drawdown', 'Reading'],
                    [[x[0], f1(x[1]), f1(x[2]), f1(x[3]), f1(x[4], '% of periods'), f1(x[5], '% of periods'), f1(x[6], ''), f1(x[7]), f1(x[8]), x[9]] for x in rtab],
                    note='Benchmarks are price indices (TRI is not on the current feed), which flatters a fund by about the dividend yield.')
        if only:
            label = {'underperform': 'underperforming or off-policy', 'exit': 'calling for a complete exit or switch', 'sell': 'to reduce', 'hold': 'to continue'}[only]
            o.say(f'{len(shown)} holding(s) {label}' + (': ' + '; '.join(f'{r["product"]} ({r["action"].lower()})' for r in shown[:6]) if shown else '') + '.')
            res['advice_payload'] = jsonable({'recs': recs, 'moves': moves, 'context': ctx, 'rules_version': rv,
                                              'summary': {'total': t, 'counts': counts, 'profile': pf.profile(), 'profile_date': pf.head().get('iseqProfileDate')}})
            o.warn('These are recommendations for an authorised professional to review and approve — not advice to the client and not instructions to transact.')
            return
        sw = sum(r['amount'] or 0 for r in items if r['action'] in ('PARTIAL SELL', 'EXIT', 'SWITCH'))
        ad = sum(r['amount'] or 0 for r in items if r['action'] in ('ADD', 'BUY'))
        say = f'{pf.head_name()}' + (' (family)' if pf.scope == 'family' else '') + f': portfolio {money(t)}. '
        say += ', '.join(f'{v} {k.lower()}' for k, v in sorted(counts.items(), key=lambda kv: adv.ACTIONS.index(kv[0]))) + '.'
        if sw:
            say += f' About {money(sw)} would move out of current holdings'
            say += f' and {money(ad)} into new or existing ones.' if ad else '.'
        o.say(say)
        if ctx.get('zone_note'):
            o.insight('fact', ctx['zone_note'])
        o.calc(f'Rules version {rv}: single holding above {rules["max_single_pct"]:g}% is reduced; {int(rules["crowded_funds"])}+ funds in one category are consolidated; '
               f'equity drift beyond {rules["drift_band_pct"]:g} pts (or against the valuation zone) is rebalanced; schemes with under '
               f'{rules["min_history_years"]:g} years of NAV are reviewed, not judged. Policy: {ctx["policy_version"]}; list: {ctx["list_version"] or "—"}.')
        o.warn('These are recommendations for an authorised professional to review and approve — not advice to the client and not instructions to transact. '
               'Past performance does not guarantee future returns.')
        res['advice_payload'] = jsonable({'recs': recs, 'moves': moves, 'context': ctx, 'rules_version': rv,
                                          'summary': {'total': t, 'counts': counts, 'profile': pf.profile(), 'profile_date': pf.head().get('iseqProfileDate')}})
        for r in items:
            if r['action'] in ('SWITCH', 'EXIT', 'PARTIAL SELL') and r.get('reasons'):
                o.insight('risk' if r['action'] != 'PARTIAL SELL' else 'watch', f'{r["action"].title()}: {r["product"]} — {r["reasons"][-1]["text"]}')
        res['followups'] = [f'What happens to this portfolio if equity falls 20%?', 'Identify overlapping investments across family members',
                            'Prepare a five-year and ten-year financial strategy', 'What is the current financial health of this client?']

    def _overlap(self, pf, o, quiet=False):
        dup, crowded = pf.overlap()
        if not quiet:
            o.heading('Overlap')
        if dup:
            o.table('The same scheme held more than once', ['Scheme', 'Held by', 'Lines', 'Value', 'Through'],
                    [[d['scheme'], ', '.join(d['members']), d['lines'], money(d['value']), d['via']] for d in dup])
        if crowded:
            o.table('Categories held through several funds', ['Category', 'Funds', 'Held by', 'Value'],
                    [[c['category'], len(c['funds']), ', '.join(c['members']), money(c['value'])] for c in crowded],
                    note='Funds in the same category hold largely the same stocks; two well-chosen funds usually do the job of four.')
        if not dup and not crowded:
            if not quiet:
                o.say('No scheme is held twice and no category is spread over three or more funds' + (' across the family.' if pf.scope == 'family' else '.'))
        else:
            o.say(f'{len(dup)} scheme(s) held more than once and {len(crowded)} crowded categor{"y" if len(crowded) == 1 else "ies"}' + (' across the family.' if pf.scope == 'family' else '.'))
            o.insight('watch', 'Overlap means the portfolio is less diversified than its number of funds suggests.')
        if not [p for p in pf.positions if p.kind == 'scheme']:
            o.warn('Overlap is checked scheme by scheme; this portfolio has no scheme-level holdings, only platform totals.')
        o.calc('Overlap at scheme and category level. Stock-level overlap inside funds needs their monthly portfolio disclosures, which no current source provides.')

    def _risk(self, pf, a, o):
        o.heading('Risk and diversification')
        self._summary(pf, a, o)
        hs = risk.history_stats(pf, self.market)
        if hs:
            items = [{'label': 'Volatility (3Y, annualised)', 'value': f'{hs["volatility"]:.1f}%'},
                     {'label': 'Worst fall (3Y)', 'value': f'{hs["max_drawdown"]:.1f}%'},
                     {'label': 'Return (annualised)', 'value': f'{hs["return_ann"]:.1f}%'}]
            if hs.get('bench'):
                b = hs['bench']
                items += [{'label': 'NIFTY 50 return', 'value': f'{b["return_ann"]:.1f}%'}, {'label': 'Beta to NIFTY 50', 'value': f'{b["beta"]:.2f}'}]
            o.kpis(items, title=f'From NAV history since {hs["from"]} ({hs["n"]} schemes, {hs["covered_pct"]:.0f}% of the value)')
            if hs.get('corr') is not None:
                c = hs['corr']
                o.table('How the holdings move together (correlation of daily returns)', [''] + list(c.columns),
                        [[n] + [float(v) for v in c.loc[n].values] for n in c.index], note='Near 1: they move together and diversify little.')
                hi = [(i, j, c.loc[i, j]) for ii, i in enumerate(c.index) for j in c.columns[ii + 1:] if c.loc[i, j] >= 0.9]
                if hi:
                    o.insight('watch', 'Pairs that move almost identically (correlation ≥ 0.9): ' + '; '.join(f'{i} & {j}' for i, j, _ in hi[:4]) + '.')
        else:
            o.warn('No NAV history could be matched for the holdings, so volatility and drawdown are not measured; the scenarios below use category defaults.')
        self._scenarios('', pf, a, o, heading=False)

    def _scenarios(self, q, pf, a, o, heading=True):
        if heading:
            o.heading('Scenarios')
        pct = intents.percent_in(q) or 10
        rate = 1.0
        if q and 'rate' in q.lower():
            rate = intents.percent_in(q) or 1.0
            pct = 10
        rows = risk.scenarios(pf, self.market, a, equity_fall=pct, rate_rise=rate)
        if not rows:
            o.cannot('No portfolio value on record to apply a scenario to.')
            return
        o.chart('bar', 'Estimated impact', [r['name'] for r in rows], [{'name': 'Change in value', 'data': [round(r['impact']) for r in rows]}], unit='money', note='horizontal')
        cols = ['Scenario', 'Change', '% of portfolio'] + ([m.get('name') for m in pf.members] if pf.scope == 'family' else []) + ['How it is worked out']
        o.table('Scenarios', cols, [[r['name'], money(r['impact']), f'{r["pct"]:.1f}%'] + ([money(r['by_member'].get(m.get('name'), 0)) for m in pf.members] if pf.scope == 'family' else []) + [r['detail']] for r in rows])
        main = rows[0]
        o.say(f'If the equity market fell {pct:g}%, this portfolio would lose about {money(-main["impact"])} ({-main["pct"]:.1f}%) on these assumptions.')
        gp = [planning.goal_plan(g, pf, a) for g in pf.goals()]
        hot = risk.inflation_stress(gp, a)
        if hot:
            o.table('If inflation runs 2 points hotter', ['Goal', 'Needed (base)', 'Needed (hotter)', 'SIP (base)', 'SIP (hotter)'],
                    [[h['goal'], money(h['base']), money(h['hot']), money(h['sip_base']), money(h['sip_hot'])] for h in hot])
        o.warn('Scenarios are simulations on stated assumptions, not predictions of what the market will do.')

    def _health(self, pf, a, o):
        o.heading('Financial health')
        self._wealth(pf, o)
        h = planning.health(pf, a)
        o.kpis([{'label': 'Health score', 'value': f'{h["score"]}/100' if h['score'] is not None else '—'},
                {'label': 'Net worth (recorded)', 'value': money(h['net_worth'])},
                {'label': 'Annual income', 'value': money(h['income_y']) if h['income_y'] else 'not recorded'},
                {'label': 'Monthly expenses', 'value': money(h['expenses_m']) if h['expenses_m'] else 'not recorded'},
                {'label': 'Loans outstanding', 'value': money(h['loans'])}])
        if h['components']:
            o.table('Health check', ['Area', 'Now', 'Benchmark', 'Status'], [[c['name'], c['value'], c['benchmark'], c['status'].upper()] for c in h['components']])
            for c in h['components']:
                if c['status'] == 'risk':
                    o.insight('risk', f'{c["name"]}: {c["value"]} against {c["benchmark"]}.')
        if h['missing']:
            o.warn('Not recorded, so not assessed: ' + '; '.join(h['missing']) + '. Fill the client\'s financial plan (income, expenses, loans, assets) to complete it.')
        o.say(f'Financial health score {h["score"]}/100' + (f' from {len(h["components"])} checks.' if h['components'] else '.') if h['score'] is not None else 'Too little is recorded to score financial health.')
        o.calc('Score = average of the checks shown (each 0–100). Sources: annual income on the client, the latest financial-plan round (income, expenses, loans, assets), insurance policies, and the portfolio.')

    def _goals(self, pf, a, o):
        o.heading('Goals')
        gs = pf.goals()
        if not gs:
            o.cannot('No goals are recorded for this client (Goals tab or the financial plan). The policy starts from goals: "no goals = no investment policy".')
            return
        plans, gctx = planning.goal_progress(pf, a)
        self._goal_table(plans, gctx, o)
        rows = []
        for p in plans:
            g = p['goal']
            if p.get('insufficient'):
                rows.append([g.get('name'), g.get('owner_name'), '—', '—', '—', '—', p['insufficient']])
                continue
            rows.append([g.get('name'), g.get('owner_name'), f'{p["years"]:.1f} yrs', money(p['future']), money(p['sip']['base']),
                         f'{money(p["sip"]["higher"])} – {money(p["sip"]["lower"])}', p['tenure']['mix']])
        o.table('What each goal needs', ['Goal', 'For', 'Time left', 'Amount needed', 'Monthly SIP (base)', 'SIP range', 'Policy fund mix for the tenure'], rows)
        alloc, amounts = pf.allocation()
        near = [p for p in plans if not p.get('insufficient') and p['years'] <= 3]
        if near and alloc['Equity'] > 50:
            o.insight('risk', f'{len(near)} goal(s) fall due within 3 years while {alloc["Equity"]:.0f}% of the portfolio is in equity — '
                              'a fall just before the date would hit them. The policy keeps money for goals under 3 years in debt / arbitrage.')
        tot = sum(p['sip']['base'] for p in plans if not p.get('insufficient'))
        o.say(f'{len(gs)} goal(s); together they need about {money(tot)} a month in SIPs (base case), against {money(pf.sip_monthly())} running now.')
        o.calc(f'Amount needed: plan goals (today\'s value) grown at inflation {a.get("inflation", 6):g}% (education {a.get("inflation_education", 10):g}%); '
               'Goals-tab targets taken as the amount needed on the date. SIP = the monthly amount that reaches it at the expected return of the goal\'s mix '
               '(equity/debt/gold returns from the assumptions), with a case 2 points lower and higher. Existing investments are not earmarked to goals in BOSS, so they are not netted off.')
        o.warn('Projections are arithmetic on assumptions, not guaranteed outcomes.')

    def _strategy(self, q, pf, a, o, res):
        o.heading('Five- and ten-year strategy')
        self._summary(pf, a, o)
        pj = planning.projection(pf, a, years=10)
        o.chart('line', 'Projected value (current holdings + live SIPs)', [f'Year {r["year"]}' for r in pj['rows']],
                [{'name': 'Base', 'data': [round(r['base']) for r in pj['rows']]}, {'name': 'Lower (−2 pts)', 'data': [round(r['lower']) for r in pj['rows']], 'band': 'low'},
                 {'name': 'Higher (+2 pts)', 'data': [round(r['higher']) for r in pj['rows']], 'band': 'high'}], unit='money')
        r5, r10 = pj['rows'][5], pj['rows'][10]
        o.kpis([{'label': 'In 5 years (base)', 'value': money(r5['base'])}, {'label': '5-year range', 'value': f'{money(r5["lower"])} – {money(r5["higher"])}'},
                {'label': 'In 10 years (base)', 'value': money(r10['base'])}, {'label': '10-year range', 'value': f'{money(r10["lower"])} – {money(r10["higher"])}'}])
        o.calc(f'Projection: today\'s {money(pf.total)} and {money(pj["sip"])}/month of live SIPs at {pj["return"]:.1f}% a year (the current mix at the assumption returns), ±2 points.')
        mix = planning.strategy_mix(pf, a)
        o.table(f'Where new money goes ({mix["profile"]} profile)', ['Horizon', 'Use', 'Goals', 'Equity / debt / gold', "Instruments (firm's list where it keeps one)"],
                [[r['bucket'], r['use'], ', '.join(r['goals']) or '—', r['mix'], r['instruments']] for r in mix['rows']],
                note=mix['stocks_note'] + ' Index funds, ETFs, G-secs and bonds appear as categories: the policy keeps no named list for them.')
        fi = planning.financial_independence(pf, a)
        if fi and fi.get('years') is not None:
            o.insight('fact', f"Financial independence ({money(fi['fi_number_today'])} in today's money) is about {fi['years']:.1f} years away on the current course.")
        self._goals(pf, a, o)
        self._review(pf, a, o, res, full=False)

    def _retirement(self, q, pf, a, o):
        o.heading('Retirement')
        age, ret_age = intents.ages_in(q)
        h = pf.head() if pf else {}
        age = age or h.get('age')
        ret_age = ret_age or 60
        plan = h.get('plan') or {}
        exp_m = sum(num(x.get('amt')) * planning.MODE_PER_MONTH.get(str(x.get('mode') or 'monthly').lower(), 1) for x in plan.get('expenses') or [])
        amts = intents.amounts(q)
        if amts and not exp_m:
            exp_m = amts[0][0]
        if not age or not exp_m:
            o.cannot('A retirement plan needs the current age and monthly expenses — record them on the client (date of birth; the financial plan\'s expenses) '
                     'or say them in the question, e.g. "retirement plan, age 35, expenses 60,000 a month, retire at 55".')
            return
        corpus = pf.total if pf else 0
        r = planning.retirement(age, ret_age, exp_m, a, corpus=corpus)
        o.kpis([{'label': 'Years to retirement', 'value': str(r['years'])}, {'label': 'Yearly expenses then', 'value': money(r['expense_then_y'])},
                {'label': 'Corpus needed', 'value': money(r['corpus_needed'])}, {'label': 'Monthly SIP (base)', 'value': money(r['sip']['base'])},
                {'label': 'With a 10% yearly step-up', 'value': money(r['step_up_sip']) + ' to start'}])
        o.table('Monthly SIP in three cases', ['Case', 'Return before retirement', 'Monthly SIP'],
                [['Lower', f'{r["pre_return"] - 2:.1f}%', money(r['sip']['lower'])], ['Base', f'{r["pre_return"]:.1f}%', money(r['sip']['base'])],
                 ['Higher', f'{r["pre_return"] + 2:.1f}%', money(r['sip']['higher'])]])
        o.say(f'Retiring at {ret_age} (now {age}), expenses of {money(exp_m)} a month today become {money(r["expense_then_y"] / 12)} a month then; '
              f'a corpus of about {money(r["corpus_needed"])} funds them to age {r["life"]}. That needs about {money(r["sip"]["base"])} a month'
              + (f', counting the current {money(corpus)} portfolio' if corpus else '') + '.')
        o.calc(f'Inflation {r["inflation"]:g}%; return before retirement {r["pre_return"]:.1f}% (60/35/5 equity/debt/gold at the assumption returns), '
               f'after retirement {r["post_return"]:g}%; corpus = present value at retirement of expenses growing with inflation for {r["life"] - ret_age} years.')
        o.warn('Projections are arithmetic on assumptions, not guaranteed outcomes.')

    def _sip_calc(self, q, a, o):
        o.heading('SIP needed')
        amts = [x for x in intents.amounts(q) if x[0] >= 10000]
        years = intents.years_in(q)
        if not amts or not years:
            o.cannot('Say the target and the time, e.g. "how much SIP for 1 crore in 15 years".')
            return
        target = amts[0][0]
        rate = intents.percent_in(q) or a.get('ret_equity', 12)
        rows = [[f'{rate + d:.1f}%', money(planning.sip_needed(target, years, rate + d)), money(planning.sip_needed(target, years, rate + d, step_up_pct=10)),
                 money(planning.lumpsum_needed(target, years, rate + d))] for d in (-2, 0, 2)]
        o.table(f'To reach {money(target)} in {years:g} years', ['Return a year', 'Monthly SIP', 'SIP with 10% yearly step-up (to start)', 'Or a lump sum today'], rows)
        base = planning.sip_needed(target, years, rate)
        o.say(f'About {money(base)} a month for {years:g} years reaches {money(target)} at {rate:g}% a year ({money(base * 12 * years)} invested in all).')
        o.calc('Monthly SIP at the end of each month, compounding monthly at the yearly rate; the rate is the equity assumption unless the question names one.')
        o.warn(f'{money(target)} in {years:g} years buys what about {money(target / (1 + a.get("inflation", 6) / 100) ** years)} buys today at {a.get("inflation", 6):g}% inflation. '
               'Returns are assumptions, not guarantees.')

    def _market(self, pf, pol, a, o):
        o.heading('Market conditions')
        rows, notes = [], []
        for sym, name in mk.INDICES:
            s, meta = self.market.prices(sym)
            if len(s) < 5:
                rows.append([name, '—', '—', '—', '—', '—', 'no data'])
                continue
            tr = funds.trailing(s)
            hi = s[s.index >= s.index[-1] - pd.DateOffset(years=1)].max()
            fr = mk.freshness((meta or {}).get('time') or s.index[-1].isoformat(), 'price')
            sma200 = s.iloc[-200:].mean() if len(s) >= 200 else None
            trend = '—' if sma200 is None else ('above its 200-day average' if s.iloc[-1] > sma200 else 'below its 200-day average')
            rows.append([name, f'{s.iloc[-1]:,.2f}', fmt_pct(tr.get('1M')), fmt_pct(tr.get('1Y')), f'{(s.iloc[-1] / hi - 1) * 100:.1f}%', trend, fr['label']])
            if fr['stale']:
                notes.append(f'{name}: {fr["label"]}')
        o.table('Indices and gold', ['Index', 'Level', '1 month', '1 year', 'From 52-week high', 'Trend', 'As of'], rows,
                note='Source: Yahoo Finance (unofficial, delayed). Not live prices.')
        for n in notes:
            o.warn('Stale: ' + n)
        def move_rows(lst):
            out = []
            for sym, name in lst:
                s, meta = self.market.prices(sym, rng='2y')
                if len(s) < 5:
                    continue
                tr = funds.trailing(s)
                out.append((name, s.iloc[-1], tr.get('1M'), tr.get('3M'), tr.get('1Y')))
            return out
        sec = move_rows(mk.SECTORS)
        if sec:
            sec.sort(key=lambda r: -(r[3] if r[3] is not None else -999))
            o.chart('bar', 'Sectors: 3-month move', [r[0] for r in sec], [{'name': '3 months %', 'data': [round(r[3], 1) if r[3] is not None else None for r in sec]}], note='horizontal')
            o.table('Sector indices', ['Sector', '1 month', '3 months', '1 year'], [[r[0], fmt_pct(r[2]), fmt_pct(r[3]), fmt_pct(r[4])] for r in sec])
            o.insight('fact', f'Strongest sector over 3 months: {sec[0][0]} ({fmt_pct(sec[0][3])}); weakest: {sec[-1][0]} ({fmt_pct(sec[-1][3])}).')
        glb = move_rows(mk.GLOBAL)
        if glb:
            o.table('Global markets, oil, gold and the dollar', ['Market', 'Level', '1 month', '1 year'], [[r[0], f'{r[1]:,.2f}', fmt_pct(r[2]), fmt_pct(r[4])] for r in glb])
        z = pol.zone_label()
        o.kpis([{'label': 'Firm\'s valuation zone', 'value': z}, {'label': 'Repo rate (assumption)', 'value': f'{a.get("repo_rate", 6.5):g}%'},
                {'label': 'Inflation (assumption)', 'value': f'{a.get("inflation", 6):g}%'}, {'label': '10Y G-sec (assumption)', 'value': f'{a.get("gsec_10y", 7):g}%'}])
        asm = self.market.assumptions()
        o.calc('Macro figures are the administrator-kept assumptions: ' + '; '.join(f'{asm[k]["label"]} {asm[k]["value"]:g}{asm[k]["unit"][:1] if asm[k]["unit"].startswith("%") else ""} '
                                                                                f'({asm[k]["source"]}{", as of " + asm[k]["as_of"] if asm[k]["as_of"] else ", date not recorded"})'
                                                                                for k in ('repo_rate', 'inflation', 'gsec_10y') if k in asm) + '.')
        if pol.zone_note():
            o.insight('fact', pol.zone_note())
        news = self.market.news('Indian stock market Nifty', 10)
        if news:
            from ..analyses import sentiment as sn
            scored = [(n, sn.score(n['title'])) for n in news]
            pos = sum(1 for _, s in scored if s and s >= 0.05)
            neg = sum(1 for _, s in scored if s and s <= -0.05)
            o.table('Headlines (sentiment is one input, not a decision)', ['Headline', 'Publisher', 'Tone'],
                    [[n['title'], n.get('publisher') or '', sn.label(s)] for n, s in scored])
            o.insight('fact', f'News tone: {pos} positive, {neg} negative of {len(scored)} headlines.')
        else:
            o.warn('No headlines could be fetched, so news sentiment is not included.')
        if pf and pf.total:
            alloc, _ = pf.allocation()
            s, _ = self.market.prices('^NSEI')
            m1 = funds.trailing(s).get('1M') if len(s) else None
            if m1 is not None:
                o.say(f'The NIFTY 50 moved {m1:+.1f}% over the past month; with {alloc["Equity"]:.0f}% in equity, a move like that is roughly '
                      f'{money(pf.total * alloc["Equity"] / 100 * m1 / 100)} on this portfolio. Market zone: {z}.')
        else:
            o.say(f'Market valuation zone set by the firm: {z}.' + (' ' + pol.zone_note() if pol.zone_note() else ''))

    def _compare(self, q, pol, a, o):
        o.heading('Fund comparison')
        self.market.refresh_amfi()
        import re
        parts = re.split(r'\bvs\.?\b|\bversus\b|\bagainst\b|\band\b|,', re.sub(r'^.*?\bcompare\b', '', q, flags=re.I), flags=re.I)
        names = [p.strip(' ?.') for p in parts if len(p.strip()) > 4]
        hits = [(n, self.market.match(n)) for n in names[:4]]
        hits = [(n, h) for n, h in hits if h]
        if len(hits) < 1:
            o.cannot('Name the schemes to compare, e.g. "compare HDFC Mid Cap Fund vs Kotak Mid Cap Fund".')
            return
        rows, curves = [], {}
        for n, h in hits:
            s = self.market.history(h['code'])
            cat = pol.category_of(h['name'])
            res = funds.research(h['name'], s, funds.asset_class(cat), {}, None, '', a.get('risk_free', 6.5)) if len(s) > 30 else {}
            tr = res.get('trailing') or {}
            v = pol.verdict(h['name'])
            rows.append([h['name'], h['category'] or (cat or {}).get('label', '—'), {'most': 'Most recommended', 'rec': 'Recommended', 'not': 'Not recommended',
                                                                                     'unlisted': 'Not on the list'}.get(v['status'], '—'),
                         fmt_pct(tr.get('1Y')), fmt_pct(tr.get('3Y')), fmt_pct(tr.get('5Y')),
                         f'{res["volatility"]:.1f}%' if res.get('volatility') else '—', f'{res["max_drawdown"]:.1f}%' if res.get('max_drawdown') is not None else '—',
                         f'{res["sortino"]:.2f}' if res.get('sortino') is not None else '—', f'{h["nav"]} ({h["date"]})'])
            if len(s) > 250:
                curves[h['name']] = s
        o.table('Side by side', ['Scheme', 'SEBI category', 'Firm\'s list', '1Y', '3Y CAGR', '5Y CAGR', 'Volatility', 'Max drawdown', 'Sortino 3Y', 'Latest NAV'], rows)
        if len(curves) >= 2:
            start = max(s.index[0] for s in curves.values())
            start = max(start, pd.Timestamp.today() - pd.DateOffset(years=5))
            idx = pd.date_range(start, pd.Timestamp.today(), freq='ME')
            series = []
            for n, s in curves.items():
                ss = s[s.index >= start].resample('ME').last().reindex(idx).ffill()
                series.append({'name': n, 'data': [None if pd.isna(v) else round(v / ss.dropna().iloc[0] * 100, 1) for v in ss]})
            o.chart('line', 'Growth of 100 (month-ends)', [d.strftime('%b %Y') for d in idx], series)
        o.say(f'{len(hits)} scheme(s) compared on AMFI NAV history; the firm\'s list status is shown beside the numbers.')
        o.warn('Past performance does not guarantee future returns; the firm\'s list and the client\'s goals decide, not the highest return.')

    def _alternatives_view(self, pf, a, o, res):
        o.heading('Alternatives')
        rv, rules = self.flow.rules()
        recs, moves, ctx = adv.recommend(pf, self.market, a, rules)
        rows = []
        for r in recs:
            for alt in r.get('alternatives') or []:
                m = alt.get('metrics') or {}
                rows.append([r['product'], r['action'], alt['name'], alt['why'], fmt_pct(m.get('1Y')), fmt_pct(m.get('3Y')), fmt_pct(m.get('5Y'))])
        if rows:
            o.table('Alternatives to current holdings', ['Current', 'Recommendation', 'Alternative', 'Why', '1Y', '3Y CAGR', '5Y CAGR'], rows)
            o.say(f'{len(rows)} alternative(s) from the firm\'s recommended list for holdings flagged to switch or review.')
        else:
            o.say('No holding is flagged for a switch, so no alternatives are proposed.')
        res['advice_payload'] = jsonable({'recs': recs, 'moves': moves, 'context': ctx, 'summary': {'total': pf.total}, 'rules_version': rv})

    # ---- monitoring --------------------------------------------------------------------
    def monitor(self, bundle, policy_data, client_name):
        pol = Policy(policy_data)
        pf = Portfolio(bundle, pol, self.market)
        a = {k: float(v['value']) for k, v in self.market.assumptions().items()}
        cid = bundle.get('clientId')
        made = []
        rv, rules = self.flow.rules()
        target = pol.target_for(pf.profile())
        alloc, _ = pf.allocation()
        if target and pf.total:
            lo, hi = target['eq']
            if not lo <= alloc['Equity'] <= hi:
                made.append(self.flow.add_alert(cid, client_name, 'allocation', 'high', f'Equity {alloc["Equity"]:.0f}% is outside the {lo}–{hi}% allowed for a {pf.profile()} profile.'))
            elif abs(alloc['Equity'] - target['mix'][0]) > rules['drift_band_pct'] * 2:
                made.append(self.flow.add_alert(cid, client_name, 'allocation', 'medium', f'Equity {alloc["Equity"]:.0f}% has drifted from the strategic {target["mix"][0]}%.'))
        for p in pf.scheme_positions():
            if (p.verdict or {}).get('status') == 'not':
                made.append(self.flow.add_alert(cid, client_name, 'policy', 'high', f'{p.name} is named in the policy as not recommended.'))
        for g in pf.goals():
            if g.get('years') is not None and g['years'] <= 1 and g.get('amount') and alloc.get('Equity', 0) > 40:
                made.append(self.flow.add_alert(cid, client_name, 'goal', 'high', f'Goal "{g.get("name")}" is due within a year while {alloc["Equity"]:.0f}% is in equity.'))
        prev = self.flow.snapshots(cid, pf.scope)
        gp, _ = planning.goal_progress(pf, a)
        sc = planning.portfolio_score(pf, a, None, gp)
        if prev and pf.total:
            last = prev[-1]
            if last['day'] != dt.date.today().isoformat() and last['value']:
                ch = (pf.total / last['value'] - 1) * 100
                if abs(ch) >= 10:
                    made.append(self.flow.add_alert(cid, client_name, 'change', 'medium', f'Portfolio value moved {ch:+.0f}% since {last["day"]} ({money(last["value"])} → {money(pf.total)}).'))
                if last['equity_pct'] is not None and abs(alloc['Equity'] - last['equity_pct']) >= 10:
                    made.append(self.flow.add_alert(cid, client_name, 'change', 'medium', f'Equity share moved from {last["equity_pct"]:.0f}% to {alloc["Equity"]:.0f}% since {last["day"]}.'))
        if pf.total:
            self.flow.snapshot(cid, pf.scope, pf.total, pf.invested, alloc, sc['score'] if sc else None, {m['name']: m['value'] for m in pf.by_member().values()})
        for g in gp:
            pr = g.get('progress') or {}
            if pr.get('status') == 'off track':
                made.append(self.flow.add_alert(cid, client_name, 'goal', 'medium', f'Goal "{g["goal"].get("name")}" is {pr["funded_pct"]:.0f}% funded on present course; '
                                                                                  f'about {money(pr["extra_sip"])} more a month closes the gap.'))
        for adv_row in self.flow.list([cid]):
            if adv_row['review_date'] and adv_row['review_date'] <= dt.date.today().isoformat() and adv_row['status'] in ('Client Accepted', 'Executed', 'Internally Approved', 'Sent to Client'):
                made.append(self.flow.add_alert(cid, client_name, 'review', 'medium', f'The recommendation of {adv_row["created"][:10]} is due for review ({adv_row["review_date"]}).', adv_row['id']))
        return [m for m in made if m]

    # ---- result -------------------------------------------------------------------------
    def _sources(self, pf, res):
        if pf:
            res['sources'].append({'kind': 'internal', 'kindLabel': 'BOSS data (your access)', 'name': f'{pf.head_name()} — ' + ('family portfolio' if pf.scope == 'family' else 'portfolio'),
                                   'rows': len(pf.positions), 'note': f'{len(pf.members)} member(s): holdings, SIPs, goals, insurance and the financial plan, as you can see them in BOSS.'})
        st = self.market.status()
        for s in st['sources']:
            if s.get('lastOk'):
                res['sources'].append({'kind': 'external', 'kindLabel': 'Market data', 'name': s['name'], 'url': s['url'], 'retrievedAt': s['lastOk'],
                                       'note': s.get('freshness') or ''})

    def _finish(self, res, o, owner, t0):
        from ..engine import Engine
        res['blocks'] += o.blocks
        res['insights'] += o.insights
        res['calculations'] += o.calcs
        res['warnings'] += o.warnings
        res['insufficient'] += o.insufficient
        ans = ' '.join(o.answer).strip()
        if not ans and o.insufficient:
            ans = o.insufficient[0]
        res['answer'] = ans
        res['ms'] = int((time.time() - t0) * 1000)
        res = jsonable(res)
        self.store.save_run(owner, res['question'], res)
        return res
