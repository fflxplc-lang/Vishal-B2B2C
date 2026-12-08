/* AFTER PUNCHING OUT, A CONFIRMATION ON SCREEN (18-11-2026).

   A card, not a browser alert: the firm's words, the time punched out and
   the day's hours. Punching out again says "again" and the time it replaced.
   The button, Esc or a click outside closes it. Nothing is shown when the
   punch-out is refused. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('punched in, then out: the confirmation shows the message, the time and the hours', async () => {
    const r = await t.eval(async ()=>{
      DB.hrConfig = Object.assign({}, DB.hrConfig, {location: {required: false, note: ''}, weeklyOff: [], holidays: [],
        day: Object.assign({}, (DB.hrConfig || {}).day, {punchInFrom: '00:00', punchOutUntil: '23:59'})});
      window.hrClosedDayWhy = () => ''; window.hrIsSunday = () => false;
      DB.hrAttendance = []; await save('hrConfig'); await save('hrAttendance');
      await hrPunchIn();
      await hrPunchOutNow();
      await new Promise(z=>setTimeout(z, 400));
      const d = document.getElementById('poDone');
      return {shown: !!d, text: d ? d.innerText : '', focused: document.activeElement && document.activeElement.id};
    });
    if(!r.shown) throw new Error('no confirmation');
    if(r.text.indexOf('Your punch-out has been successfully completed! If you have punched out accidentally, you can punch out again.') < 0) throw new Error('message: ' + r.text);
    if(!/Punched out at/i.test(r.text) || !/Worked today/i.test(r.text) || r.focused !== 'poDoneOk') throw new Error(JSON.stringify(r));
    if(t.dialogs.some(x=>/punch/i.test(x))) throw new Error('a browser alert was used as well: ' + t.dialogs.join(' | '));
    return r.text.replace(/\s+/g, ' ').slice(0, 160) + '…';
  });

  await t.step('"Got it" closes it', async () => {
    await t.page.click('#poDoneOk');
    await t.wait(300);
    if(await t.eval(()=>!!document.getElementById('poDone'))) throw new Error('still open');
    return 'closed';
  });

  await t.step('punching out again says so, with the time it replaced; Esc closes it', async () => {
    await t.wait(61000 - (Date.now() % 60000) + 500);        // into the next minute, so the two times differ
    const r = await t.eval(async ()=>{
      await hrPunchOutNow();
      await new Promise(z=>setTimeout(z, 400));
      const d = document.getElementById('poDone');
      return {text: d ? d.innerText : ''};
    });
    if(!/Punched out again/i.test(r.text) || !/was \d/.test(r.text)) throw new Error(r.text);
    await t.page.keyboard.press('Escape');
    await t.wait(300);
    if(await t.eval(()=>!!document.getElementById('poDone'))) throw new Error('Esc did not close it');
    return 'again, with the earlier time; Esc closed it';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
