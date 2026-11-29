"""Reading a question in plain words — English, or the Hinglish people type —
into what to analyse: the kind of analysis, the period, the figure, the
grouping, how many, and which values to compare. No SQL, no fixed phrasing:
the words are matched to the data's own columns and values afterwards.
"""
import re

MONTHS = {m: i + 1 for i, m in enumerate(['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'])}
_MONTH_RE = r'(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
NUM_WORDS = {'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5, 'six': 6, 'seven': 7, 'eight': 8, 'nine': 9, 'ten': 10,
             'twelve': 12, 'fifteen': 15, 'twenty': 20, 'ek': 1, 'do': 2, 'teen': 3, 'char': 4, 'paanch': 5, 'panch': 5, 'chhe': 6, 'che': 6, 'das': 10}
UNITS = {'day': 'day', 'days': 'day', 'din': 'day', 'week': 'week', 'weeks': 'week', 'hafte': 'week', 'hafta': 'week',
         'month': 'month', 'months': 'month', 'mahine': 'month', 'mahina': 'month', 'mahino': 'month', 'quarter': 'quarter',
         'quarters': 'quarter', 'year': 'year', 'years': 'year', 'saal': 'year', 'sal': 'year', 'varsh': 'year'}

INTENTS = [
    ('forecast', r'\b(predict\w*|forecast\w*|project(ion|ed)?s?|future|expect(ed)?|estimate|outlook|next \d+|next (month|quarter|year|week)|agle|aane wale|anuman|bhavishya)\b'),
    ('sentiment', r'\b(sentiment|feel(ing)?s?|opinion|review|reviews|tone|mood|satisf\w*|dissatisf\w*|happy|unhappy|complain\w*|nps|feedback)\b'),
    ('anomaly', r'\b(anomal\w*|unusual|outlier\w*|spike\w*|abnormal|strange|odd|suspicious|irregular\w*|fraud\w*)\b'),
    ('quality', r'\b(data quality|missing values?|duplicates?|incomplete|data issues?|clean(ing)?)\b'),
    ('diagnose', r'\b(why|reasons?|cause[sd]?|driver\w*|explain|kyun|kyon|kyu|kis wajah|wajah|what (caused|drove|happened))\b'),
    ('compare', r'\b(compar\w*|vs\.?|versus|against|difference between|benchmark\w*|yoy|year[- ]on[- ]year|year[- ]over[- ]year|mom|month[- ]on[- ]month|than (last|previous)|tulna|mukabla)\b'),
    ('top', r'\b(top|best|highest|largest|biggest|leading|most|bottom|worst|lowest|least|smallest|rank\w*|sabse zyada|sabse jyada|sabse kam|sabse acche|sabse bure)\b'),
    ('trend', r'\b(trends?|over time|growth|grow\w*|declin\w*|drop\w*|fall\w*|rising|increas\w*|decreas\w*|monthly|weekly|quarterly|by month|per month|month[- ]wise|history|historical|pattern|trajectory|performance|ghat|badh)\b'),
    ('correlate', r'\b(correlat\w*|relationship|related|relation|impact of|affect\w*|depend\w*|associated)\b'),
    ('describe', r'\b(summar\w*|overview|describe|analy[sz]\w*|report|insights?|kpis?|tell me about|what does|details?|breakdown|status|dikhao|batao)\b'),
]
BOTTOM = r'\b(bottom|worst|lowest|least|smallest|weakest|sabse kam|sabse bure|under ?perform\w*|poorest)\b'
EXTERNAL = r'\b(market|industry|external|nav|navs|amfi|benchmark|nifty|sensex|index|peers?)\b'
HISTORY = r'\b(historical data|previous (upload|version|file|data)s?|last (upload|version|file)|earlier (upload|version|data)|past uploads?|against history|with history|old data|version)\b'
STOPWORDS = set('''a an the and or of to in on at for with from by is are was were be been it this that these those i me my we our you your show
give tell list find get what which who how much many me please can could would should do does did have has had about over per each all
any some data analysis analyse analyze report summary my our total overall vs versus against compare compared comparison between top
bottom best worst highest lowest last past previous next this current month months year years quarter quarters week weeks day days
trend trends why reason reasons predict forecast performance growth based upon using uploaded file excel sheet csv dataset than
mujhe dikhao batao kya hai hain ka ki ke ko se mein me pichle agle sabse zyada kam aur'''.split())


def _num(s):
    s = s.lower()
    return int(s) if s.isdigit() else NUM_WORDS.get(s)


def parse_window(q):
    """-> window dict or None."""
    s = q.lower()
    m = re.search(r'\b(?:last|past|previous|pichle|pichhle|pichhli|pichli|recent)\s+(\d+|' + '|'.join(NUM_WORDS) + r')\s+(' + '|'.join(UNITS) + r')\b', s)
    if m and _num(m.group(1)):
        n, u = _num(m.group(1)), UNITS[m.group(2)]
        return {'kind': 'last', 'n': n, 'unit': u, 'label': f'Last {n} {u}{"s" if n > 1 else ""}'}
    m = re.search(r'\b(\d+|' + '|'.join(NUM_WORDS) + r')\s+(' + '|'.join(UNITS) + r')\s+(?:se|ka|ki|ke|tak|back|ago)?\b', s)
    if m and re.search(r'pichle|pichhle|ago|back|last|past', s) and _num(m.group(1)):
        n, u = _num(m.group(1)), UNITS[m.group(2)]
        return {'kind': 'last', 'n': n, 'unit': u, 'label': f'Last {n} {u}{"s" if n > 1 else ""}'}
    m = re.search(r'\bq([1-4])\s*(?:fy\s*)?(\d{4})\b', s) or re.search(r'\b(\d{4})\s*q([1-4])\b', s)
    if m:
        a, b = m.groups()
        q_, y = (int(a), int(b)) if len(a) == 1 else (int(b), int(a))
        return {'kind': 'quarter', 'q': q_, 'year': y, 'label': f'Q{q_} {y}'}
    m = re.search(r'\bfy\s*(\d{2,4})\s*[-/–]\s*(\d{2,4})\b', s)
    if m:
        y0 = int(m.group(1)) if len(m.group(1)) == 4 else 2000 + int(m.group(1))
        return {'kind': 'range', 'start': f'{y0}-04-01', 'end': f'{y0 + 1}-03-31', 'label': f'FY {y0}-{str(y0 + 1)[2:]}'}
    m = re.search(r'\bsince\s+' + _MONTH_RE + r'\s*(\d{4})?', s)
    if m:
        mo = MONTHS[m.group(1)[:3]]
        y = int(m.group(2)) if m.group(2) else None
        return {'kind': 'since', 'month': mo, 'year': y, 'label': f'Since {m.group(1).title()} {y or ""}'.strip()}
    m = re.search(r'\b' + _MONTH_RE + r'\s*[-,]?\s*(\d{4})\b', s)
    if m:
        mo, y = MONTHS[m.group(1)[:3]], int(m.group(2))
        end = f'{y + (mo == 12)}-{(mo % 12) + 1:02d}-01'
        import datetime as _d
        last = (_d.date.fromisoformat(end) - _d.timedelta(days=1)).isoformat()
        return {'kind': 'range', 'start': f'{y}-{mo:02d}-01', 'end': last, 'label': f'{m.group(1).title()} {y}'}
    if re.search(r'\b(ytd|year to date|this year|is saal|current year)\b', s):
        return {'kind': 'this', 'unit': 'year', 'label': 'This year'}
    if re.search(r'\b(mtd|month to date|this month|is mahine|current month)\b', s):
        return {'kind': 'this', 'unit': 'month', 'label': 'This month'}
    if re.search(r'\b(this quarter|current quarter|qtd)\b', s):
        return {'kind': 'this', 'unit': 'quarter', 'label': 'This quarter'}
    if re.search(r'\b(this week|is hafte)\b', s):
        return {'kind': 'this', 'unit': 'week', 'label': 'This week'}
    m = re.search(r'\b(last|previous|pichle|pichhle)\s+(month|quarter|year|mahine|saal)\b', s)
    if m:
        u = UNITS[m.group(2)]
        return {'kind': 'previous', 'unit': u, 'label': f'Last {u}'}
    m = re.search(r'\b(?:in|for|during|of|year)\s+(20\d\d|19\d\d)\b', s) or re.search(r'^\s*(20\d\d)\b', s)
    if m:
        return {'kind': 'year', 'year': int(m.group(1)), 'label': m.group(1)}
    return None


def parse(question):
    q = (question or '').strip()
    s = q.lower()
    intents = [k for k, rx in INTENTS if re.search(rx, s)]
    out = {'question': q, 'intents': intents, 'window': parse_window(q)}
    m = re.search(r'\b(?:top|bottom|best|worst|highest|lowest|first|leading)\s+(\d+|' + '|'.join(NUM_WORDS) + r')\b', s)
    out['n'] = _num(m.group(1)) if m else None
    out['order'] = 'bottom' if re.search(BOTTOM, s) else 'top'
    m = re.search(r'\b(?:next|agle|coming|upcoming)\s+(\d+|' + '|'.join(NUM_WORDS) + r')?\s*(' + '|'.join(UNITS) + r')\b', s)
    if m:
        n = _num(m.group(1)) if m.group(1) else 1
        out['horizon'], out['horizon_unit'] = n, UNITS[m.group(2)]
    out['how'] = 'mean' if re.search(r'\b(average|avg|mean|per (client|partner|row|lead|transaction))\b', s) else 'sum'
    out['count'] = bool(re.search(r'\b(how many|number of|count|kitne|kitni)\b', s))
    out['yoy'] = bool(re.search(r'\b(yoy|year[- ]on[- ]year|year[- ]over[- ]year|same (period|month|quarter) last year|last year same)\b', s))
    out['external'] = bool(re.search(EXTERNAL, s))
    out['history'] = bool(re.search(HISTORY, s)) or bool(re.search(r'\b(compare|vs|against)\b.*\b(histor\w*|previous|earlier|past)\b', s) and re.search(r'\bupload|file|sheet|dataset|data\b', s))
    # "by partner", "partner-wise", "per product", "across branches", "for each RM"
    dims = re.findall(r'\b(?:by|per|across|among|for each|each|har)\s+([a-z][a-z ]{1,30}?)(?=$|[,.?;]| and | for | in | over | during | last | this | from | with | vs)', s)
    dims += re.findall(r'\b([a-z]+)[- ]wise\b', s)
    out['dim_terms'] = [d.strip() for d in dims if d.strip() and d.strip() not in ('month', 'week', 'year', 'quarter', 'day')]
    # Values to compare: "equity vs debt", "compare A and B", "between A and B"
    vals = []
    m = re.search(r'\bbetween\s+(.+?)\s+and\s+(.+?)(?:$|[,.?;]| for | in | over | during | last | by )', s)
    if m:
        vals = [m.group(1), m.group(2)]
    else:
        m = re.search(r'([\w& ./-]+?)\s+(?:vs\.?|versus|against)\s+([\w& ./-]+?)(?:$|[,.?;]| for | in | over | during | by | last | this )', s)
        if m:
            a = re.sub(r'^.*\b(compare|comparison of|show|of)\s+', '', m.group(1)).strip()
            vals = [a, m.group(2).strip()]
        else:
            m = re.search(r'\bcompare\s+([\w& ./-]+?)\s+(?:and|with|to)\s+([\w& ./-]+?)(?:$|[,.?;]| for | in | over | during | by | last | this )', s)
            if m:
                vals = [m.group(1).strip(), m.group(2).strip()]
    out['values'] = [v for v in (x.strip(' .') for x in vals) if v and v not in STOPWORDS]
    words = re.findall(r'[a-z][a-z0-9]+', s)
    content = [w for w in words if w not in STOPWORDS and len(w) > 1]
    grams = []
    for n in (3, 2):
        grams += [' '.join(words[i:i + n]) for i in range(len(words) - n + 1)
                  if not all(w in STOPWORDS for w in words[i:i + n]) and words[i] not in STOPWORDS and words[i + n - 1] not in STOPWORDS]
    out['terms'] = grams + content
    out['words'] = content
    if not intents:
        out['intents'] = ['describe']
    # "Analyse the sentiment…" is a sentiment question, not also an overview;
    # an overview stays when asked for in so many words, or when nothing else was.
    if len(out['intents']) > 1 and 'describe' in out['intents'] and not re.search(r'\b(summar\w*|overview|report|describe|kpis?|breakdown|dikhao|batao)\b', s):
        out['intents'].remove('describe')
    # A forecast question is not also a trend question; a "why" is a diagnosis
    # (with the trend it is about).
    if 'forecast' in out['intents'] and 'trend' in out['intents']:
        out['intents'].remove('trend')
    if out['history'] and 'compare' not in out['intents']:
        out['intents'].append('compare')
    return out


def followups(parsed, ctx, done):
    """Questions worth asking next, given what was just answered."""
    m = ctx.get('measure_label') or 'the total'
    d = ctx.get('dim_label')
    out = []
    if 'trend' not in done and ctx.get('date'):
        out.append(f'How has {m.lower()} changed month by month?')
    if 'forecast' not in done and ctx.get('date'):
        out.append(f'Forecast {m.lower()} for the next 3 months')
    if 'diagnose' not in done and ctx.get('date'):
        out.append(f'Why did {m.lower()} change in the latest month?')
    if 'top' not in done and d:
        out.append(f'Which {d.lower()} has the highest {m.lower()}?')
    if 'anomaly' not in done:
        out.append('Are there any unusual values or data problems?')
    if 'sentiment' not in done and ctx.get('text'):
        out.append('What is the sentiment of the feedback?')
    if 'compare' not in done and ctx.get('date'):
        out.append(f'Compare {m.lower()} this year with last year')
    return out[:4]
