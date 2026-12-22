/* =====================================================================
   CMS — MULTI-ASSETS, INSURANCE AND AUDIT MODE (12-12-2026)

   Three things, read off records BOSS already keeps. Nothing here keeps a
   second copy of an investment.

   MULTI-ASSETS: every platform BOSS knows (the multi-asset platform list in
   Setup › Import templates, the legacy Finowise / Anand Rathi / NJ imports,
   Asset Allocation's platform list, the platforms written on clients and on
   uploaded reports), and for one of them every client on it: the client's
   BOSS details, the client ID that platform gave them, what they hold there
   (AUM, invested, products), their SIPs there, the transactions placed there
   and where the account stands. The client ID is the mapping the Account
   Activation box already keeps on the client (client.platformAccounts); it is
   maintained from here too, and an uploaded report's own client code is
   shown where nobody has entered one.

   INSURANCE: a policy register (store insurancePolicies, one record per
   policy, access.js RULES like its client) plus, read-only, the policy the
   insurance onboarding route recorded on the client (ins* fields and
   insPastPolicies).

   AUDIT MODE: one setting (store auditMode, written by admins only — the
   server refuses anybody else) that narrows what BOSS shows to the platforms
   and insurance providers chosen, for an audit. It is a lens: no client,
   holding, SIP, transaction or policy is changed or removed by turning it on,
   changing it or resetting it. visibleRecords() asks it about the client
   list and the rows hung off clients, so every list, dashboard, report and
   export that already follows a person's visibility follows the audit scope
   the same way, on top of their role's own reach (never wider).
   ===================================================================== */
const CA_TODAY = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const caKey = s => String(s == null ? '' : s).trim().replace(/\s+/g, ' ').toLowerCase();
const caTidy = s => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
const caNum = v => { const n = Number(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : 0; };
const caInr = n => (typeof money === 'function' ? money(n) : '₹' + Math.round(n || 0).toLocaleString('en-IN'));
const caEsc = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s));

/* ---------------------------------------------------------------------
   THE PLATFORM MASTER — read from configuration, never typed here
   --------------------------------------------------------------------- */
/* A legacy import line names its platform by id (finowise, ar, nj). */
function caPlatformName(raw){
  const s = caTidy(raw);
  if(!s) return '';
  const legacy = (typeof IMPORT_PLATFORMS !== 'undefined' ? IMPORT_PLATFORMS : []).find(p=>p.id === s || caKey(p.label) === caKey(s));
  return legacy ? legacy.label : s;
}
function caInsurerNames(){
  const out = [];
  if(typeof INS_COMPANIES !== 'undefined') INS_COMPANIES.forEach(n=>{ if(n && n !== 'Other') out.push(n); });
  (DB.amcs || []).forEach(a=>{ if(a && !a.deletedAt && /insur/i.test(a.type || '') && a.name) out.push(a.name); });
  return out;
}
/* Every platform and insurance provider, each once: {key, name, kinds:[...], insurer, from:[...]}. */
function caPlatformMaster(){
  const map = new Map();
  const add = (name, kind, from, insurer) => {
    const n = caPlatformName(name); if(!n || /^(other|others|none|n\/?a)$/i.test(n)) return;   // a list's placeholder, not a platform
    const k = caKey(n);
    if(!map.has(k)) map.set(k, {key: k, name: n, kinds: [], insurer: false, from: []});
    const p = map.get(k);
    if(kind && p.kinds.indexOf(kind) < 0) p.kinds.push(kind);
    if(from && p.from.indexOf(from) < 0) p.from.push(from);
    if(insurer) p.insurer = true;
  };
  if(typeof maPlatformsAll === 'function') maPlatformsAll().forEach(p=>add(p.name, p.product, 'Multi-asset platforms', p.product === 'Insurance'));
  (typeof IMPORT_PLATFORMS !== 'undefined' ? IMPORT_PLATFORMS : []).forEach(p=>add(p.label, 'MF', 'Platform imports'));
  if(typeof cfgLabels === 'function') try { cfgLabels('alloc.platforms').forEach(n=>add(n, '', 'Asset Allocation platforms')); } catch(e){}
  caInsurerNames().forEach(n=>add(n, 'Insurance', 'Insurance providers', true));
  /* What the records name that the lists do not — a platform typed on a client, a provider on a policy. */
  (DB.clients || []).forEach(c=>{ if(c && !c.deletedAt){
    (Array.isArray(c.platformAccounts) ? c.platformAccounts : []).forEach(a=>a && add(a.platform, '', 'Client platform accounts'));
    if(c.insCompany && typeof insCompanyName === 'function') add(insCompanyName(c), 'Insurance', 'Insurance onboarding', true);
  }});
  (DB.insurancePolicies || []).forEach(p=>{ if(p && !p.deletedAt && p.provider) add(p.provider, 'Insurance', 'Insurance policies', true); });
  (DB.platformHoldings || []).concat(DB.platformSips || []).forEach(h=>{ if(h && !h.deletedAt && h.platform) add(h.platform, h.product || '', 'Uploaded reports'); });
  return Array.from(map.values()).sort((a, b)=>a.name.localeCompare(b.name));
}

/* ---------------------------------------------------------------------
   AUDIT MODE — the setting
   --------------------------------------------------------------------- */
const CA_AUDIT_CATEGORIES = [
  ['clientMaster', 'Client Master'],
  ['platformClientId', 'Platform Client ID'],
  ['kyc', 'KYC Details'],
  ['aum', 'AUM'],
  ['sip', 'SIP Details'],
  ['transactions', 'Transactions'],
  ['insurance', 'Insurance Policies'],
  ['portfolio', 'Portfolio Details'],
  ['mismatch', 'Missing or mismatched records'],
];
function caAuditCfg(){
  const a = DB.auditMode;
  return (a && typeof a === 'object' && !Array.isArray(a)) ? a : {};
}
function caAuditOn(){ return !!caAuditCfg().on; }
let _caScope = null;
/* The scope in force: null when Audit Mode is off. clientIds is null when no platform was chosen. */
function caAuditScope(){
  const a = caAuditCfg();
  if(!a.on) return null;
  const sig = [a.updatedAt, (a.platforms || []).join('|'), (a.categories || []).join('|'), DB.clients && DB.clients.length,
    (DB.platformHoldings || []).length, (DB.platformSips || []).length, (DB.insurancePolicies || []).length, (DB.assetUploads || []).length].join('#');
  if(_caScope && _caScope.sig === sig && _caScope.clientsRef === DB.clients && Date.now() - _caScope.at < 3000) return _caScope.scope;
  const platforms = new Set((a.platforms || []).map(caKey));
  const categories = new Set(a.categories || []);
  let clientIds = null;
  if(platforms.size){
    clientIds = new Set();
    caRawIndex().rows.forEach(r=>{ if(r.clientId && platforms.has(r.key)) clientIds.add(r.clientId); });
    if(!categories.size || categories.has('insurance')) caAllPolicies().forEach(p=>{ if(p.clientId && platforms.has(caKey(p.provider))) clientIds.add(p.clientId); });
  }
  const scope = {platforms, categories, clientIds};
  _caScope = {sig, clientsRef: DB.clients, at: Date.now(), scope};
  return scope;
}
function caAuditInvalidate(){ _caScope = null; _caIdx = null; }
function caAuditHasCat(id){ const s = caAuditScope(); return !s || !s.categories.size || s.categories.has(id); }
function caAuditPlatformOk(name){ const s = caAuditScope(); return !s || !s.platforms.size || s.platforms.has(caKey(caPlatformName(name))); }
/* Called by visibleRecords(): the rows of a list the audit scope leaves in. The list itself is never changed. */
const CA_AUDIT_PLATFORM_STORES = ['platformHoldings', 'platformSips', 'transactions', 'businessEntries'];
function caAuditNarrow(list){
  const s = caAuditScope();
  if(!s || !Array.isArray(list)) return list;
  if(list === DB.clients) return s.clientIds ? list.filter(c=>c && s.clientIds.has(c.id)) : list;
  if(!s.clientIds) return list;
  const byPlatform = CA_AUDIT_PLATFORM_STORES.some(k=>DB[k] === list);
  const byClient = byPlatform || ['reviews', 'tasks', 'queries', 'meetings', 'callEntries', 'recommendations', 'communications',
    'clientGoals', 'clientDocuments', 'insurancePolicies', 'reviewHistory'].some(k=>DB[k] === list);
  if(!byClient) return list;
  return list.filter(r=>{
    if(!r || !r.clientId) return true;                       // a lead's row, or one tied to nobody: not a client record
    if(!s.clientIds.has(r.clientId)) return false;
    if(byPlatform && r.platform) return s.platforms.has(caKey(caPlatformName(r.platform)));
    if(list === DB.insurancePolicies) return s.platforms.has(caKey(r.provider));
    return true;
  });
}
function caAuditBannerHtml(){
  const s = caAuditScope();
  if(!s) return '';
  const names = caPlatformMaster().filter(p=>s.platforms.has(p.key)).map(p=>p.name);
  const cats = CA_AUDIT_CATEGORIES.filter(([k])=>s.categories.has(k)).map(([, l])=>l);
  return `<div class="ca-audit-banner" id="caAuditBanner">🔍 <b>Audit Mode is ON</b> —
    ${names.length ? 'showing ' + (s.clientIds ? s.clientIds.size + ' client' + (s.clientIds.size === 1 ? '' : 's') + ' on ' : '') + caEsc(names.join(', ')) : 'all platforms'}
    ${cats.length ? ' · checking ' + caEsc(cats.join(', ')) : ''}.
    <span class="small-note" style="margin:0">Records outside the scope are hidden, not changed.</span>
    ${isAdmin() ? `<a href="javascript:void(0)" class="cell-link" onclick="navigate('settings','auditmode')">Setup › Audit Mode</a>` : ''}</div>`;
}

/* ---------------------------------------------------------------------
   ONE ROW PER CLIENT AND PLATFORM
   --------------------------------------------------------------------- */
let _caIdx = null;
function caRawIndex(){
  const c0 = _caIdx;
  if(c0 && c0.clientsRef === DB.clients && c0.hRef === DB.platformHoldings && c0.sRef === DB.platformSips && c0.tRef === DB.transactions
     && c0.nC === (DB.clients || []).length && c0.nH === (DB.platformHoldings || []).length && c0.nS === (DB.platformSips || []).length
     && c0.nU === (DB.assetUploads || []).length && Date.now() - c0.at < 2000) return c0;
  const clients = (DB.clients || []).filter(c=>c && !c.deletedAt);
  const byId = new Map(clients.map(c=>[c.id, c]));
  const rows = new Map();
  const rowOf = (ck, clientId, platform) => {
    const name = caPlatformName(platform); if(!name) return null;
    const k = ck + '|' + caKey(name);
    if(!rows.has(k)){
      const c = clientId ? byId.get(clientId) : null;
      rows.set(k, {id: k, key: caKey(name), platform: name, clientId: c ? c.id : '', client: c || null,
        name: c ? (c.cmsName || '') : '', pan: c ? (c.pan || '') : '', mobile: c ? (c.mobile || '') : '', email: c ? (c.email || '') : '',
        platformClientId: '', idFrom: '', products: [], aum: 0, invested: 0, holdings: 0, sip: 0, sips: 0,
        txns: 0, txnAmount: 0, lastTxn: '', asOf: '', mapped: false, activation: ''});
    }
    return rows.get(k);
  };
  const addProduct = (r, p) => { if(p && r.products.indexOf(p) < 0) r.products.push(p); };
  clients.forEach(c=>{
    (Array.isArray(c.platformAccounts) ? c.platformAccounts : []).forEach(a=>{
      if(!a || !a.platform) return;
      const r = rowOf('c:' + c.id, c.id, a.platform); if(!r) return;
      r.platformClientId = a.clientCode || r.platformClientId; r.idFrom = 'Account Activation'; r.mapped = true;
    });
    const act = c.platformActivation || {};
    Object.keys(act).forEach(p=>{ const r = rowOf('c:' + c.id, c.id, p); if(r) r.activation = act[p]; });
  });
  (DB.platformHoldings || []).forEach(h=>{
    if(!h || h.deletedAt || !h.clientId || !byId.has(h.clientId)) return;
    const r = rowOf('c:' + h.clientId, h.clientId, h.platform); if(!r) return;
    r.aum += caNum(h.current); r.invested += caNum(h.invested); r.holdings += Number(h.schemes) || 1; addProduct(r, h.product || 'MF');
    const code = h.platformClientCode || h.clientCode || '';
    if(code && !r.platformClientId){ r.platformClientId = code; r.idFrom = 'Uploaded report'; }
    const at = String(h.reportAsOn || h.asOf || '').slice(0, 10); if(at > r.asOf) r.asOf = at;
  });
  (DB.platformSips || []).forEach(s=>{
    if(!s || s.deletedAt || !s.clientId || !byId.has(s.clientId)) return;
    const r = rowOf('c:' + s.clientId, s.clientId, s.platform); if(!r) return;
    r.sip += caNum(s.monthlyAmount || s.amount); r.sips++; addProduct(r, s.product || 'MF');
    if(s.platformClientId && !r.platformClientId){ r.platformClientId = s.platformClientId; r.idFrom = 'Uploaded report'; }
  });
  /* The multi-asset upload rows: the platform's own client code, and the investors no BOSS client matches. */
  if(typeof maState === 'function') try {
    const st = maState();
    st.holdings.concat(st.sips).forEach(x=>{
      const cid = x._c && x._c.clientId;
      const code = caTidy(x.client_id);
      if(cid){
        const r = rows.get('c:' + cid + '|' + caKey(caPlatformName(x.platform)));
        if(r && code && !r.platformClientId){ r.platformClientId = code; r.idFrom = 'Uploaded report'; }
        return;
      }
      const r = rowOf((x._c && x._c.ck) || 'n:?', '', x.platform); if(!r) return;
      r.name = (x._c && x._c.name) || x.client_name || ''; r.pan = (x._c && x._c.pan) || ''; r.unlinked = true;
      if(code && !r.platformClientId){ r.platformClientId = code; r.idFrom = 'Uploaded report'; }
      addProduct(r, x.product);
      if(x._u && x._u.kind === 'sip'){ if(x.live){ r.sip += caNum(x.monthly_amount || x.sip_amount); r.sips++; } }
      else if(x.product !== 'LAS'){ r.aum += caNum(x.current_value); r.invested += caNum(x.invested); r.holdings++; }
    });
  } catch(e){ /* the upload rows are not loaded on this page: the client lines above still stand */ }
  (DB.transactions || []).concat(DB.businessEntries || []).forEach(t=>{
    if(!t || t.deletedAt || !t.clientId || !t.platform || !byId.has(t.clientId)) return;
    const r = rowOf('c:' + t.clientId, t.clientId, t.platform); if(!r) return;
    r.txns++; r.txnAmount += caNum(t.amount); addProduct(r, t.product || '');
    const d = String(t.executionDate || t.transactionDate || t.createdAt || '').slice(0, 10); if(d > r.lastTxn) r.lastTxn = d;
  });
  rows.forEach(r=>{
    r.status = r.unlinked ? 'Not linked to a BOSS client'
      : (r.aum > 0 || r.sip > 0) ? 'Active'
      : r.activation === 'No' ? 'Not activated'
      : r.txns ? 'Transacted — no holdings reported'
      : 'Mapped — no holdings reported';
  });
  _caIdx = {clientsRef: DB.clients, hRef: DB.platformHoldings, sRef: DB.platformSips, tRef: DB.transactions,
    nC: (DB.clients || []).length, nH: (DB.platformHoldings || []).length, nS: (DB.platformSips || []).length, nU: (DB.assetUploads || []).length,
    at: Date.now(), rows: Array.from(rows.values())};
  return _caIdx;
}
/* The rows this person may see, inside the audit scope. */
function caRows(){
  const vis = new Set(visibleRecords(DB.clients || [], c=>c.rmName, c=>c.branch).map(c=>c.id));
  const loose = typeof maCanUpload === 'function' ? maCanUpload() : isAdmin();
  return caRawIndex().rows.filter(r=>(r.clientId ? vis.has(r.clientId) : loose) && caAuditPlatformOk(r.platform));
}
/* The platforms the Multi-Assets dropdown offers: every one in the master, plus any a record names, within the audit scope. */
function caPlatformChoices(){
  const rows = caRows();
  const n = new Map(); rows.forEach(r=>n.set(r.key, (n.get(r.key) || 0) + 1));
  return caPlatformMaster().filter(p=>!(p.insurer && p.kinds.length === 1) || n.has(p.key))
    .filter(p=>caAuditPlatformOk(p.name)).map(p=>Object.assign({}, p, {clients: n.get(p.key) || 0}));
}

/* ---------------------------------------------------------------------
   MULTI-ASSETS — the book, platform by platform
   --------------------------------------------------------------------- */
window._caMa = window._caMa || {platform: '', q: '', product: '', status: '', rm: '', branch: '', link: '', sort: 'aum'};
function caMaFiltered(){
  const f = window._caMa;
  const q = caKey(f.q);
  let rows = caRows().filter(r=>!f.platform || r.key === f.platform);
  if(f.product) rows = rows.filter(r=>r.products.indexOf(f.product) >= 0);
  if(f.status) rows = rows.filter(r=>r.status === f.status);
  if(f.rm) rows = rows.filter(r=>r.client && r.client.rmName === f.rm);
  if(f.branch) rows = rows.filter(r=>r.client && r.client.branch === f.branch);
  if(f.link === 'noid') rows = rows.filter(r=>!r.platformClientId);
  if(f.link === 'unlinked') rows = rows.filter(r=>!r.clientId);
  if(q) rows = rows.filter(r=>[r.name, r.pan, r.mobile, r.email, r.platformClientId, r.clientId, r.platform].some(v=>caKey(v).indexOf(q) >= 0));
  const by = {aum: (a, b)=>b.aum - a.aum, sip: (a, b)=>b.sip - a.sip, name: (a, b)=>String(a.name).localeCompare(String(b.name)),
    txn: (a, b)=>String(b.lastTxn).localeCompare(String(a.lastTxn))}[f.sort] || ((a, b)=>b.aum - a.aum);
  return rows.sort(by);
}
function caMaSet(k, v){ window._caMa[k] = v; if(k !== 'q') render(); else caMaRedrawTable(); }
function caMaRedrawTable(){
  const host = document.getElementById('caMaTableHost');
  if(host) host.innerHTML = caMaTableHtml(caMaFiltered()); else render();
}
function caStatusTone(s){ return s === 'Active' ? 'ok' : /^Not linked|Not activated/.test(s) ? 'danger' : 'warn'; }
function caMaTableHtml(rows){
  if(!window._caMa.platform) return `<div class="empty" id="caMaPick">Choose a platform above to list every client on it.</div>`;
  const page = rows.slice(0, 500);
  return `<div class="table-wrap"><table id="caMaTable">
    <thead><tr><th>Client Name</th><th>PAN</th><th>Mobile</th><th>Email</th><th>Platform</th><th>Platform Client ID</th>
      <th>Investment Details</th><th class="num">AUM</th><th>SIP Details</th><th>Transactions</th><th>Account Status</th></tr></thead>
    <tbody>${page.map(r=>`<tr class="${r.clientId ? 'row-clickable' : ''}" data-ca-client="${caEsc(r.clientId)}"
        ${r.clientId ? `onclick="caOpenClient('${caEsc(r.clientId)}','multiassets')"` : ''}>
      <td style="font-weight:700">${caEsc(r.name || '—')}${r.clientId ? `<div class="small-note" style="margin:0">${caEsc(r.clientId)}</div>` : ''}</td>
      <td class="pan-cell">${caEsc(typeof panText === 'function' ? panText(r.pan) : r.pan)}</td>
      <td>${caEsc(r.mobile || '—')}</td><td>${caEsc(r.email || '—')}</td>
      <td>${caEsc(r.platform)}</td>
      <td>${r.platformClientId ? `<b>${caEsc(r.platformClientId)}</b><div class="small-note" style="margin:0">${caEsc(r.idFrom)}</div>` : '<span class="badge warn">Not mapped</span>'}</td>
      <td>${caEsc(r.products.join(', ') || '—')}${r.holdings ? `<div class="small-note" style="margin:0">${r.holdings} holding${r.holdings === 1 ? '' : 's'} · invested ${caInr(r.invested)}</div>` : ''}</td>
      <td class="num">${caInr(r.aum)}${r.asOf ? `<div class="small-note" style="margin:0">as of ${caEsc(fmtDate(r.asOf))}</div>` : ''}</td>
      <td>${r.sips ? `${r.sips} SIP${r.sips === 1 ? '' : 's'} · ${caInr(r.sip)}/m` : '—'}</td>
      <td>${r.txns ? `${r.txns} · ${caInr(r.txnAmount)}${r.lastTxn ? `<div class="small-note" style="margin:0">last ${caEsc(fmtDate(r.lastTxn))}</div>` : ''}` : '—'}</td>
      <td><span class="badge ${caStatusTone(r.status)}">${caEsc(r.status)}</span></td></tr>`).join('')
      || `<tr><td colspan="11" class="empty">No client on this platform matches.</td></tr>`}</tbody></table></div>
    ${rows.length > page.length ? `<div class="small-note">Showing the first ${page.length} of ${rows.length}. Narrow the filters, or export them all.</div>` : ''}`;
}
function caOpenClient(id, tab){ window._clientTab = tab || 'overview'; navigate('cms', id); }
function caCmsViewTabs(cur){
  const tabs = [['clients', 'Clients'], ['multiassets', 'Multi-Assets'], ['insurance', 'Insurance']];
  return `<div class="ca-viewtabs" id="caCmsViewTabs">${tabs.map(([k, l])=>`<button class="btn sm ${cur === k ? 'primary' : 'ghost'}"
    data-ca-view="${k}" onclick="window._cmsView='${k}'; render()">${l}</button>`).join('')}</div>`;
}
function caViewMultiAssets(){
  const f = window._caMa;
  const choices = caPlatformChoices();
  if(f.platform && !choices.some(p=>p.key === f.platform)) f.platform = '';
  const all = caRows();
  const rows = caMaFiltered();
  const inPf = f.platform ? all.filter(r=>r.key === f.platform) : [];
  const sum = (list, k) => list.reduce((s, r)=>s + (r[k] || 0), 0);
  const products = Array.from(new Set(inPf.reduce((a, r)=>a.concat(r.products), []))).sort();
  const statuses = Array.from(new Set(inPf.map(r=>r.status))).sort();
  const rms = Array.from(new Set(inPf.map(r=>r.client && r.client.rmName).filter(Boolean)));
  const branches = Array.from(new Set(inPf.map(r=>r.client && r.client.branch).filter(Boolean))).sort();
  const sel = (k, list, label) => `<select class="list-sort" style="width:auto" data-ca-filter="${k}" onchange="caMaSet('${k}', this.value)">
      <option value="">${caEsc(label)}</option>${list.map(([v, l])=>`<option value="${caEsc(v)}" ${f[k] === v ? 'selected' : ''}>${caEsc(l)}</option>`).join('')}</select>`;
  return `
    ${moduleHeader({title: 'CMS — Multi-Assets', subtitle: 'Every client on a platform, with the client ID that platform gave them',
      actions: [
        f.platform && caMayExport() && {label: 'Export', icon: '↓', onclick: 'caMaExport()'},
      ]})}
    ${caCmsViewTabs('multiassets')}
    ${caAuditBannerHtml()}
    <div class="card" style="padding:12px 14px">
      <div class="row" style="gap:10px;flex-wrap:wrap;align-items:center">
        <label style="font-weight:700">Platform</label>
        <select id="caMaPlatform" class="list-sort" style="min-width:240px" onchange="caMaSet('platform', this.value)">
          <option value="">— Choose a platform —</option>
          ${choices.map(p=>`<option value="${caEsc(p.key)}" ${f.platform === p.key ? 'selected' : ''}>${caEsc(p.name)}${p.kinds.length ? ' · ' + caEsc(p.kinds.join(', ')) : ''} (${p.clients})</option>`).join('')}
        </select>
        <span class="small-note" style="margin:0">${choices.length} platform${choices.length === 1 ? '' : 's'}, from Setup › Import templates, Asset Allocation and the records themselves.</span>
      </div>
    </div>
    ${f.platform ? kpiCards([
      {label: 'Clients', value: String(inPf.length)},
      {label: 'AUM', value: caInr(sum(inPf, 'aum'))},
      {label: 'Monthly SIP', value: caInr(sum(inPf, 'sip'))},
      {label: 'Client ID mapped', value: inPf.filter(r=>r.platformClientId).length + ' / ' + inPf.length, tone: inPf.some(r=>!r.platformClientId) ? 'warn' : 'ok'},
      {label: 'Not linked to BOSS', value: String(inPf.filter(r=>!r.clientId).length), tone: inPf.some(r=>!r.clientId) ? 'danger' : ''},
    ]) : ''}
    ${f.platform ? `<div class="list-searchrow" style="flex-wrap:wrap;gap:8px">
      <input class="list-search" id="caMaSearch" placeholder="Search name, PAN, mobile, email or platform client ID" value="${caEsc(f.q)}" oninput="caMaSet('q', this.value)">
      ${sel('product', products.map(p=>[p, p]), 'All products')}
      ${sel('status', statuses.map(s=>[s, s]), 'Any status')}
      ${sel('rm', rms.map(id=>[id, teamName(id)]), 'Any RM')}
      ${sel('branch', branches.map(b=>[b, b]), 'Any branch')}
      ${sel('link', [['noid', 'Client ID not mapped'], ['unlinked', 'Not linked to a BOSS client']], 'Mapping: all')}
      ${sel('sort', [['aum', 'Sort: AUM'], ['sip', 'Sort: SIP'], ['name', 'Sort: name'], ['txn', 'Sort: last transaction']], 'Sort')}
      ${(f.q || f.product || f.status || f.rm || f.branch || f.link) ? `<button class="btn sm ghost" onclick="Object.assign(window._caMa,{q:'',product:'',status:'',rm:'',branch:'',link:''}); render()">Clear filters</button>` : ''}
      <span class="small-note" style="margin:0" id="caMaCount">${rows.length} shown</span>
    </div>` : ''}
    <div id="caMaTableHost">${caMaTableHtml(rows)}</div>`;
}
function caMayExport(){
  return isAdmin() || (typeof exportSource === 'function' && exportSource('clients') && exportMay(exportSource('clients'))) || can('CMS', 'export');
}
function caMaExport(){
  const rows = caMaFiltered();
  if(!rows.length){ alert('No data found.'); return; }
  const pf = (caPlatformMaster().find(p=>p.key === window._caMa.platform) || {}).name || 'Platform';
  const head = ['Client Name', 'BOSS Client ID', 'PAN', 'Mobile', 'Email', 'Platform Name', 'Platform Client ID', 'Client ID From', 'Products', 'Holdings',
    'Invested', 'AUM', 'AUM As Of', 'SIPs', 'Monthly SIP', 'Transactions', 'Transaction Amount', 'Last Transaction', 'Account Status', 'RM', 'Branch'];
  const body = rows.map(r=>[r.name, r.clientId, r.pan, r.mobile, r.email, r.platform, r.platformClientId, r.idFrom, r.products.join(', '), r.holdings,
    Math.round(r.invested), Math.round(r.aum), r.asOf, r.sips, Math.round(r.sip), r.txns, Math.round(r.txnAmount), r.lastTxn, r.status,
    r.client ? teamName(r.client.rmName) : '', r.client ? (r.client.branch || '') : '']);
  const sheets = [{name: 'Clients', rows: [head].concat(body)}];
  const s = caAuditScope();
  if(s) sheets.push({name: 'Audit scope', rows: caAuditScopeRows()});
  downloadXlsx(sheets, 'Multi_Assets_' + pf.replace(/[^\w]+/g, '_') + '_' + CA_TODAY() + '.xlsx');
  caLogExport('Multi-Assets · ' + pf, rows.length);
}
function caLogExport(what, n){
  try {
    if(!Array.isArray(DB.exportHistory)) return;
    DB.exportHistory.push({id: uid('EXP'), at: new Date().toISOString(), by: currentUser, source: what, rows: n,
      auditMode: caAuditOn() ? true : undefined});
    save('exportHistory');
  } catch(e){}
}

/* ---- on the client's own page ---- */
function caClientMultiAssets(c){
  const rows = caRawIndex().rows.filter(r=>r.clientId === c.id);
  const shown = rows.filter(r=>caAuditPlatformOk(r.platform));
  const hidden = rows.length - shown.length;
  const mayEdit = can('CMS', 'edit');
  const sum = k => shown.reduce((s, r)=>s + r[k], 0);
  return `
    ${caAuditBannerHtml()}
    <div class="card prof-card" id="caClientMa">
      <div class="between" style="margin-bottom:8px">
        <div class="section-title" style="margin:0">🏦 Platforms &amp; Client IDs</div>
        ${mayEdit ? `<button class="btn sm primary" onclick="caEditPlatformIds('${caEsc(c.id)}')">✎ Maintain platform client IDs</button>` : ''}
      </div>
      ${kpiCards([{label: 'Platforms', value: String(shown.length)}, {label: 'AUM', value: caInr(sum('aum'))},
        {label: 'Monthly SIP', value: caInr(sum('sip'))}, {label: 'Transactions', value: String(sum('txns'))}])}
      <div class="table-wrap"><table>
        <thead><tr><th>Platform</th><th>Platform Client ID</th><th>Products</th><th class="num">Invested</th><th class="num">AUM</th>
          <th>SIPs</th><th>Transactions</th><th>Account Status</th><th></th></tr></thead>
        <tbody>${shown.map(r=>`<tr>
          <td style="font-weight:700">${caEsc(r.platform)}</td>
          <td>${r.platformClientId ? `<b>${caEsc(r.platformClientId)}</b><div class="small-note" style="margin:0">${caEsc(r.idFrom)}</div>` : '<span class="badge warn">Not mapped</span>'}</td>
          <td>${caEsc(r.products.join(', ') || '—')}</td>
          <td class="num">${caInr(r.invested)}</td><td class="num">${caInr(r.aum)}</td>
          <td>${r.sips ? r.sips + ' · ' + caInr(r.sip) + '/m' : '—'}</td>
          <td>${r.txns ? r.txns + (r.lastTxn ? ' · last ' + caEsc(fmtDate(r.lastTxn)) : '') : '—'}</td>
          <td><span class="badge ${caStatusTone(r.status)}">${caEsc(r.status)}</span></td>
          <td><button class="btn sm ghost" onclick="window._caMa.platform='${caEsc(r.key)}'; window._cmsView='multiassets'; navigate('cms')">All on ${caEsc(r.platform)} →</button></td>
        </tr>`).join('') || `<tr><td colspan="9" class="empty">No platform is recorded for this client yet. ${mayEdit ? 'Add the platforms and the client ID each gave them with “Maintain platform client IDs”.' : ''}</td></tr>`}</tbody>
      </table></div>
      ${hidden ? `<div class="small-note">${hidden} platform${hidden === 1 ? ' is' : 's are'} outside the active audit scope and not shown.</div>` : ''}
      <div class="small-note">The client IDs are the ones recorded at Account Activation and here; where none was entered, the code the platform's own report carried is shown.
        Holdings and SIPs come from the platform uploads (Setup › Platform Import Mapping), transactions from the Transaction Tracker.</div>
    </div>
    ${typeof maClientBlockHtml === 'function' ? (()=>{ try { return maClientBlockHtml(c.id) || ''; } catch(e){ return ''; } })() : ''}`;
}
function caEditPlatformIds(clientId){
  const c = recById(DB.clients, clientId); if(!c) return;
  const have = Array.isArray(c.platformAccounts) ? c.platformAccounts.filter(a=>a && a.platform) : [];
  const seen = new Set(have.map(a=>caKey(a.platform)));
  const fromData = caRawIndex().rows.filter(r=>r.clientId === clientId && !seen.has(r.key))
    .map(r=>({platform: r.platform, clientCode: r.idFrom === 'Uploaded report' ? r.platformClientId : ''}));
  const start = have.concat(fromData);
  window._caPidN = Math.max(start.length, 1);
  const opts = caPlatformMaster().filter(p=>!p.insurer || p.kinds.length > 1).map(p=>p.name);
  const row = (i, a) => `<tr id="caPidRow_${i}"><td><input list="caPidPlatforms" id="f_caPf_${i}" value="${caEsc((a && a.platform) || '')}" placeholder="Platform"></td>
    <td><input id="f_caCode_${i}" value="${caEsc((a && a.clientCode) || '')}" placeholder="Client ID on that platform"></td>
    <td style="width:40px"><button class="btn sm ghost" title="Remove" onclick="document.getElementById('caPidRow_${i}').remove()">✕</button></td></tr>`;
  window._caPidRow = row;
  openModal('Platform client IDs — ' + (c.cmsName || c.id), `
    <div class="small-note" style="margin-top:0">One line per platform the client is on, with the client ID that platform gave them. This is the same list
      Account Activation keeps; the client's holdings, SIPs and transactions are not touched.</div>
    <datalist id="caPidPlatforms">${opts.map(o=>`<option value="${caEsc(o)}">`).join('')}</datalist>
    <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Platform</th><th>Client ID</th><th></th></tr></thead>
      <tbody id="caPidRows">${(start.length ? start : [{}]).map((a, i)=>row(i, a)).join('')}</tbody></table></div>
    <button class="btn sm" style="margin-top:8px" onclick="const i=++window._caPidN; document.getElementById('caPidRows').insertAdjacentHTML('beforeend', window._caPidRow(i, null))">+ Add a platform</button>`,
    `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" id="caPidSave" onclick="caSavePlatformIds('${caEsc(clientId)}')">Save</button>`);
}
async function caSavePlatformIds(clientId){
  const c = recById(DB.clients, clientId); if(!c) return;
  if(!can('CMS', 'edit')){ alert('You do not have Edit permission on CMS.'); return; }
  const rows = [...document.querySelectorAll('#caPidRows tr')].map(tr=>{
    const i = tr.id.replace('caPidRow_', '');
    return {platform: caTidy((document.getElementById('f_caPf_' + i) || {}).value), clientCode: caTidy((document.getElementById('f_caCode_' + i) || {}).value)};
  }).filter(r=>r.platform || r.clientCode);
  const half = rows.find(r=>!r.platform);
  if(half){ alert('Name the platform for client ID ' + half.clientCode + '.'); return; }
  const seen = {}; const dup = rows.find(r=>{ const k = caKey(r.platform); if(seen[k]) return true; seen[k] = 1; return false; });
  if(dup){ alert(dup.platform + ' is listed twice. Keep one line per platform.'); return; }
  /* A platform ID used by another client on the same platform is almost always a typing slip. */
  const clash = rows.find(r=>r.clientCode && (DB.clients || []).some(o=>o && !o.deletedAt && o.id !== clientId
    && (o.platformAccounts || []).some(a=>a && caKey(a.platform) === caKey(r.platform) && caKey(a.clientCode) === caKey(r.clientCode))));
  if(clash && !confirm(clash.platform + ' client ID ' + clash.clientCode + ' is already recorded on another client. Save it here as well?')) return;
  const now = new Date().toISOString(), before = Array.isArray(c.platformAccounts) ? c.platformAccounts.filter(a=>a && a.platform) : [];
  const kept = rows.filter(r=>r.clientCode);
  c.platformAccounts = kept.map(r=>before.find(b=>caKey(b.platform) === caKey(r.platform) && b.clientCode === r.clientCode)
    || {platform: r.platform, clientCode: r.clientCode, at: now, by: currentUser});
  await save('clients');
  const changes = [];
  kept.forEach(r=>{ const was = before.find(b=>caKey(b.platform) === caKey(r.platform)); if(!was || was.clientCode !== r.clientCode)
    changes.push({field: r.platform, oldValue: was ? was.clientCode : '', newValue: r.clientCode}); });
  before.forEach(b=>{ if(!kept.some(r=>caKey(r.platform) === caKey(b.platform))) changes.push({field: b.platform, oldValue: b.clientCode, newValue: ''}); });
  if(changes.length) await logAudit('CMS', clientId, 'Platform Client IDs Updated', changes);
  caAuditInvalidate();
  closeModal(); render();
}

/* ---------------------------------------------------------------------
   INSURANCE
   --------------------------------------------------------------------- */
const CA_INS_CATEGORIES = ['Life', 'Health', 'General', 'Other'];
const CA_INS_FREQ = ['Monthly', 'Quarterly', 'Half-Yearly', 'Yearly', 'Single'];
const CA_INS_STATUS = ['Active', 'Proposal', 'Grace period', 'Lapsed', 'Paid-up', 'Surrendered', 'Matured', 'Expired', 'Claim settled', 'Cancelled'];
const CA_INS_FIELDS = [
  ['provider', 'Insurance Provider', 'provider', 1], ['planName', 'Plan Name / Details', 'text', 1], ['category', 'Insurance Category', 'category', 1],
  ['subType', 'Type (term, ULIP, family floater, motor …)', 'text'], ['policyNumber', 'Policy Number', 'text', 1],
  ['policyholderName', 'Policyholder Name', 'text', 1], ['insuredMembers', 'Insured Member Details', 'textarea'],
  ['premiumAmount', 'Premium Amount (₹)', 'money', 1], ['premiumFrequency', 'Premium Frequency', 'freq', 1],
  ['startDate', 'Policy Start Date', 'date', 1], ['expiryDate', 'Policy Expiry Date', 'date'],
  ['sumAssured', 'Sum Assured / Coverage (₹)', 'money', 1], ['status', 'Policy Status', 'status', 1],
  ['nomineeName', 'Nominee Name', 'text'], ['nomineeRelation', 'Nominee Relationship', 'text'], ['nomineeShare', 'Nominee Share (%)', 'text'],
  ['renewalDate', 'Next Renewal / Premium Due', 'date'], ['maturityDate', 'Maturity Date', 'date'], ['maturityAmount', 'Maturity Amount (₹)', 'money'],
  ['policyTerm', 'Policy Term (years)', 'text'], ['payingTerm', 'Premium Paying Term (years)', 'text'], ['remarks', 'Remarks', 'textarea'],
];
function caInsCategoryOf(raw){
  const s = String(raw || '');
  if(/life/i.test(s)) return 'Life';
  if(/health|medi/i.test(s)) return 'Health';
  if(/general|motor|travel|marine|business|home|fire/i.test(s)) return 'General';
  return s ? 'Other' : '';
}
/* Every policy BOSS knows: the register's own, and the one the onboarding route wrote on the client. */
function caAllPolicies(){
  const out = [];
  (DB.insurancePolicies || []).forEach(p=>{ if(p && !p.deletedAt) out.push(Object.assign({}, p, {_src: 'register'})); });
  (DB.clients || []).forEach(c=>{
    if(!c || c.deletedAt) return;
    if(c.insPolicyNo || (c.insCompany && c.insuranceStatus)){
      out.push({id: 'onb:' + c.id, clientId: c.id, _src: 'onboarding', provider: typeof insCompanyName === 'function' ? insCompanyName(c) : c.insCompany,
        planName: c.insPlanName || '', category: caInsCategoryOf(c.insGeneralCategory === 'Health' ? 'Health' : c.insCategory),
        subType: typeof insTypeOf === 'function' ? insTypeOf(c) : '', policyNumber: c.insPolicyNo || '', policyholderName: c.cmsName || '',
        insuredMembers: '', premiumAmount: c.insPremium || '', premiumFrequency: c.insPremiumFrequency || '', startDate: c.insCommencementDate || '',
        expiryDate: c.insMaturityDate || '', sumAssured: c.insSumAssured || '', status: c.insPolicyNo ? (c.insuranceStatus === 'Expired' ? 'Expired' : (c.insuranceStatus === 'Pending' ? 'Proposal' : 'Active')) : 'Proposal',
        nomineeName: c.insNomineeName || '', nomineeRelation: c.insNomineeRelation || '', renewalDate: c.insNextDueDate || '',
        maturityDate: c.insMaturityDate || '', policyTerm: c.insPolicyTerm || '', payingTerm: c.insPayingTerm || ''});
    }
    (c.insPastPolicies || []).forEach((p, i)=>out.push({id: 'past:' + c.id + ':' + i, clientId: c.id, _src: 'onboarding', provider: String(p.plan || '').split(' › ')[1] || '',
      planName: p.plan || '', category: caInsCategoryOf(String(p.plan || '').split(' › ')[0]), policyNumber: p.policyNo || '', policyholderName: c.cmsName || '',
      startDate: p.commencement || '', status: p.closed || 'Closed'}));
  });
  return out;
}
function caInsStatus(p){
  const s = p.status || 'Active';
  if(s === 'Active' && p.expiryDate && String(p.expiryDate).slice(0, 10) < CA_TODAY()) return 'Expired';
  return s;
}
function caInsDue(p){ return String(p.renewalDate || p.expiryDate || '').slice(0, 10); }
function caPoliciesVisible(){
  const vis = new Map(visibleRecords(DB.clients || [], c=>c.rmName, c=>c.branch).map(c=>[c.id, c]));
  const s = caAuditScope();
  if(s && s.categories.size && !s.categories.has('insurance')) return [];
  return caAllPolicies().filter(p=>vis.has(p.clientId) && (!s || !s.platforms.size || s.platforms.has(caKey(p.provider)))).map(p=>Object.assign(p, {_client: vis.get(p.clientId)}));
}
window._caIns = window._caIns || {q: '', provider: '', category: '', status: '', due: '', clientId: ''};
function caInsFiltered(list){
  const f = window._caIns, q = caKey(f.q);
  const today = CA_TODAY();
  return list.filter(p=>(!f.provider || caKey(p.provider) === f.provider) && (!f.category || p.category === f.category)
    && (!f.status || caInsStatus(p) === f.status)
    && (!f.due || (()=>{ const d = caInsDue(p); if(!d) return false; if(f.due === 'overdue') return d < today;
        const lim = new Date(Date.parse(today) + Number(f.due) * 864e5).toISOString().slice(0, 10); return d >= today && d <= lim; })())
    && (!q || [p.policyNumber, p.policyholderName, p.planName, p.provider, p._client && p._client.cmsName, p._client && p._client.pan, p.nomineeName, p.insuredMembers]
      .some(v=>caKey(v).indexOf(q) >= 0)))
    .sort((a, b)=>(caInsDue(a) || '9999').localeCompare(caInsDue(b) || '9999'));
}
function caInsSet(k, v){ window._caIns[k] = v; if(k === 'q'){ const h = document.getElementById('caInsTableHost');
  if(h){ h.innerHTML = caInsTableHtml(caInsFiltered(window._caInsBase || []), window._caInsOne); return; } } render(); }
function caInsTableHtml(list, oneClient){
  return `<div class="table-wrap"><table id="caInsTable">
    <thead><tr>${oneClient ? '' : '<th>Client</th>'}<th>Provider</th><th>Plan</th><th>Category</th><th>Policy No.</th><th>Policyholder</th>
      <th class="num">Premium</th><th>Frequency</th><th class="num">Sum Assured</th><th>Start</th><th>Expiry</th><th>Next Due</th><th>Status</th><th>Nominee</th></tr></thead>
    <tbody>${list.map(p=>{ const st = caInsStatus(p); return `<tr class="row-clickable" data-ca-policy="${caEsc(p.id)}" onclick="caInsOpen('${caEsc(p.id)}')">
      ${oneClient ? '' : `<td style="font-weight:700">${caEsc(p._client ? p._client.cmsName : p.clientId)}</td>`}
      <td>${caEsc(p.provider || '—')}</td><td>${caEsc(p.planName || '—')}${p._src === 'onboarding' ? '<div class="small-note" style="margin:0">From the onboarding route</div>' : ''}</td>
      <td>${caEsc(p.category || '—')}</td><td><b>${caEsc(p.policyNumber || '—')}</b></td><td>${caEsc(p.policyholderName || '—')}</td>
      <td class="num">${p.premiumAmount ? caInr(caNum(p.premiumAmount)) : '—'}</td><td>${caEsc(p.premiumFrequency || '—')}</td>
      <td class="num">${p.sumAssured ? caInr(caNum(p.sumAssured)) : '—'}</td>
      <td>${p.startDate ? caEsc(fmtDate(p.startDate)) : '—'}</td><td>${p.expiryDate ? caEsc(fmtDate(p.expiryDate)) : '—'}</td>
      <td>${caInsDue(p) ? caEsc(fmtDate(caInsDue(p))) : '—'}</td>
      <td><span class="badge ${st === 'Active' ? 'ok' : /Lapsed|Expired|Cancelled/.test(st) ? 'danger' : 'warn'}">${caEsc(st)}</span></td>
      <td>${caEsc(p.nomineeName || '—')}${p.nomineeRelation ? ' (' + caEsc(p.nomineeRelation) + ')' : ''}</td></tr>`; }).join('')
      || `<tr><td colspan="${oneClient ? 13 : 14}" class="empty">No policy matches.</td></tr>`}</tbody></table></div>`;
}
function caInsFiltersHtml(base){
  const f = window._caIns;
  const providers = Array.from(new Map(base.filter(p=>p.provider).map(p=>[caKey(p.provider), p.provider])).entries()).sort((a, b)=>a[1].localeCompare(b[1]));
  const sel = (k, list, label) => `<select class="list-sort" style="width:auto" data-ca-filter="ins-${k}" onchange="caInsSet('${k}', this.value)">
    <option value="">${caEsc(label)}</option>${list.map(([v, l])=>`<option value="${caEsc(v)}" ${f[k] === v ? 'selected' : ''}>${caEsc(l)}</option>`).join('')}</select>`;
  return `<div class="list-searchrow" style="flex-wrap:wrap;gap:8px">
    <input class="list-search" id="caInsSearch" placeholder="Search policy no., policyholder, plan, nominee, client" value="${caEsc(f.q)}" oninput="caInsSet('q', this.value)">
    ${sel('provider', providers, 'All providers')}
    ${sel('category', CA_INS_CATEGORIES.map(c=>[c, c]), 'All categories')}
    ${sel('status', CA_INS_STATUS.map(s=>[s, s]), 'Any status')}
    ${sel('due', [['overdue', 'Due date passed'], ['30', 'Due in 30 days'], ['60', 'Due in 60 days'], ['90', 'Due in 90 days']], 'Any due date')}
    ${(f.q || f.provider || f.category || f.status || f.due) ? `<button class="btn sm ghost" onclick="Object.assign(window._caIns,{q:'',provider:'',category:'',status:'',due:''}); render()">Clear filters</button>` : ''}
  </div>`;
}
function caInsKpis(list){
  const today = CA_TODAY(), in30 = new Date(Date.parse(today) + 30 * 864e5).toISOString().slice(0, 10);
  const active = list.filter(p=>caInsStatus(p) === 'Active');
  const annual = active.reduce((s, p)=>{ const m = {Monthly: 12, Quarterly: 4, 'Half-Yearly': 2, Yearly: 1, Single: 0}[p.premiumFrequency]; return s + caNum(p.premiumAmount) * (m === undefined ? 1 : m); }, 0);
  return kpiCards([
    {label: 'Policies', value: String(list.length)}, {label: 'Active', value: String(active.length), tone: 'ok'},
    {label: 'Cover (active)', value: caInr(active.reduce((s, p)=>s + caNum(p.sumAssured), 0))},
    {label: 'Annual premium (active)', value: caInr(annual)},
    {label: 'Due in 30 days', value: String(list.filter(p=>{ const d = caInsDue(p); return d && d >= today && d <= in30; }).length), tone: 'warn'},
  ]);
}
function caViewInsurance(){
  const base = caPoliciesVisible();
  window._caInsBase = base; window._caInsOne = false;
  const list = caInsFiltered(base);
  const s = caAuditScope();
  return `
    ${moduleHeader({title: 'CMS — Insurance', subtitle: 'Every policy, client by client',
      actions: [caMayExport() && {label: 'Export', icon: '↓', onclick: 'caInsExport()'}]})}
    ${caCmsViewTabs('insurance')}
    ${caAuditBannerHtml()}
    ${s && s.categories.size && !s.categories.has('insurance') ? `<div class="alloc-warn">Insurance Policies are outside the active audit scope, so none are shown.</div>` : ''}
    ${caInsKpis(base)}
    ${caInsFiltersHtml(base)}
    <div id="caInsTableHost">${caInsTableHtml(list, false)}</div>
    <div class="small-note">A policy is added from the client's Insurance tab. Policies the insurance onboarding route recorded are listed too, read from the client.</div>`;
}
function caClientInsurance(c){
  const base = caPoliciesVisible().filter(p=>p.clientId === c.id);
  window._caInsBase = base; window._caInsOne = true;
  const list = caInsFiltered(base);
  const mayEdit = can('CMS', 'edit');
  return `
    ${caAuditBannerHtml()}
    <div class="card prof-card" id="caClientIns">
      <div class="between" style="margin-bottom:8px">
        <div class="section-title" style="margin:0">🛡 Insurance Policies</div>
        <div class="row" style="gap:6px">
          ${base.length && caMayExport() ? `<button class="btn sm" onclick="caInsExport('${caEsc(c.id)}')">↓ Export</button>` : ''}
          ${mayEdit ? `<button class="btn sm primary" id="caInsAdd" onclick="caInsForm(null,'${caEsc(c.id)}')">+ Add Policy</button>` : ''}
        </div>
      </div>
      ${caInsKpis(base)}
      ${base.length > 3 ? caInsFiltersHtml(base) : ''}
      <div id="caInsTableHost">${caInsTableHtml(list, true)}</div>
    </div>`;
}
function caInsFind(id){ return caAllPolicies().find(p=>p.id === id) || null; }
function caInsOpen(id){
  const p = caInsFind(id); if(!p) return;
  const c = recById(DB.clients, p.clientId) || {};
  const val = (k, t) => { const v = p[k]; if(v === undefined || v === null || v === '') return '—';
    return t === 'money' ? caInr(caNum(v)) : t === 'date' ? caEsc(fmtDate(v)) : caEsc(v).replace(/\n/g, '<br>'); };
  const mine = p._src === 'register';
  openModal('Policy ' + (p.policyNumber || '') + ' — ' + (p.provider || ''), `
    <div class="small-note" style="margin-top:0">Client: <a href="javascript:void(0)" class="cell-link" onclick="closeModal(); caOpenClient('${caEsc(p.clientId)}','insurance')">${caEsc(c.cmsName || p.clientId)}</a>
      ${mine ? '' : ' · recorded by the insurance onboarding route — change it on the client\'s Insurance stage'}</div>
    <div class="prof-grid" id="caInsDetail">${CA_INS_FIELDS.map(([k, l, t])=>`<div class="prof-field"><label>${caEsc(l)}</label><div>${k === 'status' ? caEsc(caInsStatus(p)) : val(k, t)}</div></div>`).join('')}</div>
    ${mine && p.updatedAt ? `<div class="small-note">Last changed ${caEsc(fmtDateTime(p.updatedAt))} by ${caEsc(teamName(p.updatedBy))}</div>` : ''}`,
    `<button class="btn" onclick="closeModal()">Close</button>
     ${mine && can('CMS', 'delete') ? `<button class="btn danger" onclick="caInsDelete('${caEsc(p.id)}')">Delete</button>` : ''}
     ${mine && can('CMS', 'edit') ? `<button class="btn primary" onclick="caInsForm('${caEsc(p.id)}')">Edit</button>` : ''}`);
}
function caInsForm(id, clientId){
  const p = id ? (DB.insurancePolicies || []).find(x=>x.id === id) : null;
  if(id && !p) return;
  const cid = p ? p.clientId : clientId;
  const c = recById(DB.clients, cid); if(!c) return;
  const v = Object.assign({policyholderName: c.cmsName || '', status: 'Active', premiumFrequency: 'Yearly'}, p || {});
  const providers = caPlatformMaster().filter(x=>x.insurer).map(x=>x.name);
  const input = ([k, l, t, req]) => {
    const lab = `<label>${caEsc(l)}${req ? ' <span class="req">*</span>' : ''}</label>`;
    const val = caEsc(v[k] == null ? '' : v[k]);
    let ctl;
    if(t === 'provider') ctl = `<input id="f_caIns_${k}" list="caInsProviders" value="${val}" placeholder="Choose or type the insurer">`;
    else if(t === 'category') ctl = `<select id="f_caIns_${k}"><option value=""></option>${CA_INS_CATEGORIES.map(o=>`<option ${v[k] === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
    else if(t === 'freq') ctl = `<select id="f_caIns_${k}"><option value=""></option>${CA_INS_FREQ.map(o=>`<option ${v[k] === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
    else if(t === 'status') ctl = `<select id="f_caIns_${k}">${CA_INS_STATUS.map(o=>`<option ${v[k] === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
    else if(t === 'textarea') ctl = `<textarea id="f_caIns_${k}" rows="2">${val}</textarea>`;
    else if(t === 'date') ctl = `<input type="date" id="f_caIns_${k}" value="${val}">`;
    else if(t === 'money') ctl = `<input type="number" min="0" step="any" id="f_caIns_${k}" value="${val}">`;
    else ctl = `<input id="f_caIns_${k}" value="${val}">`;
    return `<div class="field${t === 'textarea' ? ' full' : ''}">${lab}${ctl}</div>`;
  };
  openModal((p ? 'Edit policy' : 'Add a policy') + ' — ' + (c.cmsName || c.id), `
    <datalist id="caInsProviders">${providers.map(o=>`<option value="${caEsc(o)}">`).join('')}</datalist>
    <div class="form-grid" id="caInsForm">${CA_INS_FIELDS.map(input).join('')}</div>`,
    `<button class="btn" onclick="closeModal()">Cancel</button>
     <button class="btn primary" id="caInsSave" onclick="caInsSave(${p ? `'${caEsc(p.id)}'` : 'null'},'${caEsc(cid)}')">Save Policy</button>`);
}
async function caInsSave(id, clientId){
  if(!can('CMS', 'edit')){ alert('You do not have Edit permission on CMS.'); return; }
  const c = recById(DB.clients, clientId); if(!c) return;
  const vals = {};
  CA_INS_FIELDS.forEach(([k, , t])=>{ const el = document.getElementById('f_caIns_' + k); if(!el) return;
    let x = String(el.value || '').trim(); if(t === 'money' && x !== '') x = String(Math.max(0, Number(x) || 0)); vals[k] = x; });
  const miss = CA_INS_FIELDS.filter(([k, , , req])=>req && !vals[k]).map(([, l])=>l);
  if(miss.length){ alert('Please fill in: ' + miss.join(', ') + '.'); return; }
  if(vals.expiryDate && vals.startDate && vals.expiryDate < vals.startDate){ alert('The expiry date is before the start date.'); return; }
  if(!Array.isArray(DB.insurancePolicies)) DB.insurancePolicies = [];
  const dupe = DB.insurancePolicies.find(x=>x && !x.deletedAt && x.id !== id && caKey(x.policyNumber) === caKey(vals.policyNumber) && caKey(x.provider) === caKey(vals.provider));
  if(dupe){ alert('Policy ' + vals.policyNumber + ' from ' + vals.provider + ' is already in the register.'); return; }
  const now = new Date().toISOString();
  let rec, details = [];
  if(id){
    rec = DB.insurancePolicies.find(x=>x.id === id); if(!rec) return;
    CA_INS_FIELDS.forEach(([k, l])=>{ if(String(rec[k] || '') !== String(vals[k] || '')) details.push({field: l, oldValue: rec[k] || '', newValue: vals[k] || ''}); });
    Object.assign(rec, vals, {updatedAt: now, updatedBy: currentUser});
  } else {
    rec = Object.assign({id: uid('INS'), clientId, branch: c.branch || '', createdAt: now, createdBy: currentUser, updatedAt: now, updatedBy: currentUser}, vals);
    DB.insurancePolicies.push(rec);
    details = [{field: 'Policy', oldValue: '', newValue: vals.provider + ' ' + vals.policyNumber}];
  }
  await save('insurancePolicies');
  await logAudit('CMS', clientId, id ? 'Insurance Policy Updated' : 'Insurance Policy Added', details);
  caAuditInvalidate();
  closeModal(); render();
}
async function caInsDelete(id){
  const rec = (DB.insurancePolicies || []).find(x=>x.id === id); if(!rec) return;
  if(!can('CMS', 'delete')){ alert('You do not have Delete permission on CMS.'); return; }
  if(!confirm('Delete policy ' + rec.policyNumber + '? It goes to the Recycle Bin and can be restored.')) return;
  rec.deletedAt = new Date().toISOString(); rec.deletedBy = currentUser;
  await save('insurancePolicies');
  await logAudit('CMS', rec.clientId, 'Insurance Policy Deleted', [{field: 'Policy', oldValue: rec.provider + ' ' + rec.policyNumber, newValue: ''}]);
  closeModal(); render();
}
function caInsExport(clientId){
  const list = caInsFiltered(caPoliciesVisible().filter(p=>!clientId || p.clientId === clientId));
  if(!list.length){ alert('No data found.'); return; }
  const head = ['Client', 'BOSS Client ID', 'PAN'].concat(CA_INS_FIELDS.map(f=>f[1])).concat(['Source']);
  const rows = list.map(p=>{ const c = p._client || {}; return [c.cmsName || '', p.clientId, c.pan || '']
    .concat(CA_INS_FIELDS.map(([k])=>k === 'status' ? caInsStatus(p) : (p[k] == null ? '' : p[k])))
    .concat([p._src === 'register' ? 'Insurance register' : 'Insurance onboarding']); });
  const sheets = [{name: 'Policies', rows: [head].concat(rows)}];
  if(caAuditScope()) sheets.push({name: 'Audit scope', rows: caAuditScopeRows()});
  downloadXlsx(sheets, 'Insurance_' + (clientId ? clientId + '_' : '') + CA_TODAY() + '.xlsx');
  caLogExport('Insurance policies', list.length);
}

/* ---------------------------------------------------------------------
   SETUP › AUDIT MODE
   --------------------------------------------------------------------- */
function caAuditScopeRows(){
  const a = caAuditCfg(), m = caPlatformMaster();
  return [['Audit Mode', a.on ? 'ON' : 'OFF'],
    ['Platforms', (a.platforms || []).map(k=>(m.find(p=>p.key === k) || {name: k}).name).join(', ') || 'All'],
    ['Categories', CA_AUDIT_CATEGORIES.filter(([k])=>(a.categories || []).indexOf(k) >= 0).map(([, l])=>l).join(', ') || 'All'],
    ['Last updated', a.updatedAt ? new Date(a.updatedAt).toLocaleString() : ''], ['By', a.updatedBy ? teamName(a.updatedBy) : ''],
    ['Exported', new Date().toLocaleString()], ['Exported by', teamName(currentUser)]];
}
function renderSettingsAuditMode(){
  if(!isAdmin()) return `<div class="empty">Only an administrator can open Audit Mode.</div>`;
  const a = caAuditCfg();
  const d = window._caAuditDraft = window._caAuditDraft || {on: !!a.on, platforms: (a.platforms || []).slice(), categories: (a.categories || []).slice()};
  const master = caPlatformMaster();
  const pfs = master.filter(p=>!p.insurer || p.kinds.some(k=>k !== 'Insurance'));
  const ins = master.filter(p=>p.insurer && p.kinds.every(k=>k === 'Insurance'));
  const box = (p) => `<label class="ca-check"><input type="checkbox" data-ca-platform="${caEsc(p.key)}" ${d.platforms.indexOf(p.key) >= 0 ? 'checked' : ''}
      onchange="caAuditToggle('platforms','${caEsc(p.key)}', this.checked)"> ${caEsc(p.name)}
      ${p.kinds.length ? `<span class="small-note" style="margin:0">${caEsc(p.kinds.join(', '))}</span>` : ''}</label>`;
  const dirty = JSON.stringify([!!a.on, (a.platforms || []).slice().sort(), (a.categories || []).slice().sort()])
    !== JSON.stringify([!!d.on, d.platforms.slice().sort(), d.categories.slice().sort()]);
  const hist = (a.history || []).slice().reverse();
  const s = caAuditScope();
  return `
    <div class="card" id="caAuditSetup">
      <div class="between">
        <div><div class="section-title" style="margin-top:0">🔍 Audit Mode</div>
          <div class="small-note" style="margin:0">While it is ON, every user sees only the clients and records of the platforms chosen here — CMS, Multi-Assets,
            Insurance, the dashboards, reports, filters and exports. It changes what is shown, never what is stored: turning it off brings everything back exactly as it was.
            Each user's own role and reach still apply.</div></div>
        <label class="ca-switch"><input type="checkbox" id="caAuditOn" ${d.on ? 'checked' : ''} onchange="window._caAuditDraft.on=this.checked; render()">
          <b>${d.on ? 'ON' : 'OFF'}</b></label>
      </div>
      <div class="prof-grid" style="margin-top:12px">
        <div class="prof-field"><label>Status in force</label><div id="caAuditState">${a.on ? '<span class="badge ok">ON</span>' : '<span class="badge muted">OFF</span>'}</div></div>
        <div class="prof-field"><label>Last updated by</label><div id="caAuditBy">${a.updatedBy ? caEsc(teamName(a.updatedBy)) : '—'}</div></div>
        <div class="prof-field"><label>Last updated</label><div id="caAuditAt">${a.updatedAt ? caEsc(fmtDateTime(a.updatedAt)) : '—'}</div></div>
        <div class="prof-field"><label>Active audit scope</label><div id="caAuditScope">${s ? (s.clientIds ? s.clientIds.size + ' clients · ' : '') +
          (s.platforms.size ? s.platforms.size + ' platform(s)' : 'all platforms') + ' · ' + (s.categories.size ? s.categories.size + ' categor' + (s.categories.size === 1 ? 'y' : 'ies') : 'all categories') : 'None — Audit Mode is off'}</div></div>
      </div>
    </div>
    <div class="card" ${d.on ? '' : 'style="opacity:.6"'} id="caAuditPlatforms">
      <div class="between"><div class="section-title" style="margin-top:0">Platforms in the audit</div>
        <div class="row" style="gap:6px"><button class="btn sm ghost" onclick="caAuditAll('platforms', true)">Select all</button><button class="btn sm ghost" onclick="caAuditAll('platforms', false)">Clear</button></div></div>
      <div class="small-note" style="margin-top:0">Read from the platform master (Setup › Import templates, Asset Allocation, the platform imports) and the insurers BOSS knows —
        a platform added there appears here by itself. None ticked means every platform.</div>
      <div class="ca-checks">${pfs.map(box).join('') || '<span class="small-note">No platforms are configured.</span>'}</div>
      <div class="section-title" style="font-size:13px">Insurance providers</div>
      <div class="ca-checks">${ins.map(box).join('') || '<span class="small-note">No insurers are configured.</span>'}</div>
    </div>
    <div class="card" ${d.on ? '' : 'style="opacity:.6"'} id="caAuditCats">
      <div class="between"><div class="section-title" style="margin-top:0">What is being audited</div>
        <div class="row" style="gap:6px"><button class="btn sm ghost" onclick="caAuditAll('categories', true)">Select all</button><button class="btn sm ghost" onclick="caAuditAll('categories', false)">Clear</button></div></div>
      <div class="ca-checks">${CA_AUDIT_CATEGORIES.map(([k, l])=>`<label class="ca-check"><input type="checkbox" data-ca-cat="${k}" ${d.categories.indexOf(k) >= 0 ? 'checked' : ''}
        onchange="caAuditToggle('categories','${k}', this.checked)"> ${caEsc(l)}</label>`).join('')}</div>
    </div>
    <div class="row" style="gap:8px;margin:10px 0">
      <button class="btn primary" id="caAuditSave" ${dirty ? '' : 'disabled'} onclick="caAuditSave()">Save configuration</button>
      <button class="btn" ${dirty ? '' : 'disabled'} onclick="window._caAuditDraft=null; render()">Discard changes</button>
      <button class="btn danger" id="caAuditReset" onclick="caAuditReset()">Reset (turn off and clear)</button>
    </div>
    ${a.on ? caAuditFindingsHtml() : ''}
    <div class="card"><div class="section-title" style="margin-top:0">Configuration history</div>
      <div class="table-wrap"><table id="caAuditHistory"><thead><tr><th>When</th><th>By</th><th>Change</th><th>Mode</th><th>Platforms</th><th>Categories</th></tr></thead>
        <tbody>${hist.map(h=>`<tr><td>${caEsc(fmtDateTime(h.at))}</td><td>${caEsc(teamName(h.by))}</td><td>${caEsc(h.action)}</td>
          <td>${h.on ? 'ON' : 'OFF'}</td><td>${caEsc((h.platforms || []).map(k=>(master.find(p=>p.key === k) || {name: k}).name).join(', ') || 'All')}</td>
          <td>${caEsc(CA_AUDIT_CATEGORIES.filter(([k])=>(h.categories || []).indexOf(k) >= 0).map(([, l])=>l).join(', ') || 'All')}</td></tr>`).join('')
          || '<tr><td colspan="6" class="empty">Audit Mode has never been changed.</td></tr>'}</tbody></table></div></div>`;
}
function caAuditToggle(list, key, on){
  const d = window._caAuditDraft; if(!d) return;
  d[list] = d[list].filter(x=>x !== key); if(on) d[list].push(key);
  render();
}
function caAuditAll(list, on){
  const d = window._caAuditDraft; if(!d) return;
  d[list] = !on ? [] : list === 'categories' ? CA_AUDIT_CATEGORIES.map(([k])=>k) : caPlatformMaster().map(p=>p.key);
  render();
}
async function caAuditWrite(next, action){
  if(!isAdmin()){ alert('Only an administrator can change Audit Mode.'); return false; }
  const a = caAuditCfg();
  const now = new Date().toISOString();
  const entry = {at: now, by: currentUser, action, on: !!next.on, platforms: next.platforms.slice(), categories: next.categories.slice()};
  const prev = DB.auditMode;
  DB.auditMode = {on: !!next.on, platforms: next.platforms.slice(), categories: next.categories.slice(), updatedAt: now, updatedBy: currentUser,
    history: (a.history || []).concat([entry]).slice(-300)};
  const ok = await save('auditMode');
  if(ok === false){ DB.auditMode = prev; alert('Audit Mode could not be saved.'); return false; }
  try { await logAudit('Settings', 'auditMode', 'Audit Mode ' + action, [{field: 'Audit Mode', oldValue: a.on ? 'ON' : 'OFF', newValue: next.on ? 'ON' : 'OFF'},
    {field: 'Platforms', oldValue: (a.platforms || []).join(', '), newValue: next.platforms.join(', ')},
    {field: 'Categories', oldValue: (a.categories || []).join(', '), newValue: next.categories.join(', ')}]); } catch(e){}
  window._caAuditDraft = null;
  caAuditInvalidate();
  render();
  return true;
}
async function caAuditSave(){
  const d = window._caAuditDraft; if(!d) return;
  const a = caAuditCfg();
  const action = !a.on && d.on ? 'Turned on' : a.on && !d.on ? 'Turned off' : 'Scope changed';
  await caAuditWrite(d, action);
}
async function caAuditReset(){
  if(!confirm('Turn Audit Mode off and clear the chosen platforms and categories? No client data is changed.')) return;
  await caAuditWrite({on: false, platforms: [], categories: []}, 'Reset');
}

/* ---- the audit workflow: what each chosen category finds wrong, in scope ---- */
function caAuditFindings(){
  const s = caAuditScope(); if(!s) return [];
  const has = k => !s.categories.size || s.categories.has(k);
  const clients = visibleRecords(DB.clients || [], c=>c.rmName, c=>c.branch);
  const byId = new Map(clients.map(c=>[c.id, c]));
  const rows = caRows();
  const out = [];
  const add = (cat, c, what, detail) => out.push({cat, clientId: c ? c.id : '', name: c ? c.cmsName : '', what, detail: detail || ''});
  if(has('clientMaster')) clients.forEach(c=>{ const miss = [['cmsName', 'name'], ['pan', 'PAN'], ['mobile', 'mobile'], ['email', 'email'], ['dob', 'date of birth']]
    .filter(([k])=>!String(c[k] || '').trim()).map(([, l])=>l); if(miss.length) add('clientMaster', c, 'Missing client details', miss.join(', ')); });
  if(has('platformClientId')) rows.forEach(r=>{ if(r.clientId && !r.platformClientId) add('platformClientId', r.client, 'No platform client ID', r.platform); });
  if(has('kyc')) clients.forEach(c=>{ if(c.kycStatus !== 'Validated') add('kyc', c, 'KYC not validated', c.kycStatus || 'No KYC status'); });
  if(has('aum')){
    const old = new Date(Date.now() - 95 * 864e5).toISOString().slice(0, 10);
    rows.forEach(r=>{ if(r.clientId && r.holdings && !(r.aum > 0)) add('aum', r.client, 'Holdings reported with no value', r.platform);
      else if(r.clientId && r.asOf && r.asOf < old) add('aum', r.client, 'AUM not updated in 3 months', r.platform + ' · as of ' + r.asOf); });
  }
  if(has('sip')) (DB.platformSips || []).forEach(x=>{ if(!x || x.deletedAt || !caAuditPlatformOk(x.platform)) return; const c = byId.get(x.clientId); if(!c) return;
    const miss = [['amount', 'amount'], ['sipDate', 'SIP date'], ['startDate', 'start date']].filter(([k])=>!x[k] && !(k === 'amount' && x.monthlyAmount)).map(([, l])=>l);
    if(miss.length) add('sip', c, 'SIP missing details', (x.schemeName || x.platform) + ': ' + miss.join(', ')); });
  if(has('transactions')) (DB.transactions || []).forEach(t=>{
    if(!t || t.deletedAt || !t.clientId || (t.platform && !caAuditPlatformOk(t.platform))) return; const c = byId.get(t.clientId); if(!c) return;
    if(!t.platform) add('transactions', c, 'Transaction without a platform', t.id);
    else if(!(caNum(t.amount) > 0)) add('transactions', c, 'Transaction without an amount', t.id);
    else if(t.status && !/complete|reject|cancel/i.test(t.status)) add('transactions', c, 'Transaction still open', t.id + ' · ' + t.status); });
  if(has('insurance')){
    const today = CA_TODAY(), in30 = new Date(Date.parse(today) + 30 * 864e5).toISOString().slice(0, 10);
    caPoliciesVisible().forEach(p=>{ const c = p._client; const st = caInsStatus(p);
      if(!p.policyNumber) add('insurance', c, 'Policy without a number', p.provider);
      if(!p.nomineeName && st === 'Active') add('insurance', c, 'Active policy without a nominee', p.provider + ' ' + p.policyNumber);
      if(st === 'Expired' || st === 'Lapsed') add('insurance', c, 'Policy ' + st.toLowerCase(), p.provider + ' ' + p.policyNumber);
      const d = caInsDue(p); if(st === 'Active' && d && d >= today && d <= in30) add('insurance', c, 'Premium / renewal due within 30 days', p.provider + ' ' + p.policyNumber + ' · ' + d); });
  }
  if(has('portfolio')) rows.forEach(r=>{ if(r.clientId && r.mapped && !r.holdings && !r.sips) add('portfolio', r.client, 'Platform account with no holdings reported', r.platform); });
  if(has('mismatch')){
    rows.forEach(r=>{ if(!r.clientId) out.push({cat: 'mismatch', clientId: '', name: r.name, what: 'Platform investor not linked to a BOSS client', detail: r.platform + (r.pan ? ' · PAN ' + r.pan : '')}); });
    const ids = new Map();
    rows.forEach(r=>{ if(!r.clientId || !r.platformClientId) return; const k = r.key + '|' + caKey(r.platformClientId); if(!ids.has(k)) ids.set(k, []); ids.get(k).push(r); });
    ids.forEach(list=>{ if(new Set(list.map(r=>r.clientId)).size > 1) list.forEach(r=>add('mismatch', r.client, 'Same platform client ID on more than one client', r.platform + ' · ' + r.platformClientId)); });
    const pans = new Map();
    clients.forEach(c=>{ const p = String(c.pan || '').toUpperCase().trim(); if(!p) return; if(!pans.has(p)) pans.set(p, []); pans.get(p).push(c); });
    pans.forEach(list=>{ if(list.length > 1) list.forEach(c=>add('mismatch', c, 'PAN shared with another client', String(c.pan).toUpperCase())); });
  }
  return out;
}
function caAuditFindingsHtml(){
  const list = caAuditFindings();
  const by = {};
  list.forEach(f=>{ by[f.cat] = (by[f.cat] || 0) + 1; });
  const cat = window._caAuditCat || '';
  const shown = list.filter(f=>!cat || f.cat === cat).slice(0, 300);
  return `<div class="card" id="caAuditFindings">
    <div class="between"><div class="section-title" style="margin-top:0">Audit findings (${list.length})</div>
      ${list.length ? `<button class="btn sm" onclick="caAuditExportFindings()">↓ Export findings</button>` : ''}</div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:8px">
      <button class="btn sm ${cat ? 'ghost' : 'primary'}" onclick="window._caAuditCat=''; render()">All</button>
      ${CA_AUDIT_CATEGORIES.filter(([k])=>by[k]).map(([k, l])=>`<button class="btn sm ${cat === k ? 'primary' : 'ghost'}" onclick="window._caAuditCat='${k}'; render()">${caEsc(l)} (${by[k]})</button>`).join('')}
    </div>
    <div class="table-wrap"><table><thead><tr><th>Category</th><th>Client</th><th>Finding</th><th>Detail</th></tr></thead>
      <tbody>${shown.map(f=>`<tr ${f.clientId ? `class="row-clickable" onclick="caOpenClient('${caEsc(f.clientId)}','multiassets')"` : ''}>
        <td>${caEsc((CA_AUDIT_CATEGORIES.find(([k])=>k === f.cat) || [, f.cat])[1])}</td><td style="font-weight:700">${caEsc(f.name || '—')}</td>
        <td>${caEsc(f.what)}</td><td class="small-note">${caEsc(f.detail)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nothing found in the audit scope.</td></tr>'}</tbody></table></div>
    ${list.length > shown.length ? `<div class="small-note">Showing ${shown.length} of ${list.length}; the export has them all.</div>` : ''}
  </div>`;
}
function caAuditExportFindings(){
  const list = caAuditFindings();
  if(!list.length){ alert('No data found.'); return; }
  downloadXlsx([{name: 'Findings', rows: [['Category', 'BOSS Client ID', 'Client', 'Finding', 'Detail']]
    .concat(list.map(f=>[(CA_AUDIT_CATEGORIES.find(([k])=>k === f.cat) || [, f.cat])[1], f.clientId, f.name, f.what, f.detail]))},
    {name: 'Audit scope', rows: caAuditScopeRows()}], 'Audit_Findings_' + CA_TODAY() + '.xlsx');
  caLogExport('Audit findings', list.length);
}
