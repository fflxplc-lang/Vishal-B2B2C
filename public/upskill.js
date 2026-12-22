/* =====================================================================
   UPSKILL — Skill Development › Upskill (07-12-2026, Changes_B2C_07-12 §2 and §3)

   What each person shares at Punch-Out — Learning (mandatory), Breakthrough
   and Breakdown (optional, several entries each; index.html HR_LG_CATS) —
   read back date by date, person by person:

   - Learning, Breakthrough and Breakdown each have a section of their own;
     Employee Journey is one person's whole record, day by day.
   - Who sees what is the server's answer: hrLearning rows reach a person by
     their scope (own / team / branch / all — access.js), so an Admin and a
     manager see their teams and everybody sees their own.
   - Filters: team member, team (a manager and everyone under them), branch,
     a date range, month and year. Export takes what is filtered.

   LEARNING RATING & APPRECIATION POINTS (§3)
   The person rates their own learning when they share it (the growth impact,
   1–5). An Admin, or a member given "Rate Learning (Appreciation)" in their
   account, rates the same share independently (never their own). The two
   are weighed by the firm's factors — config.appreciation, default 30 self :
   70 management, 20 points a star — into a weighted rating and Appreciation
   Points. The server works the same sum out and refuses a rating that does
   not match it (server.js learningReviewGuard), so the points cannot be
   inflated from a page. A rating can be revised; the one it replaces is kept
   in reviewHistory. The Appreciation Report is under Reports › People &
   Learning.
   ===================================================================== */
(function(){
const APPR_DEFAULTS = {selfWeight: 30, mgmtWeight: 70, pointsPerStar: 20};
function apprConfig(){
  const c = (DB.config && DB.config.appreciation) || {};
  const n = (v, d) => (isFinite(Number(v)) && v !== '' && v !== null && Number(v) >= 0 ? Number(v) : d);
  const out = {selfWeight: n(c.selfWeight, APPR_DEFAULTS.selfWeight), mgmtWeight: n(c.mgmtWeight, APPR_DEFAULTS.mgmtWeight),
    pointsPerStar: n(c.pointsPerStar, APPR_DEFAULTS.pointsPerStar)};
  if(!(out.selfWeight + out.mgmtWeight > 0)){ out.selfWeight = APPR_DEFAULTS.selfWeight; out.mgmtWeight = APPR_DEFAULTS.mgmtWeight; }
  return out;
}
/* A share that holds only Break Downs earns nothing (08-12-2026): its points are 0 whatever the rating. */
function apprOf(self, mgmt, w, earns){
  if(earns === false) return {score: 0, points: 0};
  const score = Math.round(((Number(self) || 0) * w.selfWeight + mgmt * w.mgmtWeight) / (w.selfWeight + w.mgmtWeight) * 100) / 100;
  return {score, points: Math.round(score * w.pointsPerStar)};
}
/* May this person rate learning at all — and this share? */
function apprCanRate(r){
  const u = me(); if(!u) return false;
  const may = isAdmin(u) || !!(u.adminFlags && u.adminFlags.rateLearning);
  return may && (!r || r.userId !== u.id);
}
function apprCanSetFactors(){ return typeof canAdmin === 'function' ? canAdmin('manageModuleSettings') : isAdmin(); }

const memberOf = id => (DB.team || []).find(t=>t && t.id === id) || null;
const nameOf = r => (memberOf(r.userId) || {}).name || r.name || r.userId;
const empIdOf = r => r.employeeId || (memberOf(r.userId) || {}).employeeId || '';
const branchOf = r => r.branch || (memberOf(r.userId) || {}).branch || '';

/* ---- filters, shared by Upskill and the Appreciation Report ---- */
function upFilter(key){
  const k = key || '_upf';
  window[k] = window[k] || {person: '', team: '', branch: '', from: '', to: '', month: '', year: '', tab: 'learnings', rated: ''};
  return window[k];
}
function upRows(f){
  let team = null;
  if(f.team){ team = new Set([f.team]); try { managerDescendants(f.team).forEach(x=>team.add(x)); } catch(e){} }
  return hrLearningAll().filter(r=>r && r.userId && r.date
      && (!f.person || r.userId === f.person)
      && (!team || team.has(r.userId))
      && (!f.branch || branchOf(r) === f.branch)
      && (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to)
      && (!f.month || String(r.date).slice(0, 7) === f.month)
      && (!f.year || String(r.date).slice(0, 4) === String(f.year)))
    .sort((a, b)=>String(b.date).localeCompare(String(a.date)) || nameOf(a).localeCompare(nameOf(b)));
}
function upFiltersHtml(f, setter, rows){
  const all = hrLearningAll();
  const people = Array.from(new Set(all.map(r=>r && r.userId).filter(Boolean))).map(id=>({id, n: (memberOf(id) || {}).name || id}))
    .sort((a, b)=>a.n.localeCompare(b.n));
  const managers = (DB.team || []).filter(t=>t && !t.deletedAt && (DB.team || []).some(x=>x && x.parentUserId === t.id))
    .sort((a, b)=>String(a.name).localeCompare(String(b.name)));
  const branches = Array.from(new Set(all.map(r=>r && branchOf(r)).filter(Boolean))).sort();
  const years = Array.from(new Set(all.map(r=>r && String(r.date || '').slice(0, 4)).filter(Boolean))).sort().reverse();
  const sel = (k, label, opts) => `<select data-upf="${k}" onchange="${setter}('${k}', this.value)" title="${esc(label)}"><option value="">${esc(label)}</option>${
    opts.map(o=>`<option value="${esc(o.v)}" ${String(o.v) === String(f[k]) ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}</select>`;
  return `<div class="row up-filters" style="gap:6px;flex-wrap:wrap;align-items:center">
    ${sel('person', 'Every team member', people.map(p=>({v: p.id, t: p.n})))}
    ${sel('team', 'Every team', managers.map(m=>({v: m.id, t: m.name + '’s team'})))}
    ${branches.length > 1 ? sel('branch', 'Every branch', branches.map(b=>({v: b, t: b}))) : ''}
    <input type="date" data-upf="from" value="${esc(f.from)}" onchange="${setter}('from', this.value)" title="From date">
    <input type="date" data-upf="to" value="${esc(f.to)}" onchange="${setter}('to', this.value)" title="To date">
    <input type="month" data-upf="month" value="${esc(f.month)}" onchange="${setter}('month', this.value)" title="Month">
    ${sel('year', 'Every year', years.map(y=>({v: y, t: y})))}
    ${Object.keys(f).some(k=>!['tab'].includes(k) && f[k]) ? `<button class="btn sm ghost" onclick="${setter}('*', '')">Clear</button>` : ''}
    <span class="small-note" style="margin:0">${rows.length} day${rows.length === 1 ? '' : 's'}</span>
  </div>`;
}
window.upSetFilter = function(k, v){
  const f = upFilter();
  if(k === '*'){ Object.keys(f).forEach(x=>{ if(x !== 'tab') f[x] = ''; }); }
  else f[k] = v;
  render();
};

/* ---- the rating, shown on a share ---- */
function reviewCell(r){
  const v = r.review;
  if(!v) return apprCanRate(r) ? `<button class="btn sm" data-rate="${esc(r.id)}" onclick="upRate('${jsq(r.id)}')">★ Rate</button>` : '<span class="small-note" style="margin:0">Not rated yet</span>';
  return `${hrStars(v.rating)} <span class="small-note" style="display:inline;margin:0">by ${esc(teamName(v.by) || v.byName || '')}</span>
    ${apprCanRate(r) ? ` <button class="btn sm ghost" data-rate="${esc(r.id)}" onclick="upRate('${jsq(r.id)}')" title="Revise this rating">✎</button>` : ''}`;
}
window.hrApprReviewNote = function(r){
  const v = r && r.review;
  if(!v) return '';
  return `<div class="small-note up-review-note" style="margin:4px 0 0">Management rating ${hrStars(v.rating, 12)} by ${esc(teamName(v.by) || v.byName || '')} ·
    <b>${esc(String(v.points))}</b> appreciation points${v.note ? ' · “' + esc(v.note) + '”' : ''}</div>`;
};

/* ---- the page ---- */
window.viewUpskill = function(){
  const f = upFilter();
  const rows = upRows(f);
  const u = me();
  const count = k => rows.reduce((n, r)=>n + hrLgList(r, k).length, 0);
  const rated = rows.filter(r=>r.review);
  const avg = (list, fn) => list.length ? (list.reduce((n, r)=>n + (Number(fn(r)) || 0), 0) / list.length).toFixed(1) : '—';
  const points = rated.reduce((n, r)=>n + (Number(r.review.points) || 0), 0);
  const mine = hrLearningAll().filter(r=>r && u && r.userId === u.id);
  const myPoints = mine.reduce((n, r)=>n + (r.review ? Number(r.review.points) || 0 : 0), 0);
  const tabs = [{k:'learnings', t:'📘 Learning'}, {k:'breakthroughs', t:'🏆 Breakthrough'}, {k:'breakdowns', t:'🧩 Breakdown'}, {k:'journey', t:'🧭 Employee Journey'}];
  const tab = tabs.some(t=>t.k === f.tab) ? f.tab : 'learnings';
  const w = apprConfig();
  let body = '';
  if(tab === 'journey') body = journeyHtml(f, rows);
  else body = catTableHtml(tab, rows);
  return `<div class="card up-page" id="upskillPage">
    <div class="between" style="flex-wrap:wrap;gap:10px;margin-bottom:10px">
      <div><div class="section-title" style="margin:0">🚀 Upskill</div>
        <div class="small-note" style="margin:2px 0 0">Every Learning, Breakthrough and Breakdown shared at Punch-Out — date by date, person by person.</div></div>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <span class="badge ok" title="Appreciation points you have earned from rated learning">⭐ My appreciation points: <b id="upMyPoints">${myPoints}</b></span>
        ${apprCanSetFactors() ? `<button class="btn sm" onclick="upFactors()">⚙ Rating factors</button>` : ''}
        <button class="btn sm" onclick="upExport()" ${rows.length ? '' : 'disabled'}>⬇ Export CSV</button>
      </div>
    </div>
    ${upFiltersHtml(f, 'upSetFilter', rows)}
    <div class="grid-kpi" style="margin:12px 0">
      <div class="kpi"><div class="num">${new Set(rows.map(r=>r.userId)).size}</div><div class="lbl">Team members</div></div>
      <div class="kpi"><div class="num">${count('learnings')}</div><div class="lbl">Learnings</div></div>
      <div class="kpi"><div class="num" style="color:var(--ok)">${count('breakthroughs')}</div><div class="lbl">Breakthroughs</div></div>
      <div class="kpi"><div class="num" style="color:var(--warn)">${count('breakdowns')}</div><div class="lbl">Breakdowns</div></div>
      <div class="kpi"><div class="num">${avg(rows, r=>r.impact)}<span style="font-size:13px;opacity:.6"> / 5</span></div><div class="lbl">Average self-rating</div></div>
      <div class="kpi"><div class="num">${avg(rated, r=>r.review.rating)}<span style="font-size:13px;opacity:.6"> / 5</span></div><div class="lbl">Average management rating (${rated.length} rated)</div></div>
      <div class="kpi"><div class="num" style="color:var(--gold-deep)">${points}</div><div class="lbl">Appreciation points</div></div>
    </div>
    <div class="up-tabs" role="tablist">${tabs.map(t=>`<button role="tab" class="up-tab ${t.k === tab ? 'on' : ''}" data-uptab="${t.k}" aria-selected="${t.k === tab}" onclick="upSetFilter('tab','${t.k}')">${t.t}</button>`).join('')}</div>
    ${body}
    <div class="small-note" style="margin-top:10px">Appreciation points = (self-rating × ${w.selfWeight} + management rating × ${w.mgmtWeight}) ÷ ${w.selfWeight + w.mgmtWeight}, × ${w.pointsPerStar} points a star. The full detail is in Reports › People &amp; Learning › Appreciation Report.</div>
  </div>`;
};
function personCell(r){
  return `<b>${esc(nameOf(r))}</b>${empIdOf(r) ? `<div class="small-note" style="margin:0">${esc(empIdOf(r))}${branchOf(r) ? ' · ' + esc(branchOf(r)) : ''}</div>` : ''}`;
}
function catTableHtml(k, rows){
  const c = HR_LG_CATS.find(x=>x.k === k);
  const list = rows.filter(r=>hrLgList(r, k).length);
  if(!list.length) return `<div class="empty" style="margin-top:10px">No ${esc(c.label.toLowerCase())} entries in this view.</div>`;
  const learn = k === 'learnings';
  return `<div class="table-wrap" style="margin-top:10px"><table id="upTable" data-cat="${k}"><thead><tr><th>Date</th><th>Team member</th>${learn ? '<th>Source</th><th>Self-rating</th>' : ''}<th>${c.ic} ${esc(c.label)}</th>${learn ? '<th>Management rating</th><th>Points</th>' : ''}</tr></thead><tbody>
    ${list.slice(0, 500).map(r=>`<tr data-id="${esc(r.id)}"><td style="white-space:nowrap">${esc(fmtDate(r.date))}</td><td>${personCell(r)}</td>
      ${learn ? `<td>${esc(r.source || '—')}</td><td>${hrStars(r.impact)}</td>` : ''}
      <td class="lg-remark"><ul class="up-entries">${Array.isArray(r.entries)
        ? hrLgEntriesOf(r).filter(e=>e.type === c.t).map(e=>`<li>${esc(e.type === 'learning' ? e.text : e.remarks)} ${hrStars(e.impact, 11)}${hrLgEntryDetail(e)}</li>`).join('')
        : hrLgList(r, k).map(x=>`<li>${esc(x)}</li>`).join('')}</ul>${r.editedAt ? hrLearningEditedNote(r) : ''}</td>
      ${learn ? `<td>${reviewCell(r)}</td><td><b>${r.review ? esc(String(r.review.points)) : '—'}</b></td>` : ''}</tr>`).join('')}
  </tbody></table></div>${list.length > 500 ? `<div class="small-note">Showing 500 of ${list.length} — export for all.</div>` : ''}`;
}
function journeyHtml(f, rows){
  if(!f.person){
    const people = Array.from(new Set(rows.map(r=>r.userId)));
    if(!people.length) return `<div class="empty" style="margin-top:10px">Nothing shared in this view.</div>`;
    return `<div class="small-note" style="margin:10px 0 6px">Pick a team member to see their whole journey:</div>
      <div class="up-people">${people.map(id=>{ const mine = rows.filter(r=>r.userId === id); const pts = mine.reduce((n, r)=>n + (r.review ? Number(r.review.points) || 0 : 0), 0);
        return `<button class="up-person" onclick="upSetFilter('person','${jsq(id)}')"><b>${esc((memberOf(id) || {}).name || mine[0].name || id)}</b>
          <span>${mine.length} day${mine.length === 1 ? '' : 's'} · ${mine.reduce((n, r)=>n + hrLgList(r, 'breakthroughs').length, 0)} breakthroughs · ⭐ ${pts}</span></button>`; }).join('')}</div>`;
  }
  const m = memberOf(f.person) || {};
  const pts = rows.reduce((n, r)=>n + (r.review ? Number(r.review.points) || 0 : 0), 0);
  return `<div class="up-journey" id="upJourney">
    <div class="between" style="margin:10px 0;flex-wrap:wrap;gap:8px"><div><b style="font-size:15px">${esc(m.name || (rows[0] || {}).name || f.person)}</b>
      <span class="small-note" style="display:inline;margin-left:6px">${esc(m.employeeId || '')} ${m.designation ? '· ' + esc(m.designation) : ''}</span></div>
      <span class="badge muted">${rows.length} days shared · ⭐ ${pts} appreciation points</span></div>
    ${rows.length ? rows.map(r=>`<div class="up-day" data-id="${esc(r.id)}">
      <div class="up-day-h"><b>${esc(fmtDate(r.date))}</b> <span class="lg-chip">${esc(r.source || '')}</span> ${hrStars(r.impact)} <span class="small-note" style="display:inline;margin:0">self</span>
        <span style="margin-left:auto">${reviewCell(r)}</span></div>
      ${hrLgEntriesHtml(r, {showEmpty: true})}
      ${hrApprReviewNote(r)}
    </div>`).join('') : `<div class="empty">Nothing shared in this view.</div>`}
  </div>`;
}
window.upExport = function(){
  const rows = upRows(upFilter());
  const out = [];
  /* one line per entry, with its own kind, growth impact and fields (08-12-2026); a Break Down carries 0 points */
  rows.forEach(r=>hrLgEntriesOf(r).forEach(e=>{ const c = HR_LG_CATS.find(x=>x.t === e.type) || HR_LG_CATS[0];
    out.push({Date: r.date, 'Employee ID': empIdOf(r), Employee: nameOf(r), Branch: branchOf(r),
    Category: c.label, Entry: e.type === 'learning' ? e.text || '' : e.remarks || '', 'Growth Impact': e.impact || '', Why: e.why || '', 'Learning From It': e.learning || '', 'Action Point': e.action || '',
    'Learning Source': e.type === 'learning' ? e.source || '' : '', 'Self Rating (day)': r.impact || '',
    'Management Rating': r.review ? r.review.rating : '', 'Appreciation Points': e.type === 'breakdown' ? 0 : r.review ? r.review.points : '', 'Shared At': r.at || ''}); }));
  exportDownload('upskill-' + exportStamp() + '.csv', exportCsvText(out, ['Date','Employee ID','Employee','Branch','Category','Entry','Growth Impact','Why','Learning From It','Action Point','Learning Source','Self Rating (day)','Management Rating','Appreciation Points','Shared At']));
};

/* ---- rating a share ---- */
window.upRate = function(id){
  const r = hrLearningAll().find(x=>x && x.id === id);
  if(!r || !apprCanRate(r)){ alert(r && r.userId === currentUser ? 'Your own learning is rated by your management.' : 'Only an Admin or a member allowed to rate learning can rate it.'); return; }
  const w = apprConfig();
  window._upRate = {id, rating: r.review ? r.review.rating : 0};
  openModal('★ Rate this learning', `<div class="small-note" style="margin-top:0">${esc(nameOf(r))} · ${esc(fmtDate(r.date))} · ${esc(r.source || '')}</div>
    <div class="up-rate-learn">${hrLgEntriesHtml(r)}</div>
    <div class="field"><label>Self-rating (given by ${esc(nameOf(r))})</label><div>${hrStars(r.impact, 18)} ${Number(r.impact) || 0} of 5</div></div>
    <div class="field"><label>Your rating <b style="color:var(--danger)">*</b></label>
      <div class="up-rate-stars" id="upRateStars">${[1,2,3,4,5].map(i=>`<button type="button" class="up-star" data-n="${i}" aria-label="${i} of 5" onclick="upRatePick(${i})">★</button>`).join('')}</div></div>
    <div class="field"><label>Note (optional)</label><textarea id="upRateNote" rows="2" maxlength="1000" placeholder="What made it valuable, or what would make it more so">${esc(r.review && r.review.note || '')}</textarea></div>
    <div class="up-calc" id="upRateCalc"></div>
    ${r.review ? `<div class="small-note">Rated ${esc(String(r.review.rating))} by ${esc(teamName(r.review.by) || '')} on ${esc(fmtDate(String(r.review.at).slice(0, 10)))}. A new rating replaces it; the earlier one is kept in its history.</div>` : ''}`,
    `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" id="upRateSave" onclick="upRateSave()">Save rating</button>`);
  upRatePick(window._upRate.rating);
  void w;
};
window.upRatePick = function(n){
  const st = window._upRate; if(!st) return;
  st.rating = n;
  document.querySelectorAll('#upRateStars .up-star').forEach(b=>b.classList.toggle('on', Number(b.dataset.n) <= n));
  const r = hrLearningAll().find(x=>x && x.id === st.id); const w = apprConfig();
  const el = document.getElementById('upRateCalc'); if(!el || !r) return;
  if(!n){ el.innerHTML = '<span class="small-note">Pick 1 to 5 stars.</span>'; return; }
  const a = apprOf(r.impact, n, w, hrLgEarns(r));
  if(!hrLgEarns(r)){ el.innerHTML = 'Only Break Down entries on this day — a Break Down carries <b id="upRatePoints">0</b> appreciation points.'; return; }
  el.innerHTML = `Weighted rating: (${Number(r.impact) || 0} × ${w.selfWeight} + ${n} × ${w.mgmtWeight}) ÷ ${w.selfWeight + w.mgmtWeight} = <b>${a.score}</b> · Appreciation points: <b id="upRatePoints">${a.points}</b>`;
};
window.upRateSave = async function(){
  const st = window._upRate; const u = me();
  if(!st || !u) return;
  if(!st.rating){ alert('Pick 1 to 5 stars.'); return; }
  const before = hrLearningAll();
  const was = before.find(x=>x && x.id === st.id);
  if(!was || !apprCanRate(was)) return;
  const w = apprConfig();
  const a = apprOf(was.impact, st.rating, w, hrLgEarns(was));
  const note = String((document.getElementById('upRateNote') || {}).value || '').trim();
  const review = {rating: st.rating, note, by: u.id, byName: u.name || '', at: new Date().toISOString(), selfRating: Number(was.impact) || 0,
    selfWeight: w.selfWeight, mgmtWeight: w.mgmtWeight, pointsPerStar: w.pointsPerStar, score: a.score, points: a.points};
  const next = Object.assign({}, was, {review});
  if(was.review) next.reviewHistory = (Array.isArray(was.reviewHistory) ? was.reviewHistory : []).concat([was.review]);
  const btn = document.getElementById('upRateSave'); if(btn){ btn.disabled = true; btn.textContent = 'Saving…'; }
  DB.hrLearning = before.map(x=>x === was ? next : x);
  const ok = await save('hrLearning');
  if(ok === false){
    try { const back = await sget('hrLearning', null); DB.hrLearning = Array.isArray(back) ? back : before; } catch(e){ DB.hrLearning = before; }
    if(btn){ btn.disabled = false; btn.textContent = 'Save rating'; }
    return;
  }
  await logAudit('HR', was.id, was.review ? 'Learning Rating Revised' : 'Learning Rated', [
    {field: 'Team member', oldValue: '', newValue: nameOf(was) + ' · ' + was.date},
    {field: 'Management rating', oldValue: was.review ? String(was.review.rating) : '', newValue: String(st.rating)},
    {field: 'Appreciation points', oldValue: was.review ? String(was.review.points) : '', newValue: String(a.points)}]);
  closeModal();
  render();
};

/* ---- the factors (Admin / Module Settings) ---- */
window.upFactors = function(){
  if(!apprCanSetFactors()) return;
  const w = apprConfig();
  openModal('⚙ Appreciation rating factors', `<div class="small-note" style="margin-top:0">How the two ratings weigh in the Appreciation Points. A change applies to ratings given from now on; ratings already given keep the factors they were given with.</div>
    <div class="field-grid">
      <div class="field"><label>Self-rating weight</label><input type="number" min="0" max="100" id="upWSelf" value="${w.selfWeight}"></div>
      <div class="field"><label>Management rating weight</label><input type="number" min="0" max="100" id="upWMgmt" value="${w.mgmtWeight}"></div>
    </div>
    <div class="field"><label>Points for each star of the weighted rating</label><input type="number" min="0" max="1000" id="upWPts" value="${w.pointsPerStar}"></div>`,
    `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" onclick="upFactorsSave()">Save</button>`);
};
window.upFactorsSave = async function(){
  const g = id => Number((document.getElementById(id) || {}).value);
  const n = {selfWeight: g('upWSelf'), mgmtWeight: g('upWMgmt'), pointsPerStar: g('upWPts')};
  if(![n.selfWeight, n.mgmtWeight, n.pointsPerStar].every(x=>isFinite(x) && x >= 0) || !(n.selfWeight + n.mgmtWeight > 0)){ alert('Give each factor a number of 0 or more, with the two weights adding up to more than 0.'); return; }
  const was = apprConfig();
  DB.config.appreciation = n;
  await save('config');
  await logAudit('Setup', 'appreciation', 'Appreciation Factors Changed', [{field: 'Factors', oldValue: was.selfWeight + ' : ' + was.mgmtWeight + ', ' + was.pointsPerStar + ' pts/star', newValue: n.selfWeight + ' : ' + n.mgmtWeight + ', ' + n.pointsPerStar + ' pts/star'}]);
  closeModal(); render();
};

/* ---- Reports › People & Learning › Appreciation Report (§3.3) ---- */
window.apprSetFilter = function(k, v){
  const f = upFilter('_apf');
  if(k === '*'){ Object.keys(f).forEach(x=>{ if(x !== 'tab') f[x] = ''; }); } else f[k] = v;
  render();
};
window.repAppreciation = function(){
  const f = upFilter('_apf');
  const rows = upRows(f);
  const rated = rows.filter(r=>r.review);
  const show = f.rated === 'no' ? rows.filter(r=>!r.review) : f.rated === 'all' ? rows : rated;
  const total = rated.reduce((n, r)=>n + (Number(r.review.points) || 0), 0);
  const byPerson = {};
  rated.forEach(r=>{ const k = r.userId; byPerson[k] = byPerson[k] || {name: nameOf(r), id: empIdOf(r), n: 0, pts: 0}; byPerson[k].n++; byPerson[k].pts += Number(r.review.points) || 0; });
  const board = Object.values(byPerson).sort((a, b)=>b.pts - a.pts);
  return `<div class="appr-report" id="apprReport">
    <div class="between" style="flex-wrap:wrap;gap:8px;margin:6px 0 10px">
      ${upFiltersHtml(f, 'apprSetFilter', rows)}
      <div class="row" style="gap:6px">
        <select onchange="apprSetFilter('rated', this.value)" title="Which shares"><option value="" ${!f.rated ? 'selected' : ''}>Rated only</option><option value="no" ${f.rated === 'no' ? 'selected' : ''}>Awaiting a rating</option><option value="all" ${f.rated === 'all' ? 'selected' : ''}>All shares</option></select>
        <button class="btn sm" onclick="apprExport()" ${show.length ? '' : 'disabled'}>⬇ Export CSV</button>
      </div>
    </div>
    <div class="grid-kpi" style="margin:0 0 12px">
      <div class="kpi"><div class="num">${rated.length}</div><div class="lbl">Learnings rated</div></div>
      <div class="kpi"><div class="num">${rows.length - rated.length}</div><div class="lbl">Awaiting a rating</div></div>
      <div class="kpi"><div class="num" style="color:var(--gold-deep)">${total}</div><div class="lbl">Appreciation points</div></div>
      <div class="kpi"><div class="num" style="font-size:18px">${board[0] ? esc(board[0].name) : '—'}</div><div class="lbl">Most appreciated${board[0] ? ' · ' + board[0].pts + ' pts' : ''}</div></div>
    </div>
    ${board.length ? `<div class="up-board">${board.slice(0, 10).map((p, i)=>`<span class="lg-chip">${i + 1}. ${esc(p.name)} — <b>${p.pts}</b> pts (${p.n})</span>`).join(' ')}</div>` : ''}
    ${show.length ? `<div class="table-wrap" style="margin-top:10px"><table id="apprTable"><thead><tr>
      <th>Team member</th><th>Learning activity</th><th>Source</th><th>Self-rating</th><th>Management rating</th><th>Weighted rating</th><th>Appreciation points</th><th>Rating date</th><th>Rated by</th></tr></thead><tbody>
      ${show.slice(0, 500).map(r=>{ const v = r.review; return `<tr data-id="${esc(r.id)}"><td>${personCell(r)}<div class="small-note" style="margin:0">${esc(fmtDate(r.date))}</div></td>
        <td class="lg-remark"><ul class="up-entries">${apprActivity(r).map(x=>`<li>${esc(x)}</li>`).join('')}</ul></td>
        <td>${esc(r.source || '—')}</td><td>${v ? esc(String(v.selfRating)) : esc(String(r.impact || '—'))} / 5</td>
        <td>${v ? esc(String(v.rating)) + ' / 5' : (apprCanRate(r) ? `<button class="btn sm" onclick="upRate('${jsq(r.id)}')">★ Rate</button>` : '—')}</td>
        <td>${v ? `<b>${esc(String(v.score))}</b><div class="small-note" style="margin:0">(${esc(String(v.selfRating))}×${esc(String(v.selfWeight))} + ${esc(String(v.rating))}×${esc(String(v.mgmtWeight))}) ÷ ${Number(v.selfWeight) + Number(v.mgmtWeight)}</div>` : '—'}</td>
        <td><b>${v ? esc(String(v.points)) : '—'}</b></td><td>${v ? esc(fmtDate(String(v.at).slice(0, 10))) : '—'}</td><td>${v ? esc(teamName(v.by) || v.byName || '') : '—'}</td></tr>`; }).join('')}
    </tbody></table></div>` : `<div class="empty">Nothing ${f.rated === 'no' ? 'awaiting a rating' : 'rated'} in this view.</div>`}
  </div>`;
};
window.apprExport = function(){
  const f = upFilter('_apf');
  const rows = upRows(f).filter(r=>f.rated === 'no' ? !r.review : f.rated === 'all' ? true : !!r.review);
  const out = rows.map(r=>{ const v = r.review || {}; return {'Employee ID': empIdOf(r), 'Team Member': nameOf(r), Branch: branchOf(r), 'Learning Date': r.date,
    'Learning Activity': apprActivity(r).join(' | '), 'Learning Source': r.source || '', 'Self Rating': v.selfRating != null ? v.selfRating : (r.impact || ''),
    'Management Rating': v.rating || '', 'Self Weight': v.selfWeight != null ? v.selfWeight : '', 'Management Weight': v.mgmtWeight != null ? v.mgmtWeight : '',
    'Weighted Rating': v.score != null ? v.score : '', 'Appreciation Points': v.points != null ? v.points : '', 'Rating Date': v.at ? String(v.at).slice(0, 10) : '',
    'Rated By': v.by ? (teamName(v.by) || v.byName || '') : ''}; });
  exportDownload('appreciation-' + exportStamp() + '.csv', exportCsvText(out, ['Employee ID','Team Member','Branch','Learning Date','Learning Activity','Learning Source','Self Rating','Management Rating','Self Weight','Management Weight','Weighted Rating','Appreciation Points','Rating Date','Rated By']));
};
window.upApprConfig = apprConfig;
window.upApprOf = apprOf;
})();
/* What a share reports as its activity: every entry, the Learning ones first. A share may hold only a
   Breakthrough or a Breakdown (at least one entry in any category, 08-12-2026); those are labelled. */
function apprActivity(r){
  return HR_LG_CATS.flatMap(c=>hrLgList(r, c.k).map(x=>(c.k === 'learnings' ? '' : c.label + ': ') + x));
}
