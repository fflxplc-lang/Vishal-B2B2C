/* CENTRAL AUTOMATION MANAGEMENT (03-12-2026).

   Every service task BOSS raises by itself has its own switch in
   Setup › Automations, next to the older master switches. What is tested
   is that the switch is real: off, the task is not raised; on, it is; the
   master "Service tasks raised by a stage" still stops all stage tasks;
   several can be switched together; and every change is in the history.
   Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {

  t.section('the list');

  await t.step('every automatic service task has its own switch, on by default', async () => {
    const r = await t.eval(()=>{
      const want = ['FQ Assessment Follow-up','Lead Nurture Follow-up','Warm Up Call','Warm Up Meeting','Schedule Intro Meeting',
        'FBP Preparation','Prepare the Plan','FBP Manager Approval','Share CIF Forms','Validate KYC','Create KYC',
        'Prepare Physical KYC Documents','Onboarding Process','Mandate Registration Process','Find Root Cause UCC','Place Order',
        'Check Mandate Status','Initiate Transaction','Check Investment Status','Share Report to Client',
        'Restart Initiate Transaction','Do Family Mapping','Share Login Credentials','Collect Missing Insurance Documents',
        'Coordinate Insurance Medical Checkup','Renewal Premium Follow-up','SOS Meeting','Do Internal Review',
        'Prepare Review Agenda','Schedule Client Meeting','ISEQ Follow-up','Review Asset Allocation','C&T Form Follow-up',
        'Prepare Review Form','Resolve Allocation Query'];
      const tasks = AUTOMATIONS.filter(a=>a.taskAuto);
      const names = tasks.map(a=>a.name);
      return {n: tasks.length, missing: want.filter(w=>names.indexOf(w) < 0),
        noDef: tasks.filter(a=>!settingDef(a.key)).map(a=>a.key),
        off: tasks.filter(a=>!automationActive(a.id)).map(a=>a.id),
        noDesc: tasks.filter(a=>!a.does || !a.trigger).map(a=>a.id),
        campaign: (automationById('campaignFollowups')||{}).key};
    });
    if(r.missing.length) throw new Error('not in the list: ' + r.missing.join(', '));
    if(r.noDef.length) throw new Error('switch without a setting: ' + r.noDef.join(', '));
    if(r.off.length) throw new Error('shipped off: ' + r.off.join(', '));
    if(r.noDesc.length) throw new Error('no description: ' + r.noDesc.join(', '));
    if(r.campaign !== 'campaign.followupEnabled') throw new Error('campaign follow-up grew a second switch');
    return r.n + ' task automations listed, each with a real setting, all on';
  });

  t.section('one switch stops one task');

  await t.step('Warm Up Call off: that task stops, Warm Up Meeting still comes', async () => {
    const r = await t.eval(async ()=>{
      const lead = {id: uid('LD'), firstName:'ZZ', lastName:'Switch', assignedTo: currentUser};
      const count = type => DB.tasks.filter(x=>x.leadId===lead.id && x.taskType===type).length;
      await setAutomationOn('task.lmsWarmUpCall', false);
      await createLeadDST(lead, 'Warm Up Call', 1, 'off');
      await createLeadDST(lead, 'Warm Up Meeting', 1, 'other one');
      const off = {call: count('Warm Up Call'), meet: count('Warm Up Meeting')};
      await setAutomationOn('task.lmsWarmUpCall', true);
      await createLeadDST(lead, 'Warm Up Call', 1, 'back on');
      return {off, on: count('Warm Up Call')};
    });
    if(r.off.call !== 0) throw new Error('Warm Up Call was raised while switched off');
    if(r.off.meet !== 1) throw new Error('Warm Up Meeting was stopped too');
    if(r.on !== 1) throw new Error('switched back on, it did not resume');
    return 'off → 0 raised, neighbour unaffected, on → raised again';
  });

  await t.step('insurance KYC answers its own switch, not the onboarding one', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CL'), cmsName:'ZZ Insure', rmName: currentUser};
      const n = () => DB.tasks.filter(x=>x.clientId===c.id && x.taskType==='Validate KYC').length;
      await setAutomationOn('task.insValidateKyc', false);
      await createClientDST(c, 'Validate KYC', 3, 'insurance', 'task.insValidateKyc');
      const insOff = n();
      await createClientDST(c, 'Validate KYC', 3, 'onboarding');
      const cmsStill = n();
      await setAutomationOn('task.insValidateKyc', true);
      return {insOff, cmsStill};
    });
    if(r.insOff !== 0) throw new Error('insurance Validate KYC raised while off');
    if(r.cmsStill !== 1) throw new Error('onboarding Validate KYC was stopped by the insurance switch');
    return 'insurance off, onboarding still raised';
  });

  await t.step('order authentication follow-up answers its switch', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CL'), cmsName:'ZZ Order', rmName: currentUser, transactionOrderRef:'REF-ZZ-1'};
      DB.clients.push(c);
      await setAutomationOn('task.cmsOrderAuth', false);
      const off = await ensureOrderAuthFollowUp(c);
      await setAutomationOn('task.cmsOrderAuth', true);
      const on = await ensureOrderAuthFollowUp(c);
      DB.clients = DB.clients.filter(x=>x.id!==c.id);
      return {off: !!off, on: !!on};
    });
    if(r.off) throw new Error('raised while switched off');
    if(!r.on) throw new Error('not raised when switched on');
    return 'off → none, on → raised';
  });

  t.section('the master switch still rules the stage tasks');

  await t.step('stage switch off pauses a task that is itself on, and the screen says so', async () => {
    const r = await t.eval(async ()=>{
      const lead = {id: uid('LD'), firstName:'ZZ', lastName:'Parent', assignedTo: currentUser};
      await setAutomationOn('stageTasks', false);
      await createLeadDST(lead, 'Warm Up Meeting', 1, 'master off');
      const made = DB.tasks.filter(x=>x.leadId===lead.id).length;
      navigate('settings', 'automationcenter');
      const row = document.querySelector('#autoList tr[data-auto="task.lmsWarmUpMeeting"]');
      const paused = row ? /paused by/i.test(row.textContent) : false;
      const ownOn = automationOn('task.lmsWarmUpMeeting'), active = automationActive('task.lmsWarmUpMeeting');
      await setAutomationOn('stageTasks', true);
      return {made, paused, ownOn, active};
    });
    if(r.made) throw new Error('a stage task was raised with the master switch off');
    if(!r.ownOn || r.active) throw new Error('own switch / effective state wrong');
    if(!r.paused) throw new Error('the row does not say it is paused');
    return 'master off → nothing raised, row reads "On — paused by …"';
  });

  t.section('several at once');

  await t.step('tick, switch off selected, confirm — all off, each in the history', async () => {
    const r = await t.eval(async ()=>{
      navigate('settings', 'automationcenter');
      setAutoCat('Service tasks — Reviews');
      const ids = AUTOMATIONS.filter(a=>a.category==='Service tasks — Reviews').map(a=>a.id);
      document.querySelectorAll('#autoList input.auto-pick').forEach(b=>{ b.checked = true; b.dispatchEvent(new Event('change')); });
      const bar = document.getElementById('autoBulkBar').textContent;
      const auditBefore = DB.settingsAudit.length;
      askBulkAutomationSwitch(false);
      const body = document.getElementById('modalBody').textContent;
      await confirmBulkAutomationSwitch(false);
      const offNow = ids.filter(id=>!automationOn(id)).length;
      const audits = DB.settingsAudit.slice(auditBefore).filter(a=>/bulk/.test(a.note)).length;
      // select-all header then switch on
      navigate('settings', 'automationcenter');
      setAutoCat('Service tasks — Reviews');
      toggleAutoSelAll(true);
      const picked = autoSel().size;
      await confirmBulkAutomationSwitch(true);
      const onNow = ids.filter(id=>automationOn(id)).length;
      setAutoCat('');
      return {n: ids.length, bar, listed: body.includes('SOS Meeting'), offNow, audits, picked, onNow};
    });
    if(!/selected/.test(r.bar)) throw new Error('no bulk bar');
    if(!r.listed) throw new Error('the confirmation does not list what changes');
    if(r.offNow !== r.n) throw new Error(r.offNow + ' of ' + r.n + ' went off');
    if(r.audits !== r.n) throw new Error(r.audits + ' history rows for ' + r.n + ' changes');
    if(r.picked !== r.n) throw new Error('select-all picked ' + r.picked + ' of ' + r.n);
    if(r.onNow !== r.n) throw new Error(r.onNow + ' of ' + r.n + ' came back on');
    return r.n + ' switched off together and back on together, ' + r.audits + ' history rows';
  });

  await t.step('the website meeting request (raised on the server) answers its switch too', async () => {
    const r = await t.eval(async ()=>{
      const send = async mobile => {
        const res = await fetch('/api/public/website-lead', {method:'POST', headers:{'Content-Type':'application/json'},
          body: JSON.stringify({consent:true, name:'ZZ Web Switch', mobile, email:'zz.'+mobile+'@example.com', city:'Zzbranch', branch:'Zzbranch',
            timePreference:'any', fq:{score:40, answers:[{pillar:'Earn', question:'Q', answer:'A', option:'A', points:2}]}})});
        DB.leads = await sget('leads', []); DB.tasks = await sget('tasks', []);
        const l = DB.leads.find(x=>x.mobile===mobile);
        return {status: res.status, rm: l && l.assignedTo, tasks: l ? DB.tasks.filter(x=>x.leadId===l.id && x.taskType==='Client Meeting Request').length : -1};
      };
      // a synthetic RM in a synthetic branch, so the lead is assigned and the task can be raised
      if(!DB.team.some(m=>m.id==='USR-ZZWEBRM')){
        DB.team.push({id:'USR-ZZWEBRM', name:'ZZ Web RM', role:'Relationship Manager', branch:'Zzbranch', status:'Active'});
        await save('team');
      }
      DB.config.branches = DB.config.branches || [];
      if(DB.config.branches.indexOf('Zzbranch') < 0){ DB.config.branches.push('Zzbranch'); await save('config'); }
      await setAutomationOn('task.webMeetingRequest', false);
      const off = await send('9876500911');
      await setAutomationOn('task.webMeetingRequest', true);
      const on = await send('9876500912');
      return {off, on};
    });
    if(r.off.status !== 200 || r.on.status !== 200) throw new Error(JSON.stringify(r));
    if(!r.off.rm) throw new Error('no RM was assigned, so the switch was not exercised');
    if(r.off.tasks !== 0) throw new Error('task raised while switched off');
    if(r.on.tasks !== 1) throw new Error('no task when switched on: ' + JSON.stringify(r.on));
    return 'off → lead saved, no task; on → task raised';
  });

  await t.step('reset puts everything back to its default', async () => {
    const r = await t.eval(async ()=>{
      await setAutomationsOn(['task.cmsPlaceOrder', 'task.allocQuery', 'momTasks'], false);
      const off = AUTOMATIONS.filter(a=>automationSwitchable(a) && automationOn(a.id) !== automationDefaultOn(a)).length;
      await confirmResetAutomations();
      return {off, left: AUTOMATIONS.filter(a=>automationSwitchable(a) && automationOn(a.id) !== automationDefaultOn(a)).length};
    });
    if(r.off !== 3) throw new Error(r.off + ' differed from default');
    if(r.left) throw new Error(r.left + ' still differ after reset');
    return '3 changed → 0 after reset';
  });

  await t.step('nothing was alerted that was not a result', async () => {
    const bad = t.dialogs.filter(m=>/error|undefined|not a function/i.test(m));
    if(bad.length) throw new Error(bad.join(' | '));
    return t.dialogs.length ? t.dialogs.length + ' message(s), no errors' : 'none';
  });
});
