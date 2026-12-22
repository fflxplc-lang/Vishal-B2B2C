/* PREVIOUS REVIEW DATA IN THE REVIEW REPORT (09-12-2026). Synthetic data only.
   Asked: the firm's review sheets carry every earlier review on Summary, Portfolio Journey and Summary
   Portfolio; BOSS showed only the dates it held uploads for. An earlier review sheet can now be uploaded on
   the review page, and what it holds that BOSS has no data for shows on those three tabs and in the Excel.
   - Summary Portfolio: each earlier date is a line per investor, then a TOTAL line (the sum), before BOSS's own
     date; slash dates read month-first when the sheet writes them so (5/22/2021)
   - Portfolio Journey: earlier years filled only where BOSS has no figure; the client's item name comes too;
     a year with only Summary Portfolio lines is worked out from them; Summary (formulas over the journey)
     shows the earlier years
   - the dashboard's Review history shows each date once (its TOTAL), and the button counts the uploads
   - "Reset changes" keeps it; removing the upload takes it all away again */
const {suite} = require('../lib/harness');

suite(async t => {
  t.expectConsole(/status of 4\d\d/);
  await t.home();
  let id;

  await t.step('a client with one BOSS upload (Finowise, today)', async () => {
    id = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Hist Person', pan: 'ZZHIS1234H', rmName: currentUser, branch: 'Varanasi', createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      await maSaveManual(c.id, 'Finowise', 'MF', 'aum', [{security_name: 'ZZ Hist Flexi Cap Fund', isin: 'INF000ZH0001', category: 'Equity: Flexi Cap', invested: 300000, current_value: 400000}], 'typed in');
      return c.id;
    });
    return id;
  });

  /* An earlier review sheet: the firm's template with two review dates on Summary Portfolio (two investors
     each, a TOTAL line, US-style text dates and a date serial) and figures for 2022–2023 on Portfolio Journey. */
  const makeSheet = async () => t.eval(async ()=>{
    const Review = ReviewReport._review;
    const zip = await JSZip.loadAsync(await Review.template());
    const wbx = await zip.file('xl/workbook.xml').async('string'), rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
    const path = (name) => { const rid = new RegExp('<sheet\\b[^>]*name="' + name + '"[^>]*r:id="([^"]+)"').exec(wbx)[1];
      return 'xl/' + new RegExp('Id="' + rid + '"[^>]*Target="([^"]+)"').exec(rels.replace(/(<Relationship)([^>]*?)(Target="[^"]+")([^>]*?Id="[^"]+")/g, '$1$4 $3$2'))[1].replace(/^\/?xl\//, ''); };
    const edit = async (name, fn) => { const p = path(name); const sh = new Review.Sheet(await zip.file(p).async('string')); fn(sh); zip.file(p, sh.toXml()); };
    const ser = (iso) => (Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000;
    await edit('SUMMARY PORTFOLIO', (sh) => {
      sh.deleteRowsFrom(3);
      const line = (r, a, who, fin, eq) => { sh.set('A' + r, a); sh.set('B' + r, who); sh.set('O' + r, fin); sh.set('V' + r, fin); sh.set('AC' + r, eq); sh.set('AF' + r, eq); sh.set('BN' + r, fin + eq); };
      line(3, '5/22/2021', 'ZZ ASHA HIST', 100000, 50000); line(4, '5/22/2021', 'ZZ RAVI HIST', 60000, 0);
      sh.set('B5', 'TOTAL'); sh.set('O5', 160000); sh.set('BN5', 210000);
      line(7, ser('2023-02-16'), 'ZZ ASHA HIST', 200000, 70000); line(8, ser('2023-02-16'), 'ZZ RAVI HIST', 90000, 10000);
      sh.set('B9', 'TOTAL'); sh.set('O9', 290000);
    });
    await edit('Portfolio Journey', (sh) => {
      sh.set('F5', 2022);
      sh.set('F16', 1111111); sh.set('G16', 2222222);          // Finowise equity MF, 2022 and 2023
      sh.set('B110', 'ZZ SORBITAL Strategy (ULIP)'); sh.set('G110', 532809);
    });
    const buf = await zip.generateAsync({type: 'arraybuffer'});
    window._zzHistFile = new File([buf], 'ZZ Previous review sheet.xlsx', {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    return buf.byteLength;
  });

  const open = async () => {
    await t.eval(async (id)=>{ const o = document.getElementById('rrOverlay'); if(o && !o.hidden) ReviewReport.close(); ReviewReport.open(id, 'individual'); }, id);
    for(let i = 0; i < 60; i++){ if(await t.eval(()=>!!document.querySelector('#xlTabs .xl-tab'))) break; await t.wait(200); }
  };

  await t.step('the review page has the upload button; uploading the sheet says what it adds and keeps it', async () => {
    await open();
    await makeSheet();
    const r = await t.eval(async (id)=>{
      const btn = document.getElementById('xlHist'); const before = btn && btn.textContent;
      const res = await ReviewReport._page.uploadHistory(window._zzHistFile, {yes: true});
      return {before, after: document.getElementById('xlHist').textContent, res, kept: ReviewReport._historyOf(id).length};
    }, id);
    if(r.before !== 'Upload previous data' || r.after !== 'Previous data (1)' || !r.res || r.res.added !== 2 || r.kept !== 1) throw new Error(JSON.stringify(r));
    return `button "${r.before}" → "${r.after}"; 2 earlier dates added; journey years ${r.res.years.join(', ')}`;
  });

  await t.step('Summary Portfolio: each earlier date a line per investor and a TOTAL, then BOSS\'s own date', async () => {
    const r = await t.eval(async (id)=>{
      const SV = ReviewReport._sheetView, Review = ReviewReport._review;
      const wb = await SV.load((await Review.assemble(await ReviewReport._load(id), await Review.template(), {})).zip);
      const S = 'SUMMARY PORTFOLIO', rows = [];
      for(let r = 3; r <= 20; r++){ const a = wb.value(S, r, 1), b = wb.value(S, r, 2); if(a || b) rows.push([a ? SV.fromSerial(a).toISOString().slice(0, 10) : '', b, wb.value(S, r, SV.colNum('O')), wb.value(S, r, SV.colNum('AC')), wb.value(S, r, SV.colNum('BN'))]); }
      const totalStyle = wb.xf(wb.sheet(S), 5, 2);
      return {rows, fill: totalStyle.fill, bold: !!(totalStyle.font && totalStyle.font.b)};
    }, id);
    const want = [['2021-05-22', 'ZZ ASHA HIST', 100000, 50000, 150000], ['2021-05-22', 'ZZ RAVI HIST', 60000, null, 60000], ['', 'TOTAL', 160000, 50000, 210000],
      ['2023-02-16', 'ZZ ASHA HIST', 200000, 70000, 270000], ['2023-02-16', 'ZZ RAVI HIST', 90000, 10000, 100000], ['', 'TOTAL', 290000, 80000, 370000]];
    const got = r.rows.slice(0, 6).map(x=>x.map(v=>v === '' ? '' : v ?? null));
    if(JSON.stringify(got) !== JSON.stringify(want)) throw new Error('rows: ' + JSON.stringify(r.rows));
    const last = r.rows[6];
    if(!last || last[1] !== 'ZZ HIST PERSON' || last[4] !== 400000) throw new Error('BOSS line: ' + JSON.stringify(last));
    if(!/FFFF00/i.test(String(r.fill)) || !r.bold) throw new Error('TOTAL line not yellow and bold: ' + JSON.stringify(r));
    return '22-05-2021 (2 lines + TOTAL 2,10,000) · 16-02-2023 (2 lines + TOTAL 3,70,000) · today ' + last[4];
  });

  await t.step('Portfolio Journey and Summary: earlier years where BOSS has none, the item name with them; BOSS\'s year untouched', async () => {
    const r = await t.eval(async (id)=>{
      const SV = ReviewReport._sheetView, Review = ReviewReport._review;
      const d = await ReviewReport._load(id);
      const wb = await SV.load((await Review.assemble(d, await Review.template(), {})).zip);
      const P = 'Portfolio Journey', start = wb.value(P, 5, 6), col = (y) => 6 + y - start;
      const year = Number(d.today.slice(0, 4));
      /* Summary's two charts (wealth by year, SIP journey) are drawn from Portfolio Journey rows 125 and 126 */
      const charts = (wb.drawings['Summary'] || []).filter(x=>x.chart).length;
      const summaryNums = [wb.value(P, 125, col(2022)), wb.value(P, 125, col(2023))];
      return {start, y2021eq: wb.value(P, 16, col(2021)), y2022: wb.value(P, 16, col(2022)), y2023: wb.value(P, 16, col(2023)), ulip: wb.value(P, 110, col(2023)), label: wb.value(P, 110, 2),
        shares2021: wb.value(P, 73, col(2021)), now: wb.value(P, 16, col(year)), total2022: wb.value(P, 24, col(2022)), summaryNums, charts};
    }, id);
    if(r.start !== 2021) throw new Error('journey should start at 2021 (the first earlier date): ' + r.start);
    if(r.y2022 !== 1111111 || r.y2023 !== 2222222 || r.ulip !== 532809 || r.label !== 'ZZ SORBITAL Strategy (ULIP)') throw new Error('journey years: ' + JSON.stringify(r));
    if(r.y2021eq !== null && r.y2021eq !== undefined && r.y2021eq !== '') throw new Error('2021 Finowise equity should be empty (the 2021 lines are hybrid, column O): ' + r.y2021eq);
    if(r.shares2021 !== 50000) throw new Error('2021 worked out from Summary Portfolio (Motilal shares): ' + r.shares2021);
    if(r.now !== 400000) throw new Error('BOSS\'s own year changed: ' + r.now);
    if(r.total2022 !== 1111111) throw new Error('2022 Finowise total formula: ' + r.total2022);
    if(r.summaryNums[0] !== 1111111 || r.summaryNums[1] !== 2222222 + 532809 || !r.charts) throw new Error('Summary\'s wealth-by-year row: ' + JSON.stringify(r));
    return 'Summary charts\' wealth row: 2022 ₹' + r.summaryNums[0] + ', 2023 ₹' + r.summaryNums[1] + ' · starts 2021 · Finowise 2022 ₹11,11,111, 2023 ₹22,22,222 · ULIP 2023 under "ZZ SORBITAL Strategy (ULIP)" · 2021 shares from Summary Portfolio · this year still BOSS\'s ₹4,00,000';
  });

  await t.step('the dashboard: Review history shows each date once; the platform table lists the investor lines and totals', async () => {
    const r = await t.eval(async ()=>{
      [...document.querySelectorAll('#xlTabs .xl-tab')].find(b=>/^Summary Portfolio$/.test(b.textContent.trim())).click();
      await new Promise(z=>setTimeout(z, 400));
      const host = document.getElementById('xlHost');
      const hist = [...host.querySelectorAll('.cv-years .cv-year span')].map(x=>x.textContent.trim());
      const head = (host.querySelector('.cv-years .cv-title span') || {}).textContent || '';
      const card = [...host.querySelectorAll('[data-toggle]')].find(x=>/^sp\|FINOWISE/i.test(x.dataset.toggle));
      if(card) card.click(); await new Promise(z=>setTimeout(z, 300));
      const labels = [...document.querySelectorAll('#xlHost .cv-table th')].map(x=>x.textContent.trim()).filter(x=>/·/.test(x));
      return {hist, head, labels};
    });
    if(r.hist.length !== 3 || !/3 review dates/.test(r.head)) throw new Error('review history: ' + JSON.stringify(r));
    if(!r.labels.some(x=>/ZZ ASHA HIST/.test(x)) || !r.labels.some(x=>/· Total$/.test(x))) throw new Error('table lines: ' + JSON.stringify(r.labels));
    return 'Review history: ' + r.hist.join(' · ') + ' · table: ' + r.labels.slice(0, 3).join(' / ');
  });

  await t.step('Export Excel carries it; "Reset changes" keeps it; removing the upload takes it away', async () => {
    const r = await t.eval(async (id)=>{
      const Review = ReviewReport._review, SV = ReviewReport._sheetView;
      const d = await ReviewReport._load(id);
      const file = await SV.load(await JSZip.loadAsync(await Review.build(d, await Review.template(), {})));
      const sp = file.sheets.find(x=>/^summary portfolio$/i.test(x.name)).name;
      const inFile = [3, 4, 5].map(r=>file.value(sp, r, 2));
      await ReviewReport._resetEdits(id);
      const afterReset = ReviewReport._historyOf(id).length;
      const row = ReviewReport._historyOf(id)[0];
      await ReviewReport._removeHistory(row.id);
      const d2 = await ReviewReport._load(id);
      const wb = await SV.load((await Review.assemble(d2, await Review.template(), {})).zip);
      const rows = []; for(let r = 3; r <= 8; r++){ const b = wb.value('SUMMARY PORTFOLIO', r, 2); if(b) rows.push(b); }
      return {inFile, afterReset, left: ReviewReport._historyOf(id).length, rows, start: wb.value('Portfolio Journey', 5, 6), audit: (DB.auditLog || []).filter(a=>a.recordId === id && /Previous review data/.test(a.action)).map(a=>a.action)};
    }, id);
    if(JSON.stringify(r.inFile) !== JSON.stringify(['ZZ ASHA HIST', 'ZZ RAVI HIST', 'TOTAL'])) throw new Error('export: ' + JSON.stringify(r.inFile));
    if(r.afterReset !== 1) throw new Error('reset removed the previous data');
    if(r.left !== 0 || JSON.stringify(r.rows) !== JSON.stringify(['ZZ HIST PERSON'])) throw new Error('after removing: ' + JSON.stringify(r));
    return 'in the exported file · kept through Reset changes · removed: only BOSS\'s date left; audit: ' + r.audit.join(', ');
  });

  await t.step('clean up', async () => {
    await t.eval(async (id)=>{ ReviewReport.close(); DB.reviewHistory = (DB.reviewHistory || []).filter(x=>x.clientId !== id); await save('reviewHistory'); }, id);
  });
});
