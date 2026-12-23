# Merged BOSS — what came from where

Built from three copies that split from the same commit (Development `c4a8655`, 6 Nov 2026):

| Source | What it brings |
|---|---|
| **FreedomLifex_BOSS** | Partner Journey (PPS, Onboarding, PMS, PQS, payouts, targets, levels), Payout system (`payout/`, MF brokerage imports, ledger, reports), empanelment & partner forms, team-wipe guard, read retries, account relink, Freedom LifeX logo |
| **FINOWISE_BOSS** | Client-wise import, client merge, import comparison, patch-based saves (only changed fields are sent), password reset links + `/set-password` page, delete-request page, insurance policy store, Finowise deploy scripts (`deploy/boss-finowise`) |
| **Finowise_BOSS_Development** | RIA AI assistant (B2C mode), insurance journey re-order + Life/Health/General modules, client form links working for signed-out clients |

## Where both forks had built the same thing
- **Passwords**: Finowise server flow (reset links, `/set-password` before the app opens) plus the FreedomLifex change-password form and status labels. Both `/api/me/password` and `/api/account/password` work.
- **Delete approval**: new requests use the FreedomLifex mechanism (covers records, goals, documents, sub-tasks, manual holdings); the Delete Requests page lists and decides both kinds.
- **Saving**: Finowise patch saves + FreedomLifex retries, failed-load screen and team guard.
- **Portfolio hand edits**: both kept — scheme-level "+ Add investment" and platform-level "+ Add / Update Investment".
- **Branding**: Freedom LifeX logo is the default; any logo uploaded in Setup still overrides it.

## FINOWISE_BOSS update of 1 Dec 2026 (zip `FINOWISE_BOSS-main`)

Merged three-way against the shared base `3a77391` (14 Nov): every line FINOWISE changed since then was brought in, unless this project had changed the same lines itself. Then the rule below applies.

**Brought in from FINOWISE**
- **Faster loading**: one batch request for the whole store (`/api/storage-batch`, gzip), pages stamped with the build and served compressed, a load report.
- **RIA always answers**: if no AI model can answer a chat or knowledge question, a built-in answer is given (`ria-builtin.js`). The firm's house view (`ria-knowledge.js`, `ria-fund-basket.json`) is added to chat questions. There is a Gemini model chain, time budgets per kind of request, and a page-open shortcut ("open DST").
- **New modules**: Book AUM, Import Templates (Setup › Platform Import Mapping), Import Management (Setup › Import / Export & Backup), Marketing Creatives, system-wide pagination (15 a page), SWP/STP uploads (systematic plans).
- **Access**: Approvals page, admin two-factor, Operations staff see their whole branch (setting `access.opsDepartments`, switch `access.opsBranchWide`), several scopes on one employee ("team,branch").
- **Other**: Bajaj Life policy statement, CIF sheets (Individual / Joint / NRI), Website FQ two-step form (details, then call with time preference), work is not delegated to someone on leave, DST previous/next/clone, DBT platform/remarks, Motilal Oswal/Piper Serica client-wise uploads, version-history multi-restore, and the other items in `docs/finowise/CHANGES-*.md`.
- 78 new test suites, plus `tests/perf`.

**Kept as this project had it, where both had changed the same thing**
- Record access: one policy in `access.js`. FINOWISE's Ops-branch and multi-scope rules were added to it, and its `filterRead` / `guardWrite` / `mayDeleteStore` calls are adapters onto that policy.
- AI Model Gateway and AI Control Center. FINOWISE's fallback helpers run inside the gateway.
- Partner Journey, payout, partner portal, Skill Center, dual platform, CAMS/KFintech import, RIA advisor and analysis.
- Delete approvals (from FreedomLifex): a delete by somebody with a reporting manager becomes a request, for records, sub-tasks, goals, documents and hand-entered holdings. FINOWISE's Approvals page lists and decides these requests as well as its own. A bulk delete now raises one request per record, so each is its own row there and several can be ticked and decided together.
- Insurance journey with the Life / Health / General policy store, and renewal reminders read from those policies (from Development).
- Portfolio hand edits ("+ Add / Update Investment", Edit / Remove on a line, undo of an old platform import).
- Password status labels and temporary-password reset, account relink for a person re-added to the team, the team-wipe guard and read retries (from FreedomLifex). These sit alongside FINOWISE's batch loading: a store the batch could not give is read again, four times, as before.
- Logo and colours.
- Website FQ: without consent the result is stored and shown, but **no lead is created**. FINOWISE creates the lead at the details step.

**Server-side access rules taken from FINOWISE, written into this project's `access.js`**
Before this update the browser enforced these and the server did not. Now the server holds them, so a hand-made request cannot get round them:
- Your own account: you cannot change your role, scope, permissions, branch, reporting line or status. Somebody else's account can be changed only by a user manager (Manage Users / Manage Permissions) or HR. Only real administrators are exempt; "Everyone" scope widens what a person sees, not what they may grant.
- A colleague's pay, bank, identity documents and home details are left out of the team list, except for the person themselves, HR, user managers and administrators.
- A delete by somebody with a reporting manager goes through only once the manager has approved the request. The approval is saved before the delete runs.
- Operations, on a client or lead they reach only through their branch, cannot change its RM, branch, or any commission or payout field. The rest of the same save goes through.
- An employee's audit trail shows what they did and the history of records they can see.
- A new record that points at a client or lead outside the person's reach is refused.
- A whole-list save that tries to remove records the person was never shown: those removals are left out and the rest is saved.
- A save of a changed password ends the sessions made with the old one (this project's rule, kept).

**Small changes made while joining the two**
- A dialog's main button still ignores a second press within 1.5 seconds (FINOWISE). Editing a field in the dialog now clears that, so a corrected retry, such as a password typed again after "not right", goes through.
- A test that blocked one store now blocks the batch request too, since the page reads every store in one request first.
- RIA always answers: when the AI provider fails or runs out of time, BOSS gives its built-in answer, whichever model was asked for. The reply names the models tried, but never their error text. A permission or privacy refusal is still a refusal.
- A request for a list of clients by a filter ("clients who have not SIP") is answered from the book first, with no model call, unless a routing rule in the AI Control Center says otherwise.
- Clear works while an answer is still coming (FINOWISE).
- Website FQ: the two-step form works with this project's consent rule. The details step stores the result only; the lead and the call task come with "When suits you?".
- `ria.js` and FINOWISE's page both defined `riaAct`, `riaFmt` and `riaTableHtml`. The `ria.js` ones are now `riaxAct`, `riaxFmt` and `riaxTableHtml`.
- Storage writes made by test suites straight to the API carry the server's build stamp (tests/lib/harness.js), as the page's do.

Not copied: FINOWISE's `CLAUDE.md`, its Hostinger / test-subdomain deploy files, `package.json` and the test harness (ours kept).

## FreedomLifex_BOSS update of 7 Dec 2026 (zip `FreedomLifex_BOSS-main`)

This zip continues the FINOWISE line from the 1 Dec zip above. It was merged three-way, using the 1 Dec zip as the shared base, so only what changed between 1 and 7 Dec was brought in. Totals: 85 new files, 69 files merged cleanly, 11 files merged by hand. The same rules as before apply.

**Brought in**
- **Skill Development Center**: courses are managed in Setup › Skill Development Center (Courses, Video Library). Videos are kept in `lms-videos.js` on the server's disk, in the media folder and never the data folder. Also new: Learning Analytics, Upskill with its Punch-Out appreciation, YouTube lessons that resume where they stopped, and assignment results recorded by the server.
- **CAMS / KFintech mailbacks**: a card of its own on Platform Import Mapping. It reads .dbf tables, CSV/TXT/TSV and password-locked .zip mail. It works out the registrar and the report kind from the columns, and puts the pieces of one AUM together. More KFintech MFSD layouts and CAMS WBR holdings are recognised.
- **Record pages**: the ⋯ menu, Notes and Tag on clients, leads and reviews (`record-notes.js`). An advanced filter on every list (`adv-filter.js`).
- **DWT / DST / CMS**: planned against actual time, a week table, sub-task editing, and a sub-task that follows a reassigned task. Lead fields, firm client codes, RM alignment, and a public-stage stale-consent check.
- **Partners**: home dashboard, growth assessment, a client mapped to a partner belongs to that partner, the same PAN under two partners, partner nurture, POB master import, and a partner's review profile.
- **Users and passwords**: issued passwords are sealed (encrypted). An admin can reveal one until it is used; every reveal is audited, and the password is wiped at first sign-in. Also new: bulk delete of users and access tabs on Users.
- Other changes: dashboard and server speed work, big-list handling, market snapshot, mail on two channels, client unmerge, document upload on the CIF, minors on the CIF, one DOB format, incentive feed changes, automation management, and website leads carrying the partner code and times.

**Kept as this project had it**
- **One access policy (`access.js`).** Upstream split it into `partner-access.js` (partners) and an employee `access.js`. Here `partnerAccess` is another name for `access`, and `partnerSideOf` / `accessSummary` read from the same policy. Upstream's new rules were written into `access.js`: `parentTaskId` links, the Notes / Learning / assignment-results stores, and a CIF file that a restricted employee cannot reach reading as empty. `readStamp` was added; every read is worked out afresh, so nothing filtered is cached. `partner-access.js` was not kept.
- **The save path (PUT /api/storage)** checks access once, through `access.authorize` and `access.guardWrite`. Upstream's second partner check and its second audit line were not added. `writeAudit` accepts both upstream's call shape and ours.
- **Website FQ**: still no lead without consent. Upstream's partner notification and `partnerMapped` were added to the reply.
- **Video player**: our speed-only ⚙ menu and fullscreen button. Upstream's `data-lmv` and right-click block were added; no quality copies.
- **.dbf reading**: both sides had written a reader. The page keeps ours (`dbfLooks` / `dbfSheets`). Upstream's mailback card keeps its own column map, renamed `MA_RTA_HEADS` so it does not clash with ours (`MA_RTA_COLS`).

**Fixed while joining**
- Things both sides had declared were declared twice. One copy of each was removed: `storeRevision`, `sdcServer` (the media-folder install is kept), `sgetFailures` / `ssetBulkWrite` / `sgetTrustMemory`, `bossMayWrite`, `connRedraw` (now redraws Communication Management, AI Control Center → Models or Connections), the Skill Development nav group, and the `skill-center.js` / `.css` tags.
- A missing `]},` after AI Management in the Setup groups.
- New accounts store the sealed issued password, as upstream's code expects.

Not copied: upstream's `CLAUDE.md`, `DEPLOY.md`, `HOSTINGER.md`, `deploy/rename-to-freedomlifex.sh` and `deploy/two-platforms.sh`.

## FINOWISE_BOSS update of 22 Dec 2026 (zip `FINOWISE_BOSS-main`)

The zip is the same as the FINOWISE repository at `3e812db` (22 Dec). It was merged three-way. The shared base is FINOWISE commit `53bc136` (7 Dec), the commit that matches the 7 Dec zip merged above. So only FINOWISE's 98 commits since then were brought in. Totals:
- 148 new files.
- 27 files taken as they are, because only FINOWISE had changed them.
- 18 files merged, most of them by hand: `server.js`, `public/index.html`, `access.js` and the test runners among them.

**Brought in**
- **Saving and speed**:
  - Saving writes only what changed, to a journal beside `data.json`. The full file is rewritten rarely and on stop. `scripts/journal-fold.js` folds the journal back into `data.json` before older code is put back.
  - Stalls are recorded and shown on `/api/load-stats`.
  - Progressive loading.
  - One live-update stream is shared by all tabs.
  - A script to turn on HTTP/2 (`deploy/boss-finowise/enable-http2.sh`), which `setup.sh` runs.
- **RIA AI upgrade**:
  - A Python engine (`ria_engine/`, `RIA-ENGINE.md`), installed once with `deploy/ria-engine/install-ria-engine.sh <app user> <port>`. It runs beside, not instead of, our own analysis service (`ria/`, `ria-bridge.js`). Until it is installed, RIA AI says so and every other route answers as before.
  - Stock and fund research, Value Matrix, the market and macro outlook, and the SOP guide library (`sop-registry.json`, `SOP-GUIDES.md`).
  - Reports as PDF, Excel, Word or PPT.
- **New modules**:
  - **Task Approvals** (a top-bar button, filed under DST in the department map).
  - **Resources**: Calculator and Proposals, filed under CMS and LMS.
  - **Custom Report**, the 16th report.
  - **Data access grants** (Setup): one person can be given read access to another person's records.
  - **Audit Mode** for admins, and new-column detection on uploads (`field-detect.js`).
  - The CMS → RMS conversion report.
  - Client documents kept in OneDrive (`client-docs-server.js`). This needs the Microsoft 365 connection with Files.ReadWrite.All; without it, uploads wait in a private queue.
- **Other**:
  - The National branch: a person whose branch is National sees every branch's records.
  - Secondary Relationship Member on LMS and CMS.
  - Internal and external meeting attendees.
  - A third joint holder on the CIF.
  - EUIN details and certification dates.
  - Branded DJT emails, plus a department-wise team email to managers. It is on by default; Setup › General › "DJT: team report email" turns it off.
  - Dashboard cards: Business Opportunities, HR summary, imports and data health.
  - Many CMS stage and CIF fixes, and the other items in the FINOWISE commit log.
- 102 new test suites, and `tests/perf/live-shape-bench.js`.

**Kept as this project had it**
- **One access policy (`access.js`).** FINOWISE's new rules were written into it:
  - Data access grants. They are read-only: a grant never lets anyone change a record.
  - The National branch.
  - The Task Approvals, insurance policy, proposals and review-history stores.
  - The `to` / `from` / `decidedBy`, `mappedTo`, `attendeesInternal` and `withTeam` people fields.
  - Who may write `dataAccess`, `auditMode` and `config.customFields`.

  A small compatibility layer (`viewer`, `can`, `sees`, `lookups`, …) lets FINOWISE's server code ask the same policy.
- **Department map.** National with no departments still sees only what its departments allow. Saved department maps are upgraded once (revision 4) to add the new screens.
- **Firm name.** FINOWISE renamed the firm to "Finowise Freedom LLP" in the shipped texts. It also added a one-time migration that rewrote the saved company name, templates and the first admin's name. Neither was brought in. The texts keep "Freedom LifeX", there is no rename migration, and its test (`brand-finowise-freedom`) was not added.
- **AI Model Gateway.** FINOWISE's RIA routes are asked first, as in FINOWISE (`riaRoutesFirst`): staff attendance, glossary and how-tos, Dashboard cards, Value Matrix, the macro desk, client diagnostics, the Python engine, research on a named stock or fund, file follow-ups and SOP guides. They need no chat model. Some things still go ahead of them: a routing rule from AI Control Center, a question addressed to an agent ("@reports …"), attached files, saved references asked for outright, and a report template asked for by name (unless an SOP guide answers the question). The "Python engine is off" note now shows under whichever route answered. The composer has FINOWISE's **Attach statement** button and staged-file bar beside the 📎 analysis attach: they feed the upload review, demat review and diagnostics. Anything they do not take goes through this project's routes as before: saved references, report templates, market intel, LEXI agents, the guided desk, client lists, advisor and analysis, then the gateway. "No AI connector is switched on" is said only when nothing else answered. The firm's own documents (AI Control Center › Knowledge) come before the built-in SOP guides: when they have a passage for the question, the chat answers from them and names the document.
- **Delete approvals**, Partner Journey and payout, insurance, portfolio hand edits, NSE MF Invest, webinars, and the Website FQ consent rule.

- **Tasks are now filtered per person on the server** (FINOWISE always did this; this project used to send every DST task to every employee and let the page narrow it). A person is sent:
  - tasks assigned to them or made by them;
  - sub-tasks of those tasks;
  - tasks on a client or lead they can see;
  - for a manager, their reporting line's tasks.

  Data Access grants and the DJT team view depend on this. Queries and projects are still sent whole, as before.
- **Delete approvals stay as this project had them.** FINOWISE's "a delete waiting for approval hides the record at once" was not brought in: here the record stays on screen until its approver decides. That section of FINOWISE's `changes-08-12` suite was taken out, with a note.

**Fixed while joining**
- `save()` had lost FINOWISE's line that records a task handed to somebody else as waiting for their approval (Task Approvals).
- The dashboard had "Business Opportunities" twice. Both sides had added it; FINOWISE's place for it (after "Your day") was kept.
- Setup › Users & Access no longer has the Incentive column, as in FINOWISE (the method is set per department in the incentive setup).
- Task Approvals' tabs are buttons; they now look like other tabs and are readable in dark mode.
- Data Access: `/api/djt/rows` reads who was granted to the viewer.
- **A reload could lose a client being added.** With FINOWISE's one live stream per browser, a reloaded page waits for the old page to let the stream go. Its first "hello" then looked like a missed change and started a full re-read. The re-read put the client list back while a new client was saving, so the new client was not saved. A page's first hello now asks for only what others changed.
- **An undone partner merge came back.** FINOWISE's rule that a history list "changed here and elsewhere holds both" (14 Dec) kept an edited history entry twice. A merge marked undone was saved beside its old, open copy, on the server too. Entries that carry an id are now matched by it, on the server and on the page.
- `dashOppsData` / `dashOppsHtml` had been declared twice. FINOWISE's newer version was kept, with our check for debt held inside a fund's sleeves.
- The page titles of our own screens (Partner Journey, payout, insurance, NSE MF, webinars, department report, market) were put back into FINOWISE's `pageTitlesMap()`.
- The client-row partner check now runs on the patched rows only (`ownClientRowsByPartner`). A compaction also takes the hourly backup.

**FINOWISE suites adapted to this project**
- This server renews the session cookie when a password is changed. `changes-08-12` now takes the new cookie, as this project's own suites do.
- `b2c-18` expects the Approvals page's fifth kind, "New Fields". FINOWISE's own copy of this test was never updated for it.
- `changes-09-12`: since FINOWISE sends each audit line on its own, the rest of the log comes with the page's background load. The step waits for that load. FINOWISE's own code fails the old form of this step.
- `client-save-cost`: here one policy works out what an RM may reach, from every list their records link through, once per version of those lists. The suite warms that up with the RM's own page read, as it already did for the admin's.
- `cms-client-stable` lets the page settle before counting redraws. The settle covers FINOWISE's one quiet redraw after the background history load.
- `national-branch` and `meeting-attendees` take the renewed cookie after a password change, as `changes-08-12` does.
- `market-snapshot`: FINOWISE's own Task Approvals button now sits between Markets and Approvals.
- `main-dashboard`: Business Opportunities follows "Your day", where FINOWISE moved it.
- `resources-proposals-access`: a proposal hung off another RM's client is refused to the RM, by this project's one access policy. FINOWISE let it through with CMS Create.
- `team-wipe-guard`: since 15 Dec (FINOWISE) a busy server's batch read is asked again for about two minutes. The test fails that read with a 404, which falls back at once.
- `ria-ai-fallback`: the report is titled with this firm's name.
- `ria-report-card` stubs a connector along with the model: this project's gateway answers only when a connector is switched on.
- `pager-next-twice` lets the page settle first: its quiet redraw after the background load would take the test's table away.
- `platform-import` lists FINOWISE's three new page modules (custom-report, task-approvals, data-access) among the page's own scripts.
- `stage-refused-history-kept` expects the server's 409 from its first step, where the refusal happens. FINOWISE's own copy fails this the same way.

**Test results at the end of the merge:** 467 suites. Every failure was rerun alone; all pass except two that fail the same way on the code from before the merge:
- `hr-section`: depends on the date; it also expects no gate on the NSE MF group.
- `gab-modifications`: the date-of-birth field on the GAB link.

**Found after the merge (23 Dec full run):** `filter-read-cache` stops before its first step (`access.make is not a function`). The suite came with FINOWISE and tests its `access.js` factory and its per-version read cache. Neither was ported: this project's `access.js` keeps its own shape, and its `filterRead` parses the store on every read, as before the merge. Reads behave correctly; only FINOWISE's speed-up for non-admin reads is missing. The suite fails until that cache is ported or the suite is removed.

Not copied: `DEPLOY.md`, `deploy/test-subdomain/autodeploy.sh`, FINOWISE's `CLAUDE.md`, and the rebrand.

## Install
    npm ci
    node server.js        # http://localhost:3000

The payout module needs `multer`, `pdf-parse` and `xlsx` (already in package.json). Browser tests: `cd tests && npm ci && bash parallel.sh` (361 suites).
