# Registrar mail — CAMS and KFintech files in by themselves (23-12-2026)

CAMS and KFintech files reach BOSS by mail and are imported with nobody downloading, forwarding or
uploading them.

```
CAMS / KFintech ──mail──▶ Gmail ──Gmail filter forwards──▶ Outlook mailbox
                                                              │  read every N minutes by the BOSS server
                                                              ▼  (Microsoft Graph, Mail.Read)
                                        registrar inbox on the server (data folder, not the web folder)
                                                              │  handed to an admin's open BOSS page
                                                              ▼
                      Multi-Asset CAMS & KFintech import (the same one used by hand)
                      → clients matched by PAN, folio, name and mobile; details filled in
                      → AUM, SIPs and folio-master / transaction details filed
                      → import compare log; every module and every open page brought up to date
                      → investors BOSS did not have: added and listed for review
```

## Setting it up (once)

1. **Gmail → Outlook.** In the Gmail account that receives the registrar mails:
   - Settings › Forwarding and POP/IMAP › Add a forwarding address. Enter the Outlook mailbox and
     confirm it with the code Microsoft receives.
   - Filters › Create a filter. Set From to `camsonline.com OR kfintech.com OR karvy.com`, then choose
     **Forward it to** that address.
2. **Microsoft 365 permission.** In Setup › Connections › Microsoft 365 (the connection BOSS already
   uses for Teams meetings and OneDrive), the Azure app needs one more permission:
   **Microsoft Graph › Application › Mail.Read**, with admin consent. An Exchange application access
   policy can restrict it to the one reports mailbox.
3. **Turn it on.** Go to Setup › Import / Export & Backup › Platform Import Mapping › Upload files, and
   open the **📬 Registrar mail** card:
   - **Outlook mailbox:** the address the Gmail filter forwards to. If left blank, the Microsoft 365
     user is used.
   - **Registrar file (zip) password:** the mailback password, entered here. It is kept on the server
     and handed only to an admin's page, to open the zips.
   - **Options:** add new clients (they are listed for review), overwrite details, and the RM for
     clients without one.
   - Then press **Test the mailbox**, then **Read now and import**.

## How it behaves

- **Which mails.** A mail counts as a registrar mail when its sender is on the registrar sender list
  (camsonline.com, kfintech.com, karvy.com, kfintech.co.in). A Gmail forward comes from the firm's own
  address, so it also counts when its subject has a registrar word in it (CAMS, KFintech, KFin, Karvy,
  WBR, MFSD, mailback). A report number may follow the word (WBR9, MFSD201). Both lists can be changed on
  the card. Other mail is left alone.
- **Which files.** Only `.zip`, `.xlsx`, `.xls`, `.csv`, `.txt`, `.tsv` and `.dbf` attachments are taken.
- **Download links** (added 28-12-2026). A large report comes with no attachment, only a link in the mail
  (CAMS: *DownloadURL* `https://mailback18.camsonline.com/mailback_result/….zip`). BOSS reads the mail and
  downloads the file from the link. It is then imported like an attachment, with the same zip password.
  The Files table says "from the mail's download link".
  - BOSS follows a link only over https, and only to the registrars' hosts (camsonline.com, kfintech.com,
    karvy.com, kfintech.co.in and their subdomains), redirects included. A link wrapped by Outlook's Safe
    Links is unwrapped first. Other links in the mail (7-zip, home pages) are left alone.
  - CAMS keeps the file for 7 days. A link in a mail older than 8 days is not tried. An expired link, or a
    page instead of the file, is noted as "no file" with the reason. **Try the link again** on that row
    fetches it once more.
  - Mails noted as "no file" before this change get their link followed once, at the next check, if
    they are less than 8 days old.
  - A registrar mail with neither a file nor a link to one is noted as "no file": download the report and
    drop it under Multi-Asset › CAMS & KFintech files.
- **Duplicates.**
  - A mail is read once (by its message id).
  - A file whose bytes BOSS already took in is marked duplicate and not imported again.
  - Inside the import, the existing checks still apply: an upload with nothing new is "unchanged",
    and clients are matched before any is created.
- **When.**
  - The server reads the mailbox every N minutes (10 by default), day and night. When first turned
    on, it reads the last 7 days.
  - The import runs in the page of an admin (somebody who sees every client) the next time one has
    BOSS open. That page checks every two minutes and runs quietly, without redrawing what the
    person is doing.
  - Only one tab of a browser does it, and the server hands the files to one page at a time (a
    15-minute lease). Files collected overnight are imported when the first admin signs in.
- **New clients.**
  - Investors BOSS did not have are created with "Registrar mail · CAMS/KFintech" as their source.
  - They are listed on the card under "New clients from registrar files — to review", each with a
    **Reviewed** button.
  - Clients already in BOSS are updated, not flagged.
- **Failures.** A file that fails keeps its copy on the server and gets a **Try again** button.
  Imported files are deleted from the server; only their record stays.

## Where things are

| Piece | File |
|---|---|
| Mailbox reader, registrar inbox, hand-out to a page, API | `rta-mail.js` (installed in `server.js` beside client documents) |
| Page side: background import, card, review list | `public/rta-mail.js` |
| The import itself (now callable without a redraw) | `public/multi-asset.js` › `maImportRtaFiles` |
| Test (mock Microsoft mailbox, synthetic investors) | `tests/suites/rta-mail.js` |

The server keeps its state and the waiting files in `<data folder>/rta-mail/`. Set
`CRM_RTA_MAIL_DIR` to put them somewhere else.

## API (admins only; a team member gets 403)

| Call | Does |
|---|---|
| `GET /api/rta-mail` | settings (password shown only as `hasPassword`), last read, the files and what happened |
| `PUT /api/rta-mail/config` | save settings |
| `POST /api/rta-mail/test` | can BOSS read the mailbox? |
| `POST /api/rta-mail/check` | read the mailbox now |
| `POST /api/rta-mail/claim` | the waiting files, leased to this page |
| `GET /api/rta-mail/file/:id` | a file leased to this page |
| `POST /api/rta-mail/done` | what the import made of each file |
| `POST /api/rta-mail/retry/:id` | put a failed file back in the queue |
