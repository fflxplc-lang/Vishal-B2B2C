/* A PARTNER'S RECORDS, AS THE SERVER HANDS THEM OUT.

   Record-level access is enforced by the server now (access.js): a store
   read returns only the rows the person's scope reaches. A partner — a
   login made from a PMS record — reaches more than the rows they own: the
   clients they brought in (stamped with their partner record) and the ones
   the Payouts mapping gives them. The server has to know that as the page
   does, or a partner signs in to an empty book. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  let who;
  await t.step('a partner, and three clients: one they brought, one mapped to them, one neither', async () => {
    who = await t.eval(async () => {
      const role = (DB.config.roles||[]).map(r=>r.name||r).find(r=>r && r !== ADMIN_ROLE);
      const now = new Date().toISOString();
      const m = {id: 'TM-PRA-1', name: 'Pia Partner', email: 'pia.partner@finowise.test', role, status: 'Active', parentUserId: DB.team[0].id,
        branch: DB.team[0].branch, scope: 'own', partnerPobId: 'POB-PRA-1', partnerLevel: 'L1', perms: fullPerms(false, {view: 1}), adminFlags: {}, createdAt: now};
      DB.team.push(m); await save('team');
      const mk = (id, extra) => Object.assign({id, cmsName: id, rmName: DB.team[0].id, branch: DB.team[0].branch, createdAt: now}, extra);
      DB.clients.push(mk('CL-PRA-BROUGHT', {partnerPobId: 'POB-PRA-1'}), mk('CL-PRA-MAPPED', {mappedTo: ['TM-PRA-1']}), mk('CL-PRA-OTHER', {}));
      await save('clients');
      const acct = await syncMemberAccount(m, {});
      return {email: m.email, password: acct.password};
    });
    if(!who.password) throw new Error('no account');
    return 'Pia Partner, own scope';
  });

  await t.step('signed in as the partner, the server returns exactly their clients', async () => {
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    await p.goto(t.url('/login'));
    await p.fill('#email', who.email); await p.fill('#password', who.password);
    await Promise.all([p.waitForNavigation(), p.click('button[type=submit]')]);
    if(new URL(p.url()).pathname === '/set-password'){
      await p.fill('#password', 'Chosen#Pass1'); await p.fill('#confirm', 'Chosen#Pass1');
      await Promise.all([p.waitForNavigation(), p.click('button[type=submit]')]);
    }
    const ids = await p.evaluate(async () => {
      const key = window.CRM_API_KEY ? {'X-API-Key': window.CRM_API_KEY} : {};
      const r = await fetch('/api/storage/clients', {headers: key});
      return JSON.parse((await r.json()).value).map(c => c.id).filter(id => /^CL-PRA-/.test(id)).sort();
    });
    await ctx.close();
    if(ids.join() !== 'CL-PRA-BROUGHT,CL-PRA-MAPPED') throw new Error('the server returned ' + JSON.stringify(ids));
    return 'brought-in and mapped clients returned; the third withheld';
  });
});
