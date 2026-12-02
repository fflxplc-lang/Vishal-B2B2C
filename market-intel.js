/* MARKET INTELLIGENCE — the dashboard, watchlists, alerts, research and
   predictions (the page is public/market-intel.js).

   Prices come only from the configured price feed (server.js marketQuote /
   candles: CRM_MARKET_URL, Yahoo Finance's public endpoints by default),
   NAVs from AMFI. Nothing is simulated. Every price carries its time and
   source and is labelled by how fresh it is:
     live      — the Indian market is open and the price is under 2 minutes old
     delayed   — the market is open and the price is older (the public feed is
                 usually ~15 minutes behind)
     close     — the market is shut: the last price of the last session
   A symbol the feed does not answer for says so; rates and inflation the
   feed does not carry are figures an administrator enters (with their date
   and source) in Setup, and are shown as such.

   Research and predictions are calculated here, from the feed's own price
   history: trend, momentum, volatility, drawdown, beta and relative strength
   against the NIFTY 50, and scenario ranges drawn from the stock's own past
   daily moves (a seeded bootstrap — the same inputs give the same answer).
   They are probabilities, not promises, and say so. Each forecast is logged;
   once its date passes it is checked against what happened, and how often
   outcomes land inside the ranges is reported — the band-width factor an
   administrator may then adjust is the one controlled parameter. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_BOARD = {
  indices: [['^NSEI', 'NIFTY 50'], ['^BSESN', 'SENSEX'], ['^NSEBANK', 'NIFTY Bank'], ['^CNXIT', 'NIFTY IT'], ['^INDIAVIX', 'India VIX']],
  global: [['^GSPC', 'S&P 500'], ['^IXIC', 'Nasdaq'], ['^DJI', 'Dow Jones'], ['^FTSE', 'FTSE 100'], ['^N225', 'Nikkei 225'], ['^HSI', 'Hang Seng']],
  commodities: [['GOLDBEES.NS', 'Gold (Nippon Gold ETF, ₹)'], ['GC=F', 'Gold (USD/oz)'], ['SI=F', 'Silver (USD/oz)'], ['CL=F', 'Crude oil (USD)'], ['INR=X', 'USD / INR'], ['^TNX', 'US 10-year yield']],
};
const POS = /\b(gain|gains|rise|rises|rising|rally|rallies|surge|surges|jump|jumps|record|high|beat|beats|strong|growth|upgrade|bullish|profit|profits|positive|outperform|buy|boost|recovers?|recovery)\b/i;
const NEG = /\b(fall|falls|falling|drop|drops|slump|slumps|plunge|plunges|crash|loss|losses|weak|miss|misses|downgrade|bearish|negative|cut|cuts|probe|fraud|default|decline|declines|sell-?off|slowdown|warning|underperform|fear|fears)\b/i;
const istNow = () => new Date(Date.now() + 330 * 60000);
function marketOpen(at) {
  const d = at ? new Date(Date.parse(at) + 330 * 60000) : istNow();
  const day = d.getUTCDay(), m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return day >= 1 && day <= 5 && m >= 9 * 60 + 15 && m <= 15 * 60 + 30;
}
function freshness(q, symbol) {
  if (!q || !q.time) return { freshness: 'unknown', label: 'time not given by the source' };
  const age = (Date.now() - Date.parse(q.time)) / 60000;
  const indian = /\.(NS|BO)$|^\^(NSE|BSE|CNX|INDIA)/i.test(symbol || q.symbol || '');
  const open = indian ? marketOpen() : age < 30;
  if (open && age <= 2) return { freshness: 'live', ageMin: Math.round(age), label: 'live' };
  if (open) return { freshness: 'delayed', ageMin: Math.round(age), label: 'delayed ' + Math.round(age) + ' min' };
  return { freshness: 'close', ageMin: Math.round(age), label: 'last price · ' + new Date(q.time).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) };
}
const tone = (title) => { const p = (String(title).match(new RegExp(POS.source, 'gi')) || []).length, n = (String(title).match(new RegExp(NEG.source, 'gi')) || []).length; return p > n ? 'positive' : n > p ? 'negative' : 'neutral'; };
/* A seeded random generator: the same forecast inputs give the same ranges. */
function rng(seed) { let s = 0; for (const ch of String(seed)) s = (s * 31 + ch.charCodeAt(0)) >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pct = (a, b) => (b ? (a / b - 1) * 100 : null);
const r2 = (n, d = 2) => (n == null || !isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
function quantile(a, q) { const s = a.slice().sort((x, y) => x - y); const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); }

function install({ app, checkApiKey, signedInUser, access, marketQuote, marketCandles, marketSearch, navList, health, source, dataDir, notify, aiAsk, platform, storeList }) {
  const DIR = path.join(dataDir, 'market');
  try { fs.mkdirSync(DIR, { recursive: true }); } catch (e) { /* reported on write */ }
  const file = (n) => path.join(DIR, n);
  const readJson = (n, d) => { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch (e) { return d; } };
  const writeJson = (n, v) => { const t = file(n) + '.tmp'; fs.writeFileSync(t, JSON.stringify(v)); fs.renameSync(t, file(n)); };
  let lists = readJson('watchlists.json', {});         // userKey -> {items:[], log:[]}
  let preds = readJson('predictions.json', { list: [] });
  const P = () => platform && platform();
  const board = () => { const c = P() && P().marketBoard ? P().marketBoard() : null; return c || { indices: DEFAULT_BOARD.indices.map(([symbol, label]) => ({ symbol, label })), global: DEFAULT_BOARD.global.map(([symbol, label]) => ({ symbol, label })), commodities: DEFAULT_BOARD.commodities.map(([symbol, label]) => ({ symbol, label })), refreshSeconds: 60, alertMinutes: 10, indicators: [], sourceNote: '' }; };
  const predictCfg = () => Object.assign({ paths: 2000, bandFactor: 1, horizons: [21, 63, 126, 252], riskFree: 6.5 }, (P() && P().predictConfig ? P().predictConfig() : null) || {});

  function who(req, res) {
    const user = signedInUser(req);
    if (!user) { res.status(401).json({ ok: false, message: 'Sign in first.' }); return null; }
    const p = access.principal(user) || {};
    const m = p.member || {};
    const admin = p.kind === 'admin' || (p.kind === 'partner' && !!p.unrestricted);
    /* An administrator's account with no team record is the first team member, as the page treats it — so alerts reach their bell. */
    const fallback = !m.id && admin && storeList ? ((storeList('team') || []).find((t) => t && !t.deletedAt) || {}).id : null;
    return { user, key: 'u' + user.id, memberId: m.id || fallback || null, name: m.name || user.email, admin };
  }
  async function lite(symbol, label) {
    try {
      const q = await marketQuote(symbol);
      if (!q) return { symbol, label, error: 'not available from this source' };
      const f = freshness(q, symbol);
      return { symbol: q.symbol, label: label || q.name, name: q.name, price: q.price, currency: q.currency, change: q.change, changePct: q.changePct, time: q.time,
        dayHigh: q.dayHigh, dayLow: q.dayLow, high52: q.high52, low52: q.low52, returnsPct: q.returnsPct, trend: q.trend, rsi14: q.rsi14,
        spark: (q.closes || []).slice(-30).map((c) => c[1]), freshness: f.freshness, freshLabel: f.label, ageMin: f.ageMin, source };
    } catch (e) { return { symbol, label, error: e && e.name === 'TimeoutError' ? 'the price feed did not answer in time' : 'could not be read: ' + (e.message || e) }; }
  }
  async function fundLite(item) {
    try {
      const list = await navList();
      const r = list.rows.find((x) => x.code === item.code);
      if (!r) return Object.assign({}, item, { error: 'not in the AMFI list any more' });
      return Object.assign({}, item, { name: r.name, price: r.nav, time: r.date, freshness: 'close', freshLabel: 'NAV of ' + r.date, source: 'AMFI' });
    } catch (e) { return Object.assign({}, item, { error: 'AMFI could not be read: ' + (e.message || e) }); }
  }
  const userList = (key) => (lists[key] = lists[key] || { items: [], log: [] });

  /* ---- alerts ---- */
  function check(item, q) {
    const fired = [];
    (item.alerts || []).forEach((a) => {
      if (q.error || q.price == null) return;
      const today = istNow().toISOString().slice(0, 10);
      if (a.lastFired === today) return;
      const hit = a.kind === 'above' ? q.price >= a.value : a.kind === 'below' ? q.price <= a.value : a.kind === 'movePct' ? Math.abs(q.changePct || 0) >= a.value : false;
      if (!hit) return;
      a.lastFired = today;
      fired.push({ at: new Date().toISOString(), symbol: item.symbol || item.code, name: q.name || item.name, kind: a.kind, value: a.value, price: q.price, changePct: q.changePct,
        text: (q.name || item.name) + (a.kind === 'above' ? ' is at ' + q.price + ', at or above ' + a.value : a.kind === 'below' ? ' is at ' + q.price + ', at or below ' + a.value : ' moved ' + r2(q.changePct) + '% today (alert at ' + a.value + '%)') + ' — ' + (q.freshLabel || '') + ', ' + (q.source || '') });
    });
    return fired;
  }
  async function runAlerts(key, rec, quotes) {
    let fired = [];
    rec.items.forEach((it) => { const q = quotes.get(it.symbol || it.code); if (q) fired = fired.concat(check(it, q)); });
    if (fired.length) {
      rec.log = fired.concat(rec.log || []).slice(0, 100);
      writeJson('watchlists.json', lists);
      if (rec.memberId) fired.forEach((f) => notify(rec.memberId, { title: 'Market alert: ' + f.name, body: f.text, view: 'market', kind: 'marketAlert', by: 'Market Intelligence' }));
    }
    return fired;
  }
  async function quotesFor(items) {
    const out = new Map();
    await Promise.all(items.map(async (it) => { out.set(it.symbol || it.code, it.type === 'fund' ? await fundLite(it) : Object.assign(await lite(it.symbol, it.name), { type: it.type })); }));
    return out;
  }
  let alertTimer = null, lastAlertRun = 0;
  function schedule() {
    if (alertTimer) clearInterval(alertTimer);
    /* Every minute, the interval set in Setup decides whether this is a round. */
    alertTimer = setInterval(async () => {
      const every = Math.max(2, Number(board().alertMinutes) || 10) * 60000;
      if (Date.now() - lastAlertRun < every) return;
      lastAlertRun = Date.now();
      for (const key of Object.keys(lists)) {
        const rec = lists[key];
        if (!rec.items.some((i) => (i.alerts || []).length)) continue;
        try { await runAlerts(key, rec, await quotesFor(rec.items.filter((i) => (i.alerts || []).length))); } catch (e) { /* the next round */ }
      }
    }, 60000);
    alertTimer.unref();
  }
  schedule();

  /* ---- the summary, from the numbers alone ---- */
  function summary(groups, list) {
    const ind = (groups.find((g) => g.key === 'indices') || { items: [] }).items.filter((x) => !x.error && x.changePct != null);
    const glob = (groups.find((g) => g.key === 'global') || { items: [] }).items.filter((x) => !x.error && x.changePct != null);
    const com = (groups.find((g) => g.key === 'commodities') || { items: [] }).items.filter((x) => !x.error && x.changePct != null);
    const lines = [];
    const n = ind.find((x) => /NSEI$/.test(x.symbol)) || ind[0];
    if (n) lines.push(n.label + ' ' + n.price.toLocaleString('en-IN') + ' (' + (n.changePct >= 0 ? '+' : '') + n.changePct + '%, ' + n.freshLabel + ')' + (n.trend ? '; ' + n.trend.split(':')[0] : '') + '.');
    const main = ind.filter((x) => !/VIX/.test(x.label));
    if (main.length > 1) { const up = main.filter((x) => x.changePct > 0).length; const best = main.slice().sort((a, b) => b.changePct - a.changePct)[0], worst = main.slice().sort((a, b) => a.changePct - b.changePct)[0];
      lines.push(up + ' of ' + main.length + ' Indian indices are up; strongest ' + best.label + ' (' + (best.changePct >= 0 ? '+' : '') + best.changePct + '%), weakest ' + worst.label + ' (' + worst.changePct + '%).'); }
    const vix = ind.find((x) => /VIX/.test(x.label));
    if (vix) lines.push('India VIX ' + vix.price + ' — ' + (vix.price < 14 ? 'calm' : vix.price < 20 ? 'normal' : 'nervous') + ' expectations of volatility.');
    if (glob.length) { const up = glob.filter((x) => x.changePct > 0).length; lines.push('Global: ' + up + ' of ' + glob.length + ' up — ' + glob.slice(0, 3).map((x) => x.label + ' ' + (x.changePct >= 0 ? '+' : '') + x.changePct + '%').join(', ') + '.'); }
    const g = com.find((x) => /GOLD|GC=F/.test(x.symbol)); if (g) lines.push('Gold ' + (g.changePct >= 0 ? '+' : '') + g.changePct + '%.');
    const w = (list || []).filter((x) => !x.error && x.changePct != null);
    if (w.length) { const up = w.filter((x) => x.changePct > 0).length; const mv = w.slice().sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))[0];
      lines.push('Your watchlist: ' + up + ' of ' + w.length + ' up; biggest move ' + (mv.label || mv.name) + ' ' + (mv.changePct >= 0 ? '+' : '') + mv.changePct + '%.'); }
    return lines.join(' ');
  }

  /* ---- routes: the board ---- */
  app.get('/api/market/dashboard', checkApiKey, async (req, res) => {
    const w = who(req, res); if (!w) return;
    const b = board();
    const groups = await Promise.all([['indices', 'Indian indices'], ['global', 'Global markets'], ['commodities', 'Gold, commodities, currency and yields']].map(async ([key, title]) =>
      ({ key, title, items: await Promise.all((b[key] || []).map((x) => lite(x.symbol, x.label))) })));
    const rec = userList(w.key); rec.memberId = w.memberId;
    const quotes = await quotesFor(rec.items);
    const fired = await runAlerts(w.key, rec, quotes);
    const watch = rec.items.map((it) => Object.assign({ id: it.id, type: it.type, alerts: it.alerts || [] }, quotes.get(it.symbol || it.code) || {}, { label: it.name || (quotes.get(it.symbol || it.code) || {}).name }));
    res.set('Cache-Control', 'no-store').json({ ok: true, at: new Date().toISOString(), marketOpen: marketOpen(), groups, watchlist: watch, alerts: (rec.log || []).slice(0, 20), firedNow: fired,
      indicators: b.indicators || [], refreshSeconds: b.refreshSeconds || 60, summary: summary(groups, watch), source: status() });
  });
  function status() {
    const h = health();
    return { price: { name: source, url: h.host, kind: h.kind, lastOk: h.lastOk, lastError: h.lastError, lastErrorAt: h.lastErrorAt, lastMs: h.lastMs, calls: h.calls, fails: h.fails,
        note: (board().sourceNote || '') || 'Public, unofficial endpoints: prices are usually delayed about 15 minutes, and are labelled by how fresh they are. A licensed feed replaces them in server.js (marketGet / marketQuote) without changing anything else.' },
      nav: { name: 'AMFI', lastOk: h.navOk, count: h.navCount, lastError: h.navError } };
  }
  app.get('/api/market/sources', checkApiKey, (req, res) => { const w = who(req, res); if (!w) return; res.set('Cache-Control', 'no-store').json(Object.assign({ ok: true }, status())); });
  app.get('/api/market/news', checkApiKey, async (req, res) => {
    const w = who(req, res); if (!w) return;
    const q = String((req.query || {}).q || 'Nifty Sensex market').slice(0, 80);
    try {
      const got = await marketSearch(q);
      const news = (got.news || []).map((n) => Object.assign({}, n, { tone: tone(n.title) }));
      const sc = news.reduce((s, n) => s + (n.tone === 'positive' ? 1 : n.tone === 'negative' ? -1 : 0), 0);
      res.set('Cache-Control', 'no-store').json({ ok: true, q, news, tone: news.length ? (sc > 0 ? 'positive' : sc < 0 ? 'negative' : 'neutral') : 'none', toneNote: 'Headline tone is read from the words of the headlines — a rough signal, not a judgement of the news.', source });
    } catch (e) { res.json({ ok: false, message: 'news could not be read: ' + (e.message || e) }); }
  });
  app.post('/api/market/summary/ai', checkApiKey, async (req, res) => {
    const w = who(req, res); if (!w) return;
    const text = String((req.body || {}).facts || '').slice(0, 6000);
    if (!text) return res.status(400).json({ ok: false, message: 'Nothing to summarise.' });
    if (typeof aiAsk !== 'function') return res.json({ ok: false, message: 'No AI model is connected.' });
    aiAsk('auto', 'You write a short market note for an Indian advisory firm. Use only the figures given; do not add numbers, forecasts or advice. Three to five sentences.', text, (r) => {
      res.json(r.ok ? { ok: true, text: r.text, connector: r.connector } : { ok: false, message: r.message || 'No model answered.' });
    });
  });

  /* ---- routes: the watchlist ---- */
  app.get('/api/market/watchlist', checkApiKey, (req, res) => { const w = who(req, res); if (!w) return; const rec = userList(w.key); res.json({ ok: true, items: rec.items, log: (rec.log || []).slice(0, 50) }); });
  app.post('/api/market/watchlist', checkApiKey, async (req, res) => {
    const w = who(req, res); if (!w) return;
    const b = req.body || {}, rec = userList(w.key);
    rec.memberId = w.memberId;
    if (rec.items.length >= 60) return res.status(400).json({ ok: false, message: 'A watchlist holds at most 60 names.' });
    try {
      let item = null;
      if (b.type === 'fund') {
        const list = await navList(), q = String(b.q || '').toLowerCase().split(/\s+/).filter(Boolean);
        const hit = list.rows.filter((r) => q.every((t) => r.name.toLowerCase().indexOf(t) >= 0)).sort((a, b2) => (b2.direct - a.direct) || (b2.growth - a.growth) || a.name.length - b2.name.length)[0];
        if (!hit) return res.status(404).json({ ok: false, message: 'No AMFI scheme matched “' + b.q + '”.' });
        item = { id: crypto.randomBytes(4).toString('hex'), type: 'fund', code: hit.code, name: hit.name, alerts: [] };
      } else {
        const sym = String(b.symbol || '').trim();
        let found = sym ? { symbol: sym, name: b.name || sym } : null;
        if (!found) { const s = await marketSearch(String(b.q || '').slice(0, 80)); found = s.listings[0] || null; }
        if (!found) return res.status(404).json({ ok: false, message: 'No listing matched “' + b.q + '”.' });
        const q = await marketQuote(found.symbol);
        if (!q) return res.status(404).json({ ok: false, message: 'The price feed has no price for ' + found.symbol + '.' });
        item = { id: crypto.randomBytes(4).toString('hex'), type: /^\^/.test(q.symbol) ? 'index' : /BEES|ETF/i.test(q.symbol + q.name) ? 'etf' : 'stock', symbol: q.symbol, name: q.name, alerts: [] };
      }
      if (rec.items.some((x) => (x.symbol || x.code) === (item.symbol || item.code))) return res.status(409).json({ ok: false, message: item.name + ' is already on your watchlist.' });
      rec.items.push(item);
      writeJson('watchlists.json', lists);
      res.json({ ok: true, item });
    } catch (e) { res.status(503).json({ ok: false, message: 'The source did not answer: ' + (e.message || e) }); }
  });
  app.delete('/api/market/watchlist/:id', checkApiKey, (req, res) => {
    const w = who(req, res); if (!w) return;
    const rec = userList(w.key);
    rec.items = rec.items.filter((x) => x.id !== req.params.id);
    writeJson('watchlists.json', lists);
    res.json({ ok: true });
  });
  app.put('/api/market/watchlist/:id/alerts', checkApiKey, (req, res) => {
    const w = who(req, res); if (!w) return;
    const rec = userList(w.key), it = rec.items.find((x) => x.id === req.params.id);
    if (!it) return res.status(404).json({ ok: false, message: 'Not on your watchlist.' });
    const list = Array.isArray((req.body || {}).alerts) ? req.body.alerts : [];
    const out = [];
    for (const a of list.slice(0, 6)) {
      const kind = ['above', 'below', 'movePct'].indexOf(a.kind) >= 0 ? a.kind : null, value = Number(a.value);
      if (!kind || !isFinite(value) || value <= 0) return res.status(400).json({ ok: false, message: 'An alert is “above”, “below” (a price) or “movePct” (a day’s move in %), with a positive number.' });
      if (kind === 'movePct' && value > 50) return res.status(400).json({ ok: false, message: 'A day’s move alert is between 0 and 50%.' });
      out.push({ id: a.id || crypto.randomBytes(3).toString('hex'), kind, value, lastFired: (it.alerts || []).find((x) => x.id === a.id) ? (it.alerts.find((x) => x.id === a.id).lastFired || null) : null });
    }
    it.alerts = out;
    writeJson('watchlists.json', lists);
    res.json({ ok: true, item: it });
  });

  /* ---- research and scenarios ---- */
  async function history(symbol) {
    const c = await marketCandles(symbol, '5Y');
    const daily = await marketCandles(symbol, '1Y');
    return { weekly: (c && c.candles) || [], daily: (daily && daily.candles) || [] };
  }
  function stats(closes, perYear) {
    const r = []; for (let i = 1; i < closes.length; i++) if (closes[i - 1] > 0 && closes[i] > 0) r.push(Math.log(closes[i] / closes[i - 1]));
    if (r.length < 20) return null;
    const mean = r.reduce((a, b) => a + b, 0) / r.length, sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1));
    let peak = closes[0], mdd = 0; closes.forEach((c) => { peak = Math.max(peak, c); mdd = Math.min(mdd, c / peak - 1); });
    return { returns: r, annReturn: (Math.exp(mean * perYear) - 1) * 100, annVol: sd * Math.sqrt(perYear) * 100, maxDrawdown: mdd * 100, n: r.length };
  }
  function beta(a, b) {
    const n = Math.min(a.length, b.length); if (n < 30) return null;
    const x = a.slice(-n), y = b.slice(-n), mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
    let cov = 0, vy = 0; for (let i = 0; i < n; i++) { cov += (x[i] - mx) * (y[i] - my); vy += (y[i] - my) ** 2; }
    return vy ? cov / vy : null;
  }
  /* Scenario ranges: many paths built from the stock's own past daily moves (block bootstrap). */
  function scenarios(symbol, price, daily, cfg, asOf) {
    const rets = daily, rand = rng(symbol + '|' + asOf + '|' + cfg.paths + '|' + cfg.bandFactor), out = [];
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    cfg.horizons.forEach((h) => {
      const finals = [];
      for (let p = 0; p < cfg.paths; p++) {
        let s = 0, i = 0;
        while (i < h) { const start = Math.floor(rand() * Math.max(1, rets.length - 5)); for (let k = 0; k < 5 && i < h; k++, i++) s += mean + (rets[start + k] - mean) * cfg.bandFactor; }
        finals.push(Math.exp(s) - 1);
      }
      const due = new Date(Date.parse(asOf) + Math.round(h * 365 / 252) * 86400000).toISOString().slice(0, 10);
      out.push({ days: h, label: h <= 21 ? '1 month' : h <= 63 ? '3 months' : h <= 126 ? '6 months' : '1 year', due,
        p10: r2(price * (1 + quantile(finals, 0.1))), p50: r2(price * (1 + quantile(finals, 0.5))), p90: r2(price * (1 + quantile(finals, 0.9))),
        r10: r2(quantile(finals, 0.1) * 100, 1), r50: r2(quantile(finals, 0.5) * 100, 1), r90: r2(quantile(finals, 0.9) * 100, 1),
        pUp: r2(100 * finals.filter((f) => f > 0).length / finals.length, 0), pLoss10: r2(100 * finals.filter((f) => f < -0.1).length / finals.length, 0) });
    });
    return out;
  }
  async function research(q, w, log) {
    let listing = null, alternatives = [], news = [];
    if (/^[\^A-Za-z0-9.&=_-]{1,30}$/.test(q) && /[.^=]/.test(q)) listing = { symbol: q, name: q };
    else { const s = await marketSearch(q); listing = s.listings[0] || null; alternatives = s.listings.slice(1, 4); news = s.news || []; }
    if (!listing) return { ok: false, notFound: true, message: 'No NSE or BSE listing matched “' + q + '”.' };
    const quote = await marketQuote(listing.symbol);
    if (!quote) return { ok: false, notFound: true, message: 'The price feed has no prices for ' + listing.symbol + '.' };
    const [h, idx] = await Promise.all([history(listing.symbol), history('^NSEI').catch(() => ({ weekly: [], daily: [] }))]);
    const dc = h.daily.map((c) => c[4]), wc = h.weekly.map((c) => c[4]);
    const sDaily = stats(dc, 252), sWeekly = stats(wc, 52), iDaily = stats(idx.daily.map((c) => c[4]), 252);
    const cfg = predictCfg();
    const b = sDaily && iDaily ? beta(sDaily.returns, iDaily.returns) : null;
    const rel6 = quote.returnsPct && quote.returnsPct.halfYear != null && idx.daily.length > 126 ? quote.returnsPct.halfYear - pct(idx.daily[idx.daily.length - 1][4], idx.daily[idx.daily.length - 127][4]) : null;
    const rel1y = sWeekly && quote.returnsPct && quote.returnsPct.year != null && idx.daily.length > 200 ? quote.returnsPct.year - pct(idx.daily[idx.daily.length - 1][4], idx.daily[0][4]) : null;
    const sc = sDaily ? scenarios(listing.symbol, quote.price, sDaily.returns, cfg, quote.time || new Date().toISOString()) : [];
    /* The assessment: signals that agree, counted — not a model's opinion. */
    const sig = [];
    const add = (name, v, detail) => sig.push({ name, v, detail });
    if (quote.sma50 && quote.sma200) add('Trend', quote.price > quote.sma50 && quote.sma50 > quote.sma200 ? 1 : quote.price < quote.sma50 && quote.sma50 < quote.sma200 ? -1 : 0, quote.trend);
    if (rel6 != null) add('Relative strength (6 months vs NIFTY 50)', rel6 > 5 ? 1 : rel6 < -5 ? -1 : 0, (rel6 >= 0 ? '+' : '') + r2(rel6, 1) + ' points against the index');
    if (rel1y != null) add('Relative strength (1 year vs NIFTY 50)', rel1y > 5 ? 1 : rel1y < -5 ? -1 : 0, (rel1y >= 0 ? '+' : '') + r2(rel1y, 1) + ' points against the index');
    if (sWeekly) add('Long-run return (5 years)', sWeekly.annReturn > 12 ? 1 : sWeekly.annReturn < 4 ? -1 : 0, r2(sWeekly.annReturn, 1) + '% a year');
    if (sDaily) add('Volatility', sDaily.annVol > 40 ? -1 : sDaily.annVol < 22 ? 1 : 0, r2(sDaily.annVol, 1) + '% a year');
    if (sWeekly) add('Worst fall (5 years)', sWeekly.maxDrawdown < -45 ? -1 : sWeekly.maxDrawdown > -25 ? 1 : 0, r2(sWeekly.maxDrawdown, 1) + '% from a peak');
    if (quote.rsi14 != null) add('Momentum (RSI 14)', quote.rsi14 > 75 ? -1 : quote.rsi14 < 30 ? 1 : 0, r2(quote.rsi14, 1) + (quote.rsi14 > 70 ? ' — stretched' : quote.rsi14 < 30 ? ' — oversold' : ''));
    if (quote.pe > 0) add('Valuation (P/E)', quote.pe > 60 ? -1 : quote.pe < 18 ? 1 : 0, 'P/E ' + quote.pe + ' (from the feed)');
    const score = sig.reduce((s, x) => s + x.v, 0), agree = sig.length ? Math.abs(sig.filter((x) => Math.sign(x.v) === Math.sign(score) && x.v).length) / sig.length : 0;
    const overall = score >= 2 ? 'Positive' : score <= -2 ? 'Negative' : 'Neutral';
    const years = sWeekly ? sWeekly.n / 52 : sDaily ? sDaily.n / 252 : 0;
    const confidence = years < 1 ? 'Low' : agree >= 0.6 && Math.abs(score) >= 3 && years >= 3 ? 'High' : 'Medium';
    const risks = [];
    if (sDaily && sDaily.annVol > 35) risks.push('High volatility: moves of ' + r2(sDaily.annVol / Math.sqrt(12), 1) + '% in a month are ordinary for it.');
    if (sWeekly && sWeekly.maxDrawdown < -40) risks.push('It has fallen ' + r2(-sWeekly.maxDrawdown, 0) + '% from a peak in the last five years.');
    if (b != null && b > 1.2) risks.push('Beta ' + r2(b) + ': it has moved more than the market, both ways.');
    if (quote.rsi14 > 70) risks.push('RSI ' + quote.rsi14 + ': stretched after a run-up; pauses are common from here.');
    if (!(quote.pe > 0)) risks.push('Fundamentals (revenue, profit, debt, cash flow, valuation) are not available from the connected price feed — this assessment rests on price behaviour alone.');
    const result = { ok: true, at: new Date().toISOString(), symbol: quote.symbol, name: quote.name, exchange: quote.exchange, sector: listing.sector || '', industry: listing.industry || '',
      quote: Object.assign({}, quote, { history: undefined, closes: undefined }), fresh: freshness(quote, quote.symbol), source,
      performance: { returnsPct: quote.returnsPct, annReturn5y: sWeekly ? r2(sWeekly.annReturn, 1) : null, annVol: sDaily ? r2(sDaily.annVol, 1) : null, maxDrawdown5y: sWeekly ? r2(sWeekly.maxDrawdown, 1) : null,
        beta: r2(b), relative6m: r2(rel6, 1), relative1y: r2(rel1y, 1), sharpe: sDaily ? r2((sDaily.annReturn - cfg.riskFree) / sDaily.annVol) : null },
      technical: quote.technical || null, signals: sig, overall, confidence, score, scenarios: sc,
      fundamentals: quote.pe > 0 ? { pe: quote.pe } : null,
      news: news.map((n) => Object.assign({}, n, { tone: tone(n.title) })), alternatives,
      method: 'Scenario ranges: ' + cfg.paths + ' paths built from the stock’s own daily moves over the last year (blocks of 5 days, band factor ' + cfg.bandFactor + '); 10th, 50th and 90th percentiles. Assessment: ' + sig.length + ' price-based signals, each +1 / 0 / −1, added up (≥ +2 Positive, ≤ −2 Negative).',
      limitations: ['Probabilities from past behaviour, not a forecast of events: results, news or the market can move it outside these ranges.', 'Prices from ' + source + ', ' + freshness(quote, quote.symbol).label + '.', !(quote.pe > 0) ? 'No fundamentals from this source.' : ''].filter(Boolean),
      risks, disclosure: 'General research for the firm’s use, not personal advice. A recommendation to a client needs the client’s risk profile and suitability check, the disclosures, and an authorised advisor’s approval.' };
    if (log && sc.length) {
      const id = 'PRED-' + crypto.randomBytes(5).toString('hex').toUpperCase();
      preds.list.push({ id, at: result.at, by: w.key, symbol: quote.symbol, name: quote.name, price0: quote.price, priceAt: quote.time, overall, confidence, method: { paths: cfg.paths, bandFactor: cfg.bandFactor },
        horizons: sc.map((x) => ({ days: x.days, due: x.due, p10: x.p10, p50: x.p50, p90: x.p90, pUp: x.pUp })) });
      if (preds.list.length > 5000) preds.list = preds.list.slice(-5000);
      writeJson('predictions.json', preds);
      result.predictionId = id;
    }
    return result;
  }
  app.get('/api/market/research', checkApiKey, async (req, res) => {
    const w = who(req, res); if (!w) return;
    const q = String((req.query || {}).q || (req.query || {}).symbol || '').trim().slice(0, 80);
    if (!q) return res.status(400).json({ ok: false, message: 'Say which company.' });
    try { res.set('Cache-Control', 'no-store').json(await research(q, w, (req.query || {}).log !== '0')); }
    catch (e) { res.json({ ok: false, message: e && e.name === 'TimeoutError' ? 'the price feed did not answer in time' : 'research could not be done: ' + (e.message || e) }); }
  });

  /* ---- predictions, checked against what happened ---- */
  async function evaluate() {
    const today = istNow().toISOString().slice(0, 10);
    const due = preds.list.filter((p) => p.horizons.some((h) => h.due <= today && !h.outcome));
    const bySym = new Map();
    for (const p of due) {
      if (!bySym.has(p.symbol)) { try { const c = await marketCandles(p.symbol, '5Y'); const d = await marketCandles(p.symbol, '1Y'); bySym.set(p.symbol, ((d && d.candles) || []).concat((c && c.candles) || []).sort((a, b) => a[0] - b[0])); } catch (e) { bySym.set(p.symbol, []); } }
      const candles = bySym.get(p.symbol);
      p.horizons.forEach((h) => {
        if (h.outcome || h.due > today) return;
        const t = Date.parse(h.due + 'T10:00:00Z');
        const bar = candles.filter((c) => c[0] <= t + 86400000).pop();
        if (!bar) return;
        const actual = bar[4];
        h.outcome = { at: new Date(bar[0]).toISOString().slice(0, 10), price: r2(actual), inBand: actual >= h.p10 && actual <= h.p90, direction: Math.sign(actual - p.price0) === Math.sign(h.p50 - p.price0) || (Math.abs(h.p50 - p.price0) / p.price0 < 0.005),
          returnPct: r2(pct(actual, p.price0), 1) };
      });
    }
    if (due.length) writeJson('predictions.json', preds);
  }
  setInterval(() => { evaluate().catch(() => {}); }, 6 * 3600 * 1000).unref();
  function track(filter) {
    const rows = []; preds.list.filter(filter || (() => true)).forEach((p) => p.horizons.forEach((h) => { if (h.outcome) rows.push({ p, h }); }));
    const by = {};
    rows.forEach(({ h }) => { const k = h.days; const b = by[k] || (by[k] = { days: k, n: 0, inBand: 0, direction: 0 }); b.n++; b.inBand += h.outcome.inBand ? 1 : 0; b.direction += h.outcome.direction ? 1 : 0; });
    const total = rows.length, inBand = rows.filter((x) => x.h.outcome.inBand).length;
    const coverage = total ? r2(100 * inBand / total, 0) : null;
    const cfg = predictCfg();
    /* The ranges are 10th–90th percentiles: about 80% of outcomes should land inside. */
    const suggest = total >= 20 && coverage != null ? (coverage < 70 ? r2(cfg.bandFactor * 1.15) : coverage > 90 ? r2(cfg.bandFactor * 0.9) : null) : null;
    return { evaluated: total, coverage, expected: 80, horizons: Object.values(by).map((b) => ({ days: b.days, n: b.n, coverage: r2(100 * b.inBand / b.n, 0), direction: r2(100 * b.direction / b.n, 0) })),
      bandFactor: cfg.bandFactor, suggestedBandFactor: suggest, logged: preds.list.length,
      pending: preds.list.reduce((s, p) => s + p.horizons.filter((h) => !h.outcome).length, 0),
      recent: preds.list.slice(-25).reverse().map((p) => ({ id: p.id, at: p.at, symbol: p.symbol, name: p.name, price0: p.price0, overall: p.overall, confidence: p.confidence, horizons: p.horizons })) };
  }
  app.get('/api/market/predictions', checkApiKey, async (req, res) => {
    const w = who(req, res); if (!w) return;
    try { await evaluate(); } catch (e) { /* show what is known */ }
    res.set('Cache-Control', 'no-store').json(Object.assign({ ok: true }, track(w.admin && (req.query || {}).all ? null : (p) => p.by === w.key || w.admin)));
  });

  return { research, status, track, evaluate, reschedule: schedule };
}

module.exports = { install, DEFAULT_BOARD, freshness, marketOpen };
