/* A CLIENT'S STATEMENT THAT READS NO AMOUNTS DOES NOT GO IN AS ₹0 (17-11-2026).

   A statement giving units and NAV but no current value: the value is worked
   out (units × NAV) and the row says so. One that gives scheme names and
   units and nothing else: every row is held back as "no amount was read" and
   the import refuses, saying what to check — instead of four holdings at ₹0. */
const {suite} = require('../lib/harness');
const {xlsx} = require('../lib/xlsx-write');
const fs = require('fs'), os = require('os'), path = require('path');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bosscwn-'));
const write = (name, rows) => { const p = path.join(DIR, name); fs.writeFileSync(p, xlsx('Holdings', rows)); return p; };
const NAV = write('ZZ_units_nav.xlsx', [['Investor: ZZ Navkar Ravi   PAN: ZZNAV1234N'], ['Scheme Name', 'Folio No', 'Units', 'NAV', 'Avg Cost'],
  ['ZZ Flexi Fund - Growth', 'N-1', '100', '55.5', '40'], ['ZZ Debt Fund - Growth', 'N-2', '200', '12.25', '11']]);
const UNITS = write('ZZ_units_only.xlsx', [['Investor: ZZ Navkar Ravi   PAN: ZZNAV1234N'], ['Scheme Name', 'Folio No', 'Units'],
  ['ZZ Flexi Fund - Growth', 'N-1', '100'], ['ZZ Debt Fund - Growth', 'N-2', '200']]);

suite(async t => {
  let cid;
  await t.step('a client', async () => {
    cid = await t.eval(async ()=>{ const c = {id: uid('CMS'), cmsName: 'ZZ Navkar Ravi', pan: 'ZZNAV1234N', rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c); await save('clients'); return c.id; });
    return cid;
  });
  const read = async file => {
    await t.eval((cid)=>{ cwiOpen(cid); }, cid); await t.wait(150);
    await t.eval(()=>{ document.getElementById('cwiPlatform').value = 'mf-finowise'; cwi.platformId = 'mf-finowise'; document.getElementById('cwiKind').value = 'aum'; cwi.kind = 'aum'; });
    await t.page.setInputFiles('#cwiFile', file);
    await t.eval(async ()=>{ await cwiRead(); });
    for(let i = 0; i < 40; i++){ const s = await t.eval(()=>cwi && !cwi.busy ? cwi.step : 'busy'); if(s !== 'busy') break; await t.wait(150); }
    return t.eval(()=>{ if(cwi.needsChoice){ cwi.confirm = true; } return {rows: cwi.rows.map(r=>({s: r.status, v: r.v.current_value, inv: r.v.invested, note: r.note})), can: cwiCanImport()}; });
  };

  await t.step('units and NAV, no current value: the value is worked out', async () => {
    const r = await read(NAV);
    const a = r.rows[0], b = r.rows[1];
    if(a.v !== 5550 || b.v !== 2450 || a.inv !== 4000 || b.inv !== 2200) throw new Error(JSON.stringify(r.rows));
    if(!r.can.ok) throw new Error('could not import: ' + r.can.why);
    await t.eval(()=>cwiClose());
    return '5,550 and 2,450 (invested 4,000 and 2,200)';
  });

  await t.step('units and nothing else: nothing goes in at ₹0, and it says what to check', async () => {
    const r = await read(UNITS);
    await t.eval(()=>cwiClose());
    if(r.rows.some(x=>x.s !== 'invalid')) throw new Error('a row without an amount would be imported: ' + JSON.stringify(r.rows));
    if(r.can.ok || !/No amounts could be read/.test(r.can.why)) throw new Error('it would import: ' + JSON.stringify(r.can));
    return '"' + r.can.why.slice(0, 80) + '…"';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
