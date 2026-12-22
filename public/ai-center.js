/* =====================================================================
   RIA AI / LEXI — AI CONTROL CENTER (Setup → AI Control Center)

   The page half of ai-platform.js. Two jobs:

   1. Make the assistant behave as configured: the routing rules, the
      prompts, which features this person may use, the policy numbers, the
      built-in SOPs that are switched off. Read from /api/ai/platform/public
      and applied at the moment of use; the server enforces all of it again.

   2. The administration screens: models, engines, routing, knowledge base,
      data sources, features & access, prompts, financial configuration,
      integrations, usage and logs. Every change is validated by the server,
      kept as a version and written to the audit log.
   ===================================================================== */

/* ---------------------------------------------------------------- config -- */
let aiCfg = null, aiCfgAt = 0;
const AIC_POLICY_DEFAULT = (typeof LEXI_TARGET !== 'undefined') ? {target: JSON.parse(JSON.stringify(LEXI_TARGET)), pe: LEXI_PE_BANDS_DEFAULT.slice()} : null;
async function aiCfgLoad(force){
  if(!force && aiCfg && Date.now() - aiCfgAt < 60000) return aiCfg;
  try{
    const r = await fetch('/api/ai/platform/public', {headers: typeof apiHeaders === 'function' ? apiHeaders() : {}});
    const j = r.ok ? await r.json() : null;
    if(j && j.ok){
      const before = JSON.stringify(((aiCfg||{}).knowledge||{}).disabledBuiltin || []);
      aiCfg = j; aiCfgAt = Date.now();
      aiCfgApplyFinance();
      if(before !== JSON.stringify((j.knowledge||{}).disabledBuiltin || []) && typeof _bossSopIndex !== 'undefined') _bossSopIndex = null;
    }
  }catch(e){ /* the server enforces everything; the page just behaves as before */ }
  return aiCfg;
}
/* The policy's numbers an administrator set (validated by the server):
   LEXI's signals and the advisor read the same values. */
function aiCfgApplyFinance(){
  if(!AIC_POLICY_DEFAULT || !aiCfg) return;
  const f = aiCfg.finance || {};
  Object.keys(AIC_POLICY_DEFAULT.target).forEach(p=>{ LEXI_TARGET[p] = JSON.parse(JSON.stringify((f.targets && f.targets[p]) || AIC_POLICY_DEFAULT.target[p])); });
  window.LEXI_PE_BANDS_DEFAULT = (f.peBands && f.peBands.length===4) ? f.peBands.slice() : AIC_POLICY_DEFAULT.pe.slice();
}
function aiCfgPrompt(key){ return aiCfg && aiCfg.prompts && aiCfg.prompts[key] ? aiCfg.prompts[key] : null; }
function aiCfgBuiltin(key){ return !aiCfg || !aiCfg.routing || (aiCfg.routing.builtins||{})[key] !== false; }
function aiFeatureOk(key){ return !aiCfg || !aiCfg.features || !aiCfg.features[key] || aiCfg.features[key].ok; }
function aiFeatureWhy(key){ return (aiCfg && aiCfg.features && aiCfg.features[key] && aiCfg.features[key].why) || 'That is not available for your account.'; }
const AI_ROUTE_OF_TARGET = {
  financial:'Financial Intelligence (RIA advisor)', portfolio:'Portfolio Analytics (RIA advisor)', market:'Market Intelligence (RIA advisor)',
  recommendation:'Recommendation Engine (RIA advisor)', business:'Business Intelligence (RIA analysis)', sentiment:'Sentiment Analysis (RIA analysis)',
  predictive:'Predictive Analytics (RIA analysis)', document:'Document Intelligence (RIA analysis)', report:'Report builder',
  knowledge:'BOSS Knowledge (SOPs & knowledge base)', conversation:'Conversation (active model)',
};
/* The first of the firm's own rules that matches, in priority order. */
function aiRouteRule(q){
  const rules = (aiCfg && aiCfg.routing && aiCfg.routing.rules) || [];
  const s = String(q||'').toLowerCase();
  const hasClient = typeof riaState === 'function' && !!riaState().client;
  for(const r of rules){
    if(r.enabled === false) continue;
    if(r.needsClient && !hasClient) continue;
    const kw = (r.keywords||[]).some(k=>{ const e = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return new RegExp('(^|[^\\p{L}\\p{N}])' + e + '($|[^\\p{L}\\p{N}])', 'iu').test(s); });
    let pt = false;
    if(r.pattern){ try{ pt = new RegExp(r.pattern, 'i').test(q); }catch(e){ pt = false; } }
    if(kw || pt) return r;
  }
  return null;
}
/* Whether the firm's uploaded documents have a passage for this question (false when the knowledge
   feature is off for this person, or on any error): they then come before the built-in SOP guides. */
async function aiFirmKnowledgeHas(q){
  if(typeof aiFeatureOk !== 'function' || !aiFeatureOk('knowledge')) return false;
  try{
    const r = await fetch('/api/ai/kb/search', {method:'POST', headers: Object.assign({'Content-Type':'application/json'}, apiHeaders()), body: JSON.stringify({q, n: 1})});
    const j = await r.json();
    return !!(j.ok && (j.hits || []).length);
  }catch(e){ return false; }
}
/* No chat model connected: the firm's documents still answer, as the
   passages themselves. */
async function aiKnowledgeOnly(q){
  if(!aiFeatureOk('knowledge')) return false;
  try{
    const r = await fetch('/api/ai/kb/search', {method:'POST', headers: Object.assign({'Content-Type':'application/json'}, apiHeaders()), body: JSON.stringify({q, n: 3})});
    const j = await r.json();
    if(!j.ok || !(j.hits||[]).length) return false;
    const seen = [];
    ai.turns.push({role:'assistant', route: AI_ROUTE.knowledge,
      content: 'No chat model is connected, so here are the passages from the firm’s documents that match your question:\n\n'
        + j.hits.map(h=>'**' + h.title + '** (' + h.category + ', v' + h.version + ')\n' + h.text.slice(0, 1200)).join('\n\n'),
      knowledge: j.hits.filter(h=>!seen.includes(h.id) && seen.push(h.id)).map(h=>({id:h.id, title:h.title, category:h.category, version:h.version}))});
    aiDrawPanel();
    return true;
  }catch(e){ return false; }
}
/* Loaded once the app is up, for a signed-in person who has RIA AI — never
   on a public client link (a signed-out page has nothing to ask). */
document.addEventListener('DOMContentLoaded', ()=>{
  let tries = 0;
  const t = setInterval(()=>{
    tries++;
    let ok = false;
    try{ ok = typeof aiAvailable === 'function' && typeof inPublicMode === 'function' && !inPublicMode() && aiAvailable(); }catch(e){ ok = false; }
    if(ok){ clearInterval(t); aiCfgLoad(true); }
    else if(tries > 20) clearInterval(t);
  }, 1500);
});

/* ----------------------------------------------------------- admin state -- */
const AIC = {data:null, loading:false, note:{}, kb:null, kbLoading:false, usage:null, audit:null, ria:null, market:null, promptKey:null, promptTest:null,
  ruleEdit:null, kbView:null, routeTest:null, kbTest:null, busy:false};
function aicRedraw(){ if(typeof currentView !== 'undefined' && currentView === 'settings') navigate('settings'); }
async function aicFetch(method, url, body){
  const r = await fetch(url, {method, headers: Object.assign({'Content-Type':'application/json'}, apiHeaders()), body: body === undefined ? undefined : JSON.stringify(body)});
  const j = await r.json().catch(()=>({ok:false, message:'The server did not answer.'}));
  if(!r.ok && j.ok !== false) j.ok = false;
  return j;
}
async function aicLoad(force){
  if(AIC.loading || (AIC.data && !force)) return;
  AIC.loading = true;
  const j = await aicFetch('GET', '/api/ai/platform');
  AIC.loading = false;
  if(j.ok) AIC.data = j; else AIC.loadError = j.message || 'Could not load the AI configuration.';
  aicRedraw();
}
function aicNeed(){
  if(!AIC.data){ aicLoad(); return `<div class="card">${AIC.loadError ? esc(AIC.loadError) : 'Loading the AI configuration…'}</div>`; }
  return '';
}
function aicNoteHtml(k){ const n = AIC.note[k]; return n ? `<div class="small-note" id="aicNote_${k}" style="margin-top:8px;color:var(--${n.ok?'ok':'danger'})">${esc(n.text)}</div>` : ''; }
function aicHead(title, intro){
  return `<div class="card"><div class="section-title" style="margin-top:0">${esc(title)}</div><div class="small-note" style="margin:0">${intro}</div>
    <div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap">${AIC_TABS.map(([k,l])=>`<button class="btn sm ${settingsTab===k?'primary':'ghost'}" onclick="openSetupScreen('${k}')">${esc(l)}</button>`).join('')}</div></div>`;
}
const AIC_TABS = [['aicmodels','Models'],['aicengines','Engines'],['aicrouting','Routing'],['aicknowledge','Knowledge Base'],['aicsources','Data Sources'],
  ['aicfeatures','Features & Access'],['aicprompts','Prompts'],['aicfinance','Financial'],['aicintegrations','Integrations'],['aicusage','Usage'],['aiclogs','Logs & History']];
/* Save one section: the server validates, versions and audits it. */
async function aicSave(section, value, noteKey){
  const reason = prompt('Why are you making this change? (kept in the version history)', '') ;
  if(reason === null) return;
  AIC.busy = true; aicRedraw();
  const j = await aicFetch('PUT', '/api/ai/platform/' + section, {value, reason});
  AIC.busy = false;
  if(j.ok){ AIC.data = j; AIC.note[noteKey||section] = {ok:true, text: j.unchanged ? 'Nothing changed.' : 'Saved as version ' + j.ver + '. It applies to the next question.'}; aiCfgAt = 0; aiCfgLoad(true); }
  else AIC.note[noteKey||section] = {ok:false, text: j.message || 'Not saved.'};
  aicRedraw();
}
const aicChk = (id, on, label, extra) => `<label style="display:inline-flex;gap:6px;align-items:center;margin-right:12px"><input type="checkbox" id="${id}" ${on?'checked':''} style="width:auto" ${extra||''}>${esc(label)}</label>`;
const aicVal = (id) => { const e = document.getElementById(id); return e ? (e.type === 'checkbox' ? e.checked : e.value) : undefined; };

/* ---------------------------------------------------------------- models -- */
function renderAicModels(){
  const wait = aicNeed(); if(wait) return aicHead('AI Model Connections', '') + wait;
  if(!connState.loaded){ loadConnections().then(aicRedraw); return aicHead('AI Model Connections','') + '<div class="card">Loading connections…</div>'; }
  const S = AIC.data.sections, C = AIC.data.catalog;
  const defs = CONNECTOR_CATALOG.filter(d=>d.channel==='AI Model Connections').concat(aiDynDefs());
  const models = C.models;
  return aicHead('AI Model Connections', 'Connect providers, choose the active and fallback models, give tasks their own models and describe what each model can do. Keys are encrypted on the server; a public provider carries business data only after its privacy terms are verified.')
    + aiGatewayCardHtml()
    + defs.map(d=>connectorCard(d)).join('')
    + `<div class="card" id="aicAddModel"><div class="section-title" style="margin-top:0">Add a model connection</div>
        <div class="small-note" style="margin:0 0 8px">Any number of connections of a supported kind — a second Claude or Gemini account, a GPU server, an Azure or other OpenAI-compatible deployment. A provider with a new protocol needs development; one of these four kinds does not.</div>
        <div class="field-grid"><div class="field"><label>Name</label><input id="aicNewModelLabel" placeholder="e.g. Azure GPT (Mumbai)"></div>
          <div class="field"><label>Kind</label><select id="aicNewModelKind"><option value="openaicompat">OpenAI-compatible API (public)</option><option value="anthropic">Anthropic (Claude)</option>
            <option value="gemini">Google Gemini</option><option value="selfhosted">Your own model server (private)</option></select></div></div>
        <button class="btn primary sm" onclick="aicAddModel()">Add</button>${aicNoteHtml('addmodel')}</div>`
    + `<div class="card" id="aicTasks"><div class="section-title" style="margin-top:0">Models per task</div>
        <div class="small-note" style="margin:0 0 8px">A task can have its own models, tried first; the gateway’s active model and fallbacks stay behind them. Leave a task on “Gateway” to use the gateway.</div>
        <table class="tbl"><thead><tr><th>Task</th><th>First choice</th><th>Then</th></tr></thead><tbody>
        ${C.tasks.map(t=>{ const ch = S.tasks[t.key]||[]; const sel = (i)=>`<select id="aicTask_${t.key}_${i}"><option value="">${i?'—':'Gateway'}</option>${models.map(m=>`<option value="${esc(m.id)}" ${ch[i]===m.id?'selected':''} ${!m.usable && ch[i]!==m.id?'disabled':''}>${esc(m.name)}${m.usable?'':' — not ready'}</option>`).join('')}</select>`;
          return `<tr><td>${esc(t.label)}</td><td>${sel(0)}</td><td>${sel(1)}</td></tr>`; }).join('')}
        </tbody></table>
        <div class="section-title">What each model can do</div>
        <table class="tbl"><thead><tr><th>Model</th><th>Capabilities (comma separated)</th><th>Notes</th></tr></thead><tbody>
        ${models.map(m=>{ const x = (S.models.meta||{})[m.id] || {}; return `<tr><td>${esc(m.name)}</td><td><input id="aicCap_${esc(m.id)}" value="${esc((x.capabilities||[]).join(', '))}" placeholder="chat, long documents, Hindi"></td><td><input id="aicCapN_${esc(m.id)}" value="${esc(x.notes||'')}"></td></tr>`; }).join('')}
        </tbody></table>
        <div class="row" style="margin-top:8px"><button class="btn primary sm" ${AIC.busy?'disabled':''} onclick="aicSaveTasks()">Save task models</button><button class="btn sm" ${AIC.busy?'disabled':''} onclick="aicSaveCaps()">Save capabilities</button></div>
        ${aicNoteHtml('tasks')}${aicNoteHtml('models')}</div>`;
}
async function aicAddModel(){
  const j = await aicFetch('POST', '/api/ai/models', {label: aicVal('aicNewModelLabel'), kind: aicVal('aicNewModelKind')});
  AIC.note.addmodel = j.ok ? {ok:true, text:'Added. Open it below, fill in its address, model and key, then Save and Test Connection.'} : {ok:false, text:j.message};
  if(j.ok){ connState.byId[j.id] = j.connection; connState.openId = j.id; aiGw.loaded = false; await aicLoad(true); }
  aicRedraw();
}
function aicSaveTasks(){
  const v = {}; AIC.data.catalog.tasks.forEach(t=>{ v[t.key] = [0,1].map(i=>aicVal('aicTask_'+t.key+'_'+i)).filter(Boolean); });
  aicSave('tasks', v);
}
function aicSaveCaps(){
  const meta = {}; AIC.data.catalog.models.forEach(m=>{ meta[m.id] = {capabilities: aicVal('aicCap_'+m.id) || '', notes: aicVal('aicCapN_'+m.id) || ''}; });
  aicSave('models', {meta});
}
/* Added model connections, drawn with the same cards as the built-in ones. */
function aiDynDefs(){
  return Object.keys((typeof connState==='object' && connState.byId) || {}).filter(id=>/^aim-/.test(id)).map(id=>{
    const c = connState.byId[id], k = (c.config||{}).kind, name = (c.config||{}).label || id;
    if(k === 'anthropic') return Object.assign({}, connectorDef('claude'), {id, name, dynamic:true, desc:'An added Anthropic connection.'});
    if(k === 'gemini') return Object.assign({}, connectorDef('gemini'), {id, name, dynamic:true, desc:'An added Google Gemini connection.'});
    if(k === 'selfhosted') return Object.assign({}, connectorDef('bossai'), {id, name, dynamic:true, desc:'An added model server the firm runs.'});
    return Object.assign({}, connectorDef('openai'), {id, name, dynamic:true, desc:'An added OpenAI-compatible connection.'});
  });
}

/* --------------------------------------------------------------- engines -- */
function renderAicEngines(){
  const wait = aicNeed(); if(wait) return aicHead('AI Engines','') + wait;
  const S = AIC.data.sections.engines, C = AIC.data.catalog;
  if(!AIC.ria){ AIC.ria = {}; fetch('/api/ria/status', {headers: apiHeaders()}).then(r=>r.json()).then(j=>{ AIC.ria = j; aicRedraw(); }).catch(()=>{}); }
  const riaState2 = AIC.ria.state ? (AIC.ria.state === 'ready' ? '<span class="badge ok">RIA engine running</span>' : `<span class="badge warn">RIA engine: ${esc(AIC.ria.state)}${AIC.ria.error ? ' — ' + esc(AIC.ria.error) : ''}</span>`) : '';
  return aicHead('AI Engines', 'Each engine is a separate module. Switching one off stops every feature that needs it, for everyone, at the next question — the server refuses it too. The financial calculations inside the engines are not configurable here; their parameters are, under Financial.')
    + `<div class="card"><div class="between"><b>Engines</b>${riaState2}</div>
      <table class="tbl" id="aicEngines" style="margin-top:8px"><thead><tr><th>On</th><th>Engine</th><th>What it does</th><th>Needs</th><th>May read the knowledge base</th></tr></thead><tbody>
      ${C.engines.map(e=>`<tr data-engine="${e.key}"><td>${aicChk('aicEng_'+e.key, S[e.key].enabled, '')}</td><td><b>${esc(e.label)}</b></td><td class="small-note">${esc(e.desc)}</td>
        <td class="small-note">${e.dependsOn.map(d=>esc(C.engines.find(x=>x.key===d).label)).join(', ') || '—'}</td><td>${aicChk('aicEngKb_'+e.key, S[e.key].knowledge, '')}</td></tr>`).join('')}
      </tbody></table>
      <button class="btn primary sm" style="margin-top:8px" ${AIC.busy?'disabled':''} onclick="aicSaveEngines()">Save engines</button>${aicNoteHtml('engines')}</div>`;
}
function aicSaveEngines(){
  const v = {}; AIC.data.catalog.engines.forEach(e=>{ v[e.key] = {enabled: aicVal('aicEng_'+e.key), knowledge: aicVal('aicEngKb_'+e.key)}; });
  aicSave('engines', v);
}

/* --------------------------------------------------------------- routing -- */
function renderAicRouting(){
  const wait = aicNeed(); if(wait) return aicHead('Query Routing','') + wait;
  const R = AIC.data.sections.routing, C = AIC.data.catalog;
  const ed = AIC.ruleEdit;
  const tgt = (v)=>C.routeTargets.map(t=>`<option value="${t}" ${v===t?'selected':''}>${esc(AI_ROUTE_OF_TARGET[t]||t)}</option>`).join('');
  return aicHead('Query Routing', 'Your rules are checked first, in priority order (lowest number first); the first that matches decides where the question goes. Then the built-in classifiers, each of which you can switch off. Routing decides where a question is answered — never whether someone may see something: every engine checks the person’s access on the server.')
    + `<div class="card"><b>Built-in classifiers</b><div style="margin-top:6px">${C.builtinRoutes.map(b=>`<div>${aicChk('aicBuiltin_'+b.key, R.builtins[b.key], b.label)}</div>`).join('')}</div></div>`
    + `<div class="card"><div class="between"><b>Your routing rules (${R.rules.length})</b><button class="btn sm" onclick="AIC.ruleEdit={enabled:true,priority:100,keywords:[],target:'knowledge'};aicRedraw()">+ Add a rule</button></div>
      <table class="tbl" id="aicRules" style="margin-top:8px"><thead><tr><th>Priority</th><th>Rule</th><th>Matches</th><th>Goes to</th><th>On</th><th></th></tr></thead><tbody>
      ${R.rules.map((r,i)=>`<tr><td>${r.priority}</td><td><b>${esc(r.label)}</b>${r.needsClient?' <span class="badge info">client chosen</span>':''}</td>
        <td class="small-note">${esc((r.keywords||[]).join(', '))}${r.pattern?` <code>${esc(r.pattern)}</code>`:''}</td><td>${esc(AI_ROUTE_OF_TARGET[r.target]||r.target)}</td>
        <td>${r.enabled?'<span class="badge ok">On</span>':'<span class="badge muted">Off</span>'}</td>
        <td><button class="btn ghost sm" onclick="AIC.ruleEdit=Object.assign({i:${i}},AIC.data.sections.routing.rules[${i}]);aicRedraw()">Edit</button>
            <button class="btn ghost sm" onclick="aicRuleDelete(${i})">Remove</button></td></tr>`).join('') || '<tr><td colspan="6" class="small-note">No rules yet — the built-in classifiers decide.</td></tr>'}
      </tbody></table>
      ${ed ? `<div class="card" style="margin-top:10px;background:var(--bg)" id="aicRuleForm">
        <div class="field-grid"><div class="field"><label>Name</label><input id="aicRuleLabel" value="${esc(ed.label||'')}" placeholder="e.g. NRI questions to the knowledge base"></div>
          <div class="field"><label>Priority (lower first)</label><input id="aicRulePrio" type="number" value="${esc(ed.priority)}"></div></div>
        <div class="field"><label>Keywords (comma separated, any one matches)</label><input id="aicRuleKw" value="${esc((ed.keywords||[]).join(', '))}" placeholder="nri, fema, repatriation"></div>
        <div class="field"><label>Or a pattern (regular expression, optional)</label><input id="aicRulePat" value="${esc(ed.pattern||'')}" placeholder="\\b(nri|non[- ]resident)\\b"></div>
        <div class="field-grid"><div class="field"><label>Goes to</label><select id="aicRuleTarget">${tgt(ed.target)}</select></div>
          <div class="field"><label>Model task (optional)</label><select id="aicRuleTask"><option value="">Default</option>${C.tasks.map(t=>`<option value="${t.key}" ${ed.task===t.key?'selected':''}>${esc(t.label)}</option>`).join('')}</select></div></div>
        <div>${aicChk('aicRuleClient', ed.needsClient, 'Only when a client is chosen in RIA AI')} ${aicChk('aicRuleOn', ed.enabled!==false, 'On')}</div>
        <div class="row" style="margin-top:8px"><button class="btn primary sm" onclick="aicRuleKeep()">Keep this rule</button><button class="btn ghost sm" onclick="AIC.ruleEdit=null;aicRedraw()">Cancel</button></div>
        <div class="small-note">Rules are saved together with “Save routing”.</div></div>` : ''}
      <div class="row" style="margin-top:8px"><button class="btn primary sm" ${AIC.busy?'disabled':''} onclick="aicSaveRouting()">Save routing</button></div>${aicNoteHtml('routing')}</div>`
    + `<div class="card"><b>Try a question</b><div class="small-note" style="margin:4px 0 6px">Shows where a question would go with the rules above as saved.</div>
      <div class="row"><input id="aicRouteQ" placeholder="e.g. NRI client wants to repatriate funds" style="flex:1"><button class="btn sm" onclick="aicRouteTry()">Check</button></div>
      ${AIC.routeTest ? `<div class="small-note" id="aicRouteResult" style="margin-top:6px">${esc(AIC.routeTest)}</div>` : ''}</div>`;
}
let aicRulesDraft = null;
function aicRules(){ return aicRulesDraft || AIC.data.sections.routing.rules.slice(); }
function aicRuleKeep(){
  const ed = AIC.ruleEdit, rules = aicRules();
  const r = {id: ed.id, label: aicVal('aicRuleLabel'), priority: Number(aicVal('aicRulePrio'))||100, keywords: aicVal('aicRuleKw'), pattern: aicVal('aicRulePat'),
    target: aicVal('aicRuleTarget'), task: aicVal('aicRuleTask'), needsClient: aicVal('aicRuleClient'), enabled: aicVal('aicRuleOn')};
  if(ed.i !== undefined) rules[ed.i] = r; else rules.push(r);
  AIC.ruleEdit = null; aicRulesDraft = null;
  AIC.data.sections.routing = Object.assign({}, AIC.data.sections.routing, {rules: rules.map(x=>Object.assign({}, x, {keywords: Array.isArray(x.keywords) ? x.keywords : String(x.keywords||'').split(',').map(k=>k.trim()).filter(Boolean)}))});
  AIC.note.routing = {ok:true, text:'Kept — press “Save routing” to apply it.'};
  aicRedraw();
}
function aicRuleDelete(i){ const rules = AIC.data.sections.routing.rules.slice(); rules.splice(i,1); AIC.data.sections.routing = Object.assign({}, AIC.data.sections.routing, {rules}); AIC.note.routing = {ok:true, text:'Removed — press “Save routing” to apply it.'}; aicRedraw(); }
function aicSaveRouting(){
  const builtins = {}; AIC.data.catalog.builtinRoutes.forEach(b=>{ builtins[b.key] = aicVal('aicBuiltin_'+b.key); });
  aicSave('routing', {builtins, rules: AIC.data.sections.routing.rules});
}
async function aicRouteTry(){
  const q = aicVal('aicRouteQ') || '';
  await aiCfgLoad(true);
  const r = aiRouteRule(q);
  const chat = !!(typeof aiPickConnector==='function' && aiPickConnector());
  let where = r ? AI_ROUTE_OF_TARGET[r.target] + ' — rule “' + r.label + '”'
    : aiCfgBuiltin('advisor') && typeof riaWantsAdvisor==='function' && riaWantsAdvisor(q, chat) ? AI_ROUTE_OF_TARGET.financial + ' — built-in classifier'
    : aiCfgBuiltin('analysis') && typeof riaWantsAnalysis==='function' && riaWantsAnalysis(q, chat) ? AI_ROUTE_OF_TARGET.business + ' — built-in classifier'
    : aiCfgBuiltin('report') && typeof aiLooksLikeReport==='function' && aiLooksLikeReport(q) ? AI_ROUTE_OF_TARGET.report + ' — built-in classifier'
    : 'Conversation with BOSS knowledge (SOPs, knowledge base, records) — answered by the active model';
  AIC.routeTest = '“' + q + '” → ' + where;
  aicRedraw();
}

/* ------------------------------------------------------- knowledge base -- */
async function aicKbLoad(){
  if(AIC.kbLoading) return;
  AIC.kbLoading = true;
  const j = await aicFetch('GET', '/api/ai/kb');
  AIC.kbLoading = false;
  AIC.kb = j.ok ? j : {docs:[], error: j.message};
  aicRedraw();
}
function aicAudienceBoxes(prefix, chosen){
  const A = (AIC.kb && AIC.kb.audience) || AIC.data.catalog.audience;
  return A.map(a=>aicChk(prefix + a.key.replace(':','_'), (chosen||A.map(x=>x.key)).includes(a.key), a.label)).join('');
}
function aicEngineBoxes(prefix, chosen){
  const E = (AIC.kb && AIC.kb.engines) || [];
  const def = (AIC.kb && AIC.kb.defaultEngines) || [];
  return E.map(e=>aicChk(prefix + e.key, (chosen||def).includes(e.key), e.label)).join('');
}
const aicPick = (prefix, list) => list.filter(k=>aicVal(prefix + k.replace(':','_')));
function renderAicKnowledge(){
  const wait = aicNeed(); if(wait) return aicHead('Knowledge Base','') + wait;
  if(!AIC.kb){ aicKbLoad(); return aicHead('Knowledge Base','') + '<div class="card">Loading the knowledge base…</div>'; }
  const K = AIC.kb, docs = K.docs || [];
  const audKeys = (K.audience||[]).map(a=>a.key), engKeys = (K.engines||[]).map(e=>e.key);
  const off = new Set(AIC.data.sections.knowledge.disabledBuiltin || []);
  const v = AIC.kbView;
  return aicHead('Knowledge Base', 'SOPs, policies, workflows, manuals and technical notes the assistant answers from. Type the text or upload a file in any common format — PDF, Word (.docx), Excel, CSV, PowerPoint (.pptx), text, Markdown, HTML, RTF, OpenDocument, e-mail (.eml), JSON. The text is read out of the file, indexed straight away, and quoted by title when it answers. Each document says who may read it and which engines may use it; a person never gets an answer from a document outside their access.')
    + `<div class="card" id="aicKbAdd"><div class="section-title" style="margin-top:0">Add a document</div>
      <div class="field-grid"><div class="field"><label>Title</label><input id="aicKbTitle" placeholder="Taken from the file name if left blank"></div>
        <div class="field"><label>Category</label><select id="aicKbCat">${(K.categories||[]).map(c=>`<option ${c==='SOP'?'selected':''}>${esc(c)}</option>`).join('')}</select></div></div>
      <div class="field"><label>Tags (optional, comma separated)</label><input id="aicKbTags" placeholder="kyc, nominee, cams"></div>
      <div class="field"><label>Who may read it</label><div>${aicAudienceBoxes('aicKbAud_', null)}</div></div>
      <div class="field"><label>Which engines may use it</label><div>${aicEngineBoxes('aicKbEng_', null)}</div></div>
      <div class="field"><label>Upload files (one document each)</label><input type="file" id="aicKbFile" multiple accept=".pdf,.docx,.xlsx,.xlsm,.xls,.csv,.tsv,.pptx,.txt,.md,.html,.htm,.rtf,.odt,.ods,.odp,.eml,.json,.xml,.log"></div>
      <div class="field"><label>…or type / paste the text</label><textarea id="aicKbText" rows="6" placeholder="Step 1: …&#10;Step 2: …&#10;Documents: …&#10;TAT: …"></textarea></div>
      <button class="btn primary sm" id="aicKbAddBtn" ${AIC.busy?'disabled':''} onclick="aicKbAdd()">${AIC.busy?'Reading…':'Add to knowledge base'}</button>${aicNoteHtml('kb')}</div>`
    + `<div class="card"><div class="between"><b>Documents (${docs.length}) · ${K.parts||0} indexed passages</b></div>
      <div style="overflow-x:auto"><table class="tbl" id="aicKbDocs" style="margin-top:8px"><thead><tr><th>Title</th><th>Category</th><th>Version</th><th>Source</th><th>Size</th><th>Readers</th><th>Active</th><th></th></tr></thead><tbody>
      ${docs.map(d=>`<tr data-kb="${esc(d.id)}"><td><b>${esc(d.title)}</b>${(d.tags||[]).length?`<div class="small-note">${esc(d.tags.join(', '))}</div>`:''}</td><td>${esc(d.category)}</td><td>v${d.current}</td>
        <td class="small-note">${d.file ? esc(d.file) + ' (' + esc(d.kind) + ')' : 'typed text'}</td><td class="small-note">${Math.round((d.chars||0)/100)/10}k chars · ${d.parts} parts</td>
        <td class="small-note">${(d.audience||[]).length === audKeys.length ? 'Everyone with RIA AI' : esc((d.audience||[]).map(a=>((K.audience||[]).find(x=>x.key===a)||{}).label||a).join(', '))}</td>
        <td>${d.active?'<span class="badge ok">On</span>':'<span class="badge muted">Off</span>'}</td>
        <td style="white-space:nowrap"><button class="btn ghost sm" onclick="aicKbOpen('${esc(d.id)}')">Open</button>
          <button class="btn ghost sm" onclick="aicKbToggle('${esc(d.id)}',${!d.active})">${d.active?'Switch off':'Switch on'}</button>
          <button class="btn ghost sm" onclick="aicKbDelete('${esc(d.id)}')">Remove</button></td></tr>`).join('') || '<tr><td colspan="8" class="small-note">No documents yet.</td></tr>'}
      </tbody></table></div></div>`
    + (v ? aicKbViewHtml(v, audKeys, engKeys) : '')
    + `<div class="card"><b>Test the knowledge base</b><div class="small-note" style="margin:4px 0 6px">Ask as you would in the chat; shows the passages that would be given to the model (as you, an administrator, see them).</div>
      <div class="row"><input id="aicKbQ" placeholder="e.g. how do we update a nominee?" style="flex:1"><button class="btn sm" onclick="aicKbTry()">Search</button></div>
      ${AIC.kbTest ? `<div id="aicKbHits" style="margin-top:8px">${AIC.kbTest.length ? AIC.kbTest.map(h=>`<div class="card" style="margin:6px 0;padding:8px"><b>${esc(h.title)}</b> <span class="badge info">${esc(h.category)} · v${h.version} · part ${h.part} · score ${h.score}</span><div class="small-note" style="white-space:pre-wrap;margin-top:4px">${esc(h.text.slice(0,700))}</div></div>`).join('') : '<div class="small-note">Nothing in the knowledge base matches.</div>'}</div>` : ''}</div>`
    + `<div class="card"><div class="between"><b>Built-in SOPs and investment policy (${typeof BOSS_SOPS!=='undefined'?BOSS_SOPS.length:0})</b>
        <span class="small-note">Untick one to stop the assistant using it (for example when your own document replaces it).</span></div>
      <div class="field" style="margin-top:8px"><label>Passages per answer</label><input type="number" id="aicKbMax" min="1" max="12" value="${AIC.data.sections.knowledge.maxChunks}" style="width:90px"></div>
      <details><summary style="cursor:pointer">Show the list</summary><div style="columns:2;margin-top:6px">
      ${(typeof BOSS_SOPS!=='undefined'?BOSS_SOPS:[]).map(s=>`<div>${aicChk('aicSop_'+s.id, !off.has(s.id), s.t)}</div>`).join('')}</div></details>
      <button class="btn primary sm" style="margin-top:8px" ${AIC.busy?'disabled':''} onclick="aicSaveBuiltin()">Save</button>${aicNoteHtml('knowledge')}</div>`;
}
function aicKbViewHtml(v, audKeys, engKeys){
  const d = v.doc;
  return `<div class="card" id="aicKbView" style="border-left:3px solid var(--accent,#4c6ef5)"><div class="between"><b>${esc(d.title)}</b><button class="btn ghost sm" onclick="AIC.kbView=null;aicRedraw()">Close</button></div>
    <div class="field-grid" style="margin-top:8px"><div class="field"><label>Title</label><input id="aicKbETitle" value="${esc(d.title)}"></div>
      <div class="field"><label>Category</label><select id="aicKbECat">${(AIC.kb.categories||[]).map(c=>`<option ${c===d.category?'selected':''}>${esc(c)}</option>`).join('')}</select></div></div>
    <div class="field"><label>Tags</label><input id="aicKbETags" value="${esc((d.tags||[]).join(', '))}"></div>
    <div class="field"><label>Who may read it</label><div>${aicAudienceBoxes('aicKbEAud_', d.audience)}</div></div>
    <div class="field"><label>Which engines may use it</label><div>${aicEngineBoxes('aicKbEEng_', d.engines)}</div></div>
    <button class="btn primary sm" onclick="aicKbSaveMeta('${esc(d.id)}')">Save details</button>
    <div class="section-title">Versions</div>
    <table class="tbl"><thead><tr><th>Version</th><th>When</th><th>By</th><th>Source</th><th>Note</th><th></th></tr></thead><tbody>
    ${d.versions.slice().reverse().map(x=>`<tr><td>v${x.v}${x.v===d.current?' <span class="badge ok">current</span>':''}</td><td>${esc(fmtDate(x.at))}</td><td>${esc(x.by||'')}</td>
      <td class="small-note">${x.file ? esc(x.file) : 'typed text'} · ${Math.round((x.chars||0)/100)/10}k chars</td><td class="small-note">${esc(x.note||'')}</td>
      <td style="white-space:nowrap"><button class="btn ghost sm" onclick="aicKbOpen('${esc(d.id)}',${x.v})">View</button>
        ${x.v!==d.current?`<button class="btn ghost sm" onclick="aicKbRestore('${esc(d.id)}',${x.v})">Make current</button>`:''}
        ${x.file?`<a class="btn ghost sm" href="/api/ai/kb/${encodeURIComponent(d.id)}/file?v=${x.v}">Download</a>`:''}</td></tr>`).join('')}
    </tbody></table>
    <div class="section-title">Text of v${v.v} (what the assistant reads)</div>
    <textarea id="aicKbEText" rows="10" style="width:100%">${esc(v.text)}</textarea>
    <div class="row" style="margin-top:6px"><input id="aicKbENote" placeholder="What changed (kept with the version)" style="flex:1">
      <button class="btn sm" onclick="aicKbNewText('${esc(d.id)}')">Save the text as a new version</button></div>
    <div class="field" style="margin-top:6px"><label>…or upload a replacement file</label><input type="file" id="aicKbEFile" onchange="aicKbNewFile('${esc(d.id)}', this.files[0])"></div>
    ${aicNoteHtml('kbview')}</div>`;
}
async function aicKbAdd(){
  const K = AIC.kb;
  const meta = {title: aicVal('aicKbTitle') || '', category: aicVal('aicKbCat'), tags: aicVal('aicKbTags'),
    audience: aicPick('aicKbAud_', K.audience.map(a=>a.key)), engines: aicPick('aicKbEng_', K.engines.map(e=>e.key))};
  const files = Array.from((document.getElementById('aicKbFile')||{}).files || []);
  const text = (aicVal('aicKbText') || '').trim();
  if(!files.length && !text){ AIC.note.kb = {ok:false, text:'Choose a file or type the text.'}; return aicRedraw(); }
  if(!files.length && !meta.title){ AIC.note.kb = {ok:false, text:'Give typed text a title.'}; return aicRedraw(); }
  AIC.busy = true; aicRedraw();
  const done = [], failed = [];
  if(text){ const j = await aicFetch('POST', '/api/ai/kb', Object.assign({}, meta, {text})); (j.ok ? done : failed).push(j.ok ? j.doc.title : (meta.title + ': ' + j.message)); }
  for(const f of files){
    try{
      const r = await fetch('/api/ai/kb', {method:'POST', headers: Object.assign({'Content-Type':'application/octet-stream', 'X-KB-Filename': encodeURIComponent(f.name),
        'X-KB-Mime': f.type || 'application/octet-stream', 'X-KB-Meta': encodeURIComponent(JSON.stringify(Object.assign({}, meta, {title: files.length > 1 ? '' : meta.title}))) }, apiHeaders()), body: f});
      const j = await r.json();
      (j.ok ? done : failed).push(j.ok ? j.doc.title + ' (' + j.doc.kind + ', ' + j.doc.chars + ' characters)' : (f.name + ': ' + j.message));
    }catch(e){ failed.push(f.name + ': ' + e.message); }
  }
  AIC.busy = false;
  AIC.note.kb = {ok: !failed.length, text: (done.length ? 'Added: ' + done.join('; ') + '. ' : '') + (failed.length ? 'Not added — ' + failed.join('; ') : '')};
  AIC.kb = null; await aicKbLoad();
}
async function aicKbOpen(id, v){
  const j = await aicFetch('GET', '/api/ai/kb/' + encodeURIComponent(id) + (v ? '?v=' + v : ''));
  if(j.ok){ AIC.kbView = j; AIC.note.kbview = null; }
  aicRedraw();
  setTimeout(()=>{ const e = document.getElementById('aicKbView'); if(e) e.scrollIntoView({behavior:'smooth', block:'start'}); }, 50);
}
async function aicKbToggle(id, on){ const j = await aicFetch('PUT', '/api/ai/kb/' + encodeURIComponent(id), {active: on}); AIC.note.kb = {ok: j.ok, text: j.ok ? (on ? 'Switched on.' : 'Switched off — the assistant no longer uses it.') : j.message}; AIC.kb = null; aicKbLoad(); }
async function aicKbDelete(id){
  if(!confirm('Remove this document from the knowledge base? Its versions go with it.')) return;
  const j = await aicFetch('DELETE', '/api/ai/kb/' + encodeURIComponent(id));
  AIC.note.kb = {ok: j.ok, text: j.ok ? 'Removed.' : j.message}; if(AIC.kbView && AIC.kbView.doc.id === id) AIC.kbView = null;
  AIC.kb = null; aicKbLoad();
}
async function aicKbSaveMeta(id){
  const K = AIC.kb;
  const j = await aicFetch('PUT', '/api/ai/kb/' + encodeURIComponent(id), {title: aicVal('aicKbETitle'), category: aicVal('aicKbECat'), tags: aicVal('aicKbETags'),
    audience: aicPick('aicKbEAud_', K.audience.map(a=>a.key)), engines: aicPick('aicKbEEng_', K.engines.map(e=>e.key))});
  AIC.note.kbview = {ok: j.ok, text: j.ok ? 'Saved.' : j.message};
  if(j.ok){ AIC.kbView.doc = j.doc; AIC.kb = null; await aicKbLoad(); } else aicRedraw();
}
async function aicKbNewText(id){
  const j = await aicFetch('POST', '/api/ai/kb/' + encodeURIComponent(id) + '/content', {text: aicVal('aicKbEText'), note: aicVal('aicKbENote')});
  AIC.note.kbview = {ok: j.ok, text: j.ok ? 'Saved as version ' + j.doc.current + '.' : j.message};
  if(j.ok){ AIC.kb = null; await aicKbLoad(); aicKbOpen(id); } else aicRedraw();
}
async function aicKbNewFile(id, f){
  if(!f) return;
  AIC.note.kbview = {ok:true, text:'Reading ' + f.name + '…'}; aicRedraw();
  const r = await fetch('/api/ai/kb/' + encodeURIComponent(id) + '/content', {method:'POST', headers: Object.assign({'Content-Type':'application/octet-stream',
    'X-KB-Filename': encodeURIComponent(f.name), 'X-KB-Mime': f.type || 'application/octet-stream', 'X-KB-Meta': encodeURIComponent(JSON.stringify({note: aicVal('aicKbENote') || 'Replaced with ' + f.name}))}, apiHeaders()), body: f});
  const j = await r.json().catch(()=>({ok:false, message:'The server did not answer.'}));
  AIC.note.kbview = {ok: j.ok, text: j.ok ? 'Replaced — now version ' + j.doc.current + '.' : j.message};
  if(j.ok){ AIC.kb = null; await aicKbLoad(); aicKbOpen(id); } else aicRedraw();
}
async function aicKbRestore(id, v){ const j = await aicFetch('POST', '/api/ai/kb/' + encodeURIComponent(id) + '/restore', {v}); AIC.note.kbview = {ok: j.ok, text: j.ok ? 'Version ' + v + ' is current again.' : j.message}; AIC.kb = null; await aicKbLoad(); aicKbOpen(id); }
async function aicKbTry(){ const j = await aicFetch('POST', '/api/ai/kb/search', {q: aicVal('aicKbQ') || ''}); AIC.kbTest = j.ok ? j.hits : []; aicRedraw(); }
function aicSaveBuiltin(){
  const off = (typeof BOSS_SOPS!=='undefined'?BOSS_SOPS:[]).filter(s=>!aicVal('aicSop_'+s.id)).map(s=>s.id);
  aicSave('knowledge', {disabledBuiltin: off, maxChunks: Number(aicVal('aicKbMax')) || 6});
}

/* ------------------------------------------------------------ data sources -- */
function renderAicSources(){
  const wait = aicNeed(); if(wait) return aicHead('Data Sources','') + wait;
  const S = AIC.data.sections.sources;
  if(!AIC.ria){ AIC.ria = {}; fetch('/api/ria/status', {headers: apiHeaders()}).then(r=>r.json()).then(j=>{ AIC.ria = j; aicRedraw(); }).catch(()=>{}); }
  if(!AIC.market){ AIC.market = {}; fetch('/api/ria/market', {headers: apiHeaders()}).then(r=>r.json()).then(j=>{ AIC.market = j; aicRedraw(); }).catch(()=>{}); }
  const tables = AIC.ria.tables || [];
  const feeds = (AIC.market && (AIC.market.feeds || AIC.market.sources)) || null;
  return aicHead('Data Sources', 'What the engines may read. Internal BOSS data is always read through each person’s own permissions (L1–L7, employee scope, module access); switching a source off here stops the engines reading it for anyone. Knowledge documents are managed under Knowledge Base; external APIs under Integrations.')
    + `<div class="card"><b>Internal BOSS data</b><div class="small-note" style="margin:4px 0 8px">${tables.length ? '' : 'Start the RIA engine (open RIA AI once) to list the sources.'}</div>
      <div style="columns:2">${tables.map(t=>`<div>${aicChk('aicSrc_'+t.key, (S.internal||{})[t.key] !== false, t.label)}</div>`).join('')}</div></div>`
    + `<div class="card"><b>Market data</b>
      <div class="field-grid" style="margin-top:6px"><div class="field"><label>Refresh market data every (hours, blank = only the engine’s own schedule)</label><input type="number" id="aicMktHours" min="1" max="168" value="${S.marketRefreshHours==null?'':S.marketRefreshHours}"></div>
        <div class="field"><label>&nbsp;</label>${aicChk('aicLiveMkt', S.liveMarket !== false, 'Allow live market prices in LEXI answers')}</div></div>
      ${AIC.market && Object.keys(AIC.market).length ? `<div class="small-note">Status: <code style="white-space:pre-wrap">${esc(JSON.stringify(AIC.market).slice(0, 600))}</code></div>` : ''}
      <button class="btn sm" onclick="aicFetch('POST','/api/ria/market/refresh',{}).then(j=>{AIC.note.sources={ok:j.ok!==false,text:j.ok!==false?'Market data refreshed.':(j.error||j.message)};AIC.market=null;aicRedraw();})">Refresh now</button></div>`
    + `<div class="card"><b>Other sources</b><div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">
        <button class="btn sm" onclick="openSetupScreen('aicknowledge')">Knowledge base documents</button>
        <button class="btn sm" onclick="openSetupScreen('apiconnectors')">API connectors</button>
        <button class="btn sm" onclick="aiTogglePanel();setTimeout(()=>riaTab('sources'),300)">RIA external sources (feeds, CSV/JSON URLs)</button></div></div>`
    + `<div class="card"><button class="btn primary sm" ${AIC.busy?'disabled':''} onclick="aicSaveSources()">Save data sources</button>${aicNoteHtml('sources')}</div>`;
}
function aicSaveSources(){
  const internal = {}; ((AIC.ria||{}).tables||[]).forEach(t=>{ internal[t.key] = aicVal('aicSrc_'+t.key); });
  Object.keys(AIC.data.sections.sources.internal||{}).forEach(k=>{ if(internal[k]===undefined) internal[k] = AIC.data.sections.sources.internal[k]; });
  const h = aicVal('aicMktHours');
  aicSave('sources', {internal, marketRefreshHours: h === '' ? null : Number(h), liveMarket: aicVal('aicLiveMkt')});
}

/* ------------------------------------------------------ features & access -- */
function renderAicFeatures(){
  const wait = aicNeed(); if(wait) return aicHead('Features & Access','') + wait;
  const F = AIC.data.sections.features, C = AIC.data.catalog;
  const users = (DB.team||[]).filter(t=>!t.deletedAt && t.adminFlags && t.adminFlags.useAiAssistant);
  return aicHead('AI Features & Access', 'Which capabilities exist, and for whom. A person first needs “Use the RIA AI Assistant” (Team Members); then each feature is offered to the groups ticked here. Administrators always have every feature that is switched on. The server refuses a feature the person may not use, whatever the page sends, and data is still limited to what the person may see.')
    + `<div class="card" style="overflow-x:auto"><table class="tbl" id="aicFeatures"><thead><tr><th>Feature</th><th>On</th>${C.audience.map(a=>`<th style="font-size:11px">${esc(a.label)}</th>`).join('')}</tr></thead><tbody>
      ${C.features.map(f=>`<tr data-feature="${f.key}"><td><b>${esc(f.label)}</b><div class="small-note">needs ${f.engines.map(e=>esc(C.engines.find(x=>x.key===e).label)).join(', ')}</div></td>
        <td>${aicChk('aicFeat_'+f.key, F[f.key].enabled, '')}</td>
        ${C.audience.map(a=>`<td>${aicChk('aicFeatA_'+f.key+'_'+a.key.replace(':','_'), (F[f.key].audience||[]).includes(a.key), '', a.key==='admins'?'disabled title="Administrators always have a feature that is on"':'')}</td>`).join('')}</tr>`).join('')}
      </tbody></table>
      <button class="btn primary sm" style="margin-top:8px" ${AIC.busy?'disabled':''} onclick="aicSaveFeatures()">Save features & access</button>${aicNoteHtml('features')}</div>`
    + `<div class="card"><b>People with RIA AI (${users.length})</b><div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px">${users.map(u=>`<span class="badge info">${esc(u.name)}</span>`).join('') || '<span class="small-note">Only administrators so far.</span>'}</div>
      <button class="btn sm" style="margin-top:8px" onclick="openSetupScreen('usermanagement')">Team Members & permissions</button></div>`;
}
function aicSaveFeatures(){
  const C = AIC.data.catalog, v = {};
  C.features.forEach(f=>{ v[f.key] = {enabled: aicVal('aicFeat_'+f.key), audience: C.audience.filter(a=>a.key==='admins' || aicVal('aicFeatA_'+f.key+'_'+a.key.replace(':','_'))).map(a=>a.key)}; });
  aicSave('features', v);
}

/* ----------------------------------------------------------------- prompts -- */
function aicBuiltinPromptText(key){
  if(key === 'answer_rules' && typeof BOSS_ANSWER_RULES !== 'undefined') return BOSS_ANSWER_RULES.trim();
  if(key === 'persona') return 'You are RIA AI, the B2C-focused financial education and investor-support assistant inside Finowise BOSS, the wealth-management platform of ' + ((DB.config.company||{}).name || 'this firm') + '.\nB2C SERVICE MODE: Explain financial concepts, SIPs, mutual funds, risk, diversification, costs and planning in clear, customer-friendly language. Use only facts and records explicitly supplied in the current BOSS context; never claim to see an investor’s personal portfolio unless those exact records are present in the supplied context. Do not promise returns or issue unsupported buy/sell instructions. Encourage suitability review and a qualified advisor for personal decisions.';
  if(key === 'explain') return 'You explain the results of a data analysis to a business user at an Indian financial-services firm. Use ONLY the computed results given. Do not invent numbers, causes or data. If something cannot be concluded from them, say so. Write 4-8 short paragraphs or bullets: what the result means, what may explain it (clearly marked as possibilities), what to check next.';
  return '';
}
function renderAicPrompts(){
  const wait = aicNeed(); if(wait) return aicHead('Prompt Management','') + wait;
  const C = AIC.data.catalog, P = AIC.data.prompts || {};
  const key = AIC.promptKey || C.prompts[0].key;
  const def = C.prompts.find(p=>p.key===key) || C.prompts[0];
  const e = P[key] || {active:null, versions:[]};
  const act = e.active ? e.versions.find(x=>x.v===e.active) : null;
  const base = act ? act.text : (def.builtin ? aicBuiltinPromptText(key) : (def.def || ''));
  return aicHead('Prompt Management', 'Every instruction the models are given. Edit as a draft, test it against the live model, approve it, then activate it; an earlier approved version can be re-activated at any time (rollback), and “Use the default” returns to the built-in text. Every step is in the audit log. Prompts shape wording only: figures come from the engines, and permissions and compliance checks are not prompts.')
    + `<div class="card"><div class="field"><label>Prompt</label><select id="aicPromptKey" onchange="AIC.promptKey=this.value;AIC.promptTest=null;aicRedraw()">${C.prompts.map(p=>{ const x = P[p.key]; return `<option value="${esc(p.key)}" ${p.key===key?'selected':''}>${esc(p.label)}${x&&x.active?' — v'+x.active+' active':''}</option>`; }).join('')}</select></div>
      <div class="small-note">Applied ${def.where==='server'?'by the server to every request':def.where==='bridge'?'by RIA’s analysis service':'by the assistant in the page'}. Active: <b>${act ? 'version ' + act.v + ' (approved by ' + esc(act.approvedBy||'') + ')' : 'the default'}</b>.</div>
      <div class="field" style="margin-top:8px"><label>Text</label><textarea id="aicPromptText" rows="10" style="width:100%">${esc(base)}</textarea></div>
      <div class="row"><input id="aicPromptNote" placeholder="What this version changes" style="flex:1"><button class="btn primary sm" onclick="aicPromptDraft('${esc(key)}')">Save as draft</button>
        ${e.active?`<button class="btn ghost sm" onclick="aicPromptActivate('${esc(key)}', null)">Use the default</button>`:''}</div>
      ${aicNoteHtml('prompts')}</div>`
    + `<div class="card"><b>Versions</b><table class="tbl" id="aicPromptVersions" style="margin-top:6px"><thead><tr><th>Version</th><th>Status</th><th>By</th><th>Tests</th><th>Note</th><th></th></tr></thead><tbody>
      ${e.versions.slice().reverse().map(x=>`<tr><td>v${x.v}${x.v===e.active?' <span class="badge ok">active</span>':''}</td><td>${x.status==='approved'?'<span class="badge ok">approved</span>':'<span class="badge warn">draft</span>'}${x.approvedBy?'<div class="small-note">'+esc(x.approvedBy)+'</div>':''}</td>
        <td class="small-note">${esc(x.by||'')}<br>${esc(fmtDate(x.at))}</td><td class="small-note">${(x.tests||[]).length ? (x.tests||[]).slice(-1).map(t=>(t.ok?'passed':'failed')+' via '+esc(t.connector||'—')).join('') + ' (' + x.tests.length + ')' : '—'}</td>
        <td class="small-note">${esc(x.note||'')}</td>
        <td style="white-space:nowrap"><button class="btn ghost sm" onclick="aicPromptTest('${esc(key)}',${x.v})">Test</button>
          ${x.status!=='approved'?`<button class="btn ghost sm" onclick="aicPromptApprove('${esc(key)}',${x.v},false)">Approve</button><button class="btn sm" onclick="aicPromptApprove('${esc(key)}',${x.v},true)">Approve & activate</button>`
            : x.v!==e.active?`<button class="btn sm" onclick="aicPromptActivate('${esc(key)}',${x.v})">Activate</button>`:''}</td></tr>`).join('') || '<tr><td colspan="6" class="small-note">No versions yet — the default is in use.</td></tr>'}
      </tbody></table>
      <div class="field" style="margin-top:8px"><label>Test question</label><input id="aicPromptQ" placeholder="Introduce yourself in two sentences."></div>
      ${AIC.promptTest ? `<div class="card" id="aicPromptTest" style="margin-top:6px;white-space:pre-wrap">${AIC.promptTest.ok ? '<b>' + esc(AIC.promptTest.connector||'') + ':</b> ' + esc(AIC.promptTest.text) : '<span style="color:var(--danger)">' + esc(AIC.promptTest.message) + '</span>'}</div>` : ''}</div>`;
}
async function aicPromptDraft(key){
  const j = await aicFetch('POST', '/api/ai/platform/prompts/' + encodeURIComponent(key) + '/draft', {text: aicVal('aicPromptText'), note: aicVal('aicPromptNote')});
  AIC.note.prompts = {ok: j.ok, text: j.ok ? 'Saved as draft v' + j.v + '. Test it, then approve.' : j.message};
  if(j.ok) AIC.data = j; aicRedraw();
}
async function aicPromptTest(key, v){
  AIC.promptTest = {ok:true, text:'Asking the model…', connector:''}; aicRedraw();
  const j = await aicFetch('POST', '/api/ai/platform/prompts/' + encodeURIComponent(key) + '/test', {v, question: aicVal('aicPromptQ')});
  AIC.promptTest = j; await aicLoad(true);
}
async function aicPromptApprove(key, v, activate){
  const j = await aicFetch('POST', '/api/ai/platform/prompts/' + encodeURIComponent(key) + '/approve', {v, activate});
  AIC.note.prompts = {ok: j.ok, text: j.ok ? 'Approved' + (activate ? ' and active from the next question.' : '.') : j.message};
  if(j.ok){ AIC.data = j; aiCfgAt = 0; aiCfgLoad(true); } aicRedraw();
}
async function aicPromptActivate(key, v){
  const j = await aicFetch('POST', '/api/ai/platform/prompts/' + encodeURIComponent(key) + '/activate', {v});
  AIC.note.prompts = {ok: j.ok, text: j.ok ? (v === null ? 'Back to the default.' : 'Version ' + v + ' is active.') : j.message};
  if(j.ok){ AIC.data = j; aiCfgAt = 0; aiCfgLoad(true); } aicRedraw();
}

/* --------------------------------------------------------------- finance -- */
function renderAicFinance(){
  const wait = aicNeed(); if(wait) return aicHead('Financial Configuration','') + wait;
  const F = AIC.data.sections.finance, C = AIC.data.catalog;
  const base = AIC_POLICY_DEFAULT || {target:{}, pe:[]};
  const t = F.targets || base.target, pe = F.peBands || base.pe;
  return aicHead('Financial Configuration', 'The investment policy’s numbers, used by LEXI’s signals and by the RIA advisor alike. Every value is validated before it is applied (a mix must add up to 100, the strategic equity must sit inside its range, equity must not fall as risk rises, PE bands must rise) and every change is versioned. The calculations themselves are not configurable, and no setting here can bypass suitability or compliance checks.')
    + `<div class="card"><b>Strategic allocation by risk profile</b>${F.targets?' <span class="badge info">customised</span>':' <span class="badge muted">policy default</span>'}
      <table class="tbl" id="aicTargets" style="margin-top:6px"><thead><tr><th>Profile</th><th>Equity %</th><th>Debt %</th><th>Gold %</th><th>Equity allowed from %</th><th>to %</th></tr></thead><tbody>
      ${C.profiles.map(p=>{ const x = t[p] || {mix:[0,0,0], eq:[0,100]}; return `<tr><td><b>${esc(p)}</b></td>${[0,1,2].map(i=>`<td><input type="number" id="aicMix_${p}_${i}" value="${x.mix[i]}" style="width:80px"></td>`).join('')}${[0,1].map(i=>`<td><input type="number" id="aicEq_${p}_${i}" value="${x.eq[i]}" style="width:80px"></td>`).join('')}</tr>`; }).join('')}
      </tbody></table>
      <b style="display:block;margin-top:10px">Valuation zone PE bands (NIFTY 50)</b>${F.peBands?' <span class="badge info">customised</span>':' <span class="badge muted">policy default</span>'}
      <div class="small-note">Four rising numbers: below the first is Undervalued, then Attractive, Fair Value, Fair Value Plus, and above the last is Expensive. (A value set on Analytics for the live zone still takes precedence there.)</div>
      <div class="row" style="gap:6px;margin-top:4px">${[0,1,2,3].map(i=>`<input type="number" id="aicPe_${i}" value="${pe[i]}" style="width:80px">`).join('')}</div>
      <div class="row" style="margin-top:10px"><button class="btn primary sm" ${AIC.busy?'disabled':''} onclick="aicSaveFinance(false)">Save</button>
        <button class="btn ghost sm" ${AIC.busy?'disabled':''} onclick="aicSaveFinance(true)">Return to the policy defaults</button></div>${aicNoteHtml('finance')}</div>`
    + `<div class="card"><b>Advisor parameters kept by the RIA engine</b><div class="small-note" style="margin:4px 0 8px">Planning assumptions (returns, inflation, tax, macro figures with their source), recommendation rules (largest holding, funds per category, drift band, minimum history, review period) and compliance settings (capacity, risk-profile validity, consent) — each change saved with its reason as a new version.</div>
      <button class="btn sm" onclick="aiTogglePanel();setTimeout(()=>riaTab('advisor'),300)">Open the Advisor dashboard</button></div>`;
}
function aicSaveFinance(reset){
  if(reset) return aicSave('finance', {targets: null, peBands: null});
  const targets = {}; AIC.data.catalog.profiles.forEach(p=>{ targets[p] = {mix: [0,1,2].map(i=>Number(aicVal('aicMix_'+p+'_'+i))), eq: [0,1].map(i=>Number(aicVal('aicEq_'+p+'_'+i)))}; });
  aicSave('finance', {targets, peBands: [0,1,2,3].map(i=>Number(aicVal('aicPe_'+i)))});
}

/* ----------------------------------------------------------- integrations -- */
function renderAicIntegrations(){
  if(!connState.loaded){ loadConnections().then(aicRedraw); return aicHead('API & Integration Management','') + '<div class="card">Loading…</div>'; }
  const all = CONNECTOR_CATALOG.concat(aiDynDefs());
  return aicHead('API & Integration Management', 'Every integration uses the same framework: settings and an encrypted credential per connection, a real connection test, enable/disable, status, and an audit trail. AI models, mail, calendars, messaging and transaction platforms are under Connections; any other system’s REST API (bring data in, share data out) under API Connectors; event calls under Webhooks.')
    + `<div class="card"><table class="tbl" id="aicIntegrations"><thead><tr><th>Connection</th><th>Group</th><th>Status</th><th>Enabled</th><th>Last test</th></tr></thead><tbody>
      ${all.map(d=>{ const c = connOf(d.id); const l = connectorStatusLabel(c); return `<tr><td><b>${esc(d.name)}</b></td><td>${esc(d.channel)}</td><td><span class="badge ${connectorStatusTone(l)}">${esc(l)}</span></td><td>${c.enabled?'Yes':'No'}</td><td class="small-note">${c.lastTestAt?esc(fmtDate(c.lastTestAt))+' — '+(c.lastTestOk?'passed':'failed'):'—'}</td></tr>`; }).join('')}
      </tbody></table>
      <div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap"><button class="btn sm" onclick="openSetupScreen('integrations')">Connections</button><button class="btn sm" onclick="openSetupScreen('apiconnectors')">API Connectors</button>
        <button class="btn sm" onclick="openSetupScreen('webhooks')">Webhooks</button><button class="btn sm" onclick="openSetupScreen('aicmodels')">AI model connections</button></div></div>`;
}

/* ------------------------------------------------------------------ usage -- */
function renderAicUsage(){
  if(!AIC.usage){ AIC.usage = {days:[]}; aicFetch('GET', '/api/ai/usage?days=30').then(j=>{ AIC.usage = j.ok ? j : {days:[], error:j.message}; aicRedraw(); }); }
  const days = AIC.usage.days || [];
  const tot = (key) => { const o = {}; days.forEach(d=>Object.keys(d[key]||{}).forEach(k=>{ const x = o[k] = o[k] || {n:0, failed:0, inChars:0, outChars:0, ms:0}; const y = d[key][k]; x.n += y.n; x.failed += y.failed; x.inChars += y.inChars; x.outChars += y.outChars; x.ms += y.ms; })); return o; };
  const table = (title, o, nameOf) => { const max = Math.max(1, ...Object.values(o).map(x=>x.n)); return `<div class="card"><b>${title}</b><table class="tbl" style="margin-top:6px"><thead><tr><th></th><th>Requests</th><th></th><th>Failed</th><th>Avg time</th><th>Characters in / out</th></tr></thead><tbody>
    ${Object.keys(o).sort((a,b)=>o[b].n-o[a].n).map(k=>{ const x = o[k]; return `<tr><td>${esc(nameOf ? nameOf(k) : k)}</td><td>${x.n}</td><td style="width:30%"><div style="height:8px;border-radius:4px;background:var(--accent,#4c6ef5);width:${Math.round(100*x.n/max)}%"></div></td><td>${x.failed}</td><td>${x.n?Math.round(x.ms/x.n):0} ms</td><td class="small-note">${Math.round(x.inChars/1000)}k / ${Math.round(x.outChars/1000)}k</td></tr>`; }).join('') || '<tr><td colspan="6" class="small-note">Nothing yet.</td></tr>'}</tbody></table></div>`; };
  const n = days.reduce((a,d)=>a+d.n,0), f = days.reduce((a,d)=>a+d.failed,0), fb = days.reduce((a,d)=>a+(d.fallback||0),0);
  return aicHead('Usage Monitoring', 'Requests through the AI gateway, last 30 days: by model, by feature and by who asked. Counts and sizes only — never the content.')
    + `<div class="grid-kpi" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr))"><div class="kpi"><div class="num" id="aicUsageN">${n}</div><div class="lbl">Requests</div></div>
      <div class="kpi"><div class="num">${f}</div><div class="lbl">Failed</div></div><div class="kpi"><div class="num">${fb}</div><div class="lbl">Answered by a fallback</div></div></div>`
    + `<div class="card"><b>By day</b><table class="tbl" style="margin-top:6px"><thead><tr><th>Day</th><th>Requests</th><th>Failed</th><th>Fallback</th></tr></thead><tbody>${days.slice().reverse().map(d=>`<tr><td>${esc(d.day)}</td><td>${d.n}</td><td>${d.failed}</td><td>${d.fallback||0}</td></tr>`).join('') || '<tr><td colspan="4" class="small-note">Nothing yet.</td></tr>'}</tbody></table></div>`
    + table('By model', tot('byModel'), k=>typeof aiModelName==='function' ? aiModelName(k) : k) + table('By feature', tot('byFeature')) + table('By who asked', tot('byUser'))
    + `<button class="btn ghost sm" onclick="AIC.usage=null;aicRedraw()">Refresh</button>`;
}

/* ------------------------------------------------------- logs & history -- */
function renderAicLogs(){
  const wait = aicNeed(); if(wait) return aicHead('Logs & History','') + wait;
  if(!AIC.audit){ AIC.audit = []; aicFetch('GET', '/api/ai/gateway/audit?limit=300').then(j=>{ AIC.audit = j.ok ? j.rows : []; aicRedraw(); }); }
  const errs = AIC.audit.filter(r=>/failed|refused/.test(r.event));
  const H = AIC.data.history || [];
  const row = r => `<tr><td style="white-space:nowrap">${esc(fmtDate(r.at))} ${esc(String(r.at||'').slice(11,16))}</td><td>${esc(r.by||'')}</td><td>${esc(r.event)}</td><td class="small-note">${esc(typeof gwAuditDetail==='function' ? gwAuditDetail(r) : '')}</td></tr>`;
  return aicHead('Error Logs & Audit History', 'Configuration versions (restore any of them), errors and refusals, and the full AI audit trail. Nothing here contains a prompt, an answer, a key or a record.')
    + `<div class="card"><b>Configuration versions</b><table class="tbl" id="aicHistory" style="margin-top:6px"><thead><tr><th>Version</th><th>When</th><th>By</th><th>Section</th><th>Reason</th><th></th></tr></thead><tbody>
      ${H.map(h=>`<tr><td>${h.ver}</td><td>${esc(fmtDate(h.at))} ${esc(String(h.at).slice(11,16))}</td><td>${esc(h.by||'')}</td><td>${esc(h.section)}</td><td class="small-note">${esc(h.reason||'')}</td>
        <td><button class="btn ghost sm" onclick="aicRestore(${h.ver})">Restore this</button></td></tr>`).join('') || '<tr><td colspan="6" class="small-note">No changes yet — everything is at its default.</td></tr>'}
      </tbody></table>${aicNoteHtml('history')}</div>`
    + `<div class="card"><b>Errors and refusals (${errs.length})</b><table class="tbl" style="margin-top:6px"><thead><tr><th>When</th><th>Who</th><th>Event</th><th>Detail</th></tr></thead><tbody>${errs.slice(0,100).map(row).join('') || '<tr><td colspan="4" class="small-note">None.</td></tr>'}</tbody></table></div>`
    + `<div class="card"><b>AI audit trail</b><table class="tbl" id="aicAuditAll" style="margin-top:6px"><thead><tr><th>When</th><th>Who</th><th>Event</th><th>Detail</th></tr></thead><tbody>${AIC.audit.slice(0,300).map(row).join('') || '<tr><td colspan="4" class="small-note">Nothing yet.</td></tr>'}</tbody></table>
      <button class="btn ghost sm" style="margin-top:6px" onclick="AIC.audit=null;aicRedraw()">Refresh</button></div>`;
}
async function aicRestore(ver){
  if(!confirm('Put this section back as it was in version ' + ver + '? The current setting is kept in the history too.')) return;
  const j = await aicFetch('POST', '/api/ai/platform/restore', {ver});
  AIC.note.history = {ok: j.ok, text: j.ok ? 'Restored — saved as version ' + j.ver + '.' : j.message};
  if(j.ok){ AIC.data = j; aiCfgAt = 0; aiCfgLoad(true); } aicRedraw();
}

/* "Upload SOP files" on Setup → AI Assistant: straight into the knowledge
   base as SOPs, readable by everyone with RIA AI (change it there). */
async function aicQuickUpload(files){
  const out = document.getElementById('aiNoteUploadNote');
  const list = Array.from(files || []);
  if(!list.length) return;
  const done = [], failed = [];
  for(const f of list){
    if(out) out.textContent = 'Reading ' + f.name + '…';
    try{
      const r = await fetch('/api/ai/kb', {method:'POST', headers: Object.assign({'Content-Type':'application/octet-stream', 'X-KB-Filename': encodeURIComponent(f.name),
        'X-KB-Mime': f.type || 'application/octet-stream', 'X-KB-Meta': encodeURIComponent(JSON.stringify({category:'SOP'}))}, apiHeaders()), body: f});
      const j = await r.json();
      (j.ok ? done : failed).push(j.ok ? j.doc.title : f.name + ': ' + j.message);
    }catch(e){ failed.push(f.name + ': ' + e.message); }
  }
  AIC.kb = null;
  if(out){ out.style.color = failed.length ? 'var(--danger)' : 'var(--ok)';
    out.textContent = (done.length ? 'Added to the Knowledge Base: ' + done.join(', ') + '. RIA AI answers from them now. ' : '') + (failed.length ? 'Not added — ' + failed.join('; ') : ''); }
}
