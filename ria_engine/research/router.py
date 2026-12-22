"""What is asked, about what — and the answer (POST /research).

Two calls from Node: the first (no `quotes`) says which quotes it needs (`need`: NSE symbols or names to search);
Node fetches them from the live feed and calls again with `quotes`. A question that names no stock or fund the
engine can find comes back `handled: false`, and RIA AI answers it the way it already does.
"""
import re

from .. import normalize
from . import answers as A
from . import cache
from . import data as D
from . import macro as MACRO
from . import mf as MF
from . import pulse as P
from .text import GOVERNANCE, lang_of, tidy

COMPARE = re.compile(r'\b(vs\.?|versus|v/s|compare|comparison|muqabla|mukabla|behtar kaun|kaun behtar|better)\b', re.I)
SCREEN = re.compile(r'\b(screen(er)?|stocks?\s+(with|having|jinke|jinka|where)|low debt|debt[- ]?free|zero debt|high roe|high roce|roe\s*(>|above|over)|'
                    r'top quartile|quartile record|consistent funds?|(\d)\s*(/|of)\s*5\s*years?|undervalued|overvalued|cheap stocks|weak stocks|kamzor|mehenge|'
                    r'kaunse stocks|which stocks|best .* stocks|top \d+ .*stocks)\b', re.I)
CLIENT_SCREEN = re.compile(r'\b(client|portfolio|holdings?|statement|iske|inke|uske|mere)\b.*\b(weak|overvalued|expensive|kamzor|mehenge)\b|\b(weak|overvalued|kamzor|mehenge)\b.*\b(client|portfolio|holdings?)\b', re.I)
FILLER = re.compile(r'\b(analy[sz]e|analysis|analyse|kaisa|kaisi|kaise|kesa|kesi|kese|hai|hain|hein|h|he|rahega|lagta|lag raha|stock|stocks|share|shares|company|ka|ki|ke|kya|about|'
                    r'tell me|batao|bataiye|please|pls|deep[- ]?dive|outlook|fundamentals?|valuation|review|research|of|on|the|me|mein|in|view|opinion|how is|how\'s|'
                    r'what about|do|karo|kar|sir|ji|abhi|now|today|aaj|naya|latest|ltd|limited|share price|price|detail|details|full|complete|report|chahiye|is)\b', re.I)
# questions that belong to the CRM / portfolio flows, never to research (the page checks the same words first)
NOT_RESEARCH = re.compile(r'\b(portfolio analysis|portfolio ka|branch|allocation|drift|current vs target|target allocation|sip|sips|mandate|nominee|kyc|report|pms|aif|rebalanc\w*|financial plan|goal plan|risk analysis|sharpe|beta|harvest\w*|ltcg)\b', re.I)
SPLIT = re.compile(r'\s+(?:vs\.?|versus|v/s|or|ya|aur|and|with|se|against)\s+|\s*,\s*', re.I)


# technical-indicator words are never part of a stock's name: "50/200 DMA" must never find DMART, "RSI" never a ticker
INDICATORS = re.compile(r'\b[0-9]+\s*/\s*[0-9]+\s*(?:dma|ema|sma|day)?\b|\b[0-9]+\s*-?\s*(?:dma|ema|sma|days?)\b|'
                        r'\b(?:rsi|macd|adx|dma|ema|sma|moving averages?|technicals?|chart|support|resistance|momentum|trend|p\s*/\s*e|p\s*/\s*b|pe|pb|eps|roe|roce|'
                        r'52[- ]?weeks?(?:\s+(?:high|low))?|levels?|intraday|trade|trading|setups?|vwap|atr|pivots?|camarilla|ltp|entry|stop[- ]?loss|sl|targets?|'
                        r'breakout|breakdown|reversal|swing|bullish|bearish|long|short|candles?|r\s*:\s*r|risk\s*reward)\b', re.I)


def _clean_frag(s):
    s = INDICATORS.sub(' ', str(s or ''))
    s = FILLER.sub(' ', s)
    s = re.sub(r'[?!.]+$', '', s)
    s = re.sub(r'\b(compare|comparison|between|better|behtar|kaun|muqabla|mukabla)\b', ' ', s, flags=re.I)
    s = re.sub(r'[,;/]+', ' ', s)
    s = re.sub(r'\s+', ' ', s).strip(' -:')
    for _ in range(3):      # "HDFC Bank with and" → "HDFC Bank"
        s = re.sub(r'^(?:aur|and|or|ya|bhi|with|for)\s+|\s+(?:aur|and|or|ya|bhi|with|for)$', '', s, flags=re.I).strip()
    return s


def _entity(frag, sheet):
    if not frag:
        return None
    is_fund = D.looks_like_fund(frag)
    if not is_fund:
        row = sheet.find(frag)
        if row:
            return {'kind': 'stock', 'key': (row.get('nse') or row.get('isin') or frag).upper(), 'label': row.get('name') or row.get('nse'), 'row': row, 'frag': frag}
    f = D.fund_find(frag)
    if f and (is_fund or len(D.toks(frag)) >= 2):
        return {'kind': 'fund', 'key': 'MF:' + f['row']['name'], 'label': f['row']['name'], 'fund': f, 'frag': frag}
    if is_fund:
        return {'kind': 'fund', 'key': 'MF:' + frag, 'label': frag, 'fund': None, 'frag': frag}
    if len(frag.split()) <= 5:
        return {'kind': 'stock', 'key': frag.upper(), 'label': frag.title() if frag.islower() else frag, 'row': None, 'frag': frag, 'search': True}
    return None


def _holdings(req, stores):
    """The client in focus: the uploaded statement's holdings (as the page passes them), else the CRM client's positions."""
    up = req.get('upload') or {}
    hs = []
    for h in up.get('holdings') or []:
        try:
            v = float(h.get('value') or 0)
        except (TypeError, ValueError):
            v = 0
        if v > 0 and h.get('name'):
            hs.append({'name': str(h['name'])[:160], 'isin': str(h.get('isin') or '')[:12], 'value': v,
                       'pnl': h.get('pnl') if isinstance(h.get('pnl'), (int, float)) else None,
                       'pnl_pct': h.get('pnl_pct') if isinstance(h.get('pnl_pct'), (int, float)) else None})
    if hs:
        return {'holdings': hs, 'who': (up.get('who') or 'the uploaded statement')[:80], 'risk': ''}
    cid = req.get('client_id')
    if cid:
        people = normalize.people(stores)
        p = next((x for x in people if cid == x.get('id') or cid in (x.get('ids') or [])), None)
        if p:
            pos = [x for x in normalize.positions(p, stores) if (x.get('current') or 0) > 0]
            hs = [{'name': x.get('scheme') or '', 'isin': '', 'value': float(x['current']), 'pnl': (x['current'] - x['invested']) if x.get('invested') else None,
                   'pnl_pct': ((x['current'] / x['invested'] - 1) * 100) if x.get('invested') else None} for x in pos if x.get('scheme')]
            return {'holdings': hs, 'who': p.get('name') or 'the client', 'risk': p.get('risk_profile_raw') or p.get('risk_profile') or 'not on record'}
    return {}


INDEX_WORDS = re.compile(r'^(nifty( 50)?|sensex|bank ?nifty|nifty bank|market|markets|share market|stock market|indices|index)$', re.I)


def _need(ents, mode=None):
    out = MF.need([e for e in ents if e['kind'] == 'fund'])
    for e in ents:
        if e['kind'] != 'stock':
            continue
        r = e.get('row') or {}
        n = {'key': e['key'], 'symbol': (str(r['nse']).upper() + '.NS') if r.get('nse') else None, 'query': None if r.get('nse') else (r.get('name') or e['frag'])}
        if mode == 'deepdive':
            n['bars'] = True        # one stock's deep-dive: Node brings daily and 15-minute candles for the trade setup
        out.append(n)
    return out[:4]


def _quotes(req, ents, store):
    """Quotes as Node fetched them; a failed fetch falls back to the last good one within a day — labelled as such."""
    got = req.get('quotes') or {}
    out = {}
    keys = [(e['key'], 'quote' if e['kind'] == 'stock' else 'fund') for e in ents if e['kind'] in ('stock', 'fund')]
    keys += [(k, kind) for k, kind in (req.get('_extra_keys') or [])]
    for key, kind in keys:
        qd = got.get(key)
        good = qd and (qd.get('quote') if kind == 'quote' else (qd.get('rows') if kind == 'fiidii' else (qd.get('nav') or qd.get('history'))))
        if good:
            out[key] = qd
            cache.put(store, kind, key, qd)
        else:
            # the last good fetch: a day for a price, two for FII / DII, a week for a fund's NAV history — always labelled
            old = cache.get(store, kind, key, {'quote': 24 * 3600, 'fiidii': 2 * 86400, 'fund': 7 * 86400}[kind])
            out[key] = dict(old, stale=True) if old else (qd or {'error': 'not fetched'})
    return out


def _actions(mode, ents, meta, ctx, lang):
    acts = []
    if mode == 'deepdive' and ents and ents[0]['kind'] == 'fund':
        if meta.get('peer_fund'):
            acts.append({'label': '⚖️ Compare with %s' % meta['peer_fund'], 'q': '%s vs %s fund' % (ents[0]['label'], meta['peer_fund'])})
        cat = (ents[0].get('fund') or {}).get('cat')
        if cat:
            acts.append({'label': '🧮 Consistent %s funds' % cat.lower(), 'q': '4/5 years top quartile %s funds' % cat.lower()})
        return acts[:4]
    if mode == 'deepdive':
        e = ents[0]
        peer = meta.get('peer')
        if peer:
            acts.append({'label': '⚖️ Compare with top peer (%s)' % (peer.get('nse') or peer.get('name')), 'q': '%s vs %s' % (meta.get('code') or e['label'], peer.get('nse') or peer.get('name'))})
        if e.get('row') and (e['row'].get('industry') or e['row'].get('sector')):
            acts.append({'label': '🧮 Screen %s peers' % (e['row'].get('industry') or e['row'].get('sector')), 'q': 'quality %s stocks screener' % (e['row'].get('sector') or e['row'].get('industry'))})
        if ctx.get('holdings'):
            acts.append({'label': '🔍 Weak / overvalued in this portfolio', 'q': 'client ke portfolio me kaunse stocks weak ya overvalued hain' if lang == 'hi' else 'which stocks in the client portfolio are weak or overvalued'})
    elif mode == 'compare':
        for e in ents[:2]:
            acts.append({'label': '🔎 Deep-dive: %s' % e['label'], 'q': 'analyze %s' % ((e.get('row') or {}).get('nse') or e['label'])})
    elif mode == 'screen' and meta.get('top'):
        t = meta['top'][0]
        acts.append({'label': '🔎 Deep-dive: %s' % (t.get('name') or t.get('nse')), 'q': 'analyze %s' % (t.get('nse') or t.get('name'))})
        if len(meta['top']) > 1:
            u = meta['top'][1]
            acts.append({'label': '⚖️ Compare the top two', 'q': '%s vs %s' % (t.get('nse') or t.get('name'), u.get('nse') or u.get('name'))})
    return acts[:4]


def answer(req, store=None):
    q = str(req.get('q') or '').strip()[:400]
    lang = req.get('lang') or lang_of(q)
    stores = req.get('stores') or {}
    sheet = D.Sheet(req.get('trendlyne'))
    ctx = _holdings(req, stores)
    first = req.get('quotes') is None
    out, meta, mode, ents = None, {}, None, []
    if NOT_RESEARCH.search(q) or MACRO.asks(q):         # market valuation / macro questions are answered by /macro
        return {'handled': False}
    if P.ASK.search(q) or INDEX_WORDS.match(_clean_frag(q) or '-'):
        if first:
            return {'handled': True, 'need': P.need(), 'mode': 'pulse'}
        extra = [(n['key'], 'quote' if n['kind'] == 'quote' else 'fiidii') for n in P.need()]
        quotes = _quotes(dict(req, _extra_keys=extra), [], store)
        out = P.answer(quotes, lang, A.quote_line)
        out += ['', '_' + GOVERNANCE + '_']
        return {'handled': True, 'mode': 'pulse', 'lang': lang, 'answer': tidy('\n'.join(out)),
                'actions': [{'label': '🧮 Quality stocks screener', 'q': 'quality stocks screener'}, {'label': '🧮 Consistent flexi cap funds', 'q': '4/5 years top quartile flexi cap funds'}],
                'entities': [], 'signal': None, 'held': None}
    if CLIENT_SCREEN.search(q):
        mode = 'screen'
        out = A.screen_client(q, sheet, ctx, lang)
    elif SCREEN.search(q) and not COMPARE.search(q):
        mode = 'screen'
        fund_q = D.looks_like_fund(q) or re.search(r'quartile|funds?\b', q, re.I)
        res = A.screen_funds(q, lang) if fund_q else A.screen_stocks(q, sheet, lang) if sheet.rows else None
        if res is None and not fund_q and not sheet.rows:
            out = ['No Trendlyne sheet is loaded, so stocks cannot be screened. An administrator uploads the firm’s Trendlyne export in Setup → Trendlyne Stock Scores.']
        elif res is None:
            return {'handled': False}
        else:
            out, top = res
            meta['top'] = [{'name': r.get('name'), 'nse': r.get('nse')} for r in top if isinstance(r, dict)]
    else:
        mode = 'compare' if COMPARE.search(q) else 'deepdive'
        body = re.sub(r'^\s*(compare|comparison of|compare between)\s+', '', q, flags=re.I)
        frags = [_clean_frag(x) for x in SPLIT.split(body)] if mode == 'compare' else [_clean_frag(body)]
        frags = [f for f in frags if f]
        ents = [e for e in (_entity(f, sheet) for f in frags) if e]
        if mode == 'compare' and len(ents) < 2:
            return {'handled': False}
        if not ents:
            return {'handled': False}
        ents = ents[:3] if mode == 'compare' else ents[:1]
        # a single fund: its best peer comes along, for the returns beside it
        if mode == 'deepdive' and ents[0]['kind'] == 'fund' and ents[0].get('fund') and ents[0]['fund'].get('peer'):
            pr = ents[0]['fund']['peer'][0]
            pf = D.fund_find(pr['name'])
            if pf and pr['name'] != ents[0]['label']:
                ents.append({'kind': 'fund', 'key': 'MF:' + pr['name'], 'label': pr['name'], 'fund': pf, 'frag': pr['name'], 'peer_of': ents[0]['key']})
        if first:
            need = _need(ents, mode)
            if need:
                return {'handled': True, 'need': need, 'mode': mode}
        quotes = _quotes(req, ents, store)
        # a name the sheet does not know and the feed could not find is not a stock: let RIA AI answer as before
        if mode == 'deepdive' and ents[0]['kind'] == 'stock' and not ents[0].get('row') and not (quotes.get(ents[0]['key']) or {}).get('quote'):
            return {'handled': False}
        if mode == 'deepdive' and ents[0]['kind'] == 'fund':
            peer = ents[1] if len(ents) > 1 and ents[1].get('peer_of') else None
            out, meta = A.fund_deepdive(ents[0], quotes.get(ents[0]['key']), peer, quotes.get(peer['key']) if peer else None, ctx, sheet, lang)
            ents = ents[:1]
        elif mode == 'deepdive':
            out, meta = A.deepdive(ents[0], quotes.get(ents[0]['key']), sheet, ctx, lang)
        else:
            out = A.compare(ents, quotes, sheet, ctx, lang)
    if not out:
        return {'handled': False}
    out += ['', '_' + GOVERNANCE + '_']
    text = tidy('\n'.join(out))
    return {'handled': True, 'mode': mode, 'lang': lang, 'answer': text,
            'actions': [dict(a, label=tidy(a['label']), q=tidy(a['q'])) for a in _actions(mode, ents, meta, ctx, lang)],
            'entities': [{'kind': e['kind'], 'key': e['key'], 'label': e['label'], 'in_sheet': bool(e.get('row') or e.get('fund'))} for e in ents],
            'signal': meta.get('signal'), 'held': meta.get('held')}
