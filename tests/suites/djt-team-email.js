/* DJT LETTERS: DESIGNED EMAIL + DEPARTMENT-WISE TEAM REPORTS (09-12-2026).

   1 The 9 o'clock DJT letter is an HTML email (brand header, logo inside the mail, summary tiles, target
     vs actual, completed / pending, achievements and areas for improvement) with the plain text kept
     as its alternative, so the old content is all still there.
   2 A manager is also sent the day of everyone below them in the reporting line, directly or further
     down, one email per department. Nothing is hard-coded: departments come from Setup, the line from
     managerIds / parentUserId. Synthetic data only. */
const {suite} = require('../lib/harness');

/* The HTML part of a raw message. */
function htmlOf(raw){
  const m = /Content-Type: text\/html; charset=UTF-8\r?\nContent-Transfer-Encoding: base64\r?\n\r?\n([A-Za-z0-9+/=\r\n]+)/.exec(raw || '');
  return m ? Buffer.from(m[1].replace(/\s+/g, ''), 'base64').toString('utf8') : '';
}

suite({mail: true}, async t => {
  await t.home();
  const today = await t.eval(() => new Date().toISOString().slice(0, 10));
  const run = hhmm => t.eval(async when => {
    const r = await fetch('/api/reminders/run', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({at: when})});
    return (await r.json()).log;
  }, today + 'T' + hhmm + ':00Z');

  await t.eval(async () => {
    DB.config.departments = (DB.config.departments || []).filter(d => !/^ZZ /.test(d.name || ''))
      .concat([{id: 'DEP-ZZS', name: 'ZZ Sales'}, {id: 'DEP-ZZO', name: 'ZZ Operations'}]);
    DB.config.general = Object.assign({}, DB.config.general, {djtDailyEmail: true});
    await save('config');
    const mk = (key, name, extra) => Object.assign({id: 'USR-ZZ' + key, name, email: 'zz.' + key.toLowerCase() + '@example.com', role: 'Relationship Manager', status: 'Active',
      perms: fullPerms(true), adminFlags: fullAdminFlags(false), documents: [], notes: [], createdAt: new Date().toISOString()}, extra);
    const people = [
      mk('BOSS', 'ZZ Boss Head', {designation: 'Director'}),
      mk('MID', 'ZZ Mid Sales', {departments: ['DEP-ZZS'], managerIds: ['USR-ZZBOSS'], designation: 'Sales Manager'}),
      mk('A', 'ZZ Asha Sales', {departments: ['DEP-ZZS'], managerIds: ['USR-ZZMID']}),
      mk('B', 'ZZ Bala Ops', {departments: ['DEP-ZZO'], parentUserId: 'USR-ZZBOSS'}),
      mk('C', 'ZZ Chitra Ops', {department: 'ZZ Operations', managerIds: ['USR-ZZB']}),
      mk('IDLE', 'ZZ Idle Sales', {departments: ['DEP-ZZS'], managerIds: ['USR-ZZMID']}),
      mk('X', 'ZZ Loop X', {managerIds: ['USR-ZZY']}), mk('Y', 'ZZ Loop Y', {managerIds: ['USR-ZZX']}),
    ];
    DB.team = DB.team.filter(x => !/^ZZ /.test(x.name || '')).concat(people);
    await save('team');
    const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10), d = new Date().toISOString().slice(0, 10);
    const task = (who, due, title, st) => ({id: uid('DST'), taskType: 'ZZ Type', description: title, assignTo: who, assignedDate: y, dueDate: due,
      overallStatus: st, urgencyLevel: 'Medium', createdBy: who, createdAt: new Date().toISOString()});
    DB.tasks = (DB.tasks || []).filter(x => !/^ZZ /.test(x.description || '')).concat([
      task('USR-ZZBOSS', d, 'ZZ Boss today', 'Not Started'),
      task('USR-ZZMID', y, 'ZZ Mid done', 'Completed'),
      task('USR-ZZA', y, 'ZZ Asha done', 'Completed'), task('USR-ZZA', y, 'ZZ Asha open <b>', 'In Progress'),
      task('USR-ZZB', y, 'ZZ Bala done', 'Completed'),
      task('USR-ZZC', y, 'ZZ Chitra open', 'Not Started'),
      task('USR-ZZX', y, 'ZZ X done', 'Completed'), task('USR-ZZY', y, 'ZZ Y done', 'Completed')]);
    await save('tasks');
    DB.djtEntries = (DB.djtEntries || []).concat([{id: uid('DJT'), userId: 'USR-ZZA', date: y, learning: 'ZZ learned NAV files', breakdown: 'ZZ missed a call', breakthrough: 'ZZ closed two SIPs'}]);
    await save('djtEntries');
  });

  let mails;
  await t.step('at nine: everyone with a day gets their own letter, now as a designed HTML email with the text kept', async () => {
    t.mail.clear();
    await run('09:00');
    await t.wait(1500);
    mails = t.mail.received.slice();
    const own = mails.find(m => m.to.join(',').includes('zz.a@') && /^Your day/.test(m.subject));
    if(!own) throw new Error('no own letter: ' + mails.map(m => m.to + ' ' + m.subject).join(' ; '));
    const raw = own.body || '';
    if(!/multipart\/alternative/.test(raw) || !/multipart\/related/.test(raw) || !/Content-ID: <boss-logo>/.test(raw)) throw new Error('not multipart with an embedded logo');
    const txt = own.text;
    for(const re of [/1 of 2 done/, /ZZ Asha done/, /ZZ Asha open/, /ZZ closed two SIPs/]) if(!re.test(txt)) throw new Error('plain text lost ' + re);
    const html = htmlOf(raw);
    for(const re of [/src="cid:boss-logo"/, /Performance summary/, /Target \(planned yesterday\) <b[^>]*>2<\/b>/, /Actual \(done\) <b[^>]*>1<\/b>/, /50%/,
      /Key achievements/, /ZZ closed two SIPs/, /Areas for improvement/, /ZZ missed a call/, /ZZ Sales/, /ZZ Mid Sales/, /ZZ Asha open &lt;b&gt;/])
      if(!re.test(html)) throw new Error('HTML missing ' + re);
    if(/ZZ Asha open <b>/.test(html)) throw new Error('a title was not escaped');
    if(mails.some(m => m.to.join(',').includes('zz.idle@'))) throw new Error('a person with an empty day was mailed');
    return 'HTML + plain text, logo embedded (cid), Target 2 · Actual 1 · 50%, achievements and improvement shown';
  });

  const team = who => mails.filter(m => m.to.join(',').includes(who) && /^Team DJT/.test(m.subject));
  await t.step('the top manager gets one team email per department, covering everyone below them', async () => {
    const b = team('zz.boss@');
    const subj = b.map(m => m.subject).sort();
    if(b.length !== 2) throw new Error('boss team mails: ' + subj.join(' | '));
    const sales = b.find(m => /ZZ Sales/.test(m.subject)), ops = b.find(m => /ZZ Operations/.test(m.subject));
    if(!sales || !ops) throw new Error(subj.join(' | '));
    const sh = htmlOf(sales.body), oh = htmlOf(ops.body);
    if(!/ZZ Mid Sales/.test(sh) || !/ZZ Asha Sales/.test(sh) || /ZZ Bala Ops|ZZ Chitra Ops/.test(sh)) throw new Error('Sales mail holds the wrong people');
    if(!/ZZ Bala Ops/.test(oh) || !/ZZ Chitra Ops/.test(oh) || /ZZ Asha Sales/.test(oh)) throw new Error('Operations mail holds the wrong people');
    if(!/2 of 3 done yesterday · 2 people/.test(sales.subject)) throw new Error(sales.subject);
    if(!/Reports to ZZ Mid Sales/.test(sh) || !/Pending \(1\)/.test(sh) || !/ZZ closed two SIPs/.test(sh)) throw new Error('Sales card details missing');
    if(!/Reports to ZZ Bala Ops/.test(oh)) throw new Error('indirect report\'s manager missing');
    if(!/ZZ Asha Sales/.test(sales.text) || !/ZZ Chitra open/.test(ops.text)) throw new Error('plain text copy missing');
    return subj.join(' | ');
  });

  await t.step('a middle manager gets only their own line; people with nobody below them get no team email', async () => {
    const mid = team('zz.mid@'), b = team('zz.b@');
    if(mid.length !== 1 || !/ZZ Sales/.test(mid[0].subject) || !/1 person/.test(mid[0].subject)) throw new Error('mid: ' + mid.map(m => m.subject));
    if(/ZZ Mid Sales<\/div>/.test(htmlOf(mid[0].body)) && !/ZZ Asha Sales/.test(htmlOf(mid[0].body))) throw new Error('mid sees the wrong people');
    if(b.length !== 1 || !/ZZ Operations/.test(b[0].subject)) throw new Error('bala: ' + b.map(m => m.subject));
    for(const who of ['zz.a@', 'zz.c@']) if(team(who).length) throw new Error(who + ' got a team mail');
    const x = team('zz.x@'), y = team('zz.y@');
    if(x.length !== 1 || y.length !== 1) throw new Error('loop: ' + x.length + '/' + y.length);
    return 'Mid: Sales (Asha). Bala: Operations (Chitra). Asha, Chitra: none. A loop in the line ends.';
  });

  await t.step('once a day: the next tick sends no team email again', async () => {
    t.mail.clear();
    await run('09:30');
    await t.wait(400);
    const again = t.mail.received.filter(m => /^(Your day|Team DJT)/.test(m.subject));
    if(again.length) throw new Error('sent again: ' + again.map(m => m.subject).join(' | '));
    return 'not repeated';
  });

  await t.step('the team emails can be switched off without touching the personal letter', async () => {
    const def = await t.eval(() => { const s = settingDefs().find(x => x.key === 'general.djtTeamEmail'); return s ? s.def : null; });
    if(def !== true) throw new Error('setting missing: ' + def);
    await t.eval(async () => { DB.config.general = Object.assign({}, DB.config.general, {djtTeamEmail: false}); await save('config'); });
    t.mail.clear();
    await t.eval(async () => { await fetch('/api/reminders/run', {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({at: new Date(Date.now() + 86400000).toISOString().slice(0, 10) + 'T09:05:00Z'})}); });
    await t.wait(1200);
    const got = t.mail.received;
    if(got.some(m => /^Team DJT/.test(m.subject))) throw new Error('team mail sent while off');
    if(!got.some(m => /^Your day/.test(m.subject))) throw new Error('personal letters stopped too');
    return 'Setup › General › DJT: Team Report Email, on by default';
  });
});
