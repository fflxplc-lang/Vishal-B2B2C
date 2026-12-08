/* SETUP › PLATFORM IMPORT MAPPING · CAMS & KFINTECH, MANY FILES AT ONCE (05-12-2026).

   The registrars' own files are dropped together on the upload page. Each
   is recognised by its columns — CAMS or KFintech; AUM, SIP, Folio Master,
   Transactions or Brokerage — and mapped by itself:
     - folio masters and transaction files fill in the client records,
     - AUM files become holdings under Mutual Funds · CAMS / KFintech, and
       CAMS AUM sent in two pieces is one upload with both,
     - SIP registration files become SIPs (a ceased one is not live),
     - a brokerage statement and a stray file are named and not added.
   The four masters / transaction files are the payout test pack's own;
   the AUM and SIP files are made here. Synthetic clients only. */
const fs = require('fs');
const path = require('path');
const {suite} = require('../lib/harness');
const PACK = path.join(__dirname, '..', 'fixtures', 'payout');
const csv = rows => rows.map(r => r.map(v => /[",]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\n');
const CAMS_AUM_HEAD = ['foliochk', 'inv_name', 'address1', 'city', 'pincode', 'product', 'sch_name', 'rep_date', 'clos_bal', 'rupee_bal', 'email', 'pan_no', 'mobile_no', 'amc_code'];
const FILES = [
  ['Aug-26 WBR9 Folio Master File.xlsx'], ['Aug-26 211 Folio Master File.csv'], ['Aug-26 WBR2 Trxn File.xlsx'], ['Aug-26 201 Trxn File.csv'],
  ['Aug-26 CAMS Brokerage File.xlsx'],
  ['cams_aum_part1.csv', csv([CAMS_AUM_HEAD,
    ['1045678/12', 'M V GOPINATH', '1 Main Rd', 'Chennai', '600001', 'H02', 'HDFC Flexi Cap Fund - Regular Growth', '30-11-2026', '1200.5', '250000', 'mvg@example.com', 'ACHPG9618F', '9876500005', 'H'],
    ['2234567/45', 'K KAVITHA', '', 'Madurai', '', 'P8033', 'ICICI Prudential Bluechip Fund - Growth', '30-11-2026', '800', '120000', '', 'AMQPK3506H', '', 'P']])],
  ['cams_aum_part2.csv', csv([CAMS_AUM_HEAD,
    ['3345678/01', 'R RAJAVASANTHAKUMARI', '', '', '', 'K11', 'Kotak Emerging Equity Fund - Growth', '30-11-2026', '500', '80000', '', 'AFXPR4462D', '', 'K']])],
  ['kfin_aum.csv', csv([['Product Code', 'Fund', 'Folio Number', 'Fund Description', 'Investor Name', 'PAN Number', 'Balance Units', 'NAV', 'Current Value', 'Report Date'],
    ['MOMC', '127', '9104567801', 'Motilal Oswal Midcap Fund - Regular Growth', 'SHIV KUMAR', 'AIMPK5903C', '1000', '95.5', '95500', '30-11-2026'],
    ['AXBC', '128', '9104567802', 'Axis Bluechip Fund - Regular Growth', 'PRIYA KUSHWAHA', 'DDLPK3683L', '2000', '', '', '30-11-2026']])],
  ['cams_sip.csv', csv([['amc_code', 'folio_no', 'prodcode', 'scheme', 'inv_name', 'auto_trno', 'auto_amoun', 'from_date', 'to_date', 'cease_date', 'periodicit', 'period_day', 'pan'],
    ['H', '1045678/12', 'H02', 'HDFC Flexi Cap Fund - Regular Growth', 'M V GOPINATH', '9001', '5000', '05-01-2025', '05-12-2030', '', 'Monthly', '5', 'ACHPG9618F'],
    ['P', '2234567/45', 'P8033', 'ICICI Prudential Bluechip Fund - Growth', 'K KAVITHA', '9002', '3000', '10-01-2024', '10-12-2029', '15-06-2026', 'Monthly', '10', 'AMQPK3506H']])],
  ['kfin_sip.csv', csv([['Product Code', 'Fund', 'Folio Number', 'Fund Description', 'Investor Name', 'PAN Number', 'Ihno', 'SIP Amount', 'Frequency', 'Start Date', 'End Date', 'SIP Status'],
    ['MOMC', '127', '9104567801', 'Motilal Oswal Midcap Fund - Regular Growth', 'SHIV KUMAR', 'AIMPK5903C', '77', '2000', 'Monthly', '01-02-2025', '01-02-2035', 'Active']])],
  ['notes.csv', csv([['Topic', 'Owner', 'Due'], ['Call back', 'Ravi', '01-12-2026']])],
];

suite(async t => {
  await t.home();

  await t.step('Setup › Platform Import Mapping has the CAMS & KFintech drop zone, and both on the matrix', async () => {
    const r = await t.eval(async () => {
      window._impMapSection = 'upload'; navigate('settings', 'importmaps'); await new Promise(z => setTimeout(z, 300));
      return {drop: (document.getElementById('maRtaDrop') || {}).innerText || '', multi: !!document.querySelector('#maRtaFiles[multiple]'),
        plats: maPlatforms().filter(p => p.product === 'MF').map(p => p.name).join(',')};
    });
    if(!/CAMS and KFintech files/.test(r.drop) || !r.multi || !/CAMS,KFintech/.test(r.plats)) throw new Error(JSON.stringify(r));
    return 'drop zone for many files; MF platforms ' + r.plats;
  });

  await t.step('eleven files dropped at once: each recognised and mapped', async () => {
    await t.eval(() => { MA.createClients = true; MA.overwrite = false; MA.rm = ''; MA.result = null; });
    const files = FILES.map(([name, text]) => ({name, mimeType: /\.csv$/.test(name) ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: text != null ? Buffer.from(text) : fs.readFileSync(path.join(PACK, name))}));
    await t.page.setInputFiles('#maRtaFiles', files);
    await t.page.waitForFunction(() => MA.result && MA.result.rta && !MA.busy, null, {timeout: 60000});
    if(process.env.SHOT) await t.page.screenshot({path: process.env.SHOT + '/cams-kfin-results.png'});
    const r = await t.eval(async () => {
      const res = MA.result.results.map(x => ({f: x.job.file.name, plat: x.job.platform.name, kind: x.job.kind, ok: !!x.ok, details: !!x.details, refused: !!x.refused, err: x.error || '', rows: x.created ? x.created.rowsCount : x.rowsCount}));
      closeModal(); maInvalidate();
      const st = maState();
      const h = st.holdings.filter(x => x.product === 'MF' && /^(CAMS|KFintech)$/.test(x.platform)).map(x => x.platform + '|' + x.client_name + '|' + x.security_name + '|' + x.quantity + '|' + x.current_value);
      const s = st.sips.filter(x => /^(CAMS|KFintech)$/.test(x.platform)).map(x => x.platform + '|' + x.client_name + '|' + x.monthly_amount + '|' + x.live);
      const c = n => (DB.clients || []).find(x => !x.deletedAt && x.cmsName === n) || {};
      return {res, h, s, shiv: [c('SHIV KUMAR').pan, c('SHIV KUMAR').email, c('SHIV KUMAR').mobile].join('|'), gopi: [c('M V GOPINATH').pan, c('M V GOPINATH').email].join('|')};
    });
    const bad = [];
    const get = f => r.res.find(x => x.f === f || x.f.split(' + ').includes(f));
    ['Aug-26 WBR9 Folio Master File.xlsx', 'Aug-26 211 Folio Master File.csv', 'Aug-26 WBR2 Trxn File.xlsx', 'Aug-26 201 Trxn File.csv'].forEach(f => { const x = get(f); if(!x || !x.details) bad.push('details ' + f + ' ' + JSON.stringify(x)); });
    const cams = get('cams_aum_part1.csv');
    if(!cams || !cams.ok || cams.plat !== 'CAMS' || cams.kind !== 'aum' || cams.rows !== 3 || cams.f !== 'cams_aum_part1.csv + cams_aum_part2.csv') bad.push('CAMS AUM ' + JSON.stringify(cams));
    const kfa = get('kfin_aum.csv'); if(!kfa || !kfa.ok || kfa.plat !== 'KFintech' || kfa.rows !== 2) bad.push('KFin AUM ' + JSON.stringify(kfa));
    const cs = get('cams_sip.csv'); if(!cs || !cs.ok || cs.plat !== 'CAMS' || cs.kind !== 'sip' || cs.rows !== 2) bad.push('CAMS SIP ' + JSON.stringify(cs));
    const ks = get('kfin_sip.csv'); if(!ks || !ks.ok || ks.plat !== 'KFintech' || ks.kind !== 'sip') bad.push('KFin SIP ' + JSON.stringify(ks));
    const br = get('Aug-26 CAMS Brokerage File.xlsx'); if(!br || !br.refused || !/Payouts/.test(br.err)) bad.push('brokerage ' + JSON.stringify(br));
    const st = get('notes.csv'); if(!st || st.ok || !/not recognised/.test(st.err)) bad.push('stray ' + JSON.stringify(st));
    const want = ['CAMS|M V GOPINATH|HDFC Flexi Cap Fund - Regular Growth|1200.5|250000', 'CAMS|R RAJAVASANTHAKUMARI|Kotak Emerging Equity Fund - Growth|500|80000',
      'KFintech|SHIV KUMAR|Motilal Oswal Midcap Fund - Regular Growth|1000|95500'];
    want.forEach(w => { if(!r.h.includes(w)) bad.push('holding ' + w + ' not in ' + r.h.join(' ; ')); });
    if(!r.s.includes('CAMS|M V GOPINATH|5000|true') || !r.s.includes('CAMS|K KAVITHA|3000|false') || !r.s.includes('KFintech|SHIV KUMAR|2000|true')) bad.push('sips ' + r.s.join(' ; '));
    if(r.shiv !== 'AIMPK5903C|shiv@example.com|9876500010') bad.push('Shiv ' + r.shiv);
    if(r.gopi !== 'ACHPG9618F|mvg@example.com') bad.push('Gopinath ' + r.gopi);
    if(bad.length) throw new Error(bad.join(' | '));
    return r.res.length + ' results: 4 read for client details, CAMS AUM (2 files → 1 upload, 3 lines), KFintech AUM, 2 SIP files, brokerage and a stray file named and left out';
  });

  await t.step('a CAMS file chosen under another platform is not read as CAMS', async () => {
    const r = await t.eval(async text => {
      window._maReadHint = {platform: 'Finowise', product: 'MF', mode: 'platform'};
      try { const k = await maKnownLayout(new File([text], 'x.csv'), 'aum'); return k ? (k.fmt && k.fmt.id) : 'none'; } finally { window._maReadHint = null; }
    }, FILES.find(f => f[0] === 'cams_aum_part1.csv')[1]);
    if(/^cams_/.test(r)) throw new Error(r);
    return 'read as ' + r;
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
