/* ADVANCED FILTER IN EVERY MODULE (07-12-2026, Changes_B2C_07-12 §6). Synthetic data only.
   - Projects, Meetings, Partners, Mail, Team, Transactions, Calls, DST… each list carries the "⚙ Advanced filter" bar
   - a condition (field · operator · value) narrows the list; several conditions combine by "all" or "any"
   - a chip removes its condition; "Clear all" brings the whole list back
   - fields are read off the records themselves; person ids are offered by name; private fields
     (salary, bank, passwords) are never offered */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  /* Growth (Partners, Campaigns) is off by default; it is switched on in this page only, never saved. */
  const go = (view) => t.eval(async v => {
    DB.config.modules = Object.assign({}, DB.config.modules, {growth: true});
    navigate(v); await new Promise(z=>setTimeout(z, 300)); }, view);
  /* DST keeps FreedomLifex's own Advanced filters panel (advBtn_DST) instead of a second bar */
  const bar = (key) => t.eval(k => !!document.getElementById(k === 'dst' ? 'advBtn_DST' : 'afBtn_' + k), key);
  const text = () => t.eval(() => document.getElementById('content') ? document.getElementById('content').innerText : document.body.innerText);
  const add = (key, field, op, v, v2) => t.eval(async ([k, f, o, v, v2]) => {
    if(!document.getElementById('af_' + k) || !document.getElementById('afF_' + k)) afToggle(k);
    afDraft(k, 'field', f); afDraft(k, 'op', o);
    if(v !== undefined) afDraft(k, 'v', v, true);
    if(v2 !== undefined) afDraft(k, 'v2', v2, true);
    afAdd(k); await new Promise(z=>setTimeout(z, 150));
  }, [key, field, op, v, v2]);

  await t.step('synthetic projects and meetings', async () => {
    await t.eval(async ()=>{
      const now = new Date().toISOString();
      const p = (name, status, budget) => ({id: uid('PRJ'), projectNo: 'ZZ-' + name, name: 'ZZAf ' + name, status, budget, owner: currentUser, createdAt: now, createdBy: currentUser});
      DB.projects = (DB.projects || []).filter(x=>!/^ZZAf /.test(x.name || '')).concat([
        p('Alpha', 'In Progress', 1000), p('Bravo', 'Completed', 5000), p('Charlie', 'In Progress', 9000)]);
      await save('projects');
      const m = (subject, status, day) => ({id: uid('MTG'), subject: 'ZZAf ' + subject, status, scheduledDate: day, assignTo: currentUser, createdAt: now, createdBy: currentUser});
      DB.meetings = (DB.meetings || []).filter(x=>!/^ZZAf /.test(x.subject || '')).concat([
        m('Review one', 'Scheduled', '2026-12-01'), m('Review two', 'Completed', '2026-12-05'), m('Review three', 'Scheduled', '2026-12-20')]);
      await save('meetings');
    });
    return '3 projects, 3 meetings';
  });

  await t.step('every module carries the bar', async () => {
    const seen = [];
    for(const [view, key] of [['projects', 'projects'], ['meetings', 'meetings'], ['partners', 'partners'], ['campaigns', 'campaigns_broadcast'], ['mailbox', 'mail'],
      ['teammembers', 'team'], ['transactions', 'txn'], ['calls', 'call'], ['queries', 'queries'], ['dst', 'dst']]){
      await t.eval(()=>{ window._mktTab = 'broadcast'; }); await go(view);
      const ok = await bar(key);
      if(!ok) throw new Error('no advanced filter on ' + view);
      seen.push(view);
    }
    return seen.join(' · ');
  });

  await t.step('Projects: "Name contains Alpha" leaves Alpha only; the button counts the condition', async () => {

    await go('projects');
    await add('projects', 'name', 'has', 'ZZAf Alpha');
    const s = await text();
    const btn = await t.eval(() => document.getElementById('afBtn_projects').innerText);
    if(!/ZZAf Alpha/.test(s) || /ZZAf Bravo|ZZAf Charlie/.test(s)) throw new Error(s.slice(0, 400));
    if(!/\(1\)/.test(btn)) throw new Error(btn);
    return btn;
  });

  await t.step('two conditions, match "all" vs "any"', async () => {
    await t.eval(async ()=>{ afClear('projects'); await new Promise(z=>setTimeout(z, 100)); });
    await add('projects', 'status', 'is', 'In Progress');
    await add('projects', 'budget', 'gte', '5000');
    let s = await text();
    if(!/ZZAf Charlie/.test(s) || /ZZAf Alpha|ZZAf Bravo/.test(s)) throw new Error('all: ' + s.slice(0, 400));
    await t.eval(async ()=>{ afSet('projects', 'match', 'any'); await new Promise(z=>setTimeout(z, 100)); });
    s = await text();
    if(!/ZZAf Alpha/.test(s) || !/ZZAf Bravo/.test(s) || !/ZZAf Charlie/.test(s)) throw new Error('any: ' + s.slice(0, 400));
    return 'all → Charlie · any → Alpha, Bravo, Charlie';
  });

  await t.step('a chip removes its condition; Clear all brings everything back', async () => {
    await t.eval(async ()=>{ afSet('projects', 'match', 'all'); await new Promise(z=>setTimeout(z, 100)); });
    const chips = await t.eval(() => document.querySelectorAll('#af_projects .af-chip').length);
    if(chips !== 2) throw new Error('chips ' + chips);
    await t.eval(async ()=>{ document.querySelectorAll('#af_projects .af-chip')[1].click(); await new Promise(z=>setTimeout(z, 150)); });
    let s = await text();
    if(!/ZZAf Alpha/.test(s) || !/ZZAf Charlie/.test(s) || /ZZAf Bravo/.test(s)) throw new Error('after chip: ' + s.slice(0, 300));
    await t.eval(async ()=>{ afClear('projects'); await new Promise(z=>setTimeout(z, 150)); });
    s = await text();
    if(!/ZZAf Alpha/.test(s) || !/ZZAf Bravo/.test(s) || !/ZZAf Charlie/.test(s)) throw new Error('after clear');
    return 'chip → In Progress only · Clear all → all three';
  });

  await t.step('Meetings: a date range on Scheduled Date', async () => {
    await go('meetings');
    await add('meetings', 'scheduledDate', 'between', '2026-12-02', '2026-12-31');
    const s = await text();
    if(!/ZZAf Review two/.test(s) || !/ZZAf Review three/.test(s) || /ZZAf Review one/.test(s)) throw new Error(s.slice(0, 400));
    await t.eval(()=>afClear('meetings'));
    return 'two and three, not one';
  });

  await t.step('fields: people by name, private fields never offered', async () => {
    const r = await t.eval(() => {
      const f = afFieldsFor([{id: 'x', name: 'A', salary: 1, bankAccountNo: '1', ifscCode: 'X', password: 'p', owner: currentUser, status: 'Active'}], 'Projects');
      return f.map(x=>x.k);
    });
    if(r.some(k=>/salary|bank|ifsc|password/i.test(k))) throw new Error(r.join(','));
    if(!r.includes('owner') || !r.includes('status')) throw new Error(r.join(','));
    return r.join(', ');
  });

  await t.step('clean up', async () => {
    await t.eval(async ()=>{
      DB.projects = DB.projects.filter(x=>!/^ZZAf /.test(x.name || '')); await save('projects');
      DB.meetings = DB.meetings.filter(x=>!/^ZZAf /.test(x.subject || '')); await save('meetings');
    });
  });
});
