"""The firm's investment policy, read the way LEXI reads it in the page.

Node hands over public/boss-policy.js as data (the policy text, the fund
categories with their equity/debt/gold split, the recommended list's
category names, the funds named as not recommended, the risk-profile
targets and valuation zones) plus the market valuation zone an
administrator has set. Everything here is a faithful port of LEXI's
readings (lexiTokens, lexiCategoryOf, lexiRecoList, lexiFundVerdict,
lexiProfileOf) so the advisor and the page never disagree about what the
policy says about a fund.
"""
import re

DEFAULT_TARGET = {'Conservative': {'mix': [28, 61, 11], 'eq': [10, 40]},
                  'Moderate': {'mix': [55, 31, 14], 'eq': [20, 80]},
                  'Aggressive': {'mix': [75, 14, 11], 'eq': [40, 100]}}


class Policy:
    def __init__(self, data=None):
        data = data or {}
        self.entries = data.get('policy') or []
        self.cats = data.get('cats') or []
        self.cat_of_line = data.get('catOfLine') or {}
        self.not_recommended = data.get('notRecommended') or []
        self.target = data.get('target') or DEFAULT_TARGET
        self.zones = data.get('zones') or ['Expensive', 'Fair Value Plus', 'Fair Value', 'Attractive', 'Undervalued']
        self.zone = data.get('zone') or None            # {'zone', 'pe', 'peAsOf', 'setOn'}
        self.aliases = [(re.compile(a[0]), a[1]) for a in (data.get('aliases') or [])]
        self.drop = set(data.get('drop') or ['fund', 'plan', 'option', 'growth', 'direct', 'regular', 'the', 'india', 'scheme',
                                              'idcw', 'payout', 'reinvestment', 'of', 'marked', 'a', 'c'])
        self.version = next((e.get('p') for e in self.entries if e.get('id') == 'policy-philosophy'), '') or 'not provided'
        self.list_version = next((e.get('p') for e in self.entries if e.get('id') == 'policy-reco-equity'), '') or ''
        self._reco = None

    @property
    def loaded(self):
        return bool(self.cats)

    def entry(self, pid):
        return next((e for e in self.entries if e.get('id') == pid), None)

    # ---- LEXI's readings ------------------------------------------------------
    def tokens(self, name):
        t = ' ' + re.sub(r'[^a-z0-9]+', ' ', re.sub(r'&', ' and ', re.sub(r'\(.*?\)', ' ', str(name or '').lower()))) + ' '
        for rx, to in self.aliases:
            t = rx.sub(to, t)
        return [w for w in t.split() if w and w not in self.drop]

    def category_of(self, name):
        t = ' ' + ' '.join(self.tokens(name)) + ' '
        for c in self.cats:
            if any(' ' + w + ' ' in t for w in c.get('words', [])):
                return c
        return None

    def cat(self, cid):
        return next((c for c in self.cats if c['id'] == cid), None)

    def reco_list(self):
        if self._reco is not None:
            return self._reco
        out = {}
        for pid in ('policy-reco-equity', 'policy-reco-hybrid', 'policy-reco-debt'):
            e = self.entry(pid)
            if not e:
                continue
            for line in e.get('s', []):
                m = re.match(r'^([^:]+):\s*(.*)$', line)
                if not m:
                    continue
                key = ' '.join(self.tokens(re.sub(r'[()]', ' ', re.sub(r'/.*$', '', m.group(1)))))
                cat = next((v for k, v in self.cat_of_line.items() if ' '.join(self.tokens(k)) == key), None)
                if not cat:
                    continue
                lst = out.setdefault(cat, {'most': [], 'rec': [], 'debtAmc': pid == 'policy-reco-debt'})
                most_m = re.search(r'most recommended ([^;]*)', m.group(2))
                most = most_m.group(1) if most_m else ''
                rec_m = re.search(r'(?:^|;\s*)recommended ([^;]*)', m.group(2))
                rec = rec_m.group(1) if rec_m else ''
                names = lambda s: [re.sub(r'\s*\(.*?\)', '', x.replace('*', '')).strip() for x in s.split(',') if x.strip()]
                lst['most'] += names(most)
                lst['rec'] += names(rec)
        self._reco = out
        return out

    def _name_has(self, hold_tokens, list_name, cat, debt_amc):
        want = self.tokens(list_name)
        if not want:
            return False
        if debt_amc:
            return all(w in hold_tokens for w in want)
        c = self.cat(cat) or {'label': ''}
        cat_words = set(self.tokens(c['label']))
        return all(w in hold_tokens for w in want if w not in cat_words and w != 'cap')

    def verdict(self, name):
        """-> {'cat': category or None, 'status': most|rec|not|unlisted|none|elss|nolist|unknown, 'list'}"""
        cat = self.category_of(name)
        toks = self.tokens(name)
        if not cat:
            return {'cat': None, 'status': 'unknown', 'list': None}
        if any(n['cat'] == cat['id'] and all(w in toks for w in self.tokens(n['amc'])) for n in self.not_recommended):
            return {'cat': cat, 'status': 'not', 'list': self.reco_list().get(cat['id'])}
        lst = self.reco_list().get(cat['id'])
        if not lst:
            st = 'elss' if cat['id'] == 'elss' else 'nolist' if cat['id'] in ('index', 'gold', 'arbitrage') else 'unlisted'
            return {'cat': cat, 'status': st, 'list': None}
        if any(self._name_has(toks, n, cat['id'], lst['debtAmc']) for n in lst['most']):
            return {'cat': cat, 'status': 'most', 'list': lst}
        if any(self._name_has(toks, n, cat['id'], lst['debtAmc']) for n in lst['rec']):
            return {'cat': cat, 'status': 'rec', 'list': lst}
        return {'cat': cat, 'status': 'unlisted' if (lst['most'] or lst['rec']) else 'none', 'list': lst}

    def best_in(self, cat_id):
        lst = self.reco_list().get(cat_id)
        if not lst:
            return []
        names = lst['most'] + lst['rec']
        c = self.cat(cat_id)
        if lst['debtAmc'] and c:
            return [f'{n} {c["label"]} fund' for n in names]
        return names

    @staticmethod
    def profile_of(risk_profile, iseq_category=''):
        p = str(risk_profile or iseq_category or '').lower()
        if re.search(r'aggress|high', p):
            return 'Aggressive'
        if re.search(r'conserv|low|safe', p):
            return 'Conservative'
        if re.search(r'moder|balanc|medium', p):
            return 'Moderate'
        return ''

    def target_for(self, profile):
        return self.target.get(profile)

    def zone_label(self):
        z = self.zone
        if not z or not z.get('zone'):
            return 'not set'
        return z['zone'] + (f" (Nifty 50 PE {z['pe']} on {str(z.get('peAsOf') or z.get('setOn') or '')[:10]})" if z.get('pe') else '')

    def zone_note(self):
        z = (self.zone or {}).get('zone')
        return {'Expensive': 'Market marked Expensive: new money to debt or arbitrage, STP into equity and hybrid; keep equity below the strategic level.',
                'Fair Value Plus': 'Market marked Fair Value Plus: STP into equity and hybrid; hold equity at or below the strategic level.',
                'Fair Value': 'Market marked Fair Value: invest partly in hybrids and pure equity; hold equity at the strategic level.',
                'Attractive': 'Market marked Attractive: invest and switch into pure equity; hold equity above the strategic level.',
                'Undervalued': 'Market marked Undervalued: invest and switch into pure equity aggressively.'}.get(z, '')

    def debt_for_horizon(self, years):
        """The policy's debt choice for a short goal (policy-debt-tenure)."""
        if years < 0.5:
            return 'Liquid fund'
        if years < 1:
            return 'Low duration / ultra short term fund'
        if years < 2:
            return 'Low duration and short term debt funds, and an equity arbitrage fund'
        if years < 3:
            return 'Short term debt, all-season debt and arbitrage funds'
        return None

    def mix_for_tenure(self, years, iseq=None):
        """The policy's fund mix for an equity goal by tenure (policy-goal-tenure-mix)."""
        if years < 3:
            return {'band': 'under 3 years', 'mix': self.debt_for_horizon(years), 'min_iseq': None}
        if years < 6:
            return {'band': '3-6 years', 'mix': '3 aggressive hybrid + 2 equity savings + 1 debt fund', 'min_iseq': 30}
        if years < 10:
            return {'band': '6-10 years', 'mix': '3 aggressive (hybrid) + 2 flexi cap + 1 debt + 1 multi asset fund', 'min_iseq': 45}
        return {'band': '10+ years', 'mix': 'not yet written in the policy document', 'min_iseq': 60}
