/* DASHBOARD — RM-WISE, BM-WISE, PERIODS, MoM / YoY AND EXITS (04-12-2026).

   RM-wise is the RM's own clients and activity; BM-wise is the BM and
   everyone reporting up to them, however deep — never another team. Monthly,
   quarterly, yearly or a custom range drives the performance tables, which
   compare it with the period before and the same dates a year back. People
   who leave are recorded, reported month by month, by BM, manager and
   branch, and their performance stays in the reports. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const read = `() => { const o = {}; document.querySelectorAll('#dpTable tr[data-dpk]').forEach(tr => { o[tr.getAttribute('data-dpk')] = [...tr.cells].map(c => c.innerText.replace(/\\s+/g, ' ').trim()); }); return o; }`;

  await t.step('a BM with two RMs (one with a junior), and an RM under somebody else; clients this month, last month and a year ago', async () => {
    await t.eval(async () => {
      window.alert = () => {}; window.confirm = () => true;
      const now = new Date(), iso = d => d.toISOString();
      const thisMonth = iso(new Date(now.getFullYear(), now.getMonth(), 1, 12));
      const lastMonth = iso(new Date(now.getFullYear(), now.getMonth() - 1, 1, 12));
      const lastYear = iso(new Date(now.getFullYear() - 1, now.getMonth(), 1, 12));
      const m = (id, name, up, branch) => DB.team.push({id, name, email: id.toLowerCase() + '@example.com', role: 'Relationship Manager', status: 'Active', scope: 'own', perms: {}, adminFlags: {},
        parentUserId: up, managerIds: up ? [up] : [], branch: branch || 'Indore', createdAt: lastYear, joinedAt: lastYear});
      m('TM-DP-BM', 'Dp Bm', currentUser); m('TM-DP-R1', 'Dp Rm One', 'TM-DP-BM'); m('TM-DP-R2', 'Dp Rm Two', 'TM-DP-BM'); m('TM-DP-J', 'Dp Junior', 'TM-DP-R2');
      m('TM-DP-OTH', 'Dp Other Bm', currentUser, 'Bhopal'); m('TM-DP-R3', 'Dp Rm Three', 'TM-DP-OTH', 'Bhopal');
      let n = 0;
      const c = (rm, at) => DB.clients.push({id: 'CL-DP-' + (++n), cmsName: 'Dp Client ' + n, rmName: rm, branch: 'Indore', createdAt: at});
      c('TM-DP-R1', thisMonth); c('TM-DP-R1', thisMonth); c('TM-DP-R1', lastMonth);
      c('TM-DP-R2', thisMonth); c('TM-DP-J', thisMonth); c('TM-DP-J', lastYear);
      c('TM-DP-R3', thisMonth); c('TM-DP-R3', thisMonth); c('TM-DP-R3', thisMonth);
      DB.tasks.push({id: 'TK-DP-1', title: 'Dp task', assignTo: 'TM-DP-R1', overallStatus: 'Completed', dueDate: thisMonth.slice(0, 10), completedAt: thisMonth, createdAt: thisMonth});
      await save('team'); await save('clients'); await save('tasks');
      window._dashView = ''; window._dashPerson = ''; window._dashPer = null;
      navigate('dashboard'); await new Promise(z => setTimeout(z, 300));
    });
    return 'BM: Rm One (3 clients: 2 this month, 1 last), Rm Two (1), Junior under Rm Two (1 now, 1 a year ago); Rm Three under another BM (3)';
  });

  await t.step('RM-wise: Rm One’s own clients only — the cards and the period table follow', async () => {
    const r = await t.eval(async (read) => {
      dpSetView('rm'); dpSetPerson('TM-DP-R1'); await new Promise(z => setTimeout(z, 200));
      const k = eval('(' + read + ')')();
      const says = document.getElementById('dpSays').innerText;
      const clientsCard = mdClients().filter(c => /^CL-DP-/.test(c.id)).length;
      return {k, says, clientsCard, bar: !!document.getElementById('dpBar')};
    }, read);
    if(!r.bar || !/RM-wise/.test(r.says) || r.clientsCard !== 3) throw new Error(JSON.stringify(r));
    if(r.k.clients[1] !== '2' || r.k.clients[2] !== '1' || !/\+100%/.test(r.k.clients[3])) throw new Error('new clients ' + JSON.stringify(r.k.clients));
    if(r.k.tasksDone[1] !== '1') throw new Error('tasks ' + JSON.stringify(r.k.tasksDone));
    return 'cards read 3 clients; new clients 2 this month vs 1 last (+100%); 1 task done';
  });

  await t.step('BM-wise: the BM, both RMs and the junior under Rm Two — never Rm Three', async () => {
    const r = await t.eval(async (read) => {
      dpSetView('bm'); dpSetPerson('TM-DP-BM'); await new Promise(z => setTimeout(z, 200));
      const k = eval('(' + read + ')')();
      const ids = mdClients().filter(c => /^CL-DP-/.test(c.id)).map(c => c.rmName);
      window._dpBy = 'rm'; render(); await new Promise(z => setTimeout(z, 100));
      const rows = [...document.querySelectorAll('#dpCompareTable tr[data-dpunit]')].map(tr => tr.getAttribute('data-dpunit'));
      return {k, r3: ids.includes('TM-DP-R3'), n: ids.length, rows, yoy: k.clients[4]};
    }, read);
    if(r.r3 || r.n !== 6) throw new Error('clients ' + JSON.stringify(r));
    if(r.k.clients[1] !== '4' || r.yoy !== '1') throw new Error('new clients ' + JSON.stringify(r.k.clients));
    if(r.rows.includes('TM-DP-R3') || !r.rows.includes('TM-DP-J')) throw new Error('RM-wise rows ' + r.rows);
    return '6 clients in the hierarchy; 4 new this month, 1 the same month last year; Rm Three nowhere';
  });

  await t.step('periods: last month, a quarter, the year and a custom range all redraw the table', async () => {
    const r = await t.eval(async (read) => {
      const R = eval('(' + read + ')');
      const now = new Date(), lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      dpSetPer('month', lm.getFullYear() + '-' + String(lm.getMonth() + 1).padStart(2, '0')); await new Promise(z => setTimeout(z, 100));
      const last = R().clients[1];
      dpSetPer('kind', 'year'); await new Promise(z => setTimeout(z, 100));
      const year = R().clients[1], yearLabel = document.querySelector('#dpPerf h2').innerText;
      dpSetPer('kind', 'quarter'); await new Promise(z => setTimeout(z, 100));
      const q = !!document.getElementById('dpQuarter');
      dpSetPer('kind', 'custom'); dpSetPer('from', lm.toISOString().slice(0, 10)); dpSetPer('to', now.toISOString().slice(0, 10)); await new Promise(z => setTimeout(z, 100));
      const custom = R().clients[1];
      dpSetPer('kind', 'month'); window._dashPer = null; render();
      return {last, year, yearLabel, q, custom};
    }, read);
    if(r.last !== '1' || Number(r.year) < 5 || !/Year/.test(r.yearLabel) || !r.q || r.custom !== '5') throw new Error(JSON.stringify(r));
    return 'last month 1; ' + r.yearLabel + ' ' + r.year + '; custom range 5';
  });

  await t.step('exits: the junior is deactivated and Rm Three removed — both reported, their clients still counted', async () => {
    const r = await t.eval(async (read) => {
      await toggleMemberStatus('TM-DP-J');
      await umDeleteMembers(['TM-DP-R3']);
      dpSetView(''); navigate('dashboard'); await new Promise(z => setTimeout(z, 300));
      const box = document.getElementById('dpAttrition');
      const text = box ? box.innerText.replace(/\s+/g, ' ') : '';
      window._dpExitAll = true; render(); await new Promise(z => setTimeout(z, 100));
      const leavers = [...document.querySelectorAll('#dpLeavers tbody tr')].map(tr => tr.innerText.replace(/\s+/g, ' '));
      window._dpExitAll = false;
      dpSetView('bm'); dpSetPerson('TM-DP-BM'); await new Promise(z => setTimeout(z, 200));
      const kept = eval('(' + read + ')')().clients[1];
      const log = (DB.config.teamExits || []).filter(e => /TM-DP-/.test(e.id)).map(e => e.id + ':' + e.how);
      dpSetView('rm'); dpSetPerson('TM-DP-R3'); await new Promise(z => setTimeout(z, 200));
      const gone = {person: (dpView() || {}).person ? dpView().person.name : '', clients: eval('(' + read + ')')().clients[1]};
      dpSetView('');
      return {text, leavers, kept, log, gone};
    }, read);
    const bad = [];
    if(!/Left in/.test(r.text) || !/Attrition in the period/.test(r.text)) bad.push('section ' + r.text.slice(0, 200));
    if(!r.leavers.some(l => /Dp Junior/.test(l) && /Deactivated/.test(l)) || !r.leavers.some(l => /Dp Rm Three/.test(l) && /Removed/.test(l))) bad.push('leavers ' + JSON.stringify(r.leavers));
    if(r.kept !== '4') bad.push('BM still counts the junior: ' + r.kept);
    if(r.log.join() !== 'TM-DP-J:Deactivated,TM-DP-R3:Removed') bad.push('log ' + r.log);
    if(r.gone.person !== 'Dp Rm Three' || r.gone.clients !== '3') bad.push('removed RM ' + JSON.stringify(r.gone));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'both in the exit list (Deactivated, Removed); BM still counts 4 new clients; Rm Three, removed, still picked RM-wise with 3';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
