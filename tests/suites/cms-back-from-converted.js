// "When I click on Back it goes to Converted; I want Back to go to the step before" (15-12-2026). The Back button
// on Converted to RMS moved the page, and the server — which never lets a save reopen a converted client — put
// the client straight back. Back now takes the client to the step before, on the server too; a page that never
// saw the conversion still cannot undo it.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('Back on Converted to RMS goes to Ready for RMS, and stays there', async () => {
    const r = await t.eval(async ()=>{
      const at = m => new Date(Date.now() - m * 60000).toISOString();
      const c = {id: 'CMS-ZZBK1', cmsName: 'ZZ Back Client', mobile: '9821071550', rmName: currentUser, branch: 'Varanasi', clientCategory: 'A', createdAt: at(60)};
      initState('CMS', c); c.cmsStage = 'convertedToRMS';
      c.blueprintHistory = c.blueprintHistory.concat([{state: 'readyForRMS', at: at(30), by: currentUser, via: 'ZZ'}, {state: 'convertedToRMS', at: at(20), by: currentUser, via: 'Convert to RMS'}]);
      DB.clients.push(c); await save('clients');
      const target = cmsBackTarget(c);
      window.confirm = () => true;
      await cmsStepBack(c.id);
      await new Promise(z=>setTimeout(z, 1500));
      const srv = (await sget('clients', null) || []).find(x=>x && x.id === c.id) || {};
      const here = DB.clients.find(x=>x.id === c.id);
      return {target, server: srv.cmsStage, here: stateOf('CMS', here), last: (srv.blueprintHistory || []).slice(-1)[0], conv: cmsConvertedAt(here)};
    });
    if(r.target !== 'readyForRMS') throw new Error('back target ' + r.target);
    if(r.server !== 'readyForRMS' || r.here !== 'readyForRMS') throw new Error('stage: ' + JSON.stringify(r));
    if(!r.last || !r.last.back) throw new Error('history: ' + JSON.stringify(r.last));
    if(r.conv) throw new Error('still counted as converted on ' + r.conv);
  });
  await t.step('converting again counts again', async () => {
    const r = await t.eval(async ()=>{
      const c = DB.clients.find(x=>x.id === 'CMS-ZZBK1');
      c.cmsStage = 'convertedToRMS'; c.blueprintHistory.push({state: 'convertedToRMS', at: new Date().toISOString(), by: currentUser, via: 'Convert to RMS'});
      await save('clients');
      const srv = (await sget('clients', null) || []).find(x=>x && x.id === c.id) || {};
      return {server: srv.cmsStage, conv: cmsConvertedAt(c)};
    });
    if(r.server !== 'convertedToRMS' || !r.conv) throw new Error(JSON.stringify(r));
  });
  await t.step('a save that is not a Back still does not reopen a converted client', async () => {
    const r = await t.eval(async ()=>{
      const c = DB.clients.find(x=>x.id === 'CMS-ZZBK1');
      const hist = c.blueprintHistory.slice();
      const res = await fetch('/api/storage/clients', {method: 'PUT', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()),
        body: JSON.stringify({patch: {kind: 'rows', adds: [], removed: [], changes: [{id: c.id, set: {cmsStage: 'loginCredentials',
          blueprintHistory: hist.concat([{state: 'loginCredentials', at: new Date(Date.now() + 1000).toISOString(), by: currentUser, via: 'ZZ not a back'}])},
          unset: [], base: {cmsStage: 'convertedToRMS', blueprintHistory: hist}, baseHas: ['cmsStage', 'blueprintHistory']}]}})});
      const srv = (await sget('clients', null) || []).find(x=>x && x.id === c.id) || {};
      return {status: res.status, server: srv.cmsStage};
    });
    if(r.server !== 'convertedToRMS') throw new Error(JSON.stringify(r));
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); });
});
