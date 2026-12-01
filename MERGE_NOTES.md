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

**Small changes made while joining the two**
- A dialog's main button still ignores a second press within 1.5 seconds (FINOWISE). Editing a field in the dialog now clears that, so a corrected retry, such as a password typed again after "not right", goes through.
- A test that blocked one store now blocks the batch request too, since the page reads every store in one request first.

Not copied: FINOWISE's `CLAUDE.md`, its Hostinger / test-subdomain deploy files, `package.json` and the test harness (ours kept).

## Install
    npm ci
    node server.js        # http://localhost:3000

The payout module needs `multer`, `pdf-parse` and `xlsx` (already in package.json). Browser tests: `cd tests && npm ci && bash parallel.sh` (204 suites).
