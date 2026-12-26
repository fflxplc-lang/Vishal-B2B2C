/* NSE MF INVEST (21-12-2026) — "I have an NSE API key and credential, how do I integrate it".

   A stand-in for NSE's NMF II API (on BOSS_PORT + 331, where the runners point NSE_MF_URL)
   checks every request the way NSE does: the memberId header, and an Authorization header
   whose encrypted password opens with the License Key to the API Secret.

     1. only an administrator reaches it; nothing can be pulled before the four values are in
     2. the API Secret and License Key are saved but never returned, in the API or the page
     3. a wrong License Key is refused by "NSE" and the test says so in NSE's words
     4. the right one connects; the test is a read of today's orders
     5. a pull of 10 days asks NSE in 7-day windows for orders and 31-day ones for SIPs, keeps
        each order once (the confirmed report over the provisional one), records a status change
     6. orders and SIPs are matched to BOSS clients by UCC No., then email, then mobile
     7. the NAV file is read, and serves client NAVs when AMFI cannot be reached
     8. the NSE MF Invest screen lists the orders and links the matched client
   Synthetic people only (ZZ …, @zz.test, 9000000xxx). */
const http = require('http');
const path = require('path');
const {suite} = require('../lib/harness');
const nse = require(path.join(__dirname, '..', '..', 'nse-mf.js'));

const PORT = Number(process.env.BOSS_PORT || 3000);
const NSE_PORT = PORT + 331;
function req(method, p, opts){
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const headers = Object.assign({Host: 'localhost:' + PORT}, opts.headers || {});
    let body = null;
    if(opts.json !== undefined){ body = JSON.stringify(opts.json); headers['Content-Type'] = 'application/json'; }
    if(opts.form){ body = new URLSearchParams(opts.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    if(opts.cookie) headers.Cookie = opts.cookie;
    if(body !== null) headers['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({host: '127.0.0.1', port: PORT, method, path: p, headers, timeout: 60000}, res => {
      let data = ''; res.on('data', d => data += d);
      res.on('end', () => {
        const set = [].concat(res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('finowise_session='));
        let json = null; try { json = JSON.parse(data); } catch(e) {}
        resolve({status: res.statusCode, json, text: data, cookie: set || opts.cookie || ''});
      });
    });
    r.on('error', reject);
    if(body !== null) r.write(body);
    r.end();
  });
}
const must = (r, what) => { if(r.status !== 200) throw new Error(what + ': ' + r.status + ' ' + r.text.slice(0, 300)); return r.json; };

/* ---- the stand-in NSE ---- */
const CRED = {loginId: 'ZZFINOWISE', memberCode: '90001', apiSecret: 'zz-secret-Ab12', licenseKey: 'zz-licence-Cd34'};
const ymd = ms => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const DAY = 86400000;
const D0 = ymd(Date.now() - 9 * DAY), D3 = ymd(Date.now() - 6 * DAY), D8 = ymd(Date.now() - DAY);
const slash = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
const calls = [];
let orderStatus2 = 'ALLOTMENT DONE';
let xsipStatus = 'ACTIVE';
let mandateStatus = 'PENDING';
let hangAuth = false;   // the stand-in never answers the client authorisation report, as NSE Live did (26-12-2026)
const normD = s => { const m = /^(\d{2})[\/-](\d{2})[\/-](\d{4})/.exec(String(s || '')); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; };
function order(id, date, code, amount, remark, extra){
  return Object.assign({member_id: CRED.memberCode, order_date: slash(date), request_date: slash(date), order_time: '10:15:00', order_id: id, client_code: code,
    first_applicant_name: 'ZZ ' + code, scheme_code: 'ZZMID-GR', scheme_name: 'ZZ MIDCAP FUND - REGULAR PLAN - GROWTH', isin: 'INF000ZZ0001',
    transaction_type: 'P', amount: String(amount), quantity: '-', folio_no: '-', order_status: 'VALID', order_remark: remark, order_type: 'NRM', order_sub_type: 'NRM',
    email: '-', mobile_no: '-'}, extra || {});
}
const inRange = (d, a, b) => d >= a && d <= b;
const dmyToYmd = s => s.slice(6, 10) + '-' + s.slice(3, 5) + '-' + s.slice(0, 2);
function nseServer(){
  return http.createServer((rq, rs) => {
    let raw = ''; rq.on('data', d => raw += d);
    rq.on('end', () => {
      const send = (code, obj, type) => { rs.writeHead(code, {'Content-Type': type || 'application/json'}); rs.end(typeof obj === 'string' ? obj : JSON.stringify(obj)); };
      const report = rq.url.replace(/^\/nsemfdesk\/api\/v2\/reports\//, '');
      let body = {}; try { body = JSON.parse(raw || '{}'); } catch(e) {}
      calls.push({report, body, headers: rq.headers});
      // NSE's sign-in: memberId, and Basic base64(login:encrypted password) that opens to "<secret>|<random>"
      let okAuth = false;
      try {
        const basic = Buffer.from(String(rq.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString('utf8');
        const i = basic.indexOf(':');
        const plain = nse.decryptPassword(basic.slice(i + 1), CRED.licenseKey);
        okAuth = basic.slice(0, i) === CRED.loginId && rq.headers.memberid === CRED.memberCode && new RegExp('^' + CRED.apiSecret + '\\|\\d+$').test(plain);
      } catch(e) { okAuth = false; }
      if(!okAuth) return send(403, {status: '403 FORBIDDEN', error_type: 'unauthorized', message: 'Invalid authorization header or IP Address not mapped with user.'});
      if(rq.method !== 'POST') return send(405, {message: 'Method not allowed'});
      const rows = (list) => list.length ? {response_status: 'S', report_data_total: String(list.length), report_data: list} : {response_status: 'F', error_remark: 'No Record Found!!'};
      if(report === 'ORDER_STATUS' || report === 'PROV_ORDERS'){
        const span = (Date.parse(body.to_date) - Date.parse(body.from_date)) / DAY + 1;
        if(!(span >= 1 && span <= 7)) return send(200, {response_status: 'F', error_remark: 'Maximum Date range should be 7 days'});
        const all = report === 'ORDER_STATUS'
          ? [order('900000000001', D0, 'ZZUCC01', 5000, 'ALLOTMENT DONE'), order('900000000002', D8, 'ZZUCC02', 12000, orderStatus2),
             order('900000000003', D3, 'ZZNOBODY', 700, 'PAYMENT NOT RECEIVED', {order_status: 'INVALID'}), order('900000000004', D8, 'ZZOTHER', 2500, 'ALLOTMENT DONE', {email: 'zz.mail.match@zz.test'})]
          : [order('900000000002', D8, 'ZZUCC02', 12000, 'PROVISIONAL ORDER')];
        return send(200, rows(all.filter(o => inRange(dmyToYmd(o.order_date.replace(/\//g, '-')), body.from_date, body.to_date))));
      }
      if(report === 'SIP_REG_REPORT' || report === 'XSIP_REG_REPORT'){
        const a = dmyToYmd(body.from_date), b = dmyToYmd(body.to_date);
        const span = (Date.parse(b) - Date.parse(a)) / DAY;
        if(!(span >= 0 && span <= 31)) return send(200, {response_status: 'F', error_remark: '31 days gap between two dates'});
        const reg = d => d.slice(8, 10) + ' ' + ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'][+d.slice(5, 7) - 1] + ' ' + d.slice(0, 4);
        const list = report === 'SIP_REG_REPORT'
          ? [{status: 'ACTIVE', client_code: 'ZZUCC01', client_name: 'ZZ ONE', sip_reg_number: '202600000000001', sip_reg_date: reg(D3), amc_name: 'ZZ MUTUAL FUND',
              rta_scheme_code: 'ZZMID', scheme_name: 'ZZ MIDCAP FUND GROWTH', frequency_type: 'MONTHLY', start_date: reg(D8), end_date: '01 JAN 2036', installments_amount: '3000', primary_holder_mobile: '-'}]
          : [{status: xsipStatus, client_code: 'ZZOTHER2', client_name: 'ZZ MOBILE', xsip_registration_no: '202600000000002', xsip_registration_date: reg(D8), amc_name: 'ZZ MUTUAL FUND',
              rta_scheme_code: 'ZZFLX', scheme_name: 'ZZ FLEXI CAP FUND GROWTH', frequency_type: 'MONTHLY', start_date: reg(D8), end_date: '01 JAN 2036', installments_amount: '1500', primary_holder_mobile: '9000000777'}];
        return send(200, rows(list.filter(s => inRange(dmyToYmd((s.sip_reg_date || s.xsip_registration_date).replace(/ /g, '-').replace(/-([A-Z]{3})-/, (m, mo) => '-' + String(['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'].indexOf(mo) + 1).padStart(2, '0') + '-')), a, b))));
      }
      // The other reports: each its own window and date format, as NSE's API document gives them.
      const OTHER = {MANDATE_STATUS: [31, 'ymd'], TRANSACTION_DETAIL_REPORT: [7], '2FA': [7], CLIENT_AUTHORIZATION: [7], ALLOTMENT_STATEMENT: [30],
        REDEMPTION_STATEMENT: [30], STEPUP_REG_REPORT: [31], STP_REG_REPORT: [31], SWP_REG_REPORT: [31]};
      if(OTHER[report]){
        if(report === 'CLIENT_AUTHORIZATION' && hangAuth) return;   // no answer at all
        const [win, fmt] = OTHER[report];
        const ok = fmt === 'ymd' ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{2}-\d{2}-\d{4}$/;
        if(!ok.test(body.from_date || '') || !ok.test(body.to_date || '')) return send(200, {response_status: 'F', error_remark: 'Invalid date format'});
        const a = fmt === 'ymd' ? body.from_date : dmyToYmd(body.from_date), b = fmt === 'ymd' ? body.to_date : dmyToYmd(body.to_date);
        const span = (Date.parse(b) - Date.parse(a)) / DAY;
        if(!(span >= 0 && span <= win)) return send(200, {response_status: 'F', error_remark: win + ' days gap between two dates'});
        const dash = d => d.slice(8, 10) + '-' + d.slice(5, 7) + '-' + d.slice(0, 4);
        const list = {
          MANDATE_STATUS: [{mandateId: '2026000000001', clientCode: 'ZZUCC01', clientName: 'ZZ ONE', bankName: 'ZZ BANK', amount: '100000', registrationDate: slash(D3),
            status: mandateStatus, umrnNo: 'ZZUMRN0000000001', mandateCollectionType: 'ENACH', startDate: slash(D3), endDate: '31/12/2050', remarks: ' ', approvedDate: ' '}],
          TRANSACTION_DETAIL_REPORT: [{client_code: 'ZZUCC02', primary_holder_name: 'ZZ TWO', product_type: 'PUR', product_id: '900000000002', product_reg_date_time: slash(D8) + ' 10:15:00',
            transaction_type: 'P', scheme_name_from: 'ZZ MIDCAP FUND', amount_units: '12000', payment_status: 'PAID', primary_holder_auth_status: 'AUTHENTICATED', order_status: 'ALLOTTED'}],
          '2FA': [{product_type: 'PUR', product_id: '900000000002', product_reg_datetime: slash(D8) + ' 10:15:00', client_code: 'ZZUCC02', primary_holder_name: 'ZZ TWO',
            primary_holder_authentication_status: 'PENDING', primary_holder_mobile: '9000000702'}],
          CLIENT_AUTHORIZATION: [{client_code: 'ZZNEW01', primary_holder_name: 'ZZ NEW', auth_status: 'PENDING', auth_email_sent: 'Y', created_at: dash(D8) + ' 11:00:00',
            first_holder_email: 'four@zz.test', primary_holder_kyc_status: 'KYC VALIDATED', bank1_name: 'ZZ BANK', bank1_status: 'APPROVED'}],
          ALLOTMENT_STATEMENT: [{orderno: '900000000001', clientcode: 'ZZUCC01', clientname: 'ZZ ONE', reportdate: slash(D0), orderdate: slash(D0), schemename: 'ZZ MIDCAP FUND',
            amount: '5000', allottednav: '123.4567', allottedqty: '40.4993', allotmentamt: '4999.75', foliono: 'ZZF1', validflag: 'Y', stampduty: '0.25'}],
          REDEMPTION_STATEMENT: [{orderno: '900000000009', clientcode: 'ZZUCC01', clientname: 'ZZ ONE', reportdate: slash(D3), orderdate: slash(D3), scheme_name: 'ZZ MIDCAP FUND',
            allottedqty: '10', allottednav: '120', allottedamt: '1200', foliono: 'ZZF1', validflag: 'Y'}],
          STEPUP_REG_REPORT: [{status: 'ACTIVE', client_code: 'ZZUCC01', client_name: 'ZZ ONE', sip_xsip_regn_number: '202600000000001', sip_xsip_regn_date: dash(D3), sip_xsip_type: 'SIP',
            scheme_name: 'ZZ MIDCAP FUND', stepup_amount: '500', stepup_frequency: 'YEARLY', stepup_start__effective_date: dash(D8)}],
          STP_REG_REPORT: [{status: 'ACTIVE', client_code: 'ZZUCC02', stp_registration_no: '202600000000011', stp_registration_date: dash(D8), from_scheme_name: 'ZZ LIQUID FUND',
            to_scheme_name: 'ZZ MIDCAP FUND', frequency_type: 'MONTHLY', transfer_amount: '2000', mobile_no: '-'}],
          SWP_REG_REPORT: [{status: 'ACTIVE', client_code: 'ZZSWP01', swp_registration_no: '202600000000021', swp_registration_date: dash(D3), scheme_name: 'ZZ DEBT FUND',
            frequency_type: 'MONTHLY', withdrawl_amount: '1000', mobile_no: '9000000703'}],
        }[report];
        const dateOf = r => normD(r.registrationDate || r.product_reg_date_time || r.product_reg_datetime || r.created_at || r.reportdate || r.sip_xsip_regn_date || r.stp_registration_date || r.swp_registration_date);
        return send(200, rows(list.filter(r => inRange(dateOf(r), a, b))));
      }
      if(report === 'MASTER_DOWNLOAD'){
        if(body.file_type !== 'NAV') return send(200, {response_status: 'F', response_status_remarks: 'No Record Found!!'});
        rs.writeHead(200, {'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="NSE_NSEINVEST_NAV_TEST.txt"'});
        return rs.end(['ZZMID-GR|ZZ MIDCAP FUND - REGULAR PLAN - GROWTH|INF000ZZ0001|' + slash(D8) + '|123.4567',
          'ZZFLX-GR|ZZ FLEXI CAP FUND - DIRECT PLAN - GROWTH|INF000ZZ0002|' + slash(D8) + '|45.6700', 'garbage line without a nav'].join('\n'));
      }
      send(404, {message: 'unknown report ' + report});
    });
  });
}

suite({}, async t => {
  const srv = nseServer();
  await new Promise(r => srv.listen(NSE_PORT, '127.0.0.1', r));
  try {
    await t.page.goto('about:blank');
    const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
    const A = (method, p, json) => req(method, p, {cookie: admin, json});
    const put = async (key, value) => { const r = await req('PUT', '/api/storage/' + key, {cookie: admin, json: {value: JSON.stringify(value)}}); if(r.status !== 200) throw new Error('put ' + key + ': ' + r.status); };

    await t.step('the encrypted password is NSE’s shape and opens with the License Key only', async () => {
      const enc = nse.encryptedPassword('S3cret', 'LicKey', {salt: '9A1c74744b944d9bd34e7de3a964fb19'.toLowerCase(), iv: '90e9c0485bc76e864e5aae05a34d356f', rnd: '34533412321'});
      const parts = Buffer.from(enc, 'base64').toString('utf8').split('::');
      if(parts.length !== 3 || parts[0] !== '90e9c0485bc76e864e5aae05a34d356f') throw new Error('not base64(iv::salt::aes): ' + parts.join(' | '));
      if(nse.decryptPassword(enc, 'LicKey') !== 'S3cret|34533412321') throw new Error('does not decrypt');
      let wrong = false; try { wrong = nse.decryptPassword(enc, 'OtherKey') === 'S3cret|34533412321'; } catch(e) {}
      if(wrong) throw new Error('opened with the wrong key');
      const w = nse.windows('2026-01-01', '2026-01-20', 7).map(x => x.join('…'));
      if(w.join(' ') !== '2026-01-01…2026-01-07 2026-01-08…2026-01-14 2026-01-15…2026-01-20') throw new Error('windows ' + w.join(' '));
      if(nse.normDate('28 MAR 2025') !== '2025-03-28' || nse.normDate('21/08/2026') !== '2026-08-21') throw new Error('dates');
      return 'base64(iv::salt::AES-128) of "secret|random"; 7-day windows; NSE’s three date styles';
    });

    await t.step('only an administrator reaches it; nothing is pulled before the four values are in', async () => {
      const anon = await req('GET', '/api/nse-mf/overview');
      if(anon.status === 200) throw new Error('reachable without signing in');
      const ov = must(await A('GET', '/api/nse-mf/overview'), 'overview');
      if(ov.settings.missing.length !== 4) throw new Error('missing ' + ov.settings.missing);
      const p = await A('POST', '/api/nse-mf/pull', {});
      if(p.status !== 400 || !/Login User ID/.test(p.json.message)) throw new Error('pulled with no credentials: ' + p.status + ' ' + p.text.slice(0, 200));
      return 'signed out: ' + anon.status + '; "' + p.json.message + '"';
    });

    await t.step('a wrong License Key is refused by NSE, in NSE’s words; the secret and key are never returned', async () => {
      const s = must(await A('PUT', '/api/nse-mf/settings', {env: 'uat', loginId: CRED.loginId, memberCode: CRED.memberCode, apiSecret: CRED.apiSecret, licenseKey: 'zz-wrong-key', enabled: true}), 'save');
      if(!s.settings.hasApiSecret || !s.settings.hasLicenseKey) throw new Error('not saved');
      const all = JSON.stringify(must(await A('GET', '/api/nse-mf/overview'), 'overview')) + JSON.stringify((await A('GET', '/api/connections')).json);
      if(all.includes(CRED.apiSecret) || all.includes('zz-wrong-key')) throw new Error('a secret came back to the browser');
      const r = await A('POST', '/api/nse-mf/test', {});
      if(r.json.ok || !/not mapped with user/.test(r.json.message) || !/IP/.test(r.json.message)) throw new Error('test: ' + r.text.slice(0, 300));
      return r.json.message.slice(0, 120) + '…';
    });

    await t.step('with the right key it connects; the test only reads today’s orders', async () => {
      must(await A('PUT', '/api/nse-mf/settings', {licenseKey: CRED.licenseKey}), 'save');
      const n = calls.length;
      const r = must(await A('POST', '/api/nse-mf/test', {}), 'test');
      if(!r.ok || !/Connected/.test(r.message)) throw new Error(r.message);
      const c = calls.slice(n);
      if(c.length !== 1 || c[0].report !== 'ORDER_STATUS' || c[0].body.from_date !== ymd(Date.now())) throw new Error('called ' + JSON.stringify(c.map(x => [x.report, x.body])));
      for(const h of ['user-agent', 'accept', 'accept-language', 'accept-encoding']) if(!c[0].headers[h]) throw new Error('no ' + h + ' header');
      return r.message;
    });

    await t.step('a 10-day pull asks in 7-day and 31-day windows, keeps each order once, matches clients', async () => {
      await put('clients', [
        {id: 'ZZC1', name: 'ZZ Client One', uccNo: 'zzucc01', email: 'one@zz.test', mobile: '9000000701'},
        {id: 'ZZC2', name: 'ZZ Client Two', uccNo: 'ZZUCC02', email: 'two@zz.test', mobile: '9000000702'},
        {id: 'ZZC3', name: 'ZZ Client Mail', email: 'zz.mail.match@zz.test', mobile: '9000000703'},
        {id: 'ZZC4', name: 'ZZ Client Mobile', email: 'four@zz.test', mobile: '+91 90000 00777', rmName: 'ZZ RM Four'}]);
      // What the team already had in BOSS: an unplaced purchase and an unplaced SIP for client one, and the DBT entry behind the purchase.
      await put('transactions', [
        {id: 'TXN-ZZA', clientId: 'ZZC1', transactionType: 'Purchase', productCategory: 'Mutual Fund', schemeName: 'ZZ Midcap Fund', amount: '5,000', status: 'Not Started',
         initiatedDate: ymd(Date.now() - 12 * DAY), businessEntryId: 'BE-ZZA'},
        {id: 'TXN-ZZS', clientId: 'ZZC1', transactionType: 'SIP', productCategory: 'Mutual Fund', schemeName: 'ZZ Midcap Fund', amount: '3000', status: 'Not Started',
         initiatedDate: ymd(Date.now() - 8 * DAY)},
        {id: 'TXN-ZZX', clientId: 'ZZC2', transactionType: 'Purchase', productCategory: 'Mutual Fund', schemeName: 'Some Other Fund', amount: '12000', status: 'Not Started',
         initiatedDate: ymd(Date.now() - 2 * DAY)}]);
      await put('businessEntries', [{id: 'BE-ZZA', clientId: 'ZZC1', amount: '5000', status: 'In Progress'}]);
      const n = calls.length;
      const r = must(await A('POST', '/api/nse-mf/pull', {from: D0, to: ymd(Date.now()), what: ['orders', 'sips']}), 'pull');
      if(!r.ok) throw new Error(r.message);
      const c = calls.slice(n);
      const ord = c.filter(x => x.report === 'ORDER_STATUS'), prov = c.filter(x => x.report === 'PROV_ORDERS');
      const sip = c.filter(x => x.report === 'SIP_REG_REPORT'), xsip = c.filter(x => x.report === 'XSIP_REG_REPORT');
      if(ord.length !== 2 || prov.length !== 2 || sip.length !== 1 || xsip.length !== 1) throw new Error('calls ' + c.map(x => x.report).join(','));
      if(!/^\d{2}-\d{2}-\d{4}$/.test(sip[0].body.from_date)) throw new Error('SIP dates are DD-MM-YYYY: ' + sip[0].body.from_date);
      const o = must(await A('GET', '/api/nse-mf/orders'), 'orders');
      if(o.total !== 4) throw new Error('orders ' + o.total + ' ' + o.rows.map(x => x.order_id));
      const by = Object.fromEntries(o.rows.map(x => [x.order_id, x]));
      if(by['900000000002'].report !== 'ORDER_STATUS' || by['900000000002'].order_remark !== 'ALLOTMENT DONE') throw new Error('provisional row won over the confirmed one');
      if(by['900000000001'].clientId !== 'ZZC1' || by['900000000001'].matchedOn !== 'UCC') throw new Error('UCC (any case) did not match: ' + JSON.stringify(by['900000000001']));
      if(by['900000000004'].clientId !== 'ZZC3' || by['900000000004'].matchedOn !== 'email') throw new Error('email did not match');
      if(by['900000000003'].clientId) throw new Error('an unknown client code was matched');
      const s = must(await A('GET', '/api/nse-mf/sips'), 'sips');
      const x = s.rows.find(y => y.kind === 'XSIP');
      if(s.total !== 2 || !x || x.clientId !== 'ZZC4' || x.matchedOn !== 'mobile' || x.regDate !== D8) throw new Error('sips ' + JSON.stringify(s.rows));
      const un = must(await A('GET', '/api/nse-mf/orders?match=unmatched'), 'unmatched');
      if(un.total !== 1) throw new Error('unmatched filter ' + un.total);
      return '4 orders (1 not matched), 2 SIPs; UCC, email and mobile matches; ' + c.length + ' calls';
    });

    await t.step('the pull updates BOSS: existing transactions are moved, the rest created, the DBT entry completed', async () => {
      const get = async key => JSON.parse((await req('GET', '/api/storage/' + key, {cookie: admin})).json?.value || '[]');
      const tx = await get('transactions');
      const by = id => tx.find(x => x.id === id);
      const nse = id => tx.find(x => x.nseOrderId === id);
      const a = by('TXN-ZZA');
      if(!a || a.nseOrderId !== '900000000001' || a.status !== 'Completed' || !a.allottedAt || a.referenceNo !== '900000000001') throw new Error('the existing purchase was not linked and allotted: ' + JSON.stringify(a));
      if(tx.filter(x => x.nseOrderId === '900000000001').length !== 1) throw new Error('order 1 is in BOSS twice');
      const two = nse('900000000002');
      if(!two || two.id === 'TXN-ZZX' || two.clientId !== 'ZZC2' || two.status !== 'Completed' || two.sourceModule !== 'NSE MF Invest' || two.isin !== 'INF000ZZ0001')
        throw new Error('order 2 (a different scheme from TXN-ZZX) should be a new transaction: ' + JSON.stringify(two));
      if(by('TXN-ZZX').status !== 'Not Started' || by('TXN-ZZX').nseOrderId) throw new Error('a transaction of another scheme was taken');
      const four = nse('900000000004');
      if(!four || four.clientId !== 'ZZC3' || four.amount !== '2500') throw new Error('order 4 ' + JSON.stringify(four));
      if(nse('900000000003')) throw new Error('an order of an unmatched client was put in BOSS');
      const s = by('TXN-ZZS');
      if(s.nseSipRegNo !== '202600000000001' || s.status !== 'In Progress' || !s.placedAt) throw new Error('the existing SIP was not placed under its registration: ' + JSON.stringify(s));
      const x = tx.find(y => y.nseSipRegNo === '202600000000002');
      if(!x || x.clientId !== 'ZZC4' || x.transactionType !== 'SIP' || x.amount !== '1500' || x.rmName !== 'ZZ RM Four' || x.status !== 'In Progress') throw new Error('XSIP ' + JSON.stringify(x));
      const be = (await get('businessEntries')).find(e => e.id === 'BE-ZZA');
      if(be.status !== 'Completed' || be.recognisedByTxnId !== 'TXN-ZZA') throw new Error('DBT entry ' + JSON.stringify(be));
      if((await get('businessEntries')).length !== 1) throw new Error('a DBT entry was created');
      const audit = (await get('auditLog')).filter(l => l.by === 'NSE MF Invest');
      if(!audit.some(l => l.action === 'Created from an NSE order') || !audit.some(l => l.action === 'Linked to an NSE order')) throw new Error('no audit lines');
      // Once more: nothing new.
      const n = tx.length;
      const again = must(await A('POST', '/api/nse-mf/sync', {}), 'sync');
      if((await get('transactions')).length !== n || again.counts.created || again.counts.sipsCreated) throw new Error('a second sync added rows: ' + JSON.stringify(again.counts));
      // The ledger the rest of BOSS reads: AUM from completed money, the SIP book from SIP transactions not rejected.
      const done = (await get('transactions')).filter(y => y.status === 'Completed').reduce((m, y) => m + Number(String(y.amount).replace(/,/g, '')), 0);
      const sip = (await get('transactions')).filter(y => /sip/i.test(y.transactionType) && y.status !== 'Rejected').reduce((m, y) => m + Number(y.amount), 0);
      if(done !== 19500 || sip !== 4500) throw new Error('completed ₹' + done + ', SIP ₹' + sip);
      return '1 linked + 2 created orders, 1 linked + 1 created SIP, DBT entry completed; completed ₹' + done + ', SIP book ₹' + sip + '/mo; a second sync changed nothing';
    });

    await t.step('a SIP cancelled on NSE leaves the SIP book; a client given their UCC No. later is picked up', async () => {
      const get = async key => JSON.parse((await req('GET', '/api/storage/' + key, {cookie: admin})).json?.value || '[]');
      xsipStatus = 'CXL';
      const clients = await get('clients');
      clients.push({id: 'ZZC5', name: 'ZZ Client Late', uccNo: 'ZZNOBODY', email: 'late@zz.test', mobile: '9000000705'});
      await put('clients', clients);
      must(await A('POST', '/api/nse-mf/pull', {from: D0, to: ymd(Date.now()), what: ['sips']}), 'pull');
      const x = (await get('transactions')).find(y => y.nseSipRegNo === '202600000000002');
      if(x.status !== 'Rejected' || !/CXL/.test(x.lastRejectionReason)) throw new Error('cancelled SIP ' + JSON.stringify(x));
      const late = (await get('transactions')).find(y => y.nseOrderId === '900000000003');
      if(!late || late.clientId !== 'ZZC5' || late.status !== 'Rejected' || !/PAYMENT NOT RECEIVED/.test(late.lastRejectionReason)) throw new Error('late client ' + JSON.stringify(late));
      return 'XSIP → Rejected (“' + x.lastRejectionReason + '”); the invalid order of the late client recorded as rejected';
    });

    await t.step('a status change is recorded; pulling the same days again adds nothing', async () => {
      orderStatus2 = 'REDEMPTION PROCESSED';
      const r = must(await A('POST', '/api/nse-mf/pull', {from: D0, to: ymd(Date.now()), what: ['orders']}), 'pull');
      const cnt = r.pull.counts.orders;
      if(cnt.new !== 0 || cnt.changed !== 1) throw new Error('counts ' + JSON.stringify(cnt));
      const o = must(await A('GET', '/api/nse-mf/orders?q=900000000002'), 'order');
      const h = o.rows[0].history.map(x => x.remark);
      if(h.join(' → ') !== 'PROVISIONAL ORDER → ALLOTMENT DONE → REDEMPTION PROCESSED') throw new Error('history ' + h.join(' → '));
      const big = await A('POST', '/api/nse-mf/pull', {from: '2026-01-01', to: '2026-12-01'});
      if(big.status !== 400) throw new Error('a year in one pull was accepted');
      return h.join(' → ');
    });

    await t.step('the NAV file is read, and gives client NAVs when AMFI cannot be reached', async () => {
      const r = must(await A('POST', '/api/nse-mf/pull', {what: ['nav']}), 'nav pull');
      if(!r.pull.counts.nav || r.pull.counts.nav.schemes !== 2 || r.pull.counts.nav.skipped !== 1) throw new Error('nav ' + JSON.stringify(r.pull));
      const n = must(await A('GET', '/api/nse-mf/nav?q=INF000ZZ0001'), 'nav');
      if(n.total !== 1 || n.rows[0].nav !== 123.4567 || n.rows[0].date !== D8) throw new Error('nav row ' + JSON.stringify(n.rows));
      // The test runners point AMFI at a port nothing listens on here.
      const m = must(await A('POST', '/api/market/nav', {items: [{name: 'ZZ Midcap Fund Regular Growth', isin: 'INF000ZZ0001'}]}), 'market nav');
      if(!m.ok || m.source !== 'NSE MF Invest' || m.results[0].nav !== 123.4567) throw new Error('fallback ' + JSON.stringify(m));
      return '2 schemes read, 1 line skipped; /api/market/nav answered from NSE: ₹' + m.results[0].nav;
    });

    await t.step('the other reports: each in its own window and date format, kept once, matched to clients, changes noticed', async () => {
      const n = calls.length;
      const r = must(await A('POST', '/api/nse-mf/pull', {from: D0, to: ymd(Date.now()), what: ['reports']}), 'reports pull');
      if(!r.ok) throw new Error('pull ' + JSON.stringify(r.pull.errors));
      const c = calls.slice(n);
      const per = {}; c.forEach(x => { per[x.report] = (per[x.report] || 0) + 1; });
      const want = {MANDATE_STATUS: 1, TRANSACTION_DETAIL_REPORT: 2, '2FA': 2, CLIENT_AUTHORIZATION: 2, ALLOTMENT_STATEMENT: 1, REDEMPTION_STATEMENT: 1, STEPUP_REG_REPORT: 1, STP_REG_REPORT: 1, SWP_REG_REPORT: 1};
      if(JSON.stringify(per) !== JSON.stringify(want)) throw new Error('calls ' + JSON.stringify(per));
      if(c.some(x => /ORDER|SIP_REG|MASTER/.test(x.report))) throw new Error('asked for orders, SIPs or NAV too');
      const list = must(await A('GET', '/api/nse-mf/reports'), 'report list');
      if(list.reports.length !== 9 || list.reports.some(x => x.rows !== 1 || !x.at)) throw new Error('list ' + JSON.stringify(list.reports.map(x => [x.key, x.rows, x.at])));
      const man = must(await A('GET', '/api/nse-mf/reports/MANDATE_STATUS'), 'mandates');
      if(man.total !== 1 || man.rows[0].clientId !== 'ZZC1' || man.rows[0].matchedOn !== 'UCC' || man.rows[0].umrnNo !== 'ZZUMRN0000000001' || man.rows[0]._date !== D3 || man.rows[0]._status !== 'PENDING')
        throw new Error('mandate ' + JSON.stringify(man.rows));
      const auth = must(await A('GET', '/api/nse-mf/reports/CLIENT_AUTHORIZATION'), 'client authorisation');
      if(auth.rows[0].clientId !== 'ZZC4' || auth.rows[0].matchedOn !== 'email') throw new Error('authorisation match ' + JSON.stringify(auth.rows[0]));
      const swp = must(await A('GET', '/api/nse-mf/reports/SWP_REG_REPORT'), 'swp');
      if(swp.rows[0].clientId !== 'ZZC3' || swp.rows[0].matchedOn !== 'mobile') throw new Error('swp match ' + JSON.stringify(swp.rows[0]));
      const al = must(await A('GET', '/api/nse-mf/reports/ALLOTMENT_STATEMENT?match=unmatched'), 'allotment');
      if(al.total !== 0) throw new Error('allotment unmatched ' + al.total);
      if(must(await A('GET', '/api/nse-mf/reports/STP_REG_REPORT?q=liquid'), 'stp').total !== 1) throw new Error('search found nothing');
      if((await A('GET', '/api/nse-mf/reports/NOT_A_REPORT')).status !== 404) throw new Error('an unknown report was answered');
      // The mandate is approved on NSE; the next pull notices it and adds no second row.
      mandateStatus = 'APPROVED';
      const again = must(await A('POST', '/api/nse-mf/pull', {from: D0, to: ymd(Date.now()), what: ['reports']}), 'pull again');
      if(again.pull.counts.MANDATE_STATUS.changed !== 1 || again.pull.counts.MANDATE_STATUS.new !== 0 || again.pull.counts.STP_REG_REPORT.same !== 1) throw new Error('counts ' + JSON.stringify(again.pull.counts));
      const man2 = must(await A('GET', '/api/nse-mf/reports/MANDATE_STATUS?status=APPROVED'), 'mandates');
      if(man2.total !== 1) throw new Error('mandate not approved');
      if(!(await A('GET', '/api/nse-mf/reports')).json.reports.every(x => x.rows === 1)) throw new Error('rows doubled');
      if((await req('GET', '/api/nse-mf/reports/MANDATE_STATUS')).status === 200) throw new Error('reachable without signing in');
      return '9 reports, ' + c.length + ' calls (7-day reports twice); UCC, email and mobile matches; the approved mandate updated in place';
    });

    await t.step('a report NSE does not answer is skipped; the other reports and the NAV file still come in', async () => {
      hangAuth = true;
      const before = must(await A('GET', '/api/nse-mf/reports'), 'list').reports.find(x => x.key === 'CLIENT_AUTHORIZATION').at;
      const n = calls.length, t0 = Date.now();
      const r = must(await A('POST', '/api/nse-mf/pull', {from: D0, to: ymd(Date.now()), what: ['reports', 'nav']}), 'pull');
      hangAuth = false;
      const c = calls.slice(n), secs = (Date.now() - t0) / 1000;
      const auth = c.filter(x => x.report === 'CLIENT_AUTHORIZATION').length;
      if(auth !== 1) throw new Error('client authorisation asked ' + auth + ' times; the second window should be skipped');
      for(const k of ['ALLOTMENT_STATEMENT', 'REDEMPTION_STATEMENT', 'STEPUP_REG_REPORT', 'STP_REG_REPORT', 'SWP_REG_REPORT', 'MASTER_DOWNLOAD'])
        if(!c.some(x => x.report === k)) throw new Error(k + ' was not asked after the timeout');
      if(r.ok || r.pull.errors.length !== 1 || !/NSE Client Authorization Report .*did not answer within 6 seconds.*skipped/.test(r.pull.errors[0])) throw new Error('errors ' + JSON.stringify(r.pull.errors));
      if(!r.pull.counts.nav || r.pull.counts.nav.schemes !== 2) throw new Error('nav ' + JSON.stringify(r.pull.counts));
      if(secs < 5.5) throw new Error('gave up after ' + secs + 's; it should wait three times the usual');
      const after = must(await A('GET', '/api/nse-mf/reports'), 'list').reports;
      if(after.find(x => x.key === 'CLIENT_AUTHORIZATION').at !== before) throw new Error('the skipped report was marked as pulled');
      if(after.find(x => x.key === 'SWP_REG_REPORT').at !== r.pull.at) throw new Error('the reports after it were not pulled');
      return 'waited ' + secs.toFixed(1) + 's (3× the usual), skipped its second window, then pulled 5 more reports and the NAV file: “' + r.pull.errors[0].slice(0, 120) + '”';
    });

    await t.step('the NSE MF Invest screen lists the orders and links the matched client; no secret in the page', async () => {
      await t.home();
      await t.eval(() => navigate('nsemf'));
      await t.page.waitForFunction(() => /Recent pulls/.test(document.body.textContent), null, {timeout: 15000}).catch(() => { throw new Error('the overview did not load'); });
      await t.eval(() => NseMf.tab('orders'));
      await t.page.waitForFunction(() => /900000000001/.test(document.body.textContent) && /ZZ Client One/.test(document.body.textContent) && /Completed/.test(document.body.textContent), null, {timeout: 15000})
        .catch(() => { throw new Error('the orders tab does not list the orders with their clients and BOSS transactions'); });
      await t.eval(() => NseMf.tab('reports'));
      await t.page.waitForFunction(() => /ZZUMRN0000000001/.test(document.body.textContent) && /NSE Mandate Report/.test(document.body.textContent) && /APPROVED/.test(document.body.textContent), null, {timeout: 15000})
        .catch(() => { throw new Error('the reports tab does not show the mandate'); });
      await t.eval(() => NseMf.report('ALLOTMENT_STATEMENT'));
      await t.page.waitForFunction(() => /4,999\.75/.test(document.body.textContent) && /ZZ Client One/.test(document.body.textContent), null, {timeout: 15000})
        .catch(() => { throw new Error('the allotment statement is not shown'); });
      await t.eval(() => NseMf.openRow('900000000001'));
      await t.page.waitForFunction(() => /stampduty/.test(document.body.textContent), null, {timeout: 15000}).catch(() => { throw new Error('a row does not open to all its fields'); });
      await t.eval(() => NseMf.tab('orders'));
      await t.page.waitForFunction(() => /900000000001/.test(document.body.textContent), null, {timeout: 15000});
      await t.eval(() => NseMf.openTxn('TXN-ZZA'));
      await t.page.waitForFunction(() => /TXN-ZZA/.test(document.body.textContent) && /900000000001/.test(document.body.textContent), null, {timeout: 15000})
        .catch(() => { throw new Error('the In BOSS link does not open the transaction'); });
      await t.eval(() => navigate('nsemf'));
      await t.eval(() => NseMf.tab('settings'));
      await t.page.waitForFunction(() => /API Member License Key/.test(document.body.textContent), null, {timeout: 15000});
      const html = await t.eval(() => document.documentElement.outerHTML);
      if(html.includes(CRED.apiSecret) || html.includes(CRED.licenseKey)) throw new Error('a secret is in the page');
      return 'orders listed with client and BOSS transaction; reports tab shows mandates and the allotment statement; the link opens the Transaction Tracker card; no secret in the page';
    });
  } finally {
    srv.close();
  }
});
