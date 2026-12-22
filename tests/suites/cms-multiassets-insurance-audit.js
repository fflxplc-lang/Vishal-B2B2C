/* CMS — MULTI-ASSETS, INSURANCE AND AUDIT MODE (12-12-2026). Synthetic data only (ZZ names).

     1. CMS › Multi-Assets: the platform dropdown is the platform master (a platform added to the
        multi-asset config appears by itself); a platform lists its clients with their platform
        client ID, AUM, SIP, transactions and status; search narrows; export writes a sheet;
     2. the client's own Multi-Assets tab shows each platform and its client ID, and the IDs are
        maintained there (written to the client's platformAccounts, audited);
     3. the Insurance tab: a policy is added with every field, listed client-wise and on CMS ›
        Insurance, filtered by provider, opened in its detail view, exported;
     4. Setup › Audit Mode (admin): the checklist is read from the platform master; ON with one
        platform narrows the CMS list, Multi-Assets and Insurance to it, and the stored client,
        holding and policy records are exactly as they were; history and last-updated are kept;
     5. a non-admin cannot change Audit Mode (the server refuses the write) and has no tab for it;
     6. Reset turns it off and every client is back. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const srv = key => t.eval(async key=>{ const j = await (await fetch('/api/storage/' + key, {headers: apiHeaders()})).json(); return JSON.parse(j.value || 'null'); }, key);

  const ids = await t.eval(async ()=>{
    const now = new Date().toISOString();
    const mk = (name, extra) => Object.assign({id: uid('CMS'), cmsName: name, rmName: currentUser, branch: me().branch || 'Varanasi',
      pan: '', mobile: '98111' + String(Math.floor(Math.random() * 1e5)).padStart(5, '0'), email: name.toLowerCase().replace(/\W+/g, '.') + '@example.com',
      kycStatus: 'Validated', createdAt: now}, extra || {});
    const a = mk('ZZ Audit Alpha', {pan: 'ZZAPA1234A', platformAccounts: [{platform: 'NJ', clientCode: 'ZZNJ001', at: now, by: currentUser}]});
    const b = mk('ZZ Audit Bravo', {pan: 'ZZBPB1234B', platformAccounts: [{platform: 'Motilal Oswal', clientCode: 'ZZMO77', at: now, by: currentUser}]});
    const c = mk('ZZ Audit Charlie', {pan: 'ZZCPC1234C'});
    [a, b, c].forEach(x=>{ initState('CMS', x); DB.clients.push(x); });
    await save('clients');
    DB.platformHoldings.push({id: uid('PHD'), key: 'zz|nj|' + a.id, clientId: a.id, platform: 'nj', product: 'MF', report: 'AUM', invested: 80000, current: 100000,
      schemes: 2, asOf: now, reportAsOn: now.slice(0, 10)});
    await save('platformHoldings');
    DB.platformSips.push({id: uid('PSP'), key: 'zz|nj|sip|' + a.id, clientId: a.id, platform: 'nj', product: 'MF', report: 'SIP', schemeName: 'ZZ Flexi Cap', amount: 5000,
      monthlyAmount: 5000, sipDate: '5', startDate: '2026-01-05', asOf: now});
    await save('platformSips');
    DB.transactions.push({id: uid('TXN'), clientId: b.id, platform: 'Motilal Oswal', product: 'Stocks', transactionType: 'Purchase', productCategory: 'Equity',
      amount: '25000', status: 'Completed', createdAt: now, createdBy: currentUser});
    await save('transactions');
    /* a platform the firm adds in Setup › Import templates: no code names it */
    DB.config.assetPlatforms = maPlatformsAll().concat([{id: 'stocks-zz-audit-house', name: 'ZZ Audit House', product: 'Stocks'}]);
    await save('config');
    caAuditInvalidate();
    return {a: a.id, b: b.id, c: c.id};
  });

  await t.step('CMS › Multi-Assets lists the platform master and every client on a platform with its client ID', async () => {
    const r = await t.eval(async (ids)=>{
      window._cmsView = 'clients'; navigate('cms'); await new Promise(z=>setTimeout(z, 200));
      const tabs = [...document.querySelectorAll('#caCmsViewTabs [data-ca-view]')].map(b=>b.textContent.trim());
      document.querySelector('#caCmsViewTabs [data-ca-view="multiassets"]').click(); await new Promise(z=>setTimeout(z, 200));
      const opts = [...document.querySelectorAll('#caMaPlatform option')].map(o=>o.textContent);
      const sel = document.getElementById('caMaPlatform');
      sel.value = 'nj'; sel.dispatchEvent(new Event('change')); await new Promise(z=>setTimeout(z, 200));
      const rows = [...document.querySelectorAll('#caMaTable tbody tr')].map(tr=>({id: tr.dataset.caClient, text: tr.textContent.replace(/\s+/g, ' ')}));
      const alpha = rows.find(x=>x.id === ids.a) || {};
      const s = document.getElementById('caMaSearch'); s.value = 'ZZNJ001'; s.dispatchEvent(new Event('input')); await new Promise(z=>setTimeout(z, 100));
      const searched = [...document.querySelectorAll('#caMaTable tbody tr')].map(tr=>tr.dataset.caClient);
      let wrote = null; const keep = window.downloadXlsx; window.downloadXlsx = (sheets, name)=>{ wrote = {name, head: sheets[0].rows[0], rows: sheets[0].rows.slice(1)}; return 1; };
      try { caMaExport(); } finally { window.downloadXlsx = keep; }
      window._caMa.q = '';
      return {tabs, opts, alpha: alpha.text || '', searched, wrote};
    }, ids);
    if(r.tabs.join('|') !== 'Clients|Multi-Assets|Insurance') throw new Error('view tabs: ' + r.tabs);
    if(!r.opts.some(o=>/^ZZ Audit House/.test(o))) throw new Error('a platform added to the config is not offered: ' + r.opts.join(', '));
    if(!r.opts.some(o=>/^NJ/.test(o)) || !r.opts.some(o=>/^Motilal Oswal/.test(o))) throw new Error('platforms missing: ' + r.opts.join(', '));
    if(!/ZZNJ001/.test(r.alpha) || !/1,00,000/.test(r.alpha) || !/5,000/.test(r.alpha) || !/Active/.test(r.alpha)) throw new Error('NJ row: ' + r.alpha);
    if(r.searched.length !== 1 || r.searched[0] !== ids.a) throw new Error('search by platform ID: ' + JSON.stringify(r.searched));
    if(!r.wrote || r.wrote.head.indexOf('Platform Client ID') < 0 || !r.wrote.rows.some(x=>x.indexOf('ZZNJ001') >= 0)) throw new Error('export: ' + JSON.stringify(r.wrote));
    return 'NJ → ZZ Audit Alpha · ZZNJ001 · ₹1,00,000 AUM · ₹5,000 SIP; search and export work';
  });

  await t.step('the client\'s Multi-Assets tab shows its platforms and maintains the platform client IDs', async () => {
    const r = await t.eval(async (ids)=>{
      window._clientTab = 'multiassets'; navigate('cms', ids.b); await new Promise(z=>setTimeout(z, 250));
      const tabOn = [...document.querySelectorAll('.prof-tabs .tab')].map(b=>b.textContent.trim()).join('|').includes('Portfolio|Multi-Assets|Insurance');
      const before = document.getElementById('caClientMa').textContent.replace(/\s+/g, ' ');
      caEditPlatformIds(ids.b); await new Promise(z=>setTimeout(z, 150));
      const n = ++window._caPidN; document.getElementById('caPidRows').insertAdjacentHTML('beforeend', window._caPidRow(n, null));
      document.getElementById('f_caPf_' + n).value = 'ZZ Audit House'; document.getElementById('f_caCode_' + n).value = 'ZZAH-9';
      await caSavePlatformIds(ids.b); await new Promise(z=>setTimeout(z, 200));
      const c = (await sget('clients', [])).find(x=>x.id === ids.b) || {};
      const audit = (DB.auditLog || []).some(x=>x.recordId === ids.b && x.action === 'Platform Client IDs Updated');
      return {tabOn, before, accounts: c.platformAccounts, audit, after: document.getElementById('caClientMa').textContent.replace(/\s+/g, ' ')};
    }, ids);
    if(!r.tabOn) throw new Error('no Multi-Assets tab on the client');
    if(!/Motilal Oswal/.test(r.before) || !/ZZMO77/.test(r.before) || !/Transacted/.test(r.before)) throw new Error('tab: ' + r.before.slice(0, 400));
    const acc = (r.accounts || []).map(a=>a.platform + ':' + a.clientCode).sort().join(',');
    if(acc !== 'Motilal Oswal:ZZMO77,ZZ Audit House:ZZAH-9') throw new Error('stored mapping: ' + acc);
    if(!r.audit) throw new Error('no audit line');
    if(!/ZZAH-9/.test(r.after)) throw new Error('not shown after saving');
    return 'Motilal Oswal · ZZMO77 shown; ZZ Audit House · ZZAH-9 added to platformAccounts and audited';
  });

  await t.step('Insurance: a policy is added with every field, listed client-wise and on CMS › Insurance, filtered and exported', async () => {
    const r = await t.eval(async (ids)=>{
      window._clientTab = 'insurance'; navigate('cms', ids.c); await new Promise(z=>setTimeout(z, 250));
      document.getElementById('caInsAdd').click(); await new Promise(z=>setTimeout(z, 150));
      const set = (k, v)=>{ const el = document.getElementById('f_caIns_' + k); el.value = v; };
      set('provider', 'LIC'); set('planName', 'ZZ Jeevan Umang'); set('category', 'Life'); set('subType', 'Endowment'); set('policyNumber', 'ZZPOL-55');
      set('insuredMembers', 'ZZ Audit Charlie (self, 40)'); set('premiumAmount', '24000'); set('premiumFrequency', 'Yearly'); set('startDate', '2025-04-01');
      set('expiryDate', '2045-04-01'); set('sumAssured', '1000000'); set('status', 'Active'); set('nomineeName', 'ZZ Nominee'); set('nomineeRelation', 'Spouse');
      set('renewalDate', '2027-04-01'); set('maturityDate', '2045-04-01'); set('maturityAmount', '1500000');
      await caInsSave(null, ids.c); await new Promise(z=>setTimeout(z, 200));
      const stored = ((await sget('insurancePolicies', [])) || []).find(p=>p.policyNumber === 'ZZPOL-55') || null;
      const tab = document.getElementById('caClientIns').textContent.replace(/\s+/g, ' ');
      window._cmsView = 'insurance'; navigate('cms'); await new Promise(z=>setTimeout(z, 200));
      const book = [...document.querySelectorAll('#caInsTable tbody tr')].map(tr=>tr.dataset.caPolicy).filter(Boolean);
      window._caIns.provider = 'tata'; render(); await new Promise(z=>setTimeout(z, 150));
      const tata = [...document.querySelectorAll('#caInsTable tbody tr[data-ca-policy]')].map(tr=>tr.dataset.caPolicy);
      window._caIns.provider = 'lic'; render(); await new Promise(z=>setTimeout(z, 150));
      const lic = [...document.querySelectorAll('#caInsTable tbody tr[data-ca-policy]')].map(tr=>tr.dataset.caPolicy);
      caInsOpen(stored && stored.id); await new Promise(z=>setTimeout(z, 150));
      const detail = (document.getElementById('caInsDetail') || {}).textContent || '';
      closeModal();
      let wrote = null; const keep = window.downloadXlsx; window.downloadXlsx = (sheets)=>{ wrote = sheets[0].rows; return 1; };
      try { caInsExport(); } finally { window.downloadXlsx = keep; }
      window._caIns.provider = ''; window._cmsView = 'clients';
      return {stored, tab, book, tata, lic, detail: detail.replace(/\s+/g, ' '), wrote: wrote && wrote.length};
    }, ids);
    const p = r.stored;
    if(!p || p.clientId !== ids.c || p.provider !== 'LIC' || p.sumAssured !== '1000000' || p.nomineeName !== 'ZZ Nominee' || p.category !== 'Life')
      throw new Error('stored: ' + JSON.stringify(p));
    if(!/ZZPOL-55/.test(r.tab) || !/24,000/.test(r.tab)) throw new Error('client tab: ' + r.tab.slice(0, 300));
    if(r.book.indexOf(p.id) < 0) throw new Error('not on CMS › Insurance');
    if(r.lic.indexOf(p.id) < 0) throw new Error('provider filter LIC lost it');
    if(r.tata.indexOf(p.id) >= 0) throw new Error('provider filter TATA still shows the LIC policy');
    if(!/ZZ Jeevan Umang/.test(r.detail) || !/Spouse/.test(r.detail) || !/15,00,000/.test(r.detail)) throw new Error('detail view: ' + r.detail.slice(0, 300));
    if(!(r.wrote > 1)) throw new Error('export wrote nothing');
    return 'LIC ZZPOL-55 stored (server), on the client tab, on CMS › Insurance, filter + detail + export';
  });

  const before = await t.eval(async (ids)=>{
    const c = await sget('clients', []), h = await sget('platformHoldings', []), p = await sget('insurancePolicies', []);
    const pick = list => JSON.stringify(list.filter(x=>[ids.a, ids.b, ids.c].indexOf(x.clientId || x.id) >= 0).sort((x, y)=>x.id < y.id ? -1 : 1));
    return {clients: c.length, holdings: h.length, policies: p.length, sig: pick(c) + pick(h) + pick(p)};
  }, ids);

  await t.step('Setup › Audit Mode: the checklist is the platform master; ON with NJ narrows CMS and leaves every record as it was', async () => {
    const r = await t.eval(async (ids)=>{
      window._caAuditDraft = null; navigate('settings', 'auditmode'); await new Promise(z=>setTimeout(z, 250));
      const boxes = [...document.querySelectorAll('[data-ca-platform]')].map(b=>b.dataset.caPlatform);
      const cats = [...document.querySelectorAll('[data-ca-cat]')].map(b=>b.dataset.caCat);
      document.getElementById('caAuditOn').click(); await new Promise(z=>setTimeout(z, 100));
      document.querySelector('[data-ca-platform="nj"]').click(); await new Promise(z=>setTimeout(z, 100));
      ['clientMaster', 'platformClientId', 'aum', 'insurance'].forEach(k=>document.querySelector('[data-ca-cat="' + k + '"]').click());
      await new Promise(z=>setTimeout(z, 100));
      await caAuditSave(); await new Promise(z=>setTimeout(z, 250));
      const stored = await sget('auditMode', {});
      const page = {by: document.getElementById('caAuditBy').textContent, at: document.getElementById('caAuditAt').textContent,
        scope: document.getElementById('caAuditScope').textContent, hist: document.querySelectorAll('#caAuditHistory tbody tr').length,
        findings: !!document.getElementById('caAuditFindings')};
      const vis = visibleRecords(DB.clients, c=>c.rmName, c=>c.branch).map(c=>c.id);
      window._cmsView = 'clients'; navigate('cms'); await new Promise(z=>setTimeout(z, 200));
      const banner = !!document.getElementById('caAuditBanner');
      const listed = [...document.querySelectorAll('#cmsTable tbody tr')].map(tr=>tr.textContent).join(' ');
      window._cmsView = 'multiassets'; navigate('cms'); await new Promise(z=>setTimeout(z, 200));
      const maOpts = [...document.querySelectorAll('#caMaPlatform option')].map(o=>o.value).filter(Boolean);
      window._cmsView = 'insurance'; navigate('cms'); await new Promise(z=>setTimeout(z, 200));
      const pols = [...document.querySelectorAll('#caInsTable tbody tr[data-ca-policy]')].length;
      window._cmsView = 'clients';
      return {boxes, cats, stored, page, vis: {a: vis.includes(ids.a), b: vis.includes(ids.b), c: vis.includes(ids.c), n: vis.length}, banner, listed, maOpts, pols};
    }, ids);
    if(!r.boxes.includes('zz audit house') || !r.boxes.includes('nj') || !r.boxes.includes('lic')) throw new Error('checklist: ' + r.boxes.join(', '));
    if(r.cats.length !== 9) throw new Error('categories: ' + r.cats);
    if(!r.stored.on || r.stored.platforms.join() !== 'nj' || r.stored.categories.length !== 4 || !r.stored.updatedBy || !(r.stored.history || []).length)
      throw new Error('stored: ' + JSON.stringify(r.stored));
    if(r.page.by === '—' || r.page.at === '—' || !/1 clients/.test(r.page.scope) || r.page.hist < 1 || !r.page.findings) throw new Error('page: ' + JSON.stringify(r.page));
    if(!r.vis.a || r.vis.b || r.vis.c || r.vis.n !== 1) throw new Error('visible clients: ' + JSON.stringify(r.vis));
    if(!r.banner || !/ZZ Audit Alpha/.test(r.listed) || /ZZ Audit Bravo|ZZ Audit Charlie/.test(r.listed)) throw new Error('CMS list: banner ' + r.banner + ' · ' + r.listed.slice(0, 200));
    if(r.maOpts.join() !== 'nj') throw new Error('Multi-Assets platforms in audit: ' + r.maOpts);
    if(r.pols !== 0) throw new Error('a LIC policy shows while only NJ is in the audit');
    const after = await t.eval(async (ids)=>{
      const c = await sget('clients', []), h = await sget('platformHoldings', []), p = await sget('insurancePolicies', []);
      const pick = list => JSON.stringify(list.filter(x=>[ids.a, ids.b, ids.c].indexOf(x.clientId || x.id) >= 0).sort((x, y)=>x.id < y.id ? -1 : 1));
      return {clients: c.length, holdings: h.length, policies: p.length, sig: pick(c) + pick(h) + pick(p)};
    }, ids);
    if(after.clients !== before.clients || after.holdings !== before.holdings || after.policies !== before.policies || after.sig !== before.sig)
      throw new Error('records changed: ' + JSON.stringify([before.clients, after.clients, before.holdings, after.holdings, before.policies, after.policies]));
    return 'ON · NJ only: CMS shows ZZ Audit Alpha alone, Multi-Assets offers NJ, no LIC policy; stored records unchanged';
  });

  await t.step('a non-admin cannot change Audit Mode, and has no tab for it', async () => {
    const who = await t.eval(async ()=>{
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE);
      const now = new Date().toISOString();
      const m = {id: uid('USR'), name: 'ZZ Audit Rm', email: 'zz.audit.rm@finowise.test', role, status: 'Active', designation: 'RM', department: 'Sales', team: 'Sales',
        parentUserId: DB.team[0].id, branch: DB.team[0].branch, scope: 'all', perms: {CMS: {view: 1, create: 1, edit: 1, export: 1}},
        adminFlags: {manageModuleSettings: true}, employeeId: nextEmployeeId(), joinedAt: now, createdAt: now, documents: [], notes: []};
      DB.team.push(m); await save('team'); const r = await syncMemberAccount(m, {}); return {email: m.email, password: r.password};
    });
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    await p.goto(t.url('/login'), {waitUntil: 'domcontentloaded'});
    await p.fill('#email', who.email); await p.fill('#password', who.password);
    await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
    if(new URL(p.url()).pathname === '/set-password'){
      await p.fill('#password', 'Chosen#Pass1'); await p.fill('#confirm', 'Chosen#Pass1');
      await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
    }
    await p.waitForTimeout(3000);
    const r = await p.evaluate(async ()=>{
      const res = await fetch('/api/storage/auditMode', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()),
        body: JSON.stringify({value: JSON.stringify({on: false, platforms: [], categories: []})})});
      const del = await fetch('/api/storage/auditMode', {method: 'DELETE', headers: apiHeaders()});
      navigate('settings', 'auditmode'); await new Promise(z=>setTimeout(z, 250));
      return {status: res.status, del: del.status, page: !!document.getElementById('caAuditSetup'), sawBanner: (()=>{ window._cmsView = 'clients'; navigate('cms'); return !!document.getElementById('caAuditBanner'); })()};
    });
    await ctx.close();
    const stored = await srv('auditMode');
    if(r.status !== 403) throw new Error('the server took the write: ' + r.status);
    if(r.del === 200) throw new Error('the server let them delete it');
    if(r.page) throw new Error('the Audit Mode screen opened for a non-admin');
    if(!stored || !stored.on) throw new Error('Audit Mode was changed by a non-admin');
    if(!r.sawBanner) throw new Error('the audit scope did not reach the non-admin\'s CMS');
    return 'PUT ' + r.status + ', DELETE ' + r.del + ', no screen; still ON, and their CMS shows the audit banner';
  });

  await t.step('Reset turns Audit Mode off and every client is back', async () => {
    const r = await t.eval(async (ids)=>{
      window.confirm = ()=>true;
      navigate('settings', 'auditmode'); await new Promise(z=>setTimeout(z, 200));
      await caAuditReset(); await new Promise(z=>setTimeout(z, 200));
      const stored = await sget('auditMode', {});
      const vis = visibleRecords(DB.clients, c=>c.rmName, c=>c.branch).map(c=>c.id);
      window._cmsView = 'clients'; navigate('cms'); await new Promise(z=>setTimeout(z, 200));
      return {on: stored.on, pf: stored.platforms.length, hist: (stored.history || []).map(h=>h.action), all: [ids.a, ids.b, ids.c].every(id=>vis.includes(id)),
        banner: !!document.getElementById('caAuditBanner')};
    }, ids);
    if(r.on || r.pf || !r.all || r.banner) throw new Error(JSON.stringify(r));
    if(r.hist.join() !== 'Turned on,Reset') throw new Error('history: ' + r.hist);
    return 'OFF, scope cleared, history: ' + r.hist.join(' → ');
  });
});
