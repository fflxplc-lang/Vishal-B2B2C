"""What a request says, apart from who it is about: the period, a date, how to
group, whether the family is meant, and what kind of task. Names (clients,
team members, branches, modules) are resolved by BOSS itself, which alone
knows what the person may see."""
import calendar
import re
from datetime import date, timedelta

MONTHS = {m.lower(): i for i, m in enumerate(calendar.month_name) if m}
MONTHS.update({m.lower(): i for i, m in enumerate(calendar.month_abbr) if m})
MONTHS['sept'] = 9


def _month_bounds(y, m):
    return date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])


def _span(a, b, label):
    return {'from': a.isoformat(), 'to': b.isoformat(), 'label': label}


def _shift_months(d, n):
    m = d.month - 1 + n
    y = d.year + m // 12
    m = m % 12 + 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def period_of(text, today=None):
    """-> (period, previous period) or (None, None). The previous period is the
    same length immediately before, for growth."""
    t = ' ' + str(text or '').lower() + ' '
    today = today or date.today()
    p = None
    m = re.search(r'\bfy\s*(\d{2,4})\s*[-/]\s*(\d{2,4})\b', t)
    if m:
        y1 = int(m.group(1)) if len(m.group(1)) == 4 else 2000 + int(m.group(1))
        p = _span(date(y1, 4, 1), date(y1 + 1, 3, 31), 'FY %d-%s' % (y1, str(y1 + 1)[2:]))
    elif re.search(r'\b(last|previous|pichh?le|pichle|past)\s+(month|mahine)\b', t):
        a, b = _month_bounds(*(_shift_months(today.replace(day=1), -1).timetuple()[:2]))
        p = _span(a, b, a.strftime('%B %Y'))
    elif re.search(r'\b(this|current|is)\s+(month|mahine)\b', t):
        p = _span(today.replace(day=1), today, 'this month')
    elif re.search(r'\b(last|previous)\s+quarter\b', t):
        q = (today.month - 1) // 3
        start = _shift_months(date(today.year, q * 3 + 1, 1), -3)
        p = _span(start, _shift_months(start, 3) - timedelta(days=1), 'last quarter')
    elif re.search(r'\b(this|current)\s+quarter\b', t):
        q = (today.month - 1) // 3
        p = _span(date(today.year, q * 3 + 1, 1), today, 'this quarter')
    elif re.search(r'\b(last|previous)\s+year\b', t):
        p = _span(date(today.year - 1, 1, 1), date(today.year - 1, 12, 31), str(today.year - 1))
    elif re.search(r'\b(this|current)\s+year\b', t):
        p = _span(date(today.year, 1, 1), today, 'this year')
    elif re.search(r'\b(last|past|pichh?le)\s+(\d{1,3})\s*(days?|din)\b', t):
        n = int(re.search(r'(\d{1,3})\s*(days?|din)', t).group(1))
        p = _span(today - timedelta(days=n - 1), today, 'last %d days' % n)
    elif re.search(r'\b(last|past|previous)\s+week\b', t):
        start = today - timedelta(days=today.weekday() + 7)
        p = _span(start, start + timedelta(days=6), 'last week')
    elif re.search(r'\b(today|aaj)\b', t):
        p = _span(today, today, 'today')
    else:
        m = re.search(r'\b(' + '|'.join(sorted(MONTHS, key=len, reverse=True)) + r')[a-z]*\s*(\d{4})?\b', t)
        if m and len(m.group(1)) >= 3:
            mo = MONTHS[m.group(1)]
            y = int(m.group(2)) if m.group(2) else (today.year if mo <= today.month else today.year - 1)
            a, b = _month_bounds(y, mo)
            p = _span(a, b, a.strftime('%B %Y'))
    if not p:
        return None, None
    a, b = date.fromisoformat(p['from']), date.fromisoformat(p['to'])
    n = (b - a).days + 1
    if a.day == 1 and b == _month_bounds(b.year, b.month)[1] and n <= 31:
        pa, pb = _month_bounds(*(_shift_months(a, -1).timetuple()[:2]))
    else:
        pb = a - timedelta(days=1)
        pa = pb - timedelta(days=n - 1)
    return p, _span(pa, pb, 'the period before')


def last_month(today=None):
    today = today or date.today()
    a, b = _month_bounds(*(_shift_months(today.replace(day=1), -1).timetuple()[:2]))
    pa, pb = _month_bounds(*(_shift_months(a, -1).timetuple()[:2]))
    return _span(a, b, a.strftime('%B %Y')), _span(pa, pb, 'the month before')


WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']


def date_of(text, today=None):
    """A single day the request names — for a task — or None."""
    t = ' ' + str(text or '').lower() + ' '
    today = today or date.today()
    if re.search(r'\b(day after tomorrow|parso|parson)\b', t):
        return (today + timedelta(days=2)).isoformat()
    if re.search(r'\b(tomorrow|tmrw|kal)\b', t):
        return (today + timedelta(days=1)).isoformat()
    if re.search(r'\b(today|aaj)\b', t):
        return today.isoformat()
    m = re.search(r'\b(\d{4}-\d{2}-\d{2})\b', t)
    if m:
        return m.group(1)
    m = re.search(r'\bnext\s+(' + '|'.join(WEEKDAYS) + r')\b', t)
    if m:
        d = (WEEKDAYS.index(m.group(1)) - today.weekday()) % 7 or 7
        return (today + timedelta(days=d)).isoformat()
    m = re.search(r'\b(\d{1,2})(?:st|nd|rd|th)?\s+(' + '|'.join(sorted(MONTHS, key=len, reverse=True)) + r')[a-z]*\b', t)
    if m:
        mo, dd = MONTHS[m.group(2)], int(m.group(1))
        y = today.year if (mo, dd) >= (today.month, today.day) else today.year + 1
        try:
            return date(y, mo, dd).isoformat()
        except ValueError:
            return None
    return None


def entities(text, context=None):
    context = context or {}
    t = ' ' + str(text or '').lower() + ' '
    period, prev = period_of(text)
    group = 'rm' if re.search(r'\b(rms?|relationship managers?|employees?)\b', t) else 'partner' if re.search(r'\bpartners?\b', t) else 'branch'
    title = 'Follow-up call' if re.search(r'follow[- ]?up|call', t) else 'Review meeting' if re.search(r'\breview\b', t) else 'Task'
    return {
        'text': str(text or ''),
        'period': period, 'prevPeriod': prev,
        'date': date_of(text),
        'groupBy': group,
        'family': bool(re.search(r'\b(family|families|parivar|household|combined)\b', t)),
        'title': title,
        'wantsDaily': bool(re.search(r'\b(daily|today\'?s|day end|eod)\s+(report|summary|update)\b', t)),
        'contextClientId': context.get('clientId') or '',
    }
