# Department-wise (function-wise) architecture

Added 8 Dec 2026, from the firm's Work Track sheet. BOSS now runs by function. Every module belongs to a department's function, and each person reaches the functions of the departments they are in.

## The map

One file holds the map: `public/dept-arch.js`. The page loads it, and the server `require()`s the same file, so the two always agree.

| Department | Modules (functions) |
|---|---|
| Operations | CMS (with Insurance, the client forms, Execution Tracker, Transactions, Meetings, Calls), Project Tracker, QMS |
| Sales | LMS (with LNG, FQ, Website FQ), RMS (with ARC, Portfolio Review, Mail, Blueprint, Plan Input Forms, Execution Tracker, Transactions) |
| Marketing | Campaign (Marketing, Partners), Webinar *(coming soon)*, Social Media *(coming soon)* |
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

**Staff in no department reach only the common modules.** The firm decided this on 8 Dec 2026. Setup › Department Architecture lists everyone in that position.

## Setup › User & Access Management › Department Architecture

This screen needs Manage Permissions (administrators always have it). Every change is audited.

- **On / off switch.** It is on by default. Turning it off puts everything back to roles and scopes alone, and deletes nothing.
- **Departments and their modules.** A department of the firm's own (Setup › Departments) runs the sheet's modules for its kind, matched by name: "IT" is Technology, "Accounts" is Finance. An administrator can give it any modules, with the actions allowed on each, and put it back to the sheet later.
- **Common for all.** Which modules everybody reaches.
- **Shared across departments.** A module given to another department with the actions written down, e.g. Sales may view CMS.
- **Given to one person.** A module somebody needs that their department does not run.
- **Who is in which department.** Each person's departments, how much they reach, and a Change button.
- **Modules the firm adds.** A planned module, by name, under a department. It shows as Coming soon until it is built.

Everything is stored in `config.deptArch`: `{enforce, map, common, cross, userGrants, custom}`.

## On the page

- **The rail.** A department group comes first. It lists the person's functions, with planned ones marked *Soon*, and the Department Report. An administrator sees every department instead. The other groups stay as they were, but show only the modules a person's functions open.
- **Department Report** (common for all). Each department's people and modules, with each person's open DST tasks, DBT entries and amount this month, and DJT entries this month. Each person sees their own department(s); an administrator sees all of them, plus anyone in no department.
- **A module's page** (`deptfn`). What the module is, the department(s) that run it, its screens and Setup screens, and what the person may do in it and why.

## Rollout notes

- The first time an administrator's page loads, the sheet's departments that the firm does not already have are added, active and empty: Marketing, Legal & Compliance, Research, HR, Finance and Partner. "IT" already counts as Technology. No department is renamed, retired or removed, and nobody is moved.
- **Before or right after deploying, put each person in their department(s)** (Setup › Department Architecture › Who is in which department). Until then, anybody in no department, or in a department the sheet does not name (for example "Admin"), reaches only the common modules. To roll out gradually, switch department-wise access off first, file everybody, then switch it on.
- The existing test suites turn the switch off at sign-in, because they create colleagues with no department. `tests/suites/dept-arch.js` tests it switched on.
