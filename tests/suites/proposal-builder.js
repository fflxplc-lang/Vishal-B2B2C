// Asked 21-12-2026: "monthly income and home loan calculator to proposal". The Proposals page offers the
// Monthly Income and Home Loan calculators itself: pick one, change the inputs, see the figures and save the
// proposal without going to the Calculator page. Asked the same day: "remove this from calculator" — the
// Calculator page no longer shows them.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('Proposals offers a Monthly Income and a Home Loan proposal', async () => {
    await t.eval(() => { window._prop = {}; navigate('proposals'); });
    await t.wait(200);
    const r = await t.eval(() => [...document.querySelectorAll('[data-prop-build]')].map(b => b.dataset.propBuild).join(','));
    if(r !== 'income,homeloan') throw new Error('buttons: ' + r);
    return r;
  });
  await t.step('Monthly Income opens on the Proposals page and works out the figures as you type', async () => {
    await t.eval(() => proposalBuild('income'));
    await t.wait(200);
    const a = await t.eval(() => ({view: currentView, calc: (document.getElementById('propBuilder') || {}).dataset?.calc, out: document.getElementById('calcOut').innerText}));
    if(a.view !== 'proposals' || a.calc !== 'income') throw new Error(JSON.stringify(a).slice(0, 200));
    if(a.out.indexOf('6,167') < 0) throw new Error('POMIS income missing: ' + a.out.slice(0, 300));
    await t.page.click('#calc_income_amount', {clickCount: 3});
    await t.page.keyboard.type('2000000');
    await t.wait(150);
    const out = await t.eval(() => document.getElementById('calcOut').innerText);
    if(out.indexOf('12,333') < 0) throw new Error('not recalculated: ' + out.slice(0, 300));
    return 'POMIS ₹6,167 → ₹12,333 for ₹20 lakh';
  });
  await t.step('Save as Proposal from there keeps the Monthly Income inputs', async () => {
    await t.eval(() => calcState().id = 'sip');               // the Calculator page was last on another tab
    await t.eval(() => document.querySelector('#propBuilder .btn.primary').click());
    await t.wait(200);
    await t.eval(() => { document.getElementById('f_propName').value = 'ZZ Income Prospect'; document.getElementById('f_propTitle').value = 'ZZ income plan'; });
    await t.eval(() => proposalSave());
    await t.wait(600);
    const p = await t.eval(async () => (await sget('proposals', [])).find(x => x.title === 'ZZ income plan'));
    if(!p || p.calc !== 'income' || p.inputs.amount !== '2000000' || p.preparedFor !== 'ZZ Income Prospect') throw new Error(JSON.stringify(p).slice(0, 300));
    const list = await t.eval(() => document.getElementById('content').innerText);
    if(list.indexOf('ZZ Income Prospect') < 0) throw new Error('not listed');
    return 'saved as ' + p.calcLabel;
  });
  await t.step('Home Loan opens there too, and neither is on the Calculator page any more', async () => {
    await t.eval(() => { closeModal(); proposalBuild('homeloan'); });
    await t.wait(200);
    const r = await t.eval(() => ({calc: document.getElementById('propBuilder').dataset.calc, out: document.getElementById('calcOut').innerText}));
    if(r.calc !== 'homeloan' || r.out.indexOf('8 yr 11 mo') < 0) throw new Error(JSON.stringify(r).slice(0, 300));
    await t.eval(() => navigate('calculators'));
    await t.wait(200);
    const tabs = await t.eval(() => document.querySelector('.res-tabs').innerText);
    if(/Monthly Income|Home Loan/.test(tabs)) throw new Error('still on Calculator: ' + tabs);
    await t.eval(() => { calcState().id = 'homeloan'; render(); });
    const shown = await t.eval(() => ({tab: document.querySelector('.res-tab.on').innerText, hl: !!document.getElementById('calc_homeloan_loan')}));
    if(shown.hl || !/SIP/.test(shown.tab)) throw new Error('Calculator page drew the Home Loan: ' + JSON.stringify(shown));
    return 'Home Loan in Proposals; the Calculator page shows the mutual fund calculators only';
  });
});
