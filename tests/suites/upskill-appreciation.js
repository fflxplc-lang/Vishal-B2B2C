/* PUNCH-OUT IN THREE CATEGORIES, UPSKILL, AND APPRECIATION POINTS (07-12-2026, Changes_B2C_07-12 §1–§3).
   Synthetic data only.
   §1 Punch Out asks for Learning, Breakthrough and Breakdown — at least one entry in any one (08-12-2026) — each with + Add Entry;
      the share is saved with the person's name, employee ID and date, and read back on the DJT.
   §2 Skill Development › Upskill: a section for each category, an Employee Journey, filters for team member,
      team, date, month and year; everybody sees their own, a manager their team (the server's scope).
   §3 A management rating beside the self-rating; the weighted rating and Appreciation Points worked out from
      the firm's factors and checked by the server; never one's own; only those allowed; a revision keeps
      the earlier rating; the Appreciation Report under Reports › People & Learning. */
const {suite} = require('../lib/harness');

suite(async t => {
  const base = t.base;
  t.expectConsole(/status of 422/);
  await t.home();
  let ids, build;

  t.section('§1 punch-out in three categories');
  /* 08-12-2026: the form first offers the three kinds; each opens its own form; entries collect in a summary. */
  await t.step('Punch Out offers Learning, Break Through and Break Down first; each kind\'s form refuses a missing field; none at all is refused', async () => {
    const r = await t.eval(async ()=>{
      DB.hrConfig = Object.assign({}, DB.hrConfig, {location: {required: false, note: ''}, weeklyOff: [], holidays: [],
        day: Object.assign({}, (DB.hrConfig || {}).day, {punchInFrom: '00:00', punchOutUntil: '23:59'})});
      window.hrClosedDayWhy = () => ''; window.hrIsSunday = () => false;
      DB.hrAttendance = []; await save('hrConfig'); await save('hrAttendance');
      DB.hrLearning = hrLearningAll().filter(x=>!(x.userId === me().id && x.date === hrToday())); await save('hrLearning');
      await hrPunchIn();
      document.getElementById('piDone') && document.getElementById('piDone').remove();
      await hrPunchOut(); await new Promise(z=>setTimeout(z, 200));
      const f = document.getElementById('lgAsk');
      const picks = [...f.querySelectorAll('.lg-pick .lg-pick-t')].map(x=>x.textContent);
      const fieldsShown = f.querySelectorAll('textarea, select').length;
      const submitOff = document.getElementById('lgSubmit').disabled;
      await hrLearningSubmit(); await new Promise(z=>setTimeout(z, 50));
      const err = (document.getElementById('lgCatsErr') || {}).textContent || '';
      const errsOf = async type => { hrLgOpen(type); await hrLearningSubmit(); const e = [...document.querySelectorAll('#lgAsk .lg-field.bad label')].map(x=>x.innerText.replace(/\s*\*$/, '').trim()); hrLgBack(); return e; };
      return {picks, fieldsShown, submitOff, err, bt: await errsOf('breakthrough'), bd: await errsOf('breakdown'), ln: await errsOf('learning'), saved: !!hrLearningOf(me().id, hrToday())};
    });
    if(r.picks.join('|') !== 'Learning|Break Through|Break Down' || r.fieldsShown) throw new Error('first screen: ' + JSON.stringify(r));
    if(!r.submitOff || r.err !== 'Please add at least one entry — Learning, Break Through or Break Down — to proceed with Punch-Out.' || r.saved) throw new Error(JSON.stringify(r));
    const up = x => x.map(y=>y.toUpperCase()).join(',');
    if(up(r.bt) !== 'GROWTH IMPACT,REMARKS,WHY') throw new Error('Break Through: ' + r.bt);
    if(up(r.bd) !== 'GROWTH IMPACT,REMARKS,WHY,LEARNING,ACTION POINT') throw new Error('Break Down: ' + r.bd);
    if(up(r.ln) !== 'LEARNING SOURCE,GROWTH IMPACT,LEARNING') throw new Error('Learning: ' + r.ln);
    return 'three choices only · Break Through needs ' + r.bt.join(', ') + ' · Break Down needs ' + r.bd.join(', ') + ' · Learning as before';
  });

  await t.step('two learnings, two breakthroughs, one breakdown — added one by one, one edited, one removed → saved with name, employee ID and date, and punched out', async () => {
    const r = await t.eval(async ()=>{
      const set = (id, v) => { const el = document.getElementById(id); el.value = v; };
      const add = (type, impact, f) => { hrLgOpen(type); hrLearningRate(impact); Object.keys(f).forEach(k=>set(k, f[k])); hrLgSaveEntry(); };
      add('learning', 4, {lgSource: 'Team', lgRemark: 'ZZ learned how to read a fund factsheet'});
      add('learning', 4, {lgSource: 'Self', lgRemark: 'ZZ learned the SIP top-up calculator'});
      add('breakthrough', 5, {lgF_remarks: 'ZZ closed the Sharma family review', lgF_why: 'ZZ prepared the goal sheet in advance'});
      add('breakthrough', 2, {lgF_remarks: 'ZZ first lakh SIP this month', lgF_why: 'ZZ followed up three times'});
      add('breakdown', 1, {lgF_remarks: 'ZZ missed a follow-up call', lgF_why: 'ZZ no reminder set', lgF_learning: 'ZZ calendar everything', lgF_action: 'ZZ set DWT reminders daily'});
      add('breakdown', 2, {lgF_remarks: 'ZZ to be removed', lgF_why: 'ZZ placeholder why', lgF_learning: 'ZZ placeholder learning', lgF_action: 'ZZ placeholder action'});
      const shown = document.querySelectorAll('#lgSummary .lg-sum-row').length;
      hrLgRemove(5);
      hrLgOpen('breakthrough', 3); hrLearningRate(3); hrLgSaveEntry();            // edited: 2 stars → 3
      return {shown, rows: document.querySelectorAll('#lgSummary .lg-sum-row').length, another: !!document.getElementById('lgAddAnother'), zero: (document.querySelector('.lg-sum-breakdown .lg-sum-pts') || {}).textContent};
    });
    if(r.shown !== 6 || r.rows !== 5 || !r.another || r.zero !== '0 points') throw new Error('summary: ' + JSON.stringify(r));
    await t.page.click('#lgSubmit');
    await t.page.waitForSelector('#poDone', {timeout: 15000});
    const r2 = await t.eval(async ()=>{
      const mine = hrLearningOf(me().id, hrToday());
      const srv = (await sget('hrLearning', [])).find(x=>mine && x.id === mine.id) || {};
      const box = document.createElement('div'); box.innerHTML = djtPunchOutLearningHtml(me().id, hrToday());
      return {srv: {name: srv.name, employeeId: srv.employeeId, date: srv.date, remark: srv.remark, source: srv.source, impact: srv.impact, learnings: srv.learnings, breakthroughs: srv.breakthroughs, breakdowns: srv.breakdowns, entries: srv.entries},
        empId: me().employeeId, name: me().name, out: hrAttendanceOf(me().id, hrToday()).sessions.some(s=>s.out), djt: box.innerText,
        audit: (DB.auditLog.filter(a=>a.recordId === (mine || {}).id && a.action === 'Learning & Growth Shared').pop() || {details: []}).details.map(d=>d.field).join(', ')};
    });
    const s = r2.srv;
    if(s.name !== r2.name || !s.employeeId || s.employeeId !== r2.empId) throw new Error('name / employee ID: ' + JSON.stringify(s));
    if(JSON.stringify(s.learnings) !== JSON.stringify(['ZZ learned how to read a fund factsheet', 'ZZ learned the SIP top-up calculator']) || s.remark !== s.learnings[0] || s.source !== 'Team') throw new Error('learnings: ' + JSON.stringify(s));
    if(s.breakthroughs.length !== 2 || JSON.stringify(s.breakdowns) !== JSON.stringify(['ZZ missed a follow-up call'])) throw new Error('others: ' + JSON.stringify(s));
    if(s.entries.length !== 5 || s.entries[3].impact !== 3 || s.entries[4].action !== 'ZZ set DWT reminders daily' || s.entries[2].why !== 'ZZ prepared the goal sheet in advance') throw new Error('entries: ' + JSON.stringify(s.entries));
    if(s.impact !== 4) throw new Error('impact (Learning 4, 4 and Break Through 5, 3 — Break Down left out) should be 4, is ' + s.impact);
    if(!r2.out) throw new Error('not punched out');
    if(!/Break Through[\s\S]*Sharma family[\s\S]*Break Down[\s\S]*follow-up call[\s\S]*Action point: ZZ set DWT/.test(r2.djt)) throw new Error('DJT: ' + r2.djt.slice(0, 400));
    if(!/Break Through 3/.test(r2.audit) || !/Break Down 5/.test(r2.audit)) throw new Error('audit: ' + r2.audit);
    return '5 entries (2 Learning, 2 Break Through, 1 Break Down with its why, learning and action) · day impact ' + s.impact + ' (Break Down left out) · ' + s.employeeId;
  });

  await t.step('the server refuses an empty entry, a learning list that does not start with the remark, and 21 entries', async () => {
    const r = await t.eval(async ()=>{
      const today = hrToday(), u = me();
      const put = async row => { const list = (await sget('hrLearning', [])).filter(x=>x.id !== row.id).concat([row]);
        const res = await fetch('/api/storage/hrLearning', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(list)})});
        return res.status + ' ' + ((await res.json()).error || ''); };
      const d = addInterval(today, -40, 'Days');
      const mk = o => Object.assign({id: uid('HRL'), userId: u.id, name: u.name, branch: u.branch || '', date: d, source: 'Self', impact: 3, remark: 'ZZ a placeholder', learnings: ['ZZ a placeholder'], at: new Date().toISOString()}, o);
      return [await put(mk({breakthroughs: ['  ']})), await put(mk({learnings: ['ZZ b placeholder']})), await put(mk({breakdowns: Array.from({length: 21}, (_, i)=>'ZZ entry no ' + i)}))];
    });
    if(!r.every(x=>/^422/.test(x))) throw new Error(r.join(' | '));
    return r.map(x=>x.replace(/^422 /, '')).join(' | ');
  });

  t.section('§3 the management rating, on the server');
  await t.step('a manager allowed to rate, a manager who is not, two reports and somebody elsewhere — signed-in accounts', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE) || 'Executive';
      const mk = (name, extra)=>Object.assign({id: uid('USR'), name, email: name.toLowerCase().split(' ')[0] + '.zzup@finowise.test', role, status: 'Active',
        adminFlags: {}, perms: {}, createdAt: now, documents: [], notes: [], employeeId: 'ZZE' + Math.floor(Math.random() * 90000 + 10000)}, extra);
      const meera = mk('Meera ZZUp', {scope: 'team', branch: 'Varanasi', adminFlags: {rateLearning: 1}});
      const kiran = mk('Kiran ZZUp', {scope: 'branch', branch: 'Varanasi'});
      const arjun = mk('Arjun ZZUp', {scope: 'own', branch: 'Varanasi', parentUserId: meera.id, managerIds: [meera.id]});
      const omar = mk('Omar ZZUp', {scope: 'own', branch: 'Mumbai'});
      const rina = mk('Rina ZZUp', {scope: 'team', branch: 'Mumbai', adminFlags: {rateLearning: 1}});
      omar.parentUserId = rina.id;
      DB.team.push(meera, kiran, arjun, omar, rina); await save('team');
      DB.config.appreciation = {selfWeight: 30, mgmtWeight: 70, pointsPerStar: 20}; await save('config');
      const pw = {}, emails = {};
      for(const m of [meera, kiran, arjun, omar, rina]){
        const r = await syncMemberAccount(m); if(!r.ok) throw new Error(r.message);
        const p = await (await fetch('/api/users/' + encodeURIComponent(m.id) + '/password', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: '{}'})).json();
        pw[m.id] = p.password; emails[m.id] = m.email;
      }
      return {meera: meera.id, kiran: kiran.id, arjun: arjun.id, omar: omar.id, rina: rina.id, arjunEmp: arjun.employeeId, pw, emails, build: window.CRM_BUILD};
    });
    build = ids.build;
    return 'Meera (may rate) · Kiran (may not) · Arjun reports to Meera · Omar (Mumbai) reports to Rina';
  });

  const sessions = {};
  async function as(who){
    if(sessions[who]) return sessions[who];
    const r = await fetch(base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: 'email=' + encodeURIComponent(ids.emails[who]) + '&password=' + encodeURIComponent(ids.pw[who])});
    const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    if(!cookie) throw new Error('could not sign in (' + r.status + ')');
    const own = 'Zz-' + who.slice(-6) + '-passw0rd!';
    const ch = await fetch(base + '/api/me/password', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({password: own, confirm: own})});
    if(!ch.ok) throw new Error('could not set a password: ' + await ch.text());
    /* A changed password ends the sessions made with the old one; the change hands back a new cookie. */
    const renewed = (ch.headers.get('set-cookie') || '').split(';')[0] || cookie;
    const api = async (method, path, body) => {
      const res = await fetch(base + path, {method, headers: Object.assign({'Content-Type': 'application/json', Cookie: renewed, 'X-CRM-Build': build, 'X-CRM-Stamped': '1', 'X-Client-Id': 'zz-' + who}), body: body ? JSON.stringify(body) : undefined});
      let j = null; try { j = await res.json(); } catch(e){}
      return {status: res.status, body: j};
    };
    const list = async key => JSON.parse(((await api('GET', '/api/storage/' + key)).body || {}).value || '[]');
    const change = (id, set) => api('PUT', '/api/storage/hrLearning', {patch: {kind: 'rows', adds: [], changes: [{id, set}], removed: [], force: true}});
    sessions[who] = {api, list, change};
    return sessions[who];
  }
  const adminRow = id => t.eval(async id=>JSON.parse((await (await fetch('/api/storage/hrLearning', {headers: apiHeaders()})).json()).value || '[]').find(x=>x.id === id), id);
  const review = (by, rating, self, o) => Object.assign({rating, note: '', by, byName: '', at: new Date().toISOString(), selfRating: self, selfWeight: 30, mgmtWeight: 70, pointsPerStar: 20,
    score: Math.round((self * 30 + rating * 70) / 100 * 100) / 100, points: Math.round(Math.round((self * 30 + rating * 70) / 100 * 100) / 100 * 20)}, o || {});
  let arjunRow, omarRow;

  await t.step('Arjun and Omar each share their own learning (self-rating 3 and 5)', async () => {
    const day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const mk = (who, emp, self, txt) => ({id: 'HRLZZ' + who.slice(-5) + Date.now() % 100000, userId: who, name: '', employeeId: emp, branch: who === ids.omar ? 'Mumbai' : 'Varanasi', date: day, source: 'Client', impact: self,
      remark: txt, learnings: [txt], breakthroughs: ['ZZ breakthrough of ' + who.slice(-4)], breakdowns: [], at: new Date().toISOString()});
    arjunRow = mk(ids.arjun, ids.arjunEmp, 3, 'ZZ Arjun learned rebalancing');
    omarRow = mk(ids.omar, '', 5, 'ZZ Omar learned NPS tiers');
    const a = await (await as(ids.arjun)).api('PUT', '/api/storage/hrLearning', {patch: {kind: 'rows', adds: [arjunRow], changes: [], removed: [], force: true}});
    const o = await (await as(ids.omar)).api('PUT', '/api/storage/hrLearning', {patch: {kind: 'rows', adds: [omarRow], changes: [], removed: [], force: true}});
    if(a.status !== 200 || o.status !== 200 || !(await adminRow(arjunRow.id)) || !(await adminRow(omarRow.id))) throw new Error(JSON.stringify([a, o]));
    return 'both on file';
  });

  await t.step('a share cannot be rated by its owner, by a manager not allowed to rate, or by one outside the team', async () => {
    const own = await (await as(ids.arjun)).change(arjunRow.id, {review: review(ids.arjun, 5, 3)});
    const kiran = await (await as(ids.kiran)).change(arjunRow.id, {review: review(ids.kiran, 5, 3)});
    const rina = await (await as(ids.rina)).change(arjunRow.id, {review: review(ids.rina, 5, 3)});
    const row = await adminRow(arjunRow.id);
    if(row.review) throw new Error('a rating went through: ' + JSON.stringify(row.review));
    const why = [own, kiran, rina].map(x=>x.status + ' ' + ((x.body || {}).error || ((x.body || {}).denied || [])[0] && x.body.denied[0].why || ''));
    if(!/^422 .*rated by your management/.test(why[0]) || !/^422 .*allowed to rate/.test(why[1]) || !/not mapped to you|not yours to change/.test(why[2])) throw new Error(why.join(' | '));
    return why.join(' | ');
  });

  await t.step('the manager\'s rating: points that do not match the firm\'s factors are refused; the right ones stored', async () => {
    const M = await as(ids.meera);
    const seen = (await M.list('hrLearning')).map(x=>x.id);
    if(!seen.includes(arjunRow.id) || seen.includes(omarRow.id)) throw new Error('Meera\'s scope: ' + seen.length);
    const cheat = await M.change(arjunRow.id, {review: review(ids.meera, 4, 3, {points: 100})});
    const wrongSelf = await M.change(arjunRow.id, {review: review(ids.meera, 4, 5)});
    if(cheat.status !== 422 || wrongSelf.status !== 422) throw new Error(JSON.stringify([cheat, wrongSelf]));
    const ok = await M.change(arjunRow.id, {review: review(ids.meera, 4, 3)});
    const row = await adminRow(arjunRow.id);
    if(ok.status !== 200 || !row.review || row.review.rating !== 4 || row.review.score !== 3.7 || row.review.points !== 74) throw new Error(JSON.stringify([ok, row.review]));
    return 'refused: ' + cheat.body.error.slice(0, 60) + '… · stored: (3×30 + 4×70) ÷ 100 = 3.7 → 74 points';
  });

  await t.step('a revision keeps the earlier rating; a revision that drops it is refused', async () => {
    const M = await as(ids.meera);
    const first = (await adminRow(arjunRow.id)).review;
    const drop = await M.change(arjunRow.id, {review: review(ids.meera, 5, 3)});
    if(drop.status !== 422) throw new Error('a revision without history went through: ' + drop.status);
    const ok = await M.change(arjunRow.id, {review: review(ids.meera, 5, 3), reviewHistory: [first]});
    const row = await adminRow(arjunRow.id);
    if(ok.status !== 200 || row.review.points !== 88 || (row.reviewHistory || []).length !== 1 || row.reviewHistory[0].points !== 74) throw new Error(JSON.stringify([ok.status, row.review, row.reviewHistory]));
    return 'now 5 stars → 88 points, the 74 kept in its history';
  });

  t.section('§2 Upskill, and the Appreciation Report');
  await t.step('Skill Development › Upskill: a section for each category, filters, and the rating', async () => {
    const r = await t.eval(async (ids)=>{
      DB.hrLearning = await sget('hrLearning', []);
      navigate('upskill'); await new Promise(z=>setTimeout(z, 300));
      const rail = NAV_GROUPS.find(g=>g.id === 'learning').items.join(',');
      const page = document.getElementById('upskillPage');
      const tabs = [...page.querySelectorAll('.up-tab')].map(b=>b.textContent.trim());
      const learnTable = document.getElementById('upTable').innerText;
      upSetFilter('tab', 'breakthroughs'); await new Promise(z=>setTimeout(z, 100));
      const bt = document.getElementById('upTable').innerText;
      upSetFilter('tab', 'breakdowns'); await new Promise(z=>setTimeout(z, 100));
      const bd = document.getElementById('upskillPage').innerText;
      upSetFilter('person', ids.arjun); upSetFilter('tab', 'journey'); await new Promise(z=>setTimeout(z, 100));
      const journey = document.getElementById('upJourney').innerText;
      upSetFilter('*', ''); upSetFilter('team', ids.rina); upSetFilter('tab', 'learnings'); await new Promise(z=>setTimeout(z, 100));
      const team = document.getElementById('upTable').innerText;
      upSetFilter('*', ''); upSetFilter('month', '1999-01'); await new Promise(z=>setTimeout(z, 100));
      const none = document.getElementById('upskillPage').innerText;
      upSetFilter('*', '');
      return {rail, tabs, learnTable, bt, bd, journey, team, none, filters: [...page.querySelectorAll('[data-upf]')].map(x=>x.dataset.upf).join(',')};
    }, ids);
    if(r.rail !== 'skills,sdcanalytics,upskill') throw new Error('rail: ' + r.rail);
    if(r.tabs.join('|') !== '📘 Learning|🏆 Breakthrough|🧩 Breakdown|🧭 Employee Journey') throw new Error('tabs: ' + r.tabs);
    if(!/person,team,branch,from,to,month,year|person,team,from,to,month,year/.test(r.filters)) throw new Error('filters: ' + r.filters);
    if(!/Arjun ZZUp/.test(r.learnTable) || !/ZZ Arjun learned rebalancing/.test(r.learnTable) || !/by Meera ZZUp/.test(r.learnTable) || !/88/.test(r.learnTable)) throw new Error('learning: ' + r.learnTable.slice(0, 400));
    if(!/Sharma family/.test(r.bt) || !/ZZ breakthrough of/.test(r.bt) || /rebalancing/.test(r.bt)) throw new Error('breakthroughs: ' + r.bt.slice(0, 300));
    if(!/missed a follow-up call/.test(r.bd)) throw new Error('breakdowns');
    if(!/Arjun ZZUp/.test(r.journey) || !/ZZ Arjun learned rebalancing/.test(r.journey) || !/88 appreciation points/.test(r.journey) || /Sharma family/.test(r.journey)) throw new Error('journey: ' + r.journey.slice(0, 300));
    if(!/Omar learned NPS/.test(r.team) || /Arjun learned/.test(r.team)) throw new Error('team filter: ' + r.team.slice(0, 200));
    if(!/No learning entries/.test(r.none)) throw new Error('month filter');
    return 'tabs, filters (' + r.filters + '), journey, team filter';
  });

  await t.step('an Admin rates Omar\'s learning from Upskill; the points are worked out and shown', async () => {
    const r = await t.eval(async (id)=>{
      navigate('upskill'); await new Promise(z=>setTimeout(z, 200));
      upRate(id); await new Promise(z=>setTimeout(z, 150));
      upRatePick(3);
      const calc = document.getElementById('upRateCalc').innerText;
      await upRateSave(); await new Promise(z=>setTimeout(z, 300));
      const row = (await sget('hrLearning', [])).find(x=>x.id === id);
      return {calc, review: row.review, audit: DB.auditLog.some(a=>a.recordId === id && a.action === 'Learning Rated')};
    }, omarRow.id);
    // (5×30 + 3×70) ÷ 100 = 3.6 → 72
    if(!/= 3\.6/.test(r.calc) || !/points: 72/.test(r.calc)) throw new Error('calc: ' + r.calc);
    if(!r.review || r.review.points !== 72 || r.review.score !== 3.6 || r.review.by !== (await t.eval(()=>me().id)) || !r.audit) throw new Error(JSON.stringify(r));
    return r.calc;
  });

  await t.step('an Admin cannot rate their own learning — no Rate button on it', async () => {
    const r = await t.eval(()=>{
      const mine = hrLearningOf(me().id, hrToday());
      const row = document.querySelector('#upTable tr[data-id="' + mine.id + '"]');
      return {row: !!row, btn: !!(row && row.querySelector('[data-rate]'))};
    });
    if(!r.row || r.btn) throw new Error(JSON.stringify(r));
    return 'own share listed, no Rate button';
  });

  await t.step('Reports › People & Learning › Appreciation Report: every column, filters, and the totals', async () => {
    const r = await t.eval(async (ids)=>{
      const rep = REPORTS.find(x=>x.id === 'appreciation');
      navigate('reports', 'appreciation'); await new Promise(z=>setTimeout(z, 300));
      const t = document.getElementById('apprTable');
      const head = [...t.querySelectorAll('th')].map(h=>h.textContent.trim());
      const text = t.innerText;
      apprSetFilter('person', ids.arjun); await new Promise(z=>setTimeout(z, 100));
      const only = document.getElementById('apprTable').innerText;
      apprSetFilter('*', '');
      return {section: rep && rep.section, sec: (REPORT_SECTIONS.find(s=>s.id === 'people') || {}).title, head, text, only, kpi: document.getElementById('apprReport').innerText};
    }, ids);
    if(r.section !== 'people' || r.sec !== 'People & Learning') throw new Error('section: ' + r.section);
    const want = 'Team member|Learning activity|Source|Self-rating|Management rating|Weighted rating|Appreciation points|Rating date|Rated by';
    if(r.head.join('|') !== want) throw new Error('columns: ' + r.head.join('|'));
    if(!/Arjun ZZUp[\s\S]*rebalancing[\s\S]*Client[\s\S]*3 \/ 5[\s\S]*5 \/ 5[\s\S]*4\.4[\s\S]*88[\s\S]*Meera ZZUp/.test(r.text)) throw new Error('Arjun row: ' + r.text.slice(0, 500));
    if(!/Omar ZZUp[\s\S]*72/.test(r.text)) throw new Error('Omar row');
    if(/Omar/.test(r.only)) throw new Error('employee filter');
    return 'columns ok · Arjun 88 (by Meera), Omar 72';
  });

  await t.step('a team member sees their own points, and only their own shares', async () => {
    const A = await as(ids.arjun);
    const rows = await A.list('hrLearning');
    if(rows.some(x=>x.userId !== ids.arjun) || !rows.some(x=>x.id === arjunRow.id && x.review && x.review.points === 88)) throw new Error(JSON.stringify(rows.map(x=>x.userId)));
    return rows.length + ' share(s), all his own, with 88 points';
  });
});
