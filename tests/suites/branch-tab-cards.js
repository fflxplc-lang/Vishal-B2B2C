/* BRANCH TABS MOVE THE CARDS, NOT ONLY THE LIST (08-12-2026). Synthetic data only.
   On DBT, picking a branch narrowed the table but the Monthly Summary (Projected / Actual / Gap /
   Achievement) and the cards under it (Total Business Logged / Completed / Pipeline / Logged Today) kept
   the whole firm's figures. Call Logs and the Execution Tracker had the same fault in their cards.
   Now each counts what the branch tab, the Team list and the advanced filter picked. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;

  await t.step('two branches, one client in each, business / calls / recommendations in both', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString(), today = now.slice(0, 10);
      if((DB.config.branches || []).length < 2){ DB.config.branches = ['Varanasi', 'Mumbai']; await save('config'); }
      const [b1, b2] = DB.config.branches;
      const cl = (name, branch)=>{ const c = {id: uid('CMS'), cmsName: name, rmName: currentUser, branch, createdAt: now, createdBy: currentUser}; initState('CMS', c); DB.clients.push(c); return c.id; };
      const c1 = cl('ZZBrc One', b1), c2 = cl('ZZBrc Two', b2);
      await save('clients');
      const done = businessDoneStatus();
      const biz = (clientId, amount, status)=>({id: uid('DBT'), clientId, amount: String(amount), status, productCategory: 'Mutual Fund', transactionType: 'Lumpsum',
        loggedDate: today, createdAt: now, createdBy: currentUser});
      DB.businessEntries = DB.businessEntries.filter(e=>!/^ZZBrc/.test(clientName(e.clientId) || '')).concat([
        biz(c1, 1000000, done), biz(c1, 300000, 'Pending'), biz(c2, 7000000, done)]);
      await save('businessEntries');
      const call = clientId => ({id: uid('CALL'), clientId, subject: 'ZZBrc call', callDate: today, loggedBy: currentUser, createdAt: now});
      DB.callEntries = (DB.callEntries || []).concat([call(c1), call(c2), call(c2)]);
      await save('callEntries');
      const reco = clientId => ({id: uid('REC'), clientId, status: 'Draft', createdBy: currentUser, createdAt: now, productCategory: 'Mutual Fund'});
      DB.recommendations = (DB.recommendations || []).concat([reco(c1), reco(c2), reco(c2), reco(c2)]);
      await save('recommendations');
      return {b1, b2, c1, c2};
    });
    return ids.b1 + ' / ' + ids.b2;
  });

  const cards = sel => t.eval(sel => [...document.querySelectorAll(sel + ' .mkpi')].map(k=>k.innerText.replace(/\s+/g, ' ').trim()), sel);
  const rupees = (list, label) => { const c = list.find(x=>x.toLowerCase().startsWith(label.toLowerCase())) || ''; return Number((c.match(/₹\s?([\d,]+)/) || [0, '0'])[1].replace(/,/g, '')); };

  await t.step('DBT: the Monthly Summary and the cards follow the branch tab', async () => {
    const read = async b => {
      await t.eval(async b => { window._dbtBranch = b; window._dbtTeam = ''; window._dbtMonth = new Date().toISOString().slice(0, 7); navigate('business'); await new Promise(z=>setTimeout(z, 300)); }, b);
      return cards('#content');
    };
    const all = await read(''), one = await read(ids.b1), two = await read(ids.b2);
    // our own entries: branch 1 → projected 13L, actual 10L, logged 13L, pipeline 3L; branch 2 → 70L done
    if(rupees(one, 'Projected') < 1300000 || rupees(one, 'Projected') >= rupees(all, 'Projected')) throw new Error('branch 1 projected ' + JSON.stringify(one));
    if(rupees(two, 'Actual') < 7000000 || rupees(one, 'Actual') === rupees(two, 'Actual')) throw new Error('actual did not move: ' + rupees(one, 'Actual') + ' / ' + rupees(two, 'Actual'));
    if(rupees(one, 'Total Business Logged') + rupees(two, 'Total Business Logged') > rupees(all, 'Total Business Logged')) throw new Error('totals: ' + JSON.stringify([one, two, all]));
    if(rupees(one, 'Total Business Logged') === rupees(all, 'Total Business Logged') && rupees(two, 'Total Business Logged') === rupees(all, 'Total Business Logged')) throw new Error('cards did not follow the branch');
    if(rupees(one, 'Pipeline') < 300000) throw new Error('pipeline ' + JSON.stringify(one));
    await t.eval(()=>{ window._dbtBranch = ''; });
    return 'projected ' + [rupees(all, 'Projected'), rupees(one, 'Projected'), rupees(two, 'Projected')].join(' / ') + ' (all / ' + ids.b1 + ' / ' + ids.b2 + ')';
  });

  await t.step('DBT: the Team list moves the cards too', async () => {
    const r = await t.eval(async ()=>{
      window._dbtBranch = ''; window._dbtTeam = '__nobody__'; render(); await new Promise(z=>setTimeout(z, 200));
      const k = [...document.querySelectorAll('#content .mkpi')].map(x=>x.innerText.replace(/\s+/g, ' '));
      window._dbtTeam = ''; return k;
    });
    if(rupees(r, 'Total Business Logged') !== 0 || rupees(r, 'Projected') !== 0) throw new Error(JSON.stringify(r));
    return 'a team member with no business → ₹0 everywhere';
  });

  await t.step('Call Logs and the Execution Tracker: Total follows the branch tab', async () => {
    const r = await t.eval(async ids => {
      const total = async (view, key, sel, b) => { window[key] = b; navigate(view); await new Promise(z=>setTimeout(z, 300));
        const k = [...document.querySelectorAll(sel + ' .mkpi')][0]; return Number(((k && k.innerText) || '').replace(/[^0-9]/g, '')); };
      const out = {};
      for(const [view, key, sel] of [['calls', '_callBranch', '#callKpis'], ['recommendations', '_allocBranch', '#recoKpis']]){
        out[view] = [await total(view, key, sel, ''), await total(view, key, sel, ids.b1), await total(view, key, sel, ids.b2)];
        window[key] = '';
      }
      return out;
    }, ids);
    for(const [v, [all, one, two]] of Object.entries(r)){
      if(!(one < all && two < all) || one + two > all || one < 1 || two < 1) throw new Error(v + ' ' + JSON.stringify(r[v]));
    }
    return 'calls ' + r.calls.join('/') + ' · recommendations ' + r.recommendations.join('/');
  });

  await t.step('clean up', async () => {
    await t.eval(async ids => {
      const ours = x => x.clientId === ids.c1 || x.clientId === ids.c2;
      DB.businessEntries = DB.businessEntries.filter(x=>!ours(x)); await save('businessEntries');
      DB.callEntries = DB.callEntries.filter(x=>!ours(x)); await save('callEntries');
      DB.recommendations = DB.recommendations.filter(x=>!ours(x)); await save('recommendations');
      DB.clients = DB.clients.filter(x=>x.id !== ids.c1 && x.id !== ids.c2); await save('clients');
    }, ids);
  });
});
