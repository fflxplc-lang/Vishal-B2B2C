/* WEBINAR MANAGEMENT — the acceptance criteria of the BOSS webinar spec.

     1. a webinar is created as a draft with a unique ID; only published content
        reaches the website; a content change shows on the website; a consent
        change bumps its version
     2. registration: a new person becomes one new lead (source Webinar); the
        same person again is not a second lead; an existing lead (by email) and
        an existing client (by mobile) are linked, not duplicated; consent is
        required and stored with its version
     3. the code comes by email; a wrong code is refused; an unverified
        registration cannot join; the right code verifies and sends the join link
     4. the secure join: the right key opens the room; a wrong key, another
        webinar's registration and an unknown registration are refused, and
        every attempt is logged
     5. the provider webhook: no signature, a bad one and a stale timestamp are
        refused; a good delivery is kept once (a repeat is a duplicate); an event
        BOSS cannot match goes to Needs Review and can be resolved
     6. attendance: join/leave/rejoin is a union of intervals; a second device
        is not counted twice; no threshold means "Joined" (BOSS invents none);
        thresholds set by an administrator decide Attended / Partially attended
     7. a report import is idempotent (re-importing adds nothing); bad rows are
        rejected with a reason
     8. Q&A is BOSS-managed while provider chat is unconfirmed: a participant
        asks with their ticket, the team replies, the reply comes back
     9. a failed email is logged as Failed, retried, then Synced — once
    10. MIS: counts, rates, new-vs-existing and reconciliation agree
    11. access: no Campaigns access is refused; marketing staff see but do not
        manage; a host runs only their own webinar
    12. follow-ups are raised once the webinar ends, and only once
    13. the Webinar screen draws, with the webinar on it
   Synthetic people only (ZZ …, @zz.test). */
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const {suite} = require('../lib/harness');
const {computeAttendance} = require(path.join(__dirname, '..', '..', 'webinars.js'));

const PORT = Number(process.env.BOSS_PORT || 3000);
function req(method, p, opts){
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const headers = Object.assign({Host: 'localhost:' + PORT}, opts.headers || {});
    let body = null;
    if(opts.raw !== undefined){ body = opts.raw; headers['Content-Type'] = 'application/json'; }
    else if(opts.json !== undefined){ body = JSON.stringify(opts.json); headers['Content-Type'] = 'application/json'; }
    if(opts.form){ body = new URLSearchParams(opts.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    if(opts.cookie) headers.Cookie = opts.cookie;
    if(body !== null) headers['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({host: '127.0.0.1', port: PORT, method, path: p, headers, timeout: 60000}, res => {
      let data = ''; res.on('data', d => data += d);
      res.on('end', () => {
        const set = [].concat(res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('finowise_session='));
        let json = null; try { json = JSON.parse(data); } catch(e) {}
        resolve({status: res.statusCode, json, text: data, cookie: set || opts.cookie || '', headers: res.headers});
      });
    });
    r.on('error', reject);
    if(body !== null) r.write(body);
    r.end();
  });
}
const must = (r, what, code) => { if(r.status !== (code || 200)) throw new Error(what + ': ' + r.status + ' ' + r.text.slice(0, 300)); return r.json; };
const mins = n => n * 60000;

suite({mail: true}, async t => {
  await t.useMail();
  await t.page.goto('about:blank');       // the suite's own tab would save back the lists it loaded
  const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
  const get = async key => JSON.parse((await req('GET', '/api/storage/' + key, {cookie: admin})).json?.value || '[]');
  const put = async (key, value) => { const r = await req('PUT', '/api/storage/' + key, {cookie: admin, json: {value: JSON.stringify(value)}}); if(r.status !== 200) throw new Error(key + ' ' + r.status + ' ' + r.text); };
  const A = (method, p, json, who) => req(method, p, {cookie: who || admin, json});
  const ids = {};
  let secret = '';
  const sign = (body, ts) => 'sha256=' + crypto.createHmac('sha256', secret).update(ts + '.' + body).digest('hex');
  const hook = (payload, o) => {
    o = o || {};
    const raw = JSON.stringify(payload), ts = o.ts || Math.floor(Date.now() / 1000);
    const headers = {};
    if(!o.noTs) headers['X-Webinar-Timestamp'] = String(ts);
    if(!o.noSig) headers['X-Webinar-Signature'] = o.badSig ? 'sha256=' + 'ab'.repeat(32) : sign(raw, ts);
    return req('POST', '/api/integrations/webinar-gg/webhook', {raw, headers});
  };
  const codeFor = email => {
    const m = t.mail.received.filter(x => x.to.some(a => a.toLowerCase() === email) && /verification code/i.test(x.subject)).pop();
    const c = m && /(\d{6})/.exec(m.subject);
    if(!c) throw new Error('no code was emailed to ' + email + ' (' + t.mail.received.length + ' letters)');
    return c[1];
  };
  const joinKeyFor = email => {
    const m = t.mail.received.filter(x => x.to.some(a => a.toLowerCase() === email) && /You are registered/i.test(x.subject)).pop();
    const k = m && /\/w\/join\?r=([^&\s"<]+)&(?:amp;)?k=([^&\s"<]+)/.exec(m.text + ' ' + m.body);
    if(!k) throw new Error('no join link was emailed to ' + email);
    return {r: decodeURIComponent(k[1]), k: decodeURIComponent(k[2])};
  };
  const start = Date.now() + mins(10);
  const iso = ms => new Date(ms).toISOString();

  await t.step('seed: an existing lead and client, marketing staff, a host and somebody with no access', async () => {
    const team = await get('team');
    team.push({id: 'ZMK', name: 'ZZ Marketing', email: 'zmk@zz.test', role: 'Executive', scope: 'own', status: 'Active', perms: {Campaigns: {view: 1}}},
              {id: 'ZHO', name: 'ZZ Host', email: 'zho@zz.test', role: 'Executive', scope: 'own', status: 'Active', perms: {}},
              {id: 'ZNO', name: 'ZZ Nobody', email: 'zno@zz.test', role: 'Executive', scope: 'own', status: 'Active', perms: {CMS: {view: 1}}});
    await put('team', team);
    await put('leads', (await get('leads')).concat([{id: 'ZLEAD1', firstName: 'ZZ Old', lastName: 'Lead', email: 'oldlead@zz.test', mobile: '9000000002', assignedTo: 'ZMK', status: 'created', createdAt: iso(Date.now() - 864e5)}]));
    await put('clients', (await get('clients')).concat([{id: 'ZCLI1', cmsName: 'ZZ Client', email: 'client-other@zz.test', mobile: '9000000003', rmName: 'ZMK', createdAt: iso(Date.now() - 864e5)}]));
    const acct = async (id, email) => {
      const a = await req('POST', '/api/users/sync', {cookie: admin, json: {memberId: id, email}});
      if(!a.json || !a.json.ok) throw new Error('account for ' + id + ': ' + a.status + ' ' + a.text);
      const s = await req('POST', '/login', {form: {email, password: a.json.password}});
      return (await req('POST', '/api/account/password', {cookie: s.cookie, json: {current: a.json.password, password: 'Zz!web-9-Kp' + id, confirm: 'Zz!web-9-Kp' + id}})).cookie;
    };
    ids.mk = await acct('ZMK', 'zmk@zz.test'); ids.ho = await acct('ZHO', 'zho@zz.test'); ids.no = await acct('ZNO', 'zno@zz.test');
    const s = must(await A('PUT', '/api/admin/webinar-settings', {newWebhookSecret: true}), 'settings');
    secret = s.webhookSecret;
    if(!secret || secret.length < 30) throw new Error('no webhook secret shown');
    const again = must(await A('GET', '/api/admin/webinars/me'), 'me');
    if(JSON.stringify(again).indexOf(secret) >= 0) throw new Error('the webhook secret is read back');
    return '3 accounts, a lead, a client, a webhook secret (shown once)';
  });

  await t.step('create, publish, website content: only published content is public, a change shows, consent is versioned', async () => {
    let w = must(await A('POST', '/api/admin/webinars', {title: 'ZZ Retirement Planning Live', description: 'Planning a retirement that lasts.',
      startsAt: iso(start), endsAt: iso(start + mins(60)), timezone: 'Asia/Kolkata', hosts: ['ZHO'], audience: 'lms',
      integration: {roomId: 'zz-room-1', roomUrl: 'https://webinar.gg/room/zz-room-1', youtubeVideoId: 'https://youtu.be/zzVideo123'}}), 'create').webinar;
    if(!/^WBN-\d{4}-\d{4}$/.test(w.id) || w.status !== 'Draft') throw new Error('created ' + w.id + ' ' + w.status);
    ids.w = w.id; ids.slug = w.slug;
    let pub = must(await req('GET', '/api/public/webinars'), 'public list');
    if(pub.webinars.some(x => x.id === w.id)) throw new Error('a draft is public');
    if((await req('GET', '/api/public/webinars/' + w.id)).status !== 404) throw new Error('a draft opens publicly');
    must(await A('POST', '/api/admin/webinars/' + w.id + '/publish'), 'publish');
    pub = must(await req('GET', '/api/public/webinars'), 'public list');
    if(!pub.webinars.some(x => x.id === w.id)) throw new Error('published, not listed');
    w = must(await A('GET', '/api/admin/webinars/' + w.id), 'get').webinar;
    const v1 = w.content.consentVersion;
    w = must(await A('PATCH', '/api/admin/webinars/' + w.id, {version: w.version, content: {publicTitle: 'ZZ Retire Well — live', consentText: 'ZZ consent v2: Freedom LifeX may contact me.'}}), 'patch').webinar;
    if(w.content.consentVersion !== v1 + 1) throw new Error('consent version ' + v1 + ' -> ' + w.content.consentVersion);
    const stale = await A('PATCH', '/api/admin/webinars/' + w.id, {version: w.version - 1, title: 'x'});
    if(stale.status !== 409) throw new Error('a stale edit was not refused: ' + stale.status);
    const p = must(await req('GET', '/api/public/webinars/' + ids.slug), 'public detail').webinar;
    if(p.title !== 'ZZ Retire Well — live' && p.publicTitle !== 'ZZ Retire Well — live') throw new Error('the website shows ' + JSON.stringify(p).slice(0, 200));
    if(JSON.stringify(p).indexOf('webinar.gg/room') >= 0) throw new Error('the room link is public before joining');
    ids.consentVersion = w.content.consentVersion;
    // a second webinar, for the "other webinar" check
    const w2 = must(await A('POST', '/api/admin/webinars', {title: 'ZZ Tax Basics', description: 'Tax.', startsAt: iso(start), endsAt: iso(start + mins(30))}), 'create 2').webinar;
    must(await A('POST', '/api/admin/webinars/' + w2.id + '/publish'), 'publish 2');
    ids.w2 = w2.id;
    return w.id + ' (' + ids.slug + '), consent v' + w.content.consentVersion + ', second ' + w2.id;
  });

  await t.step('registration: a new person is one new lead; again is not a second; an existing lead and client are linked', async () => {
    const leads0 = (await get('leads')).length;
    const reg = body => req('POST', '/api/public/webinars/' + ids.w + '/register', {json: Object.assign({consent: true, consentVersion: ids.consentVersion, source: 'Website'}, body)});
    const noConsent = await reg({name: 'ZZ No Consent', email: 'noconsent@zz.test', mobile: '9000000019', consent: false});
    if(noConsent.status !== 400) throw new Error('registered without consent: ' + noConsent.status);
    const a = must(await reg({name: 'ZZ Asha New', email: 'Asha.New@ZZ.test', mobile: '+91 90000 00011', city: 'Varanasi'}), 'new person');
    ids.ra = a.registrationId;
    const again = must(await reg({name: 'ZZ Asha New', email: 'asha.new@zz.test', mobile: '9000000011'}), 'again');
    if(!again.repeat || again.registrationId !== ids.ra) throw new Error('a second registration: ' + JSON.stringify(again));
    const b = must(await reg({name: 'ZZ Old Lead', email: 'oldlead@zz.test', mobile: '9000000031'}), 'existing lead');
    ids.rb = b.registrationId;
    const c = must(await reg({name: 'ZZ Client', email: 'someone-else@zz.test', mobile: '90000 00003'}), 'existing client');
    ids.rc = c.registrationId;
    const leads = await get('leads');
    const made = leads.filter(l => l.source === 'Webinar');
    if(leads.length !== leads0 + 1 || made.length !== 1) throw new Error('leads ' + leads0 + ' -> ' + leads.length + ', webinar leads ' + made.length);
    const regs = must(await A('GET', '/api/admin/webinars/' + ids.w + '/registrations'), 'list').registrations;
    const by = Object.fromEntries(regs.map(r => [r.id, r]));
    if(by[ids.ra].leadId !== made[0].id || !by[ids.ra].prospectCreated) throw new Error('new person not linked to the new lead');
    if(by[ids.rb].leadId !== 'ZLEAD1' || by[ids.rb].linkType !== 'lead' || by[ids.rb].prospectCreated) throw new Error('existing lead: ' + JSON.stringify(by[ids.rb]));
    if(by[ids.rc].clientId !== 'ZCLI1' || by[ids.rc].linkType !== 'client') throw new Error('existing client: ' + JSON.stringify(by[ids.rc]));
    if(by[ids.ra].consentVersion !== ids.consentVersion || !by[ids.ra].consentAt) throw new Error('consent not stored: ' + by[ids.ra].consentVersion + ' ' + by[ids.ra].consentAt);
    ids.newLead = made[0].id;
    return '1 new lead (' + made[0].id + '), lead ZLEAD1 and client ZCLI1 linked, 4 registrations → 3';
  });

  await t.step('verification: the code comes by email; a wrong code and an unverified join are refused; the right code sends the join link', async () => {
    const wrong = await req('POST', '/api/public/registrations/' + ids.ra + '/verify', {json: {code: '000000' === codeFor('asha.new@zz.test') ? '111111' : '000000'}});
    if(wrong.status !== 400) throw new Error('a wrong code: ' + wrong.status);
    const flag = await req('POST', '/api/public/registrations/' + ids.ra + '/verify', {json: {verified: true}});
    if(flag.status === 200) throw new Error('a "verified" flag verified');
    const j0 = await req('POST', '/api/public/webinars/' + ids.w + '/join', {json: {registrationId: ids.ra, key: 'x'}});
    if(j0.status !== 403 || j0.json.reason !== 'unverified') throw new Error('unverified join: ' + j0.status + ' ' + j0.text);
    for(const [rid, email] of [[ids.ra, 'asha.new@zz.test'], [ids.rb, 'oldlead@zz.test'], [ids.rc, 'someone-else@zz.test']]){
      const v = must(await req('POST', '/api/public/registrations/' + rid + '/verify', {json: {code: codeFor(email)}}), 'verify ' + email);
      if(v.verification !== 'verified' || !v.mailSent) throw new Error('verify ' + email + ': ' + JSON.stringify(v));
    }
    ids.keyA = joinKeyFor('asha.new@zz.test');
    if(ids.keyA.r !== ids.ra) throw new Error('the join link carries ' + ids.keyA.r);
    return 'codes by email, 3 verified, join link ' + ids.keyA.r;
  });

  await t.step('secure join: the right key opens the room; a wrong key, another webinar and an unknown registration do not', async () => {
    const join = (wid, body) => req('POST', '/api/public/webinars/' + wid + '/join', {json: body});
    const ok = must(await join(ids.w, {registrationId: ids.ra, key: ids.keyA.k}), 'join');
    if(!ok.room || !/webinar\.gg\/room/.test(ok.room.url) || !ok.youtube || !/embed\/zzVideo123/.test(ok.youtube.embedUrl)) throw new Error('payload ' + JSON.stringify(ok));
    if(!ok.qa || ok.qa.mode !== 'boss' || !ok.qa.ticket) throw new Error('no BOSS Q&A ticket');
    ids.ticket = ok.qa.ticket;
    const cases = [[ids.w, {registrationId: ids.ra, key: ids.keyA.k + 'x'}, 'bad_key'], [ids.w2, {registrationId: ids.ra, key: ids.keyA.k}, 'other_webinar'],
      [ids.w, {registrationId: 'WRG-NOPE', key: ids.keyA.k}, 'unknown_registration']];
    for(const [wid, body, why] of cases){
      const r = await join(wid, body);
      if(r.status < 400 || r.json.reason !== why) throw new Error(why + ': ' + r.status + ' ' + r.text);
    }
    const page = await req('GET', '/w/join?r=' + encodeURIComponent(ids.ra) + '&k=' + encodeURIComponent(ids.keyA.k));
    if(page.status !== 200 || !/youtube-nocookie\.com\/embed\/zzVideo123/.test(page.text)) throw new Error('the join page: ' + page.status);
    const bad = await req('GET', '/w/join?r=' + encodeURIComponent(ids.ra) + '&k=nope');
    if(bad.status !== 403 || /webinar\.gg\/room/.test(bad.text)) throw new Error('a bad link showed the room');
    const p = must(await A('GET', '/api/admin/webinar-registrations/' + ids.ra), 'participant');
    const tries = (p.access || []).map(x => x.reason);
    if(tries.filter(x => x === 'granted').length < 2 || tries.indexOf('bad_key') < 0) throw new Error('access log ' + tries.join(','));
    return 'granted, then refused: bad_key, other_webinar, unknown_registration; ' + tries.length + ' attempts logged';
  });

  await t.step('webhook: unsigned, badly signed and stale are refused; a good delivery is kept once; unmatched goes to review', async () => {
    const ev = (id, type, at, extra) => Object.assign({id, type, webinarId: ids.w, at: iso(start + mins(at))}, extra);
    const body = {events: [ev('e1', 'join', 0, {registrationId: ids.ra}), ev('e2', 'leave', 10, {registrationId: ids.ra}),
      ev('e3', 'join', 20, {email: 'asha.new@zz.test'}), ev('e4', 'leave', 30, {registrationId: ids.ra}),
      ev('e5', 'join', 0, {email: 'stranger@zz.test'})]};
    if((await hook(body, {noSig: true})).status !== 401) throw new Error('unsigned accepted');
    if((await hook(body, {badSig: true})).status !== 401) throw new Error('bad signature accepted');
    if((await hook(body, {ts: Math.floor(Date.now() / 1000) - 900})).status !== 401) throw new Error('a stale (replayed) delivery accepted');
    const r1 = must(await hook(body), 'deliver');
    if(r1.kept !== 5 || r1.needsReview !== 1) throw new Error('first delivery ' + JSON.stringify(r1));
    const r2 = must(await hook(body), 'redeliver');
    if(r2.kept !== 0 || r2.duplicates !== 5) throw new Error('repeat delivery ' + JSON.stringify(r2));
    const chat = must(await hook({events: [ev('m1', 'message', 5, {registrationId: ids.ra, text: 'hello'})]}), 'chat');
    if(chat.kept !== 0) throw new Error('provider chat was kept although the capability is unconfirmed');
    const logs = must(await A('GET', '/api/admin/webinar-logs?webinarId=' + ids.w), 'logs').logs;
    if(!logs.some(l => l.status === 'Needs Review' && /stranger|not registered/.test(l.lastError + JSON.stringify(l)))) throw new Error('no Needs Review log for the stranger');
    return 'refused ×3, kept 5 (1 to review), repeat = 5 duplicates, chat not kept';
  });

  await t.step('attendance: rejoin is a union of intervals; two devices are not counted twice; no threshold means "Joined"', async () => {
    // the arithmetic on its own
    const w = {startsAt: iso(start), endsAt: iso(start + mins(60))};
    const ev = (type, m) => ({type, at: iso(start + mins(m)), status: 'ok'});
    const two = computeAttendance(w, [ev('join', 0), ev('join', 5), ev('leave', 10), ev('leave', 15)], {});
    if(two.totalSeconds !== 900 || two.rejoinCount !== 0) throw new Error('two devices ' + JSON.stringify(two));
    const clip = computeAttendance(w, [ev('join', -10), ev('leave', 5), ev('join', 55), ev('leave', 80)], {});
    if(clip.totalSeconds !== 600 || clip.rejoinCount !== 1) throw new Error('clipping ' + JSON.stringify(clip));
    // and through BOSS
    const a = must(await A('GET', '/api/admin/webinars/' + ids.w + '/attendance'), 'attendance');
    const row = a.rows.find(r => r.registrationId === ids.ra);
    if(!row || row.totalSeconds !== 1200 || row.rejoinCount !== 1 || Math.abs(row.percentage - 33.3) > 0.05) throw new Error('Asha ' + JSON.stringify(row));
    if(row.status !== 'Joined') throw new Error('with no threshold the status is ' + row.status);
    if(!(a.needsReview || []).length) throw new Error('the stranger is not in Needs Review');
    ids.reviewEvent = a.needsReview[0].id;
    return '20 min, 1 re-entry, 33.3%, "Joined"; 2 devices 15 min; clipped 10 min';
  });

  await t.step('report import is idempotent; bad rows are rejected; a review item is resolved; thresholds decide the status', async () => {
    const rows = [{email: 'oldlead@zz.test', joinAt: iso(start + mins(0)), leaveAt: iso(start + mins(45))},
                  {registrationId: ids.rc, joinAt: iso(start + mins(50)), leaveAt: iso(start + mins(40))},
                  {email: 'oldlead@zz.test', joinAt: 'not a time'}];
    const b1 = must(await A('POST', '/api/admin/webinars/' + ids.w + '/attendance/import', {fileName: 'zz-report.xlsx', rows}), 'import').batch;
    if(b1.kept !== 1 || b1.rejected.length !== 2) throw new Error('first import ' + JSON.stringify(b1));
    const b2 = must(await A('POST', '/api/admin/webinars/' + ids.w + '/attendance/import', {fileName: 'zz-report.xlsx', rows: rows.slice(0, 1)}), 'reimport').batch;
    if(b2.kept !== 0 || b2.duplicates !== 1) throw new Error('re-import ' + JSON.stringify(b2));
    must(await A('POST', '/api/admin/webinar-events/' + ids.reviewEvent + '/resolve', {registrationId: ids.rc}), 'resolve');
    let w = must(await A('GET', '/api/admin/webinars/' + ids.w), 'get').webinar;
    const bad = await A('PATCH', '/api/admin/webinars/' + ids.w, {version: w.version, attendanceRules: {attendedMinPercent: 20, partialMinPercent: 60}});
    if(bad.status !== 400) throw new Error('partial above attended was accepted');
    must(await A('PATCH', '/api/admin/webinars/' + ids.w, {version: w.version, attendanceRules: {attendedMinPercent: 60, partialMinPercent: 25}}), 'thresholds');
    const a = must(await A('GET', '/api/admin/webinars/' + ids.w + '/attendance'), 'attendance');
    const st = Object.fromEntries(a.rows.map(r => [r.registrationId, r.status + ' ' + r.percentage]));
    if(!/^Attended 75/.test(st[ids.rb]) || !/^Partially attended 33\.3/.test(st[ids.ra])) throw new Error('statuses ' + JSON.stringify(st));
    // ZZ Client's report row was rejected; the resolved webhook join has no leave, so it runs to the end
    if(!/^Attended 100/.test(st[ids.rc])) throw new Error('the resolved event (an open join) ' + st[ids.rc]);
    return 'kept 1, rejected 2, re-import 1 duplicate; ' + JSON.stringify(st);
  });

  await t.step('Q&A is BOSS-managed: the participant asks with their ticket, the team replies, the reply comes back', async () => {
    const q = must(await req('POST', '/api/public/webinars/' + ids.w + '/questions', {json: {ticket: ids.ticket, text: 'ZZ question: how much to save?'}}), 'ask');
    const forged = await req('POST', '/api/public/webinars/' + ids.w + '/questions', {json: {ticket: ids.ticket.replace(/.$/, c => c === 'A' ? 'B' : 'A'), text: 'forged'}});
    if(forged.status !== 403) throw new Error('a forged ticket posted: ' + forged.status);
    must(await A('POST', '/api/admin/webinars/' + ids.w + '/messages', {replyTo: q.id, text: 'ZZ answer: start with 20%.'}), 'reply');
    const back = must(await req('GET', '/api/public/webinars/' + ids.w + '/questions?ticket=' + encodeURIComponent(ids.ticket)), 'read').messages;
    const ans = back.find(m => m.senderType === 'host');
    if(!ans || !/20%/.test(ans.text) || !/BOSS/.test(ans.by)) throw new Error('reply ' + JSON.stringify(back));
    let w = must(await A('GET', '/api/admin/webinars/' + ids.w), 'get').webinar;
    const prov = await A('PATCH', '/api/admin/webinars/' + ids.w, {version: w.version, qa: {mode: 'provider'}});
    if(prov.status !== 400) throw new Error('provider chat chosen while unconfirmed');
    return 'asked, answered "by the Freedom LifeX team (via BOSS)"; provider chat refused';
  });

  await t.step('a failed code is logged, not re-sent by itself, retried by hand and synced — and sent once', async () => {
    must(await A('PUT', '/api/connections/email', {enabled: false}), 'mail off');
    const before = t.mail.received.length;
    const r = must(await req('POST', '/api/public/webinars/' + ids.w + '/register', {json: {consent: true, consentVersion: ids.consentVersion, name: 'ZZ Ravi Retry', email: 'ravi.retry@zz.test', mobile: '9000000021'}}), 'register');
    if(r.mailSent) throw new Error('mail was sent with the connector off');
    /* A verification code is not mailed again by itself (each new code would
       replace the last, and an unset email channel used to send ~25 of them):
       it waits for the person to ask again, or for a manual retry. */
    let logs = must(await A('GET', '/api/admin/webinar-logs?webinarId=' + ids.w), 'logs').logs;
    const row = logs.find(l => l.registrationId === r.registrationId && l.eventType === 'otp');
    if(!row) throw new Error('the failed code was not logged');
    if(row.status !== 'Needs Review' || row.nextRetryAt) throw new Error('a failed code is queued to be re-sent by itself: ' + JSON.stringify(row));
    await t.page.goto(t.url('/api/health'));
    await t.useMail();
    await t.page.goto('about:blank');
    const r1 = must(await A('POST', '/api/admin/webinar-logs/' + row.id + '/retry'), 'retry');
    if(!r1.synced) throw new Error('retry did not sync: ' + JSON.stringify(r1.log));
    const r2 = must(await A('POST', '/api/admin/webinar-logs/' + row.id + '/retry'), 'retry again');
    if(!/Already synced/.test(r2.message || '')) throw new Error('second retry ' + JSON.stringify(r2));
    const letters = t.mail.received.slice(before).filter(m => m.to.some(a => a.toLowerCase() === 'ravi.retry@zz.test'));
    if(letters.length !== 1) throw new Error(letters.length + ' letters to the retried address');
    return 'code not re-sent by itself → retried by hand → Synced, 1 letter';
  });

  await t.step('MIS: counts, rates, new vs existing and reconciliation agree', async () => {
    const m = must(await A('GET', '/api/admin/webinars/' + ids.w + '/mis'), 'mis');
    if(m.registrations !== 4 || m.verified !== 3 || m.unverified !== 1 || m.attended !== 3) throw new Error('counts ' + JSON.stringify({r: m.registrations, v: m.verified, a: m.attended}));
    if(m.verificationRate !== 75 || m.attendanceRate !== 100) throw new Error('rates ' + m.verificationRate + ' / ' + m.attendanceRate);
    if(m.byLink['New lead'].registrations !== 2 || m.byLink['Existing lead'].registrations !== 1 || m.byLink['Existing client'].registrations !== 1) throw new Error('byLink ' + JSON.stringify(m.byLink));
    if(m.reconciliation.secondsFromEvents !== m.reconciliation.secondsInRecords) throw new Error('reconciliation ' + JSON.stringify(m.reconciliation));
    if(m.reconciliation.unmatchedEvents !== 0) throw new Error('the resolved event is still unmatched');
    const all = must(await A('GET', '/api/admin/webinars-mis'), 'all mis');
    if(all.totals.webinars < 2) throw new Error('all-webinar MIS ' + JSON.stringify(all.totals));
    return m.registrations + ' registered, ' + m.verified + ' verified, ' + m.attended + ' attended, ' + Math.round(m.totalSeconds / 60) + ' min';
  });

  await t.step('access: no Campaigns access is refused; marketing sees but does not manage; a host runs only their webinar', async () => {
    const no = await A('GET', '/api/admin/webinars', undefined, ids.no);
    if(no.status !== 403) throw new Error('no access: ' + no.status);
    const mk = must(await A('GET', '/api/admin/webinars', undefined, ids.mk), 'marketing list');
    if(mk.webinars.length !== 2 || mk.canManage) throw new Error('marketing ' + mk.webinars.length + ' ' + mk.canManage);
    const mkMake = await A('POST', '/api/admin/webinars', {title: 'x'}, ids.mk);
    if(mkMake.status !== 403) throw new Error('marketing created a webinar: ' + mkMake.status);
    const ho = must(await A('GET', '/api/admin/webinars', undefined, ids.ho), 'host list');
    if(ho.webinars.length !== 1 || ho.webinars[0].id !== ids.w || !ho.webinars[0].canRun) throw new Error('host sees ' + ho.webinars.map(w => w.id));
    must(await A('POST', '/api/admin/webinars/' + ids.w + '/session', {state: 'Live'}, ids.ho), 'host goes live');
    if((await A('POST', '/api/admin/webinars/' + ids.w + '/publish', undefined, ids.ho)).status !== 403) throw new Error('a host published');
    if((await A('POST', '/api/admin/webinars/' + ids.w2 + '/session', {state: 'Live'}, ids.ho)).status < 400) throw new Error('a host ran another webinar');
    const hr = must(await A('GET', '/api/admin/webinars/' + ids.w + '/registrations', undefined, ids.ho), 'host registrations');
    if(hr.registrations.length !== 4) throw new Error('host sees ' + hr.registrations.length + ' registrations');
    if((await A('PUT', '/api/admin/webinar-settings', {siteUrl: 'https://zz.test'}, ids.mk)).status !== 403) throw new Error('marketing changed settings');
    return 'nobody 403; marketing sees 2, cannot create; host sees 1 and runs it, cannot publish';
  });

  await t.step('follow-ups are raised once the webinar ends, and only once', async () => {
    const early = await A('POST', '/api/admin/webinars/' + ids.w + '/followups', {who: 'all'});
    if(early.status !== 409) throw new Error('follow-ups before the end: ' + early.status);
    must(await A('POST', '/api/admin/webinars/' + ids.w + '/end'), 'end');
    const f1 = must(await A('POST', '/api/admin/webinars/' + ids.w + '/followups', {who: 'all'}), 'followups');
    const f2 = must(await A('POST', '/api/admin/webinars/' + ids.w + '/followups', {who: 'all'}), 'followups again');
    if(f1.created !== 3 || f2.created !== 0 || f2.skipped !== 3) throw new Error('created ' + f1.created + ' then ' + f2.created);
    const tasks = (await get('tasks')).filter(x => x.taskType === 'Webinar Follow-up');
    if(tasks.length !== 3 || tasks.some(x => !x.webinarRegistrationId || !x.assignTo)) throw new Error('tasks ' + JSON.stringify(tasks.map(x => [x.assignTo, x.webinarRegistrationId])));
    const late = await req('POST', '/api/public/webinars/' + ids.w + '/join', {json: {registrationId: ids.ra, key: ids.keyA.k}});
    if(late.status !== 409 || late.json.reason !== 'ended') throw new Error('joined after the end: ' + late.status);
    return '3 DST tasks, none on the second run; joining after the end refused';
  });

  await t.step('the Webinar screen draws, with the webinar on it', async () => {
    await t.home();
    await t.eval(() => navigate('webinar'));
    await t.page.waitForFunction(() => { const el = document.getElementById('wbPage'); return el && /ZZ Retirement Planning Live|ZZ Retire Well/.test(el.textContent); }, null, {timeout: 15000});
    const rail = await t.eval(() => document.body.textContent.indexOf('Webinar') >= 0);
    if(!rail) throw new Error('no Webinar in the menu');
    // every tab and every sub-tab of a webinar draws (a page error fails the suite)
    const seen = [];
    const settle = () => t.page.waitForFunction(() => { const el = document.getElementById('wbPage'); return el && !/Working out|Reading the|Loading/.test(el.textContent); }, null, {timeout: 15000});
    for(const k of ['dashboard', 'webinars', 'mis', 'logs', 'settings']){
      await t.eval(k => Webinars.tab(k), k); await settle(); seen.push(k);
    }
    const subs = {setup: /ZZ Retirement Planning Live/, content: /ZZ Retire Well/, live: /zz-room-1/, reminders: /\{joinLink\}|reminder/i,
      registrations: /asha\.new@zz\.test/, attendance: /Partially attended/, qa: /start with 20%/, mis: /Existing client/, audit: /Attendance imported|Published/};
    for(const [k, re] of Object.entries(subs)){
      await t.eval(([id, k]) => Webinars.open(id, k), [ids.w, k]);
      await t.page.waitForFunction(re => { const el = document.getElementById('wbPage'); return el && new RegExp(re.s, re.f).test(el.textContent + el.innerHTML); }, {s: re.source, f: re.flags}, {timeout: 15000})
        .catch(async () => { throw new Error('sub-tab ' + k + ' did not show ' + re + ': ' + (await t.eval(() => document.getElementById('wbPage').textContent.slice(0, 300)))); });
      seen.push(k);
    }
    await t.eval(id => Webinars.participant(id), ids.ra);
    await t.page.waitForFunction(() => /33\.3|Partially attended/.test(document.body.textContent) && /Join granted|granted/.test(document.body.textContent), null, {timeout: 15000})
      .catch(() => { throw new Error('the participant detail did not show attendance and access'); });
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'Webinar Management lists the webinar; ' + seen.length + ' tabs and the participant detail draw';
  });
});
