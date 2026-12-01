/* TWO PEOPLE, THEIR OWN LOGINS, WORKING IN CMS AT THE SAME TIME (19-11-2026).

   The question "Somebody else changed this while you were working" kept
   reaching people who were not working on the same thing. Two real accounts,
   two separate browsers, the real save path:

     · different clients at the same moment — both saved, nobody asked;
     · different fields of the same client — both saved, nobody asked;
     · one screen holding an older copy of a client (without the colleague's
       Documents Verification) saves another field — the checklist is kept,
       nobody asked;
     · the same field of the same client set two ways — nobody is asked; the
       latest change is saved (19-11-2026), the earlier one is in the history;
     · a copy of BOSS older than the server's (as a browser can restore from
       its cache) cannot save over today's work: refused as outdated. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;

  await t.step('two RMs with their own accounts, and three clients', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE) || 'Executive';
      const P = {CMS: {view: 1, edit: 1, create: 1}, LMS: {view: 1, edit: 1}};
      const mk = name=>({id: uid('USR'), name, email: name.toLowerCase().split(' ')[0] + '.zztwo@finowise.test', role, status: 'Active', scope: 'branch',
        branch: 'Varanasi', perms: P, adminFlags: {}, createdAt: now, documents: [], notes: []});
      const a = mk('Asha ZZ'), b = mk('Bhanu ZZ');
      DB.team.push(a, b); await save('team');
      const cl = (name, rm)=>{ const c = {id: uid('CMS'), cmsName: name, rmName: rm, branch: 'Varanasi', city: 'Varanasi', createdAt: now, createdBy: rm}; initState('CMS', c); DB.clients.push(c); return c.id; };
      const c1 = cl('ZZ Two Client One', a.id), c2 = cl('ZZ Two Client Two', b.id), c3 = cl('ZZ Two Shared Client', a.id);
      await save('clients');
      const pw = {}, emails = {};
      for(const m of [a, b]){
        const r = await syncMemberAccount(m); if(!r.ok) throw new Error(r.message);
        const p = await (await fetch('/api/users/' + encodeURIComponent(m.id) + '/password', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: '{}'})).json();
        pw[m.id] = p.password; emails[m.id] = m.email;
      }
      return {a: a.id, b: b.id, c1, c2, c3, pw, emails};
    });
    return 'Asha and Bhanu, Varanasi';
  });

  /* A browser of one's own, signed in as that person. */
  const browsers = {};
  async function as(who){
    if(browsers[who]) return browsers[who];
    const ctx = await t.page.context().browser().newContext();
    const r = await ctx.request.post(t.base + '/login', {form: {email: ids.emails[who], password: ids.pw[who]}, maxRedirects: 0});
    if(![200, 302, 303].includes(r.status())) throw new Error('sign-in ' + r.status());
    const own = 'Zz-' + who.slice(-6) + '-passw0rd!';
    const ch = await ctx.request.post(t.base + '/api/me/password', {data: {password: own, confirm: own}});
    if(!ch.ok()) throw new Error('password: ' + await ch.text());
    const p = await ctx.newPage();
    p.on('pageerror', e => t.errors.push(who + ' PAGEERROR: ' + e.message));
    await p.goto(t.base + '/', {waitUntil: 'domcontentloaded'});
    await p.waitForFunction(()=>typeof DB !== 'undefined' && DB.config && document.getElementById('content') && document.getElementById('content').children.length, null, {timeout: 20000});
    await p.waitForTimeout(800);
    browsers[who] = p;
    return p;
  }
  const asked = p => p.evaluate(()=>!!document.getElementById('syncAsk'));
  const edit = (p, id, set) => p.evaluate(async ([id, set])=>{
    const c = DB.clients.find(x=>x.id === id); if(!c) return 'not in this browser';
    Object.assign(c, set); await save('clients'); return 'ok';
  }, [id, set]);
  const server = id => t.eval(async id=>JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value).find(c=>c.id === id), id);

  await t.step('the page carries its build, stamped in by the server', async () => {
    const A = await as(ids.a);
    const r = await A.evaluate(async ()=>({build: window.CRM_BUILD, stamped: !!window.CRM_BUILD_STAMPED, gate: (await (await fetch('/api/health')).json()).gate}));
    if(!r.stamped || r.build !== r.gate) throw new Error(JSON.stringify(r));
    return 'stamped ' + r.build;
  });

  await t.step('different clients at the same moment: both saved, nobody asked', async () => {
    const A = await as(ids.a), B = await as(ids.b);
    const [x, y] = await Promise.all([edit(A, ids.c1, {city: 'ZZ Sarnath'}), edit(B, ids.c2, {city: 'ZZ Lanka'})]);
    await t.wait(800);
    const [c1, c2] = [await server(ids.c1), await server(ids.c2)];
    if(x !== 'ok' || y !== 'ok' || c1.city !== 'ZZ Sarnath' || c2.city !== 'ZZ Lanka') throw new Error(JSON.stringify({x, y, c1: c1.city, c2: c2.city}));
    if(await asked(A) || await asked(B)) throw new Error('somebody was asked');
    return 'Asha → Sarnath, Bhanu → Lanka';
  });

  await t.step('different fields of the same client at the same moment: both saved, nobody asked', async () => {
    const A = await as(ids.a), B = await as(ids.b);
    await Promise.all([edit(A, ids.c3, {mobile: '9811100031'}), edit(B, ids.c3, {occupation: 'ZZ Teacher'})]);
    await t.wait(1000);
    const c = await server(ids.c3);
    if(c.mobile !== '9811100031' || c.occupation !== 'ZZ Teacher') throw new Error(JSON.stringify({mobile: c.mobile, occ: c.occupation}));
    if(await asked(A) || await asked(B)) throw new Error('somebody was asked');
    return 'mobile (Asha) and occupation (Bhanu) both kept';
  });

  await t.step('an older copy without the colleague\'s Documents Verification saves another field: checklist kept, nobody asked', async () => {
    const A = await as(ids.a), B = await as(ids.b);
    /* Bhanu's screen stops hearing about changes for a moment, as a slow
       connection or a sleeping laptop would. */
    await B.evaluate(()=>{ window._zzHold = window.liveFlush; window.liveFlush = ()=>{}; });
    await edit(A, ids.c3, {docsVerify: {answers: {'OPT-A': {v: 'Yes'}, 'OPT-B': {v: 'Yes'}}, by: ids.a}});
    await t.wait(400);
    const r = await edit(B, ids.c3, {city: 'ZZ Bhelupur'});
    await t.wait(1200);
    await B.evaluate(()=>{ if(window._zzHold) window.liveFlush = window._zzHold; });
    const c = await server(ids.c3);
    if(r !== 'ok' || c.city !== 'ZZ Bhelupur' || !c.docsVerify || !c.docsVerify.answers || c.docsVerify.answers['OPT-B'].v !== 'Yes') throw new Error(JSON.stringify({r, city: c.city, dv: c.docsVerify}));
    if(await asked(A) || await asked(B)) throw new Error('somebody was asked');
    return 'city saved, Asha\'s checklist kept';
  });

  await t.step('the same field of the same client set two ways: nobody is asked; the latest change is saved (19-11-2026)', async () => {
    const A = await as(ids.a), B = await as(ids.b);
    await B.evaluate(()=>{ window._zzHold = window.liveFlush; window.liveFlush = ()=>{}; });
    await edit(A, ids.c3, {occupation: 'ZZ Doctor'});
    await t.wait(400);
    await edit(B, ids.c3, {occupation: 'ZZ Lawyer'});
    await t.wait(800);
    await B.evaluate(()=>{ if(window._zzHold) window.liveFlush = window._zzHold; });
    const c = await server(ids.c3);
    if(await asked(A) || await asked(B)) throw new Error('somebody was asked');
    if(c.occupation !== 'ZZ Lawyer') throw new Error('the latest change was not saved: ' + c.occupation);
    return 'no question; Bhanu\'s later "Lawyer" saved';
  });

  await t.step('a copy of BOSS from before (not stamped, as a browser restores from its cache) cannot save', async () => {
    t.expectConsole(/409/);
    const A = await as(ids.a);
    const r = await A.evaluate(async id=>{
      const h = apiHeaders(); delete h['X-CRM-Stamped'];                   // exactly what a pre-stamp page sends
      const res = await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, h),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], changes: [{id, set: {city: 'ZZ From An Old Copy'}}], removed: []}})});
      return {status: res.status, body: await res.json()};
    }, ids.c3);
    const c = await server(ids.c3);
    if(r.status !== 409 || r.body.error !== 'outdated' || c.city === 'ZZ From An Old Copy') throw new Error(JSON.stringify({r, city: c.city}));
    return 'refused as outdated; nothing written';
  });

  await t.step('nothing went wrong on the pages', async () => {
    for(const p of Object.values(browsers)) await p.context().close();
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
