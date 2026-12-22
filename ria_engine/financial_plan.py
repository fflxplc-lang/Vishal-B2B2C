"""A family's (or one client's) Investment Analysis & Financial Plan — the firm's 14-section Advisory Financial Plan.

Input (POST /financial-plan):
  client_ids | client_id   the family members (CRM client ids the person may see)
  goals                    [{name, kind: 'education' | 'milestone' | 'retirement', year | years, cost_today, owner?}]
                           (with none given, the members' clientGoals are read)
  children                 [{name, dob}]   (else the members' family rows with a child relation)
  monthly_expenses         household expenses a month, today
  members                  [{client_id, retirement_age?, annual_income?}]  optional overrides
  assumptions              {inflation, edu_inflation, life_expectancy, pre_return, post_return, step_up,
                            retirement_age, emergency_months, fd_rate}
  as_of                    YYYY-MM-DD (tests); default today
  stores                   the records the signed-in person may see (Node passes them)

Output: the plan as JSON — every figure worked here, in Python — plus `sections` (the 14 sections as tables,
key-value rows, lines and notes, which the page draws as a PDF without working anything out itself) and
`answer` (the chat summary, Markdown).

Rules kept everywhere: actions are Hold / Reduce / Switch / Review for holdings and Stop SIP / Increase SIP /
Keep SIP / Add from basket / Consolidate for SIPs and allocation — never the words for placing or redeeming
orders; no PAN, Aadhaar, mobile, e-mail, bank or address in anything returned; every input not found in the
records is marked "Assumed — please confirm" and listed under "Information still needed". A DRAFT for the
advisor, not a licensed recommendation.

Standard library only.
"""
import datetime
import math
import re

from . import analysis as an
from . import classify
from . import normalize
from . import portfolio
from . import reference

STATUS = ('Status: DRAFT for advisor review — prepared with AI assistance from BOSS records, not a licensed recommendation. '
          'Every figure is indicative; confirm the inputs marked "Assumed" before sharing with the client.')
GOVERNANCE = an.GOVERNANCE
ASSUMED = 'Assumed — please confirm'
DEFAULTS = {'inflation': 6.0, 'edu_inflation': 8.0, 'life_expectancy': 100, 'post_return': 8.0, 'step_up': 10.0,
            'retirement_age': 60, 'emergency_months': 6, 'fd_rate': 7.0, 'debt_return': 7.0}
PRE_RETURN = {'Conservative': 8.0, 'Moderately Conservative': 9.0, 'Moderate': 10.0, 'Moderately Aggressive': 11.0, 'Aggressive': 12.0}
LTCG_EXEMPT = 125000.0
LTCG_RATE, STCG_RATE = 12.5, 20.0
CHILD_REL = re.compile(r'\b(son|daughter|child|children|kid|beta|beti)\b', re.I)
SPOUSE_REL = re.compile(r'\b(wife|husband|spouse|patni|pati)\b', re.I)
ACTIVE_SIP = re.compile(r'\b(cancel\w*|stop\w*|ceas\w*|terminat\w*|closed|inactive|paused|expired|rejected|failed)\b', re.I)
# the order words RIA AI must never write, spelled from parts so they do not appear even in this source
BAD_WORDS = re.compile(r'\b(' + '|'.join(['b' + 'uy', 'b' + 'uying', 'b' + 'ought', 's' + 'ell', 's' + 'elling', 's' + 'old']) + r')\b', re.I)


# ---------------------------------------------------------------------------
# Money maths
# ---------------------------------------------------------------------------

def monthly_rate(annual_pct):
    return (1 + annual_pct / 100.0) ** (1 / 12.0) - 1


def fv_lump(pv, annual_pct, years):
    return float(pv or 0) * (1 + annual_pct / 100.0) ** max(0.0, years)


def fv_stepup_sip(monthly, annual_pct, years, step_pct=0.0):
    """Future value of a monthly SIP (end of month) that rises by step_pct every year, after `years` whole years."""
    years = int(round(years))
    if years <= 0 or not monthly:
        return 0.0
    r = annual_pct / 100.0
    i = monthly_rate(annual_pct)
    year_factor = ((1 + i) ** 12 - 1) / i if i else 12.0          # one year of ₹1 a month, at the year's end
    total = 0.0
    for y in range(years):
        total += monthly * (1 + step_pct / 100.0) ** y * year_factor * (1 + r) ** (years - 1 - y)
    return total


def required_sip(target, annual_pct, years, step_pct=0.0):
    """The starting monthly SIP that reaches `target` in `years` (rising step_pct a year)."""
    if target <= 0:
        return 0.0
    unit = fv_stepup_sip(1.0, annual_pct, years, step_pct)
    return target / unit if unit else float('inf')


def growing_annuity_pv(first_year_amount, post_pct, growth_pct, years, due=True):
    """What is needed at the start of retirement to pay an expense that starts at first_year_amount and rises
    growth_pct a year, for `years` years, while the corpus earns post_pct (paid at the start of each year)."""
    if years <= 0:
        return 0.0
    r, g = post_pct / 100.0, growth_pct / 100.0
    if abs(r - g) < 1e-12:
        pv = first_year_amount * years / (1 + r)
    else:
        pv = first_year_amount * (1 - ((1 + g) / (1 + r)) ** years) / (r - g)
    return pv * (1 + r) if due else pv


def xirr(flows, guess=0.1):
    """Annual internal rate of return of dated cash flows [(date, amount)] — Newton-Raphson, bisection if it strays.
    Money put in is negative, the value today positive. None when it cannot be worked out."""
    flows = [(d, float(a)) for d, a in flows if d and a]
    if len(flows) < 2 or all(a >= 0 for _, a in flows) or all(a <= 0 for _, a in flows):
        return None
    d0 = min(d for d, _ in flows)
    ts = [((d - d0).days / 365.0, a) for d, a in flows]

    def npv(r):
        return sum(a / (1 + r) ** t for t, a in ts)

    def dnpv(r):
        return sum(-t * a / (1 + r) ** (t + 1) for t, a in ts)

    r = guess
    for _ in range(60):
        f, df = npv(r), dnpv(r)
        if not df:
            break
        nr = r - f / df
        if nr <= -0.99 or nr > 50 or not math.isfinite(nr):
            break
        if abs(nr - r) < 1e-9:
            return nr
        r = nr
    lo, hi = -0.99, 50.0
    flo, fhi = npv(lo), npv(hi)
    if flo * fhi > 0:
        return None
    for _ in range(300):
        mid = (lo + hi) / 2
        fm = npv(mid)
        if abs(fm) < 1e-7:
            return mid
        if flo * fm < 0:
            hi, fhi = mid, fm
        else:
            lo, flo = mid, fm
    return (lo + hi) / 2


# ---------------------------------------------------------------------------
# Dates and small helpers
# ---------------------------------------------------------------------------

def parse_date(s):
    s = str(s or '').strip()[:10]
    for fmt in ('%Y-%m-%d', '%d-%m-%Y', '%d/%m/%Y', '%Y/%m/%d', '%d.%m.%Y'):
        try:
            return datetime.datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def add_months(d, n):
    y, m = divmod(d.month - 1 + n, 12)
    y += d.year
    m += 1
    for day in (d.day, 30, 29, 28):
        try:
            return datetime.date(y, m, day)
        except ValueError:
            continue
    return datetime.date(y, m, 28)


def instalments_due(start, as_of, day=None):
    """Monthly instalments due from `start` up to `as_of`, both counted."""
    if not start or start > as_of:
        return 0
    n = (as_of.year - start.year) * 12 + (as_of.month - start.month)
    return n + (1 if as_of.day >= (day or start.day) else 0)


def next_due(as_of, day):
    day = int(day or 0)
    if not 1 <= day <= 31:
        return None
    for k in range(0, 3):
        base = add_months(datetime.date(as_of.year, as_of.month, 1), k)
        for dd in (day, 30, 29, 28):
            try:
                d = datetime.date(base.year, base.month, dd)
                break
            except ValueError:
                continue
        if d >= as_of:
            return d
    return None


def age_on(dob, as_of):
    if not dob:
        return None
    return as_of.year - dob.year - ((as_of.month, as_of.day) < (dob.month, dob.day))


def inr(v):
    return an.inr(v)


def rupees(v):
    """₹ in full, Indian grouping (₹1,23,456)."""
    v = int(round(float(v or 0)))
    neg, s = v < 0, str(abs(v))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        head = re.sub(r'(\d)(?=(\d\d)+$)', r'\1,', head)
        s = head + ',' + tail
    return ('−' if neg else '') + '₹' + s


def pct(v, d=1):
    return '—' if v is None else ('%.' + str(d) + 'f%%') % v


def clean(text):
    """Never the words for placing or redeeming orders in anything RIA AI writes."""
    return BAD_WORDS.sub(lambda m: 'Add' if m.group(0).lower().startswith('b') else 'Redeem', str(text))


def _num(v):
    n = normalize.num(v)
    return n if n else 0.0


def _first(rows, *keys):
    for r in rows:
        for k in keys:
            v = r.get(k)
            if v not in (None, ''):
                return v
    return None


# ---------------------------------------------------------------------------
# The family from the records
# ---------------------------------------------------------------------------

def _sips_of(person, stores):
    ids = set(person.get('ids') or [person.get('id')])
    out = []
    for s in stores.get('platformSips') or []:
        if not isinstance(s, dict) or s.get('deletedAt') or s.get('clientId') not in ids:
            continue
        out.append(s)
    return out


def _sip_active(s, as_of):
    if ACTIVE_SIP.search(str(s.get('status') or '')):
        return False
    end = parse_date(s.get('endDate'))
    return not (end and end < as_of)


def _member(person, stores, req_m, as_of, A, assumed, needed):
    rows = person.get('rows') or []
    dob = parse_date(person.get('dob'))
    age = age_on(dob, as_of)
    name = person.get('name') or 'Member'
    risk = portfolio.profile_of(person.get('risk_profile_raw')) or portfolio.profile_of(person.get('risk_profile'))
    risk_assumed = not risk
    if not risk:
        risk = 'Moderate'
        assumed.append('%s: risk profile Moderate' % name)
        needed.append('Risk profile of %s (a completed risk questionnaire)' % name)
    if not dob:
        assumed.append('%s: date of birth (age 40 used)' % name)
        needed.append('Date of birth of %s' % name)
        age = 40
        dob = datetime.date(as_of.year - 40, as_of.month, 1)
    ret_age = int(req_m.get('retirement_age') or A['retirement_age'])
    income = _num(req_m.get('annual_income')) or _num(_first(rows, 'annualIncome', 'income'))
    code = _first(rows, 'clientCode', 'ucc', 'uccCode', 'iin', 'platformClientId', 'cmsCode')
    pos = [an.enrich(p) for p in normalize.positions(person, stores) if (p.get('current') or 0) > 0]
    sips_all = _sips_of(person, stores)
    sips = [s for s in sips_all if _sip_active(s, as_of) and _num(s.get('monthlyAmount') or s.get('amount')) > 0]
    stopped = [s for s in sips_all if not _sip_active(s, as_of)]
    fam = []
    for r in rows:
        if isinstance(r.get('family'), list):
            fam.extend(f for f in r['family'] if isinstance(f, dict))
    return {'id': person.get('id'), 'ids': person.get('ids') or [person.get('id')], 'name': name, 'code': str(code) if code else '',
            'dob': dob, 'age': age, 'risk': risk, 'risk_assumed': risk_assumed, 'retirement_age': ret_age, 'retirement_year': dob.year + ret_age,
            'income': income, 'positions': pos, 'sips': sips, 'stopped_sips': stopped, 'family': fam,
            'occupation': str(_first(rows, 'occupation') or ''), 'insurance': str(_first(rows, 'insuranceStatus') or '')}


def _children(req, members, as_of):
    out = []
    for c in req.get('children') or []:
        d = parse_date(c.get('dob'))
        out.append({'name': str(c.get('name') or 'Child'), 'dob': d, 'age': age_on(d, as_of)})
    if out:
        return out
    seen = set()
    for m in members:
        for f in m['family']:
            if not CHILD_REL.search(str(f.get('relation') or f.get('relationship') or '')):
                continue
            nm = str(f.get('name') or f.get('memberName') or 'Child').strip()
            if nm.lower() in seen:
                continue
            seen.add(nm.lower())
            d = parse_date(f.get('dob'))
            out.append({'name': nm, 'dob': d, 'age': age_on(d, as_of)})
    return out


def _goals(req, members, stores, as_of, A, assumed):
    goals = []
    for g in req.get('goals') or []:
        kind = str(g.get('kind') or ('retirement' if re.search(r'retire', str(g.get('name')), re.I) else 'milestone')).lower()
        year = int(g['year']) if g.get('year') else as_of.year + int(g.get('years') or 0)
        goals.append({'name': str(g.get('name') or kind.title()), 'kind': kind, 'year': year, 'cost_today': _num(g.get('cost_today') or g.get('cost')),
                      'owner': str(g.get('owner') or ''), 'source': 'given'})
    if not goals:
        ids = {i for m in members for i in m['ids']}
        for g in stores.get('clientGoals') or []:
            if not isinstance(g, dict) or g.get('deletedAt') or g.get('clientId') not in ids:
                continue
            d = parse_date(g.get('targetDate'))
            cost = _num(g.get('currentCost') or g.get('target') or g.get('targetAmount'))
            if not d or not cost:
                continue
            nm = str(g.get('name') or 'Goal')
            kind = 'retirement' if re.search(r'retire', nm, re.I) else ('education' if re.search(r'educat|college|school|degree|study|ug\b|pg\b', nm, re.I) else 'milestone')
            goals.append({'name': nm, 'kind': kind, 'year': d.year, 'cost_today': cost, 'owner': '', 'source': 'CRM goal'})
    if not any(g['kind'] == 'retirement' for g in goals):
        goals.append({'name': 'Retirement', 'kind': 'retirement', 'year': None, 'cost_today': 0, 'owner': '', 'source': 'standard'})
    return goals


# ---------------------------------------------------------------------------
# The plan
# ---------------------------------------------------------------------------

def _cls(p):
    c = p.get('asset_class') or 'Unclassified'
    return {'Equity': 'Pure Equity', 'Hybrid': 'Hybrid', 'Debt': 'Debt', 'Liquid/Cash': 'Debt', 'Gold/Commodities': 'Gold'}.get(c, 'Unclassified')


def _equity_taxed(p):
    cat = p.get('category') or {}
    mix = cat.get('mix') if isinstance(cat, dict) else None
    if p.get('asset_class') == 'Equity':
        return True
    if mix and isinstance(mix, (list, tuple)) and len(mix) == 3:
        return mix[0] >= 0.65
    return bool(re.search(r'arbitrage|equity savings|balanced advantage|\bbaf\b', str(p.get('scheme') or ''), re.I))


def _is_stock(p):
    """A direct stock: a demat holding with no fund category behind it."""
    return p.get('src') == 'holding' and not (p.get('category') or {}) and p.get('asset_class') == 'Equity' and not re.search(r'\bfund\b|\betf\b|\bbees\b', str(p.get('scheme') or ''), re.I)


def holdings_text(mfs, stocks):
    """'6 mutual funds and 1 stock'."""
    out = ['%d mutual fund%s' % (mfs, '' if mfs == 1 else 's')] if mfs or not stocks else []
    if stocks:
        out.append('%d stock%s' % (stocks, '' if stocks == 1 else 's'))
    return ' and '.join(out)


def round_to(v, step=100):
    return int(round(float(v or 0) / step)) * step


def _match_sip(p, sips):
    key = normalize._key(p.get('scheme'))
    for s in sips:
        if normalize._key(s.get('schemeName')) == key:
            return s
    return None


def _fund_xirr(p, sip, as_of):
    """The report's XIRR when it gives one; else about X% worked from the SIP instalments (or the one lump) and today's value."""
    rep = p.get('xirr')
    start = parse_date(p.get('start')) or (parse_date(sip.get('startDate') or sip.get('regDate')) if sip else None)
    months = instalments_due(start, as_of) if start else 0
    if rep not in (None, '') and abs(float(rep)) > 0.004:
        return {'value': float(rep), 'label': '%.1f%% (report)' % float(rep), 'basis': 'report', 'months': months}
    inv, cur = float(p.get('invested') or 0), float(p.get('current') or 0)
    if not start or inv <= 0 or cur <= 0:
        return {'value': None, 'label': 'not computable', 'basis': 'no start date or cost', 'months': months}
    flows = []
    amt = _num(sip.get('monthlyAmount') or sip.get('amount')) if sip else 0
    if amt > 0:
        n = max(1, min(months or 1, int(round(inv / amt))))
        each = inv / n
        flows = [(add_months(start, k), -each) for k in range(n)]
    else:
        flows = [(start, -inv)]
    flows.append((as_of, cur))
    r = xirr(flows)
    if r is None:
        return {'value': None, 'label': 'not computable', 'basis': 'cash flows', 'months': months}
    v = r * 100
    if months < 12:
        return {'value': v, 'label': 'too short to judge (%d months)' % months, 'basis': 'approximate', 'months': months}
    return {'value': v, 'label': 'about %.1f%%' % v, 'basis': 'approximate', 'months': months}


def and_list(items):
    items = [str(x) for x in items if x]
    return items[0] if len(items) == 1 else ', '.join(items[:-1]) + ' and ' + items[-1] if items else ''


def _ids(p):
    return set(p.get('ids') or [p.get('id')])


def _same_person(a, b):
    """Two records of one investor (a platform import "VISHAL KUMAR" and a hand-typed "Vishal Kumar" with no PAN or mobile
    in common): a shared id, the same full PAN, or the same clean name with no two different PANs, no two different dates
    of birth and no family link between them. Different PANs, names or an explicit family link make two people."""
    if _ids(a) & _ids(b):
        return True
    pa = {normalize._full_pan(r) for r in a.get('rows') or []} - {None, ''}
    pb = {normalize._full_pan(r) for r in b.get('rows') or []} - {None, ''}
    if pa and pb:
        return bool(pa & pb)
    key = lambda p: re.sub(r'[^a-z0-9]+', ' ', str(p.get('name') or '').lower()).strip()
    if not key(a) or key(a) != key(b):
        return False
    da, db_ = parse_date(a.get('dob')), parse_date(b.get('dob'))
    if da and db_ and da != db_:
        return False
    linked = any(r.get('familyHeadLookup') in _ids(b) for r in a.get('rows') or []) or any(r.get('familyHeadLookup') in _ids(a) for r in b.get('rows') or [])
    return not linked


def _one_per_person(people, stores):
    """The members asked for, one per person: a person filed twice is merged — the record with holdings (then a date of
    birth, then a risk profile) leads, and every record's ids, rows, holdings and SIPs come along."""
    groups = []
    for p in people:
        g = next((g for g in groups if any(_same_person(x, p) for x in g)), None)
        if g is None:
            groups.append([p])
        else:
            g.append(p)
    out = []
    for g in groups:
        if len(g) == 1:
            out.append(g[0])
            continue
        value = {id(p): sum(x.get('current') or 0 for x in normalize.positions(p, stores)) for p in g}
        lead = max(g, key=lambda p: ((value[id(p)] > 0) * 4 + bool(p.get('dob')) * 2 + bool(p.get('risk_profile_raw')), value[id(p)]))
        m = dict(lead)
        m['ids'] = list(dict.fromkeys(i for p in [lead] + [x for x in g if x is not lead] for i in (p.get('ids') or [p.get('id')])))
        m['rows'] = list(lead.get('rows') or []) + [r for x in g if x is not lead for r in x.get('rows') or []]
        for k in ('dob', 'risk_profile', 'risk_profile_raw'):
            if not m.get(k):
                m[k] = next((x.get(k) for x in g if x.get(k)), m.get(k))
        out.append(m)
    return out


def build(req, stores, as_of=None):
    stores = stores or {}
    as_of = as_of or parse_date(req.get('as_of')) or datetime.date.today()
    ids = req.get('client_ids') or ([req['client_id']] if req.get('client_id') else [])
    if not ids:
        raise ValueError('Which clients? Pass client_ids (a family) or client_id.')
    everyone = normalize.people(stores)
    people = []
    for cid in ids:
        p = next((x for x in everyone if cid == x.get('id') or cid in (x.get('ids') or [])), None)
        if not p:
            raise LookupError('That client is not among the records you can see.')
        if p not in people:
            people.append(p)
    people = _one_per_person(people, stores)

    A = dict(DEFAULTS)
    given = req.get('assumptions') or {}
    assumed, needed = [], []
    req_members = {str(m.get('client_id')): m for m in req.get('members') or [] if isinstance(m, dict)}
    members = [_member(p, stores, req_members.get(str(p.get('id')), {}), as_of, A, assumed, needed) for p in people]
    for k in ('inflation', 'edu_inflation', 'life_expectancy', 'post_return', 'step_up', 'retirement_age', 'emergency_months', 'fd_rate'):
        if given.get(k) not in (None, ''):
            A[k] = float(given[k])
    # pre-retirement return from the household's risk profile (the first member's), unless given
    lead_risk = members[0]['risk']
    A['pre_return'] = float(given['pre_return']) if given.get('pre_return') not in (None, '') else PRE_RETURN.get(lead_risk, 10.0)
    exp_m = _num(req.get('monthly_expenses'))
    if not exp_m:
        exp_m = 50000.0
        assumed.append('Monthly household expenses ₹50,000')
    children = _children(req, members, as_of)
    goals = _goals(req, members, stores, as_of, A, assumed)

    # information the plan does not have yet
    for m in members:
        if not m['income']:
            needed.append('Annual income of %s (for term cover and the savings budget)' % m['name'])
            assumed.append('%s: income not on record — insurance cover and SIP budget shown as guidance only' % m['name'])
    needed += ['Tax regime (old / new) of each member', 'EPF / PPF / NPS balances and contributions', 'Loans and EMIs',
               'Existing life and health insurance (cover, insurer, premium)', 'CAS with purchase dates (for holding periods and exact tax)',
               'Bank account each SIP is debited from (clubbing check) — whether each spouse’s SIPs are funded from their own income',
               'Bank savings and fixed deposits']
    if not children:
        needed.append('Children / dependents with dates of birth')

    # ---- household numbers ----
    def mtot(m, f):
        return sum(f(p) for p in m['positions'])
    for m in members:
        m['value'] = mtot(m, lambda p: p['current'])
        m['invested'] = mtot(m, lambda p: p.get('invested') or 0)
        m['gain'] = m['value'] - m['invested'] if m['invested'] else None
        m['sip_total'] = sum(_num(s.get('monthlyAmount') or s.get('amount')) for s in m['sips'])
        m['funds'] = len(m['positions'])
        m['stocks'] = sum(1 for p in m['positions'] if _is_stock(p))
        m['mfs'] = m['funds'] - m['stocks']
    H = {'value': sum(m['value'] for m in members), 'invested': sum(m['invested'] for m in members), 'sip': sum(m['sip_total'] for m in members),
         'funds': sum(m['funds'] for m in members), 'stocks': sum(m['stocks'] for m in members), 'mfs': sum(m['mfs'] for m in members)}
    H['gain'] = H['value'] - H['invested'] if H['invested'] else None
    H['gain_pct'] = H['gain'] / H['invested'] * 100 if H['invested'] else None
    step_up_any = any(_num(s.get('topUpAmount')) > 0 for m in members for s in m['sips'])

    # ---- SIP & cash-flow review ----
    sip_rows, sip_findings = [], []
    next_dates = []
    for m in members:
        for s in m['sips']:
            amt = _num(s.get('monthlyAmount') or s.get('amount'))
            start = parse_date(s.get('startDate') or s.get('regDate'))
            day = int(_num(s.get('sipDate'))) or (start.day if start else 0)
            n = instalments_due(start, as_of, day) if start else 0
            expected = n * amt
            inv = _num(s.get('invested'))
            if not inv:
                hp = next((p for p in m['positions'] if normalize._key(p.get('scheme')) == normalize._key(s.get('schemeName'))), None)
                inv = float(hp.get('invested') or 0) if hp else 0.0
            nd = next_due(as_of, day) if day else None
            if nd:
                next_dates.append(nd)
            sip_rows.append({'member': m['name'], 'fund': s.get('schemeName') or '—', 'monthly': amt, 'start': start.isoformat() if start else '',
                             'invested': inv, 'expected': expected, 'instalments_due': n, 'next_due': nd.isoformat() if nd else '',
                             'step_up': _num(s.get('topUpAmount'))})
            if expected and inv < expected * 0.6 and expected - inv >= 2 * amt:
                missing = int(round((expected - inv) / amt))
                sip_findings.append('Missing / bounced instalments — %s, %s: %d instalments of %s were due since %s (%s expected) but only %s is invested — about %d instalment(s) missing. Review the mandate and the bank debit.'
                                    % (m['name'], s.get('schemeName'), n, rupees(amt), start.strftime('%b %Y'), rupees(expected), rupees(inv), missing))
        held = {normalize._key(s.get('schemeName')) for s in m['sips']}
        for s in m['stopped_sips']:
            k = normalize._key(s.get('schemeName'))
            hp = next((p for p in m['positions'] if normalize._key(p.get('scheme')) == k), None)
            if hp and k not in held:
                sip_findings.append('Stopped SIP — %s, %s: the SIP is no longer running but the holding (%s) remains. Review whether to restart it (Keep SIP) or leave it to grow.'
                                    % (m['name'], s.get('schemeName'), rupees(hp['current'])))
        any_sip = {normalize._key(s.get('schemeName')) for s in m['sips'] + m['stopped_sips']}
        own = sorted({_num(s.get('monthlyAmount') or s.get('amount')) for s in m['sips'] + m['stopped_sips']} - {0.0})
        everyone_amts = sorted({_num(s.get('monthlyAmount') or s.get('amount')) for x in members for s in x['sips'] + x['stopped_sips']} - {0.0})
        for p in m['positions']:
            inv = float(p.get('invested') or 0)
            start = parse_date(p.get('start'))
            if _is_stock(p) or normalize._key(p.get('scheme')) in any_sip or inv <= 0 or not start or inv % 25000 == 0:
                continue                                        # a round lump (₹25,000, ₹1 lakh …) is a lump sum, not SIP money
            months = instalments_due(start, as_of) + 1
            for a in own + [x for x in everyone_amts if x not in own]:
                k = inv / a
                if 2 <= round(k) <= months and abs(k - round(k)) <= 0.02 * round(k):
                    sip_findings.append('Orphan SIP — %s, %s: %s invested (about %d instalments of %s) but no SIP for it is on record, so it seems to have stopped. Review it with the AMC and decide Keep SIP or Consolidate.'
                                        % (m['name'], p['scheme'], rupees(inv), round(k), rupees(a)))
                    break
        amounts = [_num(s.get('monthlyAmount') or s.get('amount')) for s in m['sips']]
        small = [a for a in amounts if a <= 2000]
        if len(small) >= 3 and len(set(small)) <= 2:
            sip_findings.append('Fragmented SIPs — %s runs %d small SIPs of %s each; Consolidate them into fewer, larger SIPs.' % (m['name'], len(small), ' / '.join(rupees(a) for a in sorted(set(small)))))
    if members and any(m['sips'] for m in members) and not step_up_any:
        sip_findings.append('No step-up — none of the SIPs rises each year. A 10% yearly step-up roughly halves the starting SIP each goal needs.')

    # ---- performance ----
    perf_rows, inconsist = [], []
    all_flows = []
    for m in members:
        for p in m['positions']:
            s = _match_sip(p, m['sips'] + m['stopped_sips'])
            x = _fund_xirr(p, s, as_of)
            perf_rows.append({'member': m['name'], 'fund': p['scheme'], 'invested': p.get('invested') or 0, 'current': p['current'], 'xirr': x})
            if p.get('xirr') not in (None, '') and abs(float(p['xirr'])) <= 0.004 and abs((p.get('current') or 0) - (p.get('invested') or 0)) > 1:
                inconsist.append('%s, %s: the report shows XIRR 0.00%% although value and cost differ — worked out again here as %s.' % (m['name'], p['scheme'], x['label']))
            if s and _num(s.get('current')) and abs(_num(s.get('current')) - p['current']) > 0.05 * p['current']:
                inconsist.append('%s, %s: the SIP report says %s but the holdings report says %s — check which is current.' % (m['name'], p['scheme'], rupees(_num(s.get('current'))), rupees(p['current'])))
            start = parse_date(p.get('start'))
            if start and p.get('invested'):
                all_flows += [(start, -float(p['invested']))]
        all_flows += [(as_of, m['value'])] if m['value'] else []
    hx = xirr(all_flows)
    fd = A['fd_rate']
    judged = [r for r in perf_rows if r['xirr']['value'] is not None and r['xirr']['months'] >= 12 and r['xirr']['basis'] in ('approximate', 'report')]
    healthy = sorted([r for r in judged if r['xirr']['value'] >= fd + 2], key=lambda r: -r['xirr']['value'])
    lagging = sorted([r for r in judged if r['xirr']['value'] < fd], key=lambda r: r['xirr']['value'])
    young = [r for r in perf_rows if r['xirr']['months'] < 12]
    reading = []
    if healthy:
        reading.append('Clearly healthy: %s.' % ', '.join('%s (%s)' % (reference.short_fund(r['fund']), r['xirr']['label']) for r in healthy[:5]))
    if lagging:
        reading.append('%d fund%s below about %s, which a bank FD would have matched with far less risk: %s. Holding periods this short are not enough to judge equity — the response is “check against benchmark and peers”, never a knee-jerk exit.'
                       % (len(lagging), ' is' if len(lagging) == 1 else 's are', pct(fd, 0), ', '.join('%s (%s)' % (reference.short_fund(r['fund']), r['xirr']['label']) for r in lagging[:6])))
    if young:
        reading.append('%d holding%s under 12 months old — too young to judge; %s gain mostly reflects new SIP money.' % (len(young), ' is' if len(young) == 1 else 's are', 'its' if len(young) == 1 else 'their'))

    # ---- portfolio analysis ----
    classes = ['Pure Equity', 'Hybrid', 'Debt', 'Gold']
    alloc = {}
    for m in members:
        alloc[m['name']] = {c: sum(p['current'] for p in m['positions'] if _cls(p) == c) for c in classes}
    hh = {c: sum(alloc[m['name']][c] for m in members) for c in classes}
    years_to_ret = max(1, members[0]['retirement_year'] - as_of.year)
    try:
        tcell, basket = portfolio.cell(lead_risk, portfolio.horizon_of(years_to_ret, reference.basket()['horizons']))
    except Exception:
        tcell, basket = {'equity': 60, 'debt': 40, 'schemes': []}, None
    target = {'Pure Equity': max(0, tcell['equity'] - 10), 'Hybrid': 10 if tcell['equity'] >= 10 else 0, 'Debt': tcell['debt'] - (5 if tcell['debt'] >= 20 else 0), 'Gold': 5 if tcell['debt'] >= 20 else 0}
    largest = sorted(((m['name'], p) for m in members for p in m['positions']), key=lambda x: -x[1]['current'])[:6]
    findings = []
    cats = {}
    for m in members:
        for p in m['positions']:
            cid = (p.get('category') or {}).get('id') if isinstance(p.get('category'), dict) else None
            if cid:
                cats.setdefault(cid, []).append((m['name'], p))
    for cid, lst in cats.items():
        if len(lst) >= 2 and cid in ('flexi cap', 'large cap', 'multi cap', 'large & mid cap', 'focused', 'value', 'contra', 'elss', 'index', 'mid cap', 'small cap'):
            v = sum(p['current'] for _, p in lst)
            findings.append('Overlap — %d %s funds (%s) hold %s, %.1f%% of the household, and own largely the same stocks; Consolidate into the strongest one.'
                            % (len(lst), (lst[0][1]['category'] or {}).get('label', cid), ', '.join(reference.short_fund(p['scheme']) for _, p in lst), rupees(v), v / (H['value'] or 1) * 100))
    if H['funds']:
        avg = H['value'] / H['funds']
        if H['funds'] >= 8 or avg < 25000:
            findings.append('Fragmentation — %d holdings averaging %s each; too many small lines to track. Consolidate toward 6–8 funds.' % (H['funds'], rupees(avg)))
    conc_seen = set()
    for m in members:
        top = max(m['positions'], key=lambda p: p['current'], default=None)
        if not top or not m['value']:
            continue
        wh, wm = top['current'] / (H['value'] or 1) * 100, top['current'] / m['value'] * 100
        if wh > 25 or (wm > 25 and len(m['positions']) > 1):
            conc_seen.add(top['scheme'])
            findings.append('Concentration — %s is %.1f%% of the household and %.1f%% of %s’s portfolio; Reduce toward 25%% of the portfolio.' % (reference.short_fund(top['scheme']), wh, wm, m['name']))
    risk_rows = []
    for m in members:
        if m['value']:
            eq = (alloc[m['name']]['Pure Equity'] + alloc[m['name']]['Hybrid'] * 0.5) / m['value'] * 100
            tgt_eq = tcell['equity']
            risk_rows.append({'member': m['name'], 'equity': eq, 'target': tgt_eq, 'risk': m['risk'], 'debt': alloc[m['name']]['Debt'] / m['value'] * 100})
            if abs(eq - tgt_eq) > 10:
                findings.append('Risk mismatch — %s holds about %.0f%% equity (hybrids counted half) against about %d%% for a %s profile over this horizon%s.'
                                % (m['name'], eq, tgt_eq, m['risk'], '' if alloc[m['name']]['Debt'] else ', and no debt'))
    if any(re.search(r'\breg(ular)?\b|\breg gr\b', str(p['scheme']), re.I) for m in members for p in m['positions']):
        findings.append('Cost — Regular plans carry roughly 0.5–1% a year more than Direct plans; that difference is the distributor’s commission, disclosed here. Review whether advice-plus-Regular or a fee-based Direct route suits the family.')
    fof = [p for m in members for p in m['positions'] if re.search(r'fund of funds?|\bfof\b', str(p['scheme']), re.I)]
    if fof and any(re.search(r'multi asset', str(p['scheme']), re.I) for m in members for p in m['positions']):
        findings.append('Product complexity — a Fund of Funds sits beside a Multi-Asset fund doing the same job; Review and Consolidate.')

    # ---- playbook (the SIP call is set from Plan A further down) ----
    q = reference.quartiles()
    playbook = {}
    for m in members:
        rows = []
        tot = m['value'] or 1
        for p in sorted(m['positions'], key=lambda x: -x['current']):
            w = p['current'] / tot * 100
            a = an.holding_action(p, w, {'age': m['age']}, q)
            s = _match_sip(p, m['sips'])
            x = next((r['xirr'] for r in perf_rows if r['member'] == m['name'] and r['fund'] == p['scheme']), None)
            # a Reduce only because the holding is too big (the fund itself is fine): trim the excess, keep the SIP
            conc_only = a['action'] == 'Reduce' and not a.get('target') and str(a['why']).startswith('%s%% of the portfolio' % a['weight_pct'])
            trim = round_to(p['current'] - 0.25 * tot, 1000) if conc_only and p['current'] > 0.25 * tot else 0
            why = a['why'] + (' Return %s.' % x['label'] if x else '')
            if trim:
                why += ' Trim about %s; the proceeds go to the emergency fund and the debt sleeve.' % rupees(trim)
            if _equity_taxed(p) and (parse_date(p.get('start')) and (as_of - parse_date(p['start'])).days < 365) and a['action'] in ('Switch', 'Reduce'):
                why += ' Under 12 months old — wait for long-term status before switching, unless the case is strong.'
            rows.append({'holding': p['scheme'], 'action': a['action'], 'sip': '—', 'why': why, 'target': a.get('target') or '', 'current': p['current'],
                         'keep_sip': bool(s) and (a['action'] in ('Hold', 'Review') or conc_only), 'has_sip': bool(s), 'trim': trim, 'cls': _cls(p), 'conc_only': conc_only})
        playbook[m['name']] = rows
    schemes = (tcell.get('schemes') or [])
    core = next((sname for sname, _ in schemes if re.search(r'index|nifty|flexi|large', sname, re.I)), schemes[0][0] if schemes else 'a core flexi cap / index fund from the basket')
    debt = next((sname for sname, _ in schemes if re.search(r'bond|short|debt|corporate|banking|gilt', sname, re.I)), 'a short-duration / corporate bond fund from the basket')
    additions = [('Core equity', core, 'Add from basket — the long-term core for retirement and goals over 7 years.'),
                 ('Debt sleeve', debt, 'Add from basket — stability, and the glide path for goals inside 3 years.'),
                 ('Emergency fund', 'ICICI Pru Liquid Reg Gr / an overnight fund', 'Add — %d months of household expenses, kept liquid.' % int(A['emergency_months']))]

    # ---- tax ----
    tax_members = []
    for m in members:
        lt_eq_gain, rows = 0.0, []
        for p in m['positions']:
            start = parse_date(p.get('start'))
            months = (as_of.year - start.year) * 12 + as_of.month - start.month if start else None
            gain = (p['current'] - (p.get('invested') or 0)) if p.get('invested') else None
            eq = _equity_taxed(p)
            limit = 12 if eq else 24
            if months is None:
                status = 'Purchase date not known — confirm from CAS'
            elif months >= limit:
                status = 'Long-term (over %d months)' % limit
                if eq and gain and gain > 0:
                    lt_eq_gain += gain
            else:
                status = 'Too young — %d of %d months; avoid redeeming now' % (months, limit)
            rows.append({'fund': p['scheme'], 'type': 'Equity' if eq else 'Non-equity (slab / 12.5% after 24 months, no ₹1.25 L exemption)', 'status': status, 'gain': gain})
        total_gain = sum(r['gain'] for r in rows if r['gain'])
        harvest = min(lt_eq_gain, LTCG_EXEMPT)
        notes = []
        if lt_eq_gain > 0:
            notes.append('Unrealised gain %s, of which %s is long-term equity gain — %s the ₹1.25 lakh exemption. Harvest every lot held over 12 months (redeem and reinvest to reset the cost) up to %s; this shields about %s of future tax.'
                         % (rupees(total_gain), rupees(lt_eq_gain), 'well inside' if lt_eq_gain <= LTCG_EXEMPT else 'above', rupees(harvest), rupees(harvest * LTCG_RATE / 100)))
        else:
            notes.append('Unrealised gain %s; no long-term equity gain to harvest yet — nothing worth harvesting before 31 March.' % rupees(total_gain))
        young_eq = [r['fund'] for r, p in zip(rows, m['positions']) if r['type'] == 'Equity' and r['status'].startswith('Too young')]
        young_ne = [r['fund'] for r in rows if r['type'] != 'Equity' and r['status'].startswith('Too young')]
        if young_eq:
            notes.append('Do not redeem units under 12 months (%s); they would be taxed at %.0f%%.' % (', '.join(reference.short_fund(f) for f in young_eq[:4]), STCG_RATE))
        if young_ne:
            notes.append('Do not redeem %s early: non-equity funds are taxed at slab rate before 24 months.' % ', '.join(reference.short_fund(f) for f in young_ne[:4]))
        notes.append('Stopping a SIP does not trigger tax; only redemptions do.')
        tax_members.append({'member': m['name'], 'rows': rows, 'lt_equity_gain': lt_eq_gain, 'harvest': harvest, 'total_gain': total_gain, 'notes': notes})
    combined_exempt = LTCG_EXEMPT * len(members)
    family_gain = sum(t['total_gain'] for t in tax_members)

    # ---- foundation ----
    emergency = A['emergency_months'] * exp_m
    liquid_now = sum(p['current'] for m in members for p in m['positions'] if p.get('asset_class') == 'Liquid/Cash')
    gap = max(0.0, emergency - liquid_now)
    trims = sum(r['trim'] or (r['current'] if r['action'] == 'Reduce' else 0) for rows in playbook.values() for r in rows)
    from_trims = min(gap, trims)
    monthly_build = (gap - from_trims) / 6.0 if gap > from_trims else 0.0
    cover = []
    for m in members:
        if m['income']:
            amt = max(2500000, round_to(m['income'] * 12, 2500000))
            cover.append('%s: pure term cover of about %s until age %d (about 12× annual income; refine with loans and dependants).' % (m['name'], an.inr(amt), m['retirement_age']))
        elif m['sip_total']:
            cover.append('%s: pure term cover until age %d — income not on record; size it at 10–15× annual income, because the family relies on this member’s %s a month.' % (m['name'], m['retirement_age'], rupees(m['sip_total'])))
        else:
            cover.append('%s: term cover if earning — income not on record; 10–15× annual income.' % m['name'])
    health = ('A ₹10 lakh family floater for %s plus a ₹50 lakh super top-up' % and_list([m['name'] for m in members] + [c['name'] for c in children]) if len(members) + len(children) > 1
              else 'A ₹10 lakh individual health policy for %s plus a ₹50 lakh super top-up' % members[0]['name']) + ', independent of any employer cover. Add personal accident and critical illness cover if the budget allows.'

    # ---- goals ----
    pre, post, infl, edu, step = A['pre_return'], A['post_return'], A['inflation'], A['edu_inflation'], A['step_up']
    seed_total = max(0.0, H['value'] - emergency)
    younger = max(members, key=lambda m: m['dob'])
    ret_year = members[0]['retirement_year']
    life = int(A['life_expectancy'])
    horizon_end = younger['dob'].year + life
    post_years = max(1, horizon_end - ret_year)
    for g in goals:
        if g['kind'] == 'retirement':
            g['year'] = ret_year
            n = max(1, ret_year - as_of.year)
            annual_now = exp_m * 12
            first = annual_now * (1 + infl / 100.0) ** n
            g['monthly_at_start'] = first / 12
            g['annual_at_start'] = first
            g['future'] = growing_annuity_pv(first, post, infl, post_years)
            g['sensitivity'] = [{'post': r, 'corpus': growing_annuity_pv(first, r, infl, post_years)} for r in (post - 1, post, post + 1)]
            g['buffer'] = 0.10 * g['future']
            g['future_total'] = g['future'] + g['buffer']
            g['cost_today'] = annual_now
        else:
            n = max(0, g['year'] - as_of.year)
            rate = edu if g['kind'] == 'education' else infl
            g['future'] = g['cost_today'] * (1 + rate / 100.0) ** n
            g['future_total'] = g['future']
        g['years'] = max(0, g['year'] - as_of.year)
        g['ret_rate'] = pre if g['years'] > 3 else A['debt_return']
    # seed: today's portfolio (after the emergency fund) shared across the goals by what each needs today
    pv_need = [g['future_total'] / (1 + g['ret_rate'] / 100.0) ** g['years'] for g in goals]
    tot_need = sum(pv_need) or 1
    for g, need in zip(goals, pv_need):
        g['seed'] = seed_total * need / tot_need
        g['seed_fv'] = fv_lump(g['seed'], g['ret_rate'], g['years'])
        g['shortfall'] = max(0.0, g['future_total'] - g['seed_fv'])
        g['sip_step'] = required_sip(g['shortfall'], g['ret_rate'], g['years'], step) if g['years'] else 0.0
        g['sip_flat'] = required_sip(g['shortfall'], g['ret_rate'], g['years'], 0.0) if g['years'] else 0.0
        g['glide_from'] = g['year'] - 3 if g['years'] > 3 else as_of.year
    edu_goals = sorted([g for g in goals if g['kind'] != 'retirement'], key=lambda g: g['year'])
    for i, g in enumerate(edu_goals):
        later = [x['name'] for x in edu_goals[i + 1:]] + ['Retirement']
        g['rollover'] = 'When %s is funded (%d), roll its SIP of about %s into %s.' % (g['name'], g['year'], rupees(g['sip_step'] * (1 + step / 100.0) ** max(0, g['years'] - 1)), later[0])
    ret = next(g for g in goals if g['kind'] == 'retirement')
    ret_lower = required_sip(ret['shortfall'], pre - 1, ret['years'], step)
    ret['sip_at_lower'] = ret_lower
    ret['lower_rise_pct'] = (ret_lower / ret['sip_step'] - 1) * 100 if ret['sip_step'] else None
    ret['seed_share'] = ret['seed_fv'] / ret['future_total'] * 100 if ret['future_total'] else None
    ret['household_alone'] = fv_lump(H['value'], pre, ret['years']) / ret['future_total'] * 100 if ret['future_total'] else None
    ret['bucket1'] = 3 * ret['annual_at_start']
    lead = members[0]
    ret['glide_age'], ret['glide_year'] = 50, lead['dob'].year + 50
    ret['equity_now'] = tcell['equity']
    # retiring two years later: more years to save, fewer to fund
    n2, py2 = ret['years'] + 2, max(1, post_years - 2)
    first2 = exp_m * 12 * (1 + infl / 100.0) ** n2
    fut2 = growing_annuity_pv(first2, post, infl, py2) * 1.10
    sip2 = required_sip(max(0.0, fut2 - fv_lump(ret['seed'], pre, n2)), pre, n2, step)
    ret['later'] = {'year': ret['year'] + 2, 'corpus': fut2, 'sip_step': sip2}

    # ---- scenarios ----
    need_step = sum(g['sip_step'] for g in goals)

    def funded(total_sip, step_pct):
        out = []
        for g in goals:
            share = (g['sip_step'] / need_step) if need_step else 1.0 / len(goals)
            fv = fv_stepup_sip(total_sip * share, g['ret_rate'], g['years'], step_pct)
            out.append(min(999.0, (g['seed_fv'] + fv) / g['future_total'] * 100) if g['future_total'] else 100.0)
        return out
    # ---- Plan A: every SIP, scheme by scheme (kept and raised, stopped, or new from the basket) ----
    if all(m['income'] for m in members):
        tot_w = sum(m['income'] for m in members)
        weight = {m['name']: m['income'] / tot_w for m in members}
    elif H['sip'] > 0:
        weight = {m['name']: m['sip_total'] / H['sip'] for m in members}
        if len(members) > 1:
            assumed.append('Plan A SIPs split in proportion to each member’s SIPs today (incomes not all on record)')
    else:
        weight = {m['name']: 1.0 / len(members) for m in members}
        if len(members) > 1:
            assumed.append('Plan A SIPs split equally between members (incomes not on record)')
    debtish = re.compile(r'bond|debt|liquid|money market|short|ultra|gilt|duration|banking|corporate|overnight|arbitrage', re.I)
    hybridish = re.compile(r'hybrid|balanced|multi asset|asset allocation|equity savings', re.I)
    for g in goals:
        try:
            gc, _b = portfolio.cell(lead_risk, portfolio.horizon_of(max(1, g['years']), reference.basket()['horizons']))
            names = [x[0] for x in (gc.get('schemes') or [])]
            g['eq_share'] = (gc.get('equity') or 0) / 100.0
        except Exception:
            names, g['eq_share'] = [], (0.6 if g['years'] > 5 else 0.2)
        growth = [n for n in names if not debtish.search(n)]
        g['growth_fund'] = next((n for n in growth if re.search(r'index|nifty|sensex', n, re.I)), None) or next((n for n in growth if re.search(r'flexi|large', n, re.I)), None) \
            or (growth[0] if growth else core)
        g['debt_fund'] = next((n for n in names if debtish.search(n)), debt)
    plan_a = []
    for m in members:
        T = {g['name']: g['sip_step'] * weight[m['name']] for g in goals}
        E = sum(T[g['name']] * g['eq_share'] for g in goals)
        D = sum(T[g['name']] * (1 - g['eq_share']) for g in goals)
        main = max(goals, key=lambda g: T[g['name']] * g['eq_share'])['name'] if any(T.values()) else 'Household goals'
        pb = {normalize._key(r['holding']): r for r in playbook[m['name']]}
        kept, stop = [], []
        for sp in m['sips']:
            r = pb.get(normalize._key(sp.get('schemeName')))
            amt = _num(sp.get('monthlyAmount') or sp.get('amount'))
            (kept if (r is None or r['keep_sip']) else stop).append((sp, r, amt))
        for pool, need in ((lambda r: r is None or r['cls'] != 'Debt', E), (lambda r: r is not None and r['cls'] == 'Debt', D)):
            grp = [(sp, r, amt) for sp, r, amt in kept if pool(r)]
            base = sum(amt for _, r, amt in grp if not (r and r['conc_only']))
            f = min(2.0, max(1.0, 0.6 * need / base)) if base else 1.0          # raise kept SIPs up to 2×, carrying at most 60% of the need
            for sp, r, amt in grp:
                ff = 1.0 if (r and r['conc_only']) else f                       # a holding being trimmed keeps its SIP flat
                plan_a.append({'owner': m['name'], 'goal': main, 'fund': sp.get('schemeName') or '—', 'now': amt, 'plan_a': float(round_to(amt * ff)),
                               'cls': (r['cls'] if r and r['cls'] != 'Unclassified' else 'Pure Equity'), 'kind': 'kept'})
        kept_eq = sum(r['plan_a'] for r in plan_a if r['owner'] == m['name'] and r['kind'] == 'kept' and r['cls'] != 'Debt')
        kept_debt = sum(r['plan_a'] for r in plan_a if r['owner'] == m['name'] and r['kind'] == 'kept' and r['cls'] == 'Debt')
        rest_e, rest_d = max(0.0, E - kept_eq), max(0.0, D - kept_debt)
        for g in sorted(goals, key=lambda g: -T[g['name']]):
            e_amt = math.ceil(rest_e * (T[g['name']] * g['eq_share'] / E) / 100.0) * 100 if E else 0
            d_amt = math.ceil(rest_d * (T[g['name']] * (1 - g['eq_share']) / D) / 100.0) * 100 if D else 0
            if e_amt >= 100:
                plan_a.append({'owner': m['name'], 'goal': g['name'], 'fund': g['growth_fund'] + ' (new — Add from basket)', 'now': 0.0, 'plan_a': float(e_amt),
                               'cls': 'Hybrid' if hybridish.search(g['growth_fund']) else 'Pure Equity', 'kind': 'new'})
            if d_amt >= 100:
                plan_a.append({'owner': m['name'], 'goal': g['name'], 'fund': g['debt_fund'] + ' (new — Add from basket)', 'now': 0.0, 'plan_a': float(d_amt), 'cls': 'Debt', 'kind': 'new'})
        for sp, r, amt in stop:
            plan_a.append({'owner': m['name'], 'goal': '—', 'fund': sp.get('schemeName') or '—', 'now': amt, 'plan_a': 0.0, 'cls': r['cls'] if r else 'Pure Equity', 'kind': 'stop'})
    plan_a_total = sum(r['plan_a'] for r in plan_a)
    plan_mix = {c: sum(r['plan_a'] for r in plan_a if r['cls'] == c) / (plan_a_total or 1) * 100 for c in ('Pure Equity', 'Hybrid', 'Debt', 'Gold')}
    subtotals = [{'owner': m['name'], 'now': sum(r['now'] for r in plan_a if r['owner'] == m['name']), 'plan_a': sum(r['plan_a'] for r in plan_a if r['owner'] == m['name'])} for m in members]
    # the SIP call in the playbook, from Plan A
    for m in members:
        for row in playbook[m['name']]:
            if not row['has_sip']:
                continue
            pr = next((r for r in plan_a if r['owner'] == m['name'] and r['kind'] in ('kept', 'stop') and normalize._key(r['fund']) == normalize._key(row['holding'])), None)
            if not pr:
                continue
            row['sip_now'], row['sip_plan'] = pr['now'], pr['plan_a']
            row['sip'] = ('Stop SIP (redirect to the target)' if row['action'] == 'Switch' else 'Stop SIP (hold the units)') if not pr['plan_a'] \
                else ('Increase SIP to %s' % rupees(pr['plan_a']) if pr['plan_a'] > pr['now'] else 'Keep SIP %s' % rupees(pr['now']))
    plan_b_total = round_to((H['sip'] + plan_a_total) / 2) if plan_a_total > H['sip'] else H['sip']
    scenarios = [{'name': 'Current flat SIPs', 'monthly': H['sip'], 'step': 0, 'funded': funded(H['sip'], 0)},
                 {'name': 'Current SIPs + %d%% yearly step-up' % step, 'monthly': H['sip'], 'step': step, 'funded': funded(H['sip'], step)},
                 {'name': 'Plan B — in-between budget + step-up', 'monthly': plan_b_total, 'step': step, 'funded': funded(plan_b_total, step)},
                 {'name': 'Plan A — full target + step-up', 'monthly': plan_a_total, 'step': step, 'funded': [100.0 for _ in goals]}]

    # ---- the executive summary: numbered findings with their numbers, and the top five actions ----
    gnames = [g['name'] for g in goals]
    fmt_f = lambda arr: ', '.join('%s about %.0f%%' % (n, min(100.0, v)) for n, v in zip(gnames, arr))
    summary = []
    if H['sip'] > 0:
        summary.append('The present %s a month is about %.0f%% of what the goals need (%s a month with a %d%% yearly step-up). On the current course (flat SIPs): %s. Adding a %d%% annual step-up alone — no extra money on day one — lifts these to %s.'
                       % (rupees(H['sip']), H['sip'] / need_step * 100 if need_step else 100, rupees(need_step), step, fmt_f(scenarios[0]['funded']), step, fmt_f(scenarios[1]['funded'])))
    else:
        summary.append('No SIP is running yet; the goals need about %s a month with a %d%% yearly step-up (today’s portfolio alone funds %s).' % (rupees(need_step), step, fmt_f(scenarios[0]['funded'])))
    overlap = [f for f in findings if f.startswith('Overlap')]
    frag = [f for f in sip_findings if f.startswith('Fragmented SIPs')]
    if overlap or H['funds'] >= 8:
        summary.append('%s: %d holdings averaging %s each%s%s.'
                       % ('Too many funds for the size of the portfolio' if H['funds'] >= 8 or H['value'] / (H['funds'] or 1) < 25000 else 'Overlapping funds', H['funds'], rupees(H['value'] / (H['funds'] or 1)), ('; %d categor%s held more than once' % (len(overlap), 'y' if len(overlap) == 1 else 'ies')) if overlap else '',
                          ('; ' + '; '.join(f.split(' — ', 1)[1].split(';')[0] for f in frag)) if frag else ''))
    mism = [r for r in risk_rows if abs(r['equity'] - r['target']) > 10]
    if mism:
        summary.append(' '.join('%s’s portfolio is %s than a %s profile (about %.0f%% equity against %d%%%s).' % (r['member'], 'more aggressive' if r['equity'] > r['target'] else 'more conservative', r['risk'], r['equity'], r['target'],
                                                                                                         '' if r['debt'] else ', no debt') for r in mism))
    elif risk_rows:
        summary.append('Each member’s equity share is within 10 points of the target for the profile.')
    if lagging:
        summary.append('%d fund%s lagged: %s — below a typical bank FD (about %s) over the holding period. The windows are short, so benchmark each fund before acting.'
                       % (len(lagging), ' has' if len(lagging) == 1 else 's have', ', '.join('%s (%s)' % (reference.short_fund(r['fund']), r['xirr']['label']) for r in lagging[:4]), pct(fd, 0)))
    if len(members) > 1 and younger is not members[0]:
        diff = younger['dob'].year - members[0]['dob'].year
        summary.append('Retirement must be planned for %s’s lifespan: %d year%s younger, so the retirement phase runs to %d — %d years, not %d.'
                       % (younger['name'], diff, '' if diff == 1 else 's', horizon_end, post_years, max(1, post_years - diff)))
    else:
        summary.append('The retirement phase is planned to age %d (%d) — %d years of income after %d.' % (life, horizon_end, post_years, ret_year))
    summary.append('Tax: %s a ₹1.25 lakh yearly equity LTCG exemption (%s across %d PAN%s), and the family’s total unrealised gain is %s. %s'
                   % ('each spouse has' if len(members) == 2 else 'each member has' if len(members) > 2 else '%s has' % members[0]['name'], rupees(combined_exempt), len(members), '' if len(members) == 1 else 's', rupees(family_gain),
                      'Harvesting is possible but small; the bigger gains come from fixing structure and the savings rate.' if family_gain <= combined_exempt else 'Harvest in stages across the PANs and financial years.'))
    if inconsist:
        summary.append('Report errors: %d record inconsistenc%s to fix before sharing — for example: %s' % (len(inconsist), 'y' if len(inconsist) == 1 else 'ies', inconsist[0]))
    nd = min(next_dates) if next_dates else None
    confirm = []
    no_inc = [m['name'] for m in members if not m['income']]
    if no_inc:
        confirm.append('income (%s)' % ', '.join(no_inc))
    confirm.append('insurance')
    no_risk = [m['name'] for m in members if m['risk_assumed']]
    if no_risk:
        confirm.append('risk profile (%s not stated)' % ', '.join(no_risk))
    switches = [(m['name'], r) for m in members for r in playbook[m['name']] if r['action'] == 'Switch']
    reduces = [(m['name'], r) for m in members for r in playbook[m['name']] if r['action'] == 'Reduce']
    stops = [r for r in plan_a if r['kind'] == 'stop']
    moves = []
    if switches:
        moves.append('Switch ' + ', '.join(reference.short_fund(r['holding']) + (' → ' + reference.short_fund(r['target']) if r['target'] else '') for _, r in switches[:3]))
    if reduces:
        moves.append('Reduce ' + ', '.join(reference.short_fund(r['holding']) + (' (trim about %s)' % rupees(r['trim']) if r['trim'] else '') for _, r in reduces[:3]))
    if stops:
        moves.append('Stop SIP in ' + ', '.join(reference.short_fund(r['fund']) for r in stops[:4]) + ' (hold the units)')
    priorities = ['Confirm %s.' % and_list(confirm),
                  'Set up a %s emergency fund (Add to a liquid fund) and put term and health cover in place.' % rupees(emergency),
                  'Step up SIPs (at minimum %d%% a year) and, if affordable, move towards %s now and %s over time.' % (step, rupees(plan_b_total), rupees(plan_a_total)),
                  'Consolidate to a core set of funds and Add %s and %s from the firm’s basket.' % (core, debt),
                  ('; '.join(moves) + '.') if moves else 'Hold the current funds; benchmark each against its peers in 12 months.']
    # ---- timeline ----
    first_glide = min((g['glide_from'] for g in goals if g['kind'] != 'retirement' and g['years'] > 3), default=None)
    missing_names = [f.split(' — ', 1)[1].split(':')[0] for f in sip_findings if f.startswith(('Missing', 'Orphan'))]
    harvesters = [t['member'] for t in tax_members if t['harvest'] > 0]
    timeline = [('Within 2 weeks', 'Confirm %s; pull the CAS for every member (purchase dates, true XIRR).' % and_list([c for c in confirm if c != 'insurance'] + ['the tax regime', 'EPF / PPF / NPS', 'existing insurance'])),
                ('Before the next SIP date' + (' (%s)' % nd.strftime('%d %b %Y') if nd else ''), 'Submit the Plan A SIP changes (new registrations take a few working days) and add a %d%% yearly step-up on every SIP.%s'
                 % (step, (' Check the missing instalments: %s.' % '; '.join(missing_names)) if missing_names else '')),
                ('Within 1 month', 'Term and health cover in place; Add to a liquid fund and build the %s emergency fund.%s' % (rupees(emergency), (' ' + '; '.join(moves) + ' (after advisor and client approval).') if moves else '')),
                ('By FY end (31 Mar %d)' % (as_of.year + (1 if as_of.month > 3 else 0)), ('Harvest long-term equity gains up to ₹1.25 lakh per PAN (%s); ' % ', '.join(harvesters) if harvesters else 'No long-term gain to harvest yet; ')
                 + 'reach at least the Plan B contribution (%s a month).' % rupees(plan_b_total)),
                ('Every April', 'Raise every SIP by %d%%, rebalance to the target mix, harvest LTCG for each PAN, review insurance and goal costs.' % step),
                ('After 12 months', ('Benchmark %s against peers; Switch the units to an index fund if they still lag. ' % ', '.join(reference.short_fund(r['fund']) for r in lagging[:4]) if lagging else '')
                 + 'Re-check the holdings that will have crossed 12 / 24 months for tax; a full plan review.'),
                ('Glide-path trigger year' + ((' (%s)' % ' / '.join(str(y) for y in sorted({y for y in (first_glide, ret.get('glide_year')) if y}))) if (first_glide or ret.get('glide_year')) else ''),
                 ('Begin the glide path: the nearest goal’s money moves into debt / liquid (at least 70%% debt in its final 12 months); retirement equity steps down about 4 points a year from age %d.' if first_glide
                  else 'Begin the retirement glide path: equity steps down about 4 points a year from age %d towards 35–40%% at retirement.') % ret['glide_age'])]

    plan = {'kind': 'financial_plan', 'as_of': as_of.isoformat(), 'status': STATUS, 'governance': GOVERNANCE,
            'family_name': req.get('family_name') or ' & '.join(m['name'] for m in members),
            'members': [{'name': m['name'], 'code': m['code'], 'dob': m['dob'].isoformat(), 'age': m['age'], 'risk': m['risk'], 'risk_assumed': m['risk_assumed'], 'mfs': m['mfs'], 'stocks': m['stocks'],
                         'retirement_age': m['retirement_age'], 'retirement_year': m['retirement_year'], 'value': m['value'], 'invested': m['invested'],
                         'gain': m['gain'], 'sip': m['sip_total'], 'funds': m['funds']} for m in members],
            'children': [{'name': c['name'], 'dob': c['dob'].isoformat() if c['dob'] else '', 'age': c['age']} for c in children],
            'assumptions': dict(A, monthly_expenses=exp_m, younger_member=younger['name'], horizon_end_year=horizon_end, retirement_year=ret_year),
            'assumed': assumed, 'info_needed': list(dict.fromkeys(needed)), 'household': H, 'step_up_any': step_up_any,
            'sips': sip_rows, 'sip_findings': sip_findings, 'performance': perf_rows, 'household_xirr': hx * 100 if hx is not None else None,
            'inconsistencies': inconsist, 'allocation': alloc, 'household_allocation': hh, 'target_allocation': target,
            'largest': [{'member': nm, 'fund': p['scheme'], 'current': p['current'], 'pct': p['current'] / H['value'] * 100 if H['value'] else 0} for nm, p in largest],
            'findings': findings, 'playbook': playbook, 'additions': additions, 'tax': {'members': tax_members, 'combined_exempt': combined_exempt},
            'foundation': {'emergency': emergency, 'liquid_now': liquid_now, 'gap': gap, 'from_trims': from_trims, 'monthly_build': monthly_build},
            'goals': goals, 'scenarios': scenarios, 'plan_a': plan_a, 'plan_a_total': plan_a_total, 'timeline': timeline,
            'summary_findings': summary, 'priorities': priorities, 'need_total': need_step, 'plan_b_total': plan_b_total, 'plan_mix': plan_mix, 'plan_subtotals': subtotals,
            'reading': reading, 'lagging': [r['fund'] for r in lagging], 'risk_rows': risk_rows, 'insurance': {'term': cover, 'health': health}, 'family_gain': family_gain,
            'expenses_low': exp_m < 15000 * (len(members) + len(children))}
    plan['sections'] = _sections(plan, members)
    plan['answer'] = clean(_answer(plan))
    plan['title'] = 'Investment Analysis & Financial Plan — ' + plan['family_name']
    return _json_safe(plan)


# ---------------------------------------------------------------------------
# Writing it out
# ---------------------------------------------------------------------------

def _json_safe(o):
    if isinstance(o, dict):
        return {k: _json_safe(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_json_safe(v) for v in o]
    if isinstance(o, datetime.date):
        return o.isoformat()
    if isinstance(o, float):
        return round(o, 2) if math.isfinite(o) else None
    if isinstance(o, str):
        return clean(o)
    return o


def _goal_rows(goals):
    return [[g['name'], str(g['year']), str(g['years']), rupees(g['cost_today']) + (' a year' if g['kind'] == 'retirement' else ''),
             rupees(g['future_total']), rupees(g['seed_fv']), rupees(g['shortfall']), rupees(g['sip_step']), rupees(g['sip_flat'])] for g in goals]


def priority_title(P):
    nd = sorted(r['next_due'] for r in P['sips'] if r.get('next_due'))
    return 'Priority actions before the next SIP date' + (' (%s)' % nd[0] if nd else '')


def _sections(P, members):
    A, H = P['assumptions'], P['household']
    S = []
    names = [m['name'] for m in members]

    def sec(n, title, *items, sub=''):
        S.append({'n': n, 'title': title, 'sub': sub, 'items': [i for i in items if i]})

    def table(cols, rows, title=''):
        return {'type': 'table', 'title': title, 'cols': cols, 'rows': rows} if rows else None

    def lines(title, ls, tone=''):
        return {'type': 'lines', 'title': title, 'lines': ls, 'tone': tone} if ls else None

    def kv(title, rows):
        return {'type': 'kv', 'title': title, 'rows': rows}

    def note(t):
        return {'type': 'note', 'text': t}

    goals = P['goals']
    sec(0, 'Investment Analysis & Financial Plan — ' + P['family_name'],
        kv('', [['Members', ', '.join('%s%s' % (m['name'], ' (' + m['code'] + ')' if m['code'] else '') for m in P['members'])], ['Prepared', P['as_of']]]),
        note(P['status']))
    # 1
    stand = ['Combined investments are %s (invested %s, gain %s%s) across %s.' % (rupees(H['value']), rupees(H['invested']), rupees(H['gain'] or 0),
                                                                                 (' or %s' % pct(H['gain_pct'])) if H['gain_pct'] is not None else '', holdings_text(H['mfs'], H['stocks'])),
             'The family invests %s a month through %d SIP%s: %s. %s' % (rupees(H['sip']), len(P['sips']), '' if len(P['sips']) == 1 else 's',
                                                                       ', '.join('%s %s' % (m['name'], rupees(m['sip'])) for m in P['members']),
                                                                       'At least one has an annual step-up.' if P['step_up_any'] else 'None has a step-up.')]
    gaps = []
    if not P['household_allocation'].get('Debt'):
        gaps.append('no explicit debt allocation')
    if P['foundation']['liquid_now'] <= 0:
        gaps.append('no visible emergency fund')
    gaps.append('no insurance information on record')
    stand.append('There is ' + (gaps[0] if len(gaps) == 1 else ', '.join(gaps[:-1]) + ' and ' + gaps[-1]) + '.')
    need_rows = [[g['name'] + ' (%d)' % g['year'], rupees(g['future_total']), rupees(g['sip_step']), rupees(g['sip_flat'])] for g in goals]
    need_rows.append(['Total', '', rupees(sum(g['sip_step'] for g in goals)), rupees(sum(g['sip_flat'] for g in goals))])
    sec(1, 'Executive Summary', lines('Where the family stands', stand),
        table(['Goal', 'Future cost / corpus', 'Required starting SIP (10% step-up)', 'Flat SIP'], need_rows, 'What the goals need'),
        note('%s%% return before retirement, SIPs rising 10%% every year, existing portfolio counted as seed (after the emergency fund). If SIPs stay flat, the same goals need roughly double the starting amount.' % ('%g' % A['pre_return'])),
        lines('Main findings', ['%d. %s' % (k + 1, f) for k, f in enumerate(P['summary_findings'])]),
        lines(priority_title(P), ['%d. %s' % (k + 1, t) for k, t in enumerate(P['priorities'])]))
    # 2
    risk_cell = lambda m: m['risk'] + (' (not stated — assumed, please confirm)' if m.get('risk_assumed') else '')
    seed_lines = ['Emergency fund carved out first: %s of today’s portfolio is kept for it.' % rupees(min(H['value'], P['foundation']['emergency']))]
    if any(g['seed'] > 0 for g in goals):
        seed_lines += ['%s: seed %s, growing to about %s by %d.' % (g['name'], rupees(g['seed']), rupees(g['seed_fv']), g['year']) for g in goals]
        seed_lines.append('The rest of today’s portfolio is shared across the goals by what each needs today; nearer goals are counted at the debt return.')
    else:
        seed_lines.append('Today’s portfolio (%s) is below the emergency fund, so no seed is left for the goals — every goal is funded from new SIPs.' % rupees(H['value']))
    exp_lines = ['%s a month is taken as the full household expense. If it excludes rent / EMI, school fees, insurance or medical costs, every retirement figure rises in proportion.' % rupees(A['monthly_expenses'])]
    if P.get('expenses_low'):
        exp_lines.append('It looks low for %d people — confirm it before sharing the plan.' % (len(P['members']) + len(P['children'])))
    sec(2, 'Family Profile & Planning Assumptions',
        table(['Member', 'Date of birth', 'Age', 'Retires (age / year)', 'Monthly SIP', 'Risk profile'],
              [[m['name'], m['dob'], str(m['age']), '%d / %d' % (m['retirement_age'], m['retirement_year']), rupees(m['sip']), risk_cell(m)] for m in P['members']]),
        table(['Child / dependent', 'Date of birth', 'Age'], [[c['name'], c['dob'] or 'not given', str(c['age']) if c['age'] is not None else '—'] for c in P['children']]),
        kv('Assumptions', [['Monthly household expenses', rupees(A['monthly_expenses'])], ['General inflation', pct(A['inflation'])], ['Education inflation', pct(A['edu_inflation'])],
                           ['Life expectancy', 'age %d — retirement planned to %s’s age %d (year %d)' % (A['life_expectancy'], A['younger_member'], A['life_expectancy'], A['horizon_end_year'])],
                           ['Return before retirement', pct(A['pre_return']) + ' (risk-profile based)'], ['Return after retirement', pct(A['post_return'])],
                           ['SIP step-up', pct(A['step_up']) + ' a year']]),
        lines('Seed split', seed_lines), lines('Expenses', exp_lines, 'warn'),
        lines(ASSUMED, P['assumed'], 'warn'), lines('Information still needed', P['info_needed'], 'warn'))
    # 3
    cols = ['Item'] + names + ['Household total']
    snap = [['Current value'] + [rupees(m['value']) for m in P['members']] + [rupees(H['value'])],
            ['Invested'] + [rupees(m['invested']) for m in P['members']] + [rupees(H['invested'])],
            ['Gain'] + ['%s (%s)' % (rupees(m['gain'] or 0), pct(m['gain'] / m['invested'] * 100 if m['invested'] else None)) for m in P['members']] + ['%s (%s)' % (rupees(H['gain'] or 0), pct(H['gain_pct']))],
            ['Monthly SIP'] + [rupees(m['sip']) for m in P['members']] + [rupees(H['sip'])],
            ['Holdings'] + ['%d MF%s%s' % (m['mfs'], '' if m['mfs'] == 1 else 's', (' + %d stock%s' % (m['stocks'], '' if m['stocks'] == 1 else 's')) if m['stocks'] else '') for m in P['members']]
            + ['%d MF%s%s' % (H['mfs'], '' if H['mfs'] == 1 else 's', (' + %d stock%s' % (H['stocks'], '' if H['stocks'] == 1 else 's')) if H['stocks'] else '')]]
    sec(3, 'Household Snapshot', table(cols, snap))
    # 4
    sip_tables = [table(['Fund', 'Monthly SIP', 'Start', 'Instalments due', 'Expected', 'Invested to date', 'Next due'],
                        [[r['fund'], rupees(r['monthly']), r['start'] or '—', str(r['instalments_due']), rupees(r['expected']), rupees(r['invested']), r['next_due'] or '—'] for r in P['sips'] if r['member'] == nm],
                        'SIPs — %s' % nm) for nm in names]
    sec(4, 'SIP & Cash-Flow Review', *(sip_tables if any(sip_tables) else [note('No SIPs on record.')]),
        lines('Observations', P['sip_findings'] or ['No missing instalments, stopped or orphan SIPs, missing step-ups or fragmentation found.']))
    # 5
    sec(5, 'Performance Review (approximate XIRR)',
        note('Where a report shows XIRR as 0.00 or none, it is worked out here from the SIP instalments and today’s value — indicative only; run a proper XIRR from the CAS.'),
        table(['Member', 'Fund', 'Invested', 'Current', 'Absolute gain', 'Return (XIRR)'],
              [[r['member'], r['fund'], rupees(r['invested']), rupees(r['current']), pct((r['current'] - r['invested']) / r['invested'] * 100) if r['invested'] else '—', r['xirr']['label']] for r in P['performance']]),
        lines('Reading the numbers', ['Household return: %s. A typical bank FD earns about %s.' % (('about %.1f%%' % P['household_xirr']) if P['household_xirr'] is not None else 'not computable', pct(A['fd_rate']))]
              + P['reading'] + ['Returns under 12 months are too short to judge — check any fund against its benchmark and peers before acting; never a knee-jerk exit.']),
        lines('Report issues to fix before sharing', P['inconsistencies'], 'warn'))
    # 6
    acols = ['Asset class'] + names + ['Household now', 'Proposed target']
    hv = H['value'] or 1
    arows = []
    for c in ['Pure Equity', 'Hybrid', 'Debt', 'Gold']:
        arows.append([c] + [pct(P['allocation'][n][c] / (next(m['value'] for m in P['members'] if m['name'] == n) or 1) * 100, 0) for n in names]
                     + [pct(P['household_allocation'][c] / hv * 100, 0), pct(P['target_allocation'][c], 0)])
    big = [[l['fund'], l['member'], rupees(l['current']), pct(l['pct'])] for l in P['largest']]
    rest_n = H['funds'] - len(P['largest'])
    if rest_n > 0:
        rest_v = H['value'] - sum(l['current'] for l in P['largest'])
        big.append(['Other %d holding%s' % (rest_n, '' if rest_n == 1 else 's'), '', rupees(rest_v), pct(rest_v / hv * 100)])
    sec(6, 'Portfolio Analysis', table(acols, arows, 'Household allocation against the %s target' % P['members'][0]['risk']),
        note('Hybrid funds hold debt and gold inside them, so the effective debt share is higher than the Debt row shows — about half of a hybrid fund is counted as equity when judging risk.'),
        table(['Largest household positions', 'Member', 'Value', '% of household'], big),
        lines('Findings', ['%d. %s' % (k + 1, f) for k, f in enumerate(P['findings'])] or ['No overlap, fragmentation, concentration or risk mismatch found.']))
    # 7
    pb = [table(['Holding', 'Action', 'SIP', 'Rationale'], [[r['holding'], r['action'], r['sip'], r['why'] + ((' Target: ' + r['target'] + '.') if r['target'] else '')] for r in rows], 'Playbook — ' + nm)
          for nm, rows in P['playbook'].items()]
    sec(7, 'Advisory Action Playbook',
        note('These calls use only the data supplied. Before finalising, check each fund’s 3- and 5-year rolling returns against its benchmark and category, its expense ratio and its AUM.'),
        *pb, table(['Sleeve', 'From the firm’s basket', 'Instruction'], [list(a) for a in P['additions']], 'Basket additions'),
        note('Actions are Hold / Reduce / Switch / Review for holdings, and Stop SIP / Increase SIP / Keep SIP / Add from basket / Consolidate for SIPs. Fund choice within each category follows the firm’s research. ' + GOVERNANCE))
    # 8
    T = P['tax']
    tx = []
    for t in T['members']:
        tx.append(lines('%s — long-term equity gain %s; book up to %s tax-free this year' % (t['member'], rupees(t['lt_equity_gain']), rupees(t['harvest'])), t.get('notes') or []))
        tx.append(table(['Fund', 'Tax type', 'Holding period', 'Unrealized gain'], [[r['fund'], r['type'], r['status'], rupees(r['gain']) if r['gain'] is not None else '—'] for r in t['rows']], 'Lots — ' + t['member']))
    fam_line = 'Each %s a separate ₹1.25 lakh exemption, giving the family %s a year. Total family unrealised gain is %s%s.' % (
        'spouse has' if len(P['members']) == 2 else 'member has', rupees(T['combined_exempt']), rupees(P['family_gain']),
        ', so nothing needs to be paid this year if the lots are long-term' if P['family_gain'] <= T['combined_exempt'] else ' — harvest across the PANs and over more than one year')
    sec(8, 'Tax Planning (each member’s own PAN)',
        lines('This financial year’s rules (not tax advice — confirm with the family’s CA)', [
            'Equity and equity-oriented funds: gains within 12 months are taxed at %.0f%%; gains after 12 months at %.1f%% on the amount above ₹1.25 lakh a year per PAN, plus cess, with no indexation.' % (STCG_RATE, LTCG_RATE),
            'Funds with 35–65%% equity, and most gold, multi-asset and Fund-of-Funds schemes outside the equity definition: slab rate if held under 24 months, %.1f%% from 24 months, with no ₹1.25 lakh exemption — avoid early redemptions. Confirm each fund’s category in its scheme documents.' % LTCG_RATE]),
        kv('Combined family capacity', [['Exemption per PAN', rupees(LTCG_EXEMPT)], ['Members with their own PAN', str(len(P['members']))],
                                        ['Combined tax-free LTCG this year', '%s across %d members' % (rupees(T['combined_exempt']), len(P['members']))],
                                        ['Bookable now (capped per PAN)', rupees(sum(t['harvest'] for t in T['members']))]]),
        note(fam_line),
        *tx,
        lines('Clubbing, dividends and the CAS', [
            'Clubbing: a spouse’s SIPs should be paid from that spouse’s own income and bank account, or the income is taxed in the hands of the one who funded it.',
            'Dividends are taxed at slab rate. The ₹1.25 lakh exemption does not carry forward — repeat the harvest every financial year, or it is lost.',
            'Holding periods here come from the records; portfolio reports are not tax statements — confirm against the CAS and contract notes before booking any gain.']))
    # 9
    F = P['foundation']
    sec(9, 'Financial Foundation',
        kv('Emergency fund', [['Target (%d × monthly expenses)' % A['emergency_months'], rupees(F['emergency'])], ['In liquid / overnight funds now', rupees(F['liquid_now'])],
                              ['Gap', rupees(F['gap'])], ['From restructuring (trims and Reduce calls)', rupees(F['from_trims'])], ['From monthly savings, over 6 months', rupees(F['monthly_build']) + ' a month']]),
        lines('Life insurance (indicative — refine with income and loans)', P['insurance']['term']),
        lines('Health insurance (indicative)', [P['insurance']['health']]),
        lines('Estate basics', ['A nominee on every folio and demat account.', 'A simple will for each spouse.', 'A named guardian for minor children.',
                                'Consider joint holding as “Either or Survivor” where it suits the family.']))
    # 10
    eg = [g for g in goals if g['kind'] != 'retirement']
    goal_lines = [('%s: the seed of %s grows to about %s by %d; the shortfall of %s' % (g['name'], rupees(g['seed']), rupees(g['seed_fv']), g['year'], rupees(g['shortfall']))
                   if g['seed'] > 0 else '%s: no seed is left after the emergency fund, so the full %s' % (g['name'], rupees(g['shortfall'])))
                  + ' needs about %s a month rising 10%% a year for %d years (flat: %s).' % (rupees(g['sip_step']), g['years'], rupees(g['sip_flat'])) for g in eg]
    glide = ['%s: from %d move its money gradually into debt and liquid funds, with at least 70%% in debt in the final 12 months, so a market fall does not hit the payout.' % (g['name'], g['glide_from']) for g in eg]
    fallback = ['If cash flow is tight, fund %s first, then scale %s (for example a domestic course) and add its SIP as income grows — Plan B in Section 12.' % (eg[0]['name'], ' and '.join(g['name'] for g in eg[1:]))] if len(eg) > 1 else (
        ['If cash flow is tight, fund %s first and let retirement catch up as income grows — Plan B in Section 12.' % eg[0]['name']] if eg else [])
    sec(10, 'Child / Milestone Goals Plan',
        table(['Goal', 'Target year', 'Years left', 'Cost today', 'Future cost (%s inflation)' % pct(A['edu_inflation'], 0), 'Seed grows to', 'Shortfall', 'SIP (10% step-up)', 'Flat SIP'], _goal_rows(eg))
        if eg else note('No child or milestone goal is on record — add them (name, year, cost today) to plan them.'),
        lines('Funding', goal_lines), lines('Rollover', [g['rollover'] for g in eg]), lines('Glide path', glide), lines('If cash flow is tight', fallback))
    # 11
    R = next(g for g in goals if g['kind'] == 'retirement')
    lead = P['members'][0]
    glide_txt = ('Hold about %d%% equity until about age %d (%d), then reduce about 4 points a year towards 35–40%% at retirement.' % (R['equity_now'], R['glide_age'], R['glide_year'])
                 if lead['age'] < R['glide_age'] else 'Reduce equity about 4 points a year from now towards 35–40% at retirement.')
    sec(11, 'Retirement Plan',
        kv('Corpus needed in %d' % R['year'], [['Monthly expense at retirement', '%s (today %s at %s inflation for %d years)' % (rupees(R['monthly_at_start']), rupees(A['monthly_expenses']), pct(A['inflation'], 0), R['years'])],
                                              ['Annual expense at retirement', rupees(R['annual_at_start'])],
                                              ['Years of income needed', '%d (to %s’s age %d, %d), withdrawals rising with inflation' % (A['horizon_end_year'] - R['year'], A['younger_member'], A['life_expectancy'], A['horizon_end_year'])],
                                              ['Corpus needed (base %s after retirement)' % pct(A['post_return']), rupees(R['future'])], ['Medical / longevity buffer (10%)', rupees(R['buffer'])],
                                              ['Plan towards', rupees(R['future_total'])]]),
        table(['Return after retirement', 'Corpus needed'], [[pct(s['post']) + (' (base)' if abs(s['post'] - A['post_return']) < 1e-9 else ''), rupees(s['corpus'])] for s in R['sensitivity']], 'Sensitivity'),
        kv('Funding: step-up vs flat SIP', [['Retirement seed grows to', '%s by %d (%s of the need)' % (rupees(R['seed_fv']), R['year'], pct(R['seed_share'], 0)) if R['seed'] > 0 else 'no seed left after the emergency fund'],
                                            ['Whole household portfolio, left alone', 'about %s of the need' % pct(R['household_alone'], 0)],
                                            ['Monthly SIP with 10% step-up', rupees(R['sip_step'])], ['Flat monthly SIP (no step-up)', '%s — about %.1f× the step-up start' % (rupees(R['sip_flat']), R['sip_flat'] / R['sip_step'] if R['sip_step'] else 0)]]),
        lines('Glide path and 3-bucket SWP', [glide_txt,
                                             'At retirement use three buckets: three years of expenses (about %s) in liquid and short-duration funds; years 4–10 in hybrid and debt; year 10 onward in equity, refilling the first bucket through a systematic withdrawal plan.' % rupees(R['bucket1']),
                                             'Check EPF, PPF and NPS once the balances are known; they can carry part of the debt allocation tax-efficiently and lower the SIP needed.',
                                             'If retirement moves to %d (two years later), the corpus becomes about %s and the step-up SIP about %s.' % (R['later']['year'], rupees(R['later']['corpus']), rupees(R['later']['sip_step']))]))
    # 12
    gnames = [g['name'] for g in goals]
    subs = {s['owner']: s for s in P['plan_subtotals']}
    prow = []
    for m in P['members']:
        mine = [r for r in P['plan_a'] if r['owner'] == m['name']]
        prow += [['%s, %s' % (r['owner'], r['goal']) if r['goal'] != '—' else r['owner'], r['fund'], rupees(r['now']), rupees(r['plan_a']) if r['plan_a'] else 'Stop SIP'] for r in mine]
        if mine:
            prow.append(['', '%s subtotal' % m['name'], rupees(subs[m['name']]['now']), rupees(subs[m['name']]['plan_a'])])
    prow.append(['', 'Household total', rupees(H['sip']), rupees(P['plan_a_total'])])
    mx = P['plan_mix']
    sec(12, 'Funding Scenarios & Recommended SIPs',
        table(['Scenario', 'Starting monthly SIP'] + ['%s funded' % n for n in gnames], [['%d. %s' % (k + 1, s['name']), rupees(s['monthly'])] + [pct(min(100.0, f), 0) for f in s['funded']] for k, s in enumerate(P['scenarios'])],
              'Share of each goal funded'),
        note('Scenario 2 costs nothing today and is the minimum to set up. Plan B (%s a month) funds about %s of each goal when shared evenly; if income is limited, fund %s fully first and raise SIPs as income grows. Plan A (%s a month) funds everything.'
             % (rupees(P['plan_b_total']), pct(min(P['scenarios'][2]['funded'] or [0]), 0), (min((g for g in goals if g['kind'] != 'retirement'), key=lambda g: g['year'], default=None) or {'name': 'retirement'})['name'], rupees(P['plan_a_total']))),
        table(['Owner / goal', 'Fund or category', 'Now', 'Plan A'], prow, 'Plan A — recommended SIPs (₹ a month, starting; raise 10% every year)'),
        note('Plan A’s contributions are about %.0f%% equity, %.0f%% hybrid, %.0f%% debt and %.0f%% gold, which together with the existing holdings moves the household towards the target in Section 6.'
             % (mx['Pure Equity'], mx['Hybrid'], mx['Debt'], mx['Gold'])))
    sens = R.get('lower_rise_pct')
    # 13
    sec(13, 'Action Plan', table(['When', 'Action'], [list(t) for t in P['timeline']]))
    # 14
    sec(14, 'Risks & Disclosures', lines('', [
        'All figures rest on assumed returns (%s before and %s after retirement), %s general inflation and %s education inflation. Actual returns will vary and are not guaranteed. A 1-point drop in the pre-retirement return raises the required retirement SIP by about %s.'
        % (pct(A['pre_return'], 0), pct(A['post_return'], 0), pct(A['inflation'], 0), pct(A['edu_inflation'], 0), pct(sens, 0) if sens is not None else '—'),
        'XIRR figures marked “about” are worked from the records’ dates and amounts and are indicative only.',
        'Fund-level calls are based on the data supplied; benchmark, expense ratio, AUM and portfolio-overlap data were not available.',
        'Tax information reflects the rules published for this financial year; confirm with a tax adviser.',
        'Mutual fund investments are subject to market risks; read all scheme-related documents carefully.',
        'The advisor remains responsible for suitability, risk profiling, disclosure of distributor commissions on Regular plans, and SEBI compliance.',
        P['status'], GOVERNANCE]))
    return S


def _answer(P):
    """The chat answer: the PDF's sections 1 to 14, in the PDF's order — the summary in full, then one line for each later section."""
    H, goals, A, T, F = P['household'], P['goals'], P['assumptions'], P['tax'], P['foundation']
    title = {s['n']: s['title'] for s in P['sections']}
    head = lambda n: '**%d · %s**' % (n, title[n])
    L = ['**📘 Financial Plan — %s** (DRAFT for advisor review)' % P['family_name'], '', head(1),
         '**Where the family stands:** value %s against %s invested — gain %s%s across %s; active SIPs %s a month (%s)%s.' % (
             rupees(H['value']), rupees(H['invested']), rupees(H['gain'] or 0), (' (%s)' % pct(H['gain_pct'])) if H['gain_pct'] is not None else '', holdings_text(H['mfs'], H['stocks']),
             rupees(H['sip']), ', '.join('%s %s' % (m['name'], rupees(m['sip'])) for m in P['members']), '' if P['step_up_any'] else ', none with a yearly step-up'), '',
         '| Goal | Year | Future cost / corpus | Starting SIP (10% step-up) | Flat SIP |', '|---|---|---|---|---|']
    L += ['| %s | %s | %s | %s | %s |' % (g['name'], g['year'], rupees(g['future_total']), rupees(g['sip_step']), rupees(g['sip_flat'])) for g in goals]
    L += ['| **Total** | | | **%s** | %s |' % (rupees(sum(g['sip_step'] for g in goals)), rupees(sum(g['sip_flat'] for g in goals))),
          '', '_Existing portfolio counted as seed; if SIPs stay flat, the same goals need roughly double the starting amount._']
    L += ['', '**Main findings:**'] + ['%d. %s' % (k + 1, f) for k, f in enumerate(P['summary_findings'])]
    L += ['', '**%s:**' % priority_title(P)] + ['%d. %s' % (k + 1, t) for k, t in enumerate(P['priorities'])]
    L += ['', head(2), 'Members: %s; dependents: %s. Inflation %s (education %s), returns %s before and %s after retirement, planned to %s’s age %d.' % (
        ', '.join('%s (%d, %s)' % (m['name'], m['age'], m['risk']) for m in P['members']),
        ', '.join(c['name'] for c in P['children']) or 'none on record', pct(A['inflation']), pct(A['edu_inflation']), pct(A['pre_return']), pct(A['post_return']),
        A['younger_member'], A['life_expectancy'])]
    if P['assumed']:
        L += ['**%s:** %s' % (ASSUMED, '; '.join(P['assumed'][:6]))]
    L += ['**Information still needed:** ' + '; '.join(P['info_needed'][:8]), '']
    hv = H['value'] or 1
    acts = {}
    for rows in P['playbook'].values():
        for r in rows:
            acts[r['action']] = acts.get(r['action'], 0) + 1
    eg = [g for g in goals if g['kind'] != 'retirement']
    R = next(g for g in goals if g['kind'] == 'retirement')
    L += ['%s — value %s, %s, SIPs %s a month.' % (head(3), rupees(H['value']), holdings_text(H['mfs'], H['stocks']), rupees(H['sip'])),
          '%s — %d SIP%s%s' % (head(4), len(P['sips']), '' if len(P['sips']) == 1 else 's', ':' if P['sip_findings'] else '; no missing instalments, stopped or orphan SIPs.')]
    L += ['  - ' + f for f in P['sip_findings']]
    L += [
          '%s — household return %s (bank FD about %s).' % (head(5), ('about %.1f%%' % P['household_xirr']) if P['household_xirr'] is not None else 'not computable', pct(A['fd_rate'])),
          '%s — equity %s now against a %s target%s' % (head(6), pct(P['household_allocation'].get('Pure Equity', 0) / hv * 100, 0), pct(P['target_allocation'].get('Pure Equity', 0), 0),
                                                       ('; ' + P['findings'][0]) if P['findings'] else '.'),
          '%s — %s; %d basket addition%s.' % (head(7), ' · '.join('%s %d' % (k, acts.get(k, 0)) for k in ('Hold', 'Reduce', 'Switch', 'Review')), len(P['additions']), '' if len(P['additions']) == 1 else 's'),
          '%s — up to %s of long-term gain tax-free this year across %d PANs; bookable now %s.' % (head(8), rupees(T['combined_exempt']), len(P['members']), rupees(sum(t['harvest'] for t in T['members']))),
          '%s — emergency fund %s (%d × expenses), gap %s.' % (head(9), rupees(F['emergency']), A['emergency_months'], rupees(F['gap'])),
          '%s — %s' % (head(10), '; '.join('%s %d: %s a month with a 10%% step-up' % (g['name'], g['year'], rupees(g['sip_step'])) for g in eg) if eg else 'no child or milestone goal on record.'),
          '%s — corpus %s by %d; %s a month with a 10%% step-up, or %s flat.' % (head(11), rupees(R['future_total']), R['year'], rupees(R['sip_step']), rupees(R['sip_flat'])),
          '%s — **Plan A:** %s a month in all with a 10%% yearly step-up funds every goal (now %s; Plan B %s). Contributions about %.0f%% equity, %.0f%% hybrid, %.0f%% debt, %.0f%% gold.'
          % (head(12), rupees(P['plan_a_total']), rupees(H['sip']), rupees(P['plan_b_total']), P['plan_mix']['Pure Equity'], P['plan_mix']['Hybrid'], P['plan_mix']['Debt'], P['plan_mix']['Gold']),
          '%s — first: %s.' % (head(13), ('%s — %s' % P['timeline'][0]).rstrip('.') if P['timeline'] else 'nothing scheduled'),
          '%s — returns are assumptions, not promises; review every April.' % head(14),
          '', 'The full 14-section plan is in the PDF below, in this same order.', '', '_' + P['status'] + '_', '_' + GOVERNANCE + '_']
    return '\n'.join(L)
