/* NSE MARKET DATA THROUGH NSE'S MCP SERVERS (23-12-2026). Runs its own server, without the browser.

   A stand-in for NSE's two MCP servers (JSON-RPC over HTTP; the live one keeps a session and answers as an event
   stream, the historical one plain JSON, as NSE's may) and a stand-in AI model that picks a tool, then answers from
   what it was given.

     1. Setup › Connections: the connector of kind mcp saves, and Test Connection lists the tools of each server —
        never NSE's housekeeping tool (force_gc)
     2. a question is answered from NSE's data: the model is shown the tools, asks for one, BOSS's server calls it
        (every argument NSE requires sent, those the model left out as their default) and hands back the result;
        the answer carries NSE's figure and the calls made
     3. a tool BOSS never calls is refused without reaching NSE, and the model still answers
     4. a session NSE has dropped is opened again by itself
     5. the Market Snapshot's Nifty 50 and the Markets board's NSE indices are NSE's live values, named as such
     6. switched off: a question is refused with the reason, and the snapshot goes back to its own feed
     7. somebody not signed in is refused; Test Connection is an admin's */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');
const signIn = require('../lib/signin');
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(process.env.BOSS_PORT || 3000) + 540;
const MCP_PORT = PORT + 1, AI_PORT = PORT + 2;

/* ---- NSE, stood in for ---- */
const tool = (name, props, required) => ({ name, description: 'stand-in ' + name + '. SEBI Disclaimer: for education only.',
  inputSchema: { type: 'object', properties: props, required: required || Object.keys(props) } });
const TOOLS = {
  live: [tool('cm_get_live_indices', { group: { type: 'string' }, nameFilter: { type: 'string' } }),
         tool('cm_get_equity_stocks', { limit: { type: 'integer' }, symbolFilter: { type: 'string' } })],
  hist: [tool('get_52_week_high_low', { symbol: { type: 'string' } }), tool('force_gc', {}, []),
         tool('get_stock_history', { symbol: { type: 'string' }, months: { type: 'integer' }, endDate: { type: 'string' } })],
};
const INDICES = { nseTimestamp: '23-Dec-2026 15:20:33', indices: { derivatives: [
  { indexName: 'NIFTY 50', last: 25441.15, previousClose: 25465.2, change: -24.05, percChange: -0.09, timeVal: '23-Dec-2026 15:20' },
  { indexName: 'NIFTY BANK', last: 62819.65, previousClose: 62739.0, change: 80.65, percChange: 0.13, timeVal: '23-Dec-2026 15:20' }],
  broad: [{ indexName: 'INDIA VIX', last: 11.5, previousClose: 11.9, change: -0.4, percChange: -3.36, timeVal: '23-Dec-2026 15:20' }] } };
const seen = [];             // every JSON-RPC method + tool the stand-in received
let liveSession = 'S1', dropSession = false;
const mcp = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
    const server = req.url.startsWith('/live') ? 'live' : req.url.startsWith('/hist') ? 'hist' : '';
    let m; try { m = JSON.parse(body); } catch (e) { res.statusCode = 400; return res.end(); }
    seen.push(server + ' ' + m.method + (m.params && m.params.name ? ' ' + m.params.name + ' ' + JSON.stringify(m.params.arguments) : ''));
    const send = (result) => {
      const msg = JSON.stringify({ jsonrpc: '2.0', id: m.id, result });
      if (server === 'live') { res.setHeader('Content-Type', 'text/event-stream'); return res.end('event: message\ndata: ' + msg + '\n\n'); }
      res.setHeader('Content-Type', 'application/json'); res.end(msg);
    };
    if (!server) { res.statusCode = 404; return res.end(); }
    if (m.method === 'initialize') {
      if (server === 'live') { liveSession = 'S' + (seen.length); res.setHeader('Mcp-Session-Id', liveSession); }
      return send({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'zz-' + server, version: '1' } });
    }
    /* the live stand-in keeps a session: without it, or once dropped, it answers 404 */
    if (server === 'live' && (req.headers['mcp-session-id'] !== liveSession || dropSession)) { dropSession = false; liveSession = 'gone'; res.statusCode = 404; return res.end(); }
    if (m.method === 'notifications/initialized') { res.statusCode = 202; return res.end(); }
    if (m.method === 'tools/list') return send({ tools: TOOLS[server] });
    if (m.method === 'tools/call') {
      const a = m.params.arguments || {}, n = m.params.name;
      const text = n === 'cm_get_live_indices' ? INDICES
        : n === 'get_52_week_high_low' ? { symbol: a.symbol, high52w: 3111.5, highDate: '2026-10-01', low52w: 2220.0, lastClose: 3001.25, pctFromHigh: -3.54 }
        : n === 'get_stock_history' ? { symbol: a.symbol, rows: [{ date: '2026-12-22', close: 3001.25 }] }
        : n === 'cm_get_equity_stocks' ? { stocks: [{ symbol: 'ZZRELI', ltp: 3001.25 }] } : null;
      if (!text) return send({ content: [{ type: 'text', text: 'unknown tool' }], isError: true });
      return send({ content: [{ type: 'text', text: JSON.stringify(text) }], isError: false });
    }
    send({});
  });
});

/* ---- the AI model, stood in for: Anthropic's shape ---- */
let plan = null;              // what the model asks for first
const asks = [];
const ai = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
    const j = JSON.parse(body); asks.push(j);
    const last = j.messages[j.messages.length - 1].content;
    let text;
    if (/^RESULT of /.test(last)) {
      const fig = /"high52w":([0-9.]+)/.exec(last);
      text = JSON.stringify({ answer: fig ? 'ZZRELI 52-week high: ₹' + fig[1] + ' (NSE).' : 'The data could not answer: ' + last.slice(0, 120) });
    } else text = JSON.stringify({ call: plan });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ content: [{ type: 'text', text }] }));
  });
});

/* ---- a server of this suite's own ---- */
async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nse-mcp-'));
  const users = path.join(dir, 'users.db');
  const run = (a) => execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'user.js')].concat(a), { env: Object.assign({}, process.env, { CRM_USERS_DB: users }), stdio: 'ignore' });
  run(['add', signIn.EMAIL, signIn.PASSWORD]); run(['role', signIn.EMAIL, 'admin']);
  fs.writeFileSync(path.join(dir, 'connections.json'), JSON.stringify({
    claude: { enabled: true, status: 'Connected', lastTestOk: true, config: { model: 'claude-test-model', privacyVerified: true, privacyVerifiedBy: 'test', privacyVerifiedAt: new Date().toISOString() }, secrets: { apiKey: 'zz-claude-key' } },
  }));
  let log = '';
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, {
    PORT: String(PORT), CRM_DB_FILE: path.join(dir, 'data.json'), CRM_USERS_DB: users, CRM_CONNECTIONS_FILE: path.join(dir, 'connections.json'),
    CRM_REMINDERS: 'manual', CRM_BUSINESS_TZ: 'UTC', CRM_AI_PROVIDER_TEST_BASE: 'http://127.0.0.1:' + AI_PORT,
    CRM_MARKET_URL: 'http://127.0.0.1:' + MCP_PORT + '/yahoo', CRM_NSE_MCP_TIMEOUT_MS: '5000' }) });
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const base = 'http://localhost:' + PORT;
  for (let i = 0; i < 150; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch (e) { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
  return { base, dir, log: () => log, stop: () => new Promise((r) => { if (child.exitCode !== null || child.signalCode !== null) return r(); child.once('exit', r); child.kill(); }) };
}
async function login(base) {
  const r = await fetch(base + '/login', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: signIn.EMAIL, password: signIn.PASSWORD }).toString() });
  const cookie = (r.headers.getSetCookie() || []).map((c) => c.split(';')[0]).find((c) => /^finowise_session=/.test(c));
  const call = async (method, p, body, noCookie) => {
    const res = await fetch(base + p, { method, headers: Object.assign(noCookie ? {} : { Cookie: cookie }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not json */ }
    return { status: res.status, json, text };
  };
  return { get: (p, n) => call('GET', p, null, n), post: (p, b, n) => call('POST', p, b, n), put: (p, b) => call('PUT', p, b) };
}

let failures = 0;
async function step(name, fn) {
  try { const note = await fn(); console.log('ok    ' + name + (note ? '  — ' + note : '')); }
  catch (e) { failures++; console.log('FAIL  ' + name + ' — ' + (e && e.message || e)); }
}

(async () => {
  await new Promise((r) => mcp.listen(MCP_PORT, '127.0.0.1', r));
  await new Promise((r) => ai.listen(AI_PORT, '127.0.0.1', r));
  const srv = await startServer();
  const admin = await login(srv.base);
  const URLS = { liveUrl: 'http://127.0.0.1:' + MCP_PORT + '/live/mcp', histUrl: 'http://127.0.0.1:' + MCP_PORT + '/hist/mcp' };
  try {
    await step('1. the connector saves, and Test Connection lists the tools of each server (not force_gc)', async () => {
      const put = await admin.put('/api/connections/nsemcp', { enabled: true, config: Object.assign({ provider: 'NSE (mcp.nseindia.in)' }, URLS), secrets: {} });
      if (put.status !== 200) throw new Error('save ' + put.status + ' ' + put.text);
      const t = await admin.post('/api/connections/nsemcp/test');
      if (!t.json || !t.json.ok || !/Near real-time \(cash market\): 2 tools/.test(t.json.message) || !/Historical \(bhavcopy\): 2 tools/.test(t.json.message))
        throw new Error(t.text);
      const tl = await admin.get('/api/nse-mcp/tools');
      if (tl.json.servers.hist.tools.some((x) => x.name === 'force_gc')) throw new Error('force_gc listed');
      if (/SEBI Disclaimer/.test(tl.text)) throw new Error('disclaimer left in the descriptions');
      return t.json.message;
    });

    await step('2. a question is answered from NSE’s data, every required argument sent', async () => {
      plan = { server: 'hist', tool: 'get_52_week_high_low', arguments: { symbol: 'ZZRELI' } };
      asks.length = 0;
      const r = await admin.post('/api/nse-mcp/ask', { question: 'How far is ZZRELI from its 52-week high?' });
      if (r.status !== 200 || !r.json.ok) throw new Error(r.status + ' ' + r.text);
      if (!/3111\.5/.test(r.json.text)) throw new Error('answer ' + r.json.text);
      if (r.json.calls.length !== 1 || r.json.calls[0].tool !== 'get_52_week_high_low' || !r.json.calls[0].ok) throw new Error('calls ' + JSON.stringify(r.json.calls));
      const sys = asks[0].system || '';
      if (!/get_52_week_high_low/.test(sys) || !/cm_get_live_indices/.test(sys) || /force_gc/.test(sys)) throw new Error('the tools shown to the model: ' + sys.slice(0, 300));
      plan = { server: 'hist', tool: 'get_stock_history', arguments: { symbol: 'ZZRELI' } };
      await admin.post('/api/nse-mcp/ask', { question: 'ZZRELI history' });
      const call = seen.filter((s) => / get_stock_history /.test(s)).pop() || '';
      if (!/"symbol":"ZZRELI"/.test(call) || !/"months":0/.test(call) || !/"endDate":""/.test(call)) throw new Error('arguments sent: ' + call);
      return 'answer: ' + r.json.text;
    });

    await step('3. force_gc is refused without reaching NSE, and an answer still comes', async () => {
      plan = { server: 'hist', tool: 'force_gc', arguments: {} };
      const r = await admin.post('/api/nse-mcp/ask', { question: 'free some memory' });
      if (seen.some((s) => /force_gc/.test(s))) throw new Error('force_gc reached NSE');
      if (!r.json.ok || r.json.calls[0].ok !== false || !/could not answer/.test(r.json.text)) throw new Error(r.text);
    });

    await step('4. a dropped session is opened again by itself', async () => {
      const before = seen.filter((s) => /^live initialize/.test(s)).length;
      dropSession = true;
      plan = { server: 'live', tool: 'cm_get_equity_stocks', arguments: { limit: 5 } };
      const r = await admin.post('/api/nse-mcp/ask', { question: 'top equity stocks' });
      const after = seen.filter((s) => /^live initialize/.test(s)).length;
      if (!r.json.ok || !r.json.calls[0].ok || after !== before + 1) throw new Error('inits ' + before + '→' + after + ' ' + r.text);
    });

    await step('5. the snapshot’s Nifty 50 and the board’s NSE indices are NSE’s live values', async () => {
      const s = await admin.get('/api/market/snapshot?refresh=1');
      const n = (s.json.items || []).find((x) => x.key === 'nifty');
      if (!n || n.price !== 25441.15 || n.changePct !== -0.09 || !/NSE/.test(n.source) || n.time !== '2026-12-23T09:50:00.000Z' || n.trend !== 'Sideways')
        throw new Error('nifty ' + JSON.stringify(n));
      if (!/^Nifty 50: NSE/.test(s.json.source)) throw new Error('source ' + s.json.source);
      const sx = s.json.items.find((x) => x.key === 'sensex');
      if (sx.source) throw new Error('Sensex came from NSE');
      const b = await admin.get('/api/market/board?refresh=1');
      const ind = b.json.sections.find((x) => x.id === 'indian').items;
      const bank = ind.find((x) => x.symbol === '^NSEBANK'), vix = ind.find((x) => x.symbol === '^INDIAVIX');
      if (!bank || bank.price !== 62819.65 || bank.note !== 'NSE (live)' || !vix || vix.price !== 11.5) throw new Error('board ' + JSON.stringify(ind));
      return 'Nifty 50 ' + n.price + ' (' + n.changePct + '%), Nifty Bank ' + bank.price;
    });

    await step('6. switched off: a question is refused with the reason; the snapshot goes back to its own feed', async () => {
      await admin.put('/api/connections/nsemcp', { enabled: false });
      const r = await admin.post('/api/nse-mcp/ask', { question: 'top gainers today' });
      if (r.status !== 409 || !/not switched on/.test(r.json.message)) throw new Error(r.status + ' ' + r.text);
      const st = await admin.get('/api/nse-mcp/status');
      if (st.json.enabled !== false) throw new Error('status ' + st.text);
      const s = await admin.get('/api/market/snapshot?refresh=1');
      const n = s.json.items.find((x) => x.key === 'nifty');
      if (n.source || /NSE \(live/.test(s.json.source)) throw new Error('still NSE: ' + JSON.stringify(n));
      await admin.put('/api/connections/nsemcp', { enabled: true });
    });

    await step('7. signed out: refused; Test Connection and the tool list are an admin’s', async () => {
      const a = await admin.post('/api/nse-mcp/ask', { question: 'top gainers' }, true);
      const b = await admin.get('/api/nse-mcp/status', true);
      const c = await admin.post('/api/connections/nsemcp/test', null, true);
      if (a.status !== 401 || b.status !== 401 || c.status !== 401) throw new Error([a.status, b.status, c.status].join(' '));
    });
  } finally {
    await srv.stop(); mcp.close(); ai.close();
    if (failures && process.env.ZZ_SRVLOG) console.log(srv.log());
    try { fs.rmSync(srv.dir, { recursive: true, force: true }); } catch (e) { /* temp */ }
    console.log(failures ? '\n' + failures + ' PROBLEM(S)' : '\nALL CLEAN');
    process.exitCode = failures ? 1 : 0;
  }
})();
