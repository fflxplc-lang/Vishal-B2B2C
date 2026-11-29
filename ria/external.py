"""External data: only from sources an administrator has approved.

A source is a public HTTPS address — a CSV, Excel, JSON file, a web page's
tables, or AMFI's daily NAV file — added in RIA › Sources. Nothing else is
fetched: not an address typed into a question, not a link inside a file.
Every fetch is kept as a version of the source's own dataset, with where and
when it came from, so a figure can always be traced back to the source as it
was published, and external history builds up over time.

Fetching is guarded: HTTPS only, public addresses only (no 127.0.0.1, LAN,
cloud metadata or other internal hosts — checked again after every
redirect), 20 MB and 30 seconds at most.
"""
import io
import ipaddress
import json
import os
import re
import socket
import threading
import urllib.error
import urllib.parse
import urllib.request

import pandas as pd

from . import ingest
from .storage import new_id, now

MAX = 20 * 1024 * 1024
KINDS = ('csv', 'excel', 'json', 'html', 'amfi_nav', 'text')
PRESETS = [
    {'name': 'AMFI — NAV of all mutual fund schemes (daily)', 'url': 'https://www.amfiindia.com/spages/NAVAll.txt', 'kind': 'amfi_nav',
     'note': 'Published by the Association of Mutual Funds in India.'},
]


class FetchError(ValueError):
    pass


def _public(host):
    try:
        infos = socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        raise FetchError(f'The address {host} could not be found.')
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise FetchError(f'{host} is not a public address; RIA only fetches from the public internet.')
    return True


def check_url(url):
    u = urllib.parse.urlparse(url or '')
    if u.scheme != 'https':
        raise FetchError('Only https:// addresses can be used.')
    if not u.hostname or u.username or u.password:
        raise FetchError('That is not a usable address.')
    if u.port not in (None, 443):
        raise FetchError('Only the standard HTTPS port is allowed.')
    _public(u.hostname)
    return u


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(url, max_bytes=MAX):
    """-> (bytes, content type, final url). Redirects are followed by hand, each one checked."""
    opener = urllib.request.build_opener(_NoRedirect)
    for _ in range(5):
        check_url(url)
        req = urllib.request.Request(url, headers={'User-Agent': 'RIA-analytics/1.0', 'Accept': '*/*'})
        try:
            resp = opener.open(req, timeout=30)
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308) and e.headers.get('Location'):
                url = urllib.parse.urljoin(url, e.headers['Location'])
                continue
            raise FetchError(f'The source answered {e.code}.')
        except (urllib.error.URLError, OSError) as e:
            raise FetchError('The source could not be reached (' + str(getattr(e, 'reason', e))[:100] + ').')
        with resp:
            data = resp.read(max_bytes + 1)
            if len(data) > max_bytes:
                raise FetchError('The source is larger than 20 MB.')
            return data, resp.headers.get('Content-Type', ''), url
    raise FetchError('Too many redirects.')


def parse_amfi(text):
    """AMFI's NAVAll.txt: 'Scheme Code;ISIN…;ISIN…;Scheme Name;Net Asset Value;Date' rows,
    under headings naming the scheme type and the fund house."""
    rows, category, house = [], '', ''
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        parts = line.split(';')
        if len(parts) >= 6 and parts[0].strip().isdigit():
            rows.append({'Scheme Code': parts[0].strip(), 'Scheme Name': parts[3].strip(), 'NAV': parts[4].strip(),
                         'Date': parts[5].strip(), 'Category': category, 'Fund House': house})
        elif ';' not in line:
            if re.search(r'scheme', line, re.I) and '(' in line:
                category = re.sub(r'^.*?\(|\)\s*$', '', line).strip()
            else:
                house = line
    if not rows:
        raise FetchError('No NAV rows were found in the AMFI file.')
    return pd.DataFrame(rows)


def read_source(data, ctype, kind, url):
    """-> {'tables': [(title, df)], 'text': str}"""
    if kind == 'amfi_nav':
        return {'tables': [('NAV', parse_amfi(ingest.decode(data)))], 'text': ''}
    if kind == 'html' or (not kind and 'html' in ctype):
        try:
            tables = pd.read_html(io.StringIO(ingest.decode(data)))
        except ValueError:
            tables = []
        out = []
        for i, t in enumerate(tables[:10]):
            t.columns = ingest._unique_names([' '.join(map(str, c)) if isinstance(c, tuple) else str(c) for c in t.columns])
            out.append((f'Table {i + 1}', t.astype(str)))
        if not out:
            raise FetchError('The page holds no tables to read.')
        return {'tables': out, 'text': ''}
    name = {'csv': 'source.csv', 'excel': 'source.xlsx', 'json': 'source.json', 'text': 'source.txt'}.get(kind) or os.path.basename(urllib.parse.urlparse(url).path) or 'source.csv'
    r = ingest.read_upload(data, name, ctype)
    return {'tables': r['tables'], 'text': r.get('text', '')}


class Sources:
    """The approved list, kept in sources.json beside the data."""

    def __init__(self, root):
        self.path = os.path.join(root, 'sources.json')
        self.lock = threading.Lock()

    def all(self):
        try:
            with open(self.path) as f:
                return json.load(f)
        except (OSError, ValueError):
            return []

    def _save(self, rows):
        tmp = self.path + '.tmp'
        with open(tmp, 'w') as f:
            json.dump(rows, f, indent=1)
        os.replace(tmp, self.path)

    def get(self, sid):
        return next((s for s in self.all() if s['id'] == sid), None)

    def upsert(self, src, by):
        name = str(src.get('name') or '').strip()[:120]
        url = str(src.get('url') or '').strip()
        kind = src.get('kind') if src.get('kind') in KINDS else ''
        if not name or not url:
            raise FetchError('A source needs a name and an address.')
        check_url(url)
        with self.lock:
            rows = self.all()
            cur = next((s for s in rows if s['id'] == src.get('id')), None) if src.get('id') else None
            if cur:
                cur.update({'name': name, 'url': url, 'kind': kind, 'note': str(src.get('note') or '')[:300],
                            'enabled': bool(src.get('enabled', True)), 'updated': now(), 'updatedBy': by})
            else:
                cur = {'id': new_id('SRC'), 'name': name, 'url': url, 'kind': kind, 'note': str(src.get('note') or '')[:300],
                       'enabled': bool(src.get('enabled', True)), 'created': now(), 'createdBy': by, 'lastFetched': None,
                       'lastError': None}
                rows.append(cur)
            self._save(rows)
            return cur

    def remove(self, sid):
        with self.lock:
            rows = [s for s in self.all() if s['id'] != sid]
            self._save(rows)

    def mark(self, sid, **kw):
        with self.lock:
            rows = self.all()
            for s in rows:
                if s['id'] == sid:
                    s.update(kw)
            self._save(rows)
