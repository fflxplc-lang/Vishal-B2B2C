/* CHANGES OF 08-12-2026. Synthetic data only.
   1. "Additional Investment" beside Purchase as a transaction type — also on a list saved before it existed,
      and counted as lumpsum.
   2. Clone a whole DST: Create DST filled with the task and its sub-tasks; the original untouched.
   3. A DBT entry makes a DST with a sub-task on the EXECUTION date (server-side), so it shows in the DJT
      that day; it follows the execution date, completes with the entry, and is cancelled when declined.
   4. Anybody may block a slot on a colleague's DWT; the colleague is told (bell + email); the blocker is
      taken from the signed-in account; the blocker can remove it again.
   5. Market Data: Indian Indices, Global Markets, Commodities, Currency and Bond Yields — commodities and
      currency apart — each price with its freshness.
   6. A delete waiting for approval hides the record from every screen at once (not in the Recycle Bin, not
      restorable, not purged); rejected → back as it was; approved → Recycle Bin. The server lets only the
      person whose request is waiting mark the record. */
const http = require('http');
const {suite} = require('../lib/harness');

const BASE = Number(process.env.BOSS_PORT || 3000);
const FEED_PORT = BASE + 317;
const AGE = {'^NSEI': 0, 'GC=F': 10, '^FTSE': 300};      // minutes old: live, delayed, last price
function chart(symbol){
  const now = Date.now(), age = AGE[symbol] || 0, t = [], c = [];
  for(let i = 20; i >= 0; i--){ t.push(Math.floor((now - age * 60000 - i * 300000) / 1000)); c.push(100 + (i % 5)); }
  const last = symbol === 'INR=X' ? 92.53 : 101;
  return {chart:{result:[{meta:{symbol, currency:'USD', regularMarketPrice:last, previousClose:100, regularMarketTime:Math.floor((now - age * 60000) / 1000)},
    timestamp:t, indicators:{quote:[{close:c}]}}], error:null}};
}
const feed = http.createServer((req, res) => {
  const m = new URL(req.url, 'http://x').pathname.match(/^\/v8\/finance\/chart\/(.+)$/);
  res.setHeader('Content-Type', 'application/json');
  if(!m){ res.statusCode = 404; return res.end('{}'); }
  res.end(JSON.stringify(chart(decodeURIComponent(m[1]))));
});

suite(async t => {
  await new Promise(r => feed.listen(FEED_PORT, '127.0.0.1', r));
  try {
  await t.home();
  const base = t.base;

  /* ------------------------------------------------------------------ 1 */
  t.section('1 · Additional Investment');
  await t.step('offered right after Purchase — also on a Transaction Types list saved before it existed', async () => {
    const r = await t.eval(async () => {
      const fresh = cfgLabels('business.transactionTypes');
      DB.settings['business.transactionTypes'] = {value: ['Purchase', 'SIP', 'Redemption', 'Other'].map(l=>listItem(l))};
      const saved = cfgLabels('business.transactionTypes');
      DB.settings['business.transactionTypes'] = {value: ['Purchase', 'SIP'].map(l=>listItem(l)).concat([listItem('Additional Investment', {isArchived: true})])};
      const archived = cfgLabels('business.transactionTypes');
      delete DB.settings['business.transactionTypes'];
      return {fresh, saved, archived, lump: isLumpsumTxnType('Additional Investment'), sip: isLumpsumTxnType('SIP'),
        form: !!BUSINESS_FIELDS.find(f=>f.k === 'transactionType' && f.optsKey === 'business.transactionTypes')};
    });
    if(r.fresh[0] !== 'Purchase' || r.fresh[1] !== 'Additional Investment') throw new Error('default: ' + r.fresh);
    if(r.saved.join(',') !== 'Purchase,Additional Investment,SIP,Redemption,Other') throw new Error('saved list: ' + r.saved);
    if(r.archived.includes('Additional Investment')) throw new Error('an archived Additional Investment came back');
    if(!r.lump || r.sip || !r.form) throw new Error(JSON.stringify(r));
    return r.saved.join(' · ');
  });
  await t.step('counted as Lumpsum on the dashboard pipeline', async () => {
    const r = await t.eval(async () => {
      const now = new Date().toISOString();
      const c = {id: uid('CMS'), cmsName: 'ZZ Additional Client', rmName: currentUser, createdAt: now}; initState('CMS', c); DB.clients.push(c); await save('clients');
      DB.businessEntries.push({id: uid('DBT'), clientId: c.id, productCategory: 'Mutual Fund', transactionType: 'Additional Investment', amount: '50000',
        status: 'Pending from Client Consent', createdAt: now, createdBy: currentUser, loggedDate: now.slice(0, 10)});
      const lump = mdPipelineFigures().find(f=>f.label === 'Lumpsum');
      DB.businessEntries.pop();
      return lump ? lump.value : null;
    });
    if(r !== 50000) throw new Error('lumpsum figure: ' + r);
    return '₹50,000 counted under Lumpsum';
  });

  /* ------------------------------------------------------------------ 2 */
  t.section('2 · Clone DST');
  let src;
  await t.step('a DST with two sub-tasks; Clone DST opens Create DST filled with all of it', async () => {
    src = await t.eval(async () => {
      const now = new Date().toISOString(), d = n => addInterval(localDateKey(), n, 'Days');
      const p = {id: uid('DST'), taskType: 'Follow-up Call', description: 'ZZ clone me', assignTo: currentUser, assignedDate: d(-10), dueDate: d(-5),
        urgencyLevel: 'High', overallStatus: 'Completed', taskFrequency: 'One-time', createdBy: currentUser, createdAt: now};
      const s1 = {id: uid('DST'), parentTaskId: p.id, taskType: p.taskType, description: 'ZZ step one', assignTo: currentUser, assignedDate: d(-10), dueDate: d(-10),
        taskTime: '10:00', taskEndTime: '10:30', overallStatus: 'Completed', createdAt: now};
      const s2 = Object.assign({}, s1, {id: uid('DST'), description: 'ZZ step two', assignedDate: d(-7), dueDate: d(-7), taskTime: '11:00', taskEndTime: '12:00'});
      DB.tasks.push(p, s1, s2); await save('tasks');
      navigate('dst', p.id); await new Promise(z=>setTimeout(z, 150));
      const btn = document.getElementById('dstCloneBtn');
      btn.click(); await new Promise(z=>setTimeout(z, 200));
      const v = id => (document.getElementById(id) || {}).value;
      return {id: p.id, btn: !!btn, note: !!document.getElementById('dstCloneNote'), type: v('f_taskType'), desc: v('f_description'), status: v('f_overallStatus'),
        assigned: v('f_assignedDate'), due: v('f_dueDate'), rows: [0, 1, 2].map(i=>[v('pend_date_' + i), v('pend_desc_' + i), v('pend_time_' + i), v('pend_end_' + i), v('pend_status_' + i)]),
        today: localDateKey(), d3: d(3), d0: d(0)};
    });
    if(!src.btn || !src.note) throw new Error('no Clone DST button or note');
    if(src.type !== 'Follow-up Call' || src.desc !== 'ZZ clone me' || src.status !== 'Not Started') throw new Error('fields: ' + JSON.stringify(src));
    if(src.assigned !== src.today || src.due !== addDays(src.today, 5)) throw new Error('dates: ' + src.assigned + ' → ' + src.due);
    const [a, b, c] = src.rows;
    if(a[1] !== 'ZZ step one' || a[0] !== src.today || a[2] !== '10:00' || a[3] !== '10:30' || a[4] !== 'Not Started') throw new Error('row 1: ' + a);
    if(b[1] !== 'ZZ step two' || b[0] !== src.d3 || b[2] !== '11:00') throw new Error('row 2: ' + b);
    if(c[1] !== undefined) throw new Error('a third row: ' + c);
    return 'task filled, Not Started, today → +5 days; 2 sub-tasks at today and +3 days, times kept';
    function addDays(d, n){ const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  });
  await t.step('Save makes a new DST with its own two sub-tasks; the original is untouched; both audited', async () => {
    const r = await t.eval(async (id) => {
      const before = JSON.stringify(DB.tasks.filter(x=>x.id === id || x.parentTaskId === id));
      await saveTaskForm('new', false); await new Promise(z=>setTimeout(z, 300));
      const n = DB.tasks.find(x=>x.clonedFrom === id);
      return {made: !!n, subs: n ? subTasksOf(n.id).map(s=>s.description + '/' + s.overallStatus).sort() : [], same: before === JSON.stringify(DB.tasks.filter(x=>x.id === id || x.parentTaskId === id)),
        audit: n && DB.auditLog.some(a=>a.recordId === n.id && (a.details || []).some(d=>d.field === 'Cloned from' && d.newValue === id))
          && DB.auditLog.some(a=>a.recordId === id && a.action === 'Cloned'), pending: (window._pendingSubTasks || []).length, cloneOf: window._pendingCloneOf};
    }, src.id);
    if(!r.made || r.subs.join(',') !== 'ZZ step one/Not Started,ZZ step two/Not Started') throw new Error(JSON.stringify(r));
    if(!r.same || !r.audit || r.pending || r.cloneOf) throw new Error(JSON.stringify(r));
    return 'new DST with 2 sub-tasks; original as it was; "Cloned from" on both trails';
  });
  await t.step('the DST list has a Clone button on each task', async () => {
    const n = await t.eval(async () => { navigate('dst'); await new Promise(z=>setTimeout(z, 200)); return document.querySelectorAll('[data-dst-clone]').length; });
    if(!n) throw new Error('no Clone button in the list');
    return n + ' Clone buttons';
  });

  /* ------------------------------------------------------------------ 3 */
  t.section('3 · DBT → DST on the execution date');
  let dbt;
  await t.step('a DBT entry executed in 3 days: the server makes "Execute DBT" with a sub-task on that day', async () => {
    dbt = await t.eval(async () => {
      const now = new Date().toISOString(), today = localDateKey(), d = n => addInterval(today, n, 'Days');
      const c = DB.clients.find(x=>x.cmsName === 'ZZ Additional Client');
      const e = {id: uid('DBT'), clientId: c.id, productCategory: 'Mutual Fund', transactionType: 'Additional Investment', amount: '75000',
        status: 'Not Started', loggedDate: today, executionDate: d(3), createdAt: now, createdBy: currentUser};
      const old = Object.assign({}, e, {id: uid('DBT'), executionDate: '2026-11-01', loggedDate: '2026-11-01', createdAt: '2026-11-01T05:00:00.000Z'});
      DB.businessEntries.push(e, old); await save('businessEntries');
      await new Promise(z=>setTimeout(z, 300));
      DB.tasks = await sget('tasks', []);
      const p = DB.tasks.find(x=>x.id === 'DST-DBT-' + e.id), s = DB.tasks.find(x=>x.id === 'DST-DBT-' + e.id + '-EX');
      const onDay = djtWork(d(3), currentUser).filter(w=>w.source === 'DST' && w.sourceId === s.id).length;
      const onLogged = djtWork(today, currentUser).filter(w=>w.source === 'DBT' && w.sourceId === e.id).length;
      return {e: e.id, old: old.id, p, s, onDay, onLogged, oldMade: DB.tasks.some(x=>x.dbtEntryId === old.id), d3: d(3), d5: d(5), today};
    });
    const {p, s} = dbt;
    if(!p || !s) throw new Error('no tasks were made');
    if(p.taskType !== 'Execute DBT' || p.assignTo !== s.assignTo || p.dueDate !== dbt.d3 || p.assignedDate !== dbt.today) throw new Error('DST: ' + JSON.stringify(p));
    if(s.parentTaskId !== p.id || s.assignedDate !== dbt.d3 || s.overallStatus !== 'Not Started' || !/75,000/.test(s.description)) throw new Error('sub-task: ' + JSON.stringify(s));
    if(dbt.onDay !== 1) throw new Error('not in the DJT of the execution date');
    if(dbt.onLogged !== 1) throw new Error('the DBT line left the day it was logged');
    if(dbt.oldMade) throw new Error('an entry executed before the change got tasks');
    return p.id + ' → sub-task on ' + s.assignedDate + ', in that day\'s DJT; older business left alone';
  });
  await t.step('the execution date moves → the sub-task moves; completed → both Completed; another declined → Cancelled', async () => {
    const r = await t.eval(async (dbt) => {
      const e = DB.businessEntries.find(x=>x.id === dbt.e);
      e.executionDate = dbt.d5; await save('businessEntries'); await new Promise(z=>setTimeout(z, 250));
      DB.tasks = await sget('tasks', []);
      const moved = DB.tasks.find(x=>x.id === 'DST-DBT-' + e.id + '-EX').assignedDate;
      e.status = businessDoneStatus(); await save('businessEntries'); await new Promise(z=>setTimeout(z, 250));
      DB.tasks = await sget('tasks', []);
      const done = ['DST-DBT-' + e.id, 'DST-DBT-' + e.id + '-EX'].map(id=>DB.tasks.find(x=>x.id === id).overallStatus);
      const e2 = Object.assign({}, e, {id: uid('DBT'), status: 'Not Started', executionDate: dbt.d3}); delete e2._mt;
      DB.businessEntries.push(e2); await save('businessEntries'); await new Promise(z=>setTimeout(z, 250));
      e2.status = 'Declined'; await save('businessEntries'); await new Promise(z=>setTimeout(z, 250));
      DB.tasks = await sget('tasks', []);
      const declined = ['DST-DBT-' + e2.id, 'DST-DBT-' + e2.id + '-EX'].map(id=>(DB.tasks.find(x=>x.id === id) || {}).overallStatus);
      return {moved, done, declined, count: DB.tasks.filter(x=>x.dbtEntryId === e.id).length};
    }, dbt);
    if(r.moved !== dbt.d5) throw new Error('did not move: ' + r.moved);
    if(r.done.join() !== 'Completed,Completed') throw new Error('completed: ' + r.done);
    if(r.declined.join() !== 'Cancelled,Cancelled') throw new Error('declined: ' + r.declined);
    if(r.count !== 2) throw new Error(r.count + ' tasks for one entry');
    return 'moved to ' + r.moved + '; completed with the entry; a declined one cancelled; never doubled';
  });
  await t.step('Setup › Automations has "Execute DBT"', async () => {
    const ok = await t.eval(() => !!automationById('task.dbtExecution'));
    if(!ok) throw new Error('no automation');
    return 'listed under Service tasks — Other';
  });

  /* ------------------------------------------------------------------ people */
  let ids;
  await t.step('people: Meera (manager) and Arjun (reports to her), with accounts', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE) || 'Executive';
      const mk = (name, extra)=>Object.assign({id: uid('USR'), name, email: name.toLowerCase().split(' ')[0] + '.zz0812@finowise.test', role, status: 'Active',
        adminFlags: {}, createdAt: now, documents: [], notes: [], branch: 'Varanasi'}, extra);
      const meera = mk('Meera ZZ', {scope: 'team', perms: {DST: {view: 1, edit: 1, create: 1, delete: 1}}});
      const arjun = mk('Arjun ZZ', {scope: 'own', parentUserId: meera.id, managerIds: [meera.id], perms: {DST: {view: 1, edit: 1, create: 1, delete: 1}}});
      DB.team.push(meera, arjun); await save('team');
      const pw = {};
      for(const m of [meera, arjun]){
        const r = await syncMemberAccount(m); if(!r.ok) throw new Error(r.message);
        pw[m.id] = (await (await fetch('/api/users/' + encodeURIComponent(m.id) + '/password', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: '{}'})).json()).password;
      }
      return {meera: meera.id, arjun: arjun.id, emails: {[meera.id]: meera.email, [arjun.id]: arjun.email}, pw, build: window.CRM_BUILD, admin: currentUser};
    });
    return 'Meera · Arjun';
  });
  const sessions = {};
  async function as(who){
    if(sessions[who]) return sessions[who];
    const r = await fetch(base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: 'email=' + encodeURIComponent(ids.emails[who]) + '&password=' + encodeURIComponent(ids.pw[who])});
    const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    if(!cookie) throw new Error('could not sign in (' + r.status + ')');
    const own = 'Zz-' + who.slice(-6) + '-passw0rd!';
    await fetch(base + '/api/me/password', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({password: own, confirm: own})});
    const api = async (method, path, body) => {
      const res = await fetch(base + path, {method, headers: Object.assign({'Content-Type': 'application/json', Cookie: cookie, 'X-CRM-Build': ids.build, 'X-CRM-Stamped': '1', 'X-Client-Id': 'zz-' + who}), body: body ? JSON.stringify(body) : undefined});
      let j = null; try { j = await res.json(); } catch(e){}
      return {status: res.status, body: j};
    };
    return (sessions[who] = {api});
  }
  const adminList = key => t.eval(async key=>JSON.parse((await (await fetch('/api/storage/' + key, {headers: apiHeaders()})).json()).value || '[]'), key);

  /* ------------------------------------------------------------------ 4 */
  t.section('4 · Block a slot on a colleague\'s DWT');
  await t.step('on Arjun\'s week, an empty slot opens "Block a slot" for him; saved, it is his, marked as blocked by the admin', async () => {
    const r = await t.eval(async (ids) => {
      navigate('dwt'); window._dwt.userId = ids.arjun; render(); await new Promise(z=>setTimeout(z, 200));
      const cell = document.querySelector('#content td.dwtg-cell .dwt-slot');
      if(!cell) return {cell: false};
      cell.click(); await new Promise(z=>setTimeout(z, 150));
      const who = document.getElementById('f_blkUser').value;
      document.getElementById('f_blkTitle').value = 'ZZ Client meeting with Mr. Shah';
      document.getElementById('f_blkNote').value = 'Bring the review pack';
      await dwtSaveBlock(); await new Promise(z=>setTimeout(z, 300));
      const a = DB.workActivities.find(x=>x.title === 'ZZ Client meeting with Mr. Shah');
      const shown = dwtBlocks(ids.arjun, weekDates(window._dwt.weekStart)).find(b=>b.id === (a && a.id));
      return {cell: true, who, a, subtitle: shown && shown.subtitle, btn: !!document.getElementById('dwtBlockBtn')};
    }, ids);
    if(!r.cell) throw new Error('no empty slot to click on a colleague\'s week');
    if(r.who !== ids.arjun) throw new Error('the form did not name Arjun: ' + r.who);
    if(!r.a || r.a.userId !== ids.arjun || r.a.blockedBy !== ids.admin || r.a.sourceType !== 'blocked' || !r.a.plannedStart || !r.a.plannedEnd) throw new Error(JSON.stringify(r.a));
    if(!/Blocked by/.test(r.subtitle || '') || !r.btn) throw new Error('subtitle: ' + r.subtitle);
    return r.a.date + ' ' + r.a.plannedStart + '–' + r.a.plannedEnd + ' on Arjun\'s DWT · "' + r.subtitle + '"';
  });
  await t.step('Arjun is told: a BOSS notification, and an email sent through the internal channel', async () => {
    await new Promise(z=>setTimeout(z, 400));
    const notes = (await adminList('notifications')).filter(n=>n.userId === ids.arjun && /blocked a slot on your DWT/.test(n.title || ''));
    const mail = await t.eval(async () => (await (await fetch('/api/mail/log?q=' + encodeURIComponent('blocked a slot'), {headers: apiHeaders()})).json()).rows || []);
    if(notes.length !== 1 || notes[0].view !== 'dwt' || !/Bring the review pack/.test(notes[0].body)) throw new Error('notification: ' + JSON.stringify(notes));
    if(!mail.length || !(mail[0].to || []).some(x=>/arjun\.zz0812/.test(x))) throw new Error('mail: ' + JSON.stringify(mail.slice(0, 1)));
    return 'bell: "' + notes[0].title + '" · mail to ' + mail[0].to.join(', ') + ' (' + mail[0].status + ')';
  });
  await t.step('the blocker named on the slot is the signed-in account, whatever the page sends', async () => {
    const M = await as(ids.meera);
    const now = new Date().toISOString();
    const row = {id: 'WA-ZZSPOOF', userId: ids.arjun, date: now.slice(0, 10), days: [new Date().getDay()], title: 'ZZ spoofed block', plannedStart: '16:00', plannedEnd: '16:30',
      activityType: 'Other', sourceType: 'blocked', blockedBy: ids.admin, status: 'Planned', createdAt: now, createdBy: ids.admin};
    const w = await M.api('PUT', '/api/storage/workActivities', {patch: {kind: 'rows', adds: [row], changes: [], removed: []}});
    const saved = (await adminList('workActivities')).find(a=>a.id === 'WA-ZZSPOOF');
    if(w.status !== 200 || !saved || saved.blockedBy !== ids.meera) throw new Error(w.status + ' ' + JSON.stringify(saved));
    const notes = (await adminList('notifications')).filter(n=>n.userId === ids.arjun && /^Meera ZZ blocked/.test(n.title || ''));
    if(notes.length !== 1) throw new Error('Arjun was not told it was Meera: ' + notes.length);
    return 'written as from the admin, recorded as Meera — and Arjun told it was Meera';
  });
  await t.step('the admin, who blocked it, can remove it from Arjun\'s week; Arjun is told', async () => {
    const r = await t.eval(async (ids) => {
      const a = DB.workActivities.find(x=>x.title === 'ZZ Client meeting with Mr. Shah');
      dwtViewBlock(a.id, a.date); await new Promise(z=>setTimeout(z, 100));
      const btn = document.getElementById('dwtUnblock');
      if(!btn) return {btn: false};
      await dwtRemoveBlock(a.id);
      return {btn: true, gone: !!a.deletedAt, told: DB.notifications.some(n=>n.userId === ids.arjun && /removed a slot/.test(n.title))};
    }, ids);
    if(!r.btn || !r.gone || !r.told) throw new Error(JSON.stringify(r));
    return 'removed; Arjun told';
  });

  /* ------------------------------------------------------------------ 5 */
  t.section('5 · Market Data');
  await t.step('five sections — Commodities and Currency apart — each price with how fresh it is', async () => {
    const j = await t.eval(async () => (await (await fetch('/api/market/board?refresh=1', {headers: apiHeaders()})).json()));
    const secs = (j.sections || []).map(s=>s.title).join(' | ');
    if(secs !== 'Indian Indices | Global Markets | Commodities | Currency | Bond Yields') throw new Error(secs);
    const sec = id => j.sections.find(s=>s.id === id).items.map(i=>i.symbol);
    if(!sec('commodities').includes('GC=F') || sec('commodities').includes('INR=X') || !sec('currency').includes('INR=X') || sec('currency').includes('GC=F')) throw new Error('mixed: ' + sec('commodities') + ' / ' + sec('currency'));
    const it = s => j.sections.flatMap(x=>x.items).find(i=>i.symbol === s);
    const n = it('^NSEI'), g = it('GC=F'), f = it('^FTSE'), u = it('INR=X');
    if(n.freshness !== 'live' || g.freshness !== 'delayed' || g.delayMin !== 10 || f.freshness !== 'last') throw new Error([n.freshness, g.freshness, g.delayMin, f.freshness].join());
    if(n.price !== 101 || n.change !== 1 || n.changePct !== 1 || u.price !== 92.53 || (n.spark || []).length < 10) throw new Error(JSON.stringify(n));
    return secs + ' · Nifty live, Gold delayed 10 min, FTSE last price';
  });
  await t.step('(09-12) Gold, Silver and Crude in rupees lead Commodities, converted at USD/INR and labelled as not MCX', async () => {
    const j = await t.eval(async () => (await (await fetch('/api/market/board?refresh=1', {headers: apiHeaders()})).json()));
    const com = j.sections.find(s=>s.id === 'commodities').items;
    const it = s => j.sections.flatMap(x=>x.items).find(i=>i.symbol === s);
    const fx = it('INR=X').price, g = it('GC=F'), si = it('SI=F'), cl = it('CL=F');
    const labels = com.slice(0, 3).map(i=>i.label).join(' | ');
    if(labels !== 'Gold (₹ / 10 g) | Silver (₹ / kg) | Crude oil (₹ / bbl)') throw new Error(labels);
    const near = (a, b) => Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * 1e-6);
    const want = [g.price * fx * 10 / 31.1034768, si.price * fx * 1000 / 31.1034768, cl.price * fx];
    com.slice(0, 3).forEach((i, k) => { if(!near(i.price, Math.round(want[k] * 100) / 100) && !near(i.price, want[k])) throw new Error(i.label + ' ' + i.price + ' vs ' + want[k]); });
    if(com.slice(0, 3).some(i=>!/not the MCX price/.test(i.note || '') || !i.approx || (i.spark || []).length < 2)) throw new Error(JSON.stringify(com[0]));
    if(com[0].changePct !== g.changePct) throw new Error('change % ' + com[0].changePct + ' vs ' + g.changePct);
    if(!com.some(i=>i.symbol === 'GC=F')) throw new Error('the USD cards went');
    return com.slice(0, 3).map(i=>i.label + ' ' + i.price).join(' · ');
  });
  await t.step('the Markets button opens every section in its window — no separate page or menu item', async () => {
    const r = await t.eval(async () => {
      document.getElementById('mktTopBtn').click();
      for(let i = 0; i < 40 && !document.getElementById('mb_currency'); i++) await new Promise(z=>setTimeout(z, 100));
      const m = document.getElementById('modalBody');
      const card = s => m.querySelector('.mb-card[data-sym="' + s + '"]');
      return {secs: [...m.querySelectorAll('.mb-sec .section-title')].map(x=>x.textContent.trim()), cards: m.querySelectorAll('.mb-card').length,
        sparks: m.querySelectorAll('.mb-card svg.mb-spark').length, live: card('^NSEI') && card('^NSEI').innerText, delayed: card('GC=F') && card('GC=F').innerText,
        last: card('^FTSE') && card('^FTSE').innerText, snapshot: !!document.getElementById('mktBody'), wide: m.classList.contains('wide'),
        inNav: NAV_GROUPS.some(g=>(g.items || []).includes('markets')), page: typeof viewMarkets !== 'undefined'};
    });
    await t.eval(() => closeModal());
    if(r.secs.join('|') !== 'Indian Indices|Global Markets|Commodities|Currency|Bond Yields') throw new Error(r.secs);
    if(r.cards < 20 || r.sparks !== r.cards) throw new Error(r.cards + ' cards, ' + r.sparks + ' lines');
    if(!/live/.test(r.live) || !/delayed 10 min/.test(r.delayed) || !/last price/.test(r.last) || !r.snapshot || !r.wide || r.inNav || r.page) throw new Error(JSON.stringify(r));
    return r.cards + ' cards in 5 sections inside the Markets window, snapshot and events still below; no Market Data page';
  });

  /* ------------------------------------------------------------------ 6 */
  t.section('6 · A delete waiting for approval hides the record');
  let tk;
  await t.step('Arjun asks to delete his task: it is hidden at once — off the DST list, not in the Recycle Bin', async () => {
    tk = await t.eval(async (ids) => {
      const now = new Date().toISOString(), today = localDateKey();
      const mk = d => ({id: uid('DST'), taskType: 'Follow-up Call', description: d, overallStatus: 'Not Started', assignTo: ids.arjun, createdBy: ids.arjun, createdAt: now, assignedDate: today, dueDate: today});
      const a = mk('ZZ hide then reject'), b = mk('ZZ hide then approve');
      DB.tasks.push(a, b); await save('tasks');
      const was = currentUser, wasCan = window.can, wasMay = window.mayEditRecord;
      currentUser = ids.arjun; window.can = () => true; window.mayEditRecord = () => true;
      try { await softDeleteRecord('DST', a.id); await softDeleteRecord('DST', b.id); } finally { currentUser = was; window.can = wasCan; window.mayEditRecord = wasMay; }
      navigate('dst'); await new Promise(z=>setTimeout(z, 150));
      const list = document.getElementById('content').innerText;
      navigate('recyclebin'); await new Promise(z=>setTimeout(z, 150));
      const bin = document.getElementById('content').innerHTML;
      const ra = DB.tasks.find(x=>x.id === a.id);
      await restoreRecord('DST', a.id);
      return {a: a.id, b: b.id, rec: Object.assign({}, ra), inList: /ZZ hide then/.test(list), inBin: bin.includes(a.id) || bin.includes(b.id), stillHidden: !!ra.deletedAt,
        held: deleteHeldPending(ra), purgeSafe: true};
    }, ids);
    if(!tk.rec.deletedAt || !tk.rec.deleteHiddenAt || !tk.rec.deleteRequestId || !tk.held) throw new Error('not hidden: ' + JSON.stringify(tk.rec));
    if(tk.inList) throw new Error('still on the DST list');
    if(tk.inBin) throw new Error('in the Recycle Bin while waiting');
    if(!tk.stillHidden) throw new Error('restored from the bin while the delete waits');
    if(!t.dialogs.some(d=>/hidden from every screen/.test(d))) throw new Error('Arjun was not told it is hidden while it waits');
    return 'hidden from the DST list; not in the Recycle Bin; Restore refused while it waits';
  });
  await t.step('rejected → back on the screen, as it was; approved → in the Recycle Bin', async () => {
    const r = await t.eval(async (tk) => {
      const qa = DB.deleteRequests.find(q=>q.recordId === tk.a), qb = DB.deleteRequests.find(q=>q.recordId === tk.b);
      await decideDeleteRequest(qa.id, false, {note: 'ZZ keep it'});
      await decideDeleteRequest(qb.id, true, {note: ''});
      const a = DB.tasks.find(x=>x.id === tk.a), b = DB.tasks.find(x=>x.id === tk.b);
      navigate('dst'); await new Promise(z=>setTimeout(z, 150));
      const list = document.getElementById('content').innerText;
      navigate('recyclebin'); await new Promise(z=>setTimeout(z, 150));
      const bin = document.getElementById('content').innerHTML;
      const server = JSON.parse((await (await fetch('/api/storage/tasks', {headers: apiHeaders()})).json()).value);
      const sa = server.find(x=>x.id === tk.a), sb = server.find(x=>x.id === tk.b);
      return {a: [a.deletedAt, a.deleteHiddenAt, a.deleteRequestId], b: [!!b.deletedAt, b.deleteHiddenAt, b.deleteApprovedBy], listA: /ZZ hide then reject/.test(list), listB: /ZZ hide then approve/.test(list),
        binB: bin.includes(tk.b), binA: bin.includes(tk.a), sa: !!sa.deletedAt, sb: !!sb.deletedAt && !sb.deleteHiddenAt};
    }, tk);
    if(r.a.some(Boolean) || !r.listA || r.binA || r.sa) throw new Error('rejected one: ' + JSON.stringify(r));
    if(!r.b[0] || r.b[1] || !r.b[2] || r.listB || !r.binB || !r.sb) throw new Error('approved one: ' + JSON.stringify(r));
    return 'rejected: on the DST list again · approved: in the Recycle Bin';
  });
  await t.step('the server: only the person whose request waits may hide the record, and only with that request', async () => {
    const A = await as(ids.arjun);
    const now = new Date().toISOString(), today = now.slice(0, 10);
    const task = {id: 'DST-ZZSRV', taskType: 'Follow-up Call', description: 'ZZ server hide', overallStatus: 'Not Started', assignTo: ids.arjun, createdBy: ids.arjun, createdAt: now, assignedDate: today, dueDate: today};
    await A.api('PUT', '/api/storage/tasks', {patch: {kind: 'rows', adds: [task], changes: [], removed: []}});
    const hide = {deleteRequestId: 'DRQ-ZZSRV', deletedAt: now, deletedBy: ids.arjun, deleteHiddenAt: now};
    const noReq = await A.api('PUT', '/api/storage/tasks', {patch: {kind: 'rows', adds: [], changes: [{id: task.id, set: hide}], removed: []}});
    let s = (await adminList('tasks')).find(x=>x.id === task.id);
    if(s.deletedAt) throw new Error('hidden with no request');
    const q = {id: 'DRQ-ZZSRV', module: 'DST', dbKey: 'tasks', recordId: task.id, label: 'ZZ server hide', kind: 'record', requestedBy: ids.arjun, at: now, approvers: [ids.meera], status: 'Pending'};
    await A.api('PUT', '/api/storage/deleteRequests', {patch: {kind: 'rows', adds: [q], changes: [], removed: []}});
    const other = await A.api('PUT', '/api/storage/tasks', {patch: {kind: 'rows', adds: [], changes: [{id: task.id, set: Object.assign({}, hide, {deleteRequestId: 'DRQ-ZZNOTMINE'})}], removed: []}});
    s = (await adminList('tasks')).find(x=>x.id === task.id);
    if(s.deletedAt) throw new Error('hidden with a request that is not the one waiting');
    const plain = await A.api('PUT', '/api/storage/tasks', {patch: {kind: 'rows', adds: [], changes: [{id: task.id, set: {deletedAt: now}}], removed: []}});
    s = (await adminList('tasks')).find(x=>x.id === task.id);
    if(s.deletedAt) throw new Error('a plain delete went through without approval');
    await A.api('PUT', '/api/storage/tasks', {patch: {kind: 'rows', adds: [], changes: [{id: task.id, set: hide}], removed: []}});
    s = (await adminList('tasks')).find(x=>x.id === task.id);
    if(!s.deletedAt || !s.deleteHiddenAt) throw new Error('Arjun could not hide it with his own request');
    const early = await A.api('PUT', '/api/storage/tasks', {patch: {kind: 'rows', adds: [], changes: [{id: task.id, set: {}, unset: ['deletedAt', 'deletedBy', 'deleteHiddenAt']}], removed: []}});
    s = (await adminList('tasks')).find(x=>x.id === task.id);
    if(!s.deletedAt) throw new Error('unhidden while the request was still waiting');
    await A.api('PUT', '/api/storage/deleteRequests', {patch: {kind: 'rows', adds: [], changes: [{id: q.id, set: {status: 'Withdrawn', decidedBy: ids.arjun, decidedAt: now}}], removed: []}});
    await A.api('PUT', '/api/storage/tasks', {patch: {kind: 'rows', adds: [], changes: [{id: task.id, set: {}, unset: ['deleteRequestId', 'deletedAt', 'deletedBy', 'deleteHiddenAt']}], removed: []}});
    s = (await adminList('tasks')).find(x=>x.id === task.id);
    if(s.deletedAt || s.deleteHiddenAt) throw new Error('not back after withdrawing: ' + JSON.stringify(s));
    return 'no request: refused · another request id: refused · plain delete: refused · Arjun with his request: hidden · withdrawn: back ('
      + [noReq, other, plain, early].map(x=>(x.body.denied || []).length).join('/') + ' refusals)';
  });
  } finally { feed.close(); }
}, {expectConsole: [/409|422|403/]});
