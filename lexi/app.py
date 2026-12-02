"""LEXI — the Python AI service (FastAPI).

Started by the Node server (lexi-bridge.js) on 127.0.0.1 with a random key;
nothing outside this machine can reach it, and every call must carry the key.

  POST /runs                 start a run       -> run (with requests for Node to carry out)
  POST /runs/{id}/results    results of those  -> run
  POST /runs/{id}/approval   approve / reject  -> run
  GET  /runs, /runs/{id}     history
  GET  /metrics              monitoring
  GET  /catalog              the agent and tool catalog
"""
import os
import sys

from fastapi import FastAPI, Header, HTTPException, Request

from . import __version__
from .orchestrator import CATALOG, Orchestrator
from .store import Store

KEY = os.environ.get('LEXI_KEY', '')
DATA = os.environ.get('LEXI_DATA') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '.data')
store = Store(DATA)
lexi = Orchestrator(store)
app = FastAPI(title='LEXI', version=__version__, docs_url=None, redoc_url=None, openapi_url=None)


def check(key):
    if not KEY or key != KEY:
        raise HTTPException(status_code=401, detail='bad key')


def public(run):
    """What Node gets back: the run without the working context (which holds whole bundles)."""
    if not isinstance(run, dict) or 'id' not in run:
        return run
    out = {k: v for k, v in run.items() if k not in ('ctx', 'cfg', 'policy')}
    return out


@app.get('/health')
def health():
    return {'ok': True, 'lexi': __version__, 'python': sys.version.split()[0]}


@app.get('/catalog')
def catalog(x_lexi_key: str = Header('')):
    check(x_lexi_key)
    return CATALOG


@app.post('/runs')
async def start(request: Request, x_lexi_key: str = Header('')):
    check(x_lexi_key)
    return public(lexi.start(await request.json()))


@app.post('/runs/{rid}/results')
async def results(rid: str, request: Request, x_lexi_key: str = Header('')):
    check(x_lexi_key)
    body = await request.json()
    out = lexi.results(rid, body.get('results') or [])
    if isinstance(out, dict) and out.get('error') and 'id' not in out:
        raise HTTPException(status_code=404, detail=out['error'])
    return public(out)


@app.post('/runs/{rid}/approval')
async def approval(rid: str, request: Request, x_lexi_key: str = Header('')):
    check(x_lexi_key)
    out = lexi.approval(rid, await request.json())
    if out.get('error'):
        raise HTTPException(status_code=409, detail=out['error'])
    return public(out)


@app.get('/runs')
def runs(user: str = '', agent: str = '', status: str = '', limit: int = 50, x_lexi_key: str = Header('')):
    check(x_lexi_key)
    return {'runs': store.list(user or None, max(1, min(limit, 500)), agent or None, status or None)}


@app.get('/runs/{rid}')
def run(rid: str, x_lexi_key: str = Header('')):
    check(x_lexi_key)
    r = store.get(rid)
    if not r:
        raise HTTPException(status_code=404, detail='No such run.')
    return public(r)


@app.get('/metrics')
def metrics(days: int = 30, x_lexi_key: str = Header('')):
    check(x_lexi_key)
    return store.metrics(max(1, min(days, 365)))
