/* NSE MF INVEST — the BOSS screen for the firm's NSE NMF II account
   (server half: nse-mf.js). Administrators only.

   Overview · Orders · SIPs · NAV · Settings. Everything is read from NSE's
   reports; nothing here places an order or changes anything on NSE. The
   API Secret and License Key go in once and never come back to a browser. */
(function(){
'use strict';
const S = {ov: null, tab: 'overview', orders: null, sips: null, nav: null, q: '', match: '', status: '', busy: false, err: '',
  from: '', to: '', navQ: ''};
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
function rerender(){ if(typeof currentView !== 'undefined' && currentView === 'nsemf' && typeof render === 'function') render(); }

function tabs(){
  const t = [['overview', 'Overview'], ['orders', 'Orders'], ['sips', 'SIPs'], ['nav', 'NAV'], ['settings', 'Settings']];
  return `<div class="nse-tabs" role="tablist">${t.map(([k, l]) => `<button class="nse-tab ${S.tab === k ? 'on' : ''}" role="tab" aria-selected="${S.tab === k}" onclick="NseMf.tab('${k}')">${l}</button>`).join('')}</div>`;
}
function setupSteps(st){
  const done = (b) => b ? '<span class="nse-ok">✓</span>' : '○';
  return `<div class="card" style="margin-bottom:12px"><div class="section-title" style="margin-top:0">Getting connected</div>
    <ol class="nse-note" style="font-size:13.5px;padding-left:20px">
      <li>${done(st.lastTestOk)} Ask NSE (support@nseinvest.com) to register <b>this server’s public IP address</b> against your API login, for UAT first and then Live. NSE refuses every call from an address it does not know.</li>
      <li>${done(!st.missing.length)} Enter the four values NSE sent you under <b>Settings</b>: Login User ID, Member Code, API Secret and API Member License Key. The secret and key are encrypted on this server and never shown again.</li>
      <li>${done(st.lastTestOk)} Click <b>Test connection</b>. It asks NSE for today’s orders, which changes nothing.</li>
      <li>${done(st.enabled && st.autoPull)} Tick <b>Enabled</b> and <b>Pull automatically</b>. BOSS then reads orders, SIPs and the NAV file every 6 hours. Give each client their NSE client code as <b>UCC No.</b> in CMS so their orders link to them.</li>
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
        <label class="nse-f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="nsePullNav" checked> NAV file</label>
        <button class="btn btn-primary" ${S.busy || sm.running ? 'disabled' : ''} onclick="NseMf.pull()">${S.busy || sm.running ? 'Pulling…' : 'Pull now'}</button>
      </div>
      <p class="nse-note">Up to 92 days at a time. NSE answers orders 7 days and SIPs 31 days per request, so a long range takes several calls.</p></div>
    ${syncCard(sm, st)}
    <div class="card"><div class="section-title" style="margin-top:0">Recent pulls</div>
      ${o.pulls.length ? `<div class="nse-scroll"><table><thead><tr><th>When</th><th>By</th><th>Range</th><th>What</th><th>Calls</th><th>Result</th></tr></thead><tbody>
      ${o.pulls.map(p => `<tr><td>${e(when(p.at))}</td><td>${e(p.by)}</td><td>${e(dmy(p.from))} – ${e(dmy(p.to))}</td><td>${e((p.what || []).join(', '))}</td><td class="num">${nf(p.calls)}</td>
        <td style="white-space:normal">${p.ok ? '<span class="nse-ok">OK</span>' : '<span class="nse-bad">Problem</span>'} ${e(Object.entries(p.counts || {}).map(([k, c]) => k + ': ' + (c.schemes != null ? c.schemes + ' schemes' : c.new + ' new, ' + c.changed + ' changed')).join(' · '))}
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
    <div class="nse-row"><button class="btn btn-primary" ${S.busy ? 'disabled' : ''} onclick="NseMf.save()">Save</button>
      <button class="btn" ${S.busy || st.missing.length ? 'disabled' : ''} onclick="NseMf.test()">${S.busy ? 'Working…' : 'Test connection'}</button></div>
    ${st.lastTestAt ? `<p class="${st.lastTestOk ? 'nse-ok' : 'nse-bad'}" style="font-size:13.5px">${e(st.lastTestMessage)} <span class="nse-note">(${e(when(st.lastTestAt))})</span></p>` : ''}
    ${st.missing.length ? `<p class="nse-note">Still needed: ${e(st.missing.join(', '))}.</p>` : ''}
    <p class="nse-note">NSE also requires this server’s public IP address to be registered against the login (up to 4 per login). Until it is, the test fails with “Invalid authorization header or IP Address not mapped with user.”</p></div>
    <div class="card" style="margin-top:12px"><div class="section-title" style="margin-top:0">Changes</div>
    ${S.ov.audit.length ? `<div class="nse-scroll"><table><tbody>${S.ov.audit.map(a => `<tr><td>${e(when(a.at))}</td><td>${e(a.by)}</td><td style="white-space:normal">${e(a.what)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="nse-note">None yet.</p>'}</div>`;
}

window.NseMf = {
  view(){
    css();
    if(!S.ov && !S.err){ load(); return '<div class="nse"><div class="card">Loading NSE MF Invest…</div></div>'; }
    if(S.err) return `<div class="nse"><div class="card"><p class="nse-bad">${e(S.err)}</p><button class="btn" onclick="NseMf.reload()">Try again</button></div></div>`;
    const body = S.tab === 'orders' ? orders() : S.tab === 'sips' ? sips() : S.tab === 'nav' ? nav() : S.tab === 'settings' ? settings() : overview();
    return `<div class="nse">${tabs()}${body}</div>`;
  },
  reload(){ S.ov = null; S.err = ''; S.orders = S.sips = S.nav = null; load(); },
  tab(t){ S.tab = t; S.q = S.match = S.status = S.from = S.to = ''; if(t === 'orders') S.orders = null; if(t === 'sips') S.sips = null; if(t === 'nav') S.nav = null; rerender(); },
  filter(kind){ S.q = val('nseQ').trim(); S.status = val('nseStatus'); S.match = val('nseMatch'); S.from = val('nseFrom'); S.to = val('nseTo'); S[kind] = null; rerender(); },
  navSearch(){ S.navQ = val('nseNavQ').trim(); S.nav = null; rerender(); },
  async save(){
    const body = {env: val('nseEnv'), loginId: val('nseLogin').trim(), memberCode: val('nseMember').trim(), enabled: chk('nseEnabled'), autoPull: chk('nseAuto'), syncToBoss: chk('nseSync')};
    const sec = val('nseSecret'), key = val('nseKey');
    if(sec) body.apiSecret = sec; if(key) body.licenseKey = key;
    S.busy = true; rerender();
    const r = await call('PUT', '/api/nse-mf/settings', body);
    S.busy = false;
    if(!r.ok){ toast(r.message || 'Could not save', true); rerender(); return; }
    toast('Saved.'); await load();
  },
  async test(){
    S.busy = true; rerender();
    const r = await call('POST', '/api/nse-mf/test', {});
    S.busy = false;
    toast(r.message || (r.ok ? 'Connected.' : 'The test failed.'), !r.ok);
    await load();
  },
  async pull(){
    const what = [['nsePullOrders', 'orders'], ['nsePullSips', 'sips'], ['nsePullNav', 'nav']].filter(([id]) => chk(id)).map(([, w]) => w);
    if(!what.length){ toast('Tick at least one of Orders, SIPs or NAV file.', true); return; }
    const body = {from: val('nsePullFrom'), to: val('nsePullTo'), what};
    S.busy = true; rerender();
    const r = await call('POST', '/api/nse-mf/pull', body);
    S.busy = false; S.orders = S.sips = S.nav = null;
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
  openClient(id){
    if(typeof viewClientDetail === 'function') return viewClientDetail(id);
    if(typeof navigate === 'function') navigate('cms');
  },
};
})();
