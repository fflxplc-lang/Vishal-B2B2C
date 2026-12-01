/* THE CORNER STILL SAYS WHAT A SAVE IS DOING (19-11-2026).
   The clash notice is gone; Saving…, Saved, Unsaved changes and Sync failed
   are not. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('Saving…, ✓ Saved, Sync failed show; a settled clash does not', async () => {
    const r = await t.eval(async ()=>{
      const el = () => document.getElementById('syncStatus');
      const text = () => { syncPaint(); return el() && !el().hidden ? el().innerText.trim() : ''; };
      const out = {};
      sync.inFlight++; out.saving = text(); sync.inFlight--;
      sync.savedAt = Date.now(); out.saved = text();
      (sync.failed.set ? sync.failed.set('zzKey', 1) : sync.failed.add('zzKey')); out.failed = text(); sync.failed.delete('zzKey');
      sync.savedAt = 0;
      sync.conflicts.push({key: 'clients', id: 'X', field: 'city', mine: 'a', theirs: 'b'}); out.clash = text(); sync.conflicts.pop();
      return out;
    });
    if(!/Saving/.test(r.saving) || !/Saved/.test(r.saved) || !/Sync failed/.test(r.failed) || /clash/i.test(r.clash)) throw new Error(JSON.stringify(r));
    return JSON.stringify(r);
  });
});
