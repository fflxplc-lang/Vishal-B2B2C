"""Cleaning a table and understanding its columns.

Every column gets a type — number, money, percent, date, boolean, category,
text or id — read off its values (and its name, where the values are
ambiguous). Amounts written the way this firm writes them are understood:
"₹1,20,000", "1.2 L", "3 Cr", "(500)". Dates are read day-first, as India
writes them. What cleaning did is reported, never hidden: rows dropped,
duplicates removed, values that would not parse.
"""
import hashlib
import re

import numpy as np
import pandas as pd

from .util import norm, jsonable

MONEY_HINT = re.compile(r'amount|aum|value|revenue|sales|income|salary|premium|price|cost|fee|commission|brokerage|payout|business|investment|nav|balance|profit|loss|expense|turnover|sip|lumpsum|corpus|mandate|target|achieved')
DATE_HINT = re.compile(r'date|time|day|month|year|created|updated|at$|on$|dob|joined|period|week|quarter')
ID_HINT = re.compile(r'(^| )(id|code|no|number|pan|folio|arn|euin|mobile|phone|pin|zip|account|ifsc|ref)( |$)')
_NUM_RE = re.compile(r'^\(?[-+]?[\d,]*\.?\d+\)?$')
_SCALE = {'k': 1e3, 'thousand': 1e3, 'l': 1e5, 'lac': 1e5, 'lacs': 1e5, 'lakh': 1e5, 'lakhs': 1e5,
          'm': 1e6, 'mn': 1e6, 'million': 1e6, 'cr': 1e7, 'crore': 1e7, 'crores': 1e7, 'b': 1e9, 'bn': 1e9}


def parse_number(v):
    """'₹ 1,20,000.50' -> 120000.5 · '1.2 L' -> 120000 · '(500)' -> -500 · '12%' -> 12 · else NaN."""
    if v is None:
        return np.nan
    if isinstance(v, (int, float, np.integer, np.floating)):
        return float(v)
    s = str(v).strip().lower()
    if not s or s in ('-', '—', 'na', 'n/a', 'nan', 'none', 'null', 'nil'):
        return np.nan
    s = re.sub(r'(₹|rs\.?|inr|\$|usd)', '', s).strip()
    s = s.replace('%', '').strip()
    scale = 1.0
    m = re.match(r'^(.*?)\s*(k|thousand|l|lac|lacs|lakh|lakhs|m|mn|million|cr|crore|crores|b|bn)$', s)
    if m and re.search(r'\d', m.group(1)):
        s, scale = m.group(1).strip(), _SCALE[m.group(2)]
    s = s.replace(' ', '')
    if not _NUM_RE.match(s):
        return np.nan
    neg = s.startswith('(') and s.endswith(')')
    s = s.strip('()').replace(',', '')
    try:
        f = float(s) * scale
    except ValueError:
        return np.nan
    return -f if neg else f


_ISO = r'^\d{4}-\d{1,2}-\d{1,2}'
_TZ = r'(?:Z|[+-]\d{2}:?\d{2})$'
LOCAL_TZ = 'Asia/Kolkata'


def parse_dates(series):
    """Dates as this firm writes them, without guessing wrong:
    ISO dates ('2026-09-03', BOSS's own) are year-month-day; timestamps with a
    zone ('…T10:15:00Z') are turned into Indian time, so a late-evening entry
    stays on its own day; anything else ('03/09/2026', '3 Sep 2026') is read
    day-first, as India writes it. -> naive datetime Series."""
    s = series.astype(str).str.strip()
    s = s.where(~s.str.lower().isin(['', 'nan', 'nat', 'none', 'null', '-', '—']))
    out = pd.Series(pd.NaT, index=s.index, dtype='datetime64[ns]')
    has = s.notna()
    iso = has & s.str.match(_ISO, na=False)
    zoned = iso & s.str.contains(_TZ, regex=True, na=False)
    naive = iso & ~zoned
    rest = has & ~iso
    if zoned.any():
        z = pd.to_datetime(s[zoned], errors='coerce', utc=True, format='ISO8601')
        out[zoned] = z.dt.tz_convert(LOCAL_TZ).dt.tz_localize(None).astype('datetime64[ns]')
    if naive.any():
        out[naive] = pd.to_datetime(s[naive], errors='coerce', format='ISO8601').astype('datetime64[ns]')
    if rest.any():
        r = s[rest]
        try:
            v = pd.to_datetime(r, errors='coerce', dayfirst=True, format='mixed')
        except (ValueError, TypeError):
            v = pd.to_datetime(r, errors='coerce', dayfirst=True, format='mixed', utc=True)
        if getattr(v.dt, 'tz', None) is not None:
            v = v.dt.tz_convert(LOCAL_TZ).dt.tz_localize(None)
        out[rest] = v.astype('datetime64[ns]')
    return out


def infer_type(name, series):
    """-> (type, converted series)."""
    n = norm(name)
    vals = series.astype(str).str.strip()
    nonblank = vals[~vals.str.lower().isin(['', 'nan', 'none', 'null', 'nat', '-', '—'])]
    if nonblank.empty:
        return 'empty', series
    total = len(nonblank)
    lower = nonblank.str.lower()
    if lower.isin(['yes', 'no', 'true', 'false', 'y', 'n']).mean() >= 0.95:
        return 'boolean', vals.str.lower().map({'yes': True, 'y': True, 'true': True, 'no': False, 'n': False, 'false': False})
    nums = nonblank.map(parse_number)
    num_share = nums.notna().mean()
    looks_id = bool(ID_HINT.search(n)) and not MONEY_HINT.search(n)
    if num_share >= 0.9 and not looks_id:
        conv = vals.map(parse_number)
        if nonblank.str.contains('%').mean() >= 0.5 or re.search(r'percent|pct|ratio|rate|share|growth|return|xirr|cagr', n):
            return 'percent', conv
        if nonblank.str.contains(r'₹|rs\.?|inr|\bcr\b|\blakh|\bl$', case=False, regex=True).mean() >= 0.3 or MONEY_HINT.search(n):
            return 'money', conv
        # A column of small whole numbers that only ever looks like years.
        return 'number', conv
    # Dates: values with separators or month names, parsing at 85%+.
    if nonblank.str.contains(r'\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|[a-z]{3,}\s+\d{1,4}|\d{4}-\d{2}', case=False, regex=True).mean() >= 0.8 or DATE_HINT.search(n):
        d = parse_dates(series)
        if d.notna().sum() >= 0.85 * total:
            return 'date', d
    uniq = nonblank.nunique()
    avg_len = nonblank.str.len().mean()
    if looks_id or (uniq >= 0.95 * total and total >= 20 and avg_len <= 24 and not nonblank.str.contains(' ').mean() > 0.5):
        return 'id', vals
    if avg_len >= 40 or (nonblank.str.split().str.len().mean() >= 6):
        return 'text', vals
    if uniq <= max(50, 0.5 * total) or uniq <= 0.2 * total:
        return 'category', vals.where(vals != '', None)
    return 'text', vals


def clean_table(df, dedupe=True):
    """-> (clean DataFrame with typed columns, {col: type}, report)"""
    report = {'rows_in': int(len(df)), 'cols_in': int(df.shape[1]), 'dropped_empty_rows': 0, 'dropped_empty_cols': 0,
              'duplicates_removed': 0, 'unparsed': {}}
    df = df.copy()
    df.columns = [str(c).strip() for c in df.columns]
    def _tidy(s):
        if pd.api.types.is_numeric_dtype(s) or pd.api.types.is_datetime64_any_dtype(s) or pd.api.types.is_bool_dtype(s):
            return s
        return s.astype(object).where(s.notna(), '').astype(str).str.strip().str.replace(r'\s+', ' ', regex=True)
    strip = df.apply(_tidy)
    blank = strip.apply(lambda s: s.astype(str).str.lower().isin(['', 'nan', 'none', 'null', 'nat']))
    keep_cols = [c for c in strip.columns if not blank[c].all()]
    report['dropped_empty_cols'] = int(len(strip.columns) - len(keep_cols))
    strip, blank = strip[keep_cols], blank[keep_cols]
    rows = ~blank.all(axis=1)
    report['dropped_empty_rows'] = int((~rows).sum())
    strip = strip[rows]
    before = len(strip)
    if dedupe:
        strip = strip.drop_duplicates()
    report['duplicates_removed'] = int(before - len(strip))
    types, out = {}, {}
    for c in strip.columns:
        t, conv = infer_type(c, strip[c])
        types[c] = t
        out[c] = conv
        if t in ('number', 'money', 'percent', 'date'):
            raw_blank = strip[c].astype(str).str.strip().str.lower().isin(['', 'nan', 'none', 'null', 'nat', '-', '—'])
            bad = int((pd.Series(conv, index=strip.index).isna() & ~raw_blank).sum())
            if bad:
                report['unparsed'][c] = bad
    clean = pd.DataFrame(out, index=strip.index).reset_index(drop=True)
    for c, t in types.items():
        if t in ('number', 'money', 'percent'):
            clean[c] = pd.to_numeric(clean[c], errors='coerce')
    report['rows_out'] = int(len(clean))
    return clean, types, report


def profile(df, types):
    cols = []
    for c, t in types.items():
        s = df[c]
        info = {'name': c, 'type': t, 'missing': int(s.isna().sum() + (s.astype(str).str.strip() == '').sum() if t in ('category', 'text', 'id') else s.isna().sum()),
                'unique': int(s.nunique(dropna=True))}
        if t in ('number', 'money', 'percent'):
            x = s.dropna()
            if len(x):
                info.update({'sum': float(x.sum()), 'mean': float(x.mean()), 'median': float(x.median()), 'min': float(x.min()),
                             'max': float(x.max()), 'std': float(x.std()) if len(x) > 1 else 0.0})
        elif t == 'date':
            x = s.dropna()
            if len(x):
                info.update({'min': x.min().date().isoformat(), 'max': x.max().date().isoformat()})
        elif t in ('category', 'boolean'):
            info['top'] = [[str(k), int(v)] for k, v in s.value_counts().head(8).items()]
        elif t == 'text':
            x = s.dropna().astype(str)
            info['avg_length'] = float(x.str.len().mean()) if len(x) else 0.0
        cols.append(info)
    return {'rows': int(len(df)), 'cols': int(df.shape[1]), 'columns': cols, 'fingerprint': fingerprint(types)}


def fingerprint(types):
    """Two uploads with the same columns (whatever their order or case) are
    the same family of data: this month's sales sheet and last month's."""
    key = '|'.join(sorted(f'{norm(c)}:{t}' for c, t in types.items() if t != 'empty'))
    return hashlib.sha1(key.encode()).hexdigest()[:16]


def preview(df, n=8):
    return {'columns': [str(c) for c in df.columns], 'rows': jsonable(df.head(n).astype(object).where(df.head(n).notna(), None).values.tolist())}
