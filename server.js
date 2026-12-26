/* BOSS — Production Server
 * Real Node.js backend, replacing the browser-only window.storage
 * mechanism the prototype used, which never left the browser.
 *
 * Storage: a single JSON file on disk (data.json), read into memory on
 * boot and written back on every change. No native dependencies — the
 * first version of this used better-sqlite3, but that requires compiling
 * C++ against Node's headers at install time, which fails outright on
 * networks that block nodejs.org (confirmed by actually trying it before
 * shipping this). A plain JSON file has no such risk, and at the scale
 * this CRM's actual storage needs (a few dozen named keys, not millions
 * of rows), it's a perfectly real, durable choice — verified below by
 * actually writing, restarting the process, and reading it back.
 *
 * WHAT THIS FIXES: data now lives in a real file on disk, durable across
 * restarts, shared correctly across every real device that hits this
 * server — not per-browser, not ephemeral, not dependent on any one
 * browser session staying open.
 *
 * WHAT THIS DOES NOT FIX (see README.md "Honest Limitations" section):
 * there is still no real user authentication, and the role/permission
 * rules are still only enforced in the browser's JavaScript. The
 * CRM_API_KEY check below is a minimal shared-secret gate to keep the API
 * off the open internet — it is NOT equivalent to per-user login security.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const net = require('net');
const tls = require('tls');
const https = require('https');
// A model the firm runs is often on its own network over plain http; the
// outward-facing probes still refuse it, and only the self-hosted adapter uses this.
const http = require('http');

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.CRM_API_KEY || null; // set this in production — see README.md
const DB_FILE = process.env.CRM_DB_FILE || path.join(__dirname, 'data.json');
// Connection credentials live in their OWN file, never in data.json.
// data.json is handed to any signed-in browser through /api/storage, so an SMTP
// password kept there would be readable by every user of the CRM. This file is
// only ever read by this process: secrets go in, and the API never sends one back
// out. It sits beside data.json, which in production is outside the repo.
const CONN_FILE = process.env.CRM_CONNECTIONS_FILE || path.join(path.dirname(DB_FILE), 'connections.json');

// Sign-in. One account per person: email and password, kept in SQLite beside
// the data file. This replaces the single shared access code the CRM used to
// have, so the door now records who opened it rather than only that someone did.
//
// SQLite comes from node:sqlite, built into Node 22 — not better-sqlite3, which
// compiles at install time and would break npm ci on this VPS.
const USERS_DB_FILE = process.env.CRM_USERS_DB || path.join(path.dirname(DB_FILE), 'users.db');
const usersDb = new DatabaseSync(USERS_DB_FILE);
usersDb.exec('PRAGMA journal_mode = WAL');
usersDb.exec('PRAGMA busy_timeout = 5000');
usersDb.exec(`CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
)`);
// Added after the table existed, so guard it: 'user' or 'admin'. The only
// difference is that an admin can add accounts; both see the same CRM.
if (!usersDb.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'role'").get()) {
  usersDb.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
}
// An account belongs to a team member. The CRM creates it when the member is
// created and keeps it in step, so there is one person, one record and one
// sign-in rather than the same human typed in twice.
//
//   member_id       the CRM team member this account is                                     
//   crm_role        their role in the CRM, kept for display — the gate only knows admin/user
//   active          a deactivated member cannot sign in, and any open session ends at once
//   issued_password the password BOSS issued, sealed, until it is used (see the note below)
//   password_set_at when the password now on the account was set
//   password_set_by 'system' (made with the account), 'admin-reset' or 'user' (they chose it)
//   must_change     1 while a temporary password is on the account: they choose their own next
//   last_login_at   when they first proved they had it
const USER_COLUMNS = {
  member_id: "ALTER TABLE users ADD COLUMN member_id TEXT",
  crm_role: "ALTER TABLE users ADD COLUMN crm_role TEXT",
  active: "ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1",
  issued_password: "ALTER TABLE users ADD COLUMN issued_password TEXT",
  last_login_at: "ALTER TABLE users ADD COLUMN last_login_at TEXT",
  // Two-step sign-in: after the password, a code emailed to this address.
  two_factor: "ALTER TABLE users ADD COLUMN two_factor INTEGER NOT NULL DEFAULT 0",
  // Password management. When the person last set a password of their own;
  // whether the one they have was issued (by account creation, a reset or a
  // temporary password) and must be replaced at their next sign-in; and a
  // pending reset link — only its hash, and when it stops working.
  password_set_at: "ALTER TABLE users ADD COLUMN password_set_at TEXT",
  password_set_by: "ALTER TABLE users ADD COLUMN password_set_by TEXT",
  must_change: "ALTER TABLE users ADD COLUMN must_change INTEGER NOT NULL DEFAULT 0",
  reset_hash: "ALTER TABLE users ADD COLUMN reset_hash TEXT",
  reset_expires: "ALTER TABLE users ADD COLUMN reset_expires INTEGER",
  reset_requested_at: "ALTER TABLE users ADD COLUMN reset_requested_at TEXT",
};
for (const [column, ddl] of Object.entries(USER_COLUMNS)) {
  if (!usersDb.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = ?").get(column)) usersDb.exec(ddl);
}
/* AN ISSUED PASSWORD AN ADMIN CAN READ, UNTIL IT IS USED (05-12-2026).
   The firm asked for it back: a password the CRM generated (a new account,
   a temporary password) can be revealed by an admin from the member's
   profile, so it can be handed over when the email did not arrive. It is
   kept encrypted (AES-256-GCM, the key made from CRM_SESSION_SECRET), not in
   plain text; it is wiped the moment the person signs in or chooses their
   own; and every reveal goes into the audit trail. A password somebody
   chose is never kept readable — only its hash. An old plain-text value is
   dropped, as before. */
usersDb.exec("UPDATE users SET must_change = 1, issued_password = NULL WHERE issued_password IS NOT NULL AND issued_password NOT LIKE 'v1:%'");
/* Without a session secret the key lasts only until the server restarts,
   like the sign-in cookies; a reveal after that says to issue a new one. */
const ISSUED_KEY = process.env.CRM_SESSION_SECRET
  ? crypto.createHash('sha256').update('issued-password|' + process.env.CRM_SESSION_SECRET).digest()
  : crypto.randomBytes(32);
function sealIssued(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', ISSUED_KEY, iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function openIssued(sealed) {
  try {
    const b = Buffer.from(String(sealed || '').replace(/^v1:/, ''), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', ISSUED_KEY, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch (e) { return null; }
}
const findUserByEmail = usersDb.prepare('SELECT * FROM users WHERE email = ?');
const findUserById = usersDb.prepare('SELECT * FROM users WHERE id = ?');
const findUserByMember = usersDb.prepare('SELECT * FROM users WHERE member_id = ?');
const listUsers = usersDb.prepare('SELECT * FROM users ORDER BY id');
/* An account with no team member behind it was only ever made by the
   form on /users, which is gone — Team Members makes the person and the
   account together, through insertMemberUser below. The command line
   (scripts/user.js) has its own statement for the first account on a
   fresh system, which is the one case Team Members cannot cover. */
const insertMemberUser = usersDb.prepare(
  "INSERT INTO users (email, password_hash, role, member_id, crm_role, active, issued_password, must_change, password_set_by, password_set_at) "
  + "VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'system', datetime('now'))");
const updateUserAccount = usersDb.prepare(
  'UPDATE users SET email = ?, role = ?, member_id = ?, crm_role = ?, active = ? WHERE id = ?');
/* An issued password (a new account, a temporary one) is hashed like any
   other, and kept sealed (above) for an admin to reveal until it is used;
   the person must replace it when they sign in. */
const setIssuedPassword = usersDb.prepare("UPDATE users SET password_hash = ?, issued_password = ?, must_change = 1, password_set_by = 'admin-reset', password_set_at = datetime('now'), reset_hash = NULL, reset_expires = NULL WHERE id = ?");
const setOwnPassword = usersDb.prepare("UPDATE users SET password_hash = ?, issued_password = NULL, must_change = 0, password_set_by = 'user', password_set_at = datetime('now'), reset_hash = NULL, reset_expires = NULL WHERE id = ?");
const setResetToken = usersDb.prepare("UPDATE users SET reset_hash = ?, reset_expires = ?, reset_requested_at = datetime('now') WHERE id = ?");
const findUserByReset = usersDb.prepare('SELECT * FROM users WHERE reset_hash = ?');
const RESET_TTL_MS = 24 * 60 * 60 * 1000;
/* What a password has to be: long enough, and not one kind of character. The
   browser says the same thing as it is typed; this is the rule that counts. */
function passwordProblem(p) {
  p = String(p || '');
  if (p.length < 8) return 'A password needs at least 8 characters.';
  if (p.length > 128) return 'A password can be at most 128 characters.';
  if (!/[a-z]/.test(p) || !/[A-Z]/.test(p)) return 'A password needs both capital and small letters.';
  if (!/[0-9]/.test(p)) return 'A password needs at least one number.';
  if (!/[^A-Za-z0-9]/.test(p)) return 'A password needs at least one symbol, such as ! @ # or $.';
  return null;
}
function resetHash(token) { return crypto.createHash('sha256').update(String(token || '')).digest('hex'); }
function originOf(req) {
  const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
  return proto.split(',')[0].trim() + '://' + req.get('host');
}
const noteUserLogin = usersDb.prepare("UPDATE users SET last_login_at = datetime('now'), issued_password = NULL WHERE id = ?");
const deleteUserById = usersDb.prepare('DELETE FROM users WHERE id = ?');
const setUserTwoFactor = usersDb.prepare('UPDATE users SET two_factor = ? WHERE id = ?');

// A password somebody has to read off a screen and type once. No look-alike
// characters, and enough of them that the length is doing the work.
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function generatePassword(length) {
  const n = length || 14;
  let out = '';
  for (let i = 0; i < n; i++) out += PASSWORD_ALPHABET[crypto.randomInt(PASSWORD_ALPHABET.length)];
  return out;
}
// What the CRM is told about an account. The password only ever leaves here
// while it is still unused; once the person has signed in there is nothing to
// show and a new one has to be issued.
function accountJson(u) {
  if (!u) return null;
  return {
    id: u.id, email: u.email, role: u.role, crmRole: u.crm_role || '', memberId: u.member_id || '',
    active: u.active === undefined ? 1 : u.active, createdAt: u.created_at, lastLoginAt: u.last_login_at || null,
    // Where the person is with their password — never the password itself.
    mustChange: !!u.must_change, passwordSetAt: u.password_set_at || null,
    resetRequestedAt: u.reset_requested_at || null,
    resetPending: !!(u.reset_hash && u.reset_expires && u.reset_expires > Date.now()),
    passwordSetBy: u.password_set_by || null,
    // Whether an admin can still reveal the issued password — not the password.
    issuedRevealable: !!(u.issued_password && u.must_change),
    twoFactor: !!u.two_factor,
  };
}

function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(plain, salt, 64).toString('hex');
}

function passwordMatches(plain, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const want = Buffer.from(hash, 'hex');
  const got = crypto.scryptSync(plain, salt, want.length);
  return crypto.timingSafeEqual(want, got);
}
// Persist this across restarts or every deploy signs everyone out.
const SESSION_SECRET = process.env.CRM_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE = 'finowise_session';

// Load the whole store into memory once at boot; every request reads/writes this
// object, and writeToDisk() persists it. Simple, and correct at this scale.
let store = {};
/* Moves on every write, so the access layer knows when what is in reach
   has to be worked out again. */
let storeRevision = 0;
/* WHO MAY SEE AND CHANGE WHAT (access.js): the two platforms, partner levels
   L1–L7, employee scopes, applied to every read and write of the store. */
const { createAccess, platformOf, PLATFORM_LABEL } = require('./access');
const DeptArch = require('./public/dept-arch.js');
const access = createAccess({ getStore: () => store, revision: () => storeRevision });
/* The journal beside data.json (see SAVING WRITES ONLY WHAT CHANGED, below) is replayed here, onto the
   store as read, before anything at start changes it. */
const JOURNAL_ON = String(process.env.CRM_JOURNAL || '').toLowerCase() !== 'off';
const JOURNAL_HEAD = '{"journal":1,"base":"';
const JOURNAL_ZERO = '0'.repeat(40);            // "continues the journal before it"
function journalList() {
  const dir = path.dirname(DB_FILE), base = path.basename(DB_FILE) + '.journal.';
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return []; }
  return names.filter((f) => f.indexOf(base) === 0 && /^\d+$/.test(f.slice(base.length)))
    .map((f) => ({ n: Number(f.slice(base.length)), file: path.join(dir, f) })).sort((a, b) => a.n - b.n);
}
function journalApply(st, e) {
  const [op, k] = e;
  if (op === 's') { st[k] = e[2]; return true; }
  if (op === 'd') { delete st[k]; return true; }
  if (op === 'p') {
    const cur = st[k];
    if (typeof cur !== 'string' || cur.length !== e[2]) return false;
    st[k] = cur.slice(0, e[3]) + e[5] + cur.slice(cur.length - e[4]);
    return true;
  }
  return false;
}
let journalBootInfo = { hash: crypto.createHash('sha1').update('').digest('hex'), size: 0, next: 1, replayed: 0, refused: 0, had: 0 };
if (fs.existsSync(DB_FILE)) {
  try {
    const buf = fs.readFileSync(DB_FILE);
    journalBootInfo.hash = crypto.createHash('sha1').update(buf).digest('hex');
    journalBootInfo.size = buf.length;
    store = JSON.parse(buf.toString('utf8'));
  }
  catch (e) { console.error('Could not parse existing data.json — starting from an empty store. Original error:', e.message); }
}
(function journalReplay(r) {
  const all = journalList();
  r.had = all.length;
  if (all.length) r.next = all[all.length - 1].n + 1;
  let from = -1;
  for (let i = all.length - 1; i >= 0; i--) {
    let head = '';
    try { const fd = fs.openSync(all[i].file, 'r'); const b = Buffer.alloc(JOURNAL_HEAD.length + 40); fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); head = b.toString('utf8'); }
    catch (e) { continue; }
    if (head === JOURNAL_HEAD + r.hash) { from = i; break; }
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  all.forEach((j, i) => {
    if (i < from) { try { fs.unlinkSync(j.file); } catch (e) { /* gone */ } return; }        // already in data.json
    if (from < 0) {                                              // continues some other data.json: never applied
      try { fs.renameSync(j.file, j.file + '.unapplied-' + stamp); } catch (e) { /* left */ }
      console.error('JOURNAL ' + path.basename(j.file) + ' does not continue this data.json; set aside, not applied');
      return;
    }
    const lines = fs.readFileSync(j.file, 'utf8').split('\n');
    for (let l = 1; l < lines.length; l++) {
      if (!lines[l]) continue;
      let e; try { e = JSON.parse(lines[l]); } catch (err) {
        if (l === lines.length - 1) break;                       // the last line, cut off by a stop mid-write
        console.error('JOURNAL ' + path.basename(j.file) + ' line ' + (l + 1) + ' could not be read; skipped'); r.refused++; continue;
      }
      if (journalApply(store, e)) r.replayed++;
      else { r.refused++; console.error('JOURNAL ' + path.basename(j.file) + ' line ' + (l + 1) + ' (' + e[1] + ') does not fit; skipped'); }
    }
  });
  if (r.replayed || r.refused) console.log('Journal: ' + r.replayed + ' change(s) replayed onto data.json' + (r.refused ? ', ' + r.refused + ' skipped' : ''));
})(journalBootInfo);
const bootDisk = Object.assign({}, store);                       // what data.json and its journal hold, before start-up repairs
/* Client links on file get their id (made from their token) once; nothing else
   about them changes. See linkIds (19-11-2026). */
try { const l = store.docLinks ? JSON.parse(store.docLinks) : null; if (Array.isArray(l) && linkIds(l)) store.docLinks = JSON.stringify(l); } catch (e) {}
let writePending = false, writeAgain = false;
/* A CLIENT MAPPED TO A PARTNER BELONGS TO THE PARTNER (03-12-2026).
   The client's owner (rmName — what reminders, dashboards and "own clients"
   follow) is the partner's own sign-in: the team member made from the
   partner's PMS record, or the sign-in that record shares. Held on every
   client save, and put right once at start-up for clients already on file.
   A partner with no sign-in yet leaves the owner as it is. */
function partnerClientOwners(teamRaw, pobRaw) {
  const owners = new Map();
  try {
    const team = JSON.parse(teamRaw || '[]'), pobs = JSON.parse(pobRaw || '[]');
    const live = (Array.isArray(team) ? team : []).filter((t) => t && t.id && !t.deletedAt);
    live.forEach((t) => { if (t.partnerPobId && !owners.has(t.partnerPobId)) owners.set(t.partnerPobId, t.id); });
    const ids = new Set(live.map((t) => t.id));
    (Array.isArray(pobs) ? pobs : []).forEach((r) => { if (r && r.id && !r.deletedAt && r.sharedLoginOf && ids.has(r.sharedLoginOf) && !owners.has(r.id)) owners.set(r.id, r.sharedLoginOf); });
  } catch (e) { /* unreadable: nothing changes */ }
  return owners;
}
function ownClientsByPartner(clientsRaw) {
  let list;
  try { list = JSON.parse(clientsRaw || '[]'); } catch (e) { return null; }
  if (!Array.isArray(list)) return null;
  const owners = partnerClientOwners(store.team, store.pjOnboarding);
  if (!owners.size) return null;
  let n = 0;
  list.forEach((c) => {
    if (!c || c.deletedAt || !c.partnerPobId) return;
    const o = owners.get(c.partnerPobId);
    if (o && c.rmName !== o) { c.rmName = o; n++; }
  });
  return n ? { value: JSON.stringify(list), changed: n } : null;
}
/* The same, on a client list as a patch left it (rows not touched by the save are shared with the parse
   the access checks keep, so a row that changes is copied, never changed in place). */
function ownClientRowsByPartner(list, oldRows, touched) {
  const owners = partnerClientOwners(store.team, store.pjOnboarding);
  if (!owners.size) return 0;
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c || typeof c !== 'object' || c.deletedAt || !c.partnerPobId) continue;
    const o = owners.get(c.partnerPobId);
    if (!o || c.rmName === o) continue;
    const k = rowKey(c);
    if (k !== null && touched.has(k)) c.rmName = o;
    else { list[i] = Object.assign({}, c, { rmName: o }); if (k !== null) { touched.add(k); if (!oldRows.has(k)) oldRows.set(k, c); } }
    n++;
  }
  return n;
}
setTimeout(() => {
  const fixed = ownClientsByPartner(store.clients);
  if (fixed) { store.clients = fixed.value; writeToDisk(); console.log('Partner clients now owned by their partner: ' + fixed.changed); }
}, 0);
/* THE FIRM'S NAME (01-12-2026). The company is FreedomLifex Pvt Ltd; the
   settings still carried the name it was set up under, which the sign-in
   page, the tab and the emails show. Replaced once, only while it still
   reads exactly the old name — a name set in Setup › Company Settings since
   is never touched. Saved once start-up has finished. */
try {
  const cfg = store.config ? JSON.parse(store.config) : null;
  if (cfg && cfg.company && String(cfg.company.name || '').trim() === 'Finowise Freedom LLP') {
    cfg.company.name = 'FreedomLifex Pvt Ltd';
    store.config = JSON.stringify(cfg);
    setTimeout(() => { writeToDisk(); console.log('Company name updated to FreedomLifex Pvt Ltd'); }, 0);
  }
} catch (e) { console.error('Company name update skipped:', e.message); }

/* BACKUPS OF THE STORE. data.json is the whole database and each write
   replaces it. A copy is kept at most once an hour, and once at start-up,
   in backups/ beside it — the last 48 — so a write that should never have
   happened can be undone from the server. */
const BACKUP_DIR = process.env.CRM_BACKUP_DIR || path.join(path.dirname(DB_FILE), 'backups');
const BACKUP_KEEP = Number(process.env.CRM_BACKUP_KEEP) || 48;
let lastBackupAt = 0;
function backupStore(why) {
  if (!fs.existsSync(DB_FILE)) return;
  lastBackupAt = Date.now();
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const name = 'data-' + new Date().toISOString().replace(/[:.]/g, '-') + (why ? '-' + why : '') + '.json';
    fs.copyFile(DB_FILE, path.join(BACKUP_DIR, name), (err) => {
      if (err) return console.error('Backup failed:', err.message);
      const old = fs.readdirSync(BACKUP_DIR).filter((f) => /^data-.*\.json$/.test(f)).sort().reverse().slice(BACKUP_KEEP);
      old.forEach((f) => { try { fs.unlinkSync(path.join(BACKUP_DIR, f)); } catch (e) { /* gone already */ } });
    });
  } catch (e) { console.error('Backup failed:', e.message); }
}
backupStore('start');

/* A WRITE THAT EMPTIES THE TEAM IS REFUSED.
   The team is a whole-array PUT like every store, so a page holding the
   wrong copy — one that failed to load and fell back to nothing — could
   replace every team member with one. Removing someone in BOSS marks them
   deleted; it does not take them out of the list. So a write that drops
   most of the people still on the team is not an edit anybody made, and
   is refused. Reset System and Restore Backup say so with X-CRM-Bulk. */
function teamGuard(oldRaw, newRaw) {
  let before, after;
  try { before = JSON.parse(oldRaw || '[]'); after = JSON.parse(newRaw || '[]'); } catch (e) { return ''; }
  if (!Array.isArray(before) || !Array.isArray(after)) return '';
  const live = before.filter((t) => t && t.id && !t.deletedAt);
  if (live.length < 3) return '';
  const kept = new Set(after.filter((t) => t && t.id).map((t) => t.id));
  const lost = live.filter((t) => !kept.has(t.id));
  if (lost.length * 2 > live.length) {
    return 'Not saved: this would remove ' + lost.length + ' of the ' + live.length + ' people on the team. '
      + 'The page probably did not load the team properly — reload it and try again.';
  }
  return '';
}
/* A PERSON NEVER REPORTS TO THEMSELVES (01-12-2026), whatever the ids say:
   the same person can be on the team twice — an FBM and an FBP login — and
   is known by their email, their PAN (from their partner record) or their
   mobile with their name. Only people whose reporting line this write
   changes are checked, so lines already wrong do not block other saves;
   Setup › Users & Access finds and fixes those. */
function selfReportGuard(oldRaw, newRaw) {
  let before, after, pobs;
  try { before = JSON.parse(oldRaw || '[]'); after = JSON.parse(newRaw || '[]'); pobs = JSON.parse(store.pjOnboarding || '[]'); } catch (e) { return ''; }
  if (!Array.isArray(after)) return '';
  const pobById = new Map((Array.isArray(pobs) ? pobs : []).filter((r) => r && r.id).map((r) => [r.id, r]));
  const was = new Map((Array.isArray(before) ? before : []).filter((t) => t && t.id).map((t) => [t.id, t]));
  const byId = new Map(after.filter((t) => t && t.id).map((t) => [t.id, t]));
  const keys = (t) => {
    const r = (t.partnerPobId && pobById.get(t.partnerPobId)) || {};
    const email = String(t.email || r.email || '').trim().toLowerCase();
    const pan = String(t.pan || r.pan || '').trim().toUpperCase();
    const mobile = String(t.mobile || r.mobile || '').replace(/\D/g, '').slice(-10);
    const name = String(t.name || [r.firstName, r.lastName].filter(Boolean).join(' ')).toLowerCase().replace(/[^a-z]/g, '');
    const out = [];
    if (email) out.push('email:' + email);
    if (/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) out.push('PAN:' + pan);
    if (mobile.length === 10 && name) out.push('mobile and name:' + mobile + '|' + name);
    return out;
  };
  const lineOf = (t) => JSON.stringify([t.parentUserId || null].concat(Array.isArray(t.managerIds) ? t.managerIds : []));
  for (const t of after) {
    if (!t || !t.id || t.deletedAt) continue;
    const w = was.get(t.id);
    if (w && lineOf(w) === lineOf(t)) continue;
    const mine = new Set(keys(t));
    for (const id of [t.parentUserId].concat(Array.isArray(t.managerIds) ? t.managerIds : [])) {
      if (!id) continue;
      const up = byId.get(id);
      if (id === t.id) return (t.name || 'Somebody') + ' cannot report to themselves.';
      const hits = up ? keys(up).filter((k) => mine.has(k)) : [];
      /* A PAN alone is not one person when the two have their own, different
         name, email and mobile — a firm on its owner's PAN (04-12-2026). */
      const own = (x) => { const r = (x.partnerPobId && pobById.get(x.partnerPobId)) || {};
        return [String(x.email || r.email || '').trim().toLowerCase(), String(x.mobile || r.mobile || '').replace(/\D/g, '').slice(-10),
          String(x.name || [r.firstName, r.lastName].filter(Boolean).join(' ')).toLowerCase().replace(/[^a-z]/g, '')]; };
      const [ea, ma, na] = own(t), [eb, mb, nb] = up ? own(up) : ['', '', ''];
      const apart = ea && eb && ea !== eb && ma.length === 10 && mb.length === 10 && ma !== mb && na && nb && na !== nb;
      const hit = hits.length && !(apart && hits.every((k) => k.startsWith('PAN:'))) ? hits[0] : '';
      if (hit) return (t.name || 'This person') + ' cannot report to ' + (up.name || id) + ': they are the same person (the same '
        + hit.split(':')[0] + ') under two IDs. A person cannot report to themselves.';
    }
  }
  return '';
}
/* IMPORT HISTORY LINES GET AN ID (15-12-2026). Reported: imports could not be deleted. Lines written before
   import history lines had ids made every save of the list a whole write (a row without an id cannot be
   saved as a change), and a whole write keeps the rows it leaves out — so the line a Delete took away came
   straight back. Each such line gets an id made from what it records, the same every time, so a page that
   still holds it without one names the same line. */
function importHistoryIds(list) {
  let n = 0;
  (Array.isArray(list) ? list : []).forEach((h) => { if (h && typeof h === 'object' && (h.id === undefined || h.id === null || h.id === '')) {
    h.id = 'IMH-' + crypto.createHash('sha1').update(JSON.stringify([h.module, h.file, h.date, h.total, h.imported, h.skipped])).digest('hex').slice(0, 12); n++; } });
  return n;
}
try { const l = store.importHistory ? JSON.parse(store.importHistory) : null; if (Array.isArray(l) && importHistoryIds(l)) store.importHistory = JSON.stringify(l); } catch (e) {}
/* ---------------------------------------------------------------------
   LIVE UPDATES — one stream for the whole system

   A client fills in their form on their own link; the adviser is looking at
   the record on another screen. Until now the adviser had to press reload to
   see it. This is the one mechanism that fixes that everywhere rather than
   per module: every write the server accepts bumps a version and names the
   collections it touched, and every signed-in browser hears about it over
   one Server-Sent Events stream and re-reads just those collections.

   SSE rather than WebSockets on purpose: the traffic is one-way, it rides
   the HTTP server already running, it reconnects by itself, and it needs no
   dependency — this deploys with `npm ci --omit=dev` onto a small VPS.

   The event carries no record data at all: a version number, the names of
   the collections that changed, and which browser caused it. Reading the
   data still goes through the authenticated API, so the stream widens
   nobody's access.
   --------------------------------------------------------------------- */
let storeVersion = 0;
/* storeRevision (declared with the store) moves on every write at once, while
   storeVersion moves on a short timer: the access cache is keyed on the first. */
const liveStreams = new Set();
/* The last few hundred changes, so a browser can ask what it missed rather
   than only being told as it happens. An EventSource is the fast path and
   it is not a guarantee: a proxy can buffer it, a phone can suspend it, a
   laptop lid can close on it, and a browser freezes the timers of a tab
   nobody is looking at. Any of those and the stream goes quiet with
   nothing to say so. This is what /api/changes answers from. */
const changeLog = [];
const CHANGE_LOG_MAX = 300;
let pendingKeys = new Set(), pendingOrigin = null, pendingTimer = null;
function liveSend(res, event, payload) {
  try { res.write('event: ' + event + '\ndata: ' + JSON.stringify(payload) + '\n\n'); }
  catch (e) { /* a stream that has gone away is cleaned up by its own close handler */ }
}
/* Writes arrive in bursts — one request often saves three collections — so
   they are coalesced into a single event rather than three. */
function publishChange(keys, origin) {
  (keys || []).forEach((k) => k && pendingKeys.add(k));
  /* Writes batched together carry one origin only if they all came from the
     same tab. A batch that mixes a tab's own save with a colleague's used to
     carry the last writer's tab, and that tab then ignored the colleague's
     change as its own: it never reached the screen, and the next save from
     that tab was a step behind. Mixed, or unknown, means "not yours". */
  if (pendingOrigin === null) pendingOrigin = origin || '';
  else if (pendingOrigin !== (origin || '')) pendingOrigin = '';
  if (pendingTimer) return;
  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    const changed = Array.from(pendingKeys); pendingKeys = new Set();
    const origin2 = pendingOrigin || ''; pendingOrigin = null;
    if (!changed.length) return;
    // The version moves whether or not anybody is listening: it is what a
    // browser coming back compares against to know it missed something.
    storeVersion++;
    const payload = { v: storeVersion, keys: changed, origin: origin2, at: new Date().toISOString() };
    changeLog.push(payload);
    if (changeLog.length > CHANGE_LOG_MAX) changeLog.shift();
    if (!liveStreams.size) return;
    liveStreams.forEach((res) => liveSend(res, 'change', payload));
  }, 40);
}

const storeHashCache = new Map();   // fingerprints of whole stores, for /api/storage-batch
/* person|store -> {key, src, st, h}: the fingerprint of what this person was last sent of a store, with
   the store text and access stamp it came from (access.readStamp). Same text, same stamp: same answer,
   so an unchanged store is answered "same" without filtering it again (04-12-2026). */
const readCache = new Map();
/* ---------------------------------------------------------------------
   SAVING WRITES ONLY WHAT CHANGED: THE JOURNAL (15-12-2026)

   Measured at the live size (195 MB, twenty people working): every save
   rewrote the whole of data.json, and that was the largest cost left on
   the server (11.5 of 45 s busy) — one person's change to one client cost
   the same as rewriting the firm. Now a save appends to a journal beside
   data.json, one line per store that changed, and a store that changed in
   one place (a client edited, audit lines added) is written as that place
   only — a few hundred bytes, not the store and not the file.

     data.json                 the whole store, as before (plain JSON)
     data.json.journal.<n>     what changed since, in order

   The first line of a journal names the data.json it continues from (the
   sha1 of its bytes). At start the journal(s) continuing the data.json on
   disk are replayed onto it; a journal that does not continue it (a backup's
   data.json put back by hand) is set aside as .unapplied-…, never applied.

   data.json is rewritten whole — in the background, a store at a time —
   when the journal reaches a quarter of it, every ten minutes while there
   is anything in the journal, and on every clean stop, so the file on its
   own is never far behind and is complete whenever the server is stopped
   (a deploy, a rollback to older code, a copy of data.json alone). While
   it is being rewritten, saves go on into the next journal; the old ones
   are removed only once the new file is in place.
   --------------------------------------------------------------------- */
const JOURNAL_COMPACT_MS = Math.max(10000, Number(process.env.CRM_JOURNAL_COMPACT_MS || 600000));
const journalFile = (n) => DB_FILE + '.journal.' + String(n).padStart(8, '0');
const jState = new Map();                       // key -> the value data.json + journal now hold for it
let jSeq = 0, jFd = null, jBytes = 0, fileBytes = 0;
let compacting = false, compactAgain = false, compactWaiters = [];
const journalStats = { appends: 0, bytes: 0, compactions: 0, lastCompactMs: 0, lastCompactAt: null, failures: 0 };
function journalOpen(n, baseHash) {
  const file = journalFile(n);
  fs.writeFileSync(file, JOURNAL_HEAD + baseHash + '"}\n', { mode: 0o600 });
  if (jFd !== null) { try { fs.closeSync(jFd); } catch (e) { /* closed */ } }
  jFd = fs.openSync(file, 'a');
  jSeq = n; jBytes = 0;
}
/* One store's change as one line: set, delete, or the span that changed ("p": length before, where the
   change starts, how much of the end is kept, what goes between) — checked against the length on replay. */
function sameSpan(a, b, from, to) { return a.slice(from, to) === b.slice(from, to); }
function commonPrefix(a, b) {
  const n = Math.min(a.length, b.length);
  let lo = 0;
  while (lo < n) { const e = Math.min(n, lo + 65536); if (sameSpan(a, b, lo, e)) lo = e; else break; }
  if (lo >= n) return n;
  let l = lo, h = Math.min(n, lo + 65536);
  while (l < h) { const m = (l + h + 1) >> 1; if (a.slice(lo, m) === b.slice(lo, m)) l = m; else h = m - 1; }
  return l;
}
function commonSuffix(a, b, cap) {
  const la = a.length, lb = b.length;
  let k = 0;
  while (k < cap) { const e = Math.min(cap, k + 65536); if (a.slice(la - e, la - k) === b.slice(lb - e, lb - k)) k = e; else break; }
  if (k >= cap) return cap;
  let l = k, h = Math.min(cap, k + 65536);
  while (l < h) { const m = (l + h + 1) >> 1; if (a.slice(la - m, la - k) === b.slice(lb - m, lb - k)) l = m; else h = m - 1; }
  return l;
}
function journalEntry(k, before, after) {
  if (after === undefined) return ['d', k];
  if (typeof before === 'string' && typeof after === 'string' && before.length > 4096) {
    const p = commonPrefix(before, after);
    const s = commonSuffix(before, after, Math.min(before.length, after.length) - p);
    return ['p', k, before.length, p, s, after.slice(p, after.length - s)];
  }
  return ['s', k, after];
}
/* What changed since the last call goes into the journal, in order. */
function journalChanges() {
  if (!JOURNAL_ON || jFd === null) return false;
  const lines = [];
  for (const k of Object.keys(store)) {
    const v = store[k];
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
    const was = jState.get(k);
    if (was === v) continue;
    lines.push(JSON.stringify(journalEntry(k, was, v)));
    jState.set(k, v);
  }
  if (jState.size > lines.length) jState.forEach((v, k) => {
    const now = store[k];
    if (now === undefined || typeof now === 'function' || typeof now === 'symbol') { lines.push(JSON.stringify(['d', k])); jState.delete(k); }
  });
  if (!lines.length) return false;
  const text = lines.join('\n') + '\n';
  fs.writeSync(jFd, text);
  jBytes += Buffer.byteLength(text); journalStats.appends += lines.length; journalStats.bytes += Buffer.byteLength(text);
  if (jBytes > Math.max(32e6, fileBytes / 4)) setImmediate(() => compactStore());
  return true;
}
/* data.json written whole, a store at a time, with the server answering between pieces. The pieces are
   the store as it was when the write started; saves meanwhile go into the next journal. */
function writeStoreFile(file, snap, done) {
  const hash = crypto.createHash('sha1');
  let out, bytes = 0;
  try { out = fs.createWriteStream(file, { mode: 0o600 }); } catch (e) { return done(e); }
  let i = 0, finished = false;
  const end = (err) => { if (finished) return; finished = true; done(err || null, hash.digest('hex'), bytes); };
  const put = (s) => { hash.update(s, 'utf8'); bytes += Buffer.byteLength(s); return out.write(s); };
  out.on('error', (err) => { try { out.destroy(); } catch (e) { /* already gone */ } end(err); });
  out.on('finish', () => {
    fs.open(file, 'r+', (e1, fd) => {
      if (e1) return end(e1);
      fs.fsync(fd, (e2) => fs.close(fd, () => end(e2)));
    });
  });
  const pump = () => {
    while (i < snap.length) {
      const [k, v] = snap[i];
      const chunk = (i === 0 ? '{' : ',') + JSON.stringify(k) + ':' + JSON.stringify(v); i++;
      if (!put(chunk)) { out.once('drain', pump); return; }
    }
    const last = snap.length ? '}' : '{}';
    hash.update(last, 'utf8'); bytes += last.length;
    out.end(last);
  };
  pump();
}
function compactStore(cb) {
  if (cb) compactWaiters.push(cb);
  if (compacting) { compactAgain = true; return; }
  compacting = true;
  const t0 = Date.now();
  journalChanges();                                              // the journal now holds everything up to here
  const snap = [];
  for (const k of Object.keys(store)) {
    const v = store[k];
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
    snap.push([k, v]);
  }
  const was = jSeq;
  if (JOURNAL_ON) {
    try { journalOpen(was + 1, JOURNAL_ZERO); }
    catch (e) {
      console.error('Could not start a new journal; saves write data.json whole until one starts:', e.message);
      if (jFd !== null) { try { fs.closeSync(jFd); } catch (e2) { /* closed */ } jFd = null; }
    }
  }
  const tmpFile = DB_FILE + '.tmp';
  writeStoreFile(tmpFile, snap, (err, h, bytes) => {
    const done = (ok) => {
      compacting = false;
      if (!ok) journalStats.failures++;
      const w = compactWaiters; compactWaiters = [];
      w.forEach((f) => { try { f(ok); } catch (e) { /* the caller's own */ } });
      if (compactAgain) { compactAgain = false; setImmediate(() => compactStore()); }
      else if (!ok) setTimeout(() => compactStore(), 5000);       // a failed write is tried again, not left to the next save
    };
    if (err) { console.error('Failed writing data.json:', err); return done(false); }
    try {
      /* the new journal now continues the new data.json — named before the file is swapped in, so at any
         moment the journals on disk continue whichever data.json is there */
      if (JOURNAL_ON && jSeq === was + 1) {
        const fd = fs.openSync(journalFile(jSeq), 'r+');
        fs.writeSync(fd, h, JOURNAL_HEAD.length, 'utf8'); fs.fsyncSync(fd); fs.closeSync(fd);
      }
    } catch (e) { console.error('Failed naming the journal:', e.message); return done(false); }
    fs.rename(tmpFile, DB_FILE, (err2) => {
      if (err2) { console.error('Failed finalizing data.json:', err2); return done(false); }
      fileBytes = bytes;
      journalList().forEach((j) => { if (j.n < jSeq || !JOURNAL_ON || jFd === null) { try { fs.unlinkSync(j.file); } catch (e) { /* gone */ } } });
      journalStats.compactions++; journalStats.lastCompactMs = Date.now() - t0; journalStats.lastCompactAt = new Date().toISOString();
      if (Date.now() - lastBackupAt > 3600 * 1000) backupStore('');   // the hourly copy in backups/, of data.json as just written
      done(true);
    });
  });
}
/* Fingerprints kept against a store's text are dropped when that store's text changes — only those
   (04-12-2026). Emptying them all on every save made the next load re-fingerprint all 126 MB. */
function forgetStaleFingerprints() {
  storeHashCache.forEach((c, k) => { if (store[k] !== c.t) storeHashCache.delete(k); });
  readCache.forEach((c, k) => { if (store[c.key] !== c.src) readCache.delete(k); });
}
function writeToDisk() {
  storeRevision++;
  forgetStaleFingerprints();
  if (!JOURNAL_ON || jFd === null) return compactStore();
  try { journalChanges(); }
  catch (e) { console.error('Failed writing the journal; writing data.json whole:', e.message); compactStore(); }
}
/* Saving from here on goes into a new journal: one continuing data.json as it is on disk when nothing was
   replayed, else one continuing the replayed journals (they stay until data.json holds them). The start-up
   repairs that changed the store after it was read are the first lines of it, as any save. */
function journalStart(r) {
  fileBytes = r.size;
  Object.keys(bootDisk).forEach((k) => jState.set(k, bootDisk[k]));
  if (JOURNAL_ON) {
    try { journalOpen(r.next, r.replayed || r.refused ? JOURNAL_ZERO : r.hash); }
    catch (e) { console.error('Could not start the journal; saves write data.json whole:', e.message); }
  }
  if (r.replayed || r.refused || !JOURNAL_ON && r.had) setImmediate(() => compactStore());
  setInterval(() => { if (!compacting && (jBytes > 0 || jFd === null && JOURNAL_ON)) compactStore(); }, JOURNAL_COMPACT_MS).unref();
}
journalStart(journalBootInfo);
function journalReport() {
  return { on: JOURNAL_ON, journalMB: +(jBytes / 1e6).toFixed(2), fileMB: +(fileBytes / 1e6).toFixed(1), compacting, ...journalStats };
}

// ------------------------------------------------------- connections store --
/* Connector settings, split into two halves that are treated very differently.
 *
 *   config  — host, port, from-address, which provider, enabled. Not secret.
 *             The browser reads and writes this freely.
 *   secrets — passwords, API keys, access tokens. These go in and never come
 *             back out: no endpoint returns one, and the UI is told only
 *             whether a value is present, so the form can say "leave blank to
 *             keep existing" and mean it.
 *
 * Both live in connections.json, written 0600, beside data.json (outside the
 * repo in production) and never served by /api/storage.
 */
/* Secrets are sealed on disk with AES-256-GCM, one envelope per connector,
   and opened only into this process's memory. The key comes from
   CRM_CONNECTIONS_KEY, else CRM_SESSION_SECRET, else a 0600 key file of its
   own beside the store (a laptop). A file written before sealing existed
   is read as it stands and sealed on the next write. If no key can open an
   envelope (the secret was changed), the envelope is kept untouched rather
   than overwritten, and the connector reads as having no credential. */
const CONN_KEY_FILE = CONN_FILE.replace(/\.json$/, '') + '.key';
function connKeys() {
  const keys = [];
  if (process.env.CRM_CONNECTIONS_KEY) keys.push(crypto.createHash('sha256').update(process.env.CRM_CONNECTIONS_KEY).digest());
  if (process.env.CRM_SESSION_SECRET) keys.push(crypto.createHash('sha256').update(process.env.CRM_SESSION_SECRET + ':connections').digest());
  try { keys.push(Buffer.from(fs.readFileSync(CONN_KEY_FILE, 'utf8').trim(), 'hex')); } catch (e) { /* none yet */ }
  if (!keys.length) {
    const k = crypto.randomBytes(32);
    fs.writeFileSync(CONN_KEY_FILE, k.toString('hex'), { mode: 0o600 });
    keys.push(k);
  }
  return keys.filter(k => k.length === 32);
}
function sealSecrets(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', connKeys()[0], iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj || {}), 'utf8'), c.final()]);
  return { v: 1, alg: 'aes-256-gcm', iv: iv.toString('hex'), tag: c.getAuthTag().toString('hex'), enc: enc.toString('base64') };
}
function openSecrets(env) {
  for (const k of connKeys()) {
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(env.iv, 'hex'));
      d.setAuthTag(Buffer.from(env.tag, 'hex'));
      return JSON.parse(Buffer.concat([d.update(Buffer.from(env.enc, 'base64')), d.final()]).toString('utf8'));
    } catch (e) { /* try the next key */ }
  }
  return null;
}
let connections = {};
let connNeedsSeal = false;   // a file from before sealing: sealed on the first write, which is now
if (fs.existsSync(CONN_FILE)) {
  try {
    connections = JSON.parse(fs.readFileSync(CONN_FILE, 'utf8'));
    Object.keys(connections).forEach(id => {
      const c = connections[id];
      if (!c || typeof c !== 'object') return;
      if (!c.sealed) { if (c.secrets && Object.keys(c.secrets).length) connNeedsSeal = true; return; }
      const open = openSecrets(c.sealed);
      if (open) { c.secrets = open; delete c.sealed; }
      else {
        console.error('connections.json: the stored credentials for "' + id + '" could not be decrypted with the configured key; they are kept sealed and unused.');
        Object.defineProperty(c, '_unreadable', { value: c.sealed, enumerable: false, writable: true });
        delete c.sealed; c.secrets = {};
      }
    });
  }
  catch (e) { console.error('Could not parse connections.json — starting from an empty store. Original error:', e.message); }
}
function sealedConnections() {
  const out = {};
  Object.keys(connections).forEach(id => {
    const c = connections[id];
    if (!c || typeof c !== 'object') { out[id] = c; return; }
    const copy = Object.assign({}, c);
    delete copy.secrets;
    const has = c.secrets && Object.keys(c.secrets).length;
    if (has) copy.sealed = sealSecrets(c.secrets);
    else if (c._unreadable) copy.sealed = c._unreadable;
    out[id] = copy;
  });
  return out;
}
let connWritePending = false, connWriteAgain = false;
function writeConnections() {
  if (connWritePending) { connWriteAgain = true; return; }
  connWritePending = true;
  const tmpFile = CONN_FILE + '.tmp';
  fs.writeFile(tmpFile, JSON.stringify(sealedConnections(), null, 2), { mode: 0o600 }, (err) => {
    connWritePending = false;
    if (err) { console.error('Failed writing connections.json:', err); return; }
    fs.rename(tmpFile, CONN_FILE, (err2) => {
      if (err2) console.error('Failed finalizing connections.json:', err2);
      if (connWriteAgain) { connWriteAgain = false; writeConnections(); }
    });
  });
}
if (connNeedsSeal) writeConnections();
// What the browser is allowed to see: everything except the secrets themselves,
// plus a flag per secret saying whether one is stored.
function publicConnection(id) {
  const c = connections[id] || {};
  const secrets = c.secrets || {};
  const has = {};
  Object.keys(secrets).forEach(k => { has[k] = !!(secrets[k] && String(secrets[k]).length); });
  return {
    id,
    config: c.config || {},
    hasSecret: has,
    enabled: !!c.enabled,
    status: c.status || 'Not Connected',
    lastTestAt: c.lastTestAt || null,
    lastTestOk: c.lastTestOk === true,
    lastTestMessage: c.lastTestMessage || null,
    updatedAt: c.updatedAt || null,
    // What the assistant is allowed to do through this connector, and why.
    ai: isAiModel(id) ? aiPrivacyState(id) : null,
    statusDetail: connectorStatusOf(id),
  };
}

/* ---- a real SMTP conversation, using only Node's built-in sockets ----
 * No new dependency (this deployment forbids anything that compiles at install
 * time, and nodemailer would be a dependency to audit for no gain here). It
 * connects, greets, upgrades to TLS where the port calls for it, and — when a
 * username and password are set — actually authenticates. What it reports is
 * what the mail server said.
 */
function smtpTest(opts, cb){ return smtpSession(opts, cb); }
/* The same conversation, with or without a letter to hand over. Without a
   message it is the connection test; with one it delivers, using the envelope
   the caller gives it. One implementation, so a test that passes means a send
   will too. */
function smtpSession({ host, port, secure, username, password, message }, cb) {
  const timeoutMs = 12000;
  let socket = null, done = false, buffer = '', stage = 'connect';
  const finish = (ok, message) => {
    if (done) return; done = true;
    try { if (socket) { socket.removeAllListeners(); socket.destroy(); } } catch (e) {}
    cb({ ok, stage, message });
  };
  const fail = (msg) => finish(false, msg);

  // Each step sends a command and waits for the reply code it expects.
  let steps = [], stepIndex = 0;
  const send = (line) => { try { socket.write(line + '\r\n'); } catch (e) { fail('Could not write to the server: ' + e.message); } };
  const runNext = () => {
    if (stepIndex >= steps.length) return finish(true, message
      ? 'The mail server accepted the message for delivery to ' + message.to.join(', ') + '.'
      : 'Authenticated successfully — the mail server accepted these settings.');
    const step = steps[stepIndex++];
    stage = step.stage;
    if (step.send !== null && step.send !== undefined) send(step.send);
    if (!step.expect) return runNext();
  };
  const onLine = (code, text, lines) => {
    const step = steps[stepIndex - 1];
    if (!step || !step.expect) return;
    if (step.expect.includes(code)) {
      if (step.afterEhlo) return decideTls(lines);
      if (step.afterTls) return upgradeToTls();
      return runNext();
    }
    fail(smtpExplain(stage, code, text));
  };

  // A plain connection is only safe to authenticate over once the server has
  // said it speaks STARTTLS. If it has not, the password would go across in
  // clear text, so say so instead of sending it.
  const decideTls = (lines) => {
    const offersStartTls = (lines || []).some(l => /^STARTTLS\b/i.test(String(l).trim()));
    if (offersStartTls) {
      steps = [{ stage: 'starttls', send: 'STARTTLS', expect: [220], afterTls: true }];
      stepIndex = 0;
      return runNext();
    }
    if (password) {
      return fail('This server did not offer STARTTLS on port ' + port + ', so the password would travel unencrypted. Tick SSL/TLS and use port 465, or check the host and port with your provider.');
    }
    steps = authSteps();
    stepIndex = 0;
    return runNext();
  };

  const attachReader = () => {
    socket.setEncoding('utf8');
    let replyLines = [];
    socket.on('data', (chunk) => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) > -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        const m = /^(\d{3})([ -])(.*)$/.exec(line);
        if (!m) continue;
        replyLines.push(m[3]);
        if (m[2] === '-') continue; // multi-line reply; keep the capability lines and wait for the last
        const lines = replyLines;
        replyLines = [];
        onLine(Number(m[1]), m[3], lines);
      }
    });
    socket.on('error', (e) => fail('Could not reach ' + host + ':' + port + ' — ' + e.message));
    socket.on('timeout', () => fail('Timed out after ' + (timeoutMs / 1000) + 's talking to ' + host + ':' + port + '.'));
    socket.setTimeout(timeoutMs);
  };

  const upgradeToTls = () => {
    stage = 'starttls';
    const plain = socket;
    plain.removeAllListeners('data');
    plain.removeAllListeners('error');
    plain.removeAllListeners('timeout');
    socket = tls.connect({ socket: plain, servername: host, rejectUnauthorized: false }, () => {
      buffer = '';
      attachReader();
      steps = authSteps();
      stepIndex = 0;
      runNext();
    });
    socket.on('error', (e) => fail('TLS handshake failed — ' + e.message));
  };

  const authSteps = () => {
    const list = [{ stage: 'ehlo', send: 'EHLO finowise-crm', expect: [250] }];
    if (username) {
      list.push({ stage: 'auth', send: 'AUTH LOGIN', expect: [334] });
      list.push({ stage: 'auth-user', send: Buffer.from(String(username)).toString('base64'), expect: [334] });
      list.push({ stage: 'auth-pass', send: Buffer.from(String(password || '')).toString('base64'), expect: [235] });
    }
    if (message) {
      list.push({ stage: 'mail-from', send: 'MAIL FROM:<' + message.from + '>', expect: [250] });
      message.to.forEach(addr => list.push({ stage: 'rcpt-to', send: 'RCPT TO:<' + addr + '>', expect: [250, 251] }));
      list.push({ stage: 'data', send: 'DATA', expect: [354] });
      // The body ends with the lone dot that closes DATA; send() adds the CRLF.
      list.push({ stage: 'body', send: message.body + '\r\n.', expect: [250] });
    }
    list.push({ stage: 'quit', send: 'QUIT', expect: null });
    return list;
  };

  const start = () => {
    attachReader();
    if (secure) {
      // Implicit TLS (465): the greeting arrives already encrypted.
      steps = authSteps();
      stepIndex = 0;
      steps.unshift({ stage: 'greeting', send: null, expect: [220] });
      runNext();
    } else {
      steps = [
        { stage: 'greeting', send: null, expect: [220] },
        { stage: 'ehlo', send: 'EHLO finowise-crm', expect: [250], afterEhlo: true },
      ];
      stepIndex = 0;
      runNext();
    }
  };

  try {
    socket = secure
      ? tls.connect({ host, port, servername: host, rejectUnauthorized: false }, start)
      : net.connect({ host, port }, start);
    socket.once('error', (e) => fail('Could not reach ' + host + ':' + port + ' — ' + e.message));
  } catch (e) {
    fail('Could not open a connection — ' + e.message);
  }
}
// Turn an SMTP reply into something worth reading.
function smtpExplain(stage, code, text) {
  if (stage === 'mail-from') return 'The server refused the From address (' + code + ' ' + text + '). It usually has to match the mailbox you signed in as — check From Email on the connector.';
  if (stage === 'rcpt-to') return 'The server refused the recipient (' + code + ' ' + text + '). Check the address, and whether this account is allowed to send outside your organisation.';
  if (stage === 'data' || stage === 'body') return 'The server accepted the envelope but not the message (' + code + ' ' + text + ').';
  if (stage === 'auth-pass' && (code === 535 || code === 534 || code === 530)) {
    return 'The server rejected the username or password (' + code + ' ' + text + '). For Microsoft 365 and Google Workspace this usually means the account needs an app password, or SMTP AUTH is switched off for it.';
  }
  if (stage === 'auth' && code === 503) return 'The server does not accept AUTH on this connection (503 ' + text + '). Try the TLS port instead.';
  if (stage === 'starttls') return 'The server would not start TLS (' + code + ' ' + text + '). Try port 465 with SSL/TLS ticked.';
  if (stage === 'greeting') return 'The server answered, but not with a mail greeting (' + code + ' ' + text + '). Check the host and port.';
  return 'The server replied ' + code + ' ' + text + ' at the ' + stage + ' step.';
}

/* ---- a real HTTPS probe for token-based connectors ----
 * The user supplies the endpoint their provider documents; this calls it for
 * real with the credential attached and reports the status line it got back.
 */
/* An outbound request can end twice: a timeout destroys the socket, and the
   destroy then raises 'error'. Answering the browser twice throws inside an
   event handler, which nothing catches, and the whole process goes down. So
   every request callback answers once and ignores what comes after. */
function callOnce(cb) {
  let done = false;
  return (...args) => { if (done) return; done = true; cb(...args); };
}
function httpsProbe({ url, method, headers, body }, cb) {
  cb = callOnce(cb);
  let target;
  try { target = new URL(url); } catch (e) { return cb({ ok: false, message: 'That is not a valid URL.' }); }
  if (target.protocol !== 'https:') return cb({ ok: false, message: 'Use an https:// endpoint — a credential must not travel over plain http.' });
  const req = https.request({
    hostname: target.hostname,
    port: target.port || 443,
    path: target.pathname + target.search,
    method: method || 'GET',
    headers: Object.assign({ 'User-Agent': 'Finowise-CRM/1.0', 'Accept': 'application/json' }, headers || {}),
    timeout: 12000,
  }, (res) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (d) => { if (data.length < 2000) data += d; });
    res.on('end', () => {
      const ok = res.statusCode >= 200 && res.statusCode < 300;
      const snippet = data.trim().replace(/\s+/g, ' ').slice(0, 220);
      cb({
        ok,
        message: ok
          ? 'The provider answered ' + res.statusCode + '. The credential was accepted.'
          : 'The provider answered ' + res.statusCode + ' ' + (res.statusMessage || '') + (snippet ? ' — ' + snippet : '') +
            (res.statusCode === 401 || res.statusCode === 403 ? ' This usually means the key or token is wrong, expired, or lacks the required scope.' : ''),
      });
    });
  });
  req.on('timeout', () => { req.destroy(); cb({ ok: false, message: 'The provider did not answer within 12 seconds.' }); });
  req.on('error', (e) => cb({ ok: false, message: 'Could not reach the provider — ' + e.message }));
  if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
  req.end();
}

// httpsProbe reports whether a call worked; this one also hands back what
// came back, for the calls where the answer is the point.
function httpsProbeJson(opts, cb) {
  cb = callOnce(cb);
  let target;
  try { target = new URL(opts.url); } catch (e) { return cb({ ok: false, message: 'That is not a valid URL.' }); }
  const plain = target.protocol === 'http:' && opts.allowHttp;            // only the test provider base (CRM_AI_PROVIDER_TEST_BASE)
  if (target.protocol !== 'https:' && !plain) return cb({ ok: false, message: 'Use an https:// endpoint.' });
  const timeoutMs = Math.max(1000, Number(opts.timeout) || 15000);
  const req = (plain ? http : https).request({
    hostname: target.hostname, port: target.port || (plain ? 80 : 443),
    path: target.pathname + target.search, method: opts.method || 'GET',
    headers: Object.assign({ 'User-Agent': 'Finowise-CRM/1.0', 'Accept': 'application/json' }, opts.headers || {}),
    timeout: timeoutMs,
  }, (res) => {
    let data = '';
    res.on('close', () => { if (!res.complete) cb({ ok: false, message: 'Could not reach the provider — the connection closed before the reply was complete.' }); });
    res.setEncoding('utf8');
    res.on('data', d => { if (data.length < 20000) data += d; });
    res.on('end', () => {
      const ok = res.statusCode >= 200 && res.statusCode < 300;
      let json = null;
      try { json = JSON.parse(data); } catch (e) { /* not json, which is itself informative */ }
      const why = json && json.error ? (json.error.message || json.error) : data.trim().replace(/\s+/g, ' ').slice(0, 220);
      cb({ ok, json, status: res.statusCode, message: ok ? 'OK' : ('HTTP ' + res.statusCode + (why ? ' — ' + why : '')) });
    });
  });
  req.on('timeout', () => { req.destroy(); cb({ ok: false, timeout: true, message: 'The provider did not answer within ' + Math.round(timeoutMs / 1000) + ' seconds.' }); });
  req.on('error', e => cb({ ok: false, message: 'Could not reach the provider — ' + e.message }));
  if (opts.body) req.write(opts.body);
  req.end();
}

const app = express();
app.set('trust proxy', 1); // nginx terminates TLS; needed for secure-cookie detection
/* WHEN THE SERVER STOPS ANSWERING, WHAT IT WAS DOING (15-12-2026). Reported: "it is getting stuck on different
   steps every time and taking more than expected time". From outside, boss.finowise.com did not answer even
   /api/health for 10–13 s every 15–20 s; at the live size (195 MB in 5,200 stores) a synthetic copy here never
   stalled more than 0.1 s, so the cause is something only the live server sees. This records it, for
   /api/load-stats (no data — paths without their query, so no link tokens):
   - every stall of the event loop over STALL_MS: when, how long, and the requests in flight across it, with
     how long each took (the one that blocked is the one whose time covers the stall);
   - garbage-collection pauses over GC_MS (a heap near its limit stops everything while it is swept);
   - the slowest requests of the last while, and memory now. */
const STALL_MS = 700, GC_MS = 300;
const serverWatch = { stalls: [], gcs: [], slow: [], inflight: new Map(), seq: 0, startedAt: new Date().toISOString() };
const watchPush = (list, row, max) => { list.push(row); if (list.length > max) list.splice(0, list.length - max); };
/* the route only: no query (link tokens), and no id past the route's name, except a store's key (already public above) */
const watchPath = (req) => String(req.originalUrl || req.url || '').split('?')[0].split('/')
  .map((seg, i, all) => (i < 3 || (i === 3 && (/^storage(-tail)?$/.test(all[2] || '') || /^[a-z-]+$/.test(seg))) ? seg : ':x')).join('/').slice(0, 120);
app.use((req, res, next) => {
  const id = ++serverWatch.seq, t0 = Date.now();
  serverWatch.inflight.set(id, { path: req.method + ' ' + watchPath(req), t0 });
  res.on('close', () => {
    const r = serverWatch.inflight.get(id); serverWatch.inflight.delete(id);
    const ms = Date.now() - t0;
    if (r && ms >= 1000) watchPush(serverWatch.slow, { at: new Date(t0).toISOString(), path: r.path, ms, status: res.statusCode }, 60);
  });
  next();
});
{
  let last = Date.now();
  setInterval(() => {
    const now = Date.now(), lag = now - last - 250;
    last = now;
    if (lag < STALL_MS) return;
    const from = now - lag;
    watchPush(serverWatch.stalls, { at: new Date(from).toISOString(), ms: lag,
      inflight: Array.from(serverWatch.inflight.values()).filter((r) => r.t0 <= from + 50).map((r) => ({ path: r.path, sinceMs: now - r.t0 })).slice(0, 12),
      heapMB: Math.round(process.memoryUsage().heapUsed / 1e6) }, 60);
    console.warn('[stall] the server did not answer for ' + lag + ' ms');
  }, 250).unref();
  try {
    const { PerformanceObserver, performance } = require('perf_hooks');
    new PerformanceObserver((list) => list.getEntries().forEach((e) => {
      if (e.duration >= GC_MS) watchPush(serverWatch.gcs, { at: new Date(performance.timeOrigin + e.startTime).toISOString(), ms: Math.round(e.duration),
        kind: (e.detail && e.detail.kind) || e.kind }, 60);
    })).observe({ entryTypes: ['gc'] });
  } catch (e) { /* no GC timings on this Node */ }
}
app.use(express.json({ limit: '25mb',
  // A provider webhook is signed over the bytes it sent (webinars.js), so those bytes are kept for it.
  verify: (req, res, buf) => { if (req.url.startsWith('/api/integrations/')) req.rawBody = Buffer.from(buf); } }));
app.use(express.urlencoded({ extended: false })); // the sign-in form posts a normal HTML form // the Task Bank + Zoho mapping data is large; default 100kb limit would reject real saves

// ------------------------------------------------------------------ users --
// Adding accounts, for admins only. A plain server-rendered page rather than
// anything inside the CRM itself, so the app's own screens are untouched.
function usersPage({ error = null, added = null, removed = null, meId = null } = {}) {
  const rows = listUsers.all().map((u) => `
        <tr${u.active === 0 ? ' class="off"' : ''}>
          <td>${esc(u.email)}${u.member_id ? '<div class="sub2">from the Team Members module</div>' : ''}</td>
          <td class="role">${esc(u.crm_role || (u.role === 'admin' ? 'Admin' : 'User'))}
            ${u.role === 'admin' ? '<span class="tag">admin</span>' : ''}</td>
          <td class="pw">${u.active === 0
            ? '<span class="muted">deactivated</span>'
            : u.must_change
              ? '<span class="muted">temporary password, not yet changed</span>'
              : u.password_set_by === 'user'
                ? '<span class="muted">set by them ' + esc(u.password_set_at || '') + '</span>'
              : u.last_login_at
                ? '<span class="muted">used ' + esc(u.last_login_at) + '</span>'
                : '<span class="muted">set by hand</span>'}</td>
          <td class="when">${esc(u.created_at)}</td>
          <td class="act">${u.id === meId
            ? '<span class="muted">this is you</span>'
            : `<form method="POST" action="/users/delete" onsubmit="return confirm('Delete the account for ${esc(u.email)}?\n\nThey will not be able to sign in. Their work in the CRM is untouched.')">
                 <input type="hidden" name="id" value="${u.id}">
                 <button type="submit" class="danger">Delete</button>
               </form>`}</td>
        </tr>`).join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex">
<title>Users — BOSS</title>
<link rel="icon" type="image/png" href="${FALLBACK_LOGO}">
<style>
  :root{ --navy:#0F1B2D; --navy-2:#152541; --gold:#B9863E; --line:#E4E7EC;
         --text:#1B2233; --muted:#6B7280; --ok:#1E7F5C; --danger:#B3432B;
         --font:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Arial,sans-serif; }
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;background:#F5F6F8;font-family:var(--font);color:var(--text);padding:32px 16px}
  h1{font-family:Georgia,serif;font-weight:400;font-size:23px;margin:0 0 4px}
  .sub{font-size:12px;color:var(--muted);margin-bottom:22px}
  .card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:22px 20px;margin-bottom:18px}
  h2{font-size:13px;text-transform:uppercase;letter-spacing:.8px;color:var(--muted);margin:0 0 14px}
  label{display:block;font-size:12.5px;font-weight:600;margin:0 0 6px}
  input{width:100%;padding:11px 13px;font-size:15px;font-family:inherit;border:1px solid var(--line);
        border-radius:9px;margin-bottom:14px}
  input:focus{outline:none;border-color:var(--gold);box-shadow:0 0 0 3px rgba(185,134,62,.16)}
  button{padding:11px 18px;font-family:inherit;font-size:14px;font-weight:600;color:#fff;
         background:var(--navy);border:1px solid var(--navy);border-radius:9px;cursor:pointer}
  button:hover{background:var(--navy-2)}
  table{width:100%;border-collapse:collapse;font-size:13.5px}
  th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--muted);
     padding:0 0 8px;border-bottom:1px solid var(--line)}
  td{padding:10px 0;border-bottom:1px solid var(--line)}
  .wrap{max-width:820px;margin:0 auto}
  td:first-child{word-break:break-all;padding-right:14px}
  .role{color:var(--muted);width:150px}
  .when{color:var(--muted);width:135px}
  .act{width:84px;text-align:right}
  .act form{margin:0}
  button.danger{padding:5px 10px;font-size:12px;font-weight:600;color:var(--danger);background:#fff;
    border:1px solid rgba(179,67,43,.35);border-radius:7px;cursor:pointer}
  button.danger:hover{background:rgba(179,67,43,.08)}
  .pw{width:150px}
  .pw code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;
    background:rgba(185,134,62,.12);border:1px solid rgba(185,134,62,.3);border-radius:6px;padding:2px 6px}
  .muted{color:var(--muted);font-size:12px}
  .sub2{color:var(--muted);font-size:11px;margin-top:2px}
  .tag{font-size:10px;text-transform:uppercase;letter-spacing:.5px;color:var(--gold);margin-left:4px}
  tr.off td{opacity:.55}
  .note{font-size:12px;color:var(--muted);margin-top:12px;line-height:1.5}
  .msg{padding:10px 12px;border-radius:9px;font-size:13px;margin-bottom:16px}
  .msg.ok{color:var(--ok);background:rgba(30,127,92,.08);border:1px solid rgba(30,127,92,.25)}
  .msg.bad{color:var(--danger);background:rgba(179,67,43,.08);border:1px solid rgba(179,67,43,.25)}
  a.back{display:inline-block;margin-top:6px;font-size:13px;color:var(--navy)}
</style>
</head>
<body>
  <div class="wrap">
    <h1>Users</h1>
    <div class="sub">Who can sign in to the CRM</div>
    ${added ? `<div class="msg ok">Added ${esc(added)}.</div>` : ''}
    ${removed ? `<div class="msg ok">Deleted ${esc(removed)}. They can no longer sign in.</div>` : ''}
    ${error ? `<div class="msg bad">${esc(error)}</div>` : ''}
    <div class="card">
      <h2>Adding somebody</h2>
      <p>An account is made by adding the person in <b>BOSS &rsaquo; Team Members</b>. Doing it there creates
      their sign-in at the same time, sends them their password, and files their role, branch, reporting line
      and access against the same record &mdash; which is the point: a person and their account are one thing,
      and making them in two places is how the two drift apart.</p>
      <p><a class="btn" href="/">Open BOSS</a></p>
      <p class="hint">A system with nobody in it yet is the one exception, and it has its own way in:
      <code>npm run user -- add you@firm.in &lt;password&gt;</code> from the server.</p>
    </div>
    <div class="card">
      <h2>Existing</h2>
      <table>
        <tr><th>Email</th><th>Role</th><th>Password</th><th>Added</th><th></th></tr>${rows}
      </table>
      <div class="note">Accounts made from the Team Members module carry the password the CRM
        generated and emailed to that person. It is shown here only until they sign in with it;
        after that, issue a new one from their profile in the CRM. An account is deactivated by
        marking the member Inactive, which also ends any session they have open.</div>
    </div>
    <a class="back" href="/">&larr; Back to the CRM</a>
  </div>
</body>
</html>`;
}

// ---------------------------------------------------------------- sign-in --
// Session cookie is "<expiry>.<hmac>" — no server-side session store to keep in
// sync, and a restart doesn't sign everyone out as long as CRM_SESSION_SECRET
// is set in the environment.
function sign(value) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(String(value)).digest('hex');
}
/* The signature also covers a fingerprint of the account's password hash, so
   a new password — chosen, reset or issued by an admin — ends every session
   signed with the old one, including a cookie somebody copied. */
function passwordStamp(userId) {
  const u = findUserById.get(Number(userId));
  return crypto.createHash('sha256').update(String((u && u.password_hash) || '')).digest('hex').slice(0, 16);
}
function issueToken(userId) {
  const exp = Date.now() + SESSION_MAX_AGE_MS;
  return `${userId}.${exp}.${sign(userId + '.' + exp + '.' + passwordStamp(userId))}`;
}
// After a person changes their own password, the session they are using is
// signed again so it is the one that survives.
function renewSessionCookie(req, res, userId) {
  res.cookie(COOKIE, issueToken(userId), {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure || req.get('x-forwarded-proto') === 'https',
    maxAge: SESSION_MAX_AGE_MS,
    path: '/',
  });
}
function userIdFromToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [id, exp, sig] = token.split('.');
  if (!id || !exp || !sig || !/^\d+$/.test(id) || !/^\d+$/.test(exp)) return null;
  if (Number(exp) < Date.now()) return null;
  const expected = Buffer.from(sign(id + '.' + exp + '.' + passwordStamp(id)));
  const given = Buffer.from(sig);
  // Fixed-length compare: timingSafeEqual throws on a length mismatch.
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  return Number(id);
}
function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1 && part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1));
  }
  return null;
}
function signedInUser(req) {
  const id = userIdFromToken(readCookie(req, COOKIE));
  const user = id ? findUserById.get(id) : undefined;
  // Deactivating somebody in the CRM ends the session they already have, at
  // their next request, rather than whenever the cookie happens to expire.
  if (user && user.active === 0) return undefined;
  return user;
}
function isSignedIn(req) {
  return !!signedInUser(req);
}

// Slow down password guessing. In-memory and per-process, which is all this
// single-process deployment needs.
const attempts = new Map();
const MAX_ATTEMPTS = 8, ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
function tooManyAttempts(ip) {
  const rec = attempts.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.first > ATTEMPT_WINDOW_MS) { attempts.delete(ip); return false; }
  return rec.count >= MAX_ATTEMPTS;
}
function noteFailure(ip) {
  const rec = attempts.get(ip);
  if (!rec || Date.now() - rec.first > ATTEMPT_WINDOW_MS) attempts.set(ip, { count: 1, first: Date.now() });
  else rec.count++;
}

// Only ever redirect back to a path on this site, never to an absolute URL
// somebody appended to the query string.
function safeNext(value) {
  return typeof value === 'string' && /^\/(?!\/)/.test(value) ? value : '/';
}

// The CRM keeps its own company branding in the "config" key; reuse whatever
// logo and name have been set there so the door matches the building.
// The mark the door shows before anybody has saved company settings —
// the firm's own, the same drawing the application ships with, rather
// than the generic monogram that used to stand here. Once a logo is set
// in Setup it comes from the data file like everything else in
// branding(), and this is never reached.
const FALLBACK_LOGO = 'data:image/png;base64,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';
// The Finowise build's name for the same fallback.
const DEFAULT_LOGO = FALLBACK_LOGO;
const PREVIOUS_SHIPPED_LOGO_SIG = 'iVBORw0KGgoAAAANSUhEUgAAAlgAAAH7CAYAAAAQBuEBAAEAAElEQVR42ux9d6BlVXX+t/Y+5bb3pjN0UBBwBCwggm3ECoLdIZbYFY0tlp8aEw0h1RSNUWMS';

function branding() {
  const fallback = { name: 'BOSS', tagline: 'Wealth Management', logo: null };
  try {
    const company = (JSON.parse(store.config || '{}').company) || {};
    return {
      name: company.name || fallback.name,
      tagline: company.tagline || fallback.tagline,
      logo: company.logoDataUrl || company.logoUrl || null,
    };
  } catch (e) { return fallback; }
}

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* The address of the other platform, from this one: partner.x <-> one.x. */
function platformAddress(req, want) {
  const env = want === 'partner' ? process.env.CRM_PARTNER_URL : process.env.CRM_COMPANY_URL;
  if (env) return env;
  const host = String(req.headers.host || '').replace(/^(partner|one)\./i, '');
  return 'https://' + (want === 'partner' ? 'partner.' : 'one.') + host;
}
function loginPage({ error = null, next = '/', email = '', platform = 'combined' } = {}) {
  const b = branding();
  const mark = `<img class="logo-img" src="${esc(b.logo || FALLBACK_LOGO)}" alt="${esc(b.name)}">`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex">
<title>Sign in — ${esc(b.name)}</title>
<link rel="icon" href="${esc(b.logo || FALLBACK_LOGO)}">
<style>
  :root{
    --navy:#0F1B2D; --navy-2:#152541; --gold:#B9863E; --gold-light:#E8D3AE;
    --card:#FFFFFF; --line:#E4E7EC; --text:#1B2233; --muted:#6B7280; --danger:#B3432B;
    --font:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Arial,sans-serif;
  }
  *{box-sizing:border-box}
  body{
    margin:0; min-height:100vh; font-family:var(--font); color:var(--text);
    background:
      radial-gradient(900px 480px at 50% -10%, rgba(185,134,62,.22), transparent 70%),
      linear-gradient(165deg, var(--navy) 0%, var(--navy-2) 55%, #0B1524 100%);
    display:flex; align-items:center; justify-content:center;
    padding:32px 16px;
  }
  .wrap{width:100%; max-width:400px}
  .card{
    background:var(--card); border-radius:14px; padding:36px 30px 28px;
    box-shadow:0 24px 60px rgba(0,0,0,.38), 0 2px 6px rgba(0,0,0,.2);
  }
  /* The mark is the whole of the masthead now — no wordmark under it, no
     tagline — so it carries the card on its own and is sized to. */
  .mark{display:flex; justify-content:center; margin-bottom:4px}
  .logo-img{max-height:128px; max-width:300px; width:auto; display:block}
  .rule{height:1px; background:var(--line); margin:24px 0 22px}
  .platform{text-align:center; margin-top:10px; font-size:12px; font-weight:700; letter-spacing:1.4px;
    text-transform:uppercase; color:var(--gold)}
  label{display:block; font-size:12.5px; font-weight:600; margin-bottom:7px; letter-spacing:.2px}
  input[type=password], input[type=email]{
    width:100%; padding:12px 13px; font-size:15px; font-family:inherit; color:var(--text);
    border:1px solid var(--line); border-radius:9px; background:#fff; transition:border-color .15s, box-shadow .15s;
  }
  input[type=password]:focus, input[type=email]:focus{
    outline:none; border-color:var(--gold); box-shadow:0 0 0 3px rgba(185,134,62,.16);
  }
  button{
    width:100%; margin-top:18px; padding:12px 16px; font-family:inherit;
    font-size:14.5px; font-weight:600; letter-spacing:.3px; color:#fff; cursor:pointer;
    background:var(--navy); border:1px solid var(--navy); border-radius:9px;
    transition:background .15s, transform .05s;
  }
  button:hover{background:var(--navy-2)}
  button:active{transform:translateY(1px)}
  .error{
    margin:0 0 18px; padding:11px 13px; border-radius:9px; font-size:13px;
    color:var(--danger); background:rgba(179,67,43,.08); border:1px solid rgba(179,67,43,.25);
  }
  .foot{
    text-align:center; margin-top:22px; font-size:11.5px; color:rgba(255,255,255,.45);
    letter-spacing:.2px;
  }
  @media (max-width:420px){ .card{padding:30px 22px 24px}
    .logo-img{max-height:96px; max-width:220px} }
</style>
</head>
<body>
  <div class="wrap">
    <form class="card" method="POST" action="/login">
      <input type="hidden" name="next" value="${esc(next)}">
      <div class="mark">${mark}</div>
      <!-- Only the logo: no platform name under it (FreedomLifex, 28-11-2026). -->
      <div class="rule"></div>
      ${error ? `<p class="error">${esc(error)}</p>` : ''}
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="username"
             autofocus required value="${esc(email)}" placeholder="you@company.com">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password"
             required placeholder="Enter password">
      <button type="submit">Sign in</button>
    </form>
    <div class="foot">Authorised access only</div>
  </div>
  <!-- The data BOSS kept in this browser to open quickly is wiped by Sign out (signOut in the page), and
       by another person signing in here. An expired session (7 days) no longer wipes it (09-12-2026):
       that made everybody download everything again once a week. -->
</body>
</html>`;
}

app.get('/login', (req, res) => {
  if (isSignedIn(req)) return res.redirect(safeNext(req.query.next));
  const page = loginPage({ next: safeNext(req.query.next), platform: platformOf(req) });
  const done = req.query.done === 'reset'
    ? page.replace('<div class="rule"></div>', '<div class="rule"></div><p class="error" style="color:var(--ok,#047857);background:rgba(4,120,87,.08);border-color:rgba(4,120,87,.25)">Your password is set. Sign in with it.</p>')
    : page;
  res.type('html').set('Cache-Control', 'no-store').send(done);
});

/* ---------------------------------------------------------------------
   PASSWORDS — CHOSEN BY THE PERSON, NEVER READABLE BY ANYBODY

   Stored as a salted scrypt hash (hashPassword), which is what bcrypt is
   for and needs nothing compiled at install time. Nobody, admin included,
   can read one: an issued password is emailed once and must be replaced at
   the next sign-in; an admin who needs somebody back in sends a reset link.
   --------------------------------------------------------------------- */
function passwordFormPage({ title, intro, action, hidden = {}, error = null, withCurrent = false }) {
  const page = loginPage({});
  const hiddenHtml = Object.entries(hidden).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  const form = `<form class="card" method="POST" action="${esc(action)}" autocomplete="off">
      ${hiddenHtml}
      <div class="rule"></div>
      <h2 style="margin:0 0 6px;font-size:18px">${esc(title)}</h2>
      <p style="margin:0 0 14px;font-size:13px;opacity:.85">${esc(intro)}</p>
      ${error ? `<p class="error">${esc(error)}</p>` : ''}
      ${withCurrent ? `<label for="current">Current password</label>
      <input id="current" name="current" type="password" autocomplete="current-password" required>` : ''}
      <label for="password">New password</label>
      <input id="password" name="password" type="password" autocomplete="new-password" required minlength="8">
      <label for="confirm">Confirm new password</label>
      <input id="confirm" name="confirm" type="password" autocomplete="new-password" required minlength="8">
      <p style="margin:8px 0 0;font-size:12px;opacity:.75">At least 8 characters, with capital and small letters, a number and a symbol.</p>
      <button type="submit">Set password</button>
    </form>`;
  return page.replace(/<form class="card"[\s\S]*?<\/form>/, form);
}
function checkNewPassword(body) {
  const p = String((body || {}).password || ''), c = String((body || {}).confirm || '');
  if (p !== c) return 'The two passwords do not match.';
  return passwordProblem(p);
}

// After signing in with an issued password: choose your own.
app.get('/set-password', (req, res) => {
  const u = signedInUser(req);
  if (!u) return res.redirect('/login');
  res.type('html').set('Cache-Control', 'no-store').send(passwordFormPage({ title: 'Choose your password',
    intro: 'You signed in with a password that was issued to you. Choose your own now — nobody else, admins included, will be able to see it.',
    action: '/set-password', hidden: { next: safeNext(req.query.next) } }));
});
app.post('/set-password', (req, res) => {
  const u = signedInUser(req);
  if (!u) return res.redirect('/login');
  const next = safeNext((req.body || {}).next);
  res.set('Cache-Control', 'no-store');
  const wrong = checkNewPassword(req.body);
  if (wrong) return res.status(400).type('html').send(passwordFormPage({ title: 'Choose your password', error: wrong,
    intro: 'You signed in with a password that was issued to you. Choose your own now.', action: '/set-password', hidden: { next } }));
  if (passwordMatches(String(req.body.password), u.password_hash))
    return res.status(400).type('html').send(passwordFormPage({ title: 'Choose your password', error: 'Choose a password different from the one you were issued.',
      intro: 'You signed in with a password that was issued to you. Choose your own now.', action: '/set-password', hidden: { next } }));
  setOwnPassword.run(hashPassword(String(req.body.password)), u.id);
  renewSessionCookie(req, res, u.id);
  res.redirect(next);
});

// From the profile: change it, knowing the current one.
app.post('/api/me/password', checkApiKey, (req, res) => {
  const u = signedInUser(req);
  res.set('Cache-Control', 'no-store');
  if (!u) return res.status(401).json({ ok: false, message: 'Sign in again first.' });
  const ip = req.ip || 'unknown';
  if (tooManyAttempts(ip)) return res.status(429).json({ ok: false, message: 'Too many attempts. Wait a few minutes and try again.' });
  const body = req.body || {};
  if (!u.must_change && !passwordMatches(String(body.current || ''), u.password_hash)) {
    noteFailure(ip);
    return res.status(400).json({ ok: false, message: 'Your current password is not right.' });
  }
  const wrong = checkNewPassword(body);
  if (wrong) return res.status(400).json({ ok: false, message: wrong });
  if (passwordMatches(String(body.password), u.password_hash)) return res.status(400).json({ ok: false, message: 'The new password is the same as the current one.' });
  setOwnPassword.run(hashPassword(String(body.password)), u.id);
  renewSessionCookie(req, res, u.id);
  attempts.delete(ip);
  res.json({ ok: true, account: accountJson(findUserById.get(u.id)) });
});

// An admin sends somebody a link to choose a new password. Only the link's
// hash is kept, it works once, and it stops working after a day.
app.post('/api/users/:memberId/reset', checkApiKey, requireApiAdmin, (req, res) => {
  const user = findUserByMember.get(String(req.params.memberId || ''));
  res.set('Cache-Control', 'no-store');
  if (!user) return res.status(404).json({ ok: false, message: 'That team member has no sign-in account yet.' });
  if (user.active === 0) return res.status(409).json({ ok: false, message: 'That account is deactivated.' });
  const token = crypto.randomBytes(32).toString('base64url');
  const link = originOf(req) + '/reset-password?token=' + encodeURIComponent(token);
  const firm = branding().name;
  sendMail({
    to: user.email, channel: 'internal',
    subject: 'Set a new password for ' + firm,
    body: 'Hello,\n\nAn administrator has asked for you to set a new password for your ' + firm + ' account (' + user.email + ').\n\n'
      + 'Choose it here — the link works once, within 24 hours:\n\n    ' + link
      + '\n\nUntil you do, the password you have now still works. If you did not expect this, tell an administrator.',
  }, null, (status, json) => {
    if (!(status === 200 && json && json.ok))
      return res.status(503).json({ ok: false, message: 'The link could not be emailed (' + ((json && json.message) || 'the mail server refused it')
        + '). Check the email connector, or issue a temporary password instead.' });
    setResetToken.run(resetHash(token), Date.now() + RESET_TTL_MS, user.id);
    res.json({ ok: true, emailed: user.email, account: accountJson(findUserById.get(user.id)) });
  });
});

function resetUserFor(token) {
  if (!token) return null;
  const u = findUserByReset.get(resetHash(token));
  return u && u.reset_expires > Date.now() && u.active !== 0 ? u : null;
}
app.get('/reset-password', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const token = String(req.query.token || '');
  if (!resetUserFor(token)) return res.status(410).type('html').send(loginPage({ platform: platformOf(req), error: 'That reset link has expired or has already been used. Ask an administrator for a new one.' }));
  res.type('html').send(passwordFormPage({ title: 'Choose a new password', action: '/reset-password', hidden: { token },
    intro: 'Choose the password you will sign in with. Nobody else, admins included, will be able to see it.' }));
});
app.post('/reset-password', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const token = String((req.body || {}).token || '');
  const u = resetUserFor(token);
  if (!u) return res.status(410).type('html').send(loginPage({ platform: platformOf(req), error: 'That reset link has expired or has already been used. Ask an administrator for a new one.' }));
  const wrong = checkNewPassword(req.body);
  if (wrong) return res.status(400).type('html').send(passwordFormPage({ title: 'Choose a new password', action: '/reset-password', hidden: { token }, error: wrong,
    intro: 'Choose the password you will sign in with.' }));
  setOwnPassword.run(hashPassword(String(req.body.password)), u.id);
  res.redirect('/login?done=reset');
});

app.post('/login', (req, res) => {
  const next = safeNext((req.body || {}).next);
  const ip = req.ip || 'unknown';
  res.set('Cache-Control', 'no-store');

  if (tooManyAttempts(ip)) {
    return res.status(429).type('html')
      .send(loginPage({ platform: platformOf(req), error: 'Too many attempts. Wait a few minutes and try again.', next,
                       email: String((req.body || {}).email || '').trim() }));
  }
  const email = String((req.body || {}).email || '').trim();
  const password = String((req.body || {}).password || '');
  const user = findUserByEmail.get(email);
  // A member who has been deactivated in the CRM cannot sign in. Same message
  // as a wrong password, so the page still says nothing about who exists.
  if (user && user.active === 0) {
    noteFailure(ip);
    return res.status(401).type('html')
      .send(loginPage({ platform: platformOf(req), error: 'That email and password do not match.', next, email }));
  }
  // One message for both cases, so this cannot be used to discover which emails exist.
  if (!user || !passwordMatches(password, user.password_hash)) {
    noteFailure(ip);
    return res.status(401).type('html')
      .send(loginPage({ platform: platformOf(req), error: 'That email and password do not match.', next, email }));
  }
  attempts.delete(ip);
  /* Partners sign in on the partner platform, employees on the company
     platform (access.js). The password was right, so saying where to go
     gives nothing away. */
  {
    const platform = platformOf(req);
    if (!access.mayUsePlatform(access.principal(user), platform)) {
      return res.status(403).type('html').send(loginPage({ next, email, platform,
        error: platform === 'partner'
          ? 'This is the Partner Platform. Company staff sign in at ' + platformAddress(req, 'company') + '.'
          : 'This is the Company Platform. Partners sign in at ' + platformAddress(req, 'partner') + '.' }));
    }
  }
  if (user.two_factor) {
    // The password was right; the session waits for the emailed code.
    const ch = newOtpChallenge(user, 'login', next);
    return sendOtp(ch, (err) => {
      if (err) {
        otpChallenges.delete(ch.id);
        return res.status(503).type('html').send(loginPage({ platform: platformOf(req), next, email,
          error: 'Your account uses two-step sign-in, but the code could not be emailed (' + err
            + '). Ask an administrator to check the email connector.' }));
      }
      res.cookie(OTP_COOKIE, ch.id, { httpOnly: true, sameSite: 'lax', path: '/login',
        secure: req.secure || req.get('x-forwarded-proto') === 'https', maxAge: OTP_TTL_MS * 2 });
      res.redirect('/login/otp');
    });
  }
  completeSignIn(req, res, user, next);
});

function completeSignIn(req, res, user, next) {
  // They have used the password they were sent, so the copy an admin could
  // read is deleted. Anyone who needs to give them one again issues a new one.
  noteUserLogin.run(user.id);
  noteLoginAlert(req, user);
  res.cookie(COOKIE, issueToken(user.id), {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure || req.get('x-forwarded-proto') === 'https',
    maxAge: SESSION_MAX_AGE_MS,
    path: '/',
  });
  // A password somebody else issued is replaced before anything else.
  const fresh = findUserById.get(user.id);
  if (fresh && fresh.must_change) return res.redirect('/set-password?next=' + encodeURIComponent(next));
  res.redirect(next);
}

/* ---------------------------------------------------------------------
   TWO-STEP SIGN-IN

   An account with two_factor on is not signed in by its password alone:
   a six-digit code is emailed to the account's own address and the
   session is issued only once it is typed. The code is random
   (crypto.randomInt), kept only as a keyed hash, good for five minutes
   and for five wrong tries, and can be sent again up to three times, no
   sooner than thirty seconds apart. Challenges live in memory: a restart
   in the middle of one simply means signing in again.

   Turning it on, and off, takes a code too, so a session left open on
   somebody's desk cannot quietly switch it off, and nobody can turn it
   on with an address that never receives mail and lock themselves out.
   If the mailbox is lost, an administrator on the server runs
     npm run user -- 2fa someone@company.com off
   --------------------------------------------------------------------- */
const OTP_COOKIE = 'finowise_otp';
const OTP_TTL_MS = 5 * 60 * 1000, OTP_MAX_TRIES = 5, OTP_RESEND_GAP_MS = 30 * 1000, OTP_MAX_RESENDS = 3;
const otpChallenges = new Map();
function otpHash(id, code) { return sign('otp.' + id + '.' + code); }
function newOtpChallenge(user, purpose, next) {
  for (const [k, c] of otpChallenges) if (c.expires < Date.now() - OTP_TTL_MS) otpChallenges.delete(k);
  // One pending challenge per account and purpose: a new one replaces the old.
  for (const [k, c] of otpChallenges) if (c.userId === user.id && c.purpose === purpose) otpChallenges.delete(k);
  const ch = { id: crypto.randomBytes(24).toString('hex'), userId: user.id, email: user.email, purpose,
    next: next || '/', tries: 0, resends: 0, sentAt: 0, expires: 0, hash: '' };
  otpChallenges.set(ch.id, ch);
  return ch;
}
function maskEmail(email) {
  const [name, domain] = String(email || '').split('@');
  if (!domain) return email;
  return name.slice(0, 2) + '*'.repeat(Math.max(1, name.length - 2)) + '@' + domain;
}
function sendOtp(ch, cb) {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  ch.hash = otpHash(ch.id, code);
  ch.sentAt = Date.now();
  ch.expires = Date.now() + OTP_TTL_MS;
  ch.tries = 0;
  const what = ch.purpose === 'login' ? 'sign in to'
    : ch.purpose === 'enable' ? 'turn on two-step sign-in for' : 'turn off two-step sign-in for';
  const firm = branding().name;
  sendMail({
    to: ch.email, channel: 'internal',
    subject: code + ' is your ' + firm + ' verification code',
    body: 'Your verification code to ' + what + ' your ' + firm + ' account is:\n\n    ' + code
      + '\n\nIt expires in 5 minutes. Nobody from the firm will ever ask you for it.\n\n'
      + 'If you did not just try to do this, someone may know your password: change it, and tell an administrator.',
  }, null, (status, json) => {
    if (status === 200 && json && json.ok) return cb(null);
    cb((json && json.message) || 'the mail server refused it');
  });
}
// null when the code is right; otherwise why not. A wrong try is counted.
function checkOtp(ch, code) {
  if (!ch || ch.expires < Date.now()) return 'expired';
  if (ch.tries >= OTP_MAX_TRIES) return 'locked';
  const given = Buffer.from(otpHash(ch.id, String(code || '').replace(/\s/g, '')));
  const want = Buffer.from(ch.hash);
  if (given.length === want.length && crypto.timingSafeEqual(given, want)) return null;
  ch.tries++;
  return ch.tries >= OTP_MAX_TRIES ? 'locked' : 'wrong';
}
function resendProblem(ch) {
  if (ch.resends >= OTP_MAX_RESENDS) return 'The code has been sent ' + (OTP_MAX_RESENDS + 1) + ' times already. Start again.';
  const wait = Math.ceil((ch.sentAt + OTP_RESEND_GAP_MS - Date.now()) / 1000);
  if (wait > 0) return 'Wait ' + wait + ' more second' + (wait === 1 ? '' : 's') + ' before asking for another code.';
  return null;
}

/* A sign-in is told to the person it belongs to, inside BOSS, when they
   have asked for desktop notifications: every tab they have open hears
   it, and a sign-in they did not make is something they find out about
   at once rather than never. */
function noteLoginAlert(req, user) {
  if (!user || !user.member_id) return;
  try {
    const team = JSON.parse(store.team || '[]');
    const member = Array.isArray(team) ? team.find((t) => t && t.id === user.member_id) : null;
    if (!member || !member.desktopNotifEnabled) return;
    const list = JSON.parse(store.notifications || '[]');
    if (!Array.isArray(list)) return;
    const ua = String(req.get('user-agent') || '');
    const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox'
      : /Safari\//.test(ua) ? 'Safari' : 'a browser';
    const now = new Date();
    list.push({ id: 'NTF-' + crypto.randomBytes(6).toString('hex'), at: now.toISOString(), userId: member.id,
      title: 'New sign-in to your account',
      body: 'Signed in from ' + browser + ' (' + (req.ip || 'unknown address') + ') at '
        + now.toISOString().slice(0, 16).replace('T', ' ') + ' UTC. If this was not you, change your password now.',
      view: 'profile', arg: '', kind: 'login-alert', by: member.id });
    store.notifications = JSON.stringify(list);
    writeToDisk();
    publishChange(['notifications'], 'server');
  } catch (e) { /* an alert that cannot be written must not stop the sign-in */ }
}

function otpPage({ ch, error = null, info = null }) {
  const page = loginPage({ next: ch.next });
  const form = `<form class="card" method="POST" action="/login/otp">
      <div class="rule" style="margin-top:0"></div>
      <h2 style="margin:0 0 6px;font-size:18px">Enter your sign-in code</h2>
      <p style="margin:0 0 18px;font-size:13px;color:var(--muted)">We emailed a 6-digit code to
        <b>${esc(maskEmail(ch.email))}</b>. It expires in 5 minutes.</p>
      ${error ? `<p class="error">${esc(error)}</p>` : ''}
      ${info ? `<p class="error" style="color:#166534;background:rgba(22,101,52,.08);border-color:rgba(22,101,52,.25)">${esc(info)}</p>` : ''}
      <label for="code">Code</label>
      <input id="code" name="code" type="password" inputmode="numeric" autocomplete="one-time-code"
             maxlength="6" pattern="[0-9]{6}" autofocus required placeholder="123456"
             style="width:100%;padding:12px 13px;font-size:18px;letter-spacing:6px;border:1px solid var(--line);border-radius:9px">
      <button type="submit">Verify and sign in</button>
      <button type="submit" formaction="/login/otp/resend" formnovalidate
        style="background:#fff;color:var(--navy);margin-top:10px">Send a new code</button>
      <p style="margin:16px 0 0;font-size:12.5px;text-align:center"><a href="/login">Use a different account</a></p>
    </form>`;
  return page.replace(/<form class="card"[\s\S]*?<\/form>/, () => form);
}
function otpChallengeOf(req) {
  const ch = otpChallenges.get(readCookie(req, OTP_COOKIE) || '');
  return ch && ch.purpose === 'login' ? ch : null;
}
function otpRestart(res, why) {
  res.clearCookie(OTP_COOKIE, { path: '/login' });
  return res.status(401).type('html').send(loginPage({ platform: platformOf(res.req), error: why }));
}
app.get('/login/otp', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ch = otpChallengeOf(req);
  if (!ch || ch.expires < Date.now()) return otpRestart(res, 'That sign-in has expired. Sign in again to get a new code.');
  res.type('html').send(otpPage({ ch }));
});
app.post('/login/otp', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ip = req.ip || 'unknown';
  const ch = otpChallengeOf(req);
  if (!ch) return otpRestart(res, 'That sign-in has expired. Sign in again to get a new code.');
  const why = checkOtp(ch, (req.body || {}).code);
  if (why === 'expired') { otpChallenges.delete(ch.id); return otpRestart(res, 'That code has expired. Sign in again to get a new one.'); }
  if (why === 'locked') { otpChallenges.delete(ch.id); noteFailure(ip); return otpRestart(res, 'Too many wrong codes. Sign in again to get a new one.'); }
  if (why) {
    noteFailure(ip);
    return res.status(401).type('html').send(otpPage({ ch,
      error: 'That code is not right. ' + (OTP_MAX_TRIES - ch.tries) + ' tr' + (OTP_MAX_TRIES - ch.tries === 1 ? 'y' : 'ies') + ' left.' }));
  }
  otpChallenges.delete(ch.id);
  const user = findUserById.get(ch.userId);
  if (!user || user.active === 0) return otpRestart(res, 'That email and password do not match.');
  res.clearCookie(OTP_COOKIE, { path: '/login' });
  completeSignIn(req, res, user, ch.next);
});
app.post('/login/otp/resend', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const ch = otpChallengeOf(req);
  if (!ch) return otpRestart(res, 'That sign-in has expired. Sign in again to get a new code.');
  const wait = resendProblem(ch);
  if (wait) return res.status(429).type('html').send(otpPage({ ch, error: wait }));
  ch.resends++;
  sendOtp(ch, (err) => {
    if (err) return res.status(503).type('html').send(otpPage({ ch, error: 'The new code could not be emailed: ' + err }));
    res.type('html').send(otpPage({ ch, info: 'A new code is on its way. Only the newest code works.' }));
  });
});

app.post('/logout', (req, res) => { res.clearCookie(COOKIE, { path: '/' }); res.redirect('/login'); });
app.get('/logout',  (req, res) => { res.clearCookie(COOKIE, { path: '/' }); res.redirect('/login'); });

// Everything below this line needs a session. /api/health stays open so the
// deploy script can tell a release apart from a broken one without a password.
//
// (the users routes sit after this gate, so they are signed in by the time
// they are reached, and the admin check below is the only extra condition)
// A client with a form link has no account and should not need one. The page
// itself, and the three endpoints it uses, are open; every one of them checks
// the token and serves nothing beyond what that token names. /config.js is
// open too, and simply hands out nothing when nobody is signed in.
const PUBLIC_DIR = path.join(__dirname, 'public');
function isPublicCodeFile(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  if (!/\.(js|css)$/.test(req.path) || req.path.startsWith('/api/')) return false;
  const file = path.resolve(PUBLIC_DIR, '.' + decodeURIComponent(req.path));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return false;
  try { return fs.statSync(file).isFile(); } catch (e) { return false; }
}
const PUBLIC_ASSET = /^\/(?:[\w-]+\.js|review\/[\w-]+\.(?:js|css)|lib\/[\w-]+\/[\w.-]+\.js)$/;
function isClientLinkRequest(req) {
  if (req.path.startsWith('/api/public/')) return true;
  /* Webinars (webinars.js): the provider's signed webhook, and a participant's
     emailed join link, which carries its own registration key. */
  if (req.method === 'POST' && req.path === '/api/integrations/webinar-gg/webhook') return true;
  if (req.method === 'GET' && req.path === '/w/join' && req.query.r && req.query.k) return true;
  // A partner prospect's registration form. The page holds nothing; what it
  // shows comes from /api/public/pps-form, on the token in its address.
  if (req.method === 'GET' && req.path === '/partner-form' && req.query.pf) return true;
  // The empanelment form is on its token, like the one above.
  if (req.method === 'GET' && req.path === '/empanelment' && req.query.t) return true;
  if (req.path === '/config.js') return true;
  /* The page's own scripts and styles are code, not data, and a client's
     form page needs them as much as the CRM does: left behind the sign-in
     they came back as the login page, multi-asset.js never ran, and the
     form died on "maLoadRows is not defined". index.html and every store
     stay behind the sign-in. */
  if (isPublicCodeFile(req)) return true;
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return false;
  const token = req.query.doc || req.query.support;
  return !!(token && publicScope(String(token)));
}
/* WHAT IS LIVE, readable without signing in: one line written by the
   server's auto-deployer (deploy/boss-finowise/autodeploy.sh) — "LIVE
   <commit>", or "ROLLED BACK to <commit> — <commit> failed". It names a
   commit and nothing else, so whoever pushed a deploy can see whether it
   took. Read before the sign-in gate on purpose. */
const DEPLOY_STATUS_FILE = process.env.CRM_DEPLOY_STATUS
  || path.join(path.dirname(path.dirname(path.resolve(DB_FILE))), 'deploy-status.txt');
app.get('/deploy-status.txt', (req, res) => {
  res.type('text/plain').set('Cache-Control', 'no-store');
  fs.readFile(DEPLOY_STATUS_FILE, 'utf8', (err, txt) => {
    if (err) return res.send('no auto-deploy has run on this server yet\n');
    res.send(String(txt).split('\n')[0].slice(0, 300) + '\n');
  });
});

/* SIGNED IN WITH A PASSWORD SOMEBODY ELSE ISSUED: choose your own first.
   Only the page that does that, signing out, and the code files are open
   until then; any other page goes there, and the data says why it refuses. */
const MUST_CHANGE_OPEN = new Set(['/set-password', '/logout', '/api/health', '/api/me/password', '/api/account/password', '/config.js', '/sw.js', '/deploy-status.txt']);
app.use((req, res, next) => {
  const u = signedInUser(req);
  if (!u || !u.must_change || MUST_CHANGE_OPEN.has(req.path) || isPublicCodeFile(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(403).json({ error: 'Choose your own password first.', mustChangePassword: true });
  res.redirect('/set-password?next=' + encodeURIComponent(req.originalUrl));
});
app.use((req, res, next) => {
  if (isSignedIn(req) || req.path === '/api/health' || req.path === '/api/load-stats') return next();
  // A reset link is for somebody who cannot sign in.
  if (req.path === '/reset-password') return next();
  // The service worker script carries no data; a browser fetches it without
  // being asked to sign in again, and it is what shows a push.
  if (req.path === '/sw.js') return next();
  // The app's own code — multi-asset.js, client-merge.js, the review report's
  // script and stylesheet, the PDF and zip readers — is code, not data. A
  // client opening the form link they were sent is not signed in, and when
  // these answered with the sign-in page instead, the page that needs them
  // stopped dead ("maLoadRows is not defined"). Scripts and stylesheets only,
  // and only files that are really in public/.
  if (isPublicCodeFile(req)) return next();
  if (isClientLinkRequest(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'not signed in' });
  res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
});

// Minimal shared-secret gate. Real per-user authentication is a separate, larger
// project (see README.md) — this only stops the API being wide open to anyone
// who finds the URL.
// Compares two secrets in constant time, so the answer's timing says nothing
// about how much of a guess was right.
function sameSecret(given, want) {
  const a = crypto.createHash('sha256').update(String(given == null ? '' : given)).digest();
  const b = crypto.createHash('sha256').update(String(want == null ? '' : want)).digest();
  return crypto.timingSafeEqual(a, b) && String(given) === String(want);
}
function checkApiKey(req, res, next) {
  if (!API_KEY) return next(); // no key configured — open access, fine for local/dev use only, see README
  const provided = req.get('X-API-Key');
  if (!sameSecret(provided, API_KEY)) return res.status(401).json({ error: 'Invalid or missing X-API-Key header' });
  next();
}

/* Partners and their staff, and everybody else, are decided by one policy here
   (access.js). Upstream keeps the partner half in partner-access.js; the names
   it uses are kept so its code reads the same. */
const partnerAccess = access;
function partnerSideOf(user) {
  if (!user) return null;
  const p = access.principal(user);
  return p && access.isPartnerSide(p) ? p : null;
}
/* Who the signed-in person is, as the server treats them, so the page draws the platform it is on. */
function accessSummary(user, req) {
  if (!user) return null;
  return access.summary(access.principal(user), platformOf(req));
}
/* THE WRITE LOG — who changed which records, from which platform. Kept by
   the server, one JSON line per save, so it holds whatever the page does or
   does not remember to record itself: created, modified and removed ids,
   and every refused attempt. Admins read it at /api/audit/writes. */
const AUDIT_FILE = process.env.CRM_AUDIT_FILE || path.join(path.dirname(DB_FILE), 'access-audit.log');
function auditDiff(beforeText, afterText, patch) {
  if (patch && patch.kind === 'rows') {
    return { changed: (patch.changes || []).map((c) => c && c.id).filter((x) => x !== undefined).slice(0, 200),
      added: (patch.adds || []).map((r) => r && r.id).filter((x) => x !== undefined).slice(0, 200),
      removed: (patch.removed || []).slice(0, 200) };
  }
  const a = parseOr(beforeText || '[]', []), b = parseOr(afterText || '[]', []);
  if (!Array.isArray(a) || !Array.isArray(b)) return { whole: true };
  const was = new Map(a.map((r) => [rowKey(r), r]));
  const now = new Map(b.map((r) => [rowKey(r), r]));
  const changed = [], added = [], removed = [];
  now.forEach((r, k) => { if (k === null) return; const w = was.get(k); if (!w) added.push(k); else if (!sameRow(w, r)) changed.push(k); });
  was.forEach((r, k) => { if (k !== null && !now.has(k)) removed.push(k); });
  return { changed: changed.slice(0, 200), added: added.slice(0, 200), removed: removed.slice(0, 200) };
}
/* Called as writeAudit(req, who, key, detail), or writeAudit(req, key, detail) when the caller has not
   worked out who is asking: then it is worked out here. */
function writeAudit(req, who, key, detail) {
  if (typeof who === 'string') { detail = key; key = who; const u = signedInUser(req); who = u ? access.principal(u) : null; }
  const d = detail || {};
  if (!d.refused && !d.whole && !(d.changed || []).length && !(d.added || []).length && !(d.removed || []).length) return;
  const line = JSON.stringify(Object.assign({
    at: new Date().toISOString(),
    by: (who && who.user && who.user.email) || (signedInUser(req) || {}).email || '',
    member: (who && who.member && who.member.id) || '',
    as: (who && who.label) || '',
    platform: platformOf(req),
    key,
  }, d));
  fs.appendFile(AUDIT_FILE, line + '\n', () => {});
}
app.get('/api/audit/writes', checkApiKey, (req, res) => {
  const u = signedInUser(req);
  if (!u || u.role !== 'admin') return res.status(403).json({ error: 'Only an admin can read the write log.' });
  fs.readFile(AUDIT_FILE, 'utf8', (err, text) => {
    const lines = err ? [] : String(text).trim().split('\n').filter(Boolean);
    const key = String(req.query.key || ''), id = String(req.query.id || ''), by = String(req.query.by || '').toLowerCase();
    const rows = [];
    for (let i = lines.length - 1; i >= 0 && rows.length < Math.min(Number(req.query.limit) || 200, 2000); i--) {
      let r; try { r = JSON.parse(lines[i]); } catch (e) { continue; }
      if (key && r.key !== key) continue;
      if (by && String(r.by || '').toLowerCase() !== by) continue;
      if (id && ![].concat(r.changed || [], r.added || [], r.removed || []).map(String).includes(id)) continue;
      rows.push(r);
    }
    res.set('Cache-Control', 'no-store').json({ rows });
  });
});
/* Who the signed-in person is, as the server will treat them. */
app.get('/api/me/access', checkApiKey, (req, res) => {
  const p = access.principal(signedInUser(req));
  res.set('Cache-Control', 'no-store').json(access.summary(p, platformOf(req)) || {});
});

/* ---------------------------------------------------------------------
   OPENING BOSS QUICKLY (18-11-2026)

   A refresh read every store one after another — 120-odd requests, each
   waiting for the one before, every byte uncompressed (nginx compresses
   pages, not JSON). On an office connection that was 13 of the 15 seconds
   it took to open. Two fixes, neither of which changes what anybody may see:

   · /api/storage-batch reads many stores in one request, each through the
     same access.filterRead as a single read;
   · JSON and the page's scripts go compressed when the browser accepts it
     (Node's own zlib: no new dependency, nothing compiled at install). */
const zlib = require('zlib');
function acceptsGzip(req) { return /\bgzip\b/.test(req.get('Accept-Encoding') || ''); }
/* Brotli (09-12-2026): Node's own, like gzip — no dependency. A fifth to a quarter smaller than gzip on
   BOSS's JSON and pages; compressed off the main thread (zlib's thread pool), so nobody waits on it. */
function acceptsBrotli(req) { return /\bbr\b/.test(req.get('Accept-Encoding') || ''); }
function brotliOpts(quality, size) {
  return { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: size || 0,
    [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT } };
}
function sendJsonFast(req, res, obj, status) {
  const body = Buffer.from(JSON.stringify(obj));
  res.status(status || 200);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Accept-Encoding');
  if (body.length >= 2048 && acceptsBrotli(req)) {
    return zlib.brotliCompress(body, brotliOpts(4, body.length), (err, br) => {
      if (err) { res.setHeader('Content-Length', body.length); return res.end(body); }
      res.setHeader('Content-Encoding', 'br'); res.setHeader('Content-Length', br.length); res.end(br);
    });
  }
  if (body.length < 2048 || !acceptsGzip(req)) { res.setHeader('Content-Length', body.length); return res.end(body); }
  zlib.gzip(body, { level: 1 }, (err, gz) => {
    if (err) { res.setHeader('Content-Length', body.length); return res.end(body); }
    res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Content-Length', gz.length); res.end(gz);
  });
}
/* SOP GUIDES — READ-ONLY VISUAL PDFs (27-11-2026)

   RIA AI answers an SOP question with its steps (sop-registry.json) and,
   where the deck's PDF is on the server, a "View Visual SOP Guide
   (Read-Only)" button. The PDF is drawn page by page onto a canvas in the
   page (pdf.js) — no browser PDF toolbar, no download or print button.

   The bytes are only ever served here, to a signed-in user (the gate above
   refuses /api/ without a session) with the API key, and only for a file
   the registry names: inline, never cached, never sniffed. They are read
   from CRM_SOP_DIR, else <data dir>/sops-pdf (beside data.json, outside
   git — deploys never touch it), else the repo's sops-pdf/. An admin adds
   or replaces a registered guide's PDF from RIA AI (PUT, ≤ 20 MB, must
   start %PDF-), into the data folder: decks that show client data never
   need to go into git. */
const SOP_REGISTRY_FILE = path.join(__dirname, 'sop-registry.json');
const SOP_DIRS = [process.env.CRM_SOP_DIR || path.join(path.dirname(DB_FILE), 'sops-pdf'), path.join(__dirname, 'sops-pdf')];
const SOP_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()&+-]{0,150}\.pdf$/;
function sopRegistry() {
  try { const r = JSON.parse(fs.readFileSync(SOP_REGISTRY_FILE, 'utf8')); return Array.isArray(r.sops) ? r : { sops: [] }; }
  catch (e) { return { sops: [] }; }
}
function sopPdfPath(file) {
  if (!SOP_FILE_RE.test(file) || file.indexOf('..') >= 0) return null;
  for (const d of SOP_DIRS) {
    const base = path.resolve(d), p = path.resolve(base, file);
    if (p.startsWith(base + path.sep) && fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return null;
}
const sopRegistered = file => sopRegistry().sops.some(s => s && s.pdfFile === file);
app.get('/api/sops/registry', checkApiKey, (req, res) => {
  const reg = sopRegistry();
  res.set('Cache-Control', 'no-store').json({ sops: reg.sops.map(s => ({
    id: s.id, title: s.title, category: s.category, docNo: s.docNo || '', date: s.date || '', owner: s.owner || '',
    keywords: s.keywords || [], aliases: s.aliases || [], sopIds: s.sopIds || [], steps: s.steps || [],
    requires: s.requires || [], excludes: s.excludes || [],
    pages: s.slides ? Math.max(0, s.slides - (s.withholdSlides || []).length) : null,
    pdfFile: s.pdfFile || '', available: !!(s.pdfFile && sopPdfPath(s.pdfFile)) })) });
});
app.get('/api/sops/pdf/:file', checkApiKey, (req, res) => {
  const file = String(req.params.file || '');
  if (!SOP_FILE_RE.test(file) || !sopRegistered(file)) return res.status(404).json({ error: 'not a registered SOP guide' });
  const p = sopPdfPath(file);
  if (!p) return res.status(404).json({ error: 'this SOP guide has no PDF yet' });
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="sop-guide.pdf"', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store, private, max-age=0', 'Pragma': 'no-cache', 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "default-src 'none'; sandbox" });
  fs.createReadStream(p).on('error', () => { if (!res.headersSent) res.status(500).end(); else res.destroy(); }).pipe(res);
});
app.put('/api/sops/pdf/:file', checkApiKey, express.raw({ type: 'application/pdf', limit: '20mb' }), (req, res) => {
  const user = signedInUser(req);
  if (!user || user.role !== 'admin') return res.status(403).json({ error: 'Only an admin can add an SOP guide.' });
  const file = String(req.params.file || '');
  if (!SOP_FILE_RE.test(file) || !sopRegistered(file)) return res.status(404).json({ error: 'not a registered SOP guide' });
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length < 100 || buf.slice(0, 5).toString('latin1') !== '%PDF-') return res.status(400).json({ error: 'That is not a PDF.' });
  try {
    const dir = path.resolve(SOP_DIRS[0]);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, '.' + file + '.' + process.pid + '.tmp');
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, path.join(dir, file));
    res.json({ ok: true, file, bytes: buf.length });
  } catch (e) { res.status(500).json({ error: 'The SOP guide could not be saved.' }); }
});

/* TRENDLYNE STOCK SCORES FOR RIA AI (30-11-2026)

   RIA AI rates the stocks of an uploaded demat statement from the firm's
   Trendlyne screener export: an administrator uploads it in Setup →
   Trendlyne Stock Scores; the page reads the sheet (xlsx / csv) and sends
   its rows here, normalised (ISIN, NSE code, name, sector, industry,
   Durability / Valuation / Momentum scores, RoE, RoA, P/E, P/B, Piotroski,
   debt / equity, margin, status). It is kept beside data.json (outside git;
   deploys never touch it) and served to any signed-in user — stock data
   only, nothing about a client. Nothing here calls Trendlyne. */
const TL_FILE = path.join(path.dirname(DB_FILE), 'trendlyne-sheet.json');
const TL_NUM = ['durability', 'valuation', 'momentum', 'roe', 'roa', 'pe', 'pb', 'piotroski', 'de', 'opm', 'price', 'mcap',
  'roce', 'divYield', 'promoter', 'promoterChg', 'fii', 'fiiChg', 'dii', 'diiChg', 'pledge', 'revGrowth', 'patGrowth'];
const TL_TXT = ['isin', 'nse', 'bse', 'name', 'sector', 'industry', 'status'];
app.get('/api/ria/trendlyne', checkApiKey, (req, res) => {
  if (!signedInUser(req)) return res.status(401).json({ error: 'not signed in' });
  let j = null;
  try { j = JSON.parse(fs.readFileSync(TL_FILE, 'utf8')); } catch (e) { j = null; }
  res.set('Cache-Control', 'no-store').json(j && Array.isArray(j.rows) ? j : { rows: [], meta: null });
});
app.put('/api/ria/trendlyne', checkApiKey, (req, res) => {
  const user = signedInUser(req);
  if (!user || user.role !== 'admin') return res.status(403).json({ error: 'Only an admin can replace the Trendlyne sheet.' });
  const b = req.body || {};
  if (!Array.isArray(b.rows) || b.rows.length > 20000) return res.status(400).json({ error: 'rows: a list of up to 20,000 stocks' });
  const rows = [];
  for (const r of b.rows) {
    if (!r || typeof r !== 'object') continue;
    const o = {};
    TL_TXT.forEach(k => { if (r[k] != null && r[k] !== '') o[k] = String(r[k]).slice(0, k === 'name' ? 160 : 80); });
    TL_NUM.forEach(k => { const v = Number(r[k]); if (r[k] !== null && r[k] !== '' && isFinite(v)) o[k] = v; });
    if (o.isin) o.isin = o.isin.toUpperCase();
    if (o.isin && !/^IN[A-Z0-9]{10}$/.test(o.isin)) delete o.isin;
    if (o.isin || o.nse || o.name) rows.push(o);
  }
  const meta = rows.length ? { file: String(b.file || 'Trendlyne export').slice(0, 160), asOf: String(b.asOf || '').slice(0, 10), uploadedAt: new Date().toISOString(),
    uploadedBy: user.name || user.email || '', rows: rows.length, columns: TL_NUM.filter(k => rows.some(r => r[k] != null)) } : null;
  try {
    fs.mkdirSync(path.dirname(TL_FILE), { recursive: true });
    const tmp = TL_FILE + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ meta, rows }));
    fs.renameSync(tmp, TL_FILE);
  } catch (e) { return res.status(500).json({ error: 'The Trendlyne sheet could not be saved.' }); }
  res.json({ ok: true, meta });
});

/* THE FIRM'S MARKET VALUATION & MACRO WORKBOOK (03-12-2026)

   Setup → Market Valuation & Macro Data: an administrator uploads the firm's
   workbook (Then & Now snapshots, the Market Valuation Monitor series, its
   up-probability curve and valuation bands, gold relative valuation, the
   index earnings matrix, US 10Y yield regimes). The page reads the .xlsx and
   sends it here as JSON; it is kept beside data.json (outside git; deploys
   never touch it) and given to RIA AI's engine for market-valuation answers.
   Market data only — nothing about a client. */
const MACRO_FILE = path.join(path.dirname(DB_FILE), 'macro-sheet.json');
function macroRead() { try { const j = JSON.parse(fs.readFileSync(MACRO_FILE, 'utf8')); return j && typeof j === 'object' ? j : null; } catch (e) { return null; } }
const macroNum = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(String(v).replace(/[,%\s]/g, '').replace(/−/g, '-')); return isFinite(n) ? n : null; };
const macroDate = (v) => { const t = String(v || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) && !isNaN(Date.parse(t)) ? t : null; };
const macroTxt = (v, n) => (v === null || v === undefined ? '' : String(v)).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n || 120);
function macroSeries(rows, max) {
  return (Array.isArray(rows) ? rows : []).slice(0, max).map(r => Array.isArray(r) ? [macroDate(r[0]), macroNum(r[1])] : null)
    .filter(r => r && r[0] && r[1] !== null).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}
function macroClean(b) {
  const out = {
    thenNow: (Array.isArray(b.thenNow) ? b.thenNow : []).slice(0, 40).map(r => r && typeof r === 'object' ? {
      metric: macroTxt(r.metric, 80), thenDate: macroDate(r.thenDate), then: macroNum(r.then), nowDate: macroDate(r.nowDate), now: macroNum(r.now),
      better: macroTxt(r.better, 12), tol: macroNum(r.tol) } : null).filter(r => r && r.metric),
    mvm: macroSeries(b.mvm, 20000),
    mvmProb: (Array.isArray(b.mvmProb) ? b.mvmProb : []).slice(0, 500).map(r => Array.isArray(r) ? [macroNum(r[0]), macroNum(r[1])] : null)
      .filter(r => r && r[0] !== null && r[1] !== null && r[1] >= 0 && r[1] <= 100).sort((a, b) => a[0] - b[0]),
    mvmBands: (Array.isArray(b.mvmBands) ? b.mvmBands : []).slice(0, 10).map(r => r && typeof r === 'object' ? { state: macroTxt(r.state, 40), from: macroNum(r.from), to: macroNum(r.to) } : null)
      .filter(r => r && r.state && (r.from !== null || r.to !== null)),
    gold: macroSeries(b.gold, 20000),
    earnings: (Array.isArray(b.earnings) ? b.earnings : []).slice(0, 100).map(r => r && typeof r === 'object' ? {
      index: macroTxt(r.index, 60), horizon: macroTxt(r.horizon, 30), period: macroTxt(r.period, 60), revenue: macroNum(r.revenue), op: macroNum(r.op), pat: macroNum(r.pat) } : null)
      .filter(r => r && r.index && r.horizon),
    regimes: (Array.isArray(b.regimes) ? b.regimes : []).slice(0, 20).map(r => r && typeof r === 'object' ? {
      from: macroDate(r.from), to: macroDate(r.to), label: macroTxt(r.label, 40), spx: macroNum(r.spx), nifty500: macroNum(r.nifty500) } : null)
      .filter(r => r && r.from && r.to && r.to > r.from),
  };
  return out;
}
app.get('/api/ria/macro', checkApiKey, (req, res) => {
  if (!signedInUser(req)) return res.status(401).json({ error: 'not signed in' });
  res.set('Cache-Control', 'no-store').json(macroRead() || { meta: null });
});
app.put('/api/ria/macro', checkApiKey, (req, res) => {
  const user = signedInUser(req);
  if (!user || user.role !== 'admin') return res.status(403).json({ error: 'Only an admin can replace the market valuation & macro workbook.' });
  const b = req.body || {};
  const sheet = macroClean(b);
  const counts = { thenNow: sheet.thenNow.length, mvm: sheet.mvm.length, mvmProb: sheet.mvmProb.length, mvmBands: sheet.mvmBands.length,
    gold: sheet.gold.length, earnings: sheet.earnings.length, regimes: sheet.regimes.length };
  if (!Object.values(counts).some(Boolean)) return res.status(400).json({ error: 'Nothing usable in the workbook: no sheet had rows in the expected columns.' });
  sheet.meta = { file: macroTxt(b.file || 'macro workbook', 160), source: macroTxt(b.source, 120), asOf: macroDate(b.asOf), uploadedAt: new Date().toISOString(),
    uploadedBy: user.name || user.email || '', counts };
  try {
    fs.mkdirSync(path.dirname(MACRO_FILE), { recursive: true });
    const tmp = MACRO_FILE + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(sheet));
    fs.renameSync(tmp, MACRO_FILE);
  } catch (e) { return res.status(500).json({ error: 'The workbook could not be saved.' }); }
  res.json({ ok: true, meta: sheet.meta });
});

/* THE FIRM'S VALUE MATRIX WORKBOOK (04-12-2026)

   Setup → Value Matrix Data: an administrator uploads, once a month, the
   scheme-level data a client's Value Matrix review is built from — each
   scheme's asset split, market-cap split, sector and theme weights, net
   equity, quartiles, framework score and trailing / calendar-year returns,
   with the firm's valuation framework (equity % and market-cap mix per risk
   profile, sector / theme stance). Kept beside data.json (outside git;
   deploys never touch it). Fund data only — nothing about a client: the
   client's holdings stay in BOSS and are matched to it in the browser. */
const VM_FILE = path.join(path.dirname(DB_FILE), 'value-matrix.json');
function vmRead() { try { const j = JSON.parse(fs.readFileSync(VM_FILE, 'utf8')); return j && typeof j === 'object' ? j : null; } catch (e) { return null; } }
const vmIsin = (v) => { const t = String(v || '').trim().toUpperCase(); return /^IN[A-Z0-9]{10}$/.test(t) ? t : ''; };
const vmQ = (v) => { const m = String(v || '').trim().toUpperCase().match(/^Q?([1-4])$/); return m ? 'Q' + m[1] : ''; };
function vmMap(o) {
  const out = {};
  if (!o || typeof o !== 'object') return out;
  Object.keys(o).slice(0, 40).forEach(k => { const key = macroTxt(k, 40), n = macroNum(o[k]); if (key && n !== null) out[key] = n; });
  return out;
}
function vmClean(b) {
  const pct = (v) => { const n = macroNum(v); return n === null ? null : Math.max(-100, Math.min(200, n)); };
  return {
    schemes: (Array.isArray(b.schemes) ? b.schemes : []).slice(0, 5000).map(r => r && typeof r === 'object' ? {
      name: macroTxt(r.name, 140), isin: vmIsin(r.isin), amc: macroTxt(r.amc, 80), category: macroTxt(r.category, 80), type: macroTxt(r.type, 40),
      eq: pct(r.eq), feq: pct(r.feq), gold: pct(r.gold), invit: pct(r.invit), debt: pct(r.debt), large: pct(r.large), mid: pct(r.mid), small: pct(r.small),
      netEq: pct(r.netEq), netEq24: pct(r.netEq24), q1: vmQ(r.q1), q3: vmQ(r.q3), q5: vmQ(r.q5),
      score: (() => { const n = macroNum(r.score); return n === null ? null : Math.max(0, Math.min(10, n)); })(),
      remarks: macroTxt(r.remarks, 60), comment: macroTxt(r.comment, 200) } : null).filter(r => r && r.name),
    sectors: (Array.isArray(b.sectors) ? b.sectors : []).slice(0, 5000).map(r => r && typeof r === 'object' ? { scheme: macroTxt(r.scheme, 140), isin: vmIsin(r.isin), v: vmMap(r.v) } : null)
      .filter(r => r && r.scheme && Object.keys(r.v).length),
    themes: (Array.isArray(b.themes) ? b.themes : []).slice(0, 5000).map(r => r && typeof r === 'object' ? { scheme: macroTxt(r.scheme, 140), isin: vmIsin(r.isin), v: vmMap(r.v) } : null)
      .filter(r => r && r.scheme && Object.keys(r.v).length),
    returns: (Array.isArray(b.returns) ? b.returns : []).slice(0, 25000).map(r => r && typeof r === 'object' ? { scheme: macroTxt(r.scheme, 140), isin: vmIsin(r.isin), row: macroTxt(r.row, 40), v: vmMap(r.v) } : null)
      .filter(r => r && r.scheme && Object.keys(r.v).length),
    framework: (Array.isArray(b.framework) ? b.framework : []).slice(0, 500).map(r => r && typeof r === 'object' ? {
      section: macroTxt(r.section, 40), item: macroTxt(r.item, 60), profile: macroTxt(r.profile, 40), value: macroNum(r.value), text: macroTxt(r.text, 20),
      upper: macroNum(r.upper), lower: macroNum(r.lower) } : null).filter(r => r && r.section && r.item),
  };
}
app.get('/api/ria/value-matrix', checkApiKey, (req, res) => {
  if (!signedInUser(req)) return res.status(401).json({ error: 'not signed in' });
  res.set('Cache-Control', 'no-store').json(vmRead() || { meta: null });
});
app.put('/api/ria/value-matrix', checkApiKey, (req, res) => {
  const user = signedInUser(req);
  if (!user || user.role !== 'admin') return res.status(403).json({ error: 'Only an admin can replace the Value Matrix workbook.' });
  const b = req.body || {};
  const sheet = vmClean(b);
  const counts = { schemes: sheet.schemes.length, sectors: sheet.sectors.length, themes: sheet.themes.length, returns: sheet.returns.length, framework: sheet.framework.length };
  if (!counts.schemes) return res.status(400).json({ error: 'The workbook has no Schemes sheet rows (Scheme Name with its asset / market-cap split). Nothing was replaced.' });
  sheet.meta = { file: macroTxt(b.file || 'value matrix workbook', 160), source: macroTxt(b.source, 120), asOf: macroDate(b.asOf), uploadedAt: new Date().toISOString(),
    uploadedBy: user.name || user.email || '', counts };
  try {
    fs.mkdirSync(path.dirname(VM_FILE), { recursive: true });
    const tmp = VM_FILE + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(sheet));
    fs.renameSync(tmp, VM_FILE);
  } catch (e) { return res.status(500).json({ error: 'The workbook could not be saved.' }); }
  res.json({ ok: true, meta: sheet.meta });
});

// GET /api/storage-tail/:key?since=<mt> -> { key, value, upTo } (the lines added after <mt>) | { key, reset, upTo }
app.get('/api/storage-tail/:key', checkApiKey, (req, res) => {
  const key = req.params.key, since = Number(req.query.since);
  res.set('Cache-Control', 'no-store');
  if (!TAIL_KEYS.has(key)) return res.status(404).json({ error: 'not a log' });
  const upTo = mtLast || nextMt();    // every row stamped up to here is in the store now
  const t = storeTail.get(key);
  if (!t || store[key] !== t.at) {
    storeTail.set(key, { since: upTo, rows: [], at: store[key] });
    return res.json({ key, reset: true, upTo });
  }
  if (!(since >= t.since)) return res.json({ key, reset: true, upTo });
  const rows = t.rows.filter((r) => r._mt > since);
  sendJsonFast(req, res, { key, value: rows.length ? access.filterRead(signedInUser(req), key, JSON.stringify(rows)) : '[]', upTo });
});
// GET /api/storage/:key -> { key, value } | 404
app.get('/api/storage/:key', checkApiKey, (req, res) => {
  if (callerGone(req)) return;                       // nginx gave up on it: nobody will read the answer
  const value = store[req.params.key];
  if (value === undefined) return res.status(404).json({ error: 'not found' });
  const u = signedInUser(req), ps = partnerSideOf(u);
  if (ps) {
    // A store that is not a partner's to read answers as if it were not there.
    const v = partnerAccess.read(req.params.key, value, ps);
    if (v === null) return res.status(404).json({ error: 'not found' });
    return sendJsonFast(req, res, { key: req.params.key, value: sdcRead(req.params.key, v, u) });
  }
  /* A store that is not theirs to read at all (another department's, dept-arch.js) answers as if it were not there. */
  const read = access.filterRead(u, req.params.key, value);
  if (read === null) return res.status(404).json({ error: 'not found' });
  sendJsonFast(req, res, { key: req.params.key, value: sdcRead(req.params.key, read, u) });
});
/* The course library: only the courses this person has been given
   (skill-center-server.js). Every other store passes through untouched. */
function sdcRead(key, text, user) {
  return key === 'sdcCourses' && typeof sdcServer !== 'undefined' && sdcServer ? sdcServer.filterCourses(text, user) : text;
}
/* POST /api/storage-batch {keys:[...]} -> { values: {key: text | null} }.
   null is "no such store", what a single read answers 404 for. */
/* Only what changed (18-11-2026): the browser keeps each store it read, with
   a fingerprint of exactly what it was sent, and names those fingerprints in
   `have`. A store whose fingerprint still matches what this person would be
   sent now is answered "same" and not sent again; anything else is sent whole
   with its new fingerprint. The comparison is against what the server holds
   this moment, through the same access filter, so nothing stale is ever kept. */
/* A store's fingerprint is remembered against the store itself (no copy is
   held); a copy narrowed for one person is fingerprinted afresh — a few
   milliseconds — rather than kept, so memory does not grow with the team.
   (storeHashCache is declared beside writeToDisk, which empties it.) */
function textHash(key, text) {
  const whole = store[key] === text;
  const c = whole ? storeHashCache.get(key) : null;
  if (c && c.t === text) return c.h;
  const h = crypto.createHash('sha1').update(text).digest('base64').slice(0, 27);
  if (whole) storeHashCache.set(key, { t: text, h });
  return h;
}
/* ONLY THE NEW ROWS (04-12-2026). Most of what changes between two loads is rows added at the end of a
   list — the audit log above all (10 MB on the live server, sent whole on nearly every load because
   somebody had done something). A browser names the length of the copy it holds (haveLen); when the
   list it would be sent now is that copy with rows added after it — the same text up to its closing
   bracket, then a comma — only what follows is sent ("tails"), with the new fingerprint, which the
   browser checks before keeping the result. Anything else (a row changed or gone) is sent whole. */
function appendedTail(text, heldHash, heldLen) {
  const L = Number(heldLen);
  if (!heldHash || !(L > 2) || text.length <= L || text.charCodeAt(0) !== 91 || text.charAt(L - 1) !== ',') return null;
  const h = crypto.createHash('sha1').update(text.slice(0, L - 1)).update(']').digest('base64').slice(0, 27);
  return h === heldHash ? text.slice(L - 1) : null;
}
/* ONLY THE ROWS THAT CHANGED (09-12-2026). The tail above covers rows added at the end; anything else —
   one task edited, one notification read, one client's phone changed — sent the whole list again to
   everybody who opened BOSS afterwards. On the live server that was up to 16 MB per open (tasks, clients,
   communications, notifications), 8-15 s on a 4G line: most of the "30 seconds to open".

   The server keeps the last few versions of each large list as it was sent (per access view: one view
   for everybody who sees a list whole, one per person otherwise), within a memory budget. A browser that
   holds one of them is sent only the rows that differ — each with its place in the list — and the ids
   that left. The browser rebuilds the list, and keeps it only if its fingerprint matches the server's
   (the same check the tail has); otherwise it reads that store whole, as before. Nothing about who may
   see what changes: both versions are what this person's access filter produced. */
const DELTA_MIN_CHARS = 64 * 1024;
const DELTA_BUDGET = Math.max(0, Number(process.env.CRM_DELTA_CACHE_MB || 96)) * 1e6;
const deltaKept = new Map();   // view|store -> [{h, text}] newest first
let deltaBytes = 0;
/* One view for everybody who reads a list whole, one per person otherwise — by person, not by access
   stamp, so it means the same after a restart (a stamp's counters start again). Either version is only
   ever what this person was sent; the rows sent are always from what they may see now. */
function deltaView(user, k, st) {
  return (st === 'full' || st === 'plain') && k !== 'sdcCourses' ? '*' : 'u:' + (user ? String(user.id) : '-');
}
/* KEPT ACROSS A RESTART (09-12-2026): written when the server is stopped (a deploy restarts it) and read
   back when it starts, so the first open after a deploy is sent only what changed, like any other. It is
   kept beside the media (outside the data folder, so never copied into the deploy backups), readable by
   the server's account only. A missing or damaged file is simply not used. */
function deltaFile() {
  try { return process.env.CRM_DELTA_CACHE_FILE || path.join(MEDIA_ROOT, '.delta-cache.json'); } catch (e) { return ''; }
}
function deltaSave() {
  const f = deltaFile();
  if (!f || !deltaKept.size) return;
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const rows = [];
    deltaKept.forEach((list, vk) => rows.push([vk, list.map((e) => [e.h, e.text])]));
    fs.writeFileSync(f + '.tmp', JSON.stringify({ v: 1, rows }), { mode: 0o600 });
    fs.renameSync(f + '.tmp', f);
  } catch (e) { console.error('Keeping the list versions for after the restart failed:', e && e.message); }
}
function deltaLoad() {
  const f = deltaFile();
  if (!f || !fs.existsSync(f)) return;
  fs.readFile(f, 'utf8', (err, text) => {
    if (err) return;
    try {
      const j = JSON.parse(text);
      if (!j || j.v !== 1 || !Array.isArray(j.rows)) return;
      j.rows.forEach(([vk, list]) => {
        if (typeof vk !== 'string' || !Array.isArray(list) || deltaKept.has(vk)) return;
        const kept = list.filter((e) => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string').slice(0, 3).map(([h, t]) => ({ h, text: t }));
        if (!kept.length || deltaBytes + kept.reduce((n, e) => n + e.text.length, 0) > DELTA_BUDGET) return;
        kept.forEach((e) => { deltaBytes += e.text.length; });
        deltaKept.set(vk, kept);
      });
    } catch (e) { console.error('The kept list versions could not be read; starting without them:', e && e.message); }
  });
}
function deltaRemember(view, k, h, text) {
  if (!DELTA_BUDGET || typeof text !== 'string' || text.length < DELTA_MIN_CHARS || text.charCodeAt(0) !== 91) return;
  const vk = view + '|' + k;
  const list = deltaKept.get(vk) || [];
  if (list.length && list[0].h === h) return;
  const was = list.findIndex((e) => e.h === h);
  if (was >= 0) { const [e] = list.splice(was, 1); list.unshift(e); }
  else { list.unshift({ h, text }); deltaBytes += text.length; }
  while (list.length > 3) deltaBytes -= list.pop().text.length;
  deltaKept.delete(vk); deltaKept.set(vk, list);              // most recently used last
  for (const [key, l] of deltaKept) {                         // oldest views go first when over budget
    if (deltaBytes <= DELTA_BUDGET) break;
    if (key === vk) continue;
    l.forEach((e) => { deltaBytes -= e.text.length; });
    deltaKept.delete(key);
  }
}
function deltaHeld(view, k, h) {
  const list = h && deltaKept.get(view + '|' + k);
  const e = list && list.find((x) => x.h === h);
  return e ? e.text : null;
}
/* The same two versions give the same delta: worked out once for everybody opening BOSS after a change. */
const deltaMemo = new Map();
function deltaFor(view, k, oldH, newH, oldText, newText) {
  const mk = view + '|' + k + '|' + oldH + '|' + newH;
  if (deltaMemo.has(mk)) return deltaMemo.get(mk);
  const d = rowsDelta(oldText, newText);
  deltaMemo.set(mk, d);
  if (deltaMemo.size > 60) deltaMemo.delete(deltaMemo.keys().next().value);
  return d;
}
/* ONLY THE ROWS CHANGED SINCE THE BROWSER'S COPY (20-12-2026). The versions kept above serve a browser
   whose copy is one of the last three of that list. A busy list — communications, notifications, tasks,
   clients — has moved on many versions by the next morning, so its whole text (up to 15 MB each) was sent
   again: on the live server 10-50 MB on an ordinary open, and 45-85 s on a slow line.

   Every row carries a stamp (_mt) set whenever it is written. A browser says the newest stamp in its copy
   (haveMt); the server sends the ids of the list in order and only the rows stamped after it. The browser
   rebuilds the list from its own rows plus those, and keeps it ONLY if its fingerprint is exactly the
   server's — a row changed without a new stamp, a row that came into this person's view, anything at all
   that differs, and the list is read whole instead, as before. So it can only ever save bytes; it cannot
   make a list wrong.

   The rows are found by scanning the text (no parse, nothing kept but ids, stamps and places), once per
   version; a few versions are remembered within a row budget. */
const STAMP_MIN_CHARS = 64 * 1024;
const stampIdx = new Map();      // view|store|hash -> {ids, mts, s, e} (most recently used last)
let stampIdxRows = 0;
const STAMP_ROW_BUDGET = 400000;
/* Top-level rows of a JSON array of objects as JSON.stringify writes it (no spaces): each row's id, _mt,
   and where it starts and ends in the text. null when the text is not such a list, or an id is missing
   or repeated. */
function stampScan(text) {
  if (typeof text !== 'string' || text.charCodeAt(0) !== 91) return null;
  const ids = [], mts = [], s = [], e = [], seen = new Set();
  const n = text.length;
  let i = 1;
  if (text === '[]') return { ids, mts, s, e };
  while (i < n) {
    if (text.charCodeAt(i) !== 123) return null;              // {
    const start = i;
    let depth = 0, expectKey = false, key = null, valFrom = -1, id, mt = 0;
    for (; i < n; i++) {
      const c = text.charCodeAt(i);
      if (c === 34) {                                          // a string
        const from = i;
        for (i++; i < n; i++) { const d = text.charCodeAt(i); if (d === 92) { i++; continue; } if (d === 34) break; }
        if (depth === 1 && expectKey) { key = text.slice(from + 1, i); expectKey = false; valFrom = i + 2; }
        continue;
      }
      if (c === 123 || c === 91) { depth++; if (depth === 1) expectKey = true; continue; }
      if (depth === 1 && (c === 44 || c === 125)) {             // , or } ends a value at the row's level
        if (key === 'id' || key === '_mt') {
          const raw = text.slice(valFrom, i);
          let v; try { v = JSON.parse(raw); } catch (x) { return null; }
          if (key === 'id') id = v; else mt = Number(v) || 0;
        }
        key = null;
        if (c === 44) { expectKey = true; continue; }
      }
      if (c === 125 || c === 93) { depth--; if (depth === 0) { i++; break; } }
    }
    if (id === undefined || id === null || typeof id === 'object') return null;
    const sid = String(id);
    if (seen.has(sid)) return null;
    seen.add(sid); ids.push(sid); mts.push(mt); s.push(start); e.push(i);
    const c = text.charCodeAt(i);
    if (c === 44) { i++; continue; }
    if (c === 93 && i === n - 1) return { ids, mts, s, e };
    return null;
  }
  return null;
}
function stampIndexOf(view, k, h, text) {
  const mk = view + '|' + k + '|' + h;
  let x = stampIdx.get(mk);
  if (x) { stampIdx.delete(mk); stampIdx.set(mk, x); return x; }
  x = stampScan(text);
  if (!x) return null;
  stampIdx.set(mk, x); stampIdxRows += x.ids.length;
  for (const [key, v] of stampIdx) { if (stampIdxRows <= STAMP_ROW_BUDGET || key === mk) break; stampIdxRows -= v.ids.length; stampIdx.delete(key); }
  return x;
}
/* {ids, put: [[index, row]...]} for a browser whose copy's newest stamp is since; null when not worth it. */
function stampDelta(view, k, h, text, since) {
  since = Number(since);
  if (!(since > 0) || typeof text !== 'string' || text.length < STAMP_MIN_CHARS) return null;
  const x = stampIndexOf(view, k, h, text);
  if (!x) return null;
  const put = [];
  let bytes = 0;
  for (let i = 0; i < x.ids.length; i++) {
    if (!(x.mts[i] > since)) continue;
    bytes += x.e[i] - x.s[i] + 8;
    if (bytes > text.length / 3) return null;                  // most of it changed: sent whole
    put.push([i, JSON.parse(text.slice(x.s[i], x.e[i]))]);
  }
  return { ids: x.ids, put };
}
/* {put: [[index, row]...], removed: [id...]} turning the list in oldText into the one in newText, or null
   when that cannot be said safely (rows without a unique id, rows that kept their content but moved, or a
   change so large that sending the list whole is about as small). */
function rowsDelta(oldText, newText) {
  let a, b;
  try { a = JSON.parse(oldText); b = JSON.parse(newText); } catch (e) { return null; }
  if (!Array.isArray(a) || !Array.isArray(b)) return null;
  const old = new Map();
  for (const r of a) {
    if (!r || typeof r !== 'object' || r.id === undefined || r.id === null) return null;
    const id = String(r.id);
    if (old.has(id)) return null;
    old.set(id, JSON.stringify(r));
  }
  const seen = new Set(), put = [], kept = [];
  let bytes = 0;
  for (let i = 0; i < b.length; i++) {
    const r = b[i];
    if (!r || typeof r !== 'object' || r.id === undefined || r.id === null) return null;
    const id = String(r.id);
    if (seen.has(id)) return null;
    seen.add(id);
    const sj = JSON.stringify(r);
    if (old.get(id) === sj) kept.push(id);
    else { put.push([i, r]); bytes += sj.length + 8; if (bytes > newText.length / 3) return null; }
  }
  let j = 0;
  for (const id of old.keys()) if (j < kept.length && kept[j] === id) j++;
  if (j !== kept.length) return null;                        // unchanged rows moved: not a delta
  const removed = [];
  for (const id of old.keys()) if (!seen.has(id)) removed.push(id);
  return { put, removed };
}
/* OPENING BOSS CANNOT TAKE THE SERVER DOWN (15-12-2026). The site went down and stayed down (504 for
   everyone, through restarts, on old code and new alike). Opening BOSS asks in one request for every store
   the person may see — 1,780 of them, about 50 MB — and the server worked each such request out in one go,
   answering nobody else meanwhile; after a restart, with nothing cached, everybody's tabs asked at once,
   each taking seconds. Past 60 s nginx gave up and showed 504, but the server went on working out the
   answers nobody would read, and each page, its request failed, then read all 1,780 stores one by one —
   so the queue grew faster than it was served and never emptied (the log: "did not answer" for 40-108 s,
   back to back). Now:
     · a request whose caller has gone (nginx gave up, the tab closed) is not worked on;
     · these requests are worked on two at a time (CRM_BATCH_CONCURRENCY), in slices of 25 ms, with
       everybody else's requests — saves, a single read, the health check — answered in between;
     · the page, when the request fails, asks again after a pause instead of reading every store alone. */
function callerGone(req) { return !!(req.socket && (req.socket.destroyed || req.socket.readyState === 'closed')) || req.aborted === true; }
const batchGate = { running: 0, queue: [], max: Math.max(1, Number(process.env.CRM_BATCH_CONCURRENCY || 2)), skipped: 0, waitedMax: 0 };
function batchEnter(req, run) {
  const job = { req, run, at: Date.now() };
  if (batchGate.running < batchGate.max) { batchGate.running++; return run(); }
  batchGate.queue.push(job);
}
function batchLeave() {
  batchGate.running--;
  while (batchGate.queue.length) {
    const job = batchGate.queue.shift();
    if (callerGone(job.req)) { batchGate.skipped++; continue; }
    batchGate.running++;
    batchGate.waitedMax = Math.max(batchGate.waitedMax, Date.now() - job.at);
    setImmediate(job.run);
    return;
  }
}
app.post('/api/storage-batch', checkApiKey, (req, res) => {
  const t0 = Date.now();
  /* every store the page asks for (1,170 on the live server): the limit was 1,000, and the rest were
     then read one request at a time (04-12-2026) */
  const keys = Array.isArray(req.body && req.body.keys) ? req.body.keys.filter((k) => typeof k === 'string').slice(0, 20000) : null;
  if (!keys) return res.status(400).json({ error: 'keys must be a list' });
  const have = req.body && req.body.have && typeof req.body.have === 'object' ? req.body.have : {};
  const haveLen = req.body && req.body.haveLen && typeof req.body.haveLen === 'object' ? req.body.haveLen : {};
  const canDelta = !!(req.body && req.body.deltas);
  const haveMt = req.body && req.body.haveMt && typeof req.body.haveMt === 'object' ? req.body.haveMt : {};
  const user = signedInUser(req), values = {}, hashes = {}, same = [], tails = {}, deltas = {};
  /* Whose copy this is, as an opaque tag: a browser that finds a different
     person's tag on its cache wipes it. */
  const who = user ? crypto.createHash('sha1').update('boss-cache:' + user.id).digest('hex').slice(0, 16) : '';
  const uk = user ? String(user.id) : '-';
  const one = (k) => {
    const v = store[k];
    if (v === undefined) { values[k] = null; return; }
    const ps = partnerSideOf(user);
    /* A partner's read is worked out afresh each time (access.js), not cached here. */
    const st = ps ? 'full' : access.readStamp(user, k);
    const ck = uk + '|' + k, c = st === 'full' || st === 'plain' ? null : readCache.get(ck);
    if (c && c.src === v && c.st === st && have[k] && have[k] === c.h) { same.push(k); return; }
    const read = ps ? partnerAccess.read(k, v, ps) : access.filterRead(user, k, v);
    if (read === null) { values[k] = null; return; }
    const text = sdcRead(k, read, user);
    const h = textHash(k, text);
    if (st !== 'full' && st !== 'plain') readCache.set(ck, { key: k, src: v, st, h });
    const view = deltaView(user, k, st);
    deltaRemember(view, k, h, text);
    if (have[k] && have[k] === h) { same.push(k); return; }
    hashes[k] = h;
    const tail = appendedTail(text, have[k], haveLen[k]);
    if (tail !== null) { tails[k] = tail; return; }
    const held = canDelta ? deltaHeld(view, k, have[k]) : null;
    let d = held ? deltaFor(view, k, have[k], h, held, text) : null;
    /* not one of the versions kept: only the rows stamped after the browser's copy (stampDelta) */
    if (!d && canDelta && haveMt[k]) { try { d = stampDelta(view, k, h, text, haveMt[k]); } catch (e) { d = null; } }
    if (d) deltas[k] = d; else values[k] = text;
  };
  if (callerGone(req)) { batchGate.skipped++; return; }
  batchEnter(req, () => {
    let i = 0;
    const step = () => {
      if (callerGone(req)) { batchGate.skipped++; return batchLeave(); }
      const t = Date.now();
      try { while (i < keys.length && Date.now() - t < 25) one(keys[i++]); }
      catch (e) { batchLeave(); console.error('storage-batch:', e && e.message); if (!res.headersSent) res.status(500).json({ error: 'read failed' }); return; }
      if (i < keys.length) return setImmediate(step);
      batchLeave();
      sendJsonFast(req, res, { values, hashes, same, tails, deltas, who, ms: Date.now() - t0 });
    };
    step();
  });
});

/* HOW LONG OPENING TOOK, AS IT HAPPENED (18-11-2026). Each browser reports
   its own load once — timings in milliseconds, bytes, and which stores were
   largest by name — and the last 40 are kept in memory (gone at a restart).
   No record, no person and no value is in it: only numbers and store names,
   so it can be read without signing in, by whoever is looking into speed. */
const loadReports = [];
app.post('/api/load-report', checkApiKey, (req, res) => {
  const b = req.body || {};
  const num = (x) => (typeof x === 'number' && isFinite(x) ? Math.round(x) : null);
  const r = { at: new Date().toISOString(), total: num(b.total), html: num(b.html), script: num(b.script), data: num(b.data),
    drawn: num(b.drawn), boot: num(b.boot), batchMs: num(b.batchMs), serverMs: num(b.serverMs), bytesDown: num(b.bytesDown),
    stores: num(b.stores), fromCache: num(b.fromCache), sent: num(b.sent), deltas: num(b.deltas), writes: num(b.writes), conn: String(b.conn || '').slice(0, 20),
    biggest: Array.isArray(b.biggest) ? b.biggest.slice(0, 15).map((x) => [String(x[0]).slice(0, 60), num(x[1])]) : [],
    slowSteps: Array.isArray(b.slowSteps) ? b.slowSteps.slice(0, 15).map((x) => [String(x[0]).slice(0, 60), num(x[1])]) : [] };
  loadReports.push(r); if (loadReports.length > 40) loadReports.shift();
  res.json({ ok: true });
});
/* The same merge, on demand, for an administrator (it also runs at every start). */
app.post('/api/admin/merge-duplicate-reviews', checkApiKey, requireApiAdmin, (req, res) => {
  const n = mergeDuplicateReviews();
  if (n) writeToDisk();
  res.set('Cache-Control', 'no-store').json({ ok: true, merged: n });
});
app.post('/api/admin/merge-branches', checkApiKey, requireApiAdmin, (req, res) => {
  const n = mergeBranches();
  if (n) writeToDisk();
  res.set('Cache-Control', 'no-store').json({ ok: true, changed: n });
});
app.get('/api/load-stats', (req, res) => {
  let bytes = 0; Object.keys(store).forEach((k) => { bytes += (store[k] || '').length; });
  const big = Object.keys(store).map((k) => [k.replace(/^assetRows\..*/, 'assetRows.*'), (store[k] || '').length])
    .reduce((m, [k, n]) => { m[k] = (m[k] || 0) + n; return m; }, {});
  res.set('Cache-Control', 'no-store').json({ storeMB: +(bytes / 1e6).toFixed(1), stores: Object.keys(store).length,
    largestMB: Object.entries(big).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => [k, +(n / 1e6).toFixed(2)]),
    loads: loadReports.slice().reverse(), server: serverWatchReport(), disk: journalReport(),
    batch: { running: batchGate.running, waiting: batchGate.queue.length, skippedGone: batchGate.skipped, longestWaitMs: batchGate.waitedMax } });
});
function serverWatchReport() {
  const m = process.memoryUsage();
  let limitMB = null; try { limitMB = Math.round(require('v8').getHeapStatistics().heap_size_limit / 1e6); } catch (e) { /* unknown */ }
  return { since: serverWatch.startedAt, node: process.version,
    memoryMB: { rss: Math.round(m.rss / 1e6), heapUsed: Math.round(m.heapUsed / 1e6), heapTotal: Math.round(m.heapTotal / 1e6), heapLimit: limitMB, external: Math.round(m.external / 1e6) },
    stalls: serverWatch.stalls.slice().reverse(), gcPauses: serverWatch.gcs.slice().reverse(), slowRequests: serverWatch.slow.slice().reverse() };
}

// GET /api/storage/:key -> { key, value } | 404
app.get('/api/storage/:key', checkApiKey, (req, res) => {
  const raw = store[req.params.key];
  if (raw === undefined) return res.status(404).json({ error: 'not found' });
  // Only the records this person may see (access.js). A store that is not
  // theirs to read at all answers as if it were not there.
  const reader = signedInUser(req);
  let value = access.read(req.params.key, raw, access.principal(reader));
  if (value === null) return res.status(404).json({ error: 'not found' });
  // The course library: only the courses this person has been given (skill-center-server.js).
  if (req.params.key === 'sdcCourses') value = sdcServer.filterCourses(value, reader);
  sendJsonFast(req, res, { key: req.params.key, value });
});

/* AN ATTENDANCE ROW IS WRITTEN ONCE AND NOT EDITED.

   Everything else in BOSS is a whole-array PUT, which means the browser
   decides what the store holds. For attendance that is not good enough:
   a punch is a claim about where somebody was and when, and the one
   thing it must not be is adjustable afterwards by whoever has the page
   open. Nothing in the UI offers to edit one, but "the UI does not offer
   it" is not the same as "it cannot happen".

   So this is append-only, checked here rather than in the browser. A
   write may add a day, add a session to a day, and close an open session
   by setting its punch-out and that punch-out's location. It may not
   change a punch-in, change a punch-out that is already set, change or
   add a location to a punch already recorded, drop a session, or drop a
   day. Anything else comes back 409 naming what it tried to move.

   Since the punch clock allows Punch Out to be pressed again, a
   punch-out may also MOVE — but only later, and only with the one it
   replaces appended to that session's outHistory, so the earlier punch
   is still on the record. And a day has one punch-in: a second session
   cannot be added to a day that already has one.

   One exception, deliberate and narrow: an empty array is allowed
   through, because Reset System wipes every store and an administrator
   clearing the system is not the thing this is guarding against. What it
   guards against is a quiet edit to one timestamp among hundreds. */
const ATT_FIXED = ['in', 'inBy', 'inLoc', 'out', 'outBy', 'outLoc'];
const ATT_OUT = ['out', 'outBy', 'outLoc'];
// A later punch-out replacing an earlier one, with the earlier one kept.
function attendanceOutMoved(a, b) {
  if (!a.out || !b.out || b.out === a.out) return false;
  if (!(new Date(b.out).getTime() > new Date(a.out).getTime())) return false;
  const oldH = Array.isArray(a.outHistory) ? a.outHistory : [];
  const newH = Array.isArray(b.outHistory) ? b.outHistory : [];
  if (newH.length !== oldH.length + 1) return false;
  if (JSON.stringify(newH.slice(0, oldH.length)) !== JSON.stringify(oldH)) return false;
  const kept = newH[newH.length - 1] || {};
  return ATT_OUT.every((k) => JSON.stringify(kept[k] === undefined ? null : kept[k]) === JSON.stringify(a[k] === undefined ? null : a[k]));
}
/* LEARNING & GROWTH, SHARED AT PUNCH-OUT (04-12-2026).

   Before the day's first punch-out each person says where they learned something (Client, Management,
   Team, Self, Other), how much it moved them on (1–5 stars) and, if they like, what it was. It feeds KPIs
   and appraisals, so it is held like attendance: a row is written once, by the person whose day it is,
   one per person per day, and never edited or dropped afterwards (an empty array — Reset System — aside). */
const LEARNING_SOURCES = ['Client', 'Management', 'Team', 'Self', 'Other'];
const LEARNING_FIXED = ['userId', 'date', 'at', 'employeeId'];
/* UPDATING A SHARE AFTER IT IS SUBMITTED (05-12-2026). Asked: "add an option to update the learning after
   submitting" — "only the same date edit". The person a share belongs to may change its source, growth impact
   and remark on the day the share is for (the firm's date) — nobody else, never on a later day, and never its
   person, date or time of sharing. The same rules as a new share apply (a source from the list,
   1–5 stars, a remark). Nothing is lost: each update adds one line to the share's `edits` with the answers
   as they were before it, and stamps editedAt; earlier lines can be neither changed nor dropped. */
/* 07-12-2026 (Changes_B2C_07-12 §1): the punch-out share carries three categories, each with as many
   entries as the person writes — Learning (mandatory, at least one; `remark` is its first entry, so every
   older reader keeps working), Breakthrough and Breakdown (optional). */
const LEARNING_LISTS = ['learnings', 'breakthroughs', 'breakdowns'];
const LEARNING_NEED_ONE = 'Please add at least one entry — Learning, Break Through or Break Down — to proceed with Punch-Out.';
const LEARNING_EDITABLE = ['source', 'impact', 'remark'].concat(LEARNING_LISTS, ['entries']);
const LEARNING_MAX_ENTRIES = 20;
/* ONE KIND OF ENTRY AT A TIME (08-12-2026). A share written since then carries `entries`, each with its kind:
     learning      source, impact 1–5, text
     breakthrough  impact 1–5, remarks, why                       — all mandatory
     breakdown     impact 1–5, remarks, why, learning, action     — all mandatory
   and the older fields are worked out from them (learnings / breakthroughs / breakdowns, remark, source,
   impact). The share's impact — the self-rating its appreciation points are worked from — is the rounded
   average of the Learning and Break Through impacts only: a Break Down never earns points, and a share of
   Break Downs only has impact 0 and earns 0 (learningEarns). */
const LEARNING_ENTRY_FIELDS = { learning: ['text'], breakthrough: ['remarks', 'why'], breakdown: ['remarks', 'why', 'learning', 'action'] };
/* 09-12-2026: every written field of an entry needs at least 10 characters (ends trimmed) — the page's HR_LG_MIN. */
const LEARNING_MIN_CHARS = 10;
const learningLen = (v) => [...String(v || '').trim()].length;
function learningEarns(r) {
  if (Array.isArray(r.entries)) return r.entries.some((e) => e && e.type && e.type !== 'breakdown');
  if (LEARNING_LISTS.some((k) => Array.isArray(r[k]))) return !!((r.learnings || []).length || (r.breakthroughs || []).length);
  return true;
}
function learningEntriesOk(r) {
  const list = r.entries;
  if (!Array.isArray(list) || !list.length) return LEARNING_NEED_ONE;
  if (list.length > LEARNING_MAX_ENTRIES * 3) return 'Too many entries on one day.';
  for (const e of list) {
    if (!e || typeof e !== 'object' || !LEARNING_ENTRY_FIELDS[e.type]) return 'Each entry is a Learning, a Break Through or a Break Down.';
    if (!(Number.isInteger(e.impact) && e.impact >= 1 && e.impact <= 5)) return 'Rate the growth impact of every entry from 1 to 5 stars.';
    if (e.type === 'learning' && LEARNING_SOURCES.indexOf(e.source) < 0) return 'Pick where each learning came from: ' + LEARNING_SOURCES.join(', ') + '.';
    for (const k of LEARNING_ENTRY_FIELDS[e.type]) {
      if (typeof e[k] !== 'string' || !e[k].trim() || e[k].length > 2000) return 'Every field of a ' + (e.type === 'breakthrough' ? 'Break Through' : e.type === 'breakdown' ? 'Break Down' : 'Learning') + ' entry is required (up to 2000 characters).';
      if (learningLen(e[k]) < LEARNING_MIN_CHARS) return 'Every field of a ' + (e.type === 'breakthrough' ? 'Break Through' : e.type === 'breakdown' ? 'Break Down' : 'Learning') + ' entry needs at least ' + LEARNING_MIN_CHARS + ' characters.';
    }
  }
  const main = (e) => (e.type === 'learning' ? e.text : e.remarks).trim();
  const of = (t) => list.filter((e) => e.type === t).map(main);
  const lists = { learnings: of('learning'), breakthroughs: of('breakthrough'), breakdowns: of('breakdown') };
  if (LEARNING_LISTS.some((k) => lists[k].length > LEARNING_MAX_ENTRIES)) return 'Each kind takes up to ' + LEARNING_MAX_ENTRIES + ' entries.';
  if (LEARNING_LISTS.some((k) => JSON.stringify(r[k]) !== JSON.stringify(lists[k]))) return 'The share\'s lists are its entries.';
  const earn = list.filter((e) => e.type !== 'breakdown');
  const impact = earn.length ? Math.round(earn.reduce((n, e) => n + e.impact, 0) / earn.length) : 0;
  if (r.impact !== impact) return 'The share\'s growth impact is the average of its Learning and Break Through entries (a Break Down carries 0 points).';
  const firstL = list.find((e) => e.type === 'learning');
  if ((r.source || '') !== (firstL ? firstL.source : '')) return 'The share\'s source is its first learning\'s.';
  const remark = lists.learnings[0] || lists.breakthroughs[0] || lists.breakdowns[0];
  if (r.remark !== remark) return 'The share\'s remark is its first entry.';
  return null;
}
function learningValuesOk(r) {
  if (r.entries !== undefined && r.entries !== null) return learningEntriesOk(r);
  if (LEARNING_SOURCES.indexOf(r.source) < 0) return 'Pick where the learning came from: ' + LEARNING_SOURCES.join(', ') + '.';
  if (!(Number.isInteger(r.impact) && r.impact >= 1 && r.impact <= 5)) return 'Rate the growth impact from 1 to 5 stars.';
  if (r.remark !== undefined && r.remark !== null && (typeof r.remark !== 'string' || r.remark.length > 2000))
    return 'The remark can be up to 2000 characters.';
  /* 08-12-2026: at least one entry in ANY of the three categories — Learning, Breakthrough or Breakdown;
     none of them is required on its own. The remark is the first entry of the first category that has one
     (every older reader shows it). A share without the lists (an older page) still needs its remark. */
  const hasLists = LEARNING_LISTS.some((k) => Array.isArray(r[k]));
  if (!hasLists && (typeof r.remark !== 'string' || !r.remark.trim())) return LEARNING_NEED_ONE;
  for (const k of LEARNING_LISTS) {
    const v = r[k];
    if (v === undefined || v === null) continue;
    if (!Array.isArray(v) || v.length > LEARNING_MAX_ENTRIES) return 'Each category takes up to ' + LEARNING_MAX_ENTRIES + ' entries.';
    if (v.some((x) => typeof x !== 'string' || !x.trim() || x.length > 2000)) return 'Each entry is written out, up to 2000 characters — remove an empty one.';
    if (v.some((x) => learningLen(x) < LEARNING_MIN_CHARS)) return 'Each entry needs at least ' + LEARNING_MIN_CHARS + ' characters.';
  }
  if (hasLists) {
    const first = LEARNING_LISTS.map((k) => (Array.isArray(r[k]) ? r[k] : [])).find((v) => v.length);
    if (!first) return LEARNING_NEED_ONE;
    if (first[0] !== r.remark) return 'The share\'s remark is its first entry.';
  }
  return null;
}
/* LEARNING RATED BY MANAGEMENT, AND APPRECIATION POINTS (07-12-2026, Changes_B2C_07-12 §3).
   The person rates their own learning (the growth impact). An Admin, or a member given "Rate Learning
   (Appreciation)", rates it too — never their own, and only a share they can see (access.js scopes the
   rows). Both ratings, weighed by the firm's factors (config.appreciation), give the Appreciation Points;
   they are worked out and checked here, so a page cannot award itself more. A rating can be revised: the
   one it replaces goes into reviewHistory, which is only ever added to. */
const APPRECIATION_DEFAULTS = { selfWeight: 30, mgmtWeight: 70, pointsPerStar: 20 };
function appreciationConfig() {
  const c = ((storeValue('config', {}) || {}).appreciation) || {};
  const n = (v, d) => (isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
  const out = { selfWeight: n(c.selfWeight, APPRECIATION_DEFAULTS.selfWeight), mgmtWeight: n(c.mgmtWeight, APPRECIATION_DEFAULTS.mgmtWeight),
    pointsPerStar: n(c.pointsPerStar, APPRECIATION_DEFAULTS.pointsPerStar) };
  if (!(out.selfWeight + out.mgmtWeight > 0)) { out.selfWeight = APPRECIATION_DEFAULTS.selfWeight; out.mgmtWeight = APPRECIATION_DEFAULTS.mgmtWeight; }
  return out;
}
function appreciationOf(self, mgmt, w) {
  const score = Math.round(((Number(self) || 0) * w.selfWeight + mgmt * w.mgmtWeight) / (w.selfWeight + w.mgmtWeight) * 100) / 100;
  return { score, points: Math.round(score * w.pointsPerStar) };
}
function learningRaterOk(member) {
  if (!member) return true;                       // the API key itself (scripts, the page before sign-in)
  return member.role === 'Admin' || !!(member.adminFlags && member.adminFlags.rateLearning);
}
function learningReviewGuard(was, r, member) {
  const j = (v) => JSON.stringify(v === undefined ? null : v);
  const oldH = Array.isArray(was.reviewHistory) ? was.reviewHistory : [];
  const newH = r.reviewHistory === undefined || r.reviewHistory === null ? [] : r.reviewHistory;
  if (!Array.isArray(newH) || j(newH.slice(0, oldH.length)) !== j(oldH)) return 'a learning share\'s rating history is kept as it is (' + r.id + ')';
  if (j(was.review) === j(r.review)) return newH.length === oldH.length ? null : 'a learning share\'s rating history is kept as it is (' + r.id + ')';
  if (member && was.userId === member.id) return 'Your own learning is rated by your management, not by you.';
  if (!learningRaterOk(member)) return 'Only an Admin or a member allowed to rate learning can rate it.';
  const v = r.review;
  if (!v || typeof v !== 'object') return 'a rating cannot be removed once it is given — give a new one instead';
  if (!(Number.isInteger(v.rating) && v.rating >= 1 && v.rating <= 5)) return 'Rate the learning from 1 to 5 stars.';
  if (member && v.by !== member.id) return 'a rating is given in the rater\'s own name';
  if (!v.at || isNaN(Date.parse(v.at))) return 'a rating carries when it was given';
  if (v.note !== undefined && v.note !== null && (typeof v.note !== 'string' || v.note.length > 1000)) return 'The rating note can be up to 1000 characters.';
  if (Number(v.selfRating) !== Number(r.impact)) return 'a rating records the self-rating it was weighed with';
  const w = appreciationConfig();
  const a = learningEarns(r) ? appreciationOf(r.impact, v.rating, w) : { score: 0, points: 0 };   // a share of Break Downs only earns 0
  if (Number(v.selfWeight) !== w.selfWeight || Number(v.mgmtWeight) !== w.mgmtWeight || Number(v.pointsPerStar) !== w.pointsPerStar
    || Number(v.score) !== a.score || Number(v.points) !== a.points)
    return 'The appreciation points are worked out from the firm\'s factors (' + w.selfWeight + ' self : ' + w.mgmtWeight + ' management, ' + w.pointsPerStar + ' points a star) — reload and rate again.';
  if (was.review) {
    if (newH.length !== oldH.length + 1 || j(newH[newH.length - 1]) !== j(was.review)) return 'a revised rating keeps the one it replaces in the rating history';
  } else if (newH.length !== oldH.length) return 'a learning share\'s rating history is kept as it is (' + r.id + ')';
  return null;
}
function learningEditGuard(was, r, member) {
  const same = (k) => JSON.stringify(was[k] === undefined ? null : was[k]) === JSON.stringify(r[k] === undefined ? null : r[k]);
  const reviewWrong = learningReviewGuard(was, r, member);
  if (reviewWrong) return reviewWrong;
  const oldEdits = Array.isArray(was.edits) ? was.edits : [];
  const newEdits = r.edits === undefined || r.edits === null ? [] : r.edits;
  if (!Array.isArray(newEdits)) return 'a learning share\'s edit history must be a list';
  if (JSON.stringify(newEdits.slice(0, oldEdits.length)) !== JSON.stringify(oldEdits))
    return 'a learning share\'s edit history is kept as it is (' + r.id + ')';
  const changed = LEARNING_EDITABLE.some((k) => !same(k));
  if (!changed) {
    if (newEdits.length !== oldEdits.length || !same('editedAt') || !same('editedBy')) return 'a learning share\'s edit history is kept as it is (' + r.id + ')';
    return null;
  }
  if (member && r.userId !== member.id) return 'a learning share can only be updated by the person it belongs to';
  /* "only the same date edit": a share is updated only on the day it is for (the firm's date, BUSINESS_TZ). */
  if (bizNow().date !== was.date) return 'The learning for ' + was.date + ' can only be updated on that day.';
  const bad = learningValuesOk(r);
  if (bad) return bad;
  if (newEdits.length !== oldEdits.length + 1) return 'an update to a learning share adds one line to its edit history';
  const line = newEdits[newEdits.length - 1] || {};
  if (LEARNING_EDITABLE.some((k) => JSON.stringify(line[k] === undefined ? null : line[k]) !== JSON.stringify(was[k] === undefined ? null : was[k])))
    return 'an update to a learning share keeps the answers as they were before it';
  if (!r.editedAt || line.at !== r.editedAt) return 'an update to a learning share is stamped with when it was made';
  return null;
}
function learningGuard(before, after, member) {
  let old, next;
  try { old = JSON.parse(before || '[]'); } catch (e) { old = []; }
  try { next = JSON.parse(after); } catch (e) { return 'that is not valid JSON'; }
  if (!Array.isArray(next)) return 'the learning shares must be a list';
  if (!next.length) return null;                       // a full wipe (Reset System)
  if (!Array.isArray(old)) old = [];
  const byId = new Map(old.filter((r) => r && r.id).map((r) => [r.id, r]));
  const days = new Map();
  old.forEach((r) => { if (r && r.userId && r.date) days.set(r.userId + '|' + r.date, r.id); });
  const seen = new Set();
  for (const r of next) {
    if (!r || !r.id) return 'a learning share has no id';
    seen.add(r.id);
    const was = byId.get(r.id);
    if (was) {
      for (const k of LEARNING_FIXED) {
        if (JSON.stringify(was[k] === undefined ? null : was[k]) !== JSON.stringify(r[k] === undefined ? null : r[k]))
          return 'a learning share is not changed once it is shared (' + r.id + ' tried to change ' + k + ')';
      }
      const wrong = learningEditGuard(was, r, member);
      if (wrong) return wrong;
      continue;
    }
    if (member && r.userId !== member.id) return 'a learning share can only be written by the person it belongs to';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ''))) return 'a learning share needs the date it is for';
    /* 05-12-2026: the remark is mandatory on a new share (shares made before stay as they are). */
    const bad = learningValuesOk(r);
    if (bad) return bad;
    if (r.edits !== undefined && !(Array.isArray(r.edits) && !r.edits.length)) return 'a new learning share has no edit history';
    if ((r.review !== undefined && r.review !== null) || (r.reviewHistory !== undefined && !(Array.isArray(r.reviewHistory) && !r.reviewHistory.length)))
      return 'a new learning share is rated by management after it is shared';
    const day = r.userId + '|' + r.date;
    if (days.has(day)) return 'The learning share for ' + r.date + ' has already been submitted — it is shared once a day.';
    days.set(day, r.id);
  }
  for (const r of old) if (r && r.id && !seen.has(r.id)) return 'a learning share cannot be removed (' + r.id + ')';
  return null;
}
function attendanceGuard(before, after) {
  let old;
  try { old = JSON.parse(before || '[]'); } catch (e) { return null; }
  let next;
  try { next = JSON.parse(after); } catch (e) { return 'that is not valid JSON'; }
  if (!Array.isArray(old) || !Array.isArray(next)) return null;
  if (!next.length) return null;                       // a full wipe: see above
  const byId = new Map(old.filter((r) => r && r.id).map((r) => [r.id, r]));
  const seen = new Set();
  for (const row of next) {
    if (!row || !row.id) continue;
    seen.add(row.id);
    const was = byId.get(row.id);
    if (!was) {                                        // a new day
      // 08-12-2026: HR Setup can switch Punch In / Punch Out off for chosen people — no new day is punched for them
      if (row.userId && (hrConfigNow().punchExempt || []).indexOf(row.userId) >= 0)
        return 'Punch In / Punch Out is switched off for this person (HR Setup).';
      if (Array.isArray(row.sessions) && row.sessions.length > 1)
        return 'attendance ' + row.id + ' tried to start a day with more than one punch-in';
      continue;
    }
    if (row.userId !== was.userId || row.date !== was.date)
      return 'attendance ' + row.id + ' tried to move to another person or another date';
    const oldS = Array.isArray(was.sessions) ? was.sessions : [];
    const newS = Array.isArray(row.sessions) ? row.sessions : [];
    if (newS.length < oldS.length)
      return 'attendance ' + row.id + ' tried to drop a session';
    if (newS.length > oldS.length && oldS.length >= 1)
      return 'attendance ' + row.id + ' already has a punch-in for that day';
    for (let i = 0; i < oldS.length; i++) {
      const a = oldS[i] || {}, b = newS[i] || {};
      const moved = attendanceOutMoved(a, b);
      if (!moved && JSON.stringify(a.outHistory || []) !== JSON.stringify(b.outHistory || []))
        return 'attendance ' + row.id + ' tried to change an earlier punch-out';
      for (const k of ATT_FIXED) {
        const had = a[k] !== undefined && a[k] !== null;
        if (!had) continue;                            // not set yet: may be set now
        if (moved && ATT_OUT.includes(k)) continue;    // a later punch-out, the earlier one kept
        if (JSON.stringify(a[k]) !== JSON.stringify(b[k]))
          return 'attendance ' + row.id + ' tried to change a recorded ' + k;
      }
    }
  }
  for (const r of old) if (r && r.id && !seen.has(r.id))
    return 'attendance ' + r.id + ' was dropped';
  return null;
}

/* A CLIENT RECORD IS CHECKED HERE TOO, NOT ONLY IN THE FORM.

   The Add New Client form checks every box as it is typed. This is the
   half that cannot be bypassed: whatever arrives as the clients store is
   read again, and a value that breaks one of the form's rules is refused
   before it reaches data.json.

   Only what CHANGED is judged — a field on a record that this write does
   not touch is left alone, so a client saved years ago with an
   eleven-digit mobile does not stop somebody else's edit of a different
   client. And the full Aadhaar number never belongs in this store at all:
   it lives in the vault below, and only its last four digits come here. */
const CLIENT_RULES = {
  cmsName:      { test: (v) => /[A-Za-z]/.test(v) && /^[A-Za-z][A-Za-z .'\-]*$/.test(v), message: 'Please enter a valid client name.' },
  mobile:       { kind: 'mobile', message: 'Please enter a valid 10-digit mobile number.' },
  secondMobile: { kind: 'mobile', message: 'Please enter a valid 10-digit mobile number.' },
  email:        { kind: 'email', message: 'Please enter a valid email address.' },
  pan:          { kind: 'pan', message: 'Please enter a valid PAN number.' },
  aadhaar:      { test: (v) => /^[0-9]{4}$/.test(v), message: 'Only the last four digits of an Aadhaar number are kept on a client record.' },
  mailingZip:   { test: (v) => /^[1-9][0-9]{5}$/.test(v), message: 'Please enter a valid 6-digit PIN code.' },
  ifsc:         { test: (v) => /^[A-Z]{4}0[A-Z0-9]{6}$/i.test(v), message: 'Please enter a valid IFSC code.' },
  accNo:        { test: (v) => /^[0-9]{9,18}$/.test(v), message: 'Please enter a valid bank account number.' },
  uccNo:        { test: (v) => /^[A-Za-z0-9]{3,20}$/.test(v), message: 'Please enter a valid UCC number.' },
};
function clientsGuard(before, after, strict) {
  let old;
  try { old = JSON.parse(before || '[]'); } catch (e) { old = []; }
  let next;
  try { next = JSON.parse(after); } catch (e) { return null; }
  if (!Array.isArray(next)) return null;
  const byId = new Map((Array.isArray(old) ? old : []).filter((r) => r && r.id).map((r) => [r.id, r]));
  const problems = [];
  const uccSeen = new Map();
  next.forEach((r) => {
    if (r && !r.deletedAt && r.uccNo) {
      const k = String(r.uccNo).trim().toUpperCase();
      uccSeen.set(k, (uccSeen.get(k) || 0) + 1);
    }
  });
  for (const row of next) {
    if (!row || typeof row !== 'object' || row.deletedAt) continue;
    const was = byId.get(row.id) || {};
    /* Other screens (imports, quick edits, workflows) write clients too and
       were never held to the form's rules; holding them now would refuse a
       whole import over one odd name. Those writes get the one rule that
       is about privacy, not tidiness: a full Aadhaar number is cut to its
       last four digits instead of being stored. */
    if (!strict) {
      if (row.aadhaar != null && /^[0-9]{12}$/.test(String(row.aadhaar).replace(/\s/g, '')))
        row.aadhaar = String(row.aadhaar).replace(/\s/g, '').slice(-4);
      continue;
    }
    for (const [k, rule] of Object.entries(CLIENT_RULES)) {
      const v = row[k];
      if (v === undefined || v === null || String(v).trim() === '') continue;
      if (String(v) === String(was[k] === undefined || was[k] === null ? '' : was[k])) continue;
      const s = String(v).trim();
      const ok = rule.kind ? checkValue(rule.kind, s).ok : rule.test(s);
      if (!ok) problems.push((row.cmsName || row.id) + ' — ' + rule.message);
      if (k === 'uccNo' && ok && uccSeen.get(s.toUpperCase()) > 1)
        problems.push((row.cmsName || row.id) + ' — UCC ' + s + ' is already on another client.');
    }
  }
  return problems.length ? { problems } : { value: strict ? after : JSON.stringify(next) };
}
/* THE SAME RULES FOR A PATCH, ON THE ROWS (15-12-2026). Reported: a CIF took a long time to submit and to
   come back. Every client save — a CIF, a stage move, one field — parsed the whole client list (6 MB live)
   twice here and turned it into text again, and because that text was new the save then parsed it twice
   more to stamp it: about 1–1.7 s a save on the live server, each one holding everybody else up. A patch
   changes only its touched rows, and every other row is the row on file, which these rules already let
   through; so the form's rules are checked on the touched rows (against what they were), the UCC count on
   the whole list as it is, and a full Aadhaar number is cut on any row — a row that is not touched gets a
   copy, never a change to the shared row, and is stamped and recorded like a touched one, as before.
   list: the patched list (changed in place); oldRows: each touched row as it was; touched: their ids. */
function clientsGuardPatch(list, oldRows, touched, strict) {
  const problems = [];
  if (strict) {
    const uccSeen = new Map();
    list.forEach((r) => {
      if (r && !r.deletedAt && r.uccNo) { const k = String(r.uccNo).trim().toUpperCase(); uccSeen.set(k, (uccSeen.get(k) || 0) + 1); }
    });
    list.forEach((row) => {
      const k = rowKey(row);
      if (k === null || !touched.has(k) || typeof row !== 'object' || row.deletedAt) return;
      const was = oldRows.get(k) || {};
      for (const [f, rule] of Object.entries(CLIENT_RULES)) {
        const v = row[f];
        if (v === undefined || v === null || String(v).trim() === '') continue;
        if (String(v) === String(was[f] === undefined || was[f] === null ? '' : was[f])) continue;
        const sv = String(v).trim();
        const ok = rule.kind ? checkValue(rule.kind, sv).ok : rule.test(sv);
        if (!ok) problems.push((row.cmsName || row.id) + ' — ' + rule.message);
        if (f === 'uccNo' && ok && uccSeen.get(sv.toUpperCase()) > 1)
          problems.push((row.cmsName || row.id) + ' — UCC ' + sv + ' is already on another client.');
      }
    });
    return problems.length ? { problems } : {};
  }
  for (let i = 0; i < list.length; i++) {
    const row = list[i];
    if (!row || typeof row !== 'object' || row.deletedAt || row.aadhaar == null) continue;
    const a = String(row.aadhaar).replace(/\s/g, '');
    if (!/^[0-9]{12}$/.test(a)) continue;
    const k = rowKey(row);
    if (k !== null && touched.has(k)) { row.aadhaar = a.slice(-4); continue; }
    list[i] = Object.assign({}, row, { aadhaar: a.slice(-4) });
    if (k !== null) { touched.add(k); if (!oldRows.has(k)) oldRows.set(k, row); }
  }
  return {};
}

/* WHEN A PUNCH IS ALLOWED, decided here and not only by a greyed-out button.
   A new punch in has to land inside the punch clock's hours on the firm's
   clock, on a day there is attendance, by somebody not on an approved
   full-day leave, and be stamped with the time it actually happened. A punch
   out has to land before the clock closes. Rows for other days (a restore,
   an import) are not judged: only a punch made today is a punch made now. */
function attendanceRulesGuard(before, after) {
  let old, next;
  try { old = JSON.parse(before || '[]'); next = JSON.parse(after); } catch (e) { return null; }
  if (!Array.isArray(old) || !Array.isArray(next)) return null;
  const now = bizNow();
  const cfg = hrConfigNow();
  const from = minsOf(cfg.day.from), until = minsOf(cfg.day.until);
  const byId = new Map(old.filter((r) => r && r.id).map((r) => [r.id, r]));
  for (const row of next) {
    if (!row || !row.id || row.date !== now.date) continue;
    const was = byId.get(row.id) || {};
    const oldS = Array.isArray(was.sessions) ? was.sessions : [];
    const newS = Array.isArray(row.sessions) ? row.sessions : [];
    if (newS.length > oldS.length) {
      const closed = cfg.compOffEnabled ? '' : hrClosedWhy(row.date, cfg);
      if (closed) return 'You cannot punch in today. ' + closed;
      const leave = hrApprovedLeave(row.userId, row.date);
      if (leave && !hrLeaveIsHalf(leave, cfg))
        return 'You cannot punch in today: you are on approved leave' + (leave.type ? ' (' + leave.type + ')' : '') + '.';
      if (now.mins < from) return 'Punch In opens at ' + cfg.day.from + '.';
      if (now.mins >= until) return 'The punch clock closed at ' + cfg.day.until + ' today.';
      const at = new Date((newS[newS.length - 1] || {}).in).getTime();
      // (The test suites lay down days punched in hours ago to drive; they run with CRM_ATTENDANCE_ANY_DAY=1.)
      if (process.env.CRM_ATTENDANCE_ANY_DAY !== '1' && (!isFinite(at) || Math.abs(Date.now() - at) > 10 * 60000))
        return 'A punch in has to carry the time it was made.';
    }
    for (let i = 0; i < Math.min(oldS.length, newS.length); i++) {
      const a = oldS[i] || {}, b = newS[i] || {};
      if (b.out && b.out !== a.out) {
        if (!cfg.compOffEnabled && hrClosedWhy(row.date, cfg)) return 'You cannot punch out today. ' + hrClosedWhy(row.date, cfg);
        if (now.mins >= until) return 'Punch Out closed at ' + cfg.day.until + '. Ask for a regularization if your last punch out is wrong.';
      }
    }
  }
  return null;
}

/* A service task's Due Date cannot be earlier than its Assigned Date. Only a
   task this write adds, or whose dates it changes, is judged: an old row
   with odd dates does not block somebody else's edit. */
/* WHO A TASK MAY BE GIVEN TO (04-12-2026): anybody, whatever their position in the reporting line —
   the firm asked for it. The "your own level or below" check (01-12-2026) is no longer held here. */
function tasksGuard(before, after, member, fromForm, formRecord) {
  let old, next;
  try { old = JSON.parse(before || '[]'); next = JSON.parse(after); } catch (e) { return null; }
  if (!Array.isArray(next)) return null;
  const byId = new Map((Array.isArray(old) ? old : []).filter((r) => r && r.id).map((r) => [r.id, r]));
  /* An Assigned Date in the past is allowed (27-11-2026, asked for by the firm). */
  for (const t of next) {
    if (!t || t.deletedAt || !t.assignedDate || !t.dueDate) continue;
    const was = byId.get(t.id);
    if (was && was.assignedDate === t.assignedDate && was.dueDate === t.dueDate) continue;
    if (String(t.dueDate).slice(0, 10) < String(t.assignedDate).slice(0, 10))
      return 'Due Date cannot be earlier than Assigned Date. Please select a valid Due Date.'
        + (t.id ? ' (' + t.id + (t.taskType ? ', ' + t.taskType : '') + ')' : '');
  }
  return null;
}

/* ---------------------------------------------------------------------
   DBT → DST ON THE EXECUTION DATE (08-12-2026).

   A DBT entry showed in the DJT only on the day it was logged. Each open
   entry with an execution date now has a DST of its own ("Execute DBT")
   with one sub-task on the execution date, given to whoever logged it, so
   the work is on their DJT the day it has to be done. Kept in step here,
   on the server, after every write of the business entries, whichever
   screen or import wrote them:
   - the execution date changes → the open sub-task (and the DST's due date) move with it;
   - the entry is completed → both are marked Completed;
   - the entry is declined or deleted → both are Cancelled.
   Fixed ids (DST-DBT-<entry id>, …-EX) mean two writes at once can never
   make two. Entries executed before DBT_EXEC_TASKS_FROM are left alone, so
   old business does not flood anybody's list. Setup › Automations
   "Execute DBT" switches it off; tasks already made are kept.
   --------------------------------------------------------------------- */
const DBT_EXEC_TASKS_FROM = '2026-12-08';
function businessStatusLabels() {
  const rec = (storeValue('settings', {}) || {})['business.statuses'];
  const list = rec && Array.isArray(rec.value) ? rec.value.filter((i) => i && i.label && i.isActive !== false && !i.isArchived).map((i) => i.label) : [];
  return list.length ? list : ['Pending from Client Consent', 'Not Started', 'In Process', 'Completed', 'Declined'];
}
function businessDoneLabel() {
  const list = businessStatusLabels();
  if (list.includes('Completed')) return 'Completed';
  const live = list.filter((x) => !/declin|reject|refus|cancel/i.test(String(x)));
  return live[live.length - 1] || list[list.length - 1] || 'Completed';
}
function dbtExecTaskIds(entryId) { return { parent: 'DST-DBT-' + entryId, sub: 'DST-DBT-' + entryId + '-EX' }; }
function dbtExecDescription(e) {
  const amt = Number(String(e.amount == null ? '' : e.amount).replace(/[^0-9.\-]/g, '')) || 0;
  return 'Execute DBT ' + e.id + ': ' + [e.productCategory || 'Business', e.transactionType, amt ? '₹' + amt.toLocaleString('en-IN') : '']
    .filter(Boolean).join(' · ');
}
function dbtExecutionSync(entries) {
  if (!automationTaskOn('dbtExecution')) return 0;
  const list = Array.isArray(entries) ? entries : storeList('businessEntries');
  const tasks = storeList('tasks');
  const byId = new Map(tasks.filter((t) => t && t.id).map((t) => [t.id, t]));
  const done = businessDoneLabel();
  const now = new Date().toISOString();
  const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');
  const closed = (t) => t && (t.overallStatus === 'Completed' || t.overallStatus === 'Cancelled');
  let changed = 0;
  const set = (t, k, v) => { if (t[k] !== v) { t[k] = v; t.updatedAt = now; changed++; } };
  for (const e of list) {
    if (!e || !e.id || e.dbtRollup || (e.deletedAt && e.deleteHiddenAt && !byId.has(dbtExecTaskIds(e.id).parent))) continue;
    const ids = dbtExecTaskIds(e.id);
    const parent = byId.get(ids.parent), sub = byId.get(ids.sub);
    const exec = day(e.executionDate);
    const gone = (!!e.deletedAt && !e.deleteHiddenAt) || /declin|reject|refus/i.test(String(e.status || ''));   // a delete still waiting for approval is not gone yet
    const isDone = !gone && e.status === done;
    if (!parent && !sub) {
      if (gone || isDone || !exec || exec < DBT_EXEC_TASKS_FROM || !e.createdBy) continue;
      const logged = day(e.loggedDate) || day(e.createdAt) || exec;
      const start = logged <= exec ? logged : exec;
      const base = { taskType: 'Execute DBT', clientId: e.clientId || '', leadId: e.leadId || '', assignTo: e.createdBy,
        urgencyLevel: 'High', overallStatus: 'Not Started', dbtEntryId: e.id, createdBy: e.createdBy, createdAt: now, autoCreated: 'dbtExecution' };
      const p = Object.assign({}, base, { id: ids.parent, assignedDate: start, dueDate: exec, description: dbtExecDescription(e) });
      const s2 = Object.assign({}, base, { id: ids.sub, parentTaskId: ids.parent, assignedDate: exec, dueDate: exec, dbtExecDate: exec,
        description: 'Execute on ' + exec + ' — ' + dbtExecDescription(e).replace(/^Execute /, '') });
      tasks.push(p, s2); byId.set(p.id, p); byId.set(s2.id, s2); changed += 2;
      continue;
    }
    for (const t of [parent, sub]) {
      if (!t || t.deletedAt || closed(t)) continue;
      if (gone) { set(t, 'overallStatus', 'Cancelled'); set(t, 'statusRemarks', 'The DBT entry ' + e.id + ' was ' + (e.deletedAt ? 'deleted' : 'declined') + '.'); continue; }
      if (isDone) { set(t, 'overallStatus', 'Completed'); if (!t.completedAt) set(t, 'completedAt', now); if (!t.completedBy) set(t, 'completedBy', t.assignTo || ''); continue; }
    }
    /* The execution date moved: the open sub-task goes to the new day (a day it was carried to by hand
       stays, until the execution date itself changes again). */
    if (!gone && !isDone && exec && sub && !sub.deletedAt && !closed(sub) && sub.dbtExecDate !== exec) {
      set(sub, 'assignedDate', exec); set(sub, 'dueDate', exec); set(sub, 'dbtExecDate', exec);
      set(sub, 'description', 'Execute on ' + exec + ' — ' + dbtExecDescription(e).replace(/^Execute /, ''));
      if (parent && !parent.deletedAt && !closed(parent)) {
        if (day(parent.assignedDate) > exec) set(parent, 'assignedDate', exec);
        set(parent, 'dueDate', exec);
      }
    }
  }
  if (changed) { putList('tasks', tasks); writeToDisk(); }
  return changed;
}

// Leave: one active request per person per date. A new or changed request
// that is Pending or Approved must not overlap another Pending or Approved
// request of the same person. Rows already on the server count even when the
// page sending this write never saw them, so two requests sent at the same
// moment cannot both land. Untouched older rows are left as they are.
function leaveGuard(before, after) {
  let old, next;
  try { old = JSON.parse(before || '[]'); next = JSON.parse(after); } catch (e) { return null; }
  if (!Array.isArray(next)) return null;
  const ACTIVE = ['Pending', 'Approved'];
  const day = (v) => String(v || '').slice(0, 10);
  const byId = new Map((Array.isArray(old) ? old : []).filter((r) => r && r.id).map((r) => [r.id, r]));
  const all = new Map(byId);
  next.forEach((r) => { if (r && r.id) all.set(r.id, r); });
  /* Cancelling: the request must say which dates went, those dates must be
     its own, and whatever is kept is written as requests that sit inside
     the original and on none of the cancelled dates. */
  const CANCELLED = ['Cancelled', 'Partially Cancelled'];
  const datesOf = (r) => {
    const out = [], d = new Date(day(r.from) + 'T00:00:00Z'), end = day(r.to || r.from);
    for (let i = 0; i < 400 && !isNaN(d) && d.toISOString().slice(0, 10) <= end; i++) {
      out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1);
    }
    return out;
  };
  for (const r of next) {
    if (!r || !r.id) continue;
    const was = byId.get(r.id);
    if (was && ACTIVE.indexOf(was.status) >= 0 && CANCELLED.indexOf(r.status) >= 0) {
      const c = r.cancellation || {};
      const own = datesOf(was);
      if (!Array.isArray(c.dates) || !c.dates.length) return 'A cancelled leave must say which dates were cancelled.';
      if (c.dates.some((d) => own.indexOf(day(d)) < 0)) return 'Only dates inside the leave itself can be cancelled.';
      const kept = own.filter((d) => c.dates.map(day).indexOf(d) < 0);
      if ((r.status === 'Cancelled') !== (kept.length === 0))
        return r.status === 'Cancelled' ? 'Some dates of this leave are still kept, so it is Partially Cancelled, not Cancelled.'
          : 'Every date of this leave was cancelled, so it is Cancelled, not Partially Cancelled.';
    }
    if (!was && r.remainderOf && ACTIVE.indexOf(r.status) >= 0) {
      const o = all.get(r.remainderOf);
      if (!o || CANCELLED.indexOf(o.status) < 0) return 'Kept dates can only follow a cancellation of the leave they belong to.';
      const own = datesOf(o), gone = ((o.cancellation || {}).dates || []).map(day);
      if (datesOf(r).some((d) => own.indexOf(d) < 0 || gone.indexOf(d) >= 0))
        return 'The kept dates must lie inside the original leave and not on a cancelled date.';
    }
  }
  /* Work is not delegated to somebody who has applied for leave on any of the same dates — Pending,
     Approved or Rejected (26-11-2026). Checked on a new request, so two people applying at once
     cannot both get through; older requests are not looked at again. */
  const CLASHES = ['Pending', 'Approved', 'Rejected'];
  for (const r of next) {
    if (!r || !r.id || byId.has(r.id) || r.delegated !== 'Yes' || !r.handoverTo || !r.from) continue;
    const a1 = day(r.from), a2 = day(r.to || r.from);
    for (const o of all.values()) {
      if (!o || o.id === r.id || o.userId !== r.handoverTo || o.deletedAt || CLASHES.indexOf(o.status) < 0 || !o.from) continue;
      const b1 = day(o.from), b2 = day(o.to || o.from);
      if (a1 <= b2 && b1 <= a2)
        return 'The person chosen for your delegated work has applied for leave on ' + b1 + (b2 !== b1 ? ' to ' + b2 : '')
          + ' (' + o.status + '), which overlaps ' + a1 + (a2 !== a1 ? ' to ' + a2 : '') + '. Choose another colleague.';
    }
  }
  for (const r of next) {
    if (!r || !r.id || ACTIVE.indexOf(r.status) < 0 || !r.from) continue;
    const was = byId.get(r.id);
    if (was && was.status === r.status && day(was.from) === day(r.from) && day(was.to) === day(r.to)) continue;
    const a1 = day(r.from), a2 = day(r.to || r.from);
    for (const o of all.values()) {
      if (!o || o.id === r.id || o.userId !== r.userId || ACTIVE.indexOf(o.status) < 0 || !o.from) continue;
      const b1 = day(o.from), b2 = day(o.to || o.from);
      if (a1 <= b2 && b1 <= a2)
        return 'Leave is already ' + (o.status === 'Approved' ? 'approved' : 'requested') + ' for ' + b1
          + (b2 !== b1 ? ' to ' + b2 : '') + ', which overlaps ' + a1 + (a2 !== a1 ? ' to ' + a2 : '')
          + '. Choose dates that do not overlap, or cancel the earlier request first.';
    }
  }
  return null;
}

// Comp-off: one record per person per extra working day, so the same day
// can never be credited twice, and a decided record keeps the credit it was
// decided at. Untouched older rows are left as they are.
function compOffGuard(before, after) {
  let old, next;
  try { old = JSON.parse(before || '[]'); next = JSON.parse(after); } catch (e) { return null; }
  if (!Array.isArray(next)) return null;
  const byId = new Map((Array.isArray(old) ? old : []).filter((r) => r && r.id).map((r) => [r.id, r]));
  const seen = new Map();
  for (const r of next) {
    if (!r || !r.id || !r.userId || !r.date) continue;
    const k = r.userId + '|' + String(r.date).slice(0, 10);
    if (seen.has(k)) return 'Comp-off for ' + String(r.date).slice(0, 10) + ' is already recorded. One day can be credited only once.';
    seen.set(k, r.id);
    const was = byId.get(r.id);
    if (was && ['Approved', 'Rejected'].indexOf(was.status) >= 0
        && (was.status !== r.status || Number(was.credit) !== Number(r.credit)))
      return 'This comp-off was already ' + was.status.toLowerCase() + ' and cannot be changed.';
  }
  return null;
}

// PUT /api/storage/:key  body: { value: "..." } -> { key, value }
/* A SAVE NEVER DROPS A RECORD IT DID NOT MEAN TO.

   The browser saves a store by sending the whole list it holds. A tab a
   moment behind — a colleague created a lead a minute ago and this tab has
   not read it yet — sent a list without that lead, and replacing the store
   with it deleted the lead. A read that failed was worse: the tab took the
   store for empty, and its next save sent back almost nothing. That is how
   records "deleted themselves".

   So a list of records is merged, not replaced: a record the server holds
   that is missing from what was sent is kept, unless the browser says it
   removed it (body.removed — the ids it had read and has taken out: a
   purge, a merge, a lead converted to a client). A reset or a restore,
   which really do mean "this and nothing else", says so with
   X-CRM-Replace. Edits to the same record are still the newest save's. */
/* =====================================================================
   SAVING WITHOUT OVERWRITING ANYBODY (changes 14-11-2026)

   A browser used to send a whole store — every lead, every client — on
   every save, and the server took its copy of every record. A tab that had
   missed an update (asleep in the background, its live connection dropped)
   then put its old copies back over newer ones the moment it saved
   anything at all: a lead qualified a minute earlier went back to "Ready
   for Qualification", an FQ result that had come in vanished.

   Two rules now, on the side that cannot be bypassed:

   1. A patch. A browser sends only what it changed — the records it added,
      and for each record it edited only the fields it edited — and the
      server applies those fields to the record as it holds it now. Fields
      nobody touched stay as they are, whoever changed them last. Two people
      editing different fields of one record both keep their change.

   2. A stamp. Every record carries _mt, set here whenever the record
      changes. A whole-store write (a tab still running the old page, a
      reset) whose copy of a record is older than the stored one does not
      replace it: the stored record is kept, and the tab is sent it.
   ===================================================================== */
/* ---- THE BUILD A PAGE WAS LOADED FROM (changes 16-11-2026) ----------
   A tab opened before an update keeps running the code it was opened
   with, and an old page saves the old way: whole lists, its own copies of
   every record. Left alone, one such tab — on a desk nobody has touched
   since last week — puts old stages and old values back over everybody's
   newer work every time it saves anything. So every page says which build
   it came from, and a save from any other build is refused: the page keeps
   its work, says so, and asks to be reloaded. */
const BUILD_ID = (() => {
  const h = crypto.createHash('sha1');
  ['server.js', 'public/index.html', 'public/client-import.js', 'public/multi-asset.js', 'public/rta-mail.js', 'rta-mail.js', 'nse-mcp.js', 'public/nse-mcp.js', 'public/nse-mf.js', 'sms-gateway.js', 'public/client-merge.js', 'public/import-compare.js', 'public/book-aum.js', 'public/import-templates.js', 'public/import-management.js', 'public/marketing-creatives.js', 'public/systematic-plans.js', 'public/pagination.js', 'public/record-notes.js', 'public/skill-center.js', 'public/upskill.js', 'public/adv-filter.js', 'public/skill-center.css', 'public/sdc-video-library.js', 'skill-center-server.js', 'lms-videos.js', 'public/review/review-report.js', 'public/dept-arch.js', 'public/cms-audit.js', 'public/field-detect.js', 'public/rms-conversion.js', 'public/resources.js', 'public/custom-report.js', 'public/task-approvals.js', 'public/data-access.js', 'client-docs-server.js']
    .forEach((f) => { try { h.update(fs.readFileSync(path.join(__dirname, f))); } catch (e) { /* a file that is not there is not part of the build */ } });
  return h.digest('hex').slice(0, 12);
})();
function buildRefusal(req) {
  if (process.env.CRM_BUILD_GATE === 'off') return null;
  const b = req.get('X-CRM-Build') || '';
  /* A page that knows its build carries it stamped in (sendPage) and says so.
     One that only asked the server is a copy from before 19-11-2026 that may
     be running older code than its answer: refused as outdated, reloaded. */
  if (b === BUILD_ID && req.get('X-CRM-Stamped') === '1') return null;
  return { error: 'outdated', reload: true, build: BUILD_ID,
    message: 'BOSS has been updated since this page was opened. Reload the page to keep saving — what you changed is kept and is sent once it has reloaded.' };
}

/* ---- EVERY CHANGE, KEPT (changes 16-11-2026) ---------------------------
   Every record a save changes, adds or removes is written to a history file
   next to the database — who, when, and for each field what it was and
   what it became; a removed record in full. Nothing in it is ever
   rewritten. It is what an administrator reads a record's earlier versions
   from, undoes a change with, and brings a deleted record back from. One
   file a month. */
const HISTORY_DIR = path.join(path.dirname(DB_FILE), 'history');
const HISTORY_SKIP = new Set(['auditLog', 'notifications', 'errorLog', 'apiReqLog', 'apiSyncRuns', 'settingsAudit',
  'automationExecutionLog', 'exportHistory', 'hrAttendance', 'changeLog']);
const HISTORY_SKIP_PREFIX = /^(assetRows|assetFile|importReport|importFailed|queryFile|reviewFile|creativeFile|cifFile)\./;
const HISTORY_QUIET_FIELDS = new Set(['_mt', 'updatedAt', 'updatedBy']);
function historyFile(d) { return path.join(HISTORY_DIR, (d || new Date()).toISOString().slice(0, 7) + '.jsonl'); }
function historyCap(v) { const t = JSON.stringify(v === undefined ? null : v); return t && t.length > 20000 ? '[' + t.length + ' characters — too large to keep in the history]' : v; }
function writeHistory(key, beforeText, afterValue, by, onlyIds, beforeParsed) {
  try {
    if (HISTORY_SKIP.has(key) || HISTORY_SKIP_PREFIX.test(key)) return;
    const before = beforeParsed !== undefined ? beforeParsed : parseOr(beforeText === undefined ? 'null' : beforeText, null);
    const at = new Date().toISOString();
    const lines = [];
    const entry = (o) => lines.push(JSON.stringify(Object.assign({ hid: at.replace(/\D/g, '').slice(0, 17) + '-' + crypto.randomBytes(3).toString('hex'), at, key, by: by || '' }, o)));
    if (Array.isArray(afterValue)) {
      const was = new Map();
      (Array.isArray(before) ? before : []).forEach((r) => { const k = rowKey(r); if (k !== null) was.set(k, r); });
      const now = new Set();
      afterValue.forEach((r) => {
        const k = rowKey(r); if (k === null) return;
        now.add(k);
        if (onlyIds && !onlyIds.has(k) && !was.has(k)) return;   // the stored row itself: nothing changed in it
        const old = was.get(k);
        if (!old) { if (Array.isArray(before)) entry({ id: k, op: 'add' }); return; }
        const fromV = {}, toV = {};
        new Set(Object.keys(old).concat(Object.keys(r))).forEach((f) => {
          if (HISTORY_QUIET_FIELDS.has(f)) return;
          if (JSON.stringify(old[f]) === JSON.stringify(r[f])) return;
          fromV[f] = historyCap(old[f] === undefined ? null : old[f]); toV[f] = historyCap(r[f] === undefined ? null : r[f]);
        });
        if (Object.keys(toV).length) entry({ id: k, op: 'update', before: fromV, after: toV });
      });
      was.forEach((old, k) => { if (!now.has(k)) entry({ id: k, op: 'remove', record: old }); });
    } else if (afterValue && typeof afterValue === 'object' && before && typeof before === 'object' && !Array.isArray(before)) {
      new Set(Object.keys(before).concat(Object.keys(afterValue))).forEach((f) => {
        if (JSON.stringify(before[f]) === JSON.stringify(afterValue[f])) return;
        entry({ id: f, op: 'update', before: { value: historyCap(before[f] === undefined ? null : before[f]) }, after: { value: historyCap(afterValue[f] === undefined ? null : afterValue[f]) } });
      });
    }
    if (!lines.length) return;
    fs.mkdirSync(HISTORY_DIR, { recursive: true });
    fs.appendFile(historyFile(), lines.join('\n') + '\n', (err) => { if (err) console.error('history not written', err.message); });
  } catch (e) { console.error('history', e && e.message); }
}
function readHistory(filter, limit) {
  const out = [];
  let files = [];
  try { files = fs.readdirSync(HISTORY_DIR).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f)).sort().reverse(); } catch (e) { return out; }
  for (const f of files.slice(0, 6)) {
    let text = '';
    try { text = fs.readFileSync(path.join(HISTORY_DIR, f), 'utf8'); } catch (e) { continue; }
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      if (!lines[i]) continue;
      let e; try { e = JSON.parse(lines[i]); } catch (x) { continue; }
      if (filter(e)) out.push(e);
    }
    if (out.length >= limit) break;
  }
  return out;
}
/* A save that would take out many records at once is the shape a bug takes,
   not a person: refused unless the page says it means it (it asks first). */
const BULK_REMOVE_LIMIT = 20;

let mtLast = 0;
function nextMt() { const n = Date.now(); mtLast = n > mtLast ? n : mtLast + 1; return mtLast; }
function rowKey(r) { return r && typeof r === 'object' && r.id !== undefined && r.id !== null ? String(r.id) : null; }
function sameRow(a, b) {
  if (!a || !b) return false;
  const strip = (r) => { const o = Object.assign({}, r); delete o._mt; return JSON.stringify(o); };
  return strip(a) === strip(b);
}
/* Stamp the records that changed between two versions of a list. */
/* onlyIds (a patch's touched rows): every other row is the stored row itself,
   so it is not compared — comparing all of them, each turned into text twice,
   was most of a save's time on a large list (01-12-2026). */
function stampRows(beforeList, afterList, onlyIds) {
  if (!Array.isArray(afterList)) return afterList;
  const was = new Map();
  (Array.isArray(beforeList) ? beforeList : []).forEach((r) => { const k = rowKey(r); if (k !== null && (!onlyIds || onlyIds.has(k))) was.set(k, r); });
  const mt = nextMt();
  return afterList.map((r) => {
    const k = rowKey(r);
    if (k === null) return r;
    if (onlyIds && !onlyIds.has(k)) return r;
    const old = was.get(k);
    if (old && sameRow(old, r)) return old._mt !== undefined && r._mt !== old._mt ? Object.assign({}, r, { _mt: old._mt }) : r;
    return Object.assign({}, r, { _mt: mt });
  });
}
function parseOr(text, fallback) { try { const v = JSON.parse(text); return v === undefined ? fallback : v; } catch (e) { return fallback; } }
/* The stores whose save guards read the saved text (the PUT handler below): a patch to any other store is
   turned into text once, after stamping. */
const SAVE_GUARDED_TEXT = new Set(['hrAttendance', 'hrLearning', 'hrLeave', 'hrCompOff', 'tasks', 'clients']);
/* ONLY NEW ROWS, WRITTEN WITHOUT READING THE LIST (04-12-2026). On the live server every action adds an
   audit line to a 10 MB list, and each save parsed it, rebuilt it and turned it into text twice — about
   0.4 s with the server answering nobody, many times a minute. A save that only adds rows, none of whose
   ids is anywhere in the stored text (so none can already be there), is the stored text with the new rows
   stamped and put after it — byte for byte what the long way writes, and the same history lines. Anything
   else (a change, a removal, an id that might be there, a store with its own rules on save) goes the long
   way, as before. */
function appendOnlySave(key, before, patch) {
  /* team: its own guards (teamGuard, selfReportGuard) read the whole list on every save. */
  if (SAVE_GUARDED_TEXT.has(key) || key === 'reviews' || key === 'docLinks' || key === 'config' || key === 'team' || STAGE_FIELD[key]) return null;
  /* read after the write (08-12-2026): a new DBT entry makes its execution task, a slot blocked on a colleague's DWT is announced */
  if (key === 'businessEntries' || key === 'workActivities') return null;
  if (!patch || patch.kind !== 'rows' || patch.force) return null;
  if ((Array.isArray(patch.changes) && patch.changes.length) || (Array.isArray(patch.removed) && patch.removed.length)) return null;
  const adds = Array.isArray(patch.adds) ? patch.adds : [];
  /* each new id is looked for in the stored text: right for a few lines, not for a batch of thousands
     (a bulk import's audit lines) against a 45 MB log, which goes the ordinary way and reads the list once */
  if (adds.length > 50) return null;
  if (!adds.length || typeof before !== 'string' || before.length < 2 || before.charCodeAt(0) !== 91 || before.charCodeAt(before.length - 1) !== 93) return null;
  const ids = new Set();
  for (const r of adds) {
    const k = rowKey(r);
    if (k === null || ids.has(k)) return null;
    ids.add(k);
    if (before.indexOf('"id":' + JSON.stringify(k)) >= 0) return null;
    if (/^-?\d/.test(k) && before.indexOf('"id":' + k) >= 0) return null;   // stored as a number
  }
  const mt = nextMt();
  const rows = adds.map((r) => { const a = Object.assign({}, r); delete a._mt; a._mt = mt; return a; });
  const body = rows.map((r) => JSON.stringify(r)).join(',');
  return { text: before.length === 2 ? '[' + body + ']' : before.slice(0, -1) + ',' + body + ']', rows, ids };
}
/* THE LINES JUST ADDED TO A LOG, KEPT SO A TAB CAN BE SENT ONLY THOSE (11-12-2026).

   Every save writes an audit line, and every other open tab used to read
   the whole audit log back for it (45 MB on a firm-sized log), so the
   server spent its day sending the same log to everybody. The lines an
   append adds are kept here, up to TAIL_MAX of them, together with the
   store text they were added to. GET /api/storage-tail/:key?since=<mt>
   answers with the lines stamped after <mt>. If it cannot (the log was
   written some other way since, the server restarted, or <mt> is older
   than what is kept), it answers "reset" and the tab reads the whole log
   as before. */
const TAIL_KEYS = new Set(['auditLog']);
const TAIL_MAX = 5000;
const storeTail = new Map();      // key -> { since, rows, at }: every row stamped after `since` is in `rows`, while store[key] === at
function tailAppend(key, before, fast) {
  if (!TAIL_KEYS.has(key) || !fast || !fast.rows.length) return;
  let t = storeTail.get(key);
  if (!t || t.at !== before) t = { since: fast.rows[0]._mt - 1, rows: [], at: before };
  fast.rows.forEach((r) => t.rows.push(r));
  if (t.rows.length > TAIL_MAX) { const cut = t.rows.splice(0, t.rows.length - TAIL_MAX); t.since = cut[cut.length - 1]._mt; }
  t.at = fast.text;
  storeTail.set(key, t);
}
/* Apply a browser's patch to the store as the server holds it now. */
/* parsed: the stored text already parsed (shared — this copies the list and every row it changes, and
   never changes a row in it), or undefined to parse storedText here */
function applyStorePatch(storedText, patch, parsed) {
  let cur = storedText === undefined ? null : (parsed !== undefined && parsed !== null ? parsed : parseOr(storedText, undefined));
  if (cur === undefined) return { error: 'the stored value could not be read' };
  if (patch.kind === 'rows') {
    if (cur === null) cur = [];
    if (!Array.isArray(cur)) return { error: 'this store is not a list' };
    cur = cur.slice();
    const at = new Map();
    cur.forEach((r, i) => { const k = rowKey(r); if (k !== null) at.set(k, i); });
    const touched = new Set(), gone = [], conflicts = [];
    /* each touched row as it was before this patch (01-12-2026): the save stamps and records only
       these, so the stored list is not parsed a second time to find them */
    const oldRows = new Map();
    /* the same data in another field order is the same data (19-11-2026) */
    const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((o, k) => { if (v[k] !== undefined) o[k] = canon(v[k]); return o; }, {}) : v);
    const j = (v) => (v === undefined ? '\u0000none' : JSON.stringify(canon(v)));
    (Array.isArray(patch.changes) ? patch.changes : []).forEach((c) => {
      if (!c || c.id === undefined || c.id === null) return;
      const k = String(c.id), i = at.get(k);
      if (i === undefined) { gone.push(k); return; }      // removed meanwhile; an edit cannot bring it back
      /* A field somebody else changed after this browser read it, and that
         this save changes too: the save goes through, and the browser is
         told what the other person had, to review. */
      /* a save that does not say what it last knew still has its history lists merged, never replaced */
      const hasBase = !!(c.base && typeof c.base === 'object');
      {
        const has = new Set(hasBase ? (Array.isArray(c.baseHas) ? c.baseHas : Object.keys(c.base)) : []);
        const fields = Object.keys(c.set && typeof c.set === 'object' ? c.set : {}).concat(Array.isArray(c.unset) ? c.unset : []);
        fields.forEach((f) => {
          if (f === 'id' || f === '_mt' || HISTORY_QUIET_FIELDS.has(f) || /^(modifiedAt|modifiedBy|lastModified.*|lastActivity.*|lastSeen.*)$/.test(f)) return;
          const was = has.has(f) ? c.base[f] : undefined, now = cur[i][f];
          if (!hasBase && !/(^history$|History$)/.test(f)) return;
          const mine = c.set && Object.prototype.hasOwnProperty.call(c.set, f) ? c.set[f] : undefined;
          /* A history list both people added to is both of theirs: merged, never a clash. */
          if (/(^history$|History$|^notes$|^skipDates$)/.test(f) && Array.isArray(now) && Array.isArray(mine)) {
            const seen = new Set(mine.map((x) => JSON.stringify(x)));
            /* A history (stage history, assignment history …) is only ever added to: no screen takes an entry out.
               So an entry on file that the save lacks is kept even when the page had seen it — a page that kept
               its own older copy over a colleague's newer one (an unsaved move of its own) is not taking it out,
               and dropping it lost a colleague's Converted to RMS from the client's history (14-12-2026). Notes
               and skip dates can be taken out on purpose, so for them what the page had seen still counts. */
            const appendOnly = /(^history$|History$)/.test(f);
            /* An entry with an id that the save carries too is that same entry, changed on the page (a merge marked
               undone: mergeHistory): the save's copy stands, the one on file is not kept beside it (22-12-2026). */
            const sent = histIds(mine);
            const extra = now.filter((x) => !seen.has(JSON.stringify(x)) && !sent.has(histId(x)) && (appendOnly || !(Array.isArray(was) && was.some((w) => JSON.stringify(w) === JSON.stringify(x)))));
            if (extra.length) { c.set[f] = mine.concat(extra); if (f !== 'notes' && f !== 'skipDates') c.set[f].sort((a, b) => String((a && a.at) || '').localeCompare(String((b && b.at) || ''))); }
            return;
          }
          if (j(now) !== j(was) && j(now) !== j(mine)) conflicts.push({ id: c.id, field: f, theirs: now, mine, base: was });
        });
      }
      const row = Object.assign({}, cur[i]);
      Object.entries(c.set && typeof c.set === 'object' ? c.set : {}).forEach(([f, v]) => { if (f !== 'id' && f !== '_mt') row[f] = v; });
      (Array.isArray(c.unset) ? c.unset : []).forEach((f) => { if (f !== 'id' && f !== '_mt') delete row[f]; });
      if (!oldRows.has(k)) oldRows.set(k, cur[i]);
      cur[i] = row; touched.add(k);
    });
    (Array.isArray(patch.adds) ? patch.adds : []).forEach((r) => {
      const k = rowKey(r); if (k === null) return;
      const add = Object.assign({}, r); delete add._mt;
      const i = at.get(k);
      if (i !== undefined) { if (!oldRows.has(k)) oldRows.set(k, cur[i]); cur[i] = Object.assign({}, cur[i], add); }
      else { at.set(k, cur.length); cur.push(add); }
      touched.add(k);
    });
    const rm = new Set((Array.isArray(patch.removed) ? patch.removed : []).map(String));
    if (rm.size) cur = cur.filter((r) => { const k = rowKey(r); if (k !== null && rm.has(k)) { if (!oldRows.has(k)) oldRows.set(k, r); return false; } return true; });
    return { value: cur, touched, gone, conflicts, oldRows };
  }
  if (patch.kind === 'obj') {
    if (cur === null) cur = {};
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return { error: 'this store is not a record' };
    cur = Object.assign({}, cur);
    Object.entries(patch.set && typeof patch.set === 'object' ? patch.set : {}).forEach(([f, v]) => { cur[f] = v; });
    (Array.isArray(patch.unset) ? patch.unset : []).forEach((f) => { delete cur[f]; });
    return { value: cur };
  }
  return { error: 'unknown patch' };
}
/* A whole-store write: a record whose copy is older than the stored one is
   not taken; the stored record stays. */
function keepNewerRows(storedText, incomingText) {
  const old = parseOr(storedText || '[]', null), next = parseOr(incomingText, null);
  if (!Array.isArray(old) || !Array.isArray(next)) return null;
  const was = new Map();
  old.forEach((r) => { const k = rowKey(r); if (k !== null) was.set(k, r); });
  const kept = [];
  const out = next.map((r) => {
    const k = rowKey(r); if (k === null) return r;
    const s = was.get(k);
    /* Judged only when the copy carries a stamp: a copy read before stamps
       existed (or built by hand) cannot be told old from new, and is taken
       as a whole write always was. */
    if (s && r._mt !== undefined && r._mt !== null && Number(s._mt || 0) > Number(r._mt) && !sameRow(s, r)) { kept.push(k); return s; }
    return r;
  });
  return kept.length ? { value: JSON.stringify(out), kept } : null;
}

/* RECORDS NOBODY'S SAVE MAY TAKE AWAY, AND STAGES THAT DO NOT GO BACK BY
   ACCIDENT (19-11-2026).

   A client's link was found "not valid any more" — on submitting, then on
   opening: a screen whose copy had drifted (an old copy of BOSS above all)
   sent the link as removed with an ordinary save. A link is a promise made to
   a client and a returned form is their answer: neither is removed by a save.
   A link is ended by marking it (status, revokedAt), which stays possible.

   And a client went back to "Awaiting for CIF" after it had reached Unit
   Allotted: a save from a screen that still showed the old stage carried the
   old stage. A stage moves only from the stage it is at now — a move made on
   a screen that saw another stage keeps everything else and leaves the stage
   where it is. */
const KEEP_ROWS = new Set(['docLinks', 'docSubmissions', 'hrLearning']);
/* A client link had no id — only its token — so every save of the list was
   a whole write, and the rule that keeps rows a person cannot see (an RM sees
   only their own clients' links) never applied to it: each RM sending a form
   wrote back only their own links and every other RM's clients found theirs
   "not valid any more". Every link now carries an id made from its token. */
function linkIds(list) {
  let n = 0;
  /* From a one-way fingerprint of the token, never the token itself: an id is
     shown and exported, and the token is the client's key to their form. */
  (Array.isArray(list) ? list : []).forEach((l) => { if (l && typeof l === 'object' && (l.id === undefined || l.id === null || l.id === '') && l.token) {
    l.id = 'DL-' + crypto.createHash('sha1').update('boss-link:' + l.token).digest('hex').slice(0, 16); n++; } });
  return n;
}
const STAGE_FIELD = { leads: 'status', clients: 'cmsStage', reviews: 'rmsStatus' };
function lastHistoryAt(row) {
  const h = row && Array.isArray(row.blueprintHistory) ? row.blueprintHistory : [];
  return h.reduce((m, e) => (e && e.at && String(e.at) > m ? String(e.at) : m), '');
}
/* BACK FROM CONVERTED TO RMS (15-12-2026). Asked: "when I click on Back it goes to Converted; I want Back to go
   to the step before". A converted client is not reopened by a save (26-11-2026), so the Back button on the
   last step moved the page and the server put the client straight back. A save may now take a client back
   off the final stage when it is that Back: the page's stage history holds every entry on file, and its
   newest entry is a Back move ("back": true) to the stage the save asks for, made after everything on file.
   A page that never saw the conversion still cannot undo it. */
function backFromFinal(now, set, sf) {
  const h = Array.isArray(set.blueprintHistory) ? set.blueprintHistory : null;
  if (!h || !h.length) return false;
  const hk = (e) => JSON.stringify([e && e.state, e && e.at, e && e.by]);
  const theirs = new Set(h.map(hk));
  if ((Array.isArray(now.blueprintHistory) ? now.blueprintHistory : []).some((e) => !theirs.has(hk(e)))) return false;
  const last = h.reduce((m, e) => (e && e.at && (!m || String(e.at) > String(m.at)) ? e : m), null);
  return !!(last && last.back === true && last.state === set[sf] && String(last.at) > lastHistoryAt(now));
}
/* A whole-list write (old code): a row's stage stands only if its own history
   ends in that stage, newer than anything the server holds. */
const FINAL_STAGE = { clients: 'convertedToRMS' };
function holdStages(key, storedText, incomingText) {
  const f = STAGE_FIELD[key];
  if (!f) return null;
  const old = parseOr(storedText || '[]', null), next = parseOr(incomingText, null);
  if (!Array.isArray(old) || !Array.isArray(next)) return null;
  const was = new Map(); old.forEach((r) => { const k = rowKey(r); if (k !== null) was.set(k, r); });
  const held = [];
  /* a stage held keeps the history on file with it (14-12-2026), and a history is only ever added to */
  const keepHist = (r, s0) => {
    const mine = Array.isArray(s0.blueprintHistory) ? s0.blueprintHistory : null;
    if (!mine) return;
    if (!Array.isArray(r.blueprintHistory)) { r.blueprintHistory = mine; return; }
    const seen = new Set(r.blueprintHistory.map((x) => JSON.stringify(x)));
    const lost = mine.filter((x) => !seen.has(JSON.stringify(x)));
    if (lost.length) r.blueprintHistory = r.blueprintHistory.concat(lost).sort((a, b) => String((a && a.at) || '').localeCompare(String((b && b.at) || '')));
  };
  let kept = 0;
  next.forEach((r) => {
    const k = rowKey(r), s0 = k === null ? null : was.get(k);
    if (!s0 || !r) return;
    if (r[f] === s0[f] || s0[f] === undefined) {
      const n0 = Array.isArray(r.blueprintHistory) ? r.blueprintHistory.length : -1;
      keepHist(r, s0);
      if ((Array.isArray(r.blueprintHistory) ? r.blueprintHistory.length : -1) !== n0) kept++;
      return;
    }
    if (FINAL_STAGE[key] && s0[f] === FINAL_STAGE[key] && !backFromFinal(s0, r, f)) { r[f] = s0[f]; r.blueprintHistory = s0.blueprintHistory; held.push(k); return; }
    const h = Array.isArray(r.blueprintHistory) ? r.blueprintHistory : [];
    const last = h.reduce((m, e) => (e && e.at && (!m || String(e.at) > String(m.at)) ? e : m), null);
    if (last && last.state === r[f] && String(last.at) > lastHistoryAt(s0)) { keepHist(r, s0); return; }
    r[f] = s0[f]; r.blueprintHistory = s0.blueprintHistory; held.push(k);
  });
  if (!held.length && kept) return { value: JSON.stringify(next), held };
  return held.length ? { value: JSON.stringify(next), held } : null;
}
/* A RECORD SENT AS NEW THAT IS ALREADY ON FILE DOES NOT TAKE ITS STAGE BACK (15-12-2026). Reported: "it
   is automatic return back previous stage — I want it to go back only when I click Back". A client sent to
   Awaiting for CIF was found at Client Created, with nothing on its timeline saying so. A save carries a
   record as an "add" when the page has no last-known copy of it (a save kept in the browser and sent again
   after a failed save or a reload, or a page whose copy of the list lost it), and an add was laid over the
   record on file whole: its stage, and its stage history, replaced by the page's old copy, with none of the
   checks a change goes through. Now an add whose id is already on file:
   - from a copy older than the one on file (its stamp, _mt, is older), and different: not taken at all;
     the page is told and shows the record as it is (the same rule as a whole-list write, keepNewerRows);
   - otherwise its other fields are taken, but its stage only when its own stage history holds every entry
     on file and ends in that stage, later than anything on file (the rule a whole-list write keeps,
     holdStages). A Back made on that page passes this; an old copy does not;
   - and a stage history (any …History list) is only added to, never replaced. */
function guardStageAdds(key, storedText, patch) {
  const f = STAGE_FIELD[key];
  const held = [];
  if (!f || !Array.isArray(patch.adds) || !patch.adds.length) return held;
  /* the stored rows from the shared parse when it is the stored text (15-12-2026); only read below */
  const onFile = storedText !== undefined && storedText === store[key]
    ? { get: (id) => storeRowById(key, id), size: storeRows(key).length }
    : new Map(parseOr(storedText || '[]', []).filter((x) => x && x.id !== undefined && x.id !== null).map((x) => [String(x.id), x]));
  if (!onFile.size) return held;
  const hk = (e) => JSON.stringify([e && e.state, e && e.at, e && e.by]);
  patch.adds = patch.adds.filter((r) => {
    const s0 = r && r.id !== undefined && r.id !== null ? onFile.get(String(r.id)) : null;
    if (!s0) return true;
    if (r._mt !== undefined && r._mt !== null && Number(s0._mt || 0) > Number(r._mt) && !sameRow(s0, r)) {
      held.push({ id: r.id, why: 'an older copy of a record on file is not saved over it', stage: s0[f] });
      return false;
    }
    Object.keys(r).forEach((k) => {
      if (!/(^history$|History$)/.test(k) || !Array.isArray(r[k]) || !Array.isArray(s0[k])) return;
      const seen = new Set(r[k].map((x) => JSON.stringify(x))), sent = histIds(r[k]);
      const lost = s0[k].filter((x) => !seen.has(JSON.stringify(x)) && !sent.has(histId(x)));
      if (lost.length) r[k] = r[k].concat(lost).sort((a, b) => String((a && a.at) || '').localeCompare(String((b && b.at) || '')));
    });
    if (!Array.isArray(r.blueprintHistory) && Array.isArray(s0.blueprintHistory)) r.blueprintHistory = s0.blueprintHistory.slice();
    if (s0[f] === undefined || r[f] === s0[f]) return true;
    const mine = Array.isArray(r.blueprintHistory) ? r.blueprintHistory : [];
    const theirs = new Set(mine.map(hk));
    const hasAll = (Array.isArray(s0.blueprintHistory) ? s0.blueprintHistory : []).every((e) => theirs.has(hk(e)));
    const last = mine.reduce((m, e) => (e && e.at && (!m || String(e.at) > String(m.at)) ? e : m), null);
    const fin = FINAL_STAGE[key];
    const moves = hasAll && last && last.state === r[f] && String(last.at) > lastHistoryAt(s0)
      && !(fin && s0[f] === fin && !backFromFinal(s0, r, f));
    if (!moves) {
      r[f] = s0[f];
      /* entries for the move that was not taken are not added either */
      r.blueprintHistory = (Array.isArray(s0.blueprintHistory) ? s0.blueprintHistory : []).slice();
      held.push({ id: r.id, why: 'the stage had already moved on to ' + s0[f], stage: s0[f] });
    }
    return true;
  });
  return held;
}
/* ONE REVIEW PER CLIENT, REVIEW TYPE AND MEETING DATE (19-11-2026).

   The same client's review was on file two and three times over — same type,
   same meeting date — from separate screens or routes each making it. Any
   such copies on file are folded into one when the server starts: the most
   recently worked one stays, and takes any detail only a copy had; the copies
   go to the Recycle Bin (marked as merged, so they can be restored), and
   whatever named a copy (a task, a meeting, a link) names the one that stays.
   From then on a review identical to one on file is not added again, from any
   screen or route. */
const REVIEW_REF_STORES = ['tasks', 'meetings', 'communications', 'docLinks', 'docSubmissions', 'moms', 'callEntries', 'queries', 'reviewEdits', 'reviewReports', 'reviewHistory', 'recommendations'];
function reviewKey(r) {
  if (!r || typeof r !== 'object' || r.deletedAt || !r.clientId || !r.meetingDate) return null;
  return r.clientId + '|' + String(r.reviewType || 'Portfolio Review').trim().toLowerCase() + '|' + String(r.meetingDate).slice(0, 10);
}
function blankValue(v) { return v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length); }
/* DWT ITEMS REMOVED ON 02/03-12-2026 COME BACK (03-12-2026). Asked: "if any DWT is deleted yesterday due to
   changes, recover it". The one change that deleted DWT items was "Remove the extra" (02-12-2026): it marked a
   copy deleted with deleteReason "Copy of …". Every such item is put back, once (copyRestoredAt marks it, so an
   item removed again later stays removed). As a net, any DWT row the version history shows was taken out of the
   list outright on 2 or 3 December, and is not on file now, is added back from the copy the history kept. */
function restoreDwtRemoved() {
  const list = storeList('workActivities');
  if (!Array.isArray(list)) return 0;
  const now = new Date().toISOString();
  let n = 0;
  list.forEach((a) => {
    if (a && a.deletedAt && /^Copy of /.test(String(a.deleteReason || '')) && !a.copyRestoredAt) {
      a.restoredFrom = { deletedAt: a.deletedAt, deletedBy: a.deletedBy || '', deleteReason: a.deleteReason };
      delete a.deletedAt; delete a.deletedBy; delete a.deleteReason;
      a.copyRestoredAt = now; a.updatedAt = now; a.updatedBy = 'system';
      n++;
    }
  });
  /* the version history's copy of a row removed outright on 2–3 December */
  const have = new Set(list.filter((a) => a && a.id).map((a) => String(a.id)));
  const back = [];
  try {
    const file = path.join(HISTORY_DIR, '2026-12.jsonl');
    if (fs.existsSync(file)) {
      fs.readFileSync(file, 'utf8').split('\n').forEach((line) => {
        if (!line) return;
        let e; try { e = JSON.parse(line); } catch (x) { return; }
        if (!e || e.key !== 'workActivities' || e.op !== 'remove' || !e.record || !e.id) return;
        const day = String(e.at || '').slice(0, 10);
        if (day !== '2026-12-02' && day !== '2026-12-03') return;
        if (have.has(String(e.id))) return;
        const r = Object.assign({}, e.record, { restoredAt: now, restoredFrom: { removedAt: e.at, by: e.by || '' } });
        delete r.deletedAt;
        back.push(r); have.add(String(e.id));
      });
    }
  } catch (e) { console.error('DWT restore: history not read', e && e.message); }
  if (!n && !back.length) return 0;
  const before = store.workActivities;
  const next = list.concat(back);
  store.workActivities = JSON.stringify(next);
  writeHistory('workActivities', before, next, 'server / DWT items removed on 2–3 Dec restored');
  publishChange(['workActivities'], 'dwt-restore');
  console.log('DWT: ' + n + ' item(s) removed by "Remove the extra" restored, ' + back.length + ' removed outright put back.');
  return n + back.length;
}
/* CONVERTED TO RMS, WITH NOTHING SAYING WHEN (14-12-2026). Reported: a client converted today (the
   timeline says so: "Converted to RMS" by Akash Seth, 12:47) was at Converted to RMS in CMS and had a review in
   RMS, but was not in the CMS → RMS conversions report, which dates a conversion by the client's stage history.
   A colleague's save from a page that had not seen the conversion replaced the stage history: the server kept
   the stage (a finished journey is never reopened) but took that page's history, which had no conversion in it.
   That is fixed in the save itself; this puts the entry back for clients it already happened to, from the
   client's own activity log (Stage Change to Converted to RMS, or the Converted to RMS line), marked restored.
   A client with no such line is left as it is. Runs at start; a client it has put right is not looked at again. */
function restoreConversionHistory() {
  const list = storeList('clients');
  const lack = new Map();
  list.forEach((c) => {
    if (!c || c.deletedAt || c.cmsStage !== 'convertedToRMS') return;
    const h = Array.isArray(c.blueprintHistory) ? c.blueprintHistory : [];
    if (h.some((e) => e && e.state === 'convertedToRMS')) return;
    lack.set(String(c.id), c);
  });
  if (!lack.size) return 0;
  const found = new Map();
  storeList('auditLog').forEach((a) => {
    if (!a || a.module !== 'CMS' || !a.at || !lack.has(String(a.recordId))) return;
    const stage = Array.isArray(a.details) && a.details.some((d) => d && d.field === 'stage' && /converted to rms/i.test(String(d.newValue || '')));
    if (!stage && !/^Converted to RMS/i.test(String(a.action || ''))) return;
    const k = String(a.recordId), was = found.get(k);
    /* the latest Stage Change to it (the moment of the move); the Converted to RMS line, written just after, if there is none */
    if (!was || (stage && !was.stage) || (stage === was.stage && String(a.at) > String(was.at))) found.set(k, { at: String(a.at), by: a.by || '', action: a.action || '', stage });
  });
  if (!found.size) return 0;
  const before = store.clients, ids = new Set(), olds = [];
  const next = list.map((c) => {
    const f = c && found.get(String(c.id));
    if (!f) return c;
    olds.push(c); ids.add(String(c.id));
    const h = (Array.isArray(c.blueprintHistory) ? c.blueprintHistory : []).concat([{ state: 'convertedToRMS', at: f.at, by: f.by,
      via: 'Convert to RMS (restored from the activity log: ' + f.action + ')', restored: true }]);
    h.sort((a, b) => String((a && a.at) || '').localeCompare(String((b && b.at) || '')));
    return Object.assign({}, c, { blueprintHistory: h });
  });
  const stamped = stampRows(olds, next, ids);
  store.clients = JSON.stringify(stamped);
  writeHistory('clients', before, stamped, 'server / conversion history restored from the activity log', ids, olds);
  publishChange(['clients'], 'conversion-history');
  console.log('CMS: Converted to RMS put back on the stage history of ' + ids.size + ' client(s), from their activity log.');
  return ids.size;
}
function mergeDuplicateReviews() {
  const list = storeList('reviews');
  const groups = new Map();
  list.forEach((r) => { if (r && r.mergedInto) return; const k = reviewKey(r); if (!k) return; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
  /* The review's own record of work decides; the server's write stamp only breaks a tie. */
  const at = (r) => Math.max(Date.parse(r.updatedAt || '') || 0, Date.parse(r.modifiedAt || '') || 0, Date.parse(lastHistoryAt(r)) || 0, Date.parse(r.createdAt || '') || 0);
  const into = {}, now = new Date().toISOString();
  groups.forEach((rows) => {
    if (rows.length < 2) return;
    rows.sort((a, b) => at(b) - at(a) || (Number(b._mt) || 0) - (Number(a._mt) || 0) || JSON.stringify(b).length - JSON.stringify(a).length);
    const keep = rows[0];
    rows.slice(1).forEach((o) => {
      Object.keys(o).forEach((f) => { if (['id', '_mt', 'deletedAt', 'deletedBy', 'createdAt'].indexOf(f) < 0 && blankValue(keep[f]) && !blankValue(o[f])) keep[f] = o[f]; });
      o.deletedAt = now; o.deletedBy = 'system'; o.mergedInto = keep.id;
      o.deleteReason = 'Duplicate of ' + keep.id + ' (same client, review type and meeting date) — merged into it';
      into[o.id] = keep.id;
    });
  });
  const n = Object.keys(into).length;
  if (!n) return 0;
  putList('reviews', list);
  REVIEW_REF_STORES.forEach((key) => {
    if (store[key] === undefined) return;
    const rows = storeList(key);
    let hit = 0;
    rows.forEach((r) => {
      if (!r || typeof r !== 'object') return;
      if (r.reviewId && into[r.reviewId]) { r.reviewId = into[r.reviewId]; hit++; }
      if (r.recordModule === 'RMS' && r.recordId && into[r.recordId]) { r.recordId = into[r.recordId]; hit++; }
    });
    if (hit) putList(key, rows);
  });
  console.log('Reviews: ' + n + ' duplicate(s) merged into the review that stays (in the Recycle Bin, restorable).');
  return n;
}
/* ONE NAME PER BRANCH (19-11-2026).

   "Varanasi" and "Varanasi Branch" were two branches on every dashboard,
   filter and report though they are one office; so were Pune / Pune Branch
   and others. A branch is known by its name with the word "Branch" (or
   "Office"), capitals, spaces and punctuation set aside; the standard name is
   that one, without "Branch". At start the branch list keeps one name per
   branch and every record's branch is put to it (logs excepted — they say
   what was true when written); every save is put to it as well, so a
   variation cannot come back in. Nothing is removed: a record keeps every
   field and only its branch's spelling changes, each change in the history. */
function branchKey(n) { return String(n || '').toLowerCase().replace(/\b(branch|office)\b/g, ' ').replace(/[^a-z0-9]/g, ''); }
function branchTidy(n) {
  let t = String(n || '').replace(/\b(branch|office)\b/ig, ' ').replace(/\s+/g, ' ').trim();
  if (t && t === t.toLowerCase()) t = t.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  return t;
}
const branchCache = { text: null, map: null };
function branchMap() {
  if (branchCache.text === store.config && branchCache.map) return branchCache.map;
  const cfg = parseOr(store.config || '{}', {}) || {};
  const m = new Map();
  (Array.isArray(cfg.branches) ? cfg.branches : []).forEach((b) => { const k = branchKey(b); if (k && !m.has(k)) m.set(k, branchTidy(b)); });
  branchCache.text = store.config; branchCache.map = m;
  return m;
}
function canonBranch(v) {
  if (typeof v !== 'string' || !v.trim()) return v;
  const k = branchKey(v);
  if (!k) return v;
  return branchMap().get(k) || branchTidy(v);
}
function canonBranchList(list) {
  const seen = new Set(), out = [];
  (Array.isArray(list) ? list : []).forEach((b) => { if (typeof b !== 'string') { out.push(b); return; } const k = branchKey(b); if (!k || seen.has(k)) return; seen.add(k); out.push(branchTidy(b)); });
  return out;
}
const BRANCH_SKIP = /(Log|History|Runs|Queue|Audit)$|^notifications$|^errorLog$/;
function canonRowBranches(rows) {
  let n = 0;
  (Array.isArray(rows) ? rows : []).forEach((r) => { if (r && typeof r === 'object' && typeof r.branch === 'string') { const c = canonBranch(r.branch); if (c !== r.branch) { r.branch = c; n++; } } });
  return n;
}
function mergeBranches() {
  let total = 0;
  const cfg = parseOr(store.config || '{}', null);
  if (cfg && Array.isArray(cfg.branches)) {
    const next = canonBranchList(cfg.branches);
    if (JSON.stringify(next) !== JSON.stringify(cfg.branches)) {
      const before = store.config;
      cfg.branches = next;
      store.config = JSON.stringify(cfg);
      writeHistory('config', before, cfg, 'server / one name per branch');
      publishChange(['config'], 'branch-merge');
      total++;
    }
  }
  Object.keys(store).forEach((key) => {
    if (BRANCH_SKIP.test(key) || key === 'config') return;
    const t = store[key];
    if (typeof t !== 'string' || t.charAt(0) !== '[' || t.indexOf('"branch"') < 0) return;
    const rows = parseOr(t, null);
    if (!Array.isArray(rows)) return;
    const n = canonRowBranches(rows);
    if (n) { putList(key, rows); total += n; }
  });
  if (total) console.log('Branches: ' + total + ' name(s) put to one standard name per branch.');
  return total;
}
/* What a save would add that is a review already on file. */
function duplicateReviewAdds(storedText, adds) {
  const live = new Map();
  parseOr(storedText || '[]', []).forEach((r) => { const k = reviewKey(r); if (k && !live.has(k)) live.set(k, r.id); });
  const out = [];
  (adds || []).forEach((r) => { const k = reviewKey(r); if (!k) return; if (live.has(k) && live.get(k) !== r.id) out.push({ id: r.id, dupOf: live.get(k) }); else live.set(k, r.id); });
  return out;
}
function mergeRecordList(before, after, removed) {
  let old, next;
  try { old = JSON.parse(before || '[]'); next = JSON.parse(after); } catch (e) { return null; }
  if (!Array.isArray(old) || !Array.isArray(next)) return null;
  const sent = new Set(next.filter((r) => r && typeof r === 'object' && r.id !== undefined && r.id !== null).map((r) => String(r.id)));
  const gone = new Set((Array.isArray(removed) ? removed : []).map(String));
  const keep = old.filter((r) => r && typeof r === 'object' && r.id !== undefined && r.id !== null
    && !sent.has(String(r.id)) && !gone.has(String(r.id)));
  if (!keep.length) return null;
  return { value: JSON.stringify(next.concat(keep)), kept: keep.length };
}
/* ONE PAGE DOES AN AUTOMATIC STEP (14-12-2026). Several people working the same clients each have the
   page open, and an automatic step (a CIF that came back moves the client to Documents Verification) must
   happen once, straight away, from whichever of those pages sees it first — not only from the client's
   RM's page, with the rest waiting fifteen minutes. The first page to ask for a job gets it; any other
   page asking within the next two minutes is told no. In memory only: a restart forgets the claims, and
   the page still reads the client fresh before it moves, so the worst a restart does is let a second
   page check again. */
const autoClaims = new Map();
const AUTO_CLAIM_MS = 2 * 60000;
app.post('/api/claim', checkApiKey, (req, res) => {
  const name = String((req.body || {}).name || '').slice(0, 200);
  if (!/^[a-z]+:[A-Za-z0-9_-]+$/.test(name)) return res.status(400).json({ error: 'bad claim name' });
  const now = Date.now();
  for (const [k, v] of autoClaims) if (now - v.at > AUTO_CLAIM_MS) autoClaims.delete(k);
  const who = ((signedInUser(req) || {}).email || '') + '|' + String((req.body || {}).tab || '');
  const held = autoClaims.get(name);
  if (held && held.who !== who) return res.json({ granted: false });
  autoClaims.set(name, { who, at: now });
  res.json({ granted: true });
});
app.get('/api/build', checkApiKey, (req, res) => { res.set('Cache-Control', 'no-store').json({ build: BUILD_ID }); });
app.put('/api/storage/:key', checkApiKey, (req, res) => {
  const stale = buildRefusal(req);
  if (stale) return res.status(409).json(stale);
  /* SKILL DEVELOPMENT CENTER (01-12-2026, from the FreedomLifex build).
     The video library is written by its own endpoints (lms-videos.js) and
     nothing else — only an admin restoring a backup may write it whole. */
  if (req.params.key === 'lmsVideos' && !(((signedInUser(req) || {}).role === 'admin') && req.get('X-CRM-Replace') === '1')) {
    console.warn('refused: ' + ((signedInUser(req) || {}).email || '?') + ' wrote lmsVideos directly');
    return res.status(403).json({ error: 'Videos are added and removed in Setup › Skill Development Center › Video Library.', refused: true });
  }
  /* Lesson progress: each person writes their own rows only (userId); an admin may write any. */
  if (req.params.key === 'sdcProgress' && (signedInUser(req) || {}).role !== 'admin') {
    const m = sdcServer.memberOf(signedInUser(req));
    const mineId = m ? m.id : null;
    const cur = storeList('sdcProgress');
    const ownerOf = (id) => { const r = cur.find((x) => x && String(x.id) === String(id)); return r ? r.userId : undefined; };
    const p = (req.body || {}).patch;
    let foreign = false;
    if (p && p.kind === 'rows') {
      (p.adds || []).forEach((r) => { if (!r || r.userId !== mineId || (ownerOf(r.id) !== undefined && ownerOf(r.id) !== mineId)) foreign = true; });
      (p.changes || []).forEach((c) => { const o = ownerOf(c && c.id); if (o !== undefined && o !== mineId) foreign = true; if (c && c.set && 'userId' in c.set && c.set.userId !== mineId) foreign = true; });
      (p.removed || []).forEach((id) => { const o = ownerOf(id); if (o !== undefined && o !== mineId) foreign = true; });
    } else if (typeof (req.body || {}).value === 'string') {
      // A whole-list save keeps everybody else's rows as they are and takes only this person's.
      let incoming = []; try { incoming = JSON.parse(req.body.value); } catch (e) { incoming = []; }
      if (!Array.isArray(incoming)) incoming = [];
      req.body.value = JSON.stringify(cur.filter((r) => r && r.userId !== mineId).concat(incoming.filter((r) => r && r.userId === mineId)));
    }
    if (foreign) return res.status(403).json({ error: 'You can only record your own progress.', refused: true });
  }
  // Assignment results are written by the server when an assignment is graded
  // (skill-center-server.js), never by a page — only an admin may correct one.
  if (req.params.key === 'sdcResults' && !((signedInUser(req) || {}).role === 'admin'))
    return res.status(403).json({ error: 'Assignment results are recorded by BOSS when an assignment is submitted.', refused: true });
  /* The published versions of the department configuration: kept by whoever may publish it. */
  if (req.params.key === 'deptArchHistory') {
    const u = signedInUser(req), pr = u && access.principal(u);
    if (u && !(u.role === 'admin' || (pr && pr.member && (pr.member.role === 'Admin' || (pr.member.adminFlags || {}).managePermissions))))
      return res.status(403).json({ error: 'Only an administrator or somebody with Manage Permissions keeps the configuration history.', refused: true });
  }
  // The course library is written by admins and course managers only (skill-center-server.js).
  if (req.params.key === 'sdcCourses' && !sdcServer.mayManage(signedInUser(req)))
    return res.status(403).json({ error: 'Only an admin or a course manager can change the course library.', refused: true });
  /* Audit Mode (12-12-2026, public/cms-audit.js): one setting that narrows what every user sees to the
     platforms under audit. Only an administrator turns it on, changes or resets it. */
  if (req.params.key === 'auditMode' && !access.isAdminUser(signedInUser(req))) {
    console.warn('refused: ' + ((signedInUser(req) || {}).email || '?') + ' wrote auditMode');
    return res.status(403).json({ error: 'Only an administrator can change Audit Mode.', refused: true });
  }
  // Client documents (08-12-2026) are stored in OneDrive by the server; their notes are written only there.
  if (/^cifFile\./.test(req.params.key))
    return res.status(403).json({ error: 'Documents are uploaded through the client\'s Documents (they are stored in OneDrive).', refused: true });
  let { value } = req.body || {};
  let patch = (req.body || {}).patch;
  /* every save keeps to one name per branch */
  if (req.params.key === 'config') {
    /* THE DEPARTMENT & MODULE CONFIGURATION (dept-arch.js) decides who reaches what, so only an
       administrator, or somebody given Manage Permissions, may change it. Anybody else's save of the
       settings goes through without it: what is on file for it stays. */
    {
      const u = signedInUser(req), pr = access.principal(u);
      const mayArch = !!(u && (u.role === 'admin' || (pr && pr.member && (pr.member.role === 'Admin' || (pr.member.adminFlags || {}).managePermissions))));
      const ARCH = ['deptArch', 'deptArchDraft'];
      const was = parseOr(store.config || '{}', {}) || {};
      if (!mayArch && u) {
        /* A DEPARTMENT ADMIN (09-12-2026) changes their own departments and nothing else of it: the order
           of the modules their department has and, on each, the actions, the switch and the submodules
           (DeptArch.mergeDeptAdmin). Anybody else changes none of it. */
        const scope = pr && pr.member ? DeptArch.adminDepartments(pr.member, was) : [];
        const fix = (k, inc) => {
          if (!scope.length || !inc || typeof inc !== 'object') return undefined;
          const live = was.deptArch && was.deptArch.v === 2 ? was.deptArch : null;
          const base = k === 'deptArch' ? live : (was.deptArchDraft && was.deptArchDraft.v === 2 ? was.deptArchDraft : live);
          if (!base) return undefined;
          const out = DeptArch.mergeDeptAdmin(base, inc, scope);
          if (k === 'deptArch' && inc.version === (base.version || 0) + 1) { out.version = inc.version; out.publishedAt = new Date().toISOString(); out.publishedBy = pr.member.id; }
          if (k === 'deptArchDraft') { out.draftAt = new Date().toISOString(); out.draftBy = pr.member.id; }
          return out;
        };
        if (patch && patch.kind === 'obj') {
          ARCH.forEach((k) => { if (patch.set && k in patch.set) { const v = fix(k, patch.set[k]); if (v === undefined) delete patch.set[k]; else patch.set[k] = v; } });
          if (Array.isArray(patch.unset)) patch.unset = patch.unset.filter((k) => ARCH.indexOf(k) < 0);
        }
        if (typeof value === 'string') {
          const c = parseOr(value, null);
          if (c && typeof c === 'object') {
            ARCH.forEach((k) => { const v = k in c ? fix(k, c[k]) : undefined; if (v !== undefined) c[k] = v; else if (k in was) c[k] = was[k]; else delete c[k]; });
            value = JSON.stringify(c);
          }
        }
      }
      /* A new version published: the one it replaces is kept (Setup › Configuration History), by the
         server, whoever published it. */
      {
        const incoming = patch && patch.kind === 'obj' && patch.set ? patch.set.deptArch
          : (typeof value === 'string' ? (parseOr(value, null) || {}).deptArch : undefined);
        const old = was.deptArch;
        if (incoming && old && old.v === 2 && incoming.v === 2 && (incoming.version || 0) !== (old.version || 0)) {
          const hist = storeList('deptArchHistory');
          hist.unshift({ version: old.version || 0, at: old.publishedAt || '', by: old.publishedBy || '', replacedAt: new Date().toISOString(),
            replacedBy: incoming.publishedBy || (pr && pr.member && pr.member.id) || '', config: old });
          store.deptArchHistory = JSON.stringify(hist.slice(0, 30));
          storeRevision++;
          publishChange(['deptArchHistory'], 'server');
        }
      }
    }
    if (patch && patch.kind === 'obj' && patch.set && Array.isArray(patch.set.branches)) patch.set.branches = canonBranchList(patch.set.branches);
    if (typeof value === 'string') { const c = parseOr(value, null); if (c && Array.isArray(c.branches)) { c.branches = canonBranchList(c.branches); value = JSON.stringify(c); } }
  } else if (!BRANCH_SKIP.test(req.params.key)) {
    if (patch && patch.kind === 'rows') {
      canonRowBranches(patch.adds);
      (Array.isArray(patch.changes) ? patch.changes : []).forEach((c) => { if (c && c.set && typeof c.set.branch === 'string') c.set.branch = canonBranch(c.set.branch); });
    }
    if (typeof value === 'string' && value.indexOf('"branch"') >= 0) { const inc = parseOr(value, null); if (Array.isArray(inc) && canonRowBranches(inc)) value = JSON.stringify(inc); }
  }
  if (req.params.key === 'importHistory') {
    if (typeof value === 'string') { const inc = parseOr(value, null); if (Array.isArray(inc) && importHistoryIds(inc)) value = JSON.stringify(inc); }
    if (patch && typeof patch === 'object' && Array.isArray(patch.adds)) importHistoryIds(patch.adds);
  }
  if (req.params.key === 'docLinks') {
    if (typeof value === 'string') { const inc = parseOr(value, null); if (Array.isArray(inc) && linkIds(inc)) value = JSON.stringify(inc); }
    if (patch && typeof patch === 'object' && Array.isArray(patch.adds)) linkIds(patch.adds);
  }
  const before = store[req.params.key];
  /* Somebody restricted (a partner, their staff, an employee with Own / Team
     / Branch scope) may change only records in their reach; a whole-list
     save from them becomes a patch against what they were shown. */
  const who = access.principal(signedInUser(req));
  // The course library is written by admins and course managers only.
  if (req.params.key === 'sdcCourses' && !sdcServer.mayManage(signedInUser(req))) {
    writeAudit(req, who, req.params.key, { refused: 'not a course manager' });
    return res.status(403).json({ error: 'Only an admin or a course manager can change the course library.', refused: true });
  }
  if (who && (access.restricted(who) || (who.dept && who.dept.applies))) {
    const v = access.authorize(req.params.key, before, req.body || {}, req.headers, who);
    if (v.error) {
      writeAudit(req, who, req.params.key, { refused: v.error });
      return res.status(403).json({ error: v.error, refused: true });
    }
    if (v.patch) { patch = v.patch; value = undefined; }
  }
  let merged = 0, touched = null, gone = [], keptStale = [], conflicts = [];
  /* the list a patch produced, while nothing after it has changed it: read once, not parsed again */
  let patchedList = null, patchedText = null, patchedOld = null;
  /* Only what this person may change goes through; the rest is left as it
     is and said back, so the page can put its copy right. Partners and their
     staff were held to their reach above (access.authorize). */
  const guard = access.guardWrite(signedInUser(req), req.params.key, before, patch && typeof patch === 'object' ? patch : null,
    value, Array.isArray((req.body || {}).removed) ? req.body.removed.slice() : null);
  const denied = guard.denied || [];
  if (patch && typeof patch === 'object') patch = guard.patch;
  else { value = guard.value; if (guard.removed) req.body.removed = guard.removed; }
  if (denied.length) console.warn('access: ' + ((signedInUser(req) || {}).email || '?') + ' — ' + denied.length + ' change(s) to ' + req.params.key + ' refused: ' + denied.slice(0, 3).map((d) => d.id + ' (' + d.why + ')').join('; '));
  /* Logs and histories drop their oldest entries by design; the guard is for
     records people work on. */
  const bulkOk = req.get('X-CRM-Bulk-Remove') === '1' || req.get('X-CRM-Replace') === '1'
    || HISTORY_SKIP.has(req.params.key) || HISTORY_SKIP_PREFIX.test(req.params.key) || /(Log|History|Runs|Queue)$/.test(req.params.key);
  if (patch && typeof patch === 'object') {
    if (!bulkOk && patch.kind === 'rows' && Array.isArray(patch.removed) && patch.removed.length > BULK_REMOVE_LIMIT) {
      return res.status(409).json({ error: 'bulk-remove', count: patch.removed.length,
        message: 'This save would permanently remove ' + patch.removed.length + ' records from ' + req.params.key + ' at once.' });
    }
    if (KEEP_ROWS.has(req.params.key) && req.get('X-CRM-Replace') !== '1' && Array.isArray(patch.removed) && patch.removed.length) {
      patch.removed.forEach((id) => denied.push({ id, why: 'a client link or a returned form is not removed by a save', quiet: true }));
      patch.removed = [];
    }
    if (req.params.key === 'reviews' && Array.isArray(patch.adds) && patch.adds.length) {
      const dup = duplicateReviewAdds(before, patch.adds);
      if (dup.length) {
        const ids = new Set(dup.map((d) => String(d.id)));
        patch.adds = patch.adds.filter((r) => !ids.has(String(r && r.id)));
        dup.forEach((d) => denied.push({ id: d.id, why: 'the same review (client, type and meeting date) is already on file as ' + d.dupOf, quiet: true, dupOf: d.dupOf }));
      }
    }
    const sf = STAGE_FIELD[req.params.key];
    if (sf && Array.isArray(patch.adds) && patch.adds.length) {
      const held = guardStageAdds(req.params.key, before, patch);
      held.forEach((h) => denied.push(Object.assign({ quiet: true }, h)));
    }
    if (sf && Array.isArray(patch.changes)) {
      /* the rows on file, from the shared parse (15-12-2026: parsing the 6 MB client list here was part of every
         client save's second on the live server); only read */
      const nowRows = before !== undefined && before === store[req.params.key]
        ? { get: (id) => storeRowById(req.params.key, id) }
        : new Map(parseOr(before || '[]', []).filter((x) => x && x.id !== undefined).map((x) => [String(x.id), x]));
      patch.changes.forEach((c) => {
        /* A stage is moved, never blanked: a record without one reads as the
           first step of the journey (19-11-2026). */
        if (c && Array.isArray(c.unset) && c.unset.indexOf(sf) >= 0) {
          const now0 = nowRows.get(String(c.id));
          if (now0 && now0[sf]) { c.unset = c.unset.filter((f) => f !== sf); denied.push({ id: c.id, why: 'a stage is not cleared by a save', quiet: true }); }
        }
        if (c && c.set && Object.prototype.hasOwnProperty.call(c.set, sf) && (c.set[sf] === '' || c.set[sf] === null)) {
          const now1 = nowRows.get(String(c.id));
          if (now1 && now1[sf]) { delete c.set[sf]; denied.push({ id: c.id, why: 'a stage is not cleared by a save', quiet: true }); }
        }
        if (!c || !c.set || !Object.prototype.hasOwnProperty.call(c.set, sf)) return;
        const now = nowRows.get(String(c.id));
        /* A finished journey is not reopened by a save (26-11-2026): a client converted to RMS stays converted. */
        const fin = FINAL_STAGE[req.params.key];
        if (fin && now && now[sf] === fin && c.set[sf] !== fin && !backFromFinal(now, c.set, sf)) {
          /* and not its stage history either (14-12-2026): that page never saw the conversion, so its history
             has no entry for it, and taking it left the client at Converted to RMS with nothing saying when —
             missing from the conversions report. The history on file stays as it is. */
          delete c.set[sf]; delete c.set.blueprintHistory;
          if (c.base) { delete c.base[sf]; delete c.base.blueprintHistory; }
          denied.push({ id: c.id, why: 'the client is already converted to RMS', quiet: true });
          return;
        }
        if (!now || now[sf] === undefined || now[sf] === c.set[sf]) return;
        /* A STAGE MOVES ONLY ON TOP OF THE HISTORY ON FILE (09-12-2026). Reported again and again: a client
           moved on (skipped to Unit Allotted) went back by itself to an earlier step, with nothing on its
           timeline saying so. A page held an older stage move it had never saved; when a colleague's change
           was read in, that unsaved move was kept and the page's "last known" copy moved to the server's —
           so the next save of the client list, made for any client, sent the old stage with a base that
           matched, and the check below took it for a real move. Whatever "last known" copy a page sends, a
           stage change now stands only when the page's stage history holds every entry the server's does:
           a page that never saw the later moves cannot undo them. */
        const hist = now.blueprintHistory;
        if (Array.isArray(hist) && hist.length && Array.isArray(c.set.blueprintHistory)) {
          const hk = (e) => JSON.stringify([e && e.state, e && e.at, e && e.by]);
          const theirs = new Set(c.set.blueprintHistory.map(hk));
          if (hist.some((e) => !theirs.has(hk(e)))) {
            delete c.set[sf]; delete c.set.blueprintHistory;
            if (c.base) { delete c.base[sf]; delete c.base.blueprintHistory; }
            denied.push({ id: c.id, why: 'the stage had already moved on to ' + now[sf], quiet: true, stage: now[sf] });
            return;
          }
        }
        const knew = c.base && (Array.isArray(c.baseHas) ? c.baseHas.indexOf(sf) >= 0 : Object.prototype.hasOwnProperty.call(c.base, sf)) ? c.base[sf] : undefined;
        if (knew === now[sf]) return;                          // moved from the stage it is at: a real move
        /* A MOVE NEWER THAN EVERYTHING ON FILE STANDS (21-12-2026). Asked: "if at the merging time one is converted
           CMS to RMS, then after merging it is also converted". A merge keeps the stage furthest along and writes it
           with every record's stage history, ending in an entry for the stage kept. Made from a page whose last-known
           copy of the client was a step behind the server's, it was refused here — the client stayed at the
           duplicate's step although the other record had been converted. The rule a whole-list write keeps
           (holdStages) holds here too: a page whose stage history has every entry on file (checked above) and ends
           in the stage it asks for, later than anything on file, made that move after every move the server knows. */
        {
          const mine = Array.isArray(c.set.blueprintHistory) ? c.set.blueprintHistory : null;
          const last = mine && mine.reduce((m, e) => (e && e.at && (!m || String(e.at) > String(m.at)) ? e : m), null);
          if (last && last.state === c.set[sf] && String(last.at) > lastHistoryAt(now)) return;
        }
        /* AND NOT THE MOVE'S HISTORY EITHER (20-12-2026). Reported: "the process is again go back in previous
           step". A client's timeline said Converted to RMS (15 Dec) while the client stood at an earlier step,
           and was worked on from there. A stage move refused here because the page's last-known stage was not the
           one on file kept the page's stage history all the same — with the entry for the move that was not
           made. The timeline then claimed a stage the client never reached, and the stage looked to have gone
           back by itself. The history on file stays as it is, as every other refusal above already does. */
        delete c.set[sf]; delete c.set.blueprintHistory;
        if (c.base) { delete c.base[sf]; delete c.base.blueprintHistory; }
        denied.push({ id: c.id, why: 'the stage had already moved on to ' + now[sf], quiet: true, stage: now[sf] });
      });
    }
    /* A save that only adds new rows at the end — every audit line, notification, communication —
       is written without reading the stored list (04-12-2026; see appendOnlySave). */
    const fast = appendOnlySave(req.params.key, before, patch);
    if (fast) {
      store[req.params.key] = fast.text;
      tailAppend(req.params.key, before, fast);
      writeToDisk();
      writeHistory(req.params.key, before, fast.rows, (signedInUser(req) || {}).email || 'browser', fast.ids, []);
      writeAudit(req, who, req.params.key, auditDiff(before, fast.text, patch));   // ids only, read off the patch
      publishChange([req.params.key], req.get('X-Client-Id') || '');
      return res.json({ key: req.params.key, ok: true, rows: fast.rows, gone: [], kept: [], merged: 0, conflicts: [], denied });
    }
    /* Only what the browser changed, applied to the store as it is now. */
    const r = applyStorePatch(before, patch, before !== undefined && before === store[req.params.key] ? access.parsed(req.params.key) : undefined);
    if (r.error) return res.status(409).json({ error: r.error });
    /* Somebody else changed a field this save changes too: nothing is written
       until the person saving has seen both and chosen. */
    if (r.conflicts && r.conflicts.length && !patch.force) {
      const ids = new Set(r.conflicts.map((c) => String(c.id)));
      const current = parseOr(before || '[]', []).filter((x) => x && ids.has(String(x.id)));
      return res.status(409).json({ error: 'conflict', conflicts: r.conflicts, rows: current });
    }
    /* turned into text once, at the end — unless a guard below reads the text (04-12-2026: it was done twice) */
    /* clients: its guard reads the rows themselves (clientsGuardPatch), so the list is not turned into text here */
    value = SAVE_GUARDED_TEXT.has(req.params.key) && req.params.key !== 'clients' ? JSON.stringify(r.value) : r.value;
    patchedList = r.value; patchedText = value; patchedOld = r.oldRows || null;
    touched = r.touched || null; gone = r.gone || []; conflicts = r.conflicts || [];
  } else {
    if (typeof value !== 'string') return res.status(400).json({ error: 'body.value must be a string (the CRM already JSON.stringifies before sending)' });
    if (req.get('X-CRM-Replace') !== '1' && before !== undefined) {
      const k = keepNewerRows(before, value);
      if (k) { value = k.value; keptStale = k.kept; }
      if (req.params.key === 'reviews') {
        const inc = parseOr(value, null);
        if (Array.isArray(inc)) {
          const had = new Set(parseOr(before || '[]', []).map((r) => r && String(r.id)));
          const dup = duplicateReviewAdds(before, inc.filter((r) => r && !had.has(String(r.id))));
          if (dup.length) {
            const ids = new Set(dup.map((d) => String(d.id)));
            value = JSON.stringify(inc.filter((r) => !(r && ids.has(String(r.id)))));
            dup.forEach((d) => denied.push({ id: d.id, why: 'the same review is already on file as ' + d.dupOf, quiet: true, dupOf: d.dupOf }));
          }
        }
      }
      const hs = holdStages(req.params.key, before, value);
      if (hs) { value = hs.value; hs.held.forEach((id) => denied.push({ id, why: 'the stage had already moved on', quiet: true })); }
      if (KEEP_ROWS.has(req.params.key) && Array.isArray((req.body || {}).removed)) req.body.removed = [];
      const removing = Array.isArray((req.body || {}).removed) ? req.body.removed.length : 0;
      if (!bulkOk && removing > BULK_REMOVE_LIMIT) {
        return res.status(409).json({ error: 'bulk-remove', count: removing,
          message: 'This save would permanently remove ' + removing + ' records from ' + req.params.key + ' at once.' });
      }
      const m = mergeRecordList(before, value, (req.body || {}).removed);
      if (m) { value = m.value; merged = m.kept; }
    }
  }
  if (req.params.key === 'hrAttendance') {
    const wrong = attendanceGuard(store.hrAttendance, value);
    if (wrong) return res.status(409).json({ error: 'attendance is append-only: ' + wrong });
    const refused = attendanceRulesGuard(store.hrAttendance, value);
    if (refused) return res.status(409).json({ error: refused });
  }
  /* Any list holding five or more live records is not emptied by an
     ordinary write: an empty array is what a page that failed to load the
     store would send back. Reset System, Restore Backup and an import
     being reversed say so with X-CRM-Bulk. */
  if (req.get('X-CRM-Bulk') !== '1' && value === '[]') {
    let had = [];
    try { had = JSON.parse(store[req.params.key] || '[]'); } catch (e) { had = []; }
    const live = Array.isArray(had) ? had.filter((r) => r && !r.deletedAt).length : 0;
    if (live >= 5) {
      console.error('Refused emptying ' + req.params.key + ' (' + live + ' live records)');
      return res.status(409).set('X-CRM-Guard', 'emptied').json({ error: 'Not saved: this would empty ' + req.params.key
        + ', which holds ' + live + ' records. The page probably did not load it properly — reload it and try again.' });
    }
  }
  if (req.params.key === 'team' && req.get('X-CRM-Bulk') !== '1') {
    const wrong = teamGuard(store.team, value);
    if (wrong) {
      console.error('Refused a team write:', wrong);
      return res.status(409).json({ error: wrong });
    }
    const self = selfReportGuard(store.team, value);
    if (self) return res.status(422).json({ error: self });
  }
  if (req.params.key === 'hrLearning') {
    const wrong = learningGuard(store.hrLearning, value, memberOfUser(signedInUser(req)));
    if (wrong) return res.status(422).json({ error: wrong });
  }
  if (req.params.key === 'hrLeave') {
    const wrong = leaveGuard(store.hrLeave, value);
    if (wrong) return res.status(422).json({ error: wrong });
  }
  if (req.params.key === 'hrCompOff') {
    const wrong = compOffGuard(store.hrCompOff, value);
    if (wrong) return res.status(422).json({ error: wrong });
  }
  if (req.params.key === 'tasks') {
    const form = String(req.get('X-CRM-Form') || '');
    const wrong = tasksGuard(store.tasks, value, memberOfUser(signedInUser(req)), form === 'dst' || form.startsWith('dst:'), form.startsWith('dst:') ? form.slice(4) : '');
    if (wrong) return res.status(422).json({ error: wrong });
  }
  if (req.params.key === 'clients' && Array.isArray(patchedList) && touched && patchedOld && value === patchedList) {
    /* a client mapped to a partner belongs to the partner (ownClientsByPartner), on the list as patched */
    ownClientRowsByPartner(patchedList, patchedOld, touched);
    const checked = clientsGuardPatch(patchedList, patchedOld, touched, req.get('X-CRM-Form') === 'client');
    if (checked.problems) return res.status(422).json({ error: 'Not saved: ' + checked.problems.slice(0, 5).join(' '), problems: checked.problems });
  } else if (req.params.key === 'clients') {
    if (typeof value !== 'string') { value = JSON.stringify(value); patchedText = value; }
    const owned = ownClientsByPartner(value);
    if (owned) value = owned.value;
    const checked = clientsGuard(store.clients, value, req.get('X-CRM-Form') === 'client');
    if (checked && checked.problems) {
      const wrong = checked.problems;
      return res.status(422).json({ error: 'Not saved: ' + wrong.slice(0, 5).join(' '), problems: wrong });
    }
    if (checked) value = checked.value;
  }
  /* Every record that changed is stamped. */
  /* A task that reached Completed without saying who completed it gets it
     here, once, from the save that completed it — not from whichever
     colleague's screen next saved the list (19-11-2026). */
  if (req.params.key === 'tasks') {
    const tl = parseOr(value, null);
    if (Array.isArray(tl)) {
      const who = (memberOfUser(signedInUser(req)) || {}).id || '';
      let hit = 0;
      tl.forEach((t) => { if (t && t.overallStatus === 'Completed' && !t.completedBy && !t.deletedAt) { t.completedBy = t.assignTo || who; if (!t.completedMarkedBy) t.completedMarkedBy = who; if (!t.completedAt) t.completedAt = new Date().toISOString(); hit++; } });
      if (hit) value = JSON.stringify(tl);
    }
  }
  /* A slot blocked on a colleague's DWT names who blocked it from the account that saved it, never
     from what the page says (08-12-2026). */
  let dwtBlockedNew = [];
  if (req.params.key === 'workActivities') {
    const asText = typeof value === 'string';
    const wl = asText ? parseOr(value, null) : value;
    if (Array.isArray(wl)) {
      const had = new Set(parseOr(before || '[]', []).filter((r) => r && r.id).map((r) => r.id));
      const who = (memberOfUser(signedInUser(req)) || {}).id || '';
      let hit = 0;
      wl.forEach((a) => {
        if (!a || !a.id || had.has(a.id) || a.sourceType !== 'blocked') return;
        if (who && a.blockedBy !== who) { a.blockedBy = who; hit++; }
        if (!a.deletedAt && a.userId && a.userId !== a.blockedBy) dwtBlockedNew.push(a);
      });
      if (hit && asText) value = JSON.stringify(wl);
    }
  }
  const untouchedSincePatch = patchedList && value === patchedText;
  const finalList = untouchedSincePatch ? patchedList : parseOr(value, null);
  if (Array.isArray(finalList)) {
    /* Only a patch nothing changed afterwards (no guard rewrote other rows) may skip the untouched rows. */
    const onlyIds = untouchedSincePatch && touched && patchedOld ? touched : null;
    /* with onlyIds, the rows that changed as they were is all stamping and the history need */
    const beforeList = onlyIds ? Array.from(patchedOld.values()) : parseOr(before || '[]', []);
    const stamped = stampRows(beforeList, finalList, onlyIds);
    value = JSON.stringify(stamped);
    store[req.params.key] = value;
    writeToDisk();
    writeHistory(req.params.key, before, stamped, (signedInUser(req) || {}).email || 'browser', onlyIds, before !== undefined && Array.isArray(beforeList) ? beforeList : undefined);
    /* What the tab needs back: the records it touched as they now stand,
       and any it does not hold the server's version of. */
    let sent = null;
    if (!patch) { const inc = parseOr((req.body || {}).value, null); if (Array.isArray(inc)) { sent = new Map(); inc.forEach((r) => { const k = rowKey(r); if (k !== null) sent.set(k, r); }); } }
    const rows = stamped.filter((r) => {
      const k = rowKey(r); if (k === null) return false;
      if (touched) return touched.has(k);
      if (!sent) return false;
      const mine = sent.get(k);
      return !mine || mine._mt !== r._mt || !sameRow(mine, r);
    });
    publishChange([req.params.key], (merged || keptStale.length) ? '' : (req.get('X-Client-Id') || ''));
    writeAudit(req, who, req.params.key, auditDiff(before, value, patch));
    if (dwtBlockedNew.length) dwtBlockedNotify(dwtBlockedNew);
    if (req.params.key === 'businessEntries') { try { dbtExecutionSync(); } catch (e) { console.error('DBT execution tasks', e.message); } }
    return res.json({ key: req.params.key, ok: true, rows, gone, kept: keptStale, merged, conflicts, denied });
  }
  if (typeof value !== 'string') value = JSON.stringify(value);    // a record patched (see SAVE_GUARDED_TEXT)
  store[req.params.key] = value;
  writeToDisk();
  writeHistory(req.params.key, before, parseOr(value, null), (signedInUser(req) || {}).email || 'browser');
  publishChange([req.params.key], merged ? '' : (req.get('X-Client-Id') || ''));
  writeAudit(req, who, req.params.key, { whole: true });
  res.json({ key: req.params.key, ok: true, value: patch ? value : undefined, merged, denied });
});

// DELETE /api/storage/:key -> { key, deleted } | 404
// The CRM uses this to drop stores belonging to features that were removed (the Incentive
// and Appraisal modules, the old partner/level hierarchy), so their rows don't linger in
// data.json or reappear in a full-system export.
const CORE_STORE_KEYS = ['team', 'clients', 'leads', 'reviews', 'tasks', 'transactions', 'queries',
  'queryReplies', 'docLinks', 'docSubmissions', 'recommendations', 'businessEntries', 'communications',
  'hrAttendance', 'hrLeave', 'hrCompOff', 'auditLog', 'approvals', 'config', 'settings', 'apiConnectors',
  'assetUploads', 'platformHoldings', 'platformSips', 'importBatches', 'partnerWebinars', 'pjOnboarding',
  'websiteFqResults', 'sdcCourses'];
app.delete('/api/storage/:key', checkApiKey, (req, res) => {
  const stale = buildRefusal(req);
  if (stale) return res.status(409).json(stale);
  if (req.params.key === 'sdcResults' && !((signedInUser(req) || {}).role === 'admin'))
    return res.status(403).json({ error: 'Only an admin can remove assignment results.' });
  if (/^cifFile\./.test(req.params.key))
    return res.status(403).json({ error: 'A client document is deleted from the client\'s Documents.' });
  if (req.params.key === 'lmsVideos' && !((signedInUser(req) || {}).role === 'admin'))
    return res.status(403).json({ error: 'Only an admin can remove the video library.' });
  if (!access.mayDeleteStore(signedInUser(req), req.params.key)) return res.status(403).json({ error: 'forbidden', message: 'Only an administrator can remove that whole list.' });
  if (store[req.params.key] === undefined) return res.status(404).json({ error: 'not found' });
  /* Deleting a key is emptying it in one go, past every guard a PUT has.
     The firm's core lists and settings are only removed by an admin (Reset
     System, a migration an admin runs). The per-upload stores and files
     that ordinary work deletes are not in this list. */
  {
    const u = signedInUser(req);
    const admin = !!(u && u.role === 'admin');
    if (req.params.key === 'sdcCourses' && !sdcServer.mayManage(u))
      return res.status(403).json({ error: 'Only an admin or a course manager can remove the course library.' });
    if (!access.deletable(req.params.key, access.principal(u)))
      return res.status(403).json({ error: 'Not deleted: ' + req.params.key + ' is not yours to remove.' });
    if (CORE_STORE_KEYS.includes(req.params.key) && !admin) {
      console.error('Refused deleting ' + req.params.key + ' for a non-admin');
      return res.status(403).json({ error: 'Not deleted: only an admin can remove ' + req.params.key + '.' });
    }
  }
  delete store[req.params.key];
  writeToDisk();
  publishChange([req.params.key], req.get('X-Client-Id') || '');
  res.json({ key: req.params.key, deleted: true });
});

/* ---------------------------------------------------------------------
   CONNECTIONS API
   The browser sends configuration and, when the user types one, a secret.
   Secrets go into connections.json and are never sent back: the only thing
   the UI learns is whether one is stored, which is what lets the password
   box honestly say "leave blank to keep existing".

   The catalog of connectors — their labels, provider presets and help text —
   lives in public/index.html (search for CONNECTOR_CATALOG). This table is
   the half the server needs: which connectors exist, and how each one is
   actually tested. Field keys must agree between the two.
   --------------------------------------------------------------------- */
const CONNECTOR_KIND = {
  email:       'smtp',      // the External channel: clients and everyone outside the firm (noreply@)
  emailInternal: 'smtp',    // the Internal channel: employees, partners, management (BOSS@) — 07-12-2026
  whatsapp:    'https',
  sms:         'https',
  gcal:        'https',
  outlook:     'graph',
  txnplatform: 'https',
  exchange:    'https',
  marketdata:  'https',   // the Market Snapshot's API (07-12-2026)
  nsemcp:      'mcp',     // NSE's own MCP servers: live and historical market data (nse-mcp.js, 23-12-2026)
  // AI Insights. Two of these are APIs the server can call and two are
  // editors that can only call us, so they are not the same kind of thing
  // and are not implemented as though they were.
  claude:      'https',
  gemini:      'https',
  vscode:      'inbound',
  cursor:      'inbound',
  /* A model the firm runs itself, or an enterprise gateway it controls, behind
     an OpenAI-compatible endpoint — Ollama, vLLM, LM Studio, a private
     deployment. This is the only shape in which "our data does not leave our
     control" can be true rather than promised, so it is the one the assistant
     prefers and the only kind that is privacy-verified by its nature. */
  bossai:      'selfhosted',
  /* Any other model behind an OpenAI-compatible API on somebody else's
     service — OpenAI itself, Azure OpenAI, Mistral, Groq, OpenRouter, a
     vendor gateway. It is public reach, so it carries business data only
     once an administrator has verified its privacy terms, like Claude and
     Gemini. Adding another provider of this shape is configuration, not code. */
  openai:      'openaicompat',
};
/* Which connectors the AI Assistant may speak through at all. The others are
   mail, calendars and transaction platforms: nothing about them is a model. */
const AI_CONNECTORS = ['bossai', 'claude', 'gemini', 'openai'];
/* Beyond the four built in, an administrator can add any number of model
   connections of a supported kind (Setup → AI Control Center → Models): a
   second Claude account, a GPU server, an Azure deployment. Each is a
   connections entry 'aim-<slug>' whose config.kind says which adapter
   speaks to it. No code changes per provider. */
const DYN_AI_KINDS = { anthropic: 'https', gemini: 'https', openaicompat: 'openaicompat', selfhosted: 'selfhosted' };
const DYN_AI_PRESET = {
  anthropic: { provider: 'Anthropic API', testUrl: 'https://api.anthropic.com/v1/models?limit=1', authStyle: 'API key header', headerName: 'x-api-key', staticHeaders: 'anthropic-version: 2023-06-01' },
  gemini: { provider: 'Google AI Studio', testUrl: 'https://generativelanguage.googleapis.com/v1beta/models', authStyle: 'Query parameter', paramName: 'key' },
  openaicompat: { provider: 'Other (OpenAI-compatible)' }, selfhosted: {},
};
function isDynAi(id) {
  const c = /^aim-[\w-]{1,60}$/.test(id) ? connections[id] : null;
  return !!(c && c.config && DYN_AI_KINDS[c.config.kind]);
}
function aiModelIds() { return AI_CONNECTORS.concat(Object.keys(connections).filter(isDynAi)); }
function isAiModel(id) { return AI_CONNECTORS.indexOf(id) >= 0 || isDynAi(id); }
function connKind(id) { return CONNECTOR_KIND[id] || (isDynAi(id) ? DYN_AI_KINDS[connections[id].config.kind] : null); }
// Which adapter: anthropic, gemini, openaicompat or selfhosted.
function aiFamily(id) {
  if (id === 'claude') return 'anthropic';
  if (id === 'gemini') return 'gemini';
  if (isDynAi(id)) return connections[id].config.kind;
  return CONNECTOR_KIND[id];
}
/* Where a connector's traffic goes. 'private' is an endpoint the firm runs or
   contracts for; 'public' is somebody else's multi-tenant API. The distinction
   is not cosmetic: it decides whether BOSS will put business data through it.
   An inbound connector sends nothing anywhere, so it is neither. */
const CONNECTOR_REACH = { bossai: 'private', claude: 'public', gemini: 'public', openai: 'public' };
function reachOf(id) { return CONNECTOR_REACH[id] || (isDynAi(id) ? (connections[id].config.kind === 'selfhosted' ? 'private' : 'public') : null); }
/* An administrator attests, per connector, that its privacy terms have been
   read and meet the firm's requirements — zero retention, no training on our
   data, no sharing. Until they do, a public endpoint is refused business data,
   whatever its key says. A private endpoint the firm runs is verified by what
   it is, because the data never leaves their own infrastructure.

   This is deliberately a gate and not a warning. The requirement BOSS was
   given says: if the privacy requirements cannot be verified, do not transmit
   confidential data to that connector. A banner nobody reads is not that. */
function aiPrivacyState(id) {
  const c = connections[id] || {};
  const config = c.config || {};
  const reach = reachOf(id);
  if (!reach) return { ok: false, reach: null, why: 'This connector is not a model BOSS can talk to.' };
  if (reach === 'private') {
    return { ok: true, reach, verified: true, by: 'deployment',
      why: 'A private endpoint this firm runs or contracts for. Nothing is sent to a shared service.' };
  }
  if (config.privacyVerified === true) {
    return { ok: true, reach, verified: true, by: config.privacyVerifiedBy || 'an administrator',
      at: config.privacyVerifiedAt || null, note: config.privacyNote || '',
      why: 'An administrator has recorded that this provider\'s terms meet the firm\'s requirements.' };
  }
  return { ok: false, reach, verified: false,
    why: 'This is a public API and nobody has recorded that its privacy terms were checked. '
       + 'BOSS will not send business data through it until an administrator verifies it in Setup \u2192 Connections.' };
}
/* The four things a connector's status can honestly be. */
function connectorStatusOf(id) {
  const c = connections[id] || {};
  const stored = c.status || 'Not Connected';
  if (isAiModel(id) && stored === 'Connected') {
    const p = aiPrivacyState(id);
    if (!p.ok) return 'Privacy Requirements Not Verified';
  }
  if (/^Configured/.test(stored)) return 'Configuration Error';
  return stored;
}
/* An editor is not an API with an endpoint to probe. VS Code and Cursor
   reach BOSS, not the other way round: the connector issues a key, the
   extension sends it to /api/ai/hello, and only then — once a call has
   actually arrived and been accepted — does the connector read Connected.
   Nothing here ever claims a connection that has not happened. */
const INBOUND_CONNECTORS = ['vscode', 'cursor'];

// Presets write URLs like .../Accounts/{{accountSid}}.json; fill them from the
// connector's own configuration so the user edits an ID field, not a URL.
function fillTemplate(text, config) {
  // An empty field is not a value: leave the placeholder in place so the test
  // reports which field is missing instead of calling a half-built URL.
  return String(text || '').replace(/\{\{(\w+)\}\}/g, (m, k) => (config && config[k] !== undefined && config[k] !== null && String(config[k]).length ? String(config[k]) : m));
}

// Turns the saved auth style into the header (or query string) the provider wants.
function buildHttpsProbe(config, secrets) {
  let url = fillTemplate(config.testUrl, config);
  const headers = {};
  const style = config.authStyle || 'Bearer token';
  if (style === 'Bearer token') {
    if (!secrets.token) return { error: 'No access token is stored yet. Enter one and save first.' };
    headers.Authorization = 'Bearer ' + secrets.token;
  } else if (style === 'API key header') {
    if (!secrets.apiKey) return { error: 'No API key is stored yet. Enter one and save first.' };
    headers[config.headerName || 'X-API-Key'] = secrets.apiKey;
  } else if (style === 'Basic auth') {
    if (!secrets.password) return { error: 'No password or auth token is stored yet. Enter one and save first.' };
    headers.Authorization = 'Basic ' + Buffer.from((config.username || '') + ':' + secrets.password).toString('base64');
  } else if (style === 'Query parameter') {
    if (!secrets.apiKey) return { error: 'No API key is stored yet. Enter one and save first.' };
    url += (url.indexOf('?') === -1 ? '?' : '&') + encodeURIComponent(config.paramName || 'key') + '=' + encodeURIComponent(secrets.apiKey);
  } else {
    return { error: 'Unknown authentication style "' + style + '".' };
  }
  // Some providers want a second, non-secret header alongside the credential
  // — Anthropic's API version, for one. The connector's preset carries it.
  String(config.staticHeaders || '').split(/[\n;]+/).forEach(line => {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  });
  if (!url) return { error: 'No test endpoint is set for this connector.' };
  if (/\{\{\w+\}\}/.test(url)) return { error: 'The test endpoint still contains a placeholder (' + (url.match(/\{\{\w+\}\}/) || [])[0] + '). Fill in that field and save.' };
  return { url, method: config.testMethod || 'GET', headers };
}

// GET /api/connections -> [{ id, config, hasSecret, enabled, status, ... }]
app.get('/api/connections', checkApiKey, (req, res) => {
  const ids = Object.keys(CONNECTOR_KIND);
  // An API connector's credential lives in the same file under its own
  // prefix; it is not one of these and is never listed here.
  Object.keys(connections).forEach(id => {
    if (id.indexOf('apiconn:') === 0 || id.indexOf('ai:') === 0 || id.indexOf('nsemf:') === 0) return;
    if (ids.indexOf(id) === -1) ids.push(id);
  });
  res.json({ connections: ids.map(publicConnection) });
});

// PUT /api/connections/:id  body: { config, enabled, secrets }
// A secret arriving as an empty string means "keep what is stored"; sending
// null for one clears it.
app.put('/api/connections/:id', checkApiKey, requireApiAdmin, (req, res) => {
  const id = req.params.id;
  if (!connKind(id)) return res.status(404).json({ error: 'unknown connector: ' + id });
  const body = req.body || {};
  const existing = connections[id] || { config: {}, secrets: {} };
  const before = { config: Object.assign({}, existing.config || {}), enabled: !!existing.enabled };
  if (body.config && typeof body.config === 'object') existing.config = Object.assign({}, existing.config, body.config);
  if (typeof body.enabled === 'boolean') existing.enabled = body.enabled;
  /* Who verified a provider's privacy terms, and when, is stamped here from
     the signed-in account — not taken from what the page sent. */
  if (isAiModel(id)) {
    if (isDynAi(id)) existing.config.kind = before.config.kind;   // a connection's kind is fixed once made
    const cfg = existing.config || {};
    const who = auditWho(req);
    if (cfg.privacyVerified === true && before.config.privacyVerified !== true) {
      cfg.privacyVerifiedBy = who.name || who.email || 'an administrator';
      cfg.privacyVerifiedAt = new Date().toISOString();
    } else if (cfg.privacyVerified !== true && before.config.privacyVerified === true) {
      cfg.privacyVerifiedBy = ''; cfg.privacyVerifiedAt = '';
    } else if (cfg.privacyVerified === true) {
      cfg.privacyVerifiedBy = before.config.privacyVerifiedBy || cfg.privacyVerifiedBy;
      cfg.privacyVerifiedAt = before.config.privacyVerifiedAt || cfg.privacyVerifiedAt;
    }
    existing.config = cfg;
  }
  existing.secrets = existing.secrets || {};
  if (body.secrets && typeof body.secrets === 'object') {
    Object.keys(body.secrets).forEach(k => {
      const v = body.secrets[k];
      if (v === null) { delete existing.secrets[k]; return; }   // explicitly cleared
      if (typeof v === 'string' && v.length) existing.secrets[k] = v;
      // '' — the user left the box blank, so the stored value stands
    });
  }
  /* Changing how the connector connects invalidates an earlier successful
     test. Recording a privacy decision or a masking choice does not: the
     endpoint and the credential are the same as when they were tested. */
  const POLICY_KEYS = ['privacyVerified', 'privacyNote', 'privacyVerifiedBy', 'privacyVerifiedAt', 'redactPII', 'privacyUrl', 'termsUrl'];
  const connChanged = Object.keys(body.config || {}).some(k => POLICY_KEYS.indexOf(k) === -1
    && JSON.stringify(before.config[k]) !== JSON.stringify((existing.config || {})[k]));
  const secretChanged = Object.keys(body.secrets || {}).some(k => body.secrets[k] === null || (typeof body.secrets[k] === 'string' && body.secrets[k].length));
  if (connChanged || secretChanged) {
    if (existing.status === 'Connected') existing.status = 'Configured — not tested since the last change';
    existing.lastTestOk = false;
  }
  existing.updatedAt = new Date().toISOString();
  connections[id] = existing;
  writeConnections();
  if (isAiModel(id)) {
    // What changed, never a value of a secret.
    const changed = Object.keys(body.config || {}).filter(k => JSON.stringify(before.config[k]) !== JSON.stringify((existing.config || {})[k]));
    const secretKeys = Object.keys(body.secrets || {}).filter(k => body.secrets[k] === null || (typeof body.secrets[k] === 'string' && body.secrets[k].length));
    if (changed.length || secretKeys.length) aiAudit(req, 'connector.config', { connector: id, fields: changed, secrets: secretKeys.map(k => k + (body.secrets[k] === null ? ' (cleared)' : ' (replaced)')) });
    if (before.enabled !== !!existing.enabled) aiAudit(req, existing.enabled ? 'connector.enabled' : 'connector.disabled', { connector: id });
    if (changed.indexOf('privacyVerified') >= 0) aiAudit(req, existing.config.privacyVerified ? 'privacy.verified' : 'privacy.withdrawn', { connector: id, note: String(existing.config.privacyNote || '').slice(0, 300) });
  }
  if (id === 'marketdata' || id === 'nsemcp') { marketSnapCache = null; marketBoardCache = null; }
  res.json({ connection: publicConnection(id) });
});

/* ---------------------------------------------------------------------
   MAIL — sending for real, through the stored Email connector.

   The CRM has always recorded what it "sent"; with SMTP credentials on the
   server it can actually send. If the connector is not set up, this says so
   and sends nothing: the caller records an honest "not sent" rather than a
   cheerful lie.
   --------------------------------------------------------------------- */
function encodeHeader(text) {
  const str = String(text || '');
  // Plain ASCII goes as-is; anything else is encoded so accents and ₹ survive.
  return /^[\x20-\x7E]*$/.test(str) ? str : '=?UTF-8?B?' + Buffer.from(str, 'utf8').toString('base64') + '?=';
}
function b64lines(buf) {
  return Buffer.from(buf).toString('base64').replace(/(.{76})/g, '$1\r\n');
}
// A filename a mail client will accept: no quotes, no CR/LF, nothing that could
// smuggle another header in, and non-ASCII encoded rather than sent raw.
function safeFilename(name) {
  const clean = String(name || 'attachment').replace(/[\r\n"\\]/g, '').replace(/[\/]/g, '-').trim().slice(0, 120);
  return clean || 'attachment';
}
const ATTACH_TYPE_RE = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,60}\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,60}$/;
function buildMessage({ fromEmail, fromName, to, cc, replyTo, subject, body, html, attachments, textAlt, inline }) {
  const boundaryDate = new Date().toUTCString();
  const id = '<' + crypto.randomBytes(12).toString('hex') + '@finowise-crm>';
  // base64 keeps UTF-8 intact and sidesteps line-length limits entirely.
  // base64 also means no body line can begin with a dot, so the lone dot that
  // ends DATA is never forged by the message itself.
  const encoded = b64lines(Buffer.from(String(body || ''), 'utf8'));
  const files = Array.isArray(attachments) ? attachments.filter(a => a && a.content) : [];
  const headers = [
    'From: ' + (fromName ? encodeHeader(fromName) + ' <' + fromEmail + '>' : fromEmail),
    'To: ' + to.join(', '),
  ];
  if (cc && cc.length) headers.push('Cc: ' + cc.join(', '));
  // Reply-To arrives from the caller: one plain address, or nothing. A CR or
  // LF in it would start a header of the caller's own.
  const reply = String(replyTo || '').trim();
  if (reply && ADDRESS_RE.test(reply)) headers.push('Reply-To: ' + reply);
  headers.push('Subject: ' + encodeHeader(subject));
  headers.push('Date: ' + boundaryDate);
  headers.push('Message-ID: ' + id);
  headers.push('MIME-Version: 1.0');
  /* (09-12-2026) An HTML letter the server draws itself (the DJT letters) carries its plain-text copy
     and its logo with it: multipart/alternative of the text and a multipart/related of the HTML and the
     images it names by cid:. Clients that show no HTML read the text. */
  const pics = Array.isArray(inline) ? inline.filter((p) => p && p.cid && p.content) : [];
  if (!files.length && html && (textAlt || pics.length)) {
    const alt = '=_finowise_alt_' + crypto.randomBytes(12).toString('hex');
    const rel = '=_finowise_rel_' + crypto.randomBytes(12).toString('hex');
    headers.push('Content-Type: multipart/alternative; boundary="' + alt + '"');
    const htmlPart = ['Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', encoded];
    const parts = ['--' + alt, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
      b64lines(Buffer.from(String(textAlt || ''), 'utf8')), '--' + alt];
    if (pics.length) {
      parts.push('Content-Type: multipart/related; boundary="' + rel + '"', '', '--' + rel, ...htmlPart);
      pics.forEach((p) => {
        const type = /^image\/(png|jpeg|gif)$/.test(String(p.contentType || '')) ? p.contentType : 'image/png';
        parts.push('--' + rel, 'Content-Type: ' + type, 'Content-Transfer-Encoding: base64',
          'Content-ID: <' + String(p.cid).replace(/[^A-Za-z0-9.@_-]/g, '') + '>', 'Content-Disposition: inline', '',
          b64lines(Buffer.from(String(p.content), 'base64')));
      });
      parts.push('--' + rel + '--');
    } else parts.push(...htmlPart);
    parts.push('--' + alt + '--', '');
    return { text: headers.join('\r\n') + '\r\n\r\n' + parts.join('\r\n'), messageId: id };
  }
  if (!files.length) {
    headers.push('Content-Type: text/' + (html ? 'html' : 'plain') + '; charset=UTF-8');
    headers.push('Content-Transfer-Encoding: base64');
    return { text: headers.join('\r\n') + '\r\n\r\n' + encoded, messageId: id };
  }
  // With attachments the message becomes multipart/mixed: the note first, then
  // one part per file. The boundary is random, so nothing in a document can
  // accidentally (or deliberately) end a part early.
  const boundary = '=_finowise_' + crypto.randomBytes(16).toString('hex');
  headers.push('Content-Type: multipart/mixed; boundary="' + boundary + '"');
  const parts = [
    '--' + boundary,
    'Content-Type: text/' + (html ? 'html' : 'plain') + '; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encoded,
  ];
  files.forEach(a => {
    const name = safeFilename(a.filename);
    const type = ATTACH_TYPE_RE.test(String(a.contentType || '')) ? a.contentType : 'application/octet-stream';
    parts.push('--' + boundary,
      'Content-Type: ' + type + '; name="' + name + '"',
      'Content-Transfer-Encoding: base64',
      'Content-Disposition: attachment; filename="' + name + '"',
      '',
      b64lines(Buffer.from(String(a.content), 'base64')));
  });
  parts.push('--' + boundary + '--', '');
  return { text: headers.join('\r\n') + '\r\n\r\n' + parts.join('\r\n'), messageId: id };
}
const ADDRESS_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
function cleanAddresses(value) {
  return String(value == null ? '' : value).split(/[,;]/).map(a => a.trim()).filter(Boolean);
}

// The client-credentials flow, which is what a server-to-server integration
// uses: no user sits in front of this, so there is nobody to send to a consent
// screen. The secret never leaves this process.
function graphToken(config, secrets, cb) {
  cb = callOnce(cb);
  const body = new URLSearchParams({
    client_id: config.clientId || '',
    client_secret: secrets.clientSecret || '',
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  }).toString();
  const target = new URL('https://login.microsoftonline.com/' + encodeURIComponent(config.tenantId || '') + '/oauth2/v2.0/token');
  const req = https.request({
    hostname: target.hostname, path: target.pathname, method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
    timeout: 12000,
  }, (res) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', d => { if (data.length < 8000) data += d; });
    res.on('end', () => {
      let parsed = {};
      try { parsed = JSON.parse(data); } catch (e) { /* fall through to the message below */ }
      if (res.statusCode >= 200 && res.statusCode < 300 && parsed.access_token) return cb(null, parsed.access_token);
      const why = parsed.error_description ? String(parsed.error_description).split('\n')[0] : (parsed.error || ('HTTP ' + res.statusCode));
      cb('Microsoft refused the credentials — ' + why);
    });
  });
  req.on('timeout', () => { req.destroy(); cb('Microsoft did not answer within 12 seconds.'); });
  req.on('error', e => cb('Could not reach Microsoft — ' + e.message));
  req.write(body);
  req.end();
}

// POST /api/outlook/meeting  { subject, start, end }
// Creates a real Teams meeting on the connected mailbox and returns its join
// link. 409 when the connector is not set up, so the UI can say which part.
app.post('/api/outlook/meeting', checkApiKey, (req, res) => {
  const c = connections.outlook;
  const config = (c && c.config) || {}, secrets = (c && c.secrets) || {};
  if (!c || !config.tenantId || !config.clientId) return res.status(409).json({ ok: false, notConfigured: true,
    message: 'Microsoft 365 is not connected. Add it under Setup → Connections.' });
  if (!c.enabled) return res.status(409).json({ ok: false, notConfigured: true,
    message: 'The Microsoft 365 connector is switched off. Tick "Enable this channel" on it.' });
  if (!config.userId) return res.status(409).json({ ok: false, notConfigured: true,
    message: 'The connector has no mailbox on it. Set the user principal name (you@firm.com) that meetings should be created under.' });
  const body = req.body || {};
  const start = body.start ? new Date(body.start) : new Date();
  if (isNaN(start)) return res.status(400).json({ ok: false, message: 'That start time is not a date.' });
  const end = body.end ? new Date(body.end) : new Date(start.getTime() + 60 * 60 * 1000);
  graphToken(config, secrets, (err, token) => {
    if (err) return res.status(502).json({ ok: false, message: err });
    const payload = JSON.stringify({
      startDateTime: start.toISOString(),
      endDateTime: (isNaN(end) ? new Date(start.getTime() + 3600000) : end).toISOString(),
      subject: String(body.subject || 'Meeting').slice(0, 250),
    });
    httpsProbeJson({
      url: 'https://graph.microsoft.com/v1.0/users/' + encodeURIComponent(config.userId) + '/onlineMeetings',
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: payload,
    }, (r) => {
      if (!r.ok) return res.status(502).json({ ok: false, message: 'Microsoft refused to create the meeting — ' + r.message });
      const join = r.json && (r.json.joinWebUrl || r.json.joinUrl);
      if (!join) return res.status(502).json({ ok: false, message: 'Microsoft created the meeting but returned no join link.' });
      res.json({ ok: true, joinUrl: join, id: r.json.id || '' });
    });
  });
});

// POST /api/mail/send  { to, cc?, subject, body, html?, replyTo?, attachments? }
// attachments: [{ filename, contentType, content }] where content is base64.
// 200 with { ok:true } only when the mail server took the message.
app.post('/api/mail/send', checkApiKey, (req, res) => sendMailRequest(req.body || {}, res, null));

/* ---------------------------------------------------------------------
   PIN AND IFSC LOOKUPS

   A team member's PIN fills their city, state and country; their IFSC
   fills the bank and the branch. Both are public directories — India
   Post's PIN list and the RBI IFSC list Razorpay publishes — asked from
   here rather than from the page, because a browser cannot call either
   without CORS they do not grant. The answer is cached, since a PIN or
   an IFSC does not move. Either base URL can be pointed elsewhere by
   environment variable, which is how the tests run without the internet.
   --------------------------------------------------------------------- */
const PIN_LOOKUP_URL = process.env.CRM_PIN_LOOKUP_URL || 'https://api.postalpincode.in/pincode/';
const IFSC_LOOKUP_URL = process.env.CRM_IFSC_LOOKUP_URL || 'https://ifsc.razorpay.com/';
const lookupCache = new Map();
async function lookupJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'Finowise-CRM/1.0' },
    signal: AbortSignal.timeout(8000) });
  let json = null;
  try { json = await res.json(); } catch (e) { /* a 404 page is not JSON, which is itself the answer */ }
  return { status: res.status, json };
}
function cachedLookup(key, work, res) {
  if (lookupCache.has(key)) return res.json(lookupCache.get(key));
  work().then((answer) => {
    if (answer.ok || answer.notFound) {
      if (lookupCache.size > 5000) lookupCache.clear();
      lookupCache.set(key, answer);
    }
    res.status(answer.ok || answer.notFound ? 200 : 502).json(answer);
  }).catch((e) => res.status(502).json({ ok: false,
    message: e && e.name === 'TimeoutError' ? 'the directory did not answer in time' : 'the directory could not be reached' }));
}
/* Two-step sign-in, from My Profile. Status, then a code to the account's
   own address, then the code back — and only then is it switched. */
const meOtp = new Map();   // userId -> challenge for enabling or disabling
app.get('/api/me/2fa', checkApiKey, (req, res) => {
  const user = signedInUser(req);
  if (!user) return res.status(401).json({ ok: false, message: 'not signed in' });
  res.set('Cache-Control', 'no-store').json({ ok: true, enabled: !!user.two_factor, email: maskEmail(user.email) });
});
app.post('/api/me/2fa/start', checkApiKey, (req, res) => {
  const user = signedInUser(req);
  if (!user) return res.status(401).json({ ok: false, message: 'not signed in' });
  const action = (req.body || {}).action === 'disable' ? 'disable' : 'enable';
  if ((action === 'enable') === !!user.two_factor)
    return res.status(409).json({ ok: false, message: 'Two-step sign-in is already ' + (user.two_factor ? 'on' : 'off') + '.' });
  const was = meOtp.get(user.id);
  if (was && was.purpose === action && (req.body || {}).resend) {
    const wait = resendProblem(was);
    if (wait) return res.status(429).json({ ok: false, message: wait });
    was.resends++;
    return sendOtp(was, (err) => err ? res.status(503).json({ ok: false, message: 'The code could not be emailed: ' + err })
      : res.json({ ok: true, sentTo: maskEmail(user.email), resendsLeft: OTP_MAX_RESENDS - was.resends }));
  }
  const ch = newOtpChallenge(user, action);
  otpChallenges.delete(ch.id);           // not a sign-in: it lives in meOtp only
  meOtp.set(user.id, ch);
  sendOtp(ch, (err) => {
    if (err) { meOtp.delete(user.id); return res.status(503).json({ ok: false, message: 'The code could not be emailed: ' + err }); }
    res.json({ ok: true, sentTo: maskEmail(user.email), resendsLeft: OTP_MAX_RESENDS });
  });
});
app.post('/api/me/2fa/verify', checkApiKey, (req, res) => {
  const user = signedInUser(req);
  if (!user) return res.status(401).json({ ok: false, message: 'not signed in' });
  const ch = meOtp.get(user.id);
  if (!ch) return res.status(409).json({ ok: false, message: 'Ask for a code first.' });
  const why = checkOtp(ch, (req.body || {}).code);
  if (why === 'expired' || why === 'locked') {
    meOtp.delete(user.id);
    return res.status(401).json({ ok: false, restart: true, message: why === 'expired'
      ? 'That code has expired. Ask for a new one.' : 'Too many wrong codes. Ask for a new one.' });
  }
  if (why) return res.status(401).json({ ok: false, message: 'That code is not right. '
    + (OTP_MAX_TRIES - ch.tries) + ' tr' + (OTP_MAX_TRIES - ch.tries === 1 ? 'y' : 'ies') + ' left.' });
  meOtp.delete(user.id);
  setUserTwoFactor.run(ch.purpose === 'enable' ? 1 : 0, user.id);
  res.json({ ok: true, enabled: ch.purpose === 'enable' });
});

function pinLookup(req, res) {
  const pin = String(req.params.pin || '');
  if (!/^[1-9][0-9]{5}$/.test(pin)) return res.status(400).json({ ok: false, message: 'A PIN code is 6 digits.' });
  cachedLookup('pin:' + pin, async () => {
    const { json } = await lookupJson(PIN_LOOKUP_URL + pin);
    const row = Array.isArray(json) ? json[0] : null;
    if (!row || typeof row !== 'object') return { ok: false, message: 'the PIN directory gave no usable answer' };
    const offices = Array.isArray(row.PostOffice) ? row.PostOffice : [];
    if (String(row.Status) !== 'Success' || !offices.length) return { ok: false, notFound: true };
    const first = offices[0] || {};
    return { ok: true, pin, city: first.District || first.Block || '', state: first.State || '',
      country: first.Country || 'India', offices: offices.slice(0, 20).map((o) => o && o.Name).filter(Boolean) };
  }, res);
}
app.get('/api/lookup/pincode/:pin', checkApiKey, pinLookup);
/* A client filling their own form types a PIN too, and their city, state
   and country fill the same way. The link's token is the permission: a
   PIN is public information, but the lookup is not offered to anyone
   who does not hold a live link. */
app.get('/api/public/pincode/:pin', (req, res) => {
  if (!publicScope(String(req.query.token || ''))) return res.status(404).json({ ok: false, message: 'This link is not valid any more.' });
  pinLookup(req, res);
});
function ifscLookup(req, res) {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(code)) return res.status(400).json({ ok: false, message: 'An IFSC is 11 characters, like SBIN0001234.' });
  cachedLookup('ifsc:' + code, async () => {
    const { status, json } = await lookupJson(IFSC_LOOKUP_URL + code);
    if (status === 404) return { ok: false, notFound: true };
    if (status !== 200 || !json || !json.BANK) return { ok: false, message: 'the IFSC directory gave no usable answer' };
    return { ok: true, ifsc: code, bank: json.BANK, branch: json.BRANCH || '', city: json.CITY || '',
      state: json.STATE || '', address: json.ADDRESS || '', micr: json.MICR || '' };
  }, res);
}
app.get('/api/lookup/ifsc/:code', checkApiKey, ifscLookup);
/* A client filling their own CIF types the IFSC too: the same lookup,
   behind the same rule as the PIN one — a live link is the permission. */
app.get('/api/public/ifsc/:code', (req, res) => {
  if (!publicScope(String(req.query.token || ''))) return res.status(404).json({ ok: false, message: 'This link is not valid any more.' });
  ifscLookup(req, res);
});

/* ---------------------------------------------------------------------
   THE AADHAAR VAULT.

   A client record keeps the last four digits of an Aadhaar number and
   nothing more, because data.json is handed to every signed-in browser.
   The full number, where the firm needs it, lives here instead: in its
   own file beside data.json, encrypted, and served by this process only
   to an account management has approved by name or by role.

   Approval is decided here, against the sign-in account, not by hiding a
   button in the page — the page only asks. An admin account is
   management: it grants and withdraws access, and it is not exempt
   itself; an admin who wants to see a number approves themselves, and
   that approval is on the record like anybody else's. Every look, and
   every refusal, is written to the vault's own log.
   --------------------------------------------------------------------- */
const AADHAAR_FILE = process.env.CRM_AADHAAR_FILE || path.join(path.dirname(DB_FILE), 'aadhaar-vault.json');
const AADHAAR_KEY_FILE = AADHAAR_FILE.replace(/\.json$/, '') + '.key';
function aadhaarKey() {
  if (process.env.CRM_AADHAAR_KEY) return crypto.createHash('sha256').update(process.env.CRM_AADHAAR_KEY).digest();
  if (process.env.CRM_SESSION_SECRET) {
    return crypto.createHash('sha256').update(process.env.CRM_SESSION_SECRET + ':aadhaar-vault').digest();
  }
  // No secret configured (a laptop): a key of its own, kept beside the vault.
  try { return Buffer.from(fs.readFileSync(AADHAAR_KEY_FILE, 'utf8').trim(), 'hex'); } catch (e) { /* first run */ }
  const k = crypto.randomBytes(32);
  fs.writeFileSync(AADHAAR_KEY_FILE, k.toString('hex'), { mode: 0o600 });
  return k;
}
function vaultRead() {
  try {
    const v = JSON.parse(fs.readFileSync(AADHAAR_FILE, 'utf8'));
    return { clients: v.clients || {}, approved: { emails: (v.approved || {}).emails || [], roles: (v.approved || {}).roles || [] },
      log: Array.isArray(v.log) ? v.log : [] };
  } catch (e) { return { clients: {}, approved: { emails: [], roles: [] }, log: [] }; }
}
function vaultWrite(v) {
  v.log = v.log.slice(-5000);
  const tmp = AADHAAR_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 });
  fs.renameSync(tmp, AADHAAR_FILE);
}
function vaultSeal(number) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', aadhaarKey(), iv);
  const enc = Buffer.concat([c.update(number, 'utf8'), c.final()]);
  return { iv: iv.toString('hex'), tag: c.getAuthTag().toString('hex'), enc: enc.toString('hex') };
}
function vaultOpen(row) {
  const d = crypto.createDecipheriv('aes-256-gcm', aadhaarKey(), Buffer.from(row.iv, 'hex'));
  d.setAuthTag(Buffer.from(row.tag, 'hex'));
  return Buffer.concat([d.update(Buffer.from(row.enc, 'hex')), d.final()]).toString('utf8');
}
// The same check the page makes: 12 digits, not starting 0 or 1, Verhoeff check digit.
const VH_D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],
  [4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],
  [8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VH_P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],
  [9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
function aadhaarValid(d) {
  if (!/^[2-9][0-9]{11}$/.test(d)) return false;
  let c = 0;
  d.split('').reverse().forEach((ch, i) => { c = VH_D[c][VH_P[i % 8][Number(ch)]]; });
  return c === 0;
}
function aadhaarApproved(user, v) {
  if (!user) return false;
  const email = String(user.email || '').toLowerCase();
  if (v.approved.emails.some((e) => String(e).toLowerCase() === email)) return true;
  return !!user.crm_role && v.approved.roles.indexOf(user.crm_role) >= 0;
}
function vaultLog(v, user, action, clientId, note) {
  v.log.push({ at: new Date().toISOString(), by: (user && user.email) || '', action, clientId: clientId || '', note: note || '' });
}
// Who may see, and whether the person asking is one of them.
app.get('/api/aadhaar/access', checkApiKey, (req, res) => {
  const user = signedInUser(req);
  const v = vaultRead();
  const admin = !!(user && user.role === 'admin');
  res.set('Cache-Control', 'no-store').json({ ok: true, me: { email: (user && user.email) || '', admin,
    approved: aadhaarApproved(user, v) }, approved: admin ? v.approved : undefined,
    log: admin ? v.log.slice(-200).reverse() : undefined });
});
app.put('/api/aadhaar/access', checkApiKey, requireApiAdmin, (req, res) => {
  const user = signedInUser(req);
  const b = req.body || {};
  const v = vaultRead();
  const list = (x) => Array.from(new Set((Array.isArray(x) ? x : []).map((s) => String(s).trim()).filter(Boolean)));
  const before = JSON.stringify(v.approved);
  v.approved = { emails: list(b.emails).map((e) => e.toLowerCase()), roles: list(b.roles) };
  if (JSON.stringify(v.approved) !== before) {
    vaultLog(v, user, 'access changed', '', 'accounts: ' + (v.approved.emails.join(', ') || 'none')
      + '; roles: ' + (v.approved.roles.join(', ') || 'none'));
  }
  vaultWrite(v);
  res.json({ ok: true, approved: v.approved });
});
// Store a full number. Anybody who may edit a client may put one in; seeing
// it again is the approved question.
app.put('/api/aadhaar/:clientId', checkApiKey, (req, res) => {
  const user = signedInUser(req);
  const id = String(req.params.clientId || '');
  const number = String((req.body || {}).number || '').replace(/[\s-]/g, '');
  if (!id) return res.status(400).json({ ok: false, message: 'Which client?' });
  const v = vaultRead();
  if (!number) {
    if (v.clients[id]) { delete v.clients[id]; vaultLog(v, user, 'removed', id); vaultWrite(v); }
    return res.json({ ok: true, removed: true });
  }
  if (!aadhaarValid(number)) return res.status(422).json({ ok: false, message: 'Please enter a valid Aadhaar number.' });
  v.clients[id] = Object.assign(vaultSeal(number), { last4: number.slice(-4), at: new Date().toISOString(),
    by: (user && user.email) || '' });
  vaultLog(v, user, 'stored', id, 'ending ' + number.slice(-4));
  vaultWrite(v);
  res.json({ ok: true, last4: number.slice(-4) });
});
app.get('/api/aadhaar/:clientId', checkApiKey, (req, res) => {
  const user = signedInUser(req);
  const id = String(req.params.clientId || '');
  const v = vaultRead();
  res.set('Cache-Control', 'no-store');
  if (!aadhaarApproved(user, v)) {
    vaultLog(v, user, 'refused', id); vaultWrite(v);
    return res.status(403).json({ ok: false, message: 'The full Aadhaar number is shown only to people management has approved.' });
  }
  const row = v.clients[id];
  if (!row) return res.status(404).json({ ok: false, message: 'Only the last four digits of this Aadhaar number are on file.' });
  let number;
  try { number = vaultOpen(row); } catch (e) {
    return res.status(500).json({ ok: false, message: 'The stored number could not be read.' });
  }
  vaultLog(v, user, 'viewed', id, 'ending ' + row.last4); vaultWrite(v);
  res.json({ ok: true, number });
});

/* ---------------------------------------------------------------------
   LIVE NAVs

   AMFI publishes every scheme's latest NAV in one public text file, once
   each business day. The page cannot read it (no CORS), so it asks here:
   it sends the scheme names (and ISINs, when an import gave them) of the
   holdings it is drawing, and gets back each one's latest NAV and its
   date. The file is read at most once every thirty minutes. The URL can be
   pointed elsewhere by environment variable, which is how the tests run
   without the internet.
   --------------------------------------------------------------------- */
const NAV_URL = process.env.CRM_NAV_URL || 'https://www.amfiindia.com/spages/NAVAll.txt';
let navCache = null, navLoading = null;
const NAV_DROP = new Set(['fund', 'plan', 'option', 'growth', 'the', 'india', 'scheme', 'of', 'mutual', 'mf']);
function navTokens(name) {
  return String(name || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
    .filter((w) => w && !NAV_DROP.has(w));
}
async function navList() {
  if (navCache && Date.now() - navCache.at < 30 * 60 * 1000) return navCache;
  if (navLoading) return navLoading;
  navLoading = (async () => {
    let res;
    try {
      res = await fetch(NAV_URL, { headers: { 'User-Agent': 'Finowise-CRM/1.0' }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error('AMFI answered ' + res.status);
    } catch (e) {
      /* AMFI unreachable: the NAV file last pulled from NSE MF Invest, if there is one, said so in `source`. */
      const alt = typeof nseMf !== 'undefined' && nseMf.navRows();
      if (!alt || !alt.rows.length) throw e;
      const rows = alt.rows.map((r) => ({ code: r.code, isin: r.isin, name: r.name, nav: r.nav, date: r.date, toks: new Set(navTokens(r.name)),
        direct: /\bdirect\b/i.test(r.name), growth: /growth/i.test(r.name) && !/idcw|dividend|bonus/i.test(r.name) }));
      navCache = { at: Date.now(), fetchedAt: alt.at, rows, source: 'NSE MF Invest' };
      marketHealth.navError = 'AMFI: ' + (e.message || e) + ' — using the NSE MF Invest NAV file of ' + alt.at;
      return navCache;
    }
    const rows = [];
    /* AMFI's columns are read from its header line: the file once had 6 (… Scheme Name;Net Asset Value;Date) and now
       has 8 (… Scheme Name;Plan;Option;Net Asset Value;Date). The plan and option, when given, say direct / growth. */
    let col = { nav: 4, date: 5, plan: -1, option: -1 };
    /* The file's own headings: "Open Ended Schemes(Equity Scheme - Flexi Cap Fund)" opens a SEBI category, and a
       line with no ';' under it names the fund house of the rows that follow (04-12-2026, for Value Matrix). */
    let amc = '', cat = '';
    String(await res.text()).split(/\r?\n/).forEach((line) => {
      const f = line.split(';');
      if (f.length === 1) {
        const t = line.trim();
        if (!t) return;
        const m = /schemes?\s*\((.+)\)\s*$/i.exec(t);
        if (m) { cat = m[1].trim(); amc = ''; } else if (t.length <= 120) amc = t;
        return;
      }
      if (/^\s*scheme code\s*;/i.test(line)) {
        const h = f.map((x) => x.trim().toLowerCase());
        const at = (re) => h.findIndex((x) => re.test(x));
        col = { nav: at(/net asset value/), date: at(/^date$/), plan: at(/^plan$/), option: at(/^option$/) };
        if (col.nav < 0) col.nav = 4;
        if (col.date < 0) col.date = col.nav + 1;
        return;
      }
      if (f.length < 6 || !/^\d+$/.test(f[0].trim())) return;
      const nav = parseFloat(f[col.nav]);
      if (!isFinite(nav)) return;
      const name = f[3].trim();
      const plan = col.plan >= 0 ? String(f[col.plan] || '') : '', option = col.option >= 0 ? String(f[col.option] || '') : '';
      rows.push({ code: f[0].trim(), isin: [f[1].trim(), f[2].trim()].filter((x) => x && x !== '-'), name, nav, date: String(f[col.date] || '').trim(), amc, cat,
        toks: new Set(navTokens(name)), direct: /\bdirect\b/i.test(name + ' ' + plan),
        growth: /growth/i.test(name + ' ' + option) && !/idcw|dividend|bonus/i.test(name + ' ' + option) });
    });
    if (!rows.length) throw new Error('the NAV file had no schemes in it');
    navCache = { at: Date.now(), fetchedAt: new Date().toISOString(), rows };
    marketHealth.navOk = navCache.fetchedAt; marketHealth.navCount = rows.length; marketHealth.navError = '';
    return navCache;
  })();
  try { return await navLoading; } catch (e) { marketHealth.navError = String(e.message || e); throw e; } finally { navLoading = null; }
}
/* The scheme a holding is: by ISIN when there is one; otherwise the AMFI
   name holding every word of the holding's name, the same plan (direct
   or regular) and the growth option preferred, the shortest name winning. */
function navMatch(list, q) {
  const isin = String(q.isin || '').trim().toUpperCase();
  if (isin) { const hit = list.rows.find((r) => r.isin.includes(isin)); if (hit) return hit; }
  const want = navTokens(q.name).filter((w) => !['direct', 'regular', 'idcw', 'dividend', 'payout', 'reinvestment'].includes(w));
  if (!want.length) return null;
  const direct = /\bdirect\b/i.test(q.name || '');
  let best = null, score = -1;
  for (const r of list.rows) {
    if (!want.every((w) => r.toks.has(w))) continue;
    const s = (r.direct === direct ? 4 : 0) + (r.growth ? 2 : 0) - r.toks.size / 100;
    if (s > score) { score = s; best = r; }
  }
  return best;
}
app.post('/api/market/nav', checkApiKey, async (req, res) => {
  const items = Array.isArray((req.body || {}).items) ? req.body.items.slice(0, 500) : [];
  try {
    const list = await navList();
    const results = items.map((q) => {
      const hit = navMatch(list, q || {});
      return hit ? { name: q.name, isin: q.isin || '', code: hit.code, scheme: hit.name, nav: hit.nav, date: hit.date } : { name: q.name, isin: q.isin || '', missing: true };
    });
    res.set('Cache-Control', 'no-store').json({ ok: true, source: list.source || 'AMFI', fetchedAt: list.fetchedAt, results });
  } catch (e) {
    // A 200 with ok:false, not a 5xx: AMFI being down is an answer the
    // client card shows ("statement values shown"), not a failed request
    // for the browser to log against the page.
    res.set('Cache-Control', 'no-store').json({ ok: false, message: e && e.name === 'TimeoutError' ? 'AMFI did not answer in time' : 'the AMFI NAV list could not be read: ' + (e && e.message || e) });
  }
});

/* ---------------------------------------------------------------------
   LIVE MARKET PRICES

   "HDFC Bank ka share live dikhao", "Reliance ya TCS, konsa loon?": LEXI
   reads any listed company or index here. The page sends a name or a
   symbol; this resolves it to an NSE (or BSE) listing, reads a year of
   daily prices and works out what an advisor looks at: the day's move,
   where it sits in its 52-week range, returns, RSI and the 20/50/200-day
   averages. Headlines come with the search.

   The source is Yahoo Finance's public chart and search endpoints, which
   need no key. They are unofficial and can change or be rate-limited, so
   everything that knows their shape is in the two functions below: a
   licensed feed replaces them without touching anything else. Answers are
   kept for a minute. CRM_MARKET_URL points it elsewhere (the tests).
   --------------------------------------------------------------------- */
const MARKET_URL = String(process.env.CRM_MARKET_URL || 'https://query1.finance.yahoo.com').replace(/\/+$/, '');
const MARKET_SOURCE = 'Yahoo Finance';
const marketCache = new Map();
/* How the price feed and AMFI are answering, for Market Intelligence's source panel. */
const marketHealth = { lastOk: null, lastError: '', lastErrorAt: null, lastMs: null, calls: 0, fails: 0, navOk: null, navCount: 0, navError: '' };
// How long a price answer is kept; the tests set CRM_MARKET_CACHE_SECONDS=0 so a second read sees the feed's new price.
const marketTtl = (ms) => (process.env.CRM_MARKET_CACHE_SECONDS ? Number(process.env.CRM_MARKET_CACHE_SECONDS) * 1000 : ms);
async function marketGet(path, ttl) {
  const url = MARKET_URL + path;
  const hit = marketCache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.json;
  const t0 = Date.now();
  marketHealth.calls++;
  let res;
  try {
    res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Finowise-CRM/1.0)', Accept: 'application/json' },
      signal: AbortSignal.timeout(12000) });
  } catch (e) { marketHealth.fails++; marketHealth.lastError = e && e.name === 'TimeoutError' ? 'no answer in 12 seconds' : String(e.message || e); marketHealth.lastErrorAt = new Date().toISOString(); throw e; }
  marketHealth.lastMs = Date.now() - t0;
  if (res.status === 404) { marketHealth.lastOk = new Date().toISOString(); return null; }
  if (!res.ok) { marketHealth.fails++; marketHealth.lastError = 'answered ' + res.status; marketHealth.lastErrorAt = new Date().toISOString(); throw new Error('the price feed answered ' + res.status); }
  const json = await res.json();
  marketHealth.lastOk = new Date().toISOString();
  marketCache.set(url, { at: Date.now(), json });
  if (marketCache.size > 400) marketCache.delete(marketCache.keys().next().value);
  return json;
}
// The names people use for the indices, mapped to the feed's symbols.
const MARKET_ALIASES = {
  'nifty': '^NSEI', 'nifty 50': '^NSEI', 'nifty50': '^NSEI', 'sensex': '^BSESN', 'bse sensex': '^BSESN',
  'bank nifty': '^NSEBANK', 'banknifty': '^NSEBANK', 'nifty bank': '^NSEBANK', 'nifty it': '^CNXIT',
  'nifty midcap': '^NSEMDCP50', 'midcap': '^NSEMDCP50', 'nifty pharma': '^CNXPHARMA', 'nifty auto': '^CNXAUTO',
};
const marketIndian = (s) => /\.(NS|BO)$/.test(s) || /^\^/.test(s);
/* A name or a symbol to listings, best first: NSE before BSE, and the
   headlines the search returned. */
async function marketSearch(q) {
  const key = q.toLowerCase().replace(/\s+/g, ' ').trim();
  if (MARKET_ALIASES[key]) return { listings: [{ symbol: MARKET_ALIASES[key], name: q.toUpperCase(), type: 'INDEX' }], news: [] };
  const json = await marketGet('/v1/finance/search?q=' + encodeURIComponent(q) + '&quotesCount=10&newsCount=6&lang=en-IN&region=IN', 10 * 60 * 1000);
  const quotes = ((json && json.quotes) || []).filter((x) => x && x.symbol && marketIndian(x.symbol)
    && /^(EQUITY|INDEX|ETF)$/i.test(x.quoteType || 'EQUITY'));
  quotes.sort((a, b) => (/\.NS$/.test(b.symbol) - /\.NS$/.test(a.symbol)));
  const seen = new Set(), listings = [];
  quotes.forEach((x) => {
    const base = x.symbol.replace(/\.(NS|BO)$/, '');
    if (seen.has(base)) return; seen.add(base);
    listings.push({ symbol: x.symbol, name: x.longname || x.shortname || x.symbol, type: x.quoteType || 'EQUITY',
      sector: x.sectorDisp || x.sector || '', industry: x.industryDisp || x.industry || '' });
  });
  // A bare NSE code ("TCS", "HDFCBANK") that the search did not return still gets tried as itself.
  if (!listings.length && /^[A-Z0-9&-]{2,20}$/i.test(q.trim())) listings.push({ symbol: q.trim().toUpperCase() + '.NS', name: q.trim().toUpperCase(), type: 'EQUITY' });
  const news = ((json && json.news) || []).slice(0, 6).map((n) => ({ title: n.title, publisher: n.publisher || '',
    time: n.providerPublishTime ? new Date(n.providerPublishTime * 1000).toISOString() : '' }));
  return { listings, news };
}
const marketRound = (n, d = 2) => (n == null || !isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
function marketSma(c, n) { return c.length >= n ? c.slice(-n).reduce((a, b) => a + b, 0) / n : null; }
function marketRsi(c, n = 14) {
  if (c.length <= n) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d > 0) gain += d; else loss -= d; }
  gain /= n; loss /= n;
  for (let i = n + 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    gain = (gain * (n - 1) + Math.max(d, 0)) / n; loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
  }
  return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
}
/* The checks a chartist runs, computed here so the model reads them and never
   works them out: trend strength (ADX), momentum (MACD, RSI), volatility (ATR,
   Bollinger Bands), the nearest levels, volume against its norm and how many
   of the standard checks lean up. A checklist of what the chart shows, not a
   forecast. */
function marketEma(c, n) {
  if (c.length < n) return [];
  const k = 2 / (n + 1), out = new Array(c.length).fill(null);
  let e = c.slice(0, n).reduce((a, b) => a + b, 0) / n; out[n - 1] = e;
  for (let i = n; i < c.length; i++) { e = c[i] * k + e * (1 - k); out[i] = e; }
  return out;
}
function marketAdx(H, L, C, n = 14) {
  if (C.length < n * 2 + 1) return null;
  let tr = 0, pdm = 0, ndm = 0; const dx = [];
  for (let i = 1; i <= C.length - 1; i++) {
    const up = H[i] - H[i - 1], dn = L[i - 1] - L[i];
    const t = Math.max(H[i] - L[i], Math.abs(H[i] - C[i - 1]), Math.abs(L[i] - C[i - 1]));
    const p = up > dn && up > 0 ? up : 0, m = dn > up && dn > 0 ? dn : 0;
    if (i <= n) { tr += t; pdm += p; ndm += m; }
    else { tr = tr - tr / n + t; pdm = pdm - pdm / n + p; ndm = ndm - ndm / n + m; }
    if (i >= n && tr > 0) {
      const pdi = 100 * pdm / tr, ndi = 100 * ndm / tr;
      dx.push({ dx: pdi + ndi === 0 ? 0 : 100 * Math.abs(pdi - ndi) / (pdi + ndi), pdi, ndi });
    }
  }
  if (dx.length < n) return null;
  let adx = dx.slice(0, n).reduce((a, b) => a + b.dx, 0) / n;
  for (let i = n; i < dx.length; i++) adx = (adx * (n - 1) + dx[i].dx) / n;
  const last = dx[dx.length - 1];
  return { adx, plusDi: last.pdi, minusDi: last.ndi };
}
function marketAtr(H, L, C, n = 14) {
  if (C.length <= n) return null;
  const tr = (i) => Math.max(H[i] - L[i], Math.abs(H[i] - C[i - 1]), Math.abs(L[i] - C[i - 1]));
  let a = 0; for (let i = 1; i <= n; i++) a += tr(i); a /= n;
  for (let i = n + 1; i < C.length; i++) a = (a * (n - 1) + tr(i)) / n;
  return a;
}
function marketTechnicals(C, H, L, V, price, rsi, sma50, sma200) {
  const R = marketRound, t = {};
  const e12 = marketEma(C, 12), e26 = marketEma(C, 26);
  if (e26.length) {
    const line = []; for (let i = 0; i < C.length; i++) if (e26[i] != null) line.push(e12[i] - e26[i]);
    const sig = marketEma(line, 9);
    if (sig.length) {
      const m = line[line.length - 1], sg = sig[sig.length - 1], h = m - sg, hp = line[line.length - 2] - sig[sig.length - 2];
      t.macd = { line: R(m, 2), signal: R(sg, 2), histogram: R(h, 2), histogramRising: h > hp,
        state: m > sg ? (m > 0 ? 'above its signal line and above zero: bullish momentum' : 'above its signal line but still below zero: a recovery attempt')
          : (m < 0 ? 'below its signal line and below zero: bearish momentum' : 'below its signal line but above zero: momentum fading') };
    }
  }
  if (C.length >= 20) {
    const w = C.slice(-20), mid = w.reduce((a, b) => a + b, 0) / 20, sd = Math.sqrt(w.reduce((a, b) => a + (b - mid) ** 2, 0) / 20);
    const up = mid + 2 * sd, lo = mid - 2 * sd;
    t.bollinger = { upper: R(up), middle: R(mid), lower: R(lo), percentB: sd ? R((price - lo) / (up - lo) * 100, 0) : null, bandwidthPct: mid ? R(4 * sd / mid * 100, 1) : null };
  }
  const adx = marketAdx(H, L, C);
  if (adx) t.trendStrength = { adx: R(adx.adx, 0), plusDi: R(adx.plusDi, 0), minusDi: R(adx.minusDi, 0),
    reading: adx.adx >= 40 ? 'very strong trend' : adx.adx >= 25 ? 'a trending market' : adx.adx >= 20 ? 'a trend is forming' : 'no real trend: a range-bound market',
    direction: adx.plusDi > adx.minusDi ? 'buyers lead' : 'sellers lead' };
  const atr = marketAtr(H, L, C);
  if (atr) t.atr14 = { value: R(atr), pctOfPrice: price ? R(atr / price * 100, 1) : null };
  if (C.length > 20) {
    const r = []; for (let i = C.length - 60 > 0 ? C.length - 60 : 1; i < C.length; i++) r.push(Math.log(C[i] / C[i - 1]));
    const mu = r.reduce((a, b) => a + b, 0) / r.length;
    t.volatilityPct = R(Math.sqrt(r.reduce((a, b) => a + (b - mu) ** 2, 0) / (r.length - 1)) * Math.sqrt(252) * 100, 1);
  }
  const lv = {}; [20, 60].forEach((n) => { if (L.length >= n) { lv['low' + n] = R(Math.min(...L.slice(-n))); lv['high' + n] = R(Math.max(...H.slice(-n))); } });
  if (lv.low20 != null) {
    t.levels = lv;
    t.levels.note = 'support is the recent lows, resistance the recent highs; ' + (price <= lv.low20 * 1.01 ? 'price is sitting on its 20-day support' : price >= lv.high20 * 0.99 ? 'price is pressing its 20-day resistance' : 'price is between them');
  }
  const vs = V.filter((v) => v > 0);
  if (V.length >= 21 && V[V.length - 1] > 0 && vs.length > V.length * 0.8) {
    const avg = V.slice(-21, -1).reduce((a, b) => a + b, 0) / 20;
    if (avg > 0) t.volumeVsAvg20 = R(V[V.length - 1] / avg, 2);
  }
  // A cross of the 50- and 200-day averages in the last 30 sessions.
  if (C.length >= 230) {
    const sm = (i, n) => C.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n;
    let was = null;
    for (let i = C.length - 31; i < C.length; i++) { const above = sm(i, 50) > sm(i, 200); if (was != null && above !== was) t.crossLast30 = above ? 'golden cross (50-day moved above the 200-day)' : 'death cross (50-day moved below the 200-day)'; was = above; }
  }
  // The checklist: one point each way, so the advisor sees how broad the lean is.
  const checks = [];
  const add = (label, ok) => { if (ok != null) checks.push({ label, up: !!ok }); };
  if (sma50 != null) add('price vs 50-day average', price > sma50);
  if (sma200 != null) add('price vs 200-day average', price > sma200);
  if (sma50 != null && sma200 != null) add('50-day vs 200-day average', sma50 > sma200);
  if (t.macd) { add('MACD vs signal line', t.macd.line > t.macd.signal); add('MACD histogram direction', t.macd.histogramRising); }
  if (rsi != null) add('RSI vs 50', rsi > 50);
  if (t.trendStrength) add('buyers vs sellers (+DI vs -DI)', t.trendStrength.plusDi > t.trendStrength.minusDi);
  const ups = checks.filter((c) => c.up).length;
  if (checks.length >= 4) {
    const share = ups / checks.length;
    t.checklist = { positive: ups, of: checks.length, bias: share >= 0.75 ? 'bullish' : share <= 0.25 ? 'bearish' : share >= 0.55 ? 'mildly bullish' : share <= 0.45 ? 'mildly bearish' : 'neutral',
      againstTheLean: checks.filter((c) => c.up !== (share >= 0.5)).map((c) => c.label) };
  }
  if (rsi != null) t.rsiReading = rsi >= 70 ? 'overbought: stretched, prone to a pause' : rsi <= 30 ? 'oversold: stretched down, prone to a bounce' : rsi >= 55 ? 'firm' : rsi <= 45 ? 'weak' : 'neutral';
  return t;
}
/* One listing's year of daily prices, read down to what an advisor uses. */
async function marketQuote(symbol, opts) {
  const json = await marketGet('/v8/finance/chart/' + encodeURIComponent(symbol) + '?range=1y&interval=1d', marketTtl(60 * 1000));
  const r = json && json.chart && json.chart.result && json.chart.result[0];
  if (!r || !r.meta) return null;
  const m = r.meta, q = ((r.indicators || {}).quote || [])[0] || {};
  const bars = (r.timestamp || []).map((t, i) => ({ t: t * 1000, c: (q.close || [])[i], h: (q.high || [])[i], l: (q.low || [])[i], v: (q.volume || [])[i] || 0 }))
    .filter((b) => b.c != null && isFinite(b.c));
  if (!bars.length && m.regularMarketPrice == null) return null;
  const price = m.regularMarketPrice != null ? m.regularMarketPrice : bars[bars.length - 1].c;
  const time = m.regularMarketTime ? m.regularMarketTime * 1000 : bars[bars.length - 1].t;
  // The previous session's close: the last bar from an earlier trading day than the price's own (in IST).
  const istDay = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
  const earlier = bars.filter((b) => istDay(b.t) < istDay(time));
  const prev = earlier.length ? earlier[earlier.length - 1].c : (m.previousClose != null ? m.previousClose : null);
  const closes = bars.map((b) => b.c);
  if (closes.length && istDay(bars[bars.length - 1].t) === istDay(time)) closes[closes.length - 1] = price; else closes.push(price);
  const history = bars.map((b) => [istDay(b.t), marketRound(b.c)]);
  if (history.length && history[history.length - 1][0] === istDay(time)) history[history.length - 1][1] = marketRound(price); else history.push([istDay(time), marketRound(price)]);
  const back = (n) => (closes.length > n ? (price / closes[closes.length - 1 - n] - 1) * 100 : null);
  const hi = m.fiftyTwoWeekHigh != null ? m.fiftyTwoWeekHigh : Math.max(...bars.map((b) => b.h || b.c));
  const lo = m.fiftyTwoWeekLow != null ? m.fiftyTwoWeekLow : Math.min(...bars.map((b) => b.l || b.c));
  const sma50 = marketSma(closes, 50), sma200 = marketSma(closes, 200);
  // High, low and volume lined up with `closes` (a live price on a new day adds a bar of its own).
  const H = bars.map((b) => (b.h != null && isFinite(b.h) ? b.h : b.c)), L = bars.map((b) => (b.l != null && isFinite(b.l) ? b.l : b.c)), V = bars.map((b) => b.v);
  if (closes.length > H.length) { H.push(price); L.push(price); V.push(0); } else { H[H.length - 1] = Math.max(H[H.length - 1], price); L[L.length - 1] = Math.min(L[L.length - 1], price); }
  const technical = marketTechnicals(closes, H, L, V, price, marketRsi(closes), sma50, sma200);
  return {
    symbol: m.symbol || symbol, name: m.longName || m.shortName || symbol, exchange: m.fullExchangeName || m.exchangeName || '',
    currency: m.currency || 'INR', price: marketRound(price), time: new Date(time).toISOString(),
    prevClose: marketRound(prev), change: prev ? marketRound(price - prev) : null, changePct: prev ? marketRound((price / prev - 1) * 100) : null,
    dayHigh: marketRound(m.regularMarketDayHigh), dayLow: marketRound(m.regularMarketDayLow),
    high52: marketRound(hi), low52: marketRound(lo), fromHigh52Pct: hi ? marketRound((price / hi - 1) * 100) : null,
    returnsPct: { week: marketRound(back(5)), month: marketRound(back(21)), quarter: marketRound(back(63)), halfYear: marketRound(back(126)),
      year: closes.length > 200 ? marketRound((price / closes[0] - 1) * 100) : null },
    technical,
    rsi14: marketRound(marketRsi(closes), 1), sma20: marketRound(marketSma(closes, 20)), sma50: marketRound(sma50), sma200: marketRound(sma200),
    trend: sma50 && sma200 ? (price > sma50 && sma50 > sma200 ? 'uptrend: above the 50-day average, which is above the 200-day'
      : price < sma50 && sma50 < sma200 ? 'downtrend: below the 50-day average, which is below the 200-day'
      : 'mixed: between its 50-day and 200-day averages') : null,
    closes: bars.slice(-60).map((b, i, a) => [istDay(b.t), marketRound(i === a.length - 1 && istDay(b.t) === istDay(time) ? price : b.c)]),
    // The whole year, for the large chart a click on the card opens. Not sent to the model.
    history: history,
    // Research only: the year's daily open / high / low / close / volume, for pivots, ATR and swing levels.
    ...(opts && opts.ohlc ? { ohlc: (r.timestamp || []).map((t, i) => [istDay(t * 1000), marketRound((q.open || [])[i]), marketRound((q.high || [])[i]),
      marketRound((q.low || [])[i]), marketRound((q.close || [])[i]), (q.volume || [])[i] || 0]).filter((b) => [1, 2, 3, 4].every((k) => b[k] != null && isFinite(b[k]))) } : {}),
  };
}
/* Research only: the last five sessions in 15-minute candles, for VWAP, intraday ATR and the day's range. Kept a
   minute. [time ISO, open, high, low, close, volume]; an empty list when the feed has none (the engine then works
   from daily candles and says so). */
async function marketIntraday(symbol) {
  const json = await marketGet('/v8/finance/chart/' + encodeURIComponent(symbol) + '?range=5d&interval=15m', marketTtl(60 * 1000));
  const r = json && json.chart && json.chart.result && json.chart.result[0];
  if (!r) return { interval: '15m', bars: [] };
  const q = ((r.indicators || {}).quote || [])[0] || {};
  const bars = (r.timestamp || []).map((t, i) => [new Date(t * 1000).toISOString(), marketRound((q.open || [])[i]), marketRound((q.high || [])[i]),
    marketRound((q.low || [])[i]), marketRound((q.close || [])[i]), (q.volume || [])[i] || 0]).filter((b) => [1, 2, 3, 4].every((k) => b[k] != null && isFinite(b[k])));
  return { interval: '15m', range: '5d', bars: bars.slice(-400) };
}
const MARKET_SYMBOL_RE = /^[\^A-Za-z0-9.&_-]{1,30}$/;
// GET /api/market/quote?q=<company, index or symbol>, or ?symbol=<the feed's own symbol> to refresh one listing without searching
app.get('/api/market/quote', checkApiKey, async (req, res) => {
  const sym = String(req.query.symbol || '').trim();
  if (sym) {
    res.set('Cache-Control', 'no-store');
    if (!MARKET_SYMBOL_RE.test(sym)) return res.json({ ok: false, message: 'That is not a symbol.' });
    try {
      const quote = await marketQuote(sym);
      if (!quote) return res.json({ ok: false, notFound: true, query: sym, message: 'No price for "' + sym + '".' });
      return res.json({ ok: true, source: MARKET_SOURCE, fetchedAt: new Date().toISOString(), query: sym, quote, news: [], alternatives: [] });
    } catch (e) {
      return res.json({ ok: false, query: sym, message: 'live prices could not be read: ' + (e && e.message || e) });
    }
  }
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (!q) return res.status(400).json({ ok: false, message: 'Say which company or index.' });
  res.set('Cache-Control', 'no-store');
  try {
    const found = await marketSearch(q);
    for (const l of found.listings.slice(0, 3)) {
      const quote = await marketQuote(l.symbol);
      if (!quote) continue;
      if (l.sector) quote.sector = l.sector;
      if (l.industry) quote.industry = l.industry;
      return res.json({ ok: true, source: MARKET_SOURCE, fetchedAt: new Date().toISOString(), query: q, quote,
        news: found.news, alternatives: found.listings.filter((x) => x.symbol !== l.symbol).slice(0, 3) });
    }
    res.json({ ok: false, notFound: true, query: q, message: 'No NSE or BSE listing matched "' + q + '".' });
  } catch (e) {
    // As with NAVs: the feed being down is an answer for LEXI to pass on, not a failed request.
    res.json({ ok: false, query: q, message: e && e.name === 'TimeoutError' ? 'the price feed did not answer in time' : 'live prices could not be read: ' + (e && e.message || e) });
  }
});

/* The candles behind the large chart: open, high, low, close and volume for
   the timeframe asked, in the feed's own bar size for it. */
const MARKET_RANGES = { '1D': ['1d', '5m'], '5D': ['5d', '15m'], '1M': ['1mo', '1d'], '3M': ['3mo', '1d'], '6M': ['6mo', '1d'],
  YTD: ['ytd', '1d'], '1Y': ['1y', '1d'], '5Y': ['5y', '1wk'], ALL: ['max', '1mo'] };
/* One listing's candles for a timeframe, or null when the feed has none. */
async function marketCandles(symbol, range) {
  const rg = MARKET_RANGES[range];
  if (!MARKET_SYMBOL_RE.test(symbol) || !rg) return null;
  const json = await marketGet('/v8/finance/chart/' + encodeURIComponent(symbol) + '?range=' + rg[0] + '&interval=' + rg[1],
    marketTtl(rg[1].endsWith('m') && rg[1] !== '1mo' ? 20 * 1000 : 45 * 1000));
  const r = json && json.chart && json.chart.result && json.chart.result[0];
  if (!r || !r.meta) return null;
  const m = r.meta, q = ((r.indicators || {}).quote || [])[0] || {};
  const candles = (r.timestamp || []).map((t, i) => [t * 1000, (q.open || [])[i], (q.high || [])[i], (q.low || [])[i], (q.close || [])[i], (q.volume || [])[i] || 0])
    .filter((c) => [1, 2, 3, 4].every((k) => c[k] != null && isFinite(c[k])))
    .map((c) => [c[0], marketRound(c[1]), marketRound(c[2]), marketRound(c[3]), marketRound(c[4]), c[5]]);
  return { symbol: m.symbol || symbol, range, interval: rg[1], currency: m.currency || 'INR', price: marketRound(m.regularMarketPrice),
    time: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : '', prevClose: marketRound(m.chartPreviousClose != null ? m.chartPreviousClose : m.previousClose), candles };
}
// GET /api/market/candles?symbol=<the feed's symbol>&range=1D|5D|1M|3M|6M|YTD|1Y|5Y|ALL
app.get('/api/market/candles', checkApiKey, async (req, res) => {
  const symbol = String(req.query.symbol || '').trim(), range = String(req.query.range || '6M').toUpperCase(), rg = MARKET_RANGES[range];
  res.set('Cache-Control', 'no-store');
  if (!MARKET_SYMBOL_RE.test(symbol) || !rg) return res.json({ ok: false, message: 'Say which symbol and which range.' });
  try {
    const c = await marketCandles(symbol, range);
    if (!c) return res.json({ ok: false, notFound: true, symbol, message: 'No prices for "' + symbol + '".' });
    res.json(Object.assign({ ok: true, source: MARKET_SOURCE, fetchedAt: new Date().toISOString() }, c));
  } catch (e) {
    res.json({ ok: false, symbol, message: e && e.name === 'TimeoutError' ? 'the price feed did not answer in time' : 'candles could not be read: ' + (e && e.message || e) });
  }
});

/* =====================================================================
   MARKET SNAPSHOT (07-12-2026)

   Asked: at Punch In, and from a button left of Approvals, a market snapshot —
   the last traded price of Nifty, Sensex, Gold, Silver and Crude oil, each
   one's trend (Positive / Negative / Sideways), and the important economy
   events — read through the firm's own market data API.

   Where the numbers come from:
     - the firm's API, once Setup › Integrations › Market Data is filled in,
       enabled and the provider is not the built-in feed. The Quote endpoint
       is a URL with {{symbol}} in it; each instrument has its own symbol; the
       JSON paths say where the price, the previous close (or the change %)
       and the time are in the answer. The credential is held on the server
       (connections.json) and goes only to that API — never to a browser.
     - otherwise the built-in feed BOSS already uses for prices (Yahoo
       Finance: free, unofficial, may be delayed), always labelled as such.
       Gold, silver and crude are then the international futures, in USD.
   Trend: the day's change against a band (Setup, default ±0.25%): above it
   Positive, below it Negative, inside it Sideways.
   Economy events: what an admin lists on the snapshot itself (config
   marketEvents), plus the API's own events endpoint when one is set.
   Answers are kept for a minute; the page asks again on Refresh.
   ===================================================================== */
const MARKET_INSTRUMENTS = [
  { key: 'nifty', label: 'Nifty 50', cfg: 'symNifty', builtin: '^NSEI', builtinUnit: 'points' },
  { key: 'sensex', label: 'Sensex', cfg: 'symSensex', builtin: '^BSESN', builtinUnit: 'points' },
  { key: 'gold', label: 'Gold', cfg: 'symGold', builtin: 'GC=F', builtinUnit: 'USD / oz (COMEX futures)' },
  { key: 'silver', label: 'Silver', cfg: 'symSilver', builtin: 'SI=F', builtinUnit: 'USD / oz (COMEX futures)' },
  { key: 'crude', label: 'Crude Oil', cfg: 'symCrude', builtin: 'CL=F', builtinUnit: 'USD / barrel (NYMEX futures)' },
];
const MARKET_BUILTIN_SOURCE = 'Built-in feed (Yahoo Finance — free, may be delayed)';
let marketSnapCache = null;
/* "data.quotes.0.ltp", "data.quotes[0].ltp" — a dotted path into the API's answer. */
function marketJsonPath(obj, path) {
  if (!path) return undefined;
  return String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)
    .reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function marketNum(v) {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[,\s₹$%]/g, ''));
  return isFinite(n) ? n : null;
}
function marketTrendOf(pct, band) {
  if (pct == null || !isFinite(pct)) return null;
  return pct > band ? 'Positive' : pct < -band ? 'Negative' : 'Sideways';
}
function marketCustomOn(c) {
  const cfg = (c && c.config) || {};
  return !!(c && c.enabled && cfg.provider && !/built-in/i.test(cfg.provider) && cfg.testUrl);
}
/* One call to the firm's API, with its credential. Plain http only to this machine itself (a local relay). */
function marketApiGet(cfg, secrets, url) {
  return new Promise((resolve) => {
    const probe = buildHttpsProbe(Object.assign({}, cfg, { testUrl: url }), secrets || {});
    if (probe.error) return resolve({ ok: false, message: probe.error });
    let loop = false; try { loop = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(probe.url).hostname); } catch (e) {}
    httpsProbeJson(Object.assign({}, probe, { timeout: 10000, allowHttp: loop }), resolve);
  });
}
async function marketCustomItem(inst, cfg, secrets, band) {
  const sym = String(cfg[inst.cfg] || '').trim();
  const base = { key: inst.key, label: inst.label, symbol: sym, unit: cfg[inst.cfg + 'Unit'] || '' };
  if (!sym) return Object.assign(base, { error: 'No symbol is set for ' + inst.label + ' in Setup › Integrations & API › Connections › Market Data.' });
  const url = String(cfg.testUrl).replace(/\{\{symbol\}\}/g, encodeURIComponent(sym));
  const r = await marketApiGet(cfg, secrets, url);
  if (!r.ok || !r.json) return Object.assign(base, { error: r.ok ? 'The API did not answer with JSON.' : r.message });
  const price = marketNum(marketJsonPath(r.json, cfg.pricePath || 'price'));
  if (price == null) return Object.assign(base, { error: 'No price at "' + (cfg.pricePath || 'price') + '" in the API’s answer.' });
  const prev = marketNum(marketJsonPath(r.json, cfg.prevClosePath));
  let pct = marketNum(marketJsonPath(r.json, cfg.changePctPath));
  if (pct == null && prev) pct = (price / prev - 1) * 100;
  let change = marketNum(marketJsonPath(r.json, cfg.changePath));
  if (change == null && prev) change = price - prev;
  const t = marketJsonPath(r.json, cfg.timePath);
  return Object.assign(base, { price: marketRound(price), prevClose: marketRound(prev), change: marketRound(change), changePct: marketRound(pct),
    trend: marketTrendOf(pct, band), time: t ? (isFinite(Number(t)) ? new Date(Number(t) > 1e12 ? Number(t) : Number(t) * 1000).toISOString() : String(t)) : '' });
}
async function marketBuiltinItem(inst, band) {
  const base = { key: inst.key, label: inst.label, symbol: inst.builtin, unit: inst.builtinUnit };
  try {
    const q = await marketQuote(inst.builtin);
    if (!q) return Object.assign(base, { error: 'The built-in feed has no price for ' + inst.label + '.' });
    return Object.assign(base, { price: q.price, prevClose: q.prevClose, change: q.change, changePct: q.changePct, trend: marketTrendOf(q.changePct, band), time: q.time });
  } catch (e) {
    return Object.assign(base, { error: 'The built-in feed could not be read: ' + (e && e.message || e) });
  }
}
async function marketSnapshot(force) {
  const ttl = marketTtl(60 * 1000);
  if (!force && marketSnapCache && Date.now() - marketSnapCache.at < ttl) return marketSnapCache.value;
  const c = connections.marketdata || {};
  const cfg = c.config || {}, secrets = c.secrets || {};
  const custom = marketCustomOn(c);
  const band = Math.max(0, Number(cfg.trendBand) || 0.25);
  const items = await Promise.all(MARKET_INSTRUMENTS.map(async (i) => {
    /* Nifty 50 from NSE itself when the NSE Market Data (MCP) connector is on; anything it cannot give, as before */
    if (i.key === 'nifty' && nseMcp && nseMcp.on()) {
      try {
        const q = await nseMcp.indexQuote('NIFTY 50');
        if (q && q.price != null) return { key: i.key, label: i.label, symbol: 'NIFTY 50', unit: 'points', price: marketRound(q.price), prevClose: marketRound(q.prevClose),
          change: marketRound(q.change), changePct: marketRound(q.changePct), trend: marketTrendOf(q.changePct, band), time: q.time, source: q.source };
      } catch (e) { console.warn('[nse-mcp] snapshot: ' + ((e && e.message) || e)); }
    }
    return custom ? marketCustomItem(i, cfg, secrets, band) : marketBuiltinItem(i, band);
  }));
  const today = bizNow().date, until = new Date(Date.parse(today + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10);
  const events = ((storeValue('config', {}) || {}).marketEvents || []).filter((e) => e && e.title && e.date >= today && e.date <= until)
    .map((e) => ({ date: e.date, time: e.time || '', title: e.title, impact: e.impact || '', country: e.country || '', source: 'BOSS' }));
  let eventsError = '';
  if (custom && cfg.eventsUrl) {
    const r = await marketApiGet(cfg, secrets, String(cfg.eventsUrl));
    const list = r.ok && r.json ? marketJsonPath(r.json, cfg.eventsPath) : null;
    const arr = Array.isArray(list) ? list : (r.ok && Array.isArray(r.json) && !cfg.eventsPath ? r.json : null);
    if (!arr) eventsError = r.ok ? 'No list of events at "' + (cfg.eventsPath || '(the whole answer)') + '".' : r.message;
    else arr.slice(0, 40).forEach((x) => {
      const title = marketJsonPath(x, cfg.eventTitlePath || 'title');
      if (!title) return;
      const when = String(marketJsonPath(x, cfg.eventDatePath || 'date') || '');
      events.push({ date: when.slice(0, 10), time: when.length > 10 ? when.slice(11, 16) : '', title: String(title).slice(0, 200),
        impact: String(marketJsonPath(x, cfg.eventImpactPath || 'impact') || ''), country: String(marketJsonPath(x, cfg.eventCountryPath || 'country') || ''), source: 'API' });
    });
  }
  events.sort((a, b) => String(a.date + a.time).localeCompare(String(b.date + b.time)));
  const fromNse = items.some((x) => x && x.source && /NSE/.test(x.source));
  const value = { ok: true, custom, source: (fromNse ? 'Nifty 50: NSE (live, via NSE MCP) · others: ' : '') + (custom ? (cfg.provider || 'Your market data API') : MARKET_BUILTIN_SOURCE),
    fetchedAt: new Date().toISOString(), trendBand: band, items, events, eventsError };
  marketSnapCache = { at: Date.now(), value };
  return value;
}
/* =====================================================================
   MARKET DATA BOARD (08-12-2026)

   Asked: market data like the Market Intelligence page in the screenshot —
   Indian indices, global markets, gold and commodities, currency and yields —
   "the difference is that commodities and currency is separated". So the
   board has five sections: Indian Indices, Global Markets, Commodities,
   Currency, Bond Yields. Each card: last price, the day's change, a line of
   the latest session, and how fresh the price is — "live" (under 2 minutes
   old), "delayed N min" (under 30), otherwise "last price · <when>" (the
   market is shut). Read from the built-in feed (Yahoo Finance, free,
   unofficial, may be delayed), named on the page; one minute's cache.
   ===================================================================== */
const MARKET_BOARD = [
  { id: 'indian', title: 'Indian Indices', items: [
    ['^NSEI', 'NIFTY 50'], ['^BSESN', 'SENSEX'], ['^NSEBANK', 'NIFTY Bank'], ['^CNXIT', 'NIFTY IT'], ['^INDIAVIX', 'India VIX']] },
  { id: 'global', title: 'Global Markets', items: [
    ['^GSPC', 'S&P 500'], ['^IXIC', 'Nasdaq'], ['^DJI', 'Dow Jones'], ['^FTSE', 'FTSE 100'], ['^N225', 'Nikkei 225'], ['^HSI', 'Hang Seng']] },
  { id: 'commodities', title: 'Commodities', items: [
    ['GOLDBEES.NS', 'Gold (Nippon Gold ETF, ₹)'], ['GC=F', 'Gold (USD/oz)'], ['SI=F', 'Silver (USD/oz)'], ['CL=F', 'Crude oil (USD/bbl)'], ['NG=F', 'Natural gas (USD/MMBtu)'], ['HG=F', 'Copper (USD/lb)']] },
  { id: 'currency', title: 'Currency', items: [
    ['INR=X', 'USD / INR'], ['EURINR=X', 'EUR / INR'], ['GBPINR=X', 'GBP / INR'], ['JPYINR=X', 'JPY / INR'], ['DX-Y.NYB', 'US Dollar Index']] },
  { id: 'yields', title: 'Bond Yields', items: [['^TNX', 'US 10-year yield'], ['^FVX', 'US 5-year yield']] },
];
async function marketBoardItem(symbol, label) {
  const base = { symbol, label };
  try {
    let json = await marketGet('/v8/finance/chart/' + encodeURIComponent(symbol) + '?range=1d&interval=5m', marketTtl(60 * 1000));
    let r = json && json.chart && json.chart.result && json.chart.result[0];
    const pts = (x) => { const q = (((x || {}).indicators || {}).quote || [])[0] || {};
      return (x && x.timestamp || []).map((t, i) => [t * 1000, (q.close || [])[i]]).filter((p) => p[1] != null && isFinite(p[1])); };
    if (!r || pts(r).length < 2) {   // a quiet day: the last five days instead
      json = await marketGet('/v8/finance/chart/' + encodeURIComponent(symbol) + '?range=5d&interval=30m', marketTtl(60 * 1000));
      r = (json && json.chart && json.chart.result && json.chart.result[0]) || r;
    }
    if (!r || !r.meta) return Object.assign(base, { error: 'No price from the feed.' });
    const m = r.meta, p = pts(r);
    const price = m.regularMarketPrice != null ? m.regularMarketPrice : (p.length ? p[p.length - 1][1] : null);
    if (price == null) return Object.assign(base, { error: 'No price from the feed.' });
    const time = m.regularMarketTime ? m.regularMarketTime * 1000 : (p.length ? p[p.length - 1][0] : Date.now());
    let prev = m.previousClose != null ? m.previousClose : (m.chartPreviousClose != null ? m.chartPreviousClose : null);
    if (prev == null && p.length > 1) prev = p[p.length - 2][1];
    const step = Math.max(1, Math.ceil(p.length / 48));
    const spark = p.filter((x, i) => i % step === 0 || i === p.length - 1).map((x) => marketRound(x[1]));
    const age = Math.max(0, Math.round((Date.now() - time) / 60000));
    return Object.assign(base, { price: marketRound(price), prevClose: marketRound(prev), change: prev ? marketRound(price - prev) : null,
      changePct: prev ? marketRound((price / prev - 1) * 100) : null, currency: m.currency || '', time: new Date(time).toISOString(),
      freshness: age < 2 ? 'live' : age < 30 ? 'delayed' : 'last', delayMin: age, spark });
  } catch (e) { return Object.assign(base, { error: 'The feed could not be read: ' + (e && e.message || e) }); }
}
/* GOLD, SILVER AND CRUDE IN RUPEES (09-12-2026, b2c_changes_09-12 §4). Asked for in ₹, from MCX. MCX prices
   come only through a licensed feed (a broker's API such as Kite / Upstox / Angel, or a data vendor); the
   built-in feed has none. So:
   - when the Market Data connector is set up (Setup › Integrations & API › Connections › Market Data) with
     symbols for Gold, Silver and Crude Oil, these three cards are that API's MCX prices, named as such;
   - until then they are the international futures converted at the day's USD/INR — gold per 10 g, silver
     per kg, crude per barrel — and every card says plainly that it is not the MCX price (MCX trades higher
     by the import duty and taxes). */
const TROY_OZ_G = 31.1034768;
const MARKET_INR = [
  { key: 'gold', cfg: 'symGold', label: 'Gold (₹ / 10 g)', from: 'GC=F', per: 10 / TROY_OZ_G, mcxUnit: '₹ / 10 g' },
  { key: 'silver', cfg: 'symSilver', label: 'Silver (₹ / kg)', from: 'SI=F', per: 1000 / TROY_OZ_G, mcxUnit: '₹ / kg' },
  { key: 'crude', cfg: 'symCrude', label: 'Crude oil (₹ / bbl)', from: 'CL=F', per: 1, mcxUnit: '₹ / bbl' },
];
async function marketInrItems(bySymbol) {
  const c = connections.marketdata || {};
  const cfg = c.config || {};
  if (marketCustomOn(c) && MARKET_INR.some((m) => String(cfg[m.cfg] || '').trim())) {
    const band = Math.max(0, Number(cfg.trendBand) || 0.25);
    return Promise.all(MARKET_INR.map(async (m) => {
      const inst = MARKET_INSTRUMENTS.find((i) => i.key === m.key);
      const r = await marketCustomItem(inst, cfg, c.secrets || {}, band);
      const unit = r.unit || m.mcxUnit;
      return Object.assign({}, r, { symbol: r.symbol || m.key, label: m.label.replace(/\(.*\)/, '(MCX' + (unit ? ', ' + unit : '') + ')'),
        note: 'MCX · ' + (cfg.provider || 'your market data API'), freshness: r.time ? undefined : 'last' });
    }));
  }
  const fx = bySymbol['INR=X'];
  return MARKET_INR.map((m) => {
    const q = bySymbol[m.from];
    const base = { symbol: m.from + '×INR', label: m.label };
    if (!fx || fx.price == null) return Object.assign(base, { error: 'No USD/INR rate to convert with.' });
    if (!q || q.price == null) return Object.assign(base, { error: (q && q.error) || 'No international price to convert.' });
    const k = fx.price * m.per, conv = (v) => (v == null ? null : marketRound(v * k));
    return Object.assign(base, { price: conv(q.price), prevClose: conv(q.prevClose), change: conv(q.change), changePct: q.changePct,
      currency: 'INR', time: q.time, freshness: q.freshness, delayMin: q.delayMin, spark: (q.spark || []).map(conv),
      note: '≈ international price × USD/INR — not the MCX price', approx: true });
  });
}
let marketBoardCache = null;
async function marketBoard(force) {
  if (!force && marketBoardCache && Date.now() - marketBoardCache.at < marketTtl(60 * 1000)) return marketBoardCache.value;
  const sections = await Promise.all(MARKET_BOARD.map(async (sec) => ({ id: sec.id, title: sec.title,
    items: await Promise.all(sec.items.map(([sym, label]) => marketBoardItem(sym, label))) })));
  try {
    const bySymbol = {};
    sections.forEach((sec) => sec.items.forEach((i) => { bySymbol[i.symbol] = i; }));
    const com = sections.find((sec) => sec.id === 'commodities');
    if (com) com.items = (await marketInrItems(bySymbol)).concat(com.items);
  } catch (e) { console.error('market INR commodities', e && e.message); }
  /* The NSE indices from NSE itself when the NSE Market Data (MCP) connector is on: the price and the day's change;
     the line of the session stays the built-in feed's. */
  let nseNote = '';
  if (nseMcp && nseMcp.on()) {
    const NSE_NAMES = { '^NSEI': 'NIFTY 50', '^NSEBANK': 'NIFTY BANK', '^CNXIT': 'NIFTY IT', '^INDIAVIX': 'INDIA VIX' };
    const ind = sections.find((sec) => sec.id === 'indian');
    for (const it of (ind ? ind.items : [])) {
      if (!NSE_NAMES[it.symbol]) continue;
      try {
        const q = await nseMcp.indexQuote(NSE_NAMES[it.symbol]);
        if (!q || q.price == null) continue;
        const age = q.time ? Math.max(0, Math.round((Date.now() - Date.parse(q.time)) / 60000)) : null;
        Object.assign(it, { price: marketRound(q.price), prevClose: marketRound(q.prevClose), change: marketRound(q.change), changePct: marketRound(q.changePct),
          time: q.time || it.time, freshness: age == null ? 'last' : age < 2 ? 'live' : age < 30 ? 'delayed' : 'last', delayMin: age, note: 'NSE (live)', error: undefined });
        nseNote = 'NSE indices: NSE (live, via NSE MCP) · others: ';
      } catch (e) { console.warn('[nse-mcp] board: ' + ((e && e.message) || e)); break; }
    }
  }
  const value = { ok: true, source: nseNote + MARKET_BUILTIN_SOURCE, fetchedAt: new Date().toISOString(), sections };
  marketBoardCache = { at: Date.now(), value };
  return value;
}
// GET /api/market/board[?refresh=1] — anybody signed in.
app.get('/api/market/board', checkApiKey, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await marketBoard(req.query.refresh === '1')); }
  catch (e) { res.json({ ok: false, message: 'The market data could not be read: ' + (e && e.message || e) }); }
});
// GET /api/market/snapshot[?refresh=1] — anybody signed in.
app.get('/api/market/snapshot', checkApiKey, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await marketSnapshot(req.query.refresh === '1')); }
  catch (e) { res.json({ ok: false, message: 'The market snapshot could not be read: ' + (e && e.message || e) }); }
});

// One send, whether it came from the CRM or from a client's own page. `allowed`
// is null for a signed-in sender and a list of addresses for a public one, so a
// form link can write to the people it concerns and to nobody else.
function sendMailRequest(body, res, allowed) {
  sendMail(body, allowed, (status, json) => res.status(status).json(json));
}
// The same send for the server's own letters (a sign-in code), which have
// no request to answer: done(status, { ok, message }).
/* TWO CHANNELS: INTERNAL AND EXTERNAL (07-12-2026, Changes_B2C_07-12 §4).

   Every mail BOSS sends — from a page, a client's own link, a sign-in code, a reminder — comes through
   sendMail(), so the channel is chosen here and nowhere else:

   - INTERNAL (connector `emailInternal`, BOSS@finowise.in): every recipient is one of the firm's own
     people — a team member's address on file, or a sign-in account's.
   - EXTERNAL (connector `email`, noreply@finowise.in): anything with even one recipient outside the
     firm — a client, a lead, anybody else. A letter to a client copied to the RM is client-facing.

   A sender may name the channel (body.channel). Naming "internal" for a letter that reaches somebody
   outside is refused, so an internal message cannot leak out through the wrong door; naming "external"
   is always allowed. A channel that is set up but switched off, or failing its test, sends nothing and
   says so — never a quiet detour through the other one.

   Until the Internal channel is set up at all (no SMTP host saved on it), internal mail keeps going the
   way all mail went before, through the one connector the firm has, and is logged as such — so sign-in
   codes and password links keep arriving while the firm sets the second channel up. Every attempt, sent
   or not, is written to the delivery log (mail-log.json beside connections.json), channel by channel. */
const MAIL_LOG_FILE = process.env.CRM_MAIL_LOG_FILE || path.join(path.dirname(CONN_FILE), 'mail-log.json');
const MAIL_LOG_MAX = 4000;
let mailLog = (() => { try { const v = JSON.parse(fs.readFileSync(MAIL_LOG_FILE, 'utf8')); return Array.isArray(v) ? v : []; } catch (e) { return []; } })();
let mailLogTimer = null;
function mailLogAdd(row) {
  mailLog.push(Object.assign({ id: 'ML-' + crypto.randomBytes(5).toString('hex'), at: new Date().toISOString() }, row));
  if (mailLog.length > MAIL_LOG_MAX) mailLog = mailLog.slice(-MAIL_LOG_MAX);
  if (mailLogTimer) return;
  mailLogTimer = setTimeout(() => {
    mailLogTimer = null;
    try { fs.writeFileSync(MAIL_LOG_FILE, JSON.stringify(mailLog), { mode: 0o600 }); } catch (e) { console.error('mail log not written:', e.message); }
  }, 300);
}
/* Every address that is one of the firm's own people. */
function internalAddresses() {
  const set = new Set();
  const add = (a) => { if (a && ADDRESS_RE.test(String(a).trim())) set.add(String(a).trim().toLowerCase()); };
  storeRows('team').forEach((m) => { if (m && !m.deletedAt) ['email', 'officialEmail', 'personalEmail', 'workEmail'].forEach((k) => add(m[k])); });
  try { listUsers.all().forEach((u) => { if (u.active !== 0) add(u.email); }); } catch (e) { /* no accounts table */ }
  ['email', 'emailInternal'].forEach((id) => { const c = (connections[id] || {}).config || {}; add(c.fromEmail || c.username); });
  return set;
}
/* Every address on a client's or a lead's record. A letter to one of these is client-facing, even when the
   same address is also on a team member (somebody testing with their own address, an employee who is also a
   client): routed by the address alone it went by the Internal channel, and so reached the client while the
   External channel was switched off (fixed 09-12-2026). Only a letter the server itself names "internal" —
   a sign-in code, a password link, a notice to a team member — may go internally to such an address. */
function clientAddresses() {
  const set = new Set();
  const add = (a) => { if (a && ADDRESS_RE.test(String(a).trim())) set.add(String(a).trim().toLowerCase()); };
  ['clients', 'leads'].forEach((k) => storeList(k).forEach((r) => {
    if (r && !r.deletedAt) ['email', 'contactEmail', 'alternateEmail', 'secondaryEmail'].forEach((f) => add(r[f]));
  }));
  return set;
}
function mailChannelSetUp(id) { const c = connections[id]; return !!(c && c.config && c.config.host); }
/* Which channel a letter goes by, and which connector carries it. */
function mailRoute(to, cc, asked) {
  const mine = internalAddresses();
  const outside = to.concat(cc).filter((a) => !mine.has(a.toLowerCase()));
  const want = asked === 'internal' || asked === 'external' ? asked : '';
  if (want === 'internal' && outside.length)
    return { error: 'This is an internal message, and ' + outside[0] + ' is not one of the firm\'s people. Internal mail goes only to the firm\'s own addresses.' };
  const clients = want ? null : clientAddresses();
  const clientFacing = clients ? to.concat(cc).some((a) => clients.has(a.toLowerCase())) : false;
  const channel = want || (outside.length || clientFacing ? 'external' : 'internal');
  if (channel === 'internal' && !mailChannelSetUp('emailInternal'))
    return { channel, id: 'email', single: true };          // not set up yet: the one connector the firm has
  return { channel, id: channel === 'internal' ? 'emailInternal' : 'email', single: false };
}
const MAIL_CHANNEL_NAME = { internal: 'Internal', external: 'External' };
/* extra (server letters only, never from a request): { textAlt, inline } — see buildMessage. */
function sendMail(body, allowed, done, extra) {
  const to = cleanAddresses(body.to), cc = cleanAddresses(body.cc);
  if (!to.length) return done(400, { ok: false, message: 'No recipient.' });
  const bad = to.concat(cc).find(a => !ADDRESS_RE.test(a));
  if (bad) return done(400, { ok: false, message: '"' + bad + '" is not a usable email address.' });
  if (allowed) {
    const set = new Set(allowed.filter(Boolean).map((a) => String(a).toLowerCase()));
    const outside = to.concat(cc).find((a) => !set.has(a.toLowerCase()));
    if (outside) return done(403, { ok: false,
      message: 'This link may only write to the people it concerns, not to ' + outside + '.' });
  }
  const route = mailRoute(to, cc, String(body.channel || '').toLowerCase());
  const log = (ok, message, extra) => mailLogAdd(Object.assign({ channel: route.channel || 'internal', connector: route.id || '', single: !!route.single,
    to, cc, subject: String(body.subject || '(no subject)').slice(0, 300), ok: !!ok, status: ok ? 'Sent' : 'Failed', message: String(message || '').slice(0, 500),
    source: String(body.source || (allowed ? 'Client page' : 'BOSS')).slice(0, 80) }, extra || {}));
  const refuse = (status, json) => { log(false, json.message, { status: 'Not Sent' }); return done(status, Object.assign({ channel: route.channel ? MAIL_CHANNEL_NAME[route.channel] : '' }, json)); };
  if (route.error) return refuse(409, { ok: false, message: route.error });
  const c = connections[route.id];
  const config = (c && c.config) || {}, secrets = (c && c.secrets) || {};
  const label = route.id === 'emailInternal' ? 'The Internal email channel' : route.single ? 'The email connector' : 'The External email channel';
  const where = ' (Setup → Communication Management)';

  if (!c || !config.host) return refuse(409, { ok: false, notConfigured: true,
    message: route.single ? 'No email connector is set up yet. Add your SMTP details under Setup → Communication Management.' : label + ' is not set up yet' + where + '.' });
  if (!c.enabled) return refuse(409, { ok: false, notConfigured: true,
    message: label + ' is switched off. Tick "Enable this channel" on it and test the connection' + where + '.' });
  if (c.status !== 'Connected') return refuse(409, { ok: false, notConfigured: true,
    message: label + ' has not passed a connection test' + (c.lastTestMessage ? ' — ' + c.lastTestMessage : '') + '.' });

  const fromEmail = (config.fromEmail || config.username || '').trim();
  if (!ADDRESS_RE.test(fromEmail)) return refuse(409, { ok: false, notConfigured: true,
    message: label + ' has no usable From address. Set From Email on it.' });

  // Attachments are capped well under the JSON body limit, so a huge file is
  // refused with a sentence rather than by the request dying halfway.
  const attachments = Array.isArray(body.attachments) ? body.attachments.slice(0, 10) : [];
  let attachBytes = 0;
  for (const a of attachments) {
    if (!a || typeof a.content !== 'string') return done(400, { ok: false, message: 'An attachment had no content.' });
    if (!/^[A-Za-z0-9+/=\s]*$/.test(a.content)) return done(400, { ok: false, message: 'An attachment was not base64.' });
    attachBytes += Math.ceil(a.content.replace(/\s/g, '').length * 3 / 4);
  }
  if (attachBytes > 12 * 1024 * 1024) return refuse(413, { ok: false,
    message: 'The attachments come to ' + Math.round(attachBytes / (1024 * 1024)) + 'MB. Most mailboxes refuse anything over about 10MB — send a link instead.' });

  const msg = buildMessage({
    fromEmail, fromName: config.fromName, to, cc,
    replyTo: (body.replyTo || '').trim() || undefined,
    subject: body.subject || '(no subject)',
    body: body.body || '',
    html: !!body.html,
    attachments,
    textAlt: extra && extra.textAlt, inline: extra && extra.inline,
  });
  smtpSession({
    host: config.host,
    port: Number(config.port) || (config.secure ? 465 : 587),
    secure: !!config.secure,
    username: config.username || '',
    password: secrets.password || '',
    message: { from: fromEmail, to: to.concat(cc), body: msg.text },
  }, (result) => {
    log(result.ok, result.message, { from: fromEmail });
    done(200, { ok: !!result.ok, message: result.message, messageId: result.ok ? msg.messageId : undefined,
      from: fromEmail, to, cc, channel: MAIL_CHANNEL_NAME[route.channel], singleChannel: !!route.single });
  });
}
/* Who may read the delivery log and the channels' state: an Admin, or a member who manages module settings. */
function mailAdminOk(req) {
  const user = signedInUser(req);
  if (!user) return true;                                   // the API key alone (scripts, tests before sign-in)
  if (user.role === 'admin') return true;
  const m = memberOfUser(user);
  return !!(m && (m.role === 'Admin' || (m.adminFlags && m.adminFlags.manageModuleSettings)));
}
function mailChannelState(id) {
  const c = connections[id] || {}, cfg = c.config || {};
  return { setUp: !!cfg.host, enabled: !!c.enabled, connected: c.status === 'Connected', status: c.status || '',
    from: cfg.fromEmail || cfg.username || '', fromName: cfg.fromName || '', host: cfg.host || '', lastTestAt: c.lastTestAt || '', lastTestMessage: c.lastTestMessage || '' };
}
// GET /api/mail/channels — the two channels, and whether internal mail is still on the single connector.
app.get('/api/mail/channels', checkApiKey, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const since = Date.now() - 7 * 86400000;
  const recent = (ch) => { const l = mailLog.filter((r) => r.channel === ch && Date.parse(r.at) >= since);
    return { sent: l.filter((r) => r.ok).length, failed: l.filter((r) => !r.ok).length, last: (l[l.length - 1] || {}).at || '' }; };
  res.json({ ok: true, internal: Object.assign(mailChannelState('emailInternal'), { last7: recent('internal') }),
    external: Object.assign(mailChannelState('email'), { last7: recent('external') }), singleChannel: !mailChannelSetUp('emailInternal') });
});
// GET /api/mail/log?channel=internal|external&status=Sent|Failed|Not Sent&q=&limit= — newest first.
app.get('/api/mail/log', checkApiKey, (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!mailAdminOk(req)) return res.status(403).json({ ok: false, message: 'Only an Admin, or a member who manages module settings, can read the delivery log.' });
  const ch = String(req.query.channel || ''), st = String(req.query.status || ''), q = String(req.query.q || '').toLowerCase();
  const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 200));
  const rows = [];
  for (let i = mailLog.length - 1; i >= 0 && rows.length < limit; i--) {
    const r = mailLog[i];
    if (ch && r.channel !== ch) continue;
    if (st && r.status !== st) continue;
    if (q && ![r.subject, (r.to || []).join(' '), (r.cc || []).join(' '), r.message, r.source].join(' ').toLowerCase().includes(q)) continue;
    rows.push(r);
  }
  res.json({ ok: true, rows, total: mailLog.length });
});

/* ---------------------------------------------------------------------
   API CONNECTORS

   A connector is a piece of configuration the firm writes in Setup: an
   external system, a URL, an authentication method, a module and a
   field map. It lives in the CRM's own store like everything else the
   firm configures — except its credential, which lives here, beside the
   SMTP password, in connections.json outside the repository. The
   browser can set it and can say whether one is stored; it can never
   read one back.

   Three things have to happen on the server rather than in the page.

   1. THE CREDENTIAL. A key in the browser is a key in the DOM, in the
      backup file and in anybody's devtools. It is written once and
      never served.
   2. THE CALL. A page cannot call an arbitrary API anyway — the browser
      refuses it without CORS the other side has no reason to grant —
      and a call made here can have the credential attached without the
      page ever holding it.
   3. THE OTHER DIRECTION. An external system that wants BOSS data, or
      wants to push into BOSS, needs somewhere to knock. That is
      /api/share/:id, authorised by a token held here, which answers
      from this server's own copy of the store.

   The proxy is an admin tool that makes the server fetch a URL, so it
   is deliberately narrow: https only, no private or loopback address,
   one call per request, a size cap and a timeout.
   --------------------------------------------------------------------- */
const API_CONN_PREFIX = 'apiconn:';
function apiConnEntry(id) {
  return connections[API_CONN_PREFIX + id] || { secrets: {} };
}
/* An address this server must not be talked into fetching. The proxy is
   open to an administrator by design; it is not a way to reach whatever
   else happens to be listening on this machine or its network. */
function privateHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '[::1]') return true;
  if (/\.(internal|local|lan|home|intranet)$/.test(h)) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = +m[1], b = +m[2];
  if (a === 127 || a === 0 || a === 10) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}
function hostOf(url) {
  try { return new URL(String(url || '')).hostname.toLowerCase(); } catch (e) { return ''; }
}
/* Where a connector's stored credential may go: the hosts saved with it,
   or, for a credential saved before that, the base URL and token URL on the
   connector as configured. */
function apiConnHosts(id) {
  const entry = apiConnEntry(id);
  if (Array.isArray(entry.hosts) && entry.hosts.length) return entry.hosts;
  const c = shareConnector(id) || {};
  return [c.baseUrl, (c.auth || {}).tokenUrl].map(hostOf).filter(Boolean);
}
function credentialHostProblem(id, url) {
  const allowed = apiConnHosts(id);
  const h = hostOf(url);
  if (!h) return 'That is not a valid URL.';
  if (!allowed.includes(h))
    return 'The stored credential belongs to ' + (allowed.join(', ') || 'no saved address') + ', not ' + h + '. Save the connector with this address first.';
  return '';
}
/* privateHost looks at the name as written; a public name can still point
   at this machine or its network. The address the name resolves to is
   checked as the connection is made. */
const dns = require('dns');
function privateAddress(ip) {
  const a = String(ip || '').toLowerCase().replace(/^::ffff:/, '');
  if (a === '::1' || a === '::' || a.startsWith('fe80:') || a.startsWith('fc') || a.startsWith('fd')) return true;
  return privateHost(a);
}
function publicOnlyLookup(hostname, options, cb) {
  if (typeof options === 'function') { cb = options; options = {}; }
  dns.lookup(hostname, options, (err, address, family) => {
    if (err) return cb(err);
    const list = Array.isArray(address) ? address : [{ address, family }];
    if (list.some((x) => privateAddress(x.address)))
      return cb(Object.assign(new Error('that address is on this server\'s own network'), { code: 'EPRIVATE' }));
    cb(null, address, family);
  });
}
/* The one outbound call, with the stored credential put on it here. */
function apiConnFetch(opts, cb) {
  cb = callOnce(cb);
  let target;
  try { target = new URL(opts.url); } catch (e) { return cb({ ok: false, status: 0, message: 'That is not a valid URL.' }); }
  if (target.protocol !== 'https:')
    return cb({ ok: false, status: 0, message: 'Use an https:// endpoint — a credential must not travel over plain http.' });
  if (privateHost(target.hostname))
    return cb({ ok: false, status: 0, message: 'That address is on this server\'s own network, which a connector may not reach.' });
  const started = Date.now();
  const req = https.request({
    hostname: target.hostname, port: target.port || 443,
    path: target.pathname + target.search, method: opts.method || 'GET',
    headers: Object.assign({ 'User-Agent': 'BOSS-CRM/1.0', 'Accept': 'application/json' }, opts.headers || {}),
    timeout: Math.min(Math.max(Number(opts.timeout) || 20000, 1000), 60000),
    lookup: publicOnlyLookup,
  }, (res) => {
    let data = '', over = false;
    res.setEncoding('utf8');
    res.on('data', d => { if (data.length < 400000) data += d; else over = true; });
    res.on('end', () => {
      const ok = res.statusCode >= 200 && res.statusCode < 300;
      let json = null;
      try { json = JSON.parse(data); } catch (e) { /* not json, which is itself informative */ }
      cb({
        ok, status: res.statusCode, json,
        text: json ? null : data.slice(0, 4000),
        truncated: over, ms: Date.now() - started,
        message: ok ? ('HTTP ' + res.statusCode)
          : ('HTTP ' + res.statusCode + ' ' + (res.statusMessage || '')
             + (data ? ' — ' + data.trim().replace(/\s+/g, ' ').slice(0, 300) : '')),
      });
    });
  });
  req.on('timeout', () => { req.destroy(); cb({ ok: false, status: 0, message: 'The external system did not answer in time.' }); });
  req.on('error', e => cb({ ok: false, status: 0, message: 'Could not reach it — ' + e.message }));
  if (opts.body) req.write(typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body));
  req.end();
}
// GET /api/apiconnectors -> which connectors hold a credential, and nothing else
app.get('/api/apiconnectors', checkApiKey, (req, res) => {
  const out = {};
  Object.keys(connections).forEach(k => {
    if (k.indexOf(API_CONN_PREFIX) !== 0) return;
    const s = connections[k].secrets || {};
    out[k.slice(API_CONN_PREFIX.length)] = {
      hasSecret: !!(s.secret && String(s.secret).length),
      hasShareToken: !!(s.shareToken && String(s.shareToken).length),
      updatedAt: connections[k].updatedAt || null,
    };
  });
  res.json({ connectors: out });
});
/* PUT /api/apiconnectors/:id  { secret, shareToken }
   '' leaves what is stored alone; null clears it; anything else replaces
   it. Nothing here is ever read back out. */
app.put('/api/apiconnectors/:id', checkApiKey, requireApiAdmin, (req, res) => {
  const id = String(req.params.id || '').slice(0, 80);
  if (!/^[A-Za-z0-9_\-:.]+$/.test(id)) return res.status(400).json({ error: 'bad connector id' });
  const key = API_CONN_PREFIX + id;
  const entry = connections[key] || { secrets: {} };
  entry.secrets = entry.secrets || {};
  ['secret', 'shareToken'].forEach(k => {
    const v = (req.body || {})[k];
    if (v === null) { delete entry.secrets[k]; return; }
    if (typeof v === 'string' && v.length) entry.secrets[k] = v;
  });
  /* The hosts the credential is for, set by the admin who saved it. A call
     that carries the credential anywhere else is refused, so the proxy is
     not a way to post somebody's API key to a server of one's own. */
  const hosts = [(req.body || {}).baseUrl, (req.body || {}).tokenUrl].map(hostOf).filter(Boolean);
  if (hosts.length) entry.hosts = Array.from(new Set(hosts));
  entry.updatedAt = new Date().toISOString();
  connections[key] = entry;
  writeConnections();
  const s = entry.secrets;
  res.json({ id, hasSecret: !!s.secret, hasShareToken: !!s.shareToken });
});
app.delete('/api/apiconnectors/:id', checkApiKey, requireApiAdmin, (req, res) => {
  const key = API_CONN_PREFIX + req.params.id;
  if (!connections[key]) return res.status(404).json({ error: 'nothing stored for that connector' });
  delete connections[key];
  writeConnections();
  res.json({ id: req.params.id, deleted: true });
});
/* POST /api/apiconnectors/:id/call  { url, method, headers, body, auth }
   auth says where the stored credential goes; the credential itself is
   never in the request and never in the reply. */
app.post('/api/apiconnectors/:id/call', checkApiKey, (req, res) => {
  const id = String(req.params.id || '');
  const b = req.body || {};
  const secret = (apiConnEntry(id).secrets || {}).secret || '';
  const auth = b.auth || {};
  const headers = {};
  Object.keys(b.headers || {}).forEach(k => { headers[k] = String((b.headers || {})[k]); });
  let url = String(b.url || '');
  if (auth.kind && auth.kind !== 'none') {
    if (!secret) return res.json({ ok: false, status: 0,
      message: 'No credential is stored for this connector. Paste it in Setup and save, then try again.' });
    const wrongHost = credentialHostProblem(id, url);
    if (wrongHost) return res.json({ ok: false, status: 0, message: wrongHost });
    if (auth.kind === 'bearer') headers['Authorization'] = 'Bearer ' + secret;
    else if (auth.kind === 'basic') headers['Authorization'] = 'Basic ' + Buffer.from(String(auth.username || '') + ':' + secret).toString('base64');
    else if (auth.kind === 'header') headers[String(auth.headerName || 'X-API-Key')] = String(auth.prefix || '') + secret;
    else if (auth.kind === 'query') {
      const sep = url.indexOf('?') >= 0 ? '&' : '?';
      url += sep + encodeURIComponent(String(auth.paramName || 'api_key')) + '=' + encodeURIComponent(secret);
    }
  }
  apiConnFetch({ url, method: b.method || 'GET', headers, body: b.body, timeout: b.timeout }, (r) => res.json(r));
});
/* POST /api/apiconnectors/:id/token  { url, clientId, scope }
   OAuth 2.0 client credentials: the one grant a server can complete on
   its own. The client secret is the stored credential, so it never
   leaves this process; what comes back is handed to the caller as a
   bearer token to use for the next call and nothing is kept. */
app.post('/api/apiconnectors/:id/token', checkApiKey, (req, res) => {
  const b = req.body || {};
  const secret = (apiConnEntry(String(req.params.id || '')).secrets || {}).secret || '';
  if (!secret) return res.json({ ok: false, message: 'No client secret is stored for this connector.' });
  const wrongHost = credentialHostProblem(String(req.params.id || ''), b.url);
  if (wrongHost) return res.json({ ok: false, message: wrongHost });
  const form = 'grant_type=client_credentials'
    + '&client_id=' + encodeURIComponent(String(b.clientId || ''))
    + '&client_secret=' + encodeURIComponent(secret)
    + (b.scope ? '&scope=' + encodeURIComponent(String(b.scope)) : '');
  apiConnFetch({
    url: String(b.url || ''), method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(form) },
    body: form,
  }, (r) => {
    const tok = r.json && (r.json.access_token || r.json.accessToken);
    if (!r.ok || !tok) return res.json({ ok: false, message: r.message || 'No access_token came back.' });
    res.json({ ok: true, token: tok, expiresIn: r.json.expires_in || null });
  });
});
/* ---- the other direction: a door the external system knocks on ----
   GET  /api/share/:id?token=…  hands over the rows that connector shares.
   POST /api/share/:id?token=…  takes rows it pushes, into a queue BOSS
   drains. Both are authorised by that connector's own share token, held
   in connections.json and compared here; neither uses the CRM's API key,
   so giving a partner a token does not give them the CRM. */
function shareConnector(id) {
  let list = [];
  try { list = JSON.parse(store['apiConnectors'] || '[]'); } catch (e) { list = []; }
  return (Array.isArray(list) ? list : []).find(c => c && c.id === id) || null;
}
function shareAuthorised(req, id) {
  const want = (apiConnEntry(id).secrets || {}).shareToken || '';
  const got = String(req.query.token || req.get('X-Share-Token') || '');
  if (!want) return 'No share token is set for this connector.';
  if (!sameSecret(got, want)) return 'That token is not the one for this connector.';
  return '';
}
app.get('/api/share/:id', (req, res) => {
  const id = String(req.params.id || '');
  const conn = shareConnector(id);
  if (!conn) return res.status(404).json({ error: 'unknown connector' });
  if (conn.active === false) return res.status(403).json({ error: 'that connector is switched off' });
  if (conn.direction === 'in') return res.status(403).json({ error: 'that connector only imports; it shares nothing' });
  const why = shareAuthorised(req, id);
  if (why) return res.status(401).json({ error: why });
  const cap = Number(conn.shareLimit) || 1000;
  const read = (key) => {
    let rows = [];
    try { rows = JSON.parse(store[key] || '[]'); } catch (e) { rows = []; }
    return Array.isArray(rows) ? rows.filter(r => r && !r.deletedAt) : [];
  };
  /* A whole-system connector answers in BOSS's own export shape — the
     same { modules: { … } } the Export screen writes — so a mirror or a
     second BOSS needs no field map and no translation. */
  if (conn.module === '*') {
    const want = Array.isArray(conn.stores) && conn.stores.length ? conn.stores : [];
    if (!want.length) return res.status(409).json({
      error: 'that connector carries no module — open it in Setup and choose what it should share' });
    const modules = {};
    let count = 0;
    want.forEach(k => { modules[k] = read(k).slice(0, cap); count += modules[k].length; });
    return res.json({ source: 'BOSS', connector: conn.name || id, exportedAt: new Date().toISOString(),
      count, modules });
  }
  /* The connector names the store its module lives in; the browser
     writes it when the connector is saved, so this process needs no
     second copy of that map to fall out of step with. */
  if (!conn.store) return res.status(409).json({
    error: 'that connector does not say which store it reads — open it in Setup and save it again' });
  const maps = (conn.map || []).filter(m => m && m.boss && m.ext);
  const out = read(conn.store).slice(0, cap)
    .map(r => {
      const o = {};
      maps.forEach(m => { o[m.ext] = r[m.boss] === undefined ? null : r[m.boss]; });
      return o;
    });
  res.json({ connector: conn.name || id, module: conn.module || '', count: out.length, records: out });
});
app.post('/api/share/:id', (req, res) => {
  const id = String(req.params.id || '');
  const conn = shareConnector(id);
  if (!conn) return res.status(404).json({ error: 'unknown connector' });
  if (conn.active === false) return res.status(403).json({ error: 'that connector is switched off' });
  if (conn.direction === 'out') return res.status(403).json({ error: 'that connector only shares; it imports nothing' });
  const why = shareAuthorised(req, id);
  if (why) return res.status(401).json({ error: why });
  const body = req.body || {};
  /* A whole-system push is one object carrying every module, and goes
     into the queue as one item; anything else is a list of records. */
  const whole = conn.module === '*';
  const rows = whole ? [body]
    : (Array.isArray(body) ? body : (Array.isArray(body.records) ? body.records : [body]));
  if (whole && !(body.modules && typeof body.modules === 'object'))
    return res.status(400).json({ error: 'a whole-system connector expects {"modules":{"leads":[…]}} — the shape the Export screen writes' });
  if (!rows.length) return res.status(400).json({ error: 'no records in that body' });
  if (!whole && rows.length > 500) return res.status(413).json({ error: 'send at most 500 records at a time' });
  let inbox = [];
  try { inbox = JSON.parse(store['apiInbox'] || '[]'); } catch (e) { inbox = []; }
  if (!Array.isArray(inbox)) inbox = [];
  inbox.push({ id: 'IN-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    connectorId: id, at: new Date().toISOString(), rows, from: req.ip || '' });
  while (inbox.length > 200) inbox.shift();          // a queue, not an archive
  store['apiInbox'] = JSON.stringify(inbox);
  writeToDisk();
  publishChange(['apiInbox'], '');
  res.json({ ok: true, queued: whole
      ? Object.values(body.modules).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0)
      : rows.length,
    note: 'Queued. BOSS maps and applies these the moment a session picks the change up.' });
});

// DELETE /api/connections/:id — forgets the stored credential entirely, for
// when a connector is being retired or a key has to be revoked.
app.delete('/api/connections/:id', checkApiKey, requireApiAdmin, (req, res) => {
  const id = req.params.id;
  if (!connections[id]) return res.status(404).json({ error: 'nothing stored for ' + id });
  delete connections[id];
  writeConnections();
  if (AI_CONNECTORS.indexOf(id) >= 0 || /^aim-/.test(id)) aiAudit(req, 'connector.removed', { connector: id });
  res.json({ id, deleted: true, connection: publicConnection(id) });
});

// POST /api/connections/:id/test -> runs a real check and records what happened
app.post('/api/connections/:id/test', checkApiKey, requireApiAdmin, (req, res) => {
  const id = req.params.id;
  const kind = connKind(id);
  if (!kind) return res.status(404).json({ error: 'unknown connector: ' + id });
  const c = connections[id] || { config: {}, secrets: {} };
  const config = c.config || {}, secrets = c.secrets || {};

  const finish = (result) => {
    c.status = result.ok ? 'Connected' : 'Not Connected';
    c.lastTestAt = new Date().toISOString();
    c.lastTestOk = !!result.ok;
    c.lastTestMessage = result.message;
    connections[id] = c;
    writeConnections();
    if (isAiModel(id)) aiAudit(req, 'connector.test', { connector: id, ok: !!result.ok, message: String(result.message || '').slice(0, 300) });
    res.json({ ok: !!result.ok, message: result.message, connection: publicConnection(id) });
  };

  /* NSE's MCP servers: a session with each, and the tools each serves. */
  if (kind === 'mcp') {
    return nseMcp.test().then(finish, (e) => finish({ ok: false, message: (e && e.message) || String(e) }));
  }
  // Microsoft Graph speaks OAuth rather than a bearer token you can paste, so
  // the test is the token exchange itself: if the tenant, the application and
  // the secret line up, a token comes back and the mailbox is reachable.
  if (kind === 'graph') {
    if (!config.tenantId || !config.clientId) return finish({ ok: false,
      message: 'Microsoft 365 needs a Directory (tenant) ID and an Application (client) ID. Both are on the app registration in Entra ID.' });
    if (!secrets.clientSecret) return finish({ ok: false,
      message: 'No client secret is stored. Paste the secret VALUE (not its ID) from Certificates & secrets, then save.' });
    return graphToken(config, secrets, (err, token) => {
      if (err) return finish({ ok: false, message: err });
      /* The course-video folder too, when one is set (Skill Development videos kept in OneDrive): the test
         answers for the whole connection. */
      const odUser = String(config.oneDriveUser || config.userId || '').trim(), odFolder = String(config.oneDriveFolder || '').trim().replace(/^\/+|\/+$/g, '');
      const checkOneDrive = (msg) => {
        if (!config.oneDriveUser && !config.oneDriveFolder) return finish({ ok: true, message: msg });
        if (!odUser) return finish({ ok: false, message: msg + ' For course videos, say whose OneDrive holds them.' });
        const graphBase = String(process.env.CRM_MS_GRAPH_URL || 'https://graph.microsoft.com/v1.0').replace(/\/+$/, '');
        httpsProbe({
          url: graphBase + '/users/' + encodeURIComponent(odUser) + '/drive/' + (odFolder ? 'root:/' + odFolder.split('/').map(encodeURIComponent).join('/') + ':' : 'root'),
          headers: { Authorization: 'Bearer ' + token },
        }, (r) => finish(r.ok
          ? { ok: true, message: msg + ' Course videos: the OneDrive of ' + odUser + (odFolder ? ' and its folder “' + odFolder + '”' : '') + ' can be read.' }
          : { ok: false, message: msg + ' But the course-video ' + (odFolder ? 'folder “' + odFolder + '” in the OneDrive of ' : 'OneDrive of ') + odUser + ' could not be read — '
              + (/generalException|mysite|ResourceNotFound/i.test(String(r.message)) ? 'this user has no OneDrive yet: it needs a Microsoft 365 licence that includes OneDrive and must have opened OneDrive once.'
                : /40[13]/.test(String(r.message)) ? 'the app registration needs the Files.Read.All application permission, with admin consent.'
                : /404/.test(String(r.message)) ? 'check that this user has OneDrive and that the folder exists.' : r.message) }));
      };
      if (!config.userId) return checkOneDrive('Microsoft 365 issued a token, so the tenant, application and secret are right. Add the mailbox (a user principal name, like you@firm.com) to create meeting links.');
      httpsProbe({
        url: 'https://graph.microsoft.com/v1.0/users/' + encodeURIComponent(config.userId),
        headers: { Authorization: 'Bearer ' + token },
      }, (r) => r.ok
        ? checkOneDrive('Connected. Microsoft 365 issued a token and the mailbox ' + config.userId + ' was found.')
        : finish({ ok: false, message: 'A token was issued, but the mailbox could not be read — ' + r.message }));
    });
  }

  /* Market Data: the test is a real snapshot through the saved settings — each instrument's price, or why not. */
  if (id === 'marketdata') {
    if (!config.provider || /built-in/i.test(config.provider))
      return marketSnapshot(true).then((v) => finish({ ok: v.items.some((i) => i.price != null),
        message: 'Using the built-in feed (no key needed): ' + v.items.map((i) => i.label + ' ' + (i.price != null ? i.price : '— ' + i.error)).join(' · ') }));
    if (!config.testUrl) return finish({ ok: false, message: 'No Quote endpoint is set. Paste your API’s quote URL with {{symbol}} where the symbol goes, and save.' });
    const was = c.enabled; c.enabled = true; connections[id] = c;
    return marketSnapshot(true).then((v) => {
      c.enabled = was; marketSnapCache = null;
      const got = v.items.filter((i) => i.price != null);
      finish({ ok: got.length === v.items.length,
        message: (got.length === v.items.length ? 'Connected. ' : got.length ? 'Partly working. ' : 'Not working. ')
          + v.items.map((i) => i.label + ': ' + (i.price != null ? i.price + (i.changePct != null ? ' (' + (i.changePct > 0 ? '+' : '') + i.changePct + '%, ' + i.trend + ')' : '') : i.error)).join(' · ')
          + (config.eventsUrl ? ' · Events: ' + (v.eventsError || v.events.filter((e) => e.source === 'API').length + ' read') : '')
          + (got.length === v.items.length && !was ? ' — tick "Enable this channel" and save to use it.' : '') });
    }).catch((e) => { c.enabled = was; finish({ ok: false, message: 'The test failed: ' + (e && e.message || e) }); });
  }

  if (kind === 'smtp') {
    if (!config.host) return finish({ ok: false, message: 'No SMTP host is set. Fill the form in and save first.' });
    if (config.username && !secrets.password) return finish({ ok: false, message: 'A username is set but no password is stored. Enter the password and save first.' });
    return smtpTest({
      host: config.host,
      port: Number(config.port) || (config.secure ? 465 : 587),
      secure: !!config.secure,
      username: config.username || '',
      password: secrets.password || '',
    }, finish);
  }

  /* The firm's own model. The honest test is to ask it what it serves: a
     model list that answers proves the endpoint is up, reachable from this
     server, and speaking the protocol the assistant will use. */
  if (kind === 'openaicompat') {
    const base = String(config.baseUrl || '').replace(/\/+$/, '');
    const bad = openaiCompatProblem(base);
    if (bad) return finish({ ok: false, message: bad });
    if (!secrets.apiKey) return finish({ ok: false, message: 'No API key is stored yet. Enter the key the provider issued and save first.' });
    return httpProbeJsonAny({ url: base + '/models', headers: { Authorization: 'Bearer ' + secrets.apiKey } }, (r) => {
      if (!r.ok) return finish({ ok: false, message: r.message });
      const list = ((r.json && r.json.data) || []).map(m => m && m.id).filter(Boolean);
      if (config.model && list.length && list.indexOf(config.model) === -1)
        return finish({ ok: false, message: 'The provider answered, but your key cannot see \u201c' + config.model + '\u201d. It can see: ' + list.slice(0, 8).join(', ') + '.' });
      return finish({ ok: true, message: 'Connected. The provider accepted the key' + (list.length ? ' and lists ' + list.length + ' model(s)' : '') + '.' });
    });
  }

  if (kind === 'selfhosted') {
    const base = String(config.baseUrl || '').replace(/\/+$/, '');
    if (!base) return finish({ ok: false, message: 'No endpoint is set. Put your model server\u2019s base URL here \u2014 the one ending /v1 on most of them.' });
    const headers = {};
    if (secrets.apiKey) headers.Authorization = 'Bearer ' + secrets.apiKey;
    return httpProbeJsonAny({ url: base + '/models', headers }, (r) => {
      if (!r.ok) return finish({ ok: false, message: r.message });
      const list = ((r.json && r.json.data) || []).map(m => m && m.id).filter(Boolean);
      if (config.model && list.length && list.indexOf(config.model) === -1)
        return finish({ ok: false, message: 'The server answered, but it does not serve \u201c' + config.model
          + '\u201d. It serves: ' + list.slice(0, 8).join(', ') + '.' });
      return finish({ ok: true, message: 'Connected. Your own model server answered'
        + (list.length ? ' and serves ' + list.length + ' model(s)' : '')
        + '. Nothing from BOSS leaves your infrastructure through this connector.' });
    });
  }

  if (kind === 'inbound') {
    if (!secrets.apiKey) return finish({ ok: false,
      message: 'No key has been issued yet. Save one here, then paste it — with this BOSS address — into the editor extension.' });
    if (!config.lastSeenAt) return finish({ ok: false,
      message: 'The key is stored, but no editor has called in with it yet. Until one does this stays Not Connected.' });
    return finish({ ok: true,
      message: 'Connected. The last call in was at ' + config.lastSeenAt + (config.lastSeenAgent ? ' from ' + config.lastSeenAgent : '') + '.' });
  }

  const probe = buildHttpsProbe(config, secrets);
  if (probe.error) return finish({ ok: false, message: probe.error });
  httpsProbe(probe, finish);
});


/* ---------------------------------------------------------------------
   THE AI SERVICE LAYER

   One endpoint, one place credentials live, one place the privacy rules
   are enforced. No module calls a provider itself and no key ever reaches
   a browser: the page sends what it wants said, the server decides whether
   it may be said at all and, if so, says it.

   What this will not do:
     - talk to a connector that is not enabled, not connected, or whose
       privacy terms nobody has verified;
     - write a prompt, a completion or anything out of a record to disk.
       The access log keeps who asked, through which connector, how long
       the exchange was and whether it worked. It does not keep what was
       in it, because an application log is the easiest place in a system
       for client data to end up by accident;
     - act on anything. It returns text. Every change to a BOSS record is
       made by BOSS, by a user who pressed something.
   --------------------------------------------------------------------- */
/* A request that times out is destroyed, and destroying it also raises
   'error' — so without this guard the caller's callback runs twice. The AI
   provider call answers once (brought in with RIA AI, 23-11-2026). */
const AI_MAX_CHARS = 120000;      // a request larger than this is a mistake, not a prompt
const AI_TIMEOUT_MS = 60000;
let aiCallSeq = 0;
/* Zero-retention / no-training controls, where the provider publishes one.
   Sent on every call so the posture does not depend on somebody having
   ticked a box in a console. */
function aiPrivacyHeaders(id) {
  if (aiFamily(id) === 'anthropic') return { 'anthropic-version': '2023-06-01' };
  return {};
}
/* Tests only: point the public providers at a local stand-in. Never set on a server. */
const AI_TEST_BASE = String(process.env.CRM_AI_PROVIDER_TEST_BASE || '').replace(/\/+$/, '');
/* Client PII never reaches an AI provider, whatever path built the prompt — the
   records sent with a question, the chat history (which holds answers such as the
   Personal & KYC profile card), a planner or report round. PAN and Aadhaar keep
   their last 4, an email its first letter and domain, a mobile number its last 4.
   Mobile and Aadhaar are masked only where a label says what they are, so an
   amount is never taken for a phone number. */
function aiScrubPii(text) {
  if (typeof text !== 'string' || !text) return text;
  return text
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, (m) => '******' + m.slice(-4))
    .replace(/\b([A-Za-z0-9])[A-Za-z0-9._%+-]*@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g, '$1***@$2')
    .replace(/((?:mobile|phone|whats\s?app|contact|cell|mob)[^:\n"]{0,24}(?:\\?")?\s*[:=]\s*(?:\*\*)?\s*(?:\\?")?\s*)(?:\+?91[\s-]?)?[6-9]\d{5}(\d{4})(?!\d)/gi, '$1******$2')
    .replace(/(aadha+r[^:\n"]{0,24}(?:\\?")?\s*[:=]\s*(?:\*\*)?\s*(?:\\?")?\s*)\d{4}[\s-]?\d{4}[\s-]?(\d{4})(?!\d)/gi, '$1********$2');
}
function aiProviderCall(params, cb) {
  const scrubbed = Object.assign({}, params, {
    system: aiScrubPii(params.system),
    messages: (params.messages || []).map((m) => (m && typeof m.content === 'string' ? Object.assign({}, m, { content: aiScrubPii(m.content) }) : m)),
  });
  return aiProviderCallRaw(scrubbed, cb);
}
function aiProviderCallRaw({ id, kind, config, secrets, system, messages, maxTokens, temperature, timeoutMs, model: modelOverride }, cb) {
  const cap = Math.min(Number(maxTokens) || 1500, 4000);
  const temp = temperature === undefined ? 0.2 : Math.max(0, Math.min(1, Number(temperature) || 0));
  const fam = aiFamily(id);
  if (fam === 'anthropic') {
    const model = modelOverride || config.model;
    if (!model) return cb({ ok: false, message: 'No model is set on the Claude connector. Put the model identifier from your account’s documentation in its Model field.' });
    return httpsProbeJson({
      timeout: timeoutMs, allowHttp: !!AI_TEST_BASE,
      url: (AI_TEST_BASE || 'https://api.anthropic.com') + '/v1/messages',
      method: 'POST',
      headers: Object.assign({ 'x-api-key': secrets.apiKey || '', 'Content-Type': 'application/json' }, aiPrivacyHeaders(id)),
      body: JSON.stringify({ model, max_tokens: cap, temperature: temp,
        system: system || undefined, messages }),
    }, (r) => {
      if (!r.ok) return cb({ ok: false, status: r.status, timeout: r.timeout, message: r.message });
      const parts = (r.json && r.json.content) || [];
      const text = parts.filter(p => p && p.type === 'text').map(p => p.text).join('').trim();
      cb(text ? { ok: true, text } : { ok: false, message: 'The provider answered, but with nothing in it.' });
    });
  }
  if (fam === 'gemini') {
    const model = modelOverride || config.model;
    if (!model) return cb({ ok: false, message: 'No model is set on the Gemini connector. Put the model identifier from Google’s documentation in its Model field.' });
    const contents = messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(m.content || '') }] }));
    return httpsProbeJson({
      timeout: timeoutMs, allowHttp: !!AI_TEST_BASE,
      url: (AI_TEST_BASE || 'https://generativelanguage.googleapis.com') + '/v1beta/models/' + encodeURIComponent(model)
         + ':generateContent?key=' + encodeURIComponent(secrets.apiKey || ''),
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ contents,
        generationConfig: { maxOutputTokens: cap, temperature: temp } },
        system ? { systemInstruction: { parts: [{ text: system }] } } : {})),
    }, (r) => {
      if (!r.ok) return cb({ ok: false, status: r.status, timeout: r.timeout, message: r.message });
      const cands = (r.json && r.json.candidates) || [];
      const text = ((cands[0] || {}).content || {}).parts
        ? cands[0].content.parts.map(p => p.text || '').join('').trim() : '';
      cb(text ? { ok: true, text } : { ok: false, message: 'The provider answered, but with nothing in it.' });
    });
  }
  // The firm's own model, behind an OpenAI-compatible endpoint. Ollama, vLLM,
  // LM Studio and every enterprise gateway worth the name speak this, so one
  // adapter covers them all and the firm is not locked to a vendor.
  if (kind === 'selfhosted' || kind === 'openaicompat') {
    const base = String(config.baseUrl || '').replace(/\/+$/, '');
    if (!base) return cb({ ok: false, message: 'No endpoint is set. Put your model server’s base URL in the connector.' });
    if (kind === 'openaicompat') { const bad = openaiCompatProblem(base); if (bad) return cb({ ok: false, message: bad }); }
    const model = config.model;
    if (!model) return cb({ ok: false, message: 'No model is set on the connector.' });
    const msgs = (system ? [{ role: 'system', content: system }] : []).concat(messages);
    const headers = { 'Content-Type': 'application/json' };
    if (secrets.apiKey) headers.Authorization = 'Bearer ' + secrets.apiKey;
    return httpProbeJsonAny({
      timeout: timeoutMs,
      url: base + '/chat/completions', method: 'POST', headers,
      body: JSON.stringify({ model, messages: msgs, max_tokens: cap, temperature: temp, stream: false }),
    }, (r) => {
      if (!r.ok) return cb({ ok: false, status: r.status, timeout: r.timeout, message: r.message });
      const ch = ((r.json && r.json.choices) || [])[0] || {};
      const text = String((ch.message && ch.message.content) || ch.text || '').trim();
      cb(text ? { ok: true, text } : { ok: false, message: 'The model answered, but with nothing in it.' });
    });
  }
  cb({ ok: false, message: 'That connector is not a model BOSS can talk to.' });
}
/* A model the firm runs is often on its own network over plain http, which is
   fine — the traffic never leaves their infrastructure — so this one allows
   it where the outward-facing probe does not. Everything else is identical. */
function httpProbeJsonAny(opts, cb) {
  cb = callOnce(cb);
  let target;
  try { target = new URL(opts.url); } catch (e) { return cb({ ok: false, message: 'That is not a valid URL.' }); }
  const lib = target.protocol === 'http:' ? http : https;
  if (target.protocol !== 'http:' && target.protocol !== 'https:')
    return cb({ ok: false, message: 'Use an http:// or https:// endpoint.' });
  const req = lib.request({
    hostname: target.hostname,
    port: target.port || (target.protocol === 'http:' ? 80 : 443),
    path: target.pathname + target.search,
    method: opts.method || 'GET',
    headers: Object.assign({ 'User-Agent': 'Finowise-BOSS/1.0', 'Accept': 'application/json' }, opts.headers || {}),
    timeout: Math.max(1000, Number(opts.timeout) || AI_TIMEOUT_MS),
  }, (res) => {
    let data = '';
    res.on('close', () => { if (!res.complete) cb({ ok: false, message: 'Could not reach the model server — the connection closed before the reply was complete.' }); });
    res.setEncoding('utf8');
    res.on('data', (d) => { if (data.length < 400000) data += d; });
    res.on('end', () => {
      let json = null;
      try { json = JSON.parse(data); } catch (e) { /* reported below */ }
      const ok = res.statusCode >= 200 && res.statusCode < 300;
      cb({ ok, json, status: res.statusCode, message: ok ? 'ok'
        : 'The model server answered ' + res.statusCode + ' ' + (res.statusMessage || '')
          + (data ? ' — ' + data.trim().replace(/\s+/g, ' ').slice(0, 220) : '') });
    });
  });
  req.on('timeout', () => { req.destroy(); cb({ ok: false, timeout: true, message: 'The model server did not answer in time.' }); });
  req.on('error', (e) => cb({ ok: false, message: 'Could not reach the model server — ' + e.message }));
  if (opts.body) req.write(opts.body);
  req.end();
}

/* =====================================================================
   RIA AI ALWAYS ANSWERS

   A provider that is overloaded (HTTP 503 "high demand"), rate-limited
   (429), failing (5xx), slow, or that answers with nothing used to reach
   the person as a red error after up to 15 seconds, and the assistant's
   record-planning step could hit that twice in one question. Now:

     - each call has a time budget for what it is: 6 seconds to decide
       which records to read or to write a report specification, 9 for an
       answer or a rewrite (CRM_AI_PLAN_BUDGET_MS, CRM_AI_ANSWER_BUDGET_MS);
     - Gemini answering 404/429/5xx or timing out on its model is tried
       down a chain of faster models while the budget has room
       (CRM_AI_GEMINI_FALLBACK_MODELS, default gemini-2.5-flash,
       gemini-2.0-flash, gemini-1.5-flash — the configured model is skipped);
     - "DWT dikhao" / "open DWT" — a request only to open a screen — is
       answered here at once with the OPEN line, with no provider call;
     - a question on the firm's advisory house view (bucket strategy, the
       Finowise Fund Basket, STP/SWP, rebalancing…) carries that view from
       ria-knowledge.js to the provider, and to the built-in answer;
     - whatever is left unanswered is answered here, by ria-builtin.js, from
       the SOPs and records the page sent with the question (and, for total
       AUM, the Dashboard's Live AUM figure for the person's own scope), and
       returned as an ordinary answer.
   ===================================================================== */
const RiaBuiltin = require('./ria-builtin');
const AI_PLAN_BUDGET_MS = Math.max(2000, Number(process.env.CRM_AI_PLAN_BUDGET_MS) || 6000);
const AI_ANSWER_BUDGET_MS = Math.max(3000, Number(process.env.CRM_AI_ANSWER_BUDGET_MS) || 9000);
const AI_GEMINI_CHAIN = String(process.env.CRM_AI_GEMINI_FALLBACK_MODELS || process.env.CRM_AI_GEMINI_FAST_MODEL || 'gemini-2.5-flash,gemini-2.0-flash,gemini-1.5-flash')
  .split(',').map(x => x.trim()).filter(x => /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(x));
const AI_RETRY_FLOOR_MS = 2500;
/* A model the provider does not have (404) is worth the next model too. */
const aiChainRetryable = (r) => RiaBuiltin.retryable(r) || Number(r && r.status) === 404;
function aiAnswerWithin(params, budgetMs, cb) {
  cb = callOnce(cb);   // a provider that answers after the budget was spent must not answer twice
  const t0 = Date.now();
  const first = String((params.config || {}).model || '');
  const chain = aiFamily(params.id) === 'gemini' ? AI_GEMINI_CHAIN.filter(m => m !== first) : [];
  let tries = 0, firstFail = null;
  const attempt = (model) => {
    const left = budgetMs - (Date.now() - t0);
    const more = chain.length > 0;
    /* Leave room for the next model when there is one. */
    const timeoutMs = more ? Math.max(AI_RETRY_FLOOR_MS, left - AI_RETRY_FLOOR_MS) : left;
    tries++;
    aiProviderCall(Object.assign({}, params, { timeoutMs }, model ? { model } : {}), callOnce((r) => {
      const now = budgetMs - (Date.now() - t0);
      if (!r.ok && firstFail === null) firstFail = r.status || (r.timeout ? 'timeout' : 'error');
      if (r.ok || !chain.length || !aiChainRetryable(r) || now < AI_RETRY_FLOOR_MS)
        return cb(Object.assign({ tries }, tries > 1 ? { first: firstFail } : {}, r, r.ok && model ? { model } : {}));
      attempt(chain.shift());
    }));
  };
  attempt('');
}
/* A total-AUM question that reaches the fallback is answered with the
   Dashboard's own figure for the person's scope, as GET /api/ai/aum does. */
function aiAumForFallback(req, question) {
  if (!/\baum\b|assets under management/i.test(String(question || ''))) return null;
  try {
    const user = signedInUser(req);
    if (!user) return null;
    const s = aumStores();
    const scope = aumScopeFor(user, s);
    if (scope.refuse) return { ok: false, message: scope.message };
    const mine = new Set(scope.clients.map(c => c.id));
    const input = { clients: scope.clients, holdings: s.holdings, sips: s.sips,
      txns: BookAum.eligibleTxns(s.transactions).filter(t => mine.has(t.clientId)) };
    const sum = BookAum.aumSummary(BookAum.bookRows(input), input);
    return { ok: true, total: sum.total, scope: { kind: scope.kind, label: scope.label },
      source: 'Dashboard Live AUM logic (platform reports first, otherwise completed BOSS transactions with redemptions deducted).' };
  } catch (e) { return null; }
}

/* =====================================================================
   RIA AI'S PYTHON ENGINE (28-11-2026)

   A separate Python service (ria_engine/, python3 -m ria_engine.server) on
   127.0.0.1:RIA_ENGINE_PORT does RIA AI's own analysis — a client's
   portfolio with Hold / Reduce / Switch / Review, model portfolios from the
   fund basket, rebalancing plans, the book report — and keeps its own SQLite
   database of what it built and said (ria-engine.sqlite beside data.json).

   The browser never talks to it. It asks /api/ria/engine/*, signed in; this
   server works out which clients that person may see (the same scope as the
   Dashboard's Live AUM: own / team / branch / firm), passes only those clients
   and their holdings, SIPs and transactions, and relays the answer. The
   engine never opens data.json. When the engine is not running (not
   installed yet, restarting), these routes say so with 503 and RIA AI keeps
   answering the way it always has.

   RIA_ENGINE_URL (default http://127.0.0.1:8765) and RIA_ENGINE_TOKEN (shared
   with the engine; put it in the server's env file, never in git).
   ===================================================================== */
const RIA_ENGINE_URL = process.env.RIA_ENGINE_URL || 'http://127.0.0.1:' + (process.env.RIA_ENGINE_PORT || 8765);
const RIA_ENGINE_TOKEN = process.env.RIA_ENGINE_TOKEN || '';
const RIA_ENGINE_DEFAULT_STORES = ['clients', 'platformHoldings', 'platformSips', 'transactions', 'schemes', 'amcs', 'config', 'clientGoals'];
let riaEngineStoreKeys = null;
function riaEngineCall(method, pathname, body, timeoutMs) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(pathname, RIA_ENGINE_URL); } catch (e) { return resolve({ status: 503, body: { error: 'engine address is not valid' } }); }
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method,
      headers: Object.assign({ 'X-Ria-Engine-Token': RIA_ENGINE_TOKEN }, data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}) }, (r) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => {
        let j = null;
        try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { j = { error: 'the engine answered with something that is not JSON' }; }
        resolve({ status: r.statusCode, body: j });
      });
    });
    req.setTimeout(timeoutMs || 60000, () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve({ status: 503, body: { error: 'RIA AI\'s Python engine is not running.' } }));
    if (data) req.write(data);
    req.end();
  });
}
async function riaEngineKeys() {
  if (riaEngineStoreKeys) return riaEngineStoreKeys;
  const h = await riaEngineCall('GET', '/health', null, 5000);
  if (h.status === 200 && h.body && Array.isArray(h.body.stores)) riaEngineStoreKeys = h.body.stores;
  return riaEngineStoreKeys || RIA_ENGINE_DEFAULT_STORES;
}
/* The person's clients (aumScopeFor; an account whose scope is the whole firm sees the whole firm here, as it does in the CRM). */
function riaEngineScope(user) {
  const s = aumStores();
  const sc = aumScopeFor(user, s);
  if (!sc.refuse) return sc;
  if (sc.refuse === 'firm_wide_admin_only') return { kind: 'firm', label: 'Firm-wide', clients: s.clients.filter(c => c && !c.deletedAt) };
  return sc;
}
/* Only what the person may see: their clients, and the rows of every other store that point at one of them. */
function riaEngineStores(keys, clients) {
  const ids = new Set(clients.map(c => c.id));
  const out = { clients };
  const clientOf = (r) => (r && (r.clientId || (r._c && r._c.clientId) || r.client_id)) || null;
  const want = keys.filter(k => k !== 'clients');
  const expand = [];
  /* a multi-asset upload keeps its scheme rows under assetRows.<upload id>; its rows name no client id (the engine
     matches them to a client by PAN, as the page does), so they go as they are and only the person's clients are read from them */
  if (want.includes('assetUploads') && !want.some(k => k.startsWith('assetRows'))) want.push('assetRows.*');
  want.forEach(k => { if (k.endsWith('*')) Object.keys(store).filter(x => x.startsWith(k.slice(0, -1))).forEach(x => expand.push(x)); else expand.push(k); });
  expand.forEach(k => {
    if (store[k] === undefined) return;
    let v; try { v = JSON.parse(store[k]); } catch (e) { return; }
    if (Array.isArray(v)) v = v.filter(r => { const c = clientOf(r); return !c || ids.has(c); });
    /* staff records: only who they are and their branch — never salary, ID or bank fields */
    if (k === 'team' && Array.isArray(v)) v = v.map(t => ({ id: t && t.id, name: t && (t.name || t.fullName || ''), branch: t && (t.branch || '') }));
    out[k] = v;
  });
  return out;
}
function riaEngineRoute(pathname, opts) {
  opts = opts || {};
  return async (req, res) => {
    const user = signedInUser(req);
    if (!user) return res.status(401).json({ error: 'not signed in' });
    const scope = riaEngineScope(user);
    if (scope.refuse) return res.status(403).json({ error: scope.message });
    const body = Object.assign({}, req.body || {}, { user: { id: user.id, name: user.name || '', email: user.email || '', role: user.role || '' }, scope: scope.label });
    delete body.stores;
    if (opts.needsData !== false) body.stores = riaEngineStores(await riaEngineKeys(), scope.clients);
    if (opts.clientIds) body.client_ids = scope.clients.map(c => c.id);
    const r = await riaEngineCall('POST', pathname, body, opts.timeout);
    res.set('Cache-Control', 'no-store').status(r.status).json(r.body);
  };
}
app.get('/api/ria/engine/health', checkApiKey, async (req, res) => {
  if (!signedInUser(req)) return res.status(401).json({ error: 'not signed in' });
  const r = await riaEngineCall('GET', '/health', null, 4000);
  /* not running is an answer, not an error: 200 {ok:false}, so a page that asks does not log a failure */
  if (r.status !== 200) return res.set('Cache-Control', 'no-store').json({ ok: false, error: (r.body && r.body.error) || 'engine not running' });
  res.set('Cache-Control', 'no-store').json({ ok: true, version: r.body.version, quartiles: r.body.quartiles, basket: r.body.basket });
});
app.post('/api/ria/engine/client/analyze', checkApiKey, riaEngineRoute('/client/analyze'));
app.post('/api/ria/engine/portfolio/build', checkApiKey, riaEngineRoute('/portfolio/build'));
app.post('/api/ria/engine/portfolio/rebalance', checkApiKey, riaEngineRoute('/portfolio/rebalance'));
app.post('/api/ria/engine/book/report', checkApiKey, riaEngineRoute('/book/report', { timeout: 120000 }));
/* a family's 14-section financial plan: the engine checks every client_id against the person's own clients (404 otherwise) */
app.post('/api/ria/engine/financial-plan', checkApiKey, riaEngineRoute('/financial-plan', { timeout: 120000 }));
/* RIA AI RESEARCH (01-12-2026): a stock deep-dive, a comparison, a screener — answered by the engine from the
   firm's Trendlyne export, the quartile sheet and live quotes. The engine says which quotes it needs; this server
   fetches them with the same quote code as /api/market/quote (Yahoo Finance, cached) and asks again. Only stock
   symbols and stock / fund names ever go to the feed — never a client's name, PAN, mobile, e-mail or account; a
   name that matches one of the person's clients is not searched. CRM records go only when a client is in focus. */
const RIA_RES_QUOTE_KEYS = ['symbol', 'name', 'exchange', 'price', 'time', 'prevClose', 'change', 'changePct', 'dayHigh', 'dayLow', 'high52', 'low52', 'fromHigh52Pct',
  'returnsPct', 'technical', 'rsi14', 'sma20', 'sma50', 'sma200', 'trend'];
/* Phase 2 / 3 feeds. mfapi.in: a fund's NAV history (by its AMFI code), kept 12 hours. NSE: the day's FII / DII cash
   flows, kept 3 hours (NSE publishes them once a day after the close). Each falls back to "not available" on its own;
   the engine keeps the last good answer and labels it. The URLs move for the tests (CRM_MFAPI_URL, CRM_NSE_FIIDII_URL). */
const MFAPI_URL = String(process.env.CRM_MFAPI_URL || 'https://api.mfapi.in').replace(/\/+$/, '');
const NSE_FIIDII_URL = process.env.CRM_NSE_FIIDII_URL || 'https://www.nseindia.com/api/fiidiiTradeReact';
const NSE_HOSTS = /^(www\.)?nseindia\.(com|in)$|^127\.0\.0\.1$|^localhost$/;
const mfHistCache = new Map();
let fiiDiiCache = null;
const mfDateMs = (d) => { const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(d || '')); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : NaN; };
/* the whole history (newest first, as mfapi.in gives it) and the scheme's meta; kept 12 hours */
async function mfHistoryFull(code) {
  const hit = mfHistCache.get(code);
  if (hit && Date.now() - hit.at < 12 * 3600 * 1000) return hit;
  const r = await fetch(MFAPI_URL + '/mf/' + encodeURIComponent(code), { headers: { 'User-Agent': 'Finowise-CRM/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('mfapi.in answered ' + r.status);
  const j = await r.json();
  const all = (Array.isArray(j && j.data) ? j.data : []).filter(x => x && isFinite(mfDateMs(x.date)) && isFinite(parseFloat(x.nav))).map(x => [x.date, x.nav]);
  if (!all.length) throw new Error('mfapi.in had no NAV history for scheme ' + code);
  const m = j && j.meta && typeof j.meta === 'object' ? j.meta : {};
  const v = { at: Date.now(), all, meta: { fundHouse: String(m.fund_house || '').slice(0, 120), type: String(m.scheme_type || '').slice(0, 80), category: String(m.scheme_category || '').slice(0, 120) } };
  mfHistCache.set(code, v);
  return v;
}
async function mfHistory(code) {
  const cut = Date.now() - 6 * 366 * 864e5;
  const v = (await mfHistoryFull(code)).all.filter(x => mfDateMs(x[0]) >= cut);
  if (!v.length) throw new Error('mfapi.in had no NAV history for scheme ' + code);
  return v;
}
/* VALUE MATRIX AUTO-FILL (04-12-2026). What BOSS can source itself for a scheme, so the monthly workbook need not
   carry it: the AMFI code, fund house and SEBI category (AMFI's NAV file), and trailing / calendar-year returns worked
   out from the NAV history (mfapi.in). Up to a year the return is absolute, beyond it a CAGR; a period the history does
   not reach is left out, never estimated. Benchmark, category average and rank are not in these feeds. Scheme names and
   ISINs only go out — nothing about a client. */
function vmSplitCat(c) {
  const m = /^\s*([A-Za-z ]+?)\s+Schemes?\s*-\s*(.+?)\s*$/i.exec(String(c || ''));
  if (!m) return { type: '', category: String(c || '').trim().slice(0, 80) };
  const type = m[1].trim().replace(/\b\w/g, (x) => x.toUpperCase());
  return { type: /^(Equity|Debt|Hybrid)$/i.test(type) ? type : type.replace(/ Oriented$/i, ''), category: m[2].replace(/\s+Fund$/i, '').trim().slice(0, 80) };
}
function vmReturns(all) {
  const D = 864e5, pts = all.map((x) => [mfDateMs(x[0]), parseFloat(x[1])]).filter((p) => isFinite(p[0]) && p[1] > 0).sort((a, b) => a[0] - b[0]);
  if (pts.length < 2) return null;
  const first = pts[0], last = pts[pts.length - 1];
  /* the last NAV on or before a day — only when the history reaches back to it (within 10 days) */
  const at = (ms) => {
    if (ms < first[0] - 10 * D) return null;
    let lo = 0, hi = pts.length - 1, k = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (pts[mid][0] <= ms) { k = mid; lo = mid + 1; } else hi = mid - 1; }
    return k < 0 ? (first[0] - ms <= 10 * D ? first : null) : (ms - pts[k][0] <= 10 * D ? pts[k] : null);
  };
  const r2 = (x) => Math.round(x * 100) / 100;
  const ago = (months) => { const d = new Date(last[0]); d.setUTCMonth(d.getUTCMonth() - months); return d.getTime(); };
  const out = {};
  [['1M', 1], ['3M', 3], ['6M', 6], ['1Y', 12], ['3Y', 36], ['5Y', 60], ['7Y', 84], ['10Y', 120], ['15Y', 180]].forEach(([k, mo]) => {
    const p = at(ago(mo)); if (!p) return;
    const ratio = last[1] / p[1];
    out[k] = r2(mo <= 12 ? (ratio - 1) * 100 : (Math.pow(ratio, 12 / mo) - 1) * 100);
  });
  const yrs = (last[0] - first[0]) / (365.25 * D);
  if (yrs > 0.05) out['Since Inception'] = r2(yrs >= 1 ? (Math.pow(last[1] / first[1], 1 / yrs) - 1) * 100 : (last[1] / first[1] - 1) * 100);
  const ly = new Date(last[0]).getUTCFullYear();
  const ye = (y) => at(Date.UTC(y, 11, 31));
  const p0 = ye(ly - 1); if (p0 && p0 !== last) out.CYTD = r2((last[1] / p0[1] - 1) * 100);
  for (let y = ly - 1; y >= ly - 10; y--) { const a = ye(y - 1), b = ye(y); if (a && b && b[0] > a[0]) out['CY' + y] = r2((b[1] / a[1] - 1) * 100); }
  return { v: out, asOf: new Date(last[0]).toISOString().slice(0, 10), from: new Date(first[0]).toISOString().slice(0, 10) };
}
app.post('/api/ria/value-matrix/auto', checkApiKey, async (req, res) => {
  if (!signedInUser(req)) return res.status(401).json({ error: 'not signed in' });
  const items = (Array.isArray((req.body || {}).items) ? req.body.items : []).slice(0, 60)
    .map((q) => ({ name: macroTxt(q && q.name, 140), isin: vmIsin(q && q.isin) })).filter((q) => q.name || q.isin);
  let list;
  try { list = await navList(); } catch (e) {
    return res.set('Cache-Control', 'no-store').json({ ok: false, message: e && e.name === 'TimeoutError' ? 'AMFI did not answer in time' : 'the AMFI NAV list could not be read' });
  }
  const results = await riaPool(items, 4, async (q) => {
    const hit = navMatch(list, q);
    if (!hit) return { name: q.name, isin: q.isin, missing: true };
    const o = Object.assign({ name: q.name, isin: q.isin, code: hit.code, scheme: hit.name, amc: hit.amc || '' }, vmSplitCat(hit.cat), { nav: hit.nav, navDate: hit.date });
    try {
      const h = await mfHistoryFull(hit.code);
      const r = vmReturns(h.all);
      if (r) { o.returns = r.v; o.asOf = r.asOf; o.historyFrom = r.from; }
      if (!o.amc && h.meta.fundHouse) o.amc = h.meta.fundHouse;
      if (!o.category && h.meta.category) Object.assign(o, vmSplitCat(h.meta.category));
    } catch (e) { o.returnsError = 'NAV history could not be read (' + String(e && e.message || 'mfapi.in').slice(0, 80) + ')'; }
    return o;
  });
  res.set('Cache-Control', 'no-store').json({ ok: true, source: 'AMFI NAVAll · mfapi.in', fetchedAt: list.fetchedAt, results });
});
/* VALUE MATRIX PEER QUARTILES (07-12-2026). A scheme's 1Y / 3Y / 5Y quartile within its SEBI category, worked out by
   BOSS where the firm's workbook does not give one: the peers are every scheme AMFI's NAV file lists under the same
   category heading, in the same plan (regular or direct) and the growth option; each one's trailing return comes from
   its NAV history (mfapi.in, the same point-to-point / CAGR as the report's returns); ranked best first, Q1 the top
   quarter … Q4 the bottom. A horizon with fewer than VM_Q_MIN peers that reach back that far is left out. Only each
   peer's three returns are kept (in memory and in vm-peer-returns.json beside the data, 24 hours), never the history.
   The first ask for a category reads its peers' histories; that is given VM_Q_BUDGET ms, and what is still being read
   is answered as pending and carries on in the background, so the next ask finds it. Scheme names / ISINs only come
   in — nothing about a client. */
const VM_Q_TTL = 24 * 3600 * 1000, VM_Q_MIN = 8, VM_Q_MAX_PEERS = 250;
const VM_Q_BUDGET = Number(process.env.CRM_VM_Q_BUDGET_MS || 25000);
const VM_Q_FILE = path.join(path.dirname(DB_FILE), 'vm-peer-returns.json');
const vmPeerRet = new Map(), vmPeerBusy = new Map();
try { const j = JSON.parse(fs.readFileSync(VM_Q_FILE, 'utf8')); Object.entries(j || {}).forEach(([k, v]) => { if (v && Date.now() - v.at < VM_Q_TTL) vmPeerRet.set(k, v); }); } catch (e) { /* none yet */ }
let vmPeerSaveT = null;
function vmPeerSave() {
  if (vmPeerSaveT) return;
  vmPeerSaveT = setTimeout(() => { vmPeerSaveT = null;
    const o = {}; vmPeerRet.forEach((v, k) => { if (Date.now() - v.at < VM_Q_TTL) o[k] = v; });
    fs.writeFile(VM_Q_FILE, JSON.stringify(o), () => {}); }, 2000);
  if (vmPeerSaveT.unref) vmPeerSaveT.unref();
}
function vmPeerReturns(code) {
  const hit = vmPeerRet.get(code);
  if (hit && Date.now() - hit.at < VM_Q_TTL) return Promise.resolve(hit);
  if (vmPeerBusy.has(code)) return vmPeerBusy.get(code);
  const p = (async () => {
    let v;
    try {
      const h = mfHistCache.get(code);
      let all = h && Date.now() - h.at < 12 * 3600 * 1000 ? h.all : null;
      if (!all) {
        const r = await fetch(MFAPI_URL + '/mf/' + encodeURIComponent(code), { headers: { 'User-Agent': 'Finowise-CRM/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error('mfapi.in answered ' + r.status);
        const j = await r.json();
        all = (Array.isArray(j && j.data) ? j.data : []).filter((x) => x && isFinite(mfDateMs(x.date)) && isFinite(parseFloat(x.nav))).map((x) => [x.date, x.nav]);
      }
      const rr = vmReturns(all || []);
      v = { at: Date.now(), r: rr ? { '1Y': rr.v['1Y'], '3Y': rr.v['3Y'], '5Y': rr.v['5Y'] } : {}, asOf: rr ? rr.asOf : null };
    } catch (e) {
      v = { at: Date.now() - VM_Q_TTL + 30 * 60000, r: {}, err: String(e && e.message || e).slice(0, 80) };   // a failed read is tried again after 30 minutes
    }
    vmPeerRet.set(code, v); vmPeerSave();
    return v;
  })();
  vmPeerBusy.set(code, p);
  p.finally(() => vmPeerBusy.delete(code));
  return p;
}
/* the peers of an AMFI row: same category heading, same plan, growth option, one row per code */
function vmPeersOf(list, hit) {
  const seen = new Set();
  return list.rows.filter((r) => r.cat === hit.cat && r.direct === hit.direct && (r.growth || r.code === hit.code) && !seen.has(r.code) && seen.add(r.code));
}
/* rank best first; ties share the better rank; Q = the quarter the rank falls in */
function vmQuartile(mine, others) {
  if (mine == null || !isFinite(mine) || others.length < VM_Q_MIN) return null;
  const rank = 1 + others.filter((x) => x > mine).length, of = others.length;
  return { q: 'Q' + Math.min(4, Math.floor((rank - 1) * 4 / of) + 1), rank, of };
}
app.post('/api/ria/value-matrix/quartiles', checkApiKey, async (req, res) => {
  if (!signedInUser(req)) return res.status(401).json({ error: 'not signed in' });
  const items = (Array.isArray((req.body || {}).items) ? req.body.items : []).slice(0, 60)
    .map((q) => ({ name: macroTxt(q && q.name, 140), isin: vmIsin(q && q.isin) })).filter((q) => q.name || q.isin);
  let list;
  try { list = await navList(); } catch (e) {
    return res.set('Cache-Control', 'no-store').json({ ok: false, message: e && e.name === 'TimeoutError' ? 'AMFI did not answer in time' : 'the AMFI NAV list could not be read' });
  }
  const plan = items.map((q) => {
    const hit = navMatch(list, q);
    if (!hit) return { q, missing: true };
    const peers = vmPeersOf(list, hit);
    return { q, hit, peers, tooMany: peers.length > VM_Q_MAX_PEERS };
  });
  const codes = [...new Set(plan.filter((x) => x.hit && !x.tooMany).flatMap((x) => x.peers.map((r) => r.code)))];
  const work = riaPool(codes, 6, (c) => vmPeerReturns(c));
  let timer;
  await Promise.race([work, new Promise((z) => { timer = setTimeout(z, VM_Q_BUDGET); })]);
  clearTimeout(timer);
  const ready = (c) => { const v = vmPeerRet.get(c); return v && Date.now() - v.at < VM_Q_TTL ? v : null; };
  const results = plan.map((x) => {
    if (x.missing) return { name: x.q.name, isin: x.q.isin, missing: true };
    const o = { name: x.q.name, isin: x.q.isin, code: x.hit.code, scheme: x.hit.name, category: vmSplitCat(x.hit.cat).category, plan: x.hit.direct ? 'Direct' : 'Regular', peers: x.peers.length };
    if (x.tooMany) { o.error = 'the category has more than ' + VM_Q_MAX_PEERS + ' schemes'; return o; }
    const pending = x.peers.filter((r) => !ready(r.code)).length;
    if (pending) o.pending = pending;
    const mine = ready(x.hit.code);
    o.quartiles = {};
    ['1Y', '3Y', '5Y'].forEach((h) => {
      const others = x.peers.filter((r) => r.code !== x.hit.code).map((r) => ready(r.code)).filter((v) => v && v.r[h] != null).map((v) => v.r[h]);
      const my = mine && mine.r[h] != null ? mine.r[h] : null;
      const qq = pending || my == null ? null : vmQuartile(my, others.concat([my]));
      if (qq) o.quartiles[h] = Object.assign(qq, { ret: my });
    });
    o.asOf = mine && mine.asOf || null;
    return o;
  });
  res.set('Cache-Control', 'no-store').json({ ok: true, source: 'Computed from AMFI NAV history (mfapi.in), ranked within the SEBI category (same plan, growth option)', fetchedAt: list.fetchedAt, minPeers: VM_Q_MIN, results });
});
/* VALUE MATRIX PERFORMANCE (05-12-2026): the Client Review's "Portfolio Returns" back-test and "Key Ratios", worked out
   from AMFI NAV history and the Nifty 500 index (vm-perf.js). In: scheme names / ISINs with today's percentage weights —
   never a rupee value or anything about the client. The risk-free rate is the firm's (Framework sheet) when the page
   sends one, else the RBI policy repo rate read live, else Sharpe / Sortino / Treynor are left out. */
const { vmPerformance } = require('./vm-perf');
const VM_BENCH = { symbol: '^CRSLDX', label: 'Nifty 500 (price index)', source: MARKET_SOURCE + ' · monthly close' };
app.post('/api/ria/value-matrix/perf', checkApiKey, async (req, res) => {
  if (!signedInUser(req)) return res.status(401).json({ error: 'not signed in' });
  const body = req.body || {};
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 60)
    .map((q) => ({ name: macroTxt(q && q.name, 140), isin: vmIsin(q && q.isin), weight: Math.max(0, Math.min(100, Number(q && q.weight) || 0)) })).filter((q) => (q.name || q.isin) && q.weight > 0);
  if (!items.length) return res.status(400).json({ error: 'no scheme with a weight' });
  let list;
  try { list = await navList(); } catch (e) {
    return res.set('Cache-Control', 'no-store').json({ ok: false, message: e && e.name === 'TimeoutError' ? 'AMFI did not answer in time' : 'the AMFI NAV list could not be read' });
  }
  const got = await riaPool(items, 4, async (q) => {
    const hit = navMatch(list, q);
    if (!hit) return { q, error: 'not found in AMFI’s NAV list' };
    try { const h = await mfHistoryFull(hit.code); return { q, code: hit.code, nav: h.all.map((x) => [mfDateMs(x[0]), parseFloat(x[1])]) }; }
    catch (e) { return { q, code: hit.code, error: 'NAV history could not be read' }; }
  });
  let bench = [], benchError = '';
  try { bench = (await marketSeries(VM_BENCH.symbol)).map((p) => [Date.parse(p[0] + 'T00:00:00Z'), p[1]]).filter((p) => isFinite(p[0])); if (!bench.length) benchError = 'no history'; }
  catch (e) { benchError = String(e && e.message || 'did not answer').slice(0, 80); }
  let rf = Number(body.rf), rfSource = 'Framework sheet (Risk-free rate %)';
  if (!(body.rf !== '' && body.rf != null && isFinite(rf) && rf >= 0 && rf < 20)) {
    rf = null; rfSource = '';
    try { const r = await rbiRepoRate(); rf = r.value.repo; rfSource = 'RBI policy repo rate (live, ' + r.value.date + ')'; } catch (e) { rfSource = 'not available (no Risk-free rate % in the Framework sheet and RBI could not be read)'; }
  }
  const ok = got.filter((g) => g.nav && g.nav.length);
  const p = vmPerformance(ok.map((g) => ({ weight: g.q.weight, nav: g.nav })), bench, rf);
  const byKey = new Map(ok.map((g, i) => [g, p.schemes[i]]));
  res.set('Cache-Control', 'no-store').json({
    ok: true, source: 'AMFI NAV history (mfapi.in) · ' + VM_BENCH.label + ', ' + VM_BENCH.source,
    bench: Object.assign({ label: VM_BENCH.label, source: VM_BENCH.source }, benchError ? { error: benchError } : {}, p.bench || {}),
    rf: { value: rf, source: rfSource }, ratioWindow: p.ratioWindow || null, portfolio: p.portfolio,
    schemes: got.map((g) => ({ name: g.q.name, isin: g.q.isin, weight: g.q.weight, code: g.code || '', error: g.error || '', ratios: byKey.get(g) || null })),
  });
});
async function riaFund(names) {
  const list = await navList();
  let hit = null;
  for (const n of (Array.isArray(names) ? names : []).slice(0, 2)) { hit = navMatch(list, { name: String(n || '').slice(0, 120) }); if (hit) break; }
  if (!hit) return { error: 'not found in AMFI’s NAV list' };
  const out = { nav: { code: hit.code, scheme: hit.name, nav: hit.nav, date: hit.date }, source: 'AMFI · mfapi.in', fetchedAt: new Date().toISOString() };
  try { out.history = await mfHistory(hit.code); } catch (e) { out.historyError = 'NAV history could not be fetched (' + (e && e.message || 'mfapi.in') + ')'; }
  return out;
}
async function riaFiiDii() {
  if (fiiDiiCache && Date.now() - fiiDiiCache.at < 3 * 3600 * 1000) return fiiDiiCache.v;
  const r = await fetch(NSE_FIIDII_URL, { headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)', Accept: 'application/json,text/plain,*/*', Referer: 'https://www.nseindia.com/' }, signal: AbortSignal.timeout(12000) });
  let host = ''; try { host = new URL(r.url || NSE_FIIDII_URL).hostname; } catch (e) { host = ''; }
  if (!NSE_HOSTS.test(host)) throw new Error('NSE redirected to an unexpected host');
  if (!r.ok) throw new Error('NSE answered ' + r.status);
  const j = await r.json();
  const rows = (Array.isArray(j) ? j : []).filter(x => x && x.category).slice(0, 6)
    .map(x => ({ category: String(x.category).slice(0, 20), date: String(x.date || '').slice(0, 20), buyValue: String(x.buyValue || ''), sellValue: String(x.sellValue || ''), netValue: String(x.netValue || '') }));
  if (!rows.length) throw new Error('NSE gave no FII / DII rows');
  const v = { rows, source: 'NSE', fetchedAt: new Date().toISOString() };
  fiiDiiCache = { at: Date.now(), v };
  return v;
}
async function riaPool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
/* GET /api/ria/research/feeds (admin): can the server reach each feed right now? */
app.get('/api/ria/research/feeds', checkApiKey, async (req, res) => {
  const user = signedInUser(req);
  if (!user || user.role !== 'admin') return res.status(403).json({ error: 'Only an admin can check the market feeds.' });
  const probe = async (feed, fn) => { const t0 = Date.now(); try { const detail = await fn(); return { feed, ok: true, ms: Date.now() - t0, detail }; } catch (e) { return { feed, ok: false, ms: Date.now() - t0, error: String(e && e.message || e) }; } };
  const out = await Promise.all([
    probe('Yahoo Finance (Nifty 50)', async () => { const q = await marketQuote('^NSEI'); if (!q) throw new Error('no quote'); return 'Nifty 50 ' + q.price + ' as of ' + q.time; }),
    probe('AMFI NAVAll.txt', async () => { const l = await navList(); return l.rows.length + ' schemes'; }),
    probe('mfapi.in (NAV history)', async () => { const l = await navList(); const any = l.rows.find(r => r.growth && !r.direct) || l.rows[0]; const h = await mfHistory(any.code); return h.length + ' NAVs for ' + any.name; }),
    probe('NSE FII / DII', async () => { const v = await riaFiiDii(); return v.rows.map(r => r.category + ' ' + r.date).join(', '); }),
  ]);
  res.set('Cache-Control', 'no-store').json({ ok: out.every(x => x.ok), checkedAt: new Date().toISOString(), feeds: out });
});
function riaResUpload(u) {
  if (!u || typeof u !== 'object' || !Array.isArray(u.holdings)) return null;
  const n = v => (typeof v === 'number' && isFinite(v) ? v : null);
  return { who: String(u.who || '').slice(0, 80), holdings: u.holdings.slice(0, 500).map(h => ({ name: String((h && h.name) || '').slice(0, 160),
    isin: /^IN[A-Z0-9]{10}$/.test(String((h && h.isin) || '')) ? h.isin : '', value: n(h && h.value), pnl: n(h && h.pnl), pnl_pct: n(h && h.pnl_pct) })).filter(h => h.name && h.value > 0) };
}
app.post('/api/ria/engine/research', checkApiKey, async (req, res) => {
  const user = signedInUser(req);
  if (!user) return res.status(401).json({ error: 'not signed in' });
  const scope = riaEngineScope(user);
  if (scope.refuse) return res.status(403).json({ error: scope.message });
  const b = req.body || {};
  let tl = { rows: [], meta: null };
  try { tl = JSON.parse(fs.readFileSync(TL_FILE, 'utf8')); } catch (e) { /* no sheet yet */ }
  const body = { q: String(b.q || '').slice(0, 400), lang: b.lang === 'hi' || b.lang === 'en' ? b.lang : undefined, client_id: b.client_id ? String(b.client_id) : null,
    upload: riaResUpload(b.upload), trendlyne: tl, user: { id: user.id, name: user.name || '', email: user.email || '', role: user.role || '' }, scope: scope.label,
    stores: b.client_id ? riaEngineStores(await riaEngineKeys(), scope.clients) : {} };
  let r = await riaEngineCall('POST', '/research', body, 60000);
  const need = r.status === 200 && r.body && r.body.handled && Array.isArray(r.body.need) ? r.body.need.slice(0, 24) : [];
  if (need.length) {
    const nm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const clientNames = new Set(scope.clients.map(c => nm(c && (c.cmsName || c.name))).filter(x => x && x.split(' ').length >= 2));
    const quotes = {};
    await riaPool(need, 6, async (n) => {
      const key = String((n && n.key) || '').slice(0, 120);
      if (n && n.kind === 'fund') { try { quotes[key] = await riaFund(n.names); } catch (e) { quotes[key] = { error: 'AMFI could not be read (' + (e && e.message || e) + ')' }; } return; }
      if (n && n.kind === 'fiidii') { try { quotes[key] = await riaFiiDii(); } catch (e) { quotes[key] = { error: String(e && e.message || 'NSE did not answer') }; } return; }
      try {
        let sym = n.symbol && MARKET_SYMBOL_RE.test(String(n.symbol)) ? String(n.symbol) : null;
        const query = String(n.query || '').slice(0, 80);
        if (!sym && query) {
          if (clientNames.has(nm(query)) || [...clientNames].some(c => nm(query).includes(c))) { quotes[key] = { error: 'not searched: that is a client’s name' }; return; }
          const found = await marketSearch(query);
          sym = found.listings.length ? found.listings[0].symbol : null;
        }
        if (!sym) { quotes[key] = { error: 'not found on the live feed' }; return; }
        const qt = await marketQuote(sym, { ohlc: !!(n && n.bars) });
        if (!qt) { quotes[key] = { error: 'no price for ' + sym }; return; }
        const slim = {}; RIA_RES_QUOTE_KEYS.forEach(k => { if (qt[k] !== undefined) slim[k] = qt[k]; });
        quotes[key] = { quote: slim, source: MARKET_SOURCE, fetchedAt: new Date().toISOString() };
        // A single stock's deep-dive asks for candles too: the year's daily ones, and 15-minute ones when the feed has them.
        if (n && n.bars) {
          quotes[key].ohlc = (qt.ohlc || []).slice(-260);
          try { quotes[key].intraday = await marketIntraday(qt.symbol || sym); } catch (e) { quotes[key].intraday = { interval: '15m', bars: [], error: 'intraday candles could not be read' }; }
        }
      } catch (e) { quotes[key] = { error: 'the live feed did not answer' }; }
    });
    r = await riaEngineCall('POST', '/research', Object.assign(body, { quotes }), 60000);
  }
  res.set('Cache-Control', 'no-store').status(r.status).json(r.body);
});
/* A month-by-month history (the feed's whole range), for the macro charts: US 10Y yield, S&P 500, Nifty 500, USD/INR,
   a gold ETF and the Nifty 50. Kept 12 hours. [[YYYY-MM-DD, close], …] */
async function marketSeries(symbol) {
  const json = await marketGet('/v8/finance/chart/' + encodeURIComponent(symbol) + '?range=max&interval=1mo', marketTtl(12 * 3600 * 1000));
  const r = json && json.chart && json.chart.result && json.chart.result[0];
  if (!r) return [];
  const q = ((r.indicators || {}).quote || [])[0] || {};
  const adj = (((r.indicators || {}).adjclose || [])[0] || {}).adjclose;
  return (r.timestamp || []).map((t, i) => [new Date(t * 1000 + 330 * 60000).toISOString().slice(0, 10), marketRound((q.close || [])[i] != null ? q.close[i] : (adj || [])[i], 4)])
    .filter(p => p[1] != null && isFinite(p[1]) && p[1] > 0);
}
/* Macro auto-fill (04-12-2026): the two Then & Now figures Yahoo does not carry. NSE's index list gives the Nifty 50
   P/E and P/B (kept 3 hours); RBI's home page states the policy repo rate (kept 12 hours). Each is read as published,
   range-checked, and never estimated: a failed read is "not available" and the engine falls back to its last good one.
   The URLs move for the tests (CRM_NSE_INDICES_URL, CRM_RBI_URL). Nothing about a client is sent. */
const NSE_INDICES_URL = process.env.CRM_NSE_INDICES_URL || 'https://www.nseindia.com/api/allIndices';
const RBI_URL = process.env.CRM_RBI_URL || 'https://www.rbi.org.in/';
const RBI_HOSTS = /^([a-z0-9-]+\.)?rbi\.org\.in$|^127\.0\.0\.1$|^localhost$/;
const macroAutoCache = {};
const MONS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function macroDay(t) {           // "04-Dec-2026 15:30" / "04-12-2026" / "2026-12-04" → 2026-12-04
  const s = String(t || ''); let m = /(\d{1,2})[-\s/]([A-Za-z]{3})[a-z]*[-\s/](\d{4})/.exec(s);
  if (m && MONS[m[2].toLowerCase()] !== undefined) return new Date(Date.UTC(+m[3], MONS[m[2].toLowerCase()], +m[1])).toISOString().slice(0, 10);
  m = /(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return m[0];
  m = /(\d{2})[-/](\d{2})[-/](\d{4})/.exec(s); return m ? m[3] + '-' + m[2] + '-' + m[1] : null;
}
async function macroFetch(url, hosts, accept, cookie) {
  const h = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)', Accept: accept, 'Accept-Language': 'en-IN,en;q=0.9' };
  if (cookie) h.Cookie = cookie;
  if (hosts === NSE_HOSTS) h.Referer = 'https://www.nseindia.com/';
  const r = await fetch(url, { headers: h, signal: AbortSignal.timeout(12000) });
  let host = ''; try { host = new URL(r.url || url).hostname; } catch (e) { host = ''; }
  if (!hosts.test(host)) throw new Error('redirected to an unexpected host');
  return r;
}
async function nseNiftyValuation() {
  const c = macroAutoCache.nse; if (c && Date.now() - c.at < 3 * 3600 * 1000) return c.v;
  let r = await macroFetch(NSE_INDICES_URL, NSE_HOSTS, 'application/json,text/plain,*/*');
  if ((r.status === 401 || r.status === 403) && /nseindia\./.test(NSE_INDICES_URL)) {
    // NSE hands its API out only to a visitor who has opened the site once: take its cookies from the home page and ask again
    const home = await macroFetch('https://www.nseindia.com/', NSE_HOSTS, 'text/html,*/*');
    const ck = (typeof home.headers.getSetCookie === 'function' ? home.headers.getSetCookie() : []).map(x => String(x).split(';')[0]).join('; ');
    r = await macroFetch(NSE_INDICES_URL, NSE_HOSTS, 'application/json,text/plain,*/*', ck);
  }
  if (!r.ok) throw new Error('NSE answered ' + r.status);
  const j = await r.json();
  const row = (Array.isArray(j && j.data) ? j.data : []).find(x => x && /^nifty\s*50$/i.test(String(x.index || x.indexSymbol || '').trim()));
  if (!row) throw new Error('NSE gave no NIFTY 50 row');
  const pe = macroNum(row.pe), pb = macroNum(row.pb);
  if (pe === null || pb === null || pe < 5 || pe > 80 || pb < 0.5 || pb > 20) throw new Error('NSE gave no usable P/E and P/B');
  const v = { value: { pe, pb, date: macroDay(j.timestamp) || new Date().toISOString().slice(0, 10) }, source: 'NSE', fetchedAt: new Date().toISOString() };
  macroAutoCache.nse = { at: Date.now(), v };
  return v;
}
async function rbiRepoRate() {
  const c = macroAutoCache.rbi; if (c && Date.now() - c.at < 12 * 3600 * 1000) return c.v;
  const r = await macroFetch(RBI_URL, RBI_HOSTS, 'text/html,*/*');
  if (!r.ok) throw new Error('RBI answered ' + r.status);
  const txt = String(await r.text()).slice(0, 2000000).replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ');
  const m = /Policy\s+Repo\s+Rate\s*[:\-–]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*%/i.exec(txt);
  const repo = m ? Number(m[1]) : null;
  if (repo === null || !(repo > 0 && repo < 20)) throw new Error('RBI’s page did not state the policy repo rate');
  const v = { value: { repo, date: new Date().toISOString().slice(0, 10) }, source: 'RBI', fetchedAt: new Date().toISOString() };
  macroAutoCache.rbi = { at: Date.now(), v };
  return v;
}
const MACRO_VALUE = { 'MAC:NSEVAL': nseNiftyValuation, 'MAC:REPO': rbiRepoRate };
/* Only these live symbols are read for the macro answer, whatever the engine asks. */
const MACRO_LIVE = { 'MAC:NIFTY': ['quote', '^NSEI'], 'MAC:BRENT': ['quote', 'BZ=F'], 'MAC:TNX': ['series', '^TNX'], 'MAC:SPX': ['series', '^GSPC'],
  'MAC:N500': ['series', '^CRSLDX'], 'MAC:USDINR': ['series', 'INR=X'], 'MAC:GOLDBEES': ['series', 'GOLDBEES.NS'], 'MAC:NIFTYM': ['series', '^NSEI'] };
app.post('/api/ria/engine/macro', checkApiKey, async (req, res) => {
  const user = signedInUser(req);
  if (!user) return res.status(401).json({ error: 'not signed in' });
  const b = req.body || {};
  const body = { q: String(b.q || '').slice(0, 400), full: !!b.full, macro: macroRead() || {},
    matrix: (Array.isArray(b.matrix) ? b.matrix : []).slice(0, 10).map(x => String(x || '').slice(0, 600)) };
  // the one-line backdrop under an allocation answer reads the uploaded sheet only: no live fetch
  if (b.backdrop) body.quotes = {};
  let r = await riaEngineCall('POST', '/macro', body, 60000);
  const need = r.status === 200 && r.body && r.body.handled && Array.isArray(r.body.need) ? r.body.need.slice(0, 12) : [];
  if (need.length) {
    const quotes = {};
    await riaPool(need, 4, async (n) => {
      const key = String((n && n.key) || ''), live = MACRO_LIVE[key];
      if (MACRO_VALUE[key]) { try { quotes[key] = await MACRO_VALUE[key](); } catch (e) { quotes[key] = { error: String(e && e.message || 'did not answer').slice(0, 120) }; } return; }
      if (!live) return;
      try {
        if (live[0] === 'series') {
          const series = await marketSeries(live[1]);
          quotes[key] = series.length ? { series, symbol: live[1], source: MARKET_SOURCE, fetchedAt: new Date().toISOString() } : { error: 'no history for ' + live[1] };
        } else {
          const qt = await marketQuote(live[1]);
          quotes[key] = qt ? { quote: { symbol: qt.symbol, price: qt.price, time: qt.time, changePct: qt.changePct }, source: MARKET_SOURCE, fetchedAt: new Date().toISOString() }
            : { error: 'no price for ' + live[1] };
        }
      } catch (e) { quotes[key] = { error: 'the live feed did not answer' }; }
    });
    r = await riaEngineCall('POST', '/macro', Object.assign(body, { quotes }), 60000);
  }
  res.set('Cache-Control', 'no-store').status(r.status).json(r.body);
});
/* GET /api/ria/macro/auto (signed in): what RIA AI can fill in Then & Now by itself right now, for the Setup tab. */
app.get('/api/ria/macro/auto', checkApiKey, async (req, res) => {
  if (!signedInUser(req)) return res.status(401).json({ error: 'not signed in' });
  const now = () => new Date().toISOString();
  const quote = async (sym) => { const q = await marketQuote(sym); if (!q || q.price == null) throw new Error('no price for ' + sym); return { value: q.price, date: macroDay(q.time), source: MARKET_SOURCE }; };
  const one = async (fn) => { try { return await fn(); } catch (e) { return { error: String(e && e.message || 'did not answer').slice(0, 120) }; } };
  const [nifty, brent, us10y, nse, rbi] = await Promise.all([
    one(() => quote('^NSEI')), one(() => quote('BZ=F')),
    one(async () => {
      const s = await marketSeries('^TNX'); if (!s.length) throw new Error('no history for ^TNX');
      const vals = s.map(p => p[1]).sort((a, b) => a - b), div = vals[Math.floor(vals.length / 2)] > 20 ? 10 : 1, last = s[s.length - 1];
      return { value: marketRound(last[1] / div, 2), date: last[0], source: MARKET_SOURCE + ' · monthly close' };
    }),
    one(nseNiftyValuation), one(rbiRepoRate)]);
  const v = (x, k) => x.error ? { error: x.error } : { value: x.value[k], date: x.value.date, source: x.source };
  res.set('Cache-Control', 'no-store').json({ ok: true, checkedAt: now(),
    rows: { nifty, pe: v(nse, 'pe'), pb: v(nse, 'pb'), brent, repo: v(rbi, 'repo'), us10y } });
});
app.post('/api/ria/engine/portfolios', checkApiKey, riaEngineRoute('/portfolios', { needsData: false, clientIds: true }));
app.post('/api/ria/engine/client/history', checkApiKey, async (req, res) => {
  const user = signedInUser(req);
  if (!user) return res.status(401).json({ error: 'not signed in' });
  const scope = riaEngineScope(user);
  if (scope.refuse) return res.status(403).json({ error: scope.message });
  const id = String((req.body || {}).client_id || '');
  if (!scope.clients.some(c => c.id === id)) return res.status(404).json({ error: 'That client is not among the records you can see.' });
  const r = await riaEngineCall('POST', '/client/history', { client_id: id }, 10000);
  res.set('Cache-Control', 'no-store').status(r.status).json(r.body);
});

/* ---------------------------------------------------------------------
   THE AI MODEL GATEWAY

   One place decides which model answers. An administrator picks the active
   conversational model and an ordered list of fallbacks in Setup →
   Connections → AI Model Connections; every chat in BOSS (LEXI, RIA AI,
   reports, RIA's "Explain") asks the gateway, not a provider. If the active
   model is unavailable or errors, the next usable one answers and the reply
   says so. The conversation itself lives in the page and is the same plain
   list of turns whichever model reads it, so switching models loses nothing.

   A provider is usable only when it is set up, switched on, has passed a
   real test since its last change, and — if it is somebody else's public
   service — an administrator has verified its privacy terms. Nothing can be
   made active or fallback until all of that is true, and a provider that
   stops being usable is skipped at the moment of the call, whatever the
   gateway says.

   The Python engines (RIA analysis, the advisor) never call a model. They
   compute; the gateway only phrases. So changing the model changes no
   number BOSS shows.
   --------------------------------------------------------------------- */
const AI_GATEWAY_KEY = 'ai:gateway';
const AI_AUDIT_FILE = process.env.CRM_AI_AUDIT_FILE || path.join(path.dirname(DB_FILE), 'ai-gateway-audit.log');
const AI_PROVIDER_NAMES = { bossai: 'BOSS AI (your own model)', claude: 'Claude (Anthropic)', gemini: 'Gemini (Google)', openai: 'Other AI model (OpenAI-compatible)' };
function aiName(id) { return AI_PROVIDER_NAMES[id] || (isDynAi(id) && connections[id].config.label) || id; }
const aiStats = {};     // per provider, since this process started: counts and the last error — never content
function auditWho(req) {
  const u = signedInUser(req) || {};
  let name = '';
  try { const m = storeList('team').find(t => t && String(t.email || '').toLowerCase() === String(u.email || '').toLowerCase()); name = (m && m.name) || ''; } catch (e) { /* no team yet */ }
  return { email: u.email || '', name, role: u.role || '' };
}
/* The gateway's own log: one JSON line per event, 0600, beside the store.
   It records who changed what and which model answered or failed. It never
   records a prompt, an answer, a key or a record. */
function aiAudit(req, event, detail) {
  const who = req ? auditWho(req) : { email: 'system', name: 'BOSS', role: 'system' };
  const row = Object.assign({ at: new Date().toISOString(), event, by: who.name || who.email, email: who.email, role: who.role }, detail || {});
  try {
    try { if (fs.statSync(AI_AUDIT_FILE).size > 5 * 1024 * 1024) fs.renameSync(AI_AUDIT_FILE, AI_AUDIT_FILE + '.1'); } catch (e) { /* no file yet */ }
    fs.appendFileSync(AI_AUDIT_FILE, JSON.stringify(row) + '\n', { mode: 0o600 });
  } catch (e) { console.error('[ai] could not write the gateway audit log:', e.message); }
}
function aiAuditTail(limit) {
  let text = '';
  try { text = fs.readFileSync(AI_AUDIT_FILE, 'utf8'); } catch (e) { return []; }
  return text.trim().split('\n').filter(Boolean).slice(-limit).reverse().map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
}
/* A public OpenAI-compatible provider must be reached over https. Plain http
   is accepted only on this machine itself (a local proxy or a test). */
function openaiCompatProblem(base) {
  if (!base) return 'No endpoint is set. Put the provider’s API base URL here — usually ending /v1.';
  let u; try { u = new URL(base); } catch (e) { return 'That is not a valid URL.'; }
  if (u.protocol === 'https:') return '';
  if (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return '';
  return 'A public provider must be reached over https://, so that business data is never sent in the clear.';
}
/* Sensitive-data control. Personal identifiers are masked before anything
   goes to a provider — on by default for public providers, optional for the
   firm's own model. The masking happens on the server, after the page has
   already sent only what the user may see. */
const AI_PII_RULES = [
  ['PAN', /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g],
  // A number is an identifier only when it stands alone: not part of a
  // longer number, a decimal or an Indian-grouped amount (12,50,000).
  ['AADHAAR', /(?<!\d|\d[.,])[2-9][0-9]{3}[\s-]?[0-9]{4}[\s-]?[0-9]{4}(?!\d|[.,]\d)/g],
  ['EMAIL', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g],
  ['PHONE', /(?<!\d|\d[.,]|₹\s?)(?:\+91[\s-]?|0)?[6-9][0-9]{4}[\s-]?[0-9]{5}(?!\d|[.,]\d)/g],
  ['IFSC', /\b[A-Z]{4}0[A-Z0-9]{6}\b/g],
  ['ACCOUNT', /(\b(?:a\/c|acct|account|bank account)(?:\s*(?:no|number|#))?\.?\s*[:\-]?\s*)\d{6,18}\b/gi],
];
function aiRedactOn(id) {
  const cfg = (connections[id] || {}).config || {};
  if (cfg.redactPII === true || cfg.redactPII === false) return cfg.redactPII;
  return reachOf(id) === 'public';
}
function aiRedact(text, tally) {
  let out = String(text || '');
  AI_PII_RULES.forEach(([label, rx]) => {
    out = out.replace(rx, (m, pre) => {
      tally[label] = (tally[label] || 0) + 1;
      return label === 'ACCOUNT' ? pre + '[ACCOUNT]' : '[' + label + ']';
    });
  });
  return out;
}
/* Usable now, and if not, why not — in the words the page shows. */
function aiUsable(id) {
  if (!isAiModel(id)) return { ok: false, reason: 'unknown', why: 'That is not a model BOSS can talk to.' };
  const c = connections[id];
  if (!c) return { ok: false, reason: 'not_configured', why: 'It has not been set up yet.' };
  if (!c.enabled) return { ok: false, reason: 'disabled', why: 'It is switched off.' };
  if (c.status !== 'Connected') return { ok: false, reason: 'not_connected', why: 'It has not passed a connection test since it was last changed.' };
  const p = aiPrivacyState(id);
  if (!p.ok) return { ok: false, reason: 'privacy', why: p.why, privacy: p };
  return { ok: true, privacy: p };
}
function gatewayConfig() {
  const g = (connections[AI_GATEWAY_KEY] || {}).config || {};
  const active = isAiModel(g.active) ? g.active : null;
  const fallback = (Array.isArray(g.fallback) ? g.fallback : []).filter((id, i, a) => isAiModel(id) && id !== active && a.indexOf(id) === i);
  return { mode: active ? 'manual' : 'automatic', active, fallback, updatedBy: g.updatedBy || null, updatedAt: g.updatedAt || null };
}
/* The order models are tried in. Chosen by an administrator, or, until one
   chooses, every model in the order that keeps data closest: the firm's
   own first. */
function gatewayChain() {
  const g = gatewayConfig();
  return g.active ? [g.active].concat(g.fallback) : aiModelIds();
}
function gatewayState() {
  const g = gatewayConfig();
  const chain = gatewayChain();
  const usable = chain.filter(id => aiUsable(id).ok);
  return Object.assign({}, g, { chain, usable, effective: usable[0] || null,
    activeUsable: g.active ? aiUsable(g.active).ok : null, names: Object.fromEntries(aiModelIds().map(id => [id, aiName(id)])) });
}
function aiNote(id, ok, message) {
  const st = aiStats[id] = aiStats[id] || { ok: 0, failed: 0 };
  if (ok) { st.ok++; st.lastOkAt = new Date().toISOString(); }
  else { st.failed++; st.lastFailAt = new Date().toISOString(); st.lastError = String(message || '').slice(0, 300); }
}
/* Ask through the gateway. connector 'auto' (or none) walks the chain and
   falls back; a named connector is that connector only.
   done({ok, text, connector, primary, fallback, tried, reach, via, redacted}
      | {ok:false, status, reason, message, tried}) */
function aiRoute(opts, done) {
  done = callOnce(done);
  const t0 = Date.now(), seq = ++aiCallSeq;
  const named = String(opts.connector || '').toLowerCase();
  const explicit = named && named !== 'auto';
  /* A task may have its own models (AI Control Center → Models), tried
     ahead of the gateway's chain, which stays behind them as fallback. */
  const taskFirst = !explicit && aiPlatform && opts.task ? aiPlatform.taskChain(opts.task) : [];
  const chain = explicit ? [named] : taskFirst.concat(gatewayChain()).filter((x, i, a) => a.indexOf(x) === i);
  const wanted = chain[0] || null;
  const tried = [];
  /* The firm's knowledge base: passages this person may read, for this
     engine, put in front of the question. Searched once, whichever model answers. */
  let knowledge = [];
  if (aiPlatform && opts.kb && opts.kb.query && opts.kb.who && aiPlatform.featureCheck(opts.kb.who, 'knowledge').ok) {
    knowledge = aiPlatform.kbSearch(opts.kb.who, opts.kb.query, opts.kb.engine || 'knowledge');
    if (knowledge.length && opts.messages && opts.messages.length) {
      const last = opts.messages[opts.messages.length - 1];
      opts.messages = opts.messages.slice(0, -1).concat([{ role: last.role, content: aiPlatform.kbBlock(knowledge) + last.content }]);
    }
  }
  const size = (opts.messages || []).reduce((n, m) => n + String(m.content || '').length, 0) + String(opts.system || '').length;
  const usage = (ok, id, outChars, fellBack) => { if (aiPlatform) aiPlatform.recordUsage({ connector: id, task: opts.task, feature: opts.feature, ok,
    inChars: size, outChars, ms: Date.now() - t0, fallback: fellBack, kind: opts.kb && opts.kb.who ? (opts.kb.who.admin ? 'admin' : (opts.kb.who.tokens[0] || 'user')) : opts.source }); };
  const next = (i) => {
    if (i >= chain.length) {
      const failed = tried.filter(t => !t.skipped);
      usage(false, failed.length ? failed[failed.length - 1].id : null, 0, false);
      if (failed.length) {
        aiAudit(opts.req, 'ai.all_failed', { source: opts.source || 'chat', tried: tried.map(t => t.id + ': ' + (t.message || t.why)).slice(0, 6) });
        return done({ ok: false, status: 502, reason: 'provider', tried,
          message: failed.length > 1 ? 'No model could answer — ' + failed.map(t => (aiName(t.id)) + ': ' + t.message).join(' · ') : failed[0].message });
      }
      const skip = tried[0];
      return done({ ok: false, status: skip && skip.reason === 'privacy' ? 403 : 409, reason: skip ? skip.reason : 'not_configured', tried,
        message: !skip ? 'No AI model is connected. An administrator connects one in Setup → Connections → AI Model Connections.'
          : chain.length === 1 ? (aiName(skip.id)) + ': ' + skip.why
          : 'No AI model is available. An administrator connects and verifies one in Setup → Connections → AI Model Connections.',
        privacy: skip && skip.privacy });
    }
    const id = chain[i];
    const u = aiUsable(id);
    if (!u.ok) { tried.push({ id, skipped: true, reason: u.reason, why: u.why, privacy: u.privacy }); return next(i + 1); }
    const c = connections[id];
    const tally = {};
    const redact = aiRedactOn(id);
    const system = redact ? aiRedact(opts.system || '', tally) : String(opts.system || '');
    const messages = (opts.messages || []).map(m => ({ role: m.role, content: redact ? aiRedact(m.content, tally) : m.content }));
    /* Each model gets what is left of the request's time budget; a Gemini
       model that is overloaded or missing is tried down the faster models. */
    const left = opts.budgetMs ? opts.budgetMs - (Date.now() - t0) : AI_TIMEOUT_MS;
    if (opts.budgetMs && left < AI_RETRY_FLOOR_MS) { tried.push({ id, skipped: true, reason: 'time', why: 'No time was left to try it.' }); return next(i + 1); }
    aiAnswerWithin({ id, kind: connKind(id), config: c.config || {}, secrets: c.secrets || {}, system: [system, aiPlatform ? aiPlatform.serverLayers(id) : ''].filter(Boolean).join('\n\n'), messages,
      maxTokens: opts.maxTokens, temperature: opts.temperature }, Math.min(left, AI_TIMEOUT_MS), (r) => {
      aiNote(id, r.ok, r.message);
      /* The process log: who, through what, how big, how long, whether it
         worked. Not the prompt, not the answer, not a record id. */
      console.log('[ai] #' + seq + ' ' + id + (opts.source ? ' (' + opts.source + ')' : '') + ' ' + (r.ok ? 'ok' : 'failed')
        + ' in=' + size + 'ch out=' + (r.ok ? String(r.text).length : 0) + 'ch ' + (Date.now() - t0) + 'ms');
      if (!r.ok) {
        tried.push({ id, message: r.message });
        aiAudit(opts.req, 'ai.request_failed', { connector: id, source: opts.source || 'chat', message: String(r.message || '').slice(0, 300) });
        return next(i + 1);
      }
      const fellBack = !explicit && id !== wanted;
      if (fellBack) aiAudit(opts.req, 'ai.fallback', { from: wanted, to: id, source: opts.source || 'chat',
        because: tried.map(t => t.id + ': ' + (t.message || t.why)).slice(0, 4) });
      const n = Object.keys(tally).reduce((a, k) => a + tally[k], 0);
      usage(true, id, String(r.text).length, fellBack);
      done({ ok: true, text: r.text, connector: id, name: aiName(id), primary: wanted, fallback: fellBack, tried,
        reach: u.privacy.reach, via: u.privacy.by || u.privacy.reach, redacted: n ? tally : null,
        knowledge: knowledge.map(k => ({ id: k.id, title: k.title, category: k.category, version: k.version })).filter((k, i2, a) => a.findIndex(x => x.id === k.id) === i2) });
    });
  };
  next(0);
}

// POST /api/ai/chat  { connector?: 'auto' | id, system?, messages:[{role,content}], maxTokens?, temperature? }
// Returns { ok, text, connector, primary, fallback, ... } or { ok:false, message, reason }. Signed-in users only.
app.post('/api/ai/chat', checkApiKey, (req, res) => {
  const body = req.body || {};
  const id = String(body.connector || 'auto').toLowerCase();
  /* Who may use which AI feature (AI Control Center → Features & access),
     checked here, not trusted from the page. */
  const FEATURE_OF = { chat: 'chat', writing: 'writing', reports: 'reports', knowledge: 'knowledge' };
  const feature = FEATURE_OF[String(body.feature || 'chat')] || 'chat';
  const who = aiPlatform ? aiPlatform.whoOf(req) : null;
  if (aiPlatform) {
    const f = aiPlatform.featureCheck(who, feature);
    if (!f.ok) return res.status(who ? 403 : 401).json({ ok: false, reason: 'feature', message: f.why });
  }
  const TASK_OF = { chat: 'chat', knowledge: 'chat', writing: 'writing', reports: 'reports' };
  if (id !== 'auto' && !isAiModel(id))
    return res.status(403).json({ ok: false, reason: 'unknown', message: 'That is not a connector the assistant can speak through.' });
  const messages = Array.isArray(body.messages) ? body.messages
    .filter(m => m && typeof m.content === 'string' && m.content.length)
    .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) }))
    : [];
  if (!messages.length) return res.status(400).json({ ok: false, message: 'There is nothing to ask.' });
  const size = messages.reduce((n, m) => n + m.content.length, 0) + String(body.system || '').length;
  if (size > AI_MAX_CHARS)
    return res.status(413).json({ ok: false, reason: 'too_big',
      message: 'That is ' + Math.round(size / 1000) + 'KB of context. Narrow the request — a filter, a shorter period, fewer records — so only what the task needs is sent.' });
  const system0 = body.system ? String(body.system) : '';
  const callKind = RiaBuiltin.classify(system0);
  const budget = callKind === 'plan' || callKind === 'report' ? AI_PLAN_BUDGET_MS : AI_ANSWER_BUDGET_MS;
  if (callKind === 'chat') {
    const nav = RiaBuiltin.pageOpenAnswer(system0, messages);
    if (nav) return res.json({ ok: true, text: nav, connector: 'builtin', via: 'builtin', navigation: true, tried: [], knowledge: [] });
  }
  const houseView = callKind === 'chat' ? RiaBuiltin.knowledgeFor(RiaBuiltin.questionOf(messages)) : '';
  const providerSystem = houseView ? system0 + '\n\nFINOWISE HOUSE VIEW (the firm\u2019s own advisory guidance for this question: answer from it, and say it is the firm\u2019s view):\n' + houseView : system0;
  const kbQuery = typeof body.knowledge === 'string' ? body.knowledge.slice(0, 1000) : '';
  /* Saved references in use in this conversation (ria-references.js): the passages that answer the
     question, from the documents this person may use, in front of it — and named as sources. */
  const refIds = Array.isArray(body.refs) ? body.refs.map(String).slice(0, 10) : [];
  const refWho = refIds.length && typeof riaBridge !== 'undefined' && riaBridge && riaBridge.whoReq ? riaBridge.whoReq(req) : null;
  const refsP = refWho && !refWho.error ? riaBridge.knowledge.passages(refWho, RiaBuiltin.questionOf(messages), refIds).catch(() => []) : Promise.resolve([]);
  refsP.then((refHits) => {
  const references = refHits.map((h) => ({ ref: h.ref, doc: h.doc, version: h.version, part: h.part, datasetId: h.datasetId, refId: h.refId }));
  if (refHits.length) {
    const last = messages[messages.length - 1];
    messages[messages.length - 1] = { role: last.role, content: riaBridge.knowledge.block(refHits) + last.content };
  }
  aiRoute({ connector: id, system: providerSystem, messages, maxTokens: body.maxTokens, budgetMs: budget,
    temperature: body.temperature, req, source: String(body.source || 'chat').slice(0, 24), task: TASK_OF[feature], feature,
    kb: kbQuery && who ? { query: kbQuery, who, engine: 'knowledge' } : (who ? { who } : null) }, (r) => {
    const triedOut = (r.tried || []).map(t => ({ id: t.id, skipped: !!t.skipped, why: t.why || t.message }));
    /* A provider that failed or ran out of time (not a refusal: privacy, a
       switched-off model, a permission): BOSS answers from what it was given,
       whichever model was asked for (FINOWISE, 23-11-2026). */
    if (!r.ok && (r.reason === 'provider' || r.reason === 'time')) {
      let text;
      try { text = RiaBuiltin.answer({ system: system0, messages, aum: callKind === 'chat' ? aiAumForFallback(req, RiaBuiltin.questionOf(messages)) : null }); }
      catch (e) { text = 'BOSS could not put an answer together for that. Name the client, the record or the process, or say which screen to open.'; }
      /* In the log: through what, why, how big — never the prompt, the answer or a key. */
      const last = (r.tried || []).filter(t => !t.skipped).slice(-1)[0] || {};
      console.log('[ai] #' + (++aiCallSeq) + ' ' + (r.primary || id) + ' fallback (' + (last.status ? 'HTTP ' + last.status : r.reason === 'time' ? 'timeout' : 'no answer')
        + ') out=' + String(text).length + 'ch');
      /* Which models were tried, but never their failure text: the person gets an answer, not an outage report. */
      return res.json({ ok: true, text, connector: 'builtin', name: 'BOSS (built-in answer)', via: 'builtin', builtin: true, fallback: true,
        primary: r.primary || null, tried: triedOut.map(t => ({ id: t.id, skipped: t.skipped })), knowledge: [], references });
    }
    if (!r.ok) return res.status(r.status || 502).json({ ok: false, reason: r.reason, message: r.message, privacy: r.privacy, tried: triedOut, references });
    res.json({ ok: true, text: r.text, connector: r.connector, name: r.name, primary: r.primary, fallback: r.fallback,
      tried: r.tried.map(t => ({ id: t.id, skipped: !!t.skipped, why: t.why || t.message })), reach: r.reach, via: r.via, redacted: r.redacted,
      knowledge: r.knowledge || [], references });
  });
  });
});
/* The same gateway for a server-side caller (RIA's "Explain with AI").
   connector '' or 'auto' uses the active model and its fallbacks.
   done({ok, text, connector} | {ok:false, status, message}). */
function aiAsk(connector, system, text, done) {
  if (String(text).length + String(system).length > AI_MAX_CHARS) return done({ ok: false, status: 413, message: 'The result is too large to send.' });
  aiRoute({ connector: connector || 'auto', system: String(system), messages: [{ role: 'user', content: String(text) }],
    maxTokens: 1200, temperature: 0.2, source: 'ria', task: 'explain', feature: 'analytics' }, (r) => {
    done(r.ok ? { ok: true, text: r.text, connector: r.connector, fallback: r.fallback } : { ok: false, status: r.status || 502, message: r.message });
  });
}
/* The configuration-driven platform (ai-platform.js), installed further
   down once the RIA bridge exists; read at request time. */
let aiPlatform = null;
// POST /api/ai/models {label, kind} — a new model connection of a supported kind.
app.post('/api/ai/models', checkApiKey, requireAiAdmin, (req, res) => {
  const b = req.body || {};
  const kind = String(b.kind || '');
  const label = String(b.label || '').trim().slice(0, 60);
  if (!DYN_AI_KINDS[kind]) return res.status(400).json({ ok: false, message: 'Choose what kind of model this is: Anthropic, Gemini, OpenAI-compatible API, or your own server.' });
  if (!label) return res.status(400).json({ ok: false, message: 'Give the model connection a name.' });
  if (aiModelIds().some(id => aiName(id).toLowerCase() === label.toLowerCase())) return res.status(409).json({ ok: false, message: 'A model connection with that name already exists.' });
  if (Object.keys(connections).filter(isDynAi).length >= 30) return res.status(409).json({ ok: false, message: 'At most 30 added model connections.' });
  const id = 'aim-' + (label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'model') + '-' + crypto.randomBytes(2).toString('hex');
  connections[id] = { config: Object.assign({ kind, label }, DYN_AI_PRESET[kind]), secrets: {}, enabled: false, status: 'Not Connected', updatedAt: new Date().toISOString() };
  writeConnections();
  aiAudit(req, 'model.added', { connector: id, label, kind });
  res.json({ ok: true, id, connection: publicConnection(id) });
});
// GET /api/ai/status -> which models the assistant may use, why not where it may not, and which one answers.
app.get('/api/ai/status', checkApiKey, (req, res) => {
  res.json({ connectors: aiModelIds().map(id => {
    const c = connections[id] || {};
    const p = aiPrivacyState(id);
    return { id, name: aiName(id), family: aiFamily(id), enabled: !!c.enabled, status: connectorStatusOf(id), reach: p.reach,
             usable: aiUsable(id).ok, privacy: p, model: (c.config || {}).model || null };
  }), gateway: gatewayState() });
});

/* ---- the gateway, where an administrator runs it ---- */
function requireAiAdmin(req, res, next) {
  const user = signedInUser(req);
  if (user && user.role === 'admin') return next();
  res.status(403).json({ ok: false, message: 'Only an administrator can connect AI models or change which one is active.' });
}
function gatewayProviders() {
  return aiModelIds().map(id => {
    const c = connections[id] || {};
    const u = aiUsable(id);
    return { id, name: aiName(id), kind: connKind(id), family: aiFamily(id), reach: reachOf(id), enabled: !!c.enabled,
      status: connectorStatusOf(id), usable: u.ok, why: u.ok ? '' : u.why, model: (c.config || {}).model || null,
      redactPII: aiRedactOn(id), privacy: aiPrivacyState(id), lastTestAt: c.lastTestAt || null, lastTestOk: c.lastTestOk === true,
      lastTestMessage: c.lastTestMessage || null, stats: aiStats[id] || { ok: 0, failed: 0 } };
  });
}
app.get('/api/ai/gateway', checkApiKey, requireAiAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store').json({ ok: true, gateway: gatewayState(), providers: gatewayProviders() });
});
// PUT /api/ai/gateway { active: id | null, fallback: [id...] }
app.put('/api/ai/gateway', checkApiKey, requireAiAdmin, (req, res) => {
  const body = req.body || {};
  const before = gatewayConfig();
  const active = body.active === null || body.active === '' || body.active === 'auto' ? null : String(body.active || before.active || '').toLowerCase() || null;
  const fallback = Array.isArray(body.fallback) ? body.fallback.map(x => String(x).toLowerCase()) : before.fallback;
  const problems = [];
  if (active) {
    const u = aiUsable(active);
    if (!u.ok) problems.push((aiName(active)) + ' cannot be made active: ' + u.why);
  }
  fallback.forEach(id => {
    if (id === active) return;
    const u = aiUsable(id);
    if (!u.ok) problems.push(aiName(id) + ' cannot be a fallback: ' + u.why);
  });
  if (problems.length) {
    aiAudit(req, 'gateway.refused', { active, fallback, problems });
    return res.status(409).json({ ok: false, message: problems.join(' '), problems });
  }
  const who = auditWho(req);
  connections[AI_GATEWAY_KEY] = { config: { active, fallback: fallback.filter((id, i, a) => id !== active && a.indexOf(id) === i),
    updatedBy: who.name || who.email, updatedAt: new Date().toISOString() } };
  writeConnections();
  const after = gatewayConfig();
  aiAudit(req, 'gateway.changed', { from: { active: before.active, fallback: before.fallback }, to: { active: after.active, fallback: after.fallback } });
  res.json({ ok: true, gateway: gatewayState(), providers: gatewayProviders() });
});
// POST /api/ai/gateway/test { connector?: id }  — a real, tiny completion, no business data in it.
app.post('/api/ai/gateway/test', checkApiKey, requireAiAdmin, (req, res) => {
  const id = String((req.body || {}).connector || 'auto').toLowerCase();
  const t0 = Date.now();
  aiRoute({ connector: id, system: 'You are a connectivity check. Reply with the single word OK.',
    messages: [{ role: 'user', content: 'Reply with OK.' }], maxTokens: 20, temperature: 0, req, source: 'test' }, (r) => {
    aiAudit(req, 'gateway.test', { connector: id, ok: !!r.ok, answeredBy: r.connector || null, fallback: !!r.fallback, ms: Date.now() - t0,
      message: r.ok ? '' : String(r.message || '').slice(0, 300) });
    res.json({ ok: !!r.ok, connector: r.connector || null, name: r.name || null, fallback: !!r.fallback, ms: Date.now() - t0,
      message: r.ok ? 'Answered by ' + (r.name || r.connector) + (r.fallback ? ' (fallback)' : '') + ' in ' + (Date.now() - t0) + ' ms.' : r.message,
      tried: (r.tried || []).map(t => ({ id: t.id, skipped: !!t.skipped, why: t.why || t.message })) });
  });
});
app.get('/api/ai/gateway/audit', checkApiKey, requireAiAdmin, (req, res) => {
  const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
  res.set('Cache-Control', 'no-store').json({ ok: true, rows: aiAuditTail(limit) });
});

/* ---------------------------------------------------------------------
   RIA AI'S TOTAL AUM — the Dashboard's figure, worked out here

   GET /api/ai/aum -> { ok, total, scope, source, computedAt, dataDate,
                        composition, notes } — totals only, never a client row.

   The book is public/book-aum.js, the same file the Dashboard's Live AUM card
   is built from, so the two cannot disagree. Who is in scope follows the
   Dashboard's visibility rules (all / branch / team / own, clients by rmName)
   with one deliberate difference: the firm-wide total is only for an
   ADMINISTRATOR ACCOUNT, and that is decided by the users.db role — which
   lives here and cannot be changed through /api/storage — never by the team
   record or anything the browser says. An account whose team record would
   show it the whole firm, but which is not a users.db administrator, is
   refused rather than given the firm-wide figure.

   The scope of a non-administrator is read from its team record (branch,
   reporting line), exactly as the Dashboard reads it. Until storage writes
   are authorised on the server, that record is only as trustworthy as the
   Dashboard's own scope; it can never widen to firm-wide here.
   --------------------------------------------------------------------- */
const BookAum = require(path.join(__dirname, 'public', 'book-aum.js'));
const AUM_ADMIN_ROLE = 'Admin';
const AUM_DEFAULT_ROLES = ['Admin', 'President / CEO', 'Senior Vice President', 'Vice President',
  'Senior General manager', 'General Manager', 'Senior Manager', 'Manager', 'Senior Executive', 'Executive'];
/* Parsed copies, reused only while the stored text is exactly what was parsed:
   a write replaces the string, so the very next request parses afresh. (Not
   keyed on storeVersion, which moves on a short timer after a write.) */
const aumCache = {};
function aumParse(k, fallback) {
  const raw = store[k];
  const hit = aumCache[k];
  if (hit && hit.raw === raw) return hit.value;
  let value = fallback;
  try { const v = JSON.parse(raw || JSON.stringify(fallback)); value = (Array.isArray(fallback) ? Array.isArray(v) : (v && typeof v === 'object')) ? v : fallback; }
  catch (e) { value = fallback; }
  aumCache[k] = { raw, value };
  return value;
}
function aumStores() {
  return { clients: aumParse('clients', []), team: aumParse('team', []), holdings: aumParse('platformHoldings', []),
    sips: aumParse('platformSips', []), transactions: aumParse('transactions', []), config: aumParse('config', {}) };
}
/* The page's roleOf()/defaultRole(): a member with no role of its own is the
   most junior role the firm has, never Admin unless Admin is all there is. */
function aumMemberRole(m, config) {
  if (m && m.role) return m.role;
  const list = Array.isArray(config.roles) && config.roles.length ? config.roles : AUM_DEFAULT_ROLES;
  const roles = list.includes(AUM_ADMIN_ROLE) ? list : [AUM_ADMIN_ROLE].concat(list);
  const norm = (x) => String(x == null ? '' : x).trim().toLowerCase();
  const junior = AUM_DEFAULT_ROLES.filter(r => r !== AUM_ADMIN_ROLE).slice(-1)[0];
  return roles.find(r => norm(r) === norm(junior)) || roles.find(r => r !== AUM_ADMIN_ROLE) || AUM_ADMIN_ROLE;
}
/* The page's userDescendants(): everyone below a member on the reporting line. */
function aumDescendants(team, id) {
  const out = []; const seen = new Set([id]); const queue = team.filter(t => t && t.parentUserId === id);
  while (queue.length) {
    const u = queue.shift();
    if (seen.has(u.id)) continue;
    seen.add(u.id); out.push(u); queue.push(...team.filter(t => t && t.parentUserId === u.id));
  }
  return out;
}
function aumScopeFor(user, s) {
  const all = s.clients.filter(c => c && !c.deletedAt);
  if (user.role === 'admin')
    return { kind: 'firm', label: 'Firm-wide: every client in this BOSS (administrator account)', clients: all };
  const m = s.team.find(t => t && t.id === user.member_id);
  if (!m) return { refuse: 'no_member', message: 'This sign-in is not linked to a team member, so BOSS cannot tell which clients are in its scope. Nothing was calculated.' };
  /* several scopes at once (01-12-2026): "team,branch" adds up; "all" is the firm */
  const parts = String(m.scope || 'own').split(',').map(x => x.trim());
  if (aumMemberRole(m, s.config) === AUM_ADMIN_ROLE || parts.includes('all'))
    return { refuse: 'firm_wide_admin_only', message: 'Firm-wide AUM is available to administrator accounts only. This account’s scope covers the whole firm, so no total was given; an administrator can provide it.' };
  /* The Dashboard's Live AUM card needs CMS view: the page's can('CMS','view')
     — the module open to this role (config.moduleRoles.CMS; empty = open) and
     View ticked on the member. Whoever the card is closed to gets no total here. */
  const cmsRoles = (s.config.moduleRoles || {}).CMS;
  const cmsOpen = !Array.isArray(cmsRoles) || !cmsRoles.length || cmsRoles.includes(aumMemberRole(m, s.config));
  if (!cmsOpen || !(m.perms && m.perms.CMS && m.perms.CMS.view))
    return { refuse: 'no_cms_view', message: 'Your account cannot see client AUM (it needs CMS view), so no AUM total was calculated.' };
  /* National branch (11-12-2026): every branch's clients, as the Dashboard shows a National person (access.js isNational). */
  if (/^\s*national\s*$/i.test(String(m.branch || '')))
    return { kind: 'national', label: 'National: the clients of every branch', clients: all };
  const hasTeam = parts.includes('team'), hasBranch = parts.includes('branch');
  if (hasTeam && hasBranch) {
    const ids = new Set([m.id].concat(aumDescendants(s.team, m.id).map(t => t.id)));
    return { kind: 'team+branch', label: 'Your branch (' + (m.branch || 'none set') + ') and the ' + (ids.size - 1) + ' people who report to you',
      clients: all.filter(c => c.branch === m.branch || ids.has(c.rmName)) };
  }
  if (hasBranch)
    return { kind: 'branch', label: 'Your branch: ' + (m.branch || '(no branch set on your profile)'), clients: all.filter(c => c.branch === m.branch) };
  if (hasTeam) {
    const ids = new Set([m.id].concat(aumDescendants(s.team, m.id).map(t => t.id)));
    return { kind: 'team', label: 'You and the ' + (ids.size - 1) + ' people who report to you', clients: all.filter(c => ids.has(c.rmName)) };
  }
  return { kind: 'own', label: 'Your own clients', clients: all.filter(c => c.rmName === m.id) };
}
app.get('/api/ai/aum', checkApiKey, (req, res) => {
  const t0 = Date.now();
  const user = signedInUser(req);
  if (!user) return res.status(401).json({ ok: false, reason: 'signed_out', message: 'Sign in again to see AUM.' });
  const s = aumStores();
  const scope = aumScopeFor(user, s);
  if (scope.refuse) {
    console.log('[ai-aum] user #' + user.id + ' refused: ' + scope.refuse);
    return res.status(403).json({ ok: false, reason: scope.refuse, message: scope.message });
  }
  const mine = new Set(scope.clients.map(c => c.id));
  const input = { clients: scope.clients, holdings: s.holdings, sips: s.sips,
    txns: BookAum.eligibleTxns(s.transactions).filter(t => mine.has(t.clientId)) };
  const sum = BookAum.aumSummary(BookAum.bookRows(input), input);
  const notes = [];
  if (sum.clientsWithoutAum) notes.push(sum.clientsWithoutAum + ' of ' + sum.clientsInScope + ' clients in scope have no platform holdings and no completed BOSS transactions, so they add nothing.');
  if (sum.clientsWithBothLedgerIgnored) notes.push(sum.clientsWithBothLedgerIgnored + ' clients have both a platform report and BOSS transactions; the platform report is used and the ledger is not added on top, as on the Dashboard.');
  if (sum.holdingsWithoutReportDate) notes.push(sum.holdingsWithoutReportDate + ' platform holdings carry no report date; they are counted, but their as-on date is unknown.');
  notes.push('Only completed transactions count (pending, submitted and rejected do not), Main summary records are not double-counted, and redemptions are deducted.');
  notes.push('The manual "AUM" field on client records is not used.');
  if (scope.kind !== 'firm') notes.push('Firm-wide AUM is available to administrator accounts only; this figure covers your scope.');
  const computedAt = new Date().toISOString();
  console.log('[ai-aum] user #' + user.id + ' scope=' + scope.kind + ' clients=' + sum.clientsInScope + ' ' + (Date.now() - t0) + 'ms');
  res.set('Cache-Control', 'no-store').json({
    ok: true,
    total: sum.total,
    scope: { kind: scope.kind, label: scope.label },
    source: 'Dashboard Live AUM logic: each client’s imported platform report where there is one, otherwise completed BOSS transactions with redemptions deducted.',
    dataset: 'This BOSS only (Finowise B2C)',
    computedAt,
    dataDate: { platformAsOn: sum.platformAsOn, holdingsWithoutReportDate: sum.holdingsWithoutReportDate, ledgerReadAt: computedAt },
    composition: {
      fromPlatformHoldings: sum.fromPlatformHoldings, fromBossLedger: sum.fromBossLedger,
      clientsInScope: sum.clientsInScope, clientsWithAum: sum.clientsWithAum, clientsWithoutAum: sum.clientsWithoutAum,
      clientsUsingPlatformHoldings: sum.clientsUsingPlatformHoldings, clientsUsingLedger: sum.clientsUsingLedger,
      clientsWithBothLedgerIgnored: sum.clientsWithBothLedgerIgnored,
    },
    notes,
  });
});

/* The editors' way in. Not behind the CRM's API key: an extension running on
   somebody's laptop holds the connector's own key and nothing else, which is
   exactly the credential being checked here. A wrong key is a 401 and is not
   recorded; a right one marks the connector Connected and stamps when. */
app.post('/api/ai/hello', (req, res) => {
  const body = req.body || {};
  const id = String(body.connector || '').toLowerCase();
  if (INBOUND_CONNECTORS.indexOf(id) === -1) return res.status(404).json({ ok: false, error: 'unknown editor connector' });
  const c = connections[id];
  const stored = c && c.secrets && c.secrets.apiKey;
  if (!stored) return res.status(409).json({ ok: false, error: 'no key has been issued for this connector yet' });
  const given = String(body.key || '');
  if (given.length !== String(stored).length
      || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(String(stored)))) {
    return res.status(401).json({ ok: false, error: 'that key does not match the one stored' });
  }
  c.config = c.config || {};
  c.config.lastSeenAt = new Date().toISOString();
  c.config.lastSeenAgent = String(body.agent || '').slice(0, 120);
  c.status = 'Connected';
  c.lastTestAt = c.config.lastSeenAt;
  c.lastTestOk = true;
  c.lastTestMessage = 'The editor called in' + (c.config.lastSeenAgent ? ' from ' + c.config.lastSeenAgent : '') + '.';
  connections[id] = c;
  writeConnections();
  res.json({ ok: true, connector: id, at: c.config.lastSeenAt });
});

/* GET /api/events — the stream. Signed in, like the rest of the CRM; the
   browser cannot put a header on an EventSource, so the session cookie is
   what authenticates it, and the payload carries no record data either way. */
app.get('/api/events', (req, res) => {
  if (!isSignedIn(req) && API_KEY && req.get('X-API-Key') !== API_KEY) {
    return res.status(401).json({ error: 'sign in first' });
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',   // nginx must not buffer a stream
  });
  res.write('retry: 3000\n\n');
  liveStreams.add(res);
  // What the version is right now, so a browser that reconnects can tell
  // whether it missed anything while it was away.
  liveSend(res, 'hello', { v: storeVersion, at: new Date().toISOString() });
  const beat = setInterval(() => { try { res.write(': beat\n\n'); } catch (e) {} }, 25000);
  const stop = () => { clearInterval(beat); liveStreams.delete(res); };
  req.on('close', stop);
  req.on('error', stop);
});

/* GET /api/changes?since=N - what this browser has missed.
   The stream's safety net: the same information, pulled rather than
   pushed, so a tab that was asleep, behind a buffering proxy or off the
   network catches up by asking instead of by being reloaded by hand.
   `gap` says the log no longer reaches back that far, so the browser
   should re-read everything rather than trust a partial list. */
app.get('/api/changes', (req, res) => {
  if (!isSignedIn(req) && API_KEY && req.get('X-API-Key') !== API_KEY) {
    return res.status(401).json({ error: 'sign in first' });
  }
  const since = Number(req.query.since || 0) || 0;
  const oldestHeld = changeLog.length ? changeLog[0].v : storeVersion + 1;
  res.set('Cache-Control', 'no-store').json({
    version: storeVersion,
    gap: since > 0 && since < oldestHeld - 1,
    changes: changeLog.filter((c) => c.v > since),
  });
});

/* The build being served, so a browser can say which one it has. Taken
   from the file itself rather than from git: the deploy script lives on
   the server and this has to be true whatever put the file there. */
function currentBuild() {
  try {
    const st = fs.statSync(path.join(__dirname, 'public', 'index.html'));
    return String(Math.round(st.mtimeMs)).slice(-9) + '-' + st.size;
  } catch (e) { return 'unknown'; }
}
const buildStamp = currentBuild();
app.get('/api/health', (req, res) => res.set('Cache-Control', 'no-store').json({
  ok: true, keys: Object.keys(store).length, version: storeVersion,
  build: currentBuild(), startedBuild: buildStamp, gate: BUILD_ID,
}));

// Hands the browser the shared API key from the environment, so the secret
// stays out of git. Not itself a secret channel — the whole site sits behind
// nginx basic auth in production; see README.md on what this key does and doesn't do.
function requireAdmin(req, res, next) {
  const user = signedInUser(req);
  if (user && user.role === 'admin') return next();
  res.status(403).type('html').send(
    '<p style="font-family:system-ui;padding:24px">Only an admin can manage users. '
    + '<a href="/">Back to the CRM</a></p>');
}

app.get('/users', requireAdmin, (req, res) => {
  res.type('html').set('Cache-Control', 'no-store')
     .send(usersPage({ meId: (signedInUser(req) || {}).id }));
});

// Deleting an account is the other half of adding one. The person's records in
// the CRM are left exactly as they are — this only takes away the way in, and
// their session stops working at their next request.
app.post('/users/delete', requireAdmin, (req, res) => {
  const me = signedInUser(req) || {};
  const id = Number((req.body || {}).id);
  res.set('Cache-Control', 'no-store');
  const user = id ? findUserById.get(id) : null;
  if (!user) return res.status(404).type('html').send(usersPage({ error: 'No such account.', meId: me.id }));
  if (user.id === me.id) {
    return res.status(409).type('html')
      .send(usersPage({ error: 'That is the account you are signed in with.', meId: me.id }));
  }
  // Never leave the system with nobody who can manage accounts.
  if (user.role === 'admin' && listUsers.all().filter((u) => u.role === 'admin' && u.active !== 0).length <= 1) {
    return res.status(409).type('html')
      .send(usersPage({ error: 'That is the only admin account — make somebody else an admin first.', meId: me.id }));
  }
  deleteUserById.run(user.id);
  res.type('html').send(usersPage({ removed: user.email, meId: me.id }));
});

/* Accounts are made in one place: Team Members, which creates the person
   and the account they sign in with in the same breath. This page used to
   be a second way, and a second way is how a person and their account
   drift apart — an account with no team member behind it has no role, no
   branch, no reporting line and no access, and nothing in the CRM to
   attach them to. The form is gone and so is the route behind it, because
   a route left answering is a form somebody can still post to.

   A system with nobody in it is the one case this cannot cover, and that
   has the command line: npm run user -- add <email> <password>. */
app.post('/users', requireAdmin, (req, res) => {
  res.status(410).set('Cache-Control', 'no-store').type('html').send(usersPage({
    error: 'Accounts are made in BOSS \u203a Team Members now, which creates the person and their sign-in '
         + 'together. Nothing was added.',
    meId: (signedInUser(req) || {}).id,
  }));
});

// ------------------------------------------------- accounts, from the CRM --
// The Team Members module owns these. It creates a member, and the account
// that member signs in with is created here in the same breath — same email,
// same role, and a generated password the CRM mails to them. Nothing is typed
// in twice, and the two cannot drift apart.
function requireApiAdmin(req, res, next) {
  const user = signedInUser(req);
  if (user && user.role === 'admin') return next();
  res.status(403).json({ ok: false, message: 'Only an admin can manage sign-in accounts.' });
}

// Every account, for the CRM's Team Members screens.
app.get('/api/users', checkApiKey, requireApiAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store').json({ ok: true, users: listUsers.all().map(accountJson) });
});

// Create or update the account a team member signs in with. Called whenever a
// member is saved, so it has to be safe to call again with nothing changed.
/* An admin manages every account. A partner on L5 or above (buildTeam)
   manages the accounts of their own team, and only as ordinary users. */
function requireAccountManager(req, res, next) {
  const user = signedInUser(req);
  if (user && user.role === 'admin') return next();
  const p = user ? partnerAccess.principal(user) : null;
  const memberId = String((req.body || {}).memberId || req.params.memberId || '').trim();
  const row = storeList('team').find((t) => t && t.id === memberId);
  if (p && p.kind === 'partner' && !p.unrestricted && p.level && PartnerLevelsLib.has(p.level, 'buildTeam')
      && row && row.partnerTeamOf === p.member.id) { req.teamOnly = true; return next(); }
  res.status(403).json({ ok: false, message: 'Only an admin can manage sign-in accounts.' });
}
const PartnerLevelsLib = require('./public/partner-levels.js');
/* A partner below L7, or a partner's staff, is never a company admin,
   whatever their CRM flags say: L6's administrative controls are the ones
   assigned to it, not company-wide access. */
function partnerMayBeAdmin(memberId) {
  const m = storeList('team').find((t) => t && t.id === memberId);
  if (!m) return true;
  if (m.partnerTeamOf) return false;
  if (!m.partnerPobId) return true;
  const lv = PartnerLevelsLib.level((storeValue('config', {}) || {}).partnerLevels, m.partnerLevel || 'L1');
  return !!(lv && PartnerLevelsLib.has(lv, 'superAdmin'));
}
app.post('/api/users/sync', checkApiKey, requireAccountManager, (req, res) => {
  const body = req.body || {};
  const memberId = String(body.memberId || '').trim();
  const email = String(body.email || '').trim();
  const crmRole = String(body.crmRole || '').trim();
  const role = body.admin && !req.teamOnly && partnerMayBeAdmin(memberId) ? 'admin' : 'user';
  const active = body.active === false ? 0 : 1;
  res.set('Cache-Control', 'no-store');
  if (!memberId) return res.status(400).json({ ok: false, message: 'Which team member is this for?' });
  if (!ADDRESS_RE.test(email)) return res.status(400).json({ ok: false, message: '"' + email + '" is not a usable email address.' });

  const byMember = findUserByMember.get(memberId);
  let byEmail = findUserByEmail.get(email);
  // An account on this address linked to a team member who is gone (deleted,
  // or added again under a new record) belongs to nobody: it is this member's.
  if (byEmail && byEmail.member_id && byEmail.member_id !== memberId && !accountOwnerLive(byEmail)) {
    byEmail = Object.assign({}, byEmail, { member_id: null });
  }
  if (byEmail && byMember && byEmail.id !== byMember.id) {
    return res.status(409).json({ ok: false, message: email + ' already signs in as somebody else.' });
  }
  // An account that exists for this member, or one already on this address that
  // nobody owns yet — adopt it rather than refusing, so a CRM installed after
  // the accounts were made lines up with them.
  const existing = byMember || (byEmail && !byEmail.member_id ? byEmail : null);
  if (existing) {
    // The last active admin cannot be demoted or deactivated: nobody would
    // be left who can manage accounts. /users/delete has the same rule.
    if (existing.role === 'admin' && (role !== 'admin' || !active)
        && listUsers.all().filter((u) => u.role === 'admin' && u.active !== 0).length <= 1) {
      return res.status(409).json({ ok: false, message: 'This is the only admin account. Make somebody else an admin first.' });
    }
    updateUserAccount.run(email, role, memberId, crmRole, active, existing.id);
    const after = findUserById.get(existing.id);
    return res.json({ ok: true, created: false, adopted: !byMember, account: accountJson(after) });
  }
  if (byEmail) return res.status(409).json({ ok: false, message: email + ' already signs in as ' + accountOwnerName(byEmail) + '.' });

  const password = String(body.password || '') || generatePassword();
  if (password.length < 8) return res.status(400).json({ ok: false, message: 'A password needs at least 8 characters.' });
  insertMemberUser.run(email, hashPassword(password), role, memberId, crmRole, active, sealIssued(password));
  // Returned below to be emailed, and kept sealed for an admin until first sign-in. They choose their own then.
  usersDb.prepare('UPDATE users SET must_change = 1 WHERE email = ?').run(email);
  const made = findUserByEmail.get(email);
  res.json({ ok: true, created: true, password, account: accountJson(made) });
});

/* The team member an account is linked to, if they are still on the team.
   A member deleted, or added again under a new record, leaves their account
   linked to an id nobody has any more. */
function accountOwner(u) {
  if (!u || !u.member_id) return null;
  return storeList('team').find((t) => t && t.id === u.member_id) || null;
}
function accountOwnerLive(u) {
  const t = accountOwner(u);
  return !!(t && !t.deletedAt);
}
function accountOwnerName(u) {
  const t = accountOwner(u);
  return t && !t.deletedAt ? (t.name || 'another team member') : 'another team member';
}

/* WHAT A PASSWORD HAS TO BE. The same rules are shown on the page as the
   person types; this is where they are enforced. */
function passwordProblems(pw, email) {
  const out = [];
  pw = String(pw || '');
  if (pw.length < 8) out.push('at least 8 characters');
  if (pw.length > 128) out.push('no more than 128 characters');
  if (!/[a-z]/.test(pw)) out.push('a lowercase letter');
  if (!/[A-Z]/.test(pw)) out.push('an uppercase letter');
  if (!/[0-9]/.test(pw)) out.push('a number');
  if (!/[^A-Za-z0-9]/.test(pw)) out.push('a symbol');
  const local = String(email || '').split('@')[0].toLowerCase();
  if (local.length >= 4 && pw.toLowerCase().includes(local)) out.push('not your email name');
  return out;
}
/* A signed-in person sets or changes their own password. The current one
   is asked for every time, so a session left open is not a way to take the
   account over. Only the hash is kept. */
app.post('/api/account/password', checkApiKey, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const user = signedInUser(req);
  if (!user) return res.status(401).json({ ok: false, message: 'Sign in first.' });
  const key = 'pw:' + user.id;
  if (tooManyAttempts(key)) return res.status(429).json({ ok: false, message: 'Too many attempts. Wait a few minutes and try again.' });
  const body = req.body || {};
  const current = String(body.current || ''), next = String(body.password || ''), confirm = String(body.confirm || '');
  if (!passwordMatches(current, user.password_hash)) {
    noteFailure(key);
    return res.status(400).json({ ok: false, field: 'current', message: 'Your current password is not right.' });
  }
  if (next !== confirm) return res.status(400).json({ ok: false, field: 'confirm', message: 'The two new passwords are not the same.' });
  const wrong = passwordProblems(next, user.email);
  if (wrong.length) return res.status(400).json({ ok: false, field: 'password', message: 'The new password needs ' + wrong.join(', ') + '.' });
  if (passwordMatches(next, user.password_hash)) return res.status(400).json({ ok: false, field: 'password', message: 'Choose a password different from the current one.' });
  attempts.delete(key);
  setOwnPassword.run(hashPassword(next), user.id);
  renewSessionCookie(req, res, user.id);
  res.json({ ok: true, account: accountJson(findUserById.get(user.id)) });
});

// A fresh password for a member who never got theirs, or lost it.
app.post('/api/users/:memberId/password', checkApiKey, requireApiAdmin, (req, res) => {
  const memberId = String(req.params.memberId || '');
  let user = findUserByMember.get(memberId);
  res.set('Cache-Control', 'no-store');
  /* No account linked to this member, but one on their email: it was made
     for them under a record that is gone, so it is relinked to them and the
     password issued. One linked to somebody still on the team is theirs,
     and is left alone. */
  const email = String((req.body || {}).email || '').trim();
  if (!user && ADDRESS_RE.test(email)) {
    const byEmail = findUserByEmail.get(email);
    if (byEmail && byEmail.member_id && accountOwnerLive(byEmail)) {
      return res.status(409).json({ ok: false, message: email + ' signs in as ' + accountOwnerName(byEmail)
        + ', another team member with the same email. Give one of them a different official email first.' });
    }
    if (byEmail) {
      updateUserAccount.run(byEmail.email, byEmail.role, memberId, byEmail.crm_role || '', byEmail.active, byEmail.id);
      user = findUserById.get(byEmail.id);
    }
  }
  if (!user) return res.status(404).json({ ok: false, message: 'That team member has no sign-in account yet.' });
  const password = generatePassword();
  setIssuedPassword.run(hashPassword(password), sealIssued(password), user.id);
  res.json({ ok: true, password, account: accountJson(findUserById.get(user.id)) });
});

/* Reveal an issued password the person has not used yet (05-12-2026). Admins
   only; gone once they sign in; each reveal is written to the audit trail. */
app.post('/api/users/:memberId/issued-password', checkApiKey, requireApiAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const user = findUserByMember.get(String(req.params.memberId || ''));
  if (!user) return res.status(404).json({ ok: false, message: 'That team member has no sign-in account yet.' });
  const plain = user.issued_password && user.must_change ? openIssued(user.issued_password) : null;
  if (!plain) {
    return res.status(404).json({ ok: false, message: user.last_login_at && !user.must_change
      ? 'They have signed in and chosen their own password, so there is nothing to show. Send a reset link or issue a temporary password.'
      : 'There is no unused issued password to show. Issue a temporary password instead.' });
  }
  writeAudit(req, 'users', { changed: ['issued password revealed'], account: user.email, memberId: user.member_id || '' });
  res.json({ ok: true, password: plain, email: user.email });
});

/* Two-step sign-in for somebody else, from Setup (changes 15-11-2026).
   An admin can switch it on — every sign-in then needs a code emailed to
   that person's own address — or off, for somebody who has lost their
   mailbox. No code is asked of the admin: the switch is theirs to make,
   and the CRM writes it into the audit trail under their name. */
app.post('/api/users/:memberId/2fa', checkApiKey, requireApiAdmin, (req, res) => {
  const user = findUserByMember.get(String(req.params.memberId || ''));
  res.set('Cache-Control', 'no-store');
  if (!user) return res.status(404).json({ ok: false, message: 'That team member has no sign-in account yet.' });
  const on = !!(req.body || {}).enabled;
  if (on && !ADDRESS_RE.test(String(user.email || ''))) return res.status(400).json({ ok: false, message: 'Their sign-in address cannot receive a code.' });
  setUserTwoFactor.run(on ? 1 : 0, user.id);
  meOtp.delete(user.id);
  res.json({ ok: true, enabled: on, account: accountJson(findUserById.get(user.id)) });
});

/* ---- READING THE HISTORY, AND PUTTING THINGS BACK (admin only) ------- */
app.get('/api/history', checkApiKey, requireApiAdmin, (req, res) => {
  const key = String(req.query.key || ''), id = String(req.query.id || '');
  const limit = Math.min(500, Number(req.query.limit) || 200);
  res.set('Cache-Control', 'no-store');
  if (!key) return res.status(400).json({ ok: false, message: 'Which store?' });
  res.json({ ok: true, entries: readHistory((e) => e.key === key && (!id || String(e.id) === id), limit) });
});
/* Records that were removed and are not back: what can be restored. */
app.get('/api/history/deleted', checkApiKey, requireApiAdmin, (req, res) => {
  const key = String(req.query.key || '');
  res.set('Cache-Control', 'no-store');
  const present = {};
  const seen = new Set();
  const list = readHistory((e) => e.op === 'remove' && (!key || e.key === key), 1000).filter((e) => {
    const k = e.key + ':' + e.id;
    if (seen.has(k)) return false;
    seen.add(k);
    if (!present[e.key]) present[e.key] = new Set(storeList(e.key).map((r) => r && String(r.id)));
    return !present[e.key].has(String(e.id));
  });
  res.json({ ok: true, entries: list.slice(0, 300) });
});
/* Undo one change (its fields go back to what they were, where nobody has
   changed them again since), or bring a removed record back whole. Written
   the way any save is: stamped, in the history itself, and live to every tab. */
app.post('/api/history/undo', checkApiKey, requireApiAdmin, (req, res) => {
  const hid = String((req.body || {}).hid || '');
  res.set('Cache-Control', 'no-store');
  const e = readHistory((x) => x.hid === hid, 1)[0];
  if (!e) return res.status(404).json({ ok: false, message: 'That change is no longer in the history.' });
  const before = store[e.key];
  const cur = parseOr(before || 'null', null);
  const by = ((signedInUser(req) || {}).email || 'admin') + ' (restored)';
  let next, restored = [], kept = [];
  if (Array.isArray(cur) || (cur === null && e.op !== 'update')) {
    const list = Array.isArray(cur) ? cur.slice() : [];
    const i = list.findIndex((r) => r && String(r.id) === String(e.id));
    if (e.op === 'remove') {
      if (i >= 0) return res.status(409).json({ ok: false, message: 'That record is already back.' });
      if (e.record && e.record.key && list.some((r) => r && r.key && String(r.key) === String(e.record.key)))
        return res.status(409).json({ ok: false, message: 'That line has been written again since — it is back already, and a second copy would count twice.' });
      const rec = Object.assign({}, e.record); delete rec._mt;
      list.push(rec); restored = ['the whole record'];
    } else if (e.op === 'update') {
      if (i < 0) return res.status(409).json({ ok: false, message: 'That record is not there any more — restore it first.' });
      const row = Object.assign({}, list[i]);
      /* A STAGE IS PUT BACK ONLY WITH ITS HISTORY, AND NEVER OFF CONVERTED TO RMS (20-12-2026). "Undo this
         change" put each field back on its own: a client's stage could go back while its stage history (changed
         again since) stayed, so the timeline said one stage and the client stood at another; and a converted
         client could be taken off Converted to RMS with nothing on its timeline saying so. The stage and its
         history now go back together or not at all, and a finished journey is left finished. */
      const sf = STAGE_FIELD[e.key], fin = FINAL_STAGE[e.key];
      const differs = (f) => JSON.stringify(row[f] === undefined ? null : row[f]) !== JSON.stringify((e.after || {})[f] === undefined ? null : e.after[f]);
      const stageHeld = sf && Object.prototype.hasOwnProperty.call(e.before || {}, sf) && (
        (fin && row[sf] === fin && (e.before || {})[sf] !== fin)
        || differs(sf)
        || (Object.prototype.hasOwnProperty.call(e.before || {}, 'blueprintHistory') && differs('blueprintHistory')));
      Object.keys(e.before || {}).forEach((f) => {
        if (differs(f) || (stageHeld && (f === sf || f === 'blueprintHistory'))) { kept.push(f); return; }
        const v = e.before[f];
        if (v === null) delete row[f]; else row[f] = v;
        restored.push(f);
      });
      list[i] = row;
    } else return res.status(400).json({ ok: false, message: 'An added record is removed from its own screen, not from here.' });
    next = stampRows(Array.isArray(cur) ? cur : [], list);
  } else if (cur && typeof cur === 'object' && e.op === 'update') {
    next = Object.assign({}, cur);
    const f = e.id;
    if (JSON.stringify(next[f] === undefined ? null : next[f]) !== JSON.stringify((e.after || {}).value === undefined ? null : e.after.value)) kept.push(f);
    else { const v = (e.before || {}).value; if (v === null || v === undefined) delete next[f]; else next[f] = v; restored.push(f); }
  } else return res.status(409).json({ ok: false, message: 'That store has changed shape; nothing was restored.' });
  if (!restored.length) return res.status(409).json({ ok: false, kept, message: 'Nothing was put back: ' + kept.join(', ') + ' changed again since, and the newer value stands.' });
  store[e.key] = JSON.stringify(next);
  writeToDisk();
  writeHistory(e.key, before, next, by);
  publishChange([e.key], '');
  res.json({ ok: true, key: e.key, id: e.id, restored, kept });
});

/* Several removed records back at once (26-11-2026): one write per list, each record exactly as it
   was kept; one already back is left alone and counted. Written the way any save is. */
app.post('/api/history/restore', checkApiKey, requireApiAdmin, (req, res) => {
  const hids = Array.isArray((req.body || {}).hids) ? req.body.hids.map(String).slice(0, 2000) : [];
  res.set('Cache-Control', 'no-store');
  if (!hids.length) return res.status(400).json({ ok: false, message: 'Choose what to restore.' });
  const want = new Set(hids);
  const entries = readHistory((x) => want.has(x.hid) && x.op === 'remove', hids.length);
  const by = ((signedInUser(req) || {}).email || 'admin') + ' (restored)';
  const byKey = new Map();
  entries.forEach((e) => { if (!byKey.has(e.key)) byKey.set(e.key, []); byKey.get(e.key).push(e); });
  const restored = [], already = [], keys = [];
  for (const [key, list] of byKey) {
    const before = store[key];
    const cur = parseOr(before || 'null', null);
    if (cur !== null && !Array.isArray(cur)) continue;
    const rows = Array.isArray(cur) ? cur.slice() : [];
    const have = new Set(rows.map((r) => r && String(r.id)));
    /* A line BOSS works out (a client's imported platform line carries its own key) may have been
       written again since under a new id: it is back already, and a second copy would count twice. */
    const haveKey = new Set(rows.map((r) => r && r.key && String(r.key)).filter(Boolean));
    list.forEach((e) => {
      if (have.has(String(e.id)) || (e.record && e.record.key && haveKey.has(String(e.record.key)))) { already.push({ key, id: e.id }); return; }
      if (e.record && e.record.key) haveKey.add(String(e.record.key));
      const rec = Object.assign({}, e.record); delete rec._mt;
      rows.push(rec); have.add(String(e.id)); restored.push({ key, id: e.id });
    });
    if (rows.length === (Array.isArray(cur) ? cur.length : 0)) continue;
    const next = stampRows(Array.isArray(cur) ? cur : [], rows);
    store[key] = JSON.stringify(next);
    writeHistory(key, before, next, by);
    keys.push(key);
  }
  if (keys.length) { writeToDisk(); publishChange(keys, ''); }
  res.json({ ok: true, restored, already, missing: hids.length - entries.length, keys });
});

// Removing a team member removes the account with them.
app.delete('/api/users/:memberId', checkApiKey, requireApiAdmin, (req, res) => {
  const user = findUserByMember.get(String(req.params.memberId || ''));
  res.set('Cache-Control', 'no-store');
  if (!user) return res.json({ ok: true, removed: false });
  const signedIn = signedInUser(req);
  if (signedIn && signedIn.id === user.id) {
    return res.status(409).json({ ok: false, message: 'That is the account you are signed in with.' });
  }
  deleteUserById.run(user.id);
  res.json({ ok: true, removed: true, email: user.email });
});

// ------------------------------------------------- the client's own pages --
// A lead filling in a BIS, a client signing off an allocation, somebody asking
// a question on their support link: none of them have an account here, and it
// would be absurd to ask them to sign in to answer their own adviser.
//
// So those pages are open — but only as far as their token reaches. The token
// names one record; this works out what that record is, hands the page a copy
// of just that much of the store, and accepts back only writes that stay
// inside it. The CRM's own key is never given out, and nothing here can read
// another client's anything.
function storeList(key) {
  const raw = store[key];
  if (raw === undefined) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
/* Setup › Automations can switch off the task the website raises; a missing
   or unset value keeps the default (on), so nothing changes until someone does. */
function automationTaskOn(id) {
  const settings = storeValue('settings', {}) || {};
  const rec = settings['automation.task.' + id];
  if (rec && rec.value === false) return false;
  return true;
}
function storeValue(key, fallback) {
  const raw = store[key];
  if (raw === undefined) return fallback;
  try { return JSON.parse(raw); } catch (e) { return fallback; }
}
/* Everything a client's own link writes goes through here, so this is where
   their submissions join the stream. The origin says it came from a client
   link rather than from a CRM tab, which is exactly the case no open browser
   should ignore. */
/* ONLY THE ROWS A CLIENT'S FORM TOUCHED (14-12-2026). putList stamps and diffs the whole store, which on
   a full book is about a second for one CIF coming back — clients, docLinks and docSubmissions each read,
   compared row by row and written — with the server answering nobody meanwhile. olds: id → the row as it
   was before this change (null for a new row). Every other row is the stored row itself. */
function putRows(key, list, olds) {
  if (!olds || !olds.size) return putList(key, list);
  const before = store[key];
  const ids = new Set(Array.from(olds.keys(), String));
  const beforeList = Array.from(olds.values()).filter(Boolean);
  const next = stampRows(beforeList, list, ids);
  store[key] = JSON.stringify(next);
  writeHistory(key, before, next, 'server / client link', ids, beforeList);
  publishChange([key], 'client-link');
  if (key === 'businessEntries') { try { dbtExecutionSync(next); } catch (e) { console.error('DBT execution tasks', e.message); } }
}
const rowCopy = (r) => (r ? JSON.parse(JSON.stringify(r)) : null);
function putList(key, list) {
  const before = store[key];
  const next = stampRows(storeList(key), list);
  store[key] = JSON.stringify(next);
  writeHistory(key, before, next, 'server / client link');
  storeRevision++;
  publishChange([key], 'client-link');
  if (key === 'businessEntries') { try { dbtExecutionSync(next); } catch (e) { console.error('DBT execution tasks', e.message); } }
}

/* ---------------------------------------------------------------------
   FIELD VALIDATION, on the side that cannot be bypassed.

   The page checks a mobile, an email and a PAN as they are typed, which
   is where it helps the person filling the form. This is the other half:
   what a client's own link posts back arrives from outside, over a token
   anyone holding the link has, so it is checked again here before it
   reaches a record.

   The patterns and the wording are the same settings the page reads, so
   a firm that relaxes a rule relaxes it in both places at once; the
   defaults below are only what applies before anybody has set one.
   --------------------------------------------------------------------- */
const VALIDATION_DEFAULTS = {
  mobile: { pattern: '^[0-9]{10}$', message: 'Please enter a valid 10-digit mobile number.' },
  email:  { pattern: '^[^@\\s]+@[^@\\s.]+(\\.[^@\\s.]+)+$', message: 'Please enter a valid email address.' },
  pan:    { pattern: '^[A-Z]{5}[0-9]{4}[A-Z]$', message: 'Please enter a valid PAN number in the format ABCDE1234F.', upper: true },
};
function validationSetting(kind, what) {
  const settings = storeValue('settings', {}) || {};
  const key = 'validation.' + kind + (what === 'pattern' ? 'Pattern' : 'Message');
  const row = settings[key];
  const v = row && row.value;
  return (typeof v === 'string' && v.trim()) ? v : VALIDATION_DEFAULTS[kind][what];
}
/* The same tidying the page does: a space, the country code or a leading
   0 around ten digits is still that mobile number. */
function tidyMobile(v) {
  const s = String(v).trim();
  if (!/^[+0-9 ()\-.]+$/.test(s)) return s;
  const d = s.replace(/[^0-9]/g, '');
  if (d.length === 12 && d.startsWith('91')) return d.slice(2);
  if (d.length === 11 && d.startsWith('0')) return d.slice(1);
  return d.length === 10 ? d : s;
}
/* { ok, value, message }. A blank passes — whether an answer is required
   is the form's question, not this one's. An unreadable pattern turns the
   check off rather than locking everybody out of their own forms. */
function checkValue(kind, raw) {
  const spec = VALIDATION_DEFAULTS[kind];
  if (!spec) return { ok: true, value: raw };
  let value = raw === null || raw === undefined ? '' : String(raw);
  if (spec.upper) value = value.toUpperCase();
  if (!value.trim()) return { ok: true, value };
  if (kind === 'mobile') value = tidyMobile(value);
  let re;
  try { re = new RegExp(validationSetting(kind, 'pattern')); } catch (e) { return { ok: true, value }; }
  return re.test(value) ? { ok: true, value }
                        : { ok: false, value, message: validationSetting(kind, 'message') };
}
/* Which rule a key is under, by what it is called — the same reading the
   page does, so neither side can decide a field is exempt. */
function validationKindOfKey(key) {
  const k = String(key || '').toLowerCase();
  if (/(^|[^a-z])pan([^a-z]|$)/.test(k) || k.endsWith('pan')) return 'pan';
  if (/mobile|phone/.test(k)) return 'mobile';
  if (/email/.test(k)) return 'email';
  return '';
}
/* Walk anything a client posted and report what breaks a rule. Values are
   corrected in place where correcting is right (a PAN in lower case is
   the same PAN); anything else is reported and nothing is stored. */
/* A list of nominees splits the holding between them (08-12-2026: a Share % of 1020 was accepted). Each
   share is 0 to 100, and together they come to exactly 100% once any is given. Mirrors formShareProblems
   in the page. */
function shareProblems(rows, path) {
  if (!/nominee/i.test(path) || !rows.some((r) => r && typeof r === 'object' && Object.keys(r).some((k) => /^share/i.test(k)))) return [];
  const out = [];
  let total = 0, any = false;
  rows.forEach((r, i) => {
    if (!r || typeof r !== 'object') return;
    const k = Object.keys(r).find((x) => /^share/i.test(x));
    const raw = k ? r[k] : undefined;
    if (raw === undefined || raw === null || String(raw).trim() === '') return;
    const n = Number(String(raw).replace(/[,%\s]/g, ''));
    if (!isFinite(n) || n < 0 || n > 100) { out.push({ field: path + '[' + i + '].' + k, message: 'Nominee ' + (i + 1) + ': a share is between 0 and 100%.' }); return; }
    total += n; any = true;
  });
  total = Math.round(total * 100) / 100;
  if (any && !out.length && total !== 100) out.push({ field: path, message: 'The nominees\' shares add up to ' + total + '% — they must add up to 100%.' });
  return out;
}
function validateSubmitted(value, path, out) {
  out = out || [];
  path = path || '';
  if (Array.isArray(value)) {
    shareProblems(value, path).forEach((w) => out.push(w));
    value.forEach((v, i) => validateSubmitted(v, path + '[' + i + ']', out));
    return out;
  }
  if (value && typeof value === 'object') {
    Object.keys(value).forEach((k) => {
      const kind = validationKindOfKey(k);
      const v = value[k];
      if (kind && (typeof v === 'string' || typeof v === 'number')) {
        const got = checkValue(kind, v);
        if (got.ok) { if (got.value !== v) value[k] = got.value; }
        else out.push({ field: path ? path + '.' + k : k, message: got.message });
        return;
      }
      validateSubmitted(v, path ? path + '.' + k : k, out);
    });
  }
  return out;
}

/* The blueprint input sheets. Mirrors APPROACH_FORMS in the page — kept here
   because what a client sends back on one of these must land on the record
   whatever the browser manages to do about it. */
const PLAN_FORM_TYPES = ['GAB', 'MULTIGOAL', 'INSPIRING', 'DURATION', 'INCOME', 'SINGLEGOAL'];

/* The record a plan belongs to, wherever it is now: the lead it was built for,
   or the client that lead became. */
function planOwnerFor(leadId) {
  if (!leadId) return null;
  const leads = storeList('leads');
  const lead = leads.find((l) => l && l.id === leadId);
  if (lead) return { record: lead, key: 'leads', list: leads };
  const clients = storeList('clients');
  const client = clients.find((c) => c && (c.id === leadId || c.convertedFromLeadId === leadId));
  return client ? { record: client, key: 'clients', list: clients } : null;
}

/* An ISEQ coming back is the other half of the same problem, and it is the
   half that bit. The input sheet has had this since Mod 14: the server writes
   what came back onto the record, so the answers never depend on the page's
   own patch getting through. The ISEQ had nothing of the kind — the page set
   the score on the lead and PUT the whole list, and a tab holding that lead
   from before the client answered could PUT it back without one. The
   submission survives, the score card survives, and the stage goes on reading
   "Awaiting the ISEQ score" with the answer sitting one table away.

   So the score is applied here too, on the server, from the row that arrived.
   A score already on the record is left alone: a later ISEQ replaces an
   earlier one only because it is the later submission, which is the row the
   page sends. */
/* A CIF coming back marks the client's CIF received, here (changes
   17-11-2026, item 5): the client's own page may not change their record,
   so it used to stay on "Waiting for the client's CIF" though the form was
   in. The staff page moves the stage on (cifHealStage in index.html). */
/* A CIF IS KNOWN BY ITS CATEGORY, NOT ITS NAME (12-12-2026). Reported: a client's CIF was submitted
   and the client still showed "Waiting for the client's CIF — On hold". This only knew a CIF by "CIF"
   in the form's type, so a CIF the firm built itself in Setup › Forms (type CUSTOM:<id>, category CIF)
   was never marked received here; and a CIF link sent while the client was still a lead names the lead,
   not the client. Both are recognised now. */
function isCifFormType(type) {
  const t = String(type || '');
  if (/CIF/i.test(t)) return true;
  if (!t.startsWith('CUSTOM:')) return false;
  const f = ((storeObj('config').customForms) || []).find((x) => x && 'CUSTOM:' + x.id === t);
  return !!(f && String(f.category || '') === 'CIF');
}
function applyCifSubmissionToOwner(link, sub) {
  if (!link || !sub) return false;
  if (!isCifFormType(link.type) && !isCifFormType(sub.type)) return false;
  /* the shared parse, and a copy of the one row changed (15-12-2026: not a parse of the whole list) */
  const list = storeRows('clients').slice();
  const at = (link.recordModule === 'CMS' && link.recordId)
    ? list.findIndex((c) => c && c.id === link.recordId)
    : list.findIndex((c) => c && !c.deletedAt && ((link.token && c.cifDocToken === link.token)
        || (link.leadId && c.convertedFromLeadId === link.leadId)));
  if (at < 0 || list[at].cifSubmittedAt) return false;
  const old = list[at];
  const rec = list[at] = Object.assign({}, old);
  rec.cifSubmittedAt = sub.submittedAt || new Date().toISOString();
  rec.cifReceivedDate = String(rec.cifSubmittedAt).slice(0, 10);
  rec.cifSubmissionId = sub.id || '';
  putRows('clients', list, new Map([[rec.id, old]]));
  return true;
}
function applyIseqSubmissionToOwner(link, sub) {
  if (!link || !sub) return false;
  if (!/^ISEQ/.test(String(sub.type || ''))) return false;
  if (sub.score === undefined || sub.score === null) return false;
  const owner = link.recordModule === 'CMS' && link.recordId
    ? (() => { const list = storeList('clients');
               const rec = list.find((c) => c && c.id === link.recordId);
               return rec ? { record: rec, key: 'clients', list } : null; })()
    : planOwnerFor(link.leadId || sub.leadId);
  if (!owner) return false;
  const rec = owner.record;
  const when = sub.submittedAt || new Date().toISOString();
  // Only a newer answer moves it, so re-posting an old row cannot walk the
  // profile backwards.
  if (rec.iseqAnsweredAt && String(rec.iseqAnsweredAt) > String(when)) return false;
  rec.iseqScore = sub.score;
  rec.iseqMaxScore = sub.maxScore;
  rec.iseqCategory = sub.category;
  rec.iseqFormType = sub.type;
  rec.iseqProfileDate = String(when).slice(0, 10);
  rec.iseqAnsweredAt = when;
  putList(owner.key, owner.list);
  return true;
}
/* AN FQ RESULT IS WRITTEN ONTO THE LEAD HERE, as the ISEQ is: the page used
   to be the only writer, and a stale save from any tab could then wipe it —
   the adviser saw "Sent — not back yet" over a result that had come in.
   Only a newer answer moves it, so nothing newer is ever walked back. */
function applyFqSubmissionToLead(link, sub) {
  if (!sub || !/^FQ/.test(String(sub.type || ''))) return false;
  if (sub.score === undefined || sub.score === null) return false;
  const leadId = (link && link.leadId) || sub.leadId;
  if (!leadId) return false;
  const list = storeList('leads');
  const lead = list.find((l) => l && l.id === leadId);
  if (!lead) return false;
  const when = sub.submittedAt || new Date().toISOString();
  if (lead.fqAnsweredAt && String(lead.fqAnsweredAt) >= String(when) && lead.fqScore !== undefined && lead.fqScore !== null) return false;
  lead.fqScore = sub.score;
  if (sub.maxScore !== undefined) lead.fqMaxScore = sub.maxScore;
  if (sub.category) lead.fqCategory = sub.category;
  lead.fqPercent = Number(sub.maxScore) > 0 ? Math.round(Number(sub.score) / Number(sub.maxScore) * 100) : (lead.fqPercent || 0);
  if (sub.sections) lead.fqSections = sub.sections;
  lead.fqFormType = sub.type;
  lead.fqTestDate = String(when).slice(0, 10);
  lead.fqAnsweredAt = when;
  if (link && link.token && !lead.fqDocToken) { lead.fqDocToken = link.token; lead.fqSentAt = lead.fqSentAt || link.createdAt || when; }
  putList('leads', list);
  return true;
}
/* Once, at start: an FQ result, or the "sent" mark of an FQ link, that a
   stale save took off a lead is put back from what is on file — the
   submission and the link themselves were never touched. Blanks and older
   answers only. */
function repairFqOnLeads() {
  try {
    const links = storeList('docLinks');
    let fixed = 0;
    storeList('docSubmissions').filter((s) => s && /^FQ/.test(String(s.type || '')) && s.score !== undefined && s.score !== null)
      .sort((a, b) => String(a.submittedAt || '').localeCompare(String(b.submittedAt || '')))
      .forEach((s) => { const link = links.find((l) => l && l.token === s.token); if (applyFqSubmissionToLead(link || { leadId: s.leadId }, s)) fixed++; });
    const list = storeList('leads');
    let sent = 0;
    links.filter((l) => l && l.leadId && /^FQ/.test(String(l.type || '')))
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
      .forEach((l) => {
        const lead = list.find((x) => x && x.id === l.leadId);
        if (!lead || lead.fqDocToken) return;
        lead.fqDocToken = l.token; lead.fqSentAt = l.createdAt || ''; sent++;
      });
    if (sent) putList('leads', list);
    if (fixed || sent) { writeToDisk(); console.log('FQ repair: ' + fixed + ' result(s) and ' + sent + ' sent mark(s) put back on leads'); }
  } catch (e) { console.error('FQ repair failed', e); }
}

/* An input sheet coming back IS the answer of record, so the server writes it
   onto the lead or client itself rather than trusting the page to. The page
   still does its own half — the stage it moves, the notification it raises —
   but the answers no longer depend on that patch getting through. Only blanks
   are filled, so an adviser's later correction is never overwritten. */
function applyPlanSubmissionToOwner(link, sub) {
  if (!link || !sub || PLAN_FORM_TYPES.indexOf(link.type) < 0) return false;
  const answers = sub.answers && typeof sub.answers === 'object' ? sub.answers : null;
  if (!answers) return false;
  const owner = planOwnerFor(link.leadId);
  if (!owner) return false;
  const rec = owner.record;
  const blank = (v) => v === undefined || v === null || v === ''
    || (Array.isArray(v) && !v.length);
  rec.formData = rec.formData && typeof rec.formData === 'object' ? rec.formData : {};
  const held = Object.assign({}, rec.formData[link.type]);
  let filled = 0;
  Object.keys(answers).forEach((k) => {
    if (blank(answers[k])) return;
    if (!blank(held[k])) return;
    held[k] = answers[k];
    filled++;
  });
  rec.formData[link.type] = held;
  rec.planFormReturnedAt = sub.submittedAt || new Date().toISOString();
  // …and the round the answers were for is told it has them, which is what the
  // Prepare Plan step actually waits on. A sheet can come back before any round
  // exists — the adviser sent it straight from the Plan tab — so one is opened
  // here rather than letting the answers arrive with nowhere to belong.
  const rounds = Array.isArray(rec.planRounds) ? rec.planRounds : [];
  let round = rounds.length ? rounds[rounds.length - 1] : null;
  if (!round || round.clientDecision) {
    round = { n: rounds.length + 1, type: link.type, createdAt: new Date().toISOString() };
    rounds.push(round);
    rec.planRounds = rounds;
  }
  if (!round.type) round.type = link.type;
  if (!round.inputSubmittedAt) {
    round.inputSubmittedAt = rec.planFormReturnedAt;
    round.inputSubmittedBy = sub.submittedBy || 'Client';
  }
  putList(owner.key, owner.list);
  return filled > 0 || !!round;
}

// What a token is allowed to see and touch. Returns null when it means nothing.
/* A CIF TAKING LONG TO SUBMIT AND COME BACK (15-12-2026). Every request from a client's link — opening the
   form, each file, the submit — parsed six whole stores here (the 6 MB client list among them) to find one
   link and its records. They are looked up in the shared parse of each store now (storeRows, read only),
   and what is handed on is a copy of each record found, as a fresh parse used to give. */
function publicScope(token) {
  if (!token || typeof token !== 'string') return null;
  const s = publicScopeShared(token);
  if (!s) return null;
  const r = s.records;
  return Object.assign({}, s, { link: rowCopy(s.link),
    records: Object.fromEntries(Object.keys(r).map((k) => [k, rowCopy(r[k])])), owner: rowCopy(s.owner) });
}
function publicScopeShared(token) {
  const links = storeRows('docLinks');
  const clients = storeRows('clients');
  const leads = storeRows('leads');
  const reviews = storeRows('reviews');
  const recs = storeRows('recommendations');
  const team = storeRows('team');

  const link = links.find((l) => l && l.token === token);
  /* A copy deleted in the Forms module no longer opens (19-11-2026). */
  if (link && link.deletedAt) return null;
  if (link) {
    const lead = link.leadId ? leads.find((l) => l.id === link.leadId) : null;
    // A lead that converted while its link was out with the client is no longer
    // in LMS. The link still names it, so the client it became is found here —
    // otherwise their page would load empty and every write from it be refused.
    const converted = !lead && link.leadId
      ? clients.find((c) => c && (c.id === link.leadId || c.convertedFromLeadId === link.leadId))
      : null;
    const client = link.recordModule === 'CMS' ? clients.find((c) => c.id === link.recordId)
      : converted
      || (lead && lead.convertedToClientId ? clients.find((c) => c.id === lead.convertedToClientId) : null);
    const review = reviews.find((r) => r && (r.ctFormToken === token || (link.recordModule === 'RMS' && r.id === link.recordId))) || null;
    const rec = link.allocationId ? recs.find((r) => r.id === link.allocationId) : null;
    const reviewClient = review ? clients.find((c) => c.id === review.clientId) : null;
    const owner = (lead && lead.assignedTo) || (client && client.rmName) || (review && review.assignTo) || '';
    return {
      kind: 'doc', token, link,
      ids: new Set([link.token, lead && lead.id, client && client.id, review && review.id, rec && rec.id,
                    reviewClient && reviewClient.id].filter(Boolean)),
      records: { lead, client: client || reviewClient, review, rec },
      owner: team.find((t) => t.id === owner) || null,
    };
  }
  const client = clients.find((c) => c && c.supportToken === token);
  if (client) {
    // Their own tickets are theirs to add to — writing back on one they raised
    // last week is the ordinary case, not an escape from the link.
    const mine = storeRows('queries').filter((q) => q && q.clientId === client.id).map((q) => q.id);
    return {
      kind: 'support', token, link: null,
      ids: new Set([client.id].concat(mine)),
      records: { client },
      owner: team.find((t) => t.id === client.rmName) || null,
    };
  }
  return null;
}
// The addresses a page may write to: the person it belongs to, their adviser,
// and the firm itself. Not the world.
function publicMailTargets(scope) {
  const out = [];
  const r = scope.records || {};
  [r.lead, r.client, r.review].forEach((rec) => { if (rec && rec.email) out.push(rec.email); });
  if (scope.owner && scope.owner.email) out.push(scope.owner.email);
  const conn = connections.email || {};
  const from = (conn.config || {}).fromEmail || (conn.config || {}).username || '';
  if (from) out.push(from);
  const company = (storeValue('config', {}) || {}).company || {};
  if (company.email) out.push(company.email);
  return out;
}
// The slice of the store a public page is given. Lists the page needs whole
// (its own form templates, the firm's branding) come whole; lists about people
// are cut down to the one record the token names.
// The 7 Events sheet keeps the planner's own half on the record: the goal
// planning, the asset mapping and the execution plan, with the notes they
// wrote on each. The client's page needs the input form and nothing else, so
// the rest never leaves the building.
const SEVEN_EVENTS_INTERNAL = ['gp', 'map', 'mapMeta', 'exec', 'eaa'];
function scrubForClient(record) {
  const se = record && record.formData && record.formData.SEVENEVENTS;
  if (!se || typeof se !== 'object') return record;
  const copy = Object.assign({}, record);
  copy.formData = Object.assign({}, record.formData);
  const kept = {};
  Object.keys(se).forEach((k) => { if (!SEVEN_EVENTS_INTERNAL.includes(k)) kept[k] = se[k]; });
  copy.formData.SEVENEVENTS = kept;
  return copy;
}

// A public page holds part of a record, so what comes back is merged, not
// substituted — and `formData` is merged a level deeper, because each form's
// answers live under their own key and a page that only saw one of them must
// not be able to wipe the others. The planner's half of a 7 Events sheet is
// never sent out, so it is put back from what is on file.
/* A CLIENT'S PAGE MOVES A STAGE ONLY FROM THE STAGE IT IS AT (05-12-2026). Reported: a client the team
   had skipped on to Family Mapping went back to Documents Verification when they submitted the CIF they had
   opened earlier — their page's copy still read Awaiting CIF, it moved that copy, and this route took its
   stage and its whole stage history as they came, over the client's. The staff route has held stages since
   19-11 (a stage moves only from the stage it is at now); this route never did. Now:
   - a stage change stands only when the page names the stage it saw (__was) and that is the stage on file;
     a finished journey (Converted to RMS) is never reopened from here;
   - a history list (blueprintHistory, …History, history) is added to, never replaced: entries on file stay,
     and the page's new entries are appended — none for a stage move that was held.
   The rest of what the page sent (the client's answers, dates) is kept. */
/* A history entry's own id, when it has one: '' otherwise (entries without ids are matched whole). */
function histId(x) { return x && typeof x === 'object' && x.id !== undefined && x.id !== null && x.id !== '' ? String(x.id) : ''; }
function histIds(list) { const out = new Set((Array.isArray(list) ? list : []).map(histId)); out.delete(''); return out; }
const PUBLIC_HISTORY_FIELD = /(^history$|History$)/;
function publicStageGuard(key, stored, set, was) {
  const f = STAGE_FIELD[key];
  let held = false;
  if (f && Object.prototype.hasOwnProperty.call(set, f) && set[f] !== stored[f]) {
    const fin = FINAL_STAGE[key];
    const known = was && typeof was === 'object' && Object.prototype.hasOwnProperty.call(was, f);
    const knew = known ? (was[f] === null ? undefined : was[f]) : '\u0000unknown';
    if ((fin && stored[f] === fin) || knew !== stored[f]) { delete set[f]; held = true; }
  }
  Object.keys(set).forEach((k) => {
    if (!PUBLIC_HISTORY_FIELD.test(k) || !Array.isArray(set[k])) return;
    const mine = Array.isArray(stored[k]) ? stored[k] : [];
    const seen = new Set(mine.map((x) => JSON.stringify(x)));
    const extra = held && k === 'blueprintHistory' ? [] : set[k].filter((x) => !seen.has(JSON.stringify(x)));
    set[k] = mine.concat(extra);
  });
  return held ? (stored.id + ' stayed at ' + stored[f]) : '';
}
function mergeFromClient(stored, incoming) {
  const out = Object.assign({}, stored, incoming, { id: stored.id });
  if (incoming && (incoming.formData || stored.formData)) {
    out.formData = Object.assign({}, stored.formData || {}, incoming.formData || {});
    const se = out.formData.SEVENEVENTS, old = (stored.formData || {}).SEVENEVENTS;
    if (se && typeof se === 'object' && old && typeof old === 'object') {
      const kept = Object.assign({}, se);
      SEVEN_EVENTS_INTERNAL.forEach((k) => { if (old[k] !== undefined) kept[k] = old[k]; });
      out.formData.SEVENEVENTS = kept;
    }
  }
  return out;
}

function publicBundle(scope) {
  const only = (key, keep) => storeRows(key).filter(keep);      // the shared parse: only read and sent (15-12-2026)
  const r = scope.records || {};
  const ids = scope.ids;
  const mine = (x) => x && ids.has(x.id);
  const bundle = {
    docLinks: scope.link ? [scope.link] : [],
    docSubmissions: only('docSubmissions', (x) => x && x.token === scope.token),
    leads: [r.lead].filter(Boolean).map(scrubForClient),
    clients: [r.client].filter(Boolean).map(scrubForClient),
    reviews: [r.review].filter(Boolean),
    recommendations: [r.rec].filter(Boolean),
    // The adviser's name and address appear on what the client is sent; nothing
    // else about the team goes out.
    team: (scope.owner ? [scope.owner] : []).map((t) => ({ id: t.id, name: t.name, email: t.email, role: t.role })),
    config: storeValue('config', null),
    settings: storeValue('settings', {}),
    schemes: storeList('schemes'),
    amcs: storeList('amcs'),
    // The service tasks that belong to this record. A form coming back closes
    // the task that was chasing it, so the page has to see them — but only
    // their bones: what a colleague wrote on one is not the client's business.
    tasks: only('tasks', (x) => x && !x.deletedAt && (ids.has(x.leadId) || ids.has(x.clientId)))
      .map((t) => ({ id: t.id, taskType: t.taskType, leadId: t.leadId, clientId: t.clientId,
                     overallStatus: t.overallStatus, dueDate: t.dueDate })),
    transactions: [],
    // The business entry this lead's plan has already raised, so approving a
    // plan updates that row instead of writing a second one.
    businessEntries: only('businessEntries', (x) => x && !x.deletedAt && ids.has(x.leadId)),
    communications: [], auditLog: [], notifications: [],
    queries: [], queryReplies: [],
  };
  if (scope.kind === 'support' && r.client) {
    bundle.queries = only('queries', (x) => x && x.clientId === r.client.id && !x.deletedAt);
    const qids = new Set(bundle.queries.map((q) => q.id));
    // Internal notes are the team's, and stay the team's.
    bundle.queryReplies = only('queryReplies', (x) => x && qids.has(x.queryId) && !x.internal && !x.deletedAt);
  }
  void mine;
  return bundle;
}
// Rows a public page may add to, and records it may change. Anything else is
// refused by name rather than ignored, so a mistake here is loud.
const PUBLIC_APPEND_KEYS = ['docSubmissions', 'tasks', 'communications', 'auditLog', 'notifications',
  'queries', 'queryReplies', 'leads', 'transactions',
  // A client approving their plan raises the business entry from it.
  'businessEntries',
  /* …and the allocation the plan decided, which the Asset Allocation module
     is supposed to hold for every plan. It was being refused here and the
     refusal was swallowed by the page, so a plan approved on the client's
     own link left no allocation row behind — only one approved inside the
     CRM did. The row names the lead it belongs to, so it comes back into
     this link's reach for the updates that follow. */
  'recommendations'];
const PUBLIC_UPDATE_KEYS = ['docLinks', 'leads', 'clients', 'reviews', 'recommendations', 'queries',
  'tasks', 'transactions', 'businessEntries'];
// A row is this token's business if it IS one of its records, or if it hangs
// off one — the task chasing this form, the transaction from this allocation.
/* The fields that decide what a record is linked to and who owns it. A
   client's link may fill in their answers, but these only change inside the
   CRM: otherwise one link could point its own lead at somebody else's client
   record and read or rewrite it from then on. An unchanged value passes, so a
   page that sends its whole copy back is not refused. */
const PUBLIC_LOCKED_FIELDS = ['id', '_mt', 'token', 'supportToken', 'ctFormToken',
  'leadId', 'clientId', 'recordId', 'recordModule', 'reviewId', 'allocationId', 'queryId', 'refId',
  'convertedToClientId', 'convertedFromLeadId', 'userId', 'memberId',
  'assignedTo', 'assignTo', 'rmName', 'parentUserId', 'createdBy', 'ownerId', 'approverId',
  'deletedAt', 'deletedBy'];
function withoutLockedChanges(stored, incoming) {
  if (!incoming || typeof incoming !== 'object') return incoming;
  const out = Object.assign({}, incoming);
  PUBLIC_LOCKED_FIELDS.forEach((f) => {
    if (f in out && JSON.stringify(out[f]) !== JSON.stringify(stored[f])) delete out[f];
  });
  return out;
}
// The fields a new row from a public page may use to hang off a record.
const PUBLIC_LINK_FIELDS = ['leadId', 'clientId', 'recordId', 'reviewId', 'allocationId', 'queryId', 'refId',
  'convertedToClientId', 'convertedFromLeadId'];
/* A new row from a client's link is theirs only if everything it hangs off is
   this link's (or another row added in the same submission). A submission
   names the link it came back on; a notification goes to the adviser who owns
   the record, and nobody else. */
function appendProblem(key, row, scope, fresh) {
  const ok = (v) => scope.ids.has(v) || fresh.has(v);
  for (const f of PUBLIC_LINK_FIELDS) {
    if (row[f] && !ok(row[f])) return f;
  }
  if (key === 'docSubmissions' && row.token && row.token !== scope.token) {
    const link = storeList('docLinks').find((l) => l && l.token === row.token);
    if (!link || !(ok(link.leadId) || ok(link.recordId) || ok(link.allocationId))) return 'token';
  }
  if (key === 'notifications' && row.userId && !(scope.owner && scope.owner.id === row.userId)) return 'userId';
  return '';
}
function rowInScope(row, scope) {
  if (!row) return false;
  if (scope.ids.has(row.id)) return true;
  return ['leadId', 'clientId', 'recordId', 'reviewId', 'allocationId', 'queryId', 'refId']
    .some((k) => row[k] && scope.ids.has(row[k]));
}

// Serving the page IS the client opening the form, so that is where it is
// recorded — a link has no id of its own for the page to patch back, and this
// is the one place that always knows the form was actually looked at.
function noteLinkOpened(scope) {
  const link = scope && scope.link;
  if (!link || link.openedAt) return;
  const links = storeList('docLinks');
  const row = links.find((l) => l && l.token === link.token);
  if (!row || row.openedAt) return;
  row.openedAt = new Date().toISOString();
  row.history = (row.history || []).concat([{ at: row.openedAt, what: 'Opened by the client' }]);
  putList('docLinks', links);
  writeToDisk();
}

app.get('/api/public/bundle', (req, res) => {
  const scope = publicScope(String(req.query.token || ''));
  res.set('Cache-Control', 'no-store');
  if (!scope) return res.status(404).json({ ok: false, message: 'This link is not valid any more.' });
  noteLinkOpened(scope);
  // Whether a mail this page sends can actually go. The page cannot read the
  // connector itself — it only needs to know whether to promise anything.
  const conn = connections.email || {};
  const mail = {
    // The firm's own address is on the certificate this page may issue, so the
    // page is told it. It is the address mail already arrives from.
    from: ((conn.config || {}).fromEmail || (conn.config || {}).username || ''),
    ready: !!(conn.enabled && conn.status === 'Connected' && ((conn.config || {}).fromEmail || (conn.config || {}).username)),
    message: !conn.config || !(conn.config || {}).host ? 'No email connector is set up yet.'
      : !conn.enabled ? 'The email connector is switched off.'
      : conn.status !== 'Connected' ? 'The email connector has not passed a connection test.' : '',
  };
  res.json({ ok: true, kind: scope.kind, store: publicBundle(scope), mail });
});

// What the page did: rows added, and records changed. Every id is checked
// against the token's own scope before anything is written.
/* Who owns the record a client link belongs to, and a line in their bell
   when the client sends something back. Written here, on the server, so one
   submission makes one notification however many CRM tabs happen to be
   open — and so it exists at all when none is. */
function ownerOfLinkRecord(link) {
  if (!link) return null;
  if (link.leadId) {
    const lead = storeRowById('leads', link.leadId);
    return lead ? { userId: lead.assignedTo, name: ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim(), view: 'lms', arg: lead.id } : null;
  }
  if (link.recordModule === 'CMS' && link.recordId) {
    const c = storeRowById('clients', link.recordId);
    return c ? { userId: c.rmName, name: c.cmsName || '', view: 'cms', arg: c.id } : null;
  }
  if (link.recordModule === 'RMS' && link.recordId) {
    const r = storeRowById('reviews', link.recordId);
    const c = r ? storeRowById('clients', r.clientId) : null;
    return r ? { userId: (c && c.rmName) || r.assignedTo, name: (c && c.cmsName) || '', view: 'rms', arg: r.id } : null;
  }
  return null;
}
function notifyOwnerOfSubmission(link, row) {
  const owner = ownerOfLinkRecord(link);
  if (!owner || !owner.userId) return;
  // The link carries the form's own name; a link minted before it did falls
  // back to its type, tidied rather than printed raw.
  const what = (link.formName || String(link.type || 'form').replace(/_/g, ' ')).toString()
    .replace(/Goal Based Planning/g, 'Goal Based Investment'); // renamed; older links carry the old name
  /* added to the end of the store like the reminders' (notifyInApp), not by reading and rewriting all of it
     with every row compared — that was half of a CIF submit's time (15-12-2026) */
  notifyInApp(owner.userId, {
    id: 'NTF-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4),
    at: new Date().toISOString(), userId: owner.userId,
    title: what + ' submitted' + (owner.name ? ' by ' + owner.name : ''),
    body: 'It came back at ' + new Date().toLocaleString('en-IN') + ' and is on the record now.',
    view: owner.view, arg: owner.arg, kind: 'submission', by: 'Client', _mt: nextMt(),
  });
}
app.post('/api/public/patch', (req, res) => {
  const scope = publicScope(String(req.query.token || ''));
  res.set('Cache-Control', 'no-store');
  if (!scope) return res.status(404).json({ ok: false, message: 'This link is not valid any more.' });
  const body = req.body || {};
  const appends = body.appends || {}, updates = body.updates || {};
  const refused = [];

  /* What a client's own link posts arrives from outside. The page checks
     a mobile, an email and a PAN as they are typed; this is the check
     that cannot be skipped by posting straight at the endpoint. Nothing
     is stored unless it passes, so a refused submission leaves the record
     exactly as it was.

     Only what the client is actually entering is checked — the rows they
     are adding, which is where their answers arrive. An update carries a
     whole record forward, including fields filled in long before these
     rules existed; refusing those would mean a lead with one bad PAN on
     file could never be written to again, which is not a validation rule
     but a lockout. Those fields reach the record through the answers
     above, and the answers are checked. */
  const wrong = validateSubmitted(appends);
  if (wrong.length) {
    return res.status(400).json({ ok: false, invalid: wrong,
      message: wrong.length === 1 ? wrong[0].message
        : 'Some of what was sent is not valid: ' + wrong.map((w) => w.message).join(' ') });
  }

  /* A CONSENT IS ANSWERED ONLY ON THE PLAN'S CURRENT LINK, WHILE IT IS WITH THE CLIENT (07-12-2026).
     The adviser may take a plan back from the client to change it, and send the changed plan on a fresh
     link; that loop runs until the client approves. A page still open on the old link must not approve
     (or query) a plan that is being changed underneath it, or one that has gone out again on a newer
     link — so an answer (an ALLOC submission, or the plan's status moving) is taken only when the plan
     on file is "Sent to Client" and its link (clientLinkToken) is this one. Nothing is written otherwise. */
  const recsNow = storeList('recommendations');
  const stale = (rec) => rec && (rec.status !== 'Sent to Client' || (rec.clientLinkToken && rec.clientLinkToken !== scope.token));
  const revising = [];
  (Array.isArray(appends.docSubmissions) ? appends.docSubmissions : []).forEach((row) => {
    if (!row || row.type !== 'ALLOC' || !row.allocationId) return;
    const rec = recsNow.find((x) => x && x.id === row.allocationId);
    if (stale(rec)) revising.push(rec.id);
  });
  Object.entries((updates && updates.recommendations) || {}).forEach(([id, row]) => {
    const rec = recsNow.find((x) => x && x.id === id);
    if (!rec || !row) return;
    const set = row.__set && typeof row.__set === 'object' ? row.__set : row;
    if (Object.prototype.hasOwnProperty.call(set, 'status') && set.status !== rec.status && stale(rec)) revising.push(rec.id);
  });
  if (revising.length) {
    return res.status(409).json({ ok: false, revising: Array.from(new Set(revising)),
      message: 'Your relationship manager is revising this plan, so it cannot be answered here any more. You will receive the updated plan on a new link.' });
  }

  // Rows this submission creates, which its other rows may hang off.
  const fresh = new Set();
  for (const [key, rows] of Object.entries(appends)) {
    if (!PUBLIC_APPEND_KEYS.includes(key) || !Array.isArray(rows)) continue;
    const have = new Set(storeList(key).map((x) => x && x.id));
    rows.forEach((row) => { if (row && row.id && !have.has(row.id)) fresh.add(row.id); });
  }
  for (const [key, rows] of Object.entries(appends)) {
    if (!PUBLIC_APPEND_KEYS.includes(key)) { refused.push('add to ' + key); continue; }
    if (!Array.isArray(rows) || !rows.length) continue;
    const bad = rows.map((row) => row && typeof row === 'object' ? appendProblem(key, row, scope, fresh) : '')
      .filter(Boolean);
    if (bad.length) { refused.push('add to ' + key + ' (' + bad[0] + ')'); appends[key] = []; continue; }
    const list = storeRows(key).slice();         // shared rows: only added to here (15-12-2026)
    const have = new Set(list.map((x) => x && x.id));
    const added = new Map();
    rows.forEach((row) => {
      if (!row || typeof row !== 'object' || !row.id || have.has(row.id)) return;
      list.push(row);
      have.add(row.id);
      added.set(row.id, null);
      // A row this page just created belongs to it, so it may amend it again.
      scope.ids.add(row.id);
    });
    if (added.size) putRows(key, list, added);
    // A form coming back is the link's own history — recorded here because the
    // page cannot patch a link row (it has a token, not an id).
    if (key === 'docSubmissions') {
      /* the shared rows, each link changed here replaced by a copy first (15-12-2026) */
      const links = storeRows('docLinks').slice();
      const ownLinks = new Set();
      let touched = false;
      const linkOlds = new Map();
      rows.forEach((row) => {
        if (!row || !row.token) return;
        const li = links.findIndex((l) => l && l.token === row.token);
        if (li < 0) return;
        if (!ownLinks.has(links[li])) { links[li] = rowCopy(links[li]); ownLinks.add(links[li]); }
        const link = links[li];
        if (link.id && !linkOlds.has(link.id)) linkOlds.set(link.id, rowCopy(link));
        const again = !!link.submittedAt;
        // An FQ link goes out before the client has said which age bracket
        // they are in, so what came back names the assessment they actually
        // answered. The link becomes that one — otherwise its own module
        // would file it under the bracket it happened to boot on.
        if (link.fqPick && row.type && row.type !== link.type) link.type = row.type;
        link.status = 'Submitted';
        link.submittedAt = row.submittedAt || new Date().toISOString();
        link.submittedBy = row.submittedBy || 'Client';
        link.history = (link.history || []).concat([{ at: link.submittedAt,
          what: again ? 'Re-submitted' : 'Submitted', note: row.submittedVia || '' }]);
        touched = true;
      });
      if (touched) { if (linkOlds.size && Array.from(linkOlds.keys()).every(Boolean)) putRows('docLinks', links, linkOlds); else putList('docLinks', links); }
      // …and whoever owns that record is told, so a submission that lands
      // while nobody is looking at the right screen is still waiting for
      // them when they come back to it. (Before the record is marked below, 15-12-2026: the owner is the
      // same either way, and it is then found in the client list as already parsed, not parsed again.)
      rows.forEach((row) => {
        if (!row || !row.token) return;
        const link = links.find((l) => l && l.token === row.token);
        if (link) notifyOwnerOfSubmission(link, row);
      });
      // An input sheet is the one submission that has to change the record it
      // came from, so it is applied here rather than left to the page.
      rows.forEach((row) => {
        if (!row || !row.token) return;
        const link = links.find((l) => l && l.token === row.token);
        if (link) applyPlanSubmissionToOwner(link, row);
        // …and an ISEQ, whichever link it came back on. A submission whose
        // link has gone still names its lead, so it is applied from the row.
        if (link) applyIseqSubmissionToOwner(link, row);
        if (link) applyCifSubmissionToOwner(link, row);
        else if (row.leadId && scope.ids.has(row.leadId)) applyIseqSubmissionToOwner({ leadId: row.leadId }, row);
        applyFqSubmissionToLead(link || { leadId: row.leadId }, row);
      });
    }
  }
  for (const [key, byId] of Object.entries(updates)) {
    if (!PUBLIC_UPDATE_KEYS.includes(key)) { refused.push('change ' + key); continue; }
    const list = storeRows(key).slice();         // shared rows: each one changed is replaced by a merged copy below
    let touched = false;
    const olds = new Map();
    for (const [id, row] of Object.entries(byId || {})) {
      const idx = list.findIndex((x) => x && x.id === id);
      if (idx < 0) { refused.push(key + '/' + id); continue; }
      if (!scope.ids.has(id) && !rowInScope(list[idx], scope)) { refused.push(key + '/' + id); continue; }
      if (!olds.has(id)) olds.set(id, rowCopy(list[idx]));
      // Merge rather than replace: the page only ever held part of the store,
      // and must not be able to blank a field it never saw. A page sends only
      // the fields it changed (__set / __unset); an older page sent its whole
      // copy, which is still merged as it always was.
      if (row && row.__set && typeof row.__set === 'object') {
        const set = withoutLockedChanges(list[idx], row.__set); delete set.id; delete set._mt;
        const heldWhy = publicStageGuard(key, list[idx], set, row.__was);
        if (heldWhy) console.log('[public] stage held — ' + key + ' ' + heldWhy + ' (the page had an older copy)');
        const next = mergeFromClient(list[idx], set);
        (Array.isArray(row.__unset) ? row.__unset : []).forEach((f) => {
          if (f !== 'formData' && !PUBLIC_LOCKED_FIELDS.includes(f)) delete next[f]; });
        list[idx] = next;
      } else {
        /* an older page sends its whole copy: the same hold — it names no stage it saw, so it moves none */
        const whole = Object.assign({}, row); delete whole.__was;
        publicStageGuard(key, list[idx], whole, null);
        list[idx] = mergeFromClient(list[idx], withoutLockedChanges(list[idx], whole));
      }
      touched = true;
    }
    if (touched) putRows(key, list, olds);
  }
  writeToDisk();
  if (refused.length) return res.status(403).json({ ok: false, message: 'Outside this link: ' + refused.join(', ') });
  res.json({ ok: true });
});

/* =====================================================================
   THE APPROVAL TRAIL

   Every approval in the CRM — the reporting manager signing a plan off,
   and the client saying yes to it — is written here rather than only onto
   the record it decided. The browser cannot be trusted with the address it
   came from, so the address, the time and (for a signed-in approver) the
   account are stamped by the server; everything else is what the approver
   actually said.

   Two ways in, because there are two kinds of approver: one for somebody
   signed into the CRM, one for the client on their own document link. Both
   append to the same list, so the trail reads as one.
   ===================================================================== */
function callerIp(req) {
  const raw = (req.ip || (req.connection && req.connection.remoteAddress) || '').toString();
  // ::ffff:203.0.113.9 is an IPv4 address wearing an IPv6 coat. Written plainly.
  return raw.replace(/^::ffff:/, '') || 'unknown';
}
function recordApproval(req, fields) {
  const list = storeList('approvals');
  const row = Object.assign({}, fields, {
    id: fields.id || ('APR-' + Math.random().toString(36).slice(2, 10).toUpperCase()),
    at: new Date().toISOString(),
    ip: callerIp(req),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
  });
  list.push(row);
  putList('approvals', list);
  writeToDisk();
  return row;
}
// An approval given by somebody signed into the CRM: a reporting manager, an
// admin. The account is taken from the session, not from the body.
app.post('/api/approvals', checkApiKey, (req, res) => {
  const b = req.body || {};
  const user = signedInUser(req);
  res.set('Cache-Control', 'no-store');
  if (!b.decision) return res.status(400).json({ ok: false, message: 'decision is required' });
  const row = recordApproval(req, {
    module: String(b.module || 'LMS'),
    recordId: String(b.recordId || ''),
    leadId: b.leadId || null,
    clientId: b.clientId || null,
    subject: String(b.subject || ''),
    kind: String(b.kind || 'Plan'),
    planRound: b.planRound === undefined ? null : b.planRound,
    planType: String(b.planType || ''),
    planVersionLabel: String(b.planVersionLabel || ''),
    ref: String(b.ref || ''),
    approverType: 'Internal',
    approverName: String(b.approverName || (user && user.email) || ''),
    approverId: String(b.approverId || ''),
    account: (user && user.email) || '',
    decision: String(b.decision),
    remarks: String(b.remarks || ''),
    via: 'CRM',
  });
  res.json({ ok: true, approval: row });
});
// An approval given by the person the document was sent to. The link is the
// authority: whatever it is scoped to is what the approval may name.
/* CIF DOCUMENTS UPLOADED FROM THE CLIENT'S OWN LINK (05-12-2026). The CIF's document checklist
   (PAN card, Aadhaar, cancelled cheque…) used to be tick-boxes only; each line now takes the file
   itself, optionally. The page holds no API key, so the file comes here: the token must open a
   client page (a CIF/doc link), only an image or a PDF of up to 10 MB is taken, and a link may store
   at most CIF_FILE_MAX_PER_LINK files. The file is a key of its own (cifFile.<id>, like a ticket's
   queryFile.<id>); the form's answers carry only its id, name and size, under
   "<checklist key>_files", and staff open it from the record. */
const CIF_FILE_MAX_BYTES = 10 * 1024 * 1024;
const CIF_FILE_MAX_PER_LINK = 60;
const CIF_FILE_TYPES = /^(image\/(png|jpe?g|webp|gif|heic|heif)|application\/pdf)$/i;
function cifFileCheck(body) {
  const name = String((body && body.name) || '').replace(/[\\/\u0000-\u001f]/g, '').slice(0, 160);
  const type = String((body && body.type) || '').toLowerCase();
  const m = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(String((body && body.dataUrl) || ''));
  if (!name) return { error: 'The file has no name.' };
  if (!m || !CIF_FILE_TYPES.test(m[1]) || (type && !CIF_FILE_TYPES.test(type))) return { error: 'Only a photo (JPG, PNG) or a PDF can be uploaded.' };
  const bytes = Math.floor(m[2].replace(/\s/g, '').length * 3 / 4);
  if (bytes > CIF_FILE_MAX_BYTES) return { error: 'That file is larger than 10 MB. Please upload a smaller copy.' };
  return { name, type: m[1].toLowerCase(), size: bytes, dataUrl: 'data:' + m[1] + ';base64,' + m[2].replace(/\s/g, '') };
}
app.post('/api/public/file', (req, res) => {
  const scope = publicScope(String(req.query.token || ''));
  res.set('Cache-Control', 'no-store');
  if (!scope || scope.kind !== 'doc') return res.status(404).json({ ok: false, message: 'This link is not valid any more.' });
  const f = cifFileCheck(req.body || {});
  if (f.error) return res.status(400).json({ ok: false, message: f.error });
  // The token is written first in each file's JSON, so a link's files are counted without parsing them.
  const head = '{"token":' + JSON.stringify(scope.token) + ',';
  const mine = Object.keys(store).filter((k) => k.startsWith('cifFile.') && String(store[k]).startsWith(head)).length;
  if (mine >= CIF_FILE_MAX_PER_LINK) return res.status(429).json({ ok: false, message: 'This link has had as many files as it can take. Please send the rest to your adviser.' });
  /* 08-12-2026: the file goes to the firm's OneDrive, in the client's own folder (client-docs-server.js);
     BOSS keeps only its note. */
  clientDocs.publicUpload(scope, req.body || {}).then((r) => res.status(r.status).json(r.json),
    (e) => res.status(500).json({ ok: false, message: 'The file could not be stored just now. Please try again.' }));
});

app.post('/api/public/approval', (req, res) => {
  const token = String(req.query.token || '');
  const scope = publicScope(token);
  res.set('Cache-Control', 'no-store');
  if (!scope) return res.status(404).json({ ok: false, message: 'This link is not valid any more.' });
  const b = req.body || {};
  if (!b.decision) return res.status(400).json({ ok: false, message: 'decision is required' });
  const links = storeList('docLinks');
  const link = links.find((l) => l && l.token === token) || {};
  const row = recordApproval(req, {
    module: link.recordModule || 'LMS',
    recordId: link.leadId || link.recordId || '',
    leadId: link.leadId || null,
    clientId: link.recordModule === 'CMS' ? link.recordId : null,
    subject: String(b.subject || ''),
    kind: String(b.kind || 'Plan'),
    planRound: link.planRound === undefined ? (b.planRound === undefined ? null : b.planRound) : link.planRound,
    planType: String(b.planType || link.type || ''),
    planVersionLabel: String(b.planVersionLabel || ''),
    // What exactly was approved, when a record can hold more than one thing
    // that gets approved: an asset allocation carries its own reference.
    ref: String(b.ref || link.allocationId || ''),
    approverType: 'External',
    approverName: String(b.approverName || ''),
    approverId: '',
    account: '',
    decision: String(b.decision),
    remarks: String(b.remarks || ''),
    via: 'Client link',
    token,
  });
  res.json({ ok: true, approval: row });
});

// The mails a client's own page sends: their score card, their copy of a form,
// the note that tells their adviser they have answered.
/* A client's link may send the handful of letters its own flow sends (a
   copy of what they submitted, the adviser told). It is not a mail server:
   a link that keeps sending is told to wait. */
const publicMailHits = new Map();
function publicMailThrottled(token) {
  const now = Date.now();
  const hits = (publicMailHits.get(token) || []).filter((t) => now - t < 60 * 60 * 1000);
  hits.push(now);
  publicMailHits.set(token, hits);
  if (publicMailHits.size > 5000) publicMailHits.clear();
  return hits.length > 20;
}
app.post('/api/public/mail', (req, res) => {
  const scope = publicScope(String(req.query.token || ''));
  res.set('Cache-Control', 'no-store');
  if (!scope) return res.status(404).json({ ok: false, message: 'This link is not valid any more.' });
  if (publicMailThrottled(scope.token)) return res.status(429).json({ ok: false, message: 'Too many letters from this link. Try again in an hour.' });
  sendMailRequest(req.body || {}, res, publicMailTargets(scope));
});

/* =====================================================================
   WEBSITE FQ LEADS — the public "Know Your FQ Score" test on the
   Finowise website.

   The website posts twice for one test, both with the test's attemptId:
     step "details"  when the client gives name + mobile to see the result:
                     the lead is stored at once, "no call time chosen yet";
     step "call"     when they fill "When suits you?" (Select Preferred Time
                     with 1-3 times, or Any Time): the same lead (found by the
                     attemptId) gets the call request, the RM's task and a
                     notification. If the details post never arrived, this
                     one creates the lead.
   A post with no step (older cached pages) is a "call" post. Same mobile and
   same name: the client's existing lead is updated with the new test. Same
   mobile, different name: a new lead that names the earlier one(s). A repeat
   post of the same step (the website retries on a network error) adds nothing.

   Where it lands:
     branch  the client's city, matched (ignoring case) against the
             branches in Settings › Branches, or against an explicit
             city → branch table in config.websiteLeadCityBranches
             ({"Navi Mumbai":"Mumbai", ...}). A city that matches neither
             goes to config.websiteLeadDefaultBranch, or no branch.
     RM      an active team member in that branch whose role or
             designation reads as a Relationship Manager; of those, the
             one holding the fewest open leads. No RM in the branch → the
             lead is left unassigned and shows in the branch's
             "unowned leads" count.

   The browser posting here is a stranger, so: the origin is checked
   against WEBSITE_LEAD_ORIGINS (comma-separated; unset = any origin),
   every field is trimmed and bounded, and one address may post only a
   handful of times a minute.
   ===================================================================== */
const WEBSITE_LEAD_ORIGINS = String(process.env.WEBSITE_LEAD_ORIGINS || '')
  .split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
const websiteLeadHits = new Map();
function websiteLeadCors(req, res) {
  const origin = String(req.headers.origin || '').replace(/\/+$/, '');
  const allowed = !WEBSITE_LEAD_ORIGINS.length || (origin && WEBSITE_LEAD_ORIGINS.includes(origin));
  if (origin && allowed) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.set('Access-Control-Max-Age', '600');
  }
  return allowed;
}
function websiteLeadThrottled(req) {
  const ip = callerIp(req), now = Date.now();
  const hits = (websiteLeadHits.get(ip) || []).filter((t) => now - t < 60 * 1000);
  hits.push(now);
  websiteLeadHits.set(ip, hits);
  if (websiteLeadHits.size > 5000) websiteLeadHits.clear();
  return hits.length > 6;
}
function wlText(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 120); }
function websiteLeadBranch(city) {
  const cfg = storeValue('config', {}) || {};
  const c = wlText(city).toLowerCase();
  const branches = Array.isArray(cfg.branches) ? cfg.branches : [];
  if (c) {
    const map = cfg.websiteLeadCityBranches && typeof cfg.websiteLeadCityBranches === 'object' ? cfg.websiteLeadCityBranches : {};
    const mapped = Object.keys(map).find((k) => k.trim().toLowerCase() === c);
    if (mapped && map[mapped]) return String(map[mapped]);
    const same = branches.find((b) => String(b).trim().toLowerCase() === c);
    if (same) return same;
  }
  return cfg.websiteLeadDefaultBranch ? String(cfg.websiteLeadDefaultBranch) : '';
}
const WEBSITE_RM_RE = /relationship|\brm\b|wealth manager|advis[eo]r/i;
function websiteLeadRm(branch, leads) {
  if (!branch) return '';
  const b = branch.toLowerCase();
  const rms = storeList('team').filter((t) => t && t.id && !t.deletedAt
    && !/inactive|left|disabled|deactivated/i.test(String(t.status || 'Active'))
    && String(t.branch || '').trim().toLowerCase() === b
    && WEBSITE_RM_RE.test(String(t.role || '') + ' ' + String(t.designation || '')));
  if (!rms.length) return '';
  const open = (id) => leads.filter((l) => l && l.assignedTo === id && !l.deletedAt && !l.convertedToClientId).length;
  rms.sort((x, y) => open(x.id) - open(y.id) || String(x.id).localeCompare(String(y.id)));
  return rms[0].id;
}
function websiteLeadId() {
  return 'LMS-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4);
}

/* A REFERRAL CODE THAT IS A PARTNER'S CODE (04-12-2026).
   The website's FQ test asks for an optional Referral Code. When it is the
   partner code of a live partner on file (Partner Onboarding: the current
   code, or one they held before), the lead is that partner's: it carries
   partnerPobId — which is what puts it in the partner's own LMS on
   partner.freedomlifex.in (partner-access.js, POB_FIELDS) — and the partner's
   sign-in is told. Codes are compared ignoring case and spaces. A code that
   matches nobody, or a partner who is inactive or suspended, maps nothing:
   the code is kept on the lead as typed. */
function wlCodeKey(v) { return String(v == null ? '' : v).replace(/\s+/g, '').toUpperCase(); }
function websiteLeadPartner(code) {
  const k = wlCodeKey(code);
  if (!k) return null;
  let pobs;
  try { pobs = JSON.parse(store.pjOnboarding || '[]'); } catch (e) { return null; }
  if (!Array.isArray(pobs)) return null;
  const team = storeList('team').filter((t) => t && t.id && !t.deletedAt);
  const live = pobs.filter((r) => r && r.id && !r.deletedAt);
  const hit = live.find((r) => wlCodeKey(r.partnerCode) === k)
    || live.find((r) => (Array.isArray(r.otherCodes) ? r.otherCodes : []).some((c) => wlCodeKey(c) === k));
  if (!hit) return null;
  const member = team.find((t) => t.partnerPobId === hit.id)
    || (hit.sharedLoginOf ? team.find((t) => t.id === hit.sharedLoginOf) : null);
  /* The partner's own status decides (07-12-2026), not their sign-in: an
     Inactive or demapped partner's code no longer takes referrals; a
     Dormant one's still does. */
  if (hit.operationalStatus === 'Inactive' || hit.operationalStatus === 'Demap') return null;
  const name = String(hit.name || hit.fullName || [hit.firstName, hit.lastName].filter(Boolean).join(' ') || (member && member.name) || '').trim();
  return { pobId: hit.id, code: String(hit.partnerCode || code), name, memberId: member ? member.id : '' };
}

app.options('/api/public/website-lead', (req, res) => {
  if (!websiteLeadCors(req, res)) return res.status(403).end();
  res.status(204).end();
});
/* One preferred call time from the website, as YYYY-MM-DDTHH:MM in India
   time, or what was sent (so it is refused with the usual message) when it
   is no time at all. */
function wlSlot(v) {
  let t = String(v === undefined || v === null ? '' : v).trim();
  if (!t) return '';
  const ist = (d) => {
    if (isNaN(d)) return '';
    const x = new Date(d.getTime() + 330 * 60000);
    return x.toISOString().slice(0, 16);
  };
  const ampm = (h, m, ap) => { h = Number(h) % 12; if (/p/i.test(ap)) h += 12; return String(h).padStart(2, '0') + ':' + m; };
  // An ISO time with a zone: the instant it names, said in India time.
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(t)) return ist(new Date(t.replace(' ', 'T')));
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(am|pm)?$/i.exec(t);
  if (!m) {
    const d = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})[T ,]+(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(t);
    if (d) m = [d[0], d[3], d[2], d[1], d[4], d[5], d[6]];
  }
  if (!m) return t;
  const hhmm = m[6] ? ampm(m[4], m[5], m[6]) : String(m[4]).padStart(2, '0') + ':' + m[5];
  return m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0') + 'T' + hhmm;
}
app.post('/api/public/website-lead', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!websiteLeadCors(req, res)) return res.status(403).json({ ok: false, message: 'This website is not allowed to send leads.' });
  if (websiteLeadThrottled(req)) return res.status(429).json({ ok: false, message: 'Too many requests. Please try again in a minute.' });
  const b = req.body || {};
  /* Every completed test is kept as a result (websiteFqResults), whether or
     not the visitor asks to talk. Only a visitor who consents (consent:
     true) becomes a lead with a meeting request; one who does not is a
     result on its own — their contact details only if the website sent
     them — and nobody is asked to call them. */
  /* The website's two steps: "details" (to see the result) and "call"
     (consent to connect). Without consent it is a result only, as before. */
  const step = String(b.step || '') === 'details' || b.consent !== true ? 'details' : 'call';
  const consent = step === 'call';

  const name = wlText(b.name, 80);
  const digits = String(b.mobile || '').replace(/\D/g, '');
  const mobile = digits.slice(-10);
  const email = wlText(b.email, 120);
  const city = wlText(b.city, 60);
  const referralCode = wlCodeKey(wlText(b.referralCode, 40));
  const partner = websiteLeadPartner(referralCode);
  const referralName = partner ? (partner.name || partner.code) : wlText(b.referralName, 80);
  const occupation = wlText(b.occupation, 60);
  const wrong = [];
  if (consent || name) { if (name.length < 2) wrong.push('Please enter your full name.'); }
  if (consent || digits) { if (!/^[6-9]\d{9}$/.test(mobile)) wrong.push('Please enter a valid 10-digit mobile number.'); }
  if (email && !ADDRESS_RE.test(email)) wrong.push('Please enter a valid email.');
  if (consent && !city) wrong.push('Please enter your city.');

  const fq = b.fq && typeof b.fq === 'object' ? b.fq : {};
  const score = Number(fq.score);
  if (!Number.isFinite(score) || score < 0 || score > 100) wrong.push('The FQ score is missing.');
  const answers = (Array.isArray(fq.answers) ? fq.answers : []).slice(0, 50).map((a, i) => ({
    no: i + 1,
    pillar: wlText(a && a.pillar, 40),
    question: wlText(a && a.question, 300),
    answer: wlText(a && a.answer, 300),
    option: wlText(a && a.option, 2),
    points: Number.isFinite(Number(a && a.points)) ? Number(a.points) : null,
  }));
  if (!answers.length) wrong.push('The FQ answers are missing.');
  /* Up to three times the client would like to be called, as the LMS's own
     FQ page takes them: "YYYY-MM-DDTHH:MM" in India time. None is fine —
     they would rather the RM offered one. */
  /* The website may send a time in more than one shape: "2026-11-25T10:30",
     with seconds, with a space, as an ISO time with a zone ("…Z" — turned
     into India time), day first ("25-11-2026 10:30" or "25/11/2026"), or on
     the 12-hour clock ("10:30 AM"). All of them are read as the same
     YYYY-MM-DDTHH:MM in India time; one that is none of these is refused
     as before. A single time sent as a string, or as slot1/slot2/slot3,
     counts too. */
  const rawSlots = Array.isArray(b.slots) ? b.slots
    : (typeof b.slots === 'string' && b.slots.trim() ? b.slots.split(/[,;|]/)
      : [b.slot1, b.slot2, b.slot3, b.preferredTime, b.callTime].filter((x) => x !== undefined && x !== null && String(x).trim()));
  const slots = [];
  rawSlots.slice(0, 10).forEach((v) => {
    const t = wlSlot(v);
    if (t && !slots.includes(t)) slots.push(t);
  });
  /* The client chooses "Select Preferred Time" (1-3 times) or "Any Time".
     The choice is kept on the lead as said, never left blank, and no time is
     made up for an Any Time request. (Older pages send no choice: times
     given = Preferred Time, none = Any Time.) */
  const prefRaw = String(b.timePreference || b.callPreference || '').toLowerCase().replace(/[^a-z]/g, '');
  const timePreference = step === 'details' ? 'Not chosen yet'
    : /^any(time)?$/.test(prefRaw) ? 'Any Time'
    : /preferred|select|specific/.test(prefRaw) ? 'Preferred Time' : (slots.length ? 'Preferred Time' : 'Any Time');
  if (timePreference !== 'Preferred Time') slots.length = 0;
  else if (!slots.length) wrong.push('Please give at least one preferred time, or choose Any Time.');
  const note = wlText(b.note, 500);
  if (slots.length > 3) wrong.push('Please give at most 3 times.');
  if (slots.some((t) => !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(t) || isNaN(new Date(t + ':00+05:30'))))
    wrong.push('One of the times is not a complete date and time.');
  else if (slots.some((t) => new Date(t + ':00+05:30').getTime() <= Date.now()))
    wrong.push('One of the times has already passed. Please pick times still to come.');
  if (wrong.length) return res.status(400).json({ ok: false, message: wrong.join(' ') });
  const slotText = (t) => new Date(t + ':00+05:30').toLocaleString('en-IN', { timeZone: 'Asia/Kolkata',
    weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const timesLine = timePreference === 'Preferred Time' ? 'Preferred time' + (slots.length > 1 ? 's' : '') + ': ' + slots.map(slotText).join(' · ')
    : timePreference === 'Any Time' ? 'Call time: Any Time — call them whenever it suits.'
    : 'No call time chosen yet.';

  // The website asks the BOSS assessment itself (one bank per age group), so
  // the result is stored in the same fields an FQ link fills: points of the
  // maximum, the percentage the client was shown, the category and the
  // index-wise breakdown.
  const FQ_STAGE_KEYS = ['FQ_YOUNG', 'FQ_YOUNGMARRIED', 'FQ_MARRIEDCHILD', 'FQ_GOLDEN'];
  const stageKey = FQ_STAGE_KEYS.includes(String(fq.stage || '')) ? String(fq.stage) : '';
  const points = Number(fq.points), maxPoints = Number(fq.max);
  const hasPoints = Number.isFinite(points) && Number.isFinite(maxPoints) && maxPoints > 0 && points >= 0 && points <= maxPoints;
  const sections = (Array.isArray(fq.sections) ? fq.sections : []).slice(0, 10)
    .map((x) => ({ name: wlText(x && x.name, 40), score: Number(x && x.score), max: Number(x && x.max) }))
    .filter((x) => x.name && Number.isFinite(x.score) && Number.isFinite(x.max) && x.max > 0);
  const pillars = {};
  Object.entries(fq.pillars && typeof fq.pillars === 'object' ? fq.pillars : {}).slice(0, 10)
    .forEach(([k, v]) => { if (Number.isFinite(Number(v))) pillars[wlText(k, 40)] = Number(v); });
  const now = new Date().toISOString();
  const completed = new Date(fq.completedAt);
  const fqTest = {
    score, band: wlText(fq.band, 40), pillars, answers,
    stage: stageKey, stageLabel: wlText(fq.stageLabel, 40),
    points: hasPoints ? points : null, maxPoints: hasPoints ? maxPoints : null, sections,
    completedAt: isNaN(completed) ? now : completed.toISOString(),
    receivedAt: now, consentToConnect: step === 'call', consentAt: step === 'call' ? now : null,
    referralName, referralCode, partnerPobId: partner ? partner.pobId : '', occupation, city, timePreference,
    callSlots: step === 'call' ? slots.slice() : [], callNote: step === 'call' ? note : '',
  };
  // The result itself, kept whatever the visitor chose.
  const resultRow = {
    id: 'WFQ-' + crypto.randomBytes(6).toString('hex').toUpperCase(),
    receivedAt: now, completedAt: fqTest.completedAt,
    name, mobile: /^[6-9]\d{9}$/.test(mobile) ? mobile : '', email: email && ADDRESS_RE.test(email) ? email : '',
    city, occupation, referralName, consentToConnect: consent,
    score, band: fqTest.band, stage: stageKey, stageLabel: fqTest.stageLabel,
    points: fqTest.points, maxPoints: fqTest.maxPoints,
    fqTest, leadId: '', leadCreated: false, assignedTo: '',
  };
  if (!consent) {
    // Already a lead (the same mobile)? The result is filed with them too,
    // as history, without touching their consent or asking anyone to call.
    const leads = storeList('leads');
    const known = resultRow.mobile && leads.find((l) => l && !l.deletedAt
      && String(l.mobile || '').replace(/\D/g, '').slice(-10) === resultRow.mobile);
    if (known) {
      known.fqHistory = (Array.isArray(known.fqHistory) ? known.fqHistory : []).concat([fqTest]).slice(-10);
      known.updatedAt = now;
      resultRow.leadId = known.id; resultRow.assignedTo = known.assignedTo || '';
      putList('leads', leads);
    }
    const results = storeList('websiteFqResults');
    results.push(resultRow);
    putList('websiteFqResults', results.slice(-20000));
    writeToDisk();
    return res.json({ ok: true, stored: true, created: false, id: resultRow.id, message: 'Thank you! Your result has been saved.' });
  }
  const when = new Date(fqTest.completedAt).toLocaleString('en-IN', { timeZone: BUSINESS_TZ });
  const summary = 'Website FQ Test — score ' + score + '/100' + (hasPoints ? ' · ' + points + ' of ' + maxPoints + ' points' : '')
    + (fqTest.band ? ' (' + fqTest.band + ')' : '') + (fqTest.stageLabel ? ' · ' + fqTest.stageLabel : '')
    + ', completed ' + when + '.\nReferral: ' + (referralName || '—')
    + (referralCode ? ' · Referral code: ' + referralCode + (partner ? ' (partner ' + partner.code + ' — mapped to them)' : ' (no partner has this code)') : '')
    + ' · Occupation: ' + (occupation || '—')
    + ' · City: ' + city + '\n' + (step === 'call' ? 'Client consented to connect with the team. ' : 'Client gave their details to see the FQ result. ') + timesLine + '\n'
    + answers.map((a) => a.no + '. [' + a.pillar + '] ' + a.question + ' → ' + (a.option ? a.option + ') ' : '') + a.answer).join('\n');

  const fqFields = {
    fqScore: hasPoints ? points : score,
    fqMaxScore: hasPoints ? maxPoints : 100,
    fqPercent: score,
    fqCategory: fqTest.band,
    fqBand: fqTest.band,
    fqTestDate: fqTest.completedAt.slice(0, 10),
    fqAnsweredAt: fqTest.completedAt,
  };
  if (sections.length) fqFields.fqSections = sections;
  if (stageKey) fqFields.fqFormType = stageKey;
  const leads = storeList('leads');
  const sameMobile = (l) => l && !l.deletedAt && String(l.mobile || '').replace(/\D/g, '').slice(-10) === mobile;

  /* One test, one lead. The website gives each test an attemptId and posts
     again when the network fails, so a second post of the same test is the
     same lead, answered "ok" with nothing added. (Pages cached from before
     attemptId existed are matched on mobile + the moment the test finished.) */
  const attemptId = /^[A-Za-z0-9_-]{8,64}$/.test(String(fq.attemptId || '')) ? String(fq.attemptId) : '';
  if (attemptId) fqTest.attemptId = attemptId;
  const repeat = leads.find((l) => sameMobile(l) && l.fqTest && (attemptId
    ? l.fqTest.attemptId === attemptId
    : !isNaN(completed) && !l.fqTest.attemptId && l.fqTest.completedAt === fqTest.completedAt));
  const thanks = 'Thank you! Our team will get in touch with you shortly.';
  if (repeat) {
    const callDone = repeat.meetingRequest && attemptId && repeat.meetingRequest.attemptId === attemptId;
    if (step === 'details' || !attemptId || callDone) return res.json({ ok: true, created: false, repeat: true, leadId: repeat.id, message: thanks });
    // "When suits you?" for a test whose details are already on this lead
    const lead = repeat;
    lead.meetingRequest = { at: now, slots, note, preference: timePreference, status: 'Open', source: 'Website FQ Test', timesOffered: slots.length, attemptId };
    lead.callTimePreference = timePreference;
    lead.consentToConnect = true;
    /* The call request belongs to this attempt: written on the latest copy and on the same attempt in
       the history, so a later test does not lose it (26-11-2026). */
    const callOn = (t) => { if (!t || (attemptId && t.attemptId !== attemptId)) return;
      t.timePreference = timePreference; t.consentToConnect = true; t.consentAt = now; t.callSlots = slots.slice(); t.callNote = note; };
    callOn(lead.fqTest);
    (Array.isArray(lead.fqHistory) ? lead.fqHistory : []).forEach(callOn);
    lead.description = (lead.description ? lead.description + '\n\n' : '') + 'Call time chosen on the website (' + new Date(now).toLocaleString('en-IN', { timeZone: BUSINESS_TZ })
      + '): ' + timesLine + (note ? '\nWhat they would like to cover: ' + note : '');
    lead.updatedAt = now;
    putList('leads', leads);
    if (lead.assignedTo && automationTaskOn('webMeetingRequest')) {
      const tasks = storeList('tasks');
      tasks.push({ id: 'DST-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4),
        taskType: 'Client Meeting Request', leadId: lead.id, assignTo: lead.assignedTo,
        assignedDate: now.slice(0, 10), dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
        urgencyLevel: 'High', overallStatus: 'Not Started',
        description: 'Wants to meet (website FQ test, score ' + score + '/100). ' + timesLine });
      putList('tasks', tasks);
      const list = storeList('notifications');
      list.push({ id: 'NTF-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4),
        at: now, userId: lead.assignedTo, title: 'Website lead chose a call time: ' + name,
        body: 'FQ score ' + score + '/100 · ' + city + (lead.branch ? ' · ' + lead.branch + ' branch' : '') + '. ' + timesLine,
        view: 'lms', arg: lead.id, kind: 'submission', by: 'Website' });
      putList('notifications', list);
    }
    const audit = storeList('auditLog');
    audit.push({ id: 'AUD-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4),
      at: now, by: 'Website', module: 'LMS', recordId: lead.id, action: 'Edit',
      details: [{ field: 'Call time (website)', oldValue: 'Not chosen yet', newValue: timePreference + (slots.length ? ': ' + slots.join(', ') : '') }] });
    putList('auditLog', audit);
    writeToDisk();
    return res.json({ ok: true, created: false, updated: true, leadId: lead.id, message: thanks });
  }

  /* Same mobile AND same name: the same person taking the test again, so
     their lead is updated (new score, new call request, history kept).
     Same mobile with a different name (a family member on one phone) is a
     new lead: it names the earlier lead(s) and keeps their branch and RM
     while that RM is still active. */
  const normName = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const leadName = (l) => normName(l.name || [l.firstName, l.lastName].filter(Boolean).join(' '));
  const earlier = leads.filter(sameMobile)
    .sort((x, y) => String(y.updatedAt || y.createdAt || '').localeCompare(String(x.updatedAt || x.createdAt || '')));
  const existing = earlier.find((l) => leadName(l) === normName(name));
  let lead, created = false;
  if (existing) {
    lead = existing;
    if (!lead.email && email) lead.email = email;
    if (!lead.city) lead.city = city;
    if (referralName) lead.referralName = referralName;
    if (referralCode) lead.referralCode = referralCode;
    if (partner && !lead.partnerPobId) { lead.partnerPobId = partner.pobId; lead.partnerCode = partner.code; }
    if (occupation) lead.occupation = occupation;
    if (!lead.branch) lead.branch = websiteLeadBranch(city);
    if (!lead.assignedTo) lead.assignedTo = websiteLeadRm(lead.branch, leads);
    Object.assign(lead, fqFields);
    lead.fqTest = fqTest;
    lead.fqHistory = (Array.isArray(lead.fqHistory) ? lead.fqHistory : []).concat([fqTest]).slice(-50);
    if (step === 'call') lead.consentToConnect = true;
    lead.description = (lead.description ? lead.description + '\n\n' : '') + summary;
    lead.updatedAt = now;
  } else {
    created = true;
    const prev = earlier[0];
    const prevRmActive = prev && prev.assignedTo && storeList('team').some((t) => t && t.id === prev.assignedTo && !t.deletedAt
      && !/inactive|left|disabled|deactivated/i.test(String(t.status || 'Active')));
    const parts = name.split(' ');
    const branch = (prev && prev.branch) || websiteLeadBranch(city);
    const earlierLine = earlier.length
      ? 'Earlier lead' + (earlier.length > 1 ? 's' : '') + ' with this mobile (a different name): '
        + earlier.slice(0, 5).map((l) => l.id).join(', ') + '.\n'
      : '';
    lead = {
      id: websiteLeadId(),
      firstName: parts[0], lastName: parts.slice(1).join(' '),
      mobile, email, city, branch,
      source: 'Website', callType: 'Inbound',
      referralName, occupation,
      assignedTo: prevRmActive ? prev.assignedTo : websiteLeadRm(branch, leads),
      fqTest, fqHistory: [fqTest],
      consentToConnect: step === 'call',
      description: earlierLine + summary,
      status: 'created',
      blueprintHistory: [{ state: 'created', at: now, by: 'Website' }],
      createdAt: now, createdBy: 'Website',
    };
    if (earlier.length) lead.earlierLeadIds = earlier.slice(0, 10).map((l) => l.id);
    if (referralCode) lead.referralCode = referralCode;
    if (partner) { lead.partnerPobId = partner.pobId; lead.partnerCode = partner.code; }
    Object.assign(lead, fqFields);
    leads.push(lead);
  }
  if (step === 'call') {
    lead.meetingRequest = { at: now, slots, note, preference: timePreference, status: 'Open', source: 'Website FQ Test', timesOffered: slots.length, attemptId };
    lead.callTimePreference = timePreference;
  } else if (created || !lead.callTimePreference) {
    lead.callTimePreference = timePreference;
  }
  putList('leads', leads);

  // The same task the LMS raises when a client asks to meet from their FQ page.
  if (lead.assignedTo && step === 'call' && automationTaskOn('webMeetingRequest')) {
    const tasks = storeList('tasks');
    tasks.push({ id: 'DST-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4),
      taskType: 'Client Meeting Request', leadId: lead.id, assignTo: lead.assignedTo,
      assignedDate: now.slice(0, 10), dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
      urgencyLevel: 'High', overallStatus: 'Not Started',
      description: 'Wants to meet (website FQ test, score ' + score + '/100). ' + timesLine });
    putList('tasks', tasks);
  }

  const audit = storeList('auditLog');
  audit.push({ id: 'AUD-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4),
    at: now, by: 'Website', module: 'LMS', recordId: lead.id, action: created ? 'Create' : 'Edit',
    details: [{ field: 'FQ Score (website)', oldValue: '', newValue: String(score) }] });
  putList('auditLog', audit);

  if (lead.assignedTo) {
    const list = storeList('notifications');
    list.push({
      id: 'NTF-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4),
      at: now, userId: lead.assignedTo,
      title: (created ? (earlier.length ? 'New website lead (same mobile as ' + earlier[0].id + '): ' : 'New website lead: ')
        : 'Website lead took the FQ test again: ') + name,
      body: 'FQ score ' + score + '/100 · ' + city + (lead.branch ? ' · ' + lead.branch + ' branch' : '') + '. '
        + (step === 'call' ? 'They asked to talk to the team. ' : '') + timesLine,
      view: 'lms', arg: lead.id, kind: 'submission', by: 'Website',
    });
    putList('notifications', list);
  }
  resultRow.leadId = lead.id; resultRow.leadCreated = created; resultRow.assignedTo = lead.assignedTo || '';
  const results = storeList('websiteFqResults');
  results.push(resultRow);
  putList('websiteFqResults', results.slice(-20000));
  // The partner whose code brought them hears of it on their own platform.
  if (partner && partner.memberId && lead.partnerPobId === partner.pobId && partner.memberId !== lead.assignedTo) {
    const list = storeList('notifications');
    list.push({
      id: 'NTF-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4),
      at: now, userId: partner.memberId,
      title: (created ? 'New lead from your referral code: ' : 'Your referred lead took the FQ test again: ') + name,
      body: 'FQ score ' + score + '/100 · ' + city + ' · referral code ' + referralCode + '. '
        + (step === 'call' ? 'They asked to talk to the team. ' : '') + timesLine,
      view: 'lms', arg: lead.id, kind: 'submission', by: 'Website',
    });
    putList('notifications', list);
  }
  writeToDisk();
  res.json({ ok: true, created, stored: true, id: resultRow.id, leadId: lead.id, partnerMapped: !!(partner && lead.partnerPobId === partner.pobId), message: thanks });
});

/* The live team member a sign-in account is: the one it is linked to, or,
   when that record is gone (deleted, or the person added again under a new
   one), the one member on the team with the account's email. Emails are
   compared without case, spaces or invisible characters, which a pasted
   address brings with it. */
function normEmail(v) { return String(v || '').replace(/[\s\u00A0\u200B-\u200D\u2060\uFEFF]/g, '').toLowerCase(); }
function liveMemberForAccount(user) {
  if (!user) return null;
  const team = storeList('team').filter((t) => t && t.id && !t.deletedAt);
  const byId = user.member_id && team.find((t) => t.id === user.member_id);
  if (byId) return byId;
  const e = normEmail(user.email);
  const byEmail = e ? team.filter((t) => normEmail(t.email) === e) : [];
  return byEmail.length === 1 ? byEmail[0] : null;
}

app.get('/config.js', (req, res) => {
  let user = signedInUser(req);
  // An account still linked to a record that is gone follows its person.
  const member = user ? liveMemberForAccount(user) : null;
  if (user && member && member.id !== user.member_id) {
    updateUserAccount.run(user.email, user.role, member.id, user.crm_role || '', user.active, user.id);
    user = findUserById.get(user.id);
  }
  // A client's form page loads this too. It gets nothing: no API key, no
  // identity — that page talks only to the public endpoints, with its token.
  if (!user) {
    return res.type('application/javascript').set('Cache-Control', 'no-store')
      .send('window.BOSS_PLATFORM = ' + JSON.stringify(platformOf(req)) + ';window.BOSS_ACCESS = null;'
          + 'window.CRM_API_KEY = "";window.CRM_IS_ADMIN = false;'
          + 'window.CRM_USER_EMAIL = "";window.CRM_MEMBER_ID = "";');
  }
  res.type('application/javascript').set('Cache-Control', 'no-store')
     .send('window.CRM_API_KEY = ' + JSON.stringify(API_KEY || '') + ';'
         + 'window.CRM_IS_ADMIN = ' + JSON.stringify(!!(user && user.role === 'admin')) + ';'
         // Who is signed in, so the CRM can work as them rather than as
         // whichever team member happens to be first in the list.
         + 'window.CRM_USER_EMAIL = ' + JSON.stringify((user && user.email) || '') + ';'
         + 'window.CRM_MEMBER_ID = ' + JSON.stringify((user && user.member_id) || '') + ';'
         + 'window.CRM_MUST_CHANGE_PASSWORD = ' + JSON.stringify(!!(user && user.must_change)) + ';'
         + 'window.CRM_PASSWORD_SET_AT = ' + JSON.stringify((user && user.password_set_at) || '') + ';'
         // Which platform this is (partner / company / combined) and how the server treats this person on it.
         + 'window.BOSS_PLATFORM = ' + JSON.stringify(platformOf(req)) + ';'
         + 'window.BOSS_ACCESS = ' + JSON.stringify(accessSummary(user, req)) + ';');
});

/* ---------------------------------------------------------------------
   REMINDERS THE SERVER SENDS BY ITSELF

   A reminder that only exists while somebody happens to have a tab open
   is not a reminder. These run here, on a timer, against the records as
   they stand at that minute, and each one is written down when it goes
   out so a restart, a second timer tick or a deploy never sends it twice.

   Two kinds:
     - attendance: 09:15 "you have not punched in" (email + browser push),
       18:00 "you are still punched in" (BOSS notification + push),
       19:00 the same by email, if they still have not punched out.
     - the Daily Working Tracker: a meeting, call or planned activity
       reaches its start time (and, if the person asked for one, a few
       minutes before it) — a BOSS notification, a push, and email if
       they chose it.

   Times are the firm's, not the server's: BUSINESS_TZ (Asia/Kolkata unless
   CRM_BUSINESS_TZ says otherwise). Browser push needs the person to have
   allowed it on that device; when they have not, the BOSS notification is
   still there for them.
   --------------------------------------------------------------------- */
const webpush = require('web-push');
const BUSINESS_TZ = process.env.CRM_BUSINESS_TZ || 'Asia/Kolkata';
const REMINDER_FILE = process.env.CRM_REMINDER_FILE || path.join(path.dirname(DB_FILE), 'reminders.json');
const VAPID_FILE = process.env.CRM_VAPID_FILE || path.join(path.dirname(DB_FILE), 'push-vapid.json');

/* The firm's date, clock and weekday right now. */
function bizNow(at) {
  const d = at ? new Date(at) : new Date();
  const parts = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
    .formatToParts(d).forEach((p) => { parts[p.type] = p.value; });
  return { date: parts.year + '-' + parts.month + '-' + parts.day, hhmm: parts.hour + ':' + parts.minute,
    mins: Number(parts.hour) * 60 + Number(parts.minute), dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday) };
}
function storeObj(key) {
  try { const v = JSON.parse(store[key] || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (e) { return {}; }
}
function hhmmOk(v) { return /^\d{1,2}:\d{2}$/.test(String(v || '')); }
function minsOf(hhmm) { const b = String(hhmm).split(':'); return Number(b[0]) * 60 + Number(b[1]); }
/* "11:00", "11:00 AM", "4:30pm" -> minutes after midnight, or null. */
function clockMins(v) {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*([ap]\.?m\.?)?\s*$/i.exec(String(v || ''));
  if (!m) return null;
  let h = Number(m[1]); const min = Number(m[2]);
  if (m[3]) { const pm = /p/i.test(m[3]); if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}
function clockText(mins) { return String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0'); }

/* ---- the attendance calendar, read the way the page reads it ---- */
function hrConfigNow() {
  const c = storeObj('hrConfig');
  const day = Object.assign({ punchInFrom: '08:45', punchOutUntil: '20:45' }, c.day || {});
  const r = Object.assign({ enabled: true, inEmailAt: '09:15', outNotifyAt: '18:00', outEmailAt: '19:00' }, c.reminders || {});
  return {
    day: { from: hhmmOk(day.punchInFrom) ? day.punchInFrom : '08:45', until: hhmmOk(day.punchOutUntil) ? day.punchOutUntil : '20:45' },
    weeklyOff: Array.isArray(c.weeklyOff) ? c.weeklyOff : [],
    holidays: Array.isArray(c.holidays) ? c.holidays : [],
    leaveTypes: Array.isArray(c.leaveTypes) ? c.leaveTypes : [],
    // With comp-off on, a Sunday, weekly off or holiday can be worked and punched.
    compOffEnabled: ((c.annualLeave || {}).compOffEnabled) !== false,
    // 08-12-2026: people HR Setup has switched Punch In / Punch Out off for — never reminded
    punchExempt: Array.isArray(c.punchExempt) ? c.punchExempt : [],
    reminders: {
      enabled: r.enabled !== false,
      inAt: hhmmOk(r.inEmailAt) ? r.inEmailAt : '09:15',
      outNotifyAt: hhmmOk(r.outNotifyAt) ? r.outNotifyAt : '18:00',
      outEmailAt: hhmmOk(r.outEmailAt) ? r.outEmailAt : '19:00',
    },
  };
}
function dowOf(date) { const d = new Date(date + 'T12:00:00Z'); return isNaN(d) ? -1 : d.getUTCDay(); }
/* Why there is no attendance on this date, or ''. */
function hrClosedWhy(date, cfg) {
  cfg = cfg || hrConfigNow();
  if (process.env.CRM_ATTENDANCE_ANY_DAY === '1') return '';
  if (dowOf(date) === 0) return 'There is no attendance on Sundays.';
  const h = cfg.holidays.find((x) => x && x.date === date);
  if (h) return 'It is a holiday' + (h.name ? ' — ' + h.name : '') + '.';
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  if (cfg.weeklyOff.indexOf(names[dowOf(date)]) >= 0) return 'It is a weekly off.';
  return '';
}
function hrApprovedLeave(userId, date) {
  return storeList('hrLeave').find((l) => l && l.userId === userId && l.status === 'Approved'
    && String(l.from || '') <= date && date <= String(l.to || l.from || '')) || null;
}
function hrLeaveIsHalf(leave, cfg) {
  if (!leave) return false;
  if (leave.unit) return leave.unit === 'half';
  const t = (cfg || hrConfigNow()).leaveTypes.find((x) => (typeof x === 'string' ? x : (x && x.name)) === leave.type);
  return !!(t && typeof t === 'object' && t.unit === 'half');
}
/* REMINDERS READ EACH STORE ONCE PER VERSION (15-12-2026). The site went down: the reminder check that runs
   every 30 s took about 45 s on the live server (a 2-core machine whose host takes most of its CPU), so it
   ran back to back and the server answered nobody. It parsed whole stores inside its per-person loops —
   the clients store (6 MB) again for every client named in every person's meeting, call and activity, the
   attendance store once per person, and every person's DJT letter (clients, tasks, meetings, reviews,
   business, activities, twice) every tick all day. These reads now share one parse per store version, and
   names are looked up in an index. What storeRows returns is SHARED: only for code that reads it, never
   for code that changes rows (anything that writes the store back uses storeList, a copy of its own).
   It is the very parse the access checks keep (access.parsed), so a store version is parsed once for both
   — and the client save (PUT /api/storage/clients) starts from it too (15-12-2026). */
const storeRowsMemo = new Map();
function storeRows(key) {
  const raw = store[key];
  if (raw === undefined) return [];
  const c = storeRowsMemo.get(key);
  if (c && c.t === raw) return c.v;
  let v = access.parsed(key);
  if (!Array.isArray(v)) v = [];
  storeRowsMemo.set(key, { t: raw, v, by: null });
  return v;
}
/* by id, as text: a row whose id is the number 5 is found by 5 and by '5', as rowKey reads ids */
function storeRowById(key, id) {
  if (id === undefined || id === null) return null;
  storeRows(key);
  const c = storeRowsMemo.get(key);
  if (!c) return null;
  if (!c.by) { c.by = new Map(); c.v.forEach((r) => { if (r && r.id !== undefined && r.id !== null && !c.by.has(String(r.id))) c.by.set(String(r.id), r); }); }
  return c.by.get(String(id)) || null;
}
function hrDayRecord(userId, date) {
  return storeRows('hrAttendance').find((r) => r && r.userId === userId && r.date === date) || null;
}
function hrOpen(rec) { return rec && Array.isArray(rec.sessions) ? rec.sessions.find((s) => s && s.in && !s.out) || null : null; }
function hrEverIn(rec) { return !!(rec && Array.isArray(rec.sessions) && rec.sessions.some((s) => s && s.in)); }

/* Everybody who keeps attendance: the active team. */
function activeMembers() {
  return storeList('team').filter((t) => t && t.id && !t.deletedAt
    && !/inactive|left|disabled|deactivated/i.test(String(t.status || 'Active')));
}
function memberEmail(m) {
  if (m.email && ADDRESS_RE.test(String(m.email))) return String(m.email).trim();
  try { const u = findUserByMember.get(m.id); if (u && ADDRESS_RE.test(u.email)) return u.email; } catch (e) { /* no account */ }
  return '';
}
/* The member a signed-in account is, by the link the account was made with
   or, for older accounts, by its address. */
function memberOfUser(user) {
  if (!user) return null;
  const live = liveMemberForAccount(user);
  if (live) return live;
  const team = storeList('team');
  return team.find((t) => t && t.id === user.member_id)
    || team.find((t) => t && t.email && String(t.email).toLowerCase() === String(user.email || '').toLowerCase()) || null;
}

/* ---- the ledger: what went out, so nothing goes twice ---- */
function remindersRead() {
  try {
    const v = JSON.parse(fs.readFileSync(REMINDER_FILE, 'utf8'));
    return { sent: v.sent && typeof v.sent === 'object' ? v.sent : {}, log: Array.isArray(v.log) ? v.log : [],
      subs: v.subs && typeof v.subs === 'object' ? v.subs : {} };
  } catch (e) { return { sent: {}, log: [], subs: {} }; }
}
let reminders = remindersRead();
function remindersWrite() {
  // Ten days of "already sent" is all that can ever matter again.
  const cutoff = bizNow(Date.now() - 10 * 86400000).date;
  Object.keys(reminders.sent).forEach((k) => { if (String(reminders.sent[k].date || '') < cutoff) delete reminders.sent[k]; });
  reminders.log = reminders.log.slice(-3000);
  const tmp = REMINDER_FILE + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(reminders)); fs.renameSync(tmp, REMINDER_FILE); }
  catch (e) { console.error('reminders: could not write the ledger —', e.message); }
}
function reminderLog(entry) { reminders.log.push(Object.assign({ at: new Date().toISOString() }, entry)); }

/* ---- browser push ---- */
function vapidKeys() {
  if (process.env.CRM_VAPID_PUBLIC && process.env.CRM_VAPID_PRIVATE)
    return { publicKey: process.env.CRM_VAPID_PUBLIC, privateKey: process.env.CRM_VAPID_PRIVATE };
  try { const v = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')); if (v.publicKey && v.privateKey) return v; } catch (e) { /* first run */ }
  const k = webpush.generateVAPIDKeys();
  try { fs.writeFileSync(VAPID_FILE, JSON.stringify(k), { mode: 0o600 }); } catch (e) { console.error('push: could not keep the VAPID keys —', e.message); }
  return k;
}
const VAPID = vapidKeys();
webpush.setVapidDetails(process.env.CRM_VAPID_SUBJECT || 'mailto:admin@localhost', VAPID.publicKey, VAPID.privateKey);

/* Push to every device a person has allowed it on. A subscription the push
   service says is gone (404/410) is forgotten. */
async function pushTo(memberId, payload) {
  const subs = (reminders.subs[memberId] || []).slice();
  if (!subs.length) return { sent: 0, why: 'no device has allowed browser notifications' };
  let sent = 0;
  for (const s of subs) {
    try { await webpush.sendNotification(s, JSON.stringify(payload), { TTL: 3600 }); sent++; }
    catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410))
        reminders.subs[memberId] = (reminders.subs[memberId] || []).filter((x) => x.endpoint !== s.endpoint);
    }
  }
  return { sent, why: sent ? '' : 'the push service refused it' };
}
/* A BOSS notification: the bell, the toast, and a desktop notification in
   any tab the person has open. */
/* ONE NOTIFICATION IS ONE ROW, NOT THE WHOLE STORE (15-12-2026). Each one used to parse the whole
   notifications store (5 MB live), add a row, write all of it back and save — for every reminder, so a
   reminder check sending a few hundred took minutes of the server's time (measured: 332 s on a copy of the
   live data; on the live server it ran back to back and took the site down). The row is now added at the
   end of the stored text, and the save and the live announcement go once for all the rows of a moment. */
let notifyFlush = null, notifyPending = [];
function notifyInApp(memberId, n) {
  const row = Object.assign({ id: 'NTF-' + crypto.randomBytes(6).toString('hex'), at: new Date().toISOString(),
    userId: memberId, view: '', arg: '', by: 'server' }, n);
  notifyPending.push(row);
  if (!notifyFlush) notifyFlush = setImmediate(notifyFlushNow);
  return row;
}
/* The rows waiting, added to the store in one go: one join, one save, one announcement. */
function notifyFlushNow() {
  if (notifyFlush) { clearImmediate(notifyFlush); notifyFlush = null; }
  const rows = notifyPending; notifyPending = [];
  if (!rows.length) return;
  const add = rows.map((r) => JSON.stringify(r)).join(',');
  const cur = store.notifications;
  if (cur === undefined || cur === '[]') store.notifications = '[' + add + ']';
  else if (typeof cur === 'string' && cur.length > 2 && cur.charCodeAt(0) === 91 && cur.charCodeAt(cur.length - 1) === 93 && cur.charCodeAt(cur.length - 2) === 125)
    store.notifications = cur.slice(0, -1) + ',' + add + ']';      // [...,{…}] -> [...,{…},{new}…]
  else { const list = storeList('notifications'); rows.forEach((r) => list.push(r)); store.notifications = JSON.stringify(list); }
  writeToDisk();
  publishChange(['notifications'], 'server');
}
/* Told that a colleague blocked a slot on one's DWT: the bell and an email (08-12-2026). */
function dwtBlockedNotify(rows) {
  const team = storeList('team');
  const name = (id) => ((team.find((t) => t && t.id === id) || {}).name || id || 'A colleague');
  const site = (process.env.CRM_PUBLIC_URL || '').replace(/\/+$/, '');
  for (const a of rows) {
    try {
      const m = team.find((t) => t && t.id === a.userId);
      if (!m) continue;
      const by = name(a.blockedBy);
      const d = new Date(String(a.date) + 'T00:00:00Z');
      const day = isNaN(d) ? String(a.date || '') : d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
      const when = day + (a.plannedStart ? ', ' + a.plannedStart + (a.plannedEnd ? '–' + a.plannedEnd : '') : '');
      const title = by + ' blocked a slot on your DWT: ' + (a.title || 'a slot');
      const body = when + (a.activityType ? ' · ' + a.activityType : '') + (a.notes ? '\nNote: ' + a.notes : '');
      notifyInApp(m.id, { title, body, view: 'dwt', arg: String(a.date || ''), kind: 'dwt', by: a.blockedBy || 'server' });
      mailTo(memberEmail(m), title, 'Hello ' + (m.name || '') + ',\n\n' + by + ' has blocked this time on your DWT (weekly planner):\n\n'
        + (a.title || '') + '\n' + body + '\n\nIt is yours now — you can change, complete or clear it in BOSS'
        + (site ? ': ' + site + '/#dwt' : '') + '.\n\n— BOSS', 'internal').catch(() => {});
    } catch (e) { console.error('DWT block notice', e.message); }
  }
}
/* channel: 'internal' for a letter to a team member (a reminder, a notice); left out, the server routes by
   the recipient — a client's renewal reminder goes by the External channel. */
/* html: { html, text, inline } — an HTML letter with its plain-text copy and embedded images (the DJT letters). */
function mailTo(address, subject, body, channel, html) {
  return new Promise((resolve) => {
    if (!address) return resolve({ ok: false, message: 'no email address on the account' });
    const b = html ? { to: address, subject, body: html.html, html: true, channel: channel || '' } : { to: address, subject, body, channel: channel || '' };
    sendMail(b, null, (status, json) => resolve({ ok: !!(json && json.ok), message: (json && json.message) || '' }),
      html ? { textAlt: html.text || body, inline: html.inline } : undefined);
  });
}
/* Once per key, ever. The key is written before anything is sent, so two
   ticks racing each other cannot both send. */
function claim(key, date) {
  if (reminders.sent[key]) return false;
  reminders.sent[key] = { date, at: new Date().toISOString() };
  return true;
}

/* ---- attendance ---- */
async function attendanceReminders(now) {
  const cfg = hrConfigNow();
  if (!cfg.reminders.enabled) return;
  if (hrClosedWhy(now.date, cfg)) return;
  const until = minsOf(cfg.day.until);
  const site = process.env.CRM_PUBLIC_URL || '';
  for (const m of activeMembers()) {
    if (m.attendanceExempt || cfg.punchExempt.indexOf(m.id) >= 0) continue;
    const leave = hrApprovedLeave(m.id, now.date);
    const rec = hrDayRecord(m.id, now.date);
    // 09:15 — nobody has punched in. Checked again right before each send.
    if (now.mins >= minsOf(cfg.reminders.inAt) && now.mins < until && !leave && !hrEverIn(rec)) {
      if (claim('in-mail:' + m.id + ':' + now.date, now.date)) {
        const r = await mailTo(memberEmail(m), 'Reminder: you have not punched in today',
          'Hello ' + (m.name || '') + ',\n\nIt is past ' + cfg.reminders.inAt + ' and BOSS has no punch in for you today ('
          + now.date + ').\n\nPlease punch in from the Dashboard' + (site ? ': ' + site : '') + '.\n\nIf you are on leave or working '
          + 'elsewhere, speak to your reporting manager.\n\n— BOSS', 'internal');
        reminderLog({ kind: 'punch-in', channel: 'email', userId: m.id, date: now.date, ok: r.ok, message: r.message });
      }
      if (claim('in-push:' + m.id + ':' + now.date, now.date)) {
        const r = await pushTo(m.id, { title: 'You have not punched in', body: 'It is past ' + cfg.reminders.inAt
          + ' and there is no punch in on your record for today.', url: '/?view=dashboard', tag: 'punch-in-' + now.date });
        reminderLog({ kind: 'punch-in', channel: 'push', userId: m.id, date: now.date, ok: r.sent > 0, message: r.why });
      }
    }
    // 18:00 — punched in, not out: in BOSS and as a push.
    const open = hrOpen(rec);
    if (open && now.mins >= minsOf(cfg.reminders.outNotifyAt) && now.mins < until) {
      if (claim('out-app:' + m.id + ':' + now.date, now.date)) {
        notifyInApp(m.id, { title: 'You are still punched in', kind: 'hr-reminder', view: 'dashboard', tag: 'punch-out-' + now.date,
          body: 'It is past ' + cfg.reminders.outNotifyAt + ' and you have not punched out today. Punch out before '
            + cfg.day.until + '.' });
        reminderLog({ kind: 'punch-out', channel: 'in-app', userId: m.id, date: now.date, ok: true, message: '' });
      }
      if (claim('out-push:' + m.id + ':' + now.date, now.date)) {
        const r = await pushTo(m.id, { title: 'You are still punched in', body: 'It is past ' + cfg.reminders.outNotifyAt
          + ' and you have not punched out today.', url: '/?view=dashboard', tag: 'punch-out-' + now.date });
        reminderLog({ kind: 'punch-out', channel: 'push', userId: m.id, date: now.date, ok: r.sent > 0, message: r.why });
      }
    }
    // 19:00 — the same, by email, only if the record still says so now.
    if (now.mins >= minsOf(cfg.reminders.outEmailAt) && now.mins < until && hrOpen(hrDayRecord(m.id, now.date))) {
      if (claim('out-mail:' + m.id + ':' + now.date, now.date)) {
        const r = await mailTo(memberEmail(m), 'Reminder: you have not punched out today',
          'Hello ' + (m.name || '') + ',\n\nYou punched in today (' + now.date + ') and have not punched out yet. Punch out in BOSS before '
          + cfg.day.until + (site ? ': ' + site : '') + '.\n\nIf you forgot and have already left, raise an attendance regularization.\n\n— BOSS', 'internal');
        reminderLog({ kind: 'punch-out', channel: 'email', userId: m.id, date: now.date, ok: r.ok, message: r.message });
      }
    }
  }
}

/* ---- the Daily Working Tracker ---- */
/* The page's own rule for whether a planned activity lands on a date. */
function weekStartOfDate(date, startsMonday) {
  const d = new Date(date + 'T12:00:00Z');
  const dow = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() - (startsMonday ? (dow + 6) % 7 : dow));
  return d.toISOString().slice(0, 10);
}
/* Was this activity done on this day? A recurring slot records each day it
   was completed in doneOn[date]; one saved before that, or a slot on a
   single day, carries status Completed and the day it was done. The same
   rule as dwtDoneEntry() in the browser. */
function activityDoneOn(a, date) {
  if (a.doneOn && a.doneOn[date]) return true;
  const recurring = (a.days && a.days.length > 1) || a.repeatWeekly;
  return a.status === 'Completed' && (!recurring || (a.completedOn || a.date) === date);
}
/* The day's Actual Work, first line — where dwtActivityBlock() in the page reads it. */
function activityActualWork(a, date) {
  const recurring = (a.days && a.days.length > 1) || a.repeatWeekly;
  let own = a;
  if (recurring) {
    own = (a.doneOn && a.doneOn[date]) || (a.actualOn && a.actualOn[date]) || null;
    if (!own && a.status === 'Completed' && (a.completedOn || a.date) === date) own = a;
  }
  const w = String((own && own.actualNotes) || '').trim().split(/\n/)[0].trim();
  return w.length > 60 ? w.slice(0, 59) + '…' : w;
}
function activityOccursOn(a, day, startsMonday) {
  if ((a.skipDates || []).includes(day)) return false;
  if (day < a.date && !(a.days && a.days.length)) return false;
  if (a.days && a.days.length) {
    if (!a.days.includes(dowOf(day))) return false;
    if (a.repeatWeekly) return weekStartOfDate(day, startsMonday) >= weekStartOfDate(a.date, startsMonday);
    return weekStartOfDate(day, startsMonday) === weekStartOfDate(a.date, startsMonday);
  }
  const rec = a.recurrence && a.recurrence !== 'none' ? a.recurrence : null;
  if (!rec) return day === a.date;
  if (a.recurrenceUntil && day > a.recurrenceUntil) return false;
  const diff = Math.round((new Date(day + 'T12:00:00Z') - new Date(a.date + 'T12:00:00Z')) / 86400000);
  if (rec === 'daily') return diff >= 0;
  if (rec === 'weekdays') return diff >= 0 && dowOf(day) >= 1 && dowOf(day) <= 5;
  if (rec === 'weekly') return diff >= 0 && diff % 7 === 0;
  if (rec === 'monthly') return new Date(day + 'T12:00:00Z').getUTCDate() === new Date(a.date + 'T12:00:00Z').getUTCDate();
  return day === a.date;
}
function nameOfClient(id) { const c = storeRowById('clients', id); return c ? (c.cmsName || '') : ''; }
function nameOfLead(id) { const l = storeRowById('leads', id); return l ? ((l.firstName || '') + ' ' + (l.lastName || '')).trim() : ''; }
/* MEETING ATTENDEES (10-12-2026). A meeting is on the day of its organizer and of every BOSS person
   attending it — attendeesInternal (mapped from their registered email when the meeting was saved) and the
   colleagues named at RMS Mode of Meeting (withTeam). The same rule as the page's meetingInternalIds. */
function meetingPeopleIds(m) {
  if (!m) return [];
  const ids = [m.assignTo || m.createdBy].concat(Array.isArray(m.attendeesInternal) ? m.attendeesInternal : [], Array.isArray(m.withTeam) ? m.withTeam : []);
  return Array.from(new Set(ids.filter((x) => typeof x === 'string' && x)));
}
function memberName(id) { const t = storeRowById('team', id); return t ? (t.name || id) : ''; }
function meetingEndText(m) {
  const at = clockMins(m && m.scheduledTime);
  if (at === null) return '';
  const end = clockMins(m.scheduledEndTime);
  return clockText(end !== null && end > at ? end : at + (Number(m.durationMin) || 60));
}
/* Everything on somebody's day that has a start time, as the planner shows it. */
function scheduledToday(memberId, date, startsMonday) {
  const out = [];
  storeRows('meetings').forEach((m) => {
    if (!m || m.deletedAt || m.scheduledDate !== date || !meetingPeopleIds(m).includes(memberId)) return;
    if (/completed|cancelled|not required/i.test(m.status || '')) return;
    const start = clockMins(m.scheduledTime);
    if (start === null) return;
    out.push({ kind: 'meeting', id: m.id, title: m.subject || m.meetingType || 'Meeting', start,
      who: m.clientId ? nameOfClient(m.clientId) : (m.withName || ''), link: m.meetingLink || '', where: m.location || '' });
  });
  storeRows('callEntries').forEach((c) => {
    if (!c || c.deletedAt || (c.loggedBy || c.createdBy) !== memberId || c.callDate !== date) return;
    if (/completed|cancelled/i.test(c.status || '')) return;
    const start = clockMins(c.startTime);
    if (start === null) return;
    out.push({ kind: 'call', id: c.id, title: c.subject || ((c.callCategory || 'Call') + (c.callType ? ' (' + c.callType + ')' : '')), start,
      who: c.clientId ? nameOfClient(c.clientId) : (c.leadId ? nameOfLead(c.leadId) : ''), link: '', where: '' });
  });
  storeRows('workActivities').forEach((a) => {
    if (!a || a.deletedAt || a.userId !== memberId || !activityOccursOn(a, date, startsMonday)) return;
    if (a.status === 'Cancelled') return;
    if (activityDoneOn(a, date)) return;
    if ((a.startedOn || {})[date]) return;
    const start = clockMins(a.plannedStart);
    if (start === null) return;
    const isMeeting = /meeting/i.test(a.activityType || '');
    out.push({ kind: isMeeting ? 'meeting' : 'activity', source: 'manual', id: a.id, title: a.title || a.activityType || 'Activity', start,
      who: a.clientId ? nameOfClient(a.clientId) : (a.leadId ? nameOfLead(a.leadId) : ''), link: '', where: '' });
  });
  return out;
}
function dwtPrefs(m) {
  const p = Object.assign({ activities: true, meetings: true, inApp: true, desktop: true, email: false, advanceMinutes: 0 }, m.reminderPrefs || {});
  p.advanceMinutes = Math.max(0, Math.min(120, Number(p.advanceMinutes) || 0));
  return p;
}
async function dwtReminders(now) {
  const startsMonday = (((storeObj('config').general) || {}).weekStartsOn) !== 'Sunday';
  for (const m of activeMembers()) {
    const p = dwtPrefs(m);
    for (const it of scheduledToday(m.id, now.date, startsMonday)) {
      if (it.kind === 'meeting' ? !p.meetings : !p.activities) continue;
      /* Which reminder is due: the one at the start, or the one ahead of it.
         A reminder more than 15 minutes late is not sent by push or email —
         the BOSS notification is still written, so it is waiting for them. */
      const marks = [{ at: it.start, which: 'start' }];
      if (p.advanceMinutes) marks.push({ at: it.start - p.advanceMinutes, which: 'pre' });
      for (const mk of marks) {
        if (now.mins < mk.at) continue;
        if (mk.which === 'pre' && now.mins >= it.start) continue;
        const late = now.mins - mk.at > 15;
        if (late && mk.which === 'pre') continue;
        // The time is in the key: a rescheduled item is a new reminder, and the old time never fires.
        const key = 'dwt:' + mk.which + ':' + m.id + ':' + it.kind + ':' + it.id + ':' + now.date + ':' + clockText(it.start);
        if (!claim(key, now.date)) continue;
        const when = clockText(it.start);
        const title = it.kind === 'meeting' ? 'Meeting: ' + it.title : 'Scheduled: ' + it.title;
        const body = mk.which === 'pre'
          ? (it.kind === 'meeting' ? 'Your meeting “' + it.title + '” starts at ' + when + ', in ' + (it.start - now.mins) + ' minutes.'
            : 'Your scheduled activity “' + it.title + '” starts at ' + when + ', in ' + (it.start - now.mins) + ' minutes.')
          : (it.kind === 'meeting' ? 'Your meeting “' + it.title + '” is scheduled to start now (' + when + '). Please join or begin the meeting.'
            : 'Your scheduled activity “' + it.title + '” is due to start now (' + when + ').');
        const extra = [it.who ? 'With: ' + it.who : '', it.where ? 'Where: ' + it.where : '', it.link ? 'Link: ' + it.link : ''].filter(Boolean).join(' · ');
        const meta = { kind: it.kind, source: it.source || it.kind, id: it.id, date: now.date, time: when, who: it.who, link: it.link, where: it.where, which: mk.which };
        if (p.inApp) {
          notifyInApp(m.id, { title, body: body + (extra ? '\n' + extra : ''), kind: 'dwt-reminder', view: 'dwt', arg: now.date, meta, tag: key });
          reminderLog({ kind: 'dwt-' + mk.which, channel: 'in-app', userId: m.id, date: now.date, ok: true, message: it.title + ' ' + when });
        }
        if (p.desktop && !late) {
          const r = await pushTo(m.id, { title, body: body + (extra ? ' ' + extra : ''), url: '/?view=dwt', tag: key });
          reminderLog({ kind: 'dwt-' + mk.which, channel: 'push', userId: m.id, date: now.date, ok: r.sent > 0, message: r.why });
        }
        if (p.email && !late) {
          const r = await mailTo(memberEmail(m), title + ' at ' + when, body + (extra ? '\n\n' + extra.split(' · ').join('\n') : '') + '\n\n— BOSS', 'internal');
          reminderLog({ kind: 'dwt-' + mk.which, channel: 'email', userId: m.id, date: now.date, ok: r.ok, message: r.message });
        }
      }
    }
  }
}
/* ---- insurance renewals (Insurance Agency SOP, Phase 5) ----
   A policy in force on the CMS insurance journey has its next premium due
   date on the client (insNextDueDate). The client is emailed 30, 15 and 7
   days before it, on the day, and through the grace period (7, 15 and 30
   days after); the RM gets a BOSS notification with the first one. Each
   is sent once per policy, due date and step, from 10:00 in the firm's day.
   The wording is the firm's "Insurance — renewal premium reminder"
   template, and the firm's email switches hold it like any other letter. */
const INS_REMINDER_DAYS = [30, 15, 7, 0, -7, -15, -30];
const INS_REMINDER_DEFAULT = {
  subject: 'Premium due on {DueDate} — policy {PolicyNo}',
  body: 'Dear {ClientName},\n\nThis is a reminder that the premium of {Premium} on your {Company} policy {PolicyNo} ({Plan}) is due on {DueDate}.\n\nPaying on time keeps your cover in force without a break. If you have already paid, please ignore this note, or send us the receipt and we will update our records.\n\n{Signature}',
};
function dayDiff(from, to) {
  const a = new Date(from + 'T12:00:00Z'), b = new Date(to + 'T12:00:00Z');
  return Math.round((b - a) / 86400000);
}
function addDays(date, n) { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function fmtDay(date) {
  const d = new Date(date + 'T12:00:00Z');
  return isNaN(d) ? date : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
function inr(v) { const n = Number(v); return v && isFinite(n) ? '₹' + n.toLocaleString('en-IN') : ''; }
/* Which reminder is due today for a premium `left` days away, or null. */
function insReminderStep(left) {
  if (left > INS_REMINDER_DAYS[0] || left < INS_REMINDER_DAYS[INS_REMINDER_DAYS.length - 1]) return null;
  for (let i = 0; i < INS_REMINDER_DAYS.length; i++) {
    const step = INS_REMINDER_DAYS[i], next = INS_REMINDER_DAYS[i + 1];
    if (left <= step && (next === undefined || left > next)) return step;
  }
  return null;
}
async function insuranceRenewalReminders(now) {
  if (now.mins < 10 * 60) return;
  const cfg = storeObj('config');
  const held = cfg.mailOutflow === false ? 'Email outflow is switched off'
    : (cfg.mailModuleOff || {}).CMS ? 'Email for CMS is switched off'
    : (cfg.mailTemplatesOff || {}).insRenewalReminder ? 'The renewal reminder template is switched off' : '';
  const tpl = Object.assign({}, INS_REMINDER_DEFAULT, (cfg.mailTemplates || {}).insRenewalReminder || {});
  const firm = (cfg.company || {}).name || '';
  /* The reminders come from the policies the Life, Health and General
     Insurance modules hold — one per policy in force — and never from the
     client record, so a client is not reminded twice for one premium. */
  const clients = storeList('clients');
  const policies = storeList('insPolicies');
  let touched = false;
  for (const p of policies) {
    if (!p || p.deletedAt || p.status !== 'Active' || !/^\d{4}-\d{2}-\d{2}$/.test(String(p.insNextDueDate || ''))) continue;
    const c = clients.find((x) => x && x.id === p.clientId && !x.deletedAt);
    if (!c) continue;
    const due = p.insNextDueDate, left = dayDiff(now.date, due);
    const step = insReminderStep(left);
    if (step === null) continue;
    // Kept until a month past the due date, so a step is never sent twice.
    if (!claim('ins-renewal:' + c.id + ':' + (p.insPolicyNo || p.id) + ':' + due + ':' + step, addDays(due, 40))) continue;
    const company = p.insCompany === 'Other' ? (p.insCompanyOther || '') : (p.insCompany || '');
    const vars = { ClientName: c.cmsName || '', Name: c.cmsName || '', PolicyNo: p.insPolicyNo || '', Company: company,
      Plan: p.insPlanName || '', Premium: inr(p.insPremium), DueDate: fmtDay(due), FirmName: firm, Signature: firm };
    const fill = (t) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
    const subject = fill(tpl.subject), body = fill(tpl.body);
    const address = ADDRESS_RE.test(String(c.email || '')) ? String(c.email).trim() : '';
    let r;
    if (held) r = { ok: false, held: true, message: held + ' — nothing was sent.' };
    else if (!address) r = { ok: false, message: 'no email address on this client' };
    else r = await mailTo(address, subject, body);
    const when = left > 0 ? left + ' days before' : left === 0 ? 'on the due date' : -left + ' days into the grace period';
    reminderLog({ kind: 'insurance-renewal', channel: 'email', clientId: c.id, date: now.date, due, step, ok: r.ok, message: r.message });
    // On the client's Sent Mail tab and in its insurance history, like a letter sent from the page.
    const comms = storeList('communications');
    comms.push({ id: 'COM-' + crypto.randomBytes(6).toString('hex'), clientId: c.id, leadId: null, channel: 'Email', direction: 'Outbound',
      status: r.ok ? 'Sent' : r.held ? 'Held' : 'Not Sent', statusNote: r.message || '', subject, body, address,
      at: new Date().toISOString(), by: 'server', module: 'CMS', recordId: c.id, label: 'Insurance Renewal Reminder (automatic)' });
    store.communications = JSON.stringify(comms);
    p.history = (Array.isArray(p.history) ? p.history : []).concat([{ at: new Date().toISOString(), by: 'server', step: 'insRenewalAuto',
      label: 'Renewal reminder (' + when + ')', note: (r.ok ? 'Emailed to ' + address : 'Not sent: ' + (r.message || '')) + ' — premium due ' + fmtDay(due) }]);
    touched = true;
    if (step === INS_REMINDER_DAYS[0] && c.rmName) {
      notifyInApp(c.rmName, { title: 'Renewal premium due in 30 days', kind: 'insurance-renewal', view: p.module || 'inslife', arg: p.id,
        body: (c.cmsName || 'A client') + ' — policy ' + (p.insPolicyNo || '') + ', ' + inr(p.insPremium) + ' due ' + fmtDay(due) + '.' });
    }
  }
  if (touched) {
    store.insPolicies = JSON.stringify(policies);
    writeToDisk();
    publishChange(['insPolicies', 'communications'], 'server');
  }
}

/* ---- DJT: the 9 o'clock email ----
   Every morning each person is sent their own day from the Daily Job
   Tracker: what was on their list yesterday and how much of it got done,
   what they wrote as yesterday's learning, breakdown and breakthrough, and
   what is on their list today. It is read the way the DJT page reads it —
   service tasks due, meetings, reviews of their clients, business they
   logged and their DWT blocks — and only ever their own. Sent once a day
   from 09:00 in the firm's time zone, with a BOSS notification beside it.
   Setup › General › "DJT: daily email" turns it off.

   WHEN IT GOES IS SETUP'S (16-12-2026). The 09:00 was written into the code, and nothing stopped a letter
   that could not go at 09:00 from going whenever the server next looked: the reminders were off on the live
   server until the afternoon, and at 17:23 everybody was sent "Good morning — here is your day". Setup ›
   General › "DJT: Send Time" says when (09:00 unless set) and "DJT: Do Not Send After" when a day's letter
   is no longer worth sending (12:00 unless set; empty for no limit): a day missed past it is not sent late.
   The greeting is the one for the hour it actually goes. */
/* A Setup › General setting as the server reads it. Setup saves it in the settings store (settings['general.x']);
   the DJT switches were read from config.general instead, where Setup never writes — so turning the DJT emails
   off in Setup did not stop them (16-12-2026). Setup's value counts; config.general is read when Setup holds
   none, as it always was. */
function generalSetting(name) {
  const s = (storeValue('settings', {}) || {})['general.' + name];
  if (s && typeof s === 'object' && s.value !== undefined && s.value !== null) return s.value;
  return ((storeObj('config').general) || {})[name];
}
function djtMailTimes() {
  const sendAt = generalSetting('djtDailyAt');
  const at = hhmmOk(sendAt) ? minsOf(sendAt) : 9 * 60;
  const lim0 = generalSetting('djtSendUntil');
  const lim = lim0 === undefined ? '12:00' : lim0;
  const until = hhmmOk(lim) && minsOf(lim) > at ? minsOf(lim) : null;
  return { at, until };
}
function greetingAt(mins) { return mins < 12 * 60 ? 'Good morning' : mins < 17 * 60 ? 'Good afternoon' : 'Good evening'; }
function djtDayWork(memberId, date, startsMonday) {
  const out = [];
  const clientOf = (id) => storeRowById('clients', id);
  const who = (r) => (r.clientId ? nameOfClient(r.clientId) : (r.leadId ? nameOfLead(r.leadId) : (r.withName || '')));
  storeRows('tasks').forEach((t) => {
    if (!t || t.deletedAt || t.parentTaskId || t.assignTo !== memberId || t.dueDate !== date) return;
    const tt = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t.taskTime || '')) ? t.taskTime : '';
    out.push({ src: 'DST', title: t.description || t.taskType || t.id, detail: [t.taskType, who(t)].filter(Boolean).join(' · '), time: tt,
      status: t.overallStatus || 'Not Started', done: t.overallStatus === 'Completed', cancelled: t.overallStatus === 'Cancelled' });
  });
  storeRows('meetings').forEach((m) => {
    if (!m || m.deletedAt || m.scheduledDate !== date || !meetingPeopleIds(m).includes(memberId)) return;
    const at = clockMins(m.scheduledTime);
    const org = m.assignTo || m.createdBy, end = meetingEndText(m);
    const others = meetingPeopleIds(m).filter((id) => id !== org).map(memberName).filter(Boolean)
      .concat(Array.isArray(m.attendeesExternal) ? m.attendeesExternal : []);
    out.push({ src: m.isArc ? 'ARC' : 'Meeting', title: m.subject || m.meetingType || 'Meeting',
      detail: [m.meetingType, who(m), org && org !== memberId ? 'Organizer: ' + memberName(org) : '', others.length ? 'Attendees: ' + others.join(', ') : '',
        m.agenda ? 'Agenda: ' + String(m.agenda).split(/\n/)[0].slice(0, 80) : ''].filter(Boolean).join(' · '),
      time: at === null ? '' : clockText(at) + (end ? '–' + end : ''), status: m.status || 'Scheduled', done: m.status === 'Completed', cancelled: m.status === 'Cancelled' });
  });
  storeRows('reviews').forEach((r) => {
    if (!r || r.deletedAt || r.meetingDate !== date) return;
    const c = clientOf(r.clientId);
    if (!c || c.rmName !== memberId) return;
    const closed = /^closed$/i.test(String(r.rmsStatus || ''));
    out.push({ src: 'RMS', title: r.reviewType || 'Portfolio Review', detail: c.cmsName || '', status: closed ? 'Completed' : 'Open', done: closed, cancelled: false });
  });
  storeRows('businessEntries').forEach((b) => {
    if (!b || b.deletedAt || b.createdBy !== memberId || String(b.createdAt || '').slice(0, 10) !== date) return;
    out.push({ src: 'DBT', title: (b.productCategory || 'Business') + (b.amount ? ' — ' + inr(b.amount) : ''), detail: [b.transactionType, who(b)].filter(Boolean).join(' · '),
      status: b.status || 'Not Started', done: b.status === 'Completed', cancelled: false });
  });
  storeRows('workActivities').forEach((a) => {
    if (!a || a.deletedAt || a.userId !== memberId || !activityOccursOn(a, date, startsMonday)) return;
    const at = clockMins(a.plannedStart);
    const done = activityDoneOn(a, date);
    /* (09-12-2026) The day's Actual Work names the job, as on the week (dwtShownTitle in the page). */
    const planned = a.title || a.activityType || 'Activity';
    const work = activityActualWork(a, date);
    out.push({ src: 'DWT', title: work || planned, detail: [work && work !== planned ? 'Planned: ' + planned : '', a.activityType, who(a)].filter(Boolean).join(' · '),
      time: at === null ? '' : clockText(at), status: done ? 'Completed' : (a.status === 'Cancelled' ? 'Cancelled' : 'Planned'), done, cancelled: a.status === 'Cancelled' });
  });
  return out.sort((x, y) => String(x.time || 'zz').localeCompare(String(y.time || 'zz')));
}
function djtDailyLetter(m, today, startsMonday, greeting) {
  const yday = addDays(today, -1);
  const was = djtDayWork(m.id, yday, startsMonday), now = djtDayWork(m.id, today, startsMonday);
  const entry = storeRows('djtEntries').find((e) => e && e.userId === m.id && e.date === yday) || {};
  if (!was.length && !now.length && !entry.learning && !entry.breakdown && !entry.breakthrough) return null;
  const line = (w) => '  ' + (w.done ? '✓' : w.cancelled ? '✗' : '•') + ' ' + (w.time ? w.time + ' ' : '') + '[' + w.src + '] ' + w.title
    + (w.detail ? ' — ' + w.detail : '') + (w.done || w.cancelled ? '' : ' (' + w.status + ')');
  const doneY = was.filter((w) => w.done), openY = was.filter((w) => !w.done && !w.cancelled);
  const firm = (storeObj('config').company || {}).name || 'BOSS';
  const parts = [(greeting || 'Good morning') + ' ' + (String(m.name || '').split(' ')[0] || '') + ',', '',
    'Here is your day from the Daily Job Tracker.', '',
    'YESTERDAY — ' + fmtDay(yday) + ' (' + doneY.length + ' of ' + was.length + ' done)'];
  if (doneY.length) parts.push('Completed:', ...doneY.map(line));
  if (openY.length) parts.push('Still open — carry these forward in DJT:', ...openY.map(line));
  if (!was.length) parts.push('  Nothing was on your list.');
  const refl = [['Learning', entry.learning], ['Breakdown', entry.breakdown], ['Breakthrough', entry.breakthrough]].filter((x) => x[1]);
  if (refl.length) parts.push('', 'What you wrote:', ...refl.map((x) => '  ' + x[0] + ': ' + String(x[1]).trim()));
  parts.push('', 'TODAY — ' + fmtDay(today) + ' (' + now.length + ' job' + (now.length === 1 ? '' : 's') + ')');
  if (now.length) parts.push(...now.map(line)); else parts.push('  Nothing is on your list yet.');
  const site = process.env.CRM_PUBLIC_URL || '';
  parts.push('', 'Open BOSS' + (site ? ' (' + site.replace(/\/$/, '') + ')' : '') + ' › Operations › DJT to tick off or carry forward.', '', '— ' + firm);
  const look = djtMailLook();
  const html = djtMail.selfLetterHtml({ firstName: String(m.name || '').split(' ')[0] || '', greeting, person: djtPerson(m), was, now, entry,
    ydayLabel: fmtDay(yday), todayLabel: fmtDay(today), firm, logo: look.src, site: site.replace(/\/$/, '') });
  return { subject: 'Your day: ' + now.length + ' job' + (now.length === 1 ? '' : 's') + ' today · ' + doneY.length + ' of ' + was.length + ' done yesterday',
    body: parts.join('\n'), html: { html, text: parts.join('\n'), inline: look.inline },
    today: now.length, doneY: doneY.length, totalY: was.length, openY: openY.length, was, now, entry };
}
/* ---- the DJT letters' look and the people in them (09-12-2026) ----
   The logo goes inside the mail (cid:) when it is an uploaded image, so Gmail and Outlook show it without
   fetching anything; a logo kept as a web address is linked. A very large upload is left out (the
   firm's name stands in its place) rather than making every morning letter heavy. */
const djtMail = require('./djt-mail');
function djtMailLook() {
  const logo = String(branding().logo || '');
  const m = /^data:(image\/(?:png|jpeg|gif));base64,([A-Za-z0-9+/=\s]+)$/.exec(logo);
  if (m && m[2].length < 400 * 1024) return { src: 'cid:boss-logo', inline: [{ cid: 'boss-logo', contentType: m[1], content: m[2].replace(/\s/g, '') }] };
  if (/^https:\/\//.test(logo)) return { src: logo, inline: [] };
  return { src: '', inline: [] };
}
/* A person's reporting managers: managerIds (the first is the primary), or the older parentUserId. */
function djtManagerIds(t) {
  const ids = Array.isArray(t.managerIds) && t.managerIds.length ? t.managerIds : (t.parentUserId ? [t.parentUserId] : []);
  return ids.filter((id) => id && id !== t.id);
}
/* A person's department, as named in Setup › Departments (the first, when there are several), or the
   older free-text department. */
function djtDepartment(t) {
  const all = (storeObj('config').departments) || [];
  const ids = Array.isArray(t.departments) ? t.departments : [];
  const name = ids.map((id) => (all.find((d) => d && d.id === id) || {}).name).filter(Boolean)[0] || t.department || '';
  return String(name).trim() || 'No department';
}
function djtPerson(t) {
  const team = storeRows('team');
  const boss = team.find((x) => x && x.id === djtManagerIds(t)[0]);
  return { name: t.name || '', designation: t.designation || t.role || '', department: djtDepartment(t), manager: boss ? boss.name || '' : '' };
}
/* Everybody below a manager in the reporting line, directly or further down — through every manager a
   person reports to, and safe against a loop in the line. */
function djtReportsUnder(managerId) {
  const team = storeRows('team').filter((t) => t && t.id && !t.deletedAt);
  const out = new Set(), queue = [managerId];
  while (queue.length) {
    const cur = queue.shift();
    team.forEach((t) => {
      if (t.id === managerId || out.has(t.id) || djtManagerIds(t).indexOf(cur) < 0) return;
      out.add(t.id); queue.push(t.id);
    });
  }
  return out;
}
/* A manager's team letters: one per department of the people below them who have a DJT day to report. */
function djtTeamLetters(manager, letters, today, greeting) {
  const under = djtReportsUnder(manager.id);
  if (!under.size) return [];
  const byDept = new Map();
  activeMembers().forEach((t) => {
    if (!under.has(t.id) || !letters.has(t.id)) return;
    const p = djtPerson(t), L = letters.get(t.id);
    if (!byDept.has(p.department)) byDept.set(p.department, []);
    byDept.get(p.department).push({ person: p, was: L.was, now: L.now, entry: L.entry });
  });
  const firm = (storeObj('config').company || {}).name || 'BOSS';
  const site = (process.env.CRM_PUBLIC_URL || '').replace(/\/+$/, '');
  const look = djtMailLook();
  return [...byDept.keys()].sort((a, b) => a.localeCompare(b)).map((department) => {
    const people = byDept.get(department).sort((a, b) => a.person.name.localeCompare(b.person.name));
    const d = { firstName: String(manager.name || '').split(' ')[0] || '', greeting, department, people, firm, logo: look.src, site,
      ydayLabel: fmtDay(addDays(today, -1)), todayLabel: fmtDay(today) };
    const done = people.reduce((n, p) => n + p.was.filter((w) => w.done).length, 0), planned = people.reduce((n, p) => n + p.was.length, 0);
    return { department, count: people.length,
      subject: 'Team DJT · ' + department + ': ' + done + ' of ' + planned + ' done yesterday · ' + people.length + ' ' + (people.length === 1 ? 'person' : 'people'),
      text: djtMail.teamLetterText(d), html: djtMail.teamLetterHtml(d), inline: look.inline };
  });
}
/* The letters are worked out once a day: after a pass that went through everybody, later ticks that day
   do nothing — unless the active team has changed since (somebody added), when it runs again; the ledger
   (claim) still keeps anybody from getting a letter twice. It used to work out every letter every 30 s,
   all day, to find each one already sent (15-12-2026). */
let djtSwept = { date: '', team: '' };
async function djtDailyEmails(now) {
  const when = djtMailTimes();
  if (now.mins < when.at) return;
  if (when.until !== null && now.mins >= when.until) return;      // too late for today's letter: it is not sent late
  const teamSig = activeMembers().map((m) => m.id).sort().join(',');
  if (djtSwept.date === now.date && djtSwept.team === teamSig) return;
  await djtDailyEmailsNow(now);
  djtSwept = { date: now.date, team: teamSig };
}
async function djtDailyEmailsNow(now) {
  const cfg = storeObj('config');
  if (generalSetting('djtDailyEmail') === false) return;
  const held = cfg.mailOutflow === false ? 'Email outflow is switched off' : '';
  const startsMonday = ((cfg.general || {}).weekStartsOn) !== 'Sunday';
  const letters = new Map();
  for (const m of activeMembers()) {
    const letter = djtDailyLetter(m, now.date, startsMonday, greetingAt(now.mins));
    if (!letter) continue;
    letters.set(m.id, letter);
    if (!claim('djt-daily:' + m.id + ':' + now.date, now.date)) continue;
    notifyInApp(m.id, { title: letter.subject, kind: 'djt-daily', view: 'djt', arg: now.date,
      body: letter.today + ' on today\'s list; yesterday ' + letter.doneY + ' of ' + letter.totalY + ' done' + (letter.openY ? ', ' + letter.openY + ' still open' : '') + '.' });
    const address = memberEmail(m);
    const r = held ? { ok: false, message: held + ' — nothing was sent.' } : await mailTo(address, letter.subject, letter.body, 'internal', letter.html);
    reminderLog({ kind: 'djt-daily', channel: 'email', userId: m.id, date: now.date, ok: r.ok, message: r.message || (address ? '' : 'no email address') });
  }
  /* TEAM LETTERS (09-12-2026). A manager is also sent the day of the people below them in the reporting
     line — directly or further down — one email per department. Setup › General › "DJT: team report
     email" turns these off without touching the personal letters. */
  if (generalSetting('djtTeamEmail') === false) return;
  for (const m of activeMembers()) {
    let team;
    try { team = djtTeamLetters(m, letters, now.date, greetingAt(now.mins)); } catch (e) { console.error('DJT team letter', e.message); continue; }
    for (const t of team) {
      if (!claim('djt-team:' + m.id + ':' + t.department.toLowerCase() + ':' + now.date, now.date)) continue;
      const address = memberEmail(m);
      const r = held ? { ok: false, message: held + ' — nothing was sent.' } : await mailTo(address, t.subject, t.text, 'internal', { html: t.html, text: t.text, inline: t.inline });
      reminderLog({ kind: 'djt-team', channel: 'email', userId: m.id, date: now.date, department: t.department, people: t.count, ok: r.ok, message: r.message || (address ? '' : 'no email address') });
    }
  }
}

let reminderRunning = false;
async function reminderTick(at) {
  if (reminderRunning) return;           // one tick at a time: a slow mail server must not overlap the next
  reminderRunning = true;
  try {
    const now = bizNow(at);
    await attendanceReminders(now);
    await dwtReminders(now);
    await insuranceRenewalReminders(now);
    await djtDailyEmails(now);
  } catch (e) { console.error('reminders:', e && e.message || e); }
  finally { remindersWrite(); reminderRunning = false; }
}
if (process.env.CRM_REMINDERS !== 'off' && process.env.CRM_REMINDERS !== 'manual') {
  setTimeout(() => reminderTick(), 5000);
  setInterval(() => reminderTick(), 30000).unref();
}
/* The test suites run with CRM_REMINDERS=manual: no timer, and a tick is
   run on request at a time of their choosing. Never available otherwise. */
if (process.env.CRM_REMINDERS === 'manual') {
  app.post('/api/reminders/run', checkApiKey, async (req, res) => {
    await reminderTick(req.body && req.body.at);
    res.json({ ok: true, log: reminders.log.slice(-50) });
  });
}

/* The page's side of push: the public key, and this device's subscription. */
app.get('/api/push/key', (req, res) => res.json({ publicKey: VAPID.publicKey }));
app.post('/api/push/subscribe', checkApiKey, (req, res) => {
  const member = memberOfUser(signedInUser(req));
  if (!member) return res.status(403).json({ error: 'this account is not linked to a team member' });
  const s = req.body && req.body.subscription;
  if (!s || typeof s.endpoint !== 'string' || !/^https:\/\//.test(s.endpoint) || !s.keys || !s.keys.p256dh || !s.keys.auth)
    return res.status(400).json({ error: 'that is not a push subscription' });
  const list = (reminders.subs[member.id] || []).filter((x) => x.endpoint !== s.endpoint);
  list.push({ endpoint: s.endpoint, keys: { p256dh: String(s.keys.p256dh), auth: String(s.keys.auth) }, at: new Date().toISOString() });
  reminders.subs[member.id] = list.slice(-10);
  remindersWrite();
  res.json({ ok: true, devices: reminders.subs[member.id].length });
});
app.post('/api/push/unsubscribe', checkApiKey, (req, res) => {
  const member = memberOfUser(signedInUser(req));
  if (!member) return res.status(403).json({ error: 'this account is not linked to a team member' });
  const endpoint = req.body && req.body.endpoint;
  reminders.subs[member.id] = (reminders.subs[member.id] || []).filter((x) => endpoint && x.endpoint !== endpoint);
  remindersWrite();
  res.json({ ok: true, devices: reminders.subs[member.id].length });
});
/* What went out: your own, or everybody's for an administrator. */
app.get('/api/reminders/log', checkApiKey, (req, res) => {
  const user = signedInUser(req);
  const member = memberOfUser(user);
  const all = user && user.role === 'admin';
  const rows = reminders.log.filter((r) => all || (member && r.userId === member.id)).slice(-300).reverse();
  res.json({ rows, devices: member ? (reminders.subs[member.id] || []).length : 0, timezone: BUSINESS_TZ, now: bizNow() });
});
/* A TEAM MEMBER'S DJT (17-12-2026). Asked for: "a user see their team member djt and also see the team
   member's team member djt and admin see all". The DJT page is drawn from the record stores, and a
   manager whose access scope is "own" is not sent their team's tasks, meetings, reviews or business —
   so a report's day showed empty. This sends, for one person below the asker in the reporting line
   (any manager mapping, every level down) and for the days asked, only the rows that day is drawn from,
   with clients and leads reduced to their names. Admins and scope "all" already hold everything. */
function djtBelow(managerId) {
  const team = storeRows('team'), out = new Set(), queue = [managerId], seen = new Set();
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    team.forEach((t) => { if (t && t.id && t.id !== managerId && !out.has(t.id) && djtManagerIds(t).includes(id)) { out.add(t.id); queue.push(t.id); } });
  }
  return out;
}
app.get('/api/djt/rows', checkApiKey, (req, res) => {
  const user = signedInUser(req);
  const v = access.viewer(user);
  const target = String(req.query.user || '');
  const day = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : '');
  const from = day(req.query.from), to = day(req.query.to);
  if (!target || !from || !to || to < from || addDays(from, 7) < to) return res.status(400).json({ error: 'user, from and to (at most a week) are needed' });
  if (!v.full) {
    if (!v.m || v.none) return res.status(403).json({ error: 'Not signed in as a team member.' });
    /* or somebody an administrator granted them sight of (Setup › Data Access & Visibility, 22-12-2026) */
    if (target !== v.m.id && !djtBelow(v.m.id).has(target) && !(v.granted && v.granted.has(target)))
      return res.status(403).json({ error: 'That person does not report to you, and you have not been given access to their data.' });
    if (!access.can(v, 'DST', 'view')) return res.status(403).json({ error: 'No access to the Daily Job Tracker.' });
  }
  const lo = addDays(from, -1), hi = addDays(to, 1);
  const inDays = (d) => !!d && d >= from && d <= to, near = (d) => !!d && d >= lo && d <= hi;
  const tasks = [], parents = new Map();
  storeRows('tasks').forEach((t) => {
    if (!t || t.deletedAt || !t.parentTaskId || !near(String(t.assignedDate || t.dueDate || '').slice(0, 10))) return;
    const p = storeRowById('tasks', t.parentTaskId);
    if (t.assignTo !== target && !(p && p.assignTo === target)) return;
    tasks.push(t);
    if (p) parents.set(String(p.id), p);
  });
  const meetings = storeRows('meetings').filter((m) => m && !m.deletedAt && inDays(m.scheduledDate) && meetingPeopleIds(m).includes(target));
  const reviews = storeRows('reviews').filter((r) => r && !r.deletedAt && inDays(r.meetingDate) && (storeRowById('clients', r.clientId) || {}).rmName === target);
  const businessEntries = storeRows('businessEntries').filter((b) => b && !b.deletedAt && b.createdBy === target && near(String(b.createdAt || '').slice(0, 10)));
  const hrLearning = storeRows('hrLearning').filter((r) => r && r.userId === target && inDays(r.date));
  const cids = new Set(), lids = new Set();
  [].concat(tasks, Array.from(parents.values()), meetings, reviews, businessEntries).forEach((r) => { if (r.clientId) cids.add(String(r.clientId)); if (r.leadId) lids.add(String(r.leadId)); });
  const clients = Array.from(cids).map((id) => storeRowById('clients', id)).filter(Boolean).map((c) => ({ id: c.id, cmsName: c.cmsName, rmName: c.rmName, branch: c.branch }));
  const leads = Array.from(lids).map((id) => storeRowById('leads', id)).filter(Boolean).map((l) => ({ id: l.id, firstName: l.firstName, lastName: l.lastName }));
  res.set('Cache-Control', 'no-store').json({ user: target, from, to,
    rows: { tasks: tasks.concat(Array.from(parents.values())), meetings, reviews, businessEntries, hrLearning, clients, leads } });
});
/* Attendance as the server sees it today, for the page to check itself against. */
app.get('/api/attendance/today', checkApiKey, (req, res) => {
  const member = memberOfUser(signedInUser(req));
  // An account with no team member behind it has no attendance to answer for.
  if (!member) return res.json({ member: false });
  const now = bizNow();
  const cfg = hrConfigNow();
  const rec = hrDayRecord(member.id, now.date);
  const leave = hrApprovedLeave(member.id, now.date);
  res.json({ userId: member.id, date: now.date, time: now.hhmm, punchedIn: hrEverIn(rec), open: !!hrOpen(rec),
    leave: leave ? { type: leave.type || '', half: hrLeaveIsHalf(leave, cfg) } : null, closed: hrClosedWhy(now.date, cfg) });
});

// Serve the CRM itself — one process, one command, no separate static host needed.
/* PAYOUT — mutual fund brokerage, L1–L7 sharing, settlements and the payment
   ledger. It was a separate app (WealthFlow) with its own logins; it now lives
   in payout/ and answers at /api/payout behind the same sign-in and API key as
   everything else. Its records are SQLite, in their own file beside data.json,
   so nothing here touches the CRM's store. payout/ is ES modules, so it is
   imported rather than required; a request that arrives in the moment before
   that finishes simply waits for it. */
process.env.CRM_PAYOUT_DB = process.env.CRM_PAYOUT_DB || path.join(path.dirname(DB_FILE), 'payout.db');
function payoutAccount(req) {
  const user = signedInUser(req);
  if (!user) return null;
  let name = '';
  try {
    const team = JSON.parse(store.team || '[]');
    const member = Array.isArray(team) ? team.find((t) => t && t.id === user.member_id) : null;
    name = (member && (member.name || member.fullName)) || '';
  } catch (e) { /* no name, then: the payout module makes one from the email */ }
  return { email: user.email, role: user.role, name };
}
const payoutRouter = import('./payout/index.js')
  .then((m) => m.createPayoutRouter({ currentAccount: payoutAccount }));
payoutRouter.catch((err) => console.error('Payout module failed to load:', err));
app.use('/api/payout', checkApiKey, (req, res, next) => {
  payoutRouter.then((router) => router(req, res, next),
    () => res.status(503).json({ error: 'The payout module did not start. See the server log.' }));
});

/* THE PARTNER JOURNEY — the session reminders, the ARN / EUIN expiry
   warnings and the prospect's own form, which all have to work with no
   CRM tab open. See partner-journey.js. */
const partnerJourney = require('./partner-journey').install({ app, storeList, storeValue, putList, writeToDisk, sendMail, checkApiKey,
  dataDir: path.dirname(DB_FILE) });
/* The partner's own login and the one empanelment form (B2B changes 3).
   A door of its own, with accounts of its own: see partner-portal.js. */
require('./partner-portal').install({ app, storeList, storeValue, putList, writeToDisk,
  pj: partnerJourney, publicDir: path.join(__dirname, 'public') });
/* RIA AI — DATA ANALYSIS: the Python analysis service and its routes
   (ria-bridge.js, ria/). */
const riaBridge = require('./ria-bridge').install({ app, checkApiKey, signedInUser, access, rawStore: (k) => store[k], storeList,
  dataDir: path.dirname(DB_FILE), aiAsk, firmName: () => branding().name, platform: () => aiPlatform });
/* RIA AI / LEXI — the configuration-driven AI platform (ai-platform.js):
   engines, features, routing, prompts, task models, financial parameters,
   data sources and the knowledge base, all managed in Setup. */
aiPlatform = require('./ai-platform').install({ app, checkApiKey, signedInUser, access, storeList, dataDir: path.dirname(DB_FILE), aiAudit,
  extract: riaBridge.extract,
  gateway: {
    isModel: isAiModel, usable: aiUsable, name: aiName, models: aiModelIds,
    ask: ({ system, question, req, task }, cb) => aiRoute({ connector: 'auto', system, messages: [{ role: 'user', content: question }],
      maxTokens: 600, temperature: 0.2, req, source: 'prompt-test', task }, cb),
  } });
/* LEXI — THE AGENTS: the Python orchestrator (lexi/) plans and calculates;
   every BOSS tool runs here as the person who asked, and nothing at level 3
   or above runs without an approval this server issued (lexi-bridge.js). */
const lexiBridge = require('./lexi-bridge').install({ app, checkApiKey, signedInUser, access, storeList,
  saveList: (key, list) => {
    const before = store[key];
    const next = stampRows(storeList(key), list);
    store[key] = JSON.stringify(next);
    writeHistory(key, before, next, 'LEXI');
    storeRevision++;
    writeToDisk();
    publishChange([key], 'server');
  },
  notify: notifyInApp, dataDir: path.dirname(DB_FILE), platform: () => aiPlatform, ria: riaBridge.scoped,
  aiRoute, aiUsable, modelsUsable: () => gatewayState().usable.length > 0, knowledge: riaBridge.knowledge, market: () => marketIntel,
  config: () => storeObj('config'), sms: () => smsGateway });
process.on('exit', () => lexiBridge.stop());
/* MARKET INTELLIGENCE: the dashboard, watchlists, alerts, research and predictions (market-intel.js). */
const marketIntel = require('./market-intel').install({ app, checkApiKey, signedInUser, access, marketQuote, marketCandles, marketSearch, navList,
  health: () => Object.assign({ host: (() => { try { return new URL(MARKET_URL).host; } catch (e) { return ''; } })(), kind: process.env.CRM_MARKET_URL ? 'configured feed' : 'public feed (usually delayed)' }, marketHealth),
  source: MARKET_SOURCE, dataDir: path.dirname(DB_FILE), notify: notifyInApp, aiAsk, platform: () => aiPlatform, storeList });
/* The separate partner login is gone: partners sign in to BOSS itself
   (Setup › Partner Levels). An old link or bookmark lands on the one
   sign-in page rather than on nothing. */
app.get(['/partner', '/partner/login', '/partner/setup'], (req, res) => res.redirect('/login'));
app.get('/partner-form', (req, res) => {
  res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, 'public', 'partner-form.html'));
});

/* The page and its scripts, compressed once per version of each file and
   kept: the page alone is 6 MB, about a sixth of that compressed. Revalidated
   on every load as before (max-age=0 + ETag), so a deploy is picked up at once. */
/* THE PAGE KNOWS WHICH BUILD IT IS (19-11-2026).

   A page used to ask the server which build it was (/api/build) after it
   opened. A copy of an older page — restored by the browser from its cache,
   or one whose first ask failed — asked, got today's answer, and its saves
   went through as current: old code, including the clash question an older
   build still asked ("yours: blank"), writing over today's. Now the build is
   written into the page as it is sent. An old copy carries its old build,
   its saves are refused as outdated, and what it changed is sent after a
   reload. The page is never used from cache without asking (no-cache). */
const pageCache = { key: '', raw: null, gz: null };
function stampedPage(cb) {
  const file = path.join(PUBLIC_DIR, 'index.html');
  fs.stat(file, (err, st) => {
    if (err) return cb(err);
    const key = BUILD_ID + '-' + st.size + '-' + Math.round(st.mtimeMs);
    if (pageCache.key === key) return cb(null, pageCache);
    fs.readFile(file, 'utf8', (e2, html) => {
      if (e2) return cb(e2);
      const stamp = '<script>window.CRM_BUILD=' + JSON.stringify(BUILD_ID) + ';window.CRM_BUILD_STAMPED=true;</script>';
      let out = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + stamp) : stamp + html;
      out = versionAssetUrls(out);
      const raw = Buffer.from(out, 'utf8');
      zlib.gzip(raw, { level: 9 }, (e3, gz) => {
        if (e3) return cb(e3);
        Object.assign(pageCache, { key, raw, gz, br: null, tag: 'W/"p-' + key.replace(/[^\w-]/g, '') + '"' });
        /* The brotli copy takes some seconds at its best setting; it is made in the background and served
           from when it is ready — gzip until then. */
        zlib.brotliCompress(raw, brotliOpts(11, raw.length), (e4, br) => { if (!e4 && pageCache.key === key) pageCache.br = br; });
        cb(null, pageCache);
      });
    });
  });
}
/* THE PAGE'S OWN SCRIPTS ARE ASKED FOR ONCE PER VERSION (09-12-2026). Each of the ~20 script and style
   files the page loads was asked about again on every open (max-age=0), one round trip each before
   anything ran. The page now names each with its version (?v=size-mtime), and a named version is kept by
   the browser for a year: a deploy that changes a file changes its name, so it is fetched at once. */
const assetVersions = new Map();
function assetVersion(rel) {
  try {
    const file = path.join(PUBLIC_DIR, rel);
    if (file.indexOf(PUBLIC_DIR + path.sep) !== 0) return '';
    const st = fs.statSync(file);
    return st.isFile() ? st.size.toString(36) + '-' + Math.round(st.mtimeMs).toString(36) : '';
  } catch (e) { return ''; }
}
function versionAssetUrls(html) {
  return html.replace(/(<script\b[^>]*\bsrc="|<link\b[^>]*\bhref=")\/([A-Za-z0-9_\/.-]+\.(?:js|css))"/g, (m, pre, rel) => {
    if (rel === 'config.js') return m;                // written per sign-in, never kept
    const v = assetVersion(rel);
    if (v) assetVersions.set('/' + rel, v);
    return v ? pre + '/' + rel + '?v=' + v + '"' : m;
  });
}
function sendPage(req, res, next) {
  stampedPage((err, pg) => {
    if (err) return next(err);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('ETag', pg.tag);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.get('If-None-Match') === pg.tag) { res.status(304); return res.end(); }
    const br = pg.br && acceptsBrotli(req), gz = !br && acceptsGzip(req), body = br ? pg.br : gz ? pg.gz : pg.raw;
    if (br) res.setHeader('Content-Encoding', 'br');
    else if (gz) res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', body.length);
    res.status(200);
    return req.method === 'HEAD' ? res.end() : res.end(body);
  });
}
/* SKILL DEVELOPMENT CENTER (01-12-2026, taken from the FreedomLifex build):
   courses with per-course access, thumbnails and covers, the graded course
   assignment (skill-center-server.js), and its training-video library
   (lms-videos.js). No S3 here: videos and images are kept on the server's
   disk and streamed with byte ranges. They are kept in MEDIA_ROOT, NOT in the
   data folder: every deploy copies the data folder whole and keeps twenty
   copies (deploy/boss-finowise/autodeploy.sh), which training videos of a GB
   each would fill the disk with. On the server the data folder is
   /home/finowise-b2c/data, so the videos go to /home/finowise-b2c/media.
   CRM_MEDIA_DIR sets the place outright. */
const MEDIA_ROOT = process.env.CRM_MEDIA_DIR
  || (path.basename(path.dirname(DB_FILE)) === 'data' ? path.join(path.dirname(path.dirname(DB_FILE)), 'media') : path.join(path.dirname(DB_FILE), 'media'));
var sdcServer = require('./skill-center-server').install({ app, checkApiKey, signedInUser, storeList, storeValue,
  dataDir: MEDIA_ROOT, s3: null, cluster: null, preload: null, putList, writeToDisk,
  // Lesson videos kept in OneDrive play through the Microsoft 365 connection (Setup → Connections).
  microsoft: () => { const c = connections.outlook; return c ? { config: c.config || {}, secrets: c.secrets || {}, enabled: !!c.enabled } : null; } });
/* CLIENT DOCUMENTS IN ONEDRIVE (08-12-2026): CIF documents are stored in the firm's OneDrive, one folder
   per client; BOSS keeps only the notes (client-docs-server.js). A file OneDrive cannot take at once waits
   in MEDIA_ROOT/client-docs-queue (outside the data folder, so never copied into the deploy backups). */
var clientDocs = require('./client-docs-server').install({ app, checkApiKey, signedInUser, store, storeList, storeValue, putList, writeToDisk,
  publishChange, access, queueDir: process.env.CRM_DOCS_QUEUE_DIR || path.join(MEDIA_ROOT, 'client-docs-queue'),
  microsoft: () => { const c = connections.outlook; return c ? { config: c.config || {}, secrets: c.secrets || {}, enabled: !!c.enabled } : null; } });
/* SMS sent for real through the SMS Gateway connector (Twilio) — sms-gateway.js. */
var smsGateway = require('./sms-gateway').install({ app, checkApiKey, signedInUser, conn: () => connections.sms });
/* NSE's own MCP servers (nse-mcp.js): Setup › Connections › Market Data › NSE Market Data (MCP); market questions in
   BOSS AI answered from them through whichever model is connected; Nifty in the Market Snapshot. */
var nseMcp = require('./nse-mcp').install({ app, checkApiKey, signedInUser,
  conn: () => connections.nsemcp,
  aiRoute: (opts, cb) => aiRoute(opts, cb),
  isAdmin: (req) => { const u = signedInUser(req); return !!(u && access.viewer(u).full); },
  chatAllowed: (req) => { if (!aiPlatform) return { ok: true }; const who = aiPlatform.whoOf(req); const f = aiPlatform.featureCheck(who, 'chat'); return f.ok ? { ok: true } : { ok: false, why: f.why }; } });
/* CAMS and KFintech mails read from the Outlook mailbox and imported by themselves (rta-mail.js). The files
   wait in the data folder, never the web folder, until an admin's page has imported them. */
var rtaMail = require('./rta-mail').install({ app, checkApiKey, signedInUser, access,
  dir: process.env.CRM_RTA_MAIL_DIR || path.join(path.dirname(DB_FILE), 'rta-mail'),
  microsoft: () => { const c = connections.outlook; return c ? { config: c.config || {}, secrets: c.secrets || {}, enabled: !!c.enabled } : null; } });
require('./lms-videos').install({ app, express, checkApiKey, signedInUser, storeList, store, writeToDisk, writeHistory, publishChange,
  isPartnerSide: () => false, s3: null, dataDir: MEDIA_ROOT }).useSkillCenter(sdcServer);
/* WEBINAR MANAGEMENT (12-12-2026): webinars.js — admin API, the website's public API,
   registration → lead / client, verification, secure join, attendance, Q&A, MIS. */
/* NSE MF Invest (nse-mf.js): reports from the firm's NSE NMF II account, and (nse-orders.js) orders
   placed on it from BOSS. Its credential sits in connections.json, sealed like every other connector's. */
const nseMf = require('./nse-mf').install({ app, checkApiKey, signedInUser, access, storeList, storeValue, putList, writeToDisk, dataDir: path.dirname(DB_FILE),
  connGet: (id) => connections[id], connPut: (id, v) => { connections[id] = v; writeConnections(); } });
require('./webinars').install({ app, pps: partnerJourney.pps, checkApiKey, signedInUser, access, storeList, putList, writeToDisk, sendMail,
  dataDir: path.dirname(DB_FILE), callerIp, leadBranch: websiteLeadBranch, leadRm: websiteLeadRm, leadId: websiteLeadId, ADDRESS_RE });
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const p = req.path;
  if (p === '/' || p === '/index.html' || (!/\.[a-z0-9]+$/i.test(p) && !/^\/api\//.test(p))) return sendPage(req, res, next);
  next();
});
const gzFiles = new Map();
/* A file asked for by the version the page named is kept by the browser; any other ask is checked again. */
function assetCacheHeader(req) {
  const v = req.query && req.query.v;
  return v && assetVersions.get(req.path) === v ? 'public, max-age=31536000, immutable' : 'public, max-age=0';
}
app.use((req, res, next) => {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || !acceptsGzip(req)) return next();
  const p = req.path;
  if (!/\.(js|css)$/i.test(p)) return next();
  let file;
  try { file = path.join(PUBLIC_DIR, decodeURIComponent(p)); } catch (e) { return next(); }
  if (file.indexOf(PUBLIC_DIR + path.sep) !== 0) return next();
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return next();
    const tag = 'W/"gz-' + st.size.toString(16) + '-' + Math.round(st.mtimeMs).toString(16) + '"';
    const type = /\.html$/i.test(file) ? 'text/html; charset=utf-8' : /\.css$/i.test(file) ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8';
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Cache-Control', assetCacheHeader(req));
    res.setHeader('ETag', tag);
    if (req.get('If-None-Match') === tag) { res.status(304); return res.end(); }
    const wantBr = acceptsBrotli(req);
    const send = (hit) => {
      const br = wantBr && hit.br, body = br ? hit.br : hit.gz;
      res.setHeader('Content-Type', type); res.setHeader('Content-Encoding', br ? 'br' : 'gzip'); res.setHeader('Content-Length', body.length);
      res.status(200); return req.method === 'HEAD' ? res.end() : res.end(body);
    };
    const hit = gzFiles.get(file);
    if (hit && hit.tag === tag) return send(hit);
    fs.readFile(file, (e2, buf) => {
      if (e2) return next();
      zlib.gzip(buf, { level: 9 }, (e3, gz) => {
        if (e3) return next();
        const entry = { tag, gz, br: null };
        gzFiles.set(file, entry);
        zlib.brotliCompress(buf, brotliOpts(11, buf.length), (e4, br) => { if (!e4) entry.br = br; });
        send(entry);
      });
    });
  });
});
app.use(express.static(PUBLIC_DIR));
app.get('/*splat', (req, res, next) => sendPage(req, res, next));

const HOST = process.env.HOST || '0.0.0.0'; // in production bind to 127.0.0.1 so only nginx can reach it
repairFqOnLeads();
try { if (mergeDuplicateReviews()) writeToDisk(); } catch (e) { console.error('Merging duplicate reviews failed:', e && e.message); }
try { if (restoreDwtRemoved()) writeToDisk(); } catch (e) { console.error('Restoring DWT items failed:', e && e.message); }
try { if (restoreConversionHistory()) writeToDisk(); } catch (e) { console.error('Restoring conversion history failed:', e && e.message); }
try { if (mergeBranches()) writeToDisk(); } catch (e) { console.error('Merging branch names failed:', e && e.message); }
deltaLoad();
/* Stopped (a deploy, a restart): a data write under way is let finish — it used to be cut off, and the
   file swap only kept the old one — and the list versions are kept for after the restart. */
let stopping = false;
function stopCleanly(sig) {
  if (stopping) return;
  stopping = true;
  /* Every save is already in data.json or its journal (written as it happens), so stopping at any moment
     loses nothing. data.json is still made whole before exiting, so that the file on its own is complete
     whenever the server is stopped — for older code put back by a rollback, or a copy taken of it alone.
     Given 60 s; if that runs out the journal is replayed at the next start. */
  try { notifyFlushNow(); } catch (e) { console.error('Notifications at stop:', e.message); }
  let gone = false;
  const finish = () => {
    if (gone) return;
    gone = true;
    try { if (JOURNAL_ON && jFd !== null) journalChanges(); } catch (e) { console.error('Journal at stop:', e.message); }
    deltaSave();
    process.exit(0);
  };
  setTimeout(finish, 60000).unref();
  try { compactStore(finish); } catch (e) { console.error('Writing data.json at stop failed:', e.message); finish(); }
}
process.on('SIGTERM', () => stopCleanly('SIGTERM'));
process.on('SIGINT', () => stopCleanly('SIGINT'));
app.listen(PORT, HOST, (err) => {
  /* Express 5 hands a failed listen (the port already taken — an old copy
     still running) to this callback instead of throwing. Said, and stopped:
     otherwise the old copy keeps answering and the new code never runs. */
  if (err) { console.error('BOSS could not start on port ' + PORT + ': ' + (err.code || err.message)); process.exit(1); }
  console.log(`BOSS server running on http://localhost:${PORT}`);
  console.log(`Database file: ${DB_FILE}`);
  console.log(API_KEY ? 'API key protection: ENABLED' : 'API key protection: DISABLED (set CRM_API_KEY env var before real deployment)');
});
