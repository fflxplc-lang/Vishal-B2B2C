/* GAB MODIFICATIONS, 12-12-2026 (GAB_Modification_as_on_11-12-26).

   The firm's list of changes to the Golden Age Blueprint input form, each
   held to here on synthetic records:

     · the client's date of birth, typed once in "Your details", reaches the
       sheet as it is typed — the ages work out, and Submit no longer says
       "Date of birth (self)" is missing beside a date that is there;
     · "Others (if any)" is gone from the asset and inflow tables, which take
       "+ Add more" lines instead — and an amount already on an old "Others"
       line comes back as an added line rather than being dropped;
     · amounts carry the rupee sign and read in words underneath;
     · expenses are one amount and a frequency (Monthly / Annual / One time),
       and a sheet saved with the old three columns totals exactly as before;
     · the renamed outputs, a Total Assets block with its pie, and Net worth
       as its own block (assets − liabilities), off the liabilities table;
     · "Savings and investments being made" is asked once, in Section E, with
       how often the contribution is made — and the description typed on a
       free line of Section E reaches the plan (it used to be written to a
       key the plan never read);
     · Section F is an upload section: a mutual fund and a stock statement
       are read into the holdings, insurance and FD documents are kept. */
const {raw} = require('../lib/pw');
const signIn = require('../lib/signin');
const ready = require('../lib/ready');

const PORT = Number(process.env.BOSS_PORT || 3000);
const BASE = 'http://localhost:' + PORT;

(async () => {
  const errors = [];
  const dialogs = [];
  const b = await raw.launch({executablePath: process.env.BOSS_CHROME
    || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'});
  const page = await b.newPage({viewport:{width:1500, height:1000}});
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  page.on('dialog', async d => { dialogs.push(d.message()); await d.accept().catch(()=>{}); });

  const step = async (name, fn) => {
    try { const note = await fn(); console.log('ok    ' + name + (note ? '  — ' + note : '')); }
    catch(e){ errors.push('FAIL  ' + name + ' — ' + e.message); console.log('FAIL  ' + name + ' — ' + e.message); }
  };

  const openGab = async (tag) => {
    await page.goto(BASE + '/', {waitUntil:'domcontentloaded'});
    await ready(page);
    return page.evaluate(async tag=>{
      const l = {id: uid('LMS'), firstName:'ZZ Gabmod', lastName: tag, mobile:'9800000077',
        email:'zz.gabmod.' + tag + '@zz.in', assignedTo: currentUser, branch: DB.config.branches[0],
        createdAt: new Date().toISOString(), transformationForm:'GAB', dob:'1975-04-12'};
      initState('LMS', l); DB.leads.push(l); await save('leads');
      window._gabLeadId = l.id; window._gabStep = 'input';
      navigate('gab');
      await new Promise(r=>setTimeout(r, 500));
      return l.id;
    }, tag);
  };

  try {
    await signIn(page, BASE);

    /* ---------------------------------------------------------------- DOB */
    await step('the date of birth typed in Your details reaches the sheet, and Submit does not ask for it again', async () => {
      await page.goto(BASE + '/', {waitUntil:'domcontentloaded'});
      await ready(page);
      const made = await page.evaluate(async ()=>{
        // No date of birth on the record: the client types it.
        const l = {id:'LMS-GABMOD-DOB', firstName:'ZZ Gabmod', lastName:'Dob', mobile:'9800000078',
          email:'gabmod.dob@zz.in', assignedTo: currentUser, transformationForm:'GAB',
          createdAt:new Date().toISOString()};
        initState('LMS', l); DB.leads.push(l); await save('leads');
        const token = await createDocLink(l.id, 'GAB', {recordModule:'LMS', recordId: l.id});
        return {token, id: l.id};
      });
      await page.goto(BASE + '/?doc=' + made.token, {waitUntil:'domcontentloaded'});
      await page.waitForSelector('#f_me_dob', {timeout: 15000});
      await page.waitForTimeout(600);
      const before = await page.evaluate(()=>(document.querySelector('[data-gabo="step1.ageSelf"]')||{}).textContent);
      await page.fill('#f_me_dob', '1970-03-15');
      await page.waitForTimeout(500);
      const r = await page.evaluate(()=>({
        dobSelf: _gab.s.s1.dobSelf,
        age: (document.querySelector('[data-gabo="step1.ageSelf"]')||{}).textContent,
        missing: sheetAdapter('GAB').clientMissing().map(m=>m.label),
      }));
      if(r.dobSelf !== '1970-03-15') throw new Error('the sheet holds "' + r.dobSelf + '" after the date was typed in Your details');
      if(!/^\d+$/.test(String(r.age||'').trim())) throw new Error('the age on the page reads "' + r.age + '" (it read "' + before + '" before)');
      if(r.missing.some(l=>/date of birth/i.test(l))) throw new Error('the sheet still lists ' + r.missing.join(', '));
      // Fill what else the client is asked for and send it.
      await page.evaluate(()=>{
        _gab.s.s1.retYear = String(new Date().getFullYear() + 8);
        _gab.s.s2[0].amount = 50000; _gab.s.s2[0].freq = 'M';
        _gab.s.s4.rows[0].existing = 1000000;
        gabRecompute();
      });
      dialogs.length = 0;
      await page.evaluate(()=>{
        const link = DB.docLinks.find(l=>l.token===publicToken);
        if(uniAsksIseq(link)) uniGoToIseq(publicToken); else submitDocForm(publicToken);
      });
      await page.waitForTimeout(1200);
      const dobComplaint = dialogs.filter(m=>/Date of birth \(self\)/.test(m));
      if(dobComplaint.length) throw new Error('the page still says: ' + dobComplaint[0].replace(/\s+/g,' '));
      return 'age ' + r.age + ' worked out as it was typed; ' + (dialogs.length ? 'the page said: ' + dialogs[0].replace(/\s+/g,' ').slice(0, 80) : 'nothing complained');
    });

    await step('7 Events and FSL take the date of birth into their sheets as it is typed too', async () => {
      const out = [];
      for(const type of ['FSL','SEVENEVENTS']){
        await page.goto(BASE + '/', {waitUntil:'domcontentloaded'});
        await ready(page);
        const token = await page.evaluate(async t=>{
          const l = {id:'LMS-GABMOD-' + t, firstName:'ZZ Gabmod', lastName:t, mobile:'9800000079',
            email:'gabmod.' + t.toLowerCase() + '@zz.in', assignedTo: currentUser, transformationForm:t,
            createdAt:new Date().toISOString()};
          initState('LMS', l); DB.leads.push(l); await save('leads');
          return await createDocLink(l.id, t, {recordModule:'LMS', recordId: l.id});
        }, type);
        await page.goto(BASE + '/?doc=' + token, {waitUntil:'domcontentloaded'});
        await page.waitForSelector('#f_me_dob', {timeout: 15000});
        await page.waitForTimeout(500);
        await page.fill('#f_me_dob', '1981-07-09');
        await page.waitForTimeout(400);
        const got = await page.evaluate(t=>{
          const map = t==='FSL' ? fslBasicsMap() : seBasicsMap();
          const st = t==='FSL' ? _fsl.s : _se.se;
          return sheetPathGet(st, map.me_dob);
        }, type);
        if(got !== '1981-07-09') throw new Error(type + '’s sheet holds "' + got + '"');
        out.push(type);
      }
      return out.join(' and ') + ' hold it';
    });

    /* ------------------------------------------------------ the form itself */
    await openGab('A');

    await step('the renamed headings and outputs, and nothing left of the old ones', async () => {
      const txt = await page.evaluate(()=>document.body.innerText);
      const want = ['Financial Asset Held Today', 'Financial asset Falling due later', 'Already Planned Inflows'.toUpperCase(),
                    'Annual Inflows', 'Total assets'.toUpperCase(), 'Net worth (assets − liabilities)'];
      const T = txt.toUpperCase();
      const miss = want.filter(w=>T.indexOf(w.toUpperCase()) < 0);
      if(miss.length) throw new Error('not on the page: ' + miss.join(', '));
      const gone = ['Income the family will go on receiving', 'Annual Income', 'Others (if any)', 'Others if any',
                    'Savings and investments being made\n', 'Net worth today'].filter(w=>T.indexOf(w.toUpperCase()) >= 0);
      if(gone.length) throw new Error('still on the page: ' + gone.join(', '));
      const liab = await page.evaluate(()=>gabSection('assets').tables.find(t=>t.path==='s1.liab').outs.map(o=>o[0]));
      if(liab.some(l=>/net worth/i.test(l))) throw new Error('Net worth is still under the liabilities: ' + liab.join(', '));
      return 'renamed; Net worth has its own block';
    });

    await step('"+ Add more" on the asset and inflow tables, and what is added is counted', async () => {
      const r = await page.evaluate(async ()=>{
        const btns = Array.from(document.querySelectorAll('[data-gabmore]')).map(b=>b.getAttribute('data-gabmore'));
        const n0 = _gab.s.s1.fa.length;
        document.querySelector('[data-gabmore="s1.fa"]').click();
        await new Promise(r=>setTimeout(r, 300));
        const row = _gab.s.s1.fa.length - 1;
        const lbl = document.querySelector('[data-gabp="s1.fa.' + row + '.label"]');
        lbl.value = 'Art collection fund'; gabOnInput(lbl);
        const amt = document.querySelector('[data-gabp="s1.fa.' + row + '.amount"]');
        amt.focus(); amt.value = '5000000'; gabOnInput(amt);
        await new Promise(r=>setTimeout(r, 400));
        const words = amt.closest('.gab-amtw').querySelector('.gab-words').textContent;
        const rs = amt.closest('.gab-amt').querySelector('.gab-rs').textContent;
        return {btns, n0, n1: _gab.s.s1.fa.length, last: _gab.s.s1.fa[row], fa: _gab.C.step1.fa, words, rs,
          others: _gab.s.s1.fa.concat(_gab.s.s1.nfa, _gab.s.s1.inflow).filter(x=>GAB_OTHERS_RX.test(x.label||'') && !x.custom).length};
      });
      ['s1.fa','s1.ffa','s1.nfa','s1.inflow'].forEach(p=>{ if(r.btns.indexOf(p) < 0) throw new Error('no Add more on ' + p + ' (has ' + r.btns.join(', ') + ')'); });
      if(r.others) throw new Error(r.others + ' "Others" lines are still on the tables');
      if(r.n1 !== r.n0 + 1 || !r.last.custom || r.last.label !== 'Art collection fund') throw new Error('the added line is ' + JSON.stringify(r.last));
      if(r.fa !== 5000000) throw new Error('held today totals ' + r.fa);
      if(r.rs !== '₹') throw new Error('the amount box shows "' + r.rs + '" in front');
      if(r.words !== 'Rupees Fifty Lakh only') throw new Error('in words it reads "' + r.words + '"');
      return 'added, counted, ₹ and "' + r.words + '"';
    });

    await step('Total assets and its pie, and net worth as assets less liabilities', async () => {
      const r = await page.evaluate(async ()=>{
        const s = _gab.s;
        s.s1.ffa[0].amount = 1000000; s.s1.nfa[0].value = 4000000; s.s1.liab[0].amount = 2500000;
        gabRecompute(); gabRefreshOutputs();
        return {st: _gab.C.step1, slices: document.querySelectorAll('#gabTotalAssets svg path').length,
          total: (document.querySelector('#gabTotalAssets [data-gab-total]')||{}).textContent,
          nw: (document.querySelector('[data-gabo="step1.netWorth"]')||{}).textContent};
      });
      if(r.st.totalAssets !== 10000000) throw new Error('total assets ' + r.st.totalAssets);
      if(r.st.netWorth !== 7500000) throw new Error('net worth ' + r.st.netWorth);
      if(r.slices !== 3) throw new Error('the pie has ' + r.slices + ' slices');
      if(!/1,00,00,000/.test(r.total || '')) throw new Error('the total reads ' + r.total);
      return 'total ' + r.total + ', net worth ' + r.nw;
    });

    await step('expenses: one amount and a frequency, with Add more', async () => {
      const r = await page.evaluate(async ()=>{
        const sec = gabSection('expenses').tables[0];
        const s = _gab.s;
        s.s2.forEach(x=>{ x.amount = ''; });
        s.s2[0].amount = 60000; s.s2[0].freq = 'M';
        s.s2[1].amount = 120000; s.s2[1].freq = 'A';
        s.s2.push({label:'Daughter’s wedding', amount: 800000, freq:'O', remark:'', custom:true});
        gabRecompute(); gabRedraw();
        await new Promise(r=>setTimeout(r, 300));
        const heads = Array.from(document.querySelectorAll('.se-card')).find(c=>/^\s*Section C/.test((c.querySelector('.section-title')||{}).textContent||''))
          .querySelectorAll('thead th');
        return {cols: sec.cols.map(c=>c.label), opts: sec.cols[1].list.map(o=>o[1]), more: !!sec.more,
          heads: Array.from(heads).map(h=>h.textContent.trim()).filter(Boolean), st2: _gab.C.step2};
      });
      if(r.cols.join('|') !== 'Amount|Frequency|Remark') throw new Error('the columns are ' + r.cols.join(', '));
      if(r.opts.join('|') !== 'Monthly|Annual|One time') throw new Error('the frequencies are ' + r.opts.join(', '));
      if(!r.more) throw new Error('no Add more on expenses');
      if(r.st2.monthly !== 60000 || r.st2.annualAsMonthly !== 10000 || r.st2.oneTime !== 800000)
        throw new Error('step 2 reads ' + JSON.stringify(r.st2));
      return r.heads.join(' · ');
    });

    await step('a sheet saved before keeps every figure: old Others line, old expense columns, old Section E names', async () => {
      const r = await page.evaluate(()=>{
        const old = gabBlank();
        // as stored before 12-12-2026
        old.s1.fa.push({label:'Others (if any)', amount: 75000});
        old.s2 = old.s2.map(x=>({label:x.label, monthly:'', annual:'', onetime:'', remark:''}));
        old.s2[0].monthly = 40000; old.s2[0].annual = 24000;
        old.s2[2].annual = 90000;
        old.s2[4] = {label:'School fees', monthly:'', annual:150000, onetime:'', remark:''};
        old.s4.rows[5] = {desc:'', label:'PPF top-up', existing:200000, monthly:5000, ret:0.07};
        delete old.s2[0].amount;
        const m = gabMerge(gabBlank(), old);
        const C = gabComputeFrom(m);
        return {others: m.s1.fa.filter(x=>x.custom).map(x=>x.label + ':' + x.amount),
          fa: C.step1.fa, st2: C.step2, holiday: C.cells ? C.cells['CCM!H10'] : null,
          school: m.s2.find(x=>x.label==='School fees'), e5: m.s4.rows[5],
          desc5: (C.corpusRows[5]||{}).desc};
      });
      if(r.others.join() !== 'Others (if any):75000') throw new Error('the old Others line came back as ' + JSON.stringify(r.others));
      if(r.fa !== 75000) throw new Error('held today ' + r.fa);
      // 40000 a month; (24000 + 90000 + 150000) / 12 a month from the annual figures
      if(r.st2.monthly !== 40000 || Math.round(r.st2.annualAsMonthly) !== 22000)
        throw new Error('step 2 reads ' + JSON.stringify(r.st2));
      if(!r.school || r.school.amount !== 150000 || r.school.freq !== 'A') throw new Error('the named line came back as ' + JSON.stringify(r.school));
      if(r.desc5 !== 'PPF top-up') throw new Error('Section E line 6 reads "' + r.desc5 + '" in the plan');
      return 'held today ' + r.fa + ', monthly ' + r.st2.monthly + ', annual as a month ' + Math.round(r.st2.annualAsMonthly);
    });

    await step('Section E asks for the savings being made, with how often', async () => {
      const r = await page.evaluate(async ()=>{
        const t = gabSection('corpusInv').tables[0];
        const s = _gab.s;
        s.s4.rows.forEach(x=>{ x.existing=''; x.monthly=''; x.mode=''; });
        s.s4.rows[0].monthly = 10000;                    // monthly (blank)
        s.s4.rows[1].monthly = 30000; s.s4.rows[1].mode = 'Q';
        gabRecompute(); gabRedraw();
        await new Promise(r=>setTimeout(r, 300));
        const lbl = document.querySelector('[data-gabp="s4.rows.4.desc"]');
        if(lbl){ lbl.value = 'Sukanya Samriddhi'; gabOnInput(lbl); }
        await new Promise(r=>setTimeout(r, 300));
        return {cols: t.cols.map(c=>c.label), saving: _gab.C.step1.saving, desc: s.s4.rows[4].desc,
          inB: gabSection('assets').tables.some(x=>x.path==='s1.sav'), more: !!t.more,
          shown: (document.querySelector('[data-gabp="s4.rows.0.desc"]') ? 'input' :
            ((Array.from(document.querySelectorAll('.se-card')).find(c=>/^\s*Section E/.test((c.querySelector('.section-title')||{}).textContent||''))||{}).textContent||'').indexOf('MF Portfolio') >= 0 ? 'label' : 'blank')};
      });
      if(r.inB) throw new Error('Section B still asks for the savings being made');
      if(r.cols.join('|') !== 'Current amount|Contribution|How often') throw new Error('the columns are ' + r.cols.join(', '));
      if(r.saving !== 10000*12 + 30000*4) throw new Error('saved a year ' + r.saving);
      if(r.desc !== 'Sukanya Samriddhi') throw new Error('the description typed on a free line went to "' + r.desc + '"');
      if(r.shown !== 'label') throw new Error('the workbook’s own first line shows as ' + r.shown);
      return 'saved a year ' + r.saving + '; the free line is named in the plan';
    });

    await step('Section F reads a mutual fund and a stock statement into the holdings', async () => {
      const r = await page.evaluate(async ()=>{
        const mk = (name, text) => ({files:[new File([text], name, {type:'text/csv'})], value:''});
        const mf = 'Investor Holding Statement\n\nScheme Name,Category,Folio,Balance Units,Invested Value,Current Value,XIRR (%)\n'
          + 'ZZ Flexi Cap Fund - Direct Growth,Flexi Cap,123/45,1520.5,250000,"3,10,500",14.2\n'
          + 'ZZ Liquid Fund,Liquid,999,10.1,50000,51000,6.8\nGrand Total,,,,300000,361500,\n';
        const st = 'Symbol,Quantity,Avg Price,LTP,Sector\nZZINFRA,100,450,512.5,Capital Goods\nZZBANK,40,1500,1625,Banking\n';
        await gabImportHoldings('MF', mk('cas.csv', mf));
        await gabImportHoldings('Stock', mk('demat.csv', st));
        // the same statement again updates rather than doubles
        await gabImportHoldings('MF', mk('cas.csv', mf));
        await new Promise(r=>setTimeout(r, 300));
        return {h: _gab.s.s8.holdings.map(x=>[x.type, x.scheme, x.sub, x.amount, x.units, x.current, x.xirr]),
          tot: _gab.C.s8.tot.cur,
          cards: Array.from(document.querySelectorAll('[data-gabup]')).map(x=>x.getAttribute('data-gabup'))};
      });
      if(r.cards.join() !== 'MF,Stock,Insurance,FD') throw new Error('the upload cards are ' + r.cards.join(', '));
      if(r.h.length !== 4) throw new Error(r.h.length + ' holdings: ' + JSON.stringify(r.h));
      const flexi = r.h.find(x=>/Flexi/.test(x[1])), infra = r.h.find(x=>x[1]==='ZZINFRA');
      if(!flexi || flexi[0]!=='MF' || flexi[3]!==250000 || flexi[4]!==1520.5 || flexi[5]!==310500 || Math.abs(flexi[6]-0.142) > 1e-9)
        throw new Error('the fund came in as ' + JSON.stringify(flexi));
      if(!infra || infra[0]!=='Stock' || infra[3]!==45000 || infra[5]!==51250 || infra[2]!=='Capital Goods')
        throw new Error('the stock came in as ' + JSON.stringify(infra));
      if(r.tot !== 310500 + 51000 + 51250 + 65000) throw new Error('the holdings total ' + r.tot);
      return r.h.length + ' holdings read, total ' + r.tot;
    });

    await step('insurance and FD documents are kept with the form, and go back with the client’s copy', async () => {
      const r = await page.evaluate(async ()=>{
        const pdf = new File(['%PDF-1.4\n%zz synthetic\n'], 'fd-receipt.pdf', {type:'application/pdf'});
        await gabUploadDoc('FD', {files:[pdf], value:''});
        const files = JSON.parse(JSON.stringify(_gab.s.s8.files || {}));
        const merged = gabApplyClientSheet(gabBlank(), Object.assign(gabBlank(), {s8: Object.assign(gabBlank().s8, {files})}));
        return {files, back: merged.s8.files, shown: !!document.querySelector('[data-gabup="FD"] .form-docfile')};
      });
      if(!(r.files.FD||[]).length) throw new Error('no FD document on the sheet: ' + JSON.stringify(r.files));
      if(!(r.back.FD||[]).length) throw new Error('the client’s copy drops the documents');
      if(!r.shown) throw new Error('the document is not listed under Fixed deposits');
      return r.files.FD[0].name;
    });

    await step('lines the client adds come back with their copy', async () => {
      const r = await page.evaluate(()=>{
        const target = gabBlank();
        target.s4.rows.push({desc:'RM line', existing:'', monthly:'', mode:'', ret:0.09, custom:true});
        const incoming = gabBlank();
        incoming.s1.nfa.push({label:'Farm land', value: 3000000, remark:'', custom:true});
        incoming.s4.rows.push({desc:'NPS Tier 2', existing: 100000, monthly: 2000, mode:'M', ret:'', custom:true});
        const out = gabApplyClientSheet(target, incoming);
        return {nfa: out.s1.nfa.filter(x=>x.custom), e: out.s4.rows.filter(x=>x.custom)};
      });
      if(r.nfa.length !== 1 || r.nfa[0].label !== 'Farm land' || r.nfa[0].value !== 3000000) throw new Error('nfa: ' + JSON.stringify(r.nfa));
      if(r.e.length !== 1 || r.e[0].desc !== 'NPS Tier 2' || r.e[0].ret !== 0.09) throw new Error('Section E: ' + JSON.stringify(r.e));
      return 'kept, and the planner’s return on the same line stays';
    });

    await step('saved and opened again, the added lines are still there', async () => {
      const r = await page.evaluate(async ()=>{
        _gab.dirty = true; await gabSaveSheet();
        const rec = planRecordOf(_gab.id);
        const s = gabStateOf(rec);
        return {fa: s.s1.fa.filter(x=>x.custom).map(x=>x.label), exp: s.s2.filter(x=>x.custom).map(x=>x.label),
          hold: s.s8.holdings.length, files: (s.s8.files.FD||[]).length};
      });
      if(r.fa.indexOf('Art collection fund') < 0) throw new Error('assets: ' + r.fa.join(', '));
      if(r.exp.indexOf('Daughter’s wedding') < 0) throw new Error('expenses: ' + r.exp.join(', '));
      if(r.hold !== 4 || r.files !== 1) throw new Error(r.hold + ' holdings, ' + r.files + ' FD files');
      return 'all kept';
    });

    if(errors.length){ console.log('\n' + errors.length + ' PROBLEM(S):'); errors.forEach(e=>console.log(e)); }
    else console.log('\nALL CLEAN');
  } catch (e) {
    console.log('FAIL  the suite itself fell over — ' + e.message);
    errors.push('FAIL  the suite itself fell over — ' + e.message);
    console.log('\n1 PROBLEM(S):');
  } finally {
    await b.close().catch(()=>{});
  }
  process.exit(errors.length ? 1 : 0);
})();
