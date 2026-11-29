/* =====================================================================
   RIA AI — DATA ANALYSIS, inside the RIA AI panel (the ✦ RIA AI button).

   Ask a question in plain words (English or Hinglish) about BOSS data you
   can see, files you upload (Excel, CSV, PDF, Word, text, JSON) or approved
   external sources, and get the answer with KPIs, charts, tables,
   findings, suggested next steps, how every figure was calculated and
   which data it came from. The analysis itself runs on this server, in
   RIA's Python engine (ria/); ria-bridge.js decides what data a question
   may read — the same records this person's own screens show.

   The panel's tabs: Chat (the assistant, in index.html) · Analyse ·
   Datasets (uploads and their versions) · History (every analysis,
   reopenable) · Models (forecast models and their accuracy) · Sources
   (approved external data) · Log (administrators). On the analysis tabs
   the panel widens so charts and tables have room. There is no separate
   page: everything is reached from the RIA AI button.
   ===================================================================== */

const RIA_EXAMPLES = [
  'Show business performance for the last 6 months',
  'Which partners generated the highest revenue?',
  'Top 10 RMs by business this year',
  'Identify declining trends and their possible reasons',
  'Predict next quarter’s expected business',
  'Analyse customer sentiment from feedback',
  'Are there any unusual transactions?',
  'Compare equity vs debt business',
];
const RIA_KIND = {upload: 'Uploaded file', internal: 'BOSS data (your access)', external: 'External source'};
const RIA_TAG = {risk: 'Risk', watch: 'Check', opportunity: 'Opportunity', driver: 'Driver', fact: 'Fact', strength: 'Strength', learning: 'Learning'};

function riaState(){
  return window._ria || (window._ria = {tab: 'ask', q: '', sel: [], useBoss: true, status: null, ds: null, runs: null, models: null,
    sources: null, presets: [], audit: null, result: null, busy: false, err: '', upload: null, detail: null, explain: null, booted: false});
}
function riaEsc(s){ return typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function riaHeaders(extra){ return Object.assign({}, typeof apiHeaders === 'function' ? apiHeaders() : {}, extra || {}); }
async function riaApi(method, url, body){
  const opt = {method, headers: riaHeaders(body !== undefined ? {'Content-Type': 'application/json'} : {})};
  if(body !== undefined) opt.body = JSON.stringify(body);
  const res = await fetch(url, opt);
  let j = null;
  try{ j = await res.json(); }catch(e){ j = {}; }
  if(!res.ok) throw new Error(j.error || j.message || ('The server answered ' + res.status + '.'));
  return j;
}
function riaToast(msg){ if(typeof toast === 'function') toast(msg); }
function riaWhen(s){
  if(!s) return '';
  const d = new Date(s);
  if(isNaN(d)) return String(s);
  return d.toLocaleString('en-IN', {day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'});
}

/* ---------- in the RIA AI panel ---------- */
const RIA_PANEL_TABS = [['ask', '📊 Analyse'], ['datasets', 'Datasets'], ['history', 'History'], ['models', 'Models'], ['sources', 'Sources'], ['log', 'Log']];
function riaPanelTabs(){
  const admin = !!(riaState().status || {}).admin;
  return RIA_PANEL_TABS.filter(([k])=>k !== 'log' || admin);
}
/* The analysis part of the panel; aiDrawPanel() puts it in and calls riaBoot(). */
function riaPanelHtml(){ return `<div id="riaRoot" class="ria in-panel">${riaHtml()}</div>`; }
/* From the chat: run a question as an analysis, with charts. */
function riaAskInPanel(q){
  const S = riaState();
  S.tab = 'ask';
  if(typeof ai === 'object'){ ai.mode = 'analysis'; ai.open = true; }
  if(typeof aiDrawPanel === 'function') aiDrawPanel();
  if(q) riaAsk(q);
}
function riaBoot(){
  const S = riaState(), root = document.getElementById('riaRoot');
  if(!root) return;
  if(!root.dataset.wired){ root.dataset.wired = '1'; riaWire(root); }
  if(!S.booted){
    S.booted = true;
    // The panel's tabs depend on it (Log is for administrators), so the whole panel is redrawn.
    const redraw = ()=>{ if(typeof aiDrawPanel === 'function') aiDrawPanel(); else riaDraw(); };
    riaApi('GET', '/api/ria/status').then(s=>{ S.status = s; redraw(); }).catch(e=>{ S.status = {state: 'failed', error: e.message}; redraw(); });
    riaLoadDatasets();
  }
  riaAfter();
}
function riaDraw(){
  const root = document.getElementById('riaRoot');
  if(!root) return;
  // The panel's tab row names the tab: when it is behind, the whole panel is redrawn.
  const on = document.querySelector('.ai-tabs button.on');
  if(on && on.dataset.tab !== riaState().tab && typeof aiDrawPanel === 'function'){ aiDrawPanel(); return; }
  const keepFocus = document.activeElement && document.activeElement.id === 'riaQ';
  const caret = keepFocus ? document.activeElement.selectionStart : 0;
  root.innerHTML = riaHtml();
  if(keepFocus){ const q = document.getElementById('riaQ'); if(q){ q.focus(); try{ q.setSelectionRange(caret, caret); }catch(e){} } }
  riaAfter();
}
function riaHtml(){
  const S = riaState(), st = S.status || {};
  const admin = !!st.admin;
  const svc = st.state === 'failed' || st.state === 'off'
    ? `<div class="ria-alert warn"><b>The analysis engine is not running.</b> ${riaEsc(st.error || '')}${admin ? ' — the server needs Python with the packages in ria/requirements.txt (the deploy script installs them).' : ' Ask an administrator.'}</div>` : '';
  return `${svc}<div class="ria-body">${({ask: riaAskHtml, datasets: riaDatasetsHtml, history: riaHistoryHtml, models: riaModelsHtml, sources: riaSourcesHtml, log: riaLogHtml}[S.tab] || riaAskHtml)()}</div>`;
}
function riaTab(k){
  const S = riaState();
  S.tab = k;
  if(typeof ai === 'object') ai.mode = 'analysis';
  if(k === 'history') riaLoadRuns();
  if(k === 'models') riaLoadModels();
  if(k === 'sources') riaLoadSources();
  if(k === 'log') riaLoadAudit();
  if(k === 'datasets') riaLoadDatasets();
  if(typeof aiDrawPanel === 'function') aiDrawPanel(); else riaDraw();
}

/* ---------- Ask ---------- */
function riaAskHtml(){
  const S = riaState();
  const ds = (S.ds || []);
  const chosen = ds.filter(d=>S.sel.includes(d.id));
  const up = S.upload;
  return `
    <div class="ria-ask card">
      <label class="ria-label" for="riaQ">Your question</label>
      <div class="ria-qrow">
        <textarea id="riaQ" rows="2" placeholder="e.g. Which partners generated the highest revenue in the last 6 months?" oninput="riaState().q=this.value"
          onkeydown="if(event.key==='Enter' && !event.shiftKey){event.preventDefault();riaAsk();}">${riaEsc(S.q)}</textarea>
        <button class="ria-btn primary" onclick="riaAsk()" ${S.busy ? 'disabled' : ''}>${S.busy ? '<span class="ria-spin"></span>Analysing…' : 'Analyse'}</button>
      </div>
      <div class="ria-scope">
        <span class="ria-scope-l">Data:</span>
        <label class="ria-check"><input type="checkbox" ${S.useBoss ? 'checked' : ''} onchange="riaState().useBoss=this.checked;riaDraw()"> BOSS data I can see</label>
        ${chosen.map(d=>`<span class="ria-chip on">📄 ${riaEsc(d.name)} <button title="Stop using this file" onclick="riaToggleSel('${d.id}')">✕</button></span>`).join('')}
        ${ds.filter(d=>!S.sel.includes(d.id)).length ? `<select onchange="if(this.value){riaToggleSel(this.value);}" aria-label="Add an uploaded dataset"><option value="">+ Use an uploaded dataset…</option>${ds.filter(d=>!S.sel.includes(d.id)).map(d=>`<option value="${d.id}">${riaEsc(d.name)}</option>`).join('')}</select>` : ''}
        <label class="ria-btn sm">⬆ Upload a file<input type="file" hidden accept=".csv,.tsv,.xlsx,.xlsm,.xls,.pdf,.docx,.txt,.md,.json" onchange="riaUpload(this.files[0]);this.value=''"></label>
      </div>
      ${up ? `<div class="ria-upload">${up.error ? `<span class="ria-err">${riaEsc(up.error)}</span>` : up.done ? `✓ ${riaEsc(up.name)} read` : `Uploading ${riaEsc(up.name)}… <span class="ria-bar"><i style="width:${Math.round((up.pct || 0) * 100)}%"></i></span>`}</div>` : ''}
      ${up && up.result ? riaIngestSummary(up.result) : ''}
      <div class="ria-engine">${(S.status || {}).state === 'ready' ? '<span class="ria-dot ok"></span>Analysis engine ready' : (S.status || {}).state ? '<span class="ria-dot"></span>Analysis engine ' + riaEsc(S.status.state) : ''}
        · every figure is calculated from the data shown under “Data used” — nothing is invented.</div>
      <div class="ria-examples">${RIA_EXAMPLES.map(e=>`<button class="ria-chip" onclick="riaAsk(${riaEsc(JSON.stringify(e))})">${riaEsc(e)}</button>`).join('')}</div>
    </div>
    ${S.err ? `<div class="ria-alert danger">${riaEsc(S.err)}</div>` : ''}
    ${S.busy && !S.result ? `<div class="card ria-wait"><span class="ria-spin"></span> Reading the data and running the analysis…</div>` : ''}
    ${S.result ? riaResultHtml(S.result) : (!S.busy ? `<div class="ria-empty card"><b>How it works</b><ol>
      <li>Ask a question — no SQL, plain words. Hinglish works too (“pichle 3 mahine ka business partner-wise dikhao”).</li>
      <li>RIA picks the data that fits: your BOSS records (only what you can already see) or a file you upload.</li>
      <li>You get the answer with KPIs, charts, tables, findings and next steps — and exactly how each figure was calculated.</li>
      <li>Download the report, or ask a follow-up. Uploads are kept with their versions so later files are compared with history.</li></ol></div>` : '')}`;
}
function riaToggleSel(id){
  const S = riaState();
  S.sel = S.sel.includes(id) ? S.sel.filter(x=>x !== id) : S.sel.concat([id]);
  riaDraw();
}
async function riaAsk(q){
  const S = riaState();
  if(q !== undefined){ S.q = q; }
  const question = String(S.q || '').trim();
  if(!question){ const el = document.getElementById('riaQ'); if(el) el.focus(); return; }
  if(S.busy) return;
  S.busy = true; S.err = ''; S.explain = null; S.tab = 'ask';
  riaDraw();
  try{
    S.result = await riaApi('POST', '/api/ria/analyze', {question, datasets: S.sel, internal: S.useBoss});
    S.runs = null;
  }catch(e){ S.err = e.message; }
  S.busy = false;
  riaDraw();
  const r = document.querySelector('.ria-result');
  if(r && r.scrollIntoView) r.scrollIntoView({behavior: 'smooth', block: 'start'});
}

/* ---------- upload ---------- */
function riaUpload(file, datasetId){
  if(!file) return;
  const S = riaState();
  if(file.size > 100 * 1024 * 1024){ S.upload = {name: file.name, error: 'The file is larger than 100 MB.'}; riaDraw(); return; }
  S.upload = {name: file.name, pct: 0};
  riaDraw();
  const x = new XMLHttpRequest();
  x.open('POST', '/api/ria/datasets');
  const h = riaHeaders({'Content-Type': 'application/octet-stream', 'X-RIA-Filename': encodeURIComponent(file.name), 'X-RIA-Mime': file.type || ''});
  if(datasetId) h['X-RIA-Dataset'] = datasetId;
  Object.keys(h).forEach(k=>x.setRequestHeader(k, h[k]));
  x.upload.onprogress = (e)=>{ if(e.lengthComputable){ S.upload.pct = e.loaded / e.total; const b = document.querySelector('.ria-bar i'); if(b) b.style.width = Math.round(S.upload.pct * 100) + '%'; } };
  x.onload = ()=>{
    let j = {};
    try{ j = JSON.parse(x.responseText); }catch(e){}
    if(x.status !== 200){ S.upload = {name: file.name, error: j.error || ('The upload failed (' + x.status + ').')}; riaDraw(); return; }
    S.upload = {name: file.name, done: true, result: j};
    if(j.dataset && !S.sel.includes(j.dataset.id)) S.sel = S.sel.concat([j.dataset.id]);
    if(datasetId && S.detail) riaOpenDataset(datasetId);
    riaLoadDatasets();
  };
  x.onerror = ()=>{ S.upload = {name: file.name, error: 'The upload did not reach the server.'}; riaDraw(); };
  x.send(file);
}
function riaIngestSummary(r){
  const t = (r.tables || [])[0];
  const parts = [];
  if(r.unchanged) parts.push('This file is identical to the latest version already kept — nothing new was stored.');
  else if(r.dataset && r.dataset.latest > 1) parts.push(`Kept as version ${r.dataset.latest} of “${riaEsc(r.dataset.name)}”.`);
  else if(r.dataset) parts.push(`Kept as “${riaEsc(r.dataset.name)}”.`);
  (r.tables || []).forEach(tb=>{
    const c = tb.cleaning || {};
    const fixes = [c.duplicates_removed ? c.duplicates_removed + ' duplicate rows removed' : '', c.dropped_empty_rows ? c.dropped_empty_rows + ' empty rows dropped' : '',
      Object.keys(c.unparsed || {}).length ? Object.entries(c.unparsed).map(([k, v])=>v + ' unreadable value(s) in ' + k).join(', ') : ''].filter(Boolean);
    parts.push(`<b>${riaEsc(tb.title)}</b>: ${tb.rows} rows × ${tb.cols} columns — ${Object.entries(tb.types || {}).slice(0, 10).map(([k, v])=>`${riaEsc(k)} <span class="ria-type">${riaEsc(v)}</span>`).join(', ')}${fixes.length ? '. Cleaning: ' + riaEsc(fixes.join('; ')) : ''}.`);
  });
  if(r.words) parts.push(`${r.words} words of text read.`);
  (r.notes || []).forEach(n=>parts.push(riaEsc(n)));
  const ch = r.changes;
  return `<div class="ria-ingest">${parts.map(p=>`<div>${p}</div>`).join('')}
    ${ch && ch.insights && ch.insights.length ? `<div class="ria-ingest-ch"><b>Compared with the previous version:</b><ul>${ch.insights.map(i=>`<li>${riaEsc(i.text)}</li>`).join('')}</ul></div>` : ''}
    ${t ? `<div class="ria-ingest-ask">Try: ${['Analyse this file and generate a report', 'Show the trend over time', 'Are there unusual values or data problems?'].map(e=>`<button class="ria-chip" onclick="riaAsk(${riaEsc(JSON.stringify(e))})">${e}</button>`).join(' ')}</div>` : r.words ? `<div class="ria-ingest-ask"><button class="ria-chip" onclick="riaAsk('Summarise this document and its sentiment')">Summarise this document and its sentiment</button></div>` : ''}</div>`;
}

/* ---------- the result ---------- */
function riaResultHtml(r){
  const S = riaState();
  const res = r.resolved || {};
  const chips = [r.table && ['Data', r.table], res.measure && ['Figure', res.measure], res.dim && ['Grouped by', res.dim], res.date && ['Date', res.date]].filter(Boolean);
  let chartN = 0, tableN = 0;
  const blocks = (r.blocks || []).map(b=>{
    if(b.type === 'heading') return `<h3 class="ria-h">${riaEsc(b.text)}</h3>`;
    if(b.type === 'kpis') return riaKpisHtml(b);
    if(b.type === 'chart') return riaChartCard(b.chart, r.id + '-c' + (chartN++));
    if(b.type === 'table') return riaTableHtml(b, tableN++, r.id);
    return '';
  }).join('');
  const sources = r.sources || [];
  return `<section class="ria-result">
    <div class="card ria-answer ${r.insufficient && r.insufficient.length && !(r.blocks || []).some(b=>b.type === 'chart') ? 'insufficient' : ''}">
      <div class="ria-answer-q">${riaEsc(r.question)}</div>
      <div class="ria-answer-a">${riaEsc(r.answer || 'No answer could be computed.')}</div>
      ${chips.length ? `<div class="ria-resolved">${chips.map(([k, v])=>`<span><i>${k}</i> ${riaEsc(v)}</span>`).join('')}</div>` : ''}
      <div class="ria-actions">
        <a class="ria-btn sm" href="/api/ria/runs/${encodeURIComponent(r.id)}/report.html" target="_blank" rel="noopener" onclick="return riaDownload(event, this.href)">⬇ Report (HTML / print to PDF)</a>
        ${(r.blocks || []).some(b=>b.type === 'table') ? `<a class="ria-btn sm" href="/api/ria/runs/${encodeURIComponent(r.id)}/tables.csv" onclick="return riaDownload(event, this.href)">⬇ Tables (CSV)</a>` : ''}
        ${typeof aiAvailable === 'function' && aiAvailable() ? `<button class="ria-btn sm" onclick="riaExplain('${riaEsc(r.id)}')" ${S.explain && S.explain.busy ? 'disabled' : ''}>✨ Explain with AI</button>` : ''}
      </div>
    </div>
    ${S.explain && S.explain.run === r.id ? riaExplainHtml(S.explain) : (r.interpretation ? riaExplainHtml({text: r.interpretation}) : '')}
    ${blocks}
    ${(r.insights || []).length ? `<div class="card ria-sec"><h3>Findings</h3><ul class="ria-findings">${r.insights.map(i=>`<li><span class="ria-tag k-${riaEsc(i.kind)}">${riaEsc(RIA_TAG[i.kind] || i.kind)}</span>${riaEsc(i.text)}</li>`).join('')}</ul></div>` : ''}
    ${(r.recommendations || []).length ? `<div class="card ria-sec"><h3>Suggested next steps</h3><p class="ria-note">Derived by rule from the findings above — review them before acting.</p><ul>${r.recommendations.map(x=>`<li>${riaEsc(x)}</li>`).join('')}</ul></div>` : ''}
    ${(r.warnings || []).length ? `<div class="card ria-sec ria-limits"><h3>Limits of this answer</h3><ul>${r.warnings.map(w=>`<li>${riaEsc(w)}</li>`).join('')}</ul></div>` : ''}
    <div class="ria-two">
      ${(r.calculations || []).length ? `<details class="card ria-sec"><summary>How the figures were calculated</summary><ul>${r.calculations.map(c=>`<li>${riaEsc(c)}</li>`).join('')}</ul></details>` : ''}
      ${sources.length ? `<details class="card ria-sec" open><summary>Data used</summary><ul class="ria-sources">${sources.map(s=>`<li><span class="ria-src k-${riaEsc(s.kind)}">${riaEsc(s.kindLabel || RIA_KIND[s.kind] || s.kind)}</span> <b>${riaEsc(s.name)}</b>
        ${s.rows !== undefined && s.rows !== null ? ` · ${s.rows} rows` : ''}${s.version ? ' · ' + riaEsc(s.version) : ''}${s.filename ? ' · ' + riaEsc(s.filename) : ''}
        ${s.retrievedAt ? ` · ${s.kind === 'external' ? 'retrieved' : s.kind === 'upload' ? 'uploaded' : 'read'} ${riaEsc(riaWhen(s.retrievedAt))}` : ''}${s.url ? ` · <a href="${riaEsc(s.url)}" target="_blank" rel="noopener noreferrer">source</a>` : ''}${s.cleaning ? ' · ' + riaEsc(s.cleaning) : ''}${s.note ? `<div class="ria-note">${riaEsc(s.note)}</div>` : ''}</li>`).join('')}</ul></details>` : ''}
    </div>
    ${(r.followups || []).length ? `<div class="ria-follow"><span>Ask next:</span>${r.followups.map(f=>`<button class="ria-chip" onclick="riaAsk(${riaEsc(JSON.stringify(f))})">${riaEsc(f)}</button>`).join('')}</div>` : ''}
    <div class="ria-foot">Run ${riaEsc(r.id)} · ${riaEsc(riaWhen(r.created))} · ${r.ms || 0} ms</div>
  </section>`;
}
function riaKpisHtml(b){
  return `${b.title ? `<h3 class="ria-h">${riaEsc(b.title)}</h3>` : ''}<div class="ria-kpis">${(b.items || []).map(i=>{
    const d = typeof i.delta === 'number' ? i.delta : null;
    return `<div class="ria-kpi"><span>${riaEsc(i.label)}</span><b class="${d === null ? '' : d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d !== null && d !== 0 ? (d > 0 ? '▲ ' : '▼ ') : ''}${riaEsc(i.value)}</b></div>`;
  }).join('')}</div>`;
}
function riaTableHtml(b, n, rid){
  const rows = b.rows || [];
  const max = 60;
  const num = (v)=>typeof v === 'number' || /^[-+₹▲▼]?[\d,.]+\s?(%|L|Cr)?$|^[-+]?₹/.test(String(v || '').trim());
  return `<div class="card ria-tablecard"><div class="ria-tablehead"><h4>${riaEsc(b.title || 'Table')}</h4>
      <a class="ria-btn sm ghost" href="/api/ria/runs/${encodeURIComponent(rid)}/tables.csv?block=${n}" onclick="return riaDownload(event, this.href)" title="Download this table as CSV">CSV</a></div>
    <div class="ria-tablewrap"><table class="ria-table"><thead><tr>${(b.columns || []).map(c=>`<th>${riaEsc(c)}</th>`).join('')}</tr></thead>
    <tbody>${rows.slice(0, max).map(r=>`<tr>${r.map(v=>`<td class="${num(v) ? 'n' : ''}">${riaEsc(v === null ? '—' : v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    ${rows.length > max ? `<div class="ria-note">Showing ${max} of ${rows.length} rows — the CSV has them all.</div>` : ''}${b.note ? `<div class="ria-note">${riaEsc(b.note)}</div>` : ''}</div>`;
}
/* Downloads carry the session cookie; an API key (where one is set) needs a fetch. */
function riaDownload(ev, href){
  if(!window.CRM_API_KEY) return true;
  ev.preventDefault();
  fetch(href, {headers: riaHeaders()}).then(r=>{
    if(!r.ok) throw new Error('The download failed.');
    const name = ((r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/) || [])[1] || 'ria-download';
    return r.blob().then(b=>{ const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href), 4000); });
  }).catch(e=>riaToast(e.message));
  return false;
}
async function riaExplain(rid){
  const S = riaState();
  S.explain = {run: rid, busy: true};
  riaDraw();
  try{
    const st = typeof aiRefreshStatus === 'function' ? await aiRefreshStatus(true) : {connectors: []};
    const conn = (st.connectors || []).find(c=>c.usable);
    if(!conn) throw new Error(typeof aiBlockedReason === 'function' ? aiBlockedReason() : 'No AI connector is available.');
    const j = await riaApi('POST', '/api/ria/runs/' + encodeURIComponent(rid) + '/explain', {connector: conn.id});
    S.explain = {run: rid, text: j.text, connector: j.connector};
  }catch(e){ S.explain = {run: rid, error: e.message}; }
  riaDraw();
}
function riaExplainHtml(x){
  if(x.busy) return `<div class="card ria-ai"><span class="ria-spin"></span> The AI model is reading the computed results…</div>`;
  if(x.error) return `<div class="ria-alert warn">${riaEsc(x.error)}</div>`;
  return `<div class="card ria-ai"><div class="ria-ai-label">AI interpretation — written by an AI model from the computed results above. It is an interpretation, not source data; check it against the figures.</div>
    <div class="ria-ai-text">${riaEsc(x.text || '')}</div></div>`;
}

/* ---------- charts (SVG; hover for values; a table view for every chart) ---------- */
function riaFmt(v, unit){
  if(v === null || v === undefined || isNaN(v)) return '—';
  const a = Math.abs(v), s = v < 0 ? '-' : '';
  if(unit === 'money'){
    if(a >= 1e7) return s + '₹' + (a / 1e7).toFixed(2) + ' Cr';
    if(a >= 1e5) return s + '₹' + (a / 1e5).toFixed(2) + ' L';
    return s + '₹' + Math.round(a).toLocaleString('en-IN');
  }
  if(a >= 1e7) return s + (a / 1e7).toFixed(2) + ' Cr';
  if(a >= 1e5) return s + (a / 1e5).toFixed(2) + ' L';
  if(a >= 100) return s + Math.round(a).toLocaleString('en-IN');
  return s + (Math.round(a * 100) / 100).toLocaleString('en-IN');
}
function riaNice(lo, hi){
  if(hi === lo){ hi = lo + 1; }
  const span = hi - lo, step0 = Math.pow(10, Math.floor(Math.log10(span / 4))), err = span / 4 / step0;
  const step = step0 * (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1);
  return {lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step, step};
}
const RIA_CHARTS = {};
function riaChartCard(c, id){
  RIA_CHARTS[id] = c;
  const legend = (c.series || []).filter(s=>!s.band && !s.points).length > 1 || c.kind === 'donut';
  return `<div class="card ria-chart" data-chart="${riaEsc(id)}">
    <div class="ria-chart-head"><h4>${riaEsc(c.title || '')}</h4>
      <button class="ria-btn sm ghost" onclick="riaChartTable('${riaEsc(id)}', this)">Table view</button></div>
    <div class="ria-chart-body">${riaSvg(c)}</div>
    ${legend ? riaLegend(c) : ''}
    ${c.note && !['horizontal', 'stacked', 'sentiment'].includes(c.note) ? `<div class="ria-note">${riaEsc(c.note)}</div>` : ''}
    <div class="ria-tip" hidden></div></div>`;
}
function riaColor(i, c, name){
  if(c && c.note === 'sentiment'){ return {Positive: 'var(--ria-pos)', Neutral: 'var(--ria-neu)', Negative: 'var(--ria-neg)'}[name] || 'var(--ria-s1)'; }
  return 'var(--ria-s' + ((i % 8) + 1) + ')';
}
function riaLegend(c){
  if(c.kind === 'donut'){
    const vals = (c.series[0] || {}).data || [], tot = vals.reduce((a, b)=>a + (b || 0), 0) || 1;
    return `<div class="ria-legend">${(c.x || []).map((k, i)=>`<span><i style="background:${riaColor(i, c, k)}"></i>${riaEsc(k)} · ${riaFmt(vals[i], c.unit)} (${Math.round((vals[i] || 0) / tot * 100)}%)</span>`).join('')}</div>`;
  }
  return `<div class="ria-legend">${(c.series || []).map((s, i)=>s.band === 'high' ? '' : `<span><i class="${s.dashed ? 'dash' : ''}${s.band ? ' band' : ''}${s.points ? ' pt' : ''}" style="background:${s.points ? 'var(--ria-neg)' : s.band ? riaColor(1, c) : riaColor(riaSeriesIndex(c, i), c, s.name)}"></i>${riaEsc(s.band ? '80% likely range' : s.name)}</span>`).join('')}</div>`;
}
function riaSeriesIndex(c, i){
  // A forecast's range takes the forecast's colour; the rest keep their own order.
  return i;
}
function riaSvg(c){
  const W = 720, H = c.kind === 'donut' ? 240 : (c.note === 'horizontal' ? Math.max(180, 28 * (c.x || []).length + 40) : 280);
  const series = c.series || [];
  if(c.kind === 'donut'){
    const vals = ((series[0] || {}).data || []).map(v=>Math.max(0, v || 0)), tot = vals.reduce((a, b)=>a + b, 0);
    if(!tot) return '<div class="ria-note">Nothing to draw.</div>';
    const cx = 120, cy = H / 2, r = 100, r2 = 62;
    let a0 = -Math.PI / 2, out = '';
    vals.forEach((v, i)=>{
      if(!v) return;
      let a1 = a0 + 2 * Math.PI * v / tot;
      if(v === tot) a1 -= 0.0001;
      const lg = a1 - a0 > Math.PI ? 1 : 0, p = (a, rr)=>(cx + rr * Math.cos(a)).toFixed(1) + ',' + (cy + rr * Math.sin(a)).toFixed(1);
      out += `<path class="ria-hit" d="M${p(a0, r)} A${r},${r} 0 ${lg} 1 ${p(a1, r)} L${p(a1, r2)} A${r2},${r2} 0 ${lg} 0 ${p(a0, r2)}Z" fill="${riaColor(i, c, c.x[i])}"
        stroke="var(--card)" stroke-width="2" data-tip="${riaEsc(c.x[i] + ': ' + riaFmt(v, c.unit) + ' (' + Math.round(v / tot * 100) + '%)')}"/>`;
      a0 = a1;
    });
    out += `<text x="${cx}" y="${cy - 4}" text-anchor="middle" class="ria-donut-n">${riaFmt(tot, c.unit)}</text><text x="${cx}" y="${cy + 16}" text-anchor="middle" class="ria-ax">total</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" class="ria-svg" role="img" aria-label="${riaEsc(c.title)}">${out}</svg>`;
  }
  if(c.kind === 'scatter'){
    const pts = ((series[0] || {}).points || []);
    if(!pts.length) return '';
    const xs = pts.map(p=>p[0]), ys = pts.map(p=>p[1]);
    const nx = riaNice(Math.min(...xs), Math.max(...xs)), ny = riaNice(Math.min(...ys), Math.max(...ys));
    const L = 70, R = 16, T = 12, B = 44;
    const sx = v=>L + (v - nx.lo) / (nx.hi - nx.lo) * (W - L - R), sy = v=>T + (ny.hi - v) / (ny.hi - ny.lo) * (H - T - B);
    let g = '';
    for(let v = ny.lo; v <= ny.hi + 1e-9; v += ny.step) g += `<line x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}" class="ria-grid"/><text x="${L - 8}" y="${sy(v) + 4}" text-anchor="end" class="ria-ax">${riaFmt(v)}</text>`;
    for(let v = nx.lo; v <= nx.hi + 1e-9; v += nx.step) g += `<text x="${sx(v)}" y="${H - B + 18}" text-anchor="middle" class="ria-ax">${riaFmt(v)}</text>`;
    const dots = pts.map(p=>`<circle class="ria-hit" cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" r="4" fill="var(--ria-s1)" fill-opacity=".65" stroke="var(--card)" stroke-width="1"
      data-tip="${riaEsc((c.xLabel || 'x') + ' ' + riaFmt(p[0]) + ' · ' + (c.yLabel || 'y') + ' ' + riaFmt(p[1]))}"/>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="ria-svg" role="img" aria-label="${riaEsc(c.title)}">${g}${dots}
      <text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle" class="ria-ax b">${riaEsc(c.xLabel || '')}</text>
      <text x="14" y="${(T + H - B) / 2}" transform="rotate(-90 14 ${(T + H - B) / 2})" text-anchor="middle" class="ria-ax b">${riaEsc(c.yLabel || '')}</text></svg>`;
  }
  const x = c.x || [];
  const stacked = c.note === 'stacked';
  let vals = [];
  if(stacked) x.forEach((_, i)=>{ let p = 0, n = 0; series.forEach(s=>{ const v = (s.data || [])[i] || 0; if(v > 0) p += v; else n += v; }); vals.push(p, n); });
  else series.forEach(s=>(s.data || []).forEach(v=>{ if(v !== null && v !== undefined) vals.push(v); }));
  if(!vals.length || !x.length) return '<div class="ria-note">Nothing to draw.</div>';
  const ny = riaNice(Math.min(0, ...vals), Math.max(0, ...vals));
  if(c.kind === 'bar' && c.note === 'horizontal'){
    const L = 170, R = 70, T = 8, B = 24, n = x.length, bh = (H - T - B) / n;
    const sx = v=>L + (v - ny.lo) / (ny.hi - ny.lo) * (W - L - R);
    let g = '';
    for(let v = ny.lo; v <= ny.hi + 1e-9; v += ny.step) g += `<line x1="${sx(v)}" x2="${sx(v)}" y1="${T}" y2="${H - B}" class="ria-grid"/><text x="${sx(v)}" y="${H - 6}" text-anchor="middle" class="ria-ax">${riaFmt(v, c.unit)}</text>`;
    const s = series[0] || {data: []};
    const bars = x.map((k, i)=>{
      const v = (s.data || [])[i] || 0, x0 = Math.min(sx(0), sx(v)), w = Math.max(1, Math.abs(sx(v) - sx(0))), y = T + i * bh + bh * 0.18;
      return `<text x="${L - 8}" y="${y + bh * 0.42}" text-anchor="end" class="ria-ax lab">${riaEsc(String(k).slice(0, 26))}</text>
        <rect class="ria-hit" x="${x0}" y="${y}" width="${w}" height="${bh * 0.64}" rx="3" fill="${v < 0 ? 'var(--ria-neg)' : 'var(--ria-s1)'}" data-tip="${riaEsc(k + ': ' + riaFmt(v, c.unit))}"/>
        <text x="${(v < 0 ? x0 - 6 : x0 + w + 6)}" y="${y + bh * 0.42}" text-anchor="${v < 0 ? 'end' : 'start'}" class="ria-ax val">${riaFmt(v, c.unit)}</text>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="ria-svg" role="img" aria-label="${riaEsc(c.title)}">${g}<line x1="${sx(0)}" x2="${sx(0)}" y1="${T}" y2="${H - B}" class="ria-base"/>${bars}</svg>`;
  }
  const L = 74, R = 16, T = 12, B = x.length > 8 ? 64 : 40, n = x.length;
  const sy = v=>T + (ny.hi - v) / (ny.hi - ny.lo) * (H - T - B);
  let g = '';
  for(let v = ny.lo; v <= ny.hi + 1e-9; v += ny.step) g += `<line x1="${L}" x2="${W - R}" y1="${sy(v).toFixed(1)}" y2="${sy(v).toFixed(1)}" class="ria-grid"/><text x="${L - 8}" y="${(sy(v) + 4).toFixed(1)}" text-anchor="end" class="ria-ax">${riaFmt(v, c.unit)}</text>`;
  const every = Math.max(1, Math.ceil(n / 12));
  let body = '', labels = '';
  if(c.kind === 'bar'){
    const bw = (W - L - R) / n, k = stacked ? 1 : Math.max(1, series.length), inner = bw * 0.72;
    x.forEach((lab, i)=>{
      let pos = 0, neg = 0;
      series.forEach((s, si)=>{
        const v = (s.data || [])[i];
        if(v === null || v === undefined) return;
        let x0, y0, h;
        if(stacked){ const base = v >= 0 ? pos : neg; x0 = L + i * bw + (bw - inner) / 2; y0 = sy(v >= 0 ? base + v : base); h = Math.abs(sy(base + v) - sy(base)); if(v >= 0) pos += v; else neg += v; }
        else { x0 = L + i * bw + (bw - inner) / 2 + si * inner / k; y0 = sy(Math.max(v, 0)); h = Math.abs(sy(v) - sy(0)); }
        body += `<rect class="ria-hit" x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${Math.max(1, inner / k - 2).toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="3"
          fill="${riaColor(si, c, s.name)}" data-tip="${riaEsc(lab + ' · ' + (series.length > 1 ? s.name + ': ' : '') + riaFmt(v, c.unit))}"/>`;
      });
      if(i % every === 0) labels += `<text x="${(L + (i + 0.5) * bw).toFixed(1)}" y="${H - B + 16}" text-anchor="${n > 8 ? 'end' : 'middle'}" class="ria-ax" ${n > 8 ? `transform="rotate(-35 ${(L + (i + 0.5) * bw).toFixed(1)} ${H - B + 16})"` : ''}>${riaEsc(String(lab).slice(0, 18))}</text>`;
    });
  } else {
    const sx = i=>L + (n === 1 ? 0.5 : i / (n - 1)) * (W - L - R);
    const lo = series.find(s=>s.band === 'low'), hi = series.find(s=>s.band === 'high');
    if(lo && hi){
      const pts = [];
      (hi.data || []).forEach((v, i)=>{ if(v !== null && v !== undefined) pts.push(sx(i).toFixed(1) + ',' + sy(v).toFixed(1)); });
      for(let i = (lo.data || []).length - 1; i >= 0; i--){ const v = lo.data[i]; if(v !== null && v !== undefined) pts.push(sx(i).toFixed(1) + ',' + sy(v).toFixed(1)); }
      if(pts.length > 2) body += `<polygon points="${pts.join(' ')}" fill="var(--ria-s2)" fill-opacity=".14"/>`;
    }
    series.forEach((s, si)=>{
      if(s.band) return;
      if(s.points){
        (s.data || []).forEach((v, i)=>{ if(v !== null && v !== undefined) body += `<circle cx="${sx(i).toFixed(1)}" cy="${sy(v).toFixed(1)}" r="6" fill="var(--ria-neg)" stroke="var(--card)" stroke-width="2"/>`; });
        return;
      }
      let d = '', pen = false;
      (s.data || []).forEach((v, i)=>{ if(v === null || v === undefined){ pen = false; return; } d += (pen ? 'L' : 'M') + sx(i).toFixed(1) + ',' + sy(v).toFixed(1) + ' '; pen = true; });
      body += `<path d="${d}" fill="none" stroke="${riaColor(s.dashed && /forecast/i.test(s.name) ? 1 : si, c, s.name)}" stroke-width="2" ${s.dashed ? 'stroke-dasharray="6 4"' : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
      if(n <= 40) (s.data || []).forEach((v, i)=>{ if(v !== null && v !== undefined && !s.dashed) body += `<circle cx="${sx(i).toFixed(1)}" cy="${sy(v).toFixed(1)}" r="2.5" fill="${riaColor(si, c, s.name)}"/>`; });
    });
    x.forEach((lab, i)=>{ if(i % every === 0) labels += `<text x="${sx(i).toFixed(1)}" y="${H - B + 16}" text-anchor="${n > 8 ? 'end' : 'middle'}" class="ria-ax" ${n > 8 ? `transform="rotate(-35 ${sx(i).toFixed(1)} ${H - B + 16})"` : ''}>${riaEsc(String(lab).slice(0, 18))}</text>`; });
    // One invisible column per x for the crosshair tooltip.
    const colW = (W - L - R) / Math.max(1, n - 1);
    x.forEach((lab, i)=>{
      const tip = series.filter(s=>!s.points).map(s=>{ const v = (s.data || [])[i]; return v === null || v === undefined ? null : (s.band === 'low' ? 'Likely low' : s.band === 'high' ? 'Likely high' : s.name) + ': ' + riaFmt(v, c.unit); }).filter(Boolean);
      if(tip.length) body += `<rect class="ria-hit ria-col" x="${(sx(i) - colW / 2).toFixed(1)}" y="${T}" width="${Math.max(4, colW).toFixed(1)}" height="${H - T - B}" fill="transparent" data-x="${sx(i).toFixed(1)}" data-tip="${riaEsc(lab + '\n' + tip.join('\n'))}"/>`;
    });
    body += `<line class="ria-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" class="ria-svg" role="img" aria-label="${riaEsc(c.title)}">${g}<line x1="${L}" x2="${W - R}" y1="${sy(0).toFixed(1)}" y2="${sy(0).toFixed(1)}" class="ria-base"/>${body}${labels}</svg>`;
}
function riaChartTable(id, btn){
  const c = RIA_CHARTS[id], card = btn.closest('.ria-chart'), body = card.querySelector('.ria-chart-body');
  if(body.dataset.table){ delete body.dataset.table; body.innerHTML = riaSvg(c); btn.textContent = 'Table view'; return; }
  body.dataset.table = '1'; btn.textContent = 'Chart view';
  let html;
  if(c.kind === 'scatter'){
    html = `<table class="ria-table"><thead><tr><th>${riaEsc(c.xLabel || 'x')}</th><th>${riaEsc(c.yLabel || 'y')}</th></tr></thead><tbody>${((c.series[0] || {}).points || []).slice(0, 200).map(p=>`<tr><td class="n">${riaFmt(p[0])}</td><td class="n">${riaFmt(p[1])}</td></tr>`).join('')}</tbody></table>`;
  } else {
    html = `<table class="ria-table"><thead><tr><th></th>${c.series.map(s=>`<th>${riaEsc(s.name)}</th>`).join('')}</tr></thead><tbody>${(c.x || []).map((k, i)=>`<tr><td>${riaEsc(k)}</td>${c.series.map(s=>`<td class="n">${riaFmt((s.data || [])[i], c.unit)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }
  body.innerHTML = `<div class="ria-tablewrap">${html}</div>`;
}
function riaWire(root){
  root.addEventListener('mousemove', (e)=>{
    const t = e.target.closest && e.target.closest('.ria-hit');
    const card = e.target.closest && e.target.closest('.ria-chart');
    root.querySelectorAll('.ria-tip:not([hidden])').forEach(el=>{ if(!card || !card.contains(el)) el.hidden = true; });
    if(!card) return;
    const tip = card.querySelector('.ria-tip'), cross = card.querySelector('.ria-cross');
    if(!t){ tip.hidden = true; if(cross) cross.setAttribute('visibility', 'hidden'); return; }
    tip.textContent = t.getAttribute('data-tip') || '';
    tip.hidden = false;
    const r = card.getBoundingClientRect();
    let left = e.clientX - r.left + 14, top = e.clientY - r.top + 14;
    if(left + 220 > r.width) left = e.clientX - r.left - 230;
    tip.style.left = Math.max(4, left) + 'px'; tip.style.top = top + 'px';
    if(cross && t.dataset.x){ cross.setAttribute('x1', t.dataset.x); cross.setAttribute('x2', t.dataset.x); cross.setAttribute('visibility', 'visible'); }
  });
  root.addEventListener('mouseleave', ()=>{ root.querySelectorAll('.ria-tip').forEach(el=>el.hidden = true); });
}
function riaAfter(){ /* charts are static SVG; hover is delegated from #riaRoot */ }

/* ---------- Datasets ---------- */
async function riaLoadDatasets(){
  const S = riaState();
  try{ S.ds = (await riaApi('GET', '/api/ria/datasets')).datasets || []; }catch(e){ S.ds = S.ds || []; S.dsErr = e.message; }
  S.sel = S.sel.filter(id=>(S.ds || []).some(d=>d.id === id));
  riaDraw();
}
function riaDatasetsHtml(){
  const S = riaState();
  if(S.detail) return riaDatasetDetailHtml();
  const ds = S.ds;
  return `<div class="card ria-sec"><div class="ria-row"><h3>Uploaded datasets</h3>
      <label class="ria-btn sm primary">⬆ Upload a file<input type="file" hidden accept=".csv,.tsv,.xlsx,.xlsm,.xls,.pdf,.docx,.txt,.md,.json" onchange="riaUpload(this.files[0]);this.value=''"></label></div>
    <p class="ria-note">Uploading a file with the same name again keeps it as a new version, so RIA can compare it with history. Files with the same columns are read as one history. Excel, CSV, PDF, Word, text and JSON, up to 100 MB.</p>
    ${S.upload ? `<div class="ria-upload">${S.upload.error ? `<span class="ria-err">${riaEsc(S.upload.error)}</span>` : S.upload.done ? '✓ ' + riaEsc(S.upload.name) + ' read' : 'Uploading ' + riaEsc(S.upload.name) + '…'}</div>` : ''}
    ${ds === null ? '<div class="ria-note">Loading…</div>' : !ds.length ? '<div class="ria-empty-s">No datasets yet. Upload a file to start.</div>' : `
    <div class="ria-tablewrap"><table class="ria-table"><thead><tr><th>Name</th><th>Latest version</th><th>Rows</th><th>Kind</th><th>Updated</th><th></th></tr></thead><tbody>
    ${ds.map(d=>`<tr><td><b>${riaEsc(d.name)}</b>${d.shared ? ' <span class="ria-type">shared</span>' : ''}${!d.mine ? ' <span class="ria-type">not yours</span>' : ''}</td>
      <td>v${d.latest}${d.version && d.version.filename ? ' · ' + riaEsc(d.version.filename) : ''}</td><td class="n">${d.version ? (d.version.rows || 0) : ''}</td>
      <td>${riaEsc(d.version ? d.version.kind : '')}</td><td>${riaEsc(riaWhen(d.updated))}</td>
      <td class="ria-acts"><button class="ria-btn sm" onclick="riaUseDataset('${d.id}')">Ask about it</button>
        <button class="ria-btn sm ghost" onclick="riaOpenDataset('${d.id}')">Versions</button></td></tr>`).join('')}</tbody></table></div>`}</div>`;
}
function riaUseDataset(id){ const S = riaState(); if(!S.sel.includes(id)) S.sel = S.sel.concat([id]); S.tab = 'ask'; riaDraw(); }
async function riaOpenDataset(id){
  const S = riaState();
  try{ S.detail = await riaApi('GET', '/api/ria/datasets/' + encodeURIComponent(id)); S.detail.cmp = null; }catch(e){ riaToast(e.message); }
  riaDraw();
}
function riaDatasetDetailHtml(){
  const S = riaState(), d = S.detail, ds = d.dataset, vs = d.versions || [];
  return `<div class="card ria-sec"><div class="ria-row"><div><button class="ria-btn sm ghost" onclick="riaState().detail=null;riaDraw()">← All datasets</button>
      <h3 style="margin-top:8px">${riaEsc(ds.name)}</h3></div>
      <div class="ria-acts"><label class="ria-btn sm">⬆ Upload new version<input type="file" hidden onchange="riaUpload(this.files[0], '${ds.id}');this.value=''"></label>
        <button class="ria-btn sm" onclick="riaUseDataset('${ds.id}')">Ask about it</button>
        <button class="ria-btn sm ghost" onclick="riaShare('${ds.id}', ${ds.shared ? 'false' : 'true'})">${ds.shared ? 'Stop sharing' : 'Share with RIA users'}</button>
        <button class="ria-btn sm ghost danger" onclick="riaDelete('${ds.id}')">Delete</button></div></div>
    <h4>Versions</h4>
    <p class="ria-note">Exclude a version that turned out wrong or outdated: it stays on record, but no history, comparison or forecast reads it again.</p>
    <div class="ria-tablewrap"><table class="ria-table"><thead><tr><th>Version</th><th>File</th><th>Rows</th><th>Uploaded</th><th>Used for learning</th><th>Note</th></tr></thead><tbody>
    ${vs.map(v=>`<tr class="${v.excluded ? 'ria-off' : ''}"><td>v${v.n}</td><td>${riaEsc(v.filename)}</td><td class="n">${v.rows || 0}</td><td>${riaEsc(riaWhen(v.created))}</td>
      <td><label class="ria-check"><input type="checkbox" ${v.excluded ? '' : 'checked'} onchange="riaExclude('${ds.id}','${v.id}', !this.checked)"> ${v.excluded ? 'Excluded' : 'Included'}</label></td>
      <td>${riaEsc(v.note || '')}</td></tr>`).join('')}</tbody></table></div>
    ${vs.length > 1 ? `<div class="ria-row" style="margin-top:10px"><span>Compare</span>
      <select id="riaCmpA">${vs.map((v, i)=>`<option value="${v.id}" ${i === 0 ? 'selected' : ''}>v${v.n}</option>`).join('')}</select> with
      <select id="riaCmpB">${vs.map((v, i)=>`<option value="${v.id}" ${i === 1 ? 'selected' : ''}>v${v.n}</option>`).join('')}</select>
      <button class="ria-btn sm" onclick="riaCompareVersions('${ds.id}')">Compare</button></div>` : ''}
    ${d.cmp ? `<div class="ria-cmp">${(d.cmp.blocks || []).map((b, i)=>b.type === 'kpis' ? riaKpisHtml(b) : b.type === 'table' ? riaTableHtml(b, i, '') : '').join('')}
      ${(d.cmp.insights || []).length ? `<ul class="ria-findings">${d.cmp.insights.map(i=>`<li>${riaEsc(i.text)}</li>`).join('')}</ul>` : ''}</div>` : ''}
    <h4>Preview (latest included version)</h4>
    ${(d.preview || []).map(p=>p.text ? `<pre class="ria-pre">${riaEsc(p.text)}</pre>` : `<div class="ria-note"><b>${riaEsc(p.title)}</b> — ${Object.entries(p.types || {}).map(([k, t])=>riaEsc(k) + ' <span class="ria-type">' + riaEsc(t) + '</span>').join(', ')}</div>
      <div class="ria-tablewrap"><table class="ria-table"><thead><tr>${(p.preview.columns || []).map(c=>`<th>${riaEsc(c)}</th>`).join('')}</tr></thead><tbody>
      ${(p.preview.rows || []).map(r=>`<tr>${r.map(v=>`<td>${riaEsc(v === null ? '' : /T00:00:00$/.test(String(v)) ? String(v).slice(0, 10) : v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`).join('')}
  </div>`;
}
async function riaExclude(did, vid, excluded){
  let note = '';
  if(excluded){ note = prompt('Why is this version being excluded? (wrong data, outdated, duplicate…)', '') || ''; }
  try{ await riaApi('PATCH', '/api/ria/datasets/' + encodeURIComponent(did) + '/versions/' + encodeURIComponent(vid), {excluded, note}); }catch(e){ riaToast(e.message); }
  riaOpenDataset(did);
}
async function riaCompareVersions(did){
  const a = document.getElementById('riaCmpA').value, b = document.getElementById('riaCmpB').value;
  if(a === b){ riaToast('Choose two different versions.'); return; }
  try{ riaState().detail.cmp = await riaApi('GET', '/api/ria/datasets/' + encodeURIComponent(did) + '/compare?a=' + encodeURIComponent(a) + '&b=' + encodeURIComponent(b)); }catch(e){ riaToast(e.message); }
  riaDraw();
}
async function riaShare(did, shared){
  try{ await riaApi('PATCH', '/api/ria/datasets/' + encodeURIComponent(did), {shared}); }catch(e){ riaToast(e.message); }
  riaOpenDataset(did);
}
async function riaDelete(did){
  if(!confirm('Delete this dataset and all its versions? Analyses already run keep their results.')) return;
  try{ await riaApi('DELETE', '/api/ria/datasets/' + encodeURIComponent(did)); }catch(e){ riaToast(e.message); return; }
  const S = riaState(); S.detail = null; S.sel = S.sel.filter(x=>x !== did);
  riaLoadDatasets();
}

/* ---------- History ---------- */
async function riaLoadRuns(){
  const S = riaState();
  try{ S.runs = (await riaApi('GET', '/api/ria/runs')).runs || []; }catch(e){ S.runs = []; riaToast(e.message); }
  riaDraw();
}
function riaHistoryHtml(){
  const S = riaState(), runs = S.runs;
  return `<div class="card ria-sec"><h3>Analyses you have run</h3>
    ${runs === null ? '<div class="ria-note">Loading…</div>' : !runs.length ? '<div class="ria-empty-s">No analyses yet.</div>' : `
    <div class="ria-tablewrap"><table class="ria-table"><thead><tr><th>When</th><th>Question</th><th>Analysis</th><th>Data</th><th></th></tr></thead><tbody>
    ${runs.map(r=>`<tr><td>${riaEsc(riaWhen(r.created))}</td><td><b>${riaEsc(r.question)}</b><div class="ria-note">${riaEsc((r.summary || '').slice(0, 160))}</div></td>
      <td>${riaEsc((r.intents || []).join(', '))}</td><td>${riaEsc((r.sources || []).join(', '))}</td>
      <td class="ria-acts"><button class="ria-btn sm" onclick="riaOpenRun('${r.id}')">Open</button></td></tr>`).join('')}</tbody></table></div>`}</div>`;
}
async function riaOpenRun(id){
  const S = riaState();
  try{ S.result = await riaApi('GET', '/api/ria/runs/' + encodeURIComponent(id)); S.q = S.result.question || S.q; S.tab = 'ask'; S.explain = null; }catch(e){ riaToast(e.message); }
  riaDraw();
}

/* ---------- Models ---------- */
async function riaLoadModels(){
  const S = riaState();
  try{ S.models = (await riaApi('GET', '/api/ria/models')).models || []; }catch(e){ S.models = []; riaToast(e.message); }
  riaDraw();
}
function riaModelsHtml(){
  const S = riaState(), ms = S.models;
  const latest = {};
  (ms || []).forEach(m=>{ if(!latest[m.key]) latest[m.key] = m; });
  const rows = Object.values(latest);
  return `<div class="card ria-sec"><h3>Forecast models</h3>
    <p class="ria-note">Every forecast keeps the model it used: the method that missed least when tested on the data’s own past, its typical error, and its predictions — which are checked against actual figures when newer data arrives. Retrain refits a model on the longest history now available (uploads; BOSS-data models retrain when the forecast is asked again).</p>
    ${ms === null ? '<div class="ria-note">Loading…</div>' : !rows.length ? '<div class="ria-empty-s">No models yet. Ask for a forecast to train one.</div>' : `
    <div class="ria-tablewrap"><table class="ria-table"><thead><tr><th>Model</th><th>Version</th><th>Method</th><th>Typical miss (MAE)</th><th>MAPE</th><th>Periods</th><th>Trained</th><th></th></tr></thead><tbody>
    ${rows.map(m=>{ const n = (ms || []).filter(x=>x.key === m.key).length; return `<tr><td><b>${riaEsc(m.label)}</b></td><td>v${m.version}${n > 1 ? ` <span class="ria-note">(${n} kept)</span>` : ''}</td><td>${riaEsc(m.method)}</td>
      <td class="n">${riaFmt((m.metrics || {}).mae)}</td><td class="n">${(m.metrics || {}).mape !== null && (m.metrics || {}).mape !== undefined ? Math.round(m.metrics.mape) + '%' : '—'}</td>
      <td class="n">${m.periods}</td><td>${riaEsc(riaWhen(m.trained))}</td>
      <td>${String(m.key).indexOf('boss:') === 0 ? '' : `<button class="ria-btn sm" onclick="riaRetrain(${riaEsc(JSON.stringify(m.key))})">Retrain</button>`}</td></tr>`; }).join('')}</tbody></table></div>`}</div>`;
}
async function riaRetrain(key){
  try{
    const j = await riaApi('POST', '/api/ria/retrain', {key});
    riaToast(j.ok ? `Retrained: ${j.method}, typical miss ${riaFmt(j.mae)}${j.previous ? ' (was ' + riaFmt(j.previous.mae) + ')' : ''}.` : (j.message || 'Could not retrain.'));
  }catch(e){ riaToast(e.message); }
  riaLoadModels();
}

/* ---------- Sources ---------- */
async function riaLoadSources(){
  const S = riaState();
  try{ const j = await riaApi('GET', '/api/ria/sources'); S.sources = j.sources || []; S.presets = j.presets || []; }catch(e){ S.sources = []; riaToast(e.message); }
  riaDraw();
}
function riaSourcesHtml(){
  const S = riaState(), admin = !!(S.status || {}).admin, src = S.sources;
  return `<div class="card ria-sec"><h3>External data sources</h3>
    <p class="ria-note">RIA fetches external data only from sources an administrator has approved here — public HTTPS addresses only. Each fetch is kept with when and where it came from, and results always show external figures as the source published them.</p>
    ${src === null ? '<div class="ria-note">Loading…</div>' : !src.length ? '<div class="ria-empty-s">No external sources approved yet.</div>' : `
    <div class="ria-tablewrap"><table class="ria-table"><thead><tr><th>Source</th><th>Kind</th><th>Last fetched</th><th>Rows</th><th></th></tr></thead><tbody>
    ${src.map(s=>`<tr><td><b>${riaEsc(s.name)}</b><div class="ria-note">${riaEsc(s.url)}</div>${s.lastError ? `<div class="ria-err">${riaEsc(s.lastError)}</div>` : ''}</td><td>${riaEsc(s.kind || 'auto')}</td>
      <td>${riaEsc(s.lastFetched ? riaWhen(s.lastFetched) : 'Never')}</td><td class="n">${s.rows || ''}</td>
      <td class="ria-acts">${admin ? `<button class="ria-btn sm" onclick="riaRefreshSource('${s.id}', this)">Fetch now</button><button class="ria-btn sm ghost danger" onclick="riaRemoveSource('${s.id}')">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`}
    ${admin ? `<h4>Approve a source</h4>
    <div class="ria-form">
      <input id="riaSrcName" placeholder="Name, e.g. AMFI NAV">
      <input id="riaSrcUrl" placeholder="https://…">
      <select id="riaSrcKind"><option value="">Detect from the file</option><option value="csv">CSV</option><option value="excel">Excel</option><option value="json">JSON</option><option value="html">Web page tables</option><option value="amfi_nav">AMFI NAV file</option><option value="text">Text</option></select>
      <button class="ria-btn sm primary" onclick="riaAddSource()">Approve</button></div>
    ${(S.presets || []).length ? `<div class="ria-note">Suggested: ${S.presets.map(p=>`<button class="ria-chip" onclick="riaPreset(${riaEsc(JSON.stringify(p))})">${riaEsc(p.name)}</button>`).join(' ')}</div>` : ''}` : '<p class="ria-note">Only an administrator can approve or fetch sources.</p>'}</div>`;
}
function riaPreset(p){ document.getElementById('riaSrcName').value = p.name; document.getElementById('riaSrcUrl').value = p.url; document.getElementById('riaSrcKind').value = p.kind || ''; }
async function riaAddSource(){
  const name = document.getElementById('riaSrcName').value.trim(), url = document.getElementById('riaSrcUrl').value.trim(), kind = document.getElementById('riaSrcKind').value;
  if(!name || !url){ riaToast('Give the source a name and an address.'); return; }
  try{ await riaApi('POST', '/api/ria/sources', {name, url, kind}); riaToast('Source approved. Fetch it to load its data.'); }catch(e){ riaToast(e.message); }
  riaLoadSources();
}
async function riaRefreshSource(id, btn){
  if(btn){ btn.disabled = true; btn.textContent = 'Fetching…'; }
  try{ const j = await riaApi('POST', '/api/ria/sources/' + encodeURIComponent(id) + '/refresh'); riaToast(j.unchanged ? 'Fetched — no change since last time.' : 'Fetched ' + j.rows + ' rows.'); }catch(e){ riaToast(e.message); }
  riaLoadSources();
}
async function riaRemoveSource(id){
  if(!confirm('Remove this source? Data already fetched stays in past analyses.')) return;
  try{ await riaApi('DELETE', '/api/ria/sources/' + encodeURIComponent(id)); }catch(e){ riaToast(e.message); }
  riaLoadSources();
}

/* ---------- Log (administrators) ---------- */
async function riaLoadAudit(){
  const S = riaState();
  try{ S.audit = (await riaApi('GET', '/api/ria/audit')).rows || []; }catch(e){ S.audit = []; riaToast(e.message); }
  riaDraw();
}
function riaLogHtml(){
  const S = riaState(), rows = S.audit;
  const what = (r)=>r.action === 'analyze' ? `Asked “${r.question || ''}”` + (r.internal && Object.keys(r.internal).length ? ' · BOSS data: ' + Object.entries(r.internal).map(([k, v])=>k + ' (' + v + ')').join(', ') : '') + ((r.datasets || []).length ? ' · ' + r.datasets.length + ' dataset(s)' : '')
    : r.action === 'upload' ? `Uploaded ${r.file || ''} (${r.rows || 0} rows)` : r.action === 'download' ? `Downloaded ${r.file} of ${r.run}` : r.action === 'explain' ? `Explain with AI (${r.connector}) on ${r.run}` : (r.action + ' ' + (r.target || ''));
  return `<div class="card ria-sec"><h3>RIA activity log</h3><p class="ria-note">Who analysed what, uploaded, downloaded or changed what — the last 500 entries. The data itself is never logged.</p>
    ${rows === null ? '<div class="ria-note">Loading…</div>' : !rows.length ? '<div class="ria-empty-s">Nothing logged yet.</div>' : `
    <div class="ria-tablewrap"><table class="ria-table"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Result</th></tr></thead><tbody>
    ${rows.map(r=>`<tr><td>${riaEsc(riaWhen(r.at))}</td><td>${riaEsc(r.name || r.by)}</td><td>${riaEsc(what(r))}</td><td>${r.ok === false ? '<span class="ria-err">failed</span>' : 'ok'}${r.ms ? ' · ' + r.ms + ' ms' : ''}</td></tr>`).join('')}</tbody></table></div>`}</div>`;
}

/* Does a chat question read like one the analysis engine answers better —
   a trend, a ranking, a forecast, a comparison? The chat then offers to run
   it as an analysis, with charts. */
function riaLooksAnalytical(q){
  return /\b(trend|forecast|predict|projection|growth|declin\w*|compar\w*|vs\.?|versus|top \d+|top|highest|lowest|ranking|sentiment|anomal\w*|unusual|outlier|correlat\w*|performance|month[- ]wise|monthly|quarterly|yoy|why did)\b/i.test(q || '');
}
