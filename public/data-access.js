/* =====================================================================
   TEAM MEMBER DATA ACCESS & VISIBILITY — Setup › Users (22-12-2026)

   Asked for: "The admin should be able to configure which team members can view other team members'
   DJT reports and other performance-related data.
   · Custom Access: select a specific team member and grant them permission to view the DJT reports and
     other data of selected team members.
   · Dynamic Visibility: once configured, the selected team members automatically appear in the user's
     reports and data filters.
   · Restricted Access: team members only view their own data and the data of colleagues they have
     been granted access to.
   · Flexible Permissions: grant or revoke access at any time from the Setup section."

   One row per person given access: {id, viewerId, memberIds[], grantedBy, grantedAt, updatedBy, updatedAt,
   history[]}. Only an administrator, or somebody holding Manage Users or Manage Permissions, changes
   it — the server refuses anybody else (access.js), and sends each other person only their own row.

   What a grant opens, and only to read (access.js seesRead — every change is still judged by the person's
   own scope): the granted colleagues' records in the performance stores (tasks, meetings, calls,
   business, reviews, clients, leads, transactions…). Their DJT (server.js /api/djt/rows), and the
   Reports, MIS, Analytics and Skill Analytics pages, where they are counted as the person's own team
   (visibleRecords) — so they appear in those pages' person filters by themselves. The record lists
   (LMS, CMS, DST…) stay as the person's own scope draws them.
   ===================================================================== */
const DA_KEY = 'dataAccess';
const DA_VIEWS = ['djt', 'reports', 'mis', 'analytics', 'sdcanalytics'];
const DA_STORES = ['leads', 'clients', 'reviews', 'tasks', 'meetings', 'callEntries', 'businessEntries', 'transactions',
  'platformHoldings', 'platformSips', 'queries', 'recommendations', 'hrLearning', 'sdcResults', 'projects'];
function daAll(){ return Array.isArray(DB[DA_KEY]) ? DB[DA_KEY] : (DB[DA_KEY] = []); }
function daMayManage(){
  const u = typeof me === 'function' ? me() : null;
  return !!(isAdmin() || (u && u.adminFlags && (u.adminFlags.manageUsers || u.adminFlags.managePermissions)));
}
function daNote(msg){
  if(typeof toast === 'function') return toast(msg);
  window._daNote = msg;
  setTimeout(()=>{ const n = document.getElementById('daNote'); if(n){ n.textContent = msg; n.style.display = ''; } }, 0);
}
function daRowOf(viewerId){ return daAll().find(g=>g && !g.deletedAt && g.viewerId === viewerId) || null; }
/* the colleagues a person was granted, still on the team */
function daGrantedIds(viewerId){
  const g = daRowOf(viewerId || currentUser), out = new Set();
  if(!g || !Array.isArray(g.memberIds)) return out;
  g.memberIds.forEach(id=>{ const t = recById(DB.team || [], id); if(t && !t.deletedAt && id !== (viewerId || currentUser)) out.add(id); });
  return out;
}
/* for visibleRecords(): the granted colleagues, on the pages a grant is for; else null */
function daGrantedForView(){
  if(!currentUser || DA_VIEWS.indexOf(currentView) < 0) return null;
  const s = daGrantedIds(currentUser);
  return s.size ? s : null;
}
/* the grant as this tab last applied it: when an administrator changes it, the stores are read again, so the
   colleagues appear (or go) without a reload */
let daAppliedSig = null, daBusy = null, daLoaded = null;
function daSig(rows){
  const id = currentUser, out = [];
  (rows || daAll()).forEach(g=>{ if(g && !g.deletedAt && g.viewerId === id && Array.isArray(g.memberIds)) g.memberIds.forEach(x=>{ if(x && x !== id) out.push(String(x)); }); });
  return Array.from(new Set(out)).sort().join(',');
}
/* the grant rows the stores were read under, kept as they are loaded (index.html) — before the signed-in
   person is known — so a change after it is seen however soon it comes */
function daBaseline(){ try { daLoaded = JSON.parse(JSON.stringify(daAll())); } catch(e){ daLoaded = []; } }
/* one at a time: a second call waits for the first, then looks again */
function daCheckChanged(){
  const run = async () => {
    if(!currentUser || typeof liveRefresh !== 'function') return;
    if(daAppliedSig === null) daAppliedSig = daSig(daLoaded || daAll());
    const now = daSig();
    if(now === daAppliedSig) return;
    try { await liveRefresh(DA_STORES); } catch(e){}
    daAppliedSig = now;
    window._djtRows = {};
    if(DA_VIEWS.indexOf(currentView) >= 0 && typeof render === 'function') render();
  };
  daBusy = (daBusy || Promise.resolve()).then(run, run);
  return daBusy;
}
if(typeof window !== 'undefined') setInterval(()=>{ try { if(typeof DB !== 'undefined' && DB && DB.team) daCheckChanged(); } catch(e){} }, 5000);

/* ---- Setup › Users › Team Member Data Access & Visibility --------------- */
function daState(){ return window._da = window._da || {viewer: '', q: '', pick: null}; }
function daPeople(){
  return (DB.team || []).filter(t=>t && t.id && !t.deletedAt && isMemberActive(t)).sort((a, b)=>String(a.name || '').localeCompare(String(b.name || '')));
}
function daChoose(id){
  const st = daState(); window._daNote = '';
  st.viewer = id; st.q = '';
  st.pick = id ? new Set(daGrantedIds(id)) : null;
  render();
}
function daToggle(id, on){ const st = daState(); if(!st.pick) return; if(on) st.pick.add(id); else st.pick.delete(id); daDirty(); }
function daAllShown(on){
  const st = daState(); if(!st.pick) return;
  document.querySelectorAll('#daMembers input[data-da-m]').forEach(x=>{ x.checked = on; if(on) st.pick.add(x.dataset.daM); else st.pick.delete(x.dataset.daM); });
  daDirty();
}
function daDirty(){
  const st = daState(), b = document.getElementById('daSave'), n = document.getElementById('daCount');
  if(n) n.textContent = st.pick ? st.pick.size : 0;
  if(b) b.disabled = false;
}
function daFilter(q){
  daState().q = q;
  const s = String(q || '').trim().toLowerCase();
  document.querySelectorAll('#daMembers [data-da-row]').forEach(r=>{ r.style.display = !s || r.dataset.daRow.indexOf(s) >= 0 ? '' : 'none'; });
}
async function daSave(viewerId, ids, quiet){
  if(!daMayManage()){ alert('Only an administrator or a user manager grants access to colleagues\u2019 data.'); return false; }
  const viewer = recById(DB.team || [], viewerId);
  if(!viewer){ alert('Pick a team member first.'); return false; }
  const now = new Date().toISOString();
  const next = Array.from(new Set(ids)).filter(id=>id && id !== viewerId && recById(DB.team || [], id)).sort();
  let g = daRowOf(viewerId);
  const was = g && Array.isArray(g.memberIds) ? g.memberIds.slice().sort() : [];
  if(JSON.stringify(was) === JSON.stringify(next)){ if(!quiet) daNote('Nothing changed'); return true; }
  const added = next.filter(x=>was.indexOf(x) < 0), removed = was.filter(x=>next.indexOf(x) < 0);
  const before = g ? JSON.stringify(g) : null;
  if(!g){ g = {id: uid('DAC'), viewerId, memberIds: [], grantedBy: currentUser, grantedAt: now, history: []}; daAll().push(g); }
  g.memberIds = next; g.updatedBy = currentUser; g.updatedAt = now;
  g.history = (Array.isArray(g.history) ? g.history : []).concat([{at: now, by: currentUser, added, removed}]).slice(-200);
  if(await save(DA_KEY) === false){
    if(before){ Object.keys(g).forEach(k=>delete g[k]); Object.assign(g, JSON.parse(before)); } else DB[DA_KEY] = daAll().filter(x=>x !== g);
    return false;
  }
  try { await logAudit('Team', viewerId, 'Data access changed', [
    {field: 'Granted', oldValue: '', newValue: added.map(teamName).join(', ')},
    {field: 'Revoked', oldValue: removed.map(teamName).join(', '), newValue: ''}].filter(c=>c.newValue || c.oldValue)); } catch(e){}
  if(added.length){
    DB.notifications = DB.notifications || [];
    DB.notifications.push({id: uid('NTF'), at: now, userId: viewerId, kind: 'data-access', by: currentUser, title: 'You can now see more of your colleagues\u2019 data',
      body: teamName(currentUser) + ' gave you access to the DJT and performance data of ' + added.map(teamName).join(', ') + '.', view: 'djt', arg: ''});
    await save('notifications');
  }
  if(!quiet) daNote('Access saved for ' + teamName(viewerId));
  return true;
}
async function daSaveCurrent(){
  const st = daState();
  if(!st.viewer || !st.pick) return;
  if(await daSave(st.viewer, Array.from(st.pick))){ st.pick = new Set(daGrantedIds(st.viewer)); render(); }
}
async function daRevokeAll(viewerId){
  if(!confirm('Take away ' + teamName(viewerId) + '\u2019s access to every colleague\u2019s data? They keep what their own scope gives them.')) return;
  if(await daSave(viewerId, [])){ const st = daState(); if(st.viewer === viewerId) st.pick = new Set(); render(); }
}
async function daRevokeOne(viewerId, memberId){
  const ids = Array.from(daGrantedIds(viewerId)).filter(x=>x !== memberId);
  if(await daSave(viewerId, ids)){ const st = daState(); if(st.viewer === viewerId) st.pick = new Set(ids); render(); }
}
function renderSettingsDataAccess(){
  if(!daMayManage()) return `<div class="card"><div class="small-note" style="margin-top:0">Only an administrator, or somebody who manages users or permissions, decides who sees whose data.</div>
    ${daGrantedIds(currentUser).size ? `<div class="small-note">You have been given access to: <b>${esc(Array.from(daGrantedIds(currentUser)).map(teamName).join(', '))}</b>.</div>` : ''}</div>`;
  const st = daState(), people = daPeople();
  if(st.viewer && !recById(DB.team || [], st.viewer)) { st.viewer = ''; st.pick = null; }
  if(st.viewer && !st.pick) st.pick = new Set(daGrantedIds(st.viewer));
  const viewer = st.viewer ? recById(DB.team, st.viewer) : null;
  const grants = daAll().filter(g=>g && !g.deletedAt && recById(DB.team || [], g.viewerId) && daGrantedIds(g.viewerId).size)
    .sort((a, b)=>teamName(a.viewerId).localeCompare(teamName(b.viewerId)));
  const scopeNote = t => { const sc = String(t.scope || 'own'); return /all/.test(sc) || t.role === ADMIN_ROLE ? 'sees everybody already' : 'scope: ' + sc.replace(/,/g, ' + '); };
  const below = viewer && typeof managerDescendants === 'function' ? managerDescendants(viewer.id) : new Set();
  return `
    <div class="card">
      <div class="section-title" style="margin-top:0">Who may see whose DJT and performance data</div>
      <div id="daNote" class="badge ok" role="status" style="${window._daNote ? '' : 'display:none;'}margin-bottom:6px">${esc(window._daNote || '')}</div>
      <div class="small-note" style="margin-top:0">Pick a team member, tick the colleagues whose data they may see, and save. They then see those
        colleagues' DJT, and count them in Reports, MIS, Analytics and Skill Analytics — the colleagues appear in those pages' person
        filters by themselves. Access is to <b>read</b> only: nobody can change a record because of it. Everybody else still sees only their
        own data and what their reporting line and scope give them. Take access away here at any time.</div>
      <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end;margin:10px 0">
        <div class="field" style="margin:0;min-width:260px"><label for="daViewer">Team member</label>
          <select id="daViewer" data-picked="1" onchange="daChoose(this.value)"><option value="">Choose a team member…</option>
            ${people.map(t=>`<option value="${esc(t.id)}" ${st.viewer === t.id ? 'selected' : ''}>${esc(t.name)}${t.designation ? ' — ' + esc(t.designation) : ''}</option>`).join('')}</select></div>
        ${viewer ? `<div class="small-note" style="margin:0 0 8px">${esc(scopeNote(viewer))}${below.size ? ' · ' + below.size + ' report' + (below.size === 1 ? 's' : '') + ' to them' : ''}</div>` : ''}
      </div>
      ${viewer ? `
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <input class="search" id="daQ" placeholder="Search colleagues…" value="${esc(st.q || '')}" oninput="daFilter(this.value)" style="max-width:240px">
          <button class="btn ghost sm" onclick="daAllShown(true)">Tick all shown</button>
          <button class="btn ghost sm" onclick="daAllShown(false)">Clear all shown</button>
          <span class="small-note" style="margin:0"><b id="daCount">${st.pick.size}</b> colleague(s) ticked</span>
        </div>
        <div class="table-wrap" style="max-height:420px;overflow:auto"><table id="daMembers" data-nopage><thead><tr><th style="width:40px"></th><th>Colleague</th><th>Designation</th><th>Branch</th><th>Already visible</th></tr></thead><tbody>
          ${people.filter(t=>t.id !== viewer.id).map(t=>`<tr data-da-row="${esc(String(t.name + ' ' + (t.designation || '') + ' ' + (t.branch || '')).toLowerCase())}">
            <td><input type="checkbox" data-da-m="${esc(t.id)}" aria-label="${esc(t.name)}" ${st.pick.has(t.id) ? 'checked' : ''} onchange="daToggle('${jsq(t.id)}', this.checked)"></td>
            <td><b>${esc(t.name)}</b></td><td>${esc(t.designation || '—')}</td><td>${esc(t.branch || '—')}</td>
            <td>${below.has(t.id) ? '<span class="small-note" style="margin:0">reports to them</span>' : ''}</td></tr>`).join('')}
        </tbody></table></div>
        <div class="row" style="gap:8px;justify-content:flex-end;margin-top:10px">
          ${daGrantedIds(viewer.id).size ? `<button class="btn ghost" style="color:var(--danger)" onclick="daRevokeAll('${jsq(viewer.id)}')">Revoke all</button>` : ''}
          <button class="btn primary" id="daSave" onclick="daSaveCurrent()">Save access</button>
        </div>` : ''}
    </div>
    <div class="card" style="margin-top:14px">
      <div class="section-title" style="margin-top:0">Access given</div>
      ${grants.length ? `<div class="table-wrap"><table id="daGrants"><thead><tr><th>Team member</th><th>May see the data of</th><th>Last changed</th><th></th></tr></thead><tbody>
        ${grants.map(g=>`<tr data-da-viewer="${esc(g.viewerId)}"><td><b>${esc(teamName(g.viewerId))}</b></td>
          <td>${Array.from(daGrantedIds(g.viewerId)).map(id=>`<span class="badge" style="margin:2px">${esc(teamName(id))} <a href="javascript:void 0" title="Revoke" aria-label="Revoke ${esc(teamName(id))}" onclick="daRevokeOne('${jsq(g.viewerId)}','${jsq(id)}')">✕</a></span>`).join(' ')}</td>
          <td>${esc(fmtDateTime(g.updatedAt || g.grantedAt))}<div class="small-note" style="margin:0">by ${esc(teamName(g.updatedBy || g.grantedBy))}</div></td>
          <td style="white-space:nowrap"><button class="btn ghost sm" onclick="daChoose('${jsq(g.viewerId)}');window.scrollTo(0,0)">Edit</button>
            <button class="btn ghost sm" style="color:var(--danger)" onclick="daRevokeAll('${jsq(g.viewerId)}')">Revoke all</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty" style="padding:16px">Nobody has been given access to other colleagues\u2019 data yet.</div>'}
    </div>`;
}
