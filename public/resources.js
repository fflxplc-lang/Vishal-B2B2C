/* =====================================================================
   RESOURCES — CALCULATOR AND PROPOSALS (17-12-2026)

   Asked for: "add a resource module in this add two sub module Calculator and Proposals. in the
   calculator add different types of mutual fund related calculator and add one more calculator Home
   Loan follow the excel for building it" (Home_loan_and_SIP_calculator.xlsx).

   CALCULATOR. One page, a calculator to a tab. Each is declared in CALCS: its inputs (with the range
   each is allowed) and a compute() that turns them into cards, a year-by-year table and a chart. The
   inputs are this person's own (kept in the page, per calculator, until they leave), so nothing is
   written anywhere while they work out figures. Mutual fund calculators: SIP, Step-up SIP, Lumpsum,
   SWP, Goal Planner, Cost of Delay, Retirement and CAGR. The Home Loan calculator is the workbook's own
   arithmetic, cell for cell: the same inputs and allowed ranges (Calculator!B13), the same EMIs (PMT),
   balances and SIP values (FV), the same monthly schedule (sheet Monthly) and year-by-year table (sheet
   Year by year), the same "SIP could clear the loan after", the same-spend comparison and the same note.

   PROPOSALS. Any result can be saved as a proposal for a client, a lead or a person named by hand. A
   proposal keeps the calculator and its inputs (so it is always worked out again by the same code) and a
   copy of the headline figures as they were when it was saved. Proposals are a record store of their
   own, `proposals`, read and written by the client's or lead's scope like a note on it (access.js
   RULES.proposals), and always by whoever made it. Each can be opened, printed (a clean page with the
   firm's name, the figures, the chart and the note on assumptions), reopened in the calculator, marked
   Draft / Shared / Accepted / Archived.
   ===================================================================== */
const RES_KEY = 'proposals';
const RES_STATUSES = ['Draft', 'Shared', 'Accepted', 'Archived'];

/* ---- arithmetic (as the spreadsheet does it) ------------------------ */
/* PMT, as a positive EMI: rate per period, periods, principal. */
function resPmt(rate, n, pv){ if(!n) return 0; return rate === 0 ? pv / n : pv * rate / (1 - Math.pow(1 + rate, -n)); }
/* FV of n payments of p at the end of each period: Excel's FV(rate, n, -p). */
function resFvAnnuity(rate, n, p){ return rate === 0 ? p * n : p * (Math.pow(1 + rate, n) - 1) / rate; }
/* What is still owed after n EMIs: MAX(0, FV(rate, n, emi, -pv)). */
function resOwed(rate, n, emi, pv){ return Math.max(0, pv * Math.pow(1 + rate, n) - resFvAnnuity(rate, n, emi)); }

/* ---- numbers as people read them ------------------------------------ */
function resRs(n){
  const v = Math.round(Number(n) || 0);
  if(v < 0) return '−' + resRs(-v);
  return (typeof money === 'function') ? money(v) : '₹' + v.toLocaleString('en-IN');
}
function resShort(n){
  const v = Number(n) || 0, a = Math.abs(v);
  if(v < 0) return '−' + resShort(-v);
  if(a >= 1e7) return '₹' + (v / 1e7).toFixed(2) + ' Cr';
  if(a >= 1e5) return '₹' + (v / 1e5).toFixed(2) + ' L';
  return resRs(v);
}
function resPct(f, d){ return (Number(f) * 100).toFixed(d === undefined ? 2 : d) + '%'; }
function resYm(months){ const y = Math.floor(months / 12), m = months % 12; return (y ? y + ' yr' : '') + (y && m ? ' ' : '') + (m ? m + ' mo' : '') || '0 mo'; }

/* ---- the calculators -------------------------------------------------
   input types: money (₹), pct (entered as 12 for 12%), years / months / age (whole numbers),
   int, choice. Blank is allowed only where optional is set. */
const RES_TIMING = {k:'timing', label:'Instalment paid at', type:'choice', def:'start', options:[['start', 'Start of each month'], ['end', 'End of each month']]};
/* Loan Calculator workbook, sheet "Loan Types": the type, its typical longest tenure in years (only used to
   warn) and what to keep in mind. */
const RES_LOAN_TYPES = [
  ['Home Loan', 30, 'Bank funds only part of the property value; you pay the rest as down payment.'],
  ['Loan Against Property', 15, 'Your property is mortgaged; enter 0 down payment and the loan amount needed.'],
  ['Car Loan', 7, 'Used-car loans tend to have shorter tenure and a higher rate than new-car loans.'],
  ['Two-Wheeler Loan', 5, 'Down payment is usually a small share of the on-road price.'],
  ['Personal Loan', 5, 'Unsecured – no down payment, enter 0. Rates are generally higher.'],
  ['Education Loan', 15, 'Many have a study-period moratorium; this assumes EMIs start from the date you enter.'],
  ['Gold Loan', 3, 'Many gold loans are bullet repayment; this shows the EMI version.'],
  ['Business Loan', 5, 'Unsecured or secured; enter 0 down payment and the amount needed.']];
/* The 5th of next month, as YYYY-MM-DD: the first EMI date offered. */
function resNextFifth(){ const d = new Date(); const y = d.getFullYear() + (d.getMonth() === 11 ? 1 : 0), m = (d.getMonth() + 1) % 12 + 1; return y + '-' + String(m).padStart(2, '0') + '-05'; }
const CALCS = [
  {id:'sip', icon:'📈', label:'SIP', about:'What a monthly SIP may grow to.',
   inputs:[
     {k:'amount', label:'Monthly SIP', type:'money', def:10000, min:100, max:1e8},
     {k:'ret', label:'Expected return (per year)', type:'pct', def:12, min:0, max:40},
     {k:'years', label:'Period (years)', type:'years', def:15, min:1, max:50},
     RES_TIMING,
     {k:'infl', label:'Inflation (per year, optional)', type:'pct', min:0, max:20, optional:true, hint:'Shows the value in today\'s money'}],
   compute: v => {
     const i = v.ret / 12, N = v.years * 12, due = v.timing === 'start';
     let bal = 0; const rows = [], chart = [[0, 0, 0]];
     for(let k = 1; k <= N; k++){ bal = due ? (bal + v.amount) * (1 + i) : bal * (1 + i) + v.amount;
       if(k % 12 === 0){ const inv = v.amount * k; rows.push([k / 12, inv, bal, bal - inv]); chart.push([k / 12, inv, bal]); } }
     const inv = v.amount * N;
     const cards = [{label:'Total invested', value:inv}, {label:'Estimated returns', value:bal - inv, tone:'ok'}, {label:'Estimated value', value:bal, tone:'primary'}];
     if(v.infl !== null) cards.push({label:'Value in today\'s money', value:bal / Math.pow(1 + v.infl, v.years), sub:'at ' + resPct(v.infl) + ' inflation'});
     return {cards, headline:{label:'Estimated value', value:bal},
       table:{head:['Year', 'Invested', 'Value', 'Gain'], rows},
       chart:{series:[{name:'Invested', color:'#94A1B0'}, {name:'Value', color:'#164B5E'}], points:chart},
       notes:['Monthly return = yearly return ÷ 12, instalments at the ' + (due ? 'start' : 'end') + ' of each month.']};
   }},
  {id:'stepup', icon:'🪜', label:'Step-up SIP', about:'A SIP that rises every year.',
   inputs:[
     {k:'amount', label:'Starting monthly SIP', type:'money', def:10000, min:100, max:1e8},
     {k:'step', label:'Step-up every year', type:'pct', def:10, min:0, max:100},
     {k:'ret', label:'Expected return (per year)', type:'pct', def:12, min:0, max:40},
     {k:'years', label:'Period (years)', type:'years', def:15, min:1, max:50},
     RES_TIMING],
   compute: v => {
     const i = v.ret / 12, N = v.years * 12, due = v.timing === 'start';
     let bal = 0, flat = 0, inv = 0; const rows = [], chart = [[0, 0, 0]];
     for(let k = 1; k <= N; k++){
       const p = v.amount * Math.pow(1 + v.step, Math.floor((k - 1) / 12));
       inv += p;
       bal = due ? (bal + p) * (1 + i) : bal * (1 + i) + p;
       flat = due ? (flat + v.amount) * (1 + i) : flat * (1 + i) + v.amount;
       if(k % 12 === 0){ rows.push([k / 12, p, inv, bal]); chart.push([k / 12, inv, bal]); }
     }
     return {cards:[{label:'Total invested', value:inv}, {label:'Estimated returns', value:bal - inv, tone:'ok'}, {label:'Estimated value', value:bal, tone:'primary'},
       {label:'More than a flat SIP by', value:bal - flat, sub:'a flat ' + resRs(v.amount) + ' SIP: ' + resShort(flat)}],
       headline:{label:'Estimated value', value:bal},
       table:{head:['Year', 'Monthly SIP that year', 'Invested to date', 'Value'], rows},
       chart:{series:[{name:'Invested', color:'#94A1B0'}, {name:'Value', color:'#164B5E'}], points:chart},
       notes:['The SIP rises by ' + resPct(v.step, 0) + ' at the start of each year. Monthly return = yearly return ÷ 12.']};
   }},
  {id:'lumpsum', icon:'💰', label:'Lumpsum', about:'One investment, left to grow.',
   inputs:[
     {k:'amount', label:'Amount invested', type:'money', def:500000, min:100, max:1e10},
     {k:'ret', label:'Expected return (per year)', type:'pct', def:12, min:0, max:40},
     {k:'years', label:'Period (years)', type:'years', def:10, min:1, max:50},
     {k:'infl', label:'Inflation (per year, optional)', type:'pct', min:0, max:20, optional:true}],
   compute: v => {
     const rows = [], chart = [[0, v.amount, v.amount]];
     for(let y = 1; y <= v.years; y++){ const val = v.amount * Math.pow(1 + v.ret, y); rows.push([y, val, val - v.amount]); chart.push([y, v.amount, val]); }
     const val = v.amount * Math.pow(1 + v.ret, v.years);
     const cards = [{label:'Invested', value:v.amount}, {label:'Estimated returns', value:val - v.amount, tone:'ok'}, {label:'Estimated value', value:val, tone:'primary'}];
     if(v.infl !== null) cards.push({label:'Value in today\'s money', value:val / Math.pow(1 + v.infl, v.years), sub:'at ' + resPct(v.infl) + ' inflation'});
     return {cards, headline:{label:'Estimated value', value:val},
       table:{head:['Year', 'Value', 'Gain'], rows},
       chart:{series:[{name:'Invested', color:'#94A1B0'}, {name:'Value', color:'#164B5E'}], points:chart},
       notes:['Compounded once a year.']};
   }},
  {id:'swp', icon:'🏧', label:'SWP', about:'A monthly withdrawal from a corpus — how long it lasts.',
   inputs:[
     {k:'corpus', label:'Amount invested', type:'money', def:5000000, min:1000, max:1e10},
     {k:'draw', label:'Monthly withdrawal', type:'money', def:30000, min:100, max:1e9},
     {k:'ret', label:'Expected return (per year)', type:'pct', def:8, min:0, max:40},
     {k:'years', label:'Period (years)', type:'years', def:20, min:1, max:50},
     {k:'rise', label:'Raise the withdrawal every year (optional)', type:'pct', min:0, max:50, optional:true}],
   compute: v => {
     const i = v.ret / 12, N = v.years * 12, rise = v.rise || 0;
     let bal = v.corpus, out = 0, lasted = null, inYear = 0; const rows = [], chart = [[0, v.corpus]];
     for(let k = 1; k <= N; k++){
       const w = v.draw * Math.pow(1 + rise, Math.floor((k - 1) / 12));
       bal = bal * (1 + i);
       const take = Math.min(w, bal); bal -= take; out += take; inYear += take;
       if(lasted === null && take < w - 0.5){ lasted = k; }
       if(k % 12 === 0){ rows.push([k / 12, inYear, out, bal]); chart.push([k / 12, bal]); inYear = 0; }
       if(bal <= 0.5 && lasted === null){ lasted = k; }
     }
     const cards = [{label:'Total withdrawn', value:out}, {label:'Left at the end', value:bal, tone: bal > 0.5 ? 'ok' : 'danger'}];
     cards.push(lasted !== null ? {label:'Money runs out after', text:resYm(lasted), tone:'danger'} : {label:'Lasts the full period', text:v.years + ' years', tone:'ok'});
     return {cards, headline: {label:'Left at the end', value:bal},
       table:{head:['Year', 'Withdrawn that year', 'Withdrawn to date', 'Balance'], rows},
       chart:{series:[{name:'Balance', color:'#164B5E'}], points:chart},
       notes:['Each month the balance earns yearly return ÷ 12, then the withdrawal is taken.' + (rise ? ' The withdrawal rises by ' + resPct(rise, 0) + ' each year.' : '')]};
   }},
  {id:'goal', icon:'🎯', label:'Goal Planner', about:'The SIP or lumpsum a goal needs.',
   inputs:[
     {k:'cost', label:'Goal cost in today\'s money', type:'money', def:2500000, min:1000, max:1e10},
     {k:'years', label:'Years to the goal', type:'years', def:10, min:1, max:50},
     {k:'infl', label:'Inflation (per year)', type:'pct', def:6, min:0, max:20},
     {k:'ret', label:'Expected return (per year)', type:'pct', def:12, min:0, max:40},
     {k:'have', label:'Already invested for it (optional)', type:'money', min:0, max:1e10, optional:true},
     RES_TIMING],
   compute: v => {
     const N = v.years * 12, i = v.ret / 12, due = v.timing === 'start';
     const future = v.cost * Math.pow(1 + v.infl, v.years);
     const grown = (v.have || 0) * Math.pow(1 + v.ret, v.years);
     const gap = Math.max(0, future - grown);
     const factor = resFvAnnuity(i, N, 1) * (due ? 1 + i : 1);
     const sip = gap / factor, lump = gap / Math.pow(1 + v.ret, v.years);
     const rows = [], chart = [[0, 0, v.have || 0]];
     let bal = 0;
     for(let k = 1; k <= N; k++){ bal = due ? (bal + sip) * (1 + i) : bal * (1 + i) + sip;
       if(k % 12 === 0){ const tot = bal + (v.have || 0) * Math.pow(1 + v.ret, k / 12); rows.push([k / 12, sip * k, tot, v.cost * Math.pow(1 + v.infl, k / 12)]); chart.push([k / 12, v.cost * Math.pow(1 + v.infl, k / 12), tot]); } }
     return {cards:[{label:'Goal cost then', value:future, sub:'after ' + v.years + ' years at ' + resPct(v.infl) + ' inflation'},
       {label:'Already invested grows to', value:grown}, {label:'Monthly SIP needed', value:sip, tone:'primary'}, {label:'Or one lumpsum today', value:lump}],
       headline:{label:'Monthly SIP needed', value:sip},
       table:{head:['Year', 'SIP invested to date', 'Saved by then', 'Goal cost that year'], rows},
       chart:{series:[{name:'Goal cost', color:'#F25C2A'}, {name:'Saved', color:'#164B5E'}], points:chart},
       notes:['Monthly return = yearly return ÷ 12. The lumpsum compounds once a year.']};
   }},
  {id:'delay', icon:'⏳', label:'Cost of Delay', about:'What waiting to start a SIP costs.',
   inputs:[
     {k:'amount', label:'Monthly SIP', type:'money', def:10000, min:100, max:1e8},
     {k:'ret', label:'Expected return (per year)', type:'pct', def:12, min:0, max:40},
     {k:'years', label:'Years to the goal', type:'years', def:20, min:1, max:50},
     {k:'delay', label:'Start delayed by (months)', type:'months', def:12, min:1, max:599},
     RES_TIMING],
   compute: v => {
     const N = v.years * 12, i = v.ret / 12, due = v.timing === 'start';
     if(v.delay >= N) return {error:'The delay must be shorter than the time to the goal.'};
     const f = n => resFvAnnuity(i, n, 1) * (due ? 1 + i : 1);
     const now = v.amount * f(N), late = v.amount * f(N - v.delay);
     const rows = [0, 6, 12, 24, 36, 60, 120].filter(d => d < N).map(d => [d ? resYm(d) : 'Start now', v.amount * f(N - d), now - v.amount * f(N - d), now / f(N - d)]);
     return {cards:[{label:'Start now', value:now, tone:'ok'}, {label:'Start ' + resYm(v.delay) + ' late', value:late},
       {label:'Cost of the delay', value:now - late, tone:'danger'}, {label:'SIP needed to catch up', value:now / f(N - v.delay), sub:'instead of ' + resRs(v.amount)}],
       headline:{label:'Cost of the delay', value:now - late},
       table:{head:['Start', 'Value at the goal', 'Less than starting now', 'SIP needed to match'], rows, text:[0]},
       notes:['Every case ends on the same goal date; a later start simply has fewer instalments.']};
   }},
  {id:'retire', icon:'🌅', label:'Retirement', about:'The corpus a retirement needs, and the SIP to build it.',
   inputs:[
     {k:'age', label:'Current age', type:'age', def:35, min:18, max:80},
     {k:'retAge', label:'Retirement age', type:'age', def:60, min:30, max:85},
     {k:'life', label:'Plan up to age', type:'age', def:85, min:40, max:110},
     {k:'spend', label:'Monthly expenses today', type:'money', def:50000, min:1000, max:1e8},
     {k:'infl', label:'Inflation (per year)', type:'pct', def:6, min:0, max:20},
     {k:'pre', label:'Return before retirement', type:'pct', def:12, min:0, max:40},
     {k:'post', label:'Return after retirement', type:'pct', def:8, min:0, max:30},
     {k:'have', label:'Retirement savings already (optional)', type:'money', min:0, max:1e11, optional:true},
     RES_TIMING],
   compute: v => {
     if(v.retAge <= v.age) return {error:'The retirement age must be after the current age.'};
     if(v.life <= v.retAge) return {error:'"Plan up to age" must be after the retirement age.'};
     const toRet = v.retAge - v.age, inRet = v.life - v.retAge;
     const spendThen = v.spend * Math.pow(1 + v.infl, toRet);
     const real = (1 + v.post) / (1 + v.infl) - 1, m = Math.pow(1 + real, 1 / 12) - 1, n = inRet * 12;
     const corpus = m === 0 ? spendThen * n : spendThen * (1 - Math.pow(1 + m, -n)) / m * (1 + m);
     const grown = (v.have || 0) * Math.pow(1 + v.pre, toRet);
     const gap = Math.max(0, corpus - grown);
     const i = v.pre / 12, N = toRet * 12, due = v.timing === 'start';
     const sip = gap / (resFvAnnuity(i, N, 1) * (due ? 1 + i : 1));
     const rows = [], chart = [[v.age, 0, v.have || 0]];
     let bal = v.have || 0;
     for(let y = 1; y <= toRet; y++){ for(let k = 0; k < 12; k++) bal = due ? (bal + sip) * (1 + i) : bal * (1 + i) + sip;
       rows.push([v.age + y, sip * 12 * y, bal]); chart.push([v.age + y, corpus, bal]); }
     chart[0][1] = corpus;
     return {cards:[{label:'Monthly expenses at ' + v.retAge, value:spendThen}, {label:'Corpus needed at ' + v.retAge, value:corpus, tone:'primary'},
       {label:'Savings already grow to', value:grown}, {label:'Monthly SIP needed', value:sip, tone:'ok'}],
       headline:{label:'Corpus needed', value:corpus},
       table:{head:['Age', 'SIP invested to date', 'Saved by then'], rows},
       chart:{series:[{name:'Corpus needed', color:'#F25C2A'}, {name:'Saved', color:'#164B5E'}], points:chart, xLabel:'Age'},
       notes:['The corpus pays the expenses at the start of each month for ' + inRet + ' years, rising with inflation, while it earns the after-retirement return.']};
   }},
  {id:'cagr', icon:'📐', label:'CAGR', about:'The yearly growth between two values.',
   inputs:[
     {k:'start', label:'Starting value', type:'money', def:100000, min:1, max:1e11},
     {k:'end', label:'Ending value', type:'money', def:250000, min:0, max:1e12},
     {k:'years', label:'Period (years)', type:'num', def:7, min:0.1, max:100}],
   compute: v => {
     const cagr = Math.pow(v.end / v.start, 1 / v.years) - 1;
     return {cards:[{label:'CAGR', text:resPct(cagr), tone:'primary'}, {label:'Absolute return', text:resPct(v.end / v.start - 1)}, {label:'Gain', value:v.end - v.start, tone: v.end >= v.start ? 'ok' : 'danger'}],
       headline:{label:'CAGR', text:resPct(cagr)},
       notes:['CAGR = (ending ÷ starting)^(1 ÷ years) − 1.']};
   }},
  {id:'loan', icon:'🏦', label:'Loan', about:'Any loan — home, car, two-wheeler, personal, education, gold, business or against property: the EMI, the interest, the full cost and the repayment schedule.',
   inputs:[
     {k:'type', label:'Loan type', type:'choice', def:'Car Loan', options: RES_LOAN_TYPES.map(t => [t[0], t[0]])},
     {k:'price', label:'Asset price / amount needed', type:'money', def:1000000, min:0, max:1e10, hint:'Price of the house, car or bike, fees, or the cash you need'},
     {k:'down', label:'Down payment / own contribution', type:'money', def:200000, min:0, max:1e10, hint:'Your own money upfront (0 for personal and gold loans)'},
     {k:'rate', label:'Interest rate (per year)', type:'pct', def:9, min:0, max:50},
     {k:'years', label:'Tenure (years)', type:'years', def:5, min:1, max:30},
     {k:'fee', label:'Processing fee (% of the loan)', type:'pct', def:1, min:0, max:10, hint:'One-time fee charged by the lender (0 if none)'},
     {k:'first', label:'First EMI date', type:'date', def: resNextFifth(), min:'2000-01-01'}],
   compute: v => resLoan(v)},
  {id:'income', icon:'💵', label:'Monthly Income', about:'One lump sum, four ways to draw a monthly income: Post Office MIS, a Fixed Deposit, SCSS and a Mutual Fund SWP — what each pays every month, what you take home and what is left at the end.',
   inputs:[
     {k:'amount', label:'Initial investment', type:'money', def:1000000, min:1000, max:1e10},
     {k:'years', label:'Period (years)', type:'years', def:10, min:1, max:40},
     {k:'rPo', label:'POMIS rate (per year)', type:'pct', def:7.4, min:0, max:20},
     {k:'rFd', label:'FD rate (per year)', type:'pct', def:8.2, min:0, max:20},
     {k:'rSc', label:'SCSS rate (per year)', type:'pct', def:7.0, min:0, max:20},
     {k:'rMf', label:'MF expected return (per year)', type:'pct', def:12, min:0, max:40},
     {k:'rSwp', label:'MF SWP withdrawal (per year, of the amount invested)', type:'pct', def:9, min:0, max:40}],
   compute: v => resMonthlyIncome(v)},
  {id:'homeloan', icon:'🏠', label:'Home Loan', about:'A shorter loan, or a longer loan with the EMI saving in a SIP.',
   inputs:[
     {k:'loan', label:'Loan amount', type:'money', def:8000000, allowed:'₹10,000 to ₹100 crore'},
     {k:'rate', label:'Loan interest rate (per year)', type:'pct', def:7.45, allowed:'0% to 30%'},
     {k:'short', label:'Shorter tenure (years)', type:'num', def:10, allowed:'Whole years, 1 to 39'},
     {k:'long', label:'Longer tenure (years)', type:'num', def:15, allowed:'More than shorter, up to 40'},
     {k:'sipRet', label:'Expected SIP return (per year)', type:'pct', def:14, allowed:'0% to 40%'},
     {k:'review', label:'Review after (years)', type:'num', def:10, allowed:'Up to the longer tenure'},
     {k:'ownSip', label:'Own monthly SIP (optional)', type:'money', optional:true, allowed:'Blank = full EMI saving'}],
   compute: v => resHomeLoan(v)},
];
function calcDef(id){ return CALCS.find(c => c.id === id) || CALCS[0]; }

/* ---- the Home Loan workbook ----------------------------------------- */
const RES_HL_NOTE = 'Investments are subject to market risk and returns are not guaranteed. SIP growth uses the yearly return ÷ 12 each month, with instalments at month end. The loan uses the yearly rate ÷ 12, regular EMIs and a fixed rate. Tax, fund expenses, prepayment charges and other costs are not included. Actual EMI and balance depend on the bank\'s terms.';
/* Calculator!B13, in the same order. */
function resHomeLoanCheck(v){
  const req = ['loan', 'rate', 'short', 'long', 'sipRet', 'review'];
  if(req.some(k => v[k] === null || v[k] === undefined || isNaN(v[k]))) return 'Fill in every yellow cell (only the own SIP may be blank).';
  if(v.loan < 10000 || v.loan > 1000000000 || v.rate < 0 || v.rate > 0.3 || v.sipRet < 0 || v.sipRet > 0.4 || v.short < 1 || v.long > 40 || v.review < 1)
    return 'One of the inputs is outside its allowed range.';
  if(v.short !== Math.floor(v.short) || v.long !== Math.floor(v.long) || v.review !== Math.floor(v.review)) return 'Enter tenures and review as whole years.';
  if(v.long <= v.short) return 'The longer tenure must be more than the shorter tenure.';
  if(v.review > v.long) return 'The review year cannot be later than the longer tenure.';
  if(v.ownSip !== null && v.ownSip !== undefined && (isNaN(v.ownSip) || v.ownSip < 0)) return 'The own SIP must be zero or more.';
  return '';
}
function resHomeLoan(v){
  const bad = resHomeLoanCheck(v);
  if(bad) return {error:bad, notes:['Please note: the SIP return is an assumption, not a promise. ' + RES_HL_NOTE]};
  const i = v.rate / 12, j = v.sipRet / 12;
  const NS = v.short * 12, NL = v.long * 12;                                   // G5, H5
  const emiS = resPmt(i, NS, v.loan), emiL = resPmt(i, NL, v.loan);             // G6, H6
  const intS = emiS * NS - v.loan, intL = emiL * NL - v.loan;                   // G7, H7
  const sip = (v.ownSip !== null && v.ownSip !== undefined) ? v.ownSip : emiS - emiL;   // C12
  const R = v.review * 12;
  const owedAtReview = resOwed(i, R, emiL, v.loan);                            // G12
  const sipAtReview = resFvAnnuity(j, R, sip);                                 // G13
  /* sheet Monthly: the longer loan and the SIP, month by month */
  const monthly = [];
  let close = v.loan, fund = 0, clears = null;
  for(let k = 1; k <= NL; k++){
    const open = k === 1 ? v.loan : close;
    const interest = open * i, principal = emiL - interest;
    close = Math.max(0, k === NL ? 0 : open - principal);
    fund = k === 1 ? sip : fund * (1 + j) + sip;
    const covers = fund + 0.5 >= close;
    if(covers && clears === null) clears = k;
    monthly.push([k, open, emiL, interest, principal, close, fund, covers ? 'Yes' : 'No']);
  }
  const clearsText = clears === null || clears >= NL ? 'Only at the end' : Math.floor(clears / 12) + ' yr ' + (clears % 12) + ' mo';   // G15
  const fundFull = resFvAnnuity(j, NL, sip);                                   // G19
  const planLong = resFvAnnuity(j, NL, emiS - emiL), planShort = resFvAnnuity(j, NL - NS, emiS);   // G24, G25
  const years = [], chart = [];
  for(let y = 1; y <= v.long; y++){ const m = monthly[y * 12 - 1]; years.push([y, m[5], m[6], m[6] - m[5]]); }
  for(let y = 0; y <= v.long; y++) chart.push([y, resOwed(i, y * 12, emiL, v.loan), resFvAnnuity(j, y * 12, sip)]);
  const ahead = Math.abs(planLong - planShort) < 1 ? 'Both plans finish level' : (planLong > planShort ? 'Longer' : 'Shorter') + ' loan ends ahead by';
  return {
    cards:[{label:'EMI saved on the ' + v.long + '-year loan', value:emiS - emiL}, {label:'Extra interest on the longer loan', value:intL - intS, tone:'danger'},
      {label:'SIP could clear the loan after', text:clearsText, tone:'primary'}, {label:'Estimated fund after ' + v.long + ' years', value:fundFull, tone:'ok'}],
    headline:{label:'SIP could clear the loan after', text:clearsText},
    compare:{head:['', v.short + ' years', v.long + ' years', 'Difference'], rows:[
      ['Tenure (months)', NS, NL, NL - NS, 'int'],
      ['EMI per month', emiS, emiL, emiS - emiL],
      ['Total interest', intS, intL, intL - intS],
      ['Total repaid', emiS * NS, emiL * NL, emiL * NL - emiS * NS]],
      note:'Difference is shown as a positive amount: EMI saved, extra interest paid.'},
    sections:[
      {title:'At the ' + v.review + '-year review', rows:[['Longer loan still owed', owedAtReview], ['SIP value', sipAtReview],
        [sipAtReview - owedAtReview < -0.5 ? 'Shortfall against the loan' : 'Left after clearing the loan', Math.abs(sipAtReview - owedAtReview)],
        ['SIP could clear the loan after', clearsText]]},
      {title:'If the SIP runs the full ' + v.long + ' years', rows:[['Total invested', sip * NL], ['Estimated fund', fundFull], ['Estimated gain', fundFull - sip * NL], ['Extra interest on the longer loan', intL - intS]]},
      {title:'Same monthly spend on both plans', rows:[[v.long + '-year loan, SIP of the EMI saving', planLong], [v.short + '-year loan, then SIP of the whole EMI', planShort], [ahead, Math.abs(planLong - planShort)]],
        note:'Both plans spend the shorter loan\'s EMI every month until year ' + v.long + ', on EMI, SIP or both. This always uses the full EMI saving, not your own SIP. They tie if the SIP earns the loan rate, ' + resPct(v.rate) + '; below that the shorter loan wins.'}],
    inputsUsed:[['Monthly SIP used', sip]],
    table:{title:'Year by year', head:['Year', 'Longer loan owed', 'SIP value', 'SIP minus loan'], rows:years, highlight:v.review, highlightNote:'Highlighted row: your review year.'},
    monthly:{head:['Month', 'Opening loan', 'EMI', 'Interest', 'Principal', 'Closing loan', 'SIP value', 'SIP covers loan?'], rows:monthly},
    chart:{series:[{name:'Loan owed', color:'#F25C2A'}, {name:'SIP value', color:'#164B5E'}], points:chart},
    notes:['Please note: the ' + resPct(v.sipRet) + ' SIP return is an assumption, not a promise. ' + RES_HL_NOTE]};
}

/* ---- the Loan Calculator workbook (21-12-2026) ------------------------
   Asked for: "add this calculator" (Loan_Calculator.xlsx), its arithmetic kept as the workbook has it:
   loan = MAX(price − down payment, 0); EMI = ROUND(PMT(rate ÷ 12, years × 12, −loan), 0) (loan ÷ months at 0%);
   each month interest = ROUND(opening × rate ÷ 12, 2), principal = MIN(EMI − interest, opening), and the last
   EMI takes whatever is left so the loan closes at zero; fee = ROUND(loan × fee %, 0). */
function resRound2(x){ return Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-7) / 100; }
/* EDATE: the same day n months on, or the month's last day when it has no such day. */
function resEdate(iso, n){
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '')); if(!m) return '';
  const t = (+m[1]) * 12 + (+m[2] - 1) + n, y = Math.floor(t / 12), mo = t % 12;
  const last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  return y + '-' + String(mo + 1).padStart(2, '0') + '-' + String(Math.min(+m[3], last)).padStart(2, '0');
}
function resLoan(v){
  const type = RES_LOAN_TYPES.find(t => t[0] === v.type) || RES_LOAN_TYPES[2];
  const loan = Math.max(v.price - v.down, 0), i = v.rate / 12, n = v.years * 12;          // C6, C7, C8
  if(!loan) return {error:'The down payment covers the whole amount, so there is no loan to work out.'};
  const emi = i === 0 ? loan / n : Math.round(resPmt(i, n, loan));                           // C9
  const monthly = [], fmt = d => (typeof fmtDate === 'function' ? fmtDate(d) : d);
  let open = loan, cum = 0;
  for(let k = 1; k <= n; k++){
    const interest = resRound2(open * i);                                                     // K
    const principal = k === n ? open : Math.min(emi - interest, open);                        // J
    const close = resRound2(open - principal);                                                // L
    cum += interest;
    monthly.push([k, Math.ceil(k / 12), fmt(resEdate(v.first, k - 1)), open, principal + interest, principal, interest, close, cum]);
    open = close;
  }
  const paid = monthly.reduce((a, r) => a + r[4], 0), interestAll = monthly.reduce((a, r) => a + r[6], 0);   // C10, C11
  const fee = Math.round(loan * v.fee), total = v.down + paid + fee;                         // C12, C14
  const years = [], chart = [[0, loan, 0]];
  let princSoFar = 0, intSoFar = 0;
  for(let y = 1; y <= v.years; y++){
    const rows = monthly.filter(r => r[1] === y);
    const pp = rows.reduce((a, r) => a + r[5], 0), ip = rows.reduce((a, r) => a + r[6], 0);
    princSoFar += pp; intSoFar += ip;
    const bal = Math.max(0, resRound2(loan - princSoFar));
    years.push([y, rows.reduce((a, r) => a + r[4], 0), pp, ip, bal]);                         // O:S
    chart.push([y, bal, intSoFar]);
  }
  const last = monthly[monthly.length - 1];
  const warn = v.years > type[1] ? '⚠ Tenure is longer than usual for this loan type (typically up to ' + type[1] + ' years).' : '';
  return {
    summary: warn || undefined,
    cards:[{label:'Loan amount', value:loan}, {label:'Monthly EMI', value:emi, tone:'primary', sub: n + ' EMIs from ' + fmt(v.first)},
      {label:'Total interest payable', value:interestAll, tone:'danger'}, {label:'Total cost (down payment + EMIs + fee)', value:total}],
    headline:{label:'Monthly EMI', value:emi},
    sections:[
      {title:type[0] + ' – summary', rows:[['Loan amount (principal)', loan], ['Monthly interest rate', resPct(i, 4)], ['Number of monthly EMIs', String(n)],
        ['Monthly EMI', emi], ['Total amount paid (EMIs)', paid], ['Total interest payable', interestAll]]},
      {title:'Full cost', rows:[['Processing fee', fee], ['Down payment / own contribution', v.down], ['Total cost (down payment + EMIs + fee)', total],
        ['Interest as % of the loan', resPct(interestAll / loan)], ['Last EMI', resRs(last[4]) + ' on ' + last[2]]],
        note: type[2]}],
    table:{title:'Year-wise summary', head:['Year', 'EMIs paid', 'Principal paid', 'Interest paid', 'Balance at year end'], rows:years},
    monthly:{title:'Month-by-month repayment schedule', text:[0, 1, 2], head:['EMI no.', 'Year', 'EMI date', 'Opening balance', 'EMI', 'Principal', 'Interest', 'Closing balance', 'Cumulative interest'], rows:monthly},
    chart:{series:[{name:'Balance at year end', color:'#F25C2A'}, {name:'Interest paid so far', color:'#164B5E'}], points:chart},
    notes:['EMI rounded to the nearest rupee; the last EMI adjusts so the loan closes at zero. Interest uses the yearly rate ÷ 12 on the balance each month, at a fixed rate.',
      'Typical longest tenures are common market norms, not rules – the lender\'s sanction letter decides. Prepayment, insurance and other charges are not included.']};
}

/* ---- Monthly income: fixed-income schemes vs a Mutual Fund SWP (21-12-2026) ----
   Asked for: "add this calculator" (Monthly_Income_Comparison_Calculator.html), its arithmetic kept as it is.
   POMIS, FD and SCSS pay interest every month (rate ÷ 12 × principal) and return the principal at the end.
   The fund grows at the yearly return ÷ 12 each month, credited before a fixed withdrawal of the SWP % of the
   amount invested ÷ 12; when the money runs out the income stops there. */
const RES_INCOME_NOTES = [
  'POMIS, FD and SCSS: interest is paid out every month (rate ÷ 12 × principal), so the principal stays unchanged and is returned in full at the end. Real SCSS pays interest quarterly; it is shown monthly here for a like-for-like comparison.',
  'Mutual Fund: monthly return = yearly return ÷ 12 (12% → 1% a month), credited before the withdrawal. The SWP amount is fixed at the SWP % of the initial investment ÷ 12 (9% of ₹10 L = ₹7,500 a month).',
  'Rates are editable; check the current notified rates and limits before advising. POMIS and SCSS have investment caps and 5-year tenures (renewal at the then-prevailing rate is assumed here), and SCSS is only for eligible senior citizens.',
  'Taxes, TDS, exit loads, expense ratios and inflation are not included. Mutual Fund returns are market-linked and not guaranteed; real returns vary year to year, and poor early years reduce the corpus more than this steady-return projection shows.'];
function resMonthlyIncome(v){
  const P = v.amount, Y = v.years, N = Y * 12;
  const pct = x => String(Math.round(x * 10000) / 100) + '%';
  const opts = [['Post Office MIS', 'POMIS', v.rPo, '#7A5AF8'], ['Fixed Deposit', 'FD', v.rFd, '#E8833A'], ['Senior Citizen Savings Scheme', 'SCSS', v.rSc, '#0E9FB8']]
    .map(([name, code, r, color]) => { const m = P * r / 12; return {name, code, color, rate: pct(r), monthly: m, withdrawn: m * N, final: P, series: Array(Y + 1).fill(P)}; });
  const rm = v.rMf / 12, w = P * v.rSwp / 12;
  let bal = P, cum = 0, out = 0;
  const rows = [], series = [P];
  for(let k = 1; k <= N; k++){
    const open = bal, g = open * rm, draw = Math.min(w, open + g);
    bal = open + g - draw; cum += draw;
    if(!out && w > 0 && bal <= 0.5){ out = k; bal = 0; }
    rows.push([k, open, g, draw, bal, cum]);
    if(k % 12 === 0) series.push(bal);
  }
  const mf = {name: 'Mutual Fund (SWP)', code: 'MF SWP', color: '#164B5E', rate: pct(v.rMf) + ' return, ' + pct(v.rSwp) + ' SWP', monthly: w, withdrawn: cum, final: bal, series, out};
  opts.push(mf);
  const tv = o => o.withdrawn + o.final;
  const best = f => opts.reduce((a, b) => f(b) > f(a) ? b : a);
  const bm = best(o => o.monthly), bt = best(tv);
  const mfTxt = mf.out
    ? 'The Mutual Fund SWP pays ' + (bm === mf ? 'the highest monthly income, ' : '') + resRs(mf.monthly) + ' a month, but the money runs out in month ' + mf.out + ' (year ' + Math.ceil(mf.out / 12) + '), so income stops there'
    : 'The Mutual Fund SWP pays ' + (bm === mf ? 'the highest monthly income, ' : '') + resRs(mf.monthly) + ' a month, and its corpus ' + (mf.final >= P ? 'grows' : 'shrinks') + ' from ' + resShort(P) + ' to ' + resShort(mf.final);
  const summary = 'After ' + Y + ' years, ' + bt.code + ' leaves the most total value: ' + resShort(tv(bt)) + '. '
    + (bm === mf ? '' : bm.code + ' pays the highest monthly income (' + resRs(bm.monthly) + '). ') + mfTxt + ', while the fixed-income options return exactly ' + resShort(P) + '.';
  const years = [];
  for(let y = 1; y <= Y; y++){
    const s = rows.slice((y - 1) * 12, y * 12);
    years.push([y, s[0][1], s.reduce((a, b) => a + b[2], 0), s.reduce((a, b) => a + b[3], 0), s[s.length - 1][4], s[s.length - 1][5]]);
  }
  return {
    summary,
    cards: opts.map(o => ({label: o.code + ' — monthly income', value: o.monthly,
      sub: o.rate + ' · total value ' + resShort(tv(o)) + (o.out ? ' · runs out in month ' + o.out : ''),
      tone: o.out ? 'danger' : o === bt ? 'ok' : o === bm ? 'primary' : ''})),
    headline: {label: 'Highest total value', text: bt.code + ' ' + resShort(tv(bt))},
    table: {title: 'Side-by-side comparison', head: ['Option', 'Rate', 'Monthly income', 'Total withdrawn', 'Final corpus', 'Total value'],
      rows: opts.map(o => [o.code, o.rate, o.monthly, o.withdrawn, o.final, tv(o)]), text: [1]},
    tables: [{title: 'Mutual Fund SWP, year by year', head: ['Year', 'Opening value', 'Growth', 'Withdrawal', 'Closing value', 'Withdrawn so far'], rows: years}],
    monthly: {title: 'Mutual Fund SWP: value after every withdrawal', head: ['Month', 'Opening value', 'Growth', 'Withdrawal', 'Closing value', 'Withdrawn so far'], rows},
    chart: {series: opts.map(o => ({name: o.code, color: o.color})), points: series.map((_, i) => [i].concat(opts.map(o => o.series[i])))},
    notes: ['Corpus over time: POMIS, FD and SCSS stay flat at the principal, so their lines lie on top of each other.'].concat(RES_INCOME_NOTES)};
}

/* ---- inputs: the page's state, read into numbers --------------------- */
function calcState(){
  window._calc = window._calc || {id:'sip', vals:{}};
  return window._calc;
}
function calcRaw(def){
  const st = calcState();
  if(!st.vals[def.id]){ st.vals[def.id] = {}; def.inputs.forEach(f => { st.vals[def.id][f.k] = f.def === undefined ? '' : String(f.def); }); }
  return st.vals[def.id];
}
/* Into the numbers compute() works with: % as a fraction, blank as null. Range checks for every calculator
   but the Home Loan, which has the workbook's own (resHomeLoanCheck). */
function calcValues(def, raw){
  const v = {}, problems = [];
  def.inputs.forEach(f => {
    const s = String(raw[f.k] === undefined ? '' : raw[f.k]).replace(/,/g, '').trim();
    if(f.type === 'choice'){ v[f.k] = s || f.def; return; }
    if(f.type === 'date'){
      v[f.k] = s;
      if(!s){ if(!f.optional) problems.push(f.label + ' is needed.'); return; }
      if(!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s + 'T00:00:00Z'))) problems.push(f.label + ' must be a date.');
      else if(f.min && s < f.min) problems.push(f.label + ' must be on or after ' + f.min + '.');
      return;
    }
    if(s === ''){ v[f.k] = null; if(!f.optional && def.id !== 'homeloan') problems.push(f.label + ' is needed.'); return; }
    const n = Number(s);
    if(!isFinite(n)){ v[f.k] = NaN; problems.push(f.label + ' must be a number.'); return; }
    if(def.id !== 'homeloan'){
      if(f.min !== undefined && n < f.min || f.max !== undefined && n > f.max) problems.push(f.label + ' must be between ' + calcFmtLimit(f, f.min) + ' and ' + calcFmtLimit(f, f.max) + '.');
      if(['years', 'months', 'age'].indexOf(f.type) >= 0 && n !== Math.floor(n)) problems.push(f.label + ' must be a whole number.');
    }
    v[f.k] = f.type === 'pct' ? n / 100 : n;
  });
  return {v, problems};
}
function calcFmtLimit(f, n){ return f.type === 'money' ? resShort(n) : f.type === 'pct' ? n + '%' : String(n); }
function calcRun(def, raw){
  const {v, problems} = calcValues(def, raw);
  if(problems.length) return {error:problems[0]};
  try { return def.compute(v) || {error:'Nothing to show.'}; } catch(e){ return {error:'Could not work this out: ' + (e.message || e)}; }
}

/* ---- drawing --------------------------------------------------------- */
function resCardsHtml(cards){
  return `<div class="res-cards">${(cards || []).map(c => `<div class="res-card ${c.tone || ''}">
    <div class="res-card-l">${esc(c.label)}</div><div class="res-card-v">${c.text !== undefined ? esc(c.text) : esc(resRs(c.value))}</div>
    ${c.sub ? `<div class="res-card-s">${esc(c.sub)}</div>` : ''}</div>`).join('')}</div>`;
}
function resCell(x, i, textCols){ return (typeof x === 'number' && (textCols || []).indexOf(i) < 0 && i > 0) ? esc(resRs(x)) : esc(String(x)); }
function resTableHtml(t, opts){
  if(!t || !t.rows || !t.rows.length) return '';
  const o = opts || {};
  return `${t.title ? `<div class="section-title">${esc(t.title)}</div>` : ''}
    ${t.highlightNote ? `<div class="small-note">${esc(t.highlightNote)}</div>` : ''}
    <div class="res-tbl-wrap" ${o.maxH ? `style="max-height:${o.maxH}px"` : ''}><table class="res-tbl"><thead><tr>${t.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${t.rows.map(r => `<tr class="${t.highlight !== undefined && r[0] === t.highlight ? 'hl' : ''}">${r.map((x, i) => `<td>${resCell(x, i, t.text)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function resCompareHtml(c){
  return `<div class="res-tbl-wrap"><table class="res-tbl"><thead><tr>${c.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${c.rows.map(r => `<tr><td>${esc(r[0])}</td>${[1, 2, 3].map(i => `<td>${r[4] === 'int' ? esc(String(r[i])) : esc(resRs(r[i]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="small-note">${esc(c.note || '')}</div>`;
}
function resSectionsHtml(sections){
  return `<div class="res-sections">${(sections || []).map(s => `<div class="res-section">
    <div class="res-section-t">${esc(s.title)}</div>
    ${s.rows.map(r => `<div class="res-kv"><span>${esc(r[0])}</span><b>${typeof r[1] === 'number' ? esc(resRs(r[1])) : esc(r[1])}</b></div>`).join('')}
    ${s.note ? `<div class="small-note">${esc(s.note)}</div>` : ''}</div>`).join('')}</div>`;
}
/* A plain line chart drawn as SVG, so it prints and needs no library. */
function resChartSvg(ch){
  if(!ch || !ch.points || ch.points.length < 2) return '';
  const W = 640, H = 240, L = 62, B = 26, T = 10, Rm = 10;
  const xs = ch.points.map(p => p[0]), x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
  const all = []; ch.points.forEach(p => p.slice(1).forEach(y => all.push(y)));
  const top = Math.max(1, Math.max.apply(null, all));
  const X = x => L + (x - x0) / ((x1 - x0) || 1) * (W - L - Rm), Y = y => T + (1 - y / top) * (H - T - B);
  const ticks = [0, .25, .5, .75, 1].map(f => top * f);
  const step = Math.max(1, Math.ceil((x1 - x0) / 10));
  const xt = []; for(let x = x0; x <= x1; x += step) xt.push(x);
  return `<div class="res-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Chart" preserveAspectRatio="xMidYMid meet">
    ${ticks.map(t => `<line x1="${L}" x2="${W - Rm}" y1="${Y(t)}" y2="${Y(t)}" stroke="currentColor" stroke-opacity=".12"/><text x="${L - 6}" y="${Y(t) + 4}" text-anchor="end" font-size="10" fill="currentColor" fill-opacity=".65">${esc(resShort(t).replace('₹', ''))}</text>`).join('')}
    ${xt.map(x => `<text x="${X(x)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="currentColor" fill-opacity=".65">${x}</text>`).join('')}
    ${ch.series.map((s, si) => `<polyline fill="none" stroke="${s.color}" stroke-width="2.4" stroke-linejoin="round" points="${ch.points.map(p => X(p[0]).toFixed(1) + ',' + Y(p[si + 1]).toFixed(1)).join(' ')}"/>`).join('')}
  </svg><div class="res-legend">${ch.series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}<span class="small-note" style="margin:0">${esc(ch.xLabel || 'Years')} →</span></div></div>`;
}
function resResultHtml(def, r, forPrint){
  if(r.error) return `<div class="res-error">${esc(r.error)}</div>${(r.notes || []).map(n => `<div class="small-note">${esc(n)}</div>`).join('')}`;
  return `${r.summary ? `<div class="res-note">${esc(r.summary)}</div>` : ''}${resCardsHtml(r.cards)}
    ${r.inputsUsed ? `<div class="small-note">${r.inputsUsed.map(x => esc(x[0]) + ': <b>' + esc(resRs(x[1])) + '</b>').join(' · ')}</div>` : ''}
    ${r.compare ? `<div class="section-title">The two loans</div>${resCompareHtml(r.compare)}` : ''}
    ${r.sections ? resSectionsHtml(r.sections) : ''}
    ${resChartSvg(r.chart)}
    ${resTableHtml(r.table, {maxH: forPrint ? 0 : 360})}
    ${(r.tables || []).map(t => resTableHtml(t, {maxH: forPrint ? 0 : 360})).join('')}
    ${r.monthly && !forPrint ? `<details class="res-monthly"><summary>${esc(r.monthly.title || 'Monthly schedule: longer loan and SIP')} (${r.monthly.rows.length} months)</summary>${resTableHtml({head:r.monthly.head, rows:r.monthly.rows, text:r.monthly.text || [0]}, {maxH:420})}</details>` : ''}
    ${(r.notes || []).map(n => `<div class="small-note">${esc(n)}</div>`).join('')}`;
}
function calcInputHtml(def, f, raw){
  const val = raw[f.k] === undefined ? '' : raw[f.k];
  const id = 'calc_' + def.id + '_' + f.k;
  if(f.type === 'choice') return `<div class="field"><label for="${id}">${esc(f.label)}</label>
    <select id="${id}" data-picked="1" onchange="calcSet('${f.k}', this.value)">${f.options.map(o => `<option value="${esc(o[0])}" ${o[0] === val ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></div>`;
  if(f.type === 'date') return `<div class="field"><label for="${id}">${esc(f.label)}</label>
    <input id="${id}" type="date" value="${esc(val)}" ${f.min ? `min="${esc(f.min)}"` : ''} onchange="calcSet('${f.k}', this.value)"></div>`;
  const unit = f.type === 'money' ? '₹' : f.type === 'pct' ? '%' : f.type === 'years' ? 'yrs' : f.type === 'months' ? 'mo' : f.type === 'age' ? 'yrs' : '';
  const hint = f.allowed || f.hint || (f.min !== undefined ? calcFmtLimit(f, f.min) + ' – ' + calcFmtLimit(f, f.max) : '');
  return `<div class="field res-in ${def.id === 'homeloan' ? 'res-yellow' : ''}"><label for="${id}">${esc(f.label)}</label>
    <div class="res-in-box">${unit === '₹' ? '<span class="res-unit">₹</span>' : ''}<input id="${id}" type="text" inputmode="decimal" autocomplete="off" value="${esc(val)}" oninput="calcSet('${f.k}', this.value)">${unit && unit !== '₹' ? `<span class="res-unit">${unit}</span>` : ''}</div>
    ${hint ? `<div class="small-note">${esc(hint)}</div>` : ''}</div>`;
}
function calcSet(k, value){
  const st = calcState(), def = calcDef(st.id);
  calcRaw(def)[k] = value;
  const out = document.getElementById('calcOut');
  if(out) out.innerHTML = resResultHtml(def, calcRun(def, calcRaw(def)));
}
/* Monthly Income and Home Loan live on the Proposals page only (21-12-2026: "Monthly Income and Home Loan
   proposals remove this from calculator"). They stay in CALCS, so saved proposals, the PDF and the
   calculator filter on Proposals keep working; the Calculator page just does not offer them. */
function calcPageCalcs(){ return CALCS.filter(c => RES_PROP_BUILD.indexOf(c.id) < 0); }
function calcPick(id){
  calcState().id = id;
  if(RES_PROP_BUILD.indexOf(id) >= 0){ window._prop = Object.assign(window._prop || {}, {build: id}); if(currentView !== 'proposals') navigate('proposals'); else render(); return; }
  render();
}
function calcReset(){ const st = calcState(); delete st.vals[st.id]; render(); }

function viewCalculators(){
  const st = calcState(), list = calcPageCalcs();
  if(!list.some(c => c.id === st.id)) st.id = list[0].id;
  const def = calcDef(st.id), raw = calcRaw(def);
  return `
    ${moduleHeader({title:'Calculator', subtitle:'Mutual fund calculators — work out the figures, then save them as a proposal. Monthly Income and Home Loan are on the Proposals page.',
      actions:[{label:'Proposals', icon:'📄', onclick:"navigate('proposals')"}]})}
    <div class="res-tabs" role="tablist">${list.map(c => `<button role="tab" aria-selected="${c.id === def.id}" class="res-tab ${c.id === def.id ? 'on' : ''}" onclick="calcPick('${c.id}')">${c.icon} ${esc(c.label)}</button>`).join('')}</div>
    <div class="res-grid">
      <div class="card res-inputs">
        <div class="section-title" style="margin-top:0">${def.icon} ${esc(def.label)}</div>
        <div class="small-note" style="margin-top:-4px">${esc(def.about)}${def.id === 'homeloan' ? ' Change the yellow boxes; everything else is calculated.' : ''}</div>
        ${def.inputs.map(f => calcInputHtml(def, f, raw)).join('')}
        <div class="row" style="gap:8px;margin-top:10px">
          <button class="btn primary sm" onclick="proposalNew()">💾 Save as Proposal</button>
          <button class="btn sm" onclick="calcDownloadPdf()">⬇️ Download PDF</button>
          <button class="btn ghost sm" onclick="calcReset()">Reset</button>
        </div>
      </div>
      <div class="card res-out" id="calcOut">${resResultHtml(def, calcRun(def, raw))}</div>
    </div>`;
}

/* ---- a PDF file (17-12-2026) ------------------------------------------
   Asked for: "add an option to download pdf". A real .pdf file, written in the page by the same PDF
   writer the blueprint reports use (downloadPdf / pdfRender in index.html) — nothing is sent anywhere
   and nothing is installed. The same content as the printed page: who it is for, the inputs, the
   figures, the comparison and the sections, the chart, the year-by-year table (and for the Home Loan
   the monthly schedule, as the workbook has it), and every note on assumptions. */
function resPdfInputs(def, raw){
  return def.inputs.map(f => {
    const s = String(raw[f.k] === undefined ? '' : raw[f.k]).trim();
    const shown = f.type === 'choice' ? ((f.options.find(o => o[0] === s) || [])[1] || s) : s === '' ? '—'
      : f.type === 'money' ? resRs(Number(s.replace(/,/g, ''))) : f.type === 'pct' ? s + '%' : f.type === 'date' && typeof fmtDate === 'function' ? fmtDate(s) : s;
    return [f.label, shown];
  });
}
function resPdfTable(head, rows, rightFrom){
  return {t:'table', size:8.2, cols: head.map((h, i) => ({label: h, align: i >= (rightFrom === undefined ? 1 : rightFrom) ? 'r' : undefined, w: i === 0 ? 1.4 : 1})), rows};
}
function resPdfBlocks(def, raw, r, meta){
  const m = meta || {};
  const firm = ((DB.config || {}).company || {}).name || 'BOSS';
  const tone = t => t === 'ok' ? PDF_C.ok : t === 'danger' ? PDF_C.bad : PDF_C.navy;
  const out = [{t:'banner', kicker: firm.toUpperCase(), title: m.title || (def.label + ' calculator'),
    subtitle: [m.forName ? 'Prepared for ' + m.forName : '', 'by ' + (m.by || teamName(currentUser)), m.date || fmtDate(new Date().toISOString().slice(0, 10))].filter(Boolean).join(' · '),
    chips: [def.label].concat(m.status ? [m.status] : [])}];
  if(m.note) out.push({t:'p', size:9.5, text: m.note}, {t:'gap', h:4});
  out.push({t:'h3', text:'Inputs'}, Object.assign(resPdfTable(['Input', 'Value'], resPdfInputs(def, raw)), {size:8.6}));
  if(r.error){ out.push({t:'h3', text:'Result'}, {t:'p', size:10, text: r.error}); (r.notes || []).forEach(n => out.push({t:'p', size:8.5, gray:0.45, text:n})); return out; }
  out.push({t:'h3', text:'Result'});
  if(r.summary) out.push({t:'p', size:9.5, text: r.summary});
  out.push({t:'cards', per:2, valueSize:15, items:(r.cards || []).map(c => ({label: c.label, value: c.text !== undefined ? c.text : resRs(c.value), note: c.sub || '', tone: tone(c.tone)}))});
  if(r.inputsUsed) out.push({t:'p', size:9, text: r.inputsUsed.map(x => x[0] + ': ' + resRs(x[1])).join(' · ')});
  if(r.compare){
    out.push({t:'h3', text:'The two loans'}, resPdfTable(r.compare.head.map((h, i) => i ? h : 'Item'), r.compare.rows.map(x => [x[0]].concat([1, 2, 3].map(i => x[4] === 'int' ? String(x[i]) : resRs(x[i]))))));
    if(r.compare.note) out.push({t:'p', size:8.5, gray:0.45, text:r.compare.note});
  }
  (r.sections || []).forEach(sec => {
    out.push({t:'h3', text: sec.title}, resPdfTable(['Item', 'Amount'], sec.rows.map(x => [x[0], typeof x[1] === 'number' ? resRs(x[1]) : String(x[1])])));
    if(sec.note) out.push({t:'p', size:8.5, gray:0.45, text: sec.note});
  });
  if(r.chart && r.chart.points && r.chart.points.length > 1){
    const pts = r.chart.points;
    out.push({t:'h3', text: r.chart.series.map(x => x.name).join(' and ') + ', by ' + (r.chart.xLabel || 'year').toLowerCase()},
      {t:'lines', h:190, xs: pts.map(p => p[0]), xLabels: pts.map((p, i) => (pts.length > 16 && i % Math.ceil(pts.length / 12)) ? '' : String(p[0])),
       series: r.chart.series.map((x, si) => ({name: x.name, color: PDF_HEX(x.color), points: pts.map(p => Number(p[si + 1]) || 0)})),
       fmtY: v => resShort(v).replace('₹', '')});
  }
  if(r.table && r.table.rows && r.table.rows.length){
    const hl = r.table.highlight;
    out.push({t:'h3', text: r.table.title || 'Year by year'});
    if(hl !== undefined) out.push({t:'p', size:8.5, gray:0.45, text:'Your review year, ' + hl + ', is marked (review).'});
    out.push(resPdfTable(r.table.head, r.table.rows.map(row => row.map((x, i) => {
      const v = resCell(x, i, r.table.text);
      return i === 0 && hl !== undefined && x === hl ? v + ' (review)' : v; }))));
  }
  (r.tables || []).forEach(t => {
    if(!t.rows || !t.rows.length) return;
    out.push({t:'h3', text: t.title || 'Table'}, resPdfTable(t.head, t.rows.map(row => row.map((x, i) => resCell(x, i, t.text)))));
  });
  if(r.monthly && m.monthly !== false){
    out.push({t:'pagebreak'}, {t:'h3', text: r.monthly.title || 'Monthly schedule: longer loan and SIP'},
      Object.assign(resPdfTable(r.monthly.head, r.monthly.rows.map(row => row.map((x, i) => resCell(x, i, r.monthly.text || [0])))), {size:7.4}));
  }
  out.push({t:'gap', h:6});
  (r.notes || []).forEach(n => out.push({t:'p', size:8.5, gray:0.45, text:n}));
  out.push({t:'p', size:8.5, gray:0.45, text:'Figures are illustrations worked out from the assumptions above; they are not a promise of returns. Mutual fund investments are subject to market risks, read all scheme related documents carefully.'});
  return out;
}
function resPdfName(def, who){
  const clean = x => String(x || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return [clean(def.label), clean(who), new Date().toISOString().slice(0, 10)].filter(Boolean).join('-') + '.pdf';
}
/* From the Calculator, as it stands — no need to save a proposal first. */
function calcDownloadPdf(){
  const st = calcState(), def = calcDef(st.id), raw = calcRaw(def), r = calcRun(def, raw);
  if(r.error){ alert('Fix the inputs first: ' + r.error); return; }
  downloadPdf(resPdfBlocks(def, raw, r, {}), resPdfName(def, ''), {footer: def.label + ' calculator · ' + (((DB.config || {}).company || {}).name || 'BOSS')});
}
function proposalDownloadPdf(id){
  const p = proposalsAll().find(x => x.id === id); if(!p) return;
  const {def, r} = proposalResult(p);
  if(!def){ alert(r.error); return; }
  const who = proposalFor(p);
  downloadPdf(resPdfBlocks(def, Object.assign({}, p.inputs || {}), r, {title: p.title, forName: who, by: teamName(p.createdBy),
    date: fmtDate(String(p.createdAt || '').slice(0, 10)), note: p.note, status: p.status || 'Draft'}),
    resPdfName(def, who), {footer: (p.title || 'Proposal') + ' · ' + who});
  if(typeof logAudit === 'function') logAudit('Proposals', p.id, 'Proposal PDF downloaded', [{field:'For', oldValue:'', newValue: who}]);
}

/* ---- proposals ------------------------------------------------------- */
function proposalsAll(){ return Array.isArray(DB[RES_KEY]) ? DB[RES_KEY] : (DB[RES_KEY] = []); }
function proposalsLive(){ return proposalsAll().filter(p => p && !p.deletedAt); }
function proposalFor(p){
  if(p.clientId){ const c = (DB.clients || []).find(x => x && x.id === p.clientId); if(c) return c.cmsName || p.preparedFor || 'Client'; }
  if(p.leadId){ const l = (DB.leads || []).find(x => x && x.id === p.leadId); if(l) return ((l.firstName || '') + ' ' + (l.lastName || '')).trim() || p.preparedFor || 'Lead'; }
  return p.preparedFor || '—';
}
function proposalMayChange(p){ return !!p && (p.createdBy === currentUser || (typeof isAdmin === 'function' && isAdmin())); }
function proposalNew(){
  const st = calcState(), def = calcDef(st.id), r = calcRun(def, calcRaw(def));
  if(r.error){ alert('Fix the inputs first: ' + r.error); return; }
  const clients = (DB.clients || []).filter(c => c && !c.deletedAt).slice().sort((a, b) => String(a.cmsName || '').localeCompare(String(b.cmsName || '')));
  const leads = (DB.leads || []).filter(l => l && !l.deletedAt && !l.convertedClientId).slice().sort((a, b) => String(a.firstName || '').localeCompare(String(b.firstName || '')));
  openModal('Save as Proposal', `
    <div class="small-note" style="margin-top:0">${def.icon} ${esc(def.label)} — ${esc(r.headline ? r.headline.label + ': ' + (r.headline.text || resRs(r.headline.value)) : '')}</div>
    <div class="field"><label for="f_propTitle">Title</label><input id="f_propTitle" value="${esc(def.label + ' proposal')}"></div>
    <div class="field"><label for="f_propFor">For</label>
      <select id="f_propFor"><option value="">— Someone not in BOSS (type a name below) —</option>
        ${clients.length ? `<optgroup label="Clients">${clients.map(c => `<option value="C:${esc(c.id)}">${esc(c.cmsName || c.id)}</option>`).join('')}</optgroup>` : ''}
        ${leads.length ? `<optgroup label="Leads">${leads.map(l => `<option value="L:${esc(l.id)}">${esc(((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.id)}</option>`).join('')}</optgroup>` : ''}
      </select></div>
    <div class="field"><label for="f_propName">Name (when not in BOSS)</label><input id="f_propName" placeholder="e.g. Mr. Sharma"></div>
    <div class="field"><label for="f_propNote">Note for the proposal (optional)</label><textarea id="f_propNote" rows="3"></textarea></div>`,
    `<button class="btn ghost" onclick="closeModal()">Cancel</button><button class="btn primary" onclick="proposalSave()">Save Proposal</button>`);
}
async function proposalSave(){
  const st = calcState(), def = calcDef(st.id), raw = calcRaw(def), r = calcRun(def, raw);
  if(r.error){ alert(r.error); return; }
  const get = id => ((document.getElementById(id) || {}).value || '').trim();
  const who = get('f_propFor'), name = get('f_propName');
  if(!who && !name){ alert('Pick a client or lead, or type the name of the person it is for.'); return; }
  const now = new Date().toISOString();
  const rec = {id: uid('PRP'), calc: def.id, calcLabel: def.label, title: get('f_propTitle') || (def.label + ' proposal'),
    inputs: Object.assign({}, raw), headline: r.headline ? {label: r.headline.label, value: r.headline.value === undefined ? null : r.headline.value, text: r.headline.text || ''} : null,
    cards: (r.cards || []).map(c => ({label: c.label, value: c.value === undefined ? null : c.value, text: c.text || ''})),
    note: get('f_propNote'), status: 'Draft', createdBy: currentUser, createdAt: now, updatedAt: now, branch: (me() || {}).branch || ''};
  if(who.indexOf('C:') === 0){ rec.clientId = who.slice(2); const c = (DB.clients || []).find(x => x.id === rec.clientId); if(c && c.branch) rec.branch = c.branch; }
  else if(who.indexOf('L:') === 0){ rec.leadId = who.slice(2); const l = (DB.leads || []).find(x => x.id === rec.leadId); if(l && l.branch) rec.branch = l.branch; }
  if(!rec.clientId && !rec.leadId) rec.preparedFor = name;
  rec.preparedFor = rec.preparedFor || proposalFor(rec);
  proposalsAll().push(rec);
  await save(RES_KEY);
  if(typeof logAudit === 'function') await logAudit('Proposals', rec.id, 'Proposal saved', [{field: 'For', oldValue: '', newValue: rec.preparedFor}]);
  closeModal();
  window._prop = Object.assign(window._prop || {}, {open: rec.id});
  navigate('proposals');
}
function proposalResult(p){
  const def = CALCS.find(c => c.id === p.calc);
  if(!def) return {def: null, r: {error: 'This calculator is no longer in BOSS.'}};
  const raw = Object.assign({}, p.inputs || {});
  def.inputs.forEach(f => { if(raw[f.k] === undefined) raw[f.k] = f.def === undefined ? '' : String(f.def); });
  return {def, r: calcRun(def, raw)};
}
function proposalInputsHtml(def, p){
  return `<div class="res-kvs">${def.inputs.map(f => { const s = String((p.inputs || {})[f.k] === undefined ? '' : p.inputs[f.k]);
    const shown = f.type === 'choice' ? ((f.options.find(o => o[0] === s) || [])[1] || s) : s === '' ? '—' : f.type === 'money' ? resRs(Number(s.replace(/,/g, ''))) : f.type === 'pct' ? s + '%' : f.type === 'date' && typeof fmtDate === 'function' ? fmtDate(s) : s;
    return `<div class="res-kv"><span>${esc(f.label)}</span><b>${esc(shown)}</b></div>`; }).join('')}</div>`;
}
function proposalOpen(id){
  const p = proposalsAll().find(x => x.id === id);
  if(!p) return;
  const {def, r} = proposalResult(p);
  const may = proposalMayChange(p);
  openModal(p.title || 'Proposal', `
    <div class="between" style="flex-wrap:wrap;gap:8px">
      <div><b>${esc(proposalFor(p))}</b> · ${def ? def.icon + ' ' + esc(def.label) : esc(p.calcLabel || '')}<div class="small-note" style="margin:0">Prepared by ${esc(teamName(p.createdBy))} on ${esc(fmtDate(String(p.createdAt || '').slice(0, 10)))}</div></div>
      ${may ? `<select id="f_propStatus" data-picked="1" onchange="proposalStatus('${p.id}', this.value)">${RES_STATUSES.map(s => `<option ${s === (p.status || 'Draft') ? 'selected' : ''}>${s}</option>`).join('')}</select>` : `<span class="badge">${esc(p.status || 'Draft')}</span>`}
    </div>
    ${p.note ? `<div class="res-note">${esc(p.note)}</div>` : ''}
    ${def ? `<div class="section-title">Inputs</div>${proposalInputsHtml(def, p)}` : ''}
    <div class="section-title">Result</div>
    ${def ? resResultHtml(def, r) : `<div class="res-error">${esc(r.error)}</div>`}`,
    `<button class="btn ghost" onclick="closeModal()">Close</button>
     ${def ? `<button class="btn" onclick="proposalToCalc('${p.id}')">${RES_PROP_BUILD.indexOf(def.id) >= 0 ? 'Open the figures' : 'Open in Calculator'}</button>` : ''}
     <button class="btn" onclick="proposalPrint('${p.id}')">🖨️ Print</button>
     <button class="btn primary" onclick="proposalDownloadPdf('${p.id}')">⬇️ Download PDF</button>`, {wide: true});
}
async function proposalStatus(id, status){
  const p = proposalsAll().find(x => x.id === id);
  if(!p || !proposalMayChange(p) || RES_STATUSES.indexOf(status) < 0) return;
  const was = p.status || 'Draft';
  p.status = status; p.updatedAt = new Date().toISOString();
  await save(RES_KEY);
  if(typeof logAudit === 'function') await logAudit('Proposals', p.id, 'Proposal status', [{field: 'Status', oldValue: was, newValue: status}]);
  if(currentView === 'proposals') render();
}
function proposalToCalc(id){
  const p = proposalsAll().find(x => x.id === id); if(!p) return;
  const def = CALCS.find(c => c.id === p.calc); if(!def) return;
  const st = calcState(); st.id = def.id; st.vals[def.id] = Object.assign({}, calcRaw(def), p.inputs || {});
  closeModal();
  if(RES_PROP_BUILD.indexOf(def.id) >= 0){ window._prop = Object.assign(window._prop || {}, {build: def.id}); if(currentView !== 'proposals') navigate('proposals'); else render(); return; }
  navigate('calculators');
}
/* A page of its own, so it prints clean and the browser can save it as a PDF. */
function proposalPrint(id){
  const p = proposalsAll().find(x => x.id === id); if(!p) return;
  const {def, r} = proposalResult(p);
  const firm = ((DB.config || {}).company || {}).name || 'BOSS';
  const css = `body{font-family:Outfit,Segoe UI,Arial,sans-serif;color:#0A1931;margin:28px;font-size:13px}h1{font-size:20px;margin:0 0 4px;color:#164B5E}
    .small-note{color:#5F6B7A;font-size:11.5px;margin:6px 0}.section-title{font-weight:700;color:#164B5E;margin:16px 0 6px;text-transform:uppercase;font-size:12px;letter-spacing:.04em}
    .res-cards{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.res-card{border:1px solid #EEE8E2;border-radius:10px;padding:8px 10px}.res-card-l{font-size:11px;color:#5F6B7A}.res-card-v{font-size:16px;font-weight:700}
    .res-card-s{font-size:10.5px;color:#5F6B7A}.res-tbl{border-collapse:collapse;width:100%;font-size:11.5px}.res-tbl th,.res-tbl td{border-bottom:1px solid #EEE8E2;padding:4px 6px;text-align:right}
    .res-tbl th:first-child,.res-tbl td:first-child{text-align:left}.res-tbl tr.hl td{background:#FFF1E8;font-weight:700}.res-kv{display:flex;justify-content:space-between;gap:12px;border-bottom:1px dashed #EEE8E2;padding:3px 0}
    .res-kvs{columns:2;column-gap:24px}.res-sections{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.res-section{border:1px solid #EEE8E2;border-radius:10px;padding:8px 10px}.res-section-t{font-weight:700;margin-bottom:4px}
    .res-chart svg{width:100%;max-height:260px;color:#0A1931}.res-legend{display:flex;gap:14px;font-size:11px}.res-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px}
    .res-note{background:#FFF1E8;border-radius:10px;padding:8px 10px;margin:10px 0}.head{display:flex;justify-content:space-between;border-bottom:2px solid #164B5E;padding-bottom:8px;margin-bottom:10px}
    @media print{body{margin:12mm}}`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(p.title || 'Proposal')}</title><style>${css}</style></head><body>
    <div class="head"><div><h1>${esc(p.title || 'Proposal')}</h1><div>Prepared for <b>${esc(proposalFor(p))}</b></div></div>
      <div style="text-align:right"><b>${esc(firm)}</b><div class="small-note">${esc(teamName(p.createdBy))} · ${esc(fmtDate(String(p.createdAt || '').slice(0, 10)))}</div></div></div>
    ${p.note ? `<div class="res-note">${esc(p.note)}</div>` : ''}
    ${def ? `<div class="section-title">${esc(def.label)} — inputs</div>${proposalInputsHtml(def, p)}<div class="section-title">Result</div>${resResultHtml(def, r, true)}` : esc(r.error)}
    <div class="small-note" style="margin-top:18px">Figures are illustrations worked out from the assumptions above; they are not a promise of returns. Mutual fund investments are subject to market risks, read all scheme related documents carefully.</div>
    <script>window.onload=function(){setTimeout(function(){window.print()},300)}<\/script></body></html>`;
  const w = window.open('', '_blank');
  if(!w){ alert('The browser blocked the print window. Allow pop-ups for this site and try again.'); return; }
  w.document.open(); w.document.write(html); w.document.close();
}
function proposalSet(k, v){ window._prop = Object.assign(window._prop || {}, {[k]: v}); render(); }
/* Monthly Income and Home Loan right on the Proposals page (21-12-2026). Asked for: "monthly income and
   home loan calculator to proposal". The same calculators as the Calculator page (same CALCS entries, same
   inputs and figures, same Save as Proposal / Download PDF), opened here so a proposal for either can be
   built without leaving Proposals. They stay on the Calculator page too. */
const RES_PROP_BUILD = ['income', 'homeloan'];
function proposalBuild(id){
  const st = window._prop = window._prop || {};
  if(!id || RES_PROP_BUILD.indexOf(id) < 0 || st.build === id){ delete st.build; render(); return; }
  st.build = id; calcState().id = id; render();
}
function proposalBuilderHtml(){
  const st = window._prop || {};
  const tiles = `<div class="row" style="gap:8px;flex-wrap:wrap">${RES_PROP_BUILD.map(id => { const d = calcDef(id);
    return `<button class="btn ${st.build === id ? 'primary' : ''}" data-prop-build="${id}" onclick="proposalBuild('${id}')">${d.icon} ${esc(d.label)} proposal</button>`; }).join('')}
    ${st.build ? `<button class="btn ghost sm" onclick="proposalBuild('')">Close</button>` : ''}</div>`;
  if(!st.build) return `<div class="card"><div class="section-title" style="margin-top:0">Make a proposal</div>
    <div class="small-note" style="margin-top:-4px">Work out the figures here and save them as a proposal for a client, a lead or a prospect.</div>${tiles}</div>`;
  const def = calcDef(st.build); calcState().id = def.id;
  const raw = calcRaw(def);
  return `<div class="card"><div class="section-title" style="margin-top:0">Make a proposal</div>${tiles}</div>
    <div class="res-grid" id="propBuilder" data-calc="${def.id}">
      <div class="card res-inputs">
        <div class="section-title" style="margin-top:0">${def.icon} ${esc(def.label)}</div>
        <div class="small-note" style="margin-top:-4px">${esc(def.about)}${def.id === 'homeloan' ? ' Change the yellow boxes; everything else is calculated.' : ''}</div>
        ${def.inputs.map(f => calcInputHtml(def, f, raw)).join('')}
        <div class="row" style="gap:8px;margin-top:10px">
          <button class="btn primary sm" onclick="calcState().id='${def.id}';proposalNew()">💾 Save as Proposal</button>
          <button class="btn sm" onclick="calcState().id='${def.id}';calcDownloadPdf()">⬇️ Download PDF</button>
          <button class="btn ghost sm" onclick="calcState().id='${def.id}';calcReset()">Reset</button>
        </div>
      </div>
      <div class="card res-out" id="calcOut">${resResultHtml(def, calcRun(def, raw))}</div>
    </div>`;
}
function viewProposals(){
  const st = window._prop = window._prop || {};
  const q = String(st.q || '').toLowerCase();
  let rows = proposalsLive();
  if(st.calc) rows = rows.filter(p => p.calc === st.calc);
  if(st.status) rows = rows.filter(p => (p.status || 'Draft') === st.status);
  else rows = rows.filter(p => p.status !== 'Archived');
  if(st.mine) rows = rows.filter(p => p.createdBy === currentUser);
  if(q) rows = rows.filter(p => [p.title, proposalFor(p), p.calcLabel, teamName(p.createdBy), p.note].join(' ').toLowerCase().indexOf(q) >= 0);
  rows = rows.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const all = proposalsLive();
  const openNow = st.open; if(openNow){ delete st.open; setTimeout(() => proposalOpen(openNow), 0); }
  const head = p => p.headline ? (p.headline.text || (p.headline.value !== null && p.headline.value !== undefined ? resRs(p.headline.value) : '')) : '';
  return `
    ${moduleHeader({title:'Proposals', subtitle:'Calculator results saved for a client, a lead or a prospect — open, print or share them',
      actions:[{label:'New from Calculator', icon:'🧮', kind:'primary', onclick:"navigate('calculators')"}]})}
    ${typeof kpiCards === 'function' ? kpiCards([
      {label:'Proposals', value: all.filter(p => p.status !== 'Archived').length},
      {label:'Draft', value: all.filter(p => (p.status || 'Draft') === 'Draft').length},
      {label:'Shared', value: all.filter(p => p.status === 'Shared').length, tone:'info'},
      {label:'Accepted', value: all.filter(p => p.status === 'Accepted').length, tone:'ok'}]) : ''}
    ${proposalBuilderHtml()}
    <div class="card">
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <input id="f_propQ" placeholder="Search title, person, calculator…" value="${esc(st.q || '')}" style="max-width:280px" onchange="proposalSet('q', this.value)">
        <select id="f_propCalc" data-picked="1" onchange="proposalSet('calc', this.value)"><option value="">All calculators</option>${CALCS.map(c => `<option value="${c.id}" ${st.calc === c.id ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select>
        <select id="f_propSt" data-picked="1" onchange="proposalSet('status', this.value)"><option value="">Open (not archived)</option>${RES_STATUSES.map(s => `<option ${st.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
        <label class="row" style="gap:6px;font-size:13px"><input type="checkbox" class="check" ${st.mine ? 'checked' : ''} onchange="proposalSet('mine', this.checked)"> Mine only</label>
      </div>
      ${rows.length ? `<div class="res-tbl-wrap"><table class="res-tbl res-list"><thead><tr><th>Title</th><th>For</th><th>Calculator</th><th>Key figure</th><th>Prepared by</th><th>Date</th><th>Status</th><th></th></tr></thead>
        <tbody>${rows.map(p => `<tr data-prop="${esc(p.id)}">
          <td><a href="javascript:void 0" onclick="proposalOpen('${p.id}')">${esc(p.title || 'Proposal')}</a></td><td>${esc(proposalFor(p))}</td><td>${esc(p.calcLabel || p.calc)}</td>
          <td>${esc(p.headline ? p.headline.label + ': ' : '')}<b>${esc(head(p))}</b></td><td>${esc(teamName(p.createdBy))}</td><td>${esc(fmtDate(String(p.createdAt || '').slice(0, 10)))}</td>
          <td><span class="badge ${p.status === 'Accepted' ? 'ok' : p.status === 'Shared' ? 'info' : p.status === 'Archived' ? 'muted' : 'warn'}">${esc(p.status || 'Draft')}</span></td>
          <td style="white-space:nowrap"><button class="btn sm" onclick="proposalOpen('${p.id}')">Open</button> <button class="btn sm" title="Download PDF" onclick="proposalDownloadPdf('${p.id}')">⬇️ PDF</button> <button class="btn sm ghost" title="Print" onclick="proposalPrint('${p.id}')">🖨️</button></td></tr>`).join('')}</tbody></table></div>`
        : `<div class="empty" style="padding:24px">No proposals${st.calc || st.status || q || st.mine ? ' match these filters' : ' yet'}. Work out the figures in the Calculator and press <b>Save as Proposal</b>.</div>`}
    </div>`;
}

/* ---- the look -------------------------------------------------------- */
(function(){
  if(typeof document === 'undefined' || document.getElementById('res-css')) return;
  const s = document.createElement('style'); s.id = 'res-css';
  s.textContent = `
  .res-tabs{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px}
  .res-tab{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:var(--pill);padding:7px 14px;font:inherit;font-size:13px;cursor:pointer}
  .res-tab.on{background:var(--navy);border-color:var(--navy);color:#fff}
  .res-grid{display:grid;grid-template-columns:minmax(260px,340px) 1fr;gap:16px;align-items:start}
  @media (max-width:900px){.res-grid{grid-template-columns:1fr}}
  .res-in-box{display:flex;align-items:center;border:1px solid var(--line);border-radius:var(--radius-sm);background:var(--card);padding:0 10px}
  .res-in-box input{border:0!important;box-shadow:none!important;background:transparent!important;flex:1;min-width:0;padding:8px 4px!important}
  .res-unit{color:var(--muted);font-size:13px}
  .res-yellow .res-in-box{background:#FFF8D6;border-color:#E9D27A}
  .res-yellow .res-in-box input{color:#0A1931}
  .res-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:12px}
  .res-card{border:1px solid var(--line);border-radius:var(--radius-sm);padding:10px 12px;background:var(--card)}
  .res-card.primary{border-color:var(--navy);box-shadow:inset 3px 0 0 var(--navy)} .res-card.ok .res-card-v{color:var(--ok)} .res-card.danger .res-card-v{color:var(--danger)}
  .res-card-l{font-size:12px;color:var(--muted)} .res-card-v{font-size:19px;font-weight:700;margin-top:2px} .res-card-s{font-size:11.5px;color:var(--muted)}
  .res-error{background:#FDECEC;color:#9B1C1C;border-radius:var(--radius-sm);padding:10px 12px;font-weight:600}
  .res-tbl-wrap{overflow:auto;border:1px solid var(--line);border-radius:var(--radius-sm)}
  .res-tbl{border-collapse:collapse;width:100%;font-size:12.5px}
  .res-tbl th{position:sticky;top:0;background:var(--card);text-align:right;padding:7px 10px;border-bottom:1px solid var(--line);font-weight:600;color:var(--muted);white-space:nowrap}
  .res-tbl td{text-align:right;padding:6px 10px;border-bottom:1px solid var(--line);white-space:nowrap}
  .res-tbl th:first-child,.res-tbl td:first-child{text-align:left}
  .res-list td,.res-list th{text-align:left}
  .res-tbl tr.hl td{background:var(--gold-light);font-weight:700}
  .res-sections{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px;margin:12px 0}
  .res-section{border:1px solid var(--line);border-radius:var(--radius-sm);padding:10px 12px}
  .res-section-t{font-weight:700;margin-bottom:6px;color:var(--navy-2)}
  .res-kv{display:flex;justify-content:space-between;gap:12px;padding:4px 0;border-bottom:1px dashed var(--line);font-size:13px}
  .res-kv b{text-align:right}
  .res-kvs{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));column-gap:24px}
  .res-chart{margin:12px 0}.res-chart svg{width:100%;height:auto;max-height:280px;color:var(--text)}
  .res-legend{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;align-items:center}
  .res-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
  .res-monthly{margin-top:12px}.res-monthly summary{cursor:pointer;font-weight:600;padding:6px 0}
  .res-note{background:var(--gold-light);border-radius:var(--radius-sm);padding:8px 12px;margin:10px 0;white-space:pre-wrap}`;
  document.head.appendChild(s);
})();
