/* REGISTRAR MAIL — CAMS AND KFINTECH FILES IN BY THEMSELVES (23-12-2026). Synthetic data only.

   Asked: the CAMS and KFintech mails that come to Gmail are forwarded to Outlook; from there BOSS takes the
   files, uploads them to the right place, reads them, updates clients, folios, AUM and SIPs across every
   module, validates and matches first, and never makes a duplicate — with nobody downloading, forwarding or
   uploading anything.

     1. the Outlook mailbox is read through the Microsoft 365 connection: registrar mails (by sender, or a
        Gmail forward by the words in its subject) are taken in with their files; other mail is left alone;
        the same file mailed again is a duplicate; a registrar mail with no file is noted
     2. reading again takes nothing new
     3. only somebody who sees every client may run it: a team member is refused, and the zip password never
        comes back to the page
     4. an admin's open page imports the waiting files with the Multi-Asset registrar import: the client who
        was in BOSS is matched by PAN and filled in, not duplicated; new investors are added and flagged for
        review; the AUM lands under Mutual Funds · CAMS and · KFintech; a zipped attachment is opened
     5. a file handed to one page is not handed to another meanwhile; once imported it is done
     6. the card on Multi-Asset › Upload lists the files and the new clients, and marks them reviewed
     7. a large report sent as a download link (CAMS WBR9: "DownloadURL …mailback_result/….zip") is fetched
        from the registrar's host, through its redirect, and imported; a link to any other host is not
        followed; an expired link is noted, and fetched once it works again (Try the link again)
   A mock Microsoft sign-in and Graph mailbox on PORT+323. */
const http = require('http');
const {suite, PORT} = require('../lib/harness');

const MS_PORT = PORT + 323;
const BOX = 'reports@zz.test';

/* ---- files, in the registrars' layouts, with invented investors ---- */
const csv = (rows) => rows.map((r) => r.map((v) => /[",]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\n') + '\n';
const CAMS_AUM = Buffer.from(csv([
  ['foliochk', 'inv_name', 'address1', 'city', 'pincode', 'product', 'sch_name', 'rep_date', 'clos_bal', 'rupee_bal', 'email', 'pan_no', 'mobile_no', 'amc_code'],
  ['7100001/11', 'ZZ ASHA RTAMAIL', '1 Test Road', 'Varanasi', '221001', 'H02', 'Zeta Flexi Cap Fund - Regular Growth', '20-12-2026', '1200.5', '250000', 'asha.rtamail@zz.test', 'AAZPZ1111A', '9000000101', 'H'],
  ['7100002/22', 'ZZ RAVI RTAMAIL', '', 'Kolkata', '', 'P80', 'Zeta Bluechip Fund - Growth', '20-12-2026', '800', '120000', '', 'BBZPZ2222B', '9000000102', 'P'],
]));
const KFIN_AUM = Buffer.from(csv([
  ['Product Code', 'Fund', 'Folio Number', 'Fund Description', 'Investor Name', 'PAN Number', 'Balance Units', 'NAV', 'Current Value', 'Report Date'],
  ['ZMOM', '127', '9100000301', 'Zeta Midcap Fund - Regular Growth', 'ZZ MEERA RTAMAIL', 'CCZPZ3333C', '1000', '95.5', '95500', '20-12-2026'],
  ['ZAXB', '128', '9100000302', 'Zeta Bluechip Fund - Regular Growth', 'ZZ ASHA RTAMAIL', 'AAZPZ1111A', '2000', '40', '80000', '20-12-2026'],
]));
/* a zip, stored (no compression), as a registrar sends one */
const CRC = (() => { const t = []; for(let n = 0; n < 256; n++){ let c = n; for(let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xFFFFFFFF; for(const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(name, data){
  const n = Buffer.from(name), crc = crc32(data);
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(n.length, 28);
  const local = Buffer.concat([lh, n, data]), central = Buffer.concat([cd, n]);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, central, end]);
}

/* ---- the mailbox ---- */
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const from = (a) => ({emailAddress: {address: a, name: a}});
const MAILS = [
  {id: 'M1', internetMessageId: '<m1@zz.test>', subject: 'Folio wise AUM report', from: from('donotreply@camsonline.com'), receivedDateTime: ago(30), hasAttachments: true,
    att: [{id: 'A1', name: 'WBR_AUM_ZZ.csv', data: CAMS_AUM}]},
  {id: 'M2', internetMessageId: '<m2@zz.test>', subject: 'Fwd: KFintech MFSD AUM report', from: from('zz.firm@gmail.zz.test'), receivedDateTime: ago(20), hasAttachments: true,
    att: [{id: 'A2', name: 'MFSD_ZZ.zip', data: zip('kfin_aum_zz.csv', KFIN_AUM)}, {id: 'A2b', name: 'logo.png', data: Buffer.from('png')}]},
  {id: 'M3', internetMessageId: '<m3@zz.test>', subject: 'Weekly market newsletter', from: from('news@zz.test'), receivedDateTime: ago(10), hasAttachments: true,
    att: [{id: 'A3', name: 'numbers.csv', data: Buffer.from('a,b\n1,2\n')}]},
  {id: 'M4', internetMessageId: '<m4@zz.test>', subject: 'Folio wise AUM report (resent)', from: from('donotreply@camsonline.com'), receivedDateTime: ago(5), hasAttachments: true,
    att: [{id: 'A4', name: 'WBR_AUM_ZZ copy.csv', data: CAMS_AUM}]},
  {id: 'M5', internetMessageId: '<m5@zz.test>', subject: 'Your report is ready to download', from: from('mailback@kfintech.com'), receivedDateTime: ago(2), hasAttachments: false, att: []},
];
/* CAMS's mailback download host, stood in on the same port */
const WBR9 = Buffer.from(csv([
  ['foliochk', 'inv_name', 'address1', 'city', 'pincode', 'pan_no', 'email', 'mobile_no', 'amc_code', 'product', 'sch_name'],
  ['7100004/44', 'ZZ NEHA RTAMAIL', '4 Test Road', 'Varanasi', '221001', 'DDZPZ4444D', 'neha.rtamail@zz.test', '9000000104', 'H', 'H02', 'Zeta Flexi Cap Fund - Regular Growth'],
]));
const DL = {expired: true, hits: []};
const calls = [];
const ms = http.createServer((req, res) => {
  if(req.url.startsWith('/mailback_result/')){
    DL.hits.push(req.url);
    if(req.url === '/mailback_result/ZZWBR9R9.zip'){ res.statusCode = 302; res.setHeader('Location', '/mailback_result/files/ZZWBR9R9.zip'); return res.end(); }
    if(req.url === '/mailback_result/files/ZZWBR9R9.zip'){ res.setHeader('Content-Type', 'application/zip'); return res.end(zip('WBR9_ZZ.csv', WBR9)); }
    if(req.url === '/mailback_result/ZZOLDR9.zip'){
      if(DL.expired){ res.setHeader('Content-Type', 'text/html'); return res.end('<!DOCTYPE html><html><body>This link has expired</body></html>'); }
      res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Disposition', 'attachment; filename="ZZOLD_WBR9.zip"');
      return res.end(zip('WBR9_old_ZZ.csv', Buffer.from(WBR9.toString().replace(/7100004\/44/, '7100005/55').replace(/NEHA/, 'NEEL').replace(/DDZPZ4444D/, 'EEZPZ5555E').replace(/neha/, 'neel').replace(/9000000104/, '9000000105'))));
    }
    res.statusCode = 404; return res.end('no');
  }
  const chunks = []; req.on('data', (d) => chunks.push(d));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const u = new URL(req.url, 'http://x');
    const json = (s, j) => { res.statusCode = s; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(j || {})); };
    if(req.method === 'POST' && /\/oauth2\/v2\.0\/token$/.test(u.pathname)){
      const p = new URLSearchParams(body.toString());
      if(p.get('client_secret') !== 'zz-secret') return json(401, {error: 'invalid_client'});
      return json(200, {access_token: 'zz-token', expires_in: 3600});
    }
    if(req.headers.authorization !== 'Bearer zz-token') return json(401, {error: {code: 'InvalidAuthenticationToken'}});
    const p = decodeURIComponent(u.pathname);
    calls.push(req.method + ' ' + p);
    const base = '/v1.0/users/' + BOX;
    if(!p.startsWith(base)) return json(404, {error: {code: 'ErrorInvalidUser', message: 'no such user'}});
    const rest = p.slice(base.length);
    let m;
    if(rest === '/mailFolders/inbox') return json(200, {displayName: 'Inbox', totalItemCount: MAILS.length});
    if(rest === '/mailFolders/inbox/messages'){
      const since = /receivedDateTime ge (\S+)/.exec(u.searchParams.get('$filter') || '');
      const list = MAILS.filter((x) => !since || x.receivedDateTime >= since[1]).sort((a, b) => b.receivedDateTime.localeCompare(a.receivedDateTime))
        .map((x) => { const y = Object.assign({}, x); delete y.att; return y; });
      return json(200, {value: list});
    }
    if((m = /^\/messages\/([^/]+)$/.exec(rest))){
      const mail = MAILS.find((x) => x.id === m[1]); if(!mail) return json(404, {});
      return json(200, {id: mail.id, body: {contentType: 'html', content: mail.body || '<p>Your report is ready.</p>'}});
    }
    if((m = /^\/messages\/([^/]+)\/attachments$/.exec(rest))){
      const mail = MAILS.find((x) => x.id === m[1]); if(!mail) return json(404, {});
      return json(200, {value: mail.att.map((a) => ({'@odata.type': '#microsoft.graph.fileAttachment', id: a.id, name: a.name, size: a.data.length}))});
    }
    if((m = /^\/messages\/([^/]+)\/attachments\/([^/]+)\/\$value$/.exec(rest))){
      const mail = MAILS.find((x) => x.id === m[1]); const a = mail && mail.att.find((x) => x.id === m[2]);
      if(!a) return json(404, {});
      res.setHeader('Content-Type', 'application/octet-stream'); return res.end(a.data);
    }
    return json(404, {error: {code: 'ErrorItemNotFound'}});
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
      res.on('end', () => { const text = Buffer.concat(ch).toString();
        const set = [].concat(res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('finowise_session='));
        let j = null; try { j = JSON.parse(text); } catch(e) {}
        resolveP({status: res.statusCode, json: j, text, cookie: set || opts.cookie || ''}); });
    });
    r.on('error', reject); if(body !== null) r.write(body); r.end();
  });
}
async function signInAs(admin, member){
  const a = await req('POST', '/api/users/sync', {cookie: admin, json: {memberId: member.id, email: member.email}});
  if(!a.json || !a.json.ok) throw new Error('account for ' + member.id + ': ' + a.text);
  const s = await req('POST', '/login', {form: {email: member.email, password: a.json.password}});
  const pw = 'Zz!rtamail-' + member.id;
  const c = await req('POST', '/api/me/password', {cookie: s.cookie, json: {current: a.json.password, password: pw, confirm: pw}});
  return c.cookie;
}

suite(async t => {
  await new Promise((r) => ms.listen(MS_PORT, '127.0.0.1', r));
  t.expectConsole(/status of 40[34]/);
  try {
    await t.home();
    /* the page's own timer is stopped: the test says when to import */
    await t.eval(() => { clearInterval(RTAM.timer); clearTimeout(RTAM.first); });
    const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
    const put = await req('PUT', '/api/connections/outlook', {cookie: admin, json: {enabled: true, config: {tenantId: 'zz-tenant', clientId: 'zz-client', userId: 'advisor@zz.test'},
      secrets: {clientSecret: 'zz-secret'}}});
    if(put.status !== 200) throw new Error('connector ' + put.status + ' ' + put.text);
    /* Asha is in BOSS already, with her PAN and no mobile */
    await t.eval(async () => {
      const c = {id: uid('CMS'), cmsName: 'ZZ Asha Rtamail', pan: 'AAZPZ1111A', rmName: currentUser, branch: 'Varanasi', createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c);
      DB.team.push({id: 'ZRM1', name: 'ZZ Rtamail RM', email: 'zrm1@zz.test', role: 'Relationship Manager', scope: 'own', branch: 'Varanasi', status: 'Active', perms: {CMS: {view: 1, edit: 1}}});
      await save('clients'); await save('team');
    });

    await t.step('1. the mailbox is read: registrar mails and their files taken in, the rest left alone', async () => {
      const cfg = await req('PUT', '/api/rta-mail/config', {cookie: admin, json: {enabled: true, mailbox: BOX, everyMin: 30, password: 'zz-zip-pass'}});
      if(cfg.status !== 200 || !cfg.json.connection.ok) throw new Error('config ' + cfg.status + ' ' + cfg.text);
      const test = await req('POST', '/api/rta-mail/test', {cookie: admin});
      if(!test.json || !test.json.ok || !/Inbox \(5 mails\)/.test(test.json.message)) throw new Error('test ' + test.text);
      const r = await req('POST', '/api/rta-mail/check', {cookie: admin});
      const k = r.json && r.json.check;
      if(!k || !k.ok || k.mails !== 4 || k.files !== 2 || k.duplicates !== 1) throw new Error('check ' + JSON.stringify(k));
      const items = r.json.items;
      const by = (name) => items.find((x) => x.name === name);
      const bad = [];
      if(!by('WBR_AUM_ZZ.csv') || by('WBR_AUM_ZZ.csv').status !== 'waiting') bad.push('CAMS file not waiting');
      if(!by('MFSD_ZZ.zip') || by('MFSD_ZZ.zip').status !== 'waiting') bad.push('KFintech zip (a Gmail forward, known by its subject) not waiting');
      if(by('logo.png')) bad.push('a picture was taken as a file');
      if(by('numbers.csv')) bad.push('the newsletter was taken');
      if(!by('WBR_AUM_ZZ copy.csv') || by('WBR_AUM_ZZ copy.csv').status !== 'duplicate') bad.push('the resent file is not a duplicate');
      if(!items.some((x) => x.status === 'nofile' && /ready to download/.test(x.subject))) bad.push('the mail with no file is not noted');
      if(items.some((x) => 'mailId' in x)) bad.push('the mailbox ids reach the page');
      if(bad.length) throw new Error(bad.join('; '));
    });

    await t.step('2. reading again takes nothing new', async () => {
      const r = await req('POST', '/api/rta-mail/check', {cookie: admin});
      const k = r.json.check;
      if(!k.ok || k.mails || k.files || k.duplicates) throw new Error(JSON.stringify(k));
      if(r.json.items.length !== 4) throw new Error('items ' + r.json.items.length);
    });

    await t.step('3. a team member is refused; the zip password never comes back', async () => {
      const rm = await signInAs(admin, {id: 'ZRM1', email: 'zrm1@zz.test'});
      for(const [m, p] of [['GET', '/api/rta-mail'], ['POST', '/api/rta-mail/claim'], ['POST', '/api/rta-mail/check'], ['PUT', '/api/rta-mail/config']]){
        const r = await req(m, p, {cookie: rm, json: m === 'GET' ? undefined : {}});
        if(r.status !== 403) throw new Error(m + ' ' + p + ' answered ' + r.status + ' to a team member');
      }
      const g = await req('GET', '/api/rta-mail', {cookie: admin});
      if(/zz-zip-pass/.test(g.text) || !g.json.config.hasPassword) throw new Error('password: ' + g.text.slice(0, 300));
    });

    await t.step('4. an admin page imports them: matched, filled in, new clients flagged, AUM filed', async () => {
      const run = await t.eval(async () => { const r = await rtamRun('test'); return r && {items: r.items, results: r.results}; });
      if(!run || run.items !== 2) throw new Error('run ' + JSON.stringify(run));
      const g = await req('GET', '/api/rta-mail', {cookie: admin});
      const by = (name) => g.json.items.find((x) => x.name === name);
      const bad = [];
      ['WBR_AUM_ZZ.csv', 'MFSD_ZZ.zip'].forEach((n) => { const x = by(n); if(!x || x.status !== 'done') bad.push(n + ' ' + JSON.stringify(x)); });
      if(!/new client/.test(by('WBR_AUM_ZZ.csv').summary)) bad.push('CAMS summary: ' + by('WBR_AUM_ZZ.csv').summary);
      const book = await t.eval(() => {
        if(typeof maInvalidate === 'function') maInvalidate();
        const live = DB.clients.filter((c) => !c.deletedAt && /RTAMAIL/i.test(c.cmsName));
        const st = maState();
        return {
          clients: live.map((c) => ({name: c.cmsName, pan: c.pan || '', mobile: c.mobile || '', review: !!c.registrarReview, via: c.createdVia || ''})),
          holdings: st.holdings.filter((h) => /RTAMAIL/i.test(h.client_name || '') || live.some((c) => c.id === h.clientId))
            .map((h) => h.platform + '|' + h.identifier + '|' + h.current_value).sort(),
        };
      });
      const asha = book.clients.filter((c) => c.pan === 'AAZPZ1111A');
      if(asha.length !== 1) bad.push('Asha is ' + asha.length + ' records');
      else {
        if(asha[0].mobile !== '9000000101') bad.push('Asha\'s mobile not filled in: ' + asha[0].mobile);
        if(asha[0].review) bad.push('Asha (already in BOSS) is flagged as new');
      }
      ['BBZPZ2222B', 'CCZPZ3333C'].forEach((p) => { const c = book.clients.filter((x) => x.pan === p);
        if(c.length !== 1 || !c[0].review || !/Registrar mail/.test(c[0].via)) bad.push(p + ' ' + JSON.stringify(c)); });
      ['CAMS|7100001/11|250000', 'CAMS|7100002/22|120000', 'KFintech|9100000301|95500', 'KFintech|9100000302|80000'].forEach((h) => {
        if(!book.holdings.includes(h)) bad.push('holding ' + h + ' missing in ' + JSON.stringify(book.holdings)); });
      if(bad.length) throw new Error(bad.join('; '));
    });

    await t.step('5. nothing is handed out twice; a file imported is done', async () => {
      const c1 = await req('POST', '/api/rta-mail/claim', {cookie: admin, json: {tab: 'other'}});
      if(!c1.json.ok || c1.json.items.length) throw new Error('claim after import ' + c1.text);
      const again = await t.eval(async () => rtamRun('test'));
      if(!again || again.items !== 0) throw new Error('second run ' + JSON.stringify(again));
      const n = await t.eval(() => DB.clients.filter((c) => !c.deletedAt && /RTAMAIL/i.test(c.cmsName)).length);
      if(n !== 3) throw new Error(n + ' RTAMAIL clients');
    });

    await t.step('6. the card lists the files and the new clients, and marks them reviewed', async () => {
      await t.eval(() => { if(typeof closeModal === 'function') closeModal(); maNav('upload'); RTAM.open = true; rtamLoad(); });
      await t.page.waitForFunction(() => { const c = document.getElementById('rtamCard'); return c && /WBR_AUM_ZZ\.csv/.test(c.textContent) && /2 new clients to review/.test(c.textContent); }, null, {timeout: 15000});
      if(process.env.SHOT){ await t.eval(() => document.getElementById('rtamCard').scrollIntoView()); await t.page.screenshot({path: process.env.SHOT + '/rta-mail-card.png', fullPage: false}); }
      await t.eval(() => rtamReviewed('*'));
      const left = await t.eval(() => rtamReviewList().length);
      if(left) throw new Error(left + ' still to review');
    });

    await t.step('7. a report sent as a download link is fetched from the registrar and imported; other links are not followed', async () => {
      const dl = 'http://127.0.0.1:' + MS_PORT + '/mailback_result/';
      const table = (href) => `<table><tr><td>Email</td><td>zz.firm@zz.test</td></tr><tr><td>DownloadURL</td><td><a href="${href}">${href}</a></td></tr>
        <tr><td>File Type</td><td>DBF</td></tr></table><p>Use <a href="https://www.7-zip.org/">7-zip</a>. <a href="http://evil.zz.test/mailback_result/x.zip">x</a></p>`;
      MAILS.push({id: 'M6', internetMessageId: '<m6@zz.test>', subject: 'WBR9. Investor Static details feed - CRMS Format, Request Id:ZZ227R9', from: from('donotreply@camsonline.com'),
        receivedDateTime: ago(1), hasAttachments: false, att: [], body: table(dl + 'ZZWBR9R9.zip')});
      MAILS.push({id: 'M7', internetMessageId: '<m7@zz.test>', subject: 'Fwd: WBR9. Investor Static details feed - CRMS Format, Request Id:ZZ188R9', from: from('zz.firm@gmail.zz.test'),
        receivedDateTime: ago(0.5), hasAttachments: false, att: [], body: table(dl + 'ZZOLDR9.zip')});
      const r = await req('POST', '/api/rta-mail/check', {cookie: admin});
      const k = r.json.check, items = r.json.items;
      const bad = [];
      if(!k.ok || k.mails !== 2 || k.files !== 1) bad.push('check ' + JSON.stringify(k));
      const got = items.find((x) => /ZZ227R9/.test(x.subject));
      if(!got || got.name !== 'ZZWBR9R9.zip' || got.status !== 'waiting' || got.via !== 'link') bad.push('linked file ' + JSON.stringify(got));
      const old = items.find((x) => /ZZ188R9/.test(x.subject));
      if(!old || old.status !== 'nofile' || !/expired/.test(old.summary)) bad.push('expired link ' + JSON.stringify(old));
      if(!DL.hits.includes('/mailback_result/files/ZZWBR9R9.zip')) bad.push('the redirect was not followed: ' + DL.hits.join(' '));
      if(bad.length) throw new Error(bad.join('; '));
      /* the link works again: Try the link again takes it */
      DL.expired = false;
      const again = await req('POST', '/api/rta-mail/retry/' + encodeURIComponent(old.id), {cookie: admin});
      const now = again.json && again.json.items.filter((x) => /ZZ188R9/.test(x.subject));
      if(!now || now.length !== 1 || now[0].name !== 'ZZOLD_WBR9.zip' || now[0].status !== 'waiting') throw new Error('retry ' + JSON.stringify(now));
      /* both imported as CAMS folio masters: new investors, flagged for review */
      const run = await t.eval(async () => { const r = await rtamRun('test'); return r && {items: r.items}; });
      if(!run || run.items !== 2) throw new Error('run ' + JSON.stringify(run));
      const g = await req('GET', '/api/rta-mail', {cookie: admin});
      const done = g.json.items.filter((x) => x.via === 'link');
      if(done.length !== 2 || done.some((x) => x.status !== 'done')) throw new Error('import ' + JSON.stringify(done));
      const added = await t.eval(() => DB.clients.filter((c) => !c.deletedAt && /^(DDZPZ4444D|EEZPZ5555E)$/.test(c.pan || ''))
        .map((c) => c.cmsName + '|' + (c.mobile || '') + '|' + !!c.registrarReview).sort());
      if(added.join(';') !== 'ZZ NEEL RTAMAIL|9000000105|true;ZZ NEHA RTAMAIL|9000000104|true') throw new Error('clients ' + JSON.stringify(added));
    });
  } finally {
    await new Promise((r) => ms.close(r));
  }
});
