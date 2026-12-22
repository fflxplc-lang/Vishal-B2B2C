// A client's CIF submit used to make one /api/public/patch round trip per store it touched — the
// link, the client, the audit line, the submission, the client again — each waiting on the last.
// On a busy server (1–3 s a request) the Submit button sat for many seconds, and the team's page saw
// the pieces arrive one at a time. A public submit is now sent as ONE request holding everything,
// and what lands is unchanged: answers on the record, the audit line, the submission, the link
// marked Submitted, and the client moved on by a team page.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  let s;
  await t.step('1. setup: a client waiting for their CIF', async () => {
    s = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ OneTrip Cif', rmName: currentUser, branch: 'Varanasi', email: 'zz.onetrip@example.com', mobile: '9811100074', keepMe: 'ZZ untouched', createdAt: new Date().toISOString()};
      initState('CMS', c); c.cmsStage = 'cifStage'; DB.clients.push(c); await save('clients');
      openSendCifModal('CMS', c.id, 'cifRequired'); await new Promise(z=>setTimeout(z, 200));
      await submitSendCifNow('CMS', c.id, 'cifRequired'); await new Promise(z=>setTimeout(z, 400));
      const cc = DB.clients.find(x=>x.id === c.id);
      return {cid: c.id, token: cc.cifDocToken, stage: cc.cmsStage};
    });
    if(!s.token) throw new Error('setup: ' + JSON.stringify(s));
  });
  await t.step('2. the client submits: one request to the server, and the page says Submitted', async () => {
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage(); p.on('dialog', d=>d.accept().catch(()=>{}));
    const errs = []; p.on('pageerror', e=>errs.push(e.message));
    await p.goto(t.url('/?doc=' + encodeURIComponent(s.token)), {waitUntil: 'domcontentloaded'});
    await p.waitForFunction(()=>(window._formRenderFields || []).length > 0, null, {timeout: 15000});
    await p.evaluate(()=>{
      const set = (id, v) => { const el = document.getElementById(id); if(!el) return; el.value = v; el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); };
      const first = el => { const o = [...(el.options || [])].find(o=>o.value); return o ? o.value : ''; };
      for(let pass = 0; pass < 2; pass++) (window._formRenderFields || []).forEach(f=>{
        const el = document.getElementById('f_' + f.k); if(!el || el.value) return;
        const v = f.t === 'select' ? first(el) : f.t === 'date' ? '1985-04-12' : f.t === 'phone' ? '9811100074' : f.t === 'email' ? 'zz.onetrip@example.com'
          : /pan/i.test(f.k) ? 'ABCDE1234F' : /ifsc/i.test(f.k) ? 'HDFC0001234' : /account/i.test(f.k) ? '000123456789' : f.t === 'textarea' ? 'ZZ Street, Varanasi' : f.t === 'text' ? 'ZZ ' + f.l : '';
        if(v) set('f_' + f.k, v);
      });
      set('f_cif_nominees_r0_name', 'ZZ Nominee'); set('f_cif_nominees_r0_relation', 'Spouse'); set('f_cif_nominees_r0_share', '100');
    });
    const posts = [];
    p.on('request', r=>{ if(r.method() === 'POST' && /\/api\/public\/patch/.test(r.url())) posts.push(r.postDataJSON()); });
    await p.evaluate(tok=>submitDocForm(tok), s.token);
    const shown = await p.evaluate(()=>document.body.innerText);
    await ctx.close();
    if(errs.length) throw new Error('page errors: ' + errs.join(' | '));
    if(posts.length !== 1) throw new Error(posts.length + ' round trips to /api/public/patch, expected 1: ' + posts.map(b=>Object.keys(b.appends || {}).concat(Object.keys(b.updates || {})).join('+')).join(' , '));
    const b = posts[0];
    if(!(b.appends.docSubmissions || []).length || !(b.appends.auditLog || []).length || !b.updates.clients || !b.updates.docLinks) throw new Error('missing a piece: ' + JSON.stringify(Object.keys(b.appends)) + ' ' + JSON.stringify(Object.keys(b.updates)));
    if(!/submitted|thank/i.test(shown)) throw new Error('no confirmation shown: ' + shown.slice(0, 300));
  });
  await t.step('3. everything landed on the server, and the team page moved the client on', async () => {
    const r = await t.eval(async (a)=>{
      let st = '';
      for(let i = 0; i < 40; i++){ await new Promise(z=>setTimeout(z, 250)); st = (DB.clients.find(x=>x.id === a.cid) || {}).cmsStage; if(st === 'docsVerification') break; }
      const clients = await sget('clients'), links = await sget('docLinks'), subs = await sget('docSubmissions'), audit = await sget('auditLog');
      const c = clients.find(x=>x.id === a.cid) || {}, l = links.find(x=>x.token === a.token) || {};
      return {stage: st, srvStage: c.cmsStage, keep: c.keepMe, cifAt: c.cifSubmittedAt || '', filled: c.cifFilledAt || '', form: !!(c.formData && c.cifFormType && c.formData[c.cifFormType]),
        link: l.status, subs: subs.filter(x=>x.token === a.token).length,
        audit: audit.filter(x=>x.recordId === a.cid && x.action === 'Record Updated from Form Response').length};
    }, s);
    if(r.stage !== 'docsVerification') throw new Error('not moved on: ' + JSON.stringify(r));
    if(!r.cifAt || !r.filled || !r.form || r.keep !== 'ZZ untouched' || r.link !== 'Submitted' || r.subs !== 1 || r.audit !== 1) throw new Error(JSON.stringify(r));
  });
});
