/* A CLIENT'S PORTFOLIO SHOWS ITS TOTALS ONCE (19-11-2026).
   The Portfolio tab drew the platform figures' cards, then the same totals
   again above the holdings by scheme. One row of cards now; the schemes,
   SIPs and sleeves are all still there. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('one row of totals on the client\'s Portfolio tab; the schemes still listed', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ One Summary', pan: 'ZZONE1234S', rmName: currentUser, createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      await maSaveManual(c.id, 'NJ', 'MF', 'aum', [{security_name: 'ZZ Union Midcap Fund - Gr', invested: 464501, current_value: 600000, quantity: 19130.187}], 'typed in');
      await maSaveManual(c.id, 'NJ', 'MF', 'sip', [{security_name: 'ZZ Union Midcap Fund - Gr', sip_amount: 5000, monthly_amount: 5000, frequency: 'Monthly', status: 'Active', live: true}], 'typed in');
      window._clientTab = 'portfolio'; navigate('cms', c.id); await new Promise(z=>setTimeout(z, 400));
      const tab = [...document.querySelectorAll('#content button, #content .tab')].find(b=>/^Portfolio$/.test(b.textContent.trim())); if(tab) tab.click();
      await new Promise(z=>setTimeout(z, 300));
      const txt = document.getElementById('content').innerText;
      return {cur: (txt.match(/Current value/g) || []).length, sip: (txt.match(/Monthly SIP|SIP registered/g) || []).length,
        platform: /Platform-reported holdings/i.test(txt), scheme: /ZZ Union Midcap Fund/.test(txt), byScheme: /Holdings by scheme/i.test(txt)};
    });
    if(!r.platform || !r.scheme || !r.byScheme || r.sip !== 1 || r.cur > 2) throw new Error(JSON.stringify(r));
    return 'one Current value / SIP card row; Platform-reported holdings and the schemes by name still shown';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
