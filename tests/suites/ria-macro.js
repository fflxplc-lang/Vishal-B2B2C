/* RIA AI — MARKET VALUATION, MACRO & ASSET-ALLOCATION INSIGHTS (03-12-2026).

   The firm's macro workbook (Setup → Market Valuation & Macro Data) plus live
   Yahoo series, answered by the engine (ria_engine/research/macro.py) and drawn
   by the page: the Then & Now table, the MVM band chart, the up-probability
   S-curve, gold relative valuation, the earnings heat matrix, the US 10Y
   regimes and the (illustrative) strategy spectrum — in chat and in the
   "Market Valuation & Macro Outlook" PDF. Yahoo is a local fake (run.sh points
   CRM_MARKET_URL at it); no test reaches the internet.

   Steps:
     1. engine up.
     2. nothing uploaded: "market valuation" answers, every sheet-backed
        figure reads "Not in uploaded macro sheet", nothing invented.
     3. Setup tab: the template (bands pre-filled), then a synthetic workbook
        uploaded through the tab's own reader; counts and preview shown.
    3b. "Download pre-filled (live data)": the upload carried, empty "Now"
        filled live with its source; the file reads back; blank → six live.
     4. "market valuation": all seven sections in order, the Then & Now
        arrows, the MVM state tied to the policy-valuation-matrix, the six
        charts drawn in the DOM.
     5. each focused question routes to its own section (and the full
        outlook pill); "market valuation matrix" stays with the SOP.
     6. the PDF: cover, seven sections, charts drawn, Favourable /
        Unfavourable / Steady, sources, disclaimer, approval note.
     7. the allocation backdrop line from the uploaded sheet.
     8. no order words anywhere.

   Synthetic data only (ZZ names). */
const path = require('path');
const fs = require('fs');
const http = require('http');
const {spawn} = require('child_process');
const {suite} = require('../lib/harness');
const {xlsxBook} = require('../lib/xlsx-write');
const BASE = Number(process.env.BOSS_PORT || 3000);
const YAHOO_PORT = BASE + 317, ENGINE_PORT = BASE + 400;
const ROOT = path.join(__dirname, '..', '..');
const DBFILE = path.join(ROOT, 'tests', '.work', 'ria-macro-' + BASE + '.sqlite');
const BAD = /\b(Buy|BUY|buy|Sell|SELL|sell)\b/;

/* monthly closes from `start` (yyyy-mm) to Nov-2026 */
function monthly(start, f){
  const [y0, m0] = start.split('-').map(Number), t = [], c = [];
  for(let y = y0, m = m0 - 1, i = 0; y < 2026 || (y === 2026 && m <= 10); m++, i++){
    if(m === 12){ m = 0; y++; if(y > 2026) break; }
    t.push(Math.floor(Date.UTC(y, m, 1) / 1000)); c.push(Math.round(f(i, y) * 10000) / 10000);
  }
  return {t, c};
}
function chartJson(symbol, s, price){
  return {chart: {result: [{meta: {symbol, currency: 'USD', regularMarketPrice: price != null ? price : s.c[s.c.length - 1], chartPreviousClose: s.c[s.c.length - 2],
    regularMarketTime: Math.floor(Date.UTC(2026, 11, 2, 10) / 1000)}, timestamp: s.t, indicators: {quote: [{close: s.c, high: s.c, low: s.c, volume: s.c.map(() => 0)}]}}], error: null}};
}
function daily(last){
  const t = [], c = [];
  for(let i = 60; i >= 0; i--){ t.push(Math.floor((Date.UTC(2026, 11, 2) - i * 86400000) / 1000)); c.push(last * (1 - i * 0.001)); }
  return {t, c};
}
const SERIES = {
  '^TNX': monthly('2000-01', (i, y) => y <= 2010 ? 4.6 : y <= 2023 ? 2.4 : 4.3),
  '^GSPC': monthly('2000-01', i => 1400 * Math.pow(1.0075, i)),
  '^CRSLDX': monthly('2005-01', i => 2000 * Math.pow(1.009, i)),
  'INR=X': monthly('2000-01', i => 45 * Math.pow(1.0012, i)),
  'GOLDBEES.NS': monthly('2010-01', i => 18 * Math.pow(1.009, i)),
  '^NSEI': monthly('2000-01', i => 1500 * Math.pow(1.0095, i)),
};
const QUOTES = {'^NSEI': 25349.7, 'BZ=F': 89.37};
const hits = [];
/* NSE's index list and RBI's home page (macro auto-fill), on the same fake server: run.sh points CRM_NSE_INDICES_URL and CRM_RBI_URL here */
const NSE = {timestamp: '03-Dec-2026 15:30', data: [{index: 'NIFTY NEXT 50', pe: '30.1', pb: '5.2'}, {index: 'NIFTY 50', last: 25349.7, pe: '22.40', pb: '3.40', dy: '1.3'}]};
const RBI = '<html><body><div class="current-rates"><table><tr><td>Policy Repo Rate</td><td>: 5.25%</td></tr><tr><td>Standing Deposit Facility Rate</td><td>: 5.00%</td></tr></table></div></body></html>';
const yahoo = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), m = u.pathname.match(/^\/v8\/finance\/chart\/(.+)$/), sym = m && decodeURIComponent(m[1]);
  if(u.pathname === '/api/allIndices'){ hits.push('NSE'); res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(NSE)); }
  if(u.pathname === '/rbi/'){ hits.push('RBI'); res.setHeader('Content-Type', 'text/html'); return res.end(RBI); }
  hits.push(sym + ' ' + u.searchParams.get('interval'));
  res.setHeader('Content-Type', 'application/json');
  if(u.searchParams.get('interval') === '1mo' && SERIES[sym]) return res.end(JSON.stringify(chartJson(sym, SERIES[sym])));
  if(QUOTES[sym] != null) return res.end(JSON.stringify(chartJson(sym, daily(QUOTES[sym]), QUOTES[sym])));
  res.statusCode = 404; res.end('{"chart":{"result":null}}');
});

/* the workbook: the same figures as the engine's unit-test fixture */
const D = iso => ({d: iso});
function mvmRows(){
  const out = [['Date', 'MVM %']];
  for(let y = 2005, m = 0; y < 2026 || m < 10; m++){
    if(m === 12){ m = 0; y++; }
    const iso = y + '-' + String(m + 1).padStart(2, '0') + '-28', i = (y - 2005) * 12 + m;
    let v = Math.round(30 * Math.sin(i / 14) * 10) / 10;
    if(iso === '2020-04-28') v = -38;
    out.push([D(iso), v]);
  }
  out.push([D('2026-11-18'), -6]);
  return out;
}
function goldRows(){
  const out = [['Date', 'Premium/Discount %']];
  for(let i = 0; i < 202; i++){ const y = 2010 + Math.floor(i / 12), m = i % 12; out.push([D(y + '-' + String(m + 1).padStart(2, '0') + '-28'), Math.round(30 * Math.sin(i / 12) * 100) / 100]); }
  out.push([D('2026-11-20'), 29]);
  return out;
}
const T = '2024-09-06', N = '2026-11-23', N2 = '2026-10-31';
const BOOK = xlsxBook([
  {name: 'About', rows: [['Field', 'Value'], ['Source', 'ZZ Research'], ['As of', D(N)]]},
  {name: 'ThenNow', rows: [['Metric', 'Then date', 'Then value', 'Now date', 'Now value', 'Better when', 'Tolerance %'],
    ['Nifty 50 Close', D(T), 25940.4, D(N), 25349.7, 'Neutral', ''], ['Nifty 50 P/E (x)', D(T), 24.12, D(N), 20.65, 'Lower', ''],
    ['Nifty 50 P/B (x)', D(T), 3.83, D(N), 3.11, 'Lower', ''], ['Implied ROE', '', '', '', '', 'Higher', 6],
    ['Bank credit growth (YoY)', D(T), 13.3, D(N2), 19.5, 'Higher', ''], ['Bank deposit growth (YoY)', D(T), 11.1, D(N2), 16.9, 'Higher', ''],
    ['India 10Y G-Sec yield', D(T), 6.76, D(N), 7.2, 'Lower', ''], ['Brent crude futures (USD/bbl)', D(T), 75.17, D(N), 89.37, 'Lower', ''],
    ['RBI policy repo rate', D(T), 6.5, D(N), 5.5, 'Lower', '']]},
  {name: 'MVM', rows: mvmRows()},
  {name: 'MVM_Probability', rows: [['MVM %', 'Up probability %'], [-40, 100], [-20, 93.4], [-10, 75.8], [-7, 68.1], [-5, 63.9], [0, 48.5], [10, 14.9], [27, 0]]},
  {name: 'MVM_Bands', rows: [['State', 'From %', 'To %'], ['Expensive', 15, ''], ['Fair Value Plus', 5, 15], ['Fair Value', -5, 5], ['Attractive', -15, -5], ['Undervalued', '', -15]]},
  {name: 'Gold', rows: goldRows()},
  {name: 'Earnings', rows: [['Index', 'Horizon', 'Period', 'Revenue %', 'Operating Profit %', 'PAT %'],
    ['Nifty 500', 'Quarterly', 'Jun 2026 – Sep 2026', 5.2, 5.24, 5.7], ['Nifty 100', 'Quarterly', '', 5.8, 5.88, 5.4], ['Nifty Midcap 150', 'Quarterly', '', 5.3, 3.94, 4.6],
    ['Nifty Smallcap 250', 'Quarterly', '', 5.1, 5.49, 6.0], ['Nifty 500', '1Y', 'Sep 2025 – Sep 2026', 15.9, 13.5, 15.1], ['Nifty 100', '1Y', '', 16.8, 16.2, 13.1],
    ['Nifty Midcap 150', '1Y', '', 15.8, 11.1, 4.1], ['Nifty Smallcap 250', '1Y', '', 15.8, 13.4, 19.6], ['Nifty 500', '3Y CAGR', 'Sep 2023 – Sep 2026', 10.8, 12.2, 13.0],
    ['Nifty 100', '3Y CAGR', '', 13.9, 14.9, 14.5], ['Nifty Midcap 150', '3Y CAGR', '', 11.3, 12.2, 14.1], ['Nifty Smallcap 250', '3Y CAGR', '', 9.9, 11.4, 12.3]]},
  {name: 'Regimes', rows: [['From', 'To', 'Label', 'S&P 500 %', 'Nifty 500 %'], [D('2001-09-01'), D('2010-12-31'), 'High yield', '', ''],
    [D('2010-12-31'), D('2023-12-31'), 'Low yield', '', ''], [D('2023-12-31'), D('2026-11-30'), 'High yield', 9.9, 8.8]]},
]);

suite(async t => {
  await new Promise(r => yahoo.listen(YAHOO_PORT, '127.0.0.1', r));
  await t.home();
  let engine = null;
  const getJson = (p) => new Promise((res) => { http.get({host: '127.0.0.1', port: ENGINE_PORT, path: p}, r => { r.resume(); r.on('end', () => res({status: r.statusCode})); }).on('error', () => res({status: 0})); });
  const ask = async (q) => { await t.eval(async (q) => { const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
    return t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', engine: x.engine || null, focus: (x.macro || {}).focus || [],
      kinds: (x.charts || []).map(c => c.kind), ids: (x.charts || []).map(c => c.id), actions: (x.actions || []).map(a => a.label), flow: (x.flow || []).length}; }); };
  try {
    await t.step('1. engine up', async () => {
      try { fs.mkdirSync(path.dirname(DBFILE), {recursive: true}); fs.unlinkSync(DBFILE); } catch(e){}
      engine = spawn('python3', ['-m', 'ria_engine.server'], {cwd: ROOT, env: Object.assign({}, process.env, {RIA_ENGINE_PORT: String(ENGINE_PORT), RIA_ENGINE_DB: DBFILE, RIA_ENGINE_TOKEN: ''}), stdio: ['ignore', 'ignore', 'pipe']});
      let err = ''; engine.stderr.on('data', d => { err += d; });
      let up = false;
      for(let i = 0; i < 50 && !up; i++){ up = (await getJson('/health')).status === 200; if(!up) await t.wait(200); }
      if(!up) throw new Error('engine did not start: ' + err.slice(-300));
      const ok = await t.eval(async () => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns(); riaEng.up = null; return riaEngStatus(true); });
      if(!ok) throw new Error('the page does not see the engine');
      return 'engine on ' + ENGINE_PORT + '; fake Yahoo on ' + YAHOO_PORT;
    });

    await t.step('2. nothing uploaded: every sheet figure reads "Not in uploaded macro sheet", nothing invented', async () => {
      const g = await t.eval(async () => (await fetch('/api/ria/macro', {headers: apiHeaders()})).json());
      if(g.meta) throw new Error('a sheet is already there: ' + JSON.stringify(g.meta));
      const a = await ask('market valuation');
      const miss = (a.content.match(/Not in uploaded macro sheet/g) || []).length;
      if(a.engine !== 'macro' || miss < 6 || /−6%|Attractive|66\.0%/.test(a.content) || a.ids.join() !== 'yields,strategy')
        throw new Error(JSON.stringify({miss, ids: a.ids, c: a.content.slice(0, 1500)}));
      if(!/US 10Y Treasury yield: \*\*4\.30%\*\*/.test(a.content) || !/Live: Yahoo Finance, NSE, RBI/.test(a.content)) throw new Error(a.content.slice(0, 2500));
      // auto-fill: what BOSS can read fills the empty "Now", labelled; credit, deposits and the G-Sec stay as the upload left them (empty)
      const auto = [/\| Nifty 50 Close \| Not in uploaded macro sheet \| \*\*25,349\.70 \(live\)\*\* \|/, /\| Nifty 50 P\/E \(×\) \| Not in uploaded macro sheet \| \*\*22\.40 \(live\)\*\* \|/,
        /\| Nifty 50 P\/B \(×\) \| Not in uploaded macro sheet \| \*\*3\.40 \(live\)\*\* \|/, /\| Nifty 50 implied ROE \(%\) \| Not in uploaded macro sheet \| \*\*15\.2%\*\* \|/,
        /\| RBI policy repo rate \| Not in uploaded macro sheet \| \*\*5\.25% \(live\)\*\* \|/, /\| US 10Y Treasury yield \| Not in uploaded macro sheet \| \*\*4\.30% \(live\)\*\* \|/,
        /\| Brent crude futures \(USD\/bbl\) \| Not in uploaded macro sheet \| \*\*89\.37 \(live\)\*\* \|/, /\| India 10Y G-Sec yield \| Not in uploaded macro sheet \| \*\*Not in uploaded macro sheet\*\* \|/,
        /\| Bank credit growth \(YoY\) \| Not in uploaded macro sheet \| \*\*Not in uploaded macro sheet\*\* \|/, /Nifty 50 P\/E \(×\), Nifty 50 P\/B \(×\): NSE/, /RBI policy repo rate: RBI/];
      const am = auto.filter(r => !r.test(a.content));
      if(am.length) throw new Error('auto-fill missing ' + am.join(' ') + '\n' + a.content.slice(0, 2500));
      return miss + ' × "Not in uploaded macro sheet"; Nifty, P/E, P/B, Brent, repo and US 10Y auto-filled and labelled; only the live US 10Y chart and the illustrative spectrum drawn';
    });

    await t.step('3. Setup tab: the template, then a synthetic workbook through the tab’s own reader', async () => {
      const tpl = await t.eval(() => { const real = downloadXlsx; let got = null; downloadXlsx = (sheets, name) => { got = {name, sheets: sheets.map(s => ({name: s.name, rows: s.rows}))}; return 1; };
        try { riaMxTemplate(); } finally { downloadXlsx = real; } return got; });
      const names = tpl.sheets.map(s => s.name).join();
      const bands = JSON.stringify(tpl.sheets.find(s => s.name === 'MVM_Bands').rows);
      if(names !== 'About,ThenNow,MVM,MVM_Probability,MVM_Bands,Gold,Earnings,Regimes' || bands !== '[["State","From %","To %"],["Expensive",15,""],["Fair Value Plus",5,15],["Fair Value",-5,5],["Attractive",-15,-5],["Undervalued","",-15]]')
        throw new Error(names + ' ' + bands);
      if(tpl.sheets.find(s => s.name === 'ThenNow').rows.slice(1).some(r => r[2] !== '' || r[4] !== '')) throw new Error('the template carries numbers');
      const r = await t.eval(async (bytes) => { const j = await riaMxUpload(new File([new Uint8Array(bytes)], 'ZZ macro workbook.xlsx', {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
        navigate('settings', 'macro'); await new Promise(r => setTimeout(r, 200)); const el = document.getElementById('mxSheets');
        return {meta: j && j.meta, msg: riaMx.msg, table: el ? el.innerText : '', then: (document.getElementById('mxThenNow') || {}).innerText || ''}; }, Array.from(BOOK));
      const c = (r.meta || {}).counts || {};
      if(!r.meta || r.meta.source !== 'ZZ Research' || r.meta.asOf !== '2026-11-23' || c.thenNow !== 9 || c.mvm < 250 || c.mvmProb !== 8 || c.mvmBands !== 5 || c.gold !== 203 || c.earnings !== 12 || c.regimes !== 3
        || /Not in uploaded macro sheet/.test(r.table) || !/Nifty 50 P\/E/.test(r.then) || !/^✅ Loaded/.test(r.msg)) throw new Error(JSON.stringify(r).slice(0, 1500));
      if(!tpl.sheets.find(s => s.name === 'ThenNow').rows.some(r => r[0] === 'US 10Y Treasury yield %')) throw new Error('the template has no US 10Y row');
      // the tab's auto-fill table: before a check it says so; after, the uploaded "Now" wins and only the US 10Y comes from RIA AI
      const au = await t.eval(async () => { const before = (document.getElementById('mxAuto') || {}).innerText || '';
        await riaMxAutoCheck(); await new Promise(r => setTimeout(r, 200));
        return {before, after: Array.from(document.querySelectorAll('#mxAuto tbody tr')).map(tr => Array.from(tr.cells).map(c => c.innerText.trim()))}; });
      const row = k => (au.after.find(r => r[0].startsWith(k)) || []).join(' | ');
      if(!/Not checked yet/.test(au.before) || au.after.length !== 6 || !/^Nifty 50 P\/E \| 20\.65.*\| 22\.40 NSE · 03 Dec 2026 \| Uploaded$/.test(row('Nifty 50 P/E'))
        || !/^RBI policy repo rate % \| 5\.5%.*\| 5\.25% RBI · .* \| Uploaded$/.test(row('RBI')) || !/^US 10Y Treasury yield % \| empty \| 4\.30% Yahoo Finance · monthly close · .* \| RIA AI \(Yahoo Finance\)$/.test(row('US 10Y')))
        throw new Error(JSON.stringify(au));
      return 'template: 8 sheets, bands pre-filled, no numbers, US 10Y row; upload: ' + JSON.stringify(c) + '; auto-fill table: uploaded wins, US 10Y from RIA AI';
    });

    await t.step('3b. "Download pre-filled (live data)": the upload carried, empty "Now" filled live with its source, and it reads back', async () => {
      const r = await t.eval(async () => {
        const real = downloadXlsx; let got = null; downloadXlsx = (sheets, name) => { got = {name, sheets: sheets.map(s => ({name: s.name, rows: s.rows}))}; return 1; };
        const keep = {sheet: riaMx.sheet, meta: riaMx.meta, at: riaMx.at};
        let blank = null;
        try {
          await riaMxTemplateLive(); const withUp = got, msg = riaMx.msg;
          riaMx.sheet = null; riaMx.meta = null; riaMx.at = Date.now(); got = null;
          await riaMxTemplateLive(); blank = got;
          Object.assign(riaMx, keep);
          // round trip: the pre-filled file through the tab's own reader (not uploaded: later steps expect the original workbook)
          const back = riaMxParse(await workbookSheets(new File([xlsxWrite(withUp.sheets)], 'zz.xlsx')));
          const btn = (navigate('settings', 'macro'), document.getElementById('mxPrefillBtn'));
          return {withUp, blank, msg, back: back.sheet, found: back.found, btn: btn ? btn.textContent : ''};
        } finally { downloadXlsx = real; Object.assign(riaMx, keep); }
      });
      const tn = s => r[s].sheets.find(x => x.name === 'ThenNow').rows, row = (s, rx) => tn(s).find(x => rx.test(x[0])) || [];
      const up = r.withUp, cnt = n => up.sheets.find(x => x.name === n).rows.length - 1;
      if(!/^Market_Valuation_Macro_Prefilled_\d{2}-\d{2}-\d{4}\.xlsx$/.test(up.name) || up.sheets.map(x => x.name).join() !== 'About,ThenNow,MVM,MVM_Probability,MVM_Bands,Gold,Earnings,Regimes'
        || tn('withUp')[0].join() !== 'Metric,Then date,Then value,Now date,Now value,Better when,Tolerance %,Source') throw new Error(JSON.stringify(up).slice(0, 1500));
      // the uploaded "Now" wins; only the empty US 10Y is filled, from Yahoo, and says so
      const pe = row('withUp', /P\/E/), us = row('withUp', /US 10Y/), roe = tn('withUp').filter(x => /implied|roe/i.test(x[0]));
      if(pe[4] !== 20.65 || pe[7] !== 'Uploaded' || us[4] !== 4.3 || !/^Live · Yahoo Finance · monthly close · \d{2}-\d{2}-\d{4}$/.test(us[7]) || roe.length !== 1 || roe[0][6] !== 6
        || cnt('MVM') < 250 || cnt('Gold') !== 203 || cnt('MVM_Bands') !== 5 || cnt('Earnings') !== 12 || cnt('Regimes') !== 3 || cnt('MVM_Probability') !== 8
        || !/ZZ Research/.test(JSON.stringify(up.sheets[0].rows)) || !/1 live “Now” figure filled \(US 10Y Treasury yield %\)/.test(r.msg)) throw new Error(JSON.stringify({pe, us, roe, msg: r.msg, tn: tn('withUp')}));
      // reads back through the tab's reader: same counts, the US 10Y now a figure, and the Source column ignored
      const b = r.back;
      if(r.found.length !== 8 || b.thenNow.length !== 10 || (b.thenNow.find(x => /US 10Y/.test(x.metric)) || {}).now !== 4.3 || b.mvm.length !== cnt('MVM') || b.gold.length !== 203
        || b.earnings.length !== 12 || b.regimes.length !== 3 || b.source !== 'ZZ Research' || b.asOf !== '2026-11-23') throw new Error(JSON.stringify(b).slice(0, 1500));
      // nothing uploaded: all six readable figures filled live; credit, deposits and the G-Sec left to fill in, nothing invented
      const bl = k => row('blank', k);
      if(bl(/Nifty 50 Close/)[4] !== 25349.7 || bl(/P\/E/)[4] !== 22.4 || bl(/P\/B/)[4] !== 3.4 || bl(/repo/)[4] !== 5.25 || bl(/Brent/)[4] !== 89.37 || bl(/US 10Y/)[4] !== 4.3
        || !/^Live · NSE/.test(bl(/P\/E/)[7]) || !/^Live · RBI/.test(bl(/repo/)[7]) || ['credit', 'deposit', 'G-Sec'].some(k => { const x = bl(new RegExp(k)); return x[2] !== '' || x[4] !== '' || x[7] !== 'Fill in'; })
        || r.blank.sheets.find(x => x.name === 'MVM').rows.length !== 1 || !/⬇ Download pre-filled \(live data\)/.test(r.btn)) throw new Error(JSON.stringify(tn('blank')) + ' ' + r.btn);
      return 'uploaded: P/E 20.65 kept, US 10Y 4.30 live (Yahoo), MVM ' + cnt('MVM') + ' / Gold 203 / bands 5 / earnings 12 / regimes 3 carried, reads back with the Source column ignored; blank: 6 live, credit / deposits / G-Sec "Fill in"';
    });

    await t.step('4. "market valuation": seven sections, Then & Now arrows, MVM → policy matrix, six charts in the DOM', async () => {
      await t.eval(() => aiClearTurns());
      const a = await ask('market valuation');
      const order = ['1 · Then & Now', '2 · Market Valuation Monitor', '3 · Probability of Up vs Down', '4 · Gold Relative Valuation', '5 · Corporate Earnings Growth', '6 · US 10Y Treasury Yield', '7 · Strategy Spectrum'].map(s => a.content.indexOf(s));
      const want = [/^\*\*📊 Market Valuation, Macro & Asset-Allocation Insights\*\*/, /Market backdrop: MVM −6% \(18-Nov-2026\) — Attractive/,
        /\| Nifty 50 P\/E \(×\) \| 24\.12 \| \*\*20\.65\*\* \| ▲ \|/, /\| Nifty 50 implied ROE \(%\) \| 15\.9% \| \*\*15\.1%\*\* \| ═ \|/, /\| India 10Y G-Sec yield \| 6\.76% \| \*\*7\.20%\*\* \| ▼ \|/,
        /\| Brent crude futures \(USD\/bbl\) \| 75\.17 \| \*\*89\.37\*\* \| ▼ \|/, /\| RBI policy repo rate \| 6\.50% \| \*\*5\.50%\*\* \| ▲ \|/,
        /MVM is \*\*−6%\*\* as on 18-Nov-2026/, /Valuation state \(firm bands\): \*\*Attractive\*\*/, /\[policy-valuation-matrix\] Attractive \(/,
        /\*\*66\.0% probability of an up move\*\*/, /Gold vs equity is at \*\*\+29%\*\*.*Trim \/ Reduce Gold/, /Higher bond yield, lower return: in these windows the S&P 500 compounded/,
        /Illustrative — not measured data/, /Sources — Macro sheet: ZZ Research, as of 23-Nov-2026/, /Index performance does not signify scheme performance/,
        /\| US 10Y Treasury yield \| Not in uploaded macro sheet \| \*\*4\.30% \(live\)\*\* \|/, /RBI policy repo rate — live 5\.25% on \d\d-\w{3}-\d{4} \(RBI\)/,
        /Nifty 50 P\/E \(×\) — live 22\.40 on 03-Dec-2026 \(NSE\)/];
      const miss = want.filter(r => !r.test(a.content));
      if(a.engine !== 'macro' || miss.length || order.some((p, i) => p < 0 || (i && p < order[i - 1]))) throw new Error('missing ' + miss.join(' ') + ' order ' + order + '\n' + a.content.slice(0, 3000));
      if(a.ids.join() !== 'mvm,prob,gold,earnings,yields,strategy') throw new Error(a.ids.join());
      const dom = await t.eval(() => { const last = Array.from(document.querySelectorAll('#aiTurns .ai-turn.ai-bot')).pop(); const q = s => last.querySelectorAll(s).length;
        const txt = s => Array.from(last.querySelectorAll(s)).map(e => e.textContent).join(' | ');
        return {charts: Array.from(last.querySelectorAll('.ria-chart')).map(e => e.dataset.id), band: q('svg.rm-band'), badge: txt('.rm-badge'), notes: q('.rm-note'), cur: txt('.rm-current'),
          refs: q('.rm-ref'), heat: q('table.rm-heat tbody tr'), pat: q('table.rm-heat td.rm-pat'), regimes: q('.rm-regime'), regimeTxt: txt('svg.rm-regimes'), strat: q('.rm-strat'), spec: txt('svg.rm-spectrum'),
          up: q('td.rm-arw.up'), down: q('td.rm-arw.down'), flat: q('td.rm-arw.flat'), pdf: Array.from(last.querySelectorAll('button')).some(b => /Macro Outlook \(PDF\)/.test(b.textContent)),
          sections: q('.ria-flow-md')}; });
      if(dom.charts.join() !== 'mvm,prob,gold,earnings,yields,strategy' || dom.band !== 2 || !/18-Nov-2026 · −6%/.test(dom.badge) || dom.notes < 4 || !/Today: 66\.0% \(−6% discount\)/.test(dom.cur)
        || dom.refs !== 3 || dom.heat !== 4 || dom.pat !== 12 || dom.regimes !== 3 || !/US S&P 500: 9\.38%[\s\S]*India Nifty 500: \d+\.\d\d%[\s\S]*S&P 9\.38%\s*N500 \d+\.\d\d%/.test(dom.regimeTxt) || !/Higher Bond Yield, Lower Return/.test(dom.regimeTxt)
        || dom.strat !== 3 || !/Illustrative — not measured data/.test(dom.spec) || dom.up < 3 || dom.down < 2 || dom.flat !== 1 || !dom.pdf || dom.sections < 8) throw new Error(JSON.stringify(dom));
      if(process.env.MACRO_SHOTS){ const els = await t.page.$$('#aiTurns .ai-turn.ai-bot:last-child .ria-chart, #aiTurns .ai-turn.ai-bot:last-child .ria-flow-md');
        for(let i = 0; i < els.length; i++) await els[i].screenshot({path: path.join(process.env.MACRO_SHOTS, 'chat-' + String(i).padStart(2, '0') + '.png')}); }
      return 'sections in order; arrows ▲' + dom.up + ' ▼' + dom.down + ' ═' + dom.flat + '; charts ' + dom.charts.join(', ') + '; Today: 66.0%';
    });

    await t.step('5. focused questions route to their own section; "market valuation matrix" stays with the SOP', async () => {
      const cases = [['MVM kya hai', 'mvm,prob', 'band,scurve'], ['then and now macro', 'thennow', ''], ['gold vs equity valuation', 'gold', 'band'], ['up market probability', 'prob', 'scurve'],
        ['index earnings growth', 'earnings', 'heat'], ['US 10Y yield vs market returns', 'yields', 'regime'], ['alpha strategy comparison', 'strategy', 'spectrum']];
      const bad = [];
      for(const [q, focus, kinds] of cases){
        const a = await ask(q);
        if(a.engine !== 'macro' || a.focus.join() !== focus || a.kinds.join() !== kinds || !a.actions.includes('📊 Full Market Valuation & Macro Outlook') || !a.actions.some(l => /Macro Outlook \(PDF\)/.test(l)))
          bad.push(q + ' → ' + JSON.stringify(a).slice(0, 300));
      }
      const s = await ask('alpha strategy comparison');
      if(!s.actions.includes('🧮 Consistent contra funds')) bad.push('strategy pills ' + s.actions);
      const m = await ask('market valuation matrix');
      if(m.engine === 'macro') bad.push('market valuation matrix went to macro');
      if(bad.length) throw new Error(bad.join('\n'));
      return cases.length + ' focused questions; the matrix question answered by ' + (m.engine || 'the SOP / chat route');
    });

    await t.step('6. the PDF: cover, seven sections, drawn charts, Favourable / Unfavourable / Steady, disclaimers, approval', async () => {
      const r = await t.eval(() => {
        const ti = ai.turns.map((x, i) => x.macro ? i : -1).filter(i => i >= 0).pop();
        const real = downloadPdf; let got = null;
        downloadPdf = (blocks, file, opts) => { got = {file, blocks, raw: pdfRender(blocks, opts)}; };
        try { riaMacroPdf(ti); } finally { downloadPdf = real; }
        const text = (got.raw.match(/\((?:\\.|[^\\)])*\) Tj/g) || []).map(s => s.slice(1, -4).replace(/\\([0-7]{3})/g, (m, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\(.)/g, '$1')).join(' ');
        window.__macroPdf = got.raw;
        return {file: got.file, types: got.blocks.map(b => b.t), kinds: got.blocks.filter(b => b.t === 'macro').map(b => b.ch.kind), pages: (got.raw.match(/\/Type \/Page\b/g) || []).length, text};
      });
      const want = [/Market Valuation & Macro Outlook/, /1 · Then & Now/, /2 · Market Valuation Monitor/, /3 · Probability of Up vs Down Market/, /4 · Gold Relative Valuation/,
        /5 · Corporate Earnings Growth/, /6 · US 10Y Treasury Yield/, /7 · Strategy Spectrum/, /Favourable/, /Unfavourable/, /Steady/, /Today: 66\.0%/, /Higher Bond Yield, Lower Return/,
        /Illustrative - not measured data/, /Policy valuation matrix: Attractive/, /Index performance does not signify scheme performance/, /Advisor approval/, /Trim \/ Reduce/];
      const miss = want.filter(x => !x.test(r.text));
      if(!/^Market_Valuation_Macro_Outlook_\d{4}-\d{2}-\d{2}\.pdf$/.test(r.file) || r.kinds.join() !== 'band,scurve,band,heat,regime,spectrum' || r.pages < 5 || miss.length || /[▲▼═]/.test(r.text))
        throw new Error('missing ' + miss.join(' ') + ' ' + JSON.stringify({file: r.file, kinds: r.kinds, pages: r.pages}) + '\n' + r.text.slice(0, 1500));
      if(process.env.MACRO_SHOTS){ const raw = await t.eval(() => Array.from(window.__macroPdf, c => c.charCodeAt(0) & 0xFF)); fs.writeFileSync(path.join(process.env.MACRO_SHOTS, 'outlook.pdf'), Buffer.from(raw)); }
      if(BAD.test(r.text)) throw new Error('order word in the PDF: ' + r.text.match(new RegExp('.{60}' + BAD.source + '.{60}'))[0]);
      return r.file + ': ' + r.pages + ' pages, charts ' + r.kinds.join(', ');
    });

    await t.step('7. the allocation backdrop line, from the uploaded sheet with no live fetch', async () => {
      hits.length = 0;
      const bd = await t.eval(() => riaMacroBackdrop());
      if(bd !== 'Market backdrop: MVM −6% (18-Nov-2026) — Attractive; gold +29% vs its long-term average (Trim / Reduce Gold zone).' || hits.length) throw new Error(JSON.stringify({bd, hits}));
      return bd;
    });

    await t.step('8. no order words in any macro answer', async () => {
      const res = await t.eval(() => JSON.stringify(ai.turns.filter(x => x.engine === 'macro').map(x => x.content + JSON.stringify(x.macro))));
      if(BAD.test(res)) throw new Error(res.match(new RegExp('.{60}' + BAD.source + '.{60}'))[0]);
      return 'none in ' + JSON.parse(res).length + ' answers';
    });
  } finally {
    if(engine){ engine.kill('SIGTERM'); for(let i = 0; i < 25; i++){ if((await getJson('/health')).status === 0) break; await t.wait(200); } }
    yahoo.close();
  }
});
