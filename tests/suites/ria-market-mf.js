/* RIA AI RESEARCH — MARKET PULSE AND MUTUAL FUND RESEARCH (01-12-2026).

   Phase 2: indices and sectors (Yahoo Finance) and the day's FII / DII cash
   flows (NSE). Phase 3: a fund's latest NAV (AMFI NAVAll.txt) and its NAV
   history (mfapi.in) for 1Y / 3Y / 5Y CAGR and the maximum drawdown,
   beside the firm's quartile record and basket. Every feed here is a local
   fake: run.sh points the server at them (CRM_MARKET_URL, CRM_NAV_URL,
   CRM_MFAPI_URL, CRM_NSE_FIIDII_URL) — no test reaches the internet.

   Steps:
     1. engine up.
     2. "market update" while NSE is down: the indices and sectors, FII / DII
        "not available"; again once NSE answers: the FII / DII table as gross
        purchases / gross sales / net, with its date and source; indices the
        feed does not have are named, not guessed.
     3. "aaj market kaisa hai": the same pulse in Hinglish; NSE read once
        (kept three hours).
     4. "Parag Parikh Flexi Cap fund kaisa hai": the fund deep-dive — AMFI
        NAV (from the file's new 8-column layout), 1Y / 3Y / 5Y CAGR and max
        drawdown from the NAV history, the best peer beside it, the quartile
        record, the verdict, the signal.
     5. "Parag Parikh Flexi Cap vs Quant Flexi Cap fund": the head-to-head with
        returns, from the cached histories (no second fetch).
     6. GET /api/ria/research/feeds (admin): every feed reachable.
     7. no order words in any research answer.

   Synthetic data only. */
const path = require('path');
const fs = require('fs');
const http = require('http');
const {spawn} = require('child_process');
const {suite} = require('../lib/harness');
const BASE = Number(process.env.BOSS_PORT || 3000);
const YAHOO_PORT = BASE + 317, DATA_PORT = BASE + 311, ENGINE_PORT = BASE + 400;
const ROOT = path.join(__dirname, '..', '..');
const DBFILE = path.join(ROOT, 'tests', '.work', 'ria-market-mf-' + BASE + '.sqlite');
const BAD = /\b(Buy|BUY|buy|Sell|SELL|sell)\b/;

function chart(symbol, name, from, prev, last){
  const n = 250, now = Date.now(), t = [], c = [];
  for(let i = n - 1; i >= 0; i--) t.push(Math.floor((now - 60000 - i * 86400000) / 1000));
  for(let i = 0; i < n - 2; i++) c.push(from + (prev - from) * i / (n - 3) + (i % 2 ? 3 : -3));
  c.push(prev, last);
  return {chart: {result: [{meta: {symbol, longName: name, currency: 'INR', regularMarketPrice: last, chartPreviousClose: prev, regularMarketTime: Math.floor(now / 1000),
    fiftyTwoWeekHigh: Math.max(from, last) + 20, fiftyTwoWeekLow: Math.min(from, last) - 20},
    timestamp: t, indicators: {quote: [{close: c, high: c.map(x => x + 4), low: c.map(x => x - 4), volume: c.map(() => 0)}]}}], error: null}};
}
const CHARTS = {'^NSEI': chart('^NSEI', 'NIFTY 50', 20000, 22700, 22811.35), '^BSESN': chart('^BSESN', 'S&P BSE SENSEX', 70000, 74400, 74550.1),
  '^NSEBANK': chart('^NSEBANK', 'NIFTY BANK', 45000, 48300, 48100.5), '^CNXIT': chart('^CNXIT', 'NIFTY IT', 30000, 34400, 35020), '^CNXMETAL': chart('^CNXMETAL', 'NIFTY METAL', 9000, 8100, 7990)};
/* AMFI's NAV file in its new 8-column layout */
const NAVALL = ['Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date', '', 'Open Ended Schemes(Equity Scheme - Flexi Cap Fund)', '',
  '122640;INF879O01027;-;Parag Parikh Flexi Cap Fund - Regular Plan - Growth;Regular;Growth;78.1234;28-Nov-2026',
  '122639;INF879O01019;-;Parag Parikh Flexi Cap Fund - Direct Plan - Growth;Direct;Growth;85.4321;28-Nov-2026',
  '120843;INF966L01580;-;quant Flexi Cap Fund - Growth Option - Regular Plan;Regular;Growth;99.5000;28-Nov-2026'].join('\n');
function history(rate, dip){
  const out = [], d0 = Date.UTC(2019, 0, 1), d1 = Date.UTC(2026, 10, 28), day = 86400000;
  for(let t = d0; t <= d1; t += day){
    const y = (x) => (x - d0) / (365.25 * day);
    let v = 50 * Math.pow(1 + rate, y(t));
    if(dip){ const p = Date.UTC(2024, 0, 1), tr = Date.UTC(2024, 6, 1);
      if(t > p && t <= tr) v = 50 * Math.pow(1 + rate, y(p)) * (1 - dip * (t - p) / (tr - p));
      else if(t > tr) v = 50 * Math.pow(1 + rate, y(p)) * (1 - dip) * Math.pow(1 + rate, (t - tr) / (365.25 * day)); }
    const dt = new Date(t); out.push({date: String(dt.getUTCDate()).padStart(2, '0') + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + dt.getUTCFullYear(), nav: v.toFixed(4)});
  }
  return out.reverse();
}
const MFAPI = {'122640': history(0.12), '120843': history(0.10, 0.30)};
let nseUp = false;
const hits = [];
const yahoo = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); hits.push('yahoo ' + decodeURIComponent(u.pathname));
  res.setHeader('Content-Type', 'application/json');
  const m = u.pathname.match(/^\/v8\/finance\/chart\/(.+)$/), ch = m && CHARTS[decodeURIComponent(m[1])];
  if(!ch){ res.statusCode = 404; return res.end('{"chart":{"result":null}}'); }
  res.end(JSON.stringify(ch));
});
const data = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); hits.push('data ' + u.pathname);
  if(u.pathname === '/NAVAll.txt'){ res.setHeader('Content-Type', 'text/plain'); return res.end(NAVALL); }
  if(u.pathname === '/api/fiidiiTradeReact'){
    if(!nseUp){ res.statusCode = 503; return res.end('{}'); }
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify([{buyValue: '21393.33', category: 'DII', date: '30-Nov-2026', netValue: '-2305.55', sellValue: '23698.88'},
      {buyValue: '15000.10', category: 'FII/FPI', date: '30-Nov-2026', netValue: '3000.10', sellValue: '12000.00'}]));
  }
  const m = u.pathname.match(/^\/mf\/(\d+)$/);
  if(m && MFAPI[m[1]]){ res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({meta: {scheme_code: m[1]}, data: MFAPI[m[1]], status: 'SUCCESS'})); }
  res.statusCode = 404; res.end('{}');
});

suite(async t => {
  await new Promise(r => yahoo.listen(YAHOO_PORT, '127.0.0.1', r));
  await new Promise(r => data.listen(DATA_PORT, '127.0.0.1', r));
  await t.home();
  let engine = null;
  const getJson = (p) => new Promise((res) => { http.get({host: '127.0.0.1', port: ENGINE_PORT, path: p}, r => { r.resume(); r.on('end', () => res({status: r.statusCode})); }).on('error', () => res({status: 0})); });
  const ask = async (q) => { await t.eval(async (q) => { const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
    return t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', engine: x.engine || null, mode: (x.research || {}).mode || null, actions: (x.actions || []).map(a => a.label)}; }); };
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
      return 'engine on ' + ENGINE_PORT + '; fake Yahoo on ' + YAHOO_PORT + ', fake AMFI / mfapi.in / NSE on ' + DATA_PORT;
    });

    await t.step('2. "market update": indices and sectors; FII / DII not available while NSE is down, then the table', async () => {
      hits.length = 0;
      const a = await ask('market update');
      if(a.engine !== 'research' || a.mode !== 'pulse' || !/\| Nifty 50 \| 22,811\.35 \| \+0\.49% \|/.test(a.content) || !/\| Sensex \| 74,550\.10 \|/.test(a.content)
        || !/\*\*Sectors today\*\* — leading: IT \+1\.80%/.test(a.content) || !/FII \/ DII cash flows: not available — NSE answered 503/.test(a.content)
        || !/Not available from the feed just now: Nifty Midcap 50, Nifty Smallcap 100/.test(a.content) || !/_As of \d{2}-[A-Z][a-z]{2}-\d{4} \d{2}:\d{2} IST · Source: Yahoo Finance_/.test(a.content))
        throw new Error(a.content.slice(0, 2000));
      nseUp = true;
      const b = await ask('FII DII data');
      if(!/\*\*FII \/ DII cash flows \(₹ crore, 30-Nov-2026\)\*\*/.test(b.content) || !/\| Category \| Gross purchases \| Gross sales \| Net \|/.test(b.content) || !/\| DII \| 21,393\.33 \| 23,698\.88 \| \*\*−2,305\.55\*\* \|/.test(b.content)
        || !/DII: net outflow of ₹2,306 cr\. FII\/FPI: net inflow of ₹3,000 cr\./.test(b.content) || !/_As of 30-Nov-2026 · Source: NSE \(provisional FII \/ DII cash-market data\)_/.test(b.content))
        throw new Error(b.content.slice(0, 2000));
      return 'pulse with 3 indices + 2 sectors (others named as not available); FII / DII: "not available" while NSE was down, then the table';
    });

    await t.step('3. "aaj market kaisa hai": Hinglish; NSE read once (kept three hours)', async () => {
      const n0 = hits.filter(h => /fiidii/.test(h)).length;
      const a = await ask('aaj market kaisa hai');
      const n1 = hits.filter(h => /fiidii/.test(h)).length;
      if(a.mode !== 'pulse' || !/\*\*📈 Market Pulse — aaj ka haal\*\*/.test(a.content) || !/Nifty 50 aaj upar 22,811\.35 par \(\+0\.49%\)\./.test(a.content) || n1 !== n0)
        throw new Error(JSON.stringify({n0, n1, c: a.content.slice(0, 800)}));
      return a.content.split('\n').find(l => /^\*\*Saar/.test(l));
    });

    await t.step('4. "Parag Parikh Flexi Cap fund kaisa hai": NAV, CAGR, drawdown, the peer, the record, the verdict', async () => {
      hits.length = 0;
      const a = await ask('Parag Parikh Flexi Cap fund kaisa hai');
      const want = [/^\*\*🔎 Parag Parikh Flexi Cap Reg Gr\*\* — Flexi cap/, /\| Returns \| Parag Parikh Flexi Cap Reg Gr \| Quant Flexi Cap Gr Reg Plan \(best peer\) \|/,
        /\| Latest NAV \| ₹78\.1234 \(28-Nov-2026\) \| ₹99\.5 \(28-Nov-2026\) \|/, /\| 1Y CAGR \| \+12\.0% \| \+10\.0% \|/, /\| 3Y CAGR \| \+12\.0% \| −3\.9% \|/,
        /\| Max drawdown \| 0\.0% \(5 years\) \| −30\.0% \(5 years\) \|/, /NAV as of 28-Nov-2026 · Source: AMFI \(NAVAll\.txt\)/, /Source: mfapi\.in/, /\*\*Firm verdict: Switch\*\*/,
        /\*\*Signal: Avoid fresh exposure\*\*/];
      const miss = want.filter(r => !r.test(a.content));
      if(a.engine !== 'research' || miss.length) throw new Error('missing ' + miss.join(' ') + '\n' + a.content.slice(0, 2000));
      const mf = hits.filter(h => /^data \/mf\//.test(h)).sort();
      if(mf.join() !== 'data /mf/120843,data /mf/122640') throw new Error('history reads: ' + JSON.stringify(hits));     // the regular plan, not the direct one
      return 'regular plan picked from the 8-column AMFI file; 1Y / 3Y / 5Y CAGR and drawdown beside the best peer; Switch / Avoid fresh exposure';
    });

    await t.step('5. "Parag Parikh Flexi Cap vs Quant Flexi Cap fund": the head-to-head from the cached histories', async () => {
      hits.length = 0;
      const a = await ask('Parag Parikh Flexi Cap vs Quant Flexi Cap fund');
      if(!/\| Fund \| Parag Parikh Flexi Cap Reg Gr \| Quant Flexi Cap Gr Reg Plan \|/.test(a.content) || !/\| 5Y CAGR \| \+12\.0% \| \+1\.5% \|/.test(a.content) || !/\| Firm verdict \| Switch \| Hold \|/.test(a.content)
        || hits.some(h => /^data \/mf\//.test(h))) throw new Error(JSON.stringify(hits) + a.content.slice(0, 1500));
      return 'returns rows beside the quartile record; no second history fetch (12-hour cache)';
    });

    await t.step('5b. a fund\'s full name ("… Fund Direct Plan Growth") is fund research, not the book\'s growth projection', async () => {
      for(const q of ['Parag Parikh Flexi Cap Fund Direct Plan Growth', 'Parag Parikh Flexi Cap Fund - Regular Plan - Growth', 'quant Flexi Cap Fund Growth Option']){
        let a = await ask(q);
        for(let i = 0; i < 60 && (await t.eval(() => (ai.turns[ai.turns.length - 1] || {}).role)) === 'user'; i++) await t.wait(250);
        a = await t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', engine: x.engine || null}; });
        if(a.engine !== 'research' || !/^\*\*🔎 (Parag Parikh|Quant) Flexi Cap/.test(a.content) || /Future projection|Visible book/.test(a.content))
          throw new Error(q + ' → ' + await t.eval(() => JSON.stringify(ai.turns.slice(-3).map(x => ({role: x.role, engine: x.engine, kind: x.kind, c: String(x.content||'').slice(0, 300), keys: Object.keys(x)})))));
      }
      /* a generic phrase is not taken for a fund's name */
      const g = await t.eval(() => ['best large cap fund', 'mutual fund', 'ICICI Prudential Large Cap Fund Direct Plan Growth', 'HDFC Flexi Cap Fund'].map(x => x + '=' + riaFundNameQ(x)).join(', '));
      if(g !== 'best large cap fund=false, mutual fund=false, ICICI Prudential Large Cap Fund Direct Plan Growth=true, HDFC Flexi Cap Fund=true') throw new Error(g);
      return 'plan / option words ("Direct Plan Growth", "Growth Option") no longer read as a projection question';
    });

    await t.step('6. /api/ria/research/feeds: every feed reachable', async () => {
      const r = await t.eval(async () => (await fetch('/api/ria/research/feeds', {headers: apiHeaders()})).json());
      if(!r.ok || r.feeds.length !== 4 || r.feeds.some(f => !f.ok)) throw new Error(JSON.stringify(r));
      return r.feeds.map(f => f.feed + ': ' + f.detail).join(' | ');
    });

    await t.step('7. no order words in any research answer', async () => {
      const res = await t.eval(() => JSON.stringify(ai.turns.filter(x => x.engine === 'research').map(x => x.content || '')));
      if(BAD.test(res)) throw new Error(res.match(new RegExp('.{60}' + BAD.source + '.{60}'))[0]);
      return 'none in ' + JSON.parse(res).length + ' research answers';
    });
  } finally {
    if(engine){ engine.kill('SIGTERM'); for(let i = 0; i < 25; i++){ if((await getJson('/health')).status === 0) break; await t.wait(200); } }
    yahoo.close(); data.close();
  }
});
