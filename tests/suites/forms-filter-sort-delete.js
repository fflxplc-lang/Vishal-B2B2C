/* FORMS MODULE: FILTER, SORT AND DELETE (19-11-2026).
   Every Forms page (FQ, ISEQ, CIF, C&T, Client Profile) filters by status,
   RM, band and date sent, sorts on any column, and deletes copies — one or
   several — which leave every list, stop opening for the client, and come
   back from the Deleted view. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  let toks;
  await t.step('three CIF forms: two sent, one returned', async () => {
    toks = await t.eval(async ()=>{
      const now = Date.now();
      const mk = (name, days)=>{ const c = {id: uid('CMS'), cmsName: name, rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); return c; };
      const a = mk('ZZ Aditi Forms'), b = mk('ZZ Bhavesh Forms'), c = mk('ZZ Chitra Forms');
      await save('clients');
      const out = {};
      for(const [k, cl, days] of [['a', a, 10], ['b', b, 3], ['c', c, 1]]){
        const tok = 'DOC-ZZFM' + k.toUpperCase() + now;
        DB.docLinks.push({id: uid('DL'), token: tok, type: 'CIF', recordModule: 'CMS', recordId: cl.id, sharedBy: currentUser,
          createdAt: new Date(now - days * 864e5).toISOString(), sharedAt: new Date(now - days * 864e5).toISOString()});
        out[k] = tok;
      }
      await save('docLinks');
      DB.docSubmissions.push({id: uid('SUB'), token: out.b, type: 'CIF', recordModule: 'CMS', recordId: b.id, answers: {cif_name: 'ZZ Bhavesh Forms'}, submittedAt: new Date().toISOString(), submittedBy: 'Client'});
      await save('docSubmissions');
      return out;
    });
    return 'made';
  });

  const listed = () => t.eval(()=>[...document.querySelectorAll('#fmTable_cifforms tbody tr[data-fm]')].map(tr=>tr.cells[1].innerText.trim()).filter(n=>/Forms$/.test(n)));

  await t.step('filter by status and by date sent; sort by name both ways and by date', async () => {
    const r = await t.eval(async ()=>{
      window._fmF_cifforms = null; window._fmSort_cifforms = null; window._fm_cifforms = ''; window._fmSearch_cifforms = 'Forms';
      navigate('cifforms'); await new Promise(z=>setTimeout(z, 300));
      return {bar: !!document.querySelector('.fm-filters'), boxes: document.querySelectorAll('#fmTable_cifforms .fm-pick').length};
    });
    const def = await listed();
    await t.eval(()=>{ fmSet('cifforms', 'status', 'Submitted'); }); const sub = await listed();
    await t.eval(()=>{ fmClear('cifforms'); const d = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10); fmSet('cifforms', 'from', d); }); const recent = await listed();
    await t.eval(()=>{ fmClear('cifforms'); fmSort('cifforms', 'who'); }); const az = await listed();
    await t.eval(()=>{ fmSort('cifforms', 'who'); }); const za = await listed();
    const bad = [];
    if(!r.bar || r.boxes < 3) bad.push(JSON.stringify(r));
    if(def.join() !== 'ZZ Chitra Forms,ZZ Bhavesh Forms,ZZ Aditi Forms') bad.push('default (newest first) ' + def);
    if(sub.join() !== 'ZZ Bhavesh Forms') bad.push('status ' + sub);
    if(recent.join() !== 'ZZ Chitra Forms,ZZ Bhavesh Forms') bad.push('from ' + recent);
    if(az.join() !== 'ZZ Aditi Forms,ZZ Bhavesh Forms,ZZ Chitra Forms' || za.join() !== 'ZZ Chitra Forms,ZZ Bhavesh Forms,ZZ Aditi Forms') bad.push('sort ' + az + ' / ' + za);
    if(bad.length) throw new Error(bad.join(' | '));
    return 'newest first by default; Submitted → Bhavesh; sent in the last 5 days → 2; name A→Z then Z→A';
  });

  await t.step('delete one, then two at once: gone from the list, the link stops opening, Deleted lists them', async () => {
    const r = await t.eval(async (toks)=>{
      const ok = window.confirm; window.confirm = ()=>true;
      try {
        await fmDelete('cifforms', [toks.a]);
        fmToggle('cifforms', toks.b, true); fmToggle('cifforms', toks.c, true);
        const bar = !!document.getElementById('fmBar_cifforms');
        await fmDelete('cifforms', Array.from(fmSel('cifforms')));
        await new Promise(z=>setTimeout(z, 200));
        const left = [...document.querySelectorAll('#fmTable_cifforms tbody tr[data-fm]')].map(tr=>tr.dataset.fm).filter(x=>Object.values(toks).includes(x));
        const srv = JSON.parse((await (await fetch('/api/storage/docLinks', {headers: apiHeaders()})).json()).value).filter(l=>Object.values(toks).includes(l.token));
        const pub = await fetch('/api/public/bundle?token=' + encodeURIComponent(toks.a));
        const chip = [...document.querySelectorAll('button')].some(b=>/Deleted \(3\)/.test(b.textContent));
        window._fm_cifforms = 'deleted'; render(); await new Promise(z=>setTimeout(z, 150));
        const binned = [...document.querySelectorAll('#fmTable_cifforms tbody tr[data-fm]')].map(tr=>tr.dataset.fm).filter(x=>Object.values(toks).includes(x));
        return {bar, left, kept: srv.length, marked: srv.filter(l=>l.deletedAt).length, pub: pub.status, chip, binned: binned.length,
          tab: recordFormsRows('CMS', DB.clients.find(c=>c.cmsName === 'ZZ Bhavesh Forms')).length};
      } finally { window.confirm = ok; }
    }, toks);
    const bad = [];
    if(!r.bar || r.left.length) bad.push('still listed ' + r.left);
    if(r.kept !== 3 || r.marked !== 3) bad.push('server: ' + r.kept + ' kept, ' + r.marked + ' marked');
    if(r.pub === 200) bad.push('a deleted link still opens');
    if(!r.chip || r.binned !== 3) bad.push('Deleted view ' + JSON.stringify({chip: r.chip, n: r.binned}));
    if(r.tab) bad.push('the client\'s Forms tab still lists it');
    if(bad.length) throw new Error(bad.join(' | '));
    return 'all 3 off the list; kept on the server marked deleted; the link answers ' + r.pub + '; Deleted (3) lists them; off the client\'s Forms tab';
  });

  await t.step('restore brings a copy back, answers and all', async () => {
    const r = await t.eval(async (toks)=>{
      await fmRestore('cifforms', [toks.b]);
      window._fm_cifforms = ''; render(); await new Promise(z=>setTimeout(z, 150));
      const row = document.querySelector(`#fmTable_cifforms tr[data-fm="${toks.b}"]`);
      return {back: !!row, status: row ? row.innerText : ''};
    }, toks);
    if(!r.back || !/Submitted/.test(r.status)) throw new Error(JSON.stringify(r));
    return 'Bhavesh\'s CIF is back, still Submitted';
  });

  await t.step('the same tools on the other Forms pages', async () => {
    const r = await t.eval(async ()=>{
      const out = {};
      for(const v of ['fqtests', 'iseqforms', 'ctforms', 'profileforms']){
        navigate(v); await new Promise(z=>setTimeout(z, 200));
        out[v] = !!document.querySelector('.fm-filters') && document.querySelectorAll(`#fmTable_${v} th.um-sort`).length >= 5;
      }
      return out;
    });
    if(Object.values(r).some(x=>!x)) throw new Error(JSON.stringify(r));
    return 'FQ, ISEQ, C&T and Client Profile: filters and sortable headers';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
