/* RIA AI — A CLIENT'S VALUE MATRIX REPORT (04-12-2026).

   Setup → Value Matrix Data: an administrator uploads the firm's monthly
   workbook (Schemes, Sectors, Themes, Returns, Framework). "value matrix
   report <client>" then builds the client's review from their holdings in
   BOSS, matched scheme by scheme to the sheet: portfolio summary, look-through
   asset and market-cap split, sector / theme tilt against the broader market,
   the equity and market-cap review against the framework for the client's
   risk profile, quartiles, returns — in chat and in a PDF drawn like the
   firm's other RIA AI PDFs.

   Auto-fill (04-12-2026): what BOSS sources itself need not be uploaded —
   scheme returns computed from AMFI NAV history (a local fake of AMFI's
   NAVAll.txt and mfapi.in; no test reaches the internet), AMC / category /
   type from the scheme master or AMFI's list, and the firm quartile sheet.
   An uploaded value wins; every figure carries its source.

   Steps:
     1. nothing uploaded: the report is built from BOSS's own sources only —
        returns from NAV, category from AMFI, the firm quartile sheet — and
        says the look-through and framework need the workbook.
     2. Setup tab: the template, then a synthetic workbook through the tab's
        own reader; counts and the preview.
    2b. the pre-filled download: upload carried, the book's schemes added,
        AMC / category from BOSS, NAV returns for reference; reads back.
     3. the report: every figure checked against hand-worked numbers (the
        market-cap split reproduces the 59.5 / 21.7 / 18.8 of the layout the
        firm sent), the unmatched holding flagged, the framework verdicts.
     4. routing: Hinglish asks, no client named → which client, "what is
        value matrix" stays out, a portfolio review still goes to its own
        report.
     5. the PDF: every section, house cover, disclaimer, approval note.
    5c. the back-test and key ratios from NAV history (fake Yahoo Nifty 500
        and RBI on BASE+317): chat line, ₹100 chart, PDF ratios table.
     6. no order words; an empty workbook is refused and the saved one kept.

   Synthetic data only (ZZ names). */
const path = require('path');
const fs = require('fs');
const http = require('http');
const DATA_PORT = Number(process.env.BOSS_PORT || 3000) + 311;
/* AMFI's NAV file, with its own headings: a SEBI category, then a fund house, then that house's schemes */
const NAVALL = ['Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date', '',
  'Open Ended Schemes(Equity Scheme - Flexi Cap Fund)', '', 'PPFAS Mutual Fund', '',
  '122640;INF879O01027;-;Parag Parikh Flexi Cap Fund - Regular Plan - Growth;Regular;Growth;78.1234;28-Nov-2026', '', 'ZZ One Mutual Fund', '',
  '900001;INF000ZZ0001;-;ZZ Flexicap Fund - Regular Plan - Growth;Regular;Growth;31.0000;28-Nov-2026',
  'Open Ended Schemes(Equity Scheme - Large & Mid Cap Fund)', '', 'ZZ Two Mutual Fund', '',
  '900002;INF000ZZ0002;-;ZZ Large & Mid Cap Fund - Direct Plan - Growth;Direct;Growth;40.0000;28-Nov-2026',
  /* a category of its own for the peer quartiles (07-12-2026): ten regular growth schemes growing 5% … 14% a year since
     2018, one launched in 2024 (20% a year: a 1Y peer only), and a direct plan and an IDCW option that are not peers */
  'Open Ended Schemes(Equity Scheme - Mid Cap Fund)', '', 'ZZ Peer Mutual Fund', '',
  ...Array.from({length: 10}, (_, i) => (910001 + i) + ';INF000ZZP' + String(i + 1).padStart(3, '0') + ';-;ZZ Peer Mid Cap ' + (i + 1) + ' Fund - Regular Plan - Growth;Regular;Growth;20.0000;28-Nov-2026'),
  '910011;INF000ZZP011;-;ZZ Peer Mid Cap New Fund - Regular Plan - Growth;Regular;Growth;12.0000;28-Nov-2026',
  '910012;INF000ZZP012;-;ZZ Peer Mid Cap 1 Fund - Direct Plan - Growth;Direct;Growth;30.0000;28-Nov-2026',
  '910013;-;INF000ZZP013;ZZ Peer Mid Cap 1 Fund - Regular Plan - IDCW;Regular;IDCW;15.0000;28-Nov-2026'].join('\n');
/* a NAV growing at a steady rate from `from` to 28-Nov-2026, newest first as mfapi.in gives it */
function history(rate, from){
  const out = [], d0 = Date.UTC(from, 0, 1), d1 = Date.UTC(2026, 10, 28), day = 86400000;
  for(let t = d0; t <= d1; t += day){ const dt = new Date(t);
    out.push({date: String(dt.getUTCDate()).padStart(2, '0') + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + dt.getUTCFullYear(), nav: (10 * Math.pow(1 + rate, (t - d0) / (365.25 * day))).toFixed(4)}); }
  return out.reverse();
}
const MFAPI = {'122640': history(0.15, 2013), '900001': history(0.10, 2016), '900002': history(0.08, 2019),
  '910011': history(0.20, 2024), '910012': history(0.30, 2018), '910013': history(0.30, 2018)};
for(let i = 0; i < 10; i++) MFAPI[String(910001 + i)] = history(0.05 + i * 0.01, 2018);
const hits = [];
const data = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); hits.push(u.pathname);
  if(u.pathname === '/NAVAll.txt'){ res.setHeader('Content-Type', 'text/plain'); return res.end(NAVALL); }
  const m = u.pathname.match(/^\/mf\/(\d+)$/);
  if(m && MFAPI[m[1]]){ res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({meta: {scheme_code: m[1], fund_house: 'ZZ meta house'}, data: MFAPI[m[1]], status: 'SUCCESS'})); }
  res.statusCode = 404; res.end('{}');
});
/* Yahoo's Nifty 500 (monthly closes with a swing, so beta and capture have something to measure) and RBI's home page, on
   the port run.sh points CRM_MARKET_URL / CRM_RBI_URL at — for the back-test and key ratios (05-12-2026) */
const MKT_PORT = Number(process.env.BOSS_PORT || 3000) + 317;
const N500 = (() => { const t = [], c = []; for(let y = 2012, m = 0, i = 0; y < 2026 || (y === 2026 && m <= 10); m++, i++){ if(m === 12){ m = 0; y++; }
  t.push(Math.floor(Date.UTC(y, m, 1) / 1000)); c.push(Math.round(5000 * Math.pow(1.009, i) * (1 + 0.04 * Math.sin(i * 1.3)) * 100) / 100); } return {t, c}; })();
const mkt = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if(u.pathname === '/rbi/'){ res.setHeader('Content-Type', 'text/html'); return res.end('<html><body><table><tr><td>Policy Repo Rate</td><td>: 5.25%</td></tr></table></body></html>'); }
  if(decodeURIComponent(u.pathname) === '/v8/finance/chart/^CRSLDX'){ res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({chart: {result: [{meta: {symbol: '^CRSLDX', regularMarketPrice: N500.c[N500.c.length - 1]}, timestamp: N500.t, indicators: {quote: [{close: N500.c}]}}], error: null}})); }
  res.statusCode = 404; res.end('{"chart":{"result":null}}');
});
const {suite} = require('../lib/harness');
const {xlsxBook} = require('../lib/xlsx-write');
const BAD = /\b(Buy|BUY|buy|Sell|SELL|sell)\b/;

const SEED = async () => {
  const br = (DB.config.branches || ['Varanasi'])[0];
  const mk = (name, risk) => {
    const c = {id: uid('CMS'), cmsName: name, rmName: currentUser, branch: br, riskProfile: risk, createdAt: new Date().toISOString(), createdBy: currentUser};
    initState('CMS', c); DB.clients.push(c); return c;
  };
  const a = mk('Zzvm Rameshwar', 'Aggressive');
  const h = (cl, schemeName, current, isin) => DB.platformHoldings.push({id: uid('PFH'), clientId: cl.id, platform: 'finowise', schemeName, invested: current * 0.8, current, isin: isin || ''});
  h(a, 'ZZ Flexicap Fund - Regular Plan - Growth', 70000, 'INF000ZZ0001');
  h(a, 'ZZ Large & Mid Cap Fund Direct Growth', 30000);
  h(a, 'ZZ Unlisted Opportunities Fund', 10000);
  /* a stock from a multi-asset upload: not a mutual fund, so left out of the review (every figure below stays as it was) */
  DB.platformHoldings.push({id: uid('PFH'), clientId: a.id, platform: 'motilal-oswal', product: 'Stocks', schemeName: 'ZZ Steel Ltd', invested: 20000, current: 25000});
  /* a client whose platform report gave only a total (a sleeve), no scheme names */
  const sl = mk('Zzvm Sleeveonly', 'Moderate');
  DB.platformHoldings.push({id: uid('PFH'), clientId: sl.id, platform: 'nj', invested: 150000, current: 199308, sleeves: {Others: {invested: 150000, current: 199308}}});
  /* and one with a scheme beside a sleeve */
  const mx = mk('Zzvm Mixedbag', 'Moderate');
  h(mx, 'ZZ Flexicap Fund - Regular Plan - Growth', 60000, 'INF000ZZ0001');
  DB.platformHoldings.push({id: uid('PFH'), clientId: mx.id, platform: 'nj', invested: 30000, current: 40000, sleeves: {Others: {invested: 30000, current: 40000}}});
  /* a second client, for the report with no workbook: a real scheme of the firm's quartile sheet and a ZZ one */
  const b = mk('Zzvm Parikhson', 'Moderate');
  h(b, 'Parag Parikh Flexi Cap Fund - Regular Plan - Growth', 50000);
  h(b, 'ZZ Flexicap Fund - Regular Plan - Growth', 50000, 'INF000ZZ0001');
  /* the scheme master knows the unlisted fund's category and house */
  const amc = {id: uid('AMC'), name: 'ZZ AMC Three', createdAt: new Date().toISOString()};
  DB.amcs.push(amc);
  DB.schemes.push({id: uid('SCH'), schemeName: 'ZZ Unlisted Opportunities Fund', amcId: amc.id, category: 'Small Cap', createdAt: new Date().toISOString()});
  await save('clients'); await save('platformHoldings'); await save('amcs'); await save('schemes');
  return a.id;
};

const SCHEME_HEAD = ['Scheme Name', 'ISIN', 'AMC', 'SEBI Category', 'MF Type', 'Equity %', 'Foreign Equity %', 'Gold/Commodities %', 'InvITs %', 'Debt & Others %',
  'Large Cap %', 'Mid Cap %', 'Small Cap %', 'Net Equity Latest %', 'Net Equity 24M Avg %', 'Quartile 1Y', 'Quartile 3Y', 'Quartile 5Y', 'Framework Score (0-10)', 'Remarks', 'Comments'];
const fw = [['Section', 'Item', 'Risk Profile', 'Value', 'Upper tolerance', 'Lower tolerance'],
  ['Equity Allocation', 'Equity %', 'Aggressive', 82, 5, 5], ['Equity Allocation', 'Equity %', 'Moderate', 60, 5, 5],
  ['Market Cap', 'Large', 'Aggressive', 84, '', ''], ['Market Cap', 'Mid', 'Aggressive', 5, '', ''], ['Market Cap', 'Small', 'Aggressive', 11, '', ''],
  ['Market Cap', 'Small & Mid', 'Aggressive', 16, 15, 7.5],
  ['Market Cap', 'Large', 'Broader Market', 70, '', ''], ['Market Cap', 'Mid', 'Broader Market', 18, '', ''], ['Market Cap', 'Small', 'Broader Market', 12, '', ''],
  ['Theme Stance', 'FMCG', '', 'OW', '', ''], ['Theme Stance', 'IT', '', 'OW', '', ''], ['Theme Stance', 'Metal', '', 'UW', '', ''], ['Theme Stance', 'Energy', '', 'UW', '', ''],
  ['Setting', 'Stance threshold pp', '', 2, '', ''], ['Setting', 'Single AMC limit %', '', 40, '', '']];
const BOOK = xlsxBook([
  {name: 'About', rows: [['Field', 'Value'], ['Source', 'ZZ Value Research'], ['As of', {d: '2026-11-30'}]]},
  {name: 'Schemes', rows: [SCHEME_HEAD,
    ['ZZ Flexicap Fund Regular Growth', 'INF000ZZ0001', 'ZZ AMC One', 'Flexi Cap', 'Equity', 97, '', '', '', 3, 65.1, 14.8, 20.1, '', '', 'Q4', 'Q4', '', 5.5, 'In-line', ''],
    ['ZZ Large & Mid Cap Fund - Regular Plan - Growth Option', '', 'ZZ AMC Two', 'Large & Mid Cap', 'Equity', 95, '', '', 2, 3, 46.2, 38.0, 15.8, '', '', 'Q3', 'Q1', 'Q2', 7, 'In-line', ''],
    ['ZZ Balanced Advantage Fund', '', 'ZZ AMC Two', 'Balanced Advantage', 'Hybrid', 60, '', 5, '', 35, 80, 12, 8, 42, 48, 'Q2', 'Q2', 'Q3', 6, 'In-line', '']]},
  {name: 'Sectors', rows: [['Scheme Name', 'ISIN', 'Energy', 'Financial Services', 'Information Technology'],
    ['ZZ Flexicap Fund Regular Growth', 'INF000ZZ0001', 5, 30, 8], ['ZZ Large & Mid Cap Fund - Regular Plan - Growth Option', '', 6, 32, 7], ['Broader Market', '', 7.1, 29.3, 5.6]]},
  {name: 'Themes', rows: [['Scheme Name', 'ISIN', 'FMCG', 'IT', 'Metal', 'Energy'],
    ['ZZ Flexicap Fund Regular Growth', 'INF000ZZ0001', 5, 8, 1, 12], ['ZZ Large & Mid Cap Fund - Regular Plan - Growth Option', '', 4, 7, 0.5, 13], ['Broader Market', '', 5.5, 6.2, 3.3, 8]]},
  {name: 'Returns', rows: [['Scheme Name', 'ISIN', 'Row', '1M', '1Y', '3Y', '5Y', 'CY2025'],
    ['ZZ Flexicap Fund Regular Growth', 'INF000ZZ0001', 'Scheme', 0.5, 2, 12, 11, 4], ['ZZ Flexicap Fund Regular Growth', 'INF000ZZ0001', 'Benchmark', 0.6, 5, 13, 12, 6],
    ['ZZ Flexicap Fund Regular Growth', 'INF000ZZ0001', 'Category Average', 0.4, 3, 12.5, 11.5, 5], ['ZZ Flexicap Fund Regular Growth', 'INF000ZZ0001', 'Rank', 30, 40, 35, 28, 22],
    ['ZZ Large & Mid Cap Fund - Regular Plan - Growth Option', '', 'Scheme', 0.2, 1.8, 12.5, 10.5, 3], ['ZZ Large & Mid Cap Fund - Regular Plan - Growth Option', '', 'Benchmark', 0.3, 5.4, 13.9, 12.8, 5],
    ['Broader Market', '', 'Benchmark', 0.5, 5.16, 13.48, 12.43, 5.5]]},
  {name: 'Framework', rows: fw},
]);

suite(async t => {
  const ask = async (q) => { await t.eval(async (q) => { const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
    return t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', engine: x.engine || null, actions: (x.actions || []).map(a => a.label),
      list: ((x.ui || {}).items || []).map(i => i.label)}; }); };
  const fresh = () => t.eval(() => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns(); ai.context = null; });
  const has = (a, s) => { if(a.content.indexOf(s) < 0) throw new Error('"' + s + '" not in\n' + a.content.slice(0, 2500)); };
  let cid;

  await new Promise(r => data.listen(DATA_PORT, '127.0.0.1', r));
  await new Promise(r => mkt.listen(MKT_PORT, '127.0.0.1', r));
  mkt.unref();
  data.unref();   // the fake feed never keeps the suite's process alive
  await t.home();
  await t.step('seed: an Aggressive ZZ client with three holdings (one by ISIN, one by name only, one not in the sheet)', async () => {
    cid = await t.eval(SEED);
    await fresh();
    return 'client ' + cid;
  });

  await t.step('1. nothing uploaded: BOSS fills what it can source (NAV returns, AMFI category, firm quartile sheet) and says what needs the workbook', async () => {
    const g = await t.eval(async () => (await fetch('/api/ria/value-matrix', {headers: apiHeaders()})).json());
    if(g.meta) throw new Error('a workbook is already there');
    const a = await ask('value matrix report Zzvm Parikhson');
    if(a.engine !== 'valuematrix') throw new Error('engine ' + a.engine + ': ' + a.content.slice(0, 500));
    has(a, 'The **Value Matrix workbook** has not been uploaded'); has(a, 'Setup → Value Matrix Data (RIA AI)');
    /* category and type from AMFI's own headings */
    has(a, '| Parag Parikh Flexi Cap Fund - Regular Plan - Growth | Equity | Flexi Cap |');
    /* 15% and 10% a year, half each: 1Y ≈ 12.5%, 3Y and 5Y the same */
    // 50 / 50 of NAVs growing 15% and 10% a year, rebalanced monthly: about 12.5% a year whichever window
    if(!/\*\*Portfolio returns\*\* \(back-test of today’s allocation, Nov 2021 – Nov 2026\): CAGR \*\*12\.(4|5)\d%\*\* · growth multiple \*\*1\.80x\*\* · 1Y 12\.[3-5]\d% · 3Y 12\.[3-5]\d% · 5Y 12\.[3-5]\d%/.test(a.content)) throw new Error('returns: ' + a.content.slice(0, 2500));
    has(a, 'Returns — Computed from AMFI NAV (as on 28 Nov 2026): 2;'); has(a, 'Category / MF type / AMC — AMFI scheme list: 2;'); has(a, 'Quartiles — 1 from the firm quartile sheet (calendar years)');
    has(a, 'Asset / market cap / sectors / themes — Not in the uploaded Value Matrix sheet; no data vendor connected');
    if(/Market cap \(equity\)|Look-through|Asset allocation \(look-through\)/.test(a.content)) throw new Error('a look-through figure without the workbook');
    if(!hits.includes('/mf/122640') || !hits.includes('/mf/900001')) throw new Error('NAV history not read: ' + hits.join());
    /* the PDF: the firm quartile sheet's years, calendar-year returns, the sources page */
    const r = await t.eval(async () => {
      const ti = ai.turns.map((x, i) => x.vm ? i : -1).filter(i => i >= 0).pop();
      const real = downloadPdf; let got = null;
      downloadPdf = (blocks, file, opts) => { got = {blocks, raw: pdfRender(blocks, opts)}; };
      try { await riaVmPdf(ti); } finally { downloadPdf = real; }
      return (got.raw.match(/\((?:\\.|[^\\)])*\) Tj/g) || []).map(s => s.slice(1, -4).replace(/\\([0-7]{3})/g, (m, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\(.)/g, '$1')).join(' ');
    });
    const want = [/Value Matrix workbook not uploaded/, /2021 Q1 · 2022 Q4 · 2023 YTD Q4/, /Firm quartile sheet/i, /Calendar year/i, /CY2025/, /15\.00%/, /Since launch/i, /Data sources/,
      /Computed from AMFI NAV/, /NAV as on 28 Nov 2026/, /Not uploaded/];
    const miss = want.filter(x => !x.test(r));
    if(miss.length) throw new Error('PDF missing ' + miss.join(' ') + '\n' + r.slice(0, 2500));
    return 'returns from NAV, category from AMFI, quartiles from the firm sheet; look-through and framework left out';
  });

  await t.step('2. Setup tab: the template, then a synthetic workbook through the tab’s own reader', async () => {
    const tpl = await t.eval(() => { const real = downloadXlsx; let got = null; downloadXlsx = (sheets, name) => { got = {name, sheets: sheets.map(s => ({name: s.name, rows: s.rows}))}; return 1; };
      try { riaVmTemplate(); } finally { downloadXlsx = real; } return got; });
    const names = tpl.sheets.map(s => s.name).join();
    if(names !== 'About,Schemes,Sectors,Themes,Returns,Framework' || tpl.name !== 'Value_Matrix_Data_Template.xlsx') throw new Error(names);
    const f = tpl.sheets.find(s => s.name === 'Framework').rows;
    if(f.length !== 1 + 5 + 15 + 5 + 3 + 10 + 3 || f.slice(1, 31).some(r => r[3] !== '')) throw new Error('framework template: ' + JSON.stringify(f.slice(0, 4)));
    const r = await t.eval(async (bytes) => { const j = await riaVmUpload(new File([new Uint8Array(bytes)], 'ZZ value matrix.xlsx', {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
      navigate('settings', 'valuematrix'); await new Promise(r => setTimeout(r, 200));
      return {meta: j && j.meta, msg: riaVm.msg, table: (document.getElementById('vmSheets') || {}).innerText || '', schemes: (document.getElementById('vmSchemes') || {}).innerText || ''}; }, Array.from(BOOK));
    const c = (r.meta || {}).counts || {};
    if(!r.meta || r.meta.source !== 'ZZ Value Research' || r.meta.asOf !== '2026-11-30' || c.schemes !== 3 || c.sectors !== 3 || c.themes !== 3 || c.returns !== 7 || c.framework !== fw.length - 1
      || /Not in the uploaded sheet/.test(r.table) || !/ZZ Balanced Advantage Fund/.test(r.schemes) || !/65\.1 \/ 14\.8 \/ 20\.1/.test(r.schemes) || !/^✅ Loaded/.test(r.msg))
      throw new Error(JSON.stringify(r).slice(0, 1500));
    const k = await t.eval(async () => { await riaVmAutoCheck(); await new Promise(r => setTimeout(r, 200));
      return {map: (document.getElementById('vmAutoMap') || {}).innerText || '', table: (document.getElementById('vmAutoTable') || {}).innerText || ''}; });
    if(!/Computed from AMFI NAV history/.test(k.map) || !/Upload only — no data vendor connected/.test(k.map)) throw new Error('auto map: ' + k.map);
    const line = n => (k.table.split('\n').find(l => l.indexOf(n) === 0) || '');
    if(!/900001\tFlexi Cap\tZZ One Mutual Fund\t(9\.9\d|10\.\d\d)%\t10\.00%\t10\.00%\tUploaded/.test(line('ZZ Flexicap Fund Regular Growth'))
      || !/Not matched/.test(line('ZZ Balanced Advantage Fund'))) throw new Error('auto table:\n' + k.table);
    return 'template: 6 sheets, framework rows listed with no values; upload: ' + JSON.stringify(c) + '; auto-fill check shown';
  });

  await t.step('2b. "Download pre-filled (live data)": the upload carried, the book’s schemes added, AMC / category from BOSS, NAV returns for reference, and it reads back', async () => {
    const r = await t.eval(async () => {
      const real = downloadXlsx; let got = null; downloadXlsx = (sheets, name) => { got = {name, sheets: sheets.map(s => ({name: s.name, rows: s.rows}))}; return 1; };
      try { await riaVmTemplateLive(); } finally { downloadXlsx = real; }
      const back = got && riaVmParse(await workbookSheets(new File([xlsxWrite(got.sheets)], 'zz.xlsx')));
      navigate('settings', 'valuematrix'); const btn = document.getElementById('vmPrefillBtn');
      return {got, msg: riaVm.msg, back: back && back.sheet, found: back && back.found, btn: btn ? btn.textContent : ''};
    });
    const g = r.got, sh = n => g.sheets.find(x => x.name === n).rows;
    if(!g || !/^Value_Matrix_Prefilled_\d{2}-\d{2}-\d{4}\.xlsx$/.test(g.name) || g.sheets.map(x => x.name).join() !== 'About,Schemes,Sectors,Themes,Returns,Framework,Live_NAV_Returns')
      throw new Error(JSON.stringify(g).slice(0, 1500));
    const S = sh('Schemes'), head = S[0], row = rx => S.find(x => rx.test(x[0])) || [], col = n => head.indexOf(n);
    const flex = row(/^ZZ Flexicap/), lm = row(/^ZZ Large & Mid/), baf = row(/^ZZ Balanced/), unl = row(/^ZZ Unlisted/), pp = row(/^Parag Parikh/);
    if(head[head.length - 1] !== 'Filled by BOSS' || flex[col('AMC')] !== 'ZZ AMC One' || flex[col('Equity %')] !== 97 || flex[col('Large Cap %')] !== 65.1 || !/^Uploaded · AMFI 900001$/.test(flex[head.length - 1])
      || lm[col('AMC')] !== 'ZZ AMC Two' || !/^Uploaded/.test(lm[head.length - 1]) || !/not held in the book/.test(baf[head.length - 1])
      || unl[col('AMC')] !== 'ZZ AMC Three' || unl[col('SEBI Category')] !== 'Small Cap' || !/^New — in the book, not in the upload · AMC \/ category \/ type: Scheme master/.test(unl[head.length - 1]) || unl[col('Equity %')] !== ''
      || !pp[col('AMC')] || !/AMFI scheme list/.test(pp[head.length - 1]) || !/AMFI 122640/.test(pp[head.length - 1])
      || S.some(x => /sleeve|^Unclassified|^Others/i.test(x[0])) || S.filter(x => /^ZZ Large & Mid/.test(x[0])).length !== 1) throw new Error(JSON.stringify(S));
    // nothing about a client, and no holding values, in the file
    if(/Zzvm|70000|199308/.test(JSON.stringify(g.sheets))) throw new Error('client data in the file');
    const sec = sh('Sectors'), bm = sec[sec.length - 1], si = n => sec[0].indexOf(n);
    if(sec[0].length !== 2 + 12 || bm[0] !== 'Broader Market' || bm[si('Energy')] !== 7.1 || (sec.find(x => /^ZZ Flexicap/.test(x[0])) || [])[si('Financial Services')] !== 30 || !sec.some(x => /^ZZ Unlisted/.test(x[0])))
      throw new Error(JSON.stringify(sec));
    const nav = sh('Live_NAV_Returns'), nf = nav.find(x => /^ZZ Flexicap/.test(x[0])) || [];
    if(nf[2] !== '900001' && nf[2] !== 900001 || !(Math.abs(nf[nav[0].indexOf('1Y')] - 10) < 0.2) || sh('Returns').length !== 8 || sh('Framework').length !== fw.length) throw new Error(JSON.stringify({nav, ret: sh('Returns').length}));
    // reads back through the tab's reader: the live sheet and the "Filled by BOSS" column ignored
    const b = r.back, bf = (b.schemes || []).find(x => /^ZZ Flexicap/.test(x.name)) || {};
    if(r.found.join() !== 'about,schemes,sectors,themes,returns,framework' || b.schemes.length !== S.length - 1 || bf.eq !== 97 || bf.small !== 20.1 || bf.remarks !== 'In-line' || bf.comment !== ''
      || b.sectors.length !== 3 || b.themes.length !== 3 || b.returns.length !== 7 || b.framework.length !== fw.length - 1 || b.source !== 'ZZ Value Research' || b.asOf !== '2026-11-30')
      throw new Error(JSON.stringify(b).slice(0, 2000));
    if(!/^⬇ Pre-filled workbook downloaded — \d+ schemes \(\d+ from the book, 3 from the upload\)/.test(r.msg) || !/⬇ Download pre-filled \(live data\)/.test(r.btn)) throw new Error(r.msg + ' | ' + r.btn);
    return (S.length - 1) + ' schemes (upload kept, book’s new ones added, sleeves left out); AMC from the master / AMFI; sectors carried + Broader Market; NAV returns on a sheet the reader ignores; no client data; reads back';
  });

  t.section('the report');
  let rep;
  await t.step('3. "value matrix report <client>": summary, look-through, framework review — each figure worked by hand', async () => {
    await fresh();
    rep = await ask('value matrix report Zzvm Rameshwar');
    has(rep, 'Left out of this mutual fund review: Stocks ₹25,000 (multi-asset holdings that are not mutual funds).');
    if(/ZZ Steel/.test(rep.content)) throw new Error('the stock is in the mutual fund review');
    const a = rep;
    if(a.engine !== 'valuematrix') throw new Error('engine ' + a.engine + ': ' + a.content.slice(0, 600));
    has(a, '## Value Matrix report — Zzvm Rameshwar');
    has(a, 'Risk profile: **Aggressive**'); has(a, 'across 3 holdings'); has(a, '90.9% of the value matched');
    has(a, '| ZZ Unlisted Opportunities Fund ⚠ | Equity | Small Cap |');
    has(a, 'Category / MF type / AMC — Uploaded: 2 · Scheme master: 1;');
    has(a, 'Returns — Uploaded: 2 · Not available: 1; benchmark, category average and rank: uploaded only');
    has(a, '| ZZ Flexicap Fund - Regular Plan - Growth | Equity | Flexi Cap |');
    has(a, '| ZZ Large & Mid Cap Fund Direct Growth | Equity | Large & Mid Cap |');
    /* 0.7 × 97 + 0.3 × 95; invits 0.3 × 2; debt 3 */
    has(a, 'Equity 96.4% · Foreign equity 0.0% · Gold/Commodities 0.0% · InvITs 0.6% · Debt & others 3.0%');
    /* equity-weighted: (67,900 × 65.1 + 28,500 × 46.2) / 96,400 … */
    has(a, '**Market cap (equity):** Large 59.5% · Mid 21.7% · Small 18.8% — broader market 70.0% / 18.0% / 12.0%');
    has(a, '| Equity Allocation | Overweight in Equity | Reduce allocation to equity |');
    has(a, '| Market Cap Review | Overweight in Small and Midcap | Reduce incremental allocation to Small and Midcaps |');
    has(a, 'appears higher than the valuation-based allocation of 82.0%');
    has(a, 'Small & Mid 40.5% vs framework 16.0% (band 8.5%–31.0%): appears high');
    /* themes: FMCG 4.7 vs 5.5 → NW vs OW; IT 7.7 vs 6.2 → NW vs OW; Metal 0.9 vs 3.3 → UW = UW; Energy 12.3 vs 8 → OW vs UW */
    has(a, '| FMCG | 4.7% | 5.5% | NW | OW | Marginal Deviation |');
    has(a, '| IT | 7.7% | 6.2% | NW | OW | Marginal Deviation |');
    has(a, '| Metal | 0.9% | 3.3% | UW | UW | In-line |');
    has(a, '| Energy | 12.3% | 8.0% | OW | UW | Subject to review |');
    has(a, '| Sectoral Review | 1 theme opposite to the valuation framework | Review the opposing themes |');
    has(a, 'Single AMC exposure above 40% (ZZ AMC One 63.6%)');
    has(a, 'No holding in foreign equities'); has(a, 'No allocation to gold');
    has(a, '1 holding (9.1% of value) not in the uploaded Value Matrix sheet');
    if(a.actions[0] !== '📄 Value Matrix report (PDF)') throw new Error('actions ' + a.actions.join());
    return 'look-through 96.4% equity; mcap 59.5 / 21.7 / 18.8; 4 theme verdicts; 3 summary rows';
  });

  t.section('routing');
  await t.step('4. Hinglish, no client, "what is", and the portfolio review route', async () => {
    const out = [];
    for(const q of ['Zzvm Rameshwar ka value matrix bana do', 'Zzvm Rameshwar value matrix pdf', 'valuematrix report for Zzvm Rameshwar']){
      await fresh(); const a = await ask(q);
      if(a.engine !== 'valuematrix' || a.content.indexOf('## Value Matrix report — Zzvm Rameshwar') < 0) throw new Error(q + ' → ' + a.engine + ': ' + a.content.slice(0, 300));
      out.push(q);
    }
    await fresh();
    const n = await ask('value matrix report');
    if(n.engine !== 'valuematrix' || n.content.indexOf('Which client’s **Value Matrix report**') < 0) throw new Error('no client: ' + n.content.slice(0, 300));
    await fresh();
    const w = await ask('what is value matrix?');
    if(w.engine === 'valuematrix') throw new Error('"what is value matrix?" was taken: ' + w.content.slice(0, 300));
    await fresh();
    const d = await ask('portfolio review Zzvm Rameshwar');
    if(d.engine === 'valuematrix' || /Value Matrix report/.test(d.content)) throw new Error('portfolio review was taken over');
    return out.length + ' asks → the report; no client → "which client"; "what is" and "portfolio review" left alone';
  });

  await t.step('5. the PDF: house cover, every section, disclaimer and approval', async () => {
    await fresh();
    await ask('value matrix report Zzvm Rameshwar');
    const r = await t.eval(async () => {
      const ti = ai.turns.map((x, i) => x.vm ? i : -1).filter(i => i >= 0).pop();
      const real = downloadPdf; let got = null;
      downloadPdf = (blocks, file, opts) => { got = {file, blocks, raw: pdfRender(blocks, opts)}; };
      try { await riaVmPdf(ti); } finally { downloadPdf = real; }
      const text = (got.raw.match(/\((?:\\.|[^\\)])*\) Tj/g) || []).map(s => s.slice(1, -4).replace(/\\([0-7]{3})/g, (m, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\(.)/g, '$1')).join(' ');
      window.__vmPdf = got.raw;
      return {file: got.file, types: got.blocks.map(b => b.t), pages: (got.raw.match(/\/Type \/Page\b/g) || []).length, text};
    });
    const want = [/Value Matrix Portfolio/, /Zzvm Rameshwar/, /Risk profile: Aggressive/, /Review summary/, /Portfolio summary/, /Mutual fund category wise allocation/, /AMC wise allocation/,
      /Asset allocation and market cap break-up \(scheme wise\)/, /portfolio level/, /Macro-economic sector allocation/, /Portfolio market cap allocation/, /1\. Portfolio.s equity allocation review/,
      /2\. Portfolio.s market cap tilt review/, /3\. Portfolio.s sectoral tilt review/, /Subject to review/, /Scheme quartile ranking/, /Important points to remember/, /Portfolio returns/,
      /Portfolio growth \(back-test\)/, /Broader benchmark \(uploaded\)/, /5\.16%/, /Returns . ZZ Flexicap Fund Regular Growth/, /TRAILING/, /Data sources/, /Disclaimer · Advisor approval/, /human advisor/, /Trim \/ Reduce/, /59\.5%/, /40\.5%/];
    const miss = want.filter(x => !x.test(r.text));
    if(!/^Value_Matrix_Zzvm_Rameshwar_\d{4}-\d{2}-\d{2}\.pdf$/.test(r.file) || r.types[0] !== 'cover' || r.pages < 4 || miss.length)
      throw new Error('missing ' + miss.join(' ') + ' ' + JSON.stringify({file: r.file, pages: r.pages, types: r.types}) + '\n' + r.text.slice(0, 1500));
    if(process.env.VM_SHOTS){ const raw = await t.eval(() => Array.from(window.__vmPdf, c => c.charCodeAt(0) & 0xFF)); fs.writeFileSync(path.join(process.env.VM_SHOTS, 'value-matrix.pdf'), Buffer.from(raw)); }
    /* the cover carries the report's name alone (07-12-2026): no firm line or tagline above it */
    if(/Value Matrix Portfolio Review|RIA AI · Value Matrix|Finowise · Freedom LifeX/.test(r.text.replace(/\\267/g, '·'))) throw new Error('cover still has the firm / tagline: ' + r.text.slice(0, 300));
    if(BAD.test(r.text)) throw new Error('order word in the PDF: ' + r.text.match(new RegExp('.{60}' + BAD.source + '.{60}'))[0]);
    if(/[A-Z]{5}[0-9]{4}[A-Z]/.test(r.text)) throw new Error('a PAN-shaped value in the PDF');
    return r.file + ': ' + r.pages + ' pages, ' + r.types.length + ' blocks';
  });

  await t.step('5b. platform totals only: the reason and the fix, no hollow PDF; a sleeve beside a scheme is named, never an "Other" AMC', async () => {
    const a = await ask('value matrix report Zzvm Sleeveonly');
    if(a.engine !== 'valuematrix' || !/no \*\*scheme-wise\*\* holdings/.test(a.content) || !/Others ₹1,99,308/.test(a.content) || !/no report was made/.test(a.content)
      || a.actions.some(l => /PDF/.test(l))) throw new Error(JSON.stringify(a).slice(0, 900));
    const b = await ask('value matrix report Zzvm Mixedbag');
    if(b.engine !== 'valuematrix' || !/## Value Matrix report — Zzvm Mixedbag/.test(b.content) || !/40\.0% of the value is a platform total with no scheme names \(Others\)/.test(b.content)
      || /Single AMC exposure above 40% \(Other /.test(b.content) || !b.actions.some(l => /PDF/.test(l))) throw new Error(b.content.slice(0, 2000));
    return 'sleeve-only: reason + upload steps, no PDF; mixed: report with the sleeve named';
  });

  await t.step('5c. the back-test and key ratios from NAV history: CAGR, growth multiple, ₹100 chart, 3-year ratios vs the Nifty 500, in chat and the PDF', async () => {
    await fresh();
    const a = await ask('value matrix report Zzvm Rameshwar');
    const r = await t.eval(async () => {
      const ti = ai.turns.map((x, i) => x.vm ? i : -1).filter(i => i >= 0).pop(), turn = ai.turns[ti];
      const real = downloadPdf; let got = null;
      downloadPdf = (blocks, file, opts) => { got = {blocks, raw: pdfRender(blocks, opts)}; };
      try { await riaVmPdf(ti); } finally { downloadPdf = real; }
      const text = (got.raw.match(/\((?:\\.|[^\\)])*\) Tj/g) || []).map(s => s.slice(1, -4).replace(/\\([0-7]{3})/g, (m, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\(.)/g, '$1')).join(' ');
      const ratios = got.blocks.find(b => b.t === 'table' && b.cols && b.cols[1] && b.cols[1].label === 'Mean return');
      const perfReq = [...riaVmPerfCache.keys()].map(k => JSON.parse(k)).filter(k => k[0].some(x => /Unlisted/.test(x.name))).pop();
      return {charts: (turn.charts || []).map(c => ({kind: c.kind, series: c.series.map(s => s.name + ':' + s.points.length), labels: c.xLabel.filter(Boolean)})),
        svg: !!document.querySelector('.ai-msgs svg.ria-line, svg.ria-line'), lines: got.blocks.filter(b => b.t === 'lines').length,
        ratios: ratios ? ratios.rows.map(x => x.slice(0, 8)) : null, text, perfReq};
    });
    // weights 70 / 30 / 10 of ₹1,10,000; the unlisted fund is not in AMFI, so the back-test runs on the other two (10% and 8% a year)
    const m = a.content.match(/\*\*Portfolio returns\*\* \(back-test of today’s allocation, Nov 2021 – Nov 2026\): CAGR \*\*(\d+\.\d\d)%\*\* · growth multiple \*\*(\d\.\d\d)x\*\* · 1Y (\d+\.\d\d)% · 3Y (\d+\.\d\d)% · 5Y (\d+\.\d\d)% — Nifty 500 \(price index\) 1Y/);
    if(!m || Math.abs(+m[1] - 9.44) > 0.1 || Math.abs(+m[2] - 1.57) > 0.02 || Math.abs(+m[3] - 9.44) > 0.15) throw new Error((m || []).join(' ') + '\n' + a.content.slice(0, 3000));
    if(!/\*\*Key ratios \(last 3 years, monthly\):\*\* mean return \d+\.\d\d% · std deviation \d+\.\d\d% · Sharpe [-\d.]+ · beta [-\d.]+ · up \/ down capture/.test(a.content)
      || !/risk-free rate: 5\.25% \(RBI policy repo rate \(live, \d{4}-\d\d-\d\d\)\)/.test(a.content)) throw new Error(a.content.slice(0, 3000));
    // nothing about the client went to the server: names, ISINs and % weights only
    const req = r.perfReq;
    if(!req || JSON.stringify(req).match(/Zzvm|70000|30000|110000/) || req[0].map(x => x.weight).join() !== '63.64,27.27,9.09' || req[1] !== null) throw new Error(JSON.stringify(req));
    if(r.charts.length !== 1 || r.charts[0].kind !== 'line' || r.charts[0].series.join() !== 'Portfolio (back-test):21,Nifty 500 (price index):21' || r.charts[0].labels.length < 5 || !r.svg)
      throw new Error(JSON.stringify(r.charts) + ' svg ' + r.svg);
    const names = (r.ratios || []).map(x => x[0]).join(' | ');
    if(r.lines !== 1 || !r.ratios || r.ratios.length !== 4 || !/^ZZ Flexicap.* \| ZZ Large & Mid.* \| Portfolio \(today’s allocation\) \| Nifty 500 \(price index\)$/.test(names)
      || r.ratios[3][7] !== '1.00') throw new Error(JSON.stringify(r.ratios));
    const want = [/Key ratios \(last 3 years\)/, /CAGR/, /Growth multiple/i, /Portfolio growth \(back-test\)/, /Broader benchmark \(uploaded\)/, /Composite benchmark/, /applies the current percentage-wise allocation/,
      /Not shown: ZZ Unlisted Opportunities Fund \(not found in AMFI.?s NAV list\)/, /Risk-free rate: 5\.25%/];
    const miss = want.filter(w => !w.test(r.text));
    if(miss.length) throw new Error('PDF missing ' + miss.join(' ') + '\n' + r.text.slice(0, 3000));
    return 'CAGR ' + m[1] + '%, ' + m[2] + 'x, chart 21 points × 2, ratios for 2 schemes + portfolio + index (beta 1.00), rf 5.25% from RBI; only names / ISINs / % weights sent';
  });

  await t.step('5d. holdings saved with a folio number for a name (an upload read before BOSS knew its layout) are shown under the scheme their ISIN names; the folio is never sent', async () => {
    await t.eval(async () => {
      const c = {id: uid('CMS'), cmsName: 'Zzvm Foliofolk', rmName: currentUser, branch: (DB.config.branches || ['Varanasi'])[0], riskProfile: 'Aggressive', createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c);
      DB.platformHoldings.push({id: uid('PFH'), clientId: c.id, platform: 'nj', schemeName: '*90000001', isin: 'INF000ZZ0001', invested: 40000, current: 60000});
      DB.platformHoldings.push({id: uid('PFH'), clientId: c.id, platform: 'nj', schemeName: '90000002/11', isin: 'INF000ZZ0002', invested: 30000, current: 40000});
      await save('clients'); await save('platformHoldings');
      riaVmAutoCache.clear(); riaVmPerfCache.clear();
      window.__sent = []; window.__realFetch = window.__realFetch || window.fetch;
      window.fetch = (u, o) => { if(/value-matrix\/(auto|perf)/.test(String(u))) window.__sent.push(String(o && o.body || '')); return window.__realFetch(u, o); };
    });
    await fresh();
    let a;
    try { a = await ask('value matrix report Zzvm Foliofolk'); }
    finally { await t.eval(() => { window.fetch = window.__realFetch; }); }
    const sent = await t.eval(() => window.__sent.join('\n'));
    if(a.engine !== 'valuematrix') throw new Error(a.content.slice(0, 800));
    /* both under the workbook's own names: the first matched on its ISIN, the second through the name AMFI gives its ISIN */
    has(a, '| ZZ Flexicap Fund Regular Growth | Equity | Flexi Cap | ₹60,000 | 60.0% |');
    has(a, '| ZZ Large & Mid Cap Fund - Regular Plan - Growth Option | Equity | Large & Mid Cap | ₹40,000 | 40.0% |');
    if(/90000001|90000002/.test(a.content)) throw new Error('a folio in the answer: ' + a.content.slice(0, 1500));
    if(!sent || /90000001|90000002|Foliofolk|60000|40000/.test(sent) || !/INF000ZZ0001/.test(sent)) throw new Error('sent: ' + sent.slice(0, 600));
    return 'both shown and matched by scheme name (ISIN → workbook, ISIN → AMFI name → workbook); only ISINs and % weights went to the server';
  });

  await t.step('5e. 1Y / 3Y / 5Y quartiles worked out by BOSS within the SEBI category where the workbook gives none — same plan, growth option only, a short history out of the longer horizons', async () => {
    await t.eval(async () => {
      const c = {id: uid('CMS'), cmsName: 'Zzvm Quartilia', rmName: currentUser, branch: (DB.config.branches || ['Varanasi'])[0], riskProfile: 'Aggressive', createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c);
      [['ZZ Peer Mid Cap 7 Fund - Regular Plan - Growth', 'INF000ZZP007', 50000], ['ZZ Peer Mid Cap 10 Fund - Regular Plan - Growth', 'INF000ZZP010', 30000], ['ZZ Peer Mid Cap 1 Fund - Regular Plan - Growth', '', 20000]]
        .forEach(([n, isin, v]) => DB.platformHoldings.push({id: uid('PFH'), clientId: c.id, platform: 'nj', schemeName: n, isin, invested: v * 0.8, current: v}));
      await save('clients'); await save('platformHoldings');
      riaVmQuartCache.clear();
      window.__sent = []; window.__realFetch = window.__realFetch || window.fetch;
      window.fetch = (u, o) => { if(/value-matrix\/quartiles/.test(String(u))) window.__sent.push(String(o && o.body || '')); return window.__realFetch(u, o); };
    });
    await fresh();
    let a;
    try { a = await ask('value matrix report Zzvm Quartilia'); }
    finally { await t.eval(() => { window.fetch = window.__realFetch; }); }
    const sent = await t.eval(() => window.__sent.join('\n'));
    /* ten regular growth peers at 5% … 14% a year (+ the 2024 one at 20% for 1Y only): 11% is 4th of 10 over 3Y / 5Y (Q2) and 5th of 11
       over 1Y (Q2); 14% is 1st (Q1) and 2nd of 11 over 1Y (Q1); 5% is last (Q4). The direct plan and the IDCW option (30%) are not peers. */
    has(a, '**Quartiles 1Y · 3Y · 5Y** (Q1 top … Q4 bottom; * worked out by BOSS within the SEBI category): ZZ Peer Mid Cap 7 Fund - Regular Plan - Growth Q2* · Q2* · Q2*; ZZ Peer Mid Cap 10 Fund - Regular Plan - Growth Q1* · Q1* · Q1*; ZZ Peer Mid Cap 1 Fund - Regular Plan - Growth Q4* · Q4* · Q4*.');
    has(a, 'Computed by BOSS (1Y / 3Y / 5Y, ranked within the SEBI category, same plan, growth option, AMFI NAV): 3');
    if(!sent || /Quartilia|50000|30000|20000/.test(sent) || !/INF000ZZP007/.test(sent)) throw new Error('sent: ' + sent.slice(0, 500));
    const j = await t.eval(async () => (await fetch('/api/ria/value-matrix/quartiles', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({items: [{name: '', isin: 'INF000ZZP007'}]})})).json());
    const q = j.results[0];
    if(q.peers !== 11 || q.plan !== 'Regular' || q.category !== 'Mid Cap' || JSON.stringify(q.quartiles) !== JSON.stringify({'1Y': {q: 'Q2', rank: 5, of: 11, ret: q.quartiles['1Y'].ret}, '3Y': {q: 'Q2', rank: 4, of: 10, ret: q.quartiles['3Y'].ret}, '5Y': {q: 'Q2', rank: 4, of: 10, ret: q.quartiles['5Y'].ret}})
      || Math.abs(q.quartiles['5Y'].ret - 11) > 0.1) throw new Error(JSON.stringify(q));
    const r = await t.eval(async () => {
      const ti = ai.turns.map((x, i) => x.vm ? i : -1).filter(i => i >= 0).pop();
      const real = downloadPdf; let got = null;
      downloadPdf = (blocks, file, opts) => { got = {blocks, raw: pdfRender(blocks, opts)}; };
      try { await riaVmPdf(ti); } finally { downloadPdf = real; }
      const tb = got.blocks.find(b => b.t === 'table' && b.cols && b.cols[2] && b.cols[2].label === '1Y');
      return {rows: tb ? tb.rows.map(x => x.slice(0, 5).join(' | ')) : null, note: got.blocks.some(b => b.t === 'p' && /^\* Worked out by BOSS/.test(b.text || ''))};
    });
    if(!r.rows || r.rows.join(' / ') !== 'ZZ Peer Mid Cap 7 Fund - Regular Plan - Growth | 50.0% | Q2* | Q2* | Q2* / ZZ Peer Mid Cap 10 Fund - Regular Plan - Growth | 30.0% | Q1* | Q1* | Q1* / ZZ Peer Mid Cap 1 Fund - Regular Plan - Growth | 20.0% | Q4* | Q4* | Q4*' || !r.note)
      throw new Error(JSON.stringify(r));
    return 'Q2 / Q1 / Q4 among 10–11 regular growth peers (direct and IDCW left out; the 2024 launch counted for 1Y only), in chat and the PDF with the * note; only ISINs / names sent';
  });

  await t.step('6. no order words in the chat answer; an empty workbook is refused and the saved one kept', async () => {
    t.expectConsole(/status of 400/);
    if(BAD.test(rep.content)) throw new Error('order word: ' + rep.content.match(new RegExp('.{40}' + BAD.source + '.{40}'))[0]);
    const r = await t.eval(async () => {
      const p = await fetch('/api/ria/value-matrix', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({file: 'empty.xlsx', schemes: []})});
      const g = await (await fetch('/api/ria/value-matrix', {headers: apiHeaders()})).json();
      return {status: p.status, kept: g.meta && g.meta.counts.schemes};
    });
    if(r.status !== 400 || r.kept !== 3) throw new Error(JSON.stringify(r));
    return 'empty upload → 400; the saved workbook still has 3 schemes';
  });
});
