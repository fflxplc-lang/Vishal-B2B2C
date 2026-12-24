/* SMS FROM THE PAGE (24-12-2026). Synthetic data only; the server's send (/api/sms/send) is stood in for in the
   page — the server and Twilio are tests/suites/sms-gateway.js.

     1. a lead's meeting scheduled with SMS ticked: the invitation SMS goes to the lead's mobile, in the
        "Meeting invitation — SMS" template's words, and the lead's history says it was sent
     1b. the preview under SMS on the scheduling form shows the exact text, follows the date and time, and in
        Twilio trial mode says the phone gets Twilio's sample instead
     1c. the Setup test box shows the invitation template filled in for an example lead
     2. the SMS Gateway not ready: nothing is sent, the scheduler says why, the meeting is scheduled anyway
     3. a campaign on SMS: each recipient's SMS really sent and recorded Delivered; Twilio refusing one is Failed
        with Twilio's reason
     4. Setup: the SMS Gateway form has "Send from", the Messaging Service and "Send a test SMS" */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const d1 = await t.eval(() => { const d = new Date(Date.now() + 3 * 864e5); return d.toISOString().slice(0, 10); });
  /* the server's send, stood in for */
  const stub = (ready, refuseTo) => t.eval(([ready, refuseTo]) => {
    window._sms = [];
    smsChannel = {loaded: true, ready, from: 'FLXSMS', message: ready ? '' : 'The SMS Gateway is switched off.'};
    smsSendNow = async (to, body) => { window._sms.push({to, body});
      return to === refuseTo ? {ok: false, message: 'Twilio is not allowed to send SMS to this country.'} : {ok: true, sid: 'SM' + 'b'.repeat(32), status: 'queued', to}; };
  }, [ready, refuseTo || '']);
  const schedule = (name, mobile) => t.eval(async ([name, mobile, d1]) => {
    const l = {id: uid('LEAD'), firstName: 'ZZ', lastName: name, mobile, email: '', assignedTo: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
    initState('LMS', l); l.status = 'qualified'; DB.leads.push(l); await save('leads');
    const tr = availableTransitions('LMS', 'qualified', 'forward', l).find(x => MEETING_SCHEDULE_TRANSITIONS.has(x.id));
    openScheduleMeetingModal('LMS', l.id, tr.id);
    await new Promise(z => setTimeout(z, 300));
    const sel = document.getElementById('f_schedPlatform');
    const off = [...sel.options].find(o => /offline|person|office/i.test(o.value)); if(off) sel.value = off.value;
    await meetingPlatformChosen();
    if(!document.getElementById('f_schedLink').value) document.getElementById('f_schedLink').value = 'https://meet.example.com/zz';
    document.getElementById('f_schedWhen').value = d1 + 'T11:00';
    document.getElementById('f_sendEmail').checked = false;
    document.getElementById('f_sendSms').checked = true;
    await submitScheduleMeeting('LMS', l.id, tr.id);
    const m = DB.meetings.filter(x => x.linkedRecordId === l.id).pop();
    const hist = (typeof auditFor === 'function' ? auditFor('LMS', l.id) : (DB.auditLog || []).filter(a => a.recordId === l.id)).map(a => a.action);
    return {sms: window._sms.slice(), meeting: !!m, hist};
  }, [name, mobile, d1]);

  await t.step('1. a lead\'s meeting with SMS ticked: the invitation SMS goes to the lead\'s mobile', async () => {
    await stub(true);
    const r = await schedule('Sms Lead', '9000000201');
    if(!r.meeting) throw new Error('no meeting');
    if(r.sms.length !== 1 || r.sms[0].to !== '9000000201' || !/^Dear ZZ Sms Lead, your meeting with Freedom LifeX is scheduled on .+ at 11:00 AM\. https:\/\/meet\.example\.com\/zz$/.test(r.sms[0].body))
      throw new Error('sms ' + JSON.stringify(r.sms));
    if(!r.hist.some(a => /Meeting Invitation SMS — Sent/.test(a))) throw new Error('history ' + JSON.stringify(r.hist));
    return r.sms[0].body;
  });

  await t.step('1b. the SMS preview on the scheduling form follows the form; trial mode says what really goes', async () => {
    const r = await t.eval(async (d1) => {
      smsChannel = {loaded: true, ready: true, trial: true, from: '+14155550100', message: ''};
      const l = {id: uid('LEAD'), firstName: 'ZZ', lastName: 'Preview Lead', mobile: '9000000203', email: '', assignedTo: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('LMS', l); l.status = 'qualified'; DB.leads.push(l); await save('leads');
      const tr = availableTransitions('LMS', 'qualified', 'forward', l).find(x => MEETING_SCHEDULE_TRANSITIONS.has(x.id));
      openScheduleMeetingModal('LMS', l.id, tr.id);
      await new Promise(z => setTimeout(z, 300));
      const before = document.getElementById('schedSmsPreview').innerHTML;
      const when = document.getElementById('f_schedWhen');
      when.value = d1 + 'T15:30';
      const tick = document.getElementById('f_sendSms'); tick.checked = true; tick.dispatchEvent(new Event('change'));
      await new Promise(z => setTimeout(z, 100));
      const first = document.getElementById('schedSmsPreview').innerText;
      when.value = d1 + 'T17:00'; when.dispatchEvent(new Event('change'));
      await new Promise(z => setTimeout(z, 100));
      const second = document.getElementById('schedSmsPreviewText').innerText;
      return {before, first, second, want: fmtDate(d1)};
    }, d1);
    if(process.env.SHOT){ await t.eval(() => document.getElementById('schedSmsPreview').scrollIntoView({block: 'center'})); await t.page.screenshot({path: process.env.SHOT + '/sms-preview.png'}); }
    await t.eval(() => closeModal());
    if(r.before) throw new Error('preview shown before SMS was ticked');
    if(!/^Dear ZZ Preview Lead, your meeting with .+ is scheduled on /.test(r.second) || r.second.indexOf(r.want + ' at 5:00 PM') < 0) throw new Error('text ' + r.second);
    if(!/3:30 PM/.test(r.first) || !/to 9000000203/.test(r.first) || !/\d+ characters · 1 SMS/.test(r.first) || !/Twilio trial mode/.test(r.first)) throw new Error('preview ' + r.first);
    return r.second;
  });

  await t.step('1c. Setup test box: the invitation template filled in for an example lead, usable as the test text', async () => {
    const r = await t.eval(() => { smsTest.to = '9000000204'; const h = smsTestInvitePreviewHtml(); return {h, t: smsTestInviteText()}; });
    if(!/^Dear Ramesh Kumar, your meeting with .+ at 11:00 AM\. https:\/\/meet\.google\.com\/abc-defg-hij$/.test(r.t) || r.h.indexOf('Your meeting invitation SMS') < 0) throw new Error(JSON.stringify(r));
  });

  await t.step('2. the gateway not ready: nothing sent, the reason said, the meeting scheduled anyway', async () => {
    await stub(false);
    const r = await schedule('Sms Off Lead', '9000000202');
    if(r.sms.length || !r.meeting) throw new Error(JSON.stringify(r));
    if(!r.hist.some(a => /Meeting Invitation SMS — Not Sent/.test(a))) throw new Error('history ' + JSON.stringify(r.hist));
    if(!t.dialogs.some(d => /SMS invitation was not sent: The SMS Gateway is switched off/.test(d))) throw new Error('dialogs ' + JSON.stringify(t.dialogs));
  });

  await t.step('3. a campaign on SMS: sent for real per recipient, Twilio\'s refusal recorded', async () => {
    await stub(true, '9000000212');
    const r = await t.eval(async () => {
      const mk = (n, mob) => { const c = {id: uid('CMS'), cmsName: 'ZZ Camp ' + n, mobile: mob, email: '', rmName: currentUser, branch: 'Varanasi', createdAt: new Date().toISOString()};
        initState('CMS', c); DB.clients.push(c); return c; };
      const a = mk('One', '9000000211'), b = mk('Two', '9000000212');
      await save('clients');
      const c = {id: uid('CMP'), name: 'ZZ SMS Campaign', channels: 'SMS', audienceScope: 'Clients', filters: {}, subject: '', message: 'Dear {Name}, ZZ test.',
        status: 'Draft', createdAt: new Date().toISOString(), createdBy: currentUser, recipientIds: [a.id, b.id]};
      DB.campaigns.push(c); await save('campaigns');
      const v = campaignValidation(c);
      /* only our two */
      const keep = new Set([a.id, b.id]);
      campaignValidation = ((orig) => (x) => { const r = orig(x); r.valid = r.valid.filter(y => keep.has(y.id)); return r; })(campaignValidation);
      await confirmSendCampaign(c.id);
      const recs = DB.campaignRecipients.filter(x => x.campaignId === c.id).map(x => ({to: x.address, status: x.status, error: x.error}));
      return {recs, sms: window._sms.slice(), validChannels: v.channels};
    });
    const one = r.recs.find(x => x.to === '9000000211'), two = r.recs.find(x => x.to === '9000000212');
    if(r.sms.length !== 2 || !one || one.status !== 'Delivered' || !two || two.status !== 'Failed' || !/not allowed/.test(two.error))
      throw new Error(JSON.stringify(r));
  });

  await t.step('4. Setup: the SMS Gateway form has Send from, the Messaging Service and the test box', async () => {
    await t.eval(() => navigate('integrations'));
    await t.page.waitForFunction(() => connState.loaded, null, {timeout: 15000});
    await t.eval(() => { connState.openId = 'sms'; navigate('integrations'); });
    await t.page.waitForSelector('#conn_sms_smsFrom', {timeout: 10000});
    const f = await t.eval(() => ({svc: !!document.getElementById('conn_sms_messagingServiceSid') && document.getElementById('conn_sms_twilioTrial').type === 'checkbox', to: !!document.getElementById('smsTestTo'),
      draft: (document.getElementById('conn_sms_smsFrom').value = 'FLXSMS', readConnectorForm('sms').config)}));
    if(!f.svc || !f.to || f.draft.smsFrom !== 'FLXSMS') throw new Error(JSON.stringify(f));
    if(process.env.SHOT){ await t.eval(() => document.getElementById('conn_sms_smsFrom').scrollIntoView({block: 'center'})); await t.page.screenshot({path: process.env.SHOT + '/sms-setup.png'}); }
  });
});
