/* RIA AI RESEARCH — STOCKS AND FUNDS, FROM THE ENGINE (01-12-2026).

   The engine (ria_engine/research/) answers a stock deep-dive, a comparison
   and a screener from the firm's Trendlyne export, the quartile sheet and
   live quotes (a fake feed here), every figure with its "As of … · Source:
   …" line; BOSS relays it (/api/ria/engine/research) and shows it in the
   usual chat bubble with follow-up pills. Nothing new is drawn.

   Steps:
     0. engine down: "TCS kaisa hai?" is answered the usual way.
     1. engine up; the Trendlyne sheet uploaded through Setup.
     2. "TCS kaisa hai?": a Hinglish deep-dive — live price with its source
        and time, fundamentals and valuation vs peers from the sheet, the
        D / Q / V / T scores, bull triggers and risks, the signal; only the
        quote for TCS read (by its NSE code, no search); its "Compare with
        top peer" pill gives the comparison.
     3. "HDFC Bank vs ICICI Bank": the head-to-head table.
     4. screeners: "Low debt high ROE IT stocks" (no price read),
        "4/5 years top quartile flexi cap funds".
     5. an uploaded statement in focus: "analyze TCS" says what it means for
        it (weight, overlap, Reduce); "client ke portfolio me kaunse stocks
        weak ya overvalued hain" checks its own holdings.
     6. guards: a name nobody knows falls through; a client's name is never
        searched on the feed; "HDFC Bank ka share live dikhao" stays with the
        live-price answer; no order words and no PAN anywhere.

   Synthetic data only (ZZ …). */
const path = require('path');
const fs = require('fs');
const http = require('http');
const {spawn} = require('child_process');
const {suite} = require('../lib/harness');
const BASE = Number(process.env.BOSS_PORT || 3000);
const FEED_PORT = BASE + 317, ENGINE_PORT = BASE + 400;
const ROOT = path.join(__dirname, '..', '..');
const DBFILE = path.join(ROOT, 'tests', '.work', 'ria-research-' + BASE + '.sqlite');
const BAD = /\b(Buy|BUY|buy|Sell|SELL|sell)\b/;
const PAN = 'ZZZPQ4321Q';

function chart(symbol, name, from, prev, last){
  const n = 250, now = Date.now(), t = [], c = [];
  for(let i = n - 1; i >= 0; i--) t.push(Math.floor((now - 60000 - i * 86400000) / 1000));
  for(let i = 0; i < n - 2; i++) c.push(from + (prev - from) * i / (n - 3) + (i % 2 ? 3 : -3));
  c.push(prev, last);
  return {chart: {result: [{meta: {symbol, longName: name, currency: 'INR', fullExchangeName: 'NSE', regularMarketPrice: last, chartPreviousClose: prev, regularMarketTime: Math.floor(now / 1000),
    regularMarketDayHigh: last + 5, regularMarketDayLow: last - 9, fiftyTwoWeekHigh: Math.max(from, last) + 20, fiftyTwoWeekLow: Math.min(from, last) - 20},
    timestamp: t, indicators: {quote: [{close: c, high: c.map(x => x + 4), low: c.map(x => x - 4), open: c.map(x => x - 1.5), volume: c.map((_, i) => 100000 + i * 37)}]}}], error: null}};
}
const CHARTS = {'RELIANCE.NS': chart('RELIANCE.NS', 'Reliance Industries Limited', 1200, 1400, 1412), 'DMART.NS': chart('DMART.NS', 'Avenue Supermarts Limited', 4000, 3800, 3810), 'TCS.NS': chart('TCS.NS', 'Tata Consultancy Services Limited', 3000, 3400, 3422), 'INFY.NS': chart('INFY.NS', 'Infosys Limited', 1900, 1500, 1490),
  'HDFCBANK.NS': chart('HDFCBANK.NS', 'HDFC Bank Limited', 1500, 1700, 1707), 'ICICIBANK.NS': chart('ICICIBANK.NS', 'ICICI Bank Limited', 1000, 1290, 1300),
  'HCLTECH.NS': chart('HCLTECH.NS', 'HCL Technologies Limited', 1300, 1600, 1610)};
/* 15-minute candles for five sessions (09:15 IST onwards), for the intraday trade setup; only Reliance has them here,
   so the other stocks show the "computed from daily OHLCV" fallback */
function intraday(symbol, last){
  const t = [], o = [], h = [], l = [], c = [], v = [], day0 = new Date(); day0.setUTCHours(3, 45, 0, 0);
  for(let d = 4; d >= 0; d--) for(let i = 0; i < 25; i++){
    const x = last - 10 + d * -1.5 + i * 0.4 + (i % 2 ? 0.6 : -0.6);
    t.push(Math.floor((day0.getTime() - d * 86400000 + i * 900000) / 1000)); o.push(x - 0.3); c.push(x); h.push(x + 1.2); l.push(x - 1.2); v.push(20000 + i * 150);
  }
  return {chart: {result: [{meta: {symbol, currency: 'INR', regularMarketPrice: last}, timestamp: t, indicators: {quote: [{open: o, high: h, low: l, close: c, volume: v}]}}], error: null}};
}
const INTRADAY = {'RELIANCE.NS': intraday('RELIANCE.NS', 1412)};
const hits = [];
const feed = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  hits.push(decodeURIComponent(u.pathname + u.search));
  res.setHeader('Content-Type', 'application/json');
  /* the search answers "DMA" with DMART, as the real feed does — so a stray indicator word would show up */
  if(u.pathname === '/v1/finance/search') return res.end(JSON.stringify({quotes: /\bdma/i.test(u.searchParams.get('q') || '') ? [{symbol: 'DMART.NS', shortname: 'Avenue Supermarts Limited', exchange: 'NSI', quoteType: 'EQUITY'}] : [], news: []}));
  const m = u.pathname.match(/^\/v8\/finance\/chart\/(.+)$/);
  const ch = m && CHARTS[decodeURIComponent(m[1])];
  if(!ch){ res.statusCode = 404; return res.end('{"chart":{"result":null}}'); }
  if(u.searchParams.get('interval') === '15m') return res.end(JSON.stringify(INTRADAY[decodeURIComponent(m[1])] || {chart: {result: [{meta: {symbol: m[1]}, timestamp: [], indicators: {quote: [{}]}}], error: null}}));
  res.end(JSON.stringify(ch));
});
const TL = ['Stock Name,NSE Code,ISIN,Sector Name,Industry Name,Durability Score,Valuation Score,Momentum Score,ROE Annual %,ROA Annual %,PE TTM Price to Earnings,Price to Book Value,Piotroski Score,Total Debt to Total Equity Annual,Market Capitalization,Promoter Holding Latest %,FII Holding Change QoQ %,Net Profit Qtr Growth YoY %,Status',
  'Reliance Industries Ltd,RELIANCE,INE002A01018,Energy,Oil & Gas Refining,80,45,60,9,4.5,27,2.2,6,0.4,1900000,50.3,0.1,4.0,',
  'Tata Consultancy Services Ltd,TCS,INE467B01029,Software & Services,IT Services,90,35,50,48,30,30,15,7,0,1300000,71.8,-0.6,8.2,',
  'Infosys Ltd,INFY,INE009A01021,Software & Services,IT Services,85,50,60,31,20,24,7.5,8,0.1,600000,14.6,0.4,5.1,',
  'HCL Technologies Ltd,HCLTECH,INE860A01027,Software & Services,IT Services,80,55,70,24,17,22,5.5,7,0.1,420000,60.8,0.2,9.0,',
  'HDFC Bank Ltd,HDFCBANK,INE040A01034,Banking & Finance,Private Bank,85,55,65,16,1.9,19,2.8,7,0,1300000,0,0.3,12.0,',
  'ICICI Bank Ltd,ICICIBANK,INE090A01021,Banking & Finance,Private Bank,88,50,75,18,2.3,18,3.1,8,0,900000,0,0.5,15.0,',
  'ZZ Distressed Infra Ltd,ZZDIST,INE998D01015,Construction,Infrastructure,10,20,15,-40,-12,,,1,5,40,,,,Under CIRP (NCLT)'].join('\n');

suite(async t => {
  await new Promise(r => feed.listen(FEED_PORT, '127.0.0.1', r));
  await t.home();
  let engine = null;
  const getJson = (p) => new Promise((res) => { http.get({host: '127.0.0.1', port: ENGINE_PORT, path: p}, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res({status: r.statusCode})); }).on('error', () => res({status: 0})); });
  const ask = async (q) => { await t.eval(async (q) => { const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
    return t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', engine: x.engine || null, actions: (x.actions || []).map(a => a.label), research: x.research || null}; }); };
  const fresh = () => t.eval(() => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns(); });
  try {
    await t.step('0. engine down: "TCS kaisa hai?" is answered the usual way', async () => {
      await t.eval(async () => { riaEng.up = null; await riaEngStatus(true); });
      await fresh();
      const a = await ask('TCS kaisa hai?');
      if(a.engine === 'research') throw new Error('research answered while the engine is down');
      return 'answered without the engine (' + (a.content.split('\n')[0] || '(no model connected)').slice(0, 80) + ')';
    });

    await t.step('1. engine up; the Trendlyne sheet uploaded through Setup', async () => {
      try { fs.mkdirSync(path.dirname(DBFILE), {recursive: true}); fs.unlinkSync(DBFILE); } catch(e){}
      engine = spawn('python3', ['-m', 'ria_engine.server'], {cwd: ROOT, env: Object.assign({}, process.env, {RIA_ENGINE_PORT: String(ENGINE_PORT), RIA_ENGINE_DB: DBFILE, RIA_ENGINE_TOKEN: ''}), stdio: ['ignore', 'ignore', 'pipe']});
      let err = ''; engine.stderr.on('data', d => { err += d; });
      let up = false;
      for(let i = 0; i < 50 && !up; i++){ up = (await getJson('/health')).status === 200; if(!up) await t.wait(200); }
      if(!up) throw new Error('engine did not start: ' + err.slice(-300));
      const r = await t.eval(async (csv) => { const j = await riaTlUpload(new File([csv], 'ZZ Trendlyne.csv', {type: 'text/csv'})); riaEng.up = null; const ok = await riaEngStatus(true); return {rows: j && j.meta && j.meta.rows, cols: j && j.meta && j.meta.columns, ok}; }, TL);
      if(!r.ok || r.rows !== 7 || !r.cols.includes('promoter') || !r.cols.includes('patGrowth') || !r.cols.includes('fiiChg')) throw new Error(JSON.stringify(r));
      return 'engine on ' + ENGINE_PORT + '; sheet: 7 stocks, columns ' + r.cols.join(', ');
    });

    await t.step('2. "TCS kaisa hai?": the deep-dive, its sources, only TCS read; its peer pill compares', async () => {
      await fresh(); hits.length = 0;
      const a = await ask('TCS kaisa hai?');
      const c = a.content;
      const want = [/^\*\*🔎 Tata Consultancy Services Ltd \(TCS\)\*\* — Software & Services · IT Services/, /\*\*Price aur trend\*\* — ₹3,422 \(\+0\.65% aaj\)/,
        /_As of \d{2}-[A-Z][a-z]{2}-\d{4} \d{2}:\d{2} IST · Source: Yahoo Finance_/, /_As of \d{4}-\d{2}-\d{2} · Source: Trendlyne export \(firm upload\)_/,
        /P\/E 30 vs peer median 23 \(30% premium\)/, /Promoter 71\.8%/, /Latest quarter: PAT \+8\.2% YoY/, /FII holding down 0\.60% QoQ\./,
        /\| TCS \| 9 \| 9\.2 \| 3\.5 \| 5 \| \*\*7\.16\*\* \|/, /\*\*Signal: (Watch|Accumulate|Avoid fresh exposure)\*\*/, /human advisor & client approval is mandatory/];
      const miss = want.filter(r => !r.test(c));
      if(a.engine !== 'research' || miss.length) throw new Error('missing ' + miss.join(' ') + '\n' + c.slice(0, 2500));
      if(hits.join() !== '/v8/finance/chart/TCS.NS?range=1y&interval=1d,/v8/finance/chart/TCS.NS?range=5d&interval=15m') throw new Error('feed reads: ' + JSON.stringify(hits));
      /* the feed has no 15-minute candles for TCS: the trade setup is worked out from daily candles and says so */
      if(!/\*\*📈 Technical aur Intraday Trade Setup\*\*/.test(c) || !/Sirf daily OHLCV se nikala gaya — feed se intraday candles nahi mile/.test(c) || /VWAP ₹/.test(c))
        throw new Error('daily-only setup: ' + c.slice(0, 3000));
      const k = a.actions.findIndex(l => /^⚖️ Compare with top peer \(INFY\)/.test(l));
      if(k < 0) throw new Error('pills: ' + a.actions);
      await t.eval(async (k) => { await riaFollow(ai.turns.length - 1, k); }, k);
      for(let i = 0; i < 40; i++){ if(await t.eval(() => !ai.busy)) break; await t.wait(250); }
      const b = await t.eval(() => ai.turns[ai.turns.length - 1].content);
      if(!/^\*\*⚖️ (Head-to-head|Aamne-saamne) — Tata Consultancy Services Ltd vs Infosys Ltd\*\*/.test(b) || !/\| Composite \| \*\*7\.16\*\* \| \*\*7\.6\*\* \|/.test(b)) throw new Error('compare: ' + b.slice(0, 1200));
      return 'deep-dive with Yahoo + Trendlyne sources, only TCS.NS read; pill → TCS vs INFY table';
    });

    await t.step('2b. the common spellings — "kaisa hain", "kesa hai", "kaise hain" — get the same deep-dive', async () => {
      const bad = [];
      for(const q of ['TCS kaisa hain', 'TCS kesa hai', 'TCS kaise hain?']){
        await fresh();
        const a = await ask(q);
        if(a.engine !== 'research' || !/^\*\*🔎 Tata Consultancy Services Ltd \(TCS\)\*\*/.test(a.content)) bad.push(q + ' → ' + (a.engine || 'no engine') + ': ' + a.content.slice(0, 200));
      }
      if(bad.length) throw new Error(bad.join('\n'));
      return '3 spellings → the TCS deep-dive';
    });

    await t.step('3. "HDFC Bank vs ICICI Bank": the head-to-head', async () => {
      hits.length = 0;
      const a = await ask('HDFC Bank vs ICICI Bank');
      if(a.engine !== 'research' || !/\| Metric \| HDFC Bank Ltd \| ICICI Bank Ltd \|/.test(a.content) || !/\| LTP \| ₹1707 \| ₹1300 \|/.test(a.content) || !/\*\*Better on\*\* — firm composite: ICICI Bank Ltd/.test(a.content)
        || hits.filter(h => /chart\/(HDFCBANK|ICICIBANK)\.NS/.test(h)).length !== 2) throw new Error(a.content.slice(0, 1500) + JSON.stringify(hits));
      return a.content.split('\n').find(l => /^\*\*Better on/.test(l));
    });

    await t.step('4. screeners: stocks from the sheet (no price read), funds from the quartile sheet', async () => {
      hits.length = 0;
      const a = await ask('Low debt high ROE IT stocks');
      if(a.engine !== 'research' || !/\*\*🧮 Screener — 3 stock\(s\)\*\* \(sector matching “it”; RoE ≥ 20%; D\/E ≤ 0\.5\)/.test(a.content) || hits.length || /HDFC Bank/.test(a.content)) throw new Error(a.content.slice(0, 1200) + JSON.stringify(hits));
      const b = await ask('4/5 years top quartile flexi cap funds');
      if(b.engine !== 'research' || !/Top quartile in 4\+ of the last 5 years · flexi cap/.test(b.content)) throw new Error(b.content.slice(0, 800));
      return 'stocks: 3 IT names ranked by composite; funds: ' + b.content.split('\n')[0];
    });

    await t.step('5. an uploaded statement in focus: client impact and its weak / overvalued holdings', async () => {
      await fresh();
      const csv = ['Investor Name,Scheme Name,ISIN,Units,Current Value,Invested Amount', 'ZZ Upload Investor,Tata Consultancy Services Ltd,INE467B01029,100,342200,250000',
        'ZZ Upload Investor,Infosys Ltd,INE009A01021,50,74500,80000', 'ZZ Upload Investor,ZZ Distressed Infra Ltd,INE998D01015,1000,4000,30000', 'ZZ Upload Investor,ZZ Unknown Co Ltd,,10,79300,70000'].join('\n');
      await t.page.setInputFiles('#riaUpFile', {name: 'ZZ holdings.csv', mimeType: 'text/csv', buffer: Buffer.from(csv)});
      await t.wait(150); await t.eval(async () => { await aiSend(); });
      for(let i = 0; i < 60; i++){ if(await t.eval(() => !ai.busy)) break; await t.wait(250); }
      const a = await ask('analyze TCS');
      if(a.engine !== 'research' || !/ZZ holdings\.csv holds Tata Consultancy Services Ltd worth ₹3,42,200 — 68\.4% of the portfolio, gain ₹92,200 \(\+36\.9%\)\./.test(a.content)
        || !/Overlap: 1 other holding\(s\) in IT Services/.test(a.content) || !/\*\*Reduce\*\* — 68\.4% of the portfolio — above the 25% single-position cap/.test(a.content)) throw new Error(a.content.slice(0, 2500));
      const b = await ask('client ke portfolio me kaunse stocks weak ya overvalued hain');
      if(b.engine !== 'research' || !/ZZ holdings\.csv: 2 holding\(s\) flagged/.test(b.content) || !/ZZ Distressed Infra Ltd/.test(b.content) || !/Not in the Trendlyne sheet \(unrated\): ZZ Unknown Co Ltd/.test(b.content))
        throw new Error(b.content.slice(0, 1500));
      return 'impact: 68.4% weight, IT overlap, Reduce; screener: 2 flagged, 1 unrated';
    });

    await t.step('6. guards: unknown names fall through, client names are never searched, price questions stay, no order words or PAN', async () => {
      await fresh(); hits.length = 0;
      const a = await ask('analyze nothing like this');
      if(a.engine === 'research') throw new Error('an unknown name was answered as research: ' + a.content.slice(0, 300));
      const cid = await t.eval(async (pan) => { const c = {id: uid('CMS'), cmsName: 'ZZ Research Client', pan, rmName: '', branch: 'Pune', createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); await save('clients'); return c.id; }, PAN);
      hits.length = 0;
      await ask('analyze ZZ Research Client');
      const direct = await t.eval(async () => { const r = await fetch('/api/ria/engine/research', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({q: 'analyze zz research client'})}); return r.json(); });
      if(hits.some(h => /research client/i.test(h))) throw new Error('a client name went to the feed: ' + JSON.stringify(hits));
      const live = await t.eval(async () => { const el = document.getElementById('aiInput'); el.disabled = false; el.value = 'HDFC Bank ka share live dikhao'; ai.draft = el.value; await aiSend(); return ai.turns[ai.turns.length - 1].engine || null; });
      if(live === 'research') throw new Error('a live-price question was taken by research');
      /* research answers and the feed never carry a PAN or an order word (the CRM's own client card, shown to a signed-in admin, is not research) */
      const res = await t.eval(() => JSON.stringify(ai.turns.filter(x => x.engine === 'research').map(x => x.content || '')));
      const bad = res + JSON.stringify(direct) + JSON.stringify(hits);
      if(BAD.test(bad) || bad.includes(PAN)) throw new Error('order word / PAN: ' + (bad.match(new RegExp('.{80}(' + BAD.source + '|' + PAN + ').{80}')) || [])[0]);
      await t.eval(async (id) => { DB.clients = DB.clients.filter(c => c.id !== id); await save('clients'); }, cid);
      return 'unknown name → usual answer; client name answered by the CRM card, not research, and not searched (server: ' + (direct.handled ? 'answered' : 'declined') + '); "live dikhao" stays with the price answer; no order words, no PAN';
    });
    let reliance = null;
    await t.step('7. "Reliance Industries ka price, RSI, 50/200 DMA, support resistance aur setup batao" with a client open and active: one Reliance deep-dive from research — no DMART, no SOP, no client card', async () => {
      await fresh(); hits.length = 0;
      const cid = await t.eval(async () => {
        const c = {id: uid('CMS'), cmsName: 'Prince Kumar Maurya', rmName: '', branch: 'Pune', createdAt: new Date().toISOString(), clientCode: 'ZZPKM1'}; initState('CMS', c); DB.clients.push(c); await save('clients');
        navigate('cms', c.id); aiTogglePanel(); riaSetActiveClient(c); return c.id; });
      const a = await ask('Reliance Industries ka price, RSI, 50/200 DMA, support resistance aur setup batao');
      const turn = await t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {clients: x.clients || null, sops: (x.sops || []).length, market: (x.market || []).length, opened: x.opened || null,
        pdf: !!((x.charts && x.charts.length) || x.intel || x.chart || x.exportReport), html: (() => { const d = document.createElement('div'); d.innerHTML = aiTurnHtml(x); return {tableRows: Math.max(0, ...[...d.querySelectorAll('table')].filter(tb => /S1/.test(tb.textContent) && /LTP/.test(tb.textContent)).map(tb => tb.rows.length)),
          pdfButton: !!d.querySelector('.ria-pdf, [onclick*="Pdf"], [onclick*="Report"]')}; })()}; });
      reliance = {a, turn};
      const c = a.content.replace(/\*\*7 · Risk (?:&|aur) compliance\*\*[^\n]*/, '');      // the setup's own compliance footer is not an SOP
      if(a.engine !== 'research' || !/^\*\*🔎 Reliance Industries Ltd( \(RELIANCE\))?\*\* — Energy/.test(c) || ((a.research || {}).entities || []).map(e => e.key).join() !== 'RELIANCE'
        || /DMART|Avenue Supermarts/.test(c) || /policy-valuation-matrix/i.test(c) || /Prince|ZZPKM1|KYC|nominee|compliance/i.test(c)
        || turn.clients || turn.sops || turn.market || turn.opened) throw new Error(JSON.stringify({engine: a.engine, turn, research: a.research, content: c.slice(0, 1200)}));
      if(hits.join() !== '/v8/finance/chart/RELIANCE.NS?range=1y&interval=1d,/v8/finance/chart/RELIANCE.NS?range=5d&interval=15m' || hits.some(h => /DMART|q=dma/i.test(h))) throw new Error('feed reads: ' + JSON.stringify(hits));
      /* the old wording still finds Reliance alone */
      hits.length = 0;
      const old = await ask('Reliance Industries ka price, RSI, 50/200 DMA aur valuation batao');
      if(old.engine !== 'research' || ((old.research || {}).entities || []).map(e => e.key).join() !== 'RELIANCE' || hits.some(h => /DMART|q=dma/i.test(h))) throw new Error('old prompt: ' + old.content.slice(0, 600));
      /* a question about the firm's valuation policy keeps the SOP / usual route */
      const pol = await ask('valuation matrix policy kya hai');
      if(pol.engine === 'research') throw new Error('a policy question was taken by research: ' + pol.content.slice(0, 300));
      await t.eval(async (id) => { DB.clients = DB.clients.filter(x => x.id !== id); await save('clients'); }, cid);
      return 'research deep-dive of Reliance only (feed read: RELIANCE.NS daily + 15-minute charts, never "DMA"); no DMART, no SOP, no client card or Prince; a valuation-policy question stays off research';
    });
    await t.step('8. the Reliance answer carries the Technical & Intraday Trade Setup, sections 1–7 in order, in advisor chat only', async () => {
      if(!reliance) throw new Error('step 7 did not answer');
      const c = reliance.a.content;
      const heads = ['**📈 Technical aur Intraday Trade Setup**', '**1 · Market Trend — ', '**2 · Trade Setup — ', '**3 · Support aur Resistance**', '**4 · Intraday Bullish (Long) Setup**',
        '**5 · Intraday Bearish (Short) Setup**', '**6 · Fundamentals, Trendlyne aur client exposure**', '**Business aur fundamentals**', '**Signal: ', '**7 · Risk aur compliance**'];
      const at = heads.map(h => c.indexOf(h));
      if(at.some(i => i < 0) || at.some((i, k) => k && i < at[k - 1])) throw new Error('sections: ' + JSON.stringify(heads.map((h, k) => [h, at[k]])) + '\n' + c.slice(0, 4000));
      const want = [/\*\*1 · Market Trend — (Bullish|Bearish|Sideways \(Mixed\))\*\* — /, /\*\*2 · Trade Setup — (Breakout|Breakdown|Reversal|Range)/, /DMA alignment: /,
        /RSI\(14\) \d+\.\d/, /MACD −?\d+\.\d\d vs signal −?\d+\.\d\d/, /ADX \d+ \(\+DI \d+ \/ −DI \d+\)/, /ATR\(14\) daily ₹[\d,]+\.\d\d \(\d+\.\d\d%\)/, /ATR\(14\) 15-min ₹/, /VWAP ₹1,4\d\d\.\d\d/,
        /\| R2 \| ₹[\d,]+\.\d\d \| \+\d+\.\d\d% \|/, /\| R1 \| ₹/, /\| \*\*LTP\*\* \| \*\*₹1,412\.00\*\* \|/, /\| S1 \| ₹[\d,]+\.\d\d \| −\d+\.\d\d% \|/, /\| S2 \| ₹/,
        /Classic pivots \(from the \d{2}-[A-Z][a-z]{2}-\d{4} session\): P ₹[\d,.]+ · S1 ₹[\d,.]+ · S2 ₹[\d,.]+ · R1 ₹[\d,.]+ · R2 ₹[\d,.]+\. Camarilla: H3 /,
        /\*\*Entry \/ trigger:\*\* /, /\*\*Stop-loss:\*\* ₹[\d,]+\.\d\d \([−+]\d+\.\d\d%\)/, /\*\*Targets:\*\* T1 ₹[\d,]+\.\d\d \([−+]\d+\.\d\d%\) — .* · T2 ₹/,
        /\*\*Risk : reward:\*\* 1:[\d.]+ to T1 · 1:[\d.]+ to T2/, /\*\*Confirmation \(tabhi jab\):\*\* .*15-minute candle/, /5 sessions ke 15-minute candles aur ek saal ke daily OHLCV se nikala gaya/,
        /_As of \d{2}-[A-Z][a-z]{2}-\d{4} \d{2}:\d{2} IST · Source: Yahoo Finance · 5 sessions/, /Sirf educational \/ advisor reference/, /human advisor & client approval is mandatory/];
      const miss = want.filter(r => !r.test(c));
      if(miss.length) throw new Error('missing ' + miss.join(' ') + '\n' + c.slice(0, 4000));
      /* every R:R under 1:1.5 is flagged */
      for(const m of c.matchAll(/Risk : reward:\*\* 1:([\d.]+) to T1[^\n]*\n(- [^\n]*)/g)) if(Number(m[1]) < 1.5 !== /⚠️ R:R/.test(m[2])) throw new Error('R:R flag: ' + m[0]);
      if(BAD.test(c)) throw new Error('order word: ' + c.match(BAD)[0]);
      if(reliance.turn.pdf || reliance.turn.html.pdfButton) throw new Error('a research answer offered a PDF: ' + JSON.stringify(reliance.turn));
      /* the S / R table is drawn as a table in the chat: a header, R2, R1, LTP, S1, S2 */
      if(reliance.turn.html.tableRows !== 6) throw new Error('S/R table not drawn: ' + JSON.stringify(reliance.turn.html));
      return 'Hinglish sections 1–7 in order; trend, setup, S1/S2/R1/R2 + pivots, both intraday sides with SL/T1/T2/R:R and confirmation; VWAP from 15-minute candles; no order words; no PDF';
    });
  } finally {
    if(engine){ engine.kill('SIGTERM'); for(let i = 0; i < 25; i++){ if((await getJson('/health')).status === 0) break; await t.wait(200); } }
    feed.close();
  }
});
