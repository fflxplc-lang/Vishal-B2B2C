/* THE FASTER LOAD AND SAVE PATHS (04-12-2026). Synthetic data only.
   - a save that only adds rows (the audit log, the commonest save) stores exactly what the full path
     would: the same canonical JSON, with the rows in it
   - a browser holding a list is sent only the rows added since ("tails"), and its fingerprint check
     (bossTextHash) agrees with the server's
   - a reload after rows were added ends with them in the page
   - a batch read of more than 1,000 stores answers every one (it used to stop at 1,000) */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const rowId = 'AUD-ZZSPEED-' + Date.now();

  await t.step('an adds-only save stores canonical JSON with the new row in it', async () => {
    const r = await t.eval(async (id) => {
      DB.auditLog.push({id, module: 'CMS', recordId: 'CMS-ZZ1', action: 'ZZ Speed Check', by: currentUser, at: new Date().toISOString(), details: []});
      await save('auditLog');
      const j = await (await fetch('/api/storage/auditLog', {headers: apiHeaders()})).json();
      const text = j.value, rows = JSON.parse(text);
      return {canonical: text === JSON.stringify(rows), has: rows.some(x => x.id === id), stamped: !!(rows.find(x => x.id === id) || {})._mt};
    }, rowId);
    if(!r.canonical) throw new Error('stored text is not canonical JSON');
    if(!r.has) throw new Error('row not stored');
    if(!r.stamped) throw new Error('row has no _mt stamp');
    return 'canonical · row stored · stamped';
  });

  await t.step('a held list gets only its new rows, and the browser hash matches the server', async () => {
    const r = await t.eval(async () => {
      const post = (body) => fetch('/api/storage-batch', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify(body)}).then(x => x.json());
      const a = await post({keys: ['auditLog']});
      const held = a.values.auditLog;
      const hashOk = (await bossTextHash(held)) === a.hashes.auditLog;
      const id = 'AUD-ZZTAIL-' + Date.now();
      DB.auditLog.push({id, module: 'CMS', recordId: 'CMS-ZZ1', action: 'ZZ Tail Check', by: currentUser, at: new Date().toISOString(), details: []});
      await save('auditLog');
      const b = await post({keys: ['auditLog'], have: {auditLog: a.hashes.auditLog}, haveLen: {auditLog: held.length}});
      const tail = b.tails && b.tails.auditLog;
      const whole = tail ? held.slice(0, -1) + tail : null;
      return {hashOk, tail: !!tail, sentWhole: typeof (b.values || {}).auditLog === 'string', tailLen: tail ? tail.length : 0, heldLen: held.length,
        adds: whole ? (await bossTextHash(whole)) === b.hashes.auditLog && JSON.parse(whole).some(x => x.id === id) : false};
    });
    if(!r.hashOk) throw new Error('bossTextHash differs from the server fingerprint');
    if(!r.tail) throw new Error('no tail sent' + (r.sentWhole ? ' (whole list sent instead)' : ''));
    if(!r.adds) throw new Error('held copy + tail does not match the fingerprint or lacks the row');
    return 'hash agrees · tail ' + r.tailLen + ' chars instead of ' + r.heldLen + ' · result checks out';
  });

  await t.step('after a reload the added row is in the page', async () => {
    await t.home();
    await t.wait(400);
    const has = await t.eval((id) => (DB.auditLog || []).some(x => x.id === id), rowId);
    if(!has) throw new Error('row missing after reload');
    return 'row present after reload';
  });

  await t.step('a batch of 1,500 stores answers all 1,500', async () => {
    const n = await t.eval(async () => {
      const keys = Array.from({length: 1500}, (_, i) => 'zzSpeedMissing.' + i).concat(['auditLog']);
      const j = await fetch('/api/storage-batch', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({keys})}).then(x => x.json());
      return Object.keys(j.values || {}).length + (j.same || []).length;
    });
    if(n !== 1501) throw new Error('answered ' + n + ' of 1501');
    return '1501 of 1501 answered';
  });
});
