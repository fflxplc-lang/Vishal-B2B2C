'use strict';
/* NSE MF INVEST (NMF II) — a read-only connection to the firm's account on
   NSE's mutual fund platform (Protocol for Non-NEAT Front End, v1.9.8).

   WHAT IT DOES
     Pulls, on demand or every few hours:
       orders   ORDER_STATUS and PROV_ORDERS (purchase, redemption, SIP and
                XSIP instalments), kept by order id with every status change
       sips     SIP_REG_REPORT and XSIP_REG_REPORT registrations
       nav      MASTER_DOWNLOAD file_type NAV, the platform's NAV file. It is
                also BOSS's NAV source when AMFI's list cannot be read.
     Each order and SIP is matched to a BOSS client by the client's UCC No.
     (the NSE client_code), then by email, then by mobile. Nothing is ever
     sent to NSE except report requests: no order is placed, no client is
     created, nothing is changed on the platform.

   CREDENTIALS
     NSE issues four values: Login User ID (the Member Desk login), Member
     Code, API Secret and API Member License Key. The first two are config;
     the last two are secrets, held sealed in connections.json by server.js
     and never returned to a browser. Every request carries
       memberId:      the Member Code
       Authorization: Basic base64(<Login User ID>:<Encrypted Password>)
     where Encrypted Password = base64(iv::salt::AES-128(<API Secret>|<random>))
     keyed by the License Key (PBKDF2-SHA1, 1000 rounds, 128-bit key, the
     salt and iv as 32 hex characters, CBC). NSE also requires the calling
     server's static IP to be registered against the login (up to four), and
     answers 403 "Invalid authorization header or IP Address not mapped with
     user." until it is.

   WHERE IT IS STORED
     nse-mf.json beside data.json (mode 600): it holds clients' names, emails
     and mobiles from the reports, which no colleague's browser should load
     wholesale. Only an administrator reaches any of it. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const zlib = require('zlib');

const HOSTS = { uat: 'https://nseinvestuat.nseindia.com', live: 'https://www.nseinvest.com' };
const CONN_ID = 'nsemf:main';
const AUTO_EVERY = 6 * 3600 * 1000;
const MAX_PULL_DAYS = 92;
const ORDER_WINDOW = 7;    // ORDER_STATUS: "Maximum Date range should be 7 days"
const SIP_WINDOW = 31;     // SIP / XSIP registration reports: "31 days gap between two dates"
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0';

/* ---- the Encrypted Password ------------------------------------------- */
function encryptedPassword(apiSecret, licenseKey, fixed) {
  const f = fixed || {};
  const salt = f.salt || crypto.randomBytes(16).toString('hex');
  const iv = f.iv || crypto.randomBytes(16).toString('hex');
  const rnd = f.rnd || String(crypto.randomInt(1000000000, 9999999999));
  const key = crypto.pbkdf2Sync(Buffer.from(String(licenseKey), 'utf8'), Buffer.from(salt, 'hex'), 1000, 16, 'sha1');
  const c = crypto.createCipheriv('aes-128-cbc', key, Buffer.from(iv, 'hex'));
  const enc = Buffer.concat([c.update(String(apiSecret) + '|' + rnd, 'utf8'), c.final()]).toString('base64');
  return Buffer.from(iv + '::' + salt + '::' + enc, 'utf8').toString('base64');
}
/* The reverse, for the tests' stand-in NSE and for nobody else. */
function decryptPassword(encrypted, licenseKey) {
  const [iv, salt, enc] = Buffer.from(String(encrypted), 'base64').toString('utf8').split('::');
  const key = crypto.pbkdf2Sync(Buffer.from(String(licenseKey), 'utf8'), Buffer.from(salt, 'hex'), 1000, 16, 'sha1');
  const d = crypto.createDecipheriv('aes-128-cbc', key, Buffer.from(iv, 'hex'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}

/* ---- dates -------------------------------------------------------------- */
const DAY = 86400000;
const istYmd = (t) => new Date((t == null ? Date.now() : t) + 330 * 60000).toISOString().slice(0, 10);
const ymdMs = (ymd) => Date.parse(ymd + 'T00:00:00Z');
const toDmy = (ymd) => ymd.slice(8, 10) + '-' + ymd.slice(5, 7) + '-' + ymd.slice(0, 4);
const okYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(ymdMs(s));
function windows(from, to, days) {
  const out = [];
  for (let a = ymdMs(from); a <= ymdMs(to); a += days * DAY) {
    const b = Math.min(a + (days - 1) * DAY, ymdMs(to));
    out.push([new Date(a).toISOString().slice(0, 10), new Date(b).toISOString().slice(0, 10)]);
  }
  return out;
}
const MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
/* NSE writes dates three ways: 21/08/2026, 21-08-2026 and 28 MAR 2025. */
function normDate(s) {
  const v = String(s || '').trim();
  let m = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/.exec(v);
  if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  m = /^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-](\d{4})/.exec(v);
  if (m && MON[m[2].toUpperCase()]) return m[3] + '-' + String(MON[m[2].toUpperCase()]).padStart(2, '0') + '-' + m[1].padStart(2, '0');
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? m[0] : '';
}
const blank = (v) => { const s = String(v == null ? '' : v).trim(); return s === '-' ? '' : s; };
const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return isFinite(n) ? n : null; };

function install(deps) {
  const { app, checkApiKey, signedInUser, storeList, dataDir, connGet, connPut } = deps;
  const FILE = path.join(dataDir, 'nse-mf.json');
  let db = { orders: {}, sips: {}, nav: null, pulls: [], audit: [], lastAuto: '' };
  try { db = Object.assign(db, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { /* first run */ }
  let saving = false, again = false;
  function save() {
    if (saving) { again = true; return; }
    saving = true;
    const tmp = FILE + '.tmp';
    fs.writeFile(tmp, JSON.stringify(db), { mode: 0o600 }, (err) => {
      const done = () => { saving = false; if (again) { again = false; save(); } };
      if (err) { console.error('nse-mf.json:', err.message); return done(); }
      fs.rename(tmp, FILE, (e2) => { if (e2) console.error('nse-mf.json:', e2.message); done(); });
    });
  }

  /* ---- the connection's settings ---- */
  function conn() {
    const c = connGet(CONN_ID) || {};
    return { config: Object.assign({ env: 'uat', loginId: '', memberCode: '', enabled: false, autoPull: false }, c.config || {}),
      secrets: c.secrets || {}, status: c.status || '', lastTestAt: c.lastTestAt || '', lastTestOk: !!c.lastTestOk, lastTestMessage: c.lastTestMessage || '' };
  }
  function baseUrl(cfg) {
    // NSE_MF_URL points the whole connection at a stand-in (the tests). Production is one of NSE's two hosts.
    return (process.env.NSE_MF_URL || HOSTS[cfg.env === 'live' ? 'live' : 'uat']).replace(/\/+$/, '');
  }
  function missing(c) {
    const m = [];
    if (!c.config.loginId) m.push('Login User ID');
    if (!c.config.memberCode) m.push('Member Code');
    if (!c.secrets.apiSecret) m.push('API Secret');
    if (!c.secrets.licenseKey) m.push('API Member License Key');
    return m;
  }
  function headers(c) {
    const pwd = encryptedPassword(c.secrets.apiSecret, c.secrets.licenseKey);
    return {
      'Content-Type': 'application/json',
      memberId: String(c.config.memberCode),
      Authorization: 'Basic ' + Buffer.from(c.config.loginId + ':' + pwd, 'utf8').toString('base64'),
      // NSE's edge blocks requests that do not look like its Postman collection's (NSE Invest API FAQ 1.4).
      'User-Agent': UA, Accept: '*/*', 'Accept-Language': 'en-US', 'Accept-Encoding': 'gzip, deflate, br', Connection: 'keep-alive',
    };
  }
  /* One POST to NSE. Resolves with what came back, whatever it was; rejects only when nothing did. */
  function nseCall(c, report, body) {
    const url = new URL(baseUrl(c.config) + '/nsemfdesk/api/v2/reports/' + report);
    const data = Buffer.from(JSON.stringify(body || {}), 'utf8');
    const lib = url.protocol === 'http:' ? http : https;
    return new Promise((resolve, reject) => {
      const req = lib.request(url, { method: 'POST', headers: Object.assign(headers(c), { 'Content-Length': data.length }), timeout: 60000, minVersion: 'TLSv1.2' }, (res) => {
        const chunks = []; let size = 0;
        res.on('data', (d) => { size += d.length; if (size > 60 * 1024 * 1024) { req.destroy(new Error('NSE sent more than 60 MB')); return; } chunks.push(d); });
        res.on('end', () => {
          let buf = Buffer.concat(chunks);
          const ce = String(res.headers['content-encoding'] || '').toLowerCase();
          try {
            if (ce === 'gzip') buf = zlib.gunzipSync(buf);
            else if (ce === 'deflate') buf = zlib.inflateSync(buf);
            else if (ce === 'br') buf = zlib.brotliDecompressSync(buf);
          } catch (e) { return reject(new Error('NSE’s reply could not be decompressed: ' + e.message)); }
          const text = buf.toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch (e) { /* a file, or an error page */ }
          resolve({ status: res.statusCode, json, text, buf, type: String(res.headers['content-type'] || ''), disposition: String(res.headers['content-disposition'] || '') });
        });
      });
      req.on('timeout', () => req.destroy(new Error('NSE did not answer within 60 seconds')));
      req.on('error', reject);
      req.end(data);
    });
  }
  /* What a reply means, in NSE's own words where it gave some. */
  function readReply(r) {
    const j = r.json || {};
    const said = blank(j.message || j.error_remark || j.response_status_remarks || j.error || '');
    if (r.status === 403) return { ok: false, auth: true, message: 'NSE refused the sign-in (403)' + (said ? ': “' + said + '”' : '') + '. Check the Login User ID, Member Code, API Secret and License Key, the environment (UAT or Live), and that this server’s public IP is registered with NSE for this login.' };
    if (r.status >= 400) return { ok: false, message: 'NSE answered ' + r.status + (said ? ': “' + said + '”' : (r.text ? ': ' + r.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '')) };
    if (!r.json) return { ok: true, file: true };
    if (String(j.response_status || '').toUpperCase() === 'F') {
      if (/no record|no data|not found/i.test(said)) return { ok: true, rows: [] };
      return { ok: false, message: 'NSE: “' + (said || 'request failed') + '”' };
    }
    return { ok: true, rows: Array.isArray(j.report_data) ? j.report_data : [] };
  }

  /* ---- what is kept from each report ---- */
  const ORDER_KEEP = ['order_id', 'order_time', 'settlement_id', 'client_code', 'first_applicant_name', 'scheme_code', 'scheme_name', 'isin',
    'transaction_type', 'amount', 'quantity', 'transaction_mode', 'folio_no', 'order_status', 'order_remark', 'settlement_type', 'order_type',
    'order_sub_type', 'sip_registration_no', 'sip_registration_date', 'first_order', 'investment_type', 'euin_code', 'sub_broker_arn_code',
    'mobile_no', 'email', 'member_unique_id', 'instalment_no', 'login_id'];
  function keepOrder(row, report, now) {
    const id = blank(row.order_id);
    if (!id) return false;
    const old = db.orders[id];
    // A provisional row never overwrites what the confirmed report already said.
    if (old && old.report === 'ORDER_STATUS' && report === 'PROV_ORDERS') return false;
    const o = {};
    ORDER_KEEP.forEach((k) => { if (row[k] != null) o[k] = blank(row[k]); });
    o.date = normDate(row.order_date || row.request_date);
    o.amountNum = num(o.amount); o.unitsNum = num(o.quantity);
    o.report = report;
    const rec = Object.assign({ firstSeen: now, history: [] }, old || {}, o, { updatedAt: now });
    const was = old ? (old.order_status || '') + ' · ' + (old.order_remark || '') : '';
    const is = (o.order_status || '') + ' · ' + (o.order_remark || '');
    if (was !== is) rec.history = (rec.history || []).concat([{ at: now, status: o.order_status || '', remark: o.order_remark || '', report }]).slice(-20);
    db.orders[id] = rec;
    return !old ? 'new' : was !== is ? 'changed' : 'same';
  }
  const SIP_KEEP = ['status', 'client_code', 'client_name', 'amc_name', 'rta_scheme_code', 'scheme_name', 'frequency_type', 'installments_amount',
    'no_of_installments', 'folio_number', 'euin', 'euin_no', 'sub_broker_arn_code', 'sub_broker_arn', 'nse_mandate_id', 'first_order_today',
    'remarks', 'primary_holder_email', 'primary_holder_mobile', 'member_unique_id', 'entry_by'];
  function keepSip(row, kind, now) {
    const id = blank(kind === 'XSIP' ? row.xsip_registration_no : (row.sip_reg_number || row.sip_reg_no));
    if (!id) return false;
    const old = db.sips[id];
    const s = { kind, regNo: id };
    SIP_KEEP.forEach((k) => { if (row[k] != null) s[k] = blank(row[k]); });
    s.regDate = normDate(kind === 'XSIP' ? row.xsip_registration_date : row.sip_reg_date);
    s.startDate = normDate(row.start_date); s.endDate = normDate(row.end_date);
    s.amountNum = num(s.installments_amount);
    const rec = Object.assign({ firstSeen: now }, old || {}, s, { updatedAt: now });
    db.sips[id] = rec;
    return !old ? 'new' : (old.status !== s.status ? 'changed' : 'same');
  }

  /* ---- NAV: a pipe-separated file with no header row ----
     NSE does not print the NAV file's columns in the API document (it points
     to a circular), so each line is read by what its fields look like: the
     ISINs (INF…), the date, the NAV (the last plain decimal), the scheme name
     (the longest field with letters) and the scheme code (the first field). */
  function parseNav(text) {
    const rows = []; let skipped = 0;
    const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
    lines.forEach((line) => {
      const f = line.split('|').map((x) => x.trim());
      const isin = f.filter((x) => /^INF[A-Z0-9]{9}$/i.test(x)).map((x) => x.toUpperCase());
      const date = f.map(normDate).find(Boolean) || '';
      const navs = f.filter((x) => /^\d+\.\d+$/.test(x)).map(Number).filter((n) => n > 0);
      const name = f.filter((x) => /[A-Za-z]{3}/.test(x) && !/^INF[A-Z0-9]{9}$/i.test(x) && !normDate(x)).sort((a, b) => b.length - a.length)[0] || '';
      if (!navs.length || (!isin.length && !name)) { skipped++; return; }
      rows.push({ code: f[0] || '', isin, name, nav: navs[navs.length - 1], date });
    });
    return { rows, skipped, lines: lines.length, sample: lines.slice(0, 3) };
  }

  /* ---- a pull ---- */
  let running = null;
  async function pull(opts, who) {
    if (running) throw Object.assign(new Error('A pull is already running. Wait for it to finish.'), { code: 409 });
    const c = conn();
    const miss = missing(c);
    if (miss.length) throw Object.assign(new Error('Fill in ' + miss.join(', ') + ' in NSE MF Invest › Settings first.'), { code: 400 });
    const what = (opts.what && opts.what.length ? opts.what : ['orders', 'sips', 'nav']).filter((w) => ['orders', 'sips', 'nav'].includes(w));
    const to = opts.to, from = opts.from;
    const log = { at: new Date().toISOString(), by: who || 'automatic', from, to, what, calls: 0, counts: {}, errors: [] };
    running = log;
    const now = log.at;
    const note = (k, r) => { log.counts[k] = log.counts[k] || { new: 0, changed: 0, same: 0 }; if (r) log.counts[k][r]++; };
    const stopOnAuth = (rr) => { if (rr.auth) { log.errors.push(rr.message); throw Object.assign(new Error(rr.message), { auth: true }); } };
    try {
      if (what.includes('orders')) {
        for (const report of ['PROV_ORDERS', 'ORDER_STATUS']) {
          for (const [a, b] of windows(from, to, ORDER_WINDOW)) {
            log.calls++;
            const rr = readReply(await nseCall(c, report, { from_date: a, to_date: b, trans_type: 'ALL', order_type: 'ALL', sub_order_type: 'ALL',
              client_code: '', order_status: '', settlement_type: '', order_ids: '', member_unique_ids: '' }));
            stopOnAuth(rr);
            if (!rr.ok) { log.errors.push(report + ' ' + a + '…' + b + ': ' + rr.message); continue; }
            (rr.rows || []).forEach((row) => note('orders', keepOrder(row, report, now)));
          }
        }
      }
      if (what.includes('sips')) {
        for (const [report, kind] of [['SIP_REG_REPORT', 'SIP'], ['XSIP_REG_REPORT', 'XSIP']]) {
          for (const [a, b] of windows(from, to, SIP_WINDOW)) {
            log.calls++;
            const body = kind === 'XSIP' ? { xsip_reg_id: '', client_code: '', from_date: toDmy(a), to_date: toDmy(b), member_unique_ids: '' }
              : { sip_reg_id: '', client_code: '', from_date: toDmy(a), to_date: toDmy(b), member_unique_ids: '' };
            const rr = readReply(await nseCall(c, report, body));
            stopOnAuth(rr);
            if (!rr.ok) { log.errors.push(report + ' ' + a + '…' + b + ': ' + rr.message); continue; }
            (rr.rows || []).forEach((row) => note('sips', keepSip(row, kind, now)));
          }
        }
      }
      if (what.includes('nav')) {
        log.calls++;
        const r = await nseCall(c, 'MASTER_DOWNLOAD', { file_type: 'NAV' });
        const rr = readReply(r);
        stopOnAuth(rr);
        if (!rr.ok) log.errors.push('NAV: ' + rr.message);
        else if (!rr.file) log.errors.push('NAV: NSE sent no file' + (r.json && (r.json.response_status_remarks || r.json.error_remark) ? ': “' + (r.json.response_status_remarks || r.json.error_remark) + '”' : ''));
        else if (r.buf.slice(0, 2).toString() === 'PK') log.errors.push('NAV: NSE sent a zip file, which BOSS does not open yet.');
        else {
          const p = parseNav(r.text);
          if (!p.rows.length) log.errors.push('NAV: none of the file’s ' + p.lines + ' line(s) could be read as a NAV.');
          else {
            const m = /filename="?([^";]+)/i.exec(r.disposition);
            db.nav = { at: now, file: m ? m[1] : '', rows: p.rows, skipped: p.skipped, lines: p.lines, sample: p.sample };
            log.counts.nav = { schemes: p.rows.length, skipped: p.skipped };
          }
        }
      }
      log.ok = !log.errors.length;
    } catch (e) {
      log.ok = false;
      if (!log.errors.includes(e.message)) log.errors.push(e.message);
      if (!e.auth) console.error('NSE MF pull:', e.message);
    } finally {
      running = null;
      log.ms = Date.now() - Date.parse(log.at);
      db.pulls = [log].concat(db.pulls || []).slice(0, 50);
      if (who === 'automatic') db.lastAuto = log.at;
      save();
    }
    return log;
  }

  /* ---- matching to BOSS clients ---- */
  function clientIndex() {
    const byUcc = new Map(), byEmail = new Map(), byMobile = new Map();
    (storeList('clients') || []).forEach((cl) => {
      if (!cl || cl.deletedAt) return;
      const u = String(cl.uccNo || cl.ucc || '').trim().toUpperCase();
      if (u && !byUcc.has(u)) byUcc.set(u, cl);
      const em = String(cl.email || '').trim().toLowerCase();
      if (em && !byEmail.has(em)) byEmail.set(em, cl);
      const mo = String(cl.mobile || cl.phone || '').replace(/\D/g, '').slice(-10);
      if (mo.length === 10 && !byMobile.has(mo)) byMobile.set(mo, cl);
    });
    return (code, email, mobile) => {
      const u = String(code || '').trim().toUpperCase();
      if (u && byUcc.has(u)) return { c: byUcc.get(u), on: 'UCC' };
      const em = String(email || '').trim().toLowerCase();
      if (em && byEmail.has(em)) return { c: byEmail.get(em), on: 'email' };
      const mo = String(mobile || '').replace(/\D/g, '').slice(-10);
      if (mo.length === 10 && byMobile.has(mo)) return { c: byMobile.get(mo), on: 'mobile' };
      return null;
    };
  }
  const clientName = (cl) => cl.name || [cl.firstName, cl.lastName].filter(Boolean).join(' ') || cl.id;
  function withClient(rec, find, email, mobile) {
    const m = find(rec.client_code, email, mobile);
    return Object.assign({}, rec, m ? { clientId: m.c.id, clientName: clientName(m.c), matchedOn: m.on } : { clientId: '', clientName: '', matchedOn: '' });
  }

  /* ---- routes: administrators only ---- */
  const admin = (req, res, next) => {
    const u = signedInUser(req);
    if (u && u.role === 'admin') { req.nseWho = u.name || u.email || 'an administrator'; return next(); }
    res.status(403).json({ ok: false, message: 'Only an administrator can use NSE MF Invest.' });
  };
  function settingsView() {
    const c = conn();
    return { env: c.config.env, loginId: c.config.loginId, memberCode: c.config.memberCode, enabled: !!c.config.enabled, autoPull: !!c.config.autoPull,
      hasApiSecret: !!c.secrets.apiSecret, hasLicenseKey: !!c.secrets.licenseKey, host: baseUrl(c.config), missing: missing(c),
      status: c.status, lastTestAt: c.lastTestAt, lastTestOk: c.lastTestOk, lastTestMessage: c.lastTestMessage };
  }
  function summary() {
    const orders = Object.values(db.orders), sips = Object.values(db.sips);
    const find = clientIndex();
    const unmatched = new Set();
    orders.forEach((o) => { if (!find(o.client_code, o.email, o.mobile_no)) unmatched.add(o.client_code); });
    sips.forEach((s) => { if (!find(s.client_code, s.primary_holder_email, s.primary_holder_mobile)) unmatched.add(s.client_code); });
    return { orders: orders.length, sips: sips.length, activeSips: sips.filter((s) => /^(active|live|reg)/i.test(s.status || '')).length,
      invalidOrders: orders.filter((o) => /invalid|reject/i.test(o.order_status || '')).length, unmatchedClients: [...unmatched].filter(Boolean).length,
      nav: db.nav ? { at: db.nav.at, schemes: db.nav.rows.length, skipped: db.nav.skipped, file: db.nav.file, sample: db.nav.sample } : null,
      lastPull: (db.pulls || [])[0] || null, running: running ? { at: running.at, calls: running.calls } : null, lastAuto: db.lastAuto };
  }
  app.get('/api/nse-mf/overview', checkApiKey, admin, (req, res) => {
    res.set('Cache-Control', 'no-store').json({ ok: true, settings: settingsView(), summary: summary(), pulls: (db.pulls || []).slice(0, 20), audit: (db.audit || []).slice(0, 30) });
  });
  app.put('/api/nse-mf/settings', checkApiKey, admin, (req, res) => {
    const b = req.body || {};
    const c = connGet(CONN_ID) || { config: {}, secrets: {} };
    const cfg = Object.assign({}, c.config || {});
    const before = JSON.stringify(cfg);
    if (b.env !== undefined) { if (!['uat', 'live'].includes(b.env)) return res.status(400).json({ ok: false, message: 'Environment is UAT or Live.' }); cfg.env = b.env; }
    if (b.loginId !== undefined) cfg.loginId = String(b.loginId || '').trim().slice(0, 60);
    if (b.memberCode !== undefined) {
      const mc = String(b.memberCode || '').trim();
      if (mc && !/^[A-Za-z0-9-]{1,20}$/.test(mc)) return res.status(400).json({ ok: false, message: 'The Member Code is letters and digits, as NSE issued it.' });
      cfg.memberCode = mc;
    }
    if (b.enabled !== undefined) cfg.enabled = !!b.enabled;
    if (b.autoPull !== undefined) cfg.autoPull = !!b.autoPull;
    const secrets = Object.assign({}, c.secrets || {});
    const changed = [];
    [['apiSecret', 'API Secret'], ['licenseKey', 'License Key']].forEach(([k, label]) => {
      const v = b[k];
      if (v === null) { if (secrets[k]) changed.push(label + ' removed'); delete secrets[k]; }
      else if (typeof v === 'string' && v.trim()) { secrets[k] = v.trim(); changed.push(label + ' replaced'); }
    });
    const connChanged = before !== JSON.stringify(cfg) || changed.length;
    const next = Object.assign({}, c, { config: cfg, secrets, updatedAt: new Date().toISOString() });
    if (connChanged && ['env', 'loginId', 'memberCode'].some((k) => JSON.parse(before)[k] !== cfg[k]) || changed.length) {
      next.status = 'Configured — not tested since the last change'; next.lastTestOk = false;
    }
    connPut(CONN_ID, next);
    if (connChanged) {
      const parts = ['env', 'loginId', 'memberCode', 'enabled', 'autoPull'].filter((k) => JSON.parse(before)[k] !== cfg[k]).map((k) => k + ' → ' + cfg[k]).concat(changed);
      db.audit = [{ at: new Date().toISOString(), by: req.nseWho, what: 'Settings: ' + parts.join(', ') }].concat(db.audit || []).slice(0, 200);
      save();
    }
    res.json({ ok: true, settings: settingsView() });
  });
  /* A real, read-only call: today's confirmed orders. */
  app.post('/api/nse-mf/test', checkApiKey, admin, async (req, res) => {
    const c = conn();
    const miss = missing(c);
    if (miss.length) return res.status(400).json({ ok: false, message: 'Fill in ' + miss.join(', ') + ' first.' });
    let out;
    try {
      const today = istYmd();
      const rr = readReply(await nseCall(c, 'ORDER_STATUS', { from_date: today, to_date: today, trans_type: 'ALL', order_type: 'ALL', sub_order_type: 'ALL' }));
      out = rr.ok ? { ok: true, message: 'Connected to NSE MF Invest (' + (c.config.env === 'live' ? 'Live' : 'UAT') + '). NSE accepted the sign-in and returned ' + (rr.rows || []).length + ' order(s) for today.' }
        : { ok: false, message: rr.message };
    } catch (e) {
      out = { ok: false, message: 'Could not reach NSE at ' + baseUrl(c.config) + ': ' + e.message + '. NSE drops connections from IP addresses it has not registered for this login, which looks like this.' };
    }
    const stored = connGet(CONN_ID) || {};
    connPut(CONN_ID, Object.assign({}, stored, { status: out.ok ? 'Connected' : 'Not Connected', lastTestAt: new Date().toISOString(), lastTestOk: out.ok, lastTestMessage: out.message }));
    db.audit = [{ at: new Date().toISOString(), by: req.nseWho, what: 'Test: ' + (out.ok ? 'connected' : 'failed — ' + out.message.slice(0, 200)) }].concat(db.audit || []).slice(0, 200);
    save();
    res.json(Object.assign(out, { settings: settingsView() }));
  });
  app.post('/api/nse-mf/pull', checkApiKey, admin, async (req, res) => {
    const b = req.body || {};
    const to = b.to || istYmd(), from = b.from || istYmd(Date.now() - 6 * DAY);
    if (!okYmd(from) || !okYmd(to)) return res.status(400).json({ ok: false, message: 'Dates are YYYY-MM-DD.' });
    if (ymdMs(from) > ymdMs(to)) return res.status(400).json({ ok: false, message: 'The From date is after the To date.' });
    if ((ymdMs(to) - ymdMs(from)) / DAY + 1 > MAX_PULL_DAYS) return res.status(400).json({ ok: false, message: 'Pull at most ' + MAX_PULL_DAYS + ' days at a time.' });
    if (ymdMs(to) > ymdMs(istYmd()) ) return res.status(400).json({ ok: false, message: 'The To date is in the future.' });
    try {
      const log = await pull({ from, to, what: Array.isArray(b.what) ? b.what : null }, req.nseWho);
      res.json({ ok: !!log.ok, pull: log, summary: summary(), message: log.ok ? 'Pulled.' : log.errors.join(' · ') });
    } catch (e) { res.status(e.code || 500).json({ ok: false, message: e.message }); }
  });
  function listQuery(rows, q, dateKey) {
    const qs = String(q.q || '').trim().toLowerCase();
    let out = rows;
    if (q.from && okYmd(q.from)) out = out.filter((r) => (r[dateKey] || '') >= q.from);
    if (q.to && okYmd(q.to)) out = out.filter((r) => (r[dateKey] || '') <= q.to);
    if (q.match === 'matched') out = out.filter((r) => r.clientId);
    if (q.match === 'unmatched') out = out.filter((r) => !r.clientId);
    if (q.client) out = out.filter((r) => r.clientId === q.client);
    if (qs) out = out.filter((r) => JSON.stringify([r.client_code, r.first_applicant_name, r.client_name, r.clientName, r.scheme_name, r.order_id, r.regNo, r.folio_no, r.folio_number]).toLowerCase().includes(qs));
    return out;
  }
  app.get('/api/nse-mf/orders', checkApiKey, admin, (req, res) => {
    const find = clientIndex();
    let rows = Object.values(db.orders).map((o) => withClient(o, find, o.email, o.mobile_no));
    if (req.query.status) rows = rows.filter((o) => String(o.order_status || '').toUpperCase() === String(req.query.status).toUpperCase());
    rows = listQuery(rows, req.query, 'date').sort((a, b) => (b.date + (b.order_time || '')).localeCompare(a.date + (a.order_time || '')));
    res.set('Cache-Control', 'no-store').json({ ok: true, total: rows.length, rows: rows.slice(0, 1000) });
  });
  app.get('/api/nse-mf/sips', checkApiKey, admin, (req, res) => {
    const find = clientIndex();
    let rows = Object.values(db.sips).map((s) => withClient(s, find, s.primary_holder_email, s.primary_holder_mobile));
    if (req.query.status) rows = rows.filter((s) => String(s.status || '').toUpperCase() === String(req.query.status).toUpperCase());
    rows = listQuery(rows, req.query, 'regDate').sort((a, b) => (b.regDate || '').localeCompare(a.regDate || ''));
    res.set('Cache-Control', 'no-store').json({ ok: true, total: rows.length, rows: rows.slice(0, 1000) });
  });
  app.get('/api/nse-mf/nav', checkApiKey, admin, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const rows = db.nav ? db.nav.rows.filter((r) => !q || (r.name + ' ' + r.isin.join(' ') + ' ' + r.code).toLowerCase().includes(q)) : [];
    res.set('Cache-Control', 'no-store').json({ ok: true, at: db.nav ? db.nav.at : '', total: rows.length, rows: rows.slice(0, 300) });
  });

  /* ---- every few hours, when an administrator has turned it on ---- */
  const timer = setInterval(() => {
    const c = conn();
    if (!c.config.enabled || !c.config.autoPull || missing(c).length || running) return;
    if (db.lastAuto && Date.now() - Date.parse(db.lastAuto) < AUTO_EVERY) return;
    const what = ['orders', 'sips'].concat(!db.nav || Date.now() - Date.parse(db.nav.at) > 12 * 3600 * 1000 ? ['nav'] : []);
    pull({ from: istYmd(Date.now() - 30 * DAY), to: istYmd(), what }, 'automatic').catch((e) => console.error('NSE MF automatic pull:', e.message));
  }, 10 * 60 * 1000);
  if (timer.unref) timer.unref();

  /* For /api/market/nav when AMFI cannot be read. */
  function navRows() { return db.nav && Array.isArray(db.nav.rows) ? { at: db.nav.at, rows: db.nav.rows } : null; }

  return { navRows, pull, parseNav };
}

module.exports = { install, encryptedPassword, decryptPassword, normDate, windows, CONN_ID };
