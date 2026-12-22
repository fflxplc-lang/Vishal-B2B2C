/* THE DASHBOARD IN LINE (09-12-2026). Reported with a screenshot: "the dashboard is not organized".
   - every card of a row starts at the same height (the first used to stand 14px above the rest, because
     ".card + .card" gave every later card a top margin inside the grid) and the cards of a row are one height
   - a card's figure sits on its title's line, the note under both
   - someone who need not punch sees "Punch In / Out not required" once in the header, not twice
   Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('each row of dashboard cards starts level and the cards of a row are one height', async () => {
    await t.page.setViewportSize({width: 1366, height: 1200});
    const r = await t.eval(async ()=>{
      navigate('dashboard'); await new Promise(z=>setTimeout(z, 600));
      const grid = document.querySelector('.md-grid');
      const rows = new Map();
      for(const c of grid.children){ const b = c.getBoundingClientRect(); const k = Math.round(b.top / 40); (rows.get(k) || rows.set(k, []).get(k)).push({top: Math.round(b.top), h: Math.round(b.height)}); }
      const list = [...rows.values()].filter(x=>x.length > 1);
      const head = document.querySelector('.md-grid .md-card .md-head');
      const title = head && head.querySelector('.section-title').getBoundingClientRect(), total = head && head.querySelector('.md-total').getBoundingClientRect();
      return {rows: list, level: list.every(x=>new Set(x.map(y=>y.top)).size === 1), sameH: list.every(x=>new Set(x.map(y=>y.h)).size === 1),
        figureOnTitle: !!(title && total && Math.abs(title.bottom - total.bottom) < 12)};
    });
    if(!r.rows.length) throw new Error('no row of cards to check');
    if(!r.level) throw new Error('cards of a row start at different heights: ' + JSON.stringify(r.rows));
    if(!r.sameH) throw new Error('cards of a row differ in height: ' + JSON.stringify(r.rows));
    if(!r.figureOnTitle) throw new Error('the figure is not on its title\'s line');
    return r.rows.length + ' rows, each level and one height; figure on the title line';
  });

  await t.step('punch not required: the header says so once', async () => {
    const r = await t.eval(async ()=>{
      const cfg = DB.hrConfig = Object.assign({}, DB.hrConfig);
      const was = (cfg.punchExempt || []).slice();
      cfg.punchExempt = was.concat([me().id]);
      const html = hrPunchWidgetHtml();
      cfg.punchExempt = was;
      return (html.match(/Punch In \/ Out not required/g) || []).length;
    });
    if(r !== 1) throw new Error('shown ' + r + ' times');
    return 'once';
  });
});
