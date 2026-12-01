/* NO BUTTON BREAKS ON A NAME WITH AN APOSTROPHE (24-11-2026).

   Reported on Create DST: "Uncaught SyntaxError: missing ) after argument list". A value put into
   an inline handler with esc() reaches the script with its apostrophe restored, so a client called
   D'Souza turned onclick="x('…')" into broken JavaScript. Every page here is drawn over records whose
   names carry apostrophes and quotes, and every inline handler on screen must compile. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('records named D\'Souza, O\'Brien & "Sons", Anita\'s Trust — clients, leads, team, partner, tasks, holdings', async () => {
    await t.eval(async ()=>{
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(x=>x.name || x).find(x=>x && x !== ADMIN_ROLE) || 'Executive';
      DB.team.push({id: 'USR-ZZQ1', name: "ZZ Ri'ya D'Costa", email: 'zz.q@finowise.test', role, status: 'Active', scope: 'own', branch: "Varanasi", perms: {}, adminFlags: {}, createdAt: now});
      await save('team');
      DB.partners = (DB.partners || []).concat([{id: 'PRT-ZZQ1', name: "ZZ O'Brien & \"Sons\"", createdAt: now}]); await save('partners');
      const mk = (id, name)=>{ const c = {id, cmsName: name, rmName: currentUser, branch: 'Varanasi', clientCategory: 'Alpha', referrerPartnerId: 'PRT-ZZQ1', createdAt: now}; initState('CMS', c); DB.clients.push(c); return c; };
      const a = mk('CMS-ZZQ1', "ZZ Anita D'Souza"), b = mk('CMS-ZZQ2', 'ZZ "Quoted" O\'Neil'), c = mk('CMS-ZZQ3', "ZZ Anita's Trust");
      b.familyHeadLookup = a.id; c.familyHeadLookup = a.id;
      await save('clients');
      const l = {id: 'LMS-ZZQ1', firstName: "ZZ D'Mello", lastName: 'O\'Hara "Jr"', assignedTo: currentUser, referrerPartnerId: 'PRT-ZZQ1', createdAt: now};
      initState('LMS', l); DB.leads.push(l); await save('leads');
      const tt = (cfgLabels('dst.taskTypes')[0] || 'Other');
      DB.tasks.push({id: 'DST-ZZQ1', taskType: tt, description: "Call Anita's CA — \"urgent\"", assignTo: currentUser, assignedBy: currentUser, clientId: a.id, assignedDate: now.slice(0, 10), dueDate: now.slice(0, 10), overallStatus: 'Assigned', urgencyLevel: 'Medium'});
      await save('tasks');
      await maSaveManual(a.id, 'NJ', 'MF', 'aum', [{security_name: "ZZ Nippon India's Small Cap \"Gr\"", invested: 100000, current_value: 120000}], "Anita's file");
      DB.clientGoals = (DB.clientGoals || []).concat([{id: 'GOAL-ZZQ1', clientId: a.id, name: "ZZ Daughter's \"wedding\"", target: 2000000, targetDate: '2032-03-31'}]); await save('clientGoals');
      const r = {id: 'RMS-ZZQ1', clientId: a.id, reviewType: 'Portfolio Review', meetingDate: '2026-12-01', assignTo: currentUser, createdAt: now}; initState('RMS', r); DB.reviews.push(r); await save('reviews');
    });
    return 'made';
  });

  await t.step('every inline handler on every page compiles', async () => {
    const r = await t.eval(async ()=>{
      const bad = [];
      const check = (where) => {
        document.querySelectorAll('*').forEach(el=>{
          for(const at of el.attributes){
            if(!/^on/i.test(at.name)) continue;
            try { new Function('event', at.value); }
            catch(e){ bad.push(where + ' · ' + el.tagName.toLowerCase() + ' ' + at.name + ': ' + at.value.slice(0, 140)); }
          }
        });
      };
      const wait = ms => new Promise(z=>setTimeout(z, ms));
      let openPickers = async ()=>{};
      const views = ['dashboard', 'lms', 'cms', 'rms', 'dst', 'djt', 'dwt', 'meetings', 'calls', 'business', 'transactions', 'partners', 'portfolio', 'arc',
        'analytics', 'reports', 'mis', 'teammembers', 'approvals', 'fqtests', 'cifforms', 'queries', 'recyclebin', 'deleterequests', 'projects', 'campaigns', 'mailbox'];
      for(const v of views){ try { navigate(v); await wait(150); check(v); } catch(e){ bad.push(v + ' threw ' + e.message); } }
      for(const [v, id, tab] of [['cms', 'CMS-ZZQ1', 'overview'], ['cms', 'CMS-ZZQ1', 'portfolio'], ['cms', 'CMS-ZZQ1', 'goals'], ['cms', 'CMS-ZZQ1', 'forms'], ['cms', 'CMS-ZZQ2', 'overview'],
        ['lms', 'LMS-ZZQ1', null], ['rms', 'RMS-ZZQ1', null]]){
        try { if(tab) window._clientTab = tab; navigate(v, id); await wait(250); check(v + ' ' + id + (tab ? ' ' + tab : '')); } catch(e){ bad.push(v + ' ' + id + ' threw ' + e.message); }
      }
      /* the reported screen: a task type the firm named with an apostrophe, and every dropdown on
         Create DST opened, so its options (each a pickTake(…) with the option's value) are drawn */
      DB.settings['dst.taskTypes'] = {value: cfgAll('dst.taskTypes').concat([listItem("ZZ Client's KYC \"refresh\"")])};
      openPickers = async (where) => {
        for(const box of [...document.querySelectorAll('.pick-input')]){
          try { box.focus(); box.dispatchEvent(new Event('focus')); box.dispatchEvent(new Event('input', {bubbles: true})); await wait(40); check(where + ' · ' + (box.id || 'picker')); box.blur(); } catch(e){}
        }
      };
      try { openTaskForm(null, 'CMS-ZZQ1'); await wait(350); check('create DST (client picked)'); await openPickers('create DST'); }
      catch(e){ bad.push('create DST threw ' + e.message); }
      /* the forms, and Create DST with the client picked as in the report */
      try { openClientForm('CMS-ZZQ1'); await wait(250); check('client form'); await openPickers('client form'); closeModal(); } catch(e){ bad.push('client form threw ' + e.message); }
      try { openLeadForm && openLeadForm('LMS-ZZQ1'); await wait(250); check('lead form'); closeModal(); } catch(e){}
      try { openTaskForm('DST-ZZQ1'); await wait(350); check('edit DST'); }
      catch(e){ bad.push('edit DST threw ' + e.message); }
      return [...new Set(bad)];
    });
    if(r.length) throw new Error(r.length + ' broken: ' + r.slice(0, 12).join(' | '));
    return 'every inline handler compiles on ' + 'all pages, the client/lead pages, the client form and Create DST';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
