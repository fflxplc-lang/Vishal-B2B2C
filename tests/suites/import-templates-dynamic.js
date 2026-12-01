/* DYNAMIC IMPORT TEMPLATES (26-11-2026).
   Setup › Platform Import Mapping › Import templates: a new category and platform are created with
   a sample, the columns are recognised and mapped, and files of that layout then import by
   themselves — validated, summarised, versioned, switchable. No code per template. Synthetic data. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.eval(async ()=>{
    window.confirm = () => true; window._alerts = []; window.alert = m => window._alerts.push(String(m));
    window._zzBook = (rows, name) => new File([xlsxWrite([{name: 'Statement', rows}])], name || 'zz.xlsx');
    const now = new Date().toISOString();
    for(const [id, nm, pan] of [['CMS-ZZT1', 'ZZ TPL ONE', 'ZZTPZ1111A'], ['CMS-ZZT2', 'ZZ TPL TWO', 'ZZTPZ2222B']]){ const c = {id, cmsName: nm, pan, rmName: currentUser, createdAt: now}; initState('CMS', c); DB.clients.push(c); }
    await save('clients');
  });

  await t.step('Setup shows the Import templates section, with categories and platforms', async () => {
    const r = await t.eval(async ()=>{
      window._impMapSection = 'templates'; navigate('settings', 'importmaps'); await new Promise(z=>setTimeout(z, 300));
      return {tab: [...document.querySelectorAll('.tab')].some(x=>/Import templates/.test(x.textContent)), table: !!document.getElementById('itTable'),
        cat: !!document.querySelector('#itCatalogue tr[data-cat="MF"]'), smart: !!document.getElementById('itSmart'), btn: !!document.getElementById('itNewBtn')};
    });
    if(!r.tab || !r.table || !r.cat || !r.smart || !r.btn) throw new Error(JSON.stringify(r));
    return 'templates table, Import a file, categories and platforms';
  });

  await t.step('a new template: new category + new platform; the sample\'s heading row, kinds and mapping are recognised', async () => {
    const r = await t.eval(async ()=>{
      itOpenEditor();
      const E = window._itEd;
      E.name = 'ZZ Gold House statement'; E.description = 'Gold bonds held at ZZ Gold House'; E.product = '__new'; E.newCategory = 'ZZ Gold Desk'; E.newPlatform = 'ZZ Gold House'; E.mode = 'both'; E.kind = 'aum';
      const sample = window._zzBook([['ZZ Gold House — Holding Statement'], ['As on 25-11-2026'], [],
        ['Investor Name', 'PAN No', 'Bond Series', 'Folio No', 'Units', 'Cost Value', 'Market Value', 'Valuation Date', 'Branch'],
        ['Sample Person', 'ABCDE1234F', 'SGB 2026 Series I', 'F-1', 10, 50000, 62000, '25-11-2026', 'Pune'],
        ['Another Person', 'ABCDE1235G', 'SGB 2027 Series II', 'F-2', 5, 25000, 31000, '25-11-2026', 'Delhi']], 'sample.xlsx');
      await itLoadSample(sample);
      const cols = window._itEd.columns.map(c=>c.header + ':' + c.type + ':' + c.field);
      const headerRow = window._itEd.headerRow;
      const rowsShown = document.querySelectorAll('#itCols tbody tr').length;
      /* the user corrects one guess: Bond Series is the scheme */
      const i = window._itEd.columns.findIndex(c=>c.header === 'Bond Series');
      itSetMap(i, 'security_name');
      await itSave();
      const tpl = itTemplates().find(x=>x.name === 'ZZ Gold House statement');
      const plat = maPlatforms().find(p=>p.name === 'ZZ Gold House');
      return {cols, headerRow, rowsShown, tpl: tpl && {product: tpl.product, platform: tpl.platform, v: tpl.current, req: itCurrent(tpl).required, rowsKept: JSON.stringify(tpl).indexOf('Sample Person') >= 0},
        plat: plat && plat.product, label: MA_PRODUCT_LABEL[tpl && tpl.product], inProducts: MA_PRODUCTS.indexOf(tpl && tpl.product) >= 0, errs: window._alerts.slice()};
    });
    if(r.headerRow !== 3) throw new Error('heading row ' + r.headerRow);
    const want = ['Investor Name:text:client_name', 'PAN No:pan:pan', 'Folio No:text:identifier', 'Units:number:quantity', 'Cost Value:number:invested', 'Market Value:number:current_value', 'Valuation Date:date:as_of'];
    const miss = want.filter(w=>r.cols.indexOf(w) < 0);
    if(miss.length) throw new Error('not recognised: ' + miss.join(', ') + ' — got ' + r.cols.join(' | '));
    if(!r.tpl || r.tpl.product !== 'ZZGoldDesk' || r.tpl.platform !== 'ZZ Gold House' || r.tpl.v !== 1) throw new Error(JSON.stringify(r));
    if(r.tpl.req.slice().sort().join() !== 'current_value,security_name') throw new Error('required: ' + r.tpl.req.join());
    if(r.tpl.rowsKept) throw new Error('the sample\'s rows were stored');
    if(r.plat !== 'ZZGoldDesk' || r.label !== 'ZZ Gold Desk' || !r.inProducts) throw new Error('category/platform: ' + JSON.stringify(r));
    return 'headings on row 4 · ' + want.length + ' columns recognised · category ZZ Gold Desk, platform ZZ Gold House, v1 · sample rows not kept';
  });

  const FILE = [['ZZ Gold House — Holding Statement'], ['Report date: 26-11-2026'],
    ['Branch', 'Market Value', 'Investor Name', 'Bond Series', 'Folio No', 'PAN No', 'Units', 'Cost Value', 'Valuation Date'],
    ['Pune', 62000, 'ZZ TPL ONE', 'SGB 2026 Series I', 'F-1', 'ZZTPZ1111A', 10, 50000, '26-11-2026'],
    ['Pune', 31000, 'ZZ TPL ONE', 'SGB 2027 Series II', 'F-2', 'ZZTPZ1111A', 5, 25000, '26-11-2026'],
    ['Delhi', 99000, 'ZZ TPL TWO', 'SGB 2028 Series I', 'F-3', 'BADPAN', 15, 75000, '26-11-2026'],
    ['Delhi', '', 'ZZ TPL TWO', 'SGB 2029 Series I', 'F-4', 'ZZTPZ2222B', 2, '', '26-11-2026'],
    ['Pune', 62000, 'ZZ TPL ONE', 'SGB 2026 Series I', 'F-1', 'ZZTPZ1111A', 10, 50000, '26-11-2026'],
    ['', 192000, 'Total', '', '', '', '', 150000, ''],
    ['Values are indicative.']];

  await t.step('a file of that layout — columns in another order, under other title lines — is read by the template: imported, failed, skipped', async () => {
    const r = await t.eval(async (rows)=>{
      const tpl = itTemplates().find(x=>x.name === 'ZZ Gold House statement');
      const plat = maPlatforms().find(p=>p.name === 'ZZ Gold House');
      const x = await (async()=>{ window._maReadHint = {platform: plat.name, product: plat.product, mode: 'platform'}; try { return await maReadFile(window._zzBook(rows, 'gold.xlsx'), 'aum', '', false); } finally { window._maReadHint = null; } })();
      MA.picked = {}; MA.picked[plat.id + ':aum'] = window._zzBook(rows, 'gold.xlsx'); MA.result = null; MA.uploadType = 'platform'; MA.createClients = false;
      await maUploadAll(); closeModal(); maInvalidate();
      const held = maState().holdings.filter(h=>h.platform === 'ZZ Gold House').map(h=>h._c.name + '|' + h.product + '|' + h.security_name + '|' + h.invested + '|' + h.current_value + '|' + h.as_of).sort();
      const res = (MA.result.results.find(y=>!y.job.auto) || {});
      return {layout: x.layout, sum: x.summary && [x.summary.imported, x.summary.failed, x.summary.skipped].join('/'), issues: x.summary.issues.map(i=>i.line + ' ' + i.status + ': ' + i.reason), held, ok: !!res.ok, err: res.error || '',
        crm: (DB.platformHoldings || []).filter(h=>h.source === 'multiasset' && h.platform === 'ZZ Gold House').map(h=>h.product + '|' + h.current).sort()};
    }, FILE);
    if(!/^tpl:ITP-/.test(r.layout)) throw new Error('read as ' + r.layout);
    if(r.sum !== '3/1/3') throw new Error('summary ' + r.sum + ': ' + r.issues.join(' | '));
    const need = [/^7 failed: .*Market Value|^7 failed: .*Current value is required/, /^8 skipped: duplicate/, /^9 skipped: total line/, /^10 skipped: note line/, /^6 imported: PAN “BADPAN”/];
    const lack = need.filter(rx=>!r.issues.some(i=>rx.test(i)));
    if(lack.length) throw new Error('issues: ' + r.issues.join(' | '));
    if(!r.ok) throw new Error('upload: ' + r.err);
    const want = ['ZZ TPL ONE|ZZGoldDesk|SGB 2026 Series I|50000|62000|2026-11-26', 'ZZ TPL ONE|ZZGoldDesk|SGB 2027 Series II|25000|31000|2026-11-26', 'ZZ TPL TWO|ZZGoldDesk|SGB 2028 Series I|75000|99000|2026-11-26'];
    if(r.held.join() !== want.join()) throw new Error('held: ' + r.held.join(', '));
    if(r.crm.join() !== 'ZZGoldDesk|93000,ZZGoldDesk|99000') throw new Error('client lines: ' + r.crm.join(', '));
    return '3 imported, 1 failed (no value), 3 skipped (duplicate, total, note) · PAN left out on one · client lines written';
  });

  await t.step('Import a file: BOSS recognises the template by itself, shows the summary, imports for a chosen client', async () => {
    const r = await t.eval(async (rows)=>{
      window._itSmart = {};
      const one = rows.slice(0, 4).concat([['Pune', 70000, 'ZZ TPL ONE', 'SGB 2030 Series I', 'F-9', 'ZZTPZ1111A', 12, 60000, '26-11-2026']]);
      await itSmartRead(window._zzBook(one, 'any-name.xlsx'));
      const found = (document.getElementById('itSmartFound') || {}).textContent || '';
      const summary = (document.getElementById('itSmartSummary') || {}).textContent || '';
      window._itSmart.clientName = 'ZZ TPL ONE';
      await itSmartImport();
      maInvalidate();
      return {found: found.replace(/\s+/g, ' '), summary: summary.replace(/\s+/g, ' '), done: window._itSmart.done || window._itSmart.err,
        held: maState().holdings.filter(h=>h.platform === 'ZZ Gold House' && h.security_name === 'SGB 2030 Series I').map(h=>h._c.name + '|' + h.current_value)};
    }, FILE);
    if(!/Recognised as ZZ Gold House statement/.test(r.found) || !/2 to import/.test(r.summary)) throw new Error(JSON.stringify(r));
    if(!/^Imported/.test(r.done) || r.held.join() !== 'ZZ TPL ONE|70000') throw new Error(JSON.stringify(r));
    return r.done;
  });

  await t.step('editing the mapping saves version 2; version 1 can be made current again; a copy reuses the setup', async () => {
    const r = await t.eval(async ()=>{
      const tpl = itTemplates().find(x=>x.name === 'ZZ Gold House statement');
      itOpenEditor(tpl.id);
      const i = window._itEd.columns.findIndex(c=>c.header === 'Valuation Date');
      itSetMap(i, '');
      window._itEd.note = 'Valuation date no longer read';
      await itSave();
      const after = {cur: tpl.current, n: tpl.versions.length, asOfMapped: itCurrent(tpl).columns.some(c=>c.field === 'as_of')};
      itOpenEditor(tpl.id);
      const listed = document.querySelectorAll('#itVersions tbody tr').length;
      await itUseVersion(tpl.id, 1);
      closeModal();
      await itDuplicate(tpl.id);
      const copy = itTemplates().find(x=>x.copiedFrom === tpl.id);
      closeModal();
      return {after, listed, back: tpl.current, copy: copy && {active: copy.active, cols: itCurrent(copy).columns.filter(c=>c.field).length, src: itCurrent(tpl).columns.filter(c=>c.field).length}};
    });
    if(r.after.cur !== 2 || r.after.n !== 2 || r.after.asOfMapped) throw new Error(JSON.stringify(r));
    if(r.listed !== 2 || r.back !== 1) throw new Error(JSON.stringify(r));
    if(!r.copy || r.copy.active !== false || r.copy.cols !== r.copy.src) throw new Error('copy: ' + JSON.stringify(r.copy));
    return 'v2 saved, both versions listed, v1 current again · copy made (off until switched on)';
  });

  await t.step('switched off, a template stops matching; a category switched off leaves the upload pages', async () => {
    const r = await t.eval(async (rows)=>{
      const tpl = itTemplates().find(x=>x.name === 'ZZ Gold House statement');
      await itToggle(tpl.id);
      const off = await itRead(window._zzBook(rows), 'aum', {});
      await itToggle(tpl.id);
      const on = await itRead(window._zzBook(rows), 'aum', {});
      await itToggleCategory(tpl.product);
      const hidden = !maPlatforms().some(p=>p.product === tpl.product) && maPlatforms({all: true}).some(p=>p.product === tpl.product);
      const whileCatOff = await itRead(window._zzBook(rows), 'aum', {});
      await itToggleCategory(tpl.product);
      return {off: !!off, on: !!(on && on.rows.length), hidden, whileCatOff: !!whileCatOff, back: maPlatforms().some(p=>p.product === tpl.product)};
    }, FILE);
    if(r.off || !r.on || !r.hidden || r.whileCatOff || !r.back) throw new Error(JSON.stringify(r));
    return 'off: not matched · category off: hidden, data kept · both back on';
  });

  await t.step('a Client-Wise-only template refuses a Platform-Wise upload, and says where to upload it', async () => {
    const r = await t.eval(async (rows)=>{
      const tpl = itTemplates().find(x=>x.name === 'ZZ Gold House statement');
      tpl.mode = 'client'; await save('importTemplates');
      const x = await itRead(window._zzBook(rows), 'aum', {platform: 'ZZ Gold House', product: tpl.product, mode: 'platform'});
      const y = await itRead(window._zzBook(rows), 'aum', {platform: 'ZZ Gold House', product: tpl.product, mode: 'client'});
      tpl.mode = 'both'; await save('importTemplates');
      return {refused: x && x.rows.length === 0 && /Client-Wise/.test(x.notes[0]), clientOk: y && y.rows.length};
    }, FILE);
    if(!r.refused || r.clientOk !== 3) throw new Error(JSON.stringify(r));
    return 'Platform-Wise refused with the reason · Client-Wise reads the lines (duplicate still skipped)';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
