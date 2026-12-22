/* CLIENT DOCUMENTS KEPT IN ONEDRIVE (08-12-2026). Synthetic data only.

   Asked: every document uploaded with the CIF goes straight to the connected OneDrive, into a folder
   of the client's full name (made the first time, reused after); BOSS keeps only the note and the
   OneDrive id; staff view and download through BOSS with no OneDrive link and no copy kept; view /
   download / upload / delete by role and department, only for clients the person sees; renamed or
   deleted in OneDrive shows; failed uploads are retried; every upload, view, download and delete is
   audited.

     1. the client's own link: the file lands in <docs folder>/<full name>/<document line>/ in
        OneDrive, byte for byte; the note has its OneDrive id and no file
     2. staff upload two more (one over 4 MB, sent in an upload session): the same folder is used
     3. a folder of the client's name already in OneDrive is reused; a second client of the same
        name gets "<name> (<id>)", never the first one's folder
     4. view and download stream the exact bytes, inline / attachment, no-store; no OneDrive address
        reaches the browser
     5. permissions: another branch's person is refused; View-only may view, not upload or delete;
        roles named in Setup open upload; a department rule closes everything
     6. renamed in OneDrive is followed; deleted in OneDrive shows as missing
     7. delete from BOSS removes it from OneDrive; the audit log holds upload, view, download, delete
     8. OneDrive failing: the upload waits (queued outside the data folder) and is delivered on retry,
        and the waiting copy is removed
     9. the page cannot write or delete a document note through the storage API
    10. the client page's Documents tab lists them with View / Download / Delete
   A mock Microsoft sign-in and Graph (a small in-memory OneDrive) on PORT+323. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const {suite, PORT} = require('../lib/harness');

const MS_PORT = PORT + 323;
const USER = 'docs@zz.test';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const BIG = Buffer.concat([PNG, Buffer.alloc(4.6 * 1024 * 1024, 7)]);          // over Graph's 4 MB one-request limit

/* ---- a tiny OneDrive ---- */
let seq = 0, failWrites = 0;
const items = {root: {id: 'root', name: 'root', folder: {}, parentId: null}};
const sessions = {};
const calls = [];
const newId = () => 'IT' + (++seq);
const kids = (pid) => Object.values(items).filter((x) => x.parentId === pid);
const pathOf = (it) => { const p = []; let x = it; while(x && x.id !== 'root'){ p.unshift(x.name); x = items[x.parentId]; } return p.join('/'); };
const findIn = (pid, name) => kids(pid).find((x) => x.name.toLowerCase() === String(name).toLowerCase());
function resolve(pid, rel){ let cur = items[pid]; for(const seg of rel.split('/').filter(Boolean)){ cur = cur && findIn(cur.id, decodeURIComponent(seg)); } return cur; }
function out(it){
  const parent = items[it.parentId];
  return {id: it.id, name: it.name, size: it.content ? it.content.length : 0, folder: it.folder ? {childCount: kids(it.id).length} : undefined,
    file: it.folder ? undefined : {mimeType: it.mime || 'application/octet-stream'},
    parentReference: parent ? {id: parent.id, path: '/drive/root:' + (pathOf(parent) ? '/' + pathOf(parent) : '')} : undefined};
}
function uniqueName(pid, name){
  if(!findIn(pid, name)) return name;
  const m = /^(.*?)(\.[^.]*)?$/.exec(name);
  for(let i = 1; ; i++){ const n = m[1] + ' ' + i + (m[2] || ''); if(!findIn(pid, n)) return n; }
}
function putContent(pid, name, buf, mime){
  const it = {id: newId(), name: uniqueName(pid, name), parentId: pid, content: buf, mime};
  items[it.id] = it; return it;
}
const ms = http.createServer((req, res) => {
  const chunks = []; req.on('data', (d) => chunks.push(d));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const u = new URL(req.url, 'http://x');
    const json = (s, j) => { res.statusCode = s; res.setHeader('Content-Type', 'application/json'); res.end(j === undefined ? '' : JSON.stringify(j)); };
    if(req.method === 'POST' && /\/oauth2\/v2\.0\/token$/.test(u.pathname)){
      const p = new URLSearchParams(body.toString());
      if(p.get('client_secret') !== 'zz-secret') return json(401, {error: 'invalid_client'});
      return json(200, {access_token: 'zz-token', expires_in: 3600});
    }
    if(u.pathname.startsWith('/blob/')){ const it = items[u.pathname.slice(6)]; if(!it) return json(404, {}); res.setHeader('Content-Type', it.mime); res.setHeader('Content-Length', it.content.length); return res.end(it.content); }
    if(u.pathname.startsWith('/upload/')){           // an upload session's address: no token needed, pieces with Content-Range
      const s = sessions[u.pathname.slice(8)]; if(!s) return json(404, {});
      const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(req.headers['content-range'] || '');
      if(!m || Number(m[1]) !== s.got) return json(416, {error: {message: 'bad range'}});
      s.parts.push(body); s.got += body.length; s.pieces++;
      if(s.got < Number(m[3])) return json(202, {nextExpectedRanges: [s.got + '-']});
      const it = putContent(s.pid, s.name, Buffer.concat(s.parts), 'image/png'); delete sessions[u.pathname.slice(8)];
      return json(201, out(it));
    }
    if(req.headers.authorization !== 'Bearer zz-token') return json(401, {error: {code: 'InvalidAuthenticationToken'}});
    const base = '/v1.0/users/' + encodeURIComponent(USER) + '/drive';
    if(!u.pathname.startsWith(base)) return json(404, {error: {code: 'itemNotFound'}});
    calls.push(req.method + ' ' + decodeURIComponent(u.pathname.slice(base.length)));
    let rest = u.pathname.slice(base.length);
    let pid;
    if(rest.startsWith('/root')){ pid = 'root'; rest = rest.slice(5); }
    else { const m = /^\/items\/([^/:]+)(.*)$/.exec(rest); if(!m) return json(404, {}); pid = decodeURIComponent(m[1]); rest = m[2]; if(!items[pid]) return json(404, {error: {code: 'itemNotFound'}}); }
    if(failWrites && (req.method === 'PUT' || req.method === 'POST')){ failWrites--; return json(503, {error: {code: 'serviceNotAvailable', message: 'try later'}}); }
    let m;
    if((m = /^:\/(.+?):\/content$/.exec(rest)) && req.method === 'PUT'){
      const parts = m[1].split('/'), name = decodeURIComponent(parts.pop()), parent = parts.length ? resolve(pid, parts.join('/')) : items[pid];
      if(!parent) return json(404, {});
      return json(201, out(putContent(parent.id, name, body, req.headers['content-type'])));
    }
    if((m = /^:\/(.+?):\/createUploadSession$/.exec(rest)) && req.method === 'POST'){
      const sid = 'S' + (++seq); sessions[sid] = {pid, name: decodeURIComponent(m[1]), parts: [], got: 0, pieces: 0};
      sessions.last = sessions[sid];
      return json(200, {uploadUrl: 'http://127.0.0.1:' + MS_PORT + '/upload/' + sid});
    }
    if((m = /^:\/(.+?):$/.exec(rest)) && req.method === 'GET'){ const it = resolve(pid, m[1]); return it ? json(200, out(it)) : json(404, {error: {code: 'itemNotFound'}}); }
    if(rest === '/children' && req.method === 'POST'){
      const j = JSON.parse(body.toString());
      if(findIn(pid, j.name)) return json(409, {error: {code: 'nameAlreadyExists'}});
      const it = {id: newId(), name: j.name, folder: {}, parentId: pid}; items[it.id] = it; return json(201, out(it));
    }
    if(rest === '/content' && req.method === 'GET'){ res.statusCode = 302; res.setHeader('Location', 'http://127.0.0.1:' + MS_PORT + '/blob/' + pid); return res.end(); }
    if(rest === '' && req.method === 'GET') return json(200, out(items[pid]));
    if(rest === '' && req.method === 'DELETE'){ const gone = (id) => { kids(id).forEach((k) => gone(k.id)); delete items[id]; }; gone(pid); return json(204); }
    return json(400, {error: {message: 'mock: ' + req.method + ' ' + rest}});
  });
});

function req(method, p, opts){
  opts = opts || {};
  return new Promise((resolveP, reject) => {
    const headers = Object.assign({Host: 'localhost:' + PORT}, opts.headers || {});
    let body = null;
    if(opts.json !== undefined){ body = JSON.stringify(opts.json); headers['Content-Type'] = 'application/json'; }
    if(opts.form){ body = new URLSearchParams(opts.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    if(opts.cookie) headers.Cookie = opts.cookie;
    if(body !== null) headers['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({host: '127.0.0.1', port: PORT, method, path: p, headers}, (res) => {
      const ch = []; res.on('data', (d) => ch.push(d));
      res.on('end', () => { const buf = Buffer.concat(ch), text = buf.toString();
        const set = [].concat(res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('finowise_session='));
        let j = null; try { j = JSON.parse(text); } catch(e) {}
        resolveP({status: res.statusCode, headers: res.headers, json: j, text, buf, cookie: set || opts.cookie || ''}); });
    });
    r.on('error', reject); if(body !== null) r.write(body); r.end();
  });
}
async function signInAs(admin, member){
  const a = await req('POST', '/api/users/sync', {cookie: admin, json: {memberId: member.id, email: member.email}});
  if(!a.json || !a.json.ok) throw new Error('account for ' + member.id + ': ' + a.text);
  const s = await req('POST', '/login', {form: {email: member.email, password: a.json.password}});
  const pw = 'Zz!docs-' + member.id;
  const c = await req('POST', '/api/me/password', {cookie: s.cookie, json: {current: a.json.password, password: pw, confirm: pw}});
  return c.cookie;
}
const dataUrl = (mime, buf) => 'data:' + mime + ';base64,' + buf.toString('base64');

suite(async t => {
  await new Promise((r) => ms.listen(MS_PORT, '127.0.0.1', r));
  t.expectConsole(/status of (403|404)/);
  try {
  await t.home();
  const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
  const put = await req('PUT', '/api/connections/outlook', {cookie: admin, json: {enabled: true, config: {tenantId: 'zz-tenant', clientId: 'zz-client', userId: 'advisor@zz.test',
    docsUser: USER, docsFolder: 'BOSS Client Documents'}, secrets: {clientSecret: 'zz-secret'}}});
  if(put.status !== 200) throw new Error('connector ' + put.status + ' ' + put.text);
  const ids = await t.eval(async () => {
    const mk = (name, rm, branch) => { const c = {id: uid('CMS'), cmsName: name, rmName: rm || currentUser, branch: branch || 'Varanasi', email: 'zz.docs@example.com', mobile: '9811100074', createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'cifStage'; DB.clients.push(c); return c; };
    DB.team.push({id: 'ZD1', name: 'ZZ Docs Asha', email: 'zd1@zz.test', role: 'Relationship Manager', scope: 'own', branch: 'Varanasi', status: 'Active', perms: {CMS: {view: 1}}},
                 {id: 'ZD2', name: 'ZZ Docs Ojas', email: 'zd2@zz.test', role: 'Relationship Manager', scope: 'own', branch: 'Mumbai', status: 'Active', perms: {CMS: {view: 1, edit: 1, delete: 1}}});
    await save('team');
    const a = mk('ZZ Rahul Sharma', 'ZD1'), b = mk('ZZ Meera Iyer'), b2 = mk('ZZ Meera Iyer');
    await save('clients');
    openSendCifModal('CMS', a.id, 'cifRequired'); await new Promise((z) => setTimeout(z, 200));
    await submitSendCifNow('CMS', a.id, 'cifRequired'); await new Promise((z) => setTimeout(z, 400)); closeModal();
    return {a: a.id, b: b.id, b2: b2.id, token: DB.clients.find((x) => x.id === a.id).cifDocToken};
  });
  const note = async (id) => { const r = await req('GET', '/api/storage/cifFile.' + id, {cookie: admin}); return JSON.parse(r.json.value); };
  const up = (cookie, recordId, doc, name, mime, buf) => req('POST', '/api/client-docs/upload', {cookie, json: {recordId, doc, name, type: mime, dataUrl: dataUrl(mime, buf)}});
  let panId = '', aadhaarIds = [];

  await t.step('the client\'s own link: the file lands in OneDrive under the client\'s full name and the document line; BOSS keeps only the note', async () => {
    const r = await req('POST', '/api/public/file?token=' + encodeURIComponent(ids.token), {json: {name: 'zz-pan.png', type: 'image/png', dataUrl: dataUrl('image/png', PNG), doc: 'PAN Card'}});
    if(r.status !== 200 || !r.json.ok) throw new Error(r.status + ' ' + r.text);
    panId = r.json.file.id;
    const n = await note(panId);
    const it = items[n.od && n.od.itemId];
    if(n.status !== 'stored' || n.dataUrl || !it) throw new Error('note: ' + JSON.stringify(n));
    if(pathOf(it) !== 'BOSS Client Documents/ZZ Rahul Sharma/PAN Card/zz-pan.png' || !it.content.equals(PNG)) throw new Error('in OneDrive: ' + pathOf(it));
    if(!/^\{"token":"[^"]+","recordId":"/.test(JSON.stringify(n))) throw new Error('note does not start with token, recordId');
    return pathOf(it) + ' (' + it.content.length + ' bytes, identical) · note: ' + Object.keys(n).join(',');
  });

  await t.step('staff upload two more (one over 4 MB, in an upload session): the same client folder is used', async () => {
    const a = await up(admin, ids.a, 'Aadhaar Card', 'zz-aadhaar.pdf', 'application/pdf', PDF);
    const b = await up(admin, ids.a, 'Aadhaar Card', 'zz-aadhaar-back.png', 'image/png', BIG);
    if(a.status !== 200 || b.status !== 200 || a.json.status !== 'stored' || b.json.status !== 'stored') throw new Error(a.text + ' | ' + b.text);
    aadhaarIds = [a.json.file.id, b.json.file.id];
    const na = await note(aadhaarIds[0]), nb = await note(aadhaarIds[1]);
    const ia = items[na.od.itemId], ib = items[nb.od.itemId];
    if(pathOf(ia) !== 'BOSS Client Documents/ZZ Rahul Sharma/Aadhaar Card/zz-aadhaar.pdf' || !ia.content.equals(PDF)) throw new Error('pdf at ' + pathOf(ia));
    if(pathOf(ib) !== 'BOSS Client Documents/ZZ Rahul Sharma/Aadhaar Card/zz-aadhaar-back.png' || !ib.content.equals(BIG)) throw new Error('big at ' + (ib && pathOf(ib)));
    const folders = kids(findIn('root', 'BOSS Client Documents').id).map((x) => x.name);
    if(folders.join() !== 'ZZ Rahul Sharma') throw new Error('client folders: ' + folders);
    if(na.by !== nb.by || !na.by) throw new Error('uploader: ' + na.by);
    return 'one folder "ZZ Rahul Sharma" with PAN Card and Aadhaar Card · 4.6 MB file sent in an upload session, identical · uploaded by ' + na.by;
  });

  await t.step('a folder of the client\'s name already in OneDrive is reused; another client of the same name gets their own', async () => {
    const top = findIn('root', 'BOSS Client Documents');
    const pre = {id: newId(), name: 'ZZ Meera Iyer', folder: {}, parentId: top.id}; items[pre.id] = pre;
    const one = await up(admin, ids.b, 'PAN Card', 'zz-meera-pan.png', 'image/png', PNG);
    const two = await up(admin, ids.b2, 'PAN Card', 'zz-other-meera-pan.png', 'image/png', PNG);
    const p1 = pathOf(items[(await note(one.json.file.id)).od.itemId]), p2 = pathOf(items[(await note(two.json.file.id)).od.itemId]);
    if(p1 !== 'BOSS Client Documents/ZZ Meera Iyer/PAN Card/zz-meera-pan.png') throw new Error('first: ' + p1);
    if(p2 !== 'BOSS Client Documents/ZZ Meera Iyer (' + ids.b2 + ')/PAN Card/zz-other-meera-pan.png') throw new Error('second: ' + p2);
    return p1 + ' (existing folder) · ' + p2;
  });

  await t.step('view and download stream the exact bytes from OneDrive, no-store; no OneDrive address reaches the browser', async () => {
    const v = await req('GET', '/api/client-docs/file/' + aadhaarIds[0], {cookie: admin});
    const d = await req('GET', '/api/client-docs/file/' + aadhaarIds[1] + '?dl=1', {cookie: admin});
    if(v.status !== 200 || !v.buf.equals(PDF) || v.headers['content-type'] !== 'application/pdf' || !/^inline/.test(v.headers['content-disposition'])) throw new Error('view ' + v.status + ' ' + JSON.stringify(v.headers));
    if(d.status !== 200 || !d.buf.equals(BIG) || !/^attachment/.test(d.headers['content-disposition'])) throw new Error('download ' + d.status);
    if(!/no-store/.test(v.headers['cache-control']) || !/no-store/.test(d.headers['cache-control'])) throw new Error('cache ' + v.headers['cache-control']);
    const list = await req('GET', '/api/client-docs?record=' + ids.a, {cookie: admin});
    const leak = [list.text, JSON.stringify(v.headers), JSON.stringify(d.headers), JSON.stringify(await note(panId))].some((x) => x.indexOf(String(MS_PORT)) >= 0 || /blob|downloadUrl|webUrl/.test(x));
    if(list.json.files.length !== 3 || leak) throw new Error('list ' + list.text.slice(0, 300) + ' leak ' + leak);
    return 'PDF inline, 4.6 MB attachment, both identical, Cache-Control ' + v.headers['cache-control'] + ' · 3 listed · no OneDrive address anywhere';
  });

  await t.step('permissions: only clients the person sees, and view / download / upload / delete each by role and department', async () => {
    const asha = await signInAs(admin, {id: 'ZD1', email: 'zd1@zz.test'}), ojas = await signInAs(admin, {id: 'ZD2', email: 'zd2@zz.test'});
    const st = async (cookie) => ({
      list: (await req('GET', '/api/client-docs?record=' + ids.a, {cookie})).status,
      view: (await req('GET', '/api/client-docs/file/' + panId, {cookie})).status,
      dl: (await req('GET', '/api/client-docs/file/' + panId + '?dl=1', {cookie})).status,
      up: (await up(cookie, ids.a, 'Other documents', 'zz-by-staff.png', 'image/png', PNG)).status,
      del: (await req('DELETE', '/api/client-docs/file/' + aadhaarIds[0], {cookie})).status,
    });
    const o = await st(ojas);
    if(o.list !== 403 || o.view !== 403 || o.dl !== 403 || o.up !== 403 || o.del !== 403) throw new Error('Ojas (other branch): ' + JSON.stringify(o));
    const a1 = await st(asha);
    if(a1.list !== 200 || a1.view !== 200 || a1.dl !== 200 || a1.up !== 403 || a1.del !== 403) throw new Error('Asha (View only): ' + JSON.stringify(a1));
    const may = (await req('GET', '/api/client-docs?record=' + ids.a, {cookie: asha})).json.may;
    if(!may.view || !may.download || may.upload || may.delete) throw new Error('may: ' + JSON.stringify(may));
    await t.eval(async () => { await setCfg('docs.uploadRoles', 'Relationship Manager'); await setCfg('docs.downloadRoles', 'Branch Manager'); });
    const a2 = await st(asha);
    if(a2.up !== 200 || a2.dl !== 403 || a2.view !== 200 || a2.del !== 403) throw new Error('Asha with upload by role, download for Branch Manager only: ' + JSON.stringify(a2));
    await t.eval(async () => { await setCfg('docs.departments', 'Compliance'); });
    const a3 = await st(asha);
    if(a3.list !== 403 || a3.view !== 403 || a3.up !== 403) throw new Error('Asha outside Compliance: ' + JSON.stringify(a3));
    await t.eval(async () => { await setCfg('docs.departments', ''); await setCfg('docs.uploadRoles', ''); await setCfg('docs.downloadRoles', ''); });
    return 'other branch: all 403 · View-only: list/view/download 200, upload/delete 403 · upload opened by role, download closed by role · department rule: 403';
  });

  await t.step('renamed in OneDrive is followed; deleted in OneDrive shows as missing', async () => {
    const n = await note(panId);
    items[n.od.itemId].name = 'zz-pan-renamed.png';
    const l1 = await req('GET', '/api/client-docs?record=' + ids.a + '&sync=1', {cookie: admin});
    const f1 = l1.json.files.find((x) => x.id === panId);
    if(f1.status !== 'stored' || !/zz-pan-renamed\.png$/.test(f1.path)) throw new Error('rename: ' + JSON.stringify(f1));
    const other = (await note(aadhaarIds[0])).od.itemId;
    const keep = items[other]; delete items[other];
    const l2 = await req('GET', '/api/client-docs?record=' + ids.a + '&sync=1', {cookie: admin});
    const f2 = l2.json.files.find((x) => x.id === aadhaarIds[0]);
    const v = await req('GET', '/api/client-docs/file/' + aadhaarIds[0], {cookie: admin});
    if(f2.status !== 'missing' || v.status !== 404) throw new Error('deleted: ' + JSON.stringify(f2) + ' view ' + v.status);
    items[other] = keep;
    const l3 = await req('GET', '/api/client-docs?record=' + ids.a + '&sync=1', {cookie: admin});
    if(l3.json.files.find((x) => x.id === aadhaarIds[0]).status !== 'stored') throw new Error('back again not found');
    return 'renamed → path follows (' + f1.path.split('/').pop() + ') · removed in OneDrive → missing, view 404 · put back → in OneDrive again';
  });

  await t.step('delete from BOSS removes it from OneDrive; the audit log has upload, view, download and delete', async () => {
    const itemId = (await note(aadhaarIds[0])).od.itemId;
    const d = await req('DELETE', '/api/client-docs/file/' + aadhaarIds[0], {cookie: admin});
    const n = await note(aadhaarIds[0]);
    const list = await req('GET', '/api/client-docs?record=' + ids.a, {cookie: admin});
    if(d.status !== 200 || items[itemId] || n.status !== 'deleted' || !n.deletedBy || list.json.files.some((x) => x.id === aadhaarIds[0])) throw new Error('delete ' + d.status + ' ' + JSON.stringify(n));
    const audit = JSON.parse((await req('GET', '/api/storage/auditLog', {cookie: admin})).json.value).filter((x) => x.recordId === ids.a);
    const acts = new Set(audit.map((x) => x.action));
    const want = ['Document uploaded', 'Document viewed', 'Document downloaded', 'Document deleted'];
    if(!want.every((w) => acts.has(w))) throw new Error('audit: ' + Array.from(acts).join(', '));
    return 'gone from OneDrive and the list · audit: ' + want.join(', ');
  });

  await t.step('OneDrive failing: the upload waits outside the data folder and is delivered on retry; the waiting copy is removed', async () => {
    failWrites = 1000;
    const r = await up(admin, ids.a, 'Cancelled Cheque', 'zz-cheque.png', 'image/png', PNG);
    failWrites = 0;
    if(r.status !== 200 || r.json.status !== 'pending') throw new Error(r.text);
    const id = r.json.file.id;
    const work = process.env.BOSS_WORK || path.join(__dirname, '..', '.work', 'serial');
    const q = path.join(work, 'media', 'client-docs-queue', id + '.bin');
    const waited = fs.existsSync(q) ? (fs.statSync(q).mode & 0o777).toString(8) : null;
    const v = await req('GET', '/api/client-docs/file/' + id, {cookie: admin});
    if(v.status !== 200 || !v.buf.equals(PNG)) throw new Error('waiting copy not served: ' + v.status);
    const re = await req('POST', '/api/client-docs/retry', {cookie: admin, json: {}});
    const n = await note(id);
    if(re.json.sent !== 1 || n.status !== 'stored' || pathOf(items[n.od.itemId]) !== 'BOSS Client Documents/ZZ Rahul Sharma/Cancelled Cheque/zz-cheque.png') throw new Error('retry ' + re.text + ' ' + JSON.stringify(n));
    if(fs.existsSync(q)) throw new Error('the waiting copy was not removed');
    if(waited !== null && waited !== '600') throw new Error('waiting copy mode ' + waited);
    return 'waited (3 tries failed' + (waited ? ', copy 0600 outside the data folder' : '') + ') → retry delivered it to Cancelled Cheque · waiting copy removed';
  });

  await t.step('the page cannot write or delete a document note through the storage API', async () => {
    const build = await t.eval(() => window.CRM_BUILD);
    const headers = {'X-CRM-Build': build, 'X-CRM-Stamped': '1', 'X-Client-Id': 'zz-docs'};
    const w = await req('PUT', '/api/storage/cifFile.CF-zzforged000', {cookie: admin, headers, json: {value: JSON.stringify({token: '', recordId: ids.a, id: 'CF-zzforged000', name: 'x.png', dataUrl: 'data:image/png;base64,AAAA'})}});
    const d = await req('DELETE', '/api/storage/cifFile.' + panId, {cookie: admin, headers});
    if(w.status !== 403 || d.status !== 403) throw new Error('write ' + w.status + ' delete ' + d.status);
    return 'write 403 · delete 403';
  });

  await t.step('the client page\'s Documents tab lists them with View, Download and Delete', async () => {
    const r = await t.eval(async (cid) => {
      navigate('cms', cid); await new Promise((z) => setTimeout(z, 300));
      const tab = [...document.querySelectorAll('button, a, .tab, [data-tab]')].find((x) => x.textContent.trim() === 'Documents');
      if(tab) tab.click();
      for(let i = 0; i < 40 && !document.querySelector('.cdocs-table'); i++) await new Promise((z) => setTimeout(z, 100));
      const rows = [...document.querySelectorAll('.cdocs-table tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' '));
      return {rows, upload: !!document.querySelector('[onclick^="openDocUpload"]')};
    }, ids.a);
    if(r.rows.length !== 4 || !r.rows.every((x) => /View/.test(x) && /Download/.test(x) && /Delete/.test(x) && /In OneDrive/.test(x)) || !r.upload) throw new Error(JSON.stringify(r));
    const card = t.page.locator('.cdocs').locator('xpath=ancestor::div[contains(@class,"prof-card")][1]');
    await card.scrollIntoViewIfNeeded().catch(() => {});
    await card.screenshot({path: path.join(process.env.BOSS_SHOTS || path.join(__dirname, '..', '.work'), 'client-docs-onedrive.png')}).catch(() => {});
    return r.rows.length + ' rows: ' + r.rows.map((x) => x.split(' ').slice(0, 3).join(' ')).join(' | ');
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
  } finally { ms.close(); }
});
