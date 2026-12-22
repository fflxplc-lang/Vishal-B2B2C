/* =====================================================================
   NEW FIELDS IN AN UPLOADED FILE (12-12-2026)

   Whenever a sheet is uploaded into a module — Bulk Import / a module's own
   Import (every source it serves), putting an export back (Setup › Import),
   the Zoho wizard — its column headings are compared with the module's
   fields. A heading that is none of them (not a field's key, not its label,
   not a heading already mapped to a field, not one the firm said to ignore)
   is a new field, and the person is asked:

     "New fields have been detected. Would you like to add these fields to
      the system?"

   For each new column:
     · Add as a new field   — a custom field on the module (DB.config.customFields,
                              the same registry Setup › Fields writes), so it is
                              at once in the module's form, its import and export,
                              its advanced filters, the client / lead details, the
                              list's columns (when shown there) and every report
                              that reads the module's fields. The column's values
                              go into it on this import.
     · Map to an existing field — the column fills that field instead. The pairing
                              is remembered (DB.config.fieldAliases), so the next
                              file with that heading maps by itself and no
                              duplicate field is ever made for it.
     · Skip                — the column is left out of the import; nothing already
                              stored changes. "Do not ask again" remembers it.

   Who may make a field: an administrator or anyone with Manage Fields (the same
   right Setup › Fields asks for, and the server refuses a change to the field
   registry from anyone else — access.js). Anybody else who uploads may ask for
   it instead: the request waits in Approvals (DB.fieldRequests) and the field is
   made when an administrator approves it.

   Duplicates are avoided three ways: a heading that matches a field's key or
   label (ignoring case, spaces and punctuation) is that field; a heading close
   to one is offered as a mapping to it first; and a new field whose name is
   already taken is not made twice.
   ===================================================================== */
const FD_SYSTEM = new Set(['id', 'createdat', 'updatedat', 'createdby', 'updatedby', 'deletedat', 'deletedby', 'srno', 'sno', 'slno', 'serialno',
  'serialnumber', 'sr', 'no', 'rowno', 'row', '#', 'clientid', 'leadid', 'recordid']);
const FD_TYPES = [['text', 'Text'], ['number', 'Number'], ['date', 'Date'], ['select', 'Dropdown'], ['textarea', 'Long text']];
const fdNorm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '');
const fdTidy = s => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');

/* Which modules have a field registry a column can be added to. */
function fdModules(){
  const out = new Set(['CMS']);
  if(typeof BASE_MODULE_FIELDS !== 'undefined') Object.keys(BASE_MODULE_FIELDS).forEach(m=>out.add(m));
  return out;
}
function fdModuleOfSource(srcId){
  if(typeof MODULE_DB_KEY === 'undefined') return '';
  const m = Object.keys(MODULE_DB_KEY).find(k=>MODULE_DB_KEY[k] === srcId);
  return m && fdModules().has(m) ? m : '';
}
function fdMayCreate(){
  return typeof isAdmin === 'function' && (isAdmin() || (typeof canAdmin === 'function' && canAdmin('manageFields')));
}
/* Every field the module has, hidden ones too — a column that is a field nobody may see is still not new. */
function fdKnownFields(module){
  let list = [];
  try {
    list = module === 'CMS' ? cmsFieldsFlatAll() : moduleFieldsAll(module);
    if(typeof bulkFieldsFor === 'function') list = list.concat(bulkFieldsFor(module) || []);
  } catch(e){}
  const seen = new Set();
  return list.filter(f=>f && f.k && !seen.has(f.k) && seen.add(f.k));
}
function fdAliases(module){
  const a = (DB.config && DB.config.fieldAliases && DB.config.fieldAliases[module]) || {};
  return a && typeof a === 'object' ? a : {};
}
function fdIgnored(module){
  const g = DB.config && DB.config.fieldDetect && DB.config.fieldDetect.ignored && DB.config.fieldDetect.ignored[module];
  return new Set(Array.isArray(g) ? g : []);
}
/* A heading the firm already paired with a field: that field's key. */
function fdAliasFor(module, header){
  const k = fdAliases(module)[fdNorm(header)];
  return k && fdKnownFields(module).some(f=>f.k === k) ? k : '';
}
/* Put the remembered pairings into an importer's map (header → key), where the heading is not mapped yet. */
function fdApplyAliases(module, headers, map){
  (headers || []).forEach(h=>{ if(h && !map[h]){ const k = fdAliasFor(module, h); if(k && !Object.values(map).includes(k)) map[h] = k; } });
  return map;
}
/* How alike two names are: shared words, then shared letters in order. 0 … 1. */
function fdSimilar(a, b){
  const na = fdNorm(a), nb = fdNorm(b);
  if(!na || !nb) return 0;
  if(na === nb) return 1;
  if(na.length > 3 && nb.length > 3 && (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0)) return 0.85;
  const wa = String(a).toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length > 1), wb = String(b).toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length > 1);
  const share = wa.filter(w=>wb.indexOf(w) >= 0).length;
  const words = wa.length && wb.length ? (2 * share) / (wa.length + wb.length) : 0;
  /* edit distance on the squeezed names */
  const m = na.length, n = nb.length, d = Array.from({length: m + 1}, (_, i)=>[i].concat(new Array(n).fill(0)));
  for(let j = 1; j <= n; j++) d[0][j] = j;
  for(let i = 1; i <= m; i++) for(let j = 1; j <= n; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (na[i - 1] === nb[j - 1] ? 0 : 1));
  const letters = 1 - d[m][n] / Math.max(m, n);
  return Math.max(words, letters);
}
function fdSuggest(module, header){
  let best = null;
  fdKnownFields(module).forEach(f=>{
    const s = Math.max(fdSimilar(header, f.l || ''), fdSimilar(header, f.k));
    if(s >= 0.72 && (!best || s > best.score)) best = {k: f.k, l: f.l || f.k, score: s};
  });
  return best;
}
/* What a column's values look like. */
function fdInferType(values){
  const v = values.map(x=>fdTidy(x)).filter(Boolean);
  if(!v.length) return 'text';
  const date = v.filter(x=>/^\d{4}-\d{2}-\d{2}/.test(x) || /^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}$/.test(x)).length;
  if(date >= v.length * 0.9) return 'date';
  const num = v.filter(x=>/^[₹\s]*-?[\d,]+(\.\d+)?%?$/.test(x) && !/^0\d{5,}/.test(x.replace(/\D/g, '')) && x.replace(/\D/g, '').length < 13).length;
  if(num >= v.length * 0.9) return 'number';
  const distinct = new Set(v.map(x=>x.toLowerCase()));
  if(v.length >= 6 && distinct.size <= 8 && distinct.size < v.length / 2) return 'select';
  if(v.some(x=>x.length > 120)) return 'textarea';
  return 'text';
}
function fdColumnValues(headers, rows, header){
  const i = headers.indexOf(header);
  return (rows || []).slice(0, 400).map(r=>Array.isArray(r) ? r[i] : (r || {})[header]).map(fdTidy).filter(Boolean);
}
/* The new columns of a file: [{header, samples, type, opts, suggest}]. `mapped` holds the headings already matched. */
function fdDetect(module, headers, rows, mapped){
  if(!module || !fdModules().has(module)) return [];
  const known = fdKnownFields(module);
  const keys = new Set(known.map(f=>fdNorm(f.k))), labels = new Set(known.map(f=>fdNorm(f.l || '')));
  const aliases = fdAliases(module), ignored = fdIgnored(module);
  const pending = new Set((DB.fieldRequests || []).filter(r=>r && r.module === module && r.status === 'Pending').map(r=>fdNorm(r.header)));
  const seen = new Set();
  const out = [];
  (headers || []).forEach(h=>{
    const name = fdTidy(h), n = fdNorm(name);
    if(!n || seen.has(n)) return;
    seen.add(n);
    if(mapped && (mapped.has ? mapped.has(h) : mapped[h])) return;
    if(FD_SYSTEM.has(n) || /^column[a-z]{1,2}$/i.test(n) || /^[a-z]{1,2}$/.test(n)) return;   // a heading the sheet invented for a blank one
    if(keys.has(n) || labels.has(n) || aliases[n] || ignored.has(n)) return;
    const values = fdColumnValues(headers, rows, h);
    const type = fdInferType(values);
    out.push({header: h, label: name, samples: Array.from(new Set(values)).slice(0, 4), type,
      opts: type === 'select' ? Array.from(new Set(values)).slice(0, 20) : [], suggest: fdSuggest(module, name), pending: pending.has(n), filled: values.length});
  });
  return out;
}

/* ---- the question ---- */
let _fdAsk = null;
/* Ask about a file's new columns. Resolves with {map: {header: key}, skip: [header], requested: [header]}. */
function fdPrompt(o){
  const found = fdDetect(o.module, o.headers, o.rows, o.mapped);
  if(!found.length) return Promise.resolve({map: {}, skip: [], requested: [], asked: false});
  return new Promise(resolve=>{
    _fdAsk = Object.assign({}, o, {found, resolve, choice: found.map(f=>({
      action: f.suggest && f.suggest.score >= 0.85 ? 'map' : (f.pending ? 'skip' : 'add'),
      mapTo: f.suggest ? f.suggest.k : '', label: f.label, type: f.type, never: false}))});
    fdDraw();
  });
}
function fdDraw(){
  const a = _fdAsk; if(!a) return;
  const may = fdMayCreate();
  const fields = fdKnownFields(a.module).filter(f=>!f.matchOnly).sort((x, y)=>String(x.l || x.k).localeCompare(String(y.l || y.k)));
  const src = typeof exportSource === 'function' ? exportSource(MODULE_DB_KEY[a.module] || '') : null;
  const modName = (src && src.label) || a.module;
  const body = `
    <div class="fd-ask" id="fdAsk">
      <div class="fd-q"><b>New fields have been detected. Would you like to add these fields to the system?</b></div>
      <div class="small-note" style="margin-top:4px">${a.found.length} column${a.found.length === 1 ? '' : 's'} in <b>${esc(a.file || 'this file')}</b>
        ${a.found.length === 1 ? 'is' : 'are'} not a field of <b>${esc(modName)}</b> yet. For each one: add it as a new field, map it to a field that
        already exists, or skip it. Records already stored are not changed by any of these.
        ${may ? '' : `<br><b>You cannot create fields yourself</b> — “Request this field” sends it to an administrator in Approvals; it is added when they approve it.`}</div>
      <div class="table-wrap" style="margin-top:10px"><table id="fdTable">
        <thead><tr><th>Column in the file</th><th>Example values</th><th>What to do</th><th>Field</th></tr></thead>
        <tbody>${a.found.map((f, i)=>{ const c = a.choice[i]; return `<tr data-fd-col="${esc(f.header)}">
          <td><b>${esc(f.header)}</b><div class="small-note" style="margin:0">${f.filled} value${f.filled === 1 ? '' : 's'}${f.pending ? ' · already requested' : ''}</div></td>
          <td class="small-note">${f.samples.map(esc).join(' · ') || '—'}</td>
          <td><select id="fdAct_${i}" data-fd-act="${i}" onchange="fdSet(${i},'action',this.value)">
            <option value="add" ${c.action === 'add' ? 'selected' : ''}>${may ? 'Add as a new field' : 'Request this field'}</option>
            <option value="map" ${c.action === 'map' ? 'selected' : ''}>Map to an existing field</option>
            <option value="skip" ${c.action === 'skip' ? 'selected' : ''}>Skip</option></select>
            ${f.suggest && c.action !== 'map' ? `<div class="small-note" style="margin:2px 0 0">Looks like <a href="javascript:void(0)" class="cell-link" onclick="fdSet(${i},'map','${esc(f.suggest.k)}')">${esc(f.suggest.l)}</a></div>` : ''}</td>
          <td>${c.action === 'add' ? `<div class="row" style="gap:6px;flex-wrap:nowrap">
              <input id="fdLabel_${i}" value="${esc(c.label)}" oninput="fdSet(${i},'label',this.value,1)" style="min-width:150px">
              <select id="fdType_${i}" onchange="fdSet(${i},'type',this.value)">${FD_TYPES.map(([k, l])=>`<option value="${k}" ${c.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
              ${c.type === 'select' && f.opts.length ? `<div class="small-note" style="margin:2px 0 0">Options: ${f.opts.slice(0, 8).map(esc).join(', ')}${f.opts.length > 8 ? '…' : ''}</div>` : ''}`
            : c.action === 'map' ? `<select id="fdMap_${i}" onchange="fdSet(${i},'mapTo',this.value)"><option value="">— Choose a field —</option>
              ${fields.map(x=>`<option value="${esc(x.k)}" ${c.mapTo === x.k ? 'selected' : ''}>${esc(x.l || x.k)}${x.custom ? ' (custom)' : ''}</option>`).join('')}</select>`
            : `<label class="small-note" style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" id="fdNever_${i}" ${c.never ? 'checked' : ''}
                onchange="fdSet(${i},'never',this.checked)"> Do not ask again for this column</label>`}</td></tr>`; }).join('')}</tbody></table></div>
    </div>`;
  openModal('New fields in ' + (a.file || 'the file'), body,
    `<button class="btn" id="fdSkipAll" onclick="fdSkipAll()">Skip all</button>
     <button class="btn primary" id="fdApply" onclick="fdApply()">Continue</button>`, {wide: true});
}
function fdSet(i, k, v, quiet){
  const a = _fdAsk; if(!a) return;
  const c = a.choice[i]; if(!c) return;
  if(k === 'map'){ c.action = 'map'; c.mapTo = v; }
  else c[k] = v;
  if(!quiet) fdDraw();
}
function fdSkipAll(){
  const a = _fdAsk; if(!a) return;
  a.choice.forEach(c=>{ c.action = 'skip'; });
  fdApply();
}
function fdNewKey(label){
  return 'cf_' + String(label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) + '_' + uid('').toLowerCase().replace(/[^a-z0-9]/g, '');
}
/* Make the field, unless one with that name is already there: then that one is used. Returns its key. */
function fdMakeField(module, spec){
  DB.config.customFields = DB.config.customFields || {};
  DB.config.customFields[module] = DB.config.customFields[module] || [];
  const same = fdKnownFields(module).find(f=>fdNorm(f.l || '') === fdNorm(spec.label) || fdNorm(f.k) === fdNorm(spec.label));
  if(same) return {k: same.k, made: false};
  const f = {id: uid('FLD'), k: fdNewKey(spec.label), l: fdTidy(spec.label), t: spec.type || 'text', req: 0, roles: [], custom: true, list: true,
    from: 'import', fromFile: spec.file || '', addedBy: currentUser, addedAt: new Date().toISOString()};
  if(f.t === 'select') f.opts = (spec.opts || []).slice(0, 50);
  DB.config.customFields[module].push(f);
  return {k: f.k, made: true, field: f};
}
async function fdApply(){
  const a = _fdAsk; if(!a) return;
  const may = fdMayCreate();
  /* read what is typed, in case a label field was never left */
  a.choice.forEach((c, i)=>{ const el = document.getElementById('fdLabel_' + i); if(el) c.label = el.value; });
  const bad = a.choice.findIndex(c=>c.action === 'map' && !c.mapTo);
  if(bad >= 0){ alert('Choose the field to map “' + a.found[bad].header + '” to, or skip it.'); return; }
  const blank = a.choice.findIndex(c=>c.action === 'add' && !fdTidy(c.label));
  if(blank >= 0){ alert('Name the new field for “' + a.found[blank].header + '”.'); return; }
  const names = {};
  const twice = a.choice.findIndex(c=>{ if(c.action !== 'add') return false; const n = fdNorm(c.label); if(names[n]) return true; names[n] = 1; return false; });
  if(twice >= 0){ alert('“' + a.choice[twice].label + '” is named twice. Give each new field its own name, or map one column to the other.'); return; }
  const out = {map: {}, skip: [], requested: [], made: [], asked: true};
  let cfgChanged = false, reqChanged = false;
  const now = new Date().toISOString();
  const audit = [];
  DB.config.fieldAliases = DB.config.fieldAliases || {};
  a.found.forEach((f, i)=>{
    const c = a.choice[i];
    if(c.action === 'add' && may){
      const r = fdMakeField(a.module, {label: c.label, type: c.type, opts: f.opts, file: a.file});
      out.map[f.header] = r.k; cfgChanged = true;
      if(r.made){ out.made.push(c.label); audit.push({field: c.label, oldValue: '', newValue: 'Field created from ' + (a.file || 'an upload') + ' (' + c.type + ')'}); }
      if(fdNorm(c.label) !== fdNorm(f.header)){ DB.config.fieldAliases[a.module] = DB.config.fieldAliases[a.module] || {}; DB.config.fieldAliases[a.module][fdNorm(f.header)] = r.k; }
    } else if(c.action === 'add'){
      DB.fieldRequests = Array.isArray(DB.fieldRequests) ? DB.fieldRequests : [];
      if(!DB.fieldRequests.some(r=>r && r.module === a.module && r.status === 'Pending' && fdNorm(r.label) === fdNorm(c.label))){
        DB.fieldRequests.push({id: uid('FRQ'), module: a.module, header: f.header, label: fdTidy(c.label), type: c.type, opts: c.type === 'select' ? f.opts : [],
          samples: f.samples, file: a.file || '', requestedBy: currentUser, at: now, status: 'Pending'});
        reqChanged = true;
      }
      out.requested.push(f.header); out.skip.push(f.header);
    } else if(c.action === 'map'){
      out.map[f.header] = c.mapTo;
      DB.config.fieldAliases[a.module] = DB.config.fieldAliases[a.module] || {};
      DB.config.fieldAliases[a.module][fdNorm(f.header)] = c.mapTo; cfgChanged = true;
    } else {
      out.skip.push(f.header);
      if(c.never){ DB.config.fieldDetect = DB.config.fieldDetect || {}; DB.config.fieldDetect.ignored = DB.config.fieldDetect.ignored || {};
        const g = DB.config.fieldDetect.ignored[a.module] = DB.config.fieldDetect.ignored[a.module] || [];
        if(g.indexOf(fdNorm(f.header)) < 0) g.push(fdNorm(f.header)); cfgChanged = true; }
    }
  });
  try {
    if(cfgChanged) await save('config');
    if(reqChanged) await save('fieldRequests');
    if(audit.length) await logAudit(a.module, 'fields', 'Fields Added from Upload', audit);
    if(out.made.length && Array.isArray(DB.settingsAudit)){
      DB.settingsAudit.push({id: uid('SAU'), at: now, by: currentUser, key: 'customFields.' + a.module, module: a.module, label: 'Custom fields · ' + a.module,
        oldValue: '', newValue: out.made.join(', '), note: 'Added from the upload ' + (a.file || '')});
      await save('settingsAudit');
    }
  } catch(e){ console.warn('field detect save', e && e.message); }
  if(typeof _mapImpFieldsMemo !== 'undefined') _mapImpFieldsMemo = null;
  const resolve = a.resolve;
  _fdAsk = null;
  closeModal();
  resolve(out);
}
/* A modal closed some other way leaves the columns as they were: skipped. */
function fdAbandon(){ if(_fdAsk){ const r = _fdAsk.resolve; const f = _fdAsk.found; _fdAsk = null; r({map: {}, skip: f.map(x=>x.header), requested: [], asked: true}); } }

/* ---- the requests, in Approvals ---- */
function fdApprovalItems(){
  const may = fdMayCreate();
  return (DB.fieldRequests || []).filter(r=>r && r.status).map(r=>({src: 'field', type: 'New field', id: r.id, row: r,
    status: r.status === 'Approved' ? 'Approved' : r.status === 'Rejected' ? 'Rejected' : 'Pending',
    requester: r.requestedBy, at: r.at, reason: 'From ' + (r.file || 'an upload') + (r.samples && r.samples.length ? ' · e.g. ' + r.samples.slice(0, 3).join(', ') : ''),
    about: r.module + ' · ' + r.label + ' (' + ((FD_TYPES.find(t=>t[0] === r.type) || [0, r.type])[1]) + ')',
    may: may && r.status === 'Pending',
    history: [{at: r.at, by: r.requestedBy, what: 'Asked'}].concat(r.decidedAt ? [{at: r.decidedAt, by: r.decidedBy, what: r.status, note: r.note || ''}] : []),
    approve: ()=>fdDecide(r.id, true), reject: ()=>{ const n = prompt('Why is this field not being added?'); if(n !== null) fdDecide(r.id, false, n); },
    decide: (ok, note)=>fdDecide(r.id, ok, note)}));
}
async function fdDecide(id, ok, note){
  if(!fdMayCreate()){ alert('Only an administrator or someone with Manage Fields can add fields.'); return; }
  const r = (DB.fieldRequests || []).find(x=>x.id === id);
  if(!r || r.status !== 'Pending') return;
  const now = new Date().toISOString();
  if(ok){
    const made = fdMakeField(r.module, {label: r.label, type: r.type, opts: r.opts, file: r.file});
    r.fieldKey = made.k;
    if(fdNorm(r.header) !== fdNorm(r.label)){ DB.config.fieldAliases = DB.config.fieldAliases || {}; DB.config.fieldAliases[r.module] = DB.config.fieldAliases[r.module] || {};
      DB.config.fieldAliases[r.module][fdNorm(r.header)] = made.k; }
    await save('config');
    await logAudit(r.module, 'fields', 'Field Request Approved', [{field: r.label, oldValue: '', newValue: made.made ? 'Field created' : 'Already a field — mapped to it'}]);
  }
  r.status = ok ? 'Approved' : 'Rejected'; r.decidedBy = currentUser; r.decidedAt = now; if(note) r.note = note;
  await save('fieldRequests');
  if(typeof notifyUser === 'function' && r.requestedBy) try {
    await notifyUser(r.requestedBy, {title: 'Field ' + (ok ? 'added' : 'not added') + ': ' + r.label, view: 'approvals', kind: 'approval',
      body: ok ? 'The field “' + r.label + '” is now part of ' + r.module + '. Upload the file again to fill it.'
        : 'Your request for the field “' + r.label + '” was not approved' + (note ? ': ' + note : '.')});
  } catch(e){}
  if(typeof render === 'function') render();
}

/* ---- where the new fields show ---- */
/* Custom fields marked to show as a column of the module's list. */
function fdListFields(module){
  const list = (DB.config && DB.config.customFields && DB.config.customFields[module]) || [];
  return list.filter(f=>f && f.list && (typeof fieldVisible !== 'function' || fieldVisible(module, f))).slice(0, 6);
}
function fdListHead(module){ return fdListFields(module).map(f=>`<th data-fd-th="${esc(f.k)}">${esc(f.l)}</th>`).join(''); }
function fdListCells(module, rec){
  return fdListFields(module).map(f=>{ const v = rec ? rec[f.k] : '';
    return `<td data-fd-td="${esc(f.k)}">${v === undefined || v === null || v === '' ? '—' : esc(f.t === 'date' && typeof fmtDate === 'function' ? fmtDate(v) : v)}</td>`; }).join('');
}
async function fdToggleList(module, id, on){
  if(!fdMayCreate()){ alert('You do not have Manage Fields permission.'); return; }
  const f = ((DB.config.customFields || {})[module] || []).find(x=>x.id === id); if(!f) return;
  f.list = !!on; await save('config'); render();
}
/* The custom fields on a record's own page. */
function fdDetailsCardHtml(module, rec){
  const list = ((DB.config && DB.config.customFields && DB.config.customFields[module]) || []).filter(f=>f && (typeof fieldVisible !== 'function' || fieldVisible(module, f)));
  if(!list.length || !rec) return '';
  return profCard('Additional Fields', list.map(f=>{ const v = rec[f.k];
    return [f.l, v === undefined || v === null || v === '' ? '' : esc(f.t === 'date' ? fmtDate(v) : v)]; }));
}
