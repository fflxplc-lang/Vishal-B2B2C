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

/* The client the conversation is about is remembered (per person, in this browser), so it carries on after a reload. */
function riaClientKey(){ return 'ria.client.' + (typeof currentUser !== 'undefined' && currentUser ? currentUser : 'me'); }
function riaRememberedClient(){ try{ const v = localStorage.getItem(riaClientKey()); return v ? JSON.parse(v) : null; }catch(e){ return null; } }
function riaState(){
  if(!window._ria){ setTimeout(()=>{ const c = riaRememberedClient(); if(c && window._ria && !window._ria.client) window._ria.client = c; }, 0); }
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

/* ---------- in the RIA AI chat ----------
   Everything happens in the conversation: a data question is answered by
   the analysis engine and its result is a card in the chat; 📎 attaches a
   file; the ⋯ menu opens your files, past analyses, forecast models,
   external sources and (administrators) the activity log, each with a way
   straight back to the chat. */
const RIA_VIEWS = [['client', '👤 Choose a client'], ['advisor', '🧭 Advisor dashboard'], ['advice', '📝 Recommendation review'], ['datasets', '📁 My files'], ['history', '🕘 Past analyses'], ['models', '📈 Forecast models'], ['sources', '🌐 External sources'], ['log', '🧾 Activity log']];
function riaMenuItems(){
  const admin = !!(riaState().status || {}).admin;
  return RIA_VIEWS.filter(([k])=>(k !== 'log' || admin) && k !== 'advice');
}
/* One of the ⋯ views, drawn inside the panel by aiDrawPanel(). */
function riaViewHtml(){
  const S = riaState(), label = (RIA_VIEWS.find(v=>v[0] === S.tab) || [, ''])[1];
  return `<div class="ria-viewhead"><button class="ria-btn sm" onclick="riaBackToChat()">← Back to chat</button><b>${riaEsc(label)}</b></div>
    <div id="riaRoot" class="ria in-panel">${riaHtml()}</div>`;
}
function riaBackToChat(){
  if(typeof ai === 'object') ai.view = null;
  if(typeof aiDrawPanel === 'function') aiDrawPanel();
  setTimeout(()=>{ const el = document.getElementById('aiInput'); if(el) el.focus(); }, 30);
}
function riaBoot(){
  const S = riaState(), host = document.getElementById('aiHost');
  if(host && !host.dataset.riaWired){ host.dataset.riaWired = '1'; riaWire(host); }
  if(!S.booted){
    S.booted = true;
    const redraw = ()=>{ if(typeof aiDrawPanel === 'function') aiDrawPanel(); };
    riaApi('GET', '/api/ria/status').then(s=>{ S.status = s; redraw(); }).catch(e=>{ S.status = {state: 'failed', error: e.message}; redraw(); });
    riaLoadDatasets();
  }
}
function riaDraw(){
  const root = document.getElementById('riaRoot');
  if(root){ root.innerHTML = riaHtml(); return; }
  // In the chat: the attached-file chips may have changed.
  const att = document.getElementById('riaAttached');
  if(att) att.outerHTML = riaAttachedHtml();
}
function riaHtml(){
  const S = riaState(), st = S.status || {};
  const admin = !!st.admin;
  const svc = st.state === 'failed' || st.state === 'off'
    ? `<div class="ria-alert warn"><b>The analysis engine is not running.</b> ${riaEsc(st.error || '')}${admin ? ' — the server needs Python with the packages in ria/requirements.txt (the deploy script installs them).' : ' Ask an administrator.'}</div>` : '';
  return `${svc}<div class="ria-body">${({datasets: riaDatasetsHtml, history: riaHistoryHtml, models: riaModelsHtml, sources: riaSourcesHtml, log: riaLogHtml,
    client: riaClientPickerHtml, advisor: riaAdvisorHtml, advice: riaAdviceHtml}[S.tab] || riaDatasetsHtml)()}</div>`;
}
/* Open one of the ⋯ views. */
function riaTab(k){
  const S = riaState();
  S.tab = k;
  if(typeof ai === 'object') ai.view = k;
  if(k === 'history') riaLoadRuns();
  if(k === 'models') riaLoadModels();
  if(k === 'sources') riaLoadSources();
  if(k === 'log') riaLoadAudit();
  if(k === 'datasets') riaLoadDatasets();
  if(k === 'client') riaSearchClients(S.clientQ || '');
  if(k === 'advisor') riaLoadAdvisor();
  if(typeof aiDrawPanel === 'function') aiDrawPanel();
}

/* ---------- which questions the analysis engine answers ----------
   A file attached, or a question about the book's numbers (a trend, a
   ranking, a forecast, a comparison, sentiment, unusual values, totals),
   goes to the engine; everything else — a process, a client, a draft —
   stays with the chat model. Without a chat model, data questions still
   get answered. */
const RIA_DATA_WORDS = /\b(business|revenue|sales|aum|sip|sips|leads?|clients?|customers?|partners?|transactions?|feedback|quer(y|ies)|complaints?|payouts?|brokerage|premiums?|amount|investments?|holdings?|insurance|polic(y|ies)|rms?|branch(es)?|products?|categor(y|ies)|file|data|dataset|sheet|excel|upload(ed)?|inflows?|redemptions?|meetings?|calls?|tasks?)\b/i;
const RIA_ANALYSIS_WORDS = /\b(trend|forecast|predict\w*|projection|growth|grow\w*|declin\w*|drop\w*|compar\w*|vs\.?|versus|top\s+\d+|highest|lowest|best|worst|rank\w*|sentiment|anomal\w*|unusual|outliers?|correlat\w*|performance|month[- ]wise|monthly|quarterly|weekly|yoy|why did|how (much|many)|total|sum|average|breakdown|distribution|summar\w*|analy[sz]\w*|insights?|kpis?|pichle|dikhao|sabse)\b/i;
function riaLooksAnalytical(q){ return RIA_ANALYSIS_WORDS.test(q || '') && RIA_DATA_WORDS.test(q || ''); }
function riaWantsAnalysis(q, chatModel){
  if(!riaReady()) return false;
  if(/\b(this|the|my|attached|uploaded) (file|sheet|excel|document|pdf|dataset|data)\b/i.test(q)) return true;
  if(typeof bossLooksLikeHowTo === 'function' && bossLooksLikeHowTo(q) && !riaLooksAnalytical(q)) return false;  // a process question
  if(typeof bossClientsNamedIn === 'function' && bossClientsNamedIn(q).length) return false;   // about one client: the chat knows them
  if(riaState().sel.length && (riaLooksAnalytical(q) || RIA_DATA_WORDS.test(q) || !chatModel)) return true;
  if(riaLooksAnalytical(q)) return true;
  return !chatModel && RIA_DATA_WORDS.test(q);
}
function riaReady(){ const st = riaState().status; return !st || (st.allowed !== false && st.state !== 'off'); }

/* ---------- the financial advisor, in the chat ----------
   A client (or their whole family) is the conversation's context, shown as
   a chip above the message box; questions about their portfolio, goals,
   risk, retirement — and market conditions, fund comparisons, SIP maths —
   go to the advisor, which answers with a card like the analyst's, plus a
   recommendation table to save and send for internal approval. */
const RIA_BOOK_RX = /\b(all (my |our )?clients|across (my |our |the )?(clients|book)|company[- ]wide|book[- ]wide|investment trends|my book|whole book|firm[- ]wide)\b/i;
const RIA_ADVISOR_RX = /\b(financial situation|net worth|wealth|liabilit\w*|independence|actual (investment )?performance|planned goals|fundamentals?|financial statements?|balance sheet|company research|all (my |our )?clients|company[- ]wide|book[- ]wide|investment trends|my book|portfolio|holdings?|investments?|family|parivar|hold|exit|switch|redeem|underperform\w*|rebalanc\w*|allocation|diversif\w*|overlap\w*|retire\w*|pension|goals?|financial (health|situation|condition|plan|independence)|net worth|emergency fund|insurance (cover|gap)|sip (needed|required|calculator)|how much (sip|should|to invest)|what (if|happens)|scenario|stress|correction|market (condition|overview|outlook|today|now)|current market|nifty|sensex|economic|compare .*fund|alternative|suitable|recommend\w*|buy|sell|bech|kya (buy|hold|sell)|five[- ]year|ten[- ]year|\d+[- ]year (plan|strategy)|strategy|review report|risk[- ]return|risk profile)\b/i;
/* What only the advisor computes (the chat model's LEXI signals already
   answer a plain buy / hold / sell question about a client). */
const RIA_ADVISOR_ONLY = /\b(financial situation|net worth|wealth|liabilit\w*|independence|actual (investment )?performance|planned goals|fundamentals?|financial statements?|balance sheet|company research|all (my |our )?clients|company[- ]wide|book[- ]wide|investment trends|my book|family|parivar|household|what (if|happens)|scenario|stress|retire\w*|pension|sip (needed|required|calculator)|how much (sip|should|to invest)|compare .*(fund|scheme)|five[- ]year|ten[- ]year|\d+[- ]year|strategy|financial health|net worth|emergency fund|review report|overlap\w*|diversif\w*|underperform\w*|rebalanc\w*|risk[- ]return)\b/i;
function riaWantsAdvisor(q, chatModel){
  if(!riaReady()) return false;
  const S = riaState();
  if(typeof bossLooksLikeHowTo === 'function' && bossLooksLikeHowTo(q) && !/\b(portfolio|sip|retire|goal)\b/i.test(q)) return false;
  if(!RIA_ADVISOR_RX.test(q)) return false;
  if(S.client) return true;                       // a client chosen in RIA: the advisor's conversation
  const named = typeof bossClientsNamedIn === 'function' ? bossClientsNamedIn(q).length > 0 : /\b(portfolio|family)\b/i.test(q);
  const generic = /\b(sip|how much|compare|retire|economic|fundamentals?|financial statements?|balance sheet|company research)\b/i.test(q) || RIA_BOOK_RX.test(q)
    || (!chatModel && /\b(market|nifty|sensex|share|stock)\b/i.test(q));
  if(chatModel && !RIA_ADVISOR_ONLY.test(q)) return false;   // LEXI answers it; its reply offers the full review
  return named || generic;
}
/* From an ordinary chat answer: the full advisor review of the same question. */
function riaChatAdviseFollow(q){
  if(typeof ai !== 'object' || ai.busy) return;
  ai.turns.push({role: 'user', content: q});
  ai.view = null;
  ai.busy = true;
  riaChatAdvise(q).then(()=>{ ai.busy = false; ai.scrollToCard = true; aiDrawPanel(); });
}
async function riaChatAdvise(q){
  const S = riaState();
  const turn = {role: 'assistant', kind: 'ria', busy: true, question: q, content: ''};
  ai.turns.push(turn);
  ai.wide = true;
  aiDrawPanel();
  try{
    const r = await riaApi('POST', '/api/ria/advise', {question: q, clientId: S.client ? S.client.id : null, family: !!(S.client && S.client.family)});
    turn.result = r; turn.content = r.answer || '';
    if(r.client && (!S.client || S.client.id !== r.client.id)) S.client = {id: r.client.id, name: r.client.name, family: r.client.scope === 'family', familySize: (r.client.members || []).length};
  }catch(e){ turn.error = e.message; turn.content = e.message; }
  turn.busy = false;
  aiDrawPanel();
}
function riaClientChipHtml(){
  const S = riaState(), c = S.client;
  const onScreen = typeof ai === 'object' && ai.context && ai.context.module === 'CMS' && ai.context.recordId && (!c || c.id !== ai.context.recordId)
    ? (DB.clients || []).find(x=>x.id === ai.context.recordId) : null;
  if(!c && !onScreen) return '';
  return `<div class="ria-clientbar">${c ? `<span class="ria-chip on" title="The client this conversation is about">👤 ${riaEsc(c.name)}
      <button title="Stop using this client" onclick="riaSetClient(null)">✕</button></span>
      <label class="ria-check" title="Analyse the whole family together"><input type="checkbox" ${c.family ? 'checked' : ''} onchange="riaState().client.family=this.checked;aiDrawPanel()"> whole family${c.familySize > 1 ? ' (' + c.familySize + ')' : ''}</label>` : ''}
    ${onScreen ? `<button class="ria-chip" onclick="riaSetClient({id:'${riaEsc(onScreen.id)}', name:${riaEsc(JSON.stringify(typeof clientDisplayName === 'function' ? clientDisplayName(onScreen) : (onScreen.cmsName || 'Client')))}})">Use ${riaEsc(typeof clientDisplayName === 'function' ? clientDisplayName(onScreen) : (onScreen.cmsName || 'this client'))} (open on screen)</button>` : ''}</div>`;
}
function riaSetClient(c){
  const S = riaState();
  S.client = c ? Object.assign({family: false}, c) : null;
  try{ if(S.client) localStorage.setItem(riaClientKey(), JSON.stringify({id: S.client.id, name: S.client.name, family: S.client.family, familySize: S.client.familySize})); else localStorage.removeItem(riaClientKey()); }catch(e){}
  if(c && !c.familySize){
    riaApi('GET', '/api/ria/clients?q=' + encodeURIComponent(c.name)).then(j=>{ const m = (j.clients || []).find(x=>x.id === c.id); if(m && S.client && S.client.id === c.id){ S.client.familySize = m.familySize; aiDrawPanel(); } }).catch(()=>{});
  }
  if(typeof ai === 'object') ai.view = null;
  aiDrawPanel();
}
async function riaSearchClients(q){
  const S = riaState();
  S.clientQ = q;
  try{ const j = await riaApi('GET', '/api/ria/clients?q=' + encodeURIComponent(q || '')); S.clients = j.clients || []; S.clientsTotal = j.total; }catch(e){ S.clients = []; riaToast(e.message); }
  const list = document.getElementById('riaClientList');
  if(list) list.innerHTML = riaClientRows(); else riaDraw();
}
function riaClientRows(){
  const S = riaState();
  if(!S.clients) return '<div class="ria-note">Loading…</div>';
  if(!S.clients.length) return '<div class="ria-empty-s">No client matches — only clients within your access are listed.</div>';
  return S.clients.map(c=>`<button class="ria-client" onclick='riaSetClient(${riaEsc(JSON.stringify({id: c.id, name: c.name, familySize: c.familySize}))})'>
    <b>${riaEsc(c.name)}</b><span>${riaEsc(c.riskProfile || 'no risk profile')}${c.familySize > 1 ? ' · family of ' + c.familySize : ''}</span></button>`).join('');
}
function riaClientPickerHtml(){
  const S = riaState();
  return `<div class="card ria-sec"><h3>Choose a client</h3>
    <p class="ria-note">The conversation is then about this client (or their whole family). Only clients within your access are listed${S.clientsTotal ? ' — ' + S.clientsTotal + ' in all' : ''}.</p>
    <input class="ria-search" placeholder="Search by name" value="${riaEsc(S.clientQ || '')}" oninput="clearTimeout(window._riaCq);const v=this.value;window._riaCq=setTimeout(()=>riaSearchClients(v),200)">
    <div id="riaClientList" class="ria-clients">${riaClientRows()}</div></div>`;
}

/* ---------- recommendations ---------- */
const RIA_ACT_TONE = {'BUY': 'ok', 'ADD': 'ok', 'HOLD': 'neutral', 'PARTIAL SELL': 'warn', 'SWITCH': 'warn', 'EXIT': 'danger', 'REVIEW': 'info'};
function riaMoney(v){ return v === null || v === undefined ? '—' : riaxFmt(v, 'money'); }
function riaRecsHtml(b, editable){
  const items = b.items || [];
  if(!items.length) return '';
  const S = riaState(), dec = S.decisions || {};
  return `<div class="card ria-sec ria-recs"><h3>${riaEsc(b.title || 'Recommendations')}</h3>
    <p class="ria-note">Each line opens to its reasons, the SOP stages, alternatives, tax and charges. Drafts for an authorised professional to review — nothing is sent to the client or traded from here.</p>
    ${items.map(r=>{
      const d = dec[r.id] || {};
      const e = r.evidence || {}, t = e.trailing || {};
      return `<details class="ria-rec ${r.decision === 'rejected' ? 'rej' : ''}"><summary>
        <span class="ria-act t-${RIA_ACT_TONE[r.action] || 'neutral'}">${riaEsc(r.action)}</span>
        <span class="ria-rec-p"><b>${riaEsc(r.product)}</b>${r.owner_name ? `<i>${riaEsc(r.owner_name)}</i>` : ''}<small>${riaEsc(r.category || '')}${r.alloc_pct ? ' · ' + r.alloc_pct.toFixed(1) + '% of the portfolio' : ''}</small></span>
        <span class="ria-rec-n">${r.amount ? riaMoney(r.amount) : riaMoney(r.value)}<small>${r.amount ? 'suggested' : 'value'}</small></span>
        <span class="ria-rec-c c-${riaEsc((r.confidence || {}).level || 'Low')}">${riaEsc((r.confidence || {}).level || '—')}</span>
        ${r.decision ? `<span class="ria-type">${riaEsc(r.decision)}</span>` : ''}</summary>
        <div class="ria-rec-body">
          <ul>${(r.reasons || []).map(x=>`<li><span class="ria-type">${riaEsc(x.rule)}</span> ${riaEsc(x.text)}</li>`).join('')}</ul>
          ${Object.keys(t).length ? `<div class="ria-rec-kv"><span>1Y ${riaEsc(fmtP(t['1Y']))}</span><span>3Y ${riaEsc(fmtP(t['3Y']))}</span><span>5Y ${riaEsc(fmtP(t['5Y']))}</span>
            ${e.vs_benchmark && e.vs_benchmark.share != null ? `<span>Rolling ≥ ${riaEsc(e.vs_benchmark.benchmark)} ${e.vs_benchmark.share.toFixed(0)}%</span>` : ''}
            ${e.sortino != null ? `<span>Sortino ${e.sortino.toFixed(2)}</span>` : ''}${e.alpha != null ? `<span>Alpha ${e.alpha.toFixed(1)}%</span>` : ''}
            ${e.max_drawdown != null ? `<span>Max drawdown ${e.max_drawdown.toFixed(1)}%</span>` : ''}</div>` : ''}
          ${(e.stages || []).length ? `<table class="ria-table ria-stages"><thead><tr><th>SOP stage</th><th>Result</th><th>Detail</th></tr></thead><tbody>${e.stages.map(st=>`<tr><td>${riaEsc(st.stage)}</td><td><span class="ria-st s-${riaEsc(st.result.replace(/\s/g, ''))}">${riaEsc(st.result)}</span></td><td>${riaEsc(st.detail)}</td></tr>`).join('')}</tbody></table>` : ''}
          ${e.cross_check && e.cross_check.note ? `<div class="ria-note">Data: ${riaEsc(e.cross_check.note)}</div>` : ''}
          ${(r.alternatives || []).length ? `<div><b>Alternatives</b><ul>${r.alternatives.map(a=>`<li>${riaEsc(a.name)} — ${riaEsc(a.why)}${a.metrics ? ' · 1Y ' + riaEsc(fmtP(a.metrics['1Y'])) + ' · 3Y ' + riaEsc(fmtP(a.metrics['3Y'])) + ' · 5Y ' + riaEsc(fmtP(a.metrics['5Y'])) : ''}</li>`).join('')}</ul></div>` : ''}
          ${r.tax ? `<div><b>Tax and charges</b> <span class="ria-note">${riaEsc(r.tax.text)}</span></div>` : ''}
          <div class="ria-rec-kv"><span>Risk: ${riaEsc(r.risk_level || '—')}</span><span>Review by ${riaEsc(r.review_date || '—')}</span>
            ${((r.confidence || {}).limits || []).length ? `<span>Limits: ${riaEsc(r.confidence.limits.join('; '))}</span>` : ''}${r.reviewer_note ? `<span>Reviewer: ${riaEsc(r.reviewer_note)}</span>` : ''}</div>
          ${editable ? `<div class="ria-rec-edit"><label>Decision <select onchange="riaDecide('${r.id}','decision',this.value)"><option value="">Accept as drafted</option><option value="modify" ${d.decision === 'modify' ? 'selected' : ''}>Change</option><option value="reject" ${d.decision === 'reject' ? 'selected' : ''}>Reject this line</option></select></label>
            <label>Action <select onchange="riaDecide('${r.id}','action',this.value)">${['', 'BUY', 'HOLD', 'ADD', 'PARTIAL SELL', 'EXIT', 'SWITCH', 'REVIEW'].map(x=>`<option ${d.action === x ? 'selected' : ''} value="${x}">${x || '(unchanged)'}</option>`).join('')}</select></label>
            <label>Amount ₹ <input type="number" min="0" step="1000" value="${riaEsc(d.amount || '')}" onchange="riaDecide('${r.id}','amount',this.value)"></label>
            <label class="w">Note <input value="${riaEsc(d.note || '')}" onchange="riaDecide('${r.id}','note',this.value)"></label></div>` : ''}
        </div></details>`;
    }).join('')}</div>`;
}
function fmtP(v){ return v === null || v === undefined ? '—' : (v >= 0 ? '+' : '') + Number(v).toFixed(1) + '%'; }
function riaDecide(rid, k, v){
  const S = riaState();
  S.decisions = S.decisions || {};
  S.decisions[rid] = Object.assign({}, S.decisions[rid], {[k]: v});
  if(k === 'action' || k === 'amount') S.decisions[rid].decision = S.decisions[rid].decision || 'modify';
}
async function riaSaveAdvice(runId, submit){
  const note = submit ? (prompt('A note for the approver (optional):', '') || '') : '';
  try{
    const j = await riaApi('POST', '/api/ria/advice', {run: runId, submit, note});
    riaToast(submit ? 'Sent for internal approval.' : 'Saved as a draft.');
    riaOpenAdvice(j.advice.id);
  }catch(e){ riaToast(e.message); }
}
async function riaOpenAdvice(id){
  const S = riaState();
  try{ const j = await riaApi('GET', '/api/ria/advice/' + encodeURIComponent(id)); S.advice = j; S.decisions = {}; }catch(e){ riaToast(e.message); return; }
  try{ const c = await riaApi('GET', '/api/ria/advice/' + encodeURIComponent(id) + '/compliance'); S.compliance = Object.assign({id}, c); }catch(e){ S.compliance = null; }
  S.tab = 'advice';
  if(typeof ai === 'object') ai.view = 'advice';
  aiDrawPanel();
}
function riaAdviceHtml(){
  const S = riaState(), x = S.advice;
  if(!x) return '<div class="ria-note">Open a recommendation from the advisor dashboard.</div>';
  const a = x.advice, p = a.payload || {}, st = a.status, may = x.mayApprove;
  const btn = (act, label, cls) => `<button class="ria-btn sm ${cls || ''}" onclick="riaxAct('${riaEsc(a.id)}','${act}')">${label}</button>`;
  const acts = [];
  if(['Draft', 'Rejected'].includes(st)) acts.push(btn('submit', 'Send for internal approval', 'primary'));
  if(st === 'Pending Internal Approval' && may){ acts.push(btn('approve', 'Approve', 'primary'), btn('modify', 'Approve with my changes'), btn('reject', 'Reject', 'danger')); }
  if(st === 'Pending Internal Approval' && !may) acts.push('<span class="ria-note">Waiting for an approver (an administrator or someone with “Approve Allocations”, other than the person who prepared it).</span>');
  if(['Internally Approved', 'Modified'].includes(st)) acts.push(`<button class="ria-btn sm primary" onclick="riaConsentFor('send')">Send to the client…</button>`);
  if(st === 'Sent to Client'){ acts.push(`<button class="ria-btn sm" onclick="riaConsentFor('client_accept')">Client accepted…</button>`, `<button class="ria-btn sm danger" onclick="riaConsentFor('client_decline')">Client declined…</button>`); }
  if(['Internally Approved', 'Modified', 'Sent to Client', 'Client Accepted', 'Executed'].includes(st))
    acts.push(`<a class="ria-btn sm" href="/api/ria/advice/${encodeURIComponent(a.id)}/report.html" target="_blank" rel="noopener" onclick="return riaDownload(event, this.href)" title="The approved recommendation, its reasons, costs, risks, capacity, compliance checks and approvals — to share with the client">⬇ Client report</a>`);
  if(st === 'Client Accepted') acts.push(btn('executed', 'Record as executed'));
  acts.push(btn('comment', 'Add a comment'));
  return `<div class="card ria-sec"><div class="ria-row"><div><h3>${riaEsc(a.client_name || 'Client')} · ${riaEsc(a.scope === 'family' ? 'family' : 'individual')}</h3>
      <div class="ria-note">${riaEsc(p.question || '')} · prepared by ${riaEsc(a.created_by_name || a.created_by)} on ${riaEsc(riaWhen(a.created))} · rules v${riaEsc(a.rules_version || 1)}</div></div>
      <span class="ria-status s-${riaEsc(st.replace(/\s/g, ''))}">${riaEsc(st)}</span></div>
    <div class="ria-actions">${acts.join('')}<a class="ria-btn sm ghost" href="/api/ria/runs/${encodeURIComponent(p.run || '')}/report.html" target="_blank" rel="noopener" onclick="return riaDownload(event, this.href)">⬇ Report</a></div>
    <p class="ria-note">RIA never places a transaction. “Executed” records that it was done through the firm's normal process, with the client's authorisation and the required checks.</p></div>
    ${riaConsentHtml(a)}${riaComplianceHtml(a)}
    ${riaRecsHtml({title: 'Recommendations', items: (p.recs || []).concat(p.moves || [])}, st === 'Pending Internal Approval' && may)}
    <div class="card ria-sec"><h3>Audit trail</h3><table class="ria-table"><thead><tr><th>When</th><th>Who</th><th>Step</th><th>Status</th><th>Note / changes</th></tr></thead><tbody>
      ${(a.log || []).map(l=>`<tr><td>${riaEsc(riaWhen(l.at))}</td><td>${riaEsc(l.by_name || l.by)}</td><td>${riaEsc(l.action)}</td><td>${riaEsc(l.to_status || '')}</td>
        <td>${riaEsc(l.note || '')}${l.changes ? '<div class="ria-note">' + riaEsc(l.changes.map(c=>c.product + ': ' + c.before.action + ' → ' + c.after.action + (c.decision ? ' (' + c.decision + ')' : '')).join('; ')) + '</div>' : ''}</td></tr>`).join('')}</tbody></table></div>
    ${(a.outcomes || []).length ? `<div class="card ria-sec"><h3>Outcomes so far</h3><table class="ria-table"><thead><tr><th>Holding</th><th>Action</th><th>Days</th><th>Fund</th><th>Reference</th><th>Reading</th></tr></thead><tbody>
      ${a.outcomes.map(o=>`<tr><td>${riaEsc(o.product)}</td><td>${riaEsc(o.action)}</td><td>${o.days}</td><td>${riaEsc(fmtP(o.fund_ret))}</td><td>${riaEsc(fmtP(o.alt_ret != null && o.action === 'SWITCH' ? o.alt_ret : o.bench_ret))}</td><td>${riaEsc(o.verdict)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
}
function riaComplianceHtml(a){
  const S = riaState(), c = S.compliance && S.compliance.id === a.id ? S.compliance : null;
  if(!c) return '';
  const consents = (a.payload || {}).consents || [];
  return `<div class="card ria-sec"><h3>Compliance</h3><p class="ria-note">${riaEsc((c.settings || {}).permission_label || '')} — ${riaEsc((c.settings || {}).permission_note || '')}</p>
    <table class="ria-table"><thead><tr><th>Check</th><th>Result</th><th>Detail</th></tr></thead><tbody>${(c.checks || []).map(x=>`<tr><td>${riaEsc(x.check)}</td>
      <td><span class="ria-st s-${x.ok ? 'pass' : 'fail'}">${x.ok ? 'met' : 'not met'}</span></td><td>${riaEsc(x.detail)}</td></tr>`).join('')}</tbody></table>
    ${consents.length ? `<h4>Client consent record</h4><table class="ria-table"><thead><tr><th>Step</th><th>How</th><th>Date</th><th>Reference</th><th>Recorded by</th></tr></thead><tbody>${consents.map(x=>`<tr>
      <td>${riaEsc(String(x.step).replace('_', ' '))}</td><td>${riaEsc(x.mode)}</td><td>${riaEsc(x.date)}</td><td>${riaEsc(x.reference || '')}</td><td>${riaEsc(x.recorded_by)}</td></tr>`).join('')}</tbody></table>` : ''}</div>`;
}
function riaConsentFor(action){ const S = riaState(); S.consentFor = action; riaDraw(); const f = document.getElementById('riaConsentMode'); if(f) f.focus(); }
function riaConsentHtml(a){
  const S = riaState(), act = S.consentFor;
  if(!act) return '';
  const c = S.compliance && S.compliance.id === a.id ? S.compliance : {};
  const modes = (c.settings || {}).consent_modes || ['In person (signed)', 'E-mail', 'Recorded phone call', 'Client link / e-sign', 'WhatsApp (recorded)'];
  const failed = act === 'send' ? (c.checks || []).filter(x=>!x.ok) : [];
  const may = S.advice && S.advice.mayApprove;
  const title = {send: 'Send to the client', client_accept: 'Record the client’s acceptance', client_decline: 'Record that the client declined'}[act];
  return `<div class="card ria-sec ria-consent"><h3>${title}</h3>
    <p class="ria-note">${act === 'send' ? 'How the approved recommendation reached the client' : 'How the client gave their answer'} — kept as the consent record. RIA sends nothing itself.</p>
    <div class="ria-form"><label class="ria-lab">How<select id="riaConsentMode">${modes.map(m=>`<option>${riaEsc(m)}</option>`).join('')}</select></label>
      <label class="ria-lab">Date<input type="date" id="riaConsentDate" value="${new Date().toISOString().slice(0, 10)}"></label>
      <label class="ria-lab" style="flex:1">Reference (e-mail subject, call ID, signed form no.)<input id="riaConsentRef"></label></div>
    ${failed.length ? `<div class="ria-alert warn">Compliance checks not met: ${failed.map(x=>riaEsc(x.check)).join('; ')}.${may ? ' As an approver you can send with an override and a note.' : ' Fix them first, or ask an approver.'}</div>` : ''}
    <div class="ria-form">${act === 'client_decline' || failed.length ? `<input id="riaConsentNote" placeholder="${failed.length ? 'Override note (required)' : 'Why the client declined'}" style="flex:1">` : ''}
      <button class="ria-btn sm primary" onclick="riaConsentSubmit('${riaEsc(a.id)}')">Record</button><button class="ria-btn sm ghost" onclick="riaState().consentFor=null;riaDraw()">Cancel</button></div></div>`;
}
async function riaConsentSubmit(id){
  const S = riaState(), act = S.consentFor;
  const consent = {mode: document.getElementById('riaConsentMode').value, date: document.getElementById('riaConsentDate').value, reference: document.getElementById('riaConsentRef').value};
  const noteEl = document.getElementById('riaConsentNote');
  const note = noteEl ? noteEl.value : '';
  try{ await riaApi('POST', '/api/ria/advice/' + encodeURIComponent(id) + '/act', {action: act, consent, note, override: !!(noteEl && act === 'send' && note.trim())}); S.consentFor = null; riaToast('Recorded.'); riaOpenAdvice(id); }
  catch(e){ riaToast(e.message); }
}
async function riaxAct(id, action){
  const S = riaState();
  let note = '';
  if(['reject', 'client_decline', 'modify', 'comment'].includes(action)){
    note = prompt(action === 'comment' ? 'Your comment:' : 'Why? (recorded in the audit trail)', '');
    if(note === null) return;
    if(!note.trim()){ riaToast('A note is needed.'); return; }
  }
  const decisions = action === 'modify' ? S.decisions || {} : null;
  try{ await riaApi('POST', '/api/ria/advice/' + encodeURIComponent(id) + '/act', {action, note, decisions}); riaToast('Recorded.'); riaOpenAdvice(id); }
  catch(e){ riaToast(e.message); }
}

/* ---------- the advisor dashboard ---------- */
async function riaLoadAdvisor(){
  const S = riaState();
  try{ S.dash = await riaApi('GET', '/api/ria/advisor/dashboard'); }catch(e){ S.dash = {error: e.message}; }
  riaDraw();
}
function riaAdvisorHtml(){
  const S = riaState(), d = S.dash;
  if(!d) return '<div class="ria-note">Loading…</div>';
  if(d.error) return `<div class="ria-alert warn">${riaEsc(d.error)}</div>`;
  const by = {};
  (d.advice || []).forEach(a=>{ by[a.status] = (by[a.status] || 0) + 1; });
  const ev = d.evaluation && d.evaluation.evaluation;
  const asm = d.assumptions || {};
  const cs = d.compliance || {};
  return `${S.client ? `<div class="card ria-sec ria-row"><div><b>${riaEsc(S.client.name)}</b>${S.client.family ? ' · whole family' : ''}<div class="ria-note">Financial health, wealth and liabilities, goal progress, portfolio health and the recommendations, in the chat.</div></div>
      <button class="ria-btn sm primary" onclick="riaChatAdviseFollow('Analyze the complete financial situation of this client')">Client overview</button></div>` : ''}
    <div class="ria-kpis">${['Draft', 'Pending Internal Approval', 'Internally Approved', 'Sent to Client', 'Client Accepted', 'Executed'].map(k=>`<div class="ria-kpi"><span>${k}</span><b>${by[k] || 0}</b></div>`).join('')}
      <div class="ria-kpi"><span>Open alerts</span><b>${(d.alerts || []).length}</b></div></div>
    ${d.approver ? `<div class="card ria-sec"><h3>Waiting for your approval (${(d.pending || []).length})</h3>${(d.pending || []).length ? riaAdviceRows(d.pending) : '<div class="ria-empty-s">Nothing waiting.</div>'}</div>` : ''}
    <div class="card ria-sec"><div class="ria-row"><h3>Portfolio review alerts</h3>${d.admin ? `<button class="ria-btn sm" onclick="riaRunMonitor(this)">Run monitoring now</button>` : ''}</div>
      ${(d.alerts || []).length ? `<table class="ria-table"><thead><tr><th>When</th><th>Client</th><th>Alert</th><th></th></tr></thead><tbody>${d.alerts.map(x=>`<tr><td>${riaEsc(riaWhen(x.at))}</td><td>${riaEsc(x.client_name)}</td>
        <td><span class="ria-sev v-${riaEsc(x.severity)}">${riaEsc(x.severity)}</span> ${riaEsc(x.text)}</td><td class="ria-acts"><button class="ria-btn sm ghost" onclick="riaResolveAlert('${riaEsc(x.id)}')">Done</button></td></tr>`).join('')}</tbody></table>`
        : '<div class="ria-empty-s">No open alerts. Clients with a live recommendation are checked daily for allocation drift, policy changes, goals coming due and reviews falling due.</div>'}</div>
    <div class="card ria-sec"><h3>Recommendations</h3>${(d.advice || []).length ? riaAdviceRows(d.advice.slice(0, 30)) : '<div class="ria-empty-s">None yet. Ask about a client’s portfolio in the chat and save the recommendations from the answer.</div>'}</div>
    ${ev ? `<div class="card ria-sec"><div class="ria-row"><h3>How past recommendations did</h3><button class="ria-btn sm" onclick="riaEvaluate(this)">Evaluate now</button></div>
      <p class="ria-note">Each reviewed scheme recommendation measured since it was made, against its benchmark (or, for a switch, the fund it was to be switched into), once 90 days have passed. Rules change only when an administrator saves a new version.</p>
      <div class="ria-kpis"><div class="ria-kpi"><span>Judged</span><b>${ev.judged}</b></div><div class="ria-kpi"><span>Right</span><b>${ev.right}</b></div>
        <div class="ria-kpi"><span>Hit rate</span><b>${ev.hit_rate != null ? ev.hit_rate.toFixed(0) + '%' : '—'}</b></div><div class="ria-kpi"><span>Too early to judge</span><b>${ev.pending}</b></div></div>
      ${Object.keys(ev.by_rule || {}).length ? `<table class="ria-table"><thead><tr><th>Rule</th><th>Right</th><th>Wrong</th></tr></thead><tbody>${Object.entries(ev.by_rule).map(([k, v])=>`<tr><td>${riaEsc(k)}</td><td>${v.right}</td><td>${v.wrong}</td></tr>`).join('')}</tbody></table>` : ''}
      ${riaRulesHtml(d.evaluation.rules || [], d.admin)}</div>` : ''}
    ${riaMarketHtml(d.market, asm, d.admin)}
    <div class="card ria-sec"><h3>Compliance settings</h3>
      <p class="ria-note">The capacity in which recommendations are given, how long a risk profile stays valid, and whether a consent record is required when a recommendation is sent and answered.</p>
      <div class="ria-form"><label class="ria-lab">Capacity<select id="riaCsMode" ${d.admin ? '' : 'disabled'}>${Object.entries(cs.modes || {}).map(([k, v])=>`<option value="${riaEsc(k)}" ${cs.permission_mode === k ? 'selected' : ''}>${riaEsc(v)}</option>`).join('')}</select></label>
        <label class="ria-lab">Risk profile valid (months)<input type="number" id="riaCsMonths" min="1" max="120" value="${riaEsc(cs.risk_profile_months || 24)}" ${d.admin ? '' : 'disabled'}></label>
        <label class="ria-check"><input type="checkbox" id="riaCsConsent" ${cs.require_consent === '1' ? 'checked' : ''} ${d.admin ? '' : 'disabled'}> Require a consent record</label>
        ${d.admin ? `<button class="ria-btn sm" onclick="riaSaveCompliance()">Save</button>` : ''}</div>
      <p class="ria-note">${riaEsc(cs.permission_note || '')}</p></div>`;
}
function riaAdviceRows(rows){
  return `<table class="ria-table"><thead><tr><th>Client</th><th>Status</th><th>Lines</th><th>Prepared</th><th>Review by</th><th></th></tr></thead><tbody>${rows.map(a=>`<tr>
    <td><b>${riaEsc(a.client_name || '')}</b>${a.scope === 'family' ? ' <span class="ria-type">family</span>' : ''}</td><td><span class="ria-status s-${riaEsc(a.status.replace(/\s/g, ''))}">${riaEsc(a.status)}</span></td>
    <td>${riaEsc(Object.entries(a.counts || {}).map(([k, v])=>v + ' ' + k.toLowerCase()).join(', '))}</td><td>${riaEsc(a.created_by_name || '')} · ${riaEsc(riaWhen(a.created))}</td>
    <td>${riaEsc(a.review_date || '—')}</td><td class="ria-acts"><button class="ria-btn sm" onclick="riaOpenAdvice('${riaEsc(a.id)}')">Open</button></td></tr>`).join('')}</tbody></table>`;
}
function riaRulesHtml(rules, admin){
  const cur = (rules[0] || {}).rules || {};
  const labels = {max_single_pct: 'Largest single holding (%)', crowded_funds: 'Funds in one category before consolidating', drift_band_pct: 'Equity drift band (points)',
    min_history_years: 'Minimum NAV history to judge (years)', review_days: 'Review after (days)'};
  return `<h4>Rule thresholds — version ${riaEsc((rules[0] || {}).version || 1)}</h4>
    <div class="ria-form">${Object.keys(labels).map(k=>`<label class="ria-lab">${labels[k]}<input type="number" step="0.5" id="riaRule_${k}" value="${riaEsc(cur[k] != null ? cur[k] : '')}" ${admin ? '' : 'disabled'}></label>`).join('')}</div>
    ${admin ? `<div class="ria-form"><input id="riaRuleNote" placeholder="Why — the evaluation this change rests on (required)"><button class="ria-btn sm primary" onclick="riaSaveRules()">Save as a new version</button></div>` : ''}
    ${rules.length > 1 ? `<div class="ria-note">Earlier: ${rules.slice(1, 6).map(r=>'v' + r.version + ' by ' + riaEsc(r.by) + ' (' + riaEsc((r.note || '').slice(0, 60)) + ')').join(' · ')}</div>` : ''}`;
}
function riaMarketHtml(m, asm, admin){
  if(!m) return '';
  return `<div class="card ria-sec"><div class="ria-row"><h3>Market data</h3>${admin ? `<button class="ria-btn sm" onclick="riaRefreshMarket(this)">Refresh AMFI NAVs now</button>` : ''}</div>
    <table class="ria-table"><thead><tr><th>Source</th><th>Last fetched</th><th>Coverage</th><th>Freshness</th></tr></thead><tbody>${(m.sources || []).map(s=>`<tr><td><b>${riaEsc(s.name)}</b><div class="ria-note">${riaEsc(s.url)}</div></td>
      <td>${riaEsc(s.lastOk ? riaWhen(s.lastOk) : 'not yet')}</td><td>${riaEsc(s.schemes != null ? s.schemes + ' schemes' : s.symbols != null ? s.symbols + ' symbols' : '')}</td><td>${riaEsc(s.freshness || '')}</td></tr>`).join('')}</tbody></table>
    ${(m.failures || []).length ? `<div class="ria-note">Recent failures: ${m.failures.slice(0, 5).map(f=>riaEsc(f.source + ' ' + f.what + ': ' + f.error)).join(' · ')}</div>` : ''}
    <h4>Assumptions</h4><p class="ria-note">RIA cannot read RBI or MOSPI live: these are kept by an administrator, with their source and date, and every projection states them.</p>
    <table class="ria-table"><thead><tr><th>Assumption</th><th>Value</th><th>Source</th><th>As of</th>${admin ? '<th></th>' : ''}</tr></thead><tbody>${Object.values(asm).map(x=>`<tr><td>${riaEsc(x.label)}</td>
      <td>${admin ? `<input type="number" step="0.1" id="riaAsm_${riaEsc(x.key)}" value="${riaEsc(x.value)}" class="ria-num">` : riaEsc(x.value)} ${riaEsc(x.unit)}</td>
      <td>${admin ? `<input id="riaAsmS_${riaEsc(x.key)}" value="${riaEsc(x.source || '')}">` : riaEsc(x.source || '')}</td><td>${admin ? `<input type="date" id="riaAsmD_${riaEsc(x.key)}" value="${riaEsc(x.as_of || '')}">` : riaEsc(x.as_of || '—')}</td>
      ${admin ? `<td><button class="ria-btn sm" onclick="riaSaveAssumption('${riaEsc(x.key)}')">Save</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}
async function riaSaveCompliance(){
  try{ await riaApi('POST', '/api/ria/compliance', {permission_mode: document.getElementById('riaCsMode').value, risk_profile_months: document.getElementById('riaCsMonths').value,
    require_consent: document.getElementById('riaCsConsent').checked ? '1' : '0'}); riaToast('Saved.'); riaLoadAdvisor(); }
  catch(e){ riaToast(e.message); }
}
async function riaSaveAssumption(k){
  try{ await riaApi('POST', '/api/ria/assumptions', {key: k, value: document.getElementById('riaAsm_' + k).value, source: document.getElementById('riaAsmS_' + k).value, as_of: document.getElementById('riaAsmD_' + k).value}); riaToast('Saved.'); }
  catch(e){ riaToast(e.message); }
}
async function riaSaveRules(){
  const keys = ['max_single_pct', 'crowded_funds', 'drift_band_pct', 'min_history_years', 'review_days'], rules = {};
  keys.forEach(k=>{ const v = document.getElementById('riaRule_' + k).value; if(v !== '') rules[k] = v; });
  try{ const j = await riaApi('POST', '/api/ria/rules', {rules, note: document.getElementById('riaRuleNote').value}); riaToast('Saved as version ' + j.version + '.'); riaLoadAdvisor(); }
  catch(e){ riaToast(e.message); }
}
async function riaEvaluate(btn){ if(btn){ btn.disabled = true; btn.textContent = 'Evaluating…'; } try{ await riaApi('POST', '/api/ria/evaluate'); }catch(e){ riaToast(e.message); } riaLoadAdvisor(); }
async function riaRunMonitor(btn){ if(btn){ btn.disabled = true; btn.textContent = 'Checking…'; } try{ const j = await riaApi('POST', '/api/ria/monitor/run'); riaToast(j.clients + ' client(s) checked, ' + j.alerts + ' new alert(s).'); }catch(e){ riaToast(e.message); } riaLoadAdvisor(); }
async function riaRefreshMarket(btn){ if(btn){ btn.disabled = true; btn.textContent = 'Refreshing…'; } try{ const j = await riaApi('POST', '/api/ria/market/refresh'); riaToast(j.ok ? 'AMFI NAVs refreshed (' + (j.rows || 0) + ' schemes).' : j.error); }catch(e){ riaToast(e.message); } riaLoadAdvisor(); }
async function riaResolveAlert(id){ try{ await riaApi('POST', '/api/ria/alerts/' + encodeURIComponent(id) + '/resolve'); }catch(e){ riaToast(e.message); } riaLoadAdvisor(); }

/* ---------- a question, answered in the chat ---------- */
async function riaChatAsk(q){
  const S = riaState();
  const turn = {role: 'assistant', kind: 'ria', busy: true, question: q, content: ''};
  ai.turns.push(turn);
  ai.wide = true;                       // charts and tables need the room
  aiDrawPanel();
  try{
    const r = await riaApi('POST', '/api/ria/analyze', {question: q, datasets: S.sel, internal: true});
    turn.result = r;
    turn.content = r.answer || '';     // what the chat model sees of it, if asked a follow-up
  }catch(e){ turn.error = e.message; turn.content = e.message; }
  turn.busy = false;
  S.runs = null;
  aiDrawPanel();
}
/* A follow-up chip or "Analyse this with charts": asked as if typed. */
function riaChatFollow(q){
  if(typeof ai !== 'object' || ai.busy) return;
  ai.turns.push({role: 'user', content: q});
  ai.view = null;
  riaChatAsk(q);
}
/* From an ordinary chat answer: run the same question on the data. */
function riaAskInPanel(q){ riaChatFollow(q); }
function riaChatCard(t){
  if(t.busy) return `<div class="ai-turn ai-bot ria-turn"><div class="ai-bubble ai-thinking"><span class="ai-dots" aria-hidden="true"><i></i><i></i><i></i></span>Reading the data and running the analysis…</div></div>`;
  if(t.error) return `<div class="ai-turn ai-bot ria-turn"><div class="ai-bubble ai-err">${riaEsc(t.error)}</div></div>`;
  return `<div class="ai-turn ai-bot ria-turn"><div class="ria in-chat">${riaResultHtml(t.result, true)}</div></div>`;
}

/* ---------- 📎 files in the chat ---------- */
function riaAttachedHtml(){
  const S = riaState(), ds = S.ds || [];
  const chosen = S.sel.map(id=>ds.find(d=>d.id === id) || {id, name: (S.refNames || {})[id] || 'file'});
  const refs = window.RiaKnow ? RiaKnow.chipHtml() : '';
  if(!chosen.length) return '<div id="riaAttached">' + refs + '</div>';
  return `<div id="riaAttached" class="ria-attached">${refs}<span>Analysing with:</span>${chosen.map(d=>`<span class="ria-chip on">📄 ${riaEsc(d.name)}
    <button title="Stop using this file" onclick="riaToggleSel('${riaEsc(d.id)}')">✕</button></span>`).join('')}
    <span class="ria-note">and the BOSS data you can see</span>${window.RiaKnow ? ' ' + RiaKnow.saveButtonHtml() : ''}</div>`;
}
function riaToggleSel(id){
  const S = riaState();
  S.sel = S.sel.includes(id) ? S.sel.filter(x=>x !== id) : S.sel.concat([id]);
  if(typeof aiDrawPanel === 'function') aiDrawPanel(); else riaDraw();
}
function riaChatUpload(file){
  if(!file || typeof ai !== 'object') return;
  if(window.RptTemplates) RptTemplates.keepFile(file);          // a sample report can be used as the format of a new one
  ai.turns.push({role: 'user', content: '📎 ' + file.name});
  const turn = {role: 'assistant', kind: 'ria-upload', name: file.name, pct: 0, content: ''};
  ai.turns.push(turn);
  aiDrawPanel();
  riaUpload(file, null, turn);
}
function riaUploadCard(t){
  if(t.error) return `<div class="ai-turn ai-bot"><div class="ai-bubble ai-err">${riaEsc(t.error)}</div></div>`;
  if(!t.result) return `<div class="ai-turn ai-bot"><div class="ai-bubble">Reading ${riaEsc(t.name)}… <span class="ria-bar"><i data-up="${riaEsc(t.name)}" style="width:${Math.round((t.pct || 0) * 100)}%"></i></span></div></div>`;
  return `<div class="ai-turn ai-bot ria-turn"><div class="ria in-chat">${riaIngestSummary(t.result, true)}</div></div>`;
}

/* ---------- upload ---------- */
function riaUpload(file, datasetId, turn){
  if(!file) return;
  const S = riaState();
  const done = ()=>{ if(turn && typeof aiDrawPanel === 'function') aiDrawPanel(); else riaDraw(); };
  if(file.size > 100 * 1024 * 1024){
    const err = 'The file is larger than 100 MB.';
    if(turn){ turn.error = err; turn.content = err; } else S.upload = {name: file.name, error: err};
    return done();
  }
  if(!turn){ S.upload = {name: file.name, pct: 0}; riaDraw(); }
  const x = new XMLHttpRequest();
  x.open('POST', '/api/ria/datasets');
  const h = riaHeaders({'Content-Type': 'application/octet-stream', 'X-RIA-Filename': encodeURIComponent(file.name), 'X-RIA-Mime': file.type || ''});
  if(datasetId) h['X-RIA-Dataset'] = datasetId;
  Object.keys(h).forEach(k=>x.setRequestHeader(k, h[k]));
  x.upload.onprogress = (e)=>{
    if(!e.lengthComputable) return;
    const pct = e.loaded / e.total;
    if(turn) turn.pct = pct; else S.upload.pct = pct;
    const b = document.querySelector(turn ? '.ria-bar i[data-up]' : '.ria-bar i'); if(b) b.style.width = Math.round(pct * 100) + '%';
  };
  x.onload = ()=>{
    let j = {};
    try{ j = JSON.parse(x.responseText); }catch(e){}
    if(x.status !== 200){
      const err = j.error || ('The upload failed (' + x.status + ').');
      if(turn){ turn.error = err; turn.content = err; } else S.upload = {name: file.name, error: err};
      return done();
    }
    if(turn){ turn.result = j; turn.content = 'Read ' + file.name + '.'; } else S.upload = {name: file.name, done: true, result: j};
    if(turn && j.dataset && window.RptTemplates) RptTemplates.keepFile(file, j.dataset.id);
    if(j.dataset){ S.recent = S.recent || {}; S.recent[j.dataset.id] = Date.now(); }
    if(j.dataset && !S.sel.includes(j.dataset.id)) S.sel = S.sel.concat([j.dataset.id]);
    if(datasetId && S.detail) riaOpenDataset(datasetId);
    riaLoadDatasets().then(done);
  };
  x.onerror = ()=>{
    const err = 'The upload did not reach the server.';
    if(turn){ turn.error = err; turn.content = err; } else S.upload = {name: file.name, error: err};
    done();
  };
  x.send(file);
}
function riaIngestSummary(r, inChat){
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
  const ask = inChat ? 'riaChatFollow' : 'riaChatFollow';
  const tries = t ? ['Analyse this file and generate a report', 'Show the trend over time', 'Are there unusual values or data problems?'] : r.words ? ['Summarise this document and its sentiment'] : [];
  return `<div class="ria-ingest">${parts.map(p=>`<div>${p}</div>`).join('')}
    ${ch && ch.insights && ch.insights.length ? `<div class="ria-ingest-ch"><b>Compared with the previous version:</b><ul>${ch.insights.map(i=>`<li>${riaEsc(i.text)}</li>`).join('')}</ul></div>` : ''}
    ${tries.length ? `<div class="ria-ingest-ask">${inChat ? 'Ask about it — or try: ' : 'Try: '}${tries.map(e=>`<button class="ria-chip" onclick="${ask}(${riaEsc(JSON.stringify(e))})">${riaEsc(e)}</button>`).join(' ')}</div>` : ''}
    ${inChat && window.RiaKnow ? `<div class="ria-ingest-ask">Keep it for later conversations: ${RiaKnow.saveButtonHtml()}</div>` : ''}</div>`;
}

/* ---------- the result ---------- */
function riaResultHtml(r, inChat){
  const S = riaState();
  const ex = (S.explains || {})[r.id];
  const res = r.resolved || {};
  const chips = [r.table && ['Data', r.table], res.measure && ['Figure', res.measure], res.dim && ['Grouped by', res.dim], res.date && ['Date', res.date]].filter(Boolean);
  let chartN = 0, tableN = 0;
  const blocks = (r.blocks || []).map(b=>{
    if(b.type === 'heading') return `<h3 class="ria-h">${riaEsc(b.text)}</h3>`;
    if(b.type === 'kpis') return riaKpisHtml(b);
    if(b.type === 'chart') return riaChartCard(b.chart, r.id + '-c' + (chartN++));
    if(b.type === 'table') return riaxTableHtml(b, tableN++, r.id);
    if(b.type === 'recs') return riaRecsHtml(b, false);
    return '';
  }).join('');
  const sources = r.sources || [];
  return `<section class="ria-result">
    <div class="card ria-answer ${r.insufficient && r.insufficient.length && !(r.blocks || []).some(b=>b.type === 'chart') ? 'insufficient' : ''}">
      ${inChat ? '' : `<div class="ria-answer-q">${riaEsc(r.question)}</div>`}
      <div class="ria-answer-a">${riaEsc(r.answer || 'No answer could be computed.')}</div>
      ${chips.length ? `<div class="ria-resolved">${chips.map(([k, v])=>`<span><i>${k}</i> ${riaEsc(v)}</span>`).join('')}</div>` : ''}
      <div class="ria-actions">
        <a class="ria-btn sm" href="/api/ria/runs/${encodeURIComponent(r.id)}/report.html" target="_blank" rel="noopener" onclick="return riaDownload(event, this.href)">⬇ Report (HTML / print to PDF)</a>
        ${(r.blocks || []).some(b=>b.type === 'table') ? `<a class="ria-btn sm" href="/api/ria/runs/${encodeURIComponent(r.id)}/tables.csv" onclick="return riaDownload(event, this.href)">⬇ Tables (CSV)</a>` : ''}
        ${typeof aiAvailable === 'function' && aiAvailable() ? `<button class="ria-btn sm" onclick="riaExplain('${riaEsc(r.id)}')" ${ex && ex.busy ? 'disabled' : ''}>✨ Explain with AI</button>` : ''}
        ${r.advice_payload && r.client ? `<button class="ria-btn sm primary" onclick="riaSaveAdvice('${riaEsc(r.id)}', true)" title="Saved with its evidence and sent to an approver">📝 Save & send for approval</button>
          <button class="ria-btn sm" onclick="riaSaveAdvice('${riaEsc(r.id)}', false)">Save as draft</button>` : ''}
      </div>
    </div>
    ${ex ? riaExplainHtml(ex) : (r.interpretation ? riaExplainHtml({text: r.interpretation}) : '')}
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
    ${(r.followups || []).length ? `<div class="ria-follow"><span>Ask next:</span>${r.followups.map(f=>`<button class="ria-chip" onclick="riaChatFollow(${riaEsc(JSON.stringify(f))})">${riaEsc(f)}</button>`).join('')}</div>` : ''}
    <div class="ria-foot">Run ${riaEsc(r.id)} · ${riaEsc(riaWhen(r.created))} · ${r.ms || 0} ms</div>
  </section>`;
}
function riaKpisHtml(b){
  return `${b.title ? `<h3 class="ria-h">${riaEsc(b.title)}</h3>` : ''}<div class="ria-kpis">${(b.items || []).map(i=>{
    const d = typeof i.delta === 'number' ? i.delta : null;
    return `<div class="ria-kpi"><span>${riaEsc(i.label)}</span><b class="${d === null ? '' : d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d !== null && d !== 0 ? (d > 0 ? '▲ ' : '▼ ') : ''}${riaEsc(i.value)}</b></div>`;
  }).join('')}</div>`;
}
function riaxTableHtml(b, n, rid){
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
  S.explains = S.explains || {};
  S.explains[rid] = {busy: true};
  const redraw = ()=>{ if(typeof aiDrawPanel === 'function') aiDrawPanel(); else riaDraw(); };
  redraw();
  try{
    const st = typeof aiRefreshStatus === 'function' ? await aiRefreshStatus(true) : {connectors: []};
    const conn = (st.connectors || []).find(c=>c.usable);
    if(!conn) throw new Error(typeof aiBlockedReason === 'function' ? aiBlockedReason() : 'No AI connector is available.');
    // The gateway picks the model (the active one, then its fallbacks).
    const j = await riaApi('POST', '/api/ria/runs/' + encodeURIComponent(rid) + '/explain', {connector: 'auto'});
    S.explains[rid] = {text: j.text, connector: j.connector, fallback: j.fallback};
  }catch(e){ S.explains[rid] = {error: e.message}; }
  redraw();
}
function riaExplainHtml(x){
  if(x.busy) return `<div class="card ria-ai"><span class="ria-spin"></span> The AI model is reading the computed results…</div>`;
  if(x.error) return `<div class="ria-alert warn">${riaEsc(x.error)}</div>`;
  return `<div class="card ria-ai"><div class="ria-ai-label">AI interpretation — written by an AI model from the computed results above. It is an interpretation, not source data; check it against the figures.</div>
    <div class="ria-ai-text">${riaEsc(x.text || '')}</div>
    ${x.connector ? `<div class="ria-note">Model: ${riaEsc(typeof aiModelName === 'function' ? aiModelName(x.connector) : x.connector)}${x.fallback ? ' — fallback, the active model was unavailable' : ''}</div>` : ''}</div>`;
}

/* ---------- charts (SVG; hover for values; a table view for every chart) ---------- */
function riaxFmt(v, unit){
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
    return `<div class="ria-legend">${(c.x || []).map((k, i)=>`<span><i style="background:${riaColor(i, c, k)}"></i>${riaEsc(k)} · ${riaxFmt(vals[i], c.unit)} (${Math.round((vals[i] || 0) / tot * 100)}%)</span>`).join('')}</div>`;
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
        stroke="var(--card)" stroke-width="2" data-tip="${riaEsc(c.x[i] + ': ' + riaxFmt(v, c.unit) + ' (' + Math.round(v / tot * 100) + '%)')}"/>`;
      a0 = a1;
    });
    out += `<text x="${cx}" y="${cy - 4}" text-anchor="middle" class="ria-donut-n">${riaxFmt(tot, c.unit)}</text><text x="${cx}" y="${cy + 16}" text-anchor="middle" class="ria-ax">total</text>`;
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
    for(let v = ny.lo; v <= ny.hi + 1e-9; v += ny.step) g += `<line x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}" class="ria-grid"/><text x="${L - 8}" y="${sy(v) + 4}" text-anchor="end" class="ria-ax">${riaxFmt(v)}</text>`;
    for(let v = nx.lo; v <= nx.hi + 1e-9; v += nx.step) g += `<text x="${sx(v)}" y="${H - B + 18}" text-anchor="middle" class="ria-ax">${riaxFmt(v)}</text>`;
    const dots = pts.map(p=>`<circle class="ria-hit" cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" r="4" fill="var(--ria-s1)" fill-opacity=".65" stroke="var(--card)" stroke-width="1"
      data-tip="${riaEsc((c.xLabel || 'x') + ' ' + riaxFmt(p[0]) + ' · ' + (c.yLabel || 'y') + ' ' + riaxFmt(p[1]))}"/>`).join('');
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
    for(let v = ny.lo; v <= ny.hi + 1e-9; v += ny.step) g += `<line x1="${sx(v)}" x2="${sx(v)}" y1="${T}" y2="${H - B}" class="ria-grid"/><text x="${sx(v)}" y="${H - 6}" text-anchor="middle" class="ria-ax">${riaxFmt(v, c.unit)}</text>`;
    const s = series[0] || {data: []};
    const bars = x.map((k, i)=>{
      const v = (s.data || [])[i] || 0, x0 = Math.min(sx(0), sx(v)), w = Math.max(1, Math.abs(sx(v) - sx(0))), y = T + i * bh + bh * 0.18;
      return `<text x="${L - 8}" y="${y + bh * 0.42}" text-anchor="end" class="ria-ax lab">${riaEsc(String(k).slice(0, 26))}</text>
        <rect class="ria-hit" x="${x0}" y="${y}" width="${w}" height="${bh * 0.64}" rx="3" fill="${v < 0 ? 'var(--ria-neg)' : 'var(--ria-s1)'}" data-tip="${riaEsc(k + ': ' + riaxFmt(v, c.unit))}"/>
        <text x="${(v < 0 ? x0 - 6 : x0 + w + 6)}" y="${y + bh * 0.42}" text-anchor="${v < 0 ? 'end' : 'start'}" class="ria-ax val">${riaxFmt(v, c.unit)}</text>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="ria-svg" role="img" aria-label="${riaEsc(c.title)}">${g}<line x1="${sx(0)}" x2="${sx(0)}" y1="${T}" y2="${H - B}" class="ria-base"/>${bars}</svg>`;
  }
  const L = 74, R = 16, T = 12, B = x.length > 8 ? 64 : 40, n = x.length;
  const sy = v=>T + (ny.hi - v) / (ny.hi - ny.lo) * (H - T - B);
  let g = '';
  for(let v = ny.lo; v <= ny.hi + 1e-9; v += ny.step) g += `<line x1="${L}" x2="${W - R}" y1="${sy(v).toFixed(1)}" y2="${sy(v).toFixed(1)}" class="ria-grid"/><text x="${L - 8}" y="${(sy(v) + 4).toFixed(1)}" text-anchor="end" class="ria-ax">${riaxFmt(v, c.unit)}</text>`;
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
          fill="${riaColor(si, c, s.name)}" data-tip="${riaEsc(lab + ' · ' + (series.length > 1 ? s.name + ': ' : '') + riaxFmt(v, c.unit))}"/>`;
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
      const tip = series.filter(s=>!s.points).map(s=>{ const v = (s.data || [])[i]; return v === null || v === undefined ? null : (s.band === 'low' ? 'Likely low' : s.band === 'high' ? 'Likely high' : s.name) + ': ' + riaxFmt(v, c.unit); }).filter(Boolean);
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
    html = `<table class="ria-table"><thead><tr><th>${riaEsc(c.xLabel || 'x')}</th><th>${riaEsc(c.yLabel || 'y')}</th></tr></thead><tbody>${((c.series[0] || {}).points || []).slice(0, 200).map(p=>`<tr><td class="n">${riaxFmt(p[0])}</td><td class="n">${riaxFmt(p[1])}</td></tr>`).join('')}</tbody></table>`;
  } else {
    html = `<table class="ria-table"><thead><tr><th></th>${c.series.map(s=>`<th>${riaEsc(s.name)}</th>`).join('')}</tr></thead><tbody>${(c.x || []).map((k, i)=>`<tr><td>${riaEsc(k)}</td>${c.series.map(s=>`<td class="n">${riaxFmt((s.data || [])[i], c.unit)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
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
  /* Only files gone from the list leave the selection — not a document of a saved reference
     (somebody else's upload, never in this list) and not one uploaded while this list was on its way. */
  S.sel = S.sel.filter(id=>(S.ds || []).some(d=>d.id === id) || (S.refNames || {})[id] || ((S.recent || {})[id] || 0) > Date.now() - 120000);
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
/* "Ask about it": the file is attached to the chat, and the chat is where you ask. */
function riaUseDataset(id){
  const S = riaState();
  if(!S.sel.includes(id)) S.sel = S.sel.concat([id]);
  riaBackToChat();
}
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
    ${d.cmp ? `<div class="ria-cmp">${(d.cmp.blocks || []).map((b, i)=>b.type === 'kpis' ? riaKpisHtml(b) : b.type === 'table' ? riaxTableHtml(b, i, '') : '').join('')}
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
/* A past analysis, brought back into the chat. */
async function riaOpenRun(id){
  try{
    const r = await riaApi('GET', '/api/ria/runs/' + encodeURIComponent(id));
    ai.turns.push({role: 'user', content: r.question});
    ai.turns.push({role: 'assistant', kind: 'ria', result: r, question: r.question, content: r.answer || ''});
    ai.wide = true;
    riaBackToChat();
  }catch(e){ riaToast(e.message); }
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
      <td class="n">${riaxFmt((m.metrics || {}).mae)}</td><td class="n">${(m.metrics || {}).mape !== null && (m.metrics || {}).mape !== undefined ? Math.round(m.metrics.mape) + '%' : '—'}</td>
      <td class="n">${m.periods}</td><td>${riaEsc(riaWhen(m.trained))}</td>
      <td>${String(m.key).indexOf('boss:') === 0 ? '' : `<button class="ria-btn sm" onclick="riaRetrain(${riaEsc(JSON.stringify(m.key))})">Retrain</button>`}</td></tr>`; }).join('')}</tbody></table></div>`}</div>`;
}
async function riaRetrain(key){
  try{
    const j = await riaApi('POST', '/api/ria/retrain', {key});
    riaToast(j.ok ? `Retrained: ${j.method}, typical miss ${riaxFmt(j.mae)}${j.previous ? ' (was ' + riaxFmt(j.previous.mae) + ')' : ''}.` : (j.message || 'Could not retrain.'));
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
