"""A local stand-in for AMFI, mfapi.in and Yahoo Finance, for tests.

    python -m ria.tests.mock_market PORT     (serves until killed)

Deterministic: every scheme's NAV history is a seeded random walk built on
an index, with its own extra return, so the "good" and "weak" funds are
known in advance. Schemes (AMFI codes):
  100001 HDFC Mid Cap Fund - Growth Plan                   (strong, mid cap)
  100002 Kotak Mid Cap Fund - Growth                         (peer)
  100003 Invesco India Mid Cap Fund - Growth                 (peer)
  100004 Axis Midcap Fund - Regular Plan - Growth            (weak, peer)
  100005 Motilal Oswal Midcap Fund - Regular Plan - Growth   (peer)
  200001 Nippon India Large Cap Fund - Growth Plan           (strong, large cap)
  200002 Axis Bluechip Fund - Regular Plan - Growth          (weak, large cap)
  200003 ICICI Prudential Large Cap Fund - Growth            (peer)
  200004 HDFC Large Cap Fund - Growth Option                 (peer)
  200005 DSP Large Cap Fund - Regular Plan - Growth          (peer)
  300001 Quant Multi Asset Fund - Growth                     (named not recommended)
  400001 Aditya Birla Sun Life Liquid Fund - Growth          (liquid)
"""
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import pandas as pd

END = pd.Timestamp.today().normalize() - pd.Timedelta(days=1)
while END.weekday() >= 5:
    END -= pd.Timedelta(days=1)
IDX = pd.bdate_range(END - pd.DateOffset(years=11), END)
SCHEMES = [
    ('100001', 'HDFC Mid Cap Fund - Growth Plan', 'Equity Scheme - Mid Cap Fund', 'HDFC Mutual Fund', 'mid', 0.05),
    ('100002', 'Kotak Mid Cap Fund - Growth', 'Equity Scheme - Mid Cap Fund', 'Kotak Mahindra Mutual Fund', 'mid', 0.0),
    ('100003', 'Invesco India Mid Cap Fund - Growth', 'Equity Scheme - Mid Cap Fund', 'Invesco Mutual Fund', 'mid', 0.01),
    ('100004', 'Axis Midcap Fund - Regular Plan - Growth', 'Equity Scheme - Mid Cap Fund', 'Axis Mutual Fund', 'mid', -0.04),
    ('100005', 'Motilal Oswal Midcap Fund - Regular Plan - Growth', 'Equity Scheme - Mid Cap Fund', 'Motilal Oswal Mutual Fund', 'mid', 0.0),
    ('200001', 'Nippon India Large Cap Fund - Growth Plan', 'Equity Scheme - Large Cap Fund', 'Nippon India Mutual Fund', 'large', 0.04),
    ('200002', 'Axis Bluechip Fund - Regular Plan - Growth', 'Equity Scheme - Large Cap Fund', 'Axis Mutual Fund', 'large', -0.05),
    ('200003', 'ICICI Prudential Large Cap Fund - Growth', 'Equity Scheme - Large Cap Fund', 'ICICI Prudential Mutual Fund', 'large', 0.01),
    ('200004', 'HDFC Large Cap Fund - Growth Option', 'Equity Scheme - Large Cap Fund', 'HDFC Mutual Fund', 'large', 0.0),
    ('200005', 'DSP Large Cap Fund - Regular Plan - Growth', 'Equity Scheme - Large Cap Fund', 'DSP Mutual Fund', 'large', -0.01),
    ('300001', 'Quant Multi Asset Fund - Growth', 'Hybrid Scheme - Multi Asset Allocation', 'Quant Mutual Fund', 'large', -0.03),
    ('400001', 'Aditya Birla Sun Life Liquid Fund - Growth', 'Debt Scheme - Liquid Fund', 'Aditya Birla Sun Life Mutual Fund', 'liquid', 0.0),
]
_r = {'large': np.random.default_rng(1).normal(0.11 / 252, 0.16 / np.sqrt(252), len(IDX)),
      'mid': np.random.default_rng(2).normal(0.14 / 252, 0.20 / np.sqrt(252), len(IDX))}
_r['small'] = _r['mid'] * 1.1
INDEX = {'^NSEI': ('NIFTY 50', _r['large']), '^CRSLDX': ('NIFTY 500', _r['large'] * 0.6 + _r['mid'] * 0.4),
         '^NSEMDCP50': ('NIFTY Midcap 50', _r['mid']), '^BSESN': ('S&P BSE SENSEX', _r['large'] * 0.98),
         '^NSEBANK': ('NIFTY Bank', _r['large'] * 1.1), 'GOLDBEES.NS': ('Nippon India ETF Gold BeES', np.random.default_rng(5).normal(0.08 / 252, 0.13 / np.sqrt(252), len(IDX))),
         'INR=X': ('USD/INR', np.random.default_rng(6).normal(0.03 / 252, 0.05 / np.sqrt(252), len(IDX))),
         'HDFCBANK.NS': ('HDFC Bank Limited', _r['large'] * 1.05 + np.random.default_rng(7).normal(0.02 / 252, 0.1 / np.sqrt(252), len(IDX)))}
for _i, (_s, _n) in enumerate([('^CNXIT', 'NIFTY IT'), ('^CNXAUTO', 'NIFTY Auto'), ('^CNXFMCG', 'NIFTY FMCG'), ('^CNXPHARMA', 'NIFTY Pharma'), ('^CNXMETAL', 'NIFTY Metal'),
                                ('^CNXREALTY', 'NIFTY Realty'), ('^CNXENERGY', 'NIFTY Energy'), ('^CNXINFRA', 'NIFTY Infra'), ('^CNXPSUBANK', 'NIFTY PSU Bank'),
                                ('^GSPC', 'S&P 500'), ('^IXIC', 'Nasdaq'), ('^FTSE', 'FTSE 100'), ('^N225', 'Nikkei 225'), ('^HSI', 'Hang Seng'), ('CL=F', 'Crude oil'),
                                ('GC=F', 'Gold'), ('DX-Y.NYB', 'US dollar index')]):
    INDEX[_s] = (_n, np.random.default_rng(100 + _i).normal((0.04 + 0.01 * _i) / 252, 0.18 / np.sqrt(252), len(IDX)))


def series(code):
    for i, (c, name, cat, house, base, extra) in enumerate(SCHEMES):
        if c == code:
            if base == 'liquid':
                r = np.full(len(IDX), 0.065 / 252) + np.random.default_rng(50 + i).normal(0, 0.0003, len(IDX))
            else:
                r = 0.95 * _r[base] + np.random.default_rng(10 + i).normal(extra / 252, 0.04 / np.sqrt(252), len(IDX))
            return pd.Series(100 * np.exp(np.cumsum(r)), index=IDX)
    return None


def index_series(sym):
    if sym not in INDEX:
        return None, None
    name, r = INDEX[sym]
    return name, pd.Series(10000 * np.exp(np.cumsum(r)), index=IDX)


def nav_all():
    lines = ['Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date', '']
    cats = {}
    for s in SCHEMES:
        cats.setdefault(s[2], []).append(s)
    for cat, ss in cats.items():
        lines.append(f'Open Ended Schemes({cat})')
        lines.append('')
        for c, name, _, house, _, _ in ss:
            lines.append(house)
            v = series(c)
            lines.append(f'{c};INF{c}01;-;{name};{v.iloc[-1]:.4f};{END:%d-%b-%Y}')
    return '\r\n'.join(lines)


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, body, ctype='application/json'):
        data = body.encode() if isinstance(body, str) else body
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        p = self.path
        if p.endswith('NAVAll.txt'):
            return self._send(nav_all(), 'text/plain')
        if p.startswith('/mf/'):
            code = p.split('/')[2].split('?')[0]
            s = series(code)
            meta = next(({'scheme_name': x[1], 'scheme_category': x[2], 'fund_house': x[3]} for x in SCHEMES if x[0] == code), {})
            data = [] if s is None else [{'date': d.strftime('%d-%m-%Y'), 'nav': f'{v:.4f}'} for d, v in zip(s.index[::-1], s.values[::-1])]
            return self._send(json.dumps({'meta': meta, 'data': data, 'status': 'SUCCESS'}))
        if p.startswith('/v8/finance/chart/'):
            sym = __import__('urllib.parse').parse.unquote(p.split('/')[4].split('?')[0])
            name, s = index_series(sym)
            if s is None:
                return self._send(json.dumps({'chart': {'result': None}}))
            ts = [int(d.timestamp()) + 36000 for d in s.index]
            return self._send(json.dumps({'chart': {'result': [{'meta': {'symbol': sym, 'longName': name, 'regularMarketPrice': float(s.iloc[-1]),
                                                                          'regularMarketTime': ts[-1], 'currency': 'INR'},
                                                                 'timestamp': ts, 'indicators': {'quote': [{'close': [float(v) for v in s.values]}]}}]}}))
        if p.startswith('/v10/finance/quoteSummary/HDFCBANK.NS'):
            raw = lambda v: {'raw': v, 'fmt': str(v)}
            return self._send(json.dumps({'quoteSummary': {'result': [{'summaryDetail': {'trailingPE': raw(18.4), 'marketCap': raw(1.25e13), 'dividendYield': raw(0.011)},
                                                                       'defaultKeyStatistics': {'priceToBook': raw(2.6)},
                                                                       'financialData': {'returnOnEquity': raw(0.162), 'debtToEquity': raw(95.0), 'revenueGrowth': raw(0.14),
                                                                                         'earningsGrowth': raw(0.12), 'profitMargins': raw(0.24), 'freeCashflow': raw(2.1e11)},
                                                                       'assetProfile': {'sector': 'Financial Services', 'industry': 'Banks—Regional'}}]}}))
        if p.startswith('/v10/finance/quoteSummary/'):
            return self._send(json.dumps({'quoteSummary': {'result': None, 'error': {'code': 'Not Found'}}}))
        if p.startswith('/v1/finance/search') and 'quotesCount=0' not in p:
            q = __import__('urllib.parse').parse.unquote(p.split('q=')[1].split('&')[0]).lower()
            quotes = [{'symbol': 'HDFCBANK.NS', 'longname': 'HDFC Bank Limited', 'exchange': 'NSI', 'quoteType': 'EQUITY', 'sector': 'Financial Services',
                       'industry': 'Banks—Regional'}] if 'hdfc' in q else []
            return self._send(json.dumps({'quotes': quotes, 'news': []}))
        if p.startswith('/v1/finance/search'):
            return self._send(json.dumps({'news': [{'title': 'Nifty hits record high as investors cheer strong earnings', 'publisher': 'Mock Wire', 'providerPublishTime': int(END.timestamp())},
                                                   {'title': 'Markets slip on weak global cues and FII selling', 'publisher': 'Mock Wire', 'providerPublishTime': int(END.timestamp())},
                                                   {'title': 'RBI keeps repo rate unchanged', 'publisher': 'Mock Wire', 'providerPublishTime': int(END.timestamp())}]}))
        self.send_response(404)
        self.end_headers()


def start(port=0):
    srv = ThreadingHTTPServer(('127.0.0.1', port), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f'http://127.0.0.1:{srv.server_address[1]}'


if __name__ == '__main__':
    # One process, any number of ports (the CRM's NAV, market and NAV-history URLs).
    ports = [int(x) for x in sys.argv[1:]] or [0]
    servers = [ThreadingHTTPServer(('127.0.0.1', p), H) for p in ports]
    for s in servers[1:]:
        threading.Thread(target=s.serve_forever, daemon=True).start()
    print(json.dumps({'mock': 'ready', 'ports': [s.server_address[1] for s in servers]}), flush=True)
    servers[0].serve_forever()
