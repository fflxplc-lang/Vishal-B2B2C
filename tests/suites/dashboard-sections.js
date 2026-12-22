/* THE DASHBOARD SECTIONS BELOW THE OLD ONES (09-12-2026): Business Opportunities, HR summary, and
   Imports & data health. Asked for: "Each user should see only the data they are authorized to access.
   Higher-level users should be able to view the aggregated data of their mapped teams and hierarchy."
   - a manager (scope team) counts their own and their reportee's clients and people, never an outsider's
   - the outsider (scope own, another branch) counts only their own
   - an administrator counts both
   - outside HR the HR figures are totals only: no names and no list to open
   - the three sections are drawn after "Your day", in that order
   Synthetic data only; nothing here is saved. */
const {suite} = require('../lib/harness');

const AS = `(id, fn) => { const was = currentUser; currentUser = id; try { return fn(); } finally { currentUser = was; } }`;

suite(async t => {
  await t.home();
  let ids = null;

  await t.step('three people and two clients to see', async () => {
    ids = await t.eval(()=>{
      const roles = roleList().filter(x=>x !== ADMIN_ROLE);
      const role = roles[0] || 'Manager';
      const mk = (name, scope, branch, parent) => ({id: uid('TM'), name, role, email: name.replace(/\W/g, '').toLowerCase() + '@example.in',
        status:'Active', scope, branch, parentUserId: parent || '', adminFlags:{}, perms: fullPerms(true), hrAccess:{attendance:1},
        createdAt: new Date().toISOString()});
      const m = mk('ZZ Sec Manager', 'team', 'ZZ North');
      const r = mk('ZZ Sec Reportee', 'own', 'ZZ North', m.id);
      const o = mk('ZZ Sec Outsider', 'own', 'ZZ South');
      DB.team.push(m, r, o);
      const soon = new Date(Date.now() + 3 * 86400000);
      const dob = '1980-' + String(soon.getMonth() + 1).padStart(2, '0') + '-' + String(soon.getDate()).padStart(2, '0');
      const c1 = {id: uid('C'), cmsName:'ZZ Sec Client Mine', rmName: r.id, branch:'ZZ North', dob, pan:'', mobile:'', email:'', createdAt: new Date().toISOString()};
      const c2 = {id: uid('C'), cmsName:'ZZ Sec Client Theirs', rmName: o.id, branch:'ZZ South', dob, pan:'', mobile:'', email:'', createdAt: new Date().toISOString()};
      DB.clients.push(c1, c2);
      const today = hrToday(), at = new Date().toISOString();
      DB.hrAttendance = (DB.hrAttendance || []).concat([
        {id: uid('HA'), userId: r.id, date: today, sessions:[{in: at}]},
        {id: uid('HA'), userId: o.id, date: today, sessions:[{in: at}]}]);
      return {m: m.id, r: r.id, o: o.id, c1: c1.id, c2: c2.id};
    });
    return 'manager with a reportee in ZZ North; an outsider in ZZ South';
  });

  const look = (who) => t.eval((a)=>eval('(' + a.AS + ')')(a.who, ()=>{
    const opps = dashOppsData(), health = dashDataHealthData();
    const tile = (list, k) => list.find(x=>x.k === k).list.map(x=>x.id);
    const people = dashScopedPeople().map(p=>p.id);
    const hrHtml = dashHrHtml('HR');
    const h = dashHrData();
    return {bday: tile(opps, 'bday'), noPan: tile(health.tiles, 'dhNoPan'), people,
      present: h.present.map(x=>x.p.id), staff: h.staff,
      hrNames: ['ZZ Sec Reportee', 'ZZ Sec Outsider', 'ZZ Sec Manager'].filter(n=>hrHtml.indexOf(n) >= 0),
      hrButtons: (hrHtml.match(/<button/g) || []).length};
  }), {AS, who});

  t.section('who counts what');

  await t.step('the manager counts their reportee\'s client and attendance, not the outsider\'s', async () => {
    const r = await look(ids.m);
    if(!r.bday.includes(ids.c1) || r.bday.includes(ids.c2)) throw new Error('birthday tile: ' + JSON.stringify(r.bday));
    if(!r.noPan.includes(ids.c1) || r.noPan.includes(ids.c2)) throw new Error('PAN missing tile: ' + JSON.stringify(r.noPan));
    if(!r.people.includes(ids.r) || r.people.includes(ids.o)) throw new Error('people in scope: ' + JSON.stringify(r.people));
    if(!r.present.includes(ids.r) || r.present.includes(ids.o)) throw new Error('present today: ' + JSON.stringify(r.present));
    return 'reportee in, outsider out — on Business Opportunities, data health and HR';
  });

  await t.step('outside HR the manager sees totals only — no names, nothing to open', async () => {
    const r = await look(ids.m);
    if(r.staff) throw new Error('the manager was treated as HR');
    if(r.hrNames.length) throw new Error('names shown: ' + r.hrNames.join(', '));
    if(r.hrButtons) throw new Error(r.hrButtons + ' HR tiles open a list');
    const none = await t.eval((a)=>eval('(' + a.AS + ')')(a.m, ()=>{ dashHrHtml('HR'); return !dashLists().hrPresent; }), {AS, m: ids.m});
    if(!none) throw new Error('a list of people was left behind for the manager');
    return 'totals only';
  });

  await t.step('the outsider counts only their own', async () => {
    const r = await look(ids.o);
    if(r.bday.includes(ids.c1) || !r.bday.includes(ids.c2)) throw new Error('birthday tile: ' + JSON.stringify(r.bday));
    if(r.noPan.includes(ids.c1)) throw new Error('sees the manager\'s client as PAN missing');
    if(r.people.length !== 1 || r.people[0] !== ids.o) throw new Error('people in scope: ' + JSON.stringify(r.people));
    return 'own client, own attendance';
  });

  await t.step('an administrator counts both, and may open the HR lists', async () => {
    const r = await look(await t.eval(()=>currentUser));
    if(!r.bday.includes(ids.c1) || !r.bday.includes(ids.c2)) throw new Error('birthday tile: ' + JSON.stringify(r.bday));
    if(!r.present.includes(ids.r) || !r.present.includes(ids.o)) throw new Error('present today: ' + JSON.stringify(r.present));
    if(!r.hrButtons) throw new Error('HR tiles do not open');
    return 'both counted; lists open';
  });

  t.section('on the page');

  await t.step('the three sections come after "Your day", in order', async () => {
    const r = await t.eval(async ()=>{
      navigate('dashboard'); await new Promise(z=>setTimeout(z, 600));
      return [...document.querySelectorAll('#content .md-sec-head h2')].map(h=>h.textContent.trim());
    });
    const want = ['Business Opportunities', 'HR summary', 'Imports & data health'];
    const at = want.map(x=>r.indexOf(x));
    if(at.some(i=>i < 0)) throw new Error('missing: ' + want.filter((x, i)=>at[i] < 0).join(', ') + ' in ' + r.join(' | '));
    const day = r.indexOf('Your day');
    if(!(at[0] < at[1] && at[1] < at[2]) || (day >= 0 && at[0] < day)) throw new Error('order: ' + r.join(' | '));
    return r.join(' → ');
  });

  await t.step('a tile opens its list of clients', async () => {
    const r = await t.eval(async (a)=>{
      navigate('dashboard'); await new Promise(z=>setTimeout(z, 400));
      document.querySelector('#dashOpps [data-opp="bday"]').click();
      await new Promise(z=>setTimeout(z, 200));
      const txt = (document.getElementById('oppTable') || {}).textContent || '';
      closeModal();
      return txt.indexOf('ZZ Sec Client Mine') >= 0 && txt.indexOf('ZZ Sec Client Theirs') >= 0;
    }, {});
    if(!r) throw new Error('the birthday list did not show the clients');
    return 'birthday list opened';
  });

  await t.step('the platform imports list is not on the dashboard', async () => {
    const r = await t.eval(async ()=>{ navigate('dashboard'); await new Promise(z=>setTimeout(z, 400));
      return {reg: !!dashWidget('imports'), page: /Latest platform imports/.test(document.getElementById('content').textContent)}; });
    if(r.reg || r.page) throw new Error('still there: ' + JSON.stringify(r));
    return 'gone';
  });
});
