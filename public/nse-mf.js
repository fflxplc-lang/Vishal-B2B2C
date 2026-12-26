/* NSE MF INVEST — the BOSS screen for the firm's NSE NMF II account
   (server half: nse-mf.js). Administrators only.

   Overview · Orders · SIPs · Reports · Place order · Placed from BOSS · NAV · Settings.
   The reports are read-only. Orders are placed only from the Place order tab, after a review step
   (26-12-2026); people who can edit transactions but are not administrators see only those two tabs. The
   API Secret and License Key go in once and never come back to a browser. */
(function(){
'use strict';
const S = {ov: null, tab: 'overview', orders: null, sips: null, nav: null, q: '', match: '', status: '', busy: false, err: '',
  from: '', to: '', navQ: '', reports: null, rep: '', repData: null, open: ''};
const e = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])));
const hdr = () => Object.assign({'Content-Type': 'application/json'}, typeof apiHeaders === 'function' ? apiHeaders() : {});
async function call(method, url, body){
  const r = await fetch(url, {method, headers: hdr(), body: body === undefined ? undefined : JSON.stringify(body)});
  const j = await r.json().catch(() => ({}));
  return Object.assign({status: r.status}, j, {ok: r.ok && j.ok !== false});
}
const nf = v => v == null || v === '' || !isFinite(v) ? '—' : Number(v).toLocaleString('en-IN', {maximumFractionDigits: 2});
const when = iso => { if(!iso) return '—'; try { return new Date(iso).toLocaleString('en-IN', {timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'}); } catch(x){ return iso; } };
const dmy = ymd => ymd ? ymd.slice(8, 10) + '-' + ymd.slice(5, 7) + '-' + ymd.slice(0, 4) : '—';
const val = id => { const el = document.getElementById(id); return el ? el.value : ''; };
const chk = id => { const el = document.getElementById(id); return !!(el && el.checked); };
const ymd = d => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
function toast(t, bad){
  let el = document.getElementById('nseToast');
  if(!el){ el = document.createElement('div'); el.id = 'nseToast'; el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:99999;max-width:90vw;padding:10px 16px;border-radius:8px;color:#fff;font-size:13.5px;box-shadow:0 4px 14px rgba(0,0,0,.2)';
    document.body.appendChild(el); }
  el.style.background = bad ? '#b91c1c' : '#164b5e'; el.textContent = t; el.style.display = 'block';
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.style.display = 'none'; }, bad ? 9000 : 3500);
}
function css(){
  if(document.getElementById('nseCss')) return;
  const st = document.createElement('style'); st.id = 'nseCss';
  st.textContent = `.nse .nse-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
  .nse .nse-tab{padding:7px 12px;border-radius:8px;border:1px solid var(--line,#e5e7eb);background:var(--card,#fff);color:var(--text,#111);cursor:pointer;font-size:13.5px}
  .nse .nse-tab.on{background:var(--navy,#164b5e);color:#fff;border-color:transparent}
  .nse .nse-kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:12px}
  .nse .nse-kpi{border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:10px 12px;background:var(--card,#fff)}
  .nse .nse-kpi b{display:block;font-size:20px;color:var(--text,#111)} .nse .nse-kpi span{font-size:12.5px;color:var(--muted,#555)}
  .nse .nse-f{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--muted,#555);min-width:0}
  .nse .nse-f input,.nse .nse-f select{padding:7px 9px;border:1px solid var(--line,#d1d5db);border-radius:7px;background:var(--card,#fff);color:var(--text,#111);font-size:14px;max-width:100%}
  .nse .nse-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
  .nse .nse-row{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px}
  .nse .nse-note{font-size:12.5px;color:var(--muted,#555)}
  .nse .nse-ok{color:#047857} .nse .nse-bad{color:#b91c1c}
  .nse .nse-scroll{overflow-x:auto} .nse table{border-collapse:collapse;width:100%;font-size:13px}
  .nse th,.nse td{padding:6px 8px;border-bottom:1px solid var(--line,#e5e7eb);text-align:left;vertical-align:top;white-space:nowrap}
  .nse th{color:var(--muted,#555);font-weight:600} .nse td.num{text-align:right}
  .nse .nse-b{display:inline-block;padding:1px 7px;border-radius:9px;font-size:12px;background:#e5e7eb;color:#111}
  .nse .nse-b.g{background:#d1fae5;color:#065f46} .nse .nse-b.r{background:#fee2e2;color:#991b1b} .nse .nse-b.a{background:#fef3c7;color:#92400e}
  .nse ol li{margin:4px 0}`;
  document.head.appendChild(st);
}
const badge = s => { const v = String(s || '—'); const cls = /invalid|reject|cxl|cancel|fail/i.test(v) ? 'r' : /valid|active|allot|success|live/i.test(v) ? 'g' : 'a'; return `<span class="nse-b ${cls}">${e(v)}</span>`; };
function clientCell(r){
  if(r.clientId) return `<a href="#" onclick="NseMf.openClient('${e(r.clientId)}');return false">${e(r.clientName)}</a> <span class="nse-note">by ${e(r.matchedOn)}</span>`;
  return `<span class="nse-b a" title="No BOSS client has UCC No. ${e(r.client_code)}, or this email or mobile">Not matched</span>`;
}

async function load(){
  S.err = '';
  const r = await call('GET', '/api/nse-mf/overview');
  if(!r.ok){ S.err = r.message || ('Could not load NSE MF Invest (' + r.status + ')'); S.ov = null; }
  else S.ov = r;
  rerender();
}
async function loadList(kind){
  const p = new URLSearchParams();
  if(S.q) p.set('q', S.q); if(S.match) p.set('match', S.match); if(S.status) p.set('status', S.status);
  if(S.from) p.set('from', S.from); if(S.to) p.set('to', S.to);
  const r = await call('GET', '/api/nse-mf/' + kind + '?' + p.toString());
  S[kind] = r.ok ? r : {rows: [], total: 0, err: r.message};
  rerender();
}
async function loadNav(){
  const r = await call('GET', '/api/nse-mf/nav?q=' + encodeURIComponent(S.navQ || ''));
  S.nav = r.ok ? r : {rows: [], total: 0, err: r.message};
  rerender();
}
async function loadReports(){
  const r = await call('GET', '/api/nse-mf/reports');
  S.reports = r.ok ? r.reports : [];
  if(!S.rep && S.reports.length) S.rep = (S.reports.find(x => x.rows) || S.reports[0]).key;
  rerender();
}
async function loadReport(){
  const p = new URLSearchParams();
  if(S.q) p.set('q', S.q); if(S.match) p.set('match', S.match); if(S.status) p.set('status', S.status);
  if(S.from) p.set('from', S.from); if(S.to) p.set('to', S.to);
  const r = await call('GET', '/api/nse-mf/reports/' + encodeURIComponent(S.rep) + '?' + p.toString());
  S.repData = r.ok ? r : {rows: [], total: 0, cols: [], statuses: [], err: r.message};
  rerender();
}
function rerender(){ if(typeof currentView !== 'undefined' && currentView === 'nsemf' && typeof render === 'function') render(); }

function tabs(){
  const t = S.placer ? [['place', 'Place order'], ['placed', 'Placed from BOSS']]
    : [['overview', 'Overview'], ['orders', 'Orders'], ['sips', 'SIPs'], ['reports', 'Reports'], ['place', 'Place order'], ['placed', 'Placed from BOSS'], ['nav', 'NAV'], ['settings', 'Settings']];
  return `<div class="nse-tabs" role="tablist">${t.map(([k, l]) => `<button class="nse-tab ${S.tab === k ? 'on' : ''}" role="tab" aria-selected="${S.tab === k}" onclick="NseMf.tab('${k}')">${l}</button>`).join('')}</div>`;
}
function setupSteps(st){
  const done = (b) => b ? '<span class="nse-ok">✓</span>' : '○';
  return `<div class="card" style="margin-bottom:12px"><div class="section-title" style="margin-top:0">Getting connected</div>
    <ol class="nse-note" style="font-size:13.5px;padding-left:20px">
      <li>${done(st.lastTestOk)} Ask NSE (support@nseinvest.com) to register <b>this server’s public IP address</b> against your API login, for UAT first and then Live. NSE refuses every call from an address it does not know.</li>
      <li>${done(!st.missing.length)} Enter the four values NSE sent you under <b>Settings</b>: Login User ID, Member Code, API Secret and API Member License Key. The secret and key are encrypted on this server and never shown again.</li>
      <li>${done(st.lastTestOk)} Click <b>Test connection</b>. It asks NSE for today’s orders, which changes nothing.</li>
      <li>${done(st.enabled && st.autoPull)} Tick <b>Enabled</b> and <b>Pull automatically</b>. BOSS then reads orders, SIPs, the other NSE reports and the NAV file every 6 hours. Give each client their NSE client code as <b>UCC No.</b> in CMS so their orders link to them.</li>
    </ol></div>`;
}
function syncCard(sm, st){
  const ls = sm.lastSync, c = ls ? ls.counts : null;
  const line = c ? [
    [c.created, 'new transaction(s)'], [c.linked, 'linked to transactions already in BOSS'], [c.placed, 'placed'], [c.allotted, 'allotted'],
    [c.rejected, 'rejected by NSE'], [c.sipsCreated, 'new SIP(s)'], [c.sipsLinked, 'SIP(s) linked'], [c.sipsStopped, 'SIP(s) stopped'],
    [c.dbtCompleted, 'DBT entr(ies) completed']].filter(([n]) => n).map(([n, l]) => nf(n) + ' ' + l).join(' · ') || 'nothing new' : '';
  return `<div class="card" style="margin-bottom:12px"><div class="section-title" style="margin-top:0">Into BOSS</div>
    <p class="nse-note">${st.syncToBoss ? 'Each pull updates the <b>Transaction Tracker</b>: NSE orders and SIPs of matched clients are added or moved there, which carries them into the client’s profile, AUM, the SIP book, dashboards and reports. An existing DBT entry is completed when NSE allots its order; no new DBT entry is made.'
      : '<span class="nse-bad">Off</span> — pulls stay on this screen. Turn it on under Settings.'}</p>
    ${ls ? `<p style="font-size:13.5px;margin:6px 0">Last update ${e(when(ls.at))}: ${e(line)}.${c.waiting ? ' <span class="nse-note">' + nf(c.waiting) + ' order(s)/SIP(s) wait for their client to be matched (UCC No. in CMS).</span>' : ''}</p>` : ''}
    <button class="btn" ${S.busy || !st.syncToBoss ? 'disabled' : ''} onclick="NseMf.sync()">Sync to BOSS now</button>
    <span class="nse-note">Uses what is already pulled — run it after giving clients their UCC No.</span></div>`;
}
function inBoss(r){ return r.txnId ? `<a href="#" onclick="NseMf.openTxn('${e(r.txnId)}');return false">${e(r.txnStatus || 'Open')}</a>` : '<span class="nse-note">—</span>'; }
function overview(){
  const o = S.ov, sm = o.summary, st = o.settings, lp = sm.lastPull;
  const conn = st.lastTestOk ? `<span class="nse-ok">● Connected</span>` : st.lastTestAt ? `<span class="nse-bad">● Not connected</span>` : '○ Not tested yet';
  const names = Object.assign({orders: 'Orders', sips: 'SIPs', nav: 'NAV'}, ...(sm.reports || []).map(r => ({[r.key]: r.label})));
  const kpi = (v, l) => `<div class="nse-kpi"><b>${e(v)}</b><span>${e(l)}</span></div>`;
  return (st.lastTestOk && st.enabled ? '' : setupSteps(st))
    + `<div class="nse-kpis">${kpi(nf(sm.orders), 'Orders')}${kpi(nf(sm.invalidOrders), 'Invalid / rejected orders')}${kpi(nf(sm.sips), 'SIP / XSIP registrations')}
      ${kpi(nf(sm.activeSips), 'Active SIPs')}${kpi(nf(sm.unmatchedClients), 'NSE client codes not matched to a BOSS client')}${kpi(sm.nav ? nf(sm.nav.schemes) : '—', 'Schemes in the NAV file')}</div>
    <div class="card" style="margin-bottom:12px"><div class="section-title" style="margin-top:0">Pull from NSE</div>
      <p class="nse-note">${conn} · ${st.host ? e(st.host) : ''} · ${st.env === 'live' ? 'Live' : 'UAT'}${st.autoPull && st.enabled ? ' · pulls by itself every 6 hours' : ''}${sm.lastAuto ? ' · last automatic pull ' + e(when(sm.lastAuto)) : ''}</p>
      <div class="nse-row">
        <label class="nse-f">From<input type="date" id="nsePullFrom" value="${e(ymd(new Date(Date.now() - 6 * 86400000)))}"></label>
        <label class="nse-f">To<input type="date" id="nsePullTo" value="${e(ymd(new Date()))}"></label>
        <label class="nse-f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="nsePullOrders" checked> Orders</label>
        <label class="nse-f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="nsePullSips" checked> SIPs</label>
        <label class="nse-f" style="flex-direction:row;align-items:center;gap:6px" title="Mandates, transaction details, 2FA, client authorisation, allotment and redemption statements, step-up, STP and SWP registrations"><input type="checkbox" id="nsePullReports" checked> Other reports</label>
        <label class="nse-f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="nsePullNav" checked> NAV file</label>
        <button class="btn primary" ${S.busy || sm.running ? 'disabled' : ''} onclick="NseMf.pull()">${S.busy || sm.running ? 'Pulling…' : 'Pull now'}</button>
      </div>
      <p class="nse-note">Up to 92 days at a time. NSE answers orders, transaction details, 2FA and client authorisation 7 days, allotment and redemption statements 30 days, and SIPs, mandates and step-up, STP and SWP registrations 31 days per request, so a long range takes several calls.</p></div>
    ${syncCard(sm, st)}
    <div class="card"><div class="section-title" style="margin-top:0">Recent pulls</div>
      ${o.pulls.length ? `<div class="nse-scroll"><table><thead><tr><th>When</th><th>By</th><th>Range</th><th>What</th><th>Calls</th><th>Result</th></tr></thead><tbody>
      ${o.pulls.map(p => `<tr><td>${e(when(p.at))}</td><td>${e(p.by)}</td><td>${e(dmy(p.from))} – ${e(dmy(p.to))}</td><td>${e((p.what || []).join(', '))}</td><td class="num">${nf(p.calls)}</td>
        <td style="white-space:normal">${p.ok ? '<span class="nse-ok">OK</span>' : '<span class="nse-bad">Problem</span>'} ${e(Object.entries(p.counts || {}).map(([k, c]) => (names[k] || k) + ': ' + (c.schemes != null ? c.schemes + ' schemes' : c.new + ' new, ' + c.changed + ' changed')).join(' · '))}
        ${(p.errors || []).length ? '<div class="nse-bad nse-note">' + e(p.errors.join(' · ')) + '</div>' : ''}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="nse-note">Nothing pulled yet.</p>'}</div>`;
}
function filters(kind, statuses){
  return `<div class="nse-row">
    <label class="nse-f" style="flex:1;min-width:180px">Search<input id="nseQ" value="${e(S.q)}" placeholder="Name, client code, scheme, ${kind === 'orders' ? 'order id' : 'registration no.'}, folio" onkeydown="if(event.key==='Enter')NseMf.filter('${kind}')"></label>
    <label class="nse-f">Status<select id="nseStatus"><option value="">All</option>${statuses.map(s => `<option ${S.status === s ? 'selected' : ''}>${e(s)}</option>`).join('')}</select></label>
    <label class="nse-f">Client<select id="nseMatch"><option value="">All</option><option value="matched" ${S.match === 'matched' ? 'selected' : ''}>Matched</option><option value="unmatched" ${S.match === 'unmatched' ? 'selected' : ''}>Not matched</option></select></label>
    <label class="nse-f">From<input type="date" id="nseFrom" value="${e(S.from)}"></label>
    <label class="nse-f">To<input type="date" id="nseTo" value="${e(S.to)}"></label>
    <button class="btn" onclick="NseMf.filter('${kind}')">Apply</button></div>`;
}
function orders(){
  const d = S.orders;
  if(!d) { loadList('orders'); return '<div class="card">Loading orders…</div>'; }
  return `<div class="card">${filters('orders', ['VALID', 'INVALID'])}
    ${d.err ? `<p class="nse-bad">${e(d.err)}</p>` : ''}
    <p class="nse-note">${nf(d.total)} order(s)${d.total > d.rows.length ? ', the newest ' + d.rows.length + ' shown' : ''}. Statuses are NSE’s, as of the last pull.</p>
    <div class="nse-scroll"><table><thead><tr><th>Date</th><th>Order id</th><th>Client</th><th>NSE client</th><th>Scheme</th><th>Type</th><th class="num">Amount ₹</th><th class="num">Units</th><th>Folio</th><th>Status</th><th>NSE remark</th><th>In BOSS</th></tr></thead><tbody>
    ${d.rows.map(o => `<tr><td>${e(dmy(o.date))} ${e(o.order_time || '')}</td><td>${e(o.order_id)}</td><td>${clientCell(o)}</td><td>${e(o.client_code)}<div class="nse-note">${e(o.first_applicant_name || '')}</div></td>
      <td style="white-space:normal;min-width:220px">${e(o.scheme_name || o.scheme_code)}<div class="nse-note">${e(o.isin || '')}</div></td>
      <td>${e({P: 'Purchase', R: 'Redemption'}[o.transaction_type] || o.transaction_type || '')}<div class="nse-note">${e([o.order_type, o.order_sub_type].filter(Boolean).join(' · '))}</div></td>
      <td class="num">${nf(o.amountNum)}</td><td class="num">${o.unitsNum ? nf(o.unitsNum) : '—'}</td><td>${e(o.folio_no || '—')}</td><td>${badge(o.order_status)}${o.report === 'PROV_ORDERS' ? ' <span class="nse-note">provisional</span>' : ''}</td>
      <td style="white-space:normal;min-width:160px">${e(o.order_remark || '')}</td><td>${inBoss(o)}</td></tr>`).join('') || '<tr><td colspan="12" class="nse-note">No orders. Pull from NSE on the Overview tab.</td></tr>'}
    </tbody></table></div></div>`;
}
function sips(){
  const d = S.sips;
  if(!d) { loadList('sips'); return '<div class="card">Loading SIPs…</div>'; }
  return `<div class="card">${filters('sips', ['ACTIVE', 'CXL', 'CEASED', 'PAUSED'])}
    ${d.err ? `<p class="nse-bad">${e(d.err)}</p>` : ''}
    <p class="nse-note">${nf(d.total)} registration(s)${d.total > d.rows.length ? ', the newest ' + d.rows.length + ' shown' : ''}.</p>
    <div class="nse-scroll"><table><thead><tr><th>Registered</th><th>Reg. no.</th><th>Kind</th><th>Client</th><th>NSE client</th><th>Scheme</th><th>Frequency</th><th class="num">Instalment ₹</th><th>Start – End</th><th>Status</th><th>In BOSS</th></tr></thead><tbody>
    ${d.rows.map(s => `<tr><td>${e(dmy(s.regDate))}</td><td>${e(s.regNo)}</td><td>${e(s.kind)}</td><td>${clientCell(s)}</td><td>${e(s.client_code)}<div class="nse-note">${e(s.client_name || '')}</div></td>
      <td style="white-space:normal;min-width:220px">${e(s.scheme_name || s.rta_scheme_code)}<div class="nse-note">${e(s.amc_name || '')}</div></td><td>${e(s.frequency_type || '')}</td>
      <td class="num">${nf(s.amountNum)}</td><td>${e(dmy(s.startDate))} – ${e(dmy(s.endDate))}</td><td>${badge(s.status)}</td><td>${inBoss(s)}</td></tr>`).join('') || '<tr><td colspan="11" class="nse-note">No SIPs. Pull from NSE on the Overview tab.</td></tr>'}
    </tbody></table></div></div>`;
}
function reports(){
  if(!S.reports){ loadReports(); return '<div class="card">Loading reports…</div>'; }
  if(!S.reports.length) return '<div class="card nse-note">No reports.</div>';
  const d = S.repData && S.repData.key === S.rep ? S.repData : null;
  if(!d && !(S.repData && S.repData.err)) loadReport();
  const pick = `<div class="nse-tabs" role="tablist" aria-label="NSE report">${S.reports.map(r => `<button class="nse-tab ${S.rep === r.key ? 'on' : ''}" role="tab" aria-selected="${S.rep === r.key}" title="${e(r.desk)}" onclick="NseMf.report('${e(r.key)}')">${e(r.label)} <span class="nse-note" style="color:inherit;opacity:.8">${nf(r.rows)}</span></button>`).join('')}</div>`;
  if(!d) return `<div class="card">${pick}${S.repData && S.repData.err ? `<p class="nse-bad">${e(S.repData.err)}</p>` : '<p class="nse-note">Loading…</p>'}</div>`;
  const cols = d.cols || [];
  const cell = (r, c) => c[2] === 'num' ? `<td class="num">${nf(parseFloat(String(r[c[0]] == null ? '' : r[c[0]]).replace(/,/g, '')))}</td>` : `<td style="white-space:normal;min-width:${/scheme|remark/i.test(c[0]) ? 200 : 60}px">${e(r[c[0]] || '')}</td>`;
  const detail = r => `<tr><td colspan="${cols.length + 4}" style="background:var(--bg,#f8fafc)"><div class="nse-grid" style="grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:4px 12px;font-size:12.5px">${Object.keys(r).filter(k => k[0] !== '_' && !['clientId', 'clientName', 'matchedOn'].includes(k) && r[k] !== '').map(k => `<div><span class="nse-note">${e(k.replace(/_/g, ' '))}</span> ${e(r[k])}</div>`).join('')}</div></td></tr>`;
  return `<div class="card">${pick}
    <p class="nse-note" style="margin-top:0">${e(d.desk)} · NSE’s report <code>${e(d.key)}</code>, read-only${d.at ? ' · last pulled ' + e(when(d.at)) : ' · not pulled yet — tick <b>Other reports</b> and Pull on the Overview tab'}.</p>
    <div class="nse-row">
      <label class="nse-f" style="flex:1;min-width:180px">Search<input id="nseQ" value="${e(S.q)}" placeholder="Name, client code, scheme, id, folio — any field" onkeydown="if(event.key==='Enter')NseMf.filter('report')"></label>
      <label class="nse-f">Status<select id="nseStatus"><option value="">All</option>${(d.statuses || []).map(x => `<option ${S.status === x ? 'selected' : ''}>${e(x)}</option>`).join('')}</select></label>
      <label class="nse-f">Client<select id="nseMatch"><option value="">All</option><option value="matched" ${S.match === 'matched' ? 'selected' : ''}>Matched</option><option value="unmatched" ${S.match === 'unmatched' ? 'selected' : ''}>Not matched</option></select></label>
      <label class="nse-f">From<input type="date" id="nseFrom" value="${e(S.from)}"></label>
      <label class="nse-f">To<input type="date" id="nseTo" value="${e(S.to)}"></label>
      <button class="btn" onclick="NseMf.filter('report')">Apply</button></div>
    ${d.err ? `<p class="nse-bad">${e(d.err)}</p>` : ''}
    <p class="nse-note">${nf(d.total)} row(s)${d.total > d.rows.length ? ', the newest ' + d.rows.length + ' shown' : ''}. Click a row for every field NSE sent.</p>
    <div class="nse-scroll"><table><thead><tr><th>Date</th><th>Client</th><th>NSE client</th>${cols.map(c => `<th class="${c[2] === 'num' ? 'num' : ''}">${e(c[1])}</th>`).join('')}<th>Status</th></tr></thead><tbody>
    ${d.rows.map(r => `<tr style="cursor:pointer" onclick="NseMf.openRow('${e(r._id)}')"><td>${e(dmy(r._date))}</td><td onclick="event.stopPropagation()">${clientCell({clientId: r.clientId, clientName: r.clientName, matchedOn: r.matchedOn, client_code: r._code})}</td>
      <td>${e(r._code)}<div class="nse-note">${e(r._name || '')}</div></td>${cols.map(c => cell(r, c)).join('')}<td>${badge(r._status)}</td></tr>${S.open === r._id ? detail(r) : ''}`).join('')
      || `<tr><td colspan="${cols.length + 4}" class="nse-note">No rows. Pull from NSE on the Overview tab with <b>Other reports</b> ticked.</td></tr>`}
    </tbody></table></div></div>`;
}
function nav(){
  const d = S.nav, sm = S.ov.summary.nav;
  if(!d) { loadNav(); return '<div class="card">Loading NAVs…</div>'; }
  return `<div class="card"><p class="nse-note">${sm ? 'NSE’s NAV file ' + e(sm.file || '') + ', pulled ' + e(when(sm.at)) + ': ' + nf(sm.schemes) + ' scheme(s) read' + (sm.skipped ? ', ' + nf(sm.skipped) + ' line(s) not understood' : '') + '.' : 'No NAV file pulled yet.'}
      BOSS reads client NAVs from AMFI first; this file is used when AMFI cannot be reached.</p>
    ${sm && sm.sample && sm.sample.length ? `<details><summary class="nse-note">The file’s first lines, as NSE sent them</summary><pre style="white-space:pre-wrap;font-size:12px">${e(sm.sample.join('\n'))}</pre></details>` : ''}
    <div class="nse-row"><label class="nse-f" style="flex:1;min-width:180px">Scheme or ISIN<input id="nseNavQ" value="${e(S.navQ)}" onkeydown="if(event.key==='Enter')NseMf.navSearch()"></label><button class="btn" onclick="NseMf.navSearch()">Search</button></div>
    <div class="nse-scroll"><table><thead><tr><th>Scheme</th><th>ISIN</th><th>Code</th><th class="num">NAV ₹</th><th>Date</th></tr></thead><tbody>
    ${d.rows.map(r => `<tr><td style="white-space:normal">${e(r.name)}</td><td>${e(r.isin.join(', '))}</td><td>${e(r.code)}</td><td class="num">${nf(r.nav)}</td><td>${e(dmy(r.date))}</td></tr>`).join('') || '<tr><td colspan="5" class="nse-note">None.</td></tr>'}
    </tbody></table></div>${d.total > d.rows.length ? `<p class="nse-note">${nf(d.total)} match; the first ${d.rows.length} shown. Search to narrow.</p>` : ''}</div>`;
}
function settings(){
  const st = S.ov.settings;
  const keyNote = (has) => has ? '<span class="nse-ok">Saved.</span> Leave blank to keep it.' : '<span class="nse-bad">Not saved.</span>';
  return `<div class="card"><div class="section-title" style="margin-top:0">NSE MF Invest API credentials</div>
    <p class="nse-note">From NSE’s API access email. Use the UAT values with UAT and the Live values with Live: NSE issues them separately.</p>
    <div class="nse-grid">
      <label class="nse-f">Environment<select id="nseEnv"><option value="uat" ${st.env !== 'live' ? 'selected' : ''}>UAT (nseinvestuat.nseindia.com)</option><option value="live" ${st.env === 'live' ? 'selected' : ''}>Live (www.nseinvest.com)</option></select></label>
      <label class="nse-f">Login User ID<input id="nseLogin" value="${e(st.loginId)}" autocomplete="off" placeholder="Your Member Desk login"><span class="nse-note">Capital and small letters matter.</span></label>
      <label class="nse-f">Member Code<input id="nseMember" value="${e(st.memberCode)}" autocomplete="off" placeholder="Member / ARN code registered with NSE"></label>
      <label class="nse-f">API Secret<input id="nseSecret" type="password" autocomplete="new-password" placeholder="${st.hasApiSecret ? '••••••••' : ''}"><span class="nse-note">${keyNote(st.hasApiSecret)}</span></label>
      <label class="nse-f">API Member License Key<input id="nseKey" type="password" autocomplete="new-password" placeholder="${st.hasLicenseKey ? '••••••••' : ''}"><span class="nse-note">${keyNote(st.hasLicenseKey)}</span></label>
    </div>
    <div class="nse-row" style="margin-top:12px">
      <label class="nse-f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="nseEnabled" ${st.enabled ? 'checked' : ''}> Enabled</label>
      <label class="nse-f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="nseAuto" ${st.autoPull ? 'checked' : ''}> Pull automatically every 6 hours (last 30 days)</label>
      <label class="nse-f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="nseSync" ${st.syncToBoss ? 'checked' : ''}> Update BOSS records (Transaction Tracker → client profiles, AUM, SIP book, reports)</label>
    </div>
    <div class="nse-row"><button class="btn primary" ${S.busy ? 'disabled' : ''} onclick="NseMf.save()">Save</button>
      <button class="btn" ${S.busy || st.missing.length ? 'disabled' : ''} onclick="NseMf.test()">${S.busy ? 'Working…' : 'Test connection'}</button></div>
    ${st.lastTestAt ? `<p class="${st.lastTestOk ? 'nse-ok' : 'nse-bad'}" style="font-size:13.5px">${e(st.lastTestMessage)} <span class="nse-note">(${e(when(st.lastTestAt))})</span></p>` : ''}
    ${st.missing.length ? `<p class="nse-note">Still needed: ${e(st.missing.join(', '))}.</p>` : ''}
    <p class="nse-note">NSE also requires this server’s public IP address to be registered against the login (up to 4 per login). Until it is, the test fails with “Invalid authorization header or IP Address not mapped with user.”</p></div>
    ${orderSettings(st)}
    <div class="card" style="margin-top:12px"><div class="section-title" style="margin-top:0">Changes</div>
    ${S.ov.audit.length ? `<div class="nse-scroll"><table><tbody>${S.ov.audit.map(a => `<tr><td>${e(when(a.at))}</td><td>${e(a.by)}</td><td style="white-space:normal">${e(a.what)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="nse-note">None yet.</p>'}</div>`;
}

/* ---- PLACING ORDERS (server half: nse-orders.js) ----
   Anyone who can edit transactions sees the Place order and Placed from BOSS tabs; administrators see
   every tab. Nothing goes to NSE until the review step's Place on NSE. */
const P = {setup: null, f: null, clients: [], cl: null, schemes: [], schemes2: [], review: null, result: null, list: null, q: '', open: '', sending: false};
const blankForm = () => ({kind: 'PUR', clientId: '', mode: 'P', schemeCode: '', schemeName: '', amcCode: '', toSchemeCode: '', toSchemeName: '', buyType: 'FRESH',
  amount: '', units: '', allUnits: false, folio: '', accountNo: '', startDate: '', frequency: 'MONTHLY', instalments: '12', firstOrderToday: false, mandateId: '',
  euin: '', noEuin: false, subBrokerArn: '', subBrokerCode: '', remarks: '', pay: 'link', payMandateId: ''});
async function loadPlaceSetup(){
  const r = await call('GET', '/api/nse-mf/place/setup');
  P.setup = r.ok ? r : {err: r.message || ('Could not load (' + r.status + ')')};
  if(!P.f){ P.f = blankForm(); if(r.ok){ P.f.subBrokerArn = r.defaults.subBrokerArn; P.f.subBrokerCode = r.defaults.subBrokerCode; P.f.euin = r.myEuin || r.defaults.euin; } }
  rerender();
}
async function loadPlaced(){
  const r = await call('GET', '/api/nse-mf/placed?q=' + encodeURIComponent(P.q || ''));
  P.list = r.ok ? r : {rows: [], total: 0, err: r.message};
  rerender();
}
const ST = {placed: ['Placed', 'g'], failed: ['Refused by NSE', 'r'], unknown: ['Not known — check', 'a'], cancelled: ['Cancelled', 'r'], sending: ['Sending…', 'a']};
const stBadge = s => { const x = ST[s] || [s, 'a']; return `<span class="nse-b ${x[1]}">${e(x[0])}</span>`; };
function envBanner(env){
  return env === 'live'
    ? '<div style="background:#fee2e2;color:#991b1b;border-radius:8px;padding:8px 12px;font-weight:600;margin-bottom:10px">LIVE — this places a real order on NSE, with the client’s real money.</div>'
    : '<div style="background:#fef3c7;color:#92400e;border-radius:8px;padding:8px 12px;font-weight:600;margin-bottom:10px">UAT — NSE’s test system. No real money moves.</div>';
}
const fld = (label, html, note) => `<label class="nse-f">${label}${html}${note ? `<span class="nse-note">${note}</span>` : ''}</label>`;
const inp = (k, attrs) => `<input id="nsePf_${k}" value="${e(P.f[k])}" oninput="NseMf.pset('${k}', this.value)" ${attrs || ''}>`;
const box = (k, label, re) => `<label class="nse-f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" ${P.f[k] ? 'checked' : ''} onchange="NseMf.pset('${k}', this.checked, ${re ? 'true' : 'false'})"> ${label}</label>`;
const sel = (k, opts, re) => `<select id="nsePf_${k}" onchange="NseMf.pset('${k}', this.value, ${re ? 'true' : 'false'})">${opts.map(([v, l]) => `<option value="${e(v)}" ${String(P.f[k]) === String(v) ? 'selected' : ''}>${e(l)}</option>`).join('')}</select>`;
function schemePicker(which){
  const two = which === 2, code = two ? P.f.toSchemeCode : P.f.schemeCode, name = two ? P.f.toSchemeName : P.f.schemeName, list = two ? P.schemes2 : P.schemes;
  const loaded = P.setup.schemes && P.setup.schemes.count;
  return `<div class="nse-f" style="grid-column:1/-1">${two ? 'Switch into' : P.f.kind === 'SWITCH' ? 'Switch out of' : 'Scheme'}
    ${code ? `<div style="font-size:14px;color:var(--text,#111)"><b>${e(name || code)}</b> <span class="nse-note">NSE code ${e(code)}${!two && P.f.amcCode ? ' · AMC ' + e(P.f.amcCode) : ''}</span> <button class="btn" style="padding:2px 8px" onclick="NseMf.clearScheme(${two ? 2 : 1})">Change</button></div>`
    : `<div class="nse-row" style="margin:0"><input id="nsePfSch${two ? 2 : 1}" style="flex:1;min-width:200px" placeholder="${loaded ? 'Type part of the scheme name, its NSE code or ISIN' : 'Type the NSE scheme code, e.g. AXBDGP-GR'}" onkeydown="if(event.key==='Enter')NseMf.findScheme(${two ? 2 : 1})">
      <button class="btn" onclick="NseMf.findScheme(${two ? 2 : 1})">${loaded ? 'Search' : 'Use this code'}</button></div>
      ${list.length ? `<div style="max-height:220px;overflow:auto;border:1px solid var(--line,#e5e7eb);border-radius:7px;margin-top:4px">${list.map((s, i) => `<div style="padding:6px 9px;cursor:pointer;border-bottom:1px solid var(--line,#e5e7eb)" onclick="NseMf.pickScheme(${two ? 2 : 1}, ${i})"><b>${e(s.name || s.code)}</b> <span class="nse-note">${e(s.code)}${s.isin ? ' · ' + e(s.isin) : ''}${s.amc ? ' · ' + e(s.amc) : ''}</span></div>`).join('')}</div>` : ''}
      <span class="nse-note">${loaded ? nf(P.setup.schemes.count) + ' schemes in NSE’s scheme master (' + e(when(P.setup.schemes.at)) + ').' : 'NSE’s scheme master is not downloaded yet' + (P.setup.admin ? ' — Settings › Download scheme master' : ' (an administrator downloads it under Settings)') + '. Until then, type the NSE scheme code.'}</span>`}</div>`;
}
function clientPicker(){
  if(P.cl) return `<div class="nse-f" style="grid-column:1/-1">Client<div style="font-size:14px;color:var(--text,#111)"><b>${e(P.cl.client.name)}</b> <span class="nse-note">NSE client ${e(P.cl.client.ucc || '— no UCC No.')}${P.cl.client.rm ? ' · RM ' + e(P.cl.client.rm) : ''}</span> <button class="btn" style="padding:2px 8px" onclick="NseMf.clearClient()">Change</button></div>
    ${P.cl.client.ucc ? '' : '<span class="nse-bad nse-note">This client has no UCC No. in CMS. NSE knows clients only by their client code — add it in CMS first.</span>'}</div>`;
  return `<div class="nse-f" style="grid-column:1/-1">Client<div class="nse-row" style="margin:0"><input id="nsePfClient" style="flex:1;min-width:200px" placeholder="Name, UCC No., email, mobile or PAN" onkeydown="if(event.key==='Enter')NseMf.findClient()"><button class="btn" onclick="NseMf.findClient()">Search</button></div>
    ${P.clients.length ? `<div style="max-height:220px;overflow:auto;border:1px solid var(--line,#e5e7eb);border-radius:7px;margin-top:4px">${P.clients.map((c, i) => `<div style="padding:6px 9px;cursor:pointer;border-bottom:1px solid var(--line,#e5e7eb)" onclick="NseMf.pickClient(${i})"><b>${e(c.name)}</b> <span class="nse-note">${c.ucc ? 'UCC ' + e(c.ucc) : 'no UCC No.'}${c.rm ? ' · ' + e(c.rm) : ''}</span></div>`).join('')}</div>` : ''}</div>`;
}
function mandatePick(k, required){
  const ms = (P.cl && P.cl.mandates) || [];
  const opts = [['', ms.length ? 'Choose a mandate' : (required ? 'No mandate pulled — type its id below' : 'None')]].concat(ms.map(m => [m.id, m.id + ' · ' + m.status + (m.bank ? ' · ' + m.bank : '') + (m.amount ? ' · up to ₹' + m.amount : '')]));
  return fld('Mandate' + (required ? '' : ' (optional)'), sel(k, opts) + `<input placeholder="or type the NSE mandate id" value="${e(P.f[k])}" oninput="NseMf.pset('${k}', this.value)" style="margin-top:4px">`,
    ms.length ? 'From the last Mandates report pull.' : 'Mandates appear here after a pull with Other reports ticked.');
}
function placeForm(){
  const s = P.setup, f = P.f, k = f.kind, physical = f.mode === 'P';
  const folios = (P.cl && P.cl.folios) || [];
  const folioIn = `<input id="nsePf_folio" list="nsePfFolios" value="${e(f.folio)}" oninput="NseMf.pset('folio', this.value)"><datalist id="nsePfFolios">${folios.map(x => `<option value="${e(x)}">`).join('')}</datalist>`;
  let body = '';
  if(k === 'PUR') body = fld('Purchase', sel('buyType', [['FRESH', 'Fresh (new folio)'], ['ADDITIONAL', 'Additional (existing folio)']], true))
    + fld('Amount ₹', inp('amount', 'inputmode="decimal"')) + fld('Folio' + (f.buyType === 'ADDITIONAL' && physical ? '' : ' (optional)'), folioIn)
    + fld('Payment', sel('pay', [['link', 'Client pays on NSE’s link (UPI / net banking)'], ['mandate', 'From the client’s mandate']], true))
    + (f.pay === 'mandate' ? mandatePick('payMandateId', true) : '');
  if(k === 'RED' || k === 'SWITCH'){
    body = (k === 'SWITCH' ? schemePicker(2) : '')
      + (f.allUnits ? '' : (physical ? fld('Amount ₹', inp('amount', 'inputmode="decimal"'), 'Or units — not both.') : '') + fld('Units', inp('units', 'inputmode="decimal"'), physical ? '' : 'Demat orders go by units.'))
      + (physical ? box('allUnits', 'All units in the folio', true) : '')
      + fld('Folio' + (physical ? '' : ' (optional)'), folioIn)
      + (k === 'RED' && !physical ? fld('Payout bank account no.', inp('accountNo', 'autocomplete="off"'), 'Needed for a demat redemption.') : '');
  }
  if(k === 'SIP' || k === 'XSIP'){
    body = fld('Instalment ₹', inp('amount', 'inputmode="decimal"')) + fld('Frequency', sel('frequency', (s.freq[k] || []).map(x => [x, x[0] + x.slice(1).toLowerCase()])))
      + fld('Number of instalments', inp('instalments', 'inputmode="numeric"')) + fld('Start date', `<input type="date" value="${e(f.startDate)}" onchange="NseMf.pset('startDate', this.value)">`, 'After today; the day must be one the scheme allows.')
      + box('firstOrderToday', 'First instalment today') + mandatePick('mandateId', k === 'XSIP')
      + fld('AMC code', inp('amcCode'), 'Filled from the scheme master; NSE’s code, e.g. AXISMUTUALFUND_MF.') + fld('Folio (optional)', folioIn);
  }
  return `<div class="card">
    ${envBanner(s.env)}
    ${s.blocked ? `<p class="nse-bad" style="font-size:13.5px">${e(s.blocked)}</p>` : ''}
    <div class="nse-grid">
      ${fld('Order', sel('kind', s.kinds.map(x => [x.key, x.label]), true))}
      ${fld('Holding', sel('mode', Object.entries(s.modes), true))}
      ${clientPicker()}
      ${schemePicker(1)}
      ${body}
      ${f.noEuin ? '' : fld('EUIN', inp('euin', 'placeholder="E123456"'), 'The advising employee’s; filled from the client’s RM.')}
      ${box('noEuin', 'Execution-only — no EUIN', true)}
      ${fld('Remarks (optional)', inp('remarks', 'maxlength="180"'))}
      ${fld('Sub-broker ARN (optional)', inp('subBrokerArn', 'placeholder="ARN-…"'))}
    </div>
    <div class="nse-row" style="margin-top:12px"><button class="btn primary" ${P.sending ? 'disabled' : ''} onclick="NseMf.review()">Review order</button>
      <button class="btn" onclick="NseMf.resetForm()">Clear</button></div>
    ${P.review ? reviewCard() : ''}${P.result ? resultCard(P.result) : ''}</div>`;
}
function reviewCard(){
  const r = P.review;
  if(r.errors && r.errors.length) return `<div class="card" style="margin-top:10px;border-color:#fca5a5"><b class="nse-bad">Fix these first:</b><ul class="nse-note" style="font-size:13.5px">${r.errors.map(x => `<li>${e(x)}</li>`).join('')}</ul></div>`;
  return `<div class="card" style="margin-top:10px"><div class="section-title" style="margin-top:0">Check the order</div>${envBanner(r.env)}
    <table><tbody>${r.lines.map(([a, b]) => `<tr><th style="width:170px">${e(a)}</th><td style="white-space:normal">${e(b)}</td></tr>`).join('')}</tbody></table>
    <details style="margin-top:8px"><summary class="nse-note" style="cursor:pointer">Exactly what NSE is sent</summary><pre style="font-size:12px;white-space:pre-wrap;background:var(--bg,#f8fafc);padding:8px;border-radius:6px">${e(JSON.stringify(r.request, null, 2))}</pre></details>
    ${r.blocked ? `<p class="nse-bad">${e(r.blocked)}</p>` : `<label class="nse-f" style="flex-direction:row;align-items:center;gap:6px;margin-top:10px;font-size:14px;color:var(--text,#111)"><input type="checkbox" id="nsePfConfirm"> ${e(P.cl ? P.cl.client.name : 'The client')} asked for this order.</label>
    <div class="nse-row" style="margin-top:8px"><button class="btn primary" ${P.sending ? 'disabled' : ''} onclick="NseMf.place()">${P.sending ? 'Sending to NSE…' : 'Place on NSE'}</button></div>`}</div>`;
}
function orderActions(o){
  const b = [];
  if(o.status === 'placed'){
    b.push(o.link ? `<button class="btn" onclick="NseMf.copyLink('${e(o.id)}')">Copy client link</button>` : `<button class="btn" onclick="NseMf.act('${e(o.id)}','link')">Get client link</button>`);
    b.push(`<button class="btn" onclick="NseMf.act('${e(o.id)}','resend')">NSE: send to client again</button>`);
    if(o.canCancel) b.push(`<button class="btn danger" onclick="NseMf.cancel('${e(o.id)}')">Cancel on NSE</button>`);
  }
  if(o.status === 'unknown') b.push(`<button class="btn primary" onclick="NseMf.act('${e(o.id)}','check')">Check on NSE</button>`);
  if(o.status === 'unknown' && o.notFound) b.push(`<button class="btn" onclick="NseMf.retry('${e(o.id)}')">Send again (same order id)</button>`);
  if(o.txnId) b.push(`<button class="btn" onclick="NseMf.openTxn('${e(o.txnId)}')">Open transaction</button>`);
  return b.join(' ');
}
function resultCard(o){
  return `<div class="card" style="margin-top:10px"><div class="section-title" style="margin-top:0">${stBadge(o.status)} ${e(o.kindLabel)} · ${e(o.clientName)}</div>
    <p style="font-size:14px">${o.nseId ? 'NSE number <b>' + e(o.nseId) + '</b>' + (o.nseId2 ? ' / ' + e(o.nseId2) : '') + '. ' : ''}${e(o.remark || '')}</p>
    ${o.status === 'placed' ? `<p class="nse-note" style="font-size:13.5px">NSE emails and texts ${e(o.clientName)} a link to approve${o.kind === 'PUR' && !(o.payment && o.payment.mode === 'MANDATE') ? ' and pay' : ''}. The order goes ahead only after that. ${o.link ? 'The link: <a href="' + e(o.link) + '" target="_blank" rel="noopener">' + e(o.link) + '</a>' : ''}</p>` : ''}
    ${o.status === 'unknown' ? '<p class="nse-bad" style="font-size:13.5px">Do not place this order again. Use Check on NSE: it looks for this order on NSE by its own id.</p>' : ''}
    <div class="nse-row">${orderActions(o)}</div></div>`;
}
function placedList(){
  const d = P.list;
  if(!d){ loadPlaced(); return '<div class="card">Loading…</div>'; }
  return `<div class="card"><div class="nse-row"><label class="nse-f" style="flex:1;min-width:200px">Search<input id="nsePlQ" value="${e(P.q)}" placeholder="Client, UCC, NSE number, order id, who placed" onkeydown="if(event.key==='Enter')NseMf.placedSearch()"></label><button class="btn" onclick="NseMf.placedSearch()">Apply</button></div>
    ${d.err ? `<p class="nse-bad">${e(d.err)}</p>` : ''}
    <p class="nse-note">${nf(d.total)} order(s) placed from BOSS. Click one for its history and what NSE was sent. The transaction’s status moves with each pull.</p>
    <div class="nse-scroll"><table><thead><tr><th>When</th><th>By</th><th>Client</th><th>Order</th><th>Details</th><th>NSE number</th><th>Status</th><th>In BOSS</th><th></th></tr></thead><tbody>
    ${d.rows.map(o => `<tr style="cursor:pointer" onclick="NseMf.openPlaced('${e(o.id)}')"><td>${e(when(o.at))}<div class="nse-note">${e(o.id)} · ${e(String(o.env).toUpperCase())}</div></td><td>${e(o.by)}</td><td>${e(o.clientName)}<div class="nse-note">${e(o.ucc)}</div></td>
      <td>${e(o.kindLabel)}</td><td style="white-space:normal;min-width:200px">${e((o.lines || []).filter(([a]) => /Scheme|From|To|Amount|Quantity|Instalment/.test(a)).map(([a, b]) => b).join(' · '))}</td>
      <td>${e(o.nseId || '—')}${o.nseId2 ? '<div class="nse-note">' + e(o.nseId2) + '</div>' : ''}</td><td>${stBadge(o.status)}<div class="nse-note" style="white-space:normal;max-width:240px">${e(o.remark || '')}</div></td>
      <td>${o.txnId ? `<a href="#" onclick="event.stopPropagation();NseMf.openTxn('${e(o.txnId)}');return false">${e(o.txnStatus || 'Open')}</a>` : '—'}</td>
      <td onclick="event.stopPropagation()" style="white-space:normal;min-width:180px">${orderActions(o)}</td></tr>
      ${P.open === o.id ? `<tr><td colspan="9" style="background:var(--bg,#f8fafc)"><div style="display:flex;gap:16px;flex-wrap:wrap"><div style="flex:1;min-width:260px"><b>History</b><ul class="nse-note" style="font-size:12.5px">${(o.history || []).map(h => `<li>${e(when(h.at))} · ${e(h.by)} · ${e(h.what)}</li>`).join('')}</ul>
        ${o.link ? `<div class="nse-note">Client link: <a href="${e(o.link)}" target="_blank" rel="noopener">${e(o.link)}</a></div>` : ''}</div>
        <div style="flex:1;min-width:260px"><b>Sent to NSE</b><pre style="font-size:11.5px;white-space:pre-wrap">${e(JSON.stringify(o.request, null, 2))}</pre></div></div></td></tr>` : ''}`).join('')
      || '<tr><td colspan="9" class="nse-note">None yet. Place one on the Place order tab.</td></tr>'}
    </tbody></table></div></div>`;
}
function placeTab(){
  if(!P.setup){ if(!P.loadingSetup){ P.loadingSetup = true; loadPlaceSetup().finally(() => { P.loadingSetup = false; }); } return '<div class="card">Loading…</div>'; }
  if(P.setup.err) return `<div class="card"><p class="nse-bad">${e(P.setup.err)}</p></div>`;
  return placeForm();
}
function orderSettings(st){
  if(!P.setup && !P.loadingSetup){ P.loadingSetup = true; loadPlaceSetup().finally(() => { P.loadingSetup = false; }); }
  return `<div class="card" style="margin-top:12px"><div class="section-title" style="margin-top:0">Placing orders</div>
    <p class="nse-note">Anyone who can edit transactions can then place purchases, redemptions, switches and SIP / XSIP registrations for clients they can see, on the environment chosen above (${st.env === 'live' ? '<b class="nse-bad">Live — real orders</b>' : 'UAT — test orders'}). NSE sends each client a link to approve the order before it goes ahead. Place a few in UAT before switching to Live.</p>
    <div class="nse-row"><label class="nse-f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="nseOrders" ${st.ordersEnabled ? 'checked' : ''}> Allow placing orders</label></div>
    <div class="nse-grid">
      <label class="nse-f">Sub-broker ARN (optional)<input id="nseSbArn" value="${e(st.subBrokerArn)}" placeholder="ARN-…"></label>
      <label class="nse-f">Sub-broker code (optional)<input id="nseSbCode" value="${e(st.subBrokerCode)}"></label>
      <label class="nse-f">Fallback EUIN (optional)<input id="nseDefEuin" value="${e(st.defaultEuin)}" placeholder="E123456"><span class="nse-note">Used when neither the client’s RM nor the person placing has an EUIN in Team Members.</span></label>
    </div>
    <div class="nse-row" style="margin-top:10px"><button class="btn primary" ${S.busy ? 'disabled' : ''} onclick="NseMf.save()">Save</button>
      <button class="btn" ${S.busy || st.missing.length ? 'disabled' : ''} onclick="NseMf.refreshSchemes()">${S.busy ? 'Working…' : 'Download scheme master'}</button>
      <span class="nse-note">${P.setup && P.setup.schemes ? nf(P.setup.schemes.count) + ' schemes, ' + e(when(P.setup.schemes.at)) : 'Not downloaded yet'} — lets people pick schemes by name.</span></div></div>`;
}

window.NseMf = {
  view(opts){
    css();
    S.placer = !!(opts && opts.placer);
    if(S.placer){
      if(!['place', 'placed'].includes(S.tab)) S.tab = 'place';
      return `<div class="nse">${tabs()}${S.tab === 'placed' ? placedList() : placeTab()}</div>`;
    }
    if(!S.ov && !S.err){ load(); return '<div class="nse"><div class="card">Loading NSE MF Invest…</div></div>'; }
    if(S.err) return `<div class="nse"><div class="card"><p class="nse-bad">${e(S.err)}</p><button class="btn" onclick="NseMf.reload()">Try again</button></div></div>`;
    const body = S.tab === 'orders' ? orders() : S.tab === 'sips' ? sips() : S.tab === 'reports' ? reports() : S.tab === 'place' ? placeTab() : S.tab === 'placed' ? placedList() : S.tab === 'nav' ? nav() : S.tab === 'settings' ? settings() : overview();
    return `<div class="nse">${tabs()}${body}</div>`;
  },
  reload(){ S.ov = null; S.err = ''; S.orders = S.sips = S.nav = S.reports = S.repData = null; load(); },
  tab(t){ if(t === 'placed') P.list = null; if(t === 'place' && !P.setup) P.setup = null; S.tab = t; S.q = S.match = S.status = S.from = S.to = ''; if(t === 'orders') S.orders = null; if(t === 'sips') S.sips = null; if(t === 'nav') S.nav = null; if(t === 'reports'){ S.reports = S.repData = null; S.open = ''; } rerender(); },
  report(k){ S.rep = k; S.q = S.match = S.status = S.from = S.to = S.open = ''; S.repData = null; rerender(); },
  openRow(id){ S.open = S.open === id ? '' : id; rerender(); },
  filter(kind){ S.q = val('nseQ').trim(); S.status = val('nseStatus'); S.match = val('nseMatch'); S.from = val('nseFrom'); S.to = val('nseTo'); if(kind === 'report') { S.repData = null; S.open = ''; } else S[kind] = null; rerender(); },
  navSearch(){ S.navQ = val('nseNavQ').trim(); S.nav = null; rerender(); },
  async save(){
    const body = {env: val('nseEnv'), loginId: val('nseLogin').trim(), memberCode: val('nseMember').trim(), enabled: chk('nseEnabled'), autoPull: chk('nseAuto'), syncToBoss: chk('nseSync'),
      ordersEnabled: chk('nseOrders'), subBrokerArn: val('nseSbArn').trim(), subBrokerCode: val('nseSbCode').trim(), defaultEuin: val('nseDefEuin').trim()};
    const sec = val('nseSecret'), key = val('nseKey');
    if(sec) body.apiSecret = sec; if(key) body.licenseKey = key;
    S.busy = true; rerender();
    const r = await call('PUT', '/api/nse-mf/settings', body);
    S.busy = false;
    if(!r.ok){ toast(r.message || 'Could not save', true); rerender(); return; }
    toast('Saved.'); P.setup = null; await load();
  },
  async test(){
    S.busy = true; rerender();
    const r = await call('POST', '/api/nse-mf/test', {});
    S.busy = false;
    toast(r.message || (r.ok ? 'Connected.' : 'The test failed.'), !r.ok);
    await load();
  },
  async pull(){
    const what = [['nsePullOrders', 'orders'], ['nsePullSips', 'sips'], ['nsePullReports', 'reports'], ['nsePullNav', 'nav']].filter(([id]) => chk(id)).map(([, w]) => w);
    if(!what.length){ toast('Tick at least one of Orders, SIPs, Other reports or NAV file.', true); return; }
    const body = {from: val('nsePullFrom'), to: val('nsePullTo'), what};
    S.busy = true; rerender();
    const r = await call('POST', '/api/nse-mf/pull', body);
    S.busy = false; S.orders = S.sips = S.nav = S.reports = S.repData = null;
    toast(r.ok ? 'Pulled from NSE.' : (r.message || 'The pull failed.'), !r.ok);
    await load();
  },
  async sync(){
    S.busy = true; rerender();
    const r = await call('POST', '/api/nse-mf/sync', {});
    S.busy = false; S.orders = S.sips = null;
    toast(r.ok ? 'BOSS updated: ' + (r.counts.changes || 0) + ' change(s).' : (r.message || 'The update failed.'), !r.ok);
    if(r.ok && typeof loadAll === 'function') { try { await loadAll(); } catch(x){} }
    await load();
  },
  async openTxn(id){
    /* A transaction the sync made since this tab last read the store is fetched first. */
    if(typeof DB !== 'undefined' && !(DB.transactions || []).some(t => t.id === id) && typeof loadAll === 'function'){ try { await loadAll(); } catch(x){} }
    if(typeof openTransactionCard === 'function') return openTransactionCard(id);
    if(typeof navigate === 'function') navigate('transactions');
  },
  /* ---- placing orders ---- */
  pset(k, v, re){ P.f[k] = v; if(k === 'kind'){ P.f.allUnits = false; P.f.units = ''; P.f.toSchemeCode = P.f.toSchemeName = ''; } if(k === 'mode' && v !== 'P') P.f.allUnits = false; P.review = null; if(re) rerender(); },
  resetForm(){ P.f = null; P.cl = null; P.clients = []; P.schemes = []; P.schemes2 = []; P.review = P.result = null; P.setup = null; rerender(); },
  async findClient(){
    const q = val('nsePfClient').trim();
    const r = await call('GET', '/api/nse-mf/place/clients?q=' + encodeURIComponent(q));
    P.clients = r.ok ? r.rows : []; if(!r.ok) toast(r.message || 'Could not search clients', true); else if(!r.rows.length) toast('No client you can see matches “' + q + '”.', true);
    rerender();
  },
  async pickClient(i){
    const c = P.clients[i]; if(!c) return;
    const r = await call('GET', '/api/nse-mf/place/client/' + encodeURIComponent(c.id));
    if(!r.ok){ toast(r.message || 'Could not open the client', true); return; }
    P.cl = r; P.clients = []; P.f.clientId = c.id; P.review = null;
    if(r.euin && !P.f.noEuin) P.f.euin = r.euin;
    rerender();
  },
  clearClient(){ P.cl = null; P.f.clientId = ''; P.f.folio = P.f.mandateId = P.f.payMandateId = ''; P.review = null; rerender(); },
  async findScheme(which){
    const q = val('nsePfSch' + which).trim();
    if(!q) return;
    if(!(P.setup.schemes && P.setup.schemes.count)){
      if(!/^[A-Za-z0-9-]{1,20}$/.test(q)){ toast('An NSE scheme code is letters, digits and -, e.g. AXBDGP-GR.', true); return; }
      if(which === 2){ P.f.toSchemeCode = q.toUpperCase(); P.f.toSchemeName = ''; } else { P.f.schemeCode = q.toUpperCase(); P.f.schemeName = ''; }
      P.review = null; rerender(); return;
    }
    const r = await call('GET', '/api/nse-mf/place/schemes?q=' + encodeURIComponent(q));
    const rows = r.ok ? r.rows : [];
    if(which === 2) P.schemes2 = rows; else P.schemes = rows;
    if(!rows.length) toast('No scheme in NSE’s scheme master matches “' + q + '”.', true);
    rerender();
  },
  pickScheme(which, i){
    const s = (which === 2 ? P.schemes2 : P.schemes)[i]; if(!s) return;
    if(which === 2){ P.f.toSchemeCode = s.code; P.f.toSchemeName = s.name; P.schemes2 = []; }
    else { P.f.schemeCode = s.code; P.f.schemeName = s.name; P.f.amcCode = s.amc || P.f.amcCode; P.schemes = []; }
    P.review = null; rerender();
  },
  clearScheme(which){ if(which === 2){ P.f.toSchemeCode = P.f.toSchemeName = ''; } else { P.f.schemeCode = P.f.schemeName = ''; P.f.amcCode = ''; } P.review = null; rerender(); },
  async review(){
    P.result = null;
    const r = await call('POST', '/api/nse-mf/place/preview', P.f);
    P.review = r.errors ? r : {errors: [r.message || 'Could not check the order (' + r.status + ')']};
    rerender();
  },
  async place(){
    if(!chk('nsePfConfirm')){ toast('Tick that the client asked for this order.', true); return; }
    if(P.sending) return;
    P.sending = true; rerender();
    const r = await call('POST', '/api/nse-mf/place', Object.assign({}, P.f, {confirm: true}));
    P.sending = false;
    if(r.order){ P.result = r.order; P.review = null; P.list = null; }
    // a placed (or possibly placed) order leaves no amount behind to be placed a second time by mistake
    if(r.order && r.order.status !== 'failed'){ P.f.amount = ''; P.f.units = ''; P.f.allUnits = false; }
    toast(r.message || (r.ok ? 'Placed.' : 'Not placed.'), !r.ok);
    rerender();
  },
  placedSearch(){ P.q = val('nsePlQ').trim(); P.list = null; rerender(); },
  openPlaced(id){ P.open = P.open === id ? '' : id; rerender(); },
  async act(id, what){
    const r = await call('POST', '/api/nse-mf/placed/' + encodeURIComponent(id) + '/' + what, {});
    toast(r.message || (r.ok ? (what === 'link' ? 'Got the link.' : 'Done.') : 'NSE did not do it.'), !r.ok);
    if(r.order && P.result && P.result.id === id) P.result = r.order;
    if(r.ok && what === 'link' && r.link && navigator.clipboard) { try { await navigator.clipboard.writeText(r.link); toast('Client link copied.'); } catch(x){} }
    P.list = null; rerender();
  },
  async cancel(id){
    if(!confirm('Cancel this order on NSE? This cannot be undone.')) return;
    const reason = prompt('Reason (optional):', '') || '';
    const r = await call('POST', '/api/nse-mf/placed/' + encodeURIComponent(id) + '/cancel', {confirm: true, reason});
    toast(r.message || (r.ok ? 'Cancelled.' : 'Not cancelled.'), !r.ok);
    if(r.order && P.result && P.result.id === id) P.result = r.order;
    P.list = null; rerender();
  },
  async retry(id){
    if(!confirm('NSE has no record of this order. Send it again? It goes with the same order id, so NSE cannot take it twice.')) return;
    const r = await call('POST', '/api/nse-mf/placed/' + encodeURIComponent(id) + '/retry', {});
    toast(r.message || (r.ok ? 'Placed.' : 'Not placed.'), !r.ok);
    if(r.order && P.result && P.result.id === id) P.result = r.order;
    P.list = null; rerender();
  },
  async copyLink(id){
    const o = ((P.list && P.list.rows) || []).concat(P.result ? [P.result] : []).find(x => x.id === id);
    if(!o || !o.link) return;
    try { await navigator.clipboard.writeText(o.link); toast('Client link copied.'); } catch(x){ prompt('Copy the client link:', o.link); }
  },
  async refreshSchemes(){
    S.busy = true; rerender();
    const r = await call('POST', '/api/nse-mf/place/schemes/refresh', {});
    S.busy = false; P.setup = null;
    toast(r.ok ? 'Scheme master: ' + nf(r.count) + ' schemes.' : (r.message || 'Could not download the scheme master.'), !r.ok);
    loadPlaceSetup();
  },
  openClient(id){
    if(typeof viewClientDetail === 'function') return viewClientDetail(id);
    if(typeof navigate === 'function') navigate('cms');
  },
};
})();
