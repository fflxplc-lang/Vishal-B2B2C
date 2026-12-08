/* AFTER PUNCHING IN, A CONFIRMATION ON SCREEN, LIKE PUNCHING OUT (21-11-2026). */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('punching in shows the card: the message, the time, first punch of the day', async () => {
    const r = await t.eval(async ()=>{
      DB.hrConfig = Object.assign({}, DB.hrConfig, {location: {required: false, note: ''}, weeklyOff: [], holidays: [],
        day: Object.assign({}, (DB.hrConfig || {}).day, {punchInFrom: '00:00', punchOutUntil: '23:59'})});
      window.hrClosedDayWhy = () => ''; window.hrIsSunday = () => false;
      DB.hrAttendance = []; await save('hrConfig'); await save('hrAttendance');
      await hrPunchIn();
      await new Promise(z=>setTimeout(z, 300));
      const d = document.getElementById('piDone');
      return {shown: !!d, text: d ? d.innerText : '', focused: document.activeElement && document.activeElement.id};
    });
    if(!r.shown || r.text.indexOf('Your punch-in has been successfully completed!') < 0 || !/Punched in at/i.test(r.text) || !/Date/i.test(r.text) || r.focused !== 'piDoneOk')
      throw new Error(JSON.stringify(r));
    if(t.dialogs.some(x=>/punch/i.test(x))) throw new Error('a browser alert was used as well: ' + t.dialogs.join(' | '));
    return r.text.replace(/\s+/g, ' ').slice(0, 170) + '…';
  });
  await t.step('"Got it" closes it; punching out then shows only the punch-out card', async () => {
    await t.page.click('#piDoneOk'); await t.wait(300);
    const r = await t.eval(async ()=>{
      const closed = !document.getElementById('piDone');
      await hrPunchOutNow(); await new Promise(z=>setTimeout(z, 300));
      const out = {closed, po: !!document.getElementById('poDone'), pi: !!document.getElementById('piDone')};
      document.getElementById('poDoneOk').click();
      return out;
    });
    if(!r.closed || !r.po || r.pi) throw new Error(JSON.stringify(r));
    return 'closed; the punch-out card alone after punching out';
  });
  await t.step('a punch-in that is refused shows no card, only the reason', async () => {
    await t.wait(400);
    const r = await t.eval(async ()=>{ await hrPunchIn(); await new Promise(z=>setTimeout(z, 300)); return !!document.getElementById('piDone'); });
    if(r) throw new Error('a card was shown for a refused punch-in');
    if(!t.dialogs.some(x=>/cannot punch in/i.test(x))) throw new Error('no reason given: ' + t.dialogs.join(' | '));
    return 'no card; "You cannot punch in now." with the reason';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
