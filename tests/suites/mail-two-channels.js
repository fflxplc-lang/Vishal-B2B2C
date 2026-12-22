/* TWO EMAIL CHANNELS: INTERNAL AND EXTERNAL (07-12-2026, Changes_B2C_07-12 §4). Synthetic data only.
   Two fake mail servers stand in for the two mailboxes (BOSS@ and noreply@).
   - until the Internal channel is set up, internal mail goes through the one connector the firm has (as before)
   - once it is set up: mail whose recipients are all the firm's own people goes by Internal; anything that
     reaches one outside address goes by External; a mail marked internal that reaches outside is refused
   - a channel switched off sends nothing — never a detour through the other channel
   - each attempt is in the delivery log, channel by channel; Setup › Communication Management shows both
     channels, their state and their logs */
const {suite} = require('../lib/harness');
const smtp = require('../lib/smtp');

const BASE = Number(process.env.BOSS_PORT || 3000);
const EXT_PORT = BASE + 331, INT_PORT = BASE + 333;

suite(async t => {
  const ext = smtp.start(EXT_PORT), intl = smtp.start(INT_PORT);
  await ext.ready; await intl.ready;
  try {
  t.expectConsole(/status of 409/);
  await t.home();
  const put = (id, body) => t.eval(async ([id, body]) => { const r = await fetch('/api/connections/' + id, {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify(body)}); return r.status; }, [id, body]);
  const test = id => t.eval(async id => (await fetch('/api/connections/' + id + '/test', {method: 'POST', headers: apiHeaders()})).json(), id);
  const send = body => t.eval(async b => { const r = await fetch('/api/mail/send', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify(b)}); return Object.assign({status: r.status}, await r.json()); }, body);
  const log = (q) => t.eval(async q => (await fetch('/api/mail/log?' + q, {headers: apiHeaders()})).json(), q || '');
  let staff;

  await t.step('a team member on file (internal) and a client address (external); only the External channel set up', async () => {
    staff = await t.eval(async ()=>{
      const m = {id: uid('USR'), name: 'ZZMail Staff', email: 'zz.staff@finowise.test', role: 'Executive', status: 'Active', scope: 'own', perms: {}, adminFlags: {}, createdAt: new Date().toISOString()};
      DB.team.push(m); await save('team'); return m.email;
    });
    await t.eval(async () => { for(const id of ['email', 'emailInternal']) await fetch('/api/connections/' + id, {method: 'DELETE', headers: apiHeaders()}); });
    if(await put('email', {enabled: true, secrets: {}, config: Object.assign(smtp.connector(EXT_PORT), {fromEmail: 'noreply@finowise.test', fromName: 'Finowise'})}) !== 200) throw new Error('PUT email');
    const r = await test('email');
    if(!r.ok) throw new Error('external test: ' + r.message);
    return staff + ' · client@example.com';
  });

  await t.step('Internal not set up yet: a mail to staff still goes (through the one connector), and says so', async () => {
    ext.clear(); intl.clear();
    const r = await send({to: staff, subject: 'ZZ internal before setup', body: 'x'});
    await t.wait(200);
    if(!r.ok || r.channel !== 'Internal' || !r.singleChannel || ext.matching(/ZZ internal before setup/).length !== 1) throw new Error(JSON.stringify(r));
    const l = await log('channel=internal');
    if(!l.rows.length || !l.rows[0].single || l.rows[0].subject !== 'ZZ internal before setup') throw new Error('log: ' + JSON.stringify(l.rows[0]));
    return 'sent through noreply@ (single-channel mode), logged as Internal';
  });

  await t.step('the Internal channel set up and tested: staff mail goes by BOSS@, client mail by noreply@', async () => {
    await put('emailInternal', {enabled: true, secrets: {}, config: Object.assign(smtp.connector(INT_PORT), {fromEmail: 'boss@finowise.test', fromName: 'BOSS'})});
    const tr = await test('emailInternal');
    if(!tr.ok) throw new Error('internal test: ' + tr.message);
    ext.clear(); intl.clear();
    const a = await send({to: staff, subject: 'ZZ to staff', body: 'x'});
    const b = await send({to: 'client.zz@example.com', subject: 'ZZ to client', body: 'x'});
    const c = await send({to: 'client.zz@example.com', cc: staff, subject: 'ZZ client cc staff', body: 'x'});
    await t.wait(300);
    if(a.channel !== 'Internal' || a.singleChannel || a.from !== 'boss@finowise.test' || intl.matching(/ZZ to staff/).length !== 1 || ext.matching(/ZZ to staff/).length) throw new Error('staff: ' + JSON.stringify(a));
    if(b.channel !== 'External' || b.from !== 'noreply@finowise.test' || ext.matching(/ZZ to client/).length !== 1 || intl.matching(/ZZ to client/).length) throw new Error('client: ' + JSON.stringify(b));
    if(c.channel !== 'External' || ext.matching(/ZZ client cc staff/).length !== 1 || intl.matching(/ZZ client cc staff/).length) throw new Error('mixed: ' + JSON.stringify(c));
    return 'staff → BOSS@ · client → noreply@ · client cc staff → noreply@';
  });

  await t.step('a mail marked internal that reaches a client is refused, and nothing leaves', async () => {
    ext.clear(); intl.clear();
    const r = await send({to: 'client.zz@example.com', subject: 'ZZ leak attempt', body: 'x', channel: 'internal'});
    await t.wait(200);
    if(r.status !== 409 || r.ok || !/not one of the firm/.test(r.message) || ext.received.length || intl.received.length) throw new Error(JSON.stringify(r));
    return r.message.slice(0, 80) + '…';
  });

  await t.step('the Internal channel switched off: staff mail is not sent — not detoured through External', async () => {
    await put('emailInternal', {enabled: false});
    ext.clear(); intl.clear();
    const r = await send({to: staff, subject: 'ZZ while internal off', body: 'x'});
    await t.wait(200);
    if(r.ok || r.channel !== 'Internal' || !/Internal email channel is switched off/.test(r.message) || ext.received.length || intl.received.length) throw new Error(JSON.stringify(r));
    const l = await log('channel=internal&status=' + encodeURIComponent('Not Sent'));
    if(!l.rows.some(x=>x.subject === 'ZZ while internal off')) throw new Error('not in the log');
    await put('emailInternal', {enabled: true});
    await test('emailInternal');
    return r.message.slice(0, 70) + '…';
  });

  await t.step('the delivery log keeps the channels apart', async () => {
    const i = await log('channel=internal'), e = await log('channel=external');
    if(i.rows.some(r=>r.channel !== 'internal') || e.rows.some(r=>r.channel !== 'external')) throw new Error('mixed log');
    if(!i.rows.some(r=>r.subject === 'ZZ to staff' && r.ok && r.from === 'boss@finowise.test')) throw new Error('internal log');
    if(!e.rows.some(r=>r.subject === 'ZZ to client' && r.ok) || e.rows.some(r=>r.subject === 'ZZ to staff')) throw new Error('external log');
    return i.rows.length + ' internal · ' + e.rows.length + ' external';
  });

  await t.step('a workflow mail from the page (deliverMail) records which channel carried it', async () => {
    const r = await t.eval(async (staff)=>{
      mailChannel.loaded = false;
      const out = await deliverMail({to: staff, subject: 'ZZ page mail to staff', body: 'Hello'});
      const entry = (DB.communications || []).filter(c=>c.subject === 'ZZ page mail to staff').pop() || {};
      return {status: out.status, mailChannel: entry.mailChannel};
    }, staff);
    if(r.status !== 'Sent' || r.mailChannel !== 'Internal') throw new Error(JSON.stringify(r));
    return 'Sent · Internal';
  });

  await t.step('Setup › Communication Management: both channels, their state, and each channel\'s log', async () => {
    const r = await t.eval(async ()=>{
      window._cm = {channel: 'internal', status: '', q: '', rows: null, info: null, busy: false, err: ''};
      navigate('settings', 'commsmgmt'); await new Promise(z=>setTimeout(z, 1200));
      const body = document.getElementById('content').innerText;
      const int = document.getElementById('cmCh_internal').innerText, ext = document.getElementById('cmCh_external').innerText;
      const logI = (document.getElementById('cmLogTable') || {}).innerText || '';
      commsSet('channel', 'external'); await new Promise(z=>setTimeout(z, 900));
      const logE = (document.getElementById('cmLogTable') || {}).innerText || '';
      const cards = [...document.querySelectorAll('#content .card b')].map(b=>b.textContent).filter(x=>/^Email — /.test(x));
      return {body, int, ext, logI, logE, cards, single: !!document.getElementById('cmSingle')};
    });
    if(!/Live/.test(r.int) || !/boss@finowise\.test/.test(r.int) || !/Live/.test(r.ext) || !/noreply@finowise\.test/.test(r.ext)) throw new Error(r.int + ' | ' + r.ext);
    if(r.single) throw new Error('says single-channel while Internal is set up');
    if(r.cards.join('|') !== 'Email — Internal channel (BOSS@)|Email — External channel (noreply@)') throw new Error('cards: ' + r.cards);
    if(!/ZZ to staff/.test(r.logI) || /ZZ to client/.test(r.logI)) throw new Error('internal log: ' + r.logI.slice(0, 200));
    if(!/ZZ to client/.test(r.logE) || /ZZ to staff\b/.test(r.logE)) throw new Error('external log: ' + r.logE.slice(0, 200));
    return 'both Live, each log its own';
  });
  /* Reported 09-12-2026: "EXTERNAL channel is off but client receive cif form link". The client's address
     was also a team member's, and routing by the address alone sent the client's letter by Internal. */
  await t.step('External switched off: a form link to a client whose address is also a team member\'s is not sent at all', async () => {
    await t.eval(async (staff)=>{
      DB.clients.push({id: uid('C'), cmsName: 'ZZMail Same Address Client', email: staff, rmName: currentUser, createdAt: new Date().toISOString()});
      await save('clients');
    }, staff);
    await put('email', {enabled: false});
    ext.clear(); intl.clear();
    const a = await send({to: staff, subject: 'ZZ CIF link by address', body: 'x'});
    const b = await t.eval(async (staff)=>{
      const c = DB.clients.find(x=>x.cmsName === 'ZZMail Same Address Client');
      mailChannel.loaded = false;
      const out = await deliverMail({to: staff, subject: 'ZZ CIF link from the page', body: 'Your CIF form', clientId: c.id, module: 'CMS', recordId: c.id});
      return {status: out.status, note: out.note};
    }, staff);
    await t.wait(300);
    if(a.ok || a.channel !== 'External' || !/External email channel is switched off/.test(a.message)) throw new Error('server: ' + JSON.stringify(a));
    if(b.status === 'Sent') throw new Error('page: ' + JSON.stringify(b));
    if(ext.received.length || intl.received.length) throw new Error('a letter left: ' + (ext.received.length + intl.received.length));
    return 'refused: ' + a.message.slice(0, 60) + '…; nothing left either mailbox';
  });

  await t.step('the same person\'s own staff letters (sign-in code, reminders) still go by Internal', async () => {
    ext.clear(); intl.clear();
    const r = await send({to: staff, subject: 'ZZ sign-in code', body: 'x', channel: 'internal'});
    await t.wait(300);
    if(!r.ok || r.channel !== 'Internal' || intl.matching(/ZZ sign-in code/).length !== 1 || ext.received.length) throw new Error(JSON.stringify(r));
    await put('email', {enabled: true}); await test('email');
    return 'Internal, through BOSS@';
  });
  } finally {
    await ext.close(); await intl.close();
    await t.eval(async () => { await fetch('/api/connections/emailInternal', {method: 'DELETE', headers: apiHeaders()}); }).catch(()=>{});
  }
});
