# NSE MF Invest (NMF II)

BOSS reads the firm's account on NSE's mutual fund platform: orders, SIP and XSIP registrations, the other reports of the Member Desk's report list (mandates, transaction details, online 2FA, client authorisation, allotment and redemption statements, and step-up, STP and SWP registrations), and NSE's NAV file. It matches each order and SIP to a BOSS client.

BOSS can also **place orders** on NSE: purchases, redemptions, switches, and SIP and XSIP registrations (see [Placing orders](#placing-orders)). This is off until an administrator turns it on. BOSS never registers a client or changes client details on NSE.

- **Server:** `nse-mf.js` (reports), `nse-orders.js` (placing orders)
- **Screen:** `public/nse-mf.js`, menu **NSE MF Invest**. Administrators see every tab. People who can edit transactions see only **Place order** and **Placed from BOSS**.
- **Tests:** `tests/suites/nse-mf.js`, `tests/suites/nse-orders.js`
- **Specification:** NSE's *Protocol for Non-NEAT Front End* v1.9.8 and the NSE Invest API FAQ (31 Jul 2025)

## What you need from NSE

NSE emails four values once API access is granted:

| Value | Where it goes in BOSS | Kept how |
|---|---|---|
| Login User ID (the Member Desk login, case-sensitive) | Settings › Login User ID | In plain text |
| Member Code | Settings › Member Code | In plain text |
| API Secret (PWD) | Settings › API Secret | Encrypted in `connections.json`, never shown again |
| API Member License Key | Settings › API Member License Key | Encrypted in `connections.json`, never shown again |

NSE issues the UAT values and the Live values separately. Use each with its own environment.

**IP registration is required.** NSE accepts calls only from a static IP registered against the login, up to four per login. To register, email support@nseinvest.com with:

- member type (MFD / RIA);
- ARN or member code and name;
- environment (UAT or Live);
- login ID;
- the server's public IP.

Until NSE registers the IP, every call fails with *"Invalid authorization header or IP Address not mapped with user."*

## Setting it up

1. Deploy, then open **NSE MF Invest › Settings**.
2. Choose **UAT**. Enter the four values and **Save**.
3. Click **Test connection**. This reads today's orders and changes nothing.
4. When the test says *Connected*, tick **Enabled** and **Pull automatically**. BOSS then pulls the last 30 days of orders and SIPs every 6 hours, and the NAV file twice a day.
5. Repeat with **Live** and the Live values once UAT works.
6. In CMS, give each client their NSE client code as **UCC No.** Orders and SIPs match a client by UCC No. first, then by email, then by mobile. Unmatched rows show **Not matched**.

## Into the rest of BOSS

Each pull also updates the **Transaction Tracker**. The rest of BOSS reads its figures from there: the client's profile, AUM (completed money in, less money out), the SIP book, dashboards and reports. So NSE data reaches all of them. **Update BOSS records** in Settings turns this on or off (default on). **Sync to BOSS now** on the Overview re-runs it from what is already pulled; use it after giving clients their UCC No.

| From NSE | In BOSS |
|---|---|
| An order BOSS already has | **Linked and moved, never duplicated.** BOSS finds it by the NSE order id it was placed under. Failing that, it looks for the client's unplaced or placed transaction of the same kind, amount and scheme from up to 45 days before. |
| An order BOSS does not have | **A new transaction** under the client and their RM, marked *NSE MF Invest*. SIP instalments arrive as purchases marked "SIP instalment". |
| Provisional or pending | **Transaction Placed**, with the NSE order id as the reference. |
| Allotted or processed | **Unit Allotted**, set to the firm's completed status. NSE's units and folio are filled in. |
| Invalid or rejected | **The attempt is closed** with NSE's remark as the reason. A new order that failed is recorded as Rejected. |
| A SIP or XSIP registration | **A SIP transaction** for the instalment amount, placed under the registration number. It is never set to completed, so its monthly amount is not added to AUM; the instalments add to AUM as they are allotted. |
| A cancelled registration | **Rejected**, which takes it out of the SIP book. |
| Business | **An existing DBT entry** linked to the transaction is completed when NSE allots it. No new DBT entry is ever made, so targets and incentives move only through what RMs log. |

Rules that always hold:

- **Manual work wins.** NSE never moves an allotted transaction back.
- **Unmatched clients wait.** Orders of a client BOSS cannot match yet are left out, and are picked up once the client has their UCC No.
- **Everything is audited.** Every change is in the audit log under *NSE MF Invest*.

## How BOSS signs in to NSE

Every request carries these headers:

- `memberId`: the Member Code.
- `Authorization: Basic base64(<Login User ID>:<Encrypted Password>)`.
  - Encrypted Password = `base64(iv::salt::AES-128-CBC("<API Secret>|<random number>"))`.
  - The AES key is derived from the License Key with PBKDF2-SHA1, 1,000 rounds and a 128-bit key. The salt and IV are 32 random hex characters each.
- NSE's edge also expects browser-like `User-Agent`, `Accept`, `Accept-Language` and `Accept-Encoding` headers. BOSS sends them.

The PBKDF2 details are not printed in NSE's PDF, which says only "AES 128 bit". They follow the encryption script commonly used in NSE's Postman collection. If **Test connection** fails with a 403 after NSE has confirmed the IP, compare this with the pre-request script in the Postman collection NSE sent.

## Reports used

| Report | Endpoint | Window per request |
|---|---|---|
| Provisional orders | `/nsemfdesk/api/v2/reports/PROV_ORDERS` | 7 days, `YYYY-MM-DD` |
| Confirmed orders | `/nsemfdesk/api/v2/reports/ORDER_STATUS` | 7 days, `YYYY-MM-DD` |
| SIP registrations | `/nsemfdesk/api/v2/reports/SIP_REG_REPORT` | 31 days, `DD-MM-YYYY` |
| XSIP registrations | `/nsemfdesk/api/v2/reports/XSIP_REG_REPORT` | 31 days, `DD-MM-YYYY` |
| NAV file | `/nsemfdesk/api/v2/reports/MASTER_DOWNLOAD` `{file_type:"NAV"}` | — |

### Other reports (the **Reports** tab)

These are pulled when **Other reports** is ticked, and on every automatic pull. They are shown on the **Reports** tab and are not written into other BOSS records. Each row keeps every field NSE sent; clicking a row shows them all. Rows are matched to BOSS clients by UCC No., then email, then mobile, as orders are. A row whose status changes on NSE is updated in place.

| Member Desk menu item | Endpoint | Window per request |
|---|---|---|
| NSE Mandate Report | `MANDATE_STATUS` | 31 days, `YYYY-MM-DD` |
| NSE Transaction Report | `TRANSACTION_DETAIL_REPORT` | 7 days, `DD-MM-YYYY` (request date) |
| NSE Online 2FA Report | `2FA` | 7 days, `DD-MM-YYYY` |
| NSE Client Authorization Report | `CLIENT_AUTHORIZATION` | 7 days, `DD-MM-YYYY` (auth sent date) |
| NSE Allotment Statement Report | `ALLOTMENT_STATEMENT` | 30 days, `DD-MM-YYYY` (allotment date) |
| NSE Redemption Statement Report | `REDEMPTION_STATEMENT` | 30 days, `DD-MM-YYYY` |
| NSE Stepup Registration-report | `STEPUP_REG_REPORT` | 31 days, `DD-MM-YYYY` |
| NSE STP Registration-report | `STP_REG_REPORT` | 31 days, `DD-MM-YYYY` |
| NSE SWP Registration-report | `SWP_REG_REPORT` | 31 days, `DD-MM-YYYY` |

NSE's document does not state a window for the mandate report. BOSS asks for 31 days at a time.

**When NSE does not answer.** BOSS waits one minute for each request. It waits three minutes for the Client Authorization report, which NSE Live has been slow to answer. If a report still gets no answer, or the connection fails, BOSS skips the rest of that report's date windows. It then goes on to the next report and the NAV file, and the pull log names the report that was skipped. A refused sign-in still stops the whole pull. The tests shorten the minute with `NSE_MF_WAIT_MS`; production leaves it unset.

The rest of the Member Desk menu is covered like this:

- **Already pulled:** NSE SIP Registration-report (`SIP_REG_REPORT`, `XSIP_REG_REPORT`) and NSE Order/Provisional Status Report (`ORDER_STATUS`, `PROV_ORDERS`).
- **Not built:** NSE Client Code Based Mandate Update, NSE Customer update, NSE Bulk Mandate Update, NSE Bulk Customer Update and NSE UTR No Update on purchase order (`transaction/UTRUPDATE`). These are not reports: each one changes data on NSE. They stay on NSE's Member Desk.
- **Resend Communication** (`registration/RESEND_COMM`) is used for orders placed from BOSS only: the **NSE: send to client again** button.

How the data is handled:

- **Manual pulls** cover up to 92 days at a time.
- **Confirmed orders win.** A confirmed order replaces its provisional row; a provisional row never replaces a confirmed one. Each order keeps a history of its status changes.
- **The NAV file has no header row.** NSE's API document does not list its columns, so BOSS reads each field by its shape (ISIN, date, NAV, name). The NAV tab shows the file's first lines so the reading can be checked.
- **AMFI stays the first NAV source.** The NSE NAV file is used for client NAVs only when AMFI cannot be reached.

## Placing orders

Added 26-12-2026. Field by field as NSE's *Protocol for Non-NEAT Front End* v1.9.8 gives them.

### What can be placed

| Order | NSE endpoint | Notes |
|---|---|---|
| Purchase | `transaction/NORMAL`, `trxn_type` P | Fresh or additional. Additional in physical mode needs the folio. |
| Redemption | `transaction/NORMAL`, `trxn_type` R | Physical: amount, units or all units, and the folio. Demat: units, and the payout bank account. |
| Switch | `transaction/SWITCH` | Physical: amount, units or all units, and the folio. Demat: units. |
| SIP registration | `registration/product/SIP` | Start date after today, frequency, number of instalments, optional mandate, optional first instalment today. |
| XSIP registration | `registration/product/XSIP` | As SIP, and the client's approved mandate is required. |

Around each order:

| Action | NSE endpoint |
|---|---|
| Paying a purchase from the client's mandate | `payments/purchase_payment` with `payment_mode` MANDATE |
| The client's link to approve and pay | `reports/GET_LINK` |
| Send the link to the client again | `registration/RESEND_COMM` |
| Cancel a purchase, redemption or switch | `cancellation/ORDER_CAN` |
| Scheme master (scheme names, codes and AMC codes) | `reports/MASTER_DOWNLOAD` with `file_type` SCH |

SIP, XSIP, STP and SWP cancellations, step-up and top-up, and STP and SWP registrations are not built.

### Who can place

- An administrator ticks **Allow placing orders** under NSE MF Invest › Settings. Until then nothing can be placed.
- Then anyone who can edit transactions (permission module *Transactions*, action *edit*) can place orders. They can do so only for clients they can see in BOSS. There is no second approver.
- The client must have their NSE client code as **UCC No.** in CMS.
- Orders go to the environment chosen in Settings. On **UAT** the screen says no real money moves. On **Live** it says, in red, that the order is real. Place a few orders in UAT before switching to Live. NSE issues UAT credentials and IP registration separately.

### How an order goes

1. Fill the form on **Place order**: client, scheme (searched by name once the scheme master is downloaded, or typed as the NSE code), amount or units, and so on. The EUIN is filled in from the client's RM in Team Members, else from the person placing, else from the fallback EUIN in Settings. Untick it with **Execution-only — no EUIN**.
2. **Review order** shows the order in words, and exactly what NSE will be sent. Nothing is sent yet.
3. Tick that the client asked for the order, then **Place on NSE**.
4. NSE emails and texts the client a link to approve the order. For a purchase, the client also pays on that link, by UPI or net banking, unless it is paid from their mandate. The order goes ahead only after the client approves it. BOSS shows the link so it can be copied and sent again.
5. BOSS makes a **Transaction Tracker** record carrying NSE's order or registration number. Every later pull moves it along (placed → allotted, or rejected), and does not make a second record for the same order.

### Guarding the client's money

- **Each order has its own id** (`member_unique_id`, e.g. `BOSSNSO261226A1B2C3`). NSE refuses a second order with the same id.
- **When NSE does not answer**, the order is marked **Not known**. It is never marked failed, and never sent again by itself. **Check on NSE** looks for the order by its id (in the order status reports, or the SIP registration reports). If NSE has it, the order becomes Placed and gets its transaction. If NSE has no such order, **Send again** sends it with the same id, so NSE can never take it twice.
- An order refused by NSE makes no transaction.
- After an order is placed, the form's amount is cleared, so it cannot be placed twice by mistake.
- One order per client is sent at a time. Each person can place at most 60 orders an hour (`NSE_MF_ORDERS_HOURLY`).
- Each send, NSE answer, payment, link, resend and cancel is kept with the order (**Placed from BOSS**: click an order for its history and what NSE was sent). It is also kept in NSE MF Invest's change list and in BOSS's audit log.

### Settings for orders

| Setting | What it does |
|---|---|
| Allow placing orders | Off by default. |
| Sub-broker ARN, sub-broker code | Sent with every order, unless changed on the form. |
| Fallback EUIN | Used when neither the client's RM nor the person placing has an EUIN in Team Members. |
| Download scheme master | Fetches NSE's scheme master, so people can pick schemes by name and SIP/XSIP get their AMC code. |

## Where it is stored

| What | Where |
|---|---|
| Orders, SIPs, other reports, NAV, scheme master, orders placed from BOSS, pull log and settings changes | `nse-mf.json` beside `data.json` (mode 600) |
| Credentials | `connections.json` under `nsemf:main`, sealed like every other connector |

Only an administrator can open any of it.

## Tests

The test runners point `NSE_MF_URL` at a stand-in NSE on `BOSS_PORT + 331`. The stand-in refuses any request whose encrypted password does not open with the License Key. In production `NSE_MF_URL` is unset, and BOSS uses `https://nseinvestuat.nseindia.com` or `https://www.nseinvest.com`.
