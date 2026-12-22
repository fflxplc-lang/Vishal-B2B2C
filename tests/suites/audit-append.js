/* Learning & Growth (and every other save) sat on "Saving…": each save writes an
   audit line, and with a firm-sized audit log (150,000 lines, ~45 MB) one line
   cost 0.8 s on a warm page and 2.4 s on a fresh one, while every other open
   tab downloaded the whole log again for it. These steps fail on that code. */
const {suite} = require('../lib/harness');
const ready = require('../lib/ready');
const signIn = require('../lib/signin');

const PUTS = () => {
  window._zzPuts = []; window._zzGets = [];
  if(window._zzFetchWrapped) return;
  window._zzFetchWrapped = true;
  const f = window.fetch;
  window.fetch = function(u, o){
    const url = String(u && u.url || u);
    if(/\/api\/storage\/auditLog/.test(url) && o && o.method === 'PUT') window._zzPuts.push(String(o.body || '').length);
    if(/\/api\/storage\/auditLog(\?|$)/.test(url) && !(o && o.method === 'PUT')) window._zzGets.push(url);
    return f.apply(this, arguments);
  };
};

suite(async t => {
  await t.step('a firm-sized audit log: 150,000 lines', async () => {
    const r = await t.eval(async ()=>{
      await deferredReady();
      const now = new Date().toISOString();
      for(let c = 0; c < 30; c++){
        for(let i = c * 5000; i < (c + 1) * 5000; i++) DB.auditLog.push({id: 'AUD-ZZA' + i, at: now, by: currentUser, module: 'Clients',
          recordId: 'CMS-ZZ' + (i % 3000), action: 'Client Updated', details: [{field: 'Profession', oldValue: 'Teacher of things ' + i, newValue: 'Doctor of things ' + i}]});
        await save('auditLog');
      }
      const res = await fetch('/api/storage/auditLog', {headers: apiHeaders(), cache: 'no-store'});
      const j = await res.json();
      return {here: DB.auditLog.length, server: JSON.parse(j.value).length, mb: Math.round(j.value.length / 1e6)};
    });
    if(r.server < 150000) throw new Error(JSON.stringify(r));
    return r.server + ' lines on the server, ' + r.mb + ' MB';
  });

  await t.step('one audit line on a warm page: sent as itself, quickly', async () => {
    const r = await t.eval(async (PUTS)=>{
      (new Function('return ' + PUTS))()();
      const times = [];
      for(let i = 0; i < 3; i++){ const t0 = performance.now(); await logAudit('HR', 'zz-warm', 'Learning & Growth Shared', [{field: 'Date', oldValue: '', newValue: hrToday()}]); times.push(Math.round(performance.now() - t0)); }
      return {times, puts: window._zzPuts};
    }, PUTS.toString());
    const bad = [];
    if(r.puts.length !== 3 || r.puts.some(n=>n > 4000)) bad.push('what was sent: ' + JSON.stringify(r.puts) + ' bytes');
    if(Math.max(...r.times) > 400) bad.push('took ' + r.times.join(', ') + ' ms');
    if(bad.length) throw new Error(bad.join(' | '));
    return r.times.join(', ') + ' ms; ' + r.puts.join(', ') + ' bytes sent';
  });

  await t.step('on a freshly opened page the line does not wait for the log to download, and lands once', async () => {
    await t.page.reload({waitUntil: 'domcontentloaded'});
    await t.page.waitForFunction(()=>typeof appBooted !== 'undefined' && appBooted, null, {timeout: 60000});
    const r = await t.eval(async ()=>{
      const id0 = DB.auditLog.length;
      const loadedBefore = deferredStores.loaded.has('auditLog');
      const t0 = performance.now();
      await logAudit('HR', 'zz-fresh', 'Learning & Growth Shared', []);
      const ms = Math.round(performance.now() - t0);
      await deferredReady();
      const mine = DB.auditLog.filter(a=>a.recordId === 'zz-fresh').length;
      const res = await fetch('/api/storage/auditLog', {headers: apiHeaders(), cache: 'no-store'});
      const server = JSON.parse((await res.json()).value).filter(a=>a.recordId === 'zz-fresh').length;
      return {loadedBefore, ms, mine, server, id0};
    });
    const bad = [];
    if(r.ms > 800) bad.push('took ' + r.ms + ' ms' + (r.loadedBefore ? ' (the log had already loaded)' : ''));
    if(r.mine !== 1 || r.server !== 1) bad.push('the line is here ' + r.mine + ' time(s) and on the server ' + r.server);
    if(bad.length) throw new Error(bad.join(' | '));
    return r.ms + ' ms' + (r.loadedBefore ? '' : ', before the log had loaded') + '; once here and once on the server';
  });

  await t.step('another open tab takes a colleague\'s line in without downloading the whole log', async () => {
    const ctx = await t.page.context().browser().newContext({viewport: {width: 1300, height: 850}});
    const other = await ctx.newPage();
    other.on('dialog', d => d.accept().catch(() => {}));
    try {
      await signIn(other, t.base);
      await other.goto(t.url('/'), {waitUntil: 'domcontentloaded'});
      await ready(other, 60000);
      await other.waitForFunction(()=>typeof appBooted !== 'undefined' && appBooted, null, {timeout: 60000});
      await other.evaluate(async (PUTS)=>{ await deferredReady(); (new Function('return ' + PUTS))()(); }, PUTS.toString());
      await other.waitForTimeout(800);
      await t.eval(async ()=>{ await logAudit('HR', 'zz-colleague', 'Learning & Growth Shared', []); });
      const got = await other.waitForFunction(()=>DB.auditLog.some(a=>a.recordId === 'zz-colleague'), null, {timeout: 15000}).then(()=>true, ()=>false);
      const r = await other.evaluate(()=>({gets: window._zzGets.length, n: DB.auditLog.filter(a=>a.recordId === 'zz-colleague').length}));
      const bad = [];
      if(!got || r.n !== 1) bad.push('the colleague\'s line reached the other tab ' + r.n + ' time(s)');
      if(r.gets) bad.push('the other tab downloaded the whole audit log ' + r.gets + ' time(s) for it');
      if(bad.length) throw new Error(bad.join(' | '));
      return 'arrived once; the whole log was not read again';
    } finally { await ctx.close(); }
  });

  await t.step('an audit line saved on the other tab is still saved by the next save here (nothing sent twice)', async () => {
    const r = await t.eval(async ()=>{
      await logAudit('HR', 'zz-after', 'one more', []);
      const res = await fetch('/api/storage/auditLog', {headers: apiHeaders(), cache: 'no-store'});
      const list = JSON.parse((await res.json()).value);
      const ids = list.map(a=>a.id);
      return {dups: ids.length - new Set(ids).size, colleague: list.filter(a=>a.recordId === 'zz-colleague').length, after: list.filter(a=>a.recordId === 'zz-after').length};
    });
    if(r.dups || r.colleague !== 1 || r.after !== 1) throw new Error(JSON.stringify(r));
    return 'no line twice';
  });
});
