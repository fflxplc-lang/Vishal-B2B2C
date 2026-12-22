/* RIA AI — "HOW MANY KYC ARE PENDING IN CMS" SAYS THE CMS PAGE'S NUMBER (11-12-2026).

   RIA AI answered "2919 of 3028 clients are pending" while the CMS page
   showed 5,346 clients and "KYC Pending 5,237": RIA AI counted unique
   investors (one person's duplicate records merged), the page counts client
   records. The count RIA AI reads now is the CMS page's own, with the
   unique-investor count beside it, and BOSS's built-in answer (ria-builtin,
   used when the AI provider is down) says both. Synthetic data only. */
const path = require('path');
const {suite} = require('../lib/harness');
const RiaBuiltin = require(path.join(__dirname, '..', '..', 'ria-builtin.js'));

suite(async t => {
  await t.home();
  let x = null;
  await t.step('setup: one ZZ investor filed twice (same PAN), plus a validated ZZ client', async () => {
    x = await t.eval(async () => {
      const now = new Date().toISOString();
      const cl = (name, extra) => { const c = Object.assign({id: uid('CMS'), cmsName: name, branch: 'Pune', createdAt: now, createdBy: currentUser}, extra); initState('CMS', c); DB.clients.push(c); return c; };
      cl('Zzdup Kumar', {pan: 'ZZQPD1111D', mobile: '9800001111'}); cl('Zzdup Kumar', {pan: 'ZZQPD1111D', mobile: '9800001111'}); cl('Zzval Singh', {pan: 'ZZQPV2222V', kycStatus: 'Validated'});
      await save('clients');
      const recs = visibleRecords(DB.clients, CMS_CLIENT_OWNER, c => c.branch);
      return {total: recs.length, pending: recs.filter(c => c.kycStatus !== 'Validated').length, investors: analyticsRecords('clients').length,
        invPending: analyticsRecords('clients').filter(c => c.kycStatus !== 'Validated').length};
    });
    if(x.investors !== x.total - 1) throw new Error('the duplicate was not merged as one investor: ' + JSON.stringify(x));
    return x.total + ' client records, ' + x.investors + ' investors';
  });
  await t.step('the CMS page cards: Total Clients and KYC Pending', async () => {
    const cards = await t.eval(() => { navigate('cms'); return document.getElementById('cmsKpis').innerText.replace(/\s+/g, ' '); });
    if(!new RegExp('Total Clients ' + x.total.toLocaleString('en-IN') + '\\b').test(cards) || !new RegExp('KYC Pending ' + x.pending.toLocaleString('en-IN') + '\\b').test(cards)) throw new Error(cards + ' / ' + JSON.stringify(x));
    return cards.slice(0, 90);
  });
  let sent = null;
  await t.step('"how many kyc are pending in cms": the count RIA AI reads is the CMS page\'s, with unique investors beside it', async () => {
    sent = await t.eval(() => { const c = bossCountIntent('how many kyc are pending in cms'); return c && {reads: [c.read], countSummary: c.summary}; });
    const s = sent && sent.countSummary;
    if(!s || s.matching !== x.pending || s.total !== x.total || sent.reads[0].total !== x.total || !s.basis || !s.investors || s.investors.total !== x.investors || s.investors.matching !== x.invPending) throw new Error(JSON.stringify(sent));
    return s.matching + ' of ' + s.total + ' records; investors ' + s.investors.matching + ' of ' + s.investors.total;
  });
  await t.step('BOSS\'s built-in answer says the CMS count first and the investors beside it, in English and Hinglish', async () => {
    const say = q => RiaBuiltin.chat([{role: 'user', content: '<data>\n' + JSON.stringify(sent) + '\n</data>\n\nQuestion: ' + q}]);
    const a = say('how many kyc are pending in cms'), b = say('CMS mein kitne KYC pending hain');
    if(!a.startsWith('**' + x.pending + ' of ' + x.total + ' clients** are pending') || !/Counted as on the CMS page/.test(a) || !a.includes('**' + x.invPending + ' of ' + x.investors + '** pending')) throw new Error(a);
    if(!b.startsWith('**' + x.total + ' mein se ' + x.pending + ' clients**') || !b.includes('**' + x.investors + ' mein se ' + x.invPending + '** pending')) throw new Error(b);
    return a.split('\n').slice(0, 3).join(' ¶ ');
  });
});
