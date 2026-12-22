/* A STEP SKIPPED AND THEN DONE IS NOT "SKIPPED" (17-12-2026).

   Reported: a client's Mandate Status was skipped, the client was brought back, and the mandate was then
   approved ("Mandate Approved": mandate ID and amount recorded, on the client and in the timeline) — yet the
   workflow bar still said "Mandate Status (skipped)", which contradicted the timeline. The bar marked a step
   skipped if it had ever been skipped. Now the last word on a step decides. Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const bar = (rec, module) => t.eval(([rec, module]) => {
    const path = module === 'CMS' ? CMS_PRIMARY_PATH : lmsPrimaryPathFor(rec);
    const div = document.createElement('div'); div.innerHTML = stepperHtml(module, rec, path);
    return {skipped: Array.from(div.querySelectorAll('.step.skipped')).map(e => e.querySelector('.lbl').firstChild.textContent.trim()),
      done: Array.from(div.querySelectorAll('.step.done')).map(e => e.querySelector('.lbl').firstChild.textContent.trim()),
      badges: Array.from(div.querySelectorAll('.badge.muted')).map(e => e.textContent.split(' · ')[0].trim())};
  }, [rec, module]);

  /* The reported client: ... Mandate Registration → E Mandate → Mandate Status → Skip → Place Order → Back →
     Mandate Status → Mandate Approved → Place Order → Skip × 3 → Family Mapping → … → Converted to RMS. */
  const at = i => new Date(Date.UTC(2026, 11, 17, 6, i)).toISOString();
  const h = (state, i, extra) => Object.assign({state, at: at(i), by: 'ZZ'}, extra || {});
  const client = {id: 'ZZ-CL1', cmsName: 'ZZ Mandate Client', cmsStage: 'convertedToRMS', blueprintHistory: [
    h('clientCreated', 0), h('cifStage', 1), h('cifReceived', 2), h('docsVerification', 3), h('kycStage', 4),
    h('onboardingProcess', 5), h('mandateRegistration', 6, {via: 'Skipped — Onboarding Process', skipped: true, skippedFrom: 'onboardingProcess'}),
    h('mandateStatus', 7, {via: 'E Mandate'}),
    h('initiateTransaction', 8, {via: 'Skipped — Mandate Status', skipped: true, skippedFrom: 'mandateStatus'}),
    h('mandateStatus', 9, {via: 'Back — from Place Order', back: true}),
    h('initiateTransaction', 10, {via: 'Mandate Approved'}),
    h('transactionPlaced', 11, {via: 'Skipped — Place Order', skipped: true, skippedFrom: 'initiateTransaction'}),
    h('unitAllotted', 12, {via: 'Skipped — Transaction Placed', skipped: true, skippedFrom: 'transactionPlaced'}),
    h('familyMapping', 13, {via: 'Skipped — Unit Allotted', skipped: true, skippedFrom: 'unitAllotted'}),
    h('loginCredentials', 14), h('readyForRMS', 15), h('convertedToRMS', 16)],
    cmsSkipped: [{kind: 'step', state: 'onboardingProcess', what: 'Onboarding Process', at: at(5)},
      {kind: 'step', state: 'mandateStatus', what: 'Mandate Status', at: at(8)},
      {kind: 'step', state: 'initiateTransaction', what: 'Place Order', at: at(11)},
      {kind: 'step', state: 'transactionPlaced', what: 'Transaction Placed', at: at(12)},
      {kind: 'step', state: 'unitAllotted', what: 'Unit Allotted', at: at(13)},
      {kind: 'field', state: 'initiateTransaction', what: 'ZZ Order Ref', at: at(11)}]};

  await t.step('Mandate Status skipped, then approved after a Back, shows done — not skipped', async () => {
    const r = await bar(client, 'CMS');
    const label = id => t.eval(id => stateLabel('CMS', id), id);
    const ms = await label('mandateStatus');
    if(r.skipped.includes(ms)) throw new Error('"' + ms + '" still marked skipped; skipped: ' + r.skipped.join(', '));
    if(!r.done.includes(ms)) throw new Error('"' + ms + '" not shown done');
    if(r.badges.includes('Mandate Status')) throw new Error('"Mandate Status" still in the Skipped list: ' + r.badges.join(' | '));
    return ms + ' done';
  });

  await t.step('steps whose last word was a skip still show skipped — each once in the list', async () => {
    const r = await bar(client, 'CMS');
    const want = await t.eval(() => ['onboardingProcess', 'initiateTransaction', 'transactionPlaced', 'unitAllotted'].map(id => stateLabel('CMS', id)));
    if(r.skipped.join('|') !== want.join('|')) throw new Error('skipped: ' + r.skipped.join(', ') + ' / wanted ' + want.join(', '));
    const steps = r.badges.filter(b => !/›/.test(b));
    if(steps.join('|') !== 'Onboarding Process|Place Order|Transaction Placed|Unit Allotted') throw new Error('list: ' + r.badges.join(' | '));
    if(!r.badges.some(b => /ZZ Order Ref/.test(b))) throw new Error('the check passed over is no longer listed');
    return r.skipped.join(', ') + ' + the check passed over';
  });

  await t.step('a step skipped twice and done after the second Back is done', async () => {
    const c = JSON.parse(JSON.stringify(client));
    c.blueprintHistory.splice(10, 0, h('initiateTransaction', 9.5, {via: 'Skipped — Mandate Status', skipped: true, skippedFrom: 'mandateStatus'}), h('mandateStatus', 9.7, {back: true}));
    c.cmsSkipped.push({kind: 'step', state: 'mandateStatus', what: 'Mandate Status', at: at(9.5)});
    const r = await bar(c, 'CMS');
    if(r.skipped.includes(await t.eval(() => stateLabel('CMS', 'mandateStatus')))) throw new Error('marked skipped');
  });

  await t.step('a client whose history says nothing about a skip keeps the log\'s word, as before', async () => {
    const c = {id: 'ZZ-CL2', cmsStage: 'kycStage', blueprintHistory: [], cmsSkipped: [{kind: 'step', state: 'cifStage', what: 'CIF Stage', at: at(1)}]};
    const r = await bar(c, 'CMS');
    if(!r.skipped.includes(await t.eval(() => stateLabel('CMS', 'cifStage')))) throw new Error('lost: ' + JSON.stringify(r));
  });

  await t.step('LMS reads its steps the same way', async () => {
    const lead = {id: 'ZZ-L1', firstName: 'ZZ Lead', blueprintHistory: [h('created', 0), h('warmUpCallScheduled', 1),
      h('warmUpCallDone', 2, {skipped: true, skippedFrom: 'warmUpCallScheduled'}), h('warmUpCallScheduled', 3, {back: true}), h('warmUpCallDone', 4, {via: 'Call done'}),
      h('warmUpMeetingDone', 5, {skipped: true, skippedFrom: 'warmUpMeetingScheduled'})],
      lmsSkipped: [{state: 'warmUpCallScheduled', what: 'x', at: at(2)}, {state: 'warmUpMeetingScheduled', what: 'y', at: at(5)}]};
    lead.stage = 'warmUpMeetingDone';
    const r = await t.eval(l => { l[RECORD_STATE_FIELD.LMS] = 'warmUpMeetingDone'; const path = lmsPrimaryPathFor(l);
      return stepsSkippedNow('LMS', l, path); }, lead);
    if(r.join(',') !== 'warmUpMeetingScheduled') throw new Error('skipped now: ' + r.join(','));
  });
});
