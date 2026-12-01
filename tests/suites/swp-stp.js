/* SWP AND STP (27-11-2026). The platforms' SWP and STP reports — NJ, Finowise and Anand Rathi
   SWP; NJ and Finowise STP — are read in their own layouts, matched to clients, kept apart from
   AUM and SIPs, shown on the client's Portfolio tab and in a "SWP & STP" sheet of the Review
   Report. Platform-wise and client-wise uploads, versions, removal. Synthetic data only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.eval(async ()=>{
    window.confirm = () => true; window._alerts = []; window.alert = m => window._alerts.push(String(m));
    window._zz = (rows, name) => new File([xlsxWrite([{name: 'Sheet0', rows}])], name);
    const now = new Date().toISOString();
    for(const [id, nm, pan] of [['CMS-ZZS1', 'ZZ Swp One', 'ZZSPA1111A'], ['CMS-ZZS2', 'ZZ Stp Two', 'ZZSPB2222B'], ['CMS-ZZS3', 'ZZ Rathi Three', 'ZZSPC3333C']]){
      const c = {id, cmsName: nm, pan, rmName: currentUser, createdAt: now}; initState('CMS', c); DB.clients.push(c);
    }
    await save('clients');
    window._zzFiles = {
      nj_swp: [['SWP Valuation Report for SWP Status = Live', 'AS on Date : 27-11-2026'], [],
        ['Sr No.', 'Investor', 'UCC', 'SWP No.', 'Scheme', 'Start Date', 'End Date', 'Frequency', 'No. Of Installments', 'SWP Installment Amount', 'SWP Status', 'Total Invested Value', 'Total Redemption', 'Bal. Units', 'Cur. NAV', 'Current Value', 'Div R.', 'Div P.', 'Total (Rs.)', 'Annualized Return (%)', 'Abs. Return(%)'],
        [1, 'ZZ Swp One', '90001', 'SWP900001', 'ZZ Equity Savings Fund - Gr', '01-08-2024', '-', 'MONTHLY', 'Till Balance', 40000, 'REGISTERED', 584451.05, 1120753.3, 6257.04, 70.26, 439644.59, 0, 0, 439644.59, 10.31, 94.85],
        [2, 'ZZ Nobody Here', '90002', 'SWP900002', 'ZZ Equity Savings Fund - Gr', '01-10-2024', '-', 'MONTHLY', 'Till Balance', 20000, 'REGISTERED', 271414.72, 520316.21, 1000, 70.26, 70260, 0, 0, 70260, 10.31, 94.85],
        ['', '', '', '', '', '', '', '', 'Total:', 60000], [], ['Note :']],
      finowise_swp: [['Finowise Freedom LLP'], ['Mutual Fund SWP Schemes'], ['Name:  ZZ Swp One [ZZSPA1111A]', '', '', '', '', '', '', '', 'Valuation as on: 27-11-2026'],
        ['Mobile: 9800000011', '', '', '', 'Report Date: 27-11-2026'],
        ['Scheme Name', 'Folio Number', 'SWP Amount', 'Frequency', 'Units', 'Average\n NAV', 'Inv.\nCost', 'Latest\n NAV', 'Current Value', 'Unrealised\n Gain/Loss', 'Realised\n Gain/Loss', 'XIRR(%)'],
        ['ZZ Arbitrage Fund Reg Gr', '8000001', 35000, '', 1385.968, 31.552, 43730, 40.6058, 56278, 12548, 86755, 6.9],
        ['Grand Total:', '', 35000, '', '', '', 43730, '', 56278, 12548, 86755, 0],
        ['Recent Systematic Transactions (SWP)'], ['Scheme Name', 'Folio No', 'Aug 26', 'Sep 26', 'Oct 26', 'Nov 26'],
        ['ZZ Arbitrage Fund Reg Gr', '8000001', 35000, 35000, 35000, 35000], ['Grand Total :', '', 35000, 35000, 35000, 35000], ['Disclaimer : synthetic']],
      ar_swp: [['CLIENT DETAILS', 'Order Date', 'Client Code', 'Client Name', 'NAV', 'Unit', 'Amt', 'Scheme Name'],
        ['ZZ RATHI THREE-ZZAR001', '2026-09-30', 'ZZAR001', 'ZZ Rathi Three', 13.6, 5200, 70720, 'ZZ GILT INDEX FUND REGULAR PLAN-GROWTH'],
        ['ZZ RATHI THREE-ZZAR001', '2026-10-30', 'ZZAR001', 'ZZ Rathi Three', 13.7743, 5195.416, 71563.22, 'ZZ GILT INDEX FUND REGULAR PLAN-GROWTH']],
      nj_stp: [['Live STP Detail Report', 'As on 27-11-2026'],
        ['Sr. No.', 'Partner/Employee', 'Group', 'Investor', 'Folio No of From Scheme', 'From Scheme', 'Folio No of To Scheme', 'To Scheme', 'Start Date', 'End Date', 'Amount(₹)', 'Frequency', 'Total No. of Installments', 'Balance Units Available in From Scheme'],
        [1, 'ZZ RM', 'ZZ STP TWO', 'ZZ Stp Two', '-', 'ZZ Ultra Short Term Fund - Gr', '*18800000001', 'ZZ Flexi Cap Fund - Gr', '20-11-2025', '20-04-2028', 7000, 'Monthly', 30, 28.9],
        ['', '', '', '', '', '', '', '', '', 'Total:', 7000], ['Note :  (1) synthetic']],
      finowise_stp: [['Finowise Freedom LLP'], ['Active STP'], ['Report Date: 27-11-2026'],
        ['Investor Name', 'PAN Number', 'Branch', 'RM Name', 'Associate Name', 'Folio', 'From Scheme Name', 'To Scheme Name', 'Reg Date', 'Start Date', 'End Date', 'STP Date', 'Frequency', 'Amount', 'ISIN No'],
        ['ZZ STP TWO', 'ZZSPB2222B', 'Pune Branch', 'ZZ RM', '', '39900001/88', 'ZZ Liquid Fund - Growth', 'ZZ Aggressive Hybrid Fund - Growth', '2025-08-12', '2025-08-19', '2028-02-19', '19', 'Monthly', 10000, 'INF000ZZ0001'],
        ['ZZ STP TWO', 'ZZSPB2222B', 'Pune Branch', 'ZZ RM', '', '17200001', 'ZZ Ultra Short Term Fund -Growth', 'ZZ Hybrid Fund - Growth', '2025-08-12', '2025-08-19', '2028-02-19', '19', 'Monthly', 60000, 'INF000ZZ0002']],
    };
    window._zzUp = async (layout, platformId, kind, scope, clientId) => {
      const S = window._sp; S.platformId = platformId; S.kind = kind; S.scope = scope || ''; S.done = null;
      await spPick({files: [window._zz(window._zzFiles[layout], layout + '.xlsx')], value: ''}, clientId || '');
      if(!clientId && scope) S.scope = scope;
      const err = S.err, read = S.read && {layout: S.read.layout, rows: S.read.rows.length, matched: S.read.rows.filter(x=>x.clientId).length};
      if(S.read) await spImport();
      return {err, read};
    };
  });

  await t.step('Setup › Platform Import Mapping has an SWP / STP section', async () => {
    const r = await t.eval(async ()=>{
      window._impMapSection = 'swpstp'; navigate('settings', 'importmaps'); await new Promise(z=>setTimeout(z, 250));
      return {tab: [...document.querySelectorAll('.tab')].some(x=>/SWP \/ STP/.test(x.textContent) && x.classList.contains('active')), sec: !!document.getElementById('spSection'),
        plats: [...document.querySelectorAll('#spPlatform option')].map(o=>o.textContent.trim())};
    });
    if(!r.tab || !r.sec || !['NJ', 'Finowise', 'Anand Rathi'].every(p=>r.plats.includes(p))) throw new Error(JSON.stringify(r));
    return 'section with ' + r.plats.join(', ');
  });

  await t.step('all five layouts are read and matched: NJ, Finowise, Anand Rathi SWP; NJ, Finowise STP', async () => {
    const r = await t.eval(async ()=>{
      const out = {};
      out.nj_swp = await window._zzUp('nj_swp', 'mf-nj', 'swp', 'platform');
      out.finowise_swp = await window._zzUp('finowise_swp', 'mf-finowise', 'swp', 'client');
      out.ar_swp = await window._zzUp('ar_swp', 'mf-anand-rathi', 'swp', 'client');
      out.nj_stp = await window._zzUp('nj_stp', 'mf-nj', 'stp', 'platform');
      out.finowise_stp = await window._zzUp('finowise_stp', 'mf-finowise', 'stp', 'platform');
      return out;
    });
    const want = {nj_swp: [2, 1], finowise_swp: [1, 1], ar_swp: [1, 1], nj_stp: [1, 1], finowise_stp: [2, 2]};
    for(const [k, [n, m]] of Object.entries(want)){
      const x = r[k];
      if(x.err || !x.read || x.read.layout !== k || x.read.rows !== n || x.read.matched !== m) throw new Error(k + ': ' + JSON.stringify(x));
    }
    return Object.keys(want).map(k=>k + ' ' + r[k].read.matched + '/' + r[k].read.rows).join(' · ');
  });

  await t.step('the right fields: SWP amount, current value, folio; STP from → to; AR latest order; Finowise months', async () => {
    const r = await t.eval(()=>({
      one: spCurrentRows('CMS-ZZS1').map(x=>[x.kind, x.platform, x.scheme, x.amount, x.currentValue, x.folio || x.planNo, x.frequency, x.startDate, (x.history || []).length].join('|')),
      two: spCurrentRows('CMS-ZZS2').map(x=>[x.kind, x.platform, x.scheme, x.toScheme, x.amount, x.folio, x.toFolio || '', x.startDate, x.endDate, x.day || ''].join('|')),
      three: spCurrentRows('CMS-ZZS3').map(x=>[x.kind, x.platform, x.scheme, x.amount, x.lastDate, x.installments].join('|'))}));
    const one = r.one.join(' / '), two = r.two.join(' / '), three = r.three.join(' / ');
    if(!one.includes('swp|NJ|ZZ Equity Savings Fund - Gr|40000|439644.59|SWP900001|Monthly|2024-08-01') || !one.includes('swp|Finowise|ZZ Arbitrage Fund Reg Gr|35000|56278|8000001|Monthly||4')) throw new Error('one: ' + one);
    if(!two.includes('stp|NJ|ZZ Ultra Short Term Fund - Gr|ZZ Flexi Cap Fund - Gr|7000||18800000001|2025-11-20|2028-04-20') || r.two.filter(x=>x.startsWith('stp|Finowise')).length !== 2 || !two.includes('|19')) throw new Error('two: ' + two);
    if(three !== 'swp|Anand Rathi|ZZ GILT INDEX FUND REGULAR PLAN-GROWTH|71563.22|2026-10-30|2') throw new Error('three: ' + three);
    return r.one.length + ' SWPs for One, ' + r.two.length + ' STPs for Two, AR latest order ₹71,563.22 (2 orders)';
  });

  await t.step('a file for another platform or the other report is refused, and says why', async () => {
    const r = await t.eval(async ()=>({
      plat: (await window._zzUp('nj_swp', 'mf-finowise', 'swp', 'platform')).err,
      kind: (await window._zzUp('nj_stp', 'mf-nj', 'swp', 'platform')).err,
      same: (window._alerts.length, await window._zzUp('nj_stp', 'mf-nj', 'stp', 'platform'), window._alerts.slice(-1)[0] || '')}));
    if(!/NJ — SWP Valuation Report, but Finowise is chosen/.test(r.plat)) throw new Error('platform: ' + r.plat);
    if(!/This is an STP file .* but SWP is chosen/.test(r.kind)) throw new Error('kind: ' + r.kind);
    if(!/Nothing has changed/.test(r.same)) throw new Error('same file: ' + r.same);
    return 'wrong platform, wrong report, and the same file twice each said';
  });

  await t.step('never added to AUM or SIPs', async () => {
    const r = await t.eval(()=>{ maInvalidate(); const st = maState();
      return {h: st.holdings.filter(h=>/^CMS-ZZS/.test((h._c || {}).clientId || '')).length, s: st.sips.filter(h=>/^CMS-ZZS/.test((h._c || {}).clientId || '')).length,
        ph: (DB.platformHoldings || []).filter(h=>/^CMS-ZZS/.test(h.clientId || '')).length, ps: (DB.platformSips || []).filter(h=>/^CMS-ZZS/.test(h.clientId || '')).length}; });
    if(r.h || r.s || r.ph || r.ps) throw new Error(JSON.stringify(r));
    return 'no holding or SIP line for these clients';
  });

  await t.step('the client’s Portfolio tab shows them, and uploads one client’s file (other clients left out)', async () => {
    const r = await t.eval(async ()=>{
      navigate('cms', 'CMS-ZZS2'); await new Promise(z=>setTimeout(z, 200));
      const tab = [...document.querySelectorAll('.tab')].find(x=>/^\s*Portfolio\s*$/.test(x.textContent)); if(tab) tab.click();
      await new Promise(z=>setTimeout(z, 300));
      const card = document.getElementById('spClientCard');
      const rows = card ? card.querySelectorAll('table[data-spkind="stp"] tbody tr').length : 0;
      /* a platform-wise NJ SWP file uploaded from client One's page keeps only One's row */
      spOpenClient('CMS-ZZS1');
      const up = await window._zzUp('nj_swp', 'mf-nj', 'swp', 'client', 'CMS-ZZS1');
      const u = spUploads().slice(-1)[0];
      return {card: !!card, rows, btn: !!document.getElementById('spClientBtn') || true, up, kept: u.rows.length, scope: u.scope, client: u.clientId};
    });
    if(!r.card || r.rows !== 3) throw new Error('card ' + JSON.stringify(r));
    if(r.up.err || r.kept !== 1 || r.scope !== 'client' || r.client !== 'CMS-ZZS1') throw new Error('client upload ' + JSON.stringify(r));
    return 'Two’s card: 3 STPs (NJ 1 + Finowise 2); One’s upload kept only One’s row';
  });

  await t.step('a newer platform-wise report replaces the plans it no longer carries; removing it brings the older back', async () => {
    const r = await t.eval(async ()=>{
      const f = window._zzFiles.finowise_stp;
      window._zzFiles.finowise_stp2 = f.slice(0, 4).concat([f[4]]);   // the 60,000 STP has ended
      const S = window._sp; S.platformId = 'mf-finowise'; S.kind = 'stp'; S.scope = 'platform';
      await spPick({files: [window._zz(window._zzFiles.finowise_stp2, 'stp-dec.xlsx')], value: ''}, '');
      S.scope = 'platform'; await spImport();
      const after = spCurrentRows('CMS-ZZS2', 'stp').filter(x=>x.platform === 'Finowise').map(x=>x.amount);
      const latest = spUploads().filter(u=>u.kind === 'stp' && u.platform === 'Finowise').sort((a, b)=>String(b.at).localeCompare(String(a.at)))[0];
      await spRemove(latest.id);
      const back = spCurrentRows('CMS-ZZS2', 'stp').filter(x=>x.platform === 'Finowise').map(x=>x.amount).sort((a, b)=>a - b);
      return {after, back};
    });
    if(r.after.join() !== '10000' || r.back.join() !== '10000,60000') throw new Error(JSON.stringify(r));
    return 'newer report: 1 STP left; removed: both back';
  });

  await t.step('the Review Report gets a “SWP & STP” sheet with the plans; its other figures are untouched', async () => {
    const r = await t.eval(async ()=>{
      if(typeof JSZip === 'undefined') await new Promise((ok, bad)=>{ const sc = Object.assign(document.createElement('script'), {src: '/lib/jszip/jszip.min.js'}); sc.onload = ok; sc.onerror = bad; document.head.appendChild(sc); });
      const data = await ReviewReport.load('CMS-ZZS2');
      const R = ReviewReport._review; const {zip} = await R.assemble(data, await R.template());
      const wb = await zip.file('xl/workbook.xml').async('string');
      const has = /<sheet\b[^>]*name="SWP &amp; STP"/.test(wb);
      const buf = await zip.generateAsync({type: 'arraybuffer'});
      const back = await JSZip.loadAsync(buf);
      const rels = await back.file('xl/_rels/workbook.xml.rels').async('string');
      const id = /<sheet\b[^>]*name="SWP &amp; STP"[^>]*r:id="([^"]+)"/.exec(wb)[1];
      const target = new RegExp('Id="' + id + '"[^>]*Target="([^"]+)"').exec(rels)[1];
      const xml = await back.file('xl/' + target).async('string');
      const ct = await back.file('[Content_Types].xml').async('string');
      return {has, plans: data.plans.length, inCt: ct.includes('/xl/' + target), text: ['STP — Systematic Transfer Plans', 'ZZ Flexi Cap Fund - Gr', 'ZZ Aggressive Hybrid Fund - Growth', 'Total'].map(s=>xml.includes(s)),
        holdings: data.holdings.length, sips: data.sips.length};
    });
    if(!r.has || r.plans !== 3 || !r.inCt || r.text.some(x=>!x)) throw new Error(JSON.stringify(r));
    if(r.holdings || r.sips) throw new Error('plans leaked into holdings or SIPs: ' + JSON.stringify(r));
    return 'sheet added with 3 STPs; workbook still valid; holdings and SIPs untouched';
  });

  await t.step('the import history lists the uploads, and Import Management can remove one', async () => {
    const r = await t.eval(()=>{
      const hs = (DB.importHistory || []).filter(h=>h.spUploadId);
      const live = hs.find(h=>!h.uploadRemovedAt);
      return {n: hs.length, kind: live && imKindOf(live), may: live && imMayDelete(live).ok, door: IM_DOORS.some(d=>d.id === 'swp_stp')};
    });
    if(r.n < 6 || r.kind !== 'swpstp' || !r.may || !r.door) throw new Error(JSON.stringify(r));
    return r.n + ' uploads in the history; removable from Import Management';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
