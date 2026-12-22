// Asked for (19-12-2026): where Duplicate clients finds the same PAN, an option for family mapping, and the
// family mapping in sync everywhere. The family is three fields (Family or Individual, Family Head, Family
// Mapping Type) set in three places that drifted apart; now one function writes them together.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const mk = () => t.eval(async ()=>{
    window.confirm = () => true; window._alerts = []; window.alert = m => window._alerts.push(String(m));
    const now = new Date().toISOString();
    const mkc = (name, extra) => { const c = Object.assign({id: uid('CMS'), cmsName: name, pan: 'ZZFAM1234Q', mobile: '9811100095', email: 'zz.fam@example.com', rmName: currentUser, branch: 'Pune', createdAt: now}, extra || {}); initState('CMS', c); DB.clients.push(c); return c; };
    const a = mkc('ZZ Mangal Jagtap'), b = mkc('ZZ Jayant Jagtap'), c = mkc('ZZ Mangal D Jagtap', {mobile: '', email: ''});
    await save('clients'); cmDupCache = null;
    return {a: a.id, b: b.id, c: c.id};
  });
  let ids;
  await t.step('1. a same-PAN group offers Family mapping beside Not the same person and Review & merge', async () => {
    ids = await mk();
    const r = await t.eval(async ()=>{
      openClientDuplicates(); await new Promise(z=>setTimeout(z, 400));
      const card = [...document.querySelectorAll('.modal .card')].find(x=>x.innerText.includes('ZZ Jayant Jagtap'));
      return card ? [...card.querySelectorAll('button')].map(b=>b.textContent.trim()) : null;
    });
    if(!r || !r.some(x=>/Family mapping/.test(x))) throw new Error(JSON.stringify(r));
  });
  await t.step('2. Save family: head and members written together; the group leaves the list; nothing merged', async () => {
    const r = await t.eval(async ids=>{
      const card = [...document.querySelectorAll('.modal .card')].find(x=>x.innerText.includes('ZZ Jayant Jagtap'));
      [...card.querySelectorAll('button')].find(b=>/Family mapping/.test(b.textContent)).click();
      await new Promise(z=>setTimeout(z, 300));
      document.querySelector(`input[name="cmFamHead"][value="${ids.b}"]`).click();
      document.getElementById('cmFamRel_' + ids.a).value = 'Spouse';
      document.getElementById('cmFamRel_' + ids.c).value = 'Spouse';
      await cmFamilySave();
      await new Promise(z=>setTimeout(z, 300));
      const srv = await sget('clients');
      const pick = id => { const c = srv.find(x=>x.id === id) || {}; return {fi: c.familyOrIndividual, t: c.familyMappingType, h: c.familyHeadLookup, rel: c.relationshipWithFamilyHead, del: !!c.deletedAt}; };
      const stillListed = cmDupGroups().groups.some(g=>g.ids.indexOf(ids.b) >= 0);
      return {a: pick(ids.a), b: pick(ids.b), c: pick(ids.c), stillListed, fam: pickFamilyOf({kind: 'client', r: DB.clients.find(x=>x.id === ids.b)})};
    }, ids);
    if(r.b.fi !== 'Family' || r.b.t !== 'Family Head' || r.b.h !== ids.b || r.b.rel !== 'Self') throw new Error('head: ' + JSON.stringify(r.b));
    [r.a, r.c].forEach(m=>{ if(m.fi !== 'Family' || m.t !== 'Family Member' || m.h !== ids.b || m.rel !== 'Spouse' || m.del) throw new Error('member: ' + JSON.stringify(m)); });
    if(r.stillListed) throw new Error('still in the duplicates list');
    if(!/head, 2 members/.test(r.fam)) throw new Error('family card: ' + r.fam);
  });
  await t.step('3. the Family Mapping stage keeps the profile in step: Individual clears the head, Family Head says Family', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Stage Family', rmName: currentUser, branch: 'Pune', createdAt: new Date().toISOString(), familyOrIndividual: 'Family', familyHeadLookup: 'CMS-OLDHEAD'};
      initState('CMS', c); c.cmsStage = 'familyMapping'; DB.clients.push(c); await save('clients');
      await doTransition('CMS', c.id, 'individual', {auto: true}); await new Promise(z=>setTimeout(z, 300));
      const one = Object.assign({}, (await sget('clients')).find(x=>x.id === c.id));
      const d = {id: uid('CMS'), cmsName: 'ZZ Stage Head', rmName: currentUser, branch: 'Pune', createdAt: new Date().toISOString(), familyOrIndividual: 'Individual'};
      initState('CMS', d); d.cmsStage = 'familyMapping'; DB.clients.push(d); await save('clients');
      await doTransition('CMS', d.id, 'familyHead', {auto: true}); await new Promise(z=>setTimeout(z, 300));
      const two = (await sget('clients')).find(x=>x.id === d.id);
      return {one: {fi: one.familyOrIndividual, t: one.familyMappingType, h: one.familyHeadLookup || ''}, two: {fi: two.familyOrIndividual, t: two.familyMappingType, h: two.familyHeadLookup}, did: d.id};
    });
    if(r.one.fi !== 'Individual' || r.one.t !== 'Individual' || r.one.h) throw new Error('individual: ' + JSON.stringify(r.one));
    if(r.two.fi !== 'Family' || r.two.t !== 'Family Head' || r.two.h !== r.did) throw new Error('head: ' + JSON.stringify(r.two));
  });
  await t.step('4. the client form: picking a head makes a Family Member, and marks the head', async () => {
    const r = await t.eval(async ()=>{
      const h = {id: uid('CMS'), cmsName: 'ZZ Form Head', rmName: currentUser, branch: 'Pune', createdAt: new Date().toISOString()};
      const m = {id: uid('CMS'), cmsName: 'ZZ Form Member', rmName: currentUser, branch: 'Pune', createdAt: new Date().toISOString()};
      initState('CMS', h); initState('CMS', m); DB.clients.push(h, m); await save('clients');
      m.familyOrIndividual = 'Family'; m.familyHeadLookup = h.id;
      familySync(m, 'profile'); familyMarkHead(m.familyHeadLookup);
      return {m: m.familyMappingType, h: h.familyMappingType, hf: h.familyOrIndividual};
    });
    if(r.m !== 'Family Member' || r.h !== 'Family Head' || r.hf !== 'Family') throw new Error(JSON.stringify(r));
  });
});
