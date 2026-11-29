/* RIA AI / LEXI as a configuration-driven platform: Setup → AI Control Center.

   A stand-in model (OpenAI chat format) records what it is sent, so each
   step checks what actually reached the model, not only what the screen says:

     - SOPs and documents added as typed text or as files (Word, PowerPoint,
       HTML, CSV, RTF, text) are read, indexed and given to the model with
       the question, and the answer names them; unreadable files are refused
       with a reason;
     - a document restricted to administrators never reaches a colleague;
     - with no chat model, the passages themselves answer;
     - versions, restore, built-in SOPs switched off;
     - engines, features & access, routing rules, prompts (draft → test →
       approve → activate → roll back), model-specific instructions,
       financial parameters (validated), models per task, configuration
       history with restore, usage;
     - only an administrator can change any of it, and every screen draws. */
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const {spawnSync} = require('child_process');
const {suite} = require('../lib/harness');

const BASE = Number(process.env.BOSS_PORT || 3000);
const PORT_A = BASE + 343, PORT_B = BASE + 344;
const seen = {a: [], b: []};
function model(tag){
  return http.createServer((req, res) => {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if(req.url.endsWith('/models')) return res.end(JSON.stringify({data:[{id:'m-' + tag}]}));
      seen[tag].push(JSON.parse(body || '{}'));
      res.end(JSON.stringify({choices:[{message:{role:'assistant', content:'ANSWER ' + tag.toUpperCase()}}]}));
    });
  });
}
const A = model('a'), B = model('b');
const lastA = () => JSON.stringify(seen.a[seen.a.length - 1] || {});
const lastSystem = (tag) => { const m = (seen[tag][seen[tag].length - 1] || {}).messages || []; return (m.find(x => x.role === 'system') || {}).content || ''; };

/* Real Word and PowerPoint files, made by Python (python-docx is one of RIA's requirements). */
function fixtures(){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-'));
  const py = `
import io, zipfile, sys
from docx import Document
d = Document(); d.add_heading('Nominee update procedure', 1)
d.add_paragraph('Step 1: Collect nominee form NM-42 signed by the investor.')
d.add_paragraph('Step 2: Upload it on the RTA portal within 3 working days and record the reference.')
d.save(sys.argv[1] + '/nominee.docx')
z = zipfile.ZipFile(sys.argv[1] + '/mandate.pptx', 'w')
z.writestr('ppt/slides/slide1.xml', '<p:sld><a:p><a:r><a:t>Mandate registration</a:t></a:r></a:p><a:p><a:r><a:t>Register the NACH mandate with code MX-910 within 7 days.</a:t></a:r></a:p></p:sld>')
z.close()
`;
  const r = spawnSync('python3', ['-c', py, dir]);
  if(r.status !== 0) throw new Error('could not make fixtures: ' + r.stderr);
  fs.writeFileSync(path.join(dir, 'kyc.html'), '<html><body><h1>Address change</h1><p>Address change needs proof form AD-77 and in-person verification.</p><script>ignore()</script></body></html>');
  fs.writeFileSync(path.join(dir, 'rates.csv'), 'Product,Minimum\nSIP,500\nSTP,1000\nQuartz plan,25000\n');
  fs.writeFileSync(path.join(dir, 'transfer.rtf'), '{\\rtf1 Transmission of units: submit claim form TR-15 with the death certificate.\\par}');
  fs.writeFileSync(path.join(dir, 'old.doc'), 'not readable');
  fs.writeFileSync(path.join(dir, 'scan.png'), Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
  return dir;
}
const api = (t, method, url, body) => t.eval(async ([method, url, body]) => {
  const r = await fetch(url, {method, headers: Object.assign({'Content-Type':'application/json'}, apiHeaders()), body: body === undefined ? undefined : JSON.stringify(body)});
  return {status: r.status, json: await r.json().catch(()=>null)};
}, [method, url, body]);
const upload = (t, file, meta, url) => t.eval(async ([name, b64, meta, url]) => {
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const r = await fetch(url || '/api/ai/kb', {method:'POST', headers: Object.assign({'Content-Type':'application/octet-stream', 'X-KB-Filename': encodeURIComponent(name),
    'X-KB-Meta': encodeURIComponent(JSON.stringify(meta || {}))}, apiHeaders()), body: bytes});
  return {status: r.status, json: await r.json().catch(()=>null)};
}, [path.basename(file), fs.readFileSync(file).toString('base64'), meta, url]);
const save = (t, section, value) => api(t, 'PUT', '/api/ai/platform/' + section, {value, reason: 'test'});
async function chat(t, q){
  await t.eval(async (q) => { if(!ai.open) aiTogglePanel(); await aiRefreshStatus(true); document.getElementById('aiInput').value = q; await aiSend(); }, q);
  return t.eval(() => { const b = ai.turns[ai.turns.length - 1]; return {text: b.content, knowledge: b.knowledge || [], route: b.route || '', user: (ai.turns[ai.turns.length - 2] || {}).route || '',
    foot: [...document.querySelectorAll('.ai-kb-foot')].map(x => x.textContent).pop() || ''}; });
}

suite(async t => {
  await new Promise(r => A.listen(PORT_A, '127.0.0.1', r));
  await new Promise(r => B.listen(PORT_B, '127.0.0.1', r));
  const dir = fixtures();
  let colleague = null;
  try {
  t.expectConsole(/status of (400|403|409|422|502)/);
  t.section('knowledge base — any format');
  await t.step('connect the stand-in model', async () => {
    await api(t, 'PUT', '/api/connections/bossai', {enabled:true, config:{baseUrl:'http://127.0.0.1:' + PORT_A + '/v1', model:'m-a'}});
    const r = await api(t, 'POST', '/api/connections/bossai/test');
    if(!r.json.ok) throw new Error(JSON.stringify(r.json));
    return 'connected';
  });
  await t.step('an SOP typed as text is added', async () => {
    const r = await api(t, 'POST', '/api/ai/kb', {title:'NRI repatriation SOP', category:'SOP', tags:'nri, repatriation',
      text:'Repatriation for NRI clients: Step 1 collect form ZR-77 (zirconium form). Step 2 get the CA certificate 15CB. Step 3 submit to the bank within 5 days.'});
    if(!r.json.ok || r.json.doc.current !== 1 || r.json.doc.parts < 1) throw new Error(JSON.stringify(r.json));
    return r.json.doc.id + ', ' + r.json.doc.chars + ' chars';
  });
  await t.step('Word, PowerPoint, HTML, CSV and RTF files are read and indexed', async () => {
    const out = [];
    for(const f of ['nominee.docx', 'mandate.pptx', 'kyc.html', 'rates.csv', 'transfer.rtf']){
      const r = await upload(t, path.join(dir, f), {category: f === 'rates.csv' ? 'Product' : 'SOP'});
      if(!r.json || !r.json.ok) throw new Error(f + ': ' + JSON.stringify(r.json));
      out.push(f + '→' + r.json.doc.kind);
    }
    const docs = (await api(t, 'GET', '/api/ai/kb')).json.docs;
    if(docs.length !== 6) throw new Error(docs.length + ' documents');
    const pr = (await api(t, 'GET', '/api/ai/kb/' + docs.find(d => d.title === 'mandate').id)).json.text;
    if(!/MX-910/.test(pr)) throw new Error('slide text missing: ' + pr);
    return out.join(', ');
  });
  await t.step('an old .doc and a scanned image are refused with the reason', async () => {
    const a = await upload(t, path.join(dir, 'old.doc'), {});
    const b = await upload(t, path.join(dir, 'scan.png'), {});
    if(a.status !== 422 || !/save it as \.docx/.test(a.json.message)) throw new Error(JSON.stringify(a));
    if(b.status !== 422 || !/image/.test(b.json.message)) throw new Error(JSON.stringify(b));
    return a.json.message.slice(0, 60) + ' | ' + b.json.message.slice(0, 50);
  });
  await t.step('a question is answered from the uploaded SOP, and the answer names it', async () => {
    const r = await chat(t, 'How do I update a nominee for an investor?');
    const sent = lastA();
    if(!/NM-42/.test(sent) || !/<knowledge>/.test(sent)) throw new Error('the SOP was not sent: ' + sent.slice(0, 300));
    if(!r.knowledge.some(k => k.title === 'nominee') || !/Knowledge: SOP — nominee/.test(r.foot)) throw new Error(JSON.stringify(r));
    return r.foot;
  });
  await t.step('Hinglish works too: "address change kaise karein"', async () => {
    const hits = (await api(t, 'POST', '/api/ai/kb/search', {q:'address change kaise karein'})).json.hits;
    if(!hits.length || hits[0].title !== 'kyc' || !/AD-77/.test(hits[0].text) || /ignore\(\)/.test(hits[0].text)) throw new Error(JSON.stringify(hits).slice(0, 300));
    const rates = (await api(t, 'POST', '/api/ai/kb/search', {q:'minimum amount for quartz plan'})).json.hits;
    if(!rates.length || !/Quartz plan/.test(rates[0].text)) throw new Error('csv: ' + JSON.stringify(rates).slice(0, 200));
    return hits[0].title + ', ' + rates[0].title;
  });
  await t.step('a new version replaces the text; an earlier one can be made current again', async () => {
    const id = (await api(t, 'GET', '/api/ai/kb')).json.docs.find(d => d.title === 'NRI repatriation SOP').id;
    const v2 = await api(t, 'POST', '/api/ai/kb/' + id + '/content', {text:'Repatriation for NRI clients now needs form ZR-99 (zirconium form, revised) and Form 15CA.', note:'revised form'});
    if(v2.json.doc.current !== 2) throw new Error(JSON.stringify(v2.json));
    let hits = (await api(t, 'POST', '/api/ai/kb/search', {q:'zirconium form'})).json.hits;
    if(!/ZR-99/.test(hits[0].text)) throw new Error('v2 not used');
    await api(t, 'POST', '/api/ai/kb/' + id + '/restore', {v:1});
    hits = (await api(t, 'POST', '/api/ai/kb/search', {q:'zirconium form'})).json.hits;
    if(!/ZR-77/.test(hits[0].text)) throw new Error('v1 not restored');
    return 'v2 then back to v1';
  });
  await t.step('with no chat model, the passages themselves answer', async () => {
    await api(t, 'PUT', '/api/connections/bossai', {enabled:false});
    const r = await chat(t, 'What is the transmission claim form?');
    await api(t, 'PUT', '/api/connections/bossai', {enabled:true});
    if(!/TR-15/.test(r.text) || !/No chat model is connected/.test(r.text)) throw new Error(r.text.slice(0, 200));
    return 'answered from transfer (RTF)';
  });

  t.section('who may read what');
  await t.step('a document for administrators only never reaches a colleague', async () => {
    const r = await api(t, 'POST', '/api/ai/kb', {title:'Salary bands', category:'Policy', audience:['admins'], text:'Internal salary band policy: grade G7 band is called the obsidian band, confidential.'});
    if(!r.json.ok) throw new Error(JSON.stringify(r.json));
    colleague = await t.eval(async () => {
      const role = (DB.config.roles||[]).map(r=>r.name||r).find(r=>r && r !== ADMIN_ROLE);
      const now = new Date().toISOString();
      const m = {id: uid('USR'), name: 'Platform Colleague', email: 'platform.colleague@finowise.test', role, status: 'Active', designation: 'RM',
        department: 'Sales', team: 'Sales', parentUserId: DB.team[0].id, branch: DB.team[0].branch, scope: 'own', perms: {},
        adminFlags: {useAiAssistant: true}, employeeId: nextEmployeeId(), joinedAt: now, createdAt: now, documents: [], notes: []};
      DB.team.push(m); await save('team');
      const s = await syncMemberAccount(m, {});
      return {email: m.email, password: s.password};
    });
    const login = await fetch(t.url('/login'), {method:'POST', redirect:'manual', headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body: new URLSearchParams({email: colleague.email, password: colleague.password}).toString()});
    const ck = r2 => (r2.headers.getSetCookie ? r2.headers.getSetCookie() : []).map(c=>c.split(';')[0]).join('; ');
    let cookie = ck(login);
    const ch = await fetch(t.url('/api/me/password'), {method:'POST', headers:{Cookie: cookie, 'Content-Type':'application/json'}, body: JSON.stringify({password:'Platform#Chosen9', confirm:'Platform#Chosen9'})});
    cookie = ck(ch) || cookie;
    colleague.call = async (method, url, body) => { const x = await fetch(t.url(url), {method, headers:{Cookie: cookie, 'Content-Type':'application/json'}, body: body ? JSON.stringify(body) : undefined});
      return {status: x.status, json: await x.json().catch(()=>null)}; };
    const mine = (await colleague.call('POST', '/api/ai/kb/search', {q:'obsidian salary band'})).json;
    const admin = (await api(t, 'POST', '/api/ai/kb/search', {q:'obsidian salary band'})).json;
    if(mine.hits.some(h => /obsidian/.test(h.text))) throw new Error('the colleague got the admins-only document');
    if(!admin.hits.some(h => /obsidian/.test(h.text))) throw new Error('the admin did not');
    const n = seen.a.length;
    const c = await colleague.call('POST', '/api/ai/chat', {messages:[{role:'user', content:'what is the obsidian salary band?'}], knowledge:'obsidian salary band'});
    if(c.status !== 200 || seen.a.length !== n + 1 || /obsidian band is called/.test(JSON.stringify(seen.a[n]))) throw new Error('the restricted text reached the model for a colleague');
    return 'colleague: 0 hits, admin: ' + admin.hits.length;
  });
  await t.step('a colleague cannot read, add or change knowledge or configuration', async () => {
    const out = {list: (await colleague.call('GET', '/api/ai/kb')).status, add: (await colleague.call('POST', '/api/ai/kb', {title:'x', text:'some text here to add'})).status,
      cfg: (await colleague.call('GET', '/api/ai/platform')).status, put: (await colleague.call('PUT', '/api/ai/platform/engines', {value:{}})).status,
      models: (await colleague.call('POST', '/api/ai/models', {label:'x', kind:'openaicompat'})).status, usage: (await colleague.call('GET', '/api/ai/usage')).status,
      pub: (await colleague.call('GET', '/api/ai/platform/public')).status};
    if(out.list !== 403 || out.add !== 403 || out.cfg !== 403 || out.put !== 403 || out.models !== 403 || out.usage !== 403 || out.pub !== 200) throw new Error(JSON.stringify(out));
    return JSON.stringify(out);
  });

  t.section('engines, features, routing');
  await t.step('engines: a dependency is enforced, and a switched-off engine is refused on the server', async () => {
    const bad = await save(t, 'engines', {financial:{enabled:false}});
    if(bad.status !== 400 || !/Portfolio Analytics needs Financial Intelligence/.test(bad.json.message)) throw new Error(JSON.stringify(bad.json));
    const ok = await save(t, 'engines', {knowledge:{enabled:false}});
    if(!ok.json.ok) throw new Error(JSON.stringify(ok.json));
    const s = await api(t, 'POST', '/api/ai/kb/search', {q:'nominee'});
    await save(t, 'engines', {});
    if(s.status !== 403 || !/Internal BOSS Knowledge/.test(s.json.message)) throw new Error(JSON.stringify(s));
    return s.json.message;
  });
  await t.step('features & access: chat for administrators only refuses a colleague; advisory off refuses the advisor', async () => {
    const all = (await api(t, 'GET', '/api/ai/platform')).json.sections.features;
    await save(t, 'features', Object.assign({}, all, {chat: {enabled:true, audience:['admins']}, advisory: {enabled:false, audience: all.advisory.audience}}));
    const c = await colleague.call('POST', '/api/ai/chat', {messages:[{role:'user', content:'hello'}]});
    const a = await api(t, 'POST', '/api/ai/chat', {messages:[{role:'user', content:'hello'}]});
    const adv = await api(t, 'POST', '/api/ria/advise', {question:'Analyse this client portfolio'});
    const pub = (await colleague.call('GET', '/api/ai/platform/public')).json.features;
    await save(t, 'features', all);
    if(c.status !== 403 || a.status !== 200) throw new Error('chat ' + c.status + '/' + a.status);
    if(adv.status !== 403 || !/Financial advisory is switched off/.test(adv.json.error)) throw new Error('advise ' + adv.status + ' ' + JSON.stringify(adv.json));
    if(pub.chat.ok || !/not available for your role/.test(pub.chat.why)) throw new Error(JSON.stringify(pub.chat));
    return 'colleague 403, admin 200, advisor 403';
  });
  await t.step('routing: an invalid pattern is refused; a rule sends matching questions where it says', async () => {
    const bad = await save(t, 'routing', {builtins:{}, rules:[{label:'Broken', pattern:'(', target:'knowledge'}]});
    if(bad.status !== 400 || !/not a valid regular expression/.test(bad.json.message)) throw new Error(JSON.stringify(bad.json));
    const ok = await save(t, 'routing', {builtins:{advisor:true, analysis:true, report:true}, rules:[{label:'NRI to knowledge', keywords:['nri', 'repatriation'], target:'knowledge', priority:10}]});
    if(!ok.json.ok) throw new Error(JSON.stringify(ok.json));
    const r = await chat(t, 'NRI client repatriation steps?');
    if(!/rule “NRI to knowledge”/.test(r.user) || !/ZR-77/.test(lastA())) throw new Error(JSON.stringify(r) + ' ' + lastA().slice(0, 200));
    return r.user;
  });
  await t.step('routing: a built-in classifier switched off stops routing to it', async () => {
    await save(t, 'routing', {builtins:{advisor:false, analysis:false, report:false}, rules:[]});
    const r = await t.eval(async () => { await aiCfgLoad(true); return {adv: aiCfgBuiltin('advisor'), rep: aiCfgBuiltin('report')}; });
    await save(t, 'routing', {builtins:{advisor:true, analysis:true, report:true}, rules:[]});
    if(r.adv || r.rep) throw new Error(JSON.stringify(r));
    return 'advisor/analysis/report off';
  });
  await t.step('a built-in SOP switched off is no longer used', async () => {
    await save(t, 'knowledge', {disabledBuiltin:['kyc-status-check'], maxChunks: 6});
    const r = await t.eval(async () => { await aiCfgLoad(true); return bossSopSearch('KYC status check CVL KRA', 6).map(s => s.id); });
    await save(t, 'knowledge', {disabledBuiltin:[], maxChunks: 6});
    const back = await t.eval(async () => { await aiCfgLoad(true); return bossSopSearch('KYC status check CVL KRA', 6).map(s => s.id); });
    if(r.includes('kyc-status-check') || !back.includes('kyc-status-check')) throw new Error(r + ' / ' + back);
    return 'off, then back';
  });

  t.section('prompts');
  await t.step('a prompt goes draft → test → approve & activate, reaches the model, and rolls back to the default', async () => {
    const d = await api(t, 'POST', '/api/ai/platform/prompts/tone/draft', {text:'Always end with the word PELICAN.', note:'test tone'});
    if(!d.json.ok) throw new Error(JSON.stringify(d.json));
    const test = await api(t, 'POST', '/api/ai/platform/prompts/tone/test', {v: d.json.v, question:'hi'});
    if(!test.json.ok || test.json.text !== 'ANSWER A') throw new Error(JSON.stringify(test.json));
    const notYet = await api(t, 'POST', '/api/ai/platform/prompts/tone/activate', {v: d.json.v});
    if(notYet.status !== 409) throw new Error('a draft was activated');
    await api(t, 'POST', '/api/ai/platform/prompts/tone/approve', {v: d.json.v, activate: true});
    await api(t, 'POST', '/api/ai/chat', {messages:[{role:'user', content:'hello'}]});
    if(!/PELICAN/.test(lastSystem('a'))) throw new Error('active tone not sent: ' + lastSystem('a').slice(-200));
    await api(t, 'POST', '/api/ai/platform/prompts/tone/activate', {v: null});
    await api(t, 'POST', '/api/ai/chat', {messages:[{role:'user', content:'hello'}]});
    if(/PELICAN/.test(lastSystem('a')) || !/Hinglish/.test(lastSystem('a'))) throw new Error('default not back');
    return 'v' + d.json.v + ' active, then default';
  });
  await t.step('model-specific instructions go only to that model; the page prompts follow their active version', async () => {
    const d = await api(t, 'POST', '/api/ai/platform/prompts/model:bossai/draft', {text:'You run on the firm server: keep answers under 80 words. FALCON.'});
    await api(t, 'POST', '/api/ai/platform/prompts/model:bossai/approve', {v: d.json.v, activate: true});
    const p = await api(t, 'POST', '/api/ai/platform/prompts/persona/draft', {text:'You are LEXI, the firm assistant. OSPREY.'});
    await api(t, 'POST', '/api/ai/platform/prompts/persona/approve', {v: p.json.v, activate: true});
    await chat(t, 'what is a SIP?');
    const sys = lastSystem('a');
    await api(t, 'POST', '/api/ai/platform/prompts/persona/activate', {v: null});
    if(!/FALCON/.test(sys) || !/OSPREY/.test(sys) || /B2C SERVICE MODE/.test(sys)) throw new Error(sys.slice(0, 300));
    return 'model + persona applied';
  });

  t.section('financial parameters, models per task, history, usage');
  await t.step('allocation targets are validated, then used by the page', async () => {
    const bad = await save(t, 'finance', {targets:{Conservative:{mix:[30,60,20], eq:[10,40]}, Moderate:{mix:[55,31,14], eq:[20,80]}, Aggressive:{mix:[75,14,11], eq:[40,100]}}});
    if(bad.status !== 400 || !/add up to 100/.test(bad.json.message)) throw new Error(JSON.stringify(bad.json));
    const ok = await save(t, 'finance', {targets:{Conservative:{mix:[25,65,10], eq:[10,40]}, Moderate:{mix:[55,31,14], eq:[20,80]}, Aggressive:{mix:[80,10,10], eq:[40,100]}}, peBands:[16,19,22,25]});
    if(!ok.json.ok) throw new Error(JSON.stringify(ok.json));
    const pg = await t.eval(async () => { await aiCfgLoad(true); return {c: LEXI_TARGET.Conservative.mix.join(), pe: LEXI_PE_BANDS_DEFAULT.join()}; });
    await save(t, 'finance', {targets:null, peBands:null});
    const back = await t.eval(async () => { await aiCfgLoad(true); return LEXI_TARGET.Conservative.mix.join(); });
    if(pg.c !== '25,65,10' || pg.pe !== '16,19,22,25' || back !== '28,61,11') throw new Error(JSON.stringify(pg) + ' / ' + back);
    return 'custom then default';
  });
  await t.step('an added model connection serves a task of its own', async () => {
    const add = await api(t, 'POST', '/api/ai/models', {label:'Writing model', kind:'openaicompat'});
    if(!add.json.ok) throw new Error(JSON.stringify(add.json));
    const id = add.json.id;
    await api(t, 'PUT', '/api/connections/' + id, {enabled:true, config:{baseUrl:'http://127.0.0.1:' + PORT_B + '/v1', model:'m-b', privacyVerified:true, privacyNote:'test'}, secrets:{apiKey:'k-test'}});
    const tst = await api(t, 'POST', '/api/connections/' + id + '/test');
    if(!tst.json.ok) throw new Error(JSON.stringify(tst.json));
    const unusable = await save(t, 'tasks', {writing:['claude']});
    if(unusable.status !== 400) throw new Error('an unusable model was accepted for a task');
    const ok = await save(t, 'tasks', {writing:[id]});
    if(!ok.json.ok) throw new Error(JSON.stringify(ok.json));
    const w = await api(t, 'POST', '/api/ai/chat', {feature:'writing', messages:[{role:'user', content:'Make this formal: hi there'}]});
    const c = await api(t, 'POST', '/api/ai/chat', {messages:[{role:'user', content:'hello'}]});
    if(w.json.connector !== id || c.json.connector !== 'bossai') throw new Error(w.json.connector + ' / ' + c.json.connector);
    return 'writing → ' + id + ', chat → bossai';
  });
  await t.step('every change is a version, and an earlier version can be restored', async () => {
    const h = (await api(t, 'GET', '/api/ai/platform')).json.history;
    const tasks = h.find(x => x.section === 'tasks');
    if(!tasks || h.length < 8) throw new Error(h.length + ' versions');
    const fin = h.filter(x => x.section === 'finance');
    const custom = fin[fin.length - 1];   // oldest finance change listed last: the custom targets
    const r = await api(t, 'POST', '/api/ai/platform/restore', {ver: custom.ver});
    if(!r.json.ok || !r.json.sections.finance.targets || r.json.sections.finance.targets.Conservative.mix[0] !== 25) throw new Error(JSON.stringify(r.json.sections && r.json.sections.finance));
    await save(t, 'finance', {targets:null, peBands:null});
    return h.length + ' versions; restored v' + custom.ver;
  });
  await t.step('usage is counted by model and feature', async () => {
    const u = (await api(t, 'GET', '/api/ai/usage')).json.days;
    const d = u[u.length - 1];
    if(!d || d.n < 5 || !d.byModel.bossai || !d.byFeature.writing) throw new Error(JSON.stringify(d).slice(0, 300));
    return d.n + ' requests today';
  });
  await t.step('the audit log records knowledge, configuration and prompt changes', async () => {
    const ev = (await api(t, 'GET', '/api/ai/gateway/audit?limit=400')).json.rows.map(r => r.event);
    ['kb.added', 'kb.version', 'kb.restored', 'platform.changed', 'platform.refused', 'platform.restored', 'prompt.draft', 'prompt.tested', 'prompt.approved', 'prompt.activated', 'model.added']
      .forEach(e => { if(!ev.includes(e)) throw new Error(e + ' missing'); });
    return new Set(ev).size + ' kinds of event';
  });

  t.section('the screens');
  await t.step('every AI Control Center screen draws', async () => {
    await t.eval(() => aiCloseP());
    const tabs = {aicmodels:'#aicAddModel', aicengines:'#aicEngines', aicrouting:'#aicRules', aicknowledge:'#aicKbDocs', aicsources:'#aicMktHours', aicfeatures:'#aicFeatures',
      aicprompts:'#aicPromptVersions', aicfinance:'#aicTargets', aicintegrations:'#aicIntegrations', aicusage:'#aicUsageN', aiclogs:'#aicHistory'};
    const out = [];
    let kbRows = 0;
    for(const [tab, sel] of Object.entries(tabs)){
      await t.eval((tab) => openSetupScreen(tab), tab);
      await t.page.waitForSelector(sel, {timeout: 8000});
      out.push(tab);
      if(tab === 'aicknowledge') kbRows = await t.eval(() => document.querySelectorAll('#aicKbDocs tbody tr[data-kb]').length);
    }
    if(kbRows < 7) throw new Error(kbRows + ' documents listed');
    await t.eval(() => openSetupScreen('aicmodels'));
    await t.page.waitForSelector('#aicAddModel', {timeout: 8000});
    const writing = await t.eval(() => !!document.querySelector('[onclick="toggleConnector(\'' + Object.keys(connState.byId).find(k=>/^aim-/.test(k)) + '\')"]'));
    if(!writing) throw new Error('the added model has no card');
    await t.eval(() => openSetupScreen('aiassistant'));
    await t.page.waitForSelector('#aiNoteUpload', {timeout: 8000});
    return out.length + ' screens; ' + kbRows + ' documents listed';
  });
  await t.step('a document added on the Knowledge Base screen is answered from at once', async () => {
    await t.eval(() => openSetupScreen('aicknowledge'));
    await t.page.waitForSelector('#aicKbText');
    await t.page.fill('#aicKbTitle', 'Gift city SOP');
    await t.page.fill('#aicKbText', 'GIFT City account opening: use form GC-31 and the IFSC banking unit checklist.');
    await t.eval(() => aicKbAdd());
    await t.page.waitForFunction(() => { const n = document.getElementById('aicNote_kb'); return n && /Added/.test(n.textContent); }, null, {timeout: 8000});
    const hits = (await api(t, 'POST', '/api/ai/kb/search', {q:'GIFT city account opening'})).json.hits;
    if(!hits.length || !/GC-31/.test(hits[0].text)) throw new Error(JSON.stringify(hits));
    return hits[0].title;
  });
  } finally {
    A.close(); B.close();
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
