/* THE PARTNER JOURNEY'S SERVER HALF.

   Three things the browser cannot do for itself, because they have to
   happen whether or not anybody has the CRM open:

   1. The session reminders. Two days before a webinar, every prospect
      registered for it is written to twice a day, and 24 hours before it
      they get the joining link. A reminder that waits for somebody to open
      a tab is not a reminder.
   2. The ARN / EUIN expiry warnings. From six months before an onboarded
      partner's ARN or EUIN runs out, their RM is told once a week, and the
      partner is written to.
   3. The prospect's own form. The acknowledgement email carries a link to
      the registration form, filled in with what is on file; the prospect
      corrects it, adds to it and sends it back, and it lands on their
      record. It has no account behind it, so it is served on its token.

   4. Partner Onboarding's documents and reviews. A partner's PAN, cheque
      and signed agreement are kept on the server, outside the public
      folder, and are served only to a signed-in session. A recurring
      review that falls overdue is put in its owner's bell once a day.

   Everything is read from and written to the same store as the rest of
   the CRM, and every write is published, so an open screen redraws. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const IST_OFFSET_MIN = 330;
const DAY = 86400000;

/* The wording the server sends when the firm has not written its own.
   The same text the CRM ships in Setup › Email Templates, which is where
   the firm edits it. */
const DEFAULT_TEMPLATES = {
  pjAck: {subject: 'Welcome — you are registered for {Webinar}',
    body: 'Dear {Name},\n\nThank you for registering for "{Webinar}" on {Date} at {Time}. You are now part of our community.\n\nPlease take two minutes to check the details you gave us and tell us a little more about yourself:\n\n{FormLink}\n\nWe will send you reminders before the session, and the joining link 24 hours before it starts.\n\n{Signature}'},
  pjReminder: {subject: 'Reminder: {Webinar} on {Date}',
    body: 'Dear {Name},\n\nThis is a reminder that you are registered for "{Webinar}".\n\n📅 Date: {Date}\n⏰ Time: {Time}\n\nThe session is {DaysToGo} away. The joining link will reach you 24 hours before it starts.\n\nWe look forward to seeing you there.\n\n{Signature}'},
  pjJoiningLink: {subject: 'Your joining link for {Webinar} — {Date}',
    body: 'Dear {Name},\n\n"{Webinar}" starts in 24 hours.\n\n📅 Date: {Date}\n⏰ Time: {Time}\n🔗 Joining Link: {JoiningLink}\n\nPlease join a few minutes early.\n\n{Signature}'},
  pjVerifyRequest: {subject: 'To verify: {What} — {Name}',
    body: 'Dear {VerifierName},\n\n{SubmittedBy} has put in {What} for {Name}, and it is waiting for you:\n\n{Details}\n\nPlease check it and approve it, or send it back with a comment: {Link}\n\nIt does not move to the next step until it is approved.\n\n{Signature}'},
  pjArnExpiry: {subject: 'Your {What} expires on {ExpiresOn}',
    body: 'Dear {Name},\n\nYour {What} ({Number}) is valid until {ExpiresOn} — {DaysLeft} days from today.\n\nPlease start the renewal now so your work as a partner is not interrupted, and send us the renewed details once you have them.\n\n{Signature}'},
};

function fill(str, vars) {
  return String(str || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
}
function uid(prefix) {
  return prefix + '-' + Math.random().toString(36).slice(2, 7).toUpperCase() + Date.now().toString().slice(-4);
}
function pjName(r) { return r ? ((r.firstName || '') + ' ' + (r.lastName || '')).trim() || r.id : ''; }

/* "7:00 PM", "7 pm", "19:00" — the webinar's time is typed, so it is read
   leniently. Nothing readable is taken as 10 in the morning, which is the
   hour a session with no time is most likely to be. */
function parseClock(text) {
  const s = String(text || '').trim().toLowerCase();
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/);
  if (!m) return { h: 10, m: 0, known: false };
  let h = Number(m[1]); const mi = Number(m[2] || 0);
  const ampm = (m[3] || '').replace(/\./g, '');
  if (ampm === 'pm' && h < 12) h += 12;
  if (ampm === 'am' && h === 12) h = 0;
  if (h > 23 || mi > 59) return { h: 10, m: 0, known: false };
  return { h, m: mi, known: true };
}
// A date and a clock time in India, as a moment.
function istMoment(ymd, h, m) {
  const p = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!p) return null;
  return Date.UTC(Number(p[1]), Number(p[2]) - 1, Number(p[3]), h, m) - IST_OFFSET_MIN * 60000;
}
function istYmd(ms) { return new Date(ms + IST_OFFSET_MIN * 60000).toISOString().slice(0, 10); }
function fmtDate(ymd) {
  const p = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!p) return String(ymd || '');
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(p[2]) - 1];
  return Number(p[3]) + ' ' + mon + ' ' + p[1];
}
function fmtClock(c) {
  const h12 = ((c.h + 11) % 12) + 1;
  return h12 + ':' + String(c.m).padStart(2, '0') + ' ' + (c.h < 12 ? 'AM' : 'PM');
}
// The ISO week a moment falls in, in India: "2026-W43".
function isoWeek(ms) {
  const d = new Date(istYmd(ms) + 'T00:00:00Z');
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d - first) / DAY - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return d.getUTCFullYear() + '-W' + String(week).padStart(2, '0');
}

function pjSettings(config) {
  const s = (config && config.partnerJourney) || {};
  const times = String(s.reminderTimes || '10:00, 18:00').split(',').map((x) => x.trim()).filter(Boolean)
    .map(parseClock).filter((c) => c.known);
  return {
    autoReminders: s.autoReminders !== 'No',
    reminderDays: Math.max(0, Math.min(7, Number(s.reminderDaysBefore === undefined || s.reminderDaysBefore === '' ? 2 : s.reminderDaysBefore) || 0)),
    reminderTimes: times.length ? times : [{ h: 10, m: 0 }, { h: 18, m: 0 }],
    linkHours: Math.max(1, Number(s.linkHoursBefore) || 24),
    expiryAlerts: s.expiryAlerts !== 'No',
    expiryEmail: s.expiryEmailPartner !== 'No',
    expiryMonths: Math.max(1, Number(s.expiryMonths) || 6),
  };
}

/* What is owed to each webinar at a given moment: the reminder slots that
   have come round, and the joining-link mail. A slot is only sent within
   six hours of its time, so a server that was down for a day does not
   wake up and send the whole of yesterday at once. */
const CATCH_UP_MS = 6 * 3600000;
function dueSlots(w, s, now) {
  const clock = parseClock(w.time);
  const start = istMoment(w.date, clock.h, clock.m);
  if (!start || now >= start) return [];
  const out = [];
  if (s.autoReminders) {
    for (let k = s.reminderDays; k >= 1; k--) {
      const day = istYmd(start - k * DAY);
      s.reminderTimes.forEach((t) => {
        const at = istMoment(day, t.h, t.m);
        if (at < start && now >= at && now < at + CATCH_UP_MS) {
          out.push({ key: 'rem:' + w.id + ':' + day + 'T' + String(t.h).padStart(2, '0') + String(t.m).padStart(2, '0'),
            kind: 'reminder', at, daysToGo: k });
        }
      });
    }
    /* The joining link is owed until the session starts, not only for
       six hours: somebody acknowledged late still needs it to get in. */
    const linkAt = start - s.linkHours * 3600000;
    if (now >= linkAt && now < start) {
      out.push({ key: 'link:' + w.id, kind: 'link', at: linkAt });
    }
  }
  return out.map((x) => Object.assign(x, { start, clock }));
}

// Who still has a session to come: registered, and not yet past it.
const AWAITING_SESSION = ['registered', 'acknowledged', 'remindersSent', 'sessionDay'];

/* The reminder a prospect missed. Somebody acknowledged after the first
   reminder went out would otherwise wait for the next slot, or never get
   one; they get one now, once, and their stage moves with it. Nothing is
   owed before the first slot, or once the joining link is due. */
function lateReminder(w, s, now, p) {
  if (!s.autoReminders || p.ppsStage !== 'acknowledged') return null;
  const clock = parseClock(w.time);
  const start = istMoment(w.date, clock.h, clock.m);
  if (!start || now >= start - s.linkHours * 3600000) return null;
  let missed = 0;
  for (let k = s.reminderDays; k >= 1; k--) {
    const day = istYmd(start - k * DAY);
    s.reminderTimes.forEach((t) => {
      const at = istMoment(day, t.h, t.m);
      if (at < start && at <= now) missed = Math.max(missed, k);
    });
  }
  if (!missed) return null;
  const prefix = 'rem:' + w.id + ':';
  if (Object.keys(p.pjSent || {}).some((k) => k.indexOf(prefix) === 0)) return null;
  const daysToGo = Math.max(1, Math.ceil((start - now) / DAY));
  return { key: prefix + 'late', kind: 'reminder', at: now, daysToGo, start, clock };
}

/* THE WEEKLY LIVE MASTER CLASS (05-12-2026). It is held every Saturday at
   11:00 AM. Whoever registers before 11:30 AM on a Saturday is in that
   Saturday's session; from 11:30 AM it is the next Saturday's — so Saturday
   11:30 AM to the next Saturday 11:30 AM is one session. The day, time and
   cut-off can be changed in config.ppsWeekly. */
function weeklySettings(config) {
  const w = (config && config.ppsWeekly) || {};
  const day = Number.isInteger(w.day) && w.day >= 0 && w.day <= 6 ? w.day : 6;
  return { day, time: String(w.time || '11:00 AM'), cutoff: String(w.cutoff || '11:30 AM'), title: String(w.title || 'Live Master Class') };
}
function weeklySessionDate(now, config) {
  const s = weeklySettings(config);
  const cut = parseClock(s.cutoff);
  const today = istYmd(now);
  const dow = new Date(today + 'T00:00:00Z').getUTCDay();
  let ymd = istYmd(now + ((s.day - dow + 7) % 7) * DAY);
  if (now >= istMoment(ymd, cut.h, cut.m)) ymd = istYmd(istMoment(ymd, 12, 0) + 7 * DAY);
  return ymd;
}
/* SOUTH OR NOT (05-12-2026). A registration from a South Indian city or
   state goes to the South RM (Anjali Sharma), every other one to Bhavana
   Singh. Both names and the list of places can be changed in
   config.ppsRegionRouting. */
const SOUTH_PLACES = ['tamil nadu', 'tamilnadu', 'karnataka', 'kerala', 'andhra pradesh', 'andhra', 'telangana', 'puducherry', 'pondicherry',
  'chennai', 'madras', 'bengaluru', 'bangalore', 'hyderabad', 'secunderabad', 'kochi', 'cochin', 'ernakulam', 'thiruvananthapuram', 'trivandrum',
  'coimbatore', 'madurai', 'mysuru', 'mysore', 'mangaluru', 'mangalore', 'visakhapatnam', 'vizag', 'vijayawada', 'tiruchirappalli', 'trichy',
  'salem', 'tirupati', 'warangal', 'hubli', 'hubballi', 'dharwad', 'belgaum', 'belagavi', 'kozhikode', 'calicut', 'thrissur', 'guntur', 'nellore',
  'kurnool', 'erode', 'tiruppur', 'tirupur', 'vellore', 'thanjavur', 'tirunelveli', 'kollam', 'kannur', 'davanagere', 'shivamogga', 'shimoga',
  'udupi', 'karimnagar', 'nizamabad', 'rajahmundry', 'rajamahendravaram', 'kakinada', 'kadapa', 'anantapur', 'hosur', 'nagercoil', 'kanyakumari',
  'palakkad', 'alappuzha', 'kottayam', 'kalaburagi', 'gulbarga', 'ballari', 'bellary', 'tumakuru', 'tumkur', 'khammam', 'ongole', 'eluru',
  'dindigul', 'karur', 'namakkal', 'cuddalore', 'kanchipuram', 'thoothukudi', 'tuticorin', 'sivaganga', 'devakottai', 'karaikudi', 'ooty', 'vidyagiri'];
function regionRouting(config) {
  const r = (config && config.ppsRegionRouting) || {};
  const extra = Array.isArray(r.southPlaces) ? r.southPlaces : String(r.southPlaces || '').split(',');
  return { southRm: String(r.southRm || 'Anjali Sharma'), otherRm: String(r.otherRm || 'Bhavana Singh'),
    places: SOUTH_PLACES.concat(extra.map((x) => String(x).trim().toLowerCase()).filter(Boolean)) };
}
function isSouth(places, ...where) {
  const text = ' ' + where.map((x) => String(x || '').toLowerCase().replace(/[^a-z]+/g, ' ')).join(' ') + ' ';
  return places.some((p) => text.indexOf(' ' + p.replace(/[^a-z]+/g, ' ').trim() + ' ') >= 0);
}

function install(deps) {
  const { app, storeList, storeValue, putList, writeToDisk, sendMail, checkApiKey, dataDir, now: clock } = deps;
  const nowMs = () => (clock ? clock() : Date.now());

  function template(config, key) {
    const t = ((config && config.mailTemplates) || {})[key];
    return (t && (t.subject || t.body)) ? t : DEFAULT_TEMPLATES[key];
  }
  /* The same switches the CRM's own letters obey: email outflow as a
     whole, email for the module, and the one template. A letter that is
     held is still written down, with why. */
  function heldBecause(config, module, key) {
    if (config && config.mailOutflow === false) return 'Email outflow is switched off in Setup › Email Sending.';
    if (((config && config.mailModuleOff) || {})[module]) return 'Email for ' + module + ' is switched off in Setup › Email Templates.';
    if (((config && config.mailTemplatesOff) || {})[key]) return 'The template ' + key + ' is switched off in Setup › Email Templates.';
    return '';
  }
  function firmName(config) { return ((config && config.company) || {}).name || 'Freedom LifeX'; }
  function sign(body, config) {
    const firm = firmName(config);
    return String(body).indexOf('{Signature}') >= 0
      ? String(body).split('{Signature}').join('Warm regards,\n' + firm)
      : String(body) + '\n\nWarm regards,\n' + firm;
  }
  function send(to, subject, body) {
    return new Promise((resolve) => {
      sendMail({ to, subject, body }, null, (status, json) => resolve({ ok: !!(json && json.ok), message: (json && json.message) || '' }));
    });
  }
  /* One letter, sent or not, and the line that says what became of it. */
  async function letter(o) {
    const config = o.config;
    const tpl = template(config, o.key);
    const subject = fill(tpl.subject, o.vars);
    const body = sign(fill(tpl.body, o.vars), config);
    let status, note;
    const held = heldBecause(config, o.module, o.key);
    if (held) { status = 'Held'; note = held + ' Nothing was sent; this is the letter that would have gone.'; }
    else if (!o.to) { status = 'Not Sent'; note = 'No email address on this record — nothing was sent.'; }
    else {
      const r = await send(o.to, subject, body);
      status = r.ok ? 'Sent' : (/connector|configured|set up|switched off|From address/i.test(r.message) ? 'Not Sent' : 'Failed');
      note = r.message;
    }
    return { id: uid('COM'), clientId: null, leadId: null, channel: 'Email', direction: 'Outbound', status,
      statusNote: note || '', subject, body, html: false, address: o.to || '', refId: o.refId || '',
      module: o.module, recordId: o.recordId, label: o.label, at: new Date(nowMs()).toISOString(), by: 'Automation' };
  }

  /* ---------- the reminders ---------- */
  async function runReminders(now) {
    const config = storeValue('config', {}) || {};
    const s = pjSettings(config);
    /* A session that Webinar Management runs (webinars.js) sends its own code, join link and
       reminders to its registrants, so PPS does not write to them a second time. */
    const webinars = storeList('partnerWebinars').filter((w) => w && !w.deletedAt && w.date && w.managedBy !== 'webinars');
    if (!webinars.length) return { sent: 0, letters: 0 };
    const prospects = storeList('partnerProspects');
    const comms = [], patches = [];
    let moved = 0;
    for (const w of webinars) {
      const slots = dueSlots(w, s, now);
      /* A referred prospect has no webinar to wait for (see the PPS
         blueprint): no reminders, no joining link, no stage moved. */
      const regs = prospects.filter((p) => p && !p.deletedAt && p.webinarId === w.id
        && !String(p.referralCode || '').trim()
        && AWAITING_SESSION.includes(p.ppsStage || 'registered'));
      /* Once the session has begun, whoever was still waiting for a
         reminder is at the session too: the RM marks who attended. */
      const clock = parseClock(w.time);
      const start = istMoment(w.date, clock.h, clock.m);
      if (s.autoReminders && start && now >= start) {
        for (const p of regs) {
          if (!['acknowledged', 'remindersSent'].includes(p.ppsStage)) continue;
          p.ppsStage = 'sessionDay';
          moved++;
          patches.push({ id: p.id, key: 'held:' + w.id, to: 'sessionDay', label: 'Session started (automatic)' });
        }
        continue;
      }
      const owed = [];
      slots.forEach((slot) => regs.forEach((p) => owed.push({ slot, p })));
      if (!slots.some((x) => x.kind === 'reminder')) {
        regs.forEach((p) => { const late = lateReminder(w, s, now, p); if (late) owed.push({ slot: late, p }); });
      }
      for (const { slot, p } of owed) {
        if ((p.pjSent || {})[slot.key]) continue;
        const vars = { Name: pjName(p), FirstName: p.firstName || '', Webinar: w.title || 'the session',
          Date: fmtDate(w.date), Time: w.time || fmtClock(slot.clock), FirmName: firmName(config),
          DaysToGo: slot.daysToGo === 1 ? '1 day' : slot.daysToGo + ' days', JoiningLink: w.joiningLink || '(the link will follow)' };
        const key = slot.kind === 'link' ? 'pjJoiningLink' : 'pjReminder';
        const label = slot.kind === 'link' ? 'Joining link (automatic)' : 'Session reminder (automatic)';
        comms.push(await letter({ config, key, vars, to: p.email, module: 'PPS', recordId: p.id, label, refId: w.id }));
        /* A WhatsApp registration is written to on WhatsApp as well. No
           WhatsApp delivery is wired into BOSS yet, so the message is
           recorded as owed rather than pretended. */
        if (p.commChannel === 'WhatsApp') {
          comms.push({ id: uid('COM'), clientId: null, leadId: null, channel: 'WhatsApp', direction: 'Outbound',
            status: 'Not Sent', statusNote: 'WhatsApp delivery is not connected yet — send this one by hand.',
            subject: label, body: fill(template(config, key).body, vars).split('{Signature}').join(''),
            address: p.mobile || '', module: 'PPS', recordId: p.id, label, refId: w.id,
            at: new Date(now).toISOString(), by: 'Automation' });
        }
        /* And the stage follows what has gone out. Somebody still at
           Registered has not been acknowledged yet, which is a person's
           step, so they are written to but not moved. */
        const to = slot.kind === 'link'
          ? (['acknowledged', 'remindersSent'].includes(p.ppsStage) ? 'sessionDay' : null)
          : (p.ppsStage === 'acknowledged' ? 'remindersSent' : null);
        if (to) {
          p.ppsStage = to;
          moved++;
        }
        patches.push({ id: p.id, key: slot.key, to, label });
      }
    }
    if (!patches.length) return { sent: 0, letters: 0, moved };
    /* Applied to the list as it stands now, not as it stood before the
       letters went: a CRM tab may have saved in the meantime, and its
       write is not this one's to undo. */
    const fresh = storeList('partnerProspects');
    const at = new Date(now).toISOString();
    patches.forEach((x) => {
      const r = fresh.find((q) => q && q.id === x.id);
      if (!r) return;
      r.pjSent = Object.assign({}, r.pjSent, { [x.key]: at });
      if (x.to && r.ppsStage !== x.to) {
        r.ppsStage = x.to;
        r.blueprintHistory = (r.blueprintHistory || []).concat([{ state: x.to, at, by: 'Automation', via: x.label }]);
      }
    });
    putList('partnerProspects', fresh);
    putList('communications', storeList('communications').concat(comms));
    writeToDisk();
    return { sent: comms.filter((c) => c.status === 'Sent').length, letters: comms.length, moved };
  }

  /* ---------- the ARN / EUIN expiry warnings ---------- */
  async function runExpiry(now) {
    const config = storeValue('config', {}) || {};
    const s = pjSettings(config);
    if (!s.expiryAlerts) return { notified: 0 };
    const partners = storeList('pjPartners');
    const week = isoWeek(now);
    const today = istYmd(now);
    const notes = [], comms = [], marks = [];
    for (const p of partners) {
      if (!p || p.deletedAt || p.pmsStage !== 'onboarded') continue;
      for (const [what, num, until] of [['ARN', p.arn, p.arnValidTo], ['EUIN', p.euin, p.euinValidTo]]) {
        if (!until || !/^\d{4}-\d{2}-\d{2}/.test(until)) continue;
        const end = istMoment(until, 0, 0);
        const warnFrom = new Date(until + 'T00:00:00Z');
        warnFrom.setUTCMonth(warnFrom.getUTCMonth() - s.expiryMonths);
        if (today < warnFrom.toISOString().slice(0, 10)) continue;
        const key = what + ':' + until + ':' + week;
        if ((p.pjExpiryNotified || {})[key]) continue;
        marks.push({ id: p.id, key });
        const daysLeft = Math.ceil((end - now) / DAY);
        const gone = daysLeft <= 0;
        if (p.assignedTo) {
          notes.push({ id: uid('NTF'), at: new Date(now).toISOString(), userId: p.assignedTo,
            title: pjName(p) + '’s ' + what + (gone ? ' has expired' : ' expires on ' + fmtDate(until)),
            body: what + ' ' + (num || '') + (gone ? ' ran out on ' + fmtDate(until) + '.' : ' — ' + daysLeft + ' days left. You will be reminded every week until it is renewed.'),
            view: 'pms', arg: p.id, kind: 'arnExpiry', by: 'Automation' });
        }
        if (s.expiryEmail && !gone) {
          comms.push(await letter({ config, key: 'pjArnExpiry', to: p.email, module: 'PMS', recordId: p.id,
            label: what + ' expiry reminder (automatic)',
            vars: { Name: pjName(p), What: what, Number: num || '', ExpiresOn: fmtDate(until), DaysLeft: String(daysLeft),
              FirmName: firmName(config) } }));
        }
      }
    }
    if (!marks.length) return { notified: 0 };
    const fresh = storeList('pjPartners');
    marks.forEach((x) => {
      const r = fresh.find((q) => q && q.id === x.id);
      if (r) r.pjExpiryNotified = Object.assign({}, r.pjExpiryNotified, { [x.key]: new Date(now).toISOString() });
    });
    putList('pjPartners', fresh);
    if (notes.length) putList('notifications', storeList('notifications').concat(notes));
    if (comms.length) putList('communications', storeList('communications').concat(comms));
    writeToDisk();
    return { notified: notes.length, letters: comms.length };
  }

  /* ---------- Partner Onboarding: overdue reviews ----------
     Once a day, the owner of every review past its date hears about it,
     until it is done. */
  function runReviews(now) {
    const today = istYmd(now);
    const list = storeList('pjReviews');
    const pob = storeList('pjOnboarding');
    const notes = [];
    const marks = [];
    for (const r of list) {
      if (!r || r.deletedAt || r.status === 'Completed' || r.status === 'Cancelled') continue;
      if (!r.dueDate || String(r.dueDate) >= today) continue;
      if ((r.overdueNotified || {})[today]) continue;
      const p = pob.find((x) => x && x.id === r.pobId) || {};
      const who = r.assignedTo || p.assignedTo;
      marks.push(r.id);
      if (!who) continue;
      notes.push({ id: uid('NTF'), at: new Date(now).toISOString(), userId: who,
        title: (r.kind || 'Review') + ' for ' + (pjName(p) || 'a partner') + ' is overdue',
        body: 'It was due on ' + fmtDate(r.dueDate) + '. Record it in POB › Reviews.',
        view: 'pob', arg: p.id || '', kind: 'pobReview', by: 'Automation' });
    }
    if (!marks.length) return { overdue: 0 };
    const fresh = storeList('pjReviews');
    marks.forEach((id) => {
      const r = fresh.find((x) => x && x.id === id);
      if (r) r.overdueNotified = Object.assign({}, r.overdueNotified, { [today]: new Date(now).toISOString() });
    });
    putList('pjReviews', fresh);
    if (notes.length) putList('notifications', storeList('notifications').concat(notes));
    writeToDisk();
    return { overdue: notes.length };
  }

  let running = false;
  async function tick(at) {
    if (running) return { busy: true };
    running = true;
    try {
      const now = at || nowMs();
      const reminders = await runReminders(now);
      const expiry = await runExpiry(now);
      const reviews = runReviews(now);
      return { reminders, expiry, reviews, at: new Date(now).toISOString() };
    } catch (e) {
      console.error('Partner Journey run failed:', e);
      return { error: e.message };
    } finally { running = false; }
  }
  /* A change that may make a letter due now (a prospect acknowledged or
     put on a webinar, a webinar moved) runs the clock at once, so the
     stage moves while the RM is still looking at it, not up to five
     minutes later. Off when the clock is (the tests name each moment). */
  const autorun = process.env.CRM_PJ_AUTORUN !== 'off';
  let nudged = null;
  function nudge() {
    if (!autorun || nudged) return;
    nudged = setTimeout(() => { nudged = null; tick(); }, 1500);
    nudged.unref && nudged.unref();
  }
  // The test runner turns the clock off and names each moment itself.
  if (autorun) {
    const every = Number(process.env.CRM_PJ_TICK_MS) || 5 * 60000;
    setTimeout(() => tick(), 20000).unref();
    setInterval(() => tick(), every).unref();
  }

  /* Run it now — from Setup, and from the tests, which name the moment
     rather than wait two days for it. */
  app.post('/api/partner-journey/run', checkApiKey, async (req, res) => {
    if (req.body && req.body.nudge) { nudge(); return res.set('Cache-Control', 'no-store').json({ ok: true }); }
    const at = req.body && req.body.at ? Date.parse(req.body.at) : null;
    res.set('Cache-Control', 'no-store').json(await tick(Number.isFinite(at) ? at : null));
  });

  /* ---------- the prospect's own form ---------- */
  const FORM_FIELDS = [
    { k: 'firstName', l: 'First Name', req: 1 },
    { k: 'lastName', l: 'Last Name' },
    { k: 'mobile', l: 'Mobile', req: 1, vk: 'mobile' },
    { k: 'email', l: 'Email', vk: 'email' },
    { k: 'city', l: 'City' },
    { k: 'occupation', l: 'Occupation' },
    { k: 'dob', l: 'Date of Birth', t: 'date' },
    { k: 'qualification', l: 'Highest Qualification' },
    { k: 'experience', l: 'Experience in financial products', t: 'select',
      opts: ['None', 'Less than 1 year', '1–3 years', 'More than 3 years'] },
    { k: 'interest', l: 'What interests you about becoming a partner?', t: 'textarea' },
  ];
  // Written back onto the prospect; the rest is kept with the answers.
  const ON_RECORD = ['firstName', 'lastName', 'mobile', 'email', 'city', 'occupation'];
  function prospectByToken(token) {
    if (!token || typeof token !== 'string' || token.length < 16) return null;
    return storeList('partnerProspects').find((p) => p && !p.deletedAt && p.ackFormToken === token) || null;
  }
  app.get('/api/public/pps-form', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const p = prospectByToken(String(req.query.token || ''));
    if (!p) return res.status(404).json({ ok: false, message: 'This link is not valid any more.' });
    const config = storeValue('config', {}) || {};
    const w = storeList('partnerWebinars').find((x) => x && x.id === p.webinarId) || null;
    const values = Object.assign({}, (p.ackForm && p.ackForm.answers) || {});
    FORM_FIELDS.forEach((f) => { if (values[f.k] === undefined && p[f.k] !== undefined) values[f.k] = p[f.k]; });
    res.json({ ok: true, firm: firmName(config), name: pjName(p), fields: FORM_FIELDS, values,
      webinar: w ? { title: w.title || '', date: fmtDate(w.date), time: w.time || '' } : null,
      submittedAt: p.ackFormSubmittedAt || null });
  });
  app.post('/api/public/pps-form', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const token = String(req.query.token || '');
    const list = storeList('partnerProspects');
    const p = list.find((x) => x && !x.deletedAt && x.ackFormToken === token && token.length >= 16);
    if (!p) return res.status(404).json({ ok: false, message: 'This link is not valid any more.' });
    const given = (req.body && req.body.answers) || {};
    const answers = {};
    for (const f of FORM_FIELDS) {
      let v = given[f.k] === undefined || given[f.k] === null ? '' : String(given[f.k]).trim().slice(0, 2000);
      if (f.req && !v) return res.status(400).json({ ok: false, message: f.l + ' is needed.' });
      if (v && f.vk === 'mobile' && !/^[6-9]\d{9}$/.test(v.replace(/\D/g, '').slice(-10))) {
        return res.status(400).json({ ok: false, message: 'That mobile number does not look right — 10 digits, please.' });
      }
      if (v && f.vk === 'mobile') v = v.replace(/\D/g, '').slice(-10);
      if (v && f.vk === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
        return res.status(400).json({ ok: false, message: 'That email address does not look right.' });
      }
      if (v && f.opts && !f.opts.includes(v)) v = '';
      answers[f.k] = v;
    }
    const at = new Date().toISOString();
    const before = {};
    ON_RECORD.forEach((k) => { before[k] = p[k]; if (answers[k] !== '') p[k] = answers[k]; });
    const again = !!p.ackFormSubmittedAt;
    p.ackForm = { answers, submittedAt: at };
    p.ackFormSubmittedAt = at;
    p.ackFormHistory = (p.ackFormHistory || []).concat([{ at, what: again ? 'Re-submitted' : 'Submitted' }]);
    putList('partnerProspects', list);
    const changed = ON_RECORD.filter((k) => answers[k] !== '' && String(before[k] || '') !== answers[k]);
    putList('auditLog', storeList('auditLog').concat([{ id: uid('AUD'), at, by: 'Prospect', module: 'PPS', recordId: p.id,
      action: 'Registration form ' + (again ? 're-submitted' : 'submitted'),
      details: changed.map((k) => ({ field: k, oldValue: String(before[k] || ''), newValue: answers[k] })) }]));
    if (p.assignedTo) {
      putList('notifications', storeList('notifications').concat([{ id: uid('NTF'), at, userId: p.assignedTo,
        title: 'Registration form ' + (again ? 're-submitted' : 'submitted') + ' by ' + pjName(p),
        body: 'It is on the prospect now.', view: 'pps', arg: p.id, kind: 'submission', by: 'Prospect' }]));
    }
    writeToDisk();
    nudge();
    res.json({ ok: true });
  });

  /* ---------- A prospect from the Freedom Gurukul website ----------
     The "Register for Live Master Class" page on freedomgurukul.in posts
     here, with no account behind it. It lands in PPS as a Registered
     prospect, exactly as if the team had typed it in, so the same
     acknowledgement / reminder flow picks it up. Only the website origins
     named in PARTNER_LEAD_ORIGINS may post (comma-separated; unset = the
     Freedom Gurukul domains), every field is trimmed and bounded, one
     address may post only a few times a minute, and a mobile number that is
     already a prospect is not added twice. */
  const PARTNER_LEAD_ORIGINS = String(process.env.PARTNER_LEAD_ORIGINS
    || 'https://freedomgurukul.in,https://www.freedomgurukul.in,https://freedomgurukul.com,https://www.freedomgurukul.com')
    .split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  const leadHits = new Map();
  function leadCors(req, res) {
    const origin = String(req.headers.origin || '').replace(/\/+$/, '');
    const allowed = PARTNER_LEAD_ORIGINS.includes('*') || (origin && PARTNER_LEAD_ORIGINS.includes(origin));
    if (origin && allowed) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.set('Access-Control-Allow-Headers', 'Content-Type');
      res.set('Access-Control-Max-Age', '600');
    }
    return allowed;
  }
  function leadThrottled(req) {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    const t = clock ? clock() : Date.now();
    const hits = (leadHits.get(ip) || []).filter((x) => t - x < 60000);
    hits.push(t);
    leadHits.set(ip, hits);
    if (leadHits.size > 5000) leadHits.clear();
    return hits.length > 6;
  }
  const txt = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 120);
  app.options('/api/public/partner-prospect', (req, res) => {
    if (!leadCors(req, res)) return res.status(403).end();
    res.status(204).end();
  });
  app.post('/api/public/partner-prospect', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!leadCors(req, res)) return res.status(403).json({ ok: false, message: 'This website is not allowed to send registrations.' });
    if (leadThrottled(req)) return res.status(429).json({ ok: false, message: 'Too many requests. Please try again in a minute.' });
    const b = req.body || {};
    if (b.website) return res.json({ ok: true });            // the form's hidden spam trap
    const name = txt(b.name, 80);
    const mobile = String(b.mobile || '').replace(/\D/g, '').slice(-10);
    const email = txt(b.email, 120);
    const city = txt(b.city, 60);
    const occupation = txt(b.occupation, 80);
    const wrong = [];
    if (name.length < 2) wrong.push('Please enter your full name.');
    if (!/^[6-9]\d{9}$/.test(mobile)) wrong.push('Please enter a valid 10-digit mobile number.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) wrong.push('Please enter a valid email.');
    if (wrong.length) return res.status(400).json({ ok: false, message: wrong.join(' ') });

    const list = storeList('partnerProspects');
    const at = new Date(clock ? clock() : Date.now()).toISOString();
    const source = txt(b.source, 60) || 'Freedom Gurukul website — Live Master Class';
    const same = list.find((p) => p && !p.deletedAt && String(p.mobile || '').replace(/\D/g, '').slice(-10) === mobile);
    if (same) {
      same.websiteRegistrations = (same.websiteRegistrations || []).concat([{ at, source, email, city, occupation }]).slice(-20);
      putList('partnerProspects', list);
      writeToDisk();
      return res.json({ ok: true, already: true });
    }
    const parts = name.split(' ');
    const state = txt(b.state, 60);
    /* The partner code the visitor came with (a referral link or the code
       typed in). It names the partner who referred them (not their mentor,
       who is set in PMS after onboarding); it is kept apart from referralCode,
       which in PPS means a referred prospect with no webinar to attend. */
    const mentorCode = txt(b.referralCode || b.referral || b.ref || b.partnerCode, 40).replace(/\s+/g, '').toUpperCase();
    const r = {
      id: uid('PPS'), createdAt: at, createdBy: 'Website',
      firstName: parts[0], lastName: parts.slice(1).join(' '),
      mobile, email, city, occupation,
      commChannel: 'Email', source, ppsSource: 'Website',
      notes: 'Registered on the Freedom Gurukul website (Live Master Class).',
      ppsStage: 'registered',
      blueprintHistory: [{ state: 'registered', at, by: 'Website' }],
    };
    if (state) r.state = state;
    if (mentorCode) r.mentorCode = mentorCode;
    const nowAt = clock ? clock() : Date.now();
    const config = storeValue('config', {}) || {};
    const team = storeList('team').filter((t) => t && t.id && !t.deletedAt && !/inactive|left|disabled|deactivated/i.test(String(t.status || 'Active')));
    const audit = [{ field: 'name', oldValue: '', newValue: pjName(r) }, { field: 'source', oldValue: '', newValue: source }];

    /* 1. This week's session: the Saturday it falls in, made if it is not there yet. */
    const ws = weeklySettings(config);
    const day = weeklySessionDate(nowAt, config);
    const webinars = storeList('partnerWebinars');
    let w = webinars.find((x) => x && !x.deletedAt && x.date === day && (x.autoWeekly || /master\s*class/i.test(String(x.title || ''))))
      || webinars.find((x) => x && !x.deletedAt && x.date === day);
    if (!w) {
      const before = webinars.filter((x) => x && !x.deletedAt && x.autoWeekly && x.date < day).sort((a, c) => String(c.date).localeCompare(String(a.date)))[0] || {};
      w = { id: uid('WEB'), title: ws.title, date: day, time: ws.time, autoWeekly: true, createdAt: at, createdBy: 'Automation',
        joiningLink: before.joiningLink || '', paymentLink: before.paymentLink || '', registrationLink: before.registrationLink || '',
        notes: 'Made by itself for the weekly Live Master Class (every Saturday, 11:00 AM).' };
      webinars.push(w);
      putList('partnerWebinars', webinars);
    }
    r.webinarId = w.id;
    audit.push({ field: 'webinar', oldValue: '', newValue: (w.title || 'Session') + ' — ' + fmtDate(w.date) });

    /* 2. The RM: South to one, everyone else to the other. */
    const rr = regionRouting(config);
    const south = isSouth(rr.places, city, state);
    const rmName = south ? rr.southRm : rr.otherRm;
    const key = (v) => String(v || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const rm = team.find((t) => key(t.name) === key(rmName));
    if (rm) { r.assignedTo = rm.id; if (rm.branch) r.branch = rm.branch; }
    r.region = south ? 'South' : 'Other';
    audit.push({ field: 'RM', oldValue: '', newValue: rm ? rm.name + ' (' + r.region + ')' : rmName + ' — not found on the team' });

    list.push(r);
    putList('partnerProspects', list);
    writeToDisk();
    res.json({ ok: true, id: r.id });

    /* 3. The acknowledgement, at once; then 4. a DST for the RM. After the
       reply, so the website is not kept waiting on the mail server. */
    (async () => {
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
      r.ackFormToken = crypto.randomBytes(18).toString('base64url');
      const clockOf = parseClock(w.time);
      const vars = { Name: pjName(r), FirstName: r.firstName || '', Webinar: w.title || 'the session', Date: fmtDate(w.date),
        Time: w.time || fmtClock(clockOf), FirmName: firmName(config), RMName: rm ? rm.name : rmName,
        FormLink: proto + '://' + req.get('host') + '/partner-form?pf=' + encodeURIComponent(r.ackFormToken) };
      let mail;
      try { mail = await letter({ config, key: 'pjAck', vars, to: email, module: 'PPS', recordId: r.id, label: 'Acknowledgement (automatic)', refId: w.id }); }
      catch (e) { mail = { status: 'Failed', statusNote: e.message }; }
      const fresh = storeList('partnerProspects');
      const p = fresh.find((x) => x && x.id === r.id) || r;
      p.ackFormToken = r.ackFormToken;
      const t2 = new Date(clock ? clock() : Date.now()).toISOString();
      if (mail.status === 'Sent' && (p.ppsStage || 'registered') === 'registered') {
        p.ppsStage = 'acknowledged';
        p.blueprintHistory = (p.blueprintHistory || []).concat([{ state: 'acknowledged', transition: 'ackEmailT', at: t2, by: 'Automation',
          note: 'Acknowledgement email sent by itself on registration' }]);
      }
      p.ackAuto = { at: t2, status: mail.status, note: mail.statusNote || '' };
      putList('partnerProspects', fresh);
      if (mail.id) putList('communications', storeList('communications').concat([mail]));
      const tasks = storeList('tasks');
      const task = { id: uid('DST'), taskType: 'PPS Follow-up', assignTo: rm ? rm.id : '', assignedDate: istYmd(nowAt), dueDate: istYmd(nowAt + DAY),
        urgencyLevel: 'High', overallStatus: 'Not Started', createdBy: 'Automation', createdAt: t2, assignedBy: 'Automation',
        sourceType: 'pps', sourceId: r.id, sourceModule: 'PPS',
        description: 'Website registration: call ' + pjName(r) + ' (' + mobile + (city ? ', ' + city : '') + ') about the ' + (w.title || 'session')
          + ' on ' + fmtDate(w.date) + ' at ' + (w.time || '') + '. Acknowledgement email: ' + (mail.status === 'Sent' ? 'sent' : (mail.status || 'not sent') + (mail.statusNote ? ' — ' + mail.statusNote : '')) + '.' };
      tasks.push(task);
      putList('tasks', tasks);
      audit.push({ field: 'acknowledgement', oldValue: '', newValue: mail.status || '' }, { field: 'DST', oldValue: '', newValue: task.id });
      putList('auditLog', storeList('auditLog').concat([{ id: uid('AUD'), at, by: 'Website', module: 'PPS', recordId: r.id, action: 'Create', details: audit }]));
      writeToDisk();
      nudge();
    })().catch((e) => console.error('PPS website registration follow-up failed:', e.message));
  });

  /* ---------- Partner Onboarding: the partner's documents ----------
     Kept beside the data file, never under public/, and handed out only
     to a request that carries the CRM's key. The file goes in as base64 in
     a JSON body, which the server already takes up to 25 MB of. */
  const DOC_DIR = path.join(dataDir || path.join(__dirname, 'data'), 'partner-docs');
  const DOC_TYPES = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp',
    'application/msword': '.doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx' };
  const DOC_MAX = 5 * 1024 * 1024;
  app.post('/api/partner-docs', checkApiKey, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const b = req.body || {};
    const mime = String(b.mime || '');
    if (!DOC_TYPES[mime]) return res.status(400).json({ ok: false, message: 'Only PDF, PNG, JPG, WEBP or Word files can be uploaded.' });
    const raw = String(b.data || '').replace(/^data:[^,]*,/, '');
    const buf = Buffer.from(raw, 'base64');
    if (!buf.length) return res.status(400).json({ ok: false, message: 'The file is empty.' });
    if (buf.length > DOC_MAX) return res.status(400).json({ ok: false, message: 'The file is larger than 5 MB.' });
    let id;
    try { id = storeDoc(buf, mime, b.name); } catch (e) {
      return res.status(500).json({ ok: false, message: 'The file could not be stored: ' + e.message });
    }
    res.json({ ok: true, id, size: buf.length });
  });
  /* Shared with the partner's own pages (partner-portal.js), which keep
     their files in the same place. `extra` is written into the file's
     note, so a file can say which record it was uploaded for. */
  function storeDoc(buf, mime, name, extra) {
    const id = 'PDF-' + crypto.randomBytes(12).toString('hex');
    fs.mkdirSync(DOC_DIR, { recursive: true });
    fs.writeFileSync(path.join(DOC_DIR, id + DOC_TYPES[mime]), buf);
    fs.writeFileSync(path.join(DOC_DIR, id + '.json'), JSON.stringify(Object.assign({ id, mime, name: String(name || 'document').slice(0, 200),
      size: buf.length, at: new Date().toISOString() }, extra || {})));
    return id;
  }
  function docMeta(id) {
    if (!/^PDF-[0-9a-f]{24}$/.test(String(id || ''))) return null;
    try { return JSON.parse(fs.readFileSync(path.join(DOC_DIR, id + '.json'), 'utf8')); } catch (e) { return null; }
  }
  function sendDoc(res, id) {
    const meta = docMeta(id);
    const file = meta && path.join(DOC_DIR, id + (DOC_TYPES[meta.mime] || ''));
    if (!file || !fs.existsSync(file)) return res.status(404).json({ ok: false, message: 'No such document.' });
    res.set('Content-Type', meta.mime);
    res.set('Content-Disposition', 'inline; filename="' + String(meta.name).replace(/["\\\r\n]/g, '_') + '"');
    res.set('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(file).pipe(res);
  }
  app.get('/api/partner-docs/:id', checkApiKey, (req, res) => {
    res.set('Cache-Control', 'no-store');
    sendDoc(res, String(req.params.id || ''));
  });


  /* ---------- Webinar Management → PPS (19-12-2026) ----------
     A registration for a webinar run in Webinar Management (webinars.js) is a partner prospect:
     it lands in PPS like a website registration does — one prospect per mobile (or email), the
     RM by the PPS region rule, a PPS follow-up task — on the session the webinar is mirrored to
     in PPS's own list. The webinar module sends the code, the join link and the reminders, so
     PPS sends no acknowledgement and no reminders of its own for that session; its events move
     the prospect's stage instead (verified, joined, attended). */
  const AT_SESSION = ['registered', 'acknowledged', 'remindersSent', 'sessionDay'];
  const digits10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);
  const lower = (v) => String(v || '').trim().toLowerCase();
  function mirrorSession(w) {
    const list = storeList('partnerWebinars');
    const start = new Date(w.startsAt || Date.now()).getTime();
    const ist = new Date(start + IST_OFFSET_MIN * 60000);
    const fields = { title: String(w.title || 'Webinar'), date: istYmd(start),
      time: fmtClock({ h: ist.getUTCHours(), m: ist.getUTCMinutes() }), bossWebinarId: w.id, managedBy: 'webinars' };
    let m = list.find((x) => x && !x.deletedAt && x.bossWebinarId === w.id);
    if (!m) {
      m = Object.assign({ id: uid('WEB'), createdAt: new Date(nowMs()).toISOString(), createdBy: 'Webinar Management',
        notes: 'Run in Webinar Management (' + w.id + '): registrations, the code, the personal join links, reminders and attendance are kept there.' }, fields);
      list.push(m);
      putList('partnerWebinars', list);
    } else if (Object.keys(fields).some((k) => m[k] !== fields[k])) {
      Object.assign(m, fields);
      putList('partnerWebinars', list);
    }
    return m;
  }
  function webinarProspect(o) {
    const at = new Date(nowMs()).toISOString();
    const config = storeValue('config', {}) || {};
    const w = o.webinar || {};
    const session = mirrorSession(w);
    const list = storeList('partnerProspects');
    const mobile = digits10(o.mobile), email = lower(o.email);
    const live = list.filter((p) => p && !p.deletedAt);
    let r = (mobile && live.find((p) => digits10(p.mobile) === mobile)) || (email && live.find((p) => lower(p.email) === email)) || null;
    const entry = { at, webinarId: w.id, title: w.title || '', registrationId: o.registrationId || '', source: o.source || '' };
    if (r) {
      // Already in PPS: the same prospect, with this registration added to what is known of them.
      if (r.webinarRegistrations && r.webinarRegistrations.some((x) => x.registrationId && x.registrationId === entry.registrationId))
        return { id: r.id, created: false, assignedTo: r.assignedTo || '', branch: r.branch || '', matchedOn: digits10(r.mobile) === mobile ? 'mobile' : 'email' };
      r.webinarRegistrations = (r.webinarRegistrations || []).concat([entry]).slice(-20);
      if (!r.email && email) r.email = String(o.email || '').trim();
      if (!r.city && o.city) r.city = o.city;
      // Still waiting for a session: this webinar is the one they are coming to.
      if (!r.webinarId || AT_SESSION.includes(r.ppsStage || 'registered')) r.webinarId = session.id;
      r.updatedAt = at;
      putList('partnerProspects', list);
      putList('auditLog', storeList('auditLog').concat([{ id: uid('AUD'), at, by: 'Webinar Management', module: 'PPS', recordId: r.id, action: 'Edit',
        details: [{ field: 'webinar registration', oldValue: '', newValue: (w.title || 'Webinar') + ' (' + w.id + ', ' + (o.registrationId || '') + ')' }] }]));
      writeToDisk();
      return { id: r.id, created: false, assignedTo: r.assignedTo || '', branch: r.branch || '', matchedOn: digits10(r.mobile) === mobile ? 'mobile' : 'email' };
    }
    const parts = String(o.name || '').trim().split(/\s+/);
    r = { id: uid('PPS'), createdAt: at, createdBy: 'Webinar Management',
      firstName: parts[0] || '', lastName: parts.slice(1).join(' '), mobile, email: String(o.email || '').trim(), city: o.city || '', occupation: o.occupation || '',
      commChannel: 'Email', source: 'Webinar: ' + (w.title || ''), ppsSource: 'Webinar / Event',
      notes: 'Registered for the webinar "' + (w.title || '') + '" (' + w.id + ')' + (o.source ? ' from ' + o.source : '') + '. Registration ' + (o.registrationId || '') + '.',
      ppsStage: 'registered', blueprintHistory: [{ state: 'registered', at, by: 'Webinar Management' }],
      webinarId: session.id, webinarRegistrations: [entry] };
    const mentor = String(o.referralCode || '').replace(/\s+/g, '').toUpperCase().slice(0, 40);
    if (mentor) r.mentorCode = mentor;
    const team = storeList('team').filter((t) => t && t.id && !t.deletedAt && !/inactive|left|disabled|deactivated/i.test(String(t.status || 'Active')));
    const rr = regionRouting(config);
    const south = isSouth(rr.places, o.city, o.state);
    const rmName = south ? rr.southRm : rr.otherRm;
    const key = (v) => String(v || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const rm = team.find((t) => key(t.name) === key(rmName));
    if (rm) { r.assignedTo = rm.id; if (rm.branch) r.branch = rm.branch; }
    r.region = south ? 'South' : 'Other';
    list.push(r);
    putList('partnerProspects', list);
    const tasks = storeList('tasks');
    const task = { id: uid('DST'), taskType: 'PPS Follow-up', assignTo: rm ? rm.id : '', assignedDate: istYmd(nowMs()), dueDate: istYmd(nowMs() + DAY),
      urgencyLevel: 'High', overallStatus: 'Not Started', createdBy: 'Automation', createdAt: at, assignedBy: 'Automation',
      sourceType: 'pps', sourceId: r.id, sourceModule: 'PPS',
      description: 'Webinar registration: call ' + pjName(r) + ' (' + mobile + (r.city ? ', ' + r.city : '') + ') about "' + (w.title || 'the webinar') + '" on '
        + fmtDate(session.date) + ' at ' + session.time + '. The code, the join link and the reminders are emailed by Webinar Management.' };
    tasks.push(task);
    putList('tasks', tasks);
    putList('auditLog', storeList('auditLog').concat([{ id: uid('AUD'), at, by: 'Webinar Management', module: 'PPS', recordId: r.id, action: 'Create',
      details: [{ field: 'name', oldValue: '', newValue: pjName(r) }, { field: 'webinar', oldValue: '', newValue: (w.title || '') + ' (' + w.id + ')' },
        { field: 'RM', oldValue: '', newValue: rm ? rm.name + ' (' + r.region + ')' : rmName + ' — not found on the team' }, { field: 'DST', oldValue: '', newValue: task.id }] }]));
    writeToDisk();
    return { id: r.id, created: true, assignedTo: r.assignedTo || '', branch: r.branch || '', matchedOn: '' };
  }
  /* What happened at the webinar, on the prospect: verified → acknowledged; joined → session day;
     the attendance once it is known. A stage only moves forward, and only while the prospect is
     still waiting for the session — what an RM has done since is not undone. */
  function webinarEvent(prospectId, ev) {
    const list = storeList('partnerProspects');
    const r = list.find((p) => p && p.id === prospectId && !p.deletedAt);
    if (!r) return false;
    const at = new Date(nowMs()).toISOString();
    const stage = r.ppsStage || 'registered';
    const order = AT_SESSION;
    const move = (to, note) => {
      if (order.indexOf(stage) < 0 || order.indexOf(to) <= order.indexOf(stage)) return;
      r.ppsStage = to;
      r.blueprintHistory = (r.blueprintHistory || []).concat([{ state: to, at, by: 'Webinar Management', note }]);
    };
    if (ev.type === 'verified') move('acknowledged', 'Email verified for "' + (ev.title || 'the webinar') + '"; the personal join link was emailed (Webinar Management).');
    else if (ev.type === 'reminder') move('remindersSent', 'Webinar reminder emailed (Webinar Management).');
    else if (ev.type === 'joined') move('sessionDay', 'Joined "' + (ev.title || 'the webinar') + '" with their personal link (Webinar Management).');
    else if (ev.type === 'attendance') {
      r.webinarAttendance = Object.assign({}, r.webinarAttendance, { [ev.webinarId]: { status: ev.status, minutes: ev.minutes, percentage: ev.percentage, at } });
      if (ev.minutes > 0) move('sessionDay', 'Attended "' + (ev.title || 'the webinar') + '": ' + ev.minutes + ' min (' + ev.percentage + '%).');
    } else return false;
    r.updatedAt = at;
    putList('partnerProspects', list);
    writeToDisk();
    return true;
  }
  const pps = { webinarProspect, webinarEvent, mirrorSession,
    find: (id) => storeList('partnerProspects').find((p) => p && p.id === id && !p.deletedAt) || null };

  return { pps, tick, dueSlots, parseClock, isoWeek, DEFAULT_TEMPLATES, newFormToken: () => crypto.randomBytes(18).toString('base64url'),
    docs: { store: storeDoc, meta: docMeta, send: sendDoc, types: DOC_TYPES, max: DOC_MAX }, letter, firmName };
}

module.exports = { install, DEFAULT_TEMPLATES, parseClock, dueSlots, pjSettings };
