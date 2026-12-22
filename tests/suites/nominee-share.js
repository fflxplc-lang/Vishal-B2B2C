/* NOMINEE SHARE % IS 0–100, AND THE SHARES COME TO 100% (08-12-2026).

   Reported: on the CIF, a nominee's Share % took 1020 (and showed it as "1,020", like money). Now a share box
   holds 0 to 100 and will not take the nominees past 100% together; the total is shown under the table; the
   form is not sent until the shares come to exactly 100%; and the server refuses a submission that breaks
   the rule, whatever the page did. A "%" field is no longer formatted as money. */
const {suite} = require('../lib/harness');
suite(async t => {
  t.expectConsole(/status of 400/);
  await t.home();
  let tok;
  await t.step('the rule itself: each share 0–100, the total exactly 100 once any is given', async () => {
    const r = await t.eval(()=>{
      const f = DB.config.formTemplates.CIF.find(x=>x.k === 'cif_nominees');
      const msgs = rows => validationErrors([f], {cif_nominees: rows}).map(w=>w.message).join(' | ');
      return {over: msgs([{name: 'A', share: '1020'}]), short: msgs([{name: 'A', share: '60'}, {name: 'B', share: '30'}]),
        exact: msgs([{name: 'A', share: '60'}, {name: 'B', share: '40'}]), none: msgs([{name: 'A', share: ''}]),
        plain: fieldIsPlainNumber({l: 'Share %', t: 'number'}), money: fieldIsMoney({l: 'Share %', t: 'number'})};
    });
    if(!/between 0 and 100/.test(r.over) || !/add up to 90%/.test(r.short) || r.exact || r.none) throw new Error(JSON.stringify(r));
    if(!r.plain || r.money) throw new Error('"Share %" still read as money: ' + JSON.stringify(r));
    return 'over 100 refused; 90% total refused; 60+40 passes; no share passes; "Share %" is a plain number';
  });
  await t.step('a client\'s CIF link', async () => {
    tok = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Share Client', rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      return createDocLink(null, 'CIF', {recordModule: 'CMS', recordId: c.id});
    });
    if(!tok) throw new Error('no link');
    return 'made';
  });
  let p, ctx;
  await t.step('on the client\'s page: 1020 becomes 100; a second nominee cannot take it past 100; the total is shown', async () => {
    ctx = await t.page.context().browser().newContext();
    p = await ctx.newPage();
    p.on('pageerror', e => t.errors.push('CLIENT PAGEERROR: ' + e.message));
    p.on('dialog', d => d.accept());
    await p.goto(t.url('/?doc=' + encodeURIComponent(tok)), {waitUntil: 'domcontentloaded'});
    await p.waitForTimeout(2500);
    const box = '#f_cif_nominees_r0_share';
    await p.fill(box, '1020'); await p.dispatchEvent(box, 'input');
    const first = await p.evaluate(b=>({v: document.querySelector(b).value, type: document.querySelector(b).type, money: document.querySelector(b).classList.contains('num-in'),
      total: (document.querySelector('[data-formtable="cif_nominees"]').closest('.field').querySelector('.share-total') || {}).textContent}), box);
    await p.click('button:has-text("+ Add Nominee")'); await p.waitForTimeout(400);
    await p.fill('#f_cif_nominees_r1_share', '30'); await p.dispatchEvent('#f_cif_nominees_r1_share', 'input');
    const capped = await p.evaluate(()=>document.getElementById('f_cif_nominees_r1_share').value);
    await p.fill(box, '60'); await p.dispatchEvent(box, 'input');
    await p.fill('#f_cif_nominees_r1_share', '45'); await p.dispatchEvent('#f_cif_nominees_r1_share', 'input');
    const end = await p.evaluate(()=>({b: document.getElementById('f_cif_nominees_r1_share').value,
      total: document.querySelector('[data-formtable="cif_nominees"]').closest('.field').querySelector('.share-total').textContent}));
    if(first.v !== '100' || first.type !== 'number' || first.money || !/Total share: 100%/.test(first.total)) throw new Error('first: ' + JSON.stringify(first));
    if(capped !== '0') throw new Error('the second nominee took ' + capped + ' with the first at 100');
    if(end.b !== '40' || !/Total share: 100% ✓/.test(end.total)) throw new Error('end: ' + JSON.stringify(end));
    await ctx.close();
    return '1020 → 100; second capped at 0; 60 + 45 → 60 + 40, "Total share: 100% ✓"';
  });
  await t.step('the server refuses nominee shares over 100%, and accepts ones that come to 100', async () => {
    const r = await t.eval(async tok=>{
      const post = noms => fetch('/api/public/patch?token=' + encodeURIComponent(tok), {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({appends: {docSubmissions: [{id: uid('DOCSUB'), token: tok, type: 'CIF', answers: {cif_nominees: noms}, submittedAt: new Date().toISOString()}]}})})
        .then(async x=>({s: x.status, m: (await x.json().catch(()=>({}))).message || ''}));
      return {over: await post([{name: 'ZZ A', share: '1020'}]), sum: await post([{name: 'ZZ A', share: '70'}, {name: 'ZZ B', share: '70'}]),
        ok: await post([{name: 'ZZ A', share: '50'}, {name: 'ZZ B', share: '50'}])};
    }, tok);
    if(r.over.s !== 400 || !/between 0 and 100/.test(r.over.m)) throw new Error('1020: ' + JSON.stringify(r.over));
    if(r.sum.s !== 400 || !/140%/.test(r.sum.m)) throw new Error('70+70: ' + JSON.stringify(r.sum));
    if(r.ok.s !== 200) throw new Error('50+50: ' + JSON.stringify(r.ok));
    return '1020 → 400, 70+70 → 400 (“140%”), 50+50 → 200';
  });
});
