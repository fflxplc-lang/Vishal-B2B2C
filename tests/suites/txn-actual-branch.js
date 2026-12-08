/* TRANSACTION TRACKER: ACTUAL LUMPSUM, ACTUAL SIP, AND THE BRANCH / TEAM FILTER (07-12-2026, Changes_B2C_07-12 §5).
   Synthetic data only.
   - two cards: Actual Lumpsum and Actual SIP — the money whose units are allotted (Unit Allotted or Goal
     Mapped), a SIP counted by its monthly amount; not-started and placed transactions are not "actual"
   - branch tabs with counts (All · each branch) and a Team list, the same control the other modules carry;
     they narrow the cards and the board together. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;

  await t.step('two clients in two branches, with RMs, and transactions at every stage', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const b = DB.config.branches || [];
      if(b.length < 2){ DB.config.branches = ['Varanasi', 'Mumbai']; await save('config'); }
      const [b1, b2] = DB.config.branches;
      const rmA = {id: uid('USR'), name: 'ZZTxn RM A', role: 'Executive', status: 'Active', scope: 'own', branch: b1, perms: {}, adminFlags: {}, createdAt: now};
      const rmB = {id: uid('USR'), name: 'ZZTxn RM B', role: 'Executive', status: 'Active', scope: 'own', branch: b2, perms: {}, adminFlags: {}, createdAt: now};
      DB.team.push(rmA, rmB); await save('team');
      const cl = (name, rm, branch)=>{ const c = {id: uid('CMS'), cmsName: name, rmName: rm, branch, createdAt: now, createdBy: rm}; initState('CMS', c); DB.clients.push(c); return c.id; };
      const cA = cl('ZZTxn Client A', rmA.id, b1), cB = cl('ZZTxn Client B', rmB.id, b2);
      await save('clients');
      const tx = (clientId, type, amount, o)=>Object.assign({id: uid('TXN'), clientId, transactionType: type, productCategory: 'Mutual Fund', amount, createdAt: now, createdBy: currentUser}, o || {});
      DB.transactions = (DB.transactions || []).filter(x=>!/^ZZTxn/.test(clientName(x.clientId) || '')).concat([
        tx(cA, 'Purchase', 100000, {placedAt: now, allottedAt: now}),                 // actual lumpsum, branch 1
        tx(cA, 'SIP', 5000, {placedAt: now, allottedAt: now, goalId: 'G-ZZ'}),        // actual SIP (goal mapped), branch 1
        tx(cA, 'Purchase', 777777, {placedAt: now}),                                   // placed only — not actual
        tx(cB, 'Purchase', 250000, {placedAt: now, allottedAt: now}),                 // actual lumpsum, branch 2
        tx(cB, 'SIP', 3000, {}),                                                       // not started — not actual
        tx(cB, 'SIP', 2000, {placedAt: now, allottedAt: now}),                        // actual SIP, branch 2
      ]);
      await save('transactions');
      return {b1, b2, rmA: rmA.id, rmB: rmB.id};
    });
    return ids.b1 + ' and ' + ids.b2;
  });

  const read = () => t.eval(()=>{
    const k = id => { const e = document.getElementById(id); return e ? e.innerText.replace(/\s+/g, ' ') : ''; };
    const board = document.getElementById('txnBoard');
    return {lump: k('txnActualLump'), sip: k('txnActualSip'), tabs: [...document.querySelectorAll('.branch-tab')].map(b=>b.innerText.replace(/\s+/g, ' ').trim()),
      team: !!document.querySelector('.branch-team'), board: board ? board.innerText : ''};
  });
  const num = s => Number((String(s).match(/₹\s?([\d,]+)/) || [])[1].replace(/,/g, ''));

  await t.step('the cards: Actual Lumpsum ₹3,50,000 (2) and Actual SIP ₹7,000/mo (2) — placed and not-started left out', async () => {
    await t.eval(async ()=>{ window._txnBranch = ''; window._txnTeam = ''; navigate('transactions'); await new Promise(z=>setTimeout(z, 300)); });
    const r = await read();
    if(!r.lump || !r.sip) throw new Error('no cards');
    // other suites' records may exist; count only what this suite added by filtering to its RMs below — here, at least ours
    if(num(r.lump) < 350000 || num(r.sip) < 7000) throw new Error(r.lump + ' | ' + r.sip);
    if(!/Actual Lumpsum/.test(r.lump) || !/Actual SIP/.test(r.sip) || !/\/mo/.test(r.sip)) throw new Error(r.lump + ' | ' + r.sip);
    return r.lump + ' · ' + r.sip;
  });

  await t.step('the branch tabs (All and each branch, with counts) and the Team list are there', async () => {
    const r = await read();
    if(!/^All \d+/.test(r.tabs[0]) || !r.tabs.some(x=>x.startsWith(ids.b1 + ' ')) || !r.tabs.some(x=>x.startsWith(ids.b2 + ' ')) || !r.team) throw new Error(JSON.stringify(r.tabs) + ' team ' + r.team);
    return r.tabs.join(' · ');
  });

  await t.step('Team member: RM A → ₹1,00,000 lumpsum and ₹5,000/mo SIP; RM B → ₹2,50,000 and ₹2,000/mo; the board follows', async () => {
    const a = await t.eval(async (id)=>{ window._txnTeam = id; render(); await new Promise(z=>setTimeout(z, 200)); }, ids.rmA).then(read);
    const b = await t.eval(async (id)=>{ window._txnTeam = id; render(); await new Promise(z=>setTimeout(z, 200)); }, ids.rmB).then(read);
    if(num(a.lump) !== 100000 || num(a.sip) !== 5000 || !/ZZTxn Client A/.test(a.board) || /ZZTxn Client B/.test(a.board)) throw new Error('A: ' + a.lump + ' | ' + a.sip);
    if(num(b.lump) !== 250000 || num(b.sip) !== 2000 || !/ZZTxn Client B/.test(b.board) || /ZZTxn Client A/.test(b.board)) throw new Error('B: ' + b.lump + ' | ' + b.sip);
    return 'A ' + a.lump + ' / ' + a.sip + ' · B ' + b.lump + ' / ' + b.sip;
  });

  await t.step('Branch: the second branch with RM B shows only Client B; with RM A it shows nothing of ours', async () => {
    const r = await t.eval(async (ids)=>{ window._txnBranch = ids.b2; window._txnTeam = ids.rmB; render(); await new Promise(z=>setTimeout(z, 200)); }, ids).then(read);
    if(num(r.lump) !== 250000 || !/ZZTxn Client B/.test(r.board) || /ZZTxn Client A/.test(r.board)) throw new Error(r.lump + ' ' + r.board.slice(0, 200));
    const e = await t.eval(async (ids)=>{ window._txnBranch = ids.b2; window._txnTeam = ids.rmA; render(); await new Promise(z=>setTimeout(z, 200)); }, ids).then(read);
    if(num(e.lump) !== 0 || /ZZTxn Client/.test(e.board)) throw new Error('RM A in branch 2: ' + e.lump);
    await t.eval(()=>{ window._txnBranch = ''; window._txnTeam = ''; });
    return 'branch 2 + RM B: ' + r.lump + ' · branch 2 + RM A: ' + e.lump;
  });
});
