"""More of the advisor's answers: the client in one view (wealth, liabilities,
health, portfolio health, goal progress), financial independence,
performance against the plan, company research, and the whole book.
Mixed into Advisor (engine.py)."""
import re

import pandas as pd

from ..util import fmt_num, fmt_pct, jsonable
from . import advice as adv, funds, market as mk, planning, risk
from .portfolio import Portfolio


def money(v):
    return fmt_num(v, money=True)


class Views:
    # ---- snapshots ---------------------------------------------------------------------
    def _snapshot(self, pf, a, recs=None):
        try:
            gp, _ = planning.goal_progress(pf, a)
            sc = planning.portfolio_score(pf, a, recs, gp)
            alloc, _ = pf.allocation()
            self.flow.snapshot(pf.bundle.get('clientId'), pf.scope, pf.total, pf.invested, alloc, sc['score'] if sc else None,
                               {m['name']: m['value'] for m in pf.by_member().values()})
        except Exception:
            pass

    # ---- wealth, the overview, goals ------------------------------------------------------
    def _wealth(self, pf, o):
        rows, tot = planning.family_wealth(pf)
        o.table('Wealth and liabilities' + (' by family member' if pf.scope == 'family' else ''),
                ['Member', 'Investments', 'Other recorded assets', 'Loans', 'Net worth', 'Income a year', 'Expenses a month'],
                [[r['name'], money(r['investments']), money(r['other_assets']), money(r['loans']), money(r['net']),
                  money(r['income_y']) if r['income_y'] else '—', money(r['expenses_m']) if r['expenses_m'] else '—'] for r in rows]
                + ([['Family', money(tot['investments']), money(tot['other_assets']), money(tot['loans']), money(tot['net']), money(tot['income_y']),
                     money(tot['expenses_m'])]] if pf.scope == 'family' else []),
                note="Investments are the holdings each member owns in BOSS; other assets and loans come from each member's financial plan. Nothing is counted twice.")
        if not any(r['plan'] for r in rows):
            o.warn('No financial plan (income, expenses, loans, assets) is recorded, so wealth shows investments only.')
        return rows, tot

    def _goal_table(self, gp, gctx, o):
        if not gp:
            return
        rows = []
        for p in gp:
            g = p['goal']
            if p.get('insufficient'):
                rows.append([g.get('name'), g.get('owner_name'), '—', '—', '—', '—', '—', p['insufficient']])
                continue
            pr = p.get('progress') or {}
            rows.append([g.get('name'), g.get('owner_name'), f'{p["years"]:.1f} yrs', money(p['future']), money(pr.get('projected')),
                         f'{pr["funded_pct"]:.0f}%' if pr.get('funded_pct') is not None else '—', (pr.get('status') or '—').upper(),
                         (money(pr['extra_sip']) + ' more a month') if pr.get('extra_sip') else 'none'])
        o.table('Goal progress', ['Goal', 'For', 'Time left', 'Needed then', 'Projected then', 'Funded', 'Status', 'To close the gap'], rows,
                note="BOSS does not earmark investments to goals: today's portfolio (after a six-month emergency reserve"
                     + (f' of {money(gctx["reserve"])}' if gctx and gctx.get('reserve') else '')
                     + ") and the live SIPs are shared across goals in proportion to what each needs today, grown at each goal's expected return. A projection, not a promise.")
        for p in gp:
            pr = p.get('progress') or {}
            if pr.get('status') == 'off track':
                o.insight('risk', f'Goal "{p["goal"].get("name")}" is {pr["funded_pct"]:.0f}% funded on present course; about {money(pr["extra_sip"])} more a month closes the gap.',
                          action=f'Raise the SIP for "{p["goal"].get("name")}" by about {money(pr["extra_sip"])} a month, or move its date.')

    def _overview(self, pf, a, o, res):
        o.heading('Financial overview')
        rows, tot = self._wealth(pf, o)
        h = planning.health(pf, a)
        rv, rules = self.flow.rules()
        recs, moves, ctx = adv.recommend(pf, self.market, a, rules)
        gp, gctx = planning.goal_progress(pf, a)
        sc = planning.portfolio_score(pf, a, recs, gp)
        o.kpis([{'label': 'Net worth' + (' (family)' if pf.scope == 'family' else ''), 'value': money(tot['net'])},
                {'label': 'Investments', 'value': money(tot['investments'])}, {'label': 'Loans', 'value': money(tot['loans'])},
                {'label': 'Financial health', 'value': f'{h["score"]}/100' if h['score'] is not None else '—'},
                {'label': 'Portfolio health', 'value': f'{sc["score"]}/100' if sc else '—'}, {'label': 'Risk profile', 'value': pf.profile() or 'not recorded'}],
               title=pf.head_name() + (' — family' if pf.scope == 'family' else ''))
        if sc:
            o.table('Portfolio health score', ['Part', 'Score', 'Basis'], [[x['name'], f'{x["score"]}/100', x['basis']] for x in sc['parts']],
                    note='The average of the parts that can be measured.')
        if h['components']:
            o.table('Financial health', ['Area', 'Now', 'Benchmark', 'Status'], [[c['name'], c['value'], c['benchmark'], c['status'].upper()] for c in h['components']])
        self._goal_table(gp, gctx, o)
        self._summary(pf, a, o)
        counts = {}
        for r in recs + moves:
            counts[r['action']] = counts.get(r['action'], 0) + 1
        o.blocks.append({'type': 'recs', 'title': 'Recommendation for each holding', 'items': jsonable(recs + moves), 'context': jsonable(ctx)})
        res['advice_payload'] = jsonable({'recs': recs, 'moves': moves, 'context': ctx, 'rules_version': rv,
                                          'summary': {'total': pf.total, 'counts': counts, 'profile': pf.profile(), 'profile_date': pf.head().get('iseqProfileDate')}})
        off = [g for g in gp if (g.get('progress') or {}).get('status') == 'off track']
        o.say(f'{pf.head_name()}' + (' (family)' if pf.scope == 'family' else '') + f': net worth {money(tot["net"])} — investments {money(tot["investments"])}, '
              f'loans {money(tot["loans"])}. Financial health {h["score"] if h["score"] is not None else "—"}/100, portfolio health {sc["score"] if sc else "—"}/100. '
              + (f'{len(off)} goal(s) off track. ' if off else '') + ', '.join(f'{v} {k.lower()}' for k, v in counts.items()) + '.')
        if h['missing']:
            o.warn('Not recorded, so not assessed: ' + '; '.join(h['missing']) + '.')
        o.warn('Recommendations are drafts for an authorised professional to review — not advice to the client and not instructions to transact.')
        res['followups'] = ['How can this family achieve financial independence?', 'Prepare a five-year and ten-year financial strategy',
                            "Compare the client's actual investment performance with planned goals", 'What is the impact of current market conditions on this portfolio?']
        self._snapshot(pf, a, recs)

    def _fi(self, pf, a, o):
        o.heading('Financial independence')
        r = planning.financial_independence(pf, a)
        if not r:
            o.cannot("Financial independence needs the monthly expenses — record them in the client's financial plan.")
            return
        o.kpis([{'label': "Independence corpus (today's money)", 'value': money(r['fi_number_today'])},
                {'label': 'Years to get there (base case)', 'value': f'{r["years"]:.1f}' if r['years'] is not None else 'over 50'},
                {'label': 'Corpus needed then', 'value': money(r.get('fi_number_then')) if r.get('fi_number_then') else '—'},
                {'label': 'Live SIPs a month', 'value': money(r['sip'])}])
        o.say((f'At today\'s expenses of {money(r["expenses_y"] / 12)} a month, independence needs about {money(r["fi_number_today"])} in today\'s money '
               f'({100 / r["withdrawal"]:.0f}× yearly expenses). On the current portfolio and SIPs at {r["return"]:.1f}% a year, that is reached in about {r["years"]:.1f} years.')
              if r['years'] is not None else 'On the current portfolio and SIPs the independence corpus is not reached within 50 years; the SIP needs to rise.')
        o.calc(f'Independence corpus = yearly expenses ÷ a safe withdrawal of {r["withdrawal"]:g}% a year, growing with inflation at {r["inflation"]:g}%; '
               f'the portfolio and live SIPs grow at {r["return"]:.1f}% (its current mix at the assumption returns).')
        o.warn('Projections are arithmetic on assumptions, not guaranteed outcomes.')

    def _performance(self, pf, a, o):
        o.heading('Performance against the plan')
        snaps = self.flow.snapshots(pf.bundle.get('clientId'), pf.scope)
        if len(snaps) >= 2:
            o.chart('line', 'Portfolio value at each review', [s['day'] for s in snaps], [{'name': 'Value', 'data': [round(s['value'] or 0) for s in snaps]}], unit='money')
            first, last = snaps[0], snaps[-1]
            ch = ((last['value'] or 0) / first['value'] - 1) * 100 if first['value'] else None
            o.kpis([{'label': f'Since {first["day"]}', 'value': fmt_pct(ch), 'delta': ch},
                    {'label': 'Equity then → now', 'value': f'{first["equity_pct"] or 0:.0f}% → {last["equity_pct"] or 0:.0f}%'},
                    {'label': 'Portfolio health then → now', 'value': f'{first["score"] if first["score"] is not None else "—"} → {last["score"] if last["score"] is not None else "—"}'}])
            o.calc('Each point is the value RIA recorded when the portfolio was reviewed or monitored (new money included), not a time-weighted return.')
        else:
            o.warn('RIA has recorded this portfolio fewer than twice, so there is no history yet; it builds up with each review and the daily monitoring.')
        hs = risk.history_stats(pf, self.market)
        if hs and hs.get('bench'):
            o.kpis([{'label': "Schemes' return (annualised)", 'value': f'{hs["return_ann"]:.1f}%'}, {'label': 'NIFTY 50, same period', 'value': f'{hs["bench"]["return_ann"]:.1f}%'}],
                   title=f'From NAV history since {hs["from"]}')
        gp, gctx = planning.goal_progress(pf, a)
        self._goal_table(gp, gctx, o)
        x = pf.xirr()
        on = sum(1 for g in gp if (g.get('progress') or {}).get('status') == 'on track')
        o.say(f'Value {money(pf.total)}' + (f', XIRR {x:.1f}%' if x is not None else '') + '. '
              + (f'{on} of {len([g for g in gp if g.get("progress")])} goals on track.' if gp else 'No goals recorded to compare with.'))
        o.warn('Projections are arithmetic on assumptions, not guaranteed outcomes.')

    # ---- a listed company ----------------------------------------------------------------
    def _stock(self, q, pf, a, o):
        o.heading('Company research')
        name = re.sub(r'\b(analy[sz]e|research|fundamentals?|financial statements?|balance sheet|earnings|valuation|of|the|share|shares|stock|stocks|price|company|'
                      r'analysis|for|me|show|kya|hai|ka|ki|ke|should|i|we|buy|sell|hold|what|are|is|how|tell|about)\b', ' ', q, flags=re.I)
        name = re.sub(r'\s+', ' ', re.sub(r'[^A-Za-z0-9& .-]', ' ', name)).strip()
        hits = self.market.search(name) if name else []
        hits = [h for h in hits if h.get('type') in (None, 'EQUITY')] or hits
        if not hits:
            o.cannot('Name the company, e.g. "fundamentals of HDFC Bank".')
            return
        h = hits[0]
        s, meta = self.market.prices(h['symbol'], rng='5y')
        if len(s) < 30:
            o.cannot(f'No price history for {h["name"]} on the feed.')
            return
        tr = funds.trailing(s)
        yr = s[s.index >= s.index[-1] - pd.DateOffset(years=1)]
        fr = mk.freshness((meta or {}).get('time') or s.index[-1].isoformat(), 'price')
        vol = funds.volatility(s)
        o.kpis([{'label': h['name'], 'value': f'₹{s.iloc[-1]:,.2f}'}, {'label': '1 year', 'value': fmt_pct(tr.get('1Y')), 'delta': tr.get('1Y')},
                {'label': '3-year CAGR', 'value': fmt_pct(tr.get('3Y'))}, {'label': '52-week range', 'value': f'₹{yr.min():,.0f} – ₹{yr.max():,.0f}'},
                {'label': 'Volatility', 'value': f'{vol:.0f}%' if vol else '—'}, {'label': 'Worst fall (3Y)', 'value': f'{funds.max_drawdown(s, 3):.0f}%'}],
               title=f'{h["symbol"]} · {fr["label"]}')
        idx = s[s.index >= s.index[-1] - pd.DateOffset(years=3)].resample('W').last().dropna()
        series = [{'name': h['name'], 'data': [round(v / idx.iloc[0] * 100, 1) for v in idx]}]
        b, _ = self.market.prices('^NSEI')
        if len(b) > 30:
            bi = b.resample('W').last().reindex(idx.index).ffill()
            if bi.notna().any():
                base = bi.dropna().iloc[0]
                series.append({'name': 'NIFTY 50', 'data': [None if pd.isna(v) else round(v / base * 100, 1) for v in bi]})
        o.chart('line', 'Growth of 100 over 3 years (weekly)', [d.strftime('%b %Y') for d in idx.index], series)
        f = self.market.fundamentals(h['symbol'])
        if f and any(v is not None for k, v in f.items() if k not in ('sector', 'industry')):
            pc = lambda v: f'{v * 100:.1f}%' if v is not None else '—'
            o.table('Fundamentals (as published by the feed)', ['Measure', 'Value'], [
                ['Sector / industry', f'{f.get("sector") or h.get("sector") or "—"} / {f.get("industry") or h.get("industry") or "—"}'],
                ['Price / earnings', f'{f["pe"]:.1f}' if f.get('pe') else '—'], ['Price / book', f'{f["pb"]:.1f}' if f.get('pb') else '—'],
                ['Market cap', money(f['market_cap']) if f.get('market_cap') else '—'], ['Return on equity', pc(f.get('roe'))],
                ['Debt / equity', f'{f["debt_to_equity"]:.0f}%' if f.get('debt_to_equity') is not None else '—'], ['Revenue growth (yoy)', pc(f.get('revenue_growth'))],
                ['Earnings growth (yoy)', pc(f.get('earnings_growth'))], ['Profit margin', pc(f.get('profit_margin'))],
                ['Free cash flow', money(f['free_cash_flow']) if f.get('free_cash_flow') else '—'], ['Dividend yield', pc(f.get('dividend_yield'))]],
                note="Summary figures from the price feed (Yahoo Finance), not the company's filed statements; check the annual report and exchange filings before relying on them.")
        else:
            o.warn('Company fundamentals are not available from the current feed for this listing; add an approved source (⋯ → External sources) for filed financial statements.')
        news = self.market.news(h['name'], 8)
        if news:
            from ..analyses import sentiment as sn
            sc = [(n, sn.score(n['title'])) for n in news]
            o.table('Recent headlines (sentiment is one input, not a decision)', ['Headline', 'Publisher', 'Tone'], [[n['title'], n.get('publisher') or '', sn.label(x)] for n, x in sc])
        o.say(f'{h["name"]} ({h["symbol"]}): ₹{s.iloc[-1]:,.2f}, {fmt_pct(tr.get("1Y"))} over a year' + (f', {fmt_pct(tr.get("3Y"))} a year over three' if tr.get('3Y') is not None else '')
              + '. ' + ('Fundamentals as published by the feed are shown.' if f else 'Fundamentals are not on the current feed.'))
        o.warn("Research for a professional to weigh, not a recommendation to buy or sell; a direct stock belongs in a portfolio only within its equity share and the client's suitability.")

    # ---- the book ------------------------------------------------------------------------------
    def _book(self, bundle, pol, a, o, res):
        o.heading('Across the clients you can see')
        self.market.refresh_amfi()
        pfs = []
        for b in bundle.get('clients') or []:
            try:
                p = Portfolio(b, pol, self.market, refresh=False)
                if p.total:
                    pfs.append(p)
            except Exception:
                continue
        if not pfs:
            o.cannot('No client within your access has investments on record in BOSS.')
            return
        total = sum(p.total for p in pfs)
        alloc = {'Equity': 0.0, 'Debt': 0.0, 'Gold': 0.0, 'Other / unsplit': 0.0}
        cats, schemes, status, prof, act = {}, {}, {}, {}, []
        for p in pfs:
            al, amt = p.allocation()
            for k in alloc:
                alloc[k] += amt[k]
            prof[p.profile() or 'Not recorded'] = prof.get(p.profile() or 'Not recorded', 0) + 1
            reasons = []
            t = pol.target_for(p.profile())
            if t and not t['eq'][0] <= al['Equity'] <= t['eq'][1]:
                reasons.append(f'equity {al["Equity"]:.0f}% outside {t["eq"][0]}–{t["eq"][1]}%')
            if not p.profile():
                reasons.append('no risk profile')
            for pos in p.positions:
                cats[pos.category] = cats.get(pos.category, 0) + pos.value
                if pos.kind == 'scheme':
                    s = schemes.setdefault(pos.name, {'value': 0, 'clients': set()})
                    s['value'] += pos.value
                    s['clients'].add(p.head_name())
                    stt = (pos.verdict or {}).get('status', 'unknown')
                    status[stt] = status.get(stt, 0) + pos.value
                    if stt == 'not':
                        reasons.append(f'{pos.name} (not recommended)')
            if reasons:
                act.append((p.head_name(), p.total, reasons))
        o.kpis([{'label': 'Clients with investments', 'value': str(len(pfs))}, {'label': 'Value', 'value': money(total)},
                {'label': 'Equity', 'value': f'{alloc["Equity"] / total * 100:.0f}%'}, {'label': 'Clients to act on', 'value': str(len(act))},
                {'label': 'In funds named not recommended', 'value': money(status.get('not', 0))}, {'label': 'Off the recommended list', 'value': money(status.get('unlisted', 0))}])
        o.chart('donut', 'Asset allocation across the book', [k for k, v in alloc.items() if v], [{'name': 'Value', 'data': [round(v) for v in alloc.values() if v]}], unit='money')
        top = sorted(cats.items(), key=lambda kv: -kv[1])[:12]
        o.chart('bar', 'Value by category', [k for k, _ in top], [{'name': 'Value', 'data': [round(v) for _, v in top]}], unit='money', note='horizontal')
        lab = {'most': 'Most recommended', 'rec': 'Recommended', 'not': 'Named not recommended', 'unlisted': 'Not on the list', 'none': 'Category without a list',
               'elss': 'ELSS', 'nolist': 'No list kept (index, gold, arbitrage)', 'unknown': 'Category unreadable'}
        if status:
            st = sum(status.values())
            o.table("Scheme holdings against the firm's list", ['Status', 'Value', 'Share'],
                    [[lab.get(k, k), money(v), f'{v / st * 100:.1f}%'] for k, v in sorted(status.items(), key=lambda kv: -kv[1])])
            o.table('Most-held schemes', ['Scheme', 'Value', 'Clients'], [[n, money(s['value']), len(s['clients'])] for n, s in sorted(schemes.items(), key=lambda kv: -kv[1]['value'])[:15]])
        o.table('Risk profiles', ['Profile', 'Clients'], [[k, v] for k, v in sorted(prof.items(), key=lambda kv: -kv[1])])
        if act:
            o.table('Clients to act on', ['Client', 'Value', 'Why'], [[n, money(v), '; '.join(r[:3])] for n, v, r in sorted(act, key=lambda x: -x[1])[:30]])
        o.say(f'{len(pfs)} client(s) with {money(total)} invested; {alloc["Equity"] / total * 100:.0f}% in equity. {len(act)} need attention'
              + (f'; {money(status.get("not", 0))} sits in funds the policy names as not recommended.' if status.get('not') else '.'))
        o.calc("Scheme lines are judged against the firm's recommended list; allocations by each category's equity/debt/gold split. Only clients within your access are included.")
