"""Individual and family portfolios, from what BOSS holds.

BOSS keeps investments at two levels, and both are used:
  · scheme level — holdings that name a scheme (manual lines, PMS imports,
    uploaded statements), valued at units × the latest AMFI NAV when units
    are on file, else at the statement value;
  · platform level — an AUM import is one snapshot per client and platform,
    split into sleeves (Equity, Debt, Hybrid, Gold…); each sleeve is a
    position of its asset class.
SIP registrations are flows, not extra assets: their value is already inside
the holdings, so they add the monthly SIP and the scheme detail, never to
the total. When a platform has both scheme lines and a snapshot that adds up
to the same amount, the snapshot is dropped as the same money twice.

A family is the head and the clients whose family-head link points to them.
Every position keeps its owner, so the family total is the sum of distinct
positions — nothing is counted twice — and every member can be read alone.
"""
import re

import pandas as pd

from ..util import fmt_num

SLEEVE_CLASS = [
    (r'equity|stock|share|wealthplus|nonarequity|small ?case', 'equity', [1, 0, 0]),
    (r'hybrid|balanced', 'hybrid', [0.6, 0.4, 0]),
    (r'debt|bond|fd|fixed|deposit|income|ncd|g-?sec|gilt', 'debt', [0, 1, 0]),
    (r'gold|physical|silver|sgb', 'gold', [0, 0, 1]),
    (r'cash|ledger|liquid|money', 'cash', [0, 1, 0]),
    (r'mutual ?fund|mf', 'mutual funds (not split)', None),
    (r'pms|aif|structured|private|pe\b|iap|tax|other|insurance|ulip', 'other', None),
]
LIQUID_CATS = {'liquid', 'ultra short', 'money market', 'overnight', 'arbitrage', 'low duration'}
ILLIQUID_WORDS = re.compile(r'pms|aif|structured|private equity|\bpe\b|ulip|ppf|nps|epf', re.I)


def num(v):
    try:
        if v is None or v == '':
            return 0.0
        return float(str(v).replace(',', '').replace('₹', '').strip())
    except (TypeError, ValueError):
        return 0.0


def sleeve_class(name):
    n = str(name or '').lower()
    for rx, cls, mix in SLEEVE_CLASS:
        if re.search(rx, n):
            return cls, mix
    return 'other', None


class Position:
    __slots__ = ('owner', 'owner_name', 'kind', 'name', 'platform', 'category', 'cat_id', 'mix', 'value', 'invested', 'xirr',
                 'units', 'nav', 'nav_date', 'valued_at', 'code', 'house', 'verdict', 'source_id', 'asof', 'cls')

    def __init__(self, **kw):
        for k in self.__slots__:
            setattr(self, k, kw.get(k))

    @property
    def gain(self):
        return (self.value or 0) - (self.invested or 0) if self.invested else None

    def as_dict(self):
        return {k: getattr(self, k) for k in self.__slots__ if k != 'verdict'} | {
            'gain': self.gain, 'policy_status': (self.verdict or {}).get('status')}


class Portfolio:
    def __init__(self, bundle, policy, market=None, refresh=True):
        self.bundle = bundle or {}
        self.policy = policy
        self.market = market
        self.members = self.bundle.get('members') or []
        self.scope = 'family' if self.bundle.get('scope') == 'family' and len(self.members) > 1 else 'client'
        self.positions, self.sips, self.warnings, self.notes = [], [], [], []
        self.nav_date = None
        if market and refresh:
            r = market.refresh_amfi()
            if not r.get('ok'):
                self.warnings.append('AMFI NAVs could not be refreshed (' + str(r.get('error'))[:80] + '); the last NAVs on record or statement values are used.')
        for m in self.members:
            self._member(m)
        if not self.positions and not self.sips:
            self.notes.append('No investments are on record for ' + (self.head_name() if self.scope == 'client' else 'this family') + ' in BOSS.')

    # ---- people ----------------------------------------------------------------
    def head(self):
        return next((m for m in self.members if m.get('isHead')), self.members[0] if self.members else {})

    def head_name(self):
        return self.head().get('name') or 'the client'

    def member(self, mid):
        return next((m for m in self.members if m.get('id') == mid), {})

    # ---- positions -------------------------------------------------------------
    def _member(self, m):
        mid, mname = m.get('id'), m.get('name') or 'Member'
        scheme_rows, snapshots = [], []
        for h in m.get('holdings') or []:
            (scheme_rows if (h.get('schemeName') or '').strip() else snapshots).append(h)
        by_platform = {}
        for h in scheme_rows:
            p = self._scheme_position(m, h)
            if p:
                self.positions.append(p)
                by_platform.setdefault((h.get('platform') or '').lower(), []).append(p)
        for h in snapshots:
            plat = (h.get('platform') or '').lower()
            snap_total = num(h.get('current'))
            lines = by_platform.get(plat)
            if lines and snap_total:
                lt = sum(p.value or 0 for p in lines)
                if lt and abs(lt - snap_total) / snap_total <= 0.05:
                    self.notes.append(f'{mname}: the {h.get("platform")} snapshot ({fmt_num(snap_total, money=True)}) equals its scheme lines, so it was counted once.')
                    continue
                self.warnings.append(f'{mname}: {h.get("platform")} has both scheme lines and a platform snapshot that do not add up to the same amount; both are counted — check for overlap.')
            sleeves = h.get('sleeves') or {}
            used = False
            for sname, sv in sleeves.items():
                val = num((sv or {}).get('current'))
                if not val:
                    continue
                cls, mix = sleeve_class(sname)
                self.positions.append(Position(owner=mid, owner_name=mname, kind='sleeve', name=f'{h.get("platform") or "Platform"} · {sname}',
                                               platform=h.get('platform'), category=cls.capitalize(), cat_id=None, mix=mix, value=val,
                                               invested=num((sv or {}).get('invested')) or None, xirr=num((sv or {}).get('xirr')) or None,
                                               valued_at='statement', asof=h.get('reportAsOn') or h.get('asOf'), source_id=h.get('id'), cls=cls))
                used = True
            if not used and snap_total:
                cls, mix = sleeve_class(h.get('product') or '')
                if cls == 'other' and not h.get('product'):
                    cls, mix = 'mutual funds (not split)', None
                self.positions.append(Position(owner=mid, owner_name=mname, kind='platform', name=f'{h.get("platform") or "Platform"}' + (f' · {h.get("product")}' if h.get('product') else ''),
                                               platform=h.get('platform'), category=cls.capitalize(), mix=mix, value=snap_total,
                                               invested=num(h.get('invested')) or None, xirr=num(h.get('xirr')) or None, valued_at='statement',
                                               asof=h.get('reportAsOn') or h.get('asOf'), source_id=h.get('id'), cls=cls))
        for s in m.get('sips') or []:
            s = dict(s)
            s['owner'], s['owner_name'] = mid, mname
            s['monthly'] = num(s.get('monthlyAmount')) or (num(s.get('amount')) * {'weekly': 52 / 12, 'quarterly': 1 / 3, 'daily': 21}.get(str(s.get('frequency') or '').lower(), 1))
            v = self.policy.verdict(s.get('schemeName')) if s.get('schemeName') else {'cat': None, 'status': 'unknown'}
            s['category'] = v['cat']['label'] if v['cat'] else ''
            s['policy_status'] = v['status']
            from ..profile import parse_dates
            end = parse_dates(pd.Series([s.get('endDate') or ''])).iloc[0]
            s['active'] = not re.search(r'cancel|stop|ceas|clos|expired|inactive', str(s.get('status') or ''), re.I) and not (pd.notna(end) and end < pd.Timestamp.today())
            self.sips.append(s)

    def _scheme_position(self, m, h):
        name = h['schemeName'].strip()
        v = self.policy.verdict(name)
        cat = v['cat']
        value, valued, nav, nav_date, code, house = num(h.get('current')), 'statement', None, None, None, None
        units = num(h.get('units') or h.get('balanceUnits') or h.get('unitBalance'))
        if self.market:
            hit = self.market.match(name, h.get('isin') or '')
            if hit:
                code, house, nav, nav_date = hit['code'], hit['house'], hit['nav'], hit['date']
                if units:
                    value, valued = units * nav, 'AMFI NAV'
                if nav_date and (not self.nav_date or pd.to_datetime(nav_date, format='%d-%b-%Y', errors='coerce') > pd.to_datetime(self.nav_date, format='%d-%b-%Y', errors='coerce')):
                    self.nav_date = nav_date
        if not value and not units:
            return None
        return Position(owner=m.get('id'), owner_name=m.get('name') or 'Member', kind='scheme', name=name, platform=h.get('platform'),
                        category=cat['label'] if cat else 'Unclassified', cat_id=cat['id'] if cat else None, mix=cat['mix'] if cat else None,
                        value=value, invested=num(h.get('invested')) or None, xirr=num(h.get('xirr')) or None, units=units or None, nav=nav,
                        nav_date=nav_date, valued_at=valued, code=code, house=house, verdict=v, source_id=h.get('id'),
                        asof=h.get('reportAsOn') or h.get('asOf'), cls=_cls(cat))

    # ---- figures ----------------------------------------------------------------
    @property
    def total(self):
        return sum(p.value or 0 for p in self.positions)

    @property
    def invested(self):
        return sum(p.invested or 0 for p in self.positions if p.invested)

    def gain(self):
        inv = sum(p.invested for p in self.positions if p.invested)
        cur = sum(p.value for p in self.positions if p.invested)
        return (cur - inv, (cur / inv - 1) * 100 if inv else None)

    def xirr(self):
        """Value-weighted XIRR of the positions that report one (as the platform pages do)."""
        w = [(p.value, p.xirr) for p in self.positions if p.xirr is not None and p.value]
        tot = sum(v for v, _ in w)
        return sum(v * x for v, x in w) / tot if tot else None

    def allocation(self):
        """-> equity/debt/gold/other % of the total (by each position's mix)."""
        t = self.total
        mix = {'Equity': 0.0, 'Debt': 0.0, 'Gold': 0.0, 'Other / unsplit': 0.0}
        for p in self.positions:
            if p.mix:
                mix['Equity'] += p.value * p.mix[0]
                mix['Debt'] += p.value * p.mix[1]
                mix['Gold'] += p.value * p.mix[2]
            else:
                mix['Other / unsplit'] += p.value
        return {k: (v / t * 100 if t else 0.0) for k, v in mix.items()}, mix

    def by(self, attr):
        out = {}
        for p in self.positions:
            k = getattr(p, attr) or '—'
            out[k] = out.get(k, 0) + (p.value or 0)
        return dict(sorted(out.items(), key=lambda kv: -kv[1]))

    def by_member(self):
        out = {}
        for m in self.members:
            ps = [p for p in self.positions if p.owner == m.get('id')]
            out[m.get('id')] = {'name': m.get('name'), 'relation': m.get('relation') or ('Head' if m.get('isHead') else ''),
                                'value': sum(p.value or 0 for p in ps), 'positions': len(ps),
                                'sip_monthly': sum(s['monthly'] for s in self.sips if s['owner'] == m.get('id') and s['active'])}
        return out

    def concentration(self):
        t = self.total
        if not t:
            return {}
        ps = sorted(self.positions, key=lambda p: -(p.value or 0))
        top = ps[0]
        houses = {}
        for p in self.positions:
            if p.house:
                houses[p.house] = houses.get(p.house, 0) + p.value
        h_top = max(houses.items(), key=lambda kv: kv[1]) if houses else None
        hhi = sum(((p.value or 0) / t) ** 2 for p in ps)
        return {'top': top, 'top_share': top.value / t * 100, 'top5_share': sum(p.value for p in ps[:5]) / t * 100,
                'house': h_top[0] if h_top else None, 'house_share': h_top[1] / t * 100 if h_top else None,
                'effective_n': (1 / hhi) if hhi else None, 'count': len(ps)}

    def overlap(self):
        """The same scheme held by more than one member (or twice by one), and
        categories held through several funds — across the whole family."""
        same, cats = {}, {}
        for p in self.positions:
            if p.kind != 'scheme':
                continue
            key = p.code or ' '.join(self.policy.tokens(p.name))
            same.setdefault(key, []).append(p)
            if p.cat_id:
                cats.setdefault(p.category, []).append(p)
        dup = [{'scheme': ps[0].name, 'members': sorted({p.owner_name for p in ps}), 'value': sum(p.value for p in ps), 'lines': len(ps), 'via': 'holdings'}
               for ps in same.values() if len(ps) > 1]
        # The same scheme bought through SIPs by more than one member.
        sip_by = {}
        for s in self.sips:
            if s.get('schemeName') and s['active']:
                sip_by.setdefault(' '.join(self.policy.tokens(s['schemeName'])), []).append(s)
        for ss in sip_by.values():
            owners = sorted({x['owner_name'] for x in ss})
            if len(owners) > 1 and not any(d['scheme'] == ss[0]['schemeName'] for d in dup):
                dup.append({'scheme': ss[0]['schemeName'], 'members': owners, 'value': sum(num(x.get('current')) for x in ss), 'lines': len(ss), 'via': 'SIPs'})
        crowded = [{'category': c, 'funds': sorted({p.name for p in ps}), 'members': sorted({p.owner_name for p in ps}), 'value': sum(p.value for p in ps)}
                   for c, ps in cats.items() if len({p.name for p in ps}) >= 3]
        return dup, crowded

    def liquidity(self):
        t = self.total
        liquid = sum(p.value for p in self.positions if (p.cat_id in LIQUID_CATS) or p.cls == 'cash')
        illiquid = sum(p.value for p in self.positions if ILLIQUID_WORDS.search(p.name or '') or (p.kind != 'scheme' and p.cls == 'other'))
        locked = sum(p.value for p in self.positions if p.cat_id == 'elss')
        return {'liquid': liquid, 'liquid_pct': liquid / t * 100 if t else 0, 'illiquid': illiquid, 'illiquid_pct': illiquid / t * 100 if t else 0,
                'elss': locked}

    def sip_monthly(self):
        return sum(s['monthly'] for s in self.sips if s['active'])

    def scheme_positions(self):
        return [p for p in self.positions if p.kind == 'scheme']

    def profile(self):
        h = self.head()
        return self.policy.profile_of(h.get('riskProfile'), h.get('iseqCategory'))

    def goals(self):
        out = []
        for m in self.members:
            for g in m.get('goals') or []:
                g = dict(g)
                g['owner_name'] = m.get('name')
                from ..profile import parse_dates
                d = parse_dates(pd.Series([g.get('targetDate') or g.get('date') or ''])).iloc[0]
                if pd.isna(d) and g.get('year'):
                    d = pd.Timestamp(year=int(g['year']), month=3, day=31)
                g['years'] = max(0.0, (d - pd.Timestamp.today()).days / 365.25) if pd.notna(d) else None
                g['amount'] = num(g.get('target') or g.get('pv') or g.get('amount'))
                out.append(g)
        return out


def _cls(cat):
    if not cat:
        return 'unknown'
    from .funds import asset_class
    return asset_class(cat)
