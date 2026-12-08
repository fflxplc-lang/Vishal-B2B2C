/* DASHBOARD (03-12-2026): no Partner Business section; Brokerage and Earning
   cards; Business Opportunities tiles; a partner sees the company's cards on
   their own business, with a Team / Own toggle. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();

  await t.step('the company dashboard: no Partner Business, Brokerage and Earning cards, Business Opportunities', async () => {
    const r = await t.eval(async () => {
      navigate('dashboard'); await new Promise(z => setTimeout(z, 600));
      const heads = [...document.querySelectorAll('.md-sec-head h2')].map(h => h.textContent.trim());
      const titles = [...document.querySelectorAll('#content .md-card .section-title')].map(x => x.textContent.trim().toLowerCase());
      return {heads, brokerage: titles.includes('brokerage'), earning: titles.includes('earning'), opps: !!document.getElementById('dashOpps')};
    });
    if(r.heads.includes('Partner Business') || !r.heads.includes('Business Opportunities') || !r.opps) throw new Error(JSON.stringify(r));
    if(!r.brokerage || !r.earning) throw new Error('money cards: ' + JSON.stringify(r));
    return r.heads.join(' · ') + '; Brokerage and Earning cards present';
  });

  await t.step('each opportunity counts the right clients and opens its list', async () => {
    const r = await t.eval(async () => {
      const now = new Date(), iso = now.toISOString();
      const inDays = n => { const d = new Date(now.getTime() + n * 86400000); return '1985-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
      const mk = (id, extra) => Object.assign({id, cmsName: id, rmName: currentUser, createdAt: iso}, extra || {});
      DB.clients.push(mk('ZZ-OP-BDAY', {dob: inDays(5)}), mk('ZZ-OP-RICH'), mk('ZZ-OP-MF'), mk('ZZ-OP-SIPX'), mk('ZZ-OP-BNC'), mk('ZZ-OP-DEBT'));
      DB.platformHoldings.push({id: 'PH-OP-1', clientId: 'ZZ-OP-RICH', product: 'Equity', current: 3000000},
        {id: 'PH-OP-2', clientId: 'ZZ-OP-MF', product: 'Mutual Fund', current: 50000},
        {id: 'PH-OP-3', clientId: 'ZZ-OP-DEBT', product: 'NCD', current: 200000});
      DB.platformSips.push({id: 'PS-OP-1', clientId: 'ZZ-OP-SIPX', monthlyAmount: 2000, status: 'Ceased'},
        {id: 'PS-OP-2', clientId: 'ZZ-OP-BNC', monthlyAmount: 3000, status: 'Bounced', reportAsOn: iso.slice(0, 10)},
        {id: 'PS-OP-3', clientId: 'ZZ-OP-MF', monthlyAmount: 1000, status: 'Active'});
      DB.leads.push({id: 'ZZ-OP-L1', firstName: 'ZZ', lastName: 'MF Lead', productInterest: 'Mutual Funds', assignedTo: currentUser, createdAt: iso},
        {id: 'ZZ-OP-L2', firstName: 'ZZ', lastName: 'PMS Lead', productInterest: 'PMS', assignedTo: currentUser, createdAt: iso});
      const tiles = dashOppsData(), has = (k, id) => (tiles.find(x => x.k === k) || {list: []}).list.some(x => x.id === id);
      const out = {bday: has('bday', 'ZZ-OP-BDAY'), hnw: has('hnw', 'ZZ-OP-RICH') && !has('hnw', 'ZZ-OP-MF'), nomf: has('nomf', 'ZZ-OP-RICH') && !has('nomf', 'ZZ-OP-MF'),
        nosip: has('nosip', 'ZZ-OP-RICH') && !has('nosip', 'ZZ-OP-MF'), ceased: has('ceased', 'ZZ-OP-SIPX'), bounced: has('bounced', 'ZZ-OP-BNC'),
        debt: has('debt', 'ZZ-OP-DEBT'), mf: has('mfleads', 'ZZ-OP-L1'), pms: has('pmsleads', 'ZZ-OP-L2')};
      navigate('dashboard'); await new Promise(z => setTimeout(z, 400));
      document.querySelector('[data-opp="bday"]').click();
      out.list = [...document.querySelectorAll('#oppTable tbody tr')].map(tr => tr.cells[0].textContent.trim()).includes('ZZ-OP-BDAY');
      closeModal();
      return out;
    });
    const bad = Object.entries(r).filter(([, v]) => !v).map(([k]) => k);
    if(bad.length) throw new Error('wrong: ' + bad.join(', '));
    return 'birthday in 5 days, HNW ₹30 L, not in MF, not in SIP, ceased SIP, bounced SIP, NCD, MF and PMS leads — each counted; a tile opens its list';
  });

  await t.step('a partner sees the company cards on their own business, and switches Team / Own', async () => {
    const r = await t.eval(async () => {
      const now = new Date().toISOString();
      const rec = {id: 'POB-DB-1', partnerId: 'PMS-DB-1', firstName: 'Dina', lastName: 'Partner', partnerCode: 'FLX-DB-1', role: 'Sherpa', assignedTo: currentUser, createdAt: now, payments: [], tasks: []};
      initState('POB', rec); rec.pobStage = 'active'; pobRecords().push(rec);
      DB.team.push({id: 'TM-DB-DINA', name: 'Dina Partner', email: 'dina.db@example.com', role: 'Sherpa', status: 'Active', scope: 'team', perms: {}, adminFlags: {},
        partnerPobId: 'POB-DB-1', partnerLevel: 'L3', createdAt: now},
        {id: 'TM-DB-KID', name: 'Kid Partner', email: 'kid.db@example.com', role: 'Ninja', status: 'Active', scope: 'own', perms: {}, adminFlags: {}, partnerLevel: 'L1', parentUserId: 'TM-DB-DINA', createdAt: now});
      DB.clients.push({id: 'ZZ-DB-OWN', cmsName: 'ZZ Dina Client', partnerPobId: 'POB-DB-1', rmName: 'TM-DB-DINA', createdAt: now},
        {id: 'ZZ-DB-KIDC', cmsName: 'ZZ Kid Client', rmName: 'TM-DB-KID', createdAt: now});
      const admin = currentUser; currentUser = 'TM-DB-DINA'; window._dashWho = '';
      navigate('dashboard'); await new Promise(z => setTimeout(z, 500));
      const titles = [...document.querySelectorAll('#content .md-card .section-title')].map(x => x.textContent.trim().toLowerCase());
      const toggle = [...document.querySelectorAll('#dashTeamOwn button')].map(b => b.textContent.trim());
      const teamClients = mdClients().map(c => c.id).filter(id => /^ZZ-DB-/.test(id)).sort();
      [...document.querySelectorAll('#dashTeamOwn button')].find(b => b.textContent.trim() === 'Own').click();
      await new Promise(z => setTimeout(z, 300));
      const ownClients = mdClients().map(c => c.id).filter(id => /^ZZ-DB-/.test(id)).sort();
      const bar = document.getElementById('dashScope').textContent;
      window._dashWho = ''; currentUser = admin; render();
      return {aum: titles.includes('live aum'), clients: titles.includes('number of clients'), projects: titles.includes('project summary'), toggle, teamClients, ownClients, bar};
    });
    const bad = [];
    if(r.aum || r.clients || r.projects) bad.push('cards (Live AUM and Number of Clients are on the partner home since 07-12-2026) ' + JSON.stringify(r));
    if(r.toggle.join() !== 'Team,Own') bad.push('toggle ' + r.toggle);
    if(r.teamClients.join() !== 'ZZ-DB-KIDC,ZZ-DB-OWN' || r.ownClients.join() !== 'ZZ-DB-OWN' || !/your own business/.test(r.bar)) bad.push('scope ' + JSON.stringify(r));
    if(bad.length) throw new Error(bad.join(' | '));
    return 'no repeated Live AUM / Number of Clients on a partner’s dashboard (the home shows them), no Project Summary; Team shows Dina’s and her team’s clients, Own only hers';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
