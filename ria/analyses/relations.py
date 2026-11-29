"""How numeric columns move together."""
from scipy import stats

from .base import Out, fv, human, np, pd


def correlate(t, ctx, out: Out):
    df = t.df
    num = [c for c in t.numeric if df[c].notna().sum() >= 8 and df[c].nunique() > 2]
    if ctx.get('measure') in num:
        num = [ctx['measure']] + [c for c in num if c != ctx['measure']]
    if len(num) < 2:
        out.cannot('A relationship needs at least two numeric columns with 8 or more values each.')
        return
    num = num[:10]
    pairs = []
    for i, a in enumerate(num):
        for b in num[i + 1:]:
            d = df[[a, b]].dropna()
            if len(d) < 8 or d[a].std() == 0 or d[b].std() == 0:
                continue
            r, p = stats.pearsonr(d[a], d[b])
            rho, _ = stats.spearmanr(d[a], d[b])
            pairs.append((a, b, float(r), float(p), float(rho), len(d)))
    if not pairs:
        out.cannot('No pair of numeric columns has enough overlapping values.')
        return
    pairs.sort(key=lambda x: -abs(x[2]))
    def strength(r):
        r = abs(r)
        return 'very strong' if r >= 0.8 else 'strong' if r >= 0.6 else 'moderate' if r >= 0.4 else 'weak' if r >= 0.2 else 'no clear'
    out.table('Relationships between columns', ['Column A', 'Column B', 'Pearson r', 'Spearman ρ', 'p-value', 'Rows', 'Reading'],
              [[human(a), human(b), f'{r:+.2f}', f'{rho:+.2f}', f'{p:.3f}' if p >= 0.001 else '<0.001', n,
                f"{strength(r)} {'positive' if r > 0 else 'negative'}" if abs(r) >= 0.2 else 'no clear relationship']
               for a, b, r, p, rho, n in pairs[:20]])
    a, b, r, p, rho, n = pairs[0]
    d = df[[a, b]].dropna()
    if len(d) > 400:
        d = d.sample(400, random_state=1)
    out.chart('scatter', f'{human(a)} vs {human(b)}', None,
              [{'name': f'{human(a)} vs {human(b)}', 'points': d.round(2).values.tolist()}], note=f'r = {r:+.2f}',
              y_label=human(b))
    out.blocks[-1]['chart']['xLabel'] = human(a)
    if len(num) >= 3:
        m = df[num].corr(method='pearson').round(2)
        out.table('Correlation matrix (Pearson)', [''] + [human(c) for c in num],
                  [[human(c)] + [None if pd.isna(v) else float(v) for v in m.loc[c].values] for c in num])
    sig = [x for x in pairs if abs(x[2]) >= 0.4 and x[3] < 0.05]
    if sig:
        out.say(f'The strongest relationship is between {human(a)} and {human(b)} (r = {r:+.2f}, {strength(r)}, '
                f"{'p < 0.001' if p < 0.001 else f'p = {p:.3f}'}, {n} rows).")
        for x in sig[:4]:
            out.insight('fact', f'{human(x[0])} and {human(x[1])} move {"together" if x[2] > 0 else "in opposite directions"} (r = {x[2]:+.2f}).')
    else:
        out.say('No strong, statistically reliable relationship was found between the numeric columns.')
    out.calc('Pearson r measures straight-line relationships, Spearman ρ any consistently rising/falling one; both run from −1 to +1. '
             'p-value = chance of a relationship this strong arising by accident.')
    out.warn('Correlation is not causation: two columns moving together does not mean one drives the other.')
