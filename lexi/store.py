"""Every LEXI run, kept: what was asked, by whom, which agent, each step with
its status, timing and error, every approval and the answer. One JSON file
per run (the newest 5000 are kept), read back for history and monitoring."""
import json
import os
import threading
import time

KEEP = 5000


class Store:
    def __init__(self, folder):
        self.dir = os.path.join(folder, 'runs')
        os.makedirs(self.dir, exist_ok=True)
        self.lock = threading.Lock()
        self.cache = {}

    def path(self, rid):
        safe = ''.join(ch for ch in str(rid) if ch.isalnum() or ch in '-_')
        return os.path.join(self.dir, safe + '.json')

    def put(self, run):
        with self.lock:
            self.cache[run['id']] = run
            tmp = self.path(run['id']) + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                json.dump(run, f, ensure_ascii=False, default=str)
            os.replace(tmp, self.path(run['id']))
            if len(self.cache) > 300:
                for k in list(self.cache)[:100]:
                    self.cache.pop(k, None)

    def get(self, rid):
        if rid in self.cache:
            return self.cache[rid]
        try:
            with open(self.path(rid), encoding='utf-8') as f:
                run = json.load(f)
            self.cache[rid] = run
            return run
        except (OSError, ValueError):
            return None

    def files(self):
        try:
            names = [n for n in os.listdir(self.dir) if n.endswith('.json')]
        except OSError:
            return []
        names.sort(key=lambda n: os.path.getmtime(os.path.join(self.dir, n)), reverse=True)
        for n in names[KEEP:]:
            try:
                os.remove(os.path.join(self.dir, n))
            except OSError:
                pass
        return names[:KEEP]

    def list(self, user=None, limit=50, agent=None, status=None):
        out = []
        for n in self.files():
            r = self.get(n[:-5])
            if not r:
                continue
            if user and str((r.get('user') or {}).get('id')) != str(user):
                continue
            if agent and (r.get('agent') or {}).get('id') != agent:
                continue
            if status and r.get('status') != status:
                continue
            out.append(summary(r))
            if len(out) >= limit:
                break
        return out

    def metrics(self, days=30):
        since = time.time() - days * 86400
        agents, tools, statuses = {}, {}, {}
        n = 0
        for f in self.files():
            r = self.get(f[:-5])
            if not r or r.get('at', 0) < since:
                continue
            n += 1
            statuses[r.get('status')] = statuses.get(r.get('status'), 0) + 1
            aid = (r.get('agent') or {}).get('id') or '(none)'
            a = agents.setdefault(aid, {'agent': aid, 'name': (r.get('agent') or {}).get('name') or aid, 'runs': 0, 'done': 0, 'errors': 0,
                                        'approvals': 0, 'pending': 0, 'ms': 0, 'modelCalls': 0})
            a['runs'] += 1
            a['done'] += 1 if r.get('status') == 'done' else 0
            a['errors'] += 1 if r.get('status') in ('error', 'refused') or r.get('errors') else 0
            a['pending'] += 1 if r.get('status') == 'needs_approval' else 0
            a['approvals'] += 1 if r.get('approval') else 0
            a['modelCalls'] += r.get('modelCalls', 0)
            a['ms'] += int(((r.get('finished') or r.get('updated') or r['at']) - r['at']) * 1000)
            for s in r.get('steps') or []:
                if s.get('status') in ('planned', 'skipped'):
                    continue
                t = tools.setdefault(s['tool'], {'tool': s['tool'], 'calls': 0, 'failed': 0, 'ms': 0})
                t['calls'] += 1
                t['failed'] += 1 if s.get('status') in ('failed', 'refused') else 0
                t['ms'] += int(s.get('ms') or 0)
        for a in agents.values():
            a['avgMs'] = round(a['ms'] / a['runs']) if a['runs'] else 0
        for t in tools.values():
            t['avgMs'] = round(t['ms'] / t['calls']) if t['calls'] else 0
        return {'days': days, 'runs': n, 'statuses': statuses, 'agents': sorted(agents.values(), key=lambda x: -x['runs']), 'tools': sorted(tools.values(), key=lambda x: -x['calls'])}


def summary(r):
    return {'id': r['id'], 'at': r['at'], 'user': (r.get('user') or {}).get('name'), 'userId': (r.get('user') or {}).get('id'),
            'agent': (r.get('agent') or {}).get('name'), 'agentId': (r.get('agent') or {}).get('id'), 'status': r.get('status'),
            'message': (r.get('message') or '')[:160], 'steps': len(r.get('steps') or []), 'errors': len(r.get('errors') or []),
            'ms': int(((r.get('finished') or r.get('updated') or r['at']) - r['at']) * 1000), 'pending': (r.get('pending') or {}).get('label')}
