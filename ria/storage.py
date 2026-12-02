"""Where RIA keeps what it learns from: datasets and their versions, the
analyses it ran, and the forecasting models it trained.

SQLite for the index (one file, ria.db), the cleaned tables as pickles beside
it (written and read only by this service), each analysis result as JSON.

A dataset is a named upload; uploading a file with the same name again (or
choosing "new version of…") adds a version rather than a second dataset, so
history accumulates in one place. A version can be excluded from learning
when it turns out to be wrong or outdated: it stays on record, but no
forecast, baseline or comparison reads it again.
"""
import hashlib
import json
import os
import pickle
import secrets
import sqlite3
import threading
import time

_SCHEMA = """
CREATE TABLE IF NOT EXISTS datasets (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, created TEXT, updated TEXT,
  family TEXT, latest INTEGER DEFAULT 0, deleted INTEGER DEFAULT 0, shared INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY, dataset_id TEXT NOT NULL, n INTEGER NOT NULL, created TEXT, sha TEXT,
  kind TEXT, filename TEXT, size INTEGER, rows INTEGER, cols INTEGER, profile TEXT,
  excluded INTEGER DEFAULT 0, note TEXT DEFAULT '', by TEXT);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, owner TEXT, created TEXT, question TEXT, intents TEXT, sources TEXT, summary TEXT);
CREATE TABLE IF NOT EXISTS models (
  key TEXT NOT NULL, version INTEGER NOT NULL, trained TEXT, method TEXT, metrics TEXT, params TEXT,
  periods INTEGER, data_versions TEXT, label TEXT, PRIMARY KEY (key, version));
CREATE INDEX IF NOT EXISTS versions_ds ON versions(dataset_id);
CREATE INDEX IF NOT EXISTS runs_owner ON runs(owner);
"""


def now():
    return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())


def new_id(prefix):
    return prefix + '-' + secrets.token_hex(6).upper()


class Store:
    def __init__(self, root):
        self.root = root
        os.makedirs(os.path.join(root, 'tables'), exist_ok=True)
        os.makedirs(os.path.join(root, 'runs'), exist_ok=True)
        self.lock = threading.RLock()
        self.db = sqlite3.connect(os.path.join(root, 'ria.db'), check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        with self.lock:
            self.db.executescript(_SCHEMA)
            self.db.commit()

    # ---- datasets -----------------------------------------------------------
    def add_version(self, owner, name, family, payload, meta, dataset_id=None, original=None, ext='bin'):
        """payload: {'tables': [(title, df, types, report)], 'text': str}; meta: kind, filename, size, rows, cols, profile."""
        with self.lock:
            blob = pickle.dumps(payload, protocol=pickle.HIGHEST_PROTOCOL)
            sha = hashlib.sha256(blob).hexdigest()
            ds = None
            if dataset_id:
                ds = self.dataset(dataset_id)
            if not ds:
                row = self.db.execute('SELECT * FROM datasets WHERE owner=? AND lower(name)=lower(?) AND deleted=0', (owner, name)).fetchone()
                ds = dict(row) if row else None
            t = now()
            if ds:
                last = self.db.execute('SELECT sha FROM versions WHERE dataset_id=? ORDER BY n DESC LIMIT 1', (ds['id'],)).fetchone()
                if last and last['sha'] == sha:
                    return ds['id'], None, True      # the same file again: nothing new to keep
                n = (ds['latest'] or 0) + 1
                self.db.execute('UPDATE datasets SET updated=?, latest=?, family=? WHERE id=?', (t, n, family, ds['id']))
                did = ds['id']
            else:
                did, n = new_id('RDS'), 1
                self.db.execute('INSERT INTO datasets (id, owner, name, created, updated, family, latest) VALUES (?,?,?,?,?,?,?)',
                                (did, owner, name, t, t, family, n))
            vid = new_id('RDV')
            with open(self._table_path(vid), 'wb') as f:
                f.write(blob)
            if original is not None:
                # The file as uploaded, kept beside what was read from it.
                os.makedirs(os.path.join(self.root, 'originals'), exist_ok=True)
                with open(os.path.join(self.root, 'originals', vid + '.' + str(ext or 'bin').lower()[:8]), 'wb') as f:
                    f.write(original)
            self.db.execute('INSERT INTO versions (id, dataset_id, n, created, sha, kind, filename, size, rows, cols, profile, by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
                            (vid, did, n, t, sha, meta.get('kind'), meta.get('filename'), meta.get('size'), meta.get('rows'), meta.get('cols'),
                             json.dumps(meta.get('profile') or {}), owner))
            self.db.commit()
            return did, vid, False

    def original_path(self, vid):
        folder = os.path.join(self.root, 'originals')
        try:
            hit = next((n for n in os.listdir(folder) if n.split('.')[0] == vid), None)
        except OSError:
            return None
        return os.path.join(folder, hit) if hit else None

    def _table_path(self, vid):
        return os.path.join(self.root, 'tables', vid + '.pkl')

    def load_version(self, vid):
        with open(self._table_path(vid), 'rb') as f:
            return pickle.load(f)

    def dataset(self, did):
        with self.lock:
            r = self.db.execute('SELECT * FROM datasets WHERE id=? AND deleted=0', (did,)).fetchone()
            return dict(r) if r else None

    def datasets(self, owner=None):
        with self.lock:
            q = 'SELECT * FROM datasets WHERE deleted=0' + (' AND (owner=? OR shared=1)' if owner else '') + ' ORDER BY updated DESC'
            rows = [dict(r) for r in self.db.execute(q, (owner,) if owner else ())]
            for d in rows:
                v = self.latest_version(d['id'])
                d['version'] = v
            return rows

    def versions(self, did):
        with self.lock:
            out = []
            for r in self.db.execute('SELECT * FROM versions WHERE dataset_id=? ORDER BY n DESC', (did,)):
                v = dict(r)
                v['profile'] = json.loads(v['profile'] or '{}')
                out.append(v)
            return out

    def latest_version(self, did, include_excluded=True):
        vs = self.versions(did)
        for v in vs:
            if include_excluded or not v['excluded']:
                return v
        return None

    def version(self, vid):
        with self.lock:
            r = self.db.execute('SELECT * FROM versions WHERE id=?', (vid,)).fetchone()
            if not r:
                return None
            v = dict(r)
            v['profile'] = json.loads(v['profile'] or '{}')
            return v

    def set_excluded(self, vid, excluded, note=''):
        with self.lock:
            self.db.execute('UPDATE versions SET excluded=?, note=? WHERE id=?', (1 if excluded else 0, note or '', vid))
            self.db.commit()

    def delete_dataset(self, did):
        with self.lock:
            self.db.execute('UPDATE datasets SET deleted=1 WHERE id=?', (did,))
            self.db.commit()

    def family_versions(self, family, include_excluded=False):
        """Every kept version, of every dataset, with this set of columns — oldest first."""
        with self.lock:
            q = ('SELECT v.*, d.name AS dataset_name, d.owner AS owner FROM versions v JOIN datasets d ON d.id=v.dataset_id '
                 'WHERE d.family=? AND d.deleted=0' + ('' if include_excluded else ' AND v.excluded=0') + ' ORDER BY v.created, v.n')
            out = []
            for r in self.db.execute(q, (family,)):
                v = dict(r)
                v['profile'] = json.loads(v['profile'] or '{}')
                out.append(v)
            return out

    # ---- runs ---------------------------------------------------------------
    def save_run(self, owner, question, result):
        with self.lock:
            rid = result.get('id') or new_id('RUN')
            result['id'] = rid
            with open(os.path.join(self.root, 'runs', rid + '.json'), 'w') as f:
                json.dump(result, f)
            self.db.execute('INSERT OR REPLACE INTO runs (id, owner, created, question, intents, sources, summary) VALUES (?,?,?,?,?,?,?)',
                            (rid, owner, result.get('created') or now(), question, json.dumps(result.get('intents') or []),
                             json.dumps([s.get('name') for s in result.get('sources') or []]), (result.get('answer') or '')[:400]))
            self.db.commit()
            return rid

    def runs(self, owner=None, limit=100):
        with self.lock:
            q = 'SELECT * FROM runs' + (' WHERE owner=?' if owner else '') + ' ORDER BY created DESC LIMIT ?'
            rows = [dict(r) for r in self.db.execute(q, ((owner, limit) if owner else (limit,)))]
            for r in rows:
                r['intents'] = json.loads(r['intents'] or '[]')
                r['sources'] = json.loads(r['sources'] or '[]')
            return rows

    def run(self, rid):
        with self.lock:
            r = self.db.execute('SELECT * FROM runs WHERE id=?', (rid,)).fetchone()
            if not r:
                return None
            try:
                with open(os.path.join(self.root, 'runs', rid + '.json')) as f:
                    res = json.load(f)
            except (OSError, ValueError):
                return None
            res['owner'] = r['owner']
            return res

    # ---- models -------------------------------------------------------------
    def save_model(self, key, label, method, metrics, params, periods, data_versions):
        with self.lock:
            r = self.db.execute('SELECT MAX(version) AS v FROM models WHERE key=?', (key,)).fetchone()
            v = (r['v'] or 0) + 1
            self.db.execute('INSERT INTO models (key, version, trained, method, metrics, params, periods, data_versions, label) VALUES (?,?,?,?,?,?,?,?,?)',
                            (key, v, now(), method, json.dumps(metrics), json.dumps(params), periods, json.dumps(data_versions), label))
            self.db.commit()
            return v

    def models(self):
        with self.lock:
            out = []
            for r in self.db.execute('SELECT * FROM models ORDER BY key, version DESC'):
                m = dict(r)
                m['metrics'] = json.loads(m['metrics'] or '{}')
                m['params'] = json.loads(m['params'] or '{}')
                m['data_versions'] = json.loads(m['data_versions'] or '[]')
                out.append(m)
            return out

    def latest_model(self, key):
        for m in self.models():
            if m['key'] == key:
                return m
        return None
