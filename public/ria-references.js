/* RIA AI / LEXI — SAVED REFERENCES, on the page (the server half is ria-references.js at the root).

   Upload once, use again:
   - "📚 Save as a reference" under an upload, on the attached files, or
     "save these as a reference called Rahul Sharma — Complete Financial
     Profile": name, client (and so family), category, financial year,
     tags, who may use it.
   - "use Rahul Sharma's saved references …" (or naming a reference)
     puts them back in the conversation — no upload. What follows in the
     same sentence is then done with them: a question about them is answered
     from their documents with the sources named; "generate the same report"
     uses the report kept in them as the format, for their client, from
     today's records.
   - Naming a client who has references offers them under the question.
   - RIA menu › Knowledge Base › Saved References: search, view, versions,
     originals, edit, add or replace documents, archive, delete, history.

   The page decides nothing about access: every list, read and change is
   checked again by the server. */
(function(){
'use strict';
const K = {list: null, at: 0, meta: null, view: null, busy: false};
const e = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])));
const norm = s => String(s == null ? '' : s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9ऀ-ॿ]+/g, ' ').trim();
const hdr = () => Object.assign({'Content-Type': 'application/json'}, typeof apiHeaders === 'function' ? apiHeaders() : {});
async function call(method, url, body){
  const r = await fetch(url, {method, headers: hdr(), body: body === undefined ? undefined : JSON.stringify(body)});
  const j = await r.json().catch(() => ({}));
  return Object.assign({status: r.status}, j, {ok: r.ok && j.ok !== false});
}
const S = () => (typeof riaState === 'function' ? riaState() : {sel: [], ds: []});
const active = () => (typeof ai !== 'undefined' && Array.isArray(ai.refs) ? ai.refs : []);
const onTop = () => { if(window.RptTemplates && RptTemplates.onTop) RptTemplates.onTop(); };
function redraw(){ if(typeof aiDrawPanel === 'function') aiDrawPanel(); }

/* ---- the references this person may use, kept for a minute ---- */
async function load(force){
  if(!force && K.list && Date.now() - K.at < 60000) return K.list;
  const j = await call('GET', '/api/ria/refs');
  K.list = j.ok ? j.refs || [] : []; K.at = Date.now();
  return K.list;
}
async function meta(){ if(!K.meta){ const j = await call('GET', '/api/ria/refs-meta'); K.meta = j.ok ? j : {categories: [], shares: ['private', 'client', 'people'], fy: ''}; } return K.meta; }
function familyIdsOf(id){
  const cs = typeof riaVisible === 'function' ? riaVisible() : (DB.clients || []);
  const c = cs.find(x => x.id === id); if(!c) return [id];
  const head = c.familyHeadLookup || c.id;
  return cs.filter(x => x.id === head || x.familyHeadLookup === head).map(x => x.id).concat([id]);
}
function refsForClient(id){ const fam = familyIdsOf(id); return (K.list || []).filter(r => r.clientId && fam.indexOf(r.clientId) >= 0 && r.status === 'active'); }

/* ---- in the conversation ---- */
function activate(refs){
  if(typeof ai === 'undefined') return;
  ai.refs = active().slice();
  const s = S();
  s.refNames = s.refNames || {};
  refs.forEach(r => {
    if(!ai.refs.some(x => x.id === r.id)) ai.refs.push({id: r.id, name: r.name, clientId: r.clientId, client: r.client, docs: r.docs || []});
    (r.docs || []).forEach(d => { s.refNames[d.datasetId] = d.name; if(s.sel.indexOf(d.datasetId) < 0) s.sel = s.sel.concat([d.datasetId]); });
  });
}
function deactivate(id){
  const r = active().find(x => x.id === id); if(!r) return;
  ai.refs = active().filter(x => x.id !== id);
  const keep = new Set([].concat(...ai.refs.map(x => x.docs.map(d => d.datasetId))));
  const s = S(); s.sel = s.sel.filter(d => keep.has(d) || !r.docs.some(x => x.datasetId === d));
  redraw();
}
function chipHtml(){
  const a = active(); if(!a.length) return '';
  return `<div class="rk-using"><span>📚 Using:</span>${a.map(r => `<span class="ria-chip on" title="${e(r.docs.map(d => d.name).join(', '))}">${e(r.name)} <small>(${r.docs.length})</small>
    <button title="Stop using this reference" onclick="RiaKnow.deactivate('${e(r.id)}')">✕</button></span>`).join('')}<span class="ria-note">saved references — no upload needed</span></div>`;
}
/* Under a question that names a client who has saved references. */
function hintFor(q){
  if(active().length || !K.list || !K.list.length || typeof riaNameHits !== 'function') return null;
  const hit = riaNameHits(q); if(!hit || !hit.list || hit.list.length !== 1) return null;
  const c = hit.list[0], refs = refsForClient(c.id);
  return refs.length ? {clientId: c.id, client: typeof cleanClientName === 'function' ? cleanClientName(c.cmsName || '') : c.cmsName, ids: refs.map(r => r.id), names: refs.map(r => r.name)} : null;
}
function hintHtml(t, ti){
  const h = t.refHint; if(!h) return '';
  return `<div class="rk-hint">📚 ${h.ids.length} saved reference${h.ids.length === 1 ? '' : 's'} for ${e(h.client)}: ${e(h.names.slice(0, 2).join(', '))}${h.names.length > 2 ? '…' : ''}
    <button class="btn sm" onclick="RiaKnow.useHint(${ti})">Use ${h.ids.length === 1 ? 'it' : 'them'}</button></div>`;
}
async function useHint(ti){
  const t = ai.turns[ti]; if(!t || !t.refHint) return;
  const list = await load();
  const refs = list.filter(r => t.refHint.ids.indexOf(r.id) >= 0);
  activate(refs); t.refHint = null;
  ai.turns.push({role: 'assistant', private: true, content: '📚 Now using **' + refs.map(r => r.name).join('**, **') + '** — ask about them, or ask for a report from them. ✕ on the chip stops using them.'});
  redraw();
}

/* ---- what a message asks of references ---- */
const SAVE_RE = /\b(save|keep|store|rakh\w*|save kar\w*)\b.*\b(as|under|in|into|called|named)\b.*\b(reference|references|ref|knowledge)\b|\b(save|store)\s+(this|these|them|it|the files?|the documents?|attached)\b.*\breferences?\b/i;
const USE_RE = /\b(saved|stored|kept|earlier uploaded|previously uploaded|already uploaded|uploaded earlier|purane|pehle wale)\b.*\b(references?|refs?|documents?|files?|data|reports?|profile)\b|\b(use|using|from|with|load|open)\b.*\b(references?|refs?)\b|\breferences?\s+(of|for)\b/i;
const MANAGE_RE = /^\s*(show|open|list|manage|my|all)\s+(saved\s+)?references?\s*$|\b(saved references|my references|knowledge base)\b\s*$/i;
const REPORTISH = /\b(report|plan|analysis|statement|review|summary|proposal)\b/i;
function intent(q){
  const t = String(q || '').trim();
  if(MANAGE_RE.test(t)) return {manage: true};
  if(SAVE_RE.test(t)) return {save: true, name: (/(?:called|named|as|under)\s+(?:a\s+)?(?:reference\s+)?(?:called\s+|named\s+)?["“']?([^"”']{3,120})["”']?\s*$/i.exec(t) || [])[1] || ''};
  if(USE_RE.test(t) || namedRef(t)) return {use: true};
  if(active().length) return {ask: true};
  return null;
}
function namedRef(t){
  const n = ' ' + norm(t) + ' ';
  return (K.list || []).find(r => r.status === 'active' && norm(r.name).length >= 6 && n.indexOf(' ' + norm(r.name) + ' ') >= 0) || null;
}
/* The references a "use …" message means: one named, else those of the client it names (and family). */
async function resolve(q){
  const list = await load(true);
  const named = namedRef(q); if(named) return {refs: [named]};
  const hit = typeof riaNameHits === 'function' ? riaNameHits(q) : null;
  if(hit && hit.list && hit.list.length === 1){ const refs = refsForClient(hit.list[0].id); return {refs, client: hit.list[0]}; }
  if(hit && hit.list && hit.list.length > 1) return {refs: [], ambiguous: hit.list.slice(0, 6)};
  return {refs: [], none: true, all: list.filter(r => r.status === 'active').slice(0, 8)};
}
/* What is left of the message once "use X's saved references" is taken out. */
function rest(q, client){
  let s = ' ' + String(q) + ' ';
  s = s.replace(/\b(lexi|ria)\b[,:]?/ig, ' ').replace(/\b(please|kindly)\b/ig, ' ')
    .replace(/\b(use|using|from|with|load|open)\b[^.]*?\b(saved|stored|kept|previous(ly)?|earlier|already)?\s*(financial\s+)?(references?|refs?|documents?|files?)\b(\s+(and|to|then|&))?/i, ' ');
  return s.replace(/\s+/g, ' ').trim();
}
function reportDoc(refs){
  const docs = [].concat(...refs.map(r => (r.docs || []).map(d => Object.assign({refId: r.id}, d))));
  const score = d => (/report|plan/i.test(d.category || '') ? 4 : 0) + (REPORTISH.test(String(d.name || '').replace(/[_\-.]+/g, ' ')) ? 2 : 0);
  return docs.filter(d => score(d) > 0).sort((a, b) => score(b) - score(a) || String(b.addedAt).localeCompare(String(a.addedAt)))[0] || null;
}
async function run(hit, q){
  if(hit.manage){ openRefs(); ai.turns.push({role: 'assistant', content: 'Your saved references are open — search, view the documents and their versions, edit, archive or use one in the chat.'}); return {}; }
  if(hit.save){ openSave({name: hit.name}); ai.turns.push({role: 'assistant', private: true, content: 'Name the reference, link it to a client (and so the family) if it is about one, and choose who may use it.'}); return {}; }
  if(hit.ask) return ask(q);
  /* use */
  const got = await resolve(q);
  if(got.ambiguous){ ai.turns.push({role: 'assistant', content: 'Which client’s references? ' + got.ambiguous.map(c => '**' + (c.cmsName || c.id) + '**').join(', ') + '.'}); return {}; }
  if(!got.refs.length){
    ai.turns.push({role: 'assistant', content: got.client ? 'There is no saved reference for **' + (got.client.cmsName || '') + '** that you may use. Attach their documents with 📎 and press **📚 Save as a reference** — next time they are here without an upload.'
      : 'Which reference? ' + (got.all && got.all.length ? 'Yours include ' + got.all.map(r => '**' + r.name + '**').join(', ') + '.' : 'You have no saved references yet — attach documents with 📎 and save them as one.')});
    return {};
  }
  activate(got.refs);
  const docs = [].concat(...got.refs.map(r => r.docs || []));
  ai.turns.push({role: 'assistant', private: true, content: '📚 Using **' + got.refs.map(r => r.name).join('**, **') + '** — ' + docs.length + ' document(s): ' + docs.slice(0, 6).map(d => d.name).join(', ') + (docs.length > 6 ? '…' : '') + '. No upload needed.'});
  const left = rest(q, got.client);
  const client = got.refs.find(r => r.clientId) || null;
  /* "… generate the same report": the report kept in the reference is the format, for its client, from today's records. */
  if(REPORTISH.test(left) && /\b(generate|prepare|make|create|same|again|update|updated|latest|banao|bana)\b/i.test(left) && window.RptTemplates){
    const d = reportDoc(got.refs);
    if(d){
      const forWhom = client && !new RegExp('\\b' + norm(client.client).split(' ')[0] + '\\b', 'i').test(left) ? ' for ' + client.client : '';
      return RptTemplates.chatRun({doc: {refId: d.refId, id: d.datasetId, name: d.name, key: 'ref|' + d.datasetId}}, left + forWhom);
    }
    if(client){ ai.turns.push({role: 'assistant', private: true, content: 'No report is kept in these references, so the standard client report is prepared from today’s records.'});
      const st = RptTemplates.byId('RT-START-CLIENT'); if(st) return RptTemplates.prepare(st, {kind: 'client', id: client.clientId, label: client.client}, null, left); }
  }
  if(left.split(' ').length >= 3) return ask(left);
  return {};
}

/* ---- answering from the references in use ---- */
const ANALYSE_RE = /\b(total|sum|average|avg|trend|chart|graph|plot|by month|month wise|compare|growth|top \d+|highest|lowest|count|how many|forecast|predict)\b/i;
async function ask(q){
  const ids = active().map(r => r.id);
  if(!ids.length) return null;
  const j = await call('POST', '/api/ria/refs/search', {q, refs: ids, n: 6});
  const hits = j.ok ? j.hits || [] : [];
  /* Figures across a table are RIA's analysis of the same documents, not a passage. */
  if(!hits.length || (hits[0].score < 1.5 && ANALYSE_RE.test(q))) return null;
  const chat = typeof aiPickConnector === 'function' && aiPickConnector();
  if(chat){
    const msgs = (ai.turns || []).filter(t => (t.role === 'user' || t.role === 'assistant') && t.content && !t.private && !t.kind).slice(-6).map(t => ({role: t.role, content: String(t.content).slice(0, 2000)}));
    if(!msgs.length || msgs[msgs.length - 1].content !== q) msgs.push({role: 'user', content: q});
    const r = await call('POST', '/api/ai/chat', {messages: msgs, refs: ids, feature: 'knowledge', source: 'references',
      system: 'You are RIA AI, the firm’s assistant. Answer from the saved reference documents given with the question; say which document you used. If they do not contain the answer, say so plainly.'});
    if(r.ok && r.text){ ai.turns.push({role: 'assistant', kind: 'rk-answer', content: r.text, sources: r.references || [], model: r.name || r.connector || ''}); return {}; }
  }
  ai.turns.push({role: 'assistant', kind: 'rk-answer', content: '', passages: hits.slice(0, 3), sources: hits.map(h => ({ref: h.ref, doc: h.doc, version: h.version, part: h.part}))});
  return {};
}
function turnHtml(t, ti){
  const src = (t.sources || []).filter((s, i, a) => a.findIndex(x => x.doc === s.doc && x.part === s.part) === i);
  return `<div class="ai-turn ai-bot" data-ti="${ti}"><div class="ai-bubble">
    ${t.content ? (typeof aiFormat === 'function' ? aiFormat(t.content) : e(t.content)) : `<div><b>From your saved references:</b></div>${(t.passages || []).map(p => `<div class="rk-pass"><div class="rk-pass-h">📄 ${e(p.doc)}${p.version ? ' · ' + e(p.version) : ''} · part ${e(p.part)} <span class="small-note">(${e(p.ref)})</span></div><div>${e(String(p.text).slice(0, 700))}${String(p.text).length > 700 ? '…' : ''}</div></div>`).join('')}
      <div class="small-note" style="margin-top:6px">The passages that best match the question, as written in the documents. With an AI model connected, RIA writes the answer from them.</div>`}
    ${src.length ? `<div class="rk-src">Sources: ${src.slice(0, 6).map(s => `<span>${e(s.doc)}${s.version ? ' ' + e(s.version) : ''}, part ${e(s.part)}</span>`).join(' · ')}</div>` : ''}
  </div></div>`;
}

/* ---- saving: the files attached in the chat, as a reference ---- */
function clientsForPick(){ return (typeof riaVisible === 'function' ? riaVisible() : (DB.clients || [])).slice(0, 5000); }
function clientLabel(c){ return (typeof cleanClientName === 'function' ? cleanClientName(c.cmsName || '') : c.cmsName || c.id) + ' · ' + c.id; }
async function openSave(pre){
  pre = pre || {};
  const m = await meta(), s = S();
  const docs = (s.sel || []).map(id => ({id, name: ((s.ds || []).find(d => d.id === id) || {}).name || (s.refNames || {})[id] || id}));
  const inRefs = new Set([].concat(...active().map(r => r.docs.map(d => d.datasetId))));
  const fresh = docs.filter(d => !inRefs.has(d.id));
  /* A client named in the file names or the chosen name is offered first. */
  const guessQ = [pre.name || ''].concat(docs.map(d => d.name)).join(' ');
  const g = typeof riaNameHits === 'function' ? riaNameHits(guessQ) : null;
  const guess = g && g.list && g.list.length === 1 ? g.list[0] : null;
  openModal('Save as a reference', `<div id="rkSave">
    <p class="small-note" style="margin-top:0">A reference keeps these documents — every version and the original file — so you can use them in any later conversation without uploading again.</p>
    ${fresh.length ? `<div class="field"><label>Documents</label>${fresh.map(d => `<label class="rk-chk"><input type="checkbox" class="rkDoc" value="${e(d.id)}" checked> ${e(d.name)}</label>`).join('')}</div>`
      : '<div class="small-note" style="color:var(--danger)">Attach the documents first with 📎 in the chat; then save them here.</div>'}
    <div class="field"><label>Name</label><input id="rkName" value="${e(pre.name || (guess ? 'Client: ' + (guess.cmsName || '') + ' — Complete Financial Profile' : ''))}" placeholder="Client: Rahul Sharma — Complete Financial Profile"></div>
    <div class="field-grid">
      <div class="field"><label>About a client (and their family)</label><input id="rkClient" list="rkClients" value="${e(guess ? clientLabel(guess) : '')}" placeholder="Type a name — or leave empty"><datalist id="rkClients">${clientsForPick().map(c => `<option value="${e(clientLabel(c))}">`).join('')}</datalist></div>
      <div class="field"><label>Category</label><select id="rkCat"><option value="">—</option>${m.categories.map(c => `<option>${e(c)}</option>`).join('')}</select></div>
      <div class="field"><label>Financial year</label><input id="rkFy" value="${e(m.fy || '')}"></div>
      <div class="field"><label>Tags (comma separated)</label><input id="rkTags" placeholder="mutual funds, equity"></div>
      <div class="field"><label>Project</label><input id="rkProject"></div>
      <div class="field"><label>Who may use it</label><select id="rkShare">${m.shares.map(x => `<option value="${x}" ${x === (guess ? 'client' : 'private') ? 'selected' : ''}>${e({private: 'Only me', client: 'Everyone who may see the client', people: 'People I choose', all: 'Everybody'}[x])}</option>`).join('')}</select></div>
    </div>
    <div class="field" id="rkPeopleBox"><label>People (for “People I choose”)</label><select id="rkPeople" multiple size="4">${(DB.team || []).filter(t => t && !t.deletedAt && (t.status || 'Active') === 'Active' && t.id !== currentUser).map(t => `<option value="${e(t.id)}">${e(t.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Notes</label><textarea id="rkNotes" rows="2"></textarea></div>
    <div class="small-note" id="rkMsg"></div></div>`,
    `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" id="rkSaveBtn" onclick="RiaKnow.saveGo()" ${fresh.length ? '' : 'disabled'}>Save reference</button>`, {wide: true});
  onTop();
}
function clientIdFrom(v){ const m = /·\s*([A-Za-z0-9_-]+)\s*$/.exec(String(v || '')); if(m) return m[1]; const n = norm(v); if(!n) return ''; const c = clientsForPick().find(x => norm(x.cmsName) === n); return c ? c.id : null; }
async function saveGo(){
  const v = id => { const x = document.getElementById(id); return x ? x.value : ''; };
  const msg = document.getElementById('rkMsg');
  const clientId = clientIdFrom(v('rkClient'));
  if(clientId === null){ msg.textContent = 'That is not a client you can see — pick one from the list, or leave it empty.'; return; }
  const body = {name: v('rkName'), clientId, category: v('rkCat'), fy: v('rkFy'), tags: v('rkTags'), project: v('rkProject'), notes: v('rkNotes'), share: v('rkShare'),
    people: Array.from((document.getElementById('rkPeople') || {}).selectedOptions || []).map(o => o.value),
    datasets: Array.from(document.querySelectorAll('.rkDoc:checked')).map(x => x.value)};
  const b = document.getElementById('rkSaveBtn'); if(b) b.disabled = true;
  const j = await call('POST', '/api/ria/refs', body);
  if(!j.ok){ msg.textContent = j.message || 'Not saved.'; if(b) b.disabled = false; return; }
  closeModal();
  await load(true);
  activate([j.ref]);
  ai.turns.push({role: 'assistant', content: '📚 Saved as **' + j.ref.name + '**' + (j.ref.client ? ' for ' + j.ref.client : '') + ' — ' + j.ref.docs.length + ' document(s). In any later conversation say “use ' + (j.ref.client ? j.ref.client + '’s saved references' : 'the reference ' + j.ref.name) + '” — no upload needed.'});
  redraw();
}

/* ---- RIA menu › Knowledge Base › Saved References ---- */
const ui = {q: '', cat: '', status: 'active', detail: null, edit: false};
async function openRefs(){
  await Promise.all([load(true), meta()]);
  ui.detail = null; ui.edit = false;
  openModal('RIA AI — Saved references', managerHtml(), `<button class="btn" onclick="closeModal()">Close</button>`, {wide: true});
  onTop();
}
function draw(){ const m = document.getElementById('rkMgr'); if(m) m.outerHTML = managerHtml(); }
function managerHtml(){ return `<div id="rkMgr">${ui.detail ? detailHtml() : listHtml()}</div>`; }
function listHtml(){
  const list = (K.list || []).filter(r => (!ui.cat || r.category === ui.cat) && (!ui.q || norm([r.name, r.client, r.category, r.fy, r.project, (r.tags || []).join(' '), r.docs.map(d => d.name).join(' ')].join(' ')).indexOf(norm(ui.q)) >= 0));
  return `<div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:8px">
      <input id="rkQ" placeholder="Search name, client, document, tag…" value="${e(ui.q)}" oninput="RiaKnow._ui.q=this.value;RiaKnow.draw();setTimeout(()=>{const x=document.getElementById('rkQ');if(x){x.focus();x.setSelectionRange(x.value.length,x.value.length);}},0)" style="flex:1;min-width:200px">
      <select onchange="RiaKnow._ui.cat=this.value;RiaKnow.draw()"><option value="">All categories</option>${(K.meta.categories || []).map(c => `<option ${ui.cat === c ? 'selected' : ''}>${e(c)}</option>`).join('')}</select>
      <select onchange="RiaKnow.setStatus(this.value)"><option value="active" ${ui.status === 'active' ? 'selected' : ''}>Active</option><option value="archived" ${ui.status === 'archived' ? 'selected' : ''}>Archived</option></select>
    </div>
    ${list.length ? `<div class="table-wrap"><table id="rkTable"><thead><tr><th>Reference</th><th>Client</th><th>Category</th><th>FY</th><th>Documents</th><th>Updated</th><th>Who may use</th><th></th></tr></thead><tbody>
      ${list.map(r => `<tr><td><b>${e(r.name)}</b>${(r.tags || []).length ? `<div class="small-note" style="margin:0">${r.tags.map(e).join(', ')}</div>` : ''}</td><td>${e(r.client || '—')}</td><td>${e(r.category || '—')}</td><td>${e(r.fy || '')}</td>
        <td>${r.docs.length}</td><td class="small-note">${e(new Date(r.updated).toLocaleDateString('en-IN'))}<br>${e(r.ownerName)}</td><td class="small-note">${e(shareLabel(r))}</td>
        <td style="white-space:nowrap"><button class="btn sm primary" onclick="RiaKnow.useFromList('${e(r.id)}')">Use in chat</button> <button class="btn sm" onclick="RiaKnow.open('${e(r.id)}')">Open</button></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="small-note">${(K.list || []).length ? 'Nothing matches.' : 'No saved references yet. Attach documents in the chat with 📎, then press 📚 Save as a reference.'}</div>`}`;
}
const shareLabel = r => ({private: 'Only ' + (r.mine ? 'me' : r.ownerName), client: 'Everyone who may see ' + (r.client || 'the client'), people: (r.people || []).length + ' chosen people', all: 'Everybody'}[r.share] || r.share);
async function setStatus(st){ ui.status = st; const j = await call('GET', '/api/ria/refs?status=' + st); K.list = j.ok ? j.refs : []; draw(); }
async function open(id){ const j = await call('GET', '/api/ria/refs/' + encodeURIComponent(id)); if(!j.ok){ alert(j.message || 'Not available.'); return; } ui.detail = j; ui.edit = false; draw(); }
function detailHtml(){
  const r = ui.detail, m = K.meta || {};
  return `<button class="btn sm ghost" onclick="RiaKnow._ui.detail=null;RiaKnow.draw()">← All references</button>
    <h3 style="margin:8px 0 2px">${e(r.name)}</h3>
    <div class="small-note" style="margin:0">${e([r.client, r.category, r.fy, r.project].filter(Boolean).join(' · ') || 'Not linked to a client')} · ${e(shareLabel(r))} · ${e(r.status)}</div>
    ${r.notes ? `<p style="font-size:13px">${e(r.notes)}</p>` : ''}
    <div class="row" style="gap:6px;flex-wrap:wrap;margin:8px 0">
      <button class="btn sm primary" onclick="RiaKnow.useFromList('${e(r.id)}')">Use in chat</button>
      ${r.canEdit ? `<button class="btn sm" onclick="RiaKnow._ui.edit=!RiaKnow._ui.edit;RiaKnow.draw()">✎ Edit</button>
        <label class="btn sm" style="cursor:pointer">＋ Add documents<input type="file" multiple style="display:none" onchange="RiaKnow.addFiles('${e(r.id)}', this.files)"></label>
        <button class="btn sm" onclick="RiaKnow.setRefStatus('${e(r.id)}','${r.status === 'archived' ? 'active' : 'archived'}')">${r.status === 'archived' ? 'Restore' : 'Archive'}</button>
        <button class="btn sm ghost" style="color:var(--danger)" onclick="RiaKnow.remove('${e(r.id)}')">Delete</button>` : '<span class="small-note">Only its owner or an administrator can change it.</span>'}
    </div>
    ${ui.edit ? `<div class="card" id="rkEdit"><div class="field-grid">
      <div class="field"><label>Name</label><input id="rkEName" value="${e(r.name)}"></div>
      <div class="field"><label>Client</label><input id="rkEClient" list="rkClients2" value="${e(r.clientId ? r.client + ' · ' + r.clientId : '')}"><datalist id="rkClients2">${clientsForPick().map(c => `<option value="${e(clientLabel(c))}">`).join('')}</datalist></div>
      <div class="field"><label>Category</label><select id="rkECat"><option value="">—</option>${(m.categories || []).map(c => `<option ${r.category === c ? 'selected' : ''}>${e(c)}</option>`).join('')}</select></div>
      <div class="field"><label>Financial year</label><input id="rkEFy" value="${e(r.fy)}"></div>
      <div class="field"><label>Tags</label><input id="rkETags" value="${e((r.tags || []).join(', '))}"></div>
      <div class="field"><label>Who may use it</label><select id="rkEShare">${(m.shares || []).map(x => `<option value="${x}" ${r.share === x ? 'selected' : ''}>${e({private: 'Only the owner', client: 'Everyone who may see the client', people: 'People chosen', all: 'Everybody'}[x])}</option>`).join('')}</select></div>
    </div><div class="field"><label>Notes</label><textarea id="rkENotes" rows="2">${e(r.notes)}</textarea></div>
    <button class="btn primary sm" onclick="RiaKnow.saveEdit('${e(r.id)}')">Save</button> <span class="small-note" id="rkEMsg"></span></div>` : ''}
    <div class="rpt-sec-h" style="margin-top:10px">Documents</div>
    <div class="table-wrap"><table><thead><tr><th>Document</th><th>Versions</th><th>Added</th><th></th></tr></thead><tbody>
    ${(r.docs || []).map(d => `<tr><td><b>${e(d.name)}</b>${d.missing ? ' <span class="badge warn">no longer available</span>' : ''}</td>
      <td class="small-note">${(d.versions || []).map(v => `v${e(v.n)} · ${e(new Date(v.created).toLocaleDateString('en-IN'))}${v.excluded ? ' (excluded)' : ''} <a href="#" onclick="RiaKnow.original('${e(r.id)}','${e(d.datasetId)}','${e(v.id)}');return false">⬇ original</a>`).join('<br>')}</td>
      <td class="small-note">${e(new Date(d.addedAt).toLocaleDateString('en-IN'))} · ${e(d.addedBy || '')}</td>
      <td style="white-space:nowrap">${r.canEdit ? `<label class="btn sm" style="cursor:pointer">New version<input type="file" style="display:none" onchange="RiaKnow.replace('${e(r.id)}','${e(d.datasetId)}', this.files[0])"></label> <button class="btn sm ghost" onclick="RiaKnow.dropDoc('${e(r.id)}','${e(d.datasetId)}')">Remove</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="rpt-sec-h" style="margin-top:10px">History</div>
    <div class="small-note" style="max-height:180px;overflow:auto">${(r.history || []).map(h => `<div>${e(new Date(h.at).toLocaleString('en-IN'))} · ${e(h.name || h.by)} · <b>${e(h.action)}</b>${h.detail ? ' — ' + e(h.detail) : ''}</div>`).join('')}</div>
    <div class="small-note" id="rkMsg2" style="margin-top:6px"></div>`;
}
async function useFromList(id){
  const list = await load(true);
  const r = list.find(x => x.id === id) || (ui.detail && ui.detail.id === id ? ui.detail : null);
  if(!r) return;
  closeModal();
  if(typeof ai !== 'undefined' && !ai.open && typeof aiTogglePanel === 'function') aiTogglePanel();
  activate([r]);
  ai.turns.push({role: 'assistant', private: true, content: '📚 Using **' + r.name + '** (' + r.docs.length + ' document(s)) — ask about it, or ask for a report from it.'});
  redraw();
}
async function saveEdit(id){
  const v = x => (document.getElementById(x) || {}).value || '';
  const clientId = clientIdFrom(v('rkEClient'));
  const msg = document.getElementById('rkEMsg');
  if(clientId === null){ msg.textContent = 'That is not a client you can see.'; return; }
  const j = await call('PUT', '/api/ria/refs/' + encodeURIComponent(id), {name: v('rkEName'), clientId, category: v('rkECat'), fy: v('rkEFy'), tags: v('rkETags'), share: v('rkEShare'), notes: v('rkENotes')});
  if(!j.ok){ msg.textContent = j.message || 'Not saved.'; return; }
  await load(true); await open(id);
}
async function setRefStatus(id, status){ const j = await call('PUT', '/api/ria/refs/' + encodeURIComponent(id), {status}); if(!j.ok) return alert(j.message); await load(true); await open(id); }
async function remove(id){
  if(!confirm('Delete this reference? Its documents stay in your uploads; the reference and its sharing go.')) return;
  const j = await call('DELETE', '/api/ria/refs/' + encodeURIComponent(id)); if(!j.ok) return alert(j.message);
  if(typeof ai !== 'undefined') deactivate(id);
  ui.detail = null; await load(true); draw();
}
async function dropDoc(id, did){ const j = await call('PUT', '/api/ria/refs/' + encodeURIComponent(id), {remove: [did]}); if(!j.ok) return alert(j.message); await load(true); await open(id); }
/* A file uploaded straight into RIA (kept with versions), then added to the reference. */
function upload(file, datasetId){
  return new Promise((ok, bad) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/ria/datasets');
    const h = (typeof riaHeaders === 'function' ? riaHeaders : (o) => Object.assign({}, apiHeaders(), o))({'Content-Type': 'application/octet-stream', 'X-RIA-Filename': encodeURIComponent(file.name), 'X-RIA-Mime': file.type || ''});
    if(datasetId) h['X-RIA-Dataset'] = datasetId;
    Object.keys(h).forEach(k => x.setRequestHeader(k, h[k]));
    x.onload = () => { let j = {}; try{ j = JSON.parse(x.responseText); }catch(err){} if(x.status === 200 && j.dataset) ok(j); else bad(new Error(j.error || 'The upload failed (' + x.status + ').')); };
    x.onerror = () => bad(new Error('The upload did not reach the server.'));
    x.send(file);
  });
}
async function addFiles(id, files){
  const msg = document.getElementById('rkMsg2'); if(msg) msg.textContent = 'Reading ' + files.length + ' file(s)…';
  try{
    const got = [];
    for(const f of Array.from(files)){ got.push(await upload(f)); if(window.RptTemplates) RptTemplates.keepFile(f, got[got.length - 1].dataset.id); }
    const j = await call('PUT', '/api/ria/refs/' + encodeURIComponent(id), {add: got.map(g => g.dataset.id)});
    if(!j.ok) throw new Error(j.message);
    await load(true); await open(id);
  }catch(err){ if(msg) msg.textContent = String(err.message || err); }
}
async function replace(id, did, file){
  if(!file) return;
  const msg = document.getElementById('rkMsg2'); if(msg) msg.textContent = 'Reading ' + file.name + '…';
  try{
    const j = await upload(file, did);
    await call('PUT', '/api/ria/refs/' + encodeURIComponent(id), {replaced: did});
    if(msg) msg.textContent = j.unchanged ? 'That file is the same as the latest version — nothing new was kept.' : 'Kept as a new version.';
    await open(id);
  }catch(err){ if(msg) msg.textContent = String(err.message || err) + ' (a new version can be added only by whoever uploaded the document).'; }
}
async function original(id, did, vid){
  const r = await fetch('/api/ria/refs/' + encodeURIComponent(id) + '/docs/' + encodeURIComponent(did) + '/versions/' + encodeURIComponent(vid) + '/original', {headers: typeof apiHeaders === 'function' ? apiHeaders() : {}});
  if(!r.ok){ const j = await r.json().catch(() => ({})); alert(j.message || 'Not available.'); return; }
  const blob = await r.blob(), cd = r.headers.get('Content-Disposition') || '', name = (/filename="([^"]+)"/.exec(cd) || [])[1] || 'document';
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
/* Under an upload in the chat, and beside the attached files. */
function saveButtonHtml(){ return `<button class="ria-chip" onclick="RiaKnow.openSave()">📚 Save as a reference</button>`; }

window.RiaKnow = {state: K, _ui: ui, load, meta, intent, run, ask, activate, deactivate, chipHtml, hintFor, hintHtml, useHint, turnHtml, openSave, saveGo, openRefs, draw,
  setStatus, open, useFromList, saveEdit, setRefStatus, remove, dropDoc, addFiles, replace, original, saveButtonHtml, refsForClient, reportDoc};
})();
