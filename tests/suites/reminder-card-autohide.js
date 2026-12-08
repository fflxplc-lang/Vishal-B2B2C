/* REMINDER CARDS GO BY THEMSELVES AFTER 3 SECONDS (04-12-2026). Synthetic data only.
   The "Scheduled: …" card at the bottom left disappears 3 seconds after it appears, without
   being marked read (it stays in the bell) and without coming back. While the pointer is on
   it, it stays, so its buttons can still be used. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const add = (title) => t.eval(async (title)=>{
    const n = {id: uid('NTF'), userId: currentUser, kind: 'dwt-reminder', title, body: 'ZZ due to start now (10:00).',
      at: new Date().toISOString(), meta: {source: 'manual', id: 'WA-ZZ', date: hrToday()}};
    DB.notifications.push(n); await save('notifications'); reminderToastSweep(); return n.id;
  }, title);
  const card = (id) => t.eval((id)=>!!document.querySelector('#remStack .rem-card[data-remid="' + id + '"]'), id);

  let first;
  await t.step('a card shows, then goes by itself after 3 seconds — still unread, and does not come back', async () => {
    first = await add('Scheduled: ZZ Branch Meeting');
    await t.wait(800);
    if(!(await card(first))) throw new Error('no card');
    await t.wait(3000);
    if(await card(first)) throw new Error('still on screen after 3.8 s');
    const r = await t.eval((id)=>{ reminderToastSweep(); const n = DB.notifications.find(x=>x.id === id);
      return {back: !!document.querySelector('#remStack .rem-card[data-remid="' + id + '"]'), read: !!n.readAt}; }, first);
    if(r.back) throw new Error('came back on the next sweep');
    if(r.read) throw new Error('marked read');
    return 'shown → gone after 3 s · not marked read · not shown again';
  });

  await t.step('a card under the pointer stays until the pointer leaves', async () => {
    const id = await add('Scheduled: ZZ Hover Check');
    await t.wait(300);
    await t.page.hover('#remStack .rem-card[data-remid="' + id + '"]');
    await t.wait(4000);
    if(!(await card(id))) throw new Error('went while the pointer was on it');
    await t.page.mouse.move(900, 50);
    await t.wait(1600);
    if(await card(id)) throw new Error('did not go once the pointer left');
    return 'held while hovered · gone after the pointer left';
  });

  await t.step('after a reload the card is not shown again', async () => {
    await t.home(); await t.wait(1000);
    if(await card(first)) throw new Error('shown again after reload');
    return 'not shown again';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
