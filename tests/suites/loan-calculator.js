// Asked 21-12-2026: "add this calculator" (Loan_Calculator.xlsx). The Loan calculator on the Calculator page gives
// the workbook's own figures, month by month, and can be saved as a proposal and downloaded as a PDF.
const {suite} = require('../lib/harness');
/* Calculation!I17:L76 of the workbook as Excel saved it: EMI, principal, interest, closing balance */
const SHEET = [[16607,10607,6000,789393],[16607,10686.55,5920.45,778706.45],[16607,10766.7,5840.3,767939.75],[16607,10847.45,5759.55,757092.3],[16607,10928.81,5678.19,746163.49],[16607,11010.77,5596.23,735152.72],[16607,11093.35,5513.65,724059.37],[16607,11176.55,5430.45,712882.82],[16607,11260.38,5346.62,701622.44],[16607,11344.83,5262.17,690277.61],[16607,11429.92,5177.08,678847.69],[16607,11515.64,5091.36,667332.05],[16607,11602.01,5004.99,655730.04],[16607,11689.02,4917.98,644041.02],[16607,11776.69,4830.31,632264.33],[16607,11865.02,4741.98,620399.31],[16607,11954.01,4652.99,608445.3],[16607,12043.66,4563.34,596401.64],[16607,12133.99,4473.01,584267.65],[16607,12224.99,4382.01,572042.66],[16607,12316.68,4290.32,559725.98],[16607,12409.06,4197.94,547316.92],[16607,12502.12,4104.88,534814.8],[16607,12595.89,4011.11,522218.91],[16607,12690.36,3916.64,509528.55],[16607,12785.54,3821.46,496743.01],[16607,12881.43,3725.57,483861.58],[16607,12978.04,3628.96,470883.54],[16607,13075.37,3531.63,457808.17],[16607,13173.44,3433.56,444634.73],[16607,13272.24,3334.76,431362.49],[16607,13371.78,3235.22,417990.71],[16607,13472.07,3134.93,404518.64],[16607,13573.11,3033.89,390945.53],[16607,13674.91,2932.09,377270.62],[16607,13777.47,2829.53,363493.15],[16607,13880.8,2726.2,349612.35],[16607,13984.91,2622.09,335627.44],[16607,14089.79,2517.21,321537.65],[16607,14195.47,2411.53,307342.18],[16607,14301.93,2305.07,293040.25],[16607,14409.2,2197.8,278631.05],[16607,14517.27,2089.73,264113.78],[16607,14626.15,1980.85,249487.63],[16607,14735.84,1871.16,234751.79],[16607,14846.36,1760.64,219905.43],[16607,14957.71,1649.29,204947.72],[16607,15069.89,1537.11,189877.83],[16607,15182.92,1424.08,174694.91],[16607,15296.79,1310.21,159398.12],[16607,15411.51,1195.49,143986.61],[16607,15527.1,1079.9,128459.51],[16607,15643.55,963.45,112815.96],[16607,15760.88,846.12,97055.08],[16607,15879.09,727.91,81175.99],[16607,15998.18,608.82,65177.81],[16607,16118.17,488.83,49059.64],[16607,16239.05,367.95,32820.59],[16607,16360.85,246.15,16459.74],[16583.19,16459.74,123.45,0]];
suite(async t => {
  await t.home();
  await t.step('the Loan calculator is on the Calculator page', async () => {
    await t.eval(() => { navigate('calculators'); calcPick('loan'); });
    await t.wait(200);
    const r = await t.eval(() => ({tabs: document.querySelector('.res-tabs').innerText, on: document.querySelector('.res-tab.on').innerText, date: (document.getElementById('calc_loan_first') || {}).type}));
    if(!/Loan/.test(r.on) || r.date !== 'date') throw new Error(JSON.stringify(r));
    return r.on.trim();
  });
  await t.step('the workbook\'s example gives the workbook\'s figures, every month to the paisa', async () => {
    const r = await t.eval(() => {
      const def = calcDef('loan'), raw = {type:'Car Loan', price:'1000000', down:'200000', rate:'9', years:'5', fee:'1', first:'2027-02-05'};
      calcState().vals.loan = Object.assign({}, raw); render();
      const x = calcRun(def, raw);
      return {err: x.error, cards: x.cards, months: x.monthly.rows.map(m => [m[4], m[5], m[6], m[7]]), first: x.monthly.rows[0][2], last: x.monthly.rows[59][2],
        years: x.table.rows, out: document.getElementById('calcOut').innerText, warn: x.summary || ''};
    });
    if(r.err) throw new Error(r.err);
    if(r.months.length !== 60) throw new Error(r.months.length + ' months');
    r.months.forEach((m, k) => m.forEach((v, j) => { if(Math.abs(v - SHEET[k][j]) > 0.005) throw new Error('EMI ' + (k + 1) + ' col ' + j + ': ' + v + ' vs ' + SHEET[k][j]); }));
    const want = ['8,00,000', '16,607', '1,96,396', '12,04,396', '8,000', '24.55%', '16,583 on', '1,99,284', '1,32,668', '6,67,332'];
    const miss = want.filter(w => r.out.indexOf(w) < 0);
    if(miss.length) throw new Error('missing ' + miss.join(', ') + '\n' + r.out.slice(0, 900));
    const y5 = r.years[4];
    if(Math.abs(y5[1] - 199260.19) > 0.005 || Math.abs(y5[3] - 9382.36) > 0.005 || y5[4] !== 0) throw new Error('year 5 ' + y5);
    if(r.warn) throw new Error('warned: ' + r.warn);
    if(!/2027/.test(r.first) || !/2032/.test(r.last)) throw new Error('dates ' + r.first + ' … ' + r.last);
    return 'EMI ₹16,607 · interest ₹1,96,396.19 · last EMI ₹16,583.19 on ' + r.last;
  });
  await t.step('the workbook\'s check, a 0% loan and a 31 January start', async () => {
    const r = await t.eval(() => {
      const def = calcDef('loan'), base = {type:'Car Loan', price:'1000000', down:'200000', rate:'9', years:'8', fee:'1', first:'2027-01-31'};
      const long = calcRun(def, base);
      const zero = calcRun(def, Object.assign({}, base, {rate:'0', years:'5'}));
      const none = calcRun(def, Object.assign({}, base, {down:'1000000'}));
      const badYears = calcRun(def, Object.assign({}, base, {years:'31'}));
      return {warn: long.summary, feb: long.monthly.rows[1][2], emi0: zero.headline.value, int0: zero.monthly.rows.reduce((a, m) => a + m[6], 0), none: none.error, bad: badYears.error};
    });
    if(!/longer than usual/.test(r.warn || '')) throw new Error('no warning');
    if(!/28/.test(r.feb)) throw new Error('Feb date ' + r.feb);
    if(Math.abs(r.emi0 - 800000 / 60) > 0.001 || r.int0 !== 0) throw new Error('0%: ' + r.emi0 + ' ' + r.int0);
    if(!/no loan/.test(r.none || '') || !/Tenure/.test(r.bad || '')) throw new Error(r.none + ' / ' + r.bad);
    return '8-year car loan warned; 31 Jan → 28 Feb; 0% splits evenly';
  });
  await t.step('saved as a proposal and downloaded as a PDF', async () => {
    await t.eval(() => proposalNew());
    await t.wait(200);
    await t.eval(() => { document.getElementById('f_propName').value = 'ZZ Loan Prospect'; document.getElementById('f_propTitle').value = 'ZZ car loan'; });
    await t.eval(() => proposalSave());
    await t.wait(600);
    const p = await t.eval(async () => (await sget('proposals', [])).find(x => x.title === 'ZZ car loan'));
    if(!p || p.calc !== 'loan' || p.inputs.first !== '2027-02-05' || !p.headline || p.headline.value !== 16607) throw new Error(JSON.stringify(p).slice(0, 300));
    const blocks = await t.eval(id => { const p = DB.proposals.find(x => x.id === id); const {def, r} = proposalResult(p); return JSON.stringify(resPdfBlocks(def, p.inputs, r, {title: p.title})); }, p.id);
    for(const w of ['Month-by-month repayment schedule', 'Year-wise summary', 'First EMI date', '16,607']) if(blocks.indexOf(w) < 0) throw new Error('PDF lacks ' + w);
    return 'proposal saved with EMI ₹16,607; PDF has the schedule';
  });
});
