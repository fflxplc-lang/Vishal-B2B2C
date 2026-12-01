/* ONE APPROVALS PAGE FOR EVERY REQUEST (changes 16-11-2026, item 3).

   A team member asks for three things — to delete a lead, a day's leave, a
   permission. Each appears on their reporting manager's / the admin's
   Approvals page with who, what, when and why; Review shows the whole
   request; Reject needs a reason; each decision is made through the
   request's own module, so its record there changes and the person who
   asked is told; their own "My requests" shows where each stands. */
const {suite} = require('../lib/harness');

suite(async t => {
  let ids;
  await t.step('a team member reporting to the admin asks for a delete, a leave and a permission', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const boss = currentUser;
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE) || 'Executive';
      const m = {id: uid('USR'), name: 'ZZ Asker', email: 'zz.asker@finowise.test', role, status: 'Active', parentUserId: boss, managerIds: [boss],
        perms: {LMS: {view: 1, edit: 1, delete: 1}}, adminFlags: {}, createdAt: now, documents: [], notes: []};
      DB.team.push(m); await save('team');
      const l = {id: uid('LMS'), firstName: 'ZZ Doomed', lastName: 'Lead', assignedTo: m.id, createdAt: now}; initState('LMS', l); DB.leads.push(l); await save('leads');
      currentUser = m.id;
      try {
        await requestDelete('LMS', [l.id], {reason: 'Duplicate of another lead'});
        DB.hrLeave = DB.hrLeave || [];
        DB.hrLeave.push({id: uid('HRL'), userId: m.id, from: '2026-12-01', to: '2026-12-01', type: 'Casual Leave', unit: 'Full Day', reason: 'Family function',
          status: 'Pending', approverId: boss, requestedAt: now, requestedBy: m.id, at: now});
        await save('hrLeave');
        DB.accessRequests = DB.accessRequests || [];
        DB.accessRequests.push({id: uid('ACR'), at: now, by: m.id, userName: m.name, userEmail: m.email, role, spec: {kind: 'action', module: 'CMS', action: 'export'},
          what: 'Export clients', permission: 'CMS · Export', module: 'CMS', why: 'Monthly client list for the branch', status: 'Pending'});
        await save('accessRequests');
      } finally { currentUser = boss; }
      return {m: m.id, l: l.id, boss};
    });
    return 'three requests';
  });

  await t.step('they are all on the Approvals page, with who, what, when and why', async () => {
    const r = await t.eval(async ()=>{
      window._ap = {tab: 'Pending', who: 'me'};
      navigate('approvals'); await new Promise(z=>setTimeout(z, 300));
      const rows = [...document.querySelectorAll('#apTable tbody tr')].map(tr=>tr.innerText.replace(/\s+/g, ' '));
      const b = document.getElementById('apTopBtn');
      const nav = b ? b.getAttribute('aria-label') || '' : '';
      return {rows, nav};
    });
    const txt = r.rows.join(' | ');
    for(const want of ['Delete', 'Leave', 'Access', 'ZZ Asker', 'Duplicate of another lead', 'Family function', 'Monthly client list'])
      if(txt.indexOf(want) < 0) throw new Error('missing "' + want + '": ' + txt);
    if(!/Approvals, \d+ pending/.test(r.nav)) throw new Error('the top-bar button does not count them: ' + r.nav);
    return r.rows.length + ' pending; top bar "' + r.nav.trim() + '"';
  });

  await t.step('Review shows the whole request; Reject without a reason is refused, with one it goes through the delete\'s own decision', async () => {
    const r = await t.eval(async (ids)=>{
      const i = window._apRows.findIndex(x=>x.src === 'delete' && x.row.recordId === ids.l);
      apReview(i); await new Promise(z=>setTimeout(z, 100));
      const review = document.getElementById('modalBody').innerText;
      await apAct(i, 'reject'); await new Promise(z=>setTimeout(z, 100));
      await apActGo(i, 'reject');                                   // no reason
      const stillOpen = !!document.getElementById('apReason');
      document.getElementById('apReason').value = 'It is not a duplicate — the mobile differs';
      await apActGo(i, 'reject'); await new Promise(z=>setTimeout(z, 200));
      const q = DB.deleteRequests.find(x=>x.recordId === ids.l);
      const lead = DB.leads.find(x=>x.id === ids.l);
      const told = DB.notifications.some(n=>n.userId === ids.m && /Delete rejected/.test(n.title) && /mobile differs/.test(n.body));
      return {review, stillOpen, status: q.status, note: q.note, deleted: !!lead.deletedAt, told};
    }, ids);
    if(!/History/i.test(r.review) || !/Duplicate of another lead/.test(r.review) || !/ZZ Asker/.test(r.review)) throw new Error('review: ' + r.review.slice(0, 1200).replace(/\n/g, ' | '));
    if(!r.stillOpen) throw new Error('a rejection went through with no reason');
    if(r.status !== 'Rejected' || !/mobile differs/.test(r.note) || r.deleted || !r.told) throw new Error(JSON.stringify(r));
    return 'reason required; rejected in Delete Requests, lead kept, ZZ Asker told why';
  });

  await t.step('Approve goes through the access request\'s own decision; the leave opens the HR decision', async () => {
    const r = await t.eval(async (ids)=>{
      let i = window._apRows.findIndex(x=>x.src === 'access' && x.requester === ids.m);
      await apAct(i, 'approve'); await new Promise(z=>setTimeout(z, 300));
      const acc = DB.accessRequests.find(x=>x.by === ids.m);
      navigate('approvals'); await new Promise(z=>setTimeout(z, 200));
      i = window._apRows.findIndex(x=>x.src === 'leave' && x.requester === ids.m);
      await apAct(i, 'approve'); await new Promise(z=>setTimeout(z, 200));
      const dlg = (document.getElementById('modalBody') || {}).innerText || '';
      closeModal();
      return {acc: acc.status, granted: !!((DB.team.find(x=>x.id === ids.m).perms || {}).CMS || {}).export, dlg: dlg.slice(0, 200)};
    }, ids);
    if(r.acc !== 'Approved' || !r.granted) throw new Error('access: ' + JSON.stringify(r));
    if(!/leave|Leave/.test(r.dlg)) throw new Error('the leave decision did not open: ' + r.dlg);
    return 'CMS · Export granted on their account; the leave opened HR\'s own approval dialog';
  });

  await t.step('the person who asked sees where each request stands', async () => {
    const r = await t.eval(async (ids)=>{
      const boss = currentUser; currentUser = ids.m;
      try {
        window._ap = {tab: 'All', who: 'mine'};
        navigate('approvals'); await new Promise(z=>setTimeout(z, 200));
        return [...document.querySelectorAll('#apTable tbody tr')].map(tr=>tr.innerText.replace(/\s+/g, ' '));
      } finally { currentUser = boss; window._ap = {tab: 'Pending', who: 'me'}; }
    }, ids);
    const txt = r.join(' | ');
    if(!/Delete.*Rejected/.test(txt) || !/Access.*Approved/.test(txt) || !/Leave.*Pending/.test(txt)) throw new Error(txt);
    return 'Delete: Rejected · Access: Approved · Leave: Pending';
  });

  await t.step('select-all on a client list ticks the rows on the screen, not every client in the firm', async () => {
    const r = await t.eval(async (ids)=>{
      const now = new Date().toISOString();
      const mine = [1, 2, 3].map(n=>{ const c = {id: uid('CMS'), cmsName: 'ZZ Mine ' + n, rmName: ids.m, createdAt: now, createdBy: ids.m}; initState('CMS', c); DB.clients.push(c); return c.id; });
      await save('clients');
      const total = DB.clients.filter(c=>!c.deletedAt).length;
      const boss = currentUser; currentUser = ids.m;
      const m = DB.team.find(x=>x.id === ids.m); m.perms = Object.assign({}, m.perms, {CMS: {view: 1, edit: 1, delete: 1}}); m.scope = 'own';
      try {
        bulkSelection.CMS = new Set();
        navigate('cms'); await new Promise(z=>setTimeout(z, 400));
        const shown = bulkShownIds('CMS');
        toggleBulkAll('CMS', true); await new Promise(z=>setTimeout(z, 200));
        const picked = Array.from(bulkSelection.CMS);
        await bulkDelete('CMS'); await new Promise(z=>setTimeout(z, 300));
        const asked = DB.deleteRequests.filter(q=>q.requestedBy === ids.m && q.module === 'CMS' && q.status === 'Pending').length;
        return {total, shown: shown.length, picked: picked.length, onlyMine: picked.every(id=>mine.indexOf(id) >= 0), asked};
      } finally { currentUser = boss; }
    }, ids);
    if(r.picked !== r.shown || r.picked >= r.total || !r.onlyMine) throw new Error('select-all reached beyond the screen: ' + JSON.stringify(r));
    if(r.asked !== r.picked) throw new Error('requests: ' + JSON.stringify(r));
    return r.picked + ' ticked of ' + r.total + ' clients in the firm — only their own on screen; ' + r.asked + ' delete requests';
  });

  await t.step('each request is its own row; ticking them and Reject selected, with one reason, settles all of them', async () => {
    const r = await t.eval(async (ids)=>{
      window._ap = {tab: 'Pending', who: 'me'}; window._apSel = new Set();
      navigate('approvals'); await new Promise(z=>setTimeout(z, 300));
      const mine = window._apRows.filter(x=>x.src === 'delete' && x.requester === ids.m && /ZZ Mine/.test(x.about));
      if(mine.length !== 3) return {err: 'rows: ' + window._apRows.map(x=>x.src + ':' + x.about).join(' | ')};
      mine.forEach(x=>{ const box = document.querySelector('#apTable .ap-pick[data-ap="' + x.id + '"]'); box.click(); });
      await new Promise(z=>setTimeout(z, 200));
      const bar = (document.getElementById('apBulk') || {}).innerText || '';
      const notesBefore = DB.notifications.filter(n=>n.userId === ids.m).length;
      await apBulk(false); await new Promise(z=>setTimeout(z, 100));
      document.getElementById('apBulkReason').value = 'Selected by mistake';
      await apBulkReject(); await new Promise(z=>setTimeout(z, 400));
      return {bar, left: DB.deleteRequests.filter(q=>q.requestedBy === ids.m && q.module === 'CMS' && q.status === 'Pending').length,
        notes: DB.notifications.filter(n=>n.userId === ids.m).length - notesBefore,
        deleted: DB.clients.filter(c=>/^ZZ Mine/.test(c.cmsName) && c.deletedAt).length,
        perRow: !!document.querySelector('#apTable button') };
    }, ids);
    if(r.err) throw new Error(r.err);
    if(!/3 selected/.test(r.bar)) throw new Error('the bar: ' + r.bar);
    if(r.left || r.deleted || r.notes < 1) throw new Error(JSON.stringify(r));
    return 'three rows, three ticked, "Reject selected" with one reason: all rejected, nothing deleted, the asker told';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
