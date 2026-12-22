// "I am not able to delete any imported file, such as the CMS import and so on" (15-12-2026). The Bulk Import
// page's Import History had no Delete at all; Setup › Import's had one only on lines with an id, and a platform
// file import (kept as upload versions, no undo record) could only lose its line, never its files.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('setup: a platform file import, a SIP report import and an old line without an id', async () => {
    await t.eval(async ()=>{
      const now = new Date().toISOString();
      const up = {id: 'MAU-ZZD1', seq: 9001, uploadType: 'platform', clientName: '', clientId: '', platform: 'ZZ Platform', product: 'MF', kind: 'aum', version: 1,
        snapshotDate: now.slice(0, 10), batchId: 'MAB-ZZD1', file: 'zz_aum.xlsx', rowsCount: 1, hasFile: false, at: now, by: currentUser};
      DB[maRowsKey(up.id)] = [{client_name: 'ZZ Someone', scheme_name: 'ZZ Fund', current_value: 1000}];
      await sset(maRowsKey(up.id), DB[maRowsKey(up.id)]);
      DB.assetUploads = (DB.assetUploads || []).concat([up]); await save('assetUploads');
      DB.systematicUploads = (DB.systematicUploads || []).concat([{id: 'SPU-ZZD1', kind: 'stp', platform: 'ZZ Platform', file: 'zz_stp.xlsx', at: now, by: currentUser, rows: [], version: 1}]);
      await save('systematicUploads');
      DB.importHistory.push({module: 'Clients (CMS)', file: 'ZZ old.xlsx', total: 3, imported: 3, skipped: 0, date: '2026-11-06T10:00:00.000Z'});
      DB.importHistory.push({id: 'IMH-ZZD1', module: 'Platform files · Platform Wise', file: 'zz_aum.xlsx', total: 1, imported: 1, skipped: 0, date: now, by: currentUser, batchId: 'MAB-ZZD1'});
      DB.importHistory.push({id: 'IMH-ZZD2', module: 'STP · ZZ Platform · Platform Wise', file: 'zz_stp.xlsx', total: 0, imported: 0, skipped: 0, date: now, by: currentUser, spUploadId: 'SPU-ZZD1'});
      await save('importHistory');
      /* as a page opened after the server has given the old line its id */
      DB.importHistory = await sget('importHistory', null);
    });
  });
  await t.step('Bulk Import lists a Delete on every line', async () => {
    const r = await t.eval(async ()=>{ navigate('import'); await new Promise(z=>setTimeout(z, 300));
      const rows = [...document.querySelectorAll('#impHistTable tbody tr')];
      return {rows: rows.length, withDelete: rows.filter(tr=>[...tr.querySelectorAll('button')].some(b=>/Delete/.test(b.textContent))).length, n: DB.importHistory.length}; });
    if(!r.rows || r.withDelete !== r.rows || r.rows !== r.n) throw new Error(JSON.stringify(r));
  });
  await t.step('deleting a platform file import removes its upload and its rows', async () => {
    const r = await t.eval(async ()=>{
      window.alert = () => {};
      askDeleteImport('IMH-ZZD1'); await new Promise(z=>setTimeout(z, 150));
      const listed = (document.getElementById('impDelUploads') || {}).textContent || '';
      if(!document.getElementById('impDelGo')) return {listed, nobutton: true};
      await deleteImport('IMH-ZZD1');
      const ups = await sget('assetUploads', null) || [];
      const rows = await sget(maRowsKey('MAU-ZZD1'), null);
      const hist = await sget('importHistory', null) || [];
      return {listed, up: ups.some(u=>u.id === 'MAU-ZZD1'), rows: Array.isArray(rows) ? rows.length : rows, line: hist.some(h=>h.id === 'IMH-ZZD1')};
    });
    if(!/zz_aum\.xlsx/.test(r.listed)) throw new Error('dialog: ' + r.listed);
    if(r.up || (r.rows && r.rows.length) || r.line) throw new Error(JSON.stringify(r));
  });
  await t.step('deleting a SIP / STP report import removes that upload', async () => {
    const r = await t.eval(async ()=>{
      askDeleteImport('IMH-ZZD2'); await new Promise(z=>setTimeout(z, 150));
      if(!document.getElementById('impDelGo')) return {nobutton: true};
      await deleteImport('IMH-ZZD2');
      const sp = (await sget('systematicUploads', null) || []).find(u=>u.id === 'SPU-ZZD1') || {};
      return {deleted: !!sp.deletedAt, line: (await sget('importHistory', null) || []).some(h=>h.id === 'IMH-ZZD2')};
    });
    if(!r.deleted || r.line) throw new Error(JSON.stringify(r));
  });
  await t.step('the old line was given an id by the server', async () => {
    const r = await t.eval(()=>DB.importHistory.filter(h=>h && h.file === 'ZZ old.xlsx').map(h=>h.id));
    if(r.length !== 1 || !/^IMH-[0-9a-f]{12}$/.test(r[0])) throw new Error(JSON.stringify(r));
  });
  await t.step('an old line without an id can be removed', async () => {
    const r = await t.eval(async ()=>{
      const i = DB.importHistory.findIndex(h=>h && h.file === 'ZZ old.xlsx');
      await impHistDeleteAt(i); await new Promise(z=>setTimeout(z, 150));
      const btn = [...document.querySelectorAll('#overlay button, .modal button')].find(b=>/Remove the line only/.test(b.textContent));
      if(btn) btn.click(); await new Promise(z=>setTimeout(z, 800));
      return {btn: !!btn, still: (await sget('importHistory', null) || []).some(h=>h && h.file === 'ZZ old.xlsx')};
    });
    if(!r.btn || r.still) throw new Error(JSON.stringify(r));
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); });
});
