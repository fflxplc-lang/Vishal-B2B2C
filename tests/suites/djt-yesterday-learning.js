/* DJT: YESTERDAY'S LEARNING & GROWTH, AS SHARED AT PUNCH-OUT (04-12-2026). Synthetic data only.
   Under yesterday's work on the DJT, the share given at Punch Out that day — learning source, growth
   impact in stars, remark, when it was shared — and, on a day with none, a plain "nothing shared".
   Another day's share is not shown. Set ZZ_SHOTS=<folder> to save a screenshot. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const r = await t.eval(async ()=>{
    const today = new Date().toISOString().slice(0, 10);
    const y = addInterval(today, -1, 'Days'), y2 = addInterval(today, -2, 'Days');
    DB.hrLearning = (DB.hrLearning || []).filter(x=>x.userId !== currentUser);
    DB.hrLearning.push({id: uid('HRL'), userId: currentUser, name: me().name, date: y, source: 'Client', impact: 4,
      remark: 'ZZ A client explained why SIP step-ups matter to them — I will ask about it in every review.', at: y + 'T13:05:00.000Z'});
    DB.hrLearning.push({id: uid('HRL'), userId: currentUser, name: me().name, date: y2, source: 'Team', impact: 2, remark: 'ZZ older day', at: y2 + 'T13:00:00.000Z'});
    await save('hrLearning');
    window._djt = {date: today, userId: currentUser};
    navigate('djt'); await new Promise(z=>setTimeout(z, 400));
    const el = document.getElementById('djtLearning');
    return {y, text: el ? el.innerText : '', inYesterday: !!(el && el.closest('.djt-col') === document.querySelectorAll('.djt-col')[0]),
      stars: el ? el.querySelectorAll('.lg-stars-ro i.on').length : 0};
  });
  await t.step('yesterday\'s punch-out share shows under yesterday\'s work', async () => {
    if(!r.inYesterday) throw new Error('not in the Yesterday card');
    if(!/Client/.test(r.text) || !/SIP step-ups/.test(r.text) || r.stars !== 4 || !/4 of 5/.test(r.text)) throw new Error(r.text);
    if(/older day/.test(r.text)) throw new Error('another day\'s share shown');
    if(process.env.ZZ_SHOTS){
      await t.page.evaluate(()=>document.getElementById('djtLearning').scrollIntoView({block: 'center'}));
      await t.page.mouse.move(5, 5);
      await t.page.locator('.djt-col').first().screenshot({path: require('path').join(process.env.ZZ_SHOTS, 'djt-yesterday-learning.png')});
    }
    return r.text.replace(/\s+/g, ' ').slice(0, 160);
  });
  await t.step('a day with no share says so', async () => {
    const txt = await t.eval(async ()=>{ window._djt.date = addInterval(window._djt.date, -3, 'Days'); render(); await new Promise(z=>setTimeout(z, 300));
      return (document.getElementById('djtLearning') || {}).innerText || ''; });
    if(!/Nothing shared at punch-out/.test(txt)) throw new Error(txt);
    return txt.replace(/\s+/g, ' ');
  });
});
