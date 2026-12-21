/* WEBINAR MANAGEMENT — the BOSS screens (Marketing › Webinar). The server
   half is webinars.js; the Freedom LifeX webinar website reads the public API.

   Dashboard · Webinars (setup, website content, live session, reminders,
   registrations, attendance, Q&A, MIS, audit) · MIS / Reports · Integration
   logs · Settings. What a person may do comes from the server (canManage /
   canRun on every webinar), so the buttons shown are the ones that work. */
(function(){
'use strict';
const S = {me: null, list: null, totals: null, hosts: [], err: '', tab: 'dashboard', sel: null, sub: 'setup', w: null, regs: null, regQ: '', regV: '', att: null,
  msgs: null, mis: null, allMis: null, logs: null, logStatus: '', part: null, busy: false, audit: null, secret: ''};
const e = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])));
const hdr = () => Object.assign({'Content-Type': 'application/json'}, typeof apiHeaders === 'function' ? apiHeaders() : {});
async function call(method, url, body){
  const r = await fetch(url, {method, headers: hdr(), body: body === undefined ? undefined : JSON.stringify(body)});
  const j = await r.json().catch(() => ({}));
  return Object.assign({status: r.status}, j, {ok: r.ok && j.ok !== false});
}
const nf = v => v == null || !isFinite(v) ? '—' : Number(v).toLocaleString('en-IN');
const when = (iso, tz) => { if(!iso) return '—'; try { return new Date(iso).toLocaleString('en-IN', {timeZone: tz || 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'}); } catch(x){ return iso; } };
const mins = s => s ? (Math.round(s / 6) / 10) + ' min' : '0';
const val = id => { const el = document.getElementById(id); return el ? el.value : undefined; };
const chk = id => { const el = document.getElementById(id); return !!(el && el.checked); };
function msg(t, bad){
  let el = document.getElementById('wbToast');
  if(!el){ el = document.createElement('div'); el.id = 'wbToast'; el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:99999;max-width:90vw;padding:10px 16px;border-radius:8px;color:#fff;font-size:13.5px;box-shadow:0 4px 14px rgba(0,0,0,.2)';
    document.body.appendChild(el); }
  el.style.background = bad ? '#b91c1c' : '#164b5e'; el.textContent = t; el.style.display = 'block';
  clearTimeout(msg.t); msg.t = setTimeout(() => { el.style.display = 'none'; }, bad ? 7000 : 3500);
}
const PHASE_CLS = {Draft: 'wb-b-draft', Upcoming: 'wb-b-up', Live: 'wb-b-live', Ended: 'wb-b-end', Cancelled: 'wb-b-cancel'};
const badge = (t, cls) => `<span class="wb-b ${cls || ''}">${e(t)}</span>`;
const SYNC_CLS = {Synced: 'wb-b-up', Pending: 'wb-b-draft', Failed: 'wb-b-cancel', 'Needs Review': 'wb-b-live'};

function css(){
  if(document.getElementById('wbCss')) return;
  const st = document.createElement('style'); st.id = 'wbCss';
  st.textContent = `.wb .wb-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}.wb .wb-tab{padding:7px 12px;border-radius:8px;border:1px solid var(--line,#e5e7eb);background:var(--card,#fff);color:var(--text,#0a1931);cursor:pointer;font-size:13px}
  .wb .wb-tab.on{background:var(--navy,#164b5e);color:#fff;border-color:transparent}.wb .wb-kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px}
  .wb .wb-kpi{background:var(--card,#fff);color:var(--text,#0a1931);border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:10px 12px}.wb .wb-kpi b{display:block;font-size:22px}.wb .wb-kpi span{font-size:12px;color:var(--muted,#6b7280)}
  .wb .wb-b{display:inline-block;font-size:11px;padding:2px 8px;border-radius:999px;background:#eef2f7;color:#374151;white-space:nowrap}.wb .wb-b-up{background:#dcfce7;color:#166534}.wb .wb-b-live{background:#fef3c7;color:#92400e}
  .wb .wb-b-end{background:#e5e7eb;color:#374151}.wb .wb-b-cancel{background:#fee2e2;color:#991b1b}.wb .wb-b-draft{background:#e0e7ff;color:#3730a3}
  .wb .wb-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px}.wb label.wb-f{display:block;font-size:12px;color:var(--muted,#6b7280);margin-bottom:8px}
  .wb label.wb-f input,.wb label.wb-f select,.wb label.wb-f textarea{display:block;width:100%;margin-top:3px;box-sizing:border-box}.wb textarea{min-height:70px}
  .wb table{width:100%;border-collapse:collapse;font-size:13px}.wb th,.wb td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line,#eee);vertical-align:top}
  .wb .wb-scroll{overflow-x:auto}.wb .wb-actions{display:flex;gap:6px;flex-wrap:wrap}.wb .wb-note{font-size:12px;color:var(--muted,#6b7280)}.wb .wb-msg{border:1px solid var(--line,#eee);border-radius:8px;padding:8px;margin-bottom:6px}
  .wb .wb-msg.host{background:rgba(30,107,133,.12);margin-left:24px}.wb .wb-preview{border:1px dashed var(--line,#ccc);border-radius:10px;padding:12px}`;
  document.head.appendChild(st);
}

/* ---- loading ---- */
async function load(){
  S.err = '';
  const [me, list] = await Promise.all([call('GET', '/api/admin/webinars/me'), call('GET', '/api/admin/webinars')]);
  if(!me.ok){ S.err = me.message || 'Webinar Management did not answer.'; S.list = []; return paint(); }
  S.me = me;
  if(!list.ok){ S.err = list.message || 'Webinar Management is not open to you.'; S.list = []; return paint(); }
  S.list = list.webinars; S.totals = list.totals; S.hosts = list.hosts || [];
  if(S.sel){ S.w = S.list.find(w => w.id === S.sel) || null; if(!S.w) S.sel = null; }
  paint();
}
async function loadSub(){
  if(!S.sel) return;
  const id = encodeURIComponent(S.sel);
  if(S.sub === 'registrations'){ const q = new URLSearchParams(); if(S.regQ) q.set('q', S.regQ); if(S.regV) q.set('verification', S.regV);
    S.regs = await call('GET', '/api/admin/webinars/' + id + '/registrations?' + q); }
  if(S.sub === 'attendance') S.att = await call('GET', '/api/admin/webinars/' + id + '/attendance');
  if(S.sub === 'qa') S.msgs = await call('GET', '/api/admin/webinars/' + id + '/messages');
  if(S.sub === 'mis') S.mis = await call('GET', '/api/admin/webinars/' + id + '/mis');
  if(S.sub === 'audit') S.audit = await call('GET', '/api/admin/webinars/' + id);
  paint();
}
function paint(){ const el = document.getElementById('wbPage'); if(el) el.innerHTML = body(); }

/* ---- the page ---- */
function view(){
  css();
  if(!S.list && !S.busy){ S.busy = true; load().finally(() => { S.busy = false; }); }
  return `<div class="wb" id="wbPage">${body()}</div>`;
}
function body(){
  if(!S.list) return '<div class="card">Reading webinars…</div>';
  if(S.err) return `<div class="card"><div class="empty">${e(S.err)}</div></div>`;
  const man = S.me && S.me.canManage;
  const tabs = [['dashboard', 'Dashboard'], ['webinars', 'Webinars'], ['mis', 'MIS / Reports']].concat(man ? [['logs', 'Integration logs'], ['settings', 'Settings']] : []);
  return `<div class="wb-tabs">${tabs.map(([k, l]) => `<button class="wb-tab ${S.tab === k ? 'on' : ''}" onclick="Webinars.tab('${k}')">${l}</button>`).join('')}</div>`
    + (S.tab === 'dashboard' ? dashboard() : S.tab === 'webinars' ? (S.sel || S.sel === '' ? detail() : listHtml()) : S.tab === 'mis' ? misAll() : S.tab === 'logs' ? logsHtml() : settingsHtml());
}
function kpis(list){
  return `<div class="wb-kpis">${list.map(([l, v]) => `<div class="wb-kpi"><b>${nf(v)}</b><span>${e(l)}</span></div>`).join('')}</div>`;
}
function dashboard(){
  const L = S.list, t = S.totals || {};
  const by = p => L.filter(w => w.phase === p);
  const row = w => `<tr><td><a href="#" onclick="Webinars.open('${e(w.id)}');return false"><b>${e(w.title)}</b></a><div class="wb-note">${e(w.id)}</div></td>
    <td>${e(when(w.startsAt, w.timezone))}</td><td>${badge(w.phase, PHASE_CLS[w.phase])}</td><td>${nf(w.counts.registrations)}</td><td>${nf(w.counts.verified)}</td><td>${nf(w.counts.attendees)}</td><td>${nf(w.counts.absent)}</td>
    <td class="wb-actions">${quick(w)}</td></tr>`;
  const table = (title, rows) => `<div class="card"><div class="section-title" style="margin-top:0">${title} (${rows.length})</div>${rows.length ? `<div class="wb-scroll"><table>
    <thead><tr><th>Webinar</th><th>Starts</th><th>Status</th><th>Registered</th><th>Verified</th><th>Attended</th><th>Absent</th><th></th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>` : '<div class="wb-note">None.</div>'}</div>`;
  return `<div class="card">${kpis([['Upcoming', by('Upcoming').length], ['Live now', by('Live').length], ['Ended', by('Ended').length], ['Drafts', by('Draft').length],
      ['Registrations', t.registrations], ['Verified', t.verified], ['Attendees', t.attendees], ['Absent', t.absent]])}
    ${S.me.canManage ? `<div style="margin-top:10px"><button class="btn primary sm" onclick="Webinars.create()">+ New webinar</button></div>` : ''}</div>
    ${table('🔴 Live', by('Live'))}${table('📅 Upcoming', by('Upcoming'))}${S.me.canManage ? table('📝 Drafts', by('Draft')) : ''}${table('✅ Ended', by('Ended').slice(0, 20))}`;
}
function quick(w){
  const b = [];
  b.push(`<button class="btn ghost sm" onclick="Webinars.open('${e(w.id)}','registrations')">Registrations</button>`);
  if(w.canManage && w.status === 'Draft') b.push(`<button class="btn sm" onclick="Webinars.act('${e(w.id)}','publish')">Publish</button>`);
  if(w.canRun && w.phase === 'Upcoming') b.push(`<button class="btn sm" onclick="Webinars.session('${e(w.id)}','Live')">Go live</button>`);
  if(w.canRun && w.phase === 'Live') b.push(`<button class="btn sm" onclick="Webinars.session('${e(w.id)}','Ended')">End session</button>`);
  if(w.phase === 'Ended') b.push(`<button class="btn ghost sm" onclick="Webinars.open('${e(w.id)}','mis')">MIS</button>`);
  return b.join('');
}
function listHtml(){
  return `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><div class="section-title" style="margin:0">All webinars (${S.list.length})</div>
    ${S.me.canManage ? '<button class="btn primary sm" onclick="Webinars.create()">+ New webinar</button>' : ''}</div>
    <div class="wb-scroll"><table><thead><tr><th>Webinar ID</th><th>Title</th><th>Starts</th><th>Status</th><th>Session</th><th>Capacity</th><th>Registered</th><th>Verified</th><th>Attended</th></tr></thead><tbody>
    ${S.list.map(w => `<tr><td>${e(w.id)}</td><td><a href="#" onclick="Webinars.open('${e(w.id)}');return false"><b>${e(w.title)}</b></a></td><td>${e(when(w.startsAt, w.timezone))}</td>
      <td>${badge(w.status, PHASE_CLS[w.phase])}</td><td>${e(w.sessionState)}</td><td>${w.capacity ? nf(w.capacity) : 'No limit'}</td><td>${nf(w.counts.registrations)}</td><td>${nf(w.counts.verified)}</td><td>${nf(w.counts.attendees)}</td></tr>`).join('') || '<tr><td colspan="9" class="wb-note">No webinars yet.</td></tr>'}
    </tbody></table></div></div>`;
}

/* ---- one webinar ---- */
function detail(){
  const w = S.w, isNew = S.sel === '';
  const subs = isNew ? [['setup', 'Webinar Setup']] : [['setup', 'Webinar Setup'], ['content', 'Website Content'], ['live', 'Live Session'], ['reminders', 'Reminders'],
    ['registrations', 'Registrations'], ['attendance', 'Attendance'], ['qa', 'Chat & Q&A'], ['mis', 'MIS'], ['audit', 'History']];
  const head = isNew ? '<b>New webinar</b>' : `<b style="font-size:16px">${e(w.title)}</b> ${badge(w.phase, PHASE_CLS[w.phase])}
    <div class="wb-note">${e(w.id)} · ${e(when(w.startsAt, w.timezone))} → ${e(when(w.endsAt, w.timezone))} · ${e(w.timezone)} · session: ${e(w.sessionState)}${w.status === 'Published' ? ' · on the website as /' + e(w.slug) : ''}</div>`;
  const acts = [];
  if(!isNew && w.canManage){
    if(w.status === 'Draft') acts.push(`<button class="btn primary sm" onclick="Webinars.act('${e(w.id)}','publish')">Publish</button>`);
    if(w.status === 'Published') acts.push(`<button class="btn sm" onclick="Webinars.act('${e(w.id)}','unpublish')">Unpublish</button>`);
    if(w.status !== 'Cancelled' && w.status !== 'Ended') acts.push(`<button class="btn sm" onclick="Webinars.act('${e(w.id)}','end')">Mark ended</button>`,
      `<button class="btn ghost sm" style="color:var(--danger,#b91c1c)" onclick="Webinars.act('${e(w.id)}','cancel')">Cancel webinar</button>`);
  }
  return `<div class="card"><div class="row" style="justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap"><div>
      <a href="#" class="wb-note" onclick="Webinars.back();return false">← All webinars</a><div style="margin-top:4px">${head}</div></div><div class="wb-actions">${acts.join('')}</div></div>
    ${isNew ? '' : kpis([['Registrations', w.counts.registrations], ['Verified', w.counts.verified], ['Attended', w.counts.attendees], ['Absent', w.counts.absent], ['Seats left', w.counts.seatsLeft == null ? '∞' : w.counts.seatsLeft]])}</div>
    <div class="wb-tabs">${subs.map(([k, l]) => `<button class="wb-tab ${S.sub === k ? 'on' : ''}" onclick="Webinars.sub('${k}')">${l}</button>`).join('')}</div>
    ${S.sub === 'setup' ? setupHtml(w || {}, isNew) : S.sub === 'content' ? contentHtml(w) : S.sub === 'live' ? liveHtml(w) : S.sub === 'reminders' ? remindersHtml(w)
      : S.sub === 'registrations' ? regsHtml(w) : S.sub === 'attendance' ? attHtml(w) : S.sub === 'qa' ? qaHtml(w) : S.sub === 'mis' ? misHtml(S.mis, w) : auditHtml()}`;
}
const ro = w => !(w && w.canManage) && !(S.sel === '' && S.me.canManage);
function field(label, id, v, type, extra){
  return `<label class="wb-f">${label}<input id="${id}" type="${type || 'text'}" value="${e(v == null ? '' : v)}" ${extra || ''}></label>`;
}
function area(label, id, v, extra){ return `<label class="wb-f">${label}<textarea id="${id}" ${extra || ''}>${e(v == null ? '' : v)}</textarea></label>`; }
function setupHtml(w, isNew){
  const dis = ro(w) ? 'disabled' : '';
  const l = w.local || {};
  const hosts = w.hosts || [];
  return `<div class="card"><div class="wb-grid">
    ${field('Title *', 'wbTitle', w.title, 'text', dis)}${field('Time zone', 'wbTz', w.timezone || (S.me.settings && S.me.settings.defaultTimezone) || 'Asia/Kolkata', 'text', dis)}
    ${field('Starts *', 'wbStart', l.startsAt, 'datetime-local', dis)}${field('Ends *', 'wbEnd', l.endsAt, 'datetime-local', dis)}
    ${field('Registration opens', 'wbRegOpen', l.regOpensAt, 'datetime-local', dis)}${field('Registration closes', 'wbRegClose', l.regClosesAt, 'datetime-local', dis)}
    ${field('Capacity (0 = no limit)', 'wbCap', w.capacity || 0, 'number', dis + ' min="0"')}${field('Banner image (https://)', 'wbBanner', w.banner, 'text', dis)}
    <label class="wb-f">Registrations go to<select id="wbAudience" ${dis}><option value="pps" ${w.audience !== 'lms' ? 'selected' : ''}>PPS — partner prospects</option><option value="lms" ${w.audience === 'lms' ? 'selected' : ''}>LMS — leads (and existing clients)</option></select></label></div>
    ${area('Description', 'wbDesc', w.description, dis)}
    <div class="wb-f" style="font-size:12px;color:var(--muted,#6b7280)">Hosts — they run the session, see its registrations and answer its Q&amp;A
      <div class="wb-actions" style="margin-top:4px">${S.hosts.map(h => `<label style="font-size:13px;color:inherit"><input type="checkbox" class="wbHost" value="${e(h.id)}" ${hosts.indexOf(h.id) >= 0 ? 'checked' : ''} ${dis}> ${e(h.name)}</label>`).join('') || '—'}</div></div>
    ${area('Speakers — one per line: Name | Title | Short bio', 'wbSpeakers', (w.speakers || []).map(s => [s.name, s.title, s.bio].join(' | ')).join('\n'), dis)}
    ${ro(w) ? '<div class="wb-note">Only an administrator (or someone with “Manage webinars”) can change the setup.</div>' : `<button class="btn primary sm" onclick="Webinars.saveSetup()">${isNew ? 'Create webinar (Draft)' : 'Save'}</button>
      <span class="wb-note">${isNew ? 'BOSS gives it a Webinar ID and keeps it as a Draft until you publish it.' : 'Times are read in the time zone above and kept in UTC.'}</span>`}</div>`;
}
const lines = (id, n) => String(val(id) || '').split('\n').map(x => x.split('|').map(y => y.trim())).filter(p => p[0]).slice(0, 40);
function contentHtml(w){
  const c = w.content, dis = ro(w) ? 'disabled' : '';
  return `<div class="card"><div class="wb-note" style="margin-bottom:8px">What the website shows. A change here appears on the website at once — no website release.</div><div class="wb-grid">
    ${field('Public title', 'wcTitle', c.publicTitle, 'text', dis)}${field('Register button', 'wcCtaR', c.ctaRegister, 'text', dis)}${field('Join button', 'wcCtaJ', c.ctaJoin, 'text', dis)}
    ${field('Banner (https://)', 'wcBanner', c.banner, 'text', dis)}${field('Thumbnail (https://)', 'wcThumb', c.thumbnail, 'text', dis)}${field('Share image (https://)', 'wcShare', c.shareImage, 'text', dis)}
    ${field('SEO title', 'wcSeoT', c.seoTitle, 'text', dis)}${field('SEO description', 'wcSeoD', c.seoDescription, 'text', dis)}</div>
    ${area('Public description', 'wcDesc', c.publicDescription, dis)}
    ${area('Speakers — Name | Title | Bio | Photo URL', 'wcSpeakers', (c.speakers || []).map(s => [s.name, s.title, s.bio, s.photo].join(' | ')).join('\n'), dis)}
    ${area('Agenda — Time | Item', 'wcAgenda', (c.agenda || []).map(a => a.time + ' | ' + a.item).join('\n'), dis)}
    ${area('FAQs — Question | Answer', 'wcFaqs', (c.faqs || []).map(f => f.q + ' | ' + f.a).join('\n'), dis)}
    ${area('Consent text (version ' + e(c.consentVersion) + ' — changing it makes a new version; each registration keeps the version it accepted)', 'wcConsent', c.consentText, dis)}
    ${ro(w) ? '' : '<button class="btn primary sm" onclick="Webinars.saveContent()">Save website content</button>'}</div>
    <div class="card"><div class="section-title" style="margin-top:0">Preview</div><div class="wb-preview">
      ${c.banner ? `<img src="${e(c.banner)}" alt="" style="max-width:100%;border-radius:8px">` : ''}<h3 style="margin:8px 0">${e(c.publicTitle || w.title)}</h3>
      <div class="wb-note">${e(when(w.startsAt, w.timezone))} (${e(w.timezone)})</div><p style="white-space:pre-wrap">${e(c.publicDescription || w.description)}</p>
      ${(c.speakers || []).length ? '<b>Speakers</b><ul>' + c.speakers.map(s => `<li>${e(s.name)}${s.title ? ' — ' + e(s.title) : ''}</li>`).join('') + '</ul>' : ''}
      ${(c.agenda || []).length ? '<b>Agenda</b><ul>' + c.agenda.map(a => `<li>${e(a.time)} ${e(a.item)}</li>`).join('') + '</ul>' : ''}
      ${(c.faqs || []).length ? '<b>FAQs</b>' + c.faqs.map(f => `<p><b>${e(f.q)}</b><br>${e(f.a)}</p>`).join('') : ''}
      <div class="wb-note" style="border-top:1px solid #eee;padding-top:6px">☐ ${e(c.consentText)}</div><button class="btn primary sm" disabled>${e(c.ctaRegister)}</button></div></div>`;
}
function liveHtml(w){
  const g = w.integration, dis = ro(w) ? 'disabled' : '';
  const capNames = {api: 'API access on our plan', roomApi: 'Create / update rooms by API', tokenAccess: 'Secure token-based participant access', webhooks: 'Real-time join / leave webhooks',
    attendanceReport: 'Downloadable attendance report', chat: 'Chat API (read, post, host replies)', youtubeInRoom: 'YouTube Live inside the room'};
  return `<div class="card"><div class="section-title" style="margin-top:0">Session</div>
    <div>State: <b>${e(w.sessionState)}</b>${w.actualStart ? ' · started ' + e(when(w.actualStart, w.timezone)) : ''}${w.actualEnd ? ' · ended ' + e(when(w.actualEnd, w.timezone)) : ''}</div>
    ${w.canRun && (w.status === 'Published' || w.status === 'Ended') ? `<div class="wb-actions" style="margin-top:8px">${['Live', 'Paused', 'Ended', 'Not started'].filter(s => s !== w.sessionState)
      .map(s => `<button class="btn sm" onclick="Webinars.session('${e(w.id)}','${s}')">${s === 'Live' ? '▶ Go live' : s === 'Paused' ? '⏸ Pause' : s === 'Ended' ? '■ End session' : '↺ Not started'}</button>`).join('')}</div>
      <div class="wb-note">The authorised manual control. Provider events will set this too once Webinar.gg webhooks are confirmed.</div>` : '<div class="wb-note">Publish the webinar to run the session.</div>'}</div>
    <div class="card"><div class="section-title" style="margin-top:0">Webinar.gg room and YouTube</div><div class="wb-grid">
      <label class="wb-f">Room set up<select id="wlMode" ${dis}><option value="manual" ${g.setupMode !== 'api' ? 'selected' : ''}>Manually, in Webinar.gg (controlled setup)</option><option value="api" ${g.setupMode === 'api' ? 'selected' : ''}>By API (once confirmed)</option></select></label>
      ${field('Webinar.gg room / event ID', 'wlRoom', g.roomId, 'text', dis)}${field('Approved room URL (https://) — given only to verified participants', 'wlUrl', g.roomUrl, 'text', dis)}
      ${field('YouTube stream / video ID or link', 'wlYt', g.youtubeVideoId, 'text', dis)}${field('YouTube embed URL', 'wlEmbed', g.embedUrl, 'text', dis)}${field('Provider status', 'wlStatus', g.providerStatus, 'text', dis)}</div>
      ${area('Notes (plan limits, who set the room up, …)', 'wlNotes', g.notes, dis)}
      <div class="section-title">Confirmed vendor capabilities</div><div class="wb-note">Each stays “unconfirmed” until checked against the current Webinar.gg plan. BOSS does not use a capability that is not confirmed.</div>
      <table><tbody>${Object.keys(capNames).map(k => `<tr><td>${capNames[k]}</td><td><select id="wlCap_${k}" ${dis}>${['unconfirmed', 'yes', 'no'].map(v => `<option ${g.capabilities[k] === v ? 'selected' : ''}>${v}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table>
      <div class="section-title">Chat &amp; Q&amp;A</div>
      <label class="wb-f">Q&amp;A mode<select id="wlQa" ${dis}><option value="boss" ${w.qa.mode === 'boss' ? 'selected' : ''}>BOSS-managed Q&amp;A (replies come from BOSS, and say so)</option>
        <option value="provider" ${w.qa.mode === 'provider' ? 'selected' : ''} ${g.capabilities.chat !== 'yes' ? 'disabled' : ''}>Webinar.gg chat sync (needs the chat capability confirmed)</option><option value="off" ${w.qa.mode === 'off' ? 'selected' : ''}>Off</option></select></label>
      <label style="font-size:13px"><input type="checkbox" id="wlQaOpen" ${w.qa.open ? 'checked' : ''} ${dis}> Questions open</label>
      ${ro(w) ? '' : '<div style="margin-top:8px"><button class="btn primary sm" onclick="Webinars.saveLive()">Save</button></div>'}</div>`;
}
function remindersHtml(w){
  const dis = ro(w) ? 'disabled' : '';
  return `<div class="card"><div class="wb-note">Sent by email to verified participants before the start. Each carries a fresh personal join link.
    Placeholders: {name} {title} {when} {ends} {joinLink}.</div>
    ${(w.reminders || []).map((r, i) => `<div class="wb-msg"><div class="wb-grid">${field('Minutes before the start', 'wrOff' + i, r.offsetMinutes, 'number', dis)}
      <label class="wb-f">&nbsp;<span><input type="checkbox" id="wrOn${i}" ${r.enabled ? 'checked' : ''} ${dis}> Send this reminder</span></label></div>
      ${field('Subject', 'wrSub' + i, r.subject, 'text', dis)}${area('Message', 'wrBody' + i, r.body, dis)}<input type="hidden" id="wrId${i}" value="${e(r.id)}">
      ${ro(w) ? '' : `<button class="btn ghost sm" onclick="Webinars.dropReminder(${i})">Remove</button>`}</div>`).join('') || '<div class="wb-note">No reminders.</div>'}
    ${ro(w) ? '' : '<div class="wb-actions"><button class="btn sm" onclick="Webinars.addReminder()">+ Add reminder</button><button class="btn primary sm" onclick="Webinars.saveReminders()">Save reminders</button></div>'}</div>`;
}
function regsHtml(w){
  const r = S.regs;
  if(!r) return '<div class="card">Reading registrations…</div>';
  if(!r.ok) return `<div class="card">${e(r.message)}</div>`;
  return `<div class="card"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
      ${field('Search', 'wbRegQ', S.regQ, 'text', 'onkeydown="if(event.key===\'Enter\')Webinars.regFilter()"')}
      <label class="wb-f">Verification<select id="wbRegV" onchange="Webinars.regFilter()"><option value="">All</option>${['Verified', 'Pending'].map(v => `<option ${S.regV === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <button class="btn sm" onclick="Webinars.regFilter()">Filter</button><button class="btn ghost sm" onclick="Webinars.exportRegs()">⬇ Excel</button></div>
    ${r.hidden ? `<div class="wb-note">${r.hidden} registration(s) of leads or clients outside your access are not shown.</div>` : ''}
    <div class="wb-scroll"><table><thead><tr><th>Registration ID</th><th>Name</th><th>Email</th><th>Mobile</th><th>Linked to</th><th>Verification</th><th>Registered</th><th>Source</th><th>Status</th><th>Attendance</th><th></th></tr></thead><tbody>
    ${r.registrations.map(x => `<tr><td><a href="#" onclick="Webinars.participant('${e(x.id)}');return false">${e(x.id)}</a></td><td>${e(x.name)}</td><td>${e(x.email)}</td><td>${e(x.mobile)}</td>
      <td>${x.ppsId ? 'PPS ' + e(x.ppsId) : x.clientId ? 'Client ' + e(x.clientId) : 'Lead ' + e(x.leadId)}${x.prospectCreated ? ' ' + badge('new', 'wb-b-draft') : x.matchedOn ? '<div class="wb-note">matched on ' + e(x.matchedOn) + '</div>' : ''}</td>
      <td>${badge(x.verification, x.verification === 'Verified' ? 'wb-b-up' : 'wb-b-live')}</td><td>${e(when(x.registeredAt))}</td><td>${e(x.source)}</td><td>${e(x.status)}</td>
      <td>${x.attendance ? e(x.attendance.status) + (x.attendance.totalSeconds ? ' · ' + mins(x.attendance.totalSeconds) : '') : ''}</td>
      <td class="wb-actions">${w.canRun ? (x.status === 'Cancelled' ? `<button class="btn ghost sm" onclick="Webinars.regAct('${e(x.id)}','reinstate')">Reinstate</button>`
        : `<button class="btn ghost sm" onclick="Webinars.regAct('${e(x.id)}','resend')">${x.verification === 'Verified' ? 'Resend link' : 'Resend code'}</button><button class="btn ghost sm" onclick="Webinars.regAct('${e(x.id)}','cancel')">Cancel</button>`) : ''}</td></tr>`).join('')
      || '<tr><td colspan="11" class="wb-note">No registrations.</td></tr>'}</tbody></table></div></div>`;
}
function attHtml(w){
  const a = S.att;
  if(!a) return '<div class="card">Reading attendance…</div>';
  if(!a.ok) return `<div class="card">${e(a.message)}</div>`;
  const R = a.rules, dis = ro(w) ? 'disabled' : '';
  return `<div class="card"><div class="section-title" style="margin-top:0">How attendance is counted</div>
    <div class="wb-note">Only provider-confirmed time counts — Webinar.gg webhooks, its attendance report, or a host's entry from the provider's screen. A YouTube view count is never attendance.
      Time is the union of each person's join→leave intervals (overlaps counted once), clipped to the session; % = that time ÷ the session's length.
      ${a.summary.thresholdSet ? '' : '<b>No threshold is set, so BOSS says only “Joined” or “Absent”.</b>'}</div>
    <div class="wb-grid"><label class="wb-f">Measure against<select id="waMeasure" ${dis}><option value="scheduled" ${R.measure !== 'actual' ? 'selected' : ''}>The scheduled start → end</option>
      <option value="actual" ${R.measure === 'actual' ? 'selected' : ''}>The actual session (Go live → End), for late starts and overruns</option></select></label>
      ${field('Attended at or above (%)', 'waAtt', R.attendedMinPercent == null ? '' : R.attendedMinPercent, 'number', dis + ' min="0" max="100"')}
      ${field('Partially attended at or above (%)', 'waPart', R.partialMinPercent == null ? '' : R.partialMinPercent, 'number', dis + ' min="0" max="100"')}</div>
    ${ro(w) ? '' : '<button class="btn sm" onclick="Webinars.saveRules()">Save rules</button>'}</div>
    <div class="card">${kpis([['Participants', a.summary.participants], ['Joined', a.summary.joined], ['Average minutes', a.summary.averageMinutes], ['Events', a.summary.events]])}
    <div class="wb-actions" style="margin-top:10px">${w.canManage ? `<label class="btn sm">⬆ Import attendance report<input type="file" accept=".xlsx,.xls,.csv" style="display:none" onchange="Webinars.importFile(this)"></label>` : ''}
      ${w.canRun ? `<button class="btn ghost sm" onclick="Webinars.manualEvent()">+ Enter join / leave by hand</button>` : ''}<button class="btn ghost sm" onclick="Webinars.exportAtt()">⬇ Excel</button>
      ${w.canRun && w.phase === 'Ended' ? `<button class="btn sm" onclick="Webinars.followups('${e(w.id)}')">Create follow-up tasks</button>` : ''}</div>
    <div class="wb-note">Import: a sheet with a Registration ID or Email column, and Join time and Leave time columns (dd-mm-yyyy hh:mm, India time, or ISO). Rows already imported are skipped.</div></div>
    ${(a.needsReview || []).length ? `<div class="card"><div class="section-title" style="margin-top:0">Needs review — events not matched to a registration (${a.needsReview.length})</div><table><thead><tr><th>Event</th><th>Time</th><th>Source</th><th>Why</th><th></th></tr></thead><tbody>
      ${a.needsReview.map(v => `<tr><td>${e(v.type)} ${e(v.email || v.registrationRef)}</td><td>${e(when(v.at))}</td><td>${e(v.source)}</td><td>${e(v.problem)}</td>
        <td class="wb-actions"><button class="btn ghost sm" onclick="Webinars.resolveEvent('${e(v.id)}')">Match…</button><button class="btn ghost sm" onclick="Webinars.resolveEvent('${e(v.id)}',true)">Set aside</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    <div class="card"><div class="wb-scroll"><table><thead><tr><th>Registration</th><th>Name</th><th>First join</th><th>Last leave</th><th>Re-entries</th><th>Duration</th><th>%</th><th>Status</th><th>Source</th><th>Sync</th></tr></thead><tbody>
    ${a.rows.map(r => `<tr><td><a href="#" onclick="Webinars.participant('${e(r.registrationId)}');return false">${e(r.registrationId)}</a></td><td>${e(r.name)}</td><td>${e(when(r.firstJoinAt, w.timezone))}</td><td>${e(when(r.lastLeaveAt, w.timezone))}</td>
      <td>${r.rejoinCount}</td><td>${mins(r.totalSeconds)}</td><td>${r.percentage}</td><td>${e(r.status)}${r.openEnded ? ' <span class="wb-note">(no leave recorded)</span>' : ''}</td><td>${e((r.sources || []).join(', '))}</td>
      <td>${badge(r.syncStatus, SYNC_CLS[r.syncStatus])}</td></tr>`).join('') || '<tr><td colspan="10" class="wb-note">No registrations.</td></tr>'}</tbody></table></div></div>`;
}
function qaHtml(w){
  const m = S.msgs;
  if(!m) return '<div class="card">Reading questions…</div>';
  if(!m.ok) return `<div class="card">${e(m.message)}</div>`;
  const qs = m.messages.filter(x => x.senderType === 'participant');
  const replies = id => m.messages.filter(x => x.replyTo === id);
  const pub = m.messages.filter(x => x.senderType === 'host' && !x.replyTo);
  return `<div class="card"><div class="wb-note">Mode: <b>${m.mode === 'boss' ? 'BOSS-managed Q&A' : m.mode === 'provider' ? 'Webinar.gg chat sync' : 'Off'}</b> · Webinar.gg chat capability: <b>${e(m.chatCapability)}</b>.
    ${m.mode === 'boss' ? 'Replies typed here are sent from BOSS and shown on the website as the Freedom LifeX team\'s, never as Webinar.gg replies.' : ''}</div>
    ${w.canRun ? `<div style="margin-top:8px">${area('Announcement to everyone (shown to all participants)', 'wqAll', '')}<button class="btn sm" onclick="Webinars.reply('',true)">Post to all</button></div>` : ''}</div>
    <div class="card">${qs.length ? qs.map(q => `<div class="wb-msg${q.hidden ? '" style="opacity:.5' : ''}"><b>${e(q.name || 'Participant')}</b> <span class="wb-note">${e(when(q.sentAt, w.timezone))} · ${e(q.provider)}</span>
      <div style="white-space:pre-wrap">${e(q.text)}</div>
      ${replies(q.id).map(r => `<div class="wb-msg host"><b>${e(r.byName || 'Host')}</b> <span class="wb-note">${e(when(r.sentAt, w.timezone))} · ${r.provider === 'boss' ? 'via BOSS' : e(r.provider)}${r.public ? ' · shown to all' : ''}</span><div>${e(r.text)}</div></div>`).join('')}
      ${w.canRun && !q.hidden ? `<div class="wb-actions" style="margin-top:6px"><input id="wqR_${e(q.id)}" placeholder="Reply…" style="flex:1;min-width:200px">
        <label class="wb-note"><input type="checkbox" id="wqP_${e(q.id)}"> show to all</label><button class="btn sm" onclick="Webinars.reply('${e(q.id)}')">Reply</button><button class="btn ghost sm" onclick="Webinars.hide('${e(q.id)}')">Hide</button></div>` : ''}</div>`).join('')
      : '<div class="wb-note">No questions yet.</div>'}
    ${pub.length ? '<div class="section-title">Announcements</div>' + pub.map(r => `<div class="wb-msg host">${e(r.text)} <span class="wb-note">${e(r.byName || '')} · ${e(when(r.sentAt, w.timezone))}</span></div>`).join('') : ''}</div>`;
}
function breakdown(title, o){
  const keys = Object.keys(o || {});
  return `<div><div class="section-title">${e(title)}</div><table><thead><tr><th></th><th>Registered</th><th>Verified</th><th>Attended</th><th>Minutes</th></tr></thead><tbody>
    ${keys.map(k => `<tr><td>${e(k)}</td><td>${o[k].registrations}</td><td>${o[k].verified}</td><td>${o[k].attended}</td><td>${Math.round(o[k].seconds / 60)}</td></tr>`).join('') || '<tr><td colspan="5" class="wb-note">—</td></tr>'}</tbody></table></div>`;
}
function misHtml(m, w){
  if(!m) return '<div class="card">Working out the MIS…</div>';
  if(!m.ok) return `<div class="card">${e(m.message)}</div>`;
  const r = m.reconciliation;
  return `<div class="card">${kpis([['Registrations', m.registrations], ['Verified', m.verified], ['Verification rate %', m.verificationRate], ['Attended', m.attended], ['Absent', m.absent],
      ['Attendance rate %', m.attendanceRate], ['Average minutes', m.averageMinutes], ['Average attendance %', m.averagePercent]])}
    <div class="wb-actions" style="margin-top:10px"><button class="btn sm" onclick="Webinars.exportMis()">⬇ Excel export</button></div>
    <div class="wb-note">Status: ${Object.entries(m.status || {}).map(([k, v]) => e(k) + ' ' + v).join(' · ') || '—'}.
      Reconciliation: ${r.attendanceEvents} matched events, ${r.unmatchedEvents} unmatched; ${Math.round(r.secondsFromEvents / 60)} minutes from events = ${Math.round(r.secondsInRecords / 60)} minutes in the records${r.secondsFromEvents === r.secondsInRecords ? ' ✓' : ' ✗'}.</div></div>
    <div class="card wb-grid">${breakdown('By source', m.bySource)}${breakdown('By branch', m.byBranch)}${breakdown('New and existing', m.byLink)}</div>`;
}
function auditHtml(){
  const a = S.audit;
  if(!a) return '<div class="card">Reading history…</div>';
  return `<div class="card"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead><tbody>${(a.audit || []).map(x => `<tr><td>${e(when(x.at))}</td><td>${e(x.actorName)}</td><td>${e(x.action)}</td><td>${e(x.detail || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="wb-note">Nothing yet.</td></tr>'}</tbody></table></div>`;
}
function misAll(){
  const m = S.allMis;
  if(!m){ call('GET', '/api/admin/webinars-mis').then(x => { S.allMis = x; paint(); }); return '<div class="card">Working out the MIS…</div>'; }
  if(!m.ok) return `<div class="card">${e(m.message)}</div>`;
  const t = m.totals;
  return `<div class="card">${kpis([['Webinars', t.webinars], ['Registrations', t.registrations], ['Verified', t.verified], ['Attended', t.attended], ['Absent', t.absent], ['Hours attended', Math.round(t.totalSeconds / 360) / 10]])}
    <div style="margin-top:10px"><button class="btn sm" onclick="Webinars.exportAll()">⬇ Excel export</button></div></div>
    <div class="card wb-scroll"><table><thead><tr><th>Webinar</th><th>Date</th><th>Registered</th><th>Verified</th><th>Verification %</th><th>Attended</th><th>Absent</th><th>Attendance %</th><th>Avg min</th><th>Avg %</th></tr></thead><tbody>
    ${m.webinars.map(x => `<tr><td><a href="#" onclick="Webinars.open('${e(x.webinarId)}','mis');return false">${e(x.title)}</a></td><td>${e(when(x.startsAt, x.timezone))}</td><td>${x.registrations}</td><td>${x.verified}</td><td>${x.verificationRate}</td>
      <td>${x.attended}</td><td>${x.absent}</td><td>${x.attendanceRate}</td><td>${x.averageMinutes}</td><td>${x.averagePercent}</td></tr>`).join('') || '<tr><td colspan="10" class="wb-note">No published webinars yet.</td></tr>'}</tbody></table></div>`;
}
function logsHtml(){
  const l = S.logs;
  if(!l){ loadLogs(); return '<div class="card">Reading the logs…</div>'; }
  if(!l.ok) return `<div class="card">${e(l.message)}</div>`;
  return `<div class="card">${kpis(Object.entries(l.counts).map(([k, v]) => [k, v]))}
    <div class="wb-note" style="margin-top:6px">Last success: ${Object.entries(l.lastSuccess || {}).map(([k, v]) => e(k) + ' ' + e(when(v))).join(' · ') || 'none yet'}. Failed mail is retried by itself with a growing wait (up to 5 times), then waits here as Needs Review.</div>
    <div class="row" style="gap:8px;margin-top:8px"><select id="wlgStatus" onchange="Webinars.logFilter()"><option value="">All</option>${['Pending', 'Synced', 'Failed', 'Needs Review'].map(s => `<option ${S.logStatus === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <button class="btn ghost sm" onclick="Webinars.logFilter()">↻ Refresh</button></div></div>
    <div class="card wb-scroll"><table><thead><tr><th>When</th><th>Provider</th><th>Event</th><th>Webinar</th><th>Registration</th><th>Event ID</th><th>Status</th><th>Retries</th><th>Error</th><th></th></tr></thead><tbody>
    ${l.logs.map(x => `<tr><td>${e(when(x.at))}</td><td>${e(x.provider)} ${x.direction === 'in' ? '⬇' : '⬆'}</td><td>${e(x.eventType || '')}${x.note ? '<div class="wb-note">' + e(x.note) + '</div>' : ''}</td><td>${e(x.webinarId || '')}</td>
      <td>${e(x.registrationId || '')}</td><td>${e(x.externalEventId || '')}</td><td>${badge(x.status, SYNC_CLS[x.status])}</td><td>${x.retryCount || 0}</td><td>${e(x.lastError || '')}</td>
      <td>${x.status !== 'Synced' ? `<button class="btn ghost sm" onclick="Webinars.retry('${e(x.id)}')">Retry</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="10" class="wb-note">Nothing logged.</td></tr>'}</tbody></table></div>`;
}
async function loadLogs(){ const q = S.logStatus ? '?status=' + encodeURIComponent(S.logStatus) : ''; S.logs = await call('GET', '/api/admin/webinar-logs' + q); paint(); }
function settingsHtml(){
  const s = (S.me && S.me.settings) || {};
  const hook = location.origin + '/api/integrations/webinar-gg/webhook';
  return `<div class="card"><div class="wb-grid">${field('Webinar website address (its join and verify pages live here)', 'wsSite', s.siteUrl, 'text')}
    <label class="wb-f">BOSS address used in emailed join links<input id="wsBoss" type="text" value="${e(s.bossUrl || '')}" placeholder="${e(S.me.linkBase || 'https://one.freedomlifex.co.in')}">
      <span class="wb-note" style="display:block;margin-top:3px">${s.bossUrl ? 'Saved.' : S.me.linkBase ? 'Not saved — links use ' + e(S.me.linkBase) + ' (the server\u2019s public address). Save to fix it here.' : '<b style="color:var(--danger,#b91c1c)">Not set — join links cannot be built. Enter the address people use to open BOSS and Save.</b>'}</span></label>${field('Default time zone', 'wsTz', s.defaultTimezone, 'text')}</div>
    <button class="btn primary sm" onclick="Webinars.saveSettings()">Save</button></div>
    <div class="card"><div class="section-title" style="margin-top:0">Website API</div><div class="wb-note">The website reads <code>GET /api/public/webinars</code> and <code>/api/public/webinars/:slug</code>, registers with
      <code>POST /api/public/webinars/:id/register</code>, verifies with <code>POST /api/public/registrations/:id/verify</code> and joins with <code>POST /api/public/webinars/:id/join</code>.
      Allowed website origins are set on the server (WEBINAR_SITE_ORIGINS). See docs/WEBINARS.md.</div></div>
    <div class="card"><div class="section-title" style="margin-top:0">Webinar.gg webhook</div><div class="wb-note">Address: <code>${e(hook)}</code>. Signed with HMAC-SHA256 over “timestamp.body”
      (headers X-Webinar-Timestamp and X-Webinar-Signature). Status: <b>${S.me.webhookSet ? 'a secret is set' : 'not set up'}</b>.</div>
      ${S.secret ? `<div class="wb-msg">New secret — copy it now, it is not shown again: <code>${e(S.secret)}</code></div>` : ''}
      <button class="btn sm" onclick="Webinars.newSecret()">${S.me.webhookSet ? 'Replace the secret' : 'Create a secret'}</button></div>`;
}

/* ---- actions ---- */
const W = {
  view, tab(k){ S.tab = k; S.sel = null; S.w = null; if(k === 'mis') S.allMis = null; if(k === 'logs') S.logs = null; paint(); },
  back(){ S.sel = null; S.w = null; paint(); },
  open(id, sub){ S.tab = 'webinars'; S.sel = id; S.w = (S.list || []).find(w => w.id === id) || null; S.sub = sub || 'setup'; S.regs = S.att = S.msgs = S.mis = S.audit = null; paint(); loadSub(); },
  create(){ S.tab = 'webinars'; S.sel = ''; S.w = null; S.sub = 'setup'; paint(); },
  sub(k){ S.sub = k; paint(); loadSub(); },
  async saveSetup(){
    const isNew = S.sel === '';
    const speakers = lines('wbSpeakers').map(p => ({name: p[0], title: p[1] || '', bio: p[2] || ''}));
    const body = {title: val('wbTitle'), timezone: val('wbTz'), startsAt: val('wbStart'), endsAt: val('wbEnd'), regOpensAt: val('wbRegOpen'), regClosesAt: val('wbRegClose'),
      capacity: Number(val('wbCap') || 0), audience: val('wbAudience') || 'pps', banner: val('wbBanner'), description: val('wbDesc'), speakers,
      hosts: Array.from(document.querySelectorAll('.wbHost:checked')).map(x => x.value)};
    if(isNew && !body.content) body.content = {speakers};
    if(!isNew) body.version = S.w.version;
    const r = isNew ? await call('POST', '/api/admin/webinars', body) : await call('PATCH', '/api/admin/webinars/' + encodeURIComponent(S.sel), body);
    if(!r.ok) return msg(r.message || 'Not saved.', true);
    msg(isNew ? 'Created ' + r.webinar.id + ' (Draft).' : 'Saved.');
    S.sel = r.webinar.id; S.w = r.webinar; await load();
  },
  async saveContent(){
    const content = {publicTitle: val('wcTitle'), ctaRegister: val('wcCtaR'), ctaJoin: val('wcCtaJ'), banner: val('wcBanner'), thumbnail: val('wcThumb'), shareImage: val('wcShare'),
      seoTitle: val('wcSeoT'), seoDescription: val('wcSeoD'), publicDescription: val('wcDesc'), consentText: val('wcConsent'),
      speakers: lines('wcSpeakers').map(p => ({name: p[0], title: p[1] || '', bio: p[2] || '', photo: p[3] || ''})),
      agenda: lines('wcAgenda').map(p => ({time: p.length > 1 ? p[0] : '', item: p.length > 1 ? p.slice(1).join(' | ') : p[0]})),
      faqs: lines('wcFaqs').map(p => ({q: p[0], a: p.slice(1).join(' | ')}))};
    await W._patch({content}, 'Website content saved — the website shows it now.');
  },
  async saveLive(){
    const caps = {}; ['api', 'roomApi', 'tokenAccess', 'webhooks', 'attendanceReport', 'chat', 'youtubeInRoom'].forEach(k => { caps[k] = val('wlCap_' + k); });
    await W._patch({integration: {setupMode: val('wlMode'), roomId: val('wlRoom'), roomUrl: val('wlUrl'), youtubeVideoId: val('wlYt'), embedUrl: val('wlEmbed'),
      providerStatus: val('wlStatus'), notes: val('wlNotes'), capabilities: caps}, qa: {mode: val('wlQa'), open: chk('wlQaOpen')}}, 'Saved.');
  },
  addReminder(){ S.w.reminders = (S.w.reminders || []).concat([{id: '', offsetMinutes: 30, enabled: true, subject: 'Starting soon: {title}', body: 'Dear {name},\n\n"{title}" starts at {when}.\n\nJoin: {joinLink}'}]); paint(); },
  dropReminder(i){ S.w.reminders.splice(i, 1); paint(); },
  async saveReminders(){
    const list = (S.w.reminders || []).map((r, i) => ({id: val('wrId' + i), offsetMinutes: Number(val('wrOff' + i)), enabled: chk('wrOn' + i), subject: val('wrSub' + i), body: val('wrBody' + i)}));
    await W._patch({reminders: list}, 'Reminders saved.');
  },
  async saveRules(){
    await W._patch({attendanceRules: {measure: val('waMeasure'), attendedMinPercent: val('waAtt'), partialMinPercent: val('waPart')}}, 'Rules saved.');
    S.att = null; loadSub();
  },
  async _patch(b, ok){
    b.version = S.w.version;
    const r = await call('PATCH', '/api/admin/webinars/' + encodeURIComponent(S.sel), b);
    if(!r.ok){ if(r.webinar) S.w = r.webinar; paint(); return msg(r.message || 'Not saved.', true); }
    S.w = r.webinar; msg(ok); await load();
  },
  async act(id, what){
    if(what === 'cancel'){ const why = prompt('Cancel this webinar? It comes off the website and nobody can join. Reason (optional):'); if(why === null) return; var reason = why; }
    else if(what === 'end' && !confirm('Mark this webinar as ended?')) return;
    const r = await call('POST', '/api/admin/webinars/' + encodeURIComponent(id) + '/' + what, {reason});
    if(!r.ok) return msg(r.message || 'Not done.', true);
    msg({publish: 'Published — it is on the website.', unpublish: 'Unpublished.', cancel: 'Cancelled.', end: 'Marked as ended.'}[what]);
    await load();
  },
  async session(id, state){
    const r = await call('POST', '/api/admin/webinars/' + encodeURIComponent(id) + '/session', {state});
    if(!r.ok) return msg(r.message || 'Not done.', true);
    msg('Session: ' + state); await load();
  },
  regFilter(){ S.regQ = val('wbRegQ') || ''; S.regV = val('wbRegV') || ''; S.regs = null; paint(); loadSub(); },
  async regAct(rid, act){
    if(act === 'cancel' && !confirm('Cancel this registration? The person can no longer join.')) return;
    const r = await call('POST', '/api/admin/webinar-registrations/' + encodeURIComponent(rid) + '/' + act);
    if(!r.ok) return msg(r.message || 'Not done.', true);
    msg(act === 'resend' ? (r.mailSent ? 'Sent.' : 'The mail could not be sent; it is in the integration log.') : 'Done.');
    S.regs = null; loadSub(); load();
  },
  async participant(rid){
    const r = await call('GET', '/api/admin/webinar-registrations/' + encodeURIComponent(rid));
    if(!r.ok) return msg(r.message || 'Not found.', true);
    const g = r.registration, a = r.attendance, rec = r.record;
    const openRec = rec ? `<a href="#" onclick="closeModal();navigate('${rec.type === 'Client' ? 'cms' : rec.type === 'PPS prospect' ? 'pps' : 'lms'}','${e(rec.id)}');return false">${e(rec.type)} ${e(rec.id)} — ${e(rec.name)}</a>` : '—';
    const html = `<div class="wb"><div class="wb-grid"><div><b>${e(g.name)}</b><div class="wb-note">${e(g.email)} · ${e(g.mobile)}${g.city ? ' · ' + e(g.city) : ''}</div></div>
      <div>BOSS record: ${openRec}${rec ? `<div class="wb-note">Owner ${e(rec.owner || '—')} · ${e(rec.branch || '—')}${rec.stage ? ' · PPS stage ' + e(rec.stage) : ''}${g.prospectCreated ? ' · ' + (g.ppsId ? 'PPS prospect' : 'lead') + ' created by this registration' : ' · matched on ' + e(g.matchedOn)}</div>` : ''}</div>
      <div>Webinar: <b>${e(r.webinar.title)}</b><div class="wb-note">${e(g.id)} · ${e(g.status)} · ${e(g.verification)}${g.verifiedAt ? ' ' + e(when(g.verifiedAt)) : ''} · consent v${e(g.consentVersion)} at ${e(when(g.consentAt))}</div></div>
      <div>Attendance: <b>${e(a.status)}</b><div class="wb-note">${mins(a.totalSeconds)} · ${a.percentage}% · ${a.rejoinCount} re-entries · ${e(a.syncStatus)}</div></div></div>
      <div class="section-title">Registration and verification events</div><table><tbody>${r.history.map(h => `<tr><td>${e(when(h.at))}</td><td>${e(h.event)}</td><td>${e(h.detail || '')}</td></tr>`).join('')}</tbody></table>
      <div class="section-title">Join access</div><table><tbody>${r.access.map(h => `<tr><td>${e(when(h.at))}</td><td>${h.ok ? '✅ granted' : '⛔ ' + e(h.reason)}</td></tr>`).join('') || '<tr><td class="wb-note">No join attempts.</td></tr>'}</tbody></table>
      <div class="section-title">Attendance events</div><table><tbody>${r.events.map(v => `<tr><td>${e(v.type)}</td><td>${e(when(v.at))}</td><td>${e(v.source)}</td><td>${e(v.matchedBy || v.problem || '')}</td></tr>`).join('') || '<tr><td class="wb-note">None.</td></tr>'}</tbody></table>
      <div class="section-title">Follow-ups</div>${r.followUps.map(t => `<div>${e(t.id)} · ${e(t.status)} · due ${e(t.dueDate)} — ${e(t.description)}</div>`).join('') || '<div class="wb-note">None yet.</div>'}
      <div class="section-title">Other webinars</div>${r.otherRegistrations.map(o => `<div>${e(o.webinarTitle)} · ${e(o.verification)} · ${o.attendance ? e(o.attendance.status) : ''}</div>`).join('') || '<div class="wb-note">None.</div>'}</div>`;
    openModal('Participant · ' + e(g.name), html, '<button class="btn" onclick="closeModal()">Close</button>', {wide: true});
  },
  async importFile(input){
    const f = input.files && input.files[0]; if(!f) return;
    let rows = [];
    try {
      let table;
      if(/\.csv$/i.test(f.name)){ const p = parseCSV(await f.text()); table = [p.headers].concat(p.rows); }
      else { const sh = await xlsxSheets(new Uint8Array(await f.arrayBuffer())); table = (sh[0] || {rows: []}).rows; }
      const head = (table[0] || []).map(h => String(h || '').toLowerCase());
      const col = res => head.findIndex(h => res.some(re => re.test(h)));
      const ci = {reg: col([/registration/, /^reg/]), email: col([/e-?mail/]), join: col([/join|entry|in time|start/]), leave: col([/leave|exit|out time|end/])};
      if(ci.join < 0 || (ci.reg < 0 && ci.email < 0)) return msg('The sheet needs a Join time column and a Registration ID or Email column.', true);
      const cell = (r, i) => { if(i < 0) return ''; const v = r[i]; return v instanceof Date ? v.toISOString() : v == null ? '' : String(v); };
      rows = table.slice(1).filter(r => r && r.some(x => String(x == null ? '' : x).trim())).map(r => ({registrationId: cell(r, ci.reg), email: cell(r, ci.email), joinAt: cell(r, ci.join), leaveAt: cell(r, ci.leave)}));
    } catch(x){ return msg('The file could not be read: ' + x.message, true); }
    finally { input.value = ''; }
    const r = await call('POST', '/api/admin/webinars/' + encodeURIComponent(S.sel) + '/attendance/import', {fileName: f.name, rows});
    if(!r.ok) return msg(r.message || 'Not imported.', true);
    const b = r.batch;
    msg(b.kept + ' kept · ' + b.duplicates + ' already imported · ' + b.needsReview + ' to review · ' + b.rejected.length + ' rejected' + (b.rejected.length ? ' (row ' + b.rejected.slice(0, 5).map(x => x.row + ': ' + x.reason).join('; ') + ')' : ''));
    S.att = null; loadSub(); load();
  },
  manualEvent(){
    const regs = ((S.att && S.att.rows) || []);
    openModal('Enter join / leave by hand', `<div class="wb"><div class="wb-note">For a provider that gives neither webhooks nor a report: from the host's own provider screen.</div>
      <label class="wb-f">Participant<select id="wmReg">${regs.map(r => `<option value="${e(r.registrationId)}">${e(r.name)} — ${e(r.registrationId)}</option>`).join('')}</select></label>
      <label class="wb-f">Event<select id="wmType"><option value="join">Joined</option><option value="leave">Left</option></select></label>
      <label class="wb-f">Time (${e(S.w.timezone)})<input id="wmAt" type="datetime-local"></label></div>`,
      `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" onclick="Webinars.saveManual()">Save</button>`);
  },
  async saveManual(){
    const local = val('wmAt'); if(!local) return msg('Give the time.', true);
    const r = await call('POST', '/api/admin/webinars/' + encodeURIComponent(S.sel) + '/attendance/event', {registrationId: val('wmReg'), type: val('wmType'), at: local, local: true});
    if(!r.ok) return msg(r.message || 'Not saved.', true);
    closeModal(); msg('Saved.'); S.att = null; loadSub(); load();
  },
  async resolveEvent(id, discard){
    let b;
    if(discard){ const why = prompt('Why set this event aside?'); if(why === null) return; b = {discard: true, reason: why}; }
    else { const reg = prompt('Registration ID to match this event to:'); if(!reg) return; b = {registrationId: reg.trim()}; }
    const r = await call('POST', '/api/admin/webinar-events/' + encodeURIComponent(id) + '/resolve', b);
    if(!r.ok) return msg(r.message || 'Not done.', true);
    S.att = null; loadSub(); load();
  },
  async followups(id){
    const who = prompt('Create follow-up tasks for whom? Type attended, absent or all.', 'all'); if(!who) return;
    const r = await call('POST', '/api/admin/webinars/' + encodeURIComponent(id) + '/followups', {who: who.trim().toLowerCase()});
    if(!r.ok) return msg(r.message || 'Not done.', true);
    msg(r.created + ' follow-up task(s) created in DST for the owners' + (r.skipped ? '; ' + r.skipped + ' already had one or have no owner' : '') + '.');
  },
  async reply(qid, all){
    const text = qid ? val('wqR_' + qid) : val('wqAll');
    if(!String(text || '').trim()) return;
    const r = await call('POST', '/api/admin/webinars/' + encodeURIComponent(S.sel) + '/messages', {text, replyTo: qid || undefined, public: all || chk('wqP_' + qid)});
    if(!r.ok) return msg(r.message || 'Not sent.', true);
    S.msgs = null; loadSub();
  },
  async hide(id){ const r = await call('POST', '/api/admin/webinars/' + encodeURIComponent(S.sel) + '/messages', {hide: id}); if(!r.ok) return msg(r.message, true); S.msgs = null; loadSub(); },
  logFilter(){ S.logStatus = val('wlgStatus') || ''; S.logs = null; paint(); },
  async retry(id){ const r = await call('POST', '/api/admin/webinar-logs/' + encodeURIComponent(id) + '/retry'); msg(r.ok ? (r.synced ? 'Synced.' : 'Still failing: ' + (r.log && r.log.lastError)) : r.message, !r.ok); S.logs = null; paint(); },
  async saveSettings(){
    const r = await call('PUT', '/api/admin/webinar-settings', {siteUrl: val('wsSite'), bossUrl: val('wsBoss'), defaultTimezone: val('wsTz')});
    if(!r.ok) return msg(r.message, true);
    msg('Saved.'); S.me.settings = r.settings; if(r.linkBase !== undefined) S.me.linkBase = r.linkBase; paint();
  },
  async newSecret(){
    if(S.me.webhookSet && !confirm('Replace the webhook secret? The provider must be given the new one.')) return;
    const r = await call('PUT', '/api/admin/webinar-settings', {newWebhookSecret: true});
    if(!r.ok) return msg(r.message, true);
    S.secret = r.webhookSecret; S.me.webhookSet = true; paint();
  },
  exportRegs(){ const r = S.regs; if(!r || !r.ok) return; xl('Registrations', ['Registration ID', 'Webinar ID', 'Name', 'Email', 'Mobile', 'PPS ID', 'Lead ID', 'Client ID', 'New record', 'Verification', 'Registered', 'Source', 'Status', 'Attendance', 'Minutes'],
    r.registrations.map(x => [x.id, x.webinarId, x.name, x.email, x.mobile, x.ppsId, x.leadId, x.clientId, x.prospectCreated ? 'Yes' : 'No', x.verification, x.registeredAt, x.source, x.status,
      x.attendance ? x.attendance.status : '', x.attendance ? Math.round(x.attendance.totalSeconds / 6) / 10 : ''])); },
  exportAtt(){ const a = S.att; if(!a || !a.ok) return; xl('Attendance', ['Registration ID', 'Name', 'Email', 'Verification', 'First join', 'Last leave', 'Re-entries', 'Minutes', 'Attendance %', 'Status', 'Sync status'],
    a.rows.map(r => [r.registrationId, r.name, r.email, r.verification, r.firstJoinAt || '', r.lastLeaveAt || '', r.rejoinCount, Math.round(r.totalSeconds / 6) / 10, r.percentage, r.status, r.syncStatus])); },
  exportMis(){
    const m = S.mis; if(!m || !m.ok) return;
    const brk = (name, o) => ({name, cols: ['Group', 'Registered', 'Verified', 'Attended', 'Minutes'], rows: Object.entries(o).map(([k, v]) => [k, v.registrations, v.verified, v.attended, Math.round(v.seconds / 60)])});
    aiDownload(xlsxBuild([{name: 'Summary', cols: ['Measure', 'Value'], rows: [['Webinar', m.title], ['Webinar ID', m.webinarId], ['Registrations', m.registrations], ['Cancelled', m.cancelled], ['Verified', m.verified],
      ['Unverified', m.unverified], ['Attended', m.attended], ['Absent', m.absent], ['Verification rate %', m.verificationRate], ['Attendance rate %', m.attendanceRate], ['Average minutes', m.averageMinutes], ['Average attendance %', m.averagePercent]]},
      {name: 'Participants', cols: ['Registration ID', 'Name', 'Email', 'Mobile', 'Source', 'Branch', 'Linked', 'PPS ID', 'Lead ID', 'Client ID', 'Verification', 'Registered', 'Status', 'Minutes', '%', 'Re-entries', 'First join', 'Last leave', 'Sync'],
        rows: m.rows.map(r => [r.registrationId, r.name, r.email, r.mobile, r.source, r.branch, r.link, r.ppsId, r.leadId, r.clientId, r.verification, r.registeredAt, r.status, r.minutes, r.percentage, r.rejoins, r.firstJoinAt || '', r.lastLeaveAt || '', r.syncStatus])},
      brk('By source', m.bySource), brk('By branch', m.byBranch), brk('New vs existing', m.byLink)]), 'Webinar-MIS-' + m.webinarId + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  },
  exportAll(){ const m = S.allMis; if(!m || !m.ok) return; xl('Webinar MIS', ['Webinar ID', 'Title', 'Starts', 'Registered', 'Verified', 'Verification %', 'Attended', 'Absent', 'Attendance %', 'Average minutes', 'Average %'],
    m.webinars.map(x => [x.webinarId, x.title, x.startsAt, x.registrations, x.verified, x.verificationRate, x.attended, x.absent, x.attendanceRate, x.averageMinutes, x.averagePercent])); },
  _state: () => S,
  /* Is this person a host of some webinar (for the rail, before the page has been opened).
     Asked of the server once a sign-in; the rail is drawn again if the answer is yes. */
  isHost(){
    const who = (typeof currentUser !== 'undefined' && currentUser) || '';
    if(H.who !== who){ H.who = who; H.yes = false; H.asked = false; }
    if(!H.asked && who){ H.asked = true;
      call('GET', '/api/admin/webinars/me').then(r => { if(r.ok && (r.hostOf || []).length && H.who === who){ H.yes = true; if(typeof render === 'function') render(); } }).catch(() => {}); }
    return H.yes;
  },
};
const H = {who: null, yes: false, asked: false};
function xl(name, cols, rows){ aiDownload(xlsxBuild([{name, cols, rows}]), name.replace(/\s+/g, '-') + '-' + new Date().toISOString().slice(0, 10) + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); }
window.Webinars = W;
})();
