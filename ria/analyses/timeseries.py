"""Analyses over time: trend, comparison between periods or groups,
forecast, and diagnosis of what drove a change."""
import re

from scipy import stats

from . import forecasting
from .base import (Out, aggregate, agg_by, in_progress, fmt_num, fmt_pct, fv, human, measure_name, np, pct, pd, pick_freq,
                   period_label, window_filter)

SEASON = {'MS': 12, 'QS': 4, 'W-MON': 52, 'D': 7}


def _need_date(t, ctx, out):
    if not ctx.get('date'):
        out.cannot('This needs a date column, and the data has none that could be read as dates.')
        return False
    if t.df[ctx['date']].notna().sum() < 2:
        out.cannot('Too few rows have a readable date for a view over time.')
        return False
    return True


def _unit(t, measure):
    return 'money' if t.types.get(measure) == 'money' else None


def trend(t, ctx, out: Out):
    if not _need_date(t, ctx, out):
        return
    df, measure, dim, date = t.df, ctx.get('measure'), ctx.get('dim'), ctx['date']
    freq, unit = ctx.get('freq') or pick_freq(df[date])
    s = aggregate(df, date, measure, freq, ctx.get('how', 'sum'))
    mname = measure_name(t, measure)
    if len(s) < 2:
        out.cannot(f'All dated rows fall in one {unit}; a trend needs at least two.')
        return
    labels = [period_label(i, unit) for i in s.index]
    series = [{'name': mname, 'data': s.round(2).tolist()}]
    if len(s) >= 4:
        roll = s.rolling(3, min_periods=3).mean()
        series.append({'name': '3-period average', 'data': [None if pd.isna(v) else round(v, 2) for v in roll], 'dashed': True})
    out.chart('line', f'{mname} per {unit}', labels, series, unit=_unit(t, measure))
    last, prev = float(s.iloc[-1]), float(s.iloc[-2])
    ch = pct(last, prev)
    x = np.arange(len(s))
    reg = stats.linregress(x, s.values) if len(s) >= 3 and s.std() > 0 else None
    mean = float(s.mean())
    slope_pct = (reg.slope / mean * 100) if reg is not None and mean else None
    direction = 'flat'
    if reg is not None and reg.pvalue < 0.1 and slope_pct is not None and abs(slope_pct) >= 1:
        direction = 'rising' if reg.slope > 0 else 'falling'
    best_i, worst_i = int(s.values.argmax()), int(s.values.argmin())
    out.kpis([{'label': f'Latest {unit} ({labels[-1]})', 'value': fv(t, measure, last) if measure else fmt_num(last)},
              {'label': f'vs previous {unit}', 'value': fmt_pct(ch), 'delta': ch},
              {'label': f'Average per {unit}', 'value': fv(t, measure, mean) if measure else fmt_num(mean)},
              {'label': 'Trend', 'value': direction.capitalize() + (f' ({slope_pct:+.1f}%/{unit})' if direction != 'flat' and slope_pct is not None else '')}])
    out.calc(f'Each point = {"average" if ctx.get("how") == "mean" else "sum"} of {human(measure) if measure else "rows"} in the {unit}; '
             f'{unit}s with no rows count as zero. Trend = least-squares line through the {len(s)} points'
             + (f' (slope {reg.slope:,.2f} per {unit}, p = {reg.pvalue:.3f}; "rising/falling" only when p < 0.1).' if reg is not None else '.'))
    if in_progress(s.index[-1], freq, df[date].max()):
        out.warn(f'{labels[-1]} is still in progress (data up to {df[date].max():%d %b %Y}), so it is not directly comparable with complete {unit}s.')
    elif len(s) >= 3 and s.iloc[-1] == 0 and s.iloc[-2] != 0:
        out.warn(f'The latest {unit} is zero — it may simply not be complete yet.')
    text = f'{mname} was {fv(t, measure, last) if measure else fmt_num(last)} in {labels[-1]}'
    text += f' ({fmt_pct(ch)} vs {labels[-2]}).' if ch is not None else '.'
    text += {'rising': f' Over the {len(s)} {unit}s the trend is upward.', 'falling': f' Over the {len(s)} {unit}s the trend is downward.',
             'flat': f' Over the {len(s)} {unit}s there is no clear upward or downward trend.'}[direction]
    out.say(text)
    out.insight('fact', f'Best {unit}: {labels[best_i]} ({fv(t, measure, s.iloc[best_i]) if measure else fmt_num(s.iloc[best_i])}); '
                        f'weakest: {labels[worst_i]} ({fv(t, measure, s.iloc[worst_i]) if measure else fmt_num(s.iloc[worst_i])}).')
    # A run of consecutive declines.
    run = 0
    for a, b in zip(s.values[::-1][:-1], s.values[::-1][1:]):
        if a < b:
            run += 1
        else:
            break
    if run >= 2:
        out.insight('risk', f'{mname} has fallen {run} {unit}s in a row.',
                    action=f'Review the {run}-{unit} decline in {mname.lower()} with the teams responsible and agree a recovery plan.')
    if direction == 'falling':
        out.insight('risk', f'{mname} is on a downward trend ({slope_pct:+.1f}% of the average per {unit}).')
    # By group: which values rise and which decline.
    if dim:
        _by_group(t, ctx, out, s.index, freq, unit)


def _by_group(t, ctx, out, index, freq, unit):
    df, measure, dim, date = t.df, ctx.get('measure'), ctx['dim'], ctx['date']
    a = agg_by(df, dim, measure)
    keys = a['key'].head(6).tolist()
    series, rows = [], []
    for k in a['key'].head(30):
        sub = df[df[dim].astype(str) == k]
        s = aggregate(sub, date, measure, freq).reindex(index, fill_value=0.0)
        if k in keys:
            series.append({'name': k, 'data': s.round(2).tolist()})
        half = max(1, len(s) // 2)
        first, second = float(s.iloc[:half].sum()), float(s.iloc[half:].sum())
        slope = stats.linregress(np.arange(len(s)), s.values).slope if len(s) >= 3 and s.std() > 0 else 0.0
        rows.append((k, first, second, pct(second, first), slope))
    if len(series) >= 2:
        out.chart('line', f'{measure_name(t, measure)} per {unit} by {human(dim)}', [period_label(i, unit) for i in index], series,
                  unit=_unit(t, measure), note='Largest 6')
    declining = sorted([r for r in rows if r[3] is not None and r[3] < -10], key=lambda r: r[2] - r[1])
    growing = sorted([r for r in rows if r[3] is not None and r[3] > 10], key=lambda r: r[1] - r[2])
    tab = [[r[0], fv(t, measure, r[1]) if measure else fmt_num(r[1]), fv(t, measure, r[2]) if measure else fmt_num(r[2]), fmt_pct(r[3])]
           for r in sorted(rows, key=lambda r: (r[3] if r[3] is not None else 0))]
    out.table(f'{human(dim)}: first half vs second half of the period', [human(dim), 'First half', 'Second half', 'Change'], tab[:25],
              note='Sorted from the steepest decline')
    if declining:
        out.insight('risk', 'Declining: ' + ', '.join(f'{r[0]} ({fmt_pct(r[3])})' for r in declining[:5]) + '.',
                    action=f"Look into the decline in {', '.join(r[0] for r in declining[:3])} first.")
    if growing:
        out.insight('opportunity', 'Growing: ' + ', '.join(f'{r[0]} ({fmt_pct(r[3])})' for r in growing[:5]) + '.',
                    action=f"Find out what is driving growth in {', '.join(r[0] for r in growing[:3])} and whether it can be repeated elsewhere.")


def _previous_window(df, date, rng):
    """The period to compare with: for a window that starts on the 1st, the
    same days of the previous month(s) (1–15 Nov against 1–15 Oct; all of Oct
    against all of Sep); otherwise the equal-length stretch just before."""
    start, end = rng
    if start.day == 1:
        last = end - pd.Timedelta(days=1)
        k = (last.year * 12 + last.month) - (start.year * 12 + start.month) + 1
        p0 = start - pd.DateOffset(months=k)
        p1 = min(p0 + (end - start), start)
        if last.month != (end).month or end.day == 1:      # whole months: the whole previous months
            p1 = start
    else:
        span = end - start
        p0, p1 = start - span, start
    return df[(df[date] >= p0) & (df[date] < p1)], (p0, p1)


def compare(t, ctx, out: Out):
    """Period vs period (the window asked about vs the one before it, or vs the
    same window a year earlier), or group vs group (equity vs debt)."""
    df, measure, dim, date = t.df, ctx.get('measure'), ctx.get('dim'), ctx.get('date')
    mname = measure_name(t, measure)
    values = ctx.get('values') or []
    if dim and len(values) >= 2:
        return _compare_groups(t, ctx, out, values)
    if not _need_date(t, ctx, out):
        if dim:
            return _compare_groups(t, ctx, out, [])
        return
    full = ctx.get('full_df', df)
    if ctx.get('range'):
        cur_rng = ctx['range']
        cur = full[(full[date] >= cur_rng[0]) & (full[date] < cur_rng[1])]
    else:
        freq, unit = pick_freq(full[date])
        last = full[date].max()
        p = {'MS': 'M', 'QS': 'Q', 'W-MON': 'W-SUN', 'D': 'D'}[freq]
        start = last.to_period(p).start_time
        cur_rng = (start, last.normalize() + pd.Timedelta(days=1))
        cur = full[(full[date] >= cur_rng[0]) & (full[date] < cur_rng[1])]
    if ctx.get('yoy'):
        prev_rng = (cur_rng[0] - pd.DateOffset(years=1), cur_rng[1] - pd.DateOffset(years=1))
        prev = full[(full[date] >= prev_rng[0]) & (full[date] < prev_rng[1])]
        what = 'the same period a year earlier'
    else:
        prev, prev_rng = _previous_window(full, date, cur_rng)
        what = 'the period just before it'
    def tot(d):
        return float(d[measure].sum()) if measure else float(len(d))
    a, b = tot(cur), tot(prev)
    ch = pct(a, b)
    fmt = (lambda v: fv(t, measure, v)) if measure else fmt_num
    lab = lambda r: f"{r[0]:%d %b %Y} – {(r[1] - pd.Timedelta(days=1)):%d %b %Y}"
    out.kpis([{'label': 'Current: ' + lab(cur_rng), 'value': fmt(a)},
              {'label': 'Comparison: ' + lab(prev_rng), 'value': fmt(b)},
              {'label': 'Change', 'value': fmt_pct(ch), 'delta': ch},
              {'label': 'Difference', 'value': fmt(a - b)}])
    out.calc(f'{mname} summed over each period: current {lab(cur_rng)} ({len(cur)} rows) vs {what}, {lab(prev_rng)} ({len(prev)} rows). '
             'Change = (current − comparison) ÷ comparison.')
    if len(prev) == 0:
        out.cannot(f'There is no data for {what} ({lab(prev_rng)}), so no comparison can be made.')
        out.say(f'{mname} for {lab(cur_rng)} is {fmt(a)}; there is no data for {what} to compare with.')
        return
    out.say(f'{mname} for {lab(cur_rng)} is {fmt(a)}, against {fmt(b)} for {what} — {fmt_pct(ch)}.')
    if measure and len(cur) and len(prev):
        ca, cb = a / len(cur), b / len(prev)
        out.insight('fact', f'Rows: {len(cur)} vs {len(prev)} ({fmt_pct(pct(len(cur), len(prev)))}); average per row {fmt(ca)} vs {fmt(cb)} ({fmt_pct(pct(ca, cb))}).')
    if dim:
        ga, gb = agg_by(cur, dim, measure), agg_by(prev, dim, measure)
        m = pd.merge(ga[['key', 'value']], gb[['key', 'value']], on='key', how='outer', suffixes=('_a', '_b')).fillna(0.0)
        m['diff'] = m['value_a'] - m['value_b']
        m = m.reindex(m['diff'].abs().sort_values(ascending=False).index).head(15)
        out.chart('bar', f'{mname} by {human(dim)}: current vs comparison', m['key'].tolist(),
                  [{'name': 'Current', 'data': m['value_a'].round(2).tolist()}, {'name': 'Comparison', 'data': m['value_b'].round(2).tolist()}],
                  unit=_unit(t, measure))
        out.table(f'Change by {human(dim)}', [human(dim), 'Current', 'Comparison', 'Difference', 'Change'],
                  [[r['key'], fmt(r['value_a']), fmt(r['value_b']), fmt(r['diff']), fmt_pct(pct(r['value_a'], r['value_b']))] for _, r in m.iterrows()])


def _compare_groups(t, ctx, out, values):
    df, measure, dim, date = t.df, ctx.get('measure'), ctx['dim'], ctx.get('date')
    keys = df[dim].astype(str)
    if values:
        lower = {v.lower(): v for v in keys.unique()}
        chosen = []
        for v in values:
            hit = lower.get(v.lower()) or next((k for lk, k in lower.items() if v.lower() in lk), None) \
                or next((k for lk, k in sorted(lower.items(), key=lambda kv: -len(kv[0])) if len(lk) >= 3 and re.search(r'(^| )' + re.escape(lk) + r'( |$)', v.lower())), None)
            if hit and hit not in chosen:
                chosen.append(hit)
        missing = [v for v in values if not any(v.lower() in c.lower() or c.lower() in v.lower() for c in chosen)]
        if missing:
            out.warn(f"Not found in {human(dim)}: {', '.join(missing)}.")
    else:
        chosen = agg_by(df, dim, measure)['key'].head(5).tolist()
    if len(chosen) < 2:
        out.cannot(f'Need at least two {human(dim)} values to compare.')
        return
    fmt = (lambda v: fv(t, measure, v)) if measure else fmt_num
    rows, totals = [], []
    for k in chosen:
        sub = df[keys == k]
        tot = float(sub[measure].sum()) if measure else float(len(sub))
        avg = float(sub[measure].mean()) if measure and len(sub) else None
        totals.append(tot)
        rows.append([k, fmt(tot), int(len(sub)), fmt(avg) if avg is not None else '—'])
    out.chart('bar', f'{measure_name(t, measure)}: ' + ' vs '.join(chosen), chosen,
              [{'name': measure_name(t, measure), 'data': [round(v, 2) for v in totals]}], unit=_unit(t, measure))
    out.table('Comparison', [human(dim), 'Total', 'Rows', 'Average per row'], rows)
    i = int(np.argmax(totals))
    j = int(np.argmin(totals))
    if totals[j] and totals[i] / totals[j] >= 1.5:
        rel = f'{totals[i] / totals[j]:.1f}× {chosen[j]} ({fmt(totals[j])})'
    elif totals[j]:
        rel = f'{fmt_pct(pct(totals[i], totals[j]), signed=False)} more than {chosen[j]} ({fmt(totals[j])})'
    else:
        rel = f'against nothing for {chosen[j]}'
    word = 'highest' if len(chosen) > 2 else 'higher'
    out.say(f'{chosen[i]} has the {word} {measure_name(t, measure)} ({fmt(totals[i])}), {rel}.')
    if date and df[date].notna().sum() >= 3:
        freq, unit = pick_freq(df[date])
        idx = aggregate(df, date, measure, freq).index
        series = [{'name': k, 'data': aggregate(df[keys == k], date, measure, freq).reindex(idx, fill_value=0.0).round(2).tolist()} for k in chosen]
        out.chart('line', f'{measure_name(t, measure)} per {unit}', [period_label(x, unit) for x in idx], series, unit=_unit(t, measure))


def forecast(t, ctx, out: Out, registry=None):
    if not _need_date(t, ctx, out):
        return None
    df, measure, date = t.df, ctx.get('measure'), ctx['date']
    freq, unit = pick_freq(df[date])
    s = aggregate(df, date, measure, freq, ctx.get('how', 'sum'))
    # The latest period is usually still filling up: leave it out of training.
    partial = False
    last_date = df[date].max()
    if len(s) > forecasting.MIN_PERIODS and in_progress(s.index[-1], freq, last_date):
        partial = True
        s = s.iloc[:-1]
    mname = measure_name(t, measure)
    if len(s) < forecasting.MIN_PERIODS:
        out.cannot(f'A forecast needs at least {forecasting.MIN_PERIODS} {unit}s of history; this data has {len(s)}. '
                   'No forecast is given rather than a guess.')
        return None
    h = int(ctx.get('horizon') or (3 if unit in ('month', 'quarter') else 4))
    hu = ctx.get('horizon_unit')
    if ctx.get('horizon') and hu and hu != unit:
        per = {'day': 1, 'week': 7, 'month': 30.44, 'quarter': 91.3, 'year': 365.25}
        h = max(1, int(round(h * per[hu] / per[unit])))
    h = max(1, min(h, 24))
    season = SEASON.get(freq) if freq in ('MS', 'QS') else None
    f = forecasting.forecast(s.values, h, season)
    if not f:
        out.cannot('The history is too irregular to backtest a forecast.')
        return None
    step = {'MS': pd.DateOffset(months=1), 'QS': pd.DateOffset(months=3), 'W-MON': pd.Timedelta(days=7), 'D': pd.Timedelta(days=1)}[freq]
    fidx = [s.index[-1] + step * (i + 1) for i in range(h)]
    labels = [period_label(i, unit) for i in list(s.index) + fidx]
    hist = s.round(2).tolist()
    pad = [None] * len(hist)
    out.chart('line', f'{mname}: history and forecast per {unit}', labels,
              [{'name': 'Actual', 'data': hist + [None] * h},
               {'name': 'Forecast', 'data': pad[:-1] + [hist[-1]] + [round(v, 2) for v in f['values']], 'dashed': True},
               {'name': '80% range (low)', 'data': pad + [round(v, 2) for v in f['lower']], 'band': 'low'},
               {'name': '80% range (high)', 'data': pad + [round(v, 2) for v in f['upper']], 'band': 'high'}],
              unit=_unit(t, measure))
    fmt = (lambda v: fv(t, measure, v)) if measure else fmt_num
    out.table('Forecast', ['Period', 'Forecast', 'Likely low (80%)', 'Likely high (80%)'],
              [[period_label(i, unit), fmt(v), fmt(lo), fmt(hi)] for i, v, lo, hi in zip(fidx, f['values'], f['lower'], f['upper'])])
    total_next = sum(f['values'])
    recent = float(s.iloc[-h:].sum()) if len(s) >= h else None
    out.kpis([{'label': f'Next {h} {unit}s (forecast)', 'value': fmt(total_next)},
              {'label': f'Last {h} {unit}s (actual)', 'value': fmt(recent) if recent is not None else '—'},
              {'label': 'Expected change', 'value': fmt_pct(pct(total_next, recent)), 'delta': pct(total_next, recent)},
              {'label': 'Typical miss (backtest)', 'value': fmt(f['mae']) + (f" · {f['mape']:.0f}%" if f.get('mape') is not None else '')}])
    out.calc(f"Method: {f['label']}, chosen because it had the smallest average miss when each method was tested on the series' own past "
             f"({f['tests']} one-{unit}-ahead tests). Scores (mean absolute error): "
             + ', '.join(f"{forecasting.METHODS[k][0]} {fmt(v)}" for k, v in sorted(f['scores'].items(), key=lambda kv: kv[1]))
             + '. The 80% range comes from those test errors and widens with each step ahead.')
    if partial:
        out.warn(f'The latest {unit} is not complete yet, so it was left out of training.')
    if f.get('mape') is not None and f['mape'] > 35:
        out.warn(f"This series is volatile: past one-step forecasts missed by {f['mape']:.0f}% on average. Treat the forecast as a rough guide.")
    out.say(f"Forecast {mname.lower() if measure else 'rows'} for the next {h} {unit}s: {fmt(total_next)} in total "
            f"({', '.join(fmt(v) for v in f['values'])}), likely between {fmt(sum(f['lower']))} and {fmt(sum(f['upper']))}. "
            "A forecast assumes the past pattern continues — it is an estimate, not a certainty.")
    if recent and pct(total_next, recent) is not None and pct(total_next, recent) < -10:
        out.insight('risk', f'The forecast is {fmt_pct(pct(total_next, recent))} below the last {h} {unit}s.',
                    action=f'Plan for a softer {h}-{unit} stretch: the forecast is {fmt_pct(pct(total_next, recent))} below the last {h} {unit}s.')
    elif recent and pct(total_next, recent) is not None and pct(total_next, recent) > 10:
        out.insight('opportunity', f'The forecast is {fmt_pct(pct(total_next, recent))} above the last {h} {unit}s.')
    return {'series': s, 'freq': freq, 'unit': unit, 'fit': f, 'horizon': h}


def diagnose(t, ctx, out: Out):
    """Why did it change? The change between the latest period (or the window
    asked about) and the one before, split into: more/fewer rows vs bigger/
    smaller rows, and which values of each grouping column moved it most."""
    if not _need_date(t, ctx, out):
        return
    full, measure, date = ctx.get('full_df', t.df), ctx.get('measure'), ctx['date']
    if ctx.get('range'):
        cur_rng = ctx['range']
    else:
        freq, unit = pick_freq(full[date])
        p = {'MS': 'M', 'QS': 'Q', 'W-MON': 'W-SUN', 'D': 'D'}[freq]
        last = full[date].max()
        # Compare the last complete period with the one before.
        start = last.to_period(p).start_time
        if pd.Timestamp.today().normalize() <= last + pd.Timedelta(days=2) and freq != 'D':
            prev_start = (start - pd.Timedelta(days=1)).to_period(p).start_time
            cur_rng = (prev_start, start)
        else:
            cur_rng = (start, last.normalize() + pd.Timedelta(days=1))
    cur = full[(full[date] >= cur_rng[0]) & (full[date] < cur_rng[1])]
    prev, prev_rng = _previous_window(full, date, cur_rng)
    lab = lambda r: f"{r[0]:%d %b %Y} – {(r[1] - pd.Timedelta(days=1)):%d %b %Y}"
    if not len(prev):
        out.cannot(f'There is no earlier period ({lab(prev_rng)}) to explain a change against.')
        return
    fmt = (lambda v: fv(t, measure, v)) if measure else fmt_num
    a = float(cur[measure].sum()) if measure else float(len(cur))
    b = float(prev[measure].sum()) if measure else float(len(prev))
    d = a - b
    mname = measure_name(t, measure)
    out.say(f'{mname} moved from {fmt(b)} ({lab(prev_rng)}) to {fmt(a)} ({lab(cur_rng)}): {fmt(d)} ({fmt_pct(pct(a, b))}).')
    out.calc(f'Current period {lab(cur_rng)} ({len(cur)} rows) vs the equal-length period before it, {lab(prev_rng)} ({len(prev)} rows).')
    if measure and len(cur) and len(prev):
        avg_a, avg_b = a / len(cur), b / len(prev)
        vol = (len(cur) - len(prev)) * avg_b
        size = (avg_a - avg_b) * len(cur)
        out.chart('bar', 'What moved the total', ['Number of rows', 'Average size'], [{'name': 'Effect', 'data': [round(vol, 2), round(size, 2)]}],
                  unit=_unit(t, measure))
        out.insight('fact', f'Volume effect {fmt(vol)} ({len(prev)} → {len(cur)} rows); average-size effect {fmt(size)} '
                            f'({fmt(avg_b)} → {fmt(avg_a)} per row).')
        out.calc('Volume effect = change in row count × previous average; size effect = change in average × current row count. They add up to the total change.')
    dims = ([ctx['dim']] if ctx.get('dim') else []) + [c for c in t.categories if c != ctx.get('dim')]
    best = None
    for dim in dims[:6]:
        ga, gb = agg_by(cur, dim, measure), agg_by(prev, dim, measure)
        m = pd.merge(ga[['key', 'value']], gb[['key', 'value']], on='key', how='outer', suffixes=('_a', '_b')).fillna(0.0)
        if len(m) < 2:
            continue
        m['diff'] = m['value_a'] - m['value_b']
        same = m[np.sign(m['diff']) == np.sign(d)] if d else m
        # How much of the change the top 3 movers in this column explain.
        share = float(same['diff'].abs().nlargest(3).sum() / abs(d)) if d else 0
        if best is None or share > best[0]:
            best = (share, dim, m)
    if best:
        _, dim, m = best
        m = m.reindex(m['diff'].abs().sort_values(ascending=False).index)
        top = m.head(10)
        out.chart('bar', f'Change in {mname} by {human(dim)}', top['key'].tolist(), [{'name': 'Change', 'data': top['diff'].round(2).tolist()}],
                  unit=_unit(t, measure), note='horizontal')
        out.table(f'Biggest movers by {human(dim)}', [human(dim), 'Before', 'After', 'Change', 'Share of total change'],
                  [[r['key'], fmt(r['value_b']), fmt(r['value_a']), fmt(r['diff']), f"{(r['diff'] / d * 100):.0f}%" if d else '—'] for _, r in top.iterrows()])
        movers = [r for _, r in top.iterrows() if d and np.sign(r['diff']) == np.sign(d)][:3]
        if movers:
            out.insight('driver', f"Most of the {'drop' if d < 0 else 'rise'} came from {human(dim)}: "
                        + '; '.join(f"{r['key']} {fmt(r['diff'])}" for r in movers) + '.',
                        action=f"Start the follow-up with {human(dim)} {', '.join(str(r['key']) for r in movers)}: "
                               f"together they explain most of the {'drop' if d < 0 else 'rise'}.")
        lost = m[(m['value_b'] > 0) & (m['value_a'] == 0)]
        if len(lost):
            out.insight('risk', f"{len(lost)} {human(dim)} value(s) with business before had none in the current period: "
                        + ', '.join(lost['key'].head(5)) + '.',
                        action=f"Contact {', '.join(lost['key'].head(5))} — they had business in the earlier period and none now.")
    out.warn('These figures show where the change happened, not what caused it; the cause needs a person who knows the business.')
