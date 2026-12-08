/* PMS › IMPORT ACTIVE PARTNERS FROM THE PARTNER MASTER SHEET (25-11-2026).

   The firm's own sheet: Partner Code, Full Name, Levels, Email, Secondary
   Email … Partner Active Status, Gender, Age. Every column lands on the
   partner: dates read day first (25-11-1990, 03/02/1995, 25-Nov-1990),
   Assigned RM Name makes that team member the owner, family and nominee are
   kept, and Partner Active Status Inactive imports them with the login
   suspended. A date that is not a date is named and left out. */
const {suite} = require('../lib/harness');

suite({mail: true}, async t => {
  await t.home();
  const csv = rows => rows.map(r => r.map(v => { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\n');

  let sheet;
  await t.step('the template has the master sheet\'s columns, in its order', async () => {
    const r = await t.eval(() => ({head: POB_MASTER_HEADERS, n: POB_MASTER_HEADERS.length}));
    const want = ['Partner Code', 'Full Name', 'Levels', 'Email', 'Secondary Email', 'Tag', 'ARN No', 'EUIN No'];
    if(r.head.slice(0, 8).join('|') !== want.join('|') || r.head[r.n - 1] !== 'Age' || r.n !== 54) throw new Error(JSON.stringify(r.head));
    const H = r.head, row = o => H.map(h => o[h] == null ? '' : o[h]);
    sheet = csv([H,
      row({'Partner Code': 'FLX-M-01', 'Full Name': 'Meera Master', 'Levels': 'L3', 'Email': 'Meera.Master@example.com', 'Secondary Email': 'meera.alt@example.com',
        'Tag': 'Gold', 'ARN No': '270604', 'EUIN No': 'e778899', 'Date of Onboarding': '01-04-2024', 'Registration Date': '15/03/2024', 'Date of Birth': '25-11-1990',
        'Renewal Date': '31-Mar-2027', 'Mobile No': '98765 43210', 'PAN': 'abcde1234f', 'ARN / EUIN  Valid from Date': '2024-04-10', 'Fees Paid': 'Yes',
        'NISM Registration': 'Done', 'Exam Result': 'Pass', 'City': 'Mumbai', 'Street': '12 MG Road', 'State': 'Maharashtra', 'Pin Code': '400001', 'Country': 'India',
        'Assigned RM Name': 'Ravi Master', 'Intrest': 'Mutual Funds', 'Fathers Name': 'Suresh', "Father's DOB": '02-02-1960', 'Spouse Name': 'Arjun',
        'Partner Anniversary': '10-12-2015', 'Child 1 Name': 'Anya', 'Child 1 Date of Birth': '05-06-2018', 'FBP Annual Income': '12 Lakh',
        'Nominee Name': 'Arjun', 'Nominee Phone No.': '9876500011', 'Relationship With FBP': 'Spouse', 'Nominee Dob': '01-01-1988',
        'GST Number': '27abcde1234f1z5', 'GST Registration Date': '01-07-2020', 'SIF Registration': 'Yes', 'SIF Validity': '31-12-2026',
        'Partner Active Status': 'Active', 'Gender': 'Female', 'Age': '35'}),
      row({'Partner Code': 'FLX-M-02', 'Full Name': 'Ishan Inactive', 'Levels': 'Ninja', 'Email': 'ishan.inactive@example.com', 'Reports To': 'meera.master@example.com',
        'Date of Birth': '31-02-1995', 'Mobile No': '9876500022', 'Partner Active Status': 'Inactive', 'Gender': 'Male'}),
    ]);
    return '54 columns, Partner Code … Age';
  });

  await t.step('the preview reads every row; a date that is not a date is named', async () => {
    const r = await t.eval(async text => {
      window.alert = () => {};
      DB.team.push({id: 'TM-MST-RAVI', name: 'Ravi Master', email: 'ravi.master@example.com', role: 'Relationship Manager', status: 'Active',
        scope: 'all', perms: fullPerms(true), adminFlags: {}, createdAt: new Date().toISOString()});
      await save('team');
      pobOpenImportActive();
      const input = document.getElementById('pobImpFile');
      const dt = new DataTransfer(); dt.items.add(new File([text], 'partner master.csv', {type: 'text/csv'})); input.files = dt.files;
      await pobImportRead(input);
      return (window._pobImport || []).map(p => ({name: p.x.name, level: p.level, skip: p.skip, rm: p.rmStaff && p.rmStaff.id, inactive: p.inactive,
        dob: p.dates.dob || '', why: p.problems.concat(p.warn).join('; ')}));
    }, sheet);
    const m = r.find(x => x.name === 'Meera Master') || {}, i = r.find(x => x.name === 'Ishan Inactive') || {};
    const bad = [];
    if(m.skip || m.level !== 'L3' || m.rm !== 'TM-MST-RAVI' || m.dob !== '1990-11-25' || m.why) bad.push('Meera ' + JSON.stringify(m));
    if(i.skip || i.level !== 'L1' || !i.inactive || i.dob || !/Date of Birth "31-02-1995" is not a date/.test(i.why)) bad.push('Ishan ' + JSON.stringify(i));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'Meera L3, RM Ravi, born 1990-11-25; Ishan L1, inactive, "31-02-1995 is not a date" named';
  });

  await t.step('imported: every column is on the partner, the RM owns them, the inactive one cannot sign in', async () => {
    const r = await t.eval(async () => {
      await pobImportApply();
      const find = e => pobLive().find(x => String(x.email || '').toLowerCase() === e) || {};
      const m = find('meera.master@example.com'), i = find('ishan.inactive@example.com');
      const mm = pobMemberOf(m) || {}, im = pobMemberOf(i) || {};
      navigate('pob', m.id); await new Promise(z => setTimeout(z, 400));
      const page = document.body.innerText;
      return {
        m: {code: m.partnerCode, arn: m.arn, euin: m.euin, sec: m.secondaryEmail, tag: m.tag, dob: m.dob, reg: m.registrationDate, onb: m.onboardingDate,
          renew: m.renewalDate, valid: m.arnValidFrom, pan: m.pan, mobile: m.mobile, owner: m.assignedTo, city: m.city, state: m.state, pin: m.pincode, country: m.country,
          fam: m.family, nom: m.nominee, gst: m.gst, gstDate: (m.payout || {}).gstDate, sif: m.sifValidity, status: m.operationalStatus, gender: m.gender,
          login: (m.login || {}).status, memberDob: mm.dob, up: mm.parentUserId},
        i: {login: (i.login || {}).status, member: im.status, status: i.operationalStatus, up: im.parentUserId === mm.id},
        page: {details: /Partner Details/i.test(page), dob: /25-11-1990/.test(page), nominee: /Arjun · Spouse · 01-01-1988/.test(page)},
      };
    });
    const m = r.m, bad = [];
    const want = {code: 'FLX-M-01', arn: 'ARN-270604', euin: 'E778899', sec: 'meera.alt@example.com', tag: 'Gold', dob: '1990-11-25', reg: '2024-03-15',
      onb: '2024-04-01', renew: '2027-03-31', valid: '2024-04-10', pan: 'ABCDE1234F', mobile: '9876543210', owner: 'TM-MST-RAVI', city: 'Mumbai', state: 'Maharashtra',
      pin: '400001', country: 'India', gst: '27ABCDE1234F1Z5', gstDate: '2020-07-01', sif: '2026-12-31', status: 'Active', gender: 'Female', login: 'Activated',
      memberDob: '1990-11-25'};
    Object.keys(want).forEach(k => { if(m[k] !== want[k]) bad.push(k + ' = ' + JSON.stringify(m[k]) + ', wanted ' + want[k]); });
    if(!m.fam || m.fam.fatherName !== 'Suresh' || m.fam.fatherDob !== '1960-02-02' || m.fam.spouseName !== 'Arjun' || m.fam.anniversary !== '2015-12-10'
      || m.fam.child1Name !== 'Anya' || m.fam.child1Dob !== '2018-06-05') bad.push('family ' + JSON.stringify(m.fam));
    if(!m.nom || m.nom.name !== 'Arjun' || m.nom.relation !== 'Spouse' || m.nom.phone !== '9876500011' || m.nom.dob !== '1988-01-01') bad.push('nominee ' + JSON.stringify(m.nom));
    if(r.i.login !== 'Suspended' || r.i.member !== 'Inactive' || r.i.status !== 'Inactive' || !r.i.up) bad.push('Ishan ' + JSON.stringify(r.i));
    if(!r.page.details || !r.page.dob || !r.page.nominee) bad.push('page ' + JSON.stringify(r.page));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'codes, ARN-270604, EUIN, dates (day first), address, family, nominee, GST and SIF all stored; Ravi owns Meera; Ishan suspended under Meera; the page shows Partner Details';
  });

  await t.step('importing the same sheet again updates, it does not double', async () => {
    const r = await t.eval(async text => {
      pobOpenImportActive();
      const input = document.getElementById('pobImpFile');
      const dt = new DataTransfer(); dt.items.add(new File([text], 'again.csv', {type: 'text/csv'})); input.files = dt.files;
      await pobImportRead(input);
      const plan = (window._pobImport || []).map(p => !!p.pob);
      await pobImportApply();
      return {plan, count: pobLive().filter(x => /master|inactive/i.test(pjName(x))).length};
    }, sheet);
    if(r.plan.some(x => !x) || r.count !== 2) throw new Error(JSON.stringify(r));
    return 'both rows matched as updates; still 2 partners';
  });

  await t.step('one person at two levels, the lower row reporting to themselves, is one partner with an additional level', async () => {
    const r = await t.eval(async () => {
      const H = POB_MASTER_HEADERS, row = o => H.map(h => o[h] == null ? '' : o[h]);
      const text = [H,
        row({'Partner Code': 'FLX-TW-01', 'Full Name': 'Tara Twolevel', 'Levels': 'L2', 'Email': 'tara.two@example.com', 'Reports To': 'tara.two@example.com', 'Mobile No': '9876500031'}),
        row({'Partner Code': 'FLX-TW-01', 'Full Name': 'Tara Twolevel', 'Levels': 'L3', 'Email': 'Tara.Two@example.com', 'Reports To': 'ravi.master@example.com', 'City': 'Pune'}),
        row({'Full Name': 'Dev Double', 'Levels': 'L1', 'Email': 'dev.double@example.com'}),
        row({'Full Name': 'Dev Double', 'Levels': 'L1', 'Email': 'dev.double@example.com'}),
      ].map(r => r.join(',')).join('\n');
      pobOpenImportActive();
      const input = document.getElementById('pobImpFile');
      const dt = new DataTransfer(); dt.items.add(new File([text], 'two levels.csv', {type: 'text/csv'})); input.files = dt.files;
      await pobImportRead(input);
      const plan = (window._pobImport || []).map(p => ({name: p.x.name, level: p.level, extra: p.x.extra, up: p.staff ? p.staff.id : '', skip: p.skip, why: p.problems.concat(p.warn).join('; ')}));
      const preview = document.getElementById('pobImpPreview').innerText;
      await pobImportApply();
      const tara = pobLive().filter(x => String(x.email || '').toLowerCase() === 'tara.two@example.com');
      const m = tara[0] ? pobMemberOf(tara[0]) || {} : {};
      return {plan, preview: /also L2/.test(preview), records: tara.length, level: m.partnerLevel, up: m.parentUserId,
        extra: tara[0] && (tara[0].payout || {}).extraLevels, city: tara[0] && tara[0].city, mobile: tara[0] && tara[0].mobile};
    });
    const tara = r.plan.filter(x => x.name === 'Tara Twolevel'), dev = r.plan.filter(x => x.name === 'Dev Double');
    const bad = [];
    if(tara.length !== 1 || tara[0].skip || tara[0].level !== 'L3' || tara[0].extra !== 'L2' || tara[0].up !== 'TM-MST-RAVI' || !/2 times/.test(tara[0].why)) bad.push('plan ' + JSON.stringify(tara));
    if(!r.preview) bad.push('the preview does not say "also L2"');
    if(r.records !== 1 || r.level !== 'L3' || r.up !== 'TM-MST-RAVI' || JSON.stringify(r.extra) !== '[2]' || r.city !== 'Pune' || r.mobile !== '9876500031') bad.push('imported ' + JSON.stringify(r));
    if(dev.length !== 2 || !dev[1].skip || !/on the sheet twice/.test(dev[1].why)) bad.push('same level twice ' + JSON.stringify(dev));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'Tara: one partner at L3 (login), also L2, reporting to Ravi, with the mobile from one row and the city from the other; Dev at L1 twice is still a duplicate';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
