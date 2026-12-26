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
       reports  (26-12-2026) the rest of the Member Desk's report list, kept as
                NSE sent each row and shown on the Reports tab: mandates,
                transaction details, online 2FA, client authorisation,
                allotment and redemption statements, and step-up, STP and SWP
                registrations (REPORTS below).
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
/* The other reports of the Member Desk's list, as NSE's API offers them (Protocol v1.9.8). Each is kept row by row
   under its key, with the client it belongs to matched as orders are; nothing of them changes BOSS records.
   window: the most days NSE answers per request; ymd: dates as YYYY-MM-DD (otherwise DD-MM-YYYY).
   cols: what the Reports tab shows; every field NSE sent is kept and shown when a row is opened. */
const REPORTS = [
  { key: 'MANDATE_STATUS', label: 'Mandates', desk: 'NSE Mandate Report', window: 31, ymd: true,
    body: (a, b) => ({ mandate_id: '', client_code: '', from_date: a, to_date: b, memberMandateIds: '' }),
    id: (r) => r.mandateId, code: (r) => r.clientCode, name: (r) => r.clientName, date: (r) => r.registrationDate, status: (r) => r.status, amount: (r) => r.amount,
    cols: [['mandateId', 'Mandate id'], ['umrnNo', 'UMRN'], ['bankName', 'Bank'], ['mandateCollectionType', 'Type'], ['amount', 'Limit ₹', 'num'], ['startDate', 'Start'], ['endDate', 'End'], ['approvedDate', 'Approved'], ['remarks', 'Remarks']] },
  { key: 'TRANSACTION_DETAIL_REPORT', label: 'Transactions', desk: 'NSE Transaction Report', window: 7,
    body: (a, b) => ({ from_date: a, to_date: b, client_code: '', applicant_name: '', pan: '', order_id: '', systematic_reg_id: '', date_type: 'REQUEST_DATE' }),
    id: (r) => [r.product_type, r.product_id || r.sip_registration_no].filter(Boolean).join(' ') , code: (r) => r.client_code, name: (r) => r.primary_holder_name,
    date: (r) => r.product_reg_date_time, status: (r) => r.order_status || r.payment_status, amount: (r) => r.amount_units, email: (r) => r.primary_holder_email, mobile: (r) => r.primary_holder_mobile,
    cols: [['product_type', 'Product'], ['product_id', 'Order / reg. id'], ['transaction_type', 'Type'], ['scheme_name_from', 'Scheme'], ['amount_units', 'Amount / units', 'num'],
      ['payment_status', 'Payment'], ['primary_holder_auth_status', '2FA'], ['alloted_unit', 'Units allotted', 'num'], ['folio_no', 'Folio'], ['order_remark', 'NSE remark']] },
  { key: '2FA', label: 'Online 2FA', desk: 'NSE Online 2FA Report', window: 7,
    body: (a, b) => ({ from_date: a, to_date: b, product_type: '', product_id: '', client_code: '' }),
    id: (r) => [r.product_type, r.product_id].filter(Boolean).join(' '), code: (r) => r.client_code, name: (r) => r.primary_holder_name, date: (r) => r.product_reg_datetime,
    status: (r) => r.primary_holder_authentication_status, email: (r) => r.primary_holder_email, mobile: (r) => r.primary_holder_mobile,
    cols: [['product_type', 'Product'], ['product_id', 'Order / reg. id'], ['folio_no', 'Folio'], ['primary_holder_authentication_status', 'First holder'], ['primary_holder_authentication_datetime', 'Authenticated'],
      ['second_holder_authentication_status', 'Second holder'], ['third_holder_authentication_status', 'Third holder']] },
  // NSE takes longer than a minute over this one (seen on Live, 26-12-2026), so it is given three.
  { key: 'CLIENT_AUTHORIZATION', label: 'Client authorisation', desk: 'NSE Client Authorization Report', window: 7, wait: 3,
    body: (a, b) => ({ from_date: a, to_date: b, client_code: '', auth_status: '', date_type: 'AUTH_SENT_DATE' }),
    id: (r) => r.client_code, code: (r) => r.client_code, name: (r) => r.primary_holder_name, date: (r) => r.created_at, status: (r) => r.auth_status,
    email: (r) => r.first_holder_email, mobile: (r) => r.first_holder_mobile_no,
    cols: [['auth_status', 'Authorisation'], ['auth_email_sent', 'Email sent'], ['primary_holder_kyc_status', 'KYC'], ['first_holder_fatca_exists', 'FATCA'], ['first_holder_aof_exists', 'AOF'],
      ['demat_status', 'Demat'], ['bank1_name', 'Bank'], ['bank1_status', 'Bank status'], ['first_holder_auth_remarks', 'Remarks']] },
  { key: 'ALLOTMENT_STATEMENT', label: 'Allotment statement', desk: 'NSE Allotment Statement Report', window: 30,
    body: (a, b) => ({ order_ids: '', from_date: a, to_date: b, order_type: 'ALL', sub_order_type: 'ALL', client_code: '', transaction_type: '', order_status: '', settlement_type: '', date_type: 'ALT_DATE', member_unique_ids: '' }),
    id: (r) => r.orderno, code: (r) => r.clientcode, name: (r) => r.clientname, date: (r) => r.reportdate || r.orderdate, status: (r) => r.validflag, amount: (r) => r.allotmentamt,
    email: (r) => r.emailid, mobile: (r) => r.mobileno,
    cols: [['orderno', 'Order no.'], ['orderdate', 'Order date'], ['schemename', 'Scheme'], ['amount', 'Amount ₹', 'num'], ['allottednav', 'NAV', 'num'], ['allottedqty', 'Units', 'num'],
      ['allotmentamt', 'Allotted ₹', 'num'], ['foliono', 'Folio'], ['stampduty', 'Stamp duty', 'num'], ['remarks', 'Remarks']] },
  { key: 'REDEMPTION_STATEMENT', label: 'Redemption statement', desk: 'NSE Redemption Statement Report', window: 30,
    body: (a, b) => ({ order_ids: '', from_date: a, to_date: b, order_type: 'ALL', sub_order_type: 'ALL', client_code: '', transaction_type: '', order_status: '', settlement_type: '', member_unique_ids: '' }),
    id: (r) => r.orderno, code: (r) => r.clientcode, name: (r) => r.clientname, date: (r) => r.reportdate || r.orderdate, status: (r) => r.validflag, amount: (r) => r.allottedamt,
    cols: [['orderno', 'Order no.'], ['orderdate', 'Order date'], ['scheme_name', 'Scheme'], ['allottedqty', 'Units', 'num'], ['allottednav', 'NAV', 'num'], ['allottedamt', 'Amount ₹', 'num'],
      ['load_amount', 'Exit load', 'num'], ['tax_amount', 'Tax', 'num'], ['foliono', 'Folio'], ['remarks', 'Remarks']] },
  { key: 'STEPUP_REG_REPORT', label: 'Step-up registrations', desk: 'NSE Stepup Registration-report', window: 31,
    body: (a, b) => ({ sip_reg_id: '', client_code: '', from_date: a, to_date: b }),
    id: (r) => [r.sip_xsip_regn_number, r.stepup_start__effective_date].filter(Boolean).join(' '), code: (r) => r.client_code, name: (r) => r.client_name, date: (r) => r.sip_xsip_regn_date,
    status: (r) => r.status, amount: (r) => r.stepup_amount,
    cols: [['sip_xsip_regn_number', 'SIP reg. no.'], ['sip_xsip_type', 'Kind'], ['scheme_name', 'Scheme'], ['frequency_type', 'Frequency'], ['stepup_amount', 'Step-up ₹', 'num'],
      ['stepup_frequency', 'Step-up every'], ['stepup_start__effective_date', 'From'], ['stepup_enddate', 'Until']] },
  { key: 'STP_REG_REPORT', label: 'STP registrations', desk: 'NSE STP Registration-report', window: 31,
    body: (a, b) => ({ stp_reg_id: '', client_code: '', from_date: a, to_date: b, member_unique_ids: '' }),
    id: (r) => r.stp_registration_no, code: (r) => r.client_code, name: () => '', date: (r) => r.stp_registration_date, status: (r) => r.status, amount: (r) => r.transfer_amount,
    email: (r) => r.email_id, mobile: (r) => r.mobile_no,
    cols: [['stp_registration_no', 'STP reg. no.'], ['from_scheme_name', 'From scheme'], ['to_scheme_name', 'To scheme'], ['frequency_type', 'Frequency'], ['transfer_amount', 'Amount ₹', 'num'],
      ['transfer_units', 'Units', 'num'], ['no_of_transfers', 'Transfers'], ['stp_start_date', 'Start'], ['stp_end_date', 'End'], ['folio_no', 'Folio']] },
  { key: 'SWP_REG_REPORT', label: 'SWP registrations', desk: 'NSE SWP Registration-report', window: 31,
    body: (a, b) => ({ swp_reg_id: '', client_code: '', from_date: a, to_date: b, member_unique_ids: '' }),
    id: (r) => r.swp_registration_no, code: (r) => r.client_code, name: () => '', date: (r) => r.swp_registration_date, status: (r) => r.status, amount: (r) => r.withdrawl_amount,
    email: (r) => r.email_id, mobile: (r) => r.mobile_no,
    cols: [['swp_registration_no', 'SWP reg. no.'], ['scheme_name', 'Scheme'], ['frequency_type', 'Frequency'], ['withdrawl_amount', 'Amount ₹', 'num'], ['withdrawal_units', 'Units', 'num'],
      ['no_of_withdrawls', 'Withdrawals'], ['swp_start_date', 'Start'], ['swp_end_date', 'End'], ['folio_no', 'Folio']] },
];
/* How long BOSS waits for NSE's answer to one request: a minute, or a report's `wait` minutes.
   NSE_MF_WAIT_MS shortens the minute for the tests' stand-in NSE; production leaves it unset. */
const WAIT_MS = Number(process.env.NSE_MF_WAIT_MS) > 0 ? Number(process.env.NSE_MF_WAIT_MS) : 60000;
const REPORT = Object.fromEntries(REPORTS.map((r) => [r.key, r]));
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
  const { app, checkApiKey, signedInUser, storeList, storeValue, putList, writeToDisk, dataDir, connGet, connPut, access } = deps;
  const FILE = path.join(dataDir, 'nse-mf.json');
  let db = { orders: {}, sips: {}, nav: null, reports: {}, pulls: [], audit: [], lastAuto: '', lastSync: null };
  try { db = Object.assign(db, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { /* first run */ }
  if (!db.reports || typeof db.reports !== 'object') db.reports = {};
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
    return { config: Object.assign({ env: 'uat', loginId: '', memberCode: '', enabled: false, autoPull: false, syncToBoss: true,
      ordersEnabled: false, subBrokerArn: '', subBrokerCode: '', defaultEuin: '' }, c.config || {}),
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
  /* One POST to NSE. Resolves with what came back, whatever it was; rejects only when nothing did.
     apiPath is below /nsemfdesk/api/v2/: reports/… for the reports, transaction/… and the rest for placing orders (nse-orders.js). */
  function nseCall(c, report, body, wait) { return nsePost(c, 'reports/' + report, body, wait); }
  function nsePost(c, apiPath, body, wait) {
    const ms = WAIT_MS * (wait || 1);
    const url = new URL(baseUrl(c.config) + '/nsemfdesk/api/v2/' + apiPath);
    const data = Buffer.from(JSON.stringify(body || {}), 'utf8');
    const lib = url.protocol === 'http:' ? http : https;
    return new Promise((resolve, reject) => {
      const req = lib.request(url, { method: 'POST', headers: Object.assign(headers(c), { 'Content-Length': data.length }), timeout: ms, minVersion: 'TLSv1.2' }, (res) => {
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
      req.on('timeout', () => req.destroy(new Error('NSE did not answer within ' + (ms >= 60000 ? Math.round(ms / 60000) + ' minute' + (ms >= 120000 ? 's' : '') : Math.round(ms / 1000) + ' seconds'))));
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

  /* One row of one of the other reports, as NSE sent it. Its id is NSE's own (a mandate, order or registration
     number); a row without one is kept under a fingerprint of what it says. */
  function keepReport(def, row, now) {
    if (!row || typeof row !== 'object') return false;
    const r = {};
    Object.keys(row).forEach((k) => { const v = row[k]; if (v != null && typeof v !== 'object') r[k] = blank(v); });
    const id = blank(def.id(r)) || 'h' + crypto.createHash('sha1').update(JSON.stringify(r)).digest('hex').slice(0, 16);
    const box = db.reports[def.key] || (db.reports[def.key] = { rows: {}, at: '' });
    const old = box.rows[id];
    const meta = { _id: id, _date: normDate(def.date(r)), _code: blank(def.code(r)), _name: blank(def.name(r)), _status: blank(def.status(r)),
      _amount: def.amount ? num(def.amount(r)) : null };
    const was = old ? JSON.stringify(Object.assign({}, old, { _firstSeen: 0, _updatedAt: 0 })) : '';
    const rec = Object.assign({}, r, meta, { _firstSeen: (old && old._firstSeen) || now, _updatedAt: now });
    box.rows[id] = rec;
    return !old ? 'new' : was !== JSON.stringify(Object.assign({}, rec, { _firstSeen: 0, _updatedAt: 0 })) ? 'changed' : 'same';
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
    const what = (opts.what && opts.what.length ? opts.what : ['orders', 'sips', 'nav', 'reports']).filter((w) => ['orders', 'sips', 'nav', 'reports'].includes(w));
    const to = opts.to, from = opts.from;
    const log = { at: new Date().toISOString(), by: who || 'automatic', from, to, what, calls: 0, counts: {}, errors: [] };
    running = log;
    const now = log.at;
    const note = (k, r) => { log.counts[k] = log.counts[k] || { new: 0, changed: 0, same: 0 }; if (r) log.counts[k][r]++; };
    const stopOnAuth = (rr) => { if (rr.auth) { log.errors.push(rr.message); throw Object.assign(new Error(rr.message), { auth: true }); } };
    /* One request. When NSE does not answer, or the connection fails, that report's remaining windows are
       skipped and the pull goes on to the next report (26-12-2026: one slow report used to end the whole pull).
       A refused sign-in still ends it, as every other request would be refused too. */
    const ask = async (report, body, wait) => {
      log.calls++;
      try { const rr = readReply(await nseCall(c, report, body, wait)); stopOnAuth(rr); return rr; }
      catch (e) { if (e.auth) throw e; return { ok: false, lost: true, message: e.message }; }
    };
    try {
      if (what.includes('orders')) {
        for (const report of ['PROV_ORDERS', 'ORDER_STATUS']) {
          for (const [a, b] of windows(from, to, ORDER_WINDOW)) {
            const rr = await ask(report, { from_date: a, to_date: b, trans_type: 'ALL', order_type: 'ALL', sub_order_type: 'ALL',
              client_code: '', order_status: '', settlement_type: '', order_ids: '', member_unique_ids: '' });
            if (!rr.ok) { log.errors.push(report + ' ' + a + '…' + b + ': ' + rr.message + (rr.lost ? ' — the rest of this report was skipped' : '')); if (rr.lost) break; continue; }
            (rr.rows || []).forEach((row) => note('orders', keepOrder(row, report, now)));
          }
        }
      }
      if (what.includes('sips')) {
        for (const [report, kind] of [['SIP_REG_REPORT', 'SIP'], ['XSIP_REG_REPORT', 'XSIP']]) {
          for (const [a, b] of windows(from, to, SIP_WINDOW)) {
            const body = kind === 'XSIP' ? { xsip_reg_id: '', client_code: '', from_date: toDmy(a), to_date: toDmy(b), member_unique_ids: '' }
              : { sip_reg_id: '', client_code: '', from_date: toDmy(a), to_date: toDmy(b), member_unique_ids: '' };
            const rr = await ask(report, body);
            if (!rr.ok) { log.errors.push(report + ' ' + a + '…' + b + ': ' + rr.message + (rr.lost ? ' — the rest of this report was skipped' : '')); if (rr.lost) break; continue; }
            (rr.rows || []).forEach((row) => note('sips', keepSip(row, kind, now)));
          }
        }
      }
      if (what.includes('reports')) {
        for (const def of REPORTS) {
          let got = 0, bad = 0;
          for (const [a, b] of windows(from, to, def.window)) {
            const rr = await ask(def.key, def.body(def.ymd ? a : toDmy(a), def.ymd ? b : toDmy(b)), def.wait);
            if (!rr.ok) { bad++; log.errors.push(def.desk + ' ' + a + '…' + b + ': ' + rr.message + (rr.lost ? ' — the rest of this report was skipped; the other reports went on' : '')); if (rr.lost) break; continue; }
            (rr.rows || []).forEach((row) => { const k = keepReport(def, row, now); if (k) { got++; note(def.key, k); } });
          }
          if (!bad) { const box = db.reports[def.key] || (db.reports[def.key] = { rows: {}, at: '' }); box.at = now; }
          if (!log.counts[def.key]) log.counts[def.key] = { new: 0, changed: 0, same: 0 };
        }
      }
      if (what.includes('nav')) {
        log.calls++;
        let r = null, rr;
        try { r = await nseCall(c, 'MASTER_DOWNLOAD', { file_type: 'NAV' }); rr = readReply(r); }
        catch (e) { rr = { ok: false, message: e.message }; }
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
      if ((what.includes('orders') || what.includes('sips')) && c.config.syncToBoss !== false) {
        try { log.sync = syncToBoss(now); }
        catch (e) { log.errors.push('Updating BOSS records: ' + e.message); console.error('NSE MF sync:', e); }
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
  const clientName = (cl) => cl.name || cl.cmsName || cl.clientName || [cl.firstName, cl.lastName].filter(Boolean).join(' ') || cl.id;
  function withClient(rec, find, email, mobile) {
    const m = find(rec.client_code, email, mobile);
    return Object.assign({}, rec, m ? { clientId: m.c.id, clientName: clientName(m.c), matchedOn: m.on } : { clientId: '', clientName: '', matchedOn: '' });
  }

  /* ---- INTO THE REST OF BOSS (21-12-2026, "the NSE data sync with my whole system") ----
     Every NSE order and SIP registration of a matched client becomes, or moves, a transaction in
     the Transaction Tracker. That is the ledger the rest of BOSS reads: the client's profile, AUM
     (completed money in, less money out), the SIP book (SIP transactions not rejected), the
     dashboards and reports. So nothing else needs NSE-specific code.

       an order BOSS already has   found by the NSE order id it was placed under, or the client's
                                   unplaced/placed transaction of the same kind, amount and scheme
                                   from up to 45 days before; then only moved, never duplicated
       an order BOSS does not have created, marked "NSE MF Invest", under the client's RM
       NSE's state                 provisional or pending → Transaction Placed (reference = order id)
                                   allotted / processed   → Unit Allotted, the firm's completed status,
                                                            units and folio from NSE
                                   invalid / rejected     → the attempt closed with NSE's remark
       a SIP registration          a SIP transaction for the instalment amount, placed under the
                                   registration number (never "completed", so its monthly amount is
                                   not added to AUM; each instalment arrives as its own order).
                                   A cancelled registration is Rejected and leaves the SIP book.
       business                    an existing Daily Business Tracker entry linked to the transaction
                                   is completed when NSE allots it; no new entry is ever made.
     Manual work wins: a transaction somebody marked allotted is not moved back by NSE. A client
     who is not matched yet is left out until they are (give them their UCC No. in CMS). */
  const DEF_STATUSES = ['Not Started', 'In Progress', 'Initiated', 'Submitted', 'Processed', 'Completed', 'Rejected'];
  function labels(key, def) {
    const s = (storeValue('settings', {}) || {})[key];
    const v = s && Array.isArray(s.value) ? s.value : null;
    if (!v) return def;
    const out = v.filter((i) => i && (typeof i === 'string' || (i.isActive !== false && !i.isArchived))).map((i) => typeof i === 'string' ? i : i.label).filter(Boolean);
    return out.length ? out : def;
  }
  function statusWords() {
    const list = labels('business.transactionStatuses', DEF_STATUSES);
    return {
      start: list.indexOf('Not Started') >= 0 ? 'Not Started' : list[0],
      placed: ['In Progress', 'Initiated', 'Submitted', 'Processed'].find((x) => list.indexOf(x) >= 0) || list[1] || list[0],
      done: list.indexOf('Completed') >= 0 ? 'Completed' : list[list.length - 1],
      rejected: list.indexOf('Rejected') >= 0 ? 'Rejected' : '',
    };
  }
  function bizDone() {
    const list = labels('business.statuses', ['Completed']);
    if (list.indexOf('Completed') >= 0) return 'Completed';
    const live = list.filter((x) => !/declin|reject|refus|cancel/i.test(x));
    return live[live.length - 1] || list[list.length - 1] || 'Completed';
  }
  const isSip = (v) => /sip|monthly/i.test(String(v || ''));
  const numV = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : 0; };
  const NOISE = new Set(['fund', 'plan', 'option', 'the', 'scheme', 'of', 'mutual', 'mf', 'regular', 'direct', 'growth', 'gr', 'idcw', 'india', '-']);
  const toks = (s) => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => w && !NOISE.has(w));
  function schemeIndex() {
    const byIsin = new Map(), list = [];
    (storeList('schemes') || []).forEach((s) => {
      if (!s || s.deletedAt) return;
      [s.isin, s.schemeCode].forEach((c) => { const v = String(c || '').trim().toUpperCase(); if (/^INF[A-Z0-9]{9}$/.test(v) && !byIsin.has(v)) byIsin.set(v, s); });
      list.push({ s, t: new Set(toks(s.schemeName)) });
    });
    return (isin, name) => {
      const v = String(isin || '').toUpperCase();
      if (v && byIsin.has(v)) return byIsin.get(v);
      const want = toks(name);
      if (!want.length) return null;
      const hit = list.filter((x) => x.t.size && [...x.t].every((w) => want.indexOf(w) >= 0)).sort((a, b) => b.t.size - a.t.size)[0];
      return hit ? hit.s : null;
    };
  }
  const sameScheme = (t, isin, name, scheme) => {
    if (t.isin && isin) return String(t.isin).toUpperCase() === String(isin).toUpperCase();
    if (t.schemeId && scheme) return t.schemeId === scheme.id;
    const a = toks(t.schemeName), b = toks(name);
    if (a.length && b.length) return a.every((w) => b.indexOf(w) >= 0) || b.every((w) => a.indexOf(w) >= 0);
    return !t.schemeId && !t.schemeName && !t.isin;   // a transaction that names no scheme
  };
  const refsOf = (t) => [t.nseOrderId, t.nseSipRegNo, t.nseSwitchInId, t.referenceNo, t.allotmentRef].concat((Array.isArray(t.attempts) ? t.attempts : []).map((a) => a && a.reference)).filter(Boolean).map(String);
  const stageOf = (t) => t.allottedAt ? 'allotted' : t.placedAt ? 'placed' : 'notStarted';
  const uidT = () => 'TXN-' + crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 5) + Date.now().toString().slice(-4);
  const BY = 'NSE MF Invest';

  function nseOrderState(o) {
    const st = String(o.order_status || '').toUpperCase(), rm = String(o.order_remark || '');
    if (st === 'INVALID' || /reject|fail|cancel|not received|refund|invalid/i.test(rm)) return 'rejected';
    if (o.report === 'ORDER_STATUS' && /allot|processed|paid|payout|confirm|success|units credited/i.test(rm)) return 'done';
    return 'placed';
  }
  function syncToBoss(now) {
    const W = statusWords();
    const txns = storeList('transactions');
    const find = clientIndex(), scheme = schemeIndex();
    const clients = new Map((storeList('clients') || []).filter((c) => c && !c.deletedAt).map((c) => [c.id, c]));
    const audit = [];
    let bizChanged = false;
    const biz = storeList('businessEntries');
    const out = { created: 0, linked: 0, placed: 0, allotted: 0, rejected: 0, sipsCreated: 0, sipsLinked: 0, sipsStopped: 0, dbtCompleted: 0, waiting: 0, untouched: 0 };
    const note = (t, action, details) => audit.push({ id: 'AUD-' + crypto.randomBytes(3).toString('hex').toUpperCase() + Date.now().toString().slice(-4), at: now, by: BY,
      module: 'Transactions', recordId: t.id, action, details: details.map(([field, newValue, oldValue]) => ({ field, oldValue: oldValue || '', newValue: String(newValue == null ? '' : newValue) })) });
    const byRef = new Map();
    txns.forEach((t) => { if (t && !t.deletedAt && !t.txnRollup) refsOf(t).forEach((r) => { if (!byRef.has(r)) byRef.set(r, t); }); });
    const claimed = new Set();
    const newTxn = (c, o) => Object.assign({ id: uidT(), clientId: c.id, rmName: c.rmName || '', branch: c.branch || '', platform: BY, productCategory: 'Mutual Fund',
      status: W.start, sourceModule: BY, createdBy: BY, createdAt: now, attempts: [] }, o);
    function candidate(c, kindSip, amount, isin, name, sch, date, extraOk) {
      const lo = date ? Date.parse(date) - 45 * DAY : 0, hi = date ? Date.parse(date) + DAY : Infinity;
      return txns.filter((t) => t && !t.deletedAt && !t.txnRollup && !t.nseOrderId && !t.nseSipRegNo && !claimed.has(t.id)
        && t.clientId === c.id && isSip(t.transactionType) === kindSip && Math.abs(numV(t.amount) - amount) < 1
        && stageOf(t) !== 'allotted' && t.status !== W.rejected && extraOk(t)
        && sameScheme(t, isin, name, sch)
        && (() => { const d = Date.parse(t.initiatedDate || t.createdAt || ''); return isNaN(d) || (d >= lo && d <= hi); })())
        .sort((a, b) => String(a.initiatedDate || a.createdAt || '').localeCompare(String(b.initiatedDate || b.createdAt || '')))[0] || null;
    }
    function place(t, ref, when, by) {
      if (t.placedAt) return false;
      t.attempts = (Array.isArray(t.attempts) ? t.attempts : []).concat([{ n: (t.attempts || []).length + 1, reference: ref, note: 'From NSE MF Invest', placedAt: now, placedOn: when, placedBy: by }]);
      t.placedAt = now; t.placedOn = when; t.referenceNo = ref;
      t.status = W.placed;
      return true;
    }
    function completeBusiness(t) {
      const e = biz.find((x) => x && !x.deletedAt && (x.id === t.businessEntryId || (t.recommendationId && x.recommendationId === t.recommendationId)));
      if (!e) return;
      const d = bizDone();
      if (e.status === d) return;
      const was = e.status;
      Object.assign(e, { status: d, recognisedAt: now, recognisedBy: BY, recognisedByTxnId: t.id });
      if (!e.executionDate) e.executionDate = t.completedDate;
      bizChanged = true; out.dbtCompleted++;
      audit.push({ id: 'AUD-' + crypto.randomBytes(3).toString('hex').toUpperCase() + Date.now().toString().slice(-4), at: now, by: BY, module: 'Business', recordId: e.id,
        action: 'Recognised as Completed Business', details: [{ field: 'Status', oldValue: String(was || ''), newValue: d }, { field: 'Transaction', oldValue: '', newValue: t.id }] });
    }

    /* Orders, oldest first, so an instalment placed and allotted reads in order. */
    Object.values(db.orders).sort((a, b) => (a.date + a.order_time).localeCompare(b.date + b.order_time)).forEach((o) => {
      const m = find(o.client_code, o.email, o.mobile_no);
      if (!m) { out.waiting++; return; }
      const c = m.c, sch = scheme(o.isin, o.scheme_name), state = nseOrderState(o);
      const sig = (o.order_status || '') + '|' + (o.order_remark || '') + '|' + o.report;
      const instalment = /^(SIP|XSP)$/i.test(o.order_type || '') || !!blank(o.sip_registration_no);
      let t = byRef.get(String(o.order_id));
      if (t && t.clientId && t.clientId !== c.id) t = null;          // a reference that is somebody else's
      if (t && t.nseSync === sig) { out.untouched++; return; }
      const type = o.transaction_type === 'R' ? 'Redemption' : 'Purchase';
      if (!t && state !== 'rejected') {
        t = candidate(c, false, o.amountNum || 0, o.isin, o.scheme_name, sch, o.date,
          (x) => (type === 'Redemption') === /redemption/i.test(x.transactionType || '') && (!x.referenceNo || x.referenceNo === o.order_id));
        if (t) { out.linked++; note(t, 'Linked to an NSE order', [['NSE order', o.order_id], ['Matched on', 'client, amount and scheme']]); }
      }
      let created = false;
      if (!t) {
        t = newTxn(c, { transactionType: type, amount: String(o.amountNum || 0), schemeId: sch ? sch.id : undefined, schemeName: o.scheme_name || o.scheme_code || '',
          isin: o.isin || '', folioNumber: o.folio_no || '', initiatedDate: o.date || now.slice(0, 10),
          remarks: instalment ? 'SIP instalment' + (o.sip_registration_no ? ' of NSE registration ' + o.sip_registration_no : '') + ' — from NSE MF Invest' : 'Order from NSE MF Invest' });
        if (!t.schemeId) delete t.schemeId;
        txns.push(t); created = true; out.created++;
      }
      claimed.add(t.id);
      const before = { status: t.status, stage: stageOf(t) };
      t.nseOrderId = o.order_id;
      if (!t.isin && o.isin) t.isin = o.isin;
      if (!t.folioNumber && o.folio_no) t.folioNumber = o.folio_no;
      if (stageOf(t) === 'allotted') {
        // Already allotted, by hand or by NSE: NSE never moves it back.
      } else if (state === 'rejected') {
        const open = (t.attempts || []).slice(-1)[0];
        if (t.placedAt && open && !open.rejectedAt) Object.assign(open, { rejectedAt: now, reason: 'NSE: ' + (o.order_remark || o.order_status), rejectedBy: BY });
        else t.attempts = (t.attempts || []).concat([{ n: (t.attempts || []).length + 1, reference: o.order_id, placedAt: null, placedOn: o.date, rejectedAt: now, reason: 'NSE: ' + (o.order_remark || o.order_status), rejectedBy: BY }]);
        delete t.placedAt; delete t.placedOn; t.referenceNo = '';
        t.lastRejectionReason = 'NSE: ' + (o.order_remark || o.order_status); t.lastRejectedAt = now;
        t.status = created && W.rejected ? W.rejected : W.start;   // a new NSE order that failed is not work waiting to be placed
        out.rejected++;
      } else {
        if (place(t, o.order_id, o.date || now.slice(0, 10), BY)) out.placed++;
        if (state === 'done') {
          const open = (t.attempts || []).slice(-1)[0];
          if (open && !open.rejectedAt) { open.allottedAt = now; open.allotmentRef = o.order_id; }
          t.allottedAt = now; t.allottedOn = o.date || now.slice(0, 10); t.allotmentRef = o.order_id;
          if (o.unitsNum) t.units = String(o.unitsNum);
          t.status = W.done; t.completedDate = t.allottedOn;
          out.allotted++;
          completeBusiness(t);
        }
      }
      t.nseSync = sig; t.nseSyncedAt = now; t.updatedAt = now;
      if (created) note(t, 'Created from an NSE order', [['NSE order', o.order_id], ['Scheme', t.schemeName], ['Amount', t.amount], ['Status', t.status]]);
      else if (before.status !== t.status || before.stage !== stageOf(t)) note(t, 'Updated from NSE', [['NSE order', o.order_id], ['NSE status', o.order_status + ' · ' + (o.order_remark || '')], ['Status', t.status, before.status]]);
    });

    /* SIP and XSIP registrations: the SIP book. */
    Object.values(db.sips).sort((a, b) => (a.regDate || '').localeCompare(b.regDate || '')).forEach((s) => {
      const m = find(s.client_code, s.primary_holder_email, s.primary_holder_mobile);
      if (!m) { out.waiting++; return; }
      const c = m.c, sch = scheme('', s.scheme_name), stopped = /cxl|cancel|cease|stop|terminat|reject|expire/i.test(s.status || '');
      const sig = (s.status || '') + '|' + (s.installments_amount || '');
      let t = byRef.get(String(s.regNo));
      if (t && t.clientId && t.clientId !== c.id) t = null;
      if (t && t.nseSync === sig) { out.untouched++; return; }
      if (!t && !stopped) {
        t = candidate(c, true, s.amountNum || 0, '', s.scheme_name, sch, s.regDate, () => true);
        if (t) { out.sipsLinked++; note(t, 'Linked to an NSE SIP registration', [['NSE registration', s.regNo], ['Matched on', 'client, amount and scheme']]); }
      }
      let created = false;
      if (!t) {
        if (stopped) { out.untouched++; return; }      // a SIP cancelled before BOSS ever saw it adds nothing
        const types = labels('business.transactionTypes', ['Purchase', 'SIP', 'Redemption']).filter(isSip);
        t = newTxn(c, { transactionType: types[0] || 'SIP', amount: String(s.amountNum || 0), schemeId: sch ? sch.id : undefined, schemeName: s.scheme_name || s.rta_scheme_code || '',
          folioNumber: s.folio_number || '', initiatedDate: s.regDate || now.slice(0, 10), sipStartDate: s.startDate || '', sipTenure: s.no_of_installments || '',
          sipFrequency: s.frequency_type || '', remarks: (s.kind === 'XSIP' ? 'XSIP' : 'SIP') + ' registered on NSE MF Invest' + (s.frequency_type && !/month/i.test(s.frequency_type) ? ' (' + s.frequency_type.toLowerCase() + ')' : '') });
        if (!t.schemeId) delete t.schemeId;
        txns.push(t); created = true; out.sipsCreated++;
      }
      claimed.add(t.id);
      const was = t.status;
      t.nseSipRegNo = s.regNo;
      if (stopped) {
        if (W.rejected && t.status !== W.rejected) { t.status = W.rejected; t.lastRejectionReason = 'SIP ' + (s.status || 'cancelled') + ' on NSE'; t.lastRejectedAt = now; out.sipsStopped++; }
      } else if (stageOf(t) === 'notStarted') {
        place(t, s.regNo, s.regDate || now.slice(0, 10), BY);
        if (t.status === W.rejected) t.status = W.placed;
      }
      t.nseSync = sig; t.nseSyncedAt = now; t.updatedAt = now;
      if (created) note(t, 'Created from an NSE SIP registration', [['NSE registration', s.regNo], ['Scheme', t.schemeName], ['Monthly amount', t.amount], ['Status', t.status]]);
      else if (was !== t.status) note(t, 'Updated from NSE', [['NSE registration', s.regNo], ['NSE status', s.status], ['Status', t.status, was]]);
    });

    if (audit.length) {
      putList('transactions', txns);
      if (bizChanged) putList('businessEntries', biz);
      putList('auditLog', storeList('auditLog').concat(audit));
      writeToDisk();
    }
    out.changes = audit.length;
    db.lastSync = { at: now, counts: out };
    save();
    return out;
  }

  /* ---- routes: administrators only ---- */
  const admin = (req, res, next) => {
    const u = signedInUser(req);
    if (u && u.role === 'admin') { req.nseWho = u.name || u.email || 'an administrator'; return next(); }
    res.status(403).json({ ok: false, message: 'Only an administrator can use NSE MF Invest.' });
  };
  function settingsView() {
    const c = conn();
    return { env: c.config.env, loginId: c.config.loginId, memberCode: c.config.memberCode, enabled: !!c.config.enabled, autoPull: !!c.config.autoPull, syncToBoss: c.config.syncToBoss !== false,
      ordersEnabled: !!c.config.ordersEnabled, subBrokerArn: c.config.subBrokerArn || '', subBrokerCode: c.config.subBrokerCode || '', defaultEuin: c.config.defaultEuin || '',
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
      reports: REPORTS.map((d) => ({ key: d.key, label: d.label, desk: d.desk, rows: Object.keys((db.reports[d.key] || {}).rows || {}).length, at: (db.reports[d.key] || {}).at || '' })),
      lastPull: (db.pulls || [])[0] || null, running: running ? { at: running.at, calls: running.calls } : null, lastAuto: db.lastAuto, lastSync: db.lastSync || null };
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
    if (b.syncToBoss !== undefined) cfg.syncToBoss = !!b.syncToBoss;
    // Placing orders (nse-orders.js): off until an administrator turns it on; the firm's sub-broker and fallback EUIN.
    if (b.ordersEnabled !== undefined) cfg.ordersEnabled = !!b.ordersEnabled;
    if (b.subBrokerArn !== undefined) {
      const v = String(b.subBrokerArn || '').trim().toUpperCase();
      if (v && !/^ARN-[0-9]{1,15}$/.test(v)) return res.status(400).json({ ok: false, message: 'The sub-broker ARN is ARN- followed by its digits, e.g. ARN-12345.' });
      cfg.subBrokerArn = v;
    }
    if (b.subBrokerCode !== undefined) cfg.subBrokerCode = String(b.subBrokerCode || '').trim().slice(0, 15);
    if (b.defaultEuin !== undefined) {
      const v = String(b.defaultEuin || '').trim().toUpperCase();
      if (v && !/^E[0-9]{6}$/.test(v)) return res.status(400).json({ ok: false, message: 'The EUIN is E followed by six digits, e.g. E123456.' });
      cfg.defaultEuin = v;
    }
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
      const parts = ['env', 'loginId', 'memberCode', 'enabled', 'autoPull', 'syncToBoss', 'ordersEnabled', 'subBrokerArn', 'subBrokerCode', 'defaultEuin'].filter((k) => JSON.parse(before)[k] !== cfg[k]).map((k) => k + ' → ' + cfg[k]).concat(changed);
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
  /* Again, from what is already pulled — after clients have been given their UCC No., say. */
  app.post('/api/nse-mf/sync', checkApiKey, admin, (req, res) => {
    if (running) return res.status(409).json({ ok: false, message: 'A pull is running. Try again when it finishes.' });
    try {
      const counts = syncToBoss(new Date().toISOString());
      db.audit = [{ at: new Date().toISOString(), by: req.nseWho, what: 'Synced to BOSS: ' + counts.changes + ' change(s)' }].concat(db.audit || []).slice(0, 200);
      save();
      res.json({ ok: true, counts, summary: summary() });
    } catch (e) { console.error('NSE MF sync:', e); res.status(500).json({ ok: false, message: e.message }); }
  });
  app.get('/api/nse-mf/orders', checkApiKey, admin, (req, res) => {
    const find = clientIndex();
    const link = new Map();
    storeList('transactions').forEach((t) => { if (t && !t.deletedAt && t.nseOrderId) link.set(String(t.nseOrderId), t); });
    let rows = Object.values(db.orders).map((o) => { const r = withClient(o, find, o.email, o.mobile_no); const t = link.get(String(o.order_id)); if (t) { r.txnId = t.id; r.txnStatus = t.status; } return r; });
    if (req.query.status) rows = rows.filter((o) => String(o.order_status || '').toUpperCase() === String(req.query.status).toUpperCase());
    rows = listQuery(rows, req.query, 'date').sort((a, b) => (b.date + (b.order_time || '')).localeCompare(a.date + (a.order_time || '')));
    res.set('Cache-Control', 'no-store').json({ ok: true, total: rows.length, rows: rows.slice(0, 1000) });
  });
  app.get('/api/nse-mf/sips', checkApiKey, admin, (req, res) => {
    const find = clientIndex();
    const link = new Map();
    storeList('transactions').forEach((t) => { if (t && !t.deletedAt && t.nseSipRegNo) link.set(String(t.nseSipRegNo), t); });
    let rows = Object.values(db.sips).map((s) => { const r = withClient(s, find, s.primary_holder_email, s.primary_holder_mobile); const t = link.get(String(s.regNo)); if (t) { r.txnId = t.id; r.txnStatus = t.status; } return r; });
    if (req.query.status) rows = rows.filter((s) => String(s.status || '').toUpperCase() === String(req.query.status).toUpperCase());
    rows = listQuery(rows, req.query, 'regDate').sort((a, b) => (b.regDate || '').localeCompare(a.regDate || ''));
    res.set('Cache-Control', 'no-store').json({ ok: true, total: rows.length, rows: rows.slice(0, 1000) });
  });
  app.get('/api/nse-mf/nav', checkApiKey, admin, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const rows = db.nav ? db.nav.rows.filter((r) => !q || (r.name + ' ' + r.isin.join(' ') + ' ' + r.code).toLowerCase().includes(q)) : [];
    res.set('Cache-Control', 'no-store').json({ ok: true, at: db.nav ? db.nav.at : '', total: rows.length, rows: rows.slice(0, 300) });
  });

  /* ---- the other reports: their list, and one report's rows with the BOSS client each belongs to ---- */
  app.get('/api/nse-mf/reports', checkApiKey, admin, (req, res) => {
    res.set('Cache-Control', 'no-store').json({ ok: true, reports: REPORTS.map((d) => ({ key: d.key, label: d.label, desk: d.desk, window: d.window, cols: d.cols,
      rows: Object.keys((db.reports[d.key] || {}).rows || {}).length, at: (db.reports[d.key] || {}).at || '' })) });
  });
  app.get('/api/nse-mf/reports/:key', checkApiKey, admin, (req, res) => {
    const def = REPORT[req.params.key];
    if (!def) return res.status(404).json({ ok: false, message: 'NSE MF Invest has no report “' + String(req.params.key).slice(0, 40) + '”.' });
    const q = req.query || {}, qs = String(q.q || '').trim().toLowerCase();
    const find = clientIndex();
    let rows = Object.values((db.reports[def.key] || {}).rows || {}).map((r) => {
      const m = find(r._code, def.email ? def.email(r) : '', def.mobile ? def.mobile(r) : '');
      return Object.assign({}, r, m ? { clientId: m.c.id, clientName: clientName(m.c), matchedOn: m.on } : { clientId: '', clientName: '', matchedOn: '' });
    });
    if (q.from && okYmd(q.from)) rows = rows.filter((r) => (r._date || '') >= q.from);
    if (q.to && okYmd(q.to)) rows = rows.filter((r) => (r._date || '') <= q.to);
    if (q.match === 'matched') rows = rows.filter((r) => r.clientId);
    if (q.match === 'unmatched') rows = rows.filter((r) => !r.clientId);
    if (q.client) rows = rows.filter((r) => r.clientId === q.client);
    if (q.status) rows = rows.filter((r) => String(r._status).toUpperCase() === String(q.status).toUpperCase());
    if (qs) rows = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(qs));
    rows.sort((x, y) => String(y._date || '').localeCompare(String(x._date || '')) || String(y._updatedAt).localeCompare(String(x._updatedAt)));
    const statuses = [...new Set(Object.values((db.reports[def.key] || {}).rows || {}).map((r) => r._status).filter(Boolean))].sort().slice(0, 30);
    const limit = Math.max(1, Math.min(Number(q.limit) || 500, 5000));
    res.set('Cache-Control', 'no-store').json({ ok: true, key: def.key, label: def.label, desk: def.desk, cols: def.cols, statuses, total: rows.length, at: (db.reports[def.key] || {}).at || '', rows: rows.slice(0, limit) });
  });

  /* ---- every few hours, when an administrator has turned it on ---- */
  const timer = setInterval(() => {
    const c = conn();
    if (!c.config.enabled || !c.config.autoPull || missing(c).length || running) return;
    if (db.lastAuto && Date.now() - Date.parse(db.lastAuto) < AUTO_EVERY) return;
    const what = ['orders', 'sips', 'reports'].concat(!db.nav || Date.now() - Date.parse(db.nav.at) > 12 * 3600 * 1000 ? ['nav'] : []);
    pull({ from: istYmd(Date.now() - 30 * DAY), to: istYmd(), what }, 'automatic').catch((e) => console.error('NSE MF automatic pull:', e.message));
  }, 10 * 60 * 1000);
  if (timer.unref) timer.unref();

  /* For /api/market/nav when AMFI cannot be read. */
  function navRows() { return db.nav && Array.isArray(db.nav.rows) ? { at: db.nav.at, rows: db.nav.rows } : null; }

  /* Placing orders lives in nse-orders.js, on this connection, store and Transaction Tracker. */
  const orders = require('./nse-orders').install({ app, checkApiKey, signedInUser, access, storeList, putList, db, save, conn, missing, nsePost, nseCall, readReply,
    admin, clientIndex, clientName, statusWords, labels, schemeIndex, isSip, uidT, BY, istYmd, DAY, blank, num, normDate, toDmy, okYmd, REPORT });

  return { navRows, pull, parseNav, syncToBoss, orders };
}

module.exports = { install, encryptedPassword, decryptPassword, normDate, windows, CONN_ID, REPORTS };
