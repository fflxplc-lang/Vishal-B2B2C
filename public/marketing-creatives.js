/* =====================================================================
   MARKETING CREATIVES (26-11-2026)

   Marketing › Creatives (also Setup › Marketing Creatives). The firm
   uploads its own creatives — festival and birthday images, videos,
   brochures, factsheets, any file — and each one works from the moment
   it is uploaded, with nothing in the code naming it:

     • a creative is described, not coded: a name, its category (from
       Setup › Marketing's list), the occasion it is for (from the firm's
       own occasions calendar), the channels it suits, a caption that may
       use the same {{variables}} as every template, the dates it is valid
       between, and on/off;
     • a campaign template can carry creatives, a campaign picks them up
       from its template or by hand, and an e-mail send attaches them to
       every letter (the mail server already takes attachments);
     • the OCCASIONS CALENDAR is the firm's own list of dates (Diwali,
       Holi, the firm's anniversary, an NFO launch…) — a drip journey can
       fire on any of them, and when it carries no creative of its own it
       sends the active creatives tagged for that occasion. A new festival
       is a new row here and a new upload, not a release;
     • a creative can be shared straight to WhatsApp from a phone (the
       system share sheet, with the file), downloaded, or its caption
       copied.

   Stores: creatives (one line per creative: what it is, never the file);
   creativeFile.<id> (the file itself, a key of its own as a ticket image
   or an upload's rows are, so the list stays small and a save does not
   carry every image again); DB.config.marketingOccasions (the calendar).
   ===================================================================== */
const MC_MAX_BYTES = 15 * 1024 * 1024;        // the server takes 25 MB a request; a data URL is a third bigger
const MC_MAIL_MAX_BYTES = 9 * 1024 * 1024;    // what a mailbox will take attached, all files together
const mcFileKey = id => 'creativeFile.' + id;
const mcCache = {};                           // id -> data URL, once read
function mcCreatives(all){ return (DB.creatives || []).filter(c=>c && !c.deletedAt && (all || c.active !== false)); }
function mcKind(type, name){
  const t = String(type || ''), n = String(name || '').toLowerCase();
  if(/^image\//.test(t)) return 'image';
  if(/^video\//.test(t)) return 'video';
  if(/pdf/.test(t) || /\.pdf$/.test(n)) return 'pdf';
  if(/\.(pptx?|key)$/.test(n) || /presentation/.test(t)) return 'deck';
  if(/\.(docx?|txt|rtf)$/.test(n) || /word|text\//.test(t)) return 'document';
  return 'file';
}
const MC_KIND_ICON = {image: '🖼', video: '🎬', pdf: '📄', deck: '📊', document: '📝', file: '📎'};
function mcCanEdit(){ return typeof can === 'function' && (can('Campaigns', 'create') || can('Campaigns', 'edit') || isAdmin()); }
function mcCanDelete(){ return typeof can === 'function' && (can('Campaigns', 'delete') || isAdmin()); }
function mcCategories(){ return typeof cfgLabels === 'function' ? (cfgLabels('campaign.creativeCategories') || []) : []; }
function mcOccasions(all){ return (((DB.config || {}).marketingOccasions) || []).filter(o=>o && o.id && !o.deletedAt && (all || o.active !== false)); }
function mcOccasion(id){ return mcOccasions(true).find(o=>o.id === id) || null; }
/* The next date an occasion falls on: MM-DD repeats every year; YYYY-MM-DD is that day only. */
function mcNextDate(o, from){
  const today = from || new Date().toISOString().slice(0, 10);
  const d = String(o && o.date || '');
  if(/^\d{4}-\d{2}-\d{2}$/.test(d)) return d >= today ? d : '';
  if(/^\d{2}-\d{2}$/.test(d)){ const y = Number(today.slice(0, 4)); const t = y + '-' + d; return t >= today ? t : (y + 1) + '-' + d; }
  return '';
}
function mcOccasionToday(o, today){
  const d = String(o && o.date || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d === today : /^\d{2}-\d{2}$/.test(d) ? today.slice(5) === d : false;
}
/* Usable today: active, and inside its validity dates. */
function mcUsable(c, today){
  today = today || new Date().toISOString().slice(0, 10);
  return c && !c.deletedAt && c.active !== false && (!c.validFrom || c.validFrom <= today) && (!c.validTo || c.validTo >= today);
}
async function mcLoad(ids){
  const want = (ids || []).filter(id=>id && !mcCache[id]);
  if(!want.length) return false;
  await Promise.all(want.map(async id=>{ const f = await sget(mcFileKey(id), null); mcCache[id] = (f && f.dataUrl) || 'missing'; }));
  return true;
}
const mcReadFile = f => new Promise((res, rej)=>{ const r = new FileReader(); r.onload = ()=>res(r.result); r.onerror = ()=>rej(r.error); r.readAsDataURL(f); });

/* ---- upload ------------------------------------------------------------------------- */
async function mcUpload(input){
  if(!mcCanEdit()){ alert('You do not have permission to add creatives.'); return; }
  const files = Array.from((input && input.files) || (Array.isArray(input) ? input : []));
  if(input && input.files) input.value = '';
  const made = [];
  for(const f of files){
    if(!f.size){ alert('“' + f.name + '” is empty.'); continue; }
    if(f.size > MC_MAX_BYTES){ alert('“' + f.name + '” is ' + fmtBytes(f.size) + '. A creative can be up to ' + fmtBytes(MC_MAX_BYTES) + ' — for a longer video, upload it to YouTube or Drive and put the link in the caption.'); continue; }
    let dataUrl;
    try { dataUrl = await mcReadFile(f); } catch(e){ alert('“' + f.name + '” could not be read. Please try again.'); continue; }
    const id = uid('CRV');
    const type = f.type || 'application/octet-stream';
    if(await sset(mcFileKey(id), {name: f.name, type, dataUrl}) === false){ alert('“' + f.name + '” could not be saved. Please try again.'); continue; }
    mcCache[id] = dataUrl;
    const now = new Date().toISOString();
    const F = window._mcFilter || {};
    made.push({id, name: String(f.name).replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || f.name, kind: mcKind(type, f.name), fileName: f.name, type, size: f.size, hasFile: true,
      category: F.category || '', occasionId: F.occasion || '', channels: ['Email', 'WhatsApp'], caption: '', tags: '', validFrom: '', validTo: '', active: true,
      createdAt: now, createdBy: currentUser});
  }
  if(!made.length) return [];
  DB.creatives = (DB.creatives || []).concat(made);
  await save('creatives');
  await logAudit('Campaigns', made[0].id, made.length === 1 ? 'Creative uploaded' : made.length + ' creatives uploaded', made.map(c=>({field: 'Creative', oldValue: '', newValue: c.fileName + ' (' + fmtBytes(c.size) + ')'})));
  render();
  if(made.length === 1) mcOpenForm(made[0].id);
  return made.map(c=>c.id);
}

/* ---- the creative's own form ------------------------------------------------------------ */
function mcOpenForm(id){
  const c = mcCreatives(true).find(x=>x.id === id); if(!c) return;
  if(!mcCanEdit()){ mcPreview(id); return; }
  const cats = mcCategories(); const occ = mcOccasions();
  const chans = typeof cfgLabels === 'function' ? cfgLabels('campaign.channels') : ['Email', 'WhatsApp'];
  if(c.kind === 'image' && !mcCache[id]) mcLoad([id]).then(got=>{ if(got){ const el = document.getElementById('mcFormThumb'); if(el) el.innerHTML = mcThumbHtml(c, 220); } });
  openModal('Creative — ' + esc(c.name), `<div id="mcForm" data-id="${esc(c.id)}">
    <div class="row" style="gap:14px;align-items:flex-start;flex-wrap:wrap">
      <div id="mcFormThumb" style="flex:0 0 220px">${mcThumbHtml(c, 220)}</div>
      <div style="flex:1;min-width:260px">
        <div class="field"><label>Name *</label><input id="mc_name" value="${esc(c.name)}"></div>
        <div class="field-grid">
          <div class="field"><label>Category</label><select id="mc_category"><option value="">—</option>${cats.concat(c.category && cats.indexOf(c.category) < 0 ? [c.category] : []).map(x=>`<option value="${esc(x)}" ${x === c.category ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
          <div class="field"><label>Occasion</label><select id="mc_occasion"><option value="">—</option>${occ.map(o=>`<option value="${esc(o.id)}" ${o.id === c.occasionId ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>
        </div>
        <div class="field"><label>Channels it suits</label><div class="row" style="gap:10px;flex-wrap:wrap">${chans.map(ch=>`<label style="font-size:13px;display:flex;gap:4px;align-items:center"><input type="checkbox" class="mc-ch" value="${esc(ch)}" ${(c.channels || []).indexOf(ch) >= 0 ? 'checked' : ''}>${esc(ch)}</label>`).join('')}</div></div>
        <div class="field-grid">
          <div class="field"><label>Valid from</label><input type="date" id="mc_from" value="${esc(c.validFrom || '')}"></div>
          <div class="field"><label>Valid to</label><input type="date" id="mc_to" value="${esc(c.validTo || '')}"></div>
        </div>
      </div></div>
    <div class="field"><label>Caption <span class="small-note" style="margin:0">(the text that goes with it — the template variables work here too)</span></label>
      <textarea id="mc_caption" style="min-height:90px">${esc(c.caption || '')}</textarea></div>
    <div class="small-note" style="margin-top:0">Variables: ${(typeof cfgList === 'function' ? cfgList('campaign.variables') : []).map(v=>'<code>{{' + esc(v.label) + '}}</code>').join(' ')}</div>
    <div class="field"><label>Tags</label><input id="mc_tags" value="${esc(c.tags || '')}" placeholder="comma separated, e.g. equity, SIP, women"></div>
    <div class="field"><label>Status</label><select id="mc_active"><option value="1" ${c.active !== false ? 'selected' : ''}>Active</option><option value="0" ${c.active === false ? 'selected' : ''}>Inactive</option></select></div>
    <div class="small-note">${esc(c.fileName)} · ${esc(fmtBytes(c.size || 0))} · uploaded ${esc(fmtDate(c.createdAt))} by ${esc(teamName(c.createdBy))}</div>
  </div>`, `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" id="mcSave" onclick="mcSaveForm('${jsq(c.id)}')">Save</button>`, {wide: true});
}
async function mcSaveForm(id){
  const c = mcCreatives(true).find(x=>x.id === id); if(!c || !mcCanEdit()) return;
  const v = k => (document.getElementById(k) || {}).value || '';
  const name = v('mc_name').trim();
  if(!name){ alert('Give the creative a name.'); return; }
  const from = v('mc_from'), to = v('mc_to');
  if(from && to && to < from){ alert('“Valid to” is before “Valid from”.'); return; }
  const before = JSON.stringify([c.name, c.category, c.occasionId, c.channels, c.caption, c.tags, c.validFrom, c.validTo, c.active]);
  Object.assign(c, {name, category: v('mc_category'), occasionId: v('mc_occasion'), caption: v('mc_caption'), tags: v('mc_tags'), validFrom: from, validTo: to,
    active: v('mc_active') !== '0', channels: [...document.querySelectorAll('#mcForm .mc-ch')].filter(x=>x.checked).map(x=>x.value),
    updatedAt: new Date().toISOString(), updatedBy: currentUser});
  await save('creatives');
  if(before !== JSON.stringify([c.name, c.category, c.occasionId, c.channels, c.caption, c.tags, c.validFrom, c.validTo, c.active]))
    await logAudit('Campaigns', c.id, 'Creative updated', [{field: 'Creative', oldValue: '', newValue: c.name}]);
  closeModal(); render();
}
async function mcToggle(id){
  const c = mcCreatives(true).find(x=>x.id === id); if(!c || !mcCanEdit()) return;
  c.active = c.active === false; c.updatedAt = new Date().toISOString(); c.updatedBy = currentUser;
  await save('creatives');
  await logAudit('Campaigns', c.id, c.active ? 'Creative activated' : 'Creative deactivated', [{field: 'Creative', oldValue: '', newValue: c.name}]);
  render();
}
async function mcDelete(id){
  const c = mcCreatives(true).find(x=>x.id === id); if(!c) return;
  if(!mcCanDelete()){ alert('You do not have permission to delete creatives.'); return; }
  const used = (DB.campaignTemplates || []).filter(t=>!t.isArchived && (t.creativeIds || []).indexOf(id) >= 0).map(t=>t.name)
    .concat((DB.campaigns || []).filter(x=>!x.deletedAt && (x.mode === 'drip' ? x.active : x.status !== 'Sent') && (x.creativeIds || []).indexOf(id) >= 0).map(x=>x.name));
  if(!confirm('Delete the creative “' + c.name + '”?' + (used.length ? '\n\nIt is attached to: ' + used.join(', ') + '. Those will go out without it.' : '') + '\n\nCampaigns already sent keep their record of it.')) return;
  c.deletedAt = new Date().toISOString(); c.deletedBy = currentUser;
  await save('creatives');
  if(c.hasFile){ await sdel(mcFileKey(id)); delete mcCache[id]; }
  await logAudit('Campaigns', c.id, 'Creative deleted', [{field: 'Creative', oldValue: c.name, newValue: ''}]);
  render();
}
function mcThumbHtml(c, size){
  const s = size || 150;
  const src = mcCache[c.id];
  if(c.kind === 'image' && src && src !== 'missing') return `<img src="${esc(src)}" alt="${esc(c.name)}" style="width:100%;max-width:${s}px;max-height:${s}px;object-fit:contain;border-radius:8px;background:var(--bg)">`;
  if(c.kind === 'video' && src && src !== 'missing') return `<video src="${esc(src)}" controls style="width:100%;max-width:${s}px;max-height:${s}px;border-radius:8px"></video>`;
  return `<div style="width:100%;max-width:${s}px;height:${Math.round(s * 0.66)}px;display:flex;align-items:center;justify-content:center;font-size:${Math.round(s / 4)}px;background:var(--bg);border-radius:8px">${MC_KIND_ICON[c.kind] || '📎'}</div>`;
}
async function mcPreview(id){
  const c = mcCreatives(true).find(x=>x.id === id); if(!c) return;
  await mcLoad([id]);
  const src = mcCache[id];
  const sample = (DB.clients || [])[0] ? contactOf({kind: 'client', rec: DB.clients[0]}) : {name: 'Sample Client', firstName: 'Sample', lastName: 'Client', rmName: teamName(currentUser)};
  openModal(esc(c.name), `<div id="mcPreview">${c.kind === 'image' || c.kind === 'video' ? mcThumbHtml(c, 640)
      : c.kind === 'pdf' && src && src !== 'missing' ? `<iframe src="${esc(src)}" style="width:100%;height:60vh;border:0;border-radius:8px"></iframe>` : mcThumbHtml(c, 220)}
    ${c.caption ? `<div class="card" style="background:var(--bg);white-space:pre-wrap;font-size:13px;margin-top:10px">${esc(renderTemplate(c.caption, sample))}</div>` : ''}</div>`,
    `<button class="btn" onclick="closeModal()">Close</button>
     ${c.caption ? `<button class="btn" onclick="mcCopyCaption('${jsq(id)}')">Copy caption</button>` : ''}
     <button class="btn" onclick="mcDownload('${jsq(id)}')">⬇ Download</button>
     <button class="btn primary" onclick="mcShare('${jsq(id)}')">Share…</button>`, {wide: true});
}
async function mcDownload(id){
  const c = mcCreatives(true).find(x=>x.id === id); if(!c) return;
  await mcLoad([id]);
  const src = mcCache[id];
  if(!src || src === 'missing'){ alert('The file for this creative is not on the server.'); return; }
  const a = document.createElement('a'); a.href = src; a.download = c.fileName || c.name; document.body.appendChild(a); a.click(); a.remove();
}
function mcCopyCaption(id){
  const c = mcCreatives(true).find(x=>x.id === id); if(!c) return;
  const text = c.caption || '';
  if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(()=>alert('Caption copied.'), ()=>prompt('Copy the caption:', text));
  else prompt('Copy the caption:', text);
}
/* On a phone the system share sheet takes the file itself to WhatsApp (or anywhere); elsewhere
   WhatsApp opens with the caption, and the file is downloaded to attach. */
async function mcShare(id){
  const c = mcCreatives(true).find(x=>x.id === id); if(!c) return;
  await mcLoad([id]);
  const src = mcCache[id];
  try {
    if(src && src !== 'missing' && navigator.canShare){
      const blob = await (await fetch(src)).blob();
      const file = new File([blob], c.fileName || c.name, {type: c.type || blob.type});
      if(navigator.canShare({files: [file]})){ await navigator.share({files: [file], title: c.name, text: c.caption || ''}); return; }
    }
  } catch(e){ if(e && e.name === 'AbortError') return; }
  window.open('https://wa.me/?text=' + encodeURIComponent(c.caption || c.name), '_blank', 'noopener');
  await mcDownload(id);
}

/* ---- campaign hooks ---------------------------------------------------------------------- */
/* The creatives a campaign sends: its own, or — a journey on an occasion with none of its own —
   the usable creatives tagged for that occasion that suit the channel. */
function mcForCampaign(camp, channel, today){
  today = today || new Date().toISOString().slice(0, 10);
  const all = mcCreatives(true);
  let list = (camp.creativeIds || []).map(id=>all.find(c=>c.id === id)).filter(c=>mcUsable(c, today));
  if(!list.length && camp.occasionId && camp.autoOccasionCreative !== false)
    list = all.filter(c=>c.occasionId === camp.occasionId && mcUsable(c, today));
  if(channel) list = list.filter(c=>!(c.channels || []).length || c.channels.indexOf(channel) >= 0);
  return list;
}
/* What goes with an e-mail: the files, as the mail server takes them, up to what a mailbox accepts. */
async function mcAttachments(camp, today){
  const list = mcForCampaign(camp, 'Email', today);
  if(!list.length) return {attachments: [], left: []};
  await mcLoad(list.map(c=>c.id));
  const out = [], left = [];
  let bytes = 0;
  for(const c of list){
    const src = mcCache[c.id];
    if(!src || src === 'missing'){ left.push(c.name + ' (file missing)'); continue; }
    const m = /^data:([^;,]*)(;base64)?,(.*)$/.exec(src);
    if(!m){ left.push(c.name); continue; }
    const content = m[2] ? m[3] : btoa(unescape(decodeURIComponent(m[3])));
    const size = Math.floor(content.length * 3 / 4);
    if(bytes + size > MC_MAIL_MAX_BYTES){ left.push(c.name + ' (too big to attach)'); continue; }
    bytes += size;
    out.push({filename: c.fileName || c.name, contentType: m[1] || c.type || 'application/octet-stream', content});
  }
  return {attachments: out, left};
}
/* The picker the template form and the campaign wizard both use. */
function mcPickerHtml(selected, channel, onToggle){
  const list = mcCreatives().filter(c=>!channel || !(c.channels || []).length || c.channels.indexOf(channel) >= 0);
  if(!list.length) return `<div class="small-note" style="margin:0">No creatives yet — upload them under Marketing › Creatives.</div>`;
  const imgs = list.filter(c=>c.kind === 'image' && !mcCache[c.id]).map(c=>c.id);
  if(imgs.length) mcLoad(imgs).then(got=>{ if(got) document.querySelectorAll('[data-mc-thumb]').forEach(el=>{ const c = list.find(x=>x.id === el.dataset.mcThumb); if(c) el.innerHTML = mcThumbHtml(c, 64); }); });
  return `<div class="mc-pick" style="display:flex;gap:8px;flex-wrap:wrap">${list.map(c=>{ const on = (selected || []).indexOf(c.id) >= 0;
    return `<label class="mc-pick-item" data-mc="${esc(c.id)}" style="width:96px;border:2px solid ${on ? 'var(--accent, var(--info))' : 'var(--line)'};border-radius:10px;padding:4px;cursor:pointer;font-size:11px;text-align:center">
      <input type="checkbox" style="display:none" ${on ? 'checked' : ''} onchange="${onToggle}('${jsq(c.id)}', this.checked)">
      <div data-mc-thumb="${esc(c.id)}">${mcThumbHtml(c, 64)}</div><div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(c.name)}">${esc(c.name)}</div></label>`; }).join('')}</div>`;
}
function mcTplToggle(id, on){ const w = window._tplCreatives = (window._tplCreatives || []).filter(x=>x !== id); if(on) w.push(id); const el = document.getElementById('tplCreatives'); if(el) el.innerHTML = mcPickerHtml(window._tplCreatives, window._tplCreativeChannel, 'mcTplToggle'); }
function mcCwToggle(id, on){
  const w = typeof cwState === 'function' ? cwState() : null; if(!w) return;
  w.creativeIds = (w.creativeIds || []).filter(x=>x !== id); if(on) w.creativeIds.push(id);
  const el = document.getElementById('cwCreatives'); if(el) el.innerHTML = mcPickerHtml(w.creativeIds, (w.channels || '').split(',')[0], 'mcCwToggle');
}
function mcCwInsertCaption(){
  const w = typeof cwState === 'function' ? cwState() : null; if(!w) return;
  const caps = (w.creativeIds || []).map(id=>mcCreatives(true).find(c=>c.id === id)).filter(c=>c && c.caption).map(c=>c.caption);
  if(!caps.length){ alert('None of the creatives picked has a caption.'); return; }
  w.body = (w.body ? w.body + '\n\n' : '') + caps.join('\n\n');
  renderCampaignWizard();
}

/* ---- the occasions calendar ------------------------------------------------------------------ */
async function mcSaveOccasions(list, what, label){
  DB.config.marketingOccasions = list;
  await save('config');
  await logAudit('Campaigns', 'marketingOccasions', what, [{field: 'Occasion', oldValue: '', newValue: label}]);
  render();
}
async function mcAddOccasion(){
  if(!mcCanEdit()) return;
  const label = String((document.getElementById('mcOccLabel') || {}).value || '').trim();
  const raw = String((document.getElementById('mcOccDate') || {}).value || '').trim();
  const yearly = !!(document.getElementById('mcOccYearly') || {}).checked;
  if(!label){ alert('Name the occasion.'); return; }
  if(!/^\d{4}-\d{2}-\d{2}$/.test(raw)){ alert('Pick the date it falls on.'); return; }
  if(mcOccasions(true).some(o=>String(o.label).toLowerCase() === label.toLowerCase())){ alert('“' + label + '” is already on the calendar.'); return; }
  const list = mcOccasions(true).concat([{id: uid('OCC'), label, date: yearly ? raw.slice(5) : raw, active: true, createdAt: new Date().toISOString(), createdBy: currentUser}]);
  await mcSaveOccasions(list, 'Occasion added', label + ' · ' + (yearly ? 'every ' + raw.slice(5) : raw));
}
async function mcRemoveOccasion(id){
  if(!mcCanEdit()) return;
  const o = mcOccasion(id); if(!o) return;
  if(!confirm('Take “' + o.label + '” off the calendar?\n\nCreatives tagged with it keep the tag; a journey on it stops firing.')) return;
  /* marked removed rather than dropped: a save merges, and the line would come back from the server copy */
  const list = mcOccasions(true).map(x=>x.id === id ? Object.assign({}, x, {deletedAt: new Date().toISOString(), deletedBy: currentUser}) : x)
    .concat(((DB.config || {}).marketingOccasions || []).filter(x=>x && x.deletedAt));
  await mcSaveOccasions(list, 'Occasion removed', o.label);
}
function mcOccasionsHtml(){
  const canEdit = mcCanEdit();
  const today = new Date().toISOString().slice(0, 10);
  const list = mcOccasions(true).map(o=>({o, next: mcNextDate(o, today)})).sort((a, b)=>(a.next || '9999').localeCompare(b.next || '9999'));
  return `<div class="card" id="mcOccasions" style="margin-top:14px"><div class="section-title" style="margin-top:0">Occasions calendar</div>
    <div class="small-note" style="margin:0 0 8px">The firm’s own dates — festivals, the firm’s anniversary, an NFO, a seminar. Tag creatives with them, and a drip journey can fire on any of them. A date every year repeats by itself.</div>
    <div class="table-wrap"><table><thead><tr><th>Occasion</th><th>Date</th><th>Next</th><th>Creatives ready</th><th></th></tr></thead><tbody>
    ${list.map(({o, next})=>{ const ready = mcCreatives().filter(c=>c.occasionId === o.id && mcUsable(c, next || today)).length;
      const soon = next && (new Date(next) - new Date(today)) / 864e5 <= 30;
      return `<tr data-occ="${esc(o.id)}"><td><b>${esc(o.label)}</b></td><td>${/^\d{2}-\d{2}$/.test(o.date) ? 'Every year, ' + esc(o.date) : esc(o.date)}</td>
        <td>${next ? esc(fmtDate(next)) : '<span class="small-note" style="margin:0">passed</span>'}</td>
        <td>${ready ? `<span class="badge ok">${ready}</span>` : soon ? '<span class="badge warn">none — upload one</span>' : '<span class="badge muted">0</span>'}</td>
        <td>${canEdit ? `<button class="btn sm ghost" style="color:var(--danger)" onclick="mcRemoveOccasion('${jsq(o.id)}')">Remove</button>` : ''}</td></tr>`; }).join('')
      || `<tr><td colspan="5" class="empty">No occasions yet.</td></tr>`}
    </tbody></table></div>
    ${canEdit ? `<div class="row" style="gap:8px;align-items:flex-end;flex-wrap:wrap;margin-top:10px">
      <div class="field" style="margin:0"><label>Occasion</label><input id="mcOccLabel" placeholder="e.g. Diwali"></div>
      <div class="field" style="margin:0"><label>Date</label><input type="date" id="mcOccDate"></div>
      <label style="font-size:13px;display:flex;gap:4px;align-items:center"><input type="checkbox" id="mcOccYearly" checked>every year</label>
      <button class="btn" id="mcOccAdd" onclick="mcAddOccasion()">+ Add</button></div>` : ''}
  </div>`;
}

/* ---- the library ---------------------------------------------------------------------------- */
function mcSetFilter(k, v){ window._mcFilter = Object.assign({}, window._mcFilter || {}, {[k]: v}); render(); }
function mcLibraryHtml(){
  const F = window._mcFilter || {};
  const q = String(F.q || '').toLowerCase();
  const list = mcCreatives(true).filter(c=>(F.inactive || c.active !== false) && (!F.category || c.category === F.category) && (!F.occasion || c.occasionId === F.occasion)
    && (!F.kind || c.kind === F.kind) && (!q || [c.name, c.caption, c.tags, c.fileName].some(x=>String(x || '').toLowerCase().indexOf(q) >= 0)))
    .sort((a, b)=>String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const imgs = list.filter(c=>c.kind === 'image' && !mcCache[c.id]).map(c=>c.id).slice(0, 60);
  if(imgs.length) mcLoad(imgs).then(got=>{ if(got) render(); });
  const canEdit = mcCanEdit(), canDel = mcCanDelete();
  const today = new Date().toISOString().slice(0, 10);
  return `<div id="mcLibrary">
    <div class="between" style="flex-wrap:wrap;gap:8px">
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <input class="search" placeholder="Search name, caption or tag" value="${esc(F.q || '')}" onchange="mcSetFilter('q', this.value)">
        <select onchange="mcSetFilter('category', this.value)"><option value="">All categories</option>${mcCategories().map(x=>`<option value="${esc(x)}" ${F.category === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
        <select onchange="mcSetFilter('occasion', this.value)"><option value="">All occasions</option>${mcOccasions().map(o=>`<option value="${esc(o.id)}" ${F.occasion === o.id ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
        <select onchange="mcSetFilter('kind', this.value)"><option value="">Every kind</option>${Object.keys(MC_KIND_ICON).map(k=>`<option value="${k}" ${F.kind === k ? 'selected' : ''}>${MC_KIND_ICON[k]} ${k}</option>`).join('')}</select>
        <label style="font-size:13px;display:flex;gap:4px;align-items:center"><input type="checkbox" ${F.inactive ? 'checked' : ''} onchange="mcSetFilter('inactive', this.checked)">show inactive</label>
      </div>
      ${canEdit ? `<div><input type="file" id="mcFile" multiple style="display:none" accept="image/*,video/*,.pdf,.ppt,.pptx,.doc,.docx,.txt" onchange="mcUpload(this)">
        <button class="btn primary" id="mcUploadBtn" onclick="document.getElementById('mcFile').click()">⬆ Upload creatives</button></div>` : ''}
    </div>
    <div class="small-note">Images, videos, PDFs, decks — up to ${fmtBytes(MC_MAX_BYTES)} each. A creative is ready the moment it is uploaded: attach it to a template or a campaign, tag it for an occasion and a journey on that day sends it, or share it from here.</div>
    <div class="mc-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px;margin-top:10px">
      ${list.map(c=>{ const occ = mcOccasion(c.occasionId); const usable = mcUsable(c, today);
        return `<div class="card mc-card" data-creative="${esc(c.id)}" style="padding:10px;${c.active === false ? 'opacity:.6' : ''}">
          <div style="cursor:pointer" onclick="mcPreview('${jsq(c.id)}')">${mcThumbHtml(c, 170)}</div>
          <div style="font-weight:700;font-size:13px;margin-top:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(c.name)}">${esc(MC_KIND_ICON[c.kind] || '')} ${esc(c.name)}</div>
          <div class="small-note" style="margin:2px 0">${[c.category, occ && occ.label, (c.channels || []).join(' / ')].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</div>
          <div>${c.active === false ? '<span class="badge muted">Inactive</span>' : usable ? '<span class="badge ok">Active</span>' : '<span class="badge warn">Outside its dates</span>'}</div>
          <div class="row" style="gap:4px;flex-wrap:wrap;margin-top:6px">
            ${canEdit ? `<button class="btn sm" onclick="mcOpenForm('${jsq(c.id)}')">Edit</button>` : ''}
            <button class="btn sm ghost" onclick="mcShare('${jsq(c.id)}')" title="Share to WhatsApp or anywhere">Share</button>
            <button class="btn sm ghost" onclick="mcDownload('${jsq(c.id)}')">⬇</button>
            ${canEdit ? `<button class="btn sm ghost" onclick="mcToggle('${jsq(c.id)}')">${c.active === false ? 'Activate' : 'Deactivate'}</button>` : ''}
            ${canDel ? `<button class="btn sm ghost" style="color:var(--danger)" onclick="mcDelete('${jsq(c.id)}')">Delete</button>` : ''}
          </div></div>`; }).join('') || `<div class="empty" style="grid-column:1/-1">No creatives${Object.keys(F).some(k=>F[k]) ? ' match these filters' : ' yet — upload the first one'}.</div>`}
    </div>
    ${mcOccasionsHtml()}
  </div>`;
}
