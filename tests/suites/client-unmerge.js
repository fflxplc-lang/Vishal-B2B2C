/* UNMERGE: A MERGE CAN BE PUT BACK (01-12-2026).

   "Sharad Kashinath Baviskar" (the master, no PAN) and "Sharad Baviskar"
   (PAN, mobile, RM) were merged, keeping the other record's name. The
   merge dialog must say plainly that the master's client ID stays and only
   the name is taken. Unmerge must bring the merged client back with its own
   id and fields, give the master back what it had (but keep an edit made
   since), move the linked records back, and leave a record created on the
   master after the merge where it is. All data synthetic. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;

  await t.step('two records of one person, each with linked records', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const mk = (o)=>{ const c = Object.assign({id: uid('CMS'), createdAt: now}, o); initState('CMS', c); return c; };
      const a = mk({cmsName: 'ZZ Sharad Kashinath Baviskar', city: 'Pune', clientCategory: 'Alpha'});
      const b = mk({cmsName: 'ZZ SHARAD BAVISKAR', pan: 'ZZSPB3890J', mobile: '9881091200', clientCategory: 'Beta', branch: 'Pune'});
      const ref = mk({cmsName: 'ZZ Referred Friend', referredBy: b.id});
      DB.clients = DB.clients.concat([a, b, ref]);
      await save('clients');
      DB.transactions = (DB.transactions || []).concat([
        {id: uid('TXN'), clientId: b.id, amount: 70000, createdAt: now},
        {id: uid('TXN'), clientId: a.id, amount: 1000, createdAt: now}]);
      await save('transactions');
      DB.tasks = (DB.tasks || []).concat([{id: uid('DST'), clientId: b.id, description: 'ZZ KYC Sharad', overallStatus: 'Not Started', assignTo: currentUser, createdBy: currentUser, createdAt: now}]);
      await save('tasks');
      return {a: a.id, b: b.id, ref: ref.id};
    });
    return JSON.stringify(ids);
  });

  t.section('The merge dialog says what stays');

  await t.step('picking the other record\'s name: the dialog says the master\'s ID stays and only the name is taken', async () => {
    const r = await t.eval(async (ids)=>{
      openClientMerge([ids.a, ids.b]);
      await new Promise(z=>setTimeout(z, 100));
      document.querySelector(`input[name="cmMaster"][onchange*="${ids.a}"]`).click();
      await new Promise(z=>setTimeout(z, 100));
      const nm = document.querySelector(`input[name="cm_cmsName"][onchange*="${ids.b}"]`);
      if(!nm) return {err: 'no name choice'};
      nm.click();
      await new Promise(z=>setTimeout(z, 100));
      const card = document.getElementById('cmResult');
      const rows = [...document.querySelectorAll('#modalBody tr')].map(tr=>tr.innerText);
      return {card: card ? card.innerText : '', masterRow: rows.find(x=>/Master — stays/.test(x)) || ''};
    }, ids);
    if(r.err) throw new Error(r.err);
    if(r.card.indexOf(ids.a) < 0 || !/the master you chose/.test(r.card) || !/named ZZ SHARAD BAVISKAR/.test(r.card)) throw new Error('the result line is not clear: ' + r.card);
    if(!/Name[^·]*from/.test(r.card) || r.card.indexOf(ids.b) < 0) throw new Error('it does not say the name comes from the other record: ' + r.card);
    if(!/Kashinath/.test(r.masterRow)) throw new Error('the chosen master is not marked "Master — stays": ' + r.masterRow);
    return r.card.replace(/\s+/g, ' ').slice(0, 220);
  });

  await t.step('merging keeps the master id with the picked name', async () => {
    const r = await t.eval(async (ids)=>{
      const go = [...document.querySelectorAll('#modalBody button, .modal button')].find(b=>/^Merge 2 clients/.test(b.textContent.trim()));
      const orig = window.confirm; let asked = '';
      window.confirm = m=>{ asked = m; return true; };
      go.click();
      for(let i = 0; i < 50 && DB.clients.some(c=>c.id === ids.b); i++) await new Promise(z=>setTimeout(z, 100));
      await new Promise(z=>setTimeout(z, 300));
      window.confirm = orig;
      const m = DB.clients.find(c=>c.id === ids.a);
      /* edited after the merge: kept by the unmerge */
      m.city = 'Nashik';
      await save('clients');
      /* created on the master after the merge: stays on the master */
      DB.transactions = DB.transactions.concat([{id: 'ZZ-TXN-AFTER', clientId: ids.a, amount: 5, createdAt: new Date().toISOString()}]);
      await save('transactions');
      return {asked, m: {id: m.id, name: m.cmsName, pan: m.pan}, gone: !DB.clients.some(c=>c.id === ids.b),
        ref: DB.clients.find(c=>c.id === ids.ref).referredBy, txb: DB.transactions.filter(x=>x.clientId === ids.b).length};
    }, ids);
    if(!/master stays/.test(r.asked) || !/renamed to ZZ SHARAD BAVISKAR/.test(r.asked)) throw new Error('the confirm does not say the master stays and is renamed: ' + r.asked);
    if(r.m.name !== 'ZZ SHARAD BAVISKAR' || r.m.pan !== 'ZZSPB3890J' || !r.gone) throw new Error('merge did not happen as picked: ' + JSON.stringify(r));
    if(r.ref !== ids.a || r.txb !== 0) throw new Error('linked records did not move: ' + JSON.stringify(r));
    return 'merged into ' + r.m.id + ' as ' + r.m.name;
  });

  t.section('Unmerge');

  await t.step('the merge history and the client page offer Unmerge', async () => {
    const r = await t.eval(async (ids)=>{
      navigate('cms', ids.a);
      await new Promise(z=>setTimeout(z, 200));
      const page = /Unmerge/.test(document.getElementById('content').innerText);
      openClientDuplicates('history');
      await new Promise(z=>setTimeout(z, 150));
      const btn = [...document.querySelectorAll('#modalBody button')].find(b=>/Unmerge/.test(b.textContent));
      return {page, btn: !!btn};
    }, ids);
    if(!r.page || !r.btn) throw new Error('Unmerge is not offered: ' + JSON.stringify(r));
    return 'offered on the client page and in the merge history';
  });

  await t.step('Unmerge brings the client back, puts the master back, moves the linked records back', async () => {
    const r = await t.eval(async (ids)=>{
      const btn = [...document.querySelectorAll('#modalBody button')].find(b=>/Unmerge/.test(b.textContent));
      const orig = window.confirm; window.confirm = ()=>true;

      btn.click();
      for(let i = 0; i < 50 && !DB.clients.some(c=>c.id === ids.b && !c.deletedAt); i++) await new Promise(z=>setTimeout(z, 100));
      await new Promise(z=>setTimeout(z, 400));
      window.confirm = orig;
      const text = document.getElementById('modalBody') ? document.getElementById('modalBody').innerText : '';
      closeModal();
      const a = DB.clients.find(c=>c.id === ids.a), b = DB.clients.find(c=>c.id === ids.b);
      const e = DB.clientMerges.filter(x=>x.kind === 'merge').slice(-1)[0];
      return {a, b, text,
        txA: DB.transactions.filter(x=>x.clientId === ids.a).map(x=>x.id === 'ZZ-TXN-AFTER' ? 'after' : x.amount).sort().join(','),
        txB: DB.transactions.filter(x=>x.clientId === ids.b).map(x=>x.amount).join(','),
        task: DB.tasks.filter(x=>x.clientId === ids.b).length, ref: DB.clients.find(c=>c.id === ids.ref).referredBy,
        undone: !!(e && e.undoneAt), notDup: DB.clientMerges.some(x=>x.kind === 'notDuplicate' && x.fromUnmerge === e.id),
        redirect: cmMergedInto(ids.b), dup: cmFindGroups().some(g=>g.ids.indexOf(ids.a) >= 0 && g.ids.indexOf(ids.b) >= 0),
        audit: DB.auditLog.filter(x=>x.recordId === ids.a && x.action === 'Clients Unmerged').length};
    }, ids);
    if(!r.b || r.b.cmsName !== 'ZZ SHARAD BAVISKAR' || r.b.pan !== 'ZZSPB3890J' || r.b.clientCategory !== 'Beta') throw new Error('the merged client did not come back as it was: ' + JSON.stringify(r.b));
    const a = r.a;
    if(a.cmsName !== 'ZZ Sharad Kashinath Baviskar' || a.pan || a.mobile || a.clientCategory !== 'Alpha') throw new Error('the master did not get its own values back: ' + JSON.stringify(a));
    if(a.city !== 'Nashik') throw new Error('the edit made after the merge was lost: ' + a.city);
    if((a.mergedFrom || []).some(m=>m.id === ids.b) || (a.aka && JSON.stringify(a.aka).indexOf('SHARAD BAVISKAR') >= 0)) throw new Error('the master still claims the unmerged client: ' + JSON.stringify(a));
    if(r.txB !== '70000' || r.task !== 1 || r.ref !== ids.b) throw new Error('linked records did not go back: ' + JSON.stringify({txB: r.txB, task: r.task, ref: r.ref}));
    if(r.txA !== '1000,after') throw new Error('the master\'s own and later records should stay: ' + r.txA);
    if(!r.undone || !r.notDup || r.redirect || r.dup || r.audit !== 1) throw new Error('history/redirect/duplicate state wrong: ' + JSON.stringify({undone: r.undone, notDup: r.notDup, redirect: r.redirect, dup: r.dup, audit: r.audit}));
    if(!/Unmerged/.test(r.text)) throw new Error('the merge history does not mark it Unmerged');
    return 'both back, linked records back, later edit and later record kept';
  });

  await t.step('a merge cannot be unmerged twice, nor while a later merge of the master stands', async () => {
    const r = await t.eval(async (ids)=>{
      const e = DB.clientMerges.filter(x=>x.kind === 'merge').slice(-1)[0];
      let twice = '';
      try { await cmUnmerge(e.id); } catch(err){ twice = err.message; }
      /* merge again, then merge the master into a third record: the first can't be undone before the second */
      const now = new Date().toISOString();
      const c = {id: uid('CMS'), cmsName: 'ZZ Third Sharad', createdAt: now}; initState('CMS', c);
      DB.clients = DB.clients.concat([c]); await save('clients');
      const m1 = await cmMerge(ids.a, [ids.a, ids.b], {});
      const m2 = await cmMerge(c.id, [c.id, ids.a], {});
      const blocked = cmUnmergeProblem(m1.entry);
      await cmUnmerge(m2.entry.id);
      const free = cmUnmergeProblem(DB.clientMerges.find(x=>x.id === m1.entry.id));
      await cmUnmerge(m1.entry.id);
      const live = id=>DB.clients.some(x=>x.id === id && !x.deletedAt);
      return {twice, blocked, free, all: live(ids.a) && live(ids.b) && live(c.id), txB: DB.transactions.filter(x=>x.clientId === ids.b).length};
    }, ids);
    if(!/already undone/.test(r.twice)) throw new Error('undoing twice was not refused: ' + r.twice);
    if(!/merged into/.test(r.blocked)) throw new Error('the first merge was offered while the master is merged into another: ' + r.blocked);
    if(r.free || !r.all || r.txB !== 1) throw new Error('chain unmerge did not restore all three: ' + JSON.stringify(r));
    return 'refused twice; later merge first; all three back';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
