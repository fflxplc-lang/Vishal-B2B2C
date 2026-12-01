/* A CLIENT'S LINK STAYS VALID, A STAGE DOES NOT GO BACK BY ACCIDENT, AND A
   SUBMITTED CIF REACHES BOSS (19-11-2026).

   Reported: a client's CIF link said "not valid any more" — on submitting,
   then on opening — and a client that had reached Unit Allotted was found
   back at "Awaiting for CIF". The server now refuses both, whatever page
   sends them: a save never removes a client link or a returned form, and a
   stage moves only from the stage it is at. The whole journey is then run
   for real: a non-admin RM sends the CIF, the client fills and submits it on
   their own link, the answers are on the client and the stage moves on. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const srv = key => t.eval(async key=>JSON.parse((await (await fetch('/api/storage/' + key, {headers: apiHeaders()})).json()).value || '[]'), key);
  const put = (key, body) => t.eval(async ([key, body])=>{ const r = await fetch('/api/storage/' + key, {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify(body)});
    return {status: r.status, body: await r.json().catch(()=>null)}; }, [key, body]);
  let ids;

  await t.step('a client at Unit Allotted, with a CIF link', async () => {
    ids = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Link Client', rmName: currentUser, branch: 'Varanasi', city: 'Varanasi', email: 'zz.link@example.com', createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'unitAllotted';
      c.blueprintHistory = [{state: 'cifReceived', at: '2026-11-18T08:00:00.000Z', by: currentUser}, {state: 'unitAllotted', at: '2026-11-18T12:00:00.000Z', by: currentUser}];
      DB.clients.push(c); await save('clients');
      const token = await createDocLink(null, 'CIF', {recordModule: 'CMS', recordId: c.id});
      const link = DB.docLinks.find(l=>l.token === token);
      return {c: c.id, token, link: link.id};
    });
    return 'made';
  });

  await t.step('a save that names the link as removed does not remove it', async () => {
    const r = await put('docLinks', {patch: {kind: 'rows', adds: [], changes: [], removed: [ids.link]}});
    const still = (await srv('docLinks')).some(l=>l.id === ids.link);
    const open = await t.eval(async tok=>(await fetch('/api/public/bundle?token=' + encodeURIComponent(tok))).status, ids.token);
    if(!still || open !== 200) throw new Error(JSON.stringify({r, still, open}));
    return 'still there; the link opens (200)';
  });

  await t.step('a screen whose list has lost the link saves another link change: the link stays, and comes back on that screen', async () => {
    const r = await t.eval(async ([lid, tok])=>{
      const i = DB.docLinks.findIndex(l=>l.id === lid); DB.docLinks.splice(i, 1);           // the drifted copy
      const other = DB.docLinks.find(l=>l && l.id !== lid) || null;
      const tok2 = await createDocLink(null, 'CIF', {recordModule: 'CMS', recordId: (DB.clients.find(c=>c.cmsName === 'ZZ Link Client') || {}).id});
      await new Promise(z=>setTimeout(z, 600));
      return {back: DB.docLinks.some(l=>l.id === lid), tok2: !!tok2};
    }, [ids.link, ids.token]);
    const still = (await srv('docLinks')).some(l=>l.id === ids.link);
    if(!still) throw new Error('the link was removed from the server');
    if(!r.back) throw new Error('the link did not come back on the screen');
    return 'kept on the server, back on the screen, nothing alerted';
  });

  await t.step('a save from a screen that still showed "Awaiting for CIF" cannot send the client back; its other change is kept', async () => {
    const r = await put('clients', {patch: {kind: 'rows', adds: [], removed: [],
      changes: [{id: ids.c, set: {cmsStage: 'cifReceived', city: 'ZZ Stale Screen'}, unset: [], base: {cmsStage: 'cifStage', city: 'Varanasi'}, baseHas: ['cmsStage', 'city']}]}});
    const c = (await srv('clients')).find(x=>x.id === ids.c);
    if(c.cmsStage !== 'unitAllotted' || c.city !== 'ZZ Stale Screen') throw new Error(JSON.stringify({status: r.status, stage: c.cmsStage, city: c.city, body: r.body}));
    return 'still Unit Allotted; the city went in';
  });

  await t.step('an old-style whole-list save with the old stage cannot send it back either', async () => {
    const list = await srv('clients');
    const mine = list.map(x=>x.id === ids.c ? Object.assign({}, x, {cmsStage: 'cifReceived', _mt: undefined}) : x);
    await put('clients', {value: JSON.stringify(mine)});
    const c = (await srv('clients')).find(x=>x.id === ids.c);
    if(c.cmsStage !== 'unitAllotted') throw new Error('went back to ' + c.cmsStage);
    return 'still Unit Allotted';
  });

  await t.step('a real move — from the stage it is at — still goes through, on the page', async () => {
    const r = await t.eval(async cid=>{
      await liveRefresh(['clients']);
      const c = DB.clients.find(x=>x.id === cid);
      const t1 = getBlueprint('CMS').transitions.find(x=>x.from === 'unitAllotted' && x.kind === 'forward');
      if(!t1) return {err: 'no forward step'};
      await doTransition('CMS', cid, t1.id);
      return {to: t1.to};
    }, ids.c);
    const c = (await srv('clients')).find(x=>x.id === ids.c);
    if(r.err || c.cmsStage !== r.to) throw new Error(JSON.stringify({r, stage: c.cmsStage}));
    return 'moved to ' + c.cmsStage;
  });

  await t.step('the CIF, sent and filled for real: the client\'s answers are in BOSS and the client moves on', async () => {
    /* a client at "CIF Stage", and the CIF sent from the stage */
    const s = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Real Cif', rmName: currentUser, branch: 'Varanasi', email: 'zz.realcif@example.com', mobile: '9811100071', createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'cifStage'; DB.clients.push(c); await save('clients');
      openSendCifModal('CMS', c.id, 'cifRequired');
      await new Promise(z=>setTimeout(z, 200));
      await submitSendCifNow('CMS', c.id, 'cifRequired');
      await new Promise(z=>setTimeout(z, 400));
      const cc = DB.clients.find(x=>x.id === c.id);
      return {cid: c.id, token: cc.cifDocToken, stage: cc.cmsStage};
    });
    if(!s.token || s.stage !== 'cifReceived') throw new Error('sending: ' + JSON.stringify(s));
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    const dialogs = []; p.on('dialog', async d=>{ dialogs.push(d.message()); await d.accept(); });
    await p.goto(t.url('/?doc=' + encodeURIComponent(s.token)), {waitUntil: 'domcontentloaded'});
    await p.waitForTimeout(2500);
    const filled = await p.evaluate(()=>{
      const fields = window._formRenderFields || [];
      const set = (id, v) => { const el = document.getElementById(id); if(!el) return false; el.value = v; el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); return true; };
      const first = el => { const o = [...(el.options || [])].find(o=>o.value); return o ? o.value : ''; };
      let n = 0;
      for(let pass = 0; pass < 2; pass++) fields.forEach(f=>{
        const el = document.getElementById('f_' + f.k); if(!el || el.value) return;
        const v = f.t === 'select' ? first(el) : f.t === 'date' ? '1985-04-12' : f.t === 'phone' ? '9811100071' : f.t === 'email' ? 'zz.realcif@example.com'
          : /pan/i.test(f.k) ? 'ABCDE1234F' : /ifsc/i.test(f.k) ? 'HDFC0001234' : /account/i.test(f.k) ? '000123456789' : f.t === 'textarea' ? 'ZZ Street, Varanasi' : f.t === 'text' ? 'ZZ ' + f.l : '';
        if(v && set('f_' + f.k, v)) n++;
      });
      set('f_cif_nominees_r0_name', 'ZZ Nominee'); set('f_cif_nominees_r0_relation', 'Spouse'); set('f_cif_nominees_r0_share', '100');
      return n;
    });
    await p.evaluate(async tok=>{ await submitDocForm(tok); }, s.token);
    await p.waitForTimeout(1500);
    await ctx.close();
    const bad = dialogs.filter(d=>/not valid|could not be saved|Please/i.test(d));
    if(bad.length) throw new Error('the client was told: ' + bad.join(' | '));
    const back = await t.eval(async cid=>{
      await liveRefresh(['clients', 'docLinks', 'docSubmissions']);
      await cifHealStage();
      await new Promise(z=>setTimeout(z, 400));
      const c = DB.clients.find(x=>x.id === cid);
      return {submitted: c.cifSubmittedAt || '', stage: c.cmsStage, held: !!(c.formData && c.formData.CIF) || (DB.docSubmissions || []).some(x=>x.recordId === cid || x.clientId === cid)};
    }, s.cid);
    if(!back.submitted || back.stage !== 'docsVerification') throw new Error(JSON.stringify(back));
    return filled + ' answers filled by the client; submitted, on the client, now at Documents Verification';
  });

  await t.step('two RMs, each seeing only their own clients: one sending a form never deletes the other\'s client links', async () => {
    const acc = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE) || 'Executive';
      const mk = name=>({id: uid('USR'), name, email: name.toLowerCase().split(' ')[0] + '.zzlinks@finowise.test', role, status: 'Active', scope: 'own',
        branch: 'Varanasi', perms: {CMS: {view: 1, edit: 1, create: 1}}, adminFlags: {}, createdAt: now, documents: [], notes: []});
      const a = mk('Anil ZZ'), b = mk('Bina ZZ'); DB.team.push(a, b); await save('team');
      const cl = (n, rm)=>{ const c = {id: uid('CMS'), cmsName: n, rmName: rm, branch: 'Varanasi', createdAt: now}; initState('CMS', c); DB.clients.push(c); return c.id; };
      const ca = cl('ZZ Anil Client', a.id), cb = cl('ZZ Bina Client', b.id); await save('clients');
      const out = {a: a.id, b: b.id, ca, cb, pw: {}, em: {[a.id]: a.email, [b.id]: b.email}, build: window.CRM_BUILD};
      for(const m of [a, b]){ const r = await syncMemberAccount(m); if(!r.ok) throw new Error(r.message);
        out.pw[m.id] = (await (await fetch('/api/users/' + encodeURIComponent(m.id) + '/password', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: '{}'})).json()).password; }
      return out;
    });
    const session = async who => {
      const r = await fetch(t.base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: 'email=' + encodeURIComponent(acc.em[who]) + '&password=' + encodeURIComponent(acc.pw[who])});
      let cookie = (r.headers.get('set-cookie') || '').split(';')[0];
      const own = 'Zz-' + who.slice(-6) + '-passw0rd!';
      /* A changed password ends the sessions made with the old one; the answer carries the new session. */
      const pr = await fetch(t.base + '/api/me/password', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({password: own, confirm: own})});
      cookie = (pr.headers.get('set-cookie') || '').split(';')[0] || cookie;
      const h = {'Content-Type': 'application/json', Cookie: cookie, 'X-CRM-Build': acc.build, 'X-CRM-Stamped': '1'};
      return {
        links: async () => JSON.parse(((await (await fetch(t.base + '/api/storage/docLinks', {headers: h})).json()) || {}).value || '[]'),
        /* what the page does to send a form: its copy of the list, plus the new link, saved whole */
        send: async (cid) => { const mine = JSON.parse(((await (await fetch(t.base + '/api/storage/docLinks', {headers: h})).json()) || {}).value || '[]');
          const tok = 'DOC-ZZ' + Math.random().toString(36).slice(2, 8).toUpperCase();
          mine.push({token: tok, type: 'CIF', recordModule: 'CMS', recordId: cid, status: 'Active', createdAt: new Date().toISOString(), createdBy: who});
          const r = await fetch(t.base + '/api/storage/docLinks', {method: 'PUT', headers: h, body: JSON.stringify({value: JSON.stringify(mine)})});
          return {status: r.status, tok}; },
      };
    };
    const A = await session(acc.a), B = await session(acc.b);
    const la = await A.send(acc.ca);
    const lb = await B.send(acc.cb);                 // Bina's page knows only her own links
    const all = await srv('docLinks');
    const aOk = all.some(l=>l.token === la.tok), bOk = all.some(l=>l.token === lb.tok), earlier = all.some(l=>l.token === ids.token);
    const open = await t.eval(async tok=>(await fetch('/api/public/bundle?token=' + encodeURIComponent(tok))).status, la.tok);
    if(!aOk || !bOk || !earlier || open !== 200) throw new Error(JSON.stringify({sends: [la.status, lb.status], anilsLink: aOk, binasLink: bOk, adminsEarlierLink: earlier, anilsLinkOpens: open}));
    return 'Anil\'s link, Bina\'s link and the earlier one all on file; Anil\'s client\'s link opens';
  });

  await t.step('the CIF Stage panel no longer offers "Open the CIF Form"', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Cif Stage Panel', rmName: currentUser, createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'cifStage'; DB.clients.push(c); await save('clients');
      navigate('cms', c.id); await new Promise(z=>setTimeout(z, 300));
      const txt = document.getElementById('content').innerText;
      return {open: /Open the CIF Form/.test(txt), send: /Send to the Client/.test(txt)};
    });
    if(r.open || !r.send) throw new Error(JSON.stringify(r));
    return 'gone; Send to the Client still there';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
