"""The calculations behind LEXI's agents: deterministic, tested on their own,
and independent of any language model. A model may later put the results in
words; it never produces a figure."""
import re
import statistics
from datetime import date


def num(v):
    try:
        x = float(str(v if v is not None else '').replace(',', '').replace('₹', '').strip() or 0)
        return x if x == x else 0.0
    except ValueError:
        return 0.0


def inr(v):
    v = round(num(v))
    s, neg = str(abs(int(v))), v < 0
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ','.join(parts) + ',' + tail
    return ('-₹' if neg else '₹') + s


def pct(a, b):
    return round((a - b) / b * 100, 1) if b else None


# ------------------------------------------------------------ comparison --
KPIS = [('clients', 'Clients'), ('newClients', 'New clients'), ('aum', 'AUM'), ('sip', 'Monthly SIP'), ('leads', 'Leads'), ('business', 'Business')]


def _in(d, p):
    d = str(d or '')[:10]
    return bool(p) and p['from'] <= d <= p['to']


def compare_groups(rows, period=None, groupBy='branch', prevPeriod=None):
    rows = rows or {}
    period = period or rows.get('period')
    prev = prevPeriod or rows.get('prevPeriod')
    groups = {}

    def g(name):
        k = str(name or '').strip() or 'Not recorded'
        return groups.setdefault(k, {'group': k, 'clients': 0, 'newClients': 0, 'newClientsPrev': 0, 'aum': 0.0, 'sip': 0.0,
                                     'leads': 0, 'leadsPrev': 0, 'business': 0.0, 'businessPrev': 0.0})
    for c in rows.get('clients') or []:
        x = g(c.get('group'))
        x['clients'] += 1
        x['aum'] += num(c.get('aum'))
        x['sip'] += num(c.get('sip'))
        if _in(c.get('created'), period):
            x['newClients'] += 1
        if _in(c.get('created'), prev):
            x['newClientsPrev'] += 1
    for l in rows.get('leads') or []:
        x = g(l.get('group'))
        if _in(l.get('created'), period):
            x['leads'] += 1
        if _in(l.get('created'), prev):
            x['leadsPrev'] += 1
    for b in rows.get('business') or []:
        x = g(b.get('group'))
        if _in(b.get('date'), period):
            x['business'] += num(b.get('amount'))
        if _in(b.get('date'), prev):
            x['businessPrev'] += num(b.get('amount'))
    out = sorted(groups.values(), key=lambda x: (-x['business'], -x['aum'], x['group']))
    for i, x in enumerate(out, 1):
        x['rank'] = i
        x['businessGrowth'] = pct(x['business'], x['businessPrev'])
        x['leadsGrowth'] = pct(x['leads'], x['leadsPrev'])
        x['aum'] = round(x['aum'], 2)
        x['sip'] = round(x['sip'], 2)
    totals = {k: round(sum(x[k] for x in out), 2) for k in ('clients', 'newClients', 'aum', 'sip', 'leads', 'business', 'businessPrev', 'leadsPrev')}
    totals['businessGrowth'] = pct(totals['business'], totals['businessPrev'])
    # Unusual: a group far from the others (more than 1.5 standard deviations), or business halving.
    unusual = []
    vals = [x['business'] for x in out]
    if len(vals) >= 3 and statistics.pstdev(vals) > 0:
        mu, sd = statistics.mean(vals), statistics.pstdev(vals)
        for x in out:
            z = (x['business'] - mu) / sd
            if abs(z) >= 1.5:
                unusual.append({'group': x['group'], 'why': ('far above' if z > 0 else 'far below') + ' the other %ss in business (%s)' % (groupBy, inr(x['business']))})
    for x in out:
        if x['businessPrev'] > 0 and x['business'] <= x['businessPrev'] * 0.5:
            unusual.append({'group': x['group'], 'why': 'business fell %s%% against the period before (%s → %s)' % (round((1 - x['business'] / x['businessPrev']) * 100), inr(x['businessPrev']), inr(x['business']))})
    obs = []
    if out:
        top = out[0]
        obs.append('%s leads on business in %s with %s%s.' % (top['group'], (period or {}).get('label', 'the period'), inr(top['business']),
                                                              '' if top['businessGrowth'] is None else ' (%+.1f%% on the period before)' % top['businessGrowth']))
        by_aum = max(out, key=lambda x: x['aum'])
        obs.append('%s holds the largest book: %s AUM across %d clients.' % (by_aum['group'], inr(by_aum['aum']), by_aum['clients']))
        growing = [x for x in out if (x['businessGrowth'] or 0) > 0]
        falling = [x for x in out if x['businessGrowth'] is not None and x['businessGrowth'] < 0]
        if growing or falling:
            obs.append('%d %s(s) grew business and %d fell against the period before.' % (len(growing), groupBy, len(falling)))
        idle = [x['group'] for x in out if x['business'] == 0 and x['leads'] == 0]
        if idle:
            obs.append('No business and no new leads in the period: %s — worth a conversation.' % ', '.join(idle[:6]))
    charts = [{'title': 'Business in %s by %s' % ((period or {}).get('label', 'the period'), groupBy), 'money': True,
               'items': [{'label': x['group'], 'value': x['business']} for x in out[:12]]},
              {'title': 'AUM by %s' % groupBy, 'money': True, 'items': [{'label': x['group'], 'value': x['aum']} for x in sorted(out, key=lambda x: -x['aum'])[:12]]}]
    return {'groupBy': groupBy, 'period': period, 'prevPeriod': prev, 'rows': out, 'totals': totals, 'unusual': unusual, 'observations': obs, 'charts': charts}


# ------------------------------------------------------------- portfolio --
EQUITY = re.compile(r'equity|flexi|large|mid|small|multi ?cap|elss|tax ?saver|index|nifty|sensex|focused|value|contra|sector|thematic|bluechip|blue chip|opportunit|growth fund|infrastructure|pharma|banking fund|technology|consumption|dividend yield', re.I)
DEBT = re.compile(r'debt|bond|gilt|liquid|overnight|money market|corporate|banking (and|&) psu|short (term|duration)|credit|fixed|fmp|treasury|income fund|ultra short|low duration|dynamic bond|floater|fd\b|deposit', re.I)
HYBRID = re.compile(r'hybrid|balanced|advantage|equity savings|multi ?asset|arbitrage', re.I)
GOLD = re.compile(r'gold|silver|precious', re.I)


def asset_class(name, product=''):
    n = (str(name or '') + ' ' + str(product or '')).strip()
    if GOLD.search(n):
        return 'Gold'
    if HYBRID.search(n):
        return 'Hybrid'
    if DEBT.search(n):
        return 'Debt'
    if EQUITY.search(n):
        return 'Equity'
    if re.search(r'\b(stocks?|shares?|pms|aif)\b', n, re.I):
        return 'Equity'
    return 'Unclassified'


SLEEVE = {'equity': 'Equity', 'debt': 'Debt', 'hybrid': 'Hybrid', 'gold': 'Gold', 'liquid': 'Debt', 'cash': 'Debt', 'commodity': 'Gold'}


def amc_of(name):
    w = str(name or '').split()
    return ' '.join(w[:2]) if w else ''


def norm_scheme(name):
    s = re.sub(r'\b(direct|regular|plan|growth|idcw|dividend|option|reinvestment|payout|fund|-|\(|\))\b', ' ', str(name or '').lower())
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()


def _target(policy, profile):
    t = (policy or {}).get('targets') or (policy or {}).get('target') or {}
    x = t.get(profile) or t.get('Moderate') or {'mix': [55, 31, 14], 'eq': [20, 80]}
    mix = x.get('mix') or [55, 31, 14]
    return {'profile': profile if profile in t else 'Moderate', 'Equity': mix[0], 'Debt': mix[1], 'Gold': mix[2], 'equityRange': x.get('eq') or [0, 100]}


def portfolio_analysis(bundle, policy=None):
    members = (bundle or {}).get('members') or []
    lines = []
    for m in members:
        for h in m.get('holdings') or []:
            cur, inv = num(h.get('current')), num(h.get('invested'))
            sl = h.get('sleeves') if isinstance(h.get('sleeves'), dict) else None
            if not h.get('schemeName') and sl:
                for k, s in sl.items():
                    c = num((s or {}).get('current'))
                    if c > 0:
                        lines.append({'member': m.get('name'), 'scheme': k + ' (platform sleeve)', 'cls': SLEEVE.get(str(k).lower(), 'Unclassified'),
                                      'current': c, 'invested': num((s or {}).get('invested')), 'xirr': None, 'platform': h.get('platform') or ''})
                continue
            if cur <= 0 and inv <= 0:
                continue
            lines.append({'member': m.get('name'), 'scheme': h.get('schemeName') or 'Unnamed holding', 'cls': asset_class(h.get('schemeName'), h.get('product')),
                          'current': cur or inv, 'invested': inv, 'xirr': None if h.get('xirr') in (None, '') else num(h.get('xirr')), 'platform': h.get('platform') or ''})
    value = sum(l['current'] for l in lines)
    invested = sum(l['invested'] for l in lines)
    alloc = {'Equity': 0.0, 'Debt': 0.0, 'Gold': 0.0, 'Unclassified': 0.0}
    for l in lines:
        if l['cls'] == 'Hybrid':
            alloc['Equity'] += l['current'] * 0.5
            alloc['Debt'] += l['current'] * 0.5
        else:
            alloc[l['cls']] = alloc.get(l['cls'], 0) + l['current']
    classified = value - alloc['Unclassified']
    pct_of = {k: (round(v / classified * 100, 1) if classified else 0) for k, v in alloc.items() if k != 'Unclassified'}
    head = next((m for m in members if m.get('isHead')), members[0] if members else {})
    profile = head.get('riskProfile') or head.get('iseqCategory') or ''
    target = _target(policy, profile)
    drift = {k: round(pct_of.get(k, 0) - target[k], 1) for k in ('Equity', 'Debt', 'Gold')}
    xs = [l for l in lines if l['xirr'] is not None and l['current'] > 0]
    xirr = round(sum(l['xirr'] * l['current'] for l in xs) / sum(l['current'] for l in xs), 2) if xs else None
    top = sorted(lines, key=lambda l: -l['current'])[:10]
    amcs = {}
    for l in lines:
        amcs[amc_of(l['scheme'])] = amcs.get(amc_of(l['scheme']), 0) + l['current']
    amc_rows = sorted(({'amc': k, 'value': v, 'share': round(v / value * 100, 1) if value else 0} for k, v in amcs.items() if k), key=lambda x: -x['value'])[:8]
    by_scheme = {}
    for l in lines:
        by_scheme.setdefault(norm_scheme(l['scheme']), []).append(l)
    overlaps = [{'scheme': ls[0]['scheme'], 'holders': sorted({l['member'] for l in ls}), 'times': len(ls), 'value': sum(l['current'] for l in ls)}
                for k, ls in by_scheme.items() if k and len(ls) > 1]
    flags = []
    for l in top:
        share = l['current'] / value * 100 if value else 0
        if share > 25:
            flags.append({'kind': 'concentration', 'detail': '%s is %.0f%% of the portfolio (limit 25%%).' % (l['scheme'], share), 'scheme': l['scheme'], 'share': round(share, 1)})
    for a in amc_rows:
        if a['share'] > 40:
            flags.append({'kind': 'amc', 'detail': '%s schemes are %.0f%% of the portfolio (limit 40%%).' % (a['amc'], a['share']), 'amc': a['amc'], 'share': a['share']})
    if value and alloc['Unclassified'] / value > 0.2:
        flags.append({'kind': 'unclassified', 'detail': '%.0f%% of the value could not be classified by asset class from the scheme names.' % (alloc['Unclassified'] / value * 100)})
    return {'members': [m.get('name') for m in members], 'scope': (bundle or {}).get('scope'), 'hiddenMembers': (bundle or {}).get('hiddenMembers', 0),
            'value': round(value, 2), 'invested': round(invested, 2), 'gain': round(value - invested, 2), 'gainPct': pct(value, invested), 'xirr': xirr,
            'allocation': pct_of, 'unclassifiedValue': round(alloc['Unclassified'], 2), 'target': target, 'drift': drift, 'riskProfile': profile,
            'holdings': [{'member': l['member'], 'scheme': l['scheme'], 'cls': l['cls'], 'invested': round(l['invested'], 2), 'current': round(l['current'], 2),
                          'share': round(l['current'] / value * 100, 1) if value else 0, 'xirr': l['xirr']} for l in sorted(lines, key=lambda l: -l['current'])],
            'amcs': amc_rows, 'overlaps': overlaps, 'flags': flags, 'lines': len(lines)}


# ---------------------------------------------------------------- health --
def financial_health(bundle):
    members = (bundle or {}).get('members') or []
    income = sum(num(m.get('annualIncome')) for m in members)
    plan_income = sum(num(i.get('gross')) for m in members for i in ((m.get('plan') or {}).get('income') or []))
    income = income or plan_income
    monthly_exp = 0.0
    for m in members:
        for e in ((m.get('plan') or {}).get('expenses') or []):
            a = num(e.get('amt'))
            monthly_exp += a / 12 if str(e.get('mode') or '').lower().startswith('annual') or str(e.get('mode') or '').lower().startswith('year') else a
    loans = [l for m in members for l in ((m.get('plan') or {}).get('loans') or [])]
    emi = sum(num(l.get('emi')) for l in loans)
    outstanding = sum(num(l.get('out')) for l in loans)
    bank = sum(num((m.get('plan') or {}).get('bank')) for m in members)
    ins = [p for m in members for p in (m.get('insurance') or []) if str(p.get('status') or 'Active').lower() not in ('lapsed', 'surrendered', 'expired')]
    life = sum(num(p.get('sumAssured')) for p in ins if 'life' in str(p.get('category') or '').lower() or 'term' in str(p.get('type') or '').lower())
    health = sum(num(p.get('sumAssured')) for p in ins if 'health' in (str(p.get('category') or '') + str(p.get('type') or '')).lower())
    sip = sum(num(s.get('monthlyAmount') or s.get('amount')) for m in members for s in (m.get('sips') or []) if str(s.get('status') or 'Active').lower() not in ('ceased', 'cancelled', 'stopped'))
    value = sum(num(h.get('current') or h.get('invested')) for m in members for h in (m.get('holdings') or []))
    goals = [g for m in members for g in (m.get('goals') or [])]
    goal_need = sum(num(g.get('target') or g.get('pv')) for g in goals)
    checks, missing = [], []
    if not income:
        missing.append('annual income')
    if not monthly_exp:
        missing.append('monthly expenses')
    if income and life < income * 10:
        checks.append({'area': 'Life cover', 'status': 'short', 'detail': 'Life cover %s against %s needed (10 × annual income %s).' % (inr(life), inr(income * 10), inr(income)), 'gap': income * 10 - life})
    elif income:
        checks.append({'area': 'Life cover', 'status': 'ok', 'detail': 'Life cover %s is at least 10 × annual income.' % inr(life)})
    checks.append({'area': 'Health cover', 'status': 'ok' if health >= 500000 else 'short',
                   'detail': ('Health cover %s.' % inr(health)) if health else 'No health insurance on record.', 'gap': max(0, 500000 - health)})
    if monthly_exp:
        need = monthly_exp * 6
        checks.append({'area': 'Emergency fund', 'status': 'ok' if bank >= need else 'short',
                       'detail': 'Bank balance %s against 6 months of expenses %s.' % (inr(bank), inr(need)), 'gap': max(0, need - bank)})
    if income and emi:
        ratio = emi * 12 / income * 100
        checks.append({'area': 'Loan burden', 'status': 'ok' if ratio <= 40 else 'high', 'detail': 'EMIs are %.0f%% of income (keep under 40%%).' % ratio})
    if goal_need:
        funded = value / goal_need * 100
        checks.append({'area': 'Goal funding', 'status': 'ok' if funded >= 100 else 'short',
                       'detail': 'Investments %s cover %.0f%% of goals worth %s.' % (inr(value), funded, inr(goal_need)), 'gap': max(0, goal_need - value)})
    score = round(sum(1 for c in checks if c['status'] == 'ok') / len(checks) * 100) if checks else None
    return {'income': income, 'monthlyExpenses': round(monthly_exp, 2), 'emi': emi, 'loansOutstanding': outstanding, 'bank': bank,
            'lifeCover': life, 'healthCover': health, 'monthlySip': sip, 'investments': value, 'goals': [{'name': g.get('name'), 'target': num(g.get('target') or g.get('pv')), 'by': g.get('targetDate') or g.get('year')} for g in goals],
            'goalNeed': goal_need, 'checks': checks, 'missing': missing, 'score': score}


# ------------------------------------------------------- recommendations --
def recommend(analysis, health=None, market=None, policy=None):
    a = analysis or {}
    items = []
    value = num(a.get('value'))
    t = a.get('target') or {}
    eq = (a.get('allocation') or {}).get('Equity', 0)
    lo, hi = (t.get('equityRange') or [0, 100])[:2]
    if value:
        if eq > hi or a.get('drift', {}).get('Equity', 0) > 10:
            amt = value * (eq - t.get('Equity', eq)) / 100
            items.append({'action': 'Rebalance', 'priority': 'High', 'amount': round(amt),
                          'detail': 'Move about %s from equity to debt: equity is %.0f%% against the %s target of %s%% (allowed %s–%s%%).' % (inr(amt), eq, t.get('profile'), t.get('Equity'), lo, hi),
                          'rule': 'Strategic allocation for the %s risk profile' % t.get('profile')})
        elif eq < lo or a.get('drift', {}).get('Equity', 0) < -10:
            amt = value * (t.get('Equity', eq) - eq) / 100
            items.append({'action': 'Rebalance', 'priority': 'Medium', 'amount': round(amt),
                          'detail': 'Add about %s to equity, staggered: equity is %.0f%% against the %s target of %s%%.' % (inr(amt), eq, t.get('profile'), t.get('Equity')),
                          'rule': 'Strategic allocation for the %s risk profile' % t.get('profile')})
    for f in a.get('flags') or []:
        if f['kind'] == 'concentration':
            amt = value * (f['share'] - 20) / 100
            items.append({'action': 'Reduce', 'priority': 'High', 'amount': round(amt), 'detail': 'Trim %s by about %s to bring it to 20%% of the portfolio.' % (f['scheme'], inr(amt)), 'rule': 'Single scheme no more than 25%'})
        if f['kind'] == 'amc':
            items.append({'action': 'Diversify', 'priority': 'Medium', 'detail': 'Spread new money across other fund houses: %s.' % f['detail'], 'rule': 'One AMC no more than 40%'})
        if f['kind'] == 'unclassified':
            items.append({'action': 'Review', 'priority': 'Low', 'detail': f['detail'] + ' Map these schemes before acting on the allocation.', 'rule': 'Data quality'})
    for o in a.get('overlaps') or []:
        items.append({'action': 'Consolidate', 'priority': 'Low', 'detail': '%s is held %d times (%s): consolidate into one folio to simplify tracking.' % (o['scheme'], o['times'], ', '.join(o['holders'])), 'rule': 'Avoid duplicate holdings'})
    for c in (health or {}).get('checks') or []:
        if c['status'] in ('short', 'high') and c['area'] in ('Life cover', 'Health cover', 'Emergency fund'):
            items.append({'action': 'Protect', 'priority': 'High' if c['area'] != 'Emergency fund' else 'Medium', 'detail': c['detail'] + ' Close this gap before adding risk.', 'rule': c['area']})
        if c['area'] == 'Goal funding' and c['status'] == 'short':
            items.append({'action': 'Increase SIP', 'priority': 'Medium', 'detail': c['detail'] + ' Review the goal plan and step up the SIP.', 'rule': 'Goal-based planning'})
    zone = (market or {}).get('zone') or (market or {}).get('marketZone')
    if zone and re.search(r'expens|over|high|red', str(zone), re.I):
        items.append({'action': 'Stagger', 'priority': 'Medium', 'detail': 'The market reads %s: put new equity money in through an STP over 6–12 months rather than at once.' % zone, 'rule': 'Valuation-based deployment'})
    order = {'High': 0, 'Medium': 1, 'Low': 2}
    items.sort(key=lambda x: order.get(x['priority'], 3))
    for i, x in enumerate(items, 1):
        x['n'] = i
        x['status'] = 'Draft — needs advisor approval'
    return {'items': items, 'basis': 'Rules of the firm’s investment policy applied to the figures in BOSS; no model wrote these.'}


# ------------------------------------------------------------ compliance --
DISCLOSURES = ['Mutual fund investments are subject to market risks; read all scheme-related documents carefully.',
               'Past performance is not an indicator of future returns.',
               'These are personal recommendations for this client only and need an authorised advisor’s approval before they are shared.']


def compliance_check(bundle=None, analysis=None, recommendations=None):
    a = analysis or {}
    members = (bundle or {}).get('members') or []
    head = next((m for m in members if m.get('isHead')), members[0] if members else {})
    findings = []
    profile = head.get('riskProfile') or head.get('iseqCategory') or ''
    if not profile:
        findings.append({'rule': 'Risk profile on file', 'severity': 'high', 'detail': 'No risk profile is recorded: personal advice cannot be given until the client is profiled.'})
    when = str(head.get('iseqProfileDate') or '')[:10]
    if when:
        try:
            age = (date.today() - date.fromisoformat(when)).days
            if age > 730:
                findings.append({'rule': 'Risk profile current', 'severity': 'medium', 'detail': 'The risk profile is from %s — more than two years old; re-profile before advising.' % when})
        except ValueError:
            pass
    t = a.get('target') or {}
    eq = (a.get('allocation') or {}).get('Equity')
    if eq is not None and t.get('equityRange') and profile:
        lo, hi = t['equityRange'][:2]
        if eq > hi:
            # Unsuitable today: acceptable advice only if the advice itself brings equity back down.
            fix = next((r for r in (recommendations or {}).get('items') or [] if r.get('action') == 'Rebalance' and 'from equity' in str(r.get('detail', '')).lower()), None)
            findings.append({'rule': 'Suitability', 'severity': 'medium' if fix else 'high',
                             'detail': 'Equity %.0f%% is above the %s limit of %s%%: the current portfolio is not suitable for the profile%s.'
                                       % (eq, profile, hi, (' — recommendation %s brings it back within range' % fix['n']) if fix else ', and no recommendation corrects it')})
        elif eq < lo:
            findings.append({'rule': 'Suitability', 'severity': 'low', 'detail': 'Equity %.0f%% is below the %s range (%s–%s%%).' % (eq, profile, lo, hi)})
    for f in a.get('flags') or []:
        if f['kind'] in ('concentration', 'amc'):
            findings.append({'rule': 'Concentration limit', 'severity': 'medium', 'detail': f['detail']})
    for r in (recommendations or {}).get('items') or []:
        if r['action'] == 'Rebalance' and 'Add' in r['detail'] and t.get('equityRange') and eq is not None and eq + 100 * num(r.get('amount')) / max(num(a.get('value')), 1) > t['equityRange'][1]:
            findings.append({'rule': 'Recommendation suitability', 'severity': 'high', 'detail': 'Recommendation %d would take equity above the profile limit.' % r['n']})
    if (bundle or {}).get('hiddenMembers'):
        findings.append({'rule': 'Complete picture', 'severity': 'medium', 'detail': '%d family member(s) are outside the asking person’s access and are not reviewed.' % bundle['hiddenMembers']})
    status = 'fail' if any(f['severity'] == 'high' for f in findings) else 'review' if findings else 'pass'
    return {'status': status, 'findings': findings, 'disclosures': DISCLOSURES, 'profile': profile or None}


# ------------------------------------------------------------- documents --
def summarize(passages, text=''):
    words = {w for w in re.findall(r'[a-z]{4,}', str(text or '').lower())}
    out = []
    for p in (passages or [])[:6]:
        body = str(p.get('text') or '')
        sents = re.split(r'(?<=[.!?])\s+', body)
        scored = sorted(sents, key=lambda s: -sum(1 for w in words if w in s.lower()))
        pick = [s.strip() for s in scored[:2] if s.strip()]
        if pick:
            out.append({'title': p.get('title') or 'Document', 'points': pick})
    return {'items': out, 'found': len(out)}


# ---------------------------------------------------------------- drafts --
def draft(text, daily=None, who=''):
    t = str(text or '')
    low = t.lower()
    if daily is not None:
        d = daily or {}
        lines = ['Daily report — %s' % (d.get('label') or date.today().strftime('%d %b %Y')), '']
        lines.append('Tasks completed: %d · open: %d · overdue: %d' % (d.get('tasksDone', 0), d.get('tasksOpen', 0), d.get('tasksOverdue', 0)))
        for x in (d.get('tasks') or [])[:8]:
            lines.append('  • %s — %s (%s)' % (x.get('title'), x.get('about') or '', x.get('status')))
        lines.append('Meetings: %d' % len(d.get('meetings') or []))
        for x in (d.get('meetings') or [])[:6]:
            lines.append('  • %s — %s' % (x.get('subject') or 'Meeting', x.get('with') or ''))
        lines.append('New leads: %d · business recorded: %s' % (d.get('leads', 0), inr(d.get('business', 0))))
        lines += ['', 'Regards,', who or '']
        return {'kind': 'daily report', 'subject': lines[0], 'body': '\n'.join(lines).strip()}
    m = re.search(r'\b(?:to|for)\s+([A-Z][\w.]*(?:\s+[A-Z][\w.]*){0,3})', t)
    to = m.group(1) if m else ''
    topic = re.sub(r'^(please\s+)?(write|draft|compose|prepare)\s+(an?\s+)?(email|e-mail|mail|letter|proposal|message)\s*', '', t, flags=re.I).strip() or 'our discussion'
    kind = 'proposal' if 'proposal' in low else 'letter' if 'letter' in low else 'email'
    body = '\n'.join(['Dear %s,' % (to or 'Sir / Madam'), '',
                      'I am writing regarding %s.' % topic.rstrip('.'), '',
                      'Please let me know a convenient time to discuss this, or reply with any questions.', '',
                      'Warm regards,', who or ''])
    return {'kind': kind, 'subject': ('Regarding ' + topic[:70]).rstrip('.'), 'body': body.strip(), 'to': to}
