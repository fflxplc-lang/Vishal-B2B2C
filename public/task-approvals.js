/* =====================================================================
   TASK APPROVALS — A TASK GIVEN TO SOMEBODY ELSE WAITS FOR THEM TO TAKE IT (22-12-2026)

   Asked for: "When a user assigns a task to another team member, the task should appear in the
   recipient's Task Approval Queue, where they have two options: Approve or Reject.
   · If Approved: the task is automatically added to the recipient's task queue and the assignment
     is recorded in the assigner's history.
   · If Rejected: the recipient must provide a rejection reason. The task is then automatically moved
     back to the assigner's task queue, along with the rejection reason.
   The system should maintain a complete assignment history, including the task details, assigner,
   recipient, approval or rejection status, rejection reason (if applicable), and date and time."

   HOW. A person giving a task to somebody else — the task form (new or edit), the Edit Task dialog,
   the list's bulk Assign — saves the tasks store with the form header set (ssetFormHeader 'dst…').
   On that save, before anything is stamped, each main task whose Assign To was just set to
   somebody other than the person saving is held:
     · the task stays in the assigner's queue (Assign To = the assigner) with pendingAssign naming
       who it waits on; its open sub-tasks going to the same person wait with it;
     · a row in taskApprovals records the request: the task's details as they were, who gave it,
       to whom, from whom it came, and when.
   The recipient's Task Approval Queue (the top-bar button left of Approvals) lists it:
     · Approve → the task and its waiting sub-tasks become the recipient's; the hand-over goes into
       the task's assignment history as given by the assigner, accepted at that moment;
     · Reject  → a reason is required; the task stays with the assigner, carrying the reason
       (lastRejection), and the assigner is told.
   The assigner can withdraw a request still waiting. Assigning the task again while it waits
   replaces the earlier request (Superseded). Tasks BOSS makes by itself (automations, the DBT
   execution task, a reminder, a review's follow-up) are not held: nobody chose to hand them over.
   Giving a task to yourself needs nobody's approval.

   Every request, decision, reason and time stays in taskApprovals — the history — and the server
   sends each person the rows they gave, received, or reach by their scope (access.js RULES).
   ===================================================================== */
const TA_KEY = 'taskApprovals';
const TA_STATUSES = ['Pending', 'Approved', 'Rejected', 'Withdrawn', 'Superseded', 'Cancelled'];
const TA_TONE = {Pending: 'warn', Approved: 'ok', Rejected: 'danger', Withdrawn: 'muted', Superseded: 'muted', Cancelled: 'muted'};
function taAll(){ return Array.isArray(DB[TA_KEY]) ? DB[TA_KEY] : (DB[TA_KEY] = []); }
function taOn(){ return !((DB.config || {}).taskAcceptanceOff); }
const taOpen = s => s && s.overallStatus !== 'Completed' && s.overallStatus !== 'Cancelled';
/* who held the task before this save: the copy last read from the server, else its last hand-over */
function taWasHolder(t, base){
  if(base && base.kind === 'rows'){
    const was = base.map.get(String(t.id));
    if(was === undefined) return {isNew: true, to: ''};
    try { return {isNew: false, to: JSON.parse(was).assignTo || ''}; } catch(e){}
  }
  const h = Array.isArray(t.assignHistory) ? t.assignHistory : [];
  return h.length ? {isNew: false, to: h[h.length - 1].to || ''} : {isNew: true, to: ''};
}
/* Called by save('tasks') before it stamps hand-overs. Returns what was held, for taRecordHeld. */
function taHoldAssignments(){
  if(!taOn() || typeof ssetFormHeader === 'undefined' || String(ssetFormHeader || '').indexOf('dst') !== 0) return [];
  const self = typeof me === 'function' ? me() : null;
  if(!self || !currentUser) return [];
  const base = typeof storeBaseOf === 'function' ? storeBaseOf('tasks') : null;
  const team = new Set((DB.team || []).filter(m=>m && m.id && !m.deletedAt).map(m=>m.id));
  const now = new Date().toISOString(), held = [];
  (DB.tasks || []).forEach(t=>{
    if(!t || !t.id || t.deletedAt || t.parentTaskId || !t.assignTo || t.assignTo === currentUser || !team.has(t.assignTo)) return;
    const was = taWasHolder(t, base);
    if(!was.isNew && was.to === t.assignTo) return;                      // not handed over in this save
    if(t.pendingAssign && t.pendingAssign.to === t.assignTo) return;      // already waiting on them
    const to = t.assignTo, id = uid('TAP');
    const client = t.clientId && typeof clientName === 'function' ? clientName(t.clientId) : '';
    const lead = !client && t.leadId && typeof leadName === 'function' ? leadName(t.leadId) : '';
    const subs = (DB.tasks || []).filter(s=>s && s.parentTaskId === t.id && !s.deletedAt && s.assignTo === to && taOpen(s));
    const req = {id, taskId: t.id, taskType: t.taskType || 'Task', description: String(t.description || '').slice(0, 500),
      /* the client's or lead's name only: a request is judged by the people on it, not by the client (access.js) */
      forName: client || lead || '',
      assignedDate: t.assignedDate || '', dueDate: t.dueDate || '', urgency: t.urgencyLevel || '', taskStatus: t.overallStatus || '',
      subTasks: subs.length, from: currentUser, to, prevHolder: was.to || '', isNew: was.isNew,
      status: 'Pending', requestedAt: now, branch: (recById(DB.team, to) || {}).branch || self.branch || ''};
    t.assignTo = currentUser;
    t.pendingAssign = {id, to, by: currentUser, at: now};
    delete t.lastRejection;
    subs.forEach(s=>{ s.assignTo = currentUser; s.pendingAssign = {id, to, by: currentUser, at: now}; });
    held.push(req);
  });
  return held;
}
/* After the tasks were saved: the requests, any earlier request each one replaces, and the notices. */
async function taRecordHeld(held){
  if(!held || !held.length) return;
  const now = new Date().toISOString();
  const taken = new Set(held.map(r=>r.taskId)), fresh = new Set(held.map(r=>r.id));
  taAll().forEach(r=>{ if(r && r.status === 'Pending' && taken.has(r.taskId) && !fresh.has(r.id)){ r.status = 'Superseded'; r.decidedAt = now; r.decidedBy = currentUser; r.note = 'Assigned again before it was decided.'; } });
  held.forEach(r=>taAll().push(r));
  await save(TA_KEY);
  DB.notifications = DB.notifications || [];
  held.forEach(r=>DB.notifications.push({id: uid('NTF'), at: now, userId: r.to, kind: 'task-approval', by: currentUser,
    title: 'Task waiting for your approval: ' + r.taskType,
    body: teamName(r.from) + ' wants to give you this task' + (r.forName ? ' for ' + r.forName : '') + (r.dueDate ? ' · due ' + fmtDate(r.dueDate) : '') + '. Approve or reject it in Task Approvals.',
    view: 'taskapprovals', arg: ''}));
  await save('notifications');
  for(const r of held){ try { await logAudit('DST', r.taskId, 'Assignment sent for approval', [{field: 'Assign To', oldValue: teamName(r.prevHolder) || '', newValue: teamName(r.to) + ' (waiting for approval)'}]); } catch(e){} }
}
/* ---- deciding --------------------------------------------------------- */
function taRow(id){ return taAll().find(r=>r && r.id === id); }
function taTaskOf(r){ const t = recById(DB.tasks || [], r.taskId); return t && !t.deletedAt ? t : null; }
async function taDecide(id, approve, reason){
  const r = taRow(id);
  if(!r || r.status !== 'Pending') { alert('This request has already been decided.'); render(); return false; }
  if(r.to !== currentUser){ alert('Only ' + teamName(r.to) + ' can approve or reject this task.'); return false; }
  reason = String(reason || '').trim();
  if(!approve && !reason){ alert('Please give a reason for rejecting the task.'); return false; }
  const now = new Date().toISOString(), t = taTaskOf(r);
  if(!t || !t.pendingAssign || t.pendingAssign.id !== r.id){
    r.status = 'Cancelled'; r.decidedAt = now; r.decidedBy = currentUser; r.note = 'The task was changed, reassigned or deleted before this was decided.';
    await save(TA_KEY); render();
    alert('This task was changed, reassigned or deleted after it was sent to you, so there is nothing to decide.');
    return false;
  }
  const subs = (DB.tasks || []).filter(s=>s && s.parentTaskId === t.id && !s.deletedAt && s.pendingAssign && s.pendingAssign.id === r.id);
  const before = {t: JSON.stringify(t), subs: subs.map(s=>JSON.stringify(s))};
  if(approve){
    const from = t.assignTo;
    t.assignTo = r.to;
    t.assignHistory = (Array.isArray(t.assignHistory) ? t.assignHistory : []).concat([{at: now, by: r.from, from, to: r.to, accepted: true, approvalId: r.id}]);
    if(r.isNew) t.originalAssignee = r.to;
    subs.forEach(s=>{ if(taOpen(s)) s.assignTo = r.to; delete s.pendingAssign; });
  } else {
    t.lastRejection = {id: r.id, by: r.to, reason, at: now};
    subs.forEach(s=>{ delete s.pendingAssign; });
  }
  delete t.pendingAssign;
  if(await save('tasks') === false){
    Object.keys(t).forEach(k=>delete t[k]); Object.assign(t, JSON.parse(before.t));
    subs.forEach((s, i)=>{ Object.keys(s).forEach(k=>delete s[k]); Object.assign(s, JSON.parse(before.subs[i])); });
    return false;
  }
  r.status = approve ? 'Approved' : 'Rejected';
  if(!approve) r.reason = reason;
  r.decidedAt = now; r.decidedBy = currentUser;
  await save(TA_KEY);
  DB.notifications = DB.notifications || [];
  DB.notifications.push({id: uid('NTF'), at: now, userId: r.from, kind: 'task-approval', by: currentUser,
    title: (approve ? 'Task accepted: ' : 'Task rejected: ') + r.taskType,
    body: teamName(r.to) + (approve ? ' accepted the task' + (r.forName ? ' for ' + r.forName : '') + '. It is in their queue now.'
      : ' rejected the task' + (r.forName ? ' for ' + r.forName : '') + ' — "' + reason + '". It is back in your queue.'),
    view: 'dst', arg: r.taskId});
  await save('notifications');
  try { await logAudit('DST', r.taskId, approve ? 'Assignment approved' : 'Assignment rejected',
    [{field: 'Assign To', oldValue: teamName(r.from), newValue: approve ? teamName(r.to) : teamName(r.from) + ' (rejected by ' + teamName(r.to) + ': ' + reason + ')'}]); } catch(e){}
  render();
  return true;
}
function taReject(id){
  const r = taRow(id); if(!r) return;
  openModal('Reject task', `
    <div class="small-note" style="margin-top:0"><b>${esc(r.taskType)}</b>${r.forName ? ' · ' + esc(r.forName) : ''} — from ${esc(teamName(r.from))}</div>
    <div class="field"><label for="f_taReason">Reason for rejecting <span style="color:var(--danger)">*</span></label>
      <textarea id="f_taReason" rows="4" placeholder="Why you cannot take this task — ${esc(teamName(r.from))} will see this"></textarea></div>
    <div class="small-note">The task goes back to ${esc(teamName(r.from))}'s queue with this reason.</div>`,
    `<button class="btn ghost" onclick="closeModal()">Cancel</button><button class="btn danger" id="taRejectGo" onclick="taRejectGo('${jsq(id)}')">Reject task</button>`);
  setTimeout(()=>{ const x = document.getElementById('f_taReason'); if(x) x.focus(); }, 50);
}
async function taRejectGo(id){
  const box = document.getElementById('f_taReason'), reason = box ? box.value.trim() : '';
  if(!reason){ if(box){ box.style.borderColor = 'var(--danger)'; box.focus(); } alert('Please give a reason for rejecting the task.'); return; }
  if(await taDecide(id, false, reason)) closeModal();
}
async function taWithdraw(id){
  const r = taRow(id);
  if(!r || r.status !== 'Pending' || r.from !== currentUser) return;
  if(!confirm('Withdraw this task from ' + teamName(r.to) + '\u2019s approval queue? It stays with you.')) return;
  const now = new Date().toISOString(), t = taTaskOf(r);
  if(t && t.pendingAssign && t.pendingAssign.id === r.id){
    delete t.pendingAssign;
    (DB.tasks || []).forEach(s=>{ if(s && s.parentTaskId === t.id && s.pendingAssign && s.pendingAssign.id === r.id) delete s.pendingAssign; });
    if(await save('tasks') === false) return;
  }
  r.status = 'Withdrawn'; r.decidedAt = now; r.decidedBy = currentUser;
  await save(TA_KEY);
  try { await logAudit('DST', r.taskId, 'Assignment withdrawn', [{field: 'Waiting on', oldValue: teamName(r.to), newValue: ''}]); } catch(e){}
  render();
}
/* ---- what the page shows ------------------------------------------------ */
function taVisible(){
  const rows = taAll().filter(r=>r && !r.deletedAt);
  const reach = new Set(typeof visibleRecords === 'function' ? visibleRecords(rows, r=>r.to, r=>r.branch || '').map(r=>r.id) : []);
  return rows.filter(r=>r.from === currentUser || r.to === currentUser || reach.has(r.id));
}
function taPendingForMe(){ return taAll().filter(r=>r && !r.deletedAt && r.status === 'Pending' && r.to === currentUser); }
/* the top-bar button, left of Approvals */
function taTopButton(){
  let n = 0; try { n = taPendingForMe().length; } catch(e){}
  const on = currentView === 'taskapprovals';
  return `<button class="ap-top-btn ${on ? 'on' : ''}" id="taTopBtn" onclick="navigate('taskapprovals')"
    title="Task Approvals — tasks given to you, waiting for you to approve or reject" aria-label="Task Approvals${n ? ', ' + n + ' waiting' : ''}"${on ? ' aria-current="page"' : ''}>
    <span class="ap-top-ic" aria-hidden="true">📥</span><span class="ap-top-l">Task Approvals</span>${n ? `<span class="ap-top-n">${n}</span>` : ''}</button>`;
}
/* on the task: waiting on somebody, or sent back with a reason */
function taTaskBadge(t){
  if(!t) return '';
  if(t.pendingAssign && t.pendingAssign.to) return `<div class="small-note" style="margin:0"><span class="badge warn" title="Sent by ${esc(teamName(t.pendingAssign.by))} on ${esc(fmtDateTime(t.pendingAssign.at))}">⏳ Waiting for ${esc(teamName(t.pendingAssign.to))} to approve</span></div>`;
  if(t.lastRejection && t.lastRejection.by) return `<div class="small-note" style="margin:0"><span class="badge danger" title="${esc(fmtDateTime(t.lastRejection.at))}">✖ Rejected by ${esc(teamName(t.lastRejection.by))}</span> ${esc(t.lastRejection.reason || '')}</div>`;
  return '';
}
/* every request for one task, for its page's Assignment History */
function taTaskHistoryHtml(t){
  const rows = taAll().filter(r=>r && r.taskId === t.id).sort((a, b)=>String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));
  if(!rows.length) return '';
  return `<div class="section-title">Approval history</div>
    <div class="table-wrap"><table id="taTaskHistory"><thead><tr><th>Sent</th><th>By</th><th>To</th><th>Status</th><th>Reason</th><th>Decided</th></tr></thead><tbody>
    ${rows.map(r=>`<tr><td>${esc(fmtDateTime(r.requestedAt))}</td><td>${esc(teamName(r.from))}</td><td><b>${esc(teamName(r.to))}</b></td>
      <td><span class="badge ${TA_TONE[r.status] || ''}">${esc(r.status)}</span></td><td>${esc(r.reason || r.note || '—')}</td>
      <td>${r.decidedAt ? esc(fmtDateTime(r.decidedAt)) + (r.decidedBy && r.decidedBy !== r.to ? ' · ' + esc(teamName(r.decidedBy)) : '') : '—'}</td></tr>`).join('')}
    </tbody></table></div>`;
}
function taSet(k, v){ window._ta = Object.assign(window._ta || {}, {[k]: v}); render(); }
function taDetails(id){
  const r = taRow(id); if(!r) return;
  const t = taTaskOf(r);
  const subs = t ? (DB.tasks || []).filter(s=>s && s.parentTaskId === t.id && !s.deletedAt) : [];
  openModal(esc(r.taskType), `
    <div class="field-grid" style="gap:4px 24px;font-size:13px">
      <div><span style="color:var(--muted)">From:</span> <b>${esc(teamName(r.from))}</b></div>
      <div><span style="color:var(--muted)">To:</span> <b>${esc(teamName(r.to))}</b></div>
      ${r.forName ? `<div><span style="color:var(--muted)">For:</span> <b>${esc(r.forName)}</b></div>` : ''}
      <div><span style="color:var(--muted)">Status:</span> <span class="badge ${TA_TONE[r.status] || ''}">${esc(r.status)}</span></div>
      <div><span style="color:var(--muted)">Assigned date:</span> ${esc(r.assignedDate ? fmtDate(r.assignedDate) : '—')}</div>
      <div><span style="color:var(--muted)">Due date:</span> ${esc(r.dueDate ? fmtDate(r.dueDate) : '—')}</div>
      <div><span style="color:var(--muted)">Urgency:</span> ${esc(r.urgency || '—')}</div>
      <div><span style="color:var(--muted)">Sent:</span> ${esc(fmtDateTime(r.requestedAt))}</div>
      ${r.prevHolder && r.prevHolder !== r.from ? `<div><span style="color:var(--muted)">Held before by:</span> ${esc(teamName(r.prevHolder))}</div>` : ''}
      ${r.decidedAt ? `<div><span style="color:var(--muted)">Decided:</span> ${esc(fmtDateTime(r.decidedAt))}</div>` : ''}
    </div>
    ${r.description ? `<div class="section-title">Task</div><div class="res-note" style="white-space:pre-wrap">${esc(r.description)}</div>` : ''}
    ${r.reason ? `<div class="section-title">Rejection reason</div><div class="res-note">${esc(r.reason)}</div>` : ''}
    ${subs.length ? `<div class="section-title">Sub-tasks (${subs.length})</div><div class="table-wrap"><table data-nopage><thead><tr><th>Sub-task</th><th>Date</th><th>Status</th></tr></thead><tbody>
      ${subs.map(s=>`<tr><td>${esc(s.description || s.taskType || '')}</td><td>${esc(s.dueDate ? fmtDate(s.dueDate) : '')}</td><td>${esc(s.overallStatus || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}`,
    `<button class="btn ghost" onclick="closeModal()">Close</button>
     ${r.status === 'Pending' && r.to === currentUser ? `<button class="btn danger" onclick="closeModal();taReject('${jsq(r.id)}')">Reject</button><button class="btn primary" onclick="closeModal();taDecide('${jsq(r.id)}', true)">Approve</button>` : ''}
     ${r.status === 'Pending' && r.from === currentUser ? `<button class="btn" onclick="closeModal();taWithdraw('${jsq(r.id)}')">Withdraw</button>` : ''}
     ${t && r.status !== 'Pending' ? `<button class="btn" onclick="closeModal();navigate('dst','${jsq(t.id)}')">Open task</button>` : ''}`, {wide: true});
}
function viewTaskApprovals(){
  const st = window._ta = window._ta || {};
  const tab = st.tab || 'mine';
  const all = taVisible();
  const mine = all.filter(r=>r.to === currentUser && r.status === 'Pending');
  const sent = all.filter(r=>r.from === currentUser);
  let rows = tab === 'mine' ? mine : tab === 'sent' ? sent : all;
  if(tab !== 'mine' && st.status) rows = rows.filter(r=>r.status === st.status);
  const q = String(st.q || '').trim().toLowerCase();
  if(q) rows = rows.filter(r=>[r.taskType, r.description, r.forName, teamName(r.from), teamName(r.to), r.reason, r.taskId].join(' ').toLowerCase().indexOf(q) >= 0);
  if(st.from) rows = rows.filter(r=>String(r.requestedAt || '').slice(0, 10) >= st.from);
  if(st.to) rows = rows.filter(r=>String(r.requestedAt || '').slice(0, 10) <= st.to);
  rows = rows.slice().sort((a, b)=>String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));
  const count = s => all.filter(r=>r.status === s).length;
  const tabBtn = (id, label, n) => `<button class="tab ${tab === id ? 'active' : ''}" data-ta-tab="${id}" onclick="taSet('tab','${id}')">${label}${n !== undefined ? ` <span class="badge">${n}</span>` : ''}</button>`;
  const action = r => {
    if(r.status === 'Pending' && r.to === currentUser) return `<button class="btn primary sm" data-ta-approve="${esc(r.id)}" onclick="taDecide('${jsq(r.id)}', true)">✓ Approve</button> <button class="btn danger sm" data-ta-reject="${esc(r.id)}" onclick="taReject('${jsq(r.id)}')">✕ Reject</button>`;
    if(r.status === 'Pending' && r.from === currentUser) return `<button class="btn sm" data-ta-withdraw="${esc(r.id)}" onclick="taWithdraw('${jsq(r.id)}')">Withdraw</button>`;
    return '';
  };
  return `
    ${moduleHeader({title: 'Task Approvals', subtitle: 'Tasks given to you wait here until you approve or reject them; tasks you give, and every decision, are kept as history'})}
    ${typeof kpiCards === 'function' ? kpiCards([
      {label: 'Waiting on me', value: mine.length, tone: mine.length ? 'warn' : ''},
      {label: 'I sent, waiting', value: sent.filter(r=>r.status === 'Pending').length},
      {label: 'Approved', value: count('Approved'), tone: 'ok'},
      {label: 'Rejected', value: count('Rejected'), tone: 'danger'}]) : ''}
    <div class="card">
      <div class="tabs" style="margin-bottom:10px">${tabBtn('mine', 'Waiting on me', mine.length)}${tabBtn('sent', 'Sent by me', sent.length)}${tabBtn('history', 'Assignment history', all.length)}</div>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <input id="f_taQ" class="search" placeholder="Search task, person, reason…" value="${esc(st.q || '')}" style="max-width:260px" onchange="taSet('q', this.value)">
        ${tab !== 'mine' ? `<select id="f_taSt" data-picked="1" onchange="taSet('status', this.value)"><option value="">Every status</option>${TA_STATUSES.map(s=>`<option ${st.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>` : ''}
        <label class="row" style="gap:4px;font-size:13px">From <input type="date" id="f_taFrom" value="${esc(st.from || '')}" onchange="taSet('from', this.value)"></label>
        <label class="row" style="gap:4px;font-size:13px">To <input type="date" id="f_taTo" value="${esc(st.to || '')}" onchange="taSet('to', this.value)"></label>
      </div>
      ${rows.length ? `<div class="table-wrap"><table id="taTable"><thead><tr><th>Task</th><th>For</th><th>From</th><th>To</th><th>Due</th><th>Sent</th><th>Status</th><th>Reason</th><th>Decided</th><th></th></tr></thead><tbody>
        ${rows.map(r=>`<tr data-ta="${esc(r.id)}">
          <td><a href="javascript:void 0" onclick="taDetails('${jsq(r.id)}')"><b>${esc(r.taskType)}</b></a>${r.description ? `<div class="small-note" style="margin:0">${esc(r.description.slice(0, 90))}</div>` : ''}${r.subTasks ? `<div class="small-note" style="margin:0">${r.subTasks} sub-task${r.subTasks === 1 ? '' : 's'}</div>` : ''}</td>
          <td>${esc(r.forName || '—')}</td><td>${esc(teamName(r.from))}</td><td>${esc(teamName(r.to))}</td>
          <td>${esc(r.dueDate ? fmtDate(r.dueDate) : '—')}</td><td>${esc(fmtDateTime(r.requestedAt))}</td>
          <td><span class="badge ${TA_TONE[r.status] || ''}">${esc(r.status)}</span></td>
          <td>${esc(r.reason || r.note || '')}</td><td>${r.decidedAt ? esc(fmtDateTime(r.decidedAt)) : '—'}</td>
          <td style="white-space:nowrap">${action(r)}</td></tr>`).join('')}
      </tbody></table></div>`
      : `<div class="empty" style="padding:24px">${tab === 'mine' ? 'Nothing is waiting for you. A task somebody gives you appears here for you to approve or reject.' : 'No requests' + (q || st.status || st.from || st.to ? ' match these filters' : ' yet') + '.'}</div>`}
    </div>`;
}
