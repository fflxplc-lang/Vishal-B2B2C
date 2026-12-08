/* A WEBSITE FQ LEAD WITH A PARTNER'S REFERRAL CODE (04-12-2026).

   The website's FQ test asks for an optional Referral Code. What has to hold:

     · a code that is a live partner's code (any case, stray spaces) maps the
       lead to that partner: partnerPobId and partnerCode on the lead, the
       partner's name as Referral Name, and the partner's sign-in told;
     · an earlier code the partner held (otherCodes) maps the same way;
     · a code that matches nobody, or an inactive partner's code, maps
       nothing — the code is kept on the lead as typed;
     · no code at all is a website lead exactly as before. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('two partners on file: one live with a sign-in, one inactive', async () => {
    await t.eval(async () => {
      const now = new Date().toISOString();
      const live = {id: 'POB-WR-1', partnerId: 'PMS-WR-1', firstName: 'Rhea', lastName: 'Referrer', email: 'rhea.ref@example.com',
        partnerCode: 'FLX-WR-01', otherCodes: ['OLD-WR-9'], role: 'Sherpa', createdAt: now, payments: [], tasks: []};
      const off = {id: 'POB-WR-2', partnerId: 'PMS-WR-2', firstName: 'Ivan', lastName: 'Inactive', email: 'ivan.off@example.com',
        partnerCode: 'FLX-WR-02', operationalStatus: 'Inactive', role: 'Sherpa', createdAt: now, payments: [], tasks: []};
      [live, off].forEach(r => { initState('POB', r); r.pobStage = 'active'; pobRecords().push(r); });
      DB.team.push({id: 'TM-WR-RHEA', name: 'Rhea Referrer', email: 'rhea.ref@example.com', role: 'Sherpa', status: 'Active', scope: 'own',
        perms: fullPerms(true), adminFlags: {}, partnerPobId: 'POB-WR-1', partnerLevel: 'L3', createdAt: now});
      await save('team'); await save('pjOnboarding');
    });
    return 'Rhea FLX-WR-01 (was OLD-WR-9) · Ivan FLX-WR-02 inactive';
  });

  const post = (mobile, name, code) => t.eval(async a => {
    /* This project makes a website lead only with the visitor's consent (the "When suits you?"
       step, MERGE_NOTES.md), so the code is sent with that step. */
    const body = {step: 'call', consent: true, timePreference: 'Any Time', name: a.name, mobile: a.mobile, city: 'Pune', occupation: 'Salaried',
      fq: {score: 55, band: 'Steady Saver', points: 55, max: 100, completedAt: new Date().toISOString(), attemptId: 'zzwr' + a.mobile,
        answers: [{pillar: 'Earn', question: 'ZZ Q?', answer: 'ZZ A', option: 'A', points: 2}]}};
    if(a.code !== null) body.referralCode = a.code;
    const res = await fetch('/api/public/website-lead', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const d = await res.json();
    const leads = await sget('leads', []), notes = await sget('notifications', []);
    const l = leads.find(x => x.mobile === a.mobile) || {};
    return {status: res.status, mapped: d.partnerMapped, pob: l.partnerPobId || '', code: l.partnerCode || '', typed: l.referralCode || '',
      ref: l.referralName || '', told: notes.filter(n => n.userId === 'TM-WR-RHEA' && n.arg === l.id).length};
  }, {mobile, name, code});

  await t.step('the partner\'s code, in any case and with spaces, maps the lead to the partner', async () => {
    const r = await post('9876543101', 'ZZ Mapped One', ' flx-wr-01 ');
    if(r.status !== 200 || !r.mapped || r.pob !== 'POB-WR-1' || r.code !== 'FLX-WR-01' || r.typed !== 'FLX-WR-01' || r.ref !== 'Rhea Referrer' || r.told !== 1)
      throw new Error(JSON.stringify(r));
    return 'mapped to Rhea · Referral Name "Rhea Referrer" · Rhea notified';
  });

  await t.step('the lead shows in the partner\'s own LMS list', async () => {
    const n = await t.eval(async () => {
      DB.leads = await sget('leads', []);
      const real = window.me;
      window.me = () => DB.team.find(x => x.id === 'TM-WR-RHEA');
      try { return visibleRecordsByScope(DB.leads, l => l.assignedTo, l => l.branch).filter(l => l.mobile === '9876543101').length; }
      finally { window.me = real; }
    });
    if(n !== 1) throw new Error('visible to Rhea: ' + n);
    return 'visible to Rhea';
  });

  await t.step('a code the partner held before maps the same way', async () => {
    const r = await post('9876543102', 'ZZ Mapped Old', 'old-wr-9');
    if(!r.mapped || r.pob !== 'POB-WR-1' || r.code !== 'FLX-WR-01') throw new Error(JSON.stringify(r));
    return 'OLD-WR-9 → Rhea (FLX-WR-01)';
  });

  await t.step('an unknown code, or an inactive partner\'s, maps nothing and is kept as typed', async () => {
    const a = await post('9876543103', 'ZZ Unknown Code', 'NOPE-123');
    const b = await post('9876543104', 'ZZ Inactive Code', 'FLX-WR-02');
    if(a.status !== 200 || a.mapped || a.pob || a.typed !== 'NOPE-123') throw new Error('unknown: ' + JSON.stringify(a));
    if(b.status !== 200 || b.mapped || b.pob || b.typed !== 'FLX-WR-02') throw new Error('inactive: ' + JSON.stringify(b));
    return 'NOPE-123 and FLX-WR-02 kept, no partner';
  });

  await t.step('no code at all: a website lead as before', async () => {
    const r = await post('9876543105', 'ZZ No Code', null);
    if(r.status !== 200 || r.mapped || r.pob || r.typed) throw new Error(JSON.stringify(r));
    return 'no partner, no code';
  });
});
