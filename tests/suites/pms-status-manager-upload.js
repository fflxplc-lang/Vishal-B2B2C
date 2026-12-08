/* PMS BULK UPLOAD OF STATUS AND REPORTING MANAGER (03-12-2026).

   One sheet changes many partners' Status (Active / Inactive / Demap / Dormant) and Reporting
   Manager at once. The template lists every partner as they are now; a blank
   cell changes nothing. The same person, an unknown manager or a circle is
   skipped with the reason; the rest go in. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('partners and managers to work with', async () => {
    await t.eval(async () => {
      window.alert = () => {}; window.confirm = () => true;
      const now = new Date().toISOString();
      const tm = (id, name, email, extra) => DB.team.push(Object.assign({id, name, email, role: 'Relationship Manager', status: 'Active', scope: 'team', perms: {}, adminFlags: {}, createdAt: now}, extra || {}));
      tm('TM-SM-RAJ', 'Raj Sm', 'raj.sm@example.com'); tm('TM-SM-NEHA', 'Neha Sm', 'neha.sm@example.com');
      const mk = (id, code, extra) => { const r = Object.assign({id, partnerId: 'PMS-' + id, firstName: 'Sm', lastName: code, email: code.toLowerCase() + '@example.com', partnerCode: code, role: 'Sherpa',
        assignedTo: 'TM-SM-RAJ', createdAt: now, payments: [], tasks: [], login: {status: 'Activated', userId: 'x', boss: true}}, extra || {}); initState('POB', r); r.pobStage = 'active'; pobRecords().push(r); return r; };
      mk('POB-SM-1', 'SM3001'); mk('POB-SM-2', 'SM3002'); mk('POB-SM-3', 'SM3003', {login: null}); mk('POB-SM-4', 'SM3004');
      tm('TM-SM-1', 'Sm SM3001', 'sm3001@example.com', {role: 'Sherpa', scope: 'own', partnerPobId: 'POB-SM-1', partnerLevel: 'L3', parentUserId: 'TM-SM-RAJ', managerIds: ['TM-SM-RAJ']});
      tm('TM-SM-2', 'Sm SM3002', 'sm3002@example.com', {role: 'Sherpa', scope: 'own', partnerPobId: 'POB-SM-2', partnerLevel: 'L2', parentUserId: 'TM-SM-1', managerIds: ['TM-SM-1']});
      tm('TM-SM-4', 'Sm SM3004', 'sm3004@example.com', {role: 'Sherpa', scope: 'own', partnerPobId: 'POB-SM-4', partnerLevel: 'L1', parentUserId: 'TM-SM-RAJ', managerIds: ['TM-SM-RAJ']});
      await save('team'); await save('pjOnboarding');
    });
    return 'SM3001 (under Raj) ← SM3002; SM3003 with no sign-in; SM3004';
  });

  await t.step('the template lists every partner with status and reporting manager now', async () => {
    const r = await t.eval(async () => {
      let text = '';
      const orig = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = b => { b.text().then(x => { text = x; }); return 'about:blank'; }; HTMLAnchorElement.prototype.click = () => {};
      pobSmTemplate(); URL.createObjectURL = orig; HTMLAnchorElement.prototype.click = click;
      await new Promise(z => setTimeout(z, 100));
      const lines = text.replace(/^﻿/, '').split('\n');
      return {head: lines[0], row: lines.find(l => /^SM3002,/.test(l)) || ''};
    });
    if(!/Partner Code,Full Name,Email,Mobile,Status,Reporting Manager/.test(r.head) || !/Active,sm3001@example.com/.test(r.row)) throw new Error(JSON.stringify(r));
    return r.row;
  });

  await t.step('one upload: status and manager changed, bad rows skipped with the reason', async () => {
    const r = await t.eval(async () => {
      const text = [POB_SM_HEADERS.slice(0, 6),
        ['SM3001', '', '', '', 'Inactive', 'neha.sm@example.com'],   // both change
        ['SM3002', '', '', '', '', 'SM3004'],                        // manager by partner code
        ['SM3003', '', '', '', 'dormant', 'Neha Sm'],                // no sign-in: RM by name
        ['SM3004', '', '', '', 'Active', 'SM3002'],                  // SM3002 is now under SM3004 → a circle
        ['SM9999', '', '', '', 'Active', ''],                        // unknown partner
      ].map(x => x.join(',')).join('\n');
      pobOpenStatusUpload();
      const input = document.getElementById('pobSmFile');
      const dt = new DataTransfer(); dt.items.add(new File([text], 'sm.csv', {type: 'text/csv'})); input.files = dt.files;
      await pobSmRead(input);
      const plan = window._pobSm.map(p => ({code: p.r ? p.r.partnerCode : p.x.current, skip: p.skip, why: p.problems.join('; ')}));
      const btn = document.getElementById('pobSmGo').textContent;
      await pobSmApply();
      const g = id => pobRecords().find(x => x.id === id), m = id => DB.team.find(x => x.id === id);
      return {plan, btn,
        one: [pobStatusOf(g('POB-SM-1')), g('POB-SM-1').login.status, m('TM-SM-1').status, m('TM-SM-1').parentUserId],
        two: m('TM-SM-2').parentUserId, three: [pobStatusOf(g('POB-SM-3')), g('POB-SM-3').assignedTo, pobManagerOf(g('POB-SM-3'))],
        four: m('TM-SM-4').parentUserId};
    });
    const bad = [], by = {}; r.plan.forEach(p => { by[p.code || '?'] = p; });
    if(r.plan.length !== 5) bad.push('rows ' + r.plan.length);
    if(by.SM3001.skip || by.SM3002.skip || by.SM3003.skip) bad.push('good rows skipped ' + JSON.stringify(r.plan));
    if(!r.plan.some(p => p.code === 'SM3004' && p.skip && /circle/.test(p.why))) bad.push('circle ' + JSON.stringify(r.plan));
    if(!r.plan.some(p => p.skip && /no partner found/.test(p.why))) bad.push('unknown');
    if(JSON.stringify(r.one) !== JSON.stringify(['Inactive', 'Activated', 'Active', 'TM-SM-NEHA'])) bad.push('SM3001 ' + JSON.stringify(r.one));
    if(r.two !== 'TM-SM-4') bad.push('SM3002 ' + r.two);
    if(JSON.stringify(r.three) !== JSON.stringify(['Dormant', 'TM-SM-NEHA', 'TM-SM-NEHA'])) bad.push('SM3003 ' + JSON.stringify(r.three));
    if(r.four !== 'TM-SM-RAJ') bad.push('SM3004 changed ' + r.four);
    if(bad.length) throw new Error(bad.join(' | '));
    return r.btn + '; SM3001 Inactive under Neha (sign-in untouched); SM3003 Dormant; SM3002 under SM3004; SM3003 RM Neha; the circle and the unknown partner skipped';
  });

  await t.step('a partner cannot be put under themselves; an unknown status is refused; blank cells change nothing', async () => {
    const r = await t.eval(async () => {
      const self = pobSmPlan([{current: 'SM3004', status: '', manager: 'sm3004@example.com'}])[0].problems.join('; ');
      const status = pobSmPlan([{current: 'SM3004', status: 'Maybe', manager: ''}])[0].problems.join('; ');
      const blank = pobSmPlan([{current: 'SM3004', status: '', manager: ''}])[0];
      return {self, status, blank: blank.skip && !blank.problems.length};
    });
    if(!/themselves|own sign-in/.test(r.self) || !/not Active, Inactive, Demap or Dormant/.test(r.status) || !r.blank) throw new Error(JSON.stringify(r));
    return r.self + ' · ' + r.status + ' · blank cells change nothing';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
