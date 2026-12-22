/* AN AUTOMATIC STAGE MOVE THAT NO LONGER FITS SAYS NOTHING (15-12-2026).

   Reported with a screenshot: during a Client-Wise Import a box came up —
   "That step is no longer available — this record is at Ready to Convert to
   RMS now". Nobody had pressed a step: the page's CIF check had decided to
   move the client on, waited on a slow server, and meanwhile the RM skipped
   the client on. A move BOSS makes by itself that no longer fits is now
   dropped quietly; a person's own click on a gone step is still told. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.step('setup: a client already moved on to Ready to Convert to RMS', async () => {
    await t.eval(async ()=>{
      DB.clients.push({id: 'CMS-ZZAUTO1', cmsName: 'ZZ Auto Quiet', mobile: '9000011111', rmName: currentUser, branch: 'Varanasi',
        cmsStage: 'readyForRMS', createdAt: new Date().toISOString(),
        blueprintHistory: [{state: 'cifReceived', at: '2026-12-15T10:00:00.000Z', by: currentUser}, {state: 'readyForRMS', at: '2026-12-15T10:47:00.000Z', by: currentUser, via: 'Skipped — Family Mapping', skipped: true}]});
      await save('clients');
    });
    return 'saved';
  });

  await t.step('the automatic "CIF received" move arriving late: no box, no jump, stage unchanged', async () => {
    const before = t.dialogs.length;
    await t.eval(()=>navigate('dashboard'));
    await t.wait(300);
    const r = await t.eval(async ()=>{
      await doTransition('CMS', 'CMS-ZZAUTO1', 'cifReceivedT', {auto: true});
      return {view: currentView, stage: stateOf('CMS', DB.clients.find(c=>c.id === 'CMS-ZZAUTO1'))};
    });
    await t.wait(300);
    const boxes = t.dialogs.slice(before);
    if(boxes.length) throw new Error('a box came up: ' + boxes.join(' | '));
    if(r.view !== 'dashboard') throw new Error('the page jumped to ' + r.view);
    if(r.stage !== 'readyForRMS') throw new Error('the stage changed to ' + r.stage);
    return 'quiet; still Ready to Convert to RMS';
  });

  await t.step('a person pressing a step that has gone is still told', async () => {
    const before = t.dialogs.length;
    await t.eval(async ()=>{ await doTransition('CMS', 'CMS-ZZAUTO1', 'cifReceivedT'); });
    await t.wait(300);
    const boxes = t.dialogs.slice(before);
    if(!boxes.some(b=>/no longer available/.test(b))) throw new Error('no message for a click on a gone step: ' + boxes.join(' | '));
    return 'told';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
