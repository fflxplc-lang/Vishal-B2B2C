'use strict';
/* REGISTRAR MAIL — CAMS AND KFINTECH FILES IN BY THEMSELVES (23-12-2026).

   Asked: "CAMS and KFintech files received in Gmail are automatically forwarded through Outlook, uploaded to our
   CRM, processed, and reflected across the entire system — no manual downloading, forwarding, uploading or
   updating of records."

   How it works:
     1. Gmail forwards the registrars' mails to the firm's Outlook mailbox (a Gmail filter, set once — the
        steps are on the setup card). Nothing here signs in to Gmail.
     2. This server watches that Outlook mailbox through the Microsoft 365 connection BOSS already has
        (Setup › Connections › Microsoft 365; the app needs the Mail.Read application permission). Every few
        minutes it reads the mails that came in, keeps the ones from CAMS or KFintech, and takes their
        attachments into the registrar inbox below (a folder of the data directory, never the web folder).
        A file already taken in — the same bytes, mailed twice or forwarded again — is marked a duplicate and
        not imported again.
     3. The import itself is the one people already use by hand (Multi-Asset › CAMS & KFintech files): it
        recognises each file by its columns, matches clients by PAN, folio, name and mobile, fills in their
        details, files AUM, SIPs and transactions, keeps the compare log and brings every module up to date.
        It runs in the browser, so the files are handed to a page of somebody who sees every client — an
        admin — the next time one has BOSS open (pages/rta-mail.js). It is handed out one page at a time
        (a lease), never to two at once, and never to a page that sees only part of the book, which could
        not tell an existing client from a new one.
     4. Clients a file brings in that BOSS did not have are added and listed for an admin to review.

   Nothing here is sent to the browser but to such an admin: the registrar zip password included. */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const FILE_RE = /\.(zip|xlsx|xls|csv|txt|tsv|dbf)$/i;
const DEFAULT_SENDERS = ['camsonline.com', 'kfintech.com', 'karvy.com', 'kfintech.co.in'];
const DEFAULT_WORDS = ['CAMS', 'KFintech', 'KFin', 'Karvy', 'WBR', 'MFSD', 'mailback'];
const LEASE_MS = Number(process.env.CRM_RTA_LEASE_MS) || 15 * 60 * 1000;
const MAX_ITEMS = 1000;
const MAX_FILE = 60 * 1024 * 1024;
/* A large report comes as a download link in the mail (CAMS: "DownloadURL https://mailback18.camsonline.com/
   mailback_result/….zip"). BOSS follows such a link only to the registrars' own hosts, and only over https.
   CRM_RTA_LINK_HOSTS adds hosts (comma separated; the tests' stand-in, over http). */
const LINK_DAYS = 8;                       // CAMS keeps the file 7 days
const linkHostOk = (u) => {
  const h = u.hostname.toLowerCase();
  const extra = String(process.env.CRM_RTA_LINK_HOSTS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (extra.includes(h) || extra.includes(u.host.toLowerCase())) return u.protocol === 'https:' || u.protocol === 'http:';
  return u.protocol === 'https:' && DEFAULT_SENDERS.some((d) => h === d || h.endsWith('.' + d));
};
/* The links of a mail's body that lead to a registrar's file. Outlook's Safe Links wrap a link: unwrapped. */
function fileLinks(html) {
  const text = String(html || '').replace(/&amp;/gi, '&').replace(/&#x2F;/gi, '/').replace(/&#47;/g, '/');
  const out = [];
  (text.match(/https?:\/\/[^\s"'<>()]+/gi) || []).forEach((raw) => {
    let u;
    try { u = new URL(raw.replace(/[.,;]+$/, '')); } catch (e) { return; }
    if (/(^|\.)safelinks\.protection\.outlook\.com$/i.test(u.hostname) && u.searchParams.get('url')) {
      try { u = new URL(u.searchParams.get('url')); } catch (e) { return; }
    }
    if (!linkHostOk(u)) return;
    if (!FILE_RE.test(u.pathname) && !/mailback|download/i.test(u.pathname)) return;   // not a report: an unsubscribe or a home page
    if (!out.includes(u.href)) out.push(u.href);
  });
  return out.slice(0, 5);
}

function install(o) {
  const { app, checkApiKey, signedInUser, access, microsoft } = o;
  const DIR = o.dir;
  const FILES = path.join(DIR, 'files');
  const STATE = path.join(DIR, 'state.json');
  const LOGIN = String(process.env.CRM_MS_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/+$/, '');
  const GRAPH = String(process.env.CRM_MS_GRAPH_URL || 'https://graph.microsoft.com/v1.0').replace(/\/+$/, '');
  const TICK_MS = Number(process.env.CRM_RTA_TICK_MS) || 60 * 1000;

  /* ---- what is kept: settings, the mails seen, the files taken in ---- */
  let st = { config: {}, seen: {}, items: [], lastCheck: null };
  try { fs.mkdirSync(FILES, { recursive: true }); } catch (e) { /* made on first write */ }
  try { const j = JSON.parse(fs.readFileSync(STATE, 'utf8')); if (j && typeof j === 'object') st = Object.assign(st, j); } catch (e) { /* first run */ }
  if (!Array.isArray(st.items)) st.items = [];
  if (!st.seen || typeof st.seen !== 'object') st.seen = {};
  function persist() {
    /* the mails seen are kept for 90 days: a mail older than that is past the window read anyway */
    const cut = Date.now() - 90 * 864e5;
    Object.keys(st.seen).forEach((k) => { if (Date.parse(st.seen[k]) < cut) delete st.seen[k]; });
    if (st.items.length > MAX_ITEMS) {
      const drop = st.items.splice(0, st.items.length - MAX_ITEMS);
      drop.forEach((it) => { try { fs.unlinkSync(path.join(FILES, it.id)); } catch (e) { /* gone already */ } });
    }
    const tmp = STATE + '.tmp';
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(st));
    fs.renameSync(tmp, STATE);
  }
  function cfg() {
    const c = st.config || {};
    return {
      enabled: !!c.enabled,
      mailbox: String(c.mailbox || '').trim(),
      folder: String(c.folder || 'inbox').trim() || 'inbox',
      senders: Array.isArray(c.senders) && c.senders.length ? c.senders : DEFAULT_SENDERS,
      words: Array.isArray(c.words) && c.words.length ? c.words : DEFAULT_WORDS,
      everyMin: Math.max(5, Math.min(240, Number(c.everyMin) || 10)),
      lookbackDays: Math.max(1, Math.min(60, Number(c.lookbackDays) || 7)),
      password: String(c.password || ''),
      createClients: c.createClients !== false,
      overwrite: !!c.overwrite,
      rm: String(c.rm || ''),
    };
  }

  /* ---- Microsoft 365 ---- */
  function conn() {
    const c = microsoft && microsoft();
    if (!c || !c.config) return { ok: false, why: 'Microsoft 365 is not connected (Setup › Connections › Microsoft 365).' };
    const k = c.config, sec = c.secrets || {};
    if (!k.tenantId || !k.clientId || !sec.clientSecret) return { ok: false, why: 'The Microsoft 365 connection is missing its tenant, application or secret (Setup › Connections).' };
    if (!c.enabled) return { ok: false, why: 'The Microsoft 365 connection is switched off (Setup › Connections).' };
    const mailbox = cfg().mailbox || String(k.userId || '').trim();
    if (!mailbox) return { ok: false, why: 'Say which Outlook mailbox the registrar mails are forwarded to.' };
    return { ok: true, tenant: k.tenantId, client: k.clientId, secret: sec.clientSecret, mailbox };
  }
  function call(url, opts) {
    opts = opts || {};
    return new Promise((resolve, reject) => {
      const u = new URL(url);
      const lib = u.protocol === 'http:' ? http : https;
      const headers = Object.assign({}, opts.headers || {});
      if (opts.body !== undefined) headers['Content-Length'] = Buffer.byteLength(opts.body);
      const req = lib.request(u, { method: opts.method || 'GET', headers, timeout: opts.timeout || 60000 }, (res) => {
        const chunks = []; let size = 0;
        res.on('data', (d) => { size += d.length; if (size > MAX_FILE) { req.destroy(new Error('the file is larger than ' + (MAX_FILE >> 20) + ' MB')); return; } chunks.push(d); });
        res.on('end', () => {
          const buf = Buffer.concat(chunks); let json = null;
          if (!opts.binary) { try { json = JSON.parse(buf.toString('utf8')); } catch (e) { /* not json */ } }
          resolve({ status: res.statusCode, json, buf, headers: res.headers });
        });
      });
      req.on('timeout', () => req.destroy(new Error((opts.who || 'Microsoft') + ' did not answer in time')));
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
    if (r.status !== 200 || !r.json || !r.json.access_token) throw new Error('Microsoft 365 refused the sign-in' + (r.json && r.json.error_description ? ': ' + String(r.json.error_description).split('\n')[0] : ''));
    tok = { key, value: r.json.access_token, until: Date.now() + (Number(r.json.expires_in) || 3600) * 1000 };
    return tok.value;
  }
  async function g(k, url, binary) {
    let fresh = false;
    for (let i = 0; ; i++) {
      const r = await call(url, { headers: { Authorization: 'Bearer ' + await token(k) }, binary });
      if ((r.status === 401 || r.status === 403) && !fresh) { fresh = true; tok = { key: '', value: '', until: 0 }; continue; }
      if ((r.status === 429 || r.status >= 500) && i < 2) { await new Promise((z) => setTimeout(z, Math.min(5000, (Number(r.headers['retry-after']) || 1) * 1000))); continue; }
      return r;
    }
  }
  function why(r, what) {
    const m = r && r.json && r.json.error && r.json.error.message;
    if (r && (r.status === 401 || r.status === 403)) return what + ': Microsoft refused (' + r.status + '). The Microsoft 365 app needs the Mail.Read application permission, with admin consent' + (m ? ' — ' + m : '');
    if (r && r.status === 404) return what + ': there is no such mailbox or folder' + (m ? ' — ' + m : '');
    return what + ': Microsoft answered ' + (r ? r.status : 'nothing') + (m ? ' — ' + m : '');
  }

  /* ---- which mails are the registrars' ---- */
  function addressOf(x) { return String((x && x.emailAddress && x.emailAddress.address) || '').toLowerCase(); }
  function isRegistrar(m, c) {
    const from = [addressOf(m.from), addressOf(m.sender)].concat((m.replyTo || []).map(addressOf)).filter(Boolean);
    const dom = (a) => a.split('@').pop();
    if (from.some((a) => c.senders.some((s) => { s = String(s).toLowerCase().replace(/^@/, ''); return s && (a === s || dom(a) === s || dom(a).endsWith('.' + s)); }))) return true;
    /* forwarded on by Gmail: the sender may be the firm's own Gmail address — the subject says whose report it is */
    const subj = String(m.subject || '');
    /* a report number may follow the word: WBR9, MFSD201 */
    return c.words.some((w) => w && new RegExp('\\b' + String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\d*\\b', 'i').test(subj));
  }

  /* ---- a report sent as a download link ---- */
  async function download(href) {
    let u = new URL(href);
    for (let hop = 0; hop < 4; hop++) {
      if (!linkHostOk(u)) return { why: 'the link leads away from the registrar (' + u.hostname + ')' };
      const r = await call(u.href, { binary: true, timeout: 120000, who: u.hostname, headers: { 'User-Agent': 'BOSS registrar mail', Accept: '*/*' } });
      if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) { u = new URL(r.headers.location, u); continue; }
      if (r.status === 404 || r.status === 410) return { why: 'the registrar no longer has the file (' + r.status + ') — the link has expired: ask for the report again' };
      if (r.status !== 200) return { why: u.hostname + ' answered ' + r.status };
      const cd = String(r.headers['content-disposition'] || '');
      const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
      const name = decodeURIComponent((m ? m[1] : u.pathname.split('/').pop()) || '').replace(/[\\/]/g, '_').slice(0, 200);
      const head = r.buf.slice(0, 200).toString('latin1').trim();
      if (/^<(!doctype|html|\?xml|head|body)/i.test(head) || /text\/html/i.test(String(r.headers['content-type'] || '')))
        return { why: 'the link gave a web page, not the file — it may have expired: ask for the report again' };
      if (!r.buf.length) return { why: 'the link gave an empty file' };
      if (!FILE_RE.test(name)) return { why: 'the link gave ' + (name || 'a file') + ', which is not a report file' };
      return { name, buf: r.buf };
    }
    return { why: 'the link redirected too many times' };
  }
  /* A file taken in: kept for the import, or a duplicate of one taken before. */
  function takeFile(name, buf, base, out, extra) {
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    const dup = st.items.find((x) => x.sha256 === sha && x.status !== 'failed');
    const id = 'RTM-' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
    const it = Object.assign({ id, name: String(name).replace(/[\\/]/g, '_').slice(0, 200), size: buf.length, sha256: sha }, base, extra || {});
    if (dup) { it.status = 'duplicate'; it.summary = 'the same file as ' + dup.name + ' (' + String(dup.receivedAt || '').slice(0, 10) + ') — not imported again'; out.duplicates++; }
    else { fs.writeFileSync(path.join(FILES, id), buf); it.status = 'waiting'; out.files++; }
    st.items.push(it);
    return it;
  }
  /* The mail's body is read for links to the registrar's file; each is downloaded. Gives how many were taken,
     or why none was. */
  async function fromLinks(k, mailId, base, out) {
    const r = await g(k, GRAPH + '/users/' + encodeURIComponent(k.mailbox) + '/messages/' + encodeURIComponent(mailId) + '?$select=body');
    if (r.status !== 200 || !r.json) return { took: 0, why: why(r, 'Reading the mail') };
    const links = fileLinks(r.json.body && r.json.body.content);
    if (!links.length) return { took: 0, why: 'no CAMS or KFintech file attached, and no download link to one in the mail' };
    if (Date.now() - Date.parse(base.receivedAt) > LINK_DAYS * 864e5) return { took: 0, why: 'the mail has a download link, but it is older than ' + LINK_DAYS + ' days, so the file has expired: ask for the report again' };
    let took = 0; const whys = [];
    for (const href of links) {
      let d;
      try { d = await download(href); } catch (e) { d = { why: (e && e.message) || String(e) }; }
      if (d.buf) { takeFile(d.name, d.buf, base, out, { via: 'link' }); took++; }
      else whys.push(d.why);
    }
    return { took, why: took ? '' : 'the download link did not give the file: ' + whys.join('; ') };
  }
  const NOFILE_TAIL = ' — download it and drop it under Multi-Asset › CAMS & KFintech files';

  /* ---- one check of the mailbox ---- */
  let checking = null;
  async function check(reason) {
    if (checking) return checking;
    checking = (async () => {
      const c = cfg(), k = conn();
      const out = { at: new Date().toISOString(), ok: false, reason: reason || 'scheduled', mails: 0, files: 0, duplicates: 0, why: '' };
      try {
        if (!k.ok) { out.why = k.why; return out; }
        const since = new Date(Date.now() - c.lookbackDays * 864e5).toISOString();
        let url = GRAPH + '/users/' + encodeURIComponent(k.mailbox) + '/mailFolders/' + encodeURIComponent(c.folder) + '/messages'
          + '?$top=50&$orderby=receivedDateTime desc&$filter=' + encodeURIComponent('receivedDateTime ge ' + since)
          + '&$select=id,internetMessageId,subject,from,sender,replyTo,receivedDateTime,hasAttachments';
        const mails = [];
        for (let page = 0; url && page < 10; page++) {
          const r = await g(k, url);
          if (r.status !== 200 || !r.json) { out.why = why(r, 'Reading the mailbox ' + k.mailbox); return out; }
          (r.json.value || []).forEach((m) => mails.push(m));
          url = r.json['@odata.nextLink'] || '';
        }
        for (const m of mails.reverse()) {                                   // oldest first: files in the order they came
          const key = m.internetMessageId || m.id;
          if (st.seen[key] || !isRegistrar(m, c)) continue;
          out.mails++;
          const base = { mailId: m.id, messageId: m.internetMessageId || '', subject: String(m.subject || '').slice(0, 300),
            from: addressOf(m.from), receivedAt: m.receivedDateTime || out.at, addedAt: new Date().toISOString() };
          let took = 0;
          if (m.hasAttachments) {
            const r = await g(k, GRAPH + '/users/' + encodeURIComponent(k.mailbox) + '/messages/' + encodeURIComponent(m.id) + '/attachments?$select=id,name,size,contentType,isInline');
            if (r.status !== 200 || !r.json) { out.why = why(r, 'Reading the attachments of “' + base.subject + '”'); return out; }
            for (const a of (r.json.value || [])) {
              if (a['@odata.type'] && a['@odata.type'] !== '#microsoft.graph.fileAttachment') continue;
              if (!FILE_RE.test(String(a.name || ''))) continue;
              const bin = await g(k, GRAPH + '/users/' + encodeURIComponent(k.mailbox) + '/messages/' + encodeURIComponent(m.id) + '/attachments/' + encodeURIComponent(a.id) + '/$value', true);
              if (bin.status !== 200) { out.why = why(bin, 'Downloading ' + a.name); return out; }
              takeFile(a.name, bin.buf, base, out); took++;
            }
          }
          if (!took) {
            /* nothing attached: a large report comes as a download link in the mail */
            const l = await fromLinks(k, m.id, base, out);
            if (!l.took) st.items.push(Object.assign({ id: 'RTM-' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex'), name: '', size: 0, sha256: '',
              status: 'nofile', linkTried: true, summary: l.why + NOFILE_TAIL }, base));
          }
          st.seen[key] = base.receivedAt;
        }
        /* mails noted earlier with no file, before BOSS followed links (or with a link that failed): their link once more */
        for (const it of st.items.filter((x) => x.status === 'nofile' && x.mailId && !x.linkTried && Date.now() - Date.parse(x.receivedAt) <= LINK_DAYS * 864e5)) {
          it.linkTried = true;
          const base = { mailId: it.mailId, messageId: it.messageId, subject: it.subject, from: it.from, receivedAt: it.receivedAt, addedAt: new Date().toISOString() };
          const l = await fromLinks(k, it.mailId, base, out);
          if (l.took) st.items.splice(st.items.indexOf(it), 1);
          else it.summary = l.why + NOFILE_TAIL;
        }
        out.ok = true;
        return out;
      } catch (e) {
        out.why = (e && e.message) || String(e);
        return out;
      } finally {
        st.lastCheck = out;
        try { persist(); } catch (e) { console.error('[rta-mail] could not save', e && e.message); }
        if (!out.ok && out.why) console.warn('[rta-mail] ' + out.why);
      }
    })();
    try { return await checking; } finally { checking = null; }
  }
  let lastRun = 0;
  const timer = setInterval(() => {
    const c = cfg();
    if (!c.enabled || Date.now() - lastRun < c.everyMin * 60000) return;
    lastRun = Date.now();
    check('scheduled').catch(() => {});
  }, TICK_MS);
  if (timer.unref) timer.unref();

  /* ---- who may see and run it: a person who sees every client ---- */
  function admin(req, res) {
    const user = signedInUser(req);
    if (!user) { res.status(401).json({ ok: false, message: 'Sign in first.' }); return null; }
    const v = access.viewer(user);
    if (!v.full) { res.status(403).json({ ok: false, message: 'Only somebody who sees every client (an admin) can run the registrar mail import.' }); return null; }
    return user;
  }
  const userKey = (u) => String((u && (u.id || u.email)) || '');
  function view(it) {
    const x = Object.assign({}, it); delete x.mailId; return x;
  }
  function stateOut() {
    const c = cfg(), k = conn();
    const counts = {};
    st.items.forEach((it) => { counts[it.status] = (counts[it.status] || 0) + 1; });
    return { ok: true,
      config: { enabled: c.enabled, mailbox: c.mailbox, mailboxUsed: k.ok ? k.mailbox : '', folder: c.folder, senders: c.senders, words: c.words, everyMin: c.everyMin,
        lookbackDays: c.lookbackDays, hasPassword: !!c.password, createClients: c.createClients, overwrite: c.overwrite, rm: c.rm },
      connection: k.ok ? { ok: true } : { ok: false, why: k.why },
      lastCheck: st.lastCheck, counts, items: st.items.slice(-150).reverse().map(view) };
  }

  app.get('/api/rta-mail', checkApiKey, (req, res) => { if (!admin(req, res)) return; res.json(stateOut()); });

  app.put('/api/rta-mail/config', checkApiKey, (req, res) => {
    if (!admin(req, res)) return;
    const b = req.body || {}, c = Object.assign({}, st.config || {});
    const list = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,\n]/)).map((s) => String(s).trim()).filter(Boolean).slice(0, 40);
    if ('enabled' in b) c.enabled = !!b.enabled;
    if ('mailbox' in b) { const m = String(b.mailbox || '').trim(); if (m && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m)) return res.status(400).json({ ok: false, message: 'The mailbox is an email address, such as reports@yourfirm.com.' }); c.mailbox = m; }
    if ('folder' in b) c.folder = String(b.folder || '').trim().slice(0, 120);
    if ('senders' in b) c.senders = list(b.senders);
    if ('words' in b) c.words = list(b.words);
    if ('everyMin' in b) c.everyMin = Number(b.everyMin) || 10;
    if ('lookbackDays' in b) c.lookbackDays = Number(b.lookbackDays) || 7;
    if ('password' in b && b.password !== undefined && b.password !== null) c.password = String(b.password);   // '' clears it
    if ('createClients' in b) c.createClients = !!b.createClients;
    if ('overwrite' in b) c.overwrite = !!b.overwrite;
    if ('rm' in b) c.rm = String(b.rm || '').slice(0, 80);
    st.config = c;
    persist();
    res.json(stateOut());
  });

  app.post('/api/rta-mail/check', checkApiKey, async (req, res) => {
    if (!admin(req, res)) return;
    lastRun = Date.now();
    const r = await check('asked');
    res.json(Object.assign(stateOut(), { check: r }));
  });

  /* The files waiting, handed to this page to import: all of them, under one lease, so a folio master and
     the AUM file of the same mail go in together, masters first. Another page asking meanwhile gets none. */
  app.post('/api/rta-mail/claim', checkApiKey, (req, res) => {
    const user = admin(req, res); if (!user) return;
    const c = cfg(), now = Date.now(), me = userKey(user), tab = String((req.body || {}).tab || '').slice(0, 80);
    const held = st.items.find((it) => it.status === 'claimed' && now - Date.parse(it.claimedAt) < LEASE_MS && (it.claimedBy !== me || it.claimTab !== tab));
    if (held) return res.json({ ok: true, items: [], busy: true });
    const take = st.items.filter((it) => it.status === 'waiting' || (it.status === 'claimed' && now - Date.parse(it.claimedAt) >= LEASE_MS)).slice(0, 40);
    if (!take.length) return res.json({ ok: true, items: [] });
    take.forEach((it) => { it.status = 'claimed'; it.claimedBy = me; it.claimTab = tab; it.claimedAt = new Date().toISOString(); it.tries = (it.tries || 0) + 1; });
    persist();
    res.json({ ok: true, items: take.map(view), options: { password: c.password, createClients: c.createClients, overwrite: c.overwrite, rm: c.rm } });
  });

  app.get('/api/rta-mail/file/:id', checkApiKey, (req, res) => {
    const user = admin(req, res); if (!user) return;
    const it = st.items.find((x) => x.id === req.params.id);
    if (!it || it.status !== 'claimed' || it.claimedBy !== userKey(user)) return res.status(404).json({ ok: false, message: 'That file is not handed to you.' });
    let buf;
    try { buf = fs.readFileSync(path.join(FILES, it.id)); } catch (e) { return res.status(404).json({ ok: false, message: 'The file is no longer kept.' }); }
    res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.send(buf);
  });

  /* What the import made of each file. A file that went in is kept a while only for its record; the copy is removed. */
  app.post('/api/rta-mail/done', checkApiKey, (req, res) => {
    const user = admin(req, res); if (!user) return;
    const me = userKey(user), list = Array.isArray((req.body || {}).results) ? req.body.results : [];
    let n = 0;
    list.forEach((r) => {
      const it = st.items.find((x) => x.id === String(r && r.id));
      if (!it || it.status !== 'claimed' || it.claimedBy !== me) return;
      it.status = ['done', 'failed', 'unchanged'].includes(r.status) ? r.status : 'done';
      it.summary = String(r.summary || '').slice(0, 2000);
      it.newClients = Array.isArray(r.newClients) ? r.newClients.slice(0, 200).map(String) : [];
      it.doneAt = new Date().toISOString(); it.doneBy = me;
      delete it.claimTab;
      if (it.status !== 'failed') { try { fs.unlinkSync(path.join(FILES, it.id)); } catch (e) { /* removed already */ } }
      n++;
    });
    persist();
    res.json({ ok: true, updated: n });
  });

  app.post('/api/rta-mail/retry/:id', checkApiKey, (req, res) => {
    if (!admin(req, res)) return;
    const it = st.items.find((x) => x.id === req.params.id);
    if (it && it.status === 'nofile' && it.mailId) {            // its download link once more, at the next check
      it.linkTried = false; persist();
      lastRun = Date.now();
      return check('asked').then((r) => res.json(Object.assign(stateOut(), { check: r })));
    }
    if (!it || !['failed', 'claimed'].includes(it.status)) return res.status(400).json({ ok: false, message: 'Only a file that failed can be tried again.' });
    if (!fs.existsSync(path.join(FILES, it.id))) return res.status(400).json({ ok: false, message: 'The file is no longer kept: forward the mail again.' });
    it.status = 'waiting'; delete it.claimedBy; delete it.claimedAt; delete it.claimTab;
    persist();
    res.json(stateOut());
  });

  /* Can BOSS read the mailbox? (the folder's name and how many mails it holds) */
  app.post('/api/rta-mail/test', checkApiKey, async (req, res) => {
    if (!admin(req, res)) return;
    const k = conn();
    if (!k.ok) return res.json({ ok: false, message: k.why });
    try {
      const r = await g(k, GRAPH + '/users/' + encodeURIComponent(k.mailbox) + '/mailFolders/' + encodeURIComponent(cfg().folder) + '?$select=displayName,totalItemCount');
      if (r.status !== 200 || !r.json) return res.json({ ok: false, message: why(r, 'Opening ' + k.mailbox) });
      res.json({ ok: true, message: 'BOSS can read ' + k.mailbox + ' › ' + (r.json.displayName || cfg().folder) + ' (' + (r.json.totalItemCount || 0) + ' mails).' });
    } catch (e) { res.json({ ok: false, message: (e && e.message) || String(e) }); }
  });

  return { check, state: () => st };
}

module.exports = { install, DEFAULT_SENDERS, DEFAULT_WORDS, fileLinks };
