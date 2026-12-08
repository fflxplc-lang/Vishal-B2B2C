/* CHANGES 23-11 · FAMILY REVIEW REPORT (23-11-2026).
   1. Family Head on the client form is a client picked from CMS.
   2. The review report asks Family or Individual. Family: one consolidated report of every member;
      not mapped to a family: says to map one first. Individual: the client alone.
   3. The consolidated sheets add up every member's investments.
   4. Detailed Portfolio: a tab per member, each with only their own data; the whole family unchanged.
   5. Freedom Blueprint: the client's goals from the Blueprint module, per member in a family. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  let ids;
  await t.step('a family of three (head Ramesh, Sunita, Kavya) with holdings, and a client with no family', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const mk = (name, pan, extra)=>{ const c = Object.assign({id: uid('CMS'), cmsName: name, pan, rmName: currentUser, branch: 'Varanasi', createdAt: now}, extra || {}); initState('CMS', c); DB.clients.push(c); return c; };
      const head = mk('ZZ Ramesh Fam', 'ZZRFA1234R'), wife = mk('ZZ Sunita Fam', 'ZZSFA1234S'), kid = mk('ZZ Kavya Fam', 'ZZKFA1234K'), solo = mk('ZZ Solo Person', 'ZZSOL1234P');
      wife.familyOrIndividual = 'Family'; wife.familyHeadLookup = head.id; wife.relationshipWithFamilyHead = 'Spouse';
      kid.familyOrIndividual = 'Family'; kid.familyHeadLookup = head.id; kid.relationshipWithFamilyHead = 'Daughter';
      await save('clients');
      await maSaveManual(head.id, 'NJ', 'MF', 'aum', [{security_name: 'ZZ Flexi Cap Fund', isin: 'INF000ZZ0001', invested: 100000, current_value: 150000}], 'typed in');
      await maSaveManual(wife.id, 'NJ', 'MF', 'aum', [{security_name: 'ZZ Flexi Cap Fund', isin: 'INF000ZZ0001', invested: 40000, current_value: 50000}], 'typed in');
      await maSaveManual(kid.id, 'NJ', 'MF', 'aum', [{security_name: 'ZZ Liquid Fund', isin: 'INF000ZZ0002', invested: 20000, current_value: 25000}], 'typed in');
      await maSaveManual(solo.id, 'NJ', 'MF', 'aum', [{security_name: 'ZZ Solo Fund', invested: 9000, current_value: 10000}], 'typed in');
      DB.clientGoals = (DB.clientGoals || []).concat([
        {id: uid('GOAL'), clientId: head.id, name: 'ZZ Retirement corpus', target: 30000000, targetDate: '2045-03-31', createdAt: now},
        {id: uid('GOAL'), clientId: kid.id, name: 'ZZ Kavya higher education', target: 2500000, targetDate: '2034-06-30', createdAt: now}]);
      await save('clientGoals');
      return {head: head.id, wife: wife.id, kid: kid.id, solo: solo.id};
    });
    return 'made';
  });

  await t.step('1 · Family Head on the client form is a pick of CMS clients, saved as the family link', async () => {
    const r = await t.eval(async (ids)=>{
      openClientForm(ids.wife); await new Promise(z=>setTimeout(z, 300));
      const box = document.getElementById('f_familyHeadLookup');
      const field = box ? box.closest('.field') : null;
      const label = field ? field.querySelector('label').textContent : '';
      const shown = field ? [...field.querySelectorAll('input')].map(i=>i.value).join(' ') : '';
      const opts = [shown].concat(box && box.options ? [...box.options].map(o=>o.textContent) : []);
      const val = box ? box.value : '';
      const textBox = !!document.getElementById('f_familyHead');
      closeModal();
      return {label, picks: opts.some(o=>/ZZ Ramesh Fam/.test(o)), val, textBox};
    }, ids);
    if(!/Family Head/.test(r.label) || !r.picks || r.val !== ids.head || r.textBox) throw new Error(JSON.stringify(r));
    return 'a client picker labelled Family Head, holding Ramesh; no free-text box';
  });

  const open = async (id, how) => {
    await t.eval(async ({id, how})=>{ ReviewReport.close && document.getElementById('rrOverlay') && !document.getElementById('rrOverlay').hidden && ReviewReport.close(); await ReviewReport.open(id, how); }, {id, how});
    for(let i = 0; i < 60; i++){ const ok = await t.eval(()=>!!document.querySelector('#xlTabs .xl-tab') || !!document.querySelector('#rrOverlay .empty-state')); if(ok) break; await t.wait(200); }
  };

  await t.step('2 · the report asks Family or Individual first', async () => {
    const r = await t.eval(async (id)=>{ await ReviewReport.open(id); await new Promise(z=>setTimeout(z, 200));
      const out = {fam: !!document.getElementById('rrChooseFamily'), ind: !!document.getElementById('rrChooseIndividual'), text: (document.querySelector('.modal') || {}).innerText || ''};
      closeModal(); return out; }, ids.wife);
    if(!r.fam || !r.ind || !/3 members/.test(r.text)) throw new Error(JSON.stringify(r));
    return 'Family (3 members, head Ramesh) or Individual';
  });

  await t.step('2 · Family for a client with no family: asked to map one first; nothing opens', async () => {
    const before = t.dialogs.length;
    await t.eval(async (id)=>{ await ReviewReport.open(id, 'family'); }, ids.solo);
    const said = t.dialogs.slice(before).join(' ');
    const opened = await t.eval(()=>{ const o = document.getElementById('rrOverlay'); return !!(o && !o.hidden && o.innerHTML); });
    if(!/not mapped to any family/i.test(said) || !/Map the client to a family first/.test(said) || opened) throw new Error(JSON.stringify({said, opened}));
    return '"ZZ Solo Person is not mapped to any family yet. Map the client to a family first…"';
  });

  await t.step('3 · Family, from Sunita\'s page: one report adding up all three; Individual: Sunita alone', async () => {
    await open(ids.wife, 'family');
    const fam = await t.eval(()=>({title: (document.querySelector('.xl-title b') || {}).textContent, kpis: (document.getElementById('xlKpis') || {}).innerText || ''}));
    await t.eval(()=>ReviewReport.close());
    await open(ids.wife, 'individual');
    const ind = await t.eval(()=>({title: (document.querySelector('.xl-title b') || {}).textContent, kpis: (document.getElementById('xlKpis') || {}).innerText || ''}));
    await t.eval(()=>ReviewReport.close());
    if(fam.title !== 'ZZ Ramesh Fam Family' || !/2,25,000/.test(fam.kpis) || ind.title !== 'ZZ Sunita Fam' || !/50,000/.test(ind.kpis) || /2,25,000/.test(ind.kpis))
      throw new Error(JSON.stringify({fam, ind}));
    return 'Family: "' + fam.title + '", ₹2,25,000 (1,50,000 + 50,000 + 25,000) · Individual: Sunita, ₹50,000';
  });

  await t.step('4 · Detailed Portfolio: whole family shows every member; each member\'s tab only theirs', async () => {
    await open(ids.head, 'family');
    const r = await t.eval(async ()=>{
      const tab = [...document.querySelectorAll('#xlTabs .xl-tab')].find(b=>/Detailed Portfolio/.test(b.textContent)); tab.click();
      await new Promise(z=>setTimeout(z, 300));
      const host = () => { const f = document.querySelector('#xlFolds:not([hidden]) [data-fold="open"]'); if(f) f.click(); return document.getElementById('xlHost').innerText; };
      const strip = [...document.querySelectorAll('#xlMembers .xl-mtab')].map(b=>b.textContent.trim());
      host(); await new Promise(z=>setTimeout(z, 150)); const whole = host();
      const pick = async name => { [...document.querySelectorAll('#xlMembers .xl-mtab')].find(b=>b.textContent.indexOf(name) >= 0).click();
        for(let i = 0; i < 40; i++){ await new Promise(z=>setTimeout(z, 150)); if(!/Putting .* together/.test(host())) break; } await new Promise(z=>setTimeout(z, 150)); return host(); };
      const sunita = await pick('ZZ Sunita Fam'), kavya = await pick('ZZ Kavya Fam');
      await pick('Whole family');
      return {strip, whole: {liquid: /Liquid Fund/.test(whole), flexiCount: (whole.match(/Flexi Cap Fund/g) || []).length},
        sunita: {flexi: /Flexi Cap Fund/.test(sunita), liquid: /Liquid Fund/.test(sunita), v: /50,000/.test(sunita), notHead: !/1,50,000/.test(sunita)},
        kavya: {liquid: /Liquid Fund/.test(kavya), flexi: /Flexi Cap Fund/.test(kavya)}};
    });
    const bad = [];
    if(r.strip.length !== 4 || !/Whole family/.test(r.strip[0])) bad.push('tabs ' + r.strip);
    if(!r.whole.liquid || r.whole.flexiCount < 2) bad.push('whole family ' + JSON.stringify(r.whole));
    if(!r.sunita.flexi || r.sunita.liquid || !r.sunita.v || !r.sunita.notHead) bad.push('Sunita ' + JSON.stringify(r.sunita));
    if(!r.kavya.liquid || r.kavya.flexi) bad.push('Kavya ' + JSON.stringify(r.kavya));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'tabs: ' + r.strip.join(' / ') + '; the whole family lists both Flexi Cap holdings and the Liquid fund; Sunita\'s tab only her ₹50,000 Flexi Cap; Kavya\'s only her Liquid fund';
  });

  await t.step('5 · Freedom Blueprint: the goals from the Blueprint module, by member; a goal changed there changes here', async () => {
    const r = await t.eval(async (ids)=>{
      const tab = [...document.querySelectorAll('#xlTabs .xl-tab')].find(b=>/Freedom Blueprint/.test(b.textContent)); tab.click();
      await new Promise(z=>setTimeout(z, 300));
      const g = () => (document.getElementById('xlGoals') || {}).innerText || '';
      const whole = g();
      [...document.querySelectorAll('#xlMembers .xl-mtab')].find(b=>/ZZ Kavya Fam/.test(b.textContent)).click(); await new Promise(z=>setTimeout(z, 150));
      const kavya = g();
      DB.clientGoals.find(x=>x.name === 'ZZ Kavya higher education').target = 3000000;
      [...document.querySelectorAll('#xlMembers .xl-mtab')].find(b=>/ZZ Kavya Fam/.test(b.textContent)).click(); await new Promise(z=>setTimeout(z, 150));
      const changed = g();
      ReviewReport.close();
      return {whole, kavya, changed};
    }, ids);
    const bad = [];
    if(!/ZZ Retirement corpus/.test(r.whole) || !/ZZ Kavya higher education/.test(r.whole) || !/family head/.test(r.whole)) bad.push('whole ' + r.whole.slice(0, 300));
    if(/ZZ Retirement corpus/.test(r.kavya) || !/25,00,000/.test(r.kavya)) bad.push('Kavya ' + r.kavya.slice(0, 300));
    if(!/30,00,000/.test(r.changed)) bad.push('not live: ' + r.changed.slice(0, 200));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'whole family: Ramesh\'s retirement and Kavya\'s education goals under each name; Kavya\'s tab only hers (₹25,00,000), then ₹30,00,000 once changed in the Blueprint';
  });

  await t.step('6 · the download has the dashboard\'s tabs: each member\'s Detailed Portfolio, the goals, RIA Insight per member — same figures', async () => {
    await open(ids.head, 'family');
    const r = await t.eval(async (ids)=>{
      /* RIA Insight open on Kavya's tab when Export is clicked: the main sheet must still be the whole family's */
      [...document.querySelectorAll('#xlTabs .xl-tab')].find(b=>/RIA Insight/.test(b.textContent)).click(); await new Promise(z=>setTimeout(z, 200));
      [...document.querySelectorAll('#xlMembers .xl-mtab')].find(b=>/ZZ Kavya Fam/.test(b.textContent)).click(); await new Promise(z=>setTimeout(z, 200));
      const Review = ReviewReport._review; const real = Review.exportFile; let got = null;
      Review.exportFile = async (data, edits, extras)=>{ const buffer = await Review.build(data, await Review.template(), {edits, extras}); got = {buffer, riaLines: data.riaLines}; return {buffer, name: 'zz.xlsx', date: data.today}; };
      try { document.getElementById('xlExport').click(); for(let i = 0; i < 80 && !got; i++) await new Promise(z=>setTimeout(z, 200)); }
      finally { Review.exportFile = real; }
      ReviewReport.close();
      if(!got) return {err: 'no export'};
      const zip = await JSZip.loadAsync(got.buffer);
      const wbx = await zip.file('xl/workbook.xml').async('string');
      const names = [...wbx.matchAll(/<sheet\b[^>]*name="([^"]+)"[^>]*?(state="hidden")?[^>]*\/>/g)].filter(m=>!/state="hidden"/.test(m[0])).map(m=>m[1].replace(/&amp;/g, '&'));
      const SheetView = ReviewReport._sheetView; const xw = await SheetView.load(await JSZip.loadAsync(got.buffer));
      const text = (sheet) => { const out = []; for(let r = 1; r <= 60; r++) for(let c = 1; c <= 21; c++){ const v = xw.value(sheet, r, c); if(v !== null && v !== undefined && v !== '') out.push(v); } return out; };
      /* each member's sheet against that member's own tab on the page (their workbook, built the same way) */
      const same = {};
      for(const [id, nm] of [[ids.head, 'ZZ Ramesh Fam'], [ids.wife, 'ZZ Sunita Fam'], [ids.kid, 'ZZ Kavya Fam']]){
        const d = await ReviewReport._load(id);
        const own = await SheetView.load((await Review.assemble(d, await Review.template(), {})).zip);
        let diff = 0, cells = 0;
        for(let r = 1; r <= 60; r++) for(let c = 1; c <= 21; c++){ const a = own.value('DETAILED PORTFOLIO', r, c), b = xw.value('Detailed – ' + nm, r, c); if(a !== null && a !== '') cells++; if(String(a ?? '') !== String(b ?? '')) diff++; }
        same[nm] = {cells, diff};
      }
      const whole = riaReviewInsight([ids.head, ids.wife, ids.kid]).lines, kavya = riaReviewInsight([ids.kid]).lines;
      const coverRef = text('Summary').some(v=>/ZZ RAMESH FAM FAMILY/.test(String(v)));
      return {names, same, sunita: text('Detailed – ZZ Sunita Fam').join(' | '), kavya: text('Detailed – ZZ Kavya Fam').join(' | '), goals: text('Client Goals').join(' | '),
        riaMain: JSON.stringify(got.riaLines) === JSON.stringify(whole), riaKavya: text('RIA Insight – ZZ Kavya Fam').join(' | '), kavyaLine: kavya[0] || '', coverRef};
    }, ids);
    if(r.err) throw new Error(r.err);
    const want = ['Cover', 'Summary', 'Portfolio Journey', 'Summary Portfolio', 'Detailed Portfolio', 'Detailed – ZZ Ramesh Fam', 'Detailed – ZZ Sunita Fam', 'Detailed – ZZ Kavya Fam', 'Freedom Blueprint', 'Client Goals', 'RIA Insight', 'RIA Insight – ZZ Ramesh Fam', 'RIA Insight – ZZ Sunita Fam', 'RIA Insight – ZZ Kavya Fam'];
    const bad = [];
    if(JSON.stringify(r.names) !== JSON.stringify(want)) bad.push('tabs ' + r.names.join(' / '));
    for(const [nm, x] of Object.entries(r.same)) if(x.diff || x.cells < 10) bad.push(nm + ' differs from their tab: ' + JSON.stringify(x));
    if(!/ZZ Flexi Cap Fund/.test(r.sunita) || /Liquid/.test(r.sunita) || !/50000/.test(r.sunita)) bad.push('Sunita ' + r.sunita.slice(0, 300));
    if(!/Liquid/.test(r.kavya) || /Flexi/.test(r.kavya)) bad.push('Kavya ' + r.kavya.slice(0, 300));
    if(!/ZZ Retirement corpus/.test(r.goals) || !/ZZ Kavya higher education/.test(r.goals) || !/family head/.test(r.goals)) bad.push('goals ' + r.goals.slice(0, 300));
    if(!r.riaMain) bad.push('RIA Insight sheet is not the whole family\'s');
    if(!r.riaKavya.includes(r.kavyaLine.slice(0, 30))) bad.push('Kavya RIA ' + r.riaKavya.slice(0, 200));
    if(!r.coverRef) bad.push('Summary no longer reads the name from Cover');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'tabs: ' + r.names.join(' / ') + '; each member\'s sheet cell-for-cell as their tab (' + Object.values(r.same).map(x=>x.cells).join('/') + ' cells); goals and RIA per member';
  });

  await t.step('7 · Freedom Blueprint Section A carries the client\'s details from CMS (page and file); a typed value still wins', async () => {
    const r = await t.eval(async (ids)=>{
      const c = DB.clients.find(x=>x.id === ids.solo);
      Object.assign(c, {mobile: '9876500011', email: 'zz.solo@example.test', profession: 'ZZ Engineer', dob: '15-08-1990', mailingCity: 'ZZ Varanasi', mailingCountry: 'India', rmName: currentUser});
      await save('clients');
      const SV = ReviewReport._sheetView, Review = ReviewReport._review;
      const wb = await SV.load((await Review.assemble(await ReviewReport._load(ids.solo), await Review.template(), {})).zip);
      const v = (ref) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); return wb.value('Freedom Blueprint', Number(m[2]), SV.colNum(m[1])); };
      const cells = {mobile: v('G8'), email: v('I8'), occ: v('M8'), dob: v('C11'), city: v('I11'), country: v('K11'), rm: v('M11')};
      const typed = await SV.load((await Review.assemble(await ReviewReport._load(ids.solo), await Review.template(), {personal: {mobile: '9000000000'}})).zip);
      await ReviewReport.open(ids.solo, 'individual'); await new Promise(z=>setTimeout(z, 600));
      [...document.querySelectorAll('#xlTabs .xl-tab')].find(b=>/Freedom Blueprint/.test(b.textContent)).click(); await new Promise(z=>setTimeout(z, 400));
      const page = document.getElementById('xlHost').innerText;
      ReviewReport.close();
      return {cells, rmName: teamName(currentUser), typedMobile: typed.value('Freedom Blueprint', 8, SV.colNum('G')), page: {mobile: /9876500011/.test(page), email: /zz\.solo@example\.test/.test(page), occ: /ZZ Engineer/.test(page), city: /ZZ Varanasi/.test(page)}};
    }, ids);
    const c = r.cells, bad = [];
    if(String(c.mobile) !== '9876500011' || c.email !== 'zz.solo@example.test' || c.occ !== 'ZZ Engineer' || c.city !== 'ZZ Varanasi' || c.country !== 'India' || c.rm !== r.rmName) bad.push('cells ' + JSON.stringify(c));
    if(typeof c.dob !== 'number') bad.push('dob ' + c.dob);
    if(String(r.typedMobile) !== '9000000000') bad.push('typed did not win: ' + r.typedMobile);
    if(Object.values(r.page).some(x=>!x)) bad.push('page ' + JSON.stringify(r.page));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'mobile, email, occupation, date of birth, city, country and RM from CMS, on the page and in the file; a typed mobile wins';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
