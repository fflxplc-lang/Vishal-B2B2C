/* RIA AI / LEXI — SAVED REFERENCES: upload once, use again.

   A reference is a named set of kept documents (RIA uploads, with every
   version and the original file) about a client, a family, a project or
   nothing in particular: "Rahul Sharma — Complete Financial Profile". It
   carries a category, a financial year, tags and notes, and who may use it.

   WHO MAY SEE A REFERENCE
     - its owner and the administrators;
     - "client": anybody who may see that client in BOSS (the default for a
       reference about a client — it follows the client, as the client's
       records do);
     - "people": the team members it was shared with by name;
     - "all": everybody (administrators only may set this).
     A reference about a client is never shown to somebody who may not see
     that client, whatever its sharing says. One partner's references are
     not another's.

   Using a reference (asking about it, preparing a report from it) reads its
   documents as the server, after checking all this; their owner's other
   uploads stay theirs. Every create, change, archive, deletion and use is
   in the reference's own history and in ria-audit.log. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_CATEGORIES = ['Financial profile', 'Portfolio statement', 'Equity holdings', 'Family details', 'Financial plan', 'Risk profile',
  'Insurance', 'Loans', 'Tax', 'Report', 'Bank statement', 'Policy / SOP', 'Other'];
const SHARES = ['private', 'client', 'people', 'all'];
const STOP = new Set('the a an and or of to in on for is are was were be by with as at from this that it its into than then them they their there what which who whom how why when where does do did has have had can could should would will shall may might our your my me i we you he she his her about per'.split(' '));
const tokens = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9ऀ-ॿ%.]+/g, ' ').replace(/(^|\s)\.+|\.+(\s|$)/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));
const nid = (p) => p + '-' + crypto.randomBytes(5).toString('hex').toUpperCase();
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

function install({ app, checkApiKey, gate, call, jsonOf, visibleClients, clientName, audit, dataDir, platform, storeList }) {
  const FILE = path.join(dataDir, 'references.json');
  const SYSTEM = { id: 'system', admin: true, name: 'RIA references' };
  let db = { refs: [] };
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (!Array.isArray(db.refs)) db.refs = []; } catch (e) { /* none yet */ }
  function persist() {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, FILE);
  }
  const cfg = () => { const P = platform && platform(); const c = P && P.refsConfig ? P.refsConfig() : null; return Object.assign({ categories: DEFAULT_CATEGORIES, retentionDays: 0, maxDocs: 40 }, c || {}); };

  /* ---- who may see what ------------------------------------------------------------ */
  function visibleSet(w) { return w.admin ? null : new Set(visibleClients(w).map((c) => c.id)); }
  function canSee(w, r, vis) {
    if (!r || r.deletedAt) return false;
    if (w.admin) return true;
    if (r.clientId && !(vis || visibleSet(w)).has(r.clientId)) return false;
    if (r.owner === w.id) return true;
    if (r.share === 'all') return true;
    if (r.share === 'client') return !!r.clientId;
    if (r.share === 'people') return (r.people || []).indexOf((w.member || {}).id) >= 0;
    return false;
  }
  const canEdit = (w, r) => !!r && !r.deletedAt && (w.admin || r.owner === w.id);
  function familyOf(w, clientId) {
    const all = visibleClients(w);
    const c = all.find((x) => x.id === clientId);
    if (!c) return [clientId];
    const head = c.familyHeadLookup && all.some((x) => x.id === c.familyHeadLookup) ? c.familyHeadLookup : c.id;
    return all.filter((x) => x.id === head || x.familyHeadLookup === head).map((x) => x.id).concat([clientId]).filter((x, i, a) => a.indexOf(x) === i);
  }
  function event(r, w, action, detail) {
    r.history = (r.history || []).concat([{ at: new Date().toISOString(), by: w.id, name: w.name, action, detail: detail ? clean(detail, 300) : undefined }]).slice(-200);
    r.updated = new Date().toISOString();
  }
  function summary(r, w) {
    return { id: r.id, name: r.name, clientId: r.clientId || '', client: r.clientName || '', familyHeadId: r.familyHeadId || '', fy: r.fy || '', category: r.category || '',
      tags: r.tags || [], project: r.project || '', notes: r.notes || '', share: r.share, people: r.people || [], status: r.status || 'active',
      owner: r.owner, ownerName: r.ownerName || '', mine: r.owner === w.id, canEdit: canEdit(w, r), created: r.created, updated: r.updated,
      docs: (r.items || []).map((i) => ({ datasetId: i.datasetId, name: i.name, kind: i.kind || '', category: i.category || '', addedAt: i.addedAt, addedBy: i.addedByName || '' })),
      lastUsed: r.lastUsed || null };
  }
  /* A document may join a reference only if the person adding it may read it. */
  function readable(w, did) {
    return call('GET', '/datasets/' + encodeURIComponent(did), { who: w }).then((r) => {
      if (r.status !== 200) return null;
      const j = jsonOf(r), ds = j.dataset || {}, v = (j.versions || [])[0] || {};
      return { datasetId: ds.id, name: ds.name, owner: ds.owner, kind: v.kind || '', filename: v.filename || '' };
    }, () => null);
  }
  function fields(w, b, r) {
    const errs = [];
    const out = {};
    if (b.name !== undefined) { out.name = clean(b.name, 160); if (!out.name) errs.push('Give the reference a name.'); }
    if (b.clientId !== undefined) {
      out.clientId = clean(b.clientId, 60);
      if (out.clientId) {
        const c = visibleClients(w).find((x) => x.id === out.clientId);
        if (!c) errs.push('That client is not one you may see.');
        else { out.clientName = clientName(c); out.familyHeadId = c.familyHeadLookup || c.id; }
      } else { out.clientName = ''; out.familyHeadId = ''; }
    }
    if (b.fy !== undefined) { out.fy = clean(b.fy, 20); if (out.fy && !/^(FY\s?)?\d{4}([-–/]\d{2,4})?$/i.test(out.fy)) errs.push('Write the financial year as FY 2025-26.'); }
    if (b.category !== undefined) { out.category = clean(b.category, 60); if (out.category && cfg().categories.indexOf(out.category) < 0) errs.push('“' + out.category + '” is not a reference category (Setup › AI Control Center › Knowledge Base).'); }
    if (b.tags !== undefined) out.tags = (Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(',')).map((t) => clean(t, 40)).filter(Boolean).slice(0, 20);
    if (b.project !== undefined) out.project = clean(b.project, 120);
    if (b.notes !== undefined) out.notes = clean(b.notes, 2000);
    if (b.share !== undefined) {
      out.share = SHARES.indexOf(b.share) >= 0 ? b.share : 'private';
      if (out.share === 'all' && !w.admin) errs.push('Only an administrator can share a reference with everybody.');
    }
    if (b.people !== undefined) {
      const team = new Set(storeList('team').filter((t) => t && !t.deletedAt).map((t) => t.id));
      out.people = (Array.isArray(b.people) ? b.people : []).map(String).filter((id) => team.has(id)).slice(0, 50);
    }
    const share = out.share !== undefined ? out.share : (r && r.share);
    const cid = out.clientId !== undefined ? out.clientId : (r && r.clientId);
    if (share === 'client' && !cid) errs.push('“Everyone who may see the client” needs the reference to be about a client.');
    return { errs, out };
  }

  /* ---- reading the documents (as the server, once a reference has been checked) ---- */
  const textCache = new Map();   // datasetId -> {versionId, at, text, tables, name, chunks}
  function docText(did) {
    const hit = textCache.get(did);
    if (hit && Date.now() - hit.at < 5 * 60000) return Promise.resolve(hit);
    return call('GET', '/datasets/' + encodeURIComponent(did) + '/text', { who: SYSTEM }).then((r) => {
      if (r.status !== 200) return null;
      const j = jsonOf(r);
      if (hit && hit.versionId === j.versionId) { hit.at = Date.now(); return hit; }
      const tablesText = (j.tables || []).map((t) => (t.title ? t.title + '\n' : '') + [t.headers.join(' | ')].concat((t.rows || []).map((row) => row.join(' | '))).join('\n')).join('\n\n');
      const body = [j.text || '', tablesText].filter(Boolean).join('\n\n');
      const chunks = [];
      const paras = body.split(/\n{2,}|\n(?=[A-Z0-9][^\n]{0,80}\n)/);
      let cur = '';
      paras.forEach((p) => { if ((cur + '\n' + p).length > 900 && cur) { chunks.push(cur); cur = p; } else cur = cur ? cur + '\n' + p : p; });
      if (cur) chunks.push(cur);
      const out = { versionId: j.versionId, n: j.n, created: j.created, at: Date.now(), name: j.name, filename: j.filename, kind: j.kind, owner: j.owner,
        text: j.text || '', tables: j.tables || [], chunks: chunks.slice(0, 4000).map((t, i) => { const tf = new Map(); tokens(t).forEach((x) => tf.set(x, (tf.get(x) || 0) + 1)); return { i, text: t.slice(0, 1600), tf, len: tf.size }; }) };
      textCache.set(did, out);
      if (textCache.size > 300) textCache.delete(textCache.keys().next().value);
      return out;
    }, () => null);
  }
  /* The passages of these references that best answer a question (BM25 over their chunks). */
  function search(w, q, refs, n) {
    const qt = [...new Set(tokens(q))];
    if (!qt.length || !refs.length) return Promise.resolve([]);
    const items = [];
    refs.forEach((r) => (r.items || []).forEach((i) => items.push({ r, i })));
    return Promise.all(items.map((x) => docText(x.i.datasetId).then((d) => ({ x, d })))).then((docs) => {
      const all = [];
      docs.forEach(({ x, d }) => { if (d) d.chunks.forEach((c) => all.push({ x, d, c })); });
      if (!all.length) return [];
      const N = all.length, avg = all.reduce((s, a) => s + a.c.len, 0) / N || 1, df = new Map();
      all.forEach((a) => qt.forEach((t) => { if (a.c.tf.has(t)) df.set(t, (df.get(t) || 0) + 1); }));
      const scored = all.map((a) => {
        let s = 0, hit = 0;
        qt.forEach((t) => { const f = a.c.tf.get(t); if (!f) return; hit++; const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5)); s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * a.c.len / avg)); });
        return { a, s: s * (0.5 + hit / qt.length), hit };
      }).filter((x) => x.hit).sort((a, b) => b.s - a.s).slice(0, n || 6);
      return scored.map(({ a, s }) => ({ refId: a.x.r.id, ref: a.x.r.name, client: a.x.r.clientName || '', datasetId: a.x.i.datasetId, doc: a.x.i.name,
        version: a.d.n ? 'v' + a.d.n : '', versionAt: a.d.created || '', part: a.c.i + 1, score: Math.round(s * 100) / 100, text: a.c.text }));
    });
  }
  /* The references a question may use: those named, or every one about a client (and their family). */
  function pick(w, ids, clientId, family) {
    const vis = visibleSet(w);
    let rs = db.refs.filter((r) => canSee(w, r, vis) && (r.status || 'active') === 'active');
    if (ids && ids.length) rs = rs.filter((r) => ids.indexOf(r.id) >= 0);
    else if (clientId) { const fam = family ? familyOf(w, clientId) : [clientId]; rs = rs.filter((r) => fam.indexOf(r.clientId) >= 0); }
    else rs = [];
    return rs;
  }
  function used(w, refs, what) {
    if (!refs.length) return;
    refs.forEach((r) => { r.lastUsed = new Date().toISOString(); event(r, w, 'used', what); });
    try { persist(); } catch (e) { /* the answer matters more than the note */ }
  }
  /* Datasets in references this person may use (for RIA's analysis of them). */
  function grantsFor(w, ids) {
    const vis = visibleSet(w), want = new Set(ids || []), out = new Set();
    db.refs.forEach((r) => { if (canSee(w, r, vis)) (r.items || []).forEach((i) => { if (want.has(i.datasetId)) out.add(i.datasetId); }); });
    return [...out];
  }

  /* ---- retention: archived references past the configured days are deleted ---------- */
  setInterval(() => {
    const days = Number(cfg().retentionDays) || 0;
    if (!days) return;
    const cut = Date.now() - days * 86400000;
    let n = 0;
    db.refs.forEach((r) => { if (!r.deletedAt && r.status === 'archived' && Date.parse(r.archivedAt || r.updated) < cut) { r.deletedAt = new Date().toISOString(); event(r, SYSTEM, 'deleted', 'archived for more than ' + days + ' days (retention policy)'); n++; } });
    if (n) { try { persist(); } catch (e) { /* next round */ } audit(SYSTEM, 'reference-retention', { deleted: n, days }); }
  }, 6 * 3600 * 1000).unref();

  /* ---- routes ----------------------------------------------------------------------- */
  const find = (id) => db.refs.find((r) => r.id === String(id || '') && !r.deletedAt);
  app.get('/api/ria/refs-meta', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    const now = new Date(Date.now() + 330 * 60000), y = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
    res.json({ categories: cfg().categories, shares: SHARES.filter((s) => s !== 'all' || w.admin), fy: 'FY ' + y + '-' + String(y + 1).slice(2), maxDocs: cfg().maxDocs, admin: !!w.admin });
  });
  app.get('/api/ria/refs', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    const q = req.query || {}, vis = visibleSet(w);
    const status = q.status === 'archived' ? 'archived' : q.status === 'all' ? '' : 'active';
    const fam = q.client ? (q.family ? familyOf(w, String(q.client)) : [String(q.client)]) : null;
    const words = tokens(q.q || '');
    const rows = db.refs.filter((r) => canSee(w, r, vis) && (!status || (r.status || 'active') === status) && (!fam || fam.indexOf(r.clientId) >= 0)
      && (!q.category || r.category === q.category) && (!q.fy || r.fy === q.fy)
      && (!words.length || words.every((t) => tokens([r.name, r.clientName, r.category, r.fy, r.project, (r.tags || []).join(' '), (r.items || []).map((i) => i.name).join(' ')].join(' ')).indexOf(t) >= 0)))
      .sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    res.set('Cache-Control', 'no-store').json({ refs: rows.slice(0, 500).map((r) => summary(r, w)) });
  });
  app.post('/api/ria/refs', checkApiKey, async (req, res) => {
    const w = gate(req, res); if (!w) return;
    const b = req.body || {};
    const f = fields(w, Object.assign({ share: b.clientId ? 'client' : 'private' }, b), null);
    if (!f.out.name) f.errs.unshift('Give the reference a name.');
    const ids = (Array.isArray(b.datasets) ? b.datasets : []).map((d) => String(d).replace(/[^\w-]/g, '')).filter(Boolean).slice(0, cfg().maxDocs);
    const docs = (await Promise.all(ids.map((d) => readable(w, d)))).filter(Boolean);
    if (docs.length < ids.length) f.errs.push((ids.length - docs.length) + ' of the documents are not yours to use.');
    if (f.errs.length) return res.status(400).json({ ok: false, message: f.errs.join(' ') });
    if (db.refs.some((r) => !r.deletedAt && r.owner === w.id && r.name.toLowerCase() === f.out.name.toLowerCase())) return res.status(409).json({ ok: false, message: 'You already have a reference called “' + f.out.name + '”. Add the documents to it, or choose another name.' });
    const now = new Date().toISOString();
    const r = Object.assign({ id: nid('REF'), owner: w.id, ownerName: w.name, ownerMember: (w.member || {}).id || '', created: now, updated: now, status: 'active', share: 'private', people: [], tags: [], history: [],
      items: docs.map((d) => Object.assign(d, { category: '', addedAt: now, addedBy: w.id, addedByName: w.name })) }, f.out);
    event(r, w, 'created', docs.length + ' document(s)');
    db.refs.push(r);
    persist();
    audit(w, 'reference-create', { ref: r.id, client: r.clientId || undefined, docs: docs.length });
    res.json({ ok: true, ref: summary(r, w) });
  });
  app.get('/api/ria/refs/:id', checkApiKey, async (req, res) => {
    const w = gate(req, res); if (!w) return;
    const r = find(req.params.id);
    if (!canSee(w, r)) return res.status(404).json({ ok: false, message: 'No such reference.' });
    const docs = await Promise.all((r.items || []).map((i) => call('GET', '/datasets/' + encodeURIComponent(i.datasetId), { who: SYSTEM })
      .then((x) => (x.status === 200 ? jsonOf(x) : null), () => null).then((j) => Object.assign({}, i, { missing: !j, versions: j ? (j.versions || []).map((v) => ({ id: v.id, n: v.n, created: v.created, filename: v.filename, kind: v.kind, rows: v.rows, excluded: !!v.excluded })) : [] }))));
    res.set('Cache-Control', 'no-store').json(Object.assign({ ok: true }, summary(r, w), { docs, history: (r.history || []).slice().reverse().slice(0, 100) }));
  });
  app.put('/api/ria/refs/:id', checkApiKey, async (req, res) => {
    const w = gate(req, res); if (!w) return;
    const r = find(req.params.id);
    if (!canSee(w, r)) return res.status(404).json({ ok: false, message: 'No such reference.' });
    if (!canEdit(w, r)) return res.status(403).json({ ok: false, message: 'Only its owner or an administrator can change this reference.' });
    const b = req.body || {};
    const f = fields(w, b, r);
    const add = (Array.isArray(b.add) ? b.add : []).map((d) => String(d).replace(/[^\w-]/g, '')).filter((d) => d && !(r.items || []).some((i) => i.datasetId === d));
    const docs = (await Promise.all(add.map((d) => readable(w, d)))).filter(Boolean);
    if (docs.length < add.length) f.errs.push((add.length - docs.length) + ' of the documents are not yours to use.');
    if ((r.items || []).length + docs.length > cfg().maxDocs) f.errs.push('A reference holds at most ' + cfg().maxDocs + ' documents.');
    if (b.status !== undefined && ['active', 'archived'].indexOf(b.status) < 0) f.errs.push('Status is active or archived.');
    if (f.errs.length) return res.status(400).json({ ok: false, message: f.errs.join(' ') });
    const changed = Object.keys(f.out).filter((k) => JSON.stringify(f.out[k]) !== JSON.stringify(r[k]) && ['clientName', 'familyHeadId'].indexOf(k) < 0);
    Object.assign(r, f.out);
    if (changed.length) event(r, w, 'changed', changed.join(', '));
    const now = new Date().toISOString();
    docs.forEach((d) => { r.items.push(Object.assign(d, { category: '', addedAt: now, addedBy: w.id, addedByName: w.name })); event(r, w, 'document added', d.name); });
    const remove = Array.isArray(b.remove) ? b.remove.map(String) : [];
    remove.forEach((d) => { const i = r.items.findIndex((x) => x.datasetId === d); if (i >= 0) { event(r, w, 'document removed', r.items[i].name); r.items.splice(i, 1); } });
    if (b.status && b.status !== (r.status || 'active')) { r.status = b.status; r.archivedAt = b.status === 'archived' ? now : null; event(r, w, b.status === 'archived' ? 'archived' : 'restored'); }
    if (b.replaced) { const it = r.items.find((x) => x.datasetId === String(b.replaced)); if (it) { textCache.delete(it.datasetId); event(r, w, 'new version', it.name); } }
    if (b.docCategory && typeof b.docCategory === 'object') Object.keys(b.docCategory).forEach((d) => { const it = r.items.find((x) => x.datasetId === d); if (it) it.category = clean(b.docCategory[d], 60); });
    persist();
    audit(w, 'reference-change', { ref: r.id, changed, added: docs.length, removed: remove.length, status: b.status });
    res.json({ ok: true, ref: summary(r, w) });
  });
  app.delete('/api/ria/refs/:id', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    const r = find(req.params.id);
    if (!canSee(w, r)) return res.status(404).json({ ok: false, message: 'No such reference.' });
    if (!canEdit(w, r)) return res.status(403).json({ ok: false, message: 'Only its owner or an administrator can delete this reference.' });
    r.deletedAt = new Date().toISOString(); r.deletedBy = w.id;
    event(r, w, 'deleted');
    persist();
    audit(w, 'reference-delete', { ref: r.id });
    res.json({ ok: true });
  });
  app.get('/api/ria/refs/:id/text', checkApiKey, async (req, res) => {
    const w = gate(req, res); if (!w) return;
    const r = find(req.params.id);
    if (!canSee(w, r)) return res.status(404).json({ ok: false, message: 'No such reference.' });
    const docs = await Promise.all((r.items || []).map((i) => docText(i.datasetId).then((d) => (d ? { datasetId: i.datasetId, name: i.name, category: i.category || '', filename: d.filename, kind: d.kind,
      version: d.n, versionId: d.versionId, versionAt: d.created, text: d.text.slice(0, 300000), tables: d.tables } : { datasetId: i.datasetId, name: i.name, missing: true }))));
    used(w, [r], 'documents read');
    res.set('Cache-Control', 'no-store').json({ ok: true, ref: summary(r, w), docs });
  });
  app.get('/api/ria/refs/:id/docs/:did/versions/:vid/original', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    const r = find(req.params.id);
    if (!canSee(w, r)) return res.status(404).json({ ok: false, message: 'No such reference.' });
    const it = (r.items || []).find((i) => i.datasetId === req.params.did);
    if (!it) return res.status(404).json({ ok: false, message: 'That document is not in this reference.' });
    const vid = String(req.params.vid).replace(/[^\w-]/g, '');
    call('GET', '/datasets/' + encodeURIComponent(it.datasetId) + '/versions/' + vid + '/original', { who: SYSTEM }).then((x) => {
      if (x.status !== 200) return res.status(x.status).json({ ok: false, message: (jsonOf(x) || {}).error || 'Not available.' });
      audit(w, 'reference-download', { ref: r.id, dataset: it.datasetId, version: vid });
      res.set('Content-Disposition', 'attachment; filename="' + String(it.filename || it.name || 'document').replace(/[^\w.\- ]+/g, '_') + '"').type('application/octet-stream').send(x.body);
    }, (e) => res.status(503).json({ ok: false, message: e.message }));
  });
  app.post('/api/ria/refs/search', checkApiKey, (req, res) => {
    const w = gate(req, res); if (!w) return;
    const b = req.body || {};
    const refs = pick(w, Array.isArray(b.refs) ? b.refs.map(String) : null, b.clientId ? String(b.clientId) : '', b.family !== false);
    search(w, String(b.q || '').slice(0, 1000), refs, Math.min(Number(b.n) || 6, 12)).then((hits) => {
      if (hits.length) used(w, refs.filter((r) => hits.some((h) => h.refId === r.id)), 'searched: ' + String(b.q || '').slice(0, 80));
      res.set('Cache-Control', 'no-store').json({ ok: true, refs: refs.map((r) => ({ id: r.id, name: r.name })), hits });
    }, (e) => res.status(503).json({ ok: false, message: e.message }));
  });

  /* For the chat route (passages put in front of the model, and named as sources) and LEXI. */
  function passages(w, q, ids, clientId) {
    const refs = pick(w, ids, clientId, true);
    return search(w, q, refs, 6).then((hits) => { if (hits.length) used(w, refs.filter((r) => hits.some((h) => h.refId === r.id)), 'asked: ' + String(q).slice(0, 80)); return hits; });
  }
  function block(hits) {
    if (!hits.length) return '';
    return '<references>\nDocuments the person saved and may use. Answer from them where they answer the question, and name the document (and version) you used. Do not invent figures they do not contain.\n'
      + hits.map((h) => '[' + h.ref + ' › ' + h.doc + (h.version ? ' ' + h.version : '') + ', part ' + h.part + ']\n' + h.text).join('\n\n') + '\n</references>\n\n';
  }
  function list(w, clientId) { return pick(w, null, clientId, true).map((r) => summary(r, w)); }
  /* Every reference this person may use (the client's and family's when one is named) — for LEXI's Knowledge agent. */
  function searchAll(w, q, clientId) {
    const vis = visibleSet(w);
    const refs = clientId ? pick(w, null, clientId, true) : db.refs.filter((r) => canSee(w, r, vis) && (r.status || 'active') === 'active').slice(0, 40);
    return search(w, q, refs, 6).then((hits) => { if (hits.length) used(w, refs.filter((r) => hits.some((h) => h.refId === r.id)), 'LEXI: ' + String(q).slice(0, 80)); return { hits, refs }; });
  }
  return { grantsFor, passages, block, list, searchAll, search: (w, q, ids, clientId) => search(w, q, pick(w, ids, clientId, true), 6), canSee, docText,
    refsOf: (w, ids) => pick(w, ids, '', false) };
}

module.exports = { install, DEFAULT_CATEGORIES };
