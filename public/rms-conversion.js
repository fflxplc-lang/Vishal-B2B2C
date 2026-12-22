/* =====================================================================
   CMS → RMS CONVERSION PENDING REPORT (Analytics, 14-12-2026)

   Which clients have not yet been converted from CMS to RMS, counted by
   branch, by client category, and by both, with a total. Every count
   opens the clients behind it.

   Pending means: a live client (not deleted) whose CMS stage is anything
   but "Converted to RMS". Clients on the insurance-only route (the
   "Insurance — …" stages) are left out: that journey never goes to RMS.

   The clients are the ones the Analytics page already counts —
   analyticsRecords('clients'): the viewer's own record scope (own / team /
   branch / all), Audit Mode when it is on, and one investor once. Nothing
   here writes to a record.
   ===================================================================== */

const RC_NO_BRANCH = 'No branch';
const RC_NO_CAT = 'Not set';
const RC_AGES = [
  ['0-30', '0–30 days', d=>d <= 30],
  ['31-90', '31–90 days', d=>d > 30 && d <= 90],
  ['91-180', '91–180 days', d=>d > 90 && d <= 180],
  ['181+', 'Over 180 days', d=>d > 180],
  ['90+', 'over 90 days', d=>d > 90],
];

function rcState(){
  window._rcF = window._rcF || {branch: '', cat: '', stage: '', rm: '', age: '', rms: '', from: '', to: '', q: ''};
  return window._rcF;
}
function rcIsInsuranceRoute(stateId){ return /^ins(urance)?[A-Z]/.test(String(stateId || '')); }
function rcBranch(c){ return String(c.branch || '').trim() || RC_NO_BRANCH; }
function rcCategory(c){
  const v = String(c.clientCategory || '').trim();
  if(!v) return RC_NO_CAT;
  return (typeof cfgCanon === 'function' && cfgCanon('arc.categories', v)) || v;
}
/* Days since the client came in: onboarding date, else the day the record was made. */
function rcSince(c){ return String(c.dateOfOnboarding || c.createdAt || '').slice(0, 10); }
function rcDays(c){
  const s = rcSince(c); if(!s) return null;
  const d = new Date(s + 'T12:00:00'); if(isNaN(d)) return null;
  const now = new Date(); now.setHours(12, 0, 0, 0);
  return Math.max(0, Math.round((now - d) / 86400000));
}
/* The clients with a live review in RMS, once per draw — asking rmsOpenReviewsOf() per client read every
   review once for each client, which is what made the Analytics page slow on a full book (14-12-2026). */
function rcReviewIndex(){
  const set = new Set();
  (DB.reviews || []).forEach(r=>{ if(r && !r.deletedAt && !r.mergedInto && r.clientId) set.add(r.clientId); });
  return set;
}
/* ONE INVESTOR, SEVERAL RECORDS (19-12-2026). Reported: SATISH Kumar converted to RMS (and in RMS), yet listed
   here at "Client Created (from LMS)", Category Charlie, with a client ID that was not the converted record's.
   The report counts an investor once (analyticsRecords → riaConsolidate), and the merged entry fills each field
   from the newest record that has it — here a second record of the same person still at Client Created — while
   its name opens the main record, which is converted. An investor is pending only while NONE of their records
   is converted; the stage, category and ID shown are those of one real record (the main one), not a mixture. */
function rcRecordsOf(c){ return Array.isArray(c && c._rows) && c._rows.length ? c._rows : [c]; }
function rcShownRecord(c){ const rs = rcRecordsOf(c); return rs.find(r=>r.id === c.id) || rs[0]; }
function rcRow(c, revs){
  const own = rcShownRecord(c);
  const st = stateOf('CMS', own);
  const ids = rcRecordsOf(c).map(r=>r.id);
  const inRms = revs ? ids.some(id=>revs.has(id)) : (typeof cmsInRmsNotConverted === 'function' && cmsInRmsNotConverted(own));
  c = Object.assign({}, c, {clientCategory: own.clientCategory, dateOfOnboarding: own.dateOfOnboarding, rmName: own.rmName || c.rmName,
    uccNo: own.uccNo, branch: own.branch || c.branch});
  return {c, id: c.id, name: c.cmsName || c.name || '—', code: typeof clientCode === 'function' ? clientCode(c) : c.id,
    branch: rcBranch(c), cat: rcCategory(c), stage: st, stageLabel: stateLabel('CMS', st),
    rm: c.rmName ? teamName(c.rmName) : '', rmId: c.rmName || '', since: rcSince(c), days: rcDays(c),
    inRms: !!inRms, mobile: c.mobile || '', pan: c.pan || ''};
}
/* Every pending client the viewer may see, before the filters. */
function rcPendingAll(){
  if(typeof can === 'function' && !can('CMS', 'view')) return [];
  const list = (typeof analyticsRecords === 'function' ? analyticsRecords('clients') : null) || [];
  const revs = rcReviewIndex();
  return list.filter(c=>c && !c.deletedAt).filter(c=>{
    const live = rcRecordsOf(c).filter(r=>r && !r.deletedAt);
    if(live.some(r=>stateOf('CMS', r) === 'convertedToRMS')) return false;   // converted on any of their records
    const st = stateOf('CMS', rcShownRecord(c));
    return !rcIsInsuranceRoute(st);
  }).map(c=>rcRow(c, revs));
}
function rcFiltered(all){
  const f = rcState();
  const q = String(f.q || '').trim().toLowerCase();
  const age = RC_AGES.find(a=>a[0] === f.age);
  return (all || rcPendingAll()).filter(r=>
    (!f.branch || r.branch === f.branch) &&
    (!f.cat || r.cat === f.cat) &&
    (!f.stage || r.stage === f.stage) &&
    (!f.rm || r.rmId === f.rm) &&
    (!age || r.days !== null && age[2](r.days)) &&
    (!f.rms || (f.rms === 'yes') === r.inRms) &&
    (!f.from || r.since && r.since >= f.from) &&
    (!f.to || r.since && r.since <= f.to) &&
    (!q || [r.name, r.code, r.id, r.mobile, r.pan, r.rm].some(v=>String(v || '').toLowerCase().indexOf(q) >= 0)));
}
/* Branches and categories in a steady order: most pending first, the blank bucket last. */
function rcKeys(rows, pick, blank){
  const n = {};
  rows.forEach(r=>{ const k = pick(r); n[k] = (n[k] || 0) + 1; });
  return Object.keys(n).sort((a, b)=>(a === blank) - (b === blank) || n[b] - n[a] || a.localeCompare(b));
}
function rcSet(k, v){ rcState()[k] = v; render(); }
function rcClear(){ window._rcF = null; render(); }
function rcActive(){ const f = rcState(); return Object.keys(f).filter(k=>f[k]).length; }

/* counts: {key: n}, counted once. */
function rcCount(rows, pick){ const n = {}; rows.forEach(r=>{ const k = pick(r); n[k] = (n[k] || 0) + 1; }); return n; }
function rcBars(keys, rows, pick, dim, color, onclick, empty){
  const cnt = rcCount(rows, pick);
  const max = Math.max(1, ...keys.map(k=>cnt[k] || 0));
  if(!keys.length) return '<div class="empty" style="padding:24px 0">' + (empty || 'No pending clients') + '</div>';
  return `<table class="rc-bars"><tbody>${keys.map(k=>{
    const n = cnt[k] || 0;
    return `<tr data-rc-${dim}="${esc(k)}" onclick="${esc(onclick ? onclick(k) : `rcDrill(${dim === 'branch' ? `'${jsq(k)}',''` : `'','${jsq(k)}'`})`)}" title="Open the ${n} client(s)">
      <td><div>${esc(k)}</div><div class="rc-bar" style="background:${color};width:${Math.max(3, Math.round(n / max * 100))}%"></div></td>
      <td class="rc-n"><a href="javascript:void(0)" class="cell-link">${n}</a></td></tr>`;
  }).join('')}</tbody></table>`;
}
function jsq(s){ return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }

function rcSection(){
  if(typeof can === 'function' && !can('CMS', 'view')) return '';
  const all = rcPendingAll();
  const rows = rcFiltered(all);
  const f = rcState();
  const branches = rcKeys(rows, r=>r.branch, RC_NO_BRANCH), cats = rcKeys(rows, r=>r.cat, RC_NO_CAT);
  const optB = rcKeys(all, r=>r.branch, RC_NO_BRANCH), optC = rcKeys(all, r=>r.cat, RC_NO_CAT);
  const stages = getBlueprint('CMS').states.filter(s=>s.id !== 'convertedToRMS' && !rcIsInsuranceRoute(s.id));
  const rms = {}; all.forEach(r=>{ if(r.rmId) rms[r.rmId] = r.rm; });
  const ready = rows.filter(r=>r.stage === 'readyForRMS').length;
  const inRms = rows.filter(r=>r.inRms).length;
  const aged = rows.filter(r=>r.days !== null && r.days > 90).length;
  const sel = (id, k, opts, first) => `<select id="${id}" class="branch-team" style="margin-left:0" onchange="rcSet('${k}', this.value)">
    <option value="">${esc(first)}</option>${opts.map(o=>`<option value="${esc(o[0])}" ${f[k] === o[0] ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>`;
  const cell = (b, c, n) => n ? `<a href="javascript:void(0)" class="cell-link" onclick="${esc(`rcDrill('${jsq(b)}','${jsq(c)}')`)}">${n}</a>` : '<span class="rc-zero">0</span>';
  const cnt = {}; rows.forEach(r=>{ [r.branch + '\u0001' + r.cat, r.branch + '\u0001', '\u0001' + r.cat].forEach(k=>{ cnt[k] = (cnt[k] || 0) + 1; }); });
  const count = (b, c) => (!b && !c) ? rows.length : (cnt[(b || '') + '\u0001' + (c || '')] || 0);
  return `<div id="rcPending">
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;flex-wrap:wrap">
      <h3 style="margin:0">CMS → RMS Conversion Pending</h3>
      <span class="row" style="gap:6px">
        <button class="btn sm ghost" onclick="rcDrill('','')">Open all ${rows.length}</button>
        <button class="btn sm ghost" onclick="rcExport()">⬇ Export</button></span></div>
    <div class="small-note" style="margin:2px 0 10px">Clients not yet converted from CMS to RMS, at any CMS stage. Clients on the insurance-only route are left out, because that route does not lead to RMS. Click any count to see the clients behind it.</div>
    <div class="rc-filters">
      ${sel('rcBranch', 'branch', optB.map(b=>[b, b]), 'All branches')}
      ${sel('rcCat', 'cat', optC.map(c=>[c, c]), 'All categories')}
      ${sel('rcStage', 'stage', stages.map(s=>[s.id, s.label]), 'All CMS stages')}
      ${sel('rcRm', 'rm', Object.keys(rms).sort((a, b)=>rms[a].localeCompare(rms[b])).map(k=>[k, rms[k]]), 'All RMs')}
      ${sel('rcAge', 'age', RC_AGES.map(a=>[a[0], 'Pending ' + a[1]]), 'Any time pending')}
      ${sel('rcRms', 'rms', [['yes', 'Already has an RMS review'], ['no', 'No RMS review yet']], 'RMS review: any')}
      <label class="small-note rc-date">Onboarded from <input id="rcFrom" type="date" class="tl-date" value="${esc(f.from)}" onchange="rcSet('from', this.value)"></label>
      <label class="small-note rc-date">to <input id="rcTo" type="date" class="tl-date" value="${esc(f.to)}" onchange="rcSet('to', this.value)"></label>
      <input id="rcQ" class="tl-date" style="min-width:170px" placeholder="Name, client ID, mobile, PAN" value="${esc(f.q)}" onchange="rcSet('q', this.value)">
      ${rcActive() ? `<button class="btn sm ghost" onclick="rcClear()">Clear filters (${rcActive()})</button>` : ''}
    </div>
    <div class="rc-tiles">
      <div class="rc-tile" onclick="rcDrill('','')"><div class="rc-tl">Total Pending</div><div class="rc-tv" id="rcTotal">${rows.length}</div>
        <div class="small-note" style="margin:0">${rcActive() ? 'of ' + all.length + ' pending, with the filters' : 'clients'}</div></div>
      <div class="rc-tile" onclick="rcSet('stage', '${f.stage === 'readyForRMS' ? '' : 'readyForRMS'}')"><div class="rc-tl">Ready to Convert</div><div class="rc-tv">${ready}</div>
        <div class="small-note" style="margin:0">at "Ready to Convert to RMS"</div></div>
      <div class="rc-tile" onclick="rcSet('rms', '${f.rms === 'yes' ? '' : 'yes'}')"><div class="rc-tl">Already in RMS</div><div class="rc-tv">${inRms}</div>
        <div class="small-note" style="margin:0">have a review, not converted in CMS</div></div>
      <div class="rc-tile" onclick="rcSet('age', '${f.age === '90+' ? '' : '90+'}')"><div class="rc-tl">Pending over 90 days</div><div class="rc-tv">${aged}</div>
        <div class="small-note" style="margin:0">since onboarding</div></div>
    </div>
    <div class="rc-grid">
      <div><h4 class="rc-h">Branch-wise Pending</h4>${rcBars(branches, rows, r=>r.branch, 'branch', '#d9822b')}</div>
      <div><h4 class="rc-h">Category-wise Pending</h4>${rcBars(cats, rows, r=>r.cat, 'cat', '#4a90d9')}</div>
    </div>
    <h4 class="rc-h" style="margin-top:14px">Branch + Category Breakdown</h4>
    ${rows.length ? `<div class="table-wrap"><table id="rcMatrix" class="rc-matrix">
      <thead><tr><th>Branch</th>${cats.map(c=>`<th>${esc(c)}</th>`).join('')}<th>Total</th></tr></thead>
      <tbody>${branches.map(b=>`<tr data-rc-row="${esc(b)}"><td><b>${esc(b)}</b></td>${cats.map(c=>`<td data-rc-cat="${esc(c)}">${cell(b, c, count(b, c))}</td>`).join('')}
        <td class="rc-tot">${cell(b, '', count(b, ''))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td><b>Total</b></td>${cats.map(c=>`<td class="rc-tot">${cell('', c, count('', c))}</td>`).join('')}<td class="rc-tot">${cell('', '', rows.length)}</td></tr></tfoot>
    </table></div>` : `<div class="empty">${all.length ? 'No pending clients match these filters.' : 'No clients are pending conversion to RMS.'}</div>`}
  </div>`;
}

/* The clients behind a count, after the filters above. */
function rcDrillRows(branch, cat){
  return rcFiltered().filter(r=>(!branch || r.branch === branch) && (!cat || r.cat === cat))
    .sort((a, b)=>(b.days || 0) - (a.days || 0) || a.name.localeCompare(b.name));
}
function rcDrill(branch, cat){
  window._rcDrill = {branch, cat};
  const rows = rcDrillRows(branch, cat);
  const what = [branch, cat && 'Category ' + cat].filter(Boolean).join(' · ') || 'All branches and categories';
  openModal('Pending CMS → RMS · ' + what, `
    <div class="small-note" style="margin-top:0">${rows.length} client(s)${rcActive() ? ', with the report\'s filters' : ''}. Longest pending first. Click a name to open the client.</div>
    ${rows.length ? `<div class="table-wrap" style="margin-top:8px"><table id="rcDrillTable">
      <thead><tr><th>Client</th><th>Client ID</th><th>Branch</th><th>Category</th><th>RM</th><th>CMS Stage</th><th>Onboarded</th><th>Days Pending</th><th>RMS</th></tr></thead>
      <tbody>${rows.map(r=>`<tr data-rc-client="${esc(r.id)}">
        <td><a href="javascript:void(0)" class="cell-link" onclick="${esc(`closeModal(); navigate('cms','${jsq(r.id)}')`)}"><b>${esc(r.name)}</b></a></td>
        <td>${esc(r.code)}</td><td>${esc(r.branch)}</td><td>${esc(r.cat)}</td><td>${esc(r.rm || '—')}</td>
        <td><span class="badge ${r.stage === 'readyForRMS' ? 'ok' : 'warn'}">${esc(r.stageLabel)}</span></td>
        <td>${r.since ? esc(fmtDate(r.since)) : '—'}</td><td>${r.days === null ? '—' : r.days}</td>
        <td>${r.inRms ? '<span class="badge info" title="Has a review in RMS; not converted in CMS">Review on file</span>' : '—'}</td></tr>`).join('')}</tbody>
    </table></div>` : '<div class="empty">No clients.</div>'}`,
    `<button class="btn ghost" onclick="closeModal()">Close</button>${rows.length ? `<button class="btn" onclick="rcExport(true)">⬇ Export these</button>` : ''}`, {wide: true});
}

function rcExport(drill){
  const d = drill && window._rcDrill;
  const rows = d ? rcDrillRows(d.branch, d.cat) : rcFiltered();
  if(!rows.length){ alert('No data found.'); return; }
  const head = ['Client Name', 'Client ID', 'Mobile', 'PAN', 'Branch', 'Category', 'RM', 'CMS Stage', 'Onboarded', 'Days Pending', 'Has RMS Review'];
  const body = rows.map(r=>[r.name, r.code, r.mobile, r.pan, r.branch, r.cat, r.rm, r.stageLabel, r.since, r.days === null ? '' : r.days, r.inRms ? 'Yes' : 'No']);
  const sheets = [{name: 'Pending Clients', rows: [head].concat(body)}];
  if(!d){
    const branches = rcKeys(rows, r=>r.branch, RC_NO_BRANCH), cats = rcKeys(rows, r=>r.cat, RC_NO_CAT);
    const n = (b, c) => rows.filter(r=>(!b || r.branch === b) && (!c || r.cat === c)).length;
    sheets.unshift({name: 'Branch x Category', rows: [['Branch'].concat(cats, ['Total'])]
      .concat(branches.map(b=>[b].concat(cats.map(c=>n(b, c)), [n(b, '')])))
      .concat([['Total'].concat(cats.map(c=>n('', c)), [rows.length])])});
    const f = rcState();
    const used = Object.keys(f).filter(k=>f[k]).map(k=>[k, f[k]]);
    if(used.length) sheets.push({name: 'Filters', rows: [['Filter', 'Value']].concat(used)});
  }
  const name = 'CMS_RMS_Conversion_Pending_' + new Date().toISOString().slice(0, 10) + '.xlsx';
  if(typeof downloadXlsx === 'function') downloadXlsx(sheets, name);
  else exportDownload(name.replace(/xlsx$/, 'csv'), sheets.map(s=>s.rows.map(r=>r.map(v=>'"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\r\n')).join('\r\n\r\n'));
  if(typeof logAudit === 'function') logAudit('Analytics', 'rms-conversion', 'Report Exported',
    [{field: 'CMS → RMS Conversion Pending', oldValue: '', newValue: rows.length + ' client(s)'}]);
}

/* =====================================================================
   COMPLETED — who converted how many clients to RMS, day by day (14-12-2026)

   A conversion is dated the day the client's stage history says they
   reached "Converted to RMS" (cmsConvertedAt: the day they came in for a
   client marked converted because they were already in RMS), the same date
   the RMS page's conversion tracker counts by. "Converted by" is the person
   on that history entry; a conversion made by BOSS itself or by an import
   is shown as "System / import".
   ===================================================================== */
const RC_SYSTEM = 'System / import';
const RC_GROUPS = [['by', 'Converted by'], ['rm', 'Client\'s RM'], ['branch', 'Branch']];
function rcToday(){ const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function rcShift(day, n){ const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
function rcDoneState(){
  if(!window._rcD){ const t = rcToday(); window._rcD = {from: t.slice(0, 8) + '01', to: t, group: 'by', branch: '', cat: '', rm: '', who: '', q: ''}; }
  return window._rcD;
}
function rcDoneSet(k, v){ rcDoneState()[k] = v; render(); }
function rcDonePeriod(p){
  const s = rcDoneState(), t = rcToday();
  const mon = rcShift(t, -((new Date(t + 'T12:00:00').getDay() + 6) % 7));
  const r = {today: [t, t], yesterday: [rcShift(t, -1), rcShift(t, -1)], week: [mon, t], month: [t.slice(0, 8) + '01', t], d30: [rcShift(t, -29), t]}[p];
  if(r){ s.from = r[0]; s.to = r[1]; render(); }
}
function rcDoneClear(){ const g = rcDoneState().group; window._rcD = null; rcDoneState().group = g; render(); }
function rcWhoName(id){
  if(!id || id === (typeof SYSTEM_BY !== 'undefined' ? SYSTEM_BY : 'system')) return RC_SYSTEM;
  const m = (DB.team || []).find(x=>x && x.id === id);
  return m ? m.name : String(id);
}
/* Every client the viewer may see who has been converted, with the day. Those converted with no date on
   record are counted apart: they cannot be placed on a day. */
function rcDoneAll(){
  if(typeof can === 'function' && !can('CMS', 'view')) return {rows: [], undated: 0};
  const list = (typeof analyticsRecords === 'function' ? analyticsRecords('clients') : null) || [];
  const rows = []; let undated = 0;
  list.forEach(c=>{
    if(!c || c.deletedAt || stateOf('CMS', c) !== 'convertedToRMS') return;
    const at = cmsConvertedAt(c);
    if(!at){ undated++; return; }
    const h = (c.blueprintHistory || []).filter(e=>e && e.state === 'convertedToRMS' && String(e.effectiveAt || e.at) === at)[0] || {};
    const since = rcSince(c), day = at.slice(0, 10);
    const took = since ? Math.round((new Date(day + 'T12:00:00') - new Date(since + 'T12:00:00')) / 86400000) : null;
    rows.push({c, id: c.id, name: c.cmsName || c.name || '—', code: typeof clientCode === 'function' ? clientCode(c) : c.id,
      branch: rcBranch(c), cat: rcCategory(c), rm: c.rmName ? teamName(c.rmName) : '', rmId: c.rmName || '',
      byId: h.by || '', by: rcWhoName(h.by), at, day, since, took: took === null || isNaN(took) ? null : Math.max(0, took),
      mobile: c.mobile || '', pan: c.pan || ''});
  });
  return {rows, undated};
}
/* Every filter but the dates: the tiles count today / week / month inside these. */
function rcDoneMatch(r, skipDates){
  const s = rcDoneState(), q = String(s.q || '').trim().toLowerCase();
  return (skipDates || ((!s.from || r.day >= s.from) && (!s.to || r.day <= s.to))) &&
    (!s.branch || r.branch === s.branch) && (!s.cat || r.cat === s.cat) && (!s.rm || r.rmId === s.rm) &&
    (!s.who || (r.byId || RC_SYSTEM) === s.who || r.by === s.who) &&
    (!q || [r.name, r.code, r.id, r.mobile, r.pan, r.rm, r.by].some(v=>String(v || '').toLowerCase().indexOf(q) >= 0));
}
function rcDoneKey(r){ const g = rcDoneState().group; return g === 'rm' ? (r.rm || 'No RM') : g === 'branch' ? r.branch : r.by; }
function rcDoneActive(){ const s = rcDoneState(), t = rcToday(); return ['branch', 'cat', 'rm', 'who', 'q'].filter(k=>s[k]).length + ((s.from !== t.slice(0, 8) + '01' || s.to !== t) ? 1 : 0); }

function rcDoneSection(){
  const s = rcDoneState();
  const all = rcDoneAll();
  const base = all.rows.filter(r=>rcDoneMatch(r, true));
  const rows = base.filter(r=>(!s.from || r.day >= s.from) && (!s.to || r.day <= s.to));
  const t = rcToday(), mon = rcShift(t, -((new Date(t + 'T12:00:00').getDay() + 6) % 7));
  const nIn = (a, b) => base.filter(r=>r.day >= a && r.day <= b).length;
  const groupLabel = (RC_GROUPS.find(g=>g[0] === s.group) || RC_GROUPS[0])[1];
  const members = rcKeys(rows, rcDoneKey, RC_SYSTEM);
  /* Every day of the period, a day with none included, so a quiet day shows as a quiet day; past three
     months only the days that had conversions. */
  let days = [];
  if(s.from && s.to && s.from <= s.to){
    for(let d = s.to, i = 0; d >= s.from && i < 93; d = rcShift(d, -1), i++) days.push(d);
    if(days[days.length - 1] > s.from) days = null;
  } else days = null;
  if(!days) days = Object.keys(rcCount(rows, r=>r.day)).sort().reverse();
  const cnt = {}; rows.forEach(r=>{ const m = rcDoneKey(r); [r.day + '\u0001' + m, r.day + '\u0001', '\u0001' + m].forEach(k=>{ cnt[k] = (cnt[k] || 0) + 1; }); });
  const n = (d, m) => (!d && !m) ? rows.length : (cnt[(d || '') + '\u0001' + (m || '')] || 0);
  const cell = (d, m, v) => v ? `<a href="javascript:void(0)" class="cell-link" onclick="${esc(`rcDoneDrill('${jsq(d)}','${jsq(m)}')`)}">${v}</a>` : '<span class="rc-zero">0</span>';
  const opts = (pick, blank) => rcKeys(all.rows, pick, blank).map(k=>[k, k]);
  const rmOpts = {}; all.rows.forEach(r=>{ if(r.rmId) rmOpts[r.rmId] = r.rm; });
  const whoOpts = {}; all.rows.forEach(r=>{ whoOpts[r.byId || RC_SYSTEM] = r.by; });
  const sel = (id, k, list, first) => `<select id="${id}" class="branch-team" style="margin-left:0" onchange="rcDoneSet('${k}', this.value)">
    ${first === null ? '' : `<option value="">${esc(first)}</option>`}${list.map(o=>`<option value="${esc(o[0])}" ${s[k] === o[0] ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>`;
  const byName = o => Object.keys(o).sort((a, b)=>String(o[a]).localeCompare(String(o[b]))).map(k=>[k, o[k]]);
  const tile = (label, v, note, p) => `<div class="rc-tile" onclick="rcDonePeriod('${p}')"><div class="rc-tl">${label}</div><div class="rc-tv">${v}</div><div class="small-note" style="margin:0">${note}</div></div>`;
  return `<div id="rcDone">
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;flex-wrap:wrap">
      <h3 style="margin:0">CMS → RMS Conversions Completed</h3>
      <span class="row" style="gap:6px">
        <button class="btn sm ghost" onclick="rcDoneDrill('','')">Open all ${rows.length}</button>
        <button class="btn sm ghost" onclick="rcDoneExport()">⬇ Export</button></span></div>
    <div class="small-note" style="margin:2px 0 10px">Clients converted from CMS to RMS, dated the day their stage history reached "Converted to RMS" — the date the RMS page's conversion tracker uses. Click any count to see the clients behind it.</div>
    <div class="rc-filters">
      <label class="small-note rc-date">From <input id="rcdFrom" type="date" class="tl-date" value="${esc(s.from)}" onchange="rcDoneSet('from', this.value)"></label>
      <label class="small-note rc-date">to <input id="rcdTo" type="date" class="tl-date" value="${esc(s.to)}" onchange="rcDoneSet('to', this.value)"></label>
      <span class="row rc-periods" style="gap:4px">${[['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['d30', 'Last 30 days']].map(p=>`<button class="btn sm ghost" onclick="rcDonePeriod('${p[0]}')">${p[1]}</button>`).join('')}</span>
    </div>
    <div class="rc-filters">
      <label class="small-note rc-date">Team-wise by ${sel('rcdGroup', 'group', RC_GROUPS, null)}</label>
      ${sel('rcdWho', 'who', byName(whoOpts), 'Anyone who converted')}
      ${sel('rcdRm', 'rm', byName(rmOpts), 'All RMs')}
      ${sel('rcdBranch', 'branch', opts(r=>r.branch, RC_NO_BRANCH), 'All branches')}
      ${sel('rcdCat', 'cat', opts(r=>r.cat, RC_NO_CAT), 'All categories')}
      <input id="rcdQ" class="tl-date" style="min-width:170px" placeholder="Name, client ID, mobile, PAN" value="${esc(s.q)}" onchange="rcDoneSet('q', this.value)">
      ${rcDoneActive() ? `<button class="btn sm ghost" onclick="rcDoneClear()">Reset filters</button>` : ''}
    </div>
    <div class="rc-tiles">
      <div class="rc-tile" onclick="rcDoneDrill('','')"><div class="rc-tl">Converted in period</div><div class="rc-tv" id="rcdTotal">${rows.length}</div>
        <div class="small-note" style="margin:0">${esc(s.from ? fmtDate(s.from) : 'start')} – ${esc(s.to ? fmtDate(s.to) : 'today')}</div></div>
      ${tile('Today', nIn(t, t), 'converted today', 'today')}
      ${tile('This week', nIn(mon, t), 'Monday to today', 'week')}
      ${tile('This month', nIn(t.slice(0, 8) + '01', t), 'month to date', 'month')}
    </div>
    ${all.undated ? `<div class="small-note" style="margin:-6px 0 10px">${all.undated} client(s) are at "Converted to RMS" with no conversion date on record, so they are not on any day here.</div>` : ''}
    <h4 class="rc-h">Team-wise Completed · ${esc(groupLabel)}</h4>
    <div style="max-width:720px">${rcBars(members, rows, rcDoneKey, 'who', '#2e9d6a', k=>`rcDoneDrill('','${jsq(k)}')`, 'No conversions in this period')}</div>
    <h4 class="rc-h" style="margin-top:14px">Daily Report · ${esc(groupLabel)}</h4>
    ${rows.length ? `<div class="table-wrap"><table id="rcDaily" class="rc-matrix">
      <thead><tr><th>Date</th>${members.map(m=>`<th>${esc(m)}</th>`).join('')}<th>Total</th></tr></thead>
      <tbody>${days.map(d=>`<tr data-rc-day="${esc(d)}"><td><b>${esc(fmtDate(d))}</b></td>${members.map(m=>`<td data-rc-who="${esc(m)}">${cell(d, m, n(d, m))}</td>`).join('')}
        <td class="rc-tot">${cell(d, '', n(d, ''))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td><b>Total</b></td>${members.map(m=>`<td class="rc-tot" data-rc-who="${esc(m)}">${cell('', m, n('', m))}</td>`).join('')}<td class="rc-tot">${cell('', '', rows.length)}</td></tr></tfoot>
    </table></div>` : `<div class="empty">No clients were converted to RMS in this period${rcDoneActive() > 1 ? ' with these filters' : ''}.</div>`}
  </div>`;
}
function rcDoneDrillRows(day, who){
  const s = rcDoneState();
  return rcDoneAll().rows.filter(r=>rcDoneMatch(r)).filter(r=>(!day || r.day === day) && (!who || rcDoneKey(r) === who))
    .sort((a, b)=>b.at.localeCompare(a.at));
}
function rcDoneDrill(day, who){
  window._rcDoneDrill = {day, who};
  const rows = rcDoneDrillRows(day, who);
  const g = (RC_GROUPS.find(x=>x[0] === rcDoneState().group) || RC_GROUPS[0])[1];
  const what = [day && fmtDate(day), who && g + ': ' + who].filter(Boolean).join(' · ') || 'The whole period';
  openModal('Converted to RMS · ' + what, `
    <div class="small-note" style="margin-top:0">${rows.length} client(s), latest first. Click a name to open the client.</div>
    ${rows.length ? `<div class="table-wrap" style="margin-top:8px"><table id="rcDoneTable">
      <thead><tr><th>Client</th><th>Client ID</th><th>Branch</th><th>Category</th><th>RM</th><th>Converted by</th><th>Converted on</th><th>Onboarded</th><th>Days to convert</th></tr></thead>
      <tbody>${rows.map(r=>`<tr data-rc-client="${esc(r.id)}">
        <td><a href="javascript:void(0)" class="cell-link" onclick="${esc(`closeModal(); navigate('cms','${jsq(r.id)}')`)}"><b>${esc(r.name)}</b></a></td>
        <td>${esc(r.code)}</td><td>${esc(r.branch)}</td><td>${esc(r.cat)}</td><td>${esc(r.rm || '—')}</td><td>${esc(r.by)}</td>
        <td>${esc(fmtDate(r.day))}${/T\d/.test(r.at) ? ` <span class="small-note" style="margin:0">${esc(new Date(r.at).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}))}</span>` : ''}</td>
        <td>${r.since ? esc(fmtDate(r.since)) : '—'}</td><td>${r.took === null ? '—' : r.took}</td></tr>`).join('')}</tbody>
    </table></div>` : '<div class="empty">No clients.</div>'}`,
    `<button class="btn ghost" onclick="closeModal()">Close</button>${rows.length ? `<button class="btn" onclick="rcDoneExport(true)">⬇ Export these</button>` : ''}`, {wide: true});
}
function rcDoneExport(drill){
  const d = drill && window._rcDoneDrill;
  const rows = d ? rcDoneDrillRows(d.day, d.who) : rcDoneAll().rows.filter(r=>rcDoneMatch(r)).sort((a, b)=>b.at.localeCompare(a.at));
  if(!rows.length){ alert('No data found.'); return; }
  const s = rcDoneState(), g = (RC_GROUPS.find(x=>x[0] === s.group) || RC_GROUPS[0])[1];
  const sheets = [{name: 'Converted Clients', rows: [['Client Name', 'Client ID', 'Mobile', 'PAN', 'Branch', 'Category', 'RM', 'Converted by', 'Converted on', 'Onboarded', 'Days to convert']]
    .concat(rows.map(r=>[r.name, r.code, r.mobile, r.pan, r.branch, r.cat, r.rm, r.by, r.day, r.since, r.took === null ? '' : r.took]))}];
  if(!d){
    const members = rcKeys(rows, rcDoneKey, RC_SYSTEM), days = Object.keys(rcCount(rows, r=>r.day)).sort().reverse();
    const n = (day, m) => rows.filter(r=>(!day || r.day === day) && (!m || rcDoneKey(r) === m)).length;
    sheets.unshift({name: 'Daily Report', rows: [['Date (' + g + ')'].concat(members, ['Total'])]
      .concat(days.map(day=>[day].concat(members.map(m=>n(day, m)), [n(day, '')])))
      .concat([['Total'].concat(members.map(m=>n('', m)), [rows.length])])});
    sheets.push({name: 'Filters', rows: [['Filter', 'Value'], ['From', s.from], ['To', s.to], ['Team-wise by', g]]
      .concat(['who', 'rm', 'branch', 'cat', 'q'].filter(k=>s[k]).map(k=>[k, s[k]]))});
  }
  const name = 'CMS_RMS_Conversions_Completed_' + rcToday() + '.xlsx';
  if(typeof downloadXlsx === 'function') downloadXlsx(sheets, name);
  if(typeof logAudit === 'function') logAudit('Analytics', 'rms-conversion', 'Report Exported',
    [{field: 'CMS → RMS Conversions Completed', oldValue: '', newValue: rows.length + ' client(s)'}]);
}

/* The view on the Analytics page: Pending | Completed. Drawn only while it is the view picked, so the
   rest of Analytics does not pay for it. */
function rcSetTab(t){ window._rcTab = t; render(); }
function rcView(){
  if(typeof can === 'function' && !can('CMS', 'view')) return '';
  const tab = window._rcTab === 'done' ? 'done' : 'pending';
  return `<div id="anConv" class="card" style="margin:0;padding:14px 16px">
    <div class="ca-viewtabs rc-tabs" role="tablist" style="margin-bottom:12px">
      <button role="tab" id="rcTabPending" class="btn sm ${tab === 'pending' ? '' : 'ghost'}" aria-selected="${tab === 'pending'}" onclick="rcSetTab('pending')">Pending</button>
      <button role="tab" id="rcTabDone" class="btn sm ${tab === 'done' ? '' : 'ghost'}" aria-selected="${tab === 'done'}" onclick="rcSetTab('done')">Completed</button>
    </div>
    ${tab === 'done' ? rcDoneSection() : rcSection()}
  </div>`;
}
