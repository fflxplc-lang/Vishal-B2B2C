# Webinar Management (BOSS)

Built from the spec *Freedom LifeX — BOSS Webinar Management v1.0*.

Webinars are published on the Freedom LifeX website. Every registration lands in PPS as a partner prospect (the default)
or, for a webinar set to LMS, is linked to an existing lead or client or creates a new lead. Each person verifies their email with a code. The join link is
personal and is checked by BOSS. Attendance is counted from the provider's join/leave events or an imported
report. Q&A is run by BOSS. The MIS reconciles to the events.

| Part | File |
|---|---|
| Server (API, website API, webhook, reminders, retries) | `webinars.js` (installed from `server.js`) |
| BOSS screens | `public/webinars.js` (menu: **Webinars**; Department registry: Marketing › Webinar) |
| Data | `webinars.json` next to `data.json` (or `CRM_WEBINAR_FILE`), file mode 600 |
| Tests | `tests/suites/webinars.js` |

The data is kept outside `data.json` on purpose. Any employee can read any `data.json` list through
`/api/storage`, and registrations hold personal details and access logs. The deploy backup
(`deploy/boss-finowise/setup.sh`) tars the whole `data` folder, so `webinars.json` is included. If you back up by
some other route, add this file.

## Screens

The **Webinars** item in the menu holds these screens:

- **Dashboard**: what is coming up, and totals.
- **Webinars**: the list. Open a webinar to reach its sub-tabs:
  - Setup
  - Website content (with a preview)
  - Live session: start, pause and end the session; the room and YouTube details; the capability matrix; the Q&A mode
  - Reminders
  - Registrations: filter, resend, cancel, reinstate, Excel export
  - Attendance: rules, an import from xlsx or csv, manual events, Needs Review, follow-ups, Excel export
  - Q&A
  - MIS
  - Audit
- **Participant detail**: opens from any registration. It shows the history, attendance intervals, join attempts, follow-ups and the person's other registrations. It links to the lead or client.
- **MIS / Reports**: all webinars together, with an Excel export.
- **Integration logs**: filter by status, retry, and see the last success. Managers only.
- **Settings**: website URL, BOSS URL, default time zone, sender name, and the webhook secret. The secret is shown once. Managers only.

## Who can do what

| Who | What |
|---|---|
| Administrators, and anyone given **Manage webinars** (Setup › User & Access › capabilities) | Everything: create, publish, cancel, end, import attendance, logs, settings, all registrations |
| Marketing staff with **Campaigns › View** (and, with departments on, the Webinar module) | See webinars, registrations, attendance and MIS. Registrations are limited to the leads and clients they can see in BOSS, unless their scope is admin-wide. They cannot create or publish. |
| Hosts (chosen on the webinar) | Their own webinars only: run the session, see all of its registrations, reply in Q&A, raise follow-ups |
| Partners, and staff without the above | Refused |

The server checks every request. The menu only hides what would be refused anyway.

## Lifecycle

1. **Draft**: created with an ID of the form `WBN-YYMM-NNNN`.
2. **Published**: the webinar appears on the website. Publishing needs a title, a start and an end, an end still to come, consent text and a description.
3. **Live / Paused**: the session state, set by the host or an admin. The actual start and end are recorded.
4. **Ended** or **Cancelled**.

Times are entered in the webinar's own time zone and stored in UTC.

## Where registrations go: PPS or LMS

Each webinar has a **Registrations go to** setting on its Setup tab.

### PPS — partner prospects (the default)

New webinars use this setting. Webinars made before the setting existed use it too.

A registration becomes a prospect in **PPS · Partner Perspective System**, the same way a registration from the partner website does:

- **Matching:** an existing PPS prospect with the same mobile, or else the same email, is the same person. Their registration is added to the record and nothing is overwritten. If they are still waiting for a session, this webinar becomes their session.
- **New prospect:** otherwise BOSS creates one, with:
  - source *Webinar / Event*;
  - stage *Registered*;
  - the RM chosen by the PPS region rule: South goes to one RM and everyone else to the other (PPS › Settings);
  - a *PPS Follow-up* task for that RM.
- **Session:** the webinar appears in PPS's own session list, so the prospect's *Webinar / Session* field names it. That entry is marked as run by Webinar Management and follows changes to the webinar's title and time.
- **Emails:** PPS sends no acknowledgement and no reminders of its own for that session. Webinar Management sends the code, the join link and the reminders.
- **Stage changes:** the webinar moves the prospect forward, and only while they are still waiting for the session:
  - email verified → *Acknowledged*;
  - reminder sent → *Session Reminders Sent*;
  - joined, or attendance recorded → *Session Day*.
  Once the webinar ends, the attendance (status, minutes, %) is written on the prospect. *Attended → Send payment link* stays the RM's step.
- **Follow-ups:** follow-up tasks raised after the webinar are attached to the PPS prospect.

### LMS — leads

A registration is matched against existing records in this order:

1. Client by email
2. Client by mobile
3. Lead by email
4. Lead by mobile

A converted lead resolves to its client. If none match, BOSS creates a **new lead**:

- Source is `Webinar`.
- The branch comes from the city.
- The RM is the one in that branch with the fewest open leads. This is the same rule the website lead form uses.

The record's owner is notified.

### Registrations made before the PPS setting

When BOSS starts, registrations of a PPS webinar that have no PPS prospect yet are sent to PPS, once. Switching a webinar from LMS to PPS sends its existing registrations straight away. A lead such a webinar already made in LMS is left in place, and the registration notes it as its *earlier link*.

If the same email registers again for the same webinar, no second registration is made. If that registration is
still unverified, a new code is sent.

Consent is required. BOSS stores the time, the consent version and a hash of the consent text. Changing the
consent text raises its version. A website that sends an old version is asked to reload.

## Verification and join

1. BOSS emails a 6-digit code.
   - The code is valid for 15 minutes.
   - It allows 5 wrong tries.
   - At most 5 codes are sent per hour.
   - If a website URL is set, the email also carries a verification link.
2. Once verified, BOSS emails a confirmation with a **personal join link**: `BOSS_URL/w/join?r=<registration>&k=<key>`.
   - Only a hash of the key is stored.
   - Each reminder carries a fresh key, and the latest link always works.
3. Every join is checked: the webinar exists, the registration belongs to it, and neither is cancelled. The webinar must be published, the email verified, the key right, the session not ended, and the time no earlier than 30 minutes before the start.
   - Every attempt is logged with its reason and a hashed IP address.
   - A successful join hands over the room URL, the YouTube embed and a Q&A ticket. If a website URL is set, the link redirects to `SITE/join?...`. Otherwise BOSS shows a simple session page.

YouTube views are **never** counted as attendance.

## Attendance

- **Sources**: the provider webhook, an imported report (xlsx or csv; columns are detected automatically), or a manual event entered by a manager.
- **Calculation**: each leave closes the latest join still open. A join that is never closed ends at the person's last leave, if there is one; otherwise it runs to the end of the session. The intervals are clipped to the scheduled window (or to the actual window, if the rules say so) and merged. No minute is counted twice: a rejoin, a second device or a duplicate event does not add time.
- **Measures**: re-entries, first join, last leave, minutes and %.
- **Status**: with **no threshold set, BOSS shows only "Joined"**. BOSS does not invent a threshold. An administrator sets the *attended* % and the *partial* %; then each person is shown as Attended, Partially attended or Below threshold. After the session ends, a verified person who never joined is Absent.
- **Idempotency**: webhook events are deduplicated by the provider's event ID. Import rows are deduplicated by a hash of the row, so importing the same report again adds nothing.
- **Unmatched events**: an event BOSS cannot tie to a registration goes to **Needs Review**. A manager assigns it to a registration or sets it aside.
- **Follow-ups**: after the end, one DST task (`Webinar Follow-up`) is raised per verified registration. The task goes to the record's owner, or to the webinar's first host for a lead with no owner. It is raised only once.

## Q&A

Webinar.gg chat is **not integrated**: its API has not been confirmed. Until the `chat` capability is set to
*yes*, Q&A is **BOSS-managed**:

- A participant asks a question with their join ticket.
- The team replies from BOSS.
- Replies are labelled "Freedom LifeX team (via BOSS)" and are never presented as Webinar.gg.

The provider mode cannot be chosen while the capability is unconfirmed.

## Website API (public; CORS limited to `WEBINAR_SITE_ORIGINS`)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/public/webinars` | Published, not ended |
| GET | `/api/public/webinars/:idOrSlug` | Published content only (no room link) |
| POST | `/api/public/webinars/:id/register` | `{name, email, mobile, city?, company?, profession?, source?, utm?, consent:true, consentVersion}` → `{registrationId, verification:'otp_sent'}` |
| POST | `/api/public/registrations/:id/resend` | New code |
| POST | `/api/public/registrations/:id/verify` | `{code}` or `{token}` (the emailed link) |
| POST | `/api/public/webinars/:id/join` | `{registrationId, key}` → room, YouTube, Q&A ticket; or `{reason}`: `unknown_webinar`, `unknown_registration`, `other_webinar`, `cancelled_webinar`, `not_published`, `cancelled_registration`, `unverified`, `bad_key`, `ended`, `too_early` |
| GET/POST | `/api/public/webinars/:id/questions` | `?ticket=` / `{ticket, text}` |
| GET | `/w/join?r=&k=` | The emailed link |

Every public route is rate-limited per IP.

## Provider webhook

`POST /api/integrations/webinar-gg/webhook`

```
X-Webinar-Timestamp: <unix seconds>            (refused if more than 5 minutes off)
X-Webinar-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>

{ "events": [ { "id": "evt-1", "type": "join" | "leave" | "message" | "reply",
                "webinarId": "WBN-…" | "roomId": "<provider room>",
                "registrationId": "WRG-…" | "email": "…",
                "at": "2026-12-20T10:05:00Z", "text": "…", "messageId": "…", "replyTo": "…" } ] }
```

This is BOSS's own normalised format. Mapping Webinar.gg's real payload onto it is one function,
`normaliseEvents()`, which can be filled in once the vendor confirms its webhook. Every delivery is written to the
integration log as Synced, Failed or Needs Review.

## Email, reminders, retries

- Email goes out through BOSS's mail connector (Setup › Connections › Email). **Without a working connector, no
  code can be sent and nobody can verify.**
- **Reminders**: 1 day and 1 hour before the start, by default. They are editable per webinar and support the placeholders `{name} {title} {when} {ends} {joinLink}`.
- **Retries**: a failed email is retried automatically with backoff (1, 2, 4, 8 minutes). After 5 tries it becomes **Needs Review**. A manual Retry is in Integration logs.
- **Scheduling**: a timer runs reminders and retries every minute. It does not run if `CRM_WEBINAR_REMINDERS` (or `CRM_REMINDERS`) is `off` or `manual`.

## Configuration

| Setting | Where | Purpose |
|---|---|---|
| Website URL | Webinars › Settings | The verify link in the code email; join hand-off to `SITE/join` |
| BOSS URL | Webinars › Settings, else `CRM_WEBINAR_BOSS_URL`, else `CRM_COMPANY_URL` | The base of the personal join link. An internal address (127.0.0.1, localhost, 10.x, 192.168.x, a name without a dot) is refused and never put in a mail, because people outside cannot open it. With none of these set, the request's own address is used only if it is public |
| Webhook secret | Webinars › Settings, or `CRM_WEBINARGG_WEBHOOK_SECRET` | Signs provider webhooks (the environment variable wins) |
| `WEBINAR_SITE_ORIGINS` | environment | Website origins allowed to call the public API. If unset, `WEBSITE_LEAD_ORIGINS` is used. |
| `CRM_WEBINAR_FILE` | environment | Data file location |
| `CRM_WEBINAR_REMINDERS` | environment | `off` / `manual` stops the timer |

## Vendor feasibility gate (spec §12)

Each webinar records what Webinar.gg has **confirmed** for these capabilities:

- API
- room API
- token access
- webhooks
- attendance report
- chat
- YouTube in room

Each is *unconfirmed*, *yes* or *no*. Until the vendor confirms them:

- Rooms are set up **manually**: paste the room ID and URL.
- Attendance comes from the **report import** or the webhook in the format above.
- Q&A stays **BOSS-managed**.
- Token-based room access is reported as "not yet integrated".

Nothing in BOSS claims a vendor feature that has not been confirmed.
