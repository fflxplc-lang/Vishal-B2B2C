/* THE INCENTIVE SHEET READS INSURANCE OFF THE CLIENT RECORD (08-12-2026). Synthetic data only.
   The incentive module came over from the BOSS development repo, where a policy is a record in a list of
   its own (DB.insPolicies). In this BOSS the policy is held on the client (CMS › Insurance Policy:
   insCategory, insLifeType, insPremium, insPremiumFrequency, insCommencementDate). The feed reads both:
   - a client with a policy started this month, owned by the person → one insurance line, annual premium
   - a client whose policy started another month, or with no premium, or another RM's → nothing
   - a client the policy list already covers is not read twice */
const {suite} = require('../lib/harness');

suite(async t => {
  const U = 'USR-INCINS';
  await t.step('a person, and clients holding their policies on the client record', async () => {
    await t.eval(async (U) => {
      const month = incMonthKey(), d = month + '-12', now = new Date().toISOString();
      const other = addInterval(month + '-01', -2, 'Months');
      DB.team = DB.team.filter(x => x.id !== U).concat([{id: U, name: 'ZZ Ins RM', email: 'zzins@example.com', role: defaultRole(),
        status: 'Active', branch: 'Varanasi', incentiveCtc: 360000, incentiveCategory: 'sales', documents: [], notes: [], perms: {}, adminFlags: {}}]);
      DB.clients = DB.clients.filter(c => !String(c.id).startsWith('ZZI-'));
      DB.insPolicies = (DB.insPolicies || []).filter(p => !String(p.id).startsWith('ZZI-'));
      DB.clients.push(
        {id: 'ZZI-C1', cmsName: 'ZZ Term Client', rmName: U, lmsSource: 'Self Acquired', insCategory: 'Life Insurance', insLifeType: 'Term Insurance',
          insPremium: '2500', insPremiumFrequency: 'Monthly', insCommencementDate: d, createdAt: now},
        {id: 'ZZI-C2', cmsName: 'ZZ Old Policy', rmName: U, insCategory: 'Life Insurance', insLifeType: 'Term Insurance',
          insPremium: '9000', insPremiumFrequency: 'Yearly', insCommencementDate: other, createdAt: now},
        {id: 'ZZI-C3', cmsName: 'ZZ No Premium', rmName: U, insCategory: 'Life Insurance', insLifeType: 'Term Insurance', insCommencementDate: d, createdAt: now},
        {id: 'ZZI-C4', cmsName: 'ZZ Someone Else', rmName: 'USR-OTHER', insCategory: 'Life Insurance', insLifeType: 'Term Insurance',
          insPremium: '5000', insPremiumFrequency: 'Monthly', insCommencementDate: d, createdAt: now},
        {id: 'ZZI-C5', cmsName: 'ZZ Listed', rmName: U, insCategory: 'Life Insurance', insLifeType: 'Term Insurance',
          insPremium: '1000', insPremiumFrequency: 'Monthly', insCommencementDate: d, createdAt: now});
      DB.insPolicies.push({id: 'ZZI-P5', clientId: 'ZZI-C5', insCategory: 'Life Insurance', insLifeType: 'Term Insurance',
        insPremium: '1000', insPremiumFrequency: 'Monthly', insCommencementDate: d, createdAt: now});
      DB.hrIncentives = (DB.hrIncentives || []).filter(x => x.userId !== U);
      await incOpenSheet(U, month);
    }, U);
    return '5 clients, 1 listed policy';
  });

  await t.step('only this month\'s policies on this person\'s clients, each once, at the annual premium', async () => {
    const rows = await t.eval((U) => incSheetFor(U, incMonthKey()).insuranceRows.map(r => [r.ref, r.cat, r.sub, r.amount].join('|')), U);
    const want = ['ZZI-C1:ins|Life|Term Plan|30000', 'ZZI-P5|Life|Term Plan|12000'];
    if(rows.slice().sort().join(' ; ') !== want.join(' ; ')) throw new Error(rows.join(' ; ') + '\n want ' + want.join(' ; '));
    return rows.join(' ; ');
  });

  await t.step('clean up', async () => {
    await t.eval(async (U) => {
      DB.clients = DB.clients.filter(c => !String(c.id).startsWith('ZZI-'));
      DB.insPolicies = (DB.insPolicies || []).filter(p => !String(p.id).startsWith('ZZI-'));
      DB.hrIncentives = (DB.hrIncentives || []).filter(x => x.userId !== U);
      DB.team = DB.team.filter(x => x.id !== U);
    }, U);
  });
});
