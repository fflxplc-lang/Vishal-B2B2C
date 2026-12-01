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

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
