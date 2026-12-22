/* AN STP IS NOT A SIP (14-12-2026). Synthetic data only (ZZ names).

   Finowise's Current Portfolio statement can carry an "STP Summary" below the holdings:
   Folio | From Scheme Name | To Scheme Name | Reg Date | Start Date | End Date | STP Date | Frequency | Amount,
   then an "STP Grand Total:" line. Read for SIPs, that table came in as a weekly SIP of the From scheme
   (₹43,333 a month) and its total line as a second SIP — SIP registered ₹53,333, 2 live, for a client whose
   every SIP is "(SIP Inactive)".

     1. read for SIPs, the statement gives none; read for holdings, the seven holdings and their totals;
     2. a statement with a SIP Summary and an STP Summary: the SIPs only;
     3. a client who already has the two wrong SIPs from an earlier import: importing the statement again
        marks them inactive — SIP ₹0, nothing live — and the holdings are the statement's;
     4. nothing went wrong on the page. */
const {suite} = require('../lib/harness');
const {xlsx} = require('../lib/xlsx-write');
const fs = require('fs'), os = require('os'), path = require('path');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bossstp-'));
const HEAD = ['Scheme Name', 'Folio No', 'Start Date', 'Units', 'Average\nNAV', 'Inv.\nCost', 'Dividend', 'Latest\nNAV/Date', 'Current\nValue', 'Unrealised\nGain/Loss',
  'Realised\nGain/Loss', 'Scheme\nWeight(%)', 'Avg \nDays', 'Absolute\nRtn(%)', 'XIRR(%)', 'ISIN', 'Scheme Category', 'ARN'];
const H = (n, f, u, avg, cost, nav, cur, isin, cat) => [n, f, 45470, u, avg, cost, 0, nav + '\n(11-12-2026)', cur, cur - cost, 0, 10, 694, 10, 8, isin, cat, 'ARN-000000'];
const HOLD = [
  H('Bajaj Finserv Flexi Cap Fund Reg\nGr  (SIP Inactive)', '7774364974', 9920.807, 13.8791, 137692, 16.683, 165509, 'INF0QA701383', 'Equity: Flexi Cap'),
  H('ICICI Pru Dynamic Asset Allocation Active\nFOF Gr  ', '34346383/71', 3735.492, 123.1431, 460000, 128.1814, 478821, 'INF109K01837', 'Fund of Funds-Domestic-Hybrid'),
  H('ICICI Pru Flexi Cap Fund Reg\nGr  (SIP Inactive)', '33971467/07', 7442.358, 18.0159, 134081, 21.75, 161871, 'INF109KC1Q80', 'Equity: Flexi Cap'),
  H('ICICI Pru Ultra Short Term Gr\n ', '34346383/71', 5117.057, 27.9758, 143154, 30.1946, 154507, 'INF109K01TP7', 'Debt: Ultra Short Duration'),
  H('Mirae Asset Flexi Cap Fund Reg\nGr  (SIP Inactive)', '77774573141', 8889.128, 14.9477, 132872, 17.233, 153186, 'INF769K01JG8', 'Equity: Flexi Cap'),
  H('Sundaram FlexiCap Fund Reg Gr  (SIP Inactive)', '61012237025', 9463.539, 14.1823, 134215, 15.0251, 142191, 'INF903JA1LB8', 'Equity: Flexi Cap'),
  H('WhiteOak Capital Flexi Cap Fund Reg\nGr  (SIP Inactive)', '1000581651', 8159.793, 16.4782, 134459, 19.07, 155607, 'INF03VN01506', 'Equity: Flexi Cap'),
];
const TOP = (name, pan) => [[''], [' ' + name + ' (' + pan + ')', '', '', 'Finowise Freedom LLP'], ['SO ZZ, VARANASI'], [''], ['Phone: 9000000001', '', '', '', '', '', '', '', '', '', '', '', 'RM Name: ZZ RM'], [''],
  ['Current Portfolio'], ['NAME:  ' + name + ' (' + pan + ')', '', '', 'Investment Report as on 14-Dec-2026'], [''], HEAD];
const STP = [[''], ['STP Summary'],
  ['Folio', 'From Scheme Name', 'To Scheme Name', 'Reg Date', 'Start Date', 'End Date', 'STP Date', 'Frequency', 'Amount'],
  ['34346383/71', 'ICICI Prudential Ultra Short Term Fund - Growth', 'ICICI Prudential Dynamic Asset Allocation Active FOF - Growth', '16-06-2026', '24-06-2026', '03-05-2027', '2', 'WEEKLY', 10000],
  ['STP Grand Total:', '', '', '', '', '', '', '', 10000]];
const GRAND = ['', '', '', '', 'Grand Total:', 1276473, 0, '', 1411692, 135219, 41725, 100, 588, 10.59, 7.92];
const F1 = path.join(DIR, 'ZZ-STP-PRINTERS-Current-Portfolio.xlsx');
fs.writeFileSync(F1, xlsx('Current Portfolio', TOP('ZZ STP PRINTERS AND PUBLISHERS', 'ZZSTP7853N').concat(HOLD, [GRAND], STP)));
const F2 = path.join(DIR, 'ZZ-STP-BOTH-Current-Portfolio.xlsx');
fs.writeFileSync(F2, xlsx('Current Portfolio', TOP('ZZ STP BOTH', 'ZZSTB1234B').concat(HOLD.slice(1, 2), [GRAND], [[''], ['SIP Summary'],
  ['Scheme Name', 'Folio No', 'Start Date', 'End Date', 'Transaction Date', 'ECS Date', 'Frequency', 'SIP Amount', 'Monthly Amt', 'Units', 'Average NAV', 'Inv. Cost', 'Latest NAV', 'Nav Date', 'Current Value'],
  ['ICICI Pru Flexi Cap Fund Reg Gr', '33971467/07', '02-07-2026', '02-06-2056', '02-11-2026', '02', 'Monthly', 5000, 5000, 100, 20, 2000, 21, '11-12-2026', 2100],
  ['', '', '', '', '', '', 'Grand Total:', 5000, 5000, '', '', 2000, '', '', 2100]], STP)));

suite(async t => {
  await t.home();
  const read = (file, kind) => t.eval(async ([b64, name, kind])=>{
    const bytes = Uint8Array.from(atob(b64), c=>c.charCodeAt(0));
    const r = await maReadFile(new File([bytes], name), kind, '', false);
    return {n: r.rows.length, names: r.rows.map(x=>x.security_name), amt: r.rows.map(x=>x.sip_amount),
      inv: r.rows.reduce((s, x)=>s + (x.invested || 0), 0), cur: r.rows.reduce((s, x)=>s + (x.current_value || 0), 0)};
  }, [fs.readFileSync(file).toString('base64'), path.basename(file), kind]);

  await t.step('1. the statement with an STP Summary: no SIPs; the seven holdings and their totals', async () => {
    const s = await read(F1, 'sip'), h = await read(F1, 'aum');
    if(s.n) throw new Error('read as SIPs: ' + JSON.stringify(s));
    if(h.n !== 7 || Math.round(h.inv) !== 1276473 || Math.round(h.cur) !== 1411692) throw new Error('holdings: ' + JSON.stringify(h));
    if(h.names.some(n=>/total|stp/i.test(n))) throw new Error('a total or STP line came in as a holding: ' + h.names);
    return 'no SIPs; 7 holdings, invested ₹12,76,473, current ₹14,11,692';
  });

  await t.step('2. a SIP Summary and an STP Summary in one statement: the SIP only', async () => {
    const s = await read(F2, 'sip');
    if(s.n !== 1 || !/ICICI Pru Flexi Cap/.test(s.names[0]) || s.amt[0] !== 5000) throw new Error(JSON.stringify(s));
    return 'one SIP, ICICI Pru Flexi Cap ₹5,000; the STP and both total lines left out';
  });

  await t.step('3. a client who already has the two wrong SIPs: importing the statement again marks them inactive', async () => {
    const cid = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ STP PRINTERS AND PUBLISHERS', pan: 'ZZSTP7853N', rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      /* what the older reader left behind: the STP and its total line, saved as this statement's SIP summary */
      await maCreateUpload({uploadType: 'client', clientName: c.cmsName, clientId: c.id, platform: 'Finowise', product: 'MF', kind: 'sip', file: 'earlier.xls',
        notes: 'SIP summary of a Client-Wise Import of holdings', rows: [
        {client_name: c.cmsName, cid: c.id, security_name: 'ICICI Prudential Ultra Short Term Fund - Growth', identifier: '34346383/71', sip_amount: 10000, frequency: 'Weekly', status: 'Active'},
        {client_name: c.cmsName, cid: c.id, security_name: 'STP Grand Total:', identifier: 'STP Grand Total:', sip_amount: 10000, frequency: 'Monthly', status: 'Active'}]});
      await maSyncCrm({});
      return c.id;
    });
    const sip = () => t.eval((cid)=>{ maInvalidate(); const st = maState();
      const s = st.sips.filter(r=>r._c.ck === 'c:' + cid);
      return {live: s.filter(r=>r.live).map(r=>r.security_name), ceased: s.filter(r=>!r.live).map(r=>r.security_name),
        monthly: s.filter(r=>r.live).reduce((n, r)=>n + (r.monthly_amount || r.sip_amount || 0), 0),
        aum: st.holdings.filter(r=>r._c.ck === 'c:' + cid).reduce((n, r)=>n + (r.current_value || 0), 0),
        dash: DB.platformSips.filter(x=>x.clientId === cid && !x.deletedAt && x.status !== 'Ceased' && x.live !== false).reduce((n, x)=>n + Number(x.monthlyAmount || x.amount || 0), 0)}; }, cid);
    const before = await sip();
    if(before.live.length !== 2) throw new Error('setup: ' + JSON.stringify(before));
    const pv = await t.eval(async ([cid, b64])=>{
      const bytes = Uint8Array.from(atob(b64), c=>c.charCodeAt(0));
      cwiOpen(cid); cwi.platformId = 'mf-finowise'; cwi.kind = 'aum'; cwi.file = new File([bytes], 'ZZ-STP-PRINTERS-Current-Portfolio.xlsx');
      await cwiRead();
      const box = (document.getElementById('cwiSipBox') || {}).innerText || '';
      const plan = {active: cwi.sipPlan.active.length, cease: cwi.sipPlan.cease.map(o=>o.security_name), sipRows: cwi.sipRows.length};
      await cwiImport(); await new Promise(z=>setTimeout(z, 500));
      cwiClose();
      return {box, plan};
    }, [cid, fs.readFileSync(F1).toString('base64')]);
    if(pv.plan.sipRows || pv.plan.active) throw new Error('the STP was read as a SIP again: ' + JSON.stringify(pv.plan));
    if(pv.plan.cease.length !== 2 || !/Mark 2 SIPs on file as inactive/.test(pv.box)) throw new Error('preview: ' + JSON.stringify(pv));
    const a = await sip();
    if(a.live.length || a.monthly) throw new Error('still live: ' + JSON.stringify(a));
    if(Math.round(a.aum) !== 1411692) throw new Error('AUM ' + a.aum);
    return 'the two wrong SIPs marked inactive (SIP ₹0, none live); AUM ₹14,11,692 as the statement';
  });

  await t.step('4. nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'no page errors'; });
});
