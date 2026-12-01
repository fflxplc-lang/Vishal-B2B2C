/* A SAMPLE TEMPLATE FOR EVERY PLATFORM, IN THE CLIENT-WISE IMPORT (17-11-2026).

   Below the file box: a download, named for the platform and report chosen,
   that changes as they change. Each template is one investor's statement in
   that platform's shape — Finowise's own Current Portfolio for its holdings,
   its Active SIP report for SIPs, the category's table elsewhere — and every
   one reads back through the importer: every sample row, with its amount. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.step('the link sits under the file box and follows the platform and report', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Template Client', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); await save('clients');
      cwiOpen(c.id); await new Promise(z=>setTimeout(z, 150));
      const a = ()=>document.getElementById('cwiTpl').textContent.trim();
      const sel = document.getElementById('cwiPlatform'), kind = document.getElementById('cwiKind');
      sel.value = 'mf-finowise'; sel.dispatchEvent(new Event('change')); const one = a();
      kind.value = 'sip'; kind.dispatchEvent(new Event('change')); const two = a();
      sel.value = 'mf-nj'; sel.dispatchEvent(new Event('change')); const three = a();
      const under = !!document.getElementById('cwiFile').closest('.field').querySelector('#cwiTpl');
      cwiClose();
      return {one, two, three, under};
    });
    if(!r.under) throw new Error('the link is not under the file box');
    if(!/Finowise MF holdings/.test(r.one) || !/Finowise MF SIP/.test(r.two) || !/NJ MF SIP/.test(r.three)) throw new Error(JSON.stringify(r));
    return r.one + ' → ' + r.two + ' → ' + r.three;
  });

  await t.step('every platform\'s holdings and SIP template reads back, every sample row with its amount', async () => {
    const r = await t.eval(async ()=>{
      const out = [];
      for(const p of maPlatforms()) for(const k of ['aum', 'sip']){
        const b = maClientTemplateBook(p, k, {asOn: '2026-11-13'});
        const res = await maReadFile(new File([xlsxWrite(b.sheets)], b.file), k, '', false);
        /* Motilal Oswal's Holding — All Asset report carries totals per asset class only (no schemes),
           so its lines are summary lines by design and are what is counted (25-11-2026). */
        const rows = b.layout === 'mo_all_asset' ? res.rows : res.rows.filter(x=>x.level !== 'summary');
        out.push({slot: p.id + ':' + k, layout: b.layout, samples: b.samples, rows: rows.length,
          amounts: rows.filter(x=>Number(k === 'sip' ? x.sip_amount : (x.current_value || x.invested)) > 0).length,
          who: (rows[0] || {}).client_name || '', pan: (rows[0] || {}).pan || '', notes: (res.notes || []).join('; ').slice(0, 160)});
      }
      return out;
    });
    const bad = r.filter(x=>x.rows !== x.samples || x.amounts !== x.samples || (!/sample client one/i.test(x.who) && x.pan !== 'ZZZPZ9999Z'));
    if(bad.length) throw new Error(bad.map(x=>x.slot + ' (' + x.layout + '): ' + x.rows + '/' + x.samples + ' rows, ' + x.amounts + ' with amounts, client "' + x.who + '" ' + x.pan + ' — ' + x.notes).join('\n'));
    return r.length + ' templates; Finowise holdings as its Current Portfolio statement; every sample row read with its amount';
  });

  await t.step('the Finowise holdings template goes through the import for a client with that PAN', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'Sample Client One', pan: 'ZZZPZ9999Z', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const p = maPlatforms().find(x=>x.id === 'mf-finowise');
      const b = maClientTemplateBook(p, 'aum');
      cwiOpen(c.id); cwi.platformId = 'mf-finowise'; cwi.kind = 'aum';
      cwi.file = new File([xlsxWrite(b.sheets)], b.file);
      await cwiRead();
      const res = {step: cwi.step, needs: cwi.needsChoice, statuses: cwi.rows.map(x=>x.status), can: cwiCanImport()};
      cwiClose(); DB.clients = DB.clients.filter(x=>x.id !== c.id); await save('clients');
      return res;
    });
    if(r.step !== 'preview' || r.needs || r.statuses.join() !== 'new,new,new' || !r.can.ok) throw new Error(JSON.stringify(r));
    return 'matched by PAN, three new holdings, ready to import';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
