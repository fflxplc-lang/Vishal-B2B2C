# NSE MF Invest (NMF II)

BOSS reads the firm's account on NSE's mutual fund platform: orders, SIP and XSIP registrations, and NSE's NAV file. It matches each order and SIP to a BOSS client. It is **read-only**. BOSS never places an order, registers a client or changes anything on NSE.

- **Server:** `nse-mf.js`
- **Screen:** `public/nse-mf.js` (menu **NSE MF Invest**, administrators only)
- **Test:** `tests/suites/nse-mf.js`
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

How the data is handled:

- **Manual pulls** cover up to 92 days at a time.
- **Confirmed orders win.** A confirmed order replaces its provisional row; a provisional row never replaces a confirmed one. Each order keeps a history of its status changes.
- **The NAV file has no header row.** NSE's API document does not list its columns, so BOSS reads each field by its shape (ISIN, date, NAV, name). The NAV tab shows the file's first lines so the reading can be checked.
- **AMFI stays the first NAV source.** The NSE NAV file is used for client NAVs only when AMFI cannot be reached.

## Where it is stored

| What | Where |
|---|---|
| Orders, SIPs, NAV, pull log and settings changes | `nse-mf.json` beside `data.json` (mode 600) |
| Credentials | `connections.json` under `nsemf:main`, sealed like every other connector |

Only an administrator can open any of it.

## Tests

The test runners point `NSE_MF_URL` at a stand-in NSE on `BOSS_PORT + 331`. The stand-in refuses any request whose encrypted password does not open with the License Key. In production `NSE_MF_URL` is unset, and BOSS uses `https://nseinvestuat.nseindia.com` or `https://www.nseinvest.com`.
