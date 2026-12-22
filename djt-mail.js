'use strict';
/* THE DJT LETTERS AS EMAIL (09-12-2026).

   The 9 o'clock Daily Job Tracker letter, drawn as an email a person wants to open: the firm's teal and
   orange, its logo, a few large numbers at the top and the lists under them. Two letters are drawn here:

   - selfLetterHtml: a person's own day (the letter they always had; the same data, now laid out).
   - teamLetterHtml: one department of the people who report to a manager, directly or further down,
     one card per person.

   Email clients are not browsers: Outlook draws with Word, Gmail strips <style> blocks in places. So
   everything here is tables and inline styles, widths are fluid inside a 640px column (it narrows on a
   phone without a media query), the tiles are inline-blocks that wrap onto new lines on a narrow
   screen, and nothing depends on CSS a client may drop. The logo is attached to the mail itself
   (cid:), which Gmail and Outlook show without fetching anything from the web.

   Pure functions: nothing is read from the store here. server.js gathers the data (djtDayWork) and
   sends the mail. */

const C = {
  navy: '#164B5E', navy2: '#1E6B85', orange: '#F25C2A', orangeDeep: '#C2410C', orangeLight: '#FFF1E8',
  bg: '#F6F1EC', paper: '#FFFBF7', card: '#FFFFFF', line: '#EEE8E2', text: '#0A1931', muted: '#5F6B7A',
  ok: '#047857', okBg: '#ECFDF5', warn: '#B45309', warnBg: '#FFFBEB', bad: '#B91C1C',
};
const FONT = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nl = (v) => esc(v).replace(/\r?\n/g, '<br>');
const pct = (done, total) => (total ? Math.round((done / total) * 100) : 0);

/* Yesterday and today, counted the way the plain letter counts them. */
function summarise(was, now) {
  const done = was.filter((w) => w.done), open = was.filter((w) => !w.done && !w.cancelled), cancelled = was.filter((w) => w.cancelled);
  return { planned: was.length, done: done.length, open: open.length, cancelled: cancelled.length, today: now.length,
    doneList: done, openList: open, rate: pct(done.length, was.length) };
}
function rateColour(rate, planned) {
  if (!planned) return C.muted;
  return rate >= 80 ? C.ok : rate >= 50 ? C.warn : C.bad;
}

/* ---- pieces ---------------------------------------------------------------------------------------- */
function shell(o) {
  const pre = esc(o.preheader || '');
  return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="x-apple-disable-message-reformatting"><title>' + esc(o.title) + '</title>'
    + '<!--[if mso]><style>table,td,div,p,a,span{font-family:Segoe UI,Arial,sans-serif !important}</style><![endif]--></head>'
    + '<body style="margin:0;padding:0;background:' + C.bg + ';-webkit-text-size-adjust:100%;">'
    + '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">' + pre + '</div>'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + C.bg + ';">'
    + '<tr><td align="center" style="padding:24px 12px;">'
    + '<!--[if mso]><table role="presentation" width="640" cellpadding="0" cellspacing="0"><tr><td><![endif]-->'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;width:100%;background:' + C.card + ';border-radius:16px;overflow:hidden;border:1px solid ' + C.line + ';">'
    + header(o) + o.inner + footer(o)
    + '</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>';
}
function header(o) {
  const logo = o.logo
    ? '<img src="' + esc(o.logo) + '" alt="' + esc(o.firm) + '" height="40" style="display:block;height:40px;width:auto;max-width:180px;border:0;background:#FFFFFF;border-radius:8px;padding:6px 10px;">'
    : '<span style="' + FONT + 'font-size:22px;font-weight:700;color:#FFFFFF;letter-spacing:.3px;">' + esc(o.firm) + '</span>';
  return '<tr><td style="background:' + C.navy + ';padding:22px 28px 0 28px;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'
    + '<td valign="middle">' + logo + '</td>'
    + '<td valign="middle" align="right" style="' + FONT + 'font-size:12px;color:#CFE3EA;">' + esc(o.dateLabel) + '</td>'
    + '</tr></table></td></tr>'
    + '<tr><td style="background:' + C.navy + ';padding:18px 28px 24px 28px;">'
    + '<div style="' + FONT + 'font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:' + C.orange + ';font-weight:700;">' + esc(o.kicker) + '</div>'
    + '<div style="' + FONT + 'font-size:24px;line-height:30px;color:#FFFFFF;font-weight:700;margin-top:6px;">' + esc(o.title) + '</div>'
    + (o.subtitle ? '<div style="' + FONT + 'font-size:14px;line-height:20px;color:#CFE3EA;margin-top:6px;">' + esc(o.subtitle) + '</div>' : '')
    + '</td></tr>'
    + '<tr><td style="background:' + C.orange + ';height:4px;line-height:4px;font-size:0;">&nbsp;</td></tr>';
}
function footer(o) {
  const btn = o.site
    ? '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 18px auto;"><tr><td style="background:' + C.orange + ';border-radius:999px;">'
      + '<a href="' + esc(o.site) + '/#djt" style="' + FONT + 'display:inline-block;padding:12px 28px;font-size:14px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:999px;">Open DJT in BOSS</a>'
      + '</td></tr></table>'
    : '';
  return '<tr><td style="padding:8px 28px 28px 28px;" align="center">' + btn
    + '<div style="' + FONT + 'font-size:12px;line-height:18px;color:' + C.muted + ';">' + esc(o.footNote || 'Operations › DJT is where jobs are ticked off or carried forward.') + '</div>'
    + '<div style="' + FONT + 'font-size:12px;line-height:18px;color:' + C.muted + ';margin-top:10px;">' + esc(o.firm) + ' · BOSS</div>'
    + '</td></tr>';
}
function section(title, body, note) {
  return '<tr><td style="padding:22px 28px 0 28px;">'
    + '<div style="' + FONT + 'font-size:13px;letter-spacing:1px;text-transform:uppercase;color:' + C.navy + ';font-weight:700;border-bottom:2px solid ' + C.line + ';padding-bottom:8px;">'
    + esc(title) + (note ? '<span style="font-weight:400;text-transform:none;letter-spacing:0;color:' + C.muted + ';"> · ' + esc(note) + '</span>' : '') + '</div>'
    + body + '</td></tr>';
}
/* A row of number tiles. Inline-blocks, so on a phone they wrap two to a line instead of squeezing. */
function tiles(list) {
  const w = list.length > 4 ? 102 : 132;   // five fit one line of the 640px column; on a phone they wrap
  const cell = (t) => '<div style="display:inline-block;vertical-align:top;width:' + w + 'px;margin:10px 8px 0 0;background:' + (t.bg || C.paper) + ';border:1px solid ' + C.line + ';border-radius:12px;">'
    + '<div style="padding:12px 14px;' + FONT + '">'
    + '<div style="font-size:24px;line-height:28px;font-weight:700;color:' + (t.colour || C.text) + ';">' + esc(t.value) + '</div>'
    + '<div style="font-size:12px;line-height:16px;color:' + C.muted + ';margin-top:2px;">' + esc(t.label) + '</div></div></div>';
  return '<div style="font-size:0;line-height:0;">' + list.map(cell).join('') + '</div>';
}
/* Planned against done, as a bar. Two table cells, which every client draws. */
function bar(done, total) {
  const p = pct(done, total), col = rateColour(p, total);
  const fill = p > 0 ? '<td width="' + p + '%" style="background:' + col + ';height:10px;line-height:10px;font-size:0;border-radius:999px 0 0 999px;">&nbsp;</td>' : '';
  const rest = p < 100 ? '<td style="background:' + C.line + ';height:10px;line-height:10px;font-size:0;">&nbsp;</td>' : '';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px;border-radius:999px;overflow:hidden;"><tr>' + fill + rest + '</tr></table>'
    + '<div style="' + FONT + 'font-size:12px;color:' + C.muted + ';margin-top:6px;">Target (planned yesterday) <b style="color:' + C.text + ';">' + total + '</b>'
    + ' · Actual (done) <b style="color:' + col + ';">' + done + '</b> · <b style="color:' + col + ';">' + p + '%</b></div>';
}
const SRC_COLOUR = { DST: '#1E6B85', DWT: '#6D28D9', Meeting: '#0E7490', ARC: '#0E7490', RMS: '#BE185D', DBT: '#C2410C' };
function jobRows(list, empty) {
  if (!list.length) return '<div style="' + FONT + 'font-size:14px;color:' + C.muted + ';padding:12px 0;">' + esc(empty) + '</div>';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + list.map((w) => {
    const mark = w.done ? '<span style="color:' + C.ok + ';font-weight:700;">&#10003;</span>'
      : w.cancelled ? '<span style="color:' + C.bad + ';">&#10007;</span>' : '<span style="color:' + C.orange + ';font-weight:700;">&#9679;</span>';
    const status = w.done || w.cancelled ? '' : '<span style="display:inline-block;background:' + C.warnBg + ';color:' + C.warn + ';border-radius:999px;padding:2px 8px;font-size:11px;margin-left:6px;">' + esc(w.status) + '</span>';
    return '<tr><td valign="top" width="22" style="padding:10px 0;border-bottom:1px solid ' + C.line + ';' + FONT + 'font-size:14px;">' + mark + '</td>'
      + '<td valign="top" style="padding:10px 0;border-bottom:1px solid ' + C.line + ';' + FONT + '">'
      + '<div style="font-size:14px;line-height:20px;color:' + C.text + ';font-weight:600;">' + esc(w.title) + status + '</div>'
      + (w.detail ? '<div style="font-size:12px;line-height:17px;color:' + C.muted + ';">' + esc(w.detail) + '</div>' : '') + '</td>'
      + '<td valign="top" align="right" style="padding:10px 0 10px 8px;border-bottom:1px solid ' + C.line + ';' + FONT + 'white-space:nowrap;">'
      + '<span style="display:inline-block;font-size:11px;font-weight:700;color:#FFFFFF;background:' + (SRC_COLOUR[w.src] || C.navy2) + ';border-radius:6px;padding:2px 6px;">' + esc(w.src) + '</span>'
      + (w.time ? '<div style="font-size:12px;color:' + C.muted + ';margin-top:3px;">' + esc(w.time) + '</div>' : '') + '</td></tr>';
  }).join('') + '</table>';
}
/* The reflection: what went well, what to improve, what was learned. */
function reflection(entry, compact) {
  const rows = [
    ['Key achievements', entry.breakthrough, C.ok, C.okBg],
    ['Areas for improvement', entry.breakdown, C.warn, C.warnBg],
    ['Learning', entry.learning, C.navy2, '#EEF6F9'],
  ].filter((r) => r[1] && String(r[1]).trim());
  if (!rows.length) return compact ? '' : '<div style="' + FONT + 'font-size:14px;color:' + C.muted + ';padding:12px 0;">Nothing was written in the DJT reflection.</div>';
  return rows.map((r) => '<div style="margin-top:10px;background:' + r[3] + ';border-left:4px solid ' + r[2] + ';border-radius:8px;padding:10px 14px;' + FONT + '">'
    + '<div style="font-size:12px;font-weight:700;color:' + r[2] + ';text-transform:uppercase;letter-spacing:.5px;">' + esc(r[0]) + '</div>'
    + '<div style="font-size:14px;line-height:20px;color:' + C.text + ';margin-top:3px;">' + nl(String(r[1]).trim()) + '</div></div>').join('');
}
function profile(p) {
  const item = (l, v) => v ? '<td valign="top" style="padding:0 18px 0 0;' + FONT + '"><div style="font-size:11px;color:' + C.muted + ';text-transform:uppercase;letter-spacing:.5px;">' + esc(l) + '</div>'
    + '<div style="font-size:14px;color:' + C.text + ';font-weight:600;margin-top:2px;">' + esc(v) + '</div></td>' : '';
  return '<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:12px;"><tr>'
    + item('Employee', p.name) + item('Department', p.department) + item('Reporting manager', p.manager) + '</tr></table>';
}

/* ---- the person's own letter ---------------------------------------------------------------------- */
function selfLetterHtml(d) {
  const s = summarise(d.was, d.now);
  const inner = '<tr><td style="padding:24px 28px 0 28px;' + FONT + '">'
    + '<div style="font-size:16px;line-height:24px;color:' + C.text + ';">' + esc(d.greeting || 'Good morning') + ' <b>' + esc(d.firstName) + '</b>,</div>'
    + '<div style="font-size:14px;line-height:21px;color:' + C.muted + ';margin-top:4px;">Here is your day from the Daily Job Tracker.</div>'
    + profile(d.person) + '</td></tr>'
    + section('Performance summary', tiles([
      { value: s.done + ' / ' + s.planned, label: 'Done yesterday', colour: rateColour(s.rate, s.planned) },
      { value: s.rate + '%', label: 'Completion', colour: rateColour(s.rate, s.planned) },
      { value: s.open, label: 'Still open', colour: s.open ? C.warn : C.ok, bg: s.open ? C.warnBg : C.okBg },
      { value: s.today, label: 'Jobs today', colour: C.navy },
    ]) + bar(s.done, s.planned), d.ydayLabel)
    + section('Completed yesterday', jobRows(s.doneList, s.planned ? 'Nothing was completed.' : 'Nothing was on your list.'), s.done + ' done')
    + (s.open ? section('Still open', jobRows(s.openList, ''), 'carry these forward in DJT') : '')
    + section('Achievements & areas for improvement', reflection(d.entry))
    + section('Today', jobRows(d.now, 'Nothing is on your list yet.'), d.todayLabel + ' · ' + s.today + ' job' + (s.today === 1 ? '' : 's'));
  return shell({ title: 'Your day', kicker: 'Daily Job Tracker', subtitle: s.today + ' job' + (s.today === 1 ? '' : 's') + ' today · ' + s.done + ' of ' + s.planned + ' done yesterday',
    dateLabel: d.todayLabel, preheader: s.done + ' of ' + s.planned + ' done yesterday, ' + s.today + ' on today\'s list.',
    firm: d.firm, logo: d.logo, site: d.site, inner });
}

/* ---- a manager's letter for one department ------------------------------------------------------- */
function teamLetterHtml(d) {
  const rows = d.people.map((p) => Object.assign({ s: summarise(p.was, p.now) }, p));
  const tot = rows.reduce((a, r) => ({ planned: a.planned + r.s.planned, done: a.done + r.s.done, open: a.open + r.s.open, today: a.today + r.s.today }),
    { planned: 0, done: 0, open: 0, today: 0 });
  const rate = pct(tot.done, tot.planned);
  const th = (t, al) => '<th align="' + (al || 'left') + '" style="' + FONT + 'font-size:11px;color:' + C.muted + ';text-transform:uppercase;letter-spacing:.5px;font-weight:700;padding:8px 6px;border-bottom:2px solid ' + C.line + ';">' + t + '</th>';
  const td = (v, al, col) => '<td align="' + (al || 'left') + '" style="' + FONT + 'font-size:13px;color:' + (col || C.text) + ';padding:9px 6px;border-bottom:1px solid ' + C.line + ';">' + v + '</td>';
  const table = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px;"><tr>'
    + th('Employee') + th('Done', 'center') + th('%', 'center') + th('Open', 'center') + th('Today', 'center') + '</tr>'
    + rows.map((r) => '<tr>' + td('<b>' + esc(r.person.name) + '</b>' + (r.person.manager ? '<div style="font-size:11px;color:' + C.muted + ';">Reports to ' + esc(r.person.manager) + '</div>' : ''))
      + td(r.s.done + '/' + r.s.planned, 'center') + td('<b>' + r.s.rate + '%</b>', 'center', rateColour(r.s.rate, r.s.planned))
      + td(r.s.open, 'center', r.s.open ? C.warn : C.muted) + td(r.s.today, 'center') + '</tr>').join('') + '</table>';
  const cards = rows.map((r) => '<tr><td style="padding:18px 28px 0 28px;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ' + C.line + ';border-radius:14px;border-collapse:separate;">'
    + '<tr><td style="background:' + C.paper + ';border-radius:14px 14px 0 0;padding:14px 18px;border-bottom:1px solid ' + C.line + ';' + FONT + '">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'
    + '<td valign="middle"><div style="font-size:16px;font-weight:700;color:' + C.navy + ';">' + esc(r.person.name) + '</div>'
    + '<div style="font-size:12px;color:' + C.muted + ';margin-top:2px;">' + esc([r.person.designation, r.person.department, r.person.manager ? 'Reports to ' + r.person.manager : ''].filter(Boolean).join(' · ')) + '</div></td>'
    + '<td valign="middle" align="right" style="white-space:nowrap;"><span style="display:inline-block;font-size:13px;font-weight:700;color:#FFFFFF;background:' + rateColour(r.s.rate, r.s.planned) + ';border-radius:999px;padding:4px 12px;">'
    + r.s.done + '/' + r.s.planned + ' · ' + r.s.rate + '%</span></td></tr></table></td></tr>'
    + '<tr><td style="padding:4px 18px 16px 18px;">'
    + '<div style="' + FONT + 'font-size:12px;font-weight:700;color:' + C.ok + ';text-transform:uppercase;letter-spacing:.5px;margin-top:12px;">Completed yesterday (' + r.s.done + ')</div>'
    + jobRows(r.s.doneList, r.s.planned ? 'Nothing was completed.' : 'Nothing was on the list.')
    + (r.s.open ? '<div style="' + FONT + 'font-size:12px;font-weight:700;color:' + C.warn + ';text-transform:uppercase;letter-spacing:.5px;margin-top:14px;">Pending (' + r.s.open + ')</div>' + jobRows(r.s.openList, '') : '')
    + reflection(r.entry, true)
    + '<div style="' + FONT + 'font-size:12px;color:' + C.muted + ';margin-top:12px;">Today: <b style="color:' + C.text + ';">' + r.s.today + ' job' + (r.s.today === 1 ? '' : 's') + '</b>'
    + (r.now.length ? ' — ' + esc(r.now.slice(0, 4).map((w) => (w.time ? w.time + ' ' : '') + w.title).join(' · ')) + (r.now.length > 4 ? ' …' : '') : '') + '</div>'
    + '</td></tr></table></td></tr>').join('');
  const inner = '<tr><td style="padding:24px 28px 0 28px;' + FONT + '">'
    + '<div style="font-size:16px;line-height:24px;color:' + C.text + ';">' + esc(d.greeting || 'Good morning') + ' <b>' + esc(d.firstName) + '</b>,</div>'
    + '<div style="font-size:14px;line-height:21px;color:' + C.muted + ';margin-top:4px;">Yesterday in the Daily Job Tracker for the ' + esc(d.department) + ' people in your reporting line.</div></td></tr>'
    + section('Department performance', tiles([
      { value: rows.length, label: rows.length === 1 ? 'Person' : 'People', colour: C.navy },
      { value: tot.done + ' / ' + tot.planned, label: 'Done yesterday', colour: rateColour(rate, tot.planned) },
      { value: rate + '%', label: 'Completion', colour: rateColour(rate, tot.planned) },
      { value: tot.open, label: 'Pending', colour: tot.open ? C.warn : C.ok, bg: tot.open ? C.warnBg : C.okBg },
      { value: tot.today, label: 'Jobs today', colour: C.navy },
    ]) + bar(tot.done, tot.planned), d.ydayLabel)
    + section('Team at a glance', table)
    + '<tr><td style="padding:22px 28px 0 28px;"><div style="' + FONT + 'font-size:13px;letter-spacing:1px;text-transform:uppercase;color:' + C.navy + ';font-weight:700;border-bottom:2px solid ' + C.line + ';padding-bottom:8px;">Employee reports</div></td></tr>'
    + cards;
  return shell({ title: d.department + ' — team report', kicker: 'Team Daily Job Tracker', subtitle: rows.length + ' ' + (rows.length === 1 ? 'person' : 'people') + ' · ' + tot.done + ' of ' + tot.planned + ' done yesterday · ' + rate + '%',
    dateLabel: d.todayLabel, preheader: d.department + ': ' + tot.done + ' of ' + tot.planned + ' done yesterday across ' + rows.length + ' ' + (rows.length === 1 ? 'person' : 'people') + '.',
    firm: d.firm, logo: d.logo, site: d.site, inner,
    footNote: 'You receive this because these people report to you, directly or further down. Each department comes as its own email.' });
}

/* The same team letter as plain text, for clients that show no HTML. */
function teamLetterText(d) {
  const line = (w) => '    ' + (w.done ? '✓' : w.cancelled ? '✗' : '•') + ' ' + (w.time ? w.time + ' ' : '') + '[' + w.src + '] ' + w.title
    + (w.detail ? ' — ' + w.detail : '') + (w.done || w.cancelled ? '' : ' (' + w.status + ')');
  const out = [(d.greeting || 'Good morning') + ' ' + d.firstName + ',', '', 'Yesterday (' + d.ydayLabel + ') in the Daily Job Tracker for the ' + d.department + ' people in your reporting line.', ''];
  d.people.forEach((p) => {
    const s = summarise(p.was, p.now);
    out.push('■ ' + p.person.name + ' — ' + [p.person.designation, p.person.manager ? 'reports to ' + p.person.manager : ''].filter(Boolean).join(', '),
      '  ' + s.done + ' of ' + s.planned + ' done (' + s.rate + '%), ' + s.open + ' pending, ' + s.today + ' today');
    if (s.doneList.length) out.push('  Completed:', ...s.doneList.map(line));
    if (s.openList.length) out.push('  Pending:', ...s.openList.map(line));
    [['Key achievements', p.entry.breakthrough], ['Areas for improvement', p.entry.breakdown], ['Learning', p.entry.learning]]
      .filter((x) => x[1]).forEach((x) => out.push('  ' + x[0] + ': ' + String(x[1]).trim()));
    out.push('');
  });
  if (d.site) out.push('Open BOSS (' + d.site + ') › Operations › DJT.', '');
  out.push('— ' + d.firm);
  return out.join('\n');
}

module.exports = { selfLetterHtml, teamLetterHtml, teamLetterText, summarise };
