/* A SENTENCE IN A TABLE CELL CAN BE READ (08-12-2026).

   Reported: on Create DST, a sub-task's Task Description typed as a long sentence could not be read — a
   bare, narrow, single-line text box. A cell that holds a sentence (a description, a note, a message,
   details) is now a box that wraps and grows with what is typed; Enter does not add a line, so what is
   saved stays one line. Found on the way: a form's question list (table.form-grid) took the form's grid
   layout and drew its header beside its rows. */
const {suite} = require('../lib/harness');
const LONG = 'Need to prepare Bajaj Sorbh fixed deposit proposal for the client and share it on WhatsApp before the evening review call';
suite(async t => {
  await t.home();
  await t.step('Create DST: a long sub-task description wraps in full, and is kept as typed', async () => {
    const r = await t.eval(async (LONG)=>{
      window._pendingSubTasks = [{date: new Date().toISOString().slice(0, 10), desc: '', status: 'Not Started', time: '', endTime: ''}];
      navigate('dst', 'new'); await new Promise(z=>setTimeout(z, 300));
      const box = document.getElementById('pend_desc_0');
      box.focus(); box.value = LONG; box.dispatchEvent(new Event('input', {bubbles: true}));
      const ev = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}); box.dispatchEvent(ev);
      await new Promise(z=>setTimeout(z, 50));
      const lineH = parseFloat(getComputedStyle(box).lineHeight) || 18;
      const out = {tag: box.tagName, h: box.getBoundingClientRect().height, lineH, wraps: box.scrollWidth <= box.clientWidth + 1, hidden: box.scrollHeight - box.clientHeight,
        enterBlocked: ev.defaultPrevented, width: box.getBoundingClientRect().width};
      // what is typed survives a redraw (Add row)
      addPendingSubTaskRow(); await new Promise(z=>setTimeout(z, 300));
      out.kept = window._pendingSubTasks[0].desc; out.after = document.getElementById('pend_desc_0').value;
      window._pendingSubTasks = [];
      return out;
    }, LONG);
    if(r.tag !== 'TEXTAREA' || !r.wraps || r.hidden > 2 || r.h < r.lineH * 2) throw new Error('not readable: ' + JSON.stringify(r));
    if(r.width < 200) throw new Error('too narrow: ' + JSON.stringify(r));
    if(!r.enterBlocked) throw new Error('Enter adds a line');
    if(r.kept !== LONG || r.after !== LONG) throw new Error('not kept: ' + JSON.stringify(r));
    return 'textarea ' + Math.round(r.width) + 'px wide, ' + Math.round(r.h) + 'px tall, nothing hidden; kept across Add row';
  });
  await t.step('a form question list is drawn as a table, its details box wrapping', async () => {
    const r = await t.eval(async (LONG)=>{
      const c = document.getElementById('content');
      c.innerHTML = '<div class="card" style="max-width:1100px">' + formFieldHtml({t:'qalist', k:'zzq', l:'ZZ questions', opts:['ZZ first?', 'ZZ second?']}, {'ZZ first?': {answer: 'Yes', details: LONG}}) + '</div>';
      await new Promise(z=>setTimeout(z, 100));
      const tb = c.querySelector('table.form-grid'), d = c.querySelector('textarea.cell-text[id$="_d0"]');
      const head = tb.querySelector('thead').getBoundingClientRect(), body = tb.querySelector('tbody').getBoundingClientRect();
      return {display: getComputedStyle(tb).display, below: body.top >= head.bottom - 1, tag: d && d.tagName, value: d && d.value, hidden: d ? d.scrollHeight - d.clientHeight : 99, resize: d && getComputedStyle(d).resize};
    }, LONG);
    if(r.display !== 'table' || !r.below) throw new Error('layout: ' + JSON.stringify(r));
    if(r.value !== LONG || r.hidden > 2 || r.resize !== 'none') throw new Error('details box: ' + JSON.stringify(r));
    return 'display:table, rows under the header; details wrap in full';
  });
});
