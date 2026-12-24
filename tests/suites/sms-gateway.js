/* SMS SENT FOR REAL THROUGH TWILIO (24-12-2026). Runs its own server, without the browser; Twilio is stood in for.

     1. not ready: no From / Messaging Service, switched off, not tested — each refused with the reason, nothing sent
     2. ready: an SMS goes to Twilio's Messages API with Basic auth (SID:token), To in +91 form, the From set
        (or the Messaging Service instead); Twilio's message id comes back
     3. numbers: 10 digits, 0-prefixed, 91-prefixed, +country all become +E.164; a landline-looking or short number
        is refused before Twilio
     4. Twilio refusing: India not in Geo permissions (21408), a trial account's unverified number (21608) —
        said in plain words
     5. delivery afterwards: undelivered with 30007 is explained as DLT filtering
     5b. Twilio trial switch: every SMS goes as Twilio's sample template name, and the answer says so
     6. the Auth Token never reaches the page; signed out is refused */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');
const signIn = require('../lib/signin');
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(process.env.BOSS_PORT || 3000) + 560;
const TW_PORT = PORT + 1;
const SID = 'AC' + 'a'.repeat(32), TOKEN = 'zz-auth-token-123';

/* ---- Twilio, stood in for ---- */
const got = [];
let refuse = null;
const tw = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
    const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    res.setHeader('Content-Type', 'application/json');
    if (auth !== SID + ':' + TOKEN) { res.statusCode = 401; return res.end(JSON.stringify({ code: 20003, message: 'Authenticate', status: 401 })); }
    let m;
    if (req.method === 'POST' && req.url === '/2010-04-01/Accounts/' + SID + '/Messages.json') {
      const f = Object.fromEntries(new URLSearchParams(body));
      got.push(f);
      if (refuse) { res.statusCode = 400; return res.end(JSON.stringify({ code: refuse, message: 'stand-in refusal', status: 400 })); }
      res.statusCode = 201;
      return res.end(JSON.stringify({ sid: 'SM' + 'b'.repeat(32), status: 'queued', to: f.To, num_segments: '1' }));
    }
    if (req.method === 'GET' && (m = /\/Messages\/(SM[0-9a-f]{32})\.json$/.exec(req.url)))
      return res.end(JSON.stringify({ sid: m[1], status: 'undelivered', to: '+919000000101', error_code: 30007, error_message: 'Carrier violation' }));
    res.statusCode = 404; res.end('{}');
  });
});

let child = null, dir = null;
async function startServer(conn) {
  if (child) await new Promise((r) => { child.once('exit', r); child.kill(); });
  dir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'sms-gw-'));
  const users = path.join(dir, 'users.db');
  if (!fs.existsSync(users)) {
    const run = (a) => execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'user.js')].concat(a), { env: Object.assign({}, process.env, { CRM_USERS_DB: users }), stdio: 'ignore' });
    run(['add', signIn.EMAIL, signIn.PASSWORD]); run(['role', signIn.EMAIL, 'admin']);
  }
  fs.writeFileSync(path.join(dir, 'connections.json'), JSON.stringify({ sms: conn }));
  child = spawn(process.execPath, ['server.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, {
    PORT: String(PORT), CRM_DB_FILE: path.join(dir, 'data.json'), CRM_USERS_DB: users, CRM_CONNECTIONS_FILE: path.join(dir, 'connections.json'),
    CRM_REMINDERS: 'manual', CRM_TWILIO_BASE: 'http://127.0.0.1:' + TW_PORT }) });
  child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
  const base = 'http://localhost:' + PORT;
  for (let i = 0; i < 150; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch (e) { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
  const r = await fetch(base + '/login', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: signIn.EMAIL, password: signIn.PASSWORD }).toString() });
  const cookie = (r.headers.getSetCookie() || []).map((c) => c.split(';')[0]).find((c) => /^finowise_session=/.test(c));
  const call = async (method, p, body, noCookie) => {
    const res = await fetch(base + p, { method, headers: Object.assign(noCookie ? {} : { Cookie: cookie }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not json */ }
    return { status: res.status, json, text };
  };
  return { get: (p, n) => call('GET', p, null, n), post: (p, b, n) => call('POST', p, b, n) };
}
const conn = (cfg, extra) => Object.assign({ enabled: true, status: 'Connected', lastTestOk: true,
  config: Object.assign({ provider: 'Twilio', testUrl: 'https://api.twilio.com/2010-04-01/Accounts/{{username}}.json', authStyle: 'Basic auth', username: SID }, cfg),
  secrets: { password: TOKEN } }, extra || {});

let failures = 0;
async function step(name, fn) {
  try { const note = await fn(); console.log('ok    ' + name + (note ? '  — ' + note : '')); }
  catch (e) { failures++; console.log('FAIL  ' + name + ' — ' + (e && e.message || e)); }
}

(async () => {
  await new Promise((r) => tw.listen(TW_PORT, '127.0.0.1', r));
  try {
    await step('1. not ready: each reason said, nothing sent', async () => {
      const cases = [
        [conn({}), /Say who the SMS comes from/],
        [conn({ smsFrom: 'FLXSMS' }, { enabled: false }), /switched off/],
        [conn({ smsFrom: 'FLXSMS' }, { status: 'Configured — not tested since the last change' }), /has not passed Test Connection/],
        [conn({ smsFrom: 'FLXSMS', provider: 'Other (custom)', testUrl: 'https://example.zz/x' }), /through Twilio/],
      ];
      for (const [c, why] of cases) {
        const a = await startServer(c);
        const st = await a.get('/api/sms/status');
        const s = await a.post('/api/sms/send', { to: '9000000101', body: 'ZZ test' });
        if (st.json.ready || !why.test(st.json.message) || s.json.ok || !why.test(s.json.message)) throw new Error(why + ' ' + st.text + ' ' + s.text);
      }
      if (got.length) throw new Error(got.length + ' reached Twilio');
    });

    let api;
    await step('2. ready: sent to Twilio with Basic auth, +91 number and the From; Messaging Service instead when set', async () => {
      api = await startServer(conn({ smsFrom: 'FLXSMS' }));
      const st = await api.get('/api/sms/status');
      if (!st.json.ready || st.json.from !== 'FLXSMS') throw new Error('status ' + st.text);
      const r = await api.post('/api/sms/send', { to: '9000000101', body: 'Dear ZZ Asha, your meeting is on 24 Dec at 11:00 AM.' });
      if (!r.json.ok || r.json.sid !== 'SM' + 'b'.repeat(32) || r.json.to !== '+919000000101') throw new Error(r.text);
      const f = got.pop();
      if (f.To !== '+919000000101' || f.From !== 'FLXSMS' || f.MessagingServiceSid || !/ZZ Asha/.test(f.Body)) throw new Error(JSON.stringify(f));
      api = await startServer(conn({ smsFrom: 'FLXSMS', messagingServiceSid: 'MG' + 'c'.repeat(32) }));
      await api.post('/api/sms/send', { to: '+919000000102', body: 'ZZ two' });
      const g = got.pop();
      if (g.MessagingServiceSid !== 'MG' + 'c'.repeat(32) || g.From) throw new Error('service ' + JSON.stringify(g));
    });

    await step('3. numbers become +E.164; a number BOSS cannot send to is refused before Twilio', async () => {
      const n0 = got.length;
      for (const [raw, want] of [['09000000103', '+919000000103'], ['91 90000 00104', '+919000000104'], ['+1 (415) 555-0100', '+14155550100']]) {
        const r = await api.post('/api/sms/send', { to: raw, body: 'ZZ' });
        if (!r.json.ok || r.json.to !== want) throw new Error(raw + ' → ' + r.text);
      }
      for (const raw of ['0542-2501234', '12345', '']) {
        const r = await api.post('/api/sms/send', { to: raw, body: 'ZZ' });
        if (r.json.ok || !/not a mobile number/.test(r.json.message)) throw new Error('accepted ' + raw + ' ' + r.text);
      }
      if (got.length !== n0 + 3) throw new Error((got.length - n0) + ' reached Twilio');
    });

    await step('4. Twilio refusing is said in plain words', async () => {
      refuse = 21408;
      const a = await api.post('/api/sms/send', { to: '9000000101', body: 'ZZ' });
      refuse = 21608;
      const b = await api.post('/api/sms/send', { to: '9000000101', body: 'ZZ' });
      refuse = 572006;
      const c = await api.post('/api/sms/send', { to: '9000000101', body: 'ZZ' });
      refuse = null;
      if (c.json.ok || !/trial account can send only/.test(c.json.message)) throw new Error('572006 ' + c.text);
      if (a.json.ok || !/Geo permissions/.test(a.json.message)) throw new Error('21408 ' + a.text);
      if (b.json.ok || !/trial account/.test(b.json.message)) throw new Error('21608 ' + b.text);
    });

    await step('5. delivery afterwards: undelivered 30007 explained as DLT filtering', async () => {
      const r = await api.get('/api/sms/message/SM' + 'b'.repeat(32));
      if (!r.json.ok || r.json.status !== 'undelivered' || r.json.code !== 30007 || !/DLT/.test(r.json.message)) throw new Error(r.text);
    });

    await step('5b. Twilio trial switch: the SMS goes as Twilio\'s appointment-reminder sample, said so', async () => {
      const t = await startServer(conn({ smsFrom: '+14155550100', twilioTrial: true }));
      const st = await t.get('/api/sms/status');
      const r = await t.post('/api/sms/send', { to: '9000000101', body: 'Dear ZZ Asha, your meeting is on 24 Dec.' });
      const f = got.pop();
      if (!st.json.trial || !r.json.ok || !r.json.trial || !/appointment-reminder sample/.test(r.json.sent)) throw new Error(st.text + ' ' + r.text);
      if (f.Body !== 'sms_appointment_reminders' || f.From !== '+14155550100') throw new Error(JSON.stringify(f));
      api = await startServer(conn({ smsFrom: 'FLXSMS', messagingServiceSid: 'MG' + 'c'.repeat(32) }));
    });

    await step('6. the Auth Token never reaches the page; signed out is refused', async () => {
      const c = await api.get('/api/connections');
      if (c.text.indexOf(TOKEN) >= 0) throw new Error('token in /api/connections');
      const s = await api.get('/api/sms/status');
      if (s.text.indexOf(TOKEN) >= 0) throw new Error('token in status');
      const a = await api.post('/api/sms/send', { to: '9000000101', body: 'ZZ' }, true);
      const b = await api.get('/api/sms/status', true);
      if (a.status !== 401 || b.status !== 401) throw new Error(a.status + ' ' + b.status);
    });
  } finally {
    if (child) await new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill(); });
    tw.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* temp */ }
    console.log(failures ? '\n' + failures + ' PROBLEM(S)' : '\nALL CLEAN');
    process.exitCode = failures ? 1 : 0;
  }
})();
