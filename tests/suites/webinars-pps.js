/* WEBINAR REGISTRATIONS IN PPS (19-12-2026) — "when anyone registers through a webinar their
   data does not come into PPS".

     1. a new webinar sends its registrations to PPS by default
     2. a new person is one new PPS prospect: source Webinar / Event, stage Registered, the RM by
        the PPS region rule, the webinar as their session in PPS, a PPS follow-up task — and no
        LMS lead
     3. somebody already in PPS (same mobile) is the same prospect, moved onto this session; the
        same email again is no second registration
     4. the webinar moves the prospect: verified → Acknowledged, joined → Session Day; the
        attendance is written on the prospect when the webinar ends
     5. PPS sends no acknowledgement or reminders of its own for a webinar it does not run
     6. a webinar that sent its registrations to LMS, switched to PPS, sends the ones it has
     7. the PPS screen lists the prospect; the Webinar screen links to it
   Synthetic people only (ZZ …, @zz.test). */
const http = require('http');
const {suite} = require('../lib/harness');

const PORT = Number(process.env.BOSS_PORT || 3000);
function req(method, p, opts){
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const headers = Object.assign({Host: 'localhost:' + PORT}, opts.headers || {});
    let body = null;
    if(opts.json !== undefined){ body = JSON.stringify(opts.json); headers['Content-Type'] = 'application/json'; }
    if(opts.form){ body = new URLSearchParams(opts.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    if(opts.cookie) headers.Cookie = opts.cookie;
    if(body !== null) headers['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({host: '127.0.0.1', port: PORT, method, path: p, headers, timeout: 60000}, res => {
      let data = ''; res.on('data', d => data += d);
      res.on('end', () => {
        const set = [].concat(res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('finowise_session='));
        let json = null; try { json = JSON.parse(data); } catch(e) {}
        resolve({status: res.statusCode, json, text: data, cookie: set || opts.cookie || ''});
      });
    });
    r.on('error', reject);
    if(body !== null) r.write(body);
    r.end();
  });
}
const must = (r, what) => { if(r.status !== 200) throw new Error(what + ': ' + r.status + ' ' + r.text.slice(0, 300)); return r.json; };
const mins = n => n * 60000;
const iso = ms => new Date(ms).toISOString();
const sleep = ms => new Promise(r => setTimeout(r, ms));

suite({mail: true}, async t => {
  await t.useMail();
  await t.page.goto('about:blank');
  const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
  const get = async key => JSON.parse((await req('GET', '/api/storage/' + key, {cookie: admin})).json?.value || '[]');
  const put = async (key, value) => { const r = await req('PUT', '/api/storage/' + key, {cookie: admin, json: {value: JSON.stringify(value)}}); if(r.status !== 200) throw new Error(key + ' ' + r.status + ' ' + r.text); };
  const A = (method, p, json) => req(method, p, {cookie: admin, json});
  const ids = {};
  const start = Date.now() + mins(10);
  const codeFor = email => {
    const m = t.mail.received.filter(x => x.to.some(a => a.toLowerCase() === email) && /verification code/i.test(x.subject)).pop();
    const c = m && /(\d{6})/.exec(m.subject);
    if(!c) throw new Error('no code was emailed to ' + email);
    return c[1];
  };
  const keyFor = email => {
    const m = t.mail.received.filter(x => x.to.some(a => a.toLowerCase() === email) && /You are registered/i.test(x.subject)).pop();
    const k = m && /\/w\/join\?r=([^&\s"<]+)&(?:amp;)?k=([^&\s"<]+)/.exec(m.text + ' ' + m.body);
    if(!k) throw new Error('no join link was emailed to ' + email);
    return {r: decodeURIComponent(k[1]), k: decodeURIComponent(k[2])};
  };
  const prospect = async id => (await get('partnerProspects')).find(p => p.id === id);

  await t.step('seed: the two PPS RMs and a prospect already in PPS', async () => {
    const team = await get('team');
    team.push({id: 'ZANJ', name: 'Anjali Sharma', email: 'zanj@zz.test', role: 'Relationship Manager', branch: 'Chennai', scope: 'own', status: 'Active', perms: {}},
              {id: 'ZBHA', name: 'Bhavana Singh', email: 'zbha@zz.test', role: 'Relationship Manager', branch: 'Varanasi', scope: 'own', status: 'Active', perms: {}});
    await put('team', team);
    await put('partnerProspects', (await get('partnerProspects')).concat([{id: 'ZPPS1', firstName: 'ZZ Known', lastName: 'Prospect', mobile: '9000000102',
      email: 'known.prospect@zz.test', city: 'Lucknow', assignedTo: 'ZBHA', branch: 'Varanasi', ppsStage: 'acknowledged', ppsSource: 'Website',
      blueprintHistory: [{state: 'registered', at: iso(Date.now() - 864e5)}, {state: 'acknowledged', at: iso(Date.now() - 864e5)}], createdAt: iso(Date.now() - 864e5)}]));
    return '2 RMs, prospect ZPPS1 (Acknowledged)';
  });

  await t.step('a new webinar sends its registrations to PPS by default', async () => {
    const w = must(await A('POST', '/api/admin/webinars', {title: 'ZZ Become a Partner — Live', description: 'The partner programme.',
      startsAt: iso(start), endsAt: iso(start + mins(60)), timezone: 'Asia/Kolkata', integration: {roomUrl: 'https://webinar.gg/room/zz-pps'}}), 'create').webinar;
    if(w.audience !== 'pps') throw new Error('audience ' + w.audience);
    must(await A('POST', '/api/admin/webinars/' + w.id + '/publish'), 'publish');
    ids.w = w.id; ids.consent = w.content.consentVersion;
    return w.id + ' → PPS';
  });

  await t.step('a new person is one new PPS prospect (RM by region, the session, a follow-up task) and no LMS lead', async () => {
    const leads0 = (await get('leads')).length;
    const reg = body => req('POST', '/api/public/webinars/' + ids.w + '/register', {json: Object.assign({consent: true, consentVersion: ids.consent}, body)});
    const a = must(await reg({name: 'ZZ Priya Partner', email: 'priya.partner@zz.test', mobile: '90000 00101', city: 'Chennai', profession: 'Teacher', source: 'Instagram'}), 'register');
    ids.ra = a.registrationId;
    const regs = must(await A('GET', '/api/admin/webinars/' + ids.w + '/registrations'), 'list').registrations;
    const r = regs.find(x => x.id === ids.ra);
    if(!r || r.linkType !== 'pps' || !r.ppsId || !r.prospectCreated) throw new Error('registration ' + JSON.stringify(r));
    ids.pa = r.ppsId;
    const p = await prospect(ids.pa);
    if(!p) throw new Error('no prospect ' + ids.pa + ' in PPS');
    const want = {firstName: 'ZZ', mobile: '9000000101', email: 'priya.partner@zz.test', ppsSource: 'Webinar / Event', ppsStage: 'registered', assignedTo: 'ZANJ', region: 'South', occupation: 'Teacher'};
    const off = Object.keys(want).filter(k => p[k] !== want[k]);
    if(off.length) throw new Error('prospect ' + off.map(k => k + '=' + p[k]).join(', '));
    const sess = (await get('partnerWebinars')).find(x => x.id === p.webinarId);
    if(!sess || sess.bossWebinarId !== ids.w || sess.managedBy !== 'webinars' || sess.title !== 'ZZ Become a Partner — Live') throw new Error('session ' + JSON.stringify(sess));
    const ist = new Date(start + 330 * 60000).toISOString().slice(0, 10);
    if(sess.date !== ist) throw new Error('session date ' + sess.date + ', want ' + ist);
    ids.session = sess.id;
    const task = (await get('tasks')).find(x => x.taskType === 'PPS Follow-up' && x.sourceId === ids.pa);
    if(!task || task.assignTo !== 'ZANJ') throw new Error('follow-up ' + JSON.stringify(task));
    if((await get('leads')).length !== leads0) throw new Error('an LMS lead was made as well');
    return p.id + ' · Anjali Sharma (South) · session ' + sess.id + ' ' + sess.date + ' ' + sess.time + ' · ' + task.id;
  });

  await t.step('somebody already in PPS is the same prospect, now on this session; the same email again is no second registration', async () => {
    const n0 = (await get('partnerProspects')).length;
    const reg = body => req('POST', '/api/public/webinars/' + ids.w + '/register', {json: Object.assign({consent: true, consentVersion: ids.consent}, body)});
    const b = must(await reg({name: 'ZZ Known Prospect', email: 'another.address@zz.test', mobile: '9000000102', city: 'Lucknow'}), 'known');
    const again = must(await reg({name: 'ZZ Priya Partner', email: 'Priya.Partner@zz.test', mobile: '9000000101'}), 'again');
    if(!again.repeat) throw new Error('a second registration');
    if((await get('partnerProspects')).length !== n0) throw new Error('a duplicate prospect');
    const p = await prospect('ZPPS1');
    if(p.webinarId !== ids.session || !(p.webinarRegistrations || []).some(x => x.registrationId === b.registrationId)) throw new Error('ZPPS1 ' + JSON.stringify({w: p.webinarId, regs: p.webinarRegistrations}));
    if(p.email !== 'known.prospect@zz.test' || p.assignedTo !== 'ZBHA') throw new Error('the existing record was overwritten');
    ids.rb = b.registrationId;
    return 'ZPPS1 linked by mobile, kept its RM and email; no duplicates';
  });

  await t.step('the webinar moves the prospect: verified → Acknowledged, joined → Session Day', async () => {
    must(await req('POST', '/api/public/registrations/' + ids.ra + '/verify', {json: {code: codeFor('priya.partner@zz.test')}}), 'verify');
    let p = await prospect(ids.pa);
    if(p.ppsStage !== 'acknowledged') throw new Error('after verifying: ' + p.ppsStage);
    const k = keyFor('priya.partner@zz.test');
    must(await req('POST', '/api/public/webinars/' + ids.w + '/join', {json: {registrationId: k.r, key: k.k}}), 'join');
    p = await prospect(ids.pa);
    if(p.ppsStage !== 'sessionDay') throw new Error('after joining: ' + p.ppsStage);
    const hist = (p.blueprintHistory || []).filter(h => h.by === 'Webinar Management').map(h => h.state);
    if(hist.join() !== 'registered,acknowledged,sessionDay') throw new Error('history ' + hist.join());
    // ZPPS1 never verified: still where it was
    if((await prospect('ZPPS1')).ppsStage !== 'acknowledged') throw new Error('ZPPS1 moved');
    return 'Registered → Acknowledged → Session Day';
  });

  await t.step('PPS sends no acknowledgement or reminders of its own for this session', async () => {
    const before = (await get('communications')).filter(c => c.module === 'PPS' && (c.recordId === ids.pa || c.recordId === 'ZPPS1')).length;
    for(const at of [start - 864e5 + mins(5), start - mins(30)]){
      await t.home();
      await t.eval(async at => (await fetch('/api/partner-journey/run', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({at: new Date(at).toISOString()})})).json(), at);
    }
    await t.page.goto('about:blank');
    const after = (await get('communications')).filter(c => c.module === 'PPS' && (c.recordId === ids.pa || c.recordId === 'ZPPS1')).length;
    if(after !== before) throw new Error((after - before) + ' PPS letter(s) went to webinar registrants');
    if(t.mail.matching(/acknowledg/i).length) throw new Error('a PPS acknowledgement was mailed');
    return 'no PPS letters to webinar registrants';
  });

  await t.step('the attendance is written on the prospect when the webinar ends', async () => {
    must(await A('POST', '/api/admin/webinars/' + ids.w + '/attendance/import', {fileName: 'zz.csv',
      rows: [{registrationId: ids.ra, joinAt: iso(start), leaveAt: iso(start + mins(45))}]}), 'import');
    must(await A('POST', '/api/admin/webinars/' + ids.w + '/end'), 'end');
    let att = null;
    for(let i = 0; i < 20 && !att; i++){ await sleep(150); att = ((await prospect(ids.pa)).webinarAttendance || {})[ids.w]; }
    if(!att || att.minutes !== 45 || att.percentage !== 75) throw new Error('attendance ' + JSON.stringify(att));
    const f = must(await A('POST', '/api/admin/webinars/' + ids.w + '/followups', {who: 'attended'}), 'followups');
    const task = (await get('tasks')).find(x => x.id === f.taskIds[0]);
    if(!task || task.sourceModule !== 'PPS' || task.sourceId !== ids.pa || task.assignTo !== 'ZANJ') throw new Error('follow-up ' + JSON.stringify(task));
    return '45 min (75%) on ' + ids.pa + '; follow-up ' + task.id + ' on the PPS record';
  });

  await t.step('a webinar that sent registrations to LMS, switched to PPS, sends the ones it has', async () => {
    let w = must(await A('POST', '/api/admin/webinars', {title: 'ZZ Money Basics', description: 'Basics.', startsAt: iso(start), endsAt: iso(start + mins(30)), audience: 'lms'}), 'create').webinar;
    must(await A('POST', '/api/admin/webinars/' + w.id + '/publish'), 'publish');
    const r = must(await req('POST', '/api/public/webinars/' + w.id + '/register', {json: {consent: true, consentVersion: w.content.consentVersion,
      name: 'ZZ Ravi Late', email: 'ravi.late@zz.test', mobile: '9000000103', city: 'Patna'}}), 'register');
    let reg = must(await A('GET', '/api/admin/webinar-registrations/' + r.registrationId), 'reg').registration;
    if(reg.linkType !== 'lead' || reg.ppsId) throw new Error('LMS webinar went to ' + reg.linkType);
    w = must(await A('GET', '/api/admin/webinars/' + w.id), 'get').webinar;
    const s = must(await A('PATCH', '/api/admin/webinars/' + w.id, {version: w.version, audience: 'pps'}), 'switch');
    if(s.sentToPps !== 1) throw new Error('sent ' + s.sentToPps);
    const d = must(await A('GET', '/api/admin/webinar-registrations/' + r.registrationId), 'reg');
    if(!d.registration.ppsId || !d.record || d.record.type !== 'PPS prospect' || d.record.owner !== 'ZBHA') throw new Error('after switch ' + JSON.stringify(d.record));
    const p = await prospect(d.registration.ppsId);
    if(!p || p.mobile !== '9000000103' || p.ppsStage !== 'registered') throw new Error('prospect ' + JSON.stringify(p));
    const again = must(await A('PATCH', '/api/admin/webinars/' + w.id, {version: w.version + 1, title: 'ZZ Money Basics (partners)'}), 'rename');
    if(again.sentToPps) throw new Error('sent twice');
    const sess = (await get('partnerWebinars')).find(x => x.bossWebinarId === w.id);
    if(!sess || sess.title !== 'ZZ Money Basics (partners)') throw new Error('the PPS session did not follow the rename: ' + JSON.stringify(sess));
    ids.pc = p.id; ids.w2 = w.id; ids.consent2 = w.content.consentVersion;
    return r.registrationId + ' → ' + p.id + ' (Bhavana Singh); the session follows a rename';
  });

  await t.step('emailed join links never carry an internal address; the saved BOSS address is used in the next mail', async () => {
    const bad = await A('PUT', '/api/admin/webinar-settings', {bossUrl: 'http://127.0.0.1:3010'});
    if(bad.status !== 400) throw new Error('an internal BOSS address was saved: ' + bad.status);
    const r = must(await req('POST', '/api/public/webinars/' + ids.w2 + '/register', {json: {consent: true, consentVersion: ids.consent2,
      name: 'ZZ Link Check', email: 'link.check@zz.test', mobile: '9000000104', city: 'Delhi'}}), 'register');
    must(await req('POST', '/api/public/registrations/' + r.registrationId + '/verify', {json: {code: codeFor('link.check@zz.test')}}), 'verify');
    const letter = () => t.mail.received.filter(x => x.to.some(a => a.toLowerCase() === 'link.check@zz.test') && /You are registered/i.test(x.subject)).pop();
    const first = letter();
    if(!first || /127\.0\.0\.1|localhost/.test(first.text + first.body)) throw new Error('the join link carries an internal address: ' + (first && first.text));
    must(await A('PUT', '/api/admin/webinar-settings', {bossUrl: 'https://boss.zz.test/'}), 'save address');
    const me = must(await A('GET', '/api/admin/webinars/me'), 'me');
    if(me.linkBase !== 'https://boss.zz.test') throw new Error('linkBase ' + me.linkBase);
    must(await A('POST', '/api/admin/webinar-registrations/' + r.registrationId + '/resend'), 'resend');
    const second = letter();
    const m = /(https?:\/\/[^\s"<]+)\/w\/join\?r=([^&\s"<]+)&(?:amp;)?k=([^&\s"<]+)/.exec(second.text + ' ' + second.body);
    if(!m || m[1] !== 'https://boss.zz.test') throw new Error('the resent link is ' + (m ? m[1] : 'missing'));
    const page = await req('GET', '/w/join?r=' + m[2] + '&k=' + m[3]);
    if(page.status !== 200) throw new Error('the resent link does not open: ' + page.status);
    must(await A('PUT', '/api/admin/webinar-settings', {bossUrl: ''}), 'clear');
    return 'no internal address; https://boss.zz.test/w/join… after saving, and it opens';
  });

  await t.step('the PPS screen lists the webinar prospects; the Webinar screen links to them', async () => {
    await t.home();
    await t.eval(() => navigate('pps'));
    await t.page.waitForFunction(() => /ZZ Priya Partner|ZZ Priya/.test(document.body.textContent) && /ZZ Ravi Late/.test(document.body.textContent), null, {timeout: 15000})
      .catch(() => { throw new Error('PPS does not list the webinar prospects'); });
    await t.eval(([id]) => { navigate('webinar'); setTimeout(() => Webinars.open(id, 'registrations'), 300); }, [ids.w]);
    await t.page.waitForFunction(id => { const el = document.getElementById('wbPage'); return el && el.textContent.indexOf('PPS ' + id) >= 0; }, ids.pa, {timeout: 15000})
      .catch(() => { throw new Error('the registration list does not name the PPS prospect'); });
    await t.eval(id => Webinars.participant(id), ids.ra);
    await t.page.waitForFunction(() => /PPS prospect/.test(document.body.textContent) && /PPS stage sessionDay/.test(document.body.textContent), null, {timeout: 15000})
      .catch(() => { throw new Error('the participant detail does not link the PPS prospect'); });
    await t.eval(() => { const a = Array.from(document.querySelectorAll('a')).find(x => /PPS prospect/.test(x.textContent)); a && a.click(); });
    await t.page.waitForFunction(id => currentView === 'pps' && String(ppsDetailId) === id, ids.pa, {timeout: 15000})
      .catch(() => { throw new Error('the link did not open the prospect in PPS'); });
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'PPS lists both; registration → PPS ' + ids.pa + ' opens the prospect';
  });
});
