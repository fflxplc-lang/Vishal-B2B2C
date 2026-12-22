/* DST WORK IS YELLOW ON THE DWT (11-12-2026). Asked: "if any task comes through DST the colour code is yellow".
   A DST sub-task on the week took the light blue every locked block falls back to, so it read like a meeting.
   It is now yellow on the grid; meetings and a person's own slots keep their colours. Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  await t.step('a DST sub-task on the week is yellow; a meeting beside it is not', async () => {
    const r = await t.eval(async () => {
      const today = new Date().toISOString().slice(0, 10), now = new Date().toISOString();
      DB.tasks = DB.tasks.filter(x => !/^DST-ZZY/.test(x.id));
      DB.tasks.push({id: 'DST-ZZY0', taskType: 'Other', description: 'ZZ yellow parent', assignTo: currentUser, assignedDate: today, dueDate: today, overallStatus: 'Not Started', createdAt: now},
        {id: 'DST-ZZY1', taskType: 'Other', parentTaskId: 'DST-ZZY0', description: 'ZZ Check RTA File', assignTo: currentUser, assignedDate: today, dueDate: today,
          taskTime: '13:00', taskEndTime: '13:30', overallStatus: 'Not Started', createdAt: now});
      DB.meetings.push({id: uid('MTG'), subject: 'ZZ Yellow Meeting', scheduledDate: today, scheduledTime: '15:00', assignTo: currentUser, createdBy: currentUser, status: 'Scheduled', createdAt: now});
      await save('tasks'); await save('meetings');
      const blocks = dwtBlocks(currentUser, weekDates(weekStartOf(today)));
      const dst = blocks.find(b => b.sourceId === 'DST-ZZY1'), mtg = blocks.find(b => b.title === 'ZZ Yellow Meeting');
      dwtPointAt(today); navigate('dwt'); await new Promise(z => setTimeout(z, 500));
      const chip = [...document.querySelectorAll('.dwt-block')].find(el => /ZZ Check RTA File/.test(el.textContent));
      return {dst: dst && dst.colour, mtg: mtg && (mtg.colour || ''), bg: chip ? getComputedStyle(chip).backgroundColor : null};
    });
    if(r.dst !== '#FCE9A0') throw new Error('DST block colour: ' + JSON.stringify(r));
    if(r.mtg === '#FCE9A0') throw new Error('the meeting turned yellow too');
    if(r.bg !== 'rgb(252, 233, 160)') throw new Error('drawn as ' + r.bg);
    return 'DST sub-task drawn ' + r.bg + ' · the meeting keeps its own colour';
  });
});
