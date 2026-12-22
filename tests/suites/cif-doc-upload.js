/* CIF DOCUMENTS: UPLOAD THE FILE ON EACH LINE (05-12-2026). Synthetic data only.
   Asked: the CIF's "Documents Required" had only tick-boxes; each document should take its file,
   and uploading must not be mandatory. Run for real on a client's own CIF link:
   - each line of the document checklist has its own Upload; a photo and a PDF uploaded on two lines
     tick those lines and show by name; one can be removed again
   - the form submits with two files, the other lines empty — nothing about the upload is required
   - staff find the files with the CIF's answers (the record and the submission) and open them
   - the server takes only a photo or a PDF of up to 10 MB, only through a valid link
   - a file is served only to those who see the client it belongs to */
const {suite} = require('../lib/harness');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');

suite(async t => {
  await t.home();
  const sendCif = (name, rm, branch) => t.eval(async ([name, rm, branch])=>{
    const c = {id: uid('CMS'), cmsName: name, rmName: rm || currentUser, branch: branch || 'Varanasi', email: 'zz.cifdoc@example.com', mobile: '9811100073', createdAt: new Date().toISOString()};
    initState('CMS', c); c.cmsStage = 'cifStage'; DB.clients.push(c); await save('clients');
    openSendCifModal('CMS', c.id, 'cifRequired'); await new Promise(z=>setTimeout(z, 200));
    await submitSendCifNow('CMS', c.id, 'cifRequired'); await new Promise(z=>setTimeout(z, 400));
    closeModal();
    return {cid: c.id, token: DB.clients.find(x=>x.id === c.id).cifDocToken};
  }, [name, rm, branch]);
  const s = await sendCif('ZZ Cif Docs');
  let fileIds = [];

  await t.step('on the client\'s link: Upload on every document line; a photo and a PDF tick their lines; the form submits without the rest', async () => {
    if(!s.token) throw new Error('no CIF link was made');
    const ctx = await t.page.context().browser().newContext();
    const p = await ctx.newPage();
    const dialogs = []; p.on('dialog', async d=>{ dialogs.push(d.message()); await d.accept(); });
    const errs = []; p.on('pageerror', e=>errs.push(e.message));
    await p.goto(t.url('/?doc=' + encodeURIComponent(s.token)), {waitUntil: 'domcontentloaded'});
    await p.waitForTimeout(2500);
    await p.evaluate(()=>{
      const pick = (id, v) => { const el = document.getElementById(id); if(el){ el.value = v; el.dispatchEvent(new Event('change', {bubbles: true})); } };
      pick('f_cif_modeOfHolding', 'Single'); pick('f_cif_taxStatus', 'Resident Individual');
      refreshRenderedForm();
      document.querySelectorAll('.csec').forEach(x=>{ if(!x.classList.contains('open')) x.querySelector('.csec-head').click(); });
    });
    const rows = await p.$$eval('[data-checkgroup="cif_docsIndividual"] .form-docrow', els=>els.map(e=>({text: e.innerText, up: !!e.querySelector('input[type=file]')})));
    if(rows.length !== 7 || rows.some(r=>!r.up)) throw new Error('document lines: ' + JSON.stringify(rows));
    const fileInput = i => p.$(`[data-checkgroup="cif_docsIndividual"] .form-docrow[data-docrow="${i}"] input[type=file]`);
    await (await fileInput(0)).setInputFiles({name: 'zz-pan.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64')});
    await p.waitForFunction(()=>/zz-pan\.png/.test((document.querySelector('[data-docrow="0"]') || {}).innerText || ''), null, {timeout: 8000});
    await (await fileInput(1)).setInputFiles({name: 'zz-aadhaar.pdf', mimeType: 'application/pdf', buffer: Buffer.from(PDF, 'base64')});
    await p.waitForFunction(()=>/zz-aadhaar\.pdf/.test((document.querySelector('[data-docrow="1"]') || {}).innerText || ''), null, {timeout: 8000});
    /* a third, on the cheque line, removed again */
    await (await fileInput(2)).setInputFiles({name: 'zz-wrong.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64')});
    await p.waitForFunction(()=>/zz-wrong\.png/.test((document.querySelector('[data-docrow="2"]') || {}).innerText || ''), null, {timeout: 8000});
    await p.click('[data-docrow="2"] .form-docx');
    const shown = await p.evaluate(()=>{
      const box = i => (document.getElementById('f_cif_docsIndividual_c' + i) || {}).checked;
      const a = readFormAnswers((window._formRenderFields || []).filter(f=>f.k === 'cif_docsIndividual'));
      return {ticked: [box(0), box(1), box(3)], picked: a.cif_docsIndividual, files: a.cif_docsIndividual_files,
        req: (window._formRenderFields || []).filter(f=>f.k === 'cif_docsIndividual').map(f=>!!f.req)};
    });
    if(shown.ticked.join() !== 'true,true,false') throw new Error('ticks: ' + JSON.stringify(shown));
    const f = shown.files || {};
    if(Object.keys(f).length !== 2 || (f['PAN Card'] || []).length !== 1 || (f['Aadhaar Card'] || []).length !== 1) throw new Error('files: ' + JSON.stringify(f));
    fileIds = [f['PAN Card'][0].id, f['Aadhaar Card'][0].id];
    /* fill the rest of what the form needs, and submit */
    await p.evaluate(()=>{
      const set = (id, v) => { const el = document.getElementById(id); if(!el) return false; el.value = v; el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); return true; };
      const first = el => { const o = [...(el.options || [])].find(o=>o.value); return o ? o.value : ''; };
      for(let pass = 0; pass < 2; pass++) (window._formRenderFields || []).forEach(f=>{
        const el = document.getElementById('f_' + f.k); if(!el || el.value || el.type === 'hidden') return;
        const v = f.t === 'select' ? first(el) : f.t === 'date' ? '1985-04-12' : f.t === 'phone' ? '9811100073' : f.t === 'email' ? 'zz.cifdoc@example.com'
          : /pan/i.test(f.k) ? 'ABCDE1234F' : /ifsc/i.test(f.k) ? 'HDFC0001234' : /account/i.test(f.k) ? '000123456789' : f.t === 'textarea' ? 'ZZ Street, Varanasi' : f.t === 'text' ? 'ZZ ' + f.l : '';
        if(v) set('f_' + f.k, v);
      });
      set('f_cif_nominees_r0_name', 'ZZ Nominee'); set('f_cif_nominees_r0_relation', 'Spouse'); set('f_cif_nominees_r0_share', '100');
    });
    await p.evaluate(async tok=>{ await submitDocForm(tok); }, s.token);
    await p.waitForTimeout(1500);
    await ctx.close();
    const bad = dialogs.filter(d=>/not valid|could not|Please|required/i.test(d));
    if(bad.length || errs.length) throw new Error('the client was told: ' + bad.concat(errs).join(' | '));
    return '7 lines with Upload · PAN (photo) and Aadhaar (PDF) ticked and listed · a third removed · submitted with the other lines empty';
  });

  await t.step('staff: the files are with the CIF\'s answers on the record and the submission, and open', async () => {
    const r = await t.eval(async ([cid, ids])=>{
      await liveRefresh(['clients', 'docLinks', 'docSubmissions']); await new Promise(z=>setTimeout(z, 300));
      const c = DB.clients.find(x=>x.id === cid);
      const type = c.cifFormType || Object.keys(c.formData || {}).find(k=>(c.formData[k] || {}).cif_docsIndividual_files);
      const onRecord = ((c.formData || {})[type] || {}).cif_docsIndividual_files || {};
      const sub = (DB.docSubmissions || []).filter(x=>x.token === c.cifDocToken).pop() || {};
      const f = formFields(type).find(x=>x.k === 'cif_docsIndividual');
      const html = formAnswerHtml(f, (sub.answers || {}).cif_docsIndividual, sub.answers || {});
      const files = await Promise.all(ids.map(id=>sget('cifFile.' + id, null)));
      /* 08-12-2026: BOSS keeps only the note; the file is opened through /api/client-docs (OneDrive is not
         connected in this suite, so it is still waiting to be sent there) */
      const bytes = await Promise.all(ids.map(async id=>{ const r = await fetch('/api/client-docs/file/' + id, {headers: apiHeaders()});
        return {s: r.status, type: r.headers.get('Content-Type'), cache: r.headers.get('Cache-Control'), n: (await r.arrayBuffer()).byteLength}; }));
      return {type, onRecord: Object.keys(onRecord), html: /zz-pan\.png/.test(html) && /zz-aadhaar\.pdf/.test(html) && /formDocOpen/.test(html), bytes,
        files: files.map(x=>x && {name: x.name, type: x.type, data: String(x.dataUrl || '').slice(0, 30), status: x.status, rec: x.recordId === cid})};
    }, [s.cid, fileIds]);
    if(r.onRecord.sort().join() !== 'Aadhaar Card,PAN Card') throw new Error('on the record: ' + JSON.stringify(r));
    if(!r.html) throw new Error('the submission does not list the files as links');
    if(!r.files[0] || r.files[0].type !== 'image/png' || r.files[0].data || r.files[0].status !== 'pending' || !r.files[0].rec) throw new Error('PAN file: ' + JSON.stringify(r.files));
    if(!r.files[1] || r.files[1].type !== 'application/pdf' || r.files[1].data || !r.files[1].rec) throw new Error('Aadhaar file: ' + JSON.stringify(r.files));
    if(r.bytes[0].s !== 200 || r.bytes[0].type !== 'image/png' || r.bytes[0].n !== 70 || !/no-store/.test(r.bytes[0].cache) || r.bytes[1].s !== 200 || r.bytes[1].type !== 'application/pdf') throw new Error('opening: ' + JSON.stringify(r.bytes));
    return 'record and submission list both files as links; a PNG and a PDF, tied to the client, no file kept in the note; both open (no-store)';
  });

  await t.step('the server takes only a photo or a PDF of up to 10 MB, through a valid client link', async () => {
    t.expectConsole(/400|404|Bad Request|Not Found/i);   // the refusals are the point
    const r = await t.eval(async ([token, png])=>{
      const post = (tok, body) => fetch('/api/public/file?token=' + encodeURIComponent(tok), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}).then(async x=>({s: x.status, j: await x.json().catch(()=>({}))}));
      const big = 'A'.repeat(Math.ceil(10.5 * 1024 * 1024 / 3) * 4);
      return {
        text: (await post(token, {name: 'a.txt', type: 'text/plain', dataUrl: 'data:text/plain;base64,aGVsbG8='})).s,
        html: (await post(token, {name: 'a.png', type: 'image/png', dataUrl: 'data:text/html;base64,PGI+'})).s,
        big: (await post(token, {name: 'big.png', type: 'image/png', dataUrl: 'data:image/png;base64,' + big})).s,
        badToken: (await post('zz-not-a-token', {name: 'a.png', type: 'image/png', dataUrl: 'data:image/png;base64,' + png})).s,
        good: (await post(token, {name: 'ok.png', type: 'image/png', dataUrl: 'data:image/png;base64,' + png})).s,
      };
    }, [s.token, PNG]);
    if(r.text !== 400 || r.html !== 400 || r.big !== 400 || r.badToken !== 404 || r.good !== 200) throw new Error(JSON.stringify(r));
    return 'text 400 · HTML posing as PNG 400 · 10.5 MB 400 · bad link 404 · a real photo 200';
  });

  await t.step('a file is served only to those who see its client', async () => {
    const ids = await t.eval(async ()=>{
      const now = new Date().toISOString();
      const role = (DB.config.roles || []).map(r=>r.name || r).find(r=>r && r !== ADMIN_ROLE) || 'Executive';
      const mk = (name, branch)=>({id: uid('USR'), name, email: name.toLowerCase().split(' ')[0] + '.zzcifdoc@finowise.test', role, status: 'Active', scope: 'own', branch,
        adminFlags: {}, createdAt: now, perms: {CMS: {view: 1, edit: 1}}});
      const a = mk('Asha ZZ', 'Varanasi'), o = mk('Ojas ZZ', 'Mumbai');
      DB.team.push(a, o); await save('team');
      const pw = {};
      for(const m of [a, o]){
        const r = await syncMemberAccount(m); if(!r.ok) throw new Error(r.message);
        pw[m.id] = (await (await fetch('/api/users/' + encodeURIComponent(m.id) + '/password', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: '{}'})).json()).password;
      }
      return {a: a.id, o: o.id, emails: {[a.id]: a.email, [o.id]: o.email}, pw, build: window.CRM_BUILD};
    });
    const c2 = await sendCif('ZZ Cif Docs Of Asha', ids.a, 'Varanasi');
    const up = await t.eval(async ([token, png])=>(await (await fetch('/api/public/file?token=' + encodeURIComponent(token), {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({name: 'zz-asha-pan.png', type: 'image/png', dataUrl: 'data:image/png;base64,' + png, doc: 'PAN Card'})})).json()), [c2.token, PNG]);
    if(!up.ok) throw new Error('upload: ' + JSON.stringify(up));
    const read = async who => {
      const r = await fetch(t.base + '/login', {method: 'POST', redirect: 'manual', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: 'email=' + encodeURIComponent(ids.emails[who]) + '&password=' + encodeURIComponent(ids.pw[who])});
      const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
      const own = 'Zz-' + who.slice(-6) + '-passw0rd!';
      const ch = await fetch(t.base + '/api/me/password', {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({password: own, confirm: own})});
      /* A changed password ends the sessions made with the old one; the change hands back a new cookie. */
      const renewed = (ch.headers.get('set-cookie') || '').split(';')[0] || cookie;
      const res = await fetch(t.base + '/api/storage/cifFile.' + up.file.id, {headers: {Cookie: renewed, 'X-CRM-Build': ids.build, 'X-CRM-Stamped': '1', 'X-Client-Id': 'zz-' + who}});
      const j = await res.json().catch(()=>({}));
      let v = null; try { v = JSON.parse(j.value); } catch(e){}
      return v && v.name ? v.name : null;
    };
    const asha = await read(ids.a), ojas = await read(ids.o);
    if(asha !== 'zz-asha-pan.png') throw new Error('Asha (her client) got ' + asha);
    if(ojas !== null) throw new Error('Ojas (another branch) was served ' + ojas);
    return 'Asha (her client) gets the file · Ojas (another branch) gets nothing';
  });

  await t.step('inside BOSS: staff filling the CIF in can upload a document on a line too, and save it', async () => {
    const r = await t.eval(async ([cid, png])=>{
      const c = DB.clients.find(x=>x.id === cid);
      const type = c.cifFormType;
      openClientFormFill(cid, type); await new Promise(z=>setTimeout(z, 200));
      const pick = (id, v) => { const el = document.getElementById(id); if(el) el.value = v; };
      pick('f_cif_modeOfHolding', 'Single'); pick('f_cif_taxStatus', 'Resident Individual'); refreshRenderedForm();
      const bytes = Uint8Array.from(atob(png), ch=>ch.charCodeAt(0));
      const input = {files: [new File([bytes], 'zz-photo-by-rm.png', {type: 'image/png'})], value: 'x', closest: ()=>null};
      const opts = formFields(type).find(f=>f.k === 'cif_docsIndividual').opts;
      await formDocUpload('cif_docsIndividual', opts.indexOf('4 recent passport-size photographs'), input);
      await saveClientFormFill(cid, type); await new Promise(z=>setTimeout(z, 300));
      const files = ((DB.clients.find(x=>x.id === cid).formData || {})[type] || {}).cif_docsIndividual_files || {};
      const ph = (files['4 recent passport-size photographs'] || [])[0];
      const stored = ph ? await sget('cifFile.' + ph.id, null) : null;
      return {lines: Object.keys(files).sort(), stored: stored && {name: stored.name, rec: stored.recordId === cid, by: !!stored.by}};
    }, [s.cid, PNG]);
    if(r.lines.join() !== '4 recent passport-size photographs,Aadhaar Card,PAN Card') throw new Error('lines: ' + JSON.stringify(r));
    if(!r.stored || r.stored.name !== 'zz-photo-by-rm.png' || !r.stored.rec) throw new Error('stored: ' + JSON.stringify(r.stored));
    return 'photo added by staff beside the client\'s two files; stored, tied to the client';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
