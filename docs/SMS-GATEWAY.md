# SMS through Twilio

Until 24-12-2026 nothing in BOSS sent SMS. The SMS Gateway connector could be saved and tested, but the test only
read the Twilio account. Every SMS (meeting invitations, campaigns, drip journeys) was recorded as "Not Sent". Now
they go out through Twilio's Messages API (`sms-gateway.js`).

## Setup › Integrations & API › Connections › SMS Gateway

| Field | Value |
|---|---|
| Provider | Twilio |
| Authentication | Basic auth |
| Username | your **Account SID** (`AC…`, Twilio Console home page) |
| Password | your **Auth Token** (same page). It stays on the server and is never shown again. |
| Send from | a Twilio number that can send SMS (`+1…`), or an alphanumeric sender ID |
| Messaging Service SID | `MG…` (optional; recommended for India). Used instead of "Send from". |
| Enable this channel | ticked |
| Twilio trial account (test mode) | tick while the Twilio account is a trial; untick after upgrading |

### Testing on a Twilio trial account

A trial cannot send your own text (error 572006): it accepts only the name of one of Twilio's own sample messages,
and only to numbers verified under Phone Numbers › Manage › Verified Caller IDs. With **Twilio trial account**
ticked, every SMS BOSS sends goes as `sms_appointment_reminders`, Twilio's fixed appointment-reminder sample, without
the client's name, date or link. The record says that the sample went, not the invitation. This proves the
connection end to end. After upgrading the account, untick it, Save and Test Connection: the real text then goes.

Save, press **Test Connection**, then use **Send a test SMS** on the same form. BOSS sends one SMS and then asks
Twilio whether it was delivered.

## Before an SMS reaches an Indian number

1. **Geo permissions**: Twilio Console › Messaging › Settings › Geo permissions: tick India. Otherwise error 21408.
2. **Trial account**: a trial sends only Twilio's own sample messages (error 572006, "Invalid template name") and only to verified numbers (error 21608). Upgrade the account (add billing) to send BOSS's own text.
3. **DLT**: Indian operators deliver only from a sender ID registered on a DLT portal (Jio, Vodafone Idea, Airtel…),
   with a text that matches a registered template. Register the sender ID (6 letters, e.g. FLXSMS) and the
   templates. Then put the sender ID in a Twilio Messaging Service (or ask Twilio support to map it), and put the
   `MG…` SID in BOSS. An unregistered text is dropped by the operator: Twilio says "undelivered, 30007".
4. **Edit the meeting invitation SMS template**: Setup › Forms & Mail Templates › "Meeting invitation — SMS". Its
   words must match your DLT template, with {Name}, {Date}, {Time}, … where the template has its variables.

## What sends

- **SMS preview**: ticking SMS on the scheduling form shows the exact text the lead or client will read, filled in
  with the date, time and link as you choose them, its length and how many SMS it costs. In Twilio trial mode it
  says the phone gets Twilio's sample instead. The Setup test box shows the invitation template filled in for an
  example lead; "Use my meeting invitation text" puts it in the test message.

- **Meeting invitations**: tick SMS under "Send Meeting Invitation Via". The SMS goes to the lead's or client's
  mobile. The record's history says Sent, or Not Sent with the reason; the meeting is scheduled either way.
- **Campaigns and drip journeys** with the SMS channel: each recipient's SMS is sent and recorded Delivered
  (Twilio accepted it) or Failed with Twilio's reason.
- WhatsApp still has no delivery path.

Numbers are sent in +E.164 form: a 10-digit Indian mobile gets +91. Each signed-in person can send at most 300 SMS
an hour (`CRM_SMS_HOURLY`). Tests: `tests/suites/sms-gateway.js` (server, Twilio stood in for with
`CRM_TWILIO_BASE`) and `tests/suites/sms-send-page.js`.
