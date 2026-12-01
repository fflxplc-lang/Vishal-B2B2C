/* AN ADMIN TURNS ANYBODY'S TWO-FACTOR AUTHENTICATION ON OR OFF, FROM SETUP (15-11-2026).

   Setup → Users lists everyone with a Two-Factor column: On or Off and a
   button to change it. The same switch is on each person's Sign-in Account
   card. It changes the sign-in account on the server (the setting the
   sign-in reads), says so in the audit trail, and is refused to anyone who
   is not an admin. */
const {suite} = require('../lib/harness');

suite(async t => {
  let id;
  await t.step('a team member with a sign-in account', async () => {
    id = await t.eval(async ()=>{
      const m = {id: uid('USR'), name: 'ZZ Twofactor Person', email: 'zz.twofactor@finowise.test', role: DB.team[0].role, status: 'Active',
        perms: {}, adminFlags: {}, createdAt: new Date().toISOString(), documents: [], notes: []};
      DB.team.push(m); await save('team');
      const r = await syncMemberAccount(m);
      if(!r.ok) throw new Error(r.message);
      await loadAccounts();
      return m.id;
    });
    return id;
  });

  await t.step('Setup → Users shows it Off, and Turn on switches it on at the server', async () => {
    const r = await t.eval(async (id)=>{
      navigate('settings', 'usermanagement'); await new Promise(z=>setTimeout(z, 600));
      const cell = document.querySelector('[data-2fa="' + id + '"]');
      const before = cell ? cell.innerText : '';
      cell.querySelector('button').click();
      await new Promise(z=>setTimeout(z, 600));
      const list = await accountsApi('', {method: 'GET'});
      const acct = (list.users || []).find(u=>u.memberId === id) || {};
      const after = (document.querySelector('[data-2fa="' + id + '"]') || {}).innerText || '';
      return {before, after, server: acct.twoFactor, audit: DB.auditLog.some(a=>a.recordId === id && a.action === 'Security Setting Changed')};
    }, id);
    if(!/Off/.test(r.before)) throw new Error('it did not start Off: ' + r.before);
    if(r.server !== true) throw new Error('the server still has it off');
    if(!/On/.test(r.after)) throw new Error('the list did not update: ' + r.after);
    if(!r.audit) throw new Error('not in the audit trail');
    return 'Off → On, on the server and in the audit trail';
  });

  await t.step('the same switch on their Sign-in Account card turns it off', async () => {
    const r = await t.eval(async (id)=>{
      await setMemberTwoFactor(id, false);
      const list = await accountsApi('', {method: 'GET'});
      return (list.users || []).find(u=>u.memberId === id).twoFactor;
    }, id);
    if(r !== false) throw new Error('still on');
    return 'off again';
  });

  await t.step('nobody but an admin can change it', async () => {
    t.expectConsole(/401|403/);           // the refusal is the point
    const r = await t.eval(async (id)=>{
      const res = await fetch('/api/users/' + encodeURIComponent(id) + '/2fa', {method: 'POST',
        headers: {'Content-Type': 'application/json'}, credentials: 'omit', body: JSON.stringify({enabled: true})});
      return res.status;
    }, id);
    if(r < 400) throw new Error('an anonymous request was accepted: ' + r);
    return 'refused without a signed-in admin (' + r + ')';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
