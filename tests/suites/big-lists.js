/* BIG LISTS DRAW ONE PAGE, AND STILL WORK ON EVERY RECORD (01-12-2026).

   LMS, CMS, RMS, DST, Calls, Meetings, Business, Recommendations, Tickets,
   the Recycle Bin, Projects, the Portfolio book and the Transactions list
   build only the 15 rows of the page they show (pagination.js pgSlice); the
   Transactions board draws 40 cards a column with "Show more". Checked here
   with synthetic data:
   · only 15 rows are built, and the pager counts the whole list and turns pages;
   · a search finds a record that is not on the first page (CMS, Business, Meetings, Transactions);
   · select all takes every record the filters leave, not only the 15 drawn;
   · the board column says how many it holds and shows more on request. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('a book bigger than a page in several modules', async () => {
    return await t.eval(async ()=>{
      const now = new Date().toISOString();
      const cl = [];
      for(let i = 0; i < 40; i++){ const c = {id: 'ZBL-C' + String(i).padStart(3, '0'), cmsName: 'ZZ Big Client ' + String(i).padStart(3, '0'), rmName: currentUser, branch: 'Mumbai', createdAt: now}; initState('CMS', c); cl.push(c); }
      DB.clients = DB.clients.concat(cl); await save('clients');
      DB.businessEntries = (DB.businessEntries || []).concat(cl.map((c, i)=>({id: 'ZBL-B' + i, clientId: c.id, dbtType: 'Fresh', productCategory: 'Mutual Fund', platform: 'NJ', amount: 1000 + i,
        remarks: i === 3 ? 'ZZ needle remark' : '', createdBy: currentUser, createdAt: now})));
      await save('businessEntries');
      DB.meetings = (DB.meetings || []).concat(cl.map((c, i)=>({id: 'ZBL-M' + i, subject: i === 2 ? 'ZZ needle meeting' : 'ZZ meeting ' + i, clientId: c.id, meetingType: 'Client Meeting',
        scheduledDate: '2026-12-' + String(1 + (i % 27)).padStart(2, '0'), assignTo: currentUser, status: 'Scheduled', createdAt: now})));
      await save('meetings');
      DB.transactions = (DB.transactions || []).concat(Array.from({length: 60}, (_, i)=>({id: 'ZBL-T' + i, clientId: cl[i % 40].id, product: 'Mutual Fund', transactionType: 'Purchase',
        amount: 500 + i, status: 'Pending', createdBy: currentUser, createdAt: now})));
      await save('transactions');
      return 'clients 40, business 40, meetings 40, transactions 60';
    });
  });

  await t.step('CMS builds 15 rows; the pager counts every client and turns the page', async () => {
    const r = await t.eval(async ()=>{
      window._cmsSearch = 'ZZ Big Client'; navigate('cms'); await new Promise(z=>setTimeout(z, 300));
      const rows = document.querySelectorAll('#cmsTable tbody tr').length;
      const info = (document.querySelector('.pg-bar .pg-info') || {}).textContent || '';
      document.querySelector('.pg-bar .pg-next').click(); await new Promise(z=>setTimeout(z, 300));
      const p2 = [...document.querySelectorAll('#cmsTable tbody tr td:nth-child(2)')].map(td=>td.textContent.trim());
      const info2 = (document.querySelector('.pg-bar .pg-info') || {}).textContent || '';
      return {rows, info, p2: p2.slice(0, 2), info2, hidden: document.querySelectorAll('#cmsTable tr.pg-hide').length};
    });
    if(r.rows !== 15 || r.hidden !== 0) throw new Error('rows built: ' + JSON.stringify(r));
    if(!/1–15 of 40/.test(r.info) || !/16–30 of 40/.test(r.info2)) throw new Error('pager: ' + JSON.stringify(r));
    return r.info.replace(/\s+/g, ' ') + ' → ' + r.info2.replace(/\s+/g, ' ');
  });

  await t.step('select all on CMS takes all 40 filtered clients, not only the 15 drawn', async () => {
    const n = await t.eval(async ()=>{
      bulkSelection.CMS = new Set();
      document.querySelector('#cmsTable thead input[type="checkbox"]').click(); await new Promise(z=>setTimeout(z, 300));
      const k = [...bulkSelection.CMS].filter(id=>/^ZBL-C/.test(id)).length;
      bulkSelection.CMS.clear(); window._cmsSearch = ''; return k;
    });
    if(n !== 40) throw new Error('select all took ' + n);
    return '40 selected';
  });

  await t.step('a search finds what is not on the first page: Business, Meetings, Transactions', async () => {
    const r = await t.eval(async ()=>{
      const type = async (sel, q)=>{ const box = document.querySelector(sel); box.value = q; box.dispatchEvent(new Event('input', {bubbles: true})); await new Promise(z=>setTimeout(z, 300)); };
      navigate('business'); await new Promise(z=>setTimeout(z, 300));
      await type('#content input.search', 'needle remark');
      const biz = [...document.querySelectorAll('#bizTable tbody tr')].map(tr=>tr.textContent).filter(x=>/ZZ needle remark|ZZ Big Client 003/.test(x)).length;
      const bizRows = document.querySelectorAll('#bizTable tbody tr').length;
      window._bizQ = '';
      navigate('meetings'); await new Promise(z=>setTimeout(z, 300));
      await type('#content input.search', 'needle meeting');
      const mtg = [...document.querySelectorAll('#meetingTable tbody tr')].map(tr=>tr.textContent);
      window._mtgQ = '';
      navigate('transactions'); await new Promise(z=>setTimeout(z, 300));
      await type('#content input.search', 'ZBL-T59');
      const txn = document.querySelectorAll('#txnBoard .txn-card, #txnTable tbody tr').length;
      window._txnQ = '';
      return {biz, bizRows, mtg: mtg.length + ':' + mtg.some(x=>/ZZ needle meeting/.test(x)), txn};
    });
    if(r.biz !== 1 || r.bizRows !== 1) throw new Error('business: ' + JSON.stringify(r));
    if(r.mtg !== '1:true') throw new Error('meetings: ' + JSON.stringify(r));
    if(r.txn !== 1) throw new Error('transactions: ' + JSON.stringify(r));
    return 'business 1, meetings 1, transactions 1';
  });

  await t.step('the Transactions board shows 40 cards a column, counts all, and shows more on request', async () => {
    const r = await t.eval(async ()=>{
      navigate('transactions'); await new Promise(z=>setTimeout(z, 300));
      if(typeof setTxnView === 'function' && txnView !== 'board') await setTxnView('board');
      const col = [...document.querySelectorAll('#txnBoard .txn-col')].find(c=>c.querySelectorAll('.txn-card').length >= 40);
      if(!col) return {err: 'no full column'};
      const count = Number(col.querySelector('[data-card-count]').textContent);
      const shown = col.querySelectorAll('.txn-card').length;
      const more = col.querySelector('.txn-more');
      const label = more ? more.textContent.trim() : '';
      if(more) more.click(); await new Promise(z=>setTimeout(z, 300));
      const col2 = document.querySelector(`#txnBoard .txn-col[data-col="${col.getAttribute('data-col')}"]`);
      return {count, shown, label, after: col2.querySelectorAll('.txn-card').length};
    });
    if(r.err) throw new Error(r.err);
    if(r.shown !== 40 || r.count <= 40 || !/Show \d+ more/.test(r.label) || r.after !== Math.min(r.count, 140)) throw new Error(JSON.stringify(r));
    return r.count + ' in the column, 40 drawn, then ' + r.after + ' after Show more';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
