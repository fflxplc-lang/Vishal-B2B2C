/* LEXI — THE AGENTS. The Node half (lexi/ is the Python orchestrator,
   public/lexi-agents.js the page).

   The Python service plans and calculates; it never touches BOSS. This file:

   1. WHO MAY ASK, AND WHICH AGENTS THEY GET. A signed-in person with "Use
      the RIA AI Assistant" (or an administrator). The agents sent to the
      orchestrator are only those switched on in Setup › AI Management and
      open to this person's role (Administrators, Employees, Partner staff,
      Partner L1–L7), with their tools, models, instructions and limits.

   2. EVERY TOOL RUNS HERE, AS THAT PERSON. Client lists, portfolios,
      business figures, tasks and the team are read through access.js and
      RIA's own scoped readers — what the person can see in BOSS, nothing
      more. A tool the agent does not have, or that is switched off or
      closed to the role, or above the agent's level, is refused here
      whatever the orchestrator asks for.

   3. APPROVALS. A tool at level 3 or above (prepare / execute / sensitive)
      runs only with an approval this process issued itself, for that run,
      that step and that tool, once. Who may approve is the rule set in
      Setup: the person who asked, their reporting manager, an advisor who
      may approve allocations, or an administrator.

   4. MODELS. A model request goes through the AI gateway (aiRoute), trying
      the agent's own models first. The model only words an answer from the
      facts already calculated; it never decides a figure.

   5. HISTORY. The orchestrator keeps every run; this file keeps the
      approvals ledger and an audit line per run, approval and action in
      lexi-audit.log. */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

let CATALOG = { tools: [], agents: [], levels: {}, approvers: {} };
try { CATALOG = require('./lexi/catalog.json'); } catch (e) { /* reported at start */ }
const TOOL = Object.fromEntries((CATALOG.tools || []).map((t) => [t.id, t]));

/* The modules a question can name, by what people call them. */
const MODULES = [
  { key: 'LMS', label: 'Leads (LMS)', words: ['lms', 'lead', 'leads', 'lead management'] },
  { key: 'CMS', label: 'Clients (CMS)', words: ['cms', 'client', 'clients', 'client management', 'client master'] },
  { key: 'RMS', label: 'Reviews (RMS)', words: ['rms', 'review', 'reviews'] },
  { key: 'DST', label: 'Tasks (DST)', words: ['dst', 'task', 'tasks', 'daily tasks'] },
  { key: 'Queries', label: 'Queries', words: ['queries', 'query'] },
  { key: 'Recommendations', label: 'Recommendations', words: ['recommendation', 'recommendations', 'blueprint'] },
  { key: 'Meetings', label: 'Meetings', words: ['meeting', 'meetings'] },
  { key: 'Calls', label: 'Calls', words: ['call', 'calls', 'call entries'] },
  { key: 'Business', label: 'Business', words: ['business', 'business entries', 'sales'] },
  { key: 'Transactions', label: 'Transactions', words: ['transaction', 'transactions'] },
  { key: 'Masters', label: 'Masters', words: ['masters', 'master'] },
  { key: 'Partners', label: 'Partners', words: ['partners', 'partner journey', 'partner'] },
  { key: 'Campaigns', label: 'Campaigns', words: ['campaign', 'campaigns'] },
  { key: 'Projects', label: 'Projects', words: ['project', 'projects'] },
  { key: 'Team', label: 'Team', words: ['team module', 'team'] },
];
let GROUPS = [];
try { GROUPS = require('./public/partner-levels.js').GROUPS || []; } catch (e) { /* none */ }

const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);   // IST
const n2 = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(/[,₹\s]/g, '')); return isFinite(x) ? x : 0; };
const words = (s) => ' ' + String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
const id6 = (p) => p + '-' + crypto.randomBytes(3).toString('hex').toUpperCase() + Date.now().toString().slice(-4);

function install({ app, checkApiKey, signedInUser, access, storeList, saveList, notify, dataDir, platform, ria, aiRoute, aiUsable, modelsUsable, knowledge, market, config, sms }) {
  const ROOT = __dirname;
  const DATA = process.env.CRM_LEXI_DATA_DIR || path.join(dataDir, 'lexi-data');
  const AUDIT = process.env.CRM_LEXI_AUDIT_FILE || path.join(dataDir, 'lexi-audit.log');
  const OFF = String(process.env.CRM_LEXI || '').toLowerCase() === 'off';
  const venv = path.join(ROOT, 'ria', '.venv', 'bin', 'python');
  const PY = process.env.CRM_LEXI_PYTHON || process.env.CRM_RIA_PYTHON || (fs.existsSync(venv) ? venv : 'python3');
  const key = crypto.randomBytes(24).toString('hex');
  const svc = { state: OFF ? 'off' : 'stopped', port: 0, proc: null, error: '', waiting: [], lastTry: 0 };
  const P = () => platform && platform();

  /* ---- the Python service ---------------------------------------------------- */
  function freePort() {
    return new Promise((resolve, reject) => {
      const s = net.createServer();
      s.unref();
      s.on('error', reject);
      s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    });
  }
  function start() {
    if (OFF || svc.state === 'starting' || svc.state === 'ready') return;
    svc.state = 'starting';
    try { fs.mkdirSync(DATA, { recursive: true }); } catch (e) { /* reported by the service */ }
    freePort().then((port) => {
      let proc, errTail = '';
      try {
        proc = spawn(PY, ['-m', 'uvicorn', 'lexi.app:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'warning', '--no-access-log'], {
          cwd: ROOT, env: Object.assign({}, process.env, { LEXI_KEY: key, LEXI_DATA: DATA, PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1' }),
          stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) { return failed('could not start ' + PY + ': ' + e.message); }
      svc.proc = proc;
      svc.port = port;
      proc.stdout.on('data', (d) => d.toString().split('\n').filter(Boolean).forEach((l) => console.log('[lexi] ' + l)));
      proc.stderr.on('data', (d) => { const s = d.toString(); errTail = (errTail + s).slice(-4000); s.split('\n').filter(Boolean).forEach((l) => console.error('[lexi] ' + l)); });
      proc.on('error', (e) => failed(e.code === 'ENOENT' ? 'Python was not found (' + PY + ')' : e.message));
      proc.on('exit', (code) => {
        if (svc.proc !== proc) return;
        svc.proc = null;
        const was = svc.state;
        const why = /No module named '?([\w.]+)'?/.exec(errTail);
        failed(why ? 'the Python package "' + why[1] + '" is not installed (pip install -r ria/requirements.txt)' : 'stopped (exit ' + code + ')');
        if (was === 'ready') svc.state = 'stopped';
      });
      const t0 = Date.now();
      (function poll() {
        if (svc.proc !== proc || svc.state !== 'starting') return;
        const r = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 2000 }, (res) => {
          res.resume();
          if (res.statusCode === 200) {
            svc.state = 'ready'; svc.error = '';
            console.log('[lexi] agent orchestrator ready on 127.0.0.1:' + port + ' (' + PY + ')');
            return flush(null);
          }
          retry();
        });
        r.on('error', retry);
        r.on('timeout', () => r.destroy());
        function retry() {
          if (Date.now() - t0 > 60000) { failed('did not start within 60 seconds'); try { proc.kill(); } catch (e) {} return; }
          setTimeout(poll, 250);
        }
      })();
    }, (e) => failed('no free port: ' + e.message));
  }
  function failed(why) {
    svc.state = 'failed'; svc.error = why;
    console.error('[lexi] agent orchestrator ' + why);
    flush(new Error(why));
  }
  function flush(err) { const w = svc.waiting; svc.waiting = []; w.forEach((f) => f(err)); }
  function ready() {
    if (OFF) return Promise.reject(new Error('LEXI agents are switched off on this server (CRM_LEXI=off).'));
    if (svc.state === 'ready') return Promise.resolve();
    if (svc.state === 'failed' && Date.now() - svc.lastTry < 20000) return Promise.reject(new Error(svc.error));
    return new Promise((resolve, reject) => {
      svc.waiting.push((e) => (e ? reject(e) : resolve()));
      if (svc.state !== 'starting') { svc.lastTry = Date.now(); start(); }
    });
  }
  function stop() { if (svc.proc) { try { svc.proc.kill('SIGTERM'); } catch (e) {} } }
  process.on('exit', stop);

  function call(method, p, json) {
    return ready().then(() => new Promise((resolve, reject) => {
      const body = json === undefined ? null : Buffer.from(JSON.stringify(json));
      const headers = { 'x-lexi-key': key };
      if (body) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = body.length; }
      const req = http.request({ host: '127.0.0.1', port: svc.port, method, path: p, headers, timeout: 60000 }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          let j;
          try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { return reject(new Error('Unreadable answer from LEXI.')); }
          if (res.statusCode >= 400) { const e = new Error((j && j.detail) || 'LEXI answered ' + res.statusCode); e.status = res.statusCode; return reject(e); }
          resolve(j);
        });
      });
      req.on('timeout', () => req.destroy(new Error('LEXI took too long.')));
      req.on('error', (e) => { if (e.code === 'ECONNREFUSED') svc.state = 'stopped'; reject(e); });
      if (body) req.write(body);
      req.end();
    }));
  }

  /* ---- audit ------------------------------------------------------------------- */
  function audit(who, action, detail) {
    const line = JSON.stringify(Object.assign({ at: new Date().toISOString(), by: who ? who.id : null, name: who ? who.name : null, action }, detail || {}));
    fs.appendFile(AUDIT, line + '\n', () => {});
  }

  /* ---- who is asking ------------------------------------------------------------- */
  /* One object for everything this file needs about a person: RIA's scoped
     reader identity (w), the AI platform's role tokens, and the raw user so
     an approved step can later run as them. */
  function personOf(user) {
    if (!user) return { error: 401 };
    const w = ria.whoOfUser(user);
    if (w.error) return w;
    const pw = P() ? P().whoOfUser(user) : null;
    const tokens = (pw && pw.tokens) || (w.admin ? ['admins'] : ['employees']);
    return { user, w, pw, tokens, admin: w.admin, approver: w.approver, member: w.member || {}, id: w.id, name: w.name,
      kind: (w.p && w.p.kind) || 'employee' };
  }
  function gate(req, res) {
    const who = personOf(signedInUser(req));
    if (who.error === 401) { res.status(401).json({ error: 'Sign in first.' }); return null; }
    if (who.error === 403) { res.status(403).json({ error: 'LEXI is not enabled for your account. An administrator can turn on “Use the RIA AI Assistant” for you.' }); return null; }
    return who;
  }
  const authOf = (user) => ({ id: user.id, email: user.email || '', member_id: user.member_id || null, role: user.role || '' });
  /* The person a run belongs to, from what the run itself carries. */
  function ownerOf(run) {
    const a = run && run.user && run.user.auth;
    if (!a) return { error: 401 };
    return personOf(a);
  }

  /* ---- the configuration this person's runs use -------------------------------- */
  const runsToday = new Map();   // user|agent|day -> count
  const dayKey = (who, agent) => who.id + '|' + agent + '|' + today();
  function configFor(who) {
    const X = P();
    const c = X ? X.lexi() : { agents: (CATALOG.agents || []).map((a) => Object.assign({ enabled: true }, a)), tools: {}, approvals: { levels: {} }, orchestrator: {} };
    const open = (roles) => !Array.isArray(roles) || roles.some((r) => who.tokens.indexOf(r) >= 0);
    const tools = {};
    Object.keys(TOOL).forEach((id) => {
      const s = (c.tools || {})[id] || {};
      tools[id] = Object.assign({}, s);
      if (s.roles && s.roles.length && !open(s.roles)) tools[id].enabled = false;
    });
    const agents = (c.agents || []).filter((a) => a.enabled !== false && open(a.roles)).map((a) => {
      const lim = a.limits || {};
      const capped = lim.dailyRunsPerUser > 0 && (runsToday.get(dayKey(who, a.id)) || 0) >= lim.dailyRunsPerUser;
      return Object.assign({}, a, capped ? { enabled: false } : {});
    });
    return { agents, tools, approvals: c.approvals || { levels: {} }, orchestrator: c.orchestrator || {},
      modelsAvailable: (c.orchestrator || {}).modelCompose !== false && !!(modelsUsable && modelsUsable()) };
  }
  function policyFor() {
    const pd = ria.policyData();
    return { targets: pd.target || null, zone: pd.zone || null };
  }

  /* ---- the approvals ledger -------------------------------------------------------- */
  const ledger = new Map();   // approvalId -> {runId, stepId, tool, by, at, used}
  function mayApprove(who, approver, run) {
    if (who.admin) return true;
    const own = run.user && run.user.id === who.id;
    if (approver === 'none' || approver === 'user') return own;
    if (approver === 'approver') return !!who.approver;
    if (approver === 'manager') {
      const owner = ownerOf(run);
      const m = (owner && owner.member) || {};
      const mgrs = (Array.isArray(m.managerIds) && m.managerIds.length ? m.managerIds : [m.parentUserId]).filter(Boolean);
      return !!(who.member && who.member.id && mgrs.indexOf(who.member.id) >= 0);
    }
    return false;   // admin
  }
  const approverLabel = (a) => (CATALOG.approvers || {})[a] || a;
  const RANK = { none: 0, user: 1, manager: 2, approver: 3, admin: 4 };
  /* Who must approve a tool, from Setup — not from what the run says. */
  function requiredApprover(cfg, tool) {
    const def = TOOL[tool] || {};
    const s = (cfg.tools || {})[tool] || {};
    const level = Math.max(def.level || 1, Number(s.level) || 0);
    const lv = ((cfg.approvals || {}).levels || {})[String(level)] || ((CATALOG.levels || {})[level] || {}).approval || 'none';
    let a = s.approver || def.approver || lv;
    if (level >= 3 && a === 'none') a = 'user';
    if (level >= 5) a = 'admin';
    return a;
  }
  const stricter = (a, b) => ((RANK[a] || 0) >= (RANK[b] || 0) ? a : b);

  /* ---- the tools, as the person who asked ------------------------------------------ */
  const team = () => storeList('team').filter((t) => t && t.id && !t.deletedAt);
  const teamName = (id) => { const t = team().find((x) => x.id === id); return t ? t.name || t.id : ''; };
  function mayDo(who, mod, action) {
    if (who.admin) return true;
    const perms = who.member.perms || {};
    if (perms[mod] && perms[mod][action]) return true;
    const lv = who.w.p && who.w.p.level;
    if (lv) { try { const g = require('./public/partner-levels.js').perms(lv, []); return !!(g[mod] && g[mod][action]); } catch (e) { return false; } }
    return false;
  }
  function clientRef(who, c) {
    const clients = ria.visibleClients(who.w);
    const head = c.familyHeadLookup || c.id;
    const family = clients.filter((x) => x.id === head || x.familyHeadLookup === head).map((x) => ria.clientName(x));
    return { id: c.id, name: ria.clientName(c), family, rmId: c.rmName || '', rm: teamName(c.rmName), branch: c.branch || '' };
  }
  const refuse = (message, stop) => ({ refused: true, message, stop: !!stop });

  /* ---- people the planner acts on: a client or a lead, as this person may see them (26-12-2026) ---- */
  const leadName = (l) => (String(l.firstName || '') + ' ' + String(l.lastName || '')).trim() || String(l.name || l.fullName || l.id);
  const digits = (v) => String(v || '').replace(/\D/g, '');
  const masked = (v) => { const d = digits(v); return d.length >= 4 ? 'xxxxxx' + d.slice(-4) : ''; };
  const visibleLeads = (who) => (ria.visibleRows ? ria.visibleRows(who.w, 'leads') : []).filter((l) => l && l.id && !l.deletedAt);
  function leadRef(who, l) {
    return { id: l.id, name: leadName(l), stage: String(l.stageLabel || l.status || ''), hasMobile: digits(l.mobile).length >= 10, mobile: masked(l.mobile),
      hasEmail: !!l.email, owner: teamName(l.assignedTo) };
  }
  /* The record an action is for: the lead, else the client — re-read from what the person may see, never taken on trust. */
  function targetOf(who, a) {
    if (a.lead && a.lead.id) {
      const l = visibleLeads(who).find((x) => x.id === a.lead.id);
      return l ? { module: 'LMS', id: l.id, name: leadName(l), mobile: l.mobile || '', email: l.email || '', row: l } : null;
    }
    if (a.client && a.client.id) {
      const c = ria.visibleClients(who.w).find((x) => x.id === a.client.id);
      return c ? { module: 'CMS', id: c.id, name: ria.clientName(c), mobile: c.mobile || '', email: c.email || '', row: c } : null;
    }
    return null;
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dateLabel = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || '')); return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1] : String(d || ''); };
  /* "11:00", "11 am", "4:30pm", "16.30" -> "HH:MM", or "" */
  function hhmm(v) {
    const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?\.?\s*m?\.?\s*$/i.exec(String(v || ''));
    if (!m) return '';
    let h = Number(m[1]); const mi = Number(m[2] || 0), ap = (m[3] || '').toLowerCase();
    if (ap === 'p' && h < 12) h += 12;
    if (ap === 'a' && h === 12) h = 0;
    return h < 24 && mi < 60 ? String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0') : '';
  }
  const timeLabel = (t) => { const [h, m] = String(t || '').split(':').map(Number); if (!isFinite(h)) return ''; return ((h % 12) || 12) + ':' + String(m || 0).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM'); };
  const yes = (v) => v === true || /^(true|yes|y|1)$/i.test(String(v || ''));
  const cfgObj = () => (config ? config() : {}) || {};
  const INVITE_SMS = 'Dear {Name}, your meeting with {FirmName} is scheduled on {Date} at {Time}. {MeetingLink}';
  const fill = (tpl, vars) => String(tpl || '').replace(/\{(\w+)\}/g, (m0, k) => (vars[k] !== undefined ? String(vars[k]) : m0));
  const smsGw = () => (sms ? sms() : null);
  function smsReady() {
    const g = smsGw();
    if (!g) return { ready: false, why: 'SMS is not available on this server.' };
    const k = g.conf();
    return { ready: k.ready, why: k.why, trial: !!k.trial };
  }
  const TRIAL_NOTE = 'Twilio trial mode: the phone receives Twilio’s appointment-reminder sample, not this text, and only on a number verified in Twilio.';
  function recordAudit(who, module, recordId, action, details) {
    const list = storeList('auditLog');
    list.push({ id: id6('AUD'), at: new Date().toISOString(), by: who.member.id || who.id, module, recordId, action,
      details: (details || []).map(([field, v]) => ({ field, oldValue: '', newValue: String(v == null ? '' : v).slice(0, 300) })) });
    saveList('auditLog', list);
  }
  function recordSms(who, t, subject, body, r, ref) {
    if (t.module === 'CMS') {
      const list = storeList('communications');
      list.push({ id: id6('COM'), clientId: t.id, leadId: null, channel: 'SMS', direction: 'Outbound', status: r.ok ? 'Sent' : 'Not Sent',
        statusNote: r.ok ? (r.trial ? 'Twilio trial: ' + (r.sent || 'sample sent') : '') : String(r.message || ''), subject, body, address: t.mobile, refId: ref || '',
        at: new Date().toISOString(), by: who.member.id || who.id, via: 'LEXI' });
      saveList('communications', list);
    }
    recordAudit(who, t.module, t.id, subject + ' SMS — ' + (r.ok ? 'Sent' : 'Not Sent') + ' (LEXI)', [['To', masked(t.mobile)], ['Message', body], ['Result', r.ok ? 'Accepted by Twilio (' + r.sid + ')' + (r.trial ? ' — trial sample' : '') : r.message]]);
  }

  const HANDLERS = {
    'boss.resolve_client'(who, a) {
      const clients = ria.visibleClients(who.w);
      if (a.clientId) {
        const c = clients.find((x) => x.id === a.clientId);
        return c ? { client: clientRef(who, c) } : refuse('That client is not one you may see.', true);
      }
      const q = words(a.name || a.text);
      let best = [], top = 0;
      clients.forEach((c) => {
        const nm = words(ria.clientName(c)).trim();
        if (nm.length < 3) return;
        let s = 0;
        if (q.indexOf(' ' + nm + ' ') >= 0) s = 10 + nm.length;
        else {
          const parts = nm.split(' ').filter((p) => p.length >= 3);
          const hit = parts.filter((p) => q.indexOf(' ' + p + ' ') >= 0).length;
          if (hit && hit === parts.length) s = 6 + hit;
          else if (hit && q.indexOf(' ' + parts[0] + ' ') >= 0) s = 2 + hit;
        }
        if (s > top) { top = s; best = [c]; } else if (s && s === top) best.push(c);
      });
      if (!best.length) return { clarify: true, message: 'Which client? I could not find a client you may see by that name.', options: [] };
      if (best.length > 1) {
        return { clarify: true, message: 'Which ' + ria.clientName(best[0]).split(' ')[0] + ' do you mean?',
          options: best.slice(0, 8).map((c) => ({ id: c.id, label: ria.clientName(c) + (c.mailingCity ? ' — ' + c.mailingCity : '') + (c.rmName ? ' (RM ' + teamName(c.rmName) + ')' : '') })) };
      }
      return { client: clientRef(who, best[0]) };
    },
    'boss.resolve_lead'(who, a) {
      const leads = visibleLeads(who);
      if (!leads.length) return refuse('You have no leads you may see.', true);
      const q = words(a.name || a.text);
      let best = [], top = 0;
      leads.forEach((l) => {
        const nm = words(leadName(l)).trim();
        if (nm.length < 3) return;
        let sc = 0;
        if (q.indexOf(' ' + nm + ' ') >= 0) sc = 10 + nm.length;
        else {
          const parts = nm.split(' ').filter((p) => p.length >= 3);
          const hit = parts.filter((p) => q.indexOf(' ' + p + ' ') >= 0).length;
          if (hit && hit === parts.length) sc = 6 + hit;
          else if (hit && q.indexOf(' ' + parts[0] + ' ') >= 0) sc = 2 + hit;
        }
        if (sc > top) { top = sc; best = [l]; } else if (sc && sc === top) best.push(l);
      });
      if (!best.length) return refuse('No lead you may see is called that.');
      if (best.length > 1) {
        return { clarify: true, message: 'Which ' + leadName(best[0]).split(' ')[0] + ' do you mean?',
          options: best.slice(0, 8).map((l) => ({ id: l.id, label: leadName(l) + (l.city ? ' — ' + l.city : '') + (l.status ? ' (' + l.status + ')' : '') })) };
      }
      return { lead: leadRef(who, best[0]) };
    },
    'boss.meeting_prepare'(who, a) {
      const t = targetOf(who, a);
      if (!t) return refuse(a.lead || a.client ? 'That record is not one you may see.' : 'Say which client or lead the meeting is with (find them first).');
      const problems = [];
      if (!mayDo(who, 'Meetings', 'create')) problems.push('your role may not schedule meetings (Meetings · Create)');
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(a.date || '')) ? String(a.date) : '';
      if (!date) problems.push('no date was given');
      else if (date < today()) problems.push('the date ' + dateLabel(date) + ' is in the past');
      const time = hhmm(a.time);
      if (!time) problems.push(a.time ? '“' + String(a.time).slice(0, 20) + '” is not a time' : 'no time was given');
      const meetingType = String(a.meetingType || 'Meeting').slice(0, 60), platform = String(a.platform || '').slice(0, 40);
      const link = /^https?:\/\/\S+$/i.test(String(a.link || '').trim()) ? String(a.link).trim().slice(0, 300) : '';
      const blocking = problems.slice();
      const d = { module: t.module, recordId: t.id, withName: t.name, date, dateLabel: dateLabel(date), time, timeLabel: timeLabel(time), meetingType, platform, link,
        agenda: String(a.agenda || '').slice(0, 300), sendSms: false };
      if (yes(a.sendSms)) {
        const st = smsReady();
        const c = cfgObj();
        const tpl = ((c.mailTemplates || {}).meetingInviteSms || {}).body || INVITE_SMS;
        const text = fill(tpl, { Name: t.name, MeetingType: meetingType, Date: d.dateLabel, Time: d.timeLabel, Platform: platform, MeetingLink: link,
          RMName: who.name, FirmName: (c.company || {}).name || '' }).replace(/\s+$/, '');
        if (digits(t.mobile).length < 10) problems.push('there is no mobile number on ' + t.name + ', so no invitation SMS — the meeting can still be scheduled');
        else if (!st.ready) problems.push('the invitation SMS cannot go: ' + st.why + ' — the meeting can still be scheduled');
        else Object.assign(d, { sendSms: true, smsTo: masked(t.mobile), smsText: text, trial: st.trial, trialNote: st.trial ? TRIAL_NOTE : '' });
      }
      d.valid = !blocking.length;
      d.problems = problems;
      return { meetingDraft: d };
    },
    'boss.meeting_schedule'(who, a, ctx) {
      const d = a.meetingDraft || {};
      if (!d.valid) return refuse('The meeting was not valid, so it was not scheduled.', true);
      if (!mayDo(who, 'Meetings', 'create')) return refuse('Your role may not schedule meetings (Meetings · Create).', true);
      const t = targetOf(who, d.module === 'LMS' ? { lead: { id: d.recordId } } : { client: { id: d.recordId } });
      if (!t) return refuse('That record is not one you may see.', true);
      if (d.date < today()) return refuse('The date ' + dateLabel(d.date) + ' is now in the past.', true);
      const me = who.member.id || who.id, now = new Date().toISOString();
      const m = { id: id6('MTG'), subject: d.meetingType + ' — ' + t.name, clientId: t.module === 'CMS' ? t.id : undefined, withName: t.module === 'LMS' ? t.name : undefined,
        meetingType: d.meetingType, meetingKind: d.meetingType, platform: d.platform, agenda: d.agenda, meetingLink: d.link, scheduledDate: d.date, scheduledTime: d.time,
        durationMin: 60, assignTo: me, status: 'Scheduled', createdAt: now, createdBy: me, linkedModule: t.module, linkedRecordId: t.id,
        via: 'LEXI', lexiRun: ctx.runId, lexiApproval: ctx.approvalId };
      const list = storeList('meetings');
      list.push(m);
      saveList('meetings', list);
      if (!storeList('meetings').some((x) => x.id === m.id)) return { _error: 'BOSS did not confirm the meeting.', final: true };
      recordAudit(who, t.module, t.id, 'Meeting Scheduled (LEXI)', [['Meeting', d.meetingType], ['When', d.dateLabel + ' ' + d.timeLabel], ['Approved by', ctx.approvedBy], ['Meeting id', m.id]]);
      const out = { id: m.id, meetingType: d.meetingType, withName: t.name, dateLabel: d.dateLabel, timeLabel: d.timeLabel };
      if (!d.sendSms) return { meeting: out };
      const gw = smsGw();
      return Promise.resolve(gw ? gw.send(t.mobile, d.smsText) : { ok: false, message: 'SMS is not available on this server.' }).then((r) => {
        recordSms(who, t, 'Meeting Invitation', d.smsText, r, m.id);
        out.sms = r.ok ? { ok: true, sid: r.sid, trial: !!r.trial } : { ok: false, message: r.message };
        return { meeting: out };
      });
    },
    'boss.sms_prepare'(who, a) {
      const t = targetOf(who, a);
      if (!t) return refuse(a.lead || a.client ? 'That record is not one you may see.' : 'Say which client or lead the SMS is for (find them first).');
      const body = String(a.body || '').trim();
      const problems = [];
      if (digits(t.mobile).length < 10) problems.push('there is no mobile number on ' + t.name);
      const st = smsReady();
      if (!st.ready) problems.push(st.why);
      if (!body) problems.push('the message is empty');
      if (body.length > 1600) problems.push('the message is ' + body.length + ' characters; an SMS can be at most 1600');
      return { smsDraft: { valid: !problems.length, problems, module: t.module, recordId: t.id, toName: t.name, to: masked(t.mobile), body: body.slice(0, 1600), chars: body.length,
        trial: st.trial, trialNote: st.trial ? TRIAL_NOTE : '' } };
    },
    'boss.sms_send'(who, a) {
      const d = a.smsDraft || {};
      if (!d.valid) return refuse('The SMS was not valid, so it was not sent.', true);
      const t = targetOf(who, d.module === 'LMS' ? { lead: { id: d.recordId } } : { client: { id: d.recordId } });
      if (!t) return refuse('That record is not one you may see.', true);
      const gw = smsGw();
      if (!gw) return refuse('SMS is not available on this server.', true);
      return Promise.resolve(gw.send(t.mobile, d.body)).then((r) => {
        recordSms(who, t, 'Message', d.body, r, '');
        return { sms: r.ok ? { ok: true, sid: r.sid, toName: t.name, note: r.trial ? TRIAL_NOTE : '' } : { ok: false, toName: t.name, message: r.message } };
      });
    },
    'boss.resolve_member'(who, a) {
      const q = words(a.text);
      const all = team();
      const hits = all.filter((t) => {
        if (t.id === who.member.id) return false;
        const nm = words(t.name).trim();
        if (nm.length < 3) return false;
        if (q.indexOf(' ' + nm + ' ') >= 0) return true;
        const first = nm.split(' ')[0];
        return first.length >= 3 && q.indexOf(' ' + first + ' ') >= 0;
      });
      if (!hits.length) {
        if (/\b(i|me|my|mine)\b/.test(q) && who.member.id) return { member: { id: who.member.id, name: who.member.name || who.name, self: true } };
        return { clarify: true, message: 'Whose access? I could not find that person in the team.', options: [] };
      }
      const inReach = (t) => who.admin || (who.w.p && who.w.p.ids && who.w.p.ids.has(t.id))
        || (Array.isArray(t.managerIds) ? t.managerIds : [t.parentUserId]).indexOf(who.member.id) >= 0;
      const mine = hits.filter(inReach);
      if (!mine.length) return refuse('You can ask about your own access and the access of people who report to you. ' + hits[0].name + ' does not report to you.', true);
      if (mine.length > 1) return { clarify: true, message: 'Which one do you mean?', options: mine.slice(0, 8).map((t) => ({ id: t.id, label: t.name + (t.designation ? ' — ' + t.designation : '') })) };
      return { member: { id: mine[0].id, name: mine[0].name, role: mine[0].role || '' } };
    },
    'boss.resolve_module'(who, a) {
      const q = words(a.text);
      const g = GROUPS.find((x) => q.indexOf(' ' + words(x.l).trim() + ' ') >= 0);
      if (g) return { module: { key: g.k, label: g.l, modules: g.modules.filter((m) => MODULES.some((x) => x.key === m)) } };
      let best = null, top = 0;
      MODULES.forEach((m) => m.words.forEach((wd) => {
        if (q.indexOf(' ' + wd + ' ') >= 0 && wd.length > top) { top = wd.length; best = m; }
      }));
      if (best) return { module: { key: best.key, label: best.label, modules: [best.key] } };
      return { clarify: true, message: 'Which module?', options: GROUPS.map((x) => ({ id: x.k, label: x.l })).concat(MODULES.map((m) => ({ id: m.key, label: m.label }))) };
    },
    'boss.access_explain'(who, a) {
      const t = team().find((x) => x.id === (a.member || {}).id);
      if (!t) return refuse('That person is not in the team.', true);
      const mods = (a.module || {}).modules || [];
      const label = (a.module || {}).label || mods.join(', ');
      const reasons = [], fix = [], missing = [];
      const isAdmin = t.role === 'Admin';
      const status = t.status || 'Active';
      if (status !== 'Active') { reasons.push(t.name + '’s account is ' + status + ' — nothing opens until it is Active.'); fix.push('Setup › Users › ' + t.name + ' › Status: Active'); }
      if (!isAdmin) {
        const partnerSide = !!(t.partnerPobId || t.partnerTeamOf);
        mods.forEach((m) => {
          let ok = !!(t.perms && t.perms[m] && t.perms[m].view);
          if (!ok && partnerSide && t.partnerPobId) {
            try {
              const PLV = require('./public/partner-levels.js');
              const lv = PLV.level((ria.storeValueSafe('config') || {}).partnerLevels, t.partnerLevel || 'L1');
              const gp = PLV.perms(lv, []);
              ok = !!(gp[m] && gp[m].view);
              if (!ok) reasons.push('Their partner level (' + (lv ? lv.name + ' ' + lv.k : t.partnerLevel) + ') does not open ' + m + '.');
            } catch (e) { /* fall through to the grid */ }
          }
          if (!ok) { missing.push(m); reasons.push('No View permission on ' + m + '.'); }
        });
        if (missing.length) fix.push(t.partnerPobId ? 'Setup › Partner Levels › raise their level, or open these modules for the level'
          : 'Setup › Users › ' + t.name + ' › Permissions › tick View on ' + missing.join(', '));
      }
      const blocked = reasons.length > 0;
      return { access: {
        member: t.name, module: label, missing, blocked, fixable: missing.length > 0 && status === 'Active',
        summary: !blocked ? t.name + ' already has access to ' + label + (isAdmin ? ' (administrator).' : '.') + ' If it still does not open, ask them to reload BOSS.'
          : t.name + ' cannot open ' + label + ': ' + reasons[0].replace(/\.$/, '') + (reasons.length > 1 ? ' (and ' + (reasons.length - 1) + ' more).' : '.'),
        reasons, fix } };
    },
    'boss.access_request'(who, a) {
      const t = team().find((x) => x.id === (a.member || {}).id);
      if (!t) return refuse('That person is not in the team.', true);
      const missing = ((a.access || {}).missing || []).slice(0, 6);
      if (!missing.length) return refuse('Nothing is missing, so there is nothing to request.', true);
      const list = storeList('accessRequests');
      const ids = [];
      missing.forEach((m) => {
        const dup = list.find((r) => r && !r.deletedAt && r.status === 'Pending' && r.by === t.id && r.spec && r.spec.kind === 'module' && r.spec.module === m);
        if (dup) return ids.push(dup.id);
        const r = { id: id6('ACR'), at: new Date().toISOString(), by: t.id, userName: t.name || '', userEmail: t.email || '', role: t.role || '',
          spec: { kind: 'module', module: m }, what: 'the ' + m + ' module', permission: m + ' · View', module: m,
          path: ['Setup › Users › ' + t.name + ' › Permissions › ' + m + ' › View'],
          why: 'Raised through LEXI by ' + who.name + (t.id === who.member.id ? '' : ' for ' + t.name) + '.', status: 'Pending', via: 'LEXI', raisedBy: who.member.id || who.id };
        list.push(r);
        ids.push(r.id);
      });
      saveList('accessRequests', list);
      const admins = team().filter((x) => x.role === 'Admin' && (x.status || 'Active') === 'Active');
      admins.forEach((ad) => notify(ad.id, { title: (t.name || 'Somebody') + ' needs access', body: missing.join(', ') + ' · View — raised through LEXI by ' + who.name,
        view: 'settings', arg: 'accessrequests', kind: 'accessRequest', by: 'LEXI' }));
      const saved = storeList('accessRequests').filter((r) => ids.indexOf(r.id) >= 0);
      if (saved.length !== ids.length) return refuse('BOSS did not confirm the access request.', true);
      return { accessRequest: { id: ids.join(', '), ids } };
    },
    'boss.client_bundle'(who, a) {
      const b = ria.bundleFor(who.w, (a.client || {}).id, !!a.family);
      if (!b) return refuse('You may not see this client’s portfolio.', true);
      return { bundle: b, policy: policyFor() };
    },
    'boss.group_rows'(who, a) {
      const by = a.groupBy || 'branch';
      const canClients = ria.mayReadModule(who.w, 'clients'), canLeads = ria.mayReadModule(who.w, 'leads'), canBiz = ria.mayReadModule(who.w, 'businessEntries');
      if (!canClients && !canBiz) return refuse('Comparing ' + by + 'es needs View on Clients or Business, which your role does not have.', true);
      const tm = new Map(team().map((t) => [t.id, t]));
      const pobs = new Map(ria.visibleRows(who.w, 'pjOnboarding').map((r) => [r.id, [r.firstName, r.lastName].filter(Boolean).join(' ').trim() || r.partnerCode || r.id]));
      const clients = canClients ? ria.visibleRows(who.w, 'clients') : [];
      const byId = new Map(clients.map((c) => [c.id, c]));
      const groupOf = (r, owner) => {
        if (by === 'rm') return (tm.get(owner) || {}).name || (owner ? 'Unassigned' : 'Unassigned');
        if (by === 'partner') return pobs.get(r.partnerPobId || r.pobId) || 'Direct';
        return r.branch || (tm.get(owner) || {}).branch || 'Not recorded';
      };
      const aum = new Map(), sip = new Map();
      if (canClients) {
        ria.visibleRows(who.w, 'platformHoldings').forEach((h) => aum.set(h.clientId, (aum.get(h.clientId) || 0) + n2(h.current || h.currentValue || h.marketValue)));
        ria.visibleRows(who.w, 'platformSips').forEach((s) => { if (!/cancel|stop|ceas|clos/i.test(s.status || '')) sip.set(s.clientId, (sip.get(s.clientId) || 0) + n2(s.monthlyAmount || s.amount)); });
      }
      const rows = {
        clients: clients.map((c) => ({ group: groupOf(c, c.rmName), aum: aum.get(c.id) || 0, sip: sip.get(c.id) || 0, created: c.dateOfOnboarding || c.createdAt || '' })),
        leads: canLeads ? ria.visibleRows(who.w, 'leads').map((l) => ({ group: groupOf(l, l.assignedTo), created: l.createdAt || '' })) : [],
        business: canBiz ? ria.visibleRows(who.w, 'businessEntries').map((b) => {
          const c = byId.get(b.clientId) || {};
          const src = Object.assign({}, b, { branch: b.branch || c.branch, partnerPobId: b.partnerPobId || c.partnerPobId });
          return { group: groupOf(src, c.rmName || b.createdBy), amount: n2(b.amount), date: b.executionDate || b.loggedDate || b.createdAt || '' };
        }) : [],
        period: a.period, prevPeriod: a.prevPeriod,
      };
      return { rows };
    },
    'boss.daily_summary'(who, a) {
      const me = who.member.id;
      const day = ((a.period || {}).from) || today();
      const until = ((a.period || {}).to) || day;
      const inDay = (d) => { const s = String(d || '').slice(0, 10); return s >= day && s <= until; };
      const done = (t) => /complet|done|closed/i.test(t.overallStatus || t.status || '');
      const tasks = ria.visibleRows(who.w, 'tasks').filter((t) => t.assignTo === me || t.assignedTo === me);
      const clients = new Map(ria.visibleClients(who.w).map((c) => [c.id, ria.clientName(c)]));
      const mine = (r) => [r.createdBy, r.loggedBy, r.assignedTo, r.owner, r.rmName].indexOf(me) >= 0;
      const meetings = ria.visibleRows(who.w, 'meetings').filter((m) => mine(m) && inDay(m.meetingDate || m.date || m.scheduledAt || m.createdAt));
      return { daily: {
        label: day === until ? day : day + ' – ' + until,
        tasksDone: tasks.filter((t) => done(t) && inDay(t.completedAt || t.updatedAt)).length,
        tasksOpen: tasks.filter((t) => !done(t)).length,
        tasksOverdue: tasks.filter((t) => !done(t) && t.dueDate && t.dueDate < day).length,
        tasks: tasks.filter((t) => inDay(t.dueDate) || inDay(t.completedAt)).slice(0, 12).map((t) => ({ title: t.taskType || 'Task', about: clients.get(t.clientId) || t.description || '', status: t.overallStatus || '' })),
        meetings: meetings.slice(0, 10).map((m) => ({ subject: m.subject || m.meetingType || 'Meeting', with: clients.get(m.clientId) || m.with || '' })),
        leads: ria.visibleRows(who.w, 'leads').filter((l) => mine(l) && inDay(l.createdAt)).length,
        business: ria.visibleRows(who.w, 'businessEntries').filter((b) => mine(b) && inDay(b.executionDate || b.loggedDate || b.createdAt)).reduce((s, b) => s + n2(b.amount), 0),
      } };
    },
    'boss.task_prepare'(who, a) {
      const c = ria.visibleClients(who.w).find((x) => x.id === (a.client || {}).id);
      if (!c) return refuse('That client is not one you may see.', true);
      const problems = [];
      if (!mayDo(who, 'DST', 'create')) problems.push('your role may not create tasks (DST · Create)');
      const rm = team().find((t) => t.id === c.rmName);
      const assignTo = rm && (rm.status || 'Active') === 'Active' ? rm.id : (who.member.id || '');
      if (!rm) problems.push('no RM is mapped to ' + ria.clientName(c) + ' — it would be yours');
      else if ((rm.status || 'Active') !== 'Active') problems.push('the mapped RM ' + rm.name + ' is not active — it would be yours');
      const due = /^\d{4}-\d{2}-\d{2}$/.test(String(a.date || '')) ? a.date : today();
      if (due < today()) problems.push('the due date ' + due + ' is in the past');
      const title = String(a.title || 'Follow-up').slice(0, 80) + ' — ' + ria.clientName(c);
      const blocking = problems.filter((p) => !/would be yours/.test(p));
      return { taskDraft: { valid: !blocking.length && !!assignTo, problems, title, taskType: String(a.title || 'Follow-up').slice(0, 60),
        clientId: c.id, clientName: ria.clientName(c), assignTo, assignToName: teamName(assignTo) || who.name, dueDate: due,
        description: title + (a.text ? '\n\nAsked of LEXI: ' + String(a.text).slice(0, 400) : '') } };
    },
    'boss.task_create'(who, a, ctx) {
      const d = a.taskDraft || {};
      if (!d.valid) return refuse('The task was not valid, so it was not created.', true);
      if (!mayDo(who, 'DST', 'create')) return refuse('Your role may not create tasks (DST · Create).', true);
      if (!ria.visibleClients(who.w).some((c) => c.id === d.clientId)) return refuse('That client is not one you may see.', true);
      if (!team().some((t) => t.id === d.assignTo)) return refuse('The person it was assigned to is no longer in the team.', true);
      const list = storeList('tasks');
      const task = { id: id6('DST'), taskType: d.taskType || 'Follow-up', clientId: d.clientId, assignTo: d.assignTo, assignedDate: today(),
        dueDate: d.dueDate || today(), urgencyLevel: 'Medium', priorityLevel: 'Medium', overallStatus: 'Not Started', description: d.description || d.title,
        createdBy: who.member.id || who.id, createdAt: new Date().toISOString(), via: 'LEXI', lexiRun: ctx.runId, lexiApproval: ctx.approvalId };
      list.push(task);
      saveList('tasks', list);
      const saved = storeList('tasks').find((t) => t.id === task.id);
      if (!saved) return { _error: 'BOSS did not confirm the task.', final: true };
      if (task.assignTo !== who.member.id) notify(task.assignTo, { title: 'New task: ' + task.taskType, body: d.clientName + ' — due ' + task.dueDate + ' (from ' + who.name + ' via LEXI)', view: 'dst', arg: task.id, kind: 'task', by: 'LEXI' });
      return { task: { id: saved.id, title: d.title, assignToName: d.assignToName, dueDate: saved.dueDate } };
    },
    'boss.recommendation_approve'(who, a, ctx) {
      const c = ria.visibleClients(who.w).find((x) => x.id === (a.client || {}).id);
      if (!c) return refuse('That client is not one you may see.', true);
      if ((a.compliance || {}).status === 'fail') return refuse('The compliance review failed, so the recommendations cannot be approved until its findings are resolved.', true);
      const items = (a.recommendations || {}).items || [];
      const rm = team().find((t) => t.id === c.rmName);
      const assignTo = rm ? rm.id : (who.member.id || '');
      const list = storeList('tasks');
      const task = { id: id6('DST'), taskType: 'Share Recommendations', clientId: c.id, assignTo, assignedDate: today(), dueDate: today(),
        urgencyLevel: 'High', priorityLevel: 'High', overallStatus: 'Not Started',
        description: 'Approved recommendations for ' + ria.clientName(c) + ' (approved by ' + ctx.approvedBy + ' through LEXI):\n'
          + items.map((x) => x.n + '. ' + x.action + ' — ' + x.detail).join('\n'),
        createdBy: who.member.id || who.id, createdAt: new Date().toISOString(), via: 'LEXI', lexiRun: ctx.runId, lexiApproval: ctx.approvalId };
      list.push(task);
      saveList('tasks', list);
      if (!storeList('tasks').some((t) => t.id === task.id)) return { _error: 'BOSS did not confirm the task.', final: true };
      if (assignTo && assignTo !== who.member.id) notify(assignTo, { title: 'Recommendations approved for ' + ria.clientName(c), body: items.length + ' item(s) to share with the client', view: 'dst', arg: task.id, kind: 'task', by: 'LEXI' });
      return { recommendationTask: { id: task.id, assignToName: teamName(assignTo) || who.name, items: items.length } };
    },
    'boss.notify'(who, a) {
      const n = a.notify || {};
      const to = team().find((t) => t.id === n.toId);
      if (!to) return refuse('That person is not in the team.', true);
      const inReach = who.admin || (who.w.p && who.w.p.ids && who.w.p.ids.has(to.id));
      if (!inReach) return refuse('You can notify only people in your own team.', true);
      const row = notify(to.id, { title: String(n.title || 'Message').slice(0, 120), body: String(n.body || '').slice(0, 600), kind: 'lexi', by: who.name + ' via LEXI' });
      return { notified: { id: row && row.id, toName: to.name } };
    },
    /* Saved references: the passages that answer the question, from references this person may use. */
    'boss.refs_search'(who, a) {
      if (!knowledge) return refuse('Saved references are not available on this server.', true);
      let clientId = a.clientId || '';
      if (!clientId) { const c = HANDLERS['boss.resolve_client'](who, { text: a.text }); if (c && c.client) clientId = c.client.id; }
      return knowledge.searchAll(who.w, a.text, clientId).then(({ hits, refs }) => {
        if (!refs.length) return refuse(clientId ? 'There is no saved reference for that client that you may use.' : 'You have no saved references to search yet.', true);
        return { passages: hits.map((h) => ({ title: h.ref + ' › ' + h.doc + (h.version ? ' ' + h.version : '') + ', part ' + h.part, text: h.text, doc: h.doc, version: h.version })),
          refs: refs.map((r) => ({ id: r.id, name: r.name })) };
      });
    },
    /* Which report to prepare again, for whom: the reports this person may see (reportRuns, scoped by access.js). */
    'boss.report_plan'(who, a) {
      const runs = ria.visibleRows(who.w, 'reportRuns').sort((x, y) => String(y.at).localeCompare(String(x.at)));
      const tpls = storeList('reportTemplates').filter((t) => t && !t.deletedAt && !t.archived && (t.createdBy === who.member.id || t.shared || t.standard || who.admin));
      const q = words(a.text);
      let subject = null;
      const c = a.clientId ? { client: { id: a.clientId } } : HANDLERS['boss.resolve_client'](who, { text: a.text });
      if (c && c.client) subject = { kind: 'client', id: c.client.id, label: c.client.name || '' };
      const tpl = tpls.find((t) => q.indexOf(' ' + words(t.name).trim() + ' ') >= 0) || null;
      const prev = runs.find((r) => (!subject || (r.subject && r.subject.id === subject.id)) && (!tpl || r.templateId === tpl.id));
      if (prev && /\b(same|last|previous|earlier|again|update|updated|refresh|latest)\b/i.test(a.text)) {
        return { report: { type: 'report', mode: 'update', runId: prev.id, templateName: prev.templateName, subject: prev.subject, lastAt: prev.at, period: prev.period } };
      }
      if (tpl && subject) return { report: { type: 'report', mode: 'new', templateId: tpl.id, templateName: tpl.name, subject } };
      if (prev) return { report: { type: 'report', mode: 'update', runId: prev.id, templateName: prev.templateName, subject: prev.subject, lastAt: prev.at, period: prev.period } };
      return { clarify: true, message: 'Which report, and for whom? Name the template (or say “the same report as last time”) and the client, branch or person.', options: tpls.slice(0, 8).map((t) => ({ id: t.id, label: t.name })) };
    },
    /* Research and a scenario forecast (market-intel.js) — logged and later checked against what happened. */
    'market.research'(who, a) {
      const M = market && market();
      if (!M) return refuse('Market research is not available on this server.', true);
      const name = String(a.text || '').replace(/\b(predict\w*|forecast\w*|outlook|scenarios?|research|analy[sz]e|long[- ]?term|short[- ]?term|good|better|investment|invest|should|i|we|buy|sell|stock|share|price|of|for|the|is|a|an|what|will|be|next|year|month|months|years|whether|or|not|its|it|future)\b/ig, ' ').replace(/[?.,!]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!name) return { clarify: true, message: 'Which company?', options: [] };
      return M.research(name, { key: who.id }, true).then((r) => (r.ok ? { research: r } : refuse(r.message || 'No research for that.', true)));
    },
    'kb.search'(who, a) {
      const X = P();
      if (!X || !who.pw) return { passages: [] };
      return { passages: X.kbSearch(who.pw, a.text, 'knowledge').map((h) => ({ title: h.title, category: h.category, version: h.version, part: h.part, text: h.text })) };
    },
    'market.snapshot'() {
      return ria.market().then((m) => {
        const flat = {};
        const put = (k, v) => { if (v !== null && v !== undefined && v !== '' && typeof v !== 'object') flat[k] = v; };
        Object.keys(m || {}).forEach((k) => put(k, m[k]));
        const z = (m && (m.zone || m.marketZone || (m.valuation && m.valuation.zone))) || policyFor().zone;
        if (z) flat.zone = typeof z === 'object' ? z.name || z.label || JSON.stringify(z) : z;
        return { market: flat };
      });
    },
  };

  /* ---- one tool request, checked again here ------------------------------------- */
  function runTool(owner, run, req, cfg) {
    const t0 = Date.now();
    const done = (ok, data, error, final) => ({ id: req.id, ok, data: data || {}, error: error || '', final: !!final, ms: Date.now() - t0 });
    const def = TOOL[req.tool];
    const h = HANDLERS[req.tool];
    if (!def || !h || def.runs !== 'boss') return Promise.resolve(done(false, null, 'LEXI has no tool “' + req.tool + '” on this server.', true));
    const agent = (cfg.agents || []).find((a) => a.id === (run.agent || {}).id);
    if (!agent) return Promise.resolve(done(true, refuse('The agent is not available to you any more.', true)));
    if ((agent.tools || []).indexOf(req.tool) < 0) return Promise.resolve(done(true, refuse('“' + def.label + '” is not one of this agent’s tools.', true)));
    const setting = (cfg.tools || {})[req.tool] || {};
    if (setting.enabled === false) return Promise.resolve(done(true, refuse('“' + def.label + '” is switched off, or not open to your role.', true)));
    const level = Math.max(def.level, Number(setting.level) || def.level);
    if (level > (agent.maxLevel || 2)) return Promise.resolve(done(true, refuse('“' + def.label + '” is above this agent’s permission level.', true)));
    let ctx = { runId: run.id };
    if (level >= 3) {
      const ap = ledger.get(req.approvalId || '');
      if (!ap || ap.used || ap.runId !== run.id || ap.tool !== req.tool || ap.stepId !== req.id) {
        audit(owner, 'lexi-refused', { run: run.id, tool: req.tool, why: 'no approval issued for this step' });
        return Promise.resolve(done(true, refuse('“' + def.label + '” needs an approval this server issued for this step.', true)));
      }
      ap.used = Date.now();
      ctx = { runId: run.id, approvalId: req.approvalId, approvedBy: ap.byName };
    }
    return Promise.resolve().then(() => h(owner, req.args || {}, ctx)).then((data) => {
      if (data && data._error) return done(false, null, data._error, data.final);
      if (level >= 3) audit(owner, 'lexi-executed', { run: run.id, tool: req.tool, approval: req.approvalId, result: Object.keys(data || {}) });
      return done(true, data);
    }, (e) => done(false, null, e && e.message ? e.message : String(e)));
  }
  /* ---- one model request, through the gateway --------------------------------------- */
  function runModel(req, origReq) {
    const t0 = Date.now();
    const chain = (req.chain || []).filter((id) => !aiUsable || aiUsable(id).ok).concat(['auto']);
    return new Promise((resolve) => {
      let i = 0;
      (function next(lastErr) {
        if (i >= chain.length) return resolve({ id: req.id, type: 'model', ok: false, error: lastErr || 'no AI model answered', ms: Date.now() - t0 });
        const connector = chain[i++];
        aiRoute({ connector, system: String(req.system || ''), messages: [{ role: 'user', content: String(req.prompt || '') }],
          maxTokens: Math.min(Number(req.maxTokens) || 900, 2000), temperature: 0.2, req: origReq, source: 'lexi-' + (req.agent || 'agent'), task: 'lexi' }, (r) => {
          if (r && r.ok && r.text) return resolve({ id: req.id, type: 'model', ok: true, data: { text: r.text, connector: r.name || r.connector }, ms: Date.now() - t0 });
          next((r && (r.message || r.error)) || 'no answer');
        });
      })();
    });
  }
  /* ---- drive a run until it needs a person or is finished --------------------------- */
  function drive(owner, run, cfg, origReq) {
    let guard = 0;
    const step = (r) => {
      if (!r || r.status !== 'working' || !(r.requests || []).length) return Promise.resolve(r);
      if (++guard > 40) return Promise.resolve(Object.assign(r, { status: 'error', answer: { title: 'LEXI', text: 'The run took too many steps and was stopped.', sections: [] } }));
      return Promise.all(r.requests.map((q) => (q.type === 'model' ? runModel(q, origReq) : runTool(owner, r, q, cfg))))
        .then((results) => call('POST', '/runs/' + encodeURIComponent(r.id) + '/results', { results }))
        .then(step);
    };
    return step(run);
  }
  /* What the page gets: no credentials, no other person's address. */
  function publicRun(r) {
    if (!r || !r.id) return r;
    const out = Object.assign({}, r);
    if (out.user) out.user = { id: r.user.id, name: r.user.name, kind: r.user.kind };
    delete out.requests;
    return out;
  }
  function settle(who, run) {
    if (run && run.agent && run.agent.id && !(run.events || []).some((e) => e.kind === 'approved' || e.kind === 'rejected')) {
      const k = dayKey(who, run.agent.id);
      runsToday.set(k, (runsToday.get(k) || 0) + 1);
    }
    if (run && run.status === 'needs_approval' && run.pending && run.pending.approver !== 'user' && run.pending.approver !== 'none') {
      // Whoever may approve hears about it in BOSS.
      const ap = run.pending.approver;
      team().filter((t) => (t.status || 'Active') === 'Active' && t.id !== who.member.id && (
        (ap === 'admin' && t.role === 'Admin')
        || (ap === 'approver' && (t.role === 'Admin' || (t.adminFlags && t.adminFlags.approveAllocations)))
        || (ap === 'manager' && (Array.isArray(who.member.managerIds) && who.member.managerIds.length ? who.member.managerIds : [who.member.parentUserId]).indexOf(t.id) >= 0)))
        .slice(0, 20).forEach((t) => notify(t.id, { title: 'LEXI: approval needed — ' + run.pending.label, body: who.name + ' asked: ' + String(run.message || '').slice(0, 140),
          view: 'lexi-approvals', arg: run.id, kind: 'lexiApproval', by: 'LEXI' }));
    }
    return run;
  }

  /* ---- routes ------------------------------------------------------------------------- */
  const fail = (res, e) => res.status(e && e.status && e.status < 500 ? e.status : 503).json({ error: e && e.status && e.status < 500 ? e.message : 'LEXI is not available: ' + (e && e.message ? e.message : e) });
  const rid = (s) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);

  app.get('/api/lexi/status', checkApiKey, (req, res) => {
    const who = gate(req, res); if (!who) return;
    const cfg = configFor(who);
    res.set('Cache-Control', 'no-store').json({ state: svc.state, error: who.admin ? svc.error : '', enabled: !OFF && (cfg.orchestrator || {}).enabled !== false,
      agents: cfg.agents.filter((a) => a.enabled !== false).map((a) => ({ id: a.id, name: a.name, description: a.description || '', routing: a.routing || {}, priority: a.priority || 100 })),
      modelsAvailable: cfg.modelsAvailable, admin: who.admin, approver: who.approver, chatRouting: (cfg.orchestrator || {}).chatRouting || 'auto', approverLabels: CATALOG.approvers || {} });
  });
  app.get('/api/lexi/catalog', checkApiKey, (req, res) => {
    const who = gate(req, res); if (!who) return;
    res.json({ tools: CATALOG.tools, levels: CATALOG.levels, approvers: CATALOG.approvers });
  });
  app.post('/api/lexi/run', checkApiKey, (req, res) => {
    const who = gate(req, res); if (!who) return;
    const b = req.body || {};
    const message = String(b.message || '').trim().slice(0, 2000);
    if (!message) return res.status(400).json({ error: 'Ask something.' });
    const cfg = configFor(who);
    if (OFF || (cfg.orchestrator || {}).enabled === false) return res.status(403).json({ error: 'LEXI agents are switched off (Setup › AI Management).' });
    const context = {};
    if (b.context && typeof b.context === 'object') { if (b.context.clientId) context.clientId = String(b.context.clientId).slice(0, 60); }
    const user = { id: who.id, name: who.name, kind: who.kind, tokens: who.tokens, auth: authOf(who.user) };
    call('POST', '/runs', { user, message, config: cfg, policy: policyFor(), context, agent: b.agent ? String(b.agent).slice(0, 40) : '' })
      .then((run) => drive(who, run, cfg, req))
      .then((run) => {
        settle(who, run);
        audit(who, 'lexi-run', { run: run.id, agent: run.agent && run.agent.id, status: run.status, steps: (run.steps || []).map((s) => s.tool + ':' + s.status) });
        res.set('Cache-Control', 'no-store').json(publicRun(run));
      })
      .catch((e) => fail(res, e));
  });
  function load(id) { return call('GET', '/runs/' + encodeURIComponent(rid(id))); }
  app.get('/api/lexi/runs/:id', checkApiKey, (req, res) => {
    const who = gate(req, res); if (!who) return;
    load(req.params.id).then((run) => {
      const mine = run.user && run.user.id === who.id;
      const canDecide = run.status === 'needs_approval' && run.pending && mayApprove(who, run.pending.approver, run);
      if (!mine && !who.admin && !canDecide) return res.status(404).json({ error: 'No such run.' });
      res.set('Cache-Control', 'no-store').json(Object.assign(publicRun(run), { canApprove: !!canDecide, approverLabel: run.pending ? approverLabel(run.pending.approver) : '' }));
    }, (e) => fail(res, e));
  });
  app.post('/api/lexi/runs/:id/approve', checkApiKey, (req, res) => {
    const who = gate(req, res); if (!who) return;
    const b = req.body || {};
    const decision = b.decision === 'approve' ? 'approve' : 'reject';
    load(req.params.id).then((run) => {
      if (run.status !== 'needs_approval' || !run.pending) return res.status(409).json({ error: 'This run is not waiting for an approval.' });
      const mine = run.user && run.user.id === who.id;
      const owner = ownerOf(run);
      if (owner.error) return res.status(409).json({ error: 'The person who asked can no longer use LEXI, so it cannot be carried out.' });
      const cfg = configFor(owner);
      run.pending.approver = stricter(run.pending.approver, requiredApprover(cfg, run.pending.tool));
      const may = mayApprove(who, run.pending.approver, run);
      // The person who asked may always withdraw; approving needs the rule.
      if (!may && !(decision === 'reject' && mine)) {
        return res.status(403).json({ error: 'This needs: ' + approverLabel(run.pending.approver) + '.', approver: run.pending.approver });
      }
      const approvalId = decision === 'approve' ? 'AP-' + crypto.randomBytes(8).toString('hex') : '';
      if (approvalId) ledger.set(approvalId, { runId: run.id, stepId: run.pending.stepId, tool: run.pending.tool, by: who.id, byName: who.name, at: Date.now(), used: 0 });
      audit(who, decision === 'approve' ? 'lexi-approved' : 'lexi-rejected', { run: run.id, tool: run.pending.tool, level: run.pending.level, approver: run.pending.approver, owner: run.user && run.user.id, approval: approvalId || undefined, note: b.note ? String(b.note).slice(0, 300) : undefined });
      return call('POST', '/runs/' + encodeURIComponent(run.id) + '/approval', { decision, approver: { id: who.id, name: who.name }, approvalId, note: String(b.note || '').slice(0, 300) })
        .then((r) => drive(owner, r, cfg, req))
        .then((r) => { settle(owner, r); res.set('Cache-Control', 'no-store').json(publicRun(r)); });
    }).catch((e) => fail(res, e));
  });
  app.get('/api/lexi/runs', checkApiKey, (req, res) => {
    const who = gate(req, res); if (!who) return;
    const q = req.query || {};
    const limit = Math.max(1, Math.min(Number(q.limit) || 50, 200));
    if (q.pending) {
      // The approval queue: runs waiting for an approval this person may give.
      return call('GET', '/runs?status=needs_approval&limit=200').then((j) => Promise.all((j.runs || []).map((s) => load(s.id).catch(() => null))))
        .then((runs) => res.set('Cache-Control', 'no-store').json({ runs: runs.filter((r) => r && r.pending && mayApprove(who, r.pending.approver, r)).slice(0, limit)
          .map((r) => ({ id: r.id, at: r.at, user: r.user && r.user.name, agent: r.agent && r.agent.name, message: String(r.message || '').slice(0, 160),
            pending: { label: r.pending.label, level: r.pending.level, approver: r.pending.approver, approverLabel: approverLabel(r.pending.approver), preview: r.pending.preview } })) }))
        .catch((e) => fail(res, e));
    }
    const all = who.admin && q.all;
    const qs = new URLSearchParams({ limit: String(limit) });
    if (!all) qs.set('user', who.id);
    if (q.agent) qs.set('agent', String(q.agent).slice(0, 40));
    if (q.status) qs.set('status', String(q.status).slice(0, 20));
    call('GET', '/runs?' + qs.toString()).then((j) => res.set('Cache-Control', 'no-store').json(j), (e) => fail(res, e));
  });
  app.get('/api/lexi/metrics', checkApiKey, (req, res) => {
    const who = gate(req, res); if (!who) return;
    if (!who.admin) return res.status(403).json({ error: 'Only an administrator sees LEXI monitoring.' });
    const days = Math.max(1, Math.min(Number((req.query || {}).days) || 30, 365));
    call('GET', '/metrics?days=' + days).then((m) => res.set('Cache-Control', 'no-store').json(Object.assign(m, { service: { state: svc.state, error: svc.error, python: PY } })), (e) => fail(res, e));
  });

  return { state: () => ({ state: svc.state, error: svc.error, python: PY }), stop, start, configFor };
}

module.exports = { install };
