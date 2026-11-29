"""Market data: where it comes from, how fresh it is, and whether sources agree.

Sources (each configured by the server operator, never by a question):
  · AMFI's NAVAll.txt — every scheme's latest NAV, its SEBI category and fund
    house. Official; published once each business day (RIA_NAV_URL, the same
    file the CRM's live NAVs already read).
  · NAV history — daily NAVs per scheme from mfapi.in (RIA_NAV_HISTORY_URL),
    a free public mirror of AMFI's history. Its latest value is checked
    against AMFI's own file, so a stale or wrong mirror is caught.
  · Index and listed prices — Yahoo Finance's public chart and search
    endpoints (RIA_MARKET_URL, the same feed the CRM's live prices use).
    Unofficial: delayed, and replaceable by a licensed feed in one place.
  · Assumptions — inflation, expected returns, the risk-free rate, tax rates:
    kept by an administrator with their source and date. RIA cannot read
    RBI or MOSPI live, so it never pretends to.

Every value carries its source, its own date and when it was fetched; a NAV
is always "end-of-day NAV for <date>", never "live". Fetches are cached in
ria.db, so history accumulates and the engine still answers (labelled as
stale) when a feed is down.
"""
import datetime as dt
import io
import json
import os
import re
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import numpy as np
import pandas as pd

NAV_URL = os.environ.get('RIA_NAV_URL') or 'https://www.amfiindia.com/spages/NAVAll.txt'
HIST_URL = (os.environ.get('RIA_NAV_HISTORY_URL') or 'https://api.mfapi.in').rstrip('/')
MKT_URL = (os.environ.get('RIA_MARKET_URL') or 'https://query1.finance.yahoo.com').rstrip('/')
UA = {'User-Agent': 'Mozilla/5.0 (compatible; RIA-analytics/1.0)', 'Accept': '*/*'}

SCHEMA = """
CREATE TABLE IF NOT EXISTS nav_latest (code TEXT PRIMARY KEY, isin1 TEXT, isin2 TEXT, name TEXT, category TEXT, house TEXT,
  nav REAL, date TEXT, fetched TEXT);
CREATE TABLE IF NOT EXISTS nav_hist (code TEXT, date TEXT, nav REAL, PRIMARY KEY (code, date));
CREATE TABLE IF NOT EXISTS nav_meta (code TEXT PRIMARY KEY, fetched TEXT, first TEXT, last TEXT, n INTEGER, name TEXT, category TEXT, house TEXT, source TEXT);
CREATE TABLE IF NOT EXISTS px_hist (symbol TEXT, date TEXT, close REAL, PRIMARY KEY (symbol, date));
CREATE TABLE IF NOT EXISTS px_meta (symbol TEXT PRIMARY KEY, fetched TEXT, name TEXT, price REAL, time TEXT, currency TEXT, source TEXT);
CREATE TABLE IF NOT EXISTS fetch_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, source TEXT, what TEXT, ok INTEGER, rows INTEGER, error TEXT, ms INTEGER);
CREATE TABLE IF NOT EXISTS assumptions (key TEXT PRIMARY KEY, value REAL, label TEXT, unit TEXT, source TEXT, as_of TEXT, by TEXT, updated TEXT);
CREATE INDEX IF NOT EXISTS nav_latest_cat ON nav_latest(category);
"""

# Assumptions an administrator keeps current (RIA cannot read RBI / MOSPI live).
DEFAULT_ASSUMPTIONS = [
    ('inflation', 6.0, 'General inflation (CPI), long-run', '% a year', 'Planning assumption — RBI target band 2–6%; update from MOSPI CPI'),
    ('inflation_education', 10.0, 'Education cost inflation', '% a year', 'Planning assumption'),
    ('inflation_health', 12.0, 'Medical cost inflation', '% a year', 'Planning assumption'),
    ('ret_equity', 12.0, 'Expected return — equity (long run)', '% a year', 'Planning assumption, not a forecast'),
    ('ret_hybrid', 10.0, 'Expected return — hybrid', '% a year', 'Planning assumption, not a forecast'),
    ('ret_debt', 7.0, 'Expected return — debt', '% a year', 'Planning assumption, not a forecast'),
    ('ret_gold', 8.0, 'Expected return — gold', '% a year', 'Planning assumption, not a forecast'),
    ('ret_liquid', 6.5, 'Expected return — liquid / cash', '% a year', 'Planning assumption, not a forecast'),
    ('risk_free', 6.5, 'Risk-free rate (91-day T-bill)', '% a year', 'Used for Sharpe/Sortino; update from RBI auctions'),
    ('repo_rate', 6.5, 'RBI repo rate', '%', 'Update from RBI monetary policy'),
    ('gsec_10y', 7.0, '10-year G-sec yield', '%', 'Update from RBI / CCIL'),
    ('tax_ltcg_equity', 12.5, 'LTCG tax — equity funds (held > 1 year)', '%', 'Union Budget 2024; exemption below'),
    ('tax_ltcg_exempt', 125000, 'LTCG exemption per person per year — equity', '₹', 'Union Budget 2024'),
    ('tax_stcg_equity', 20.0, 'STCG tax — equity funds (held ≤ 1 year)', '%', 'Union Budget 2024'),
    ('tax_slab', 30.0, 'Income-tax slab assumed for debt fund gains', '%', 'Assumption when the client slab is not recorded'),
    ('exit_load_equity', 1.0, 'Typical exit load — equity/hybrid within 1 year', '%', 'Check each scheme document'),
    ('fi_withdrawal', 3.5, 'Safe withdrawal rate for financial independence', '% a year', 'Planning assumption (≈ 28.6× annual expenses)'),
    ('risk_profile_months', 24, 'Risk profile valid for', 'months', 'Compliance: re-profile the client after this'),
]
SECTORS = [('^NSEBANK', 'Banks'), ('^CNXIT', 'IT'), ('^CNXAUTO', 'Auto'), ('^CNXFMCG', 'FMCG'), ('^CNXPHARMA', 'Pharma'), ('^CNXMETAL', 'Metals'),
           ('^CNXREALTY', 'Realty'), ('^CNXENERGY', 'Energy'), ('^CNXINFRA', 'Infrastructure'), ('^CNXPSUBANK', 'PSU banks')]
GLOBAL = [('^GSPC', 'S&P 500 (US)'), ('^IXIC', 'Nasdaq (US)'), ('^FTSE', 'FTSE 100 (UK)'), ('^N225', 'Nikkei 225 (Japan)'), ('^HSI', 'Hang Seng (Hong Kong)'),
          ('CL=F', 'Crude oil (WTI)'), ('GC=F', 'Gold (US$/oz)'), ('DX-Y.NYB', 'US dollar index')]
INDICES = [('^NSEI', 'NIFTY 50'), ('^BSESN', 'S&P BSE SENSEX'), ('^CRSLDX', 'NIFTY 500'), ('^NSEBANK', 'NIFTY Bank'),
           ('^NSEMDCP50', 'NIFTY Midcap 50'), ('GOLDBEES.NS', 'Gold (Nippon Gold BeES)'), ('INR=X', 'USD/INR')]
# Category benchmark, as the SOP names it (price indices: TRI is not on the current feed).
BENCHMARK = {'large cap': '^NSEI', 'mid cap': '^NSEMDCP50', 'small cap': '^CRSLDX', 'flexi cap': '^CRSLDX', 'multi cap': '^CRSLDX',
             'large and mid': '^CRSLDX', 'focused': '^CRSLDX', 'value': '^CRSLDX', 'contra': '^CRSLDX', 'elss': '^CRSLDX',
             'index': '^NSEI', 'aggressive hybrid': '^CRSLDX', 'baf': '^NSEI', 'multi asset': '^NSEI', 'equity savings': '^NSEI',
             'gold': 'GOLDBEES.NS'}
STALE_DAYS = 4          # an end-of-day NAV older than this many calendar days is flagged


def now():
    return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())


def _get(url, timeout=25, max_bytes=40 * 1024 * 1024):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = r.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ValueError('response too large')
    return data


def freshness(date_str, kind='nav'):
    """-> {'label', 'stale', 'age_days'} for an end-of-day date or a price time."""
    if not date_str:
        return {'label': 'no date', 'stale': True, 'age_days': None}
    try:
        d = pd.Timestamp(date_str)
    except Exception:
        return {'label': str(date_str), 'stale': True, 'age_days': None}
    if d.tzinfo is not None:
        d = d.tz_convert('Asia/Kolkata').tz_localize(None)
    age = (pd.Timestamp.now(tz='Asia/Kolkata').tz_localize(None).normalize() - d.normalize()).days
    stale = age > STALE_DAYS
    if kind == 'nav':
        label = f'end-of-day NAV for {d:%d %b %Y}' + (f' — {age} days old' if stale else '')
    else:
        label = f'delayed price as of {d:%d %b %Y %H:%M} IST' + (f' — {age} days old' if stale else '')
    return {'label': label, 'stale': stale, 'age_days': age}


class Market:
    def __init__(self, root):
        self.db = sqlite3.connect(os.path.join(root, 'market.db'), check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        with self.lock:
            self.db.executescript(SCHEMA)
            for key, val, label, unit, src in DEFAULT_ASSUMPTIONS:
                self.db.execute('INSERT OR IGNORE INTO assumptions (key, value, label, unit, source, as_of, by, updated) VALUES (?,?,?,?,?,?,?,?)',
                                (key, val, label, unit, src, '', 'default', now()))
            self.db.commit()

    # ---- log ------------------------------------------------------------------
    def _log(self, source, what, ok, rows=0, error=None, ms=0):
        with self.lock:
            self.db.execute('INSERT INTO fetch_log (at, source, what, ok, rows, error, ms) VALUES (?,?,?,?,?,?,?)',
                            (now(), source, what, 1 if ok else 0, rows, (error or '')[:300], ms))
            self.db.execute('DELETE FROM fetch_log WHERE id < (SELECT MAX(id) - 2000 FROM fetch_log)')
            self.db.commit()

    def status(self):
        with self.lock:
            last = {}
            for r in self.db.execute('SELECT source, MAX(at) AS at FROM fetch_log WHERE ok=1 GROUP BY source'):
                last[r['source']] = r['at']
            fails = [dict(r) for r in self.db.execute('SELECT at, source, what, error FROM fetch_log WHERE ok=0 ORDER BY id DESC LIMIT 10')]
            amfi = self.db.execute('SELECT COUNT(*) AS n, MAX(date) AS d, MAX(fetched) AS f FROM nav_latest').fetchone()
            hist = self.db.execute('SELECT COUNT(*) AS n FROM nav_meta').fetchone()
            px = self.db.execute('SELECT COUNT(*) AS n FROM px_meta').fetchone()
        return {'sources': [
            {'name': 'AMFI NAVAll (official)', 'url': NAV_URL, 'lastOk': last.get('amfi'), 'schemes': amfi['n'], 'navDate': self._amfi_date(),
             'freshness': freshness(self._amfi_date())['label'] if amfi['n'] else 'not fetched yet'},
            {'name': 'mfapi.in NAV history (public mirror of AMFI)', 'url': HIST_URL, 'lastOk': last.get('mfapi'), 'schemes': hist['n']},
            {'name': 'Yahoo Finance (unofficial, delayed)', 'url': MKT_URL, 'lastOk': last.get('yahoo'), 'symbols': px['n']}],
            'failures': fails}

    def _amfi_date(self):
        with self.lock:
            rows = [r['date'] for r in self.db.execute('SELECT date FROM nav_latest LIMIT 2000')]
        ds = [pd.to_datetime(d, format='%d-%b-%Y', errors='coerce') for d in rows]
        ds = [d for d in ds if pd.notna(d)]
        return max(ds).date().isoformat() if ds else None

    # ---- assumptions ----------------------------------------------------------------
    def assumptions(self):
        with self.lock:
            return {r['key']: dict(r) for r in self.db.execute('SELECT * FROM assumptions')}

    def a(self, key, default=None):
        v = self.assumptions().get(key)
        return float(v['value']) if v and v['value'] is not None else default

    def set_assumption(self, key, value, source, as_of, by):
        with self.lock:
            if not self.db.execute('SELECT 1 FROM assumptions WHERE key=?', (key,)).fetchone():
                raise KeyError(key)
            self.db.execute('UPDATE assumptions SET value=?, source=?, as_of=?, by=?, updated=? WHERE key=?',
                            (float(value), str(source or '')[:200], str(as_of or '')[:20], by, now(), key))
            self.db.commit()

    # ---- AMFI ------------------------------------------------------------------------
    def refresh_amfi(self, force=False, max_age_hours=6):
        with self.lock:
            last = self.db.execute("SELECT MAX(at) AS at FROM fetch_log WHERE source='amfi' AND ok=1").fetchone()['at']
        if not force and last and (pd.Timestamp.now(tz='UTC') - pd.Timestamp(last)).total_seconds() < max_age_hours * 3600:
            return {'ok': True, 'cached': True}
        t0 = time.time()
        try:
            text = _get(NAV_URL).decode('utf-8', errors='replace')
            rows = parse_amfi(text)
            if not rows:
                raise ValueError('no NAV rows in the file')
            f = now()
            with self.lock:
                self.db.executemany('INSERT OR REPLACE INTO nav_latest (code, isin1, isin2, name, category, house, nav, date, fetched) VALUES (?,?,?,?,?,?,?,?,?)',
                                    [(r['code'], r['isin1'], r['isin2'], r['name'], r['category'], r['house'], r['nav'], r['date'], f) for r in rows])
                self.db.commit()
            self._log('amfi', 'NAVAll', True, len(rows), ms=int((time.time() - t0) * 1000))
            return {'ok': True, 'rows': len(rows)}
        except Exception as e:
            self._log('amfi', 'NAVAll', False, error=str(e), ms=int((time.time() - t0) * 1000))
            return {'ok': False, 'error': str(e)}

    def latest(self, code):
        with self.lock:
            r = self.db.execute('SELECT * FROM nav_latest WHERE code=?', (str(code),)).fetchone()
            return dict(r) if r else None

    def match(self, name, isin='', policy=None):
        """The AMFI scheme a holding is: by ISIN, else by every word of its name
        (same plan, growth option preferred, shortest name winning) — the same
        rule as the CRM's live NAVs."""
        with self.lock:
            if isin:
                r = self.db.execute('SELECT * FROM nav_latest WHERE isin1=? OR isin2=?', (isin.upper(), isin.upper())).fetchone()
                if r:
                    return dict(r)
            want = [w for w in _nav_tokens(name) if w not in ('direct', 'regular', 'idcw', 'dividend', 'payout', 'reinvestment')]
            if not want:
                return None
            rows = self.db.execute('SELECT * FROM nav_latest WHERE lower(name) LIKE ?', ('%' + want[0] + '%',)).fetchall()
        direct = bool(re.search(r'\bdirect\b', name or '', re.I))
        best, score = None, -1e9
        for r in rows:
            toks = set(_nav_tokens(r['name']))
            if not all(w in toks for w in want):
                continue
            is_direct = bool(re.search(r'\bdirect\b', r['name'], re.I))
            growth = bool(re.search(r'growth', r['name'], re.I)) and not re.search(r'idcw|dividend|bonus', r['name'], re.I)
            s = (4 if is_direct == direct else 0) + (2 if growth else 0) - len(toks) / 100
            if s > score:
                best, score = dict(r), s
        return best

    def peers(self, code, limit=12):
        """Same SEBI category, same plan type, growth option — the comparison universe."""
        me = self.latest(code)
        if not me or not me['category']:
            return []
        direct = bool(re.search(r'\bdirect\b', me['name'], re.I))
        with self.lock:
            rows = [dict(r) for r in self.db.execute('SELECT * FROM nav_latest WHERE category=? AND code<>?', (me['category'], str(code)))]
        out = [r for r in rows if bool(re.search(r'\bdirect\b', r['name'], re.I)) == direct and re.search(r'growth', r['name'], re.I)
               and not re.search(r'idcw|dividend|bonus|segregated|fof|fund of fund', r['name'], re.I)]
        return out[:max(limit * 3, limit)]

    # ---- NAV history ---------------------------------------------------------------------
    def history(self, code, max_age_hours=20):
        """Daily NAV series for a scheme (oldest first), from the cache or mfapi."""
        code = str(code)
        with self.lock:
            meta = self.db.execute('SELECT * FROM nav_meta WHERE code=?', (code,)).fetchone()
        fresh = meta and (pd.Timestamp.now(tz='UTC') - pd.Timestamp(meta['fetched'])).total_seconds() < max_age_hours * 3600
        if not fresh:
            t0 = time.time()
            try:
                j = json.loads(_get(f'{HIST_URL}/mf/{urllib.parse.quote(code)}').decode('utf-8'))
                data = j.get('data') or []
                pts = []
                for p in data:
                    d = pd.to_datetime(p.get('date'), format='%d-%m-%Y', errors='coerce')
                    try:
                        v = float(p.get('nav'))
                    except (TypeError, ValueError):
                        continue
                    if pd.notna(d) and v > 0:
                        pts.append((code, d.date().isoformat(), v))
                if not pts:
                    raise ValueError('no NAV history returned')
                m = j.get('meta') or {}
                with self.lock:
                    self.db.executemany('INSERT OR REPLACE INTO nav_hist (code, date, nav) VALUES (?,?,?)', pts)
                    ds = sorted(p[1] for p in pts)
                    self.db.execute('INSERT OR REPLACE INTO nav_meta (code, fetched, first, last, n, name, category, house, source) VALUES (?,?,?,?,?,?,?,?,?)',
                                    (code, now(), ds[0], ds[-1], len(pts), m.get('scheme_name'), m.get('scheme_category'), m.get('fund_house'), 'mfapi.in'))
                    self.db.commit()
                self._log('mfapi', code, True, len(pts), ms=int((time.time() - t0) * 1000))
            except Exception as e:
                self._log('mfapi', code, False, error=str(e), ms=int((time.time() - t0) * 1000))
        with self.lock:
            rows = self.db.execute('SELECT date, nav FROM nav_hist WHERE code=? ORDER BY date', (code,)).fetchall()
        if not rows:
            return pd.Series(dtype=float)
        s = pd.Series([r['nav'] for r in rows], index=pd.to_datetime([r['date'] for r in rows]))
        return s[~s.index.duplicated(keep='last')]

    def cross_check(self, code):
        """AMFI's own latest NAV against the history mirror's latest point."""
        a = self.latest(code)
        with self.lock:
            m = self.db.execute('SELECT last FROM nav_meta WHERE code=?', (str(code),)).fetchone()
            h = self.db.execute('SELECT nav FROM nav_hist WHERE code=? AND date=?', (str(code), m['last'])).fetchone() if m else None
        if not a or not m or not h:
            return {'status': 'single source', 'note': 'Only one source had this scheme; no cross-check was possible.'}
        ad = pd.to_datetime(a['date'], format='%d-%b-%Y', errors='coerce')
        hd = pd.Timestamp(m['last'])
        if pd.notna(ad) and ad.normalize() == hd.normalize():
            diff = abs(a['nav'] - h['nav']) / a['nav'] * 100 if a['nav'] else 0
            if diff > 0.5:
                return {'status': 'mismatch', 'note': f'AMFI NAV {a["nav"]} vs history {h["nav"]} for {hd:%d %b %Y} ({diff:.2f}% apart) — the history mirror is not used for this scheme.', 'diff': diff}
            return {'status': 'agree', 'note': f'AMFI and the history mirror agree for {hd:%d %b %Y} (NAV {a["nav"]}).'}
        lag = (ad - hd).days if pd.notna(ad) else None
        return {'status': 'lag', 'note': f'The history mirror ends {hd:%d %b %Y}; AMFI is at {a["date"]}' + (f' ({lag} days later)' if lag is not None else '') + '.', 'lag': lag}

    # ---- prices (indices, stocks, gold ETF) -------------------------------------------------
    def prices(self, symbol, rng='10y', max_age_hours=12):
        with self.lock:
            meta = self.db.execute('SELECT * FROM px_meta WHERE symbol=?', (symbol,)).fetchone()
        fresh = meta and (pd.Timestamp.now(tz='UTC') - pd.Timestamp(meta['fetched'])).total_seconds() < max_age_hours * 3600
        if not fresh:
            t0 = time.time()
            try:
                j = json.loads(_get(f'{MKT_URL}/v8/finance/chart/{urllib.parse.quote(symbol)}?range={rng}&interval=1d').decode('utf-8'))
                r = ((j.get('chart') or {}).get('result') or [None])[0]
                if not r:
                    raise ValueError('no result')
                ts, closes = r.get('timestamp') or [], (((r.get('indicators') or {}).get('quote') or [{}])[0].get('close') or [])
                pts = [(symbol, pd.Timestamp(t, unit='s', tz='UTC').tz_convert('Asia/Kolkata').date().isoformat(), float(c))
                       for t, c in zip(ts, closes) if c is not None]
                m = r.get('meta') or {}
                with self.lock:
                    self.db.executemany('INSERT OR REPLACE INTO px_hist (symbol, date, close) VALUES (?,?,?)', pts)
                    self.db.execute('INSERT OR REPLACE INTO px_meta (symbol, fetched, name, price, time, currency, source) VALUES (?,?,?,?,?,?,?)',
                                    (symbol, now(), m.get('longName') or m.get('shortName') or symbol, m.get('regularMarketPrice'),
                                     pd.Timestamp(m['regularMarketTime'], unit='s', tz='UTC').isoformat() if m.get('regularMarketTime') else None,
                                     m.get('currency'), 'Yahoo Finance'))
                    self.db.commit()
                self._log('yahoo', symbol, True, len(pts), ms=int((time.time() - t0) * 1000))
            except Exception as e:
                self._log('yahoo', symbol, False, error=str(e), ms=int((time.time() - t0) * 1000))
        with self.lock:
            rows = self.db.execute('SELECT date, close FROM px_hist WHERE symbol=? ORDER BY date', (symbol,)).fetchall()
            meta = self.db.execute('SELECT * FROM px_meta WHERE symbol=?', (symbol,)).fetchone()
        s = pd.Series([r['close'] for r in rows], index=pd.to_datetime([r['date'] for r in rows])) if rows else pd.Series(dtype=float)
        return s, (dict(meta) if meta else None)

    def search(self, query, count=6):
        """Listings matching a company name (NSE first), from the price feed's search."""
        t0 = time.time()
        try:
            j = json.loads(_get(f'{MKT_URL}/v1/finance/search?q={urllib.parse.quote(query)}&quotesCount={count}&newsCount=0').decode('utf-8'))
            out = [{'symbol': q.get('symbol'), 'name': q.get('longname') or q.get('shortname') or q.get('symbol'), 'exchange': q.get('exchange'),
                    'sector': q.get('sector') or q.get('sectorDisp'), 'industry': q.get('industry') or q.get('industryDisp'), 'type': q.get('quoteType')}
                   for q in (j.get('quotes') or []) if q.get('symbol')]
            out.sort(key=lambda x: (not str(x['symbol']).endswith('.NS'), not str(x['symbol']).endswith('.BO')))
            self._log('yahoo', 'search:' + query, True, len(out), ms=int((time.time() - t0) * 1000))
            return out
        except Exception as e:
            self._log('yahoo', 'search:' + query, False, error=str(e), ms=int((time.time() - t0) * 1000))
            return []

    def fundamentals(self, symbol):
        """Company figures the feed publishes (valuation, profitability, debt, growth), when it publishes them.
        -> dict or None. The feed's statements are summaries, not filed financial statements."""
        t0 = time.time()
        try:
            j = json.loads(_get(f'{MKT_URL}/v10/finance/quoteSummary/{urllib.parse.quote(symbol)}?modules=financialData,defaultKeyStatistics,summaryDetail,assetProfile').decode('utf-8'))
            r = ((j.get('quoteSummary') or {}).get('result') or [None])[0]
            if not r:
                raise ValueError('no fundamentals')
            v = lambda d, k: ((r.get(d) or {}).get(k) or {}).get('raw') if isinstance((r.get(d) or {}).get(k), dict) else (r.get(d) or {}).get(k)
            out = {'pe': v('summaryDetail', 'trailingPE'), 'pb': v('defaultKeyStatistics', 'priceToBook'), 'market_cap': v('summaryDetail', 'marketCap'),
                   'roe': v('financialData', 'returnOnEquity'), 'debt_to_equity': v('financialData', 'debtToEquity'), 'revenue_growth': v('financialData', 'revenueGrowth'),
                   'earnings_growth': v('financialData', 'earningsGrowth'), 'profit_margin': v('financialData', 'profitMargins'),
                   'operating_cash_flow': v('financialData', 'operatingCashflow'), 'free_cash_flow': v('financialData', 'freeCashflow'),
                   'dividend_yield': v('summaryDetail', 'dividendYield'), 'sector': (r.get('assetProfile') or {}).get('sector'),
                   'industry': (r.get('assetProfile') or {}).get('industry')}
            self._log('yahoo', 'fundamentals:' + symbol, True, 1, ms=int((time.time() - t0) * 1000))
            return out
        except Exception as e:
            self._log('yahoo', 'fundamentals:' + symbol, False, error=str(e), ms=int((time.time() - t0) * 1000))
            return None

    def news(self, query, count=8):
        """Headlines from the feed's search, for sentiment (one input among many)."""
        t0 = time.time()
        try:
            j = json.loads(_get(f'{MKT_URL}/v1/finance/search?q={urllib.parse.quote(query)}&newsCount={count}&quotesCount=0').decode('utf-8'))
            items = [{'title': n.get('title'), 'publisher': n.get('publisher'), 'link': n.get('link'),
                      'time': pd.Timestamp(n['providerPublishTime'], unit='s', tz='UTC').isoformat() if n.get('providerPublishTime') else None}
                     for n in (j.get('news') or []) if n.get('title')]
            self._log('yahoo', 'news:' + query, True, len(items), ms=int((time.time() - t0) * 1000))
            return items
        except Exception as e:
            self._log('yahoo', 'news:' + query, False, error=str(e), ms=int((time.time() - t0) * 1000))
            return []


def _nav_tokens(name):
    drop = {'fund', 'plan', 'option', 'growth', 'the', 'india', 'scheme', 'of', 'mutual', 'mf'}
    return [w for w in re.sub(r'[^a-z0-9]+', ' ', str(name or '').lower().replace('&', ' and ')).split() if w and w not in drop]


def parse_amfi(text):
    rows, category, house = [], '', ''
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        f = line.split(';')
        if len(f) >= 6 and f[0].strip().isdigit():
            try:
                nav = float(f[4])
            except ValueError:
                continue
            rows.append({'code': f[0].strip(), 'isin1': f[1].strip().upper() if f[1].strip() != '-' else '', 'isin2': f[2].strip().upper() if f[2].strip() != '-' else '',
                         'name': f[3].strip(), 'nav': nav, 'date': f[5].strip(), 'category': category, 'house': house})
        elif ';' not in line:
            m = re.match(r'^(open|close|interval)[^()]*\((.*)\)\s*$', line, re.I)
            if m:
                category = m.group(2).strip()
            else:
                house = line
    return rows
