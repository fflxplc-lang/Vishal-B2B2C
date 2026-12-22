// Reported (18-12-2026): a client's Transactions tab showed "Investment · Purchase ₹10,00,000 · Initiated" —
// the amount of their bank mandate. Mandate Approved used to make a transaction with amount = mandateAmount;
// a mandate amount is a debit limit, not an investment. Now Mandate Approved raises what the client actually
// approved (one transaction per priced line, as "Raise these" does), and with nothing approved it makes none.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const approve = (name, withSheet) => t.eval(async a => {
    window.confirm = () => true; window.alert = () => {};
    const c = {id: uid('CMS'), cmsName: a.name, email: 'zz.' + Date.now() + '@example.com', rmName: currentUser, createdAt: new Date().toISOString()};
    initState('CMS', c); c.cmsStage = 'mandateStatus'; c.mandateType = 'E-Mandate'; c.mandateRegistration = 'Registered';
    c.mandateId = 'ZZMANDATE9'; c.mandateAmount = '1000000';
    c.blueprintHistory = [{state: 'mandateStatus', at: new Date(Date.now() - 60000).toISOString(), by: currentUser}];
    DB.clients.push(c); await save('clients');
    if(a.withSheet){
      DB.recommendations.push({id: uid('REC'), clientId: c.id, status: 'Client Accepted', clientDecision: 'Approved', productCategory: 'Mutual Fund', investmentMode: 'SIP', allocType: 'Purchase',
        schemes: [Object.assign(newAllocSchemeLine({productCategory: 'Mutual Fund'}), {schemeName: 'ZZ Flexi Cap Fund', amount: '15000', transactionType: 'Purchase', mode: 'SIP'}),
                  Object.assign(newAllocSchemeLine({productCategory: 'Mutual Fund'}), {schemeName: 'ZZ Mid Cap Fund', amount: '20000', transactionType: 'Purchase', mode: 'SIP'})],
        createdAt: new Date().toISOString(), createdBy: currentUser});
      await save('recommendations');
    }
    const tr = getBlueprint('CMS').transitions.find(x=>x.id === 'mandateApproved');
    await doTransition('CMS', c.id, tr.id, {auto: true});
    await new Promise(z=>setTimeout(z, 500));
    const srv = ((await sget('transactions')) || []).filter(x=>x.clientId === c.id && !x.deletedAt);
    return {stage: DB.clients.find(x=>x.id === c.id).cmsStage, txns: srv.map(x=>({amt: x.amount, src: x.sourceModule, st: x.status}))};
  }, {name, withSheet});
  await t.step('1. no approved allocation: no transaction is made up from the mandate amount', async () => {
    const r = await approve('ZZ Mandate Only', false);
    if(r.stage !== 'initiateTransaction') throw new Error('stage: ' + JSON.stringify(r));
    if(r.txns.length) throw new Error('made: ' + JSON.stringify(r.txns));
  });
  await t.step('2. an approved allocation: its lines are raised with their own amounts, never the mandate', async () => {
    const r = await approve('ZZ Mandate With Plan', true);
    const amts = r.txns.map(x=>x.amt).sort().join(',');
    if(r.stage !== 'initiateTransaction' || amts !== '15000,20000' || r.txns.some(x=>x.src !== 'Asset Allocation')) throw new Error(JSON.stringify(r));
    if(r.txns.some(x=>x.amt === '1000000')) throw new Error('mandate amount used: ' + JSON.stringify(r));
  });
});
