/* LIVE SIP / LIVE AUM: EXPORT EVERY CLIENT IN THE LIST (08-12-2026).

   Asked for: "give me option to export the whole client with live sip". The Live SIP window (and Live AUM,
   the same drawing) has "⬇ Export (n)": an Excel sheet of every client in the list — not the 500 drawn —
   with Client ID, name, PAN, mobile, e-mail, branch, RM, where it is reported from, products and the
   figure as a number, and a total. It is offered to whoever may export clients (CMS Export, or an admin),
   and recorded in the export history. */
const {suite} = require('../lib/harness');

const SEED = async ()=>{
  ['Asha Menon','Rohit Khanna'].forEach((nm, i)=>{
    if(DB.team.some(x=>x.id === 'USR-D' + i)) return;
    DB.team.push({id:'USR-D' + i, name:nm, email:'d' + i + '@example.com', role:defaultRole(),
      status:'Active', branch: i ? 'Mumbai' : 'Varanasi', documents:[], notes:[],
      perms:{}, adminFlags:{}});
  });
  const today = new Date().toISOString().slice(0, 10);
  for(let i = 0; i < 12; i++){
    const id = 'CMS-DRL' + i;
    if(DB.clients.some(c=>c.id === id)) continue;
    const c = {id, cmsName:'ZZ Drill ' + i, mobile:'98001000' + (10 + i),
      email:'drill' + i + '@example.com', clientCategory:['A','B','C'][i % 3],
      rmName:'USR-D' + (i % 2), branch: i % 2 ? 'Mumbai' : 'Varanasi',
      kycStatus: i % 3 ? 'Validated' : '', createdAt:new Date().toISOString()};
    initState('CMS', c); DB.clients.push(c);
    DB.transactions.push({id:'TXN-DRL' + i, clientId:id, status:'Completed',
      transactionType: i % 4 === 3 ? 'Redemption' : 'Purchase',
      productCategory:['Equity','Debt','Hybrid'][i % 3],
      platform: i % 2 ? 'NJ' : 'Finowise', amount: 100000 * (i + 3), transactionDate: today});
    if(i % 2 === 0) DB.transactions.push({id:'TXN-DRS' + i, clientId:id, status:'Completed',
      transactionType:'SIP', productCategory:'Equity', platform:'NJ',
      amount: 5000 * (i + 1), transactionDate: today});
    DB.businessEntries.push({id:'BIZ-DRL' + i, clientId:id, amount: 50000 * (i + 1),
      transactionType: i % 2 ? 'SIP' : 'Purchase', productCategory:'Equity',
      status: i % 3 === 0 ? 'Completed' : 'Logged', executionDate: today,
      createdAt:new Date().toISOString(), createdBy:currentUser});
  }
  await save('clients'); await save('transactions');
  await save('businessEntries'); await save('team');
  navigate('dashboard');
  return true;
};

suite(async t => {
  await t.home();
  await t.eval(SEED);
  await t.step('Live SIP offers Export, and the sheet holds every client in the list with the figure as a number', async () => {
    const r = await t.eval(async ()=>{
      const real = window.downloadXlsx; let got = null;
      window.downloadXlsx = (sheets, file)=>{ got = {sheets, file}; return 1; };
      const hist = (DB.exportHistory || []).length;
      mdDrill('sip', '', ''); await new Promise(z=>setTimeout(z, 150));
      const btn = document.getElementById('mdDrillExportBtn');
      const listed = window._mdLastDrill.o.rows.length, figure = window._mdLastDrill.o.figure;
      btn.click(); await new Promise(z=>setTimeout(z, 300));
      window.downloadXlsx = real;
      closeModal();
      const rows = got.sheets[0].rows;
      return {btn: btn.textContent.trim(), listed, figure, file: got.file, head: rows[0], n: rows.length, first: rows[1], last: rows[rows.length - 1],
        sum: rows.slice(1, -1).reduce((a, x)=>a + x[9], 0), hist: (DB.exportHistory || []).length - hist};
    });
    if(!/Export \(\d+\)/.test(r.btn)) throw new Error('button: ' + r.btn);
    if(r.head.join('|') !== 'Client ID|Client|PAN|Mobile|Email|Branch|RM|Where it is reported from|Products|Monthly SIP') throw new Error('head: ' + r.head.join('|'));
    if(r.n !== r.listed + 2) throw new Error(r.n + ' rows for ' + r.listed + ' clients');
    if(typeof r.first[9] !== 'number' || !/^\d{10}$/.test(String(r.first[3])) || !/@/.test(r.first[4])) throw new Error('row: ' + JSON.stringify(r.first));
    if(r.last[9] !== r.sum || !/Total/.test(r.last[1])) throw new Error('total: ' + JSON.stringify(r.last) + ' vs ' + r.sum);
    if(!/^Live_SIP_\d{8}\.xlsx$/.test(r.file)) throw new Error('file: ' + r.file);
    if(r.hist !== 1) throw new Error('not in the export history');
    return r.listed + ' clients, total ' + r.sum + ' (the card reads ' + r.figure + '); ' + r.file;
  });
  await t.step('the file really downloads, and Live AUM exports the same way', async () => {
    const [dl] = await Promise.all([t.page.waitForEvent('download', {timeout: 10000}),
      t.eval(async ()=>{ mdDrill('aum', '', ''); await new Promise(z=>setTimeout(z, 150)); document.getElementById('mdDrillExportBtn').click(); })]);
    const name = dl.suggestedFilename(); const path = await dl.path(); const size = require('fs').statSync(path).size;
    await t.eval(()=>closeModal());
    if(!/^Live_AUM_\d{8}\.xlsx$/.test(name) || size < 500) throw new Error(name + ' ' + size);
    return name + ', ' + size + ' bytes';
  });
  await t.step('somebody without Export permission on CMS is not offered it', async () => {
    const r = await t.eval(async ()=>{
      const realCan = window.can, realAdmin = window.isAdmin;
      window.can = (m, a)=> a === 'export' ? false : realCan(m, a); window.isAdmin = ()=>false;
      mdDrill('sip', '', ''); await new Promise(z=>setTimeout(z, 150));
      const has = !!document.getElementById('mdDrillExportBtn');
      closeModal(); window.can = realCan; window.isAdmin = realAdmin;
      return has;
    });
    if(r) throw new Error('offered without permission');
    return 'no Export button';
  });
});
