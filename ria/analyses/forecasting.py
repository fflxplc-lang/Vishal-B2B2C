"""Forecasting a series of period totals.

Several simple, well-understood methods compete on the series' own past:
each is refit on the history up to a point and asked for the next period,
rolling forward through the last third of the series (a rolling-origin
backtest). The method with the smallest average miss (MAE) is used, and its
backtest errors set the width of the range shown around the forecast — so
the range is what this series has actually missed by, not a textbook guess.

Methods: last value (naive), average of the last 3, drift (straight line from
first to last), linear trend, Holt's damped trend (exponential smoothing),
seasonal naive (same period last year, for monthly/quarterly series with two
years of history), and ridge regression on trend + season (scikit-learn).
"""
import math

import numpy as np

MIN_PERIODS = 6


def _naive(y, h, m):
    return np.repeat(y[-1], h)


def _mean3(y, h, m):
    return np.repeat(np.mean(y[-3:]), h)


def _drift(y, h, m):
    if len(y) < 2:
        return _naive(y, h, m)
    slope = (y[-1] - y[0]) / (len(y) - 1)
    return y[-1] + slope * np.arange(1, h + 1)


def _linear(y, h, m):
    x = np.arange(len(y))
    b, a = np.polyfit(x, y, 1)
    return a + b * np.arange(len(y), len(y) + h)


def _holt(y, h, m, alpha=None, beta=None, phi=0.9):
    """Damped-trend exponential smoothing; alpha/beta picked on in-sample error."""
    best = None
    grid = [0.2, 0.4, 0.6, 0.8] if alpha is None else [alpha]
    bgrid = [0.05, 0.15, 0.3] if beta is None else [beta]
    for a in grid:
        for b in bgrid:
            lvl, tr, sse = y[0], (y[1] - y[0]) if len(y) > 1 else 0.0, 0.0
            for v in y[1:]:
                f = lvl + phi * tr
                sse += (v - f) ** 2
                nl = a * v + (1 - a) * (lvl + phi * tr)
                tr = b * (nl - lvl) + (1 - b) * phi * tr
                lvl = nl
            if best is None or sse < best[0]:
                best = (sse, lvl, tr)
    _, lvl, tr = best
    steps = np.cumsum([phi ** i for i in range(1, h + 1)])
    return lvl + steps * tr


def _snaive(y, h, m):
    if not m or len(y) < 2 * m:
        return None
    return np.array([y[len(y) - m + (i % m)] for i in range(h)])


def _ridge(y, h, m):
    if len(y) < 8:
        return None
    from sklearn.linear_model import Ridge
    n = len(y)

    def feats(idx):
        cols = [idx / max(n, 1)]
        if m and n >= 2 * m:
            cols += [np.sin(2 * np.pi * idx / m), np.cos(2 * np.pi * idx / m)]
        return np.column_stack(cols)
    x = np.arange(n)
    model = Ridge(alpha=1.0).fit(feats(x), y)
    return model.predict(feats(np.arange(n, n + h)))


METHODS = {
    'naive': ('Last value', _naive),
    'mean3': ('Average of last 3 periods', _mean3),
    'drift': ('Drift (first-to-last trend)', _drift),
    'linear': ('Linear trend', _linear),
    'holt': ("Holt's damped trend", _holt),
    'snaive': ('Same period last year', _snaive),
    'ridge': ('Trend + season regression', _ridge),
}


def backtest(y, m, methods=None):
    """-> {method: {'mae', 'mape', 'errors': [...]}} on one-step-ahead rolling forecasts."""
    n = len(y)
    start = max(4, n - max(3, n // 3))
    out = {}
    for key in (methods or METHODS):
        fn = METHODS[key][1]
        errs, apes = [], []
        for cut in range(start, n):
            f = fn(y[:cut], 1, m)
            if f is None:
                errs = None
                break
            e = y[cut] - f[0]
            errs.append(e)
            if y[cut]:
                apes.append(abs(e) / abs(y[cut]) * 100)
        if errs:
            out[key] = {'mae': float(np.mean(np.abs(errs))), 'mape': float(np.mean(apes)) if apes else None,
                        'errors': [float(e) for e in errs], 'tests': len(errs)}
    return out


def forecast(y, horizon, m=None, method=None):
    """y: values per period, oldest first. -> dict or None when too short.
    {method, label, values, lower, upper, mae, mape, scores{method: mae}, tests}"""
    y = np.asarray(y, dtype=float)
    if len(y) < MIN_PERIODS:
        return None
    scores = backtest(y, m)
    if not scores:
        return None
    pick = method if method in scores else min(scores, key=lambda k: (scores[k]['mae'], list(METHODS).index(k)))
    f = METHODS[pick][1](y, horizon, m)
    errs = np.array(scores[pick]['errors'])
    sd = float(np.sqrt(np.mean(errs ** 2))) if len(errs) else 0.0
    z = 1.2816  # 80% range
    width = np.array([z * sd * math.sqrt(i) for i in range(1, horizon + 1)])
    floor = 0.0 if (y >= 0).all() else None
    lower = f - width
    if floor is not None:
        lower = np.maximum(lower, floor)
        f = np.maximum(f, floor)
    return {'method': pick, 'label': METHODS[pick][0], 'values': f.tolist(), 'lower': lower.tolist(), 'upper': (f + width).tolist(),
            'mae': scores[pick]['mae'], 'mape': scores[pick]['mape'], 'tests': scores[pick]['tests'],
            'scores': {k: round(v['mae'], 4) for k, v in scores.items()}}
