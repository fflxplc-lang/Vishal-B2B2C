/* ONLY RUNNING SIPs COUNT, WHEN A CLIENT'S PORTFOLIO IS UPLOADED (17-11-2026).

   A client has three SIPs on file on Finowise. Their Current Portfolio
   statement lists two running SIPs in its SIP Summary, and marks one holding
   "(SIP Inactive)". After the Client-Wise Import of holdings: the two running
   SIPs are the client's SIP (₹25,000 a month, on the dashboard too), the other
   SIPs are kept as Ceased and counted nowhere, the AUM is the holdings as the
   statement gives them. A SIP report imported on its own does the same. */
const {suite} = require('../lib/harness');
const {xlsx} = require('../lib/xlsx-write');
const fs = require('fs'), os = require('os'), path = require('path');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bosssip-'));
const F = path.join(DIR, 'ZZ_pf.xlsx');
fs.writeFileSync(F, xlsx('Current Portfolio', [
  [''], [' ZZ SIPPER RANI (ZZSIP1234S)', '', '', 'Finowise Freedom LLP'], [''], ['Current Portfolio'], ['NAME:  ZZ SIPPER RANI (ZZSIP1234S)', '', '', 'Investment Report as on 16-Nov-2026'], [''],
  ['Scheme Name', 'Folio No', 'Start Date', 'Units', 'Average NAV', 'Inv. Cost', 'Dividend', 'Latest NAV/Date', 'Current Value', 'Unrealised Gain/Loss', 'Realised Gain/Loss', 'Scheme Weight(%)', 'Avg Days', 'Absolute Rtn(%)', 'XIRR(%)', 'ISIN'],
  ['WhiteOak Capital Flexi Cap Fund Reg Gr (SIP Inactive)', '1000671749', '24-09-2024', '8133.557', '16.84', '137000', '0', '16-11-2026', '150821', '13821', '0', '26', '496', '10.09', '7.58', 'INF03VN01506'],
  ['ICICI Pru Arbitrage Fund Gr', '45222577/58', '02-07-2026', '539.025', '37.104', '20000', '0', '16-11-2026', '20036', '36', '0', '3', '100', '0.18', '1', 'INF109K01Z14'],
  ['', '', '', '', 'Grand Total:', '157000', '0', '', '170857', '13857', '0', '100'],
  [''],
  ['SIP Summary'],
  ['Scheme Name', 'Folio No', 'Start Date', 'End Date', 'Transaction Date', 'ECS Date', 'Frequency', 'SIP Amount', 'Monthly Amt', 'Units', 'Average NAV', 'Inv. Cost', 'Latest NAV', 'Nav Date', 'Current Value'],
  ['ICICI Pru Arbitrage Fund Gr', '45222577/58', '02-07-2026', '02-06-2056', '02-11-2026', '02', 'Monthly', '20000', '20000', '539.025', '37.104', '20000', '37.1711', '16-11-2026', '20036'],
  ['Nippon India Multi Asset Omni FoF Reg Plan Gr', '477425118692', '02-08-2025', '16-09-2064', '02-11-2026', '02', 'MONTHLY', '5000', '5000', '1287.327', '23.3041', '30000', '23.1698', '16-11-2026', '29827'],
  ['', '', '', '', '', '', 'Grand Total:', '25000', '25000', '', '', '50000', '', '', '49863'],
]));
suite(async t => {
  const b64 = fs.readFileSync(F).toString('base64');
  const cid = await t.eval(async ()=>{
    const c = {id: uid('CMS'), cmsName: 'ZZ SIPPER RANI', pan: 'ZZSIP1234S', rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
    initState('CMS', c); DB.clients.push(c); await save('clients');
    await maCreateUpload({uploadType: 'client', clientName: c.cmsName, clientId: c.id, platform: 'Finowise', product: 'MF', kind: 'sip', file: 'old_sips.xlsx', rows: [
      {client_name: c.cmsName, cid: c.id, security_name: 'ICICI Pru Arbitrage Fund Gr', identifier: '45222577/58', sip_amount: 20000, frequency: 'Monthly', status: 'Active'},
      {client_name: c.cmsName, cid: c.id, security_name: 'SBI Ultra Short Term Fund - Regular Growth', identifier: '50431682', sip_amount: 20000, frequency: 'Monthly', status: 'Active'},
      {client_name: c.cmsName, cid: c.id, security_name: 'WhiteOak Capital Flexi Cap Fund Reg Gr', identifier: '1000671749', isin: 'INF03VN01506', sip_amount: 15000, frequency: 'Monthly', status: 'Active'}]});
    await maSyncCrm({});
    return c.id;
  });
  const sip = () => t.eval((cid)=>{ maInvalidate(); const st = maState();
    const s = st.sips.filter(r=>r._c.ck === 'c:' + cid);
    return {live: s.filter(r=>r.live).map(r=>r.security_name + ' ' + r.sip_amount), ceased: s.filter(r=>!r.live).map(r=>r.security_name),
      monthly: s.filter(r=>r.live).reduce((n, r)=>n + (r.monthly_amount || r.sip_amount || 0), 0),
      aum: st.holdings.filter(r=>r._c.ck === 'c:' + cid).reduce((n, r)=>n + (r.current_value || 0), 0),
      dash: DB.platformSips.filter(x=>x.clientId === cid && !x.deletedAt).reduce((n, x)=>n + Number(x.monthlyAmount || x.amount || 0), 0)}; }, cid);
  await t.step('before: three SIPs on file, ₹55,000 a month', async () => {
    const b = await sip();
    if(b.monthly !== 55000 || b.live.length !== 3) throw new Error(JSON.stringify(b));
    return b.live.length + ' live, ' + b.monthly;
  });
  await t.step('the import says which SIPs are running and which go inactive, then does it', async () => {
    const pv = await t.eval(async ([cid, b64])=>{
      const bytes = Uint8Array.from(atob(b64), c=>c.charCodeAt(0));
      cwiOpen(cid); cwi.platformId = 'mf-finowise'; cwi.kind = 'aum'; cwi.file = new File([bytes], 'ZZ_pf.xlsx');
      await cwiRead();
      const box = (document.getElementById('cwiSipBox') || {}).innerText || '';
      await cwiImport(); await new Promise(z=>setTimeout(z, 500));
      const done = (document.getElementById('modalBody') || {}).innerText;
      cwiClose();
      return {box, done};
    }, [cid, b64]);
    if(!/2 active SIPs/.test(pv.box) || !/Mark 2 SIPs on file as inactive/.test(pv.box) || !/SBI Ultra Short/.test(pv.box)) throw new Error('preview: ' + pv.box);
    const a = await sip();
    if(a.monthly !== 25000 || a.dash !== 25000) throw new Error('SIP is ' + a.monthly + ' (dashboard ' + a.dash + '), the statement says 25,000');
    if(a.ceased.length !== 2 || !a.ceased.some(n=>/SBI Ultra/.test(n)) || !a.ceased.some(n=>/WhiteOak/.test(n))) throw new Error('ceased: ' + a.ceased.join(', '));
    if(a.aum !== 170857) throw new Error('AUM ' + a.aum + ', the statement totals 1,70,857');
    return 'SIP ₹25,000 (2 running), dashboard ₹25,000; SBI Ultra Short and WhiteOak ceased; AUM ₹1,70,857 as the statement';
  });
  await t.step('a SIP report on its own: SIPs it does not list go inactive', async () => {
    const r = await t.eval(async (cid)=>{
      const rows = [['Finowise MF SIP statement | As on 16-11-2026'], ['Client Name', 'PAN', 'Scheme Name', 'ISIN', 'Folio No', 'SIP Amount', 'Frequency', 'SIP Date', 'Start Date', 'End Date', 'Status'],
        ['ZZ SIPPER RANI', 'ZZSIP1234S', 'ICICI Pru Arbitrage Fund Gr', '', '45222577/58', 20000, 'Monthly', 2, '02-07-2026', '02-06-2056', 'Active']];
      cwiOpen(cid); cwi.platformId = 'mf-finowise'; cwi.kind = 'sip'; cwi.file = new File([xlsxWrite([{name: 'SIP', rows}])], 'ZZ_sip_only.xlsx');
      document.getElementById('cwiPlatform').value = 'mf-finowise'; document.getElementById('cwiKind').value = 'sip';
      await cwiRead();
      if(cwi.needsChoice) cwi.confirm = true;
      if(!cwi.sipPlan) return ['ERR ' + cwi.step + ' ' + cwi.err];
      const cease = (cwi.sipPlan.cease || []).map(o=>o.security_name);
      await cwiImport(); await new Promise(z=>setTimeout(z, 500)); cwiClose();
      return cease;
    }, cid);
    const a = await sip();
    if(r.join() !== 'Nippon India Multi Asset Omni FoF Reg Plan Gr' || a.monthly !== 20000) throw new Error(JSON.stringify({cease: r, after: a}));
    return 'Nippon marked inactive; SIP ₹20,000';
  });
  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
