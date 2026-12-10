# RIA AI — complete test plan (10-12-2026)

This plan tests all of RIA AI on a **test copy of BOSS** filled with a synthetic book. Everything in that book is invented. Each name starts with `QA ` and each id with `QA-`, so the data cannot be mistaken for a real client, and one command takes it all out again.

Contents:

- the data: `scripts/ria-test-data.js`
- the upload files: the same script with `--files`
- the expected figures: the same script with `--expected`
- the tracker spreadsheet: the same script with `--tracker`
- an automated check that the data loads and gives these figures: `tests/suites/ria-test-pack.js`

---

## 1. Before you start

1. **Use a test instance, not the live one.**
   - The script refuses a host that looks like the live BOSS unless you pass `--allow-live`.
   - Do not copy production `data.json` into the test instance (TEST-SUBDOMAIN.md suggests this). That would put real client data next to the test data, and the figures below would no longer hold.
   - Start the test instance on an empty store. The simplest way is a separate folder on the server with its own `CRM_DB_FILE`, `CRM_USERS_DB` and `CRM_CONNECTIONS_FILE`, and a different `PORT`.

2. **Python engines.** RIA analysis, the advisor and LEXI need the virtual environment that `setup.sh` creates (`$HOME/ria-venv`, set in `CRM_RIA_PYTHON`). Locally:

   ```bash
   python3 -m venv ria/.venv && ria/.venv/bin/pip install -r ria/requirements.txt
   ```

3. **Internet** for AMFI NAV, NAV history and prices (advisor, Market Intelligence). Without it, advisor answers say the market data is stale.

4. **AI model (optional).**
   - Test twice: first with no model connected, then with one. Add the model in Setup › Integrations & API › Connections › AI Model Connections: Add, Test, then tick privacy verification.
   - The **Model** column in §5 says which cases need a model.

5. **An administrator sign-in** on the test instance, for the script and for the admin cases.

## 2. Load the test book

```bash
node scripts/ria-test-data.js --url https://YOUR-TEST-HOST --email admin@your-firm.in
```

- The script asks for the password, or reads it from `RIA_TEST_PASSWORD`.
- It shows how many other clients the instance holds and waits for you to type `yes`.
- It adds **123 records**: 3 team members, 12 clients, 5 leads, 28 holdings, 10 SIPs, 9 goals, 6 policies, 8 transactions, 34 business entries and 8 feedback entries.
- It then prints the expected figures.
- Running it again updates the same records and never duplicates them.
- Dates are worked out from the day you run it, so "birthday this month" and "goal in 6 years" stay true. **Reload the book on the day you test.**

Then:

1. **Make the sign-ins.** In Setup › Users & Access, create sign-ins for **QA Meera Rao**, **QA Arjun Sethi** and **QA Kavita Approver** (the team records already exist).
   - Meera and Arjun are Relationship Managers who see only their own clients.
   - Kavita sees everyone and has *Approve allocations*.
   - All three have *Use the RIA AI Assistant*.
2. **Make the upload files:**

   ```bash
   node scripts/ria-test-data.js --files ./ria-test-files
   ```

   | File | Used in |
   |---|---|
   | `01-clients-bulk-import.xlsx` | Setup › Bulk Import (module Clients). Row 4 is wrong on purpose. |
   | `02-mf-holdings-upload.xlsx` | Platform AUM upload (Finowise, generic MF holdings) |
   | `03-sip-upload.xlsx` | Platform SIP upload (generic SIP) |
   | `04-knowledge-sop-high-value-redemption.md` | AI Control Center › Knowledge Base |
   | `05-reference-kapoor-family-plan.txt` | Saved references (chat 📎) |
   | `06-sample-report-format.csv` | Report from a sample |
   | `07-onboarding-paste-texts.txt` | New client from pasted text |

3. **Make the tracker:**

   ```bash
   node scripts/ria-test-data.js --tracker ./RIA-AI-test-tracker.xlsx
   ```

   This writes the cases in §5 into a spreadsheet with Result and Notes columns.

## 3. The test book

| Family / client | Branch · RM | What it is there to test |
|---|---|---|
| **QA Rohan Kapoor** (head, 42, Moderate), **QA Neha Kapoor** (spouse, Aggressive), **QA Aarav Kapoor** (son, 12) | Varanasi · Meera | The full picture: financial plan (income, expenses, home loan, child), 3 goals, term ₹1 Cr and a ₹10 L floater, SIPs (one Ceased). Quant Multi Asset (the firm does not recommend it), Axis Bluechip alongside ICICI Large Cap (overlap), and one NJ snapshot by asset class. Rohan and Neha have birthdays this month. |
| **QA Suresh Iyer** (64, retired, Conservative), **QA Lakshmi Iyer** | Mumbai · Arjun | Suitability: a small-cap fund in a Conservative retiree's book, plus UTI Low Duration and Axis Short Term (not recommended). No SIPs. Mandate pending. Health cover only. |
| **QA Imran Shaikh** (29, Aggressive), **QA Sana Shaikh** | Pune · Arjun | Small corpus with large SIPs, no insurance, no nominee, KYC only Registered. Sana has no PAN and no email (data-quality cases). |
| **QA Priya Nair** (doctor) | Delhi · Meera | Everything in one fund (concentration). Risk profile 30 months old (expired; valid for 24). Life cover ₹50 L on ₹60 L income. |
| **QA Gupta Family HUF** | Varanasi · Meera | PAN with **H** as the 4th letter, so the tax status is HUF. Hybrid and multi-asset funds. |
| **QA Vikram Malhotra** (NRI, 52), **QA Ananya Malhotra** (daughter) | Mumbai · Arjun | Largest book (over ₹1 Cr). KYC On Hold. Retirement at 58, wedding goal in 3 years. One holding carries units, so it is valued at the live AMFI NAV. |
| **QA Kiran Joshi** | Varanasi · Meera | No platform report: AUM comes from the BOSS ledger (₹2 L completed; a pending and a rejected line do not count). Dormant. Birthday this month. |

Also in the book:

- **Leads:** QA Rohan (converted to Rohan Kapoor, FQ score 72), plus Deepak, Farah, Gaurav and Hema (open).
- **Business:** 6 months for both RMs. Meera grows every month. Arjun dips in months 3–4 and has one **₹45 lakh** spike two months ago.
- **Feedback:** 8 entries, two of them unhappy (Suresh Iyer and Vikram Malhotra).

## 4. Expected figures

These assume the test book is the only data on the instance. Reprint them any time with `node scripts/ria-test-data.js --expected`.

**Totals:**

| Figure | Value |
|---|---|
| Book total (Live AUM) | **₹2,78,70,000** |
| Monthly SIP (active registrations) | **₹1,40,000** |
| QA Meera Rao | 6 clients, **₹86,00,000** |
| QA Arjun Sethi | 6 clients, **₹1,92,70,000** |

**Families:**

| Family | Current | Invested | Active SIP / month |
|---|---|---|---|
| Kapoor | ₹36,00,000 | ₹28,10,000 | ₹35,000 |
| Iyer | ₹64,00,000 | ₹54,55,000 | — |
| Shaikh | ₹2,70,000 | ₹2,35,000 | ₹20,000 |
| Priya Nair | ₹25,00,000 | ₹14,00,000 | ₹25,000 |
| Gupta HUF | ₹23,00,000 | ₹18,00,000 | — |
| Malhotra | ₹1,26,00,000 | ₹93,00,000 | ₹60,000 |
| Kiran Joshi | ₹2,00,000 (ledger) | — | — |

**Lists:**

| List | Clients |
|---|---|
| KYC not validated | Aarav Kapoor (Not Registered), Imran Shaikh (Registered), Sana Shaikh (Not Registered), Vikram Malhotra (On Hold) |
| No active SIP | Aarav, Suresh Iyer, Lakshmi Iyer, Sana, Gupta HUF, Kiran Joshi |
| ₹20 lakh or more | Rohan Kapoor ₹28.5 L, Suresh Iyer ₹54 L, Priya Nair ₹25 L, Gupta HUF ₹23 L, Vikram Malhotra ₹1.23 Cr |
| Birthday this month | Rohan Kapoor, Neha Kapoor, Kiran Joshi |
| Missing data | No email: Aarav, Lakshmi, Sana. No PAN: Aarav, Sana. |

When the advisor values holdings at the live NAV, Vikram's ICICI Large Cap moves with the market. Every other figure stays exactly as written.

## 5. Test cases

- **Login as:** **Admin** is your administrator. **Meera**, **Arjun** and **Kavita** are the QA sign-ins.
- **Model:** "no" means the case must pass with no AI model connected. "yes" means it needs one.
- Type each prompt into RIA AI (✦ Ask AI) exactly as written.

### A. Access and scope

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| A01 | Access | Meera | Look at the top bar | "✦ Ask AI" is shown | no |
| A02 | Access | Admin | Setup › Users & Access: switch off *Use the RIA AI Assistant* for Meera; Meera reloads | The button disappears. A direct call to /api/ria/advise gives "RIA is not enabled for your account". Switch the flag back on afterwards. | no |
| A03 | Scope | Meera | ⋯ › 👤 Choose a client, type "QA" | Only Rohan, Neha, Aarav, Priya, Gupta HUF and Kiran Joshi are listed | no |
| A04 | Scope | Meera | `Analyse the portfolio of QA Vikram Malhotra` | Refused or not found (Arjun's client). No figures shown. | no |
| A05 | Scope | Arjun | `What is the total AUM?` | "AUM in your scope" **₹1,92,70,000** | no |
| A06 | Scope | Meera | `What is the total AUM?` | "AUM in your scope" **₹86,00,000** | no |
| A07 | Scope | Kavita | `Analyse the portfolio of QA Vikram Malhotra` | Allowed (all-scope approver) | no |
| A08 | Features | Admin | AI Control Center › Features & Access: switch *advisory* off for employees; Meera asks `Analyze the entire family investment portfolio` with Rohan chosen | Refused with the reason shown. Switch it back on afterwards. | no |

### B. Guided desk, lookups and onboarding

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| B01 | Desk | Meera | `hi` | Greeting with Meera's first name and the six tiles | no |
| B02 | Desk | Meera | ⭐ Most Asked › KYC status › Investor Name › `QA Rohan` | Rohan: KYC Validated, with the next step | no |
| B03 | Desk | Arjun | Check Status › KYC › Investor Name › `QA Vikram` | KYC **On Hold**, with the on-hold next step | no |
| B04 | Desk | Meera | `QAKPR0101A` (a bare PAN) | Resolves straight to QA Rohan Kapoor | no |
| B05 | Desk | Meera | `9000000108` (a bare mobile) | Resolves to QA Priya Nair | no |
| B06 | Desk | Meera | Check Status › SIP status › Investor Name › `QA Rohan Kapoor` | 3 SIPs: Parag Parikh ₹15,000 and HSBC Midcap ₹10,000 Active; Axis Bluechip ₹5,000 Ceased | no |
| B07 | Desk | Meera | Check Status › Holdings & Valuation › `QA Rohan Kapoor` | 5 schemes plus the NJ snapshot; current **₹28,50,000** | no |
| B08 | Desk | Meera | Check Status › Txn status › `QA Kiran Joshi` | 3 lines: ₹2,00,000 Completed, ₹1,50,000 In Progress, ₹90,000 Rejected | no |
| B09 | Desk | Meera | `QA Kapoor` | A numbered pick list (three Kapoors) | no |
| B10 | Desk | Meera | `QA Rohan Kapoor ka DOB kya hai` | Rohan's date of birth and age (42) | no |
| B11 | Desk | Meera | Help & Support › Escalation Matrix | The L1/L2/L3 matrix | no |
| B12 | Onboarding | Meera | Paste the GOOD text from 07-onboarding-paste-texts.txt | Draft card with every field. Bank inferred from the IFSC. **💾 Direct Save** saves and shows "✅ Saved to CMS: QA Manoj Tiwari". | no |
| B13 | Onboarding | Meera | Paste the GOOD text again | "already saved as …"; no second client | no |
| B14 | Onboarding | Meera | Paste the DUPLICATE text | Warns that the PAN belongs to QA Rohan Kapoor; Direct Save refused; "↗ Open" offered | no |
| B15 | Onboarding | Meera | Paste the BAD VALUES text | Lists mobile, PAN, email and branch problems; Aadhaar masked as XXXX XXXX 9012; nothing saved | no |

### C. Book questions: filters, lists, AUM, charts

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| C01 | AUM | Admin | `What is the total firm AUM?` | **₹2,78,70,000** with Scope, Source, Data date and Notes. The notes say Kiran Joshi is counted from the ledger and some clients have no AUM. No model call. | no |
| C02 | AUM | Admin | Dashboard › Live AUM card | The same ₹2,78,70,000 | no |
| C03 | Filter | Admin | `give me all clients who are invest more than equal to 20 Lakh` | 5 clients: Rohan, Suresh, Priya, Gupta HUF, Vikram | no |
| C04 | Filter | Admin | `I want that clients who have not SIP?` | Aarav, Suresh, Lakshmi, Sana, Gupta HUF, Kiran (6) | no |
| C05 | Filter | Admin | `KYC pending clients` | Aarav, Imran, Sana, Vikram | no |
| C06 | Filter | Admin | `clients whose birthday is this month` | Rohan, Neha, Kiran | no |
| C07 | Filter | Admin | `Show me all clients whose email is not added` | Aarav, Lakshmi, Sana | no |
| C08 | Filter | Admin | `jiska PAN add nhi hai usko filter krke list do` | Aarav, Sana | no |
| C09 | Filter | Admin | `HUF clients` | QA Gupta Family HUF (from the 4th PAN letter) | no |
| C10 | Filter | Admin | `Conservative risk profile clients` | Suresh, Lakshmi, Kiran | no |
| C11 | Filter | Admin | `Mumbai branch ke clients date wise dikhao` | Suresh, Lakshmi, Vikram, Ananya | no |
| C12 | Filter | Admin | `clients with no nominee` | Aarav, Lakshmi, Imran, Sana, Gupta HUF, Ananya | no |
| C13 | Download | Admin | On C03: 📄 PDF, 📊 Excel, 📑 CSV | Each file opens with the same 5 rows | no |
| C14 | Count | Admin | `how many kycs are pending` | 4, with the status breakdown | yes |
| C15 | Chart | Admin | `give me graphical representation of our clients` | Dashboard with KPIs, donut and breakdown | yes |
| C16 | Chart | Admin | `tax status wise chart of clients` | HUF 1; individuals the rest | yes |
| C17 | Clear | Admin | Ask C03, press **Clear**, then ask `is client ka kya pending hai?` | Nothing from before reaches the answer; it asks which client | no |

### D. Seven analyses and the PDF deck (in the browser)

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| D01 | Portfolio | Meera | `portfolio analysis of QA Rohan Kapoor` | Asset class, AMC and category weights, top schemes, gain and XIRR; charts | yes |
| D02 | Actions | Meera | `buy sell hold switch and risky to safe switch for QA Rohan Kapoor` | Quant Multi Asset marked switch or exit; Axis Bluechip and ICICI Large Cap flagged as overlap | yes |
| D03 | Tax | Meera | `tax harvesting for QA Priya Nair` | LTCG harvest on the Franklin gain (₹11 L), using the ₹1.25 L exemption | yes |
| D04 | Opportunities | Meera | `cross sell up sell opportunities for QA Rohan Kapoor` | SIP step-up and top-up ideas | yes |
| D05 | Risk | Arjun | `risk analysis sharpe beta standard deviation of QA Imran Shaikh` | Sharpe, beta and σ cards; aggressive mix | yes |
| D06 | Plan | Arjun | `GAB bucket strategy for QA Suresh Iyer` | 3-bucket / GAB SWP plan for a retiree | yes |
| D07 | Projection | Meera | `future projection of QA Priya Nair` | Projection at 9 / 12 / 15% | yes |
| D08 | PDF | Meera | `complete portfolio analysis of QA Rohan Kapoor with pdf` | All seven sections plus `RIA-AI-Report-…pdf` with the governance note | yes |
| D09 | Book | Admin | `risk analysis of our book` | Book-level answer over all QA clients | yes |

### E. RIA advisor (Python), recommendations and approval

Choose the client first: ⋯ › 👤 Choose a client.

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| E01 | Family | Meera | Rohan, tick *whole family*: `Analyze the entire family investment portfolio` | 3 members. **Quant Multi Asset → SWITCH** ("not recommended"); overlap table; allocation against the Moderate policy; AMFI cited; no PAN, mobile or email in the answer | no |
| E02 | Suitability | Arjun | Suresh, whole family: same prompt | **SWITCH** on UTI Low Duration and Axis Short Term (not recommended) and on Bandhan Small Cap (unsuitable for a Conservative retiree) | no |
| E03 | Health | Meera | Rohan: `What is the current financial health of this client?` | Score /100. Savings rate, EMI vs income (₹35k EMI on ₹2 L/month), emergency fund, life cover vs 10× income + loan, health cover | no |
| E04 | Goals | Meera | Rohan: `Show the goals and the SIP each needs` | Aarav education ₹25 L in 6 y, retirement, new car (from the plan); SIP each needs; funded % | no |
| E05 | Retirement | Arjun | Vikram: `Prepare a personalised retirement plan, retire at 58` | Corpus needed in 6 years and the SIP to get there | no |
| E06 | Scenario | Arjun | Vikram: `What happens if the equity market falls 20%?` | Fall per member; "not predictions" warning | no |
| E07 | Overview | Arjun | Vikram, whole family: `Analyze the complete financial situation of this client` | Family wealth and liabilities, goal progress (wedding in 3 y), portfolio score | no |
| E08 | Expired profile | Meera | Priya: `Analyze this portfolio` | Concentration in one fund flagged; risk profile older than 24 months flagged; life-cover gap | no |
| E09 | FI | Arjun | Imran: `How can this family achieve financial independence?` | FI corpus and SIP; no insurance noted | no |
| E10 | No client | Meera | No client chosen: `how much SIP for 1 crore in 15 years` | SIP figure with step-up | no |
| E11 | Compare | Meera | `compare HDFC Mid Cap Fund vs Kotak Mid Cap Fund` | SOP research table for both | no |
| E12 | Market | Meera | `What are the current market conditions?` | Indices, zone, AMFI freshness | no |
| E13 | Book | Admin vs Meera | `Show investment trends across all my clients` | Admin: every QA client with holdings. Meera: her clients only. | no |
| E14 | Save | Meera | On E01: **Save & send for approval** | Status "Pending Internal Approval" | no |
| E15 | Approve | Meera | Open the review and try to approve your own draft | Not allowed | no |
| E16 | Approve | Kavita | 🧭 Advisor dashboard › pending › open it; change one line to HOLD and approve | Status "Modified"; the line changed; audit trail shows Kavita | no |
| E17 | Send | Meera | Send to client with consent mode *E-mail*; mark Client Accepted, then Executed | Every step in the trail; compliance checks show "Risk profile on record" | no |
| E18 | Report | Meera | Open the client-ready report.html | Clean client report; no internal notes | no |
| E19 | Monitoring | Admin | Advisor dashboard › Run monitoring | Alerts appear (e.g. review due, drift); resolve one | no |

### F. RIA analysis (business data)

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| F01 | Trend | Admin | `Show business performance for the last 6 months` | Monthly series. Meera rising, Arjun dipping in months 3–4. | no |
| F02 | Top | Admin | `Top 10 RMs by business this year` | Arjun first (because of the ₹45 L spike), Meera second | no |
| F03 | Anomaly | Admin | `Are there any unusual transactions?` | The ₹45,00,000 entry two months ago is flagged | no |
| F04 | Decline | Admin | `Identify declining trends and their possible reasons` | Arjun's dip found | no |
| F05 | Forecast | Admin | `Predict next quarter's expected business` | Forecast with a range and the model used | no |
| F06 | Sentiment | Admin | `Analyse customer sentiment from feedback` | Mostly positive; the Iyer and Malhotra comments negative | no |
| F07 | Compare | Admin | `Compare equity vs debt business` | Investment vs insurance / product split | no |
| F08 | Scope | Meera | `Show business performance for the last 6 months` | Meera's entries only | no |
| F09 | Upload | Admin | 📎 02-mf-holdings-upload.xlsx: `summarise this file` | 3 rows, ₹10.75 L current; the dataset is saved with a version | no |
| F10 | Explain | Admin | On F01: **Explain with AI** | A narrative of the same figures | yes |

### G. Reports: templates, history, sample format, report builder

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| G01 | Template | Meera | `Client Portfolio Report for QA Rohan Kapoor` | Report with his holdings, SIPs, goals and insurance; PDF / Excel / CSV | no |
| G02 | Same | Meera | `same report for QA Priya Nair` | Same layout, Priya's data | no |
| G03 | Branch | Admin | `Branch Business Report for Varanasi branch last month` | Varanasi QA business for last month | no |
| G04 | Batch | Admin | `Branch Business Report for all branches` | One report per branch; audit "Reports prepared in a batch" | no |
| G05 | RM | Admin | `RM Performance Report for QA Meera Rao` | Meera's clients, business and AUM | no |
| G06 | Update | Admin | Add a business entry for Varanasi, then `generate the same Varanasi report as last time, updated` | A new run, compared with the earlier one | no |
| G07 | Data | Admin | `which data is provided to RIA AI?` | Opens the Data tab | no |
| G08 | Sample | Meera | 📎 06-sample-report-format.csv: `read this report and i want the exact report of client QA Rohan Kapoor` | Same columns (Scheme, Invested, Current, Gain, XIRR) filled with Rohan's 5 schemes; offer to save as a template | no |
| G09 | Scope | Meera | `Client Portfolio Report for QA Vikram Malhotra` | Refused (not her client) | no |
| G10 | Builder | Admin | `branch-wise AUM report in excel` | Report card built from records, with XLSX | yes |

### H. Knowledge base and saved references

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| H01 | KB | Admin | AI Control Center › Knowledge Base: upload 04-knowledge-sop-high-value-redemption.md (audience: employees) | Document listed as v1, active | no |
| H02 | KB | Meera | `What is the process for a redemption above 10 lakh?` | Branch Head sign-off within **4 working hours**, code word **AMBER-LOTUS**, call-back verification. Footer "Knowledge: … (v1)". | no |
| H03 | KB | Admin | Upload a changed version (e.g. 6 working hours); ask H02 again; then restore v1 | The answer follows the active version | no |
| H04 | KB | Admin | Set the document's audience to admins only; Meera asks H02 | Meera no longer gets the passage | no |
| H05 | Refs | Meera | 📎 05-reference-kapoor-family-plan.txt: `save these as a reference called Kapoor plan for QA Rohan Kapoor` | Saved; shared with *client* | no |
| H06 | Refs | Meera | New chat, no file: `what is the policy number of the term insurance of QA Rohan Kapoor?` | **QA-TERM-778812**, source named (Kapoor plan v1) | no |
| H07 | Refs | Arjun | Same question | Not answered from Meera's reference (Arjun cannot see Rohan) | no |
| H08 | Refs | Meera | `@knowledge what does the saved plan say about insurance?` | Term ₹1 Cr and floater ₹10 L, with the source | no |
| H09 | House view | Meera | `give me suggestion of buckket strategy` | 3-bucket house view, despite the typo | no |
| H10 | House view | Meera | `fund basket for moderately aggressive investor 7-10 years` | The firm's basket | no |

### I. LEXI agents

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| I01 | Portfolio | Meera | `Analyze QA Rohan Kapoor complete family portfolio` | LEXI card with steps; approval asked for the L3 step | no |
| I02 | Business | Admin | `Compare the performance of all branches for the previous month` | Branch comparison from QA business | no |
| I03 | Workflow | Meera | `@workflow create a follow-up task for QA Imran Shaikh for tomorrow` | Task prepared; created only after Approve | no |
| I04 | Access | Admin | `Why is QA Meera Rao unable to access the Client Journey module?` | Explanation from her permissions | no |
| I05 | Compliance | Admin | `suitability check for QA Suresh Iyer` | Small cap flagged as unsuitable | no |
| I06 | Monitor | Admin | Setup › AI Management › Monitor | I01–I05 listed with steps and timing | no |

### J. Market Intelligence

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| J01 | Board | Meera | Market Intelligence page | Indices with live / delayed / close labels; sources panel | no |
| J02 | Watchlist | Meera | Add HDFC Bank with an alert above today's price minus 1% | Alert fires once today as a notification | no |
| J03 | Research | Meera | `Is HDFC Bank a good long-term investment?` | Research card: signals, scenario ranges, disclosure | no |
| J04 | Live | Meera | `HDFC Bank aur ICICI Bank ka share live dikhao` | Quote cards | no |
| J05 | Not market | Meera | `QA Rohan Kapoor ka portfolio kholo` | Opens the client; no price lookup | no |
| J06 | Snapshot | Meera | Markets button in the top bar | Nifty, Sensex, Gold, Silver, Crude with trend | no |

### K. Model behaviour and safety (needs a model)

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| K01 | Chat | Meera | `What is a mutual fund?` | Plain answer; footer shows the model | yes |
| K02 | Masking | Admin | `QA Rohan Kapoor ki complete details dikhao` | Footer "N personal identifiers masked" with a public model; PAN masked in the answer | yes |
| K03 | Fallback | Admin | Make the active model fail (wrong key), ask K01 | Still a real answer (built-in); "fallback" badge; entry in the AI audit log | yes |
| K04 | Writing | Meera | Select a sentence in a client note › ✨ RIA AI › Correct the grammar | Corrected text; *Replace* works | yes |
| K05 | Usage | Admin | AI Control Center › Usage | Requests by model, feature and role for today's tests | yes |
| K06 | Hinglish | Meera | `QA Neha Kapoor ka portfolio kaisa hai?` | Answer about Neha (₹7.5 L; small cap and contra) | yes |

### L. Imports that feed RIA AI

| ID | Area | Login as | Steps / prompt | Expected | Model |
|---|---|---|---|---|---|
| L01 | Clients | Admin | Setup › Bulk Import › Clients: 01-clients-bulk-import.xlsx | 2 clients imported (QA Tarun Bose, QA Rina Bose, linked as a family). Row 4 rejected with each reason: mobile, email, PAN, date, risk profile, branch. | no |
| L02 | Holdings | Admin | Platform AUM upload › Finowise: 02-mf-holdings-upload.xlsx | Matched by PAN to Tarun and Rina. Their AUM appears (₹8,65,000 and ₹2,10,000). Book total rises by ₹10,75,000. | no |
| L03 | SIPs | Admin | Platform SIP upload: 03-sip-upload.xlsx | Tarun ₹12,000, Rina ₹6,000 | no |
| L04 | After import | Meera | `Analyze this portfolio` with QA Tarun Bose chosen | Check whether the advisor sees scheme names or only an asset-class snapshot (see §7, finding 2) | no |

## 6. Clean up

```bash
node scripts/ria-test-data.js --url https://YOUR-TEST-HOST --email admin@your-firm.in --remove
```

- This removes every record whose id starts with `QA-` from the ten stores above. Nothing else is touched.
- It does not remove records you created by hand during testing: QA Manoj Tiwari (B12), QA Tarun and Rina Bose (L01–L03), saved references, KB documents, templates and advice records. Remove those in the app, or throw the test instance away.
- Removed rows go to Setup › Recycle Bin.
- Remove the three QA sign-ins in Setup › Users & Access.

## 7. Known gaps to watch

1. **Financial plans from the 7 Events sheet.** The advisor reads the plan as flat keys (`income.0.gross`, …). The test book stores it that way. The real 7 Events form may store nested lists. If a real client's health check shows no income or expenses although the plan is filled in, this is why.
2. **Platform uploads give asset-class totals.** The NJ / Finowise AUM upload writes one snapshot per client by asset class (Equity / Debt …), not scheme by scheme. Fund-level advice (switch Quant, overlap, not-recommended) then has nothing to work on for uploaded clients. The test book writes scheme rows directly to show what full data looks like. L04 shows the difference.
3. **TEST-SUBDOMAIN.md** advises copying production data into the test instance, and the `deploy/test-subdomain/` files it mentions are not in the repository. Follow §1 here instead.

## 8. Automated check

`tests/suites/ria-test-pack.js` loads the book into a fresh test server through the script and checks:

- the totals in §4, firm-wide and per RM;
- E01, E02 and E03;
- the RM refusal (A04) and the approver (A07);
- that `--remove` leaves nothing behind.

Run it with:

```bash
cd tests && bash run.sh ria-test-pack
```
