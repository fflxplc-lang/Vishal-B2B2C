/* THE FIRM'S OWN INCENTIVE GRID, CHECKED AGAINST THE SHEET IT CAME FROM.

   The grid is "RE Incentive Model Dec 2026 Final" (sheets FINAL and
   Back End). It replaced the seven-stream slab template: every line of
   business now earns Earned Points (weighted credit x the product's
   factor rate), review meetings and new clients earn points over a
   minimum, and the month pays when Total EP beats the monthly gross
   salary, with a multiplier on the excess.

   The sample below is the workbook's own filled-in month, line for
   line: four Net Sales lines, one Fresh SIP line, five insurance lines,
   34 meetings, 15 new clients and a CTC of 4,00,000. Every figure
   asserted here was read off a cell of FINAL.

   One deliberate difference, ruled by the firm: FINAL's Insurance total
   (X92/Z92) sums rows 82-88 and so leaves out the Health line on row
   90. BOSS counts every line. Without that line BOSS gives the workbook's 52,752.33
   exactly, and that is asserted too.

   Then the edges, because a payout argument is always about an edge:
   the qualifier, each multiplier band, the minimums, and a line whose
   product is not on the firm's list. */
const {suite} = require('../lib/harness');

/* FINAL, filled in exactly as the workbook ships it. */
const SAMPLE = {
  id:'INC-SAMPLE', userId:'', month:'2026-12', kind:'sales',
  annualCtc:400000, branch:'', designation:'', status:'Draft',
  netSalesRows:[
    {cat:'Mutual Fund',  sub:'Equity',       source:'Self', meeting:'Joint Meeting alongwith Colleague - Support Role', amount:5000000},
    {cat:'Corporate FD', sub:'Corporate FD', source:'Self', meeting:'Joint Meeting alongwith Colleague - Leader Role',  amount:1000000},
    {cat:'PMS',          sub:'Hybrid',       source:'Self', meeting:'Independent meeting ',                             amount:5000000},
    {cat:'PMS',          sub:'Hybrid',       source:'Self', meeting:'Joint Meeting alongwith Colleague - Support Role', amount:5000000}],
  sipRows:[
    {cat:'Direct Equity', sub:'Stocks Advisory', source:'Self', meeting:'Independent meeting ', amount:55000}],
  insuranceRows:[
    {cat:'Life',   sub:'Term Plan',     source:'Leads of Mentor recruited partners', meeting:'Independent meeting ', amount:100000},
    {cat:'Life',   sub:'Endowment',     source:'Self', meeting:'Independent meeting ', amount:100000},
    {cat:'Life',   sub:'Annuity',       source:'Self', meeting:'Independent meeting ', amount:100000},
    {cat:'Life',   sub:'ULIP',          source:'Self', meeting:'Independent meeting ', amount:100000},
    {cat:'Health', sub:'Comprehensive', source:'Self', meeting:'Independent meeting ', amount:34000}],
  meetingRows:[{label:'Individual', n:34}],
  clientRows:[{label:'Reference by existing Client', n:15}],
};

suite(async t => {

  t.section('every line of business, credited and pointed the workbook’s way');

  await t.step('the three multipliers, the weighted credit, the factor rate and the points on each line', async () => {
    const r = await t.eval((sheet)=>{
      const out = incCalculate(sheet);
      const say = p => [p.pcw, p.lsw, p.mw, p.mult, p.credit, p.rate, Math.round(p.ep * 100) / 100].join('/');
      return {inv: out.sections.investment.map(say), sip: out.sections.sip.map(say),
              ins: out.sections.insurance.map(say), bad: out.problems.length};
    }, SAMPLE);
    /* FINAL O/R/T/V/X/AC/Z on rows 36-42, 65 and 82-90. */
    const want = {
      inv: ['1/1/0.5/0.5/2500000/0.007/17500', '1/1/0.75/0.75/750000/0.002/1500',
            '1/1/1/1/5000000/0.007/35000', '1/1/0.5/0.5/2500000/0.007/17500'],
      sip: ['1/1/1/1/55000/0.06/3300'],
      ins: ['1/0.25/1/0.25/25000/0.03/750', '1/1/1/1/100000/0.02/2000', '1/1/1/1/100000/0.0075/750',
            '1/1/1/1/100000/0.009/900', '1/1/1/1/34000/0.015/510'],
    };
    ['inv','sip','ins'].forEach(k=>{
      if(r[k].join(' | ') !== want[k].join(' | '))
        throw new Error(k + ' reads ' + r[k].join(' | ') + '\n  want ' + want[k].join(' | '));
    });
    if(r.bad) throw new Error(r.bad + ' line(s) failed to look up');
    return 'ten lines, every PCW, LSW, MTW, multiplier, credit, rate and EP matching FINAL';
  });

  await t.step('the TOTAL under each section', async () => {
    const r = await t.eval((sheet)=>{
      const o = incCalculate(sheet);
      return {invA:o.totals.investment.amount, invC:o.totals.investment.credit, invE:o.totals.investment.ep,
              sipC:o.totals.sip.credit, sipE:o.totals.sip.ep, insC:o.totals.insurance.credit, insE:o.totals.insurance.ep};
    }, SAMPLE);
    const want = {invA:16000000, invC:10750000, invE:71500, sipC:55000, sipE:3300, insC:359000, insE:4910};
    Object.keys(want).forEach(k=>{
      if(Math.round(r[k] * 100) !== want[k] * 100) throw new Error(k + ' is ' + r[k] + ', want ' + want[k]);
    });
    return 'X58 1,07,50,000 · Z58 71,500 · X75 55,000 · Z75 3,300 · insurance 4,910 EP (FINAL’s Z92 is 4,400 without the Health line)';
  });

  t.section('the five streams and the payout');

  await t.step('meetings and new clients earn over their minimums', async () => {
    const r = await t.eval((sheet)=>incCalculate(sheet).streams.map(s=>[s.key, Math.round(s.business),
      Math.round(s.ep * 100) / 100].join('|')), SAMPLE);
    const want = ['netSales|10750000|71500', 'freshSip|55000|3300', 'insurance|359000|4910',
                  'meetings|34|90', 'newClients|15|2000'];
    if(r.join(' ; ') !== want.join(' ; ')) throw new Error(r.join(' ; ') + '\n want ' + want.join(' ; '));
    return '(34 − 25) × 10 = 90 · (15 − 5) × 200 = 2,000';
  });

  await t.step('without the Health line it is the workbook’s 52,752.33 to the paisa', async () => {
    const r = await t.eval((sheet)=>{
      const s = JSON.parse(JSON.stringify(sheet));
      s.insuranceRows = s.insuranceRows.filter(x=>x.cat !== 'Health');
      const o = incCalculate(s);
      return {ep:o.totalEp, q:o.qualifier, qa:o.qualifiedAmount, m:o.multiplier.factor, total:o.total, ok:o.qualified};
    }, SAMPLE);
    if(Math.abs(r.ep - 81290) > 0.001) throw new Error('Total EP ' + r.ep + ', FINAL!T21 says 81,290');
    if(Math.abs(r.q - 33333.333) > 0.01) throw new Error('qualifier ' + r.q);
    if(!r.ok || Math.abs(r.qa - 47956.667) > 0.01) throw new Error('qualified amount ' + r.qa + ', FINAL!T26 says 47,956.67');
    if(r.m !== 1.1) throw new Error('multiplier ' + r.m);
    if(Math.abs(r.total - 52752.333) > 0.01) throw new Error('final ' + r.total + ', FINAL!T28 says 52,752.33');
    return 'T21 81,290 · T24 Qualified · T26 47,956.67 · ×1.1 · T28 ₹52,752.33';
  });

  await t.step('with every line counted it is 53,313.33', async () => {
    const r = await t.eval((sheet)=>{ const o = incCalculate(sheet);
      return {ep:o.totalEp, total:o.total, split:o.disbursal.map(d=>Math.round(d.amount * 100) / 100)}; }, SAMPLE);
    if(Math.abs(r.ep - 81800) > 0.001) throw new Error('Total EP ' + r.ep);
    if(Math.abs(r.total - 53313.333) > 0.01) throw new Error('final ' + r.total);
    if(r.split.join('/') !== '26656.67/13328.33/13328.33') throw new Error('split ' + r.split.join('/'));
    return 'Total EP 81,800 → ₹53,313.33, paid 50 / 25 / 25';
  });

  await t.step('each part is paid in its own month: next month, after the quarter, the April after the year', async () => {
    const r = await t.eval(()=>['2026-12','2026-10','2026-04','2027-03'].map(m=>
      ['Monthly','Quarterly','Annual'].map(l=>incPayMonth(m, l)).join(' ')));
    const want = ['2027-01 2027-01 2027-04', '2026-11 2027-01 2027-04', '2026-05 2026-07 2027-04', '2027-04 2027-04 2027-04'];
    if(r.join(' | ') !== want.join(' | ')) throw new Error(r.join(' | ') + '\n want ' + want.join(' | '));
    return 'Dec-26 → Jan / Jan / Apr-27 · Oct-26 → Nov / Jan / Apr · Apr-26 → May / Jul / Apr-27 · Mar-27 → Apr / Apr / Apr';
  });

  t.section('the edges a payout gets argued over');

  /* CTC 1,20,000 → salary 10,000. 25 meetings earn nothing, and each
     new client over 5 is 200 points, so EP = (clients − 5) × 200. */
  const edge = n => ({id:'INC-EDGE', month:'2026-12', annualCtc:120000, status:'Draft',
    netSalesRows:[], sipRows:[], insuranceRows:[], meetingRows:[{n:25}], clientRows:[{n}]});

  await t.step('Total EP equal to the salary does not qualify; above it does', async () => {
    const r = await t.eval((sheets)=>sheets.map(s=>{ const o = incCalculate(s);
      return [o.totalEp, o.qualified, Math.round(o.total * 100) / 100].join('|'); }), [edge(55), edge(56)]);
    if(r.join(' ; ') !== '10000|false|0 ; 10200|true|200') throw new Error(r.join(' ; '));
    return '10,000 EP against a 10,000 salary pays nothing; 10,200 pays ₹200 — the workbook’s strict >';
  });

  await t.step('each multiplier band starts at its own salary multiple', async () => {
    const r = await t.eval((sheets)=>sheets.map(s=>{ const o = incCalculate(s);
      return o.multiplier.factor + '@' + Math.round(o.total * 100) / 100; }),
      [edge(104), edge(105), edge(154), edge(155), edge(204), edge(205)]);
    const want = ['1@9800', '1.1@11000', '1.1@21780', '1.2@24000', '1.2@35760', '1.3@39000'];
    if(r.join(' ') !== want.join(' ')) throw new Error(r.join(' ') + '\n want ' + want.join(' '));
    return 'just under 1× → 1 · exactly 1× → 1.1 · 2× → 1.2 · 3× → 1.3';
  });

  await t.step('under the minimum earns nothing, unless Setup asks for the raw formula', async () => {
    const r = await t.eval(async (sheet)=>{
      const s = JSON.parse(JSON.stringify(sheet));
      s.meetingRows = [{n:20}]; s.clientRows = [{n:2}];
      const zero = incCalculate(s).streams.filter(x=>x.kind === 'count').map(x=>x.ep);
      const was = DB.config.incentive;
      DB.config.incentive = Object.assign({}, was, {model:'ep', belowThreshold:'negative'});
      const neg = incCalculate(s).streams.filter(x=>x.kind === 'count').map(x=>x.ep);
      DB.config.incentive = was;
      return {neg, zero};
    }, SAMPLE);
    if(r.zero.join('/') !== '0/0') throw new Error('by default it gave ' + r.zero.join('/'));
    if(r.neg.join('/') !== '-50/-600') throw new Error('the raw formula gave ' + r.neg.join('/'));
    return '20 meetings and 2 clients earn 0 and 0 (the firm’s rule); −50 and −600 on the raw formula';
  });

  await t.step('a line that is not on the firm’s lists is dropped, loudly', async () => {
    const r = await t.eval((sheet)=>{
      const s = JSON.parse(JSON.stringify(sheet));
      s.netSalesRows = s.netSalesRows.concat([
        {cat:'Crypto', sub:'Doge', source:'Self', meeting:'Independent meeting ', amount:9999999}]);
      s.sipRows = s.sipRows.concat([{cat:'AIF', sub:'AIF', source:'Self', meeting:'Independent meeting', amount:50000}]);
      const o = incCalculate(s);
      return {ep: o.totals.investment.ep, sipEp: o.totals.sip.ep, dropped: o.totals.investment.dropped + o.totals.sip.dropped,
              why: o.problems.map(p=>p.why.join(' ')).join(' | ')};
    }, SAMPLE);
    if(Math.round(r.ep) !== 71500 || Math.round(r.sipEp) !== 3300) throw new Error('an unknown line reached a total: ' + JSON.stringify(r));
    if(r.dropped !== 2) throw new Error('they were not reported: ' + JSON.stringify(r));
    if(!/Crypto/.test(r.why) || !/no Fresh SIP factor rate/.test(r.why)) throw new Error('the reasons: ' + r.why);
    return 'an unknown product and an AIF SIP (no SIP rate in Back End) both left out and named';
  });

  await t.step('meeting type: independent 1, senior 0.25, colleague leading 0.75, supporting 0.5', async () => {
    const r = await t.eval((sheet)=>{
      const at = m => { const s = JSON.parse(JSON.stringify(sheet));
        s.netSalesRows = [{cat:'Mutual Fund', sub:'Equity', source:'Company', meeting:m, amount:100000}];
        return incCalculate(s).totals.investment.credit; };
      return [at('Independent meeting'), at('Joint Meeting alongwith Senior'),
              at('Joint Meeting alongwith Colleague - Leader Role'), at('Joint Meeting alongwith Colleague - Support Role')];
    }, SAMPLE);
    if(r.join('/') !== '75000/18750/56250/37500') throw new Error(r.join('/'));
    return 'with Company 0.75: 75,000 · 18,750 · 56,250 · 37,500';
  });

  t.section('moving off the old slab grid');

  await t.step('a grid saved under the slab template reads the Dec 2026 tables, and keeps the firm’s own settings', async () => {
    const r = await t.eval(()=>{
      const was = DB.config.incentive;
      DB.config.incentive = {source:'RE Incentive Template (02-12-2026)', slabCtc:400000, pointValue:42,
        salesRoles:['ZZ Seller'], sourceCredit:[{label:'Self', factor:1.25}], streams:[{key:'callLogs'}]};
      const c = incentiveConfig();
      DB.config.incentive = was;
      return {self: c.sourceCredit.find(x=>x.label === 'Self').factor, streams: c.streams, pv: c.pointValue,
              roles: c.salesRoles, src: c.source};
    });
    if(r.self !== 1 || r.streams !== undefined) throw new Error('old tables still read: ' + JSON.stringify(r));
    if(r.pv !== 42 || (r.roles || []).join() !== 'ZZ Seller') throw new Error('firm settings lost: ' + JSON.stringify(r));
    return 'Self 1 (was 1.25), no streams; point value and sales roles kept';
  });

  await t.step('a month finalised under the old grid still shows what it was paid', async () => {
    const r = await t.eval((sheet)=>{
      const s = JSON.parse(JSON.stringify(sheet));
      s.status = 'Finalised';
      s.snapshot = {total: 20092.5, streams:[{key:'netSales', label:'Net Sales', qualified:true, slab:'Silver Slab', incentive:3187.5}], problems:[]};
      let html = '', err = '';
      try { html = incResultCardsHtml(s, incResultOf(s)) + incResultHtml(s, incResultOf(s)); } catch(e){ err = e.message; }
      return {err, old: /old slab grid/.test(html), amount: /20,09[23]/.test(html)};
    }, SAMPLE);
    if(r.err || !r.old || !r.amount) throw new Error(JSON.stringify(r));
    return 'shown as finalised under the old grid at its ₹20,092.50';
  });

  await t.step('nothing was alerted', async () => {
    if(t.dialogs.length) throw new Error('alerts: ' + t.dialogs.join(' | ').slice(0, 200));
    return 'none';
  });
});
