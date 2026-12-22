/* CLIENT DOCUMENTS KEPT IN ONEDRIVE (08-12-2026).

   The documents a client sends with their CIF (PAN, Aadhaar, cheque…), from their own link or
   uploaded by staff, are stored in the firm's OneDrive through the Microsoft 365 connection
   (Setup › Connections), and nowhere else for good:

     <docs folder>/<client's full name>/<document line>/<file>

   - The client's folder is found or made on the first upload, named with their full name. An
     existing folder of that name is reused unless it already holds another client's documents
     (then "<name> (<record id>)"). Its OneDrive id is kept with each document, so a folder renamed
     or moved in OneDrive is still found.
   - BOSS keeps only the note of each document (cifFile.<id>: whose, which line, name, type, size,
     when, by whom, the OneDrive item id and path) — never the file. The note's JSON starts with
     token and recordId, as access.js reads it.
   - Opening or downloading streams the file from OneDrive through this server to whoever may, with
     no-store headers; no OneDrive link ever reaches the browser and nothing is written to disk.
   - A file OneDrive could not take (not connected, or failing after retries) waits in a private
     queue folder outside the data folder (0600) and is sent again every few minutes; it is deleted
     from the queue the moment OneDrive has it. That queue is the only copy ever held here, and only
     until it is delivered.
   - Opening a client's documents checks each against OneDrive: renamed or moved there is followed,
     deleted there is shown as missing.
   - Who may: the record-level access of access.js (only clients the person sees), then the
     roles named for view / download / upload / delete in Setup › Settings › Client Documents
     (docs.viewRoles, docs.downloadRoles, docs.uploadRoles, docs.deleteRoles), optionally only for some
     departments (docs.departments). An action with no roles named keeps the CMS (or LMS) module permissions: view and download ← View,
     upload ← Upload, Edit or Create, delete ← Delete. Admins and scope "all" may do everything.
   - Every upload, view, download and delete is written to the audit log.
   - Documents uploaded before this (the file inside the note, "dataUrl") still open; an admin can
     move them to OneDrive (POST /api/client-docs/move-legacy, asked to confirm in the page).

   The app registration needs the Files.ReadWrite.All application permission, with admin consent. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = /^(image\/(png|jpe?g|webp|gif|heic|heif)|application\/pdf)$/i;
const SIMPLE_MAX = 4 * 1024 * 1024;         // Graph's one-request upload limit; larger goes in an upload session
const CHUNK = 320 * 1024 * 10;              // upload-session pieces must be multiples of 320 KiB
const DEFAULT_FOLDER = 'BOSS Client Documents';
const ACTIONS = ['view', 'download', 'upload', 'delete'];

/* What a client sends: a photo or a PDF of up to 10 MB, as a data URL. */
function checkFile(body) {
  const name = String((body && body.name) || '').replace(/[\\/\u0000-\u001f]/g, '').trim().slice(0, 160);
  const type = String((body && body.type) || '').toLowerCase();
  const m = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(String((body && body.dataUrl) || ''));
  if (!name) return { error: 'The file has no name.' };
  if (!m || !TYPES.test(m[1]) || (type && !TYPES.test(type))) return { error: 'Only a photo (JPG, PNG) or a PDF can be uploaded.' };
  const b64 = m[2].replace(/\s/g, '');
  if (Math.floor(b64.length * 3 / 4) > MAX_BYTES) return { error: 'That file is larger than 10 MB. Please upload a smaller copy.' };
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > MAX_BYTES) return { error: 'That file is larger than 10 MB. Please upload a smaller copy.' };
  return { name, type: m[1].toLowerCase(), size: buf.length, buf };
}
/* A OneDrive file or folder name: none of \ / : * ? " < > | # %, no trailing dot or space. */
function safeName(s, fallback) {
  const n = String(s || '').replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 120).trim();
  return n || fallback || 'Unnamed';
}

function install(o) {
  const { app, checkApiKey, signedInUser, store, storeList, storeValue, putList, writeToDisk, publishChange, access, microsoft } = o;
  const QUEUE = o.queueDir;
  const LOGIN = String(process.env.CRM_MS_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/+$/, '');
  const GRAPH = String(process.env.CRM_MS_GRAPH_URL || 'https://graph.microsoft.com/v1.0').replace(/\/+$/, '');
  const RETRY_MS = Number(process.env.CRM_DOCS_RETRY_MS) || 1500;                 // between attempts of one upload
  const RETRY_EVERY = Number(process.env.CRM_DOCS_QUEUE_EVERY_MS) || 5 * 60 * 1000; // the waiting queue
  const SYNC_EVERY = Number(process.env.CRM_DOCS_SYNC_MS) || 5 * 60 * 1000;         // re-check against OneDrive
  const idOk = (id) => /^CF-[A-Za-z0-9]{6,40}$/.test(String(id || ''));

  /* ---- the connection ---- */
  function conf() {
    const c = microsoft && microsoft();
    if (!c || !c.config) return { ok: false, why: 'Microsoft 365 is not connected (Setup → Connections → Microsoft 365 / OneDrive).' };
    const k = c.config, sec = c.secrets || {};
    if (!k.tenantId || !k.clientId || !sec.clientSecret) return { ok: false, why: 'The Microsoft 365 connection is missing its tenant, application or secret (Setup → Connections).' };
    if (!c.enabled) return { ok: false, why: 'The Microsoft 365 connection is switched off (Setup → Connections).' };
    const user = String(k.docsUser || k.oneDriveUser || k.userId || '').trim();
    if (!user) return { ok: false, why: 'Say whose OneDrive keeps client documents: Setup → Connections → Microsoft 365 / OneDrive → “OneDrive for client documents”.' };
    const folder = String(k.docsFolder || DEFAULT_FOLDER).trim().replace(/^\/+|\/+$/g, '').split('/').map((p) => safeName(p)).join('/');
    return { ok: true, tenant: k.tenantId, client: k.clientId, secret: sec.clientSecret, user, folder };
  }
  function call(url, opts) {
    opts = opts || {};
    return new Promise((resolve, reject) => {
      const u = new URL(url);
      const lib = u.protocol === 'http:' ? http : https;
      const headers = Object.assign({}, opts.headers || {});
      if (opts.body !== undefined && headers['Content-Length'] === undefined) headers['Content-Length'] = Buffer.byteLength(opts.body);
      const req = lib.request(u, { method: opts.method || 'GET', headers, timeout: opts.timeout || 30000 }, (res) => {
        /* the file's download address hands on to where it is: followed, never with our token */
        if (opts.stream && [301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && (opts.hops || 0) < 5) {
          res.resume();
          const h = Object.assign({}, opts.headers || {}); delete h.Authorization;
          return call(new URL(res.headers.location, url).toString(), Object.assign({}, opts, { headers: h, hops: (opts.hops || 0) + 1 })).then(resolve, reject);
        }
        if (opts.stream) return resolve(res);
        const chunks = []; res.on('data', (d) => chunks.push(d));
        res.on('end', () => { const body = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(body); } catch (e) { /* not json */ }
          resolve({ status: res.statusCode, json, body, headers: res.headers }); });
      });
      req.on('timeout', () => req.destroy(new Error('Microsoft did not answer in time')));
      req.on('error', reject);
      if (opts.body !== undefined) req.write(opts.body);
      req.end();
    });
  }
  let tok = { key: '', value: '', until: 0 };
  async function token(k) {
    const key = k.tenant + '|' + k.client + '|' + k.secret.length;
    if (tok.key === key && tok.until > Date.now() + 60000) return tok.value;
    const body = new URLSearchParams({ client_id: k.client, client_secret: k.secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }).toString();
    const r = await call(LOGIN + '/' + encodeURIComponent(k.tenant) + '/oauth2/v2.0/token', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    if (r.status !== 200 || !r.json || !r.json.access_token) throw new Error('Microsoft 365 refused the sign-in' + (r.json && r.json.error_description ? ': ' + String(r.json.error_description).split('\n')[0] : ' (' + r.status + ')'));
    tok = { key, value: r.json.access_token, until: Date.now() + (Number(r.json.expires_in) || 3600) * 1000 };
    return tok.value;
  }
  /* A Graph request: a refusal is asked again once with a fresh token (a permission granted later is
     not in an older one); throttling and Microsoft's own errors are retried with a pause. */
  async function g(k, method, url, body, headers) {
    let fresh = false;
    for (let i = 0; ; i++) {
      const t = await token(k);
      const h = Object.assign({ Authorization: 'Bearer ' + t }, headers || {});
      let b = body;
      if (body !== undefined && !Buffer.isBuffer(body) && typeof body !== 'string') { b = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
      const r = await call(url, { method, headers: h, body: b });
      if ((r.status === 401 || r.status === 403) && !fresh) { fresh = true; tok = { key: '', value: '', until: 0 }; continue; }
      if ((r.status === 429 || r.status >= 500) && i < 2) { await sleep(Math.min(5000, (Number(r.headers['retry-after']) || 0) * 1000) || RETRY_MS); continue; }
      return r;
    }
  }
  const sleep = (ms) => new Promise((z) => setTimeout(z, ms));
  function fail(r, what) {
    const ms = r.json && r.json.error ? [r.json.error.code, r.json.error.message].filter(Boolean).join(' — ').slice(0, 200) : '';
    const e = new Error(r.status === 401 || r.status === 403
      ? 'Microsoft refused ' + what + ': the app registration needs the Files.ReadWrite.All application permission, with admin consent' + (ms ? ' (' + ms + ')' : '') + '.'
      : 'OneDrive could not ' + what + ' (' + r.status + (ms ? ': ' + ms : '') + ').');
    e.status = r.status === 404 ? 404 : 502;
    return e;
  }
  const drive = (k) => GRAPH + '/users/' + encodeURIComponent(k.user) + '/drive';
  const enc = (p) => String(p).split('/').map(encodeURIComponent).join('/');
  const at = (k, parentId) => parentId === 'root' ? drive(k) + '/root' : drive(k) + '/items/' + encodeURIComponent(parentId);

  /* A folder inside another, found or made. */
  async function child(k, parentId, name) {
    const look = await g(k, 'GET', at(k, parentId) + ':/' + enc(name) + ':?$select=id,name,folder,parentReference');
    if (look.status === 200 && look.json && look.json.folder) return look.json;
    if (look.status === 200) name = name + ' (folder)';
    else if (look.status !== 404) throw fail(look, 'open the folder “' + name + '”');
    const mk = await g(k, 'POST', at(k, parentId) + '/children', { name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' });
    if (mk.status === 201 || mk.status === 200) return mk.json;
    if (mk.status === 409) {
      const again = await g(k, 'GET', at(k, parentId) + ':/' + enc(name) + ':?$select=id,name,folder,parentReference');
      if (again.status === 200) return again.json;
    }
    throw fail(mk, 'make the folder “' + name + '”');
  }
  let rootCache = { key: '', id: '' };
  async function root(k) {
    const key = k.user + '|' + k.folder;
    if (rootCache.key === key && rootCache.id) return rootCache.id;
    let id = 'root';
    for (const part of k.folder.split('/').filter(Boolean)) id = (await child(k, id, part)).id;
    rootCache = { key, id };
    return id;
  }

  /* ---- notes (cifFile.<id>) ---- */
  function notes() {
    const out = [];
    Object.keys(store).forEach((key) => {
      if (key.indexOf('cifFile.') !== 0) return;
      try { const n = JSON.parse(store[key]); if (n && n.id) out.push(n); } catch (e) { /* skip */ }
    });
    return out;
  }
  function note(id) {
    if (!idOk(id)) return null;
    try { return JSON.parse(store['cifFile.' + id] || 'null'); } catch (e) { return null; }
  }
  function saveNote(n) {
    const { token: t, recordId, dataUrl, ...rest } = n;
    const out = Object.assign({ token: t || '', recordId: recordId || '' }, rest);   // token, recordId first: access.js reads them there
    if (dataUrl) out.dataUrl = dataUrl;
    store['cifFile.' + n.id] = JSON.stringify(out);
    writeToDisk();
    if (publishChange) publishChange(['cifFile.' + n.id], 'client-docs');
  }
  const L = () => access.lookups();
  function recordOf(id) {
    if (!id) return { c: null, l: null };
    const LL = L();
    const c = LL.clients.get(id) || null;
    return { c, l: c ? null : LL.leads.get(id) || null };
  }
  /* A lead's documents follow it when it converts: the lead leaves LMS, the client keeps its id as convertedFromLeadId. */
  function ownerOf(id) {
    if (!id) return id;
    const r = recordOf(id);
    if (r.c || r.l) return id;
    const LL = L();
    for (const c of LL.clients.values()) if (c && c.convertedFromLeadId === id) return c.id;
    return id;
  }
  const belongs = (n, recordId) => n.recordId === recordId || (!!n.recordId && ownerOf(n.recordId) === recordId);
  const nameOf = (r) => r.c ? String(r.c.cmsName || '').trim() : r.l ? [r.l.firstName, r.l.lastName].filter(Boolean).join(' ').trim() : '';

  /* The client's own folder: the one their documents already use (followed if renamed or moved),
     else one of their full name, reused unless it holds another client's documents. */
  const folderBusy = new Map();
  function clientFolder(k, recordId) {
    const prev = folderBusy.get(recordId) || Promise.resolve();
    const run = prev.catch(() => {}).then(() => findFolder(k, recordId));
    folderBusy.set(recordId, run);
    run.finally(() => { if (folderBusy.get(recordId) === run) folderBusy.delete(recordId); }).catch(() => {});
    return run;
  }
  async function findFolder(k, recordId) {
    const top = await root(k);
    if (!recordId) return child(k, top, 'Unlinked uploads');
    const all = notes();
    const rec = recordOf(recordId);
    const same = new Set([recordId, rec.c && rec.c.convertedFromLeadId].filter(Boolean));   // a converted lead's folder is the client's
    const known = all.filter((n) => same.has(n.recordId) && n.od && n.od.folderId).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
    if (known) {
      const r = await g(k, 'GET', drive(k) + '/items/' + encodeURIComponent(known.od.folderId) + '?$select=id,name,folder,parentReference');
      if (r.status === 200 && r.json && r.json.folder) return r.json;
      if (r.status !== 404) throw fail(r, 'open the client’s folder');
    }
    let name = safeName(nameOf(rec), 'Client ' + recordId);
    const look = await g(k, 'GET', at(k, top) + ':/' + enc(name) + ':?$select=id,name,folder,parentReference');
    if (look.status === 200 && look.json && look.json.folder) {
      const theirs = all.some((n) => n.recordId && !same.has(n.recordId) && n.od && n.od.folderId === look.json.id);
      if (!theirs) return look.json;
      name = safeName(name + ' (' + recordId + ')');
    } else if (look.status !== 404 && look.status !== 200) throw fail(look, 'open the client documents folder');
    return child(k, top, name);
  }
  async function putFile(k, parentId, name, buf, type) {
    if (buf.length <= SIMPLE_MAX) {
      const r = await g(k, 'PUT', at(k, parentId) + ':/' + enc(name) + ':/content?@microsoft.graph.conflictBehavior=rename', buf, { 'Content-Type': type || 'application/octet-stream' });
      if (r.status === 200 || r.status === 201) return r.json;
      throw fail(r, 'store “' + name + '”');
    }
    const s = await g(k, 'POST', at(k, parentId) + ':/' + enc(name) + ':/createUploadSession', { item: { '@microsoft.graph.conflictBehavior': 'rename' } });
    if (s.status !== 200 || !s.json || !s.json.uploadUrl) throw fail(s, 'start uploading “' + name + '”');
    let last = null;
    for (let a = 0; a < buf.length; a += CHUNK) {
      const z = Math.min(buf.length, a + CHUNK) - 1;
      last = await call(s.json.uploadUrl, { method: 'PUT', body: buf.subarray(a, z + 1), headers: { 'Content-Range': 'bytes ' + a + '-' + z + '/' + buf.length } });   // the session address carries its own authority
      if (![200, 201, 202].includes(last.status)) throw fail(last, 'upload “' + name + '”');
    }
    return last.json;
  }
  /* Into OneDrive, tried three times. */
  async function deliver(n, buf) {
    const k = conf();
    if (!k.ok) { const e = new Error(k.why); e.notConfigured = true; throw e; }
    let err = null;
    for (let i = 0; i < 3; i++) {
      try {
        const folder = await clientFolder(k, n.recordId);
        const sub = await child(k, folder.id, safeName(n.doc, 'Other documents'));
        const item = await putFile(k, sub.id, safeName(n.name, 'document'), buf, n.type);
        return { itemId: item.id, name: item.name, folderId: folder.id, path: [k.folder, folder.name, sub.name, item.name].join('/'), user: k.user };
      } catch (e) {
        err = e;
        if (e.status === 404) rootCache = { key: '', id: '' };     // a folder went away: look it up afresh
        if (i < 2) await sleep(RETRY_MS * (i + 1));
      }
    }
    throw err;
  }
  const queued = (id) => path.join(QUEUE, id + '.bin');
  function park(id, buf) {
    fs.mkdirSync(QUEUE, { recursive: true, mode: 0o700 });
    fs.writeFileSync(queued(id), buf, { mode: 0o600 });
  }
  function unpark(id) { try { fs.unlinkSync(queued(id)); } catch (e) { /* gone already */ } }

  /* One file in: to OneDrive, or to the waiting queue when OneDrive cannot take it now. */
  async function take(n, buf) {
    try {
      n.od = await deliver(n, buf);
      n.status = 'stored'; n.storedAt = new Date().toISOString(); delete n.lastError; n.syncedAt = n.storedAt;
    } catch (e) {
      park(n.id, buf);
      n.status = 'pending'; n.lastError = String(e.message || e).slice(0, 300); n.attempts = (n.attempts || 0) + 1;
    }
    saveNote(n);
    return n;
  }
  let draining = false;
  async function drain() {
    if (draining) return { sent: 0, waiting: 0 };
    draining = true;
    let sent = 0, waiting = 0;
    try {
      for (const n of notes().filter((x) => x.status === 'pending')) {
        let buf;
        try { buf = fs.readFileSync(queued(n.id)); } catch (e) { n.status = 'failed'; n.lastError = 'The waiting copy is gone; ask for the document again.'; saveNote(n); continue; }
        try {
          n.od = await deliver(n, buf);
          n.status = 'stored'; n.storedAt = n.syncedAt = new Date().toISOString(); delete n.lastError;
          saveNote(n); unpark(n.id); sent++;
          audit(null, 'Document sent to OneDrive (after waiting)', n);
        } catch (e) {
          n.lastError = String(e.message || e).slice(0, 300); n.attempts = (n.attempts || 0) + 1; saveNote(n); waiting++;
          if (e.notConfigured) { waiting += notes().filter((x) => x.status === 'pending').length - 1; break; }
        }
      }
    } finally { draining = false; }
    return { sent, waiting };
  }
  const timer = setInterval(() => { drain().catch(() => {}); }, RETRY_EVERY); timer.unref && timer.unref();
  const first = setTimeout(() => { drain().catch(() => {}); }, 20000); first.unref && first.unref();

  /* ---- who may ---- */
  function nameOfUser(user) { const m = access.memberOf(user); return (m && m.name) || (user && (user.name || user.email)) || 'Unknown'; }
  function perm(user, action, recordId) {
    if (!user) return { no: 'Please sign in.' };
    recordId = ownerOf(recordId);
    const v = access.viewer(user);
    if (v.none) return { no: 'Your account is not linked to a team member.' };
    const LL = L();
    const rec = recordOf(recordId);
    if (recordId && !rec.c && !rec.l && !v.full) return { no: 'That client is not on file.' };
    if (rec.c && !access.sees(v, 'clients', rec.c, LL)) return { no: 'That client is not mapped to you.' };
    if (rec.l && !access.sees(v, 'leads', rec.l, LL)) return { no: 'That lead is not mapped to you.' };
    if (v.full) return { ok: true };
    const list = (key) => { const x = ((storeValue('settings', {}) || {})[key] || {}).value; return String(x || '').split(',').map((d) => d.trim()).filter(Boolean); };
    const depts = list('docs.departments');
    if (depts.length && !access.deptNames(v.m).some((d) => depts.some((w) => w.toLowerCase() === d))) return { no: 'Client documents are open to ' + depts.join(', ') + ' only.' };
    const roles = list('docs.' + action + 'Roles');
    if (roles.length) return roles.some((r) => r.toLowerCase() === String(v.m.role || '').toLowerCase()) ? { ok: true } : { no: 'Your role may not ' + action + ' client documents.' };
    const mod = rec.l ? 'LMS' : 'CMS';
    const ok = action === 'view' || action === 'download' ? access.can(v, mod, 'view')
      : action === 'upload' ? ['upload', 'edit', 'create'].some((a) => access.can(v, mod, a))
      : access.can(v, mod, 'delete');
    return ok ? { ok: true } : { no: 'You do not have permission to ' + action + ' client documents.' };
  }
  function audit(user, action, n, extra) {
    try {
      const rec = recordOf(n.recordId);
      const list = storeList('auditLog');
      list.push({ id: 'AUD-' + crypto.randomBytes(8).toString('hex'), at: new Date().toISOString(), by: user ? nameOfUser(user) : (n.by === 'Client' && /upload/i.test(action) ? 'Client (CIF link)' : 'BOSS'),
        module: rec.l ? 'LMS' : 'CMS', recordId: n.recordId || '', action,
        details: [{ field: 'Document', oldValue: '', newValue: [n.name, n.doc ? '(' + n.doc + ')' : '', extra || ''].filter(Boolean).join(' ') }] });
      putList('auditLog', list);
      writeToDisk();
    } catch (e) { /* the audit never stops the work */ }
  }
  const view = (n, user) => ({ id: n.id, name: n.name, doc: n.doc || '', type: n.type, size: n.size, at: n.at, by: n.by, recordId: n.recordId,
    status: n.dataUrl && !n.od ? 'legacy' : (n.status || 'stored'), path: n.od ? n.od.path : '', lastError: n.lastError && user && access.viewer(user).full ? n.lastError : undefined });

  /* ---- the client's own link (server.js /api/public/file) ---- */
  async function publicUpload(scope, body) {
    const f = checkFile(body || {});
    if (f.error) return { status: 400, json: { ok: false, message: f.error } };
    const r = scope.records || {};
    const n = { token: scope.token, recordId: (r.client && r.client.id) || (r.lead && r.lead.id) || '', doc: String((body || {}).doc || '').slice(0, 200),
      id: 'CF-' + crypto.randomBytes(9).toString('hex'), name: f.name, type: f.type, size: f.size, at: new Date().toISOString(), by: 'Client', storage: 'onedrive' };
    await take(n, f.buf);
    audit(null, 'Document uploaded', n, n.status === 'pending' ? '— waiting for OneDrive' : '');
    return { status: 200, json: { ok: true, file: { id: n.id, name: n.name, type: n.type, size: n.size, at: n.at } } };
  }

  /* ---- staff ---- */
  app.get('/api/client-docs/status', checkApiKey, (req, res) => {
    if (!signedInUser(req)) return res.status(401).json({ ok: false });
    const k = conf();
    res.set('Cache-Control', 'no-store').json(k.ok ? { ok: true, user: k.user, folder: k.folder } : { ok: false, message: k.why });
  });
  /* POST /api/client-docs/upload {recordId, doc, name, type, dataUrl} — one file; the page sends several one by one. */
  app.post('/api/client-docs/upload', checkApiKey, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const user = signedInUser(req);
    const b = req.body || {};
    const recordId = String(b.recordId || '');
    const p = perm(user, 'upload', recordId);
    if (!p.ok) return res.status(user ? 403 : 401).json({ ok: false, message: p.no });
    const f = checkFile(b);
    if (f.error) return res.status(400).json({ ok: false, message: f.error });
    const n = { token: '', recordId, doc: String(b.doc || '').slice(0, 200) || 'Other documents', id: 'CF-' + crypto.randomBytes(9).toString('hex'),
      name: f.name, type: f.type, size: f.size, at: new Date().toISOString(), by: nameOfUser(user), storage: 'onedrive' };
    await take(n, f.buf);
    audit(user, 'Document uploaded', n, n.status === 'pending' ? '— waiting for OneDrive' : '');
    res.json({ ok: true, file: { id: n.id, name: n.name, type: n.type, size: n.size, at: n.at }, status: n.status,
      message: n.status === 'pending' ? 'OneDrive could not take it just now; BOSS will send it again by itself.' : '' });
  });
  /* GET /api/client-docs?record=<id>[&sync=1] — the record's documents, checked against OneDrive. */
  const lastSync = new Map();
  app.get('/api/client-docs', checkApiKey, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const user = signedInUser(req);
    const recordId = String((req.query || {}).record || '');
    if (!recordId) return res.status(400).json({ ok: false, message: 'Which client?' });
    const p = perm(user, 'view', recordId);
    if (!p.ok) return res.status(user ? 403 : 401).json({ ok: false, message: p.no });
    let list = notes().filter((n) => belongs(n, recordId) && n.status !== 'deleted');
    let syncError = '';
    const k = conf();
    const due = req.query.sync === '1' || !(lastSync.get(recordId) > Date.now() - SYNC_EVERY);
    if (k.ok && due) {
      lastSync.set(recordId, Date.now());
      for (const n of list.filter((x) => x.od && x.od.itemId && (x.status === 'stored' || x.status === 'missing'))) {
        try {
          const r = await g(k, 'GET', drive(k) + '/items/' + encodeURIComponent(n.od.itemId) + '?$select=id,name,size,parentReference');
          if (r.status === 404) { if (n.status !== 'missing') { n.status = 'missing'; n.missingAt = new Date().toISOString(); saveNote(n); audit(null, 'Document missing in OneDrive', n); } continue; }
          if (r.status !== 200 || !r.json) { syncError = fail(r, 'check the documents').message; break; }
          const where = String((r.json.parentReference && r.json.parentReference.path) || '').replace(/^\/drive\/root:\/?/, '');
          const p2 = [where, r.json.name].filter(Boolean).join('/');
          if (n.status !== 'stored' || r.json.name !== n.od.name || (where && p2 !== n.od.path)) {
            n.status = 'stored'; delete n.missingAt; n.od.name = r.json.name; if (where) n.od.path = p2; n.syncedAt = new Date().toISOString(); saveNote(n);
          }
        } catch (e) { syncError = String(e.message || e); break; }
      }
      list = notes().filter((n) => belongs(n, recordId) && n.status !== 'deleted');
    }
    const may = {}; ACTIONS.forEach((a) => { may[a] = !!perm(user, a, recordId).ok; });
    res.json({ ok: true, connected: k.ok, message: k.ok ? '' : k.why, syncError, may,
      files: list.sort((a, b) => String(b.at).localeCompare(String(a.at))).map((n) => view(n, user)) });
  });
  /* GET /api/client-docs/file/<id>[?dl=1] — the file itself, streamed from OneDrive; nothing kept. */
  app.get('/api/client-docs/file/:id', checkApiKey, async (req, res) => {
    const user = signedInUser(req);
    const n = note(req.params.id);
    const dl = req.query.dl === '1';
    res.set('Cache-Control', 'no-store, private, max-age=0'); res.set('Pragma', 'no-cache');
    if (!n || n.status === 'deleted') return res.status(404).json({ ok: false, message: 'This document is not available — it may have been removed.' });
    const p = perm(user, dl ? 'download' : 'view', n.recordId);
    if (!p.ok) return res.status(user ? 403 : 401).json({ ok: false, message: p.no });
    const head = () => {
      res.set('Content-Type', TYPES.test(n.type || '') ? n.type : 'application/octet-stream');
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Content-Disposition', (dl ? 'attachment' : 'inline') + '; filename="' + String(n.name || 'document').replace(/[^\x20-\x7e]|"/g, '_') + '"; filename*=UTF-8\'\'' + encodeURIComponent(n.name || 'document'));
    };
    const done = () => audit(user, dl ? 'Document downloaded' : 'Document viewed', n);
    if (n.status === 'pending') {
      let s; try { s = fs.createReadStream(queued(n.id)); } catch (e) { return res.status(404).end(); }
      s.on('error', () => { if (!res.headersSent) res.status(404).json({ ok: false, message: 'This document is not available.' }); else res.destroy(); });
      s.once('open', () => { head(); done(); s.pipe(res); });
      return;
    }
    if (!n.od && n.dataUrl) {          // uploaded before OneDrive: kept in the note until moved
      const m = /^data:[^;,]+;base64,(.*)$/.exec(String(n.dataUrl));
      if (!m) return res.status(404).end();
      head(); done(); return res.end(Buffer.from(m[1], 'base64'));
    }
    if (!n.od || !n.od.itemId) return res.status(404).json({ ok: false, message: 'This document is not available.' });
    const k = conf();
    if (!k.ok) return res.status(409).json({ ok: false, message: k.why });
    try {
      let up = null;
      for (let i = 0; i < 2; i++) {
        const t = await token(k);
        up = await call(drive(k) + '/items/' + encodeURIComponent(n.od.itemId) + '/content', { stream: true, headers: { Authorization: 'Bearer ' + t } });
        if ((up.statusCode === 401 || up.statusCode === 403) && i === 0) { up.resume(); tok = { key: '', value: '', until: 0 }; continue; }
        break;
      }
      if (up.statusCode === 404) {
        up.resume();
        if (n.status !== 'missing') { n.status = 'missing'; n.missingAt = new Date().toISOString(); saveNote(n); }
        return res.status(404).json({ ok: false, message: 'This document is no longer in OneDrive — it was deleted or moved out of the firm’s OneDrive.' });
      }
      if (up.statusCode !== 200) { up.resume(); return res.status(502).json({ ok: false, message: 'OneDrive could not send the document (' + up.statusCode + ').' }); }
      head();
      if (up.headers['content-length']) res.set('Content-Length', up.headers['content-length']);
      done();
      res.on('close', () => up.destroy());
      up.pipe(res);
    } catch (e) { if (!res.headersSent) res.status(502).json({ ok: false, message: String(e.message || e) }); else res.destroy(); }
  });
  /* DELETE /api/client-docs/file/<id> — from OneDrive (to its recycle bin) and from the client's list; the note stays for the audit. */
  app.delete('/api/client-docs/file/:id', checkApiKey, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const user = signedInUser(req);
    const n = note(req.params.id);
    if (!n || n.status === 'deleted') return res.status(404).json({ ok: false, message: 'This document is not available.' });
    const p = perm(user, 'delete', n.recordId);
    if (!p.ok) return res.status(user ? 403 : 401).json({ ok: false, message: p.no });
    if (n.od && n.od.itemId) {
      const k = conf();
      if (!k.ok) return res.status(409).json({ ok: false, message: k.why });
      try {
        const r = await g(k, 'DELETE', drive(k) + '/items/' + encodeURIComponent(n.od.itemId));
        if (r.status !== 204 && r.status !== 200 && r.status !== 404) return res.status(502).json({ ok: false, message: fail(r, 'delete the document').message });
      } catch (e) { return res.status(502).json({ ok: false, message: String(e.message || e) }); }
    }
    unpark(n.id);
    delete n.dataUrl;
    n.status = 'deleted'; n.deletedAt = new Date().toISOString(); n.deletedBy = nameOfUser(user);
    saveNote(n);
    audit(user, 'Document deleted', n);
    res.json({ ok: true });
  });
  /* POST /api/client-docs/retry — send what is waiting now (admins, or anyone who may upload). */
  app.post('/api/client-docs/retry', checkApiKey, async (req, res) => {
    const user = signedInUser(req);
    if (!user || !access.viewer(user).full) return res.status(403).json({ ok: false, message: 'Only an admin can do this.' });
    res.set('Cache-Control', 'no-store').json(Object.assign({ ok: true }, await drain()));
  });
  /* POST /api/client-docs/move-legacy {confirm:true} — documents uploaded before OneDrive (the file inside
     the note) are sent there; only after OneDrive has one is it taken out of the note. Admins only. */
  app.post('/api/client-docs/move-legacy', checkApiKey, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const user = signedInUser(req);
    if (!user || !access.viewer(user).full) return res.status(403).json({ ok: false, message: 'Only an admin can do this.' });
    const old = notes().filter((n) => n.dataUrl && !n.od && n.status !== 'deleted');
    if (!(req.body || {}).confirm) return res.json({ ok: true, count: old.length, confirmNeeded: true });
    const k = conf();
    if (!k.ok) return res.status(409).json({ ok: false, message: k.why });
    let moved = 0; const failed = [];
    for (const n of old) {
      const m = /^data:[^;,]+;base64,(.*)$/.exec(String(n.dataUrl));
      if (!m) { failed.push(n.name); continue; }
      try {
        n.od = await deliver(n, Buffer.from(m[1], 'base64'));
        n.status = 'stored'; n.storedAt = n.syncedAt = new Date().toISOString(); n.storage = 'onedrive';
        delete n.dataUrl; saveNote(n); moved++;
        audit(user, 'Document moved to OneDrive', n);
      } catch (e) { failed.push(n.name + ' — ' + e.message); }
    }
    res.json({ ok: true, moved, failed });
  });

  return { publicUpload, drain, checkFile, conf };
}

module.exports = { install, safeName, checkFile };
