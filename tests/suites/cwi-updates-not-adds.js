/* A CLIENT'S REPORT UPDATES THEIR FIGURES — IT DOES NOT ADD TO THEM (16-11-2026).

   A client already has figures on a platform — a scheme typed in by hand
   without its folio and spelt differently, and a platform total typed in
   earlier. Their Current Portfolio report is imported from their page:
   the scheme is recognised and updated, the old total is replaced (the
   preview says so, with a switch to keep it), another platform's holding
   is untouched, and the platform's figures end up exactly the report's. */
const {suite} = require('../lib/harness');
const {xlsx} = require('../lib/xlsx-write');
const fs = require('fs'), os = require('os'), path = require('path');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bosscwu-'));
const FILE = path.join(DIR, 'ZZ_Mehta_Current_Portfolio.xlsx');
fs.writeFileSync(FILE, xlsx('Current Portfolio', [
  ['NAME: ZZ MEHTA RAVI (ZZMEH1234R)', '', '', 'Investment Report as on 16-Nov-2026'],
  ['Scheme Name', 'Folio No', 'Start Date', 'Units', 'Average NAV', 'Inv. Cost', 'Current Value'],
  ['ZZ Small Cap Fund Reg Gr', '7771', '12-01-2026', '614.097', '9.7704', '6000', '6736'],
  ['ZZ Midcap Fund Reg Gr', '9101', '15-09-2025', '260.974', '101.5427', '26500', '27752'],
  ['ZZ Arbitrage Fund Reg Gr', '1751', '11-05-2026', '634.891', '39.3768', '25000', '25753'],
]));

suite(async t => {
  let cid;
  await t.step('a client with a hand-typed scheme and a platform total on Finowise, and a fund on NJ', async () => {
    cid = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ MEHTA RAVI', pan: 'ZZMEH1234R', rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      await maSaveManual(c.id, 'Finowise', 'MF', 'aum', [{security_name: 'ZZ Midcap Fund - Regular Growth', invested: 20000, current_value: 21000}], 'typed in');
      await maSaveManual(c.id, 'Finowise', 'MF', 'aum', [{security_name: 'ZZ Finowise total', invested: 70000, current_value: 79000}], 'typed in');
      await maSaveManual(c.id, 'NJ', 'MF', 'aum', [{security_name: 'ZZ NJ Flexi Cap', invested: 9000, current_value: 10000}], 'typed in');
      return c.id;
    });
    return 'Finowise ₹1,00,000 on file, NJ ₹10,000';
  });

  let prev;
  await t.step('the preview: the hand-typed scheme is recognised and updated, the old total is to be replaced', async () => {
    await t.eval((cid)=>{ cwiOpen(cid); }, cid); await t.wait(150);
    await t.eval(()=>{ document.getElementById('cwiPlatform').value = 'mf-finowise'; cwi.platformId = 'mf-finowise'; document.getElementById('cwiKind').value = 'aum'; cwi.kind = 'aum'; });
    await t.page.setInputFiles('#cwiFile', FILE);
    await t.eval(async ()=>{ await cwiRead(); });
    for(let i = 0; i < 40; i++){ const s = await t.eval(()=>cwi && !cwi.busy ? cwi.step : 'busy'); if(s !== 'busy') break; await t.wait(150); }
    await t.eval(()=>{ if(cwi.needsChoice){ cwi.confirm = true; cwiDraw(); } });   // "yes, it is this client"
    prev = await t.eval(()=>({step: cwi.step, can: cwiCanImport(), rows: cwi.rows.map(r=>({s: r.status, sel: r.sel, n: r.v.security_name})),
      replace: cwi.replace.map(r=>r.security_name), box: (document.getElementById('cwiReplaceBox') || {}).innerText || ''}));
    const mid = prev.rows.find(r=>/Midcap/.test(r.n)) || {};
    if(prev.step !== 'preview' || !prev.can.ok) throw new Error('not ready to import: ' + prev.step + ' ' + JSON.stringify(prev.can));
    if(mid.s !== 'manual' || !mid.sel) throw new Error('the hand-typed scheme was not matched and ticked: ' + JSON.stringify(prev.rows));
    if(prev.rows.filter(r=>r.s === 'new').length !== 2) throw new Error('expected two new schemes: ' + JSON.stringify(prev.rows));
    if(prev.replace.join() !== 'ZZ Finowise total' || !/replace 1 holding/.test(prev.box)) throw new Error('the old total is not offered for replacing: ' + JSON.stringify(prev.replace) + ' ' + prev.box);
    return 'Midcap: matched under its other spelling, ticked; 2 new; "replace 1 holding … ZZ Finowise total"';
  });

  await t.step('imported: Finowise is exactly the report, NJ untouched, nothing erased', async () => {
    const r = await t.eval(async (cid)=>{
      await cwiImport(); await new Promise(z=>setTimeout(z, 400));
      maInvalidate();
      const lines = DB.platformHoldings.filter(h=>h.clientId === cid && !h.deletedAt);
      const fin = lines.filter(h=>/finowise/i.test(h.platform)), nj = lines.filter(h=>/^NJ$/i.test(h.platform));
      return {finInv: fin.reduce((n, h)=>n + Number(h.invested || 0), 0), finCur: fin.reduce((n, h)=>n + Number(h.current || 0), 0),
        nj: nj.reduce((n, h)=>n + Number(h.current || 0), 0),
        rows: maState().holdings.filter(x=>x._c.ck === 'c:' + cid).map(x=>x.security_name),
        kept: maUploads().some(u=>u.clientId === cid && maRowsOf(u).some(x=>x.security_name === 'ZZ Finowise total' && !x.removed)),
        done: (document.getElementById('modalBody') || {}).innerText || ''};
    }, cid);
    if(r.finInv !== 57500 || r.finCur !== 60241) throw new Error('Finowise is ' + r.finInv + ' / ' + r.finCur + ', the report says 57,500 / 60,241: ' + JSON.stringify(r.rows));
    if(r.nj !== 10000) throw new Error('NJ changed: ' + r.nj);
    if(r.rows.some(n=>/Regular Growth|Finowise total/.test(n))) throw new Error('an old figure is still counted: ' + r.rows.join(', '));
    if(!r.kept) throw new Error('the old total was erased rather than superseded');
    if(!/replaced/.test(r.done)) throw new Error('the result does not say what was replaced: ' + r.done);
    return 'Finowise ₹57,500 / ₹60,241 (the report), NJ ₹10,000; the old entries kept on file as earlier versions';
  });

  await t.step('the same file again, for a client whose figures were already added to: it puts them right', async () => {
    const r = await t.eval(async ({cid})=>{
      cwiClose();
      await maSaveManual(cid, 'Finowise', 'MF', 'aum', [{security_name: 'ZZ Stale Finowise figure', invested: 30000, current_value: 39759}], 'typed in');
      return pfPlatformValue(cid);
    }, {cid});
    if(r !== 100000 + 10000) throw new Error('setup: ' + r);
    await t.eval((cid)=>{ cwiOpen(cid); }, cid); await t.wait(150);
    await t.eval(()=>{ document.getElementById('cwiPlatform').value = 'mf-finowise'; cwi.platformId = 'mf-finowise'; document.getElementById('cwiKind').value = 'aum'; cwi.kind = 'aum'; });
    await t.page.setInputFiles('#cwiFile', FILE);
    await t.eval(async ()=>{ await cwiRead(); });
    for(let i = 0; i < 40; i++){ const s = await t.eval(()=>cwi && !cwi.busy ? cwi.step : 'busy'); if(s !== 'busy') break; await t.wait(150); }
    const p = await t.eval(()=>{ if(cwi.needsChoice){ cwi.confirm = true; cwiDraw(); }
      return {dup: !!cwi.dupFile, can: cwiCanImport(), btn: (document.getElementById('cwiImportBtn') || {}).innerText || '', replace: cwi.replace.map(r=>r.security_name)}; });
    if(!p.dup || !p.can.ok || !/Update figures/.test(p.btn) || p.replace.join() !== 'ZZ Stale Finowise figure') throw new Error(JSON.stringify(p));
    const after = await t.eval(async (cid)=>{ await cwiImport(); await new Promise(z=>setTimeout(z, 400)); maInvalidate();
      return DB.platformHoldings.filter(h=>h.clientId === cid && !h.deletedAt && /finowise/i.test(h.platform)).reduce((n, h)=>n + Number(h.current || 0), 0); }, cid);
    if(after !== 60241) throw new Error('Finowise is ' + after + ', the report says 60,241');
    return 'refused as a duplicate import, offered as "' + p.btn + '"; Finowise back to ₹60,241';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
