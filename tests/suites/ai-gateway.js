/* The AI model gateway: Setup → Connections → AI Model Connections.

   Two stand-in models speak the OpenAI chat format: one is the firm's own
   model (BOSS AI, private), the other a public "Other AI model" provider.
   Both record what they were sent, so the steps below can check what left
   BOSS, not just what the page says:

     - a public provider cannot be made active until it is tested AND its
       privacy terms are verified, and the server stamps who verified;
     - the active model answers; when it fails, the fallback answers and the
       reply says so; both are written to the gateway audit log;
     - personal identifiers are masked before a public provider sees them;
     - API keys are encrypted on disk, never in the clear;
     - switching the model keeps the conversation;
     - only an administrator can see or change any of it, while a colleague
       can still chat. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const {suite} = require('../lib/harness');

const BASE_PORT = Number(process.env.BOSS_PORT || 3000);
const PORT_OWN = BASE_PORT + 341, PORT_PUB = BASE_PORT + 342;
const KEY = 'sk-gateway-test-SECRET-7731';
const seen = {own: [], pub: []};
const fail = {own: false, pub: false};
function model(name, tag){
  return http.createServer((req, res) => {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if(req.url.endsWith('/models')){
        if(tag === 'pub' && req.headers.authorization !== 'Bearer ' + KEY){ res.statusCode = 401; return res.end('{"error":"bad key"}'); }
        return res.end(JSON.stringify({data:[{id:name}]}));
      }
      const j = JSON.parse(body || '{}');
      seen[tag].push(j);
      if(fail[tag]){ res.statusCode = 500; return res.end('{"error":"upstream exploded"}'); }
      res.end(JSON.stringify({choices:[{message:{role:'assistant', content:'ANSWER FROM ' + tag.toUpperCase()}}]}));
    });
  });
}
const own = model('own-model', 'own'), pub = model('pub-model', 'pub');
const api = (t, method, url, body) => t.eval(async ([method, url, body]) => {
  const r = await fetch(url, {method, headers: Object.assign({'Content-Type':'application/json'}, apiHeaders()), body: body ? JSON.stringify(body) : undefined});
  return {status: r.status, json: await r.json().catch(()=>null)};
}, [method, url, body]);
const ask = (t, text) => api(t, 'POST', '/api/ai/chat', {connector:'auto', messages:[{role:'user', content:text}]});

suite(async t => {
  await new Promise(r => own.listen(PORT_OWN, '127.0.0.1', r));
  await new Promise(r => pub.listen(PORT_PUB, '127.0.0.1', r));
  try {
  // Refusals and upstream failures are the point of several steps below.
  t.expectConsole(/status of (403|409|502)/);
  t.section('connecting providers');
  await t.step('the firm’s own model connects and answers through the gateway automatically', async () => {
    await api(t, 'PUT', '/api/connections/bossai', {enabled:true, config:{baseUrl:'http://127.0.0.1:' + PORT_OWN + '/v1', model:'own-model'}});
    const tst = await api(t, 'POST', '/api/connections/bossai/test');
    if(!tst.json.ok) throw new Error(JSON.stringify(tst.json));
    const st = await api(t, 'GET', '/api/ai/status');
    const g = st.json.gateway;
    if(g.mode !== 'automatic' || g.effective !== 'bossai') throw new Error(JSON.stringify(g));
    const r = await ask(t, 'hello');
    if(!r.json.ok || r.json.connector !== 'bossai' || r.json.fallback) throw new Error(JSON.stringify(r.json));
    return 'automatic → ' + g.effective;
  });
  await t.step('a public provider connects, but cannot be made active before its privacy terms are verified', async () => {
    const put = await api(t, 'PUT', '/api/connections/openai', {enabled:true,
      config:{provider:'Other (OpenAI-compatible)', baseUrl:'http://127.0.0.1:' + PORT_PUB + '/v1', model:'pub-model', privacyUrl:'https://example.com/privacy'},
      secrets:{apiKey: KEY}});
    if(put.status !== 200) throw new Error('save ' + put.status);
    const tst = await api(t, 'POST', '/api/connections/openai/test');
    if(!tst.json.ok) throw new Error(JSON.stringify(tst.json));
    if(tst.json.connection.statusDetail !== 'Privacy Requirements Not Verified') throw new Error(tst.json.connection.statusDetail);
    const g = await api(t, 'PUT', '/api/ai/gateway', {active:'openai', fallback:['bossai']});
    if(g.status !== 409 || !/privacy/i.test(g.json.message)) throw new Error(g.status + ' ' + JSON.stringify(g.json));
    const direct = await api(t, 'POST', '/api/ai/chat', {connector:'openai', messages:[{role:'user', content:'x'}]});
    if(direct.status !== 403 || seen.pub.length) throw new Error('an unverified public provider was used: ' + direct.status);
    return 'refused: ' + g.json.message.slice(0, 80);
  });
  await t.step('a public provider over plain http to another host is refused', async () => {
    await api(t, 'PUT', '/api/connections/openai', {config:{baseUrl:'http://api.example.com/v1'}});
    const tst = await api(t, 'POST', '/api/connections/openai/test');
    if(tst.json.ok || !/https/.test(tst.json.message)) throw new Error(JSON.stringify(tst.json));
    await api(t, 'PUT', '/api/connections/openai', {config:{baseUrl:'http://127.0.0.1:' + PORT_PUB + '/v1'}});
    const again = await api(t, 'POST', '/api/connections/openai/test');
    if(!again.json.ok) throw new Error(JSON.stringify(again.json));
    return tst.json.message;
  });
  await t.step('verifying privacy is stamped by the server, then the provider can be made active with a fallback', async () => {
    const v = await api(t, 'PUT', '/api/connections/openai', {config:{privacyVerified:true, privacyNote:'zero retention, test', privacyVerifiedBy:'Somebody Else'}});
    const p = v.json.connection.ai;
    if(!p.ok || p.by === 'Somebody Else' || !p.at) throw new Error(JSON.stringify(p));
    const g = await api(t, 'PUT', '/api/ai/gateway', {active:'openai', fallback:['bossai']});
    if(g.status !== 200 || g.json.gateway.effective !== 'openai' || g.json.gateway.fallback.join() !== 'bossai') throw new Error(JSON.stringify(g.json));
    return 'active openai, fallback bossai; verified by ' + p.by;
  });

  t.section('answering, masking and fallback');
  await t.step('the active model answers, and personal identifiers are masked before it sees them', async () => {
    const r = await ask(t, 'Client PAN ABCDE1234F, mail ravi.k@example.com, mobile 9876543210, Aadhaar 2345 6789 0123, AUM ₹ 12,50,000.');
    if(!r.json.ok || r.json.connector !== 'openai' || r.json.fallback) throw new Error(JSON.stringify(r.json));
    const sent = JSON.stringify(seen.pub[seen.pub.length - 1]);
    ['ABCDE1234F', 'ravi.k@example.com', '9876543210', '2345 6789 0123'].forEach(x => { if(sent.includes(x)) throw new Error(x + ' reached the public provider'); });
    ['[PAN]', '[EMAIL]', '[PHONE]', '[AADHAAR]', '12,50,000'].forEach(x => { if(!sent.includes(x)) throw new Error(x + ' missing from: ' + sent.slice(0, 300)); });
    if(!r.json.redacted || r.json.redacted.PAN !== 1) throw new Error(JSON.stringify(r.json.redacted));
    return 'masked ' + JSON.stringify(r.json.redacted);
  });
  await t.step('when the active model fails, the fallback answers and the reply says so', async () => {
    fail.pub = true;
    const r = await ask(t, 'what is a SIP?');
    if(!r.json.ok || r.json.connector !== 'bossai' || !r.json.fallback || r.json.primary !== 'openai') throw new Error(JSON.stringify(r.json));
    if(!r.json.tried.some(x => x.id === 'openai' && /500/.test(x.why))) throw new Error(JSON.stringify(r.json.tried));
    return 'answered by ' + r.json.connector + ' after ' + r.json.tried.map(x=>x.id).join(',');
  });
  await t.step('when every model fails, BOSS answers itself and lists each model it tried', async () => {
    fail.own = true;
    const r = await ask(t, 'anything');
    fail.own = false;
    if(r.status !== 200 || !r.json.ok || !r.json.builtin || r.json.connector !== 'builtin' || !r.json.text) throw new Error(r.status + ' ' + JSON.stringify(r.json));
    if(r.json.tried.length < 2 || /did not answer|HTTP 5\d\d/.test(JSON.stringify(r.json))) throw new Error('tried: ' + JSON.stringify(r.json));
    return 'built-in answer after ' + r.json.tried.map(x => x.id).join(',');
  });
  await t.step('a disabled active model is skipped at the moment of the call', async () => {
    fail.pub = false;
    await api(t, 'PUT', '/api/connections/openai', {enabled:false});
    const r = await ask(t, 'still there?');
    await api(t, 'PUT', '/api/connections/openai', {enabled:true});
    if(!r.json.ok || r.json.connector !== 'bossai' || !r.json.fallback) throw new Error(JSON.stringify(r.json));
    const back = await ask(t, 'and now?');
    if(back.json.connector !== 'openai') throw new Error('re-enabled provider not used: ' + JSON.stringify(back.json));
    return 'skipped while off, back when on';
  });

  t.section('keys and the audit log');
  await t.step('API keys are encrypted on disk and never sent to the browser', async () => {
    const list = await api(t, 'GET', '/api/connections');
    if(JSON.stringify(list.json).includes(KEY)) throw new Error('the key reached the browser');
    const root = path.join(__dirname, '..', '.work');
    const files = [];
    (function walk(d, depth){ if(depth > 4) return; let es = []; try{ es = fs.readdirSync(d, {withFileTypes:true}); }catch(e){ return; }
      es.forEach(e => { const p = path.join(d, e.name); if(e.isDirectory()) walk(p, depth + 1); else if(e.name === 'connections.json') files.push(p); }); })(root, 0);
    const mine = files.filter(f => { try{ return fs.readFileSync(f, 'utf8').includes('127.0.0.1:' + PORT_PUB); }catch(e){ return false; } });
    if(!mine.length) throw new Error('could not find this server’s connections.json among ' + files.length);
    const text = fs.readFileSync(mine[0], 'utf8');
    if(text.includes(KEY)) throw new Error('the API key is stored in the clear');
    const j = JSON.parse(text);
    if(!j.openai.sealed || j.openai.secrets) throw new Error('not sealed: ' + Object.keys(j.openai));
    if((fs.statSync(mine[0]).mode & 0o077) !== 0) throw new Error('file is readable by others');
    return 'sealed with ' + j.openai.sealed.alg;
  });
  await t.step('the audit log records configuration, privacy, gateway changes, fallbacks and failures — never content', async () => {
    const a = await api(t, 'GET', '/api/ai/gateway/audit?limit=200');
    const ev = a.json.rows.map(r => r.event);
    ['connector.config', 'connector.test', 'privacy.verified', 'gateway.refused', 'gateway.changed', 'ai.fallback', 'ai.request_failed', 'ai.all_failed', 'connector.disabled', 'connector.enabled']
      .forEach(e => { if(!ev.includes(e)) throw new Error(e + ' missing from ' + [...new Set(ev)].join(',')); });
    const blob = JSON.stringify(a.json.rows);
    if(blob.includes(KEY) || blob.includes('ABCDE1234F') || blob.includes('what is a SIP')) throw new Error('content or a key in the audit log');
    const cfg = a.json.rows.find(r => r.event === 'connector.config' && r.connector === 'openai' && (r.secrets||[]).length);
    if(!cfg || !/apiKey \(replaced\)/.test(cfg.secrets.join())) throw new Error(JSON.stringify(cfg));
    return a.json.rows.length + ' rows, ' + new Set(ev).size + ' kinds';
  });

  t.section('the screen');
  await t.step('Setup → Connections shows AI Model Connections with the gateway, providers and audit', async () => {
    await t.eval(() => { navigate('integrations'); });
    await t.page.waitForSelector('#gwProviders', {timeout: 8000});
    const got = await t.eval(() => ({
      titles: [...document.querySelectorAll('.section-title')].map(x=>x.textContent.trim()),
      badge: document.getElementById('gwActiveBadge').textContent,
      rows: [...document.querySelectorAll('#gwProviders tbody tr')].map(r=>r.dataset.gw + ':' + r.cells[6].textContent.trim()),
      active: document.getElementById('gwActive').value, fb0: document.getElementById('gwFb0').value,
      audit: document.querySelectorAll('#gwAudit tbody tr').length,
      other: !!document.querySelector('[onclick="toggleConnector(\'openai\')"]'),
    }));
    if(!got.titles.includes('AI Model Connections')) throw new Error(got.titles.join(' | '));
    if(!/Other AI model/.test(got.badge)) throw new Error(got.badge);
    if(got.active !== 'openai' || got.fb0 !== 'bossai') throw new Error(got.active + '/' + got.fb0);
    if(!got.rows.includes('openai:Answering') || !got.rows.includes('bossai:Fallback 1')) throw new Error(got.rows.join(', '));
    if(got.audit < 5 || !got.other) throw new Error('audit ' + got.audit + ', other card ' + got.other);
    return got.rows.join(', ');
  });
  await t.step('the gateway test button sends a real prompt and reports who answered', async () => {
    await t.eval(() => gwTest('auto'));
    await t.page.waitForFunction(() => { const n = document.getElementById('gwNote'); return n && /Answered by/.test(n.textContent); }, null, {timeout: 8000});
    const note = await t.eval(() => document.getElementById('gwNote').textContent);
    if(!/Other AI model/.test(note)) throw new Error(note);
    return note;
  });
  await t.step('the panel shows the model, each answer says who wrote it, and switching keeps the conversation', async () => {
    await t.eval(async () => { aiTogglePanel(); await aiRefreshStatus(true); aiDrawPanel(); });
    const badge = await t.eval(() => document.getElementById('aiModelBadge').textContent);
    if(!/Other AI model/.test(badge)) throw new Error(badge);
    await t.eval(async () => { document.getElementById('aiInput').value = 'Explain what an ELSS is, zebra-question-one'; await aiSend(); });
    const n0 = seen.pub.length;
    // The administrator changes the active model mid-conversation.
    const g = await api(t, 'PUT', '/api/ai/gateway', {active:'bossai', fallback:['openai']});
    if(g.status !== 200) throw new Error('switch ' + g.status);
    await t.eval(async () => { ai.statusAt = 0; document.getElementById('aiInput').value = 'And how is it taxed?'; await aiSend(); });
    const last = JSON.stringify(seen.own[seen.own.length - 1]);
    if(!last.includes('zebra-question-one')) throw new Error('the earlier turn was not carried to the new model');
    const foot = await t.eval(() => [...document.querySelectorAll('.ai-model-foot')].map(x=>x.textContent));
    if(foot.length < 2 || !/Answered by Other AI model/.test(foot[0]) || !/Answered by BOSS AI/.test(foot[1])) throw new Error(foot.join(' || '));
    if(seen.pub.length !== n0) throw new Error('the old model was still asked');
    const turns = await t.eval(() => ai.turns.length);
    if(turns !== 4) throw new Error(turns + ' turns');
    return foot.join(' || ');
  });
  await t.step('a fallback answer is flagged in the chat', async () => {
    fail.own = true;
    await t.eval(async () => { document.getElementById('aiInput').value = 'One more question about goals'; await aiSend(); });
    fail.own = false;
    const got = await t.eval(() => ({foot: [...document.querySelectorAll('.ai-model-foot')].pop().textContent,
      badge: (document.getElementById('aiFallbackBadge')||{}).textContent || ''}));
    if(!/fallback/.test(got.foot) || !/Other AI model/.test(got.badge)) throw new Error(JSON.stringify(got));
    await t.eval(() => aiCloseP());
    return got.foot;
  });

  t.section('who may change it');
  await t.step('a colleague can chat, but cannot see or change the gateway or a provider', async () => {
    const who = await t.eval(async () => {
      const role = (DB.config.roles||[]).map(r=>r.name||r).find(r=>r && r !== ADMIN_ROLE);
      const now = new Date().toISOString();
      const m = {id: uid('USR'), name: 'Gateway Colleague', email: 'gateway.colleague@finowise.test', role, status: 'Active', designation: 'RM',
        department: 'Sales', team: 'Sales', parentUserId: DB.team[0].id, branch: DB.team[0].branch, scope: 'own', perms: {},
        adminFlags: {useAiAssistant: true}, employeeId: nextEmployeeId(), joinedAt: now, createdAt: now, documents: [], notes: []};
      DB.team.push(m); await save('team');
      const r = await syncMemberAccount(m, {});
      return {email: m.email, password: r.password, ok: r.ok};
    });
    if(!who.ok || !who.password) throw new Error('no account: ' + JSON.stringify(who));
    const login = await fetch(t.url('/login'), {method:'POST', redirect:'manual', headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body: new URLSearchParams({email: who.email, password: who.password}).toString()});
    const cookieOf = r => (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie')]).filter(Boolean).map(c=>c.split(';')[0]).join('; ');
    let cookie = cookieOf(login);
    if(!cookie) throw new Error('could not sign in: ' + login.status);
    // An issued password must be replaced before the API answers.
    const chosen = await fetch(t.url('/api/me/password'), {method:'POST', headers:{Cookie: cookie, 'Content-Type':'application/json'},
      body: JSON.stringify({password:'Gateway#Chosen9', confirm:'Gateway#Chosen9'})});
    if(chosen.status !== 200) throw new Error('could not choose a password: ' + chosen.status + ' ' + await chosen.text());
    cookie = cookieOf(chosen) || cookie;
    const call = async (method, url, body) => { const r = await fetch(t.url(url), {method, headers:{Cookie: cookie, 'Content-Type':'application/json'}, body: body ? JSON.stringify(body) : undefined});
      return {status: r.status, json: await r.json().catch(()=>null)}; };
    const out = {
      gateway: (await call('GET', '/api/ai/gateway')).status,
      change: (await call('PUT', '/api/ai/gateway', {active:'openai'})).status,
      audit: (await call('GET', '/api/ai/gateway/audit')).status,
      test: (await call('POST', '/api/ai/gateway/test', {})).status,
      provider: (await call('PUT', '/api/connections/openai', {config:{privacyVerified:false}})).status,
      status: await call('GET', '/api/ai/status'),
      chat: await call('POST', '/api/ai/chat', {messages:[{role:'user', content:'hello from a colleague'}]}),
    };
    if(out.gateway !== 403 || out.change !== 403 || out.audit !== 403 || out.test !== 403 || out.provider !== 403)
      throw new Error(JSON.stringify({g: out.gateway, c: out.change, a: out.audit, t: out.test, p: out.provider}));
    if(out.status.status !== 200 || out.status.json.gateway.effective !== 'bossai') throw new Error('status ' + out.status.status);
    if(out.chat.status !== 200 || out.chat.json.connector !== 'bossai') throw new Error('chat ' + out.chat.status + ' ' + JSON.stringify(out.chat.json));
    const g = await api(t, 'GET', '/api/ai/gateway');
    if(g.json.gateway.active !== 'bossai') throw new Error('the colleague changed the gateway');
    return 'admin-only routes 403; chat 200 via ' + out.chat.json.connector;
  });
  } finally {
    own.close(); pub.close();
  }
});
