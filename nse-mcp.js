'use strict';
/* NSE MARKET DATA THROUGH NSE'S OWN MCP SERVERS (23-12-2026).

   Asked: "NSE has launched its own MCP servers … integrate NSE MCP so that I get the data from it, add this in my
   Setup connector" — and "market snapshot comes from here".

   NSE runs two public MCP servers (Model Context Protocol, JSON-RPC over HTTPS, no key):
     live        https://mcp.nseindia.in/cmmkt/mcp         cash-market live data: index values (every minute),
                                                           stock quotes, gainers / losers, market wrap, open / closing bell
     historical  https://mcp.nseindia.in/bhavcopy/cm/mcp   official bhavcopy history: OHLCV for ~5000 stocks, 52-week
                                                           high / low, moving averages, volume, volatility, index history,
                                                           index valuation (P/E, P/B), breadth, corporate actions

   What BOSS does with them:
     - Setup › Integrations & API › Connections › Market Data › "NSE Market Data (MCP)": the two addresses (filled in),
       switched on, Test Connection lists the tools each serves; a "Try a question" box answers from them.
     - BOSS AI / RIA AI: a market question ("stocks near their 52-week high", "Reliance over 5 years", "top gainers
       today", "@nse …") is answered from NSE's data. The model connected in Setup reads NSE's tool list, picks the
       tools, BOSS's server calls them and hands back the results, and the model writes the answer — with any model
       (Claude, Gemini, OpenAI-compatible, BOSS AI), as none of them is asked to speak MCP itself. Only the question
       and NSE's public figures go to the model: no client data.
     - Market Snapshot and the Markets board: Nifty 50 (and on the board Nifty Bank, Nifty IT and India VIX) are NSE's
       own live values. Sensex is a BSE index and gold, silver and crude trade on MCX, which NSE's cash-market server
       does not serve: those stay on the feed they had.

   NSE's tools say on every answer: for education and research only, not investment advice. */
const http = require('http');
const https = require('https');

const DEFAULTS = {
  liveUrl: 'https://mcp.nseindia.in/cmmkt/mcp',
  histUrl: 'https://mcp.nseindia.in/bhavcopy/cm/mcp',
};
const SERVERS = [
  { id: 'live', name: 'Near real-time (cash market)', cfg: 'liveUrl' },
  { id: 'hist', name: 'Historical (bhavcopy)', cfg: 'histUrl' },
];
/* Tools no question may make BOSS call: housekeeping of NSE's own server. */
const NEVER = new Set(['force_gc']);
const PROTOCOL = '2025-06-18';
const MAX_RESULT = 400000;

function install(o) {
  const { app, checkApiKey, signedInUser, conn, aiRoute, chatAllowed, isAdmin } = o;
  const TIMEOUT = Number(process.env.CRM_NSE_MCP_TIMEOUT_MS) || 30000;

  function conf() {
    const c = conn() || {};
    const k = c.config || {};
    const url = (key) => String(k[key] || DEFAULTS[key]).trim();
    return { enabled: !!c.enabled, tested: !!c.lastTestOk, token: String((c.secrets || {}).token || ''),
      urls: { live: url('liveUrl'), hist: url('histUrl') } };
  }
  function urlOk(u) {
    try {
      const x = new URL(u);
      if (x.protocol === 'https:') return true;
      return x.protocol === 'http:' && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(x.hostname);   // a local relay or a test
    } catch (e) { return false; }
  }

  /* ---- one JSON-RPC request; the answer comes as JSON or as an event stream ---- */
  const sessions = {};          // url → { sid, at }
  function post(url, body, token, sid) {
    return new Promise((resolve, reject) => {
      const u = new URL(url);
      const lib = u.protocol === 'http:' ? http : https;
      const data = JSON.stringify(body);
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': PROTOCOL, 'Content-Length': Buffer.byteLength(data), 'User-Agent': 'BOSS-CRM' };
      if (token) headers.Authorization = 'Bearer ' + token;
      if (sid) headers['Mcp-Session-Id'] = sid;
      const req = lib.request(u, { method: 'POST', headers, timeout: TIMEOUT }, (res) => {
        const chunks = []; let size = 0;
        res.on('data', (d) => { size += d.length; if (size > MAX_RESULT * 3) { req.destroy(new Error('NSE sent more than BOSS reads')); return; } chunks.push(d); });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const type = String(res.headers['content-type'] || '');
          let msgs = [];
          if (/event-stream/.test(type)) {
            text.split(/\r?\n\r?\n/).forEach((ev) => {
              const d = ev.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
              if (d) { try { msgs.push(JSON.parse(d)); } catch (e) { /* a keep-alive */ } }
            });
          } else if (text.trim()) { try { const j = JSON.parse(text); msgs = Array.isArray(j) ? j : [j]; } catch (e) { /* not json */ } }
          resolve({ status: res.statusCode, sid: res.headers['mcp-session-id'] || '', msgs, text });
        });
      });
      req.on('timeout', () => req.destroy(new Error('NSE did not answer in ' + Math.round(TIMEOUT / 1000) + ' s')));
      req.on('error', reject);
      req.write(data); req.end();
    });
  }
  let seq = 0;
  async function init(url, token) {
    const r = await post(url, { jsonrpc: '2.0', id: ++seq, method: 'initialize',
      params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'BOSS CRM', version: '1.0' } } }, token, '');
    const m = r.msgs.find((x) => x && (x.result || x.error));
    if (r.status === 401 || r.status === 403) throw new Error('NSE refused the connection (' + r.status + ')' + (token ? '' : ' — it may want a token now'));
    if (r.status >= 300 || !m || m.error) throw new Error('NSE did not start a session (' + r.status + (m && m.error ? ' — ' + m.error.message : '') + ')');
    sessions[url] = { sid: r.sid, at: Date.now(), info: m.result.serverInfo || {}, instructions: String(m.result.instructions || '') };
    await post(url, { jsonrpc: '2.0', method: 'notifications/initialized' }, token, r.sid).catch(() => {});
    return sessions[url];
  }
  async function rpc(server, method, params) {
    const k = conf();
    const url = k.urls[server];
    if (!url || !urlOk(url)) throw new Error('The ' + server + ' NSE address is not an https:// address.');
    for (let attempt = 0; attempt < 2; attempt++) {
      let s = sessions[url];
      if (!s || Date.now() - s.at > 30 * 60000) s = await init(url, k.token);
      const r = await post(url, { jsonrpc: '2.0', id: ++seq, method, params: params || {} }, k.token, s.sid);
      /* a session the server has dropped: a fresh one, once */
      if ((r.status === 404 || r.status === 400) && attempt === 0 && s.sid) { delete sessions[url]; continue; }
      if (r.status === 401 || r.status === 403) throw new Error('NSE refused the request (' + r.status + ')');
      const m = r.msgs.find((x) => x && (x.result !== undefined || x.error));
      if (!m) throw new Error('NSE answered ' + r.status + ' with nothing BOSS could read');
      if (m.error) throw new Error('NSE: ' + (m.error.message || 'error ' + m.error.code));
      return m.result;
    }
    throw new Error('NSE did not keep the session');
  }

  /* ---- tools ---- */
  const toolCache = {};         // server → { at, url, tools }
  async function tools(server, fresh) {
    const url = conf().urls[server];
    const c = toolCache[server];
    if (!fresh && c && c.url === url && Date.now() - c.at < 60 * 60000) return c.tools;
    const list = [];
    let cursor;
    for (let page = 0; page < 10; page++) {
      const r = await rpc(server, 'tools/list', cursor ? { cursor } : {});
      (r.tools || []).forEach((t) => { if (t && t.name && !NEVER.has(t.name)) list.push(t); });
      if (!r.nextCursor) break;
      cursor = r.nextCursor;
    }
    toolCache[server] = { at: Date.now(), url, tools: list };
    return list;
  }
  async function call(server, name, args) {
    if (NEVER.has(name)) throw new Error(name + ' is not called by BOSS.');
    const known = await tools(server);
    const t = known.find((x) => x.name === name);
    if (!t) throw new Error('NSE’s ' + server + ' server has no tool called ' + name);
    /* NSE's tools want every listed argument present: missing ones go as their "default" value */
    const a = Object.assign({}, args || {});
    const props = (t.inputSchema && t.inputSchema.properties) || {};
    ((t.inputSchema && t.inputSchema.required) || []).forEach((k) => {
      if (a[k] !== undefined) return;
      const p = props[k] || {};
      a[k] = p.type === 'integer' || p.type === 'number' ? 0 : p.type === 'array' ? [] : p.type === 'boolean' ? false : '';
    });
    const r = await rpc(server, 'tools/call', { name, arguments: a });
    const text = (r.content || []).filter((x) => x && x.type === 'text').map((x) => x.text).join('\n').slice(0, MAX_RESULT);
    let json = r.structuredContent || null;
    if (!json) { try { json = JSON.parse(text); } catch (e) { json = null; } }
    return { ok: !r.isError, text, json, args: a };
  }

  /* ---- live index values, for the Market Snapshot and the Markets board (a minute's cache) ---- */
  let idxCache = null;
  function on() { const k = conf(); return k.enabled; }
  async function liveIndices() {
    if (idxCache && Date.now() - idxCache.at < 60000) return idxCache.value;
    const r = await call('live', 'cm_get_live_indices', { group: 'all', nameFilter: '' });
    const groups = (r.json && r.json.indices) || {};
    const map = {};
    Object.keys(groups).forEach((g) => (groups[g] || []).forEach((x) => { if (x && x.indexName) map[String(x.indexName).toUpperCase()] = x; }));
    if (!Object.keys(map).length) throw new Error('NSE sent no index values');
    const value = { map, nseTimestamp: (r.json && r.json.nseTimestamp) || '' };
    idxCache = { at: Date.now(), value };
    return value;
  }
  /* "23-Dec-2026 15:20" (IST) → ISO */
  function istIso(s) {
    const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(s || ''));
    if (!m) return '';
    const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase());
    if (mon < 0) return '';
    return new Date(Date.UTC(+m[3], mon, +m[1], +m[4], +m[5], +(m[6] || 0)) - 330 * 60000).toISOString();
  }
  async function indexQuote(name) {
    const v = await liveIndices();
    const x = v.map[String(name).toUpperCase()];
    if (!x) return null;
    const num = (n) => (n == null || n === '' || !isFinite(Number(n)) ? null : Number(n));
    return { price: num(x.last), prevClose: num(x.previousClose), change: num(x.change), changePct: num(x.percChange),
      time: istIso(x.timeVal) || istIso(v.nseTimestamp), source: 'NSE (live, via NSE MCP)' };
  }

  /* ---- a question answered from NSE's tools, by whichever model is connected ---- */
  function toolsBlock(lists) {
    return SERVERS.map((s) => '## server "' + s.id + '" — ' + s.name + '\n' + (lists[s.id] || []).map((t) => {
      const props = (t.inputSchema && t.inputSchema.properties) || {};
      const args = Object.keys(props).map((k) => k + ' (' + (props[k].type || 'any') + (props[k].description ? ': ' + String(props[k].description).replace(/\s+/g, ' ').slice(0, 140) : '') + ')');
      const d = String(t.description || '').replace(/SEBI Disclaimer:.*$/s, '').replace(/\s+/g, ' ').trim().slice(0, 420);
      return '- ' + t.name + ': ' + d + (args.length ? '\n  args: ' + args.join('; ') : '');
    }).join('\n')).join('\n\n');
  }
  function firstJson(text) {
    const s = String(text || '');
    const a = s.indexOf('{');
    if (a < 0) return null;
    for (let b = s.lastIndexOf('}'); b > a; b = s.lastIndexOf('}', b - 1)) {
      try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { /* shorter */ }
    }
    return null;
  }
  const routeP = (opts) => new Promise((resolve) => aiRoute(opts, resolve));
  async function ask(req, question, history) {
    const lists = {};
    for (const s of SERVERS) {
      try { lists[s.id] = await tools(s.id); } catch (e) { lists[s.id] = []; }
    }
    if (!lists.live.length && !lists.hist.length) return { ok: false, status: 502, message: 'NSE’s MCP servers could not be reached.' };
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const system = [
      'You answer questions about the Indian stock market from NSE\u2019s own data, reached through the tools below. Today is ' + today + ' (India).',
      'Reply with ONE JSON object and nothing else:',
      '  {"call": {"server": "live" | "hist", "tool": "<tool name>", "arguments": {…}}}   to get data, or',
      '  {"answer": "<the answer in Markdown>"}   once you have what you need.',
      'Call at most 5 tools. Prefer one well-chosen tool. Dates are yyyy-MM-dd. NSE symbols are upper case (look one up when unsure).',
      'For a question across many stocks, use a tool that returns many at once (e.g. live equity stocks with limit 500) rather than one call per stock.',
      'Answer only from the tool results: give the figures, the date or time they are for, and say plainly when the data cannot answer. Keep it short; use a table for lists.',
      'End with: "Source: NSE (via NSE MCP). For education and research only — not investment advice."',
      '', 'TOOLS', toolsBlock(lists),
    ].join('\n');
    const messages = (Array.isArray(history) ? history.slice(-6) : []).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 4000) }))
      .concat([{ role: 'user', content: String(question) }]);
    const calls = [];
    for (let step = 0; step < 7; step++) {
      const last = step === 6 || calls.length >= 5;
      const r = await routeP({ connector: 'auto', system: last ? system + '\n\nNo more tool calls: answer now from the results you have.' : system,
        messages, maxTokens: 1800, temperature: 0.1, req, source: 'nse', task: 'chat', feature: 'chat' });
      if (!r.ok) return { ok: false, status: r.status || 502, message: r.message || 'No AI model could answer.', calls };
      const j = firstJson(r.text);
      const c = j && j.call;
      if (!c || last) {
        const text = j && typeof j.answer === 'string' ? j.answer : (j && c ? 'NSE’s data was read, but no answer was written. Ask again more narrowly.' : String(r.text || '').trim());
        return { ok: true, text, calls, connector: r.connector, name: r.name };
      }
      const server = c.server === 'hist' ? 'hist' : 'live';
      let result;
      try {
        const out = await call(server, String(c.tool || ''), c.arguments && typeof c.arguments === 'object' ? c.arguments : {});
        calls.push({ server, tool: c.tool, arguments: out.args, ok: out.ok });
        result = (out.ok ? '' : 'THE TOOL REPORTED AN ERROR: ') + out.text;
      } catch (e) {
        calls.push({ server, tool: c.tool, arguments: c.arguments || {}, ok: false });
        result = 'THE CALL FAILED: ' + ((e && e.message) || e);
      }
      if (result.length > 24000) result = result.slice(0, 24000) + '\n… (cut: ' + result.length + ' characters in all — ask for fewer rows if more are needed)';
      messages.push({ role: 'assistant', content: JSON.stringify({ call: { server, tool: c.tool, arguments: c.arguments || {} } }) });
      messages.push({ role: 'user', content: 'RESULT of ' + c.tool + ':\n' + result });
    }
    return { ok: false, status: 502, message: 'No answer came after several tool calls.', calls };
  }

  /* ---- the connector's test (Setup › Connections), and the routes ---- */
  async function test() {
    const k = conf();
    const parts = [];
    let ok = true;
    for (const s of SERVERS) {
      try {
        delete sessions[k.urls[s.id]];
        const list = await tools(s.id, true);
        const info = (sessions[k.urls[s.id]] || {}).info || {};
        parts.push(s.name + ': ' + list.length + ' tools' + (info.name ? ' (' + info.name + ')' : ''));
      } catch (e) { ok = false; parts.push(s.name + ': ' + ((e && e.message) || e)); }
    }
    return { ok, message: parts.join(' · ') };
  }

  const askCount = new Map();   // per person: 30 questions in 10 minutes
  function tooMany(key) {
    const now = Date.now(), l = (askCount.get(key) || []).filter((t) => now - t < 600000);
    l.push(now); askCount.set(key, l);
    return l.length > 30;
  }
  app.get('/api/nse-mcp/status', checkApiKey, (req, res) => {
    if (!signedInUser(req)) return res.status(401).json({ ok: false });
    const k = conf();
    res.json({ ok: true, enabled: k.enabled, tested: k.tested });
  });
  app.get('/api/nse-mcp/tools', checkApiKey, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ ok: false, message: 'Admins only.' });
    const out = {};
    for (const s of SERVERS) {
      try { out[s.id] = { name: s.name, tools: (await tools(s.id)).map((t) => ({ name: t.name, description: String(t.description || '').replace(/SEBI Disclaimer:.*$/s, '').trim().slice(0, 400) })) }; }
      catch (e) { out[s.id] = { name: s.name, error: (e && e.message) || String(e) }; }
    }
    res.json({ ok: true, servers: out });
  });
  app.post('/api/nse-mcp/ask', checkApiKey, async (req, res) => {
    const user = signedInUser(req);
    if (!user) return res.status(401).json({ ok: false, message: 'Sign in first.' });
    const k = conf();
    if (!k.enabled) return res.status(409).json({ ok: false, reason: 'off', message: 'NSE Market Data (MCP) is not switched on (Setup › Integrations & API › Connections › Market Data).' });
    const allowed = chatAllowed(req);
    if (!allowed.ok) return res.status(403).json({ ok: false, reason: 'feature', message: allowed.why });
    const q = String((req.body || {}).question || '').trim().slice(0, 1500);
    if (!q) return res.status(400).json({ ok: false, message: 'There is nothing to ask.' });
    if (tooMany(String(user.email || user.id || ''))) return res.status(429).json({ ok: false, message: 'That is a lot of NSE questions in a few minutes — wait a little and ask again.' });
    try {
      const r = await ask(req, q, (req.body || {}).history);
      console.log('[nse-mcp] ask ' + (r.ok ? 'ok' : 'failed') + ' calls=' + (r.calls || []).map((c) => c.server + ':' + c.tool + (c.ok ? '' : '!')).join(','));
      if (!r.ok) return res.status(r.status || 502).json(r);
      res.json(r);
    } catch (e) { res.status(502).json({ ok: false, message: (e && e.message) || String(e) }); }
  });

  return { test, on, indexQuote, ask, call, tools, conf, DEFAULTS };
}

module.exports = { install, DEFAULTS, NEVER };
