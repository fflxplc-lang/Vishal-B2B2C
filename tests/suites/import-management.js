/* IMPORT MANAGEMENT (26-11-2026).
   Setup › Import Management: every import listed as a definition and switchable; a module import
   saved as a versioned configuration (mapping, mandatory fields, rules, duplicates, update rule,
   roles, status) that a file is recognised by; one import history with details, error report,
   reprocessing and deletion through the import's own undo. Synthetic data only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.eval(async ()=>{
    window.confirm = () => true; window._alerts = []; window.alert = m => window._alerts.push(String(m));
    window._dl = []; window.downloadXlsx = (sheets, name) => window._dl.push({name, sheets});
    window._zzBook = (rows, name) => new File([xlsxWrite([{name: 'Sheet1', rows}])], name || 'zz.xlsx');
    /* the lead fields this firm's registry has: the identity field, an e-mail, a mobile, and one more text field */
    const F = mapImpFields('leads');
    const id = mapImpIdentity('leads');
    const pick = re => (F.find(f=>re.test(f.k) && f.k !== id && !f.req) || F.find(f=>re.test(f.k) && f.k !== id) || {}).k;
    const em = pick(/email/i), mo = pick(/mobile|phone/i);
    const other = (F.find(f=>![id, em, mo].includes(f.k) && !f.req && (f.t === 'text' || !f.t) && !/email|mobile|phone|date|pan/i.test(f.k)) || {}).k;
    window._zzF = {id, em, mo, other};
  });

  await t.step('Setup › Import Management lists every import and every built-in reader, with status', async () => {
    const r = await t.eval(async ()=>{
      window._imTab = 'imports'; navigate('settings', 'importmgmt'); await new Promise(z=>setTimeout(z, 250));
      return {page: !!document.getElementById('imPage'), tabs: [...document.querySelectorAll('[data-imtab]')].map(x=>x.textContent.trim()),
        doors: [...document.querySelectorAll('#imDoors tr[data-door]')].map(x=>x.dataset.door),
        readers: [...document.querySelectorAll('#imReaders tr[data-reader]')].map(x=>x.dataset.reader),
        menu: [...document.querySelectorAll('*')].some(e=>e.children.length === 0 && /Import Management/.test(e.textContent)), F: window._zzF};
    });
    if(!r.page || r.tabs.join('|') !== 'All imports|Configurations|Import history') throw new Error(JSON.stringify(r));
    for(const d of ['platform_upload', 'client_wise', 'mapped', 'export_back', 'zoho', 'compare', 'restore']) if(r.doors.indexOf(d) < 0) throw new Error('door missing: ' + d);
    for(const d of ['nj_sip', 'ins_policy', 'mo_all_asset', 'piper_soa', 'mo_model_portfolio', 'omni_detailed', 'nj_valuation', 'ametra_pms', 'philip_cosmos', 'fmt_finowise_aum', 'generic'])
      if(r.readers.indexOf(d) < 0) throw new Error('reader missing: ' + d);
    if(!r.F.id || !r.F.em || !r.F.mo || !r.F.other) throw new Error('lead fields: ' + JSON.stringify(r.F));
    return r.doors.length + ' imports, ' + r.readers.length + ' readers, 3 tabs';
  });

  await t.step('switching imports off: the door closes with the reason; a reader refuses its file; on again it works', async () => {
    const r = await t.eval(async ()=>{
      await imToggle('mapped'); await imToggle('client_wise'); await imToggle('generic');
      const closed = {mapped: /switched off/.test(renderMapImport()), load: await mapImpLoad(window._zzBook([['A', 'B'], [1, 2]]), 'leads'),
        cwi: cwiButton('CMS-NOPE'), audit: (DB.auditLog || []).filter(a=>a.action === 'Import switched off').length};
      let err = '';
      try { await maReadFile(window._zzBook([['Scheme', 'Value'], ['ZZ', 1]], 'odd.xlsx'), 'aum', '', true); } catch(e){ err = String(e.message || e); }
      await imToggle('mapped'); await imToggle('client_wise'); await imToggle('generic');
      let after = '';
      try { await maReadFile(window._zzBook([['Scheme', 'Value'], ['ZZ', 1]], 'odd.xlsx'), 'aum', '', true); } catch(e){ after = String(e.message || e); }
      return {closed, err, after, on: imOn('mapped') && imOn('client_wise') && imOn('generic'), state: DB.config.importDefState};
    });
    if(!r.closed.mapped || r.closed.load !== false || r.closed.cwi !== '' || r.closed.audit < 3) throw new Error(JSON.stringify(r.closed));
    if(!/Generic table finder.*switched off in Setup › Import Management/.test(r.err)) throw new Error('reader: ' + r.err);
    if(r.after || !r.on) throw new Error('back on: ' + r.after + ' ' + JSON.stringify(r.state));
    return 'mapped / client-wise / generic reader off and on, audited';
  });

  const HEAD = ['ZZ Full Name', 'ZZ Mail Id', 'ZZ Contact', 'ZZ Ref Code'];
  await t.step('a configuration from a sample: custom column names mapped, a mandatory field, a rule, a duplicate key — v1', async () => {
    const r = await t.eval(async (HEAD)=>{
      const F = window._zzF;
      imOpenEditor();
      const E = window._imEd;
      E.module = 'leads'; E.name = 'ZZ Event leads'; E.category = 'Events'; E.description = 'Lead sheet from the events team';
      await imEdLoadSample(window._zzBook([HEAD, ['Sample Person', 'sample@example.com', '9876543210', 'ZZ001']], 'event-sample.xlsx'));
      ['id', 'em', 'mo', 'other'].forEach((k, i)=>imEdMap(i, F[k]));
      imEdReq(F.mo, true);
      imEdRule(F.other, 'pattern'); imEdPattern(F.other, '^ZZ\\d{3}$');
      window._imEd.keyField = F.em; window._imEd.mode = 'add';
      await imSaveConfig();
      const c = imConfigs().find(x=>x.name === 'ZZ Event leads');
      return {c: c && {v: c.current, active: c.active, cat: c.category, map: imCurrent(c).map, req: imCurrent(c).required, rules: imCurrent(c).rules, key: imCurrent(c).keyField,
        rowsKept: JSON.stringify(c).indexOf('Sample Person') >= 0}, alerts: window._alerts.slice(), err: (document.getElementById('imEdErr') || {}).textContent || ''};
    }, HEAD);
    if(!r.c) throw new Error('not saved: ' + r.err + ' ' + r.alerts.join(' | '));
    if(r.c.v !== 1 || !r.c.active || r.c.cat !== 'Events' || Object.values(r.c.map).filter(Boolean).length !== 4 || r.c.req.length !== 1 || !r.c.rules[Object.keys(r.c.rules)[0]].pattern || !r.c.key)
      throw new Error(JSON.stringify(r.c));
    if(r.c.rowsKept) throw new Error('the sample\'s rows were stored');
    return 'v1 · 4 columns · 1 mandatory · 1 rule · duplicate key on e-mail';
  });

  await t.step('a file in that layout is recognised: mapping, mandatory, rule, duplicates applied; import keeps its failed rows', async () => {
    const r = await t.eval(async (HEAD)=>{
      const F = window._zzF;
      window._mapImpSrc = 'leads'; navigate('settings', 'importback'); await new Promise(z=>setTimeout(z, 150));
      /* columns in another order, plus one the configuration does not know */
      const rows = [['ZZ Ref Code', 'ZZ Contact', 'Extra', 'ZZ Mail Id', 'ZZ Full Name'],
        ['ZZ101', '9876500001', 'x', 'zz.one@example.com', 'ZZ Imp One'],
        ['BAD-CODE', '9876500002', 'x', 'zz.two@example.com', 'ZZ Imp Two'],
        ['ZZ103', '', 'x', 'zz.three@example.com', 'ZZ Imp Three'],
        ['ZZ104', '9876500004', 'x', 'zz.one@example.com', 'ZZ Imp One Again']];
      await mapImpLoad(window._zzBook(rows, 'events-nov.xlsx'), 'leads');
      const banner = (document.getElementById('imMapBanner') || {}).textContent || '';
      const plan = mapImpBuild();
      const v = plan.rows.map(x=>x.n + ':' + x.verdict);
      const dropped = plan.rows.find(x=>x.n === 3).dropped.map(d=>d.k);
      const before = (DB.leads || []).length;
      const cfg = mapImp && mapImp.config && mapImp.config.name, map = Object.assign({}, mapImp.map);
      await mapImpApply();
      const h = DB.importHistory[DB.importHistory.length - 1];
      const failed = await sget(imFailedKey(h.id), null);
      const made = (DB.leads || []).filter(l=>/^ZZ Imp/.test(l[F.id] || ''));
      return {cfg, banner: /Recognised as/.test(banner), map, v, dropped, added: (DB.leads || []).length - before,
        made: made.map(l=>l[F.id] + '|' + (l[F.other] || '')).sort(), h: {configName: h.configName, configV: h.configV, failedRows: h.failedRows}, failed: failed && failed.rows.map(x=>x.n + ' ' + x.verdict + ': ' + x.why)};
    }, HEAD);
    if(r.cfg !== 'ZZ Event leads' || !r.banner) throw new Error('not recognised: ' + JSON.stringify(r));
    if(r.map.Extra) throw new Error('unknown column mapped: ' + r.map.Extra);
    if(r.v.join() !== '2:add,3:add,4:fail,5:skip') throw new Error('verdicts ' + r.v.join());
    if(r.dropped.length !== 1) throw new Error('dropped ' + r.dropped.join());
    if(r.added !== 2 || r.made.join() !== 'ZZ Imp One|ZZ101,ZZ Imp Two|') throw new Error('written ' + r.added + ' ' + r.made.join());
    if(r.h.configName !== 'ZZ Event leads' || r.h.configV !== 1 || r.h.failedRows !== 2) throw new Error(JSON.stringify(r.h));
    if(!r.failed || r.failed.length !== 2 || !/Refused/.test(r.failed[0]) || !/Skipped/.test(r.failed[1])) throw new Error(JSON.stringify(r.failed));
    return 'bad code dropped (partial), missing mandatory refused, duplicate e-mail skipped · 2 added · 2 failed rows kept';
  });

  await t.step('version 2 (update only) — becomes current, v1 stays; matches update, new rows create nothing', async () => {
    const r = await t.eval(async ()=>{
      const F = window._zzF;
      const c = imConfigs().find(x=>x.name === 'ZZ Event leads');
      imOpenEditor(c.id); window._imEd.mode = 'updateOnly'; window._imEd.note = 'updates only'; await imSaveConfig();
      const rows = [['ZZ Full Name', 'ZZ Mail Id', 'ZZ Contact', 'ZZ Ref Code'], ['ZZ Imp One', 'zz.one@example.com', '9876500099', 'ZZ111'], ['ZZ Imp New', 'zz.new@example.com', '9876500100', 'ZZ112']];
      await mapImpLoad(window._zzBook(rows, 'events-dec.xlsx'), 'leads');
      const plan = mapImpBuild();
      const v = plan.rows.map(x=>x.n + ':' + x.verdict);
      const mode = mapImp.mode, cfgV = mapImp.config && mapImp.config.v;
      await mapImpApply();
      imShowVersions(c.id);
      const vrows = document.querySelectorAll('#imVersions tr[data-v]').length;
      closeModal();
      const one = (DB.leads || []).find(l=>l[F.em] === 'zz.one@example.com');
      return {cur: c.current, versions: c.versions.length, mode, cfgV, v, vrows,
        one: one && one[F.other], noNew: !(DB.leads || []).some(l=>l[F.em] === 'zz.new@example.com')};
    });
    if(r.cur !== 2 || r.versions !== 2 || r.vrows !== 2 || r.cfgV !== 2 || r.mode !== 'updateOnly') throw new Error(JSON.stringify(r));
    if(r.v.join() !== '2:update,3:skip' || r.one !== 'ZZ111' || !r.noNew) throw new Error(JSON.stringify(r));
    return 'v2 current of 2 · 1 updated, 1 not created';
  });

  await t.step('roles and status: a configuration for another role, or inactive, is not applied', async () => {
    const r = await t.eval(async ()=>{
      const c = imConfigs().find(x=>x.name === 'ZZ Event leads');
      const H = imCurrent(c).headers;
      await imToggleConfig(c.id);
      const off = !imMatch('leads', H);
      await imToggleConfig(c.id);
      c.roles = ['ZZ Nobody Role'];
      const realAdmin = window.isAdmin; window.isAdmin = () => false;
      let other; try { other = !imMatch('leads', H); } finally { window.isAdmin = realAdmin; }
      const adminStill = !!imMatch('leads', H);
      c.roles = []; await save('importConfigs');
      return {off, other, adminStill, on: !!imMatch('leads', H)};
    });
    if(!r.off || !r.other || !r.adminStill || !r.on) throw new Error(JSON.stringify(r));
    return 'inactive and other-role configurations ignored';
  });

  await t.step('Import a file: BOSS finds the configuration of any module and opens it on the import page', async () => {
    const r = await t.eval(async ()=>{
      mapImp = null; window._mapImpSrc = 'clients';
      await imSmartPick({files: [window._zzBook([['ZZ Mail Id', 'ZZ Full Name', 'ZZ Contact'], ['zz.one@example.com', 'ZZ Imp One', '9876500098']], 'smart.xlsx')], value: ''});
      await new Promise(z=>setTimeout(z, 120));
      return {src: mapImp && mapImp.srcId, cfg: mapImp && mapImp.config && mapImp.config.name, page: !!document.getElementById('imMapBanner')};
    });
    if(r.src !== 'leads' || r.cfg !== 'ZZ Event leads' || !r.page) throw new Error(JSON.stringify(r));
    return 'recognised as ZZ Event leads (leads) from the Configurations tab';
  });

  await t.step('Import history: every import listed and filterable; details, error report, reprocess failed rows', async () => {
    const r = await t.eval(async ()=>{
      mapImp = null;
      window._imTab = 'history'; window._imHist = {q: 'events-nov'}; navigate('settings', 'importmgmt'); await new Promise(z=>setTimeout(z, 150));
      const listed = [...document.querySelectorAll('#imHistTable tr[data-hist]')].map(x=>x.textContent);
      const h = DB.importHistory.find(x=>x.file === 'events-nov.xlsx');
      await imOpenHistory(h.id);
      const detail = (document.getElementById('imHistDetail') || {}).textContent || '';
      const hasBtns = !!document.getElementById('imReprocess') && !!document.getElementById('imDelete');
      window._dl = [];
      await imDownloadFailed(h.id);
      const sheet = window._dl[0] && window._dl[0].sheets[0].rows;
      await imReprocess(h.id);
      await new Promise(z=>setTimeout(z, 120));
      const plan = mapImpBuild();
      window._imHist = {};
      return {listed: listed.length, nov: /events-nov/.test(listed[0] || ''), detail: /ZZ Event leads/.test(detail) && /Rows not written/.test(detail), hasBtns,
        sheet: sheet && sheet.length, head: sheet && sheet[0].slice(0, 3).join('|'), re: mapImp && {of: mapImp.reprocessOf === h.id, rows: mapImp.read.rows.length, cfg: mapImp.config && mapImp.config.name},
        verdicts: plan && plan.rows.map(x=>x.verdict).join()};
    });
    if(r.listed !== 1 || !r.nov || !r.detail || !r.hasBtns) throw new Error(JSON.stringify(r));
    if(r.sheet !== 3 || r.head !== 'Row in the file|What happened|Why') throw new Error('error report ' + JSON.stringify(r));
    if(!r.re || !r.re.of || r.re.rows !== 2 || r.re.cfg !== 'ZZ Event leads') throw new Error('reprocess ' + JSON.stringify(r.re));
    return 'filtered to 1 · details · error report (2 rows) · failed rows back on the import page with the configuration';
  });

  await t.step('deleting an import reverses it through its own undo, and its kept rows go', async () => {
    const r = await t.eval(async ()=>{
      const F = window._zzF;
      mapImp = null;
      const h = DB.importHistory.find(x=>x.file === 'events-nov.xlsx');
      await imDeleteBatch(h.id);
      const modal = /What will be undone/.test(document.body.textContent);
      await deleteImport(h.id);
      const failed = await sget(imFailedKey(h.id), null);
      return {modal, gone: !DB.importHistory.some(x=>x.id === h.id), two: (DB.leads || []).some(l=>l[F.em] === 'zz.two@example.com'), failed,
        oneStill: (DB.leads || []).some(l=>l[F.em] === 'zz.one@example.com')};
    });
    if(!r.modal || !r.gone || r.two || r.failed) throw new Error(JSON.stringify(r));
    return 'import reversed (the lead it created removed), history line and kept rows gone' + (r.oneStill ? ' · the lead changed since stays' : '');
  });

  await t.step('a platform import whose uploads are gone cannot be deleted again; permission is checked', async () => {
    const r = await t.eval(async ()=>{
      DB.importHistory.push({id: 'IMH-ZZP', module: 'Platform files · Platform Wise', file: 'zz.xlsx', total: 1, imported: 1, skipped: 0, date: new Date().toISOString(), by: currentUser, batchId: 'MAB-ZZNONE'});
      const a = imMayDelete(DB.importHistory.find(x=>x.id === 'IMH-ZZP'));
      DB.importHistory = DB.importHistory.filter(x=>x.id !== 'IMH-ZZP');
      return a;
    });
    if(r.ok || !/already been removed/.test(r.why)) throw new Error(JSON.stringify(r));
    return r.why;
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
