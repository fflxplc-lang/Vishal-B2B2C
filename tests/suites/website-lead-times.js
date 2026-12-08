/* THE WEBSITE'S PREFERRED CALL TIME IS TAKEN HOWEVER IT IS WRITTEN.

   The website FQ test sends up to three times the person would like to be
   called, or "Any Time". The server took a time only as exactly
   "2026-11-25T10:30": with seconds, a space, a zone, day first or on the
   12-hour clock, the whole lead was refused ("not a complete date and
   time") and never reached BOSS. Now each of those is read as the same time
   in India; "Any Time" is understood however it is spelt; and something that
   is not a time at all is still refused, saying so. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  /* A day four days ahead, so every time below is still to come. */
  const ahead = new Date(Date.now() + 4 * 86400000 + 330 * 60000).toISOString().slice(0, 10);
  const [y, mo, d] = ahead.split('-');

  const post = (body) => t.eval(async body => {
    /* One visitor each (nginx passes their address on), so the per-visitor
       limit of six a minute is not what is being tested. */
    const res = await fetch('/api/public/website-lead', {method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Forwarded-For': '10.77.' + body.mobile.slice(-4, -2) + '.' + Number(body.mobile.slice(-2))},
      body: JSON.stringify(Object.assign({consent: true, city: 'Varanasi',
        fq: {score: 60, band: 'Smart Starter', points: 60, max: 100, attemptId: 'zz-' + body.mobile, completedAt: new Date().toISOString(),
          answers: [{pillar: 'Earn', question: 'How do you spend a bonus?', answer: 'Invest it', option: 'A', points: 8}]}}, body))});
    const out = await res.json();
    DB.leads = await sget('leads', []);
    const l = DB.leads.find(x => x.mobile === body.mobile && !x.deletedAt) || {};
    return {status: res.status, message: out.message || '', pref: l.callTimePreference || l.timePreference || '',
      slots: l.fqSlots || l.preferredSlots || l.callSlots || [], desc: String(l.description || '')};
  }, body);

  const cases = [
    ['exact',            '9876500301', y + '-' + mo + '-' + d + 'T10:30'],
    ['with seconds',     '9876500302', y + '-' + mo + '-' + d + 'T10:30:00'],
    ['with a space',     '9876500303', y + '-' + mo + '-' + d + ' 10:30'],
    ['ISO with a zone',  '9876500304', y + '-' + mo + '-' + d + 'T05:00:00.000Z'],
    ['day first',        '9876500305', d + '-' + mo + '-' + y + ' 10:30'],
    ['12-hour clock',    '9876500306', d + '/' + mo + '/' + y + ' 10:30 AM'],
  ];

  await t.step('one preferred time, written six ways, is taken as 10:30 in India each time', async () => {
    const out = [];
    for(const [what, mobile, when] of cases){
      const r = await post({name: 'ZZ Time ' + what, mobile, timePreference: 'preferred', slots: [when]});
      if(r.status !== 200) throw new Error(what + ' (' + when + ') refused: ' + r.message);
      if(!/10:30/.test(r.desc)) throw new Error(what + ': the lead does not say 10:30 — ' + r.desc.slice(0, 300));
      out.push(what);
    }
    return out.join(' · ') + ' — all accepted as 10:30';
  });

  await t.step('"Any Time" is understood however it is spelt, with no time made up', async () => {
    const out = [];
    for(const [i, pref] of ['any', 'Any Time', 'anytime', 'ANY_TIME'].entries()){
      const r = await post({name: 'ZZ Any ' + i, mobile: '98765004' + String(10 + i), timePreference: pref, slots: []});
      if(r.status !== 200) throw new Error(pref + ' refused: ' + r.message);
      if(!/Any Time/.test(r.desc)) throw new Error(pref + ': the lead does not say Any Time');
      out.push(pref);
    }
    return out.join(' · ');
  });

  await t.step('something that is not a time is still refused, saying why', async () => {
    t.expectConsole(/status of 400/);
    const r = await post({name: 'ZZ Bad Time', mobile: '9876500399', timePreference: 'preferred', slots: ['tomorrow evening']});
    if(r.status !== 400 || !/complete date and time/.test(r.message)) throw new Error(JSON.stringify(r));
    return r.message;
  });
});
