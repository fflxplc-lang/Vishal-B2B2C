/* NSE MF INVEST — PLACING ORDERS (26-12-2026) — "i want to placed transaction in our boss through nse api".

   A stand-in for NSE's order APIs (on BOSS_PORT + 331, where the runners point NSE_MF_URL) checks
   NSE's sign-in the way NSE does and keeps the orders it is given, so the reports answer with them.

     1. nobody places anything until an administrator turns placing on; only people who can edit
        transactions may place, only for clients they can see; signed out is refused
     2. the scheme master is read by its header row, and gives SIP / XSIP their AMC code
     3. a purchase goes to transaction/NORMAL exactly as NSE's document gives it, with its own
        member_unique_id and the RM's EUIN; the client's link comes back; a Transaction Tracker record
        carries NSE's order number, and a later pull moves that record — no second one is made
     4. paying by mandate asks purchase_payment; a refused order makes no transaction
     5. NSE not answering leaves the order "Not known"; Check on NSE finds it by its id, or finds
        nothing — then it is sent again with the same id, which NSE could never take twice
     6. switch, SIP and XSIP registrations; cancel and resend
     7. the screen: a person who can edit transactions sees Place order and Placed from BOSS only,
        places an order through the review step, and sees it listed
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
const must = (r, what) => { if(r.status !== 200) throw new Error(what + ': ' + r.status + ' ' + r.text.slice(0, 400)); return r.json; };
const ymd = ms => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const DAY = 86400000;
const TODAY = ymd(Date.now()), SOON = ymd(Date.now() + 10 * DAY);
const slash = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);

/* ---- the stand-in NSE ---- */
const CRED = {loginId: 'ZZFINOWISE', memberCode: '90001', apiSecret: 'zz-secret-Ab12', licenseKey: 'zz-licence-Cd34'};
const calls = [];
const book = [];         // the orders and registrations NSE has taken
let seq = 0, lostOnce = false;
const nextId = () => String(470000000000 + (++seq));
const SCHEMES = {'ZZMID-GR': ['ZZ MIDCAP FUND - REGULAR PLAN - GROWTH', 'INF000ZZ0001', 'ZZMUTUALFUND_MF'], 'ZZLIQ-GR': ['ZZ LIQUID FUND - GROWTH', 'INF000ZZ0003', 'ZZMUTUALFUND_MF'],
  'ZZFLX-GR': ['ZZ FLEXI CAP FUND - GROWTH', 'INF000ZZ0002', 'ZZOTHERAMC_MF']};
function nseServer(){
  return http.createServer((rq, rs) => {
    let raw = ''; rq.on('data', d => raw += d);
    rq.on('end', () => {
      const send = (code, obj, type) => { rs.writeHead(code, {'Content-Type': type || 'application/json'}); rs.end(typeof obj === 'string' ? obj : JSON.stringify(obj)); };
      const api = rq.url.replace(/^\/nsemfdesk\/api\/v2\//, '');
      let body = {}; try { body = JSON.parse(raw || '{}'); } catch(e) {}
      calls.push({api, body});
      let okAuth = false;
      try {
        const basic = Buffer.from(String(rq.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString('utf8');
        const i = basic.indexOf(':');
        const plain = nse.decryptPassword(basic.slice(i + 1), CRED.licenseKey);
        okAuth = basic.slice(0, i) === CRED.loginId && rq.headers.memberid === CRED.memberCode && new RegExp('^' + CRED.apiSecret + '\\|\\d+$').test(plain);
      } catch(e) { okAuth = false; }
      if(!okAuth) return send(403, {status: '403 FORBIDDEN', error_type: 'unauthorized', message: 'Invalid authorization header or IP Address not mapped with user.'});
      const dup = muid => muid && book.some(b => b.muid === muid);
      if(api === 'transaction/NORMAL'){
        const row = body.transaction_details[0];
        if(row.scheme_code === 'ZZLOST' && !lostOnce){ lostOnce = true; return; }          // lost on the way: NSE never saw it, and never answers
        let out;
        if(row.scheme_code === 'ZZBAD') out = {trxn_order_id: '', trxn_status: 'TRXN FAILED', trxn_remark: 'SCHEME NOT ALLOWED FOR PURCHASE'};
        else if(dup(row.member_unique_id)) out = {trxn_order_id: '', trxn_status: 'TRXN FAILED', trxn_remark: 'DUPLICATE MEMBER UNIQUE ID'};
        else {
          const id = nextId();
          book.push({id, muid: row.member_unique_id, kind: row.trxn_type, client: row.client_code, scheme: row.scheme_code, amount: row.order_amount, date: TODAY, remark: 'AUTH PENDING'});
          out = {trxn_order_id: id, trxn_status: 'TRXN SUCCESS', trxn_remark: ''};
        }
        if(row.scheme_code === 'ZZSLOW') return;                                             // taken, but the answer never comes
        return send(200, {transaction_details: [Object.assign({}, row, out)]});
      }
      if(api === 'transaction/SWITCH'){
        const row = body.transaction_details[0];
        const so = nextId(), si = nextId();
        book.push({id: so, muid: row.member_unique_id, kind: 'R', client: row.client_code, scheme: row.from_scheme_code, amount: row.amount, date: TODAY, remark: 'AUTH PENDING'});
        book.push({id: si, muid: row.member_unique_id, kind: 'P', client: row.client_code, scheme: row.to_scheme_code, amount: row.amount, date: TODAY, remark: 'AUTH PENDING'});
        return send(200, {transaction_details: [Object.assign({}, row, {trxn_so_order_id: so, trxn_si_order_id: si, trxn_status: 'TRXN SUCCESS', trxn_remark: ''})]});
      }
      const reg = /^registration\/product\/(SIP|XSIP)$/.exec(api);
      if(reg){
        const row = body.reg_data[0];
        const id = String(202612000000000 + (++seq));
        book.push({id, muid: row.member_unique_id, kind: reg[1], client: row.client_code, scheme: row.sch_code, amount: row.installment_amount, date: TODAY});
        return send(200, {reg_data: [Object.assign({}, row, {reg_id: id, reg_status: 'REG_SUCCESS', reg_remark: ''})]});
      }
      if(api === 'payments/purchase_payment') return send(200, Object.assign({}, body, {status: 'success', order_amount: 7000, remark: 'successfully done.', short_url: 'https://nseinvestuat.nseindia.com/mf/zzpay' + body.order_ids, basket_id: body.order_ids}));
      if(api === 'reports/GET_LINK') return send(200, {productType: body.productType, productRefId: body.productRefId, firstHolderLink: 'https://nseinvestuat.nseindia.com/mf/zz' + body.productRefId, secondHolderLink: '', thirdHolderLink: '', errorMessage: ''});
      if(api === 'registration/RESEND_COMM') return send(200, {productType: body.productType, productRefId: body.productRefId, response_status: 'S', error_remark: ''});
      if(api === 'cancellation/ORDER_CAN'){
        const row = body.can_data[0], o = book.find(b => b.id === row.order_no && b.client === row.client_code);
        if(o) book.filter(b => b.muid === o.muid).forEach(b => { b.remark = 'CANCELLED'; });   // both legs of a switch
        return send(200, {can_data: [Object.assign({}, row, o ? {can_status: 'CAN SUCCESS', can_remark: ''} : {can_status: 'CAN FAILED', can_remark: 'ORDER NOT FOUND'})]});
      }
      if(api === 'reports/MASTER_DOWNLOAD' && body.file_type === 'SCH'){
        rs.writeHead(200, {'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="NSE_NSEINVEST_ALL_TEST.txt"'});
        return rs.end(['SCHEME_CODE|SCHEME_NAME|AMC_CODE|ISIN|PURCHASE_ALLOWED|REDEMPTION_ALLOWED|SIP_FLAG|MINIMUM_PURCHASE_AMOUNT']
          .concat(Object.entries(SCHEMES).map(([c, [n, i, a]]) => [c, n, a, i, 'Y', 'Y', 'Y', '500'].join('|'))).join('\n'));
      }
      if(api === 'reports/ORDER_STATUS' || api === 'reports/PROV_ORDERS'){
        const want = String(body.member_unique_ids || '').split(',').map(s => s.trim()).filter(Boolean);
        const rows = book.filter(b => /^[PR]$/.test(b.kind) && b.date >= body.from_date && b.date <= body.to_date && (!want.length || want.includes(b.muid)))
          .map(b => ({order_id: b.id, order_date: slash(b.date), request_date: slash(b.date), order_time: '11:00:00', client_code: b.client, first_applicant_name: 'ZZ ' + b.client,
            scheme_code: b.scheme, scheme_name: (SCHEMES[b.scheme] || [b.scheme])[0], isin: (SCHEMES[b.scheme] || [])[1] || '', transaction_type: b.kind, amount: String(b.amount || ''),
            quantity: '-', folio_no: '-', order_status: b.remark === 'CANCELLED' ? 'INVALID' : 'VALID', order_remark: api === 'reports/ORDER_STATUS' && b.allotted ? 'ALLOTMENT DONE' : b.remark,
            order_type: 'NRM', order_sub_type: 'NRM', email: '-', mobile_no: '-', member_unique_id: b.muid}));
        return send(200, rows.length ? {response_status: 'S', report_data_total: String(rows.length), report_data: rows} : {response_status: 'F', error_remark: 'No Record Found!!'});
      }
      if(/^reports\/X?SIP_REG_REPORT$/.test(api)) return send(200, {response_status: 'F', error_remark: 'No Record Found!!'});
      send(404, {message: 'unknown api ' + api});
    });
  });
}

suite({}, async t => {
  const srv = nseServer();
  await new Promise(r => srv.listen(NSE_PORT, '127.0.0.1', r));
  try {
    await t.home();
    const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
    const A = (method, p, json) => req(method, p, {cookie: admin, json});
    let ids, placer, viewer;
    const lastCall = api => [...calls].reverse().find(c => c.api === api);
    const txns = async () => JSON.parse(must(await A('GET', '/api/storage/transactions'), 'transactions').value || '[]');

    await t.step('setup: the NSE login, an RM with an EUIN, a placer who can edit transactions, one who cannot, three clients', async () => {
      must(await A('PUT', '/api/nse-mf/settings', {env: 'uat', loginId: CRED.loginId, memberCode: CRED.memberCode, apiSecret: CRED.apiSecret, licenseKey: CRED.licenseKey, enabled: true, autoPull: false}), 'settings');
      ids = await t.eval(async () => {
        const now = new Date().toISOString();
        const role = (DB.config.roles || []).map(r => r.name || r).find(r => r && r !== ADMIN_ROLE) || 'Executive';
        const mk = (name, perms, extra) => Object.assign({id: uid('USR'), name, email: name.toLowerCase().replace(/[^a-z]+/g, '.') + '@zz.test', role, status: 'Active', scope: 'branch',
          branch: 'Varanasi', perms, adminFlags: {}, createdAt: now, documents: [], notes: []}, extra || {});
        const rm = mk('ZZ Order RM', {CMS: {view: 1}}, {euinNo: 'E654321'});
        const pl = mk('ZZ Order Placer', {CMS: {view: 1}, Transactions: {view: 1, edit: 1, create: 1}});
        const vw = mk('ZZ Order Viewer', {CMS: {view: 1}, Transactions: {view: 1}});
        DB.team.push(rm, pl, vw); await save('team');
        const cl = (name, ucc, branch, rmId) => { const c = {id: uid('CMS'), cmsName: name, uccNo: ucc, rmName: rmId, branch, city: branch, email: name.toLowerCase().replace(/[^a-z]+/g, '.') + '@zz.test', createdAt: now, createdBy: rmId}; initState('CMS', c); DB.clients.push(c); return c.id; };
        const c1 = cl('ZZ Order Client One', 'ZZORD01', 'Varanasi', rm.id), c2 = cl('ZZ Order No UCC', '', 'Varanasi', rm.id), c3 = cl('ZZ Order Pune Client', 'ZZORD03', 'Pune', 'ZZ Someone Else');
        await save('clients');
        const pw = {}, emails = {};
        for(const m of [pl, vw]){
          const r = await syncMemberAccount(m); if(!r.ok) throw new Error(r.message);
          const p = await (await fetch('/api/users/' + encodeURIComponent(m.id) + '/password', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: '{}'})).json();
          pw[m.id] = p.password; emails[m.id] = m.email;
        }
        return {rm: rm.id, pl: pl.id, vw: vw.id, c1, c2, c3, pw, emails};
      });
      // a new member signs in with the password they were given, then chooses their own
      const signIn = async (who) => {
        const ck = (await req('POST', '/login', {form: {email: ids.emails[who], password: ids.pw[who]}})).cookie;
        const own = 'Zz-' + who.slice(-6) + '-passw0rd!';
        must(await req('POST', '/api/me/password', {cookie: ck, json: {password: own, confirm: own}}), 'own password');
        ids.pw[who] = own;
        return (await req('POST', '/login', {form: {email: ids.emails[who], password: own}})).cookie;
      };
      placer = await signIn(ids.pl); viewer = await signIn(ids.vw);
      if(!placer || !viewer) throw new Error('the team members could not sign in');
      return 'RM E654321; placer and viewer signed in; clients ZZORD01, one without UCC, one in Pune';
    });
    const P = (method, p, json) => req(method, p, {cookie: placer, json});
    const base = () => ({kind: 'PUR', clientId: ids.c1, mode: 'P', schemeCode: 'ZZMID-GR', buyType: 'FRESH', amount: '5000', pay: 'link', euin: 'E654321'});

    await t.step('nothing is placed until an administrator allows it; only people who can edit transactions place, for clients they see', async () => {
      if((await req('POST', '/api/nse-mf/place', {json: Object.assign(base(), {confirm: true})})).status !== 401) throw new Error('signed out was not refused');
      const v = await req('POST', '/api/nse-mf/place', {cookie: viewer, json: Object.assign(base(), {confirm: true})});
      if(v.status !== 403 || !/edit transactions/.test(v.json.message)) throw new Error('viewer: ' + v.status + ' ' + v.text.slice(0, 200));
      const off = await P('POST', '/api/nse-mf/place', Object.assign(base(), {confirm: true}));
      if(off.status !== 409 || !/turned off/.test(off.json.message)) throw new Error('off: ' + off.status + ' ' + off.text.slice(0, 200));
      if(calls.some(c => /^transaction\//.test(c.api))) throw new Error('something reached NSE');
      const s = must(await P('GET', '/api/nse-mf/place/setup'), 'setup');
      if(s.ordersEnabled || !/turned off/.test(s.blocked) || s.env !== 'uat') throw new Error('setup ' + JSON.stringify(s).slice(0, 300));
      // the placer's admin-only doors stay shut
      if((await P('GET', '/api/nse-mf/overview')).status !== 403 || (await P('PUT', '/api/nse-mf/settings', {ordersEnabled: true})).status !== 403) throw new Error('the placer reached admin-only NSE MF');
      const cs = must(await P('GET', '/api/nse-mf/place/clients?q=zz%20order'), 'clients').rows.map(c => c.id);
      if(!cs.includes(ids.c1) || cs.includes(ids.c3)) throw new Error('client search ' + JSON.stringify(cs));
      const pv = must(await P('POST', '/api/nse-mf/place/preview', Object.assign(base(), {clientId: ids.c3})), 'preview');
      if(pv.ok || !pv.errors.some(x => /cannot see/.test(x))) throw new Error('a Pune client was allowed ' + JSON.stringify(pv.errors));
      must(await A('PUT', '/api/nse-mf/settings', {ordersEnabled: true}), 'turn on');
      return 'signed out 401, viewer 403, off 409, nothing sent; the Pune client is out of reach';
    });

    await t.step('the scheme master is read by its header row; a search finds a scheme with its AMC code', async () => {
      if((await P('POST', '/api/nse-mf/place/schemes/refresh', {})).status !== 403) throw new Error('a placer downloaded the scheme master');
      const r = must(await A('POST', '/api/nse-mf/place/schemes/refresh', {}), 'refresh');
      if(r.count !== 3 || !r.header) throw new Error('refresh ' + JSON.stringify(r));
      const s = must(await P('GET', '/api/nse-mf/place/schemes?q=midcap%20growth'), 'search');
      if(s.total !== 1 || s.rows[0].code !== 'ZZMID-GR' || s.rows[0].amc !== 'ZZMUTUALFUND_MF' || s.rows[0].isin !== 'INF000ZZ0001') throw new Error('search ' + JSON.stringify(s.rows));
      return '3 schemes; “midcap growth” → ZZMID-GR, ZZMUTUALFUND_MF';
    });

    let pur;
    await t.step('a purchase: checked first, then sent as NSE’s document gives it; the client’s link; a Transaction Tracker record', async () => {
      const bad = must(await P('POST', '/api/nse-mf/place/preview', {kind: 'PUR', clientId: ids.c2, mode: 'P', schemeCode: 'ZZMID-GR', amount: '', noEuin: false, euin: ''}), 'preview');
      if(bad.ok || !bad.errors.some(x => /UCC No/.test(x)) || !bad.errors.some(x => /amount/.test(x))) throw new Error('bad preview ' + JSON.stringify(bad.errors));
      const cl = must(await P('GET', '/api/nse-mf/place/client/' + ids.c1), 'client');
      if(cl.euin !== 'E654321' || cl.client.ucc !== 'ZZORD01' || cl.client.rm !== 'ZZ Order RM') throw new Error('client ' + JSON.stringify(cl));
      const pv = must(await P('POST', '/api/nse-mf/place/preview', Object.assign(base(), {euin: cl.euin})), 'preview');
      if(!pv.ok || !pv.lines.some(([a, b]) => a === 'Scheme' && /ZZ MIDCAP FUND/.test(b))) throw new Error('preview ' + JSON.stringify(pv));
      if(calls.some(c => /^transaction\//.test(c.api))) throw new Error('the preview reached NSE');
      if((await P('POST', '/api/nse-mf/place', Object.assign(base(), {euin: cl.euin}))).status !== 400) throw new Error('placed without the client’s instruction ticked');
      const r = must(await P('POST', '/api/nse-mf/place', Object.assign(base(), {euin: cl.euin, confirm: true})), 'place');
      pur = r.order;
      const sent = lastCall('transaction/NORMAL').body.transaction_details[0];
      const want = {scheme_code: 'ZZMID-GR', trxn_type: 'P', buy_sell_type: 'FRESH', client_code: 'ZZORD01', demat_physical: 'P', order_amount: '5000', kyc_flag: 'Y', euin_number: 'E654321',
        euin_declaration: 'Y', min_redemption_flag: 'N', dpc_flag: 'Y', all_units: 'N', redemption_units: '', member_unique_id: pur.muid};
      const off = Object.entries(want).filter(([k, v]) => sent[k] !== v);
      if(off.length) throw new Error('sent ' + JSON.stringify(off.map(([k]) => [k, sent[k]])));
      if(!/^BOSSNSO\d{6}[0-9A-F]{6}$/.test(pur.muid) || pur.muid.length > 25) throw new Error('member_unique_id ' + pur.muid);
      if(pur.status !== 'placed' || !/^47\d{10}$/.test(pur.nseId) || pur.link !== 'https://nseinvestuat.nseindia.com/mf/zz' + pur.nseId) throw new Error('order ' + JSON.stringify(pur).slice(0, 400));
      const gl = lastCall('reports/GET_LINK').body;
      if(gl.productType !== 'PUR' || gl.productRefId !== pur.nseId) throw new Error('link asked as ' + JSON.stringify(gl));
      const t1 = (await txns()).find(x => x.id === pur.txnId);
      if(!t1 || t1.nseOrderId !== pur.nseId || t1.clientId !== ids.c1 || !t1.placedAt || t1.amount !== '5000' || !/ZZ MIDCAP/.test(t1.schemeName) || t1.createdBy !== 'ZZ Order Placer') throw new Error('transaction ' + JSON.stringify(t1));
      const audit = JSON.parse(must(await A('GET', '/api/storage/auditLog'), 'audit').value || '[]');
      if(!audit.some(a => a.action === 'NSE order placed' && a.details.some(d => d.newValue === pur.id))) throw new Error('no audit entry');
      const list = must(await P('GET', '/api/nse-mf/placed'), 'placed');
      if(list.rows[0].id !== pur.id || list.rows[0].txnStatus !== t1.status) throw new Error('placed list ' + JSON.stringify(list.rows[0]).slice(0, 300));
      if((await req('GET', '/api/nse-mf/placed', {cookie: viewer})).status !== 403) throw new Error('a person who cannot edit transactions listed the orders');
      return 'NSE ' + pur.nseId + ', id ' + pur.muid + ', EUIN of the RM, link ' + pur.link + ', ' + pur.txnId + ' (' + t1.status + ')';
    });

    await t.step('paid by mandate: purchase_payment is asked; an order NSE refuses makes no transaction', async () => {
      const r = must(await P('POST', '/api/nse-mf/place', Object.assign(base(), {amount: '7000', noEuin: true, pay: 'mandate', payMandateId: '2026120100001', confirm: true})), 'place');
      const pay = lastCall('payments/purchase_payment').body;
      if(pay.payment_mode !== 'MANDATE' || pay.mandate_id !== '2026120100001' || pay.order_ids !== r.order.nseId || pay.client_code !== 'ZZORD01') throw new Error('payment ' + JSON.stringify(pay));
      if(r.order.payment.status !== 'requested' || !/zzpay/.test(r.order.link)) throw new Error('payment record ' + JSON.stringify(r.order.payment));
      if(lastCall('transaction/NORMAL').body.transaction_details[0].euin_declaration !== 'N') throw new Error('execution-only sent an EUIN declaration');
      const before = (await txns()).length;
      const no = await P('POST', '/api/nse-mf/place', Object.assign(base(), {schemeCode: 'ZZBAD', euin: 'E654321', confirm: true}));
      if(no.status !== 422 || no.json.order.status !== 'failed' || !/SCHEME NOT ALLOWED/.test(no.json.message)) throw new Error('refused: ' + no.status + ' ' + no.text.slice(0, 300));
      if((await txns()).length !== before) throw new Error('a refused order made a transaction');
      return 'mandate payment requested; “' + no.json.message + '”; no transaction';
    });

    await t.step('NSE does not answer: “Not known”, nothing sent again by itself; Check on NSE finds it, or finds nothing and it is sent again with the same id', async () => {
      const before = calls.filter(c => c.api === 'transaction/NORMAL').length;
      const slow = await P('POST', '/api/nse-mf/place', Object.assign(base(), {schemeCode: 'ZZSLOW', euin: 'E654321', confirm: true}));
      if(slow.status !== 202 || slow.json.order.status !== 'unknown' || slow.json.order.txnId) throw new Error('slow: ' + slow.status + ' ' + slow.text.slice(0, 300));
      if(calls.filter(c => c.api === 'transaction/NORMAL').length !== before + 1) throw new Error('sent more than once');
      const ck = must(await P('POST', '/api/nse-mf/placed/' + slow.json.order.id + '/check', {}), 'check');
      const asked = lastCall('reports/ORDER_STATUS').body;
      if(asked.member_unique_ids !== slow.json.order.muid || asked.client_code !== 'ZZORD01') throw new Error('check asked ' + JSON.stringify(asked));
      if(!ck.found || ck.order.status !== 'placed' || !ck.order.nseId || !ck.order.txnId) throw new Error('check ' + JSON.stringify(ck).slice(0, 300));
      const lost = await P('POST', '/api/nse-mf/place', Object.assign(base(), {schemeCode: 'ZZLOST', euin: 'E654321', confirm: true}));
      if(lost.json.order.status !== 'unknown') throw new Error('lost ' + lost.text.slice(0, 200));
      const id = lost.json.order.id;
      if((await P('POST', '/api/nse-mf/placed/' + id + '/retry', {})).status !== 409) throw new Error('sent again before checking');
      const ck2 = must(await P('POST', '/api/nse-mf/placed/' + id + '/check', {}), 'check 2');
      if(ck2.found || !ck2.order.notFound) throw new Error('check 2 ' + JSON.stringify(ck2).slice(0, 200));
      const again = must(await P('POST', '/api/nse-mf/placed/' + id + '/retry', {}), 'retry');
      const sent = lastCall('transaction/NORMAL').body.transaction_details[0];
      if(!again.ok || again.order.status !== 'placed' || sent.member_unique_id !== lost.json.order.muid) throw new Error('retry ' + JSON.stringify(again).slice(0, 300));
      // NSE itself refuses the same id twice — which is why sending again is safe
      const dupe = await P('POST', '/api/nse-mf/placed/' + id + '/retry', {});
      if(dupe.status !== 409) throw new Error('a placed order was sent again');
      return 'slow → not known → found ' + ck.order.nseId + '; lost → not found → sent again with ' + sent.member_unique_id + ' → ' + again.order.nseId;
    });

    let sw;
    await t.step('switch, SIP and XSIP registrations as NSE’s document gives them; each becomes a transaction', async () => {
      const bad = must(await P('POST', '/api/nse-mf/place/preview', {kind: 'XSIP', clientId: ids.c1, mode: 'C', schemeCode: 'ZZMID-GR', amount: '2000', frequency: 'MONTHLY', instalments: '24', startDate: TODAY, euin: 'E654321'}), 'xsip preview');
      if(!bad.errors.some(x => /mandate/.test(x)) || !bad.errors.some(x => /after today/.test(x))) throw new Error('xsip checks ' + JSON.stringify(bad.errors));
      const red = must(await P('POST', '/api/nse-mf/place/preview', {kind: 'RED', clientId: ids.c1, mode: 'C', schemeCode: 'ZZMID-GR', amount: '1000', euin: 'E654321'}), 'red preview');
      if(!red.errors.some(x => /units/.test(x)) || !red.errors.some(x => /bank account/.test(x))) throw new Error('demat redemption checks ' + JSON.stringify(red.errors));
      sw = must(await P('POST', '/api/nse-mf/place', {kind: 'SWITCH', clientId: ids.c1, mode: 'P', schemeCode: 'ZZLIQ-GR', toSchemeCode: 'ZZMID-GR', allUnits: true, folio: 'ZZF100', euin: 'E654321', confirm: true}), 'switch').order;
      const s = lastCall('transaction/SWITCH').body.transaction_details[0];
      if(s.from_scheme_code !== 'ZZLIQ-GR' || s.to_scheme_code !== 'ZZMID-GR' || s.all_units !== 'Y' || s.amount !== '' || s.units !== '' || s.folio_no !== 'ZZF100' || s.member_unique_id !== sw.muid) throw new Error('switch sent ' + JSON.stringify(s));
      if(lastCall('reports/GET_LINK').body.productType !== 'SWH_REG') throw new Error('switch link type');
      const sip = must(await P('POST', '/api/nse-mf/place', {kind: 'SIP', clientId: ids.c1, mode: 'P', schemeCode: 'ZZMID-GR', amount: '3000', frequency: 'MONTHLY', instalments: '36', startDate: SOON, firstOrderToday: true, euin: 'E654321', confirm: true}), 'sip').order;
      const r1 = lastCall('registration/product/SIP').body.reg_data[0];
      const want = {amc_code: 'ZZMUTUALFUND_MF', sch_code: 'ZZMID-GR', client_code: 'ZZORD01', trans_mode: 'P', dp_txn_mode: 'P', start_date: slash(SOON), frequency_type: 'MONTHLY', frequency_allowed: '1',
        installment_amount: '3000', status: '1', member_code: CRED.memberCode, installment_no: '36', first_order_today: 'Y', dpc_flag: 'Y', member_unique_id: sip.muid};
      const off = Object.entries(want).filter(([k, v]) => r1[k] !== v);
      if(off.length) throw new Error('sip sent ' + JSON.stringify(off.map(([k]) => [k, r1[k]])));
      const xsip = must(await P('POST', '/api/nse-mf/place', {kind: 'XSIP', clientId: ids.c1, mode: 'C', schemeCode: 'ZZFLX-GR', amount: '1500', frequency: 'SEMI-ANNUAL', instalments: '10', startDate: SOON, mandateId: '2026120100001', euin: 'E654321', confirm: true}), 'xsip').order;
      const r2 = lastCall('registration/product/XSIP').body.reg_data[0];
      if(r2.xsip_mandate_id !== '2026120100001' || r2.amc_code !== 'ZZOTHERAMC_MF' || r2.trans_mode !== 'D' || r2.dp_txn_mode !== 'C' || r2.convenience_fee !== '0' || r2.frequency_type !== 'SEMI-ANNUAL') throw new Error('xsip sent ' + JSON.stringify(r2));
      const all = await txns();
      const ts = all.find(x => x.id === sw.txnId), tp = all.find(x => x.id === sip.txnId), tx = all.find(x => x.id === xsip.txnId);
      if(!ts || ts.nseOrderId !== sw.nseId || ts.nseSwitchInId !== sw.nseId2 || !/switch/i.test(ts.transactionType)) throw new Error('switch txn ' + JSON.stringify(ts));
      if(!tp || tp.nseSipRegNo !== sip.nseId || tp.sipStartDate !== SOON || tp.sipTenure !== '36' || !/sip/i.test(tp.transactionType)) throw new Error('sip txn ' + JSON.stringify(tp));
      if(!tx || tx.nseSipRegNo !== xsip.nseId) throw new Error('xsip txn');
      return 'switch ' + sw.nseId + '/' + sw.nseId2 + ', SIP ' + sip.nseId + ', XSIP ' + xsip.nseId + '; AMC codes from the scheme master';
    });

    await t.step('cancel and resend; a later pull moves the BOSS-made transaction along and makes no second one', async () => {
      const rs = must(await P('POST', '/api/nse-mf/placed/' + pur.id + '/resend', {}), 'resend');
      if(!/again/.test(rs.message) || lastCall('registration/RESEND_COMM').body.productRefId !== pur.nseId) throw new Error('resend');
      if((await P('POST', '/api/nse-mf/placed/' + sw.id + '/cancel', {})).status !== 400) throw new Error('cancelled without confirming');
      const c = must(await P('POST', '/api/nse-mf/placed/' + sw.id + '/cancel', {confirm: true, reason: 'ZZ client changed mind'}), 'cancel');
      const can = lastCall('cancellation/ORDER_CAN').body.can_data[0];
      if(c.order.status !== 'cancelled' || can.order_no !== sw.nseId || can.client_code !== 'ZZORD01' || can.remarks !== 'ZZ client changed mind') throw new Error('cancel ' + JSON.stringify(can));
      const ts = (await txns()).find(x => x.id === sw.txnId);
      if(ts.placedAt || !/Cancelled on NSE/.test(ts.lastRejectionReason)) throw new Error('switch txn after cancel ' + JSON.stringify(ts));
      // NSE allots the first purchase; the next pull finds the order BOSS placed
      book.find(b => b.id === pur.nseId).allotted = true;
      const count = (await txns()).length;
      must(await A('POST', '/api/nse-mf/pull', {from: TODAY, to: TODAY, what: ['orders']}), 'pull');
      const after = await txns();
      const t1 = after.find(x => x.id === pur.txnId);
      if(!t1.allottedAt || after.filter(x => x.nseOrderId === pur.nseId).length !== 1) throw new Error('after pull ' + JSON.stringify(t1));
      if(after.length !== count) throw new Error('the pull made ' + (after.length - count) + ' new transaction(s) for orders BOSS placed');
      return 'resent; switch cancelled (' + ts.status + '); purchase ' + t1.status + ' after the pull, no duplicates';
    });

    await t.step('the screen: a placer sees only Place order and Placed from BOSS, and places an order through the review step', async () => {
      const ctx = await t.page.context().browser().newContext();
      const lg = await ctx.request.post(t.base + '/login', {form: {email: ids.emails[ids.pl], password: ids.pw[ids.pl]}, maxRedirects: 0});
      if(![200, 302, 303].includes(lg.status())) throw new Error('sign-in ' + lg.status());
      const p = await ctx.newPage();
      p.on('pageerror', e => t.errors.push('placer PAGEERROR: ' + e.message));
      await p.goto(t.base + '/', {waitUntil: 'domcontentloaded'});
      await p.waitForFunction(() => typeof DB !== 'undefined' && DB.config && document.getElementById('content') && document.getElementById('content').children.length, null, {timeout: 20000});
      await p.evaluate(() => navigate('nsemf'));
      await p.waitForFunction(() => /Place order/.test(document.body.textContent) && /UAT — NSE’s test system/.test(document.body.textContent), null, {timeout: 15000})
        .catch(() => { throw new Error('the placer does not get the order form'); });
      const tabs = await p.evaluate(() => [...document.querySelectorAll('.nse-tab')].map(b => b.textContent.trim()));
      if(JSON.stringify(tabs) !== JSON.stringify(['Place order', 'Placed from BOSS'])) throw new Error('tabs ' + JSON.stringify(tabs));
      await p.fill('#nsePfClient', 'ZZORD01'); await p.evaluate(() => NseMf.findClient());
      await p.waitForFunction(() => /ZZ Order Client One/.test(document.body.textContent), null, {timeout: 10000});
      await p.evaluate(() => NseMf.pickClient(0));
      await p.waitForFunction(() => document.getElementById('nsePf_euin') && document.getElementById('nsePf_euin').value === 'E654321', null, {timeout: 10000})
        .catch(() => { throw new Error('the RM’s EUIN was not filled in'); });
      await p.fill('#nsePfSch1', 'flexi'); await p.evaluate(() => NseMf.findScheme(1));
      await p.waitForFunction(() => /ZZ FLEXI CAP FUND/.test(document.body.textContent), null, {timeout: 10000});
      await p.evaluate(() => NseMf.pickScheme(1, 0));
      await p.fill('#nsePf_amount', '2500');
      await p.evaluate(() => NseMf.review());
      await p.waitForFunction(() => /Check the order/.test(document.body.textContent) && /Exactly what NSE is sent/.test(document.body.textContent), null, {timeout: 10000})
        .catch(() => { throw new Error('the review step did not show'); });
      const n = calls.filter(c => c.api === 'transaction/NORMAL').length;
      await p.check('#nsePfConfirm');
      await p.evaluate(() => NseMf.place());
      await p.waitForFunction(() => /NSE number/.test(document.body.textContent) && /Copy client link/.test(document.body.textContent), null, {timeout: 20000})
        .catch(() => { throw new Error('the placed order was not shown'); });
      const s = lastCall('transaction/NORMAL').body.transaction_details[0];
      if(calls.filter(c => c.api === 'transaction/NORMAL').length !== n + 1 || s.scheme_code !== 'ZZFLX-GR' || s.order_amount !== '2500') throw new Error('sent ' + JSON.stringify(s));
      await p.evaluate(() => NseMf.tab('placed'));
      await p.waitForFunction(() => /ZZFLX-GR|ZZ FLEXI CAP/.test(document.body.textContent) && /Placed from BOSS/.test(document.body.textContent) && document.querySelectorAll('.nse table tbody tr').length >= 7, null, {timeout: 15000})
        .catch(() => { throw new Error('the Placed from BOSS tab does not list the orders'); });
      await ctx.close();
      // the administrator's Settings has the switch
      await t.eval(() => navigate('nsemf'));
      await t.eval(() => NseMf.tab('settings'));
      await t.page.waitForFunction(() => /Allow placing orders/.test(document.body.textContent) && document.getElementById('nseOrders') && document.getElementById('nseOrders').checked, null, {timeout: 15000})
        .catch(() => { throw new Error('Settings has no Allow placing orders, or it is not ticked'); });
      return 'two tabs; client → EUIN filled; scheme by name; review; placed ' + s.member_unique_id + '; listed; admin Settings shows the switch';
    });
  } finally {
    srv.close();
  }
});
