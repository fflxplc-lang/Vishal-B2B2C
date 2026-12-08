/* CMS AND RMS SAY THE SAME THING (01-12-2026).

   Reported: a client with a review in RMS showed "Client Created (from LMS)"
   in CMS. A review that came into RMS by an import or the New Review form
   left the client where CMS had them, and Convert to RMS on such a client
   made a second review. Checked here (synthetic data):
   · a client already like this shows a banner, and the RMS conversions panel
     lists them; Mark as Converted moves them, makes no review, says why, and
     counts on the day they came into RMS;
   · a review added with the New Review form moves its client;
   · reviews brought in by an import move their clients;
   · Convert to RMS on a client with an open review uses it — no second one. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;

  await t.step('a client at the first CMS step with a review already in RMS (as the 18-11 import left them)', async () => {
    ids = await t.eval(async ()=>{
      const mk = (name, branch)=>{ const c = {id: uid('CMS'), cmsName: name, branch: branch || 'Mumbai', rmName: currentUser, clientCategory: 'Charlie', createdAt: '2026-11-18T00:00:00.000Z'}; initState('CMS', c); return c; };
      const a = mk('ZZ Harshada Align'), b = mk('ZZ Form Review'), c = mk('ZZ Imported Review'), d = mk('ZZ Convert Twice');
      d.cmsStage = 'readyForRMS';
      DB.clients = DB.clients.concat([a, b, c, d]); await save('clients');
      const rv = {id: uid('RMS'), clientId: a.id, reviewType: 'Portfolio Review', meetingDate: '2027-11-18', createdAt: '2026-11-18T00:00:00.000Z'}; initState('RMS', rv);
      const rv2 = {id: uid('RMS'), clientId: d.id, reviewType: 'Portfolio Review', meetingDate: '2027-01-05', createdAt: '2026-11-18T00:00:00.000Z'}; initState('RMS', rv2);
      DB.reviews = DB.reviews.concat([rv, rv2]); await save('reviews');
      return {a: a.id, b: b.id, c: c.id, d: d.id, rv: rv.id, rv2: rv2.id};
    });
    return JSON.stringify(ids);
  });

  await t.step('the client page says it is in RMS but not converted; the RMS conversions panel lists it', async () => {
    const r = await t.eval(async (ids)=>{
      navigate('cms', ids.a); await new Promise(z=>setTimeout(z, 250));
      const banner = (document.getElementById('cmsInRmsBanner') || {}).innerText || '';
      navigate('rms'); await new Promise(z=>setTimeout(z, 200));
      convState().open = true; convState().from = '2026-11-01'; render(); await new Promise(z=>setTimeout(z, 200));
      const panel = (document.getElementById('convUnaligned') || {}).innerText || '';
      return {banner, panel};
    }, ids);
    if(!/already in RMS/.test(r.banner) || r.banner.indexOf(ids.rv) < 0 || !/Client Created/.test(r.banner)) throw new Error('banner: ' + r.banner);
    if(!/ZZ Harshada Align/.test(r.panel) || /ZZ Form Review/.test(r.panel)) throw new Error('panel: ' + r.panel);
    return r.banner.replace(/\s+/g, ' ').slice(0, 160);
  });

  await t.step('Mark all as Converted to RMS moves them, makes no review, says why, and counts on the day they came into RMS', async () => {
    const r = await t.eval(async (ids)=>{
      const before = DB.reviews.filter(x=>!x.deletedAt).length;
      const oc = window.confirm; window.confirm = ()=>true;
      document.querySelector('#convUnaligned button').click();
      for(let i = 0; i < 40 && stateOf('CMS', DB.clients.find(c=>c.id === ids.a)) !== 'convertedToRMS'; i++) await new Promise(z=>setTimeout(z, 100));
      await new Promise(z=>setTimeout(z, 300));
      window.confirm = oc;
      const a = DB.clients.find(c=>c.id === ids.a);
      const fresh = (await sget('clients', [])).find(c=>c.id === ids.a);
      const last = a.blueprintHistory[a.blueprintHistory.length - 1];
      convState().from = '2026-11-18'; convState().to = '2026-11-18';
      const counted = convRows().rows.some(x=>x.c.id === ids.a);
      return {stage: stateOf('CMS', fresh), last, reviews: DB.reviews.filter(x=>!x.deletedAt).length - before,
        audit: DB.auditLog.some(x=>x.recordId === ids.a && /Converted to RMS/.test(x.action)), counted, left: cmsUnconvertedInRms().map(c=>c.id)};
    }, ids);
    if(r.stage !== 'convertedToRMS') throw new Error('not moved: ' + r.stage);
    if(r.reviews !== 0) throw new Error('a review was made: ' + r.reviews);
    if(r.last.reviewId !== ids.rv || r.last.effectiveAt !== '2026-11-18T00:00:00.000Z' || !/Already in RMS/.test(r.last.via)) throw new Error('history: ' + JSON.stringify(r.last));
    if(!r.audit || !r.counted) throw new Error('audit / counted: ' + JSON.stringify(r));
    if(r.left.indexOf(ids.a) >= 0) throw new Error('still listed');
    return 'converted (server agrees), no new review, timeline says why, counted on 18 Nov';
  });

  await t.step('Mark as Converted on the client page asks for what the passed steps record, saves it, and notes the rest', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Sapna Steps', branch: 'Mumbai', rmName: currentUser, clientCategory: 'Alpha', kycStatus: 'Validated', email: 'sapna@zz.test', createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'cifStage';
      DB.clients.push(c); await save('clients');
      const rv = {id: uid('RMS'), clientId: c.id, reviewType: 'Portfolio Review', meetingDate: '2027-06-01', createdAt: '2026-11-18T00:00:00.000Z'}; initState('RMS', rv);
      DB.reviews.push(rv); await save('reviews');
      navigate('cms', c.id); await new Promise(z=>setTimeout(z, 250));
      document.querySelector('#cmsInRmsBanner button').click(); await new Promise(z=>setTimeout(z, 150));
      const asked = [...document.querySelectorAll('#cmsConvFields [data-step] label')].map(l=>l.textContent.trim());
      const ucc = document.getElementById('f_uccNo'); if(ucc) ucc.value = 'ZZUCC777';
      const ref = document.getElementById('f_transactionOrderRef'); if(ref) ref.value = 'ZZREF-1';
      const oc = window.confirm; let warned = ''; window.confirm = m=>{ warned = m; return true; };
      await cmsAlignOneSave(c.id); await new Promise(z=>setTimeout(z, 300));
      window.confirm = oc;
      const fresh = (await sget('clients', [])).find(x=>x.id === c.id);
      const audit = DB.auditLog.filter(a=>a.recordId === c.id && /Converted to RMS/.test(a.action)).slice(-1)[0];
      return {asked, warned, stage: stateOf('CMS', fresh), ucc: fresh.uccNo, ref: fresh.transactionOrderRef, kyc: fresh.kycStatus, email: fresh.email, cat: fresh.clientCategory,
        skipped: (fresh.cmsSkipped || []).map(x=>x.what), audit: audit ? audit.details.map(d=>d.field + '=' + d.newValue).join(' | ') : ''};
    });
    if(!r.asked.some(x=>/UCC/.test(x)) || !r.asked.some(x=>/Mandate Status/.test(x)) || r.asked.some(x=>/KYC Status|Client Category/.test(x))) throw new Error('asked: ' + JSON.stringify(r.asked));
    if(r.stage !== 'convertedToRMS' || r.ucc !== 'ZZUCC777' || r.ref !== 'ZZREF-1') throw new Error('not saved: ' + JSON.stringify(r));
    if(r.kyc !== 'Validated' || r.email !== 'sapna@zz.test' || r.cat !== 'Alpha') throw new Error('existing data changed: ' + JSON.stringify(r));
    if(!/left empty/.test(r.warned) || !r.skipped.some(x=>/Mandate Status/.test(x)) || r.skipped.some(x=>/UCC/.test(x))) throw new Error('skips: ' + JSON.stringify(r));
    if(!/UCC No\.=ZZUCC777/.test(r.audit) || !/left to fill in later/.test(r.audit)) throw new Error('audit: ' + r.audit);
    return 'asked ' + r.asked.length + ' (not KYC or category, already filled); UCC and order ref saved; ' + r.skipped.length + ' noted as skipped';
  });

  await t.step('a client already marked converted shows the details still empty, and Fill them in saves them', async () => {
    const r = await t.eval(async ()=>{
      const c = DB.clients.find(x=>x.cmsName === 'ZZ Sapna Steps');
      navigate('cms', c.id); await new Promise(z=>setTimeout(z, 250));
      const note = (document.getElementById('cmsAlignedGaps') || {}).innerText || '';
      document.querySelector('#cmsAlignedGaps button').click(); await new Promise(z=>setTimeout(z, 150));
      const ms = document.getElementById('f_mandateStatus');
      if(ms){ const o = ms.options ? [...ms.options].find(x=>x.value) : null; ms.value = o ? o.value : 'Approved'; }
      const pick = ms ? ms.value : '';
      await cmsSaveAlignedGaps(c.id); await new Promise(z=>setTimeout(z, 300));
      const fresh = (await sget('clients', [])).find(x=>x.id === c.id);
      const note2 = (document.getElementById('cmsAlignedGaps') || {}).innerText || '';
      return {note, pick, saved: fresh.mandateStatus, skippedMandate: (fresh.cmsSkipped || []).some(x=>/Mandate Status/.test(x.what)), note2};
    });
    if(!/Marked converted to RMS from/.test(r.note) || !/CIF Stage/.test(r.note)) throw new Error('note: ' + r.note);
    if(!r.pick || r.saved !== r.pick || r.skippedMandate) throw new Error('fill: ' + JSON.stringify(r));
    if(/Mandate Status/.test(r.note2)) throw new Error('still listed after filling: ' + r.note2);
    return 'note shown; Mandate Status saved as "' + r.saved + '" and no longer listed or skipped';
  });

  await t.step('a review added with the New Review form moves its client to Converted to RMS', async () => {
    const r = await t.eval(async (ids)=>{
      openReviewForm(null, ids.b); await new Promise(z=>setTimeout(z, 100));
      const md = document.getElementById('f_meetingDate'); if(md) md.value = '2027-02-01';
      const rt = document.getElementById('f_reviewType'); if(rt){ const o = rt.options ? [...rt.options].find(x=>x.value) : null; rt.value = o ? o.value : 'Portfolio Review'; }
      let asked = ''; const oc = window.confirm; window.confirm = m=>{ asked = m; return true; };
      await saveReview('');
      window.confirm = oc;
      const b = (await sget('clients', [])).find(c=>c.id === ids.b);
      return {asked, stage: stateOf('CMS', b), via: (b.blueprintHistory.slice(-1)[0] || {}).via, reviews: DB.reviews.filter(x=>x.clientId === ids.b && !x.deletedAt).length};
    }, ids);
    if(!/Client Created/.test(r.asked) || r.stage !== 'convertedToRMS' || !/added in RMS/.test(r.via) || r.reviews !== 1) throw new Error(JSON.stringify(r));
    return 'asked first, then converted: ' + r.via;
  });

  await t.step('reviews brought in by an import move their clients', async () => {
    const r = await t.eval(async (ids)=>{
      const src = exportSource('reviews');
      await impBackWrite([{srcId: 'reviews', src, add: [{id: '', row: {clientId: ids.c, reviewType: 'Portfolio Review', meetingDate: '2027-03-03', createdAt: new Date().toISOString()}}], update: [], skip: []}], null);
      const c = (await sget('clients', [])).find(x=>x.id === ids.c);
      return {stage: stateOf('CMS', c), via: (c.blueprintHistory.slice(-1)[0] || {}).via, n: impAlignedClients};
    }, ids);
    if(r.stage !== 'convertedToRMS' || !/import/.test(r.via) || r.n < 1) throw new Error(JSON.stringify(r));
    return 'converted: ' + r.via;
  });

  await t.step('RMS shows the bulk-imported reviews and their clients\' CMS step, with a chip for those not converted', async () => {
    const r = await t.eval(async ()=>{
      /* as an import before today left it: an undo record naming the review, the client still at an early CMS step */
      const c = {id: uid('CMS'), cmsName: 'ZZ Legacy Import Client', branch: 'Mumbai', rmName: currentUser, createdAt: '2026-11-18T00:00:00.000Z'}; initState('CMS', c);
      DB.clients.push(c); await save('clients');
      const rv = {id: uid('RMS'), clientId: c.id, reviewType: 'Portfolio Review', meetingDate: '2027-02-02', createdAt: '2026-11-18T00:00:00.000Z'}; initState('RMS', rv);
      DB.reviews.push(rv); await save('reviews');
      DB.importUndo = (DB.importUndo || []).concat([{id: uid('IUN'), at: '2026-11-18T00:00:00.000Z', by: currentUser, file: 'zz-reviews.xlsx', created: [{srcId: 'reviews', id: rv.id}], updated: []}]);
      await save('importUndo');
      window._rmsChip = ''; window._rmsSearch = ''; navigate('rms'); await new Promise(z=>setTimeout(z, 300));
      const chips = [...document.querySelectorAll('.quick-chip')].map(b=>b.textContent.trim());
      const chip = [...document.querySelectorAll('.quick-chip')].find(b=>/not converted in CMS/.test(b.textContent));
      chip.click(); await new Promise(z=>setTimeout(z, 300));
      const rows = [...document.querySelectorAll('#rmsTable tbody tr')].map(tr=>tr.innerText.replace(/\s+/g, ' '));
      const badge = (document.querySelector('#rmsTable tbody tr .badge.muted[title]') || {}).title || '';
      const all = [...document.querySelectorAll('.quick-chip')].find(b=>/^📥 Bulk imported/.test(b.textContent.trim()));
      all.click(); await new Promise(z=>setTimeout(z, 300));
      const allRows = [...document.querySelectorAll('#rmsTable tbody tr')].map(tr=>tr.innerText.replace(/\s+/g, ' '));
      window._rmsChip = '';
      return {chips, rows, badge, allRows};
    });
    if(!r.chips.some(x=>/Bulk imported \(\d+\)/.test(x))) throw new Error('no Bulk imported chip: ' + JSON.stringify(r.chips));
    if(r.rows.length !== 1 || !/ZZ Legacy Import Client/.test(r.rows[0]) || !/CMS: Client Created/.test(r.rows[0]) || !/Imported/.test(r.rows[0])) throw new Error('not converted: ' + JSON.stringify(r.rows));
    if(!/18 Nov 2026/.test(r.badge) || !/zz-reviews\.xlsx/.test(r.badge)) throw new Error('badge: ' + r.badge);
    if(!r.allRows.some(x=>/ZZ Imported Review/.test(x) && /Converted to RMS/.test(x)) || !r.allRows.some(x=>/ZZ Legacy Import Client/.test(x))) throw new Error('all imported: ' + JSON.stringify(r.allRows));
    return 'Bulk imported ' + r.allRows.length + ' (with the CMS step of each); not converted 1 · ' + r.badge;
  });

  await t.step('Convert to RMS on a client who already has an open review uses it — no second review', async () => {
    const r = await t.eval(async (ids)=>{
      const before = DB.reviews.filter(x=>x.clientId === ids.d && !x.deletedAt).length;
      await doTransition('CMS', ids.d, 'convertToRMS');
      await new Promise(z=>setTimeout(z, 300));
      const d = DB.clients.find(c=>c.id === ids.d);
      return {stage: stateOf('CMS', d), before, after: DB.reviews.filter(x=>x.clientId === ids.d && !x.deletedAt).length,
        prep: DB.tasks.filter(x=>x.clientId === ids.d && x.taskType === 'Prepare Review Form').length};
    }, ids);
    if(r.stage !== 'convertedToRMS') throw new Error('not converted: ' + JSON.stringify(r));
    if(r.after !== r.before || r.prep !== 0) throw new Error('a second review or task was made: ' + JSON.stringify(r));
    return 'converted on the review already in RMS (' + r.after + ' review, no extra task)';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
