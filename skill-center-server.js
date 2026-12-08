/* SKILL DEVELOPMENT CENTER — the server half (public/skill-center.js is the page).

   Two jobs:

   1. WHO MAY SEE WHICH COURSE. Every course carries an access rule set by
      an admin or course manager:
        all        every employee and partner
        employees  company employees only
        partners   partners (and the staff they hired) only
        selected   the people picked by name
      A learner is sent only the published courses their rule lets in
      (filterCourses), and cannot open a video that belongs to a course they
      may not see. Admins and course managers see and manage every course,
      drafts included. Only they may save the library.

   2. THE VIDEOS ARE THE FIRM'S VIDEO LIBRARY. Videos are uploaded in
      Setup › Import (lms-videos.js): straight from the browser to the
      private S3 bucket on AWS, to the server's disk on one machine. A lesson
      picks one of them (lesson.lmsVideoId) and plays it through a short-lived
      signed link. Whoever may see a course that uses a library video may
      play it (courseAllowsVideo, used by lms-videos.js).

   3. THUMBNAILS AND COVERS are small images uploaded from the builder:
      kept in the private S3 bucket (with their note in the shared database)
      on AWS, beside data.json on one machine, and served back through the
      same permission check. Older lessons whose video was uploaded straight
      into them (lesson.videoId, on one machine) still play.

   Course managers: a company admin account, a team member with the Admin
   role or Manage Module Settings, or a partner on L7. Partners below L7 and
   partner staff never manage courses. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');

const VIDEO_TYPES = { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/ogg': '.ogv', 'video/quicktime': '.mov' };
const IMAGE_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const ACCESS_MODES = ['all', 'employees', 'partners', 'selected'];

function install({ app, checkApiKey, signedInUser, storeList, storeValue, dataDir, s3, cluster, preload, putList, writeToDisk, microsoft }) {
  const MEDIA_DIR = process.env.CRM_SDC_MEDIA_DIR || path.join(dataDir, 'sdc-media');
  /* On AWS (an S3 bucket and the shared database): images in S3, notes in
     crm_kv (namespace sdcmedia), kept in memory on every instance. */
  const useS3 = !!(s3 && s3.enabled() && cluster);
  const s3Meta = new Map(Object.entries((preload && preload.sdcmedia) || {}).map(([k, v]) => { try { return [k, JSON.parse(v)]; } catch (e) { return [k, null]; } }).filter((x) => x[1]));
  if (useS3) cluster.on('sdcmedia', (list) => list.forEach((r) => { try { if (r.v) s3Meta.set(r.k, JSON.parse(r.v)); else s3Meta.delete(r.k); } catch (e) { /* skip */ } }));
  const s3Key = (meta) => 'sdc-media/' + meta.id + meta.ext;
  const VIDEO_MAX = (Number(process.env.CRM_SDC_VIDEO_MAX_MB) || 1024) * 1024 * 1024;
  const IMAGE_MAX = 8 * 1024 * 1024;
  if (!useS3) { try { fs.mkdirSync(MEDIA_DIR, { recursive: true }); } catch (e) { console.error('Skill Development media folder:', e.message); } }

  /* ---- who is asking ---- */
  function memberOf(user) {
    if (!user) return null;
    const team = storeList('team').filter((t) => t && t.id && !t.deletedAt);
    const byId = user.member_id && team.find((t) => t.id === user.member_id);
    if (byId) return byId;
    const e = String(user.email || '').trim().toLowerCase();
    const byEmail = e ? team.filter((t) => String(t.email || '').trim().toLowerCase() === e) : [];
    return byEmail.length === 1 ? byEmail[0] : null;
  }
  const isPartnerSide = (m) => !!(m && (m.partnerPobId || m.partnerTeamOf));
  function mayManage(user) {
    if (!user) return false;
    if (user.role === 'admin') return true;
    const m = memberOf(user);
    if (!m) return false;
    if (m.partnerTeamOf && !m.partnerPobId) return false;
    if (m.partnerPobId) return m.partnerLevel === 'L7';
    return m.role === 'Admin' || !!(m.adminFlags && m.adminFlags.manageModuleSettings);
  }
  /* Whether this course's rule lets this person in (managers: always). */
  function maySee(course, user, m, manager) {
    if (!course || course.deletedAt) return false;
    if (manager) return true;
    if (course.status !== 'Published') return false;
    const a = course.access || {};
    const mode = ACCESS_MODES.includes(a.mode) ? a.mode : 'all';
    if (mode === 'all') return true;
    if (!m) return false;
    if (mode === 'employees') return !isPartnerSide(m);
    if (mode === 'partners') return isPartnerSide(m);
    return Array.isArray(a.users) && a.users.includes(m.id);
  }
  /* The library as this person may read it. */
  function filterCourses(text, user) {
    if (text === undefined || text === null) return text;
    if (mayManage(user)) return text;
    let list;
    try { list = JSON.parse(text); } catch (e) { return text; }
    if (!Array.isArray(list)) return text;
    const m = memberOf(user);
    return JSON.stringify(list.filter((c) => maySee(c, user, m, false)).map((c) => {
      let out = c;
      // Who else is on a course's list is the manager's business, not the learner's.
      if (c.access && Array.isArray(c.access.users)) out = Object.assign({}, out, { access: { mode: c.access.mode } });
      // The assignment's answers stay on the server: it grades them.
      if (c.assignment) out = Object.assign({}, out, { assignment: learnerAssignment(c.assignment) });
      return out;
    }));
  }

  /* ---- the course assignment ----------------------------------------
     A course may end in a short assignment (course.assignment), opened to
     a learner once they have finished every lesson. Questions: one answer
     (single), several (multi), true / false, or a short written answer
     (text — scored when the course gives keywords, kept for review when it
     does not). Graded here, never in the page; the result is a row of
     sdcResults that the person's profile reads (Learning Analytics). */
  const QTYPES = ['single', 'multi', 'truefalse', 'text'];
  function learnerAssignment(a) {
    return Object.assign({}, a, { questions: (a.questions || []).map((q) => {
      const o = { id: q.id, type: q.type, text: q.text, points: q.points };
      if (q.type === 'single' || q.type === 'multi') o.options = (q.options || []).map((x) => ({ id: x.id, text: x.text }));
      return o;
    }) });
  }
  const norm = (x) => String(x === undefined || x === null ? '' : x).trim().toLowerCase().replace(/\s+/g, ' ');
  function grade(a, answers) {
    let earned = 0, max = 0, pending = 0;
    const review = (a.questions || []).filter((q) => q && QTYPES.includes(q.type)).map((q) => {
      const pts = Math.max(0, Number(q.points) || 1);
      const given = answers && Object.prototype.hasOwnProperty.call(answers, q.id) ? answers[q.id] : undefined;
      let correct = null;
      if (q.type === 'single') correct = given !== undefined && String(given) === String((q.correct || [])[0]);
      else if (q.type === 'multi') {
        const want = (q.correct || []).map(String).sort(), got = (Array.isArray(given) ? given : []).map(String).sort();
        correct = want.length > 0 && want.length === got.length && want.every((x, i) => x === got[i]);
      } else if (q.type === 'truefalse') correct = given !== undefined && String(given) === String(!!q.answer);
      else {
        const keys = (q.keywords || []).map(norm).filter(Boolean);
        if (keys.length) correct = keys.every((k) => norm(given).includes(k));
        else { pending++; correct = null; }
      }
      if (correct !== null) { max += pts; if (correct) earned += pts; }
      return { qid: q.id, correct, points: correct ? pts : 0, of: correct === null ? 0 : pts };
    });
    const pct = max ? Math.round((earned / max) * 100) : 100;
    return { earned, max, pct, review, pending };
  }
  /* What the learner sees after submitting: right / wrong per question, the
     explanation, and the right answer once they have passed or used every
     attempt — never before, so the next attempt is not a lookup. */
  function feedback(a, g, reveal) {
    const byId = new Map((a.questions || []).map((q) => [q.id, q]));
    return g.review.map((r) => {
      const q = byId.get(r.qid) || {};
      const out = { qid: r.qid, correct: r.correct, points: r.points, of: r.of };
      if (q.explanation) out.explanation = q.explanation;
      if (reveal) out.answer = q.type === 'truefalse' ? !!q.answer : q.type === 'text' ? (q.keywords || []) : (q.correct || []);
      return out;
    });
  }
  function courseDone(course, memberId) {
    const lessons = (course.modules || []).flatMap((m) => (m.lessons || []).filter(Boolean));
    if (!lessons.length) return false;
    const p = storeList('sdcProgress').find((r) => r && r.userId === memberId && r.courseId === course.id && !r.deletedAt);
    return !!(p && p.done && lessons.every((l) => p.done[l.id]));
  }
  /* POST /api/sdc/assignment/:courseId  { answers: {questionId: value}, startedAt } */
  app.post('/api/sdc/assignment/:courseId', checkApiKey, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const user = signedInUser(req);
    const m = memberOf(user);
    if (!m) return res.status(403).json({ ok: false, message: 'Your sign-in is not linked to a team member, so there is no profile to keep the result on.' });
    const course = storeList('sdcCourses').find((c) => c && c.id === req.params.courseId && !c.deletedAt);
    if (!course || !maySee(course, user, m, false)) return res.status(404).json({ ok: false, message: 'That course has not been given to you.' });
    const a = course.assignment;
    if (!a || !a.enabled || !(a.questions || []).length) return res.status(404).json({ ok: false, message: 'This course has no assignment.' });
    if (!courseDone(course, m.id)) return res.status(409).json({ ok: false, message: 'Finish every lesson of the course first — the assignment opens at 100%.' });
    const mine = storeList('sdcResults').filter((r) => r && !r.deletedAt && r.userId === m.id && r.courseId === course.id);
    const maxAttempts = Number(a.maxAttempts) || 0;
    if (mine.some((r) => r.passed)) return res.status(409).json({ ok: false, message: 'You have already passed this assignment.' });
    if (maxAttempts && mine.length >= maxAttempts) return res.status(409).json({ ok: false, message: 'You have used all ' + maxAttempts + ' attempts at this assignment.' });
    /* Only the course's own questions are read, each answer capped in size:
       nothing else a page sends is graded or kept (review 27-11-2026). */
    const raw = (req.body && typeof req.body.answers === 'object' && req.body.answers) || {};
    const answers = {};
    (a.questions || []).forEach((q) => {
      if (!q || !Object.prototype.hasOwnProperty.call(raw, q.id)) return;
      const v = raw[q.id];
      answers[q.id] = q.type === 'multi' ? (Array.isArray(v) ? v.slice(0, 20).map((x) => String(x).slice(0, 64)) : []) : String(v === undefined || v === null ? '' : v).slice(0, 2000);
    });
    const g = grade(a, answers);
    const passPct = Math.min(100, Math.max(0, Number(a.passPct) || 0));
    // Nothing that could be marked (only unscored written answers) is not a pass.
    const passed = g.max > 0 && g.pct >= passPct;
    const attempt = mine.length + 1;
    const now = new Date();
    const started = Date.parse(req.body && req.body.startedAt);
    const row = {
      id: 'SDR-' + crypto.randomBytes(8).toString('hex'), userId: m.id, memberName: m.name || '', branch: m.branch || '',
      partner: isPartnerSide(m), courseId: course.id, courseTitle: course.title || '', category: course.category || '',
      assignmentTitle: a.title || 'Course assignment', attempt, earned: g.earned, max: g.max, pct: g.pct, passPct, passed,
      /* The written answers are kept, for somebody to read; the options a
         person picked are not — the result is read by their managers, and
         picks beside right / wrong marks would hand them the answer key. */
      pending: g.pending, answers: Object.fromEntries((a.questions || []).filter((q) => q && q.type === 'text' && answers[q.id] !== undefined).map((q) => [q.id, answers[q.id]])),
      review: g.review.map((r) => ({ qid: r.qid, correct: r.correct === null ? null : !!r.correct })),
      startedAt: isFinite(started) ? new Date(started).toISOString() : null, submittedAt: now.toISOString(),
      durationSec: isFinite(started) ? Math.max(0, Math.round((now.getTime() - started) / 1000)) : null,
    };
    putList('sdcResults', storeList('sdcResults').concat([row]));
    writeToDisk();
    const left = maxAttempts ? Math.max(0, maxAttempts - attempt) : null;
    const reveal = passed || left === 0;
    res.json({ ok: true, result: Object.assign({}, row, { feedback: feedback(a, g, reveal), attemptsLeft: left, revealed: reveal }) });
  });

  /* ---- media ---- */
  const idOk = (id) => /^SDM-[0-9a-f]{32}$/.test(String(id || ''));
  const metaPath = (id) => path.join(MEDIA_DIR, id + '.json');
  function readMeta(id) {
    if (useS3) { const m = s3Meta.get(id); return m ? Object.assign({}, m) : null; }
    try { return JSON.parse(fs.readFileSync(metaPath(id), 'utf8')); } catch (e) { return null; }
  }
  /* The courses that use a file, as a video, a thumbnail or a cover. */
  function coursesUsing(id) {
    return storeList('sdcCourses').filter((c) => c && !c.deletedAt && (c.coverId === id
      || (c.modules || []).some((m) => (m.lessons || []).some((l) => l && (l.videoId === id || l.posterId === id || l.lmsVideoId === id || l.odItemId === id)))));
  }
  /* May this person play this library video (Setup › Import) because a
     course they may see uses it? Course managers may play any. */
  function courseAllowsVideo(user, lmvId) {
    if (!user || !lmvId) return false;
    if (mayManage(user)) return true;
    const m = memberOf(user);
    return coursesUsing(lmvId).some((c) => maySee(c, user, m, false));
  }

  /* POST /api/sdc/media?kind=video|image&name=…   body: the file itself.
     For course managers only. Answers { id, url, size, mime, name }. */
  app.post('/api/sdc/media', checkApiKey, (req, res) => {
    const user = signedInUser(req);
    res.set('Cache-Control', 'no-store');
    if (!mayManage(user)) return res.status(403).json({ ok: false, message: 'Only an admin or a course manager can upload course videos.' });
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const kind = String(req.query.kind || (mime.startsWith('image/') ? 'image' : 'video'));
    /* Videos come from the firm's video library, uploaded in Setup › Import
       (to S3 on AWS) — not straight into a lesson. */
    if (kind !== 'image') return res.status(400).json({ ok: false, message: 'Videos are uploaded in Setup › Import / Export & Backup › Import, then chosen for the lesson.' });
    const types = kind === 'image' ? IMAGE_TYPES : VIDEO_TYPES;
    if (!types[mime]) {
      return res.status(415).json({ ok: false, message: kind === 'image'
        ? 'A thumbnail has to be a JPG, PNG or WEBP image.' : 'A video has to be MP4, WEBM, OGG or MOV.' });
    }
    const max = kind === 'image' ? IMAGE_MAX : VIDEO_MAX;
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > max) return res.status(413).json({ ok: false, message: 'That file is larger than ' + Math.round(max / 1048576) + ' MB.' });
    const id = 'SDM-' + crypto.randomBytes(16).toString('hex');
    if (useS3) {
      /* An image is small: gathered in memory, then one PUT to S3. */
      const chunks = []; let got = 0, over = false;
      req.on('data', (c) => { got += c.length; if (got > max) { over = true; req.destroy(); } else chunks.push(c); });
      req.on('aborted', () => { if (!res.headersSent) res.status(400).json({ ok: false, message: 'The upload was interrupted.' }); });
      req.on('end', async () => {
        if (over) return res.status(413).json({ ok: false, message: 'That file is larger than ' + Math.round(max / 1048576) + ' MB.' });
        if (!got) return res.status(400).json({ ok: false, message: 'The file is empty.' });
        const meta = { id, kind, mime, ext: types[mime], size: got, name: String(req.query.name || '').slice(0, 200),
          by: (user && user.email) || '', at: new Date().toISOString() };
        try {
          await cluster.track(s3.put(s3Key(meta), Buffer.concat(chunks), mime));
          s3Meta.set(id, meta);
          await cluster.track(cluster.put('sdcmedia', [{ k: id, v: JSON.stringify(meta) }]));
          res.json({ ok: true, id, url: '/api/sdc/media/' + id, size: got, mime, name: meta.name });
        } catch (e) { if (!res.headersSent) res.status(500).json({ ok: false, message: 'The file could not be stored: ' + e.message }); }
      });
      return;
    }
    const file = path.join(MEDIA_DIR, id + types[mime]);
    const tmp = file + '.part';
    const out = fs.createWriteStream(tmp);
    let size = 0, failed = false;
    const fail = (code, message) => {
      if (failed) return; failed = true;
      out.destroy(); fs.unlink(tmp, () => {});
      if (!res.headersSent) res.status(code).json({ ok: false, message });
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) { fail(413, 'That file is larger than ' + Math.round(max / 1048576) + ' MB.'); req.destroy(); }
    });
    req.on('aborted', () => fail(400, 'The upload was interrupted.'));
    out.on('error', (e) => fail(500, 'The file could not be stored: ' + e.message));
    out.on('finish', () => {
      if (failed) return;
      if (!size) { fs.unlink(tmp, () => {}); return res.status(400).json({ ok: false, message: 'The file is empty.' }); }
      fs.rename(tmp, file, (err) => {
        if (err) return fail(500, 'The file could not be stored: ' + err.message);
        const meta = { id, kind, mime, ext: types[mime], size, name: String(req.query.name || '').slice(0, 200),
          by: (user && user.email) || '', at: new Date().toISOString() };
        fs.writeFile(metaPath(id), JSON.stringify(meta), () => {
          res.json({ ok: true, id, url: '/api/sdc/media/' + id, size, mime, name: meta.name });
        });
      });
    });
    req.pipe(out);
  });

  /* GET /api/sdc/media/:id — the file, with byte ranges for seeking. No API
     key header here: a <video> or <img> cannot send one, and the sign-in
     gate in front of every route has already checked the session. Whoever
     may see a course that uses the file may fetch it; a file no saved course
     uses yet (just uploaded in the builder) is for course managers. */
  app.get('/api/sdc/media/:id', (req, res) => {
    const id = String(req.params.id || '');
    if (!idOk(id)) return res.status(404).end();
    const meta = readMeta(id);
    if (!meta) return res.status(404).end();
    const user = signedInUser(req);
    const manager = mayManage(user);
    if (!manager) {
      const m = memberOf(user);
      if (!coursesUsing(id).some((c) => maySee(c, user, m, false))) return res.status(403).end();
    }
    res.set('Cache-Control', 'private, max-age=3600');
    res.type(meta.mime);
    if (useS3) {
      return s3.get(s3Key(meta)).then((obj) => {
        if (obj.ContentLength) res.set('Content-Length', String(obj.ContentLength));
        obj.Body.on('error', () => res.destroy());
        obj.Body.pipe(res);
      }, () => { if (!res.headersSent) res.status(404).end(); });
    }
    // dotfiles: the folder is ours, and may sit under a hidden directory (a test
    // run's .work/), which send() would otherwise answer with nothing.
    res.sendFile(path.join(MEDIA_DIR, id + meta.ext), { acceptRanges: true, lastModified: true, dotfiles: 'allow', headers: { 'Content-Type': meta.mime } }, (err) => {
      if (err && !res.headersSent) res.status(err.statusCode || 404).end();
    });
  });

  /* VIDEOS KEPT IN ONEDRIVE (08-12-2026), from the B2B2C repo: a lesson can play a video that stays in the
     firm's OneDrive, through the Microsoft 365 connection (Setup › Connections), streamed with byte ranges. */
  /* ---- videos kept in OneDrive ----
     A lesson can play a video that stays in the firm's OneDrive (or a SharePoint
     library): Setup → Connections → Microsoft 365 names whose OneDrive and which
     folder. The file is never copied here. It is streamed through this server
     with byte ranges (so the player can seek), to whoever may see a course that
     uses it; the OneDrive download link never reaches the browser. The app
     registration needs the Files.Read.All application permission. */
  const LOGIN = String(process.env.CRM_MS_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/+$/, '');
  const GRAPH = String(process.env.CRM_MS_GRAPH_URL || 'https://graph.microsoft.com/v1.0').replace(/\/+$/, '');
  const VIDEO_EXT = /\.(mp4|m4v|webm|ogv|ogg|mov)$/i;
  const odItemOk = (id) => /^[A-Za-z0-9!_\-.]{1,200}$/.test(String(id || ''));
  function odConf() {
    const c = microsoft && microsoft();
    if (!c || !c.config) return { ok: false, why: 'Microsoft 365 is not connected. Connect it in Setup → Connections → Microsoft 365, with the Files.Read.All permission.' };
    const k = c.config, sec = c.secrets || {};
    if (!k.tenantId || !k.clientId || !sec.clientSecret) return { ok: false, why: 'The Microsoft 365 connection is missing its tenant, application or secret (Setup → Connections).' };
    if (!c.enabled) return { ok: false, why: 'The Microsoft 365 connection is switched off (Setup → Connections).' };
    const user = String(k.oneDriveUser || k.userId || '').trim();
    if (!user) return { ok: false, why: 'Say whose OneDrive holds the course videos: Setup → Connections → Microsoft 365 → “OneDrive for course videos”.' };
    const folder = String(k.oneDriveFolder || '').trim().replace(/^\/+|\/+$/g, '');
    return { ok: true, tenant: k.tenantId, client: k.clientId, secret: sec.clientSecret, user, folder };
  }
  function call(url, opts) {
    opts = opts || {};
    return new Promise((resolve, reject) => {
      const u = new URL(url);
      const lib = u.protocol === 'http:' ? http : https;
      const req = lib.request(u, { method: opts.method || 'GET', headers: opts.headers || {}, timeout: opts.timeout || 15000 }, (res) => {
        /* OneDrive's download address can hand on to where the file really is: follow it (never with our token). */
        if (opts.stream && opts.follow !== false && [301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && (opts.hops || 0) < 5) {
          res.resume();
          const next = new URL(res.headers.location, url).toString();
          const h = Object.assign({}, opts.headers || {}); delete h.Authorization;
          return call(next, Object.assign({}, opts, { headers: h, hops: (opts.hops || 0) + 1 })).then(resolve, reject);
        }
        if (opts.stream) return resolve(res);
        const chunks = []; res.on('data', (d) => chunks.push(d));
        res.on('end', () => { const body = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(body); } catch (e) { /* not json */ }
          resolve({ status: res.statusCode, json, body }); });
      });
      req.on('timeout', () => req.destroy(new Error('Microsoft did not answer in time')));
      req.on('error', reject);
      if (opts.body) req.write(opts.body);
      req.end();
    });
  }
  let tok = { key: '', value: '', until: 0 };
  async function token(k) {
    const key = k.tenant + '|' + k.client;
    if (tok.key === key && tok.until > Date.now() + 60000) return tok.value;
    const body = new URLSearchParams({ client_id: k.client, client_secret: k.secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }).toString();
    const r = await call(LOGIN + '/' + encodeURIComponent(k.tenant) + '/oauth2/v2.0/token', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } });
    if (r.status !== 200 || !r.json || !r.json.access_token) throw new Error('Microsoft 365 refused the sign-in' + (r.json && r.json.error_description ? ': ' + String(r.json.error_description).split('\n')[0] : ' (' + r.status + ')'));
    tok = { key, value: r.json.access_token, until: Date.now() + (Number(r.json.expires_in) || 3600) * 1000 };
    return tok.value;
  }
  const drive = (k) => GRAPH + '/users/' + encodeURIComponent(k.user) + '/drive';
  const pathUrl = (k, rel) => { const p = [k.folder, rel].filter(Boolean).join('/'); return p ? drive(k) + '/root:/' + p.split('/').map(encodeURIComponent).join('/') + ':' : drive(k) + '/root'; };
  async function graph(k, url, again) {
    const t = await token(k);
    const r = await call(url, { headers: { Authorization: 'Bearer ' + t } });
    /* A token issued before a permission was granted does not carry it: on a refusal, a fresh token is asked for once. */
    if ((r.status === 403 || r.status === 401) && !again) { tok = { key: '', value: '', until: 0 }; return graph(k, url, true); }
    const why = r.json && r.json.error ? ' (Microsoft: ' + [r.json.error.code, r.json.error.message].filter(Boolean).join(' — ').slice(0, 200) + ')' : '';
    if (r.status === 404) { const e = new Error('Not found in OneDrive' + (k.folder ? ' — check that ' + k.user + ' has OneDrive and a folder “' + k.folder + '”' : ' — check that ' + k.user + ' has OneDrive') + '.' + why); e.status = 404; throw e; }
    if (r.status === 403 || r.status === 401) {
      /* Microsoft answers a user with no OneDrive (not licensed for it, or never opened) with a 403 "generalException";
         a missing permission comes back as accessDenied / Authorization_RequestDenied. */
      const code = String((r.json && r.json.error && r.json.error.code) || '');
      const noDrive = /generalException|notFound|mysite|ResourceNotFound|itemNotFound/i.test(code + ' ' + ((r.json && r.json.error && r.json.error.message) || ''));
      const e = new Error(noDrive
        ? 'Microsoft could not open the OneDrive of ' + k.user + '. It has none yet: the account needs a Microsoft 365 licence that includes OneDrive, and must have opened OneDrive once (a shared mailbox or an alias such as noreply has no OneDrive). Use a licensed user’s address in Setup → Connections → Microsoft 365 → “OneDrive for course videos”.' + why
        : 'Microsoft refused: the app registration needs the Files.Read.All application permission, with admin consent.' + why);
      e.status = 403; throw e;
    }
    if (r.status >= 400) { const e = new Error('OneDrive answered ' + r.status + (r.json && r.json.error ? ': ' + r.json.error.message : '')); e.status = 502; throw e; }
    return r.json;
  }
  /* Where the configured folder sits, so nothing outside it is browsed or played. */
  let rootCache = { key: '', path: '', id: '' };
  async function root(k) {
    const key = k.user + '|' + k.folder;
    if (rootCache.key === key && rootCache.at > Date.now() - 600000) return rootCache;
    const j = await graph(k, pathUrl(k, '') + '?$select=id,name,parentReference');
    const p = ((j.parentReference && j.parentReference.path) || '') + (k.folder ? '/' + j.name : '');
    rootCache = { key, id: j.id, path: k.folder ? p : '/drive/root:', at: Date.now() };
    return rootCache;
  }
  const inside = (r, item) => { const p = String((item.parentReference && item.parentReference.path) || ''); return item.id === r.id || p === r.path || p.startsWith(r.path + '/'); };
  const isVideo = (it) => !!it.file && (/^video\//.test(String(it.file.mimeType || '')) || VIDEO_EXT.test(it.name || ''));

  app.get('/api/sdc/onedrive/status', checkApiKey, (req, res) => {
    const user = signedInUser(req);
    if (!mayManage(user)) return res.status(403).json({ ok: false, message: 'Only course managers pick videos from OneDrive.' });
    const k = odConf();
    res.json(k.ok ? { ok: true, user: k.user, folder: k.folder || '(the whole OneDrive)' } : { ok: false, message: k.why });
  });
  /* GET /api/sdc/onedrive/browse?item=<folder id>  — a folder's sub-folders and videos (managers). */
  app.get('/api/sdc/onedrive/browse', checkApiKey, async (req, res) => {
    const user = signedInUser(req);
    if (!mayManage(user)) return res.status(403).json({ ok: false, message: 'Only course managers pick videos from OneDrive.' });
    const k = odConf();
    if (!k.ok) return res.status(409).json({ ok: false, notConfigured: true, message: k.why });
    try {
      const r = await root(k);
      const item = String((req.query || {}).item || '');
      let here = { id: r.id, name: k.folder || 'OneDrive', parentReference: { path: '' } };
      if (item && item !== r.id) {
        if (!odItemOk(item)) return res.status(400).json({ ok: false, message: 'That is not a OneDrive folder.' });
        here = await graph(k, drive(k) + '/items/' + encodeURIComponent(item) + '?$select=id,name,folder,parentReference');
        if (!here.folder || !inside(r, here)) return res.status(403).json({ ok: false, message: 'That folder is outside the course-video folder.' });
      }
      const list = [];
      let url = drive(k) + '/items/' + encodeURIComponent(here.id) + '/children?$top=200&$select=id,name,size,folder,file,lastModifiedDateTime,parentReference';
      for (let i = 0; url && i < 10; i++) { const j = await graph(k, url); (j.value || []).forEach((x) => list.push(x)); url = j['@odata.nextLink'] || ''; }
      const crumbs = [];
      if (here.id !== r.id) { const rel = String((here.parentReference && here.parentReference.path) || '').slice(r.path.length).split('/').filter(Boolean); crumbs.push(...rel, here.name); }
      res.set('Cache-Control', 'no-store').json({ ok: true, folder: k.folder || 'OneDrive', here: { id: here.id, name: here.name, isRoot: here.id === r.id, crumbs },
        parent: here.id === r.id ? null : (here.parentReference && here.parentReference.id) || r.id,
        items: list.filter((x) => x.folder || isVideo(x)).map((x) => ({ id: x.id, name: x.name, folder: !!x.folder, children: x.folder ? x.folder.childCount : undefined,
          size: x.size || 0, mime: x.file ? x.file.mimeType || '' : '', modified: x.lastModifiedDateTime || '' }))
          .sort((a, b) => (b.folder - a.folder) || String(a.name).localeCompare(String(b.name))) });
    } catch (e) { res.status(e.status || 502).json({ ok: false, message: e.message }); }
  });
  /* When the file's answer carries no download address, its /content address sends one as a redirect (read, not followed). */
  async function contentAddress(k, id, again) {
    const t = await token(k);
    const up = await call(drive(k) + '/items/' + encodeURIComponent(id) + '/content', { stream: true, follow: false, headers: { Authorization: 'Bearer ' + t } });
    up.destroy();
    if ((up.statusCode === 401 || up.statusCode === 403) && !again) { tok = { key: '', value: '', until: 0 }; return contentAddress(k, id, true); }
    return [301, 302, 303, 307, 308].includes(up.statusCode) && up.headers.location ? new URL(up.headers.location, GRAPH).toString() : '';
  }
  /* The short-lived download address of a file, kept a few minutes; refreshed when OneDrive says it has expired. */
  const links = new Map();
  async function link(k, id, fresh) {
    const hit = links.get(id);
    if (!fresh && hit && hit.until > Date.now()) return hit;
    /* No $select: OneDrive for Business leaves the download address out of an answer that names its fields. */
    const j = await graph(k, drive(k) + '/items/' + encodeURIComponent(id));
    const r = await root(k);
    if (!inside(r, j)) { const e = new Error('That file is outside the course-video folder.'); e.status = 403; throw e; }
    if (!isVideo(j)) { const e = new Error('That file is not a video.'); e.status = 415; throw e; }
    const url = j['@microsoft.graph.downloadUrl'] || await contentAddress(k, id);
    if (!url) { const e = new Error('OneDrive gave no download address for it (neither on the file nor from its /content address).'); e.status = 502; throw e; }
    const out = { url, mime: (j.file && j.file.mimeType) || 'video/mp4', size: j.size || 0, name: j.name, until: Date.now() + 10 * 60000 };
    links.set(id, out);
    if (links.size > 500) links.delete(links.keys().next().value);
    return out;
  }
  /* GET /api/sdc/od/:itemId — the video, streamed from OneDrive with byte ranges. Like /api/sdc/media/:id, no
     API key header (a <video> cannot send one): the sign-in gate has checked the session, and here whoever may
     see a course that uses the file may play it; a file no saved course uses yet is for course managers. */
  /* What a file is, read from its first bytes (and its last, when the index sits at the end): whether a browser can play it. */
  async function peek(l, range) {
    const up = await call(l.url, { stream: true, timeout: 30000, headers: { Range: range } });
    const chunks = []; let n = 0;
    await new Promise((resolve) => { up.on('data', (d) => { chunks.push(d); n += d.length; if (n > 600000) { up.destroy(); resolve(); } }); up.on('end', resolve); up.on('error', resolve); up.on('close', resolve); });
    return { status: up.statusCode, type: String(up.headers['content-type'] || ''), range: up.headers['content-range'] || '', buf: Buffer.concat(chunks) };
  }
  async function check(k, id) {
    const l = await link(k, id, true);
    const head = await peek(l, 'bytes=0-524287');
    const out = { ok: true, name: l.name, size: l.size, mime: l.mime, upstream: head.status, ranges: head.status === 206 };
    if (head.status >= 400) return Object.assign(out, { ok: false, problem: 'OneDrive did not send the file (' + head.status + ').' });
    const b = head.buf;
    let text = b.toString('latin1');
    if (b.length >= 4 && b.readUInt32BE(0) === 0x1A45DFA3) out.container = 'WEBM / Matroska';
    else if (b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp') { const brand = b.toString('latin1', 8, 12); out.container = brand === 'qt  ' ? 'MOV (QuickTime)' : 'MP4 (' + brand.trim() + ')'; }
    else out.container = 'unknown';
    if (!/moov/.test(text) && l.size > b.length && head.status === 206) {
      const tail = await peek(l, 'bytes=' + Math.max(0, l.size - 524288) + '-' + (l.size - 1));
      text += tail.buf.toString('latin1');
      out.indexAtEnd = true;
    }
    out.codec = /hvc1|hev1/.test(text) ? 'HEVC (H.265)' : /avc1|avc3/.test(text) ? 'H.264' : /av01/.test(text) ? 'AV1' : /vp09/.test(text) ? 'VP9' : out.container.startsWith('WEBM') ? 'VP8 / VP9' : 'unknown';
    if (out.codec === 'HEVC (H.265)') { out.ok = false; out.problem = 'The video is HEVC (H.265), which Chrome, Edge and Firefox on most computers cannot play. Save or export it as MP4 with H.264 (most screen recorders and HandBrake offer it) and pick it again.'; }
    else if (out.container === 'MOV (QuickTime)') out.warn = 'A MOV file plays in some browsers only. MP4 with H.264 plays everywhere.';
    else if (out.container === 'unknown') { out.ok = false; out.problem = 'This does not look like a video file a browser can play (' + (l.mime || 'unknown type') + ').'; }
    if (!out.ranges) out.warn = (out.warn ? out.warn + ' ' : '') + 'OneDrive did not send byte ranges, so seeking may not work.';
    return out;
  }
  app.get('/api/sdc/od/:id', async (req, res) => {
    const id = String(req.params.id || '');
    if (!odItemOk(id)) return res.status(404).end();
    const user = signedInUser(req);
    if (!user) return res.status(401).end();
    if (!mayManage(user)) {
      const m = memberOf(user);
      if (!coursesUsing(id).some((c) => maySee(c, user, m, false))) return res.status(403).end();
    }
    const k = odConf();
    if (!k.ok) return (req.query || {}).check ? res.status(503).json({ ok: false, problem: k.why }) : res.status(503).type('text/plain').send(k.why);
    /* ?check=1: why a video does not play, in words (the player and the course builder ask). */
    if ((req.query || {}).check) {
      try { return res.set('Cache-Control', 'no-store').json(await check(k, id)); }
      catch (e) { return res.status(200).json({ ok: false, problem: e.message }); }
    }
    try {
      let l = await link(k, id), up;
      const ask = (x) => call(x.url, { stream: true, timeout: 30000, headers: req.headers.range ? { Range: req.headers.range } : {} });
      up = await ask(l);
      if (up.statusCode === 401 || up.statusCode === 403 || up.statusCode === 404) { up.resume(); l = await link(k, id, true); up = await ask(l); }
      if (up.statusCode >= 400) { up.resume(); return res.status(502).type('text/plain').send('OneDrive did not send the video (' + up.statusCode + ').'); }
      res.status(up.statusCode === 206 ? 206 : 200);
      res.set('Content-Type', /^video\//.test(String(up.headers['content-type'] || '')) ? up.headers['content-type'] : l.mime);
      ['content-length', 'content-range', 'last-modified', 'etag'].forEach((h) => { if (up.headers[h]) res.set(h, up.headers[h]); });
      res.set('Accept-Ranges', 'bytes');
      res.set('Cache-Control', 'private, max-age=600');
      up.pipe(res);
      req.on('close', () => up.destroy());
    } catch (e) { if (!res.headersSent) res.status(e.status || 502).type('text/plain').send(e.message); }
  });

  const videoInCourses = (lmvId) => coursesUsing(lmvId).length > 0;
  return { mayManage, maySee, filterCourses, memberOf, courseAllowsVideo, videoInCourses, MEDIA_DIR };
}

module.exports = { install, ACCESS_MODES };
