# DST tasks the system creates by itself (as of 03-12-2026)

Every task below is a **main** DST task (no sub-tasks), except the Task Bank row, which creates **sub-tasks**.
Since 03-12-2026 main tasks are not shown in DWT or DJT — only sub-tasks are (see CHANGES-26-11-2026.md).
Due = days after the day it is raised. Assigned to the lead owner (LMS) or the client's RM (CMS/RMS) unless noted.

**Switching them on and off (since 03-12-2026).** Every task in this list has its own switch in
**Setup → Automations** (category "Service tasks — …"), stored as the setting `automation.task.<id>`, on by
default. Stage tasks also sit under the master switch `automation.stageTasks` ("Service tasks raised by a
stage"): with the master off they are paused whatever their own switch says, and the list shows them as
"On — paused by …". Several can be ticked and switched on or off together. Campaign follow-up tasks use their
existing switch `campaign.followupEnabled`. A switch takes effect on the next event — no reload or code change —
and tasks already raised are never touched.

## LMS — lead stages
| When this happens | Task created | Due |
|---|---|---|
| FQ assessment link sent the first time | FQ Assessment Follow-up | 4 days |
| Lead marked Not Qualified | Lead Nurture Follow-up (only if none open) | `lms.nurtureFollowUpDays`, default 30 |
| Warm-up call scheduled | Warm Up Call | 1 |
| Warm-up meeting scheduled | Warm Up Meeting | 2 |
| First meeting scheduled | Schedule Intro Meeting | 1 |
| FBP preparation stage | FBP Preparation | 3 |
| Plan input submitted | Prepare the Plan | 2 |
| Plan prepared (to the approver; always on) | FBP Manager Approval | 2, High |

## CMS — onboarding stages
| When this happens | Task created | Due |
|---|---|---|
| CIF required | Share CIF Forms | 2 |
| KYC registered / not registered / on hold | Validate KYC / Create KYC / Prepare Physical KYC Documents | 3 / 3 / 5 |
| KYC validated | Onboarding Process | 2 |
| Account activated: Yes / No | Mandate Registration Process / Find Root Cause UCC | 2 / 1 |
| Mandate not required | Place Order | 2 |
| Mandate Physical / E-Mandate | Check Mandate Status | SLA, default 15 / 3 |
| Mandate approved | Initiate Transaction + Check Investment Status | 1 + 2 |
| Mandate rejected | Mandate Registration Process (redo) | 2 |
| Order reference saved (stage, inline field or client edit) | Do follow up with Client for Order Authentication (one open at a time) | 1, High |
| A fund line marked Rejected in the order | Rejected Order — Place It Again (one per line) | 1, High |
| Units allotted | Share Report to Client | 1 |
| Transaction rejected | Restart Initiate Transaction | 1 |
| Report sent | Do Family Mapping | 2 |
| Family head / member / individual chosen | Share Login Credentials | 1 |
| Documents Verification submitted — one per item answered "No" | Documents Verification — Correction | 2, High |
| Converted to RMS (when a new review is scheduled) | Prepare Review Form | 1 |

## CMS — insurance path
| When this happens | Task created | Due |
|---|---|---|
| Insurance KYC registered / not registered / on hold | Validate KYC / Create KYC / Prepare Physical KYC Documents | 3 / 3 / 5 |
| Insurance documents missing | Collect Missing Insurance Documents | 2 |
| Medical required | Coordinate Insurance Medical Checkup | on the medical date |
| Policy confirmed / renewal paid | Renewal Premium Follow-up (only if none open) | 30 days before next premium |

## RMS — review stages
| When this happens | Task created | Due |
|---|---|---|
| Review type SOS | SOS Meeting | 1 |
| Review sheet prepared / not required | Do Internal Review | 2 |
| Review required: Yes | Prepare Review Agenda | 3 |
| Agenda prepared | Schedule Client Meeting | 3 |
| ISEQ required | ISEQ Follow-up | 3 |
| ISEQ not the same / portfolio reviewed with allocation changed | Review Asset Allocation | 3 |
| C&T form: Yes | C&T Form Follow-up | 5 |
| Next meeting confirmed / review not required / next-date stage skipped (when a new review is made) | Prepare Review Form | 1 |

## Other places
| When this happens | Task created | Assigned to / due |
|---|---|---|
| A DST is created whose type has sub-tasks in the **Task Bank** (e.g. "Purchase (Full Workflow — Mutual Fund)", 18 steps) | **Sub-tasks**, one per Task Bank step (no time — set one) | Parent's assignee; parent's date + step offset |
| Minutes of meeting sent with action points (switch `automation.momTasks`) | Meeting Action Point, one per point | Point's owner; point's date or 3 days |
| 7 Events / FSL execution plan saved with action rows | Meeting Action Point, one per row (kept in step) | Row owner; row date or 7 days |
| Asset allocation sent for internal approval | Other — "Approve asset allocation …" | A head/manager/admin; 2 days, High |
| Client declines / holds an allocation on the approval link | Resolve Allocation Query | Lead owner or RM; 2 days, High |
| Client asks to meet from the FQ assessment page | Client Meeting Request | Record owner/RM; 1 day, High |
| Website FQ test asks for a call (server) | Client Meeting Request | Lead owner; 1 day, High |
| DWT slot saved with "Add to Daily Service Tracker" ticked | Other — the slot's title | Slot owner; slot date |
| Broadcast campaign sent — one per delivered recipient (`campaign.followupEnabled`) | `campaign.followupTaskType`, default Follow-up Call | Lead owner / RM; `campaign.followupDelayDays`, default 2 |
| Automation rule with a "Create task" action fires (stage change, record created/updated, business created, approval, daily) | The rule's task type. Shipped rule AUTO1: CMS client risk-profiled Aggressive → Follow-up Call | Owner or named person; rule's days |

## Not automatic
- Task Frequency (Daily/Weekly/Monthly) is a label only — no repeat tasks are generated from it.
- Clone and Add, bulk import of DST rows: done by a person.
- No tasks are raised by QMS tickets, a meeting being completed, or DBT entries, except through automation rules.
