/* SETUP › USERS & ACCESS: FILTER AND SORT (19-11-2026). */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('search, role and status filters narrow the list; headers sort both ways', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const mk = (name, role, scope, status, branch)=>({id: uid('USR'), name, email: name.toLowerCase().replace(/\s+/g, '.') + '@finowise.test', role, status, scope, branch, perms: {}, adminFlags: {}, createdAt: now});
      const role = (DB.config.roles || []).map(x=>x.name || x).find(x=>x && x !== ADMIN_ROLE) || 'Executive';
      DB.team.push(mk('ZZ Aarav Umf', role, 'own', 'Active', 'Varanasi'), mk('ZZ Zoya Umf', role, 'team', 'Active', 'Mumbai'), mk('ZZ Mira Umf', role, 'own', 'Inactive', 'Pune'));
      await save('team');
      window._um = null;
      navigate('settings', 'usermanagement'); await new Promise(z=>setTimeout(z, 300));
      const names = () => [...document.querySelectorAll('#umTable tbody tr[data-um]')].map(tr=>tr.querySelector('td a').textContent.trim()).filter(n=>/Umf$/.test(n));
      const out = {bar: !!document.getElementById('umSearch')};
      const box = document.getElementById('umSearch'); box.value = 'umf'; box.dispatchEvent(new Event('input', {bubbles: true}));
      await new Promise(z=>setTimeout(z, 100));
      out.search = names(); out.focus = document.activeElement && document.activeElement.id;
      umSet('status', 'active'); out.active = names();
      umSet('scope', 'team'); out.team = names();
      umSet('scope', ''); umSet('status', '');
      umSort('name'); out.desc = names();
      umSort('name'); out.asc = names();
      out.count = (document.querySelector('.um-filters .small-note') || {}).textContent;
      umClear(); out.cleared = document.querySelectorAll('#umTable tbody tr[data-um]').length;
      return out;
    });
    const bad = [];
    if(!r.bar || r.search.length !== 3 || r.focus !== 'umSearch') bad.push('search ' + JSON.stringify(r.search) + ' focus ' + r.focus);
    if(r.active.join() !== 'ZZ Aarav Umf,ZZ Zoya Umf') bad.push('active ' + r.active);
    if(r.team.join() !== 'ZZ Zoya Umf') bad.push('team ' + r.team);
    if(r.desc.join() !== 'ZZ Zoya Umf,ZZ Mira Umf,ZZ Aarav Umf' || r.asc.join() !== 'ZZ Aarav Umf,ZZ Mira Umf,ZZ Zoya Umf') bad.push('sort ' + r.desc + ' / ' + r.asc);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'search "umf" → 3 (typing keeps the cursor in the box); Active → 2; sees team → 1; Name sorts Z→A then A→Z; ' + r.count;
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
