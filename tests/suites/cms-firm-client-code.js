/* CMS: THE FIRM'S OWN CLIENT CODE IN THE CLIENT ID COLUMN (07-12-2026).
   A client with a UCC No. (the firm's code, loaded in bulk through CMS ›
   Import) shows it in the list's Client ID column, BOSS's record number
   under it, and the column's filter box finds it. Made-up client. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('CMS shows the firm code', async () => {
    const r = await t.eval(async ()=>{
      const now = new Date().toISOString();
      DB.clients.push({id: uid('CMS'), cmsName: 'ZZ Code Client', uccNo: 'FLX000123', rmName: currentUser, createdAt: now});
      await save('clients'); navigate('cms'); await new Promise(z=>setTimeout(z, 250));
      colfSet('CMS', 'id', 'FLX000123'); await new Promise(z=>setTimeout(z, 150));
      const row = [...document.querySelectorAll('#cmsTable tbody tr')].find(tr=>/ZZ Code Client/.test(tr.textContent));
      return row ? row.children[2].textContent.replace(/\s+/g, ' ').trim() : null;
    });
    if(!r || !/^FLX000123\s*CMS-/.test(r)) throw new Error(String(r));
    return r;
  });
});
