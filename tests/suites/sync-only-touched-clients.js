/* ONE CLIENT'S IMPORT LEAVES EVERY OTHER CLIENT'S PORTFOLIO ALONE (25-11-2026).
   Reported: importing one client's Motilal Oswal statement asked "This save would permanently
   remove 31 records from platformHoldings at once". The portfolio lines were rebuilt for every
   client from the upload rows this page held, and those whose rows were not in hand came out as
   nothing. Now a client's change rebuilds that client only, missing rows are fetched first, and a
   line is never dropped because its rows were not loaded. Synthetic clients only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const setup = await t.eval(async ()=>{
    /* Every question is answered yes, except the mass-removal guard's — which is counted, and must not come. */
    window._confirms = []; window.confirm = m => { if(/permanently remove/i.test(String(m))){ window._confirms.push(String(m).slice(0, 120)); return false; } return true; };
    const now = new Date().toISOString();
    const mk = (id, name) => { const c = {id, cmsName: name, rmName: currentUser, createdAt: now}; initState('CMS', c); DB.clients.push(c); return c; };
    for(let i = 1; i <= 6; i++) mk('CMS-ZZS' + i, 'ZZ SYNC ' + i);
    await save('clients');
    for(let i = 1; i <= 6; i++) await maSaveManual('CMS-ZZS' + i, 'NJ', 'MF', 'aum', [{security_name: 'ZZ Fund ' + i, invested: 1000 * i, current_value: 1100 * i}], 'seed');
    const lines = () => (DB.platformHoldings || []).filter(h=>h.source === 'multiasset' && /^CMS-ZZS/.test(h.clientId)).map(h=>h.clientId + '|' + h.current).sort();
    window._zzLines = lines;
    return {before: lines()};
  });

  await t.step('six clients, six portfolio lines', async () => {
    if(setup.before.length !== 6) throw new Error(setup.before.join(', '));
    return setup.before.length + ' lines';
  });

  await t.step('with five clients\' upload rows not in hand (and not fetchable), importing client 1 changes client 1 only — nothing asks to remove records', async () => {
    const r = await t.eval(async ()=>{
      const others = maUploads().filter(u=>/^ZZ SYNC [2-6]$/.test(u.clientName) || (maRowsOf(u)[0] || {}).cid && /^CMS-ZZS[2-6]$/.test(maRowsOf(u)[0].cid));
      const keys = new Set(others.map(u=>maRowsKey(u.id)));
      keys.forEach(k=>{ delete DB[k]; });
      const realGet = window.sget;
      window.sget = async (k, d) => keys.has(k) ? d : realGet(k, d);       // the rows cannot be fetched either
      try {
        await maSaveManual('CMS-ZZS1', 'NJ', 'MF', 'aum', [{security_name: 'ZZ Fund 1', invested: 1000, current_value: 5000}], 'updated');
      } finally { window.sget = realGet; }
      return {others: others.length, lines: window._zzLines(), confirms: window._confirms.slice()};
    });
    if(r.others < 5) throw new Error('only ' + r.others + ' other uploads found');
    if(r.confirms.length) throw new Error('asked: ' + r.confirms.join(' | '));
    const want = ['CMS-ZZS1|5000', 'CMS-ZZS2|2200', 'CMS-ZZS3|3300', 'CMS-ZZS4|4400', 'CMS-ZZS5|5500', 'CMS-ZZS6|6600'];
    if(r.lines.join() !== want.join()) throw new Error('lines: ' + r.lines.join(', '));
    return 'client 1 → 5000; clients 2–6 untouched; no removal prompt';
  });

  await t.step('rows missing from this page but on the server are fetched before rebuilding everything', async () => {
    const r = await t.eval(async ()=>{
      maUploads().filter(u=>/^ZZ SYNC [2-6]$/.test(u.clientName)).forEach(u=>{ delete DB[maRowsKey(u.id)]; });
      await maSyncCrm();
      return {lines: window._zzLines(), confirms: window._confirms.slice()};
    });
    if(r.confirms.length || r.lines.length !== 6) throw new Error(JSON.stringify(r));
    return '6 lines kept after a full rebuild';
  });

  await t.step('a real removal still removes: deleting client 3\'s imported data drops only client 3', async () => {
    const r = await t.eval(async ()=>{
      const u = maUploads().find(x=>x.clientName === 'ZZ SYNC 3');
      await maRemoveUpload(u.id);
      return {lines: window._zzLines(), confirms: window._confirms.slice()};
    });
    if(r.lines.some(x=>/^CMS-ZZS3\|/.test(x)) || r.lines.length !== 5) throw new Error(r.lines.join(', '));
    return r.lines.length + ' lines left';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
