/* REVIEW REPORT: "DISCUSSION" IS "RIA INSIGHT", FILLED BY RIA AI (23-11-2026). */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  let ids;
  await t.step('a client with holdings (and no goals), and a family of two', async () => {
    ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const mk = (name, pan)=>{ const c = {id: uid('CMS'), cmsName: name, pan, rmName: currentUser, createdAt: now}; initState('CMS', c); DB.clients.push(c); return c; };
      const a = mk('ZZ Insight Anand', 'ZZINA1234A'), b = mk('ZZ Insight Bela', 'ZZINB1234B');
      b.familyHeadLookup = a.id; await save('clients');
      await maSaveManual(a.id, 'NJ', 'MF', 'aum', [{security_name: 'ZZ Nippon Small Cap Fund', invested: 300000, current_value: 450000}, {security_name: 'ZZ HDFC Liquid Fund', invested: 50000, current_value: 52000}], 'x');
      await maSaveManual(b.id, 'NJ', 'MF', 'aum', [{security_name: 'ZZ ICICI Bluechip Fund', invested: 100000, current_value: 120000}], 'x');
      return {a: a.id, b: b.id};
    });
    return 'made';
  });
  const open = async (id, how) => {
    await t.eval(async ({id, how})=>{ await ReviewReport.open(id, how); }, {id, how});
    for(let i = 0; i < 60; i++){ if(await t.eval(()=>!!document.querySelector('#xlTabs .xl-tab'))) break; await t.wait(200); }
  };
  await t.step('the last tab reads "RIA Insight", not "Discussion", and shows what RIA AI reads off the client', async () => {
    await open(ids.a, 'individual');
    const r = await t.eval(async ()=>{
      const tabs = [...document.querySelectorAll('#xlTabs .xl-tab')].map(b=>b.textContent.trim());
      [...document.querySelectorAll('#xlTabs .xl-tab')].find(b=>/RIA Insight/.test(b.textContent)).click();
      await new Promise(z=>setTimeout(z, 300));
      const box = document.getElementById('riaInsight');
      return {tabs, text: box ? box.textContent.replace(/\s+/g, ' ') : ''};
    });
    const bad = [];
    if(!r.tabs.includes('RIA Insight') || r.tabs.includes('Discussion')) bad.push('tabs ' + r.tabs);
    if(!/RIA Insight/.test(r.text) || !/What needs doing/.test(r.text) || !/No goals mapped/.test(r.text) || !/RIA findings/.test(r.text) || !/Portfolio/.test(r.text) || !/Tax harvesting|Risk/.test(r.text)) bad.push(r.text.slice(0, 400));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'tabs end "' + r.tabs.slice(-2).join(', ') + '"; what needs doing (No goals mapped…), RIA findings: portfolio, risk, tax…';
  });
  await t.step('the exported workbook carries it: "RIA Insight" over the minutes box and RIA\'s lines in it', async () => {
    const r = await t.eval(async ()=>{
      const Review = ReviewReport._review; let lines = null; const real = Review.exportFile;
      Review.exportFile = async (data, edits)=>{ lines = data.riaLines; const buf = await Review.build(data, await Review.template(), {edits});
        const zip = await JSZip.loadAsync(buf); const xml = Object.keys(zip.files).filter(n=>/sharedStrings|sheet9\.xml/.test(n)); let all = '';
        for(const n of xml) all += await zip.file(n).async('string');
        window._zzXml = all; return {buffer: buf, name: 'zz.xlsx', date: data.today}; };
      try { document.getElementById('xlExport').click(); for(let i = 0; i < 50 && !window._zzXml; i++) await new Promise(z=>setTimeout(z, 200)); }
      finally { Review.exportFile = real; }
      const x = window._zzXml || '';
      return {n: (lines || []).length, title: /RIA Insight/.test(x), portfolio: /Portfolio: /.test(x), goals: /No goals mapped/.test(x)};
    });
    if(!r.n || !r.title || !r.portfolio || !r.goals) throw new Error(JSON.stringify(r));
    return r.n + ' RIA lines in the minutes box, titled RIA Insight';
  });
  await t.step('a family report: RIA Insight per member on their tab, every member on Whole family', async () => {
    await t.eval(()=>ReviewReport.close());
    await open(ids.b, 'family');
    const r = await t.eval(async (ids)=>{
      [...document.querySelectorAll('#xlTabs .xl-tab')].find(b=>/RIA Insight/.test(b.textContent)).click(); await new Promise(z=>setTimeout(z, 300));
      const who = () => [...document.querySelectorAll('#riaInsight [data-ria-ins]')].map(x=>x.dataset.riaIns);
      const whole = who();
      [...document.querySelectorAll('#xlMembers .xl-mtab')].find(b=>/ZZ Insight Bela/.test(b.textContent)).click(); await new Promise(z=>setTimeout(z, 300));
      const bela = who();
      ReviewReport.close();
      return {whole, bela};
    }, ids);
    if(r.whole.length !== 2 || JSON.stringify(r.bela) !== JSON.stringify([ids.b])) throw new Error(JSON.stringify(r));
    return 'Whole family: both members; Bela\'s tab: Bela only';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
