/* PARTNER HOME (07-12-2026): a partner's dashboard opens on a visual home —
   welcome and level badge, four KPI tiles with sparklines, this month's
   target ring, the road to the next level, recent achievements, a six-month
   AUM / SIP book chart, quick actions, the target strip and the next-level
   banner — all read from the partner's own clients and Partner Journey
   record. Staff never see it. Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('staff do not get the partner home', async () => {
    const r = await t.eval(async () => { navigate('dashboard'); await new Promise(z => setTimeout(z, 400)); return !!document.querySelector('#content .ph'); });
    if(r) throw new Error('an admin sees the partner home');
    return 'no partner home on the company dashboard';
  });

  await t.step('a Ninja sees their book, targets, road and achievements', async () => {
    const r = await t.eval(async () => {
      const now = new Date(), iso = now.toISOString(), today = iso.slice(0, 10), year = today.slice(0, 4);
      const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 10)).toISOString();
      const rec = {id: 'POB-PH-1', partnerId: 'PMS-PH-1', firstName: 'Nina', lastName: 'Home', partnerCode: 'FLX-PH-1', role: 'Ninja', assignedTo: currentUser,
        createdAt: '2026-01-05T00:00:00Z', activatedAt: '2026-01-05T00:00:00Z', payments: [],
        ptTargets: {[year]: {business: 1000000, conversions: 2}},
        tasks: [{id: 'MS-PH-1', kind: 'milestone', title: 'Unlock Course A', course: 'Course A', metric: 'conversions', count: 1, status: 'Approved', approvedAt: lastMonth},
                {id: 'MS-PH-2', kind: 'milestone', title: 'Unlock Course B', course: 'Course B', metric: 'conversions', count: 5, status: 'Open'}]};
      initState('POB', rec); rec.pobStage = 'active'; pobRecords().push(rec);
      DB.team.push({id: 'TM-PH-NINA', name: 'Nina Home', email: 'nina.ph@example.com', role: 'Ninja', status: 'Active', scope: 'own', perms: {}, adminFlags: {},
        partnerPobId: 'POB-PH-1', partnerLevel: 'L1', createdAt: iso});
      DB.clients.push({id: 'ZZ-PH-C1', cmsName: 'ZZ Home Client', partnerPobId: 'POB-PH-1', rmName: 'TM-PH-NINA', createdAt: iso},
        {id: 'ZZ-PH-C2', cmsName: 'ZZ Older Client', partnerPobId: 'POB-PH-1', rmName: 'TM-PH-NINA', createdAt: lastMonth});
      DB.platformHoldings.push({id: 'PH-PH-1', clientId: 'ZZ-PH-C1', product: 'Mutual Fund', current: 4000000},
        {id: 'PH-PH-2', clientId: 'ZZ-PH-C2', product: 'Mutual Fund', current: 560000});
      DB.platformSips.push({id: 'PS-PH-1', clientId: 'ZZ-PH-C1', monthlyAmount: 24000, status: 'Active', startDate: '2026-01-10'});
      DB.transactions.push({id: 'TX-PH-1', clientId: 'ZZ-PH-C1', transactionType: 'Lumpsum Purchase', amount: 850000, status: 'Completed', initiatedDate: today, createdAt: iso});
      const admin = currentUser; currentUser = 'TM-PH-NINA'; window._dashWho = '';
      navigate('dashboard'); await new Promise(z => setTimeout(z, 600));
      const ph = document.querySelector('#content .ph');
      const txt = ph ? ph.textContent.replace(/\s+/g, ' ') : '';
      const tiles = [...document.querySelectorAll('.ph-tile')].map(x => x.querySelector('.ph-tile-lbl').textContent + '=' + x.querySelector('.ph-tile-num').textContent);
      const out = {has: !!ph, first: ph && document.querySelector('#content').firstElementChild === ph.parentElement ? true : !!ph, txt, tiles,
        sparks: document.querySelectorAll('.ph-tile .ph-spark').length, rings: document.querySelectorAll('.ph .ph-ring').length,
        trend: document.querySelectorAll('#btCard .bt-chart circle').length, acts: [...document.querySelectorAll('.ph-act b')].map(b => b.textContent),
        strip: [...document.querySelectorAll('.ph-strip-l')].map(x => x.textContent), step: (document.querySelector('.ph-step.on') || {}).textContent,
        cards: !!document.querySelector('#content .md-sec'),
        repeats: [...document.querySelectorAll('#content .md-card .section-title')].map(x => x.textContent.trim().toLowerCase()).filter(x => ['live aum', 'live sip', 'number of clients'].includes(x))};
      /* A phone: nothing wider than the screen. */
      out.wideBefore = document.documentElement.scrollWidth;
      currentUser = admin; window._dashWho = ''; render();
      return out;
    });
    const bad = [];
    if(!r.has) throw new Error('no partner home: ' + JSON.stringify(r).slice(0, 400));
    if(!/Welcome back, Nina/.test(r.txt) || !/Ninja/.test(r.txt) || r.step !== 'L1') bad.push('hero ' + r.txt.slice(0, 200));
    const want = ['Total AUM=₹45.6L', 'Active Clients=2', 'Monthly Net Sales=₹8.5L', 'Active SIP Book=₹24K'];
    if(r.tiles.join('|') !== want.join('|')) bad.push('tiles ' + r.tiles.join('|'));
    if(r.sparks !== 4) bad.push('sparks ' + r.sparks);
    if(r.rings < 2) bad.push('rings ' + r.rings);
    if(!/Target ₹10L/.test(r.txt) || !/Remaining\s*₹1.5L/.test(r.txt)) bad.push('target ' + r.txt);
    if(!/Next level Super Ninja/.test(r.txt) || !/Next unlock: Course B — 2 of 5 conversions/.test(r.txt) || !/1 of 2 unlocks/.test(r.txt)) bad.push('journey ' + r.txt);
    if(!/ZZ Home Client became your client/.test(r.txt) || !/₹8.5L Lumpsum Purchase — ZZ Home Client/.test(r.txt) || !/Unlocked Course A/.test(r.txt)) bad.push('achievements ' + r.txt);
    if(r.trend !== 12) bad.push('trend dots ' + r.trend);
    if(!r.acts.includes('My Clients')) bad.push('actions ' + r.acts);
    if(r.strip[0] !== 'Business amount' || !r.strip.includes('Leads converted to clients')) bad.push('strip ' + r.strip);
    if(!/Reach Super Ninja to open company ops support/.test(r.txt)) bad.push('banner ' + r.txt);
    if(!r.cards) bad.push('the company cards are gone from under it');
    if(r.repeats.length) bad.push('repeated cards ' + r.repeats);
    if(bad.length) throw new Error(bad.join(' | '));
    return r.tiles.join(' · ') + '; target ring, road (1 of 2 unlocks), achievements, chart, ' + r.acts.length + ' quick actions, strip of ' + r.strip.length;
  });

  await t.step('each tile opens what it counts', async () => {
    const r = await t.eval(async () => {
      const admin = currentUser; currentUser = 'TM-PH-NINA'; window._dashWho = ''; navigate('dashboard'); await new Promise(z => setTimeout(z, 400));
      const out = {};
      for (const k of ['aum', 'clients', 'sales', 'sip']) {
        document.querySelector(`.ph-tile[data-ph="${k}"]`).click(); await new Promise(z => setTimeout(z, 150));
        const m = document.getElementById('phDrill');
        out[k] = m ? {title: document.querySelector('.modal-overlay.open .modal-title, .modal h2, .modal-header h3, .modal-title') ? (document.querySelector('.modal-title') || document.querySelector('.modal h2') || {}).textContent : '', text: m.innerText.replace(/\s+/g, ' ')} : null;
        closeModal();
      }
      currentUser = admin; render();
      return out;
    });
    const bad = [];
    if(!r.aum || !/Mutual Fund/.test(r.aum.text) || !/ZZ Home Client ₹40,00,000/.test(r.aum.text)) bad.push('aum ' + JSON.stringify(r.aum));
    if(!r.clients || !/ZZ Home Client/.test(r.clients.text) || !/New/.test(r.clients.text) || !/ZZ Older Client/.test(r.clients.text)) bad.push('clients ' + JSON.stringify(r.clients));
    if(!r.sales || !/Lumpsum Purchase ₹8,50,000/.test(r.sales.text)) bad.push('sales ' + JSON.stringify(r.sales));
    if(!r.sip || !/ZZ Home Client/.test(r.sip.text) || !/₹24,000/.test(r.sip.text)) bad.push('sip ' + JSON.stringify(r.sip));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'AUM by product / asset class / platform with clients; active clients; this month’s transactions; the SIP book';
  });

  await t.step('Business Trend: Actual, Required and Both, month-wise and year-wise, following the period bar', async () => {
    const r = await t.eval(async () => {
      const admin = currentUser; currentUser = 'TM-PH-NINA'; window._dashWho = ''; window._dashPer = null; navigate('dashboard'); await new Promise(z => setTimeout(z, 400));
      const card = () => document.getElementById('btCard');
      const figs = () => document.getElementById('btFigs').innerText.replace(/\s+/g, ' ');
      const heads = () => [...document.querySelectorAll('#btTable tbody th')].map(x => x.textContent);
      const cols = () => [...document.querySelectorAll('#btTable thead th')].length - 2;
      const click = async sel => { document.querySelector(sel).click(); await new Promise(z => setTimeout(z, 200)); };
      const out = {bar: !!document.getElementById('dpBar'), both: {figs: figs(), heads: heads(), cols: cols()}};
      await click('[data-bt="tab:actual"]'); out.actual = {figs: figs(), heads: heads()};
      await click('[data-bt="tab:required"]'); out.required = {figs: figs(), heads: heads()};
      await click('[data-bt="tab:both"]');
      const grain = async v => { const el = document.getElementById('btGrain'); el.value = v; el.dispatchEvent(new Event('change')); await new Promise(z => setTimeout(z, 200)); };
      out.lines = document.querySelectorAll('#btCard .bt-chart path').length; out.legend = document.querySelector('#btCard .bt-legend').innerText.replace(/\s+/g, ' ');
      await grain('12'); out.twelve = cols();
      await grain('year'); out.year = {cols: cols(), last: [...document.querySelectorAll('#btTable thead th')].slice(-2, -1)[0].textContent};
      await grain('12');
      dpSetPer('kind', 'year'); await new Promise(z => setTimeout(z, 200));
      out.yearPeriod = {cols: cols(), figs: figs()};
      dpSetPer('kind', 'month'); window._dashPer = null; BT.grain = '6'; currentUser = admin; render();
      return out;
    });
    const bad = [];
    if(!r.bar) bad.push('no period bar on a partner dashboard');
    if(r.both.heads.join() !== 'Actual,Required,Gap' || r.both.cols !== 6 || r.lines !== 2 || r.legend !== 'Actual Required' || r.twelve !== 12 || !/Actual ₹8.5L/i.test(r.both.figs) || !/Required ₹10L/i.test(r.both.figs) || !/Shortfall −₹1.5L/i.test(r.both.figs) || !/Achieved 85%/i.test(r.both.figs)) bad.push('both ' + JSON.stringify(r.both));
    if(r.actual.heads.join() !== 'Actual' || /Required/i.test(r.actual.figs)) bad.push('actual ' + JSON.stringify(r.actual));
    if(r.required.heads.join() !== 'Required' || /Actual/i.test(r.required.figs)) bad.push('required ' + JSON.stringify(r.required));
    if(r.year.cols !== 5 || r.year.last !== String(new Date().getFullYear())) bad.push('year-wise ' + JSON.stringify(r.year));
    if(r.yearPeriod.cols !== 12 || !/Year \d{4}/i.test(r.yearPeriod.figs)) bad.push('yearly period ' + JSON.stringify(r.yearPeriod));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'Both: ' + r.both.figs + ' · Actual and Required tabs · 6 and 12 months, year-wise 5 years · the Yearly period gives Jan–Dec';
  });

  await t.step('the company dashboard has the Business Trend, and RM-wise narrows it', async () => {
    const r = await t.eval(async () => {
      window._dashView = ''; window._dashPerson = ''; navigate('dashboard'); await new Promise(z => setTimeout(z, 400));
      const has = !!document.getElementById('btCard');
      const req = () => { const m = /Required ₹?([\d.,]+[LKCr]*)/.exec(document.getElementById('btFigs').innerText.replace(/\s+/g, ' ')); return m ? m[1] : ''; };
      const all = btPartners().some(p => p.id === 'POB-PH-1');
      window._dashView = 'rm'; window._dashPerson = currentUser; render(); await new Promise(z => setTimeout(z, 200));
      const rm = btPartners().map(p => p.id).includes('POB-PH-1');
      window._dashView = ''; window._dashPerson = ''; render();
      return {has, all, rm};
    });
    if(!r.has || !r.all || !r.rm) throw new Error(JSON.stringify(r));
    return 'Business Trend on the company dashboard; the partner assigned to this RM counts towards Required RM-wise';
  });

  await t.step('on a phone the home fits the screen', async () => {
    await t.page.setViewportSize({width: 390, height: 844});
    const r = await t.eval(async () => {
      const admin = currentUser; currentUser = 'TM-PH-NINA'; navigate('dashboard'); await new Promise(z => setTimeout(z, 500));
      const ph = document.querySelector('#content .ph').getBoundingClientRect();
      const tile = document.querySelector('.ph-tile').getBoundingClientRect();
      const out = {doc: document.documentElement.scrollWidth, vw: innerWidth, phRight: Math.round(ph.right), tileW: Math.round(tile.width)};
      currentUser = admin; render();
      return out;
    });
    await t.page.setViewportSize({width: 1366, height: 900});
    if(r.doc > r.vw + 1 || r.phRight > r.vw + 1) throw new Error(JSON.stringify(r));
    return 'fits at 390px: ' + JSON.stringify(r);
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
