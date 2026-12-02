/* RIA AI — REPORT TEMPLATES.

   A report made once is a template; asked again for somebody else it is
   prepared automatically from live records:

     1. the starter templates: one client, a branch, an RM, a partner — by
        name in the chat, with a period
     2. "same report for …" repeats the last template for somebody else
     3. two clients answering to a name: RIA asks which, and a pick prepares it
     4. no name given: RIA asks for whom, and the name alone answers it
     5. a RIA answer saved with "💾 Save as template": the branch it named
        becomes {subject}; asked for another branch, the question is asked
        again for that branch
     6. an uploaded sample report (Excel and CSV): its sections and columns
        matched to BOSS fields, saved, and asked for by name — with the
        sample's own headings
     7. the downloads: PDF, Excel and CSV
     8. the Data tab lists every source RIA AI can use; the RIA menu opens it
     9. a template shared by an admin prepares, for a restricted RM, only
        what that RM may see

   Synthetic records only; no model is connected (every template path is
   answered by BOSS itself). */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  const ask = (q) => t.eval(async (q) => {
    if(!ai.open) aiTogglePanel();
    const el = document.getElementById('aiInput'); if(el) el.value = q; ai.draft = q;
    await aiSend();
    const last = ai.turns[ai.turns.length - 1] || {};
    return {kind: last.kind || '', content: last.content || '', report: last.report || null, options: (last.options || []).map(o => o.label),
      turns: ai.turns.length, html: (document.getElementById('aiTurns') || {}).innerText || ''};
  }, q);

  await t.step('setup: clients with holdings, SIPs, goals and insurance; an RM, branches, a partner, leads and business', async () => {
    const r = await t.eval(async () => {
      const now = new Date().toISOString(), d = new Date(); const lastMonth = new Date(d.getFullYear(), d.getMonth() - 1, 12).toISOString().slice(0, 10);
      const role = (DB.config.roles || []).map(x => x.name || x).find(x => x && x !== ADMIN_ROLE) || 'Executive';
      DB.team.push({id: 'TM-RT-RM', name: 'ZZ Meera Rmone', email: 'zz.meera.rt@finowise.test', role, status: 'Active', scope: 'own', branch: 'Varanasi',
        perms: fullPerms(true), adminFlags: {}, parentUserId: DB.team[0].id, createdAt: now});
      await save('team');
      DB.pjOnboarding = (DB.pjOnboarding || []).concat([{id: 'POB-RT-1', firstName: 'ZZ Pankaj', lastName: 'Partnerone', status: 'Active', createdAt: now}]);
      await save('pjOnboarding');
      const cl = (id, name, branch, rm, extra) => Object.assign({id, cmsName: name, mobile: '98765' + id.slice(-5).replace(/\D/g, '0').padStart(5, '0'), branch, rmName: rm, pan: 'ZZRTP1234' + id.slice(-1),
        riskProfile: 'Moderate', kycStatus: 'Validated', createdAt: now}, extra || {});
      const cs = [cl('CMS-RT-1', 'ZZ Ravi Tempo', 'Varanasi', 'TM-RT-RM'), cl('CMS-RT-2', 'ZZ Sita Tempo', 'Mumbai', DB.team[0].id, {partnerPobId: 'POB-RT-1'}),
        cl('CMS-RT-3', 'ZZ Zorawar Alpha', 'Varanasi', 'TM-RT-RM'), cl('CMS-RT-4', 'ZZ Zorawar Beta', 'Varanasi', 'TM-RT-RM')];
      cs.forEach(c => { initState('CMS', c); DB.clients.push(c); });
      await save('clients');
      DB.platformHoldings = (DB.platformHoldings || []).concat([
        {id: 'PFH-RT-1a', clientId: 'CMS-RT-1', schemeName: 'ZZ Flexi Cap Fund', invested: 400000, current: 500000, xirr: 12.5},
        {id: 'PFH-RT-1b', clientId: 'CMS-RT-1', schemeName: 'ZZ Liquid Fund', invested: 100000, current: 104000, xirr: 6.1},
        {id: 'PFH-RT-2a', clientId: 'CMS-RT-2', schemeName: 'ZZ Large Cap Fund', invested: 200000, current: 260000, xirr: 14.2},
        {id: 'PFH-RT-3a', clientId: 'CMS-RT-3', schemeName: 'ZZ Midcap Fund', invested: 50000, current: 61000},
        {id: 'PFH-RT-4a', clientId: 'CMS-RT-4', schemeName: 'ZZ Gilt Fund', invested: 70000, current: 72000}]);
      DB.platformSips = (DB.platformSips || []).concat([{id: 'PFS-RT-1', clientId: 'CMS-RT-1', schemeName: 'ZZ Flexi Cap Fund', monthlyAmount: 5000, amount: 5000, frequency: 'Monthly', sipDate: '5', startDate: '2025-01-05', status: 'Active'}]);
      await save('platformHoldings'); await save('platformSips');
      DB.clientGoals = (DB.clientGoals || []).concat([{id: 'GOL-RT-1', clientId: 'CMS-RT-1', name: 'ZZ Retirement', target: '5000000', targetDate: '2040-04-01', priority: 'High', createdAt: now}]);
      await save('clientGoals');
      DB.insPolicies = (DB.insPolicies || []).concat([{id: 'INS-RT-1', clientId: 'CMS-RT-1', insCompany: 'ZZ Life', insPlanName: 'ZZ Term Plan', insCategory: 'Life Insurance',
        insSumAssured: 10000000, insPremium: 15000, insPremiumFrequency: 'Yearly', status: 'Active', createdAt: now}]);
      await save('insPolicies');
      DB.leads.push({id: 'LMS-RT-1', firstName: 'ZZ Lead', lastName: 'Varanasione', mobile: '9876500991', branch: 'Varanasi', assignedTo: 'TM-RT-RM', createdAt: lastMonth + 'T10:00:00.000Z', partnerPobId: 'POB-RT-1'});
      initState('LMS', DB.leads[DB.leads.length - 1]); await save('leads');
      DB.businessEntries = (DB.businessEntries || []).concat([{id: 'DBT-RT-1', clientId: 'CMS-RT-1', product: 'Mutual Fund', transactionType: 'Lumpsum', amount: 75000, entryDate: lastMonth, assignedTo: 'TM-RT-RM', branch: 'Varanasi', createdAt: now},
        {id: 'DBT-RT-2', clientId: 'CMS-RT-2', product: 'Mutual Fund', transactionType: 'SIP', amount: 12000, entryDate: lastMonth, assignedTo: DB.team[0].id, branch: 'Mumbai', createdAt: now}]);
      await save('businessEntries');
      if(!(DB.config.branches || []).includes('Varanasi')) DB.config.branches = (DB.config.branches || []).concat(['Varanasi']);
      if(!DB.config.branches.includes('Mumbai')) DB.config.branches.push('Mumbai');
      await save('config');
      return {starters: RptTemplates.templates().filter(x => x.builtIn).map(x => x.name)};
    });
    if(r.starters.length !== 4) throw new Error(JSON.stringify(r));
    return '4 clients, an RM, a partner, leads and business; starters: ' + r.starters.join(', ');
  });

  t.section('the starter templates, asked for by name');

  await t.step('"Client Portfolio Report for ZZ Ravi Tempo": details, figures, holdings with a total, allocation, SIPs, goals, insurance', async () => {
    const r = await ask('Client Portfolio Report for ZZ Ravi Tempo');
    if(r.kind !== 'rpt' || !r.report) throw new Error(JSON.stringify(r).slice(0, 400));
    const s = k => r.report.sections.find(x => x.title === k) || {};
    const hold = s('Holdings'), kpis = s('At a glance'), prof = s('Client details');
    const bad = [];
    if(r.report.subject.id !== 'CMS-RT-1') bad.push('subject ' + JSON.stringify(r.report.subject));
    if(hold.total !== 2 || !/ZZ Flexi Cap Fund/.test(JSON.stringify(hold.rows))) bad.push('holdings ' + JSON.stringify(hold.rows));
    if(!hold.totals || !/6,04,000/.test(hold.totals.join(' '))) bad.push('holdings total ' + JSON.stringify(hold.totals));
    if(!(kpis.items || []).some(k => k.label === 'Invested' && /5,00,000/.test(k.value))) bad.push('kpis ' + JSON.stringify(kpis.items));
    if(!(prof.rows || []).some(([k, v]) => k === 'PAN' && /\*/.test(v) && !/ZZRTP1234/.test(v))) bad.push('PAN not masked ' + JSON.stringify(prof.rows));
    if(s('SIPs').total !== 1 || s('Goals').total !== 1 || s('Insurance').total !== 1) bad.push('sips/goals/insurance');
    if(!(s('Asset allocation').items || []).length) bad.push('no allocation');
    if(!/Download PDF/.test(r.html) || !/Edit template/.test(r.html)) bad.push('card actions');
    if(bad.length) throw new Error(bad.join(' | '));
    return '2 holdings (₹6,04,000), invested ₹5,00,000, PAN masked, 1 SIP / goal / policy';
  });

  await t.step('"same report for ZZ Sita Tempo" repeats the template for the other client', async () => {
    const r = await ask('same report for ZZ Sita Tempo');
    if(r.kind !== 'rpt' || r.report.subject.id !== 'CMS-RT-2' || r.report.name !== 'Client Portfolio Report') throw new Error(JSON.stringify(r).slice(0, 300));
    const hold = r.report.sections.find(x => x.title === 'Holdings');
    if(hold.total !== 1 || !/ZZ Large Cap Fund/.test(JSON.stringify(hold.rows))) throw new Error('holdings ' + JSON.stringify(hold.rows));
    return 'Client Portfolio Report — ZZ Sita Tempo, 1 holding';
  });

  await t.step('"Branch Business Report for Varanasi branch last month": the branch only, the period applied', async () => {
    const r = await ask('Branch Business Report for Varanasi branch last month');
    if(r.kind !== 'rpt') throw new Error(JSON.stringify(r).slice(0, 300));
    const top = r.report.sections.find(x => x.title === 'Top clients by AUM'), biz = r.report.sections.find(x => x.title === 'Business in the period');
    const names = JSON.stringify(top.rows);
    if(r.report.subject.kind !== 'branch' || !/varanasi/i.test(r.report.subject.label) || r.report.period !== 'last month') throw new Error(JSON.stringify(r.report.subject) + ' ' + r.report.period);
    if(!/ZZ Ravi Tempo/.test(names) || /ZZ Sita Tempo/.test(names)) throw new Error('clients ' + names);
    if(biz.total !== 1 || !/75,000/.test(JSON.stringify(biz.rows))) throw new Error('business ' + JSON.stringify(biz.rows));
    return 'Varanasi clients only; last month\'s business ₹75,000';
  });

  await t.step('"RM Performance Report for ZZ Meera Rmone" and "Partner Business Report for ZZ Pankaj Partnerone"', async () => {
    const a = await ask('RM Performance Report for ZZ Meera Rmone');
    const b = await ask('Partner Business Report for ZZ Pankaj Partnerone');
    const ac = a.report && a.report.sections.find(x => x.title === 'Clients'), bc = b.report && b.report.sections.find(x => x.title === 'Clients brought');
    if(a.kind !== 'rpt' || a.report.subject.id !== 'TM-RT-RM' || ac.total !== 3) throw new Error('RM: ' + JSON.stringify(a.report && a.report.subject) + ' ' + (ac && ac.total));
    if(b.kind !== 'rpt' || b.report.subject.id !== 'POB-RT-1' || bc.total !== 1 || !/ZZ Sita Tempo/.test(JSON.stringify(bc.rows))) throw new Error('partner: ' + JSON.stringify(b.report && b.report.subject) + ' ' + JSON.stringify(bc && bc.rows));
    const leads = b.report.sections.find(x => x.title === 'Leads');
    if(leads.total !== 1) throw new Error('partner leads ' + leads.total);
    return 'RM: 3 clients; partner: ZZ Sita Tempo and 1 lead';
  });

  t.section('which one, and for whom');

  await t.step('two clients answer to "Zorawar": RIA asks which, and a pick prepares it', async () => {
    const r = await ask('Client Portfolio Report for Zorawar');
    if(r.kind !== 'rpt-pick' || r.options.length !== 2) throw new Error(JSON.stringify(r).slice(0, 300));
    const p = await t.eval(async () => { const ti = ai.turns.length - 1; const k = ai.turns[ti].options.findIndex(o => /Beta/.test(o.label)); await RptTemplates.pick(ti, k);
      const last = ai.turns[ai.turns.length - 1]; return {kind: last.kind, subject: last.report && last.report.subject}; });
    if(p.kind !== 'rpt' || p.subject.id !== 'CMS-RT-4') throw new Error(JSON.stringify(p));
    return 'asked between ' + r.options.join(' / ') + '; picked Beta';
  });

  await t.step('no name: RIA asks for whom, and the name alone answers it', async () => {
    const r = await ask('Client Portfolio Report');
    if(r.kind !== 'rpt-ask' || !/For which client/.test(r.content)) throw new Error(JSON.stringify(r).slice(0, 300));
    const b = await ask('ZZ Ravi Tempo');
    if(b.kind !== 'rpt' || b.report.subject.id !== 'CMS-RT-1') throw new Error(JSON.stringify(b).slice(0, 300));
    return 'asked "' + r.content.slice(0, 50) + '…", then prepared for ZZ Ravi Tempo';
  });

  t.section('a RIA answer saved as a template');

  await t.step('"💾 Save as template" on an answer: the branch it named becomes {subject}; asked for Mumbai, it is asked again for Mumbai', async () => {
    const a = await ask('Varanasi branch ke clients date wise dikhao');
    const r = await t.eval(async () => {
      const ti = ai.turns.length - 1;
      const btn = !!document.querySelector('#aiTurns .rpt-save');
      RptTemplates.saveAnswer(ti);
      const q = document.getElementById('rt_q').value, kind = document.getElementById('rt_kind').value;
      document.getElementById('rt_name').value = 'ZZ Datewise Branch List';
      document.getElementById('rt_shared').checked = true;
      await RptTemplates.saveAnswerGo();
      const saved = (DB.reportTemplates || []).find(x => x.name === 'ZZ Datewise Branch List');
      const server = JSON.parse((await (await fetch('/api/storage/reportTemplates', {headers: apiHeaders()})).json()).value || '[]').find(x => x.name === 'ZZ Datewise Branch List');
      return {btn, q, kind, saved: saved && saved.question, server: !!server, shared: server && server.shared};
    });
    if(!r.btn || r.kind !== 'branch' || !/\{subject\}/.test(r.q) || /varanasi/i.test(r.q) || !r.server || !r.shared) throw new Error(JSON.stringify(r) + ' answer: ' + a.content.slice(0, 120));
    const b = await t.eval(async () => {
      const n = ai.turns.length;
      const el = document.getElementById('aiInput'); el.value = 'ZZ Datewise Branch List for Mumbai'; ai.draft = el.value;
      await aiSend();
      const users = ai.turns.slice(n).filter(x => x.role === 'user').map(x => x.content);
      const last = ai.turns[ai.turns.length - 1];
      return {users, last: String(last.content || '') + JSON.stringify(last.table || '')};
    });
    if(!b.users.some(u => /mumbai/i.test(u) && /date wise/i.test(u)) || !/mumbai/i.test(b.last)) throw new Error(JSON.stringify(b).slice(0, 500));
    return 'saved "' + r.q + '"; asked again as "' + b.users[b.users.length - 1] + '"';
  });

  t.section('an uploaded sample report');

  await t.step('an Excel sample: client details and a holdings table read, columns matched to BOSS fields, extra columns kept', async () => {
    const r = await t.eval(async () => {
      const bytes = xlsxBuild([{name: 'Statement', cols: ['Portfolio Statement', ''], rows: [['Investor Name', 'Sample Person'], ['PAN', 'ABCDE0000Z'], ['', ''],
        ['Holdings', ''], ['Fund Name', 'Amount Invested', 'Market Value', 'Absolute Return', 'Folio Remarks'], ['Sample Fund', '1000', '1100', '10%', 'x']]}]);
      const f = new File([bytes], 'Sample Portfolio Statement.xlsx');
      const got = await RptTemplates.readSample(f);
      return {kind: got.kind, title: got.title, sections: got.sections.map(s => ({type: s.type, source: s.source, fields: s.fields, labels: s.labels, extra: (s.extra || []).map(x => x.label), title: s.title}))};
    });
    const hold = r.sections.find(s => s.source === 'holdings'), prof = r.sections.find(s => s.source === 'profile');
    if(r.kind !== 'client' || !hold || !prof) throw new Error(JSON.stringify(r));
    if(hold.fields.join() !== 'scheme,invested,current,gainPct' || hold.labels.current !== 'Market Value' || hold.extra.join() !== 'Folio Remarks') throw new Error('holdings ' + JSON.stringify(hold));
    if(prof.fields.indexOf('name') < 0 || prof.fields.indexOf('pan') < 0) throw new Error('details ' + JSON.stringify(prof));
    return 'client template: details (name, PAN) and holdings (Fund Name→scheme, Amount Invested→invested, Market Value→current, Absolute Return→return %), "Folio Remarks" kept blank';
  });

  await t.step('the sample saved from the editor and asked for by name: the sample\'s headings, filled for the client named', async () => {
    const r = await t.eval(async () => {
      const csv = 'Client Wise SIP Book\nScheme Name,SIP Amount,Frequency,Start Date\nX Fund,1000,Monthly,2025-01-01\n';
      const got = await RptTemplates.readSample(new File([csv], 'SIP Book.csv'));
      RptTemplates._ui.draft = {id: uid('RPT'), name: 'ZZ SIP Book Sample', kind: 'client', mode: 'sections', sections: got.sections, triggers: ['zz sip statement'], shared: false, origin: {type: 'upload', file: 'SIP Book.csv'}};
      RptTemplates.openEditor(null);
      const editor = !!document.getElementById('rtEditor');
      RptTemplates.preview();
      const preview = (document.getElementById('rt_preview') || {}).innerText || '';
      await RptTemplates.saveDraft();
      return {editor, preview: preview.slice(0, 200), sections: got.sections.map(s => s.source + ':' + s.fields.join('/')), saved: (DB.reportTemplates || []).some(x => x.name === 'ZZ SIP Book Sample')};
    });
    if(!r.editor || !r.saved || r.sections.join() !== 'sips:scheme/amount/frequency/start') throw new Error(JSON.stringify(r));
    const a = await ask('zz sip statement for ZZ Ravi Tempo');
    const tb = a.report && a.report.sections[0];
    if(a.kind !== 'rpt' || !tb || tb.cols.join() !== 'Scheme Name,SIP Amount,Frequency,Start Date' || tb.total !== 1 || !/ZZ Flexi Cap Fund/.test(JSON.stringify(tb.rows))) throw new Error(JSON.stringify(a.report || a).slice(0, 400));
    return 'saved; "zz sip statement for ZZ Ravi Tempo" → ' + tb.cols.join(' | ') + ' with the client\'s SIP';
  });

  await t.step('a Word (.docx) and a PDF sample are read the same way', async () => {
    const r = await t.eval(async () => {
      const cellX = v => '<w:tc><w:p><w:r><w:t>' + v + '</w:t></w:r></w:p></w:tc>';
      const xml = '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
        + '<w:p><w:r><w:t>Insurance Summary</w:t></w:r></w:p>'
        + '<w:tbl><w:tr>' + ['Insurer', 'Plan Name', 'Sum Assured', 'Premium Amount'].map(cellX).join('') + '</w:tr><w:tr>' + ['A', 'B', '1', '2'].map(cellX).join('') + '</w:tr></w:tbl>'
        + '</w:body></w:document>';
      const docx = await RptTemplates.readSample(new File([zipStore([{name: 'word/document.xml', data: xml}])], 'Insurance Summary.docx'));
      const raw = pdfRender([{t: 'band', text: 'Branch Business'}, {t: 'table', cols: [{label: 'Client Name'}, {label: 'RM Name'}, {label: 'AUM'}, {label: 'Monthly SIP'}], rows: [['A', 'B', '1', '2']]}], {title: 'Branch Business'});
      const bytes = new Uint8Array(raw.length); for(let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i) & 0xFF;
      let pdf; try { pdf = await RptTemplates.readSample(new File([bytes], 'Branch Business.pdf')); } catch(e){ pdf = {error: String(e && e.message || e)}; }
      const pick = got => got.error ? got : got.sections.map(x => x.source + ':' + x.fields.join('/') + (x.title ? ' [' + x.title + ']' : ''));
      return {docx: pick(docx), pdf: pick(pdf)};
    });
    if(JSON.stringify(r.docx) !== JSON.stringify(['insurance:company/plan/sumAssured/premium [Insurance Summary]'])) throw new Error('docx ' + JSON.stringify(r.docx));
    if(!Array.isArray(r.pdf) || !r.pdf.some(x => /^clients:name\/rm\/aum\/sip/.test(x))) throw new Error('pdf ' + JSON.stringify(r.pdf));
    return 'docx → ' + r.docx[0] + '; pdf → ' + r.pdf.join(', ');
  });

  t.section('downloads, the data RIA uses, the menu');

  await t.step('the report downloads as PDF, Excel (a sheet per table) and CSV', async () => {
    const r = await t.eval(async () => {
      const el = document.getElementById('aiInput'); el.value = 'Client Portfolio Report for ZZ Ravi Tempo'; ai.draft = el.value; await aiSend();
      const ti = ai.turns.length - 1, got = [];
      const keepD = window.aiDownload, keepP = window.downloadPdf;
      window.aiDownload = (bytes, name) => got.push({name, size: bytes.length || bytes.byteLength}); window.downloadPdf = (blocks, name) => got.push({name, blocks: blocks.length});
      try { return {pdf: RptTemplates.download(ti, 'pdf'), xlsx: RptTemplates.download(ti, 'xlsx'), csv: RptTemplates.download(ti, 'csv'), got}; }
      finally { window.aiDownload = keepD; window.downloadPdf = keepP; }
    });
    if(!/\.pdf$/.test(r.pdf.filename) || r.pdf.blocks < 6 || !/\.xlsx$/.test(r.xlsx.filename) || r.xlsx.sheets < 5 || !/\.csv$/.test(r.csv.filename) || r.got.length !== 3) throw new Error(JSON.stringify(r));
    return r.pdf.blocks + ' PDF blocks, ' + r.xlsx.sheets + ' Excel sheets, ' + r.csv.sections + ' CSV sections';
  });

  await t.step('"which data does RIA AI use?" opens the Data tab: every source and its fields; the RIA menu has the templates', async () => {
    const a = await ask('which data is provided to RIA AI?');
    const r = await t.eval(async () => {
      const txt = (document.getElementById('rtManager') || {}).textContent || '';   // headings are upper-cased by CSS only
      const o = document.getElementById('overlay'), p = document.querySelector('.ai-panel');
      const above = Number(getComputedStyle(o).zIndex) > Number(getComputedStyle(p).zIndex);
      closeModal();
      await new Promise(z => setTimeout(z, 0));                 // the overlay is put back by an observer, a tick later
      const back = !o.classList.contains('rpt-top');
      const menu = RIA_MENU.find(c => c.id === 'reports').subs.map(s => s[1] || s[0]);
      return {txt: txt.slice(0, 2000), menu, above, back};
    });
    for(const w of ['Client profile', 'Holdings (schemes)', 'SIPs', 'Insurance policies', 'Business entries', 'Current Value', 'XIRR %'])
      if(r.txt.indexOf(w) < 0) throw new Error('Data tab lacks ' + w + ': ' + JSON.stringify(r.txt.slice(0, 400)));
    if(!r.above || !r.back) throw new Error('the template dialog is not above the RIA panel, or the overlay did not go back: ' + JSON.stringify({above: r.above, back: r.back}));
    if(!r.menu.includes('My Report Templates') || !r.menu.includes('Upload a Sample Report as Template') || !r.menu.includes('Data RIA AI Uses')) throw new Error(JSON.stringify(r.menu));
    return 'Data tab: ' + Object.keys(await t.eval(() => RptTemplates.SOURCES)).length + ' sources; menu: templates, upload, data';
  });

  t.section('scope');

  await t.step('a restricted RM prepares a shared template with only what they may see', async () => {
    const r = await t.eval(() => {
      const was = currentUser; currentUser = 'TM-RT-RM';
      try {
        const sita = RptTemplates.findSubjects('client', 'ZZ Sita Tempo').map(s => s.id);
        const tpl = RptTemplates.byId('RT-START-BRANCH');
        const rep = RptTemplates.buildReport(tpl, {kind: 'book', id: '', label: ''}, null);
        const top = rep.sections.find(s => s.title === 'Top clients by AUM');
        return {sita, top: JSON.stringify(top.rows), shared: RptTemplates.templates().some(x => x.name === 'ZZ Datewise Branch List'), own: RptTemplates.templates().some(x => x.name === 'ZZ SIP Book Sample')};
      } finally { currentUser = was; }
    });
    if(r.sita.length) throw new Error('the RM found a client outside their scope: ' + r.sita);
    if(/ZZ Sita Tempo/.test(r.top) || !/ZZ Ravi Tempo/.test(r.top)) throw new Error('the RM\'s report reached beyond their scope: ' + r.top);
    if(!r.shared || r.own) throw new Error('shared ' + r.shared + ', another person\'s unshared template visible ' + r.own);
    return 'ZZ Sita Tempo not found for the RM; their report lists their own clients; the shared template is theirs to use, the private one is not';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
