/* =====================================================================
   DYNAMIC IMPORT TEMPLATES (26-11-2026)

   Setup › Platform Import Mapping › Import templates. An authorised user
   (Setup › manage module settings) brings in a new category or platform
   without a release:

     1. creates a template — a name, a description, the category (one of
        BOSS's or a new one), the platform (one of BOSS's or a new one),
        Client-Wise / Platform-Wise / both, Holdings or SIPs;
     2. uploads a sample Excel / CSV: BOSS finds the sheet and the heading
        row, reads each column's name and kind of data (text, number, date,
        PAN, mobile, e-mail, ISIN, %), and suggests the BOSS field it maps
        to;
     3. corrects the mapping and ticks which fields are required, and saves.

   Every save that changes the layout or the mapping is a new VERSION; the
   older ones stay and any can be made current again. A template can be
   switched off, copied to start another (no setup repeated), and its sample
   downloaded. Categories and platforms can be switched off too — their
   data stays, they leave the upload pages.

   THE ENGINE (itRead) is the same for every template: it looks for the
   template's column names in any sheet of the uploaded file (in any order,
   under any title lines), maps each row by column NAME, and validates it —
   required fields, numbers, dates, PAN / e-mail / mobile formats, total and
   note lines, duplicates — then hands the rows to the ordinary upload
   (maCreateUpload: client matching, versions, dashboards, history). It runs
   first wherever an Excel is read for a platform (the upload matrix,
   Client-Wise Import, and "Import a file" here, which finds the template by
   itself), so a configured template wins over the built-in readers.

   Stored: templates in the importTemplates store (DB.importTemplates);
   new categories in DB.config.importCategories; platforms in
   DB.config.assetPlatforms (as before). Only a sample's column names and
   kinds are kept — never its rows, which are usually a real client's.
   ===================================================================== */

/* ---- the BOSS fields a column can be mapped to --------------------------- */
const IT_FIELDS = {
  common: [
    ['client_name', 'Client name'], ['pan', 'PAN'], ['client_id', 'Client / account code'], ['mobile', 'Mobile'], ['email', 'E-mail'],
    ['security_name', 'Scheme / product / fund name'], ['isin', 'ISIN'], ['identifier', 'Folio / account / policy no.'],
    ['asset_class', 'Asset class'], ['category', 'Category / sub-type'], ['start_date', 'Start / investment date'], ['end_date', 'End / maturity date'],
    ['as_of', 'As-on / valuation date'],
  ],
  aum: [['quantity', 'Units / quantity'], ['avg_cost', 'Average cost / NAV'], ['invested', 'Invested amount'], ['current_price', 'Current NAV / price'],
    ['current_value', 'Current value'], ['gain_loss', 'Gain / loss'], ['return_pct', 'Return %'], ['xirr', 'XIRR %']],
  sip: [['sip_amount', 'SIP amount'], ['monthly_amount', 'Monthly amount'], ['frequency', 'Frequency'], ['sip_day', 'SIP date / day'], ['status', 'SIP status']],
};
const IT_IDENTITY = ['client_name', 'pan', 'client_id'];
const IT_NUMERIC = new Set(['quantity', 'avg_cost', 'invested', 'current_price', 'current_value', 'gain_loss', 'return_pct', 'xirr', 'sip_amount', 'monthly_amount']);
const IT_DATES = new Set(['start_date', 'end_date', 'as_of']);
function itFieldsFor(kind){ return IT_FIELDS.common.concat(kind === 'sip' ? IT_FIELDS.sip : IT_FIELDS.aum); }
function itFieldLabel(k){ const f = IT_FIELDS.common.concat(IT_FIELDS.aum, IT_FIELDS.sip).find(x=>x[0] === k); return f ? f[1] : k; }
/* What a heading most likely is, most specific first. Only a suggestion: the mapping is the user's. */
const IT_GUESS = [
  ['pan', /\bpan\b/], ['isin', /\bisin\b/], ['email', /e-?mail/], ['mobile', /mobile|phone|contact\s*no/],
  ['client_id', /client\s*(code|id)|\bucc\b|investor\s*(code|id)|account\s*code|customer\s*id/],
  ['identifier', /folio|account\s*(no|number)|policy\s*(no|number)|demat|contract\s*no/],
  ['client_name', /^(client|investor|customer|holder|policy\s*holder|account\s*holder|applicant)(\s*name)?\b|^name$|full\s*name/],
  ['xirr', /xirr|cagr/], ['return_pct', /abs(olute)?\.?\s*return|return\s*%|gain\s*%|%\s*gain/],
  ['sip_amount', /sip\s*amount|instal+ment\s*amount|sip\s*instal+ment/], ['monthly_amount', /monthly/], ['frequency', /frequency/],
  ['sip_day', /sip\s*(date|day)|debit\s*(date|day)/],
  ['as_of', /as\s*on|valuation\s*date|report\s*date|nav\s*date|statement\s*date/],
  ['start_date', /start|inception|commencement|date\s*of\s*investment|investment\s*date|reg(istration)?\.?\s*date|purchase\s*date|open(ing)?\s*date/],
  ['end_date', /end\s*date|maturity|expiry/],
  ['current_price', /current\s*(nav|price)|market\s*price|latest\s*nav|\bltp\b|^nav$/],
  ['current_value', /current\s*value|market\s*value|valuation|fund\s*value|present\s*value|\baum\b|portfolio\s*value/],
  ['avg_cost', /avg|average\s*(cost|nav|price)|buy\s*price|unit\s*cost|purchase\s*nav/],
  ['invested', /\binvest(ed|ment)s?\b|cost\s*value|purchase\s*value|total\s*cost|premium\s*paid|buy\s*value|amount\s*paid|principal/],
  ['gain_loss', /gain|p\s*&\s*l|profit|loss/], ['quantity', /units|\bqty\b|quantity|shares/],
  ['asset_class', /asset\s*(class|type)/], ['category', /category|sub\s*type|scheme\s*type/], ['status', /status/],
  ['security_name', /scheme|fund\s*name|fund$|security|stock|scrip|product|plan\s*name|strategy|instrument|description|holding|company/],
];
function itGuess(header, kind, used){
  const h = String(header || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const allowed = new Set(itFieldsFor(kind).map(f=>f[0]));
  for(const [k, rx] of IT_GUESS){ if(allowed.has(k) && !used.has(k) && rx.test(h)) return k; }
  return '';
}
const itNorm = s => String(s == null ? '' : s).toLowerCase().replace(/[₹%()]/g, ' ').replace(/[^a-z0-9]+/g, '');

/* ---- reading a sheet ---------------------------------------------------- */
function itCells(sh){
  return (sh.rows || []).map(r=>Array.from(r || [], v=>v === undefined || v === null ? '' : (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim())));
}
/* A number as a statement writes one: 1,23,456.78 · (500) · -12 · ₹ 1,000 · 12.5% — not "F-1" or "SGB 2026". */
const itIsNum = v => { const t = String(v == null ? '' : v).trim(); if(!t) return false;
  if(!/^[(\-−+]?\s*(rs\.?|inr|₹)?\s*[\d,]*\.?\d+\s*%?\s*\)?$/i.test(t)) return false;
  const n = MaExtract.parseNumber(t.replace(/%$/, '')); return n !== null && !isNaN(n); };
/* The heading row: the first row with the most text cells that is followed by data. */
function itFindHeader(rows){
  let best = -1, bestScore = 0;
  const lim = Math.min(rows.length, 60);
  for(let i = 0; i < lim; i++){
    const r = rows[i];
    const text = r.filter(c=>c && !itIsNum(c)).length;
    if(text < 2) continue;
    const next = rows.slice(i + 1, i + 6).find(x=>x.some(c=>c));
    if(!next) continue;
    const filled = next.filter(c=>c).length;
    const score = text + (filled >= Math.min(2, text) ? 1 : 0) - (r.filter(c=>c).length - text) * 0.5;
    if(score > bestScore){ bestScore = score; best = i; }
  }
  return best;
}
function itDetectType(header, values){
  const v = values.map(x=>String(x || '').trim()).filter(Boolean);
  const h = String(header || '').toLowerCase();
  if(!v.length) return /date/.test(h) ? 'date' : 'text';
  const share = test => v.filter(test).length / v.length;
  if(share(x=>/^[\w.+\-]+@[\w\-]+(\.[\w\-]+)+$/.test(x)) >= 0.7) return 'email';
  if(share(x=>/^[A-Z]{5}\d{4}[A-Z]$/i.test(x)) >= 0.7) return 'pan';
  if(share(x=>/^IN[A-Z0-9]{10}$/i.test(x)) >= 0.7) return 'isin';
  if(share(x=>/^(\+?91[\s\-]?)?[6-9]\d{9}$/.test(x.replace(/\s/g, ''))) >= 0.7) return 'mobile';
  if(share(x=>/^\d{4}-\d{2}-\d{2}/.test(x) || /^\d{1,2}[\-\/. ][A-Za-z0-9]{1,9}[\-\/. ]\d{2,4}$/.test(x)) >= 0.7) return 'date';
  if(/date|as on/.test(h) && share(x=>/^\d{5}(\.\d+)?$/.test(x) && Number(x) > 20000 && Number(x) < 80000) >= 0.7) return 'date';
  if(share(x=>/%$/.test(x)) >= 0.7 || (/%|percent|xirr|return/.test(h) && share(itIsNum) >= 0.7)) return 'percent';
  if(share(itIsNum) >= 0.7) return 'number';
  return 'text';
}
/* Everything a template editor needs from a sample: per sheet, its heading row, columns, kinds. */
async function itReadSample(file){
  const book = await workbookSheets(file);
  return (book.sheets || []).map((sh, si)=>{
    const rows = itCells(sh);
    const hi = itFindHeader(rows);
    return {index: si, name: sh.name || ('Sheet ' + (si + 1)), rows, headerRow: hi};
  }).filter(s=>s.rows.length);
}
function itColumnsOf(sheet, headerRow, kind, prevMap){
  const H = (sheet.rows[headerRow] || []);
  const data = sheet.rows.slice(headerRow + 1, headerRow + 30).filter(r=>r.some(c=>c));
  const used = new Set();
  const cols = [];
  H.forEach((h, ci)=>{
    if(!h) return;
    const vals = data.map(r=>r[ci]).filter(x=>x !== undefined);
    const type = itDetectType(h, vals);
    let field = prevMap && prevMap[itNorm(h)] !== undefined ? prevMap[itNorm(h)] : itGuess(h, kind, used);
    if(field) used.add(field);
    cols.push({header: h, type, field, samples: vals.filter(Boolean).slice(0, 3)});
  });
  return cols;
}

/* ---- the store ------------------------------------------------------------ */
function itTemplates(){ return (DB.importTemplates || []).filter(t=>t && !t.deletedAt); }
function itCurrent(t){ return (t.versions || []).find(v=>v.v === t.current) || (t.versions || [])[(t.versions || []).length - 1] || null; }
function itCan(){ return typeof canAdmin === 'function' && canAdmin('manageModuleSettings'); }
async function itSaveStore(){ await save('importTemplates'); }

/* ---- categories ------------------------------------------------------------ */
function itCategories(){ return ((DB.config || {}).importCategories || []).filter(c=>c && c.key); }
/* A category the firm created joins MA_PRODUCTS and its labels, so every screen that lists categories lists it. */
function itSyncCategories(){
  if(typeof MA_PRODUCTS === 'undefined') return;
  itCategories().forEach(c=>{
    if(MA_PRODUCTS.indexOf(c.key) < 0){ const at = MA_PRODUCTS.indexOf('Other'); MA_PRODUCTS.splice(at < 0 ? MA_PRODUCTS.length : at, 0, c.key); }
    MA_PRODUCT_LABEL[c.key] = c.label;
    MA_DEFAULT_ASSET[c.key] = c.asset || c.label;
    if(typeof MD_PRODUCT_NAME !== 'undefined') MD_PRODUCT_NAME[c.key] = c.label;
  });
}
function itCategoryActive(key){ const c = ((DB.config || {}).categoryState || {})[key]; return !(c && c.inactive); }
function itProductLabel(k){ return (typeof MA_PRODUCT_LABEL !== 'undefined' && MA_PRODUCT_LABEL[k]) || k; }
function itPlatformId(product, name){ return maKey(product + ' ' + name).replace(/\s+/g, '-'); }

/* ---- the engine ------------------------------------------------------------ */
/* Where a template's columns are in a file: the sheet and row holding most of its mapped column
   names (any order, any title lines above), and each mapped column's position there. */
function itLocate(sheets, ver){
  const want = ver.columns.filter(c=>c.field).map(c=>itNorm(c.header));
  if(!want.length) return null;
  let best = null;
  sheets.forEach((rows, si)=>{
    const lim = Math.min(rows.length, 80);
    for(let i = 0; i < lim; i++){
      const norm = rows[i].map(itNorm);
      const hits = want.filter(h=>norm.indexOf(h) >= 0).length;
      const ratio = hits / want.length;
      if(hits >= Math.min(2, want.length) && ratio >= 0.75 && (!best || ratio > best.ratio)) best = {si, row: i, ratio, norm};
    }
  });
  if(!best) return null;
  const pos = {};
  ver.columns.forEach(c=>{ if(!c.field) return; const i = best.norm.indexOf(itNorm(c.header)); if(i >= 0) pos[c.field] = i; });
  return Object.assign(best, {pos});
}
function itDate(v){
  const t = String(v || '').trim();
  if(!t) return null;
  if(/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  if(/^\d{5}(\.\d+)?$/.test(t) && Number(t) > 20000 && Number(t) < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(Number(t)) * 86400000).toISOString().slice(0, 10);
  return (typeof impDate === 'function' && impDate(t)) || MaExtract.parseDate(t) || null;
}
/* The rows of one file, read by one template version: rows for the upload plus an account of every line. */
function itApply(t, ver, sheets, loc, ctx){
  ctx = ctx || {};
  const rows = sheets[loc.si];
  const kind = t.kind === 'sip' ? 'sip' : 'aum';
  const clientWise = ctx.mode === 'client';
  const req = new Set(ver.required || []);
  const out = [], issues = [];
  const seen = new Set();
  let skipped = 0, failed = 0;
  /* The date the figures are true of, from a title line above the headings when no column gives it. */
  let asOfTitle = null;
  rows.slice(0, loc.row).forEach(r=>r.forEach(c=>{ const m = /(?:as\s*on|as\s*of|report\s*date|valuation\s*date|statement\s*date)\s*:?\s*([0-9A-Za-z\-\/., ]{6,20}\d)/i.exec(c); if(m && !asOfTitle) asOfTitle = itDate(m[1].trim()); }));
  for(let i = loc.row + 1; i < rows.length; i++){
    const r = rows[i];
    const line = i + 1;
    if(!r.some(c=>c)) continue;
    const get = k => loc.pos[k] === undefined ? '' : String(r[loc.pos[k]] || '').trim();
    const mappedVals = Object.keys(loc.pos).map(get).filter(Boolean);
    if(!mappedVals.length){ skipped++; issues.push({line, status: 'skipped', reason: 'note line (nothing in the mapped columns)'}); continue; }
    if(r.some(c=>/^(grand\s*)?total\b|^sub\s*-?\s*total\b/i.test(c))){ skipped++; issues.push({line, status: 'skipped', reason: 'total line'}); continue; }
    if(itNorm(r.join('')) === itNorm(rows[loc.row].join(''))){ skipped++; issues.push({line, status: 'skipped', reason: 'heading repeated'}); continue; }
    if(r.filter(c=>c).length === 1 && !Object.keys(loc.pos).some(k=>IT_NUMERIC.has(k) && itIsNum(get(k)))){ skipped++; issues.push({line, status: 'skipped', reason: 'note line'}); continue; }
    const v = {}, errs = [], warns = [];
    Object.keys(loc.pos).forEach(k=>{
      const raw = get(k);
      if(raw === '') return;
      if(IT_NUMERIC.has(k)){
        const n = MaExtract.parseNumber(raw.replace(/%$/, ''));
        if(n === null || isNaN(n)) errs.push(itFieldLabel(k) + ' “' + raw.slice(0, 30) + '” is not a number');
        else v[k] = n;
      } else if(IT_DATES.has(k)){
        const d = itDate(raw);
        if(!d) errs.push(itFieldLabel(k) + ' “' + raw.slice(0, 30) + '” is not a date');
        else v[k] = d;
      } else if(k === 'pan'){
        const p = raw.toUpperCase().replace(/\s/g, '');
        if(/^[A-Z]{5}\d{4}[A-Z]$/.test(p)) v.pan = p; else warns.push('PAN “' + raw.slice(0, 20) + '” is not a valid PAN — left out');
      } else if(k === 'email'){
        if(/^[\w.+\-]+@[\w\-]+(\.[\w\-]+)+$/.test(raw)) v.email = raw.toLowerCase(); else warns.push('e-mail “' + raw.slice(0, 30) + '” left out');
      } else if(k === 'mobile'){
        const m = raw.replace(/\D/g, '').slice(-10);
        if(/^[6-9]\d{9}$/.test(m)) v.mobile = m; else warns.push('mobile “' + raw.slice(0, 20) + '” left out');
      } else v[k] = raw;
    });
    req.forEach(k=>{ if(v[k] === undefined || v[k] === '') errs.push(itFieldLabel(k) + ' is required and is blank'); });
    if(!clientWise && !IT_IDENTITY.some(k=>v[k])) errs.push('no client name, PAN or client code — whose line is it?');
    if(kind === 'aum' && v.current_value === undefined && v.invested === undefined && !(v.quantity !== undefined && v.current_price !== undefined))
      errs.push('no current value or invested amount');
    if(kind === 'sip' && v.sip_amount === undefined && v.monthly_amount === undefined) errs.push('no SIP amount');
    if(errs.length){ failed++; issues.push({line, status: 'failed', reason: errs.join('; ')}); continue; }
    if(kind === 'aum' && v.current_value === undefined && v.quantity !== undefined && v.current_price !== undefined) v.current_value = Math.round(v.quantity * v.current_price * 100) / 100;
    if(kind === 'aum' && v.gain_loss === undefined && v.current_value !== undefined && v.invested !== undefined) v.gain_loss = Math.round((v.current_value - v.invested) * 100) / 100;
    const who = clientWise ? 'client' : (v.pan || maKey(v.client_id || '') || maKey(v.client_name || ''));
    const dupKey = [who, maKey(v.identifier || ''), String(v.isin || '').toUpperCase() || maKey(v.security_name || ''), kind === 'sip' ? (v.start_date || '') + '|' + (v.sip_amount || '') : ''].join('|');
    if(seen.has(dupKey)){ skipped++; issues.push({line, status: 'skipped', reason: 'duplicate of an earlier line in the file'}); continue; }
    seen.add(dupKey);
    if(!v.security_name) v.security_name = t.platform + ' ' + itProductLabel(t.product);
    if(!v.as_of && asOfTitle) v.as_of = asOfTitle;
    const src = {}; (rows[loc.row] || []).forEach((h, ci)=>{ if(h && r[ci] !== '' && r[ci] !== undefined) src[h] = r[ci]; });
    const cd = {}; if(v.mobile) cd.mobile = v.mobile; if(v.email) cd.email = v.email;
    const rec = Object.assign({}, v, {cd, extra: {format: 'tpl', template: t.name, templateId: t.id, version: ver.v, src}});
    delete rec.mobile; delete rec.email;
    if(kind === 'sip' && typeof MaExtract.completeSip === 'function') MaExtract.completeSip(rec);
    out.push(rec);
    if(warns.length) issues.push({line, status: 'imported', reason: warns.join('; ')});
  }
  const summary = {template: t.name, version: ver.v, sheet: loc.si, headerRow: loc.row + 1, match: Math.round(loc.ratio * 100), imported: out.length, failed, skipped, issues};
  return {rows: out, summary};
}
/* Which template a file is: the best-matching active template (of this platform, when the upload
   names one), its current version — or the one asked for. */
async function itRead(file, kind, hint){
  hint = hint || {};
  const all = itTemplates().filter(t=>t.active !== false && itCategoryActive(t.product));
  if(!all.length && !hint.templateId) return null;
  let book; try { book = await workbookSheets(file); } catch(e){ return null; }
  const sheets = (book.sheets || []).map(itCells);
  let pool = hint.templateId ? itTemplates().filter(t=>t.id === hint.templateId) : all;
  if(!hint.templateId && hint.platform){
    const mine = pool.filter(t=>maKey(t.platform) === maKey(hint.platform) && (!hint.product || t.product === hint.product));
    pool = mine;          // a file chosen for a platform is read by that platform's templates only
  }
  let best = null;
  pool.forEach(t=>{
    const ver = hint.templateId && hint.version ? (t.versions || []).find(v=>v.v === hint.version) : itCurrent(t);
    if(!ver) return;
    const loc = itLocate(sheets, ver);
    if(!loc) return;
    const sameKind = (t.kind === 'sip') === (kind === 'sip');
    const score = loc.ratio + (sameKind ? 0.5 : 0);
    if(!best || score > best.score) best = {t, ver, loc, score, sameKind};
  });
  if(!best) return null;
  const {t, ver, loc} = best;
  const fmt = {id: 'tpl:' + t.id + ':v' + ver.v, label: t.name + ' (template v' + ver.v + ')'};
  if(!best.sameKind && !hint.templateId)
    return {fmt, rows: [], failed: 0, template: t, notes: ['This is the “' + t.name + '” ' + (t.kind === 'sip' ? 'SIP' : 'holdings') + ' template — upload it as ' + (t.kind === 'sip' ? 'SIP registrations' : 'AUM / holdings') + '.']};
  if(hint.mode && t.mode && t.mode !== 'both' && t.mode !== hint.mode)
    return {fmt, rows: [], failed: 0, template: t, notes: ['The “' + t.name + '” template is set up for ' + (t.mode === 'client' ? 'Client-Wise' : 'Platform-Wise') + ' import — upload it '
      + (t.mode === 'client' ? 'from the client’s Portfolio tab (Client-Wise Import), or under Import a file with the client chosen.' : 'Platform-Wise, on the upload page.')]};
  const res = itApply(t, ver, sheets, loc, {mode: hint.mode || (t.mode === 'client' ? 'client' : 'platform')});
  const s = res.summary;
  const notes = ['Read with the “' + t.name + '” template (v' + ver.v + ', ' + s.match + '% of its columns found, headings on row ' + s.headerRow + '): '
    + s.imported + ' line' + (s.imported === 1 ? '' : 's') + ' to import, ' + s.failed + ' failed, ' + s.skipped + ' skipped'];
  s.issues.filter(x=>x.status !== 'imported').slice(0, 8).forEach(x=>notes.push('row ' + x.line + ' ' + x.status + ': ' + x.reason));
  const warned = s.issues.filter(x=>x.status === 'imported');
  if(warned.length) notes.push(warned.length + ' imported line' + (warned.length === 1 ? '' : 's') + ' with a field left out (e.g. row ' + warned[0].line + ': ' + warned[0].reason + ')');
  return {fmt, rows: res.rows, failed: s.failed, notes, summary: s, template: t};
}

/* ---- Setup › Import templates --------------------------------------------- */
window._itView = window._itView || {};
function itSectionHtml(){
  itSyncCategories();
  const canEdit = itCan();
  const list = itTemplates();
  const V = window._itView;
  const st = t => t.active === false ? '<span class="badge muted">Off</span>' : '<span class="badge ok">Active</span>';
  const mode = m => m === 'client' ? 'Client-Wise' : m === 'platform' ? 'Platform-Wise' : 'Both';
  const rows = list.slice().sort((a, b)=>String(a.name).localeCompare(String(b.name))).map(t=>{
    const v = itCurrent(t) || {};
    return `<tr data-tpl="${esc(t.id)}">
      <td><b>${esc(t.name)}</b>${t.description ? `<div class="small-note" style="margin:0">${esc(t.description)}</div>` : ''}</td>
      <td>${esc(itProductLabel(t.product))}</td><td>${esc(t.platform)}</td><td>${mode(t.mode)}</td><td>${t.kind === 'sip' ? 'SIPs' : 'Holdings'}</td>
      <td>v${esc(v.v || '—')}${(t.versions || []).length > 1 ? ` <span class="small-note" style="margin:0">of ${t.versions.length}</span>` : ''}</td>
      <td>${(v.columns || []).filter(c=>c.field).length} mapped · ${(v.required || []).length} required</td><td>${st(t)}</td>
      <td style="white-space:nowrap">${canEdit ? `<button class="btn sm" onclick="itOpenEditor('${jsq(t.id)}')">Edit</button>
        <button class="btn sm ghost" onclick="itDuplicate('${jsq(t.id)}')" title="Start a new template from this one">Copy</button>
        <button class="btn sm ghost" onclick="itToggle('${jsq(t.id)}')">${t.active === false ? 'Switch on' : 'Switch off'}</button>` : ''}
        <button class="btn sm ghost" onclick="itDownloadSample('${jsq(t.id)}')">⬇ Sample</button></td></tr>`;
  }).join('');
  return `<div class="card" id="itSection">
    <div class="between" style="flex-wrap:wrap;gap:8px"><div><div class="section-title" style="margin-top:0">Import templates</div>
      <div class="small-note" style="margin:0">A new category, platform or report layout — set up once here: upload a sample, map its columns, and every upload that looks like it is read this way. No release needed.</div></div>
      ${canEdit ? `<button class="btn primary" id="itNewBtn" onclick="itOpenEditor()">+ New template</button>` : ''}</div>
    <div class="table-wrap" style="margin-top:12px"><table id="itTable"><thead><tr><th>Template</th><th>Category</th><th>Platform</th><th>Import</th><th>Report</th><th>Version</th><th>Mapping</th><th>Status</th><th></th></tr></thead>
      <tbody>${rows || `<tr><td colspan="9" class="empty">No templates yet. Create one with “+ New template”.</td></tr>`}</tbody></table></div>
  </div>
  ${itSmartImportHtml()}
  ${itCatalogueHtml(canEdit)}`;
}
/* Categories and platforms: what exists, switch off / on, add a category. */
function itCatalogueHtml(canEdit){
  const plats = maPlatforms({all: true});
  const cats = (typeof MA_PRODUCTS !== 'undefined' ? MA_PRODUCTS : []).slice();
  const own = new Set(itCategories().map(c=>c.key));
  return `<div class="card" id="itCatalogue" style="margin-top:14px">
    <div class="section-title" style="margin-top:0">Categories and platforms</div>
    <div class="small-note" style="margin:0 0 8px">Switched off: it leaves the upload pages and its templates stop matching. What was imported stays, on every screen.</div>
    <div class="table-wrap"><table><thead><tr><th>Category</th><th>Platforms</th><th>Status</th><th></th></tr></thead><tbody>
    ${cats.map(k=>{ const on = itCategoryActive(k); const ps = plats.filter(p=>p.product === k);
      return `<tr data-cat="${esc(k)}"><td><b>${esc(itProductLabel(k))}</b>${own.has(k) ? ' <span class="badge info">added here</span>' : ''}</td>
        <td>${ps.map(p=>`<span class="it-plat ${p.inactive ? 'off' : ''}">${esc(p.name)}${canEdit ? ` <a href="javascript:void(0)" class="cell-link" data-plat="${esc(p.id)}" onclick="itTogglePlatform('${jsq(p.id)}')">${p.inactive ? 'switch on' : 'switch off'}</a>` : ''}</span>`).join(' ') || '<span class="small-note" style="margin:0">—</span>'}</td>
        <td>${on ? '<span class="badge ok">Active</span>' : '<span class="badge muted">Off</span>'}</td>
        <td>${canEdit ? `<button class="btn sm ghost" onclick="itToggleCategory('${jsq(k)}')">${on ? 'Switch off' : 'Switch on'}</button>` : ''}</td></tr>`; }).join('')}
    </tbody></table></div>
  </div>`;
}
async function itToggle(id){
  if(!itCan()) return;
  const t = itTemplates().find(x=>x.id === id); if(!t) return;
  t.active = t.active === false; t.updatedAt = new Date().toISOString(); t.updatedBy = currentUser;
  await itSaveStore();
  await logAudit('Settings', t.id, t.active ? 'Import template switched on' : 'Import template switched off', [{field: 'Template', oldValue: '', newValue: t.name}]);
  render();
}
async function itToggleCategory(key){
  if(!itCan()) return;
  DB.config.categoryState = DB.config.categoryState || {};
  const was = itCategoryActive(key);
  DB.config.categoryState[key] = Object.assign({}, DB.config.categoryState[key], {inactive: was});
  await save('config');
  await logAudit('Settings', 'importCategories', was ? 'Category switched off' : 'Category switched on', [{field: 'Category', oldValue: '', newValue: itProductLabel(key)}]);
  render();
}
async function itTogglePlatform(id){
  if(!itCan()) return;
  const list = maPlatforms({all: true}).map(p=>Object.assign({}, p));
  const p = list.find(x=>x.id === id); if(!p) return;
  if(p.inactive) delete p.inactive; else p.inactive = true;
  DB.config.assetPlatforms = list;
  await save('config');
  await logAudit('Settings', 'assetPlatforms', p.inactive ? 'Platform switched off' : 'Platform switched on', [{field: p.product, oldValue: '', newValue: p.name}]);
  render();
}
async function itDuplicate(id){
  if(!itCan()) return;
  const t = itTemplates().find(x=>x.id === id); if(!t) return;
  const v = itCurrent(t);
  const now = new Date().toISOString();
  const copy = {id: uid('ITP'), name: t.name + ' (copy)', description: t.description || '', product: t.product, platform: t.platform, platformId: t.platformId, mode: t.mode, kind: t.kind,
    active: false, createdAt: now, createdBy: currentUser, current: 1, copiedFrom: t.id,
    versions: [Object.assign(JSON.parse(JSON.stringify(v || {})), {v: 1, at: now, by: currentUser, note: 'Copied from ' + t.name + ' v' + (v ? v.v : '')})]};
  DB.importTemplates = (DB.importTemplates || []).concat([copy]);
  await itSaveStore();
  await logAudit('Settings', copy.id, 'Import template copied', [{field: 'From', oldValue: '', newValue: t.name}]);
  itOpenEditor(copy.id);
}
function itDownloadSample(id){
  const t = itTemplates().find(x=>x.id === id); if(!t) return;
  const v = itCurrent(t); if(!v) return;
  const ex = {text: 'Sample text', number: 1000, percent: '10%', date: '01-04-2026', pan: 'ZZZPZ9999Z', mobile: '9876543210', email: 'client@example.com', isin: 'INF000000000'};
  const head = v.columns.map(c=>c.header);
  const row = v.columns.map(c=>c.field === 'client_name' ? 'Sample Client One' : (ex[c.type] !== undefined ? ex[c.type] : ''));
  const guide = [[t.name + ' — sample (v' + v.v + ')'], [t.description || ''], [''], ['Mapped columns:']]
    .concat(v.columns.filter(c=>c.field).map(c=>[c.header + ' → ' + itFieldLabel(c.field) + ((v.required || []).indexOf(c.field) >= 0 ? ' (required)' : '')]));
  downloadXlsx([{name: 'Data', rows: [head, row], boldRows: [0], autoWidth: true}, {name: 'How to fill', rows: guide, boldRows: [0]}],
    String(t.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') + '_template.xlsx');
}

/* ---- the editor ----------------------------------------------------------------- */
function itOpenEditor(id){
  if(!itCan()){ alert('Only someone who may manage module settings can set up import templates.'); return; }
  itSyncCategories();
  const t = id ? itTemplates().find(x=>x.id === id) : null;
  const v = t ? itCurrent(t) : null;
  window._itEd = {id: t ? t.id : null, name: t ? t.name : '', description: t ? (t.description || '') : '', product: t ? t.product : 'MF', newCategory: '', newCategoryAsset: '',
    platform: t ? t.platform : '', newPlatform: '', mode: t ? (t.mode || 'both') : 'both', kind: t ? (t.kind || 'aum') : 'aum',
    columns: v ? JSON.parse(JSON.stringify(v.columns || [])) : [], required: v ? (v.required || []).slice() : [], sheetName: v ? v.sheetName : '', headerRow: v ? v.headerRow : null,
    sampleFile: v ? v.sampleFile : '', sheets: null, sheetIdx: 0, changedLayout: false, note: ''};
  itDrawEditor();
}
function itDrawEditor(){
  const E = window._itEd; if(!E) return;
  const t = E.id ? itTemplates().find(x=>x.id === E.id) : null;
  const cats = MA_PRODUCTS.slice();
  const plats = maPlatforms({all: true}).filter(p=>p.product === E.product);
  const fields = itFieldsFor(E.kind);
  const colRows = E.columns.map((c, i)=>`<tr data-col="${i}">
    <td><b>${esc(c.header)}</b></td><td><span class="badge muted">${esc(c.type)}</span></td>
    <td class="small-note" style="margin:0">${(c.samples || []).map(x=>esc(String(x).slice(0, 24))).join(' · ')}</td>
    <td><select id="itMap_${i}" onchange="itSetMap(${i}, this.value)"><option value="">— not imported (kept with the line) —</option>${fields.map(f=>`<option value="${f[0]}" ${c.field === f[0] ? 'selected' : ''}>${esc(f[1])}</option>`).join('')}</select></td>
    <td style="text-align:center">${c.field ? `<input type="checkbox" id="itReq_${i}" ${E.required.indexOf(c.field) >= 0 ? 'checked' : ''} onchange="itSetReq('${jsq(c.field)}', this.checked)">` : ''}</td></tr>`).join('');
  const sheetPick = E.sheets && E.sheets.length > 1 ? `<label class="field"><span>Sheet</span><select id="itSheet" onchange="itPickSheet(+this.value)">${E.sheets.map((s, i)=>`<option value="${i}" ${i === E.sheetIdx ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : '';
  const hdr = E.sheets ? `<label class="field"><span>Headings on row</span><input type="number" min="1" id="itHeaderRow" value="${(E.headerRow || 0) + 1}" onchange="itPickHeader(+this.value - 1)" style="width:90px"></label>` : '';
  const versions = t && (t.versions || []).length > 1 ? `<div class="section-title">Versions</div><div class="table-wrap"><table id="itVersions"><thead><tr><th>Version</th><th>Saved</th><th>By</th><th>Columns</th><th>Note</th><th></th></tr></thead><tbody>
    ${t.versions.slice().reverse().map(v=>`<tr><td>v${v.v}${v.v === t.current ? ' <span class="badge ok">current</span>' : ''}</td><td>${esc(fmtDateTime(v.at))}</td><td>${esc(teamName(v.by))}</td>
      <td>${(v.columns || []).filter(c=>c.field).length} mapped</td><td>${esc(v.note || '')}</td>
      <td>${v.v !== t.current ? `<button class="btn sm ghost" onclick="itUseVersion('${jsq(t.id)}', ${v.v})">Use this version</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '';
  openModal(t ? 'Edit import template — ' + esc(t.name) : 'New import template', `<div id="itEditor">
    <div class="it-grid">
      <label class="field"><span>Template name<span class="req">*</span></span><input id="itName" value="${esc(E.name)}" placeholder="e.g. ICICI Pru Life — policy statement" oninput="window._itEd.name=this.value"></label>
      <label class="field"><span>Description</span><input id="itDesc" value="${esc(E.description)}" placeholder="What this file is and where it comes from" oninput="window._itEd.description=this.value"></label>
      <label class="field"><span>Category<span class="req">*</span></span><select id="itCategory" onchange="window._itEd.product=this.value; window._itEd.platform=''; itDrawEditor()">
        ${cats.map(k=>`<option value="${esc(k)}" ${E.product === k ? 'selected' : ''}>${esc(itProductLabel(k))}</option>`).join('')}<option value="__new" ${E.product === '__new' ? 'selected' : ''}>+ New category…</option></select></label>
      ${E.product === '__new' ? `<label class="field"><span>New category name<span class="req">*</span></span><input id="itNewCat" value="${esc(E.newCategory)}" placeholder="e.g. Gold Loans" oninput="window._itEd.newCategory=this.value"></label>` : ''}
      <label class="field"><span>Platform<span class="req">*</span></span><select id="itPlatform" onchange="window._itEd.platform=this.value; itDrawEditor()">
        <option value="">— choose —</option>${plats.map(p=>`<option value="${esc(p.name)}" ${E.platform === p.name ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}<option value="__new" ${E.platform === '__new' ? 'selected' : ''}>+ New platform…</option></select></label>
      ${E.platform === '__new' || E.product === '__new' ? `<label class="field"><span>New platform name<span class="req">*</span></span><input id="itNewPlat" value="${esc(E.newPlatform)}" placeholder="e.g. ICICI Prudential Life" oninput="window._itEd.newPlatform=this.value"></label>` : ''}
      <label class="field"><span>Import</span><select id="itMode" onchange="window._itEd.mode=this.value">
        <option value="both" ${E.mode === 'both' ? 'selected' : ''}>Client-Wise and Platform-Wise</option><option value="client" ${E.mode === 'client' ? 'selected' : ''}>Client-Wise only (one client’s statement)</option>
        <option value="platform" ${E.mode === 'platform' ? 'selected' : ''}>Platform-Wise only (many clients in one file)</option></select></label>
      <label class="field"><span>Report</span><select id="itKind" onchange="window._itEd.kind=this.value; itRemapForKind(); itDrawEditor()">
        <option value="aum" ${E.kind === 'aum' ? 'selected' : ''}>Holdings / AUM</option><option value="sip" ${E.kind === 'sip' ? 'selected' : ''}>SIP registrations</option></select></label>
    </div>
    <div class="section-title">Sample template</div>
    <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
      <label class="field" style="margin:0"><span>${E.columns.length ? 'Replace the sample' : 'Upload a sample'} (.xlsx, .xls, .csv)</span><input type="file" id="itSample" accept=".xlsx,.xls,.xlsm,.csv" onchange="itLoadSample(this.files[0])"></label>
      ${sheetPick}${hdr}
    </div>
    <div class="small-note">${E.sampleFile ? 'Sample: ' + esc(E.sampleFile) + (E.sheetName ? ' · sheet ' + esc(E.sheetName) : '') + ' · ' : ''}Only the column names and kinds of data are kept — never the sample’s rows.</div>
    ${E.columns.length ? `<div class="section-title">Column mapping</div>
      <div class="table-wrap"><table id="itCols"><thead><tr><th>Column in the file</th><th>Kind of data</th><th>In the sample</th><th>BOSS field</th><th>Required</th></tr></thead><tbody>${colRows}</tbody></table></div>
      <div class="small-note">${E.mode !== 'client' ? 'Platform-Wise: every line needs a client name, PAN or client code. ' : ''}${E.kind === 'sip' ? 'A SIP line needs a SIP amount.' : 'A holdings line needs a current value or an invested amount.'} Columns left unmapped are kept with each line as they are.</div>
      <label class="field"><span>Version note</span><input id="itNote" value="${esc(E.note)}" placeholder="What changed (optional)" oninput="window._itEd.note=this.value"></label>` : ''}
    ${versions}
    <div class="fx-note danger" id="itErr" style="display:none"></div>
  </div>`, `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" id="itSaveBtn" onclick="itSave()">${t ? 'Save' : 'Create template'}</button>`, {wide: true});
}
function itSetMap(i, field){
  const E = window._itEd; const c = E.columns[i]; if(!c) return;
  const was = c.field;
  if(field) E.columns.forEach((x, j)=>{ if(j !== i && x.field === field) x.field = ''; });
  c.field = field;
  if(was && was !== field) E.required = E.required.filter(k=>E.columns.some(x=>x.field === k));
  /* a field that is required by default becomes required the moment it is mapped */
  if(field && (E.kind === 'sip' ? ['security_name', 'sip_amount'] : ['security_name', 'current_value']).indexOf(field) >= 0 && E.required.indexOf(field) < 0) E.required.push(field);
  E.changedLayout = true;
  itDrawEditor();
}
function itSetReq(field, on){ const E = window._itEd; E.required = E.required.filter(k=>k !== field); if(on) E.required.push(field); E.changedLayout = true; }
function itRemapForKind(){
  const E = window._itEd; const ok = new Set(itFieldsFor(E.kind).map(f=>f[0]));
  const used = new Set();
  E.columns.forEach(c=>{ if(c.field && !ok.has(c.field)) c.field = ''; if(c.field) used.add(c.field); });
  E.columns.forEach(c=>{ if(!c.field){ const g = itGuess(c.header, E.kind, used); if(g){ c.field = g; used.add(g); } } });
  E.required = itDefaultRequired(E);
  E.changedLayout = true;
}
function itDefaultRequired(E){
  const have = new Set(E.columns.map(c=>c.field).filter(Boolean));
  return (E.kind === 'sip' ? ['security_name', 'sip_amount'] : ['security_name', 'current_value']).filter(k=>have.has(k));
}
async function itLoadSample(file){
  const E = window._itEd; if(!E || !file) return;
  try {
    const sheets = await itReadSample(file);
    if(!sheets.length) throw new Error('No sheet with data was found in that file.');
    /* the sheet whose heading row has the most columns */
    let idx = 0, most = -1;
    sheets.forEach((s, i)=>{ const n = s.headerRow >= 0 ? s.rows[s.headerRow].filter(Boolean).length : 0; if(n > most){ most = n; idx = i; } });
    E.sheets = sheets; E.sheetIdx = idx; E.sampleFile = file.name;
    itPickSheet(idx, true);
  } catch(e){ alert('That sample could not be read: ' + ((e && e.message) || e)); }
}
function itPickSheet(i, keep){
  const E = window._itEd; const s = E.sheets[i]; if(!s) return;
  E.sheetIdx = i; E.sheetName = s.name;
  itPickHeader(s.headerRow >= 0 ? s.headerRow : 0, keep);
}
function itPickHeader(row, keep){
  const E = window._itEd; const s = E.sheets[E.sheetIdx]; if(!s) return;
  E.headerRow = Math.max(0, Math.min(row, s.rows.length - 1));
  const prev = {}; E.columns.forEach(c=>{ prev[itNorm(c.header)] = c.field; });
  E.columns = itColumnsOf(s, E.headerRow, E.kind, Object.keys(prev).length ? prev : null);
  if(!E.id || !E.required.length) E.required = itDefaultRequired(E);
  else E.required = E.required.filter(k=>E.columns.some(c=>c.field === k));
  E.changedLayout = true;
  itDrawEditor();
}
async function itUseVersion(id, v){
  if(!itCan()) return;
  const t = itTemplates().find(x=>x.id === id); if(!t) return;
  const was = t.current; t.current = v; t.updatedAt = new Date().toISOString(); t.updatedBy = currentUser;
  await itSaveStore();
  await logAudit('Settings', t.id, 'Import template version changed', [{field: 'Version', oldValue: 'v' + was, newValue: 'v' + v}]);
  itOpenEditor(id);
}
function itEditorError(msg){ const e = document.getElementById('itErr'); if(e){ e.textContent = msg; e.style.display = ''; } else alert(msg); }
async function itSave(){
  const E = window._itEd; if(!E || !itCan()) return;
  const name = String(E.name || '').trim();
  if(!name) return itEditorError('Give the template a name.');
  if(itTemplates().some(t=>t.id !== E.id && maKey(t.name) === maKey(name))) return itEditorError('A template called “' + name + '” already exists — use another name, or edit that one.');
  /* the category: one of BOSS's, or a new one */
  let configChanged = false;
  let product = E.product;
  if(product === '__new'){
    const label = String(E.newCategory || '').trim();
    if(!label) return itEditorError('Name the new category.');
    const key = label.replace(/[^A-Za-z0-9]+/g, '') || ('Cat' + Date.now().toString(36));
    if(MA_PRODUCTS.some(k=>maKey(k) === maKey(key) || maKey(itProductLabel(k)) === maKey(label))) return itEditorError('There is already a category called “' + label + '”.');
    DB.config.importCategories = itCategories().concat([{key, label, asset: label, createdAt: new Date().toISOString(), createdBy: currentUser}]);
    product = key; configChanged = true;
    itSyncCategories();
  }
  /* the platform: one of BOSS's, or a new one */
  let platform = E.platform;
  if(platform === '__new' || E.product === '__new'){
    platform = String(E.newPlatform || '').trim().slice(0, 80);
    if(!platform) return itEditorError('Name the new platform.');
  }
  if(!platform) return itEditorError('Choose the platform.');
  if(!E.columns.length) return itEditorError('Upload a sample template so BOSS can read its columns.');
  const mapped = E.columns.filter(c=>c.field);
  if(!mapped.length) return itEditorError('Map at least one column to a BOSS field.');
  const has = k => mapped.some(c=>c.field === k);
  if(E.kind === 'sip' ? !(has('sip_amount') || has('monthly_amount')) : !(has('current_value') || has('invested') || (has('quantity') && has('current_price'))))
    return itEditorError(E.kind === 'sip' ? 'Map the column that holds the SIP amount.' : 'Map the column that holds the current value (or the invested amount).');
  if(E.mode !== 'client' && !IT_IDENTITY.some(has)) return itEditorError('For Platform-Wise import, map the column with the client name, PAN or client code.');
  const now = new Date().toISOString();
  const plats = maPlatforms({all: true}).map(p=>Object.assign({}, p));
  let plat = plats.find(p=>p.product === product && maKey(p.name) === maKey(platform));
  if(!plat){
    plat = {id: itPlatformId(product, platform), name: platform, product, addedBy: 'template'};
    if(plats.some(p=>p.id === plat.id)) plat.id += '-' + Date.now().toString(36);
    plats.push(plat);
    plats.sort((a, b)=>MA_PRODUCTS.indexOf(a.product) - MA_PRODUCTS.indexOf(b.product));
    DB.config.assetPlatforms = plats;
    configChanged = true;
  }
  const ver = {columns: E.columns.map(c=>({header: c.header, type: c.type, field: c.field || ''})), required: E.required.filter(k=>has(k)),
    sheetName: E.sheetName || '', headerRow: E.headerRow, sampleFile: E.sampleFile || '', note: String(E.note || '').trim()};
  let t = E.id ? itTemplates().find(x=>x.id === E.id) : null;
  const created = !t;
  if(!t){
    t = {id: uid('ITP'), createdAt: now, createdBy: currentUser, active: true, versions: [], current: 0};
    DB.importTemplates = (DB.importTemplates || []).concat([t]);
  }
  const before = {name: t.name, product: t.product, platform: t.platform, mode: t.mode, kind: t.kind};
  Object.assign(t, {name, description: String(E.description || '').trim(), product, platform: plat.name, platformId: plat.id, mode: E.mode, kind: E.kind, updatedAt: now, updatedBy: currentUser});
  const cur = itCurrent(t);
  const sameLayout = cur && JSON.stringify(cur.columns) === JSON.stringify(ver.columns) && JSON.stringify(cur.required) === JSON.stringify(ver.required);
  if(!cur || !sameLayout){
    const n = (t.versions || []).reduce((m, v)=>Math.max(m, v.v), 0) + 1;
    t.versions.push(Object.assign(ver, {v: n, at: now, by: currentUser, note: ver.note || (n === 1 ? 'First version' : 'Mapping changed')}));
    t.current = n;
  }
  if(configChanged) await save('config');
  await itSaveStore();
  await logAudit('Settings', t.id, created ? 'Import template created' : 'Import template saved', [{field: 'Template', oldValue: before.name || '', newValue: name},
    {field: 'Category · Platform', oldValue: before.product ? before.product + ' · ' + before.platform : '', newValue: product + ' · ' + plat.name},
    {field: 'Version', oldValue: '', newValue: 'v' + t.current + (sameLayout ? ' (unchanged)' : '')}]);
  closeModal();
  window._itView.saved = t.id;
  render();
}

/* ---- Import a file: BOSS finds the template ------------------------------------ */
window._itSmart = window._itSmart || {};
function itSmartImportHtml(){
  const S = window._itSmart;
  if(!(typeof maCanUpload === 'function' && maCanUpload())) return '';
  const r = S.read;
  const t = r && r.template;
  const clientPick = t && t.mode !== 'platform' ? `<label class="field" style="margin:0"><span>Client${t.mode === 'client' ? '<span class="req">*</span>' : ' (leave empty for Platform-Wise)'}</span>
      <input id="itSmartClient" list="itSmartClients" value="${esc(S.clientName || '')}" placeholder="Client name" oninput="window._itSmart.clientName=this.value">
      <datalist id="itSmartClients">${(DB.clients || []).filter(c=>c && !c.deletedAt).slice(0, 3000).map(c=>`<option value="${esc(c.cmsName)}">`).join('')}</datalist></label>` : '';
  const sum = r && r.summary;
  const issues = sum ? sum.issues.filter(x=>x.status !== 'imported' || x.reason) : [];
  return `<div class="card" id="itSmart" style="margin-top:14px">
    <div class="section-title" style="margin-top:0">Import a file — BOSS finds the template</div>
    <div class="small-note" style="margin:0 0 8px">Choose any file set up as a template above: BOSS recognises it, checks every line, and shows what will go in before anything is saved.</div>
    <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
      <label class="field" style="margin:0"><span>File (.xlsx, .xls, .csv)</span><input type="file" id="itSmartFile" accept=".xlsx,.xls,.xlsm,.csv" onchange="itSmartRead(this.files[0])"></label>
      ${clientPick}
      ${t && r.rows.length ? `<button class="btn primary" id="itSmartGo" onclick="itSmartImport()" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Importing…' : 'Import ' + r.rows.length + ' line' + (r.rows.length === 1 ? '' : 's')}</button>` : ''}
    </div>
    ${S.err ? `<div class="fx-note danger" id="itSmartErr" style="margin-top:10px">${esc(S.err)}</div>` : ''}
    ${t ? `<div class="fx-note ok" id="itSmartFound" style="margin-top:10px">Recognised as <b>${esc(t.name)}</b> (v${esc(sum ? sum.version : '')}) — ${esc(itProductLabel(t.product))} · ${esc(t.platform)} · ${t.kind === 'sip' ? 'SIPs' : 'Holdings'}${sum ? ' · ' + sum.match + '% of its columns found' : ''}.</div>
      ${sum ? `<div class="row" id="itSmartSummary" style="gap:8px;margin:8px 0"><span class="badge ok">${sum.imported} to import</span><span class="badge ${sum.failed ? 'danger' : 'muted'}">${sum.failed} failed</span><span class="badge muted">${sum.skipped} skipped</span></div>` : ''}
      ${issues.length ? `<div class="table-wrap"><table id="itSmartIssues"><thead><tr><th>Row</th><th>Result</th><th>Why</th></tr></thead><tbody>${issues.slice(0, 200).map(x=>`<tr><td>${x.line}</td>
        <td><span class="badge ${x.status === 'failed' ? 'danger' : x.status === 'skipped' ? 'muted' : 'warn'}">${esc(x.status === 'imported' ? 'imported, with a note' : x.status)}</span></td><td>${esc(x.reason)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${r.notes && !r.rows.length ? `<div class="small-note">${esc(r.notes.join(' '))}</div>` : ''}` : ''}
    ${S.done ? `<div class="fx-note ok" id="itSmartDone" style="margin-top:10px">${esc(S.done)}</div>` : ''}
  </div>`;
}
async function itSmartRead(file){
  const S = window._itSmart;
  S.file = file || null; S.read = null; S.err = ''; S.done = '';
  if(!file){ render(); return; }
  try {
    const r = await itRead(file, 'aum', {}) || await itRead(file, 'sip', {});
    if(!r || !r.template) S.err = 'No active template recognises this file. Set one up above with a sample of it, or switch its template on.';
    else if(r.template.kind === 'sip' && !r.rows.length) S.read = await itRead(file, 'sip', {templateId: r.template.id});
    else S.read = r;
  } catch(e){ S.err = (e && e.message) || String(e); }
  render();
}
async function itSmartImport(){
  const S = window._itSmart; const r = S.read; if(!r || !r.template || S.busy) return;
  const t = r.template;
  const clientName = String(S.clientName || '').trim();
  if(t.mode === 'client' && !clientName){ S.err = 'This template is for one client’s statement: choose the client.'; render(); return; }
  const client = clientName ? (DB.clients || []).find(c=>c && !c.deletedAt && maKey(c.cmsName) === maKey(clientName)) : null;
  if(clientName && !client){ S.err = 'No client called “' + clientName + '” — pick one from the list.'; render(); return; }
  const plat = maPlatforms({all: true}).find(p=>p.id === t.platformId) || maPlatforms({all: true}).find(p=>p.product === t.product && maKey(p.name) === maKey(t.platform));
  if(!plat){ S.err = 'The template’s platform is no longer listed.'; render(); return; }
  S.busy = true; S.err = ''; render();
  try {
    MA.picked = {}; MA.picked[plat.id + ':' + (t.kind === 'sip' ? 'sip' : 'aum')] = S.file;
    MA.result = null; MA.uploadType = client ? 'client' : 'platform'; MA.clientName = client ? client.cmsName : '';
    if(MA.createClients === undefined) MA.createClients = true;
    window._itForce = {templateId: t.id};
    await maUploadAll();
    const res = (MA.result && MA.result.results || []).find(x=>!x.job.auto) || {};
    S.done = res.ok ? 'Imported: ' + res.created.rowsCount + ' line' + (res.created.rowsCount === 1 ? '' : 's') + ' as ' + plat.name + ' · ' + itProductLabel(plat.product) + ' (version ' + res.created.version + ').'
      : res.skipped ? (res.error || 'Nothing changed.') : ('Not imported: ' + (res.error || 'see the upload result.'));
    if(res.ok){ S.read = null; S.file = null; }
  } catch(e){ S.err = (e && e.message) || String(e); }
  finally { window._itForce = null; S.busy = false; }
  render();
}
