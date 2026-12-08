# BOSS — stability review: data reverting, concurrent users, workflow stability

17 November 2026. This covers the "Changes-17" sheet's item 6 and the fixes made
on 16–17 November for lost or reverted work. Everything listed here is on the
working branch `claude/kind-brahmagupta-g10qf7`. Nothing goes to `main` until
it is approved.

## How BOSS works today (what the analysis is about)

- **One Node/Express process** (`server.js`) keeps every store in memory as JSON
  text. It writes to `data.json` by writing a temporary file and then renaming
  it over the old one.
- **The page** (`public/index.html` and its helper scripts) loads the stores it
  may see, works on them in the browser, and saves changes back.
- **Saves.** A save sends only the fields a person changed (`storePlan` →
  `PUT /api/storage/:key` with a patch). The server applies the patch to the
  store as it stands now (`applyStorePatch`). Older full-list saves are merged
  with the current store instead of replacing it.
- **Live updates.** Every tab follows a live stream (`/api/events`). A
  colleague's save is read back and merged field by field (`storeMergeIncoming`).
- **Background jobs.** These are startup repairs, daily automations and
  reminders. They run in whichever browser opens BOSS, and some run on the
  server.
- **Rendering.** The page draws itself in the browser from the data it holds.

## Root causes found, and what fixed each

| # | Root cause | Effect people saw | Fix | Where |
|---|---|---|---|---|
| 1 | A tab left open from before an update kept running old code and saved the whole list it held. | Newer work disappeared or went back to older values. | Saves from an outdated page are refused (build check). The change is kept in that browser and sent after a reload. | `server.js` `buildRefusal`; `index.html` `crmLoadBuild`, `syncOutdated` |
| 2 | Saves sent the whole store. Whoever saved last overwrote everyone else. | Colleagues' changes were lost. | Saves send only what changed (patches). The server applies them to the current store and merges full-list saves. Newer rows are never replaced by older ones (`_mt` stamps). | `storePlan`, `applyStorePatch`, `keepNewerRows`, `mergeRecordList` |
| 3 | Two people changing the same field: the last save won silently. | Values flipped back. | The server holds the save and shows the person both values before anything is written. | `applyStorePatch` (409 conflict); `syncAskConflict` |
| 4 | Startup repairs ran in every signed-in browser at once and made random IDs. | "26 changes clashed" on the whole team. Departments re-filed again and again. | IDs made by repairs come from the name. Repairs save quietly and give way to anyone else's save. | `deptAutoId`, `ssetYield` |
| 5 | (17 Nov) Most clash questions were not real clashes. A blank was offered against a colleague's saved value. Two people changing different parts of one record (two checklist items) were asked to choose. | The question appeared on everyone's screen. Picking either answer lost somebody's work. | A blank never replaces a saved value. Different parts of one record are merged automatically (objects key by key, lists by id). Only the same item set two ways is still asked. | `syncAutoResolve`, `syncMerge` |
| 6 | (17 Nov) A screen holding an older copy of a record saved it. Fields its copy had lost were sent as "remove". | A colleague's Documents Verification checklist would have been wiped. | A save never removes a whole block of saved detail (a checklist, answers, a list) unless it is one BOSS removes on purpose. | `storePlan` and `STORE_UNSET_BLOCKS` |
| 7 | (17 Nov) The record-level access rules required the module's Create permission to add any linked record. CIF links count under CMS. | The server dropped CIF links sent by RMs without CMS Create. The client's form then said "This link is not valid any more", the IFSC lookup failed on it, and the RM pressed Send again and again. | Adding is allowed with Create permission **or** for a record within the person's own scope. Linked records (links, tasks, meetings, calls) need only scope to change. Leads, clients and reviews keep their module permissions. | `access.js` (`mayAddRow`, `PRIMARY`) |
| 8 | (17 Nov) A slow dialog button could be pressed several times. | Four CIF links sent in one minute. | A dialog's main button ignores a second press for a moment. A CIF in progress is not sent again, and an unfilled CIF of the same format is re-sent as the same link. | `openModal` click guard; `submitSendCif` |
| 9 | (17 Nov) The server marked a write finished before the new file had been swapped in. A save arriving in that gap rewrote the temporary file mid-swap. | A rare risk of a half-written database file. | A write is finished only after the swap. A failed write is retried. | `server.js` `writeToDisk` |
| 10 | Duplicates from repeated runs: converting a lead twice, scheduling the next review twice. | Two clients for one person, two identical reviews. | Converting is idempotent per lead (it asks first about a client with the same name and mobile). The next review is reused per client, type and date. | `convertLeadIntoClient`, `scheduleReviewOnce` |
| 11 | The same SIP or holding written two ways (with and without an ISIN, different spellings) on one folio. | It showed twice. | Treated as one, and the newest stands. | `maState` (`sameAs`, `maSchemeKey`) |
| 12 | A returned CIF was applied only by the client's own page, which may not change the client record. | The client stayed on "Waiting for the client's CIF". | The server marks the CIF received. The staff page moves those clients on. | `applyCifSubmissionToOwner`; `cifHealStage` |
| 13 | Colleagues' background saves (heartbeats, notifications, audit lines) held the screen and raised a notice. | The notice covered forms every few minutes. | Background stores no longer interrupt typing. The notice is a small corner card that can be dismissed. | `liveFlush`, `liveHeldNotice` |
| 14 | Select-all ticked every record in the store, not the rows on screen. | A delete asked for 2,262 clients. | Select-all takes the rows on screen. Bulk actions keep only records the person may open. | `bulkShownIds`, `bulkPrune` |
| 15 | The server sent every store whole to anyone signed in. Roles applied only in the page. | Anyone could read or change any record through the API. | The server enforces record-level access on every read and write. | `access.js` |

### Workflow stages moving backwards

A stage moves back only through an explicit back transition. Before, a stage
"went back" in two ways:

- a stale tab or a whole-list save wrote an older record (causes 1 and 2);
- a clash was settled the wrong way (causes 3 and 5).

Both are closed. A stage changed by two people at once is a real clash, so it is
asked, never guessed.

### Rendering and server-side rendering (SSR)

None of the faults above came from rendering in the browser. They were in how
data was saved, merged and repaired. Moving to SSR would not have prevented any
of them, and would have added session and data-sync risk. So nothing was moved
to SSR.

The rendering problems that did exist are fixed:
- background saves redrew screens while somebody typed (cause 13);
- the notice covered fields.

The page already keeps unsaved typing:
- `liveScreenDirty` holds the screen while you type;
- drafts restore a dialog that was closed by mistake;
- an outbox keeps unsent saves.

### Recovery and audit

- Every change to every record is written to an append-only history: who, when,
  and each field's old and new value. A removed record is kept whole there.
- Admins see a record's versions (the History button on client and lead pages)
  and can undo a change. An undo never overwrites a value changed since.
- Admins can restore removed records from Setup › Version History & Recovery.
- Deletes are soft (Recycle Bin), and records can be restored selectively.
- A save that would remove more than 20 records at once is stopped and the
  person is asked.

## Files changed on 17 November (this batch)

- `access.js`: adding linked records within scope; module permissions only for leads, clients and reviews.
- `server.js`: `writeToDisk` finishes only after the swap and retries a failed write; the CIF submission is applied server-side.
- `public/index.html`:
  - clash auto-resolution (`syncAutoResolve`, `syncMerge`);
  - the block-removal guard in `storePlan`;
  - the dialog double-press guard;
  - CIF send idempotency;
  - "Add to DJT" on DWT slots;
  - Approvals moved above Dashboard;
  - Approvals listed one by one with multi-select Approve/Reject;
  - the HR decisions accept a reason passed in.
- Tests:
  - new: `tests/suites/changes-17c.js`;
  - updated: `record-access-server.js`, `approvals-page.js`.

## Testing

The test harness drives real browsers against a real server on a fresh store.
The suites that cover the scenarios in the sheet are:

| Scenario | Suite |
|---|---|
| Two employees update different records, or different fields of one record, at once | `data-entry-survives`, `work-never-lost`, `changes-17c` |
| Two employees update the same field | `work-never-lost` (asked before saving), `changes-17c` (only real clashes asked) |
| One saves while another refreshes; background sync while typing | `live-refresh`, `live-held-quiet`, `data-entry-survives` |
| A tab from before an update tries to save | `no-data-lost` |
| A save that would remove many records | `no-data-lost`, `approvals-page` |
| Logging back in after saving; another user's own browser | `record-access-server` (real accounts, signed in separately) |
| Unauthorised API requests; changing record IDs in requests | `record-access-server` |
| The same operation triggered several times (CIF, conversion, next review) | `changes-17`, `changes-17c` |
| Startup repairs in several browsers at once | `startup-repairs-no-clash` |
| Recovery: history, undo, restore | `no-data-lost`, `recycle-restore-selected` |

Full run, 17 November: all 203 suites ran. Every suite passed except the two
leave tests, `hr-section` and `annual-leave`. Those two fail on certain calendar
dates and failed in the same way before these changes.

## Still open

- **Deploys.** The site serves the `deploy` branch, but the documented
  auto-deployer (`deploy/boss-finowise/autodeploy.sh`) is not installed on the
  server. Its status page has never been written. Something else applies
  deploys, sometimes hours later. Installing the documented deployer would give
  a backup before every deploy, automatic rollback, and a status line that can
  be read.
- **Records already duplicated** before these fixes need cleaning once, using
  Find Duplicates and the Recycle Bin. Nothing removes them automatically.

## Addendum, 18 November: Operations works on every client of its branch

**Request.** Every Operations person in a branch works on every client of that
branch, whoever the RM is. The RM, the reporting hierarchy, the allocation and
the commission/payout mapping stay as they are. Another branch stays closed.

**Already in place (16–17 November).** Operations staff read and work on every
branch client in LMS, CMS (Client Journey), RMS, DST, Queries, Recommendations,
Meetings, Calls, Business, Transactions and Projects. This holds on the server
(`access.js`) and on the page (`can`, `visibleRecords`). Their opening a client
that is not theirs is written to the audit log.

BOSS has no separate "PMS" or "PQS" permission module. PMS appears only as a
product type, held on the client's CMS record, so it is covered by CMS.

**Gaps found and closed today**

| Gap | Effect | Fix |
|---|---|---|
| The Operations grant included Approve, Assign and Reassign. | Operations could move a client to another RM, and held approval rights. | Removed from the grant. Those actions now follow the person's own ticked permissions only. |
| On a client reached only through the branch rule, nothing protected the mapping. | An Operations save could change the RM, the branch or a commission/payout field. | The server drops those fields from such a save (`OPS_KEEP`) and saves the rest. The page locks the RM and Branch boxes. Exceptions: the person has Reassign ticked, or no RM is mapped yet. |
| The Operations Create grant was not limited to the branch. | An Operations person could add a CIF link to another branch's client. | A record added through the Operations grant must belong to their branch. |
| The creator of a new linked record always "saw" it. | Anyone could add a link or task to any client by naming themselves as creator. (This predates today.) | A new record that points at a client or lead is judged by that client or lead. |
| An Operations person with "branch" scope got the narrower branch rule. | They missed records whose own branch was blank but whose client was in their branch. | The Operations rule is checked first, on both the server and the page. |

Concurrent work uses the patch-and-merge save and the clash handling described
above. The history records each person's change under their own name, with the
old and new values.

**Files:** `access.js`, `public/index.html`.

**Tests:**
- new: `tests/suites/ops-branch-server.js`;
- updated: `tests/suites/changes-17.js` (Operations no longer get Assign).

The new suite uses real signed-in accounts: two RMs and two Operations people in
Varanasi, plus an RM in Mumbai. It covers:
- both Operations people read both Varanasi clients and not the Mumbai client;
- both edit the same client at the same moment and both changes stay;
- an attempt to change the RM, the branch or the commission share is dropped
  while the rest of the same save goes through;
- CIF links, tasks and reviews are added for clients that are not theirs;
- Mumbai stays closed;
- the history names each person;
- on the page, the RM box is locked and Approve, Assign and Reassign are not
  offered.

## Addendum, 19 November: the clash question still reaching people

**What was seen.** "Somebody else changed this while you were working" asked
about `docsVerify`, with "yours: blank", on a client the person was not
working on. The 17 November fix settles exactly that case without asking (a
blank never replaces a saved value).

**Root cause.** The screen in the report was running BOSS code from before
17 November: its sidebar shows Approvals *below* Dashboard, which was the
layout before that day. Old code should never have been able to save,
because the build check refuses saves from an outdated page. But a page
learned which build it was by **asking the server after it opened**
(`/api/build`). A copy of an older page answered with today's build and
saved as if current. That covers:
- a copy the browser restored from its cache (on start-up, or with Back);
- a copy whose first ask had failed.

So old code, including the old question that asked about blanks, kept
writing alongside today's.

**Fix.**
1. **The build is stamped into the page as the server sends it.** A
   `<script>` sets `CRM_BUILD` before anything runs. An old copy carries its
   old build, so its saves are refused as outdated.
2. **Stamped pages say so** (`X-CRM-Stamped: 1`) and the server refuses saves
   without it. Copies already sitting in browsers from before this change
   therefore get "BOSS has been updated, reload" on their first save. What
   they changed is kept and sent after the reload, through today's clash
   handling.
3. **The page is never used from cache without asking the server**
   (`Cache-Control: no-cache`, with an ETag that includes the build).

**Where clashes are detected (unchanged, now verified with two real
logins).**
- A save sends only the fields changed.
- The server reports a clash only for a field of the same record that
  somebody else changed since this screen read it.
- A blank never replaces a saved value.
- Different parts of one record are combined.
- A whole block of saved detail (a checklist) is never removed by a stale
  copy.

**Test** (`tests/suites/two-users-cms.js`), with two accounts in two
separate browsers:

| Scenario | Result |
|---|---|
| Different clients at the same moment | both saved, nobody asked |
| Different fields of the same client | both saved, nobody asked |
| An older copy without the colleague's Documents Verification saves another field | checklist kept, nobody asked |
| Same field of the same client set two ways | asked; the choice is applied |
| A save from an unstamped (old) copy | refused as outdated, nothing written |

## Addendum, 19 November: CIF links "not valid any more", and a stage going back

**What was seen.**
- A client's CIF link said "That could not be saved. This link is not valid
  any more" on submitting. Another link said "Link not found" on opening.
- The client's answers never reached BOSS.
- A client that had reached Unit Allotted was found back at "Awaiting for
  CIF".

**Root cause 1: client links had no id.** A link carried only its token.
Every BOSS rule that protects other people's records works by id, so:
- a save of the link list was always a whole-list write;
- the rule that keeps rows a person cannot see never applied to links.
  Since 16 November an RM sees only their own clients' links.

So **each time an RM sent any form, their browser wrote back only their own
links, and every other RM's client links were deleted.** This was reproduced
with two RM accounts against the server as it was: Bina sending a form
deleted Anil's link, and Anil's client got 404 "Link not found". It explains
why the problem kept returning after each fix.

**Root cause 2: a stale save could move a stage back.** A save from a screen
that still showed an older stage, especially an old-style whole-list write
from an old copy of BOSS, carried the old stage. This was reproduced against
the server as it was: the client went from Unit Allotted back to
"Awaiting for CIF". The old clash question also let "Save mine" choose a
stale stage.

**Fixes**
1. **Every link has an id.** Links already on file get one when the server
   starts, made from a one-way fingerprint of the token, never the token
   itself: ids are shown and exported, and the token is the client's key to
   their form. That only adds a field. New links get one when
   created, and lists still sent without ids are given them on arrival.
   With ids, every rule that keeps other people's records now keeps links.
2. **A save never removes a client link or a returned form.** A link is
   ended by marking it (status, revokedAt).
3. **A stage moves only from the stage it is at now.** A stage change counts
   only if the save shows the screen saw the current stage. A whole-list
   write keeps its stage only if its own history ends in that stage, newer
   than the server's. Otherwise the rest of the save goes in and the stage
   stays. The page never asks about a stage; the current stage stands.
4. **Links already lost can be put back from a backup:**
   `scripts/restore-links.js <backup data.json> <live data.json> [--dry-run]`.
   It only adds links that are missing, matched by token, and keeps a copy
   of the live file.

**Test:** `tests/suites/cif-links-stages.js` checks that:
- a save naming a link as removed keeps it;
- a screen that has lost a link cannot delete it;
- a stale patch, and an old-style whole save, cannot move a stage back;
- a real move still works;
- two RMs, each seeing only their own clients, never delete each other's
  links (this failed on the server as it was);
- the full CIF journey works: a non-admin RM sends the CIF, the client fills
  and submits it on their link, the answers are on the client, and the stage
  moves to Documents Verification.

## Addendum, 19 November (afternoon): one person's save changing another client

**What was seen.** Ravindra was working on Dipali Kathawate's CIF. The clash
question appeared about Rohan Baviskar's Documents Verification, a client he
was not working on. Elsewhere, changes went missing and clients went back a
step while people worked on different clients.

**Root cause.** A screen keeps two copies of each list: what it shows, and
what it last knew the server held (its base). A save sends whatever differs
between the two. A live read recorded the server's copy as known **before**
deciding whether to apply it, and then could:
- be skipped, because a save started while the read was on its way; or
- be overtaken, because an older read landed after a newer one.

Either way a colleague's change ended up in the base and not on screen. The
screen's older value then looked like an unsaved change made here, and the
next save, made for a different client, sent it back.

This was reproduced against the previous code: saving Dipali undid the RM's
newer checklist on Rohan and moved Rohan from KYC back to Documents
Verification.

**Fixes**
1. **A read changes nothing until it is applied.** It is fetched without
   touching the screen or the base (`liveFetch`). Only the newest read of a
   store is applied, and the base moves in the same step as the screen. A
   failed or skipped read leaves both as they were.
2. **Clashes are settled by what is really latest.**
   - A block that records its own update time (such as a checklist's
     `updatedAt`) is settled by that time.
   - A date set two ways keeps the later one.
   - The stage stays where the client is.
   - A blank never wipes a saved value.
3. **A genuine same-field clash is not asked.** It is saved as the latest
   change and **said in the corner**: "1 change clashed — Review". Review
   shows both values and can put the colleague's back.
4. **A failed save keeps what was typed and the step the person is on.** It
   goes to the outbox and is retried. Nothing navigates back.

**Test:** `tests/suites/live-drift.js`. It runs the skipped-read and the
out-of-order-read cases, then a save of a different client. The colleague's
checklist and stage stay; nothing clashes. A genuine clash is told in the
corner, not asked. The first case fails on the previous code.
