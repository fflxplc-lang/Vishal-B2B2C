/* 03-12-2026. Synthetic data only.
   1 "In CMS all fields of LMS come in CMS — Source (Lead Source field missing) and others": a converted
     client's edit form shows the lead's own fields, filled from what came over, and saves changes to them.
   2 "When we choose RMS here an option opens and we choose the RMS record": Create DBT, Source of
     Business = RMS opens an RMS Record picker; the entry saves the review it came from. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;

  await t.step('a converted lead: the CMS edit form has Lead Details (from LMS), filled from the lead', async () => {
    ids = await t.eval(async ()=>{
      const sources = cfgLabels('lms.sources');
      const src = sources.find(x=>!/referral|partner|sub distributor/i.test(x)) || sources[0];
      const lead = {id: uid('LD'), firstName:'ZZ Lead', lastName:'Fields', mobile:'9876500931', email:'zz.fields@example.com',
        source: src, callType:'Inbound', productInterest:'PMS', modeOfHolding:'Joint', referralName:'ZZ Referrer',
        description:'ZZ notes from the lead', age: 41, city:'Varanasi', zipCode:'221003', state:'uttar pradesh', street:'ZZ Lane 4',
        occupation:'ZZ Trader', assignedTo: currentUser, createdAt: new Date().toISOString()};
      DB.leads.push(lead); await save('leads');
      const c = await convertLeadIntoClientNow(lead);
      openClientForm(c.id); await new Promise(z=>setTimeout(z, 250));
      const v = id => (document.getElementById('f_' + id) || {}).value;
      const section = [...document.querySelectorAll('#modalBody .section-title')].map(x=>x.textContent.trim());
      const label = (document.querySelector('#fieldwrap_f_lmsSource label') || {}).textContent || '';
      const out = {client: c.id, src, section, label: label.trim(),
        lmsSource: v('lmsSource'), callType: v('callType'), product: v('productInterest'), holding: v('modeOfHolding'),
        referral: v('referralName'), notes: v('description'), age: v('age'),
        city: v('mailingCity'), zip: v('mailingZip'), state: v('mailingState'), street: v('mailingStreet'), prof: v('profession')};
      closeModal();
      return out;
    });
    if(ids.section.indexOf('Lead Details (from LMS)') < 0) throw new Error('no Lead Details section: ' + ids.section.join(', '));
    if(!/Lead Source/.test(ids.label)) throw new Error('label: ' + ids.label);
    const want = {lmsSource: ids.src, callType:'Inbound', product:'PMS', holding:'Joint', referral:'ZZ Referrer', notes:'ZZ notes from the lead', age:'41',
      city:'Varanasi', zip:'221003', state:'Uttar Pradesh', street:'ZZ Lane 4', prof:'ZZ Trader'};
    const off = Object.keys(want).filter(k=>String(ids[k]) !== String(want[k]));
    if(off.length) throw new Error('not filled: ' + off.map(k=>k + '=' + ids[k] + ' (want ' + want[k] + ')').join(', '));
    return 'Lead Source "' + ids.src + '", call type, product interest, holding, referral, notes, age; address and profession from the lead';
  });

  await t.step('a client that only kept `source` from an older conversion shows it as Lead Source', async () => {
    const r = await t.eval(async ()=>{
      const src = cfgLabels('lms.sources')[0];
      const c = {id: uid('CMS'), cmsName:'ZZ Old Convert', mobile:'9876500932', source: src, convertedFromLeadId:'LD-ZZOLD', rmName: currentUser, productCategory:'Investment'};
      DB.clients.push(c);
      openClientForm(c.id); await new Promise(z=>setTimeout(z, 200));
      const v = (document.getElementById('f_lmsSource') || {}).value;
      closeModal(); DB.clients = DB.clients.filter(x=>x.id !== c.id);
      return {v, src};
    });
    if(r.v !== r.src) throw new Error('Lead Source shows "' + r.v + '"');
    return 'Lead Source "' + r.v + '"';
  });

  await t.step('the record behind the form is untouched until Save, and the lead fields are part of the client', async () => {
    const r = await t.eval(async (id)=>{
      const c = recById(DB.clients, id);
      return {flat: ['lmsSource','callType','productInterest','description','referrerClientId'].every(k=>CMS_FIELDS_FLAT.some(f=>f.k === k)),
        mailing: c.mailingCity || '', lms: c.lmsSource};
    }, ids.client);
    if(!r.flat) throw new Error('lead fields missing from CMS_FIELDS');
    if(r.mailing) throw new Error('opening the form wrote to the client: ' + r.mailing);
    return 'opening the form changed nothing; the client still holds lmsSource ' + r.lms;
  });

  let rv;
  await t.step('Create DBT: the RMS Record box is hidden until Source of Business is RMS, then lists the reviews', async () => {
    rv = await t.eval(async (cid)=>{
      const r = {id: uid('RMS'), clientId: cid, reviewType:'Portfolio Review', assignTo: currentUser, scheduledDate: new Date().toISOString().slice(0, 10), createdAt: new Date().toISOString()};
      initState('RMS', r);
      DB.reviews.push(r); await save('reviews');
      openDbtBatchForm({});
      await new Promise(z=>setTimeout(z, 200));
      const wrap = () => { const el = document.getElementById('f_reviewId__0'); return el && el.closest('[data-conditional-field]'); };
      const hiddenFirst = !!wrap() && wrap().style.display === 'none';
      const src = document.getElementById('f_sourceOfBusiness__0');
      src.value = 'RMS'; src.dispatchEvent(new Event('change', {bubbles: true})); applyConditionalFields();
      const shownNow = !!wrap() && wrap().style.display !== 'none';
      const opts = (window._pickRows['f_reviewId__0'] || []).map(x=>x.label);
      return {id: r.id, hiddenFirst, shownNow, listed: opts.some(l=>l.indexOf(r.id) >= 0 && /ZZ Lead Fields/.test(l)), label: opts.find(l=>l.indexOf(r.id) >= 0)};
    }, ids.client);
    if(!rv.hiddenFirst) throw new Error('RMS Record shown before RMS is chosen');
    if(!rv.shownNow) throw new Error('choosing RMS did not open the RMS Record box');
    if(!rv.listed) throw new Error('the review is not offered');
    return 'hidden → RMS chosen → "' + rv.label + '"';
  });

  await t.step('saving without the RMS record asks for it', async () => {
    const before = t.dialogs.length;
    const r = await t.eval(async ()=>{
      const set = (k, v) => { const el = document.getElementById('f_' + k + '__0'); if(el){ el.value = v; el.dispatchEvent(new Event('change', {bubbles: true})); } };
      set('productCategory', cfgLabels('business.productCategories')[0]);
      set('transactionType', cfgLabels('business.transactionTypes').find(x=>!/sip/i.test(x)) || cfgLabels('business.transactionTypes')[0]);
      set('amount', '250000');
      const n0 = DB.businessEntries.length;
      await saveDbtBatch();
      return {made: DB.businessEntries.length - n0};
    });
    const asked = t.dialogs.slice(before).some(m=>/RMS record/.test(m));
    if(r.made) throw new Error('saved RMS business without its record');
    if(!asked) throw new Error('not asked for the RMS record: ' + t.dialogs.slice(before).join(' | '));
    return 'held back: "Pick the RMS record this business comes from."';
  });

  await t.step('with the record picked, the entry keeps the review and takes its client', async () => {
    const r = await t.eval(async (rid)=>{
      const el = document.getElementById('f_reviewId__0'); el.value = rid; el.dispatchEvent(new Event('change', {bubbles: true}));
      const n0 = DB.businessEntries.length;
      await saveDbtBatch();
      await new Promise(z=>setTimeout(z, 300));
      const e = DB.businessEntries.slice(n0).find(x=>x.reviewId === rid);
      closeModal();
      const onServer = e ? (await sget('businessEntries', [])).find(x=>x.id === e.id) : null;
      return {saved: !!e, client: e && e.clientId, server: onServer && onServer.reviewId, shown: e ? displayFieldValue({t:'reviewselect'}, e.reviewId) : ''};
    }, rv.id);
    if(!r.saved) throw new Error('the entry was not saved with the review: ' + JSON.stringify(r) + ' ' + t.dialogs.slice(-3).join(' | '));
    if(r.client !== ids.client) throw new Error('client not taken from the review: ' + r.client);
    if(r.server !== rv.id) throw new Error('not on the server: ' + r.server);
    if(!/Portfolio Review/.test(r.shown)) throw new Error('shown as ' + r.shown);
    return 'saved with ' + rv.id + ' (shown "' + r.shown + '"), client from the review, on the server';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    const bad = t.dialogs.filter(m=>/error|undefined|not a function/i.test(m));
    if(bad.length) throw new Error(bad.join(' | '));
    return t.dialogs.length ? t.dialogs.length + ' message(s): ' + t.dialogs.join(' | ').slice(0, 200) : 'none';
  });
});
