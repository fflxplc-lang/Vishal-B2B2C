/* THE BLUEPRINT FORMS' TABLES FIT THEIR CARD, AND NO BOX COVERS ANOTHER (16-12-2026).

   Reported with a photo of the 7 Events input form on a laptop: a car loan with 5,00,000 outstanding showed
   "0" in Outstanding amount, though the total under it said ₹5,00,000; the table ran off the right of its
   card behind a scrollbar, with Remark cut off. The amount was there. The S / J column gave its dropdown
   92px, the searchable box that replaces a dropdown kept the 150px every picker gets by default, and the
   58px it spilled lay over the start of the amount. And headings held on one line (BALANCE MONTHS,
   OUTSTANDING AMOUNT *) widened their columns past what the box under them needs, so on a 1366px screen
   11 of the form's 18 tables were wider than their card or had a box spilling into the next column.

   This draws the three blueprint input forms (7 Events, FSL, GAB) at 1366 × 768 and measures where the
   browser put things: no box may run past its own cell, the Loans amount must show in full, S / J must be
   wide enough for "S - Single", and every 7 Events table but the insurance annexure (fifteen columns, which
   scrolls on any laptop) must fit its card. A picker sized by its page keeps to that size anywhere. */
const {suite} = require('../lib/harness');

const MEASURE = () => {
  const bad = [], wide = []; let n = 0;
  document.querySelectorAll('table').forEach(tb => {
    if(!tb.offsetParent) return; n++;
    const head = tb.tHead && tb.tHead.rows[0] ? Array.from(tb.tHead.rows[0].cells).slice(1, 4).map(c => c.textContent.trim().slice(0, 16)).join(' / ') : '?';
    tb.querySelectorAll('td').forEach(td => {
      const b = td.getBoundingClientRect();
      td.querySelectorAll('input:not(.pick-native),select:not(.pick-native),.pick').forEach(k => {
        const kb = k.getBoundingClientRect();
        if(kb.width && kb.right > b.right + 1) bad.push(head + ': a box runs ' + Math.round(kb.right - b.right) + 'px into the next column');
      });
    });
    const w = tb.closest('.table-wrap');
    const cols = tb.tHead && tb.tHead.rows[0] ? tb.tHead.rows[0].cells.length : 0;
    if(w && w.scrollWidth - w.clientWidth > 1 && cols < 14) wide.push(head + ' is ' + (w.scrollWidth - w.clientWidth) + 'px wider than its card');
  });
  return {n, bad: Array.from(new Set(bad)), wide};
};
const OPEN = async ({form, open}) => {
  const l = {id: uid('LMS'), firstName:'ZZ Fit', lastName: form, mobile:'9800000013', email:'zz.fit@zz.in', assignedTo: currentUser,
    branch: DB.config.branches[0], createdAt:new Date().toISOString(), transformationForm: form, dob:'1985-04-12'};
  initState('LMS', l); DB.leads.push(l); await save('leads');
  window[open](l.id, 'input');
  await new Promise(r => setTimeout(r, 900));
};

suite({viewport:{width:1366, height:768}}, async t => {
  await t.home();
  const page = t.page;

  t.section('7 Events, on a 1366px laptop');
  await t.step('the form opens', async () => { await t.eval(OPEN, {form:'7 Events', open:'openSevenEvents'}); await t.wait(400); });

  await t.step('a loan of 5,00,000 shows as 5,00,000, and S / J does not cover it', async () => {
    if(!await page.$('[data-sep="loans.0.out"]'))
      await t.eval(() => { const b = Array.from(document.querySelectorAll('button')).find(b => /Add loan/i.test(b.textContent)); b && b.click(); });
    await page.waitForSelector('[data-sep="loans.0.out"]', {timeout: 4000});
    await page.click('[data-sep="loans.0.out"]'); await page.keyboard.type('500000');
    await page.click('[data-sep="loans.0.emi"]'); await page.keyboard.type('10000');
    await t.wait(500);
    const r = await t.eval(() => {
      const amt = document.querySelector('[data-sep="loans.0.out"]'), sj = document.querySelector('[data-sep="loans.0.mode"]');
      const box = sj && (document.getElementById('pickbox_' + sj.id) || sj);
      const a = amt.getBoundingClientRect(), s = box.getBoundingClientRect();
      // what is drawn at the amount's first characters: the amount itself, or something on top of it
      const top = document.elementFromPoint(a.left + 14, a.top + a.height / 2);
      return {value: amt.value, sjRight: Math.round(s.right), amtLeft: Math.round(a.left), sjWidth: Math.round(s.width), onTop: top === amt};
    });
    if(r.value !== '5,00,000') throw new Error('the amount reads ' + JSON.stringify(r.value));
    if(r.sjRight > r.amtLeft) throw new Error('the S / J box runs ' + (r.sjRight - r.amtLeft) + 'px over the amount');
    if(!r.onTop) throw new Error('something is drawn over the start of the amount');
    if(r.sjWidth < 112) throw new Error('S / J is ' + r.sjWidth + 'px, too narrow for "S - Single"');
    return 'S / J ' + r.sjWidth + 'px, ending ' + (r.amtLeft - r.sjRight) + 'px before the amount';
  });

  await t.step('typing in an amount does not widen its table', async () => {
    const over = () => t.eval(() => { const w = document.querySelector('[data-sep="loans.0.out"]').closest('.table-wrap'); return w.scrollWidth - w.clientWidth; });
    await page.click('[data-sep="loans.0.emi"]');
    const typing = await over();
    await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await t.wait(300);
    const after = await over();
    if(typing > 1) throw new Error('with the cursor in EMI the table is ' + typing + 'px wider than its card');
    if(after > 1) throw new Error('the table is ' + after + 'px wider than its card');
  });
  await t.step('no box on the form runs into the next column, and every table but the insurance annexure fits its card', async () => {
    const r = await t.eval(MEASURE);
    if(r.bad.length) throw new Error(r.bad.length + ' spilling: ' + r.bad.slice(0, 4).join('; '));
    if(r.wide.length) throw new Error(r.wide.join('; '));
    return r.n + ' tables';
  });

  for(const [form, open] of [['FSL', 'openFsl'], ['GAB', 'openGab']]){
    t.section(form);
    await t.step(form + ': no box runs into the next column, and the tables fit their cards', async () => {
      await t.eval(OPEN, {form, open}); await t.wait(400);
      const r = await t.eval(MEASURE);
      if(r.bad.length) throw new Error(r.bad.length + ' spilling: ' + r.bad.slice(0, 4).join('; '));
      if(r.wide.length) throw new Error(r.wide.join('; '));
      return r.n + ' tables';
    });
  }

  t.section('anywhere');
  await t.step('a dropdown its page made narrow stays that narrow once it becomes searchable', async () => {
    const r = await t.eval(async () => {
      const d = document.createElement('div');
      d.innerHTML = '<table><tr><td><select id="zzNarrowPick" style="max-width:90px"><option value=""></option><option>S - Single</option><option>J - Joint</option></select></td><td><input id="zzNext" value="ZZ"></td></tr></table>';
      document.body.appendChild(d);
      await new Promise(r => setTimeout(r, 200));
      if(typeof pickPaint === 'function') pickPaint(d, 'd');
      await new Promise(r => setTimeout(r, 100));
      const box = document.getElementById('pickbox_zzNarrowPick');
      const out = box ? {w: Math.round(box.getBoundingClientRect().width), wrap: Math.round(box.parentNode.getBoundingClientRect().width)} : {none: true};
      d.remove();
      return out;
    });
    if(r.none) throw new Error('the dropdown was not made searchable');
    if(r.w > 90) throw new Error('its box is ' + r.w + 'px, past the 90px its page gave it');
    return r.w + 'px';
  });
});
