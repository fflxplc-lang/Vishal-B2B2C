/* REGISTRAR MAIL — THE PAGE'S HALF (23-12-2026).

   The server watches the Outlook mailbox and keeps the CAMS and KFintech files it finds (rta-mail.js at the top).
   Here, in the page of an admin, they are imported: every couple of minutes the page asks for files waiting,
   and runs them through the very import of Multi-Asset › CAMS & KFintech files (maImportRtaFiles) — clients
   matched by PAN, folio, name and mobile, details filled in, AUM, SIPs and transactions filed, the compare log
   kept, every module brought up to date and the other open pages told. Nothing is redrawn under the person
   while it runs. Only one tab of a browser does it (a Web Lock), and the server hands the files to one page
   at a time.

   Clients a file brings in that BOSS did not have are added and carry registrarReview: they are listed on the
   card below, for an admin to look over and mark reviewed.

   The card sits on Multi-Asset › Upload, above the CAMS & KFintech drop zone, for admins only. */
const RTAM = {state: null, loading: false, running: false, msg: '', open: false, tab: 'TAB-' + Math.random().toString(36).slice(2, 10),
  lastRun: null, timer: null, err: ''};
const RTAM_EVERY_MS = (typeof window !== 'undefined' && window.RTAM_EVERY_MS) || 2 * 60 * 1000;

function rtamMay(){
  return typeof isAdmin === 'function' && typeof DB !== 'undefined' && DB && Array.isArray(DB.clients)
    && typeof currentUser !== 'undefined' && !!currentUser && isAdmin();
}
async function rtamApi(method, url, body){
  const h = Object.assign(body !== undefined ? {'Content-Type': 'application/json'} : {}, typeof apiHeaders === 'function' ? apiHeaders() : {});
  const r = await fetch(url, {method, headers: h, cache: 'no-store', body: body !== undefined ? JSON.stringify(body) : undefined});
  let j = null; try { j = await r.json(); } catch(e){ /* not json */ }
  if(!r.ok) throw Object.assign(new Error((j && j.message) || ('the server answered ' + r.status)), {status: r.status});
  return j || {};
}

/* ---- the background import ---- */
async function rtamRun(why){
  if(RTAM.running || !rtamMay()) return null;
  if(typeof MA !== 'undefined' && MA.busy) return null;                         // somebody is uploading by hand: next time
  if(typeof maImportRtaFiles !== 'function') return null;
  RTAM.running = true;
  try {
    let claim;
    try { claim = await rtamApi('POST', '/api/rta-mail/claim', {tab: RTAM.tab}); }
    catch(e){ if(e.status === 403 || e.status === 401) RTAM.denied = true; return null; }
    const items = claim.items || [];
    if(!items.length) return {items: 0};
    const opts = claim.options || {};
    /* the files, as File objects named as they were attached */
    const files = [], byFile = new Map(), results = [];
    for(const it of items){
      try {
        const r = await fetch('/api/rta-mail/file/' + encodeURIComponent(it.id), {headers: typeof apiHeaders === 'function' ? apiHeaders() : {}, cache: 'no-store'});
        if(!r.ok) throw new Error('the file could not be fetched (' + r.status + ')');
        const f = new File([await r.arrayBuffer()], it.name || 'registrar-file');
        files.push(f); byFile.set(f, it);
      } catch(e){ results.push({id: it.id, status: 'failed', summary: (e && e.message) || String(e)}); }
    }
    if(files.length){
      const before = new Set((DB.clients || []).map(c=>c.id));
      let out = null, crash = '';
      try {
        /* a zip is opened inside: its files are told apart by their names, so the result of each goes back to the mail's attachment */
        out = await rtamImport(files, opts);
      } catch(e){ crash = (e && e.message) || String(e); }
      const fresh = (DB.clients || []).filter(c=>!before.has(c.id) && c.registrarReview);
      for(const f of files){
        const it = byFile.get(f);
        if(crash){ results.push({id: it.id, status: 'failed', summary: 'the import stopped: ' + crash}); continue; }
        const mine = out.results.filter(r=>rtamFrom(r, f, out.inner));
        results.push(rtamSummary(it, mine, fresh));
      }
    }
    await rtamApi('POST', '/api/rta-mail/done', {results});
    RTAM.lastRun = {at: new Date().toISOString(), why: why || 'scheduled', files: items.length,
      failed: results.filter(r=>r.status === 'failed').length};
    if(RTAM.open) rtamLoad(true);
    return {items: items.length, results};
  } finally { RTAM.running = false; }
}
/* Zips opened here (not inside the import) so each file inside is known to come from which attachment. */
async function rtamImport(files, opts){
  const flat = [], inner = new Map(), early = [];
  for(const f of files){
    if(!/\.zip$/i.test(f.name)){ flat.push(f); inner.set(f, f); continue; }
    try {
      const got = await maUnzip(f, opts.password || '');
      if(!got.length) early.push({job: {file: f, kind: 'aum', platform: {name: '—', product: ''}}, error: 'the .zip is empty'});
      got.forEach(x=>{ flat.push(x); inner.set(x, f); });
    } catch(e){
      const m = (e && e.message) || String(e);
      early.push({job: {file: f, kind: 'aum', platform: {name: '—', product: ''}},
        error: /locked with a password/.test(m) ? 'this .zip is locked: enter the registrar file password on the Registrar mail card' : m});
    }
  }
  const out = flat.length ? await maImportRtaFiles(flat, {quiet: true, password: opts.password || '',
    opts: {create: opts.createClients !== false, overwrite: !!opts.overwrite, rm: opts.rm || '', via: 'Registrar mail'}}) : {results: [], batchId: ''};
  early.forEach(x=>out.results.push(x));
  out.inner = inner;
  return out;
}
/* Which attachment a result came from: its file, or the files a merged upload was made of. */
function rtamFrom(r, attachment, inner){
  const f = r && r.job && r.job.file;
  if(!f) return false;
  if(f === attachment || inner.get(f) === attachment) return true;
  const names = String(f.name || '').split(' + ');
  return Array.from(inner.entries()).some(([x, src])=>src === attachment && names.includes(x.name));
}
function rtamSummary(it, mine, fresh){
  const ok = mine.filter(r=>r.ok), det = mine.filter(r=>r.details), skip = mine.filter(r=>r.skipped), ref = mine.filter(r=>r.refused);
  const bad = mine.filter(r=>r.error && !r.skipped && !r.refused);
  const parts = [];
  ok.forEach(r=>parts.push((r.job.platform && r.job.platform.name || '') + ' ' + (r.job.kind === 'sip' ? 'SIPs' : 'AUM') + ': '
    + ((r.created && r.created.rowsCount) || 0) + ' rows filed'));
  det.forEach(r=>parts.push((r.job.platform && r.job.platform.name || '') + ' client details: ' + (r.rowsCount || 0) + ' rows read'
    + (r.clients && r.clients.updated ? ', ' + r.clients.updated + ' client records updated' : '')));
  skip.forEach(r=>parts.push('already in BOSS, nothing changed' + (r.error ? ' (' + r.error + ')' : '')));
  ref.forEach(r=>parts.push('not added: ' + (r.error || 'a summary or brokerage report')));
  bad.forEach(r=>parts.push('failed: ' + r.error));
  const created = [].concat(...mine.map(r=>(r.clients && r.clients.created) || []));
  if(created.length) parts.push(created.length + ' new client' + (created.length === 1 ? '' : 's') + ' added for review');
  const updated = mine.reduce((n, r)=>n + ((r.clients && r.clients.updated) || 0), 0);
  if(updated && !det.length) parts.push(updated + ' client records updated');
  const newIds = fresh.filter(c=>created.includes(c.cmsName)).map(c=>c.id);
  const status = !mine.length ? 'failed' : (ok.length || det.length) ? (bad.length ? 'failed' : 'done') : skip.length && !bad.length ? 'unchanged'
    : ref.length && !bad.length ? 'done' : 'failed';
  return {id: it.id, status, summary: parts.join(' · ') || 'nothing in it was read', newClients: newIds};
}

/* ---- every couple of minutes, in one tab of the browser ---- */
function rtamStart(){
  if(RTAM.timer || typeof window === 'undefined') return;
  const tick = ()=>{
    if(RTAM.denied || !rtamMay()) return;
    const go = ()=>rtamRun('scheduled').catch(e=>{ RTAM.err = (e && e.message) || String(e); });
    if(navigator.locks && typeof navigator.locks.request === 'function')
      navigator.locks.request('boss-rta-mail', {ifAvailable: true}, (lock)=>lock ? go() : null);
    else go();
  };
  RTAM.timer = setInterval(tick, RTAM_EVERY_MS);
  RTAM.first = setTimeout(tick, 20000);                                          // shortly after the page has its data
}
if(typeof window !== 'undefined') rtamStart();

/* ---- the card ---- */
async function rtamLoad(quiet){
  if(RTAM.loading) return;
  RTAM.loading = true;
  try { RTAM.state = await rtamApi('GET', '/api/rta-mail'); RTAM.err = ''; }
  catch(e){ RTAM.err = (e && e.message) || String(e); }
  finally { RTAM.loading = false; }
  if(!quiet || RTAM.open) rtamPaint();
}
function rtamPaint(){
  const el = document.getElementById('rtamCard');
  if(el) el.outerHTML = rtamCardHtml();
}
function rtamReviewList(){
  return (DB.clients || []).filter(c=>c && !c.deletedAt && c.registrarReview && !c.registrarReview.doneAt);
}
function rtamCardHtml(){
  if(!rtamMay()) return '';
  if(!RTAM.state && !RTAM.loading && !RTAM.err) setTimeout(()=>rtamLoad(), 0);
  const S = RTAM.state, c = (S && S.config) || {}, review = rtamReviewList();
  const when = (x)=>x ? new Date(x).toLocaleString('en-IN', {day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'}) : '';
  const label = {waiting: '⏳ waiting', claimed: '⚙ importing', done: '✓ imported', unchanged: '= already in BOSS', duplicate: '⧉ duplicate', failed: '✕ failed', nofile: '— no file'};
  const lc = S && S.lastCheck;
  const head = !S ? (RTAM.err ? '<span style="color:var(--red)">' + esc(RTAM.err) + '</span>' : 'Loading…')
    : !c.enabled ? 'Off — files are uploaded by hand below.'
    : !S.connection.ok ? '<span style="color:var(--red)">' + esc(S.connection.why) + '</span>'
    : 'On — ' + esc(c.mailboxUsed) + ' is read every ' + c.everyMin + ' min' + (lc ? '; last read ' + when(lc.at) + (lc.ok ? '' : ' — <span style="color:var(--red)">' + esc(lc.why) + '</span>') : '');
  const counts = (S && S.counts) || {};
  const items = ((S && S.items) || []).slice(0, 40);
  return `<div class="card" id="rtamCard">
    <div class="between"><div class="section-title" style="margin:0">📬 Registrar mail — CAMS &amp; KFintech files in by themselves</div>
      <div class="row" style="gap:6px">${review.length ? `<span class="pill" style="background:#fff4e5;color:#8a4b00">${review.length} new client${review.length === 1 ? '' : 's'} to review</span>` : ''}
        <button class="btn sm ghost" onclick="RTAM.open=!RTAM.open; if(RTAM.open) rtamLoad(); else rtamPaint()">${RTAM.open ? 'Close' : 'Open'}</button></div></div>
    <div class="small-note" style="margin:4px 0 0">${head}${counts.waiting ? ' · ' + counts.waiting + ' file' + (counts.waiting === 1 ? '' : 's') + ' waiting to import' : ''}</div>
    ${RTAM.open && S ? `
    <div class="small-note" style="margin:10px 0 0">The mails CAMS and KFintech send to Gmail are forwarded to the Outlook mailbox (a Gmail filter: Gmail › Settings › Forwarding — add the Outlook address and confirm it;
      then Filters › Create filter, From <i>camsonline.com OR kfintech.com</i>, “Forward it to” that address). BOSS reads that mailbox through Setup › Connections › Microsoft 365 — the app there needs the
      <b>Mail.Read</b> application permission with admin consent. Each file is imported the next time an admin has BOSS open, exactly as if dropped below, with the choices here. The same file mailed twice is imported once.</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px 16px;margin-top:10px;align-items:end">
      <label class="row" style="gap:6px"><input type="checkbox" id="rtamOn" ${c.enabled ? 'checked' : ''}> Read the mailbox and import by itself</label>
      <div class="field"><label>Outlook mailbox</label><input id="rtamBox" value="${esc(c.mailbox || '')}" placeholder="the Microsoft 365 user, if blank"></div>
      <div class="field"><label>Folder</label><input id="rtamFolder" value="${esc(c.folder || 'inbox')}"></div>
      <div class="field"><label>Read every (minutes)</label><input id="rtamEvery" type="number" min="5" max="240" value="${esc(String(c.everyMin || 10))}"></div>
      <div class="field"><label>Registrar senders</label><input id="rtamSenders" value="${esc((c.senders || []).join(', '))}"></div>
      <div class="field"><label>…or words in the subject</label><input id="rtamWords" value="${esc((c.words || []).join(', '))}"></div>
      <div class="field"><label>Registrar file (zip) password</label><input id="rtamPw" type="password" autocomplete="new-password" placeholder="${c.hasPassword ? 'kept — type to change' : 'the mailback password'}"></div>
      <div class="field"><label>RM for clients without one</label><select id="rtamRm">${typeof maRmOptionsHtml === 'function' ? maRmOptionsHtml(c.rm || '', 'None — use the RM named in the file') : ''}</select></div>
      <label class="row" style="gap:6px"><input type="checkbox" id="rtamCreate" ${c.createClients !== false ? 'checked' : ''}> Add clients not in BOSS (listed for review)</label>
      <label class="row" style="gap:6px"><input type="checkbox" id="rtamOver" ${c.overwrite ? 'checked' : ''}> Overwrite client details already filled in</label>
    </div>
    <div class="row" style="gap:8px;margin-top:10px">
      <button class="btn sm" onclick="rtamSave()">Save</button>
      <button class="btn sm ghost" onclick="rtamTest()">Test the mailbox</button>
      <button class="btn sm ghost" onclick="rtamNow()">Read now and import</button>
      <span class="small-note" id="rtamMsg" style="margin:0">${esc(RTAM.msg || '')}</span>
    </div>
    ${review.length ? `<div class="section-title" style="margin:14px 0 4px">New clients from registrar files — to review</div>
      <table class="table"><thead><tr><th>Client</th><th>PAN</th><th>From</th><th>Added</th><th></th></tr></thead><tbody>
      ${review.slice(0, 100).map(x=>`<tr><td><a href="#" onclick="event.preventDefault(); if(typeof viewClientDetail==='function') viewClientDetail('${esc(x.id)}')">${esc(x.cmsName || '')}</a></td>
        <td>${esc(x.pan || '')}</td><td>${esc((x.registrarReview.platform || '') + ' · ' + (x.registrarReview.file || ''))}</td><td>${when(x.registrarReview.at)}</td>
        <td><button class="btn sm ghost" onclick="rtamReviewed('${esc(x.id)}')">Reviewed</button></td></tr>`).join('')}</tbody></table>
      <button class="btn sm ghost" style="margin-top:6px" onclick="rtamReviewed('*')">Mark all reviewed</button>` : ''}
    <div class="section-title" style="margin:14px 0 4px">Files from the mailbox</div>
    ${items.length ? `<table class="table"><thead><tr><th>Received</th><th>Mail</th><th>File</th><th>Status</th><th>What happened</th><th></th></tr></thead><tbody>
      ${items.map(it=>`<tr><td>${when(it.receivedAt)}</td><td>${esc(it.subject || '')}<div class="small-note" style="margin:0">${esc(it.from || '')}</div></td>
        <td>${esc(it.name || '—')}${it.via === 'link' ? '<div class="small-note" style="margin:0">from the mail\'s download link</div>' : ''}</td><td>${label[it.status] || esc(it.status)}</td><td class="small-note" style="margin:0">${esc(it.summary || '')}</td>
        <td>${it.status === 'failed' ? `<button class="btn sm ghost" onclick="rtamRetry('${esc(it.id)}')">Try again</button>`
          : it.status === 'nofile' && Date.now() - Date.parse(it.receivedAt) < 8 * 864e5 ? `<button class="btn sm ghost" onclick="rtamRetry('${esc(it.id)}')">Try the link again</button>` : ''}</td></tr>`).join('')}</tbody></table>`
      : '<div class="small-note">No registrar mail read yet.</div>'}` : ''}
  </div>`;
}
async function rtamSave(){
  const v = (id)=>{ const e = document.getElementById(id); return e ? e.value : undefined; };
  const ck = (id)=>{ const e = document.getElementById(id); return !!(e && e.checked); };
  const body = {enabled: ck('rtamOn'), mailbox: v('rtamBox'), folder: v('rtamFolder'), everyMin: Number(v('rtamEvery')),
    senders: v('rtamSenders'), words: v('rtamWords'), rm: v('rtamRm') || '', createClients: ck('rtamCreate'), overwrite: ck('rtamOver')};
  const pw = v('rtamPw'); if(pw) body.password = pw;
  try { RTAM.state = await rtamApi('PUT', '/api/rta-mail/config', body); RTAM.msg = 'Saved.'; }
  catch(e){ RTAM.msg = (e && e.message) || String(e); }
  rtamPaint();
}
async function rtamTest(){
  RTAM.msg = 'Asking Microsoft…'; rtamPaint();
  try { const r = await rtamApi('POST', '/api/rta-mail/test'); RTAM.msg = r.message || (r.ok ? 'BOSS can read the mailbox.' : 'The mailbox could not be read.'); }
  catch(e){ RTAM.msg = (e && e.message) || String(e); }
  rtamPaint();
}
async function rtamNow(){
  RTAM.msg = 'Reading the mailbox…'; rtamPaint();
  try {
    const r = await rtamApi('POST', '/api/rta-mail/check');
    RTAM.state = r;
    const k = r.check || {};
    RTAM.msg = !k.ok ? (k.why || 'The mailbox could not be read.')
      : (k.mails ? k.mails + ' registrar mail' + (k.mails === 1 ? '' : 's') + ', ' + k.files + ' new file' + (k.files === 1 ? '' : 's') + (k.duplicates ? ', ' + k.duplicates + ' duplicate' + (k.duplicates === 1 ? '' : 's') : '') : 'No new registrar mail.');
    rtamPaint();
    const run = await rtamRun('asked');
    if(run && run.items) RTAM.msg += ' Imported ' + run.items + ' file' + (run.items === 1 ? '' : 's') + '.';
    await rtamLoad(true);
  } catch(e){ RTAM.msg = (e && e.message) || String(e); }
  rtamPaint();
}
async function rtamRetry(id){
  try { RTAM.state = await rtamApi('POST', '/api/rta-mail/retry/' + encodeURIComponent(id)); await rtamRun('asked'); await rtamLoad(true); }
  catch(e){ RTAM.msg = (e && e.message) || String(e); }
  rtamPaint();
}
async function rtamReviewed(id){
  const now = new Date().toISOString();
  const list = rtamReviewList().filter(c=>id === '*' || c.id === id);
  if(!list.length) return;
  list.forEach(c=>{ c.registrarReview = Object.assign({}, c.registrarReview, {doneAt: now, doneBy: currentUser}); });
  await save('clients');
  rtamPaint();
}
