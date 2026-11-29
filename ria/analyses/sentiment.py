"""Sentiment of feedback, comments, reviews and notes.

Each piece of text gets a score from −1 (very negative) to +1 (very
positive) from VADER, a lexicon-and-rules scorer built for short, informal
text, extended with words this business hears — finance terms and common
Hinglish ("bahut accha", "bekar", "paisa doob gaya"). It runs on this server:
no text leaves it. Themes are found by matching each text to topic word lists
(service, returns, charges, app, delays, documents/KYC, …) so the result says
not only how people feel but about what.
"""
import re
from collections import Counter

from .base import Out, aggregate, fmt_num, human, np, pd, pick_freq, period_label

EXTRA = {
    # finance
    'profit': 2.0, 'profits': 2.0, 'gain': 1.8, 'gains': 1.8, 'growth': 1.5, 'returns': 0.6, 'outperform': 2.0,
    'outperformed': 2.0, 'transparent': 1.8, 'hassle-free': 2.2, 'seamless': 2.0, 'prompt': 1.5, 'responsive': 1.8,
    'loss': -2.0, 'losses': -2.0, 'underperform': -2.0, 'underperformed': -2.0, 'delay': -1.6, 'delayed': -1.8, 'delays': -1.6,
    'pending': -1.0, 'stuck': -1.8, 'rejected': -1.8, 'charges': -0.8, 'hidden': -1.2, 'mis-sold': -3.0, 'missold': -3.0,
    'misselling': -3.0, 'fraud': -3.2, 'scam': -3.2, 'unreachable': -2.0, 'unresponsive': -2.2, 'rude': -2.4, 'confusing': -1.6,
    'complicated': -1.4, 'slow': -1.4, 'crash': -2.0, 'crashes': -2.0, 'glitch': -1.6, 'refund': -0.6, 'penalty': -1.6,
    'volatile': -0.8, 'redemption': 0.0, 'grievance': -1.6, 'complaint': -1.8, 'escalate': -1.4, 'escalated': -1.4,
    # Hinglish
    'accha': 1.8, 'achha': 1.8, 'acha': 1.6, 'badhiya': 2.2, 'badiya': 2.2, 'mast': 2.0, 'zabardast': 2.6, 'shandaar': 2.6,
    'sahi': 1.2, 'khush': 2.0, 'dhanyavaad': 1.8, 'shukriya': 1.8, 'madad': 1.2, 'jaldi': 0.8, 'bharosa': 1.8,
    'bekar': -2.4, 'bakwas': -2.8, 'ganda': -2.2, 'kharab': -2.2, 'bura': -2.0, 'pareshan': -2.0, 'pareshani': -2.0,
    'dhoka': -3.0, 'nuksan': -2.2, 'nuksaan': -2.2, 'ghata': -1.8, 'der': -1.0, 'naraz': -2.0, 'gussa': -2.0, 'jhooth': -2.4,
}
PHRASES = {'paisa doob': -3.0, 'paise doob': -3.0, 'koi jawab nahi': -2.4, 'call nahi': -1.8, 'response nahi': -2.0,
           'bahut accha': 2.6, 'bahut achha': 2.6, 'very helpful': 2.4, 'no response': -2.2, 'not received': -1.8,
           'not credited': -2.0, 'still waiting': -1.8, 'no update': -1.6, 'thank you': 1.6, 'thanks a lot': 2.0}
THEMES = {
    'Service & support': ['service', 'support', 'help', 'helpful', 'response', 'responsive', 'call', 'callback', 'rm', 'advisor', 'executive', 'staff', 'team', 'madad', 'rude', 'polite'],
    'Returns & performance': ['return', 'returns', 'profit', 'loss', 'gain', 'performance', 'nav', 'growth', 'xirr', 'cagr', 'portfolio', 'fund', 'nuksan'],
    'Charges & fees': ['charge', 'charges', 'fee', 'fees', 'commission', 'brokerage', 'cost', 'expense', 'hidden', 'penalty', 'exit load'],
    'App & technology': ['app', 'website', 'portal', 'login', 'otp', 'crash', 'glitch', 'bug', 'online', 'link', 'error'],
    'Delays & processing': ['delay', 'delayed', 'late', 'pending', 'stuck', 'waiting', 'slow', 'time', 'days', 'der', 'jaldi'],
    'Documents & KYC': ['kyc', 'document', 'documents', 'pan', 'aadhaar', 'form', 'paperwork', 'verification', 'signature'],
    'Payouts & redemption': ['payout', 'redemption', 'redeem', 'withdraw', 'withdrawal', 'credited', 'refund', 'claim', 'settlement'],
    'Trust & advice': ['trust', 'advice', 'recommend', 'recommendation', 'transparent', 'honest', 'mis-sold', 'fraud', 'scam', 'bharosa', 'dhoka'],
}
STOP = set('a an the and or but if of to in on at for with from by is are was were be been being it its this that these those i me my we our you your '
           'he she they them their his her as so not no yes very too just also can could would should will shall do does did have has had '
           'there here what which who whom when where why how all any some more most other such only own same than then once '
           'hai hain ho tha thi the ka ki ke ko se mein me par aur ya bhi to ye yeh woh wo nahi na kya kuch'.split())

_analyzer = None


def analyzer():
    global _analyzer
    if _analyzer is None:
        try:
            from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer
            _analyzer = SentimentIntensityAnalyzer()
            _analyzer.lexicon.update(EXTRA)
        except Exception:      # the package is missing: a plain lexicon scorer stands in
            _analyzer = False
    return _analyzer


def score(text):
    s = str(text or '').strip()
    if not s:
        return None
    low = s.lower()
    bonus = sum(v for p, v in PHRASES.items() if p in low)
    a = analyzer()
    if a:
        c = a.polarity_scores(s)['compound']
    else:
        words = re.findall(r"[a-z'-]+", low)
        raw = sum(EXTRA.get(w, 0) for w in words)
        c = raw / np.sqrt(raw * raw + 15) if raw else 0.0
    if bonus:
        c = float(np.clip(c + bonus / 4.0, -1, 1))
    return float(c)


def label(c):
    if c is None:
        return None
    return 'Positive' if c >= 0.05 else 'Negative' if c <= -0.05 else 'Neutral'


def themes_of(text):
    low = ' ' + re.sub(r'[^a-z0-9 -]+', ' ', str(text).lower()) + ' '
    return [k for k, ws in THEMES.items() if any(f' {w} ' in low for w in ws)]


def sentiment(t, ctx, out: Out, texts=None):
    """texts: a Series of strings (from a document) — else the text column."""
    df = t.df
    col = ctx.get('text')
    if texts is None:
        if not col:
            cands = t.texts or [c for c in t.cols('category') if df[c].astype(str).str.len().mean() > 15]
            col = cands[0] if cands else None
        if not col:
            out.cannot('There is no text column (feedback, comments, remarks) to read sentiment from.')
            return
        texts = df[col]
    texts = texts.astype(str).str.strip()
    keep = texts[(texts != '') & (texts.str.lower() != 'nan') & (texts.str.len() > 1)]
    if len(keep) < 1:
        out.cannot('The text column is empty.')
        return
    sc = keep.map(score)
    lab = sc.map(label)
    counts = lab.value_counts()
    pos, neg, neu = (int(counts.get(k, 0)) for k in ('Positive', 'Negative', 'Neutral'))
    n = len(keep)
    net = (pos - neg) / n * 100
    out.kpis([{'label': 'Texts read', 'value': fmt_num(n)},
              {'label': 'Positive', 'value': f'{pos / n * 100:.0f}%', 'raw': pos},
              {'label': 'Negative', 'value': f'{neg / n * 100:.0f}%', 'raw': neg},
              {'label': 'Net sentiment', 'value': f'{net:+.0f}', 'delta': net},
              {'label': 'Average score', 'value': f'{sc.mean():+.2f}'}])
    out.chart('donut', 'Sentiment', ['Positive', 'Neutral', 'Negative'], [{'name': 'Texts', 'data': [pos, neu, neg]}],
              note='sentiment')
    out.calc('Each text scored −1…+1 (VADER with finance and Hinglish words added); ≥ +0.05 positive, ≤ −0.05 negative, between neutral. '
             'Net sentiment = % positive − % negative.')
    mood = 'mostly positive' if net >= 20 else 'mostly negative' if net <= -20 else 'mixed'
    out.say(f'Sentiment across {fmt_num(n)} text(s) is {mood}: {pos / n * 100:.0f}% positive, {neg / n * 100:.0f}% negative, '
            f'{neu / n * 100:.0f}% neutral (net {net:+.0f}).')
    # Themes, and how people feel about each.
    th = keep.map(themes_of)
    trows = []
    for k in THEMES:
        m = th.map(lambda x: k in x)
        if m.sum():
            s = sc[m]
            trows.append((k, int(m.sum()), float(s.mean()), int((s <= -0.05).sum()), int((s >= 0.05).sum())))
    if trows:
        trows.sort(key=lambda r: -r[1])
        out.chart('bar', 'Mentions by theme', [r[0] for r in trows],
                  [{'name': 'Positive', 'data': [r[4] for r in trows]}, {'name': 'Negative', 'data': [r[3] for r in trows]}],
                  note='stacked')
        out.table('Themes', ['Theme', 'Mentions', 'Average score', 'Negative', 'Positive'],
                  [[r[0], r[1], f'{r[2]:+.2f}', r[3], r[4]] for r in trows])
        worst = [r for r in sorted(trows, key=lambda r: r[2]) if r[2] < -0.05 and r[1] >= 2]
        best = [r for r in sorted(trows, key=lambda r: -r[2]) if r[2] > 0.05 and r[1] >= 2]
        if worst:
            out.insight('risk', 'Most negative themes: ' + ', '.join(f'{r[0]} ({r[3]} negative of {r[1]})' for r in worst[:3]) + '.',
                        action=f'Address {worst[0][0].lower()} first — it draws the most negative feedback.')
        if best:
            out.insight('strength', 'Most positive themes: ' + ', '.join(f'{r[0]} ({r[2]:+.2f})' for r in best[:3]) + '.',
                        action=f'Keep doing what earns praise on {best[0][0].lower()}, and use it in client communication.')
    # Words that recur in negative texts.
    neg_words = Counter(w for txt in keep[sc <= -0.05] for w in set(re.findall(r'[a-z]{3,}', txt.lower())) if w not in STOP)
    if neg_words and neg >= 3:
        common = [f'{w} ({c})' for w, c in neg_words.most_common(8) if c >= 2]
        if common:
            out.insight('fact', 'Words that recur in negative feedback: ' + ', '.join(common) + '.')
    # Examples, so the reader can check the reading.
    ex = pd.DataFrame({'text': keep, 'score': sc})
    rows = [['Most negative', r.text[:240], f'{r.score:+.2f}'] for r in ex.nsmallest(3, 'score').itertuples() if r.score <= -0.05]
    rows += [['Most positive', r.text[:240], f'{r.score:+.2f}'] for r in ex.nlargest(3, 'score').itertuples() if r.score >= 0.05]
    if rows:
        out.table('Examples', ['', 'Text', 'Score'], rows)
    # By group and over time, when the table has them.
    if col is not None:
        dim = ctx.get('dim')
        if dim and dim in df.columns:
            g = pd.DataFrame({'k': df.loc[keep.index, dim].astype(str), 's': sc}).groupby('k')['s'].agg(['mean', 'count'])
            g = g[g['count'] >= 2].sort_values('mean')
            if len(g) >= 2:
                out.chart('bar', f'Average sentiment by {human(dim)}', g.index.tolist()[:15], [{'name': 'Average score', 'data': g['mean'].round(3).tolist()[:15]}])
        date = ctx.get('date')
        if date and date in df.columns and df.loc[keep.index, date].notna().sum() >= 6:
            d = pd.DataFrame({'d': df.loc[keep.index, date], 's': sc}).dropna()
            freq, unit = pick_freq(d['d'])
            s = aggregate(d.rename(columns={'d': '_d', 's': '_s'}), '_d', '_s', freq, 'mean')
            cnt = aggregate(d.rename(columns={'d': '_d'}), '_d', None, freq)
            s = s[cnt.reindex(s.index, fill_value=0) > 0]
            if len(s) >= 3:
                out.chart('line', f'Average sentiment per {unit}', [period_label(i, unit) for i in s.index], [{'name': 'Average score', 'data': s.round(3).tolist()}])
        rating = next((c for c in t.numeric if re.search(r'rating|score|stars|nps', c.lower())), None)
        if rating:
            d = pd.DataFrame({'r': df.loc[keep.index, rating], 's': sc}).dropna()
            if len(d) >= 8 and d['r'].std() > 0:
                r = float(np.corrcoef(d['r'], d['s'])[0, 1])
                out.insight('fact', f'Text sentiment and {human(rating)} agree {"well" if r >= 0.5 else "partly" if r >= 0.2 else "poorly"} (r = {r:+.2f}).')
    if n < 10:
        out.warn(f'Only {n} text(s) — too few to generalise from.')
    out.warn('Sentiment is read by a scoring model, not a person: sarcasm and mixed messages can be misread. Check the examples.')
