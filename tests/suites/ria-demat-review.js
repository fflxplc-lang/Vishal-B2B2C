/* RIA AI — DEMAT STATEMENT: STOCK RATING MATRIX & CLEANUP ROADMAP (30-11-2026).

   An anonymised NSDL / ICICI Bank demat statement (built here as a PDF):
   header with two holders, PAN, DP and client ID, statement date and
   period, "Nomination Availed : NO" and the portfolio value; transacted
   ISINs (opening balance, a credit, the closing balance), an old ISIN that
   closes at 0 after a sub-division, the "no transactions" table (stocks,
   gold and silver ETFs, an unlisted scrip, a distressed penny stock, a
   micro-tail stock), and corporate benefits (two interim dividends). The
   firm's Trendlyne export is a recorded sheet uploaded through Setup.

   Steps:
     1. Setup → Trendlyne Stock Scores: the export is read and kept; the
        tab shows it; without a session the route refuses.
     2. the statement: only closing balances (no double count), the 0-closing
        ISIN left out, the non-transacted table with prices, benefits, the
        header (account masked, nomination NO), reconciliation with the
        portfolio value.
     3. the ratings: Quality from RoE / RoA / Piotroski / D/E, the composite
        exactly 0.30·D + 0.30·Q + 0.20·V + 0.20·T, gold & silver over 10%
        trimmed by the excess, unlisted / distressed / micro-tail fallbacks,
        a stock missing from the sheet unrated, the value-weighted
        composite; only the four advisory signals.
     4. chat, workbook (.xlsx / .csv) and the Executive PDF: every section,
        no order words, no PAN or account number.
     5. no sheet loaded: every stock unrated (never an invented score).

   Synthetic data only (ZZ …). */
const fs = require('fs');
const http = require('http');
const {suite} = require('../lib/harness');
const PORT = Number(process.env.BOSS_PORT || 3000);
const BAD = /\b(Buy|BUY|buy|Sell|SELL|sell)\b/;
const PAN = 'ZZZPK1234K', CLIENT_ID = '98765432', DP_ID = 'IN300214';
const TL = ['Stock Name,NSE Code,ISIN,Sector Name,Industry Name,Durability Score,Valuation Score,Momentum Score,ROE Annual %,ROA Annual %,PE TTM Price to Earnings,Price to Book Value,Piotroski Score,Total Debt to Total Equity Annual,Status',
  'Reliance Industries Ltd,RELIANCE,INE002A01018,Energy,Oil & Gas Refining,80,45,60,9,4.5,27,2.2,6,0.4,',
  'HDFC Bank Ltd,HDFCBANK,INE040A01034,Banking & Finance,Private Bank,85,55,65,16,1.9,19,2.8,7,0,',
  'ZZ Split Co Ltd,ZZSPLIT,INE999Z01029,Capital Goods,Industrial Machinery,80,70,72,22,14,18,4,8,0.1,',
  'Tata Consultancy Services Ltd,TCS,INE467B01029,Software & Services,IT Services,90,35,50,48,30,30,15,7,0,',
  'Hindustan Unilever Ltd,HINDUNILVR,INE030A01027,FMCG,Personal Products,88,30,40,20,15,55,11,6,0,',
  'Nippon India ETF Gold BeES,GOLDBEES,INF204KB17I5,,,,,70,,,,,,,',
  'ZZ Distressed Infra Ltd,ZZDIST,INE998D01015,Construction,Infrastructure,10,20,15,-40,-12,,,1,5,Under CIRP (NCLT)'].join('\n');

suite(async t => {
  await t.home();
  const last = () => t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', charts: (x.charts || []).map(c => c.title), actions: (x.actions || []).map(a => a.label), files: JSON.stringify(x.upFiles || {})}; });
  const download = async (label) => {
    const dl = t.page.waitForEvent('download', {timeout: 30000});
    await t.eval((label) => { const b = [...document.querySelectorAll('#aiTurns .ria-act')].reverse().find(x => x.textContent.trim().indexOf(label) === 0); if(!b) throw new Error('no button ' + label); b.click(); }, label);
    const d = await dl; return {name: d.suggestedFilename(), buf: fs.readFileSync(await d.path())};
  };
  const statementPdf = (header) => t.eval(([pan, cid, dp, header]) => {
    const tx = (isin, name, rows) => [{t: 'h2', text: 'ISIN : ' + isin + ' - ' + name}, {t: 'table', size: 7, cols: [{label: 'Date', w: 1.1}, {label: 'NSDL Ref', w: 1.1}, {label: 'Particulars', w: 3.2}, {label: 'Dr/Cr', w: 0.6}, {label: 'Qty', w: 0.8}, {label: 'Value', w: 1.2}], rows}];
    const nt = (isin, name, q, v) => [isin, name, q, v];
    const blocks = [{t: 'h2', text: 'NSDL Demat Account Statement - ICICI Bank Ltd (Depository Participant)'},
      {t: 'h2', text: 'First Holder : ZZ RAKESH KUMAR'}, {t: 'h2', text: 'Second Holder : ZZ SUNITA KUMAR'}, {t: 'h2', text: 'PAN : ' + pan},
      {t: 'h2', text: 'DP ID : ' + dp + '   Client ID : ' + cid}, {t: 'h2', text: 'Address : 12 ZZ Street, Pune 411001'},
      {t: 'h2', text: 'Statement Date : 31-Oct-2026'}, {t: 'h2', text: 'Statement Period : 01-Oct-2026 to 31-Oct-2026'},
      {t: 'h2', text: 'Nomination Availed : NO'}, {t: 'h2', text: 'PORTFOLIO VALUE : ₹' + (header || '10,59,200.00')}, {t: 'h2', text: 'Transactions during the period'},
      ...tx('INE002A01018', 'RELIANCE INDUSTRIES LTD', [['01-Oct-2026', '', 'Opening Balance', '', '200', '2,60,000.00'], ['14-Oct-2026', 'NSDL50001', 'By CM Settlement 2026201', 'Cr', '100', ''], ['31-Oct-2026', '', 'Closing Balance-Beneficiary Balance', '', '300', '3,90,000.00']]),
      ...tx('INE040A01034', 'HDFC BANK LTD', [['01-Oct-2026', '', 'Opening Balance', '', '150', '2,40,000.00'], ['20-Oct-2026', 'NSDL50002', 'Pledge release', 'Cr', '0', ''], ['31-Oct-2026', '', 'Closing Balance-Beneficiary Balance', '', '150', '2,55,000.00']]),
      ...tx('INE999Z01011', 'ZZ SPLIT CO LTD (OLD FV 10)', [['01-Oct-2026', '', 'Opening Balance', '', '50', '50,000.00'], ['20-Oct-2026', 'NSDL50003', 'To Sub Division', 'Dr', '50', ''], ['31-Oct-2026', '', 'Closing Balance-Beneficiary Balance', '', '0', '0.00']]),
      ...tx('INE999Z01029', 'ZZ SPLIT CO LTD', [['20-Oct-2026', 'NSDL50004', 'By Sub Division', 'Cr', '500', ''], ['31-Oct-2026', '', 'Closing Balance-Beneficiary Balance', '', '500', '50,000.00']]),
      {t: 'h2', text: 'Balances for ISINs for which no transactions were recorded during the period'},
      {t: 'table', size: 7, cols: [{label: 'ISIN', w: 1.3}, {label: 'Scrip Name', w: 4}, {label: 'Quantity', w: 0.8}, {label: 'Value', w: 1.1}], rows: [
        nt('INE467B01029', 'TATA CONSULTANCY SERVICES LTD EQ NEW FV RE.1/- (Rs. 3500.00) /- Beneficiary Balance', '10', '35,000.00'),
        nt('INE030A01027', 'HINDUSTAN UNILEVER LTD EQ NEW FV RE.1/- (Rs. 2400.00) /- Beneficiary Balance', '20', '48,000.00'),
        nt('INF204KB17I5', 'NIPPON INDIA ETF GOLD BEES (Rs. 80.00) /- Beneficiary Balance', '1500', '1,20,000.00'),
        nt('INF247L01445', 'ZZ SILVER ETF (Rs. 60.00) /- Beneficiary Balance', '1000', '60,000.00'),
        nt('INE999U01011', 'ZZ UNLISTED TECH PRIVATE LTD EQ /- Beneficiary Balance', '100', '25,000.00'),
        nt('INE998D01015', 'ZZ DISTRESSED INFRA LTD EQ (Rs. 3.20) /- Beneficiary Balance', '1000', '3,200.00'),
        nt('INE997T01012', 'ZZ TINY CO LTD EQ (Rs. 1500.00) /- Beneficiary Balance', '2', '3,000.00'),
        nt('INE155A01022', 'TATA MOTORS LTD EQ NEW FV RS.2/- (Rs. 700.00) /- Beneficiary Balance', '100', '70,000.00')]},
      {t: 'h2', text: 'Corporate Benefits'},
      {t: 'table', size: 7, cols: [{label: 'ISIN', w: 1.3}, {label: 'Scrip', w: 2}, {label: 'Nature', w: 1.3}, {label: 'Record Date', w: 1}, {label: 'Units', w: 0.6}, {label: 'Payment Date', w: 1}, {label: 'Value', w: 0.9}], rows: [
        ['INE040A01034', 'HDFC BANK LTD', 'Interim Dividend', '15-Oct-2026', '150', '25-Oct-2026', '2,925.00'],
        ['INE467B01029', 'TATA CONSULTANCY SERVICES LTD', 'Interim Dividend', '16-Oct-2026', '10', '28-Oct-2026', '110.00']]}];
    return Array.from(pdfRender(blocks, {title: 'ZZ demat'}), ch => ch.charCodeAt(0) & 0xFF);
  }, [PAN, CLIENT_ID, DP_ID, header || '']);
  const upload = async (name, bytes) => {
    await t.eval(() => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns(); });
    await t.page.setInputFiles('#riaUpFile', {name, mimeType: 'application/pdf', buffer: Buffer.from(bytes)});
    await t.wait(150);
    await t.eval(async () => { await aiSend(); });
    for(let i = 0; i < 80; i++){ if(!(await t.eval(() => ai.busy))) break; await t.wait(250); }
  };
  const review = () => t.eval(() => { const u = ai.upload; const d = u && u.up.demat && u.up.demat.review; if(!d) return {none: true, notes: u && u.up.notes};
    const by = n => d.rows.find(r => r.name.indexOf(n) === 0) || {};
    const pick = r => ({isin: r.isin, qty: r.qty, price: r.price, value: r.value, w: r.weight, s: r.scores, c: r.composite, sig: r.signal, sec: r.sector, src: r.source, why: r.why});
    return {n: d.rows.length, total: d.total, meta: d.meta, recon: d.recon, skipped: d.skipped, benefits: d.benefits, divs: d.divs, weighted: d.weighted, ratedPct: d.ratedPct, top5: d.top5, tails: d.tails,
      goldPct: d.goldPct, goldExcess: d.goldExcess, bySig: d.bySig.map(s => [s.signal, s.n, s.value]), bySector: d.bySector.map(s => [s.sector, s.pct, s.flag]),
      rows: d.rows.map(r => ({name: r.name, value: r.value, c: r.composite, s: r.scores, sig: r.signal, rated: r.rated})),
      rel: pick(by('RELIANCE')), hdfc: pick(by('HDFC')), split: pick(by('ZZ SPLIT')), tcs: pick(by('TATA CONSULTANCY')), gold: pick(by('NIPPON')), silver: pick(by('ZZ SILVER')),
      unl: pick(by('ZZ UNLISTED')), dist: pick(by('ZZ DISTRESSED')), tiny: pick(by('ZZ TINY')), tm: pick(by('TATA MOTORS'))}; });

  await t.step('1. Setup → Trendlyne Stock Scores: the export is kept and shown; the route needs a session', async () => {
    const anon = await new Promise((res) => { http.get({host: '127.0.0.1', port: PORT, path: '/api/ria/trendlyne'}, r => res(r.statusCode)).on('error', () => res(0)); });
    const r = await t.eval(async (csv) => { const j = await riaTlUpload(new File([csv], 'ZZ Trendlyne export.csv', {type: 'text/csv'}));
      navigate('settings', 'trendlyne'); await new Promise(r => setTimeout(r, 300));
      return {meta: j && j.meta, msg: riaTlAdmin.msg, table: document.querySelectorAll('#tlTable tbody tr').length, byIsin: riaTl.byIsin.size}; }, TL);
    if(anon !== 401 || !r.meta || r.meta.rows !== 7 || r.table !== 7 || r.byIsin !== 7 || !/durability/.test(r.meta.columns.join()) || !/piotroski/.test(r.meta.columns.join()))
      throw new Error(JSON.stringify({anon, r}));
    return 'no session → 401; ' + r.msg;
  });

  await t.step('2. the statement: closing balances only, the 0-closing ISIN left out, the no-transaction table, benefits, header, reconciliation', async () => {
    await upload('ZZ NSDL Demat Statement Oct 2026.pdf', await statementPdf());
    const d = await review();
    t.d = d;
    if(d.none) throw new Error('not read as a demat statement: ' + JSON.stringify(d.notes));
    if(d.n !== 11 || d.total !== 1059200) throw new Error('rows / total: ' + d.n + ' / ' + d.total + ' ' + JSON.stringify(d.rows.map(r => r.name + ' ' + r.value)));
    if(d.rel.qty !== 300 || d.rel.value !== 390000 || d.rel.price !== 1300 || d.hdfc.qty !== 150 || d.split.qty !== 500 || d.split.isin !== 'INE999Z01029') throw new Error('transacted: ' + JSON.stringify({rel: d.rel, hdfc: d.hdfc, split: d.split}));
    if(d.skipped.length !== 1 || d.skipped[0].isin !== 'INE999Z01011') throw new Error('zero closing: ' + JSON.stringify(d.skipped));
    if(d.tcs.qty !== 10 || d.tcs.price !== 3500 || d.tcs.value !== 35000 || !/^TATA CONSULTANCY SERVICES LTD$/.test(d.rows.find(r => /CONSULTANCY/.test(r.name)).name) || d.tm.price !== 700 || d.unl.price !== 250)
      throw new Error('non-transacted: ' + JSON.stringify({tcs: d.tcs, tm: d.tm, unl: d.unl}));
    if(d.benefits.length !== 2 || d.divs !== 3035 || d.benefits[0].nature !== 'Interim Dividend' || d.benefits[0].units !== 150 || d.benefits[0].recordDate !== '15-Oct-2026' || d.benefits[0].paymentDate !== '25-Oct-2026')
      throw new Error('benefits: ' + JSON.stringify(d.benefits));
    const m = d.meta;
    if(m.holders.join() !== 'ZZ RAKESH KUMAR,ZZ SUNITA KUMAR' || m.account !== '••••5432' || m.nomination !== 'NO' || m.portfolioValue !== 1059200 || m.statementDate !== '31-Oct-2026' || m.period !== '01-Oct-2026 to 31-Oct-2026')
      throw new Error('header: ' + JSON.stringify(m));
    if(!d.recon || !d.recon.ok || d.recon.diff !== 0) throw new Error('reconciliation: ' + JSON.stringify(d.recon));
    const off = await t.eval(async (bytes) => { const pages = await MaExtract.pdfPages(new Uint8Array(bytes).buffer); const st = riaDematParse(pages);
      const d = riaDematReview(st, riaTl); return {recon: st.recon, alert: riaDematAlerts(d).find(a => /Reconciliation/.test(a)) || ''}; }, await statementPdf('10,60,000.00'));
    if(off.recon.ok || off.recon.diff !== -800 || !/holdings add up to ₹10,59,200 but the statement’s portfolio value is ₹10,60,000/.test(off.alert)) throw new Error('mismatch: ' + JSON.stringify(off));
    return 'a statement saying ₹10,60,000 is flagged (difference −₹800); ' + '11 holdings, ₹10,59,200 = the statement\'s portfolio value; RELIANCE 300 from the closing balance (not 200 + 100 + 300); old ZZ SPLIT ISIN (closing 0) left out; 2 dividends ₹3,035; account ••••5432; nomination NO';
  });

  await t.step('3. the ratings: quality, the exact composite, gold over 10%, fallbacks, unrated, weighted score, the four signals', async () => {
    const d = t.d;
    if(d.hdfc.s.d !== 8.5 || d.hdfc.s.v !== 5.5 || d.hdfc.s.t !== 6.5 || d.hdfc.s.q !== 7.1 || d.hdfc.c !== 7.08) throw new Error('HDFC: ' + JSON.stringify(d.hdfc));
    for(const r of d.rows.filter(r => r.s.d != null && r.s.q != null && r.s.v != null && r.s.t != null)){
      const want = Math.round((0.30 * r.s.d + 0.30 * r.s.q + 0.20 * r.s.v + 0.20 * r.s.t) * 100) / 100;
      if(Math.abs(r.c - want) > 0.005) throw new Error('composite of ' + r.name + ': ' + r.c + ' ≠ ' + want);
    }
    if(d.split.sig !== 'Accumulate / Core Add' || d.rel.sig !== 'Trim / Reduce' || d.hdfc.sig !== 'Trim / Reduce' || d.tcs.sig !== 'Hold') throw new Error('signals: ' + JSON.stringify({split: d.split.sig, rel: d.rel.sig, hdfc: d.hdfc.sig, tcs: d.tcs.sig}));
    if(Math.abs(d.goldPct - 16.99) > 0.01 || d.goldExcess !== 74080 || d.gold.sig !== 'Trim / Reduce' || d.silver.sig !== 'Trim / Reduce' || d.gold.sec !== 'Commodities / Gold ETF' || !/fallback — gold/.test(d.silver.src) || !/16\.99% of the portfolio — above the 10% cap/.test(d.gold.why))
      throw new Error('gold: ' + JSON.stringify({goldPct: d.goldPct, ex: d.goldExcess, gold: d.gold, silver: d.silver}));
    if(d.unl.sig !== 'Hold' || d.unl.c !== null || d.unl.sec !== 'Unlisted / Illiquid' || !/liquidity event/.test(d.unl.why)) throw new Error('unlisted: ' + JSON.stringify(d.unl));
    if(d.dist.sig !== 'Switch / Cleanup-Exit Review' || !/Under CIRP/.test(d.dist.why) || d.tiny.sig !== 'Switch / Cleanup-Exit Review' || !/Micro-tail/.test(d.tiny.why)) throw new Error('distressed / tail: ' + JSON.stringify({dist: d.dist, tiny: d.tiny}));
    if(d.tm.c !== null || d.tm.sig !== 'Hold' || !/^unrated — not in the Trendlyne sheet/.test(d.tm.src)) throw new Error('unrated: ' + JSON.stringify(d.tm));
    const rated = d.rows.filter(r => r.c != null), v = rated.reduce((n, r) => n + r.value, 0);
    const want = Math.round(rated.reduce((n, r) => n + r.value * r.c, 0) / v * 100) / 100;
    if(d.weighted.c !== want || rated.length !== 8 || d.tails !== 2) throw new Error('weighted: ' + JSON.stringify({w: d.weighted, want, rated: rated.length, tails: d.tails}));
    const sig = Object.fromEntries(d.bySig.map(s => [s[0], s[1]]));
    if(JSON.stringify(sig) !== JSON.stringify({'Accumulate / Core Add': 1, 'Hold': 4, 'Trim / Reduce': 4, 'Switch / Cleanup-Exit Review': 2})) throw new Error('breakdown: ' + JSON.stringify(sig));
    if(!d.bySector.some(s => s[0] === 'Commodities / Gold ETF' && s[2] === 'Gold above 10%')) throw new Error('sector flag: ' + JSON.stringify(d.bySector));
    return 'HDFC D 8.5 · Q 7.1 · V 5.5 · T 6.5 → 7.08 (Trim: 24% weight); weighted composite ' + d.weighted.c + ' over ' + d.ratedPct + '% of value; gold & silver 16.99% → trim ₹74,080; 1 accumulate · 4 hold · 4 trim · 2 cleanup';
  });

  await t.step('4. chat, workbook and Executive PDF: every section, no order words, no PAN or account number', async () => {
    const a = await last();
    if(!/^\*\*🏦 Demat Portfolio Analysis — ZZ RAKESH KUMAR\*\*/.test(a.content) || !/\*\*11 holdings worth ₹10,59,200\*\* — matches the statement’s portfolio value/.test(a.content)
      || !/⚠ Nomination Availed: NO/.test(a.content) || !/\| Switch \/ Cleanup-Exit Review \| 2 \|/.test(a.content) || !/Corporate benefits in the period: 2 — ₹3,035/.test(a.content)
      || a.charts.join() !== 'Action breakdown,Sector exposure') throw new Error(a.content.slice(0, 1500) + ' ' + a.charts);
    const leak = [PAN, CLIENT_ID, DP_ID, '12 ZZ Street'].filter(v => a.content.includes(v) || a.files.includes(v));
    if(leak.length || BAD.test(a.content) || BAD.test(a.files)) throw new Error('leak / order word: ' + leak + ' ' + ((a.content + a.files).match(new RegExp('.{40}' + BAD.source + '.{40}')) || [])[0]);
    const wb = await download('📊 Demat workbook (.xlsx)');
    const W = await t.eval(async (b64) => { const bin = atob(b64), u = new Uint8Array(bin.length); for(let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const s = await xlsxSheets(u.buffer); return s.map(x => ({name: x.name, rows: x.rows.map(r => Array.from(r, v => v == null ? '' : v))})); }, wb.buf.toString('base64'));
    const mx = (W.find(x => x.name === 'Stock Rating Matrix') || {rows: []}).rows;
    if(W.map(x => x.name).join('|') !== 'Executive Dashboard|Stock Rating Matrix|Rebalancing Roadmap|Corporate Benefits' || mx[0].slice(0, 15).join('|') !== 'S.No|ISIN|Stock / ETF Name|Sector|Qty|Price (₹)|Market Value (₹)|Weight (%)|Durability (30%)|Quality (30%)|Valuation (20%)|Technical (20%)|Composite Score|Action Signal|Investment Rationale & Key Triggers'
      || mx.length !== 13 || mx[12][2] !== 'TOTAL PORTFOLIO' || Number(mx[12][6]) !== 1059200 || mx[1][2] !== 'RELIANCE INDUSTRIES LTD') throw new Error('workbook: ' + JSON.stringify({sheets: W.map(x => x.name), head: mx[0], n: mx.length, total: mx[mx.length - 1]}));
    if(BAD.test(JSON.stringify(W)) || [PAN, CLIENT_ID, DP_ID].some(v => JSON.stringify(W).includes(v))) throw new Error('workbook leak / order word');
    const csv = await download('📑 Rating matrix (.csv)');
    if(!/^RIA_Demat_Analysis_.*\.csv$/.test(csv.name) || csv.buf.toString('utf8').split('\n').length < 13) throw new Error('csv ' + csv.name);
    const pdf = await download('📄 Download Executive PDF');
    const raw = pdf.buf.toString('latin1').replace(/\\([0-7]{3})/g, (m, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\([()\\])/g, '$1');
    const words = ['DEMAT PORTFOLIO ANALYSIS, STOCK RATING MATRIX & CLEANUP ROADMAP', 'Governance & hygiene alerts', 'Nomination: NO', '1 · Executive Dashboard & Hygiene Alerts', 'Action Recommendation Breakdown',
      '2 · Action Breakdown & Sector Exposure', 'Sector-Wise Exposure & Weighted Quality', 'Top 10 holdings & composite score', '3 · Actionable Rebalancing & Cleanup Roadmap', '4 · Full Stock Rating Matrix (Appendix)', 'TOTAL PORTFOLIO', 'Corporate benefits (dividends)',
      'High-conviction core', 'Overweight trims', 'Distressed / delisted / micro-tail cleanup', 'Human advisor & client approval is mandatory before any transaction'];
    const miss = words.filter(w => raw.indexOf(w) < 0);
    if(raw.slice(0, 4) !== '%PDF' || miss.length) throw new Error('PDF missing: ' + miss.join(', '));
    if(BAD.test(raw.replace(/\/[A-Za-z]+/g, ' ')) || [PAN, CLIENT_ID, DP_ID].some(v => raw.includes(v))) throw new Error('PDF leak / order word');
    return 'chat + 2 charts; ' + wb.name + ' (4 sheets, 11 rows + total); ' + csv.name + '; ' + pdf.name + ' (' + pdf.buf.length + ' B) with every section; no order words, PAN or account number';
  });

  await t.step('5. no Trendlyne sheet: every stock unrated, nothing invented', async () => {
    const cleared = await t.eval(async () => { const r = await fetch('/api/ria/trendlyne', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({rows: []})}); await riaTlLoad(true); return {status: r.status, n: riaTl.byIsin.size}; });
    await upload('ZZ NSDL Demat Statement Oct 2026.pdf', await statementPdf());
    const d = await review();
    const fromSheet = d.rows.filter(r => r.c != null && !/fallback/.test(JSON.stringify(r)) && r.s.d != null && r.s.d !== 8 && r.s.d !== 1);
    const srcs = await t.eval(() => ai.upload.up.demat.review.rows.map(r => r.source));
    if(cleared.status !== 200 || cleared.n !== 0 || srcs.some(s => /^Trendlyne sheet/.test(s)) || d.rel.c !== null || d.rel.sig !== 'Hold' || !/fallback — gold/.test(d.gold.src) || d.ratedPct > 25)
      throw new Error(JSON.stringify({cleared, srcs, rel: d.rel, ratedPct: d.ratedPct, fromSheet: fromSheet.length}));
    return 'sheet cleared → equities unrated (Hold, "add it to the Trendlyne export"); only the gold / silver hedge and distressed fallbacks rated (' + d.ratedPct + '% of value)';
  });
});
