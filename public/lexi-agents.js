/* LEXI — THE AGENTS, on the page.

   1. In the RIA AI chat: a message an agent's routing rules claim (or one
      addressed to it — "@business compare branches", "@lexi …") is sent to
      /api/lexi/run. The answer is a card: the agent, its steps, the result
      (tables, charts, lists), what was checked, and — for anything at level
      3 or above — the approval, with Approve / Reject for whoever may give it.
   2. Setup › AI Management: Agent Configuration, Agent Tools, Approvals
      (rules and the queue) and Agent Monitoring. Every change is saved
      through /api/ai/platform — validated, versioned and restorable like the
      rest of the AI configuration (ai-center.js) — and used by the next run.

   The page decides nothing about access: the server checks the person, the
   agent, every tool and every approval again. */
(function(){
'use strict';
const LX = {status: null, statusAt: 0, loading: null, draft: null, draftIdx: -1, queue: null, metrics: null, runs: null, routeTest: null, busy: false, note: {}};
const e = (s) => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
const md = (s) => (typeof aiFormat === 'function' ? aiFormat(s || '') : e(s).replace(/\n/g, '<br>'));
const hdrs = () => Object.assign({'Content-Type': 'application/json'}, typeof apiHeaders === 'function' ? apiHeaders() : {});
async function call(method, url, body){
  const r = await fetch(url, {method, headers: hdrs(), body: body === undefined ? undefined : JSON.stringify(body)});
  const j = await r.json().catch(() => ({}));
  if(!r.ok) return Object.assign({ok: false, status: r.status, message: j.error || j.message || ('HTTP ' + r.status)}, j, {ok: false});
  return Object.assign({ok: true}, j);
}

/* ------------------------------------------------------------ the chat -- */
async function status(force){
  if(!force && LX.status && Date.now() - LX.statusAt < 180000) return LX.status;
  if(LX.loading) return LX.loading;
  LX.loading = call('GET', '/api/lexi/status').then(j => { LX.loading = null; LX.status = j.ok ? j : {agents: [], enabled: false}; LX.statusAt = Date.now(); return LX.status; },
    () => { LX.loading = null; return {agents: [], enabled: false}; });
  return LX.loading;
}
/* The orchestrator's own scoring (lexi/orchestrator.py score), so the chat
   hands over exactly what the orchestrator would route. */
function score(a, text){
  const t = ' ' + String(text || '').toLowerCase() + ' ';
  const r = a.routing || {};
  let s = 0;
  (r.keywords || []).forEach(k => { k = String(k).toLowerCase().trim(); if(k && new RegExp('(^|[^a-z0-9])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])').test(t)) s += 2 + k.split(/\s+/).length; });
  (r.patterns || []).forEach(p => { try{ if(new RegExp(p, 'i').test(t)) s += 3; }catch(x){} });
  return s;
}
async function intent(q){
  const m = /^\s*@([a-z_]+)\b[:,]?\s*([\s\S]*)$/i.exec(q || '');
  const s = await status();
  if(!s || !s.enabled || !(s.agents || []).length) return null;
  if(m){
    const k = m[1].toLowerCase();
    if(k === 'lexi') return {agent: '', message: m[2] || q};
    const a = s.agents.find(x => x.id === k || String(x.name || '').toLowerCase().split(' ')[0] === k);
    return a ? {agent: a.id, message: m[2] || q} : null;
  }
  if(s.chatRouting === 'mention') return null;
  const best = s.agents.map(a => ({a, s: score(a, q)})).filter(x => x.s >= 3).sort((x, y) => y.s - x.s)[0];
  return best ? {agent: '', message: q, guess: best.a.id} : null;
}
async function chatRun(hit, q, context){
  const j = await call('POST', '/api/lexi/run', {message: hit.message || q, agent: hit.agent || '', context: context || {}});
  if(!j.ok){
    ai.turns.push({role: 'assistant', content: '⚠ ' + (j.message || 'LEXI did not answer.')});
    return {};
  }
  ai.turns.push(turnOf(j, hit.message || q));
  return {};
}
function turnOf(run, q){
  return {role: 'assistant', kind: 'lexi', run, q, content: ((run.answer || {}).title ? '**' + run.answer.title + '**\n' : '') + ((run.answer || {}).text || '')};
}
const STATUS = {done: ['Done', 'ok'], needs_approval: ['Waiting for approval', 'warn'], needs_input: ['Needs your answer', 'warn'], refused: ['Not allowed', 'bad'],
  error: ['Failed', 'bad'], no_agent: ['No agent', 'bad'], working: ['Working', 'warn']};
const STEP_ICON = {done: '✓', failed: '✗', refused: '⛔', skipped: '–', awaiting_approval: '⏸', rejected: '⛔', planned: '·', requested: '…'};
function money(v){ return typeof inr === 'function' ? inr(v) : '₹' + Math.round(v || 0).toLocaleString('en-IN'); }
function sectionHtml(s, ti, si){
  if(s.kind === 'action') return `<div class="lx-sec"><button class="btn primary sm" onclick="Lexi.act(${ti},${si})">${e(s.label || 'Do it')}</button></div>`;
  if(s.kind === 'table') return `<div class="lx-sec"><div class="lx-sec-t">${e(s.title)}</div><div class="table-wrap"><table class="tbl lx-tbl"><thead><tr>${(s.cols || []).map(c => `<th>${e(c)}</th>`).join('')}</tr></thead>
    <tbody>${(s.rows || []).map(r => `<tr>${r.map(c => `<td>${e(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  if(s.kind === 'kv') return `<div class="lx-sec"><div class="lx-sec-t">${e(s.title)}</div><table class="lx-kv">${(s.rows || []).map(r => `<tr><td>${e(r[0])}</td><td><b>${e(r[1])}</b></td></tr>`).join('')}</table></div>`;
  if(s.kind === 'list') return `<div class="lx-sec"><div class="lx-sec-t">${e(s.title)}</div><ul class="lx-list">${(s.items || []).map(i => `<li>${md(i)}</li>`).join('')}</ul></div>`;
  if(s.kind === 'text') return `<div class="lx-sec"><div class="lx-sec-t">${e(s.title)}</div><pre class="lx-pre">${e(s.text)}</pre></div>`;
  if(s.kind === 'chart'){
    const items = s.items || [], max = Math.max(1, ...items.map(i => Math.abs(Number(i.value) || 0)));
    return `<div class="lx-sec"><div class="lx-sec-t">${e(s.title)}</div><div class="lx-chart">${items.map(i => `<div class="lx-bar"><span class="lx-bar-l">${e(i.label)}</span>
      <span class="lx-bar-track"><span class="lx-bar-fill" style="width:${Math.round(100 * Math.abs(Number(i.value) || 0) / max)}%"></span></span><span class="lx-bar-v">${e(s.money ? money(i.value) : i.value)}</span></div>`).join('')}</div></div>`;
  }
  return '';
}
function mayDecide(run){
  const s = LX.status || {};
  const p = run.pending || {};
  if(run.canApprove) return true;
  if(s.admin) return true;
  if(p.approver === 'user' || p.approver === 'none') return true;   // the person who asked
  if(p.approver === 'approver') return !!s.approver;
  return false;
}
function turnHtml(t, ti){
  const run = t.run || {}, a = run.answer || {};
  const st = STATUS[run.status] || [run.status, 'warn'];
  const steps = (run.steps || []).filter(x => x.status !== 'planned' || run.status === 'needs_approval');
  const p = run.pending;
  const approvers = (LX.status && LX.status.approverLabels) || {};
  return `<div class="ai-turn ai-bot" data-ti="${ti}"><div class="lx-card" data-run="${e(run.id)}">
    <div class="lx-head"><span class="lx-agent">🤖 ${e((run.agent || {}).name || a.title || 'LEXI')}</span><span class="lx-st lx-${st[1]}">${e(st[0])}</span></div>
    ${a.narrative ? `<div class="lx-text">${md(a.narrative)}</div><div class="small-note lx-ai">Worded by AI${a.model ? ' (' + e(a.model) + ')' : ''} from BOSS’s own figures, below.</div>` : ''}
    ${a.text ? `<div class="lx-text">${md(a.text)}</div>` : ''}
    ${(a.options || []).length ? `<div class="lx-opts">${a.options.map((o, i) => `<button class="btn sm" onclick="Lexi.pick(${ti},${i})">${e(o.label)}</button>`).join('')}</div>` : ''}
    ${(a.sections || []).map((s, i) => sectionHtml(s, ti, i)).join('')}
    ${p ? `<div class="lx-approve"><div><b>⏸ ${e(p.label)}</b> — level ${e(p.level)}, needs ${e(approvers[p.approver] || p.approver)}.</div>
      ${(p.preview || []).length ? `<table class="lx-kv">${p.preview.map(r => `<tr><td>${e(r[0])}</td><td><b>${e(r[1] == null ? '' : r[1])}</b></td></tr>`).join('')}</table>` : ''}
      <div class="small-note" style="margin:4px 0">${e(p.description || '')}</div>
      <div class="row" style="gap:6px">${mayDecide(run) ? `<button class="btn primary sm" ${LX.busy ? 'disabled' : ''} onclick="Lexi.decide(${ti},'approve')">Approve</button>` : `<span class="small-note">Sent to whoever may approve it; it will be carried out when they do.</span>`}
        <button class="btn sm" ${LX.busy ? 'disabled' : ''} onclick="Lexi.decide(${ti},'reject')">${mayDecide(run) ? 'Reject' : 'Withdraw'}</button></div></div>` : ''}
    ${(a.validation || []).length ? `<div class="lx-val">${a.validation.map(v => `<div class="lx-v lx-v-${e(v.level)}">${v.level === 'error' ? '⚠' : v.level === 'warn' ? '△' : 'ℹ'} ${e(v.text)}</div>`).join('')}</div>` : ''}
    ${steps.length ? `<details class="lx-steps"><summary>${steps.length} step(s) · ${e(run.route || '')} · ${e(run.id)}</summary>${steps.map(x => `<div class="lx-step lx-s-${e(x.status)}">${STEP_ICON[x.status] || '·'} ${e(x.label)}${x.why ? ' <span class="small-note">— ' + e(x.why) + '</span>' : ''}
      <span class="small-note">${e(x.tool)} · L${e(x.level)}${x.ms ? ' · ' + e(x.ms) + 'ms' : ''}${x.note ? ' · ' + e(x.note) : ''}${x.error ? ' · ' + e(x.error) : ''}</span></div>`).join('')}</details>` : ''}
  </div></div>`;
}
/* An agent's action that the page carries out — a report prepared in the chat from today's records. */
async function act(ti, si){
  const t = ai.turns[ti], s = t && t.run && ((t.run.answer || {}).sections || [])[si], a = s && s.action;
  if(!a || !window.RptTemplates) return;
  if(a.type === 'report' && a.mode === 'update' && a.runId) return RptTemplates.againRun(a.runId);
  if(a.type === 'report' && a.templateId){
    const tpl = RptTemplates.byId(a.templateId);
    if(!tpl){ ai.turns.push({role: 'assistant', content: 'That template is no longer available to you.'}); return aiDrawPanel(); }
    await RptTemplates.prepare(tpl, a.subject, null, '');
    aiDrawPanel();
  }
}
async function decide(ti, decision){
  const t = ai.turns[ti];
  if(!t || !t.run || LX.busy) return;
  let note = '';
  if(decision === 'reject'){ note = prompt('Why? (optional — kept with the run)', ''); if(note === null) return; }
  LX.busy = true; aiDrawPanel();
  const j = await call('POST', '/api/lexi/runs/' + encodeURIComponent(t.run.id) + '/approve', {decision, note});
  LX.busy = false;
  if(j.ok) t.run = j; else ai.turns.push({role: 'assistant', content: '⚠ ' + (j.message || 'Not done.')});
  t.content = turnOf(t.run, t.q).content;
  aiDrawPanel();
}
async function pick(ti, i){
  const t = ai.turns[ti];
  const o = t && t.run && ((t.run.answer || {}).options || [])[i];
  if(!o || ai.busy) return;
  const last = (t.run.steps || []).filter(s => s.status === 'done').pop() || {};
  ai.turns.push({role: 'user', content: o.label});
  ai.busy = true; aiDrawPanel();
  const forClient = last.tool === 'boss.resolve_client';
  await chatRun({agent: (t.run.agent || {}).id || '', message: forClient ? t.q : t.q + ' — ' + o.label}, t.q, forClient ? {clientId: o.id} : {});
  ai.busy = false; aiDrawPanel();
}
/* A notification about an approval opens the run in the chat. */
async function openRun(id){
  if(typeof ai === 'undefined') return;
  if(!ai.open && typeof aiTogglePanel === 'function') aiTogglePanel();
  await status();
  const j = await call('GET', '/api/lexi/runs/' + encodeURIComponent(id));
  ai.turns.push(j.ok ? turnOf(j, j.message) : {role: 'assistant', content: '⚠ ' + (j.message || 'That run is not available to you.')});
  aiDrawPanel();
}

/* ------------------------------------------------- Setup › AI Management -- */
const TABS = [['lxagents', 'Agent Configuration'], ['lxtools', 'Agent Tools'], ['lxapprovals', 'Approvals'], ['lxmonitor', 'Agent Monitoring'], ['lxmarket', 'Knowledge, Market & Predictions']];
function head(title, intro){
  return `<div class="card"><div class="section-title" style="margin-top:0">${e(title)}</div><div class="small-note" style="margin:0">${intro}</div>
    <div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap">${TABS.map(([k, l]) => `<button class="btn sm ${settingsTab === k ? 'primary' : 'ghost'}" onclick="openSetupScreen('${k}')">${e(l)}</button>`).join('')}</div></div>`;
}
const note = (k) => (typeof aicNoteHtml === 'function' ? aicNoteHtml(k) : '');
const chk = (id, on, label, extra) => `<label class="lx-chk"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} ${extra || ''}>${e(label)}</label>`;
const val = (id) => { const x = document.getElementById(id); return x ? (x.type === 'checkbox' ? x.checked : x.value) : undefined; };
function cat(){ return (AIC.data.catalog || {}).lexi || {tools: [], levels: {}, approvers: {}, defaultAgents: []}; }
function toolDef(id){ return cat().tools.find(t => t.id === id) || {id, label: id, level: 1}; }
const redraw = () => (typeof aicRedraw === 'function' ? aicRedraw() : null);

/* ---- agents -- */
function renderAgents(){
  const wait = aicNeed(); if(wait) return head('Agent Configuration', '') + wait;
  const S = AIC.data.sections, C = AIC.data.catalog;
  const list = S.agents.list || [], o = S.orchestrator || {};
  const aud = Object.fromEntries((C.audience || []).map(x => [x.key, x.label]));
  return head('Agent Configuration', 'Each agent is a playbook: the tools it runs in order, the requests it answers, who may use it, its permission level, models, instructions and limits. Calculations are BOSS’s own and do not depend on the model; the model only words the answer. Saved changes are versioned (Setup › AI Control Center › Logs & History) and used by the next request.')
    + `<div class="card"><div class="section-title" style="margin-top:0">The orchestrator</div>
      ${chk('lxOrchOn', o.enabled !== false, 'LEXI agents are on')}${chk('lxOrchRoute', o.modelRouting !== false, 'When no rule matches, let a model choose the agent')}
      ${chk('lxOrchCompose', o.modelCompose !== false, 'Let a model word the answer from the calculated facts')}
      <div class="field" style="max-width:420px;margin-top:8px"><label>In the RIA AI chat</label><select id="lxOrchChat">
        <option value="auto" ${o.chatRouting !== 'mention' ? 'selected' : ''}>A request an agent’s rules match goes to the agent</option>
        <option value="mention" ${o.chatRouting === 'mention' ? 'selected' : ''}>Only when addressed — “@business …”, “@lexi …”</option></select></div>
      <button class="btn primary sm" ${AIC.busy ? 'disabled' : ''} onclick="Lexi.saveOrchestrator()">Save</button>${note('orchestrator')}</div>`
    + (LX.draft ? editorHtml() : '')
    + `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><div class="section-title" style="margin:0">Agents (${list.length})</div>
        <div class="row" style="gap:6px"><button class="btn sm primary" onclick="Lexi.edit(-1)">＋ Add an agent</button><button class="btn sm" onclick="Lexi.resetAgents()">Restore the built-in agents</button></div></div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Agent</th><th>On</th><th>Level</th><th>Tools</th><th>For</th><th>Model</th><th></th></tr></thead><tbody>
      ${list.map((a, i) => `<tr><td><b>${e(a.name)}</b><div class="small-note" style="margin:0">${e(a.id)} — ${e(a.description || '')}</div></td>
        <td>${a.enabled !== false ? '<span class="badge ok">On</span>' : '<span class="badge">Off</span>'}</td><td>L${e(a.maxLevel)}</td>
        <td class="small-note">${(a.tools || []).map(t => e(toolDef(t).label)).join(' → ')}</td>
        <td class="small-note">${(a.roles || []).length ? a.roles.map(r => e(aud[r] || r)).join(', ') : 'nobody'}</td>
        <td class="small-note">${a.useModel === false ? 'none' : (a.model || []).length ? a.model.map(m => e((C.models.find(x => x.id === m) || {}).name || m)).join(', ') : 'gateway'}</td>
        <td style="white-space:nowrap"><button class="btn sm" onclick="Lexi.edit(${i})">Edit</button> <button class="btn sm ghost" onclick="Lexi.toggleAgent(${i})">${a.enabled !== false ? 'Switch off' : 'Switch on'}</button></td></tr>`).join('')}
      </tbody></table></div>${note('agents')}</div>`
    + `<div class="card"><div class="section-title" style="margin-top:0">Which agent would answer?</div>
      <div class="row" style="gap:6px"><input id="lxRouteQ" placeholder="Compare the performance of all branches for the previous month" style="flex:1"><button class="btn sm" onclick="Lexi.tryRoute()">Check</button></div>
      ${LX.routeTest ? `<div class="small-note" style="margin-top:6px">${LX.routeTest}</div>` : ''}</div>`;
}
function editorHtml(){
  const a = LX.draft, C = AIC.data.catalog, S = AIC.data.sections;
  const tools = cat().tools;
  const others = (S.agents.list || []).filter((x, i) => i !== LX.draftIdx);
  return `<div class="card lx-editor" id="lxEditor"><div class="section-title" style="margin-top:0">${LX.draftIdx < 0 ? 'New agent' : 'Edit — ' + e(a.name)}</div>
    <div class="field-grid">
      <div class="field"><label>Id</label><input id="lxA_id" value="${e(a.id)}" ${LX.draftIdx >= 0 ? 'readonly' : ''} placeholder="e.g. insurance"></div>
      <div class="field"><label>Name</label><input id="lxA_name" value="${e(a.name)}"></div>
      <div class="field"><label>Permission level (highest tool it may run)</label><select id="lxA_level">${[1, 2, 3, 4, 5].map(l => `<option value="${l}" ${Number(a.maxLevel) === l ? 'selected' : ''}>L${l} — ${e((cat().levels[l] || {}).label || '')}</option>`).join('')}</select></div>
      <div class="field"><label>Priority (lower wins a tie)</label><input id="lxA_pri" type="number" value="${e(a.priority || 100)}"></div>
    </div>
    <div class="field"><label>What it does (shown to people and to the routing model)</label><input id="lxA_desc" value="${e(a.description || '')}"></div>
    ${chk('lxA_on', a.enabled !== false, 'Switched on')}
    <div class="section-title">Tools, in the order they run</div>
    <div class="small-note" style="margin:0 0 6px">A tool runs when its inputs are known and it is needed; one at level 3 or above stops for approval first. Python tools calculate; BOSS tools read or act as the person who asked.</div>
    <ol class="lx-tools">${(a.tools || []).map((id, i) => { const d = toolDef(id); return `<li><b>${e(d.label)}</b> <span class="small-note">${e(id)} · L${e(d.level)} · ${d.runs === 'python' ? 'calculation' : 'BOSS'}</span>
      <span class="lx-tool-acts"><button class="btn sm ghost" onclick="Lexi.moveTool(${i},-1)" ${i ? '' : 'disabled'}>↑</button><button class="btn sm ghost" onclick="Lexi.moveTool(${i},1)" ${i < a.tools.length - 1 ? '' : 'disabled'}>↓</button><button class="btn sm ghost" onclick="Lexi.dropTool(${i})">✕</button></span></li>`; }).join('')}</ol>
    <div class="row" style="gap:6px"><select id="lxA_addTool">${tools.filter(t => (a.tools || []).indexOf(t.id) < 0).map(t => `<option value="${e(t.id)}">${e(t.label)} (L${t.level})</option>`).join('')}</select><button class="btn sm" onclick="Lexi.addTool()">Add tool</button></div>
    <div class="section-title">Routing</div>
    <div class="field"><label>Keywords (comma separated)</label><input id="lxA_kw" value="${e((a.routing || {}).keywords ? a.routing.keywords.join(', ') : '')}"></div>
    <div class="field"><label>Patterns (regular expressions, one per line)</label><textarea id="lxA_pat" rows="3">${e(((a.routing || {}).patterns || []).join('\n'))}</textarea></div>
    <div class="section-title">Who may use it</div>
    <div>${(C.audience || []).map(x => chk('lxA_role_' + x.key.replace(':', '_'), (a.roles || []).indexOf(x.key) >= 0, x.label)).join('')}</div>
    <div class="section-title">Model and instructions</div>
    ${chk('lxA_useModel', a.useModel !== false, 'Use a model to word the answer')}
    ${chk('lxA_planner', a.planner === true, 'Plans its own steps — the model chooses which of its tools to use for each request (needs a connected AI model; actions still wait for approval)')}
    <div>${(C.models || []).map(m => chk('lxA_model_' + m.id.replace(/[^a-z0-9]/gi, '_'), (a.model || []).indexOf(m.id) >= 0, m.name + (m.usable ? '' : ' — not ready'))).join('') || '<span class="small-note">No model is connected (Setup › AI Control Center › Models). Answers are BOSS’s own.</span>'}</div>
    <div class="small-note" style="margin:2px 0 6px">Ticked models are tried first, in this order, then the gateway.</div>
    <div class="field"><label>Instructions</label><textarea id="lxA_ins" rows="4">${e(a.instructions || '')}</textarea></div>
    <div class="section-title">Knowledge</div>
    <div>${(C.kbCategories || []).map(k => chk('lxA_kb_' + k.replace(/\W/g, '_'), ((a.knowledge || {}).categories || []).indexOf(k) >= 0, k)).join('')}${chk('lxA_sops', (a.knowledge || {}).builtinSops !== false, 'Built-in SOPs')}</div>
    <div class="section-title">Limits</div>
    <div class="field-grid">
      <div class="field"><label>Time limit (seconds)</label><input id="lxA_to" type="number" value="${e(Math.round(((a.limits || {}).timeoutMs || 120000) / 1000))}"></div>
      <div class="field"><label>Retries per step</label><input id="lxA_re" type="number" value="${e((a.limits || {}).retries == null ? 1 : a.limits.retries)}"></div>
      <div class="field"><label>Most steps per run</label><input id="lxA_ms" type="number" value="${e((a.limits || {}).maxSteps || 12)}"></div>
      <div class="field"><label>Runs per person per day (0 = no limit)</label><input id="lxA_day" type="number" value="${e((a.limits || {}).dailyRunsPerUser == null ? 500 : a.limits.dailyRunsPerUser)}"></div>
      <div class="field"><label>If it cannot help, hand over to</label><select id="lxA_fb"><option value="">—</option>${others.map(x => `<option value="${e(x.id)}" ${a.fallback === x.id ? 'selected' : ''}>${e(x.name)}</option>`).join('')}</select></div>
    </div>
    <div class="row" style="gap:6px;margin-top:10px"><button class="btn primary sm" ${AIC.busy ? 'disabled' : ''} onclick="Lexi.saveAgent()">Save agent</button><button class="btn sm" onclick="Lexi.cancel()">Cancel</button>
      ${LX.draftIdx >= 0 ? `<button class="btn sm ghost" onclick="Lexi.duplicate()">Duplicate</button><button class="btn sm ghost" style="color:var(--danger)" onclick="Lexi.removeAgent()">Delete</button>` : ''}</div>
    ${note('agent')}</div>`;
}
/* What is typed is kept in the draft before anything redraws the screen. */
function capture(){
  const a = LX.draft; if(!a || !document.getElementById('lxEditor')) return;
  const C = AIC.data.catalog;
  a.id = val('lxA_id'); a.name = val('lxA_name'); a.maxLevel = Number(val('lxA_level')); a.priority = Number(val('lxA_pri')) || 100;
  a.description = val('lxA_desc'); a.enabled = val('lxA_on');
  a.routing = {keywords: String(val('lxA_kw') || '').split(',').map(x => x.trim()).filter(Boolean), patterns: String(val('lxA_pat') || '').split('\n').map(x => x.trim()).filter(Boolean)};
  a.roles = (C.audience || []).filter(x => val('lxA_role_' + x.key.replace(':', '_'))).map(x => x.key);
  a.useModel = val('lxA_useModel'); a.planner = val('lxA_planner') === true;
  const keep = (a.model || []).filter(m => val('lxA_model_' + m.replace(/[^a-z0-9]/gi, '_')));
  a.model = keep.concat((C.models || []).map(m => m.id).filter(m => keep.indexOf(m) < 0 && val('lxA_model_' + m.replace(/[^a-z0-9]/gi, '_'))));
  a.instructions = val('lxA_ins');
  a.knowledge = {categories: (C.kbCategories || []).filter(k => val('lxA_kb_' + k.replace(/\W/g, '_'))), builtinSops: val('lxA_sops')};
  a.limits = {timeoutMs: Math.round(Number(val('lxA_to')) * 1000), retries: Number(val('lxA_re')), maxSteps: Number(val('lxA_ms')), dailyRunsPerUser: Number(val('lxA_day'))};
  a.fallback = val('lxA_fb') || '';
}
function edit(i){
  const list = AIC.data.sections.agents.list || [];
  LX.draftIdx = i;
  LX.draft = i >= 0 ? JSON.parse(JSON.stringify(list[i])) : {id: '', name: '', enabled: true, description: '', tools: [], routing: {keywords: [], patterns: []},
    roles: ['admins', 'employees'], maxLevel: 2, model: [], useModel: true, instructions: '', priority: 100, knowledge: {categories: [], builtinSops: true},
    limits: {timeoutMs: 120000, retries: 1, maxSteps: 12, dailyRunsPerUser: 500}, fallback: ''};
  AIC.note.agent = null;
  redraw();
  setTimeout(() => { const x = document.getElementById('lxEditor'); if(x && x.scrollIntoView) x.scrollIntoView({block: 'start'}); }, 0);
}
function moveTool(i, d){ capture(); const t = LX.draft.tools; const j = i + d; if(j < 0 || j >= t.length) return; [t[i], t[j]] = [t[j], t[i]]; redraw(); }
function dropTool(i){ capture(); LX.draft.tools.splice(i, 1); redraw(); }
function addTool(){ const id = val('lxA_addTool'); capture(); if(id) LX.draft.tools.push(id); redraw(); }
function cancel(){ LX.draft = null; LX.draftIdx = -1; redraw(); }
function duplicate(){ capture(); const a = JSON.parse(JSON.stringify(LX.draft)); a.id = a.id + '_copy'; a.name = a.name + ' (copy)'; LX.draft = a; LX.draftIdx = -1; redraw(); }
async function saveList(list, noteKey){
  await aicSave('agents', {list}, noteKey);
  LX.status = null;
}
async function saveAgent(){
  capture();
  const list = (AIC.data.sections.agents.list || []).slice();
  if(LX.draftIdx >= 0) list[LX.draftIdx] = LX.draft; else list.push(LX.draft);
  await saveList(list, 'agent');
  if(AIC.note.agent && AIC.note.agent.ok){ AIC.note.agents = AIC.note.agent; LX.draft = null; LX.draftIdx = -1; redraw(); }
}
async function removeAgent(){
  if(!confirm('Delete the agent “' + LX.draft.name + '”? Its history stays; a built-in agent can be brought back with “Restore the built-in agents”.')) return;
  const list = (AIC.data.sections.agents.list || []).filter((x, i) => i !== LX.draftIdx);
  LX.draft = null; LX.draftIdx = -1;
  await saveList(list, 'agents');
}
async function toggleAgent(i){
  const list = JSON.parse(JSON.stringify(AIC.data.sections.agents.list || []));
  list[i].enabled = list[i].enabled === false;
  await saveList(list, 'agents');
}
async function resetAgents(){
  if(!confirm('Put the nine built-in agents back as they were shipped? Agents you added are kept; changes to the built-in ones are replaced (the old version stays in the history).')) return;
  const defs = cat().defaultAgents || [];
  const mine = (AIC.data.sections.agents.list || []).filter(a => !defs.some(d => d.id === a.id));
  await saveList(defs.concat(mine), 'agents');
}
function saveOrchestrator(){
  aicSave('orchestrator', {enabled: val('lxOrchOn'), modelRouting: val('lxOrchRoute'), modelCompose: val('lxOrchCompose'), chatRouting: val('lxOrchChat')});
  LX.status = null;
}
function tryRoute(){
  const q = val('lxRouteQ') || '';
  const list = (AIC.data.sections.agents.list || []).filter(a => a.enabled !== false);
  const scored = list.map(a => ({a, s: score(a, q)})).filter(x => x.s > 0).sort((x, y) => y.s - x.s || (x.a.priority || 100) - (y.a.priority || 100));
  LX.routeTest = scored.length ? '→ <b>' + e(scored[0].a.name) + '</b> (score ' + scored[0].s + ')' + (scored.length > 1 ? '; also matched: ' + scored.slice(1).map(x => e(x.a.name) + ' ' + x.s).join(', ') : '')
    : 'No agent’s rules match' + ((AIC.data.sections.orchestrator || {}).modelRouting !== false ? ' — a model would choose, if one is connected.' : '.');
  redraw();
  setTimeout(() => { const x = document.getElementById('lxRouteQ'); if(x) x.value = q; }, 0);
}

/* ---- tools -- */
function renderTools(){
  const wait = aicNeed(); if(wait) return head('Agent Tools', '') + wait;
  const S = AIC.data.sections, C = AIC.data.catalog;
  const set = (S.agentTools || {}).tools || {};
  const lv = cat().levels, ap = cat().approvers;
  const used = (id) => (S.agents.list || []).filter(a => (a.tools || []).indexOf(id) >= 0).map(a => a.name);
  return head('Agent Tools', 'Every tool an agent can use. A tool can be switched off, made stricter (a higher level, a more senior approver) or closed to some roles — never set below what it does. A tool closed here is refused in every agent, whatever the agent’s configuration says.')
    + `<div class="card"><div class="table-wrap"><table class="tbl"><thead><tr><th>Tool</th><th>On</th><th>Level</th><th>Approved by</th><th>Open to</th><th>Used by</th></tr></thead><tbody>
    ${cat().tools.map(t => { const s = set[t.id] || {}; const k = t.id.replace(/\W/g, '_'); const lvl = Number(s.level) || t.level;
      return `<tr><td><b>${e(t.label)}</b><div class="small-note" style="margin:0">${e(t.id)} · ${t.runs === 'python' ? 'calculation' : 'BOSS'} — ${e(t.description || '')}</div></td>
      <td><input type="checkbox" id="lxT_on_${k}" ${s.enabled !== false ? 'checked' : ''}></td>
      <td><select id="lxT_lv_${k}">${[1, 2, 3, 4, 5].filter(l => l >= t.level).map(l => `<option value="${l}" ${lvl === l ? 'selected' : ''}>L${l}</option>`).join('')}</select></td>
      <td>${t.runs === 'python' ? '<span class="small-note">—</span>' : `<select id="lxT_ap_${k}"><option value="">By level</option>${Object.keys(ap).map(x => `<option value="${x}" ${s.approver === x ? 'selected' : ''}>${e(ap[x])}</option>`).join('')}</select>`}</td>
      <td><details><summary class="small-note">${s.roles && s.roles.length ? s.roles.length + ' role(s)' : 'Everyone the agent is for'}</summary>${(C.audience || []).map(x => chk('lxT_r_' + k + '_' + x.key.replace(':', '_'), (s.roles || []).indexOf(x.key) >= 0, x.label)).join('<br>')}</details></td>
      <td class="small-note">${used(t.id).map(e).join(', ') || '—'}</td></tr>`; }).join('')}
    </tbody></table></div>
    <div class="small-note">Levels: ${Object.keys(lv).map(k => 'L' + k + ' ' + e(lv[k].label)).join(' · ')}</div>
    <button class="btn primary sm" ${AIC.busy ? 'disabled' : ''} onclick="Lexi.saveTools()">Save tools</button>${note('agentTools')}</div>`;
}
function saveTools(){
  const C = AIC.data.catalog, tools = {};
  cat().tools.forEach(t => {
    const k = t.id.replace(/\W/g, '_');
    const on = val('lxT_on_' + k), level = Number(val('lxT_lv_' + k)) || t.level, approver = val('lxT_ap_' + k) || '';
    const roles = (C.audience || []).filter(x => val('lxT_r_' + k + '_' + x.key.replace(':', '_'))).map(x => x.key);
    if(on && level === t.level && !approver && !roles.length) return;
    tools[t.id] = {enabled: on, level, approver, roles: roles.length ? roles : null};
  });
  aicSave('agentTools', {tools});
}

/* ---- approvals -- */
function renderApprovals(){
  const wait = aicNeed(); if(wait) return head('Approvals', '') + wait;
  const levels = (AIC.data.sections.approvals || {}).levels || {}, lv = cat().levels, ap = cat().approvers;
  if(!LX.queue) loadQueue();
  const q = LX.queue;
  return head('Approvals', 'Who approves each level before LEXI carries it out. Levels 1–2 read and analyse; level 3 prepares, level 4 executes in BOSS, level 5 is sensitive. Levels 3 and above always need an approval and level 5 an administrator’s. A tool can ask for a more senior approver (Agent Tools).')
    + `<div class="card"><div class="section-title" style="margin-top:0">Rules</div><table class="tbl"><thead><tr><th>Level</th><th>What it covers</th><th>Approved by</th></tr></thead><tbody>
      ${[1, 2, 3, 4, 5].map(l => `<tr><td>L${l}</td><td>${e((lv[l] || {}).label || '')}</td><td><select id="lxAp_${l}" ${l === 5 ? 'disabled' : ''}>${Object.keys(ap).filter(x => l < 3 || x !== 'none').filter(x => l < 5 || x === 'admin')
        .map(x => `<option value="${x}" ${(levels[l] || (lv[l] || {}).approval) === x ? 'selected' : ''}>${e(ap[x])}</option>`).join('')}</select></td></tr>`).join('')}
      </tbody></table><button class="btn primary sm" ${AIC.busy ? 'disabled' : ''} onclick="Lexi.saveApprovals()">Save rules</button>${note('approvals')}</div>`
    + `<div class="card"><div class="row" style="justify-content:space-between"><div class="section-title" style="margin:0">Waiting for you</div><button class="btn sm ghost" onclick="Lexi.loadQueue()">Refresh</button></div>
      ${!q ? '<div class="small-note">Loading…</div>' : q.error ? `<div class="small-note">${e(q.error)}</div>` : !q.runs.length ? '<div class="small-note">Nothing is waiting for an approval you may give.</div>'
        : `<div class="table-wrap"><table class="tbl" id="lxQueue"><thead><tr><th>When</th><th>Asked by</th><th>Agent</th><th>What</th><th>Details</th><th></th></tr></thead><tbody>
        ${q.runs.map(r => `<tr><td class="small-note">${e(new Date(r.at * 1000).toLocaleString('en-IN'))}</td><td>${e(r.user)}</td><td>${e(r.agent)}</td>
          <td><b>${e(r.pending.label)}</b> <span class="small-note">L${e(r.pending.level)} · ${e(r.pending.approverLabel)}</span><div class="small-note">${e(r.message)}</div></td>
          <td class="small-note">${(r.pending.preview || []).map(p => e(p[0]) + ': <b>' + e(p[1] == null ? '' : p[1]) + '</b>').join('<br>')}</td>
          <td style="white-space:nowrap"><button class="btn primary sm" onclick="Lexi.queueDecide('${e(r.id)}','approve')">Approve</button> <button class="btn sm" onclick="Lexi.queueDecide('${e(r.id)}','reject')">Reject</button></td></tr>`).join('')}
        </tbody></table></div>`}${note('queue')}</div>`;
}
async function loadQueue(){
  const j = await call('GET', '/api/lexi/runs?pending=1');
  LX.queue = j.ok ? {runs: j.runs || []} : {error: j.message, runs: []};
  redraw();
}
async function queueDecide(id, decision){
  let n = '';
  if(decision === 'reject'){ n = prompt('Why? (optional — kept with the run)', ''); if(n === null) return; }
  const j = await call('POST', '/api/lexi/runs/' + encodeURIComponent(id) + '/approve', {decision, note: n});
  AIC.note.queue = j.ok ? {ok: true, text: decision === 'approve' ? 'Approved — ' + String((j.answer || {}).text || '').split('\n').filter(x => /✅|⚠/.test(x)).join(' ').replace(/\*\*/g, '') : 'Rejected; nothing was carried out.'}
    : {ok: false, text: j.message || 'Not done.'};
  LX.queue = null;
  loadQueue();
}
function saveApprovals(){
  const levels = {};
  [1, 2, 3, 4, 5].forEach(l => { levels[l] = l === 5 ? 'admin' : val('lxAp_' + l); });
  aicSave('approvals', {levels});
}

/* ---- monitoring -- */
function renderMonitor(){
  if(!LX.metrics) loadMetrics();
  const m = LX.metrics, runs = LX.runs;
  const svc = (m && m.service) || {};
  const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '—';
  return head('Agent Monitoring', 'Every LEXI run is kept: who asked, which agent, each step with its timing and result, every approval and the answer. Last 30 days.')
    + (!m ? '<div class="card">Loading…</div>' : m.error ? `<div class="card">${e(m.error)}</div>` : `
    <div class="card"><div class="row" style="gap:18px;flex-wrap:wrap">
      <div><div class="small-note" style="margin:0">Orchestrator</div><b>${e(svc.state || '—')}</b>${svc.error ? ` <span class="small-note" style="color:var(--danger)">${e(svc.error)}</span>` : ''}</div>
      <div><div class="small-note" style="margin:0">Runs</div><b>${e(m.runs)}</b></div>
      ${Object.keys(m.statuses || {}).map(k => `<div><div class="small-note" style="margin:0">${e((STATUS[k] || [k])[0])}</div><b>${e(m.statuses[k])}</b></div>`).join('')}
      <button class="btn sm ghost" onclick="Lexi.loadMetrics()">Refresh</button></div></div>
    <div class="card"><div class="section-title" style="margin-top:0">By agent</div><div class="table-wrap"><table class="tbl" id="lxMetAgents"><thead><tr><th>Agent</th><th>Runs</th><th>Completed</th><th>Errors</th><th>Waiting</th><th>Approvals</th><th>Average time</th><th>Model calls</th></tr></thead><tbody>
      ${(m.agents || []).map(a => `<tr><td>${e(a.name)}</td><td>${a.runs}</td><td>${pct(a.done, a.runs)}</td><td>${a.errors}</td><td>${a.pending}</td><td>${a.approvals}</td><td>${a.avgMs} ms</td><td>${a.modelCalls}</td></tr>`).join('') || '<tr><td colspan="8" class="small-note">No runs yet.</td></tr>'}</tbody></table></div></div>
    <div class="card"><div class="section-title" style="margin-top:0">By tool</div><div class="table-wrap"><table class="tbl"><thead><tr><th>Tool</th><th>Calls</th><th>Failed / refused</th><th>Average time</th></tr></thead><tbody>
      ${(m.tools || []).map(t => `<tr><td>${e(toolLabel(t.tool))} <span class="small-note">${e(t.tool)}</span></td><td>${t.calls}</td><td>${t.failed}</td><td>${t.avgMs} ms</td></tr>`).join('') || '<tr><td colspan="4" class="small-note">No tool calls yet.</td></tr>'}</tbody></table></div></div>
    <div class="card"><div class="section-title" style="margin-top:0">Recent runs</div><div class="table-wrap"><table class="tbl" id="lxRuns"><thead><tr><th>When</th><th>Who</th><th>Agent</th><th>Request</th><th>Status</th><th>Steps</th><th>Time</th><th></th></tr></thead><tbody>
      ${((runs || {}).runs || []).map(r => `<tr><td class="small-note">${e(new Date(r.at * 1000).toLocaleString('en-IN'))}</td><td>${e(r.user)}</td><td>${e(r.agent || '—')}</td><td class="small-note">${e(r.message)}</td>
        <td>${e((STATUS[r.status] || [r.status])[0])}${r.errors ? ` <span class="badge">${r.errors} issue(s)</span>` : ''}</td><td>${r.steps}</td><td>${r.ms} ms</td><td><button class="btn sm ghost" onclick="Lexi.viewRun('${e(r.id)}')">Open</button></td></tr>`).join('')}
    </tbody></table></div></div>`);
}
function toolLabel(id){ try{ return toolDef(id).label; }catch(x){ return id; } }
async function loadMetrics(){
  const [m, r] = await Promise.all([call('GET', '/api/lexi/metrics'), call('GET', '/api/lexi/runs?all=1&limit=50')]);
  LX.metrics = m.ok ? m : {error: m.message};
  LX.runs = r.ok ? r : {runs: []};
  redraw();
}
async function viewRun(id){
  const r = await call('GET', '/api/lexi/runs/' + encodeURIComponent(id));
  if(!r.ok) return alert(r.message || 'Not available.');
  const t = {run: r, q: r.message};
  openModal('Run ' + r.id, `<div class="small-note">${e(r.user && r.user.name)} asked: <b>${e(r.message)}</b></div>${turnHtml(t, -1).replace(/onclick="Lexi\.(decide|pick)[^"]*"/g, 'disabled')}
    <div class="section-title">History</div><table class="tbl"><tbody>${(r.events || []).map(x => `<tr><td class="small-note">${e(new Date(x.at * 1000).toLocaleTimeString('en-IN'))}</td><td>${e(x.kind)}</td><td class="small-note">${e(x.detail)}</td></tr>`).join('')}</tbody></table>`,
    `<button class="btn primary" onclick="closeModal()">Close</button>`, {wide: true});
}


/* ---- knowledge, market and predictions -- */
const symLines = list => (list || []).map(x => x.symbol + ' | ' + x.label).join('\n');
const symParse = t => String(t || '').split('\n').map(l => l.split('|')).filter(p => p[0] && p[0].trim()).map(p => ({symbol: p[0].trim(), label: (p[1] || '').trim()}));
function renderMarket(){
  const wait = aicNeed(); if(wait) return head('Knowledge, Market & Predictions', '') + wait;
  const S = AIC.data.sections, b = S.marketBoard || {}, pr = S.predict || {}, rf = S.refs || {};
  if(!LX.mtrack){ LX.mtrack = {}; call('GET', '/api/market/predictions?all=1').then(j => { LX.mtrack = j.ok ? j : {}; redraw(); }); }
  if(!LX.msrc){ LX.msrc = {}; call('GET', '/api/market/sources').then(j => { LX.msrc = j.ok ? j : {}; redraw(); }); }
  const t = LX.mtrack || {}, src = (LX.msrc || {}).price || {};
  return head('Knowledge, Market & Predictions', 'What the Market Intelligence board shows and how often it refreshes, the rates an administrator enters, how forecasts are made and checked, and how saved references are organised and kept. Every change is versioned with the rest of the AI configuration.')
    + `<div class="card"><div class="section-title" style="margin-top:0">Market data source</div>
      <div class="small-note" style="margin:0">Prices: <b>${e(src.name || '—')}</b> (${e(src.kind || '')}${src.url ? ', ' + e(src.url) : ''}) — last answered ${src.lastOk ? e(new Date(src.lastOk).toLocaleString('en-IN')) : 'not yet'}${src.lastError ? ' · last problem: ' + e(src.lastError) : ''} · ${e(src.calls || 0)} calls, ${e(src.fails || 0)} failed.
      ${e(src.note || '')} Real-time NSE / BSE prices need a licensed vendor; until one is connected every price is labelled live, delayed or last price by its own time.</div>
      <div class="field" style="margin-top:8px"><label>Note shown with the source (licence, vendor, delay)</label><input id="lxMkNote" value="${e(b.sourceNote || '')}"></div></div>`
    + `<div class="card"><div class="section-title" style="margin-top:0">The board</div>
      <div class="small-note" style="margin:0 0 6px">One per line: <code>SYMBOL | Label</code>, the symbol as the price feed knows it (^NSEI, RELIANCE.NS, GOLDBEES.NS, GC=F…).</div>
      <div class="field-grid"><div class="field"><label>Indian indices</label><textarea id="lxMkInd" rows="6">${e(symLines(b.indices))}</textarea></div>
        <div class="field"><label>Global markets</label><textarea id="lxMkGlob" rows="6">${e(symLines(b.global))}</textarea></div>
        <div class="field"><label>Gold, commodities, currency, yields</label><textarea id="lxMkCom" rows="6">${e(symLines(b.commodities))}</textarea></div></div>
      <div class="field-grid"><div class="field"><label>Refresh the open board every (seconds)</label><input id="lxMkRef" type="number" value="${e(b.refreshSeconds || 60)}"></div>
        <div class="field"><label>Check watchlist alerts every (minutes)</label><input id="lxMkAl" type="number" value="${e(b.alertMinutes || 10)}"></div></div>
      <div class="section-title">Rates and inflation (entered here — the feed does not carry them)</div>
      <table class="tbl" id="lxMkIndTable"><thead><tr><th>Name</th><th>Value</th><th>Unit</th><th>As of</th><th>Source</th></tr></thead><tbody>
      ${(b.indicators || []).concat([{}, {}]).map((x, i) => `<tr><td><input class="lxMkIn" value="${e(x.name || '')}" placeholder="RBI repo rate"></td><td><input class="lxMkIv" type="number" step="any" value="${e(x.value == null ? '' : x.value)}" style="width:90px"></td>
        <td><input class="lxMkIu" value="${e(x.unit || '')}" placeholder="%" style="width:60px"></td><td><input class="lxMkIa" type="date" value="${e(x.asOf || '')}"></td><td><input class="lxMkIs" value="${e(x.source || '')}" placeholder="RBI"></td></tr>`).join('')}
      </tbody></table>
      <button class="btn primary sm" ${AIC.busy ? 'disabled' : ''} onclick="Lexi.saveBoard()">Save the board</button>${note('marketBoard')}</div>`
    + `<div class="card"><div class="section-title" style="margin-top:0">Forecasts</div>
      <div class="small-note" style="margin:0 0 6px">Scenario ranges come from each stock’s own past daily moves. Forecasts are logged and checked on their dates: ${t.evaluated ? `<b>${e(t.coverage)}%</b> of ${e(t.evaluated)} checked outcomes landed inside the 10–90% range (about 80% should).` : e(t.logged || 0) + ' logged, none due yet.'}
        ${t.suggestedBandFactor ? ` Suggested band factor: <b>${e(t.suggestedBandFactor)}</b> <button class="btn sm" onclick="document.getElementById('lxPrBf').value='${e(t.suggestedBandFactor)}'">Use it</button>` : ''}</div>
      <div class="field-grid"><div class="field"><label>Scenario paths</label><input id="lxPrPaths" type="number" value="${e(pr.paths || 2000)}"></div>
        <div class="field"><label>Band factor (1 = the stock’s own past moves)</label><input id="lxPrBf" type="number" step="0.05" value="${e(pr.bandFactor || 1)}"></div>
        <div class="field"><label>Horizons (trading days, comma separated)</label><input id="lxPrHz" value="${e((pr.horizons || []).join(', '))}"></div>
        <div class="field"><label>Risk-free rate for Sharpe (%)</label><input id="lxPrRf" type="number" step="0.1" value="${e(pr.riskFree == null ? 6.5 : pr.riskFree)}"></div></div>
      <button class="btn primary sm" ${AIC.busy ? 'disabled' : ''} onclick="Lexi.savePredict()">Save forecasts</button>${note('predict')}</div>`
    + `<div class="card"><div class="section-title" style="margin-top:0">Saved references</div>
      <div class="field"><label>Categories (comma separated)</label><textarea id="lxRfCat" rows="2">${e((rf.categories || []).join(', '))}</textarea></div>
      <div class="field-grid"><div class="field"><label>Delete archived references after (days, 0 = keep)</label><input id="lxRfRet" type="number" value="${e(rf.retentionDays || 0)}"></div>
        <div class="field"><label>Documents per reference, at most</label><input id="lxRfMax" type="number" value="${e(rf.maxDocs || 40)}"></div></div>
      <button class="btn primary sm" ${AIC.busy ? 'disabled' : ''} onclick="Lexi.saveRefs()">Save references</button>${note('refs')}</div>`;
}
function saveBoard(){
  const g = c => Array.from(document.querySelectorAll('.' + c)).map(x => x.value);
  const n = g('lxMkIn'), v = g('lxMkIv'), u = g('lxMkIu'), a = g('lxMkIa'), sr = g('lxMkIs');
  aicSave('marketBoard', {indices: symParse(val('lxMkInd')), global: symParse(val('lxMkGlob')), commodities: symParse(val('lxMkCom')), refreshSeconds: Number(val('lxMkRef')), alertMinutes: Number(val('lxMkAl')),
    sourceNote: val('lxMkNote'), indicators: n.map((x, i) => ({name: x, value: v[i] === '' ? NaN : Number(v[i]), unit: u[i], asOf: a[i], source: sr[i]})).filter(x => x.name.trim())});
}
function savePredict(){ aicSave('predict', {paths: Number(val('lxPrPaths')), bandFactor: Number(val('lxPrBf')), horizons: val('lxPrHz'), riskFree: Number(val('lxPrRf'))}); LX.mtrack = null; }
function saveRefs(){ aicSave('refs', {categories: val('lxRfCat'), retentionDays: Number(val('lxRfRet')), maxDocs: Number(val('lxRfMax'))}); if(window.RiaKnow) RiaKnow.state.meta = null; }

window.Lexi = {state: LX, renderMarket, saveBoard, savePredict, saveRefs, act, status, score, intent, chatRun, turnHtml, decide, pick, openRun,
  renderAgents, renderTools, renderApprovals, renderMonitor, edit, moveTool, dropTool, addTool, cancel, duplicate, saveAgent, removeAgent, toggleAgent,
  resetAgents, saveOrchestrator, tryRoute, saveTools, saveApprovals, loadQueue, queueDecide, loadMetrics, viewRun, capture};
})();
