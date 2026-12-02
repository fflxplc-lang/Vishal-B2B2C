/* MARKET INTELLIGENCE — the board, watchlists, alerts, research, forecasts.

     1. the board: indices, global, commodities from the price feed, each with
        its time, source and freshness; a symbol the feed has no price for says
        so; the brief is written from the figures; the source panel shows how
        the feed is answering
     2. the page refreshes itself in place without losing what is typed
     3. a watchlist (a stock and a mutual fund by its AMFI NAV) with an alert
        that fires once — a BOSS notification — and not again that day
     4. rates entered in Setup need a date and a source, and are shown as such
     5. research: signals, scenario ranges with probabilities (the same inputs
        give the same ranges), an overall view with its confidence, the
        disclosure; the forecast is logged
     6. in the chat: "is HDFC Bank a good long-term investment?" and "TCS or
        Infosys — which looks better for the long term?" are research cards
   A mock feed and a mock AMFI file; nothing reaches the internet. */
const http = require('http');
const {suite} = require('../lib/harness');

const BASE = Number(process.env.BOSS_PORT || 3000);
const FEED_PORT = BASE + 317, NAV_PORT = BASE + 311;
function chart(symbol, name, from, prev, last, wobble){
  const n = 250, now = Date.now(), t = [], c = [];
  for(let i = n - 1; i >= 0; i--) t.push(Math.floor((now - 60000 - i * 86400000) / 1000));
  for(let i = 0; i < n - 2; i++) c.push(from + (prev - from) * i / (n - 3) + Math.sin(i * 1.7) * (wobble || 6));
  c.push(prev, last);
  return {chart: {result: [{meta: {symbol, longName: name, currency: 'INR', fullExchangeName: 'NSE', regularMarketPrice: last, chartPreviousClose: prev, regularMarketTime: Math.floor(now / 1000),
    regularMarketDayHigh: last + 5, regularMarketDayLow: last - 9, fiftyTwoWeekHigh: Math.max(from, last) + 20, fiftyTwoWeekLow: Math.min(from, last) - 20},
    timestamp: t, indicators: {quote: [{close: c, high: c.map(x => x + 4), low: c.map(x => x - 4), open: c.map(x => x - 1.5), volume: c.map((_, i) => 100000 + i * 37)}]}}], error: null}};
}
const CHARTS = {
  '^NSEI': chart('^NSEI', 'NIFTY 50', 21000, 22888.95, 22811.35, 120), '^BSESN': chart('^BSESN', 'S&P BSE SENSEX', 70000, 74800, 74550, 300),
  '^NSEBANK': chart('^NSEBANK', 'NIFTY BANK', 46000, 48000, 48210, 200), 'GOLDBEES.NS': chart('GOLDBEES.NS', 'Nippon India ETF Gold BeES', 52, 60, 60.4, 0.6),
  'HDFCBANK.NS': chart('HDFCBANK.NS', 'HDFC Bank Limited', 600, 700, 707, 9), 'TCS.NS': chart('TCS.NS', 'Tata Consultancy Services Limited', 4200, 3100, 3120, 40),
  'INFY.NS': chart('INFY.NS', 'Infosys Limited', 1400, 1500, 1490, 20),
};
const SEARCH = {
  'hdfc bank': {quotes: [{symbol: 'HDFCBANK.NS', longname: 'HDFC Bank Limited', quoteType: 'EQUITY', sectorDisp: 'Financial Services'}, {symbol: 'ICICIBANK.NS', longname: 'ICICI Bank Limited', quoteType: 'EQUITY'}],
    news: [{title: 'HDFC Bank shares rally to record high on strong profit growth', publisher: 'ZZ Wire', providerPublishTime: Math.floor(Date.now() / 1000) - 3600}, {title: 'Bank stocks slump on weak outlook', publisher: 'ZZ Wire', providerPublishTime: Math.floor(Date.now() / 1000) - 7200}]},
  'tcs': {quotes: [{symbol: 'TCS.NS', longname: 'Tata Consultancy Services Limited', quoteType: 'EQUITY'}], news: []},
  'infosys': {quotes: [{symbol: 'INFY.NS', longname: 'Infosys Limited', quoteType: 'EQUITY'}], news: []},
  'nifty sensex market': {quotes: [], news: [{title: 'Sensex, Nifty fall as IT stocks drop', publisher: 'ZZ Wire', providerPublishTime: Math.floor(Date.now() / 1000) - 600}]},
};
const feed = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  res.setHeader('Content-Type', 'application/json');
  if(u.pathname === '/v1/finance/search') return res.end(JSON.stringify(SEARCH[String(u.searchParams.get('q') || '').toLowerCase()] || {quotes: [], news: []}));
  const m = u.pathname.match(/^\/v8\/finance\/chart\/(.+)$/), ch = m && CHARTS[decodeURIComponent(m[1])];
  if(!ch){ res.statusCode = 404; return res.end('{"chart":{"result":null}}'); }
  res.end(JSON.stringify(ch));
});
const today = new Date().toLocaleDateString('en-GB', {day: '2-digit', month: 'short', year: 'numeric'}).replace(/ /g, '-');
const navs = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/plain');
  res.end('Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date\n\nZZ Mutual Fund\n119551;INF000ZZ1001;-;ZZ Flexi Cap Fund - Direct Plan - Growth;84.2731;' + today + '\n'); });

suite(async t => {
  await new Promise(r => feed.listen(FEED_PORT, '127.0.0.1', r));
  await new Promise(r => navs.listen(NAV_PORT, '127.0.0.1', r));
  t.expectConsole(/status of (400|404|409)/);
  try {
  await t.home();
  const api = (method, url, body) => t.eval(async ([method, url, body]) => { const r = await fetch(url, {method, headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: body === undefined ? undefined : JSON.stringify(body)}); return {status: r.status, json: await r.json().catch(() => null)}; }, [method, url, body]);

  await t.step('the board: every figure with its time, source and freshness; a missing symbol says so', async () => {
    const d = (await api('GET', '/api/market/dashboard')).json;
    const ind = d.groups.find(g => g.key === 'indices').items, glob = d.groups.find(g => g.key === 'global').items;
    const n = ind.find(x => x.symbol === '^NSEI');
    if(!n || n.price !== 22811.35 || !['live', 'delayed', 'close'].includes(n.freshness) || !n.time || n.source !== 'Yahoo Finance') throw new Error(JSON.stringify(n));
    if(d.marketOpen !== (n.freshness !== 'close')) throw new Error('freshness ' + n.freshness + ' while the market is ' + (d.marketOpen ? 'open' : 'closed'));
    if(!glob.every(x => x.error === 'not available from this source')) throw new Error('global ' + JSON.stringify(glob.slice(0, 2)));
    if(!/NIFTY 50 22,811/.test(d.summary) || !d.source.price.lastOk) throw new Error(d.summary + JSON.stringify(d.source));
    return 'NIFTY 50 22,811.35 (' + n.freshLabel + '); global marked not available; brief: ' + d.summary.slice(0, 80);
  });
  await t.step('the page draws the board and refreshes it in place, keeping what is typed', async () => {
    const r = await t.eval(async () => {
      navigate('market');
      for(let i = 0; i < 60 && !document.querySelector('.mk-tile'); i++) await new Promise(r => setTimeout(r, 100));
      const tiles = document.querySelectorAll('.mk-tile').length, badges = document.querySelectorAll('.mk-b').length;
      const q = document.getElementById('mkResQ'); q.value = 'typed text'; q.focus();
      const at = MarketIntel.state.data.at;
      MarketIntel.state.data.at = new Date(Date.now() - 3600000).toISOString();
      for(let i = 0; i < 100 && MarketIntel.state.data.at.slice(0, 13) !== new Date().toISOString().slice(0, 13); i++) await new Promise(r => setTimeout(r, 100));
      return {tiles, badges, refreshed: MarketIntel.state.data.at !== at, kept: document.getElementById('mkResQ').value};
    });
    if(r.tiles < 10 || !r.badges || !r.refreshed || r.kept !== 'typed text') throw new Error(JSON.stringify(r));
    return r.tiles + ' tiles; refreshed itself; typed text kept';
  });
  await t.step('a watchlist: a stock and a fund (AMFI NAV); an alert fires once as a notification', async () => {
    const a = await api('POST', '/api/market/watchlist', {q: 'HDFC Bank', type: 'stock'}), f = await api('POST', '/api/market/watchlist', {q: 'zz flexi cap direct', type: 'fund'});
    if(!a.json.ok || a.json.item.symbol !== 'HDFCBANK.NS' || !f.json.ok || f.json.item.code !== '119551') throw new Error(JSON.stringify([a.json, f.json]));
    const dup = await api('POST', '/api/market/watchlist', {q: 'HDFC Bank', type: 'stock'});
    const bad = await api('PUT', '/api/market/watchlist/' + a.json.item.id + '/alerts', {alerts: [{kind: 'above', value: -1}]});
    await api('PUT', '/api/market/watchlist/' + a.json.item.id + '/alerts', {alerts: [{kind: 'above', value: 700}]});
    const d1 = (await api('GET', '/api/market/dashboard')).json, d2 = (await api('GET', '/api/market/dashboard')).json;
    const fund = d1.watchlist.find(x => x.type === 'fund');
    const notes = await t.eval(async () => { const r = await fetch('/api/storage/notifications', {headers: apiHeaders()}); const j = await r.json(); return JSON.parse(j.value || '[]').filter(n => n.kind === 'marketAlert').length; });
    if(dup.status !== 409 || bad.status !== 400 || d1.firedNow.length !== 1 || d2.firedNow.length !== 0 || !/at or above 700/.test(d1.firedNow[0].text) || fund.price !== 84.2731 || fund.source !== 'AMFI' || notes < 1) throw new Error(JSON.stringify({dup: dup.status, bad: bad.status, f1: d1.firedNow, f2: d2.firedNow, fund, notes}));
    return 'alert fired once ("' + d1.firedNow[0].text.slice(0, 60) + '…"), fund NAV 84.2731 from AMFI';
  });
  await t.step('rates entered in Setup need a date and a source, and are shown as entered', async () => {
    const cfg = (await api('GET', '/api/ai/platform')).json.sections.marketBoard;
    const bad = await api('PUT', '/api/ai/platform/marketBoard', {value: Object.assign({}, cfg, {indicators: [{name: 'RBI repo rate', value: 6.5, unit: '%'}]})});
    const ok = await api('PUT', '/api/ai/platform/marketBoard', {value: Object.assign({}, cfg, {indicators: [{name: 'RBI repo rate', value: 6.5, unit: '%', asOf: '2026-10-09', source: 'RBI'}]})});
    const d = (await api('GET', '/api/market/dashboard')).json;
    if(bad.status !== 400 || !ok.json.ok || d.indicators[0].source !== 'RBI') throw new Error(JSON.stringify([bad.json, d.indicators]));
    return 'refused without a date; shown: ' + d.indicators[0].name + ' ' + d.indicators[0].value + '% as of ' + d.indicators[0].asOf;
  });
  await t.step('research: signals, scenario ranges with probabilities, the same each time, an overall view, the disclosure', async () => {
    const a = (await api('GET', '/api/market/research?q=HDFC%20Bank')).json, b = (await api('GET', '/api/market/research?q=HDFC%20Bank&log=0')).json;
    if(!a.ok || a.symbol !== 'HDFCBANK.NS' || !['Positive', 'Neutral', 'Negative'].includes(a.overall) || !['Low', 'Medium', 'High'].includes(a.confidence)) throw new Error(JSON.stringify(a).slice(0, 300));
    if(a.scenarios.length !== 4 || !a.scenarios.every(s => s.p10 <= s.p50 && s.p50 <= s.p90 && s.pUp >= 0 && s.pUp <= 100)) throw new Error(JSON.stringify(a.scenarios));
    if(JSON.stringify(a.scenarios) !== JSON.stringify(b.scenarios)) throw new Error('not reproducible');
    if(!a.signals.length || !/not personal advice/.test(a.disclosure) || !a.predictionId || b.predictionId || !a.news.some(n => n.tone === 'positive') || !/Fundamentals .* not available/.test(a.risks.join(' '))) throw new Error(JSON.stringify(a).slice(0, 600));
    const t1 = (await api('GET', '/api/market/predictions')).json;
    if(t1.logged < 1 || t1.pending < 4) throw new Error(JSON.stringify(t1));
    return a.overall + ' (' + a.confidence + '), 1-year range ' + a.scenarios[3].p10 + '–' + a.scenarios[3].p90 + ', P(gain) ' + a.scenarios[3].pUp + '%; logged ' + a.predictionId;
  });
  await t.step('in the chat: a long-term question and a comparison are research cards', async () => {
    const r = await t.eval(async () => {
      if(!ai.open) aiTogglePanel();
      const ask = async q => { const el = document.getElementById('aiInput'); if(el) el.value = q; ai.draft = q; await aiSend(); return ai.turns[ai.turns.length - 1]; };
      const one = await ask('Is HDFC Bank a good long-term investment?');
      const two = await ask('TCS or Infosys — which looks better for the long term?');
      const card = [...document.querySelectorAll('#aiTurns .mk-res')].length;
      return {one: one.kind, oneOk: (one.results || []).filter(x => x.ok).map(x => x.symbol), two: (two.results || []).filter(x => x.ok).map(x => x.symbol), card};
    });
    if(r.one !== 'mkt-research' || r.oneOk.join() !== 'HDFCBANK.NS' || r.two.sort().join() !== 'INFY.NS,TCS.NS' || r.card < 3) throw new Error(JSON.stringify(r));
    return 'HDFC Bank card; TCS vs Infosys side by side';
  });
  await t.step('Setup › AI Management › Knowledge, Market & Predictions draws with the source and the track record', async () => {
    const r = await t.eval(async () => { openSetupScreen('lxmarket'); for(let i = 0; i < 50 && !/Save the board/.test(document.body.textContent); i++) await new Promise(r => setTimeout(r, 100)); await new Promise(r => setTimeout(r, 400)); return {board: /Save the board/.test(document.body.textContent), src: /Yahoo Finance/.test(document.body.textContent), refs: /Save references/.test(document.body.textContent)}; });
    if(!r.board || !r.src || !r.refs) throw new Error(JSON.stringify(r));
    return 'board, forecasts and references settings, with the source';
  });
  } finally { feed.close(); navs.close(); }
});
