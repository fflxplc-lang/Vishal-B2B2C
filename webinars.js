'use strict';
/* WEBINAR MANAGEMENT (12-12-2026, "Freedom LifeX BOSS Webinar Management"
   implementation specification v1.0).

   BOSS is the official record of every webinar. It creates and publishes
   them, runs the participant's registration and join journey, links each
   registration to the firm's existing lead or client (or makes a lead by
   the website rules), keeps attendance and turns it into MIS and follow-up
   work. The Freedom LifeX webinar website only renders: it reads published
   webinars and posts registrations through the /api/public/webinars API.

   WHAT IS STORED, AND WHERE
     webinars.json beside data.json (mode 600), not the shared store: it
     holds participants' contact details, hashed codes and the webhook
     secret, which no colleague's browser should load. Leads, tasks,
     notifications and the audit trail it raises go to the main store as
     the website-lead endpoint's do.
       webinars        the webinar, its website content, integration, reminders, attendance rules
       registrations   one per person per webinar, linked to a lead or client
       events          attendance join/leave events (provider-confirmed: webhook, report import, or a
                       host's manual entry), each with its idempotency key
       messages        Q&A — BOSS-managed unless the provider's chat API is confirmed
       access          join attempts and why a refused one was refused (no codes, no keys)
       logs            integration and delivery log: status, retries, last error, manual retry
       audit           who did what to which webinar or registration

   VENDOR-DEPENDENT BEHAVIOUR (spec §12, "approval gate")
     Nothing here assumes what the Webinar.gg plan can do. Each webinar's
     integration records the room ID and the approved room URL entered by
     an administrator (manual setup), and a capability matrix that stays
     "unconfirmed" until somebody confirms it. The webhook receiver accepts
     a normalised event list signed with a shared secret; mapping the
     vendor's own payload onto it is one adapter function (normaliseEvents).
     Chat events from the provider are kept only when the webinar's chat
     capability is confirmed; otherwise Q&A is BOSS's own and is labelled
     so — a host's reply is never shown as a Webinar.gg reply. YouTube view
     counts are never attendance.

   WHO MAY DO WHAT
     manage  (create, edit, publish, cancel, integrations, imports, retries, settings):
             a BOSS administrator, a team member with role Admin, or one with the
             "Manage webinars" admin flag.
     host    the team members named as a webinar's hosts: that webinar only —
             its registrations, attendance, live session state and Q&A.
     view    Marketing staff (Campaigns view) inside the Webinar module's departments:
             webinars and MIS, and only the registrations of leads and clients they
             can see in BOSS.
     A participant reaches only their own registration, with the key BOSS mailed them. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STATUSES = ['Draft', 'Published', 'Cancelled', 'Ended'];
const SESSION_STATES = ['Not started', 'Live', 'Paused', 'Ended'];
const CAPS = ['api', 'roomApi', 'tokenAccess', 'webhooks', 'attendanceReport', 'chat', 'youtubeInRoom'];
const CAP_VALUES = ['unconfirmed', 'yes', 'no'];
const SYNC = ['Pending', 'Synced', 'Failed', 'Needs Review'];
const OTP_TTL = 15 * 60 * 1000;
const OTP_TRIES = 5;
const MAX_SENDS_PER_HOUR = 5;
const RETRY_LIMIT = 5;
const JOIN_EARLY_MIN = 30;

const now = () => new Date().toISOString();
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, n || 200);
const line = (v, n) => clean(v, n).replace(/\s+/g, ' ');
const rid = (p, n) => p + '-' + crypto.randomBytes(n || 5).toString('hex').toUpperCase();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const normEmail = (v) => String(v || '').replace(/[\s ​-‍⁠﻿]/g, '').toLowerCase();
const normMobile = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eqSafe = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/* A wall-clock time in a time zone ("2026-12-20T18:30" in Asia/Kolkata) → the
   UTC instant. Times are kept in UTC; the zone is kept for display. */
function zoneOffsetMin(tz, at) {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const p = {}; f.formatToParts(at).forEach((x) => { p[x.type] = x.value; });
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return Math.round((asUtc - at.getTime()) / 60000);
  } catch (e) { return null; }
}
function localToUtc(local, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(local || ''));
  if (!m) return '';
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const off1 = zoneOffsetMin(tz, new Date(guess));
  if (off1 === null) return '';
  const off2 = zoneOffsetMin(tz, new Date(guess - off1 * 60000));
  return new Date(guess - (off2 === null ? off1 : off2) * 60000).toISOString();
}
function utcToLocal(iso, tz) {
  if (!iso) return '';
  const d = new Date(iso); if (isNaN(d)) return '';
  const off = zoneOffsetMin(tz, d) || 0;
  return new Date(d.getTime() + off * 60000).toISOString().slice(0, 16);
}
function showTime(iso, tz) {
  if (!iso) return '';
  try { return new Date(iso).toLocaleString('en-IN', { timeZone: tz || 'Asia/Kolkata', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' (' + (tz || 'Asia/Kolkata') + ')'; }
  catch (e) { return iso; }
}
function validZone(tz) { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; } }
function parseTime(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && isFinite(v)) return new Date(v > 1e12 ? v : v * 1000);
  const s = String(v).trim();
  let d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(s) ? new Date(s) : null;
  if (!d) {
    // A report's local time, with no zone: India time unless the report says otherwise.
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(s)
      || null;
    const iso = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
    if (iso) d = new Date(iso[1] + '-' + iso[2] + '-' + iso[3] + 'T' + iso[4] + ':' + iso[5] + ':' + (iso[6] || '00') + '+05:30');
    else if (m) {
      let h = Number(m[4]) % (m[7] ? 12 : 24); if (m[7] && /p/i.test(m[7])) h += 12;
      d = new Date(m[3] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0') + 'T' + String(h).padStart(2, '0') + ':' + m[5] + ':' + (m[6] || '00') + '+05:30');
    }
  }
  return d && !isNaN(d) ? d : null;
}

/* The time a participant was in the session: the union of their join→leave
   intervals, clipped to the window the webinar is measured over. A join with
   no leave runs to the end of that window (and is said so). Overlapping
   intervals (two devices, a repeated report line) are counted once. */
function computeAttendance(w, evs, rules) {
  /* At the same instant a leave is taken before a join, so "left and came straight back"
     is a re-entry rather than a join on top of a join. */
  const sorted = evs.filter((e) => e.status !== 'needs_review' && e.status !== 'discarded' && isFinite(new Date(e.at).getTime()))
    .slice().sort((a, b) => (new Date(a.at).getTime() - new Date(b.at).getTime()) || (a.type === 'leave' ? -1 : b.type === 'leave' ? 1 : 0));
  const measure = (rules && rules.measure) === 'actual' && w.actualStart ? 'actual' : 'scheduled';
  const from = new Date(measure === 'actual' ? w.actualStart : w.startsAt).getTime();
  const to = new Date(measure === 'actual' && w.actualEnd ? w.actualEnd : w.endsAt).getTime();
  /* Each leave closes the latest join still open (a second device, or a join reported twice,
     is a join on top of one already open). A join nothing closed ends at the last leave after
     it if there is one — the person left — and otherwise runs to the end of the session. The
     intervals are then clipped to the session and merged, so no minute is counted twice. */
  const intervals = [], stack = []; let entries = 0, openEnded = false;
  sorted.forEach((e) => {
    const t = new Date(e.at).getTime();
    if (e.type === 'join') { if (!stack.length) entries++; stack.push(t); }
    else if (e.type === 'leave' && stack.length) intervals.push([stack.pop(), t]);
  });
  const lastLeave = sorted.filter((e) => e.type === 'leave').reduce((m, e) => Math.max(m, new Date(e.at).getTime()), -Infinity);
  stack.forEach((t) => {
    if (lastLeave > t) intervals.push([t, lastLeave]);
    else { intervals.push([t, Math.max(t, to)]); openEnded = true; }
  });
  const clipped = intervals.map(([a, b]) => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const merged = [];
  clipped.forEach((iv) => { const last = merged[merged.length - 1]; if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]); else merged.push(iv.slice()); });
  const total = Math.round(merged.reduce((s, [a, b]) => s + (b - a), 0) / 1000);
  const dur = Math.max(1, Math.round((to - from) / 1000));
  const pct = Math.min(100, Math.round(total / dur * 1000) / 10);
  const joinTimes = sorted.filter((e) => e.type === 'join').map((e) => e.at);
  const leaveTimes = sorted.filter((e) => e.type === 'leave').map((e) => e.at);
  return { firstJoinAt: joinTimes[0] || null, lastLeaveAt: leaveTimes[leaveTimes.length - 1] || null, rejoinCount: Math.max(0, entries - 1),
    totalSeconds: total, percentage: total ? pct : 0, intervals: merged.map(([a, b]) => [new Date(a).toISOString(), new Date(b).toISOString()]),
    measuredOver: measure, durationSeconds: dur, openEnded };
}
/* The status the firm's rules give that time. With no threshold set, BOSS says
   only whether the person joined — it does not invent one. */
function attendanceStatus(a, rules, ended, verified) {
  const att = rules && Number.isFinite(rules.attendedMinPercent) ? rules.attendedMinPercent : null;
  const part = rules && Number.isFinite(rules.partialMinPercent) ? rules.partialMinPercent : null;
  if (!a.totalSeconds) return ended ? (verified ? 'Absent' : 'Not verified') : 'Not joined yet';
  if (att === null) return 'Joined';
  if (a.percentage >= att) return 'Attended';
  if (part !== null && a.percentage >= part) return 'Partially attended';
  return 'Below threshold';
}

function install(deps) {
  const { app, checkApiKey, signedInUser, access, storeList, putList, writeToDisk, sendMail, dataDir, callerIp,
    leadBranch, leadRm, leadId, ADDRESS_RE, pps } = deps;
  const FILE = process.env.CRM_WEBINAR_FILE || path.join(dataDir, 'webinars.json');
  const blank = () => ({ webinars: [], registrations: [], events: [], messages: [], access: [], logs: [], audit: [], seq: {}, settings: {},
    secret: crypto.randomBytes(32).toString('hex') });
  let db = blank();
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    db = Object.assign(blank(), raw);
    ['webinars', 'registrations', 'events', 'messages', 'access', 'logs', 'audit'].forEach((k) => { if (!Array.isArray(db[k])) db[k] = []; });
    if (!db.secret) db.secret = crypto.randomBytes(32).toString('hex');
  } catch (e) { /* none yet */ }
  let dirty = false;
  function persist() {
    dirty = false;
    const tmp = FILE + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(db), { mode: 0o600 });
      fs.renameSync(tmp, FILE);
    } catch (e) { console.error('[webinars] not saved:', e.message); }
  }
  const save = () => { if (!dirty) { dirty = true; setImmediate(persist); } };
  const trim = () => {
    if (db.access.length > 20000) db.access = db.access.slice(-20000);
    if (db.logs.length > 20000) db.logs = db.logs.slice(-20000);
    if (db.audit.length > 50000) db.audit = db.audit.slice(-50000);
  };
  const cfg = () => Object.assign({ siteUrl: '', bossUrl: '', fromName: 'Freedom LifeX', defaultTimezone: 'Asia/Kolkata', reminders: null }, db.settings || {});
  const webhookSecret = () => process.env.CRM_WEBINARGG_WEBHOOK_SECRET || (db.settings && db.settings.webhookSecret) || '';

  /* ---- who ---------------------------------------------------------------------------- */
  function who(req) {
    const user = signedInUser(req);
    if (!user) return null;
    const p = access.principal(user);
    const m = (p && p.member) || null;
    const flags = (m && m.adminFlags) || {};
    const admin = user.role === 'admin' || (m && m.role === 'Admin');
    const partner = !!(p && access.isPartnerSide(p));
    const manage = !partner && (admin || !!flags.manageWebinars);
    const perms = (m && m.perms) || {};
    const marketing = !partner && !!(perms.Campaigns && (perms.Campaigns.view || perms.Campaigns.create || perms.Campaigns.edit));
    const deptOk = !(p && p.dept && p.dept.applies) || !!(p.dept.fns && p.dept.fns.webinar);
    return { user, p, member: m, id: m ? m.id : 'user-' + user.id, name: (m && m.name) || user.name || user.email || 'BOSS', admin, manage, partner,
      viewAll: manage || (marketing && deptOk && p && p.kind === 'admin'), view: manage || (marketing && deptOk) };
  }
  const hostOf = (w, x) => !!(x && x.member && Array.isArray(w.hosts) && w.hosts.indexOf(x.member.id) >= 0);
  const canSeeWebinar = (w, x) => !!x && (x.manage || x.view || hostOf(w, x));
  const canRun = (w, x) => !!x && (x.manage || hostOf(w, x));
  /* The registrations somebody may open: all of a webinar they manage or host;
     otherwise those of leads and clients they can see in BOSS. */
  function regFilter(x) {
    if (x.manage || x.viewAll) return () => true;
    let seen = null;
    if (x.p && access.restricted(x.p)) { try { seen = access.reach(x.p); } catch (e) { seen = new Set(); } }
    const hosted = new Set(db.webinars.filter((w) => hostOf(w, x)).map((w) => w.id));
    return (r) => hosted.has(r.webinarId) || !seen || seen.has(r.leadId) || seen.has(r.clientId) || (r.ppsId && seen.has(r.ppsId));
  }
  const guard = (req, res, fn) => {
    const x = who(req);
    if (!x) return res.status(401).json({ ok: false, message: 'Sign in again.' });
    if (x.partner) return res.status(403).json({ ok: false, message: 'Webinar Management is not open to partner sign-ins.' });
    return fn(x);
  };
  const needManage = (x, res) => { if (x.manage) return true; res.status(403).json({ ok: false, message: 'Only an administrator (or somebody with "Manage webinars") can do this.' }); return false; };
  const byId = (id) => db.webinars.find((w) => w.id === id || w.slug === id);

  /* ---- audit and logs ------------------------------------------------------------------- */
  function audit(x, action, entityType, entityId, detail, before, after) {
    db.audit.push({ id: rid('WAU'), at: now(), actor: x ? x.id : 'Website', actorName: x ? x.name : 'Website', action, entityType, entityId,
      detail: detail ? clean(detail, 500) : undefined, before: before === undefined ? undefined : before, after: after === undefined ? undefined : after });
    trim(); save();
  }
  function logRow(o) {
    const row = Object.assign({ id: rid('WSL'), at: now(), provider: 'boss', direction: 'out', status: 'Pending', retryCount: 0, lastError: '', syncedAt: null }, o);
    db.logs.push(row); trim(); save();
    return row;
  }
  function mainAudit(module, recordId, action, field, value) {
    const list = storeList('auditLog');
    list.push({ id: 'AUD-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4), at: now(), by: 'Webinar', module, recordId, action,
      details: [{ field, oldValue: '', newValue: String(value) }] });
    putList('auditLog', list);
  }
  function notify(userId, title, body, view, arg) {
    if (!userId) return;
    const list = storeList('notifications');
    list.push({ id: 'NTF-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4), at: now(), userId, title, body, view, arg, kind: 'submission', by: 'Webinar' });
    putList('notifications', list);
  }

  /* ---- shapes ---------------------------------------------------------------------------- */
  function nextWebinarId() {
    const ym = new Date().toISOString().slice(2, 7).replace('-', '');
    db.seq[ym] = (db.seq[ym] || 0) + 1;
    let id;
    do { id = 'WBN-' + ym + '-' + String(db.seq[ym]).padStart(4, '0'); db.seq[ym]++; } while (byId(id));
    db.seq[ym]--;
    return id;
  }
  function slugOf(title, id) {
    const base = String(title || 'webinar').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'webinar';
    let s = base, n = 1;
    while (db.webinars.some((w) => w.slug === s && w.id !== id)) s = base + '-' + (++n);
    return s;
  }
  const DEFAULT_REMINDERS = () => [
    { id: 'R1D', offsetMinutes: 1440, enabled: true, subject: 'Tomorrow: {title}', body: 'Dear {name},\n\nA reminder that "{title}" starts {when}.\n\nJoin here when it begins: {joinLink}\n\nFreedom LifeX' },
    { id: 'R1H', offsetMinutes: 60, enabled: true, subject: 'Starting in one hour: {title}', body: 'Dear {name},\n\n"{title}" starts in one hour ({when}).\n\nJoin here: {joinLink}\n\nFreedom LifeX' },
  ];
  function emptyWebinar(x) {
    const at = now();
    return { id: '', slug: '', title: '', description: '', startsAt: '', endsAt: '', timezone: cfg().defaultTimezone, capacity: 0,
      regOpensAt: '', regClosesAt: '', hosts: [], speakers: [], banner: '', status: 'Draft', sessionState: 'Not started', actualStart: null, actualEnd: null,
      publishedAt: null, publishedBy: null, cancelledAt: null, endedAt: null,
      content: { publicTitle: '', publicDescription: '', banner: '', thumbnail: '', speakers: [], agenda: [], faqs: [], ctaRegister: 'Register now', ctaJoin: 'Join the webinar',
        consentText: 'I agree that Freedom LifeX may contact me about this webinar and related financial services. My details are used as described in the privacy policy.',
        consentVersion: 1, seoTitle: '', seoDescription: '', shareImage: '' },
      integration: { provider: 'Webinar.gg', setupMode: 'manual', roomId: '', roomUrl: '', youtubeVideoId: '', embedUrl: '', providerStatus: 'Not set up',
        capabilities: CAPS.reduce((o, k) => { o[k] = 'unconfirmed'; return o; }, {}), notes: '' },
      reminders: (cfg().reminders || DEFAULT_REMINDERS()).map((r) => Object.assign({}, r)),
      attendanceRules: { measure: 'scheduled', attendedMinPercent: null, partialMinPercent: null },
      qa: { mode: 'boss', open: true }, audience: 'pps',
      createdBy: x.id, createdByName: x.name, createdAt: at, updatedAt: at, updatedBy: x.id, version: 1 };
  }
  const isUrl = (u) => !u || /^https:\/\/[^\s<>"']+$/i.test(u) || /^\/[^\s<>"']*$/.test(u);
  const ytId = (v) => { const s = clean(v, 200); const m = /(?:v=|youtu\.be\/|embed\/|live\/)([A-Za-z0-9_-]{6,20})/.exec(s); return m ? m[1] : (/^[A-Za-z0-9_-]{6,20}$/.test(s) ? s : ''); };
  /* Apply what an administrator sent; return the problems (nothing is changed if there are any). */
  function applyEdit(w, b) {
    const wrong = [];
    const n = JSON.parse(JSON.stringify(w));
    if (b.title !== undefined) n.title = line(b.title, 160);
    if (b.audience !== undefined) { if (['pps', 'lms'].indexOf(b.audience) < 0) wrong.push('Registrations go to PPS or to LMS.'); else n.audience = b.audience; }
    if (b.description !== undefined) n.description = clean(b.description, 5000);
    if (b.timezone !== undefined) { const tz = line(b.timezone, 60) || 'Asia/Kolkata'; if (!validZone(tz)) wrong.push('"' + tz + '" is not a time zone.'); else n.timezone = tz; }
    const time = (k, v) => {
      if (v === undefined) return;
      if (v === '' || v === null) { n[k] = ''; return; }
      const s = String(v);
      const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? (isNaN(new Date(s)) ? '' : new Date(s).toISOString()) : localToUtc(s, n.timezone);
      if (!iso) wrong.push('"' + s + '" is not a date and time.'); else n[k] = iso;
    };
    // Times are read in the webinar's zone (set above first, so a zone change and its times agree).
    time('startsAt', b.startsAt); time('endsAt', b.endsAt); time('regOpensAt', b.regOpensAt); time('regClosesAt', b.regClosesAt);
    if (b.capacity !== undefined) { const c = Number(b.capacity); if (!Number.isInteger(c) || c < 0 || c > 1000000) wrong.push('Capacity must be a whole number (0 = no limit).'); else n.capacity = c; }
    if (b.hosts !== undefined) {
      const team = storeList('team').filter((t) => t && t.id && !t.deletedAt);
      const ids = (Array.isArray(b.hosts) ? b.hosts : []).map(String).filter((id, i, a) => a.indexOf(id) === i);
      const unknown = ids.filter((id) => !team.some((t) => t.id === id));
      if (unknown.length) wrong.push('Not a team member: ' + unknown.join(', ') + '.'); else n.hosts = ids;
    }
    if (b.speakers !== undefined) n.speakers = (Array.isArray(b.speakers) ? b.speakers : []).slice(0, 20).map((s) => ({ name: line(s && s.name, 100), title: line(s && s.title, 140), bio: clean(s && s.bio, 1500), photo: line(s && s.photo, 500) })).filter((s) => s.name);
    if (b.banner !== undefined) { n.banner = line(b.banner, 500); if (!isUrl(n.banner)) wrong.push('The banner must be an https:// address.'); }
    if (b.content && typeof b.content === 'object') {
      const c = b.content, o = n.content;
      ['publicTitle', 'ctaRegister', 'ctaJoin', 'seoTitle'].forEach((k) => { if (c[k] !== undefined) o[k] = line(c[k], 160); });
      ['publicDescription', 'seoDescription'].forEach((k) => { if (c[k] !== undefined) o[k] = clean(c[k], k === 'seoDescription' ? 300 : 8000); });
      ['banner', 'thumbnail', 'shareImage'].forEach((k) => { if (c[k] !== undefined) { o[k] = line(c[k], 500); if (!isUrl(o[k])) wrong.push('The ' + k + ' must be an https:// address.'); } });
      if (c.speakers !== undefined) o.speakers = (Array.isArray(c.speakers) ? c.speakers : []).slice(0, 20).map((s) => ({ name: line(s && s.name, 100), title: line(s && s.title, 140), bio: clean(s && s.bio, 1500), photo: line(s && s.photo, 500) })).filter((s) => s.name);
      if (c.agenda !== undefined) o.agenda = (Array.isArray(c.agenda) ? c.agenda : []).slice(0, 40).map((a) => ({ time: line(a && a.time, 40), item: line(a && a.item, 300) })).filter((a) => a.item);
      if (c.faqs !== undefined) o.faqs = (Array.isArray(c.faqs) ? c.faqs : []).slice(0, 40).map((f) => ({ q: line(f && f.q, 300), a: clean(f && f.a, 2000) })).filter((f) => f.q && f.a);
      if (c.consentText !== undefined) {
        const t = clean(c.consentText, 3000);
        if (t !== o.consentText) { o.consentText = t; o.consentVersion = (o.consentVersion || 0) + 1; }
      }
    }
    if (b.integration && typeof b.integration === 'object') {
      const g = b.integration, o = n.integration;
      if (g.setupMode !== undefined) o.setupMode = g.setupMode === 'api' ? 'api' : 'manual';
      if (g.roomId !== undefined) o.roomId = line(g.roomId, 120);
      if (g.roomUrl !== undefined) { o.roomUrl = line(g.roomUrl, 500); if (o.roomUrl && !/^https:\/\//i.test(o.roomUrl)) wrong.push('The room URL must be an https:// address.'); }
      if (g.youtubeVideoId !== undefined) { const v = ytId(g.youtubeVideoId); if (g.youtubeVideoId && !v) wrong.push('That is not a YouTube video or stream ID.'); o.youtubeVideoId = v; }
      if (g.embedUrl !== undefined) { o.embedUrl = line(g.embedUrl, 500); if (o.embedUrl && !/^https:\/\/(www\.)?(youtube\.com|youtube-nocookie\.com)\/embed\//i.test(o.embedUrl)) wrong.push('The embed URL must be a https://www.youtube.com/embed/… address.'); }
      if (o.youtubeVideoId && !o.embedUrl) o.embedUrl = 'https://www.youtube-nocookie.com/embed/' + o.youtubeVideoId;
      if (g.providerStatus !== undefined) o.providerStatus = line(g.providerStatus, 60);
      if (g.notes !== undefined) o.notes = clean(g.notes, 2000);
      if (g.capabilities && typeof g.capabilities === 'object') CAPS.forEach((k) => { if (g.capabilities[k] !== undefined) o.capabilities[k] = CAP_VALUES.indexOf(g.capabilities[k]) >= 0 ? g.capabilities[k] : 'unconfirmed'; });
      if (o.roomId && o.roomUrl && o.providerStatus === 'Not set up') o.providerStatus = 'Room saved (manual)';
    }
    if (b.reminders !== undefined) {
      const list = (Array.isArray(b.reminders) ? b.reminders : []).slice(0, 10).map((r, i) => ({ id: line(r && r.id, 20) || 'R' + (i + 1) + crypto.randomBytes(2).toString('hex'),
        offsetMinutes: Number(r && r.offsetMinutes), enabled: !!(r && r.enabled), subject: line(r && r.subject, 200), body: clean(r && r.body, 5000) }));
      if (list.some((r) => !Number.isInteger(r.offsetMinutes) || r.offsetMinutes < 5 || r.offsetMinutes > 43200)) wrong.push('Each reminder is between 5 minutes and 30 days before the start.');
      else if (list.some((r) => !r.subject || !r.body)) wrong.push('Each reminder needs a subject and a message.');
      else n.reminders = list;
    }
    if (b.attendanceRules && typeof b.attendanceRules === 'object') {
      const r = b.attendanceRules, o = n.attendanceRules;
      if (r.measure !== undefined) o.measure = r.measure === 'actual' ? 'actual' : 'scheduled';
      ['attendedMinPercent', 'partialMinPercent'].forEach((k) => {
        if (r[k] === undefined) return;
        if (r[k] === null || r[k] === '') { o[k] = null; return; }
        const v = Number(r[k]); if (!isFinite(v) || v < 0 || v > 100) wrong.push('A threshold is a percentage from 0 to 100.'); else o[k] = v;
      });
      if (o.attendedMinPercent !== null && o.partialMinPercent !== null && o.partialMinPercent > o.attendedMinPercent) wrong.push('The partial threshold cannot be above the attended one.');
    }
    if (b.qa && typeof b.qa === 'object') {
      if (b.qa.mode !== undefined) n.qa.mode = ['boss', 'provider', 'off'].indexOf(b.qa.mode) >= 0 ? b.qa.mode : 'boss';
      if (b.qa.open !== undefined) n.qa.open = !!b.qa.open;
      if (n.qa.mode === 'provider' && n.integration.capabilities.chat !== 'yes') wrong.push('Provider chat can be chosen only once the Webinar.gg chat capability is confirmed. Until then Q&A is BOSS-managed.');
    }
    if (n.startsAt && n.endsAt && n.endsAt <= n.startsAt) wrong.push('The end must be after the start.');
    if (n.regOpensAt && n.regClosesAt && n.regClosesAt <= n.regOpensAt) wrong.push('Registration must close after it opens.');
    if (n.regClosesAt && n.endsAt && n.regClosesAt > n.endsAt) wrong.push('Registration cannot close after the webinar ends.');
    return { wrong, next: n };
  }
  function publishProblems(w) {
    const p = [];
    if (!w.title) p.push('a title');
    if (!w.startsAt || !w.endsAt) p.push('a start and an end');
    if (w.endsAt && new Date(w.endsAt).getTime() <= Date.now()) p.push('an end still to come');
    if (!w.content.consentText) p.push('consent text for the registration page');
    if (!(w.content.publicDescription || w.description)) p.push('a description');
    return p;
  }

  /* ---- counts --------------------------------------------------------------------------- */
  const regsOf = (wid) => db.registrations.filter((r) => r.webinarId === wid);
  const activeRegs = (wid) => regsOf(wid).filter((r) => r.status !== 'Cancelled');
  const eventsOf = (wid, regId) => db.events.filter((e) => e.webinarId === wid && (regId === undefined || e.registrationId === regId));
  const ended = (w) => w.status === 'Ended' || w.sessionState === 'Ended' || (w.endsAt && new Date(w.endsAt).getTime() < Date.now());
  function attendanceOf(w, r) {
    const evs = eventsOf(w.id, r.id);
    const a = computeAttendance(w, evs, w.attendanceRules);
    a.status = attendanceStatus(a, w.attendanceRules, ended(w), r.verification === 'Verified');
    const review = db.events.some((e) => e.webinarId === w.id && e.registrationId === r.id && e.status === 'needs_review');
    a.syncStatus = review || a.openEnded ? 'Needs Review' : evs.length ? 'Synced' : ended(w) ? 'Synced' : 'Pending';
    a.sources = Array.from(new Set(evs.map((e) => e.source)));
    a.events = evs.length;
    a.syncedAt = evs.length ? evs.map((e) => e.receivedAt).sort().pop() : null;
    return a;
  }
  function counts(w) {
    const regs = activeRegs(w.id);
    const verified = regs.filter((r) => r.verification === 'Verified');
    let attended = 0, absent = 0;
    if (regs.length) verified.forEach((r) => { const a = attendanceOf(w, r); if (a.totalSeconds > 0) attended++; else if (ended(w)) absent++; });
    return { registrations: regs.length, cancelled: regsOf(w.id).length - regs.length, verified: verified.length, attendees: attended, absent,
      seatsLeft: w.capacity ? Math.max(0, w.capacity - regs.length) : null };
  }
  function adminView(w, x) {
    return Object.assign({}, w, { counts: counts(w), local: { startsAt: utcToLocal(w.startsAt, w.timezone), endsAt: utcToLocal(w.endsAt, w.timezone),
      regOpensAt: utcToLocal(w.regOpensAt, w.timezone), regClosesAt: utcToLocal(w.regClosesAt, w.timezone) },
    canManage: !!x.manage, canRun: canRun(w, x), isHost: hostOf(w, x), phase: phaseOf(w) });
  }
  function phaseOf(w) {
    if (w.status === 'Cancelled') return 'Cancelled';
    if (w.status === 'Draft') return 'Draft';
    if (w.sessionState === 'Live' || w.sessionState === 'Paused') return 'Live';
    if (ended(w)) return 'Ended';
    return 'Upcoming';
  }
  function regView(r, x) {
    const w = byId(r.webinarId) || {};
    const a = w.id ? attendanceOf(w, r) : null;
    return { id: r.id, webinarId: r.webinarId, webinarTitle: w.title || '', name: r.name, email: r.email, mobile: r.mobile, city: r.city || '', company: r.company || '',
      profession: r.profession || '', source: r.source, linkType: r.linkType, leadId: r.leadId || '', clientId: r.clientId || '', ppsId: r.ppsId || '', prospectCreated: !!r.prospectCreated,
      matchedOn: r.matchedOn || '', verification: r.verification, verifiedAt: r.verifiedAt || null, status: r.status, registeredAt: r.registeredAt,
      consentAt: r.consent ? r.consent.at : null, consentVersion: r.consent ? r.consent.version : null, branch: r.branch || '', owner: r.owner || '',
      followUpTaskId: r.followUpTaskId || '', attendance: a ? { status: a.status, totalSeconds: a.totalSeconds, percentage: a.percentage, rejoinCount: a.rejoinCount,
        firstJoinAt: a.firstJoinAt, lastLeaveAt: a.lastLeaveAt, syncStatus: a.syncStatus } : null };
  }

  /* ---- mail ------------------------------------------------------------------------------ */
  function fill(t, w, r, extra) {
    const map = Object.assign({ name: r.name, title: w.content.publicTitle || w.title, when: showTime(w.startsAt, w.timezone), ends: showTime(w.endsAt, w.timezone),
      joinLink: '' }, extra || {});
    return String(t || '').replace(/\{(\w+)\}/g, (m, k) => (map[k] !== undefined ? map[k] : m));
  }
  const htmlOf = (text) => '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">' + esc(text).replace(/\n/g, '<br>')
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>') + '</div>';
  function autoRetryable(kind, json) { return kind !== 'otp' && !(json && json.notConfigured); }
  function deliver(kind, w, r, subject, text, log) {
    const row = log || logRow({ provider: 'email', direction: 'out', eventType: kind, webinarId: w.id, registrationId: r.id, externalEventId: '' });
    row.status = 'Pending'; row.lastAttemptAt = now();
    return new Promise((resolve) => {
      try {
        sendMail({ to: r.email, subject, body: htmlOf(text), html: true, channel: 'external', source: 'Webinar ' + kind }, null, (status, json) => {
          const ok = status === 200 && json && json.ok !== false;
          /* Not tried again by itself: a verification code (the person asks for
             another, and each new one replaces the last — resending on its own
             mailed a fresh code every few minutes), and any mail while the email
             channel is not set up (every attempt would only fail the same way). */
          const autoRetry = !ok && autoRetryable(kind, json);
          row.status = ok ? 'Synced' : (!autoRetry || row.retryCount + 1 >= RETRY_LIMIT ? 'Needs Review' : 'Failed');
          row.lastError = ok ? '' : clean((json && json.message) || ('HTTP ' + status), 300);
          if (ok) row.syncedAt = now();
          else if (autoRetry) row.nextRetryAt = new Date(Date.now() + Math.pow(2, row.retryCount) * 60000).toISOString();
          else row.nextRetryAt = null;
          save();
          resolve(ok);
        });
      } catch (e) {
        row.status = kind === 'otp' ? 'Needs Review' : 'Failed'; row.lastError = clean(e.message, 300);
        row.nextRetryAt = kind === 'otp' ? null : new Date(Date.now() + 60000).toISOString(); save(); resolve(false);
      }
    });
  }
  /* The address emailed links are built on. What is saved in Settings; else the public address the
     deploy gives BOSS (CRM_COMPANY_URL); else the address the request came in on — never an internal
     one (127.0.0.1, localhost, a private network), which only works on the server itself. A link
     carrying one could not be opened from anybody's phone or computer (21-12-2026). */
  const internal = (u) => { try { const h = new URL(u).hostname.replace(/^\[|\]$/g, '');
    return /^(localhost|0\.0\.0\.0|::1?|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(h) || h.indexOf('.') < 0 && h.indexOf(':') < 0; } catch (e) { return true; } };
  const cleanBase = (u) => { const v = String(u || '').trim().replace(/\/+$/, ''); return v && /^https?:\/\//i.test(v) && !internal(v) ? v : ''; };
  const publicBase = () => cleanBase(cfg().bossUrl) || cleanBase(process.env.CRM_WEBINAR_BOSS_URL) || cleanBase(process.env.CRM_COMPANY_URL);
  const bossBase = (req) => publicBase() || (req ? cleanBase(req.protocol + '://' + req.get('host')) : '');
  /* The secure join link: a BOSS address carrying the registration and its key.
     BOSS checks it and hands over to the website's join page (or, with none
     set, shows the session itself). */
  // Decided when the mail goes: the public address as it is now, before whatever was noted at registration.
  function joinLinkFor(r, key, base) { return (publicBase() || cleanBase(base) || cleanBase(r.joinLinkBase)) + '/w/join?r=' + encodeURIComponent(r.id) + '&k=' + encodeURIComponent(key); }
  function issueOtp(r) {
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const token = b64u(crypto.randomBytes(24));
    r.otp = { hash: sha(db.secret + '|' + r.id + '|' + code), linkHash: sha(db.secret + '|link|' + r.id + '|' + token), expiresAt: new Date(Date.now() + OTP_TTL).toISOString(),
      attempts: 0, sentAt: now() };
    r.sends = (r.sends || []).filter((t) => Date.now() - new Date(t).getTime() < 3600000).concat([now()]);
    return { code, token };
  }
  async function sendOtp(w, r, base, log) {
    const { code, token } = issueOtp(r);
    const site = cfg().siteUrl;
    const link = site ? site.replace(/\/+$/, '') + '/verify?r=' + encodeURIComponent(r.id) + '&t=' + encodeURIComponent(token) : '';
    const text = 'Dear ' + r.name + ',\n\nYour verification code for "' + (w.content.publicTitle || w.title) + '" is ' + code + '.\nIt is valid for 15 minutes.'
      + (link ? '\n\nOr verify with this link: ' + link : '') + '\n\nIf you did not register, ignore this message.\n\nFreedom LifeX';
    save();
    return deliver('otp', w, r, 'Your verification code: ' + code, text, log);
  }
  async function sendConfirmation(w, r, base, log) {
    const key = b64u(crypto.randomBytes(24));
    r.joinKeyHash = sha(db.secret + '|join|' + r.id + '|' + key);
    r.joinLinkBase = cleanBase(base) || cleanBase(r.joinLinkBase) || '';
    save();
    const link = joinLinkFor(r, key, r.joinLinkBase);
    const text = 'Dear ' + r.name + ',\n\nYou are registered for "' + (w.content.publicTitle || w.title) + '".\n\nWhen: ' + showTime(w.startsAt, w.timezone) + '\nEnds: ' + showTime(w.endsAt, w.timezone)
      + (w.content.speakers && w.content.speakers.length ? '\nSpeakers: ' + w.content.speakers.map((s) => s.name).join(', ') : '')
      + '\n\nYour personal join link (please do not share it): ' + link + '\nIt opens ' + JOIN_EARLY_MIN + ' minutes before the start.\n\nRegistration ID: ' + r.id + '\n\nFreedom LifeX';
    return deliver('confirmation', w, r, 'You are registered: ' + (w.content.publicTitle || w.title), text, log);
  }

  /* ---- linking to the firm's records --------------------------------------------------- */
  /* Where a webinar's registrations go: PPS (partner prospects) unless the webinar says LMS.
     A webinar from before the choice is PPS: the firm's webinars are its partner sessions. */
  const audienceOf = (w) => (pps && w.audience !== 'lms' ? 'pps' : 'lms');
  function linkPerson(b, w, regId) {
    if (audienceOf(w) === 'pps') {
      const p = pps.webinarProspect({ name: b.name, email: b.email, mobile: b.mobile, city: b.city, state: b.state, occupation: b.profession || b.occupation,
        referralCode: b.referralCode || b.ref, source: b.source, registrationId: regId, webinar: { id: w.id, title: w.title, startsAt: w.startsAt } });
      return { linkType: 'pps', ppsId: p.id, leadId: '', clientId: '', matchedOn: p.matchedOn, owner: p.assignedTo, branch: p.branch, created: p.created };
    }
    const email = normEmail(b.email), mobile = normMobile(b.mobile);
    const live = (l) => l && l.id && !l.deletedAt;
    const recent = (a, z) => String(z.updatedAt || z.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
    const clients = storeList('clients').filter(live);
    const byEmail = (list) => email ? list.filter((c) => normEmail(c.email) === email || normEmail(c.emailId) === email) : [];
    const byMobile = (list) => mobile ? list.filter((c) => normMobile(c.mobile) === mobile || normMobile(c.mobileNo) === mobile) : [];
    let hit = byEmail(clients).sort(recent)[0], on = 'email';
    if (!hit) { hit = byMobile(clients).sort(recent)[0]; on = 'mobile'; }
    if (hit) return { linkType: 'client', clientId: hit.id, leadId: hit.convertedFromLeadId || '', matchedOn: on, owner: hit.rmName || '', branch: hit.branch || '', created: false };
    const leads = storeList('leads');
    const liveLeads = leads.filter(live);
    hit = byEmail(liveLeads).sort(recent)[0]; on = 'email';
    if (!hit) { hit = byMobile(liveLeads).sort(recent)[0]; on = 'mobile'; }
    if (hit) {
      if (hit.convertedToClientId && clients.some((c) => c.id === hit.convertedToClientId)) {
        const c = clients.find((x) => x.id === hit.convertedToClientId);
        return { linkType: 'client', clientId: c.id, leadId: hit.id, matchedOn: on + ' (lead converted)', owner: c.rmName || '', branch: c.branch || '', created: false };
      }
      return { linkType: 'lead', leadId: hit.id, clientId: '', matchedOn: on, owner: hit.assignedTo || '', branch: hit.branch || '', created: false };
    }
    /* Nobody on file: a new lead, made the way the website makes one — branch from
       the city, the RM of that branch with the fewest open leads. */
    const parts = line(b.name, 80).split(' ');
    const branch = leadBranch(b.city || '');
    const at = now();
    const lead = { id: leadId(), firstName: parts[0], lastName: parts.slice(1).join(' '), mobile, email: email, city: line(b.city, 60), branch,
      occupation: line(b.profession, 60), company: line(b.company, 120), source: 'Webinar', callType: 'Inbound', assignedTo: leadRm(branch, leads),
      description: 'Registered for the webinar "' + (w.title) + '" (' + w.id + ') on ' + new Date(at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + '.',
      webinarSource: { webinarId: w.id, title: w.title, utm: b.utm || null },
      status: 'created', blueprintHistory: [{ state: 'created', at, by: 'Webinar' }], createdAt: at, createdBy: 'Webinar' };
    leads.push(lead);
    putList('leads', leads);
    mainAudit('LMS', lead.id, 'Create', 'Webinar registration', w.id);
    return { linkType: 'lead', leadId: lead.id, clientId: '', matchedOn: '', owner: lead.assignedTo || '', branch, created: true };
  }

  const linkLine = (l) => l.linkType === 'pps' ? (l.created ? 'New PPS prospect ' + l.ppsId : 'Linked to PPS prospect ' + l.ppsId + ' by ' + l.matchedOn)
    : l.created ? 'New lead ' + l.leadId : 'Linked to ' + (l.clientId || l.leadId) + ' by ' + l.matchedOn;
  /* What happened at the webinar, on the PPS prospect (partner-journey.js moves its stage). */
  function toPps(r, ev) {
    if (!pps || !r || !r.ppsId) return;
    try { pps.webinarEvent(r.ppsId, ev); } catch (e) { console.error('[webinars] PPS update:', e.message); }
  }
  function ppsAttendance(w) {
    if (!pps || !ended(w)) return;
    activeRegs(w.id).filter((r) => r.ppsId && r.verification === 'Verified').forEach((r) => {
      const a = attendanceOf(w, r);
      const key = a.status + '|' + a.totalSeconds;
      if (r.ppsAttendanceSent === key) return;
      toPps(r, { type: 'attendance', webinarId: w.id, title: w.title, status: a.status, minutes: Math.round(a.totalSeconds / 6) / 10, percentage: a.percentage });
      r.ppsAttendanceSent = key;
    });
    save();
  }

  /* Registrations made before they went to PPS (19-12-2026): each one of a PPS webinar is given
     its PPS prospect now, once, and the prospect is brought up to what has already happened.
     A lead the webinar made in LMS earlier is left where it is; the registration notes it. */
  function backfillPps() {
    if (!pps) return 0;
    let n = 0;
    db.registrations.filter((r) => !r.ppsId && r.status !== 'Cancelled').forEach((r) => {
      const w = byId(r.webinarId);
      if (!w || audienceOf(w) !== 'pps') return;
      try {
        const link = linkPerson({ name: r.name, email: r.email, mobile: r.mobile, city: r.city, profession: r.profession, source: r.source }, w, r.id);
        if (r.linkType !== 'pps' && (r.leadId || r.clientId)) r.earlierLink = { linkType: r.linkType, leadId: r.leadId || '', clientId: r.clientId || '' };
        Object.assign(r, { linkType: 'pps', ppsId: link.ppsId, matchedOn: link.matchedOn, prospectCreated: link.created, owner: link.owner || r.owner, branch: link.branch || r.branch });
        r.history = (r.history || []).concat([{ at: now(), event: 'Sent to PPS', detail: linkLine(link) }]).slice(-100);
        if (r.verification === 'Verified') toPps(r, { type: 'verified', title: w.title });
        if ((r.history || []).some((h) => h.event === 'Join granted')) { r.ppsJoinedSent = now(); toPps(r, { type: 'joined', title: w.title }); }
        n++;
      } catch (e) { console.error('[webinars] PPS backfill ' + r.id + ':', e.message); }
    });
    if (n) { db.webinars.filter((w) => audienceOf(w) === 'pps').forEach((w) => ppsAttendance(w)); audit(null, 'Registrations sent to PPS', 'system', '', n + ' registration(s)'); save(); }
    return n;
  }
  setImmediate(() => { try { const n = backfillPps(); if (n) console.log('[webinars] ' + n + ' earlier registration(s) sent to PPS'); } catch (e) { console.error('[webinars] PPS backfill:', e.message); } });

  /* ---- public: the website -------------------------------------------------------------- */
  const ORIGINS = String(process.env.WEBINAR_SITE_ORIGINS || process.env.WEBSITE_LEAD_ORIGINS || '').split(/[\s,]+/).map((s) => s.replace(/\/+$/, '')).filter(Boolean);
  function cors(req, res) {
    const origin = String(req.headers.origin || '').replace(/\/+$/, '');
    const allowed = !ORIGINS.length || (origin && ORIGINS.includes(origin)) || !origin;
    if (origin && allowed) {
      res.set('Access-Control-Allow-Origin', origin); res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); res.set('Access-Control-Allow-Headers', 'Content-Type'); res.set('Access-Control-Max-Age', '600');
    }
    return allowed;
  }
  const hits = new Map();
  function throttled(req, bucket, max) {
    const k = bucket + '|' + callerIp(req), t = Date.now();
    const list = (hits.get(k) || []).filter((x) => t - x < 60000);
    list.push(t); hits.set(k, list);
    if (hits.size > 10000) hits.clear();
    return list.length > max;
  }
  function pub(req, res, bucket, max) {
    res.set('Cache-Control', 'no-store');
    if (!cors(req, res)) { res.status(403).json({ ok: false, message: 'This website is not allowed to use the webinar API.' }); return false; }
    if (throttled(req, bucket, max)) { res.status(429).json({ ok: false, message: 'Too many requests. Please try again in a minute.' }); return false; }
    return true;
  }
  const regOpen = (w) => {
    const t = Date.now();
    if (w.status !== 'Published' || ended(w)) return false;
    if (w.regOpensAt && t < new Date(w.regOpensAt).getTime()) return false;
    if (w.regClosesAt && t > new Date(w.regClosesAt).getTime()) return false;
    return true;
  };
  function publicView(w) {
    const c = w.content, n = counts(w);
    return { id: w.id, slug: w.slug, title: c.publicTitle || w.title, description: c.publicDescription || w.description, startsAt: w.startsAt, endsAt: w.endsAt,
      timezone: w.timezone, startsLocal: utcToLocal(w.startsAt, w.timezone), banner: c.banner || w.banner || '', thumbnail: c.thumbnail || '',
      speakers: (c.speakers && c.speakers.length ? c.speakers : w.speakers) || [], agenda: c.agenda || [], faqs: c.faqs || [],
      cta: { register: c.ctaRegister, join: c.ctaJoin }, consent: { text: c.consentText, version: c.consentVersion },
      seo: { title: c.seoTitle || c.publicTitle || w.title, description: c.seoDescription || '', image: c.shareImage || c.thumbnail || c.banner || '' },
      registrationOpen: regOpen(w), registrationOpensAt: w.regOpensAt || null, registrationClosesAt: w.regClosesAt || null,
      seatsLeft: n.seatsLeft, full: !!(w.capacity && n.seatsLeft === 0), phase: phaseOf(w), sessionState: w.sessionState, updatedAt: w.updatedAt };
  }
  ['/api/public/webinars', '/api/public/webinars/:id', '/api/public/webinars/:id/register', '/api/public/registrations/:id/verify',
    '/api/public/registrations/:id/resend', '/api/public/webinars/:id/join', '/api/public/webinars/:id/questions'].forEach((p) => app.options(p, (req, res) => {
    if (!cors(req, res)) return res.status(403).end(); res.status(204).end();
  }));
  app.get('/api/public/webinars', (req, res) => {
    if (!pub(req, res, 'read', 120)) return;
    const list = db.webinars.filter((w) => w.status === 'Published' && !ended(w)).sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)));
    res.json({ ok: true, webinars: list.map(publicView) });
  });
  app.get('/api/public/webinars/:id', (req, res) => {
    if (!pub(req, res, 'read', 120)) return;
    const w = byId(req.params.id);
    if (!w || w.status !== 'Published') return res.status(404).json({ ok: false, message: 'No such webinar.' });
    res.json({ ok: true, webinar: publicView(w) });
  });
  app.post('/api/public/webinars/:id/register', async (req, res) => {
    if (!pub(req, res, 'register', 8)) return;
    const w = byId(req.params.id);
    if (!w || w.status !== 'Published') return res.status(404).json({ ok: false, message: 'No such webinar.' });
    if (!regOpen(w)) return res.status(409).json({ ok: false, message: 'Registration for this webinar is closed.' });
    const b = req.body || {};
    const name = line(b.name, 80), email = normEmail(b.email), mobile = normMobile(b.mobile);
    const wrong = [];
    if (name.length < 2) wrong.push('Please enter your full name.');
    if (!ADDRESS_RE.test(email)) wrong.push('Please enter a valid email.');
    if (!/^[6-9]\d{9}$/.test(mobile)) wrong.push('Please enter a valid 10-digit mobile number.');
    if (b.consent !== true) wrong.push('Please accept the consent statement to register.');
    if (b.consentVersion !== undefined && Number(b.consentVersion) !== Number(w.content.consentVersion)) wrong.push('The consent statement has changed. Please reload the page.');
    if (wrong.length) return res.status(400).json({ ok: false, message: wrong.join(' ') });
    const base = bossBase(req);
    const mine = regsOf(w.id).find((r) => r.emailNorm === email && r.status !== 'Cancelled');
    if (mine) {
      // Registering again is not a second registration: a code is sent again if still unverified.
      if (mine.verification !== 'Verified') {
        if ((mine.sends || []).filter((t) => Date.now() - new Date(t).getTime() < 3600000).length >= MAX_SENDS_PER_HOUR)
          return res.status(429).json({ ok: false, message: 'Too many codes sent. Please try again in an hour.' });
        await sendOtp(w, mine, base);
      }
      return res.json({ ok: true, registrationId: mine.id, repeat: true, verification: mine.verification === 'Verified' ? 'verified' : 'otp_sent',
        message: mine.verification === 'Verified' ? 'You are already registered. Your join link was sent by email.' : 'You are already registered. We have sent you a new verification code.' });
    }
    if (w.capacity && activeRegs(w.id).length >= w.capacity) return res.status(409).json({ ok: false, message: 'This webinar is full.' });
    const regId = rid('WRG', 6);
    const link = linkPerson(b, w, regId);
    const r = { id: regId, webinarId: w.id, name, email, emailNorm: email, mobile, mobileNorm: mobile, city: line(b.city, 60), company: line(b.company, 120),
      profession: line(b.profession, 60), source: line(b.source, 60) || 'Website', utm: b.utm && typeof b.utm === 'object'
        ? Object.fromEntries(Object.entries(b.utm).slice(0, 6).map(([k, v]) => [line(k, 30), line(v, 120)])) : null,
      submitted: { name: line(b.name, 80), email: line(b.email, 160), mobile: line(b.mobile, 30), city: line(b.city, 60), company: line(b.company, 120), profession: line(b.profession, 60) },
      linkType: link.linkType, leadId: link.leadId, clientId: link.clientId, ppsId: link.ppsId || '', matchedOn: link.matchedOn, prospectCreated: link.created, owner: link.owner, branch: link.branch,
      consent: { at: now(), version: w.content.consentVersion, textHash: sha(w.content.consentText).slice(0, 16) },
      status: 'Registered', verification: 'Pending', registeredAt: now(), history: [{ at: now(), event: 'Registered', detail: linkLine(link) }] };
    db.registrations.push(r);
    audit(null, 'Registration created', 'registration', r.id, w.id + ' · ' + linkLine(link));
    if (link.owner) notify(link.owner, 'Webinar registration: ' + name, (link.created ? (link.linkType === 'pps' ? 'New PPS prospect from' : 'New lead from')
      : 'Your ' + (link.linkType === 'pps' ? 'PPS prospect' : link.linkType) + ' registered for') + ' "' + w.title + '" · ' + showTime(w.startsAt, w.timezone),
      link.linkType === 'client' ? 'cms' : link.linkType === 'pps' ? 'pps' : 'lms', link.ppsId || link.clientId || link.leadId);
    writeToDisk();
    const sent = await sendOtp(w, r, base);
    res.json({ ok: true, registrationId: r.id, verification: 'otp_sent', mailSent: sent,
      message: sent ? 'Thank you! We have emailed you a verification code.' : 'You are registered, but we could not send the verification email just now. We will try again shortly.' });
  });
  app.post('/api/public/registrations/:id/resend', async (req, res) => {
    if (!pub(req, res, 'resend', 5)) return;
    const r = db.registrations.find((x) => x.id === req.params.id);
    const w = r && byId(r.webinarId);
    if (!r || !w || r.status === 'Cancelled') return res.status(404).json({ ok: false, message: 'No such registration.' });
    if (r.verification === 'Verified') return res.json({ ok: true, verification: 'verified', message: 'Already verified.' });
    if ((r.sends || []).filter((t) => Date.now() - new Date(t).getTime() < 3600000).length >= MAX_SENDS_PER_HOUR)
      return res.status(429).json({ ok: false, message: 'Too many codes sent. Please try again in an hour.' });
    const sent = await sendOtp(w, r, bossBase(req));
    res.json({ ok: true, mailSent: sent, message: sent ? 'A new code has been sent.' : 'We could not send the email just now.' });
  });
  app.post('/api/public/registrations/:id/verify', async (req, res) => {
    if (!pub(req, res, 'verify', 15)) return;
    const b = req.body || {};
    const r = db.registrations.find((x) => x.id === req.params.id);
    const w = r && byId(r.webinarId);
    if (!r || !w || r.status === 'Cancelled') return res.status(404).json({ ok: false, message: 'No such registration.' });
    if (r.verification === 'Verified') return res.json({ ok: true, verification: 'verified', message: 'Your email is already verified.' });
    const o = r.otp;
    const fail = (why, msg, code) => {
      r.history = (r.history || []).concat([{ at: now(), event: 'Verification failed', detail: why }]).slice(-100); save();
      return res.status(code || 400).json({ ok: false, message: msg });
    };
    if (!o) return fail('no code issued', 'Please ask for a new code.');
    if (new Date(o.expiresAt).getTime() < Date.now()) return fail('code expired', 'This code has expired. Please ask for a new one.');
    if (o.attempts >= OTP_TRIES) return fail('too many attempts', 'Too many wrong attempts. Please ask for a new code.', 429);
    const code = String(b.code || '').replace(/\D/g, '');
    const token = String(b.token || '');
    // Only a code or link BOSS issued verifies: a "verified" flag from the caller means nothing.
    const ok = (code && eqSafe(sha(db.secret + '|' + r.id + '|' + code), o.hash)) || (token && eqSafe(sha(db.secret + '|link|' + r.id + '|' + token), o.linkHash));
    if (!ok) { o.attempts++; return fail('wrong code (attempt ' + o.attempts + ')', 'That code is not right.' + (OTP_TRIES - o.attempts > 0 ? ' ' + (OTP_TRIES - o.attempts) + ' attempts left.' : '')); }
    r.verification = 'Verified'; r.verifiedAt = now(); r.verifiedBy = code ? 'code' : 'link'; delete r.otp;
    r.history = (r.history || []).concat([{ at: now(), event: 'Email verified', detail: 'by ' + r.verifiedBy }]).slice(-100);
    audit(null, 'Email verified', 'registration', r.id, 'by ' + r.verifiedBy);
    toPps(r, { type: 'verified', title: w.title });
    const sent = await sendConfirmation(w, r, bossBase(req));
    res.json({ ok: true, verification: 'verified', mailSent: sent, message: 'Your email is verified. Your personal join link has been emailed to you.' });
  });

  /* Joining: the registration, its key and its standing are checked; only then is
     the approved room / embed handed over, with a BOSS ticket for Q&A. */
  function ticketFor(r, w) {
    const exp = new Date(w.endsAt).getTime() + 2 * 3600000;
    const body = r.id + '.' + exp;
    return body + '.' + b64u(crypto.createHmac('sha256', db.secret).update('ticket|' + body).digest());
  }
  function ticketReg(t, wid) {
    const p = String(t || '').split('.');
    if (p.length !== 3 || Number(p[1]) < Date.now()) return null;
    const want = b64u(crypto.createHmac('sha256', db.secret).update('ticket|' + p[0] + '.' + p[1]).digest());
    if (!eqSafe(want, p[2])) return null;
    const r = db.registrations.find((x) => x.id === p[0] && x.webinarId === wid);
    return r && r.status !== 'Cancelled' && r.verification === 'Verified' ? r : null;
  }
  function checkJoin(wid, regId, key) {
    const w = byId(wid);
    if (!w) return { code: 404, reason: 'unknown_webinar', message: 'No such webinar.' };
    const r = db.registrations.find((x) => x.id === String(regId || ''));
    if (!r) return { code: 403, reason: 'unknown_registration', message: 'This registration was not found.', w };
    if (r.webinarId !== w.id) return { code: 403, reason: 'other_webinar', message: 'This registration is for a different webinar.', w, r };
    if (w.status === 'Cancelled') return { code: 409, reason: 'cancelled_webinar', message: 'This webinar has been cancelled.', w, r };
    if (w.status !== 'Published' && w.status !== 'Ended') return { code: 409, reason: 'not_published', message: 'This webinar is not open.', w, r };
    if (r.status === 'Cancelled') return { code: 403, reason: 'cancelled_registration', message: 'This registration has been cancelled.', w, r };
    if (r.verification !== 'Verified') return { code: 403, reason: 'unverified', message: 'Please verify your email first.', w, r };
    if (!r.joinKeyHash || !key || !eqSafe(sha(db.secret + '|join|' + r.id + '|' + key), r.joinKeyHash)) return { code: 403, reason: 'bad_key', message: 'This join link is not valid. Please use the latest link we emailed you.', w, r };
    if (ended(w)) return { code: 409, reason: 'ended', message: 'This webinar has ended.', w, r };
    if (Date.now() < new Date(w.startsAt).getTime() - JOIN_EARLY_MIN * 60000) return { code: 409, reason: 'too_early', message: 'The session opens ' + JOIN_EARLY_MIN + ' minutes before it starts: ' + showTime(w.startsAt, w.timezone) + '.', w, r };
    return { ok: true, w, r };
  }
  function recordAccess(req, wid, regId, result) {
    db.access.push({ id: rid('WAC'), at: now(), webinarId: wid || '', registrationId: line(regId, 40), ok: !!result.ok, reason: result.ok ? 'granted' : result.reason,
      ipHash: sha(db.secret + '|ip|' + callerIp(req)).slice(0, 12) });
    if (result.r) result.r.history = (result.r.history || []).concat([{ at: now(), event: result.ok ? 'Join granted' : 'Join refused', detail: result.ok ? '' : result.reason }]).slice(-100);
    if (result.ok && result.r && !result.r.ppsJoinedSent) { result.r.ppsJoinedSent = now(); toPps(result.r, { type: 'joined', title: result.w && result.w.title }); }
    trim(); save();
  }
  function joinPayload(w, r) {
    const g = w.integration;
    return { ok: true, webinar: { id: w.id, title: w.content.publicTitle || w.title, startsAt: w.startsAt, endsAt: w.endsAt, timezone: w.timezone, sessionState: w.sessionState },
      participant: { registrationId: r.id, name: r.name },
      room: g.roomUrl ? { provider: g.provider, url: g.roomUrl, roomId: g.roomId, tokenAccess: g.capabilities.tokenAccess === 'yes' ? 'not yet integrated' : 'not available' } : null,
      youtube: g.embedUrl ? { videoId: g.youtubeVideoId, embedUrl: g.embedUrl } : null,
      qa: { mode: w.qa.mode, open: !!w.qa.open && w.qa.mode !== 'off', ticket: w.qa.mode === 'off' ? null : ticketFor(r, w),
        note: w.qa.mode === 'boss' ? 'Questions go to the Freedom LifeX team through BOSS; replies come from BOSS.' : '' } };
  }
  app.post('/api/public/webinars/:id/join', (req, res) => {
    if (!pub(req, res, 'join', 30)) return;
    const b = req.body || {};
    const v = checkJoin(req.params.id, b.registrationId, b.key);
    recordAccess(req, v.w ? v.w.id : '', b.registrationId, v);
    if (!v.ok) return res.status(v.code).json({ ok: false, reason: v.reason, message: v.message });
    res.json(joinPayload(v.w, v.r));
  });
  /* The emailed link. With the website's join page set, BOSS hands over to it;
     without, it shows the session on a plain BOSS page. */
  app.get('/w/join', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (throttled(req, 'joinpage', 30)) return res.status(429).send('Too many requests. Please try again in a minute.');
    const regId = String(req.query.r || ''), key = String(req.query.k || '');
    const r = db.registrations.find((x) => x.id === regId);
    const v = checkJoin(r ? r.webinarId : '', regId, key);
    recordAccess(req, v.w ? v.w.id : '', regId, v);
    const page = (title, inner) => '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">'
      + '<title>' + esc(title) + '</title><style>body{font-family:Arial,sans-serif;margin:0;background:#f5f6f8;color:#1f2937}main{max-width:860px;margin:0 auto;padding:24px 16px}'
      + '.card{background:#fff;border-radius:10px;padding:18px;box-shadow:0 1px 3px rgba(0,0,0,.08);margin-bottom:14px}iframe{width:100%;aspect-ratio:16/9;border:0;border-radius:8px}a.btn{display:inline-block;background:#1d4ed8;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none}</style></head><body><main>' + inner + '</main></body></html>';
    if (!v.ok) return res.status(v.code).send(page('Webinar', '<div class="card"><h2>Cannot join</h2><p>' + esc(v.message) + '</p></div>'));
    const site = cfg().siteUrl;
    if (site) return res.redirect(302, site.replace(/\/+$/, '') + '/join?w=' + encodeURIComponent(v.w.slug) + '&r=' + encodeURIComponent(regId) + '&k=' + encodeURIComponent(key));
    const j = joinPayload(v.w, v.r);
    res.send(page(j.webinar.title, '<div class="card"><h2>' + esc(j.webinar.title) + '</h2><p>' + esc(showTime(v.w.startsAt, v.w.timezone)) + ' · ' + esc(v.r.name) + '</p>'
      + (j.youtube ? '<iframe src="' + esc(j.youtube.embedUrl) + '" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>' : '')
      + (j.room ? '<p><a class="btn" href="' + esc(j.room.url) + '" rel="noopener">' + esc(v.w.content.ctaJoin || 'Join the webinar') + '</a></p>' : '')
      + (!j.youtube && !j.room ? '<p>The session link is not ready yet. Please come back closer to the start.</p>' : '') + '</div>'));
  });
  /* Q&A: a participant's own questions and the answers to them, plus answers the host made public. */
  app.get('/api/public/webinars/:id/questions', (req, res) => {
    if (!pub(req, res, 'qa', 60)) return;
    const w = byId(req.params.id);
    const r = w && ticketReg(req.query.ticket, w.id);
    if (!r) return res.status(403).json({ ok: false, message: 'Please join the webinar again.' });
    const mine = db.messages.filter((m) => m.webinarId === w.id && !m.hidden && (m.registrationId === r.id || m.public));
    res.json({ ok: true, mode: w.qa.mode, messages: mine.map((m) => ({ id: m.id, senderType: m.senderType, text: m.text, at: m.sentAt, replyTo: m.replyTo || null, mine: m.registrationId === r.id,
      by: m.senderType === 'host' ? (m.provider === 'boss' ? 'Freedom LifeX team (via BOSS)' : 'Host (' + m.provider + ')') : (m.registrationId === r.id ? 'You' : 'Participant') })) });
  });
  app.post('/api/public/webinars/:id/questions', (req, res) => {
    if (!pub(req, res, 'qa-post', 10)) return;
    const w = byId(req.params.id);
    const r = w && ticketReg((req.body || {}).ticket, w.id);
    if (!r) return res.status(403).json({ ok: false, message: 'Please join the webinar again.' });
    if (w.qa.mode === 'off' || !w.qa.open) return res.status(409).json({ ok: false, message: 'Questions are closed.' });
    const text = clean((req.body || {}).text, 1000);
    if (text.length < 2) return res.status(400).json({ ok: false, message: 'Please type your question.' });
    const m = { id: rid('WMS'), webinarId: w.id, registrationId: r.id, senderType: 'participant', text, sentAt: now(), provider: 'boss', providerMessageId: '',
      syncStatus: w.qa.mode === 'provider' ? 'Pending' : 'Not applicable (BOSS Q&A)' };
    db.messages.push(m);
    if (w.qa.mode === 'provider') logRow({ provider: 'webinar.gg', direction: 'out', eventType: 'chat.post', webinarId: w.id, registrationId: r.id, externalEventId: m.id,
      status: 'Needs Review', lastError: 'Posting to Webinar.gg chat is not integrated yet; the message is kept in BOSS.' });
    save();
    res.json({ ok: true, id: m.id });
  });

  /* ---- the provider webhook ------------------------------------------------------------ */
  /* Mapping the vendor's payload onto BOSS's events. Until the vendor's format is
     confirmed (spec §12) BOSS accepts its own normalised list:
       { events: [ { id, type: join|leave|message|reply, webinarId | roomId, registrationId?, email?, at,
                     text?, messageId?, replyTo? } ] } */
  function normaliseEvents(body) {
    const list = Array.isArray(body && body.events) ? body.events : (body && body.type ? [body] : []);
    return list.slice(0, 500).map((e) => ({ id: line(e && (e.id || e.eventId), 120), type: line(e && e.type, 20).toLowerCase(), webinarId: line(e && e.webinarId, 40),
      roomId: line(e && e.roomId, 120), registrationId: line(e && e.registrationId, 40), email: normEmail(e && e.email), at: e && e.at, text: clean(e && e.text, 2000),
      messageId: line(e && e.messageId, 120), replyTo: line(e && e.replyTo, 120) }));
  }
  function matchReg(w, e) {
    if (e.registrationId) { const r = db.registrations.find((x) => x.id === e.registrationId && x.webinarId === w.id); return r ? { r, by: 'registrationId' } : { r: null, by: 'registrationId not found' }; }
    if (e.email) {
      const rs = regsOf(w.id).filter((x) => x.emailNorm === e.email);
      if (rs.length === 1) return { r: rs[0], by: 'email' };
      return { r: null, by: rs.length ? 'email matches more than one registration' : 'email not registered' };
    }
    return { r: null, by: 'no registration ID or email' };
  }
  function ingest(w, e, source, batchId, by) {
    const key = e.id ? source + ':' + e.id : source + ':' + sha([w.id, e.registrationId || e.email, e.type, e.at].join('|')).slice(0, 24);
    if (db.events.some((x) => x.key === key) || db.messages.some((x) => x.key === key)) return { duplicate: true };
    const at = parseTime(e.at);
    if (['join', 'leave', 'message', 'reply'].indexOf(e.type) < 0) return { error: 'unknown event type "' + e.type + '"' };
    if (!at) return { error: 'no usable time' };
    if (e.type === 'message' || e.type === 'reply') {
      if (w.integration.capabilities.chat !== 'yes') return { error: 'provider chat is not a confirmed capability; message not kept' };
      const m = { id: rid('WMS'), key, webinarId: w.id, registrationId: '', senderType: e.type === 'reply' ? 'host' : 'participant', text: e.text, sentAt: at.toISOString(),
        provider: 'webinar.gg', providerMessageId: e.messageId || e.id, replyTo: e.replyTo || null, syncStatus: 'Synced' };
      if (e.type === 'message') { const mm = matchReg(w, e); m.registrationId = mm.r ? mm.r.id : ''; }
      db.messages.push(m);
      return { kept: true };
    }
    const m = matchReg(w, e);
    const row = { id: rid('WEV'), key, providerEventId: e.id || '', webinarId: w.id, registrationId: m.r ? m.r.id : '', matchedBy: m.r ? m.by : '', type: e.type,
      at: at.toISOString(), source, batchId: batchId || '', status: m.r ? 'ok' : 'needs_review', problem: m.r ? '' : m.by, receivedAt: now(), by: by || source,
      email: m.r ? '' : e.email, regRef: m.r ? '' : e.registrationId };
    db.events.push(row);
    return { kept: true, review: !m.r, problem: m.by };
  }
  app.post('/api/integrations/webinar-gg/webhook', (req, res) => {
    const secret = webhookSecret();
    if (!secret) return res.status(503).json({ ok: false, message: 'The webhook is not set up in BOSS.' });
    const ts = Number(req.get('X-Webinar-Timestamp'));
    const sig = String(req.get('X-Webinar-Signature') || '').replace(/^sha256=/, '');
    const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body || {});
    const want = crypto.createHmac('sha256', secret).update(ts + '.' + raw).digest('hex');
    const log = (status, err, extra) => logRow(Object.assign({ provider: 'webinar.gg', direction: 'in', eventType: 'webhook', status, lastError: err || '', syncedAt: status === 'Synced' ? now() : null }, extra || {}));
    if (!ts || Math.abs(Date.now() / 1000 - ts) > 300) { log('Failed', 'timestamp missing or more than 5 minutes off (replay protection)'); return res.status(401).json({ ok: false, message: 'Stale or missing timestamp.' }); }
    if (!sig || !eqSafe(sig, want)) { log('Failed', 'signature did not verify'); return res.status(401).json({ ok: false, message: 'Bad signature.' }); }
    const evs = normaliseEvents(req.body || {});
    let kept = 0, dup = 0, review = 0; const errors = [];
    const touched = new Set();
    evs.forEach((e) => {
      const w = (e.webinarId && byId(e.webinarId)) || (e.roomId && db.webinars.find((x) => x.integration.roomId && x.integration.roomId === e.roomId));
      if (!w) { errors.push((e.id || '?') + ': no webinar'); log('Needs Review', 'no webinar for room/webinar ' + (e.roomId || e.webinarId || '—'), { externalEventId: e.id, payloadRef: { type: e.type, at: e.at } }); return; }
      const r = ingest(w, e, 'webhook');
      if (r.duplicate) { dup++; log('Synced', '', { externalEventId: e.id, webinarId: w.id, eventType: 'webhook.' + e.type, note: 'duplicate delivery ignored' }); return; }
      if (r.error) { errors.push((e.id || '?') + ': ' + r.error); log('Failed', r.error, { externalEventId: e.id, webinarId: w.id, eventType: 'webhook.' + e.type }); return; }
      kept++; touched.add(w);
      if (r.review) { review++; log('Needs Review', r.problem, { externalEventId: e.id, webinarId: w.id, eventType: 'webhook.' + e.type }); }
      else log('Synced', '', { externalEventId: e.id, webinarId: w.id, eventType: 'webhook.' + e.type });
    });
    touched.forEach((w) => ppsAttendance(w));
    save();
    res.json({ ok: true, kept, duplicates: dup, needsReview: review, errors });
  });

  /* ---- admin API ------------------------------------------------------------------------ */
  app.get('/api/admin/webinars/me', checkApiKey, (req, res) => guard(req, res, (x) => res.json({ ok: true, canManage: x.manage, canView: x.view,
    hostOf: db.webinars.filter((w) => hostOf(w, x)).map((w) => w.id), webhookSet: !!webhookSecret(), linkBase: publicBase(), settings: x.manage ? Object.assign({}, cfg(), { webhookSecret: undefined }) : null })));
  app.get('/api/admin/webinars', checkApiKey, (req, res) => guard(req, res, (x) => {
    const list = db.webinars.filter((w) => canSeeWebinar(w, x));
    if (!x.view && !list.length) return res.status(403).json({ ok: false, message: 'Webinar Management is not open to you. Ask an administrator for Campaigns access or to be made a host.' });
    const rows = list.map((w) => adminView(w, x)).sort((a, b) => String(b.startsAt || b.createdAt).localeCompare(String(a.startsAt || a.createdAt)));
    const team = storeList('team');
    const tot = rows.reduce((o, w) => { ['registrations', 'verified', 'attendees', 'absent'].forEach((k) => { o[k] += w.counts[k]; }); return o; }, { registrations: 0, verified: 0, attendees: 0, absent: 0 });
    res.json({ ok: true, webinars: rows, totals: tot, canManage: x.manage, hosts: team.filter((t) => t && t.id && !t.deletedAt && !t.partnerPobId && !t.partnerTeamOf).map((t) => ({ id: t.id, name: t.name })) });
  }));
  app.post('/api/admin/webinars', checkApiKey, (req, res) => guard(req, res, (x) => {
    if (!needManage(x, res)) return;
    const w = emptyWebinar(x);
    const { wrong, next } = applyEdit(w, req.body || {});
    if (!next.title) wrong.unshift('A webinar needs a title.');
    if (wrong.length) return res.status(400).json({ ok: false, message: wrong.join(' ') });
    next.id = nextWebinarId();
    next.slug = slugOf(next.title, next.id);
    if (!next.content.publicTitle) next.content.publicTitle = next.title;
    db.webinars.push(next);
    audit(x, 'Webinar created', 'webinar', next.id, next.title);
    res.json({ ok: true, webinar: adminView(next, x) });
  }));
  app.get('/api/admin/webinars/:id', checkApiKey, (req, res) => guard(req, res, (x) => {
    const w = byId(req.params.id);
    if (!w || !canSeeWebinar(w, x)) return res.status(404).json({ ok: false, message: 'No such webinar.' });
    res.json({ ok: true, webinar: adminView(w, x), audit: db.audit.filter((a) => a.entityId === w.id).slice(-100).reverse() });
  }));
  app.patch('/api/admin/webinars/:id', checkApiKey, (req, res) => guard(req, res, (x) => {
    if (!needManage(x, res)) return;
    const w = byId(req.params.id);
    if (!w) return res.status(404).json({ ok: false, message: 'No such webinar.' });
    if (w.status === 'Cancelled') return res.status(409).json({ ok: false, message: 'A cancelled webinar cannot be changed.' });
    const b = req.body || {};
    if (b.version !== undefined && Number(b.version) !== w.version) return res.status(409).json({ ok: false, message: 'Somebody else changed this webinar. Reload it and try again.', webinar: adminView(w, x) });
    const { wrong, next } = applyEdit(w, b);
    if (w.status === 'Published' && publishProblems(next).length) wrong.push('A published webinar must keep ' + publishProblems(next).join(', ') + '.');
    if (wrong.length) return res.status(400).json({ ok: false, message: wrong.join(' ') });
    const before = {}, after = {};
    ['title', 'startsAt', 'endsAt', 'timezone', 'capacity', 'regOpensAt', 'regClosesAt', 'hosts', 'audience'].forEach((k) => { if (JSON.stringify(w[k]) !== JSON.stringify(next[k])) { before[k] = w[k]; after[k] = next[k]; } });
    ['content', 'integration', 'reminders', 'attendanceRules', 'qa'].forEach((k) => { if (JSON.stringify(w[k]) !== JSON.stringify(next[k])) { before[k] = '(changed)'; after[k] = '(changed)'; } });
    if (next.title !== w.title && w.status === 'Draft') next.slug = slugOf(next.title, w.id);
    next.version = w.version + 1; next.updatedAt = now(); next.updatedBy = x.id;
    Object.assign(w, next);
    audit(x, 'Webinar updated', 'webinar', w.id, Object.keys(after).join(', '), before, after);
    // Turned to PPS: the registrations it already has go there too. Moved or renamed: PPS's copy of the session follows.
    let sentToPps = 0;
    if ('audience' in after && audienceOf(w) === 'pps') sentToPps = backfillPps();
    else if (pps && audienceOf(w) === 'pps' && ('title' in after || 'startsAt' in after) && regsOf(w.id).some((r) => r.ppsId)) pps.mirrorSession(w);
    res.json({ ok: true, webinar: adminView(w, x), sentToPps });
  }));
  function setStatus(req, res, fn) {
    guard(req, res, (x) => {
      if (!needManage(x, res)) return;
      const w = byId(req.params.id);
      if (!w) return res.status(404).json({ ok: false, message: 'No such webinar.' });
      const err = fn(w, x, req.body || {});
      if (err) return res.status(409).json({ ok: false, message: err });
      w.version++; w.updatedAt = now(); w.updatedBy = x.id;
      save();
      res.json({ ok: true, webinar: adminView(w, x) });
    });
  }
  app.post('/api/admin/webinars/:id/publish', checkApiKey, (req, res) => setStatus(req, res, (w, x) => {
    if (w.status === 'Cancelled') return 'A cancelled webinar cannot be published.';
    const p = publishProblems(w); if (p.length) return 'Before publishing, add ' + p.join(', ') + '.';
    w.status = 'Published'; w.publishedAt = now(); w.publishedBy = x.id;
    audit(x, 'Published', 'webinar', w.id, 'visible on the website');
  }));
  app.post('/api/admin/webinars/:id/unpublish', checkApiKey, (req, res) => setStatus(req, res, (w, x) => {
    if (w.status !== 'Published') return 'Only a published webinar can be unpublished.';
    w.status = 'Draft'; audit(x, 'Unpublished', 'webinar', w.id, 'removed from the website; registrations kept');
  }));
  app.post('/api/admin/webinars/:id/cancel', checkApiKey, (req, res) => setStatus(req, res, (w, x, b) => {
    if (w.status === 'Cancelled') return 'Already cancelled.';
    w.status = 'Cancelled'; w.cancelledAt = now(); w.cancelReason = line(b.reason, 300);
    audit(x, 'Cancelled', 'webinar', w.id, w.cancelReason || '');
  }));
  app.post('/api/admin/webinars/:id/end', checkApiKey, (req, res) => setStatus(req, res, (w, x) => {
    if (w.status === 'Cancelled') return 'A cancelled webinar cannot be ended.';
    w.status = 'Ended'; w.endedAt = now(); if (w.sessionState !== 'Ended') { w.sessionState = 'Ended'; w.actualEnd = w.actualEnd || now(); }
    audit(x, 'Ended', 'webinar', w.id, '');
    setImmediate(() => ppsAttendance(w));
  }));
  /* The session's state, by a host or an administrator (the authorised manual control). */
  app.post('/api/admin/webinars/:id/session', checkApiKey, (req, res) => guard(req, res, (x) => {
    const w = byId(req.params.id);
    if (!w || !canSeeWebinar(w, x)) return res.status(404).json({ ok: false, message: 'No such webinar.' });
    if (!canRun(w, x)) return res.status(403).json({ ok: false, message: 'Only the webinar\'s hosts or an administrator can change the session.' });
    const st = String((req.body || {}).state || '');
    if (SESSION_STATES.indexOf(st) < 0) return res.status(400).json({ ok: false, message: 'State must be one of ' + SESSION_STATES.join(', ') + '.' });
    if (w.status !== 'Published' && w.status !== 'Ended') return res.status(409).json({ ok: false, message: 'Publish the webinar first.' });
    const before = w.sessionState;
    w.sessionState = st;
    if (st === 'Live' && !w.actualStart) w.actualStart = now();
    if (st === 'Ended') { w.actualEnd = now(); }
    w.updatedAt = now(); w.version++;
    audit(x, 'Session ' + st, 'webinar', w.id, before + ' → ' + st);
    res.json({ ok: true, webinar: adminView(w, x) });
  }));

  /* ---- registrations ---- */
  app.get('/api/admin/webinars/:id/registrations', checkApiKey, (req, res) => guard(req, res, (x) => {
    const w = byId(req.params.id);
    if (!w || !canSeeWebinar(w, x)) return res.status(404).json({ ok: false, message: 'No such webinar.' });
    const ok = regFilter(x);
    const q = String(req.query.q || '').toLowerCase();
    let rows = regsOf(w.id).filter(ok);
    if (req.query.verification) rows = rows.filter((r) => r.verification === req.query.verification);
    if (req.query.status) rows = rows.filter((r) => r.status === req.query.status);
    if (q) rows = rows.filter((r) => [r.id, r.name, r.email, r.mobile, r.leadId, r.clientId, r.city].join(' ').toLowerCase().indexOf(q) >= 0);
    const out = rows.map((r) => regView(r, x));
    if (req.query.attendance) out.splice(0, out.length, ...out.filter((r) => r.attendance && r.attendance.status === req.query.attendance));
    res.json({ ok: true, registrations: out, hidden: regsOf(w.id).length - regsOf(w.id).filter(ok).length });
  }));
  app.get('/api/admin/webinar-registrations/:rid', checkApiKey, (req, res) => guard(req, res, (x) => {
    const r = db.registrations.find((y) => y.id === req.params.rid);
    const w = r && byId(r.webinarId);
    if (!r || !w || !canSeeWebinar(w, x) || !regFilter(x)(r)) return res.status(404).json({ ok: false, message: 'No such registration.' });
    // The person's other registrations, by the same lead / client or address.
    const others = db.registrations.filter((y) => y.id !== r.id && ((r.ppsId && y.ppsId === r.ppsId) || (r.leadId && y.leadId === r.leadId) || (r.clientId && y.clientId === r.clientId) || y.emailNorm === r.emailNorm))
      .filter(regFilter(x)).map((y) => regView(y, x));
    const a = attendanceOf(w, r);
    const tasks = storeList('tasks').filter((t) => t && !t.deletedAt && t.webinarRegistrationId === r.id)
      .map((t) => ({ id: t.id, status: t.overallStatus, assignTo: t.assignTo, dueDate: t.dueDate, description: t.description }));
    const lead = r.leadId ? storeList('leads').find((l) => l.id === r.leadId) : null;
    const client = r.clientId ? storeList('clients').find((c) => c.id === r.clientId) : null;
    const prospect = r.ppsId && pps ? pps.find(r.ppsId) : null;
    res.json({ ok: true, registration: regView(r, x), webinar: { id: w.id, title: w.title, startsAt: w.startsAt, timezone: w.timezone },
      record: prospect ? { type: 'PPS prospect', id: prospect.id, name: [prospect.firstName, prospect.lastName].filter(Boolean).join(' '), owner: prospect.assignedTo || '', branch: prospect.branch || '', stage: prospect.ppsStage || 'registered' }
        : client ? { type: 'Client', id: client.id, name: client.cmsName || client.name || '', owner: client.rmName || '', branch: client.branch || '' }
        : lead ? { type: 'Lead', id: lead.id, name: lead.name || [lead.firstName, lead.lastName].filter(Boolean).join(' '), owner: lead.assignedTo || '', branch: lead.branch || '', source: lead.source || '' } : null,
      history: (r.history || []).slice().reverse(), attendance: a, events: eventsOf(w.id, r.id), access: db.access.filter((y) => y.registrationId === r.id).slice(-50).reverse(),
      followUps: tasks, otherRegistrations: others, submitted: r.submitted || null, utm: r.utm || null });
  }));
  app.post('/api/admin/webinar-registrations/:rid/:action', checkApiKey, (req, res) => guard(req, res, async (x) => {
    const r = db.registrations.find((y) => y.id === req.params.rid);
    const w = r && byId(r.webinarId);
    if (!r || !w || !canSeeWebinar(w, x)) return res.status(404).json({ ok: false, message: 'No such registration.' });
    if (!canRun(w, x)) return res.status(403).json({ ok: false, message: 'Only the webinar\'s hosts or an administrator can change registrations.' });
    const act = req.params.action;
    if (act === 'cancel') { r.status = 'Cancelled'; r.cancelledAt = now(); }
    else if (act === 'reinstate') {
      if (w.capacity && activeRegs(w.id).length >= w.capacity) return res.status(409).json({ ok: false, message: 'The webinar is full.' });
      r.status = 'Registered';
    } else if (act === 'resend') {
      if (r.status === 'Cancelled') return res.status(409).json({ ok: false, message: 'The registration is cancelled.' });
      const ok = r.verification === 'Verified' ? await sendConfirmation(w, r, bossBase(req)) : await sendOtp(w, r, bossBase(req));
      r.history = (r.history || []).concat([{ at: now(), event: (r.verification === 'Verified' ? 'Join link' : 'Code') + ' re-sent by ' + x.name, detail: ok ? '' : 'mail failed' }]);
      audit(x, 'Re-sent ' + (r.verification === 'Verified' ? 'join link' : 'code'), 'registration', r.id, ok ? 'sent' : 'failed');
      return res.json({ ok: true, mailSent: ok, registration: regView(r, x) });
    } else return res.status(400).json({ ok: false, message: 'Unknown action.' });
    r.history = (r.history || []).concat([{ at: now(), event: act === 'cancel' ? 'Cancelled by ' + x.name : 'Reinstated by ' + x.name }]);
    audit(x, act === 'cancel' ? 'Registration cancelled' : 'Registration reinstated', 'registration', r.id, '');
    res.json({ ok: true, registration: regView(r, x) });
  }));

  /* ---- attendance ---- */
  app.get('/api/admin/webinars/:id/attendance', checkApiKey, (req, res) => guard(req, res, (x) => {
    const w = byId(req.params.id);
    if (!w || !canSeeWebinar(w, x)) return res.status(404).json({ ok: false, message: 'No such webinar.' });
    const ok = regFilter(x);
    const rows = regsOf(w.id).filter(ok).map((r) => { const a = attendanceOf(w, r); return Object.assign({ registrationId: r.id, name: r.name, email: r.email, verification: r.verification, status: r.status }, a); });
    const review = db.events.filter((e) => e.webinarId === w.id && e.status === 'needs_review')
      .map((e) => ({ id: e.id, type: e.type, at: e.at, source: e.source, problem: e.problem, email: e.email || '', registrationRef: e.regRef || '' }));
    const attended = rows.filter((r) => r.totalSeconds > 0);
    res.json({ ok: true, rules: w.attendanceRules, rows, needsReview: x.manage ? review : [],
      summary: { participants: rows.length, joined: attended.length, totalSeconds: attended.reduce((s, r) => s + r.totalSeconds, 0),
        averageMinutes: attended.length ? Math.round(attended.reduce((s, r) => s + r.totalSeconds, 0) / attended.length / 60 * 10) / 10 : 0,
        events: eventsOf(w.id).length, thresholdSet: Number.isFinite(w.attendanceRules.attendedMinPercent) } });
  }));
  /* A report import (no webhook, or a back-fill): rows read from the provider's
     attendance report in the browser, each a join and a leave. */
  app.post('/api/admin/webinars/:id/attendance/import', checkApiKey, (req, res) => guard(req, res, (x) => {
    if (!needManage(x, res)) return;
    const w = byId(req.params.id);
    if (!w) return res.status(404).json({ ok: false, message: 'No such webinar.' });
    const b = req.body || {};
    const rows = Array.isArray(b.rows) ? b.rows.slice(0, 20000) : [];
    if (!rows.length) return res.status(400).json({ ok: false, message: 'The file has no rows.' });
    const batch = { id: rid('WIM'), at: now(), by: x.id, byName: x.name, file: line(b.fileName, 200), rows: rows.length, kept: 0, duplicates: 0, needsReview: 0, rejected: [] };
    const lo = new Date(w.startsAt).getTime() - 86400000, hi = new Date(w.endsAt).getTime() + 86400000;
    rows.forEach((row, i) => {
      const n = i + 2;
      const j = parseTime(row.joinAt), l = parseTime(row.leaveAt);
      if (!j) { batch.rejected.push({ row: n, reason: 'no join time' }); return; }
      if (row.leaveAt && !l) { batch.rejected.push({ row: n, reason: 'leave time is not a time' }); return; }
      if (l && l < j) { batch.rejected.push({ row: n, reason: 'leaves before joining' }); return; }
      if (j.getTime() < lo || j.getTime() > hi) { batch.rejected.push({ row: n, reason: 'not on the day of this webinar' }); return; }
      const base = { registrationId: line(row.registrationId, 40), email: normEmail(row.email) };
      const k = sha([w.id, base.registrationId || base.email, j.toISOString(), l ? l.toISOString() : ''].join('|')).slice(0, 20);
      const r1 = ingest(w, Object.assign({ id: 'imp-' + k + '-j', type: 'join', at: j.toISOString() }, base), 'import', batch.id, x.id);
      const r2 = l ? ingest(w, Object.assign({ id: 'imp-' + k + '-l', type: 'leave', at: l.toISOString() }, base), 'import', batch.id, x.id) : null;
      if (r1.duplicate) { batch.duplicates++; return; }
      if (r1.error) { batch.rejected.push({ row: n, reason: r1.error }); return; }
      batch.kept++; if (r1.review || (r2 && r2.review)) { batch.needsReview++; }
    });
    logRow({ provider: 'import', direction: 'in', eventType: 'attendance.import', webinarId: w.id, externalEventId: batch.id,
      status: batch.needsReview ? 'Needs Review' : batch.rejected.length ? 'Failed' : 'Synced', syncedAt: now(),
      lastError: batch.rejected.length ? batch.rejected.length + ' row(s) rejected' : batch.needsReview ? batch.needsReview + ' row(s) not matched to a registration' : '', batch });
    audit(x, 'Attendance imported', 'webinar', w.id, (batch.file || 'report') + ': ' + batch.kept + ' kept, ' + batch.duplicates + ' duplicates, ' + batch.needsReview + ' to review, ' + batch.rejected.length + ' rejected');
    ppsAttendance(w);
    res.json({ ok: true, batch });
  }));
  /* One event entered by a host from the provider's screen (no API, no report). */
  app.post('/api/admin/webinars/:id/attendance/event', checkApiKey, (req, res) => guard(req, res, (x) => {
    const w = byId(req.params.id);
    if (!w || !canSeeWebinar(w, x)) return res.status(404).json({ ok: false, message: 'No such webinar.' });
    if (!canRun(w, x)) return res.status(403).json({ ok: false, message: 'Only the webinar\'s hosts or an administrator can record attendance.' });
    const b = req.body || {};
    // A host types the time on the webinar's own clock.
    if (b.local && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(String(b.at || ''))) b.at = localToUtc(b.at, w.timezone);
    const r = ingest(w, { id: 'man-' + crypto.randomBytes(6).toString('hex'), type: line(b.type, 10), registrationId: line(b.registrationId, 40), email: normEmail(b.email), at: b.at }, 'manual', '', x.id);
    if (r.error) return res.status(400).json({ ok: false, message: r.error });
    audit(x, 'Attendance entered by hand', 'registration', b.registrationId || b.email, b.type + ' ' + b.at);
    save();
    res.json({ ok: true, needsReview: !!r.review, problem: r.problem || '' });
  }));
  /* Settle an event that could not be matched: to a registration, or set aside. */
  app.post('/api/admin/webinar-events/:eid/resolve', checkApiKey, (req, res) => guard(req, res, (x) => {
    if (!needManage(x, res)) return;
    const e = db.events.find((y) => y.id === req.params.eid);
    if (!e) return res.status(404).json({ ok: false, message: 'No such event.' });
    const b = req.body || {};
    if (b.discard) { e.status = 'discarded'; audit(x, 'Event set aside', 'event', e.id, line(b.reason, 200)); return res.json({ ok: true }); }
    const r = db.registrations.find((y) => y.id === b.registrationId && y.webinarId === e.webinarId);
    if (!r) return res.status(400).json({ ok: false, message: 'Choose a registration of this webinar.' });
    e.registrationId = r.id; e.matchedBy = 'by hand (' + x.name + ')'; e.status = 'ok'; e.problem = '';
    audit(x, 'Event matched by hand', 'event', e.id, r.id);
    const ew = byId(e.webinarId); if (ew) ppsAttendance(ew);
    res.json({ ok: true });
  }));

  /* ---- Q&A, in BOSS ---- */
  app.get('/api/admin/webinars/:id/messages', checkApiKey, (req, res) => guard(req, res, (x) => {
    const w = byId(req.params.id);
    if (!w || !canSeeWebinar(w, x)) return res.status(404).json({ ok: false, message: 'No such webinar.' });
    const names = Object.fromEntries(regsOf(w.id).map((r) => [r.id, r.name]));
    res.json({ ok: true, mode: w.qa.mode, chatCapability: w.integration.capabilities.chat,
      messages: db.messages.filter((m) => m.webinarId === w.id).map((m) => Object.assign({}, m, { name: names[m.registrationId] || '' })) });
  }));
  app.post('/api/admin/webinars/:id/messages', checkApiKey, (req, res) => guard(req, res, (x) => {
    const w = byId(req.params.id);
    if (!w || !canSeeWebinar(w, x)) return res.status(404).json({ ok: false, message: 'No such webinar.' });
    if (!canRun(w, x)) return res.status(403).json({ ok: false, message: 'Only the webinar\'s hosts or an administrator can answer.' });
    const b = req.body || {};
    if (b.hide) {
      const m = db.messages.find((y) => y.id === b.hide && y.webinarId === w.id);
      if (!m) return res.status(404).json({ ok: false, message: 'No such message.' });
      m.hidden = true; audit(x, 'Q&A message hidden', 'webinar', w.id, m.id); return res.json({ ok: true });
    }
    const text = clean(b.text, 2000);
    if (text.length < 1) return res.status(400).json({ ok: false, message: 'Type a reply.' });
    const q = b.replyTo ? db.messages.find((y) => y.id === b.replyTo && y.webinarId === w.id) : null;
    if (b.replyTo && !q) return res.status(404).json({ ok: false, message: 'No such question.' });
    // A reply typed here is BOSS's, and says so on the website.
    const m = { id: rid('WMS'), webinarId: w.id, registrationId: q ? q.registrationId : '', senderType: 'host', text, sentAt: now(), provider: 'boss',
      replyTo: q ? q.id : null, public: !!b.public, by: x.id, byName: x.name, syncStatus: 'Not applicable (BOSS Q&A)' };
    db.messages.push(m);
    if (q) q.answeredAt = now();
    audit(x, 'Q&A reply', 'webinar', w.id, m.id);
    res.json({ ok: true, message: m });
  }));

  /* ---- MIS ---- */
  function mis(w, x) {
    const ok = regFilter(x);
    const all = regsOf(w.id).filter(ok);
    const regs = all.filter((r) => r.status !== 'Cancelled');
    const rows = regs.map((r) => ({ r, a: attendanceOf(w, r) }));
    const verified = rows.filter((y) => y.r.verification === 'Verified');
    const joined = rows.filter((y) => y.a.totalSeconds > 0);
    const isEnded = ended(w);
    const group = (fn) => { const o = {}; rows.forEach((y) => { const k = fn(y) || '—'; const g = o[k] = o[k] || { registrations: 0, verified: 0, attended: 0, seconds: 0 };
      g.registrations++; if (y.r.verification === 'Verified') g.verified++; if (y.a.totalSeconds > 0) { g.attended++; g.seconds += y.a.totalSeconds; } }); return o; };
    const statusCount = {}; rows.forEach((y) => { statusCount[y.a.status] = (statusCount[y.a.status] || 0) + 1; });
    const evSeconds = joined.reduce((s, y) => s + y.a.totalSeconds, 0);
    return { webinarId: w.id, title: w.title, startsAt: w.startsAt, timezone: w.timezone, ended: isEnded,
      registrations: regs.length, cancelled: all.length - regs.length, verified: verified.length, unverified: regs.length - verified.length,
      attended: joined.length, absent: isEnded ? verified.filter((y) => !y.a.totalSeconds).length : 0,
      verificationRate: regs.length ? Math.round(verified.length / regs.length * 1000) / 10 : 0,
      attendanceRate: verified.length ? Math.round(joined.length / verified.length * 1000) / 10 : 0,
      totalSeconds: evSeconds, averageMinutes: joined.length ? Math.round(evSeconds / joined.length / 60 * 10) / 10 : 0,
      averagePercent: joined.length ? Math.round(joined.reduce((s, y) => s + y.a.percentage, 0) / joined.length * 10) / 10 : 0,
      status: statusCount, bySource: group((y) => y.r.source), byBranch: group((y) => y.r.branch),
      byLink: group((y) => y.r.linkType === 'pps' ? (y.r.prospectCreated ? 'New PPS prospect' : 'Existing PPS prospect')
        : y.r.linkType === 'client' ? 'Existing client' : y.r.prospectCreated ? 'New lead' : 'Existing lead'),
      reconciliation: { attendanceEvents: eventsOf(w.id).filter((e) => e.status === 'ok').length, unmatchedEvents: eventsOf(w.id).filter((e) => e.status === 'needs_review').length,
        secondsFromEvents: evSeconds, secondsInRecords: rows.reduce((s, y) => s + y.a.totalSeconds, 0) },
      rows: rows.map((y) => ({ registrationId: y.r.id, name: y.r.name, email: y.r.email, mobile: y.r.mobile, source: y.r.source, branch: y.r.branch, link: y.r.linkType,
        leadId: y.r.leadId, clientId: y.r.clientId, ppsId: y.r.ppsId || '', verification: y.r.verification, registeredAt: y.r.registeredAt, status: y.a.status, minutes: Math.round(y.a.totalSeconds / 6) / 10,
        percentage: y.a.percentage, rejoins: y.a.rejoinCount, firstJoinAt: y.a.firstJoinAt, lastLeaveAt: y.a.lastLeaveAt, syncStatus: y.a.syncStatus })) };
  }
  app.get('/api/admin/webinars/:id/mis', checkApiKey, (req, res) => guard(req, res, (x) => {
    const w = byId(req.params.id);
    if (!w || !canSeeWebinar(w, x)) return res.status(404).json({ ok: false, message: 'No such webinar.' });
    res.json(Object.assign({ ok: true }, mis(w, x)));
  }));
  app.get('/api/admin/webinars-mis', checkApiKey, (req, res) => guard(req, res, (x) => {
    const list = db.webinars.filter((w) => canSeeWebinar(w, x) && w.status !== 'Draft');
    const per = list.map((w) => { const m = mis(w, x); delete m.rows; return m; });
    const sum = (k) => per.reduce((s, m) => s + (m[k] || 0), 0);
    res.json({ ok: true, webinars: per, totals: { webinars: per.length, registrations: sum('registrations'), verified: sum('verified'), attended: sum('attended'), absent: sum('absent'), totalSeconds: sum('totalSeconds') } });
  }));

  /* ---- follow-up work ---- */
  app.post('/api/admin/webinars/:id/followups', checkApiKey, (req, res) => guard(req, res, (x) => {
    const w = byId(req.params.id);
    if (!w || !canSeeWebinar(w, x)) return res.status(404).json({ ok: false, message: 'No such webinar.' });
    if (!canRun(w, x)) return res.status(403).json({ ok: false, message: 'Only the webinar\'s hosts or an administrator can raise follow-ups.' });
    if (!ended(w)) return res.status(409).json({ ok: false, message: 'Follow-ups are raised once the webinar has ended.' });
    const which = ['attended', 'absent', 'all'].indexOf((req.body || {}).who) >= 0 ? req.body.who : 'all';
    const tasks = storeList('tasks');
    const made = [], skipped = [];
    activeRegs(w.id).filter((r) => r.verification === 'Verified').forEach((r) => {
      const a = attendanceOf(w, r);
      const came = a.totalSeconds > 0;
      if ((which === 'attended' && !came) || (which === 'absent' && came)) return;
      if (r.followUpTaskId && tasks.some((t) => t.id === r.followUpTaskId && !t.deletedAt)) { skipped.push(r.id); return; }
      // The record's owner; a lead nobody owns yet goes to the webinar's first host.
      const assignee = r.owner || (w.hosts || [])[0] || '';
      if (!assignee) { skipped.push(r.id); return; }
      const t = { id: 'DST-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4), taskType: 'Webinar Follow-up',
        leadId: r.linkType === 'lead' ? r.leadId : undefined, clientId: r.linkType === 'client' ? r.clientId : undefined, assignTo: assignee,
        sourceType: r.ppsId ? 'pps' : undefined, sourceId: r.ppsId || undefined, sourceModule: r.ppsId ? 'PPS' : undefined,
        assignedDate: now().slice(0, 10), dueDate: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10), urgencyLevel: came ? 'High' : 'Medium', overallStatus: 'Not Started',
        description: (came ? 'Attended' : 'Registered but did not attend') + ' the webinar "' + w.title + '" (' + w.id + ')'
          + (came ? ': ' + Math.round(a.totalSeconds / 60) + ' minutes, ' + a.percentage + '% of the session.' : '. Share the recording and ask what they would like to know.')
          + ' Registration ' + r.id + '.', webinarId: w.id, webinarRegistrationId: r.id, createdAt: now(), createdBy: x.id };
      tasks.push(t); r.followUpTaskId = t.id; made.push(t.id);
      r.history = (r.history || []).concat([{ at: now(), event: 'Follow-up task ' + t.id, detail: 'for ' + assignee }]);
    });
    if (made.length) { putList('tasks', tasks); writeToDisk(); }
    audit(x, 'Follow-ups raised', 'webinar', w.id, made.length + ' task(s), ' + skipped.length + ' skipped');
    res.json({ ok: true, created: made.length, skipped: skipped.length, taskIds: made });
  }));

  /* ---- integration logs and retries ---- */
  app.get('/api/admin/webinar-logs', checkApiKey, (req, res) => guard(req, res, (x) => {
    if (!needManage(x, res)) return;
    let rows = db.logs.slice();
    if (req.query.webinarId) rows = rows.filter((l) => l.webinarId === req.query.webinarId);
    if (req.query.status) rows = rows.filter((l) => l.status === req.query.status);
    const last = {};
    db.logs.forEach((l) => { if (l.status === 'Synced') last[l.provider] = l.syncedAt || l.at; });
    res.json({ ok: true, logs: rows.slice(-500).reverse(), lastSuccess: last,
      counts: SYNC.reduce((o, s) => { o[s] = db.logs.filter((l) => l.status === s && (!req.query.webinarId || l.webinarId === req.query.webinarId)).length; return o; }, {}) });
  }));
  async function retry(l, x) {
    const w = byId(l.webinarId), r = db.registrations.find((y) => y.id === l.registrationId);
    l.retryCount++; l.lastAttemptAt = now();
    if (l.provider === 'email') {
      if (!w || !r || r.status === 'Cancelled') { l.status = 'Needs Review'; l.lastError = 'the registration is gone or cancelled'; return false; }
      if (l.eventType === 'otp') { if (r.verification === 'Verified') { l.status = 'Synced'; l.lastError = 'no longer needed: already verified'; return true; } return sendOtp(w, r, r.joinLinkBase, l); }
      if (l.eventType === 'confirmation') return sendConfirmation(w, r, r.joinLinkBase, l);
      if (l.eventType && l.eventType.indexOf('reminder') === 0) return sendReminder(w, r, (w.reminders || []).find((m) => 'reminder.' + m.id === l.eventType), l);
    }
    if (l.provider === 'webinar.gg' && l.direction === 'in') {
      // Unmatched events are tried again against today's registrations.
      let fixed = 0, left = 0;
      db.events.filter((e) => e.status === 'needs_review' && (!l.webinarId || e.webinarId === l.webinarId)).forEach((e) => {
        const ww = byId(e.webinarId); if (!ww) return;
        const m = matchReg(ww, { registrationId: e.regRef, email: e.email });
        if (m.r) { e.registrationId = m.r.id; e.matchedBy = m.by + ' (on retry)'; e.status = 'ok'; e.problem = ''; fixed++; } else left++;
      });
      l.status = left ? 'Needs Review' : 'Synced'; l.lastError = left ? left + ' event(s) still unmatched' : ''; if (!left) l.syncedAt = now();
      return !left;
    }
    l.status = 'Needs Review'; l.lastError = 'nothing BOSS can retry for this entry';
    return false;
  }
  app.post('/api/admin/webinar-logs/:lid/retry', checkApiKey, (req, res) => guard(req, res, async (x) => {
    if (!needManage(x, res)) return;
    const l = db.logs.find((y) => y.id === req.params.lid);
    if (!l) return res.status(404).json({ ok: false, message: 'No such log entry.' });
    if (l.status === 'Synced') return res.json({ ok: true, log: l, message: 'Already synced.' });
    const ok = await retry(l, x);
    audit(x, 'Manual retry', 'log', l.id, ok ? 'synced' : l.lastError);
    save();
    res.json({ ok: true, synced: !!ok, log: l });
  }));
  /* Failed mail is tried again by itself, with a doubling wait, up to RETRY_LIMIT; then it waits for a person. */
  async function autoRetry() {
    const due = db.logs.filter((l) => l.status === 'Failed' && l.provider === 'email' && l.eventType !== 'otp' && l.retryCount < RETRY_LIMIT && (!l.nextRetryAt || new Date(l.nextRetryAt).getTime() <= Date.now()));
    for (const l of due.slice(0, 20)) await retry(l, null);
    if (due.length) save();
  }

  /* ---- reminders ---- */
  async function sendReminder(w, r, m, log) {
    if (!m) { if (log) { log.status = 'Needs Review'; log.lastError = 'the reminder was removed from the webinar'; } return false; }
    const key = b64u(crypto.randomBytes(24));
    r.joinKeyHash = sha(db.secret + '|join|' + r.id + '|' + key);      // every mail carries a fresh link; the latest one works
    r.reminders = Object.assign({}, r.reminders, { [m.id]: now() });
    save();
    const text = fill(m.body, w, r, { joinLink: joinLinkFor(r, key, r.joinLinkBase) });
    const ok = await deliver('reminder.' + m.id, w, r, fill(m.subject, w, r), text, log);
    if (ok) toPps(r, { type: 'reminder', title: w.title });
    return ok;
  }
  async function runReminders(at) {
    const t = at || Date.now();
    let sent = 0;
    for (const w of db.webinars.filter((x) => x.status === 'Published' && !ended(x))) {
      const start = new Date(w.startsAt).getTime();
      for (const m of (w.reminders || []).filter((y) => y.enabled)) {
        if (t < start - m.offsetMinutes * 60000 || t >= start) continue;
        for (const r of activeRegs(w.id).filter((y) => y.verification === 'Verified' && !(y.reminders && y.reminders[m.id]))) {
          if (await sendReminder(w, r, m)) sent++;
        }
      }
    }
    return sent;
  }
  app.post('/api/admin/webinars-reminders/run', checkApiKey, (req, res) => guard(req, res, async (x) => {
    if (!needManage(x, res)) return;
    const n = await runReminders();
    audit(x, 'Reminders run', 'system', '', n + ' sent');
    res.json({ ok: true, sent: n });
  }));
  if (!/^(off|manual)$/i.test(process.env.CRM_WEBINAR_REMINDERS || process.env.CRM_REMINDERS || '')) {
    const tick = setInterval(() => { runReminders().catch((e) => console.error('[webinars] reminders:', e.message)); autoRetry().catch(() => {}); }, 60000);
    if (tick.unref) tick.unref();
  }

  /* ---- settings ---- */
  app.put('/api/admin/webinar-settings', checkApiKey, (req, res) => guard(req, res, (x) => {
    if (!needManage(x, res)) return;
    const b = req.body || {}, s = db.settings = db.settings || {};
    const wrong = [];
    ['siteUrl', 'bossUrl'].forEach((k) => { if (b[k] !== undefined) { const v = line(b[k], 300).replace(/\/+$/, ''); if (v && !/^https?:\/\/[^\s]+$/i.test(v)) wrong.push(k + ' must be a web address.');
      else if (v && internal(v)) wrong.push((k === 'bossUrl' ? 'The BOSS address' : 'The website address') + ' must be one people can open from outside (not ' + v + ').'); else s[k] = v; } });
    if (b.defaultTimezone !== undefined) { if (!validZone(b.defaultTimezone)) wrong.push('Not a time zone.'); else s.defaultTimezone = b.defaultTimezone; }
    if (b.fromName !== undefined) s.fromName = line(b.fromName, 80);
    if (wrong.length) return res.status(400).json({ ok: false, message: wrong.join(' ') });
    let secret;
    if (b.newWebhookSecret) { secret = b64u(crypto.randomBytes(32)); s.webhookSecret = secret; }
    audit(x, 'Settings changed', 'system', '', Object.keys(b).join(', '));
    save();
    // A new webhook secret is shown once, here, to paste into the provider; it is never read back.
    res.json({ ok: true, settings: Object.assign({}, cfg(), { webhookSecret: undefined }), linkBase: publicBase(), webhookSecret: secret, webhookFromEnv: !!process.env.CRM_WEBINARGG_WEBHOOK_SECRET });
  }));
  app.get('/api/admin/webinar-audit', checkApiKey, (req, res) => guard(req, res, (x) => {
    if (!needManage(x, res)) return;
    res.json({ ok: true, audit: db.audit.slice(-500).reverse() });
  }));

  return { computeAttendance, attendanceStatus, runReminders, localToUtc, _db: () => db };
}

module.exports = { install, computeAttendance, attendanceStatus, localToUtc, utcToLocal };
