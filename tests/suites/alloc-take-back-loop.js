/* AN ALLOCATION GOES BACK AND FORTH UNTIL THE CLIENT CONSENTS (07-12-2026). Synthetic data only.
   Reported: "I am not able to edit execution tracker after send to client" — a plan out with the client
   opened read-only and its ✎ Edit reopened the same window. Wanted: change it and send it again for
   consent, round after round, until the client approves. Run for real, the client's side on its own page:
   - with the client: Take Back & Edit takes it back (Draft, round recorded, audited) and opens the editor;
     the client's link then says it is being revised, offers no answer, and the server refuses one
   - changed and sent again: a new link; the client asks for changes on it (Need More Information)
   - Client Query opens straight in the editor; changed and sent again on a third link; the client approves
   - an old link cannot answer the plan that went out again; an approved plan offers no Edit */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const st = await t.eval(async ()=>{
    const lead = {id: uid('LMS'), firstName: 'ZZ Loop', lastName: 'Client', mobile: '9811100091', email: 'zz.loop@example.com', assignedTo: currentUser, source: 'Seminar', createdAt: new Date().toISOString()};
    initState('LMS', lead); DB.leads.push(lead);
    const rec = {id: uid('REC'), leadId: lead.id, status: 'Draft', productCategory: 'Mutual Fund', investmentMode: 'SIP', allocType: 'Purchase',
      schemes: [Object.assign(newAllocSchemeLine({productCategory: 'Mutual Fund'}), {schemeName: 'ZZ Flexi Cap Fund', amount: '2000', transactionType: 'Purchase', mode: 'SIP'}),
                Object.assign(newAllocSchemeLine({productCategory: 'Mutual Fund'}), {schemeName: 'ZZ Mid Cap Fund', amount: '3000', transactionType: 'Purchase', mode: 'SIP'})],
      attachments: [], createdAt: new Date().toISOString(), createdBy: currentUser};
    DB.recommendations.push(rec);
    await save('leads'); await save('recommendations');
    window._zzAlerts = []; window.alert = m => window._zzAlerts.push(String(m));
    return {lid: lead.id, rec: rec.id};
  });
  const send = () => t.eval(async id=>{
    const r = DB.recommendations.find(x=>x.id === id);
    if(cfg('alloc.requireInternalApproval')){ r.status = 'Internally Approved'; await save('recommendations'); }
    await deliverAllocationToClient(id, {to: 'zz.loop@example.com', subject: 'ZZ consent', body: 'ZZ please approve'});
    closeModal();
    const s = (await sget('recommendations', [])).find(x=>x.id === id);
    return {token: s.clientLinkToken, status: s.status};
  }, st.rec);
  const server = () => t.eval(async id=>{ const s = (await sget('recommendations', [])).find(x=>x.id === id) || {};
    return {status: s.status, amounts: (s.schemes || []).map(l=>l.amount).join('/'), revisions: (s.revisionHistory || []).length, queries: (s.queryHistory || []).length}; }, st.rec);
  /* the client's own page, in a browser of its own */
  const clientPage = async token => {
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    p.on('dialog', d=>d.accept());
    await p.goto(t.url('/?doc=' + encodeURIComponent(token)), {waitUntil: 'domcontentloaded'});
    await p.waitForTimeout(2500);
    return {p, ctx};
  };
  const postAnswer = (token, accepted) => t.eval(async ([token, id, accepted])=>{
    const res = await fetch('/api/public/patch?token=' + encodeURIComponent(token), {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({appends: {docSubmissions: [{id: uid('DOCSUB'), token, type: 'ALLOC', allocationId: id, accepted, remarks: 'ZZ stale', submittedAt: new Date().toISOString()}]},
        updates: {recommendations: {[id]: {__set: {status: accepted ? 'Client Accepted' : 'Client Query'}, __unset: []}}}})});
    return {status: res.status, body: await res.json().catch(()=>({}))};
  }, [token, st.rec, accepted]);
  let link1, link2, link3;

  await t.step('sent to the client: the window offers Take Back & Edit (it used to reopen itself)', async () => {
    const s = await send(); link1 = s.token;
    if(s.status !== 'Sent to Client' || !link1) throw new Error(JSON.stringify(s));
    const r = await t.eval(id=>{ openAllocationDetail(id); const txt = document.querySelector('.modal-foot, .modal-footer, .modal') ? document.querySelector('.modal').innerText : '';
      return {take: /Take Back & Edit/.test(txt)}; }, st.rec);
    if(!r.take) throw new Error('no Take Back & Edit on the window');
    return 'Sent to Client on link 1; "Take Back & Edit" offered';
  });

  let open1 = null;
  await t.step('Take Back & Edit: back to Draft, round recorded and audited, the editor opens', async () => {
    open1 = await clientPage(link1);           // the client has the page open while it is taken back
    const r = await t.eval(async id=>{
      openRecommendationForm(id); await new Promise(z=>setTimeout(z, 100));
      const asked = !!document.getElementById('f_allocTakeBackWhy');
      document.getElementById('f_allocTakeBackWhy').value = 'ZZ client phoned to raise the Mid Cap SIP';
      await confirmAllocTakeBack(id); await new Promise(z=>setTimeout(z, 200));
      const rec = DB.recommendations.find(x=>x.id === id);
      const link = DB.docLinks.find(l=>l.token === rec.clientLinkToken);
      const audit = (DB.auditLog || []).filter(a=>a.recordId === id && /Taken Back/.test(a.action)).pop();
      return {asked, status: rec.status, editor: !!window._allocDraft && window._allocDraft.id === id, hist: rec.revisionHistory,
        link: link && {status: link.status, withdrawn: link.withdrawnIds}, audit: audit && audit.details.map(d=>d.field + ': ' + d.newValue)};
    }, st.rec);
    if(!r.asked) throw new Error('no confirmation was asked');
    if(r.status !== 'Draft' || !r.editor) throw new Error('status ' + r.status + ', editor ' + r.editor);
    if((r.hist || []).length !== 1 || !/Mid Cap/.test(r.hist[0].why) || r.hist[0].link !== link1) throw new Error('history: ' + JSON.stringify(r.hist));
    if(!r.link || r.link.status !== 'Withdrawn' || !(r.link.withdrawn || []).includes(st.rec)) throw new Error('link: ' + JSON.stringify(r.link));
    if(!r.audit || !r.audit.some(x=>/^Why: ZZ client phoned/.test(x))) throw new Error('audit: ' + JSON.stringify(r.audit));
    await t.eval(()=>closeModal());
    return 'Draft; editor open; round 1 recorded with the reason; link 1 withdrawn; audited';
  });

  await t.step('a page left open before it was taken back: pressing Approve stores nothing and says why', async () => {
    t.expectConsole(/409|Conflict|public save refused/);
    const said = [];
    open1.p.on('dialog', d=>said.push(d.message()));
    await open1.p.evaluate(async ([token, id])=>{
      document.getElementById('f_discAck').checked = true; planAckChanged();
      await submitAllocationDecision(token, true, id);
    }, [link1, st.rec]).catch(()=>{});
    await open1.p.waitForTimeout(1500);
    await open1.ctx.close();
    const s = await server();
    const subs = await t.eval(async ([token, id])=>(await sget('docSubmissions', [])).filter(x=>x.token === token && x.allocationId === id).length, [link1, st.rec]);
    if(s.status !== 'Draft' || subs) throw new Error('stored: ' + JSON.stringify({s, subs}));
    if(!said.some(m=>/revising this plan/i.test(m))) throw new Error('the client was told: ' + JSON.stringify(said));
    return 'nothing stored (still Draft, no answer on file); told "revising this plan"';
  });

  await t.step('the client\'s old link says it is being revised, offers no answer, and the server refuses one', async () => {
    const {p, ctx} = await clientPage(link1);
    const page = await p.evaluate(()=>({text: document.body.innerText, approve: !!document.getElementById('btnPlanApprove')}));
    await ctx.close();
    if(!/revising this plan/i.test(page.text) || page.approve) throw new Error('old link page: ' + page.text.slice(0, 300));
    t.expectConsole(/409|Conflict/);
    const a = await postAnswer(link1, true);
    if(a.status !== 409 || !/revising/i.test(a.body.message || '')) throw new Error('answer on the old link: ' + JSON.stringify(a));
    const s = await server();
    if(s.status !== 'Draft') throw new Error('status became ' + s.status);
    return 'page: "revising this plan", no Approve; a posted approval 409; plan still Draft';
  });

  await t.step('changed and sent again on a new link; the client asks for changes there', async () => {
    await t.eval(async id=>{ const r = DB.recommendations.find(x=>x.id === id); r.schemes[1].amount = '5000'; await save('recommendations'); }, st.rec);
    const s = await send(); link2 = s.token;
    if(s.status !== 'Sent to Client' || !link2 || link2 === link1) throw new Error(JSON.stringify(s));
    const {p, ctx} = await clientPage(link2);
    const shown = await p.evaluate(id=>({approve: !!document.getElementById('btnPlanApprove'), mid: /5,000/.test(document.body.innerText)}), st.rec);
    await p.evaluate(async ([token, id])=>{
      document.getElementById('f_discAck').checked = true; planAckChanged();
      document.getElementById('f_allocRemarks_' + id).value = 'ZZ please make the Flexi Cap SIP 2,500';
      await submitAllocationDecision(token, false, id);
    }, [link2, st.rec]);
    await p.waitForTimeout(800);
    await ctx.close();
    const sv = await server();
    if(!shown.approve || !shown.mid) throw new Error('new link page: ' + JSON.stringify(shown));
    if(sv.status !== 'Client Query' || sv.amounts !== '2000/5000') throw new Error('after the query: ' + JSON.stringify(sv));
    return 'link 2 shows the changed plan (Mid Cap ₹5,000); "Need More Information" → Client Query';
  });

  await t.step('Client Query opens straight in the editor; changed and sent again; the client approves on link 3', async () => {
    const r = await t.eval(async id=>{
      await liveRefresh(['recommendations', 'docSubmissions', 'docLinks']); await new Promise(z=>setTimeout(z, 200));
      closeModal(); openAllocationRow(id); await new Promise(z=>setTimeout(z, 100));
      const editor = !!window._allocDraft && window._allocDraft.id === id && !document.getElementById('f_allocTakeBackWhy');
      closeModal();
      const rec = DB.recommendations.find(x=>x.id === id); rec.schemes[0].amount = '2500'; await save('recommendations');
      return {editor, status: rec.status};
    }, st.rec);
    if(!r.editor) throw new Error('Client Query did not open in the editor: ' + JSON.stringify(r));
    const s = await send(); link3 = s.token;
    if(s.status !== 'Sent to Client' || link3 === link2) throw new Error(JSON.stringify(s));
    const {p, ctx} = await clientPage(link3);
    await p.evaluate(async ([token, id])=>{
      document.getElementById('f_discAck').checked = true; planAckChanged();
      await submitAllocationDecision(token, true, id);
    }, [link3, st.rec]);
    await p.waitForTimeout(1000);
    await ctx.close();
    const sv = await server();
    if(sv.status !== 'Client Accepted' || sv.amounts !== '2500/5000' || sv.revisions !== 1 || sv.queries !== 1) throw new Error('after approval: ' + JSON.stringify(sv));
    return 'editor opened; link 3 approved: Client Accepted at ₹2,500 + ₹5,000 (1 take-back, 1 query on record)';
  });

  await t.step('an old link cannot answer the plan that went out again; an approved plan offers no Edit', async () => {
    const a = await postAnswer(link2, false);
    const sv = await server();
    const r = await t.eval(async id=>{ await liveRefresh(['recommendations']); openAllocationDetail(id); const txt = document.querySelector('.modal').innerText; closeModal(); return /✎/.test(txt); }, st.rec);
    if(a.status !== 409) throw new Error('old link 2 answer: ' + JSON.stringify(a));
    if(sv.status !== 'Client Accepted') throw new Error('status changed to ' + sv.status);
    if(r) throw new Error('an approved plan still offers Edit');
    return 'link 2 refused (409); still Client Accepted; no Edit on an approved plan';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
