/* RIA ASSISTANT — THE PLANNER AGENT (26-12-2026). Its own server, the real LEXI service, an AI model and Twilio stood
   in for; synthetic records only (ZZ names, 9000000xxx mobiles).

     1. "Schedule a warm up meeting with ZZ Meera Lead … and SMS her the invitation": the model chooses the steps
        (find the lead → prepare the meeting → schedule it); the run stops for Approve before anything is saved or sent
     2. approved: the meeting is saved for the lead, the invitation SMS goes through Twilio in the template's words, both
        are on the lead's history, and the answer gives the meeting id BOSS returned
     3. "send an sms to ZZ Ravi Client …": prepared, approved, sent, and on the client's communications
     4. rejected: nothing is sent
     5. the model never sees a full mobile number; the assistant is listed among the agents */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');
const signIn = require('../lib/signin');
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(process.env.BOSS_PORT || 3000) + 580;
const AI_PORT = PORT + 1, TW_PORT = PORT + 2;
const SID = 'AC' + 'a'.repeat(32), TOKEN = 'zz-auth-token-123';
const DAY = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);

/* ---- Twilio, stood in for ---- */
const texts = [];
const tw = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    const f = Object.fromEntries(new URLSearchParams(body)); texts.push(f);
    res.statusCode = 201; res.end(JSON.stringify({ sid: 'SM' + String(texts.length).padStart(32, '0'), status: 'queued', to: f.To, num_segments: '1' }));
  });
});

/* ---- the AI model, stood in for: it plans from what the prompt says has been done ---- */
const prompts = [];
const ai = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
    const j = JSON.parse(body);
    const p = j.messages[j.messages.length - 1].content;
    prompts.push((j.system || '') + '\n' + p);
    const steps = (/Steps so far:\n([\s\S]*?)\n\nFacts found/.exec(p) || [])[1] || '';
    const did = (tool) => new RegExp(tool.replace('.', '\\.') + ' done').test(steps);
    let out;
    if (/Request: Schedule a warm up meeting/.test(p)) {
      out = !did('boss.resolve_lead') ? { call: 'boss.resolve_lead', args: { name: 'ZZ Meera Lead' }, why: 'find the lead' }
        : !did('boss.meeting_prepare') ? { call: 'boss.meeting_prepare', args: { date: DAY, time: '11 am', meetingType: 'Warm Up Meeting', sendSms: true } }
        : !did('boss.meeting_schedule') ? { call: 'boss.meeting_schedule', args: {} }
        : { answer: 'Scheduled ' + ((/"id": ?"(MTG-[A-Z0-9]+)"/.exec(p) || [])[1] || '?') + ' with ZZ Meera Lead; the invitation SMS was accepted.' };
    } else if (/Request: send an sms to ZZ Ravi/.test(p)) {
      out = !did('boss.resolve_client') ? { call: 'boss.resolve_client', args: { name: 'ZZ Ravi Client' } }
        : !did('boss.sms_prepare') ? { call: 'boss.sms_prepare', args: { body: 'Dear ZZ Ravi, your documents are ready.' } }
        : !did('boss.sms_send') ? { call: 'boss.sms_send' }
        : { answer: 'Sent.' };
    } else out = { answer: 'not scripted' };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(out) }] }));
  });
});

let child = null, dir = null;
async function startServer() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lexi-planner-'));
  const users = path.join(dir, 'users.db');
  const run = (a) => execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'user.js')].concat(a), { env: Object.assign({}, process.env, { CRM_USERS_DB: users }), stdio: 'ignore' });
  run(['add', signIn.EMAIL, signIn.PASSWORD]); run(['role', signIn.EMAIL, 'admin']);
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({
    leads: JSON.stringify([{ id: 'LEAD-ZZ1', firstName: 'ZZ Meera', lastName: 'Lead', mobile: '9000000301', email: '', status: 'warmUpCallScheduled', createdAt: now }]),
    clients: JSON.stringify([{ id: 'CMS-ZZ1', cmsName: 'ZZ Ravi Client', mobile: '9000000302', email: 'zz.ravi@zz.test', createdAt: now }]),
    config: JSON.stringify({ company: { name: 'ZZ Wealth' }, mailTemplates: { meetingInviteSms: { body: 'Dear {Name}, your meeting with {FirmName} is on {Date} at {Time}.' } } }),
  }));
  fs.writeFileSync(path.join(dir, 'connections.json'), JSON.stringify({
    claude: { enabled: true, status: 'Connected', lastTestOk: true, config: { model: 'claude-test-model', privacyVerified: true, privacyVerifiedBy: 'test', privacyVerifiedAt: now }, secrets: { apiKey: 'zz-claude-key' } },
    sms: { enabled: true, status: 'Connected', lastTestOk: true, config: { provider: 'Twilio', testUrl: 'https://api.twilio.com/2010-04-01/Accounts/{{username}}.json', authStyle: 'Basic auth', username: SID, smsFrom: 'ZZWLTH' }, secrets: { password: TOKEN } },
  }));
  let log = '';
  child = spawn(process.execPath, ['server.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, {
    PORT: String(PORT), CRM_DB_FILE: path.join(dir, 'data.json'), CRM_USERS_DB: users, CRM_CONNECTIONS_FILE: path.join(dir, 'connections.json'),
    CRM_REMINDERS: 'manual', CRM_AI_PROVIDER_TEST_BASE: 'http://127.0.0.1:' + AI_PORT, CRM_TWILIO_BASE: 'http://127.0.0.1:' + TW_PORT }) });
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const base = 'http://localhost:' + PORT;
  for (let i = 0; i < 150; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch (e) { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
  const r = await fetch(base + '/login', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: signIn.EMAIL, password: signIn.PASSWORD }).toString() });
  const cookie = (r.headers.getSetCookie() || []).map((c) => c.split(';')[0]).find((c) => /^finowise_session=/.test(c));
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: Object.assign({ Cookie: cookie }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not json */ }
    return { status: res.status, json, text };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), log: () => log,
    list: async (key) => { const x = await call('GET', '/api/storage/' + key); try { return JSON.parse((x.json || {}).value || '[]'); } catch (e) { return []; } } };
}

let failures = 0;
async function step(name, fn) {
  try { const note = await fn(); console.log('ok    ' + name + (note ? '  — ' + note : '')); }
  catch (e) { failures++; console.log('FAIL  ' + name + ' — ' + (e && e.message || e)); }
}

(async () => {
  await new Promise((r) => ai.listen(AI_PORT, '127.0.0.1', r));
  await new Promise((r) => tw.listen(TW_PORT, '127.0.0.1', r));
  let api;
  try {
    api = await startServer();
    let runId;
    await step('1. the model plans: find the lead, prepare, schedule — and it stops for Approve', async () => {
      const r = await api.post('/api/lexi/run', { message: 'Schedule a warm up meeting with ZZ Meera Lead on ' + DAY + ' at 11 am and SMS her the invitation' });
      if (r.status !== 200) throw new Error(r.status + ' ' + r.text.slice(0, 300) + '\n' + api.log().slice(-1500));
      const run = r.json;
      if (run.agent.id !== 'assistant' || run.status !== 'needs_approval' || run.pending.tool !== 'boss.meeting_schedule') throw new Error(JSON.stringify({ a: run.agent, s: run.status, p: run.pending, steps: run.steps, ans: run.answer }));
      const tools = run.steps.map((s) => s.tool + ':' + s.status).join(' ');
      if (tools !== 'boss.resolve_lead:done boss.meeting_prepare:done boss.meeting_schedule:awaiting_approval') throw new Error(tools);
      const pv = JSON.stringify(run.pending.preview);
      if (!/ZZ Meera Lead/.test(pv) || !/11:00 AM/.test(pv) || !/xxxxxx0301: Dear ZZ Meera Lead, your meeting with ZZ Wealth is on/.test(pv)) throw new Error(pv);
      if ((await api.list('meetings')).length || texts.length) throw new Error('something happened before approval');
      runId = run.id;
      return tools;
    });

    await step('2. approved: meeting saved for the lead, invitation SMS sent in the template\'s words, both on the history', async () => {
      const r = await api.post('/api/lexi/runs/' + runId + '/approve', { decision: 'approve' });
      const run = r.json;
      if (run.status !== 'done') throw new Error(JSON.stringify({ s: run.status, ans: run.answer, steps: run.steps }));
      const m = (await api.list('meetings'))[0];
      if (!m || m.linkedRecordId !== 'LEAD-ZZ1' || m.scheduledDate !== DAY || m.scheduledTime !== '11:00' || m.via !== 'LEXI' || m.meetingType !== 'Warm Up Meeting') throw new Error(JSON.stringify(m));
      if (texts.length !== 1 || texts[0].To !== '+919000000301' || texts[0].From !== 'ZZWLTH' || !/^Dear ZZ Meera Lead, your meeting with ZZ Wealth is on \d+ [A-Z][a-z]{2} \d{4} at 11:00 AM\.$/.test(texts[0].Body)) throw new Error(JSON.stringify(texts));
      const hist = (await api.list('auditLog')).filter((a) => a.recordId === 'LEAD-ZZ1').map((a) => a.action);
      if (!hist.includes('Meeting Scheduled (LEXI)') || !hist.includes('Meeting Invitation SMS — Sent (LEXI)')) throw new Error(JSON.stringify(hist));
      if (run.answer.narrative.indexOf(m.id) < 0 || run.answer.text.indexOf(m.id) < 0) throw new Error(JSON.stringify(run.answer));
      return run.answer.narrative;
    });

    await step('3. an SMS to a client: prepared, approved, sent, on the client\'s communications', async () => {
      const a = (await api.post('/api/lexi/run', { message: 'send an sms to ZZ Ravi Client that his documents are ready' })).json;
      if (a.status !== 'needs_approval' || a.pending.tool !== 'boss.sms_send' || !/xxxxxx0302/.test(JSON.stringify(a.pending.preview))) throw new Error(JSON.stringify({ s: a.status, p: a.pending, ans: a.answer, steps: a.steps }));
      const b = (await api.post('/api/lexi/runs/' + a.id + '/approve', { decision: 'approve' })).json;
      if (b.status !== 'done' || texts.length !== 2 || texts[1].To !== '+919000000302' || texts[1].Body !== 'Dear ZZ Ravi, your documents are ready.') throw new Error(JSON.stringify({ s: b.status, texts }));
      const com = (await api.list('communications')).find((c) => c.clientId === 'CMS-ZZ1');
      if (!com || com.channel !== 'SMS' || com.status !== 'Sent' || com.via !== 'LEXI') throw new Error(JSON.stringify(com));
    });

    await step('4. rejected: nothing is sent', async () => {
      const a = (await api.post('/api/lexi/run', { message: 'send an sms to ZZ Ravi Client that his documents are ready' })).json;
      const b = (await api.post('/api/lexi/runs/' + a.id + '/approve', { decision: 'reject' })).json;
      if (texts.length !== 2 || !/Not carried out/.test(b.answer.text)) throw new Error(JSON.stringify({ texts: texts.length, ans: b.answer }));
    });

    await step('5. the model never sees a full mobile number; the assistant is listed', async () => {
      const leak = prompts.filter((p) => /9000000301|9000000302/.test(p));
      if (leak.length) throw new Error('a prompt carried a mobile: ' + leak[0].slice(0, 300));
      if (!prompts.some((p) => /boss\.meeting_schedule — Schedule the meeting in BOSS \[L4: runs only after/.test(p))) throw new Error('tools not described');
      const st = (await api.get('/api/lexi/status')).json;
      if (!st.agents.some((x) => x.id === 'assistant')) throw new Error(JSON.stringify(st.agents.map((x) => x.id)));
      return prompts.length + ' planning turns';
    });
  } finally {
    if (child) await new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill(); });
    ai.close(); tw.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* temp */ }
    console.log(failures ? '\n' + failures + ' PROBLEM(S)' : '\nALL CLEAN');
    process.exitCode = failures ? 1 : 0;
  }
})();
