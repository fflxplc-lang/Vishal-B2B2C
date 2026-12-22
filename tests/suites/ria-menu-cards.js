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
    /* The bento welcome (90c24d4, in the same upgrade) drew the cards at 14px corners with 34px icon badges. */
    if(!['14px', '16px'].includes(r.radius) || r.rowTops !== 3 || !r.stacked || ![34, 40].includes(r.iconW) || r.tints < 6 || Number(r.greet) < 700) throw new Error(JSON.stringify(r));
    return '6 cards in 3 rows · ' + r.radius + ' corners · ' + r.iconW + 'px tinted icons (' + r.tints + ' tints) · title above blurb';
  });
  await t.step('a card opens its options as styled rows', async () => {
    const r = await t.eval(async ()=>{
      document.querySelector('.ria-tile[data-c="status"]').click();
      await new Promise(z=>setTimeout(z, 300));
      const sub = document.querySelector('.ria-sub');
      /* the bento welcome opens the card's options in a drill-down panel, with a Back, in place of the cards */
      const panel = document.querySelector('.ria-sub-panel');
      return {on: !!document.querySelector('.ria-tile.on[data-c="status"]') || /check status/i.test(panel ? (panel.querySelector('.ria-sub-title') || panel).textContent : ''),
        sub: !!sub, br: sub ? getComputedStyle(sub).borderTopStyle : '', rows: panel ? panel.querySelectorAll('.ria-sub').length : document.querySelectorAll('.ria-sub').length};
    });
    if(!r.on || !r.sub || r.br !== 'solid' || r.rows < 3) throw new Error(JSON.stringify(r));
    return 'Check Status highlighted, its options listed';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
