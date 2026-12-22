"""The data research answers are built from — nothing else.

  · the firm's Trendlyne export (as Node passes it from Setup → Trendlyne Stock Scores), indexed by ISIN, NSE code and name;
  · the firm's quartile sheet and fund basket (reference.py);
  · quotes Node fetched from the live feed, keyed by what was asked;
  · the client in focus: CRM positions (normalize.py) or the uploaded statement's holdings the page passes.
The D / Q / V / T scores and the composite are the same rule as the page's demat rating (riaTlQuality / riaDematComposite).
"""
import re

from .. import reference

STOP = {'ltd', 'limited', 'the', 'india', 'co', 'company', 'corporation', 'corp', 'inc', 'industries'}
FUND_WORDS = re.compile(r'\b(fund|funds|flexi ?cap|large ?cap|mid ?cap|small ?cap|multi ?cap|elss|index fund|etf|balanced advantage|baf|hybrid|liquid|gilt|bond fund|debt fund|reg(ular)? gr(owth)?|direct gr(owth)?|nav|scheme|mf)\b', re.I)
ISIN = re.compile(r'\bIN[A-Z0-9]{10}\b')
W = {'d': 0.3, 'q': 0.3, 'v': 0.2, 't': 0.2}
DISTRESS = re.compile(r'\b(cirp|insolven\w*|ibc|nclt|suspend\w*|delist\w*|liquidat\w*|default\w*|bankrupt\w*|distress\w*)\b', re.I)


def toks(s):
    return [t for t in re.sub(r'[^a-z0-9& ]+', ' ', str(s or '').lower()).split() if t and t not in STOP]


def ten(v):
    """A score already on 1–10 (Sheet turns Trendlyne's 0–100 columns into 1–10), clamped."""
    if v is None:
        return None
    return max(1.0, min(10.0, round(float(v) * 10) / 10))


def quality(t):
    parts = []
    roe, roa, pio, de = t.get('roe'), t.get('roa'), t.get('piotroski'), t.get('de')
    if roe is not None:
        parts.append(10 if roe >= 25 else 9 if roe >= 20 else 8 if roe >= 15 else 7 if roe >= 12 else 6 if roe >= 10 else 4.5 if roe >= 5 else 3 if roe >= 0 else 1)
    if roa is not None:
        parts.append(10 if roa >= 15 else 8.5 if roa >= 10 else 7 if roa >= 5 else 5.5 if roa >= 2 else 3.5 if roa >= 0 else 1)
    if pio is not None:
        parts.append(max(1.0, min(10.0, pio / 9 * 10)))
    if de is not None:
        parts.append(9 if de <= 0.3 else 7 if de <= 1 else 4.5 if de <= 2 else 2)
    return round(sum(parts) / len(parts) * 10) / 10 if parts else None


def scores(t):
    if not t:
        return {'d': None, 'q': None, 'v': None, 't': None, 'composite': None, 'partial': False}
    s = {'d': ten(t.get('durability')), 'q': quality(t), 'v': ten(t.get('valuation')), 't': ten(t.get('momentum'))}
    ks = [k for k in 'dqvt' if s[k] is not None]
    s['composite'] = round(sum(W[k] * s[k] for k in ks) / sum(W[k] for k in ks), 2) if ks else None
    s['partial'] = bool(ks) and len(ks) < 4
    return s


class Sheet:
    """The Trendlyne export, indexed."""

    def __init__(self, tl):
        tl = tl or {}
        self.meta = tl.get('meta') or None
        self.rows = [dict(r) for r in (tl.get('rows') or []) if isinstance(r, dict)]
        # Trendlyne's scores are 0–100: a column with any value above 10 is on that scale, so 10 there means 1 / 10 — never 10 / 10
        for k in ('durability', 'valuation', 'momentum'):
            if any((r.get(k) or 0) > 10 for r in self.rows):
                for r in self.rows:
                    if r.get(k) is not None:
                        r[k] = r[k] / 10.0
        self.by_isin, self.by_nse = {}, {}
        for r in self.rows:
            if r.get('isin'):
                self.by_isin[str(r['isin']).upper()] = r
            if r.get('nse'):
                self.by_nse[str(r['nse']).upper()] = r
            r['_t'] = set(toks(r.get('name')))
        self.date = (self.meta or {}).get('asOf') or str((self.meta or {}).get('uploadedAt') or '')[:10]

    def source(self):
        return 'As of %s · Source: Trendlyne export (firm upload)' % (self.date or 'the sheet date')

    def find(self, frag):
        f = str(frag or '').strip()
        if not f or not self.rows:
            return None
        m = ISIN.search(f.upper())
        if m and m.group(0) in self.by_isin:
            return self.by_isin[m.group(0)]
        up = re.sub(r'[^A-Z0-9&-]', '', f.upper())
        if up in self.by_nse:
            return self.by_nse[up]
        ft = set(toks(f))
        if not ft:
            return None
        best, best_s = None, 0.0
        for r in self.rows:
            rt = r['_t']
            if not rt:
                continue
            inter = len(ft & rt)
            if not inter:
                continue
            cover = inter / len(ft)                 # every word asked appears in the name
            jac = inter / len(ft | rt)
            if cover < 1 and jac < 0.6:
                continue
            s = cover * 2 + jac
            if s > best_s:
                best, best_s = r, s
        return best

    def peers(self, row, n=None):
        key = row.get('industry') or row.get('sector')
        if not key:
            return []
        field = 'industry' if row.get('industry') else 'sector'
        out = [r for r in self.rows if r is not row and r.get(field) == key]
        return out[:n] if n else out


def median(xs):
    xs = sorted(x for x in xs if x is not None)
    if not xs:
        return None
    m = len(xs) // 2
    return xs[m] if len(xs) % 2 else (xs[m - 1] + xs[m]) / 2


def fund_find(frag):
    """A mutual fund in the firm's quartile sheet, with its record and the best peer of its category."""
    q = reference.quartiles()
    if not q:
        return None
    r = q.find(frag)
    if not r:
        return None
    rec = q.record(r)
    peer = q.best_of(r['sec'], r['name'])
    return {'row': r, 'rec': rec, 'peer': peer, 'source': 'As of %s ranking · Source: %s' % (q.latest, q.source), 'cat': (r.get('cat') or {}).get('label') or ''}


def in_basket(name):
    """The fund basket's cells (risk profile · horizon) that hold this scheme."""
    b = reference.basket()
    if not b:
        return []
    key = set(toks(name))
    out = []
    for p in b['profiles']:
        for c in p['cells']:
            for s, w in c['schemes']:
                st = set(toks(s))
                if st and key and len(st & key) / len(st | key) >= 0.75:
                    out.append('%s · %s (%d%%)' % (p['profile'], c['horizon'], w))
    return out


def looks_like_fund(frag):
    return bool(FUND_WORDS.search(str(frag or '')))
