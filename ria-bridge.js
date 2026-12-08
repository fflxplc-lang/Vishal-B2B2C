/* RIA AI — DATA ANALYSIS. The Node half (ria/ is the Python engine,
   public/ria.js the page).

   What this file is responsible for, and the Python service is not:

   1. WHO MAY USE IT. A signed-in person who is an administrator (or a
      partner on L7), or who has been given "Use the RIA AI Assistant".
      Nobody else reaches any /api/ria route.

   2. WHAT BOSS DATA AN ANALYSIS MAY READ. Each store is read through
      access.js exactly as /api/storage reads it for that person — their
      own records, their team's, their partners' — and, for anybody not an
      administrator, only from modules their role may view. Of each record
      only the fields in RIA's catalog (ria/internal.py) are passed on:
      dates, amounts, stages, categories, owners as names, and the client /
      partner name when that client or partner is itself visible. Mobile
      numbers, e-mails, PAN, Aadhaar, addresses, bank details and dates of
      birth never leave this process.

   3. THE PYTHON SERVICE ITSELF. Started on first use (python -m ria.server)
      on 127.0.0.1 with a random token only this process knows, restarted if
      it stops, stopped with BOSS. CRM_RIA=off switches RIA off;
      CRM_RIA_PYTHON names the interpreter (deploy points it at the venv
      with pandas & co.); CRM_RIA_DATA_DIR where datasets live.

   4. THE LOG. Every analysis, upload, deletion, source change and report
      download is one JSON line in ria-audit.log: who, what, which data,
      how many rows — never the data itself. Admins read it from RIA.

   "Explain with AI" sends the computed result (the answer, KPIs, findings
   and the first rows of each result table — never the underlying records)
   through the same privacy-verified connector gate as the RIA assistant,
   and the page labels what comes back as AI interpretation. */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

/* Which module's View permission opens which store to a non-admin. */
const MODULE_OF = {
  leads: 'LMS', websiteFqResults: 'LMS', clients: 'CMS', clientFeedback: 'CMS', communications: 'CMS', clientGoals: 'CMS',
  insPolicies: 'CMS', platformHoldings: 'CMS', platformSips: 'CMS', aumMonthly: 'CMS', reviews: 'RMS', tasks: 'DST',
  queries: 'Queries', recommendations: 'Recommendations', meetings: 'Meetings', callEntries: 'Calls',
  businessEntries: 'Business', transactions: 'Transactions', pjOnboarding: 'Partners', partnerPayouts: 'Partners',
  partnerQueries: 'Partners',
};
const MAX_UPLOAD = 100 * 1024 * 1024;
const MAX_TEXT = 2000;

function install({ app, checkApiKey, signedInUser, access, rawStore, storeList, dataDir, aiAsk, firmName, platform }) {
  const ROOT = __dirname;
  const DATA = process.env.CRM_RIA_DATA_DIR || path.join(dataDir, 'ria-data');
  const AUDIT = process.env.CRM_RIA_AUDIT_FILE || path.join(dataDir, 'ria-audit.log');
  const OFF = String(process.env.CRM_RIA || '').toLowerCase() === 'off';
  const venv = path.join(ROOT, 'ria', '.venv', 'bin', 'python');
  const PY = process.env.CRM_RIA_PYTHON || (fs.existsSync(venv) ? venv : 'python3');
  const token = crypto.randomBytes(24).toString('hex');
  const svc = { state: OFF ? 'off' : 'stopped', port: 0, proc: null, error: '', waiting: [], fails: 0, version: '', catalog: null };

  /* ---- the Python service -------------------------------------------------- */
  function start() {
    if (OFF || svc.state === 'starting' || svc.state === 'ready') return;
    svc.state = 'starting';
    try { fs.mkdirSync(DATA, { recursive: true }); } catch (e) { /* reported by the service */ }
    let proc;
    try {
      proc = spawn(PY, ['-m', 'ria.server', '--port', '0', '--data', DATA], {
        cwd: ROOT, env: Object.assign({}, process.env, { RIA_TOKEN: token, PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1' },
          // The advisor reads the same market feeds as the CRM's live NAVs and prices.
          process.env.CRM_NAV_URL && !process.env.RIA_NAV_URL ? { RIA_NAV_URL: process.env.CRM_NAV_URL } : {},
          process.env.CRM_MARKET_URL && !process.env.RIA_MARKET_URL ? { RIA_MARKET_URL: process.env.CRM_MARKET_URL } : {},
          process.env.CRM_NAV_HISTORY_URL && !process.env.RIA_NAV_HISTORY_URL ? { RIA_NAV_HISTORY_URL: process.env.CRM_NAV_HISTORY_URL } : {}),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (e) { return failed('could not start ' + PY + ': ' + e.message); }
    svc.proc = proc;
    let buf = '', errTail = '';
    const t = setTimeout(() => { if (svc.state === 'starting') { failed('did not start within 60 seconds'); try { proc.kill(); } catch (e) {} } }, 60000);
    proc.stdout.on('data', (d) => {
      if (svc.state !== 'starting') return;
      buf += d.toString();
      const line = buf.split('\n').find((l) => l.indexOf('"ria"') >= 0);
      if (!line) return;
      try {
        const msg = JSON.parse(line);
        clearTimeout(t);
        svc.port = msg.port; svc.version = msg.version; svc.state = 'ready'; svc.error = ''; svc.fails = 0;
        console.log('[ria] analysis service ready on 127.0.0.1:' + svc.port + ' (' + PY + ')');
        loadCatalog().then(() => flush(null), () => flush(null));
      } catch (e) { /* wait for the whole line */ }
    });
    proc.stderr.on('data', (d) => {
      const s = d.toString();
      errTail = (errTail + s).slice(-4000);
      s.split('\n').filter(Boolean).forEach((l) => console.error('[ria] ' + l));
    });
    proc.on('error', (e) => { clearTimeout(t); failed(e.code === 'ENOENT' ? 'Python was not found (' + PY + ')' : e.message); });
    proc.on('exit', (code) => {
      clearTimeout(t);
      if (svc.proc !== proc) return;
      svc.proc = null;
      const was = svc.state;
      const why = /ModuleNotFoundError: No module named '([^']+)'/.exec(errTail);
      failed(why ? 'the Python package "' + why[1] + '" is not installed (pip install -r ria/requirements.txt)' : 'stopped (exit ' + code + ')');
      if (was === 'ready') { svc.state = 'stopped'; }   // it was working: the next request starts it again
    });
  }
  function failed(why) {
    svc.state = 'failed'; svc.error = why; svc.fails++;
    console.error('[ria] analysis service ' + why);
    flush(new Error(why));
  }
  function flush(err) { const w = svc.waiting; svc.waiting = []; w.forEach((f) => f(err)); }
  function ready() {
    if (OFF) return Promise.reject(new Error('RIA analysis is switched off on this server (CRM_RIA=off).'));
    if (svc.state === 'ready') return Promise.resolve();
    // After a failure, try again — but not more than once every 20 seconds.
    if (svc.state === 'failed' && svc.lastTry && Date.now() - svc.lastTry < 20000) return Promise.reject(new Error(svc.error));
    return new Promise((resolve, reject) => {
      svc.waiting.push((e) => (e ? reject(e) : resolve()));
      if (svc.state !== 'starting') { svc.lastTry = Date.now(); start(); }
    });
  }
  function stop() { if (svc.proc) { try { svc.proc.kill('SIGTERM'); } catch (e) {} } }
  process.on('exit', stop);

  function call(method, p, opts) {
    opts = opts || {};
    return ready().then(() => new Promise((resolve, reject) => {
      const body = opts.raw ? opts.raw : (opts.json !== undefined ? Buffer.from(JSON.stringify(opts.json)) : null);
      const headers = Object.assign({ 'X-RIA-Token': token }, opts.headers || {});
      if (opts.who) {
        headers['X-RIA-User'] = encodeURIComponent(opts.who.id); headers['X-RIA-Admin'] = opts.who.admin ? '1' : '0';
        headers['X-RIA-User-Name'] = encodeURIComponent(opts.who.name || ''); headers['X-RIA-Approver'] = opts.who.approver ? '1' : '0';
      }
      if (body) { headers['Content-Length'] = body.length; if (!headers['Content-Type']) headers['Content-Type'] = 'application/json'; }
      const req = http.request({ host: '127.0.0.1', port: svc.port, method, path: p, headers, timeout: opts.timeout || 180000 }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || '', body: Buffer.concat(chunks) }));
      });
      req.on('timeout', () => req.destroy(new Error('The analysis took too long.')));
      req.on('error', (e) => { if (e.code === 'ECONNREFUSED') { svc.state = 'stopped'; } reject(e); });
      if (body) req.write(body);
      req.end();
    }));
  }
  const jsonOf = (r) => { try { return JSON.parse(r.body.toString('utf8')); } catch (e) { return { error: 'Unreadable answer from RIA.' }; } };
  function loadCatalog() {
    return call('GET', '/catalog').then((r) => { svc.catalog = jsonOf(r).catalog || null; });
  }

  /* ---- who is asking ------------------------------------------------------------- */
  function who(req) { return whoOfUser(signedInUser(req)); }
  function whoOfUser(user) {
    if (!user) return { error: 401 };
    const p = access.principal(user);
    if (!p) return { error: 401 };
    const m = p.member || {};
    /* Everyone-scope staff held to their departments (dept-arch.js) read through access.read like anybody else. */
    const admin = (p.kind === 'admin' && !(p.dept && p.dept.applies)) || (p.kind === 'partner' && !!p.unrestricted);
    const allowed = admin || p.kind === 'admin' || !!(m.adminFlags && m.adminFlags.useAiAssistant);
    if (!allowed) return { error: 403 };
    /* Who may approve a recommendation: the same people who approve an asset
       allocation (an administrator, or "Approve Allocations"). */
    const approver = admin || !!(m.adminFlags && m.adminFlags.approveAllocations);
    return { user, p, admin, approver, member: m, id: 'u' + user.id, name: m.name || user.name || user.email || ('user ' + user.id) };
  }
  function gate(req, res) {
    const w = who(req);
    if (w.error === 401) { res.status(401).json({ error: 'Sign in first.' }); return null; }
    if (w.error === 403) { res.status(403).json({ error: 'RIA is not enabled for your account. An administrator can turn on “Use the RIA AI Assistant” for you.' }); return null; }
    return w;
  }
  /* AI Control Center: is this feature on, and for this person's role?
     Checked here for every route, not trusted from the page. */
  function allow(req, res, feature) {
    const P = platform && platform();
    if (!P) return true;
    const c = P.featureCheck(P.whoOf(req), feature);
    if (c.ok) return true;
    res.status(403).json({ error: c.why, feature });
    return false;
  }
  // Which feature an advisor answer belongs to, from the intents RIA detected.
  const ADVISOR_FEATURE = { market: 'market', stock: 'market', compare_funds: 'comparison', fi: 'planning', sip_calc: 'planning', retirement: 'planning',
    goals: 'planning', strategy: 'planning', health: 'planning', overview: 'planning' };
  const advisorFeature = (intents) => ADVISOR_FEATURE[(intents || [])[0]] || 'portfolio';
  function mayReadModule(w, key) {
    if (w.admin) return true;
    const mod = MODULE_OF[key];
    if (!mod) return false;
    const perms = w.member.perms || {};
    return !!(perms[mod] && perms[mod].view);
  }

  /* ---- audit ----------------------------------------------------------------------- */
  function audit(w, action, detail) {
    const line = JSON.stringify(Object.assign({ at: new Date().toISOString(), by: w ? w.id : null, name: w ? w.name : null, action }, detail || {}));
    fs.appendFile(AUDIT, line + '\n', () => {});
  }

  /* ---- BOSS data, as this person may see it ------------------------------------------ */
  function visibleRows(w, key) {
    const raw = rawStore(key);
    if (raw === undefined) return [];
    const text = access.read(key, raw, w.p);
    if (text === null || text === undefined) return [];
    try { const v = JSON.parse(text); return Array.isArray(v) ? v.filter((r) => r && typeof r === 'object' && !r.deletedAt) : []; } catch (e) { return []; }
  }
  function internalData(w, keys) {
    const cat = svc.catalog || {};
    const team = new Map(storeList('team').filter((t) => t && t.id).map((t) => [t.id, t.name || t.id]));
    let clients = null, partners = null;
    const clientMap = () => clients || (clients = new Map((mayReadModule(w, 'clients') ? visibleRows(w, 'clients') : []).map((c) => [c.id, c])));
    const partnerMap = () => partners || (partners = new Map(visibleRows(w, 'pjOnboarding').map((r) => [r.id,
      [r.firstName, r.lastName].filter(Boolean).join(' ').trim() || r.partnerCode || r.name || r.id])));
    const out = {}, counts = {};
    const P = platform && platform();
    keys.forEach((key) => {
      const spec = cat[key];
      if (!spec || !mayReadModule(w, key) || (P && !P.sourceOn(key))) return;
      const rows = visibleRows(w, key);
      const proj = rows.map((r) => {
        const o = {};
        spec.fields.forEach((f) => {
          let v = r[f];
          if (v === undefined || v === null || v === '') return;
          if (spec.owners.indexOf(f) >= 0) v = team.get(v) || (typeof v === 'string' && !/^[A-Z]{2,5}-?\w{4,}$/.test(v) ? v : 'Unassigned');
          if (typeof v === 'string' && v.length > MAX_TEXT) v = v.slice(0, MAX_TEXT);
          if (f === 'schemes' && Array.isArray(v)) v = v.map((s) => ({ amount: s && s.amount }));
          else if (typeof v === 'object') return;
          o[f] = v;
        });
        if (spec.links.indexOf('client') >= 0 && r.clientId) {
          const c = clientMap().get(r.clientId);
          if (c) { o.client = c.cmsName || c.name || 'Client'; if (!r.partnerPobId && c.partnerPobId) o._pob = c.partnerPobId; }
        }
        if (spec.links.indexOf('partner') >= 0) {
          const pid = r.partnerPobId || r.pobId || o._pob || r.partnerId;
          if (pid) { const n = partnerMap().get(pid) || (r.partnerId ? team.get(r.partnerId) : null); if (n) o.partner = n; }
        }
        if (spec.links.indexOf('self_partner') >= 0) o.partner = [r.firstName, r.lastName].filter(Boolean).join(' ').trim() || r.partnerCode || '';
        delete o._pob;
        return o;
      });
      out[key] = { rows: proj, retrievedAt: new Date().toISOString() };
      counts[key] = proj.length;
    });
    return { data: out, counts };
  }
  function allowedKeys(w) {
    const P = platform && platform();
    return Object.keys(svc.catalog || {}).filter((k) => mayReadModule(w, k) && (!P || P.sourceOn(k)));
  }

  /* ---- routes -------------------------------------------------------------------------- */
  const fail = (res, e) => res.status(503).json({ error: 'RIA’s analysis service is not available: ' + (e && e.message ? e.message : e) });
  const pass = (res, r) => {
    res.status(r.status).set('Cache-Control', 'no-store');
    if ((r.type || '').indexOf('application/json') === 0) return res.type('application/json').send(r.body);
    res.type(r.type || 'application/octet-stream').send(r.body);
  };

  app.get('/api/ria/status', checkApiKey, (req, res) => {
    const w = who(req);
    const base = { enabled: !OFF, allowed: !w.error, admin: !!w.admin, state: svc.state, error: svc.error || null, version: svc.version || null };
    if (w.error) return res.json(base);
    ready().then(() => {
      res.json(Object.assign(base, { state: svc.state, version: svc.version, tables: allowedKeys(w).map((k) => ({ key: k, label: svc.catalog[k].label })) }));
    }, (e) => res.json(Object.assign(base, { state: svc.state, error: e.message })));
  });

  // Uploads: the file itself as the body (no base64, no JSON).
  app.post('/api/ria/datasets', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    if (!allow(req, res, 'documents')) return;
    const len = Number(req.get('Content-Length') || 0);
    if (len > MAX_UPLOAD) return res.status(413).json({ error: 'The file is larger than 100 MB.' });
    const chunks = []; let size = 0, over = false;
    req.on('data', (c) => { size += c.length; if (size > MAX_UPLOAD) { over = true; req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (over) return;
      const name = String(req.get('X-RIA-Filename') || 'upload');
      // The page sends the file as application/octet-stream (so no body parser touches it) and its real type here.
      const headers = { 'Content-Type': String(req.get('X-RIA-Mime') || 'application/octet-stream').slice(0, 120), 'X-RIA-Filename': name };
      if (req.get('X-RIA-Name')) headers['X-RIA-Name'] = String(req.get('X-RIA-Name'));
      if (req.get('X-RIA-Dataset')) headers['X-RIA-Dataset'] = String(req.get('X-RIA-Dataset')).replace(/[^\w-]/g, '');
      call('POST', '/ingest', { who: w, raw: Buffer.concat(chunks), headers, timeout: 300000 }).then((r) => {
        const j = jsonOf(r);
        audit(w, 'upload', { file: decodeURIComponent(name).slice(0, 200), bytes: size, ok: r.status === 200,
          dataset: j.dataset && j.dataset.id, version: j.versionId, rows: j.tables ? j.tables.reduce((n, t) => n + t.rows, 0) : 0,
          error: r.status === 200 ? undefined : j.error });
        pass(res, r);
      }, (e) => fail(res, e));
    });
    req.on('error', () => {});
  });

  const proxy = (method, mk, action) => (req, res) => {
    const w = gate(req, res); if (!w) return;
    const target = mk(req, w);
    const opts = { who: w };
    if (method !== 'GET' && method !== 'DELETE') opts.json = req.body || {};
    call(method, target, opts).then((r) => {
      if (action) audit(w, action, { target: target.split('?')[0], ok: r.status === 200 });
      pass(res, r);
    }, (e) => fail(res, e));
  };
  const id = (v) => encodeURIComponent(String(v || '').replace(/[^\w-]/g, ''));
  const qs = (req, keys) => { const u = new URLSearchParams(); keys.forEach((k) => { if (req.query[k] !== undefined) u.set(k, String(req.query[k])); }); const s = u.toString(); return s ? '?' + s : ''; };

  app.get('/api/ria/datasets', checkApiKey, proxy('GET', (req) => '/datasets' + qs(req, ['all'])));
  app.get('/api/ria/datasets/:id', checkApiKey, proxy('GET', (req) => '/datasets/' + id(req.params.id)));
  app.patch('/api/ria/datasets/:id', checkApiKey, proxy('PATCH', (req) => '/datasets/' + id(req.params.id), 'dataset-change'));
  app.delete('/api/ria/datasets/:id', checkApiKey, proxy('DELETE', (req) => '/datasets/' + id(req.params.id), 'dataset-delete'));
  app.patch('/api/ria/datasets/:id/versions/:vid', checkApiKey,
    proxy('PATCH', (req) => '/datasets/' + id(req.params.id) + '/versions/' + id(req.params.vid), 'version-exclude'));
  app.get('/api/ria/datasets/:id/text', checkApiKey, proxy('GET', (req) => '/datasets/' + id(req.params.id) + '/text'));
  app.get('/api/ria/datasets/:id/compare', checkApiKey, proxy('GET', (req) => '/datasets/' + id(req.params.id) + '/compare' + qs(req, ['a', 'b'])));
  app.get('/api/ria/runs', checkApiKey, proxy('GET', (req) => '/runs' + qs(req, ['all', 'limit'])));
  app.get('/api/ria/runs/:id', checkApiKey, proxy('GET', (req) => '/runs/' + id(req.params.id)));
  app.get('/api/ria/models', checkApiKey, proxy('GET', () => '/models'));
  app.post('/api/ria/retrain', checkApiKey, proxy('POST', () => '/retrain', 'retrain'));
  app.get('/api/ria/sources', checkApiKey, proxy('GET', () => '/sources'));
  const adminOnly = (h) => (req, res) => {
    const w = gate(req, res); if (!w) return;
    if (!w.admin) return res.status(403).json({ error: 'Only an administrator can manage external sources.' });
    h(req, res);
  };
  app.post('/api/ria/sources', checkApiKey, adminOnly(proxy('POST', () => '/sources', 'source-save')));
  app.delete('/api/ria/sources/:id', checkApiKey, adminOnly(proxy('DELETE', (req) => '/sources/' + id(req.params.id), 'source-delete')));
  app.post('/api/ria/sources/:id/refresh', checkApiKey, adminOnly(proxy('POST', (req) => '/sources/' + id(req.params.id) + '/refresh', 'source-refresh')));

  // Downloads, named for saving.
  app.get('/api/ria/runs/:id/:file', checkApiKey, (req, res) => {
    const file = req.params.file;
    if (file !== 'report.html' && file !== 'tables.csv') return res.status(404).json({ error: 'not found' });
    const w = gate(req, res); if (!w) return;
    call('GET', '/runs/' + id(req.params.id) + '/' + file + qs(req, ['block']) + (file === 'report.html' ? (req.query.block ? '&' : '?') + 'firm=' + encodeURIComponent(firmName ? firmName() : 'BOSS') : ''), { who: w })
      .then((r) => {
        audit(w, 'download', { run: req.params.id, file, ok: r.status === 200 });
        if (r.status === 200) res.set('Content-Disposition', (req.query.view ? 'inline' : 'attachment') + '; filename="RIA-' + id(req.params.id) + '-' + file.replace('tables.', 'tables.') + '"');
        pass(res, r);
      }, (e) => fail(res, e));
  });

  // The analysis: plan what BOSS data it needs, hand over what this person may see, run.
  app.post('/api/ria/analyze', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    const b = req.body || {};
    const question = String(b.question || '').trim().slice(0, 1000);
    if (!question) return res.status(400).json({ error: 'Ask a question.' });
    const datasets = (Array.isArray(b.datasets) ? b.datasets : []).map((d) => String(d).replace(/[^\w-]/g, '')).filter(Boolean).slice(0, 10);
    if (!allow(req, res, datasets.length ? 'documents' : 'analytics')) return;
    const useInternal = b.internal !== false;
    const t0 = Date.now();
    ready().then(() => {
      const allowed = allowedKeys(w);
      return call('POST', '/plan', { who: w, json: { question, datasets, allowed } }).then((r) => {
        const plan = jsonOf(r);
        const intents = (plan.parsed && plan.parsed.intents) || [];
        if (intents.indexOf('sentiment') >= 0 && !allow(req, res, 'sentiment')) return;
        if (intents.indexOf('forecast') >= 0 && !allow(req, res, 'predictive')) return;
        const keys = useInternal ? (plan.internal || []).filter((k) => allowed.indexOf(k) >= 0) : [];
        const got = internalData(w, keys);
        // Another person's upload in a reference this person may use: authorised here, read as theirs.
        const grant = knowledge.grantsFor(w, datasets);
        return call('POST', '/analyze', { who: w, headers: grant.length ? { 'X-RIA-Grant': grant.join(',') } : undefined, json: { question, datasets, internal: keys.length ? got.data : (useInternal && !datasets.length ? {} : null),
          options: b.options || {} }, timeout: 300000 }).then((r2) => {
          const j = jsonOf(r2);
          audit(w, 'analyze', { question: question.slice(0, 300), datasets, internal: got.counts, external: !!(plan.parsed && plan.parsed.external),
            run: j.id, intents: j.intents, ok: r2.status === 200, ms: Date.now() - t0, insufficient: (j.insufficient || []).length });
          pass(res, r2);
        });
      });
    }).catch((e) => fail(res, e));
  });

  // "Explain with AI": the computed result goes to the assistant's privacy-verified connector, never the records.
  app.post('/api/ria/runs/:id/explain', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    if (typeof aiAsk !== 'function') return res.status(409).json({ error: 'No AI connector is available on this server.' });
    if (!allow(req, res, 'analytics')) return;
    const connector = String((req.body || {}).connector || '').toLowerCase();
    call('GET', '/runs/' + id(req.params.id), { who: w }).then((r) => {
      if (r.status !== 200) return pass(res, r);
      const run = jsonOf(r);
      const brief = summarise(run);
      const P = platform && platform();
      const system = (P && P.promptText('explain')) || 'You explain the results of a data analysis to a business user at an Indian financial-services firm. '
        + 'Use ONLY the computed results given. Do not invent numbers, causes or data. If something cannot be concluded from them, say so. '
        + 'Write 4-8 short paragraphs or bullets: what the result means, what may explain it (clearly marked as possibilities), what to check next.';
      aiAsk(connector || 'auto', system, brief, (out) => {
        if (!out.ok) return res.status(out.status || 502).json({ error: out.message || 'The AI connector did not answer.' });
        const used = out.connector || connector;
        call('POST', '/runs/' + id(req.params.id) + '/interpretation', { who: w, json: { text: out.text, connector: used } }).catch(() => {});
        audit(w, 'explain', { run: run.id, connector: used, chars: brief.length });
        res.json({ ok: true, text: out.text, connector: used, fallback: !!out.fallback, label: 'AI interpretation — written by an AI model from the computed results; not source data.' });
      });
    }, (e) => fail(res, e));
  });
  function summarise(run) {
    const lines = ['Question: ' + run.question, 'Computed answer: ' + (run.answer || '')];
    (run.blocks || []).forEach((b) => {
      if (b.type === 'kpis') lines.push('Figures: ' + (b.items || []).map((i) => i.label + ' = ' + i.value).join('; '));
      if (b.type === 'table') lines.push('Table "' + b.title + '": ' + (b.columns || []).join(' | ') + '\n' + (b.rows || []).slice(0, 12).map((r) => r.join(' | ')).join('\n'));
      if (b.type === 'chart') lines.push('Chart: ' + b.chart.title);
    });
    (run.insights || []).forEach((i) => lines.push('Finding: ' + i.text));
    (run.warnings || []).forEach((x) => lines.push('Limitation: ' + x));
    (run.sources || []).forEach((s) => lines.push('Source: ' + s.name + ' (' + (s.kindLabel || s.kind) + ', ' + (s.rows || '?') + ' rows)'));
    return lines.join('\n').slice(0, 24000);
  }

  // The log, for administrators.
  app.get('/api/ria/audit', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    if (!w.admin) return res.status(403).json({ error: 'Only an administrator can read the RIA log.' });
    fs.readFile(AUDIT, 'utf8', (err, text) => {
      const rows = (err ? '' : text).split('\n').filter(Boolean).slice(-500).reverse().map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
      res.set('Cache-Control', 'no-store').json({ rows });
    });
  });

  /* =========================================================================
     THE FINANCIAL ADVISOR (ria/advisor): a client's or a family's portfolio,
     goals and plan, the firm's policy, market data, and the review record.
     ========================================================================= */
  let POLICY = null;
  try { POLICY = require('./public/boss-policy.js'); } catch (e) { console.error('[ria] the investment policy could not be read:', e.message); }
  // The policy's numbers an administrator may set (AI Control Center → Financial), validated there.
  const finance = () => { const X = platform && platform(); return (X && X.finance()) || {}; };
  function policyData() {
    const cfg = (storeValueSafe('config') || {});
    const P = POLICY || {};
    return { policy: P.BOSS_POLICY || [], cats: P.LEXI_CATS || [], catOfLine: P.LEXI_CAT_OF_LINE || {}, notRecommended: P.LEXI_NOT_RECOMMENDED || [],
      target: finance().targets || P.LEXI_TARGET || null, zones: P.LEXI_ZONES || [], aliases: (P.LEXI_ALIAS || []).map((a) => [a[0].source, a[1]]),
      drop: P.LEXI_DROP ? Array.from(P.LEXI_DROP) : null, zone: cfg.marketZone || null };
  }
  function storeValueSafe(key) {
    const raw = rawStore(key);
    if (raw === undefined) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }
  const clientName = (c) => (c && (c.cmsName || [c.firstName, c.lastName].filter(Boolean).join(' ').trim() || c.name)) || 'Client';
  function visibleClients(w) { return mayReadModule(w, 'clients') ? visibleRows(w, 'clients') : []; }
  function ageOf(dob) {
    const d = new Date(dob);
    if (!dob || isNaN(d)) return null;
    const n = new Date();
    let a = n.getFullYear() - d.getFullYear();
    if (n.getMonth() < d.getMonth() || (n.getMonth() === d.getMonth() && n.getDate() < d.getDate())) a--;
    return a >= 0 && a < 120 ? a : null;
  }
  const n2 = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(/[,₹\s]/g, '')); return isFinite(x) ? x : 0; };
  /* The financial plan's inputs (record.formData[type]: dotted keys), as rows. */
  function planOf(rec, lead) {
    const pick = (r) => {
      const fd = r && r.formData && typeof r.formData === 'object' ? r.formData : null;
      if (!fd) return null;
      const rounds = Array.isArray(r.planRounds) ? r.planRounds : [];
      const type = (rounds.length && rounds[rounds.length - 1].type) || Object.keys(fd)[0];
      return fd[type] || fd[Object.keys(fd)[0]] || null;
    };
    const held = pick(rec) || pick(lead);
    if (!held) return null;
    const rows = {};
    Object.keys(held).forEach((k) => {
      const m = /^(expenses|loans|income|aspGoals|family|taxes|otherLiab|finAssets\.\w+|nonFin\.\w+)\.(\d+)\.(\w+)$/.exec(k);
      if (!m) return;
      ((rows[m[1]] = rows[m[1]] || [])[+m[2]] = rows[m[1]][+m[2]] || {})[m[3]] = held[k];
    });
    const list = (k) => (rows[k] || []).filter(Boolean);
    const sumOf = (prefix) => Object.keys(rows).filter((k) => k.startsWith(prefix)).reduce((t, k) => t + list(k).reduce((u, r) => u + n2(r.value || r.amt || r.cv), 0), 0);
    return {
      income: list('income').map((r) => ({ desc: r.desc || '', gross: n2(r.gross) })),
      expenses: list('expenses').map((r) => ({ desc: r.desc || '', mode: r.mode || 'Monthly', amt: n2(r.amt) })),
      loans: list('loans').map((r) => ({ type: r.type || '', out: n2(r.out), emi: n2(r.emi), months: n2(r.months), rate: n2(r.rate) })),
      dependents: list('family').slice(1).map((r) => ({ relation: r.relation || '', age: ageOf(r.dob) })),
      goals: list('aspGoals').map((r) => ({ name: r.desc || r.type || 'Goal', year: n2(r.year) || null, pv: n2(r.pv), fromPlan: true })),
      bank: list('finAssets.bank').reduce((t, r) => t + n2(r.value), 0),
      assetsTotal: sumOf('finAssets.small') + sumOf('finAssets.other') + sumOf('nonFin.inv'),
    };
  }
  /* One client, or their whole family: what the advisor may read, as this person sees it. */
  function bundleFor(w, clientId, family) {
    const clients = visibleClients(w);
    const byId = new Map(clients.map((c) => [c.id, c]));
    const c = byId.get(clientId);
    if (!c) return null;
    let members = [c], headId = c.id, hidden = 0;
    if (family) {
      headId = c.familyHeadLookup && byId.has(c.familyHeadLookup) ? c.familyHeadLookup : c.id;
      const all = storeValueSafe('clients') || [];
      const fam = all.filter((x) => x && !x.deletedAt && (x.id === headId || x.familyHeadLookup === headId));
      members = fam.filter((x) => byId.has(x.id)).map((x) => byId.get(x.id));
      hidden = fam.length - members.length;
      if (!members.some((x) => x.id === c.id)) members.push(c);
    }
    const team = new Map(storeList('team').filter((t) => t && t.id).map((t) => [t.id, t.name || t.id]));
    const leads = new Map(visibleRows(w, 'leads').map((l) => [l.id, l]));
    const holdings = visibleRows(w, 'platformHoldings'), sips = visibleRows(w, 'platformSips');
    const goals = visibleRows(w, 'clientGoals'), ins = visibleRows(w, 'insPolicies');
    const out = members.map((m) => {
      const lead = m.convertedFromLeadId ? leads.get(m.convertedFromLeadId) : null;
      const plan = planOf(m, lead);
      return {
        id: m.id, name: clientName(m), isHead: m.id === headId, relation: m.id === headId ? 'Head' : (m.relationshipWithFamilyHead || 'Member'),
        age: ageOf(m.dob), riskProfile: m.riskProfile || '', iseqScore: m.iseqScore || null, iseqCategory: m.iseqCategory || '', iseqProfileDate: m.iseqProfileDate || '',
        fqScore: (lead && lead.fqScore) || m.fqScore || null, fqCategory: (lead && lead.fqCategory) || m.fqCategory || '',
        annualIncome: n2(m.annualIncome), rm: team.get(m.rmName) || '',
        holdings: holdings.filter((h) => h.clientId === m.id).map((h) => ({ id: h.id, platform: h.platform || '', product: h.product || '', schemeName: h.schemeName || '',
          isin: h.isin || '', units: h.units || h.balanceUnits || h.unitBalance || null, invested: h.invested, current: h.current || h.currentValue || h.marketValue,
          xirr: h.xirr, reportAsOn: h.reportAsOn || '', asOf: h.asOf || '', sleeves: h.sleeves || null })),
        sips: sips.filter((x) => x.clientId === m.id).map((x) => ({ schemeName: x.schemeName || '', isin: x.isin || '', amount: x.amount, monthlyAmount: x.monthlyAmount,
          frequency: x.frequency || '', status: x.status || '', startDate: x.startDate || '', endDate: x.endDate || '', invested: x.invested, current: x.current, platform: x.platform || '' })),
        goals: goals.filter((g) => g.clientId === m.id).map((g) => ({ name: g.name || 'Goal', target: g.target, targetDate: g.targetDate || '', priority: g.priority || '' }))
          .concat(plan ? plan.goals : []),
        insurance: ins.filter((p) => p.clientId === m.id).map((p) => ({ category: p.insCategory || '', type: p.insLifeType || p.insHealthType || '', plan: p.insPlanName || '',
          company: p.insCompany || '', sumAssured: p.insSumAssured, premium: p.insPremium, frequency: p.insPremiumFrequency || '', status: p.status || '' })),
        plan,
      };
    });
    return { scope: family ? 'family' : 'client', clientId: c.id, hiddenMembers: hidden, members: out };
  }
  /* Every client this person can see, lightly (holdings and risk profile only), for book-wide questions. */
  const BOOK_RX = /\b(all (my |our )?clients|across (my |our |the )?(clients|book)|company[- ]wide|book[- ]wide|investment trends|my book|whole book|firm[- ]wide)\b/i;
  function bookBundle(w) {
    const clients = visibleClients(w).slice(0, 2000);
    const byClient = new Map();
    visibleRows(w, 'platformHoldings').forEach((h) => { if (!byClient.has(h.clientId)) byClient.set(h.clientId, []); byClient.get(h.clientId).push(h); });
    return { book: true, clients: clients.filter((c) => byClient.has(c.id)).map((c) => ({ scope: 'client', clientId: c.id, members: [{
      id: c.id, name: clientName(c), isHead: true, riskProfile: c.riskProfile || '', iseqCategory: c.iseqCategory || '',
      holdings: byClient.get(c.id).map((h) => ({ id: h.id, platform: h.platform || '', product: h.product || '', schemeName: h.schemeName || '', isin: h.isin || '',
        units: h.units || h.balanceUnits || h.unitBalance || null, invested: h.invested, current: h.current || h.currentValue || h.marketValue, xirr: h.xirr,
        reportAsOn: h.reportAsOn || '', sleeves: h.sleeves || null })), sips: [] }] })) };
  }
  function resolveClient(w, question, clientId) {
    const clients = visibleClients(w);
    if (clientId) return clients.find((c) => c.id === clientId) || null;
    const q = ' ' + String(question || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ') + ' ';
    const hits = clients.filter((c) => { const n = clientName(c).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim(); return n.length > 3 && q.indexOf(' ' + n + ' ') >= 0; });
    return hits.length === 1 ? hits[0] : null;
  }
  function familyInfo(clients, c) {
    const head = c.familyHeadLookup || c.id;
    const size = clients.filter((x) => x.id === head || x.familyHeadLookup === head).length;
    return { familyHead: head, familySize: size };
  }

  /* Saved references: named sets of kept documents, used again without uploading (ria-references.js). */
  const knowledge = require('./ria-references').install({ app, checkApiKey, gate, call, jsonOf, visibleClients, clientName, audit, dataDir: DATA, platform, storeList });

  app.get('/api/ria/clients', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    const q = String(req.query.q || '').toLowerCase().trim();
    const clients = visibleClients(w);
    const rows = clients.filter((c) => !q || clientName(c).toLowerCase().includes(q)).slice(0, 25)
      .map((c) => Object.assign({ id: c.id, name: clientName(c), riskProfile: c.riskProfile || '' }, familyInfo(clients, c)));
    res.set('Cache-Control', 'no-store').json({ clients: rows, total: clients.length });
  });

  app.post('/api/ria/advise', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    const b = req.body || {};
    const question = String(b.question || '').trim().slice(0, 1000);
    if (!question) return res.status(400).json({ error: 'Ask a question.' });
    if (!allow(req, res, 'advisory')) return;
    const c = resolveClient(w, question, b.clientId ? String(b.clientId) : '');
    if (b.clientId && !c) return res.status(403).json({ error: 'That client is not within your access.' });
    const family = !!b.family || /\b(family|parivar|household|combined)\b/i.test(question);
    const book = !c && BOOK_RX.test(question);
    const bundle = c ? bundleFor(w, c.id, family) : book ? bookBundle(w) : null;
    const t0 = Date.now();
    call('POST', '/advise', { who: w, json: { question, bundle, policy: policyData(), options: b.options || {} }, timeout: 300000 }).then((r) => {
      const j = jsonOf(r);
      if (bundle && bundle.hiddenMembers && j && Array.isArray(j.warnings))
        j.warnings.push(bundle.hiddenMembers + ' family member(s) are outside your access and are not included.');
      audit(w, 'advise', { question: question.slice(0, 300), client: c ? c.id : null, clientName: c ? clientName(c) : null, scope: book ? 'book' : bundle ? bundle.scope : null,
        members: book ? bundle.clients.length : bundle ? bundle.members.length : 0, run: j.id, ok: r.status === 200, ms: Date.now() - t0 });
      if (r.status === 200 && !allow(req, res, advisorFeature(j.intents))) return;
      if (r.status === 200) { j.client = c ? { id: c.id, name: clientName(c), scope: bundle.scope, members: bundle.members.map((m) => m.name) } : null; return res.json(j); }
      pass(res, r);
    }, (e) => fail(res, e));
  });

  /* The review record. A record is visible to whoever may see its client. */
  const visibleIds = (w) => (w.admin ? null : visibleClients(w).map((c) => c.id));
  function checkAdvice(w, id) {
    return call('GET', '/advice/' + encodeURIComponent(id), { who: w }).then((r) => {
      if (r.status !== 200) return { r };
      const a = jsonOf(r).advice;
      const ids = visibleIds(w);
      if (ids && a.client_id && ids.indexOf(a.client_id) < 0) return { forbidden: true };
      return { a };
    });
  }
  app.post('/api/ria/advice', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    if (!allow(req, res, 'recommendations')) return;
    const b = req.body || {};
    call('GET', '/runs/' + id(b.run), { who: w }).then((r) => {
      if (r.status !== 200) return pass(res, r);
      const run = jsonOf(r);
      const ids = visibleIds(w);
      if (!run.client || !run.client.id || (ids && ids.indexOf(run.client.id) < 0)) return res.status(403).json({ error: 'That client is not within your access.' });
      return call('POST', '/advice', { who: w, json: { run: run.id, submit: !!b.submit, note: String(b.note || '').slice(0, 500) } }).then((r2) => {
        const j = jsonOf(r2);
        audit(w, 'advice-save', { run: run.id, advice: j.advice && j.advice.id, client: run.client.id, submit: !!b.submit, ok: r2.status === 200 });
        pass(res, r2);
      });
    }).catch((e) => fail(res, e));
  });
  app.get('/api/ria/advice', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    call('POST', '/advice/list', { who: w, json: { client_ids: visibleIds(w), status: req.query.status || null } }).then((r) => pass(res, r), (e) => fail(res, e));
  });
  app.get('/api/ria/advice/:id', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    checkAdvice(w, req.params.id).then((x) => {
      if (x.r) return pass(res, x.r);
      if (x.forbidden) return res.status(403).json({ error: 'That client is not within your access.' });
      res.set('Cache-Control', 'no-store').json({ advice: x.a, mayApprove: w.approver && (w.admin || x.a.created_by !== w.id), me: w.id });
    }).catch((e) => fail(res, e));
  });
  app.post('/api/ria/advice/:id/act', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    if (!allow(req, res, 'recommendations')) return;
    const b = req.body || {};
    checkAdvice(w, req.params.id).then((x) => {
      if (x.r) return pass(res, x.r);
      if (x.forbidden) return res.status(403).json({ error: 'That client is not within your access.' });
      const consent = b.consent && typeof b.consent === 'object' ? { mode: String(b.consent.mode || '').slice(0, 60), date: String(b.consent.date || '').slice(0, 10),
        reference: String(b.consent.reference || '').slice(0, 200) } : null;
      return call('POST', '/advice/' + id(req.params.id) + '/act', { who: w, json: { action: String(b.action || ''), note: String(b.note || '').slice(0, 1000),
        decisions: b.decisions && typeof b.decisions === 'object' ? b.decisions : null, consent, override: !!b.override } }).then((r) => {
        const j = jsonOf(r);
        audit(w, 'advice-' + String(b.action || ''), { advice: req.params.id, client: x.a.client_id, ok: r.status === 200, error: r.status === 200 ? undefined : j.error });
        pass(res, r);
      });
    }).catch((e) => fail(res, e));
  });
  app.get('/api/ria/advice/:id/compliance', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    checkAdvice(w, req.params.id).then((x) => {
      if (x.r) return pass(res, x.r);
      if (x.forbidden) return res.status(403).json({ error: 'That client is not within your access.' });
      return call('GET', '/advice/' + id(req.params.id) + '/compliance', { who: w }).then((r) => pass(res, r));
    }).catch((e) => fail(res, e));
  });
  /* The client-ready report of an approved recommendation, to share with the client. */
  app.get('/api/ria/advice/:id/report.html', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    checkAdvice(w, req.params.id).then((x) => {
      if (x.r) return pass(res, x.r);
      if (x.forbidden) return res.status(403).json({ error: 'That client is not within your access.' });
      return call('GET', '/advice/' + id(req.params.id) + '/report.html?firm=' + encodeURIComponent(firmName ? firmName() : 'BOSS'), { who: w }).then((r) => {
        audit(w, 'advice-report', { advice: req.params.id, client: x.a.client_id, ok: r.status === 200 });
        if (r.status === 200) res.set('Content-Disposition', (req.query.view ? 'inline' : 'attachment') + '; filename="Recommendation-' + id(req.params.id) + '.html"');
        pass(res, r);
      });
    }).catch((e) => fail(res, e));
  });
  app.get('/api/ria/compliance', checkApiKey, proxy('GET', () => '/compliance'));
  app.post('/api/ria/compliance', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    if (!w.admin) return res.status(403).json({ error: 'Only an administrator changes the compliance settings.' });
    proxy('POST', () => '/compliance', 'compliance-change')(req, res);
  });
  app.get('/api/ria/alerts', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    call('POST', '/alerts/list', { who: w, json: { client_ids: visibleIds(w) } }).then((r) => pass(res, r), (e) => fail(res, e));
  });
  app.post('/api/ria/alerts/:id/resolve', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    call('POST', '/alerts/list', { who: w, json: { client_ids: visibleIds(w), resolved: true } }).then((r) => {
      const a = (jsonOf(r).alerts || []).find((x) => x.id === req.params.id);
      if (!a) return res.status(404).json({ error: 'No such alert.' });
      return call('POST', '/alerts/' + id(req.params.id) + '/resolve', { who: w }).then((r2) => { audit(w, 'alert-resolve', { alert: req.params.id, client: a.client_id }); pass(res, r2); });
    }).catch((e) => fail(res, e));
  });
  app.get('/api/ria/advisor/dashboard', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    const ids = visibleIds(w);
    Promise.all([call('POST', '/advice/list', { who: w, json: { client_ids: ids } }), call('POST', '/alerts/list', { who: w, json: { client_ids: ids } }),
      call('GET', '/market/status', { who: w }), call('GET', '/assumptions', { who: w }),
      (w.approver || w.admin) ? call('GET', '/evaluation', { who: w }) : Promise.resolve(null), call('GET', '/compliance', { who: w })]).then(([a, al, ms, as, ev, cs]) => {
      const advice = jsonOf(a).advice || [];
      res.set('Cache-Control', 'no-store').json({ advice, alerts: jsonOf(al).alerts || [], market: jsonOf(ms), assumptions: jsonOf(as).assumptions || {},
        evaluation: ev ? jsonOf(ev) : null, compliance: jsonOf(cs), approver: w.approver, admin: w.admin, me: w.id,
        pending: advice.filter((x) => x.status === 'Pending Internal Approval' && (w.admin || x.created_by !== w.id) && w.approver) });
    }).catch((e) => fail(res, e));
  });
  app.get('/api/ria/market', checkApiKey, proxy('GET', () => '/market/status'));
  app.post('/api/ria/market/refresh', checkApiKey, adminOnly(proxy('POST', () => '/market/refresh', 'market-refresh')));
  app.get('/api/ria/assumptions', checkApiKey, proxy('GET', () => '/assumptions'));
  app.post('/api/ria/assumptions', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    if (!w.admin) return res.status(403).json({ error: 'Only an administrator changes the assumptions.' });
    proxy('POST', () => '/assumptions', 'assumption-change')(req, res);
  });
  app.post('/api/ria/evaluate', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    if (!w.admin && !w.approver) return res.status(403).json({ error: 'Only an approver or administrator runs the evaluation.' });
    proxy('POST', () => '/evaluate' + qs(req, ['min_days']), 'evaluate')(req, res);
  });
  app.get('/api/ria/evaluation', checkApiKey, proxy('GET', () => '/evaluation'));
  app.post('/api/ria/rules', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    if (!w.admin) return res.status(403).json({ error: 'Only an administrator changes the rule thresholds.' });
    proxy('POST', () => '/rules', 'rules-change')(req, res);
  });

  /* MONITORING: once a day, every client with a live recommendation is read
     again (as an administrator would see them) for drift, policy changes,
     goals coming due and reviews falling due; alerts go to whoever may see
     that client. Run by hand from the advisor dashboard by an administrator. */
  const SYSTEM = { p: { kind: 'admin', unrestricted: true }, admin: true, approver: false, member: {}, id: 'system', name: 'RIA monitoring' };
  async function monitorAll() {
    await ready();
    const r = await call('GET', '/monitor/clients', { who: SYSTEM });
    const ids = jsonOf(r).clients || [];
    let alerts = 0;
    for (const cid of ids) {
      const bundle = bundleFor(SYSTEM, cid, true);
      if (!bundle) continue;
      const head = bundle.members.find((m) => m.isHead) || bundle.members[0];
      const m = await call('POST', '/monitor', { who: SYSTEM, json: { bundle, policy: policyData(), client_name: head ? head.name : '' } });
      alerts += (jsonOf(m).alerts || []).length;
    }
    audit(SYSTEM, 'monitor', { clients: ids.length, alerts });
    return { clients: ids.length, alerts };
  }
  let lastMonitorDay = '';
  if (!OFF && String(process.env.CRM_RIA_MONITOR || '').toLowerCase() !== 'off') {
    setInterval(() => {
      const ist = new Date(Date.now() + 330 * 60000), day = ist.toISOString().slice(0, 10);
      if (day === lastMonitorDay || ist.getUTCHours() < 6) return;
      lastMonitorDay = day;
      monitorAll().catch((e) => console.error('[ria] monitoring:', e.message));
    }, 60 * 60 * 1000).unref();
  }
  app.post('/api/ria/monitor/run', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    if (!w.admin) return res.status(403).json({ error: 'Only an administrator runs monitoring by hand.' });
    monitorAll().then((r) => res.json(Object.assign({ ok: true }, r)), (e) => fail(res, e));
  });

  /* A knowledge document (any common format) -> plain text, by RIA's readers.
     resolve({ok, text, kind, notes} | {ok:false, status, message}). */
  function extract(buf, name, mime) {
    return call('POST', '/extract', { raw: buf, headers: { 'Content-Type': String(mime || 'application/octet-stream').slice(0, 120), 'X-RIA-Filename': encodeURIComponent(name) }, timeout: 300000 })
      .then((r) => { const j = jsonOf(r); return r.status === 200 ? Object.assign({ ok: true }, j) : { ok: false, status: r.status === 422 ? 422 : 502, message: j.error || 'The file could not be read.' }; },
        (e) => ({ ok: false, status: 503, message: 'RIA’s document reader is not available: ' + e.message }));
  }
  // Market data on the schedule set in AI Control Center → Data sources.
  let lastRefresh = Date.now();
  if (!OFF) setInterval(() => {
    const P = platform && platform();
    const h = P ? P.marketRefreshHours() : null;
    if (!h || svc.state !== 'ready' || Date.now() - lastRefresh < h * 3600000) return;
    lastRefresh = Date.now();
    call('POST', '/market/refresh', { who: SYSTEM, json: {} }).catch(() => {});
  }, 10 * 60 * 1000).unref();

  /* For LEXI (lexi-bridge.js): the same permission-scoped readers, so an agent
     sees exactly what this person sees in RIA and in BOSS. */
  const scoped = { whoOfUser, visibleRows, visibleClients, bundleFor, policyData, mayReadModule, clientName, storeValueSafe,
    market: () => call('GET', '/market/status', { timeout: 20000 }).then((r) => (r.status === 200 ? jsonOf(r) : Promise.reject(new Error(jsonOf(r).error || 'HTTP ' + r.status)))) };
  return { state: () => ({ state: svc.state, error: svc.error, python: PY }), stop, start, extract, scoped, knowledge, whoReq: who };
}

module.exports = { install, MODULE_OF };
