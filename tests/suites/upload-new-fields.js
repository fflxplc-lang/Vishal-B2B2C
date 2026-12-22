/* NEW FIELDS IN AN UPLOADED FILE (12-12-2026). Synthetic data only (ZZ names).

     1. a client sheet with columns no CMS field has: the question is asked ("New fields have been
        detected…"); one column is added as a new field, one mapped to an existing field, one skipped
        for good; the import fills the new field and the mapped one, and writes nothing for the skipped;
     2. the new field is everywhere at once: the client form, the CMS list's columns, the client's
        details, the advanced filter, the import template and the export;
     3. the same sheet again asks nothing (the field exists, the mapping and the skip are remembered);
     4. putting an export back with an unknown column: skipped, it is not written onto the records;
     5. somebody without Manage Fields cannot make a field — not from the question (it becomes a
        request in Approvals) and not by writing the registry to the server; an administrator's
        approval makes it. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const srv = key => t.eval(async key=>JSON.parse((await (await fetch('/api/storage/' + key, {headers: apiHeaders()})).json()).value || 'null'), key);
  const waitAsk = async (page) => { await (page || t.page).waitForSelector('#fdAsk', {timeout: 15000}); };

  await t.step('a client sheet with new columns: asked, then added / mapped / skipped, and imported', async () => {
    await t.eval(()=>{
      window._upNew = null;
      const csv = 'CMS Name (Client Name),Mobile,PAN,ZZ Hobby Club,ZZ Annual Bonus,ZZ Contact Mail,ZZ Junk Col\n'
        + 'ZZ Upload One,9811100301,ZZUPA1111A,Chess,250000,zz.one@example.com,x1\n'
        + 'ZZ Upload Two,9811100302,ZZUPB2222B,Golf,175000,zz.two@example.com,x2\n';
      navigate('import');
      window._upNew = mapImpLoad(new File([csv], 'zz-new-fields.csv', {type: 'text/csv'}), 'clients');
    });
    await waitAsk();
    const r = await t.eval(async ()=>{
      const q = document.querySelector('#fdAsk .fd-q').textContent.trim();
      const cols = [...document.querySelectorAll('#fdTable tbody tr')].map(tr=>tr.dataset.fdCol);
      const idx = c => cols.indexOf(c);
      const typeBonus = document.getElementById('fdType_' + idx('ZZ Annual Bonus')).value;
      fdSet(idx('ZZ Hobby Club'), 'action', 'add');
      fdSet(idx('ZZ Annual Bonus'), 'action', 'add');
      fdSet(idx('ZZ Contact Mail'), 'action', 'map'); fdSet(idx('ZZ Contact Mail'), 'mapTo', 'email');
      fdSet(idx('ZZ Junk Col'), 'action', 'skip'); fdSet(idx('ZZ Junk Col'), 'never', true);
      document.getElementById('fdApply').click();
      await window._upNew;
      /* the load does not wait for the answer; it lands in the import's map when given */
      for(let i = 0; i < 50 && !(mapImp && mapImp.newFields); i++) await new Promise(z=>setTimeout(z, 100));
      const cf = (DB.config.customFields.CMS || []);
      const hobby = cf.find(f=>f.l === 'ZZ Hobby Club'), bonus = cf.find(f=>f.l === 'ZZ Annual Bonus');
      const map = Object.assign({}, mapImp.map);
      await mapImpApply(); await new Promise(z=>setTimeout(z, 600));
      const stored = (await sget('clients', [])).filter(c=>/^ZZ Upload (One|Two)$/.test(c.cmsName));
      const cfgSrv = await sget('config', {});
      return {q, cols, typeBonus, hobby, bonus, map, stored: stored.map(c=>({name: c.cmsName, email: c.email, hobby: hobby && c[hobby.k], bonus: bonus && c[bonus.k],
        junk: Object.keys(c).filter(k=>/junk/i.test(k))})),
        srvHas: !!((cfgSrv.customFields || {}).CMS || []).find(f=>f.l === 'ZZ Hobby Club'),
        alias: ((cfgSrv.fieldAliases || {}).CMS || {}).zzcontactmail, ignored: (((cfgSrv.fieldDetect || {}).ignored || {}).CMS || [])};
    });
    if(r.q !== 'New fields have been detected. Would you like to add these fields to the system?') throw new Error('question: ' + r.q);
    if(r.cols.sort().join('|') !== 'ZZ Annual Bonus|ZZ Contact Mail|ZZ Hobby Club|ZZ Junk Col') throw new Error('detected: ' + r.cols);
    if(r.typeBonus !== 'number') throw new Error('Annual Bonus read as ' + r.typeBonus);
    if(!r.hobby || !r.bonus || r.bonus.t !== 'number' || !r.srvHas) throw new Error('fields not made: ' + JSON.stringify([r.hobby, r.bonus, r.srvHas]));
    if(r.map['ZZ Hobby Club'] !== r.hobby.k || r.map['ZZ Contact Mail'] !== 'email' || r.map['ZZ Junk Col']) throw new Error('map: ' + JSON.stringify(r.map));
    if(r.stored.length !== 2) throw new Error('imported: ' + JSON.stringify(r.stored) + ' map ' + JSON.stringify(r.map));
    const one = r.stored.find(x=>x.name === 'ZZ Upload One');
    if(one.hobby !== 'Chess' || Number(one.bonus) !== 250000 || one.email !== 'zz.one@example.com' || one.junk.length) throw new Error('values: ' + JSON.stringify(one));
    if(r.alias !== 'email' || r.ignored.indexOf('zzjunkcol') < 0) throw new Error('remembered: ' + JSON.stringify([r.alias, r.ignored]));
    return 'asked; ZZ Hobby Club + ZZ Annual Bonus (number) made and filled, ZZ Contact Mail → Email, ZZ Junk Col skipped for good';
  });

  await t.step('the new field shows in the form, the list, the client details, the advanced filter, the template and the export', async () => {
    const r = await t.eval(async ()=>{
      const hobby = DB.config.customFields.CMS.find(f=>f.l === 'ZZ Hobby Club');
      const c = DB.clients.find(x=>x.cmsName === 'ZZ Upload One');
      openClientForm(c.id); await new Promise(z=>setTimeout(z, 250));
      const form = document.getElementById('f_' + hobby.k); const formVal = form && form.value; closeModal();
      window._cmsView = 'clients'; navigate('cms'); await new Promise(z=>setTimeout(z, 200));
      const th = !!document.querySelector('#cmsTable th[data-fd-th="' + hobby.k + '"]');
      advState('CMS').open = true; render(); await new Promise(z=>setTimeout(z, 150));
      const adv = document.getElementById('advCf_' + hobby.k + '_CMS');
      advCfSet('CMS', hobby.k, 'Chess'); await new Promise(z=>setTimeout(z, 150));
      const filtered = [...document.querySelectorAll('#cmsTable tbody tr')].map(tr=>tr.textContent).filter(t=>/ZZ Upload/.test(t)).map(t=>/ZZ Upload One/.test(t) ? 'One' : 'Two');
      advClear('CMS'); advState('CMS').open = false;
      window._clientTab = 'overview'; navigate('cms', c.id); await new Promise(z=>setTimeout(z, 250));
      const details = [...document.querySelectorAll('.prof-card')].map(x=>x.textContent).find(x=>/Additional Fields/.test(x)) || '';
      const tmpl = bulkFieldsFor('CMS').some(f=>f.k === hobby.k);
      const exp = exportColumns(DB.clients.filter(x=>!x.deletedAt), 'CMS').indexOf(hobby.k) >= 0;
      return {formVal, th, adv: !!adv, filtered, details: details.replace(/\s+/g, ' '), tmpl, exp};
    });
    if(r.formVal !== 'Chess') throw new Error('form: ' + r.formVal);
    if(!r.th) throw new Error('not a column of the CMS list');
    if(!r.adv || r.filtered.join() !== 'One') throw new Error('advanced filter: ' + JSON.stringify([r.adv, r.filtered]));
    if(!/ZZ Hobby Club/.test(r.details) || !/Chess/.test(r.details)) throw new Error('client details: ' + r.details.slice(0, 200));
    if(!r.tmpl || !r.exp) throw new Error('template / export: ' + JSON.stringify([r.tmpl, r.exp]));
    return 'form, list column, client details, advanced filter, import template and export';
  });

  await t.step('the same sheet again asks nothing', async () => {
    const r = await t.eval(()=>{
      const headers = ['CMS Name (Client Name)', 'Mobile', 'PAN', 'ZZ Hobby Club', 'ZZ Annual Bonus', 'ZZ Contact Mail', 'ZZ Junk Col'];
      const mapped = new Set(['CMS Name (Client Name)', 'Mobile', 'PAN', 'ZZ Hobby Club', 'ZZ Annual Bonus']);
      const found = fdDetect('CMS', headers, [], mapped).map(f=>f.header);
      const map = fdApplyAliases('CMS', headers, {});
      return {found, alias: map['ZZ Contact Mail']};
    });
    if(r.found.length) throw new Error('asked again about ' + r.found);
    if(r.alias !== 'email') throw new Error('the mapping was not remembered');
    return 'nothing new; ZZ Contact Mail maps to Email by itself';
  });

  await t.step('an export put back with an unknown column: skipped, nothing stray is written', async () => {
    await t.eval(()=>{
      const c = DB.clients.find(x=>x.cmsName === 'ZZ Upload Two');
      const csv = 'id,cmsName,mobile,ZZ Legacy Code\n' + c.id + ',ZZ Upload Two,9811100302,LEG-77\n';
      window._upBack = (async ()=>{ const inp = {files: [new File([csv], 'clients_export.csv', {type: 'text/csv'})]}; await impBackPick(inp); })();
    });
    await waitAsk();
    const r = await t.eval(async ()=>{
      const cols = [...document.querySelectorAll('#fdTable tbody tr')].map(tr=>tr.dataset.fdCol);
      fdSkipAll(); await window._upBack; await new Promise(z=>setTimeout(z, 200));
      const rows = impBackState && impBackState.read && impBackState.read.sets.clients || [];
      if(impBackState) await impBackApply(); await new Promise(z=>setTimeout(z, 500));
      const c = (await sget('clients', [])).find(x=>x.cmsName === 'ZZ Upload Two') || {};
      return {cols, inPlan: rows.some(x=>'ZZ Legacy Code' in x), stray: Object.keys(c).filter(k=>/legacy/i.test(k))};
    });
    if(r.cols.join() !== 'ZZ Legacy Code') throw new Error('asked about: ' + r.cols);
    if(r.inPlan || r.stray.length) throw new Error('the skipped column was written: ' + JSON.stringify(r));
    return 'asked about ZZ Legacy Code; skipped, so not written';
  });

  await t.step('without Manage Fields: a request in Approvals, the server refuses the registry, an admin approves it', async () => {
    const who = await t.eval(async ()=>{
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE);
      const now = new Date().toISOString();
      const m = {id: uid('USR'), name: 'ZZ Field Rm', email: 'zz.field.rm@finowise.test', role, status: 'Active', designation: 'RM', department: 'Sales', team: 'Sales',
        parentUserId: DB.team[0].id, branch: DB.team[0].branch, scope: 'all', perms: {CMS: {view: 1, create: 1, edit: 1, import: 1, export: 1}},
        adminFlags: {manageModuleSettings: true}, employeeId: nextEmployeeId(), joinedAt: now, createdAt: now, documents: [], notes: []};
      DB.team.push(m); await save('team'); const r = await syncMemberAccount(m, {}); return {email: m.email, password: r.password};
    });
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    p.on('dialog', d=>d.accept().catch(()=>{}));
    await p.goto(t.url('/login'), {waitUntil: 'domcontentloaded'});
    await p.fill('#email', who.email); await p.fill('#password', who.password);
    await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
    if(new URL(p.url()).pathname === '/set-password'){
      await p.fill('#password', 'Chosen#Pass1'); await p.fill('#confirm', 'Chosen#Pass1');
      await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
    }
    await p.waitForTimeout(3000);
    await p.evaluate(()=>{
      const csv = 'CMS Name (Client Name),Mobile,ZZ Pet Name\nZZ Upload Three,9811100303,Bruno\n';
      navigate('import');
      window._upRm = mapImpLoad(new File([csv], 'zz-rm.csv', {type: 'text/csv'}), 'clients');
    });
    await waitAsk(p);
    const r = await p.evaluate(async ()=>{
      const opt = document.querySelector('[data-fd-act="0"] option[value="add"]').textContent;
      document.getElementById('fdApply').click(); await window._upRm;
      for(let i = 0; i < 50 && !(mapImp && mapImp.newFields); i++) await new Promise(z=>setTimeout(z, 100));
      const req = (await sget('fieldRequests', [])).find(x=>x.label === 'ZZ Pet Name') || null;
      /* straight to the server, bypassing the page */
      const cfg = await sget('config', {});
      cfg.customFields.CMS = (cfg.customFields.CMS || []).concat([{id: 'FLD-ZZHACK', k: 'cf_zz_hack', l: 'ZZ Hack', t: 'text', custom: true}]);
      await fetch('/api/storage/config', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(cfg)})});
      const after = await sget('config', {});
      return {opt, req, hack: (after.customFields.CMS || []).some(f=>f.k === 'cf_zz_hack'), pet: (after.customFields.CMS || []).some(f=>f.l === 'ZZ Pet Name')};
    });
    await ctx.close();
    if(!/Request this field/.test(r.opt)) throw new Error('offered: ' + r.opt);
    if(!r.req || r.req.status !== 'Pending') throw new Error('no request: ' + JSON.stringify(r.req));
    if(r.pet) throw new Error('the field was made without approval');
    if(r.hack) throw new Error('the server took a field from somebody without Manage Fields');
    const a = await t.eval(async (id)=>{
      DB.fieldRequests = await sget('fieldRequests', []);
      window._ap = {tab: 'Pending', who: 'me', cat: 'setup'}; navigate('approvals'); await new Promise(z=>setTimeout(z, 250));
      const listed = !!document.querySelector('#apTable tr[data-ap="' + id + '"]');
      await fdDecide(id, true); await new Promise(z=>setTimeout(z, 300));
      const cfg = await sget('config', {});
      const req = (await sget('fieldRequests', [])).find(x=>x.id === id) || {};
      return {listed, made: (cfg.customFields.CMS || []).some(f=>f.l === 'ZZ Pet Name'), status: req.status};
    }, r.req.id);
    if(!a.listed) throw new Error('not in Approvals');
    if(!a.made || a.status !== 'Approved') throw new Error('approval: ' + JSON.stringify(a));
    return '“Request this field” → Approvals; the server refused a registry write; approved → field made';
  });
});
