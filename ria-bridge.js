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

function install({ app, checkApiKey, signedInUser, access, rawStore, storeList, dataDir, aiAsk, firmName }) {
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
        cwd: ROOT, env: Object.assign({}, process.env, { RIA_TOKEN: token, PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1' }),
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
      if (opts.who) { headers['X-RIA-User'] = encodeURIComponent(opts.who.id); headers['X-RIA-Admin'] = opts.who.admin ? '1' : '0'; }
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
  function who(req) {
    const user = signedInUser(req);
    if (!user) return { error: 401 };
    const p = access.principal(user);
    if (!p) return { error: 401 };
    const m = p.member || {};
    const admin = p.kind === 'admin' || (p.kind === 'partner' && !!p.unrestricted);
    const allowed = admin || !!(m.adminFlags && m.adminFlags.useAiAssistant);
    if (!allowed) return { error: 403 };
    return { user, p, admin, member: m, id: 'u' + user.id, name: m.name || user.name || user.email || ('user ' + user.id) };
  }
  function gate(req, res) {
    const w = who(req);
    if (w.error === 401) { res.status(401).json({ error: 'Sign in first.' }); return null; }
    if (w.error === 403) { res.status(403).json({ error: 'RIA is not enabled for your account. An administrator can turn on “Use the RIA AI Assistant” for you.' }); return null; }
    return w;
  }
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
    keys.forEach((key) => {
      const spec = cat[key];
      if (!spec || !mayReadModule(w, key)) return;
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
    return Object.keys(svc.catalog || {}).filter((k) => mayReadModule(w, k));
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
    const useInternal = b.internal !== false;
    const t0 = Date.now();
    ready().then(() => {
      const allowed = allowedKeys(w);
      return call('POST', '/plan', { who: w, json: { question, datasets, allowed } }).then((r) => {
        const plan = jsonOf(r);
        const keys = useInternal ? (plan.internal || []).filter((k) => allowed.indexOf(k) >= 0) : [];
        const got = internalData(w, keys);
        return call('POST', '/analyze', { who: w, json: { question, datasets, internal: keys.length ? got.data : (useInternal && !datasets.length ? {} : null),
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
    const connector = String((req.body || {}).connector || '').toLowerCase();
    call('GET', '/runs/' + id(req.params.id), { who: w }).then((r) => {
      if (r.status !== 200) return pass(res, r);
      const run = jsonOf(r);
      const brief = summarise(run);
      const system = 'You explain the results of a data analysis to a business user at an Indian financial-services firm. '
        + 'Use ONLY the computed results given. Do not invent numbers, causes or data. If something cannot be concluded from them, say so. '
        + 'Write 4-8 short paragraphs or bullets: what the result means, what may explain it (clearly marked as possibilities), what to check next.';
      aiAsk(connector, system, brief, (out) => {
        if (!out.ok) return res.status(out.status || 502).json({ error: out.message || 'The AI connector did not answer.' });
        call('POST', '/runs/' + id(req.params.id) + '/interpretation', { who: w, json: { text: out.text, connector } }).catch(() => {});
        audit(w, 'explain', { run: run.id, connector, chars: brief.length });
        res.json({ ok: true, text: out.text, connector, label: 'AI interpretation — written by an AI model from the computed results; not source data.' });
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

  return { state: () => ({ state: svc.state, error: svc.error, python: PY }), stop, start };
}

module.exports = { install, MODULE_OF };
