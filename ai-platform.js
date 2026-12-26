/* =====================================================================
   RIA AI / LEXI — THE CONFIGURATION-DRIVEN AI PLATFORM

   What an administrator can change from Setup → AI Control Center without a
   developer, kept in one validated, versioned store (ai-platform.json,
   0600, beside the data) and one knowledge base (ai-kb/):

     engines    which processing engines are on (conversation, financial,
                portfolio, market, business, document, sentiment, predictive,
                knowledge, recommendation) and what they depend on;
     features   which capabilities exist and who may use them (admins,
                employees, partner staff, partners by level L1–L7);
     routing    the firm's own query-routing rules, ahead of the built-in
                classifiers, which can each be switched off;
     tasks      which model chain serves which task (chat, writing, reports,
                explanations, knowledge answers), ahead of the gateway's;
     prompts    every instruction the models are given, versioned: draft →
                test → approve → activate, with rollback;
     finance    the investment policy's strategic allocation per risk profile
                and the valuation PE bands — validated, never code;
     sources    which internal BOSS data the engines may read, the market
                refresh schedule, live market reads;
     knowledge  documents (SOPs, policies, manuals) uploaded as text or as a
                file in any common format, indexed and answered from, each
                with who may read it and which engines may use it.

   Every change is validated before it is applied, kept as a version that
   can be restored, and written to the AI gateway audit log. Settings are
   read at the moment of each request, so a change never interrupts a
   conversation in progress.

   What is deliberately NOT configurable: the financial calculations
   themselves (they stay deterministic Python, tested on their own), the
   suitability and compliance checks, and the permission rules (access.js).
   Configuration can feed them parameters; it cannot switch them off or
   rewrite them, and nothing here generates or runs code.
   --------------------------------------------------------------------- */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ENGINES = [
  { key: 'conversation', label: 'Conversational AI', desc: 'Answers in words through the AI Model Gateway (LEXI / RIA chat, writing, reports).', dependsOn: [] },
  { key: 'financial', label: 'Financial Intelligence', desc: 'Client advisory: health, goals, retirement, strategy, recommendations under the firm’s policy (RIA advisor, Python).', dependsOn: [] },
  { key: 'portfolio', label: 'Portfolio Analytics', desc: 'Individual and family portfolios, overlap, risk, rebalancing, performance (RIA advisor).', dependsOn: ['financial'] },
  { key: 'market', label: 'Market Intelligence', desc: 'NAVs, indices, sectors, global markets, company research, fund comparison.', dependsOn: [] },
  { key: 'business', label: 'Business Intelligence', desc: 'Analysis of the firm’s own numbers with charts, tables and the calculation (RIA analysis).', dependsOn: [] },
  { key: 'document', label: 'Document Intelligence', desc: 'Files attached to a question: Excel, CSV, PDF, Word, text (RIA analysis).', dependsOn: [] },
  { key: 'sentiment', label: 'Sentiment Analysis', desc: 'Tone of client feedback and text (RIA analysis).', dependsOn: ['business'] },
  { key: 'predictive', label: 'Predictive Analytics', desc: 'Forecasts and projections, labelled as such (RIA analysis).', dependsOn: ['business'] },
  { key: 'knowledge', label: 'Internal BOSS Knowledge', desc: 'The built-in SOPs, the investment policy and the knowledge base documents.', dependsOn: [] },
  { key: 'recommendation', label: 'Recommendation Engine', desc: 'BUY / HOLD / ADD / SELL / EXIT / SWITCH lines and the approval workflow.', dependsOn: ['financial'] },
];
const ENGINE_KEYS = ENGINES.map((e) => e.key);

const FEATURES = [
  { key: 'chat', label: 'Conversational chat', engines: ['conversation'] },
  { key: 'knowledge', label: 'BOSS knowledge & SOP answers', engines: ['knowledge'] },
  { key: 'advisory', label: 'Financial advisory', engines: ['financial'] },
  { key: 'portfolio', label: 'Individual & family portfolio analysis', engines: ['portfolio'] },
  { key: 'planning', label: 'Goal-based financial planning', engines: ['financial'] },
  { key: 'recommendations', label: 'Recommendations & approval workflow', engines: ['recommendation'] },
  { key: 'market', label: 'Market research', engines: ['market'] },
  { key: 'comparison', label: 'Investment product comparison', engines: ['market'] },
  { key: 'analytics', label: 'Business analytics', engines: ['business'] },
  { key: 'sentiment', label: 'Sentiment analysis', engines: ['sentiment'] },
  { key: 'predictive', label: 'Predictive insights', engines: ['predictive'] },
  { key: 'documents', label: 'Document analysis', engines: ['document'] },
  { key: 'reports', label: 'Report generation', engines: ['conversation'] },
  { key: 'writing', label: 'Professional writing assistance', engines: ['conversation'] },
];
const FEATURE_KEYS = FEATURES.map((f) => f.key);

const LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'];
const AUDIENCE = ['admins', 'employees', 'staff'].concat(LEVELS.map((l) => 'partner:' + l));
const AUDIENCE_LABEL = Object.assign({ admins: 'Administrators', employees: 'Employees', staff: 'Partner staff' },
  ...LEVELS.map((l) => ({ ['partner:' + l]: 'Partners ' + l })));

// Where a routing rule can send a question. The page maps each to its handler.
const ROUTE_TARGETS = ['financial', 'portfolio', 'market', 'recommendation', 'business', 'sentiment', 'predictive', 'document', 'report', 'knowledge', 'conversation'];
const BUILTIN_ROUTES = [
  { key: 'advisor', label: 'Built-in: client advisory, portfolio, planning and market questions → RIA advisor' },
  { key: 'analysis', label: 'Built-in: questions about the firm’s numbers and attached files → RIA analysis' },
  { key: 'report', label: 'Built-in: "make a report / list / export" → report builder' },
];
const TASKS = [
  { key: 'chat', label: 'Conversation & BOSS knowledge answers' },
  { key: 'writing', label: 'Writing assistance (reframe, translate, correct)' },
  { key: 'reports', label: 'Report specifications' },
  { key: 'explain', label: 'Explaining an analysis ("Explain with AI")' },
];

/* Every instruction a model is given. 'builtin' ones have their default
   text in the page or the bridge (shown there, editable here); the others
   default to the text below. Model-specific instructions are 'model:<id>'. */
const PROMPTS = [
  { key: 'persona', label: 'System prompt — who RIA AI is', where: 'page', builtin: true },
  { key: 'answer_rules', label: 'Response format and answering rules', where: 'page', builtin: true },
  { key: 'advisor', label: 'Financial advisor instructions', where: 'page',
    def: 'When the question concerns a client’s money: use only the figures supplied in <data> and the firm’s policy in <sops>; never invent returns, NAVs or holdings. State the risk profile and horizon you assumed, name the policy rule behind any suggestion, separate facts from opinion, and say that personal recommendations need suitability review and approval in BOSS before they reach the client.' },
  { key: 'business', label: 'Business consultant instructions', where: 'page',
    def: 'When the question is about the firm’s business: lead with the answer in one sentence, then the two or three numbers that support it, then what to do next. Quote figures exactly as supplied; if the data does not answer the question, say what is missing.' },
  { key: 'support', label: 'Internal system support instructions', where: 'page',
    def: 'When the question is how to do something in BOSS or under an SOP: give the steps in order, numbered, with the screen or platform for each and the documents needed. Quote the SOP or knowledge document you used by its title. If no SOP covers it, say so rather than guess.' },
  { key: 'writing', label: 'Writing and communication style', where: 'page',
    def: 'Write in clear, professional, client-friendly language. Short sentences. No jargon without a plain explanation. Never add facts that are not in the original.' },
  { key: 'report', label: 'Report builder — extra instructions', where: 'page', def: '' },
  { key: 'explain', label: 'Analysis explanation ("Explain with AI") instructions', where: 'bridge', builtin: true },
  { key: 'tone', label: 'Language and tone (added to every request)', where: 'server',
    def: 'Answer in the language the user writes in — English, Hindi or Hinglish. Be warm, precise and concise.' },
];
const PROMPT_KEYS = PROMPTS.map((p) => p.key);

const PROFILES = ['Conservative', 'Moderate', 'Aggressive'];

/* LEXI agents (lexi/catalog.json): the tools exist in code; the agents, their
   tools, routing, roles, models, instructions, limits and the approval rules
   are configuration, validated and versioned here like everything else. */
let LEXI = { agents: [], tools: [], levels: {}, approvers: {} };
try { LEXI = require('./lexi/catalog.json'); } catch (e) { /* no LEXI catalog: the agent sections stay empty */ }
const LEXI_TOOL = Object.fromEntries((LEXI.tools || []).map((t) => [t.id, t]));
const APPROVERS = ['none', 'user', 'manager', 'approver', 'admin'];
let MARKET_DEFAULTS = null;
try { MARKET_DEFAULTS = require('./market-intel').DEFAULT_BOARD; } catch (e) { MARKET_DEFAULTS = { indices: [], global: [], commodities: [] }; }
let REF_CATEGORIES = [];
try { REF_CATEGORIES = require('./ria-references').DEFAULT_CATEGORIES; } catch (e) { REF_CATEGORIES = ['Other']; }
const SYMBOL_RE = /^[\^A-Za-z0-9.&=_-]{1,30}$/;
const APPROVER_RANK = Object.fromEntries(APPROVERS.map((a, i) => [a, i]));
const AGENT_LIMITS = { timeoutMs: 120000, retries: 1, maxSteps: 12, dailyRunsPerUser: 500 };
function lexiDefaultAgents() {
  return (LEXI.agents || []).map((a, i) => Object.assign({ enabled: true, model: [], useModel: true, fallback: '', priority: 100 + i,
    knowledge: { categories: [], builtinSops: true }, limits: Object.assign({}, AGENT_LIMITS) }, JSON.parse(JSON.stringify(a))));
}
const KB_CATEGORIES = ['SOP', 'Policy', 'Workflow', 'Manual', 'Technical', 'Product', 'Compliance', 'Training', 'Note', 'Other'];
const KB_ENGINES_DEFAULT = ['knowledge', 'conversation', 'financial', 'portfolio', 'market', 'business'];

function defaults() {
  return {
    engines: Object.fromEntries(ENGINE_KEYS.map((k) => [k, { enabled: true, knowledge: true }])),
    features: Object.fromEntries(FEATURE_KEYS.map((k) => [k, { enabled: true, audience: AUDIENCE.slice() }])),
    routing: { builtins: { advisor: true, analysis: true, report: true }, rules: [] },
    tasks: Object.fromEntries(TASKS.map((t) => [t.key, []])),
    models: { meta: {} },
    finance: { targets: null, peBands: null },
    sources: { internal: {}, marketRefreshHours: 6, liveMarket: true },
    knowledge: { disabledBuiltin: [], maxChunks: 6 },
    agents: { list: lexiDefaultAgents() },
    agentTools: { tools: {} },
    approvals: { levels: Object.fromEntries(Object.keys(LEXI.levels || {}).map((k) => [k, LEXI.levels[k].approval])) },
    orchestrator: { enabled: true, modelRouting: true, modelCompose: true, chatRouting: 'auto' },
    marketBoard: { indices: MARKET_DEFAULTS.indices.map(([symbol, label]) => ({ symbol, label })), global: MARKET_DEFAULTS.global.map(([symbol, label]) => ({ symbol, label })),
      commodities: MARKET_DEFAULTS.commodities.map(([symbol, label]) => ({ symbol, label })), refreshSeconds: 60, alertMinutes: 10, indicators: [], sourceNote: '' },
    predict: { paths: 2000, bandFactor: 1, horizons: [21, 63, 126, 252], riskFree: 6.5 },
    refs: { categories: REF_CATEGORIES.slice(), retentionDays: 0, maxDocs: 40 },
  };
}
const SECTIONS = Object.keys(defaults());

// ---------------------------------------------------------------- validation --
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => String(v == null ? '' : v).slice(0, max || 500);
function validate(section, v, ctx) {
  const errs = [];
  const err = (m) => errs.push(m);
  if (!isObj(v)) return { errs: ['Expected an object.'] };
  let out;
  if (section === 'engines') {
    out = {};
    ENGINE_KEYS.forEach((k) => { const e = isObj(v[k]) ? v[k] : {}; out[k] = { enabled: e.enabled !== false, knowledge: e.knowledge !== false }; });
    ENGINES.forEach((e) => { if (out[e.key].enabled) e.dependsOn.forEach((d) => { if (!out[d].enabled) err(e.label + ' needs ' + ENGINES.find((x) => x.key === d).label + ' to be on.'); }); });
  } else if (section === 'features') {
    out = {};
    FEATURE_KEYS.forEach((k) => {
      const f = isObj(v[k]) ? v[k] : {};
      const aud = Array.isArray(f.audience) ? f.audience.filter((a) => AUDIENCE.includes(a)) : AUDIENCE.slice();
      out[k] = { enabled: f.enabled !== false, audience: [...new Set(aud)] };
    });
  } else if (section === 'routing') {
    const b = isObj(v.builtins) ? v.builtins : {};
    out = { builtins: Object.fromEntries(BUILTIN_ROUTES.map((r) => [r.key, b[r.key] !== false])), rules: [] };
    const rules = Array.isArray(v.rules) ? v.rules : [];
    if (rules.length > 100) err('At most 100 routing rules.');
    rules.slice(0, 100).forEach((r, i) => {
      if (!isObj(r)) return err('Rule ' + (i + 1) + ' is not a rule.');
      const label = str(r.label, 80).trim() || 'Rule ' + (i + 1);
      const keywords = (Array.isArray(r.keywords) ? r.keywords : String(r.keywords || '').split(','))
        .map((k) => str(k, 60).trim().toLowerCase()).filter(Boolean).slice(0, 50);
      const pattern = str(r.pattern, 300).trim();
      if (pattern) { try { new RegExp(pattern, 'i'); } catch (e) { err('"' + label + '": the pattern is not a valid regular expression (' + e.message + ').'); } }
      if (!keywords.length && !pattern) err('"' + label + '": give at least one keyword or a pattern.');
      if (!ROUTE_TARGETS.includes(r.target)) err('"' + label + '": choose where it routes to.');
      const task = r.task && TASKS.some((t) => t.key === r.task) ? r.task : '';
      out.rules.push({ id: str(r.id, 40).replace(/[^\w-]/g, '') || 'r' + crypto.randomBytes(4).toString('hex'), label, enabled: r.enabled !== false,
        priority: Math.max(0, Math.min(999, Number(r.priority) || 100)), keywords, pattern, needsClient: !!r.needsClient, target: r.target, task });
    });
    out.rules.sort((a, b) => a.priority - b.priority);
  } else if (section === 'tasks') {
    out = {};
    TASKS.forEach((t) => {
      const chain = (Array.isArray(v[t.key]) ? v[t.key] : []).map((x) => String(x).toLowerCase()).filter((x, i, a) => a.indexOf(x) === i).slice(0, 4);
      chain.forEach((id) => { if (!ctx.isModel(id)) err(t.label + ': "' + id + '" is not a connected AI model.'); else { const u = ctx.usable(id); if (!u.ok) err(t.label + ': ' + ctx.name(id) + ' cannot be used — ' + u.why); } });
      out[t.key] = chain;
    });
  } else if (section === 'models') {
    out = { meta: {} };
    const m = isObj(v.meta) ? v.meta : {};
    Object.keys(m).slice(0, 50).forEach((id) => {
      if (!ctx.isModel(id)) return;
      const x = isObj(m[id]) ? m[id] : {};
      out.meta[id] = { capabilities: (Array.isArray(x.capabilities) ? x.capabilities : String(x.capabilities || '').split(','))
        .map((c) => str(c, 40).trim()).filter(Boolean).slice(0, 20), notes: str(x.notes, 500) };
    });
  } else if (section === 'finance') {
    out = { targets: null, peBands: null };
    if (v.targets) {
      if (!isObj(v.targets)) err('Targets must list each risk profile.');
      else {
        out.targets = {};
        PROFILES.forEach((p) => {
          const t = v.targets[p];
          if (!isObj(t)) return err(p + ': missing.');
          const mix = (t.mix || []).map(Number), eq = (t.eq || []).map(Number);
          if (mix.length !== 3 || mix.some((x) => !isFinite(x) || x < 0 || x > 100)) return err(p + ': the mix needs equity, debt and gold, each 0–100.');
          if (Math.abs(mix[0] + mix[1] + mix[2] - 100) > 0.5) err(p + ': equity + debt + gold must add up to 100 (they add up to ' + (mix[0] + mix[1] + mix[2]) + ').');
          if (eq.length !== 2 || eq.some((x) => !isFinite(x) || x < 0 || x > 100) || eq[0] > eq[1]) return err(p + ': the equity range needs a minimum and a maximum, 0–100, minimum first.');
          if (mix[0] < eq[0] || mix[0] > eq[1]) err(p + ': the strategic equity (' + mix[0] + '%) must sit inside its allowed range (' + eq[0] + '–' + eq[1] + '%).');
          out.targets[p] = { mix, eq };
        });
        if (out.targets.Conservative && out.targets.Moderate && out.targets.Aggressive
            && !(out.targets.Conservative.mix[0] <= out.targets.Moderate.mix[0] && out.targets.Moderate.mix[0] <= out.targets.Aggressive.mix[0]))
          err('Equity must not fall as the risk profile rises (Conservative ≤ Moderate ≤ Aggressive).');
      }
    }
    if (v.peBands) {
      const b = (Array.isArray(v.peBands) ? v.peBands : []).map(Number);
      if (b.length !== 4 || b.some((x) => !isFinite(x) || x <= 0 || x > 100) || b.some((x, i) => i && x <= b[i - 1])) err('PE bands need four rising numbers between 0 and 100.');
      else out.peBands = b;
    }
  } else if (section === 'sources') {
    const internal = isObj(v.internal) ? v.internal : {};
    const h = v.marketRefreshHours === null || v.marketRefreshHours === '' ? null : Number(v.marketRefreshHours);
    if (h !== null && (!isFinite(h) || h < 1 || h > 168)) err('Market refresh must be between 1 and 168 hours (or off).');
    out = { internal: Object.fromEntries(Object.keys(internal).filter((k) => /^\w{1,40}$/.test(k)).map((k) => [k, internal[k] !== false])),
      marketRefreshHours: h, liveMarket: v.liveMarket !== false };
  } else if (section === 'knowledge') {
    const n = Number(v.maxChunks);
    if (v.maxChunks !== undefined && (!isFinite(n) || n < 1 || n > 12)) err('Excerpts per answer must be between 1 and 12.');
    out = { disabledBuiltin: (Array.isArray(v.disabledBuiltin) ? v.disabledBuiltin : []).map((x) => str(x, 60)).filter((x) => /^[\w-]+$/.test(x)).slice(0, 500),
      maxChunks: isFinite(n) && n >= 1 ? Math.round(n) : 6 };
  } else if (section === 'agents') {
    const list = Array.isArray(v.list) ? v.list : [];
    if (list.length > 40) err('At most 40 agents.');
    const ids = new Set();
    out = { list: [] };
    list.slice(0, 40).forEach((a, i) => {
      if (!isObj(a)) return err('Agent ' + (i + 1) + ' is not an agent.');
      const id = str(a.id, 40).toLowerCase().replace(/[^a-z0-9_]/g, '');
      const name = str(a.name, 80).trim();
      const label = name || id || 'Agent ' + (i + 1);
      if (!id) return err(label + ': give it an id (letters, digits, _).');
      if (ids.has(id)) return err('Two agents have the id "' + id + '".');
      ids.add(id);
      if (!name) err(id + ': give it a name.');
      const tools = (Array.isArray(a.tools) ? a.tools : []).map(String).filter((t, j, arr) => arr.indexOf(t) === j).slice(0, 20);
      tools.forEach((t) => { if (!LEXI_TOOL[t]) err(label + ': "' + t + '" is not a LEXI tool.'); });
      if (!tools.length) err(label + ': choose at least one tool.');
      const r = isObj(a.routing) ? a.routing : {};
      const keywords = (Array.isArray(r.keywords) ? r.keywords : String(r.keywords || '').split(',')).map((k) => str(k, 60).trim().toLowerCase()).filter(Boolean).slice(0, 40);
      const patterns = (Array.isArray(r.patterns) ? r.patterns : String(r.patterns || '').split('\n')).map((p) => str(p, 300).trim()).filter(Boolean).slice(0, 20);
      patterns.forEach((p) => { try { new RegExp(p, 'i'); } catch (e) { err(label + ': the pattern "' + p.slice(0, 40) + '" is not valid (' + e.message + ').'); } });
      const maxLevel = Number(a.maxLevel);
      if (!(maxLevel >= 1 && maxLevel <= 5)) err(label + ': the permission level must be 1 to 5.');
      const model = (Array.isArray(a.model) ? a.model : []).map((x) => String(x).toLowerCase()).filter((x, j, arr) => arr.indexOf(x) === j).slice(0, 4);
      model.forEach((m) => { if (!ctx.isModel(m)) err(label + ': "' + m + '" is not a connected AI model.'); });
      const lim = isObj(a.limits) ? a.limits : {};
      const n = (k, lo, hi) => { const x = lim[k] === undefined || lim[k] === '' ? AGENT_LIMITS[k] : Number(lim[k]); if (!isFinite(x) || x < lo || x > hi) err(label + ': ' + k + ' must be between ' + lo + ' and ' + hi + '.'); return Math.round(isFinite(x) ? x : AGENT_LIMITS[k]); };
      const kn = isObj(a.knowledge) ? a.knowledge : {};
      out.list.push({ id, name: name || id, enabled: a.enabled !== false, description: str(a.description, 300), purpose: str(a.purpose, 600),
        tools, routing: { keywords, patterns }, roles: [...new Set((Array.isArray(a.roles) ? a.roles : []).filter((x) => AUDIENCE.includes(x)))],
        maxLevel: Math.max(1, Math.min(5, Math.round(maxLevel) || 2)), model, useModel: a.useModel !== false, planner: a.planner === true, instructions: str(a.instructions, 4000),
        fallback: str(a.fallback, 40), priority: Math.max(1, Math.min(999, Number(a.priority) || 100)),
        knowledge: { categories: (Array.isArray(kn.categories) ? kn.categories : []).filter((c) => KB_CATEGORIES.includes(c)), builtinSops: kn.builtinSops !== false },
        limits: { timeoutMs: n('timeoutMs', 5000, 600000), retries: n('retries', 0, 3), maxSteps: n('maxSteps', 1, 20), dailyRunsPerUser: n('dailyRunsPerUser', 0, 10000) } });
    });
    out.list.forEach((a) => { if (a.fallback && !ids.has(a.fallback)) err(a.name + ': the fallback agent "' + a.fallback + '" does not exist.'); if (a.fallback === a.id) err(a.name + ': an agent cannot fall back to itself.'); });
    // The built-in agents left out on purpose, so a later release does not bring them back.
    out.removed = (LEXI.agents || []).map((a) => a.id).filter((x) => !ids.has(x));
  } else if (section === 'agentTools') {
    const t = isObj(v.tools) ? v.tools : {};
    out = { tools: {} };
    Object.keys(t).forEach((id) => {
      const def = LEXI_TOOL[id];
      if (!def) return err('"' + id + '" is not a LEXI tool.');
      const x = isObj(t[id]) ? t[id] : {};
      const level = x.level === undefined || x.level === '' ? def.level : Number(x.level);
      if (!(level >= 1 && level <= 5)) return err(def.label + ': the level must be 1 to 5.');
      /* A tool can be made stricter, never laxer than what it does. */
      if (level < def.level) err(def.label + ': it cannot be set below level ' + def.level + ' — that is what it does.');
      const approver = x.approver ? String(x.approver) : '';
      if (approver && !APPROVERS.includes(approver)) err(def.label + ': unknown approver "' + approver + '".');
      if (approver && level >= 3 && approver === 'none') err(def.label + ': a level ' + level + ' tool needs an approval.');
      if (approver && level >= 5 && APPROVER_RANK[approver] < APPROVER_RANK.admin) err(def.label + ': a level 5 tool needs an administrator’s approval.');
      if (approver && def.approver && APPROVER_RANK[approver] < APPROVER_RANK[def.approver]) err(def.label + ': it needs at least “' + LEXI.approvers[def.approver] + '”.');
      out.tools[id] = { enabled: x.enabled !== false, level: Math.round(level), approver,
        roles: Array.isArray(x.roles) ? [...new Set(x.roles.filter((r) => AUDIENCE.includes(r)))] : null };
    });
  } else if (section === 'approvals') {
    const l = isObj(v.levels) ? v.levels : {};
    out = { levels: {} };
    ['1', '2', '3', '4', '5'].forEach((k) => {
      const a = l[k] === undefined ? ((LEXI.levels || {})[k] || {}).approval || 'none' : String(l[k]);
      if (!APPROVERS.includes(a)) return err('Level ' + k + ': unknown approver "' + a + '".');
      if (Number(k) >= 3 && a === 'none') err('Level ' + k + ' actions always need an approval.');
      if (k === '5' && a !== 'admin') err('Level 5 actions need an administrator’s approval.');
      out.levels[k] = a;
    });
  } else if (section === 'marketBoard') {
    out = { indices: [], global: [], commodities: [], indicators: [] };
    ['indices', 'global', 'commodities'].forEach((k) => {
      (Array.isArray(v[k]) ? v[k] : []).slice(0, 20).forEach((x, i) => {
        const sym = str(x && x.symbol, 30).trim(), label = str(x && x.label, 60).trim();
        if (!sym) return;
        if (!SYMBOL_RE.test(sym)) return err(k + ' ' + (i + 1) + ': “' + sym + '” is not a feed symbol (letters, digits, ^ . = & _ -).');
        out[k].push({ symbol: sym, label: label || sym });
      });
    });
    const rs = Number(v.refreshSeconds), am = Number(v.alertMinutes);
    if (!(rs >= 15 && rs <= 3600)) err('The dashboard refresh is between 15 seconds and an hour.');
    if (!(am >= 2 && am <= 1440)) err('Alerts are checked every 2 minutes to once a day.');
    out.refreshSeconds = Math.round(rs) || 60; out.alertMinutes = Math.round(am) || 10;
    (Array.isArray(v.indicators) ? v.indicators : []).slice(0, 20).forEach((x, i) => {
      const name = str(x && x.name, 60).trim(); if (!name) return;
      const value = Number(x.value), asOf = str(x.asOf, 10), src = str(x.source, 80).trim();
      if (!isFinite(value)) return err(name + ': the value must be a number.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return err(name + ': give the date the figure is as of.');
      if (!src) return err(name + ': say where the figure is from (e.g. RBI, MOSPI).');
      out.indicators.push({ name, value, unit: str(x.unit, 10), asOf, source: src });
    });
    out.sourceNote = str(v.sourceNote, 400);
  } else if (section === 'predict') {
    const paths = Number(v.paths), bf = Number(v.bandFactor), rf = Number(v.riskFree);
    if (!(paths >= 200 && paths <= 20000)) err('Scenario paths are between 200 and 20,000.');
    if (!(bf >= 0.5 && bf <= 2.5)) err('The band factor is between 0.5 and 2.5 (1 = the stock’s own past moves).');
    if (!(rf >= 0 && rf <= 15)) err('The risk-free rate is between 0 and 15%.');
    const hz = (Array.isArray(v.horizons) ? v.horizons : String(v.horizons || '').split(',')).map(Number).filter((x) => x >= 5 && x <= 756).map(Math.round);
    if (!hz.length) err('Give at least one horizon in trading days (21 ≈ a month, 252 ≈ a year).');
    out = { paths: Math.round(paths) || 2000, bandFactor: Math.round((bf || 1) * 100) / 100, horizons: [...new Set(hz)].sort((a, b) => a - b).slice(0, 6), riskFree: rf };
  } else if (section === 'refs') {
    const cats = (Array.isArray(v.categories) ? v.categories : String(v.categories || '').split(',')).map((c) => str(c, 60).trim()).filter(Boolean);
    if (!cats.length) err('Keep at least one reference category.');
    const rd = Number(v.retentionDays), md = Number(v.maxDocs);
    if (!(rd >= 0 && rd <= 3650)) err('Archived references are kept 0 (for ever) to 3650 days.');
    if (!(md >= 1 && md <= 200)) err('A reference holds 1 to 200 documents.');
    out = { categories: [...new Set(cats)].slice(0, 60), retentionDays: Math.round(rd) || 0, maxDocs: Math.round(md) || 40 };
  } else if (section === 'orchestrator') {
    const cr = v.chatRouting === undefined ? 'auto' : String(v.chatRouting);
    if (['auto', 'mention'].indexOf(cr) < 0) err('Chat routing is “auto” or “mention”.');
    out = { enabled: v.enabled !== false, modelRouting: v.modelRouting !== false, modelCompose: v.modelCompose !== false, chatRouting: cr === 'mention' ? 'mention' : 'auto' };
  } else return { errs: ['Unknown section.'] };
  return { errs, value: out };
}

// ------------------------------------------------------- knowledge: search --
const STOP = new Set(('a an the and or of to in on for with by at from is are was were be been this that these those it its as if then than so do does did how what which who whom when where why can could should would will shall may might must not no yes i we you he she they me my our your their us them ' +
  'kya hai hain ka ki ke ko mein me se aur kaise kaisa karna karein kare karo kab kahan kaun kis kya kyun ye yeh wo woh ho hota hoti tha thi the bhi par pe liye lie hum aap tum mera meri mere apna apne').split(/\s+/));
function stem(w) {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}
function tokens(text) {
  return (String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter((w) => !STOP.has(w) && (w.length > 1 || /\d/.test(w))).map(stem);
}
function chunk(text) {
  const paras = String(text || '').split(/\n{2,}|\n(?=#|\d+[.)]\s|[-•*]\s)/).map((p) => p.trim()).filter(Boolean);
  const out = [];
  let cur = '';
  paras.forEach((p) => {
    while (p.length > 1600) { if (cur) { out.push(cur); cur = ''; } out.push(p.slice(0, 1400)); p = p.slice(1200); }
    if ((cur + '\n' + p).length > 1200 && cur) { out.push(cur); cur = cur.split('\n').slice(-1)[0].length < 300 ? cur.split('\n').slice(-1)[0] + '\n' + p : p; }
    else cur = cur ? cur + '\n' + p : p;
  });
  if (cur) out.push(cur);
  return out;
}

function install({ app, checkApiKey, signedInUser, access, storeList, dataDir, aiAudit, gateway, extract }) {
  const FILE = process.env.CRM_AI_PLATFORM_FILE || path.join(dataDir, 'ai-platform.json');
  const KB_DIR = process.env.CRM_AI_KB_DIR || path.join(dataDir, 'ai-kb');
  const USAGE_FILE = path.join(dataDir, 'ai-usage.json');
  let state = { ver: 0, sections: {}, prompts: {}, history: [] };
  try { state = Object.assign(state, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { /* first run */ }
  function save() {
    state.history = state.history.slice(-200);
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
  }
  const D = defaults();
  const section = (k) => {
    const v = state.sections[k];
    if (v === undefined) return D[k];
    /* A built-in agent added in a later release joins a saved list — unless an administrator removed it. */
    if (k === 'agents' && v && Array.isArray(v.list)) {
      const have = new Set(v.list.map((a) => a.id)), removed = new Set(v.removed || []);
      const add = lexiDefaultAgents().filter((a) => !have.has(a.id) && !removed.has(a.id));
      return add.length ? Object.assign({}, v, { list: v.list.concat(add) }) : v;
    }
    return v;
  };

  // ------------------------------------------------------------ who is asking --
  function whoOf(req) { return whoOfUser(signedInUser(req)); }
  function whoOfUser(user) {
    if (!user) return null;
    const p = access.principal(user);
    const m = (p && p.member) || {};
    const admin = user.role === 'admin' || (p && (p.kind === 'admin' || (p.kind === 'partner' && p.unrestricted)));
    const tokens = admin ? ['admins'] : !p ? [] : p.kind === 'partner' ? ['partner:' + ((p.level && p.level.k) || 'L1')]
      : p.kind === 'staff' ? ['staff'] : ['employees'];
    return { user, p, admin, aiUser: admin || !!(m.adminFlags && m.adminFlags.useAiAssistant), tokens, name: m.name || user.email };
  }
  const isAdminReq = (req) => { const u = signedInUser(req); return !!(u && u.role === 'admin'); };
  function requireAdmin(req, res, next) {
    if (isAdminReq(req)) return next();
    res.status(403).json({ ok: false, message: 'Only an administrator can change the AI configuration.' });
  }

  // --------------------------------------------------------------- engines etc --
  function engineOn(key) { const e = section('engines')[key]; return !e || e.enabled !== false; }
  /* May this person use this feature right now? Admins always may, unless the
     feature or an engine it needs is switched off for everyone. */
  function featureCheck(who, key) {
    if (!who) return { ok: false, why: 'Sign in first.' };
    if (!who.aiUser) return { ok: false, why: 'RIA AI is not enabled for your account. An administrator can turn on “Use the RIA AI Assistant” for you.' };
    const def = FEATURES.find((f) => f.key === key);
    if (!def) return { ok: true };
    const f = section('features')[key] || { enabled: true, audience: AUDIENCE };
    if (f.enabled === false) return { ok: false, why: def.label + ' is switched off in Setup → AI Control Center.' };
    const off = def.engines.find((e) => !engineOn(e));
    if (off) return { ok: false, why: def.label + ' needs the ' + ENGINES.find((x) => x.key === off).label + ' engine, which is switched off.' };
    if (!who.admin && !who.tokens.some((t) => (f.audience || []).includes(t)))
      return { ok: false, why: def.label + ' is not available for your role.' };
    return { ok: true };
  }
  function featureCheckReq(req, key) { return featureCheck(whoOf(req), key); }
  function sourceOn(key) { const s = section('sources').internal || {}; return s[key] !== false; }
  function taskChain(task) { const t = section('tasks')[task]; return Array.isArray(t) ? t : []; }

  // ------------------------------------------------------------------ prompts --
  function promptEntry(key) { return state.prompts[key] || { active: null, versions: [] }; }
  function promptText(key) {
    const e = promptEntry(key);
    const v = e.active ? e.versions.find((x) => x.v === e.active) : null;
    if (v) return v.text;
    const def = PROMPTS.find((p) => p.key === key);
    return def && !def.builtin ? (def.def || '') : null;   // null: use the built-in text where it lives
  }
  /* Added by the gateway to whatever the page sends: the language and tone
     layer, and the answering model's own instructions. */
  function serverLayers(connectorId) {
    return [promptText('tone'), promptText('model:' + connectorId)].filter(Boolean).join('\n\n');
  }
  const validPromptKey = (k) => PROMPT_KEYS.includes(k) || (/^model:[\w-]+$/.test(k) && gateway.isModel(k.slice(6)));

  // ---------------------------------------------------------------- usage --
  let usage = { days: {} };
  try { usage = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')); } catch (e) { /* none yet */ }
  let usageDirty = false;
  setInterval(() => {
    if (!usageDirty) return;
    usageDirty = false;
    const keys = Object.keys(usage.days).sort();
    keys.slice(0, Math.max(0, keys.length - 120)).forEach((k) => delete usage.days[k]);
    fs.writeFile(USAGE_FILE, JSON.stringify(usage), { mode: 0o600 }, () => {});
  }, 30000).unref();
  function recordUsage({ connector, task, feature, ok, inChars, outChars, ms, fallback, kind }) {
    const day = new Date().toISOString().slice(0, 10);
    const d = usage.days[day] = usage.days[day] || { n: 0, failed: 0, fallback: 0, byModel: {}, byFeature: {}, byUser: {} };
    const add = (o, k) => { const x = o[k] = o[k] || { n: 0, failed: 0, inChars: 0, outChars: 0, ms: 0 }; x.n++; if (!ok) x.failed++; x.inChars += inChars || 0; x.outChars += outChars || 0; x.ms += ms || 0; };
    d.n++; if (!ok) d.failed++; if (fallback) d.fallback++;
    add(d.byModel, connector || 'none'); add(d.byFeature, feature || task || 'chat'); add(d.byUser, kind || 'unknown');
    usageDirty = true;
  }

  // ---------------------------------------------------------------- knowledge --
  fs.mkdirSync(path.join(KB_DIR, 'files'), { recursive: true });
  const KB_INDEX = path.join(KB_DIR, 'index.json');
  let kbDocs = [];
  try { kbDocs = JSON.parse(fs.readFileSync(KB_INDEX, 'utf8')); } catch (e) { /* none yet */ }
  const kbText = (d, v) => { try { return fs.readFileSync(path.join(KB_DIR, d.id + '.v' + (v || d.current) + '.txt'), 'utf8'); } catch (e) { return ''; } };
  function kbSave() { const tmp = KB_INDEX + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(kbDocs, null, 1), { mode: 0o600 }); fs.renameSync(tmp, KB_INDEX); }
  let idx = { chunks: [], df: new Map(), avg: 1 };
  function kbReindex() {
    const chunks = [];
    kbDocs.forEach((d) => {
      chunk(kbText(d)).forEach((text, i) => {
        const toks = tokens(d.title + ' ' + (d.tags || []).join(' ') + '\n' + text);
        const tf = new Map(); toks.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
        chunks.push({ doc: d.id, i, text, tf, len: toks.length || 1, title: new Set(tokens(d.title + ' ' + (d.tags || []).join(' '))) });
      });
    });
    const df = new Map();
    chunks.forEach((c) => c.tf.forEach((_, t) => df.set(t, (df.get(t) || 0) + 1)));
    idx = { chunks, df, avg: chunks.reduce((n, c) => n + c.len, 0) / (chunks.length || 1) };
  }
  kbReindex();
  function kbVisible(d, who, engine) {
    if (!d.active) return false;
    if (engine && !(d.engines || KB_ENGINES_DEFAULT).includes(engine)) return false;
    if (who.admin) return true;
    return who.tokens.some((t) => (d.audience || AUDIENCE).includes(t));
  }
  /* The passages that answer a question, among the documents this person may
     read and this engine may use. BM25 over ~1,200-character passages, with
     the document's title and tags weighted up. */
  function kbSearch(who, q, engine, n) {
    const engCfg = section('engines')[engine] || {};
    if (!engineOn('knowledge') || (engine && engCfg.knowledge === false)) return [];
    const qt = [...new Set(tokens(q))];
    if (!qt.length || !idx.chunks.length) return [];
    const ok = new Map(kbDocs.map((d) => [d.id, kbVisible(d, who, engine) ? d : null]));
    const N = idx.chunks.length, k1 = 1.2, b = 0.75;
    const scored = [];
    idx.chunks.forEach((c) => {
      const d = ok.get(c.doc);
      if (!d) return;
      let s = 0, hit = 0;
      qt.forEach((t) => {
        const f = c.tf.get(t);
        if (!f) return;
        hit++;
        const idf = Math.log(1 + (N - idx.df.get(t) + 0.5) / (idx.df.get(t) + 0.5));
        s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * c.len / idx.avg));
        if (c.title.has(t)) s += 1.5;
      });
      const cover = hit / qt.length;
      if (hit && (cover >= 0.34 || s >= 4)) scored.push({ c, d, s: s * (0.5 + cover) });
    });
    scored.sort((a, b2) => b2.s - a.s);
    const per = new Map(), out = [];
    for (const x of scored) {
      if (out.length >= (n || section('knowledge').maxChunks || 6)) break;
      const k = per.get(x.d.id) || 0;
      if (k >= 3) continue;
      per.set(x.d.id, k + 1);
      out.push({ id: x.d.id, title: x.d.title, category: x.d.category, version: x.d.current, part: x.c.i + 1, score: Math.round(x.s * 100) / 100, text: x.c.text });
    }
    return out;
  }
  function kbBlock(hits) {
    if (!hits.length) return '';
    return '<knowledge>\nThe firm’s own documents. Prefer them over general knowledge, follow them exactly, and name the document you used.\n'
      + hits.map((h) => '[' + h.category + ': ' + h.title + ' — v' + h.version + ', part ' + h.part + ']\n' + h.text).join('\n\n') + '\n</knowledge>\n\n';
  }
  function kbMeta(d) {
    const v = (d.versions || []).find((x) => x.v === d.current) || {};
    return { id: d.id, title: d.title, category: d.category, tags: d.tags || [], audience: d.audience, engines: d.engines, active: d.active,
      current: d.current, versions: (d.versions || []).map((x) => ({ v: x.v, at: x.at, by: x.by, source: x.source, file: x.file, kind: x.kind, chars: x.chars, bytes: x.bytes, note: x.note })),
      chars: v.chars || 0, kind: v.kind || 'text', file: v.file || null, createdAt: d.createdAt, createdBy: d.createdBy, updatedAt: d.updatedAt,
      parts: idx.chunks.filter((c) => c.doc === d.id).length };
  }
  function kbCleanMeta(b, prev) {
    const m = {};
    if (b.title !== undefined) m.title = str(b.title, 160).trim();
    if (b.category !== undefined) m.category = KB_CATEGORIES.includes(b.category) ? b.category : 'Other';
    if (b.tags !== undefined) m.tags = (Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(',')).map((t) => str(t, 40).trim()).filter(Boolean).slice(0, 20);
    if (b.audience !== undefined) m.audience = (Array.isArray(b.audience) ? b.audience : []).filter((a) => AUDIENCE.includes(a));
    if (b.engines !== undefined) m.engines = (Array.isArray(b.engines) ? b.engines : []).filter((e) => ENGINE_KEYS.includes(e));
    if (b.active !== undefined) m.active = b.active !== false;
    const merged = Object.assign({}, prev || {}, m);
    const errs = [];
    if (!merged.title) errs.push('Give the document a title.');
    if (!(merged.audience || []).length) errs.push('Choose at least one group who may read it.');
    if (!(merged.engines || []).length) errs.push('Choose at least one engine that may use it.');
    return { m, errs };
  }
  function readRaw(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('The file is larger than 100 MB.')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }
  /* The body of an add or a new version: typed text (JSON), or a file. */
  async function contentFrom(req) {
    const ct = String(req.get('Content-Type') || '');
    if (/application\/json/.test(ct)) {
      const b = req.body || {};
      const text = String(b.text || '').replace(/\r\n/g, '\n').trim();
      if (text.length < 10) throw Object.assign(new Error('Type the SOP or document text (at least a sentence).'), { status: 400 });
      if (text.length > 2000000) throw Object.assign(new Error('That text is too long (2 million characters at most).'), { status: 413 });
      return { meta: b, text, source: 'text', kind: 'text', bytes: Buffer.byteLength(text) };
    }
    const name = decodeURIComponent(String(req.get('X-KB-Filename') || 'document')).slice(0, 200);
    const mime = String(req.get('X-KB-Mime') || 'application/octet-stream').slice(0, 120);
    let meta = {};
    try { meta = JSON.parse(decodeURIComponent(String(req.get('X-KB-Meta') || '%7B%7D'))); } catch (e) { /* none */ }
    const buf = await readRaw(req, 100 * 1024 * 1024);
    if (!buf.length) throw Object.assign(new Error('The file is empty.'), { status: 400 });
    const r = await extract(buf, name, mime);
    if (!r.ok) throw Object.assign(new Error(r.message), { status: r.status || 422 });
    return { meta, text: r.text, source: 'file', kind: r.kind, bytes: buf.length, file: name, buf, notes: r.notes };
  }
  function kbStoreVersion(d, c, who, note) {
    const v = ((d.versions || []).reduce((m, x) => Math.max(m, x.v), 0)) + 1;
    fs.writeFileSync(path.join(KB_DIR, d.id + '.v' + v + '.txt'), c.text, { mode: 0o600 });
    if (c.buf) fs.writeFileSync(path.join(KB_DIR, 'files', d.id + '.v' + v + (path.extname(c.file || '').toLowerCase().replace(/[^.\w]/g, '') || '.bin')), c.buf, { mode: 0o600 });
    d.versions = (d.versions || []).concat([{ v, at: new Date().toISOString(), by: who.name, source: c.source, file: c.file || null, kind: c.kind,
      chars: c.text.length, bytes: c.bytes, note: str(note, 300) }]);
    d.current = v; d.updatedAt = new Date().toISOString();
    return v;
  }
  const kbErr = (res, e) => res.status(e.status || 500).json({ ok: false, message: e.message || 'That did not work.' });

  app.get('/api/ai/kb', checkApiKey, requireAdmin, (req, res) => {
    res.set('Cache-Control', 'no-store').json({ ok: true, docs: kbDocs.map(kbMeta), categories: KB_CATEGORIES, audience: AUDIENCE.map((a) => ({ key: a, label: AUDIENCE_LABEL[a] })),
      engines: ENGINES.map((e) => ({ key: e.key, label: e.label })), defaultEngines: KB_ENGINES_DEFAULT, parts: idx.chunks.length });
  });
  app.get('/api/ai/kb/:id', checkApiKey, requireAdmin, (req, res) => {
    const d = kbDocs.find((x) => x.id === req.params.id);
    if (!d) return res.status(404).json({ ok: false, message: 'No such document.' });
    const v = Number(req.query.v) || d.current;
    res.set('Cache-Control', 'no-store').json({ ok: true, doc: kbMeta(d), v, text: kbText(d, v) });
  });
  app.get('/api/ai/kb/:id/file', checkApiKey, requireAdmin, (req, res) => {
    const d = kbDocs.find((x) => x.id === req.params.id);
    const v = d && (d.versions || []).find((x) => x.v === (Number(req.query.v) || d.current));
    if (!v || !v.file) return res.status(404).json({ ok: false, message: 'There is no uploaded file for this version.' });
    const ext = path.extname(v.file).toLowerCase().replace(/[^.\w]/g, '') || '.bin';
    res.download(path.join(KB_DIR, 'files', d.id + '.v' + v.v + ext), v.file.replace(/[^\w. -]/g, '_'));
  });
  // POST /api/ai/kb — JSON {title, category, text, audience, engines, tags} or a raw file with X-KB-* headers.
  app.post('/api/ai/kb', checkApiKey, requireAdmin, async (req, res) => {
    const who = whoOf(req);
    try {
      const c = await contentFrom(req);
      const meta = Object.assign({ audience: AUDIENCE.slice(), engines: KB_ENGINES_DEFAULT.slice(), category: 'SOP', active: true }, c.meta || {});
      if (!meta.title && c.file) meta.title = c.file.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const { m, errs } = kbCleanMeta(meta, null);
      if (errs.length) return res.status(400).json({ ok: false, message: errs.join(' ') });
      const d = Object.assign({ id: 'KB-' + crypto.randomBytes(5).toString('hex').toUpperCase(), versions: [], createdAt: new Date().toISOString(), createdBy: who.name, active: true }, m);
      kbStoreVersion(d, c, who, (c.meta || {}).note || 'First version');
      kbDocs.push(d); kbSave(); kbReindex();
      aiAudit(req, 'kb.added', { doc: d.id, title: d.title, category: d.category, source: c.source, kind: c.kind, chars: c.text.length });
      res.json({ ok: true, doc: kbMeta(d), notes: c.notes || [], preview: c.text.slice(0, 600) });
    } catch (e) { kbErr(res, e); }
  });
  app.post('/api/ai/kb/:id/content', checkApiKey, requireAdmin, async (req, res) => {
    const d = kbDocs.find((x) => x.id === req.params.id);
    if (!d) return res.status(404).json({ ok: false, message: 'No such document.' });
    const who = whoOf(req);
    try {
      const c = await contentFrom(req);
      const v = kbStoreVersion(d, c, who, (c.meta || {}).note || 'Updated');
      kbSave(); kbReindex();
      aiAudit(req, 'kb.version', { doc: d.id, title: d.title, v, source: c.source, kind: c.kind, chars: c.text.length });
      res.json({ ok: true, doc: kbMeta(d), preview: c.text.slice(0, 600) });
    } catch (e) { kbErr(res, e); }
  });
  app.put('/api/ai/kb/:id', checkApiKey, requireAdmin, (req, res) => {
    const d = kbDocs.find((x) => x.id === req.params.id);
    if (!d) return res.status(404).json({ ok: false, message: 'No such document.' });
    const { m, errs } = kbCleanMeta(req.body || {}, d);
    if (errs.length) return res.status(400).json({ ok: false, message: errs.join(' ') });
    const changed = Object.keys(m).filter((k) => JSON.stringify(m[k]) !== JSON.stringify(d[k]));
    Object.assign(d, m, { updatedAt: new Date().toISOString() });
    kbSave(); kbReindex();
    if (changed.length) aiAudit(req, 'kb.updated', { doc: d.id, title: d.title, fields: changed });
    res.json({ ok: true, doc: kbMeta(d) });
  });
  app.post('/api/ai/kb/:id/restore', checkApiKey, requireAdmin, (req, res) => {
    const d = kbDocs.find((x) => x.id === req.params.id);
    const v = Number((req.body || {}).v);
    if (!d || !(d.versions || []).some((x) => x.v === v)) return res.status(404).json({ ok: false, message: 'No such version.' });
    const was = d.current;
    d.current = v; d.updatedAt = new Date().toISOString();
    kbSave(); kbReindex();
    aiAudit(req, 'kb.restored', { doc: d.id, title: d.title, from: was, to: v });
    res.json({ ok: true, doc: kbMeta(d) });
  });
  app.delete('/api/ai/kb/:id', checkApiKey, requireAdmin, (req, res) => {
    const i = kbDocs.findIndex((x) => x.id === req.params.id);
    if (i < 0) return res.status(404).json({ ok: false, message: 'No such document.' });
    const [d] = kbDocs.splice(i, 1);
    kbSave(); kbReindex();
    (d.versions || []).forEach((v) => { try { fs.unlinkSync(path.join(KB_DIR, d.id + '.v' + v.v + '.txt')); } catch (e) { /* gone */ } });
    aiAudit(req, 'kb.removed', { doc: d.id, title: d.title });
    res.json({ ok: true });
  });
  // POST /api/ai/kb/search {q, engine?, n?} — what this person may read, for this engine.
  app.post('/api/ai/kb/search', checkApiKey, (req, res) => {
    const who = whoOf(req);
    const f = featureCheck(who, 'knowledge');
    if (!f.ok) return res.status(who ? 403 : 401).json({ ok: false, message: f.why });
    const b = req.body || {};
    const engine = ENGINE_KEYS.includes(b.engine) ? b.engine : 'knowledge';
    res.json({ ok: true, hits: kbSearch(who, str(b.q, 1000), engine, Math.min(12, Number(b.n) || 0) || undefined) });
  });

  // ------------------------------------------------------------- config routes --
  const ctx = { isModel: (id) => gateway.isModel(id), usable: (id) => gateway.usable(id), name: (id) => gateway.name(id) };
  function adminView() {
    return {
      ver: state.ver, sections: Object.fromEntries(SECTIONS.map((k) => [k, section(k)])), defaults: D,
      catalog: { engines: ENGINES, features: FEATURES, audience: AUDIENCE.map((a) => ({ key: a, label: AUDIENCE_LABEL[a] })), routeTargets: ROUTE_TARGETS,
        builtinRoutes: BUILTIN_ROUTES, tasks: TASKS, prompts: PROMPTS.concat(gateway.models().map((id) => ({ key: 'model:' + id, label: 'Model-specific instructions — ' + gateway.name(id), where: 'server', def: '' }))),
        profiles: PROFILES, kbCategories: KB_CATEGORIES, models: gateway.models().map((id) => ({ id, name: gateway.name(id), usable: gateway.usable(id).ok })),
        lexi: { tools: LEXI.tools || [], levels: LEXI.levels || {}, approvers: LEXI.approvers || {}, defaultAgents: lexiDefaultAgents() } },
      prompts: Object.fromEntries(Object.keys(state.prompts).map((k) => [k, state.prompts[k]])),
      history: state.history.slice(-60).reverse().map((h) => ({ ver: h.ver, at: h.at, by: h.by, section: h.section, reason: h.reason, restoredFrom: h.restoredFrom || null })),
    };
  }
  app.get('/api/ai/platform', checkApiKey, requireAdmin, (req, res) => res.set('Cache-Control', 'no-store').json(Object.assign({ ok: true }, adminView())));
  /* What the page needs to behave as configured, for this person. */
  app.get('/api/ai/platform/public', checkApiKey, (req, res) => {
    const who = whoOf(req);
    if (!who) return res.json({ ok: false, signedIn: false });   // a public page asks too; not an error
    const feats = Object.fromEntries(FEATURE_KEYS.map((k) => { const c = featureCheck(who, k); return [k, { ok: c.ok, why: c.ok ? '' : c.why }]; }));
    const r = section('routing');
    res.set('Cache-Control', 'no-store').json({ ok: true, ver: state.ver, features: feats,
      engines: Object.fromEntries(ENGINE_KEYS.map((k) => [k, engineOn(k)])),
      routing: { builtins: r.builtins, rules: r.rules.filter((x) => x.enabled) },
      prompts: Object.fromEntries(PROMPTS.filter((p) => p.where === 'page').map((p) => [p.key, promptText(p.key)])),
      finance: section('finance'), sources: { internal: section('sources').internal, liveMarket: section('sources').liveMarket },
      knowledge: { disabledBuiltin: section('knowledge').disabledBuiltin, docs: kbDocs.filter((d) => kbVisible(d, who, '')).length } });
  });
  // PUT /api/ai/platform/:section {value, reason}
  app.put('/api/ai/platform/:section', checkApiKey, requireAdmin, (req, res) => {
    const key = req.params.section;
    if (!SECTIONS.includes(key)) return res.status(404).json({ ok: false, message: 'Unknown section.' });
    const b = req.body || {};
    const { errs, value } = validate(key, b.value, ctx);
    if (errs.length) { aiAudit(req, 'platform.refused', { section: key, problems: errs.slice(0, 8) }); return res.status(400).json({ ok: false, message: errs.join(' '), problems: errs }); }
    const before = section(key);
    if (JSON.stringify(before) === JSON.stringify(value)) return res.json(Object.assign({ ok: true, unchanged: true }, adminView()));
    const who = whoOf(req);
    state.ver++;
    state.sections[key] = value;
    state.history.push({ ver: state.ver, at: new Date().toISOString(), by: who.name, section: key, reason: str(b.reason, 300), before, after: value });
    save();
    aiAudit(req, 'platform.changed', { section: key, ver: state.ver, reason: str(b.reason, 300) });
    res.json(Object.assign({ ok: true }, adminView()));
  });
  // POST /api/ai/platform/restore {ver} — put a section back as it was after that version.
  app.post('/api/ai/platform/restore', checkApiKey, requireAdmin, (req, res) => {
    const ver = Number((req.body || {}).ver);
    const h = state.history.find((x) => x.ver === ver);
    if (!h) return res.status(404).json({ ok: false, message: 'No such version.' });
    const { errs, value } = validate(h.section, h.after, ctx);
    if (errs.length) return res.status(409).json({ ok: false, message: 'That version can no longer be applied: ' + errs.join(' ') });
    const who = whoOf(req);
    const before = section(h.section);
    state.ver++;
    state.sections[h.section] = value;
    state.history.push({ ver: state.ver, at: new Date().toISOString(), by: who.name, section: h.section, reason: 'Restored version ' + ver, restoredFrom: ver, before, after: value });
    save();
    aiAudit(req, 'platform.restored', { section: h.section, ver: state.ver, from: ver });
    res.json(Object.assign({ ok: true }, adminView()));
  });

  // ---- prompts: draft → test → approve → activate, and rollback ----
  function promptOr404(req, res) {
    const key = String(req.params.key || '');
    if (!validPromptKey(key)) { res.status(404).json({ ok: false, message: 'Unknown prompt.' }); return null; }
    return state.prompts[key] = state.prompts[key] || { active: null, versions: [] };
  }
  app.post('/api/ai/platform/prompts/:key/draft', checkApiKey, requireAdmin, (req, res) => {
    const e = promptOr404(req, res); if (!e) return;
    const text = String((req.body || {}).text || '').replace(/\r\n/g, '\n').trim();
    if (text.length > 20000) return res.status(400).json({ ok: false, message: 'A prompt can be 20,000 characters at most.' });
    if (!text && !String(req.params.key).startsWith('model:') && req.params.key !== 'report') return res.status(400).json({ ok: false, message: 'Write the instruction text.' });
    const who = whoOf(req);
    const v = e.versions.reduce((m, x) => Math.max(m, x.v), 0) + 1;
    e.versions.push({ v, text, note: str((req.body || {}).note, 300), by: who.name, at: new Date().toISOString(), status: 'draft', tests: [] });
    save();
    aiAudit(req, 'prompt.draft', { prompt: req.params.key, v });
    res.json(Object.assign({ ok: true, v }, adminView()));
  });
  app.post('/api/ai/platform/prompts/:key/test', checkApiKey, requireAdmin, (req, res) => {
    const e = promptOr404(req, res); if (!e) return;
    const v = e.versions.find((x) => x.v === Number((req.body || {}).v));
    if (!v) return res.status(404).json({ ok: false, message: 'No such version.' });
    const q = str((req.body || {}).question, 1000) || 'Introduce yourself in two sentences.';
    gateway.ask({ system: v.text || '(no instruction)', question: q, req, task: 'chat' }, (r) => {
      v.tests = (v.tests || []).concat([{ at: new Date().toISOString(), ok: !!r.ok, connector: r.connector || null, question: q.slice(0, 200) }]).slice(-10);
      save();
      aiAudit(req, 'prompt.tested', { prompt: req.params.key, v: v.v, ok: !!r.ok, connector: r.connector || null });
      res.json({ ok: !!r.ok, text: r.ok ? r.text : '', message: r.ok ? '' : r.message, connector: r.connector || null });
    });
  });
  app.post('/api/ai/platform/prompts/:key/approve', checkApiKey, requireAdmin, (req, res) => {
    const e = promptOr404(req, res); if (!e) return;
    const v = e.versions.find((x) => x.v === Number((req.body || {}).v));
    if (!v) return res.status(404).json({ ok: false, message: 'No such version.' });
    const who = whoOf(req);
    v.status = 'approved'; v.approvedBy = who.name; v.approvedAt = new Date().toISOString();
    if ((req.body || {}).activate) e.active = v.v;
    save();
    aiAudit(req, 'prompt.approved', { prompt: req.params.key, v: v.v, activated: !!(req.body || {}).activate, ownDraft: v.by === who.name });
    res.json(Object.assign({ ok: true }, adminView()));
  });
  // Activate an approved version (rolling back is activating an earlier one), or {v: null} for the built-in default.
  app.post('/api/ai/platform/prompts/:key/activate', checkApiKey, requireAdmin, (req, res) => {
    const e = promptOr404(req, res); if (!e) return;
    const want = (req.body || {}).v;
    if (want === null) { const was = e.active; e.active = null; save(); aiAudit(req, 'prompt.activated', { prompt: req.params.key, from: was, to: 'default' }); return res.json(Object.assign({ ok: true }, adminView())); }
    const v = e.versions.find((x) => x.v === Number(want));
    if (!v) return res.status(404).json({ ok: false, message: 'No such version.' });
    if (v.status !== 'approved') return res.status(409).json({ ok: false, message: 'Approve this version before activating it.' });
    const was = e.active;
    e.active = v.v;
    save();
    aiAudit(req, 'prompt.activated', { prompt: req.params.key, from: was, to: v.v });
    res.json(Object.assign({ ok: true }, adminView()));
  });

  app.get('/api/ai/usage', checkApiKey, requireAdmin, (req, res) => {
    const days = Math.max(1, Math.min(120, Number(req.query.days) || 30));
    const keys = Object.keys(usage.days).sort().slice(-days);
    res.set('Cache-Control', 'no-store').json({ ok: true, days: keys.map((k) => Object.assign({ day: k }, usage.days[k])) });
  });

  return {
    engineOn, featureCheck, featureCheckReq, sourceOn, taskChain, promptText, serverLayers, recordUsage, whoOf,
    kbSearch, kbBlock, finance: () => section('finance'), marketRefreshHours: () => section('sources').marketRefreshHours,
    whoOfUser, AUDIENCE, APPROVERS,
    marketBoard: () => section('marketBoard'), predictConfig: () => section('predict'), refsConfig: () => section('refs'),
    lexi: () => ({ agents: section('agents').list, tools: section('agentTools').tools, approvals: section('approvals'), orchestrator: section('orchestrator') }),
    FEATURES, ENGINES,
  };
}

module.exports = { install, validate, defaults, tokens, chunk, ENGINES, FEATURES, AUDIENCE };
