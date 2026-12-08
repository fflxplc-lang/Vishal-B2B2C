/* PAGINATION — 15 RECORDS A PAGE, EVERYWHERE (30-11-2026). A list of more than 15 records shows 15 at a
   time with Previous / page numbers / Next, "Page n of N" and the range; it follows search and filters
   (back to page 1), keeps its page through an edit or a delete, pages the table search's matches, works
   in dialogs, and leaves layout tables (the permissions matrix) whole. Synthetic data only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.eval(async ()=>{
    window.confirm = () => true; window.alert = () => {};
    const now = Date.now();
    for(let i = 1; i <= 40; i++){
      const l = {id: 'LMS-ZZPG' + String(i).padStart(2, '0'), firstName: 'ZZPage', lastName: 'Lead ' + String(i).padStart(2, '0'), mobile: '98765' + String(40000 + i), assignedTo: currentUser,
        createdAt: new Date(now - i * 60000).toISOString(), createdBy: currentUser, branch: i % 2 ? 'ZZOdd' : 'ZZEven'};
      initState('LMS', l); DB.leads.push(l);
    }
    await save('leads');
  });
  const state = () => t.eval(()=>{
    const table = [...document.querySelectorAll('#content table')].find(tb=>/ZZPage/.test(tb.textContent));
    const rows = table ? [...table.tBodies[0].rows] : [];
    const vis = rows.filter(r=>getComputedStyle(r).display !== 'none');
    const bar = table && table.__pgBar;
    return {total: rows.length, shown: vis.length, names: vis.map(r=>(r.textContent.match(/Lead (\d\d)/) || [])[1]).filter(Boolean),
      info: bar ? bar.querySelector('.pg-info').textContent.replace(/\s+/g, ' ').trim() : '', prev: bar && bar.querySelector('.pg-prev').disabled, next: bar && bar.querySelector('.pg-next').disabled,
      nums: bar ? [...bar.querySelectorAll('.pg-n')].map(b=>b.textContent + (b.classList.contains('on') ? '*' : '')).join(',') : ''};
  });

  await t.step('a list of 40+ records shows 15, with Previous / pages / Next and "Page 1 of N"', async () => {
    await t.eval(async ()=>{ window._lmsSearch = 'ZZPage'; navigate('lms'); await new Promise(z=>setTimeout(z, 400)); });
    const r = await state();
    if(r.shown !== 15 || !/^Page 1 of 3 · 1–15 of 40$/.test(r.info) || !r.prev || r.next || r.nums !== '1*,2,3') throw new Error(JSON.stringify(r));
    return r.info + ' · pages ' + r.nums;
  });

  await t.step('Next and a page number move through it; the last page has the rest and Next disabled', async () => {
    const r = await t.eval(async ()=>{
      const bar = document.querySelector('.pg-bar');
      bar.querySelector('.pg-next').click(); await new Promise(z=>setTimeout(z, 50));
      const p2 = document.querySelector('.pg-bar .pg-info').textContent.replace(/\s+/g, ' ').trim();
      [...document.querySelectorAll('.pg-bar .pg-n')].find(b=>b.textContent === '3').click(); await new Promise(z=>setTimeout(z, 50));
      return p2;
    });
    const s = await state();
    if(!/^Page 2 of 3 · 16–30 of 40$/.test(r) || s.shown !== 10 || !/^Page 3 of 3 · 31–40 of 40$/.test(s.info) || !s.next || s.prev) throw new Error(r + ' / ' + JSON.stringify(s));
    return r + ' → ' + s.info;
  });

  await t.step('after an edit the page stays; after deleting down to fewer pages it moves back to the last there is', async () => {
    const r = await t.eval(async ()=>{
      const l = DB.leads.find(x=>x.id === 'LMS-ZZPG05'); l.city = 'ZZ City'; await save('leads'); render(); await new Promise(z=>setTimeout(z, 200));
      const afterEdit = document.querySelector('.pg-bar .pg-info').textContent.replace(/\s+/g, ' ').trim();
      DB.leads = DB.leads.filter(x=>!/^LMS-ZZPG(3[1-9]|40)$/.test(x.id)); render(); await new Promise(z=>setTimeout(z, 200));
      return afterEdit;
    });
    const s = await state();
    if(!/^Page 3 of 3/.test(r) || !/^Page 2 of 2 · 16–30 of 30$/.test(s.info)) throw new Error(r + ' / ' + s.info);
    return 'edit: ' + r + ' · deleted 10: ' + s.info;
  });

  await t.step('a search starts it again from page 1 and pages what it finds', async () => {
    await t.eval(async ()=>{
      const box = document.querySelector('#content input.search, #content input.list-search');
      box.value = 'ZZPage Lead 1'; box.dispatchEvent(new Event('input', {bubbles: true}));
      await new Promise(z=>setTimeout(z, 500));
    });
    const s = await state();
    if(s.shown !== s.total || s.info) throw new Error('search ' + JSON.stringify(s));
    await t.eval(async ()=>{
      const box = document.querySelector('#content input.search, #content input.list-search');
      box.value = 'ZZPage'; box.dispatchEvent(new Event('input', {bubbles: true})); await new Promise(z=>setTimeout(z, 500));
    });
    const s2 = await state();
    if(!/^Page 1 of 2/.test(s2.info)) throw new Error('back to page 1: ' + s2.info);
    return s.total + ' found on one page; cleared: ' + s2.info;
  });

  await t.step('the table search that hides rows as you type is paged on its matches', async () => {
    /* A table that searches by hiding rows on the page (filterTable). The Business list used to be one; since
       01-12-2026 it draws a page at a time and searches its records (big-lists.js covers that), so a table of
       this kind is put on the page here. */
    const r = await t.eval(async ()=>{
      navigate('mis'); await new Promise(z=>setTimeout(z, 300));
      document.getElementById('content').insertAdjacentHTML('beforeend', `<div class="table-wrap"><table id="zzFt"><thead><tr><th>Row</th></tr></thead><tbody>${
        Array.from({length: 20}, (_, i)=>`<tr><td>${i < 18 ? 'ZZmatch' : 'other'} ${i + 1}</td></tr>`).join('')}</tbody></table></div>`);
      await new Promise(z=>setTimeout(z, 200));
      const t0 = document.getElementById('zzFt');
      const before = t0.__pgBar ? t0.__pgBar.querySelector('.pg-info').textContent.replace(/\s+/g, ' ').trim() : '';
      filterTable('zzFt', 'zzmatch');
      const bar = document.getElementById('zzFt').__pgBar;
      const shown = [...document.querySelectorAll('#zzFt tbody tr')].filter(r=>getComputedStyle(r).display !== 'none').length;
      return {before, after: bar ? bar.querySelector('.pg-info').textContent.replace(/\s+/g, ' ').trim() : '', shown};
    });
    if(!/1–15 of 20$/.test(r.before) || !/^Page 1 of 2 · 1–15 of 18$/.test(r.after) || r.shown !== 15) throw new Error(JSON.stringify(r));
    return r.before + ' → filtered: ' + r.after;
  });

  await t.step('a list in a dialog is paged; layout tables (the permissions matrix) are left whole', async () => {
    const r = await t.eval(async ()=>{
      openModal('ZZ dialog list', `<div class="table-wrap"><table id="zzDlg"><thead><tr><th>N</th></tr></thead><tbody>${Array.from({length: 22}, (_, i)=>`<tr><td>ZZ row ${i + 1}</td></tr>`).join('')}</tbody></table></div>`, '<button class="btn" onclick="closeModal()">Close</button>');
      await new Promise(z=>setTimeout(z, 120));
      const dlg = document.getElementById('zzDlg').__pgBar;
      const info = dlg ? dlg.querySelector('.pg-info').textContent.replace(/\s+/g, ' ').trim() : '';
      closeModal();
      const host = document.createElement('div'); host.innerHTML = `<table class="perm-table"><tbody>${Array.from({length: 30}, (_, i)=>`<tr><td>m${i}</td></tr>`).join('')}</tbody></table>`;
      document.getElementById('content').appendChild(host); await new Promise(z=>setTimeout(z, 120));
      const perm = host.querySelectorAll('tr.pg-hide').length;
      host.remove();
      return {info, perm};
    });
    if(!/^Page 1 of 2 · 1–15 of 22$/.test(r.info) || r.perm !== 0) throw new Error(JSON.stringify(r));
    return 'dialog: ' + r.info + ' · permissions matrix: all 30 rows';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
