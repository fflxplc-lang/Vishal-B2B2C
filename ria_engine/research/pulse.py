"""Market pulse: the main and sector indices (Yahoo Finance) and the day's FII / DII cash flows (NSE), as Node fetched them.

Nothing is estimated: an index or a flow the feed did not give is shown as not available. NSE's own fields are
"buyValue" / "sellValue" / "netValue"; RIA AI calls them gross purchases / gross sales / net.
"""
import re

from .text import L, num, pct

MAIN = [('NIFTY50', '^NSEI', 'Nifty 50'), ('SENSEX', '^BSESN', 'Sensex'), ('BANKNIFTY', '^NSEBANK', 'Nifty Bank'),
        ('MIDCAP', '^NSEMDCP50', 'Nifty Midcap 50'), ('SMALLCAP', '^CNXSC', 'Nifty Smallcap 100')]
SECTORS = [('IT', '^CNXIT', 'IT'), ('AUTO', '^CNXAUTO', 'Auto'), ('PHARMA', '^CNXPHARMA', 'Pharma'), ('FMCG', '^CNXFMCG', 'FMCG'),
           ('METAL', '^CNXMETAL', 'Metal'), ('REALTY', '^CNXREALTY', 'Realty'), ('ENERGY', '^CNXENERGY', 'Energy'), ('PSUBANK', '^CNXPSUBANK', 'PSU Bank'),
           ('FINSERV', 'NIFTY_FIN_SERVICE.NS', 'Financial Services'), ('MEDIA', '^CNXMEDIA', 'Media'), ('INFRA', '^CNXINFRA', 'Infra')]
ASK = re.compile(r'\b(market\s+(update|pulse|summary|brief|mood|cues|today|aaj|kaisa|kaise|ka haal)|pre[- ]?market|aaj\s+(ka\s+)?market|markets?\s+today|'
                 r'fii|dii|fpi|institutional flows?|sectors?\s+(performance|today|aaj|wise|update)|sectoral|index(es)?\s+(today|update)|'
                 r'(nifty|sensex|bank nifty)\s+(aaj|today|kaisa|kaise|update|level))\b', re.I)


def need():
    out = [{'key': 'IDX:' + k, 'kind': 'quote', 'symbol': s, 'query': None} for k, s, _ in MAIN + SECTORS]
    out.append({'key': 'FIIDII', 'kind': 'fiidii'})
    return out


def _f(v):
    try:
        return float(str(v).replace(',', ''))
    except (TypeError, ValueError):
        return None


def answer(quotes, lang, quote_line):
    T = L[lang]
    hi = lang == 'hi'
    out = ['**📈 %s**' % ('Market Pulse — aaj ka haal' if hi else 'Market Pulse')]
    rows, lines, missing = [], [], []
    first_q = None
    for k, sym, name in MAIN:
        qd = quotes.get('IDX:' + k) or {}
        q = qd.get('quote')
        if not q:
            missing.append(name)
            continue
        first_q = first_q or qd
        r = q.get('returnsPct') or {}
        trend = '—'
        if q.get('price') and q.get('sma200'):
            trend = 'above 200-DMA' if q['price'] > q['sma200'] else 'below 200-DMA'
        rows.append('| %s | %s | %s | %s | %s | %s | %s |' % (name, '{:,.2f}'.format(q['price']) if q.get('price') is not None else '—', pct(q.get('changePct'), 2, True),
                                                           pct(r.get('week'), 1, True), pct(r.get('month'), 1, True), pct(r.get('year'), 1, True), trend))
    if rows:
        out += ['', '| Index | Level | Day | 1W | 1M | 1Y | Trend |', '|---|---|---|---|---|---|---|'] + rows
    secs = []
    for k, sym, name in SECTORS:
        q = (quotes.get('IDX:' + k) or {}).get('quote')
        if q and q.get('changePct') is not None:
            secs.append((name, q['changePct']))
        else:
            missing.append('Nifty ' + name)
    if secs:
        secs.sort(key=lambda x: -x[1])
        up = len([1 for _, c in secs if c > 0])
        lead = ', '.join('%s %s' % (n, pct(c, 2, True)) for n, c in secs[:3])
        lag = ', '.join('%s %s' % (n, pct(c, 2, True)) for n, c in reversed(secs[-3:]))
        out += ['', ('**Sectors aaj** — aage: %s; peeche: %s (%d of %d sectors upar).' if hi else '**Sectors today** — leading: %s; lagging: %s (%d of %d sectors up).') % (lead, lag, up, len(secs))]
    fd = quotes.get('FIIDII') or {}
    flows = []
    for r in fd.get('rows') or []:
        cat = str(r.get('category') or '').strip()
        net = _f(r.get('netValue'))
        if not cat or net is None:
            continue
        flows.append({'cat': cat, 'date': r.get('date') or '', 'gp': _f(r.get('buyValue')), 'gs': _f(r.get('sellValue')), 'net': net})
    if flows:
        out += ['', '**FII / DII cash flows (₹ crore, %s)**' % flows[0]['date'], '| Category | Gross purchases | Gross sales | Net |', '|---|---|---|---|']
        for f in flows:
            out.append('| %s | %s | %s | **%s** |' % (f['cat'], '{:,.2f}'.format(f['gp']) if f['gp'] is not None else '—', '{:,.2f}'.format(f['gs']) if f['gs'] is not None else '—',
                                                   ('+' if f['net'] > 0 else '') + '{:,.2f}'.format(f['net']).replace('-', '−')))
    else:
        out += ['', 'FII / DII cash flows: not available — %s.' % (fd.get('error') or 'the NSE feed did not answer')]
    # the plain-language summary, from the figures above only
    s = []
    n50 = (quotes.get('IDX:NIFTY50') or {}).get('quote')
    if n50 and n50.get('changePct') is not None:
        mv = n50['changePct']
        if hi:
            s.append('Nifty 50 aaj %s %s par (%s).' % ('upar' if mv > 0 else 'neeche' if mv < 0 else 'flat', '{:,.2f}'.format(n50['price']), pct(mv, 2, True)))
        else:
            s.append('Nifty 50 is %s at %s (%s).' % ('up' if mv > 0 else 'down' if mv < 0 else 'flat', '{:,.2f}'.format(n50['price']), pct(mv, 2, True)))
    if secs:
        s.append(('Sabse aage %s, sabse peeche %s.' if hi else 'Strongest sector %s, weakest %s.') % (secs[0][0], secs[-1][0]))
    for f in flows:
        word = 'net inflow' if f['net'] > 0 else 'net outflow'
        s.append('%s: %s of ₹%s cr.' % (f['cat'], word, '{:,.0f}'.format(abs(f['net']))))
    if s:
        out += ['', '**%s** %s' % ('Saar:' if hi else 'In short:', ' '.join(s))]
    if missing:
        out += ['', 'Not available from the feed just now: %s.' % ', '.join(missing)]
    out.append('GIFT Nifty and global cues: not available — no free source is connected.')
    notes = []
    if first_q:
        notes.append(quote_line(first_q))
    if flows:
        notes.append('As of %s · Source: NSE (provisional FII / DII cash-market data)%s' % (flows[0]['date'], ' — last good fetch; NSE did not answer just now' if fd.get('stale') else ''))
    out += [''] + ['_%s_' % n for n in notes if n]
    return out
