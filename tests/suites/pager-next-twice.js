// Asked 22-12-2026: "when we click on next page first time it is clickable but next time it is not". After a page
// turn the pager wrote its buttons inside a bar already on the page; the watcher that pages every redrawn table
// saw those new buttons as a redraw and wrote the bar again, every frame, for ever — so the next press landed on a
// button replaced between mouse-down and mouse-up, and no click happened. Real mouse clicks, several in a row,
// on a list paged in the page (a dialog table) and on a big list drawn a page at a time (LMS).
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  /* the page's one quiet redraw after its background load would take the test's table away: let it settle first */
  await t.eval(async () => { if(typeof deferredReady === 'function') await deferredReady(); await new Promise(r => setTimeout(r, 2500)); });
  const info = sel => t.eval(s => { const b = document.querySelector(s); return b ? b.querySelector('.pg-info').innerText : null; }, sel);
  const settles = sel => t.eval(async s => {
    const bar = document.querySelector(s); if(!bar) return -1;
    let n = 0; const o = new MutationObserver(m => { n += m.length; }); o.observe(bar, {childList: true, subtree: true});
    await new Promise(r => setTimeout(r, 600)); o.disconnect(); return n;
  }, sel);
  await t.step('a table paged in the page: Next, Next, Next, Previous, a number, All and back', async () => {
    await t.eval(() => {
      const rows = Array.from({length: 70}, (_, i) => `<tr><td>ZZ row ${i + 1}</td></tr>`).join('');
      document.getElementById('content').innerHTML = `<div class="table-wrap"><table id="zzPagerT"><thead><tr><th>Row</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    });
    await t.wait(300);
    const sel = '.pg-bar[data-pg$="|zzPagerT"]';
    const seen = [];
    for(let k = 0; k < 3; k++){
      await t.page.click(sel + ' .pg-next');
      await t.wait(250);
      seen.push((await info(sel)).match(/Page (\d+)/)[1]);
    }
    if(seen.join(',') !== '2,3,4') throw new Error('pages after Next ×3: ' + seen);
    const churn = await settles(sel);
    if(churn) throw new Error('the bar keeps redrawing itself (' + churn + ' changes in 0.6 s)');
    await t.page.click(sel + ' .pg-prev'); await t.wait(200);
    await t.page.click(sel + ' .pg-n[data-go="1"]'); await t.wait(200);
    const p1 = await info(sel);
    await t.page.click(sel + ' .pg-all'); await t.wait(200);
    const all = await t.eval(s => document.querySelector(s).innerText, sel);
    await t.page.click(sel + ' .pg-paged'); await t.wait(200);
    await t.page.click(sel + ' .pg-next'); await t.wait(200);
    const p2 = await info(sel);
    if(!/Page 1 of 5/.test(p1) || !/all 70/.test(all) || !/Page 2 of 5/.test(p2)) throw new Error([p1, all, p2].join(' | '));
    return 'Next ×3 → page 4; Previous, 1, All, 15 per page, Next → page 2';
  });
  await t.step('LMS, drawn a page at a time: Next three times in a row', async () => {
    await t.eval(async () => {
      const now = new Date().toISOString();
      DB.leads = DB.leads.filter(l => !/^LMS-ZZPG/.test(l.id)).concat(Array.from({length: 60}, (_, i) => ({id: 'LMS-ZZPG' + i, firstName: 'ZZ Pager', lastName: String(i),
        assignedTo: currentUser, branch: (me() || {}).branch || '', status: 'new', createdAt: now})));
      window._pg = {}; navigate('lms');
    });
    await t.wait(500);
    const sel = '#content .pg-bar';
    const start = await info(sel);
    const seen = [];
    for(let k = 0; k < 3; k++){ await t.page.click(sel + ' .pg-next'); await t.wait(400); seen.push((await info(sel)).match(/Page (\d+)/)[1]); }
    const s0 = Number(start.match(/Page (\d+)/)[1]);
    if(seen.join(',') !== [s0 + 1, s0 + 2, s0 + 3].join(',')) throw new Error('from ' + start + ': ' + seen);
    const churn = await settles(sel);
    if(churn) throw new Error('the LMS bar keeps redrawing itself (' + churn + ')');
    return start.replace(/\s+/g, ' ') + ' → page ' + seen[2];
  });
});
