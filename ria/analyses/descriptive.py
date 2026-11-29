"""Descriptive analysis — what the data holds — and rankings (top / bottom)."""
from .base import (Out, aggregate, agg_by, fmt_num, fmt_pct, fv, human, measure_name, np, pd, pick_freq, period_label)


def describe(t, ctx, out: Out):
    df, measure, dim, date = t.df, ctx.get('measure'), ctx.get('dim'), ctx.get('date')
    n = len(df)
    if n == 0:
        out.cannot('There are no rows to describe' + (' in the period asked about.' if ctx.get('window') else '.'))
        return
    items = [{'label': 'Rows', 'value': fmt_num(n), 'raw': n}]
    if measure:
        x = df[measure].dropna()
        items += [{'label': 'Total ' + human(measure), 'value': fv(t, measure, x.sum()), 'raw': float(x.sum())},
                  {'label': 'Average', 'value': fv(t, measure, x.mean()), 'raw': float(x.mean()) if len(x) else None},
                  {'label': 'Median', 'value': fv(t, measure, x.median()), 'raw': float(x.median()) if len(x) else None}]
        out.calc(f'Total {human(measure)} = sum of {len(x)} non-blank values; average = total ÷ {len(x)}; median = middle value.')
        if len(x) < n:
            out.warn(f'{n - len(x)} row(s) have no {human(measure)} and are left out of its figures.')
    if date:
        d = df[date].dropna()
        if len(d):
            items.append({'label': 'Period covered', 'value': f"{d.min():%d %b %Y} – {d.max():%d %b %Y}"})
    if dim:
        items.append({'label': human(dim) + ' values', 'value': fmt_num(df[dim].nunique(dropna=True))})
    out.kpis(items)

    # Every numeric column, summarised.
    rows = []
    for c in t.numeric[:12]:
        x = df[c].dropna()
        if not len(x):
            continue
        rows.append([human(c), int(len(x)), fv(t, c, x.sum()), fv(t, c, x.mean()), fv(t, c, x.median()),
                     fv(t, c, x.min()), fv(t, c, x.max()), fv(t, c, x.std()) if len(x) > 1 else '—'])
    if rows:
        out.table('Numeric columns', ['Column', 'Values', 'Total', 'Average', 'Median', 'Min', 'Max', 'Std dev'], rows)

    # The main grouping, if there is one (else the first useful category).
    g = dim or next(iter(t.categories), None)
    if g:
        a = agg_by(df, g, measure)
        top = a.head(10)
        total = a['value'].sum()
        out.chart('bar', f'{measure_name(t, measure)} by {human(g)}', top['key'].tolist(),
                  [{'name': measure_name(t, measure), 'data': top['value'].round(2).tolist()}],
                  unit='money' if t.types.get(measure) == 'money' else None,
                  note=(f'Top 10 of {len(a)}' if len(a) > 10 else None))
        if total and len(a) > 1:
            lead = a.iloc[0]
            out.insight('fact', f"{lead['key']} is the largest {human(g)} with {fv(t, measure, lead['value']) if measure else fmt_num(lead['value']) + ' rows'} "
                                f"({lead['value'] / total * 100:.1f}% of the total).")
    # Shape over time.
    if date and df[date].notna().sum() >= 3:
        freq, unit = pick_freq(df[date])
        s = aggregate(df, date, measure, freq)
        if len(s) >= 2:
            out.chart('line', f'{measure_name(t, measure)} per {unit}', [period_label(i, unit) for i in s.index],
                      [{'name': measure_name(t, measure), 'data': s.round(2).tolist()}],
                      unit='money' if t.types.get(measure) == 'money' else None)
    # Categories at a glance.
    for c in [c for c in t.categories if c != g][:3]:
        vc = df[c].astype(str).replace('', np.nan).dropna().value_counts().head(6)
        if len(vc) >= 2:
            out.chart('donut', f'Rows by {human(c)}', vc.index.tolist(), [{'name': 'Rows', 'data': vc.values.tolist()}])
    say = f'The data holds {fmt_num(n)} rows'
    if measure:
        say += f' with a total {human(measure)} of {fv(t, measure, df[measure].sum())}'
    if date and df[date].notna().any():
        say += f", from {df[date].min():%d %b %Y} to {df[date].max():%d %b %Y}"
    out.say(say + '.')


def top(t, ctx, out: Out):
    df, measure, dim = t.df, ctx.get('measure'), ctx.get('dim')
    if not dim:
        cands = [c for c in t.categories] + t.cols('id', 'text')
        dim = next((c for c in cands if 1 < df[c].nunique() < len(df)), None)
        if not dim:
            out.cannot('There is no column to rank by (such as partner, product or client).')
            return
        out.warn(f'Ranked by {human(dim)} — name a column in the question to rank by something else.')
    a = agg_by(df, dim, measure, ctx.get('how', 'sum'))
    if a.empty:
        out.cannot(f'No rows have a {human(dim)} to rank.')
        return
    n = max(1, min(int(ctx.get('n') or 10), 50))
    bottom = ctx.get('order') == 'bottom'
    total = float(a['value'].sum())
    a['share'] = a['value'] / total * 100 if total else 0.0
    a['cum'] = a['share'].cumsum()
    pick = a.sort_values('value', ascending=True).head(n) if bottom else a.head(n)
    word = 'Bottom' if bottom else 'Top'
    mname = measure_name(t, measure)
    out.chart('bar', f'{word} {len(pick)} {human(dim)} by {mname}', pick['key'].tolist(),
              [{'name': mname, 'data': pick['value'].round(2).tolist()}],
              unit='money' if t.types.get(measure) == 'money' else None, note='horizontal')
    rows = [[i + 1, r['key'], fv(t, measure, r['value']) if measure else fmt_num(r['value']), int(r['rows']),
             f"{r['share']:.1f}%"] + ([fv(t, measure, r['sum'] / r['rows'])] if measure and r['rows'] else [])
            for i, (_, r) in enumerate(pick.iterrows())]
    cols = ['#', human(dim), mname, 'Rows', 'Share'] + (['Avg per row'] if measure else [])
    out.table(f'{word} {len(pick)} {human(dim)}', cols, rows)
    out.calc(f"{mname} per {human(dim)} = {'sum' if ctx.get('how', 'sum') == 'sum' or not measure else 'average'} of "
             f"{human(measure) if measure else 'rows'} across its rows; share = its value ÷ total of all {len(a)} {human(dim)} values ({fv(t, measure, total) if measure else fmt_num(total)}).")
    k = min(3, len(a))
    top_share = float(a.head(k)['share'].sum())
    p20 = max(1, int(round(len(a) * 0.2)))
    share20 = float(a.head(p20)['share'].sum())
    hhi = float(((a['share'] / 100) ** 2).sum()) if total else 0
    out.kpis([{'label': f'{human(dim)} values', 'value': fmt_num(len(a))},
              {'label': 'Total ' + mname, 'value': fv(t, measure, total) if measure else fmt_num(total)},
              {'label': f'Top {k} share', 'value': f'{top_share:.1f}%'},
              {'label': f'Top 20% ({p20}) share', 'value': f'{share20:.1f}%'}])
    lead = a.iloc[0]
    if bottom:
        low = pick.iloc[0]
        out.say(f"The lowest {human(dim)} by {mname} is {low['key']} with {fv(t, measure, low['value']) if measure else fmt_num(low['value'])}.")
    else:
        out.say(f"{lead['key']} leads with {fv(t, measure, lead['value']) if measure else fmt_num(lead['value'])} "
                f"({lead['share']:.1f}% of the total); the top {k} together account for {top_share:.1f}%.")
    if len(a) >= 5:
        if share20 >= 80:
            out.insight('risk', f'Concentration is high: the top 20% of {human(dim)} values ({p20}) bring {share20:.1f}% of {mname}. '
                                'Losing one of them would move the total noticeably.', {'hhi': round(hhi, 3)},
                        action=f'Reduce dependence on the few largest {human(dim)} values by growing the next tier.')
        elif share20 <= 40:
            out.insight('fact', f'{mname} is spread widely: the top 20% of {human(dim)} values bring only {share20:.1f}%.')
    zero = a[a['value'] <= 0]
    if measure and len(zero):
        out.insight('watch', f'{len(zero)} {human(dim)} value(s) have zero or negative {mname}.',
                    action=f'Check the {human(dim)} values with zero or negative {mname} for reversals or entry errors.')
