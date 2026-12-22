/* CMS → RMS CONVERSION PENDING REPORT, ANALYTICS (14-12-2026). Synthetic data only (ZZ names).

     setup. eight ZZ clients in two ZZ branches: pending at different CMS stages and categories, one
        converted, one on the insurance-only route, one deleted (those three are not pending);
     1. the report on the Analytics page: total, branch-wise, category-wise and the branch × category
        matrix count exactly the pending clients, with row and column totals;
     2. filters: CMS stage, category, RMS review, days pending, search; clearing them restores the counts;
     3. drill-down: a matrix cell, a branch bar and the total each open their clients; a name opens the client;
     4. export: the matrix, the clients and the filters, logged in the audit;
     5. scope: an RM who sees only their own clients counts only those;
     6. speed: the report is its own Analytics view, not computed while the charts are shown, and it reads
        the RMS reviews once per draw, not once per client;
     7. Completed: conversions counted team-wise per day (converted by / RM / branch), with tiles, period
        buttons, filters, drill-down and export;
     8. nothing went wrong on the page. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('setup: eight ZZ clients — five pending, one converted, one insurance-only, one deleted', async () => {
    const r = await t.eval(async ()=>{
      const F = RECORD_STATE_FIELD.CMS, now = new Date().toISOString();
      const ago = d => { const x = new Date(); x.setDate(x.getDate() - d); return x.toISOString().slice(0, 10); };
      const mk = (name, branch, cat, state, days, extra) => Object.assign({id: uid('CMS'), cmsName: name, mobile: '98' + String(Math.random()).slice(2, 10),
        branch, clientCategory: cat, [F]: state, dateOfOnboarding: ago(days), rmName: DB.team[0].id, createdAt: now}, extra || {});
      const list = [
        mk('ZZ Conv North A1', 'ZZ North', 'A', 'readyForRMS', 10),
        mk('ZZ Conv North A2', 'ZZ North', 'A', 'kycStage', 120),
        mk('ZZ Conv North B1', 'ZZ North', 'B', 'mandateStatus', 45),
        mk('ZZ Conv South B1', 'ZZ South', 'B', 'readyForRMS', 200),
        mk('ZZ Conv South None', 'ZZ South', '', 'cifStage', 5),
        mk('ZZ Conv South Done', 'ZZ South', 'A', 'convertedToRMS', 300),
        mk('ZZ Conv South Ins', 'ZZ South', 'A', 'insurancePending', 30),
        mk('ZZ Conv North Gone', 'ZZ North', 'A', 'kycStage', 30, {deletedAt: now}),
      ];
      DB.clients.push(...list); await save('clients');
      DB.reviews = DB.reviews || [];
      DB.reviews.push({id: uid('REV'), clientId: list[1].id, meetingDate: ago(-5), createdAt: now, type: 'Portfolio Review'});
      await save('reviews');
      window._rcF = null; window._zzRc = list.map(c=>c.id);
      return list.length;
    });
    return r + ' clients';
  });

  await t.step('1. Analytics shows total, branch-wise, category-wise and the branch × category matrix', async () => {
    const r = await t.eval(async ()=>{
      window._anSrc = 'rmsconv'; window._rcTab = 'pending'; navigate('analytics'); await new Promise(z=>setTimeout(z, 500));
      const sec = document.getElementById('anConv');
      const mine = rcPendingAll().filter(x=>/^ZZ (North|South)$/.test(x.branch));
      const cell = (b, c) => { const tr = document.querySelector('#rcMatrix tr[data-rc-row="' + b + '"]'); if(!tr) return null;
        const td = c ? tr.querySelector('td[data-rc-cat="' + c + '"]') : tr.lastElementChild; return td ? td.textContent.trim() : null; };
      const bar = (dim, k) => { const tr = sec.querySelector('tr[data-rc-' + dim + '="' + k + '"]'); return tr ? tr.querySelector('.rc-n').textContent.trim() : null; };
      const foot = [...document.querySelectorAll('#rcMatrix tfoot td')].map(td=>td.textContent.trim());
      return {has: !!sec, title: sec && /CMS → RMS Conversion Pending/.test(sec.textContent), jump: !!document.getElementById('anConvBtn') && !!document.getElementById('rcTabDone'),
        names: mine.map(x=>x.name).sort(), total: document.getElementById('rcTotal').textContent.trim(), all: rcPendingAll().length,
        nA: cell('ZZ North', 'A'), nB: cell('ZZ North', 'B'), nT: cell('ZZ North'), sB: cell('ZZ South', 'B'), sNone: cell('ZZ South', 'Not set'), sA: cell('ZZ South', 'A'), sT: cell('ZZ South'),
        barN: bar('branch', 'ZZ North'), barS: bar('branch', 'ZZ South'), footTotal: foot[foot.length - 1], heads: [...document.querySelectorAll('#rcMatrix thead th')].map(th=>th.textContent)};
    });
    if(!r.has || !r.title || !r.jump) throw new Error('no report section: ' + JSON.stringify(r));
    const want = ['ZZ Conv North A1', 'ZZ Conv North A2', 'ZZ Conv North B1', 'ZZ Conv South B1', 'ZZ Conv South None'];
    if(r.names.join() !== want.join()) throw new Error('pending clients: ' + r.names);
    if(r.nA !== '2' || r.nB !== '1' || r.nT !== '3' || r.sB !== '1' || r.sNone !== '1' || r.sA !== '0' || r.sT !== '2')
      throw new Error('matrix: ' + JSON.stringify(r));
    if(r.barN !== '3' || r.barS !== '2') throw new Error('branch-wise: ' + r.barN + ' / ' + r.barS);
    if(r.total !== String(r.all) || r.footTotal !== String(r.all)) throw new Error('total ' + r.total + ' / foot ' + r.footTotal + ' / pending ' + r.all);
    if(r.heads.indexOf('Not set') < 0 || r.heads[r.heads.length - 1] !== 'Total') throw new Error('columns: ' + r.heads);
    return 'ZZ North 3 (A 2, B 1), ZZ South 2 (B 1, not set 1); converted, insurance-only and deleted left out; total ' + r.all;
  });

  await t.step('2. filters narrow every count; clearing them restores it', async () => {
    const r = await t.eval(async ()=>{
      const zz = () => rcFiltered().filter(x=>/^ZZ (North|South)$/.test(x.branch)).map(x=>x.name).sort().join('|');
      const out = {};
      const pick = async (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('change')); await new Promise(z=>setTimeout(z, 150)); };
      await pick('rcStage', 'readyForRMS'); out.stage = zz(); out.stageSel = document.getElementById('rcStage').value;
      await pick('rcStage', ''); await pick('rcCat', 'B'); out.cat = zz();
      await pick('rcCat', ''); await pick('rcRms', 'yes'); out.rms = zz();
      await pick('rcRms', ''); await pick('rcAge', '90+'); out.age = zz();
      await pick('rcAge', ''); await pick('rcBranch', 'ZZ South'); out.branch = zz(); out.totalShown = document.getElementById('rcTotal').textContent.trim();
      out.otherRows = [...document.querySelectorAll('#rcMatrix tbody tr')].map(tr=>tr.dataset.rcRow);
      await pick('rcQ', 'south none'); out.q = zz();
      const btn = [...document.querySelectorAll('#anConv button')].find(b=>/Clear filters/.test(b.textContent)); out.clearBtn = !!btn;
      btn.click(); await new Promise(z=>setTimeout(z, 150)); out.cleared = zz(); out.state = Object.values(rcState()).filter(Boolean).length;
      return out;
    });
    const j = a => a.join('|');
    if(r.stage !== j(['ZZ Conv North A1', 'ZZ Conv South B1'])) throw new Error('stage: ' + r.stage);
    if(r.cat !== j(['ZZ Conv North B1', 'ZZ Conv South B1'])) throw new Error('category: ' + r.cat);
    if(r.rms !== 'ZZ Conv North A2') throw new Error('RMS review: ' + r.rms);
    if(r.age !== j(['ZZ Conv North A2', 'ZZ Conv South B1'])) throw new Error('over 90 days: ' + r.age);
    if(r.branch !== j(['ZZ Conv South B1', 'ZZ Conv South None']) || r.totalShown !== '2' || r.otherRows.join() !== 'ZZ South') throw new Error('branch: ' + JSON.stringify(r));
    if(r.q !== 'ZZ Conv South None') throw new Error('search: ' + r.q);
    if(!r.clearBtn || r.state || r.cleared.split('|').length !== 5) throw new Error('clear: ' + JSON.stringify(r));
    return 'stage, category, RMS review, days pending, branch and search each narrow it; cleared back to 5';
  });

  await t.step('3. drill-down: a matrix cell, a branch bar and the total open their clients; a name opens the client', async () => {
    const r = await t.eval(async ()=>{
      window._anSrc = 'rmsconv'; window._rcTab = 'pending'; navigate('analytics'); await new Promise(z=>setTimeout(z, 300));
      const names = () => [...document.querySelectorAll('#rcDrillTable tbody tr')].map(tr=>tr.querySelector('td b').textContent);
      const out = {};
      document.querySelector('#rcMatrix tr[data-rc-row="ZZ North"] td[data-rc-cat="A"] a').click(); await new Promise(z=>setTimeout(z, 150));
      out.cell = names(); out.title = document.querySelector('.modal-head h3').textContent;
      out.cols = [...document.querySelectorAll('#rcDrillTable thead th')].map(th=>th.textContent);
      out.flag = !!document.querySelector('#rcDrillTable tr[data-rc-client] .badge.info');
      closeModal();
      document.querySelector('#anConv tr[data-rc-branch="ZZ South"]').click(); await new Promise(z=>setTimeout(z, 150));
      out.bar = names().sort(); closeModal();
      document.querySelector('#anConv tr[data-rc-cat="Not set"]').click(); await new Promise(z=>setTimeout(z, 150));
      out.catBar = names().filter(n=>/^ZZ /.test(n)); closeModal();
      document.querySelector('.rc-tile').click(); await new Promise(z=>setTimeout(z, 150));
      out.all = document.querySelectorAll('#rcDrillTable tbody tr').length; out.pending = rcPendingAll().length;
      const link = [...document.querySelectorAll('#rcDrillTable tbody tr')].find(tr=>/ZZ Conv North B1/.test(tr.textContent)).querySelector('a');
      const id = link.closest('tr').dataset.rcClient; link.click(); await new Promise(z=>setTimeout(z, 300));
      out.opened = !!document.querySelector('.prof-tabs');
      out.openedName = /ZZ Conv North B1/.test(document.body.textContent); out.modalGone = !document.getElementById('overlay').classList.contains('show');
      return out;
    });
    if(r.cell.join() !== 'ZZ Conv North A2,ZZ Conv North A1') throw new Error('cell (longest pending first): ' + r.cell);
    if(!/ZZ North/.test(r.title) || !/Category A/.test(r.title)) throw new Error('title: ' + r.title);
    if(['Client', 'Branch', 'Category', 'RM', 'CMS Stage', 'Days Pending'].some(c=>r.cols.indexOf(c) < 0)) throw new Error('columns: ' + r.cols);
    if(!r.flag) throw new Error('the client with an RMS review is not marked');
    if(r.bar.join() !== 'ZZ Conv South B1,ZZ Conv South None') throw new Error('branch bar: ' + r.bar);
    if(r.catBar.join() !== 'ZZ Conv South None') throw new Error('category bar: ' + r.catBar);
    if(r.all !== r.pending) throw new Error('total opens ' + r.all + ' of ' + r.pending);
    if(!r.opened || !r.openedName || !r.modalGone) throw new Error('the name did not open the client: ' + JSON.stringify(r));
    return 'cell 2 (longest pending first), branch 2, category 1, total ' + r.all + '; name opens the client';
  });

  await t.step('4. export: the matrix, the clients and the filters; logged', async () => {
    const r = await t.eval(async ()=>{
      const got = []; const orig = window.downloadXlsx;
      window.downloadXlsx = (sheets, name) => got.push({sheets, name});
      try{
        window._rcF = null; rcSet('branch', 'ZZ North'); rcExport();
        rcDrill('ZZ North', 'A'); rcExport(true); closeModal();
      } finally { window.downloadXlsx = orig; window._rcF = null; render(); }
      await new Promise(z=>setTimeout(z, 300));
      const full = got[0], drill = got[1];
      const m = full.sheets.find(s=>s.name === 'Branch x Category').rows;
      const audit = await sget('auditLog', []);
      return {names: got.map(g=>g.name), sheets: full.sheets.map(s=>s.name), matrix: m, clients: full.sheets.find(s=>s.name === 'Pending Clients').rows.length - 1,
        drill: drill.sheets[0].rows.slice(1).map(x=>x[0]).sort(), logged: (audit || []).some(a=>a.action === 'Report Exported' && a.module === 'Analytics')};
    });
    if(!/^CMS_RMS_Conversion_Pending_\d{4}-\d\d-\d\d\.xlsx$/.test(r.names[0])) throw new Error('file: ' + r.names[0]);
    if(r.sheets.join() !== 'Branch x Category,Pending Clients,Filters') throw new Error('sheets: ' + r.sheets);
    const row = r.matrix.find(x=>x[0] === 'ZZ North');
    if(!row || row[row.length - 1] !== 3 || r.clients !== 3) throw new Error('matrix / clients: ' + JSON.stringify(r.matrix) + ' ' + r.clients);
    if(r.drill.join() !== 'ZZ Conv North A1,ZZ Conv North A2') throw new Error('drill export: ' + r.drill);
    if(!r.logged) throw new Error('the export was not logged');
    return 'three sheets; ZZ North 3; the drill-down exports its own 2; logged';
  });

  await t.step('5. an RM who sees only their own clients counts only those', async () => {
    const who = await t.eval(async ()=>{
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE);
      const now = new Date().toISOString();
      const m = {id: uid('USR'), name: 'ZZ Conv Rm', email: 'zz.conv.rm@finowise.test', role, status: 'Active', designation: 'RM', department: 'Sales', team: 'Sales',
        parentUserId: DB.team[0].id, branch: 'ZZ North', scope: 'own', perms: {CMS: {view: 1}},
        employeeId: nextEmployeeId(), joinedAt: now, createdAt: now, documents: [], notes: []};
      DB.team.push(m); await save('team');
      ['ZZ Conv North A1', 'ZZ Conv South B1', 'ZZ Conv South Done'].forEach(n=>{ DB.clients.find(c=>c.cmsName === n).rmName = m.id; });
      await save('clients');
      const r = await syncMemberAccount(m, {}); return {email: m.email, password: r.password};
    });
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    p.on('dialog', d=>d.accept().catch(()=>{}));
    await p.goto(t.url('/login'), {waitUntil: 'domcontentloaded'});
    await p.fill('#email', who.email); await p.fill('#password', who.password);
    await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
    if(new URL(p.url()).pathname === '/set-password'){
      await p.fill('#password', 'Chosen#Pass1'); await p.fill('#confirm', 'Chosen#Pass1');
      await Promise.all([p.waitForNavigation({waitUntil: 'domcontentloaded'}), p.click('button[type=submit]')]);
    }
    await p.waitForTimeout(3000);
    const r = await p.evaluate(async ()=>{
      window._anSrc = 'rmsconv'; window._rcTab = 'pending'; navigate('analytics'); await new Promise(z=>setTimeout(z, 500));
      return {names: rcPendingAll().map(x=>x.name).sort(), total: (document.getElementById('rcTotal') || {}).textContent};
    });
    await ctx.close();
    if(r.names.join() !== 'ZZ Conv North A1,ZZ Conv South B1') throw new Error('the RM counts: ' + r.names);
    if(String(r.total).trim() !== '2') throw new Error('total shown: ' + r.total);
    return 'own scope: 2 pending of their own (their converted client not counted)';
  });

  await t.step('6. speed: drawn only as its own view; reviews read once per draw, not once per client', async () => {
    const r = await t.eval(async ()=>{
      const orig = {pend: window.rcPendingAll, done: window.rcDoneAll, rv: window.rmsOpenReviewsOf};
      const calls = {pend: 0, done: 0, rv: 0};
      window.rcPendingAll = function(){ calls.pend++; return orig.pend.apply(this, arguments); };
      window.rcDoneAll = function(){ calls.done++; return orig.done.apply(this, arguments); };
      window.rmsOpenReviewsOf = function(){ calls.rv++; return orig.rv.apply(this, arguments); };
      try{
        window._anSrc = 'clients'; navigate('analytics'); await new Promise(z=>setTimeout(z, 300));
        const onCharts = {pend: calls.pend, done: calls.done, conv: !!document.getElementById('anConv'), btn: !!document.getElementById('anConvBtn')};
        calls.rv = 0;
        window._anSrc = 'rmsconv'; window._rcTab = 'pending'; render(); await new Promise(z=>setTimeout(z, 300));
        const onView = {pend: calls.pend, done: calls.done, rv: calls.rv, charts: !!document.getElementById('anSignals')};
        return {onCharts, onView};
      } finally { window.rcPendingAll = orig.pend; window.rcDoneAll = orig.done; window.rmsOpenReviewsOf = orig.rv; }
    });
    if(r.onCharts.pend || r.onCharts.done || r.onCharts.conv) throw new Error('computed on the charts view: ' + JSON.stringify(r));
    if(!r.onCharts.btn) throw new Error('no CMS → RMS Conversion button');
    if(!r.onView.pend || r.onView.done || r.onView.charts) throw new Error('the view: ' + JSON.stringify(r.onView));
    if(r.onView.rv) throw new Error('RMS reviews searched per client: ' + r.onView.rv + ' calls');
    return 'charts view computes none of it; the Pending tab computes only itself and reads reviews once';
  });

  await t.step('7. Completed: team-wise daily report of conversions, with tiles, filters, drill-down and export', async () => {
    const r = await t.eval(async ()=>{
      const F = RECORD_STATE_FIELD.CMS, now = new Date();
      const day = n => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
      const a = DB.team[0].id;
      const b = DB.team.find(m=>m.name === 'ZZ Conv Rm').id;
      const mk = (name, n, by, branch, cat) => ({id: uid('CMS'), cmsName: name, mobile: '97' + String(Math.random()).slice(2, 10), branch, clientCategory: cat, [F]: 'convertedToRMS',
        dateOfOnboarding: day(n + 20), rmName: a, createdAt: now.toISOString(),
        blueprintHistory: [{state: 'readyForRMS', at: day(n + 1) + 'T05:00:00.000Z', by}, {state: 'convertedToRMS', at: day(n) + 'T06:30:00.000Z', by}]});
      const list = [mk('ZZ Done T1', 0, a, 'ZZ North', 'A'), mk('ZZ Done T2', 0, b, 'ZZ North', 'B'), mk('ZZ Done T3', 0, b, 'ZZ South', 'A'),
        mk('ZZ Done Y1', 1, a, 'ZZ South', 'B'), mk('ZZ Done S1', 1, SYSTEM_BY, 'ZZ North', 'A'), mk('ZZ Done Old', 70, a, 'ZZ North', 'A')];
      DB.clients.push(...list); await save('clients');
      window._rcD = null; window._anSrc = 'rmsconv'; window._rcTab = 'done'; navigate('analytics'); await new Promise(z=>setTimeout(z, 400));
      const zz = () => rcDoneAll().rows.filter(x=>/^ZZ Done/.test(x.name)).filter(x=>rcDoneMatch(x)).map(x=>x.name).sort().join('|');
      const out = {tab: !!document.getElementById('rcDone'), sel: document.getElementById('rcTabDone').getAttribute('aria-selected')};
      const td = (d, w) => { const tr = document.querySelector('#rcDaily tr[data-rc-day="' + d + '"]'); if(!tr) return null; const c = w ? tr.querySelector('td[data-rc-who="' + w + '"]') : tr.lastElementChild; return c ? c.textContent.trim() : null; };
      const aName = DB.team[0].name;
      out.period = zz(); out.heads = [...document.querySelectorAll('#rcDaily thead th')].map(x=>x.textContent);
      out.todayA = td(day(0), aName); out.todayB = td(day(0), 'ZZ Conv Rm'); out.todayT = td(day(0)); out.ySys = td(day(1), 'System / import');
      out.rowsDays = [...document.querySelectorAll('#rcDaily tbody tr')].length;
      out.firstDay = (document.querySelector('#rcDaily tbody tr') || {dataset: {}}).dataset.rcDay;
      out.tiles = [...document.querySelectorAll('#rcDone .rc-tile .rc-tv')].map(x=>x.textContent.trim());
      const pick = async (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('change')); await new Promise(z=>setTimeout(z, 150)); };
      await pick('rcdGroup', 'branch'); out.byBranch = td(day(0), 'ZZ North');
      await pick('rcdGroup', 'by'); await pick('rcdWho', b); out.who = zz();
      await pick('rcdWho', ''); await pick('rcdCat', 'B'); out.cat = zz();
      await pick('rcdCat', ''); rcDonePeriod('yesterday'); await new Promise(z=>setTimeout(z, 150)); out.yest = zz();
      rcDonePeriod('month'); await new Promise(z=>setTimeout(z, 150));
      document.querySelector('#rcDaily tr[data-rc-day="' + day(0) + '"] td[data-rc-who="ZZ Conv Rm"] a').click(); await new Promise(z=>setTimeout(z, 150));
      out.drill = [...document.querySelectorAll('#rcDoneTable tbody tr')].map(tr=>tr.querySelector('td b').textContent).sort();
      out.drillCols = [...document.querySelectorAll('#rcDoneTable thead th')].map(x=>x.textContent);
      const got = []; const orig = window.downloadXlsx; window.downloadXlsx = (sh, name) => got.push({sh, name});
      try{ rcDoneExport(true); closeModal(); rcDoneExport(); } finally { window.downloadXlsx = orig; }
      out.exp = got.map(g=>g.name + ':' + g.sh.map(x=>x.name).join('/'));
      out.expDrill = got[0].sh[0].rows.slice(1).map(x=>x[0]).sort();
      out.old = rcDoneAll().rows.some(x=>x.name === 'ZZ Done Old');
      rcSetTab('pending'); await new Promise(z=>setTimeout(z, 150)); out.back = !!document.getElementById('rcPending') && !document.getElementById('rcDone');
      out.aName = aName;
      return out;
    });
    if(!r.tab || r.sel !== 'true') throw new Error('no Completed tab: ' + JSON.stringify(r));
    const monthStart = new Date().getDate() === 1;
    const want = (monthStart ? ['ZZ Done T1', 'ZZ Done T2', 'ZZ Done T3'] : ['ZZ Done S1', 'ZZ Done T1', 'ZZ Done T2', 'ZZ Done T3', 'ZZ Done Y1']).join('|');
    if(r.period !== want) throw new Error('this month: ' + r.period);
    if(r.todayA !== '1' || r.todayB !== '2' || r.todayT !== '3') throw new Error('today by person: ' + JSON.stringify(r));
    if(!monthStart && r.ySys !== '1') throw new Error('system conversion: ' + r.ySys);
    if(r.heads[0] !== 'Date' || r.heads[r.heads.length - 1] !== 'Total' || r.heads.indexOf('ZZ Conv Rm') < 0) throw new Error('columns: ' + r.heads);
    if(r.firstDay !== (()=>{ const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })()) throw new Error('latest day first: ' + r.firstDay);
    if(r.rowsDays !== new Date().getDate()) throw new Error('every day of the month: ' + r.rowsDays);
    if(r.byBranch !== '2') throw new Error('by branch: ' + r.byBranch);
    if(r.who !== 'ZZ Done T2|ZZ Done T3') throw new Error('converted by: ' + r.who);
    if(r.cat !== (monthStart ? 'ZZ Done T2' : 'ZZ Done T2|ZZ Done Y1')) throw new Error('category: ' + r.cat);
    if(r.yest !== 'ZZ Done S1|ZZ Done Y1') throw new Error('yesterday: ' + r.yest);
    if(r.drill.join() !== 'ZZ Done T2,ZZ Done T3') throw new Error('drill: ' + r.drill);
    if(['Converted by', 'Converted on', 'Days to convert'].some(c=>r.drillCols.indexOf(c) < 0)) throw new Error('drill columns: ' + r.drillCols);
    if(r.expDrill.join() !== 'ZZ Done T2,ZZ Done T3' || !/^CMS_RMS_Conversions_Completed_.*Daily Report\/Converted Clients\/Filters$/.test(r.exp[1])) throw new Error('export: ' + JSON.stringify(r.exp));
    if(!r.old) throw new Error('an older conversion is missing');
    if(!r.back) throw new Error('back to Pending');
    return 'today ' + r.todayT + ' (' + r.aName + ' 1, ZZ Conv Rm 2); every day of the month listed; by branch / converted by / category / yesterday; drill and export';
  });

  await t.step('8. nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'no page errors'; });
});
