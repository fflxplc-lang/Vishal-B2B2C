# Department-wise (function-wise) architecture

Added 8 Dec 2026, from the firm's Work Track sheet. BOSS now runs by function. Every module belongs to a department's function, and each person reaches the functions of the departments they are in.

## The map

One file holds the map: `public/dept-arch.js`. The page loads it, and the server `require()`s the same file, so the two always agree.

| Department | Modules (functions) |
|---|---|
| Operations | CMS (with Insurance, the client forms, Execution Tracker, Transactions, Meetings, Calls), Project Tracker, QMS |
| Sales | LMS (with LNG, FQ, Website FQ), RMS (with ARC, Portfolio Review, Mail, Blueprint, Plan Input Forms, Execution Tracker, Transactions) |
| Marketing | Campaign (Marketing, Partners), Webinar (Webinar Management — see WEBINARS.md), Social Media *(coming soon)* |
| Legal & Compliance | Compliance (Setup › Compliance Center), Audit (Audit Log, Settings History) |
| Research | MF Research *(soon)*, Stock Research (Market Intelligence), Insurance Research *(soon)* |
| Management | Dashboards (MIS), Reports, Analytical (Analytics), Insights (Market Intelligence) |
| HR | Development (Learning Analytics, course setup), Appraisal, Incentive, Leave and Attendance (HR Dashboard), Organisational Structure (Team Members), Password Management (Users & Access). Recruitment, Induction, Exit, Company Policies, Assets and Certification are *coming soon*. |
| Finance | Payouts (brokerage and partner payouts). Accounts, Expense, Salary, GST, Finance Compliance, Subscriptions and Reimbursement are *coming soon*. |
| Technology | Ticketing System *(soon)* |
| Common for all | DST, DBT, DJT, DWT, Department Report |
| Partner | Partner Module (Partner Journey), Client Related module (CMS, RMS, LMS, Portfolio) |

**Nothing was removed.** Every existing screen is mapped to a function. The `dept-arch` test suite checks this. Two kinds of screen belong to everybody whatever their department:

- personal screens: Dashboard, My Profile, Approvals, Delete Requests, the Skill Development Center, Upskill, Learning Analytics, one's own attendance, incentive and appraisal, and Payouts (their own team list still applies)
- record pages reached from another record

A module the sheet names but BOSS has not built yet shows in its department as **Coming soon**. It never opens an empty screen.

## How access works

The department sets a **ceiling** on top of roles. It never grants anything:

1. A module screen outside a person's functions does not open, from the rail or from its route.
2. On a module outside their functions, a person may only look at what the server sent them (`can()` allows view only).
3. Inside their functions, each action (view, create, edit, delete, approve, manage) is capped by what the department allows.
4. A person's role and permissions still decide what they may do within all of that.

The server enforces the same rules (`access.js`, applied to every read and save):

- **Closed stores** belong to one function (campaigns, campaign recipients, creatives). Outside that function they read as not found, and a save to them is refused.
- **Shared stores** are clients, leads, reviews, projects and queries. Outside the owning function a person sees only the records linked to their own work, plus records their visible work names. For example, the client on a Sales RM's review opens for them, and they can update it. Other clients stay hidden and refused.
- This applies to "Everyone"-scope staff too. Before, they read everything; now only a real administrator does.
- The RIA assistant reads through the same rules.

These people are outside the department rules:

- **Administrators** (Admin role, or an admin sign-in account)
- **Partners and their staff**, who keep following their partner level
- **Everybody**, while the switch is off

**Staff in no department reach only the common modules.** The firm decided this on 8 Dec 2026. Setup › Department & Module Management › Department People lists everyone in that position.

## Setup › Department & Module Management (9 Dec 2026)

A Setup group of its own. Every screen in it needs Manage Permissions (administrators always have it). The server refuses anybody else's change: the department configuration is dropped from their settings saves, and they cannot write the history.

| Tab | What it does |
|---|---|
| **Arrangement** | A drag-and-drop board with one column per department and a module library. Departments can be reordered (this is the side-menu order). Modules can be dragged between departments to move them (hold Ctrl or Alt to copy), dragged in from the library to add them, reordered inside a department, switched off for one department (⏻), or taken away (×). Open a module's submodules to reorder them. Below the board: the side menu's sections. They can be reordered, renamed and hidden, and you can add sections of your own and drop modules into them. ▲ ▼ ◀ ▶ buttons do the same on touch screens. |
| **Modules** | Every module and the screens (submodules) inside it. Create a module, rename it, change its icon, mark it *Coming soon*, and drag screens in or out. Only a module you created can be deleted. Screens in no module are listed. |
| **Permissions** | Pick a department. Rows: the whole department, then each module, then each submodule. Columns: View, Create, Edit, Delete, Approve, Export (with Download), Import (with Upload), Manage (Assign, Reassign, Change stage, Change status, Bulk update). "Show every feature" switches to the 14 single actions. A submodule can be switched off for one department or given narrower permissions; "↺ as module" puts it back. |
| **Module-wise Mapping** | Every module against every department, plus Common. One module can serve several departments. |
| **Sharing & Common** | The on/off switch, the common modules, a module shared with another department, and a module given to one person. Each comes with its permissions. |
| **Department People** | Who is in which department, and how many modules each person reaches. Saved immediately, because this records who somebody is rather than the configuration. |
| **Configuration History** | Every published version. Any of them can be restored into the draft. Includes a link to the audit log. |

**Draft, then publish.** Every change is saved as a draft (`config.deptArchDraft`) and changes nobody's menu or access. The banner at the top shows:

- **Publish:** lists what changes, then makes the draft live (`config.deptArch`, version +1). Everybody's menu redraws, and the server enforces the new configuration from that moment, including on direct URLs and API calls. The version it replaces is kept in the `deptArchHistory` store, which holds 30 versions.
- **Discard draft:** throws the draft away.
- **Reset to the sheet:** starts a draft from the Work Track sheet.

Every draft change and every publish goes into the audit log. Records are never touched.

## Department admins (9 Dec 2026)

An administrator, or anyone with Manage Permissions, makes a person admin of a department under **Department People › Department admins**. This takes effect at once and is not part of the draft. A department admin runs their own department's setup and no other department's:

- **Department & Module Management.** Only Arrangement, Permissions and Department People open, and each shows only their own department(s). They can:
  - reorder the modules their department has
  - switch those modules on or off
  - change what each module and submodule allows
  - publish with **Publish my department**, which publishes only their departments; the rest of the draft waits for an administrator

  They cannot change which modules a department has, the modules themselves, other departments, sharing, common modules, the side-menu sections, the on/off switch or who is a department admin.
- **The rest of Setup.** They get the settings screens of their department's modules, from each module's `setup` list in the configuration (editable under Modules). For example, Sales gets Leads (LMS), Reviews (RMS), Review Calendar, Asset Allocation, Meetings, Call Logs, FQ Assessment and the Blueprint screens. Settings screens of **other** departments' modules stay shut, even if their account holds Manage Workflows or another wider Setup capability. Screens that belong to no module (Company, Branches, Integrations…) follow the account's capabilities as usual.
- **The server** applies the same rule to every settings save (`DeptArch.mergeDeptAdmin`). From a department admin it keeps only module order and module/submodule permissions and switches for their own departments, and drops everything else. The server also writes every published version into the history itself, whoever published it.

## The configuration (`config.deptArch`, version 2)

```
{ v: 2, version, publishedAt, publishedBy, enforce,
  modules:   [{id, label, full, icon, views:[screen...], setup:[...], status:'live'|'planned', custom}],
  map:       {deptId: {moduleId: {actions:[...], off:true|false, subs:{screen: false | [actions]}}}},
  order:     {deptId: [moduleId...]},     deptOrder: [deptId...],
  common:    [moduleId...],  cross: [{dept, fn, actions}],  userGrants: {memberId: {moduleId: [actions]}},
  deptAdmins: {deptId: [memberId...]},
  sections:  [{id, kind:'departments'|'common'|'hr'|'payouts'|'custom', label, icon, hidden, fns}] }
```

Nothing about which department runs what is in the code. `public/dept-arch.js` only holds the Work Track sheet as the starting point and the reset target, plus which stores belong to which screens. The page and the server both read the configuration through that file.

**Safe migration.** The first time an administrator's page loads after this update, the configuration is written down as version 1. It is exactly what the first version was applying: the departments the firm had mapped, the sheet's modules for the rest, the switch, sharing, grants and the common list. Nobody's menu or access changes by migrating. Before migration, a department with no entry falls back to the sheet. After migration, only the configuration decides, so a department added later starts with no modules until it is given some.

**Backward compatible.** The department configuration is a ceiling on top of roles, permissions, scopes and partner levels L1–L7. It never grants anything a person's role does not. Administrators and partners are outside it, as before.

## On the page

- **The side menu.** Dashboard first. Then each of the person's departments, in the configured order. Inside each department are its modules, and inside each module its submodules. A module with one screen opens directly; a planned module shows *Soon*. Modules shared with the person sit under "Shared with me". Only the **Common** section (DST, DBT, DJT, DWT, the Department Report, the learning library) and **HR** sit outside the departments, plus **Payouts** for the payout team. An administrator sees every department.
- **Department Report** (common for all). Each department's people and modules, with each person's open DST tasks, DBT entries and amount this month, and DJT entries this month.
- **A module's page** (`deptfn`). What the module is, the department(s) that run it, its screens, and what the person may do in it and why.

## Rollout notes

- The first time an administrator's page loads, the sheet's departments that the firm does not already have are added, active and empty: Marketing, Legal & Compliance, Research, HR, Finance and Partner. "IT" already counts as Technology. No department is renamed, retired or removed, and nobody is moved.
- **Before or right after deploying, put each person in their department(s)** (Setup › Department & Module Management › Department People). Until then, anybody in no department, or in a department the sheet does not name (for example "Admin"), reaches only the common modules. To roll out gradually, switch department-wise access off first, file everybody, then switch it on.
- The existing test suites turn the switch off at sign-in, because they create colleagues with no department. `tests/suites/dept-arch.js` tests it switched on.
