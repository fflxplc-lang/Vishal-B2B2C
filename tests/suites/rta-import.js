/* CAMS and KFintech mailback reports, uploaded as they are mailed, land on
   the Main Dashboard (Live AUM, Live SIP, client count), the client records
   and the client's portfolio.

   The files are made here, with invented investors, in the registrars' own
   layouts: KFintech CSVs (MFSD203 folio-wise AUM, MFSD230 SIP/STP
   registrations, MFSD201 transactions) and CAMS dBase tables (a folio-wise
   unit-balance report and WBR49 SIP/STP registrations). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {suite} = require('../lib/harness');

/* A dBase III table, as CAMS writes one. */
function dbf(fields, rows){
  const hl = 32 + fields.length * 32 + 1;
  const rl = 1 + fields.reduce((n, f) => n + f.len, 0);
  const buf = Buffer.alloc(hl + rows.length * rl + 1, 0);
  buf[0] = 0x03; buf[1] = 126; buf[2] = 11; buf[3] = 30;
  buf.writeUInt32LE(rows.length, 4); buf.writeUInt16LE(hl, 8); buf.writeUInt16LE(rl, 10);
  fields.forEach((f, i) => {
    const o = 32 + i * 32;
    buf.write(f.name, o, 'latin1');
    buf[o + 11] = f.type.charCodeAt(0); buf[o + 16] = f.len; buf[o + 17] = f.dec || 0;
  });
  buf[hl - 1] = 0x0D;
  rows.forEach((r, n) => {
    let o = hl + n * rl;
    buf[o++] = 0x20;
    fields.forEach((f) => {
      let v = r[f.name] == null ? '' : String(r[f.name]);
      v = f.type === 'N' ? v.padStart(f.len) : v.padEnd(f.len);
      buf.write(v.slice(0, f.len), o, 'latin1');
      o += f.len;
    });
  });
  buf[buf.length - 1] = 0x1A;
  return buf;
}
const iso = (d) => d.toISOString().slice(0, 10);
const dmy = (d) => iso(d).split('-').reverse().join('/');
const ymd = (d) => iso(d).replace(/-/g, '');
const today = new Date(), inYears = (n) => new Date(Date.now() + n * 365 * 864e5);

function fixtures(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rta-'));
  const report = dmy(new Date(Date.now() - 2 * 864e5));
  // KFintech MFSD203 — folio-wise AUM. Asha has two folios; one folio has a zero balance.
  const h203 = 'Product Code,Fund,Folio Number,Scheme Code,Fund Description,Balance,Pledged,Transaction Date,Transaction Type,Hold Mode,Agent Code,Broker Code,P-OUT Code,Investor ID,Investor Name,Address #1,Address #2,Address #3,City,Pincode,Phone Residence,Phone Office,Fax,Email,AUM,NAV,Report Date,Report Time,Dividend Option,PldgBank,PAN,Plan,SchemeISIN,ClientID,DPID,To Date,Mobile No';
  const r203 = [
    ['101GBOE','101','90000000011','GB','Zeta Aggressive Hybrid Fund-Regular Growth','1000.000','0.000','23/09/2025','','1','ARN-000001','','','','ASHA TESTPERSON','FLAT 1 TEST TOWER','MG ROAD','','VARANASI','221001','','','','asha.test@example.com','382780.00','382.78',report,'155218','G','','AAAPT1111A','OE','INF000K01011','','',report,'+919000000001'],
    ['118MSRG','118','90000000012','MSRG','Zeta Mid Cap Fund - Regular Plan Growth','200.500','0.000','10/11/2023','','1','ARN-000001','','','','ASHA TESTPERSON','FLAT 1 TEST TOWER','MG ROAD','','VARANASI','221001','','','','asha.test@example.com','20050.00','100.00',report,'155218','G','','AAAPT1111A','OE','INF000K01012','','',report,'+919000000001'],
    ['120SCGP','120','90000000021','SCGP','Zeta Small Cap Fund - Regular Plan Growth','50.000','0.000','10/11/2023','','1','ARN-000001','','','','RAVI TESTKUMAR','12 PARK LANE','','','KOLKATA','700059','','','','ravi.test@example.com','5000.00','100.00',report,'155218','G','','BBBPT2222B','OE','INF000K01013','','',report,'9000000002'],
    ['120SCGP','120','90000000022','SCGP','Zeta Small Cap Fund - Regular Plan Growth','0.000','0.000','10/11/2023','','1','ARN-000001','','','','RAVI TESTKUMAR','12 PARK LANE','','','KOLKATA','700059','','','','ravi.test@example.com','0.00','100.00',report,'155218','G','','BBBPT2222B','OE','INF000K01013','','',report,'9000000002'],
  ];
  fs.writeFileSync(path.join(dir, 'MFSD203.csv'), [h203].concat(r203.map(r => r.join(','))).join('\n') + '\n');
  // KFintech MFSD230 — SIP/STP registrations, no PAN. Asha's SIP is on a folio BOSS already holds.
  const h230 = 'Prodcode,Agent,Fund,Acno,SchCode,SchDesc,InvName,Add1,Add2,Add3,City,State,Pin,Email,OffPhone,ResPhone,TrType,Freq,STARTDATE,ENDDATE,PAIDINST,PENDINST,INSTALNO,AMOUNT,ChqType,SubBroker,IHNO,REMARKS,RegDate,ECSNO,ECSBANKNAMe,ECSACNO,ECSHolderName,SIPType,STPInScheme,StpInPlan,StpInProdCode,CityCategory';
  const r230 = [
    ['118MSRG','ARN-000001','118','90000000012','MSRG','Zeta Mid Cap Fund - Regular Plan Growth','ASHA TESTPERSON','FLAT 1 TEST TOWER','MG ROAD','','VARANASI','UTTAR PRADESH','221001','asha.test@example.com','','','SIP','Monthly',dmy(today),dmy(inYears(10)),'1','119','120','5000.00','Cheque','','700000001','',dmy(today),'','','','','NORMAL','','','',''],
    ['101DVGP','ARN-000001','101','90000000031','DVGP','Zeta Flexi Cap Fund - Regular Growth','MEERA TESTSHAH','5 LAKE VIEW','','','PUNE','MAHARASHTRA','411001','meera.test@example.com','','','SIP','Monthly',dmy(today),dmy(inYears(20)),'1','239','240','1000.00','Cheque','','700000002','',dmy(today),'','','','','NORMAL','','','',''],
    ['120MTGP','ARN-000001','120','90000000021','MTGP','Zeta Ultra Short Duration Fund - Regular Growth','RAVI TESTKUMAR','12 PARK LANE','','','KOLKATA','WEST BENGAL','700059','ravi.test@example.com','','','STP','F',dmy(today),dmy(inYears(1)),'1','0','1','20000.00','','','700000003','','','','','','','NORMAL','GF','GP','',''],
    ['101DVGP','ARN-000001','101','90000000032','DVGP','Zeta Flexi Cap Fund - Regular Growth','MEERA TESTSHAH','5 LAKE VIEW','','','PUNE','MAHARASHTRA','411001','meera.test@example.com','','','SIP','Monthly','01/01/2020','01/01/2023','36','0','36','3000.00','Cheque','','700000004','','01/12/2019','','','','','NORMAL','','','',''],
  ];
  fs.writeFileSync(path.join(dir, 'MFSD230.csv'), [h230].concat(r230.map(r => r.join(','))).join('\n') + '\n');
  // KFintech MFSD201 — transactions (must be refused).
  fs.writeFileSync(path.join(dir, 'MFSD201.csv'), 'Product Code,Fund,Folio Number,Scheme Code,Fund Description,Transaction Head,Transaction Number,Investor Name,Transaction Date,Price,Units,Amount,Agent Code,PAN1\n'
    + '189FXRG,189,90000000041,FXRG,Zeta Flexi Cap Fund - Regular Plan - Growth,P,3566630,ASHA TESTPERSON,18/11/2026,16.035,779.506,12499.38,ARN-000001,AAAPT1111A\n');
  // CAMS folio-wise unit balance (dBase).
  const aumFields = [{name:'FOLIO_NO', type:'C', len:20}, {name:'INV_NAME', type:'C', len:40}, {name:'PRODCODE', type:'C', len:10}, {name:'SCHEME', type:'C', len:60},
    {name:'CLOS_BAL', type:'N', len:15, dec:3}, {name:'NAV', type:'N', len:12, dec:4}, {name:'RUPEE_BAL', type:'N', len:15, dec:2}, {name:'PAN', type:'C', len:10},
    {name:'EMAIL', type:'C', len:40}, {name:'CITY', type:'C', len:20}, {name:'PINCODE', type:'C', len:6}, {name:'STATE', type:'C', len:20}, {name:'REP_DATE', type:'D', len:8}];
  fs.writeFileSync(path.join(dir, 'WBRAUM.dbf'), dbf(aumFields, [
    {FOLIO_NO:'5550001/11', INV_NAME:'ASHA TESTPERSON', PRODCODE:'H02', SCHEME:'Kappa Flexi Cap Fund - Regular Plan - Growth', CLOS_BAL:'300.000', NAV:'2000.0000', RUPEE_BAL:'600000.00',
     PAN:'AAAPT1111A', EMAIL:'asha.test@example.com', CITY:'VARANASI', PINCODE:'221001', STATE:'UTTAR PRADESH', REP_DATE: ymd(new Date(Date.now() - 864e5))},
    {FOLIO_NO:'5550002/22', INV_NAME:'VIJAY TESTVERMA', PRODCODE:'P15', SCHEME:'Kappa Multi Asset Allocation Fund - Growth', CLOS_BAL:'1000.000', NAV:'70.0000', RUPEE_BAL:'70000.00',
     PAN:'CCCPT3333C', EMAIL:'vijay.test@example.com', CITY:'THANE', PINCODE:'400610', STATE:'MAHARASHTRA', REP_DATE: ymd(new Date(Date.now() - 864e5))},
  ]));
  // The next CAMS AUM report: a new folio, the P15 folio at zero (redeemed), and the H02 folio missing.
  fs.writeFileSync(path.join(dir, 'WBRAUM2.dbf'), dbf(aumFields, [
    {FOLIO_NO:'5550003/33', INV_NAME:'ASHA TESTPERSON', PRODCODE:'H05', SCHEME:'Kappa Small Cap Fund - Regular Plan - Growth', CLOS_BAL:'100.000', NAV:'500.0000', RUPEE_BAL:'50000.00',
     PAN:'AAAPT1111A', REP_DATE: ymd(new Date())},
    {FOLIO_NO:'5550002/22', INV_NAME:'VIJAY TESTVERMA', PRODCODE:'P15', SCHEME:'Kappa Multi Asset Allocation Fund - Growth', CLOS_BAL:'0.000', NAV:'71.0000', RUPEE_BAL:'0.00',
     PAN:'CCCPT3333C', REP_DATE: ymd(new Date())},
  ]));
  // CAMS WBR49 — SIP/STP registrations (dBase).
  const sipFields = [{name:'PRODUCT', type:'C', len:8}, {name:'SCHEME', type:'C', len:60}, {name:'FOLIO_NO', type:'C', len:20}, {name:'INV_NAME', type:'C', len:40},
    {name:'AUT_TRNTYP', type:'C', len:4}, {name:'AUTO_TRNO', type:'N', len:10}, {name:'AUTO_AMOUN', type:'N', len:15, dec:6}, {name:'FROM_DATE', type:'D', len:8},
    {name:'TO_DATE', type:'D', len:8}, {name:'CEASE_DATE', type:'D', len:8}, {name:'PERIODICIT', type:'C', len:4}, {name:'PERIOD_DAY', type:'C', len:2},
    {name:'TARGET_SCH', type:'C', len:40}, {name:'PAN', type:'C', len:10}];
  fs.writeFileSync(path.join(dir, 'WBR49.dbf'), dbf(sipFields, [
    {PRODUCT:'H02', SCHEME:'Kappa Flexi Cap Fund - Regular Plan - Growth', FOLIO_NO:'5550002/22', INV_NAME:'Vijay Testverma', AUT_TRNTYP:'P', AUTO_TRNO:'60000001',
     AUTO_AMOUN:'2500.000000', FROM_DATE: ymd(today), TO_DATE: ymd(inYears(30)), PERIODICIT:'OM', PERIOD_DAY:'05', PAN:'CCCPT3333C'},
    {PRODUCT:'HSTOG', SCHEME:'Kappa Short Term Fund - Regular Plan - Growth', FOLIO_NO:'5550002/22', INV_NAME:'Vijay Testverma', AUT_TRNTYP:'SO', AUTO_TRNO:'60000002',
     AUTO_AMOUN:'2000.000000', FROM_DATE: ymd(today), TO_DATE: ymd(inYears(1)), PERIODICIT:'OM', PERIOD_DAY:'11', TARGET_SCH:'Kappa Defence Fund', PAN:'CCCPT3333C'},
    {PRODUCT:'P15', SCHEME:'Kappa Multi Asset Allocation Fund - Growth', FOLIO_NO:'5550002/22', INV_NAME:'Vijay Testverma', AUT_TRNTYP:'P', AUTO_TRNO:'60000003',
     AUTO_AMOUN:'1500.000000', FROM_DATE:'20200105', TO_DATE: ymd(inYears(5)), CEASE_DATE:'20250101', PERIODICIT:'OM', PERIOD_DAY:'05', PAN:'CCCPT3333C'},
  ]));
  // CAMS investor master with balances (WBR9C): scheme code only, bank details, DOB.
  const masterFields = [{name:'AMC_CODE', type:'C', len:3}, {name:'PRODUCT_CO', type:'C', len:8}, {name:'FOLIOCHK', type:'C', len:15}, {name:'INV_NAME', type:'C', len:40},
    {name:'ADDRESS1', type:'C', len:30}, {name:'CITY', type:'C', len:20}, {name:'PINCODE', type:'C', len:6}, {name:'EMAIL', type:'C', len:40}, {name:'PAN_PEKRN', type:'C', len:10},
    {name:'BANK_NAME', type:'C', len:30}, {name:'AC_NO', type:'C', len:20}, {name:'IFSC_CODE', type:'C', len:11}, {name:'INV_DOB', type:'D', len:8}, {name:'MOBILE_NO', type:'C', len:15},
    {name:'CLOS_BAL', type:'N', len:15, dec:6}, {name:'RUPEE_BAL', type:'N', len:15, dec:6}];
  fs.writeFileSync(path.join(dir, 'WBR9C.dbf'), dbf(masterFields, [
    {AMC_CODE:'B', PRODUCT_CO:'B92', FOLIOCHK:'7770001', INV_NAME:'Neel Testgupta', ADDRESS1:'SA 2 TEST ROAD', CITY:'VARANASI', PINCODE:'221002', EMAIL:'neel.test@example.com',
     PAN_PEKRN:'DDDPT4444D', BANK_NAME:'Test Bank of India', AC_NO:'360500000000001', IFSC_CODE:'UBIN0000001', INV_DOB:'19710701', MOBILE_NO:'+919000000004',
     CLOS_BAL:'1540.137000', RUPEE_BAL:'846320.680000'},
  ]));
  // CAMS WBR9 — investor-wise AUM with the report date and scheme names (the layout of the firm's own file): one folio shared with WBR9C, one of its own.
  const wbr9Fields = [{name:'FOLIOCHK', type:'C', len:15}, {name:'INV_NAME', type:'C', len:40}, {name:'ADDRESS1', type:'C', len:30}, {name:'CITY', type:'C', len:20}, {name:'PINCODE', type:'C', len:6},
    {name:'PRODUCT', type:'C', len:8}, {name:'SCH_NAME', type:'C', len:60}, {name:'REP_DATE', type:'D', len:8}, {name:'CLOS_BAL', type:'N', len:15, dec:3}, {name:'RUPEE_BAL', type:'N', len:15, dec:2},
    {name:'SUBBROK', type:'C', len:10}, {name:'REINV_FLAG', type:'C', len:15}];
  fs.writeFileSync(path.join(dir, 'WBR9.dbf'), dbf(wbr9Fields, [
    {FOLIOCHK:'7770001', INV_NAME:'Neel Testgupta', ADDRESS1:'SA 2 TEST ROAD', CITY:'VARANASI', PINCODE:'221002', PRODUCT:'B92', SCH_NAME:'Kappa Large Cap Fund - Regular Growth',
     REP_DATE: ymd(new Date(Date.now() - 2 * 864e5)), CLOS_BAL:'1540.137', RUPEE_BAL:'846320.68', SUBBROK:'', REINV_FLAG:'Not Applicable'},
    {FOLIOCHK:'7770002', INV_NAME:'Neel Testgupta', ADDRESS1:'SA 2 TEST ROAD', CITY:'VARANASI', PINCODE:'221002', PRODUCT:'B105G', SCH_NAME:'Kappa Gilt Fund - Growth',
     REP_DATE: ymd(new Date(Date.now() - 2 * 864e5)), CLOS_BAL:'100.000', RUPEE_BAL:'25000.00', SUBBROK:'', REINV_FLAG:'Not Applicable'},
  ]));
  // CAMS WBR2-style transactions: refused, but they teach the scheme name behind B92.
  fs.writeFileSync(path.join(dir, 'WBR2.dbf'), dbf([{name:'FOLIO_NO', type:'C', len:15}, {name:'PRODCODE', type:'C', len:8}, {name:'SCHEME', type:'C', len:60},
    {name:'INV_NAME', type:'C', len:40}, {name:'TRXNTYPE', type:'C', len:4}, {name:'TRXNNO', type:'N', len:10}, {name:'UNITS', type:'N', len:15, dec:4}, {name:'AMOUNT', type:'N', len:15, dec:2}], [
    {FOLIO_NO:'7770001', PRODCODE:'B92', SCHEME:'Kappa Large Cap Fund - Regular Growth', INV_NAME:'Neel Testgupta', TRXNTYPE:'P', TRXNNO:'1', UNITS:'10.0000', AMOUNT:'5000.00'},
  ]));
  return dir;
}

suite(async t => {
  const dir = fixtures();
  const upload = async (platformId, kind, file) => {
    await t.eval(() => { if(typeof closeModal === 'function') closeModal(); MA.picked = {}; MA.result = null; MA.uploadType = 'platform'; MA.createClients = true; maNav('upload'); });
    const sel = `input[data-ma="${platformId}:${kind}"]`;
    await t.page.waitForSelector(sel, {timeout: 8000});
    await t.page.setInputFiles(sel, path.join(dir, file));
    await t.eval(() => document.getElementById('maUploadAll').click());
    await t.page.waitForFunction(() => MA.result && !MA.busy, null, {timeout: 60000});
    return t.eval(() => MA.result.results.map(r => ({ok: !!r.ok, refused: !!r.refused, details: !!r.details, kind: r.job.kind, error: r.error || '',
      notes: (r.created && r.created.upload && r.created.upload.notes) || '', rows: r.created ? r.created.rowsCount : 0})));
  };
  const book = () => t.eval(() => {
    const rows = mdBookRows();
    const sum = (k, src) => rows.filter(r => !src || r.platform === src).reduce((n, r) => n + (Number(r[k]) || 0), 0);
    return {aum: sum('aum'), sip: sum('sip'), clients: new Set(rows.filter(r => r.aum || r.sip).map(r => r.clientId)).size,
      kfinAum: sum('aum', 'KFintech'), camsAum: sum('aum', 'CAMS'), kfinSip: sum('sip', 'KFintech'), camsSip: sum('sip', 'CAMS')};
  });
  try {
  t.section('the upload page');
  await t.step('CAMS and KFintech are on the upload page', async () => {
    await t.eval(() => maNav('upload'));
    await t.page.waitForSelector('input[data-ma="mf-kfintech:aum"]', {timeout: 8000});
    const has = await t.eval(() => ({cams: !!document.querySelector('input[data-ma="mf-cams:sip"]'), help: !!document.getElementById('maRtaHelp'),
      dbf: (document.querySelector('input[data-ma="mf-cams:aum"]') || {}).accept || '', dash: (navigate('dashboard'), !!document.getElementById('dashUploadBook'))}));
    if(!has.cams || !has.help || !/\.dbf/.test(has.dbf) || has.dash) throw new Error(JSON.stringify(has));
    return 'CAMS and KFintech rows present; no upload button on the dashboard';
  });

  t.section('KFintech');
  await t.step('MFSD203 (folio-wise AUM) becomes holdings, clients and Live AUM', async () => {
    const r = await upload('mf-kfintech', 'aum', 'MFSD203.csv');
    if(!r[0].ok || r[0].rows !== 3 || !/Folio-wise AUM \(MFSD203\)/.test(r[0].notes) || !/zero balance/.test(r[0].notes)) throw new Error(JSON.stringify(r));
    const c = await t.eval(() => { const a = DB.clients.find(x => x.pan === 'AAAPT1111A'); return a && {name: a.cmsName, email: a.email, mobile: a.mobile, city: a.mailingCity, zip: a.mailingZip, street: a.mailingStreet, state: a.mailingState}; });
    if(!c || c.state !== 'Uttar Pradesh' || c.name !== 'Asha Testperson' || c.email !== 'asha.test@example.com' || c.mobile !== '9000000001' || c.city !== 'Varanasi' || c.zip !== '221001' || !/TEST TOWER/.test(c.street)) throw new Error(JSON.stringify(c));
    const b = await book();
    if(Math.round(b.kfinAum) !== 407830) throw new Error('KFintech AUM ' + b.kfinAum);
    return 'Live AUM from KFintech ₹' + b.kfinAum + '; client ' + c.name;
  });
  await t.step('MFSD230 (SIP registrations): live SIPs count, STP and ended SIPs do not; the PAN-less file finds clients by folio', async () => {
    const r = await upload('mf-kfintech', 'sip', 'MFSD230.csv');
    if(!r[0].ok || !/KFintech — SIP registrations \(MFSD230\)/.test(r[0].notes) || !/1 STP registration left out/.test(r[0].notes) || !/matched to their client by folio/.test(r[0].notes) || !/ceased or ended/.test(r[0].notes)) throw new Error(JSON.stringify(r));
    const b = await book();
    if(b.kfinSip !== 6000) throw new Error('KFintech SIP ' + b.kfinSip);
    const asha = await t.eval(() => { const a = DB.clients.find(x => x.pan === 'AAAPT1111A'); return DB.platformSips.filter(s => !s.deletedAt && s.clientId === a.id).map(s => s.amount); });
    if(asha.join() !== '5000') throw new Error('Asha SIPs ' + asha);
    const meera = await t.eval(() => DB.clients.filter(x => /meera testshah/i.test(x.cmsName)).length);
    if(meera !== 1) throw new Error(meera + ' Meera records');
    return 'Live SIP from KFintech ₹' + b.kfinSip + ' a month';
  });
  await t.step('MFSD201 (transactions) is recognised and not added', async () => {
    const before = await book();
    const r = await upload('mf-kfintech', 'aum', 'MFSD201.csv');
    const after = await book();
    if(!r[0].refused || !/transaction report \(MFSD201\)/.test(r[0].error) || after.aum !== before.aum) throw new Error(JSON.stringify(r));
    return 'refused: transactions are not holdings';
  });

  t.section('CAMS (.dbf)');
  await t.step('a CAMS unit-balance .dbf becomes holdings', async () => {
    const r = await upload('mf-cams', 'aum', 'WBRAUM.dbf');
    if(!r[0].ok || r[0].rows !== 2 || !/CAMS — Folio-wise AUM/.test(r[0].notes)) throw new Error(JSON.stringify(r));
    const b = await book();
    if(Math.round(b.camsAum) !== 670000) throw new Error('CAMS AUM ' + b.camsAum);
    const v = await t.eval(() => { const c = DB.clients.find(x => x.pan === 'CCCPT3333C'); return c && {name: c.cmsName, state: c.mailingState, city: c.mailingCity}; });
    if(!v || v.name !== 'Vijay Testverma' || v.state !== 'Maharashtra' || v.city !== 'Thane') throw new Error(JSON.stringify(v));
    return 'CAMS AUM ₹' + b.camsAum;
  });
  await t.step('WBR49 put in the AUM column is filed as SIP; the STP and the ceased SIP are not counted', async () => {
    const r = await upload('mf-cams', 'aum', 'WBR49.dbf');
    if(!r[0].ok || r[0].kind !== 'sip' || !/filed as SIP/.test(r[0].notes) || !/1 STP/.test(r[0].notes)) throw new Error(JSON.stringify(r));
    const b = await book();
    if(b.camsSip !== 2500) throw new Error('CAMS SIP ' + b.camsSip);
    return 'CAMS Live SIP ₹' + b.camsSip;
  });

  t.section('CAMS investor master (scheme codes only)');
  await t.step('WBR9C becomes holdings and fills DOB and bank details; the scheme is shown by AMC and code', async () => {
    const r = await upload('mf-cams', 'aum', 'WBR9C.dbf');
    if(!r[0].ok || r[0].rows !== 1 || !/1 scheme code had no name/.test(r[0].notes)) throw new Error(JSON.stringify(r));
    const c = await t.eval(() => { const x = DB.clients.find(k => k.pan === 'DDDPT4444D'); return x && {dob: x.dob, acc: x.accNo, ifsc: x.ifsc, bank: x.bankName, state: x.mailingState}; });
    if(!c || c.dob !== '1971-07-01' || c.acc !== '360500000000001' || c.ifsc !== 'UBIN0000001' || c.state !== 'Uttar Pradesh') throw new Error(JSON.stringify(c));
    const name = await t.eval(() => maState().holdings.find(h => h.identifier === '7770001').security_name);
    if(name !== 'Aditya Birla Sun Life — scheme B92') throw new Error(name);
    return name;
  });
  await t.step('a transaction report teaches the name: the holding is renamed and counted as Equity, without uploading WBR9C again', async () => {
    const r = await upload('mf-cams', 'aum', 'WBR2.dbf');
    if(!r[0].refused || !/1 scheme name learnt/.test(r[0].error)) throw new Error(JSON.stringify(r));
    const got = await t.eval(() => { const h = maState().holdings.find(x => x.identifier === '7770001'); const c = DB.clients.find(k => k.pan === 'DDDPT4444D');
      const ph = DB.platformHoldings.find(p => !p.deletedAt && p.clientId === c.id && p.platform === 'CAMS'); return {name: h.security_name, sleeves: Object.keys((ph || {}).sleeves || {})}; });
    if(got.name !== 'Kappa Large Cap Fund - Regular Growth' || got.sleeves.join() !== 'Equity') throw new Error(JSON.stringify(got));
    return got.name + ' → ' + got.sleeves.join();
  });

  t.section('the whole book');
  await t.step('Live AUM, Live SIP and the client count show both registrars', async () => {
    const b = await book();
    if(Math.round(b.aum) !== 1924151 || b.sip !== 8500 || b.clients < 5) throw new Error(JSON.stringify(b));
    await t.eval(() => { if(typeof closeModal === 'function') closeModal(); navigate('dashboard'); });
    await t.page.waitForTimeout(400);
    const txt = await t.eval(() => document.body.innerText);
    if(!/KFintech/.test(txt) || !/CAMS/.test(txt)) throw new Error('the dashboard does not name the registrars');
    return 'AUM ₹' + Math.round(b.aum) + ', SIP ₹' + b.sip + '/month, ' + b.clients + ' clients';
  });
  await t.step('the same file again changes nothing', async () => {
    const r = await upload('mf-kfintech', 'aum', 'MFSD203.csv');
    const b = await book();
    if(r[0].ok || Math.round(b.aum) !== 1924151) throw new Error(JSON.stringify(r) + ' ' + b.aum);
    return r[0].error;
  });

  t.section('WBR9 and WBR9C together');
  await t.step('WBR9 (dated, named) and WBR9C (undated, codes only) both count: the shared folio once, the other folio too; neither shows as “Earlier”', async () => {
    const before = await book();
    const r = await upload('mf-cams', 'aum', 'WBR9.dbf');
    if(!r[0].ok) throw new Error(JSON.stringify(r));
    const b = await book();
    const st = await t.eval(() => { const s = maState(); const ups = (DB.assetUploads || []).filter(u => !u.deletedAt && /WBR9/.test(u.file));
      return {ups: ups.map(u => u.file + ':' + (s.currentUploads.has(u.id) ? 'in use' : 'earlier')), f1: s.holdings.filter(h => h.identifier === '7770001').length, f2: s.holdings.filter(h => h.identifier === '7770002').length}; });
    // 7770001 (₹8,46,320.68) is the same holding in both files: counted once; 7770002 (₹25,000) is new.
    if(Math.round(b.camsAum - before.camsAum) !== 25000 || st.f1 !== 1 || st.f2 !== 1 || st.ups.some(x => /earlier/.test(x))) throw new Error(JSON.stringify({before: before.camsAum, after: b.camsAum, st}));
    return 'CAMS +₹25,000 (the shared folio counted once); ' + st.ups.join(', ');
  });

  t.section('the next CAMS report: what is no longer held stops counting');
  await t.step('a folio at zero closes its holding, a folio missing from the newer report stops counting; other fund houses are untouched', async () => {
    const before = await book();
    const r = await upload('mf-cams', 'aum', 'WBRAUM2.dbf');
    if(!r[0].ok || !/1 folio with a zero balance: each closes that holding/.test(r[0].notes) || !/the same as the file’s own total/.test(r[0].notes)) throw new Error(JSON.stringify(r));
    const b = await book();
    // H05 ₹50,000 (new) + B92 ₹8,46,320.68 and B105G ₹25,000 (another fund house, unchanged); H02 (missing) and P15 (zero) no longer count.
    if(Math.round(b.camsAum) !== 921321) throw new Error('CAMS AUM ' + b.camsAum + ' (was ' + before.camsAum + ')');
    const rec = await t.eval(() => { const o = maRtaReconcile().find(x => x.rta === 'CAMS'); return {counted: Math.round(o.countedValue), stale: o.stale.map(x => x.identifier), staleValue: o.staleValue, closed: o.closed, book: Math.round(o.book)}; });
    if(rec.counted !== 921321 || rec.stale.join() !== '5550001/11' || rec.staleValue !== 600000 || rec.closed !== 1 || rec.book !== 921321) throw new Error(JSON.stringify(rec));
    const card = await t.eval(() => { maNav('upload'); return (document.getElementById('maRtaRecon') || {}).textContent || ''; });
    if(!/Reconcile with the registrar/.test(card) || !/✓/.test(card) || !/By fund house/.test(card)) throw new Error(card.slice(0, 300));
    return 'CAMS ₹' + Math.round(before.camsAum) + ' → ₹' + Math.round(b.camsAum) + '; ₹6,00,000 from the older report no longer counted; 1 folio closed by a zero balance';
  });
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
