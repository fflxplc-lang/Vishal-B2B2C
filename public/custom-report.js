/* =====================================================================
   REPORTS › CUSTOM REPORT (21-12-2026)

   Asked for: "In the Report section, add a Custom Report option that allows users to generate reports based
   on their selected fields and date ranges. 1. Users select the required field or report category. 2. Based
   on the selected field, the system dynamically displays the relevant filters — e.g. DJT asks for the team
   member. 3. Users select the date range (start and end). 4. Once all selections are complete, the system
   generates and displays the report."

   One page, four steps, nothing saved anywhere:
   1. WHAT — a category from across BOSS: DJT, Leads, Clients, Reviews, Service Tasks, Meetings, Calls,
      Business (DBT), Transactions, Queries, Attendance. Only the ones this person may open are offered.
   2. FILTERS — each category brings its own: the team member (required for DJT; optional elsewhere), branch,
      stage / status, type, source… The pick lists are made from the records themselves, so a status the firm
      added is offered without code.
   3. WHEN — start and end date (or a quick range); each category says which date it is read by.
   4. The report draws itself the moment the required choices are made, and again on every change: totals,
      a breakdown by status and by person, and the rows, with Download CSV and Print.

   WHO SEES WHAT. A report is drawn only from records this person can already see: the server sends each
   person only the rows their scope reaches (access.js), and the page narrows them again exactly as each module
   does (visibleRecords). DJT and Attendance name a person: the people offered are the ones the DJT page offers
   (yourself, everyone below you in the reporting line, everyone for an admin or scope "all"). Another person's
   DJT is read from /api/djt/rows, which checks that same line, a week at a time, and laid over the stores only
   while the report is drawn — never kept in them, so nothing of theirs is saved back.
   ===================================================================== */

const CR_MAX_ROWS_SHOWN = 500;
const CR_MAX_DAYS_PERSON = 92;            // DJT and Attendance are worked out day by day

/* ---- dates ---------------------------------------------------------- */
function crPad(n){ return String(n).padStart(2, '0'); }
function crIso(d){ return d.getFullYear() + '-' + crPad(d.getMonth() + 1) + '-' + crPad(d.getDate()); }
/* A record's date as the day it fell on here: a plain date is taken as it is, a timestamp as the local day. */
function crDay(v){
  if(!v) return '';
  const s = String(v);
  if(/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  return isNaN(d) ? s.slice(0, 10) : crIso(d);
}
function crToday(){ return crIso(new Date()); }
function crAddDays(day, n){ const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); return crIso(d); }
function crDaysBetween(a, b){ return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000); }
const CR_RANGES = [
  ['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['lastweek', 'Last week'], ['month', 'This month'],
  ['lastmonth', 'Last month'], ['last30', 'Last 30 days'], ['quarter', 'This quarter'], ['fy', 'This financial year']];
function crRange(id){
  const t = new Date(), today = crIso(t);
  const monday = d => { const x = new Date(d); const k = (x.getDay() + 6) % 7; x.setDate(x.getDate() - k); return x; };
  if(id === 'today') return [today, today];
  if(id === 'yesterday'){ const y = crAddDays(today, -1); return [y, y]; }
  if(id === 'week') return [crIso(monday(t)), today];
  if(id === 'lastweek'){ const m = monday(t); m.setDate(m.getDate() - 7); const s = crIso(m); return [s, crAddDays(s, 6)]; }
  if(id === 'month') return [crIso(new Date(t.getFullYear(), t.getMonth(), 1)), today];
  if(id === 'lastmonth') return [crIso(new Date(t.getFullYear(), t.getMonth() - 1, 1)), crIso(new Date(t.getFullYear(), t.getMonth(), 0))];
  if(id === 'last30') return [crAddDays(today, -29), today];
  if(id === 'quarter'){ const q = Math.floor(t.getMonth() / 3) * 3; return [crIso(new Date(t.getFullYear(), q, 1)), today]; }
  if(id === 'fy'){ const y = t.getMonth() >= 3 ? t.getFullYear() : t.getFullYear() - 1; return [y + '-04-01', today]; }
  return null;
}

/* ---- small helpers -------------------------------------------------- */
function crName(id){ if(!id) return ''; const n = typeof teamName === 'function' ? teamName(id) : id; return n && n !== '—' ? n : String(id); }
function crClient(id){ if(!id) return ''; const c = (DB.clients || []).find(x=>x && x.id === id); return c ? (c.cmsName || c.id) : ''; }
function crLead(id){ if(!id) return ''; const l = (DB.leads || []).find(x=>x && x.id === id); return l ? ((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.id : ''; }
function crWho(r){ return crClient(r.clientId) || crLead(r.leadId) || r.withName || ''; }
function crStage(mod, r){ try { return stateLabel(mod, stateOf(mod, r)); } catch(e){ return ''; } }
function crAmt(v){ return typeof numVal === 'function' ? numVal(v) : (Number(String(v || '0').replace(/[^0-9.-]/g, '')) || 0); }
function crMoney(n){ return typeof money === 'function' ? money(n) : '₹' + Math.round(n).toLocaleString('en-IN'); }
function crFmt(day){ return day ? (typeof fmtDate === 'function' ? fmtDate(day) : day) : ''; }
function crCan(perm){ return typeof can === 'function' ? can(perm, 'view') : true; }
function crVisible(list, owner, branch){
  const rows = (list || []).filter(r=>r && !r.deletedAt);
  return typeof visibleRecords === 'function' ? visibleRecords(rows, owner, branch || (r=>r.branch)) : rows;
}
/* The people a DJT or Attendance report may be drawn for: the DJT page's own list. */
function crPeople(){
  if(typeof djtPeople === 'function') return djtPeople();
  const m = typeof me === 'function' ? me() : null;
  return m ? [m] : [];
}

/* ---- the categories -------------------------------------------------
   list(): the records this person may see; date(r): the day the record is read by (dateLabel says which);
   owner(r): the person it belongs to (filter "person"); filters: [k, label, value(r)] pick lists made from
   the records; cols: [label, value(r), kind] — kind 'money' sums and formats, 'date' formats a day. */
const CR_CATS = [
  {id:'djt', icon:'🗓️', label:'DJT · Daily Job Tracker', perm:'DST', person:'required', personLabel:'Team member',
   about:'Every job on the person\'s day, collected from the modules that own it — sub-tasks, meetings, reviews, business and DWT blocks — with what was done, and the reflection written for the day.',
   dateLabel:'the day the work was on', special:'djt'},
  {id:'leads', icon:'🎯', label:'Leads', perm:'LMS', personLabel:'Assigned to', dateLabel:'date created',
   about:'Leads created in the range, with their stage, source and owner.',
   list:()=>DB.leads, owner:r=>r.assignedTo, date:r=>crDay(r.createdAt),
   filters:[['stage', 'Stage', r=>crStage('LMS', r)], ['source', 'Lead source', r=>r.source]],
   cols:[['Lead', r=>((r.firstName || '') + ' ' + (r.lastName || '')).trim() || r.id], ['Mobile', r=>r.mobile || ''], ['Source', r=>r.source || ''],
     ['Stage', r=>crStage('LMS', r)], ['Assigned to', r=>crName(r.assignedTo)], ['Branch', r=>r.branch || ''], ['Created', r=>crDay(r.createdAt), 'date']]},
  {id:'clients', icon:'👥', label:'Clients', perm:'CMS', personLabel:'Relationship manager', dateLabel:'date created',
   about:'Clients created in the range, with their CMS stage, category, RM and book.',
   list:()=>DB.clients, owner:r=>r.rmName, date:r=>crDay(r.dateOfOnboarding || r.createdAt),
   filters:[['stage', 'CMS stage', r=>crStage('CMS', r)], ['category', 'Client category', r=>r.clientCategory]],
   cols:[['Client', r=>r.cmsName || r.id], ['Code', r=>(typeof clientCode === 'function' ? clientCode(r) : r.id)], ['Stage', r=>crStage('CMS', r)],
     ['Category', r=>r.clientCategory || ''], ['RM', r=>crName(r.rmName)], ['Branch', r=>r.branch || ''],
     ['AUM', r=>(typeof clientBookAum === 'function' ? clientBookAum(r) : 0), 'money'], ['Onboarded', r=>crDay(r.dateOfOnboarding || r.createdAt), 'date']]},
  {id:'reviews', icon:'🔁', label:'Reviews (RMS)', perm:'RMS', personLabel:'Relationship manager', dateLabel:'review meeting date',
   about:'Reviews whose meeting falls in the range, with their status and type.',
   list:()=>DB.reviews, owner:r=>r.assignTo || ((DB.clients || []).find(c=>c && c.id === r.clientId) || {}).rmName,
   branch:r=>r.branch || ((DB.clients || []).find(c=>c && c.id === r.clientId) || {}).branch, date:r=>crDay(r.meetingDate || r.createdAt),
   filters:[['status', 'Status', r=>crStage('RMS', r)], ['type', 'Review type', r=>r.reviewType]],
   cols:[['Client', r=>crClient(r.clientId)], ['Review type', r=>r.reviewType || ''], ['Meeting', r=>crDay(r.meetingDate), 'date'], ['Status', r=>crStage('RMS', r)],
     ['RM', r=>crName(r.assignTo || ((DB.clients || []).find(c=>c && c.id === r.clientId) || {}).rmName)]]},
  {id:'tasks', icon:'🛠️', label:'Service Tasks (DST)', perm:'DST', personLabel:'Assigned to', dateLabel:'date assigned',
   about:'Service tasks assigned in the range, with their status and due date.',
   list:()=>DB.tasks, owner:r=>r.assignTo, date:r=>crDay(r.assignedDate || r.createdAt),
   filters:[['level', 'Task level', r=>r.parentTaskId ? 'Sub-task' : 'Main task'], ['status', 'Status', r=>r.overallStatus || 'Not Started'], ['type', 'Task type', r=>r.taskType]],
   cols:[['Task type', r=>r.taskType || ''], ['Description', r=>r.description || ''], ['Client / lead', crWho], ['Assigned', r=>crDay(r.assignedDate), 'date'],
     ['Due', r=>crDay(r.dueDate), 'date'], ['Status', r=>r.overallStatus || 'Not Started'], ['Assigned to', r=>crName(r.assignTo)]]},
  {id:'meetings', icon:'📅', label:'Meetings', perm:'Meetings', personLabel:'Organizer or attendee', dateLabel:'meeting date',
   about:'Meetings held or scheduled in the range, with who organized and attended them.',
   list:()=>DB.meetings, owner:r=>(typeof meetingOrganizerOf === 'function' ? meetingOrganizerOf(r) : r.assignTo || r.createdBy),
   personMatch:(r, id)=>(typeof meetingHas === 'function' ? meetingHas(r, id) : false) || (r.assignTo || r.createdBy) === id,
   date:r=>crDay(r.scheduledDate),
   filters:[['status', 'Status', r=>r.status || 'Scheduled'], ['type', 'Meeting type', r=>r.meetingType]],
   cols:[['Subject', r=>r.subject || r.meetingType || 'Meeting'], ['Type', r=>r.meetingType || ''], ['With', crWho], ['Date', r=>crDay(r.scheduledDate), 'date'],
     ['Time', r=>r.scheduledTime || ''], ['Status', r=>r.status || 'Scheduled'], ['Organizer', r=>crName(r.assignTo || r.createdBy)]]},
  {id:'calls', icon:'📞', label:'Calls', perm:'Calls', personLabel:'Logged by', dateLabel:'call date',
   about:'Calls made or received in the range.',
   list:()=>DB.callEntries, owner:r=>r.loggedBy, date:r=>crDay(r.callDate || r.createdAt),
   filters:[['status', 'Status', r=>r.status], ['type', 'Call type', r=>r.callType], ['category', 'Call category', r=>r.callCategory]],
   cols:[['Subject', r=>r.subject || ''], ['With', crWho], ['Type', r=>r.callType || ''], ['Category', r=>r.callCategory || ''], ['Date', r=>crDay(r.callDate || r.createdAt), 'date'],
     ['Status', r=>r.status || ''], ['Logged by', r=>crName(r.loggedBy)]]},
  {id:'business', icon:'💰', label:'Business (DBT)', perm:'Business', personLabel:'Logged by', dateLabel:'date logged',
   about:'Business logged in the range, with its amount, product and status.',
   list:()=>DB.businessEntries, owner:r=>r.createdBy, date:r=>crDay(r.loggedDate || r.createdAt),
   branch:r=>{ const c = (DB.clients || []).find(x=>x && x.id === r.clientId); if(c) return c.branch || ''; const l = (DB.leads || []).find(x=>x && x.id === r.leadId); return (l && l.branch) || ''; },
   filters:[['dbtType', 'DBT type', r=>r.dbtType], ['product', 'Product category', r=>r.productCategory], ['txnType', 'Transaction type', r=>r.transactionType], ['status', 'Status', r=>r.status]],
   cols:[['Client / lead', crWho], ['DBT type', r=>r.dbtType || ''], ['Product', r=>r.productCategory || ''], ['Transaction', r=>r.transactionType || ''],
     ['Amount', r=>crAmt(r.amount), 'money'], ['Logged', r=>crDay(r.loggedDate || r.createdAt), 'date'], ['Execution', r=>crDay(r.executionDate), 'date'],
     ['Status', r=>r.status || ''], ['Logged by', r=>crName(r.createdBy)]], amount:r=>crAmt(r.amount)},
  {id:'transactions', icon:'💳', label:'Transactions', perm:'Transactions', personLabel:'Relationship manager', dateLabel:'date initiated',
   about:'Transactions initiated in the range, with their amount, type and status.',
   list:()=>DB.transactions, owner:r=>((DB.clients || []).find(c=>c && c.id === r.clientId) || {}).rmName || r.createdBy,
   branch:r=>((DB.clients || []).find(c=>c && c.id === r.clientId) || {}).branch || r.branch, date:r=>crDay(r.initiatedDate || r.createdAt),
   filters:[['txnType', 'Transaction type', r=>r.transactionType], ['product', 'Product category', r=>r.productCategory], ['status', 'Status', r=>r.status]],
   cols:[['Client', r=>crClient(r.clientId)], ['Product', r=>r.product || r.productCategory || ''], ['Type', r=>r.transactionType || ''], ['Amount', r=>crAmt(r.amount), 'money'],
     ['Initiated', r=>crDay(r.initiatedDate || r.createdAt), 'date'], ['Status', r=>r.status || ''], ['RM', r=>crName(((DB.clients || []).find(c=>c && c.id === r.clientId) || {}).rmName)]],
   amount:r=>crAmt(r.amount)},
  {id:'queries', icon:'🎫', label:'Queries (QMS)', perm:'Queries', personLabel:'Assigned to', dateLabel:'date raised',
   about:'Tickets raised in the range, with their status, category and priority.',
   list:()=>DB.queries, owner:r=>r.assignTo || ((DB.clients || []).find(c=>c && c.id === r.clientId) || {}).rmName,
   branch:r=>r.branch || ((DB.clients || []).find(c=>c && c.id === r.clientId) || {}).branch, date:r=>crDay(r.createdAt),
   filters:[['status', 'Status', r=>r.status], ['category', 'Category', r=>r.category], ['priority', 'Priority', r=>r.priority]],
   cols:[['Subject', r=>r.subject || ''], ['Client', r=>crClient(r.clientId)], ['Category', r=>r.category || ''], ['Priority', r=>r.priority || ''],
     ['Status', r=>r.status || ''], ['Raised', r=>crDay(r.createdAt), 'date'], ['Assigned to', r=>crName(r.assignTo)]]},
  {id:'attendance', icon:'🕘', label:'Attendance', perm:'', person:'optional', personLabel:'Team member',
   about:'Each working day of the range: first punch in, last punch out, hours worked and the day\'s status (present, leave, holiday, absent…).',
   dateLabel:'the day', special:'attendance'},
];
function crCat(id){ return CR_CATS.find(c=>c.id === id) || null; }
function crCatsAllowed(){ return CR_CATS.filter(c=>!c.perm || crCan(c.perm)); }

/* ---- state ---------------------------------------------------------- */
function crState(){
  if(!window._cr){ const r = crRange('month'); window._cr = {cat:'', f:{}, from:r[0], to:r[1], range:'month'}; }
  return window._cr;
}
function crRedraw(){
  const el = document.getElementById('crWrap');
  if(el) el.innerHTML = crBody(); else if(typeof render === 'function') render();
}
function crPickCat(id){ const st = crState(); st.cat = id; st.f = {}; crRedraw(); }
function crSetFilter(k, v){ const st = crState(); if(v) st.f[k] = v; else delete st.f[k]; crRedraw(); }
function crSetDate(which, v){ const st = crState(); st[which] = v; st.range = ''; crRedraw(); }
function crSetRange(id){ const st = crState(); const r = crRange(id); if(r){ st.from = r[0]; st.to = r[1]; st.range = id; } crRedraw(); }

/* ---- what is missing before a report can be drawn -------------------- */
function crMissing(cat, st){
  if(!cat) return 'Choose what the report is about.';
  if(cat.person === 'required' && !st.f.person) return 'Select the ' + cat.personLabel.toLowerCase() + ' the ' + cat.label.split(' ·')[0] + ' report is for.';
  if(!st.from || !st.to) return 'Choose the start and end date.';
  if(st.to < st.from) return 'The end date is before the start date.';
  if(cat.special && crDaysBetween(st.from, st.to) + 1 > CR_MAX_DAYS_PERSON) return 'A ' + cat.label.split(' ·')[0] + ' report covers at most ' + CR_MAX_DAYS_PERSON + ' days — shorten the range.';
  return '';
}

/* ---- the page ------------------------------------------------------- */
function crView(){ return `<div id="crWrap">${crBody()}</div>`; }
function crBody(){
  const st = crState(), cats = crCatsAllowed();
  if(st.cat && !cats.some(c=>c.id === st.cat)){ st.cat = ''; st.f = {}; }
  const cat = crCat(st.cat);
  if(!cats.length) return `<div class="empty">There is nothing here you may report on.</div>`;
  const step = (n, title, body) => `<div class="cr-step"><div class="cr-step-h"><span class="cr-num">${n}</span>${esc(title)}</div>${body}</div>`;
  const missing = crMissing(cat, st);
  return `
    <div class="small-note" style="margin:0 0 12px">Choose what the report is about, then who and which records, then the dates. The report draws itself as soon as the choices are complete, from the records you can see.</div>
    <div class="cr-steps">
      ${step(1, 'What is the report about?', `<div class="cr-cats">${cats.map(c=>`<button type="button" class="cr-cat ${c.id === st.cat ? 'on' : ''}" aria-pressed="${c.id === st.cat}" onclick="crPickCat('${c.id}')">${c.icon} ${esc(c.label)}</button>`).join('')}</div>
        ${cat ? `<div class="small-note" style="margin:8px 0 0">${esc(cat.about)}</div>` : ''}`)}
      ${cat ? step(2, 'Filters', crFiltersHtml(cat, st)) : ''}
      ${cat ? step(3, 'Date range', crDatesHtml(cat, st)) : ''}
    </div>
    <div id="crOut" class="cr-out">${missing ? `<div class="cr-wait">${esc(missing)}</div>` : crReportHtml(cat, st)}</div>`;
}
function crSelectHtml(id, label, options, value, onchange, req){
  return `<div class="field cr-f"><label for="${id}">${esc(label)}${req ? ' <span class="req">*</span>' : ''}</label>
    <select id="${id}" data-picked="1" onchange="${onchange}">
      <option value="">${req ? 'Select…' : 'All'}</option>
      ${options.map(o=>`<option value="${esc(o[0])}" ${String(o[0]) === String(value || '') ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}
    </select></div>`;
}
/* The pick lists of a category, made from its records (all dates), so a value the firm added is there. */
function crDistinct(rows, fn){
  const seen = new Map();
  rows.forEach(r=>{ let v = ''; try { v = fn(r); } catch(e){} v = String(v == null ? '' : v).trim(); if(v && !seen.has(v)) seen.set(v, v); });
  return Array.from(seen.keys()).sort((a, b)=>a.localeCompare(b)).map(v=>[v, v]);
}
function crFiltersHtml(cat, st){
  if(cat.special){
    const people = crPeople().map(p=>[p.id, p.name + (p.id === currentUser ? ' (you)' : '')]);
    return `<div class="cr-frow">${crSelectHtml('cr_person', cat.personLabel, people, st.f.person, "crSetFilter('person', this.value)", cat.person === 'required')}</div>
      <div class="small-note" style="margin:6px 0 0">${cat.person === 'required' ? 'Required.' : 'Leave on All for everyone listed.'} You can choose yourself${crPeople().length > 1 ? ' and the people who report to you' : ''}.</div>`;
  }
  const rows = crRecords(cat);
  const owners = new Map();
  rows.forEach(r=>{ const o = cat.owner(r); if(o && !owners.has(o)) owners.set(o, crName(o)); });
  if(cat.id === 'meetings') rows.forEach(r=>{ (typeof meetingInternalIds === 'function' ? meetingInternalIds(r) : []).forEach(id=>{ if(id && !owners.has(id)) owners.set(id, crName(id)); }); });
  const people = Array.from(owners.entries()).sort((a, b)=>a[1].localeCompare(b[1]));
  const branchFn = cat.branch || (r=>r.branch);
  const branches = crDistinct(rows, branchFn);
  return `<div class="cr-frow">
      ${crSelectHtml('cr_person', cat.personLabel, people, st.f.person, "crSetFilter('person', this.value)")}
      ${branches.length > 1 ? crSelectHtml('cr_branch', 'Branch', branches, st.f.branch, "crSetFilter('branch', this.value)") : ''}
      ${(cat.filters || []).map(f=>{ const opts = crDistinct(rows, f[2]); return opts.length ? crSelectHtml('cr_' + f[0], f[1], opts, st.f[f[0]], `crSetFilter('${f[0]}', this.value)`) : ''; }).join('')}
    </div>`;
}
function crDatesHtml(cat, st){
  return `<div class="cr-frow">
      <div class="field cr-f"><label for="cr_from">Start date <span class="req">*</span></label><input id="cr_from" type="date" value="${esc(st.from || '')}" onchange="crSetDate('from', this.value)"></div>
      <div class="field cr-f"><label for="cr_to">End date <span class="req">*</span></label><input id="cr_to" type="date" value="${esc(st.to || '')}" onchange="crSetDate('to', this.value)"></div>
    </div>
    <div class="cr-ranges">${CR_RANGES.map(r=>`<button type="button" class="btn sm ${st.range === r[0] ? 'primary' : 'ghost'}" onclick="crSetRange('${r[0]}')">${esc(r[1])}</button>`).join('')}</div>
    <div class="small-note" style="margin:6px 0 0">Records are placed in the range by ${esc(cat.dateLabel)}.</div>`;
}

/* ---- the records ---------------------------------------------------- */
function crRecords(cat){
  if(!cat || cat.special) return [];
  return crVisible(cat.list(), cat.owner, cat.branch);
}
/* The rows of a category the choices select. */
function crSelect(cat, st){
  const branchFn = cat.branch || (r=>r.branch);
  return crRecords(cat).filter(r=>{
    const d = cat.date(r);
    if(!d || d < st.from || d > st.to) return false;
    if(st.f.person && !(cat.personMatch ? cat.personMatch(r, st.f.person) : cat.owner(r) === st.f.person)) return false;
    if(st.f.branch && String(branchFn(r) || '') !== st.f.branch) return false;
    for(const f of (cat.filters || [])){
      if(!st.f[f[0]]) continue;
      let v = ''; try { v = f[2](r); } catch(e){}
      if(String(v == null ? '' : v).trim() !== st.f[f[0]]) return false;
    }
    return true;
  }).sort((a, b)=>String(cat.date(b)).localeCompare(String(cat.date(a))));
}
/* One table, whatever the category: {head, kinds, rows (values), sums, groups, cards}. */
function crBuild(cat, st){
  if(cat.special === 'djt') return crBuildDjt(st);
  if(cat.special === 'attendance') return crBuildAttendance(st);
  const recs = crSelect(cat, st);
  const head = cat.cols.map(c=>c[0]), kinds = cat.cols.map(c=>c[2] || '');
  const rows = recs.map(r=>cat.cols.map(c=>{ try { const v = c[1](r); return v == null ? '' : v; } catch(e){ return ''; } }));
  const total = cat.amount ? recs.reduce((s, r)=>s + cat.amount(r), 0) : null;
  const statusF = (cat.filters || []).find(f=>f[0] === 'status' || f[0] === 'stage');
  const groups = [];
  if(statusF) groups.push({title:'By ' + statusF[1].toLowerCase(), list: crGroup(recs, statusF[2], cat.amount)});
  if(!st.f.person) groups.push({title:'By ' + cat.personLabel.toLowerCase(), list: crGroup(recs, r=>crName(cat.owner(r)) || 'Unassigned', cat.amount)});
  const cards = [{label: cat.label.replace(/ \(.*\)$/, ''), value: String(recs.length)}];
  if(total !== null) cards.push({label:'Total amount', value: crMoney(total)});
  if(statusF){ const g = groups[0].list[0]; if(g) cards.push({label:'Most common ' + statusF[1].toLowerCase(), value: g.label + ' (' + g.n + ')'}); }
  return {head, kinds, rows, groups, cards};
}
function crGroup(recs, fn, amount){
  const m = new Map();
  recs.forEach(r=>{ let k = ''; try { k = fn(r); } catch(e){} k = String(k == null ? '' : k).trim() || '(blank)';
    const g = m.get(k) || {label:k, n:0, amt:0}; g.n++; if(amount) g.amt += amount(r); m.set(k, g); });
  return Array.from(m.values()).sort((a, b)=>b.n - a.n || a.label.localeCompare(b.label));
}

/* ---- DJT: the person's day, every day of the range -------------------- */
/* Another person's DJT rows, read a week at a time (/api/djt/rows allows up to a week) and kept for a minute. */
function crDjtFetch(userId, from, to){
  if(userId === currentUser) return {rows: null, done: true};
  window._crDjt = window._crDjt || {};
  const key = userId + '|' + from + '|' + to, c = window._crDjt[key];
  if(c && (c.loading || Date.now() - c.at < 60000)) return c;
  const entry = window._crDjt[key] = {loading: true, at: Date.now(), rows: c && c.rows, error: ''};
  const chunks = [];
  for(let s = from; s <= to; s = crAddDays(s, 7)){ const e = crAddDays(s, 6) > to ? to : crAddDays(s, 6); chunks.push([s, e]); }
  Promise.all(chunks.map(([s, e])=>fetch('/api/djt/rows?user=' + encodeURIComponent(userId) + '&from=' + s + '&to=' + e, {headers: apiHeaders()})
    .then(r=>r.json().then(j=>{ if(!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j.rows || {}; }))))
    .then(parts=>{
      const merged = {};
      parts.forEach(p=>Object.keys(p).forEach(k=>{
        const have = merged[k] = merged[k] || [], ids = new Set(have.map(r=>r && String(r.id)));
        (p[k] || []).forEach(r=>{ if(r && !ids.has(String(r.id))){ ids.add(String(r.id)); have.push(r); } });
      }));
      Object.assign(entry, {rows: merged, loading: false, done: true, at: Date.now()});
    })
    .catch(e=>Object.assign(entry, {loading: false, done: true, error: String(e.message || e), at: Date.now()}))
    .then(()=>{ if(document.getElementById('crWrap')) crRedraw(); });
  return entry;
}
function crBuildDjt(st){
  const uid = st.f.person;
  const got = crDjtFetch(uid, st.from, st.to);
  if(got.loading && !got.rows) return {loading: 'Reading ' + crName(uid) + '\'s DJT…'};
  if(got.error) return {error: 'The DJT for ' + crName(uid) + ' could not be read: ' + got.error};
  const head = ['Date', 'Source', 'Job', 'Detail', 'Time', 'Status'], kinds = ['date', '', '', '', '', ''];
  const rows = [], reflections = [];
  let done = 0, open = 0, cancelled = 0;
  const bySource = new Map();
  const collect = ()=>{
    for(let d = st.from; d <= st.to; d = crAddDays(d, 1)){
      let work = [];
      try { work = typeof djtWork === 'function' ? djtWork(d, uid) : []; } catch(e){ work = []; }
      work.forEach(w=>{
        rows.push([d, w.source || '', w.title || '', w.detail || '', w.time || '', w.cancelled ? 'Cancelled' : w.done ? 'Done' : (w.status || 'Open')]);
        if(w.cancelled) cancelled++; else if(w.done) done++; else open++;
        const g = bySource.get(w.source || '—') || {label: w.source || '—', n: 0, amt: 0}; g.n++; bySource.set(g.label, g);
      });
      const e = typeof djtEntryFor === 'function' ? djtEntryFor(d, uid) : null;
      if(e && (e.learning || e.breakdown || e.breakthrough)) reflections.push({d, e});
    }
  };
  if(got.rows && typeof djtOverlay === 'function') djtOverlay(got.rows, collect); else collect();
  return {head, kinds, rows,
    cards: [{label:'Jobs on the DJT', value: String(rows.length)}, {label:'Done', value: String(done)}, {label:'Still open', value: String(open)},
      {label:'Cancelled', value: String(cancelled)}, {label:'Days with a reflection', value: String(reflections.length)}],
    groups: [{title:'By source', list: Array.from(bySource.values()).sort((a, b)=>b.n - a.n)}],
    extra: reflections.length ? `<div class="section-title">Reflections — learning, breakdown, breakthrough</div>
      <div class="res-tbl-wrap"><table class="res-tbl cr-tbl"><thead><tr><th>Date</th><th>Learning</th><th>Breakdown</th><th>Breakthrough</th></tr></thead><tbody>
      ${reflections.map(x=>`<tr><td>${esc(crFmt(x.d))}</td><td>${esc(x.e.learning || '')}</td><td>${esc(x.e.breakdown || '')}</td><td>${esc(x.e.breakthrough || '')}</td></tr>`).join('')}
      </tbody></table></div>` : '',
    csvExtra: reflections.map(x=>[x.d, 'Reflection', 'Learning: ' + (x.e.learning || ''), 'Breakdown: ' + (x.e.breakdown || '') + ' · Breakthrough: ' + (x.e.breakthrough || ''), '', ''])};
}

/* ---- Attendance: each day of the range, for each person ---------------- */
function crHhmm(iso){ if(!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : crPad(d.getHours()) + ':' + crPad(d.getMinutes()); }
function crBuildAttendance(st){
  const people = st.f.person ? crPeople().filter(p=>p.id === st.f.person) : crPeople();
  const head = ['Date', 'Team member', 'First in', 'Last out', 'Hours worked', 'Status'], kinds = ['date', '', '', '', '', ''];
  const rows = [], byStatus = new Map();
  let minutes = 0, present = 0;
  for(let d = st.from; d <= st.to; d = crAddDays(d, 1)){
    people.forEach(p=>{
      const rec = typeof hrAttendanceOf === 'function' ? hrAttendanceOf(p.id, d) : null;
      let status = {label: rec ? 'Recorded' : '—', code: ''};
      try { if(typeof hrDayStatus === 'function') status = hrDayStatus(p.id, d, rec); } catch(e){}
      const ss = rec && Array.isArray(rec.sessions) ? rec.sessions.filter(s=>s && s.in) : [];
      const first = ss.length ? ss.map(s=>s.in).sort()[0] : '';
      const outs = ss.map(s=>s.out).filter(Boolean).sort();
      let m = 0; try { m = rec && typeof hrWorkedMinutes === 'function' ? hrWorkedMinutes(rec) : 0; } catch(e){}
      minutes += m; if(m > 0) present++;
      rows.push([d, p.name, crHhmm(first), crHhmm(outs[outs.length - 1]), m ? Math.floor(m / 60) + 'h ' + crPad(m % 60) + 'm' : '', status.label]);
      const g = byStatus.get(status.label) || {label: status.label, n: 0, amt: 0}; g.n++; byStatus.set(status.label, g);
    });
  }
  return {head, kinds, rows,
    cards: [{label:'Person-days', value: String(rows.length)}, {label:'Days worked', value: String(present)},
      {label:'Hours worked', value: Math.floor(minutes / 60) + 'h ' + crPad(minutes % 60) + 'm'},
      {label:'Average a worked day', value: present ? (minutes / present / 60).toFixed(1) + ' h' : '—'}],
    groups: [{title:'By status', list: Array.from(byStatus.values()).sort((a, b)=>b.n - a.n)}]};
}

/* ---- drawing the report --------------------------------------------- */
function crCell(v, kind){ return kind === 'money' ? esc(crMoney(v)) : kind === 'date' ? esc(crFmt(v)) : esc(String(v)); }
function crReportHtml(cat, st){
  let r;
  try { r = crBuild(cat, st); } catch(e){ return `<div class="res-error">The report could not be drawn: ${esc(e.message || e)}</div>`; }
  if(r.loading) return `<div class="cr-wait">${esc(r.loading)}</div>`;
  if(r.error) return `<div class="res-error">${esc(r.error)}</div>`;
  const parts = [cat.label.split(' ·')[0] + ' report'];
  if(st.f.person) parts.push(crName(st.f.person));
  const title = parts.join(' — ') + ' · ' + crFmt(st.from) + ' to ' + crFmt(st.to);
  const shown = r.rows.slice(0, CR_MAX_ROWS_SHOWN);
  const chosen = Object.keys(st.f).filter(k=>k !== 'person' && st.f[k]).map(k=>{ const f = (cat.filters || []).find(x=>x[0] === k); return (k === 'branch' ? 'Branch' : f ? f[1] : k) + ': ' + st.f[k]; });
  return `
    <div class="cr-rep-head">
      <div><h3 style="margin:0">${cat.icon} ${esc(title)}</h3>
        ${chosen.length ? `<div class="small-note" style="margin:2px 0 0">${esc(chosen.join(' · '))}</div>` : ''}</div>
      <div class="row" style="gap:8px">
        <button class="btn sm" onclick="crDownloadCsv()" ${r.rows.length ? '' : 'disabled'}>⬇️ Download CSV</button>
        <button class="btn sm ghost" onclick="window.print()">🖨 Print / PDF</button>
      </div>
    </div>
    <div class="res-cards">${(r.cards || []).map(c=>`<div class="res-card"><div class="res-card-l">${esc(c.label)}</div><div class="res-card-v">${esc(c.value)}</div></div>`).join('')}</div>
    ${r.rows.length ? `${(r.groups || []).filter(g=>g.list.length > 1 || (g.list[0] && g.list[0].label !== '(blank)')).length ? `<div class="cr-groups">${(r.groups || []).map(g=>!g.list.length ? '' : `<div class="cr-group">
        <div class="res-section-t">${esc(g.title)}</div>
        ${g.list.slice(0, 12).map(x=>`<div class="res-kv"><span>${esc(x.label)}</span><b>${x.n}${cat.amount ? ' · ' + esc(crMoney(x.amt)) : ''}</b></div>`).join('')}
        ${g.list.length > 12 ? `<div class="small-note">and ${g.list.length - 12} more</div>` : ''}</div>`).join('')}</div>` : ''}
      <div class="section-title">${r.rows.length} row${r.rows.length === 1 ? '' : 's'}${r.rows.length > CR_MAX_ROWS_SHOWN ? ' — the first ' + CR_MAX_ROWS_SHOWN + ' shown; Download CSV has all of them' : ''}</div>
      <div class="res-tbl-wrap" style="max-height:560px"><table class="res-tbl cr-tbl"><thead><tr>${r.head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead>
        <tbody>${shown.map(row=>`<tr>${row.map((v, i)=>`<td>${crCell(v, r.kinds[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
      : `<div class="cr-wait">Nothing matches these choices between ${esc(crFmt(st.from))} and ${esc(crFmt(st.to))}.</div>`}
    ${r.extra || ''}`;
}
function crDownloadCsv(){
  const st = crState(), cat = crCat(st.cat);
  if(!cat || crMissing(cat, st)) return;
  const r = crBuild(cat, st);
  if(!r || !r.rows) return;
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [r.head.map(q).join(',')].concat(r.rows.concat(r.csvExtra || []).map(row=>row.map((v, i)=>q(r.kinds[i] === 'money' ? Math.round(Number(v) || 0) : v)).join(',')));
  const name = ['Custom-Report', cat.id, st.f.person ? crName(st.f.person) : '', st.from, st.to].filter(Boolean).join('-').replace(/[^A-Za-z0-9.-]+/g, '-') + '.csv';
  if(typeof exportDownload === 'function') exportDownload(name, lines.join('\r\n'));
  if(typeof logAudit === 'function') logAudit('Reports', 'customReport', 'Custom report downloaded', [{field: 'Report', oldValue: '', newValue: cat.label + ' · ' + st.from + ' to ' + st.to}]);
}

/* ---- styles --------------------------------------------------------- */
(function(){
  if(typeof document === 'undefined' || document.getElementById('crStyles')) return;
  const s = document.createElement('style'); s.id = 'crStyles';
  s.textContent = `
  .cr-steps{display:grid;gap:12px}
  .cr-step{border:1px solid var(--border, #EEE8E2);border-radius:12px;padding:12px 14px;background:var(--card, #fff)}
  .cr-step-h{font-weight:700;display:flex;align-items:center;gap:8px;margin-bottom:8px}
  .cr-num{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:var(--primary, #164B5E);color:#fff;font-size:12px}
  .cr-cats{display:flex;flex-wrap:wrap;gap:8px}
  .cr-cat{border:1px solid var(--border, #EEE8E2);background:var(--card, #fff);color:inherit;border-radius:20px;padding:7px 14px;cursor:pointer;font:inherit;font-size:13.5px}
  .cr-cat:hover{border-color:var(--primary, #164B5E)}
  .cr-cat.on{background:var(--primary, #164B5E);border-color:var(--primary, #164B5E);color:#fff}
  .cr-frow{display:flex;flex-wrap:wrap;gap:10px}
  .cr-f{min-width:180px;flex:1 1 180px;max-width:280px;margin:0}
  .cr-ranges{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
  .cr-out{margin-top:14px}
  .cr-wait{padding:18px;border:1px dashed var(--border, #EEE8E2);border-radius:12px;text-align:center;color:var(--muted, #5F6B7A)}
  .cr-rep-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:10px}
  .cr-groups{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin:12px 0}
  .cr-group{border:1px solid var(--border, #EEE8E2);border-radius:10px;padding:8px 10px}
  .cr-tbl td{white-space:normal;max-width:320px}
  @media print{.cr-steps,.cr-rep-head .row{display:none!important}.res-tbl-wrap{max-height:none!important;overflow:visible!important}}`;
  document.head.appendChild(s);
})();
