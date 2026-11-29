"""Which advisory question this is, in English or Hinglish."""
import re

RULES = [
    ('book', r'\b(all (my |our )?clients|across (my |our |the )?(clients|book)|company[- ]wide|book[- ]wide|investment trends|which clients|my book|whole book|firm[- ]wide)\b'),
    ('stock', r'\b(share price|shares? of|stock of|stocks?\b|fundamentals?|financial statements?|balance sheet|pe ratio|company analysis|company research)\b'),
    ('overview', r'complete financial situation|financial situation|360|overview of (this |the )?client|client overview|wealth overview|family wealth|total (family )?wealth|net worth|liabilit'),
    ('performance', r'actual (investment )?performance|compare .*planned|track (the )?performance|how has (the |this )?portfolio (done|performed)|performance (over|since|history)|portfolio history'),
    ('fi', r'financial(ly)? independen\w*|retire early|\bfire\b|independence'),
    ('sip_calc', r'\b(how much|kitna|kitni)\b.*\b(sip|invest|monthly|per month|har mahine)\b.*\b(\d+(\.\d+)?\s*(cr|crore|lakh|lac|l|k)\b|corpus|target)|\bsip (calculator|needed|required)\b'),
    ('retirement', r'\bretire\w*|retirement|pension|financial independence|fire\b'),
    ('scenario', r'\bwhat (happens|if)\b|\bscenario|stress|\bif (the )?(equity|market|nifty|sensex|rates?|interest|gold)\b.*\b(fall|drop|crash|rise|increase|up|down)|\bcorrection\b|\bcrash\b'),
    ('market', r'\bmarket (condition|overview|outlook|update|view|today|now)|current market|economic|economy|macro|inflation|interest rates?\b|\bnifty\b|\bsensex\b|market ka haal|impact of (the )?(current )?market'),
    ('compare_funds', r'\bcompare\b.*\b(fund|scheme)s?\b|\b(fund|scheme)s?\b.*\bvs\.?\b|alternative (fund|scheme)s?|suitable alternatives?|better fund'),
    ('health', r'financial health|net worth|emergency fund|insurance (cover|gap|adequa)|savings rate|financial (situation|condition|position)'),
    ('goals', r'\bgoals?\b|lakshya|education|marriage|wedding|home (purchase|loan)|house|child'),
    ('strategy', r'\b(5|five|10|ten)[- ]year|strategy|plan for (the )?next|long[- ]term plan|roadmap'),
    ('overlap', r'overlap\w*|duplicate|same (fund|scheme)|common (fund|holding)'),
    ('underperform', r'under ?perform\w*|lagging|poor(ly)? perform\w*|weak (fund|scheme)s?|worst (fund|scheme)s?'),
    ('exit', r'complete exit|exit|redeem fully|sell (completely|fully|all)|band karo'),
    ('sell', r'partial(ly)? sell|reduce|trim|book (profit|gain)s?|sell\b|bech'),
    ('hold', r'\bhold\b|continue|keep|retain'),
    ('risk', r'\brisk\b|diversif\w*|volatil\w*|drawdown|concentrat\w*|correlat\w*|risk[- ]return'),
    ('rebalance', r'rebalanc\w*|asset allocation|allocation|improve (the )?(portfolio|risk)'),
    ('report', r'review report|investment review|detailed report|full report|portfolio report'),
    ('family', r'\bfamily|parivar|ghar (ka|ke)|household|combined|consolidat\w*'),
    ('portfolio', r'portfolio|holdings?|investments?|analy[sz]e (this|the) client|complete financial|kya (buy|hold|sell)|buy, hold|recommend\w*'),
]


def detect(q):
    s = (q or '').lower()
    found = [k for k, rx in RULES if re.search(rx, s)]
    return found


def wants_advisor(q, has_client):
    """A question for the advisor (vs the data analyst or the chat model)."""
    f = detect(q)
    if not f:
        return False
    if set(f) & {'sip_calc', 'market', 'compare_funds'}:
        return True
    if 'retirement' in f and (has_client or re.search(r'\d', q)):
        return True
    return has_client


def amounts(q):
    """'1 crore', '50 lakh', '25,000', '2.5 cr' → rupees, in the order written."""
    out = []
    for m in re.finditer(r'(₹|rs\.?\s*)?(\d[\d,]*(?:\.\d+)?)\s*(crore|cr|lakhs?|lacs?|l|k|thousand)?\b', q.lower()):
        v = float(m.group(2).replace(',', ''))
        unit = m.group(3) or ''
        v *= {'crore': 1e7, 'cr': 1e7, 'lakh': 1e5, 'lakhs': 1e5, 'lac': 1e5, 'lacs': 1e5, 'l': 1e5, 'k': 1e3, 'thousand': 1e3}.get(unit, 1)
        out.append((v, unit, m.group(0)))
    return out


def years_in(q):
    m = re.search(r'(\d+(?:\.\d+)?)\s*(years?|yrs?|saal|sal)\b', q.lower())
    return float(m.group(1)) if m else None


def percent_in(q, default=None):
    m = re.search(r'(\d+(?:\.\d+)?)\s*(%|percent|pc\b|pct)', q.lower())
    return float(m.group(1)) if m else default


def ages_in(q):
    cur = re.search(r'\b(?:age|aged|i am|i\'m|currently|abhi)\s*(\d{2})\b|\b(\d{2})\s*(?:years? old|yrs? old|saal ka|saal ki)', q.lower())
    ret = re.search(r'retire\w*\s*(?:at|by)?\s*(?:age\s*)?(\d{2})', q.lower())
    return (int(cur.group(1) or cur.group(2)) if cur else None), (int(ret.group(1)) if ret else None)
