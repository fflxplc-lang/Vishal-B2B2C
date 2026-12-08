/* CAMS HOLDINGS (WBR) WITH THE FULL CLOSING-BALANCE HEADING (07-12-2026).
   The heading row is the one the firm's CAMS export carries (foliochk,
   inv_name, address1–3, clos_bal, rupee_bal, phone_off / phone_res, joint
   holders, guardian, tax status, CKYC…). The investors are made up. */
const {suite} = require('../lib/harness');
const csv = rows => rows.map(r => r.map(v => /[",]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\n');
const HEAD = ['foliochk','inv_name','address1','address2','address3','city','pincode','product','sch_name','rep_date','clos_bal','rupee_bal','subbrok','reinv_flag',
  'joint1_name','joint2_name','phone_off','phone_res','email','holding_nature','uin_no','broker_code','pan_no','joint1_pan','joint2_pan','guard_pan','tax_status',
  'inv_iin','altfolio','euin','exchange_flag','tpa_linked','fh_ckyc_no','jh1_ckyc','jh2_ckyc','g_ckyc_no','jh1_dob','jh2_dob','guardian_dob','amc_code',
  'gst_state_code','folio_old','scheme_folio_number','country'];
const row = (folio, name, scheme, units, value, pan, phone, j1) => [folio, name, 'Flat 4, Test Towers', 'MG Road', 'Near Park', 'Pune', '411001', 'B205RG', scheme,
  '28-Nov-2026', units, value, '', 'Z', j1 || '', '', '', phone, 'zz.tester@example.com', j1 ? 'AS' : 'SI', '', 'ARN-000001', pan, j1 ? 'BBBPT1234B' : '', '', '', 'Individual',
  '', '', 'E000001', 'N', 'N', '', '', '', '', '', '', '', 'B', '27', '', '', 'India'];
const FILE = ['WBR9_holdings.csv', csv([HEAD,
  row('1234567890', 'ZZ ASHA TESTER', 'Aditya Birla Sun Life Flexi Cap Fund - Growth-Regular Plan', '1520.456', '2456789.12', 'AAAPT1234A', '9800000001', 'ZZ RAJ TESTER'),
  row('1234567890', 'ZZ ASHA TESTER', 'Aditya Birla Sun Life Liquid Fund - Growth', '10.5', '45000', 'AAAPT1234A', '9800000001', 'ZZ RAJ TESTER'),
  row('9876543210', 'ZZ RAVI TESTER', 'HDFC Mid-Cap Opportunities Fund - Regular Plan - Growth', '300', '0', 'AAAPT1235B', '02012345678')])];

suite(async t => {
  await t.home();
  await t.step('the CAMS closing-balance file is read as CAMS AUM, every useful column taken', async () => {
    const r = await t.eval(async ([name, text]) => {
      const rep = await maRtaReport(new File([text], name, {type: 'text/csv'}));
      return rep && {rta: rep.rta, kind: rep.kind, notes: rep.notes.join(' '), rows: rep.rows.map(x => ({folio: x.identifier, name: x.client_name, pan: x.pan, units: x.quantity,
        value: x.current_value, asof: x.as_of, cls: x.asset_class, cd: x.cd, extra: x.extra || null}))};
    }, FILE);
    if(!r || r.rta !== 'CAMS' || r.kind !== 'aum' || r.rows.length !== 3) throw new Error(JSON.stringify(r));
    const [a, , v] = r.rows, bad = [];
    if(a.folio !== '1234567890' || a.name !== 'ZZ ASHA TESTER' || a.pan !== 'AAAPT1234A' || a.units !== 1520.456 || a.value !== 2456789.12 || a.asof !== '2026-11-28') bad.push('holding ' + JSON.stringify(a));
    if(a.cd.mailingStreet !== 'Flat 4, Test Towers, MG Road, Near Park' || a.cd.mailingCity !== 'Pune' || a.cd.mailingZip !== '411001' || a.cd.mailingCountry !== 'India') bad.push('address ' + JSON.stringify(a.cd));
    if(a.cd.mobile !== '9800000001' || a.cd.email !== 'zz.tester@example.com') bad.push('contact ' + JSON.stringify(a.cd));
    if(v.cd.mobile) bad.push('a landline in phone_res was taken for a mobile: ' + v.cd.mobile);
    if(bad.length) throw new Error(bad.join(' | '));
    return r.notes + ' · address lines 1–3 joined, phone_res read as the mobile, a landline left out';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
