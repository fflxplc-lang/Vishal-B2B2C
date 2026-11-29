"""Learning from history.

Every upload is kept as a version. Uploads with the same set of columns form
a family (this month's sales sheet and last month's), and RIA reads a family
as one long history: where two versions cover the same dates, the newer one
wins, so a corrected re-upload replaces what it corrects instead of counting
twice. A version marked as wrong or outdated is excluded from all of this.

Forecasting models are kept per family and figure, with how well they did in
backtests. When newer data arrives RIA checks the last forecast against what
actually happened — the measure of whether its models are any good — and
retrains on the longer history.
"""
import pandas as pd

from .analyses.base import Out, Table, fmt_num, fmt_pct, fv, human, pct, norm


def tables_of(payload):
    return [(title, df, types, rep) for title, df, types, rep in payload.get('tables', [])]


def main_table(payload, title=None):
    ts = tables_of(payload)
    if not ts:
        return None
    if title:
        for t in ts:
            if t[0] == title:
                return t
    return max(ts, key=lambda t: len(t[1]))


def family_history(store, family, title=None, upto_version=None):
    """-> (DataFrame, types, [version ids used], date column or None)."""
    vs = store.family_versions(family)
    if upto_version:
        cut = next((i for i, v in enumerate(vs) if v['id'] == upto_version), None)
        if cut is not None:
            vs = vs[:cut + 1]
    parts, used, types = [], [], None
    for v in vs:
        try:
            payload = store.load_version(v['id'])
        except OSError:
            continue
        t = main_table(payload, title)
        if not t:
            continue
        _, df, ty, _ = t
        # Columns are matched by name, whatever their case or order.
        df = df.rename(columns={c: norm(c) for c in df.columns})
        ty = {norm(c): k for c, k in ty.items()}
        types = ty if types is None else {**ty, **types}
        parts.append((v, df))
        used.append(v['id'])
    if not parts:
        return None, None, [], None
    date = next((c for c, k in types.items() if k == 'date'), None)
    if date and len(parts) > 1:
        kept = []
        # Newest first: each version claims its date range; older rows inside a claimed range are dropped.
        claimed = []
        for v, df in reversed(parts):
            d = df[date] if date in df.columns else None
            if d is None or d.dropna().empty:
                kept.append(df)
                continue
            mask = pd.Series(True, index=df.index)
            for lo, hi in claimed:
                mask &= ~((df[date] >= lo) & (df[date] <= hi))
            kept.append(df[mask])
            claimed.append((d.min(), d.max()))
        hist = pd.concat(kept[::-1], ignore_index=True)
    elif len(parts) > 1:
        hist = parts[-1][1]          # no dates to line them up by: the latest version stands for the family
        used = used[-1:]
    else:
        hist = parts[0][1]
    return hist, types, used, date


def compare_versions(store, new_vid, old_vid, out: Out, measure_hint=None):
    """What changed between two versions of a dataset."""
    nv, ov = store.version(new_vid), store.version(old_vid)
    if not nv or not ov:
        out.cannot('One of the two versions could not be found.')
        return
    a, b = main_table(store.load_version(new_vid)), main_table(store.load_version(old_vid))
    if not a or not b:
        out.cannot('One of the versions holds no table to compare.')
        return
    _, da, ta, _ = a
    _, db, tb, _ = b
    na, nb = {norm(c): c for c in da.columns}, {norm(c): c for c in db.columns}
    added = [na[k] for k in na if k not in nb]
    removed = [nb[k] for k in nb if k not in na]
    out.kpis([{'label': f"Rows (v{nv['n']} vs v{ov['n']})", 'value': f'{fmt_num(len(da))} vs {fmt_num(len(db))}',
               'delta': pct(len(da), len(db))},
              {'label': 'Columns added', 'value': str(len(added))},
              {'label': 'Columns removed', 'value': str(len(removed))},
              {'label': 'Uploaded', 'value': f"{nv['created'][:10]} vs {ov['created'][:10]}"}],
             title='This upload compared with the previous version')
    if added or removed:
        out.insight('fact', ('Added columns: ' + ', '.join(added) + '. ' if added else '') + ('Removed columns: ' + ', '.join(removed) + '.' if removed else ''))
    rows = []
    common = [k for k in na if k in nb]
    for k in common:
        ca, cb = na[k], nb[k]
        if ta.get(ca) in ('number', 'money', 'percent') and tb.get(cb) in ('number', 'money', 'percent'):
            sa, sb = float(da[ca].sum()), float(db[cb].sum())
            t = Table('x', da, ta, {})
            rows.append([human(ca), fv(t, ca, sb), fv(t, ca, sa), fv(t, ca, sa - sb), fmt_pct(pct(sa, sb))])
    if rows:
        out.table('Totals: previous version → this version', ['Column', f"v{ov['n']}", f"v{nv['n']}", 'Difference', 'Change'], rows)
    for k in common:
        ca, cb = na[k], nb[k]
        if ta.get(ca) == 'date' and tb.get(cb) == 'date' and da[ca].notna().any() and db[cb].notna().any():
            out.insight('fact', f"{human(ca)} covers {da[ca].min():%d %b %Y} – {da[ca].max():%d %b %Y} now, "
                                f"against {db[cb].min():%d %b %Y} – {db[cb].max():%d %b %Y} before.")
            break
    # Keys that appeared or disappeared (clients, folios, partners…)
    key = next((na[k] for k in common if ta.get(na[k]) == 'id' and da[na[k]].nunique() > 0.8 * len(da)), None)
    if key:
        ka, kb = set(da[key].astype(str)), set(db[nb[norm(key)]].astype(str))
        new, gone = ka - kb, kb - ka
        out.insight('fact', f'{human(key)}: {len(new)} new, {len(gone)} no longer present, {len(ka & kb)} in both.')
        if gone and len(gone) <= 15:
            out.insight('watch', f'No longer present: ' + ', '.join(sorted(gone)[:15]) + '.')
    for k in common:
        ca, cb = na[k], nb[k]
        if ta.get(ca) == 'category' and tb.get(cb) == 'category':
            pa = da[ca].astype(str).value_counts(normalize=True)
            pb = db[cb].astype(str).value_counts(normalize=True)
            j = pd.concat([pa, pb], axis=1).fillna(0)
            j.columns = ['a', 'b']
            j['d'] = (j['a'] - j['b']) * 100
            big = j[j['d'].abs() >= 10]
            if len(big):
                out.insight('watch', f'{human(ca)} mix shifted: ' + ', '.join(f"{i} {r['b'] * 100:.0f}% → {r['a'] * 100:.0f}%" for i, r in big.head(4).iterrows()) + '.')
    out.calc(f"Version {nv['n']} ({nv['filename']}, {nv['created'][:10]}) against version {ov['n']} ({ov['filename']}, {ov['created'][:10]}); columns matched by name.")


def model_key(family, measure, date):
    return f'{family}:{norm(measure or "rows")}:{norm(date or "")}'


def remember_forecast(store, key, label, fc, versions):
    """Keep the model a forecast used, and its predictions, so the next
    upload can check them against what really happened."""
    f = fc['fit']
    s = fc['series']
    preds = []
    step = {'MS': pd.DateOffset(months=1), 'QS': pd.DateOffset(months=3), 'W-MON': pd.Timedelta(days=7), 'D': pd.Timedelta(days=1)}[fc['freq']]
    for i, v in enumerate(f['values']):
        preds.append({'period': (s.index[-1] + step * (i + 1)).date().isoformat(), 'value': v})
    prev = store.latest_model(key)
    if prev and prev['method'] == f['method'] and prev['periods'] == len(s) and abs((prev['metrics'] or {}).get('mae', 0) - f['mae']) < 1e-9:
        return prev['version'], prev      # nothing new learned
    v = store.save_model(key, label, f['method'], {'mae': f['mae'], 'mape': f['mape'], 'tests': f['tests'], 'scores': f['scores']},
                         {'freq': fc['freq'], 'unit': fc['unit'], 'predictions': preds, 'last_period': s.index[-1].date().isoformat()},
                         len(s), versions)
    return v, prev


def check_last_forecast(prev, series, out: Out, t=None, measure=None):
    """How the previous model's predictions did against actuals now known."""
    if not prev:
        return None
    preds = (prev.get('params') or {}).get('predictions') or []
    rows, errs = [], []
    for p in preds:
        ts = pd.Timestamp(p['period'])
        if ts in series.index and ts <= series.index[-1]:
            actual = float(series.loc[ts])
            e = pct(p['value'], actual)
            rows.append([p['period'][:7], fv(t, measure, p['value']) if t else fmt_num(p['value']), fv(t, measure, actual) if t else fmt_num(actual), fmt_pct(e)])
            if e is not None:
                errs.append(abs(e))
    if not rows:
        return None
    out.table(f"How the previous forecast did (model v{prev['version']}, trained {prev['trained'][:10]})",
              ['Period', 'Forecast then', 'Actual', 'Miss'], rows)
    if errs:
        avg = sum(errs) / len(errs)
        out.insight('learning', f"The previous forecast missed actuals by {avg:.0f}% on average over {len(errs)} period(s); "
                                "the model has been retrained on the longer history.")
        return avg
    return None
