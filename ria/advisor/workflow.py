"""The advisory record: from RIA's draft to what the client agreed and what
then happened.

Statuses are the firm's own, as its asset-allocation workflow uses them:
  Draft → Pending Internal Approval → Internally Approved (or Modified, or
  Rejected) → Sent to Client → Client Accepted / Client Declined → Executed.
Who may approve is decided by Node with the same rule as an allocation (an
administrator, or someone with "Approve Allocations"), and nobody approves
their own draft unless they are an administrator. Every step is a row in the
log with who, when, what changed and why. RIA never places a transaction:
"Executed" records that it was done, through the firm's normal process.

Outcomes: once a reviewed recommendation is old enough, each scheme's return
since the advice is set against its benchmark (and, for a switch, against the
fund it was to be switched into). That is how RIA's rules are judged — and
they change only when an administrator saves a new, versioned set of rule
thresholds after reading the evaluation; an outcome never retrains anything
by itself.
"""
import json
import os
import sqlite3
import threading
import time

import pandas as pd

from ..storage import new_id, now
from .advice import DEFAULT_RULES

STATUSES = ['Draft', 'Pending Internal Approval', 'Internally Approved', 'Modified', 'Rejected', 'Sent to Client',
            'Client Accepted', 'Client Declined', 'Executed']
TRANSITIONS = {
    'submit': (['Draft', 'Rejected'], 'Pending Internal Approval'),
    'approve': (['Pending Internal Approval'], 'Internally Approved'),
    'modify': (['Pending Internal Approval'], 'Modified'),
    'reject': (['Pending Internal Approval'], 'Rejected'),
    'send': (['Internally Approved', 'Modified'], 'Sent to Client'),
    'client_accept': (['Sent to Client'], 'Client Accepted'),
    'client_decline': (['Sent to Client'], 'Client Declined'),
    'executed': (['Client Accepted'], 'Executed'),
    'comment': (None, None),
}
APPROVER_ONLY = {'approve', 'modify', 'reject'}
CONSENT_MODES = ['In person (signed)', 'E-mail', 'Recorded phone call', 'Client link / e-sign', 'WhatsApp (recorded)']
PERMISSION_MODES = {
    'distributor': ('AMFI-registered mutual fund distributor (ARN)',
                    'Recommendations are product suitability under the distributor code of conduct (incidental to distribution), not fee-based investment advice.'),
    'adviser': ('SEBI-registered investment adviser (RIA)',
                'Personalised advice under the SEBI (Investment Advisers) Regulations: an advisory agreement, risk profiling and suitability must be on record.'),
    'both': ('Investment adviser and distributor (segregated)',
             'Advice and distribution are kept separate as the SEBI IA Regulations require; say in which capacity this recommendation is given.'),
}
DEFAULT_SETTINGS = {'permission_mode': 'distributor', 'risk_profile_months': '24', 'require_consent': '1'}

SCHEMA = """
CREATE TABLE IF NOT EXISTS advice (id TEXT PRIMARY KEY, client_id TEXT, client_name TEXT, scope TEXT, member_ids TEXT, created TEXT,
  created_by TEXT, created_by_name TEXT, status TEXT, payload TEXT, updated TEXT, review_date TEXT, rules_version INTEGER);
CREATE TABLE IF NOT EXISTS advice_log (id INTEGER PRIMARY KEY AUTOINCREMENT, advice_id TEXT, at TEXT, by TEXT, by_name TEXT, action TEXT,
  from_status TEXT, to_status TEXT, note TEXT, changes TEXT);
CREATE TABLE IF NOT EXISTS rules (version INTEGER PRIMARY KEY, created TEXT, by TEXT, rules TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS alerts (id TEXT PRIMARY KEY, client_id TEXT, client_name TEXT, at TEXT, kind TEXT, severity TEXT, text TEXT,
  advice_id TEXT, resolved INTEGER DEFAULT 0, day TEXT);
CREATE TABLE IF NOT EXISTS outcomes (advice_id TEXT, rec_id TEXT, evaluated TEXT, action TEXT, product TEXT, code TEXT, days INTEGER,
  fund_ret REAL, bench TEXT, bench_ret REAL, alt TEXT, alt_ret REAL, verdict TEXT, note TEXT, PRIMARY KEY (advice_id, rec_id));
CREATE TABLE IF NOT EXISTS snapshots (client_id TEXT, day TEXT, scope TEXT, value REAL, invested REAL, equity_pct REAL, debt_pct REAL, gold_pct REAL,
  score REAL, members TEXT, PRIMARY KEY (client_id, day, scope));
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT, by TEXT, updated TEXT);
CREATE INDEX IF NOT EXISTS advice_client ON advice(client_id);
CREATE INDEX IF NOT EXISTS alerts_client ON alerts(client_id);
"""


class Workflow:
    def __init__(self, root):
        self.db = sqlite3.connect(os.path.join(root, 'advice.db'), check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        with self.lock:
            self.db.executescript(SCHEMA)
            if not self.db.execute('SELECT 1 FROM rules').fetchone():
                self.db.execute('INSERT INTO rules (version, created, by, rules, note) VALUES (1,?,?,?,?)',
                                (now(), 'default', json.dumps(DEFAULT_RULES), 'Starting thresholds'))
            self.db.commit()

    # ---- compliance settings ------------------------------------------------------------
    def settings(self):
        with self.lock:
            got = {r['key']: r['value'] for r in self.db.execute('SELECT key, value FROM settings')}
        out = dict(DEFAULT_SETTINGS, **got)
        mode = PERMISSION_MODES.get(out['permission_mode'], PERMISSION_MODES['distributor'])
        out['permission_label'], out['permission_note'] = mode
        out['modes'] = {k: v[0] for k, v in PERMISSION_MODES.items()}
        out['consent_modes'] = CONSENT_MODES
        return out

    def save_settings(self, values, by):
        allowed = {'permission_mode': lambda v: v in PERMISSION_MODES, 'risk_profile_months': lambda v: str(v).isdigit() and 1 <= int(v) <= 120,
                   'require_consent': lambda v: str(v) in ('0', '1')}
        with self.lock:
            for k, v in (values or {}).items():
                if k in allowed and allowed[k](v):
                    self.db.execute('INSERT OR REPLACE INTO settings (key, value, by, updated) VALUES (?,?,?,?)', (k, str(v), by, now()))
            self.db.commit()
        return self.settings()

    def compliance(self, d):
        """The checks a recommendation must pass before it goes to the client."""
        st = self.settings()
        p = d['payload']
        summ = p.get('summary') or {}
        checks = []
        prof = summ.get('profile')
        checks.append({'check': 'Risk profile on record', 'ok': bool(prof), 'detail': prof or 'No risk profile / ISEQ category on the client.'})
        when = summ.get('profile_date')
        if prof:
            months = int(st['risk_profile_months'])
            age = None
            if when:
                try:
                    age = (pd.Timestamp.today() - pd.Timestamp(when)).days / 30.44
                except Exception:
                    age = None
            checks.append({'check': f'Risk profile within {months} months', 'ok': age is not None and age <= months,
                           'detail': f'profiled {str(when)[:10]}' if when else 'the profiling date is not recorded'})
        bad = [r for r in p.get('recs', []) + p.get('moves', []) if r.get('decision') != 'rejected' and r['action'] in ('BUY', 'ADD')
               and (r.get('suitability') or {}).get('ok') is False]
        checks.append({'check': 'Suitability of every buy / add', 'ok': not bad,
                       'detail': 'all suit the profile' if not bad else 'unsuitable: ' + ', '.join(r['product'] for r in bad)})
        appr = [l for l in d.get('log', []) if l['to_status'] in ('Internally Approved', 'Modified')]
        other = [l for l in appr if l['by'] != d.get('created_by')]
        checks.append({'check': 'Internal approval by someone other than the preparer', 'ok': bool(appr),
                       'detail': (f'approved by {other[-1]["by_name"]}' if other else f'approved by the preparer, {appr[-1]["by_name"]}, as an administrator') if appr else 'not approved yet'})
        checks.append({'check': 'Assumptions, risks and limits disclosed', 'ok': bool(p.get('warnings')) and bool(p.get('calculations')),
                       'detail': 'in the report' if p.get('warnings') else 'missing'})
        checks.append({'check': 'Capacity', 'ok': True, 'detail': st['permission_label'] + ' — ' + st['permission_note']})
        return checks

    # ---- snapshots ------------------------------------------------------------------------
    def snapshot(self, client_id, scope, value, invested, alloc, score, members):
        day = time.strftime('%Y-%m-%d')
        with self.lock:
            self.db.execute('INSERT OR REPLACE INTO snapshots (client_id, day, scope, value, invested, equity_pct, debt_pct, gold_pct, score, members) VALUES (?,?,?,?,?,?,?,?,?,?)',
                            (client_id, day, scope, value, invested, alloc.get('Equity'), alloc.get('Debt'), alloc.get('Gold'), score, json.dumps(members)))
            self.db.commit()

    def snapshots(self, client_id, scope):
        with self.lock:
            return [dict(r, members=json.loads(r['members'] or '{}')) for r in
                    self.db.execute('SELECT * FROM snapshots WHERE client_id=? AND scope=? ORDER BY day', (client_id, scope))]

    def snapshot_clients(self):
        with self.lock:
            return sorted({r['client_id'] for r in self.db.execute('SELECT DISTINCT client_id FROM snapshots')})

    # ---- rules -------------------------------------------------------------------
    def rules(self):
        with self.lock:
            r = self.db.execute('SELECT * FROM rules ORDER BY version DESC LIMIT 1').fetchone()
        return r['version'], dict(DEFAULT_RULES, **json.loads(r['rules']))

    def rules_history(self):
        with self.lock:
            return [dict(r, rules=json.loads(r['rules'])) for r in self.db.execute('SELECT * FROM rules ORDER BY version DESC')]

    def save_rules(self, rules, by, note):
        cur_v, cur = self.rules()
        new = dict(cur)
        for k, v in (rules or {}).items():
            if k in DEFAULT_RULES:
                new[k] = float(v)
        if not str(note or '').strip():
            raise ValueError('Say why the thresholds change (the evaluation it rests on).')
        with self.lock:
            self.db.execute('INSERT INTO rules (version, created, by, rules, note) VALUES (?,?,?,?,?)', (cur_v + 1, now(), by, json.dumps(new), note[:500]))
            self.db.commit()
        return cur_v + 1

    # ---- records -------------------------------------------------------------------
    def create(self, client_id, client_name, scope, member_ids, by, by_name, payload, rules_version):
        aid = new_id('ADV')
        t = now()
        review = min([r.get('review_date') for r in payload.get('recs', []) + payload.get('moves', []) if r.get('review_date')] or [None]) or None
        with self.lock:
            self.db.execute('INSERT INTO advice (id, client_id, client_name, scope, member_ids, created, created_by, created_by_name, status, payload, updated, review_date, rules_version) '
                            'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', (aid, client_id, client_name, scope, json.dumps(member_ids), t, by, by_name, 'Draft',
                                                                  json.dumps(payload), t, review, rules_version))
            self.db.execute('INSERT INTO advice_log (advice_id, at, by, by_name, action, from_status, to_status, note, changes) VALUES (?,?,?,?,?,?,?,?,?)',
                            (aid, t, by, by_name, 'drafted by RIA', None, 'Draft', f'{len(payload.get("recs", []))} holding recommendations, {len(payload.get("moves", []))} portfolio moves', None))
            self.db.commit()
        return aid

    def get(self, aid):
        with self.lock:
            r = self.db.execute('SELECT * FROM advice WHERE id=?', (aid,)).fetchone()
            if not r:
                return None
            d = dict(r)
            d['payload'] = json.loads(d['payload'])
            d['member_ids'] = json.loads(d['member_ids'] or '[]')
            d['log'] = [dict(x, changes=json.loads(x['changes']) if x['changes'] else None)
                        for x in self.db.execute('SELECT * FROM advice_log WHERE advice_id=? ORDER BY id', (aid,))]
            d['outcomes'] = [dict(x) for x in self.db.execute('SELECT * FROM outcomes WHERE advice_id=?', (aid,))]
        return d

    def list(self, client_ids=None, status=None, limit=200):
        q, args = 'SELECT id, client_id, client_name, scope, created, created_by, created_by_name, status, updated, review_date, rules_version, payload FROM advice', []
        cond = []
        if client_ids is not None:
            if not client_ids:
                return []
            cond.append('client_id IN (%s)' % ','.join('?' * len(client_ids)))
            args += list(client_ids)
        if status:
            cond.append('status=?')
            args.append(status)
        if cond:
            q += ' WHERE ' + ' AND '.join(cond)
        q += ' ORDER BY updated DESC LIMIT ?'
        args.append(limit)
        out = []
        with self.lock:
            for r in self.db.execute(q, args):
                d = dict(r)
                p = json.loads(d.pop('payload'))
                counts = {}
                for x in p.get('recs', []) + p.get('moves', []):
                    counts[x['action']] = counts.get(x['action'], 0) + 1
                d['counts'] = counts
                d['total'] = (p.get('summary') or {}).get('total')
                out.append(d)
        return out

    def act(self, aid, action, by, by_name, note='', may_approve=False, is_admin=False, decisions=None, consent=None, override=False):
        if action not in TRANSITIONS:
            raise ValueError('Unknown action.')
        d = self.get(aid)
        if not d:
            raise KeyError(aid)
        allowed, to = TRANSITIONS[action]
        if action in APPROVER_ONLY:
            if not may_approve:
                raise PermissionError('Only an administrator or someone with “Approve Allocations” can approve, modify or reject.')
            if d['created_by'] == by and not is_admin:
                raise PermissionError('A recommendation is approved by someone other than the person who prepared it.')
        if action in ('reject', 'client_decline', 'modify') and not str(note or '').strip():
            raise ValueError('Add a note saying why.')
        if allowed is not None and d['status'] not in allowed:
            raise ValueError(f'It is “{d["status"]}”; “{action.replace("_", " ")}” is not a step from there.')
        st = self.settings()
        comp = None
        if action == 'send':
            comp = self.compliance(d)
            failed = [c for c in comp if not c['ok']]
            if failed and not (override and (may_approve or is_admin) and str(note or '').strip()):
                raise ValueError('Compliance checks not met: ' + '; '.join(f'{c["check"]} ({c["detail"]})' for c in failed)
                                 + '. Fix them, or an approver can send with an override and a note.')
        if action in ('send', 'client_accept', 'client_decline') and st['require_consent'] == '1':
            c = consent or {}
            if c.get('mode') not in CONSENT_MODES or not str(c.get('date') or '').strip():
                raise ValueError('Record how and when the client ' + ('was given the recommendation' if action == 'send' else 'answered')
                                 + ' (mode and date) — the consent record is required.')
        changes = None
        payload = d['payload']
        if action == 'modify' and decisions:
            changes = []
            for r in payload.get('recs', []) + payload.get('moves', []):
                dec = decisions.get(r['id'])
                if not dec:
                    continue
                before = {'action': r['action'], 'amount': r.get('amount')}
                if dec.get('decision') == 'reject':
                    r['decision'] = 'rejected'
                elif dec.get('action') in ('BUY', 'HOLD', 'ADD', 'PARTIAL SELL', 'EXIT', 'SWITCH', 'REVIEW'):
                    r['action'] = dec['action']
                    r['decision'] = 'modified'
                if dec.get('amount') not in (None, ''):
                    r['amount'] = float(dec['amount'])
                    r['decision'] = r.get('decision') or 'modified'
                if dec.get('note'):
                    r['reviewer_note'] = str(dec['note'])[:500]
                changes.append({'rec': r['id'], 'product': r.get('product'), 'before': before, 'after': {'action': r['action'], 'amount': r.get('amount')},
                                'decision': r.get('decision')})
        if action in ('approve', 'modify'):
            for r in payload.get('recs', []) + payload.get('moves', []):
                r.setdefault('decision', 'accepted')
        if comp is not None:
            payload['compliance'] = {'checks': comp, 'at': now(), 'by': by_name, 'override': bool([c for c in comp if not c['ok']]), 'note': note}
        if consent and action in ('send', 'client_accept', 'client_decline'):
            payload.setdefault('consents', []).append({'step': action, 'mode': consent.get('mode'), 'date': str(consent.get('date'))[:10],
                                                      'reference': str(consent.get('reference') or '')[:200], 'recorded_by': by_name, 'at': now()})
        t = now()
        with self.lock:
            if to:
                self.db.execute('UPDATE advice SET status=?, updated=?, payload=? WHERE id=?', (to, t, json.dumps(payload), aid))
            self.db.execute('INSERT INTO advice_log (advice_id, at, by, by_name, action, from_status, to_status, note, changes) VALUES (?,?,?,?,?,?,?,?,?)',
                            (aid, t, by, by_name, action.replace('_', ' '), d['status'], to or d['status'], str(note or '')[:1000],
                             json.dumps(changes) if changes else None))
            self.db.commit()
        return self.get(aid)

    # ---- alerts -------------------------------------------------------------------
    def add_alert(self, client_id, client_name, kind, severity, text, advice_id=None):
        day = time.strftime('%Y-%m-%d')
        with self.lock:
            if self.db.execute('SELECT 1 FROM alerts WHERE client_id=? AND kind=? AND text=? AND resolved=0', (client_id, kind, text)).fetchone():
                return None
            aid = new_id('ALR')
            self.db.execute('INSERT INTO alerts (id, client_id, client_name, at, kind, severity, text, advice_id, day) VALUES (?,?,?,?,?,?,?,?,?)',
                            (aid, client_id, client_name, now(), kind, severity, text, advice_id, day))
            self.db.commit()
            return aid

    def alerts(self, client_ids=None, include_resolved=False, limit=300):
        q, args = 'SELECT * FROM alerts', []
        cond = [] if include_resolved else ['resolved=0']
        if client_ids is not None:
            if not client_ids:
                return []
            cond.append('client_id IN (%s)' % ','.join('?' * len(client_ids)))
            args += list(client_ids)
        if cond:
            q += ' WHERE ' + ' AND '.join(cond)
        q += ' ORDER BY at DESC LIMIT ?'
        args.append(limit)
        with self.lock:
            return [dict(r) for r in self.db.execute(q, args)]

    def resolve_alert(self, alert_id):
        with self.lock:
            self.db.execute('UPDATE alerts SET resolved=1 WHERE id=?', (alert_id,))
            self.db.commit()

    # ---- outcomes -------------------------------------------------------------------
    def evaluate(self, market, min_days=90):
        """Each reviewed scheme recommendation, measured since it was made."""
        done = 0
        with self.lock:
            rows = [dict(r) for r in self.db.execute("SELECT id, created, payload, status FROM advice WHERE status IN "
                                                     "('Internally Approved','Modified','Sent to Client','Client Accepted','Executed','Client Declined')")]
        for r in rows:
            start = pd.Timestamp(r['created'][:10])
            days = (pd.Timestamp.today() - start).days
            p = json.loads(r['payload'])
            for rec in p.get('recs', []):
                if not rec.get('code') or rec.get('decision') == 'rejected':
                    continue
                s = market.history(rec['code'])
                verdict, note, fr, br, ar, bench, alt = 'too early', '', None, None, None, None, None
                if len(s) > 2:
                    a0 = s[s.index <= start]
                    if len(a0):
                        fr = (s.iloc[-1] / a0.iloc[-1] - 1) * 100
                from . import market as mk
                sym = None
                for k, v in mk.BENCHMARK.items():
                    if k.lower() in str(rec.get('category') or '').lower():
                        sym = v
                        break
                if sym:
                    b, _ = market.prices(sym)
                    b0 = b[b.index <= start]
                    if len(b0) and len(b):
                        br = (b.iloc[-1] / b0.iloc[-1] - 1) * 100
                        bench = sym
                if rec.get('alternatives'):
                    altc = rec['alternatives'][0].get('code')
                    if altc:
                        sa = market.history(altc)
                        a0 = sa[sa.index <= start]
                        if len(a0):
                            ar = (sa.iloc[-1] / a0.iloc[-1] - 1) * 100
                            alt = rec['alternatives'][0].get('name')
                if days >= min_days and fr is not None:
                    act = rec['action']
                    ref = ar if (act in ('SWITCH',) and ar is not None) else br
                    if ref is None:
                        verdict, note = 'no reference', 'No benchmark or alternative history to compare with.'
                    elif act in ('HOLD', 'ADD'):
                        verdict = 'right' if fr >= ref - 1 else 'wrong'
                        note = f'Held fund {fr:+.1f}% vs reference {ref:+.1f}% over {days} days.'
                    elif act in ('EXIT', 'SWITCH', 'PARTIAL SELL'):
                        verdict = 'right' if ref > fr else 'wrong'
                        note = f'Fund left {fr:+.1f}% vs {"the switch target" if act == "SWITCH" and ar is not None else "the benchmark"} {ref:+.1f}% over {days} days.'
                    else:
                        verdict = 'not judged'
                elif fr is not None:
                    note = f'{days} days since the advice; judged after {min_days}.'
                with self.lock:
                    self.db.execute('INSERT OR REPLACE INTO outcomes (advice_id, rec_id, evaluated, action, product, code, days, fund_ret, bench, bench_ret, alt, alt_ret, verdict, note) '
                                    'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (r['id'], rec['id'], now(), rec['action'], rec.get('product'), rec['code'], days,
                                                                            fr, bench, br, alt, ar, verdict, note))
                    self.db.commit()
                done += 1
        return done

    def evaluation(self):
        with self.lock:
            rows = [dict(r) for r in self.db.execute('SELECT o.*, a.rules_version FROM outcomes o JOIN advice a ON a.id=o.advice_id')]
            recs = {}
            for r in self.db.execute('SELECT id, payload FROM advice'):
                for x in json.loads(r['payload']).get('recs', []):
                    recs[(r['id'], x['id'])] = x.get('rules') or []
        by_action, by_rule = {}, {}
        for r in rows:
            if r['verdict'] not in ('right', 'wrong'):
                continue
            a = by_action.setdefault(r['action'], {'right': 0, 'wrong': 0})
            a[r['verdict']] += 1
            for rule in recs.get((r['advice_id'], r['rec_id']), []):
                b = by_rule.setdefault(rule, {'right': 0, 'wrong': 0})
                b[r['verdict']] += 1
        judged = sum(1 for r in rows if r['verdict'] in ('right', 'wrong'))
        right = sum(1 for r in rows if r['verdict'] == 'right')
        return {'judged': judged, 'right': right, 'hit_rate': right / judged * 100 if judged else None, 'by_action': by_action, 'by_rule': by_rule,
                'pending': sum(1 for r in rows if r['verdict'] == 'too early'), 'rows': rows[-200:]}
