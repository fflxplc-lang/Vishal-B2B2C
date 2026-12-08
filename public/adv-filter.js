/* =====================================================================
   ADVANCED FILTER ON EVERY MODULE (07-12-2026, Changes_B2C_07-12 §6)

   "Add an advanced filter option in every module and submodule." LMS, CMS
   and RMS already have their own panel (advBarHtml in index.html, kept as it
   is). Every other list gets this one: a condition builder over the records
   the list holds, so it works on any module without a list of filters typed
   out for each, and picks up a custom field the firm adds the day it is added.

   - A condition is a field, an operator and a value. The fields are the ones
     the rows actually carry; their names come from the module's field
     definitions where it has them (Setup › Modules and Fields), else from
     the key. A person, client or lead id is shown and chosen by name.
   - The operators fit the field: dates (on, before, after, between, empty),
     numbers (=, ≥, ≤, between), a short list of values (is, is not — chosen
     from what is there), text (contains, does not contain, is, empty).
   - Several conditions: match all of them or any of them. Each is a chip
     that can be taken off on its own; Clear all resets.
   - It only narrows what is shown, starting from what the person may see —
     no record changes, and the counts above the list follow the filter.
   - A filter stays while the page is open (per list); it is not shared.
   ===================================================================== */
(function(){
const PERSON_KEYS = /^(rmName|assignTo|assignedTo|createdBy|loggedBy|owner|userId|ownerId|assignedBy|completedBy|decidedBy|approvedBy|requestedBy|by|sentBy|updatedBy|partnerRmId)$/;
const SKIP_KEYS = /^(id|_.*|deletedAt|deletedBy|history|stateHistory|blueprintHistory|audit|attempts|edits|notes|documents|attachments|files|answers|payload|body|html|raw|token|clientLinkToken|revisionHistory|withdrawnIds|items|lines|allocations|rows|sessions)$/;
/* Never offered as a filter field, even where the row carries it. */
const PRIVATE_KEYS = /(password|passcode|secret|otp|salary|ctc|bank|ifsc|account(no|number)|aadhaa?r|pan(no|number)?$)/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}/;
function afState(key){
  const k = '_af_' + key;
  return window[k] = window[k] || {open: false, match: 'all', conds: [], draft: {field: '', op: '', v: '', v2: ''}};
}
function afFieldLabel(module, k){
  try {
    if(module && typeof moduleFieldsAll === 'function'){
      const f = moduleFieldsAll(module).find(x=>x && x.k === k);
      if(f && (f.l || f.label)) return f.l || f.label;
    }
  } catch(e){}
  const named = {rmName: 'RM', assignTo: 'Assigned to', assignedTo: 'Assigned to', createdBy: 'Created by', createdAt: 'Created on', updatedAt: 'Updated on',
    clientId: 'Client', leadId: 'Lead', loggedBy: 'Logged by', partnerId: 'Partner', referrerPartnerId: 'Partner', userId: 'Team member', status: 'Status', branch: 'Branch'};
  if(named[k]) return named[k];
  return String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^./, c=>c.toUpperCase());
}
function afShow(k, v){
  if(v === undefined || v === null || v === '') return '';
  if(PERSON_KEYS.test(k) && typeof teamName === 'function'){ const n = teamName(v); if(n && n !== '—') return n; }
  if(k === 'clientId' && typeof clientName === 'function'){ const n = clientName(v); if(n && n !== '—') return n; }
  if(k === 'leadId' && typeof leadName === 'function'){ const n = leadName(v); if(n && n !== '—') return n; }
  if(/partnerId$/i.test(k) && typeof partnerName === 'function'){ const n = partnerName(v); if(n && n !== '—') return n; }
  if(typeof v === 'boolean') return v ? 'Yes' : 'No';
  if(Array.isArray(v)) return v.map(x=>typeof x === 'object' ? '' : String(x)).filter(Boolean).join(', ');
  return String(v);
}
/* What each field is, read off the rows. */
function afFields(rows, module, extra){
  const sample = rows.slice(0, 400);
  const seen = {};
  sample.forEach(r=>{ if(!r || typeof r !== 'object') return; Object.keys(r).forEach(k=>{
    if(SKIP_KEYS.test(k) || PRIVATE_KEYS.test(k)) return;
    const v = r[k];
    if(v === null || v === undefined || v === '') { seen[k] = seen[k] || {k, vals: new Set(), n: 0, date: 0, num: 0, text: 0}; return; }
    if(typeof v === 'object' && !(Array.isArray(v) && v.every(x=>typeof x !== 'object'))) return;
    const f = seen[k] = seen[k] || {k, vals: new Set(), n: 0, date: 0, num: 0, text: 0};
    f.n++;
    const s = Array.isArray(v) ? v.join(', ') : String(v);
    if(f.vals.size < 61) f.vals.add(Array.isArray(v) ? s : v);
    if(typeof v === 'number' || (/^-?\d+(\.\d+)?$/.test(s) && !/^0\d/.test(s) && s.length < 13)) f.num++;
    else if(DATE_RE.test(s)) f.date++;
    else f.text++;
  }); });
  const out = Object.values(seen).filter(f=>f.n).map(f=>{
    const type = f.date >= f.n * 0.8 ? 'date' : f.num >= f.n * 0.9 && !PERSON_KEYS.test(f.k) && !/Id$/.test(f.k) ? 'number'
      : (f.vals.size <= 60 && (PERSON_KEYS.test(f.k) || /Id$/.test(f.k) || f.vals.size <= Math.max(25, f.n * 0.5))) ? 'pick' : 'text';
    return {k: f.k, type, label: afFieldLabel(module, f.k), vals: [...f.vals]};
  });
  (extra || []).forEach(x=>{ if(!out.some(f=>f.k === x.k)) out.push(Object.assign({type: 'text', vals: []}, x)); });
  return out.sort((a, b)=>a.label.localeCompare(b.label));
}
const OPS = {
  date: [['on', 'is on'], ['after', 'is on or after'], ['before', 'is on or before'], ['between', 'is between'], ['empty', 'is empty'], ['set', 'is not empty']],
  number: [['eq', '='], ['gte', '≥'], ['lte', '≤'], ['between', 'is between'], ['empty', 'is empty']],
  pick: [['is', 'is'], ['not', 'is not'], ['empty', 'is empty'], ['set', 'is not empty']],
  text: [['has', 'contains'], ['nothas', 'does not contain'], ['eq', 'is exactly'], ['empty', 'is empty'], ['set', 'is not empty']],
};
function afGet(r, c, extra){
  const x = (extra || []).find(e=>e.k === c.field);
  return x && x.get ? x.get(r) : r[c.field];
}
function afTest(r, c, extra){
  const raw = afGet(r, c, extra);
  const s = raw === undefined || raw === null ? '' : (Array.isArray(raw) ? raw.join(', ') : String(raw));
  const empty = s.trim() === '';
  switch(c.op){
    case 'empty': return empty;
    case 'set': return !empty;
    case 'on': return s.slice(0, 10) === c.v;
    case 'after': return !empty && s.slice(0, 10) >= c.v;
    case 'before': return !empty && s.slice(0, 10) <= c.v;
    case 'between': {
      if(c.type === 'number'){ const n = Number(String(raw).replace(/[^0-9.-]/g, '')); return !empty && isFinite(n) && (c.v === '' || n >= Number(c.v)) && (c.v2 === '' || n <= Number(c.v2)); }
      return !empty && (!c.v || s.slice(0, 10) >= c.v) && (!c.v2 || s.slice(0, 10) <= c.v2);
    }
    case 'eq': return c.type === 'number' ? (!empty && Number(String(raw).replace(/[^0-9.-]/g, '')) === Number(c.v)) : s.toLowerCase() === String(c.v).toLowerCase();
    case 'gte': return !empty && Number(String(raw).replace(/[^0-9.-]/g, '')) >= Number(c.v);
    case 'lte': return !empty && Number(String(raw).replace(/[^0-9.-]/g, '')) <= Number(c.v);
    case 'is': return Array.isArray(raw) ? raw.map(String).includes(String(c.v)) : s === String(c.v);
    case 'not': return Array.isArray(raw) ? !raw.map(String).includes(String(c.v)) : s !== String(c.v);
    case 'has': return (s + ' ' + afShow(c.field, raw)).toLowerCase().includes(String(c.v).toLowerCase());
    case 'nothas': return !(s + ' ' + afShow(c.field, raw)).toLowerCase().includes(String(c.v).toLowerCase());
  }
  return true;
}
/* The rows the list should show. */
window.afApply = function(key, rows, extra){
  const st = afState(key);
  if(!st.conds.length || !Array.isArray(rows)) return rows;
  return rows.filter(r=>st.match === 'any' ? st.conds.some(c=>afTest(r, c, extra)) : st.conds.every(c=>afTest(r, c, extra)));
};
window.afActive = function(key){ return afState(key).conds.length; };
function afCondText(c, fields){
  const f = fields.find(x=>x.k === c.field) || {label: afFieldLabel('', c.field), type: c.type};
  const op = (OPS[c.type] || OPS.text).find(o=>o[0] === c.op) || ['', c.op];
  const val = ['empty', 'set'].includes(c.op) ? '' : c.op === 'between' ? (c.type === 'date' ? fmtDate(c.v || '') + ' – ' + fmtDate(c.v2 || '') : (c.v || '…') + ' – ' + (c.v2 || '…'))
    : c.type === 'date' ? fmtDate(c.v) : (afShow(c.field, c.v) || c.v);
  return f.label + ' ' + op[1] + (val ? ' ' + val : '');
}
window.afBarHtml = function(key, rows, module, extra){
  const st = afState(key);
  const fields = afFields(rows || [], module, extra);
  const n = st.conds.length;
  const d = st.draft;
  const f = fields.find(x=>x.k === d.field);
  const ops = f ? OPS[f.type] : [];
  const op = f ? (ops.find(o=>o[0] === d.op) ? d.op : ops[0][0]) : '';
  const noVal = ['empty', 'set'].includes(op);
  let valHtml = '';
  if(f && !noVal){
    if(f.type === 'date') valHtml = `<input type="date" id="afV_${key}" value="${esc(d.v)}" onchange="afDraft('${key}','v',this.value)">` + (op === 'between' ? ` and <input type="date" id="afV2_${key}" value="${esc(d.v2)}" onchange="afDraft('${key}','v2',this.value)">` : '');
    else if(f.type === 'number') valHtml = `<input type="number" id="afV_${key}" value="${esc(d.v)}" onchange="afDraft('${key}','v',this.value)" style="width:120px">` + (op === 'between' ? ` and <input type="number" id="afV2_${key}" value="${esc(d.v2)}" onchange="afDraft('${key}','v2',this.value)" style="width:120px">` : '');
    else if(f.type === 'pick') valHtml = `<select id="afV_${key}" onchange="afDraft('${key}','v',this.value)"><option value="">Choose…</option>${
      f.vals.map(v=>({v: String(v), t: afShow(f.k, v) || String(v)})).sort((a, b)=>a.t.localeCompare(b.t)).map(o=>`<option value="${esc(o.v)}" ${String(d.v) === o.v ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}</select>`;
    else valHtml = `<input type="search" id="afV_${key}" value="${esc(d.v)}" placeholder="Value" oninput="afDraft('${key}','v',this.value,true)">`;
  }
  const chips = st.conds.map((c, i)=>`<button type="button" class="adv-chip af-chip" title="Remove this condition" onclick="afRemove('${key}',${i})">${esc(afCondText(c, fields))} ✕</button>`).join(n > 1 ? `<span class="af-join">${st.match === 'any' ? 'or' : 'and'}</span>` : '');
  return `<div class="adv-wrap af-wrap" id="af_${key}" data-af="${esc(key)}">
    <div class="adv-top">
      <button type="button" class="btn sm ${st.open || n ? 'primary' : ''}" id="afBtn_${key}" onclick="afToggle('${key}')">⚙ Advanced filter${n ? ' (' + n + ')' : ''}</button>
      ${chips}${n ? `<button type="button" class="btn sm ghost" onclick="afClear('${key}')">Clear all</button>` : ''}
    </div>
    ${st.open ? `<div class="card adv-panel af-panel">
      ${n > 1 ? `<div class="row" style="gap:6px;margin-bottom:8px;align-items:center"><span class="small-note" style="margin:0">Show records matching</span>
        <select id="afMatch_${key}" onchange="afSet('${key}','match',this.value)"><option value="all" ${st.match === 'all' ? 'selected' : ''}>all of these</option><option value="any" ${st.match === 'any' ? 'selected' : ''}>any of these</option></select></div>` : ''}
      <div class="row af-row" style="gap:6px;flex-wrap:wrap;align-items:center">
        <select id="afF_${key}" onchange="afDraft('${key}','field',this.value)"><option value="">Field…</option>${fields.map(x=>`<option value="${esc(x.k)}" ${x.k === d.field ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>
        ${f ? `<select id="afO_${key}" onchange="afDraft('${key}','op',this.value)">${ops.map(o=>`<option value="${o[0]}" ${o[0] === op ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>` : ''}
        ${valHtml}
        <button type="button" class="btn sm" id="afAdd_${key}" onclick="afAdd('${key}')" ${f ? '' : 'disabled'}>+ Add condition</button>
      </div>
      <div class="adv-foot"><span class="small-note" style="margin:0">Conditions only narrow what is shown — no record is changed.</span>
        <span class="row" style="gap:8px"><button type="button" class="btn sm ghost" onclick="afClear('${key}')">Reset</button>
        <button type="button" class="btn sm" onclick="afToggle('${key}')">Done</button></span></div>
    </div>` : ''}
  </div>`;
};
window.afToggle = function(key){ const st = afState(key); st.open = !st.open; render(); };
window.afSet = function(key, k, v){ afState(key)[k] = v; render(); };
window.afDraft = function(key, k, v, keepFocus){
  const st = afState(key);
  st.draft[k] = v;
  if(k === 'field'){ st.draft.op = ''; st.draft.v = ''; st.draft.v2 = ''; }
  if(k === 'op' && ['empty', 'set'].includes(v)){ st.draft.v = ''; st.draft.v2 = ''; }
  if(keepFocus) return;                     // typing a value: no redraw until it is added
  render();
};
window.afAdd = function(key){
  const st = afState(key), d = st.draft;
  if(!d.field) return;
  const box = document.getElementById('af_' + key);
  const typeSel = box ? box.querySelector('#afO_' + key) : null;
  const op = d.op || (typeSel ? typeSel.value : '');
  const v = d.v !== '' ? d.v : String((document.getElementById('afV_' + key) || {}).value || '');
  const v2 = d.v2 !== '' ? d.v2 : String((document.getElementById('afV2_' + key) || {}).value || '');
  const type = (window._afTypes && window._afTypes[key] && window._afTypes[key][d.field]) || '';
  if(!['empty', 'set'].includes(op) && v === '' && !(op === 'between' && v2 !== '')){ alert('Give the condition a value.'); return; }
  st.conds.push({field: d.field, op, v, v2, type});
  st.draft = {field: '', op: '', v: '', v2: ''};
  render();
};
window.afRemove = function(key, i){ afState(key).conds.splice(i, 1); render(); };
window.afClear = function(key){ const st = afState(key); st.conds = []; st.draft = {field: '', op: '', v: '', v2: ''}; render(); };
/* The type of each field, remembered when the bar is drawn, so a condition knows how to compare. */
const draw = window.afBarHtml;
window.afBarHtml = function(key, rows, module, extra){
  const fields = afFields(rows || [], module, extra);
  window._afTypes = window._afTypes || {};
  window._afTypes[key] = {};
  fields.forEach(f=>{ window._afTypes[key][f.k] = f.type; });
  return draw(key, rows, module, extra);
};
window.afFieldsFor = afFields;
})();
/* Wiring a list in takes one line where its rows are filtered — rows = afUse(key, all, rows, module) —
   and the bar draws itself where the list's search row (listSearchRow) or branch tabs are drawn; a page
   with neither calls afCtxBar() where the bar should go. */
window.afUse = function(key, base, rows, module, extra){
  window._afCtx = {key, base, module, extra, view: typeof currentView !== 'undefined' ? currentView : ''};
  return window.afApply(key, rows, extra);
};
window.afCtxBar = function(){
  const c = window._afCtx;
  if(!c || (typeof currentView !== 'undefined' && c.view !== currentView)) return '';
  window._afCtx = null;
  return window.afBarHtml(c.key, c.base, c.module, c.extra);
};
