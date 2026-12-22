/* "WHICH SENIOR?" LISTS EVERY EMPLOYEE (10-12-2026). Reported: the colleague picker on RMS Mode of Meeting showed
   only some names — the viewer's own-scope / branch people, and nobody above them in the reporting line (the
   seniors it asks for). Every active employee can now be picked and invited; inactive ones and oneself are not
   offered. Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  await t.step('an own-scope executive sees their senior, a colleague in another branch, and nobody inactive', async () => {
    const r = await t.eval(async () => {
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(x => x.name || x).find(x => x && x !== ADMIN_ROLE) || 'Executive';
      const mk = (name, extra) => Object.assign({id: uid('USR'), name, email: name.split(' ')[1].toLowerCase() + '.zzwho@example.com', role, status: 'Active',
        scope: 'own', branch: 'Varanasi', perms: {RMS: {view: 1, edit: 1}}, adminFlags: {}, documents: [], notes: [], createdAt: now}, extra);
      const boss = mk('ZZ Senior Boss');
      const exec = mk('ZZ Junior Exec', {parentUserId: boss.id, managerIds: [boss.id]});
      const far = mk('ZZ Mumbai Colleague', {branch: 'Mumbai'});
      const gone = mk('ZZ Inactive Person', {status: 'Inactive'});
      DB.team = DB.team.filter(x => !/^ZZ /.test(x.name || '')).concat([boss, exec, far, gone]);
      await save('team');
      const prev = currentUser;
      currentUser = exec.id;
      let names;
      try { names = rmsEligibleColleagues('Senior').map(p => p.name + (p.suggested ? '*' : '')); }
      finally { currentUser = prev; }
      return names.filter(n => /^ZZ /.test(n));
    });
    if(!r.includes('ZZ Senior Boss*')) throw new Error('the senior is missing or not suggested: ' + r.join(', '));
    if(!r.includes('ZZ Mumbai Colleague')) throw new Error('the other branch is missing: ' + r.join(', '));
    if(r.some(n => /Inactive|Junior Exec/.test(n))) throw new Error('offered an inactive account or oneself: ' + r.join(', '));
    if(r[0] !== 'ZZ Senior Boss*') throw new Error('the reporting line is not first: ' + r.join(', '));
    return r.join(', ') + '  (* = in the reporting line, listed first)';
  });
});
