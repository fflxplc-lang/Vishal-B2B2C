/* THE WHOLE SITE ON A PHONE (changes 15-11-2026).

   Every module, a client and a lead, the main forms and the client's own
   pages are drawn at a phone's width (390px), and two things are measured:
   the page itself never scrolls sideways, and nothing sticks out past the
   screen except inside a box made to scroll (a wide table scrolls within
   its own frame). Each offender is named by its selector. */
const {suite} = require('../lib/harness');

const SCAN = () => {
  const W = window.innerWidth;
  const out = [];
  const docW = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  if(docW > W + 2) out.push({sel: 'PAGE scrolls sideways', w: docW});
  const scrollsX = el => { for(let e = el.parentElement; e && e !== document.body; e = e.parentElement){ const cs = getComputedStyle(e); if(/(auto|scroll)/.test(cs.overflowX) && e.clientWidth < W + 2) return true; } return false; };
  const desc = el => { let s = el.tagName.toLowerCase(); if(el.id) s += '#' + el.id; if(el.className && typeof el.className === 'string') s += '.' + el.className.trim().split(/\s+/).slice(0,2).join('.'); const p = el.parentElement; if(p && p.className && typeof p.className === 'string') s = '.' + p.className.trim().split(/\s+/)[0] + ' > ' + s; return s; };
  const roots = [document.getElementById('content'), document.querySelector('#overlay.show .modal'), document.querySelector('.topbar'), document.getElementById('root')].filter(Boolean);
  const seen = new Set();
  roots.forEach(r=>r.querySelectorAll('*').forEach(el=>{
    if(seen.has(el)) return; seen.add(el);
    const cs = getComputedStyle(el);
    if(cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') return;
    /* Decoration (a glow, a fixed clipped layer nobody can scroll to) is not content. */
    if(cs.pointerEvents === 'none' && cs.position === 'absolute' && !String(el.textContent || '').trim()) return;
    for(let e = el.parentElement; e && e !== document.body; e = e.parentElement){ const ps = getComputedStyle(e); if(ps.position === 'fixed' && ps.pointerEvents === 'none') return; }
    const rect = el.getBoundingClientRect();
    if(!rect.width || !rect.height) return;
    if(rect.right > W + 2 && !scrollsX(el)){
      /* report the outermost offender only */
      let p = el.parentElement, parentOff = false;
      while(p && p !== document.body){ const pr = p.getBoundingClientRect(); if(pr.right > W + 2 && !scrollsX(p)) { parentOff = true; break; } p = p.parentElement; }
      if(!parentOff) out.push({sel: desc(el) + ' "' + String(el.textContent || '').trim().slice(0, 40) + '" style=' + (el.getAttribute('style') || '').slice(0, 80), w: Math.round(rect.right)});
    }
  }));
  return out;
};

suite(async t => {
  await t.page.setViewportSize({width: 390, height: 844});
  await t.home();
  const report = {};
  const views = await t.eval(()=>Object.keys(NAV_LABELS).filter(v=>!['allocpdf','planoutput'].includes(v)));
  for(const v of views){
    try { await t.eval(v=>{ closeModal && closeModal(); navigate(v); }, v); await t.wait(300); report[v] = await t.eval(SCAN); }
    catch(e){ report[v] = [{sel: 'ERROR ' + e.message}]; }
  }
  const recs = {
    client: ()=>{ const c = DB.clients.find(x=>!x.deletedAt); if(c){ window._clientTab = 'overview'; navigate('cms', c.id); } },
    lead: ()=>{ const l = DB.leads.find(x=>!x.deletedAt); if(l) navigate('lms', l.id); },
    setupForms: ()=>navigate('settings', 'forms'),
  };
  for(const [k, fn] of Object.entries(recs)){
    try { await t.eval(`(${fn.toString()})()`); await t.wait(400); report['rec:' + k] = await t.eval(SCAN); } catch(e){ report['rec:' + k] = [{sel: 'ERROR ' + e.message}]; }
  }
  const modals = {clientForm: ()=>openClientForm(), query: ()=>openQueryForm(), meeting: ()=>openMeetingForm(), txn: ()=>openTransactionForm(),
    dwt: ()=>openDwtSlotEditor(localDateKey(), '09:00')};
  for(const [k, fn] of Object.entries(modals)){
    try { await t.eval(`(${fn.toString()})()`); await t.wait(300); report['modal:' + k] = await t.eval(SCAN); await t.eval(()=>closeModal()); } catch(e){ report['modal:' + k] = [{sel: 'ERROR ' + e.message}]; }
  }
  /* The client's own pages. */
  const tok = await t.eval(async ()=>{ const l = {id: uid('LMS'), firstName: 'ZZ Mobile', lastName: 'Lead', mobile: '9000033333', email: 'zz.m@finowise.test', assignedTo: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
    initState('LMS', l); DB.leads.push(l); await save('leads'); return {fq: await createDocLink(l.id, fqLinkStage(), {fqPick: true}), cif: await createDocLink(l.id, 'CIF', {})}; });
  for(const [k, token] of Object.entries(tok)){
    await t.doc(token, 1500);
    report['client:' + k] = await t.eval(SCAN);
    if(k === 'fq'){ await t.eval(()=>{ try { fqaPickStage('FQ_YOUNG'); } catch(e){} }); await t.wait(300); report['client:fq-details'] = await t.eval(SCAN); }
  }
  /* The side menu on a phone: shut on arrival, shut after choosing a page,
     and a tap on the page behind it shuts it. */
  await t.page.setViewportSize({width: 390, height: 844});
  await t.home();
  const nav = await t.eval(async ()=>{
    const shut = () => document.querySelector('.sidebar').classList.contains('collapsed');
    const r = {arrival: shut()};
    toggleSidebar(); await new Promise(z=>setTimeout(z, 100)); r.opened = !shut(); r.scrim = !!document.querySelector('.nav-scrim');
    navigate('cms'); await new Promise(z=>setTimeout(z, 100)); r.afterNav = shut();
    toggleSidebar(); await new Promise(z=>setTimeout(z, 100)); document.querySelector('.nav-scrim').click(); await new Promise(z=>setTimeout(z, 100)); r.afterScrim = shut();
    return r;
  });
  await t.page.setViewportSize({width: 1500, height: 950});
  await t.home();
  const desk = await t.eval(()=>!document.querySelector('.sidebar').classList.contains('collapsed'));
  if(process.env.MOBILE_OUT) require('fs').writeFileSync(process.env.MOBILE_OUT, JSON.stringify(report, null, 1));

  await t.step('every screen fits a phone: no sideways page scroll, nothing past the edge', async () => {
    const bad = [];
    Object.entries(report).forEach(([v, items])=>items.forEach(i=>bad.push(v + ': ' + i.sel + (i.w ? ' (' + i.w + 'px)' : ''))));
    if(bad.length) throw new Error(bad.length + ' problem(s): ' + bad.slice(0, 15).join(' | '));
    return Object.keys(report).length + ' screens fit at 390px';
  });
  await t.step('the menu on a phone is shut until opened, and gets out of the way', async () => {
    if(!nav.arrival) throw new Error('the menu covers the page on arrival');
    if(!nav.opened || !nav.scrim) throw new Error('the menu did not open over a dimmed page');
    if(!nav.afterNav) throw new Error('the menu stayed open after choosing a page');
    if(!nav.afterScrim) throw new Error('tapping the page behind did not shut the menu');
    if(!desk) throw new Error('on a laptop the menu is no longer beside the page');
    return 'shut on arrival; opens over a dimmed page; shuts after a choice or a tap; open beside the page on a laptop';
  });
});
