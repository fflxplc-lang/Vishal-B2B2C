/* RIA AI MENU — THE CATEGORIES ARE CARDS (25-11-2026).
   Reported: the six categories drew as bare grey buttons, the title run into its blurb ("Most
   AskedKYC, mandate…") — every RIA style had been lost when the RIA code came across. Each is a
   card: rounded, a tinted icon square, the title on its own line above the blurb, two to a row. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.page.setViewportSize({width: 1280, height: 860});
  await t.step('six cards, two to a row, icon square, title above blurb', async () => {
    const r = await t.eval(async ()=>{
      if(!document.querySelector('.ria-tile')) aiTogglePanel();
      await new Promise(z=>setTimeout(z, 400));
      const tiles = [...document.querySelectorAll('.ria-tile')];
      const box = el => el.getBoundingClientRect();
      const first = tiles[0], t1 = first.querySelector('.ria-tile-t'), b1 = first.querySelector('.ria-tile-b'), i1 = first.querySelector('.ria-tile-i');
      const cs = getComputedStyle(first), ics = getComputedStyle(i1);
      return {n: tiles.length, radius: cs.borderRadius, bg: cs.backgroundColor, rowTops: [...new Set(tiles.map(x=>Math.round(box(x).top)))].length,
        stacked: box(b1).top >= box(t1).bottom - 1, iconW: Math.round(box(i1).width), iconBg: ics.backgroundColor,
        tints: new Set(tiles.map(x=>getComputedStyle(x.querySelector('.ria-tile-i')).backgroundColor)).size,
        greet: getComputedStyle(document.querySelector('.ria-greet')).fontWeight};
    });
    if(r.n !== 6) throw new Error(r.n + ' tiles');
    if(r.radius !== '16px' || r.rowTops !== 3 || !r.stacked || r.iconW !== 40 || r.tints < 6 || Number(r.greet) < 700) throw new Error(JSON.stringify(r));
    return '6 cards in 3 rows · 16px corners · 40px tinted icons (' + r.tints + ' tints) · title above blurb';
  });
  await t.step('a card opens its options as styled rows', async () => {
    const r = await t.eval(async ()=>{
      document.querySelector('.ria-tile[data-c="status"]').click();
      await new Promise(z=>setTimeout(z, 300));
      const sub = document.querySelector('.ria-sub');
      return {on: !!document.querySelector('.ria-tile.on[data-c="status"]'), sub: !!sub, br: sub ? getComputedStyle(sub).borderTopStyle : ''};
    });
    if(!r.on || !r.sub || r.br !== 'solid') throw new Error(JSON.stringify(r));
    return 'Check Status highlighted, its options listed';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
