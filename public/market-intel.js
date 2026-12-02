/* MARKET INTELLIGENCE — the page (Insights › Market Intelligence) and the
   research card in the RIA AI chat. The server half is market-intel.js.

   Every price shows its source, its time and how fresh it is (live /
   delayed / last price); nothing is simulated, and a symbol the source does
   not answer for says so. The board refreshes itself while it is open
   (Setup › AI Management › Market & Predictions sets how often), without
   reloading the page or losing what is being typed.

   Research ("is HDFC Bank a good long-term investment?", "TCS or Infosys —
   which looks better?") is a card: price behaviour against the NIFTY 50,
   risk, scenario ranges with probabilities, an overall Positive / Neutral /
   Negative with its confidence, the method, the limitations and the
   disclosure. Forecasts are logged and later checked against what happened. */
(function(){
'use strict';
const M = {data: null, loading: false, timer: null, news: null, newsQ: 'Nifty Sensex market', research: null, track: null, aiNote: null, err: '', paused: false, chart: null};
const e = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])));
const hdr = () => Object.assign({'Content-Type': 'application/json'}, typeof apiHeaders === 'function' ? apiHeaders() : {});
async function call(method, url, body){ const r = await fetch(url, {method, headers: hdr(), body: body === undefined ? undefined : JSON.stringify(body)}); const j = await r.json().catch(() => ({})); return Object.assign({status: r.status}, j, {ok: r.ok && j.ok !== false}); }
const nf = (v, d) => v == null || !isFinite(v) ? '—' : Number(v).toLocaleString('en-IN', {maximumFractionDigits: d == null ? 2 : d});
const pc = v => v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%';
const col = v => v == null ? '' : v >= 0 ? 'mk-up' : 'mk-down';
const badge = q => q.error ? '<span class="mk-b mk-b-na">not available</span>' : `<span class="mk-b mk-b-${e(q.freshness)}" title="${e((q.source || '') + ' · ' + (q.time ? new Date(q.time).toLocaleString('en-IN') : ''))}">${e(q.freshLabel || q.freshness)}</span>`;
function spark(vals, up){
  const v = (vals || []).filter(x => x != null && isFinite(x)); if(v.length < 2) return '';
  const lo = Math.min(...v), hi = Math.max(...v), w = 120, h = 30, pts = v.map((x, i) => (i * w / (v.length - 1)).toFixed(1) + ',' + (h - (hi === lo ? h / 2 : (x - lo) / (hi - lo) * h)).toFixed(1)).join(' ');
  return `<svg class="mk-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${up ? 'var(--ok,#15803d)' : 'var(--danger,#b91c1c)'}" stroke-width="1.5"/></svg>`;
}
function tile(q){
  if(q.error) return `<div class="mk-tile mk-na"><div class="mk-l">${e(q.label || q.symbol)}</div><div class="small-note" style="margin:2px 0 0">${e(q.error)}</div><div class="small-note">${e(q.symbol)}</div></div>`;
  return `<div class="mk-tile" onclick="MarketIntel.openChart('${e(q.symbol)}','${e(String(q.label || q.name).replace(/'/g, ''))}')" title="Open the chart">
    <div class="mk-l">${e(q.label || q.name)}</div><div class="mk-p">${nf(q.price)}</div>
    <div class="${col(q.change)}">${q.change == null ? '' : (q.change >= 0 ? '▲ ' : '▼ ') + nf(Math.abs(q.change))} ${pc(q.changePct)}</div>
    ${spark(q.spark, (q.changePct || 0) >= 0)}<div>${badge(q)}</div></div>`;
}

/* ---- the page ---- */
function view(){
  if(!M.data && !M.loading){ load(); }
  start();
  return `<div class="mk" id="mkPage">${body()}</div>`;
}
function body(){
  const d = M.data;
  if(!d) return `<div class="card">${M.err ? e(M.err) : 'Reading the market…'}</div>`;
  const s = d.source || {}, pr = s.price || {};
  return `<div class="card mk-head"><div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
      <div><b>${d.marketOpen ? '🟢 Indian market open' : '⚪ Indian market closed'}</b> <span class="small-note">· read ${e(new Date(d.at).toLocaleTimeString('en-IN'))} · refreshes every ${d.refreshSeconds}s${M.paused ? ' (paused)' : ''}</span></div>
      <div class="row" style="gap:6px"><button class="btn sm" onclick="MarketIntel.refresh()">↻ Refresh</button><button class="btn sm ghost" onclick="MarketIntel.pause()">${M.paused ? '▶ Resume' : '⏸ Pause'}</button></div></div>
      <div class="small-note" style="margin:6px 0 0">Prices: <b>${e(pr.name || '')}</b> (${e(pr.kind || '')}${pr.url ? ', ' + e(pr.url) : ''}) — last answered ${pr.lastOk ? e(new Date(pr.lastOk).toLocaleTimeString('en-IN')) : 'not yet'}${pr.lastError ? ` · <span class="mk-down">last problem: ${e(pr.lastError)}${pr.lastErrorAt ? ' at ' + e(new Date(pr.lastErrorAt).toLocaleTimeString('en-IN')) : ''}</span>` : ''}.
        NAVs: AMFI${s.nav && s.nav.lastOk ? ' — read ' + e(new Date(s.nav.lastOk).toLocaleTimeString('en-IN')) + ' (' + nf(s.nav.count, 0) + ' schemes)' : ''}. <span title="${e(pr.note || '')}">ⓘ live / delayed / last price is shown on every figure.</span></div></div>
    <div class="card"><div class="section-title" style="margin-top:0">Today in brief</div><div style="font-size:13.5px">${e(d.summary || 'No figures to summarise.')}</div>
      <div class="small-note" style="margin:4px 0 0">Written by BOSS from the figures below.</div>
      ${M.aiNote ? `<div class="mk-ai"><div class="small-note" style="margin:0 0 2px">✨ AI market note${M.aiNote.connector ? ' (' + e(M.aiNote.connector) + ')' : ''} — worded by AI from the same figures only:</div>${e(M.aiNote.text || M.aiNote.message)}</div>`
        : `<button class="btn sm" style="margin-top:6px" onclick="MarketIntel.aiSummary()">✨ AI market note</button>`}</div>
    ${d.groups.map(g => `<div class="card"><div class="section-title" style="margin-top:0">${e(g.title)}</div><div class="mk-grid">${g.items.map(tile).join('')}</div></div>`).join('')}
    ${(d.indicators || []).length ? `<div class="card"><div class="section-title" style="margin-top:0">Rates and inflation</div><div class="mk-grid">${d.indicators.map(x => `<div class="mk-tile"><div class="mk-l">${e(x.name)}</div><div class="mk-p">${nf(x.value)}${e(x.unit || '')}</div><div class="small-note" style="margin:0">as of ${e(x.asOf)} · ${e(x.source)}</div><span class="mk-b mk-b-close">entered in Setup</span></div>`).join('')}</div></div>`
      : `<div class="card small-note">Rates and inflation (repo rate, 10-year G-sec, CPI) are not carried by the price feed. An administrator enters them, with their date and source, in Setup › AI Management › Market & Predictions.</div>`}
    ${watchHtml(d)}
    ${researchBox()}
    ${newsHtml()}
    ${trackHtml()}`;
}
function watchHtml(d){
  const w = d.watchlist || [];
  return `<div class="card" id="mkWatch"><div class="section-title" style="margin-top:0">My watchlist</div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:8px"><select id="mkAddType"><option value="stock">Stock, index or ETF</option><option value="fund">Mutual fund (NAV)</option></select>
      <input id="mkAddQ" placeholder="HDFC Bank, NIFTY 50, GOLDBEES, Parag Parikh Flexi Cap…" style="flex:1;min-width:220px" onkeydown="if(event.key==='Enter')MarketIntel.add()"><button class="btn sm primary" onclick="MarketIntel.add()">Add</button>
      <span class="small-note" id="mkAddMsg"></span></div>
    ${w.length ? `<div class="table-wrap"><table id="mkWatchTable"><thead><tr><th>Name</th><th>Price</th><th>Change</th><th>Freshness</th><th>52-week</th><th>Trend</th><th>Alerts</th><th></th></tr></thead><tbody>
      ${w.map(q => `<tr><td><b>${e(q.label || q.name || q.symbol || q.code)}</b><div class="small-note" style="margin:0">${e(q.type)} · ${e(q.symbol || 'AMFI ' + q.code)}</div></td>
        <td>${q.error ? '—' : nf(q.price)}</td><td class="${col(q.changePct)}">${q.error ? e(q.error) : pc(q.changePct)}</td><td>${badge(q)}</td>
        <td class="small-note">${q.low52 != null ? nf(q.low52) + ' – ' + nf(q.high52) : '—'}</td><td class="small-note">${e((q.trend || '').split(':')[0] || '—')}</td>
        <td class="small-note">${(q.alerts || []).map(a => e(a.kind === 'movePct' ? 'move ≥ ' + a.value + '%' : a.kind + ' ' + a.value)).join(', ') || '—'} <button class="btn sm ghost" onclick="MarketIntel.alerts('${e(q.id)}')">✎</button></td>
        <td style="white-space:nowrap">${q.type !== 'fund' && q.symbol ? `<button class="btn sm" onclick="MarketIntel.researchOf('${e(q.symbol)}')">Research</button> ` : ''}<button class="btn sm ghost" onclick="MarketIntel.remove('${e(q.id)}')">✕</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="small-note">Nothing on your watchlist yet — add a stock, index, ETF or fund above, then set alerts on it.</div>'}
    ${(d.alerts || []).length ? `<div class="section-title">Alerts</div><div class="small-note">${d.alerts.slice(0, 10).map(a => `<div>🔔 ${e(new Date(a.at).toLocaleString('en-IN'))} — ${e(a.text)}</div>`).join('')}</div>` : ''}</div>`;
}
function researchBox(){
  return `<div class="card" id="mkResearch"><div class="section-title" style="margin-top:0">Research a company</div>
    <div class="row" style="gap:6px;flex-wrap:wrap"><input id="mkResQ" placeholder="Company or NSE symbol" value="${e(M.research && M.research.q || '')}" style="flex:1;min-width:200px" onkeydown="if(event.key==='Enter')MarketIntel.researchOf(this.value)">
      <button class="btn sm primary" onclick="MarketIntel.researchOf(document.getElementById('mkResQ').value)">Research</button></div>
    ${M.research ? (M.research.busy ? '<div class="small-note">Reading five years of prices…</div>' : M.research.r.ok ? researchHtml(M.research.r) : `<div class="small-note mk-down">${e(M.research.r.message)}</div>`) : ''}</div>`;
}
function newsHtml(){
  const n = M.news;
  return `<div class="card"><div class="section-title" style="margin-top:0">News and headline tone</div>
    <div class="row" style="gap:6px"><input id="mkNewsQ" value="${e(M.newsQ)}" style="flex:1" onkeydown="if(event.key==='Enter')MarketIntel.loadNews(this.value)"><button class="btn sm" onclick="MarketIntel.loadNews(document.getElementById('mkNewsQ').value)">Search</button></div>
    ${!n ? '<div class="small-note">Loading…</div>' : !n.ok ? `<div class="small-note">${e(n.message)}</div>` : !n.news.length ? '<div class="small-note">No headlines from the source for this.</div>'
      : `<div class="small-note" style="margin:4px 0">Overall tone: <b>${e(n.tone)}</b> — ${e(n.toneNote)}</div>${n.news.map(x => `<div class="mk-news"><span class="mk-b mk-t-${e(x.tone)}">${e(x.tone)}</span> ${e(x.title)} <span class="small-note">— ${e(x.publisher)}${x.time ? ', ' + e(new Date(x.time).toLocaleString('en-IN')) : ''}</span></div>`).join('')}`}</div>`;
}
function trackHtml(){
  const t = M.track;
  if(!t) return '<div class="card small-note">Loading the forecast track record…</div>';
  return `<div class="card"><div class="section-title" style="margin-top:0">How past forecasts did</div>
    ${t.evaluated ? `<div style="font-size:13px">${t.evaluated} forecast range(s) have reached their date: <b>${t.coverage}%</b> of outcomes landed inside the 10–90% range (about ${t.expected}% should).${t.suggestedBandFactor ? ' The ranges look ' + (t.coverage < t.expected ? 'too narrow' : 'too wide') + ' — an administrator can set the band factor to ' + t.suggestedBandFactor + ' in Setup.' : ''}</div>
      <div class="table-wrap"><table><thead><tr><th>Horizon</th><th>Checked</th><th>Inside the range</th><th>Direction right</th></tr></thead><tbody>${t.horizons.map(h => `<tr><td>${h.days} trading days</td><td>${h.n}</td><td>${h.coverage}%</td><td>${h.direction}%</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="small-note">${t.logged} forecast(s) logged, ${t.pending} range(s) still waiting for their date. Each research forecast is checked against the actual price on its date.</div>`}
    <div class="small-note">Band factor in use: ${t.bandFactor}.</div></div>`;
}
/* ---- research ---- */
function researchHtml(r){
  const p = r.performance || {}, q = r.quote || {};
  const ov = {Positive: 'mk-up', Negative: 'mk-down', Neutral: ''}[r.overall] || '';
  return `<div class="mk-res">
    <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:6px"><div><b style="font-size:15px">${e(r.name)}</b> <span class="small-note">${e(r.symbol)} · ${e(r.exchange || '')}${r.sector ? ' · ' + e(r.sector) : ''}${r.industry ? ' / ' + e(r.industry) : ''}</span></div>
      <div><b>${nf(q.price)}</b> <span class="${col(q.changePct)}">${pc(q.changePct)}</span> ${badge(Object.assign({}, q, {freshness: r.fresh.freshness, freshLabel: r.fresh.label, source: r.source}))}</div></div>
    <div class="mk-verdict">Overall assessment: <b class="${ov}">${e(r.overall)}</b> · confidence <b>${e(r.confidence)}</b> <span class="small-note">(${r.signals.length} signals, score ${r.score >= 0 ? '+' : ''}${r.score})</span></div>
    <div class="mk-cols">
      <div><div class="rpt-sec-h">Performance</div><table class="lx-kv">${[['1 month', pc((p.returnsPct || {}).month)], ['6 months', pc((p.returnsPct || {}).halfYear)], ['1 year', pc((p.returnsPct || {}).year)], ['5 years, a year', p.annReturn5y == null ? '—' : p.annReturn5y + '%'],
        ['vs NIFTY 50 (6 m)', p.relative6m == null ? '—' : (p.relative6m >= 0 ? '+' : '') + p.relative6m + ' pts'], ['vs NIFTY 50 (1 y)', p.relative1y == null ? '—' : (p.relative1y >= 0 ? '+' : '') + p.relative1y + ' pts']].map(x => `<tr><td>${e(x[0])}</td><td><b>${e(x[1])}</b></td></tr>`).join('')}</table></div>
      <div><div class="rpt-sec-h">Risk</div><table class="lx-kv">${[['Volatility', p.annVol == null ? '—' : p.annVol + '% a year'], ['Worst fall (5 y)', p.maxDrawdown5y == null ? '—' : p.maxDrawdown5y + '%'], ['Beta to NIFTY 50', nf(p.beta)], ['Sharpe (1 y)', nf(p.sharpe)],
        ['52-week range', nf(q.low52) + ' – ' + nf(q.high52)], ['RSI 14', nf(q.rsi14, 1)]].map(x => `<tr><td>${e(x[0])}</td><td><b>${e(x[1])}</b></td></tr>`).join('')}</table></div></div>
    <div class="rpt-sec-h">What the signals say</div><table class="tbl lx-tbl"><thead><tr><th>Signal</th><th>Reading</th><th></th></tr></thead><tbody>${r.signals.map(s => `<tr><td>${e(s.name)}</td><td>${e(s.detail || '')}</td><td class="${s.v > 0 ? 'mk-up' : s.v < 0 ? 'mk-down' : ''}">${s.v > 0 ? '▲ supports' : s.v < 0 ? '▼ against' : '· neutral'}</td></tr>`).join('')}</tbody></table>
    ${r.scenarios.length ? `<div class="rpt-sec-h">Scenarios (probabilities, not promises)</div><table class="tbl lx-tbl"><thead><tr><th>Horizon</th><th>Weak (10%)</th><th>Middle (50%)</th><th>Strong (90%)</th><th>Chance of a gain</th><th>Chance of losing 10%+</th></tr></thead><tbody>
      ${r.scenarios.map(s => `<tr><td>${e(s.label)}<div class="small-note" style="margin:0">to ${e(s.due)}</div></td><td>${nf(s.p10)} <span class="mk-down">${s.r10}%</span></td><td>${nf(s.p50)} <span>${s.r50 >= 0 ? '+' : ''}${s.r50}%</span></td><td>${nf(s.p90)} <span class="mk-up">+${s.r90}%</span></td><td>${s.pUp}%</td><td>${s.pLoss10}%</td></tr>`).join('')}</tbody></table>` : ''}
    ${r.fundamentals ? `<div class="small-note">Fundamentals from the feed: P/E ${e(r.fundamentals.pe)}.</div>` : ''}
    ${(r.risks || []).length ? `<div class="rpt-sec-h">Key risks</div><ul class="lx-list">${r.risks.map(x => `<li>${e(x)}</li>`).join('')}</ul>` : ''}
    ${(r.alternatives || []).length ? `<div class="small-note">Related listings to compare: ${r.alternatives.map(a => `<a href="#" onclick="MarketIntel.researchOf('${e(a.symbol)}');return false">${e(a.name)}</a>`).join(', ')}</div>` : ''}
    ${(r.news || []).length ? `<div class="rpt-sec-h">Recent headlines</div>${r.news.slice(0, 4).map(n => `<div class="mk-news"><span class="mk-b mk-t-${e(n.tone)}">${e(n.tone)}</span> ${e(n.title)} <span class="small-note">— ${e(n.publisher)}</span></div>`).join('')}` : ''}
    <details class="rpt-trace"><summary>Method, sources and limitations</summary><div class="small-note" style="white-space:pre-wrap">${e(r.method)}\n${e(r.limitations.join('\n'))}\nRead ${e(new Date(r.at).toLocaleString('en-IN'))} from ${e(r.source)}.${r.predictionId ? '\nForecast logged as ' + e(r.predictionId) + ' — it will be checked against the actual price on each date.' : ''}</div></details>
    <div class="small-note" style="margin-top:6px">⚖ ${e(r.disclosure)}</div></div>`;
}
async function researchOf(q){
  q = String(q || '').trim(); if(!q) return;
  M.research = {q, busy: true, r: null}; draw();
  const r = await call('GET', '/api/market/research?q=' + encodeURIComponent(q));
  M.research = {q, busy: false, r}; draw();
  loadTrack();
  const x = document.getElementById('mkResearch'); if(x && x.scrollIntoView) x.scrollIntoView({block: 'start'});
}
/* ---- loading and refreshing in place ---- */
async function load(){
  M.loading = true;
  const j = await call('GET', '/api/market/dashboard');
  M.loading = false;
  if(j.ok){ M.data = j; M.err = ''; (j.firedNow || []).forEach(f => { if(typeof toast === 'function') toast('🔔 ' + f.text); }); } else M.err = j.message || 'The market could not be read.';
  if(!M.news) loadNews(M.newsQ);
  if(!M.track) loadTrack();
  draw();
}
async function loadNews(q){ M.newsQ = q || M.newsQ; M.news = null; draw(); M.news = await call('GET', '/api/market/news?q=' + encodeURIComponent(M.newsQ)); draw(); }
async function loadTrack(){ const t = await call('GET', '/api/market/predictions'); M.track = t.ok ? t : {evaluated: 0, logged: 0, pending: 0, bandFactor: 1, horizons: []}; draw(); }
function draw(){
  const p = document.getElementById('mkPage'); if(!p) return;
  /* Keep what is being typed. */
  const keep = ['mkAddQ', 'mkResQ', 'mkNewsQ', 'mkAddType'].map(id => { const x = document.getElementById(id); return x ? [id, x.value, document.activeElement === x] : null; }).filter(Boolean);
  p.innerHTML = body();
  keep.forEach(([id, v, f]) => { const x = document.getElementById(id); if(x){ x.value = v; if(f){ x.focus(); try{ x.setSelectionRange(v.length, v.length); }catch(err){} } } });
}
function start(){
  if(M.timer) return;
  M.timer = setInterval(() => {
    if(typeof currentView === 'undefined' || currentView !== 'market'){ clearInterval(M.timer); M.timer = null; return; }
    const every = ((M.data && M.data.refreshSeconds) || 60) * 1000;
    if(M.paused || document.hidden || M.loading || (M.data && Date.now() - Date.parse(M.data.at) < every - 500)) return;
    load();
  }, 5000);
}
function refresh(){ load(); }
function pause(){ M.paused = !M.paused; draw(); }
async function aiSummary(){
  if(!M.data) return;
  const facts = M.data.summary + '\n' + M.data.groups.map(g => g.title + ': ' + g.items.filter(x => !x.error).map(x => x.label + ' ' + x.price + ' (' + pc(x.changePct) + ', ' + x.freshLabel + ')').join('; ')).join('\n');
  M.aiNote = {text: 'Asking the AI model…'}; draw();
  const r = await call('POST', '/api/market/summary/ai', {facts});
  M.aiNote = r.ok ? {text: r.text, connector: r.connector} : {text: '', message: r.message || 'No AI model answered — the brief above is BOSS’s own.'};
  draw();
}
async function add(){
  const q = (document.getElementById('mkAddQ') || {}).value || '', type = (document.getElementById('mkAddType') || {}).value || 'stock', msg = document.getElementById('mkAddMsg');
  if(!q.trim()) return;
  if(msg) msg.textContent = 'Looking it up…';
  const r = await call('POST', '/api/market/watchlist', {q, type});
  if(!r.ok){ if(msg) msg.textContent = r.message || 'Not added.'; return; }
  const x = document.getElementById('mkAddQ'); if(x) x.value = '';
  await load();
}
async function remove(id){ await call('DELETE', '/api/market/watchlist/' + encodeURIComponent(id)); await load(); }
function alerts(id){
  const it = ((M.data || {}).watchlist || []).find(x => x.id === id); if(!it) return;
  const rows = (it.alerts || []).concat([{kind: 'above', value: ''}, {kind: 'movePct', value: ''}]);
  openModal('Alerts — ' + e(it.label || it.name), `<div class="small-note" style="margin-top:0">A notification in BOSS when the price crosses a level or the day’s move passes a percentage — once a day per alert. Checked while the market is open, every few minutes (Setup sets how often).</div>
    <div id="mkAl">${rows.map((a, i) => `<div class="row" style="gap:6px;margin:4px 0"><select class="mkAlK"><option value="above" ${a.kind === 'above' ? 'selected' : ''}>Price at or above</option><option value="below" ${a.kind === 'below' ? 'selected' : ''}>Price at or below</option><option value="movePct" ${a.kind === 'movePct' ? 'selected' : ''}>Day’s move at least (%)</option></select>
      <input class="mkAlV" type="number" step="any" value="${e(a.value)}" placeholder="${it.price ? nf(it.price) : ''}" style="width:130px"><input type="hidden" class="mkAlId" value="${e(a.id || '')}"></div>`).join('')}</div>
    <div class="small-note" id="mkAlMsg"></div>`, `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" onclick="MarketIntel.saveAlerts('${e(id)}')">Save alerts</button>`);
}
async function saveAlerts(id){
  const ks = document.querySelectorAll('.mkAlK'), vs = document.querySelectorAll('.mkAlV'), ids = document.querySelectorAll('.mkAlId');
  const list = Array.from(ks).map((k, i) => ({kind: k.value, value: Number(vs[i].value), id: ids[i].value || undefined})).filter(a => a.value > 0);
  const r = await call('PUT', '/api/market/watchlist/' + encodeURIComponent(id) + '/alerts', {alerts: list});
  if(!r.ok){ document.getElementById('mkAlMsg').textContent = r.message || 'Not saved.'; return; }
  closeModal(); await load();
}
/* ---- the chart ---- */
async function openChart(symbol, label){
  M.chart = {symbol, label, range: '6M', c: null};
  openModal('Chart — ' + e(label), `<div id="mkChart">Loading…</div>`, `<button class="btn" onclick="closeModal()">Close</button>`, {wide: true});
  chartLoad();
}
async function chartLoad(range){
  if(range) M.chart.range = range;
  const r = await call('GET', '/api/market/candles?symbol=' + encodeURIComponent(M.chart.symbol) + '&range=' + M.chart.range);
  const box = document.getElementById('mkChart'); if(!box) return;
  const rgs = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y'];
  if(!r.ok || !(r.candles || []).length){ box.innerHTML = rangeBar(rgs) + `<div class="small-note">${e(r.message || 'No prices for this range.')}</div>`; return; }
  const c = r.candles, w = 760, h = 260, lo = Math.min(...c.map(x => x[3])), hi = Math.max(...c.map(x => x[2])), vmax = Math.max(1, ...c.map(x => x[5]));
  const X = i => (i * w / Math.max(1, c.length - 1)).toFixed(1), Y = v => (h - (hi === lo ? h / 2 : (v - lo) / (hi - lo) * h)).toFixed(1);
  const up = c[c.length - 1][4] >= c[0][4];
  box.innerHTML = rangeBar(rgs) + `<svg viewBox="0 0 ${w} ${h + 50}" class="mk-chart"><polyline fill="none" stroke="${up ? 'var(--ok,#15803d)' : 'var(--danger,#b91c1c)'}" stroke-width="1.6" points="${c.map((x, i) => X(i) + ',' + Y(x[4])).join(' ')}"/>
    ${c.map((x, i) => `<rect x="${X(i)}" y="${(h + 50 - x[5] / vmax * 40).toFixed(1)}" width="${Math.max(1, w / c.length - 1).toFixed(1)}" height="${(x[5] / vmax * 40).toFixed(1)}" fill="var(--line,#ddd)"/>`).join('')}
    <text x="4" y="12" font-size="11" fill="currentColor">${nf(hi)}</text><text x="4" y="${h - 2}" font-size="11" fill="currentColor">${nf(lo)}</text></svg>
    <div class="small-note">${e(r.symbol)} · ${e(r.range)} in ${e(r.interval)} bars · ${c.length} bars · ${e(new Date(c[0][0]).toLocaleDateString('en-IN'))} to ${e(new Date(c[c.length - 1][0]).toLocaleString('en-IN'))} · ${e(r.source)}, read ${e(new Date(r.fetchedAt).toLocaleTimeString('en-IN'))} · last ${nf(r.price)}</div>`;
}
const rangeBar = rgs => `<div class="row" style="gap:4px;margin-bottom:6px">${rgs.map(x => `<button class="btn sm ${M.chart.range === x ? 'primary' : 'ghost'}" onclick="MarketIntel.chartLoad('${x}')">${x}</button>`).join('')}</div>`;

/* ---- in the RIA AI chat ---- */
const RESEARCH_RE = /\b(good (long[- ]?term )?investment|long[- ]?term|forecast|predict\w*|prediction|outlook|scenarios?|research|analy[sz]e (whether|if|the stock|the share)|should (i|we) (buy|invest)|worth (buying|investing)|(looks|is) better|target price|future (price|of)|kitna (badhega|jayega)|future me)\b/i;
function researchIntent(q){
  if(!RESEARCH_RE.test(q) || /\b(clients?|portfolio of|my clients|aum|sip book|leads?)\b/i.test(q)) return null;
  if(typeof lexiMarketNames !== 'function') return null;
  /* The words of the research question out first, so only the company names are left to look up. */
  const bare = String(q).replace(RESEARCH_RE, ' ').replace(/\b(long[- ]?term|short[- ]?term|good|better|best|investment|invest|looks?|for the|for|the|is|a|an|stock|share|whether|which|or not|not|future|price|bet)\b/ig, ' ').replace(/[—–-]+/g, ' , ');
  const names = lexiMarketNames(bare, []).filter(n => n.length >= 2).slice(0, 2);
  return names.length ? {names} : null;
}
async function chatRun(hit){
  const results = await Promise.all(hit.names.map(n => call('GET', '/api/market/research?q=' + encodeURIComponent(n))));
  ai.turns.push({role: 'assistant', kind: 'mkt-research', content: results.filter(r => r.ok).map(r => r.name + ': ' + r.overall + ' (' + r.confidence + ' confidence)').join('; ') || results.map(r => r.message).join('; '), results});
  return {};
}
function turnHtml(t, ti){
  const ok = (t.results || []).filter(r => r.ok), bad = (t.results || []).filter(r => !r.ok);
  const cmp = ok.length === 2 ? `<div class="mk-verdict">Side by side: ${ok.map(r => `<b>${e(r.name)}</b> ${e(r.overall)} (${e(r.confidence)}), 1-year ${pc((r.performance.returnsPct || {}).year)}, volatility ${r.performance.annVol}%`).join(' · ')}</div>` : '';
  return `<div class="ai-turn ai-bot" data-ti="${ti}"><div class="lx-card">${cmp}${ok.map(researchHtml).join('<hr>')}${bad.map(r => `<div class="small-note mk-down">${e(r.message)}</div>`).join('')}
    <div class="small-note" style="margin-top:6px"><a href="#" onclick="navigate('market');return false">Open Market Intelligence →</a></div></div></div>`;
}

window.MarketIntel = {state: M, view, load, refresh, pause, add, remove, alerts, saveAlerts, researchOf, loadNews, loadTrack, aiSummary, openChart, chartLoad, researchHtml, researchIntent, chatRun, turnHtml, draw};
})();
