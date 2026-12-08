/* USERS & ACCESS IN TWO LISTS (04-12-2026).

   Company Employees and Partners are separate tabs. The employee list shows
   role and designation, department, who they report to, what they see, their
   access, two-factor and status. A partner row shows level, partner code,
   reports to and their team; opening the team lists its RMs and Operations
   staff as a tree under the partner, and an administrator can add to it. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('an employee, two partners, and one partner’s team of three', async () => {
    await t.eval(async () => {
      window.alert = () => {}; window.confirm = () => true;
      const now = new Date().toISOString(), base = {status: 'Active', perms: {}, adminFlags: {}, createdAt: now, scope: 'own'};
      const m = o => DB.team.push(Object.assign({}, base, o));
      m({id: 'TM-UA-EMP', name: 'Ua Emma Employee', email: 'ua-emp@example.com', role: 'Relationship Manager', designation: 'Senior RM', parentUserId: currentUser});
      const mk = (id, code) => { const r = {id, partnerId: 'PMS-' + id, firstName: 'Ua', lastName: code, partnerCode: code, assignedTo: currentUser, createdAt: now, payments: [], tasks: []};
        initState('POB', r); r.pobStage = 'active'; pobRecords().push(r); };
      mk('POB-UA-A', 'FLX-UAA'); mk('POB-UA-B', 'FLX-UAB');
      m({id: 'TM-UA-PA', name: 'Ua Asha Partner', email: 'ua-pa@example.com', role: 'Monks', partnerPobId: 'POB-UA-A', partnerLevel: 'L5', parentUserId: currentUser});
      m({id: 'TM-UA-PB', name: 'Ua Bala Partner', email: 'ua-pb@example.com', role: 'Monks', partnerPobId: 'POB-UA-B', partnerLevel: 'L5', parentUserId: currentUser});
      m({id: 'TM-UA-S1', name: 'Ua Anil Ops', email: 'ua-a2@example.com', role: 'Operations', partnerStaffRole: 'ops', partnerTeamOf: 'TM-UA-PA', parentUserId: 'TM-UA-PA'});
      m({id: 'TM-UA-S2', name: 'Ua Arun Rm', email: 'ua-a1@example.com', role: 'Relationship Manager', partnerStaffRole: 'rm', partnerTeamOf: 'TM-UA-PA', parentUserId: 'TM-UA-PA'});
      m({id: 'TM-UA-S3', name: 'Ua Ajay Junior', email: 'ua-a3@example.com', role: 'Relationship Manager', partnerStaffRole: 'rm', partnerTeamOf: 'TM-UA-PA', parentUserId: 'TM-UA-S2'});
      await save('team'); await save('pjOnboarding');
    });
    return 'Emma (employee); Asha and Bala (partners, L5); Anil, Arun and Ajay (under Arun) in Asha’s team';
  });

  await t.step('Company Employees: only the firm’s people, with department, reports to and status', async () => {
    const r = await t.eval(async () => {
      window._um = null; openSetupScreen('usermanagement'); await new Promise(z => setTimeout(z, 300));
      const tabs = [...document.querySelectorAll('#umTabs .tab')].map(x => x.textContent.replace(/\s+/g, ' ').trim());
      const head = [...document.querySelectorAll('#umTable thead th')].map(x => x.textContent.replace(/[↕▲▼]/g, '').trim()).filter(Boolean);
      const names = [...document.querySelectorAll('#umTable tbody tr[data-um]')].map(x => x.getAttribute('data-um'));
      const emma = document.querySelector('#umTable tr[data-um="TM-UA-EMP"]');
      return {tabs, head, names, emma: emma ? emma.innerText.replace(/\s+/g, ' ') : ''};
    });
    const bad = [];
    if(!/Company Employees/.test(r.tabs[0]) || !/Partners\s*2 · 3 in teams/.test(r.tabs[1])) bad.push('tabs ' + r.tabs);
    if(['Name', 'Role & Designation', 'Department', 'Reports To', 'Sees', 'Access', 'Capabilities', 'Two-Factor', 'Status'].some(h => !r.head.includes(h))) bad.push('head ' + r.head);
    if(!r.names.includes('TM-UA-EMP') || r.names.some(id => /TM-UA-(P|S)/.test(id))) bad.push('names ' + r.names);
    if(!/Senior RM/.test(r.emma) || !/Active/.test(r.emma)) bad.push('emma ' + r.emma);
    if(bad.length) throw new Error(bad.join(' | '));
    await t.page.screenshot({path: require('path').join(process.env.SHOT_DIR || '/tmp', 'ua-employees.png')}).catch(() => {});
    return r.tabs.join(' | ') + ' — ' + r.head.join(', ');
  });

  await t.step('Partners: level, code and team; the team opens as a tree under the partner', async () => {
    const r = await t.eval(async () => {
      umSetTab('partners'); await new Promise(z => setTimeout(z, 200));
      const rows = [...document.querySelectorAll('#umTable tbody tr[data-um]')].map(x => x.getAttribute('data-um'));
      const asha = document.querySelector('#umTable tr[data-um="TM-UA-PA"]').innerText.replace(/\s+/g, ' ');
      const closed = !document.querySelector('.um-team-row');
      umToggleTeam('TM-UA-PA'); await new Promise(z => setTimeout(z, 200));
      const panel = document.querySelector('.um-team-row[data-umteamof="TM-UA-PA"]');
      const cards = [...panel.querySelectorAll('.um-tcard')].map(c => ({id: c.getAttribute('data-um'), indent: parseInt(c.style.marginLeft) || 0}));
      return {rows, asha, closed, text: panel.innerText.replace(/\s+/g, ' '), cards, add: !!panel.querySelector('button.primary')};
    });
    const bad = [];
    if(r.rows.join() !== 'TM-UA-PA,TM-UA-PB') bad.push('rows ' + r.rows);
    if(!/Monks \(L5\)/.test(r.asha) || !/FLX-UAA/.test(r.asha) || !/3 members/.test(r.asha) || !/Deactivate/.test(r.asha) || !/Edit access/.test(r.asha)) bad.push('asha ' + r.asha);
    if(!r.closed) bad.push('team open before clicking');
    if(!/Ua Asha Partner’s team/.test(r.text) || !/3 members, 3 active/.test(r.text) || !r.add) bad.push('panel ' + r.text);
    const ind = {}; r.cards.forEach(c => { ind[c.id] = c.indent; });
    if(r.cards.length !== 3 || ind['TM-UA-S3'] <= ind['TM-UA-S2'] || ind['TM-UA-S1'] !== ind['TM-UA-S2']) bad.push('tree ' + JSON.stringify(r.cards));
    if(bad.length) throw new Error(bad.join(' | '));
    await t.page.screenshot({path: require('path').join(process.env.SHOT_DIR || '/tmp', 'ua-partners.png'), fullPage: false}).catch(() => {});
    return 'Asha: Monks (L5), FLX-UAA, 3 members; team: Anil and Arun under Asha, Ajay under Arun';
  });

  await t.step('searching a team member shows their partner with the team open', async () => {
    const r = await t.eval(async () => {
      window._um.open = {}; umSet('q', 'ajay'); await new Promise(z => setTimeout(z, 200));
      const rows = [...document.querySelectorAll('#umTable tbody tr[data-um]')].map(x => x.getAttribute('data-um'));
      const open = !!document.querySelector('.um-team-row[data-umteamof="TM-UA-PA"]');
      umClear();
      return {rows, open};
    });
    if(r.rows.join() !== 'TM-UA-PA' || !r.open) throw new Error(JSON.stringify(r));
    return '“ajay” → Asha, team open';
  });

  await t.step('an administrator adds a team member to the partner’s team', async () => {
    const r = await t.eval(async () => {
      ptOpenFormFor('TM-UA-PB');
      const ups = [...document.querySelectorAll('#ptUp option')].map(o => o.value);
      document.getElementById('f_ptName').value = 'Ua Bina Rm';
      document.getElementById('f_ptEmail').value = 'ua-bina@example.com';
      await ptSave('');
      const b = DB.team.find(x => x.email === 'ua-bina@example.com');
      return {ups, team: b && b.partnerTeamOf, up: b && b.parentUserId, cleared: !window._ptBossId};
    });
    if(r.ups[0] !== 'TM-UA-PB' || r.team !== 'TM-UA-PB' || r.up !== 'TM-UA-PB' || !r.cleared) throw new Error(JSON.stringify(r));
    return 'Bina added to Bala’s team, reporting to Bala';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
