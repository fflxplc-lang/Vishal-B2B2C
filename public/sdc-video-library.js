/* SKILL DEVELOPMENT CENTER — VIDEO LIBRARY (Setup › Skill Development Center ›
   Video Library), taken from the FreedomLifex build on 01-12-2026.

   Training videos for the courses' lessons. The server checks the person
   may manage courses and hands back an upload address; the file goes from
   this browser to the server's own disk (lms-videos.js — there is no S3 on
   this server), outside the data folder so deploy backups do not copy it.
   A lesson then chooses the video in Setup › Skill Development Center ›
   Courses (Edit › Curriculum), and who may watch it is that course's own
   access rule. */
const LMS_TYPES = ['video/mp4','video/webm','video/quicktime','video/x-m4v'];
function lmsHeaders(){ return {'Content-Type':'application/json','X-API-Key': window.CRM_API_KEY || '',
  'X-Client-Id': (typeof CRM_TAB_ID !== 'undefined' ? CRM_TAB_ID : '')}; }
async function lmsCall(method, url, body){
  const r = await fetch(url, {method, credentials:'same-origin', headers: lmsHeaders(), body: body ? JSON.stringify(body) : undefined});
  let j = {}; try { j = await r.json(); } catch(e){}
  if(!r.ok || j.ok === false) throw new Error(j.message || j.error || ('Request failed ('+r.status+')'));
  return j;
}
function lmsFmtBytes(n){ if(!n) return '—'; const u=['B','KB','MB','GB']; let i=0; while(n>=1024&&i<3){n/=1024;i++;} return (i?n.toFixed(1):n)+' '+u[i]; }
function lmsFmtDur(s){ if(!s) return ''; const m=Math.floor(s/60), x=s%60; return m+':'+String(x).padStart(2,'0'); }
function lmsSetupStatus(msg, bad){
  const el = document.getElementById('lmsUpStatus');
  if(el){ el.textContent = msg || ''; el.style.color = bad ? 'var(--danger,#b42318)' : 'var(--muted)'; }
}
function lmsSetupPick(input){
  const f = input.files && input.files[0];
  const name = document.getElementById('lmsUpName');
  if(!f){ if(name) name.textContent = 'No file chosen'; return; }
  if(LMS_TYPES.indexOf(f.type) < 0){ input.value=''; lmsSetupStatus('Choose an MP4, WebM, MOV or M4V video.', true); if(name) name.textContent='No file chosen'; return; }
  if(f.size > 5*1024*1024*1024){ input.value=''; lmsSetupStatus('A video can be at most 5 GB.', true); return; }
  if(name) name.textContent = f.name + ' · ' + lmsFmtBytes(f.size);
  const t = document.getElementById('lmsUpTitle');
  if(t && !t.value) t.value = f.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ');
  lmsSetupStatus('');
}
function lmsDuration(file){
  return new Promise(res=>{
    const v = document.createElement('video'); v.preload='metadata';
    const url = URL.createObjectURL(file);
    const done = d=>{ URL.revokeObjectURL(url); res(d); };
    v.onloadedmetadata = ()=>done(isFinite(v.duration)?Math.round(v.duration):null);
    v.onerror = ()=>done(null); setTimeout(()=>done(null), 8000); v.src = url;
  });
}
async function lmsSetupUpload(){
  if(window._lmsUploading) return;
  const input = document.getElementById('lmsUpFile');
  const f = input && input.files && input.files[0];
  const title = (document.getElementById('lmsUpTitle').value||'').trim();
  if(!f) return lmsSetupStatus('Choose a video file first.', true);
  if(!title) return lmsSetupStatus('Give the video a title.', true);
  const btn = document.getElementById('lmsUpBtn'), bar = document.getElementById('lmsUpBar'), fill = document.getElementById('lmsUpFill');
  window._lmsUploading = true; if(btn){ btn.disabled = true; btn.textContent = 'Uploading…'; }
  if(bar) bar.style.display = 'block'; if(fill) fill.style.width = '0%';
  try{
    const durationSec = await lmsDuration(f);
    /* A frame of the video as its thumbnail, for the lesson cards and playlist. */
    let posterId = '';
    try {
      if(typeof sdcProbeVideo === 'function' && typeof sdcUploadMedia === 'function'){
        const probe = await sdcProbeVideo(f);
        if(probe && probe.poster) posterId = (await sdcUploadMedia(probe.poster, 'image', f.name + '.jpg')).id || '';
      }
    } catch(e){ posterId = ''; }
    const up = await lmsCall('POST', '/api/lms/videos/upload', {
      title, description: document.getElementById('lmsUpDesc').value, category: document.getElementById('lmsUpCat').value,
      audience: document.getElementById('lmsUpAud').value, mime: f.type, size: f.size, name: f.name });
    await new Promise((resolve, reject)=>{
      const x = new XMLHttpRequest();
      x.open(up.method || 'PUT', up.uploadUrl);
      Object.entries(up.headers || {}).forEach(([k,v])=>x.setRequestHeader(k, v));
      if(!up.direct) x.setRequestHeader('X-API-Key', window.CRM_API_KEY || '');
      x.upload.onprogress = e=>{ if(e.lengthComputable){ const pc = Math.round(e.loaded/e.total*100); if(fill) fill.style.width = pc+'%'; lmsSetupStatus('Uploading '+pc+'% of '+lmsFmtBytes(f.size)+' — keep this page open.'); } };
      x.onload = ()=> (x.status>=200 && x.status<300) ? resolve() : reject(new Error('Upload failed ('+x.status+')'));
      x.onerror = ()=>reject(new Error('Upload failed — check the connection and try again.'));
      x.send(f);
    });
    lmsSetupStatus('Finishing…');
    await lmsCall('POST', '/api/lms/videos/'+encodeURIComponent(up.id)+'/complete', {durationSec, posterId});
    ['lmsUpFile','lmsUpTitle','lmsUpDesc'].forEach(id=>{ const el=document.getElementById(id); if(el) el.value=''; });
    const nm = document.getElementById('lmsUpName'); if(nm) nm.textContent = 'No file chosen';
    lmsSetupStatus('“'+title+'” is uploaded — choose it for a lesson in Setup › Skill Development Center › Courses.');
  }catch(e){ lmsSetupStatus(e.message, true); }
  finally{
    window._lmsUploading = false;
    if(btn){ btn.disabled = false; btn.textContent = '⬆ Upload Video'; }
    if(bar) setTimeout(()=>{ bar.style.display='none'; }, 1200);
    lmsSetupLoad();
  }
}
/* A YouTube link (02-12-2026): the 11-character video id from any of YouTube's address forms. */
const LMS_YT_RE = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/;
function lmsYtTyped(v){
  const ok = LMS_YT_RE.test(String(v || ''));
  if(String(v || '').trim() && !ok) lmsSetupStatus('That does not look like a YouTube video link yet.', true);
  else lmsSetupStatus(ok ? 'YouTube link recognised — give it a title, then press Add YouTube Link.' : '');
}
async function lmsAddYoutube(){
  const url = (document.getElementById('lmsUpYt').value || '').trim();
  const title = (document.getElementById('lmsUpTitle').value || '').trim();
  if(!LMS_YT_RE.test(url)) return lmsSetupStatus('Paste the YouTube video link first — https://www.youtube.com/watch?v=… or https://youtu.be/…', true);
  if(!title) return lmsSetupStatus('Give the video a title.', true);
  const btn = document.getElementById('lmsYtBtn'); if(btn) btn.disabled = true;
  try {
    await lmsCall('POST', '/api/lms/videos/link', {url, title, description: document.getElementById('lmsUpDesc').value,
      category: document.getElementById('lmsUpCat').value, audience: document.getElementById('lmsUpAud').value});
    ['lmsUpYt', 'lmsUpTitle', 'lmsUpDesc'].forEach(id=>{ const el = document.getElementById(id); if(el) el.value = ''; });
    lmsSetupStatus('“' + title + '” is added — choose it for a lesson in Setup › Skill Development Center › Courses.');
    if(window._sdcLib) window._sdcLib.at = 0;          // the lesson picker reads the library again
  } catch(e){ lmsSetupStatus(e.message, true); }
  finally { if(btn) btn.disabled = false; lmsSetupLoad(); }
}
async function lmsSetupDelete(id, title){
  if(!confirm('Delete “'+title+'”? Nobody will be able to watch it any more.')) return;
  try{ await lmsCall('DELETE', '/api/lms/videos/'+encodeURIComponent(id)); lmsSetupStatus('“'+title+'” deleted.'); }
  catch(e){ lmsSetupStatus(e.message, true); }
  lmsSetupLoad();
}
async function lmsSetupLoad(){
  const box = document.getElementById('lmsUpList');
  if(!box) return;
  try{
    const [cfg, l] = await Promise.all([lmsCall('GET','/api/lms/config'), lmsCall('GET','/api/lms/videos')]);
    const where = document.getElementById('lmsUpWhere');
    if(where) where.textContent = cfg.storage === 's3'
      ? 'Videos go straight from this browser to the private, encrypted S3 bucket. Only signed-in people can watch them, through links that expire.'
      : 'Videos are kept on this server, outside the data that is backed up at every deploy. Only signed-in people a course is given to can watch them.';
    const cats = Array.from(new Set(l.videos.map(v=>v.category).filter(Boolean))).sort();
    const dl = document.getElementById('lmsUpCats'); if(dl) dl.innerHTML = cats.map(c=>`<option value="${esc(c)}">`).join('');
    const aud = {all:'Everyone', staff:'Staff only'};
    box.innerHTML = !l.videos.length ? '<div class="small-note" style="margin:8px 0 0">No training videos yet.</div>' : `
      <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Video</th><th>Category</th><th>Who can watch</th>
        <th style="text-align:right">Size</th><th>Uploaded</th><th></th></tr></thead><tbody>
        ${l.videos.map(v=>`<tr>
          <td><b>${esc(v.title)}</b>${v.durationSec?` <span class="small-note">${lmsFmtDur(v.durationSec)}</span>`:''}
            ${v.status!=='ready'?' <span class="badge">Uploading</span>':''}
            ${(()=>{ /* where it is watched (02-12-2026): in the courses that use it, or under Videos in the Center */
              const inC = (DB.sdcCourses || []).filter(c=>c && !c.deletedAt && (c.modules || []).some(m=>(m.lessons || []).some(l=>l && l.lmsVideoId === v.id)));
              return `<div class="small-note lms-usage" style="margin:2px 0 0">${inC.length ? 'In ' + inC.map(c=>esc(c.title || 'a course') + (c.status === 'Published' ? '' : ' (draft)')).join(', ')
                : 'Not in a course — shown under <b>Videos</b> in the Skill Development Center'}</div>`; })()}</td>
          <td>${esc(v.category||'—')}</td><td>${esc(aud[v.audience]||'Everyone')}</td>
          <td style="text-align:right">${v.kind === 'youtube' ? `<a href="${esc(v.url)}" target="_blank" rel="noopener" class="badge info" title="On YouTube — nothing stored here">▶ YouTube</a>` : lmsFmtBytes(v.size)}</td>
          <td>${esc(String(v.createdAt||'').slice(0,10))}${v.uploadedBy?`<div class="small-note" style="margin:0">${esc(v.uploadedBy)}</div>`:''}</td>
          <td style="white-space:nowrap"><a href="javascript:void(0)" class="cell-link" onclick="navigate('settings','sdccourses')">Courses</a> ·
            <a href="javascript:void(0)" class="cell-link" style="color:var(--danger,#b42318)"
               onclick="lmsSetupDelete('${esc(v.id)}', ${esc(JSON.stringify(v.title))})">Delete</a></td>
        </tr>`).join('')}
      </tbody></table></div>`;
  }catch(e){ box.innerHTML = `<div class="small-note" style="margin:8px 0 0;color:var(--danger,#b42318)">${esc(e.message)}</div>`; }
}
function renderLmsVideoUpload(){
  setTimeout(lmsSetupLoad, 0);
  if(!(window.CRM_IS_ADMIN || (typeof sdcMayManage === "function" && sdcMayManage()))) return `
    <div class="section-title" style="margin-top:0">Skill Development Center · Video Library</div>
    <div class="small-note" style="margin:0 0 18px">Only an admin or a course manager can upload training videos. Everyone signed in can watch them on
      <a href="javascript:void(0)" class="cell-link" onclick="navigate('skills')">the Skill Development Center</a>.</div>`;
  return `
    <div class="section-title" style="margin-top:0">Skill Development Center · Video Library</div>
    <p style="color:var(--muted);font-size:13px;margin-top:0">The Skill Development Center's video library — MP4, WebM, MOV or M4V,
      up to 5 GB each. Upload a video here, then choose it for a lesson in
      <a href="javascript:void(0)" class="cell-link" onclick="navigate('settings','sdccourses')">Setup › Skill Development Center › Courses</a> (Edit › Curriculum).
      Who may watch it is the course's own access rule.
      <span id="lmsUpWhere"></span></p>
    <div class="card" id="lmsUpCard">
      <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
        <input type="file" id="lmsUpFile" accept="${LMS_TYPES.join(',')}" style="display:none" onchange="lmsSetupPick(this)">
        <button class="btn" onclick="document.getElementById('lmsUpFile').click()">🎬 Choose a Video</button>
        <span class="small-note" id="lmsUpName" style="margin:0">No file chosen</span>
      </div>
      <!-- 02-12-2026: a video already on YouTube is added by its link — nothing is uploaded; lessons embed it. -->
      <div class="field" style="margin:0 0 10px"><label>…or add a YouTube link</label>
        <input id="lmsUpYt" type="url" maxlength="300" placeholder="https://www.youtube.com/watch?v=…  or  https://youtu.be/…" oninput="lmsYtTyped(this.value)"></div>
      <div class="form-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px">
        <div class="field" style="margin:0"><label>Title *</label><input id="lmsUpTitle" maxlength="200" placeholder="e.g. How SIPs work"></div>
        <div class="field" style="margin:0"><label>Category</label><input id="lmsUpCat" list="lmsUpCats" maxlength="100" placeholder="e.g. Mutual funds basics"><datalist id="lmsUpCats"></datalist></div>
        <div class="field" style="margin:0"><label>Who can watch</label>
          <select id="lmsUpAud"><option value="all">Everyone signed in</option><option value="staff">Staff only</option></select></div>
      </div>
      <div class="field" style="margin:10px 0 0"><label>Description</label><textarea id="lmsUpDesc" rows="2" maxlength="2000" placeholder="What the video covers"></textarea></div>
      <div id="lmsUpBar" class="progress-track" style="display:none;height:8px;margin-top:12px"><div id="lmsUpFill" class="progress-fill" style="width:0%"></div></div>
      <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px">
        <button class="btn primary" id="lmsUpBtn" onclick="lmsSetupUpload()">⬆ Upload Video</button>
        <button class="btn primary" id="lmsYtBtn" onclick="lmsAddYoutube()">▶ Add YouTube Link</button>
        <span class="small-note" id="lmsUpStatus" style="margin:0"></span>
      </div>
    </div>
    <div id="lmsUpList"><div class="small-note" style="margin:8px 0 0">Loading the videos…</div></div>
    <div style="height:22px"></div>`;
}
