/* SHARE OF THE TOTAL ON THE DASHBOARD CARDS (11-12-2026). Asked: "in all Live AUM, Live SIP, Clients, beside the
   number show the percentage of total". Each line of every cut shows its share of the card's own total: of the
   AUM, of the SIP book, of the clients (a client in two products counts once in the total and under each product,
   so those add past 100). Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  await t.step('every line on the three cards carries its share of the card total', async () => {
    const r = await t.eval(async () => {
      const card = (rows, total, key) => {
        const box = document.createElement('div');
        box.innerHTML = mdBreakdownCard({key, title: 'ZZ ' + key, money: key !== 'clients', total, cuts: {product: rows}});
        return [...box.querySelectorAll('.md-bar')].map(b => b.querySelector('.md-bar-lbl').textContent + '=' + ((b.querySelector('.md-bar-pct') || {}).textContent || ''));
      };
      return {
        aum: card([{label: 'Mutual Fund', value: 900}, {label: 'Stocks', value: 99.95}, {label: 'SIF', value: 0.05}], 1000, 'zzaum'),
        sip: card([{label: 'Mutual Fund', value: 75}, {label: 'SIF', value: 25}], 100, 'zzsip'),
        clients: card([{label: 'Mutual Fund', value: 1447}, {label: 'Stocks', value: 88}], 2235, 'zzclients'),
      };
    });
    const want = {aum: ['Mutual Fund=90%', 'Stocks=10%', 'SIF=<0.1%'], sip: ['Mutual Fund=75%', 'SIF=25%'], clients: ['Mutual Fund=64.7%', 'Stocks=3.9%']};
    for(const k of Object.keys(want)) if(JSON.stringify(r[k]) !== JSON.stringify(want[k])) throw new Error(k + ': ' + JSON.stringify(r[k]));
    return 'AUM ' + r.aum.join(', ') + ' · SIP ' + r.sip.join(', ') + ' · Clients ' + r.clients.join(', ');
  });

  await t.step('the dashboard itself draws them on Live AUM, Live SIP and Number of Clients', async () => {
    const r = await t.eval(async () => {
      const now = new Date().toISOString();
      [['ZZ Pct One', 'Mutual Fund', 28586880290], ['ZZ Pct Two', 'Stocks', 2196523270], ['ZZ Pct Three', 'Portfolio Management Services', 549054270]].forEach(([n, prod, cur]) => {
        const c = {id: uid('CMS'), cmsName: n, rmName: currentUser, branch: DB.config.branches[0], createdAt: now}; initState('CMS', c); DB.clients.push(c);
        DB.platformHoldings.push({id: uid('PHD'), clientId: c.id, platform: 'Finowise', product: prod, report: 'AUM', invested: cur * 0.8, current: cur, source: 'zz'});
      });
      await save('clients'); await save('platformHoldings');
      navigate('dashboard'); await new Promise(z => setTimeout(z, 600));
      return [...document.querySelectorAll('.md-card')].map(c => ({t: (c.querySelector('.section-title') || {}).textContent || '',
        bars: c.querySelectorAll('.md-bar').length, pcts: c.querySelectorAll('.md-bar .md-bar-pct').length}))
        .filter(c => /live aum|live sip|number of clients/i.test(c.t));
    });
    if(process.env.BOSS_SHOTS){ await t.eval(() => { const c = [...document.querySelectorAll('.md-card')].find(x => /live aum/i.test(x.textContent)); if(c) c.scrollIntoView(); });
      await t.page.screenshot({path: require('path').join(process.env.BOSS_SHOTS, 'dashboard-pct.png')}); }
    if(r.length !== 3) throw new Error('cards: ' + JSON.stringify(r));
    if(!r.some(c => c.bars > 0)) throw new Error('nothing drawn: ' + JSON.stringify(r));
    const bad = r.filter(c => c.bars !== c.pcts);
    if(bad.length) throw new Error('lines without a share: ' + JSON.stringify(bad));
    return r.map(c => c.t.trim() + ' ' + c.pcts + '/' + c.bars).join(' · ');
  });

  /* 11-12-2026, reported with a screenshot: on a narrow card the share was cut off at the card's edge ("89.", "6.9"). */
  await t.step('on narrow and wide cards every share sits inside its card, in one aligned column', async () => {
    const out = [];
    for(const w of [760, 1000, 1500]){
      await t.page.setViewportSize({width: w, height: 950});
      await t.wait(400);
      const r = await t.eval(() => [...document.querySelectorAll('.md-card')].filter(c => /live aum|live sip|number of clients/i.test(c.textContent)).map(c => {
        const box = c.getBoundingClientRect();
        const pcts = [...c.querySelectorAll('.md-bar-pct')].map(e => e.getBoundingClientRect());
        const vals = [...c.querySelectorAll('.md-bar-p .md-bar-val')].map(e => e.getBoundingClientRect());
        const rights = pcts.map(p => Math.round(p.right));
        return {w: Math.round(box.width), n: pcts.length,
          outside: pcts.filter(p => p.right > box.right - 4 || p.left < box.left).length,
          clipped: [...c.querySelectorAll('.md-bar-pct')].filter(e => e.scrollWidth > e.clientWidth + 1).length,
          overlap: pcts.filter((p, k) => vals[k] && vals[k].right > p.left + 1).length,
          spread: rights.length ? Math.max(...rights) - Math.min(...rights) : 0};
      }));
      r.forEach(c => { if(c.outside || c.clipped || c.overlap || c.spread > 1) throw new Error(w + 'px window, ' + c.w + 'px card: ' + JSON.stringify(c)); });
      out.push(w + 'px: cards ' + r.map(c => c.w).join('/'));
    }
    if(process.env.BOSS_SHOTS){ await t.page.setViewportSize({width: 760, height: 950}); await t.wait(400);
      await t.eval(() => { const c = [...document.querySelectorAll('.md-card')].find(x => /live aum/i.test(x.textContent)); if(c) c.scrollIntoView(); });
      await t.page.screenshot({path: require('path').join(process.env.BOSS_SHOTS, 'dashboard-pct-narrow.png')}); }
    return out.join(' · ');
  });
});
