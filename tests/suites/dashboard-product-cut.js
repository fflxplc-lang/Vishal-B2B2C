/* DASHBOARD: PRODUCT MEANS MUTUAL FUND, STOCKS, PMS… (21-11-2026).
   Live AUM, Live SIP and Number of Clients cut Product by what the client
   holds — Mutual Fund, Stocks, PMS, AIF, Bonds — from the platform files and
   the ledger. Equity / Debt / Hybrid is the new Asset class cut. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('holdings in MF, Stocks and PMS show under those products; Asset class keeps Equity / Debt', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Product Cut', pan: 'ZZPRC1234P', rmName: currentUser, createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      await maSaveManual(c.id, 'NJ', 'MF', 'aum', [{security_name: 'ZZ Equity Fund', invested: 90000, current_value: 100000, asset_class: 'Equity'}], 'typed in');
      await maSaveManual(c.id, 'Motilal Oswal', 'Stocks', 'aum', [{security_name: 'ZZ Stock Ltd', invested: 40000, current_value: 50000}], 'typed in');
      await maSaveManual(c.id, 'Ametra', 'PMS', 'aum', [{security_name: 'ZZ PMS Strategy', invested: 20000, current_value: 25000}], 'typed in');
      const mine = mdBookRows().filter(x=>x.clientId === c.id && x.aum);
      const by = {}; mine.forEach(x=>{ by[x.product] = (by[x.product] || 0) + x.aum; });
      navigate('dashboard'); await new Promise(z=>setTimeout(z, 300));
      const pills = [...document.querySelectorAll('.md-pills')][0];
      return {by, pills: pills ? [...pills.querySelectorAll('.md-pill')].map(b=>b.textContent.trim()) : [], assets: Array.from(new Set(mine.map(x=>x.asset)))};
    });
    const bad = [];
    if(Math.round(r.by['Mutual Fund'] || 0) !== 100000 || Math.round(r.by['Stocks'] || 0) !== 50000 || Math.round(r.by['PMS'] || 0) !== 25000) bad.push(JSON.stringify(r.by));
    if(r.pills.slice(0, 2).join() !== 'Product,Asset class') bad.push('pills ' + r.pills);
    if(r.assets.some(a=>/Mutual|Stocks|PMS/.test(a))) bad.push('asset ' + r.assets);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'Mutual Fund ₹1,00,000 · Stocks ₹50,000 · PMS ₹25,000; pills: ' + r.pills.join(', ');
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
