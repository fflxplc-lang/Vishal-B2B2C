/* DEPARTMENT-WISE (FUNCTION-WISE) ARCHITECTURE — one registry, read by the
   page and by the server (access.js require()s this same file), so the two
   can never disagree about who may reach what.

   The firm's own sheet (Work Track, 08-12-2026) names the departments and
   the modules ("functions") each one runs:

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

   HOW IT IS USED
   - A FUNCTION is a unit of the business. It names the screens (views) it
     is made of, the permission modules can() asks about, and the stores
     its records live in. A function the firm has not been built yet is
     `planned`: it shows in its department as "Coming soon" and opens
     nothing.
   - A DEPARTMENT holds functions, each with the actions it allows (view,
     create, edit, delete, approve…). Somebody in several departments gets
     the union.
   - The department is a CEILING, not a grant. What a person may do inside a
     function still comes from their role and their own permissions; the
     department decides which functions they reach at all, and the most any
     action in them can be. Administrators are never limited by it.
   - Common functions are everybody's. Staff with no department reach only
     those (the firm's decision, 08-12-2026).
   - Cross-department access gives a department (or one person) a function
     of another department, with the actions written down — e.g. Sales may
     view CMS. Records outside a person's functions are otherwise visible
     only where they are linked to work the person can see (a client named
     on their review, a lead on their task).

   Everything here is a default. Setup › Department Architecture writes the
   firm's own map to config.deptArch, which this file reads first. */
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

  /* views     screens this function is made of ('@blueprint' = every blueprint sub-module)
     perm      the permission modules can() is asked with for it
     stores    stores that are this function's alone: closed to anybody outside it
     shared    stores this function owns but others' work touches: outside it, only
               the records linked to a person's own work are visible
     setup     Setup tabs that belong to it (listed on its page; Setup itself stays
               capability-controlled)
     status    'live' | 'planned' */
  const FUNCTIONS = [
    // Operations
    { id: 'cms', label: 'CMS', full: 'Client Management System', icon: '👥',
      views: ['cms', 'portfolio', 'iseqforms', 'cifforms', 'ctforms', 'profileforms', 'inslife', 'inshealth', 'insgeneral',
        'recommendations', 'transactions', 'meetings', 'calls'],
      perm: ['CMS', 'Recommendations', 'Transactions', 'Meetings', 'Calls'], shared: ['clients'] },
    { id: 'projects', label: 'Project Tracker', full: 'Projects Tracker', icon: '📁', views: ['projects'], perm: ['Projects'],
      shared: ['projects', 'projectTasks', 'projectClients'] },
    { id: 'qms', label: 'QMS', full: 'Query Management System', icon: '❓', views: ['queries'], perm: ['Queries'],
      shared: ['queries', 'queryReplies'] },
    // Sales
    { id: 'lms', label: 'LMS', full: 'Lead Management System', icon: '🎯', views: ['lms', 'lng', 'fqtests', 'webfq', 'meetings', 'calls'],
      perm: ['LMS', 'Meetings', 'Calls'], shared: ['leads'] },
    { id: 'rms', label: 'RMS', full: 'Review Management System', icon: '🔁',
      /* An RM raises the allocation and its orders from the review, so Execution Tracker and the
         Transaction Tracker are RMS's as much as CMS's. */
      views: ['rms', 'arc', 'portfolio', 'mailbox', 'planforms', '@blueprint', 'meetings', 'calls', 'recommendations', 'transactions'],
      perm: ['RMS', 'Meetings', 'Calls', 'Recommendations', 'Transactions'], shared: ['reviews'] },
    // Marketing
    { id: 'campaign', label: 'Campaign', full: 'Campaigns & Marketing', icon: '📣', views: ['campaigns', 'partners'],
      perm: ['Campaigns', 'Partners'], stores: ['campaigns', 'campaignRecipients', 'creatives'] },
    { id: 'webinar', label: 'Webinar', icon: '🎥', status: 'planned' },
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
    /* Not on the sheet, but a finance module the firm already runs: mutual fund brokerage and partner
       payouts (payout/). Its screens keep their own access (the payout team; everybody's own earnings). */
    { id: 'payouts', label: 'Payouts', full: 'Brokerage & Payouts', icon: '💰',
      views: ['pydash', 'pyimports', 'pyclients', 'pyreports', 'pyrates', 'pypartner', 'pyledger', 'pyaudit', 'pysettings'] },
    // Technology
    { id: 'ticketing', label: 'Ticketing System', icon: '🎫', status: 'planned' },
    // Common for all
    { id: 'dst', label: 'DST', full: 'Daily Service Tracker', icon: '🧰', views: ['dst'], perm: ['DST'] },
    { id: 'dbt', label: 'DBT', full: 'Daily Business Tracker', icon: '💼', views: ['business'], perm: ['Business'] },
    { id: 'djt', label: 'DJT', full: 'Daily Job Tracker', icon: '🗒️', views: ['djt'] },
    { id: 'dwt', label: 'DWT', full: 'Daily Working Tracker', icon: '⏱️', views: ['dwt'] },
    { id: 'deptreport', label: 'Report (Department Wise)', full: 'Department Report', icon: '🏬', views: ['deptreport'] },
    // Partner
    { id: 'partnermod', label: 'Partner Module', full: 'Partner Journey', icon: '🤝',
      views: ['mypj', 'myteam', 'pps', 'pms', 'png', 'pob', 'pqs', 'ppo', 'ppf', 'ptprofile'], perm: ['PQS'] },
    { id: 'clientrel', label: 'Client Related module', full: 'Clients, reviews and portfolios', icon: '🧑‍🤝‍🧑',
      views: ['cms', 'rms', 'portfolio', 'lms'], perm: ['CMS', 'RMS', 'LMS'], shared: ['clients', 'reviews', 'leads'] },
  ];
  const COMMON = ['dst', 'dbt', 'djt', 'dwt', 'deptreport'];

  /* The sheet's departments. `match` finds the firm's own department of the same
     kind in Setup › Departments, however it is spelled there ("IT" is Technology,
     "Accounts" is Finance), so people already filed under one keep it. */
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

  /* Screens that are everybody's own whatever their department: their attendance,
     their incentive and appraisal (HR's own rules decide what each shows), the
     course library and Upskill, payouts (everybody's own earnings; payout/ decides
     the rest), and pages that belong to no business function at all. */
  /* Learning is for everybody (01-12-2026): the library, Upskill and one's own Learning Analytics. */
  const PERSONAL_VIEWS = ['dashboard', 'profile', 'settings', 'approvals', 'deleterequests', 'skills', 'upskill', 'sdcanalytics',
    'hrattendance', 'hrincentive', 'hrappraisal', 'recyclebin', 'import', 'deptfn', 'calendar',
    'pydash', 'pyimports', 'pyclients', 'pyreports', 'pyrates', 'pypartner', 'pyledger', 'pyaudit', 'pysettings'];

  const norm = (x) => String(x || '').toLowerCase().replace(/&/g, ' ').replace(/\bdept\b|\bdepartment\b/g, ' ')
    .replace(/[^a-z]+/g, ' ').trim();
  const fnById = (id, cfg) => FUNCTIONS.find((f) => f.id === id) || customFunctions(cfg).find((f) => f.id === id) || null;
  function settings(cfg) { return (cfg && cfg.deptArch && typeof cfg.deptArch === 'object') ? cfg.deptArch : {}; }
  /* Modules the firm adds itself in Setup (always planned: a name and a department, until built). */
  function customFunctions(cfg) {
    return (Array.isArray(settings(cfg).custom) ? settings(cfg).custom : [])
      .filter((f) => f && f.id && f.label).map((f) => ({ id: String(f.id), label: String(f.label), icon: f.icon || '🧩', status: 'planned', custom: true }));
  }
  function allFunctions(cfg) { return FUNCTIONS.concat(customFunctions(cfg)); }
  const isLive = (f) => !!f && f.status !== 'planned';
  /* On unless the firm turned it off. */
  function enforced(cfg) { return settings(cfg).enforce !== false; }
  function commonFunctions(cfg) {
    const c = settings(cfg).common;
    return Array.isArray(c) ? c.filter((id) => fnById(id, cfg)) : COMMON.slice();
  }
  /* Which of the sheet's departments a department of the firm's is, by name. */
  function defaultFor(dept) {
    const n = norm(dept && dept.name);
    if (!n) return null;
    return DEPARTMENTS.find((d) => d.match.some((m) => norm(m) === n)) || null;
  }
  const allActions = () => ACTIONS.slice();
  /* A department's functions and the actions each allows: the firm's map when it
     has written one for this department, the sheet's otherwise. */
  function departmentFunctions(dept, cfg) {
    const out = {};
    const map = settings(cfg).map || {};
    const own = dept && dept.id && map[dept.id];
    if (own && typeof own === 'object') {
      Object.keys(own).forEach((fid) => {
        if (!fnById(fid, cfg)) return;
        const a = own[fid];
        if (a === true) out[fid] = allActions();
        else if (Array.isArray(a)) out[fid] = a.filter((x) => ACTIONS.indexOf(x) >= 0);
      });
      return out;
    }
    const d = defaultFor(dept);
    if (d) d.functions.forEach((fid) => { out[fid] = allActions(); });
    return out;
  }
  function departmentsOf(member, cfg) {
    const all = (cfg && Array.isArray(cfg.departments)) ? cfg.departments : [];
    const ids = Array.isArray(member && member.departments) ? member.departments : [];
    const out = ids.map((id) => all.find((d) => d && d.id === id)).filter(Boolean);
    /* An account that still has only the old single line of text. */
    if (!out.length && member && member.department) {
      const hit = all.find((d) => d && norm(d.name) === norm(member.department));
      out.push(hit || { id: '', name: String(member.department) });
    }
    return out;
  }
  /* Everything one person reaches: { fnId: [actions] }, with where each came from. */
  function resolve(member, cfg) {
    const fns = {}, from = {};
    const add = (fid, acts, why) => {
      if (!fnById(fid, cfg)) return;
      const have = fns[fid] || [];
      acts.forEach((a) => { if (have.indexOf(a) < 0) have.push(a); });
      fns[fid] = have;
      (from[fid] = from[fid] || []).push(why);
    };
    commonFunctions(cfg).forEach((fid) => add(fid, allActions(), 'Common for all'));
    const depts = departmentsOf(member, cfg);
    depts.forEach((d) => {
      const df = departmentFunctions(d, cfg);
      Object.keys(df).forEach((fid) => add(fid, df[fid], d.name));
    });
    const s = settings(cfg);
    (Array.isArray(s.cross) ? s.cross : []).forEach((c) => {
      if (!c || !c.fn || !Array.isArray(c.actions)) return;
      if (depts.some((d) => d.id && d.id === c.dept)) add(c.fn, c.actions.filter((a) => ACTIONS.indexOf(a) >= 0), 'Shared with ' + ((depts.find((d) => d.id === c.dept) || {}).name || 'department'));
    });
    const mine = member && member.id && s.userGrants && s.userGrants[member.id];
    if (mine && typeof mine === 'object') Object.keys(mine).forEach((fid) => {
      const a = mine[fid];
      add(fid, a === true ? allActions() : (Array.isArray(a) ? a.filter((x) => ACTIONS.indexOf(x) >= 0) : []), 'Given to this person');
    });
    return { fns, from, depts: depts.map((d) => ({ id: d.id, name: d.name })) };
  }

  /* ---- what a function is made of ---- */
  function viewsOf(fid, blueprintViews) {
    const f = fnById(fid);
    if (!f || !isLive(f)) return [];
    const out = [];
    (f.views || []).forEach((v) => {
      if (v === '@blueprint') (blueprintViews || []).forEach((b) => { if (out.indexOf(b) < 0) out.push(b); });
      else if (out.indexOf(v) < 0) out.push(v);
    });
    return out;
  }
  /* Every function a screen belongs to; [] = not a departmental screen. */
  function functionsForView(view, blueprintViews) {
    if (PERSONAL_VIEWS.indexOf(view) >= 0) return [];
    return FUNCTIONS.filter((f) => isLive(f) && viewsOf(f.id, blueprintViews).indexOf(view) >= 0).map((f) => f.id);
  }
  function functionsForPerm(module) {
    return FUNCTIONS.filter((f) => isLive(f) && (f.perm || []).indexOf(module) >= 0).map((f) => f.id);
  }
  /* How a store is held: { closed: [fnIds] } (its records are those functions' alone),
     { shared: [fnIds] } (outside them, linked records only), or null (not departmental). */
  function storeRule(key) {
    const closed = FUNCTIONS.filter((f) => (f.stores || []).indexOf(key) >= 0).map((f) => f.id);
    if (closed.length) return { closed };
    const shared = FUNCTIONS.filter((f) => (f.shared || []).indexOf(key) >= 0).map((f) => f.id);
    if (shared.length) return { shared };
    return null;
  }
  const SHARED_STORES = Array.from(new Set([].concat(...FUNCTIONS.map((f) => f.shared || []))));
  const CLOSED_STORES = Array.from(new Set([].concat(...FUNCTIONS.map((f) => f.stores || []))));

  /* May somebody with these functions do this action on a function among `fids`. */
  function allows(fns, fids, action) {
    return fids.some((fid) => fns[fid] && (!action || fns[fid].indexOf(action) >= 0));
  }

  return { ACTIONS, CHANGE_ACTIONS, FUNCTIONS, COMMON, DEPARTMENTS, PERSONAL_VIEWS, SHARED_STORES, CLOSED_STORES,
    norm, fnById, allFunctions, customFunctions, isLive, enforced, settings, commonFunctions, defaultFor, departmentFunctions,
    departmentsOf, resolve, viewsOf, functionsForView, functionsForPerm, storeRule, allows };
});
