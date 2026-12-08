/* MFD GROWTH ASSESSMENT IN THE PARTNER REVIEW MEETING (04-12-2026).

   The review form has an MFD Growth Assessment: the partner's current
   business read from their book, the income they want, and what it takes —
   the same answers as the Freedomlifex assessment sheet (25 Cr, 300 clients,
   ₹15 L SIP book … → 127 new SIPs a month, AUM to 94.29 Cr). The plan is
   kept with the meeting; the next review compares today against where that
   plan said they would be. */
const {suite} = require('../lib/harness');

suite({mail: true}, async t => {
  await t.home();
  let ids;

  await t.step('a partner with a book: two clients, holdings and SIPs', async () => {
    ids = await t.eval(async () => {
      window.alert = () => {}; window.confirm = () => true;
      const now = new Date().toISOString();
      const r = {id: 'POB-GA-1', partnerId: 'PMS-GA-1', firstName: 'Gita', lastName: 'Growth', email: 'gita.growth@example.com', partnerCode: 'FLX-GA-01',
        role: 'Ninja', assignedTo: currentUser, createdAt: now, payments: [], tasks: []};
      initState('POB', r); r.pobStage = 'active'; pobRecords().push(r);
      DB.team.push({id: 'TM-GA-1', name: 'Gita Growth', email: 'gita.growth@example.com', role: 'Ninja', status: 'Active', scope: 'own', perms: {}, adminFlags: {},
        partnerPobId: r.id, partnerLevel: 'L2', parentUserId: currentUser, createdAt: now});
      ['CL-GA-1', 'CL-GA-2'].forEach((id, i) => {
        DB.clients.push({id, cmsName: 'Ga Client ' + i, partnerPobId: r.id, createdAt: now});
        DB.platformHoldings.push({id: 'PH-GA-' + i, clientId: id, platform: 'NJ', product: 'MF', current: 2500000, invested: 2000000});
        DB.platformSips.push({id: 'PS-GA-' + i, clientId: id, monthlyAmount: 3000});
      });
      await save('pjOnboarding'); await save('team'); await save('clients'); await save('platformHoldings'); await save('platformSips');
      const s = prvSubject('P:POB-GA-1');
      await prvStart(s.key);
      const m = prvOpenMeeting(s);
      m.meetingType = 'Monthly'; m.meetingMode = 'Online'; m.prvStage = 'review'; await save('pjReviews');
      return {key: s.key, mid: m.id};
    });
    return 'Gita: ₹50 L AUM, 2 clients, 2 SIPs of ₹3,000; a review meeting at the review form';
  });

  await t.step('the form reads the current business from the book', async () => {
    const r = await t.eval(async ids => {
      prvOpenReview(ids.mid);
      const v = k => document.getElementById('mfd_' + k).value;
      return {aum: v('aum'), clients: v('clients'), sip: v('sip'), sips: v('sips'), ticket: v('ticket'), title: [...document.querySelectorAll('#modalBody .section-title')].map(x => x.textContent).join(' | ')};
    }, ids);
    if(r.aum !== '0.5' || r.clients !== '2' || r.sip !== '0.06' || r.sips !== '2' || r.ticket !== '3000' || !/MFD Growth Assessment/.test(r.title)) throw new Error(JSON.stringify(r));
    return 'AUM 0.5 Cr, 2 clients, SIP book 0.06 L, 2 SIPs, ticket ₹3,000';
  });

  await t.step('the sheet’s example gives the sheet’s answers', async () => {
    const r = await t.eval(async () => {
      const set = (k, v) => { const el = document.getElementById('mfd_' + k); el.value = v; el.dispatchEvent(new Event('input', {bubbles: true})); };
      Object.entries({aum: 25, clients: 300, sip: 15, sips: 500, trail: '0.70', cost: 50000, goal: 500000, years: 5, mkt: 11, red: 8, att: 15, lump: 5, ticket: 3000}).forEach(([k, v]) => set(k, v));
      const out = document.getElementById('mfdOut').innerText.replace(/\s+/g, ' ');
      const row = n => [...document.querySelectorAll('#mfdTable tbody tr')][n].innerText.replace(/\s+/g, ' ');
      const m1 = row(0), m3 = row(2);
      if(window.SHOT) document.querySelector('#mfdOut').scrollIntoView();
      mfdSetPer('annual');
      const years = document.querySelectorAll('#mfdTable tbody tr').length;
      return {out, m1, m3, years};
    });
    const want = ['127 new SIPs every month', '94.29 Cr', '1,45,833', '5,50,000', '4,04,167', '30.4%', '2.64% (vs 0.70%)', '3,80,700', '1,68,42,642', '7,914 (+7,614)', '8,33,333'];
    const miss = want.filter(w => !r.out.includes(w));
    if(miss.length) throw new Error('missing ' + miss.join(', ') + ' in ' + r.out.slice(0, 600));
    if(!/Month 1 25\.25 Cr \+1\.0% ₹ ?18,61,950 621 427 127 ₹ ?1,47,302 ₹ ?17,67,619/.test(r.m1) || !/Month 3 25\.86 Cr \+1\.3% ₹ ?25,72,332 857 681/.test(r.m3)) throw new Error(r.m1 + ' / ' + r.m3);
    if(r.years !== 5) throw new Error('annual rows ' + r.years);
    return '127 SIPs a month, AUM to 94.29 Cr, 30.4% CAGR; ' + r.m1;
  });

  await t.step('the plan is saved with the meeting and goes into the minutes', async () => {
    const r = await t.eval(async ids => {
      await prvSaveReview(ids.mid, true);
      const m = prvFind(ids.mid), s = prvSubject(ids.key);
      return {g: m.form.growth, mom: prvMomText(s, m), stage: m.prvStage};
    }, ids);
    if(!r.g || r.g.newSips !== 127 || Math.round(r.g.target / 1e5) !== 9429 || r.stage !== 'mom') throw new Error(JSON.stringify(r.g));
    if(!/Growth plan/.test(r.mom) || !/about 127 a month/.test(r.mom)) throw new Error(r.mom);
    return 'kept: 127 SIPs, target 94.29 Cr; minutes: ' + r.mom.split('\n').find(l => /New SIPs needed/.test(l)).trim();
  });

  await t.step('three months on, the next review compares today against that plan', async () => {
    const r = await t.eval(async ids => {
      const m = prvFind(ids.mid);
      m.prvStage = 'done'; m.completedAt = new Date(Date.now() - 91 * 86400000).toISOString(); await save('pjReviews');
      const s = prvSubject(ids.key);
      await prvStart(s.key);
      const m2 = prvOpenMeeting(s); m2.prvStage = 'review'; await save('pjReviews');
      prvOpenReview(m2.id);
      const cmp = [...document.querySelectorAll('#mfdCompare tbody tr')].map(tr => tr.innerText.replace(/\s+/g, ' '));
      const goal = document.getElementById('mfd_goal').value, aum = document.getElementById('mfd_aum').value;
      closeModal();
      window._prvTab = 'datareview'; navigate('ptprofile', s.key); await new Promise(z => setTimeout(z, 200));
      const txt = document.getElementById('content').innerText; const dr = /Growth Plan vs Actual/i.test(txt);
      return {cmp, goal, aum, dr};
    }, ids);
    const bad = [];
    if(r.cmp.length !== 5 || !/^AUM 25\.86 Cr 0\.50 Cr/.test(r.cmp[0]) || !/% of plan/.test(r.cmp[0])) bad.push('compare ' + JSON.stringify(r.cmp));
    if(r.goal !== '500000' || r.aum !== '0.5') bad.push('carried ' + r.goal + ' / ' + r.aum);
    if(!r.dr) bad.push('Data Review has no plan vs actual');
    if(bad.length) throw new Error(bad.join(' | '));
    return r.cmp[0] + '; goal carried over, today’s book read fresh; Data Review shows it too';
  });

  await t.step('actual vs asking charts: three of them, each can be enlarged and downloaded', async () => {
    const r = await t.eval(async ids => {
      const s = prvSubject(ids.key), m2 = prvOpenMeeting(s);
      prvOpenReview(m2.id);
      const cards = [...document.querySelectorAll('#mfdOut [data-mfdcard]')].map(c => c.dataset.mfdcard);
      const rates = document.getElementById('mfdRates').innerText.replace(/\s+/g, ' ');
      const aumSvg = document.querySelector('[data-mfdcard="aum"] svg');
      const legend = aumSvg.textContent;
      const paths = aumSvg.querySelectorAll('path').length, dots = aumSvg.querySelectorAll('circle').length;
      document.querySelector('[data-mfdcard="rate"] button').click();
      const big = document.getElementById('mfdBig');
      const bigInfo = big && {title: big.innerText.split('\n')[0], w: big.querySelector('svg').getBoundingClientRect().width};
      if(window.SHOT) await new Promise(z => setTimeout(z, 100));
      return {cards, rates, legend, paths, dots, bigInfo, modal: !!document.getElementById('mfd_aum')};
    }, ids);
    if(process.env.SHOT) await t.page.screenshot({path: process.env.SHOT + '/mfd-chart-big.png'});
    const r2 = await t.eval(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
      const closed = !document.getElementById('mfdBig'), formStill = !!document.getElementById('mfd_aum');
      let name = '', type = '', size = 0;
      const made = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
      const got = new Promise(z => {
        URL.createObjectURL = b => { type = b.type; size = b.size; return 'about:blank'; };
        HTMLAnchorElement.prototype.click = function(){ name = this.download; z(); };
      });
      mfdDownload('aum');
      await Promise.race([got, new Promise(z => setTimeout(z, 4000))]);
      URL.createObjectURL = made; HTMLAnchorElement.prototype.click = click;
      return {closed, formStill, name, type, size};
    });
    if(process.env.SHOT) await t.page.screenshot({path: process.env.SHOT + '/mfd-charts.png', fullPage: false});
    const bad = [];
    if(r.cards.join() !== 'aum,rate,sips') bad.push('cards ' + r.cards);
    if(!/AUM growth a year .*asking .*actual/.test(r.rates) || !/New SIPs a month 127 asking/.test(r.rates)) bad.push('rates ' + r.rates);
    if(!/Asking \(plan of/.test(r.legend) || !/Actual AUM/.test(r.legend) || !/Revised plan/.test(r.legend) || r.dots < 1) bad.push('aum chart ' + r.legend + ' dots ' + r.dots);
    if(!r.bigInfo || !/Growth rate per month/.test(r.bigInfo.title) || r.bigInfo.w < 900 || !r.modal) bad.push('enlarge ' + JSON.stringify(r.bigInfo));
    if(!r2.closed || !r2.formStill) bad.push('escape closed the form too');
    if(r2.type !== 'image/png' || r2.size < 5000 || r2.name !== 'Gita Growth - AUM - asking vs actual.png') bad.push('download ' + JSON.stringify(r2));
    if(bad.length) throw new Error(bad.join(' | '));
    return r.rates + '; enlarged to ' + Math.round(r.bigInfo.w) + 'px; downloaded ' + r2.name + ' (' + r2.size + ' bytes)';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
