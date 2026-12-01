/* CLIENT-WISE IMPORT: "IMPORT DUPLICATE ROWS TOO" (18-11-2026).

   A row that repeats an investment listed earlier in the same file (same
   scheme and folio) is left out, as before, unless the new tick-box is
   ticked — it starts unticked. Ticked, the repeated rows are imported and
   each counts on its own: two SIPs in one scheme on one folio, or the same
   holding written twice. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;

  await t.step('two clients', async () => {
    ids = await t.eval(async ()=>{
      const mk = (name, pan)=>{ const c = {id: uid('CMS'), cmsName: name, pan, rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
        initState('CMS', c); DB.clients.push(c); return c.id; };
      const a = mk('ZZ GIRKAR SHEETAL', 'ZZGIR1234G'), b = mk('ZZ DEFAULT DEEPA', 'ZZDEF1234D');
      await save('clients'); return {a, b};
    });
    return 'made';
  });

  /* The SIP statement from the screenshot: DSP Small Cap twice on one folio. */
  const sipRows = (name, pan) => [['Finowise MF SIP statement | As on 18-11-2026'],
    ['Client Name', 'PAN', 'Scheme Name', 'ISIN', 'Folio No', 'SIP Amount', 'Frequency', 'SIP Date', 'Start Date', 'End Date', 'Status'],
    [name, pan, 'Axis Medium Term Fund - Gr', '', '91024040571', 2000, 'Monthly', 17, '17-05-2022', '15-12-2038', 'Active'],
    [name, pan, 'DSP Small Cap Fund - Gr', '', '3238580/71', 1000, 'Monthly', 25, '25-01-2016', '25-12-2035', 'Active'],
    [name, pan, 'DSP Small Cap Fund - Gr', '', '3238580/71', 2000, 'Monthly', 16, '16-05-2022', '15-12-2038', 'Active']];
  const readSip = (cid, rows) => t.eval(async ([cid, rows])=>{
    cwiOpen(cid); cwi.platformId = 'mf-finowise'; cwi.kind = 'sip'; cwi.file = new File([xlsxWrite([{name: 'SIP', rows}])], 'ZZ_' + cid + '_sip.xlsx');
    document.getElementById('cwiPlatform').value = 'mf-finowise'; document.getElementById('cwiKind').value = 'sip';
    await cwiRead();
    if(cwi.needsChoice) cwi.confirm = true;
    cwiDraw();
    const box = document.getElementById('cwiAllowDup');
    const dupRow = cwi.rows.find(r=>r.status === 'dup');
    const cb = dupRow ? document.querySelector(`#cwiTable tr[data-row="${dupRow.i}"] input[type=checkbox]`) : null;
    return {step: cwi.step, err: cwi.err, box: !!box, ticked: box ? box.checked : null, dups: cwi.rows.filter(r=>r.status === 'dup').length,
      dupLocked: cb ? cb.disabled : null, picked: cwiPicked().length};
  }, [cid, rows]);
  const sips = cid => t.eval(cid=>{ maInvalidate(); return maState().sips.filter(r=>r._c.ck === 'c:' + cid && r.live !== false && !/ceased|inactive/i.test(r.status || ''))
    .map(r=>r.security_name + ' ' + r.sip_amount).sort(); }, cid);

  await t.step('the tick-box is there and unticked; the repeated row is left out and cannot be ticked', async () => {
    const r = await readSip(ids.a, sipRows('ZZ GIRKAR SHEETAL', 'ZZGIR1234G'));
    if(r.step !== 'preview') throw new Error('not read: ' + r.err);
    if(!r.box || r.ticked !== false || r.dups !== 1 || r.dupLocked !== true || r.picked !== 2) throw new Error(JSON.stringify(r));
    return '1 repeated row, left out; 2 to import; "Import duplicate rows too" unticked';
  });

  await t.step('ticked: the repeated row is ticked too, imported, and both DSP SIPs count', async () => {
    const r = await t.eval(async ()=>{
      const box = document.getElementById('cwiAllowDup'); box.checked = true; box.dispatchEvent(new Event('change'));
      const picked = cwiPicked().length;
      await cwiImport(); await new Promise(z=>setTimeout(z, 500));
      const d = document.getElementById('cwiDone');
      const done = ((d && (d.closest('.modal') || d.parentNode)) || {}).innerText || '';
      cwiClose();
      return {picked, done};
    });
    const s = await sips(ids.a);
    const dsp = s.filter(x=>/DSP Small Cap/.test(x));
    if(r.picked !== 3 || dsp.length !== 2 || !dsp.includes('DSP Small Cap Fund - Gr 1000') || !dsp.includes('DSP Small Cap Fund - Gr 2000')) throw new Error(JSON.stringify({r, s}));
    if(!/imported too, as asked/.test(r.done)) throw new Error('the result does not say so: ' + r.done.slice(0, 600));
    return '3 imported; SIPs on file: ' + s.join(', ');
  });

  await t.step('left unticked (the default), the repeat is still left out', async () => {
    const r = await readSip(ids.b, sipRows('ZZ DEFAULT DEEPA', 'ZZDEF1234D'));
    if(r.ticked !== false) throw new Error(JSON.stringify(r));
    await t.eval(async ()=>{ await cwiImport(); await new Promise(z=>setTimeout(z, 500)); cwiClose(); });
    const s = await sips(ids.b);
    if(s.filter(x=>/DSP Small Cap/.test(x)).length !== 1) throw new Error(s.join(', '));
    return 'one DSP SIP: ' + s.join(', ');
  });

  await t.step('the same holding written twice in a statement: ticked, both are imported and both count in the AUM', async () => {
    const r = await t.eval(async (cid)=>{
      const rows = [['Investor: ZZ GIRKAR SHEETAL   PAN: ZZGIR1234G'], ['Portfolio valuation as on 18-Nov-2026'],
        ['Scheme Name', 'Folio No', 'Units', 'NAV', 'Cost Value', 'Current Value'],
        ['ZZ Twice Fund - Direct Growth', 'F-701', '100', '100', '9,000', '10,000'],
        ['ZZ Twice Fund - Direct Growth', 'F-701', '100', '100', '9,000', '10,000']];
      cwiOpen(cid); cwi.platformId = 'mf-finowise'; cwi.kind = 'aum'; cwi.file = new File([xlsxWrite([{name: 'Holdings', rows}])], 'ZZ_twice_hold.xlsx');
      document.getElementById('cwiPlatform').value = 'mf-finowise'; document.getElementById('cwiKind').value = 'aum';
      await cwiRead();
      if(cwi.needsChoice) cwi.confirm = true;
      cwi.replaceOn = false;
      cwiSetAllowDup(true);
      const picked = cwiPicked().length;
      await cwiImport(); await new Promise(z=>setTimeout(z, 500)); cwiClose();
      maInvalidate();
      const h = maState().holdings.filter(x=>x._c.ck === 'c:' + cid && /ZZ Twice/.test(x.security_name));
      return {picked, n: h.length, sum: h.reduce((s, x)=>s + Number(x.current_value || 0), 0)};
    }, ids.a);
    if(r.picked !== 2 || r.n !== 2 || r.sum !== 20000) throw new Error(JSON.stringify(r));
    return 'two rows, ₹20,000 counted';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
