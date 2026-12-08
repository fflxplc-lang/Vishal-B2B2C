/* SETUP › PLATFORM IMPORT MAPPING · KFINTECH MFSD203 AND MFSD230 (05-12-2026).

   KFintech's own AUM (MFSD203) and SIP (MFSD230) mailbacks name their
   columns their own way — "Balance" for the units, "Freq" and "SchDesc"
   in the SIP file — and both used to be taken for a client list, so
   nothing showed under KFintech. The headings here are the real ones;
   the clients are made up. Also checked:
     - the STP lines in the SIP file are not counted as SIPs,
     - a folio Excel turned into 4.77508E+11 is not kept as the folio. */
const {suite} = require('../lib/harness');
const csv = rows => rows.map(r => r.map(v => /[",]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\n');
const AUM_HEAD = ['Product Code','Fund','Folio Number','Scheme Code','Fund Description','Balance','Pledged','Transaction Date','Transaction Type','Hold Mode',
  'Agent Code','Broker Code','P-OUT Code','Investor ID','Investor Name','Address #1','Address #2','Address #3','City','Pincode','Phone Residence','Phone Office',
  'Fax','Email','AUM','NAV','Report Date','Report Time','Dividend Option','PldgBank','PAN','Plan','SchemeISIN','ClientID','DPID','To Date','Mobile No'];
const aum = (folio, scheme, units, value, nav, name, pan) => ['101GB', '101', folio, 'GB', scheme, units, '0.000', '23/09/2025', '', '1', 'ARN-000001', '', '', '',
  name, '1 Test Road', '', '', 'Pune', '411001', '', '', '', 'test@example.com', value, nav, '28/11/2026', '155218', 'G', '', pan, 'OE', 'INF000K01050', '', '', '28/11/2026', '+919800000001'];
const SIP_HEAD = ['Prodcode','Agent','Fund','Acno','SchCode','SchDesc','InvName','Add1','Add2','Add3','City','State','Pin','Email','OffPhone','ResPhone','TrType','Freq',
  'STARTDATE','ENDDATE','PAIDINST','PENDINST','INSTALNO','AMOUNT','ChqType','SubBroker','IHNO','REMARKS','RegDate','ECSNO','ECSBANKNAMe','ECSACNO','ECSHolderName',
  'SIPType','STPInScheme','StpInPlan','StpInProdCode','CityCategory'];
const sip = (acno, scheme, name, type, freq, amt) => ['101DV', 'ARN-000001', '101', acno, 'DV', scheme, name, '1 Test Road', '', '', 'Pune', 'MAHARASHTRA', '411001',
  'test@example.com', '', '', type, freq, '15-11-2026', '14-11-2056', '1', '360', '361', amt, 'Cheque', '', '282804125', '', '21-10-2026', '', '', '', '', 'NORMAL', '', '', '', ''];
const FILES = [
  ['MFSD203.csv', csv([AUM_HEAD,
    aum('13170988593', 'Canara Robeco Aggressive Hybrid Fund-Regular Growth', '2770.635', '1060543.67', '382.78', 'ZZ ASHA TESTER', 'AAAPT1234A'),
    aum('4.77508E+11', 'Nippon India Small Cap Fund - Growth Plan', '100', '15000', '150', 'ZZ RAVI TESTER', 'AAAPT1235B')])],
  ['MFSD230.csv', csv([SIP_HEAD,
    sip('17760428113', 'Canara Robeco Flexi Cap Fund - Regular Growth', 'ZZ ASHA TESTER', 'SIP', 'Monthly', '5000'),
    sip('4.77508E+11', 'Nippon India Small Cap Fund - Growth Plan', 'ZZ RAVI TESTER', 'SIP', 'Monthly', '2500'),
    sip('31047854903', 'Invesco India Ultra Short Duration Fund - Regular Growth', 'ZZ RAVI TESTER', 'STP', 'F', '20000')])],
];

suite(async t => {
  await t.home();

  await t.step('each file is read for what it is, not as a client list', async () => {
    const r = await t.eval(async files => {
      const out = {};
      for(const [name, text] of files){
        const rep = await maRtaReport(new File([text], name, {type: 'text/csv'}));
        out[name] = rep && {rta: rep.rta, kind: rep.kind, rows: rep.rows.length, folios: rep.rows.map(x => x.identifier),
          units: rep.rows.map(x => x.quantity), value: rep.rows.map(x => x.current_value), amt: rep.rows.map(x => x.sip_amount), notes: rep.notes.join(' ')};
      }
      return out;
    }, FILES);
    const a = r['MFSD203.csv'], s = r['MFSD230.csv'];
    if(!a || a.rta !== 'KFintech' || a.kind !== 'aum' || a.rows !== 2) throw new Error('AUM: ' + JSON.stringify(a));
    if(a.units[0] !== 2770.635 || a.value[0] !== 1060543.67) throw new Error('AUM balance / value: ' + JSON.stringify(a));
    if(a.folios[0] !== '13170988593' || a.folios[1]) throw new Error('AUM folios: ' + JSON.stringify(a.folios));
    if(!s || s.rta !== 'KFintech' || s.kind !== 'sip' || s.rows !== 2) throw new Error('SIP: ' + JSON.stringify(s));
    if(s.amt.join() !== '5000,2500' || !/1 STP \/ SWP line left out/.test(s.notes)) throw new Error('SIP lines: ' + JSON.stringify(s));
    return 'MFSD203 → KFintech AUM, 2 holdings · MFSD230 → KFintech SIPs, 2 (the STP left out)';
  });

  await t.step('dropped together, both land under Mutual Funds · KFintech', async () => {
    await t.eval(async () => { window._impMapSection = 'upload'; navigate('settings', 'importmaps'); await new Promise(z => setTimeout(z, 300));
      MA.createClients = true; MA.overwrite = false; MA.rm = ''; MA.result = null; });
    await t.page.setInputFiles('#maRtaFiles', FILES.map(([name, text]) => ({name, mimeType: 'text/csv', buffer: Buffer.from(text)})));
    await t.page.waitForFunction(() => MA.result && MA.result.rta && !MA.busy, null, {timeout: 60000});
    const r = await t.eval(() => MA.result.results.map(x => ({f: x.job.file.name, plat: x.job.platform.name, kind: x.job.kind, ok: !!x.ok, details: !!x.details,
      rows: x.created ? x.created.rowsCount : x.rowsCount})));
    const want = {'MFSD203.csv': ['aum', 2], 'MFSD230.csv': ['sip', 2]};
    for(const [f, [kind, rows]] of Object.entries(want)){
      const x = r.find(y => y.f === f);
      if(!x || !x.ok || x.details || x.plat !== 'KFintech' || x.kind !== kind || x.rows !== rows) throw new Error(f + ': ' + JSON.stringify(r));
    }
    await t.eval(() => { closeModal(); });
    return r.map(x => x.f + ' → ' + x.plat + ' ' + x.kind + ' (' + x.rows + ')').join(' · ');
  });
});
