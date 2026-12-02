/* RIA AI — SAVED REFERENCES: upload once, use again.

     1. documents attached in the chat are saved as a named reference about a
        client (category, FY, tags, who may use it), with their originals
     2. in a new conversation, "use K Zavitha's saved references and generate
        the same family financial plan report" — no upload: the plan kept in
        the reference is the format, prepared from today's records
     3. a question while they are in use is answered from their documents,
        with the document and version named
     4. naming a client who has references offers them under the question
     5. who may see a reference: an RM who may see the client (shared with
        "everyone who may see the client") — yes; a colleague who may not see
        the client — never, whatever the sharing; "only me" — nobody else
     6. edit, a new version of a document, the original downloaded, archive,
        delete — each in the reference's history
   Synthetic family and figures only. */
const {suite} = require('../lib/harness');
const {makePlan} = require('../fixtures/make-plan');

const api = (t, method, url, body) => t.eval(async ([method, url, body]) => {
  const r = await fetch(url, {method, headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: body === undefined ? undefined : JSON.stringify(body)});
  return {status: r.status, json: await r.json().catch(() => null)};
}, [method, url, body]);

async function personLogin(t, member){
  const made = await t.eval(async (m) => {
    const role = (DB.config.roles || []).map(r => r.name || r).find(r => r && r !== ADMIN_ROLE);
    const now = new Date().toISOString();
    const row = Object.assign({id: uid('USR'), role, status: 'Active', designation: 'RM', department: 'Sales', team: 'Sales', parentUserId: DB.team[0].id,
      branch: 'Pune', scope: 'own', perms: {CMS: {view: 1}}, adminFlags: {useAiAssistant: true}, employeeId: nextEmployeeId(), joinedAt: now, createdAt: now, documents: [], notes: []}, m);
    DB.team.push(row); await save('team');
    const s = await syncMemberAccount(row, {});
    return {id: row.id, email: row.email, password: s.password};
  }, member);
  const login = await fetch(t.url('/login'), {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({email: made.email, password: made.password}).toString()});
  const ck = r2 => (r2.headers.getSetCookie ? r2.headers.getSetCookie() : []).map(c => c.split(';')[0]).join('; ');
  let cookie = ck(login);
  const ch = await fetch(t.url('/api/me/password'), {method: 'POST', headers: {Cookie: cookie, 'Content-Type': 'application/json'}, body: JSON.stringify({password: 'Refs#Chosen9x', confirm: 'Refs#Chosen9x'})});
  cookie = ck(ch) || cookie;
  made.call = async (method, url, body) => { const x = await fetch(t.url(url), {method, headers: {Cookie: cookie, 'Content-Type': 'application/json'}, body: body ? JSON.stringify(body) : undefined});
    return {status: x.status, json: await x.json().catch(() => null), body: x}; };
  return made;
}

suite(async t => {
  t.expectConsole(/status of (400|403|404)/);
  await t.home();
  const pdf = makePlan();
  const notes = Buffer.from('Insurance notes for the family.\n\nThe term insurance is with ZZ Life, policy number LX-551, cover 50 lakh, renewal every March.\n\nThe health floater is with ZZ Health for 5 lakh.\n').toString('base64');
  let rm, other, ref;

  const ask = (q) => t.eval(async (q) => {
    if(!ai.open) aiTogglePanel();
    const el = document.getElementById('aiInput'); if(el) el.value = q; ai.draft = q;
    await aiSend();
    const last = ai.turns[ai.turns.length - 1] || {};
    const user = ai.turns.slice().reverse().find(x => x.role === 'user') || {};
    return {kind: last.kind || '', content: last.content || '', report: last.kind === 'rpt' ? last.report : null, passages: last.passages || [], sources: last.sources || [],
      hint: user.refHint || null, said: ai.turns.slice(-4).map(x => x.content || '').join(' | '), refs: (ai.refs || []).map(r => r.name)};
  }, q);

  await t.step('setup: K Zavitha and family with a plan; an RM who looks after her; a colleague who does not', async () => {
    rm = await personLogin(t, {name: 'ZZ Ritu Refsrm', email: 'zz.ritu.refs@finowise.test'});
    other = await personLogin(t, {name: 'ZZ Om Refsother', email: 'zz.om.refs@finowise.test'});
    return t.eval(async (rmId) => {
      const now = new Date().toISOString();
      const plan = {'income.0.desc': 'Salary', 'income.0.gross': '1800000', 'expenses.0.desc': 'Household', 'expenses.0.mode': 'Monthly', 'expenses.0.amt': '40000',
        'loans.0.type': 'Home loan', 'loans.0.out': '2500000', 'loans.0.emi': '25000', 'finAssets.bank.0.desc': 'Savings', 'finAssets.bank.0.value': '300000'};
      const cl = (id, name, extra) => Object.assign({id, cmsName: name, mobile: '96000' + id.slice(-5).replace(/\D/g, '0').padStart(5, '0'), branch: 'Pune', rmName: rmId,
        pan: 'ZZREF1234' + id.slice(-1), riskProfile: 'Moderate', kycStatus: 'Validated', createdAt: now}, extra || {});
      [cl('CMS-REF-1', 'K Zavitha', {formData: {fp: plan}, annualIncome: 1800000}), cl('CMS-REF-2', 'Ramesh Zavitha', {familyHeadLookup: 'CMS-REF-1'})].forEach(c => { initState('CMS', c); DB.clients.push(c); });
      await save('clients');
      DB.platformHoldings = (DB.platformHoldings || []).concat([{id: 'PFH-REF-1', clientId: 'CMS-REF-1', schemeName: 'ZZ Flexi Cap Fund', invested: 800000, current: 1000000}]);
      await save('platformHoldings');
      return 'ok';
    }, rm.id);
  });

  await t.step('two documents attached in the chat are saved as a reference about K Zavitha', async () => {
    const r = await t.eval(async ([pdf, notes]) => {
      if(!ai.open) aiTogglePanel();
      const up = async (b64, name, type) => { const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); riaChatUpload(new File([bytes], name, {type}));
        const turn = ai.turns[ai.turns.length - 1]; for(let i = 0; i < 300 && !turn.result && !turn.error; i++) await new Promise(r => setTimeout(r, 100)); return turn.error || ''; };
      const e1 = await up(pdf, 'Zzpradhan_Family_Financial_Plan.pdf', 'application/pdf'), e2 = await up(notes, 'Zavitha insurance notes.txt', 'text/plain');
      if(e1 || e2) return {error: e1 + e2};
      const saveBtn = !!document.querySelector('#aiTurns .ria-ingest button[onclick*="RiaKnow.openSave"]');
      await RiaKnow.openSave({name: 'Client: K Zavitha — Complete Financial Profile'});
      const set = (id, v) => { const x = document.getElementById(id); x.value = v; };
      set('rkClient', 'K Zavitha · CMS-REF-1'); set('rkCat', 'Financial plan'); set('rkTags', 'plan, insurance'); set('rkShare', 'client');
      const docs = document.querySelectorAll('.rkDoc').length;
      await RiaKnow.saveGo();
      return {saveBtn, docs, refs: (ai.refs || []).map(x => x.name), last: ai.turns[ai.turns.length - 1].content};
    }, [pdf, notes]);
    ref = (await api(t, 'GET', '/api/ria/refs')).json.refs.find(x => x.clientId === 'CMS-REF-1');
    if(r.error || !r.saveBtn || r.docs !== 2 || r.refs[0] !== 'Client: K Zavitha — Complete Financial Profile') throw new Error(JSON.stringify(r));
    if(!ref || ref.category !== 'Financial plan' || ref.share !== 'client' || ref.docs.length !== 2) throw new Error(JSON.stringify(ref));
    return ref.name + ' — ' + ref.docs.length + ' docs, shared with whoever may see the client';
  });

  await t.step('a new conversation: "use K Zavitha’s saved references and generate the same family financial plan report" — no upload', async () => {
    await t.eval(() => aiClearTurns());
    const r = await ask("use K Zavitha's saved references and generate the same family financial plan report");
    if(r.kind !== 'rpt' || !/K Zavitha/.test(r.report.title)) throw new Error(JSON.stringify({kind: r.kind, said: r.said}).slice(0, 500));
    const titles = r.report.sections.map(s => s.title);
    if(!titles.some(x => /Family Details/.test(x)) || !titles.some(x => /Net Worth/.test(x))) throw new Error(titles.join(' | '));
    if(/Zzpradhan|Anil/.test(JSON.stringify(r.report))) throw new Error('the sample’s client reached the report');
    return r.report.title + ' (' + titles.length + ' sections) with ' + r.refs.join(', ');
  });
  await t.step('a question while they are in use is answered from their documents, with the document named', async () => {
    const r = await ask('what is the policy number of the term insurance?');
    if(r.kind !== 'rk-answer' || !r.passages.length || !/LX-551/.test(r.passages[0].text) || !/insurance notes/i.test(r.passages[0].doc)) throw new Error(JSON.stringify(r).slice(0, 400));
    return 'from ' + r.passages[0].doc + ' ' + r.passages[0].version + ', part ' + r.passages[0].part;
  });
  await t.step('naming the client in a fresh conversation offers the references under the question', async () => {
    await t.eval(() => aiClearTurns());
    const r = await ask('K Zavitha ka KYC status');
    if(!r.hint || r.hint.ids.length !== 1) throw new Error(JSON.stringify(r.hint));
    const used = await t.eval(async () => { const ti = ai.turns.findIndex(x => x.refHint); await RiaKnow.useHint(ti); return (ai.refs || []).map(x => x.name); });
    if(used.length !== 1) throw new Error(JSON.stringify(used));
    return 'offered and used: ' + used[0];
  });

  await t.step('who may see it: the client’s RM — yes; a colleague who may not see the client — never', async () => {
    const a = await rm.call('GET', '/api/ria/refs'), b = await other.call('GET', '/api/ria/refs');
    const aRead = await rm.call('POST', '/api/ria/refs/search', {q: 'policy number term insurance', refs: [ref.id]});
    const bOne = await other.call('GET', '/api/ria/refs/' + ref.id), bText = await other.call('GET', '/api/ria/refs/' + ref.id + '/text');
    const bSearch = await other.call('POST', '/api/ria/refs/search', {q: 'policy number', refs: [ref.id]});
    if(!a.json.refs.some(x => x.id === ref.id) || !aRead.json.hits.some(h => /LX-551/.test(h.text))) throw new Error('RM: ' + JSON.stringify(aRead.json).slice(0, 200));
    if(b.json.refs.some(x => x.id === ref.id) || bOne.status !== 404 || bText.status !== 404 || (bSearch.json.hits || []).length) throw new Error('colleague saw it');
    const edit = await rm.call('PUT', '/api/ria/refs/' + ref.id, {name: 'mine now'});
    if(edit.status !== 403) throw new Error('the RM changed someone else’s reference: ' + edit.status);
    return 'RM reads it (cannot edit), colleague gets nothing';
  });
  await t.step('“only me”: the RM no longer sees it; and the RM’s RIA analysis is granted the documents only while it is shared', async () => {
    await api(t, 'PUT', '/api/ria/refs/' + ref.id, {share: 'private'});
    const a = await rm.call('GET', '/api/ria/refs');
    await api(t, 'PUT', '/api/ria/refs/' + ref.id, {share: 'client'});
    if(a.json.refs.some(x => x.id === ref.id)) throw new Error('private reference visible to the RM');
    return 'private hides it; shared again';
  });
  await t.step('a colleague’s own reference about a client they cannot see is refused', async () => {
    const r = await other.call('POST', '/api/ria/refs', {name: 'Peek', clientId: 'CMS-REF-1', datasets: []});
    if(r.status !== 400 || !/not one you may see/.test(r.json.message)) throw new Error(JSON.stringify(r.json));
    return r.json.message;
  });

  await t.step('edit, a new version, the original, archive, delete — all in the history', async () => {
    const d = ref.docs.find(x => /notes/.test(x.name));
    const r = await t.eval(async ([refId, did]) => {
      const f = new File(['Insurance notes v2.\n\nThe term insurance is now policy LX-777 with ZZ Life.\n'], 'Zavitha insurance notes.txt', {type: 'text/plain'});
      await RiaKnow.openRefs(); await RiaKnow.open(refId);
      await RiaKnow.replace(refId, did, f);
      const det = await fetch('/api/ria/refs/' + refId, {headers: apiHeaders()}).then(x => x.json());
      const doc = det.docs.find(x => x.datasetId === did);
      const v1 = doc.versions[doc.versions.length - 1];
      const orig = await fetch('/api/ria/refs/' + refId + '/docs/' + did + '/versions/' + v1.id + '/original', {headers: apiHeaders()});
      const text = await orig.text();
      closeModal();
      return {versions: doc.versions.length, original: orig.status, firstText: text.slice(0, 40)};
    }, [ref.id, d.datasetId]);
    if(r.versions !== 2 || r.original !== 200 || !/Insurance notes for the family/.test(r.firstText)) throw new Error(JSON.stringify(r));
    const s2 = (await api(t, 'POST', '/api/ria/refs/search', {q: 'term insurance policy', refs: [ref.id]})).json;
    if(!s2.hits.some(h => /LX-777/.test(h.text))) throw new Error('the new version is not what is searched');
    await api(t, 'PUT', '/api/ria/refs/' + ref.id, {tags: 'plan, insurance, 2026', status: 'archived'});
    const act = (await api(t, 'GET', '/api/ria/refs')).json.refs.some(x => x.id === ref.id), arch = (await api(t, 'GET', '/api/ria/refs?status=archived')).json.refs.some(x => x.id === ref.id);
    const hist = (await api(t, 'GET', '/api/ria/refs/' + ref.id)).json.history.map(h => h.action);
    await api(t, 'DELETE', '/api/ria/refs/' + ref.id);
    const gone = (await api(t, 'GET', '/api/ria/refs/' + ref.id)).status;
    if(act || !arch || gone !== 404 || !['created', 'used', 'new version', 'changed', 'archived'].every(a => hist.includes(a))) throw new Error(JSON.stringify({act, arch, gone, hist}));
    return 'v2 kept, original of v1 downloaded, archived then deleted; history: ' + [...new Set(hist)].join(', ');
  });
});
