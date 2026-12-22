/* =====================================================================
   CLIENT-WISE IMPORT — FROM THE CLIENT'S OWN PORTFOLIO TAB (changes 14-11-2026)

   Beside + Add investment: pick the platform (the same platform list as
   Setup › Platform Import Mapping), upload the client's investment report
   (Excel), and see what was read before anything is saved.

     Select platform → upload → read → map the client → preview & correct
     → confirm → the rest of BOSS follows.

   Nothing here is a second importer. The file is read by the same reader
   the Platform Import Mapping upload uses (maReadFile: every known platform
   layout, then the column synonyms, PDF through pdf.js), saved the same way
   (maCreateUpload: a new version for this client + platform + category,
   nothing earlier overwritten), compared the same way (icRecord) and
   written through to the stores every screen reads (maSyncCrm →
   platformHoldings / platformSips: the client's Portfolio, CMS, RMS and its
   review report, the dashboards, MIS and the reports).

   What this adds is what an upload for one client needs:
     · the client is checked, not assumed — the report's PAN, client ID,
       mobile or name has to point at this client, or somebody says which
       client it is before anything is imported;
     · a preview where every row can be corrected or left out;
     · each row compared with what this client already holds on that
       platform: new, updated (old → new), already on file (left out),
       entered by hand (left out unless ticked — a hand correction is not
       overwritten without somebody choosing to), twice in the file, or
       somebody else's;
     · the same file twice is refused;
     · a history on the client's page, and a report of what was imported,
       what was not and why, and what BOSS holds that the report did not
       mention.
   ===================================================================== */

let cwi = null;
const CWI_TITLE = 'Client-Wise Import';
const CWI_HOLD_COLS = [['security_name', 'Scheme / product', 't'], ['asset_class', 'Asset class', 't'], ['identifier', 'Folio / account', 't'],
  ['isin', 'ISIN', 't'], ['quantity', 'Units', 'n'], ['current_price', 'NAV / price', 'n'], ['invested', 'Invested', 'n'],
  ['current_value', 'Current value', 'n'], ['start_date', 'Invested on', 't']];
const CWI_SIP_COLS = [['security_name', 'Scheme', 't'], ['identifier', 'Folio / account', 't'], ['isin', 'ISIN', 't'],
  ['sip_amount', 'SIP amount', 'n'], ['frequency', 'Frequency', 't'], ['sip_day', 'SIP day', 't'], ['start_date', 'Start', 't'],
  ['end_date', 'End', 't'], ['status', 'Status', 't']];
const CWI_STATUS = {
  'new': ['ok', 'New'], changed: ['info', 'Updates'], same: ['muted', 'Already on file'], manual: ['warn', 'Entered by hand'],
  dup: ['muted', 'Twice in file'], other: ['muted', 'Another client'], invalid: ['danger', 'Incomplete']};

function cwiButton(clientId){
  if(typeof maCanUpload !== 'function' || !maCanUpload()) return '';
  if(typeof imOn === 'function' && !imOn('client_wise')) return '';   // switched off in Setup › Import Management
  return `<button class="btn sm" id="cwiOpenBtn" onclick="cwiOpen('${jsq(clientId)}')"
    title="Upload this client's investment report (Excel) for one platform — see what was read before it is saved">⬆ Client-Wise Import</button>`;
}
function cwiCols(){ return cwi && cwi.kind === 'sip' ? CWI_SIP_COLS : CWI_HOLD_COLS; }
function cwiPlatform(){ return maPlatforms().find(p=>p.id === (cwi && cwi.platformId)) || null; }
function cwiClient(id){ return (DB.clients || []).find(c=>c && c.id === id && !c.deletedAt) || null; }
function cwiDigits(v){ return String(v == null ? '' : v).replace(/\D/g, '').slice(-10); }
function cwiNum(v){
  if(v === null || v === undefined || v === '') return null;
  if(typeof v === 'number') return isFinite(v) ? v : null;
  const n = Number(String(v).replace(/[₹,\s]/g, '').replace(/^\((.*)\)$/, '-$1'));
  return isFinite(n) ? n : null;
}

function cwiOpen(clientId){
  if(!maCanUpload()){ alert('You do not have permission to change portfolio data.'); return; }
  if(typeof imOn === 'function' && !imOn('client_wise')){ alert('Client-Wise Import is switched off in Setup › Import Management.'); return; }
  const c = cwiClient(clientId);
  if(!c){ alert('That client is no longer on file.'); return; }
  const plats = maPlatforms();
  cwi = {clientId, targetId: clientId, step: 'pick', platformId: (cwi && cwi.clientId === clientId && cwi.platformId) || (plats[0] || {}).id || '',
    kind: 'aum', snap: '', file: null, read: null, rows: [], groups: [], confirm: false, busy: false, err: ''};
  cwiDraw();
}
function cwiDraw(){
  if(!cwi) return;
  const c = cwiClient(cwi.clientId);
  const body = cwi.step === 'pick' ? cwiPickHtml(c) : cwi.step === 'preview' ? cwiPreviewHtml() : cwiDoneHtml();
  const foot = cwi.step === 'pick'
    ? `<button class="btn" onclick="cwiClose()">Cancel</button>
       <button class="btn primary" id="cwiReadBtn" onclick="cwiRead()" ${cwi.busy ? 'disabled' : ''}>${cwi.busy ? 'Reading…' : 'Read the file'}</button>`
    : cwi.step === 'preview'
    ? `<button class="btn" onclick="cwi.step='pick'; cwi.err=''; cwiDraw()" ${cwi.busy ? 'disabled' : ''}>← Back</button>
       <button class="btn primary" id="cwiImportBtn" onclick="cwiImport()" ${cwi.busy || !cwiCanImport().ok ? 'disabled' : ''}>${cwi.busy ? 'Importing…' : cwiPicked().length ? 'Confirm import (' + cwiPicked().length + ')' : 'Update figures (replace ' + (cwi.replace || []).length + ')'}</button>`
    : `<button class="btn" onclick="cwiReport(cwi.historyId)">⬇ Download report</button>
       <button class="btn primary" onclick="cwiClose()">Done</button>`;
  openModal(CWI_TITLE, body, foot, {wide: true});
}
function cwiClose(){ const was = cwi && cwi.step === 'done'; cwi = null; closeModal(); if(was) render(); }

/* ---- 1. platform, kind, file ---------------------------------------- */
function cwiPickHtml(c){
  const plats = maPlatforms();
  const byProd = MA_PRODUCTS.map(p=>[p, plats.filter(x=>x.product === p)]).filter(([, l])=>l.length);
  return `
    <div class="small-note" style="margin-top:0">For <b>${esc(c ? c.cmsName : '')}</b>${c && c.pan ? ' · PAN ' + esc(c.pan) : ''}.
      Choose the platform the report is from, then the file. Nothing is saved until you have seen what was read and confirmed it.</div>
    <div class="form-grid" style="margin-top:10px">
      <div class="field"><label>Platform <span class="req">*</span></label>
        <select id="cwiPlatform" onchange="cwi.platformId=this.value; cwiTplPaint()">${byProd.map(([p, l])=>`<optgroup label="${esc(MA_PRODUCT_LABEL[p] || p)}">${
          l.map(x=>`<option value="${esc(x.id)}" ${x.id === cwi.platformId ? 'selected' : ''}>${esc(x.name)} — ${esc(x.product)}</option>`).join('')}</optgroup>`).join('')}</select>
        <div class="small-note" style="margin:4px 0 0">The platforms of Setup › Platform Import Mapping. A new one is added there.</div></div>
      <div class="field"><label>Report <span class="req">*</span></label>
        <select id="cwiKind" onchange="cwi.kind=this.value; cwiTplPaint()">
          <option value="aum" ${cwi.kind === 'aum' ? 'selected' : ''}>Holdings / current investments (AUM)</option>
          <option value="sip" ${cwi.kind === 'sip' ? 'selected' : ''}>SIP registrations</option></select></div>
      <div class="field"><label>File (Excel) <span class="req">*</span></label>
        <input type="file" id="cwiFile" accept=".xlsx,.xls,.csv" onchange="cwi.file=this.files[0]||null; cwi.err=''">
        ${cwi.file ? `<div class="small-note" style="margin:4px 0 0">Chosen: ${esc(cwi.file.name)}</div>` : ''}
        <div class="ma-tpl" style="margin-top:6px"><a href="javascript:void 0" id="cwiTpl" onclick="maDownloadClientTemplate(cwi.platformId, cwi.kind)"
          title="An Excel sheet laid out as this platform's statement for one client, with sample rows and a guide to every column">${cwiTplLabel()}</a></div></div>
      <div class="field"><label>Data as of <span class="small-note">(optional)</span></label>
        <input type="date" id="cwiSnap" value="${esc(cwi.snap)}" onchange="cwi.snap=this.value">
        <div class="small-note" style="margin:4px 0 0">Blank: the date in the file, or today.</div></div>
      <div class="field"><label>File password <span class="small-note">(locked files only)</span></label>
        <input type="password" id="cwiPassword" autocomplete="off" placeholder="Optional">
        <div class="small-note" style="margin:4px 0 0">Used to open the file in this browser; never sent or stored.</div></div>
    </div>
    ${cwi.err ? `<div class="fx-note warn" id="cwiErr" style="margin-top:10px">${esc(cwi.err)}</div>` : ''}`;
}

/* The template link follows the platform and report chosen. */
function cwiTplLabel(){
  const p = cwiPlatform();
  return '⬇ Sample template' + (p ? ' — ' + esc(p.name) + ' ' + esc(p.product) + ' ' + (cwi.kind === 'sip' ? 'SIP' : 'holdings') : '');
}
function cwiTplPaint(){ const a = document.getElementById('cwiTpl'); if(a) a.innerHTML = cwiTplLabel(); }
async function cwiRead(){
  if(!cwi || cwi.busy) return;
  const sel = id => document.getElementById(id);
  if(sel('cwiPlatform')) cwi.platformId = sel('cwiPlatform').value;
  if(sel('cwiKind')) cwi.kind = sel('cwiKind').value;
  if(sel('cwiFile') && sel('cwiFile').files && sel('cwiFile').files[0]) cwi.file = sel('cwiFile').files[0];
  const password = (sel('cwiPassword') || {}).value || '';
  const p = cwiPlatform();
  if(!p){ cwi.err = 'Choose the platform the report is from.'; cwiDraw(); return; }
  if(!cwi.file){ cwi.err = 'Choose the client’s report (Excel).'; cwiDraw(); return; }
  /* Excel only (changes 17-11-2026): a PDF statement is read for its words,
     not its columns, and could come in without its amounts. */
  if(/\.pdf$/i.test(String(cwi.file.name || ''))){ cwi.err = 'Upload the client’s report as an Excel file (.xlsx, .xls or .csv). PDF statements are not taken here.'; cwiDraw(); return; }
  cwi.busy = true; cwi.err = ''; cwiDraw();
  try {
    window._maReadHint = {platform: p.name, product: p.product, mode: 'client'};
    let r;
    try { r = await maReadFile(cwi.file, cwi.kind, password, false); } finally { window._maReadHint = null; }
    if(r.layout === 'nj_group' || r.layout === 'branch_summary') throw new Error((r.notes || []).join('; ') || 'This is a summary report, not one client’s investments.');
    if(r.wrongKind) throw new Error((r.notes || [])[0] + ' Choose “' + (r.wrongKind === 'sip' ? 'SIP registrations' : 'Holdings') + '” above and read it again.');
    if(r.detailsOnly) throw new Error('This file carries client details only, not investments. Upload it from Setup › Platform Import Mapping to fill in client records.');
    if(!r.rows.length) throw new Error((r.notes || []).join('; ') || 'Nothing could be read from this file.');
    r.rows.forEach(h=>{ if(h.security_name === MA_UNNAMED_HOLDING) h.security_name = p.name + ' ' + (p.product === 'MF' ? 'Mutual Funds' : p.product); });
    cwi.read = r;
    cwi.sha = await maSha256(r.buffer);
    /* A client's statement often carries their SIPs below the holdings
       (Finowise's "SIP Summary"). Read with the holdings, they are the list
       of SIPs that are live now; see cwiSipPlan. */
    cwi.sipRows = [];
    if(cwi.kind !== 'sip'){
      try {
        const sr = await maReadFile(cwi.read.plainFile || cwi.file, 'sip', password, false);
        cwi.sipRows = (sr.rows || []).filter(x=>x && cwiNum(x.sip_amount) !== null && maTidy(x.security_name));
      } catch(e){ cwi.sipRows = []; }
    }
    if(cwi.sipOn === undefined) cwi.sipOn = true;
    cwiMap();
    cwi.step = 'preview';
  } catch(e){
    cwi.err = (e && e.message) || String(e);
  } finally {
    cwi.busy = false;
    cwiDraw();
  }
}

/* ---- 2. which client the report is for ------------------------------ */
function cwiMap(){
  const c = cwiClient(cwi.clientId);
  const rows = cwi.read.rows;
  const groups = new Map();
  rows.forEach((h, i)=>{
    const pan = maPanOf(h.pan) || maPanOf(h.client_id);
    const name = maTidy(h.client_name);
    const k = pan ? 'p:' + pan : name ? 'n:' + maKey(name) : h.client_id ? 'i:' + maKey(h.client_id) : 'x:';
    if(!groups.has(k)) groups.set(k, {key: k, pan: pan || '', name, clientIds: new Set(), mobiles: new Set(), rows: []});
    const g = groups.get(k);
    g.rows.push(i);
    if(!g.name && name) g.name = name;
    if(h.client_id && !maPanOf(h.client_id)) g.clientIds.add(String(h.client_id).trim());
    const mob = cwiDigits((h.cd && h.cd.mobile) || h.mobile);
    if(mob.length === 10) g.mobiles.add(mob);
  });
  const myNames = new Set([c.cmsName].concat(typeof cmNamesOf === 'function' ? cmNamesOf(c) : []).map(maKey).filter(Boolean));
  const myIds = new Set([c.id, c.uccNo, c.canIinNo, c.platformClientCode].filter(Boolean).map(x=>maKey(x)));
  const myMob = new Set([c.mobile, c.secondMobile].map(cwiDigits).filter(x=>x.length === 10));
  const myPan = maPanOf(c.pan);
  const live = (DB.clients || []).filter(x=>x && !x.deletedAt);
  const idx = typeof impClientIndex === 'function' ? impClientIndex(live) : null;
  cwi.groups = Array.from(groups.values()).map(g=>{
    let how = '', conflict = '';
    if(g.pan && myPan && g.pan === myPan) how = 'PAN ' + g.pan;
    else if(Array.from(g.clientIds).some(x=>myIds.has(maKey(x)))) how = 'client ID';
    else if(Array.from(g.mobiles).some(x=>myMob.has(x))) how = 'mobile number';
    else if(g.name && myNames.has(maKey(g.name))) how = 'name';
    if(how === 'name' && g.pan && myPan && g.pan !== myPan) { conflict = 'the report’s PAN ' + g.pan + ' is not this client’s (' + myPan + ')'; how = ''; }
    let other = null;
    if(idx && typeof impMatchClient === 'function'){
      const m = impMatchClient({pan: g.pan, name: g.name, mobile: Array.from(g.mobiles)[0] || ''}, live, idx);
      if(m.clientId && m.clientId !== c.id) other = m.client || cwiClient(m.clientId);
    }
    return {key: g.key, pan: g.pan, name: g.name || (g.pan ? '' : '(no name in the file)'), rows: g.rows, how, conflict, other,
      label: (g.name || 'Unnamed') + (g.pan ? ' · ' + g.pan : '') + ' — ' + g.rows.length + ' row' + (g.rows.length === 1 ? '' : 's')};
  });
  const sure = cwi.groups.filter(g=>g.how && !(g.other && g.how === 'name'));
  cwi.useGroups = new Set(sure.map(g=>g.key));
  cwi.targetId = c.id;
  cwi.confirm = false;
  cwi.needsChoice = !sure.length;
  if(cwi.needsChoice){
    /* Nothing in the report points at this client. One person in it: that
       person, once somebody confirms which client it is. Several: they say which. */
    if(cwi.groups.length === 1){
      cwi.useGroups = new Set([cwi.groups[0].key]);
      if(cwi.groups[0].other) cwi.targetId = '';   // another client fits better: nobody is assumed
    } else cwi.useGroups = new Set();
  }
  cwi.rows = rows.map((h, i)=>({i, h, v: cwiDerive(Object.assign({}, h)), sel: true, edited: false}));
  cwiClassify(true);
}
function cwiMappingHtml(){
  const c = cwiClient(cwi.clientId), t = cwiClient(cwi.targetId);
  const sure = cwi.groups.filter(g=>cwi.useGroups.has(g.key) && g.how);
  const others = cwi.groups.filter(g=>!cwi.useGroups.has(g.key));
  if(!cwi.needsChoice){
    return `<div class="fx-note ok" id="cwiMapNote" style="margin:0 0 10px">✓ The report is for <b>${esc(c.cmsName)}</b> — matched by ${esc(sure.map(g=>g.how).filter((v, i, a)=>a.indexOf(v) === i).join(', '))}.${
      others.length ? ' It also holds ' + others.length + ' other investor' + (others.length === 1 ? '' : 's') + ' (' + esc(others.map(g=>g.name || g.pan).join(', ')) + '); their rows are not imported here.' : ''}</div>`;
  }
  const candidates = [c].concat(cwi.groups.map(g=>g.other).filter(Boolean)).filter((x, i, a)=>x && a.findIndex(y=>y.id === x.id) === i);
  return `<div class="fx-note warn" id="cwiMapNote" style="margin:0 0 10px">
    <b>Which client is this report for?</b> Nothing in it — PAN, client ID, mobile or name — points clearly at ${esc(c.cmsName)}.
    ${cwi.groups.filter(g=>g.conflict).map(g=>'<div>' + esc(g.name) + ': ' + esc(g.conflict) + '.</div>').join('')}
    ${cwi.groups.filter(g=>g.other).map(g=>'<div>' + esc(g.name || g.pan) + ' matches another client: <b>' + esc(g.other.cmsName) + '</b> (' + esc(clientCode(g.other)) + ').</div>').join('')}
    <div class="form-grid" style="margin-top:8px">
      ${cwi.groups.length > 1 ? `<div class="field"><label>Investor in the report</label>
        <select id="cwiGroup" onchange="cwiPickGroup(this.value)"><option value="">— choose —</option>${cwi.groups.map(g=>`<option value="${esc(g.key)}" ${cwi.useGroups.has(g.key) ? 'selected' : ''}>${esc(g.label)}</option>`).join('')}</select></div>` : ''}
      <div class="field"><label>Import it to</label>
        <select id="cwiTarget" onchange="cwiPickTarget(this.value)"><option value="">— choose the client —</option>${candidates.map(x=>`<option value="${esc(x.id)}" ${x.id === cwi.targetId ? 'selected' : ''}>${esc(x.cmsName)} (${esc(clientCode(x))})${x.id === c.id ? ' — this client' : ''}</option>`).join('')}</select></div>
    </div>
    <label class="row" style="gap:6px;margin-top:6px"><input type="checkbox" id="cwiConfirm" ${cwi.confirm ? 'checked' : ''} onchange="cwi.confirm=this.checked; cwiDraw()">
      I have checked the report: it is ${t ? '<b>' + esc(t.cmsName) + '</b>’s' : 'the chosen client’s'} investments.</label>
  </div>`;
}
function cwiPickGroup(k){ cwi.useGroups = new Set(k ? [k] : []); cwi.confirm = false; cwiClassify(true); cwiDraw(); }
function cwiPickTarget(id){ cwi.targetId = id; cwi.confirm = false; cwiClassify(true); cwiDraw(); }

/* ---- 3. each row against what the client already holds -------------- */
function cwiExisting(){
  const p = cwiPlatform(), t = cwiClient(cwi.targetId);
  if(!p || !t) return [];
  maInvalidate();
  const st = maState();
  return (cwi.kind === 'sip' ? st.sips : st.holdings).filter(r=>r._c.ck === 'c:' + t.id && r.product === p.product
    && (p.product === 'MF' || r.platform_key === maKey(p.name)));
}
function cwiIdentity(v){
  const p = cwiPlatform();
  return maHoldingIdentity({product: p.product, platform: p.name, identifier: v.identifier, isin: v.isin, security_name: v.security_name});
}
/* The same investment written another way: a hand entry with no folio, a
   scheme name spelt "Reg Gr" here and "Regular Growth" there. Matched on the
   folio, then the ISIN, then the scheme's name with the plan words taken
   out — only to an entry the exact match did not already take. (16-11-2026:
   a report used to be added beside such an entry instead of updating it.) */
function cwiSchemeKey(n){
  const base = maKey(String(n || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(fund|scheme|plan|option|reg|regular|dir|direct|gr|growth|idcw|div|dividend|payout|reinvestment|the|of|and)\b/g, ' ')).replace(/\s+/g, '');
  /* Growth and IDCW, Regular and Direct, are different schemes (03-12-2026; maPlanTag in multi-asset.js). */
  return base ? base + (typeof maPlanTag === 'function' ? maPlanTag(n) : '') : '';
}
function cwiLooseMatch(v, pool){
  const folio = maKey(v.identifier), isin = String(v.isin || '').toUpperCase(), name = cwiSchemeKey(v.security_name);
  const same = r => (!folio || !r.identifier || maKey(r.identifier) === folio);
  return (folio && pool.find(r=>r.identifier && maKey(r.identifier) === folio && (!isin || !r.isin || String(r.isin).toUpperCase() === isin)
      && (!name || cwiSchemeKey(r.security_name) === name || !r.security_name)))
    || (isin && pool.find(r=>r.isin && String(r.isin).toUpperCase() === isin && same(r)))
    || (name && pool.find(r=>cwiSchemeKey(r.security_name) === name && same(r)))
    || null;
}
/* What a statement gives as units and prices, made into the amounts it left
   out — current value = units × NAV, invested = units × average cost — and
   said so on the row. (17-11-2026: a locked Anand Rathi PDF read its units
   but not its amounts, and four holdings went in at ₹0.) */
/* WHICH SIPs ARE LIVE (17-11-2026).
   A SIP once imported stayed live until somebody removed it by hand, so a
   statement that no longer listed it — or said "(SIP Inactive)" against the
   scheme — still counted it in the client's SIP and on the dashboard. Now a
   client's statement on a platform is the word on that platform's SIPs: the
   ones it lists as running are live, and every other SIP on file for that
   client there is marked Ceased (kept, shown as ceased, counted nowhere). */
function cwiSipKey(r){ return {isin: String(r.isin || '').toUpperCase(), folio: maKey(r.identifier), name: cwiSchemeKey(String(r.security_name || '').replace(/\(\s*sip[^)]*\)/i, ''))}; }
function cwiSipSame(a, b){
  const x = cwiSipKey(a), y = cwiSipKey(b);
  if(x.isin && y.isin) return x.isin === y.isin && (!x.folio || !y.folio || x.folio === y.folio);
  if(x.folio && y.folio && x.folio !== y.folio) return false;
  return !!x.name && x.name === y.name;
}
function cwiSipsOnFile(){
  const p = cwiPlatform(), t = cwiClient(cwi && cwi.targetId);
  if(!p || !t) return [];
  maInvalidate();
  return maState().sips.filter(r=>r._c.ck === 'c:' + t.id && r.product === p.product && r.platform_key === maKey(p.name) && r.live);
}
function cwiSipPlan(){
  const on = cwiSipsOnFile();
  if(cwi.kind === 'sip'){
    const listed = cwi.rows.filter(r=>r.status !== 'other' && r.status !== 'invalid').map(r=>r.v).filter(v=>!/cease|cancel|stop|inactive|terminat|closed|expired/i.test(String(v.status || '')));
    return {active: listed, cease: on.filter(o=>!listed.some(v=>cwiSipSame(o, v))), source: 'report'};
  }
  const inactive = cwi.rows.filter(r=>/\(\s*sip\s+inactive\s*\)/i.test(String(r.v.security_name || ''))).map(r=>r.v);
  if((cwi.sipRows || []).length) return {active: cwi.sipRows, cease: on.filter(o=>!cwi.sipRows.some(v=>cwiSipSame(o, v))), source: 'summary', inactive};
  /* No SIP Summary in this statement: the SIPs an earlier statement's summary put on file are no longer
     listed, so they are not running (14-12-2026). This is also how the STP rows an older reader took for
     SIPs ("STP Grand Total:" among them) go when the statement is imported again. SIPs from a SIP report
     are left alone: a statement without a summary says nothing about them. */
  const fromSummary = o => o._u && /SIP summary of a Client-Wise Import/i.test(String(o._u.notes || ''));
  const cease = on.filter(o=>inactive.some(v=>cwiSipSame(o, v)) || fromSummary(o));
  return {active: [], cease, source: inactive.length ? 'inactive' : (cease.length ? 'summary-gone' : ''), inactive};
}
function cwiDerive(v){
  if(!v || (cwi && cwi.kind === 'sip')) return v;
  const q = cwiNum(v.quantity), nav = cwiNum(v.current_price), avg = cwiNum(v.avg_cost);
  const made = [];
  if(cwiNum(v.current_value) === null && q !== null && nav !== null){ v.current_value = Math.round(q * nav * 100) / 100; made.push('current value = units × NAV'); }
  if(cwiNum(v.invested) === null && q !== null && avg !== null){ v.invested = Math.round(q * avg * 100) / 100; made.push('invested = units × average cost'); }
  if(made.length) v.__derived = made.join('; ');
  return v;
}
const CWI_ONE_PORTFOLIO = new Set(['mo_model_portfolio', 'piper_soa', 'omni_detailed', 'ametra_pms', 'philip_cosmos', 'ins_policy']);
/* What names "the same portfolio": the policy number for an insurance policy (its funds are lines
   of that one policy), the portfolio / fund name for the others. */
const cwiPortfolioKey = (lay, r) => lay === 'ins_policy' ? maKey(r.identifier) : maKey(r.security_name);
function cwiClassify(resetSelection){
  const existing = cwiExisting();
  const byId = new Map(existing.map(r=>[maHoldingIdentity(r), r]));
  /* ONE FOLIO, SEVERAL SIPS (05-12-2026). A SIP report can list two or more SIPs in the same
     scheme and folio (a step-up started later, a second SIP on another day) — NJ's SIP Valuation
     Report does. Each is its own SIP: in a SIP file the line is told apart by its start date, SIP
     day and amount too, as the SIP book (platformSips) and maState do. Only a line identical in
     all of these is a duplicate. It used to be keyed by scheme + folio alone, so the second SIP
     was marked "dup" and never saved (an NJ file of 19 SIPs, ₹75,000 a month, came in as ₹55,000). */
  const sipKind = cwi.kind === 'sip';
  const lineKey = (base, r) => sipKind ? base + '|' + String(r.start_date || '') + '|' + String(r.sip_day || '') + '|' + (cwiNum(r.sip_amount) || '') : base;
  const byLine = new Map(existing.map(r=>[lineKey(maHoldingIdentity(r), r), r]));
  const taken = new Set();
  cwi.rows.forEach(row=>{ const o = byId.get(cwiIdentity(row.v)); if(o) taken.add(o); });
  const usedOld = new Set();
  const seen = new Set();
  const money = cwi.kind === 'sip' ? ['sip_amount'] : ['current_value', 'invested', 'quantity', 'current_price', 'xirr', 'portfolio_xirr'];
  cwi.rows.forEach(row=>{
    const v = row.v, g = cwi.groups.find(x=>x.rows.includes(row.i));
    let status, note = '';
    const value = cwi.kind === 'sip' ? cwiNum(v.sip_amount) : cwiNum(v.current_value);
    if(!g || !cwi.useGroups.has(g.key)){ status = 'other'; note = g && (g.name || g.pan) ? 'belongs to ' + (g.name || g.pan) : 'not this client’s'; }
    else if(!maTidy(v.security_name)){ status = 'invalid'; note = 'no scheme or product name'; }
    else if(v.level !== 'details' && value === null && cwiNum(v.invested) === null && (cwi.kind !== 'sip' || cwiNum(v.quantity) === null)){
      status = 'invalid'; note = cwi.kind === 'sip' ? 'no SIP amount' : 'no amount was read (no current value or invested amount) — type it in, or check the file\'s columns'; }
    else {
      const id = cwiIdentity(v), line = lineKey(id, v);
      if(seen.has(line)){ status = 'dup'; note = sipKind ? 'the same SIP (scheme, folio, start date, day and amount) appears earlier in the file' : 'the same investment appears earlier in the file'; }
      else {
        seen.add(line);
        /* A SIP line is matched to the same SIP on file; failing that, to a SIP of that scheme
           and folio no other line of the file took (its amount or day changed). */
        let old = sipKind ? (byLine.get(line) && !usedOld.has(byLine.get(line)) ? byLine.get(line)
          : existing.find(r=>!usedOld.has(r) && maHoldingIdentity(r) === id && !cwi.rows.some(o=>o !== row && lineKey(cwiIdentity(o.v), o.v) === lineKey(id, r)))) : byId.get(id);
        if(old && sipKind) usedOld.add(old);
        row.replaces = null;
        if(!old && cwi.kind !== 'sip'){
          const pk = maKey((cwiPlatform() || {}).name);
          old = cwiLooseMatch(v, existing.filter(r=>!taken.has(r) && r.level !== 'summary' && r.platform_key === pk));
          if(old){ taken.add(old); row.replaces = old; }
        }
        if(!old) status = 'new';
        else {
          let fillsOnly = true;
          const diffs = money.concat(cwi.kind === 'sip' ? ['status', 'frequency'] : ['asset_class']).filter(f=>{
            const a = money.includes(f) ? cwiNum(old[f]) : maTidy(old[f]), b = money.includes(f) ? cwiNum(v[f]) : maTidy(v[f]);
            if(b === null || b === '') return false;
            const d = money.includes(f) ? (a === null || Math.abs(a - b) > 0.005) : maKey(a) !== maKey(b);
            if(d && a !== null && a !== '') fillsOnly = false;
            return d;
          });
          /* Only figures BOSS did not have before (a return it learnt to read since). */
          row.fillsOnly = fillsOnly && diffs.length > 0;
          const as = row.replaces ? ' (on file as “' + (old.security_name || '') + '”' + (old.identifier ? ', folio ' + old.identifier : '') + ')' : '';
          if(old._u && old._u.manual){ status = 'manual'; row.handDiffers = !!diffs.length || !!row.replaces;
            note = 'entered by hand on ' + fmtDate(old._u.at) + as + (diffs.length ? ' — the report’s figures replace it: ' + diffs.map(f=>f.replace(/_/g, ' ') + ' ' + (cwiFmt(old[f]) || '—') + ' → ' + cwiFmt(v[f])).join('; ') : ''); }
          else if(!diffs.length && !row.replaces){ status = 'same'; note = 'already on file (v' + (old._u ? old._u.version : '') + ')'; }
          else if(!diffs.length){ status = 'changed'; note = 'the same investment' + as + ', written the report’s way'; }
          else { status = 'changed'; note = diffs.map(f=>f.replace(/_/g, ' ') + ' ' + (cwiFmt(old[f]) || '—') + ' → ' + cwiFmt(v[f])).join('; ') + as; }
        }
      }
    }
    row.status = status; row.note = note + (v.__derived && status !== 'invalid' && status !== 'other' ? (note ? ' · ' : '') + 'worked out: ' + v.__derived : '');
    /* The report updates what is on file — a hand entry too, when the
       report says something different (untick to keep the hand figure). */
    if(resetSelection || status === 'other' || status === 'invalid' || (status === 'dup' && !cwi.allowDup)) row.sel = status === 'new' || status === 'changed' || (status === 'manual' && !!row.handDiffers);
  });
  const inFile = new Set(cwi.rows.filter(r=>r.status !== 'other' && r.status !== 'invalid').map(r=>cwiIdentity(r.v)));
  cwi.rows.forEach(r=>{ if(r.replaces && r.status !== 'other' && r.status !== 'invalid' && r.status !== 'dup') inFile.add(maHoldingIdentity(r.replaces)); });
  cwi.missing = existing.filter(r=>!inFile.has(maHoldingIdentity(r)));
  const p = cwiPlatform(), t = cwiClient(cwi.targetId);
  /* A holdings report is the client's whole statement for that platform:
     what BOSS still counts there and the report no longer lists (a total
     typed in earlier, a scheme since redeemed) is replaced by it, not added
     to it. Only on this platform — another platform's mutual funds stay. */
  cwi.replace = cwi.kind === 'sip' || !p ? [] : cwi.missing.filter(r=>r.platform_key === maKey(p.name));
  /* ONE PORTFOLIO PER STATEMENT (25-11-2026). A Motilal Oswal model portfolio statement (and Piper
     Serica's, Omniscience's, Ametra's, PhillipCapital's) is the statement of ONE portfolio, not of
     everything the client holds on the platform: uploading RS Value Midcap must not replace RS
     Alpha Bluechip. So a portfolio read from the same kind of statement is replaced only by a
     statement of that same portfolio (same Model Portfolio / fund name), which updates it; one with
     another name stays beside it. Anything else on the platform (a total typed in by hand, lines
     from an older general upload) is still replaced as before. */
  cwi.keptPortfolios = [];
  const lay = cwi.read && cwi.read.layout;
  if(cwi.kind !== 'sip' && CWI_ONE_PORTFOLIO.has(lay)){
    const names = new Set(cwi.rows.filter(r=>r.status !== 'other' && r.status !== 'invalid').map(r=>cwiPortfolioKey(lay, r.v)));
    cwi.keptPortfolios = cwi.replace.filter(r=>(r.extra || {}).format === lay && !names.has(cwiPortfolioKey(lay, r)));
    cwi.replace = cwi.replace.filter(r=>cwi.keptPortfolios.indexOf(r) < 0);
  }
  if(cwi.replaceOn === undefined) cwi.replaceOn = true;
  cwi.sipPlan = p && t ? cwiSipPlan() : {active: [], cease: [], source: ''};
  cwi.dupFile = (p && t) ? maUploads().find(u=>u.sha256 === cwi.sha && u.uploadType === 'client' && maKey(u.clientName) === maKey(t.cmsName)
    && maKey(u.platform) === maKey(p.name) && u.product === p.product && u.kind === cwi.kind) || null : null;
}
function cwiSipBoxHtml(){
  const sp = cwi.sipPlan || {}, p = cwiPlatform();
  if(!sp.source || (!(sp.active || []).length && !(sp.cease || []).length)) return '';
  const monthly = (sp.active || []).reduce((n, v)=>n + (cwiNum(v.monthly_amount) || cwiNum(v.sip_amount) || 0), 0);
  const lead = sp.source === 'summary' ? 'This statement also lists the client’s <b>' + sp.active.length + ' active SIP' + (sp.active.length === 1 ? '' : 's') + '</b> (' + money(monthly) + ' a month) — they are imported with it.'
    : sp.source === 'report' ? 'These are the client’s running SIPs on ' + esc(p.name) + '.'
    : sp.source === 'summary-gone' ? 'This statement lists no running SIPs (it has no SIP Summary).'
    : 'Holdings marked “(SIP Inactive)” in this statement.';
  const cease = sp.cease || [];
  return `<label class="fx-note info" id="cwiSipBox" style="display:flex;gap:8px;align-items:flex-start;margin:0 0 10px;cursor:pointer">
    <input type="checkbox" id="cwiSipOn" ${cwi.sipOn ? 'checked' : ''} onchange="cwi.sipOn=this.checked; cwiDraw()" style="margin-top:3px">
    <span>${lead}${cease.length ? ` <b>Mark ${cease.length} SIP${cease.length === 1 ? '' : 's'} on file as inactive</b> — not in this statement as running, so not counted in the client’s SIP or the dashboard:
      ${cease.slice(0, 6).map(o=>esc(o.security_name || '') + ' ' + money(cwiNum(o.sip_amount) || 0)).join(', ')}${cease.length > 6 ? '…' : ''}. They stay on file as ceased.` : ' Every SIP on file for this client here is in it.'}</span></label>`;
}
function cwiFmt(v){ const n = cwiNum(v); return n !== null && typeof v !== 'boolean' && String(v).trim() !== '' && /^[\d₹,.\s()-]+$/.test(String(v)) ? n.toLocaleString('en-IN', {maximumFractionDigits: 4}) : maTidy(v); }
/* Rows that appear twice in the file are left out, unless "Import duplicate
   rows too" is ticked (18-11-2026) — off by default, as before. */
function cwiLocked(r){ return r.status === 'other' || r.status === 'invalid' || (r.status === 'dup' && !(cwi && cwi.allowDup)); }
function cwiPicked(){ return (cwi && cwi.rows || []).filter(r=>r.sel && !cwiLocked(r)); }
function cwiSetAllowDup(on){
  cwi.allowDup = !!on;
  cwi.rows.forEach(r=>{ if(r.status === 'dup') r.sel = !!on; });
  cwiDraw();
}
function cwiCanImport(){
  if(!cwi || !cwi.rows.length) return {ok: false, why: 'Nothing was read.'};
  if(!cwiClient(cwi.targetId)) return {ok: false, why: 'Choose the client the report is for.'};
  if(cwi.needsChoice && (!cwi.useGroups.size || !cwi.confirm)) return {ok: false, why: 'Confirm which client the report is for.'};
  const replacing = (cwi.kind !== 'sip' && cwi.replaceOn && (cwi.replace || []).length) || (cwi.sipOn && cwi.sipPlan && ((cwi.sipPlan.cease || []).length || (cwi.sipPlan.source === 'summary' && cwi.sipPlan.active.length)));
  /* The same file again adds nothing — unless what it now does is put the
     client's figures right by replacing what it does not list. */
  /* The same file again is refused — unless reading it now gives figures
     the first import did not have (a return BOSS learnt to read since). */
  if(cwi.dupFile && !replacing && !(cwiPicked().length && cwiPicked().every(r=>r.fillsOnly))) return {ok: false, why: 'This exact file was already imported for this client.'};
  if(!cwiPicked().length && !replacing){
    const noAmount = cwi.kind !== 'sip' && cwi.rows.length && cwi.rows.every(r=>r.status === 'invalid' || r.status === 'other');
    return {ok: false, why: noAmount ? 'No amounts could be read from this file — only scheme names or units. Check it is the holdings statement (and the password, for a locked file), or type the current values into the rows above.' : 'No row is ticked for import.'};
  }
  return {ok: true};
}
function cwiEdit(i, f, val){
  const row = cwi.rows.find(r=>r.i === i); if(!row) return;
  const col = cwiCols().find(c=>c[0] === f);
  row.v[f] = col && col[2] === 'n' ? cwiNum(val) : maTidy(val);
  row.edited = true;
  cwiClassify(false);
  cwiDraw();
}
function cwiToggle(i, on){ const row = cwi.rows.find(r=>r.i === i); if(row) row.sel = !!on; cwiDraw(); }
function cwiToggleAll(on){ cwi.rows.forEach(r=>{ if(!cwiLocked(r)) r.sel = !!on; }); cwiDraw(); }

function cwiPreviewHtml(){
  const p = cwiPlatform(), r = cwi.read, cols = cwiCols();
  const count = s => cwi.rows.filter(x=>x.status === s).length;
  const can = cwiCanImport();
  const sum = cwi.kind === 'sip' ? cwiPicked().reduce((n, x)=>n + (cwiNum(x.v.sip_amount) || 0), 0)
    : cwiPicked().reduce((n, x)=>n + (cwiNum(x.v.current_value) || 0), 0);
  return `
    <div class="small-note" style="margin-top:0">${esc(cwi.file.name)} · ${esc(p.name)} — ${esc(p.product)} · ${cwi.kind === 'sip' ? 'SIP registrations' : 'holdings'} ·
      ${r.rows.length} row${r.rows.length === 1 ? '' : 's'} read${r.layout ? ' (read as a known ' + esc(p.name) + ' layout)' : ''}${(r.notes || []).length ? ' · ' + esc(r.notes.join('; ')) : ''}</div>
    ${cwiMappingHtml()}
    ${cwi.dupFile ? `<div class="fx-note warn" id="cwiDupFile" style="margin:0 0 10px">This exact file was already imported for this client on ${esc(fmtDate(cwi.dupFile.at))}
      (version ${cwi.dupFile.version}). ${cwi.replace.length && cwi.replaceOn ? 'Importing it again only replaces the figures it does not list, below.' : 'Importing it again would add nothing.'}</div>` : ''}
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:8px" id="cwiCounts">${Object.keys(CWI_STATUS).filter(s=>count(s)).map(s=>
      `<span class="badge ${CWI_STATUS[s][0]}">${CWI_STATUS[s][1]}: ${count(s)}</span>`).join('')}
      ${cwi.missing.length ? `<span class="badge muted" title="Held for this client on this platform, and not in the report. They stay as they are.">On file, not in report: ${cwi.missing.length}</span>` : ''}</div>
    ${(cwi.keptPortfolios || []).length ? `<div class="fx-note ok" id="cwiKeptBox" style="margin:0 0 10px">Kept as they are — another portfolio on ${esc(p.name)}, not this statement’s:
      ${[...new Set(cwi.keptPortfolios.map(r=>(r.extra || {}).format === 'ins_policy' ? 'policy ' + (r.identifier || '') : r.security_name))].map(n=>'<b>' + esc(n) + '</b>').join(', ')}. This statement adds its own portfolio beside ${cwi.keptPortfolios.length === 1 ? 'it' : 'them'}; uploading a statement of the same portfolio again updates it.</div>` : ''}
    ${cwi.replace.length ? `<label class="fx-note info" id="cwiReplaceBox" style="display:flex;gap:8px;align-items:flex-start;margin:0 0 10px;cursor:pointer">
      <input type="checkbox" id="cwiReplaceOn" ${cwi.replaceOn ? 'checked' : ''} onchange="cwi.replaceOn=this.checked; cwiDraw()" style="margin-top:3px">
      <span><b>Update this client’s ${esc(p.name)} figures to the report</b> — replace ${cwi.replace.length} holding${cwi.replace.length === 1 ? '' : 's'} BOSS has on ${esc(p.name)}
        that the report does not list (${money(cwi.replace.reduce((n, r)=>n + (cwiNum(r.current_value) || 0), 0))}):
        ${cwi.replace.slice(0, 6).map(r=>esc(r.security_name || (r.level === 'summary' ? 'platform total' : 'holding')) + ' ' + money(cwiNum(r.current_value) || 0)).join(', ')}${cwi.replace.length > 6 ? '…' : ''}.
        Untick to keep them and add the report beside them. Nothing is erased: they stay on file as an earlier version.</span></label>` : ''}
    ${cwiSipBoxHtml()}
    ${count('dup') ? `<label class="fx-note" id="cwiDupBox" style="display:flex;gap:8px;align-items:flex-start;margin:0 0 10px;cursor:pointer">
      <input type="checkbox" id="cwiAllowDup" ${cwi.allowDup ? 'checked' : ''} onchange="cwiSetAllowDup(this.checked)" style="margin-top:3px">
      <span><b>Import duplicate rows too</b> — ${count('dup')} row${count('dup') === 1 ? '' : 's'} in this file ${count('dup') === 1 ? 'repeats' : 'repeat'} an investment listed earlier in it
        (same scheme and folio). They are left out unless this is ticked; tick it when they are really separate entries — two SIPs in one scheme, say —
        and each is imported and counted on its own.</span></label>` : ''}
    <div class="small-note" style="margin:0 0 6px">Correct anything that was read wrongly, untick what should not be imported. <b>Already on file</b> rows are left out;
      an <b>entered by hand</b> row is updated to the report's figures when they differ — untick it to keep the hand figure.</div>
    <div class="table-wrap" style="max-height:46vh;overflow:auto"><table class="cwi-table" id="cwiTable">
      <thead><tr><th style="width:28px"><input type="checkbox" title="Tick all importable rows" onchange="cwiToggleAll(this.checked)"></th><th>Status</th>${cols.map(c=>`<th>${esc(c[1])}</th>`).join('')}<th>Note</th></tr></thead>
      <tbody>${cwi.rows.map(row=>{
        const locked = cwiLocked(row);
        const st = CWI_STATUS[row.status] || ['muted', row.status];
        return `<tr data-row="${row.i}" class="${row.sel ? '' : 'cwi-off'}">
          <td><input type="checkbox" ${row.sel ? 'checked' : ''} ${locked ? 'disabled' : ''} onchange="cwiToggle(${row.i}, this.checked)"></td>
          <td><span class="badge ${st[0]}">${esc(st[1])}</span>${row.edited ? ' <span class="small-note">edited</span>' : ''}</td>
          ${cols.map(c=>`<td><input class="cwi-in${c[2] === 'n' ? ' num' : ''}" id="cwi_${row.i}_${c[0]}" value="${esc(row.v[c[0]] === null || row.v[c[0]] === undefined ? '' : String(row.v[c[0]]))}"
            ${row.status === 'other' ? 'disabled' : ''} onchange="cwiEdit(${row.i}, '${c[0]}', this.value)"></td>`).join('')}
          <td class="small-note" style="min-width:160px">${esc(row.note || '')}</td></tr>`;
      }).join('')}</tbody></table></div>
    <div class="between" style="margin-top:8px">
      <span class="small-note" style="margin:0">${cwiPicked().length} row${cwiPicked().length === 1 ? '' : 's'} to import · ${cwi.kind === 'sip' ? 'SIP total ' : 'current value '}${money(sum)}${cwi.kind !== 'sip' && cwi.replace.length && cwi.replaceOn ? ' · ' + cwi.replace.length + ' replaced' : ''}</span>
      ${can.ok ? '' : `<span class="small-note" id="cwiWhyNot" style="margin:0;color:var(--warn)">${esc(can.why)}</span>`}</div>`;
}

/* ---- 4. import, and what happened ----------------------------------- */
async function cwiImport(){
  if(!cwi || cwi.busy) return;
  const can = cwiCanImport();
  if(!can.ok){ alert(can.why); return; }
  const p = cwiPlatform(), t = cwiClient(cwi.targetId);
  const picked = cwiPicked();
  /* Taken now: once saved, a re-read can count the repeated row as "already on file". */
  const dupPicked = picked.filter(x=>x.status === 'dup'), dupLeft = cwi.rows.filter(x=>x.status === 'dup' && !picked.includes(x)).length;
  cwi.busy = true; cwiDraw();
  const batchId = 'CWI-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  try {
    const rows = picked.map(x=>{ const o = Object.assign({}, x.v, {client_name: t.cmsName, pan: maPanOf(t.pan) || x.v.pan || null, cid: t.id}); delete o.__derived;
      /* Imported on purpose although it repeats a line of the same file: each copy counts. */
      if(dupPicked.includes(x)) o.dup_ok = true;
      return o; });
    /* Blank details on the client's record are filled from the report;
       nothing filled in already is changed, and no client is created. */
    const cl = await maApplyClients(picked.map(x=>Object.assign({}, x.h, {client_name: t.cmsName})),
      {clientId: t.id, clientName: t.cmsName, create: false, overwrite: false, rm: '', platform: p.name, file: cwi.file.name});
    const edited = picked.filter(x=>x.edited).length, left = cwi.rows.length - picked.length;
    const notes = ['Client-Wise Import from the client’s page'].concat(edited ? [edited + ' row(s) corrected in the preview'] : [],
      left ? [left + ' row(s) not imported'] : [], cwi.read.notes || []);
    const onlyReplace = !rows.length;
    const created = onlyReplace ? {upload: {id: ''}, version: (cwi.dupFile && cwi.dupFile.version) || '', snapshotDate: cwi.snap || maToday()} : await maCreateUpload({uploadType: 'client', clientName: t.cmsName, clientId: t.id, platform: p.name, product: p.product,
      kind: cwi.kind, batchId, snapshotDate: cwi.snap || null, file: cwi.file.name, fileType: cwi.file.type || '', format: cwi.read.format,
      size: cwi.file.size, sha256: cwi.dupFile ? null : cwi.sha, status: 'Processed', notes: notes.join('; ') + (cwi.dupFile ? '; the same file read again for figures the first import did not have' : ''), rows, buffer: cwi.read.buffer});
    if(created.skipped) throw new Error(created.message);
    /* What the report replaces: holdings it no longer lists (when asked),
       and entries it matched under another folio or spelling. Each goes as
       a newer row marked removed — the earlier figures stay on file. */
    /* An entry the report names the same scheme of, on the same folio, only spelt another way
       ("Reg Gr" / "Regular Plan - Growth") is the same holding: the new upload is its newer figure,
       and a removal written for the old spelling would take the new one away with it. */
    const sameHolding = x => typeof maSchemeKey === 'function' && maKey(x.replaces.identifier || '') === maKey(x.v.identifier || '')
      && maSchemeKey(x.replaces.security_name) && maSchemeKey(x.replaces.security_name) === maSchemeKey(x.v.security_name);
    const gone = (cwi.replaceOn ? cwi.replace : []).concat(picked.filter(x=>x.replaces && !sameHolding(x)).map(x=>x.replaces));
    const byScope = new Map();
    gone.forEach(r=>{ const k = r.platform + '\u0000' + r.product; if(!byScope.has(k)) byScope.set(k, []);
      byScope.get(k).push({security_name: r.security_name, isin: r.isin || null, identifier: r.identifier || null, level: r.level || null, removed: true}); });
    for(const [k, list] of byScope){
      const [plat, prod] = k.split('\u0000');
      await maSaveManual(t.id, plat, prod, 'aum', list, 'Replaced by Client-Wise Import of ' + cwi.file.name);
    }
    cwi.replacedCount = gone.length;
    /* The SIPs: the statement's running ones go in as this client's SIP
       report for the platform; every other live SIP of theirs there is
       marked Ceased. */
    cwi.sipCeased = 0; cwi.sipAdded = 0;
    const sp = cwi.sipPlan || {};
    if(cwi.sipOn && sp.source === 'summary' && sp.active.length){
      const srows = sp.active.map(v=>{ const o = Object.assign({}, v, {client_name: t.cmsName, pan: maPanOf(t.pan) || v.pan || null, cid: t.id}); delete o.__derived; return o; });
      const su = await maCreateUpload({uploadType: 'client', clientName: t.cmsName, clientId: t.id, platform: p.name, product: p.product,
        kind: 'sip', batchId: batchId + '-SIP', snapshotDate: cwi.snap || created.snapshotDate || null, file: cwi.file.name, fileType: cwi.file.type || '', format: cwi.read.format,
        size: cwi.file.size, sha256: cwi.sha, status: 'Processed', notes: 'SIP summary of a Client-Wise Import of holdings', rows: srows, buffer: cwi.read.buffer});
      if(!su.skipped) cwi.sipAdded = srows.length;
    }
    if(cwi.sipOn && (sp.cease || []).length){
      const crows = sp.cease.map(o=>({security_name: o.security_name, isin: o.isin || null, identifier: o.identifier || null, sip_amount: o.sip_amount, monthly_amount: o.monthly_amount,
        frequency: o.frequency || null, sip_day: o.sip_day || null, start_date: o.start_date || null, end_date: o.end_date || null, status: 'Ceased', live: false}));
      await maSaveManual(t.id, p.name, p.product, 'sip', crows, 'Marked inactive by Client-Wise Import of ' + cwi.file.name);
      cwi.sipCeased = crows.length;
    }
    let compare = null;
    if(!onlyReplace && typeof icRecord === 'function'){
      try { compare = await icRecord({file: cwi.read.plainFile || cwi.file, kind: cwi.kind, platform: p.name, product: p.product,
        uploadType: 'client', clientName: t.cmsName, batchId}, cwi.read, created, 'ok', ''); } catch(e){ compare = null; }
    }
    await maSyncCrm({asOn: created.snapshotDate, batchId, clientIds: [t.id]});
    const lines = cwi.rows.map(x=>({status: (CWI_STATUS[x.status] || [0, x.status])[1] + (x.status === 'dup' && picked.includes(x) ? ' (imported as asked)' : ''), imported: picked.includes(x) ? 'Yes' : 'No',
      reason: picked.includes(x) ? (x.status === 'manual' ? 'replaces the hand entry, as ticked' : '') : (x.sel ? '' : x.status === 'same' ? 'already on file' : x.status === 'manual' ? 'hand entry kept' : x.status === 'new' || x.status === 'changed' ? 'unticked in the preview' : '') || x.note,
      note: x.note, edited: x.edited ? 'Yes' : '', ...Object.fromEntries(cwiCols().map(c=>[c[0], x.v[c[0]] === undefined ? '' : x.v[c[0]]]))}));
    const missing = cwi.missing.map(r=>Object.fromEntries([['security_name', r.security_name], ['identifier', r.identifier || ''], ['isin', r.isin || ''],
      ['value', cwi.kind === 'sip' ? r.sip_amount : r.current_value], ['since', r._u ? fmtDate(r._u.at) : '']]));
    const count = s => cwi.rows.filter(x=>x.status === s).length;
    const entry = {id: uid('IMH'), module: 'Client-Wise Import', clientId: t.id, clientName: t.cmsName, platform: p.name, product: p.product,
      kind: cwi.kind, file: cwi.file.name, total: cwi.rows.length, imported: picked.length, failed: count('invalid'),
      skipped: cwi.rows.length - picked.length - count('invalid'), date: new Date().toISOString(), by: currentUser, batchId,
      uploadId: created.upload.id, version: created.version, snapshotDate: created.snapshotDate,
      counts: {new: picked.filter(x=>x.status === 'new').length, updated: picked.filter(x=>x.status === 'changed' || x.status === 'manual').length,
        alreadyOnFile: count('same'), handKept: cwi.rows.filter(x=>x.status === 'manual' && !picked.includes(x)).length,
        twiceInFile: dupLeft, dupImported: dupPicked.length, otherClients: count('other'), incomplete: count('invalid'), notInReport: missing.length,
        detailsFilled: cl.updated || 0, replaced: cwi.replacedCount || 0, sipAdded: cwi.sipAdded || 0, sipCeased: cwi.sipCeased || 0},
      compareId: compare && compare.id ? compare.id : ''};
    /* Every row, under a key of its own (as the import comparison keeps its
       lines), so the shared history stays small. */
    const detail = {lines, missing};
    DB[cwiReportKey(entry.id)] = detail;
    await sset(cwiReportKey(entry.id), detail);
    DB.importHistory = (DB.importHistory || []).concat([entry]);
    await save('importHistory');
    await logAudit('CMS', t.id, 'Client-Wise Import', [
      {field: p.name + ' · ' + p.product + ' · ' + MA_KIND_LABEL[cwi.kind], oldValue: '', newValue: cwi.file.name + ' (v' + created.version + ')'},
      {field: 'Rows', oldValue: '', newValue: picked.length + ' imported of ' + cwi.rows.length + ' read'}]);
    cwi.historyId = entry.id;
    cwi.step = 'done';
  } catch(e){
    alert('The import did not go through: ' + ((e && e.message) || e) + '\n\nNothing was changed.');
  } finally {
    if(cwi) cwi.busy = false;
    cwiDraw();
  }
}
function cwiDoneHtml(){
  const h = (DB.importHistory || []).find(x=>x.id === cwi.historyId);
  if(!h) return '';
  const c = h.counts || {};
  const line = (n, txt, tone) => n ? `<li><span class="badge ${tone}">${n}</span> ${esc(txt)}</li>` : '';
  return `<div class="fx-note ok" id="cwiDone" style="margin-top:0">Imported ${h.imported} row${h.imported === 1 ? '' : 's'} for <b>${esc(h.clientName)}</b> from ${esc(h.platform)} — ${esc(h.product)}
      (version ${h.version}, data as of ${esc(fmtDate(h.snapshotDate))}). The client's Portfolio, CMS, RMS and the review report, the dashboards, MIS and the reports now carry it.</div>
    <ul class="cwi-res" style="list-style:none;padding:0;margin:10px 0;display:grid;gap:6px">
      ${line(c.new, 'new investments added', 'ok')}${line(c.updated, 'existing investments updated to the report’s figures (earlier figures kept as an older version)', 'info')}
      ${line(c.alreadyOnFile, 'already on file — not imported again', 'muted')}${line(c.handKept, 'entered by hand — kept as entered', 'warn')}
      ${line(c.dupImported, 'repeated in the file — imported too, as asked', 'info')}${line(c.twiceInFile, 'appeared twice in the file — imported once', 'muted')}${line(c.otherClients, 'belong to another investor in the file — not imported', 'muted')}
      ${line(c.incomplete, 'incomplete (no name, or no value) — not imported', 'danger')}
      ${line(c.replaced, 'earlier holdings replaced by the report’s figures (kept on file as an earlier version)', 'info')}
      ${line(c.sipAdded, 'active SIPs from the statement’s SIP summary imported', 'ok')}
      ${line(c.sipCeased, 'SIPs on file marked inactive — not running per this statement, so not counted in SIP or on the dashboard', 'info')}
      ${line(Math.max(0, (c.notInReport || 0) - (c.replaced || 0)), 'held for this client but not in the report — kept as they are', 'muted')}
      ${line(c.detailsFilled ? 1 : 0, 'blank details on the client record filled in from the report', 'info')}</ul>
    <div class="small-note">The report below lists every row, what happened to it and why.</div>`;
}
const cwiReportKey = id => 'importReport.' + id;
async function cwiReport(id){
  const h0 = (DB.importHistory || []).find(x=>x.id === id);
  if(!h0){ alert('That import is no longer in the history.'); return; }
  const d = DB[cwiReportKey(id)] || (await sget(cwiReportKey(id), null)) || {};
  const h = Object.assign({}, h0, {lines: d.lines || [], missing: d.missing || []});
  const cols = h.kind === 'sip' ? CWI_SIP_COLS : CWI_HOLD_COLS;
  const c = h.counts || {};
  const sheets = [
    {name: 'Summary', rows: [['Client', h.clientName], ['Client ID', h.clientId], ['Platform', h.platform], ['Category', h.product],
      ['Report', MA_KIND_LABEL[h.kind] || h.kind], ['File', h.file], ['Imported on', fmtDate(h.date)], ['By', teamName(h.by)], ['Version', h.version],
      ['Data as of', h.snapshotDate || ''], ['Rows read', h.total], ['Imported', h.imported], ['Not imported', h.skipped], ['Failed (incomplete)', h.failed],
      ['New', c.new || 0], ['Updated', c.updated || 0], ['Already on file', c.alreadyOnFile || 0], ['Hand entries kept', c.handKept || 0],
      ['Twice in file', c.twiceInFile || 0], ['Replaced by the report', c.replaced || 0], ['Other investors in the file', c.otherClients || 0], ['On file, not in the report', c.notInReport || 0]]},
    {name: 'Rows', rows: [['Status', 'Imported', 'Reason', 'Corrected'].concat(cols.map(x=>x[1])).concat(['Note'])]
      .concat((h.lines || []).map(l=>[l.status, l.imported, l.reason || '', l.edited || ''].concat(cols.map(x=>l[x[0]] === null || l[x[0]] === undefined ? '' : String(l[x[0]]))).concat([l.note || ''])))},
    {name: 'Not imported', rows: [['Status', 'Reason'].concat(cols.map(x=>x[1]))]
      .concat((h.lines || []).filter(l=>l.imported !== 'Yes').map(l=>[l.status, l.reason || l.note || ''].concat(cols.map(x=>l[x[0]] === null || l[x[0]] === undefined ? '' : String(l[x[0]])))))},
    {name: 'On file, not in report', rows: [['Investment', 'Folio / account', 'ISIN', h.kind === 'sip' ? 'SIP amount' : 'Current value', 'On file since']]
      .concat((h.missing || []).map(m=>[m.security_name || '', m.identifier || '', m.isin || '', m.value === undefined ? '' : String(m.value), m.since || '']))},
  ];
  downloadXlsx(sheets, 'Client_Wise_Import_' + String(h.clientName || '').replace(/[^\w]+/g, '_') + '_' + String(h.date || '').slice(0, 10) + '.xlsx');
}
/* The client's own import history, on the Portfolio tab. */
/* An import whose upload has been removed in Setup › Platform Import Mapping is not listed: its
   figures are gone from every screen, and a line still saying "12 imported" read as if they were
   not (24-11-2026). An import that only replaced figures, with no upload of its own, stays. */
function cwiUploadGone(h){
  if(h.uploadRemovedAt) return true;
  if(!h.uploadId) return false;
  return !(DB.assetUploads || []).some(u=>u && u.id === h.uploadId && !u.deletedAt);
}
function cwiHistoryHtml(clientId){
  const list = (DB.importHistory || []).filter(h=>h && h.module === 'Client-Wise Import' && h.clientId === clientId && !cwiUploadGone(h))
    .sort((a, b)=>String(b.date).localeCompare(String(a.date)));
  if(!list.length) return '';
  return `<div class="card prof-card" id="cwiHistory">
    <div class="section-title" style="margin-top:0">⬆ Client-wise imports</div>
    <div class="table-wrap"><table><thead><tr><th>Imported on</th><th>Platform</th><th>Report</th><th>File</th><th>Imported</th><th>Not imported</th><th>Failed</th><th>By</th><th></th></tr></thead>
    <tbody>${list.slice(0, 50).map(h=>`<tr><td>${esc(fmtDate(h.date))}</td><td>${esc(h.platform)} — ${esc(h.product)}</td><td>${esc(MA_KIND_LABEL[h.kind] || h.kind)}</td>
      <td>${esc(h.file)}</td><td>${h.imported}</td><td>${h.skipped}</td><td>${h.failed}</td><td>${esc(teamName(h.by))}</td>
      <td><button class="btn sm ghost" onclick="cwiReport('${jsq(h.id)}')">⬇ Report</button></td></tr>`).join('')}</tbody></table></div></div>`;
}

/* =====================================================================
   DELETING A CLIENT'S IMPORTED DATA (24-11-2026)

   From the client's Portfolio tab: everything imported for this client,
   by platform — each client-wise import, each hand entry, this client's
   rows inside each platform-wise upload, and anything from the older
   platform import — ticked and deleted: all of it, all on one platform,
   or the ones chosen. Only this client's rows go: a platform-wise file
   keeps every other client's rows, and an upload left with none is
   removed. The dashboards, AUM and SIP figures are worked out again
   from what is left, the import history is marked, and the audit trail
   says what went.
   ===================================================================== */
let cwd = null;
function cwdButton(clientId){
  if(typeof maCanUpload !== 'function' || !maCanUpload()) return '';
  return `<button class="btn sm ghost" style="color:var(--danger)" id="cwdOpen" onclick="cwdOpen('${jsq(clientId)}')">🗑 Delete imported data</button>`;
}
function cwdItems(clientId){
  const items = [];
  const st = maState();
  const byUp = new Map();
  st.all.forEach(r=>{ if(r._c && r._c.clientId === clientId){ const k = r._u.id; byUp.set(k, (byUp.get(k) || 0) + 1); } });
  maUploads().forEach(u=>{
    const n = byUp.get(u.id) || 0;
    if(!n) return;
    const total = maRowsOf(u).length;
    items.push({key: 'u:' + u.id, kind: 'upload', id: u.id, platform: u.platform || '—', product: u.product || '',
      what: u.manual ? 'Entered by hand' : u.uploadType === 'client' ? 'Client-wise import' : 'Platform-wise import — this client’s rows only',
      report: MA_KIND_LABEL[u.kind] || u.kind, file: u.file || '', version: u.version, at: u.at, rows: n, others: total - n});
  });
  const legacy = (list, label) => {
    const by = new Map();
    (list || []).filter(h=>h && !h.deletedAt && h.clientId === clientId && h.source !== 'multiasset').forEach(h=>{ const p = h.platform || '—'; by.set(p, (by.get(p) || 0) + 1); });
    by.forEach((n, p)=>items.push({key: 'l:' + label + ':' + p, kind: 'legacy', store: label, platform: typeof impPlatformLabel === 'function' ? impPlatformLabel(p) : p, rawPlatform: p,
      product: 'MF', what: 'Older platform import', report: label === 'platformSips' ? 'SIP' : 'AUM', file: '', rows: n, others: 0}));
  };
  legacy(DB.platformHoldings, 'platformHoldings');
  legacy(DB.platformSips, 'platformSips');
  return items.sort((a, b)=>String(a.platform).localeCompare(String(b.platform)) || String(b.at || '').localeCompare(String(a.at || '')));
}
function cwdOpen(clientId){
  if(!maCanUpload()){ alert('You do not have permission to delete imported data.'); return; }
  cwd = {clientId, sel: new Set()};
  cwdDraw();
}
function cwdDraw(){
  if(!cwd) return;
  const c = (DB.clients || []).find(x=>x.id === cwd.clientId) || {};
  const items = cwdItems(cwd.clientId);
  const keys = new Set(items.map(i=>i.key));
  Array.from(cwd.sel).forEach(k=>{ if(!keys.has(k)) cwd.sel.delete(k); });
  const platforms = [...new Set(items.map(i=>i.platform))];
  const n = cwd.sel.size, rows = items.filter(i=>cwd.sel.has(i.key)).reduce((s, i)=>s + i.rows, 0);
  openModal('Delete imported data — ' + esc(c.cmsName || ''), items.length ? `
    <p class="small-note" style="margin-top:0">Everything imported for this client. Tick what to delete — all of it, everything on one platform, or single imports.
      Only this client's rows are deleted: a platform-wise file keeps every other client's rows. The client's AUM, SIP and dashboards are worked out again from what is left.</p>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:10px">
      <button type="button" class="btn sm" id="cwdAll" onclick="cwdPick('all')">Select all</button>
      ${platforms.map(p=>`<button type="button" class="btn sm ghost" data-cwd-platform="${esc(p)}" onclick="cwdPick('platform','${jsq(p)}')">All on ${esc(p)}</button>`).join('')}
      ${n ? `<button type="button" class="btn sm ghost" onclick="cwdPick('none')">Clear</button>` : ''}
    </div>
    <div class="table-wrap"><table id="cwdTable"><thead><tr><th style="width:34px"></th><th>Platform</th><th>What</th><th>Report</th><th>File</th><th>Rows</th><th>Added</th></tr></thead><tbody>
      ${items.map(i=>`<tr data-cwd="${esc(i.key)}"><td><input type="checkbox" aria-label="Select" ${cwd.sel.has(i.key) ? 'checked' : ''} onchange="cwdToggle('${jsq(i.key)}', this.checked)"></td>
        <td><b>${esc(i.platform)}</b><div class="small-note" style="margin:0">${esc(i.product)}</div></td><td>${esc(i.what)}</td><td>${esc(i.report)}${i.version ? ' · v' + esc(String(i.version)) : ''}</td>
        <td style="max-width:240px;word-break:break-all">${esc(i.file || '—')}</td>
        <td>${i.rows}${i.others ? `<div class="small-note" style="margin:0">${i.others} other client row(s) kept</div>` : ''}</td>
        <td>${i.at ? esc(fmtDate(String(i.at).slice(0, 10))) : '—'}</td></tr>`).join('')}
    </tbody></table></div>` : `<div class="empty">No imported investment data for this client.</div>`,
    `<button class="btn" onclick="closeModal()">Cancel</button>${items.length ? `<button class="btn primary" style="background:var(--danger);border-color:var(--danger)" id="cwdGo" ${n ? '' : 'disabled'}
      onclick="cwdDelete()">${n ? 'Delete ' + n + ' selected (' + rows + ' row' + (rows === 1 ? '' : 's') + ')' : 'Delete selected'}</button>` : ''}`);
}
function cwdToggle(key, on){ if(!cwd) return; if(on) cwd.sel.add(key); else cwd.sel.delete(key); cwdDraw(); }
function cwdPick(how, platform){
  if(!cwd) return;
  const items = cwdItems(cwd.clientId);
  if(how === 'none') cwd.sel.clear();
  else if(how === 'all') items.forEach(i=>cwd.sel.add(i.key));
  else if(how === 'platform') items.filter(i=>i.platform === platform).forEach(i=>cwd.sel.add(i.key));
  cwdDraw();
}
async function cwdDelete(){
  if(!cwd || !cwd.sel.size || !maCanUpload()) return;
  const clientId = cwd.clientId;
  const c = (DB.clients || []).find(x=>x.id === clientId) || {};
  const items = cwdItems(clientId).filter(i=>cwd.sel.has(i.key));
  const rows = items.reduce((s, i)=>s + i.rows, 0);
  if(!confirm('Delete ' + items.length + ' import(s) — ' + rows + ' row(s) of ' + (c.cmsName || 'this client') + '’s investment data?\n\n'
    + 'Their AUM, SIP and the dashboards are worked out again without it. Other clients’ data is not touched.\n\nThis cannot be undone.')) return;
  const go = document.getElementById('cwdGo'); if(go){ go.disabled = true; go.textContent = 'Deleting…'; }
  const removedUploads = [], details = [];
  try {
    for(const i of items.filter(x=>x.kind === 'upload')){
      const u = (DB.assetUploads || []).find(x=>x.id === i.id);
      if(!u) continue;
      const keep = maRowsOf(u).filter(r=>!(r._c && r._c.clientId === clientId));
      if(!keep.length){
        DB.assetUploads = (DB.assetUploads || []).filter(x=>x.id !== u.id);
        delete DB[maRowsKey(u.id)];
        await sdel(maRowsKey(u.id));
        if(u.hasFile) await sdel(maFileKey(u.id));
        removedUploads.push(u.id);
      } else {
        DB[maRowsKey(u.id)] = keep;
        await sset(maRowsKey(u.id), keep);
        u.rowsCount = keep.length;
      }
      details.push({field: i.platform + ' · ' + i.product + ' · ' + i.report + (i.file ? ' · ' + i.file : ''), oldValue: i.rows + ' row(s)', newValue: 'deleted'});
    }
    if(items.some(x=>x.kind === 'upload')) await save('assetUploads');
    if(removedUploads.length && typeof maMarkHistoryRemoved === 'function') await maMarkHistoryRemoved(removedUploads);
    for(const store of ['platformHoldings', 'platformSips']){
      const plats = new Set(items.filter(x=>x.kind === 'legacy' && x.store === store).map(x=>x.rawPlatform));
      if(!plats.size) continue;
      const before = (DB[store] || []).length;
      DB[store] = (DB[store] || []).filter(h=>!(h && h.clientId === clientId && h.source !== 'multiasset' && plats.has(h.platform || '—')));
      await save(store);
      details.push({field: 'Older platform import · ' + (store === 'platformSips' ? 'SIP' : 'AUM') + ' · ' + Array.from(plats).join(', '), oldValue: (before - DB[store].length) + ' row(s)', newValue: 'deleted'});
    }
    maInvalidate();
    await maSyncCrm({clientIds: [clientId]});
    await logAudit('CMS', clientId, 'Imported investment data deleted', details);
  } catch(e){
    alert('Not everything could be deleted: ' + ((e && e.message) || e));
  }
  cwd = null;
  closeModal();
  render();
}
