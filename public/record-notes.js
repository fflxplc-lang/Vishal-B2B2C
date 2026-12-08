/* =====================================================================
   RECORD PAGE TOOLS — THE ⋯ MENU, NOTES AND TAGGING (01-12-2026)

   The client (CMS), lead (LMS) and review (RMS) pages had a long row of
   buttons. The row now holds what is used every day — Back, Send Form,
   Notes, Tag — and a ⋯ menu holds the rest (Edit, Delete, Export,
   History, Open Client).

   NOTES. Free-text notes on a record, newest first, each with who wrote it
   and when. Kept in their own store, recordNotes: {id, recordModule,
   recordId, clientId | leadId, text, by, at, editedAt, removed}. The
   server reads and writes them by the client's or lead's own scope (the
   communications rule in access.js), so a note is seen by exactly the
   people who see its record. A note is changed or removed only by the
   person who wrote it (or an admin); removing marks it, so it can be read
   in the store's history.

   TAG. Short labels on the record itself (record.tags, a list), shown
   as chips under its title. Any tag already used on a record of the same
   kind is offered; a new one is typed. Changing tags is an edit of the
   record, so it takes Edit permission on the module, like any other field.
   ===================================================================== */
const RN_KEY = 'recordNotes';
const RN_STORE = {CMS: 'clients', LMS: 'leads', RMS: 'reviews'};

/* ---- the ⋯ menu ----------------------------------------------------- */
/* items: [{label, icon, onclick}] (falsy ones are left out). */
function profMoreHtml(items){
  const list = (items || []).filter(Boolean);
  if(!list.length) return '';
  return `<details class="prof-more">
    <summary class="btn sm" title="More actions" aria-label="More actions">⋯</summary>
    <div class="prof-more-list" role="menu">${list.map(a=>
      `<button type="button" role="menuitem" class="prof-more-item ${a.kind || ''}" onclick="this.closest('details').open=false; ${a.onclick || ''}">${a.icon ? '<span class="pmi-ic">' + esc(a.icon) + '</span>' : ''}${esc(a.label)}</button>`
    ).join('')}</div></details>`;
}
/* A menu shut by a click anywhere else, and by Escape. */
document.addEventListener('click', e=>{
  document.querySelectorAll('details.prof-more[open]').forEach(d=>{ if(!d.contains(e.target)) d.open = false; });
}, true);
document.addEventListener('keydown', e=>{
  if(e.key === 'Escape') document.querySelectorAll('details.prof-more[open]').forEach(d=>{ d.open = false; });
});

/* ---- notes ---------------------------------------------------------- */
function rnAll(){ return Array.isArray(DB[RN_KEY]) ? DB[RN_KEY] : (DB[RN_KEY] = []); }
function rnFor(mod, id){
  return rnAll().filter(n=>n && !n.removed && n.recordModule === mod && n.recordId === id)
    .sort((a, b)=>String(b.at || '').localeCompare(String(a.at || '')));
}
function rnRecord(mod, id){ return (DB[RN_STORE[mod]] || []).find(r=>r && r.id === id) || null; }
function rnMayChange(n){ return !!n && (n.by === currentUser || (typeof isAdmin === 'function' && isAdmin())); }
function rnLabel(mod, id){
  const n = rnFor(mod, id).length;
  return n ? String(n) : '';
}
/* The client or lead a note hangs off, so the server judges it by that record's scope. */
function rnLinks(mod, id){
  if(mod === 'CMS') return {clientId: id};
  if(mod === 'LMS') return {leadId: id};
  const r = rnRecord(mod, id);
  return r && r.clientId ? {clientId: r.clientId} : {};
}
function openRecordNotes(mod, id){
  window._rnOpen = {mod, id};
  const notes = rnFor(mod, id);
  const body = `
    <div class="field"><label>Add a note</label>
      <textarea id="rnText" rows="3" placeholder="Anything worth remembering about this ${mod === 'CMS' ? 'client' : mod === 'LMS' ? 'lead' : 'review'}"></textarea></div>
    <div style="text-align:right;margin:-4px 0 12px"><button class="btn primary sm" onclick="rnAdd()">Save note</button></div>
    <div id="rnList">${notes.length ? notes.map(n=>`<div class="rn-note" data-note="${esc(n.id)}">
        <div class="rn-meta"><b>${esc(teamName(n.by) || n.by || '')}</b> · ${esc(rnFmt(n.at))}${n.editedAt ? ' · edited' : ''}
          ${rnMayChange(n) ? `<span class="rn-acts"><a href="javascript:void(0)" onclick="rnEdit('${esc(n.id)}')">Edit</a> · <a href="javascript:void(0)" onclick="rnRemove('${esc(n.id)}')">Delete</a></span>` : ''}</div>
        <div class="rn-text">${esc(n.text)}</div></div>`).join('')
      : '<div class="empty" style="padding:14px">No notes yet.</div>'}</div>`;
  openModal('Notes — ' + rnTitle(mod, id), body, `<button class="btn ghost" onclick="closeModal()">Close</button>`);
  setTimeout(()=>{ const t = document.getElementById('rnText'); if(t) t.focus(); }, 30);
}
function rnTitle(mod, id){
  const r = rnRecord(mod, id) || {};
  if(mod === 'CMS') return r.cmsName || id;
  if(mod === 'LMS') return ((r.firstName || '') + ' ' + (r.lastName || '')).trim() || id;
  return (typeof clientName === 'function' && r.clientId ? clientName(r.clientId) + ' — ' : '') + (r.reviewType || id);
}
function rnFmt(at){ return typeof fmtDateTime === 'function' ? fmtDateTime(at) : fmtDate(at); }
async function rnAdd(){
  const o = window._rnOpen; if(!o) return;
  const el = document.getElementById('rnText');
  const text = String(el && el.value || '').trim();
  if(!text){ if(typeof toast === 'function') toast('Write the note first'); return; }
  DB[RN_KEY] = rnAll().concat([Object.assign({id: uid('NOTE'), recordModule: o.mod, recordId: o.id, text, by: currentUser, at: new Date().toISOString()}, rnLinks(o.mod, o.id))]);
  await save(RN_KEY);
  openRecordNotes(o.mod, o.id);
  rnRefreshPage();
}
function rnEdit(noteId){
  const n = rnAll().find(x=>x && x.id === noteId);
  if(!rnMayChange(n)) return;
  const box = document.querySelector(`.rn-note[data-note="${CSS.escape(noteId)}"] .rn-text`);
  if(!box) return;
  box.innerHTML = `<textarea id="rnEditText" rows="3" style="width:100%">${esc(n.text)}</textarea>
    <div style="text-align:right;margin-top:4px"><button class="btn sm ghost" onclick="openRecordNotes('${jsq(n.recordModule)}','${jsq(n.recordId)}')">Cancel</button>
    <button class="btn sm primary" onclick="rnSaveEdit('${jsq(noteId)}')">Save</button></div>`;
}
async function rnSaveEdit(noteId){
  const el = document.getElementById('rnEditText');
  const text = String(el && el.value || '').trim();
  const n = rnAll().find(x=>x && x.id === noteId);
  if(!n || !rnMayChange(n)) return;
  if(!text){ return rnRemove(noteId); }
  DB[RN_KEY] = rnAll().map(x=>x && x.id === noteId ? Object.assign({}, x, {text, editedAt: new Date().toISOString(), editedBy: currentUser}) : x);
  await save(RN_KEY);
  openRecordNotes(n.recordModule, n.recordId);
}
async function rnRemove(noteId){
  const n = rnAll().find(x=>x && x.id === noteId);
  if(!n || !rnMayChange(n)) return;
  if(!confirm('Delete this note?')) return;
  DB[RN_KEY] = rnAll().map(x=>x && x.id === noteId ? Object.assign({}, x, {removed: true, removedAt: new Date().toISOString(), removedBy: currentUser}) : x);
  await save(RN_KEY);
  openRecordNotes(n.recordModule, n.recordId);
  rnRefreshPage();
}
/* The page behind the dialog shows the new count on its Notes button. */
function rnRefreshPage(){
  const o = window._rnOpen; if(!o) return;
  document.querySelectorAll(`[data-rn="${o.mod}:${o.id}"]`).forEach(b=>{
    const n = rnFor(o.mod, o.id).length;
    b.innerHTML = '🗒 Notes' + (n ? ` <span class="mod-count">${n}</span>` : '');
  });
}

/* ---- tagging -------------------------------------------------------- */
function rtTagsOf(r){ return Array.isArray(r && r.tags) ? r.tags.filter(t=>typeof t === 'string' && t.trim()) : []; }
function rtKnown(mod){
  const seen = new Map();
  (DB[RN_STORE[mod]] || []).forEach(r=>{ if(r && !r.deletedAt) rtTagsOf(r).forEach(t=>{ const k = t.toLowerCase(); if(!seen.has(k)) seen.set(k, t); }); });
  return [...seen.values()].sort((a, b)=>a.localeCompare(b));
}
function rtChipsHtml(mod, r){
  const tags = rtTagsOf(r);
  if(!tags.length) return '';
  return `<div class="rt-chips">${tags.map(t=>`<span class="rt-chip">${esc(t)}</span>`).join('')}</div>`;
}
function rtMayEdit(mod){ return typeof can === 'function' && can(mod, 'edit'); }
function openRecordTags(mod, id){
  const r = rnRecord(mod, id);
  if(!r) return;
  window._rtOpen = {mod, id, tags: rtTagsOf(r).slice()};
  rtRender();
}
function rtRender(){
  const o = window._rtOpen; if(!o) return;
  const edit = rtMayEdit(o.mod);
  const known = rtKnown(o.mod).filter(t=>!o.tags.some(x=>x.toLowerCase() === t.toLowerCase()));
  const body = `
    <div class="rt-chips" id="rtCurrent" style="margin:0 0 12px">${o.tags.length ? o.tags.map((t, i)=>`<span class="rt-chip">${esc(t)}${edit ? ` <a href="javascript:void(0)" title="Remove" onclick="window._rtOpen.tags.splice(${i},1); rtRender()">✕</a>` : ''}</span>`).join('')
      : '<span class="small-note" style="margin:0">No tags yet.</span>'}</div>
    ${edit ? `<div class="row" style="gap:6px"><input id="rtNew" type="text" placeholder="Type a tag and press Enter" list="rtKnownList" style="flex:1"
        onkeydown="if(event.key==='Enter'){event.preventDefault(); rtAddTyped();}"><button class="btn sm" onclick="rtAddTyped()">+ Add</button></div>
      <datalist id="rtKnownList">${known.map(t=>`<option value="${esc(t)}">`).join('')}</datalist>
      ${known.length ? `<div class="small-note" style="margin:10px 0 4px">Used elsewhere:</div><div class="rt-chips">${known.slice(0, 30).map(t=>`<a href="javascript:void(0)" class="rt-chip rt-pick" onclick="rtAdd('${jsq(t)}')">+ ${esc(t)}</a>`).join('')}</div>` : ''}`
      : '<p class="small-note">You need Edit permission to change the tags.</p>'}`;
  openModal('Tag — ' + rnTitle(o.mod, o.id), body, `<button class="btn ghost" onclick="closeModal()">Cancel</button>
    ${edit ? '<button class="btn primary" onclick="rtSave()">Save tags</button>' : ''}`);
  setTimeout(()=>{ const t = document.getElementById('rtNew'); if(t) t.focus(); }, 30);
}
function rtAdd(t){
  const o = window._rtOpen; if(!o) return;
  t = String(t || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if(t && !o.tags.some(x=>x.toLowerCase() === t.toLowerCase())) o.tags.push(t);
  rtRender();
}
function rtAddTyped(){ const el = document.getElementById('rtNew'); rtAdd(el && el.value); }
async function rtSave(){
  const o = window._rtOpen; if(!o || !rtMayEdit(o.mod)) return;
  const typed = document.getElementById('rtNew');
  if(typed && typed.value.trim()) rtAdd(typed.value);
  const key = RN_STORE[o.mod];
  const r = rnRecord(o.mod, o.id);
  if(!r) return;
  const before = rtTagsOf(r);
  if(JSON.stringify(before) === JSON.stringify(o.tags)){ closeModal(); return; }
  DB[key] = DB[key].map(x=>x && x.id === o.id ? Object.assign({}, x, {tags: o.tags.slice(), updatedAt: new Date().toISOString(), updatedBy: currentUser}) : x);
  await save(key);
  if(typeof logAudit === 'function') await logAudit(o.mod, o.id, 'Tags Changed', [{field: 'Tags', oldValue: before.join(', '), newValue: o.tags.join(', ')}]);
  closeModal();
  if(typeof toast === 'function') toast('Tags saved');
  if(typeof render === 'function') render();
}

/* The two buttons, the same on every record page. */
function rnActions(mod, id){
  const n = rnFor(mod, id).length;
  const r = rnRecord(mod, id);
  const t = rtTagsOf(r).length;
  return [
    {label: 'Notes', icon: '🗒', onclick: `openRecordNotes('${mod}','${id}')`, tag: n ? String(n) : '', attrs: `data-rn="${mod}:${id}"`},
    {label: 'Tag', icon: '🏷', onclick: `openRecordTags('${mod}','${id}')`, tag: t ? String(t) : ''},
  ];
}

(function(){
  const css = document.createElement('style');
  css.textContent = `.prof-more{position:relative;display:inline-block}
.prof-more>summary{list-style:none;cursor:pointer;font-weight:700;letter-spacing:1px;min-width:34px;text-align:center}
.prof-more>summary::-webkit-details-marker{display:none}
.prof-more-list{position:absolute;right:0;top:calc(100% + 4px);z-index:60;min-width:170px;background:var(--card, #fff);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.12);padding:4px;display:flex;flex-direction:column}
.prof-more-item{all:unset;box-sizing:border-box;cursor:pointer;padding:8px 12px;border-radius:7px;font-size:13px;color:var(--text);display:flex;gap:8px;align-items:center}
.prof-more-item:hover,.prof-more-item:focus{background:var(--hover, rgba(0,0,0,.05))}
.prof-more-item .pmi-ic{width:16px;text-align:center}
.rt-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.rt-chip{display:inline-flex;gap:4px;align-items:center;padding:2px 10px;border-radius:100px;font-size:12px;background:var(--chip, #eef3f5);color:var(--navy, #164B5E);border:1px solid var(--line);text-decoration:none}
.rt-chip a{color:inherit;text-decoration:none;opacity:.7}
.rt-pick{cursor:pointer}
.rn-note{border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-bottom:8px}
.rn-meta{font-size:12px;color:var(--muted);display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.rn-acts{margin-left:auto}
.rn-text{white-space:pre-wrap;margin-top:4px;font-size:13.5px}
.cp-comm{position:relative;display:inline-block;border:0!important;padding:0!important;margin:0!important;background:none!important;box-shadow:none!important}
.cp-quick{align-items:center}
.prof-head details.prof-more{border:0;padding:0;margin:0;background:none;box-shadow:none}
.cp-comm>summary{letter-spacing:normal;font-weight:inherit;min-width:0}
@media print{.prof-more{display:none}}`;
  (document.head || document.documentElement).appendChild(css);
})();
