# Freedom LifeX — two platforms, one backend

| | Partner Platform | Company Platform |
|---|---|---|
| Address | `partner.freedomlifex.in` | `one.freedomlifex.in` |
| Who signs in | Partners (L1–L7) and the staff L5+ partners hire | Company employees |
| Sign-in page | "Partner Platform" | "Company Platform" |
| Data | The same store, cut to the partner's reach | The same store, cut to the employee's scope |

Both addresses are served by the same app (`server.js`) and the same store. A
record has one id and lives in one place. A change saved on one platform
reaches the other with the next live update, so there is no import and no
refresh. `boss.freedomlifex.in` is retired and redirects to one.freedomlifex.in.

Company admins and L7 Super Admins may sign in on both platforms. Anybody else
who signs in on the wrong one is told where to go.

## Where the rules live

| File | What it decides |
|---|---|
| `partner-access.js` (partners and their staff) and `access.js` (everybody else) | Who is asking, which records they get, and which writes are allowed. Every `/api/storage` read, write and delete goes through it. |
| `public/partner-levels.js` | The L1–L7 ladder. Both the browser and the server load it, so the screen and the server apply the same rule. |
| `server.js` | Wires the above in. It also handles sign-in per platform, `/config.js` (`BOSS_PLATFORM`, `BOSS_ACCESS`), `/api/me/access`, the write log and team accounts. |
| `public/index.html` | Platform branding, the partner menu per level, L7 as super admin, **My Team** (L5+) and Setup › Partner Levels. |

The server does the enforcing; the page only reflects it. A partner who calls
the API directly gets the same slice the screen shows, and the same
refusals.

## L1–L7 (partners)

| Level | Data they get | Adds |
|---|---|---|
| L1 Ninja | Own data only | Client Journey, Communications, Blueprint, Forms, Insights. No company Ops support: PQS is view-only. |
| L2 Super Ninja | Own data only | Company Ops support: Operations, and raising PQS queries. |
| L3 Sherpa | Own + mapped partners | Visibility of every partner reporting to them, at any depth. Sales (Business). |
| L4 Master Sherpa | As L3 | Partner recruitment and onboarding (PPS, PMS, Onboarding). |
| L5 Monks | As L4 | Builds and manages their own team (**My Team**: RMs and Operations staff). |
| L6 Zen Monks | As L5 | The administrative controls ticked for L6 in Setup › Partner Levels, and no others. |
| L7 Super Admin | Everything | Complete system access, on both platforms. |

- **L1 and L2 never see other people's data.** This holds whatever Setup says; the server forces it.
- **Closed below L7:** company HR, employee records, company configuration, connectors, logs, imports and payout administration.
- **Colleagues outside a partner's reach:** the partner sees their name and nothing else (no email, permissions or HR).
- **L6 never becomes a company admin account,** even if given Manage Users. Its controls never widen whose records it sees.
- **Level changes apply at once.** Changing a partner's level or reporting line changes what the server allows on their next request, with no new sign-in.

**Staff of an L5+ partner** are team members carrying `partnerTeamOf`:

- An **RM** sees their own work.
- **Operations** staff work the partner's whole book.
- Both sign in on the Partner Platform.
- A partner cannot give staff company-wide scope, administrative controls or HR.
- Only the owning partner (or an admin) can make their sign-in accounts.

## Employees

Partner L1–L7 rules are **not** applied to employees. An employee's records
follow their own role and scope:

| Scope | Leads, clients and the records that hang off them |
|---|---|
| Admin role, or "Everyone" | Everything |
| Team | Themselves and everyone below them in the reporting line |
| Branch | Their branch |
| Own | Themselves |

An employee can hold more than one scope at once (for example "team,branch").
They then see what each scope gives them, added together.

On Team, Branch and Own scope, an employee also gets the records of every
partner they are the assigned RM of (PMS `assignedTo`). That is their support
responsibility.

Operations staff see their whole branch: that includes records whose own
branch field is blank but whose client belongs to the branch. "Operations"
means the departments listed in the setting `access.opsDepartments` (default
`Operations`). The setting `access.opsBranchWide` switches this off. Both
settings came from FINOWISE (1 Dec 2026).

## How a record is "in reach"

A record is in reach when any of these is true:

1. Somebody in reach owns it: `assignedTo`, `rmName`, `assignTo`, `owner`, `createdBy`, `userId`, …
2. It is the business of a partner in reach (`partnerPobId`, …).
3. It is mapped to somebody in reach on the payout hierarchy (`mappedTo`).
4. It hangs off a record in reach: a task on a visible lead, a document of a visible client (`leadId`, `clientId`, `recordId`, …).

## Writes

The rules for anybody restricted (partners, their staff, scoped employees):

- **Records outside reach:** they cannot change, add over or remove them.
- **Hand-offs:** they cannot move a record out of their own reach, or give it to another partner.
- **Whole-list saves** are turned into a field-level patch against what that person was shown. Records they never saw cannot be wiped or overwritten.
- **Wholesale saves** (`X-CRM-Replace`, `X-CRM-Bulk`) are refused.
- **Partners' own team row:** they may change their contact details, but not their level, role, access or reporting line.
- **Concurrent saves:** two people saving the same record keep the existing per-field merge and conflict report. Records are never duplicated, because ids are shared.

## Activity log

The server appends one JSON line per save to `access-audit.log`, beside
`data.json`. Each line records:

- who saved, and as what (level, role or scope);
- which platform it came from;
- the store;
- the record ids created, changed and removed;
- every refused attempt, with its reason.

Admins read it at `GET /api/audit/writes?key=leads&id=…&by=…`. The CRM's own
audit trail (`auditLog`) keeps recording field-level changes as before.

## Deploying the two addresses

1. **DNS:** add `A` records for `partner.freedomlifex.in` and `one.freedomlifex.in`, pointing at the same server as `boss.freedomlifex.in` (187.127.179.203).
2. **Server, once, as root:** first `sudo bash /home/finowise/app/deploy/rename-to-freedomlifex.sh` (renames this app's user/folder/services to `freedomlifex`), then `sudo bash /home/freedomlifex/app/deploy/two-platforms.sh`. It switches this app's nginx site to both names (boss becomes a redirect), retires the `finowise-one` site that held one.freedomlifex.in (stopped, not deleted), gets one HTTPS certificate for these names, writes `CRM_PARTNER_HOSTS`, `CRM_COMPANY_HOSTS`, `CRM_PARTNER_URL` and `CRM_COMPANY_URL` to `/home/freedomlifex/app.env` and restarts the app. Run it again if one of the DNS records goes live later.
3. **Partner levels:** open Setup › Partner Levels once as an admin, check the levels (L7 is new) and press **Save & Apply to Partners**.

`boss.freedomlifex.in` is retired: the script turns it into a redirect to `one.freedomlifex.in`.

## Tests

`tests/suites/dual-platform.js` tests all of the above end to end against a running server:

- sign-in per platform;
- what L1, L2, L3, L5, L6 and L7 and employees are handed;
- every refused write, and the whole-list save;
- two-way sync between a partner and company Ops;
- L5 team building, a live level change and the write log;
- the partner's own screen in a browser.

## Skill Development Center (courses and videos)

`public/skill-center.js` is the page; `skill-center-server.js` is the server half.

**Who sees which course.** An admin or course manager sets an access rule on each course. They do it in the builder's last step or from ⋯ › Manage Access.

| Rule | Who can open it |
|---|---|
| All employees & partners | Everyone signed in |
| Employees only | Company staff |
| Partners only | Partners L1–L7 and their staff |
| Specific people | The employees and partners picked by name |

Admins see and manage every course, drafts included, and so do course managers. A course manager is:
- an employee with the Admin role or Manage Module Settings;
- or an L7 partner.

The server enforces the rule in three places:
- `GET /api/storage/sdcCourses` sends a learner only the published courses they were given. The list of people on a course is not sent to learners.
- `GET /api/sdc/media/:id` streams a video or thumbnail only to someone who may see a course that uses it.
- Only course managers may save the library or upload.

**Videos.** Course managers upload a video straight into a lesson from the builder: MP4, WEBM, OGG or MOV, up to `CRM_SDC_VIDEO_MAX_MB` (1024 by default). The browser reads the video's length and makes a thumbnail before it uploads. The server streams the file to disk as it arrives (`POST /api/sdc/media`) and serves it back with byte ranges, so the player can seek.

**Where videos are kept.** `CRM_SDC_MEDIA_DIR` sets the folder. `setup.sh` sets it to `/home/vishal-b2b2c/media`, beside `data/` rather than inside it. That keeps gigabytes of video out of the data backup taken on every deploy, so back up `media/` separately. nginx allows uploads up to 1100 MB on `/api/sdc/media` only; every other address keeps the 25 MB limit.

A dedicated video-upload page is not in the menu yet. Uploads go through the course builder.

## Website FQ Results

Every "Know Your FQ Score" test taken on the website is kept in BOSS. It appears under **Forms › Website FQ Results**: open any row to see the whole result, attempt by attempt, with Print / Save PDF and a CSV export of the list. A website lead's **More Details →** opens the same view.

**What the website has to send.** It posts to `POST /api/public/website-lead` when the test is finished. Before this change it only posted when the visitor chose "Yes, connect me". Now it should post every time:

```json
{
  "consent": false,
  "name": "optional unless consent is true",
  "mobile": "optional unless consent is true (10 digits)",
  "email": "optional",
  "city": "required when consent is true",
  "occupation": "", "referralName": "",
  "fq": {
    "score": 58, "band": "Steady Saver", "points": 35, "max": 60,
    "stage": "FQ_YOUNG", "stageLabel": "Young & Single", "completedAt": "2026-11-26T10:30:00Z",
    "sections": [{"name": "Earn", "score": 5, "max": 8}],
    "pillars": {"Earn": 5},
    "answers": [{"pillar": "Earn", "question": "…", "answer": "…", "option": "A", "points": 4}]
  }
}
```

What BOSS does with each kind of post:

- **`consent: true`**: works exactly as before. BOSS creates or updates the lead, raises the meeting request (with up to three call times in `slots`), and notifies the RM. The result is kept too, linked to the lead.
- **`consent: false`**: BOSS keeps the result only. It creates no lead and no task, and nobody is asked to call.
  - Name and mobile are optional, but are checked if sent.
  - If the mobile matches an existing lead, the attempt is added to that lead's FQ history. The lead's consent and current score are not changed.

**Who sees the results:**

- Company staff with Everyone scope, and admins, see every result.
- An RM on Own or Team scope sees only the results of their own leads.
- Partners don't get the page. Through the data layer they would only receive results tied to their own leads, the same rule as an RM.

## RIA AI — data analysis

Everything happens in **one chat** behind the **RIA AI** button in the top bar — no separate page, no tabs (`public/ria.js`, `ria-bridge.js`, the Python engine in `ria/`). A question about the numbers (a trend, ranking, forecast, comparison, sentiment, unusual values, totals — about business, partners, AUM, leads, clients, feedback…) is answered by the analysis engine as a card in the conversation, and the panel widens for its charts (⇤/⇥ toggles the width). **📎** in the message box attaches a file; it is read, shown as a chip above the box (“Analysing with: …”, ✕ to drop it), and the next questions use it. Process questions, a named client, drafting and reframing stay with the chat model as before; a chat answer that reads like an analysis also offers “📊 Analyse this with charts”. The **⋯** menu opens My files, Past analyses (reopened into the chat), Forecast models, External sources and, for administrators, the Activity log — each with “← Back to chat”. Without a chat model connected, data questions and files still work (they run on this server). Open to administrators, partners on L7, and anyone given **Use the RIA AI Assistant**.

**Asking.** A question in plain words — English or Hinglish, no SQL — is read by `ria/nlq.py` into the analyses it needs, the period ("last 6 months", "FY 2024-25", "March 2025", "pichle 3 mahine"), the figure, the grouping, how many, and values to compare. The words are matched to the data's own column names and values. Analyses (`ria/analyses/`): overview, ranking with concentration, trend (with declining/growing groups), period and group comparison, diagnosis of a change (volume vs ticket size, which groups moved it), forecast (several methods back-tested on the series' own past; the best one is used and its errors set the 80% range), unusual values (robust z-scores, Isolation Forest) and data quality, correlation, and sentiment (VADER plus finance and Hinglish words, with themes). Documents (PDF, Word, text) get key sentences and stated figures quoted verbatim, and their sentiment.

**What a result holds.** The answer, KPI tiles, charts (each with a table view), tables, findings, suggested next steps (derived by rule from the findings), the limits of the answer, how every figure was calculated, and the data used — which upload and version, which BOSS store and how many rows, or which external source and when it was retrieved. When the data cannot answer, RIA says so instead of estimating. Results download as an HTML report (prints to PDF) and CSV. **Explain with AI** sends the computed result — the answer, KPIs, findings and the first rows of each result table, never the underlying records — through the same privacy-verified connector as the RIA assistant; what comes back is labelled AI interpretation.

**BOSS data and access.** For each question the engine names the stores it needs; Node reads each through `access.js` exactly as `/api/storage` does for that person (their own / team / partners' records), and for anybody not an administrator only from modules their role may **view** (`MODULE_OF` in `ria-bridge.js`). Of each record only the fields in the catalog (`ria/internal.py`) are passed on: dates, amounts, stages, categories, owners as names, and the client / partner name when that client or partner is itself visible. Mobile numbers, e-mails, PAN, Aadhaar, addresses, bank details and dates of birth never leave Node. HR stores are not analysed.

**Uploads and history.** Excel, CSV, PDF, Word, text and JSON up to 100 MB. Each is read (a title above the header is skipped), cleaned (empty rows, duplicates — reported, never hidden) and typed (amounts like "₹1,20,000", "1.2 L", "3 Cr"; Indian day-first dates). A file uploaded again under the same name is a new **version**, compared with the previous one; files with the same columns form one history (a newer version replaces an older one where their dates overlap). A version that turns out wrong or outdated can be **excluded** (Datasets › Versions): it stays on record but no history, comparison or forecast reads it. Datasets are their uploader's (and administrators'), unless shared.

**Learning.** Each forecast keeps its model (method, back-test error, predictions). When newer data arrives the previous forecast is checked against the actual figures, and the model is retrained on the longer history (Models › Retrain for uploads).

**External data.** Only from sources an administrator approves in RIA › Sources — public HTTPS addresses (CSV, Excel, JSON, web-page tables, AMFI's NAV file). Internal addresses are refused, re-checked after every redirect; 20 MB / 30 s per fetch. Every fetch is kept as a version with its time and address.

**Log.** Every analysis (question, which stores and how many rows), upload, download, source change and Explain is a line in `ria-audit.log` beside the data; administrators read it in RIA › Log. The data itself is never logged.

**Running it.** Node starts the engine on first use (`python -m ria.server` on 127.0.0.1 with a random token) and restarts it if it stops; BOSS runs normally without it. `setup.sh` installs `python3-venv`, creates `/home/<user>/ria-venv` with `ria/requirements.txt`, and adds to `app.env`:

    CRM_RIA_PYTHON=/home/<user>/ria-venv/bin/python
    CRM_RIA_DATA_DIR=/home/<user>/ria-data

The nginx site gets a `location /api/ria/` with a 110 MB body limit and 10-minute timeouts. Auto-deploy keeps the Python packages in line with `ria/requirements.txt` on every deploy (a warning, never a failed deploy, if pip cannot). `CRM_RIA=off` switches RIA off. Works with pandas 3 (Python 3.11+) and pandas 2.2 (Ubuntu 22.04's Python 3.10).

**Tests.** `ria/.venv/bin/python -m unittest discover -s ria/tests -t .` (engine), and `tests/suites/ria-analytics.js` (API, access and the page). For local development: `python3 -m venv ria/.venv && ria/.venv/bin/python -m pip install -r ria/requirements.txt` — the server uses `ria/.venv` automatically when it exists.

## RIA AI — financial advisor

The same RIA AI chat is also the firm's advisory engine (`ria/advisor/`). Choose a client (⋯ → Choose a client, “Use <client> (open on screen)”, or name them) and tick **whole family** to analyse the family together.

**What it answers.** Complete portfolio review (individual or family) · underperforming funds · what to hold, add, reduce, exit or switch, with alternatives · overlap across family members · risk and diversification (volatility, worst fall, correlation from NAV history) · what-if scenarios (equity fall, rate rise, gold fall, hotter inflation) · financial health · goals and the SIP each needs · retirement plan · a five- and ten-year strategy · market conditions · fund comparisons · “how much SIP for ₹X in Y years”. Each answer is a card like the analyst's, with calculations, assumptions, data used and limits; projections and scenarios are labelled as such.

**One policy.** The firm's investment policy now lives in `public/boss-policy.js` (Finowise Investment Policy v1.0, the MF Recommendation Master, LEXI's categories and risk-profile targets); the page and the server both load it, so LEXI signals and the advisor never disagree. The valuation zone set on Analytics is passed in too.

**How a recommendation is made** (`ria/advisor/advice.py`), for each holding, in order: the policy (most recommended / recommended / not on the list / named not recommended); the SOP numbers from NAV history (`funds.py`: rolling returns against the category and the benchmark with the 60%/80% consistency grades, Sortino and calendar-year quartiles in the category, Jensen's alpha, up/down capture — stages that need AUM, expense ratio, fund age or manager tenure show as “needs data”); then the portfolio: concentration, the asset mix against the risk profile's strategic mix and the zone, suitability for the profile, and goals falling due. Result: BUY / HOLD / ADD / PARTIAL SELL / EXIT / SWITCH / REVIEW with reasons, evidence, alternatives from the firm's list, a tax and exit-load estimate (both holding-period cases when dates are not on record), risk level, confidence with its limits, and a review date. Under three years of history goes to REVIEW: nothing is decided on short-term returns.

**Portfolios.** Scheme holdings are valued at units × the latest AMFI NAV where units are on file; AUM-import snapshots are read by sleeve (equity, debt, hybrid, gold…). A snapshot equal to its scheme lines is counted once; SIPs add the monthly flow, never to the total. A family is the head and the clients whose family-head link points to them; each holding keeps its owner, so family totals never double count. Family members outside the user's access are left out and the answer says how many.

**Market data** (`market.py`), with source, date and freshness on every figure — a NAV is “end-of-day NAV for <date>”, never live: AMFI NAVAll (official; the same file the CRM's live NAVs read, refreshed every 6 hours), NAV history from mfapi.in (cross-checked against AMFI; a mismatch is flagged and the mirror not used), and index/gold prices and headlines from Yahoo Finance (unofficial, delayed). Macro figures and planning returns, inflation and tax rates are **assumptions an administrator keeps** (⋯ → Advisor dashboard → Assumptions) with their source and date — RIA cannot read RBI or MOSPI live and does not pretend to. News sentiment is one input, never a decision.

**Review and approval** (`workflow.py`), in the firm's own statuses: Draft → Pending Internal Approval → Internally Approved / Modified / Rejected → Sent to Client → Client Accepted / Client Declined → Executed. “Save & send for approval” on an answer creates the record with its evidence. Approving, modifying (per line: keep, change the action or amount, or reject, with a note) and rejecting are for administrators and people with **Approve Allocations** — the same rule as asset allocations — and never on one's own draft (administrators excepted). Every step is in the audit trail. RIA never places a transaction; “Executed” records that it was done through the normal process with the client's authorisation and the required checks.

**Learning, controlled.** Reviewed recommendations are measured once 90 days have passed — the fund's return since the advice against its benchmark (or the fund it was to be switched into) — per action and per rule (⋯ → Advisor dashboard → How past recommendations did). Rule thresholds (largest single holding, funds per category, drift band, minimum history, review period) change only when an administrator saves a new version with the reason; an outcome never retrains anything by itself.

**Monitoring.** Daily (from 06:00 IST, while RIA is running) every client with a live recommendation is re-read for equity outside the allowed range or drifting, holdings the policy names not recommended, goals due within a year while in equity, and reviews falling due. Alerts go to whoever may see the client; administrators can run it by hand. `CRM_RIA_MONITOR=off` stops the daily run.

**Access.** Client and family data are read through `access.js` exactly as `/api/storage` reads them, and only with CMS view permission — so L1–L7 partners see their own (and, by level, their mapped or team partners') clients, employees their own / team / branch / all scope, and nobody another partner's clients. Advisory records, alerts and outcomes are visible only to people who can see the client. Personal identifiers (mobile, e-mail, PAN, Aadhaar, address, bank details, date of birth — only the age is sent) never reach the engine. In the chat, with a chat model connected, a plain “what to buy / hold / sell for <client>” still gets LEXI's conversational answer with a **🧭 Full advisor review** button; the advisor answers directly when a client is chosen in RIA, for what only it computes, and always when no chat model is connected.

**Architecture note.** The advisor runs inside RIA's existing Python service (standard-library HTTP server, SQLite beside the data — `market.db`, `advice.db`), spawned and gated by Node as before, rather than a new FastAPI/MySQL stack: the existing backend and database are kept as they are. New environment variable for the NAV-history mirror: `CRM_NAV_HISTORY_URL` (default `https://api.mfapi.in`); the NAV and price feeds follow the CRM's existing `CRM_NAV_URL` / `CRM_MARKET_URL`.

**Tests.** `ria/tests/test_advisor.py` (policy parity with LEXI, SOP research, family portfolios, planning arithmetic, scenarios, recommendation rules, workflow permissions and trail, outcomes, monitoring, market freshness and cross-checks) runs against `ria/tests/mock_market.py`, a local stand-in for AMFI, mfapi.in and Yahoo; `tests/suites/ria-advisor.js` covers the API, L1–L7/employee access and the chat end to end with the same stand-in.

### Advisor: the whole financial picture, compliance and continuous monitoring

- **The client in one view** — “Analyse the complete financial situation of this client”: wealth and liabilities per family member (investments each member owns, other assets and loans from each member's financial plan — nothing counted twice), net worth, financial health score, a **portfolio health score** (allocation vs risk profile, concentration, diversification, fund quality by policy + SOP, goal funding — each part shown), **goal progress** (today's portfolio after a six-month emergency reserve, and the live SIPs, shared across goals in proportion to what each needs; projected value at each date, funded %, on track / close / off track, the extra SIP that closes a gap), allocation, and the recommendations. The advisor dashboard has a **Client overview** button for the client in context.
- **Financial independence** — the corpus whose safe withdrawal (assumption: 3.5% a year) covers today's expenses with inflation, and when the portfolio plus SIPs reach it. **Strategy** answers add where new money goes by horizon (under 3 years / 3–6 / 6–10 / 10+) from the policy's tenure rules and the risk profile's strategic mix: equity and debt funds from the firm's list, index funds, ETFs, G-secs and bonds as categories, direct stocks only within the equity share.
- **Market intelligence** adds sector indices (banks, IT, auto, FMCG, pharma, metals, realty, energy, infrastructure, PSU banks) and global markets, oil, gold and the dollar; **company research** (“fundamentals of HDFC Bank”) gives price history against the NIFTY 50, volatility, worst fall, headlines and, when the feed publishes them, valuation, ROE, debt/equity, growth, margins and cash flow — labelled as the feed's summary, not filed statements.
- **Book-wide trends** — “investment trends across all my clients”: value, allocation, categories, holdings against the firm's list, most-held schemes, risk profiles and the clients to act on — over the clients the person can see (a partner their own book, an RM theirs, an administrator the firm's).
- **Compliance** — every recommendation line carries a **suitability** assessment. Before anything is marked sent to the client, RIA checks: a risk profile on record and within its validity (24 months by default), every buy/add suitable for the profile, approval by someone other than the preparer, assumptions and risks disclosed, and the capacity in which it is given (Setup in the advisor dashboard: AMFI-registered distributor / SEBI-registered investment adviser / both, segregated). A failed check stops the step unless an approver overrides with a note. **Consent records** — how and when the client was given the recommendation and how they answered (in person, e-mail, recorded call, client link / e-sign, WhatsApp; date; reference) — are required when sending and when recording the answer (an administrator can switch the requirement off). The approved recommendation downloads as a **client report** with the decisions, reasons, risks and suitability, tax and charges, assumptions, capacity, compliance checks, consent and approval history.
- **Continuous monitoring** — each review and each daily check records a snapshot of the portfolio (value, allocation, portfolio health). A move of 10% or more in value, or 10 points in the equity share, since the previous snapshot raises an alert, as do goals off track. “Compare the client's actual investment performance with planned goals” shows the value at each review, the schemes' return against the NIFTY 50 and goal progress. Clients that have been reviewed are monitored daily.
- The chosen client is remembered in the browser (per person) across reloads, so the conversation carries on without choosing again.

## AI Model Gateway — Setup → Connections → AI Model Connections

Every model call in BOSS — RIA AI / LEXI chat, the report builder, RIA's “Explain with AI” — goes through one server-side gateway (`server.js`, “THE AI MODEL GATEWAY”). The page asks for `connector: 'auto'`; the server decides which model answers.

**Providers.** BOSS AI (the firm's own model behind an OpenAI-compatible endpoint, private), Claude (Anthropic), Gemini (Google), and **Other AI model** — any provider speaking the OpenAI chat format (OpenAI, Azure OpenAI, Mistral, Groq, OpenRouter… as presets, or any base URL). A new provider of that shape is configuration, not code; another protocol is one adapter in `aiProviderCall` plus an entry in `CONNECTOR_KIND` / `AI_CONNECTORS` / `CONNECTOR_REACH` and the page's `CONNECTOR_CATALOG`.

**Usable** means set up, enabled, passed a real test since its last connection change, and — for a public provider — an administrator has recorded reading its privacy policy and data-processing terms (links shown on the card, with what is and is not sent). Only a usable provider can be made **active** or **fallback**; one that stops being usable is skipped at the moment of the call. Recording privacy or masking choices does not invalidate a passed test; changing the endpoint, model or key does.

**The gateway card** (top of AI Model Connections): which model is answering, automatic mode (own model first, then any usable one) or an administrator-chosen active model with up to three fallbacks, a status table per provider (reach, status, privacy, masking, model, role, ok/failed since restart, last error), **Test reply** per provider and **Test the gateway** (a tiny prompt with no business data), and the recent audit log.

**Fallback.** If the active model is unavailable or returns an error, the next fallback answers; the reply carries `fallback: true`, the chat footer says “Answered by X — fallback, Y unavailable” and the panel shows “Fallback in use”. When every model fails the error names each one. The conversation lives in the page as plain turns, so switching models mid-conversation loses nothing — the next model receives the same history.

**Routing.** Specialised engines compute and the conversational model phrases: client portfolio, planning and market questions go to the RIA advisor (Financial Intelligence / Portfolio Analytics / Market Intelligence); numbers and attached files to RIA analysis (Business Intelligence / Document Processing); reports to the report builder; process questions with the SOPs and policy (BOSS Knowledge); everything else to the active model. Each answer shows where it was routed and which model wrote it. The Python engines never call a model, so changing the model changes no figure.

**Privacy and security.**
- Role and level checks (L1–L7, employee scope, module permissions) run in the page and on the server before any record is read; the gateway sees only what the user may see.
- **Masking** (per provider; on by default for public providers): PAN, Aadhaar, mobile numbers, e-mail addresses, IFSC codes and bank account numbers are replaced with placeholders on the server before the request leaves. Indian-grouped amounts are not touched.
- Public providers over https only (plain http only to this machine itself).
- **Keys encrypted at rest**: every connector's secrets in `connections.json` are sealed with AES-256-GCM. The key comes from `CRM_CONNECTIONS_KEY`, else `CRM_SESSION_SECRET`, else a 0600 `connections.key` file beside the store. An older plaintext file is sealed on first start. Keys never reach the browser.
- **Audit log** `ai-gateway-audit.log` (JSONL, 0600, beside the store; `CRM_AI_AUDIT_FILE` to move it): connector configuration changes (field names, never secret values), enable/disable, tests, privacy verifications (stamped by the server from the signed-in account), gateway changes and refusals, fallbacks, failed requests. Never a prompt, an answer or a record. Administrators read it on the card or at `GET /api/ai/gateway/audit`.

**Who.** Only administrators can connect providers, change active/fallback, test or read the audit (`/api/ai/gateway*`, `/api/connections*` are admin-only on the server). Partners and employees use the chat under their existing permissions.

**Tests.** `tests/suites/ai-gateway.js`: two stand-in models (private and public), the privacy gate, https rule, server-stamped verification, active + fallback, masking, every-model-fails, disabled-at-call-time, encryption on disk, the audit trail, the screen, the panel footer across a model switch, and a colleague's 403s while their chat still works.

## RIA AI / LEXI as a configuration-driven platform — Setup → AI Control Center

Routine AI changes are made in Setup, not in code (`ai-platform.js` on the server, `public/ai-center.js` in the page). Settings live in `ai-platform.json` (0600, beside the data), are validated before they apply, are kept as numbered versions that can be restored (Logs & History), are written to the AI gateway audit log, and are read at the moment of each request, so a change never interrupts a conversation.

| Screen | What an administrator manages |
|---|---|
| **AI Model Connections** | The gateway (active model, fallbacks), the built-in providers, **any number of added model connections** of a supported kind (Anthropic, Gemini, OpenAI-compatible API, own model server — `connections['aim-…']`, kind-based adapters, no code per provider), **models per task** (chat, writing, reports, explanations — tried before the gateway chain, which stays behind them), and each model's capabilities/notes. |
| **AI Engines** | Conversational, Financial, Portfolio, Market, Business, Document, Sentiment, Predictive, Internal Knowledge, Recommendation — on/off, dependencies enforced (Portfolio and Recommendation need Financial; Sentiment and Predictive need Business), and whether each may read the knowledge base. |
| **Query Routing** | The firm's own rules (keywords or a regular expression, optional "only with a client chosen", target engine, priority) checked before the built-in classifiers; each built-in classifier can be switched off; a "try a question" box. Routing decides where a question is answered, never what someone may see. |
| **Knowledge Base** | SOPs, policies, workflows, manuals, technical notes — typed, or uploaded as **PDF, Word (.docx), Excel, CSV, PowerPoint (.pptx), text, Markdown, HTML, RTF, OpenDocument, e-mail (.eml), JSON, XML** (read by RIA's Python readers, `ria/knowledge.py`; old .doc/.ppt and scanned images are refused with a reason). Each document has a category, tags, **who may read it** (administrators, employees, partner staff, partners L1–L7), **which engines may use it**, on/off, and versions (new text or a replacement file; any version can be made current again; originals downloadable). Indexed at once (BM25 over ~1,200-character passages, English and Hinglish); the passages a person may read are put in front of the question and the answer names the document ("Knowledge: SOP — …"). Without a chat model the passages themselves answer. The 71 built-in SOPs can be switched off one by one. Setup → AI Assistant also has **Upload SOP files**, which adds them here. |
| **Data Sources** | Which internal BOSS data the engines may read (always through each person's own permissions), live market prices in LEXI, the market-data refresh schedule, links to external sources and API connectors. |
| **AI Features & Access** | Chat, knowledge answers, advisory, portfolio, planning, recommendations, market research, product comparison, business analytics, sentiment, predictive, documents, reports, writing — on/off and for which groups (administrators always have a feature that is on; everyone else also needs "Use the RIA AI Assistant"). **Enforced on the server** in `/api/ai/chat`, the knowledge search and every RIA route (advisor answers are checked against the intent RIA detected). |
| **Prompt Management** | System prompt, answering rules, financial-advisor, business-consultant, internal-support, writing-style, report and explanation instructions, the language/tone layer, and **model-specific instructions** — draft → test against the live model → approve → activate; re-activating an earlier approved version is the rollback; "use the default" returns to the built-in text. |
| **Financial Configuration** | The policy's strategic allocation per risk profile and the valuation PE bands, validated (mix adds to 100, strategic equity inside its range, equity rising with risk, bands rising), used by LEXI's signals and the RIA advisor alike. The advisor's assumptions, rules and compliance settings (already versioned with a reason) open from here. |
| **API & Integrations** | Every connection in one list, with links to Connections, API Connectors and Webhooks — one framework: settings + encrypted credential, real test, enable/disable, status, audit. |
| **Usage Monitoring** | Requests, failures and fallbacks by day, model, feature and who asked (counts and sizes only, `ai-usage.json`). |
| **Logs & History** | Configuration versions with **Restore**, errors and refusals, the full AI audit trail. |

**What stays code, deliberately:** the financial calculations (deterministic Python, tested on their own), the suitability and compliance checks, and the permission rules (`access.js`). Configuration feeds them parameters; it cannot switch them off, and nothing generates or runs code. A provider with a new protocol, a new algorithm or a new data integration still needs development.

**Tests.** `tests/suites/ai-platform.js` (24 steps: every upload format and refusal, answers citing the document, Hinglish, versions/restore, no-model answers, an admins-only document never reaching a colleague, engine dependencies and server refusal, features by role, routing rules and built-in switches, prompt lifecycle and model-specific instructions, validated financial targets used by the page, an added model serving a task, history restore, usage, audit, every screen) and `ria/tests/test_knowledge.py`.

## CAMS and KFintech mailback reports → Dashboard AUM / SIP and the client book

Setup → Platform Import Mapping → Upload files has **MF · CAMS** and **MF · KFintech** rows. The registrars' reports go in exactly as they are mailed — KFintech's CSVs and CAMS's dBase (`.dbf`) files, up to 100 MB for CSV/DBF — and are recognised by their columns, not their file names (`maRtaLayout` in `public/multi-asset.js`; `.dbf` is read by `dbfSheets` in `index.html`).

| Report | What happens |
|---|---|
| **Folio-wise AUM / unit balance** (KFintech **MFSD203**, CAMS unit-balance/AUM report) | One holding per folio and scheme: units, NAV, value, ISIN, AMC and scheme code, ARN. A **zero balance closes the holding** (an earlier value for that folio and scheme stops counting). The value counts in **Live AUM**, split Equity/Debt/Hybrid/Others by scheme. |
| **SIP registrations** (KFintech **MFSD230**, CAMS **WBR49**) | One SIP per registration with amount, frequency (CAMS codes OM/OW/OQ… read), day, start/end, registration number. **STP and SWP lines are left out** (they are not SIPs). Ceased or ended SIPs are kept but not counted in **Live SIP**. KFintech's SIP file has no PAN, so it is matched to the client by **folio** first, then by name. |
| **Investor master** (folio + investor details, no amounts) | Fills in client records only. |
| **Transactions** (KFintech **MFSD201**, CAMS **WBR2**) | Recognised and **refused**, with the reason: transactions are not holdings, so adding them would count the same money twice. |

Every investor is matched to a BOSS client by **PAN**, then folio, then name (new clients are created when the box is ticked, named in normal case rather than the registrar's capitals). The client's PAN, e-mail, mobile, mailing street, city, PIN and **state** (from the file, or from the PIN where the file gives none — the firm's PIN list first, then postal circles that belong to one state only) are filled in where blank. A file put in the wrong column is filed as what it is (a SIP report under AUM is stored as SIP). The same file twice changes nothing; each new month's file is the next version per client, and Live AUM, Live SIP, the client count, the client's Portfolio tab, Portfolio Review, the AUM ledger and RIA's advisor read the result.

**The newest report is the position.** A registrar's AUM report is its whole book for a fund house on its date. A holding found only in an older report of the same registrar and fund house (the scheme code's AMC) stops counting once a newer report arrives. Only a report date written in the file decides which report is newer. A file without one (CAMS WBR9C) is compared by the day it was uploaded, so it never makes a dated report (WBR9) look old. WBR9 and WBR9C can both be uploaded: a folio in both is counted once, and a file whose folios all count through the other is marked **In use**, not **Earlier**. An upload re-checks every client of that registrar, not only those in the file, so a client fully redeemed or moved away drops out. Setup › Platform Import Mapping › Upload shows **Reconcile with the registrar**: for each registrar, the report date, what BOSS counts now (which should equal the newest file's own total of `RUPEE_BAL`), the holdings of older reports no longer counted (listed), the folios closed by a zero balance, and the dashboard figure, with **Bring the dashboard in line** when the dashboard was written before this rule. After each upload, the note gives the file's own total beside the value read.

Tested by `tests/suites/rta-import.js` with invented investors in the registrars' exact layouts (KFintech CSVs and CAMS `.dbf` tables built in the test).

## RIA AI — report templates (`public/report-templates.js`)

A report made once is a template. Ask for it again — "**Client Portfolio Report for Ramesh Kumar**", "**Branch Business Report for Varanasi branch last month**", "**same report for Priya**" — and RIA AI prepares it again from live BOSS records, for whoever the question names.

**Where templates come from**
- **Starters** that ship with BOSS: *Client Portfolio Report* (one client: details, figures, holdings with totals, allocation, SIPs, goals, insurance), *Branch Business Report*, *RM Performance Report*, and *Partner Business Report* (clients, AUM, SIP, leads, business in the period). Editing a starter saves your own copy under the same name.
- **An uploaded sample report**, from RIA menu › Statements & Reports › Upload a Sample Report as Template, in Excel, CSV, Word (.docx), PDF or text. RIA reads the sample's sections (each table and its title, and "Name: value" detail lines) and matches every column heading to a BOSS field. "Market Value" becomes Current Value and "Amount Invested" becomes Invested. You can correct any match in the editor. A column BOSS has no data for is kept, left blank, and named under the table. The report keeps the sample's own headings.
- **Any RIA answer**, using the **💾 Save as template** button under it. The question is kept, and the client, branch, RM or partner it named becomes `{subject}`. Asking the template for somebody else asks that question again with their name, so every RIA engine (lists, analyses, the advisor, the report builder) can be a template.

**Asking for one**
- By the template's name, or by any of its "other ways to ask" phrases, followed by the client, branch, RM or partner.
- A period can be added: "last month", "1 Oct to 30 Nov", "FY 2025-26". With none, the report covers all dates.
- When two clients answer to a name, RIA asks which. With no name at all, RIA asks for whom, and the name alone answers it.
- A name word that the client found does not carry means the client was not found. A report is never made for a near-miss person.
- "Same report for …" repeats the last template.

**The report** shows in the chat, with **📄 PDF**, **📊 Excel** (a summary sheet plus one sheet per table) and **📑 CSV** downloads, and **✎ Edit template**. Each report preparation is written to the audit trail.

**Access.** Every record is read through the same scope the screens use. A template an admin shares prepares, for an RM on Own scope, only that RM's records. A template is private unless shared; partners can read shared templates but not save them. PAN is masked.

**Which data RIA AI uses.** RIA menu › Statements & Reports › *Data RIA AI Uses* (or ask "which data does RIA AI use?") lists every source and field: client profile, holdings, SIPs, transactions, goals, insurance, clients, leads, business, meetings, reviews and tasks. A source the person has no permission for is marked.

**Any document as the format, straight from the chat.** Attach a sample report with 📎 (PDF, Word, text, Excel or CSV) and ask for it for somebody: "read this report and I want the exact report of client K Kavitha", "same format for Ramesh", "prepare this report for the Varanasi branch". RIA reads the sample's structure: its headings in order (any number of pages, without repeated page headers and footers), each heading's table columns, and its "Name: value" lines. Each heading is matched to what BOSS knows:
- personal details, family members (family clients plus the dependents in the financial plan), income, expenses, loans and liabilities
- assets (portfolio by class plus the plan's bank, small savings and property), net worth, cash flow (surplus, savings rate, emergency-fund months)
- insurance with cover held against cover needed (life: 10× income plus loans; health: ₹5 lakh per member)
- goals (recorded and from the plan), portfolio and SIPs, allocation against the risk profile's policy target (liquid and cash funds count as debt), and the risk profile
- recommendations drafted from the policy rules (for the advisor to review), a summary, assumptions and a disclaimer

The report keeps the sample's order and its own column headings ("Member Name", "Recommended %"), and covers the whole family when the sample is a family report. Every figure is calculated by BOSS, never by a model. Written paragraphs about the sample's own client, and that client's name, are never copied into somebody else's report; a part BOSS keeps no data for says so. The format is saved as a private template named from the file ("Family Financial Plan"), so next time "Family Financial Plan for <name>" is enough. A question about the file itself ("summarise this document") or an analysis of an attached data file is not taken as a format request. The file's full text can also be read back from the server (`GET /api/ria/datasets/:id/text`), so it works after a reload.

**Names.** A full name, initials included, wins: "k kavitha" is K Kavitha, never D S Kavitha as well. An initial in a question matches only an initial.

Stored in `reportTemplates` (loaded with the other stores). Tests: `tests/suites/ria-report-templates.js`, `tests/suites/ria-report-from-sample.js`.

## LEXI agents — Setup → AI Management (`lexi/`, `lexi-bridge.js`, `public/lexi-agents.js`)

LEXI answers a request with one of twelve agents: Portfolio Intelligence, Financial Advisor, Market Research, BOSS System, Business Intelligence, Document Intelligence, Communication, Workflow Automation, Compliance Review, Knowledge & Retrieval, Report Generation and Predictive Analytics. A built-in agent added in a later release joins a saved agent list unless an administrator removed it. A message addressed to an agent ("@reports …") goes to that agent. Every agent is configuration, not code. It has its tools in order (its playbook), the requests it answers (keywords and patterns), who may use it, a permission level, its models, instructions, knowledge categories and limits. An administrator adds, edits, switches off and restores agents in Setup.

**How a request runs**
1. **Understand.** The agent's routing rules pick it. With no match, a model may pick, if that is allowed and one is connected. "@business …" or "@lexi …" addresses an agent directly. The request's entities are read: client, family, period ("previous month", "FY 2025-26"…), date, branch/RM/partner.
2. **Plan.** The agent's tools, minus any that are switched off, closed to the person's role, or above the agent's level.
3. **Retrieve.** Node runs every BOSS tool **as the person who asked**: clients, families, holdings, business and team are read through `access.js` and RIA's scoped readers.
4. **Calculate.** The Python service (`lexi/analytics.py`) calculates deterministically: allocation against the policy target, drift, overlaps and concentration, financial health, the branch/RM/partner comparison with growth and outliers, recommendations, and the compliance review. The model never decides a figure. When a model is connected and allowed, it only words the answer from these facts.
5. **Validate.** Failed, refused and skipped steps, missing data, compliance findings and assumptions (e.g. "no period named, so last month was used") are shown with the answer.
6. **Approve.** A step at level 3 or above stops for approval before it runs.
7. **Record.** Every run, step, timing, error, approval and answer is kept.

**Permission levels.** L1 reads and answers. L2 analyses and reports. L3 prepares a task, change or recommendation. L4 executes an approved BOSS operation. L5 is sensitive. Who approves each level is set in **Agent Approvals**: the person who asked, their reporting manager, an advisor with *Approve Allocations*, or an administrator. L3+ always needs an approval and L5 an administrator's. A tool can be made stricter in **Agent Tools** but never set below what it does. Node executes an L3+ tool only with an approval **it issued itself**, for that run, that step and that tool, once. The orchestrator cannot approve anything.

**The examples**
- *"Analyze Ravi's complete family portfolio and suggest what changes are required."* Portfolio Intelligence returns: family value, invested amount, gain and XIRR; allocation against the risk profile's target; holdings, overlaps and concentration; financial health; draft recommendations; and the compliance review. Approving it needs an advisor. Once approved, BOSS raises a task for the client's RM to share the recommendations. A failed compliance review blocks approval. An unsuitable current portfolio counts as a failure only when no recommendation corrects it.
- *"Why is my team member Amit unable to access the Client Journey module?"* BOSS System reads Amit's account, status, permission grid and partner level. It explains which View permissions are missing and where an administrator grants them, then prepares an access request. The request is raised (Setup › Access Requests, administrators notified) only once approved. A person may ask about themselves and people who report to them.
- *"Compare the performance of all branches for the previous month."* Business Intelligence returns clients, new clients, AUM, monthly SIP, leads and business by branch (or RM or partner), ranked. It includes growth on the month before, charts, observations and unusual results. It uses only the records the person can see.
- *"Create a follow-up task for Ravi for tomorrow and assign it to the mapped RM."* Workflow Automation prepares the task for the client's RM and shows it for approval. The task is created only when approved, and its id is reported only after BOSS confirms the saved record.

**Who gets which agent.** Each agent lists the roles it is for: Administrators, Employees, Partner staff, Partner L1–L7. Portfolio Intelligence and Workflow Automation are not open to partner L1–L2, and Business Intelligence and Compliance Review are open only to employees and partner L5–L7. An agent not open to someone is neither offered to them nor run for them, even when asked for by name. A tool can be closed to roles in every agent at once.

**Setup → AI Management**
- **Agent Configuration**: the orchestrator switches (on, model routing, model wording, chat routing "auto" or "@mention only"), the agents table, the editor (tools in order, routing, roles, level, models tried first, instructions, knowledge, limits: time, retries, steps and runs per person per day, hand-over agent), and *Which agent would answer?*
- **Agent Tools**: on/off, level, approver and roles per tool, and which agents use it.
- **Agent Approvals**: the rules per level, and the queue of runs waiting for an approval the viewer may give, with Approve / Reject. Approvers are also notified in BOSS; the notification opens the run in the chat.
- **Agent Monitoring**: runs by status; per agent (runs, completed, errors, waiting, approvals, average time, model calls); per tool (calls, failures, average time); recent runs, each openable with its steps and history.

Agent settings are four sections of the AI configuration (`agents`, `agentTools`, `approvals`, `orchestrator`). The server validates them: tools must exist, patterns must compile, models must be connected, roles must be real, limits must be in range, and approval floors hold. Each change is versioned and audited, and can be restored from Setup › AI Control Center › Logs & History. The next request uses it.

**The service.** BOSS starts `python -m uvicorn lexi.app:app` on 127.0.0.1, on a free port, with a random key, using the same Python environment as RIA (`ria/requirements.txt` now includes fastapi and uvicorn; deploy installs them). Settings: `CRM_LEXI=off` switches it off; `CRM_LEXI_PYTHON` sets the interpreter (default `CRM_RIA_PYTHON`, then `ria/.venv`); `CRM_LEXI_DATA_DIR` sets where runs are kept (default `lexi-data/` next to the database, newest 5000 kept). Approvals and actions are written to `lexi-audit.log`.

Routes: `GET /api/lexi/status`, `POST /api/lexi/run`, `POST /api/lexi/runs/:id/approve`, `GET /api/lexi/runs` (own; `all=1` for administrators; `pending=1` for the approval queue), `GET /api/lexi/runs/:id`, `GET /api/lexi/metrics` (administrators).

Tests: `lexi/tests/test_lexi.py` (`python -m unittest lexi.tests.test_lexi`, the orchestrator and calculations without Node) and `tests/suites/lexi-agents.js` (end to end: Examples A–D, roles, partner L1, data permissions, approvals, configuration, the chat card, Setup screens and monitoring).


## RIA AI / LEXI — saved references, report history, Market Intelligence (`ria-references.js`, `public/ria-references.js`, `market-intel.js`, `public/market-intel.js`)

**Upload once, use again — saved references.** Documents attached in the chat (📎: PDF, Excel, CSV, Word, text) are kept by RIA with every version and, from this release on, the original file. "📚 Save as a reference" (under an upload, beside the attached files, or "save these as a reference called …") names them. A reference has:
- a client (and so the family), a category (set in Setup), a financial year, tags, a project and notes;
- who may use it: **only me**, **everyone who may see the client** (the default for a client's reference), **people I choose**, or **everybody** (administrators only). A reference about a client is never shown to someone who may not see that client, whatever its sharing says.

In any later conversation:
- "use Rahul Sharma's saved references …" (or the reference's name) puts the documents back with no upload.
- A question is then answered from their documents, naming the document, version and part. With a model connected it is a written answer from those passages; without one, the passages themselves.
- "… and generate the same portfolio analysis report" uses the report kept in the reference as the format, for its client, from today's records.
- Naming a client who has references offers them under the question.

RIA menu › Statements & Reports › *Saved References* searches and filters them, and opens each with its documents and versions. From there you can download each original, add documents, add a new version, remove one, edit, archive or delete, and see the history (created, changed, used, new version, archived). Archived references can be deleted automatically after the days set in Setup. Another person's upload inside a reference you may use is read by the server for you; their other uploads stay theirs.

Routes: `GET/POST /api/ria/refs`, `GET/PUT/DELETE /api/ria/refs/:id`, `GET /api/ria/refs/:id/text`, `GET /api/ria/refs/:id/docs/:did/versions/:vid/original`, `POST /api/ria/refs/search`, `GET /api/ria/refs-meta`. The store is `references.json` in the RIA data folder, and actions are logged in `ria-audit.log`. `ria-knowledge.js` is a different file: the firm's advisory house view.

**Report history, the same report updated, batches, any module.**
- Every prepared report is kept (`reportRuns`, scoped like the records it came from: whoever prepared it and their managers, and, for a client's report, those who may see the client). Each keeps the template and its version, the subject, every source read with its record count, the period, when it was read, fields not in BOSS, and checks: empty sections, and required sections with no data. The card's *How this was prepared* and the PDF show all of this.
- "The same report as last time, updated" (or *Prepare again* in Report History) rebuilds it from today's records in the same format. A "last month" period moves to the latest month. A comparison table shows each figure then, now, and the change.
- "<template> for all branches / every RM / the whole team / each department / all clients of partner X / all families" prepares one report per subject, each from that subject's own records only (up to 100 at once), downloadable as one PDF or an Excel summary. A template made for one kind of subject is refused for another, except that a per-person template also works for a department.
- New sources: attendance, leave, training (Skill Development), calls, queries, partners and team members. Departments are a new kind of subject.
- Templates gain versions (each saved change; an earlier one can be put back), duplicate, archive (hidden from the chat), category and tags, *company standard* (administrators: everyone may use it), *a family report*, and *required* sections. The manager's *Report history* tab lists every kept report.

**Market Intelligence (Insights › Market Intelligence).**
- *The board:* Indian indices, global markets, gold, commodities, currency and yields from the configured price feed (`CRM_MARKET_URL`; Yahoo Finance's public endpoints by default), plus AMFI NAVs. Every figure carries its source and time and is labelled **live** (market open, under 2 minutes old), **delayed** (older) or **last price** (market shut). Nothing is simulated. A symbol the feed has no price for says so, and the source panel shows how the feed and AMFI are answering. The board refreshes itself in place at the interval set in Setup.
- *Brief and news:* "Today in brief" is written from the figures. An optional ✨ AI note is worded by the model from the same figures only. News headlines come with a word-based tone.
- *Watchlists and alerts:* watchlists can hold stocks, indices, ETFs and mutual funds (by AMFI NAV). Alerts (price at or above / at or below, day's move ≥ %) arrive as BOSS notifications, once a day per alert, checked at the interval set in Setup.
- *Rates and inflation:* the feed does not carry the repo rate, G-sec or CPI, so administrators enter them in Setup with their date and source, and they are shown as entered.
- *Research*, on the page or in the chat ("is HDFC Bank a good long-term investment?", "TCS or Infosys — which looks better?"):
  - performance and risk against the NIFTY 50: returns, 5-year annual return, volatility, worst fall, beta, relative strength, Sharpe, RSI;
  - each price signal +1 / 0 / −1, and an overall **Positive / Neutral / Negative** with a confidence;
  - scenario ranges (10th / 50th / 90th percentile) for 1, 3, 6 and 12 months with the chance of a gain and of losing 10%+, from a seeded block bootstrap of the stock's own daily moves (the same inputs give the same ranges);
  - key risks, method, limitations, related listings and headlines, and the disclosure (general research, not personal advice: a client recommendation needs suitability, disclosures and an advisor's approval).

  When the feed has no fundamentals, the research says so.
- *Forecast tracking:* each forecast is logged and checked on its dates against the actual price. *How past forecasts did* shows how often outcomes landed inside the range (about 80% should) and whether the direction was right, and suggests a band factor, which an administrator may apply in Setup.

Routes: `GET /api/market/dashboard`, `/sources`, `/news`, `/research`, `/predictions`; `POST /api/market/summary/ai`; `GET/POST /api/market/watchlist`, `DELETE /api/market/watchlist/:id`, `PUT /api/market/watchlist/:id/alerts`. Watchlists and the forecast log are in `market/` beside the database.

**Setup › AI Management › Knowledge, Market & Predictions** covers:
- the price source and its health, with a note for the vendor or licence;
- the board's symbols, the refresh interval and the alert interval;
- rates entered by hand;
- forecast paths, the band factor (with the suggestion from the track record), horizons and the risk-free rate;
- reference categories, retention of archived references, and the documents-per-reference limit.

Each is a versioned section of the AI configuration (`marketBoard`, `predict`, `refs`). Real-time NSE/BSE prices need a licensed vendor; `marketGet` / `marketQuote` in `server.js` are where one replaces the public feed.

**LEXI's new agents** use these:
- *Knowledge & Retrieval* searches the references you may use and answers with the documents named.
- *Report Generation* finds the template or last report and who it is for, then offers **Prepare it**.
- *Predictive Analytics* runs the research and logs the forecast.

Tests: `tests/suites/ria-references.js`, `ria-report-history.js`, `ria-report-from-sample.js`, `market-intel.js`, `lexi-agents.js`, `lexi/tests/test_lexi.py`.


## Skill Development — course videos kept in OneDrive (`skill-center-server.js`, `public/skill-center.js`)

A video lesson can play a video that **stays in OneDrive**: nothing is uploaded and nothing is stored on the BOSS server.

**Setting it up (once).**
1. In Entra ID, give the existing BOSS app registration (the one behind **Setup → Connections → Microsoft 365**) the **Files.Read.All** application permission, with admin consent.
2. On that connection, fill in **OneDrive for course videos**: the user whose OneDrive holds the videos. Left blank, it is the mailbox.
3. Fill in **Folder of course videos**, for example `BOSS/Course Videos`. Left blank, it is the whole OneDrive.

**Adding a video.** In the course builder, a video lesson has **☁ Pick from OneDrive**. It browses that folder and its sub-folders, showing only folders and video files (MP4, M4V, WEBM, OGG, MOV), and **Use this video** attaches the file. Its length is read from the stream. "Pick another" and "Remove" work as for an uploaded video, and a thumbnail can still be uploaded.

**Playing it.** The lesson plays in the page's own player from `/api/sdc/od/<item>`. BOSS streams the file from OneDrive with byte ranges, so seeking works.
- Only someone who may see a course using the file can play it; a file no saved course uses yet is for course managers only.
- Only course managers may browse, and nothing outside the course-video folder can be browsed or played.
- OneDrive's own download address stays on the server and never reaches the browser. When that address expires, BOSS fetches a fresh one.
- The video travels through the BOSS server while it plays, so it uses server bandwidth but no storage.

Tests: `tests/suites/skill-onedrive.js`, with a mock Microsoft sign-in, Graph API and file host on `PORT+323` (`CRM_MS_LOGIN_URL`, `CRM_MS_GRAPH_URL`).
