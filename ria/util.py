"""Small shared helpers: JSON-safe values, number formatting, names."""
import math
import re
import datetime as _dt

import numpy as np
import pandas as pd


def jsonable(v):
    """A value json.dumps can take: numpy scalars to Python, NaN/inf to None,
    timestamps to ISO dates, containers recursively."""
    if v is None:
        return None
    if isinstance(v, (str, bool)):
        return v
    if isinstance(v, (np.bool_,)):
        return bool(v)
    if isinstance(v, (int, np.integer)):
        return int(v)
    if isinstance(v, (float, np.floating)):
        f = float(v)
        return None if (math.isnan(f) or math.isinf(f)) else f
    if isinstance(v, (pd.Timestamp, _dt.datetime, _dt.date)):
        try:
            if pd.isna(v):
                return None
        except (TypeError, ValueError):
            pass
        return v.isoformat()[:10] if isinstance(v, _dt.date) and not isinstance(v, _dt.datetime) else pd.Timestamp(v).isoformat()
    if isinstance(v, dict):
        return {str(k): jsonable(x) for k, x in v.items()}
    if isinstance(v, (list, tuple, set)):
        return [jsonable(x) for x in v]
    if isinstance(v, (pd.Period,)):
        return str(v)
    try:
        if pd.isna(v):
            return None
    except (TypeError, ValueError):
        pass
    return str(v)


def fmt_num(v, money=False, digits=None):
    """1234567.8 -> '12,34,567.8' in Indian grouping; money adds the rupee sign
    and reads lakhs / crores for large amounts."""
    if v is None:
        return '—'
    try:
        f = float(v)
    except (TypeError, ValueError):
        return str(v)
    if math.isnan(f) or math.isinf(f):
        return '—'
    if money:
        a = abs(f)
        sign = '-' if f < 0 else ''
        if a >= 1e7:
            return f'{sign}₹{a / 1e7:,.2f} Cr'
        if a >= 1e5:
            return f'{sign}₹{a / 1e5:,.2f} L'
        return f'{sign}₹{indian(a, 0 if a >= 100 else 2)}'
    if digits is None:
        digits = 0 if abs(f) >= 100 or float(f).is_integer() else 2
    return ('-' if f < 0 else '') + indian(abs(f), digits)


def indian(a, digits=0):
    s = f'{a:.{digits}f}'
    whole, _, frac = s.partition('.')
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        head = re.sub(r'(\d)(?=(\d\d)+$)', r'\1,', head)
        whole = head + ',' + tail
    return whole + ('.' + frac if frac else '')


def pct(a, b):
    """Percentage change from b to a, or None when b is zero/missing."""
    try:
        if b in (None, 0) or pd.isna(b):
            return None
        return (float(a) - float(b)) / abs(float(b)) * 100.0
    except (TypeError, ValueError):
        return None


def fmt_pct(p, signed=True):
    if p is None:
        return '—'
    return (f'{p:+.1f}%' if signed else f'{p:.1f}%')


def norm(s):
    """'Partner Name ' -> 'partner name' — for matching words to columns."""
    s = re.sub(r'([a-z])([A-Z])', r'\1 \2', str(s or ''))
    return re.sub(r'[^a-z0-9]+', ' ', s.lower()).strip()


def human(col):
    """'executionDate' -> 'Execution Date'."""
    n = norm(col)
    return ' '.join(w.capitalize() if w not in ('id', 'rm', 'aum', 'sip', 'fq', 'kyc', 'nav') else w.upper() for w in n.split()) or str(col)
