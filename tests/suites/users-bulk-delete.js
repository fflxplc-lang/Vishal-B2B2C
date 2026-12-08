/* SETUP › USERS & ACCESS AND PMS: TICK SEVERAL AND DELETE THEM (23-11-2026).

   Users and partners (L1–L7 logins) are on one list. Ticking several and
   pressing Delete selected removes them as Remove does one: the sign-in
   account goes, whoever reported to them moves up the line, a partner's PMS
   record shows the login as deleted. You cannot tick yourself. On the PMS
   list, ticked partners go to the Recycle Bin. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const wait = ms => new Promise(z=>setTimeout(z, ms));

  await t.step('three people (one a partner with a login) are ticked and deleted; their report moves up', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(x=>x.name || x).find(x=>x && x !== ADMIN_ROLE) || 'Executive';
      const mk = (id, name, extra)=>Object.assign({id, name, email: id.toLowerCase() + '@finowise.test', role, status: 'Active', scope: 'own', perms: {}, adminFlags: {}, createdAt: now}, extra || {});
      const pobId = uid('POB');
      pobRecords().push({id: pobId, partnerId: uid('PJP'), name: 'ZZ Bulk Partner', createdAt: now, login: {status: 'Active', userId: 'zz-bulkp@finowise.test', boss: true}});
      DB.team.push(mk('ZZ-BD-BOSS', 'ZZ Bd Boss'), mk('ZZ-BD-A', 'ZZ Bd Alpha', {parentUserId: 'ZZ-BD-BOSS'}), mk('ZZ-BD-B', 'ZZ Bd Beta'),
        mk('ZZ-BD-P', 'ZZ Bd Partner', {partnerPobId: pobId, partnerLevel: 'L1'}), mk('ZZ-BD-KID', 'ZZ Bd Kid', {parentUserId: 'ZZ-BD-A'}));
      await save('team'); await save('pjOnboarding');
      navigate('settings', 'usermanagement'); await new Promise(z=>setTimeout(z, 300));
      const box = document.getElementById('umSearch'); box.value = 'zz bd'; box.dispatchEvent(new Event('input', {bubbles: true}));
      await new Promise(z=>setTimeout(z, 150));
      const out = {};
      out.meTickable = !!document.querySelector(`#umTable .um-pick[data-pick="${currentUser}"]`);
      const tick = ids => ids.forEach(id=>{ const b = document.querySelector(`.um-pick[data-pick="${id}"]`); b.checked = true; b.dispatchEvent(new Event('change', {bubbles: true})); });
      tick(['ZZ-BD-A', 'ZZ-BD-B']);
      await new Promise(z=>setTimeout(z, 100));
      out.bar = (document.getElementById('umSelBar') || {}).textContent || '';
      document.getElementById('umDeleteSel').click();
      for(let i = 0; i < 60 && DB.team.some(x=>x.id==='ZZ-BD-A'); i++) await new Promise(z=>setTimeout(z, 100));
      // Partners are on their own tab.
      umSetTab('partners'); await new Promise(z=>setTimeout(z, 150));
      tick(['ZZ-BD-P']);
      await new Promise(z=>setTimeout(z, 100));
      out.pbar = (document.getElementById('umSelBar') || {}).textContent || '';
      document.getElementById('umDeleteSel').click();
      for(let i = 0; i < 60 && DB.team.some(x=>x.id==='ZZ-BD-P'); i++) await new Promise(z=>setTimeout(z, 100));
      umSetTab('emp');
      const server = JSON.parse((await (await fetch('/api/storage/team', {headers: apiHeaders()})).json()).value);
      out.left = server.filter(x=>/^ZZ-BD-/.test(x.id)).map(x=>x.id).sort();
      out.kidUp = (server.find(x=>x.id==='ZZ-BD-KID') || {}).parentUserId;
      const pobs = JSON.parse((await (await fetch('/api/storage/pjOnboarding', {headers: apiHeaders()})).json()).value);
      out.login = ((pobs.find(x=>x.id===pobId) || {}).login || {}).status;
      out.barAfter = !!document.getElementById('umSelBar');
      return out;
    });
    const bad = [];
    if(r.meTickable) bad.push('you can tick yourself');
    if(!/2 selected/.test(r.bar) || !/1 selected \(1 partner\)/.test(r.pbar)) bad.push('bar: ' + r.bar + ' / ' + r.pbar);
    if(r.left.join() !== 'ZZ-BD-BOSS,ZZ-BD-KID') bad.push('left on the server: ' + r.left);
    if(r.kidUp !== 'ZZ-BD-BOSS') bad.push('Kid reports to ' + r.kidUp);
    if(r.login !== 'Deleted') bad.push('partner login ' + r.login);
    if(r.barAfter) bad.push('selection bar still showing');
    if(!t.dialogs.some(d=>/Delete 2 user\(s\)/.test(d)) || !t.dialogs.some(d=>/Delete 1 user\(s\)/.test(d))) bad.push('no confirmation: ' + t.dialogs.join(' | '));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'yourself not tickable; "2 selected" on Company Employees, "1 selected (1 partner)" on Partners; each deleted after one confirmation; Kid now reports to Boss; partner login Deleted';
  });

  await t.step('select-all ticks only the people listed, and never yourself', async () => {
    const r = await t.eval(async ()=>{
      const box = document.getElementById('umSearch'); box.value = 'zz bd'; box.dispatchEvent(new Event('input', {bubbles: true}));
      await new Promise(z=>setTimeout(z, 150));
      const all = document.getElementById('umSelAll'); all.checked = true; all.dispatchEvent(new Event('change', {bubbles: true}));
      await new Promise(z=>setTimeout(z, 100));
      const sel = Array.from(window._umSel).sort();
      window._umSel.clear(); render();
      return {sel, me: sel.includes(currentUser)};
    });
    if(r.sel.join() !== 'ZZ-BD-BOSS,ZZ-BD-KID' || r.me) throw new Error(JSON.stringify(r));
    return 'select-all → ' + r.sel.join(', ');
  });

  await t.step('on the PMS list, ticked partners go to the Recycle Bin', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const ids = [uid('POB'), uid('POB')];
      ids.forEach((id, i)=>pobRecords().push({id, partnerId: uid('PJP'), name: 'ZZ Pms Tick ' + i, createdAt: now, assignedTo: currentUser}));
      await save('pjOnboarding');
      window._pobTab = 'partners'; navigate('pob'); await new Promise(z=>setTimeout(z, 300));
      const out = {head: !!document.querySelector('#pobTable thead input[type=checkbox]')};
      ids.forEach(id=>{ const b = [...document.querySelectorAll('#pobTable tbody input[type=checkbox]')].find(x=>(x.getAttribute('onchange')||'').indexOf(id) >= 0); if(b){ b.checked = true; b.dispatchEvent(new Event('change', {bubbles: true})); } });
      await new Promise(z=>setTimeout(z, 150));
      out.selected = (bulkSelection.POB || new Set()).size;
      const del = [...document.querySelectorAll('button')].find(b=>/Delete Selected/.test(b.textContent));
      out.button = !!del;
      if(del) del.click();
      await new Promise(z=>setTimeout(z, 800));
      const pobs = JSON.parse((await (await fetch('/api/storage/pjOnboarding', {headers: apiHeaders()})).json()).value);
      out.binned = ids.filter(id=>(pobs.find(x=>x.id===id) || {}).deletedAt).length;
      return out;
    });
    if(!r.head || r.selected !== 2 || !r.button || r.binned !== 2) throw new Error(JSON.stringify(r));
    return 'ticked 2 → Delete Selected → both in the Recycle Bin';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
