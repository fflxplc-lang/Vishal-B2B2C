/* WHO MAY SEE AND CHANGE WHAT — enforced on the server.

   Freedom LifeX runs two platforms on one backend and one store:

     partner.freedomlifex.in   partners (L1–L7) and the staff they hire
     one.freedomlifex.in       company employees

   Both read and write the same records, so a change on one shows on the
   other with the next live update. What differs is who is asking. Until
   this file the server handed every signed-in person the whole store and
   left the page to hide what they should not see; that is not access
   control. Now every read of a store is cut down to the records the
   person may see, and every write is checked against the same rule before
   it lands.

   WHO IS ASKING (principal):
     admin       a company admin account, or an employee with Admin role or
                 "Everyone" scope: unrestricted.
     employee    a company employee with Own / Team / Branch scope. Their
                 client and lead records follow that scope (the reporting
                 line, or their branch), plus the partners they are the
                 assigned RM of. Partner L1–L7 rules are NOT applied to them.
     partner     a team member with partnerPobId. Their level
                 (public/partner-levels.js) decides the reach: L1–L2 their
                 own data only; L3–L6 their own plus every partner mapped
                 below them; L7 unrestricted. HR, employee records, company
                 configuration and payout administration stay closed to
                 L1–L6.
     staff       a person a partner (L5+) hired (partnerTeamOf). An RM sees
                 their own work; Operations staff work the partner's book.

   A record is visible when somebody in reach owns it (assignedTo, rmName,
   assignTo, createdBy, …), when it belongs to a partner in reach
   (partnerPobId), when it is mapped to somebody in reach on the payout
   hierarchy (mappedTo), or when it hangs off a visible record (a task on a
   visible lead, a document of a visible client). */
'use strict';
const PLV = require('./public/partner-levels.js');
/* Departments and the functions each runs (public/dept-arch.js — the page reads the same file). */
const DA = require('./public/dept-arch.js');

/* ---- platforms ---------------------------------------------------------- */
function hostList(s) { return String(s || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean); }
/* Which platform a request came in on, from its host name. Anything that is
   neither (the old single address, localhost) is "combined": everybody may
   sign in there, as before. */
function platformOf(req, env) {
  const host = String((req.headers && req.headers.host) || '').toLowerCase().replace(/:\d+$/, '');
  env = env || process.env;
  if (hostList(env.CRM_PARTNER_HOSTS).includes(host) || host.startsWith('partner.')) return 'partner';
  if (hostList(env.CRM_COMPANY_HOSTS).includes(host) || host.startsWith('one.')) return 'company';
  return 'combined';
}
const PLATFORM_LABEL = { partner: 'Partner Platform', company: 'Company Platform', combined: '' };

/* ---- which stores are what ---------------------------------------------- */
// Fields that say who a record belongs to.
const OWNER_FIELDS = ['assignedTo', 'assignTo', 'rmName', 'owner', 'loggedBy', 'createdBy', 'userId', 'memberId',
  'raisedBy', 'requestedBy', 'submittedBy', 'approverId', 'by',
  // Task Approvals (FINOWISE 22 Dec): a request is its recipient's and its assigner's.
  'to', 'from', 'decidedBy'];
/* Lists of people on a record who also see it: the BOSS people attending a meeting (FINOWISE 10 Dec). */
const PEOPLE_LISTS = ['mappedTo', 'attendeesInternal', 'withTeam'];
// Fields that hang a record off another one.
const LINK_FIELDS = ['leadId', 'clientId', 'reviewId', 'recordId', 'projectId', 'queryId', 'allocationId',
  'recommendationId', 'taskId', 'parentId', 'convertedFromLeadId', 'convertedToClientId', 'prospectId', 'goalId',
  // A sub-task goes with its main task: whoever holds the main task works its sub-tasks (05-12-2026).
  'parentTaskId'];
// Fields that say which partner's business a record is.
const POB_FIELDS = ['partnerPobId', 'pobId', 'fbmPobId', 'referrerPobId', 'onboardingId'];

/* The firm's business records: cut down row by row for anybody restricted. */
const BUSINESS_ROWS = ['leads', 'clients', 'reviews', 'recommendations', 'meetings', 'businessEntries', 'transactions',
  'communications', 'clientGoals', 'clientDocuments', 'clientFeedback', 'moms', 'callEntries', 'docLinks',
  'docSubmissions', 'insPolicies', 'platformHoldings', 'platformSips', 'reviewEdits', 'reviewReports',
  // Notes on a client, lead or review page (record-notes.js), the Learning & Growth shared at Punch-Out
  // (upskill.js) and Skill Development assignment results: by whose they are, as the rest (01–04-12-2026).
  'recordNotes', 'hrLearning', 'sdcResults',
  // Website FQ results: an RM with Own / Team scope sees those of their own leads.
  'websiteFqResults',
  // RIA AI: every report prepared — by whoever prepared it (createdBy), and about a client only for those who may see the client.
  'reportRuns',
  // FINOWISE 22 Dec: Task Approvals (from / to), the CMS insurance register, proposals from Resources,
  // previous review data uploaded on a review page — each by whose it is and by its client.
  'taskApprovals', 'insurancePolicies', 'proposals', 'reviewHistory',
  // DST tasks (FINOWISE 22 Dec merge): by whom they are assigned to or made by, and by their client or lead —
  // as FINOWISE always held them. Every employee used to be sent every task, the page narrowing what it showed;
  // Data Access grants and the DJT team view are about whose tasks a person may see, so the server decides it.
  'tasks'];
/* What a partner also works in, row by row. */
const PARTNER_ROWS = BUSINESS_ROWS.concat(['queries', 'queryReplies', 'supportQueries', 'approvals',
  'deleteRequests', 'projects', 'projectTasks', 'projectClients', 'notifications', 'workActivities', 'djtEntries',
  'auditLog', 'accessRequests', 'partnerProspects', 'pjPartners', 'partnerQueries', 'partnerPayouts',
  'partnerReferrals', 'pjOnboarding', 'pjDocuments', 'pjSessions', 'pjTraining', 'pjReviews', 'aumMonthly',
  // The Skill Development Center (03-12-2026): a partner's own progress and results.
  'sdcProgress', 'sdcResults']);
/* Company HR: a partner sees only their own rows (and their own staff's on L5+). */
const HR_ROWS = ['hrAttendance', 'hrLeave', 'hrRegularizations', 'hrCompOff', 'hrIncentives', 'hrAppraisals'];
/* Read-only reference a partner's screens need to draw. */
const PARTNER_SHARED = ['config', 'settings', 'systemState', 'hrConfig', 'reportTemplates', 'amcs', 'schemes', 'multiProductSchemes',
  'sops', 'slaRules', 'automationRules', 'campaignTemplates', 'complianceItems', 'pjWorkflows', 'partnerWebinars',
  // The course and video library, read like any reference (the server still narrows the courses to whom they are assigned).
  'sdcCourses', 'lmsVideos'];
/* Per-file stores a partner may use: attachments on their own queries. */
const PARTNER_FILE_PREFIXES = ['qfile.', 'qFile.', 'queryFile.'];
// Everything else (connectors, logs, imports, backups, payout rates, …) is closed to a partner.

/* Team fields a partner sees for people outside their reach: enough to put a
   name to an id, nothing an employee record holds beyond that. */
const DIRECTORY_FIELDS = ['id', 'name', 'designation', 'status', 'branch', 'partnerPobId', 'partnerLevel',
  'partnerTeamOf', 'partnerStaffRole', 'parentUserId', 'deletedAt', 'photo', 'avatar'];
/* What a partner may change on their own team row. */
const SELF_EDITABLE = ['mobile', 'photo', 'avatar', 'address', 'notes', 'documents', 'preferences', 'signature',
  'lastSeenAt', 'theme', 'dashPrefs', 'bio', 'dob', 'emergencyContact'];
/* What a partner (L5+) may set on a person of their own team. */
const STAFF_EDITABLE = ['name', 'email', 'mobile', 'status', 'designation', 'role', 'partnerStaffRole', 'perms',
  'scope', 'pagePerms', 'photo', 'avatar', 'notes', 'documents', 'joinedAt', 'branch', 'employeeId', 'deletedAt',
  'deletedBy', 'updatedAt', 'updatedBy', 'adminFlags', 'hrAccess', 'managerIds', 'departments', 'parentUserId',
  'partnerTeamOf', 'createdAt', 'createdBy', 'id', 'plvV', 'lastSeenAt'];

const asArr = (v) => (Array.isArray(v) ? v : []);
const parse = (t, f) => { try { const v = JSON.parse(t); return v === undefined ? f : v; } catch (e) { return f; } };
const rowKey = (r) => (r && typeof r === 'object' && r.id !== undefined && r.id !== null ? String(r.id) : null);
const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);

function createAccess({ getStore, revision }) {
  /* Each store is parsed once per version and the parse shared (FINOWISE 15 Dec: parsing the 6 MB client
     list again for every check was most of a save's time). What comes back is only read, never changed. */
  const parseCache = new Map();
  function parsed(k) {
    const t = getStore()[k];
    if (t === undefined) return undefined;
    const c = parseCache.get(k);
    if (c && c.t === t) return c.v;
    let v; try { v = JSON.parse(t); } catch (e) { v = null; }
    parseCache.set(k, { t, v });
    return v;
  }
  const list = (k) => { const v = parsed(k); return Array.isArray(v) ? v : []; };
  const value = (k, f) => { const v = parsed(k); return v === undefined || v === null ? f : v; };

  /* ---- the reporting line ---- */
  function descendants(team, id) {
    const kids = new Map();
    team.forEach((t) => { if (t && t.parentUserId) { if (!kids.has(t.parentUserId)) kids.set(t.parentUserId, []); kids.get(t.parentUserId).push(t); } });
    const out = [], seen = new Set([id]), queue = (kids.get(id) || []).slice();
    while (queue.length) {
      const u = queue.shift();
      if (!u || seen.has(u.id)) continue;   // a loop in the data must not hang the server
      seen.add(u.id); out.push(u); queue.push(...(kids.get(u.id) || []));
    }
    return out;
  }

  /* ---- scopes and Operations ---- */
  const SCOPE_KEYS = ['own', 'team', 'branch', 'all'];
  function scopeParts(sc) {
    const p = String(sc || 'own').split(',').map((x) => x.trim()).filter((x) => SCOPE_KEYS.indexOf(x) >= 0);
    if (p.indexOf('all') >= 0) return ['all'];
    const rest = p.filter((x) => x !== 'own');
    return rest.length ? rest : ['own'];
  }
  function setting(key, def) {
    const s = (value('settings', {}) || {})[key];
    const v = s && s.value;
    return v === undefined || v === null || v === '' ? def : v;
  }
  function isOps(m) {
    if (!m || m.role === 'Admin' || !m.branch) return false;
    const sw = setting('access.opsBranchWide', true);
    if (sw === false || sw === 'false') return false;
    const all = ((value('config', {}) || {}).departments) || [];
    const names = (Array.isArray(m.departments) ? m.departments : []).map((id) => (all.find((d) => d && d.id === id) || {}).name).filter(Boolean);
    if (!names.length && m.department) names.push(m.department);
    const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim().split(' ').map((w) => w.replace(/s$/, '')).join(' ');
    const want = String(setting('access.opsDepartments', 'Operations')).split(',').map(norm).filter(Boolean);
    return names.some((n) => { const d = norm(n); return want.some((w) => d === w || (' ' + d + ' ').indexOf(' ' + w + ' ') >= 0); });
  }

  /* ---- who is asking ---- */
  function principal(user) {
    const p = principalOf(user);
    if (p && !isPartnerSide(p)) p.dept = deptOf(p);
    return p;
  }
  /* DEPARTMENTS (08-12-2026). Which functions this person reaches, from the
     departments they are in (public/dept-arch.js). A ceiling on top of scope:
     only a real administrator is outside it, and only while the firm keeps
     department-wise access on. Partners and their staff follow their level. */
  function deptOf(p) {
    const cfg = value('config', {}) || {};
    const realAdmin = p.user && (p.user.role === 'admin' || (p.member && p.member.role === 'Admin'));
    if (realAdmin || !DA.enforced(cfg)) return { applies: false, fns: {} };
    const r = DA.resolve(p.member || { id: '' }, cfg);
    return { applies: true, fns: r.fns, depts: r.depts, reach: r, cfg };
  }
  /* How a store stands for this person: null (as everybody else), 'deny' (its
     records belong to a module outside their departments) or 'linked' (outside
     them, but other work touches it: only the records linked to what they can
     see). Which module a store belongs to is the firm's configuration: the
     modules holding the screens its records are kept for (dept-arch.js). */
  function deptMode(p, key) {
    if (!p || !p.dept || !p.dept.applies) return null;
    const rule = DA.storeRule(key, p.dept.cfg);
    if (!rule) return null;
    const acts = DA.storeActions(p.dept.reach, key, p.dept.cfg);
    if (acts.indexOf('view') >= 0) return null;
    return rule.closed ? 'deny' : 'linked';
  }
  /* The actions a closed store allows this person (null: not a closed store). */
  function deptActions(p, key) {
    if (!p || !p.dept || !p.dept.applies) return null;
    const rule = DA.storeRule(key, p.dept.cfg);
    if (!rule || !rule.closed) return null;
    return new Set(DA.storeActions(p.dept.reach, key, p.dept.cfg));
  }
  function deptStoreName(key, p) {
    const cfg = p && p.dept && p.dept.cfg;
    const rule = DA.storeRule(key, cfg) || {};
    const pair = (rule.closed || rule.shared || [])[0];
    const f = pair && DA.fnById(pair[0], cfg);
    return f ? f.label : key;
  }
  /* The stores read row by row when somebody sees only what is linked to them. */
  const LINKED_KEYS = Array.from(new Set(BUSINESS_ROWS.concat(DA.SHARED_STORES, ['tasks', 'queries', 'queryReplies', 'projects',
    'projectTasks', 'projectClients', 'djtEntries', 'workActivities', 'supportQueries'])));
  /* What somebody outside a function still sees of its records: their own, the
     records their own visible work names (the client on their review, the lead
     on their task), and what hangs off those. */
  function linkedPrincipal(p) {
    return { kind: 'deptlinked', unrestricted: false, user: p.user, member: p.member, base: p,
      ids: new Set(p.member ? [p.member.id] : []), pobs: new Set(), branch: null, scope: 'own', label: p.label };
  }
  function linkedReach(p) {
    const ck = 'L|' + (p.user && p.user.id) + '|' + (revision ? revision() : 0);
    const hit = cache.get(ck);
    if (hit && Date.now() - hit.at < 5000) return hit.seen;
    const lp = linkedPrincipal(p);
    const seen = new Set();
    const baseSeen = restricted(p) ? reach(p) : null;
    const rows = LINKED_KEYS.map((k) => [k, list(k)]);
    rows.forEach(([k, l]) => {
      const mine = deptMode(p, k) === null;
      l.forEach((r) => {
        const id = rowKey(r);
        if (!id) return;
        /* Their own record: it is in, and so is every record it names (the client on
           their review, the lead on their task). */
        if (direct(r, lp)) { seen.add(id); LINK_FIELDS.forEach((f) => { if (r[f]) seen.add(String(r[f])); }); return; }
        if (!mine) return;
        /* A record of their own departments that they can see: it is in, and
           so is every record it names. */
        const visible = !baseSeen || !rowKeysFor(p).includes(k) || baseSeen.has(id);
        if (!visible) return;
        seen.add(id);
        LINK_FIELDS.forEach((f) => { if (r[f]) seen.add(String(r[f])); });
      });
    });
    for (let pass = 0; pass < 2; pass++) {
      rows.forEach(([, l]) => l.forEach((r) => { const k = rowKey(r); if (k && !seen.has(k) && linked(r, seen)) seen.add(k); }));
    }
    if (cache.size > 500) cache.clear();
    cache.set(ck, { seen, at: Date.now() });
    return seen;
  }
  function principalOf(user) {
    if (!user) return null;
    const team = list('team');
    const live = team.filter((t) => t && t.id && !t.deletedAt);
    const byEmail = live.filter((t) => t.email && String(t.email).toLowerCase() === String(user.email || '').toLowerCase());
    const member = live.find((t) => t.id === user.member_id) || (byEmail.length === 1 ? byEmail[0] : null);
    const partnerSide = !!(member && (member.partnerPobId || member.partnerTeamOf));
    if (!partnerSide) {
      const parts = scopeParts(member && member.scope);
      const admin = user.role === 'admin' || (member && (member.role === 'Admin' || parts.indexOf('all') >= 0));
      if (admin) return { kind: 'admin', unrestricted: true, user, member, label: 'Company admin' };
      if (!member) return { kind: 'employee', unrestricted: false, user, member: null, ids: new Set(), pobs: new Set(), scope: 'own', label: 'Employee' };
      /* A scope can be several at once ("team,branch"): own always, plus the
         reporting line, plus the branch. Operations staff work their whole
         branch (Setup settings access.opsBranchWide / access.opsDepartments). */
      const scope = parts.join(',');
      const team2 = parts.indexOf('team') >= 0;
      const people = team2 ? [member].concat(descendants(team, member.id)) : [member];
      const ids = new Set(people.map((t) => t.id));
      // The partners an employee is the assigned RM of are their responsibility.
      const pobs = new Set(people.map((t) => t.partnerPobId).filter(Boolean));
      list('pjOnboarding').forEach((r) => { if (r && !r.deletedAt && ids.has(r.assignedTo)) pobs.add(r.id); });
      const ops = isOps(member);
      /* NATIONAL (FINOWISE 11 Dec): a person whose branch is "National" works across the firm — every
         branch's records, whatever their scope. Their module permissions and departments still apply. */
      const national = /^\s*national\s*$/i.test(String(member.branch || ''));
      return { kind: 'employee', unrestricted: false, user, member, ids, pobs, scope, ops, national,
        granted: grantedTo(member.id, ids),
        branch: (parts.indexOf('branch') >= 0 || ops) ? member.branch || '' : null, label: ops ? 'Operations' : national ? 'National' : 'Employee' };
    }
    const cfg = value('config', {}) || {};
    if (member.partnerTeamOf && !member.partnerPobId) {
      const boss = team.find((t) => t && t.id === member.partnerTeamOf && !t.deletedAt) || null;
      const role = PLV.staffRole(member.partnerStaffRole);
      let ids = new Set([member.id]), pobs = new Set();
      if (boss && boss.partnerPobId) {
        pobs.add(boss.partnerPobId);   // what they add is the partner's business
        if (role.reach === 'partner') {
          const bp = partnerReach(team, boss, PLV.level(cfg.partnerLevels, boss.partnerLevel || 'L1'));
          ids = new Set([member.id, ...bp.ids]); pobs = bp.pobs;
        }
      }
      return { kind: 'staff', unrestricted: false, user, member, boss, role, ids, pobs, scope: 'own',
        label: role.l + (boss ? ' · ' + (boss.name || '') : '') };
    }
    const lv = PLV.level(cfg.partnerLevels, member.partnerLevel || 'L1') || PLV.levels()[0];
    if (PLV.has(lv, 'superAdmin')) return { kind: 'partner', unrestricted: true, user, member, level: lv, label: lv.name + ' (' + lv.k + ')' };
    const r = partnerReach(team, member, lv);
    return { kind: 'partner', unrestricted: false, user, member, level: lv, ids: r.ids, pobs: r.pobs, scope: lv.scope,
      label: lv.name + ' (' + lv.k + ')' };
  }
  /* A partner's reach: themselves and their own staff; on L3 up every person
     mapped below them in the reporting line too. */
  function partnerReach(team, m, lv) {
    const people = lv.scope === 'own'
      ? [m].concat(team.filter((t) => t && t.partnerTeamOf === m.id))
      : [m].concat(descendants(team, m.id));
    const ids = new Set(people.map((t) => t.id));
    const pobs = new Set(people.map((t) => t.partnerPobId).filter(Boolean));
    /* One person, two partner IDs, one sign-in (02-12-2026): a partner ID
       that shares the sign-in of somebody in reach is in reach too. */
    list('pjOnboarding').forEach((r) => { if (r && !r.deletedAt && r.sharedLoginOf && ids.has(r.sharedLoginOf)) pobs.add(r.id); });
    return { ids, pobs };
  }
  const isPartnerSide = (p) => !!p && (p.kind === 'partner' || p.kind === 'staff');
  const restricted = (p) => !!p && !p.unrestricted;

  /* ---- which records are in reach ---- */
  function direct(row, p) {
    if (!row || typeof row !== 'object') return false;
    if (p.national) return true;
    if (p.branch !== null && p.branch !== undefined) {
      if (row.branch && row.branch === p.branch) return true;
    }
    for (const f of OWNER_FIELDS) { const v = row[f]; if (v && p.ids.has(v)) return true; }
    for (const f of POB_FIELDS) { const v = row[f]; if (v && p.pobs.has(v)) return true; }
    if (row.id && p.pobs.has(row.id)) return true;
    if (PEOPLE_LISTS.some((f) => asArr(row[f]).some((id) => p.ids.has(id)))) return true;
    /* a task waiting for somebody to take it, or turned back by somebody (FINOWISE 22 Dec) */
    if ((row.pendingAssign && p.ids.has(row.pendingAssign.to)) || (row.lastRejection && p.ids.has(row.lastRejection.by))) return true;
    return false;
  }
  function linked(row, seen) {
    for (const f of LINK_FIELDS) { const v = row[f]; if (v && seen.has(String(v))) return true; }
    return false;
  }
  const rowKeysFor = (p) => (p && p.kind === 'deptlinked' ? LINKED_KEYS : isPartnerSide(p) ? PARTNER_ROWS : BUSINESS_ROWS);
  /* Every record id in reach, across the stores this person reads row by row. */
  const cache = new Map();
  function reach(p) {
    if (p && p.kind === 'deptlinked') return linkedReach(p.base);
    const ck = (p.user && p.user.id) + '|' + (revision ? revision() : 0);
    const hit = cache.get(ck);
    if (hit && Date.now() - hit.at < 5000) return hit.seen;
    const keys = rowKeysFor(p);
    const rows = keys.map((k) => [k, list(k)]);
    const seen = new Set();
    rows.forEach(([, l]) => l.forEach((r) => { if (direct(r, p) && rowKey(r)) seen.add(rowKey(r)); }));
    // Twice: a document of a goal of a client, a reply to a query on a lead.
    for (let pass = 0; pass < 2; pass++) {
      rows.forEach(([, l]) => l.forEach((r) => { const k = rowKey(r); if (k && !seen.has(k) && linked(r, seen)) seen.add(k); }));
    }
    if (cache.size > 500) cache.clear();
    cache.set(ck, { seen, at: Date.now() });
    return seen;
  }
  function rowVisible(key, row, p, seen) {
    if (HR_ROWS.includes(key)) return !!row && (row.userId === p.member.id || (row.userId && p.ids.has(row.userId) && p.kind === 'partner' && PLV.has(p.level, 'buildTeam')));
    const k = rowKey(row);
    return !!k && (seen || reach(p)).has(k);
  }

  /* ---- reading ---- */
  function readable(key, p) {
    if (!restricted(p)) return true;
    if (!isPartnerSide(p)) return true;
    if (key === 'team' || PARTNER_ROWS.includes(key) || HR_ROWS.includes(key) || PARTNER_SHARED.includes(key)) return true;
    return PARTNER_FILE_PREFIXES.some((pre) => key.startsWith(pre));
  }
  /* The store as this person may see it, as text; null when it is not theirs to read. */
  /* A colleague's pay, bank, identity documents and home details are theirs,
     HR's and a user manager's to read — not everybody's who sees the team (FINOWISE). */
  const TEAM_PRIVATE = /salary|ctc|bank|aadhaar|aadhar|^pan|pannumber|uan$|pfuan|esic|emergency|personalemail|address|pincode|^dob$|dateofbirth|documents|incentive|appraisal|payroll|grosspay|netpay/i;
  function teamPrivacy(text, p) {
    if (!p || !p.member || isPartnerSide(p)) return text;
    if (p.kind === 'admin' && (p.user.role === 'admin' || p.member.role === 'Admin')) return text;
    const flags = p.member.adminFlags || {}, hr = p.member.hrAccess || {};
    if (flags.manageUsers || flags.managePermissions || hr.admin || hr.staff) return text;
    const rows = parse(text, null);
    if (!Array.isArray(rows)) return text;
    return JSON.stringify(rows.map((t) => {
      if (!t || typeof t !== 'object' || t.id === p.member.id) return t;
      const o = {};
      Object.keys(t).forEach((f) => { if (!TEAM_PRIVATE.test(f)) o[f] = t[f]; });
      return o;
    }));
  }
  function read(key, text, p) {
    if (key === 'team' && text !== undefined && p && !isPartnerSide(p)) text = teamPrivacy(text, p);
    /* who may see whose data: a user manager reads every grant, anybody else only their own */
    if (key === 'dataAccess' && text !== undefined && p && !mayGrant(p)) {
      const rows = parse(text, null);
      return JSON.stringify(Array.isArray(rows) && p.member ? rows.filter((g) => g && g.viewerId === p.member.id) : []);
    }
    const dm = text === undefined ? null : deptMode(p, key);
    if (dm === 'deny') return null;
    if (dm === 'linked') {
      const rows = parse(text, null);
      if (!Array.isArray(rows)) return text;
      const seen = linkedReach(p);
      const granted = GRANT_READ.has(key) ? grantReach(p) : null;
      return JSON.stringify(rows.filter((r) => { const k = rowKey(r); return !!k && (seen.has(k) || (!!granted && granted.has(k))); }));
    }
    if (!restricted(p) || text === undefined) return text;
    if (!readable(key, p)) return null;
    if (isPartnerSide(p) && key === 'team') return JSON.stringify(teamView(parse(text, []), p));
    /* An employee's audit trail: what they did, and the history of the records
       they can see — not the history of a colleague's client (FINOWISE). */
    if (key === 'auditLog' && !isPartnerSide(p)) {
      const rows = parse(text, null);
      if (!Array.isArray(rows)) return text;
      const seen = reach(p);
      return JSON.stringify(rows.filter((r) => r && ((r.by && p.ids.has(r.by)) || !r.recordId || seen.has(String(r.recordId)))));
    }
    /* A document a client uploaded with their CIF is read only by those who see the client (or
       lead) it belongs to (05-12-2026). Its record id is written near the start, so the file is
       not parsed. */
    if (/^cifFile\./.test(key) && !isPartnerSide(p)) {
      const m = /^\{"token":"[^"]*","recordId":"([^"]*)"/.exec(String(text).slice(0, 400));
      return !m || !m[1] || reach(p).has(m[1]) ? text : 'null';
    }
    const rowsHere = rowKeysFor(p).includes(key) || (isPartnerSide(p) && HR_ROWS.includes(key));
    if (!rowsHere) return text;
    const rows = parse(text, null);
    if (!Array.isArray(rows)) return text;
    const seen = reach(p);
    const granted = GRANT_READ.has(key) ? grantReach(p) : null;
    return JSON.stringify(rows.filter((r) => rowVisible(key, r, p, seen) || (granted && rowKey(r) && granted.has(rowKey(r)))));
  }
  function teamView(team, p) {
    if (!Array.isArray(team)) return team;
    return team.map((t) => {
      if (!t || typeof t !== 'object') return t;
      if (p.ids.has(t.id) || (p.boss && t.id === p.boss.id && p.role.reach === 'partner')) return t;
      const o = {};
      DIRECTORY_FIELDS.forEach((f) => { if (t[f] !== undefined) o[f] = t[f]; });
      o.directoryOnly = true;
      return o;
    });
  }

  /* ---- writing ---- */
  function writable(key, p) {
    if (!restricted(p)) return true;
    if (!isPartnerSide(p)) return true;   // an employee's other stores follow the company's own rules
    if (PARTNER_ROWS.includes(key) || HR_ROWS.includes(key)) return true;
    if (key === 'team') return true;      // checked row by row below
    return PARTNER_FILE_PREFIXES.some((pre) => key.startsWith(pre));
  }
  const rowChecked = (key, p) => restricted(p) && (rowKeysFor(p).includes(key) || (isPartnerSide(p) && (HR_ROWS.includes(key) || key === 'team')));

  /* A whole-list save from somebody restricted becomes a patch against what
     they were shown, so rows they never saw cannot be overwritten, and rows
     shown to them cut down (a colleague's name only) are not saved back cut
     down. */
  function toPatch(key, storedText, incoming, removed, p) {
    const served = parse(read(key, storedText === undefined ? '[]' : storedText, p) || '[]', []);
    const servedBy = new Map(asArr(served).map((r) => [rowKey(r), r]));
    const stored = new Map(list(key).map((r) => [rowKey(r), r]));
    const changes = [], adds = [];
    for (const r of asArr(incoming)) {
      const k = rowKey(r);
      /* A new row the page made without an id (a link carries its token): it is
         added, given an id, not silently dropped. */
      if (k === null) { if (r && typeof r === 'object') adds.push(Object.assign({ id: 'R' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) }, r)); continue; }
      const was = servedBy.get(k);
      if (!was) {
        if (stored.has(k)) return { error: 'a record that is not yours to change (' + key + ' ' + k + ')' };
        adds.push(r);
        continue;
      }
      const set = {}, unset = [];
      Object.keys(r).forEach((f) => { if (f !== '_mt' && f !== 'directoryOnly' && !same(r[f], was[f])) set[f] = r[f]; });
      Object.keys(was).forEach((f) => { if (f !== '_mt' && f !== 'directoryOnly' && !(f in r)) unset.push(f); });
      if (Object.keys(set).length || unset.length) changes.push({ id: r.id, set, unset });
    }
    return { patch: { kind: 'rows', changes, adds, removed: asArr(removed) } };
  }
  /* Whether this person may make this change. Returns { error } or { patch }. */
  function authorize(key, storedText, body, headers, p) {
    if (key === 'dataAccess' && !mayGrant(p)) return { error: 'Only an administrator or a user manager grants or takes away access to colleagues\' data.' };
    if (key === 'auditMode' && !realAdminOf(p)) return { error: 'Only an administrator switches Audit Mode.' };
    const dm = deptMode(p, key);
    if (dm === 'deny') return { error: deptStoreName(key, p) + ' belongs to a department you are not in, so ' + key + ' cannot be changed from your account.' };
    const acts = deptActions(p, key);
    if (acts) {
      const patch0 = body && body.patch;
      const need = [];
      if (!patch0) need.push('edit');
      else if (patch0.kind === 'rows') {
        if (asArr(patch0.adds).length) need.push('create');
        if (asArr(patch0.removed).length) need.push('delete');
        if (asArr(patch0.changes).length && !DA.CHANGE_ACTIONS.some((a) => acts.has(a))) need.push('edit');
      } else need.push('edit');
      const missing = need.filter((a) => a !== 'edit' ? !acts.has(a) : !DA.CHANGE_ACTIONS.some((x) => acts.has(x)));
      if (missing.length) return { error: 'Your department allows ' + (Array.from(acts).join(', ') || 'nothing') + ' on ' + deptStoreName(key, p) + ' — not ' + missing.join(', ') + '.' };
    }
    if (dm === 'linked') return authorize(key, storedText, body, headers, linkedPrincipal(p));
    if (!restricted(p)) return {};
    if (!writable(key, p)) return { error: 'You cannot change ' + key + '.' };
    if (!rowChecked(key, p)) return {};
    if (headers['x-crm-replace'] === '1' || headers['x-crm-bulk'] === '1') return { error: 'Only an administrator can replace ' + key + ' wholesale.' };
    let patch = body && body.patch;
    if (!patch) {
      const incoming = parse(body && body.value, null);
      if (!Array.isArray(incoming)) return { error: key + ' is a list' };
      /* What they were never shown is not theirs to remove: left out of the
         save, which goes through for the rest (it used to refuse it all). */
      const shownIds = new Set(asArr(parse(read(key, storedText === undefined ? '[]' : storedText, p) || '[]', [])).map(rowKey));
      const t = toPatch(key, storedText, incoming, asArr(body.removed).filter((id) => shownIds.has(String(id))), p);
      if (t.error) return t;
      patch = t.patch;
    }
    if (patch.kind !== 'rows') return { error: 'You cannot change ' + key + ' that way.' };
    const seen = reach(p);
    let known = null;
    const knownIds = () => known || (known = new Set([].concat(...rowKeysFor(p).map((k) => list(k).map(rowKey))).filter(Boolean)));
    const stored = new Map(list(key).map((r) => [rowKey(r), r]));
    const fresh = new Set(asArr(patch.adds).map(rowKey).filter(Boolean));
    const seenAfter = new Set([...seen, ...fresh]);
    const visibleAfter = (row) => (HR_ROWS.includes(key) ? row.userId === p.member.id
      : direct(row, p) || linked(row, seenAfter)
        /* seen from another department because their own work names it: a change to it does not move that */
        || (p.kind === 'deptlinked' && seen.has(rowKey(row))));
    const mine = (row) => key === 'team' || rowVisible(key, row, p, seen);
    for (const c of asArr(patch.changes)) {
      const k = c && rowKey(c); if (k === null) continue;
      const row = stored.get(k); if (!row) continue;   // gone meanwhile
      if (!mine(row)) return { error: 'That ' + key + ' record is not yours to change.' };
      const after = Object.assign({}, row, c.set || {}); asArr(c.unset).forEach((f) => { delete after[f]; });
      const why = key === 'team' ? teamChange(row, after, Object.keys(c.set || {}).concat(asArr(c.unset)), p) : fieldProblem(row, after, p);
      if (why) return { error: why };
      if (key !== 'team' && !visibleAfter(after)) return { error: 'That change would move the record out of your reach.' };
    }
    for (const r of asArr(patch.adds)) {
      const k = rowKey(r); if (k === null) continue;
      const row = stored.get(k);
      if (row) {
        if (!mine(row)) return { error: 'That ' + key + ' record is not yours to change.' };
        const after = Object.assign({}, row, r);
        const why = key === 'team' ? teamChange(row, after, Object.keys(r), p) : fieldProblem(row, after, p);
        if (why) return { error: why };
        continue;
      }
      const why = key === 'team' ? teamAdd(r, p) : fieldProblem({}, r, p);
      if (why) return { error: why };
      if (key !== 'team' && !visibleAfter(r)) return { error: 'A new ' + key + ' record has to be yours, or hang off one of yours.' };
      /* …and what it hangs off has to be in reach too: being its author does not
         open a client, lead or review that is somebody else's. */
      if (key !== 'team' && LINK_FIELDS.some((f) => r[f] && !seenAfter.has(String(r[f])) && knownIds().has(String(r[f]))))
        return { error: 'A new ' + key + ' record cannot hang off a record that is not yours.' };
    }
    for (const id of asArr(patch.removed)) {
      const row = stored.get(String(id)); if (!row) continue;
      if (key === 'team' ? !(row.partnerTeamOf && row.partnerTeamOf === p.member.id) : !mine(row))
        return { error: 'That ' + key + ' record is not yours to remove.' };
    }
    return { patch };
  }
  /* A record may only be given to a partner this person works for. */
  function fieldProblem(row, after, p) {
    if (!isPartnerSide(p)) return '';
    for (const f of POB_FIELDS) {
      if (!same(row[f], after[f]) && after[f] && !p.pobs.has(after[f])) return 'You cannot hand a record to another partner.';
    }
    return '';
  }
  function teamChange(row, after, fields, p) {
    if (!isPartnerSide(p)) return '';
    const changed = fields.filter((f) => f !== '_mt' && f !== 'directoryOnly' && !same(row[f], after[f]));
    if (!changed.length) return '';
    if (row.id === p.member.id) {
      const bad = changed.filter((f) => !SELF_EDITABLE.includes(f));
      return bad.length ? 'Your level, role, access and reporting line are set by the company (' + bad.join(', ') + ').' : '';
    }
    if (row.partnerTeamOf && row.partnerTeamOf === p.member.id) {
      const bad = changed.filter((f) => !STAFF_EDITABLE.includes(f));
      if (bad.length) return 'You cannot change ' + bad.join(', ') + ' on a member of your team.';
      return staffProblem(after, p);
    }
    return 'Only your own profile and your own team can be changed from here.';
  }
  function teamAdd(r, p) {
    if (!isPartnerSide(p)) return '';
    if (p.kind !== 'partner' || !PLV.has(p.level, 'buildTeam')) return 'Building a team needs partner level L5 or above.';
    if (r.partnerTeamOf !== p.member.id) return 'A new team member has to be part of your own team.';
    return staffProblem(r, p);
  }
  function staffProblem(r, p) {
    if (r.partnerTeamOf !== p.member.id) return 'A member of your team stays in your team.';
    if (r.partnerPobId || r.partnerLevel) return 'Partners are given their level by the company, not from a team.';
    if (r.role === 'Admin' || r.scope === 'all' || r.scope === 'branch') return 'A team member cannot be given company-wide access.';
    if (Object.values(r.adminFlags || {}).some(Boolean)) return 'A team member cannot be given administrative controls.';
    if (r.hrAccess && Object.values(r.hrAccess).some(Boolean)) return 'A team member cannot be given HR access.';
    if (r.parentUserId && !p.ids.has(r.parentUserId)) return 'A team member has to report to you or to someone in your team.';
    return '';
  }
  /* A partner may only delete their own per-file stores; core stores need an admin. */
  function deletable(key, p) {
    if (key === 'auditMode' || key === 'dataAccess') return realAdminOf(p);
    const dm = deptMode(p, key);
    if (dm) return false;          // a store outside their departments, or seen only in part
    const acts = deptActions(p, key);
    if (acts && !acts.has('delete')) return false;
    if (!restricted(p) || !isPartnerSide(p)) return true;
    return PARTNER_FILE_PREFIXES.some((pre) => key.startsWith(pre));
  }
  /* What the page is told about the person signed in. */
  function summary(p, platform) {
    if (!p) return null;
    const lv = p.level;
    return {
      kind: p.kind, unrestricted: !!p.unrestricted, label: p.label || '', platform,
      level: lv ? lv.k : '', levelName: lv ? lv.name : '', caps: lv ? lv.caps.slice() : [],
      scope: p.unrestricted ? 'all' : (p.scope || 'own'),
      staffRole: p.kind === 'staff' ? p.role.k : '', partnerTeamOf: p.kind === 'staff' && p.boss ? p.boss.id : '',
      reach: p.ids ? p.ids.size : null,
      // The stores this person's page may save at all (everything when null).
      writable: restricted(p) && isPartnerSide(p) ? PARTNER_ROWS.concat(HR_ROWS, ['team']) : null,
      writablePrefixes: restricted(p) && isPartnerSide(p) ? PARTNER_FILE_PREFIXES.slice() : null,
      /* Departments (dept-arch.js): the functions this person reaches and the stores closed to them. */
      dept: p.dept && p.dept.applies ? { applies: true, fns: p.dept.fns, depts: p.dept.depts || [],
        closed: DA.CLOSED_STORES.filter((k) => deptMode(p, k) === 'deny'),
        linked: DA.SHARED_STORES.filter((k) => deptMode(p, k) === 'linked') } : { applies: false },
    };
  }
  /* Which platform this person signs in on. A partner (and their staff) on
     the partner platform, an employee on the company platform; L7 and
     company admins on both; everybody on the combined (old) address. */
  function mayUsePlatform(p, platform) {
    if (!p || platform === 'combined') return true;
    if (p.kind === 'admin') return true;
    if (p.kind === 'partner' && p.unrestricted) return true;
    if (platform === 'partner') return isPartnerSide(p);
    return !isPartnerSide(p);
  }
  /* The calls the faster store routes make (batch reads, the write route's
     second check, deleting a whole store), answered by these same rules —
     one policy, never two. Writes are already narrowed by authorize(). */
  function filterRead(user, key, text) { const t = read(key, text, principal(user)); return t === null ? null : t; }
  /* Operations on a record they reach only through its branch (not their own
     or their team's): the RM, the branch and the commission / payout mapping
     stay as they are, unless they hold "reassign" on the module. The rest of
     the same save goes through; what was held back is said (FINOWISE). */
  const OPS_KEEP = { clients: ['rmName', 'branch'], leads: ['assignedTo', 'branch'] };
  const OPS_KEEP_RE = /commission|payout|brokerage|incentive/i;
  const OPS_MOD = { clients: 'CMS', leads: 'LMS' };
  function ownOrTeam(row, p) {
    for (const f of OWNER_FIELDS) { const v = row[f]; if (v && p.ids.has(v)) return true; }
    return asArr(row.mappedTo).some((id) => p.ids.has(id));
  }
  /* Accounts (FINOWISE, 17-11-2026): your own profile, but not your role,
     scope, permissions, branch, reporting line or status, unless you manage
     users; somebody else's account only as a user manager or HR. */
  const SELF_LOCKED = ['role', 'scope', 'perms', 'permsOff', 'adminFlags', 'pagePerms', 'stagePerms', 'hrAccess', 'branch',
    'departments', 'department', 'parentUserId', 'managerIds', 'status', 'deletedAt', 'partnerLevel', 'partnerPobId', 'partnerTeamOf'];
  const GRANTS = ['role', 'scope', 'perms', 'permsOff', 'adminFlags', 'pagePerms', 'stagePerms', 'hrAccess', 'partnerLevel', 'partnerPobId'];
  /* A delete by somebody with a reporting manager goes to that manager first:
     the server holds it to that too, so a save cannot skip the request. */
  const DELETE_GATED = ['leads', 'clients', 'reviews', 'tasks', 'queries', 'recommendations', 'meetings', 'callEntries', 'businessEntries', 'transactions', 'projects'];
  const flatten = (a) => (Array.isArray(a) ? [].concat(...a.map(flatten)) : [a]);
  function needsApproval(m) {
    if (!m) return false;
    const team = list('team');
    const ids = (Array.isArray(m.managerIds) && m.managerIds.length ? m.managerIds : [m.parentUserId]).filter((id) => id && id !== m.id);
    return ids.some((id) => team.some((t) => t && t.id === id && !t.deletedAt && !/inactive|left|disabled|deactivated/i.test(String(t.status || 'Active'))));
  }
  function deleteApproved(id, mid) {
    return list('deleteRequests').some((q) => q && q.status === 'Approved'
      && (q.decidedBy === mid || q.approverId === mid || asArr(q.approvers).indexOf(mid) >= 0)
      && (String(q.recordId || '') === String(id) || flatten(q.args || []).map(String).indexOf(String(id)) >= 0));
  }
  function guardAccounts(p, before, patch, value2, removed, denied) {
    const m = p.member, flags = m.adminFlags || {}, hr = m.hrAccess || {};
    const manager = !!(flags.manageUsers || flags.managePermissions);
    if (manager) return { patch, value: value2, removed, denied };
    const hrOk = !!(hr.admin || hr.staff);
    if (!patch) {                                   // a whole list from somebody who manages nobody: nothing changes
      if (hrOk) return { patch, value: value2, removed, denied };
      denied.push({ id: 'team', why: 'only user managers and HR change the team list' });
      return { patch, value: before === undefined ? '[]' : before, removed: [], denied };
    }
    if (patch.kind !== 'rows') return { patch, value: value2, removed, denied };
    const stored = new Map(list('team').map((r) => [rowKey(r), r]));
    const changes = [];
    asArr(patch.changes).forEach((c) => {
      const cur = c && stored.get(rowKey(c));
      if (!cur) { changes.push(c); return; }
      const self = cur.id === m.id;
      if (!self && !hrOk) { denied.push({ id: c.id, why: 'only user managers and HR change somebody else\'s account' }); return; }
      const locked = self ? SELF_LOCKED : GRANTS;
      const set = {}, dropped = [];
      Object.keys(c.set || {}).forEach((f) => { if (locked.indexOf(f) >= 0 && !same(c.set[f], cur[f])) dropped.push(f); else set[f] = c.set[f]; });
      const unset = asArr(c.unset).filter((f) => { if (locked.indexOf(f) >= 0 && cur[f] !== undefined) { dropped.push(f); return false; } return true; });
      if (dropped.length) denied.push({ id: c.id, why: dropped.join(', ') + ' are set by a user manager' });
      changes.push(Object.assign({}, c, { set, unset }));
    });
    const adds = asArr(patch.adds).filter((r) => { if (hrOk || stored.has(rowKey(r))) return true; denied.push({ id: r && r.id, why: 'only user managers and HR add people' }); return false; });
    const rem = asArr(patch.removed).filter((id) => { denied.push({ id, why: 'only a user manager removes somebody' }); return false; });
    return { patch: Object.assign({}, patch, { changes, adds, removed: rem }), value: value2, removed, denied };
  }
  function guardDeletes(p, key, patch, denied) {
    if (!patch || patch.kind !== 'rows' || DELETE_GATED.indexOf(key) < 0 || !needsApproval(p.member)) return patch;
    const stored = new Map(list(key).map((r) => [rowKey(r), r]));
    const changes = asArr(patch.changes).map((c) => {
      const cur = c && stored.get(rowKey(c));
      if (!cur || cur.deletedAt || !c.set || !c.set.deletedAt || deleteApproved(cur.id, p.member.id)) return c;
      const set = Object.assign({}, c.set); delete set.deletedAt; delete set.deletedBy; delete set.deleteApprovedBy;
      denied.push({ id: c.id, why: 'a delete needs your reporting manager\'s approval — ask for it from the record' });
      return Object.assign({}, c, { set });
    });
    return Object.assign({}, patch, { changes });
  }
  /* The field registry (config.customFields: Setup › Fields, and a field added from an upload by
     field-detect.js, FINOWISE 12 Dec): only an administrator or somebody holding Manage Fields changes it. */
  function guardFieldRegistry(p, beforeText, patch, value2, denied) {
    if (flagOf(p, 'manageFields')) return { patch, value: value2 };
    const before = parse(beforeText || '{}', {}) || {};
    const was = JSON.stringify(before.customFields === undefined ? null : before.customFields);
    if (patch && patch.kind === 'obj') {
      if (patch.set && 'customFields' in patch.set) {
        if (JSON.stringify(patch.set.customFields) !== was) denied.push({ id: 'customFields', why: 'only an administrator or Manage Fields adds or changes fields' });
        delete patch.set.customFields;
      }
      if (Array.isArray(patch.unset) && patch.unset.indexOf('customFields') >= 0) {
        patch.unset = patch.unset.filter((x) => x !== 'customFields'); denied.push({ id: 'customFields', why: 'only an administrator or Manage Fields removes fields' });
      }
    } else if (typeof value2 === 'string') {
      const next = parse(value2, null);
      if (next && typeof next === 'object' && JSON.stringify(next.customFields === undefined ? null : next.customFields) !== was) {
        if (before.customFields === undefined) delete next.customFields; else next.customFields = before.customFields;
        denied.push({ id: 'customFields', why: 'only an administrator or Manage Fields adds or changes fields' });
        return { patch, value: JSON.stringify(next) };
      }
    }
    return { patch, value: value2 };
  }
  function guardWrite(user, key, before, patch, value2, removed) {
    const p = principal(user);
    const denied = [];
    /* Only a real administrator is exempt; "everyone" scope widens what a person sees, not what they may grant. */
    const realAdmin = realAdminOf(p);
    if (key === 'config' && p && !realAdmin) ({ patch, value: value2 } = guardFieldRegistry(p, before, patch, value2, denied));
    if (!p || realAdmin || !p.member || isPartnerSide(p)) return { patch, value: value2, removed, denied };
    if (key === 'team') return guardAccounts(p, before, patch, value2, removed, denied);
    patch = guardDeletes(p, key, patch, denied);
    if (p.kind !== 'employee' || !p.ops || !OPS_KEEP[key] || !patch || patch.kind !== 'rows') return { patch, value: value2, removed, denied };
    const perms = (p.member.perms || {})[OPS_MOD[key]] || {};
    if (perms.reassign) return { patch, value: value2, removed, denied };
    const stored = new Map(list(key).map((r) => [rowKey(r), r]));
    const held = (f, cur) => (OPS_KEEP[key].indexOf(f) >= 0 || OPS_KEEP_RE.test(f)) && !(f !== 'branch' && OPS_KEEP[key].indexOf(f) >= 0 && !cur[f]);
    const changes = asArr(patch.changes).map((c) => {
      const cur = c && stored.get(rowKey(c));
      if (!cur || ownOrTeam(cur, p)) return c;
      const set = {}, dropped = [];
      Object.keys(c.set || {}).forEach((f) => { if (held(f, cur) && !same(c.set[f], cur[f])) dropped.push(f); else set[f] = c.set[f]; });
      const unset = asArr(c.unset).filter((f) => { if (held(f, cur) && cur[f] !== undefined) { dropped.push(f); return false; } return true; });
      if (dropped.length) denied.push({ id: c.id, why: dropped.join(', ') + ' stay as they are: the record is in your branch, not yours to reassign' });
      return Object.assign({}, c, { set, unset });
    });
    return { patch: Object.assign({}, patch, { changes }), value: value2, removed, denied };
  }
  function mayDeleteStore(user, key) { return deletable(key, principal(user)); }
  /* How the server may cache what a read of this store gives this person
     (server.js /api/storage-batch): 'full' and 'plain' are never cached, any
     other stamp names a cached copy. Every read here is worked out afresh,
     so the stamp is only ever one of the two. */
  function readStamp(user, key) { const p = principal(user); return p && !restricted(p) ? 'full' : 'plain'; }

  /* ---- FINOWISE 22 Dec: team member data access & visibility (Setup › Users, public/data-access.js) ----
     An administrator, or whoever manages users or permissions, lets a person read chosen colleagues'
     DJT and performance records. Rows {viewerId, memberIds[]}. Read only: a grant widens what is sent,
     never what may be changed (authorize() still judges every write by the person's own reach). */
  const GRANT_READ = new Set(['leads', 'clients', 'reviews', 'tasks', 'meetings', 'callEntries', 'businessEntries', 'transactions',
    'platformHoldings', 'platformSips', 'queries', 'recommendations', 'hrLearning', 'sdcResults', 'projects']);
  function grantedTo(id, mine) {
    const out = new Set();
    list('dataAccess').forEach((g) => {
      if (!g || g.deletedAt || g.viewerId !== id || !Array.isArray(g.memberIds)) return;
      g.memberIds.forEach((x) => { if (x && x !== id && !(mine && mine.has(x))) out.add(String(x)); });
    });
    return out;
  }
  const grantCache = new Map();
  function grantReach(p) {
    if (!p || !p.granted || !p.granted.size) return null;
    const ck = (p.user && p.user.id) + '|' + (revision ? revision() : 0);
    const hit = grantCache.get(ck);
    if (hit && Date.now() - hit.at < 5000) return hit.seen;
    const seen = reach({ kind: 'employee', user: { id: 'grant:' + ((p.user && p.user.id) || '') }, ids: p.granted, pobs: new Set(), branch: null });
    if (grantCache.size > 200) grantCache.clear();
    grantCache.set(ck, { seen, at: Date.now() });
    return seen;
  }
  const realAdminOf = (p) => !!p && p.kind === 'admin' && !!p.user && (p.user.role === 'admin' || (p.member && p.member.role === 'Admin'));
  const flagOf = (p, f) => realAdminOf(p) || !!(p && p.member && p.member.adminFlags && p.member.adminFlags[f]);
  const mayGrant = (p) => flagOf(p, 'manageUsers') || flagOf(p, 'managePermissions');

  /* ---- the calls FINOWISE's server code makes (client documents, DJT mail, audit mode) ---- */
  const ADMIN_ROLE = 'Admin';
  const OPS_MODULES = ['LMS', 'CMS', 'RMS', 'DST', 'Queries', 'Recommendations', 'Meetings', 'Calls', 'Business', 'Transactions', 'Projects'];
  const OPS_ACTIONS = ['view', 'create', 'edit', 'delete', 'import', 'export', 'download', 'upload', 'changeStage', 'changeStatus', 'bulkUpdate'];
  const PERM_DEFAULT_ON = { changeStage: 1 };
  function memberOf(user) {
    if (!user) return null;
    const team = list('team');
    return team.find((t) => t && t.id === user.member_id)
      || team.find((t) => t && t.email && String(t.email).toLowerCase() === String(user.email || '').toLowerCase()) || null;
  }
  function isAdminUser(user) {
    if (!user) return false;
    if (user.role === 'admin') return true;
    const m = memberOf(user);
    return !!(m && m.role === ADMIN_ROLE);
  }
  /* A viewer as FINOWISE's code expects one: full (a company administrator), none (nobody), m (their team row). */
  function viewer(user) {
    const p = principal(user);
    if (!p) return { none: true, user, m: null, p: null };
    return { full: p.kind === 'admin', none: false, user, m: p.member || null, ops: !!p.ops, p,
      // whose data an administrator granted this person sight of (Setup › Data Access & Visibility)
      granted: p.granted || (p.base && p.base.granted) || new Set() };
  }
  function can(v, mod, a) {
    if (!v || v.none) return false;
    if (v.full) return true;
    if (!v.m) return false;
    if (OPS_MODULES.indexOf(mod) >= 0 && OPS_ACTIONS.indexOf(a) >= 0 && v.ops) return true;
    const roles = ((value('config', {}) || {}).moduleRoles || {})[mod];
    if (Array.isArray(roles) && roles.length && roles.indexOf(v.m.role) < 0) return false;
    const ticked = !!(v.m.perms && v.m.perms[mod] && v.m.perms[mod][a]);
    if (!PERM_DEFAULT_ON[a]) return ticked;
    return !(v.m.permsOff && v.m.permsOff[mod] && v.m.permsOff[mod][a]);
  }
  /* Whether this viewer reaches this record (the same rule every read applies). */
  function sees(v, key, row) {
    if (!v || v.none || !row) return false;
    const p = v.p;
    const dm = deptMode(p, key);
    if (dm === 'deny') return false;
    if (dm === 'linked') { const k = rowKey(row); return !!k && linkedReach(p).has(k); }
    if (!restricted(p)) return true;
    if (!rowKeysFor(p).includes(key)) return readable(key, p);
    return rowVisible(key, row, p);
  }
  function seesRead(v, key, row) {
    if (sees(v, key, row)) return true;
    if (!v || !v.p || !GRANT_READ.has(key)) return false;
    const g = grantReach(v.p); const k = rowKey(row);
    return !!(g && k && g.has(k));
  }
  let lookCache = null;
  function lookups() {
    const c = list('clients'), l = list('leads'), t = list('team');
    if (lookCache && lookCache.c === c && lookCache.l === l && lookCache.t === t) return lookCache.L;
    const byId = (rows) => { const mp = new Map(); rows.forEach((r) => { if (r && r.id) mp.set(r.id, r); }); return mp; };
    const L = { clients: byId(c), leads: byId(l), team: byId(t), memo: new Map() };
    lookCache = { c, l, t, L };
    return L;
  }
  function deptNames(m) {
    if (!m) return [];
    const all = ((value('config', {}) || {}).departments) || [];
    const ids = Array.isArray(m.departments) ? m.departments : [];
    const names = ids.map((id) => (all.find((d) => d && d.id === id) || {}).name).filter(Boolean);
    if (!names.length && m.department) names.push(m.department);
    return names.map((n) => String(n).trim().toLowerCase());
  }

  return { principal, restricted, isPartnerSide, read, readable, writable, authorize, deletable, summary, filterRead, guardWrite, mayDeleteStore, scopeParts,
    mayUsePlatform, reach, rowVisible, readStamp, deptMode,
    viewer, can, sees, seesRead, lookups, deptNames, memberOf, isAdminUser, parsed };
}

module.exports = { createAccess, platformOf, PLATFORM_LABEL, BUSINESS_ROWS, PARTNER_ROWS, HR_ROWS, PARTNER_SHARED };
