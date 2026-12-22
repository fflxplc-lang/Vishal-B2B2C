/* RIA AI — THE ORDER OF THE THREE REPORTS, IN CHAT AND IN THE PDF (01-12-2026).

   Advisors read a report top to bottom as one story. This suite builds each
   report from synthetic data and reads back the order it is drawn in — the
   chat answer as it appears on screen (headings, charts, the holdings
   table) and the PDF as blocks — then checks:

     1. CRM Portfolio Analysis (the Python engine): snapshot → what stands
        out → what changed since the last analysis → holdings by value →
        next steps; the PDF the same five sections.
     2. Upload Portfolio Review (Executive Diagnostic): Stage 1 summary &
        profile → 2 where it stands (its charts inside it) → 3 structure,
        drift, stress test (its chart) → 4 playbook table then the phased
        plan (no tax in Priority 4) → 5 tax → 6 growth & governance.
     3. Demat review: dashboard & alerts (nomination, dividends) → action /
        sector breakdown (its charts) → roadmap in decision order → the full
        matrix last, as the appendix.
     4. Family Financial Plan: sections 1 → 14 with no jump, in chat and in
        the PDF, and the inner order the review asked for (tax rules →
        combined capacity → member lots → notes; retirement expenses →
        sensitivity → step-up vs flat → glide path).
     5. Page breaks: in every PDF no heading is left at the foot of a page
        apart from what it introduces, and no short table is split; the
        count without the rules is reported for comparison. The PDFs are
        written to tests/.work/report-order/ for a look.

   Each step returns the order it saw, so the report shows it.
   Synthetic data only (ZZ …). */
const path = require('path');
const fs = require('fs');
const http = require('http');
const {spawn} = require('child_process');
const {suite} = require('../lib/harness');
const PORT = Number(process.env.BOSS_PORT || 3000);
const ROOT = path.join(__dirname, '..', '..');
const ENGINE_PORT = PORT + 400;
const DBFILE = path.join(ROOT, 'tests', '.work', 'ria-order-suite-' + PORT + '.sqlite');
const OUT = path.join(ROOT, 'tests', '.work', 'report-order');
const BAD = /\b(Buy|BUY|buy|Sell|SELL|sell)\b/;
const getJson = (port, p) => new Promise((res) => { http.get({host: '127.0.0.1', port, path: p}, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => { let j = null; try { j = JSON.parse(b); } catch(e){} res({status: r.statusCode, body: j}); }); }).on('error', () => res({status: 0})); });

const MK_HEAD = ['ISIN', 'Security Name', 'Total Holding', 'Rate', 'VAR %', 'Holding Value', 'Value After VAR', 'Buy Avg', 'Notional PNL'];
const MK_ROWS = [
  ['INE002A01018', 'Reliance Industries Ltd', 300, 1300, 20, 390000, 312000, 900, 120000],
  ['INE040A01034', 'HDFC Bank Ltd', 120, 1700, 15, 204000, 173400, 1500, 24000],
  ['INE009A01021', 'Infosys Ltd', 100, 1500, 15, 150000, 127500, 1900, -40000],
  ['INE155A01022', 'Tata Motors Ltd', 150, 700, 25, 105000, 78750, 750, -7500],
  ['INF204KB17I5', 'Nippon India ETF Gold BeES', 1000, 80, 10, 80000, 72000, 60, 20000],
  ['INF204KB14I2', 'Nippon India ETF Nifty BeES', 300, 280, 10, 84000, 75600, 250, 9000],
  ['INE467B01029', 'Tata Consultancy Services Ltd', 10, 3500, 15, 35000, 29750, 3200, 3000],
  ['INE030A01027', 'Hindustan Unilever Ltd', 20, 2400, 15, 48000, 40800, 2000, ''],
  ['INE062A01020', 'State Bank of India', 50, 800, 20, 40000, 32000, '', '']];
const MK_CSV = ['Mangal Keshav Financial Services LLP', 'Client Holding Ason 28/11/2026', 'Client Code : ZZMK009', 'Client Name : ZZ Order Mangalam', '',
  MK_HEAD.join(','), ...MK_ROWS.map(r => r.join(','))].join('\n');
const TL = ['Stock Name,NSE Code,ISIN,Sector Name,Industry Name,Durability Score,Valuation Score,Momentum Score,ROE Annual %,ROA Annual %,PE TTM Price to Earnings,Price to Book Value,Piotroski Score,Total Debt to Total Equity Annual,Status',
  'Reliance Industries Ltd,RELIANCE,INE002A01018,Energy,Oil & Gas Refining,80,45,60,9,4.5,27,2.2,6,0.4,',
  'HDFC Bank Ltd,HDFCBANK,INE040A01034,Banking & Finance,Private Bank,85,55,65,16,1.9,19,2.8,7,0,',
  'Tata Consultancy Services Ltd,TCS,INE467B01029,Software & Services,IT Services,90,35,50,48,30,30,15,7,0,',
  'Hindustan Unilever Ltd,HINDUNILVR,INE030A01027,FMCG,Personal Products,88,30,40,20,15,55,11,6,0,',
  'Nippon India ETF Gold BeES,GOLDBEES,INF204KB17I5,,,,,70,,,,,,,',
  'ZZ Distressed Infra Ltd,ZZDIST,INE998D01015,Construction,Infrastructure,10,20,15,-40,-12,,,1,5,Under CIRP (NCLT)'].join('\n');

/* `want` (regexes) must appear in `seq` in this order (other items may sit between them). */
const inOrder = (seq, want) => { let k = 0; const miss = []; for(const re of want){ const j = seq.findIndex((x, i) => i >= k && re.test(x)); if(j < 0){ miss.push(String(re)); continue; } k = j + 1; } return miss; };
const nums = seq => seq.map(x => (x.match(/^[HTB]:(?:Stage )?(\d+) · /) || [])[1]).filter(Boolean).map(Number).filter((n, i, a) => i === 0 || a[i - 1] !== n);

suite(async t => {
  await t.home();
  fs.mkdirSync(OUT, {recursive: true});
  let engine = null;
  const stopEngine = async () => { if(engine){ engine.kill('SIGTERM'); engine = null; for(let i = 0; i < 25; i++){ if((await getJson(ENGINE_PORT, '/health')).status === 0) return; await t.wait(200); } } };
  /* the page-side readers: the last turn's order on screen, and a PDF's blocks with the page each landed on */
  const install = () => t.eval(() => {
    window.__ord = {
      chat(){
        const ti = ai.turns.length - 1, el = document.querySelector('#aiTurns [data-ti="' + ti + '"]');
        if(!el) return ['(turn not drawn)'];
        const out = [];
        el.querySelectorAll('.ai-bubble, .ria-chart, .ria-up').forEach(n => {
          if(n.classList.contains('ria-up')){ const h = n.querySelectorAll('.ria-chart-h > span'); out.push('T:' + (h[h.length - 1] ? h[h.length - 1].textContent.trim() : '')); return; }
          if(n.classList.contains('ria-chart')){ const h = n.querySelector('.ria-chart-h > span'); out.push('C:' + (h ? h.textContent.trim() : n.dataset.kind)); return; }
          n.querySelectorAll('b, strong').forEach(b => { const s = b.textContent.trim(); if(/^(Stage \d+|\d+) · /.test(s)) out.push('H:' + s); });
        });
        return out;
      },
      pdf(blocks, keep){
        const tr = [];
        const raw = pdfRender(blocks, {trace: tr, keep, title: 'order', footer: 'order'});
        const list = blocks.filter(Boolean), seq = [];
        list.forEach(b => {
          if(b.t === 'band') seq.push('B:' + b.text);
          else if(b.t === 'h3') seq.push('h3:' + b.text);
          else if(b.t === 'panel') seq.push('panel:' + (b.title || ''));
          else if(b.t === 'cards') seq.push('cards:' + (b.items || []).map(i => i.label).join('/'));
          else if(b.t === 'table') seq.push('table:' + ((b.cols || [])[0] || {}).label);
          else if(['divbars', 'bars', 'gbars', 'waterfall', 'lines', 'donutTable'].includes(b.t)) seq.push('chart:' + b.t);
          else if(b.t === 'banner') seq.push('banner:' + b.kicker);
        });
        const heads = {band: 1, h3: 1, h2: 1, title: 1}, orphans = [], split = [];
        tr.forEach((e, i) => { const n = tr[i + 1]; if(heads[e.t] && n && n.page > e.page) orphans.push(e.text + ' (page ' + e.page + ')'); });
        tr.forEach((e, i) => { const b = list[e.i]; if(b && b.t === 'table' && e.end > e.page && (b.rows || []).length <= 12) split.push(((b.cols || [])[0] || {}).label + ' (' + b.rows.length + ' rows)'); });
        return {seq, orphans, split, pages: tr.length ? tr[tr.length - 1].end : 0, bytes: Array.from(raw, ch => ch.charCodeAt(0) & 0xFF)};
      },
      blocksOf(kind){
        const t = ai.turns[ai.turns.length - 1];
        if(kind === 'analysis') return typeof riaEngAnalysisPdfBlocks === 'function' && t.analysis ? riaEngAnalysisPdfBlocks(t.analysis) : [];
        if(kind === 'plan') return riaPlanPdfBlocks(t.plan);
        return (t.upFiles && t.upFiles.pdf && t.upFiles.pdf.blocks) || [];
      }};
  });
  const ask = q => t.eval(async (q) => { const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
  const upload = async (name, mime, buf) => {
    await t.eval(() => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns(); });
    await t.page.setInputFiles('#riaUpFile', {name, mimeType: mime, buffer: buf});
    await t.wait(150);
    await t.eval(async () => { await aiSend(); });
    for(let i = 0; i < 80; i++){ if(!(await t.eval(() => ai.busy))) break; await t.wait(250); }
  };
  /* read both orders of the report just answered, and keep its PDF */
  const read = async (kind, file) => {
    await t.wait(200);
    const r = await t.eval(([kind]) => { const b = __ord.blocksOf(kind); return {chat: __ord.chat(), pdf: __ord.pdf(b), old: __ord.pdf(b, false), content: (ai.turns[ai.turns.length - 1] || {}).content || ''}; }, [kind]);
    fs.writeFileSync(path.join(OUT, file), Buffer.from(r.pdf.bytes));
    delete r.pdf.bytes; delete r.old.bytes;
    t.orders = t.orders || {}; t.orders[kind] = r;
    return r;
  };
  const show = r => 'CHAT ' + r.chat.join(' → ') + ' ‖ PDF ' + r.pdf.seq.filter(x => /^B:/.test(x)).join(' → ');

  try {
    await t.step('0. engine started; a synthetic family, a CRM client for the statement, and the Trendlyne sheet', async () => {
      try { fs.mkdirSync(path.dirname(DBFILE), {recursive: true}); fs.unlinkSync(DBFILE); } catch(e){}
      engine = spawn('python3', ['-m', 'ria_engine.server'], {cwd: ROOT, env: Object.assign({}, process.env, {RIA_ENGINE_PORT: String(ENGINE_PORT), RIA_ENGINE_DB: DBFILE, RIA_ENGINE_TOKEN: ''}), stdio: ['ignore', 'ignore', 'pipe']});
      let err = ''; engine.stderr.on('data', d => { err += d; });
      let h = null;
      for(let i = 0; i < 50 && !h; i++){ const r = await getJson(ENGINE_PORT, '/health'); if(r.status === 200) h = r.body; else await t.wait(200); }
      if(!h) throw new Error('the engine did not start: ' + err.slice(-400));
      await install();
      const ids = await t.eval(async (tl) => {
        aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns();
        const mk = (o) => { const c = Object.assign({id: uid('CMS'), rmName: '', branch: 'Pune', createdAt: new Date().toISOString()}, o); initState('CMS', c); DB.clients.push(c); return c; };
        const head = mk({cmsName: 'ZZ Ravi Order', dob: '1985-04-10', riskProfile: 'Moderate', clientCode: 'ZZO001', annualIncome: 2400000,
          family: [{name: 'ZZ Aarav Order', relation: 'Son', dob: '2015-06-01'}]});
        const sp = mk({cmsName: 'ZZ Meera Order', dob: '1988-09-20', clientCode: 'ZZO002', familyHeadLookup: head.id});
        mk({cmsName: 'ZZ Order Mangalam', dob: '1976-03-10', riskProfile: 'Moderately Aggressive'});
        const h = (id, c, s, inv, cur, d) => ({id, clientId: c, platform: 'Finowise', schemeName: s, invested: inv, current: cur, purchaseDate: d});
        DB.platformHoldings = (DB.platformHoldings || []).concat([h('PFH-ZZO-1', head.id, 'Quant Flexi Cap Gr Reg Plan', 300000, 420000, '2021-01-05'),
          h('PFH-ZZO-2', head.id, 'Tata Flexi Cap Reg Gr', 150000, 160000, '2022-03-05'), h('PFH-ZZO-3', head.id, 'ICICI Pru Corp Bond Gr', 100000, 112000, '2023-01-05'),
          h('PFH-ZZO-4', sp.id, 'Parag Parikh Flexi Cap Fund Regular Growth', 7500, 8100, '2025-04-05'), h('PFH-ZZO-5', sp.id, 'HDFC Balanced Advantage Fund Regular Growth', 60000, 66000, '2024-06-05')]);
        DB.platformSips = (DB.platformSips || []).concat([
          {id: 'PFS-ZZO-1', clientId: head.id, schemeName: 'Quant Flexi Cap Gr Reg Plan', monthlyAmount: 5000, startDate: '2021-01-05', sipDate: 5, status: 'Active', invested: 300000},
          {id: 'PFS-ZZO-2', clientId: sp.id, schemeName: 'Parag Parikh Flexi Cap Fund Regular Growth', monthlyAmount: 4500, startDate: '2025-04-05', sipDate: 5, status: 'Active', invested: 7500}]);
        DB.clientGoals = (DB.clientGoals || []).concat([{id: 'GOL-ZZO-1', clientId: head.id, name: 'Aarav Higher Education', target: 2500000, targetDate: '2033-06-01', priority: 'High'}]);
        await save('clients'); await save('platformHoldings'); await save('platformSips'); await save('clientGoals');
        const j = await riaTlUpload(new File([tl], 'ZZ Trendlyne export.csv', {type: 'text/csv'}));
        riaEng.up = null; const up = await riaEngStatus(true);
        return {head: head.id, sp: sp.id, up, tl: !!(j && j.meta)};
      }, TL);
      if(!ids.up || !ids.tl) throw new Error('engine seen ' + ids.up + ', Trendlyne sheet ' + ids.tl);
      t.ids = ids;
      return 'engine ' + h.version + ' on ' + ENGINE_PORT + '; family of two with 5 holdings; Trendlyne sheet loaded';
    });

    await t.step('1. CRM Portfolio Analysis: snapshot → what stands out → changed since last → holdings → next steps, chat and PDF alike', async () => {
      await ask('ZZ Ravi Order ka portfolio analysis');
      await t.eval(async () => { const x = DB.platformHoldings.find(h => h.id === 'PFH-ZZO-1'); x.current = 100000; await save('platformHoldings'); });   // so the second analysis has changes
      await t.eval(() => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns(); });
      await ask('ZZ Ravi Order ka portfolio analysis');
      const r = await read('analysis', 'crm-portfolio-analysis.pdf');
      const want = [/^H:1 · Snapshot/, /^H:2 · What stands out/, /^H:3 · Changed since the last analysis/, /^H:4 · Holdings/, /^H:5 · Recommended next steps/];
      const pwant = [/^banner:RIA AI · CRM PORTFOLIO ANALYSIS/, /^B:1 · Snapshot/, /^cards:/, /^B:2 · What stands out/, /^panel:Key findings/, /^B:3 · Changed since/, /^table:Scheme/, /^B:4 · Holdings/, /^table:Scheme/, /^B:5 · Recommended next steps/, /^panel:Next steps/];
      const m1 = inOrder(r.chat, want), m2 = inOrder(r.pdf.seq, pwant);
      if(m1.length || m2.length || nums(r.chat).join() !== nums(r.pdf.seq).join() || !/\| Scheme \| Value \| Weight \| Pillar \| Action \| Reason \/ target \|/.test(r.content) || BAD.test(r.content))
        throw new Error('missing chat ' + m1 + ' pdf ' + m2 + '\n' + show(r) + '\n' + r.content.slice(0, 1500));
      return show(r);
    });

    await t.step('2. Upload review: Stage 1 → 6, charts and the playbook table inside their stages, tax only in Stage 5', async () => {
      await upload('ZZ Order Holding.csv', 'text/csv', Buffer.from(MK_CSV));
      const r = await read('upload', 'upload-executive-diagnostic.pdf');
      const want = [/^H:Stage 1 · Executive summary/, /^H:Stage 2 · Where the portfolio stands/, /^C:Gain \/ loss by holding/, /^H:Stage 3 · Portfolio structure/, /^C:Current vs target allocation/,
        /^H:Stage 4 · Execution playbook/, /^T:Stage 4 · Execution playbook/, /^H:Stage 5 · Tax harvesting/, /^H:Stage 6 · Growth outlook/];
      const pwant = [/^banner:/, /^B:Stage 1 · Executive summary/, /^panel:Summary/, /^panel:Client profile/, /^B:Stage 2 · Where the portfolio stands/, /^cards:/, /^table:Asset group/, /^h3:Gain \/ loss by holding/, /^chart:divbars/,
        /^panel:Critical audit findings/, /^B:Stage 3 · Portfolio structure/, /^h3:Pillar allocation/, /^h3:Current vs target allocation/, /^chart:gbars/, /^panel:Downside stress test/,
        /^B:Stage 4 · Execution playbook/, /^h3:Execution playbook/, /^table:Action$/, /^h3:Phased implementation plan/, /^panel:Priority 1/, /^panel:Priority 4 — protection & hygiene/,
        /^B:Stage 5 · Tax harvesting plan/, /^table:Unrealized position/, /^table:LTCG capacity/, /^chart:waterfall/, /^panel:Tax notes/, /^B:Stage 6 · Growth outlook/, /^chart:lines/, /^panel:Governance note/];
      const m1 = inOrder(r.chat, want), m2 = inOrder(r.pdf.seq, pwant);
      const tax = r.pdf.seq.filter(x => /^panel:Priority/.test(x) && /tax/i.test(x)), stage5 = r.pdf.seq.findIndex(x => /^B:Stage 5/.test(x)), tAt = r.pdf.seq.findIndex(x => /^table:LTCG/.test(x));
      if(m1.length || m2.length || tax.length || tAt < stage5 || nums(r.chat).join() !== nums(r.pdf.seq).join()) throw new Error('missing chat ' + m1 + ' pdf ' + m2 + ' tax in plan ' + tax + '\n' + show(r) + '\nPDF ' + r.pdf.seq.join(' → '));
      if(BAD.test(r.content)) throw new Error('Buy / Sell in the chat');
      return show(r);
    });

    await t.step('3. Demat: dashboard & alerts → breakdown (charts) → roadmap → the full matrix last', async () => {
      const bytes = await t.eval(() => {
        const tx = (isin, name, rows) => [{t: 'h2', text: 'ISIN : ' + isin + ' - ' + name}, {t: 'table', size: 7, cols: [{label: 'Date', w: 1.1}, {label: 'NSDL Ref', w: 1.1}, {label: 'Particulars', w: 3.2}, {label: 'Dr/Cr', w: 0.6}, {label: 'Qty', w: 0.8}, {label: 'Value', w: 1.1}], rows}];
        const blocks = [{t: 'h2', text: 'NSDL Demat Account Statement - ICICI Bank Ltd (Depository Participant)'}, {t: 'h2', text: 'First Holder : ZZ ORDER KUMAR'},
          {t: 'h2', text: 'Statement Date : 31-Oct-2026'}, {t: 'h2', text: 'Statement Period : 01-Oct-2026 to 31-Oct-2026'}, {t: 'h2', text: 'Nomination Availed : NO'},
          {t: 'h2', text: 'PORTFOLIO VALUE : ₹8,91,200.00'}, {t: 'h2', text: 'Transactions during the period'},
          ...tx('INE002A01018', 'RELIANCE INDUSTRIES LTD', [['01-Oct-2026', '', 'Opening Balance', '', '300', '3,90,000.00'], ['31-Oct-2026', '', 'Closing Balance-Beneficiary Balance', '', '300', '3,90,000.00']]),
          {t: 'h2', text: 'Balances for ISINs for which no transactions were recorded during the period'},
          {t: 'table', size: 7, cols: [{label: 'ISIN', w: 1.3}, {label: 'Scrip Name', w: 4}, {label: 'Quantity', w: 0.8}, {label: 'Value', w: 1.1}], rows: [
            ['INE040A01034', 'HDFC BANK LTD EQ (Rs. 1700.00) /- Beneficiary Balance', '150', '2,55,000.00'],
            ['INE467B01029', 'TATA CONSULTANCY SERVICES LTD EQ NEW FV RE.1/- (Rs. 3500.00) /- Beneficiary Balance', '10', '35,000.00'],
            ['INE030A01027', 'HINDUSTAN UNILEVER LTD EQ NEW FV RE.1/- (Rs. 2400.00) /- Beneficiary Balance', '20', '48,000.00'],
            ['INF204KB17I5', 'NIPPON INDIA ETF GOLD BEES (Rs. 80.00) /- Beneficiary Balance', '1500', '1,20,000.00'],
            ['INE998D01015', 'ZZ DISTRESSED INFRA LTD EQ (Rs. 3.20) /- Beneficiary Balance', '1000', '3,200.00'],
            ['INE155A01022', 'TATA MOTORS LTD EQ NEW FV RS.2/- (Rs. 700.00) /- Beneficiary Balance', '57', '40,000.00']]},
          {t: 'h2', text: 'Corporate Benefits'},
          {t: 'table', size: 7, cols: [{label: 'ISIN', w: 1.3}, {label: 'Scrip', w: 2}, {label: 'Nature', w: 1.3}, {label: 'Record Date', w: 1}, {label: 'Units', w: 0.6}, {label: 'Payment Date', w: 1}, {label: 'Value', w: 0.9}], rows: [
            ['INE040A01034', 'HDFC BANK LTD', 'Interim Dividend', '15-Oct-2026', '150', '25-Oct-2026', '2,925.00']]}];
        return Array.from(pdfRender(blocks, {title: 'ZZ demat'}), ch => ch.charCodeAt(0) & 0xFF);
      });
      await upload('ZZ NSDL Order Statement.pdf', 'application/pdf', Buffer.from(bytes));
      const r = await read('demat', 'demat-portfolio-analysis.pdf');
      const want = [/^H:1 · Executive dashboard & hygiene alerts/, /^H:2 · Action breakdown & sector exposure/, /^C:Action breakdown/, /^C:Sector exposure/, /^H:3 · Rebalancing & cleanup roadmap/, /^T:4 · Full Stock Rating Matrix/];
      const pwant = [/^banner:/, /^B:1 · Executive Dashboard & Hygiene Alerts/, /^cards:Total value\/Holdings\/Composite\/Top 5 weight\/Distressed/, /^panel:Governance & hygiene alerts/, /^h3:Corporate benefits/,
        /^B:2 · Action Breakdown & Sector Exposure/, /^h3:Table 1/, /^table:Action Signal/, /^h3:Table 2/, /^table:Sector/, /^B:3 · Actionable Rebalancing/, /^panel:High-conviction core/, /^panel:Overweight trims/,
        /^panel:Distressed/, /^B:4 · Full Stock Rating Matrix/, /^table:S\.No/, /^table:S\.No/, /^panel:Governance note/];
      const m1 = inOrder(r.chat, want), m2 = inOrder(r.pdf.seq, pwant);
      const nomination = /Nomination Availed: NO/.test(r.content) && r.content.indexOf('Nomination Availed: NO') < r.content.indexOf('**2 · ');
      if(m1.length || m2.length || !nomination || nums(r.chat).join() !== nums(r.pdf.seq).join()) throw new Error('missing chat ' + m1 + ' pdf ' + m2 + ' nomination up top ' + nomination + '\n' + show(r) + '\nPDF ' + r.pdf.seq.join(' → '));
      return show(r);
    });

    await t.step('4. Financial plan: 1 → 14 with no jump in chat and PDF; tax and retirement in the asked order', async () => {
      await t.eval(() => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns(); });
      await ask('ZZ Ravi Order ka financial plan, expenses 80k');
      const r = await read('plan', 'family-financial-plan.pdf');
      const n1 = nums(r.chat), n2 = nums(r.pdf.seq), all = Array.from({length: 14}, (_, i) => String(i + 1)).join();
      const at = re => r.pdf.seq.findIndex(x => re.test(x));
      const inner = inOrder(r.pdf.seq, [/^B:4 · SIP/, /^h3:SIPs — ZZ Ravi Order/, /^h3:SIPs — ZZ Meera Order/, /^panel:Observations/, /^B:5 · Performance/, /^panel:Reading the numbers/,
        /^B:7 · Advisory Action Playbook/, /^h3:Basket additions/, /^B:8 · Tax Planning/, /^panel:This financial year’s rules/, /^panel:Combined family capacity/, /^panel:ZZ Ravi Order — long-term/, /^h3:Lots — ZZ Ravi Order/, /^panel:Clubbing, dividends and the CAS/,
        /^B:9 · Financial Foundation/, /^panel:Emergency fund/, /^panel:Life insurance/, /^panel:Health insurance/, /^panel:Estate basics/, /^B:10 · /, /^panel:Rollover/, /^panel:Glide path$/,
        /^B:11 · Retirement Plan/, /^panel:Corpus needed in/, /^h3:Sensitivity/, /^panel:Funding: step-up vs flat SIP/, /^panel:Glide path and 3-bucket SWP/, /^B:12 · /, /^B:13 · Action Plan/, /^B:14 · Risks/]);
      if(n1.join() !== all || n2.join() !== all || inner.length || !/^\*\*📘 Financial Plan/.test(r.content) || at(/DRAFT/) > at(/^B:1 · /))
        throw new Error('chat ' + n1 + ' | pdf ' + n2 + ' | inner missing ' + inner + '\n' + show(r));
      return 'chat 1→14 and PDF 1→14, no jump · ' + show(r).replace(/H:(\d+) · [^→]+/g, '$1').slice(0, 900);
    });

    await t.step('5. page breaks: no heading stranded at a page foot, no short table cut in two (the count without the rules for comparison)', async () => {
      const O = t.orders || {}, line = [];
      let bad = [];
      for(const k of ['analysis', 'upload', 'demat', 'plan']){
        const r = O[k]; if(!r) throw new Error('no ' + k + ' report read');
        line.push(k + ': ' + r.pdf.pages + ' pages, ' + r.pdf.orphans.length + ' stranded headings, ' + r.pdf.split.length + ' short tables split (without the rules: ' + r.old.pages + ' pages, ' + r.old.orphans.length + ' stranded, ' + r.old.split.length + ' split)');
        if(r.pdf.orphans.length || r.pdf.split.length) bad.push(k + ': ' + r.pdf.orphans.concat(r.pdf.split).join('; '));
      }
      if(bad.length) throw new Error(bad.join(' | ') + '\n' + line.join('\n'));
      return line.join(' · ') + ' · PDFs in tests/.work/report-order/';
    });
  } finally {
    await t.eval(async () => {
      DB.platformHoldings = (DB.platformHoldings || []).filter(x => !/^PFH-ZZO-/.test(x.id)); DB.platformSips = (DB.platformSips || []).filter(x => !/^PFS-ZZO-/.test(x.id));
      DB.clientGoals = (DB.clientGoals || []).filter(x => x.id !== 'GOL-ZZO-1'); DB.clients = DB.clients.filter(x => !/ZZ (Ravi|Meera) Order|ZZ Order Mangalam/.test(x.cmsName || ''));
      await save('platformHoldings'); await save('platformSips'); await save('clientGoals'); await save('clients');
    }).catch(() => {});
    await stopEngine();
  }
});
