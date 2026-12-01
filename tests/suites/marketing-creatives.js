/* MARKETING CREATIVES (26-11-2026).
   Marketing › Creatives: the firm uploads its own creatives and they work without code — filed by
   category and occasion, attached to templates and campaigns and to every e-mail sent, sent by a
   journey on the firm's own occasions calendar, within their validity dates. Synthetic data only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.eval(async ()=>{
    window.confirm = () => true; window._alerts = []; window.alert = m => window._alerts.push(String(m));
    /* a tiny synthetic PNG and PDF */
    const cv = document.createElement('canvas'); cv.width = 4; cv.height = 4; cv.getContext('2d').fillRect(0, 0, 4, 4);
    const png = await new Promise(r=>cv.toBlob(r, 'image/png'));
    window._zzPng = new File([png], 'zz_diwali_wishes.png', {type: 'image/png'});
    window._zzPdf = new File(['%PDF-1.4\n% zz synthetic\n'], 'zz-factsheet.pdf', {type: 'application/pdf'});
    /* every e-mail is captured, nothing leaves */
    window._mails = [];
    const real = window.fetch;
    window.fetch = (url, opts) => {
      if(String(url).indexOf('/api/mail/send') >= 0){ window._mails.push(JSON.parse(opts.body)); return Promise.resolve(new Response(JSON.stringify({ok: true}), {headers: {'Content-Type': 'application/json'}})); }
      return real(url, opts);
    };
    mailChannel.ready = true; mailChannel.from = 'zz@example.com';
    const now = new Date().toISOString();
    for(const [id, nm, em] of [['CMS-ZZM1', 'ZZ Mkt One', 'zz.m1@example.com'], ['CMS-ZZM2', 'ZZ Mkt Two', 'zz.m2@example.com']]){
      const c = {id, cmsName: nm, email: em, mobile: '9876511111', branch: 'ZZMKT', rmName: currentUser, createdAt: now}; initState('CMS', c); DB.clients.push(c);
    }
    await save('clients');
  });

  await t.step('Marketing has a Creatives tab (and Setup a Marketing Creatives page), with the occasions calendar', async () => {
    const r = await t.eval(async ()=>{
      /* Marketing is off for a new firm (Growth is off by default): its page is drawn directly. */
      window._mktTab = 'creatives';
      const box = document.createElement('div'); box.innerHTML = viewCampaigns();
      const tab = [...box.querySelectorAll('.tab')].some(x=>/Creatives/.test(x.textContent) && x.classList.contains('active'));
      const lib = !!box.querySelector('#mcLibrary'), occ = !!box.querySelector('#mcOccasions'), up = !!box.querySelector('#mcUploadBtn');
      navigate('settings', 'creatives'); await new Promise(z=>setTimeout(z, 200));
      return {tab, lib, occ, up, setup: !!document.getElementById('mcLibrary'), cats: mcCategories().length};
    });
    if(!r.tab || !r.lib || !r.occ || !r.up || !r.setup || r.cats < 5) throw new Error(JSON.stringify(r));
    return 'Creatives tab + Setup page, ' + r.cats + ' categories from Setup';
  });

  await t.step('an occasion is added to the calendar (yearly) — no code — and one taken off', async () => {
    const r = await t.eval(async ()=>{
      const today = new Date().toISOString().slice(0, 10);
      const add = async (label, date, yearly) => { document.getElementById('mcOccLabel').value = label; document.getElementById('mcOccDate').value = date; document.getElementById('mcOccYearly').checked = yearly; await mcAddOccasion(); };
      await add('ZZ Festival', today, true);
      await add('ZZ Seminar', '2027-02-02', false);
      const sem = mcOccasions().find(o=>o.label === 'ZZ Seminar');
      await mcRemoveOccasion(sem.id);
      const fest = mcOccasions().find(o=>o.label === 'ZZ Festival');
      return {fest: fest && fest.date, today: fest && mcOccasionToday(fest, today), next: fest && mcNextDate(fest, today) === today,
        semGone: !mcOccasions().some(o=>o.label === 'ZZ Seminar'), rows: document.querySelectorAll('#mcOccasions tr[data-occ]').length};
    });
    if(!/^\d{2}-\d{2}$/.test(r.fest || '') || !r.today || !r.next || !r.semGone) throw new Error(JSON.stringify(r));
    return 'ZZ Festival every ' + r.fest + ' · seminar removed';
  });

  await t.step('uploading creatives: each is stored with its file under a key of its own, and works at once', async () => {
    const r = await t.eval(async ()=>{
      window._mcFilter = {};
      const ids = await mcUpload([window._zzPng, window._zzPdf]);
      const list = ids.map(id=>DB.creatives.find(c=>c.id === id));
      const f = await sget(mcFileKey(ids[0]), null);
      const box = document.createElement('div'); box.innerHTML = mcLibraryHtml();
      return {n: ids.length, kinds: list.map(c=>c.kind).join(), dataUrl: f && /^data:image\/png;base64,/.test(f.dataUrl), inList: !JSON.stringify(DB.creatives).includes('base64'),
        cards: box.querySelectorAll('.mc-card[data-creative]').length};
    });
    if(r.n !== 2 || r.kinds !== 'image,pdf' || !r.dataUrl || !r.inList || r.cards < 2) throw new Error(JSON.stringify(r));
    return '2 creatives (image, pdf) · files under creativeFile.<id>, not in the list';
  });

  await t.step('a creative is described: category, occasion, channels, caption with variables, dates', async () => {
    const r = await t.eval(async ()=>{
      const c = DB.creatives.find(x=>x.fileName === 'zz_diwali_wishes.png');
      const fest = mcOccasions().find(o=>o.label === 'ZZ Festival');
      mcOpenForm(c.id);
      document.getElementById('mc_name').value = 'ZZ Festival wishes';
      document.getElementById('mc_category').value = 'Festival';
      document.getElementById('mc_occasion').value = fest.id;
      document.getElementById('mc_caption').value = 'Dear {{First Name}}, warm wishes from your RM {{RM Name}}.';
      [...document.querySelectorAll('#mcForm .mc-ch')].forEach(x=>{ x.checked = x.value === 'Email' || x.value === 'WhatsApp'; });
      await mcSaveForm(c.id);
      const pdf = DB.creatives.find(x=>x.fileName === 'zz-factsheet.pdf');
      mcOpenForm(pdf.id); document.getElementById('mc_category').value = 'Factsheet'; await mcSaveForm(pdf.id);
      return {c: {name: c.name, cat: c.category, occ: c.occasionId === fest.id, ch: c.channels.join('/'), cap: c.caption}, rendered: renderTemplate(c.caption, {firstName: 'Asha', rmName: 'Ravi'})};
    });
    if(r.c.name !== 'ZZ Festival wishes' || r.c.cat !== 'Festival' || !r.c.occ || r.c.ch !== 'Email/WhatsApp') throw new Error(JSON.stringify(r));
    if(r.rendered !== 'Dear Asha, warm wishes from your RM Ravi.') throw new Error(r.rendered);
    return 'filed under Festival / ZZ Festival · caption personalises';
  });

  await t.step('a template carries a creative; a campaign takes it from the template; every e-mail is sent with it attached', async () => {
    const r = await t.eval(async ()=>{
      const img = DB.creatives.find(x=>x.name === 'ZZ Festival wishes');
      openTemplateForm();
      document.getElementById('f_tplName').value = 'ZZ Festival mail';
      document.getElementById('f_tplSubject').value = 'Season’s greetings, {{First Name}}';
      document.getElementById('f_tplBody').value = 'Wishing you and your family a happy festival.';
      mcTplToggle(img.id, true);
      await saveTemplate('');
      const tpl = DB.campaignTemplates.find(x=>x.name === 'ZZ Festival mail');
      openCampaignWizard('broadcast');
      const w = cwState(); w.type = 'Festival'; w.channels = 'Email'; w.channel = 'Email';
      cwPickTemplate(tpl.id);
      w.audienceScope = 'Clients'; w.scopeUi = 'Clients'; w.filters = {branch: 'ZZMKT'}; w.name = 'ZZ Festival broadcast';
      const fromTpl = (w.creativeIds || []).slice();
      const c = await cwBuildCampaign('Draft');
      closeModal();
      openCampaignSendWizard(c.id);
      const shown = (document.getElementById('sendCreatives') || {}).textContent || '';
      window._mails = [];
      await confirmSendCampaign(c.id);
      const mails = window._mails.map(m=>({to: m.to, subject: m.subject, files: (m.attachments || []).map(a=>a.filename + ':' + a.contentType + ':' + (a.content.length > 10))}));
      const rec = DB.campaignRecipients.filter(x=>x.campaignId === c.id).map(x=>x.status + ':' + (x.creatives || []).join('|'));
      return {alerts: window._alerts.slice(-3).join(' | '), audience: campaignAudience(c).length, tplCreatives: tpl.creativeIds, fromTpl, campCreatives: c.creativeIds, shown: /ZZ Festival wishes/.test(shown), mails, rec};
    });
    if(r.tplCreatives.length !== 1 || r.fromTpl.length !== 1 || r.campCreatives.length !== 1 || !r.shown) throw new Error(JSON.stringify(r));
    if(r.mails.length !== 2) throw new Error(JSON.stringify(r));
    if(r.mails.length !== 2 || r.mails.some(m=>m.files.join() !== 'zz_diwali_wishes.png:image/png:true')) throw new Error('mails ' + JSON.stringify(r.mails));
    if(!/^Season’s greetings, ZZ$/.test(r.mails[0].subject)) throw new Error('subject ' + r.mails[0].subject);
    if(r.rec.join() !== 'Delivered:zz_diwali_wishes.png,Delivered:zz_diwali_wishes.png') throw new Error('recipients ' + r.rec.join());
    return '2 e-mails, each with zz_diwali_wishes.png attached · recorded per recipient';
  });

  await t.step('a journey on an occasion fires that day for its audience, sending the creative tagged for the occasion', async () => {
    const r = await t.eval(async ()=>{
      const fest = mcOccasions().find(o=>o.label === 'ZZ Festival');
      openCampaignWizard('drip');
      const w = cwState(); w.type = 'Festival'; w.channels = 'Email'; w.channel = 'Email'; w.custom = true;
      w.audienceScope = 'Clients'; w.scopeUi = 'Clients'; w.filters = {branch: 'ZZMKT'}; w.name = 'ZZ Festival journey';
      w.subject = 'Happy ZZ Festival'; w.body = 'Dear {{First Name}}, best wishes.'; w.trigger = 'occasion:' + fest.id; w.step = 4;
      renderCampaignWizard();
      const offered = [...document.querySelectorAll('select option')].some(o=>o.value === 'occasion:' + fest.id);
      window._mails = [];
      const c = await cwBuildCampaign('Active');
      closeModal();
      await runDripJourneys();
      const first = window._mails.map(m=>m.to + ':' + (m.attachments || []).map(a=>a.filename).join('|'));
      await runDripJourneys();   // the same day again: nobody gets it twice
      return {offered, trigger: c.trigger, occ: c.occasionId === fest.id, own: c.creativeIds.length, first, again: window._mails.length};
    });
    if(!r.offered || r.trigger !== 'On ZZ Festival' || !r.occ || r.own !== 0) throw new Error(JSON.stringify(r));
    if(r.first.slice().sort().join() !== 'zz.m1@example.com:zz_diwali_wishes.png,zz.m2@example.com:zz_diwali_wishes.png') throw new Error('sent ' + r.first.join());
    if(r.again !== 2) throw new Error('sent twice: ' + r.again);
    return 'fired on ZZ Festival for 2 clients with the tagged creative · not twice in a day';
  });

  await t.step('outside its dates, or switched off, a creative is not sent; deleting one removes its file', async () => {
    const r = await t.eval(async ()=>{
      const img = DB.creatives.find(x=>x.name === 'ZZ Festival wishes');
      const camp = DB.campaigns.find(x=>x.name === 'ZZ Festival broadcast');
      const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
      img.validTo = yesterday;
      const expired = (await mcAttachments(camp)).attachments.length;
      img.validTo = '';
      await mcToggle(img.id);
      const off = (await mcAttachments(camp)).attachments.length;
      await mcToggle(img.id);
      const on = (await mcAttachments(camp)).attachments.length;
      const pdf = DB.creatives.find(x=>x.fileName === 'zz-factsheet.pdf');
      await mcDelete(pdf.id);
      delete mcCache[pdf.id];
      const file = await sget(mcFileKey(pdf.id), null);
      return {expired, off, on, gone: !mcCreatives(true).some(x=>x.id === pdf.id), file};
    });
    if(r.expired !== 0 || r.off !== 0 || r.on !== 1 || !r.gone || r.file) throw new Error(JSON.stringify(r));
    return 'expired / inactive not attached · deleted with its file';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
