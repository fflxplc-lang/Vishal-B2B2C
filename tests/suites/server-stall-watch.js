// The server says when it stopped answering and what it was doing (15-12-2026), on /api/load-stats.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('load-stats reports memory, stalls, GC pauses and slow requests — paths only', async () => {
    const r = await t.eval(async ()=>{
      await fetch('/api/public/patch?token=zzsecret', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'}).catch(()=>{});
      return (await (await fetch('/api/load-stats')).json()).server;
    });
    if(!r || !r.memoryMB || !(r.memoryMB.heapUsed > 0) || !Array.isArray(r.stalls) || !Array.isArray(r.gcPauses) || !Array.isArray(r.slowRequests))
      throw new Error(JSON.stringify(r));
    if(JSON.stringify(r).includes('zzsecret')) throw new Error('a link token was reported');
    return 'heap ' + r.memoryMB.heapUsed + ' MB of ' + r.memoryMB.heapLimit;
  });
});
