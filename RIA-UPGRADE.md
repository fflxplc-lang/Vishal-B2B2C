# RIA AI upgrade — finowise_boss (boss.finowise.com)

This tree is **FINOWISE_BOSS `main` at 7b9bafe** with the new RIA AI from the
TEST copy (test-finolifex-crm) brought in on top: 68 commits (24-11-2026 →
11-12-2026), each cherry-picked with its original message and a
`(cherry picked from commit …)` line, plus one deploy-script commit.
Nothing outside RIA AI was taken: Chat, Calls, Incentive, DWT/DJT/DST,
Users & Access, Sign-in and Client access stay exactly as FINOWISE_BOSS has
them.

Nothing has been pushed to GitHub. To ship it, commit this tree to `main`
(or `git am`/cherry-pick the same commits), push, then deploy as CLAUDE.md
says.

## Update 12-12-2026: every report as PDF, Excel, Word or PPT

**Why "the PDF does not show" on boss.finowise.com.** The PDF design code is
exactly the same as TEST's: `pdfRender` is byte-identical. The PDF buttons
belong to the engine's reports: Financial Plan, Analysis and Book report. On
the live server the **RIA engine is not installed**, so a question like
"financial planning of <client>" was quietly answered by the SOP / client
summary route, and that route has no PDF. Fix on the server (step 2 below,
once):

```bash
sudo bash /home/finowise-b2c/app/deploy/ria-engine/install-ria-engine.sh finowise-b2c 8767
```

Then re-run `install-autodeploy.sh` once. Generic report questions ("kyc
pending clients list", "sip report") also need an AI connector switched on in
Setup → Connections.

**What changed in the page**

- Every RIA AI report answer carries a **⬇ Download** bar with four buttons:
  📄 PDF · 📊 Excel · 📝 Word · 📽 PPT. This covers the profile, Executive
  Diagnostic, Value Matrix, Financial Plan, Analysis, Book report, Market
  pulse, birthdays and any long or tabled answer. A menu, a pick-list or a
  one-line answer gets no bar.
- **PDF** is the report's own designed PDF, unchanged.
- **Word and PPT** are built from that same PDF's content:
  - headings, tables, notes, bullets;
  - charts as native PowerPoint doughnut and bar charts with a values table;
  - long tables carried over to "(cont.)" slides.
- **Excel** is the report's own workbook where it has one (Diagnostics,
  report tables). Otherwise it is a Summary sheet plus one sheet per table.
- The book report and the market pulse now have a PDF. Their markdown tables
  print as tables.
- When the engine is off and someone asks for a client's plan or the book
  report, a note under the answer says the engine is not running and how to
  start it. Before this, the plain answer passed for the report. The same
  note appears for a portfolio analysis, but only when no report came by
  another route. The note has a button for the client's **Review report**
  (Diagnostics with its Executive PDF), which works without the engine.
- No new dependency. The files are built in the browser (zip + XML), and
  nothing is sent anywhere.

Tests: `tests/suites/ria-export-formats.js` covers:
- every block kind;
- the nine reports in all four formats, each package parsed;
- the financial plan;
- the engine-off note.

Set `RIA_EXPORT_DUMP=<dir>` to keep the generated files and open them by hand.

## What the new RIA AI adds

- **Python engine** (`ria_engine/`, standard library only, no pip): client
  portfolio analysis, model portfolio, rebalance, book report, the family's
  14-section Financial Plan, stock / fund research (Trendlyne sheet, quartile
  sheet, live quotes, mfapi.in NAV history), market pulse with FII/DII, and macro
  (RBI / NSE). Node calls it on `127.0.0.1:RIA_ENGINE_PORT` through
  `/api/ria/engine/*`, sending only the signed-in person's own clients
  (`riaEngineScope`).
- **Value Matrix** report and PDF, peer quartiles for 1Y/3Y/5Y, NAV
  backtest and key ratios (`vm-perf.js`).
- **Demat statement analysis**: stock rating matrix and cleanup roadmap.
- **SOP guides**: `sop-registry.json` plus `/api/sops/*`. The PDFs stay out of git.
- Upload review and research, report cards, dashboard-card Q&A, module
  "what is" answers, a glossary of short forms, role-wise routing fixes,
  client PII masked before any AI provider.
- **Birthdays**: one day means one day, and "no birthday" gets a friendly
  message instead of an empty table.
- **Attendance and punch history** through chat: today, yesterday, a date or
  a range; self, team, branch or a named person (HR only).
- **"How many KYC pending in CMS"** gives the same number the CMS page shows.

## Conflicts resolved

- FINOWISE_BOSS's speed helpers are kept: `recById(...)` and `recsBy(...)`
  where TEST used `.find` / `.filter`.
- FINOWISE_BOSS's `data-c` tile attribute and its CSS blocks are kept.
- The page-title map moved into `pageTitlesMap()`, as TEST did, and keeps
  FINOWISE_BOSS's own titles (Skills, Learning Analytics, Upskill, HR pages).
- `server.js` keeps FINOWISE_BOSS access, zlib and brotli, and adds the RIA routes.
- `tests/run.sh` keeps the MS Graph mock env and adds `RIA_ENGINE_PORT`.

## Server steps (once)

1. Deploy the code as usual (`main` → `deploy`).
2. Install the engine on its own port. 8765 is the TEST copy's port if it
   shares the VPS:
   ```bash
   sudo bash /home/finowise-b2c/app/deploy/ria-engine/install-ria-engine.sh finowise-b2c 8767
   ```
   This appends `RIA_ENGINE_PORT` and a fresh `RIA_ENGINE_TOKEN` to
   `/home/finowise-b2c/app.env` (never commit them), installs
   `ria-engine-finowise-b2c.service`, and restarts BOSS.
3. Re-run `install-autodeploy.sh` once, so the server's copy of
   `autodeploy.sh` also restarts the engine on every deploy (commit 35502fd).
4. Optional:
   - SOP PDFs go in `CRM_SOP_DIR`, or in `/home/finowise-b2c/data/sops-pdf`
     (`scripts/sops-build.js`; see SOP-GUIDES.md).
   - Upload the Trendlyne sheet in Setup → RIA AI. It is stored beside
     data.json, never in git.

If the engine is not installed, RIA AI still works. Engine questions fall back
to the old answers.

New optional env vars: `RIA_ENGINE_PORT`, `RIA_ENGINE_TOKEN`,
`RIA_ENGINE_URL`, `CRM_SOP_DIR`, `CRM_VM_Q_BUDGET_MS`. The `CRM_MFAPI_URL`,
`CRM_NSE_*` and `CRM_RBI_URL` vars are for tests only.

Outbound hosts the server now reads: api.mfapi.in,
www.nseindia.com, www.rbi.org.in, plus AMFI and Yahoo Finance, which were already used. Only scheme
names, ISINs, symbols and weights are sent, never client PII.

## Data safety

- No new record store holds client rows outside `data.json`'s existing
  stores. The engine's own SQLite file (`ria-engine.sqlite`) lives beside
  data.json and is gitignored.
- `access.js` is unchanged. Engine routes send only `aumScopeFor` clients, and
  staff rows go as name and branch only.

## Commits brought in (TEST hash → subject)

- cdf38eb RIA AI: the conversation's client for follow-ups; one client's portfolio; branch scope
- a5e1e30 RIA AI: a general advice question is not a follow-up to the last client
- 5f12925 fix(ria-ui): hold the RIA AI welcome cards to their 2-column design
- 90c24d4 feat(ria-ui): bento welcome — icon badges, status badge, client pill, drill-down panel
- 75fcc14 RIA AI: the firm's 10-year quartile matrix — Hold / Switch / De-risk per scheme
- 5a49a9c RIA AI: verdicts from the firm's quartile ranking sheet, not a typed matrix
- 2575864 RIA AI: a scheme action's reason without the scheme's name repeated
- 6af2c6c RIA AI: the real schemes on Detailed Portfolio, not platform sleeves; "iska" remembered; switch questi
- e3223ba tests: ria-real-schemes reads the RIA Insight lines from riaIntel where the page has no review-page bo
- 5ad2b03 RIA AI: Hold / Reduce / Switch / Review only; research an uploaded statement and hand back clean files
- 5f3a11d RIA AI: 📎 stages the file with the prompt; tables drawn as tables; an executive research view
- 3661bd3 RIA AI drawer: a clear Attach button, one rounded composer, header orb, card-like answers
- 6683390 RIA AI: "Active client" only for a client genuinely open or asked about — not on the CMS list, not a
- 2d3fb59 RIA AI header: the "You are on" pill gets a class of its own, so the welcome's Active client card is n
- a1732b9 RIA AI: a page RIA AI opens itself is drawn once, with its answer (no extra redraw from navigate while
- 972922e RIA AI diagnostics: pillar tiers, micro-tail clutter, ±5% drift, tax; a 3-tab research workbook and a
- 2159e6d RIA AI SOP guides: the firm's steps in chat, and the deck in a read-only viewer
- 43ee5c6 SOP guides: bulk PDF upload for admins; build script reads .pptm/.pdf and flattens pages
- 6c61c70 SOP guides test: every guide in the registry, bulk upload step
- 6352768 SOP guides: 103 decks in the registry, ranked matching with alternatives, scrolling list
- 573eb07 SOP guides: withhold every slide the page-by-page check found client details on
- 291a2bd SOP guides: never take a portfolio question or an onboarding paste for an SOP
- 72a676f SOP guides: only the matched guide in chat, its deck scrolling read-only below the steps; uploads move
- 08def47 SOP registry route: send requires / excludes and the expected page count
- 391e37c SOP answers: say the SOP file is right below the steps; re-read the list before answering without one
- 51bfebc RIA AI Python engine (phase 1): its own analysis, model portfolios, rebalancing, book report and datab
- 0f1215e install-ria-engine.sh: restart the BOSS service reliably
- ff8af35 RIA AI Executive Portfolio Diagnostic: the firm's Portfolio Review
- 6abf8a2 RIA AI: a built report stays with the answer that built it
- ca3c8ba RIA AI engine: the family Investment Analysis & Financial Plan (14 sections)
- b0dfcfb RIA AI: demat statement analysis — stock rating matrix and cleanup roadmap
- 7da7737 RIA AI research, phase 1: stock deep-dive, comparison, screeners, client impact
- 8100d3a RIA AI research, phases 2 and 3: market pulse and mutual fund research
- 91b0a92 RIA AI chat box: the staged-file hint says "full review", not "full research"
- 6f4fb99 RIA AI reports read top to bottom: one order in chat and PDF, cleaner page breaks
- 25a92d7 Family Financial Plan: the full advisory depth of the firm's 14-section standard
- 3671587 Financial plan: one investor filed twice is one member; no crash without a child goal
- 1ea351b Financial plan: never build a family from partial name matches — ask which client
- d54caca Client picking for plans and analysis: middle names match, several people → ask first
- 5a568d9 Research routing: stock questions go to research first; indicators are never tickers; no stray client
- 5222c24 MF research: the full quartile record, in the sheet's own words
- adeddd9 Stock deep-dive: Technical & Intraday Trade Setup in advisor chat
- 8689115 RIA AI: market valuation, macro & asset-allocation insights
- 0410c6f RIA AI: read "kaisa hain", "kesa hai", "kaise hain" as a stock question
- d90c1b2 RIA AI: answer Dashboard card questions from the cards; say what DST is
- ef063c2 RIA AI: one word of a client's name no longer turns a Dashboard question away
- a98bb18 RIA AI: a client's Value Matrix report, from BOSS holdings and a monthly workbook
- f2832b0 Value Matrix: RIA AI fills what BOSS can source itself
- 7f962bc Macro: RIA AI fills Then & Now figures it can read itself
- aff5519 RIA AI answers module counts from each module's own cards
- 80c3343 RIA module cards: "DWT dikhao" still opens the page
- f00a632 Value Matrix: say so when a client has platform totals only
- 3644a16 Setup: download the macro and Value Matrix workbooks pre-filled with live data
- 8618506 Value Matrix: portfolio back-test and 3-year key ratios from NAV history
- e61f365 Value Matrix: read mutual funds only; say what stocks / PMS were left out
- bc4a7cf RIA chat: render ## headings and _italic_ lines
- b45b614 Import: read NJ's transaction-wise Scheme Wise Valuation Report
- 8f589d8 Value Matrix: name folio-number holdings by their ISIN
- 16cb54e Value Matrix PDF: the cover carries the report's name alone
- d10bbfe Value Matrix: 1Y / 3Y / 5Y quartiles worked out within the SEBI category
- 5bc1cea RIA AI: a fund's full name is fund research, not the book's growth projection
- 695c887 RIA AI: "What is CMS / RMS, and its uses" explains the module, not the client on screen
- 8d06531 RIA AI QA by role: client PII masked before the AI provider, and nine wrong routes fixed
- 51dcbfd RIA AI: "what is insights / analytics" explains the menu section or page
- 387824e RIA AI birthdays: one day is one day; no birthday says so
- 777633a RIA AI: a short form comes with its long form
- b18efc0 RIA AI answers attendance and punch history, today, yesterday or by date
- 8ab911a RIA AI: "how many KYC pending in CMS" says the CMS page's own number

The FINOWISE_BOSS hashes differ. Each commit names its TEST source in the
`cherry picked from` line.

## Left out (not RIA AI)

Sign-in for unlinked logins (ee39e8a, 9bc0ca6), Chat (bc33f6a, bb31ae0,
e20b834), Calls (202baf4, f166581), DWT/DJT/DST re-imports (80c5f08,
70271f3), Incentive (f836588, 31ce977, 152259c, a508b62, 7eab8b4, ff3f127,
8369544, c8ae643), Users & Access (68a39f7, d4b1261), DBT (fb2cb60, a6dc675),
Client access mapping (d43fb47), CMS Lead Details (e01f6d6), import column
names (5f5e67f), Platform Import autofill (ca474a8), and the TEST↔FINOWISE_BOSS
sync and merge commits (1f17873, 1408878, bc082aa, 5cf4926).

## Test results

- `node --check server.js`, and every JS file and the page's inline script: OK.
- `npm ci`: OK. No new dependencies (package.json is unchanged).
- Python engine: `python3 -m pytest ria_engine/tests`: 115 passed.
- Browser suites (`tests/parallel.sh`, all 348): this run was still going
  when the zip was made. Its results come with the next copy.
