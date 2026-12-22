/* RIA AI · EXECUTIVE PORTFOLIO DIAGNOSTIC — THE FIRM'S PORTFOLIO REVIEW (30-11-2026).

   A broker statement in the Mangal Keshav "Client Holding Ason" layout:
   ISIN, Security Name, Total Holding, Rate, VAR %, Holding Value, Value
   After VAR, Buy Avg, Notional PNL — with the client's name, code and
   "As on" date above the table (and a PAN and mobile, which must never
   come back).

   Steps:
     1. the CSV statement: current value is the Holding Value (rate × qty),
        never the Value After VAR (kept as collateral); invested from
        Notional PNL (value − P&L) or from qty × Buy Avg; "cost not given"
        only where neither is there; the header's client, code and date.
     2. the review: asset groups, tax (gains, losses, LTCG capacity =
        ₹1,25,000 + bookable equity losses, gold excluded), the 34.3%
        holding's Reduce with its trim target and LTCG staging, a deep loss's
        Review, the CRM client's risk profile → the fund basket's target,
        the 30% stress test, the growth outlook.
     3. the chat answer, the workbook and the Executive PDF: summary,
        profile, the five sections; no Buy / Sell, no PAN or mobile.
     4. the same statement as a PDF, read by the statement reader: the same
        totals.
     5. a statement for nobody in the CRM: the profile is said to be assumed
        (Moderate · 5-7 Years); the page's basket table matches
        ria-fund-basket.json.

   Synthetic client (ZZ …). */
const fs = require('fs');
const path = require('path');
const {suite} = require('../lib/harness');
const BAD = /\b(Buy|BUY|Sell|SELL|buy|sell)\b/;
const PAN = 'ZZZPM1234Z', MOBILE = '9876543210';

const HEAD = ['ISIN', 'Security Name', 'Total Holding', 'Rate', 'VAR %', 'Holding Value', 'Value After VAR', 'Buy Avg', 'Notional PNL'];
const ROWS = [
  ['INE002A01018', 'Reliance Industries Ltd', 300, 1300, 20, 390000, 312000, 900, 120000],
  ['INE040A01034', 'HDFC Bank Ltd', 120, 1700, 15, 204000, 173400, 1500, 24000],
  ['INE009A01021', 'Infosys Ltd', 100, 1500, 15, 150000, 127500, 1900, -40000],
  ['INE155A01022', 'Tata Motors Ltd', 150, 700, 25, 105000, 78750, 750, -7500],
  ['INF204KB17I5', 'Nippon India ETF Gold BeES', 1000, 80, 10, 80000, 72000, 60, 20000],
  ['INF204KB14I2', 'Nippon India ETF Nifty BeES', 300, 280, 10, 84000, 75600, 250, 9000],
  ['INE467B01029', 'Tata Consultancy Services Ltd', 10, 3500, 15, 35000, 29750, 3200, 3000],
  ['INE030A01027', 'Hindustan Unilever Ltd', 20, 2400, 15, 48000, 40800, 2000, ''],      // Buy Avg only: invested = qty × avg
  ['INE062A01020', 'State Bank of India', 50, 800, 20, 40000, 32000, '', ''],            // no cost at all
];
const TOTAL = 1136000, AFTER_VAR = 941800, INVESTED = 959500, GAIN = 136500;
const csvOf = (client) => [
  'Mangal Keshav Financial Services LLP', 'Client Holding Ason 28/11/2026', 'Client Code : ZZMK001', 'Client Name : ' + client, 'PAN : ' + PAN, 'Mobile : ' + MOBILE, '',
  HEAD.join(','), ...ROWS.map(r => r.map(v => /,/.test(String(v)) ? '"' + v + '"' : v).join(','))].join('\n');

suite(async t => {
  await t.home();
  const fresh = () => t.eval(async () => { aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); try { await aiRefreshStatus(true); } catch(e){} aiClearTurns(); });
  const upload = async (name, mime, buf) => {
    await t.page.setInputFiles('#riaUpFile', {name, mimeType: mime, buffer: buf});
    await t.wait(150);
    await t.eval(async () => { await aiSend(); });
    for(let i = 0; i < 80; i++){ if(!(await t.eval(() => ai.busy))) break; await t.wait(250); }
    return t.eval(() => { const x = ai.turns[ai.turns.length - 1] || {}; return {content: x.content || '', charts: (x.charts || []).map(c => c.kind + ':' + c.title), actions: (x.actions || []).map(a => a.label), files: JSON.stringify(x.upFiles || {})}; });
  };
  const download = async (label) => {
    const dl = t.page.waitForEvent('download', {timeout: 20000});
    await t.eval((label) => { const b = [...document.querySelectorAll('#aiTurns .ria-act')].reverse().find(x => x.textContent.trim().indexOf(label) === 0); if(!b) throw new Error('no button ' + label); b.click(); }, label);
    const d = await dl; return {name: d.suggestedFilename(), buf: fs.readFileSync(await d.path())};
  };
  const state = () => t.eval(() => { const u = ai.upload; if(!u) return null; const x = u.x, v = x.review, by = n => u.up.rows.find(r => r.name.indexOf(n) === 0) || {};
    const row = r => ({inv: r.invested, cur: r.current, coll: r.collateral, pnl: r.pnl, pct: r.pnlPct, w: r.weightPct, g: r.group, sl: r.sleevePct, a: r.action, why: r.why, tg: r.target});
    return {n: u.up.rows.length, total: x.total, meta: u.up.meta, gain: x.gain,
      rel: row(by('Reliance')), hdfc: row(by('HDFC Bank')), infy: row(by('Infosys')), gold: row(by('Nippon India ETF Gold')), nifty: row(by('Nippon India ETF Nifty')), hul: row(by('Hindustan')), sbi: row(by('State Bank')),
      groups: v.groups.map(g => [g.group, g.n, g.invested, g.current, g.gain]), totalRow: v.totalRow, tax: Object.assign({}, v.tax, {cands: v.tax.cands.map(c => [c.r.name, c.book, c.units]), lossRows: v.tax.lossRows.map(r => r.name), other: v.tax.other.length}),
      profile: v.profile, target: v.target, now: v.now, alloc: v.alloc, stress: v.stress, growth: v.growth, summary: v.summary, obs: v.obs, caveats: v.caveats, moves: v.moves}; });
  let client = null;

  await t.step('1. the Mangal Keshav statement: Holding Value is the current value, Value After VAR only collateral; cost from Notional PNL or Buy Avg; the header read', async () => {
    await fresh();
    client = await t.eval(async () => { const c = {id: uid('CMS'), cmsName: 'ZZ Rakesh Mangalam', rmName: '', branch: 'Pune', dob: '1976-03-10', pan: 'ZZZPM9999Z', riskProfile: 'Moderately Aggressive', createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c); await save('clients'); return c.id; });
    const r = await upload('ZZ Mangal Keshav Holding.csv', 'text/csv', Buffer.from(csvOf('ZZ Rakesh Mangalam')));
    const s = await state();
    t.s = s; t.r = r;
    if(!s || s.n !== 9) throw new Error('rows: ' + JSON.stringify(s && s.n) + ' ' + r.content.slice(0, 500));
    if(s.total !== TOTAL) throw new Error('total ' + s.total + ' — expected the Holding Value ' + TOTAL + (s.total === AFTER_VAR ? ' (it took the Value After VAR)' : ''));
    if(s.rel.cur !== 390000 || s.rel.coll !== 312000 || s.rel.inv !== 270000 || s.rel.pnl !== 120000 || s.rel.pct !== 44.4) throw new Error('Reliance ' + JSON.stringify(s.rel));
    if(s.hul.inv !== 40000 || s.hul.pnl !== 8000 || s.hul.pct !== 20) throw new Error('HUL (qty × Buy Avg) ' + JSON.stringify(s.hul));
    if(s.sbi.inv !== null || s.sbi.pnl !== null || !/cost not given/.test(s.sbi.why)) throw new Error('SBI (no cost) ' + JSON.stringify(s.sbi));
    if(s.infy.pnl !== -40000 || /cost not given/.test(s.rel.why + s.hdfc.why + s.infy.why)) throw new Error('Infosys / "cost not given" where cost is known ' + JSON.stringify({infy: s.infy, rel: s.rel.why}));
    if(s.meta.client !== 'ZZ Rakesh Mangalam' || s.meta.account !== 'ZZMK001' || s.meta.asOn !== '2026-11-28') throw new Error('meta ' + JSON.stringify(s.meta));
    if(s.gain !== GAIN || s.totalRow.gain !== GAIN) throw new Error('gain ' + JSON.stringify({gain: s.gain, total: s.totalRow}));
    return 'current ' + s.total + ' (not ' + AFTER_VAR + ' after VAR); Reliance invested 270000 from PNL, HUL 40000 from qty × avg, SBI cost not given; header: ' + JSON.stringify(s.meta);
  });

  await t.step('2. the review: groups, tax and LTCG capacity, rationale from the numbers, the client\'s target, stress test, growth', async () => {
    const s = t.s;
    const G = Object.fromEntries(s.groups.map(g => [g[0], g.slice(1)]));
    if(JSON.stringify(G.Stocks) !== JSON.stringify([7, 824500, 972000, 107500]) || JSON.stringify(G.ETFs) !== JSON.stringify([1, 75000, 84000, 9000]) || JSON.stringify(G.Gold) !== JSON.stringify([1, 60000, 80000, 20000])
      || s.totalRow.invested !== INVESTED || s.totalRow.current !== TOTAL || s.totalRow.gain !== GAIN || !s.totalRow.partial) throw new Error('groups ' + JSON.stringify({G, total: s.totalRow}));
    const x = s.tax;
    if(x.gains !== 184000 || x.losses !== 47500 || x.net !== GAIN || x.eqGains !== 164000 || x.eqLosses !== 47500 || x.capacity !== 172500 || x.harvest !== 164000 || x.taxSaved !== 20500 || x.goldGain !== 20000)
      throw new Error('tax ' + JSON.stringify(x));
    if(x.cands[0][0] !== 'Reliance Industries Ltd' || x.cands[0][1] !== 120000 || x.cands[1][1] !== 24000 || x.cands.some(c => /Gold/.test(c[0])) || x.lossRows.join() !== 'Infosys Ltd,Tata Motors Ltd') throw new Error('candidates ' + JSON.stringify(x.cands) + ' ' + x.lossRows);
    if(s.rel.a !== 'Reduce' || !/^34\.3% of the portfolio, 40\.1% of Stocks \(₹3,90,000\) — above the 25% single-position cap\. Trim toward ≤15% \(≈ ₹2,19,600\); the trimmed part carries ≈ ₹67,569 of gain — it fits within this year’s ₹1\.25 L LTCG room/.test(s.rel.why)
      || !/Up 44\.4% \(\+₹1,20,000 on ₹2,70,000 invested\)/.test(s.rel.why)) throw new Error('Reliance rationale: ' + s.rel.why);
    if(s.infy.a !== 'Review' || !/^Down 21\.1% \(−₹40,000 on ₹1,90,000 invested\) — deep loss/.test(s.infy.why)) throw new Error('Infosys: ' + s.infy.a + ' ' + s.infy.why);
    if(s.hdfc.a !== 'Hold' || !/^Up 13\.3% \(\+₹24,000 on ₹1,80,000 invested\) at 18% of the portfolio, 21% of Stocks — within limits; Hold/.test(s.hdfc.why)) throw new Error('HDFC: ' + s.hdfc.a + ' ' + s.hdfc.why);
    if(s.gold.g !== 'Gold' || !/not equity for the ₹1\.25 L LTCG exemption/.test(s.gold.why) || s.nifty.g !== 'ETFs') throw new Error('gold / ETF ' + JSON.stringify({gold: s.gold, nifty: s.nifty}));
    const p = s.profile;
    if(!p.matched || p.risk !== 'Moderately Aggressive' || p.age !== 50 || p.horizon !== '7-10 Years' || p.horizonHow !== 'assumed from age') throw new Error('profile ' + JSON.stringify(p));
    if(s.target.equity !== 75 || s.target.debt !== 20 || s.target.gold !== 5) throw new Error('target ' + JSON.stringify(s.target));
    const eq = s.now.equity;
    if(Math.abs(eq - 93) > 0.11 || s.now.debt !== 0 || Math.abs(s.now.gold - 7) > 0.11) throw new Error('now ' + JSON.stringify(s.now));
    if(s.stress.nowLoss !== Math.round(TOTAL * eq / 100 * 0.3) || s.stress.tgtLoss !== Math.round(TOTAL * 0.75 * 0.3)) throw new Error('stress ' + JSON.stringify(s.stress));
    const fv = (r, y) => Math.round(TOTAL * Math.pow(1 + r, y));
    if(s.growth.table[3].v.join() !== [fv(0.08, 10), fv(0.10, 10), fv(0.12, 10)].join() || s.growth.gap10 !== fv(0.12, 10) - fv(0.08, 10) || s.growth.blended !== 10.8) throw new Error('growth ' + JSON.stringify(s.growth));
    if(!s.moves.some(m => m.verb === 'Cap' && /Reliance/.test(m.what)) || !s.moves.some(m => m.verb === 'Add' && /Debt/.test(m.what))) throw new Error('moves ' + JSON.stringify(s.moves));
    if(!/^Holding value ₹11,36,000 against ₹9,59,500 invested — net gain \+₹1,36,500 \(\+14\.2%\)/.test(s.summary) || !/biggest drag is Infosys Ltd/.test(s.summary) || !/Primary action: Reduce Reliance Industries Ltd toward ≤15%/.test(s.summary))
      throw new Error('summary: ' + s.summary);
    if(!s.caveats.some(c => /No purchase dates/.test(c)) || !s.caveats.some(c => /No XIRR/.test(c)) || !s.caveats.some(c => /Value after VAR/.test(c)) || !s.obs.some(o => /^Buffer: debt \/ liquid \/ arbitrage 0%.*0% debt/.test(o)))
      throw new Error('observations ' + JSON.stringify({obs: s.obs, caveats: s.caveats}));
    return 'Stocks 7 / ETFs 1 / Gold 1; LTCG capacity ₹1,72,500 (₹1.25 L + ₹47,500 losses), gold kept out; Reliance Reduce 34.3% → ≤15% within the LTCG room; target 75/20/5 (Moderately Aggressive · 7-10 Years); stress −30%: ₹' + s.stress.nowLoss + ' now vs ₹' + s.stress.tgtLoss + ' at target';
  });

  await t.step('3. chat answer, workbook and Executive PDF: summary, profile, five sections; no Buy / Sell, no PAN or mobile', async () => {
    const r = t.r;
    if(!/\*\*Summary:\*\* Holding value ₹11,36,000/.test(r.content) || !/\*\*Client profile:\*\* ZZ Rakesh Mangalam \(CRM client\) · Age 50 · Risk Moderately Aggressive/.test(r.content) || !/Account ZZMK001 · as on 2026-11-28/.test(r.content)
      || !/\| Asset group \| Lines \| Invested \| Current \| Gain \/ loss \| Gain % \|/.test(r.content) || !/\| Stocks \| 7 \| ₹8,24,500\* \| ₹9,72,000 \| \+₹1,07,500 \|/.test(r.content))
      throw new Error('chat: ' + r.content.slice(0, 1500));
    if(!r.charts.includes('diverge:Gain / loss by holding') || !r.charts.includes('hbar:Current vs target allocation')) throw new Error('charts ' + r.charts);
    const leak = [PAN, MOBILE].filter(v => r.content.includes(v) || r.files.includes(v));
    if(leak.length) throw new Error('PII came back: ' + leak);
    if(BAD.test(r.content) || BAD.test(r.files)) throw new Error('Buy / Sell: ' + ((r.content + r.files).match(new RegExp('.{50}' + BAD.source + '.{50}')) || [])[0]);
    const tax = await t.eval(async () => { const el = document.getElementById('aiInput'); el.disabled = false; el.value = 'tax harvesting aur LTCG calculation do'; ai.draft = el.value; await aiSend(); return ai.turns[ai.turns.length - 1].content; });
    if(!/\| \*\*Tax-free harvest capacity\*\* \| \*\*₹1,72,500\*\* \|/.test(tax) || !/Not in statement — verify FY realised P&L/.test(tax) || !/Tax notes \(not tax advice\)/.test(tax) || !/Reliance Industries Ltd — gain ₹1,20,000 \(\+44\.4%\); book ₹1,20,000/.test(tax) || BAD.test(tax))
      throw new Error('tax answer: ' + tax.slice(0, 1500));
    const pdf = await download('📄 Download Executive PDF');
    const raw = pdf.buf.toString('latin1').replace(/\\([()\\])/g, '$1');
    const words = ['EXECUTIVE PORTFOLIO DIAGNOSTIC', 'Summary', 'Client profile', 'Where the portfolio stands', 'Gain / loss by holding', 'Tax harvesting', 'LTCG CAPACITY THIS FINANCIAL YEAR', 'Not in statement',
      'Tax notes (not tax advice)', 'Execution playbook', 'Bucket-level moves', 'Phased implementation plan', 'Current vs target allocation', 'Downside stress test', 'Growth outlook', 'ZZ Rakesh Mangalam', 'ZZMK001'];
    const missing = words.filter(w => raw.indexOf(w) < 0);
    if(raw.slice(0, 4) !== '%PDF' || missing.length) throw new Error('PDF sections missing: ' + missing.join(', '));
    const text = raw.replace(/\/[A-Za-z]+/g, ' ');
    if(BAD.test(text)) throw new Error('Buy / Sell in the PDF: ' + (text.match(new RegExp('.{40}' + BAD.source + '.{40}')) || [])[0]);
    if(raw.includes(PAN) || raw.includes(MOBILE)) throw new Error('PII in the PDF');
    const wb = await download('📊 Research workbook (.xlsx)');
    const W = await t.eval(async (b64) => { const bin = atob(b64), u = new Uint8Array(bin.length); for(let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const s = await xlsxSheets(u.buffer); return s.map(x => ({name: x.name, rows: x.rows.map(r => Array.from(r, v => v == null ? '' : v))})); }, wb.buf.toString('base64'));
    const S = W[0].rows.map(r => r.join(' | ')).join('\n');
    if(!/Tax-free harvest capacity \(₹\) \| 172500/.test(S) || !/Asset group summary/.test(S) || !/Risk profile \| Moderately Aggressive/.test(S) || BAD.test(JSON.stringify(W)) || JSON.stringify(W).includes(PAN))
      throw new Error('workbook: ' + S.slice(0, 2000));
    const H = W[1].rows, ci = H[0].indexOf('Collateral Value after VAR (₹)'), rel = H.find(r => /Reliance/.test(r[1]));
    if(ci < 0 || Number(rel[ci]) !== 312000 || Number(rel[6]) !== 390000) throw new Error('holdings tab: ' + JSON.stringify({head: H[0], rel}));
    return 'chat: summary, profile, groups, 2 charts; tax: capacity ₹1,72,500 + notes; PDF ' + pdf.buf.length + ' B with all sections; workbook with profile, groups, LTCG capacity, collateral column; no Buy / Sell, PAN or mobile anywhere';
  });

  await t.step('4. the same statement as a PDF: the statement reader gives the same totals', async () => {
    await fresh();
    const bytes = await t.eval(([head, rows, pan, mobile]) => { const raw = pdfRender([{t: 'h2', text: 'Mangal Keshav Financial Services LLP'}, {t: 'h2', text: 'Client Holding Ason 28/11/2026'},
        {t: 'h2', text: 'Client Code : ZZMK001'}, {t: 'h2', text: 'Client Name : ZZ Rakesh Mangalam'}, {t: 'h2', text: 'PAN : ' + pan + '   Mobile : ' + mobile},
        /* the column headings as one text line, the way the broker prints them (a wrapped two-line heading is not this layout) */
        {t: 'table', size: 6, cols: [1.3, 2.2, 1, 0.6, 0.6, 1.1, 1.3, 0.8, 1.1].map(w => ({label: '', w})), rows: [head].concat(rows).map(r => r.map(v => String(v)))}], {title: 'ZZ statement'});
      return Array.from(raw, ch => ch.charCodeAt(0) & 0xFF); }, [HEAD, ROWS, PAN, MOBILE]);
    const r = await upload('ZZ Mangal Keshav Holding.pdf', 'application/pdf', Buffer.from(bytes));
    const s = await state();
    if(!s || s.meta.client !== 'ZZ Rakesh Mangalam' || s.meta.account !== 'ZZMK001' || s.meta.asOn !== '2026-11-28' || !s.profile.matched) throw new Error('PDF header ' + JSON.stringify(s && {meta: s.meta, p: s.profile}));
    if([PAN, MOBILE].some(v => r.content.includes(v) || r.files.includes(v))) throw new Error('PII from the PDF came back');
    if(!s || s.n !== 9 || s.total !== TOTAL || s.rel.coll !== 312000 || s.rel.inv !== 270000 || s.hul.inv !== 40000 || s.sbi.inv !== null || s.tax.capacity !== 172500 || s.totalRow.invested !== INVESTED)
      throw new Error(JSON.stringify(s && {n: s.n, total: s.total, rel: s.rel, hul: s.hul, sbi: s.sbi, cap: s.tax.capacity, inv: s.totalRow.invested}));
    return 'PDF: 9 rows, current ' + s.total + ', invested ' + s.totalRow.invested + ', LTCG capacity ' + s.tax.capacity + '; header ' + JSON.stringify(s.meta);
  });

  await t.step('5. nobody in the CRM: the profile is assumed and said so; the basket table matches ria-fund-basket.json', async () => {
    await fresh();
    await upload('ZZ Unknown Holding.csv', 'text/csv', Buffer.from(csvOf('ZZ Nobody Known')));
    const s = await state();
    if(s.profile.matched || s.profile.risk !== 'Moderate' || s.profile.horizon !== '5-7 Years' || s.profile.assumed.join() !== 'risk profile,horizon' || s.target.equity !== 50 || s.target.debt !== 45)
      throw new Error(JSON.stringify({p: s.profile, t: s.target}));
    const r = await t.eval(() => ai.turns[ai.turns.length - 1].content);
    if(!/ZZ Nobody Known \(not matched to a CRM client\)/.test(r) || !/Risk Moderate \(assumed\)/.test(r)) throw new Error(r.slice(0, 800));
    const file = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'ria-fund-basket.json'), 'utf8'));
    const page = await t.eval(() => ({eq: RIA_BASKET_EQUITY, h: RIA_BASKET_HORIZONS}));
    const want = Object.fromEntries(file.profiles.map(p => [p.profile, p.cells.map(c => c.equity)]));
    if(JSON.stringify(page.eq) !== JSON.stringify(want) || JSON.stringify(page.h) !== JSON.stringify(file.horizons)) throw new Error('basket drift ' + JSON.stringify({page, want}));
    await t.eval(async (id) => { DB.clients = DB.clients.filter(c => c.id !== id); await save('clients'); }, client);
    return 'unmatched: Moderate · 5-7 Years (assumed), target 50/45/5; the page\'s basket table = ria-fund-basket.json';
  });
});
