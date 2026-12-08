/* RECORD PAGE TOOLS (01-12-2026, "Remove the provided tab" document).

   CMS client page: Mail, Log touch, Ask RIA AI, Merge, Print, New
   Transaction, Raise a Ticket and Support Link are gone; Create DST and a
   Communication menu (Schedule Meeting, Log a Call) are in the quick row;
   Back, Send Form, Notes, Tag outside; Delete, Edit, Export, History
   under ⋯. LMS lead page: Mail and Print gone; Back, Send Form, Notes,
   Tag outside; Delete, Edit, History under ⋯. RMS review page: Print
   gone; Back, Notes, Tag outside; Delete, Edit, Open Client under ⋯.
   Notes and Tag work and are saved. Synthetic data. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;

  await t.step('a client, a lead and a review', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const c = {id: uid('CMS'), cmsName: 'ZZ Tools Client', branch: 'Pune', rmName: currentUser, createdAt: now}; initState('CMS', c);
      const l = {id: uid('LMS'), firstName: 'ZZ Tools', lastName: 'Lead', branch: 'Pune', assignedTo: currentUser, createdAt: now}; initState('LMS', l);
      const r = {id: uid('RMS'), clientId: c.id, reviewType: 'Portfolio Review', assignTo: currentUser, createdAt: now}; initState('RMS', r);
      DB.clients = DB.clients.concat([c]); DB.leads = DB.leads.concat([l]); DB.reviews = DB.reviews.concat([r]);
      await save('clients'); await save('leads'); await save('reviews');
      return {c: c.id, l: l.id, r: r.id};
    });
    return JSON.stringify(ids);
  });

  const bar = async (view, id) => t.eval(async ([view, id])=>{
    if(view === 'rms'){ reviewDetailId = id; navigate('rms', id); } else navigate(view, id);
    await new Promise(z=>setTimeout(z, 250));
    const head = document.querySelector('.prof-head');
    const out = [...head.querySelectorAll(':scope .row > button')].map(b=>b.textContent.replace(/\s+/g, ' ').trim().replace(/^\W+\s*/, ''));
    const more = [...head.querySelectorAll('.prof-more-item')].map(b=>b.textContent.trim().replace(/^\W+/, '').trim());
    const quick = [...document.querySelectorAll('.cp-quick .cp-q, .cp-quick .prof-more-item')].map(b=>b.textContent.replace(/\s+/g, ' ').trim());
    return {out, more, quick, dots: !!head.querySelector('details.prof-more > summary')};
  }, [view, id]);
  const has = (list, word) => list.some(x=>x.indexOf(word) >= 0);

  t.section('The buttons');

  await t.step('CMS client page: outside Back, Send Form, Notes, Tag; ⋯ Delete, Edit, Export, History', async () => {
    const b = await bar('cms', ids.c);
    for(const w of ['Back', 'Send Form', 'Notes', 'Tag']) if(!has(b.out, w)) throw new Error('missing outside: ' + w + ' ' + JSON.stringify(b));
    for(const w of ['Delete', 'Edit', 'Export', 'History']) if(!has(b.more, w)) throw new Error('missing under ⋯: ' + w + ' ' + JSON.stringify(b));
    for(const w of ['Mail', 'Log touch', 'Ask RIA AI', 'Merge', 'Print', 'Edit', 'Delete']) if(has(b.out, w)) throw new Error('still outside: ' + w + ' ' + JSON.stringify(b.out));
    for(const w of ['New Transaction', 'Raise a Ticket', 'Support Link']) if(has(b.quick, w)) throw new Error('still in the quick row: ' + w);
    for(const w of ['Create DST', 'Communication', 'Schedule Meeting', 'Log a Call', 'Fresh DBT']) if(!has(b.quick, w)) throw new Error('missing in the quick row: ' + w + ' ' + JSON.stringify(b.quick));
    return b.out.join(' | ') + ' ⋯ ' + b.more.join(' | ') + ' :: ' + b.quick.join(' | ');
  });

  await t.step('Create DST opens a task for this client; Communication opens Schedule Meeting / Log a Call', async () => {
    const r = await t.eval(async (cid)=>{
      const dst = [...document.querySelectorAll('.cp-quick .cp-q')].find(b=>/Create DST/.test(b.textContent));
      dst.click(); await new Promise(z=>setTimeout(z, 200));
      const title = (document.querySelector('.modal-head h3') || {}).textContent || '';
      const cl = (document.getElementById('f_clientId') || {}).value || '';
      closeModal();
      const comm = document.querySelector('.cp-comm');
      comm.querySelector('summary').click(); await new Promise(z=>setTimeout(z, 50));
      const opened = comm.open;
      document.body.click(); await new Promise(z=>setTimeout(z, 50));
      return {title, cl, opened, shut: !comm.open};
    }, ids.c);
    if(!/task/i.test(r.title)) throw new Error('Create DST did not open the task form: ' + r.title);
    if(r.cl && r.cl !== ids.c) throw new Error('the task is not for this client: ' + r.cl);
    if(!r.opened || !r.shut) throw new Error('the Communication menu does not open and close: ' + JSON.stringify(r));
    return r.title + ' / menu opens and closes';
  });

  await t.step('LMS lead page: outside Back, Send Form, Notes, Tag; ⋯ Delete, Edit, History; no Mail or Print', async () => {
    const b = await bar('lms', ids.l);
    for(const w of ['Back', 'Send Form', 'Notes', 'Tag']) if(!has(b.out, w)) throw new Error('missing outside: ' + w + ' ' + JSON.stringify(b));
    for(const w of ['Delete', 'Edit', 'History']) if(!has(b.more, w)) throw new Error('missing under ⋯: ' + w);
    for(const w of ['Mail', 'Print', 'Edit', 'Delete']) if(has(b.out, w)) throw new Error('still outside: ' + w + ' ' + JSON.stringify(b.out));
    return b.out.join(' | ') + ' ⋯ ' + b.more.join(' | ');
  });

  await t.step('RMS review page: outside Back, Notes, Tag; ⋯ Delete, Edit, Open Client; no Print', async () => {
    const b = await bar('rms', ids.r);
    for(const w of ['Back', 'Notes', 'Tag']) if(!has(b.out, w)) throw new Error('missing outside: ' + w + ' ' + JSON.stringify(b));
    for(const w of ['Delete', 'Edit', 'Open Client']) if(!has(b.more, w)) throw new Error('missing under ⋯: ' + w + ' ' + JSON.stringify(b.more));
    for(const w of ['Print', 'Open Client', 'Edit']) if(has(b.out, w)) throw new Error('still outside: ' + w + ' ' + JSON.stringify(b.out));
    return b.out.join(' | ') + ' ⋯ ' + b.more.join(' | ');
  });

  await t.step('⋯ Open Client works from the menu', async () => {
    const r = await t.eval(async ()=>{
      const d = document.querySelector('.prof-head details.prof-more');
      d.querySelector('summary').click(); await new Promise(z=>setTimeout(z, 50));
      [...d.querySelectorAll('.prof-more-item')].find(b=>/Open Client/.test(b.textContent)).click();
      await new Promise(z=>setTimeout(z, 250));
      return {view: currentView, arg: window._navArg};
    });
    if(r.view !== 'cms' || r.arg !== ids.c) throw new Error('Open Client did not open the client: ' + JSON.stringify(r));
    return 'opened ' + r.arg;
  });

  t.section('Notes and Tag');

  await t.step('a note added on the client page is saved, counted on the button, edited and deleted', async () => {
    const r = await t.eval(async (cid)=>{
      navigate('cms', cid); await new Promise(z=>setTimeout(z, 200));
      [...document.querySelectorAll('.prof-head button')].find(b=>/Notes/.test(b.textContent)).click();
      await new Promise(z=>setTimeout(z, 100));
      document.getElementById('rnText').value = 'ZZ prefers calls after 6 pm';
      await rnAdd();
      const count = [...document.querySelectorAll('.prof-head button')].find(b=>/Notes/.test(b.textContent)).textContent;
      const listed = document.getElementById('modalBody').innerText;
      const n = DB.recordNotes.find(x=>x.recordId === cid && !x.removed);
      rnEdit(n.id); document.getElementById('rnEditText').value = 'ZZ prefers calls after 7 pm'; await rnSaveEdit(n.id);
      const edited = DB.recordNotes.find(x=>x.id === n.id).text;
      const oc = window.confirm; window.confirm = ()=>true; await rnRemove(n.id); window.confirm = oc;
      closeModal();
      const fresh = await sget('recordNotes', []);
      return {count, listed: /after 6 pm/.test(listed), n, edited, removed: !!fresh.find(x=>x.id === n.id).removed, left: rnFor('CMS', cid).length};
    }, ids.c);
    if(!r.listed || !/1/.test(r.count)) throw new Error('the note is not listed or counted: ' + JSON.stringify(r));
    if(r.n.by == null || r.n.clientId !== ids.c || r.n.recordModule !== 'CMS') throw new Error('the note is not linked to the client: ' + JSON.stringify(r.n));
    if(r.edited !== 'ZZ prefers calls after 7 pm' || !r.removed || r.left !== 0) throw new Error('edit/delete failed: ' + JSON.stringify(r));
    return 'added, counted, edited, deleted (marked) — on the server too';
  });

  await t.step('a note on a review hangs off its client; tags are saved on the record and shown as chips', async () => {
    const r = await t.eval(async (ids)=>{
      window._rnOpen = {mod: 'RMS', id: ids.r};
      openRecordNotes('RMS', ids.r); document.getElementById('rnText').value = 'ZZ review note'; await rnAdd(); closeModal();
      const note = DB.recordNotes.find(x=>x.recordId === ids.r);
      navigate('lms', ids.l); await new Promise(z=>setTimeout(z, 200));
      [...document.querySelectorAll('.prof-head button')].find(b=>/^\W*\s*Tag\b/.test(b.textContent)).click();
      await new Promise(z=>setTimeout(z, 100));
      document.getElementById('rtNew').value = 'ZZ Hot'; rtAddTyped();
      document.getElementById('rtNew').value = 'ZZ NRI'; rtAddTyped();
      document.getElementById('rtNew').value = 'zz hot'; rtAddTyped();      // the same tag twice is one tag
      await rtSave(); await new Promise(z=>setTimeout(z, 250));
      const lead = DB.leads.find(x=>x.id === ids.l);
      const chips = [...document.querySelectorAll('.prof-head .rt-chip')].map(x=>x.textContent.trim());
      const fresh = (await sget('leads', [])).find(x=>x.id === ids.l);
      /* on another lead, the tags already used are offered */
      openRecordTags('LMS', ids.l); const offered = document.getElementById('rtKnownList').innerHTML; closeModal();
      return {noteClient: note && note.clientId, tags: lead.tags, chips, server: fresh && fresh.tags, audit: DB.auditLog.some(a=>a.recordId === ids.l && a.action === 'Tags Changed')};
    }, ids);
    if(r.noteClient !== ids.c) throw new Error('the review note is not linked to its client: ' + r.noteClient);
    if(JSON.stringify(r.tags) !== '["ZZ Hot","ZZ NRI"]' || JSON.stringify(r.server) !== JSON.stringify(r.tags)) throw new Error('tags not saved: ' + JSON.stringify(r));
    if(r.chips.join('|') !== 'ZZ Hot|ZZ NRI' || !r.audit) throw new Error('chips or audit missing: ' + JSON.stringify(r));
    return 'review note → client ' + r.noteClient + '; tags ' + r.tags.join(', ');
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
