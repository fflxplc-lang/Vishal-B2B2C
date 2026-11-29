"""RIA's HTTP service — spoken to only by the BOSS Node server.

It listens on 127.0.0.1 and every request must carry the token Node gave it
at start (X-RIA-Token): nothing else on the machine, and nothing on the
network, can reach it. Node has already signed the person in, checked they
may use RIA, and decided what they may see; it passes who they are in
X-RIA-User and X-RIA-Admin. This service trusts those headers because only
Node knows the token.

    python -m ria.server --port 0 --data DIR      (token in RIA_TOKEN)
"""
import argparse
import json
import os
import signal
import sys
import threading
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import __version__, external, ingest, internal
from .engine import Engine
from .util import jsonable

ENGINE = None
TOKEN = os.environ.get('RIA_TOKEN', '')
LOCK = threading.Semaphore(4)        # analyses run at most four at a time


class Handler(BaseHTTPRequestHandler):
    server_version = 'RIA/' + __version__
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):      # Node logs requests; keep stderr for errors
        pass

    # ---- plumbing -------------------------------------------------------------
    def _send(self, code, body, ctype='application/json'):
        data = body if isinstance(body, bytes) else (json.dumps(jsonable(body)) if ctype == 'application/json' else str(body)).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', ctype + ('; charset=utf-8' if not ctype.startswith('application/octet') else ''))
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def _err(self, code, message, **kw):
        self._send(code, dict({'ok': False, 'error': message}, **kw))

    def _body(self, limit=110 * 1024 * 1024):
        n = int(self.headers.get('Content-Length') or 0)
        if n > limit:
            raise ingest.IngestError('Too large.')
        return self.rfile.read(n) if n else b''

    def _json(self):
        raw = self._body(200 * 1024 * 1024)
        return json.loads(raw.decode('utf-8')) if raw else {}

    def _auth(self):
        import hmac
        if not TOKEN or not hmac.compare_digest(self.headers.get('X-RIA-Token', ''), TOKEN):
            self._err(401, 'unauthorised')
            return False
        return True

    @property
    def user(self):
        return urllib.parse.unquote(self.headers.get('X-RIA-User', '')) or 'anonymous'

    @property
    def admin(self):
        return self.headers.get('X-RIA-Admin') == '1'

    def _route(self, method):
        u = urllib.parse.urlparse(self.path)
        parts = [p for p in u.path.split('/') if p]
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        if parts == ['health']:
            return self._send(200, {'ok': True, 'version': __version__})
        if not self._auth():
            return
        try:
            with LOCK:
                return self._dispatch(method, parts, q)
        except ingest.IngestError as e:
            return self._err(422, str(e))
        except external.FetchError as e:
            return self._err(422, str(e))
        except PermissionError as e:
            return self._err(403, str(e) or 'Not yours.')
        except Exception as e:
            traceback.print_exc()
            return self._err(500, 'RIA could not complete this (' + type(e).__name__ + ').')

    def do_GET(self):
        self._route('GET')

    def do_POST(self):
        self._route('POST')

    def do_PATCH(self):
        self._route('PATCH')

    def do_DELETE(self):
        self._route('DELETE')

    # ---- endpoints ------------------------------------------------------------
    def _own(self, did):
        ds = ENGINE.store.dataset(did)
        if not ds or ds['owner'] == '__external__':
            raise PermissionError('No such dataset.')
        if ds['owner'] != self.user and not self.admin and not ds.get('shared'):
            raise PermissionError('That dataset is not yours.')
        return ds

    def _may_model(self, model):
        """A model trained on BOSS data is anybody's (it holds totals per period
        of data each person's own analysis produced); one trained on uploads
        is its uploaders' and the administrators'."""
        if self.admin or model['key'].startswith('boss:'):
            return True
        for vid in model.get('data_versions') or []:
            v = ENGINE.store.version(vid) if isinstance(vid, str) and vid.startswith('RDV-') else None
            ds = ENGINE.store.dataset(v['dataset_id']) if v else None
            if ds and (ds['owner'] == self.user or ds.get('shared')):
                return True
        return False

    def _dispatch(self, m, parts, q):
        st = ENGINE.store
        if parts == ['catalog'] and m == 'GET':
            return self._send(200, {'catalog': internal.public_catalog()})
        if parts == ['ingest'] and m == 'POST':
            data = self._body()
            name = urllib.parse.unquote(self.headers.get('X-RIA-Filename', 'upload'))
            label = urllib.parse.unquote(self.headers.get('X-RIA-Name', '')) or None
            did = self.headers.get('X-RIA-Dataset') or None
            if did:
                self._own(did)
            res = ENGINE.ingest(self.user, name, self.headers.get('Content-Type', ''), data, label, did)
            return self._send(200, dict(res, ok=True))
        if parts == ['datasets'] and m == 'GET':
            rows = st.datasets(None if (self.admin and q.get('all') == '1') else self.user)
            rows = [r for r in rows if r['owner'] != '__external__']
            for r in rows:
                v = r.get('version') or {}
                r['version'] = {k: v.get(k) for k in ('id', 'n', 'created', 'kind', 'filename', 'rows', 'cols', 'excluded')} if v else None
                r['mine'] = r['owner'] == self.user
            return self._send(200, {'datasets': rows})
        if len(parts) == 2 and parts[0] == 'datasets':
            ds = self._own(parts[1])
            if m == 'GET':
                return self._send(200, ENGINE.dataset_detail(ds['id']))
            if m == 'DELETE':
                if ds['owner'] != self.user and not self.admin:
                    raise PermissionError('Only its owner can delete a dataset.')
                st.delete_dataset(ds['id'])
                return self._send(200, {'ok': True})
            if m == 'PATCH':
                b = self._json()
                if 'shared' in b and (ds['owner'] == self.user or self.admin):
                    with st.lock:
                        st.db.execute('UPDATE datasets SET shared=? WHERE id=?', (1 if b['shared'] else 0, ds['id']))
                        st.db.commit()
                return self._send(200, {'ok': True})
        if len(parts) == 4 and parts[0] == 'datasets' and parts[2] == 'versions' and m == 'PATCH':
            ds = self._own(parts[1])
            v = st.version(parts[3])
            if not v or v['dataset_id'] != ds['id']:
                raise PermissionError('No such version.')
            b = self._json()
            st.set_excluded(v['id'], bool(b.get('excluded')), str(b.get('note') or '')[:300])
            return self._send(200, {'ok': True, 'versions': st.versions(ds['id'])})
        if len(parts) == 3 and parts[0] == 'datasets' and parts[2] == 'compare' and m == 'GET':
            ds = self._own(parts[1])
            from .analyses.base import Out
            from . import learn
            o = Out()
            learn.compare_versions(st, q.get('a'), q.get('b'), o)
            return self._send(200, {'blocks': o.blocks, 'insights': o.insights, 'calculations': o.calcs, 'warnings': o.warnings})
        if parts == ['plan'] and m == 'POST':
            b = self._json()
            return self._send(200, ENGINE.plan(b.get('question', ''), b.get('datasets') or [], b.get('allowed')))
        if parts == ['analyze'] and m == 'POST':
            b = self._json()
            question = str(b.get('question') or '').strip()[:1000]
            if not question:
                return self._err(400, 'Ask a question.')
            for did in b.get('datasets') or []:
                self._own(did)
            res = ENGINE.analyze(self.user, question, b.get('datasets') or [], b.get('internal'), self.admin, b.get('options'))
            return self._send(200, dict(res, ok=True))
        if parts == ['runs'] and m == 'GET':
            return self._send(200, {'runs': st.runs(None if (self.admin and q.get('all') == '1') else self.user, int(q.get('limit', 100)))})
        if len(parts) >= 2 and parts[0] == 'runs':
            r = st.run(parts[1])
            if not r or (r.get('owner') != self.user and not self.admin):
                raise PermissionError('No such analysis.')
            if len(parts) == 2 and m == 'GET':
                return self._send(200, r)
            if len(parts) == 3 and parts[2] == 'report.html':
                return self._send(200, ENGINE.html(parts[1], q.get('firm', 'BOSS')), 'text/html')
            if len(parts) == 3 and parts[2] == 'tables.csv':
                return self._send(200, ENGINE.csv(parts[1], int(q['block']) if q.get('block', '').isdigit() else None), 'text/csv')
            if len(parts) == 3 and parts[2] == 'interpretation' and m == 'POST':
                b = self._json()
                r['interpretation'] = str(b.get('text') or '')[:20000]
                r['interpretationBy'] = str(b.get('connector') or '')[:40]
                st.save_run(r.get('owner'), r['question'], {k: v for k, v in r.items() if k != 'owner'})
                return self._send(200, {'ok': True})
        if parts == ['models'] and m == 'GET':
            return self._send(200, {'models': [x for x in st.models() if self._may_model(x)]})
        if parts == ['retrain'] and m == 'POST':
            b = self._json()
            key = str(b.get('key') or '')
            cur = st.latest_model(key)
            if not cur or not self._may_model(cur):
                raise PermissionError('No such model.')
            return self._send(200, ENGINE.retrain(key))
        if parts == ['sources']:
            if m == 'GET':
                return self._send(200, {'sources': ENGINE.sources.all(), 'presets': external.PRESETS})
            if m == 'POST':
                if not self.admin:
                    raise PermissionError('Only an administrator can approve an external source.')
                return self._send(200, {'ok': True, 'source': ENGINE.sources.upsert(self._json(), self.user)})
        if len(parts) == 2 and parts[0] == 'sources' and m == 'DELETE':
            if not self.admin:
                raise PermissionError('Only an administrator can remove an external source.')
            ENGINE.sources.remove(parts[1])
            return self._send(200, {'ok': True})
        if len(parts) == 3 and parts[0] == 'sources' and parts[2] == 'refresh' and m == 'POST':
            if not self.admin:
                raise PermissionError('Only an administrator can refresh an external source.')
            return self._send(200, ENGINE.refresh_source(parts[1], self.user))
        return self._err(404, 'not found')


def main(argv=None):
    global ENGINE, TOKEN
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=0)
    ap.add_argument('--host', default='127.0.0.1')
    ap.add_argument('--data', default=os.environ.get('RIA_DATA_DIR') or os.path.join(os.getcwd(), 'ria-data'))
    a = ap.parse_args(argv)
    TOKEN = os.environ.get('RIA_TOKEN', '')
    if not TOKEN:
        print('RIA_TOKEN is not set; refusing to start.', file=sys.stderr)
        return 2
    os.makedirs(a.data, exist_ok=True)
    ENGINE = Engine(a.data)
    srv = ThreadingHTTPServer((a.host, a.port), Handler)
    srv.daemon_threads = True
    # Node reads the port from this line.
    print(json.dumps({'ria': 'ready', 'port': srv.server_address[1], 'version': __version__}), flush=True)
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=srv.shutdown, daemon=True).start())
    # Stop when Node goes away (stdin closes).
    def watch():
        try:
            while sys.stdin.read(1):
                pass
        except Exception:
            pass
        os._exit(0)
    if not sys.stdin.isatty():
        threading.Thread(target=watch, daemon=True).start()
    srv.serve_forever()
    return 0


if __name__ == '__main__':
    sys.exit(main())
