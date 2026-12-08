/* PNG — PARTNER NURTURE GROUP (07-12-2026): a participant not onboarded is
   marked Not Onboarded from the step they stopped at and joins PNG, with the
   PPS prospects in the community; moving one back returns it to the step it
   left. A workflow saved before PNG existed is given the new step. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('every Onboarding step offers Not Onboarded; a saved workflow gets it too', async () => {
    const r = await t.eval(async () => {
      const bp = getBlueprint('PMS');
      const open = bp.states.filter(s => !s.terminal).map(s => s.id);
      const missing = open.filter(id => !availableTransitions('PMS', id, 'forward', {}).some(x => x.to === PNG_STATE));
      const saved = JSON.parse(JSON.stringify(BLUEPRINTS.PMS));
      saved.states = saved.states.filter(s => s.id !== PNG_STATE);
      saved.transitions = saved.transitions.filter(x => x.to !== PNG_STATE && x.from !== PNG_STATE);
      const before = DB.config.blueprints.PMS;
      DB.config.blueprints.PMS = saved;
      await migratePartnerJourneyBlueprints();
      const got = getBlueprint('PMS').states.some(s => s.id === PNG_STATE) && getBlueprint('PMS').transitions.some(x => x.id === 'pngT_welcomed');
      if(before) DB.config.blueprints.PMS = before; else delete DB.config.blueprints.PMS;
      await save('config');
      return {open: open.length, missing, got, rail: railItems(NAV_GROUPS.find(g => g.id === 'partnerjourney')).includes('png')};
    });
    if(r.missing.length || !r.got || !r.rail) throw new Error(JSON.stringify(r));
    return r.open + ' Onboarding steps offer Not Onboarded — Move to PNG; a saved workflow is given it; PNG is on the rail';
  });

  await t.step('Not Onboarded and PPS community appear in PNG; moving back returns to the step left', async () => {
    const r = await t.eval(async () => {
      const now = new Date().toISOString();
      const p = {id: 'PMS-PNG-1', firstName: 'ZZ Nurture', lastName: 'Partner', mobile: '9876512345', assignedTo: currentUser, createdAt: now};
      initState('PMS', p); pjPartners().push(p);
      await doTransition('PMS', p.id, 'gurukulAccessT');
      await doTransition('PMS', p.id, 'pngT_gurukulAccess');
      const at = [stateOf('PMS', p), !!p.nurtureSince, pngReturnState(p)];
      const offered = availableTransitions('PMS', PNG_STATE, 'forward', p).map(x => x.id);
      const q = {id: 'PPS-PNG-1', firstName: 'ZZ Community', lastName: 'Prospect', mobile: '9876512346', assignedTo: currentUser, createdAt: now};
      initState('PPS', q); q.ppsStage = 'community'; q.blueprintHistory.push({state: 'community', at: now, by: currentUser}); pjProspects().push(q);
      await save('pjPartners'); await save('partnerProspects');
      navigate('png'); await new Promise(z => setTimeout(z, 300));
      const rows = [...document.querySelectorAll('#pngTable tbody tr')].map(tr => tr.innerText.replace(/\s+/g, ' '));
      const mine = rows.filter(x => /ZZ Nurture|ZZ Community/.test(x));
      window._pngChip = 'onb'; render();
      const onb = [...document.querySelectorAll('#pngTable tbody tr')].filter(tr => /ZZ Community/.test(tr.innerText)).length;
      window._pngChip = '';
      window.confirm = () => true;
      await pngMoveBack('PMS', p.id);
      const back = [stateOf('PMS', p), !!p.nurtureSince];
      navigate('png'); await new Promise(z => setTimeout(z, 200));
      const after = [...document.querySelectorAll('#pngTable tbody tr')].filter(tr => /ZZ Nurture/.test(tr.innerText)).length;
      return {at, offered, mine, onb, back, after};
    });
    const bad = [];
    if(r.at.join() !== 'notOnboarded,true,gurukulAccess') bad.push('at ' + r.at);
    if(r.offered.join() !== 'pngBackT_gurukulAccess') bad.push('offered ' + r.offered);
    if(r.mine.length !== 2 || !r.mine.some(x => /Not Onboarded/.test(x) && /Freedom Gurukul Access/.test(x) && /Move Back to Onboarding/.test(x))
      || !r.mine.some(x => /PPS Community/.test(x) && /Invite to Next Session/.test(x))) bad.push('rows ' + JSON.stringify(r.mine));
    if(r.onb !== 0) bad.push('the Not Onboarded chip shows community prospects');
    if(r.back.join() !== 'gurukulAccess,false' || r.after !== 0) bad.push('back ' + JSON.stringify(r));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'Not Onboarded from Gurukul Access → PNG, beside a PPS community prospect; moved back to Gurukul Access and gone from PNG';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
