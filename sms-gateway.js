'use strict';
/* SMS, SENT FOR REAL THROUGH TWILIO (24-12-2026).

   Until now the SMS Gateway connector was stored and tested (its test reads the Twilio account) but nothing ever
   sent through it: an SMS ticked on a meeting invitation, a campaign or a drip journey went on the record as
   "Not Sent — no SMS delivery is wired up yet". This is the delivery path.

   The connector (Setup › Integrations & API › Connections › SMS Gateway, provider Twilio) holds:
     username            the Account SID (AC…)
     password (secret)   the Auth Token — on the server only, never sent to a browser
     smsFrom             who the SMS comes from: a Twilio phone number (+1…, +91…) or a sender ID registered for India
     messagingServiceSid a Twilio Messaging Service (MG…) instead of smsFrom — Twilio picks the sender; the
                         recommended way for India, where the sender ID and the template must be DLT-registered
     twilioTrial         ticked while the Twilio account is a trial: a trial may send only Twilio's own sample
                         messages, by name (error 572006 for anything else), and only to numbers verified in the
                         console. Every SMS then goes as TRIAL_TEMPLATE, Twilio's fixed appointment-reminder sample,
                         so the connection can be proved before paying; BOSS records that the sample went, not the text.
   An SMS goes out only while the connector is enabled and has passed Test Connection.

   Twilio accepts a message first and delivers it afterwards: "queued" / "accepted" means Twilio has it. Whether
   the phone got it comes later (delivered / undelivered / failed, with an error code): GET /api/sms/message/:sid
   asks, and Setup's "Send a test SMS" shows it. The usual reasons an Indian SMS does not arrive — India not
   switched on in Twilio's Geo permissions, a trial account sending to an unverified number, the text not matching
   a DLT template (30007) — are said in plain words. */
const https = require('https');
const http = require('http');

const TRIAL_TEMPLATE = 'sms_appointment_reminders';
const BASE = String(process.env.CRM_TWILIO_BASE || 'https://api.twilio.com').replace(/\/+$/, '');

const WHY = {
  20003: 'Twilio refused the Account SID / Auth Token. Check them in Setup › Connections › SMS Gateway.',
  21211: 'That is not a valid phone number.',
  21212: 'The “From” number or sender ID is not valid. Use a Twilio number in +E.164 form, or a Messaging Service SID.',
  21408: 'Twilio is not allowed to send SMS to this country. In the Twilio Console: Messaging › Settings › Geo permissions — tick India.',
  21606: 'The “From” number cannot send SMS. Use an SMS-capable Twilio number, or a Messaging Service.',
  21608: 'A Twilio trial account sends only to numbers verified in the console. Verify this number there, or upgrade the account.',
  21610: 'This number has replied STOP to your Twilio sender and is unsubscribed.',
  21612: 'Twilio cannot send from this “From” to this number (country or route not supported). For India, use a Messaging Service with a DLT-registered sender ID.',
  21614: 'That number is not a mobile number.',
  21659: 'The “From” number is not a Twilio number on this account.',
  21703: 'The Messaging Service has no sender in it. Add a number or sender ID to it in the Twilio Console.',
  572006: 'A Twilio trial account can send only Twilio’s own sample messages, not your text. Tick “Twilio trial account” on the SMS Gateway to test with Twilio’s sample, or upgrade the account (Twilio Console › Admin › Account billing › Upgrade) to send real SMS.',
  30003: 'The phone was unreachable (switched off or out of coverage).',
  30004: 'The message was blocked by the recipient or their operator (DND).',
  30005: 'The number does not exist on the operator’s network.',
  30006: 'That is a landline, or the operator cannot take SMS.',
  30007: 'The operator filtered the message. For Indian numbers the sender ID and this exact text must be registered on DLT (as a template) — register them, and add the sender ID to the Messaging Service.',
  30008: 'The operator did not say why the message failed.',
  30034: 'The sender is not registered for this route (for India: DLT registration of the sender ID).',
};

/* A mobile number in the form Twilio wants: +<country><number>. Ten digits starting 6–9 are Indian. */
function e164(raw) {
  const s = String(raw || '').trim();
  if (/^\+[1-9]\d{7,14}$/.test(s.replace(/[\s()-]/g, ''))) return s.replace(/[\s()-]/g, '');
  const d = s.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return '+91' + d;
  if (/^0[6-9]\d{9}$/.test(d)) return '+91' + d.slice(1);
  if (/^91[6-9]\d{9}$/.test(d)) return '+' + d;
  if (/^00[1-9]\d{7,14}$/.test(d)) return '+' + d.slice(2);
  return '';
}

function install(o) {
  const { app, checkApiKey, signedInUser, conn } = o;

  function conf() {
    const c = conn() || {};
    const k = c.config || {}, sec = c.secrets || {};
    const sid = String(k.username || '').trim(), token = String(sec.password || '');
    const from = String(k.smsFrom || '').trim(), service = String(k.messagingServiceSid || '').trim();
    const twilio = /twilio/i.test(String(k.provider || '')) || /api\.twilio\.com/i.test(String(k.testUrl || ''));
    let why = '';
    if (!c.config) why = 'No SMS Gateway is set up (Setup › Integrations & API › Connections › SMS Gateway).';
    else if (!twilio) why = 'BOSS sends SMS through Twilio: choose Twilio as the SMS Gateway’s provider.';
    else if (!/^AC[0-9a-f]{32}$/i.test(sid)) why = 'The Account SID (AC…) is not filled in on the SMS Gateway.';
    else if (!token) why = 'No Auth Token is stored on the SMS Gateway.';
    else if (!from && !service) why = 'Say who the SMS comes from: a Twilio number / sender ID, or a Messaging Service SID (SMS Gateway › Configure).';
    else if (!c.enabled) why = 'The SMS Gateway is switched off.';
    else if (c.status !== 'Connected') why = 'The SMS Gateway has not passed Test Connection since it was last changed.';
    const trial = k.twilioTrial === true || k.twilioTrial === 'true';
    return { ready: !why, why, sid, token, from, service, trial };
  }

  function twilio(method, path, form, k) {
    return new Promise((resolve) => {
      const u = new URL(BASE + '/2010-04-01/Accounts/' + encodeURIComponent(k.sid) + path);
      const lib = u.protocol === 'http:' ? http : https;
      const body = form ? new URLSearchParams(form).toString() : null;
      const headers = { Authorization: 'Basic ' + Buffer.from(k.sid + ':' + k.token).toString('base64'), Accept: 'application/json' };
      if (body) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; headers['Content-Length'] = Buffer.byteLength(body); }
      const req = lib.request(u, { method, headers, timeout: 20000 }, (res) => {
        let data = ''; res.setEncoding('utf8');
        res.on('data', (d) => { if (data.length < 200000) data += d; });
        res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch (e) { /* not json */ } resolve({ status: res.statusCode, json }); });
      });
      req.on('timeout', () => req.destroy(new Error('Twilio did not answer in time')));
      req.on('error', (e) => resolve({ status: 0, json: null, error: e.message }));
      if (body) req.write(body);
      req.end();
    });
  }
  const explain = (code, fallback) => WHY[Number(code)] || fallback || ('Twilio error ' + code);

  /* One SMS. Resolves { ok, sid, status, to } or { ok:false, message, code }. */
  async function send(to, body) {
    const k = conf();
    if (!k.ready) return { ok: false, message: k.why };
    const num = e164(to);
    if (!num) return { ok: false, message: '“' + String(to || '').slice(0, 30) + '” is not a mobile number BOSS can send to.' };
    const text = k.trial ? TRIAL_TEMPLATE : String(body || '').trim();
    if (!text) return { ok: false, message: 'The message is empty.' };
    if (text.length > 1600) return { ok: false, message: 'The message is ' + text.length + ' characters; an SMS can be at most 1600.' };
    const form = { To: num, Body: text };
    if (k.service) form.MessagingServiceSid = k.service; else form.From = k.from;
    const r = await twilio('POST', '/Messages.json', form, k);
    if (r.status === 201 || r.status === 200) {
      const j = r.json || {};
      if (j.error_code) return { ok: false, to: num, sid: j.sid, code: j.error_code, message: explain(j.error_code, j.error_message) };
      return Object.assign({ ok: true, to: num, sid: j.sid || '', status: j.status || 'queued', segments: Number(j.num_segments) || 1 },
        k.trial ? { trial: true, sent: 'Twilio’s trial appointment-reminder sample (' + TRIAL_TEMPLATE + '), not the BOSS text' } : {});
    }
    const j = r.json || {};
    if (/trial accounts? can only use predefined/i.test(String(j.message || ''))) j.code = 572006;
    if (!r.status) return { ok: false, to: num, message: 'Could not reach Twilio — ' + (r.error || 'no answer') };
    return { ok: false, to: num, code: j.code, message: explain(j.code, (j.message ? 'Twilio: ' + j.message : 'Twilio answered ' + r.status)) };
  }
  async function status(msgSid) {
    const k = conf();
    if (!k.sid || !k.token) return { ok: false, message: k.why || 'The SMS Gateway is not set up.' };
    if (!/^(SM|MM)[0-9a-f]{32}$/i.test(String(msgSid || ''))) return { ok: false, message: 'Not a Twilio message id.' };
    const r = await twilio('GET', '/Messages/' + encodeURIComponent(msgSid) + '.json', null, k);
    if (r.status !== 200 || !r.json) return { ok: false, message: 'Twilio answered ' + (r.status || 'nothing') };
    const j = r.json;
    return { ok: true, sid: j.sid, status: j.status, to: j.to, code: j.error_code || null,
      message: j.error_code ? explain(j.error_code, j.error_message) : '', price: j.price, segments: Number(j.num_segments) || 1 };
  }

  /* ---- routes: anybody signed in may send (as anybody may send the mail a screen sends); 300 an hour each ---- */
  const sent = new Map();
  function overLimit(key, n) {
    const now = Date.now(), l = (sent.get(key) || []).filter((t) => now - t < 3600000);
    for (let i = 0; i < n; i++) l.push(now);
    sent.set(key, l);
    return l.length > (Number(process.env.CRM_SMS_HOURLY) || 300);
  }
  app.get('/api/sms/status', checkApiKey, (req, res) => {
    if (!signedInUser(req)) return res.status(401).json({ ok: false });
    const k = conf();
    res.json({ ok: true, ready: k.ready, trial: !!(k.ready && k.trial), message: k.why, from: k.service ? 'Messaging Service ' + k.service.slice(0, 6) + '…' : k.from });
  });
  app.post('/api/sms/send', checkApiKey, async (req, res) => {
    const user = signedInUser(req);
    if (!user) return res.status(401).json({ ok: false, message: 'Sign in first.' });
    const b = req.body || {};
    if (overLimit(String(user.email || user.id || ''), 1)) return res.status(429).json({ ok: false, message: 'That is more SMS than BOSS sends for one person in an hour. Try again later.' });
    const r = await send(b.to, b.body);
    /* the process log: who, to where (the last four digits), what happened — never the text */
    console.log('[sms] ' + (user.email || user.id) + ' → …' + String(r.to || b.to || '').slice(-4) + ' ' + (r.ok ? 'accepted ' + r.sid : 'refused: ' + String(r.message).slice(0, 120)));
    res.json(r);
  });
  app.get('/api/sms/message/:sid', checkApiKey, async (req, res) => {
    if (!signedInUser(req)) return res.status(401).json({ ok: false });
    res.json(await status(req.params.sid));
  });

  return { send, status, conf, e164 };
}

module.exports = { install, e164, WHY, TRIAL_TEMPLATE };
