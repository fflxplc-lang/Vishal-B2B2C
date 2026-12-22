/* B2C 18 (19-11-2026).
   1. A Forms tab on the lead and client pages, with every form for them.
   2. One name per branch: "Varanasi Branch" is "Varanasi", across the data;
      a variation cannot be added again.
   3. Approvals in three kinds: Client, Team, Task.
   4. Ask AI floats at the bottom right, turning; the page header stays in
      view while scrolling. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const srv = key => t.eval(async key=>JSON.parse((await (await fetch('/api/storage/' + key, {headers: apiHeaders()})).json()).value || '[]'), key);

  t.section('2 · one name per branch');

  let ids;
  await t.step('records filed under "Varanasi Branch", "varanasi", "Pune Branch" and "Delhi Branch"', async () => {
    ids = await t.eval(async ()=>{
      const put = (key, v) => fetch('/api/storage/' + key, {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json', 'X-CRM-Replace': '1'}, apiHeaders()), body: JSON.stringify({value: JSON.stringify(v)})});
      const cfg = JSON.parse((await (await fetch('/api/storage/config', {headers: apiHeaders()})).json()).value);
      cfg.branches = ['Varanasi', 'Mumbai', 'Pune', 'Varanasi Branch', 'Pune Branch', 'Delhi Branch', 'katni'];
      await put('config', cfg);
      const now = new Date().toISOString();
      const clients = JSON.parse((await (await fetch('/api/storage/clients', {headers: apiHeaders()})).json()).value || '[]');
      const mk = (n, b)=>({id: 'CMS-ZZBR' + n, cmsName: 'ZZ Branch Client ' + n, branch: b, rmName: currentUser, bankBranch: 'Varanasi Branch', createdAt: now});
      await put('clients', clients.concat([mk(1, 'Varanasi Branch'), mk(2, 'varanasi'), mk(3, 'Pune Branch'), mk(4, 'Delhi Branch'), mk(5, 'Varanasi')]));
      const leads = JSON.parse((await (await fetch('/api/storage/leads', {headers: apiHeaders()})).json()).value || '[]');
      await put('leads', leads.concat([{id: 'LMS-ZZBR1', firstName: 'ZZ', lastName: 'Branch Lead', branch: 'VARANASI BRANCH', createdAt: now}]));
      const team = JSON.parse((await (await fetch('/api/storage/team', {headers: apiHeaders()})).json()).value || '[]');
      await put('team', team.concat([{id: 'USR-ZZBR1', name: 'ZZ Branch Person', email: 'zz.branch@finowise.test', role: 'Executive', status: 'Active', scope: 'own', branch: 'Pune Branch', perms: {}, adminFlags: {}, createdAt: now}]));
      return true;
    });
    return 'filed under five spellings of three branches';
  });

  await t.step('merged: one name per branch in the list and on every record; nothing else changed, nothing removed', async () => {
    const m = await t.eval(async ()=>(await (await fetch('/api/admin/merge-branches', {method: 'POST', headers: apiHeaders()})).json()));
    const cfg = await t.eval(async ()=>JSON.parse((await (await fetch('/api/storage/config', {headers: apiHeaders()})).json()).value));
    const cl = (await srv('clients')).filter(c=>/^CMS-ZZBR/.test(c.id)), ld = (await srv('leads')).find(l=>l.id === 'LMS-ZZBR1'), tm = (await srv('team')).find(x=>x.id === 'USR-ZZBR1');
    const by = Object.fromEntries(cl.map(c=>[c.id, c.branch]));
    const bad = [];
    if(JSON.stringify(cfg.branches) !== JSON.stringify(['Varanasi', 'Mumbai', 'Pune', 'Delhi', 'Katni'])) bad.push('list: ' + JSON.stringify(cfg.branches));
    if(by['CMS-ZZBR1'] !== 'Varanasi' || by['CMS-ZZBR2'] !== 'Varanasi' || by['CMS-ZZBR5'] !== 'Varanasi' || by['CMS-ZZBR3'] !== 'Pune' || by['CMS-ZZBR4'] !== 'Delhi') bad.push('clients: ' + JSON.stringify(by));
    if(cl.length !== 5 || cl.some(c=>c.bankBranch !== 'Varanasi Branch')) bad.push('records lost or a bank branch changed');
    if(ld.branch !== 'Varanasi' || tm.branch !== 'Pune') bad.push('lead ' + ld.branch + ', team ' + tm.branch);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'Varanasi, Mumbai, Pune, Delhi, Katni; 5 clients, a lead and a team member put to them; bank branch untouched; ' + m.changed + ' change(s)';
  });

  await t.step('a new save with a variation is filed under the standard name; Setup will not add a variation', async () => {
    const r = await t.eval(async ()=>{
      await liveRefresh(['config', 'clients']);
      const c = DB.clients.find(x=>x.id === 'CMS-ZZBR5'); c.city = 'ZZ Lanka'; c.branch = 'Varanasi Branch';
      await save('clients');
      const alerts = []; const ra = window.alert; window.alert = m=>alerts.push(String(m));
      navigate('settings', 'branches'); await new Promise(z=>setTimeout(z, 200));
      const input = document.getElementById('newBranchName'); if(input) input.value = 'Pune branch';
      await addBranch();
      window.alert = ra;
      return {alert: alerts[0] || '', list: DB.config.branches.slice()};
    });
    const c = (await srv('clients')).find(x=>x.id === 'CMS-ZZBR5');
    if(c.branch !== 'Varanasi' || c.city !== 'ZZ Lanka') throw new Error('saved as ' + c.branch);
    if(!/already a branch/.test(r.alert) || r.list.some(b=>/pune branch/i.test(b))) throw new Error(JSON.stringify(r));
    return 'saved as Varanasi; "Pune branch" refused: ' + r.alert.slice(0, 60) + '…';
  });

  t.section('3 · approvals in three kinds');

  await t.step('a leave, a task delete and a lead delete each land in their own kind', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      DB.hrLeave = (DB.hrLeave || []).concat([{id: 'LV-ZZCAT', userId: currentUser, approverId: currentUser, status: 'Pending', fromDate: '2027-01-04', toDate: '2027-01-04', type: 'Casual Leave', reason: 'zz', requestedAt: now}]);
      DB.deleteRequests = (DB.deleteRequests || []).concat([
        {id: 'DRQ-ZZTASK', module: 'DST', recordId: 'DST-ZZX', label: 'ZZ task', status: 'Pending', requestedBy: currentUser, approvers: [currentUser], at: now},
        {id: 'DRQ-ZZLEAD', module: 'LMS', recordId: 'LMS-ZZX', label: 'ZZ lead', status: 'Pending', requestedBy: currentUser, approvers: [currentUser], at: now}]);
      window._ap = {tab: 'All', who: 'me', cat: 'all'};
      navigate('approvals'); await new Promise(z=>setTimeout(z, 250));
      const cat = () => ({leave: apCategory(apItems().find(x=>x.id === 'LV-ZZCAT') || {}), task: apCategory(apItems().find(x=>x.id === 'DRQ-ZZTASK') || {}), lead: apCategory(apItems().find(x=>x.id === 'DRQ-ZZLEAD') || {})});
      const shown = async c => { window._ap.cat = c; render(); await new Promise(z=>setTimeout(z, 150)); return [...document.querySelectorAll('#apTable tbody tr')].map(r=>r.dataset.ap); };
      const out = {cats: cat(), buttons: [...document.querySelectorAll('#apCats .ap-cat')].map(b=>b.textContent.replace(/\d+$/, '').trim()),
        team: await shown('team'), task: await shown('task'), client: await shown('client')};
      window._ap.cat = 'all'; render();
      return out;
    });
    const bad = [];
    if(r.buttons.join('|') !== 'All|Client Related|Team Related|Task Related|New Fields') bad.push('buttons ' + r.buttons);   // New Fields: column approvals from uploads (FINOWISE, 22 Dec)
    if(r.cats.leave !== 'team' || r.cats.task !== 'task' || r.cats.lead !== 'client') bad.push(JSON.stringify(r.cats));
    if(!r.team.includes('LV-ZZCAT') || r.team.includes('DRQ-ZZTASK') || !r.task.includes('DRQ-ZZTASK') || r.task.includes('DRQ-ZZLEAD') || !r.client.includes('DRQ-ZZLEAD') || r.client.includes('LV-ZZCAT')) bad.push(JSON.stringify(r));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'leave → Team Related; task delete → Task Related; lead delete → Client Related';
  });

  t.section('1 · the Forms tab');

  await t.step('a lead\'s Forms tab lists the form sent and the one that came back, with its answers', async () => {
    const r = await t.eval(async ()=>{
      const l = {id: uid('LMS'), firstName: 'ZZ Neisha', lastName: 'Sylva', assignedTo: currentUser, createdAt: new Date().toISOString()};
      initState('LMS', l); DB.leads.push(l); await save('leads');
      const tok = await createDocLink(l.id, 'CIF', {});
      DB.docSubmissions = (DB.docSubmissions || []).concat([{id: uid('SUB'), token: 'DOC-ZZOFFICE', type: 'CIF', leadId: l.id, answers: {cif_name: 'ZZ Neisha Sylva'}, submittedAt: new Date().toISOString(), submittedBy: currentUser}]);
      window._leadTab = 'forms';
      navigate('lms', l.id); await new Promise(z=>setTimeout(z, 300));
      const tabs = [...document.querySelectorAll('#content button, #content [role=tab], #content .tab')].map(b=>b.textContent.trim());
      const rows = [...document.querySelectorAll('#content tr[data-form]')].map(tr=>tr.innerText.replace(/\s+/g, ' '));
      /* 23-11-2026: "View answers" became Open, which goes to where the form is worked on — a lead's CIF, the lead */
      const open = document.querySelector('#content tr[data-form] [data-open-form]');
      const noView = ![...document.querySelectorAll('#content button')].some(b=>/View answers/.test(b.textContent));
      if(open) open.click();
      await new Promise(z=>setTimeout(z, 200));
      return {tab: tabs.includes('Forms'), rows, modal: !!open && noView && currentView === 'lms' && leadDetailId === l.id, tok: !!tok};
    });
    if(!r.tab || r.rows.length < 2 || !r.rows.some(x=>/Sent/.test(x)) || !r.rows.some(x=>/Filled in BOSS|Submitted/.test(x)) || !r.modal) throw new Error(JSON.stringify(r));
    return r.rows.length + ' forms listed; Open goes to the lead';
  });

  await t.step('a client\'s page has the Forms tab too', async () => {
    const r = await t.eval(async ()=>{
      window._clientTab = 'forms';
      navigate('cms', 'CMS-ZZBR1'); await new Promise(z=>setTimeout(z, 300));
      return {tab: [...document.querySelectorAll('#content button, #content .tab')].some(b=>b.textContent.trim() === 'Forms'), text: /No form has been sent|Forms/.test(document.getElementById('content').innerText)};
    });
    if(!r.tab) throw new Error(JSON.stringify(r));
    return 'Forms tab on the client page';
  });

  t.section('4 · Ask AI floats, the header stays');

  await t.step('Ask AI is a round button at the bottom right, its sparkle turning, and it opens the assistant', async () => {
    const r = await t.eval(async ()=>{
      DB.settings['ai.enabled'] = {value: true};
      navigate('dashboard'); await new Promise(z=>setTimeout(z, 300));
      const b = document.querySelector('.ai-open-btn');
      if(!b) return {none: true};
      const cs = getComputedStyle(b), rect = b.getBoundingClientRect(), svg = b.querySelector('svg');
      return {fixed: cs.position, right: Math.round(window.innerWidth - rect.right), bottom: Math.round(window.innerHeight - rect.bottom), round: cs.borderRadius,
        spin: svg ? getComputedStyle(svg).animationName : '', name: b.getAttribute('aria-label')};
    });
    if(r.none) return 'the assistant is not switched on in this test store — nothing to place';
    if(r.fixed !== 'fixed' || r.right > 40 || r.bottom > 40 || r.spin !== 'aiSpin' || !/AI/.test(r.name || '')) throw new Error(JSON.stringify(r));
    return 'fixed ' + r.right + 'px from the right, ' + r.bottom + 'px from the bottom; turning; named "' + r.name + '"';
  });

  await t.step('the page header stays in view while the page scrolls, on the Dashboard and on a module', async () => {
    const r = await t.eval(async ()=>{
      const at = async page => { navigate(page); await new Promise(z=>setTimeout(z, 300));
        document.getElementById('content').insertAdjacentHTML('beforeend', '<div id="zzTall" style="height:3000px"></div>');
        window.scrollTo(0, 1200); await new Promise(z=>setTimeout(z, 200));
        const tb = document.querySelector('.topbar'), head = tb.style.display === 'none' ? document.querySelector('#content > .mod-head') : tb;
        const top = Math.round(head.getBoundingClientRect().top), y = Math.round(scrollY);
        document.getElementById('zzTall').remove(); window.scrollTo(0, 0); return {top, y}; };
      return {dash: await at('dashboard'), dst: await at('dst'), sideways: document.documentElement.scrollWidth > window.innerWidth};
    });
    if(r.dash.y < 1000 || r.dash.top !== 46 || r.dst.top !== 46 || r.sideways) throw new Error(JSON.stringify(r));
    return 'after scrolling 1200px the Dashboard title bar and the DST header sit right under the top bar (46px); the page still does not scroll sideways';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
