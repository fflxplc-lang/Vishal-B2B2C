/* MARKET SNAPSHOT AT PUNCH IN, AND THE MARKETS BUTTON (07-12-2026). Synthetic data only.
   Asked: "While Punch In: Market Snapshot: 1. Last Trade Price - Nifty, Sensex, Gold, Silver, Crud oil.
   2. Trend - Positive, Negative, Sideways. 3. Important Economy Event. add a button left side of Approval
   where we can see the live market data throug our api. we need to connect with an API give me setup".
   - with nothing set up, the snapshot reads the built-in feed and names it as the source
   - trend: the day's change beyond ± the sideways band is Positive / Negative, inside it Sideways
   - the firm's own API (Setup › Integrations & API › Connections › Market Data): saved, tested, then
     enabled — prices read by the paths given, with the key in the header named; the key never reaches the page
   - a wrong key, a missing path and a plain-http outside host are each reported per instrument, not hidden
   - economy events: from the API's events endpoint and those an admin adds; only today to a week ahead
   - the Markets button sits just left of Approvals and opens the snapshot; Punch In shows it too */
const http = require('http');
const {suite} = require('../lib/harness');

const BASE = Number(process.env.BOSS_PORT || 3000);
const FEED_PORT = BASE + 317, API_PORT = BASE + 321;

function chart(symbol, prev, last){
  const now = Date.now(), t = [], c = [];
  for(let i = 29; i >= 0; i--) t.push(Math.floor((now - 60000 - i * 86400000) / 1000));
  for(let i = 0; i < 28; i++) c.push(prev);
  c.push(prev, last);
  return {chart:{result:[{meta:{symbol, longName:symbol, currency:'INR', regularMarketPrice:last, chartPreviousClose:prev, regularMarketTime:Math.floor(now / 1000)},
    timestamp:t, indicators:{quote:[{close:c, high:c, low:c, open:c, volume:c.map(()=>1000)}]}}], error:null}};
}
const CHARTS = {'^NSEI': chart('^NSEI', 22888.95, 22811.35), '^BSESN': chart('^BSESN', 74800, 74550),
  'GC=F': chart('GC=F', 2000, 2002), 'SI=F': chart('SI=F', 30, 30.3), 'CL=F': chart('CL=F', 80, 79)};
const feed = http.createServer((req, res) => {
  const m = new URL(req.url, 'http://x').pathname.match(/^\/v8\/finance\/chart\/(.+)$/);
  const ch = m && CHARTS[decodeURIComponent(m[1])];
  res.setHeader('Content-Type', 'application/json');
  if(!ch){ res.statusCode = 404; return res.end('{"chart":{"result":null}}'); }
  res.end(JSON.stringify(ch));
});

/* The firm's API: one quote per symbol, behind an X-API-Key, and an economic calendar. */
const QUOTES = {'NIFTY 50': [24512.4, 24380.15], 'SENSEX': [80845.75, 80460.0], 'GOLDM': [76420, 76512], 'SILVERM': [91000, 90500], 'CRUDEOIL': [6300, 6420]};
const apiHits = [];
const api = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  apiHits.push({path: u.pathname, key: req.headers['x-api-key'] || ''});
  res.setHeader('Content-Type', 'application/json');
  if(req.headers['x-api-key'] !== 'SYNTH-MARKET-KEY'){ res.statusCode = 401; return res.end('{"error":"bad key"}'); }
  if(u.pathname === '/v1/quote'){
    const q = QUOTES[u.searchParams.get('symbol')];
    if(!q){ res.statusCode = 404; return res.end('{"error":"unknown symbol"}'); }
    return res.end(JSON.stringify({status:'ok', data:{ltp:q[0], close:q[1], lastTradeTime:'2026-12-07 15:29'}}));
  }
  if(u.pathname === '/v1/calendar'){
    const d = n => new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10);
    return res.end(JSON.stringify({data:{events:[
      {name:'ZZ India CPI inflation', when: d(1) + 'T17:30:00', importance:'High'},
      {name:'ZZ US Fed rate decision', when: d(3) + 'T23:30:00', importance:'High'},
    ]}}));
  }
  res.statusCode = 404; res.end('{}');
});

suite(async t => {
  await new Promise(r => feed.listen(FEED_PORT, '127.0.0.1', r));
  await new Promise(r => api.listen(API_PORT, '127.0.0.1', r));
  try {
  await t.home();
  const snap = (refresh) => t.eval(async (rf) => (await fetch('/api/market/snapshot' + (rf ? '?refresh=1' : ''), {headers: apiHeaders()})).json(), refresh);
  const put = (body) => t.eval(async (b) => { const r = await fetch('/api/connections/marketdata', {method:'PUT', headers: Object.assign({'Content-Type':'application/json'}, apiHeaders()), body: JSON.stringify(b)}); return {status: r.status, body: await r.json()}; }, body);
  const test = () => t.eval(async () => (await fetch('/api/connections/marketdata/test', {method:'POST', headers: apiHeaders()})).json());
  const by = (s, k) => (s.items || []).find(i => i.key === k) || {};

  t.section('nothing set up: the built-in feed');
  await t.step('five instruments, each with its last price, change and trend; the source is named', async () => {
    await t.eval(async () => { await fetch('/api/connections/marketdata', {method:'DELETE', headers: apiHeaders()}); });
    const s = await snap(true);
    if(!s.ok || s.custom !== false || !/Built-in/.test(s.source)) throw new Error(JSON.stringify({ok: s.ok, custom: s.custom, source: s.source}));
    const keys = s.items.map(i => i.key).join(',');
    if(keys !== 'nifty,sensex,gold,silver,crude') throw new Error('instruments: ' + keys);
    const n = by(s, 'nifty');
    if(n.price !== 22811.35 || n.prevClose !== 22888.95 || n.trend !== 'Negative') throw new Error('Nifty: ' + JSON.stringify(n));
    const tr = s.items.map(i => i.key + ':' + i.trend).join(' ');
    if(tr !== 'nifty:Negative sensex:Negative gold:Sideways silver:Positive crude:Negative') throw new Error('trends: ' + tr);
    return tr;
  });

  t.section('the firm\'s own API');
  await t.step('saved but not enabled: Test reads all five through it; the snapshot stays on the built-in feed', async () => {
    const r = await put({enabled: false, secrets: {apiKey: 'SYNTH-MARKET-KEY'}, config: {
      provider: 'Your market data API', testUrl: 'http://127.0.0.1:' + API_PORT + '/v1/quote?symbol={{symbol}}',
      authStyle: 'API key header', headerName: 'X-API-Key',
      symNifty: 'NIFTY 50', symSensex: 'SENSEX', symGold: 'GOLDM', symGoldUnit: '₹ / 10 g', symSilver: 'SILVERM', symSilverUnit: '₹ / kg', symCrude: 'CRUDEOIL', symCrudeUnit: '₹ / barrel',
      pricePath: 'data.ltp', prevClosePath: 'data.close', timePath: 'data.lastTradeTime', trendBand: '0.25',
      eventsUrl: 'http://127.0.0.1:' + API_PORT + '/v1/calendar', eventsPath: 'data.events', eventTitlePath: 'name', eventDatePath: 'when', eventImpactPath: 'importance'}});
    if(r.status !== 200) throw new Error('PUT ' + r.status);
    if(JSON.stringify(r.body).includes('SYNTH-MARKET-KEY')) throw new Error('the key came back to the page');
    const tr = await test();
    if(!tr.ok || !/^Connected\./.test(tr.message) || !/Nifty 50: 24512\.4/.test(tr.message) || !/Events: 2 read/.test(tr.message) || !/Enable this channel/.test(tr.message)) throw new Error(tr.message);
    const s = await snap(true);
    if(s.custom !== false || by(s, 'nifty').price !== 22811.35) throw new Error('the snapshot moved before it was enabled: ' + s.source);
    if(!apiHits.length || apiHits.some(h => h.key !== 'SYNTH-MARKET-KEY')) throw new Error('key header: ' + JSON.stringify(apiHits.slice(0, 2)));
    return tr.message.slice(0, 90) + '…';
  });

  await t.step('enabled: prices, change and trend come from the API, with the units set; the key is never served', async () => {
    await put({enabled: true});
    const s = await snap(false);
    if(!s.custom || s.source !== 'Your market data API') throw new Error('source: ' + s.source);
    const g = by(s, 'gold'), n = by(s, 'nifty');
    if(n.price !== 24512.4 || n.change !== 132.25 || n.trend !== 'Positive') throw new Error('Nifty: ' + JSON.stringify(n));
    if(g.price !== 76420 || g.unit !== '₹ / 10 g' || g.trend !== 'Sideways' || g.time !== '2026-12-07 15:29') throw new Error('Gold: ' + JSON.stringify(g));
    if(by(s, 'crude').trend !== 'Negative' || by(s, 'silver').trend !== 'Positive') throw new Error('trends: ' + s.items.map(i => i.trend));
    const conns = await t.eval(async () => JSON.stringify(await (await fetch('/api/connections', {headers: apiHeaders()})).json()));
    if(conns.includes('SYNTH-MARKET-KEY') || JSON.stringify(s).includes('SYNTH-MARKET-KEY')) throw new Error('the key reached the page');
    return s.items.map(i => i.label + ' ' + i.price + ' ' + i.trend).join(' · ');
  });

  await t.step('(09-12) with the API enabled, the board\'s Gold / Silver / Crude cards are its MCX prices in rupees', async () => {
    const j = await t.eval(async () => (await (await fetch('/api/market/board?refresh=1', {headers: apiHeaders()})).json()));
    const com = j.sections.find(s => s.id === 'commodities').items.slice(0, 3);
    if(com[0].price !== 76420 || !/^Gold \(MCX, ₹ \/ 10 g\)$/.test(com[0].label) || !/^MCX · Your market data API/.test(com[0].note || '') || com[0].approx) throw new Error(JSON.stringify(com[0]));
    if(!/^Silver \(MCX/.test(com[1].label) || !/^Crude oil \(MCX, ₹ \/ barrel\)/.test(com[2].label)) throw new Error(com.map(i => i.label).join(' | '));
    return com.map(i => i.label + ' ' + i.price).join(' · ');
  });
  await t.step('the sideways band is the firm\'s: at 0.6% Sideways covers Silver\'s +0.55%', async () => {
    await put({config: {trendBand: '0.6'}});
    const s = await snap(false);
    if(s.trendBand !== 0.6 || by(s, 'silver').trend !== 'Sideways' || by(s, 'crude').trend !== 'Negative') throw new Error(JSON.stringify(s.items.map(i => [i.key, i.changePct, i.trend])));
    await put({config: {trendBand: '0.25'}});
    return 'silver ' + by(s, 'silver').changePct + '% → Sideways';
  });

  await t.step('economy events: the API\'s and an admin\'s, today to a week ahead; older and later ones left out', async () => {
    const r = await t.eval(async () => {
      const d = n => addInterval(hrToday(), n, 'Days');
      DB.config.marketEvents = [{date: d(0), time: '14:00', title: 'ZZ RBI policy decision', impact: 'High', country: 'India'},
        {date: d(-2), title: 'ZZ an event already past'}, {date: d(9), title: 'ZZ an event too far ahead'}];
      await save('config');
      return (await (await fetch('/api/market/snapshot?refresh=1', {headers: apiHeaders()})).json()).events;
    });
    const titles = r.map(e => e.title + '/' + e.source).join(' | ');
    if(titles !== 'ZZ RBI policy decision/BOSS | ZZ India CPI inflation/API | ZZ US Fed rate decision/API') throw new Error(titles);
    if(r[1].impact !== 'High' || !r[1].time) throw new Error(JSON.stringify(r[1]));
    return titles;
  });

  await t.step('a wrong key, a missing path, a plain-http outside host: each said per instrument, not hidden', async () => {
    await put({secrets: {apiKey: 'WRONG'}});
    let s = await snap(true);
    if(s.items.some(i => i.price != null) || !/401/.test(by(s, 'nifty').error || '')) throw new Error('wrong key: ' + by(s, 'nifty').error);
    await put({secrets: {apiKey: 'SYNTH-MARKET-KEY'}, config: {pricePath: 'data.last'}});
    s = await snap(true);
    if(!/No price at "data\.last"/.test(by(s, 'gold').error || '')) throw new Error('path: ' + by(s, 'gold').error);
    await put({config: {pricePath: 'data.ltp', testUrl: 'http://quotes.example.invalid/v1/quote?symbol={{symbol}}'}});
    s = await snap(true);
    if(by(s, 'nifty').price != null || !by(s, 'nifty').error) throw new Error('plain http to an outside host was read: ' + JSON.stringify(by(s, 'nifty')));
    const why = by(s, 'nifty').error;
    await put({config: {testUrl: 'http://127.0.0.1:' + API_PORT + '/v1/quote?symbol={{symbol}}'}});
    return why.slice(0, 70);
  });

  t.section('on the page');
  await t.step('the Markets button sits just left of Approvals and opens the snapshot', async () => {
    const r = await t.eval(async () => {
      navigate('dashboard'); await new Promise(z => setTimeout(z, 200));
      const b = document.getElementById('mktTopBtn'), a = document.getElementById('apTopBtn');
      let next = b && b.nextElementSibling; while(next && (next.tagName !== 'BUTTON' || next.id === 'taTopBtn')) next = next.nextElementSibling;   // Task Approvals (22-12) sits between them
      b.click(); await new Promise(z => setTimeout(z, 900));
      const m = document.getElementById('mktBody');
      return {btn: !!b, leftOfApprovals: !!(a && next === a), text: b && b.innerText,
        cards: m ? m.querySelectorAll('.mkt-card').length : 0, body: m ? m.innerText : '',
        trends: m ? [...m.querySelectorAll('.mkt-trend')].map(x => x.textContent.trim()) : []};
    });
    if(!r.btn || !r.leftOfApprovals || !/Markets/.test(r.text)) throw new Error(JSON.stringify({btn: r.btn, left: r.leftOfApprovals, text: r.text}));
    if(r.cards !== 5 || !/24,512\.4/.test(r.body) || !/Your market data API/.test(r.body) || !/ZZ RBI policy decision/.test(r.body) || !/ZZ India CPI inflation/.test(r.body)) throw new Error(r.cards + ' cards: ' + r.body.slice(0, 400));
    if(!r.trends.some(x => /Positive/.test(x)) || !r.trends.some(x => /Sideways/.test(x)) || !r.trends.some(x => /Negative/.test(x))) throw new Error('trends: ' + r.trends);
    return r.cards + ' cards, trends ' + r.trends.join(', ');
  });

  await t.step('an admin adds an economy event from the snapshot; it is listed at once', async () => {
    const r = await t.eval(async () => {
      document.getElementById('mktEvTitle').value = 'ZZ GDP advance estimate';
      document.getElementById('mktEvDate').value = addInterval(hrToday(), 2, 'Days');
      await mktEventAdd(); await new Promise(z => setTimeout(z, 900));
      const m = document.getElementById('mktBody');
      const cfg = await sget('config', {});
      return {shown: m ? /ZZ GDP advance estimate/.test(m.innerText) : false, saved: (cfg.marketEvents || []).some(e => e.title === 'ZZ GDP advance estimate')};
    });
    if(!r.shown || !r.saved) throw new Error(JSON.stringify(r));
    await t.eval(() => closeModal());
    return 'saved to the configuration and shown';
  });

  await t.step('Punch In shows the Market Snapshot on its card', async () => {
    const r = await t.eval(async () => {
      hrPunchInDone({at: new Date().toISOString(), session: 1, loc: ''});
      await new Promise(z => setTimeout(z, 900));
      const m = document.getElementById('piMarket');
      const out = {cards: m ? m.querySelectorAll('.mkt-card').length : 0, text: m ? m.innerText : ''};
      document.getElementById('piDoneOk').click();
      return out;
    });
    if(r.cards !== 5 || !/Market Snapshot/i.test(r.text) || !/Nifty 50/.test(r.text) || !/Crude Oil/.test(r.text) || !/economy events/i.test(r.text)) throw new Error(r.cards + ': ' + r.text.slice(0, 300));
    return '5 instruments and the events on the Punch In card';
  });

  await t.step('the setup guide for Market Data is there, with its steps', async () => {
    const r = await t.eval(() => ({def: !!connectorDef('marketdata'), fields: (connectorDef('marketdata').extra || []).map(f => f.k).join(',')}));
    if(!r.def || !/symNifty/.test(r.fields) || !/pricePath/.test(r.fields) || !/eventsUrl/.test(r.fields)) throw new Error(JSON.stringify(r));
    return r.fields.split(',').length + ' fields';
  });

  await t.eval(async () => { await fetch('/api/connections/marketdata', {method:'DELETE', headers: apiHeaders()}); DB.config.marketEvents = []; await save('config'); });
  } finally {
    feed.close(); api.close();
  }
});
