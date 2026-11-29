"""What every analysis shares: the table it works on and the result it writes.

A Table is a cleaned DataFrame with its column types and where it came from
(an upload and its version, a BOSS store, an external source). An Out
collects what an analysis found as blocks the page draws — KPI tiles, charts,
tables, insights — plus the plain-language answer, how each figure was
calculated, and anything the data could not support.
"""
import difflib
import re

import numpy as np
import pandas as pd

from ..util import norm, human, jsonable, fmt_num, fmt_pct, pct

NUMERIC = ('number', 'money', 'percent')

# Words people use for a column, and the column names they usually mean.
SYNONYMS = {
    'revenue': ['amount', 'revenue', 'sales', 'business', 'value', 'income'],
    'sales': ['amount', 'sales', 'revenue', 'business', 'value'],
    'business': ['amount', 'business', 'value', 'sales', 'revenue'],
    'performance': ['amount', 'business', 'value', 'sales', 'revenue', 'aum', 'score'],
    'investment': ['amount', 'investment', 'value', 'aum', 'current value', 'market value'],
    'investments': ['amount', 'investment', 'value', 'aum', 'current value', 'market value'],
    'aum': ['aum', 'current value', 'market value', 'value', 'amount'],
    'amount': ['amount', 'value', 'total'],
    'value': ['value', 'amount', 'current value', 'market value'],
    'income': ['income', 'salary', 'amount'],
    'payout': ['payout', 'brokerage', 'commission', 'amount'],
    'brokerage': ['brokerage', 'commission', 'payout', 'amount'],
    'premium': ['premium', 'amount'],
    'score': ['score', 'fq score', 'fq percent', 'rating'],
    'rating': ['rating', 'score'],
    'partner': ['partner', 'partner name', 'partner code', 'referrer'],
    'partners': ['partner', 'partner name', 'partner code', 'referrer'],
    'rm': ['owner', 'rm', 'rm name', 'assigned to', 'relationship manager', 'advisor'],
    'advisor': ['owner', 'rm', 'advisor', 'assigned to'],
    'employee': ['owner', 'employee', 'assigned to', 'name'],
    'branch': ['branch', 'office', 'location', 'city'],
    'city': ['city', 'location', 'branch'],
    'region': ['region', 'zone', 'state', 'branch'],
    'product': ['product category', 'product', 'category', 'scheme', 'investment category'],
    'category': ['category', 'product category', 'type'],
    'scheme': ['scheme', 'scheme name', 'fund', 'product'],
    'source': ['source', 'source of business', 'lead source', 'channel'],
    'status': ['status', 'stage'],
    'stage': ['stage', 'status'],
    'client': ['client', 'client name', 'customer', 'name'],
    'customer': ['client', 'customer', 'client name', 'name'],
    'type': ['type', 'transaction type', 'category'],
    'month': ['month', 'date', 'period'],
}


class Table:
    def __init__(self, name, df, types, source):
        self.name = name
        self.df = df
        self.types = dict(types)
        self.source = dict(source)      # {'kind': 'upload'|'internal'|'external', 'name', ...}

    def cols(self, *kinds):
        return [c for c, t in self.types.items() if t in kinds and c in self.df.columns]

    @property
    def numeric(self):
        return self.cols(*NUMERIC)

    @property
    def dates(self):
        return self.cols('date')

    @property
    def categories(self):
        out = []
        for c in self.cols('category', 'boolean'):
            v = self.df[c].dropna().astype(str)
            if not 1 < v.nunique() <= max(60, len(self.df) // 2):
                continue
            # Free-text answers that happen to repeat are not a grouping.
            if self.types[c] == 'category' and len(v) and (v.str.len().mean() > 30 or v.str.split().str.len().mean() >= 4):
                continue
            out.append(c)
        return out

    @property
    def texts(self):
        """Free-text columns, the wordiest first (feedback before a name)."""
        out = self.cols('text')
        for c in self.cols('category'):
            v = self.df[c].dropna().astype(str)
            if len(v) and (v.str.len().mean() > 12 and v.str.split().str.len().mean() >= 2.5):
                out.append(c)
        words = lambda c: self.df[c].dropna().astype(str).str.split().str.len().mean() or 0
        return sorted(out, key=lambda c: (self.types[c] != 'text', -words(c)))

    def label(self, col):
        return human(col)


def match_column(terms, columns, kinds_ok=None, types=None, cutoff=0.78):
    """The column the question means: a column named in it (word for word, or
    nearly), else one its synonyms name. -> column or None."""
    if not columns:
        return None
    names = {c: norm(c) for c in columns if not kinds_ok or (types and types.get(c) in kinds_ok)}
    if not names:
        return None
    expanded = []
    for term in terms:
        t = norm(term)
        expanded.append(t)
        # plurals: "branches" -> "branch", "partners" -> "partner", "categories" -> "category"
        if t.endswith('ies') and len(t) > 4:
            expanded.append(t[:-3] + 'y')
        elif t.endswith('es') and len(t) > 4 and t[-3] in 'sxhz':
            expanded.append(t[:-2])
        elif t.endswith('s') and not t.endswith('ss') and len(t) > 3:
            expanded.append(t[:-1])
    for t in expanded:
        if not t:
            continue
        # exact, then the column name contains the term (or the term the name)
        for c, n in names.items():
            if n == t:
                return c
        for c, n in names.items():
            if re.search(r'(^| )' + re.escape(t) + r'( |$)', n) or (len(n) > 3 and re.search(r'(^| )' + re.escape(n) + r'( |$)', t)):
                return c
        for syn in SYNONYMS.get(t, []):
            for c, n in names.items():
                if n == syn or re.search(r'(^| )' + re.escape(syn) + r'( |$)', n):
                    return c
        close = difflib.get_close_matches(t, list(names.values()), n=1, cutoff=cutoff)
        if close:
            return next(c for c, n in names.items() if n == close[0])
    return None


class Out:
    def __init__(self):
        self.blocks, self.insights, self.calcs, self.warnings, self.answer = [], [], [], [], []
        self.insufficient = []

    # blocks
    def kpis(self, items, title=None):
        self.blocks.append({'type': 'kpis', 'title': title, 'items': jsonable(items)})

    def chart(self, kind, title, x, series, unit=None, note=None, y_label=None):
        self.blocks.append({'type': 'chart', 'chart': jsonable({'kind': kind, 'title': title, 'x': x, 'series': series,
                                                                 'unit': unit, 'note': note, 'yLabel': y_label})})

    def table(self, title, columns, rows, note=None, numeric_cols=None, money_cols=None):
        self.blocks.append({'type': 'table', 'title': title, 'columns': columns, 'rows': jsonable(rows), 'note': note,
                            'numeric': numeric_cols or [], 'money': money_cols or []})

    def heading(self, text):
        self.blocks.append({'type': 'heading', 'text': text})

    # words
    def say(self, text):
        if text:
            self.answer.append(text)

    def insight(self, kind, text, evidence=None, action=None):
        """A finding; `action` is the next step it suggests, if any — written
        by the analysis that found it, so it says something specific."""
        self.insights.append({'kind': kind, 'text': text, 'evidence': evidence, 'action': action})

    def calc(self, text):
        self.calcs.append(text)

    def warn(self, text):
        if text not in self.warnings:
            self.warnings.append(text)

    def cannot(self, text):
        """The data cannot answer this part: said plainly, never guessed."""
        self.insufficient.append(text)
        self.warn(text)


# ---- helpers shared by the time-based analyses ---------------------------------
def in_progress(s_index_last, freq, last_date):
    """True when the latest period has not ended yet (data stops inside it, and so does today)."""
    if freq not in ('MS', 'QS', 'W-MON'):
        return False
    end = s_index_last + {'MS': pd.DateOffset(months=1), 'QS': pd.DateOffset(months=3), 'W-MON': pd.Timedelta(days=7)}[freq]
    return last_date < end - pd.Timedelta(days=1) and pd.Timestamp.today().normalize() < end


def pick_freq(dates):
    d = pd.to_datetime(dates).dropna()
    if d.empty:
        return 'MS', 'month'
    span = (d.max() - d.min()).days
    if span > 3 * 365:
        return 'QS', 'quarter'
    if span >= 75:
        return 'MS', 'month'
    if span >= 21:
        return 'W-MON', 'week'
    return 'D', 'day'


def period_label(ts, unit):
    ts = pd.Timestamp(ts)
    if unit == 'quarter':
        return f'Q{(ts.month - 1) // 3 + 1} {ts.year}'
    if unit == 'month':
        return ts.strftime('%b %Y')
    if unit == 'week':
        return 'Wk of ' + ts.strftime('%d %b %Y')
    return ts.strftime('%d %b %Y')


def aggregate(df, date, measure, freq, how='sum'):
    """-> Series indexed by period start: the measure summed per period (or
    rows counted when there is no measure), gaps filled with zero."""
    d = df[[date] + ([measure] if measure else [])].dropna(subset=[date])
    if d.empty:
        return pd.Series(dtype=float)
    key = d[date].dt.to_period({'MS': 'M', 'QS': 'Q', 'W-MON': 'W-SUN', 'D': 'D'}[freq]).dt.start_time
    if measure:
        if how == 'mean':
            s = d.groupby(key)[measure].mean()
        else:
            s = d.groupby(key)[measure].sum()
    else:
        s = d.groupby(key).size().astype(float)
    full = pd.date_range(s.index.min(), s.index.max(), freq=freq if freq != 'W-MON' else 'W-MON')
    if freq == 'W-MON':
        full = pd.date_range(s.index.min(), s.index.max(), freq='7D')
    return s.reindex(full, fill_value=0.0).astype(float)


def window_filter(df, date, window, reference=None):
    """Rows inside the window the question named ('last 6 months', '2025',
    'this quarter'). -> (filtered df, (start, end), note)."""
    if not window or not date:
        return df, None, ''
    d = df[date].dropna()
    if d.empty:
        return df, None, ''
    latest = d.max()
    today = pd.Timestamp.today().normalize()
    # Relative windows count back from today, unless the data stops well
    # before today (an old export): then from the last date in it.
    ref = reference or (today if latest >= today - pd.Timedelta(days=45) else latest.normalize())
    kind = window.get('kind')
    if kind == 'last':
        n, unit = window['n'], window['unit']
        start = ref - {'day': pd.DateOffset(days=n), 'week': pd.DateOffset(weeks=n), 'month': pd.DateOffset(months=n),
                       'quarter': pd.DateOffset(months=3 * n), 'year': pd.DateOffset(years=n)}[unit]
        end = ref + pd.Timedelta(days=1)
    elif kind == 'this':
        unit = window['unit']
        start = {'month': ref.replace(day=1), 'quarter': ref.to_period('Q').start_time, 'year': ref.replace(month=1, day=1),
                 'week': ref - pd.Timedelta(days=ref.weekday())}[unit]
        end = ref + pd.Timedelta(days=1)
    elif kind == 'previous':
        unit = window['unit']
        cur = {'month': ref.replace(day=1), 'quarter': ref.to_period('Q').start_time, 'year': ref.replace(month=1, day=1)}[unit]
        start = cur - {'month': pd.DateOffset(months=1), 'quarter': pd.DateOffset(months=3), 'year': pd.DateOffset(years=1)}[unit]
        end = cur
    elif kind == 'year':
        start, end = pd.Timestamp(year=window['year'], month=1, day=1), pd.Timestamp(year=window['year'] + 1, month=1, day=1)
    elif kind == 'quarter':
        start = pd.Timestamp(year=window['year'], month=3 * (window['q'] - 1) + 1, day=1)
        end = start + pd.DateOffset(months=3)
    elif kind == 'since':
        y = window.get('year') or (ref.year if window['month'] <= ref.month else ref.year - 1)
        start, end = pd.Timestamp(year=y, month=window['month'], day=1), ref + pd.Timedelta(days=1)
    elif kind == 'range':
        start, end = pd.Timestamp(window['start']), pd.Timestamp(window['end']) + pd.Timedelta(days=1)
    else:
        return df, None, ''
    mask = (df[date] >= start) & (df[date] < end)
    note = f"{window.get('label', '')}: {start.date().isoformat()} to {(end - pd.Timedelta(days=1)).date().isoformat()}"
    if reference is None and ref != today:
        note += f' (counted back from the last date in the data, {ref.date().isoformat()})'
    return df[mask], (start, end), note


__all__ = ['Table', 'Out', 'match_column', 'aggregate', 'pick_freq', 'period_label', 'window_filter',
           'NUMERIC', 'fmt_num', 'fmt_pct', 'pct', 'human', 'norm', 'np', 'pd']


def fv(t, col, v):
    """A value written the way its column reads: ₹ for money, % for percent."""
    typ = t.types.get(col) if col else None
    if typ == 'money':
        return fmt_num(v, money=True)
    if typ == 'percent':
        return '—' if v is None or pd.isna(v) else f'{float(v):.1f}%'
    return fmt_num(v)


def measure_name(t, measure):
    return t.label(measure) if measure else 'Records'


def agg_by(df, dim, measure, how='sum'):
    """-> DataFrame [dim, value, rows] sorted by value desc."""
    d = df[df[dim].notna() & (df[dim].astype(str).str.strip() != '')]
    if measure:
        g = d.groupby(d[dim].astype(str))[measure].agg(['sum', 'mean', 'count'])
        g['value'] = g['mean'] if how == 'mean' else g['sum']
    else:
        g = d.groupby(d[dim].astype(str)).size().to_frame('count')
        g['value'] = g['count'].astype(float)
    g = g.rename(columns={'count': 'rows'}).reset_index().rename(columns={dim: 'key'})
    return g.sort_values('value', ascending=False).reset_index(drop=True)


__all__ += ['fv', 'measure_name', 'agg_by', 'in_progress']
