/* =====================================================================
   SWP AND STP (27-11-2026)

   A client's Systematic Withdrawal Plans and Systematic Transfer Plans,
   read from the platforms' own files:

     SWP · NJ           — "SWP Valuation Report" (SWP No., instalment, current value)
     SWP · Finowise     — "Mutual Fund SWP Schemes" client statement (+ recent SWP months)
     SWP · Anand Rathi  — SWP order listing (Order Date, Client Code, NAV, Unit, Amt, Scheme)
     STP · NJ           — "Live STP Detail Report" (from / to scheme and folio)
     STP · Finowise     — "Active STP" report (from / to scheme, STP date, ISIN)

   Uploaded from Setup › Platform Import Mapping › SWP / STP (platform-wise
   or client-wise) or from a client's Portfolio tab (that client only).
   Shown on the client's Portfolio tab and in the Review Report (a sheet of
   its own, "SWP & STP").

   KEPT APART FROM AUM AND SIPs ON PURPOSE. An SWP or STP is not a holding:
   adding it to the holdings would count the same money twice. So it has a
   store of its own — systematicUploads, one line per upload with its rows
   — and nothing that adds up AUM or SIPs reads it.

   WHICH ROWS ARE CURRENT. Every upload is kept (versions). For a client,
   a platform and SWP or STP, the newest upload that covers the client is
   the one shown: a platform-wise upload covers every client (a plan not in
   it is no longer live); a client-wise upload covers the clients it names.
   Removing an upload brings the one before it back.
   ===================================================================== */
const SP_KIND_LABEL = {swp: 'SWP', stp: 'STP'};
const SP_LAYOUTS = {
  nj_swp: {kind: 'swp', platform: 'NJ', label: 'NJ — SWP Valuation Report', scope: 'platform'},
  finowise_swp: {kind: 'swp', platform: 'Finowise', label: 'Finowise — Mutual Fund SWP Schemes (client statement)', scope: 'client'},
  ar_swp: {kind: 'swp', platform: 'Anand Rathi', label: 'Anand Rathi — SWP orders', scope: 'client'},
  nj_stp: {kind: 'stp', platform: 'NJ', label: 'NJ — Live STP Detail Report', scope: 'platform'},
  finowise_stp: {kind: 'stp', platform: 'Finowise', label: 'Finowise — Active STP report', scope: 'platform'},
};
function spUploads(all){ return (DB.systematicUploads || []).filter(u=>u && (all || !u.deletedAt)); }
function spCan(){ return typeof maCanUpload === 'function' && maCanUpload(); }
function spPlatformOptions(){
  const ps = typeof maPlatforms === 'function' ? maPlatforms().filter(p=>p.product === 'MF') : [];
  return ps.length ? ps : [{id: 'mf-nj', name: 'NJ', product: 'MF'}, {id: 'mf-finowise', name: 'Finowise', product: 'MF'}, {id: 'mf-anand-rathi', name: 'Anand Rathi', product: 'MF'}];
}
const spKey = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '');
const spHead = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
function spNum(v){
  if(v === null || v === undefined || v === '' || v === '-') return null;
  if(typeof v === 'number') return isFinite(v) ? v : null;
  const n = Number(String(v).replace(/[₹,\s]/g, '').replace(/^\((.*)\)$/, '-$1'));
  return isFinite(n) ? n : null;
}
function spDate(v){
  if(v === null || v === undefined) return '';
  if(typeof v === 'number' && v > 20000 && v < 80000){ const d = new Date(Date.UTC(1899, 11, 30) + v * 864e5); return d.toISOString().slice(0, 10); }
  const t = String(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t); if(m) return m[1] + '-' + m[2] + '-' + m[3];
  m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/.exec(t); if(m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  m = /^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ,]+(\d{4})$/.exec(t);
  if(m){ const mo = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[2].toLowerCase()); if(mo >= 0) return m[3] + '-' + String(mo + 1).padStart(2, '0') + '-' + m[1].padStart(2, '0'); }
  return '';
}
const spCells = rows => (rows || []).map(r=>(r || []).map(c=>c == null ? '' : c));
/* The heading row: the first row carrying every one of these names. */
function spFindHeader(rows, names){
  for(let i = 0; i < Math.min(rows.length, 60); i++){
    const hs = rows[i].map(c=>spKey(spHead(c)));
    if(names.every(n=>hs.indexOf(spKey(n)) >= 0)) return {i, col: n=>hs.indexOf(spKey(n))};
  }
  return null;
}
function spFindText(rows, re){
  for(const r of rows) for(const c of r){ const m = re.exec(String(c)); if(m) return m; }
  return null;
}
const spFreq = v => { const t = String(v || '').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : ''; };

/* ---- the five readers ------------------------------------------------------------- */
function spReadFinowiseStp(rows){
  const H = spFindHeader(rows, ['Investor Name', 'From Scheme Name', 'To Scheme Name', 'Amount']);
  if(!H) return null;
  const g = (r, n) => H.col(n) >= 0 ? r[H.col(n)] : '';
  const asOn = spDate((spFindText(rows, /Report Date:\s*([\d\-\/]+)/i) || [])[1]);
  const out = [];
  for(const r of rows.slice(H.i + 1)){
    const name = spHead(g(r, 'Investor Name'));
    if(!name || /^total/i.test(name)) continue;
    out.push({investor: name, pan: String(g(r, 'PAN Number') || '').trim().toUpperCase(), branch: spHead(g(r, 'Branch')), rm: spHead(g(r, 'RM Name')),
      folio: String(g(r, 'Folio') || '').trim(), scheme: spHead(g(r, 'From Scheme Name')), toScheme: spHead(g(r, 'To Scheme Name')),
      regDate: spDate(g(r, 'Reg Date')), startDate: spDate(g(r, 'Start Date')), endDate: spDate(g(r, 'End Date')), day: String(g(r, 'STP Date') || '').trim(),
      frequency: spFreq(g(r, 'Frequency')), amount: spNum(g(r, 'Amount')), isin: String(g(r, 'ISIN No') || '').trim(), status: 'Active'});
  }
  return {layout: 'finowise_stp', asOn, rows: out};
}
function spReadNjStp(rows){
  const H = spFindHeader(rows, ['Investor', 'From Scheme', 'To Scheme', 'Amount(₹)']) || spFindHeader(rows, ['Investor', 'From Scheme', 'To Scheme', 'Folio No of To Scheme']);
  if(!H) return null;
  const g = (r, n) => H.col(n) >= 0 ? r[H.col(n)] : '';
  const amtCol = H.col('Amount(₹)') >= 0 ? 'Amount(₹)' : 'Amount';
  const asOn = spDate((spFindText(rows, /As on\s*([\d\-\/]+)/i) || [])[1]);
  const folio = v => { const t = String(v || '').trim(); return t === '-' ? '' : t.replace(/^\*/, ''); };
  const out = [];
  for(const r of rows.slice(H.i + 1)){
    const name = spHead(g(r, 'Investor'));
    if(!name || /^note/i.test(name)) continue;
    out.push({investor: name, group: spHead(g(r, 'Group')), rm: spHead(g(r, 'Partner/Employee')), folio: folio(g(r, 'Folio No of From Scheme')),
      scheme: spHead(g(r, 'From Scheme')), toFolio: folio(g(r, 'Folio No of To Scheme')), toScheme: spHead(g(r, 'To Scheme')),
      startDate: spDate(g(r, 'Start Date')), endDate: spDate(g(r, 'End Date')), amount: spNum(g(r, amtCol)), frequency: spFreq(g(r, 'Frequency')),
      installments: spNum(g(r, 'Total No. of Installments')), units: spNum(g(r, 'Balance Units Available in From Scheme')), status: 'Live'});
  }
  return {layout: 'nj_stp', asOn, rows: out};
}
function spReadNjSwp(rows){
  const H = spFindHeader(rows, ['Investor', 'SWP No.', 'Scheme', 'SWP Installment Amount']);
  if(!H) return null;
  const g = (r, n) => H.col(n) >= 0 ? r[H.col(n)] : '';
  const asOn = spDate((spFindText(rows, /AS on Date\s*:\s*([\d\-\/]+)/i) || [])[1]);
  const out = [];
  for(const r of rows.slice(H.i + 1)){
    const name = spHead(g(r, 'Investor'));
    if(!name || /^note/i.test(name)) continue;
    out.push({investor: name, code: String(g(r, 'UCC') || '').trim(), planNo: String(g(r, 'SWP No.') || '').trim(), scheme: spHead(g(r, 'Scheme')),
      startDate: spDate(g(r, 'Start Date')), endDate: spDate(g(r, 'End Date')), frequency: spFreq(g(r, 'Frequency')),
      installments: spHead(g(r, 'No. Of Installments')), amount: spNum(g(r, 'SWP Installment Amount')), status: spFreq(g(r, 'SWP Status')),
      invested: spNum(g(r, 'Total Invested Value')), redeemed: spNum(g(r, 'Total Redemption')), units: spNum(g(r, 'Bal. Units')),
      nav: spNum(g(r, 'Cur. NAV')), currentValue: spNum(g(r, 'Current Value')), xirr: spNum(g(r, 'Annualized Return (%)')), absReturn: spNum(g(r, 'Abs. Return(%)'))});
  }
  return {layout: 'nj_swp', asOn, rows: out};
}
function spReadFinowiseSwp(rows){
  if(!spFindText(rows, /Mutual Fund SWP Schemes/i)) return null;
  const H = spFindHeader(rows, ['Scheme Name', 'Folio Number', 'SWP Amount']);
  if(!H) return null;
  const g = (r, n) => H.col(n) >= 0 ? r[H.col(n)] : '';
  const nm = spFindText(rows, /Name:\s*(.+?)\s*\[([A-Z]{5}\d{4}[A-Z])\]/i);
  const mob = spFindText(rows, /Mobile:\s*(\d{10})/i);
  const asOn = spDate((spFindText(rows, /Valuation as on:\s*([\d\-\/]+)/i) || spFindText(rows, /Report Date:\s*([\d\-\/]+)/i) || [])[1]);
  const investor = nm ? spHead(nm[1]) : '', pan = nm ? nm[2].toUpperCase() : '';
  const out = [];
  let i = H.i + 1;
  for(; i < rows.length; i++){
    const r = rows[i], scheme = spHead(g(r, 'Scheme Name'));
    if(!scheme) continue;
    if(/^grand total|^recent systematic/i.test(scheme)) break;
    out.push({investor, pan, mobile: mob ? mob[1] : '', scheme, folio: String(g(r, 'Folio Number') || '').trim(), amount: spNum(g(r, 'SWP Amount')),
      frequency: spFreq(g(r, 'Frequency')) || 'Monthly', units: spNum(g(r, 'Units')), avgNav: spNum(g(r, 'Average NAV')), invested: spNum(g(r, 'Inv. Cost')),
      nav: spNum(g(r, 'Latest NAV')), currentValue: spNum(g(r, 'Current Value')), gain: spNum(g(r, 'Unrealised Gain/Loss')), realised: spNum(g(r, 'Realised Gain/Loss')),
      xirr: spNum(g(r, 'XIRR(%)')), status: 'Active', history: []});
  }
  /* "Recent Systematic Transactions (SWP)": the months each scheme paid out. */
  const T = spFindHeader(rows.slice(i), ['Scheme Name', 'Folio No']);
  if(T){
    const head = rows[i + T.i].map(spHead);
    for(const r of rows.slice(i + T.i + 1)){
      const scheme = spHead(r[T.col('Scheme Name')]);
      if(!scheme || /^grand total|^disclaimer/i.test(scheme)) continue;
      const folio = String(r[T.col('Folio No')] || '').trim();
      const plan = out.find(p=>p.folio === folio && spKey(p.scheme) === spKey(scheme)) || out.find(p=>spKey(p.scheme) === spKey(scheme));
      if(!plan) continue;
      head.forEach((h, c)=>{ if(c <= Math.max(T.col('Scheme Name'), T.col('Folio No')) || !h) return; const a = spNum(r[c]); if(a !== null) plan.history.push({month: h, amount: a}); });
    }
  }
  return {layout: 'finowise_swp', asOn, rows: out};
}
function spReadArSwp(rows){
  const H = spFindHeader(rows, ['Order Date', 'Client Code', 'Client Name', 'Amt', 'Scheme Name']);
  if(!H) return null;
  const g = (r, n) => H.col(n) >= 0 ? r[H.col(n)] : '';
  const by = new Map();
  for(const r of rows.slice(H.i + 1)){
    const name = spHead(g(r, 'Client Name')), scheme = spHead(g(r, 'Scheme Name'));
    if(!name || !scheme) continue;
    const code = String(g(r, 'Client Code') || '').trim();
    const k = code + '|' + spKey(scheme);
    const o = {date: spDate(g(r, 'Order Date')), amount: spNum(g(r, 'Amt')), units: spNum(g(r, 'Unit')), nav: spNum(g(r, 'NAV'))};
    if(!by.has(k)) by.set(k, {investor: name, code, scheme, orders: []});
    by.get(k).orders.push(o);
  }
  const out = [...by.values()].map(p=>{
    p.orders.sort((a, b)=>String(a.date).localeCompare(String(b.date)));
    const last = p.orders[p.orders.length - 1] || {};
    return {investor: p.investor, code: p.code, scheme: p.scheme, amount: last.amount, lastDate: last.date, startDate: (p.orders[0] || {}).date || '',
      units: last.units, nav: last.nav, installments: p.orders.length, frequency: p.orders.length > 1 ? '' : '', status: 'Active',
      history: p.orders.map(o=>({month: o.date, amount: o.amount}))};
  });
  const asOn = out.reduce((m, p)=>p.lastDate > m ? p.lastDate : m, '');
  return {layout: 'ar_swp', asOn, rows: out};
}
const SP_READERS = [spReadNjSwp, spReadNjStp, spReadFinowiseStp, spReadFinowiseSwp, spReadArSwp];
async function spReadFile(file){
  if(!/\.(xlsx|xls|xlsm|csv)$/i.test(String(file.name || ''))) throw new Error('Upload the platform’s Excel file (.xlsx, .xls or .csv).');
  if(!file.size) throw new Error('The file is empty.');
  const book = await workbookSheets(file);
  for(const sh of (book.sheets || [])){
    const rows = spCells(sh.rows);
    for(const read of SP_READERS){
      const r = read(rows);
      if(r && r.rows.length) return Object.assign(r, SP_LAYOUTS[r.layout], {sheet: sh.name});
    }
  }
  throw new Error('BOSS does not know this file’s layout. It reads: ' + Object.values(SP_LAYOUTS).map(l=>l.label).join('; ') + '.');
}

/* ---- matching rows to clients ---------------------------------------------------------- */
function spMatch(rows, onlyClientId){
  const clients = (DB.clients || []).filter(c=>c && !c.deletedAt);
  const idx = typeof impClientIndex === 'function' ? impClientIndex(clients) : null;
  rows.forEach(r=>{
    r.clientId = null; r.matchNote = '';
    let m = null;
    if(idx && typeof impMatchClient === 'function') m = impMatchClient({pan: r.pan, code: r.code, name: r.investor, mobile: r.mobile}, clients, idx);
    if(m && m.clientId) r.clientId = m.clientId;
    else r.matchNote = m && m.how === 'ambiguous' ? m.why : 'no client in BOSS with this ' + (r.pan ? 'PAN' : r.code ? 'client code or name' : 'name');
    if(onlyClientId && r.clientId && r.clientId !== onlyClientId){ r.otherClient = r.clientId; r.clientId = null; r.matchNote = 'another client’s row — left out'; }
  });
  return rows;
}

/* ---- which rows are current ----------------------------------------------------------------- */
function spCovers(u, clientId){ return u.scope === 'platform' || (u.rows || []).some(r=>r.clientId === clientId) || u.clientId === clientId; }
function spCurrentRows(clientId, kind){
  const out = [];
  const groups = new Map();
  spUploads().filter(u=>!kind || u.kind === kind).forEach(u=>{ const k = u.kind + '|' + spKey(u.platform); if(!groups.has(k)) groups.set(k, []); groups.get(k).push(u); });
  for(const list of groups.values()){
    const cov = list.filter(u=>spCovers(u, clientId)).sort((a, b)=>String(b.at).localeCompare(String(a.at)));
    const u = cov[0];
    if(!u) continue;
    (u.rows || []).filter(r=>r.clientId === clientId).forEach(r=>out.push(Object.assign({}, r, {kind: u.kind, platform: u.platform, asOn: u.asOn, uploadId: u.id, file: u.file})));
  }
  return out.sort((a, b)=>(a.kind + a.platform + a.scheme).localeCompare(b.kind + b.platform + b.scheme));
}

/* ---- the upload -------------------------------------------------------------------------- */
window._sp = window._sp || {platformId: 'mf-nj', kind: 'swp', scope: '', file: null, read: null, err: '', clientId: ''};
async function spPick(input, clientId){
  const file = (input && input.files || [])[0] || (typeof File !== 'undefined' && input instanceof File ? input : null);
  if(input && input.files) input.value = '';
  if(!file) return;
  const S = window._sp;
  S.err = ''; S.read = null; S.file = file; S.clientId = clientId || '';
  try {
    const r = await spReadFile(file);
    const plat = spPlatformOptions().find(p=>p.id === S.platformId);
    if(plat && spKey(plat.name) !== spKey(r.platform)) throw new Error('This is ' + r.label + ', but ' + plat.name + ' is chosen. Choose ' + r.platform + ', or upload ' + plat.name + '’s own file.');
    if(r.kind !== S.kind) throw new Error('This is an ' + SP_KIND_LABEL[r.kind] + ' file (' + r.label + '), but ' + SP_KIND_LABEL[S.kind] + ' is chosen. Choose ' + SP_KIND_LABEL[r.kind] + ' and upload it again.');
    spMatch(r.rows, clientId || null);
    if(clientId && !r.rows.some(x=>x.clientId)) throw new Error('No row of this file is this client’s (matched on PAN, client code, then name).');
    S.read = r;
    S.scope = clientId ? 'client' : (S.scope || r.scope);
  } catch(e){ S.err = String((e && e.message) || e); }
  spRedraw();
}
function spRedraw(){ const el = document.getElementById('spBox'); if(el) el.outerHTML = spBoxHtml(window._sp.clientId); else render(); }
async function spImport(){
  const S = window._sp; if(!S.read || !spCan()) return;
  const r = S.read, now = new Date().toISOString();
  const plat = spPlatformOptions().find(p=>spKey(p.name) === spKey(r.platform)) || {id: '', name: r.platform};
  /* from a client's page, only that client's rows are kept — other clients and unmatched rows are left out */
  const rows = r.rows.filter(x=>!S.clientId || x.clientId === S.clientId).map((x, i)=>Object.assign({id: 'SPR-' + i}, x));
  const prev = spUploads().filter(u=>u.kind === r.kind && spKey(u.platform) === spKey(r.platform) && u.scope === S.scope && (S.scope !== 'client' || u.clientId === (S.clientId || u.clientId)))
    .sort((a, b)=>String(b.at).localeCompare(String(a.at)))[0];
  const sig = JSON.stringify(rows.map(x=>[x.clientId, x.scheme, x.toScheme, x.folio, x.amount, x.frequency, x.startDate, x.endDate, x.currentValue, x.status]));
  if(prev && prev.sig === sig && prev.asOn === r.asOn){ alert('Nothing has changed since the file uploaded ' + fmtDate(prev.at) + ' — it was not uploaded again.'); return; }
  const u = {id: uid('SPU'), kind: r.kind, platform: plat.name, platformId: plat.id, layout: r.layout, scope: S.scope, clientId: S.clientId || '', file: S.file.name, asOn: r.asOn || '',
    at: now, by: currentUser, rows, sig, version: spUploads(true).filter(x=>x.kind === r.kind && spKey(x.platform) === spKey(r.platform)).length + 1};
  DB.systematicUploads = (DB.systematicUploads || []).concat([u]);
  if(await save('systematicUploads') === false){ DB.systematicUploads = DB.systematicUploads.filter(x=>x.id !== u.id); return; }
  const matched = rows.filter(x=>x.clientId).length;
  DB.importHistory = DB.importHistory || [];
  DB.importHistory.push({id: uid('IMH'), module: SP_KIND_LABEL[r.kind] + ' · ' + plat.name + ' · ' + (S.scope === 'client' ? 'Client Wise' : 'Platform Wise'), file: S.file.name,
    total: rows.length, imported: matched, skipped: rows.length - matched, date: now, by: currentUser, spUploadId: u.id, clientId: S.clientId || ''});
  await save('importHistory');
  await logAudit('Import', u.id, SP_KIND_LABEL[r.kind] + ' file uploaded', [{field: plat.name + ' · ' + SP_KIND_LABEL[r.kind], oldValue: '', newValue: S.file.name + ' (' + rows.length + ' rows, ' + matched + ' matched)'}]);
  S.done = {rows: rows.length, matched, kind: r.kind, platform: plat.name};
  S.read = null; S.file = null;
  if(S.clientId){ closeModal(); render(); alert(matched + ' ' + SP_KIND_LABEL[r.kind] + ' row(s) saved for this client.'); }
  else render();
}
async function spRemove(id){
  if(!spCan()){ alert('You do not have permission to remove uploads.'); return; }
  const u = spUploads().find(x=>x.id === id); if(!u) return;
  if(!confirm('Remove the ' + SP_KIND_LABEL[u.kind] + ' upload “' + u.file + '” (' + u.platform + ', ' + fmtDate(u.at) + ')?\n\nIts plans leave the client pages and the review report; the upload before it, if any, is shown again. This cannot be undone.')) return;
  u.deletedAt = new Date().toISOString(); u.deletedBy = currentUser;
  await save('systematicUploads');
  (DB.importHistory || []).forEach(h=>{ if(h && h.spUploadId === id && !h.uploadRemovedAt){ h.uploadRemovedAt = u.deletedAt; h.uploadRemovedBy = currentUser; } });
  await save('importHistory');
  await logAudit('Import', id, SP_KIND_LABEL[u.kind] + ' upload removed', [{field: 'Upload', oldValue: u.platform + ' · ' + u.file, newValue: ''}]);
  render();
}
/* Clients added or corrected since: match the upload's rows again. */
async function spRematch(id){
  if(!spCan()) return;
  const u = spUploads().find(x=>x.id === id); if(!u) return;
  const before = (u.rows || []).filter(r=>r.clientId).length;
  spMatch(u.rows || [], u.scope === 'client' && u.clientId ? u.clientId : null);
  const after = (u.rows || []).filter(r=>r.clientId).length;
  await save('systematicUploads');
  render();
  alert(after + ' of ' + (u.rows || []).length + ' row(s) matched now (' + (after - before >= 0 ? '+' : '') + (after - before) + ').');
}

/* ---- screens ------------------------------------------------------------------------------- */
function spMoney(n){ return n === null || n === undefined || n === '' ? '—' : (typeof money === 'function' ? money(n) : '₹' + Number(n).toLocaleString('en-IN')); }
function spBoxHtml(clientId){
  const S = window._sp, plats = spPlatformOptions();
  const r = S.read;
  return `<div id="spBox">
    <div class="row" style="gap:10px;align-items:flex-end;flex-wrap:wrap">
      <div class="field" style="margin:0"><label>Platform</label><select id="spPlatform" onchange="window._sp.platformId=this.value; window._sp.read=null; window._sp.err=''; spRedraw()">
        ${plats.map(p=>`<option value="${esc(p.id)}" ${p.id === S.platformId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div class="field" style="margin:0"><label>Report</label><select id="spKind" onchange="window._sp.kind=this.value; window._sp.read=null; window._sp.err=''; spRedraw()">
        <option value="swp" ${S.kind === 'swp' ? 'selected' : ''}>SWP — Systematic Withdrawal</option><option value="stp" ${S.kind === 'stp' ? 'selected' : ''}>STP — Systematic Transfer</option></select></div>
      ${clientId ? '' : `<div class="field" style="margin:0"><label>Upload</label><select id="spScope" onchange="window._sp.scope=this.value; spRedraw()">
        <option value="platform" ${S.scope === 'platform' ? 'selected' : ''}>Platform-wise — the whole book (a plan not in the file is no longer live)</option>
        <option value="client" ${S.scope === 'client' ? 'selected' : ''}>Client-wise — only the clients in the file</option></select></div>`}
      <input type="file" id="spFile" accept=".xlsx,.xls,.xlsm,.csv" style="display:none" onchange="spPick(this${clientId ? ", '" + jsq(clientId) + "'" : ''})">
      <button class="btn primary" id="spChoose" onclick="document.getElementById('spFile').click()">⬆ Choose the file</button>
    </div>
    <div class="small-note">Reads: ${Object.values(SP_LAYOUTS).map(l=>esc(l.label)).join(' · ')}. Matched to clients on PAN, then client code, then name.</div>
    ${S.err ? `<div class="fx-note danger" id="spErr" style="margin-top:8px">${esc(S.err)}</div>` : ''}
    ${r ? `<div class="card" id="spPreview" style="margin-top:10px;padding:12px">
      <div style="font-size:13px"><b>${esc(r.label)}</b> · ${esc(S.file ? S.file.name : '')}${r.asOn ? ' · as on ' + esc(fmtDate(r.asOn)) : ''} — ${r.rows.length} plan(s),
        <b>${r.rows.filter(x=>x.clientId).length}</b> matched to a client${r.rows.some(x=>!x.clientId) ? ', <b style="color:var(--warn)">' + r.rows.filter(x=>!x.clientId).length + ' not</b>' : ''}.</div>
      <div class="table-wrap" style="max-height:260px;overflow:auto;margin-top:8px"><table><thead><tr><th>Investor</th><th>Client in BOSS</th><th>Scheme${r.kind === 'stp' ? ' → To scheme' : ''}</th><th>Folio</th><th style="text-align:right">Amount</th><th>Frequency</th><th>Start – End</th></tr></thead><tbody>
      ${r.rows.slice(0, 200).map(x=>`<tr class="${x.clientId ? '' : 'imp-absent'}"><td>${esc(x.investor)}${x.pan ? `<div class="small-note" style="margin:0">${esc(x.pan)}</div>` : ''}</td>
        <td>${x.clientId ? esc(((DB.clients || []).find(c=>c.id === x.clientId) || {}).cmsName || x.clientId) : `<span class="small-note" style="margin:0">${esc(x.matchNote)}</span>`}</td>
        <td>${esc(x.scheme)}${x.toScheme ? ' → ' + esc(x.toScheme) : ''}</td><td>${esc(x.folio || x.planNo || '')}</td><td style="text-align:right">${spMoney(x.amount)}</td>
        <td>${esc(x.frequency || '')}</td><td>${esc([x.startDate, x.endDate].filter(Boolean).map(fmtDate).join(' – '))}</td></tr>`).join('')}</tbody></table></div>
      <div class="row" style="gap:8px;justify-content:flex-end;margin-top:10px"><button class="btn" onclick="window._sp.read=null; spRedraw()">Cancel</button>
        <button class="btn primary" id="spImport" ${r.rows.some(x=>x.clientId) || !clientId ? '' : 'disabled'} onclick="spImport()">Save ${r.rows.length} plan(s)</button></div></div>` : ''}
    ${!r && S.done && !clientId ? `<div class="fx-note ok" id="spDone" style="margin-top:8px">${S.done.rows} ${SP_KIND_LABEL[S.done.kind]} plan(s) of ${esc(S.done.platform)} saved, ${S.done.matched} matched to a client.</div>` : ''}
  </div>`;
}
function spSectionHtml(){
  const S = window._sp; S.clientId = '';
  const list = spUploads().slice().sort((a, b)=>String(b.at).localeCompare(String(a.at)));
  return `<div class="card" id="spSection"><div class="section-title" style="margin-top:0">SWP and STP files</div>
    <div class="small-note" style="margin:0 0 10px">A client’s Systematic Withdrawal and Transfer Plans, from the platform’s own report. Shown on the client’s Portfolio tab and in the Review Report (sheet “SWP &amp; STP”). Kept apart from AUM and SIPs, so nothing is counted twice.</div>
    ${spCan() ? spBoxHtml('') : '<div class="small-note">You do not have permission to upload.</div>'}
    <div class="section-title">Uploads</div>
    <div class="table-wrap"><table id="spUploads"><thead><tr><th>When</th><th>Report</th><th>Platform</th><th>Upload</th><th>File</th><th style="text-align:right">Plans</th><th style="text-align:right">Matched</th><th></th></tr></thead><tbody>
    ${list.map(u=>{ const m = (u.rows || []).filter(r=>r.clientId).length;
      return `<tr data-sp="${esc(u.id)}"><td>${esc(fmtDate(u.at))}<div class="small-note" style="margin:0">${esc(teamName(u.by))}</div></td><td>${SP_KIND_LABEL[u.kind]}</td><td>${esc(u.platform)}</td>
        <td>${u.scope === 'client' ? 'Client-wise' : 'Platform-wise'}${u.asOn ? `<div class="small-note" style="margin:0">as on ${esc(fmtDate(u.asOn))}</div>` : ''}</td><td>${esc(u.file)}</td>
        <td style="text-align:right">${(u.rows || []).length}</td><td style="text-align:right">${m}${m < (u.rows || []).length ? ` <span class="badge warn" title="${esc((u.rows || []).filter(r=>!r.clientId).map(r=>r.investor + ': ' + r.matchNote).join('\n'))}">${(u.rows || []).length - m} not</span>` : ''}</td>
        <td style="white-space:nowrap">${spCan() ? `${m < (u.rows || []).length ? `<button class="btn sm ghost" onclick="spRematch('${jsq(u.id)}')">Match again</button>` : ''}
          <button class="btn sm ghost" style="color:var(--danger)" onclick="spRemove('${jsq(u.id)}')">Remove</button>` : ''}</td></tr>`; }).join('')
      || `<tr><td colspan="8" class="empty">No SWP or STP file uploaded yet.</td></tr>`}
    </tbody></table></div></div>`;
}
/* The client's Portfolio tab. */
function spClientCardHtml(clientId){
  const rows = spCurrentRows(clientId);
  const can = spCan();
  if(!rows.length && !can) return '';
  const tbl = kind => { const rs = rows.filter(r=>r.kind === kind); if(!rs.length) return '';
    return `<div class="section-title" style="font-size:12.5px">${SP_KIND_LABEL[kind]} — ${kind === 'swp' ? 'Systematic Withdrawal Plans' : 'Systematic Transfer Plans'} (${rs.length})</div>
    <div class="table-wrap"><table data-spkind="${kind}"><thead><tr><th>Platform</th><th>Scheme${kind === 'stp' ? ' → To scheme' : ''}</th><th>Folio</th><th style="text-align:right">Amount</th><th>Frequency</th><th>Start – End</th>${kind === 'swp' ? '<th style="text-align:right">Current value</th>' : ''}<th>As on</th></tr></thead><tbody>
    ${rs.map(r=>`<tr><td>${esc(r.platform)}</td><td>${esc(r.scheme)}${r.toScheme ? ' → ' + esc(r.toScheme) : ''}</td><td>${esc(r.folio || r.planNo || '')}${r.toFolio ? ' → ' + esc(r.toFolio) : ''}</td>
      <td style="text-align:right">${spMoney(r.amount)}</td><td>${esc(r.frequency || '')}${r.day ? ' · day ' + esc(r.day) : ''}</td><td>${esc([r.startDate, r.endDate].filter(Boolean).map(fmtDate).join(' – ') || (r.lastDate ? 'last ' + fmtDate(r.lastDate) : ''))}</td>
      ${kind === 'swp' ? `<td style="text-align:right">${spMoney(r.currentValue)}</td>` : ''}<td>${esc(r.asOn ? fmtDate(r.asOn) : '')}</td></tr>`).join('')}</tbody></table></div>`; };
  return `<div class="card prof-card" id="spClientCard"><div class="between" style="flex-wrap:wrap;gap:8px"><div class="section-title" style="margin-top:0">⇄ SWP and STP</div>
    ${can ? `<button class="btn sm" id="spClientBtn" onclick="spOpenClient('${jsq(clientId)}')">⬆ Upload SWP / STP</button>` : ''}</div>
    ${rows.length ? tbl('swp') + tbl('stp') : '<div class="small-note" style="margin:0">No SWP or STP on file for this client.</div>'}</div>`;
}
function spOpenClient(clientId){
  if(!spCan()){ alert('You do not have permission to upload.'); return; }
  const S = window._sp; S.clientId = clientId; S.read = null; S.err = ''; S.scope = 'client'; S.done = null;
  openModal('Upload SWP / STP — ' + esc(((DB.clients || []).find(c=>c.id === clientId) || {}).cmsName || ''), spBoxHtml(clientId) +
    '<div class="small-note">Only this client’s rows are saved; other clients in the file are left out.</div>', `<button class="btn" onclick="closeModal()">Close</button>`, {wide: true});
}
/* For the Review Report: the client's current plans, as rows the sheet writes. */
function spForReview(clientId){ return spCurrentRows(clientId); }
