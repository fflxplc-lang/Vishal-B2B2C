"""A small time-limited cache in the engine's own SQLite file.

Quotes Node fetched are kept here; when a later fetch fails, the last quote within a day is used — with its own
"As of" time, never as if it were current. Nothing about a client is cached.
"""
import json

import time




def _ensure(db):
    db.execute('CREATE TABLE IF NOT EXISTS research_cache (kind TEXT, key TEXT, value_json TEXT, at REAL, PRIMARY KEY (kind, key))')


def put(store, kind, key, value):
    if store is None:
        return
    with store._lock:
        db = store._db
        _ensure(db)
        db.execute('INSERT OR REPLACE INTO research_cache (kind, key, value_json, at) VALUES (?,?,?,?)', (kind, str(key), json.dumps(value), time.time()))
        db.commit()


def get(store, kind, key, max_age):
    if store is None:
        return None
    with store._lock:
        db = store._db
        _ensure(db)
        row = db.execute('SELECT value_json, at FROM research_cache WHERE kind = ? AND key = ?', (kind, str(key))).fetchone()
    if not row or time.time() - row[1] > max_age:
        return None
    return json.loads(row[0])
