/* DEPARTMENT-WISE (FUNCTION-WISE) ARCHITECTURE — read by the page and by the
   server (access.js require()s this same file), so the two can never disagree
   about who may reach what.

   WHAT IS CODE AND WHAT IS CONFIGURATION (09-12-2026)
   - Code knows only what a screen IS: its id, the permission module can() asks
     about on it, and the stores its records live in (SCREENS). A new screen is
     new code anyway.
   - Everything about how the firm is organised is configuration, stored in
     config.deptArch and edited in Setup › Department & Module Management:
     the modules (a module is a named group of screens — its submodules), which
     department runs which module, the actions allowed at department, module,
     submodule and feature level, the order of departments, modules and
     submodules, the sections of the side menu, the common modules, what is
     shared across departments or given to one person, and the on/off switch.
   - The firm's Work Track sheet (08-12-2026) is only the STARTING POINT: the
     first time an administrator opens BOSS it is written into the
     configuration (migrate()), and from then on the configuration alone
     decides. Reset in Setup puts the sheet back.

   The sheet:
     Operations          CMS · Project Tracker · QMS
     Sales               LMS · RMS
     Marketing           Campaign · Webinar · Social Media
     Legal & Compliance  Compliance · Audit
     Research            MF Research · Stock Research · Insurance Research
     Management          Dashboards · Reports · Analytical · Insights
     HR                  Recruitment · Induction · Development · Appraisal ·
                         Incentive · Exit · Leave · Attendance · Company
                         Policies · Assets · Organisational Structure ·
                         Certification · Password Management
     Finance             Accounts · Expense · Salary · GST · Finance
                         Compliance · Subscriptions · Reimbursement
     Technology          Ticketing System
     Common for all      DST · DBT · DJT · DWT · Report (Department Wise)
     Partner             Partner Module · Client Related module

   HOW ACCESS WORKS
   - The department is a CEILING, not a grant. A person's role and permissions
     still decide what they may do; the department decides which modules and
     submodules they reach at all, and the most any action in them can be.
     Administrators are never limited by it; partners follow their level.
   - Somebody in several departments gets the union. Common modules are
     everybody's; staff with no department reach only those.
   - Records of a module outside a person's reach are visible only where they
     are linked to the person's own work (the client on their review).

   CONFIG SHAPE (config.deptArch, v: 2)
     enforce     on unless false
     modules     [{id, label, full, icon, views:[screen ids, in order], setup:[Setup tabs], status:'live'|'planned'}]
     map         {deptId: {moduleId: true | [actions] | {actions:[...], off:bool, subs:{screen: false | [actions]}}}}
     order       {deptId: [moduleIds]}            the module sequence in that department
     deptOrder   [deptIds]                        the department sequence in the side menu
     common      [moduleIds]
     cross       [{dept, fn, actions}]
     userGrants  {memberId: {moduleId: true | [actions]}}
     sections    [{id, kind:'departments'|'common'|'hr'|'payouts'|'custom', label, icon, fns:[moduleIds] (custom), hidden}]
   Before migration (no `v`), a department with nothing in `map` runs the sheet's
   modules for its kind, so a server started before any administrator has opened
   the page behaves exactly as the sheet says. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeptArch = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ACTIONS = ['view', 'create', 'edit', 'delete', 'import', 'export', 'download', 'upload', 'approve', 'assign',
    'reassign', 'changeStage', 'changeStatus', 'bulkUpdate'];
  /* What a write to a store needs: an add needs create, a removal delete, any
     other change one of these. */
  const CHANGE_ACTIONS = ['edit', 'assign', 'reassign', 'changeStage', 'changeStatus', 'bulkUpdate', 'approve', 'upload', 'import'];
  /* The permissions Setup shows, and the features each is made of (the feature
     level is the single action). */
  const PERM_COLS = [
    ['view', 'View', ['view']], ['create', 'Create', ['create']], ['edit', 'Edit', ['edit']], ['delete', 'Delete', ['delete']],
    ['approve', 'Approve', ['approve']], ['export', 'Export', ['export', 'download']], ['import', 'Import', ['import', 'upload']],
    ['manage', 'Manage', ['assign', 'reassign', 'changeStage', 'changeStatus', 'bulkUpdate']]];
  const FEATURE_LABELS = { view: 'View', create: 'Create', edit: 'Edit', delete: 'Delete', import: 'Import', export: 'Export',
    download: 'Download', upload: 'Upload', approve: 'Approve', assign: 'Assign', reassign: 'Reassign',
    changeStage: 'Change stage', changeStatus: 'Change status', bulkUpdate: 'Bulk update' };

  /* WHAT A SCREEN IS. perm: the permission module can() is asked with on it.
     shared: stores whose records others' work touches (outside the module, only
     the records linked to a person's own work are visible). closed: stores that
     are the module's alone (closed to anybody outside it). A screen not listed
     here has neither. */
  const SCREENS = {
    cms: { perm: 'CMS', shared: ['clients'] },
    lms: { perm: 'LMS', shared: ['leads'] },
    lng: { perm: 'LMS', shared: ['leads'] },
    rms: { perm: 'RMS', shared: ['reviews'] },
    projects: { perm: 'Projects', shared: ['projects', 'projectTasks', 'projectClients'] },
    queries: { perm: 'Queries', shared: ['queries', 'queryReplies'] },
    campaigns: { perm: 'Campaigns', closed: ['campaigns', 'campaignRecipients', 'creatives'] },
    webinar: { perm: 'Campaigns' },
    partners: { perm: 'Partners' },
    recommendations: { perm: 'Recommendations' },
    transactions: { perm: 'Transactions' },
    meetings: { perm: 'Meetings' },
    calls: { perm: 'Calls' },
    dst: { perm: 'DST' },
    business: { perm: 'Business' },
    pqs: { perm: 'PQS' },
  };

  /* The sheet's modules, as the first configuration. '@blueprint' stands for
     every blueprint sub-module, however many are registered. */
  const DEFAULT_MODULES = [
    // Operations
    { id: 'cms', label: 'CMS', full: 'Client Management System', icon: '👥',
      views: ['cms', 'portfolio', 'iseqforms', 'cifforms', 'ctforms', 'profileforms', 'inslife', 'inshealth', 'insgeneral',
        'recommendations', 'transactions', 'nsemf', 'meetings', 'calls', 'calculators', 'proposals'] },
    { id: 'projects', label: 'Project Tracker', full: 'Projects Tracker', icon: '📁', views: ['projects'] },
    { id: 'qms', label: 'QMS', full: 'Query Management System', icon: '❓', views: ['queries'] },
    // Sales
    { id: 'lms', label: 'LMS', full: 'Lead Management System', icon: '🎯', views: ['lms', 'lng', 'fqtests', 'webfq', 'meetings', 'calls', 'calculators', 'proposals'] },
    /* An RM raises the allocation and its orders from the review, so Execution Tracker and the
       Transaction Tracker are RMS's as much as CMS's. */
    { id: 'rms', label: 'RMS', full: 'Review Management System', icon: '🔁',
      views: ['rms', 'arc', 'portfolio', 'mailbox', 'planforms', '@blueprint', 'meetings', 'calls', 'recommendations', 'transactions'] },
    // Marketing
    { id: 'campaign', label: 'Campaign', full: 'Campaigns & Marketing', icon: '📣', views: ['campaigns', 'partners'] },
    { id: 'webinar', label: 'Webinar', full: 'Webinar Management', icon: '🎥', views: ['webinar'] },
    { id: 'socialmedia', label: 'Social Media', icon: '📱', status: 'planned' },
    // Legal & Compliance
    { id: 'compliance', label: 'Compliance', full: 'Compliance Center', icon: '⚖️', setup: ['compliancecenter'] },
    { id: 'audit', label: 'Audit', full: 'Audit Log & Settings History', icon: '🧾', setup: ['audit', 'settingsaudit'] },
    // Research
    { id: 'mfresearch', label: 'MF Research', icon: '📊', status: 'planned' },
    { id: 'stockresearch', label: 'Stock Research', full: 'Market Intelligence', icon: '📈', views: ['market'] },
    { id: 'insresearch', label: 'Insurance Research', icon: '🛡️', status: 'planned' },
    // Management
    { id: 'dashboards', label: 'Dashboards', full: 'MIS — Management Information System', icon: '🖥️', views: ['mis'] },
    { id: 'reports', label: 'Reports', icon: '📑', views: ['reports'] },
    { id: 'analytical', label: 'Analytical', full: 'Analytics', icon: '📉', views: ['analytics'] },
    { id: 'insights', label: 'Insights', full: 'Market Intelligence', icon: '🔎', views: ['market'] },
    // HR
    { id: 'recruitment', label: 'Recruitment', icon: '🧲', status: 'planned' },
    { id: 'induction', label: 'Induction', icon: '🚪', status: 'planned' },
    { id: 'development', label: 'Development', full: 'Learning Analytics & Skill Development', icon: '🎓',
      views: ['sdcanalytics'], setup: ['sdccourses', 'sdcvideos'] },
    { id: 'appraisal', label: 'Appraisal', full: 'Appraisal Management', icon: '⭐', views: ['hrappraisal'], setup: ['appraisalsetup'] },
    { id: 'incentive', label: 'Incentive', full: 'Incentive Management', icon: '💸', views: ['hrincentive'], setup: ['incentivegrid'] },
    { id: 'exit', label: 'Exit', icon: '👋', status: 'planned' },
    { id: 'leave', label: 'Leave Management System', icon: '🌴', views: ['hrdashboard'], setup: ['hrsettings'] },
    { id: 'attendance', label: 'Attendance Management System', icon: '🕘', views: ['hrdashboard', 'hrattendance'], setup: ['hrsources'] },
    { id: 'policies', label: 'Company Policies', icon: '📘', status: 'planned' },
    { id: 'assets', label: 'Asset Management System', icon: '💻', status: 'planned' },
    { id: 'orgstructure', label: 'Organisational Structure', full: 'Team Members & Reporting Chart', icon: '🏢', views: ['teammembers'] },
    { id: 'certification', label: 'Certification Management', icon: '📜', status: 'planned' },
    { id: 'passwords', label: 'Password Management', full: 'Users & Access — passwords', icon: '🔑', setup: ['usermanagement'] },
    // Finance
    { id: 'accounts', label: 'Accounts', icon: '📒', status: 'planned' },
    { id: 'expense', label: 'Expense', icon: '🧾', status: 'planned' },
    { id: 'salary', label: 'Salary', icon: '💰', status: 'planned' },
    { id: 'gst', label: 'GST', icon: '🏛️', status: 'planned' },
    { id: 'fincompliance', label: 'Finance Related Compliance', icon: '✅', status: 'planned' },
    { id: 'subscriptions', label: 'All Subscriptions (Platforms)', icon: '🔁', status: 'planned' },
    { id: 'reimbursement', label: 'Reimbursement System', icon: '💳', status: 'planned' },
    /* Not on the sheet, but a finance module the firm already runs: brokerage and partner payouts. */
    { id: 'payouts', label: 'Payouts', full: 'Brokerage & Payouts', icon: '💰',
      views: ['pydash', 'pyimports', 'pyclients', 'pyreports', 'pyrates', 'pypartner', 'pyledger', 'pyaudit', 'pysettings'] },
    // Technology
    { id: 'ticketing', label: 'Ticketing System', icon: '🎫', status: 'planned' },
    // Common for all
    { id: 'dst', label: 'DST', full: 'Daily Service Tracker', icon: '🧰', views: ['dst', 'taskapprovals'] },
    { id: 'dbt', label: 'DBT', full: 'Daily Business Tracker', icon: '💼', views: ['business'] },
    { id: 'djt', label: 'DJT', full: 'Daily Job Tracker', icon: '🗒️', views: ['djt'] },
    { id: 'dwt', label: 'DWT', full: 'Daily Working Tracker', icon: '⏱️', views: ['dwt'] },
    { id: 'deptreport', label: 'Report (Department Wise)', full: 'Department Report', icon: '🏬', views: ['deptreport'] },
    // Partner
    { id: 'partnermod', label: 'Partner Module', full: 'Partner Journey', icon: '🤝',
      views: ['mypj', 'myteam', 'pps', 'pms', 'png', 'pob', 'pqs', 'ppo', 'ppf', 'ptprofile'] },
    { id: 'clientrel', label: 'Client Related module', full: 'Clients, reviews and portfolios', icon: '🧑‍🤝‍🧑',
      views: ['cms', 'rms', 'portfolio', 'lms'] },
  ];
  /* The Setup screens each module's settings live on (09-12-2026): what a department admin of a
     department running the module may open in Setup, and nothing else of Setup. */
  const MODULE_SETUP = {
    cms: ['cfg_cms', 'cfg_alloc', 'cfg_meetings', 'cfg_calls', 'cifconfig', 'iseq'],
    lms: ['cfg_lms', 'cfg_meetings', 'cfg_calls', 'fqtest'],
    rms: ['cfg_rms', 'cfg_arc', 'cfg_alloc', 'allocdrafts', 'sevenevents', 'gab', 'fsl', 'deckcopy'],
    projects: ['cfg_projects'], qms: ['queries'], campaign: ['cfg_campaign', 'templatesettings', 'creatives'],
    dst: ['cfg_dst'], dbt: ['cfg_business'], dwt: ['cfg_dwt'], partnermod: ['partnerlevels', 'partnertargets'],
  };
  /* 1: each module's Setup screens. 2: Webinar went live (its screen, webinars.js). */
  const SETUP_REV = 4;
  DEFAULT_MODULES.forEach((m) => { const add = MODULE_SETUP[m.id] || []; if (add.length) m.setup = Array.from(new Set((m.setup || []).concat(add))); });
  const FUNCTIONS = DEFAULT_MODULES;   // the name the rest of BOSS has used
  const COMMON = ['dst', 'dbt', 'djt', 'dwt', 'deptreport'];

  /* The sheet's departments. `match` finds the firm's own department of the same
     kind in Setup › Departments, however it is spelled there ("IT" is Technology,
     "Accounts" is Finance). */
  const DEPARTMENTS = [
    { key: 'operations', name: 'Operations', icon: '🛠️', match: ['operations', 'operation', 'ops', 'sale operations'], functions: ['cms', 'projects', 'qms'] },
    { key: 'sales', name: 'Sales', icon: '🎯', match: ['sales', 'sale'], functions: ['lms', 'rms'] },
    { key: 'marketing', name: 'Marketing', icon: '📣', match: ['marketing'], functions: ['campaign', 'webinar', 'socialmedia'] },
    { key: 'legal', name: 'Legal & Compliance', icon: '⚖️', match: ['legal compliance', 'legal', 'compliance'], functions: ['compliance', 'audit'] },
    { key: 'research', name: 'Research', icon: '🔬', match: ['research'], functions: ['mfresearch', 'stockresearch', 'insresearch'] },
    { key: 'management', name: 'Management', icon: '🧭', match: ['management'], functions: ['dashboards', 'reports', 'analytical', 'insights'] },
    { key: 'hr', name: 'HR', icon: '🧑‍💼', match: ['hr', 'human resource', 'human resources'],
      functions: ['recruitment', 'induction', 'development', 'appraisal', 'incentive', 'exit', 'leave', 'attendance', 'policies', 'assets',
        'orgstructure', 'certification', 'passwords'] },
    { key: 'finance', name: 'Finance', icon: '🏦', match: ['finance', 'accounts', 'account', 'accounting'],
      functions: ['accounts', 'expense', 'salary', 'gst', 'fincompliance', 'subscriptions', 'reimbursement', 'payouts'] },
    { key: 'technology', name: 'Technology', icon: '💻', match: ['technology', 'it', 'tech'], functions: ['ticketing'] },
    { key: 'partner', name: 'Partner', icon: '🤝', match: ['partner', 'partners'], functions: ['partnermod', 'clientrel'] },
  ];

  /* The side menu's sections, in order, as they start. Departments hold every
     module a person's departments run, each with its submodules inside; Common
     (with the learning library) and HR stay outside, as the firm asked. */
  const DEFAULT_SECTIONS = [
    { id: 'departments', kind: 'departments', label: 'Departments', icon: '🏬' },
    { id: 'common', kind: 'common', label: 'Common', icon: '🧰' },
    { id: 'hr', kind: 'hr', label: 'HR', icon: '🧑‍💼' },
    { id: 'payouts', kind: 'payouts', label: 'Payouts', icon: '💰' },
  ];
  /* Everybody's whatever their department: their attendance, incentive and appraisal
     (HR's own rules decide what each shows), the learning library, payouts (their own
     earnings; payout/ decides the rest), and pages that are no business function. */
  const PERSONAL_VIEWS = ['dashboard', 'profile', 'settings', 'approvals', 'deleterequests', 'skills', 'upskill', 'sdcanalytics',
    'hrattendance', 'hrincentive', 'hrappraisal', 'recyclebin', 'import', 'deptfn', 'calendar',
    'pydash', 'pyimports', 'pyclients', 'pyreports', 'pyrates', 'pypartner', 'pyledger', 'pyaudit', 'pysettings'];
  const LEARNING_VIEWS = ['skills', 'upskill', 'sdcanalytics'];

  const norm = (x) => String(x || '').toLowerCase().replace(/&/g, ' ').replace(/\bdept\b|\bdepartment\b/g, ' ')
    .replace(/[^a-z]+/g, ' ').trim();
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const uniq = (a) => Array.from(new Set(a));
  function settings(cfg) { return (cfg && cfg.deptArch && typeof cfg.deptArch === 'object') ? cfg.deptArch : {}; }
  const isMigrated = (cfg) => settings(cfg).v === 2;
  const isLive = (f) => !!f && f.status !== 'planned';
  function enforced(cfg) { return settings(cfg).enforce !== false; }

  /* ---- modules ---- */
  function normModule(m) {
    if (!m || !m.id || !m.label) return null;
    const views = Array.isArray(m.views) ? uniq(m.views.filter((v) => typeof v === 'string' && v)) : [];
    return { id: String(m.id), label: String(m.label), full: m.full ? String(m.full) : '', icon: m.icon || '🧩', views,
      setup: Array.isArray(m.setup) ? m.setup.slice() : [], status: m.status === 'planned' || (!views.length && !(m.setup || []).length) ? 'planned' : 'live',
      custom: !!m.custom };
  }
  /* Memoised on the configuration object, since the page asks thousands of times a draw.
     A saved change is a new object (the store is read afresh), so nothing goes stale. */
  const memo = typeof WeakMap === 'function' ? new WeakMap() : null;
  const EMPTY = {};
  function cached(cfg, key, make) {
    const s = cfg && cfg.deptArch && typeof cfg.deptArch === 'object' ? cfg.deptArch : null;
    if (!memo || !s) return make();
    let m = memo.get(s);
    if (!m) { m = {}; memo.set(s, m); }
    if (!(key in m)) m[key] = make();
    return m[key];
  }
  /* The modules as the firm has them: the stored list once migrated, the sheet's
     (plus any planned ones added under the first version) before. */
  function allFunctions(cfg) {
    return cached(cfg, 'mods', () => {
      const s = settings(cfg);
      if (Array.isArray(s.modules) && s.modules.length) return s.modules.map(normModule).filter(Boolean);
      const legacy = (Array.isArray(s.custom) ? s.custom : []).filter((f) => f && f.id && f.label)
        .map((f) => ({ id: String(f.id), label: String(f.label), icon: f.icon || '🧩', status: 'planned', custom: true }));
      return DEFAULT_MODULES.concat(legacy).map(normModule).filter(Boolean);
    });
  }
  function fnById(id, cfg) { return allFunctions(cfg).find((f) => f.id === id) || null; }
  function customFunctions(cfg) { return allFunctions(cfg).filter((f) => f.custom); }
  function commonFunctions(cfg) {
    const c = settings(cfg).common;
    return Array.isArray(c) ? c.filter((id) => fnById(id, cfg)) : COMMON.filter((id) => fnById(id, cfg));
  }
  function defaultFor(dept) {
    const n = norm(dept && dept.name);
    if (!n) return null;
    return DEPARTMENTS.find((d) => d.match.some((m) => norm(m) === n)) || null;
  }

  /* ---- what a department runs ---- */
  /* One entry, whatever shape it was stored in: {actions, off, subs}. */
  function normEntry(e) {
    if (e === true) return { actions: ACTIONS.slice(), off: false, subs: {} };
    if (Array.isArray(e)) return { actions: e.filter((a) => ACTIONS.indexOf(a) >= 0), off: false, subs: {} };
    if (e && typeof e === 'object') {
      const subs = {};
      Object.keys(e.subs || {}).forEach((v) => {
        const x = e.subs[v];
        if (x === false) subs[v] = false;
        else if (Array.isArray(x)) subs[v] = x.filter((a) => ACTIONS.indexOf(a) >= 0);
      });
      return { actions: e.actions === true || e.actions === undefined ? ACTIONS.slice() : (Array.isArray(e.actions) ? e.actions.filter((a) => ACTIONS.indexOf(a) >= 0) : []),
        off: !!e.off, subs };
    }
    return null;
  }
  /* Every module a department has, in its order, with what each allows — the ones
     switched off included (for Setup); departmentFunctions() leaves those out. */
  function departmentEntries(dept, cfg) {
    const s = settings(cfg);
    const own = dept && dept.id && s.map && s.map[dept.id];
    const out = [];
    if (own && typeof own === 'object') {
      Object.keys(own).forEach((fid) => { const e = normEntry(own[fid]); if (e && fnById(fid, cfg)) out.push(Object.assign({ fn: fid }, e)); });
    } else if (!isMigrated(cfg)) {
      const d = defaultFor(dept);
      if (d) d.functions.forEach((fid) => { if (fnById(fid, cfg)) out.push({ fn: fid, actions: ACTIONS.slice(), off: false, subs: {} }); });
    }
    const order = (s.order && dept && s.order[dept.id]) || [];
    const at = (fid) => { const i = order.indexOf(fid); return i < 0 ? 1e6 : i; };
    return out.map((e, i) => [e, i]).sort((a, b) => (at(a[0].fn) - at(b[0].fn)) || (a[1] - b[1])).map((x) => x[0]);
  }
  function departmentFunctions(dept, cfg) {
    const out = {};
    departmentEntries(dept, cfg).forEach((e) => { if (!e.off) out[e.fn] = e.actions.slice(); });
    return out;
  }
  function departmentsOf(member, cfg) {
    const all = (cfg && Array.isArray(cfg.departments)) ? cfg.departments : [];
    const ids = Array.isArray(member && member.departments) ? member.departments : [];
    const out = ids.map((id) => all.find((d) => d && d.id === id)).filter((d) => d && d.active !== false);
    /* An account that still has only the old single line of text. */
    if (!out.length && !ids.length && member && member.department) {
      const hit = all.find((d) => d && norm(d.name) === norm(member.department));
      if (!hit || hit.active !== false) out.push(hit || { id: '', name: String(member.department) });
    }
    return out;
  }
  /* The departments in the order the side menu shows them. */
  function orderedDepartments(cfg) {
    const all = ((cfg && cfg.departments) || []).filter((d) => d && d.active !== false);
    const order = settings(cfg).deptOrder || [];
    const at = (d) => { const i = order.indexOf(d.id); return i < 0 ? 1e6 + all.indexOf(d) : i; };
    return all.slice().sort((a, b) => at(a) - at(b));
  }

  /* ---- screens of a module ---- */
  function viewsOf(fid, blueprintViews, cfg) {
    const f = fnById(fid, cfg);
    if (!f || !isLive(f)) return [];
    const out = [];
    (f.views || []).forEach((v) => {
      if (v === '@blueprint') (blueprintViews || []).forEach((b) => { if (out.indexOf(b) < 0) out.push(b); });
      else if (out.indexOf(v) < 0) out.push(v);
    });
    return out;
  }
  /* The key a screen's submodule settings are kept under ('@blueprint' for every blueprint). */
  function subKey(fid, view, blueprintViews, cfg) {
    const f = fnById(fid, cfg);
    if (f && f.views.indexOf(view) < 0 && f.views.indexOf('@blueprint') >= 0 && (blueprintViews || []).indexOf(view) >= 0) return '@blueprint';
    return view;
  }

  /* EVERYTHING ONE PERSON REACHES.
     fns      {moduleId: [actions]}                 module level
     screens  {moduleId: {screenKey: [actions]}}    submodule level, only for a module some
                                                    source narrowed (otherwise the module's
                                                    actions apply to every screen of it)
     from     {moduleId: [where it came from]}
     depts    [{id, name}] */
  function resolve(member, cfg) {
    const fns = {}, from = {}, screens = {}, full = {};
    const add = (fid, acts, why, subs) => {
      const f = fnById(fid, cfg);
      if (!f) return;
      fns[fid] = uniq((fns[fid] || []).concat(acts));
      (from[fid] = from[fid] || []).push(why);
      if (!subs || !Object.keys(subs).length) { full[fid] = uniq((full[fid] || []).concat(acts)); return; }
      const sc = screens[fid] = screens[fid] || {};
      f.views.forEach((v) => {
        const x = subs[v];
        const a = x === false ? [] : Array.isArray(x) ? x : acts;
        sc[v] = uniq((sc[v] || []).concat(a));
      });
    };
    commonFunctions(cfg).forEach((fid) => add(fid, ACTIONS.slice(), 'Common for all'));
    const depts = departmentsOf(member, cfg);
    depts.forEach((d) => departmentEntries(d, cfg).forEach((e) => { if (!e.off) add(e.fn, e.actions, d.name, e.subs); }));
    const s = settings(cfg);
    (Array.isArray(s.cross) ? s.cross : []).forEach((c) => {
      if (!c || !c.fn || !Array.isArray(c.actions)) return;
      const d = depts.find((x) => x.id && x.id === c.dept);
      if (d) add(c.fn, c.actions.filter((a) => ACTIONS.indexOf(a) >= 0), 'Shared with ' + d.name);
    });
    const mine = member && member.id && s.userGrants && s.userGrants[member.id];
    if (mine && typeof mine === 'object') Object.keys(mine).forEach((fid) => {
      const a = mine[fid];
      add(fid, a === true ? ACTIONS.slice() : (Array.isArray(a) ? a.filter((x) => ACTIONS.indexOf(x) >= 0) : []), 'Given to this person');
    });
    /* Reached unnarrowed from another source as well: every screen gets those actions too. */
    Object.keys(screens).forEach((fid) => {
      if (!full[fid]) return;
      Object.keys(screens[fid]).forEach((v) => { screens[fid][v] = uniq(screens[fid][v].concat(full[fid])); });
    });
    return { fns, from, screens, depts: depts.map((d) => ({ id: d.id, name: d.name })) };
  }
  /* The actions a person holds on one screen of one module ([] = not open). */
  function screenActions(reach, fid, view, blueprintViews, cfg) {
    if (!reach || !reach.fns[fid]) return [];
    const sc = reach.screens && reach.screens[fid];
    if (!sc) return reach.fns[fid];
    return sc[subKey(fid, view, blueprintViews, cfg)] || [];
  }

  /* Every module a screen belongs to; [] = not a departmental screen. */
  function functionsForView(view, blueprintViews, cfg) {
    if (PERSONAL_VIEWS.indexOf(view) >= 0) return [];
    return allFunctions(cfg).filter((f) => isLive(f) && viewsOf(f.id, blueprintViews, cfg).indexOf(view) >= 0).map((f) => f.id);
  }
  /* May somebody with this reach open this screen, as far as departments go. */
  function viewOpen(reach, view, blueprintViews, cfg) {
    const fids = functionsForView(view, blueprintViews, cfg);
    if (!fids.length) return true;
    return fids.some((fid) => screenActions(reach, fid, view, blueprintViews, cfg).indexOf('view') >= 0);
  }
  /* The (module, screen) pairs a permission module is used on. */
  function permScreens(perm, blueprintViews, cfg) {
    return cached(cfg, 'perm|' + perm + '|' + (blueprintViews || []).length, () => {
      const out = [];
      allFunctions(cfg).forEach((f) => {
        if (!isLive(f)) return;
        viewsOf(f.id, blueprintViews, cfg).forEach((v) => { if (SCREENS[v] && SCREENS[v].perm === perm) out.push([f.id, v]); });
      });
      return out;
    });
  }
  function functionsForPerm(perm, cfg) { return uniq(permScreens(perm, [], cfg).map((x) => x[0])); }
  /* The department's ceiling on one permission check: null (departments say nothing)
     or false (refused). Outside a person's modules, only looking at what the server
     sent them is left. */
  function permCeiling(reach, perm, action, blueprintViews, cfg) {
    const pairs = permScreens(perm, blueprintViews, cfg);
    if (!pairs.length) return null;
    const held = uniq([].concat(...pairs.map(([f, v]) => screenActions(reach, f, v, blueprintViews, cfg))));
    if (held.indexOf('view') < 0) return action === 'view' ? null : false;
    if (ACTIONS.indexOf(action) < 0) return null;
    return held.indexOf(action) >= 0 ? null : false;
  }

  /* ---- stores ---- */
  const SHARED_STORES = uniq([].concat(...Object.keys(SCREENS).map((k) => SCREENS[k].shared || [])));
  const CLOSED_STORES = uniq([].concat(...Object.keys(SCREENS).map((k) => SCREENS[k].closed || [])));
  /* How a store is held: {closed: pairs} | {shared: pairs} | null, where pairs are
     the (module, screen) the store's records belong to in this configuration. */
  function storeRule(key, cfg) {
    return cached(cfg || EMPTY, 'store|' + key, () => {
      const kind = CLOSED_STORES.indexOf(key) >= 0 ? 'closed' : SHARED_STORES.indexOf(key) >= 0 ? 'shared' : null;
      if (!kind) return null;
      const pairs = [];
      allFunctions(cfg).forEach((f) => {
        if (!isLive(f)) return;
        f.views.forEach((v) => { const s = SCREENS[v]; if (s && (s[kind] || []).indexOf(key) >= 0) pairs.push([f.id, v]); });
      });
      return { [kind]: pairs };
    });
  }
  /* What a person with this reach holds on a store's records (null: not a departmental store). */
  function storeActions(reach, key, cfg) {
    const rule = storeRule(key, cfg);
    if (!rule) return null;
    const pairs = rule.closed || rule.shared;
    return uniq([].concat(...pairs.map(([f, v]) => screenActions(reach, f, v, [], cfg))));
  }

  /* May somebody with these modules do this action on a module among `fids`. */
  function allows(fns, fids, action) {
    return fids.some((fid) => fns[fid] && (!action || fns[fid].indexOf(action) >= 0));
  }

  /* ---- the side menu ---- */
  function sectionsOf(cfg) {
    const s = settings(cfg).sections;
    const list = Array.isArray(s) && s.length ? s.filter((x) => x && x.id && x.kind) : DEFAULT_SECTIONS;
    const out = list.map((x) => Object.assign({}, x));
    /* A built-in section the stored list lost is put back at the end, hidden, so Setup can show it. */
    DEFAULT_SECTIONS.forEach((d) => { if (!out.some((x) => x.kind === d.kind)) out.push(Object.assign({}, d, { hidden: true })); });
    return out;
  }

  /* ---- the first configuration, and the way back to it ---- */
  /* The whole configuration the sheet gives, for the departments the firm has now. */
  function defaults(cfg) {
    const map = {}, order = {};
    ((cfg && cfg.departments) || []).forEach((d) => {
      const sd = d && defaultFor(d);
      if (!sd) return;
      map[d.id] = {};
      sd.functions.forEach((fid) => { map[d.id][fid] = { actions: ACTIONS.slice() }; });
      order[d.id] = sd.functions.slice();
    });
    return { v: 2, setupRev: SETUP_REV, enforce: true, modules: clone(DEFAULT_MODULES), map, order, deptOrder: [], common: COMMON.slice(), cross: [], userGrants: {},
      deptAdmins: {}, sections: clone(DEFAULT_SECTIONS) };
  }
  /* THE SAFE MIGRATION. What the first version kept is carried over exactly — the
     switch, every department the firm had mapped itself, sharing, grants, the
     common list and planned modules — and what it worked out from the sheet at
     every request (a department nobody had mapped) is written down, as it was
     being applied. Nobody's access changes by migrating. */
  function migrate(cfg) {
    const s = settings(cfg);
    if (s.v === 2) return clone(s);
    const out = defaults(cfg);
    if (s.enforce === false) out.enforce = false;
    out.modules = allFunctions(cfg).map((f) => {
      const d = DEFAULT_MODULES.find((x) => x.id === f.id);
      return d ? clone(d) : { id: f.id, label: f.label, icon: f.icon, status: 'planned', custom: true };
    });
    ((cfg && cfg.departments) || []).forEach((d) => {
      if (!d || !d.id) return;
      const own = s.map && s.map[d.id];
      if (own && typeof own === 'object') {
        out.map[d.id] = {};
        Object.keys(own).forEach((fid) => { const e = normEntry(own[fid]); if (e) out.map[d.id][fid] = { actions: e.actions }; });
        out.order[d.id] = Object.keys(out.map[d.id]);
      }
    });
    if (Array.isArray(s.common)) out.common = s.common.slice();
    if (Array.isArray(s.cross)) out.cross = clone(s.cross);
    if (s.userGrants && typeof s.userGrants === 'object') out.userGrants = clone(s.userGrants);
    return out;
  }
  /* A configuration written down before the modules carried their Setup screens: each built-in module
     gets the screens it has by default, beside whatever the firm gave it (null: nothing to do). */
  function upgrade(cfg) {
    const s = settings(cfg);
    if (s.v !== 2 || (s.setupRev || 0) >= SETUP_REV) return null;
    const out = clone(s);
    const was = s.setupRev || 0;
    (out.modules || []).forEach((m) => {
      if (!m) return;
      if (was < 1) { const add = MODULE_SETUP[m.id] || []; if (add.length) m.setup = Array.from(new Set((m.setup || []).concat(add))); }
      /* A module that was a placeholder and has since been built: it gets its screens, unless the
         firm had already given it some of its own. */
      if (was < 2 && m.id === 'webinar' && m.status === 'planned' && !(m.views || []).length) {
        delete m.status; m.views = ['webinar']; if (!m.full) m.full = 'Webinar Management';
      }
      /* NSE MF Invest (21-12-2026): the exchange's orders sit with the Transaction Tracker, in CMS. */
      if (was < 3 && m.id === 'cms' && Array.isArray(m.views) && m.views.indexOf('nsemf') < 0) {
        const at = m.views.indexOf('transactions');
        m.views.splice(at >= 0 ? at + 1 : m.views.length, 0, 'nsemf');
      }
      /* FINOWISE 22 Dec: Task Approvals goes with DST; Resources (Calculator, Proposals) with the client and
         lead modules, where proposals are made for a client or a lead. */
      if (was < 4 && Array.isArray(m.views)) {
        const add = m.id === 'dst' ? ['taskapprovals'] : (m.id === 'cms' || m.id === 'lms') ? ['calculators', 'proposals'] : [];
        add.forEach((v) => { if (m.views.indexOf(v) < 0) m.views.push(v); });
      }
    });
    out.setupRev = SETUP_REV;
    return out;
  }

  /* ---- department admins (09-12-2026) ---- */
  /* The departments somebody is an admin of: they run those departments' own setup and nothing else's. */
  function adminDepartments(member, cfg) {
    const da = settings(cfg).deptAdmins;
    if (!member || !member.id || !da || typeof da !== 'object') return [];
    const live = ((cfg && cfg.departments) || []).filter((d) => d && d.active !== false).map((d) => d.id);
    return Object.keys(da).filter((d) => live.indexOf(d) >= 0 && Array.isArray(da[d]) && da[d].indexOf(member.id) >= 0);
  }
  /* The modules of those departments (switched on). */
  function adminFunctions(member, cfg) {
    const out = {};
    adminDepartments(member, cfg).forEach((id) => {
      const d = ((cfg && cfg.departments) || []).find((x) => x && x.id === id);
      departmentEntries(d, cfg).forEach((e) => { if (!e.off) out[e.fn] = true; });
    });
    return Object.keys(out);
  }
  /* The modules whose settings live on a Setup screen. */
  function functionsForSetup(tab, cfg) { return allFunctions(cfg).filter((f) => (f.setup || []).indexOf(tab) >= 0).map((f) => f.id); }
  /* What a department admin may change: for their own departments only, the order of the modules the
     department has and, on each, the actions, the on/off switch and the submodules. Which modules a
     department has, everything about the modules themselves, the other departments, sharing, the
     side menu and the switch stay as they are (`base`). The server applies this to every save. */
  function mergeDeptAdmin(base, incoming, deptIds) {
    const out = clone(base || {});
    if (!incoming || typeof incoming !== 'object') return out;
    out.map = out.map || {}; out.order = out.order || {};
    (deptIds || []).forEach((d) => {
      const have = out.map[d] && typeof out.map[d] === 'object' ? out.map[d] : null;
      if (!have) return;
      const inc = (incoming.map && incoming.map[d] && typeof incoming.map[d] === 'object') ? incoming.map[d] : {};
      Object.keys(have).forEach((fid) => {
        if (!(fid in inc)) return;
        const e = normEntry(inc[fid]);
        if (e) have[fid] = { actions: e.actions, off: e.off, subs: e.subs };
      });
      const io = incoming.order && Array.isArray(incoming.order[d]) ? incoming.order[d] : [];
      const o = io.filter((f, i) => f in have && io.indexOf(f) === i);
      Object.keys(have).forEach((f) => { if (o.indexOf(f) < 0) o.push(f); });
      out.order[d] = o;
    });
    return out;
  }

  return { ACTIONS, CHANGE_ACTIONS, PERM_COLS, FEATURE_LABELS, SCREENS, FUNCTIONS, DEFAULT_MODULES, COMMON, DEPARTMENTS,
    DEFAULT_SECTIONS, PERSONAL_VIEWS, LEARNING_VIEWS, SHARED_STORES, CLOSED_STORES,
    norm, settings, isMigrated, isLive, enforced, allFunctions, fnById, customFunctions, commonFunctions, defaultFor,
    normEntry, departmentEntries, departmentFunctions, departmentsOf, orderedDepartments, viewsOf, subKey, resolve, screenActions,
    functionsForView, viewOpen, permScreens, functionsForPerm, permCeiling, storeRule, storeActions, allows, sectionsOf,
    defaults, migrate, upgrade, MODULE_SETUP, adminDepartments, adminFunctions, functionsForSetup, mergeDeptAdmin };
});
