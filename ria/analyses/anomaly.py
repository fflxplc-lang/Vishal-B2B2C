"""Unusual values: periods far off their usual level, rows far from the rest,
and data-quality problems worth fixing before trusting any figure."""
from .base import Out, aggregate, fmt_num, fv, human, measure_name, np, pd, pick_freq, period_label


def _robust_z(x):
    x = np.asarray(x, dtype=float)
    med = np.nanmedian(x)
    mad = np.nanmedian(np.abs(x - med))
    if not mad:
        sd = np.nanstd(x)
        return (x - med) / sd if sd else np.zeros_like(x)
    return 0.6745 * (x - med) / mad


def anomalies(t, ctx, out: Out):
    df, measure, date = t.df, ctx.get('measure'), ctx.get('date')
    found = 0
    if date and df[date].notna().sum() >= 6:
        freq, unit = pick_freq(df[date])
        s = aggregate(df, date, measure, freq)
        if len(s) >= 6:
            z = _robust_z(s.values)
            flag = np.abs(z) >= 3.0
            labels = [period_label(i, unit) for i in s.index]
            out.chart('line', f'{measure_name(t, measure)} per {unit}, unusual {unit}s marked', labels,
                      [{'name': measure_name(t, measure), 'data': s.round(2).tolist()},
                       {'name': 'Unusual', 'data': [round(v, 2) if f else None for v, f in zip(s.values, flag)], 'points': True}],
                      unit='money' if t.types.get(measure) == 'money' else None)
            rows = [[labels[i], fv(t, measure, s.iloc[i]) if measure else fmt_num(s.iloc[i]), f'{z[i]:+.1f}', 'High' if z[i] > 0 else 'Low']
                    for i in np.where(flag)[0]]
            found += len(rows)
            if rows:
                out.table(f'Unusual {unit}s', ['Period', measure_name(t, measure), 'Robust z-score', 'Direction'], rows)
                out.insight('watch', f"{len(rows)} {unit}(s) stand out: " + ', '.join(f'{r[0]} ({r[3].lower()})' for r in rows[:5]) + '.')
            out.calc(f'Robust z-score = 0.6745 × (value − median) ÷ median absolute deviation, over the {len(s)} {unit}s; '
                     '|z| ≥ 3 is flagged. Unlike an average-based score it is not thrown off by the outliers themselves.')
    num = [c for c in t.numeric if df[c].notna().sum() >= 10]
    if measure and measure in num:
        num = [measure] + [c for c in num if c != measure]
    if num:
        flagged = pd.Series(False, index=df.index)
        reasons = {}
        for c in num[:6]:
            z = pd.Series(_robust_z(df[c].values), index=df.index)
            hit = z.abs() >= 3.5
            for i in df.index[hit.fillna(False)]:
                reasons.setdefault(i, []).append(f'{human(c)} {fv(t, c, df.at[i, c])} (z {z[i]:+.1f})')
            flagged |= hit.fillna(False)
        iso = None
        if len(df) >= 50 and len(num) >= 2:
            from sklearn.ensemble import IsolationForest
            x = df[num[:6]].fillna(df[num[:6]].median())
            iso = IsolationForest(n_estimators=150, contamination='auto', random_state=7).fit(x)
            score = -iso.score_samples(x)
            cut = np.quantile(score, 0.99)
            multi = pd.Series(score >= max(cut, 0.6), index=df.index)
            for i in df.index[multi & ~flagged]:
                reasons.setdefault(i, []).append('unusual combination of values')
            flagged |= multi
        idx = list(df.index[flagged])
        found += len(idx)
        if idx:
            show = [c for c in df.columns if t.types.get(c) not in ('text',)][:6]
            order = sorted(idx, key=lambda i: -abs(df.at[i, num[0]]) if pd.notna(df.at[i, num[0]]) else 0)[:25]
            out.table(f'Unusual rows ({len(idx)})', ['Row'] + [human(c) for c in show] + ['Why'],
                      [[int(i) + 2] + [fv(t, c, df.at[i, c]) if c in num else (df.at[i, c].date().isoformat() if t.types.get(c) == 'date' and pd.notna(df.at[i, c]) else df.at[i, c]) for c in show]
                       + ['; '.join(reasons.get(i, []))] for i in order],
                      note='Row numbers count the header as row 1')
            out.insight('watch', f'{len(idx)} row(s) look unusual — worth checking for entry errors or genuine one-off events.',
                        action='Check the flagged rows at the source before relying on the totals.')
        out.calc('Rows: robust z-score ≥ 3.5 on any of ' + ', '.join(human(c) for c in num[:6])
                 + ('; plus Isolation Forest (150 trees) for unusual combinations, top 1% of scores.' if iso is not None else '.'))
    if not found:
        out.say('Nothing stands out as unusual in this data.')
    else:
        out.say(f'{found} unusual value(s) found. Unusual does not mean wrong — each is worth a look.')
    quality(t, ctx, out, brief=True)


def quality(t, ctx, out: Out, brief=False):
    df = t.df
    issues = []
    rep = (t.source or {}).get('cleaning') or {}
    if rep.get('duplicates_removed'):
        issues.append(['Duplicate rows', fmt_num(rep['duplicates_removed']), 'Removed before analysis'])
    for c, n in (rep.get('unparsed') or {}).items():
        issues.append([f'{human(c)}: unreadable values', fmt_num(n), 'Treated as blank'])
    for c in df.columns:
        typ = t.types.get(c)
        miss = int(df[c].isna().sum() + ((df[c].astype(str).str.strip() == '').sum() if typ in ('category', 'text', 'id') else 0))
        if len(df) and miss / len(df) >= 0.2:
            issues.append([f'{human(c)}: missing', f'{miss} ({miss / len(df) * 100:.0f}%)', 'Figures using it cover fewer rows'])
        if typ == 'money' and (df[c] < 0).sum():
            issues.append([f'{human(c)}: negative amounts', fmt_num(int((df[c] < 0).sum())), 'Check refunds/reversals are intended'])
        if typ == 'date':
            fut = int((df[c] > pd.Timestamp.today() + pd.Timedelta(days=1)).sum())
            if fut and 'due' not in c.lower() and 'next' not in c.lower() and 'maturity' not in c.lower():
                issues.append([f'{human(c)}: future dates', fmt_num(fut), 'Possible entry errors'])
            old = int((df[c] < pd.Timestamp('1950-01-01')).sum())
            if old:
                issues.append([f'{human(c)}: dates before 1950', fmt_num(old), 'Possible entry errors'])
    if issues:
        out.table('Data quality', ['Check', 'Count', 'Effect'], issues)
        if not brief:
            out.say(f'{len(issues)} data-quality point(s) found; fixing them at the source makes every analysis more reliable.')
    elif not brief:
        out.say('No data-quality problems found: no duplicates, unreadable values or large gaps.')
