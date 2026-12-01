/* =====================================================================
   IMPORT MANAGEMENT (26-11-2026)

   Setup › Import / Export & Backup › Import Management — one place for
   every way data comes into BOSS from a file.

   1. ALL IMPORTS. Every import BOSS has, described as a definition: what it
      reads, where it is started, its template, how columns are mapped, what
      is mandatory, how rows are validated and de-duplicated, whether it
      inserts or updates, which stores it writes and which modules read them
      afterwards, who may use it, and whether it is on. The built-in imports
      and the built-in platform readers keep their own code (their business
      logic, calculations and links between records are exactly what they
      were); what this adds is that each one can be switched off here, and a
      switched-off reader refuses its file with the reason instead of
      half-reading it.

   2. CONFIGURATIONS. A module spreadsheet import can be saved as a named,
      versioned configuration (store: importConfigs): its sample template's
      columns, the field each lands in, the mandatory fields, a validation
      rule per field, what counts as a duplicate, the update rule (insert
      only / insert and update / update only / into the family), who may use
      it, and whether it is active. When a file is uploaded to that module
      (Setup › Import, or "Import a file" here) BOSS recognises the
      configuration by its column names and applies it; the person still
      sees the preview before anything is written. The platform templates
      (import-templates.js) are the same idea for AUM / SIP files and are
      shown here too.

   3. HISTORY. Every import in one list, with its details, an error report,
      the failed rows to correct and process again, and deletion — which
      reverses the import through the import's own undo (records it created
      go, records it changed go back), with the permission that import needs.

   Stores: importConfigs (configurations, with versions); DB.config.
   importDefState (which built-in imports and readers are switched off);
   importFailed.<historyId> (the rows an import could not write, kept for
   the error report and reprocessing — a key of its own so the shared
   history stays small). Nothing is copied into a store of its own: every
   import still writes the stores it always wrote.
   ===================================================================== */

/* ---- 1. the built-in imports, as definitions ------------------------------------ */
const IM_DOORS = [
  {id: 'platform_upload', name: 'Platform files (AUM / SIP)', module: 'Client portfolio (Multi Assets)', category: 'Every investment category',
    scope: 'Platform-wise and Client-wise', where: 'Setup › Platform Import Mapping › Upload files · Bulk Import › Upload platform files',
    template: 'A template per platform on the upload page; your own Import templates', mapping: 'The built-in readers below, your Import templates (read first), extra column names',
    mandatory: 'Who it belongs to (client code, PAN or name) and a value', validation: 'Numbers and dates read strictly; PAN; summary and total lines left out',
    duplicates: 'The same file twice is refused (fingerprint); a client with nothing changed is skipped; clients matched by code, then PAN, then name',
    update: 'Each upload is a new version per platform (and client); the newest is the one counted — earlier versions are kept',
    writes: 'assetUploads, the upload’s rows, clients → platformHoldings / platformSips', readBy: 'Client Portfolio, Main Dashboard, book AUM, Review Report, RMS, RIA AI',
    perm: 'Upload on Multi Assets', canOff: false, go: "navigate('settings','importmaps')"},
  {id: 'client_wise', name: 'Client-Wise Import', module: 'Client portfolio (one client)', category: 'Every investment category',
    scope: 'Client-wise', where: 'A client › Portfolio tab › ⬆ Client-Wise Import', template: 'The platform’s client template', mapping: 'The same readers and templates as platform files',
    mandatory: 'The file must be this client’s', validation: 'Every row classed: new, changed, same, entered by hand, twice in the file, another client, incomplete — each can be corrected before import',
    duplicates: 'Rows already held are “same” and skipped; separate portfolios / policies are kept side by side', update: 'Inserts new lines and updates changed ones for this client only',
    writes: 'As platform files, scoped to the one client', readBy: 'As platform files', perm: 'Upload on Multi Assets', canOff: true, go: ''},
  {id: 'swp_stp', name: 'SWP and STP files', module: 'Client portfolio (SWP / STP) · Review Report', category: 'Mutual funds',
    scope: 'Platform-wise and Client-wise', where: 'Setup › Platform Import Mapping › SWP / STP · a client › Portfolio › Upload SWP / STP',
    template: 'The platform’s own report: NJ SWP Valuation, Finowise SWP Schemes, Anand Rathi SWP orders, NJ Live STP, Finowise Active STP', mapping: 'Built in, by column name',
    mandatory: 'Investor and scheme', validation: 'The file must be the chosen platform’s and report’s; amounts and dates read strictly',
    duplicates: 'The same file twice is not saved again; clients matched by PAN, then client code, then name',
    update: 'Each upload is a version; per client and platform the newest one covering the client is shown — a platform-wise upload covers every client',
    writes: 'systematicUploads (never AUM or SIPs)', readBy: 'Client Portfolio, Review Report (“SWP & STP” sheet)', perm: 'Upload on Multi Assets', canOff: false, go: "window._impMapSection='swpstp'; navigate('settings','importmaps')"},
  {id: 'mapped', name: 'Spreadsheet into a module', module: 'Any module (leads, clients, reviews, tasks, transactions, masters…)', category: 'Records',
    scope: 'Module-wide', where: 'Setup › Import › “A spreadsheet that is not a BOSS export” · a module’s Import menu',
    template: '↓ Download the sample sheet (all of the module’s fields, and how to fill each)', mapping: 'Automatic by field name and alias, changeable column by column — or a saved configuration',
    mandatory: 'The module’s required fields, plus a configuration’s', validation: 'The firm’s own patterns (mobile, e-mail, PAN), dates with four-digit years, dropdown words, numbers — plus a configuration’s rules',
    duplicates: 'A key you choose (clients: Client ID, then PAN, then mobile); the same key twice in the file is skipped', update: 'Insert only, insert and update, update only, or into the family',
    writes: 'The module’s own store', readBy: 'The module and everything that reads it', perm: 'Import on the module', canOff: true, go: "navigate('settings','importback')"},
  {id: 'export_back', name: 'Exported BOSS file back in', module: 'Every module Export writes', category: 'Records', scope: 'Module-wide',
    where: 'Setup › Import › ⬆ Choose an Exported File', template: 'A BOSS export (CSV / Excel per module, or the combined JSON)', mapping: 'By the export’s own column keys',
    mandatory: 'The record id', validation: 'Ids repeated in the file refused; empty rows left out; links to records that are not here are warned about',
    duplicates: 'Matched on the record id', update: 'Updates the record with that id, adds one that is not here (keeping its id)', writes: 'The module’s own store',
    readBy: 'The module and everything that reads it', perm: 'Import on the module', canOff: true, go: "navigate('settings','importback')"},
  {id: 'zoho', name: 'Zoho CRM bulk upload', module: 'LMS, CMS, RMS, DST', category: 'Migration', scope: 'Module-wide',
    where: 'Setup › Data Backup › Zoho bulk upload', template: 'A Zoho CRM export', mapping: 'Zoho’s column names, then BOSS field names', mandatory: '—',
    validation: '—', duplicates: 'None — every row is added', update: 'Insert only', writes: 'leads, clients, reviews, tasks', readBy: 'LMS, CMS, RMS, DST',
    perm: 'Import on the module', canOff: true, go: "navigate('settings','datarecovery')"},
  {id: 'compare', name: 'Import comparison', module: 'Reports only — writes no business data', category: 'Checks', scope: 'Platform-wise',
    where: 'Setup › Platform Import Mapping › Import comparison', template: '—', mapping: 'Reads each platform file again', mandatory: '—', validation: 'Line by line against what BOSS holds',
    duplicates: '—', update: '—', writes: 'importReports', readBy: 'The comparison screen', perm: 'Upload on Multi Assets', canOff: false, go: "navigate('settings','importmaps')"},
  {id: 'restore', name: 'Full backup restore', module: 'Every store', category: 'Recovery', scope: 'Whole system', where: 'Setup › Data Backup › Restore',
    template: 'A BOSS backup (JSON)', mapping: '—', mandatory: '—', validation: 'The backup is inspected before anything is replaced', duplicates: '—', update: 'Replaces the stores',
    writes: 'Every store', readBy: 'Everything', perm: '', adminOnly: true, canOff: false, go: "navigate('settings','datarecovery')"},
];
function BOSS_ADMIN_LABEL(){ return (typeof ADMIN_ROLE !== 'undefined' ? ADMIN_ROLE : 'Admin') + ' only'; }
/* The built-in readers of platform files, in the order BOSS tries them. */
function imReaders(){
  const out = [
    {id: 'nj_sip', name: 'NJ — SIP Valuation Report', cat: 'MF', kind: 'SIP', file: 'Excel'},
    {id: 'ins_policy', name: 'Insurance policy statement (Bajaj Life)', cat: 'Insurance', kind: 'AUM', file: 'Excel'},
    {id: 'mo_all_asset', name: 'Motilal Oswal — Holding · All Asset', cat: 'MF', kind: 'AUM', file: 'Excel'},
    {id: 'piper_soa', name: 'Piper Serica — statement of account', cat: 'AIF', kind: 'AUM', file: 'Excel'},
    {id: 'mo_model_portfolio', name: 'Motilal Oswal — model portfolio statement', cat: 'PMS', kind: 'AUM', file: 'Excel'},
    {id: 'omni_detailed', name: 'Omniscience — Detailed Portfolio Report', cat: 'Stocks / PMS', kind: 'AUM', file: 'Excel'},
    {id: 'nj_valuation', name: 'NJ — Scheme Wise Valuation', cat: 'MF', kind: 'AUM', file: 'Excel'},
    {id: 'nj_special', name: 'NJ — group / branch summaries (refused) and folio list (client details)', cat: 'MF', kind: 'AUM', file: 'Excel'},
    {id: 'ametra_pms', name: 'Ametra PMS factsheet', cat: 'PMS', kind: 'AUM', file: 'PDF'},
    {id: 'philip_cosmos', name: 'PhillipCapital COSMOS report', cat: 'PMS', kind: 'AUM', file: 'PDF'}];
  (typeof IMPORT_FORMATS !== 'undefined' ? IMPORT_FORMATS : []).forEach(f=>out.push({id: 'fmt_' + f.id, name: f.label || f.id, cat: f.platform, kind: f.report, file: 'Excel / CSV',
    mapped: true, fmtId: f.id}));
  out.push({id: 'generic', name: 'Generic table finder — any other Excel or PDF', cat: 'Any', kind: 'AUM / SIP', file: 'Excel / PDF'});
  return out;
}
function imState(){ return ((typeof DB !== 'undefined' && DB.config) || {}).importDefState || {}; }
function imOn(id){ const s = imState()[id]; return !(s && s.off); }
function imName(id){
  const d = IM_DOORS.find(x=>x.id === id) || imReaders().find(x=>x.id === id);
  return d ? d.name : id;
}
/* A switched-off import or reader says so, where the file was given. */
function imGuard(id){
  if(imOn(id)) return;
  const s = imState()[id] || {};
  throw new Error('“' + imName(id) + '” is switched off in Setup › Import Management'
    + (s.by && typeof teamName === 'function' ? ' (by ' + teamName(s.by) + ')' : '')
    + '. Switch it on there, or set up an import template for this file.');
}
function imCanManage(){ return typeof canAdmin === 'function' && canAdmin('manageModuleSettings'); }
async function imToggle(id){
  if(!imCanManage()){ alert('Only someone who may manage module settings can switch imports on or off.'); return; }
  const d = IM_DOORS.find(x=>x.id === id);
  if(d && !d.canOff){ alert('“' + d.name + '” cannot be switched off.'); return; }
  DB.config.importDefState = Object.assign({}, imState());
  const was = imOn(id);
  /* written as off:false rather than deleted: a save merges, and a key taken out would come back from the server copy */
  DB.config.importDefState[id] = {off: was, by: currentUser, at: new Date().toISOString()};
  await save('config');
  await logAudit('Settings', 'importDefState', was ? 'Import switched off' : 'Import switched on', [{field: 'Import', oldValue: '', newValue: imName(id)}]);
  render();
}

/* ---- 2. configurations -------------------------------------------------------------- */
const IM_RULES = [['', 'No extra rule'], ['pan', 'PAN (ABCDE1234F)'], ['email', 'E-mail address'], ['mobile', 'Mobile (10 digits)'],
  ['number', 'A number'], ['date', 'A date'], ['pattern', 'Custom pattern…']];
const IM_MODES = [['add', 'Insert only — a row matching a record already here is skipped'], ['update', 'Insert and update — matches are updated, the rest added'],
  ['updateOnly', 'Update only — never create a record'], ['family', 'Into the family — a match becomes its own record in that family']];
const IM_SCOPES = [['module', 'Module-wide'], ['branch', 'Branch-wise'], ['client', 'Client-wise'], ['platform', 'Platform-wise']];
function imConfigs(){ return (DB.importConfigs || []).filter(c=>c && !c.deletedAt); }
function imCurrent(c){ return (c.versions || []).find(v=>v.v === c.current) || (c.versions || [])[(c.versions || []).length - 1] || null; }
/* Who may use a configuration: anyone with Import on its module, narrowed to the roles it names. */
function imMayUse(c){
  if(!c || c.active === false) return false;
  const src = typeof exportSource === 'function' ? exportSource(c.module) : null;
  if(!src || !importMay(src)) return false;
  if(!Array.isArray(c.roles) || !c.roles.length || isAdmin()) return true;
  const mine = typeof roleNorm === 'function' ? roleNorm(roleOf(me())) : String(roleOf(me())).toLowerCase();
  return c.roles.some(r=>(typeof roleNorm === 'function' ? roleNorm(r) : String(r).toLowerCase()) === mine);
}
const imNorm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '');
/* How well a sheet's headings fit a configuration: the share of its mapped columns present. */
function imFit(ver, headers){
  const want = Object.keys(ver.map || {}).filter(h=>ver.map[h]);
  if(!want.length) return 0;
  const have = new Set((headers || []).map(imNorm));
  const hit = want.filter(h=>have.has(imNorm(h))).length;
  return hit >= Math.min(2, want.length) ? hit / want.length : 0;
}
function imMatch(srcId, headers){
  let best = null;
  imConfigs().filter(c=>(!srcId || c.module === srcId) && imMayUse(c)).forEach(c=>{
    const v = imCurrent(c); if(!v) return;
    const fit = imFit(v, headers);
    if(fit >= 0.6 && (!best || fit > best.fit)) best = {c, v, fit};
  });
  return best;
}
/* Called by mapImpLoad / mapImpSetSheet: a configuration that fits the sheet sets its mapping and rules. */
function imApplyConfig(st){
  if(!st || !st.read) return null;
  const forced = window._imForceConfig ? imConfigs().find(c=>c.id === window._imForceConfig && c.module === st.srcId && imMayUse(c)) : null;
  window._imForceConfig = null;
  let hit = forced ? {c: forced, v: imCurrent(forced), fit: imFit(imCurrent(forced) || {}, st.read.headers)} : imMatch(st.srcId, st.read.headers);
  if(!hit || !hit.v){ st.config = null; return null; }
  const v = hit.v;
  const byNorm = {};
  Object.keys(v.map || {}).forEach(h=>{ byNorm[imNorm(h)] = v.map[h]; });
  const fields = new Set(mapImpFields(st.srcId).map(f=>f.k));
  const map = {};
  st.read.headers.forEach(h=>{
    const k = byNorm[imNorm(h)];
    if(k !== undefined) map[h] = k && fields.has(k) ? k : '';
    else map[h] = st.map[h] || '';
  });
  /* one field, one column */
  const seen = {};
  st.read.headers.forEach(h=>{ const k = map[h]; if(!k) return; if(seen[k]) map[h] = ''; else seen[k] = 1; });
  st.map = map;
  if(v.keyField !== undefined && (v.keyField === '' || v.keyField === '__auto' && st.srcId === 'clients' || fields.has(v.keyField))) st.keyField = v.keyField;
  if(v.mode) st.mode = v.mode;
  if(v.partial !== undefined) st.partial = v.partial !== false;
  st.config = {id: hit.c.id, v: v.v, name: hit.c.name, fit: Math.round(hit.fit * 100), required: (v.required || []).slice(), rules: Object.assign({}, v.rules || {})};
  return st.config;
}
function imReq(key){ return !!(typeof mapImp !== 'undefined' && mapImp && mapImp.config && (mapImp.config.required || []).indexOf(key) >= 0); }
/* A configuration's rule for one field, judged on the value the sheet gives (after BOSS has read it). */
function imRuleProblem(rule, value, label){
  if(!rule || !rule.kind || value === '' || value === undefined || value === null) return '';
  const t = String(value).trim();
  const say = rule.msg ? label + ': ' + rule.msg : '';
  switch(rule.kind){
    case 'pan': return /^[A-Z]{5}[0-9]{4}[A-Z]$/i.test(t) ? '' : (say || label + ' is "' + t + '", which is not a PAN (ABCDE1234F)');
    case 'email': return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t) ? '' : (say || label + ' is "' + t + '", which is not an e-mail address');
    case 'mobile': { const d = t.replace(/[\s\-()]/g, '').replace(/^(\+?91|0)(?=\d{10}$)/, ''); return /^[6-9]\d{9}$/.test(d) ? '' : (say || label + ' is "' + t + '", which is not a 10-digit mobile'); }
    case 'number': return typeof value === 'number' || /^-?[\d,]+(\.\d+)?$/.test(t) ? '' : (say || label + ' is "' + t + '", which is not a number');
    case 'date': return /^\d{4}-\d{2}-\d{2}$/.test(t) ? '' : (say || label + ' is "' + t + '", which is not a date BOSS could read');
    case 'pattern': {
      if(!rule.pattern) return '';
      let ok = true; try { ok = new RegExp(rule.pattern).test(t); } catch(e){ ok = true; }
      return ok ? '' : (say || label + ' is "' + t + '", which does not match the pattern the configuration sets');
    }
  }
  return '';
}
function imRowIssues(st, f, value){
  if(!st || !st.config || !st.config.rules) return [];
  const why = imRuleProblem(st.config.rules[f.k], value, f.l || f.k);
  return why ? [{k: f.k, label: f.l || f.k, kind: 'bad', why}] : [];
}
/* The banner over the mapped import: which configuration was recognised, or an offer to save one. */
function imMapBanner(){
  if(typeof mapImp === 'undefined' || !mapImp) return '';
  const others = imConfigs().filter(c=>c.module === mapImp.srcId && imMayUse(c));
  const pick = others.length ? `<select onchange="imUseConfigOnSheet(this.value)" style="max-width:260px">
      <option value="">${mapImp.config ? 'Use another configuration…' : 'Apply a configuration…'}</option>
      ${others.filter(c=>!mapImp.config || c.id !== mapImp.config.id).map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
      ${mapImp.config ? '<option value="__none">None — map by hand</option>' : ''}</select>` : '';
  const save = imCanManage() ? `<button class="btn sm" onclick="imSaveFromSheet()">${mapImp.config ? 'Save as a new version' : '💾 Save this mapping as a configuration'}</button>` : '';
  return `<div class="card" id="imMapBanner" style="padding:10px 12px;margin:10px 0;border-left:3px solid ${mapImp.config ? 'var(--ok)' : 'var(--line)'}">
    <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap;justify-content:space-between">
      <div style="font-size:13px">${mapImp.config
        ? `Recognised as <b>${esc(mapImp.config.name)}</b> <span class="badge ok">v${esc(mapImp.config.v)}</span> — ${esc(mapImp.config.fit)}% of its columns found. Its mapping, mandatory fields, rules, duplicate rule and update rule are applied below; change anything before importing.`
        : 'No saved configuration fits this sheet. Map it below; save the mapping and the next file like it is recognised by itself.'}</div>
      <div class="row" style="gap:6px">${pick}${save}</div></div></div>`;
}
function imUseConfigOnSheet(id){
  if(!mapImp || !id) return;
  if(id === '__none'){ mapImp.config = null; render(); return; }
  window._imForceConfig = id;
  imApplyConfig(mapImp);
  render();
}
/* Start a configuration (or its next version) from the sheet on screen. */
function imSaveFromSheet(){
  if(!mapImp) return;
  const c = mapImp.config ? imConfigs().find(x=>x.id === mapImp.config.id) : null;
  imOpenEditor(c ? c.id : null, {module: mapImp.srcId, headers: mapImp.read.headers.slice(), map: Object.assign({}, mapImp.map),
    keyField: mapImp.keyField || '', mode: mapImp.mode || 'add', partial: mapImp.partial !== false, sampleFile: mapImp.file,
    required: mapImp.config ? mapImp.config.required.slice() : null, rules: mapImp.config ? Object.assign({}, mapImp.config.rules) : null});
}

/* ---- the configuration editor -------------------------------------------------------- */
function imOpenEditor(id, seed){
  if(!imCanManage()){ alert('Only someone who may manage module settings can set up import configurations.'); return; }
  const c = id ? imConfigs().find(x=>x.id === id) : null;
  const v = c ? imCurrent(c) : null;
  const srcs = mapImpSources();
  const module = (seed && seed.module) || (c && c.module) || (srcs[0] || {}).id || '';
  window._imEd = {id: c ? c.id : null, name: c ? c.name : '', description: c ? (c.description || '') : '', module, category: c ? (c.category || '') : '',
    scope: c ? (c.scope || 'module') : 'module', roles: c ? (c.roles || []).slice() : [], active: c ? c.active !== false : true,
    headers: seed ? seed.headers : v ? (v.headers || Object.keys(v.map || {})) : [], map: seed ? seed.map : v ? Object.assign({}, v.map || {}) : {},
    required: seed && seed.required ? seed.required : v ? (v.required || []).slice() : [], rules: seed && seed.rules ? seed.rules : v ? JSON.parse(JSON.stringify(v.rules || {})) : {},
    keyField: seed ? seed.keyField : v ? (v.keyField || '') : (module === 'clients' ? '__auto' : ''), mode: seed ? seed.mode : v ? (v.mode || 'add') : (module === 'clients' ? 'update' : 'add'),
    partial: seed ? seed.partial : v ? v.partial !== false : true, sampleFile: seed ? seed.sampleFile : v ? (v.sampleFile || '') : '', note: ''};
  imDrawEditor();
}
function imDrawEditor(){
  const E = window._imEd; if(!E) return;
  const fields = E.module ? mapImpFields(E.module) : [];
  const mapped = E.headers.map(h=>E.map[h]).filter(Boolean);
  const cats = [...new Set(imConfigs().map(c=>c.category).filter(Boolean))];
  const famKey = E.module && typeof mapImpFamilyKey === 'function' ? mapImpFamilyKey(E.module) : '';
  const fieldOf = k => fields.find(f=>f.k === k) || {k, l: k};
  const body = `<div id="imEditor">
    <div class="form-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px">
      <div class="field"><label>Import name *</label><input id="imEdName" value="${esc(E.name)}" oninput="window._imEd.name=this.value" placeholder="e.g. Monthly lead list from events"></div>
      <div class="field"><label>Module *</label><select id="imEdModule" onchange="imEdSetModule(this.value)">${mapImpSources().map(s=>`<option value="${esc(s.id)}" ${s.id === E.module ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></div>
      <div class="field"><label>Category</label><input id="imEdCat" list="imEdCats" value="${esc(E.category)}" oninput="window._imEd.category=this.value" placeholder="e.g. Leads, Masters, Migration">
        <datalist id="imEdCats">${cats.map(x=>`<option value="${esc(x)}">`).join('')}</datalist></div>
      <div class="field"><label>Scope</label><select onchange="window._imEd.scope=this.value">${IM_SCOPES.map(([k, l])=>`<option value="${k}" ${E.scope === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label>Status</label><select id="imEdActive" onchange="window._imEd.active=this.value==='1'"><option value="1" ${E.active ? 'selected' : ''}>Active</option><option value="0" ${E.active ? '' : 'selected'}>Inactive</option></select></div>
    </div>
    <div class="field"><label>Description</label><input value="${esc(E.description)}" oninput="window._imEd.description=this.value"></div>
    <div class="field"><label>Who may use it <span class="small-note" style="margin:0">(none ticked: everyone with Import on the module)</span></label>
      <div class="row" style="gap:10px;flex-wrap:wrap">${roleList().map(r=>`<label style="font-size:12.5px;display:flex;gap:4px;align-items:center"><input type="checkbox" ${E.roles.indexOf(r) >= 0 ? 'checked' : ''}
        onchange="imEdRole('${jsq(r)}', this.checked)">${esc(r)}</label>`).join('')}</div></div>
    <div class="section-title">Sample template</div>
    <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">
      <input type="file" id="imEdFile" accept=".xlsx,.xls,.xlsm,.csv,.tsv,.txt" style="display:none" onchange="imEdLoadSample(this)">
      <button class="btn" onclick="document.getElementById('imEdFile').click()">⬆ ${E.headers.length ? 'Replace the sample' : 'Upload a sample file'}</button>
      <span class="small-note" style="margin:0">${E.sampleFile ? esc(E.sampleFile) + ' · ' : ''}${E.headers.length} column(s). Only the column names are kept — never the sample’s rows.</span>
    </div>
    ${E.headers.length ? `<div class="table-wrap" style="max-height:320px;overflow:auto;margin-top:10px"><table id="imEdMap"><thead><tr><th>Column in the file</th><th>Field it lands in</th><th>Mandatory</th><th>Validation rule</th></tr></thead><tbody>
      ${E.headers.map((h, i)=>{ const k = E.map[h] || ''; const rule = (k && E.rules[k]) || {};
        return `<tr data-col="${i}"><td><b>${esc(h)}</b></td>
          <td><select onchange="imEdMap(${i}, this.value)"><option value="">Skip this column</option>${fields.map(f=>`<option value="${esc(f.k)}" ${k === f.k ? 'selected' : ''}>${esc(f.l || f.k)}${f.req ? ' *' : ''}</option>`).join('')}</select></td>
          <td>${k ? `<input type="checkbox" ${E.required.indexOf(k) >= 0 || fieldOf(k).req ? 'checked' : ''} ${fieldOf(k).req ? 'disabled title="Required by the module itself"' : ''} onchange="imEdReq('${jsq(k)}', this.checked)">` : ''}</td>
          <td>${k ? `<select onchange="imEdRule('${jsq(k)}', this.value)">${IM_RULES.map(([rk, rl])=>`<option value="${rk}" ${(rule.kind || '') === rk ? 'selected' : ''}>${rl}</option>`).join('')}</select>
            ${rule.kind === 'pattern' ? `<input style="margin-top:4px" placeholder="regular expression, e.g. ^FW\\d{5}$" value="${esc(rule.pattern || '')}" oninput="imEdPattern('${jsq(k)}', this.value)">` : ''}` : ''}</td></tr>`; }).join('')}
    </tbody></table></div>` : `<div class="small-note">Upload a sample of the file this configuration is for: BOSS reads its column names and suggests the field each lands in.</div>`}
    <div class="section-title">Duplicates and updates</div>
    <div class="row" style="gap:12px;flex-wrap:wrap">
      <div class="field" style="margin:0;min-width:240px"><label>Two rows are the same record when this matches</label>
        <select id="imEdKey" onchange="window._imEd.keyField=this.value; imDrawEditor()">
          ${E.module === 'clients' ? `<option value="__auto" ${E.keyField === '__auto' ? 'selected' : ''}>Client ID, then PAN, then mobile</option>` : ''}
          <option value="" ${E.keyField === '' ? 'selected' : ''}>Nothing — every row is a new record</option>
          ${mapped.map(k=>fieldOf(k)).filter(f=>!f.matchOnly).map(f=>`<option value="${esc(f.k)}" ${E.keyField === f.k ? 'selected' : ''}>${esc(f.l || f.k)}</option>`).join('')}</select></div>
      <div class="field" style="margin:0;min-width:320px"><label>Update rule</label>
        <select id="imEdMode" onchange="window._imEd.mode=this.value" ${E.keyField ? '' : 'disabled'}>
          ${IM_MODES.filter(([k])=>k !== 'family' || famKey).map(([k, l])=>`<option value="${k}" ${E.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field" style="margin:0;min-width:280px"><label>A cell BOSS cannot use</label>
        <select onchange="window._imEd.partial=this.value==='1'"><option value="1" ${E.partial ? 'selected' : ''}>Import the rest of the row (partial import)</option><option value="0" ${E.partial ? '' : 'selected'}>Refuse the whole row</option></select></div>
    </div>
    <div class="field" style="margin-top:10px"><label>What changed (kept with the version)</label><input value="${esc(E.note)}" oninput="window._imEd.note=this.value" placeholder="optional"></div>
    <div id="imEdErr" class="small-note" style="color:var(--danger);display:none"></div>
  </div>`;
  openModal((E.id ? 'Edit import configuration' : 'New import configuration'), body,
    `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" id="imEdSave" onclick="imSaveConfig()">Save</button>`, {wide: true});
}
function imEdSetModule(m){ const E = window._imEd; E.module = m; E.map = E.headers.length ? mapImpAuto(E.headers, mapImpFields(m)) : {}; E.required = []; E.rules = {};
  E.keyField = m === 'clients' ? '__auto' : ''; E.mode = m === 'clients' ? 'update' : 'add'; imDrawEditor(); }
function imEdRole(r, on){ const E = window._imEd; E.roles = E.roles.filter(x=>x !== r); if(on) E.roles.push(r); }
function imEdMap(i, k){
  const E = window._imEd; const h = E.headers[i];
  if(k) E.headers.forEach(x=>{ if(x !== h && E.map[x] === k) E.map[x] = ''; });
  const was = E.map[h]; E.map[h] = k;
  if(was && was !== k){ E.required = E.required.filter(x=>x !== was); delete E.rules[was]; if(E.keyField === was) E.keyField = ''; }
  imDrawEditor();
}
function imEdReq(k, on){ const E = window._imEd; E.required = E.required.filter(x=>x !== k); if(on) E.required.push(k); }
function imEdRule(k, kind){ const E = window._imEd; if(!kind) delete E.rules[k]; else E.rules[k] = Object.assign({}, E.rules[k], {kind}); imDrawEditor(); }
function imEdPattern(k, p){ const E = window._imEd; E.rules[k] = Object.assign({}, E.rules[k], {kind: 'pattern', pattern: p}); }
async function imEdLoadSample(input){
  const file = typeof File !== 'undefined' && input instanceof File ? input : ((input && input.files) || [])[0];
  if(input && !(typeof File !== 'undefined' && input instanceof File)) input.value = '';
  if(!file) return;
  const E = window._imEd;
  let book;
  try { book = await impReadAllSheets(file); } catch(e){ alert('That file could not be read: ' + ((e && e.message) || e)); return; }
  const ranked = (book.tables || []).map(tb=>({tb, n: mapImpScore(tb.headers, E.module)})).sort((a, b)=>(b.n - a.n) || (b.tb.rows.length - a.tb.rows.length));
  if(!ranked.length){ alert('No table was found in that file.'); return; }
  const tb = ranked[0].tb;
  const auto = mapImpAuto(tb.headers, mapImpFields(E.module));
  const keep = {}; Object.keys(E.map).forEach(h=>{ keep[imNorm(h)] = E.map[h]; });
  E.headers = tb.headers.filter(h=>String(h || '').trim());
  E.map = {};
  const used = {};
  E.headers.forEach(h=>{ const k = keep[imNorm(h)] !== undefined ? keep[imNorm(h)] : (auto[h] || ''); if(k && !used[k]){ E.map[h] = k; used[k] = 1; } else E.map[h] = ''; });
  E.sampleFile = file.name;
  imDrawEditor();
}
function imEdError(msg){ const e = document.getElementById('imEdErr'); if(e){ e.textContent = msg; e.style.display = ''; } else alert(msg); }
async function imSaveConfig(){
  const E = window._imEd; if(!E || !imCanManage()) return;
  const name = String(E.name || '').trim();
  if(!name) return imEdError('Give the import a name.');
  if(!E.module) return imEdError('Choose the module it imports into.');
  if(imConfigs().some(c=>c.id !== E.id && String(c.name).trim().toLowerCase() === name.toLowerCase())) return imEdError('Another configuration is already called “' + name + '”.');
  const map = {}; E.headers.forEach(h=>{ map[h] = E.map[h] || ''; });
  const mappedKeys = Object.values(map).filter(Boolean);
  if(!mappedKeys.length) return imEdError('Upload a sample and point at least one column at a field.');
  if((E.mode === 'update' || E.mode === 'updateOnly' || E.mode === 'family') && !E.keyField) return imEdError('An update rule needs “the same record when this matches” — choose the matching field.');
  for(const k of Object.keys(E.rules)){ const r = E.rules[k];
    if(r.kind === 'pattern'){ if(!r.pattern) return imEdError('Write the custom pattern, or choose another rule.'); try { new RegExp(r.pattern); } catch(e){ return imEdError('The pattern “' + r.pattern + '” is not a valid regular expression.'); } } }
  const required = E.required.filter(k=>mappedKeys.indexOf(k) >= 0);
  const rules = {}; Object.keys(E.rules).forEach(k=>{ if(mappedKeys.indexOf(k) >= 0 && E.rules[k].kind) rules[k] = E.rules[k]; });
  const now = new Date().toISOString();
  const layout = {headers: E.headers.slice(), map, required, rules, keyField: E.keyField || '', mode: E.keyField ? E.mode : 'add', partial: E.partial !== false, sampleFile: E.sampleFile || ''};
  let c = E.id ? imConfigs().find(x=>x.id === E.id) : null;
  let changed = true, verb;
  DB.importConfigs = DB.importConfigs || [];
  if(c){
    const cur = imCurrent(c) || {};
    const sig = o => JSON.stringify([o.headers || [], o.map || {}, (o.required || []).slice().sort(), o.rules || {}, o.keyField || '', o.mode || 'add', o.partial !== false]);
    changed = sig(cur) !== sig(layout);
    Object.assign(c, {name, description: E.description || '', module: E.module, category: E.category || '', scope: E.scope, roles: E.roles.slice(), active: E.active, updatedAt: now, updatedBy: currentUser});
    if(changed){ const v = Math.max(0, ...(c.versions || []).map(x=>x.v || 0)) + 1; c.versions = (c.versions || []).concat([Object.assign({v, at: now, by: currentUser, note: E.note || ''}, layout)]); c.current = v; }
    verb = changed ? 'Import configuration saved as version ' + c.current : 'Import configuration updated';
  } else {
    c = {id: uid('IMC'), name, description: E.description || '', module: E.module, category: E.category || '', scope: E.scope, roles: E.roles.slice(), active: E.active,
      createdAt: now, createdBy: currentUser, current: 1, versions: [Object.assign({v: 1, at: now, by: currentUser, note: E.note || 'First version'}, layout)]};
    DB.importConfigs.push(c);
    verb = 'Import configuration created';
  }
  await save('importConfigs');
  await logAudit('Settings', c.id, verb, [{field: 'Configuration', oldValue: '', newValue: name + ' · ' + ((exportSource(c.module) || {}).label || c.module)}]);
  closeModal();
  window._imEd = null;
  /* the sheet on screen picks the new version up */
  if(typeof mapImp !== 'undefined' && mapImp && mapImp.srcId === c.module && c.active !== false){ window._imForceConfig = c.id; imApplyConfig(mapImp); }
  render();
}
async function imToggleConfig(id){
  if(!imCanManage()) return;
  const c = imConfigs().find(x=>x.id === id); if(!c) return;
  c.active = c.active === false; c.updatedAt = new Date().toISOString(); c.updatedBy = currentUser;
  await save('importConfigs');
  await logAudit('Settings', c.id, c.active ? 'Import configuration activated' : 'Import configuration deactivated', [{field: 'Configuration', oldValue: '', newValue: c.name}]);
  render();
}
async function imUseVersion(id, v){
  if(!imCanManage()) return;
  const c = imConfigs().find(x=>x.id === id); if(!c || !(c.versions || []).some(x=>x.v === v)) return;
  const was = c.current; c.current = v; c.updatedAt = new Date().toISOString(); c.updatedBy = currentUser;
  await save('importConfigs');
  await logAudit('Settings', c.id, 'Import configuration version made current', [{field: c.name, oldValue: 'v' + was, newValue: 'v' + v}]);
  closeModal(); render();
}
async function imCopyConfig(id){
  if(!imCanManage()) return;
  const c = imConfigs().find(x=>x.id === id); if(!c) return;
  const v = imCurrent(c), now = new Date().toISOString();
  let name = c.name + ' (copy)', n = 2;
  while(imConfigs().some(x=>x.name === name)) name = c.name + ' (copy ' + (n++) + ')';
  const copy = {id: uid('IMC'), name, description: c.description || '', module: c.module, category: c.category || '', scope: c.scope, roles: (c.roles || []).slice(), active: false,
    createdAt: now, createdBy: currentUser, current: 1, copiedFrom: c.id, versions: [Object.assign(JSON.parse(JSON.stringify(v || {})), {v: 1, at: now, by: currentUser, note: 'Copied from ' + c.name + ' v' + (v ? v.v : '')})]};
  DB.importConfigs = (DB.importConfigs || []).concat([copy]);
  await save('importConfigs');
  await logAudit('Settings', copy.id, 'Import configuration copied', [{field: 'From', oldValue: '', newValue: c.name}]);
  imOpenEditor(copy.id);
}
async function imDeleteConfig(id){
  if(!imCanManage()) return;
  const c = imConfigs().find(x=>x.id === id); if(!c) return;
  if(!confirm('Delete the configuration “' + c.name + '”?\n\nFiles are no longer recognised by it. Nothing it imported is touched, and the import history keeps its name.')) return;
  c.deletedAt = new Date().toISOString(); c.deletedBy = currentUser;
  await save('importConfigs');
  await logAudit('Settings', c.id, 'Import configuration deleted', [{field: 'Configuration', oldValue: c.name, newValue: ''}]);
  render();
}
function imShowVersions(id){
  const c = imConfigs().find(x=>x.id === id); if(!c) return;
  const fieldsOf = k => ((mapImpFields(c.module) || []).find(f=>f.k === k) || {}).l || k;
  openModal('Versions — ' + esc(c.name), `<div class="table-wrap"><table id="imVersions"><thead><tr><th>Version</th><th>Saved</th><th>Columns</th><th>Mandatory</th><th>Rules</th><th>Duplicates / update</th><th></th></tr></thead><tbody>
    ${(c.versions || []).slice().reverse().map(v=>`<tr data-v="${v.v}"><td><b>v${v.v}</b>${v.v === c.current ? ' <span class="badge ok">current</span>' : ''}${v.note ? `<div class="small-note" style="margin:0">${esc(v.note)}</div>` : ''}</td>
      <td>${esc(fmtDate(v.at))}<div class="small-note" style="margin:0">${esc(teamName(v.by))}</div></td>
      <td>${Object.keys(v.map || {}).filter(h=>v.map[h]).map(h=>esc(h) + ' → ' + esc(fieldsOf(v.map[h]))).join('<br>')}</td>
      <td>${(v.required || []).map(k=>esc(fieldsOf(k))).join(', ') || '—'}</td>
      <td>${Object.keys(v.rules || {}).map(k=>esc(fieldsOf(k)) + ': ' + esc(v.rules[k].kind === 'pattern' ? v.rules[k].pattern : v.rules[k].kind)).join('<br>') || '—'}</td>
      <td>${v.keyField ? esc(v.keyField === '__auto' ? 'Client ID / PAN / mobile' : fieldsOf(v.keyField)) + ' · ' + esc((IM_MODES.find(m=>m[0] === v.mode) || ['', v.mode])[1].split(' —')[0]) : 'Every row new'}</td>
      <td>${v.v !== c.current && imCanManage() ? `<button class="btn sm" onclick="imUseVersion('${jsq(c.id)}', ${v.v})">Make current</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`, `<button class="btn" onclick="closeModal()">Close</button>`, {wide: true});
}
function imDownloadSample(id){
  const c = imConfigs().find(x=>x.id === id); if(!c) return;
  const v = imCurrent(c); if(!v) return;
  const fields = mapImpFields(c.module);
  const fl = k => (fields.find(f=>f.k === k) || {}).l || k;
  const head = (v.headers || Object.keys(v.map || {})).filter(h=>v.map[h]);
  const guide = [[c.name + ' — sample (v' + v.v + ')'], [c.description || ''], [''], ['Column', 'Field in BOSS', 'Mandatory', 'Rule']]
    .concat(head.map(h=>[h, fl(v.map[h]), (v.required || []).indexOf(v.map[h]) >= 0 || (fields.find(f=>f.k === v.map[h]) || {}).req ? 'Yes' : '',
      v.rules && v.rules[v.map[h]] ? (v.rules[v.map[h]].kind === 'pattern' ? 'Pattern ' + v.rules[v.map[h]].pattern : v.rules[v.map[h]].kind) : '']));
  downloadXlsx([{name: 'Data', rows: [head], boldRows: [0], autoWidth: true}, {name: 'How to fill', rows: guide, boldRows: [0, 3]}],
    String(c.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') + '_template.xlsx');
}
/* "Import a file": BOSS finds the configuration (of any module) the file fits, and opens it on the import page. */
async function imSmartPick(input){
  const file = (input.files || [])[0]; input.value = '';
  if(!file) return;
  if(!imOn('mapped')){ alert('“' + imName('mapped') + '” is switched off above.'); return; }
  let book;
  try { book = await impReadAllSheets(file); } catch(e){ alert('That file could not be read: ' + ((e && e.message) || e)); return; }
  let best = null;
  (book.tables || []).forEach(tb=>{ const m = imMatch('', tb.headers); if(m && (!best || m.fit > best.fit)) best = m; });
  if(!best){ alert('No active configuration you may use fits “' + file.name + '”.\n\nSet one up with “+ New configuration”, or import it from Setup › Import and save the mapping there.'); return; }
  window._imForceConfig = best.c.id;
  window._mapImpSrc = best.c.module;
  navigate('settings', 'importback');
  await mapImpLoad(file, best.c.module);
  setTimeout(()=>{ const el = document.getElementById('imMapBanner'); if(el && el.scrollIntoView) el.scrollIntoView({block: 'center'}); }, 50);
}

/* ---- 3. the import history, all of it ------------------------------------------------- */
const imFailedKey = id => 'importFailed.' + id;
function imKindOf(h){
  if(!h) return 'other';
  if(h.module === 'Client-Wise Import') return 'client';
  if(/^Platform files/.test(h.module || '')) return 'platform';
  if(h.spUploadId) return 'swpstp';
  if(h.batchId && (DB.importBatches || []).some(b=>b.id === h.batchId)) return 'legacy';
  if(h.undoId || h.srcIds) return 'records';
  return 'other';
}
const IM_KIND_LABEL = {platform: 'Platform files', client: 'Client-wise', legacy: 'Platform (old wizard)', swpstp: 'SWP / STP', records: 'Records', other: 'Other'};
function imHistoryRows(){
  const F = window._imHist || {};
  const q = String(F.q || '').toLowerCase();
  return (DB.importHistory || []).filter(h=>h && h.id).filter(h=>{
    if(F.kind && imKindOf(h) !== F.kind) return false;
    if(F.by && h.by !== F.by) return false;
    const d = String(h.date || '').slice(0, 10);
    if(F.from && d < F.from) return false;
    if(F.to && d > F.to) return false;
    if(q && ![h.module, h.file, h.configName].some(x=>String(x || '').toLowerCase().indexOf(q) >= 0)) return false;
    return true;
  }).sort((a, b)=>String(b.date || '').localeCompare(String(a.date || '')));
}
function imHistSet(k, v){ window._imHist = Object.assign({}, window._imHist || {}, {[k]: v}); render(); }
function imUploadsOf(h){
  return (DB.assetUploads || []).filter(u=>u && ((h.uploadId && u.id === h.uploadId) || (h.batchId && u.batchId === h.batchId)));
}
function imHistoryHtml(){
  const rows = imHistoryRows();
  const F = window._imHist || {};
  const people = [...new Set((DB.importHistory || []).map(h=>h && h.by).filter(Boolean))];
  const shown = rows.slice(0, F.all ? rows.length : 50);
  return `<div class="card" id="imHistory">
    <div class="section-title" style="margin-top:0">Import history</div>
    <div class="small-note" style="margin:0 0 10px">Every import, whichever door it came in by. Open one for its details; download the rows it could not write, correct them and process them again; or delete it, which reverses it through that import’s own undo.</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
      <input placeholder="Search module, file or configuration" value="${esc(F.q || '')}" onchange="imHistSet('q', this.value)" style="min-width:220px">
      <select onchange="imHistSet('kind', this.value)"><option value="">Every kind</option>${Object.keys(IM_KIND_LABEL).map(k=>`<option value="${k}" ${F.kind === k ? 'selected' : ''}>${IM_KIND_LABEL[k]}</option>`).join('')}</select>
      <select onchange="imHistSet('by', this.value)"><option value="">Anyone</option>${people.map(p=>`<option value="${esc(p)}" ${F.by === p ? 'selected' : ''}>${esc(teamName(p))}</option>`).join('')}</select>
      <input type="date" value="${esc(F.from || '')}" onchange="imHistSet('from', this.value)" title="From">
      <input type="date" value="${esc(F.to || '')}" onchange="imHistSet('to', this.value)" title="To">
    </div>
    <div class="table-wrap"><table id="imHistTable"><thead><tr><th>When</th><th>Kind</th><th>Module</th><th>File</th><th style="text-align:right">Rows</th><th style="text-align:right">Imported</th><th style="text-align:right">Not written</th><th>Configuration</th><th>State</th><th></th></tr></thead><tbody>
      ${shown.map(h=>{ const k = imKindOf(h); const gone = h.uploadRemovedAt || (k === 'platform' && h.batchId && !imUploadsOf(h).length);
        return `<tr data-hist="${esc(h.id)}"><td>${esc(fmtDate(h.date))}<div class="small-note" style="margin:0">${esc(h.by ? teamName(h.by) : '')}</div></td>
        <td>${esc(IM_KIND_LABEL[k])}</td><td>${esc(h.module || '')}</td><td>${esc(h.file || '')}</td>
        <td style="text-align:right">${esc(h.total == null ? '' : h.total)}</td><td style="text-align:right">${esc(h.imported == null ? '' : h.imported)}</td><td style="text-align:right">${esc(h.skipped == null ? '' : h.skipped)}</td>
        <td>${h.configName ? esc(h.configName) + (h.configV ? ' v' + esc(h.configV) : '') : '<span class="small-note" style="margin:0">—</span>'}</td>
        <td>${gone ? '<span class="badge muted">Removed</span>' : '<span class="badge ok">In place</span>'}</td>
        <td style="white-space:nowrap"><button class="btn sm" onclick="imOpenHistory('${jsq(h.id)}')">Details</button></td></tr>`; }).join('')
      || `<tr><td colspan="10" class="empty">No imports${Object.keys(F).some(k=>F[k]) ? ' match these filters' : ' yet'}.</td></tr>`}
    </tbody></table></div>
    ${rows.length > shown.length ? `<div class="small-note"><a href="javascript:void(0)" onclick="imHistSet('all', true)">Show all ${rows.length}</a></div>` : ''}
  </div>`;
}
async function imOpenHistory(id){
  const h = (DB.importHistory || []).find(x=>x.id === id); if(!h) return;
  const k = imKindOf(h);
  const failed = h.failedRows ? await sget(imFailedKey(h.id), null) : null;
  const undo = typeof impUndoFor === 'function' ? impUndoFor(h) : null;
  const ups = imUploadsOf(h);
  const line = (l, v) => v === undefined || v === null || v === '' ? '' : `<tr><td style="width:40%">${esc(l)}</td><td><b>${esc(v)}</b></td></tr>`;
  const may = imMayDelete(h);
  const body = `<div id="imHistDetail" data-hist="${esc(h.id)}"><div class="table-wrap"><table><tbody>
    ${line('Kind', IM_KIND_LABEL[k])}${line('Module', h.module)}${line('File', h.file)}${line('When', fmtDate(h.date) + (h.by ? ' · ' + teamName(h.by) : ''))}
    ${line('Rows read', h.total)}${line('Imported', h.imported)}${line('Added', h.added)}${line('Updated', h.updated)}${line('Already up to date', h.unchanged)}
    ${line('Not written (skipped / refused / conflicts)', h.skipped)}${line('Matching conflicts', h.conflicts)}${line('Into a family', h.family)}
    ${line('Fields written', h.fieldsIn)}${line('Fields left empty', h.fieldsOut)}
    ${line('Configuration', h.configName ? h.configName + ' v' + (h.configV || '') : '')}
    ${line('Reversible', undo ? (undo.created || []).length + ' created, ' + (undo.updated || []).length + ' changed' : '')}
    ${ups.length ? line('Uploads', ups.map(u=>u.platform + ' · ' + u.product + ' · v' + u.version).join(', ')) : ''}
    ${h.uploadRemovedAt ? line('Removed', fmtDate(h.uploadRemovedAt) + (h.uploadRemovedBy ? ' · ' + teamName(h.uploadRemovedBy) : '')) : ''}
  </tbody></table></div>
  ${failed && (failed.rows || []).length ? `<div class="section-title">Rows not written (${failed.rows.length})</div>
    <div class="table-wrap" style="max-height:220px;overflow:auto"><table><thead><tr><th>Row</th><th>What happened</th><th>Why</th></tr></thead><tbody>
    ${failed.rows.slice(0, 50).map(r=>`<tr><td>${esc(r.n)}</td><td>${esc(r.verdict)}</td><td class="small-note" style="margin:0">${esc(r.why)}</td></tr>`).join('')}</tbody></table></div>` : ''}
  ${k === 'platform' || k === 'legacy' ? `<div class="small-note">What each platform file held against what BOSS kept is on <a href="javascript:void(0)" class="cell-link" onclick="closeModal(); window._impMapSection='reports'; navigate('settings','importmaps')">Import comparison</a>.</div>` : ''}
  ${!may.ok && may.why ? `<div class="small-note">${esc(may.why)}</div>` : ''}</div>`;
  openModal('Import — ' + esc(h.file || h.module || ''), body, `<button class="btn" onclick="closeModal()">Close</button>
    ${failed && (failed.rows || []).length ? `<button class="btn" onclick="imDownloadFailed('${jsq(h.id)}')">⬇ Error report</button>
      ${imOn('mapped') ? `<button class="btn" id="imReprocess" onclick="imReprocess('${jsq(h.id)}')">Reprocess failed rows</button>` : ''}` : ''}
    ${may.ok ? `<button class="btn danger" id="imDelete" onclick="imDeleteBatch('${jsq(h.id)}')">Delete this import…</button>` : ''}`, {wide: true});
}
/* Who may delete an import, and how: through the import's own reverser. */
function imMayDelete(h){
  const k = imKindOf(h);
  if(k === 'swpstp'){
    const u = (DB.systematicUploads || []).find(x=>x.id === h.spUploadId);
    if(!(typeof spCan === 'function' && spCan())) return {ok: false, why: 'Removing an SWP / STP upload needs Upload on Multi Assets.'};
    return u && !u.deletedAt ? {ok: true} : {ok: false, why: 'Its upload has already been removed.'};
  }
  if(k === 'records'){
    const p = typeof impUndoPlan === 'function' ? impUndoPlan(h.id) : null;
    return p && (p.can || !p.undo) ? {ok: true} : {ok: false, why: (p && p.why) || ''};
  }
  if(k === 'platform' || k === 'client' || k === 'legacy'){
    if(!(typeof maCanUpload === 'function' && maCanUpload())) return {ok: false, why: 'Deleting a platform import needs Upload on Multi Assets.'};
    if(!(isAdmin() || can('Import', 'delete') || can('CMS', 'delete'))) return {ok: false, why: 'Deleting a platform import needs Delete permission (or ' + BOSS_ADMIN_LABEL().replace(' only', '') + ').'};
    if(k === 'client') return h.uploadRemovedAt ? {ok: false, why: 'Its upload has already been removed.'} : {ok: true};
    if(k === 'legacy') return {ok: true};
    return imUploadsOf(h).length ? {ok: true} : {ok: false, why: 'Its uploads have already been removed.'};
  }
  return {ok: false, why: 'This line was written by an import that kept no record of what it did, so it cannot be reversed from here.'};
}
async function imDeleteBatch(id){
  const h = (DB.importHistory || []).find(x=>x.id === id); if(!h) return;
  const may = imMayDelete(h);
  if(!may.ok){ alert(may.why || 'You may not delete this import.'); return; }
  const k = imKindOf(h);
  if(k === 'records'){ closeModal(); askDeleteImport(id); return; }
  if(k === 'swpstp'){ closeModal(); await spRemove(h.spUploadId); return; }
  /* One client's import: the client's own delete dialog, with this upload ticked — it removes only that client's rows. */
  if(k === 'client'){ closeModal(); if(typeof cwdOpen === 'function'){ cwdOpen(h.clientId); if(typeof cwd !== 'undefined' && cwd && h.uploadId){ cwd.sel.add('u:' + h.uploadId); cwdDraw(); } } return; }
  if(k === 'legacy'){ closeModal(); if(typeof maRemoveLegacyBatch === 'function') await maRemoveLegacyBatch(h.batchId); return; }
  const ups = imUploadsOf(h);
  const typed = prompt('Delete this import: ' + ups.length + ' upload(s) — ' + ups.map(u=>u.platform + ' · ' + u.product + ' · ' + (MA_KIND_LABEL[u.kind] || u.kind) + ' v' + u.version).join(', ')
    + '.\n\nTheir holdings and SIPs leave every screen, and the version before each comes back. The history keeps the line, marked removed. This cannot be undone.\n\nType DELETE to confirm.');
  if(typed !== 'DELETE') return;
  closeModal();
  await imRemoveUploads(ups.map(u=>u.id), h.file || h.module);
}
/* maRemoveUpload's own steps, for several uploads at once and one sync at the end. */
async function imRemoveUploads(ids, what){
  const set = new Set(ids);
  const gone = (DB.assetUploads || []).filter(u=>set.has(u.id));
  if(!gone.length) return;
  DB.assetUploads = (DB.assetUploads || []).filter(u=>!set.has(u.id));
  await save('assetUploads');
  await maMarkHistoryRemoved(gone.map(u=>u.id));
  for(const u of gone){ delete DB[maRowsKey(u.id)]; await sdel(maRowsKey(u.id)); if(u.hasFile) await sdel(maFileKey(u.id)); }
  maInvalidate();
  await logAudit('Import', gone[0].batchId || gone[0].id, 'Import deleted from Import Management', gone.map(u=>({field: 'Upload', oldValue: u.platform + ' · ' + u.product + ' · ' + (MA_KIND_LABEL[u.kind] || u.kind) + ' v' + u.version + ' · ' + u.file, newValue: ''})));
  await maSyncCrm();
  render();
  alert(gone.length + ' upload(s) of “' + what + '” removed.');
}
/* The rows a records import could not write, kept with its history line. */
async function imKeepFailed(histId, plan, file){
  const bad = (plan.rows || []).filter(r=>r.verdict === 'fail' || r.verdict === 'skip' || r.verdict === 'conflict');
  if(!bad.length) return 0;
  const headers = (plan.read && plan.read.headers) || [];
  const raw = (plan.read && plan.read.rows) || [];
  const out = {headers, file, srcId: plan.srcId, at: new Date().toISOString(),
    rows: bad.map(r=>({n: r.n, verdict: r.verdict === 'fail' ? 'Refused' : r.verdict === 'conflict' ? 'Matching conflict' : 'Skipped',
      why: (r.issues && r.issues.length ? r.issues.join('; ') : r.note) || '', cells: raw[r.n - 2] || []}))};
  DB[imFailedKey(histId)] = out;
  if(await sset(imFailedKey(histId), out) === false) return 0;
  return bad.length;
}
async function imDownloadFailed(id){
  const h = (DB.importHistory || []).find(x=>x.id === id); if(!h) return;
  const f = await sget(imFailedKey(id), null);
  if(!f || !(f.rows || []).length){ alert('No rows were kept for this import.'); return; }
  const rows = [['Row in the file', 'What happened', 'Why'].concat(f.headers)].concat(f.rows.map(r=>[r.n, r.verdict, r.why].concat(r.cells || [])));
  downloadXlsx([{name: 'Rows not imported', rows, boldRows: [0], autoWidth: true}],
    'BOSS_import_errors_' + String(h.file || h.module || id).replace(/\.[^.]+$/, '').replace(/[^\w\-]+/g, '_') + '.xlsx');
}
/* Reprocess: the failed rows, as a sheet of their own, back on the import page — correct the mapping or
   the configuration and import them; the key matches what is already here rather than doubling it. */
async function imReprocess(id){
  const h = (DB.importHistory || []).find(x=>x.id === id); if(!h) return;
  if(!imOn('mapped')){ alert('“' + imName('mapped') + '” is switched off.'); return; }
  const f = await sget(imFailedKey(id), null);
  if(!f || !(f.rows || []).length){ alert('No rows were kept for this import.'); return; }
  const src = exportSource(f.srcId);
  if(!src || !importMay(src)){ alert('You do not have Import permission on ' + ((src && src.label) || f.srcId) + '.'); return; }
  closeModal();
  const read = {name: 'Failed rows', headers: f.headers.slice(), rows: f.rows.map(r=>(r.cells || []).slice())};
  window._mapImpSrc = f.srcId;
  navigate('settings', 'importback');
  mapImp = {srcId: f.srcId, file: (h.file || 'import') + ' — failed rows', read, map: mapImpAuto(read.headers, mapImpFields(f.srcId)),
    keyField: f.srcId === 'clients' ? '__auto' : '', mode: f.srcId === 'clients' ? 'update' : 'add', tables: [read], sheet: read.name, reprocessOf: h.id};
  if(h.configId && imConfigs().some(c=>c.id === h.configId)) window._imForceConfig = h.configId;
  imApplyConfig(mapImp);
  render();
  setTimeout(()=>{ const el = document.getElementById('imMapBanner'); if(el && el.scrollIntoView) el.scrollIntoView({block: 'center'}); }, 50);
}

/* ---- the page --------------------------------------------------------------------------- */
const IM_TABS = [['imports', 'All imports'], ['configs', 'Configurations'], ['history', 'Import history']];
function renderSettingsImportMgmt(){
  const tab = IM_TABS.some(t=>t[0] === window._imTab) ? window._imTab : 'imports';
  return `<div id="imPage">
    <div class="section-title" style="margin-top:0">Import Management</div>
    <p class="small-note" style="margin-top:0">Every way data comes into BOSS from a file — what each import reads, where it lands and which modules use it; the configurations that recognise a file by its columns; and every import ever run.</p>
    <div class="tabs" style="margin:0 0 14px">${IM_TABS.map(([id, l])=>`<div class="tab ${tab === id ? 'active' : ''}" data-imtab="${id}" onclick="window._imTab='${id}'; render()">${l}</div>`).join('')}</div>
    ${tab === 'imports' ? imImportsHtml() : tab === 'configs' ? imConfigsHtml() : imHistoryHtml()}
  </div>`;
}
function imImportsHtml(){
  const canEdit = imCanManage();
  const st = id => imOn(id) ? '<span class="badge ok">On</span>' : '<span class="badge muted">Off</span>';
  const counts = {};
  (DB.importHistory || []).forEach(h=>{ const k = imKindOf(h); counts[k] = (counts[k] || 0) + 1; });
  const doorRuns = {platform_upload: counts.platform, client_wise: counts.client, mapped: counts.records};
  return `<div class="card" id="imDoors"><div class="section-title" style="margin-top:0">Imports</div>
    <div class="table-wrap"><table><thead><tr><th>Import</th><th>Module / category</th><th>Scope</th><th>Template and mapping</th><th>Mandatory · validation</th><th>Duplicates · update rule</th><th>Writes → read by</th><th>Permission</th><th>Status</th><th></th></tr></thead><tbody>
    ${IM_DOORS.map(d=>`<tr data-door="${esc(d.id)}"><td><b>${esc(d.name)}</b><div class="small-note" style="margin:0">${esc(d.where)}</div>${doorRuns[d.id] ? `<div class="small-note" style="margin:0">${doorRuns[d.id]} run(s) in the history</div>` : ''}</td>
      <td>${esc(d.module)}<div class="small-note" style="margin:0">${esc(d.category)}</div></td><td>${esc(d.scope)}</td>
      <td class="small-note">${esc(d.template)}<br>${esc(d.mapping)}</td><td class="small-note">${esc(d.mandatory)}<br>${esc(d.validation)}</td>
      <td class="small-note">${esc(d.duplicates)}<br><b>${esc(d.update)}</b></td><td class="small-note">${esc(d.writes)} → ${esc(d.readBy)}</td><td class="small-note">${esc(d.adminOnly ? BOSS_ADMIN_LABEL() : d.perm)}</td>
      <td>${d.canOff ? st(d.id) : '<span class="badge ok">Always on</span>'}</td>
      <td style="white-space:nowrap">${d.canOff && canEdit ? `<button class="btn sm ghost" onclick="imToggle('${d.id}')">${imOn(d.id) ? 'Switch off' : 'Switch on'}</button>` : ''}${d.go ? `<button class="btn sm ghost" onclick="${d.go}">Open</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div></div>
    <div class="card" id="imReaders" style="margin-top:14px"><div class="section-title" style="margin-top:0">Built-in platform readers</div>
    <div class="small-note" style="margin:0 0 8px">The layouts BOSS knows column by column, in the order it tries them — after your own Import templates, which always come first. A reader switched off refuses its file with the reason; set up an Import template for that layout and the template reads it instead.</div>
    <div class="table-wrap"><table><thead><tr><th>Reader</th><th>Category / platform</th><th>Report</th><th>File</th><th>Columns</th><th>Status</th><th></th></tr></thead><tbody>
    ${imReaders().map(r=>`<tr data-reader="${esc(r.id)}"><td><b>${esc(r.name)}</b></td><td>${esc(r.cat)}</td><td>${esc(r.kind)}</td><td>${esc(r.file)}</td>
      <td class="small-note">${r.mapped ? 'Built in; column names can be changed (Setup › Platform Import Mapping)' : 'Built in'}</td><td>${st(r.id)}</td>
      <td>${canEdit ? `<button class="btn sm ghost" onclick="imToggle('${jsq(r.id)}')">${imOn(r.id) ? 'Switch off' : 'Switch on'}</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div></div>`;
}
function imConfigsHtml(){
  const canEdit = imCanManage();
  const list = imConfigs().slice().sort((a, b)=>String(a.module).localeCompare(String(b.module)) || String(a.name).localeCompare(String(b.name)));
  const mode = m => (IM_MODES.find(x=>x[0] === m) || ['', m || 'Insert only'])[1].split(' —')[0];
  return `<div class="card" id="imConfigs">
    <div class="between" style="flex-wrap:wrap;gap:8px"><div><div class="section-title" style="margin-top:0">Module import configurations</div>
      <div class="small-note" style="margin:0">A spreadsheet layout for a module, set up once: its columns, mandatory fields, rules, duplicates and update rule. A file whose columns fit is recognised by itself.</div></div>
      <div class="row" style="gap:6px">
        <input type="file" id="imSmartFile" accept=".xlsx,.xls,.xlsm,.csv,.tsv,.txt" style="display:none" onchange="imSmartPick(this)">
        <button class="btn" onclick="document.getElementById('imSmartFile').click()">⬆ Import a file — BOSS finds the configuration</button>
        ${canEdit ? `<button class="btn primary" id="imNewBtn" onclick="imOpenEditor()">+ New configuration</button>` : ''}</div></div>
    <div class="table-wrap" style="margin-top:12px"><table id="imConfigTable"><thead><tr><th>Import</th><th>Module</th><th>Category · scope</th><th>Version</th><th>Mapping</th><th>Duplicates · update</th><th>Who</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map(c=>{ const v = imCurrent(c) || {}; const src = exportSource(c.module) || {};
      return `<tr data-cfg="${esc(c.id)}"><td><b>${esc(c.name)}</b>${c.description ? `<div class="small-note" style="margin:0">${esc(c.description)}</div>` : ''}</td>
        <td>${esc(src.label || c.module)}</td><td>${esc(c.category || '—')}<div class="small-note" style="margin:0">${esc((IM_SCOPES.find(s=>s[0] === c.scope) || ['', 'Module-wide'])[1])}</div></td>
        <td>v${esc(v.v || '—')}${(c.versions || []).length > 1 ? ` <a href="javascript:void(0)" class="cell-link" onclick="imShowVersions('${jsq(c.id)}')">of ${c.versions.length}</a>` : ''}</td>
        <td>${Object.values(v.map || {}).filter(Boolean).length} mapped · ${(v.required || []).length} mandatory · ${Object.keys(v.rules || {}).length} rule(s)</td>
        <td>${esc(v.keyField ? (v.keyField === '__auto' ? 'Client ID / PAN / mobile' : v.keyField) + ' · ' + mode(v.mode) : 'Every row new')}</td>
        <td class="small-note">${(c.roles || []).length ? esc(c.roles.join(', ')) : 'Import on the module'}</td>
        <td>${c.active === false ? '<span class="badge muted">Inactive</span>' : '<span class="badge ok">Active</span>'}</td>
        <td style="white-space:nowrap">${canEdit ? `<button class="btn sm" onclick="imOpenEditor('${jsq(c.id)}')">Edit</button>
          <button class="btn sm ghost" onclick="imCopyConfig('${jsq(c.id)}')">Copy</button>
          <button class="btn sm ghost" onclick="imToggleConfig('${jsq(c.id)}')">${c.active === false ? 'Activate' : 'Deactivate'}</button>` : ''}
          <button class="btn sm ghost" onclick="imShowVersions('${jsq(c.id)}')">Versions</button>
          <button class="btn sm ghost" onclick="imDownloadSample('${jsq(c.id)}')">⬇ Sample</button>
          ${canEdit ? `<button class="btn sm ghost" style="color:var(--danger)" onclick="imDeleteConfig('${jsq(c.id)}')">Delete</button>` : ''}</td></tr>`; }).join('')
      || `<tr><td colspan="9" class="empty">No configurations yet. Create one with “+ New configuration”, or map a sheet on Setup › Import and save the mapping.</td></tr>`}
    </tbody></table></div></div>
    <div class="card" style="margin-top:14px"><div class="section-title" style="margin-top:0">Platform and category templates (AUM / SIP files)</div>
      <div class="small-note" style="margin:0 0 6px">The same idea for platform files — categories, platforms and report layouts with versions — read before the built-in readers.</div>
      ${typeof itSectionHtml === 'function' ? itSectionHtml() : ''}</div>`;
}
