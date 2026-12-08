'use strict';
/* THE VIDEO LIBRARY of the Skill Development Center (store `lmsVideos`).

   Videos are uploaded in Setup › Import / Export & Backup › Import, and the
   Skill Development Center's lessons choose from them (public/skill-center.js,
   skill-center-server.js). This file stores and plays them, as drawn on the
   AWS diagram:

     an admin or course manager picks a video in Setup › Import  →  POST
     /api/lms/videos/upload; the server notes the video and hands back a
     presigned S3 PUT, good for one hour, for this one key  →  the browser
     uploads straight to the PRIVATE bucket (videos are big; they never pass
     through the app servers)  →  POST .../complete, which checks the object
     is really there and marks the video ready (with its length and a
     thumbnail taken from it in the browser).

     a learner opens a lesson  →  GET /api/lms/videos/:id/play returns a
     CloudFront signed URL (or a presigned S3 URL where CloudFront signing is
     not set up), good for a few hours. Nobody can play a video without
     signing in, and a link that leaks stops working.

   Without a bucket (a laptop, the tests) the same API keeps the files on
   disk beside data.json and streams them, with range requests, itself.

   Who may upload and delete: an admin or a Skill Development Center course
   manager. Who may watch: whoever may open a course that uses the video
   (the course's access rule), or — for a video no course uses — the
   video's own audience (everyone, staff or partners). */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 5 * 1024 * 1024 * 1024;          // one PUT to S3 takes up to 5 GB
const TYPES = { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'video/x-m4v': '.m4v' };
const AUDIENCES = new Set(['all', 'staff', 'partners']);

function install(deps) {
  const { app, express, checkApiKey, signedInUser, storeList, store, writeToDisk, writeHistory, publishChange,
    isPartnerSide, s3, dataDir } = deps;
  /* The Skill Development Center (skill-center-server.js) decides who builds
     courses and who may watch a video a course uses; set after it is installed. */
  let sdc = null;
  const useS3 = !!(s3 && s3.enabled());
  const LOCAL_DIR = path.join(dataDir, 'lms-videos');
  const KEY = 'lmsVideos';

  /* Who manages the video library: an admin, or a Skill Development
     Center course manager (Manage Module Settings, a partner on L7). */
  const isAdmin = (u) => !!(u && (u.role === 'admin' || (sdc && sdc.mayManage(u))));
  const now = () => new Date().toISOString();
  /* origin: the browser tab that made the change (X-Client-Id), so that tab
     does not hear its own save back as a colleague's. */
  function save(list, by, req) {
    const before = store[KEY];
    store[KEY] = JSON.stringify(list);
    writeHistory(KEY, before, list, by || 'learning');
    writeToDisk();
    publishChange([KEY], (req && req.get('X-Client-Id')) || 'lms');
  }
  /* Where a video's file is: worked out from its id and type every time,
     never read from the row — a row somebody edited could otherwise point
     at any object in the private bucket (review 27-11-2026). A row whose id
     is not one this file makes points nowhere. */
  const ID_RE = /^LMV-[0-9a-f]{20}$/;
  const fileName = (v) => (v && ID_RE.test(String(v.id)) && TYPES[v.mime] ? v.id + TYPES[v.mime] : null);
  const objKey = (v) => { const f = fileName(v); return f ? 'lms-videos/' + f : null; };
  const localPath = (v) => { const f = fileName(v); return f ? path.join(LOCAL_DIR, f) : null; };
  /* A YouTube link in the library (02-12-2026): no file of ours — the video stays on YouTube and a lesson
     embeds it. Its id is made here like any other; only the 11-character YouTube id is kept from the link. */
  const YT_RE = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/;
  const isLink = (v) => !!(v && v.kind === 'youtube' && ID_RE.test(String(v.id)) && /^[\w-]{11}$/.test(String(v.youtubeId || '')));
  function list() { return storeList(KEY).filter((v) => v && v.id && !v.deletedAt && (fileName(v) || isLink(v))); }
  function canSee(user, v) {
    if (!user) return false;
    if (isAdmin(user)) return true;
    if (v.status !== 'ready') return false;
    /* A video a course uses is watched under that course's access rule —
       and only under it: the video's own audience no longer applies. */
    if (sdc && sdc.videoInCourses(v.id)) return sdc.courseAllowsVideo(user, v.id);
    const partner = isPartnerSide(user);
    return v.audience === 'all' || !v.audience || (v.audience === 'partners' ? partner : !partner);
  }
  function view(v, user) {
    const out = { id: v.id, title: v.title, description: v.description || '', category: v.category || '',
      audience: v.audience || 'all', size: v.size || 0, mime: v.mime, durationSec: v.durationSec || null,
      status: v.status, createdAt: v.createdAt, uploadedBy: v.uploadedBy || '', posterId: v.posterId || '' };
    if (isLink(v)) { out.kind = 'youtube'; out.youtubeId = v.youtubeId; out.url = 'https://www.youtube.com/watch?v=' + v.youtubeId; }
    if (!isAdmin(user)) delete out.uploadedBy;
    return out;
  }
  const clean = (s, n) => String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

  app.get('/api/lms/config', checkApiKey, (req, res) => {
    const u = signedInUser(req);
    res.set('Cache-Control', 'no-store').json({ ok: true, canUpload: isAdmin(u), storage: useS3 ? 's3' : 'local',
      maxBytes: MAX_BYTES, types: Object.keys(TYPES), email: u ? u.email : '' });
  });

  app.get('/api/lms/videos', checkApiKey, (req, res) => {
    const u = signedInUser(req);
    const rows = list().filter((v) => canSee(u, v)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    res.set('Cache-Control', 'no-store').json({ ok: true, videos: rows.map((v) => view(v, u)) });
  });

  /* 1. An admin asks to upload: the record is made, and a one-hour PUT. */
  app.post('/api/lms/videos/upload', checkApiKey, async (req, res) => {
    const u = signedInUser(req);
    res.set('Cache-Control', 'no-store');
    if (!isAdmin(u)) return res.status(403).json({ ok: false, message: 'Only an admin can upload training videos.' });
    const b = req.body || {};
    const mime = String(b.mime || '');
    const size = Number(b.size) || 0;
    const title = clean(b.title, 200);
    if (!title) return res.status(400).json({ ok: false, message: 'Give the video a title.' });
    if (!TYPES[mime]) return res.status(400).json({ ok: false, message: 'Upload an MP4, WebM, MOV or M4V video.' });
    if (size <= 0 || size > MAX_BYTES) return res.status(400).json({ ok: false, message: 'A video can be at most 5 GB.' });
    const audience = AUDIENCES.has(b.audience) ? b.audience : 'all';
    const id = 'LMV-' + crypto.randomBytes(10).toString('hex');
    const key = 'lms-videos/' + id + TYPES[mime];
    const rec = { id, title, description: clean(b.description, 2000), category: clean(b.category, 100), audience,
      mime, size, s3Key: key, status: 'uploading', uploadedBy: u.email, createdAt: now(), updatedAt: now() };
    const all = storeList(KEY); all.push(rec);
    save(all, u.email, req);
    const uploadUrl = useS3 ? await s3.presignPut(key, mime, 3600) : '/api/lms/videos/' + id + '/file';
    res.json({ ok: true, id, uploadUrl, method: 'PUT', headers: { 'Content-Type': mime }, direct: useS3 });
  });

  /* A YouTube link, added to the library by an admin or course manager: ready at once, nothing to upload. */
  app.post('/api/lms/videos/link', checkApiKey, (req, res) => {
    const u = signedInUser(req);
    res.set('Cache-Control', 'no-store');
    if (!isAdmin(u)) return res.status(403).json({ ok: false, message: 'Only an admin or a course manager can add training videos.' });
    const b = req.body || {};
    const title = clean(b.title, 200);
    const m = YT_RE.exec(String(b.url || '').trim());
    if (!m) return res.status(400).json({ ok: false, message: 'That is not a YouTube video link. Paste the address of the video, e.g. https://www.youtube.com/watch?v=… or https://youtu.be/…' });
    if (!title) return res.status(400).json({ ok: false, message: 'Give the video a title.' });
    const d = Number(b.durationSec);
    const rec = { id: 'LMV-' + crypto.randomBytes(10).toString('hex'), kind: 'youtube', youtubeId: m[1], title,
      description: clean(b.description, 2000), category: clean(b.category, 100), audience: AUDIENCES.has(b.audience) ? b.audience : 'all',
      mime: 'video/youtube', size: 0, durationSec: d > 0 && d < 100000 ? Math.round(d) : null, status: 'ready',
      uploadedBy: u.email, createdAt: now(), updatedAt: now(), readyAt: now() };
    const all = storeList(KEY); all.push(rec);
    save(all, u.email, req);
    res.json({ ok: true, video: view(rec, u) });
  });

  /* Local storage only: the file itself, streamed to disk. */
  app.put('/api/lms/videos/:id/file', checkApiKey, (req, res) => {
    const u = signedInUser(req);
    if (useS3) return res.status(404).json({ ok: false });
    if (!isAdmin(u)) return res.status(403).json({ ok: false, message: 'Only an admin can upload training videos.' });
    const v = list().find((x) => x.id === req.params.id);
    if (!v || v.status !== 'uploading') return res.status(404).json({ ok: false, message: 'No such upload.' });
    fs.mkdirSync(LOCAL_DIR, { recursive: true });
    const file = localPath(v);
    const out = fs.createWriteStream(file + '.part');
    let bytes = 0, failed = false;
    req.on('data', (c) => { bytes += c.length; if (bytes > MAX_BYTES && !failed) { failed = true; req.destroy(); out.destroy(); } });
    req.pipe(out);
    out.on('finish', () => {
      if (failed) return;
      fs.rename(file + '.part', file, (err) => (err ? res.status(500).json({ ok: false, message: err.message }) : res.json({ ok: true, size: bytes })));
    });
    out.on('error', (e) => { if (!res.headersSent) res.status(500).json({ ok: false, message: e.message }); });
  });

  /* 2. The upload is finished: check it is really there, then it is ready. */
  app.post('/api/lms/videos/:id/complete', checkApiKey, async (req, res) => {
    const u = signedInUser(req);
    res.set('Cache-Control', 'no-store');
    if (!isAdmin(u)) return res.status(403).json({ ok: false, message: 'Only an admin can upload training videos.' });
    const all = storeList(KEY);
    const v = all.find((x) => x && x.id === req.params.id && !x.deletedAt && fileName(x));
    if (!v) return res.status(404).json({ ok: false, message: 'No such video.' });
    let size = 0;
    if (useS3) {
      const h = await s3.head(objKey(v));
      if (!h) return res.status(409).json({ ok: false, message: 'The file has not arrived in storage yet. Upload it again.' });
      size = Number(h.ContentLength) || 0;
    } else {
      try { size = fs.statSync(localPath(v)).size; }
      catch (e) { return res.status(409).json({ ok: false, message: 'The file has not arrived yet. Upload it again.' }); }
    }
    v.size = size;
    const d = Number((req.body || {}).durationSec);
    if (d > 0 && d < 100000) v.durationSec = Math.round(d);
    // A frame of the video, taken in the browser and kept as a thumbnail.
    const poster = String((req.body || {}).posterId || '');
    if (/^SDM-[0-9a-f]{32}$/.test(poster)) v.posterId = poster;
    v.status = 'ready'; v.updatedAt = now(); v.readyAt = now();
    save(all, u.email, req);
    res.json({ ok: true, video: view(v, u) });
  });

  /* 3. Watching: a link that works for a few hours, for this person only
     because only a signed-in person can ask for one. */
  app.get('/api/lms/videos/:id/play', checkApiKey, async (req, res) => {
    const u = signedInUser(req);
    res.set('Cache-Control', 'no-store');
    const v = list().find((x) => x.id === req.params.id);
    if (!v || !canSee(u, v)) return res.status(404).json({ ok: false, message: 'No such video.' });
    if (isLink(v)) return res.json({ ok: true, kind: 'youtube', youtubeId: v.youtubeId, url: 'https://www.youtube-nocookie.com/embed/' + v.youtubeId });
    if (v.status !== 'ready') return res.status(409).json({ ok: false, message: 'This video is still uploading.' });
    const url = useS3 ? await s3.playbackUrl(objKey(v), 4 * 3600) : '/api/lms/videos/' + v.id + '/stream';
    res.json({ ok: true, url, expiresInSec: 4 * 3600, mime: v.mime });
  });

  /* Local storage only: the video, with range requests so it can seek. */
  app.get('/api/lms/videos/:id/stream', checkApiKey, (req, res) => {
    const u = signedInUser(req);
    if (useS3) return res.status(404).end();
    const v = list().find((x) => x.id === req.params.id);
    if (!v || !canSee(u, v) || v.status !== 'ready' || !localPath(v)) return res.status(404).end();   // a YouTube link has no file here
    res.set('Cache-Control', 'private, no-store');
    res.sendFile(localPath(v), { dotfiles: 'allow', acceptRanges: true, headers: { 'Content-Type': v.mime } }, (err) => { if (err && !res.headersSent) res.status(err.statusCode || 404).end(); });
  });

  app.patch('/api/lms/videos/:id', checkApiKey, (req, res) => {
    const u = signedInUser(req);
    res.set('Cache-Control', 'no-store');
    if (!isAdmin(u)) return res.status(403).json({ ok: false, message: 'Only an admin can change training videos.' });
    const all = storeList(KEY);
    const v = all.find((x) => x && x.id === req.params.id && !x.deletedAt && (fileName(x) || isLink(x)));
    if (!v) return res.status(404).json({ ok: false, message: 'No such video.' });
    const b = req.body || {};
    if (b.title !== undefined) { const t = clean(b.title, 200); if (!t) return res.status(400).json({ ok: false, message: 'A title is needed.' }); v.title = t; }
    if (b.description !== undefined) v.description = clean(b.description, 2000);
    if (b.category !== undefined) v.category = clean(b.category, 100);
    if (b.audience !== undefined && AUDIENCES.has(b.audience)) v.audience = b.audience;
    v.updatedAt = now();
    save(all, u.email, req);
    res.json({ ok: true, video: view(v, u) });
  });

  /* Deleting marks the record (it stays in the history) and removes the
     object; S3 versioning keeps the old version for 90 days in case. */
  app.delete('/api/lms/videos/:id', checkApiKey, async (req, res) => {
    const u = signedInUser(req);
    res.set('Cache-Control', 'no-store');
    if (!isAdmin(u)) return res.status(403).json({ ok: false, message: 'Only an admin can delete training videos.' });
    const all = storeList(KEY);
    const v = all.find((x) => x && x.id === req.params.id && !x.deletedAt && (fileName(x) || isLink(x)));
    if (!v) return res.status(404).json({ ok: false, message: 'No such video.' });
    v.deletedAt = now(); v.deletedBy = u.email; v.updatedAt = now();
    save(all, u.email, req);
    if (isLink(v)) return res.json({ ok: true });          // nothing of ours to remove: the video is on YouTube
    try {
      if (useS3) await s3.remove(objKey(v));
      else fs.rmSync(localPath(v), { force: true });
    } catch (e) { console.error('lms: could not delete the file', v.id, e.message); }
    res.json({ ok: true });
  });

  /* The Skill Development Center is a page inside BOSS (public/skill-center.js,
     route `skills`). The old addresses of the stand-alone page lead there. */
  app.get(['/learning', '/learning/', '/learning/*splat', '/skill-development-center', '/skill-development-center/', '/skill-development', '/sdc'],
    (req, res) => res.redirect('/?view=skills'));
  return { useSkillCenter(x) { sdc = x; } };
}

module.exports = { install, TYPES, MAX_BYTES };
