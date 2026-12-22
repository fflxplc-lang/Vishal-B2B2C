/* RESOURCES › CALCULATOR AND PROPOSALS (17-12-2026).

   Asked for: a Resources module with two sub-modules, Calculator and Proposals; mutual fund calculators,
   and a Home Loan calculator built the way Home_loan_and_SIP_calculator.xlsx builds it.

   The Home Loan figures are checked against the values Excel itself worked out in that workbook for its
   own example (₹80 lakh, 7.45%, 10 vs 15 years, 14% SIP, review at 10 years), and its input checks
   against the workbook's messages. Synthetic data only (ZZ names). */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('Resources is in the rail with Calculator and Proposals', async () => {
    const r = await t.eval(() => { const g = NAV_GROUPS.find(x => x.id === 'resources'); return g ? g.items.join(',') : null; });
    if(r !== 'calculators,proposals') throw new Error('group: ' + r);
    await t.eval(() => navigate('calculators'));
    await t.wait(200);
    const txt = await t.eval(() => document.getElementById('content').innerText);
    for(const w of ['SIP', 'Step-up SIP', 'Lumpsum', 'SWP', 'Goal Planner', 'Cost of Delay', 'Retirement', 'CAGR'])
      if(txt.indexOf(w) < 0) throw new Error('no ' + w + ' tab');
    /* 21-12-2026: Monthly Income and Home Loan moved to the Proposals page */
    const tabs = await t.eval(() => document.querySelector('.res-tabs').innerText);
    if(/Monthly Income|Home Loan/.test(tabs)) throw new Error('still on the Calculator page: ' + tabs);
    return '8 calculators; Monthly Income and Home Loan are on Proposals';
  });

  await t.step('the Home Loan works out the workbook\'s own example to the rupee', async () => {
    await t.eval(() => calcPick('homeloan'));
    await t.wait(150);
    if(await t.eval(() => currentView) !== 'proposals') throw new Error('Home Loan did not open on Proposals');
    const txt = await t.eval(() => document.getElementById('calcOut').innerText);
    /* Calculator!G6:H8, G12:G15, G18:G21, G24:G26 as Excel saved them */
    const want = ['94,753', '73,934', '20,819', '33,70,333', '53,08,096', '19,37,763', '1,13,70,333', '1,33,08,096',
      '36,94,071', '53,93,533', '16,99,462', '8 yr 11 mo', '37,47,404', '1,26,11,811', '88,64,407', '81,67,228', '44,44,583',
      'Longer loan ends ahead by', 'Left after clearing the loan'];
    const miss = want.filter(w => txt.indexOf(w) < 0);
    if(miss.length) throw new Error('missing ' + miss.join(', ') + '\n' + txt.slice(0, 1500));
    /* Year by year: the review year highlighted, ₹36.94 L owed and ₹53.94 L in the SIP at year 10 */
    const hl = await t.eval(() => { const r = document.querySelector('#calcOut tr.hl'); return r ? r.innerText : ''; });
    const neg = await t.eval(() => { const r = document.querySelector('#calcOut tr.hl'); return r ? r.closest('tbody').rows[0].innerText : ''; });
    if(neg.indexOf('−₹74,32,144') < 0) throw new Error('year 1 shortfall shown as: ' + neg);
    if(!/^10\b/.test(hl) || hl.indexOf('36,94,071') < 0 || hl.indexOf('53,93,533') < 0) throw new Error('review row: ' + hl);
    const months = await t.eval(() => document.querySelectorAll('#calcOut .res-monthly tbody tr').length);
    if(months !== 180) throw new Error('monthly schedule has ' + months + ' rows');
    return 'EMI ₹94,753 / ₹73,934; SIP clears the loan after 8 yr 11 mo; 180-month schedule';
  });

  await t.step('the Home Loan refuses what the workbook refuses, with its words', async () => {
    const msg = async (k, v) => { await t.eval(([k, v]) => calcSet(k, v), [k, v]); return t.eval(() => (document.querySelector('#calcOut .res-error') || {}).innerText || ''); };
    const out = [];
    const cases = [['long', '10', 'The longer tenure must be more than the shorter tenure.'], ['long', '15', ''],
      ['review', '16', 'The review year cannot be later than the longer tenure.'], ['review', '10', ''],
      ['short', '7.5', 'Enter tenures and review as whole years.'], ['short', '10', ''],
      ['rate', '31', 'One of the inputs is outside its allowed range.'], ['rate', '7.45', ''],
      ['loan', '', 'Fill in every yellow cell (only the own SIP may be blank).'], ['loan', '8000000', ''],
      ['ownSip', '-5', 'The own SIP must be zero or more.'], ['ownSip', '25000', '']];
    for(const [k, v, want] of cases){
      const got = await msg(k, v);
      if(got.trim() !== want) throw new Error(k + '=' + v + ': "' + got + '", wanted "' + want + '"');
      if(want) out.push(want.split(' ').slice(0, 3).join(' '));
    }
    const used = await t.eval(() => document.getElementById('calcOut').innerText);
    if(used.indexOf('Monthly SIP used: ₹25,000') < 0) throw new Error('own SIP not used');
    await t.eval(() => calcSet('ownSip', ''));
    return out.length + ' messages, as Calculator!B13 words them';
  });

  await t.step('typing changes the figures without redrawing the page (the box keeps its focus)', async () => {
    await t.eval(() => { navigate('calculators'); calcPick('sip'); });
    await t.wait(150);
    await t.page.click('#calc_sip_amount', {clickCount: 3});
    await t.page.keyboard.type('20000');
    const r = await t.eval(() => ({focus: document.activeElement && document.activeElement.id, txt: document.getElementById('calcOut').innerText}));
    if(r.focus !== 'calc_sip_amount') throw new Error('focus went to ' + r.focus);
    if(r.txt.indexOf('36,00,000') < 0) throw new Error('invested not 36,00,000:\n' + r.txt.slice(0, 400));
    return '₹20,000 × 180 = ₹36,00,000 invested, focus kept';
  });

  await t.step('Monthly Income: POMIS, FD, SCSS and MF SWP give the figures of the calculator it was made from', async () => {
    await t.eval(() => calcPick('income'));
    await t.wait(150);
    const txt = await t.eval(() => document.getElementById('calcOut').innerText);
    /* ₹10 L for 10 years at 7.4 / 8.2 / 7.0 %, MF 12% with a 9% SWP — worked out by Monthly_Income_Comparison_Calculator.html */
    const want = ['6,167', '6,833', '5,833', '7,500', '7,40,000', '8,20,000', '7,00,000', '9,00,000', '15,75,097', '24,75,097',
      'MF SWP leaves the most total value', 'Side-by-side comparison', 'Mutual Fund SWP, year by year'];
    const miss = want.filter(w => txt.toLowerCase().indexOf(w.toLowerCase()) < 0);
    if(miss.length) throw new Error('missing ' + miss.join(', ') + '\n' + txt.slice(0, 1200));
    const months = await t.eval(() => document.querySelectorAll('#calcOut .res-monthly tbody tr').length);
    if(months !== 120) throw new Error('monthly schedule has ' + months + ' rows');
    /* a withdrawal the fund cannot keep up: 20% a year at 8% runs out in month 77 */
    await t.eval(() => { calcSet('rMf', '8'); calcSet('rSwp', '20'); });
    const out = await t.eval(() => document.getElementById('calcOut').innerText);
    if(out.indexOf('runs out in month 77') < 0) throw new Error('no run-out: ' + out.slice(0, 600));
    await t.eval(() => calcReset());
    return 'POMIS ₹6,167 · FD ₹6,833 · SCSS ₹5,833 · SWP ₹7,500 a month; MF corpus ₹15,75,097 after 10 years';
  });

  await t.step('every mutual fund calculator works out its defaults, and the known answers match', async () => {
    const r = await t.eval(() => CALCS.filter(c => c.id !== 'homeloan').map(c => {
      const raw = {}; c.inputs.forEach(f => { raw[f.k] = f.def === undefined ? '' : String(f.def); });
      const x = calcRun(c, raw); return {id: c.id, err: x.error || '', head: x.headline ? (x.headline.text || Math.round(x.headline.value)) : null};
    }));
    const bad = r.filter(x => x.err || x.head === null);
    if(bad.length) throw new Error(JSON.stringify(bad));
    const by = Object.fromEntries(r.map(x => [x.id, x.head]));
    /* SIP ₹10,000 × 15 yrs at 12%, paid at the start of the month: 10,000 × ((1.01^180 − 1) / 0.01) × 1.01 */
    const sip = Math.round(10000 * ((Math.pow(1.01, 180) - 1) / 0.01) * 1.01);
    if(Math.abs(by.sip - sip) > 1) throw new Error('SIP ' + by.sip + ' vs ' + sip);
    if(Math.abs(by.lumpsum - Math.round(500000 * Math.pow(1.12, 10))) > 1) throw new Error('lumpsum ' + by.lumpsum);
    if(by.cagr !== '13.99%') throw new Error('CAGR ' + by.cagr);
    return Object.entries(by).map(([k, v]) => k + ' ' + v).join(' · ');
  });

  await t.step('a result is saved as a proposal for a client, listed, reopened and its status kept', async () => {
    await t.eval(async () => {
      DB.clients = DB.clients.filter(c => !/^ZZ /.test(c.cmsName || '')).concat([{id: uid('CL'), cmsName: 'ZZ Proposal Client', rmName: currentUser, branch: (me() || {}).branch || '', createdAt: new Date().toISOString()}]);
      await save('clients');
      calcPick('homeloan');
    });
    await t.wait(150);
    await t.eval(() => proposalNew());
    await t.wait(200);
    const cid = await t.eval(() => DB.clients.find(c => c.cmsName === 'ZZ Proposal Client').id);
    await t.eval(cid => { const s = document.getElementById('f_propFor'); s.value = 'C:' + cid; document.getElementById('f_propTitle').value = 'ZZ Home loan plan'; document.getElementById('f_propNote').value = 'ZZ note'; }, cid);
    await t.eval(() => proposalSave());
    await t.wait(600);
    const r = await t.eval(async () => {
      const back = await sget('proposals', []);
      const p = back.find(x => x.title === 'ZZ Home loan plan');
      return {view: currentView, p, list: document.getElementById('content').innerText, modal: (document.querySelector('#modalBody .modal-body') || {}).innerText || ''};
    });
    if(!r.p) throw new Error('not saved on the server');
    if(r.p.clientId !== cid || r.p.calc !== 'homeloan' || r.p.inputs.loan !== '8000000' || r.p.status !== 'Draft') throw new Error(JSON.stringify(r.p).slice(0, 300));
    if(!r.p.headline || r.p.headline.text !== '8 yr 11 mo') throw new Error('headline ' + JSON.stringify(r.p.headline));
    if(r.view !== 'proposals' || r.list.indexOf('ZZ Proposal Client') < 0) throw new Error('not listed');
    if(r.modal.indexOf('8 yr 11 mo') < 0 || r.modal.indexOf('ZZ note') < 0) throw new Error('opened proposal: ' + r.modal.slice(0, 300));
    await t.eval(id => proposalStatus(id, 'Shared'), r.p.id);
    await t.wait(500);
    const st = await t.eval(async id => (await sget('proposals', [])).find(x => x.id === id).status, r.p.id);
    if(st !== 'Shared') throw new Error('status ' + st);
    return 'saved for ZZ Proposal Client, reopened with the same figures, marked Shared';
  });

  await t.step('Open the figures brings the proposal\'s inputs back, on the Proposals page', async () => {
    const id = await t.eval(() => DB.proposals.find(x => x.title === 'ZZ Home loan plan').id);
    await t.eval(id => { calcState().vals.homeloan = {}; proposalToCalc(id); }, id);
    await t.wait(200);
    const r = await t.eval(() => ({view: currentView, loan: (document.getElementById('calc_homeloan_loan') || {}).value}));
    if(r.view !== 'proposals' || r.loan !== '8000000') throw new Error(JSON.stringify(r));
  });

  await t.step('Print opens a page of its own with the figures', async () => {
    const id = await t.eval(() => DB.proposals.find(x => x.title === 'ZZ Home loan plan').id);
    const [pop] = await Promise.all([t.page.context().waitForEvent('page'), t.eval(id => { window.print = () => {}; proposalPrint(id); }, id)]);
    await pop.waitForLoadState('domcontentloaded');
    const txt = await pop.evaluate(() => document.body.innerText);
    await pop.close();
    for(const w of ['ZZ Home loan plan', 'ZZ Proposal Client', '8 yr 11 mo', 'not a promise']) if(txt.indexOf(w) < 0) throw new Error('print lacks ' + w);
  });

  /* "add an option to download pdf" (17-12-2026): a real .pdf file, from the Calculator and from a proposal. */
  const pdfText = async (fn, arg) => {
    const fs = require('fs'), os = require('os'), path = require('path'), {execFileSync} = require('child_process');
    const [dl] = await Promise.all([t.page.waitForEvent('download'), t.eval(fn, arg)]);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zzpdf-')), dl.suggestedFilename());
    await dl.saveAs(file);
    const head = fs.readFileSync(file).slice(0, 5).toString();
    if(head !== '%PDF-') throw new Error('not a PDF: ' + head);
    let text = '';
    try { text = execFileSync('pdftotext', ['-layout', file, '-'], {encoding: 'utf8'}); } catch(e){ text = fs.readFileSync(file, 'latin1'); }
    return {name: dl.suggestedFilename(), text, pages: (fs.readFileSync(file, 'latin1').match(/\/Type\s*\/Page[^s]/g) || []).length};
  };

  await t.step('the Calculator downloads its result as a PDF without saving anything', async () => {
    await t.eval(() => { navigate('calculators'); delete calcState().vals.homeloan; calcPick('homeloan'); });
    await t.wait(200);
    const before = await t.eval(() => DB.proposals.length);
    const btn = await t.eval(() => !!Array.from(document.querySelectorAll('#content button')).find(b => /Download PDF/.test(b.textContent)));
    if(!btn) throw new Error('no Download PDF button on the Calculator');
    const r = await pdfText(() => calcDownloadPdf());
    for(const w of ['Home Loan', '94,753', '73,934', '8 yr 11 mo', '1,26,11,811', 'Longer loan ends ahead by', 'Year by year', '10 (review)', 'Monthly schedule', 'not a promise'])
      if(r.text.indexOf(w) < 0) throw new Error('PDF lacks "' + w + '"\n' + r.text.slice(0, 1200));
    if(!/^Home-Loan-\d{4}-\d{2}-\d{2}\.pdf$/.test(r.name)) throw new Error('file name ' + r.name);
    if(await t.eval(() => DB.proposals.length) !== before) throw new Error('a proposal was saved');
    return r.name + ', ' + r.pages + ' pages';
  });

  await t.step('a proposal downloads as a PDF from its page and from the list', async () => {
    const id = await t.eval(() => DB.proposals.find(x => x.title === 'ZZ Home loan plan').id);
    await t.eval(() => navigate('proposals'));
    await t.wait(200);
    const inList = await t.eval(id => !!document.querySelector('tr[data-prop="' + id + '"] button[title="Download PDF"]'), id);
    if(!inList) throw new Error('no PDF button on the list row');
    const r = await pdfText(id => proposalDownloadPdf(id), id);
    for(const w of ['ZZ Home loan plan', 'Prepared for ZZ Proposal Client', 'ZZ note', 'Shared', '8 yr 11 mo'])
      if(r.text.indexOf(w) < 0) throw new Error('PDF lacks "' + w + '"\n' + r.text.slice(0, 800));
    if(!/ZZ-Proposal-Client/.test(r.name)) throw new Error('file name ' + r.name);
    await t.eval(id => proposalOpen(id), id);
    await t.wait(200);
    const inModal = await t.eval(() => !!Array.from(document.querySelectorAll('#modalBody button')).find(b => /Download PDF/.test(b.textContent)));
    if(!inModal) throw new Error('no Download PDF button on the open proposal');
    await t.eval(() => closeModal());
    return r.name;
  });

  await t.step('every calculator\'s defaults make a PDF', async () => {
    const out = [];
    for(const id of ['sip', 'stepup', 'lumpsum', 'swp', 'goal', 'delay', 'retire', 'cagr', 'loan', 'income']){
      await t.eval(id => { calcState().vals[id] = undefined; delete calcState().vals[id]; calcPick(id); }, id);
      await t.wait(80);
      const r = await pdfText(() => calcDownloadPdf());
      if(r.text.indexOf('Inputs') < 0 || r.text.indexOf('Result') < 0) throw new Error(id + ': ' + r.text.slice(0, 300));
      if(id === 'income' && (r.text.indexOf('Side-by-side comparison') < 0 || r.text.indexOf('Mutual Fund SWP, year by year') < 0)) throw new Error('income PDF: ' + r.text.slice(0, 600));
      out.push(id);
    }
    return out.join(', ');
  });
});
