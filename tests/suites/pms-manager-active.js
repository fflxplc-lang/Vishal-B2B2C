/* PMS LIST (04-12-2026): Reporting Manager in place of the owner; an ID that
   shares a sign-in is under its level, not "No login yet"; several partners
   made inactive and active again at once. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('three partners: one with a sign-in, one sharing it at L2, one with none', async () => {
    await t.eval(async () => {
      window.alert = () => {}; window.confirm = () => true;
      const now = new Date().toISOString();
      DB.team.push({id: 'TM-PM-RAJ', name: 'Raj Manager', email: 'raj.mgr@example.com', role: 'Relationship Manager', status: 'Active', scope: 'team', perms: {}, adminFlags: {}, createdAt: now});
      const mk = (id, code, extra) => { const r = Object.assign({id, partnerId: 'PMS-' + id, firstName: 'Pm', lastName: code, partnerCode: code, role: 'Sherpa', assignedTo: currentUser,
        createdAt: now, payments: [], tasks: [], login: {status: 'Activated', userId: 'x', boss: true}}, extra || {}); initState('POB', r); r.pobStage = 'active'; pobRecords().push(r); return r; };
      mk('POB-PM-1', 'FA2001');
      mk('POB-PM-2', 'FA2002', {sharedLoginOf: 'TM-PM-ONE', sharedLevel: 'L2'});
      mk('POB-PM-3', 'FA2003', {assignedTo: 'TM-PM-RAJ', login: null});
      DB.team.push({id: 'TM-PM-ONE', name: 'Pm One', email: 'pm.one@example.com', role: 'Sherpa', status: 'Active', scope: 'own', perms: {}, adminFlags: {},
        partnerPobId: 'POB-PM-1', partnerLevel: 'L3', parentUserId: 'TM-PM-RAJ', managerIds: ['TM-PM-RAJ'], createdAt: now});
      await save('team'); await save('pjOnboarding');
    });
    return 'FA2001 (L3, sign-in, under Raj), FA2002 (shares it, L2), FA2003 (no sign-in, RM Raj)';
  });

  await t.step('the list shows the Reporting Manager, and the shared ID under L2, not "No login yet"', async () => {
    const r = await t.eval(async () => {
      const read = async role => { window._pobRole = role; window._pobTab = 'partners'; navigate('pob'); await new Promise(z => setTimeout(z, 300));
        const head = [...document.querySelectorAll('#pobTable thead th')].map(x => x.textContent.trim());
        const rows = {}; [...document.querySelectorAll('#pobTable tbody tr')].forEach(tr => { const code = (tr.cells[2] || {}).textContent; if(/FA200/.test(code || '')) rows[code.trim()] = tr.cells[7].textContent.trim(); });
        return {head, rows}; };
      const all = await read(''), none = await read('—'), l2 = await read('L2');
      window._pobRole = '';
      return {head: all.head, managers: all.rows, none: Object.keys(none.rows).sort(), l2: Object.keys(l2.rows).sort()};
    });
    const bad = [];
    if(!r.head.includes('Reporting Manager') || r.head.includes('Owner') || !r.head.includes('Status') || r.head.includes('Stage')) bad.push('head ' + r.head);
    if(r.managers.FA2001 !== 'Raj Manager' || r.managers.FA2002 !== 'Raj Manager' || r.managers.FA2003 !== 'Raj Manager') bad.push('managers ' + JSON.stringify(r.managers));
    if(r.none.join() !== 'FA2003' || r.l2.join() !== 'FA2002') bad.push('filters ' + JSON.stringify([r.none, r.l2]));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'Reporting Manager: Raj for all three (own sign-in, shared, RM); No login yet: FA2003 only; L2: FA2002';
  });

  await t.step('four statuses, set in bulk or on the partner, never touch the sign-in (07-12-2026)', async () => {
    const r = await t.eval(async () => {
      const g = id => pobRecords().find(x => x.id === id), one = () => DB.team.find(x => x.id === 'TM-PM-ONE');
      bulkSelection.POB = new Set(['POB-PM-1', 'POB-PM-2']);
      navigate('pob'); await new Promise(z => setTimeout(z, 200));
      const buttons = [...document.querySelectorAll('#pobActiveBar button')].map(b => b.textContent.trim());
      await pobBulkSetStatus('Demap');
      const badge = id => { const tr = [...document.querySelectorAll('#pobTable tbody tr')].find(tr => tr.innerText.includes(g(id).partnerCode)); return tr ? tr.cells[tr.cells.length - 1].innerText.trim() : ''; };
      const demap = {p1: [g('POB-PM-1').operationalStatus, g('POB-PM-1').login.status, one().status], p2: [g('POB-PM-2').operationalStatus, g('POB-PM-2').login.status], badge: badge('POB-PM-1')};
      bulkSelection.POB = new Set(['POB-PM-2']);
      await pobBulkSetStatus('Dormant');
      bulkSelection.POB = new Set(['POB-PM-1']);
      await pobBulkSetStatus('Inactive');
      const mixed = [badge('POB-PM-1'), badge('POB-PM-2'), g('POB-PM-1').login.status, one().status];
      /* A suspended sign-in does not make the partner Inactive. */
      g('POB-PM-2').login.status = 'Suspended'; await pobSetStatus('POB-PM-2', 'Active');
      const suspended = [pobStatusOf(g('POB-PM-2')), g('POB-PM-2').login.status];
      navigate('pob', 'POB-PM-1'); await new Promise(z => setTimeout(z, 300));
      const sel = document.getElementById('pobStatusSel');
      const opts = sel ? [...sel.options].map(o => o.value) : [];
      sel.value = 'Active'; sel.dispatchEvent(new Event('change')); await new Promise(z => setTimeout(z, 300));
      const back = [g('POB-PM-1').operationalStatus, g('POB-PM-1').login.status, (g('POB-PM-1').statusHistory || []).length];
      g('POB-PM-2').login.status = 'Activated'; navigate('pob');
      return {buttons, demap, mixed, suspended, opts, back};
    });
    const bad = [];
    if(r.buttons.join() !== 'Active,Inactive,Demap,Dormant') bad.push('bar ' + r.buttons);
    if(r.demap.p1.join() !== 'Demap,Activated,Active' || r.demap.p2.join() !== 'Demap,Activated' || r.demap.badge !== 'Demap') bad.push('demap ' + JSON.stringify(r.demap));
    if(r.mixed.join() !== 'Inactive,Dormant,Activated,Active') bad.push('mixed ' + r.mixed);
    if(r.suspended.join() !== 'Active,Suspended') bad.push('suspended ' + r.suspended);
    if(r.opts.join() !== 'Active,Inactive,Demap,Dormant') bad.push('select ' + r.opts);
    if(r.back[0] !== 'Active' || r.back[1] !== 'Activated' || r.back[2] < 3) bad.push('back ' + r.back);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'Demap, Dormant, Inactive and Active set in bulk and on the partner page; sign-ins stayed Activated; a suspended sign-in left the status Active';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
