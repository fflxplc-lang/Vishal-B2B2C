"""The written research answers. Every figure comes from data.py's sources and carries its "As of … · Source: …" line.

Signals for research: Accumulate / Watch / Avoid fresh exposure. For a holding the client already has:
Hold / Reduce / Switch / Review. Never the words for placing orders; always the governance line.
"""
import datetime

from .. import analysis as an
from . import data as D
from . import mf as MF
from . import technicals as TX
from .text import GOVERNANCE, L, crore, money, num, pct, tidy


def ist(iso):
    try:
        t = datetime.datetime.fromisoformat(str(iso).replace('Z', '+00:00'))
        t = t + datetime.timedelta(hours=5, minutes=30)
        return t.strftime('%d-%b-%Y %H:%M IST')
    except (TypeError, ValueError):
        return str(iso or '')


def quote_line(qd):
    """'As of 01-Dec-2026 15:30 IST · Source: Yahoo Finance' (or '… (last fetch — the live feed did not answer)')."""
    if not qd or not qd.get('quote'):
        return ''
    s = 'As of %s · Source: %s' % (ist(qd['quote'].get('time')), qd.get('source') or 'live feed')
    return s + (' — last good fetch; the live feed did not answer just now' if qd.get('stale') else '')


# ---------------------------------------------------------------------------
# signals
# ---------------------------------------------------------------------------

def research_signal(row, sc, quote):
    """Accumulate / Watch / Avoid fresh exposure, and why."""
    if row and D.DISTRESS.search(str(row.get('status') or '')):
        return 'Avoid fresh exposure', 'status in the sheet: %s' % row.get('status')
    c = sc.get('composite')
    q = (quote or {}).get('quote') or {}
    below200 = q.get('price') is not None and q.get('sma200') and q['price'] < q['sma200']
    if c is None:
        return 'Watch', 'not in the firm’s Trendlyne sheet — technicals only, no fundamental score'
    if c >= 7.5 and not below200:
        return 'Accumulate', 'composite %s (strong on the firm’s scores)%s' % (num(c, 2), '' if q.get('price') is None else ' and the price holds above its 200-day average')
    if c < 4.5:
        return 'Avoid fresh exposure', 'composite %s — weak on the firm’s scores' % num(c, 2)
    return 'Watch', 'composite %s%s' % (num(c, 2), ' and the price is below its 200-day average' if below200 and c >= 7.5 else ' — sound but not compelling')


def holding_signal(h, row, sc, sheet):
    """Hold / Reduce / Switch / Review for a stock the client holds."""
    c = sc.get('composite')
    if h['weight'] > 25:
        return 'Reduce', '%s%% of the portfolio — above the 25%% single-position cap; trim toward 10%%.' % num(h['weight'])
    if row and D.DISTRESS.search(str(row.get('status') or '')):
        return 'Review', 'distressed (%s) — review for exit with the client.' % row.get('status')
    if c is not None and c < 4.5:
        peer = best_peer(row, sheet) if row else None
        if peer:
            return 'Switch', 'composite %s — weak; switch toward %s (composite %s) in the same industry.' % (num(c, 2), peer[0].get('name'), num(peer[1], 2))
        return 'Review', 'composite %s — weak on the firm’s scores.' % num(c, 2)
    if h['weight'] > 10 and (c is None or c < 7.5):
        return 'Reduce', '%s%% of the portfolio in one stock — trim toward 10%%.' % num(h['weight'])
    return 'Hold', 'within limits%s.' % ('' if c is None else ', composite %s' % num(c, 2))


def best_peer(row, sheet):
    best = None
    for p in sheet.peers(row):
        c = D.scores(p)['composite']
        if c is not None and c >= 7 and (best is None or c > best[1]):
            best = (p, c)
    return best


# ---------------------------------------------------------------------------
# client impact
# ---------------------------------------------------------------------------

def holding_of(ent, ctx):
    """The client's holding of this stock / fund, with its weight — from the uploaded statement or the CRM."""
    hs = ctx.get('holdings') or []
    total = sum(h['value'] for h in hs) or 0
    if not hs or not total:
        return None
    isin = (ent.get('row') or {}).get('isin') if ent['kind'] == 'stock' else None
    name = ent.get('label') or ''
    nt = set(D.toks(name))
    for h in hs:
        if isin and h.get('isin') and h['isin'].upper() == isin.upper():
            return dict(h, weight=h['value'] / total * 100, total=total)
    for h in hs:
        ht = set(D.toks(h.get('name')))
        if ht and nt and (len(ht & nt) / len(ht | nt) >= 0.6 or (len(nt) >= 1 and nt <= ht)):
            return dict(h, weight=h['value'] / total * 100, total=total)
    return None


def impact_lines(ent, ctx, sheet, lang):
    if not ctx.get('holdings'):
        return [], None
    who = ctx.get('who') or 'the client'
    h = holding_of(ent, ctx)
    out = []
    if not h:
        out.append(('%s does not hold %s.' if lang == 'en' else '%s ke paas %s nahi hai.') % (who, ent['label']))
        return out, None
    row = ent.get('row') if ent['kind'] == 'stock' else None
    sc = D.scores(row)
    gain = ''
    if h.get('pnl') is not None:
        gain = ', gain %s%s' % (money(h['pnl']), (' (%s)' % pct(h.get('pnl_pct'), 1, True)) if h.get('pnl_pct') is not None else '')
    out.append('%s holds %s worth %s — %s%% of the portfolio%s.' % (who, ent['label'], money(h['value']), num(h['weight']), gain))
    if ctx.get('risk'):
        out.append('Risk profile: %s.' % ctx['risk'])
    if row and (row.get('sector') or row.get('industry')):
        key = row.get('industry') or row.get('sector')
        same = []
        for o in ctx['holdings']:
            if o is h or D.toks(o.get('name')) == D.toks(h.get('name')):
                continue
            r2 = sheet.find(o.get('isin') or o.get('name'))
            if r2 and (r2.get('industry') or r2.get('sector')) == key:
                same.append(o)
        if same:
            v = sum(o['value'] for o in same) + h['value']
            out.append('Overlap: %d other holding(s) in %s — %s together (%s%% of the portfolio).' % (len(same), key, money(v), num(v / h['total'] * 100)))
    act, why = holding_signal(h, row, sc, sheet) if ent['kind'] == 'stock' else fund_holding_signal(ent, h)
    out.append('**%s** — %s' % (act, why))
    return out, act


def fund_holding_signal(ent, h):
    f = ent.get('fund')
    if h['weight'] > 25:
        return 'Reduce', '%s%% of the portfolio in one fund — above the 25%% cap.' % num(h['weight'])
    if not f:
        return 'Review', 'not in the firm’s quartile sheet.'
    rec = f['rec']
    if rec['bottom3'] >= 2 and f['peer']:
        return 'Switch', 'bottom quartile in %d of the last 3 years; switch toward %s.' % (rec['bottom3'], f['peer'][0]['name'])
    if rec['good5'] >= 4 and rec['latest'] != 4:
        return 'Hold', 'Top / Upper Mid in %d of the last 5 years.' % rec['good5']
    return 'Review', 'a mixed quartile record (%s).' % rec['text']


# ---------------------------------------------------------------------------
# A. single stock deep-dive
# ---------------------------------------------------------------------------

def deepdive(ent, qd, sheet, ctx, lang):
    T = L[lang]
    row, q = ent.get('row'), (qd or {}).get('quote')
    sc = D.scores(row)
    name = (row or {}).get('name') or (q or {}).get('name') or ent['label']
    code = (row or {}).get('nse') or ((q or {}).get('symbol') or '').replace('.NS', '').replace('.BO', '')
    sector = ' · '.join(x for x in [(row or {}).get('sector'), (row or {}).get('industry')] if x)
    out = ['**🔎 %s%s**%s' % (name, (' (%s)' % code) if code and code.upper() not in name.upper() else '', (' — ' + sector) if sector else '')]
    bull, risk = [], []
    # price & trend
    if q:
        r = q.get('returnsPct') or {}
        bits = ['%s (%s %s)' % (money(q.get('price')) if q.get('price') and q['price'] >= 100 else '₹%s' % num(q.get('price'), 2), pct(q.get('changePct'), 2, True), T['today']),
                '1W %s' % pct(r.get('week'), 1, True), '1M %s' % pct(r.get('month'), 1, True), '1Y %s' % pct(r.get('year'), 1, True)]
        if q.get('fromHigh52Pct') is not None:
            bits.append('%s %s (₹%s) · 52W low ₹%s' % (pct(abs(q['fromHigh52Pct']), 1), T['below_high'], num(q.get('high52'), 2), num(q.get('low52'), 2)))
        out += ['', '**%s** — %s' % (T['price'], ' · '.join(bits))]
        if q.get('trend'):
            out.append('Trend: %s (50-DMA ₹%s, 200-DMA ₹%s).' % (q['trend'], num(q.get('sma50'), 2), num(q.get('sma200'), 2)))
        out.append('_%s_' % quote_line(qd))
    else:
        out += ['', '**%s** — %s.' % (T['price'], T['nofetch'] + ((' (' + qd['error'] + ')') if qd and qd.get('error') else ''))]
    # 1–5: the technical & intraday trade setup, from the candles (advisor chat only; the client PDFs never carry it)
    setup, _ = TX.section(qd, lang, quote_line(qd)) if q else ([], None)
    if setup:
        out += setup + ['', '**%s**' % TX.W[lang if lang in TX.W else 'en']['rest']]
    # fundamentals & valuation
    if row:
        f = [x for x in [
            row.get('mcap') is not None and 'Market cap %s' % crore(row['mcap']),
            row.get('roe') is not None and 'RoE %s' % pct(row['roe']),
            row.get('roce') is not None and 'ROCE %s' % pct(row['roce']),
            row.get('roa') is not None and 'RoA %s' % pct(row['roa']),
            row.get('de') is not None and 'D/E %s' % num(row['de'], 2),
            row.get('opm') is not None and 'OPM %s' % pct(row['opm']),
            row.get('divYield') is not None and 'Dividend yield %s' % pct(row['divYield']),
            row.get('piotroski') is not None and 'Piotroski %s/9' % num(row['piotroski'], 0)] if x]
        hold = [x for x in [
            row.get('promoter') is not None and 'Promoter %s%s' % (pct(row['promoter']), (' (%s QoQ)' % pct(row['promoterChg'], 2, True)) if row.get('promoterChg') is not None else ''),
            row.get('fii') is not None and 'FII %s%s' % (pct(row['fii']), (' (%s QoQ)' % pct(row['fiiChg'], 2, True)) if row.get('fiiChg') is not None else ''),
            row.get('dii') is not None and 'DII %s%s' % (pct(row['dii']), (' (%s QoQ)' % pct(row['diiChg'], 2, True)) if row.get('diiChg') is not None else ''),
            row.get('pledge') is not None and 'Pledge %s' % pct(row['pledge'])] if x]
        qtr = [x for x in [
            row.get('revGrowth') is not None and 'Revenue %s YoY' % pct(row['revGrowth'], 1, True),
            row.get('patGrowth') is not None and 'PAT %s YoY' % pct(row['patGrowth'], 1, True)] if x]
        out += ['', '**%s** — %s' % (T['fund'], ' · '.join(f) or 'no fundamentals in the sheet')]
        if hold:
            out.append('Shareholding: ' + ' · '.join(hold))
        if qtr:
            out.append('Latest quarter: ' + ' · '.join(qtr))
        peers = sheet.peers(row)
        if peers:
            mpe, mpb, mroe = D.median([p.get('pe') for p in peers if (p.get('pe') or 0) > 0]), D.median([p.get('pb') for p in peers]), D.median([p.get('roe') for p in peers])
            pv = []
            if row.get('pe') and mpe:
                prem = (row['pe'] / mpe - 1) * 100
                pv.append('P/E %s vs peer median %s (%s)' % (num(row['pe']), num(mpe), ('%s premium' % pct(prem, 0)) if prem >= 0 else ('%s discount' % pct(-prem, 0))))
                if prem > 30:
                    risk.append('Rich valuation: P/E %s premium to %d %s peers.' % (pct(prem, 0), len(peers), row.get('industry') or row.get('sector')))
                elif prem < -15:
                    bull.append('Cheaper than peers: P/E %s below the peer median.' % pct(-prem, 0))
            if row.get('pb') and mpb:
                pv.append('P/B %s vs %s' % (num(row['pb']), num(mpb)))
            if row.get('roe') is not None and mroe is not None:
                pv.append('RoE %s vs %s' % (pct(row['roe']), pct(mroe)))
            out.append('**%s** — %s (%d peers in %s).' % (T['peers'], ' · '.join(pv) or 'peers have no comparable ratios', len(peers), row.get('industry') or row.get('sector')))
        elif row.get('pe'):
            out.append('**%s** — P/E %s; no peers of the same industry in the sheet to compare with.' % (T['peers'], num(row['pe'])))
        out.append('_%s_' % sheet.source())
        if (row.get('roe') or 0) >= 18:
            bull.append('High return on equity (RoE %s).' % pct(row['roe']))
        elif row.get('roe') is not None and row['roe'] < 8:
            risk.append('Low return on equity (RoE %s).' % pct(row['roe']))
        if row.get('de') is not None and row['de'] <= 0.3:
            bull.append('Nearly debt-free (D/E %s).' % num(row['de'], 2))
        elif (row.get('de') or 0) > 1:
            risk.append('Leverage: D/E %s.' % num(row['de'], 2))
        if (row.get('pledge') or 0) > 5:
            risk.append('Promoter pledge %s.' % pct(row['pledge']))
        for k, lab in (('promoterChg', 'Promoter'), ('fiiChg', 'FII')):
            if row.get(k) is not None and row[k] > 0:
                bull.append('%s holding up %s QoQ.' % (lab, pct(row[k], 2)))
            elif row.get(k) is not None and row[k] < 0:
                risk.append('%s holding down %s QoQ.' % (lab, pct(-row[k], 2)))
        if (row.get('patGrowth') or 0) >= 15:
            bull.append('Profit growth %s YoY in the latest quarter.' % pct(row['patGrowth'], 1, True))
        elif row.get('patGrowth') is not None and row['patGrowth'] < 0:
            risk.append('Profit down %s YoY in the latest quarter.' % pct(-row['patGrowth'], 1))
        if D.DISTRESS.search(str(row.get('status') or '')):
            risk.insert(0, 'Distressed: %s.' % row['status'])
    else:
        out += ['', '**%s** — %s: no fundamentals, valuation or scores for it.' % (T['fund'], name + ' is ' + T['notin'])]
    # technical setup
    if q:
        t = q.get('technical') or {}
        tl = []
        if q.get('rsi14') is not None:
            tl.append('RSI(14) %s%s' % (num(q['rsi14']), ' — overbought' if q['rsi14'] > 70 else ' — oversold' if q['rsi14'] < 30 else ''))
        if (t.get('macd') or {}).get('state'):
            tl.append('MACD ' + t['macd']['state'])
        if (t.get('trendStrength') or {}).get('reading'):
            tl.append('ADX %s (%s)' % (num(t['trendStrength'].get('adx'), 0), t['trendStrength']['reading']))
        lv = t.get('levels') or {}
        if lv.get('low20') is not None:
            tl.append('support ₹%s / resistance ₹%s (20-day)' % (num(lv['low20'], 2), num(lv.get('high20'), 2)))
        if t.get('volumeVsAvg20') is not None:
            tl.append('volume %s× its 20-day average%s' % (num(t['volumeVsAvg20'], 2), ' — a spike' if t['volumeVsAvg20'] >= 1.5 else ''))
        if t.get('crossLast30'):
            tl.append(t['crossLast30'])
        if tl and not setup:
            out.append('**%s** — %s.' % (L[lang]['tech'], '; '.join(tl)))
        if q.get('price') and q.get('sma200'):
            (bull if q['price'] > q['sma200'] else risk).append('Price %s its 200-day average (₹%s).' % ('above' if q['price'] > q['sma200'] else 'below', num(q['sma200'], 2)))
        if q.get('rsi14') is not None and q['rsi14'] > 70:
            risk.append('Overbought on RSI (%s).' % num(q['rsi14']))
        if q.get('fromHigh52Pct') is not None and q['fromHigh52Pct'] <= -30:
            risk.append('Deep drawdown: %s below the 52-week high.' % pct(-q['fromHigh52Pct'], 0))
        if t.get('volatilityPct') and t['volatilityPct'] > 40:
            risk.append('High volatility (%s annualised).' % pct(t['volatilityPct'], 0))
    out += ['', '**%s**' % T['bull']] + ['- ' + b for b in (bull or ['No clear positive trigger in the data.'])]
    out += ['**%s**' % T['risk']] + ['- ' + r for r in (risk or ['No clear risk flag in the data.'])]
    if row:
        out += ['', '| %s | Durability (30%%) | Quality (30%%) | Valuation (20%%) | Technical (20%%) | Composite |' % T['scores'], '|---|---|---|---|---|---|',
                '| %s | %s | %s | %s | %s | **%s**%s |' % (code or name, num(sc['d']), num(sc['q']), num(sc['v']), num(sc['t']), num(sc['composite'], 2), ' (partial)' if sc['partial'] else '')]
    imp, held = impact_lines(ent, ctx, sheet, lang)
    if imp:
        out += ['', '**%s**' % T['client']] + ['- ' + x for x in imp]
    sig, why = research_signal(row, sc, qd)
    out += ['', '**%s: %s** — %s.' % (T['signal'], sig, why)]
    if setup:
        out += TX.footer(lang)
    return out, {'setup': bool(setup), 'signal': sig, 'held': held, 'code': code, 'name': name, 'peer': (best_peer(row, sheet) or [None])[0] if row else None}


# ---------------------------------------------------------------------------
# B. head-to-head
# ---------------------------------------------------------------------------

def compare(ents, quotes, sheet, ctx, lang):
    T = L[lang]
    stocks = [e for e in ents if e['kind'] == 'stock']
    funds = [e for e in ents if e['kind'] == 'fund']
    out = ['**⚖️ %s — %s**' % (T['cmp'], ' vs '.join(e['label'] for e in ents))]
    notes = []
    if stocks:
        cols = [e['label'] for e in stocks]
        rows = []

        def q(e):
            return ((quotes.get(e['key']) or {}).get('quote')) or {}

        def r(e):
            return e.get('row') or {}
        scs = {e['key']: D.scores(e.get('row')) for e in stocks}
        spec = [('LTP', lambda e: ('₹%s' % num(q(e).get('price'), 2)) if q(e).get('price') is not None else '—'),
                ('1D', lambda e: pct(q(e).get('changePct'), 2, True)), ('1M', lambda e: pct((q(e).get('returnsPct') or {}).get('month'), 1, True)),
                ('1Y', lambda e: pct((q(e).get('returnsPct') or {}).get('year'), 1, True)),
                ('From 52W high', lambda e: pct(q(e).get('fromHigh52Pct'), 1)), ('RSI(14)', lambda e: num(q(e).get('rsi14'))),
                ('vs 200-DMA', lambda e: '—' if not q(e).get('sma200') else ('above' if q(e)['price'] > q(e)['sma200'] else 'below')),
                ('Market cap', lambda e: crore(r(e).get('mcap'))), ('P/E', lambda e: num(r(e).get('pe'))), ('P/B', lambda e: num(r(e).get('pb'))),
                ('RoE', lambda e: pct(r(e).get('roe'))), ('D/E', lambda e: num(r(e).get('de'), 2)), ('Piotroski', lambda e: num(r(e).get('piotroski'), 0)),
                ('Durability', lambda e: num(scs[e['key']]['d'])), ('Quality', lambda e: num(scs[e['key']]['q'])), ('Valuation', lambda e: num(scs[e['key']]['v'])),
                ('Technical', lambda e: num(scs[e['key']]['t'])), ('Composite', lambda e: '**%s**' % num(scs[e['key']]['composite'], 2)),
                ('Signal', lambda e: research_signal(e.get('row'), scs[e['key']], quotes.get(e['key']))[0])]
        out += ['', '| Metric | ' + ' | '.join(cols) + ' |', '|---' * (len(cols) + 1) + '|']
        for lab, f in spec:
            vals = [f(e) for e in stocks]
            if all(v in ('—', '**—**') for v in vals):
                continue
            out.append('| %s | %s |' % (lab, ' | '.join(vals)))
        wins = []
        def best(key_fn, low=False, label=''):
            vals = [(key_fn(e), e) for e in stocks if key_fn(e) is not None]
            if len(vals) < 2:
                return
            v = min(vals, key=lambda x: x[0]) if low else max(vals, key=lambda x: x[0])
            wins.append('%s: %s' % (label, v[1]['label']))
        best(lambda e: scs[e['key']]['composite'], label='firm composite')
        best(lambda e: r(e).get('pe') if (r(e).get('pe') or 0) > 0 else None, low=True, label='valuation (lower P/E)')
        best(lambda e: r(e).get('roe'), label='quality (RoE)')
        best(lambda e: (q(e).get('returnsPct') or {}).get('year'), label='1-year momentum')
        if wins:
            out.append('**%s** — %s.' % (T['better'], '; '.join(wins)))
        srcs = sorted({quote_line(quotes.get(e['key'])) for e in stocks if quote_line(quotes.get(e['key']))})
        missing = [e['label'] for e in stocks if not q(e)]
        notes += srcs + ([sheet.source()] if any(e.get('row') for e in stocks) else [])
        if missing:
            notes.append('%s: %s' % (T['nofetch'], ', '.join(missing)))
        nots = [e['label'] for e in stocks if not e.get('row')]
        if nots:
            notes.append('%s — %s.' % (', '.join(nots), T['notin']))
    if funds:
        cols = [e['label'] for e in funds]
        out += ['', '| Fund | ' + ' | '.join(cols) + ' |', '|---' * (len(cols) + 1) + '|']

        def fx(e, k):
            f = e.get('fund')
            if not f:
                return '—'
            rec = f['rec']
            cn = rec.get('counts') or {}
            return {'cat': f['cat'] or '—', 'rec': rec.get('text_full') or rec['text'], 'good': '%d of 5' % rec['good5'], 'bottom': '%d of 3' % rec['bottom3'],
                    'all': ('Top %d · Upper Mid %d · Lower Mid %d · Bottom %d (of %d)' % (cn.get('Top', 0), cn.get('Upper Mid', 0), cn.get('Lower Mid', 0), cn.get('Bottom', 0), rec['ranked'])) if cn else '—',
                    'group': ('%d schemes' % rec['peers']) if rec.get('peers') else '—',
                    'aum': '₹%s Cr' % '{:,.0f}'.format(f['row']['aum']) if f['row'].get('aum') else '—',
                    'verdict': verdict_of(e)[0], 'peer': (f['peer'][0]['name'] if f['peer'] else '—'),
                    'suits': '; '.join(D.in_basket(f['row']['name'])[:3]) or 'not in the firm’s basket'}[k]
        span = next((e['fund']['rec'].get('span') for e in funds if e.get('fund') and e['fund']['rec'].get('span')), '')
        for lab, k in (('Category', 'cat'), ('Peer group', 'group'), ('Quartile record (last 5)', 'rec'), ('Top / Upper Mid', 'good'), ('Bottom quartile (last 3)', 'bottom'),
                       ('All ranked years (%s)' % span if span else 'All ranked years', 'all'),
                       ('AUM', 'aum'), ('Firm verdict', 'verdict'), ('Best peer in category', 'peer'), ('In the firm’s basket for', 'suits')):
            out.append('| %s | %s |' % (lab, ' | '.join(fx(e, k) for e in funds)))
        mets = {e['key']: MF.metrics((quotes.get(e['key']) or {}).get('history')) for e in funds}
        navs = {e['key']: ((quotes.get(e['key']) or {}).get('nav') or {}) for e in funds}
        if any(navs.values()) or any(mets.values()):
            out.append('| Latest NAV | %s |' % ' | '.join(('₹%s (%s)' % (num(navs[e['key']].get('nav'), 4), navs[e['key']].get('date', ''))) if navs[e['key']].get('nav') is not None else '—' for e in funds))
            for n in (1, 3, 5):
                out.append('| %dY CAGR | %s |' % (n, ' | '.join(MF.fmt_cagr(mets[e['key']]['cagr'].get(n)) if mets[e['key']] else '—' for e in funds)))
            out.append('| Max drawdown | %s |' % ' | '.join(('%s (%s)' % (pct(mets[e['key']]['dd']['pct'], 1), mets[e['key']]['dd']['window'])) if mets[e['key']] else '—' for e in funds))
            for e in funds:
                fd = quotes.get(e['key']) or {}
                if fd.get('error') and not fd.get('nav'):
                    notes.append('%s: %s' % (e['label'], fd['error']))
            notes += sorted({MF.source_line(quotes.get(e['key'])) for e in funds if MF.source_line(quotes.get(e['key']))})
        else:
            notes.append('NAV and returns could not be fetched just now — compare on the firm’s quartile record.')
        notes += sorted({e['fund']['source'] for e in funds if e.get('fund')})
        nots = [e['label'] for e in funds if not e.get('fund')]
        if nots:
            notes.append('%s — not in the firm’s quartile sheet.' % ', '.join(nots))
    for e in ents:
        imp, _ = impact_lines(e, ctx, sheet, lang)
        if imp and ctx.get('holdings') and holding_of(e, ctx):
            out += ['', '**%s — %s**' % (T['client'], e['label'])] + ['- ' + x for x in imp]
    out += [''] + ['_%s_' % n for n in notes if n]
    return out


def fund_deepdive(ent, fd, peer, peer_fd, ctx, sheet, lang):
    """One fund: its NAV and returns, the quartile record and verdict, the best peer beside it, the basket, the client."""
    T = L[lang]
    f = ent.get('fund')
    if not f:
        return ['**🔎 %s** — not in the firm’s quartile sheet, so there is no record or verdict for it.' % ent['label']], {'signal': 'Watch'}
    r, rec = f['row'], f['rec']
    out = ['**🔎 %s** — %s' % (r['name'], f['cat'] or 'category not known')]
    m = MF.metrics((fd or {}).get('history'))
    nav = (fd or {}).get('nav') or {}
    if nav.get('nav') is not None or m:
        cols = [r['name']] + ([peer['label'] + ' (best peer)'] if peer else [])
        pm = MF.metrics((peer_fd or {}).get('history')) if peer else None
        pnav = ((peer_fd or {}).get('nav') or {}) if peer else {}
        out += ['', '| %s | %s |' % ('Returns' if lang == 'en' else 'Returns', ' | '.join(cols)), '|---' * (len(cols) + 1) + '|']
        row = lambda lab, a, b: out.append('| %s | %s |' % (lab, ' | '.join([a] + ([b] if peer else []))))
        row('Latest NAV', ('₹%s (%s)' % (num(nav.get('nav'), 4), nav.get('date', ''))) if nav.get('nav') is not None else '—',
            ('₹%s (%s)' % (num(pnav.get('nav'), 4), pnav.get('date', ''))) if pnav.get('nav') is not None else '—')
        for n in (1, 3, 5):
            row('%dY CAGR' % n, MF.fmt_cagr(m['cagr'].get(n)) if m else '—', MF.fmt_cagr(pm['cagr'].get(n)) if pm else '—')
        row('Max drawdown', ('%s (%s)' % (pct(m['dd']['pct'], 1), m['dd']['window'])) if m else '—', ('%s (%s)' % (pct(pm['dd']['pct'], 1), pm['dd']['window'])) if pm else '—')
        if m and m['dd'].get('peak'):
            out.append('Deepest fall: %s from its peak on %s to %s.' % (pct(-m['dd']['pct'], 1), m['dd']['peak'].strftime('%d-%b-%Y'), m['dd']['trough'].strftime('%d-%b-%Y')))
        out.append('_%s_' % MF.source_line(fd))
        if peer and MF.source_line(peer_fd):
            out.append('_%s (peer)_' % MF.source_line(peer_fd))
    else:
        out += ['', 'NAV and returns could not be fetched just now%s.' % ((' (' + fd['error'] + ')') if fd and fd.get('error') else '')]
    act, why = verdict_of(ent)
    basket = D.in_basket(r['name'])
    cn = rec.get('counts') or {}
    out += ['', '**Quartile record (last 5 years):** %s — Top / Upper Mid in %d of 5, Bottom in %d of the last 3.' % (rec.get('text_full') or rec['text'], rec['good5'], rec['bottom3'])]
    if rec.get('history'):
        out += ['**Full record (%s):** %s — Top %d · Upper Mid %d · Lower Mid %d · Bottom %d of %d ranked year(s).'
                % (rec['span'], rec['history'], cn.get('Top', 0), cn.get('Upper Mid', 0), cn.get('Lower Mid', 0), cn.get('Bottom', 0), rec['ranked']),
                '**Peer group:** %s — %d schemes in the firm’s sheet, %d ranked in %s.' % (f['cat'] or 'its section', rec['peers'], rec['peers_latest'], rec['years'][-1])]
    out += [
            '**Firm verdict: %s** — %s' % (act, why),
            '**In the firm’s basket for:** %s' % ('; '.join(basket[:4]) if basket else 'none — not one of the firm’s basket funds'),
            '_%s_' % f['source']]
    imp, held = impact_lines(ent, ctx, sheet, lang)
    if imp:
        out += ['', '**%s**' % T['client']] + ['- ' + x for x in imp]
    sig = 'Avoid fresh exposure' if act == 'Switch' else 'Accumulate' if act == 'Hold' and basket else 'Watch'
    why_s = {'Avoid fresh exposure': 'the firm’s quartile record says switch out of it', 'Accumulate': 'consistent on the quartile record and in the firm’s basket',
             'Watch': 'not a basket fund, or a mixed record — check the peer first'}[sig]
    out += ['', '**%s: %s** — %s.' % (T['signal'], sig, why_s)]
    return out, {'signal': sig, 'held': held, 'peer_fund': f['peer'][0]['name'] if f['peer'] else None}


def verdict_of(e):
    f = e.get('fund')
    if not f:
        return 'Review', 'not in the sheet'
    v = an.verdict(f['row']['name'], None, {'age': None})
    return {'HOLD': 'Hold', 'SWITCH': 'Switch', 'REDUCE': 'Reduce'}.get(v['status'], 'Review'), v['why']


# ---------------------------------------------------------------------------
# D. screener
# ---------------------------------------------------------------------------

SECTORS = [(r'\b(it|software|tech|technology)\b', r'software|it services|information tech|technology|computer'), (r'\bbank(s|ing)?\b', r'bank'),
           (r'\b(pharma|healthcare|hospital)\w*\b', r'pharma|health|hospital|drug'), (r'\bauto(mobile)?s?\b', r'auto'), (r'\b(fmcg|consumer)\b', r'fmcg|consumer|personal|food|beverage'),
           (r'\b(energy|oil|gas|power)\b', r'energy|oil|gas|power|refin'), (r'\b(metal|metals|steel)\b', r'metal|steel|mining|alumin'),
           (r'\b(infra|infrastructure|construction|capital goods)\b', r'infra|construct|capital goods|engineer|machinery'),
           (r'\b(chemical|chemicals)\b', r'chemical'), (r'\bcement\b', r'cement'), (r'\b(realty|real estate)\b', r'realty|real estate'),
           (r'\b(nbfc|finance|financial)\b', r'financ|nbfc|lending'), (r'\btelecom\b', r'telecom')]


def screen_stocks(q, sheet, lang):
    import re
    t = q.lower()
    conds, why = [], []
    sec = next((pat for word, pat in SECTORS if re.search(word, t)), None)
    if sec:
        conds.append(lambda r, s: re.search(sec, '%s %s' % (r.get('sector') or '', r.get('industry') or ''), re.I))
    m = re.search(r'\broe\s*(?:>|above|over|more than|se zyada)?\s*(\d+)', t)
    roe_min = float(m.group(1)) if m else (20.0 if re.search(r'high roe|roe high|achha roe|strong roe', t) else None)
    if roe_min is not None:
        conds.append(lambda r, s: (r.get('roe') or -99) >= roe_min); why.append(('roe', roe_min))
    m = re.search(r'\broce\s*(?:>|above|over)?\s*(\d+)', t)
    roce_min = float(m.group(1)) if m else (20.0 if re.search(r'high roce', t) else None)
    if roce_min is not None:
        conds.append(lambda r, s: (r.get('roce') or -99) >= roce_min); why.append(('roce', roce_min))
    de_max = 0.1 if re.search(r'debt[- ]?free|zero debt|no debt', t) else 0.5 if re.search(r'low debt|less debt|kam debt|low leverage', t) else None
    if de_max is not None:
        conds.append(lambda r, s: r.get('de') is not None and r['de'] <= de_max); why.append(('de', de_max))
    if re.search(r'\b(cheap|undervalued|low pe|low p/e|sasta|value)\b', t):
        conds.append(lambda r, s: (s['v'] or 0) >= 7 or (r.get('pe') and r.get('_mpe') and r['pe'] < r['_mpe'])); why.append(('value', None))
    if re.search(r'\b(quality|durable|strong|best|top)\b', t):
        conds.append(lambda r, s: (s['composite'] or 0) >= 7); why.append(('quality', 7))
    if re.search(r'\b(momentum|uptrend|strong trend|breakout)\b', t):
        conds.append(lambda r, s: (s['t'] or 0) >= 7); why.append(('momentum', 7))
    if re.search(r'\bdividend\b', t):
        conds.append(lambda r, s: (r.get('divYield') or 0) >= 2); why.append(('div', 2))
    if not conds:
        return None
    peers_pe = {}
    for r in sheet.rows:
        k = r.get('industry') or r.get('sector') or ''
        peers_pe.setdefault(k, []).append(r.get('pe') if (r.get('pe') or 0) > 0 else None)
    meds = {k: D.median(v) for k, v in peers_pe.items()}
    hits = []
    for r in sheet.rows:
        r['_mpe'] = meds.get(r.get('industry') or r.get('sector') or '')
        s = D.scores(r)
        if all(c(r, s) for c in conds):
            hits.append((r, s))
    hits.sort(key=lambda x: -(x[1]['composite'] or -1))
    n = int((re.search(r'\btop\s+(\d+)', t) or [None, 10])[1])
    T = L[lang]
    crit = []
    if sec:
        crit.append('sector matching “%s”' % re.search('|'.join(w for w, _ in SECTORS), t).group(0))
    for k, v in why:
        crit.append({'roe': 'RoE ≥ {}%', 'roce': 'ROCE ≥ {}%', 'de': 'D/E ≤ {}', 'value': 'valuation score ≥ 7 or P/E below its industry median',
                     'quality': 'composite ≥ {}', 'momentum': 'technical score ≥ {}', 'div': 'dividend yield ≥ {}%'}[k].replace('{}', num(v, 1) if v is not None else ''))
    out = ['**🧮 %s — %d stock(s)** (%s)' % (T['screen'], len(hits), '; '.join(crit))]
    if not hits:
        out.append(T['none'] + ' in the firm’s Trendlyne sheet (%d stocks).' % len(sheet.rows))
    else:
        out += ['', '| # | Stock | Sector | P/E | RoE | D/E | D | Q | V | T | Composite | Why it matched |', '|---|---|---|---|---|---|---|---|---|---|---|---|']
        for i, (r, s) in enumerate(hits[:n], 1):
            reason = ', '.join(x for x in [roe_min is not None and 'RoE %s' % pct(r.get('roe')), roce_min is not None and 'ROCE %s' % pct(r.get('roce')),
                                           de_max is not None and 'D/E %s' % num(r.get('de'), 2), ('value', None) in why and ('V %s' % num(s['v']) + (', P/E %s vs %s' % (num(r.get('pe')), num(r.get('_mpe'))) if r.get('_mpe') else '')),
                                           ('quality', 7) in why and 'composite %s' % num(s['composite'], 2), ('momentum', 7) in why and 'T %s' % num(s['t']),
                                           ('div', 2) in why and 'yield %s' % pct(r.get('divYield'))] if x) or (r.get('industry') or r.get('sector') or '')
            out.append('| %d | %s | %s | %s | %s | %s | %s | %s | %s | %s | %s | %s |' % (i, r.get('name') or r.get('nse'), r.get('industry') or r.get('sector') or '—', num(r.get('pe')),
                       pct(r.get('roe')), num(r.get('de'), 2), num(s['d']), num(s['q']), num(s['v']), num(s['t']), num(s['composite'], 2), reason))
        if len(hits) > n:
            out.append('Showing %d of %d, by composite score.' % (n, len(hits)))
    out += ['', '_%s_' % sheet.source()]
    for r in sheet.rows:
        r.pop('_mpe', None)
    return out, [r for r, _ in hits[:n]]


def screen_funds(q, lang):
    import re
    from .. import reference
    qs = reference.quartiles()
    if not qs:
        return None
    t = q.lower()
    cats = [('flexi cap', 'flexi cap'), ('large & mid', 'large & mid cap'), ('large and mid', 'large & mid cap'), ('large cap', 'large cap'), ('mid cap', 'mid cap'), ('midcap', 'mid cap'),
            ('small cap', 'small cap'), ('smallcap', 'small cap'), ('multi cap', 'multi cap'), ('elss', 'elss'), ('tax saver', 'elss'), ('focused', 'focused'), ('value', 'value'),
            ('balanced advantage', 'baf'), ('baf', 'baf'), ('index', 'index'), ('corporate bond', 'corporate bond'), ('liquid', 'liquid')]
    cat = next((c for w, c in cats if w in t), None)
    m = re.search(r'\b(\d)\s*(?:/|of|out of)\s*5\b', t)
    need = int(m.group(1)) if m else 4
    strict = bool(re.search(r'\btop quartile\b', t)) and not re.search(r'upper mid|top\s*/\s*upper', t)
    rows = []
    for r in qs.rows:
        rc = (r.get('cat') or {}).get('id') or qs.sec_cat.get(r['sec'])
        if cat and rc != cat:
            continue
        rec = qs.record(r)
        top = len([x for x in rec['last5'] if x == 1])
        cnt = top if strict else rec['good5']
        if cnt >= need:
            rows.append((r, rec, top))
    rows.sort(key=lambda x: (-(x[2] if strict else x[1]['good5']), -x[0]['aum']))
    T = L[lang]
    crit = '%s in %d+ of the last 5 years%s' % ('Top quartile' if strict else 'Top / Upper Mid', need, (' · ' + cat) if cat else '')
    out = ['**🧮 %s — %d fund(s)** (%s)' % (T['screen'], len(rows), crit)]
    if not rows:
        out.append(T['none'] + ' in the firm’s quartile sheet.')
    else:
        out += ['', '| # | Fund | Category | Last 5 years | Top | Top / Upper Mid | AUM | In the firm’s basket |', '|---|---|---|---|---|---|---|---|']
        for i, (r, rec, top) in enumerate(rows[:15], 1):
            out.append('| %d | %s | %s | %s | %d | %d | %s | %s |' % (i, r['name'], ((r.get('cat') or {}).get('label') or cat or '—'), rec['text'], top, rec['good5'],
                       ('₹%s Cr' % '{:,.0f}'.format(r['aum'])) if r.get('aum') else '—', 'yes' if D.in_basket(r['name']) else '—'))
        if len(rows) > 15:
            out.append('Showing 15 of %d, by record then AUM.' % len(rows))
    out += ['', '_As of %s ranking · Source: %s_' % (qs.latest, qs.source)]
    return out, [r for r, _, _ in rows[:15]]


def screen_client(q, sheet, ctx, lang):
    """'Client ke portfolio me kaunse stocks weak / overvalued hain' — the client's own holdings against the sheet."""
    import re
    hs = ctx.get('holdings') or []
    T = L[lang]
    if not hs:
        return ['Which client? Open the client or upload their statement first, then ask again — RIA AI checks their own holdings.']
    t = q.lower()
    want_weak = bool(re.search(r'weak|kamzor|poor|bad|low score', t))
    want_over = bool(re.search(r'overvalued|expensive|mehenge|costly|rich', t))
    if not (want_weak or want_over):
        want_weak = want_over = True
    total = sum(h['value'] for h in hs) or 1
    rows, unrated = [], []
    for h in hs:
        r = sheet.find(h.get('isin') or h.get('name'))
        if not r:
            unrated.append(h.get('name'))
            continue
        s = D.scores(r)
        peers = sheet.peers(r)
        mpe = D.median([p.get('pe') for p in peers if (p.get('pe') or 0) > 0])
        flags = []
        if want_weak and s['composite'] is not None and (s['composite'] < 6 or (s['q'] or 10) < 5):
            flags.append('weak: composite %s%s' % (num(s['composite'], 2), (', quality %s' % num(s['q'])) if (s['q'] or 10) < 5 else ''))
        if want_over and ((s['v'] is not None and s['v'] <= 3.5) or (r.get('pe') and mpe and r['pe'] > 1.3 * mpe)):
            flags.append('overvalued: ' + ', '.join(x for x in [s['v'] is not None and s['v'] <= 3.5 and 'valuation score %s' % num(s['v']),
                                                              r.get('pe') and mpe and r['pe'] > 1.3 * mpe and 'P/E %s vs peers %s' % (num(r['pe']), num(mpe))] if x))
        if flags:
            hh = dict(h, weight=h['value'] / total * 100)
            act, why = holding_signal(hh, r, s, sheet)
            rows.append((hh, r, s, flags, act, why, mpe))
    rows.sort(key=lambda x: -x[0]['value'])
    who = ctx.get('who') or 'the client'
    out = ['**🧮 %s — %s: %d holding(s) flagged** (of %d; %s)' % (T['screen'], who, len(rows), len(hs), ' & '.join(x for x in [want_weak and 'weak', want_over and 'overvalued'] if x))]
    if rows:
        out += ['', '| Holding | Value | Weight | P/E vs peers | D | Q | V | T | Composite | Why flagged | Action |', '|---|---|---|---|---|---|---|---|---|---|---|']
        for h, r, s, flags, act, why, mpe in rows:
            out.append('| %s | %s | %s%% | %s | %s | %s | %s | %s | %s | %s | **%s** — %s |' % (h.get('name'), money(h['value']), num(h['weight']), ('%s vs %s' % (num(r.get('pe')), num(mpe))) if r.get('pe') else '—',
                       num(s['d']), num(s['q']), num(s['v']), num(s['t']), num(s['composite'], 2), '; '.join(flags), act, why))
    else:
        out.append('None of the rated holdings is weak or overvalued on the firm’s scores.')
    if unrated:
        out.append('Not in the Trendlyne sheet (unrated): %s.' % ', '.join(unrated[:12]) + (' …' if len(unrated) > 12 else ''))
    out += ['', '_%s_' % sheet.source()]
    return out
