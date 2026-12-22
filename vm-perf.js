'use strict';
/* VALUE MATRIX — PERFORMANCE FROM NAV HISTORY (05-12-2026).

   What the firm's Client Review shows under "Portfolio Returns" and "Key Ratios", worked out
   from AMFI NAV history (mfapi.in) and the Nifty 500 index (Yahoo Finance), so it need not be
   uploaded:

   - the portfolio back-test: today's percentage allocation applied month by month over the
     last five years (rebalanced to the same weights each month). A scheme with no NAV for a
     month — launched later — has its weight shared out among the others for that month, as
     the Client Review does. Rebased to 100; CAGR, growth multiple, 1Y / 3Y / 5Y.
   - key ratios over the last 36 months of monthly returns, for each scheme, the portfolio
     and the index: annualised mean return and standard deviation, Sharpe, Sortino, Treynor,
     information ratio, beta, up / down capture and the capture ratio.

   Monthly points are the last NAV (or index close) in each calendar month. Nothing is
   estimated: a period the history does not reach, or a ratio without its inputs (no
   risk-free rate → no Sharpe / Sortino / Treynor), is left out and says why. Only scheme
   names, ISINs and percentage weights come in; nothing about a client. Pure functions — the
   server does the fetching. */

const mk = ms => { const d = new Date(ms); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };   // a month as a number
const mkLabel = k => String(Math.floor(k / 12)) + '-' + String(k % 12 + 1).padStart(2, '0');
const r2 = x => x == null || !isFinite(x) ? null : Math.round(x * 100) / 100;

/* [[ms, value]] → Map(month → last value in that month) */
function monthly(points) {
  const m = new Map();
  (points || []).filter(p => p && isFinite(p[0]) && p[1] > 0).sort((a, b) => a[0] - b[0]).forEach(p => m.set(mk(p[0]), p[1]));
  return m;
}
/* month-on-month returns for the months whose month and the month before both have a value */
function monthReturns(m) {
  const out = new Map();
  for (const [k, v] of m) { const p = m.get(k - 1); if (p > 0) out.set(k, v / p - 1); }
  return out;
}
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const sd = a => { if (a.length < 2) return null; const u = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - u) * (x - u), 0) / (a.length - 1)); };

/* the key ratios of a run of monthly returns r against the index b (same months, as fractions); rf in % a year */
function ratios(r, b, rf) {
  if (!r || r.length < 24) return null;
  const n = r.length, mAnn = mean(r) * 12 * 100, s = sd(r), sAnn = s == null ? null : s * Math.sqrt(12) * 100;
  const o = { months: n, mean: r2(mAnn), sd: r2(sAnn) };
  const hasRf = rf != null && isFinite(rf);
  if (hasRf && sAnn) o.sharpe = r2((mAnn - rf) / sAnn);
  if (hasRf) {
    const rfm = rf / 100 / 12, dd = Math.sqrt(r.reduce((x, v) => x + Math.pow(Math.min(0, v - rfm), 2), 0) / n) * Math.sqrt(12) * 100;
    if (dd > 0) o.sortino = r2((mAnn - rf) / dd);
  }
  if (b && b.length === n) {
    const ub = mean(b), ur = mean(r), vb = b.reduce((x, v) => x + (v - ub) * (v - ub), 0) / (n - 1);
    const cov = r.reduce((x, v, i) => x + (v - ur) * (b[i] - ub), 0) / (n - 1);
    if (vb > 0) { o.beta = r2(cov / vb); if (hasRf && o.beta) o.treynor = r2((mAnn - rf) / 100 / (cov / vb)); }
    const te = sd(r.map((v, i) => v - b[i]));
    if (te > 0) o.info = r2((mAnn - ub * 12 * 100) / (te * Math.sqrt(12) * 100));
    const up = [], dn = [];
    b.forEach((v, i) => { if (v > 0) up.push(i); else if (v < 0) dn.push(i); });
    if (up.length) { const x = mean(up.map(i => b[i])); if (x) o.upCapture = r2(mean(up.map(i => r[i])) / x * 100); }
    if (dn.length) { const x = mean(dn.map(i => b[i])); if (x) o.downCapture = r2(mean(dn.map(i => r[i])) / x * 100); }
    if (o.upCapture != null && o.downCapture) o.captureRatio = r2(o.upCapture / o.downCapture * 100);
  }
  return o;
}
/* growth over the last `months` months of a level series [{k, v}] ending at its last point: absolute up to a year, CAGR beyond */
function periodReturn(levels, months) {
  if (!levels.length) return null;
  const end = levels[levels.length - 1], start = levels.find(p => p.k === end.k - months);
  if (!start) return null;
  const g = end.v / start.v;
  return r2(months <= 12 ? (g - 1) * 100 : (Math.pow(g, 12 / months) - 1) * 100);
}

/* schemes: [{weight (%), nav: [[ms, nav]]}], bench: [[ms, close]] (may be empty), rf: % a year or null */
function vmPerformance(schemes, bench, rf, opts) {
  opts = opts || {};
  const years = opts.years || 5, ratioMonths = opts.ratioMonths || 36;
  const S = (schemes || []).map(s => ({ w: Number(s.weight) > 0 ? Number(s.weight) : 0, ret: monthReturns(monthly(s.nav)), m: monthly(s.nav) }));
  const B = monthReturns(monthly(bench));
  const ends = S.filter(s => s.m.size).map(s => Math.max(...s.m.keys()));
  const out = { schemes: S.map(() => null), portfolio: null, bench: null };
  if (!ends.length) return out;
  const last = Math.max(...ends);
  /* the back-test: from the first month any weighted scheme has a return, at most `years` back */
  const lv = [], bl = [];
  let level = 100, blevel = 100, started = false, coverSum = 0, coverN = 0;
  const pr = [];
  for (let k = last - years * 12 + 1; k <= last; k++) {
    let wsum = 0, acc = 0;
    S.forEach(s => { const r = s.ret.get(k); if (s.w > 0 && r != null) { wsum += s.w; acc += s.w * r; } });
    if (!wsum) { if (started) break; continue; }
    if (!started) { started = true; lv.push({ k: k - 1, v: 100 }); if (B.size) bl.push({ k: k - 1, v: 100 }); }
    const rp = acc / wsum; level *= 1 + rp; lv.push({ k, v: level }); pr.push({ k, r: rp });
    coverSum += wsum; coverN++;
    if (bl.length) { const rb = B.get(k); if (rb == null) bl.length = 0; else { blevel *= 1 + rb; bl.push({ k, v: blevel }); } }
  }
  if (lv.length > 1 && lv[lv.length - 1].k === last) {
    const months = lv.length - 1, g = lv[lv.length - 1].v / 100, totalW = S.reduce((x, s) => x + s.w, 0);
    out.portfolio = {
      from: mkLabel(lv[0].k), to: mkLabel(last), months, multiple: r2(g), cagr: r2(months >= 12 ? (Math.pow(g, 12 / months) - 1) * 100 : (g - 1) * 100),
      cover: totalW ? r2(coverSum / coverN / totalW * 100) : null,
      periods: { '1Y': periodReturn(lv, 12), '3Y': periodReturn(lv, 36), '5Y': periodReturn(lv, 60) },
      chart: { labels: lv.map(p => mkLabel(p.k)), port: lv.map(p => r2(p.v)), bench: bl.length === lv.length ? bl.map(p => r2(p.v)) : null },
    };
    if (bl.length === lv.length) out.bench = { periods: { '1Y': periodReturn(bl, 12), '3Y': periodReturn(bl, 36), '5Y': periodReturn(bl, 60) } };
  }
  /* key ratios over the last `ratioMonths` months, where the index has every month */
  const win = []; for (let k = last - ratioMonths + 1; k <= last; k++) win.push(k);
  const bWin = B.size && win.every(k => B.has(k)) ? win.map(k => B.get(k)) : null;
  const run = get => { const a = win.map(get); return a.every(v => v != null) ? a : null; };
  S.forEach((s, i) => { const r = run(k => s.ret.get(k)); out.schemes[i] = r ? ratios(r, bWin, rf) : null; });
  const pm = new Map(pr.map(p => [p.k, p.r]));
  if (out.portfolio) { const r = run(k => pm.get(k)); if (r) out.portfolio.ratios = ratios(r, bWin, rf); }
  if (bWin) { out.bench = out.bench || {}; out.bench.ratios = ratios(bWin, bWin, rf); }
  out.ratioWindow = { from: mkLabel(win[0]), to: mkLabel(last), months: ratioMonths };
  return out;
}

module.exports = { vmPerformance, ratios, monthly, monthReturns };
