/* SKILL DEVELOPMENT CENTER — VIDEOS KEPT IN ONEDRIVE.

     1. not connected: the picker says what to set up, in Setup → Connections
     2. the course-video folder named on the Microsoft 365 connection is
        browsed: its sub-folders and its videos only (a PDF is not offered);
        a folder outside it is refused
     3. "☁ Pick from OneDrive" in the builder attaches the video to a lesson —
        nothing is uploaded — and its length is read from the stream
     4. the published course plays it in the page's own player, streamed from
        OneDrive with byte ranges; whoever may see the course may play it,
        anybody else may not; the OneDrive download address never reaches a
        browser
     5. a download address that has expired is fetched again
     6. as OneDrive for Business answers: no download address when fields are
        named ($select), and a file with none is reached through /content
     7. a 480p OneDrive video gets a 360p copy made here for quality choice
   A mock Microsoft sign-in, Graph and file host on PORT+323; a two-second
   WEBM recorded in the browser stands in for the video. */
const http = require('http');
const {suite, PORT} = require('../lib/harness');

const MS_PORT = PORT + 323;
const DL = 'http://127.0.0.1:' + MS_PORT + '/dl/';
let video = Buffer.alloc(0), expireOnce = false;
const graphCalls = [];
const items = {
  ROOT1: {id: 'ROOT1', name: 'Course Videos', folder: {childCount: 3}, parentReference: {path: '/drive/root:/BOSS', id: 'BOSS1'}},
  SUB1: {id: 'SUB1', name: 'Module 1', folder: {childCount: 1}, parentReference: {path: '/drive/root:/BOSS/Course Videos', id: 'ROOT1'}},
  VID1: {id: 'VID1', name: 'zz-intro-clip.webm', size: 0, file: {mimeType: 'video/webm'}, lastModifiedDateTime: '2026-11-20T10:00:00Z', parentReference: {path: '/drive/root:/BOSS/Course Videos', id: 'ROOT1'}},
  DOC1: {id: 'DOC1', name: 'zz-notes.pdf', size: 1200, file: {mimeType: 'application/pdf'}, parentReference: {path: '/drive/root:/BOSS/Course Videos', id: 'ROOT1'}},
  VID2: {id: 'VID2', name: 'zz-lesson-two.mp4', size: 5000, file: {mimeType: 'video/mp4'}, parentReference: {path: '/drive/root:/BOSS/Course Videos/Module 1', id: 'SUB1'}},
  VHEV: {id: 'VHEV', name: 'zz-phone-recording.mp4', size: 0, file: {mimeType: 'video/mp4'}, parentReference: {path: '/drive/root:/BOSS/Course Videos/Module 1', id: 'SUB1'}},
  OUT1: {id: 'OUT1', name: 'Private', folder: {childCount: 1}, parentReference: {path: '/drive/root:', id: 'TOP'}},
  VOUT: {id: 'VOUT', name: 'zz-private.mp4', size: 100, file: {mimeType: 'video/mp4'}, parentReference: {path: '/drive/root:/Private', id: 'OUT1'}},
};
const children = {ROOT1: ['SUB1', 'VID1', 'DOC1'], SUB1: ['VID2', 'VHEV'], OUT1: ['VOUT']};
// An HEVC (H.265) MP4's opening bytes, as a phone writes them.
const hevc = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom', 'latin1'), Buffer.alloc(12), Buffer.from('....moov....trak....hvc1....', 'latin1'), Buffer.alloc(200)]);
items.VHEV.size = hevc.length;
// A real 480p H.264 video (a synthetic test pattern), for the smaller copies made from a OneDrive file.
let hd = Buffer.alloc(0);
try { const f = require('path').join(require('os').tmpdir(), 'boss-od-hd-' + process.pid + '.mp4');
  require('child_process').execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=854x480:rate=25', '-t', '3',
    '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', f], {timeout: 60000});
  hd = require('fs').readFileSync(f); require('fs').unlinkSync(f); } catch(e) { hd = Buffer.alloc(0); }
items.VHD = {id: 'VHD', name: 'zz-hd-lesson.mp4', size: hd.length, eTag: '"zz-1"', file: {mimeType: 'video/mp4'}, parentReference: {path: '/drive/root:/BOSS/Course Videos/Module 1', id: 'SUB1'}};
const ms = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const json = (s, j) => { res.statusCode = s; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(j)); };
  if(req.method === 'POST' && /\/oauth2\/v2\.0\/token$/.test(u.pathname)){
    let b = ''; req.on('data', d => b += d); req.on('end', () => { const p = new URLSearchParams(b);
      if(p.get('client_secret') !== 'zz-secret') return json(401, {error: 'invalid_client', error_description: 'bad secret'});
      json(200, {access_token: 'zz-token', expires_in: 3600}); });
    return;
  }
  /* OneDrive's download address hands on to where the file is (a redirect), as the real one can. */
  if(u.pathname.startsWith('/dl/')){ res.statusCode = 302; res.setHeader('Location', '/blob/' + u.pathname.slice(4)); return res.end(); }
  if(u.pathname === '/blob/VHEV'){ res.statusCode = 206; res.setHeader('Content-Type', 'video/mp4'); res.setHeader('Content-Range', 'bytes 0-' + (hevc.length - 1) + '/' + hevc.length); return res.end(hevc); }
  if(u.pathname === '/blob/VHD'){
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    res.setHeader('Content-Type', 'video/mp4'); res.setHeader('Accept-Ranges', 'bytes');
    if(range){ const a = Number(range[1]), z = range[2] ? Math.min(Number(range[2]), hd.length - 1) : hd.length - 1;
      res.statusCode = 206; res.setHeader('Content-Range', 'bytes ' + a + '-' + z + '/' + hd.length); res.setHeader('Content-Length', z - a + 1); return res.end(hd.subarray(a, z + 1)); }
    res.setHeader('Content-Length', hd.length); return res.end(hd);
  }
  if(u.pathname.startsWith('/blob/')){
    const id = u.pathname.slice(6);
    if(id !== 'VID1'){ res.statusCode = 404; return res.end(); }
    if(expireOnce){ expireOnce = false; res.statusCode = 403; return res.end('expired'); }
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    res.setHeader('Content-Type', 'video/webm'); res.setHeader('Accept-Ranges', 'bytes');
    if(range){ const a = Number(range[1]), z = range[2] ? Math.min(Number(range[2]), video.length - 1) : video.length - 1;
      res.statusCode = 206; res.setHeader('Content-Range', 'bytes ' + a + '-' + z + '/' + video.length); res.setHeader('Content-Length', z - a + 1); return res.end(video.subarray(a, z + 1)); }
    res.setHeader('Content-Length', video.length); return res.end(video);
  }
  if(req.headers.authorization !== 'Bearer zz-token') return json(401, {error: {message: 'no token'}});
  graphCalls.push(u.pathname);
  const base = '/v1.0/users/' + encodeURIComponent('learning@zz.test') + '/drive';
  if(u.pathname === base + '/root:/BOSS/Course%20Videos:') return json(200, items.ROOT1);
  let m = u.pathname.match(new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/items/([^/]+)(/children|/content)?$'));
  if(!m || !items[m[1]]) return json(404, {error: {message: 'itemNotFound'}});
  if(m[2] === '/children') return json(200, {value: (children[m[1]] || []).map(id => items[id])});
  /* /content answers with a redirect to the download address. */
  if(m[2] === '/content'){ res.statusCode = 302; res.setHeader('Location', DL + m[1]); return res.end(); }
  const it = Object.assign({}, items[m[1]]);
  /* As OneDrive for Business does: an answer that names its fields ($select) carries no download address,
     and some files (the phone recording here) carry none at all — only /content gives it. */
  if(it.file && !u.searchParams.has('$select') && it.id !== 'VHEV') it['@microsoft.graph.downloadUrl'] = DL + it.id;
  return json(200, it);
});

function req(method, path, opts){
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const headers = Object.assign({Host: 'localhost:' + PORT}, opts.headers || {});
    let body = null;
    if(opts.json !== undefined){ body = JSON.stringify(opts.json); headers['Content-Type'] = 'application/json'; }
    if(opts.form){ body = new URLSearchParams(opts.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    if(opts.cookie) headers.Cookie = opts.cookie;
    if(body !== null) headers['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({host: '127.0.0.1', port: PORT, method, path, headers}, res => {
      const chunks = []; res.on('data', d => chunks.push(d));
      res.on('end', () => { const buf = Buffer.concat(chunks), data = buf.toString();
        const set = [].concat(res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('finowise_session='));
        let json = null; try { json = JSON.parse(data); } catch(e) {}
        resolve({status: res.statusCode, headers: res.headers, json, text: data, bytes: buf.length, cookie: set || opts.cookie || ''}); });
    });
    r.on('error', reject); if(body !== null) r.write(body); r.end();
  });
}
async function signInAs(admin, member){
  const a = await req('POST', '/api/users/sync', {cookie: admin, json: {memberId: member.id, email: member.email}});
  if(!a.json || !a.json.ok) throw new Error('account for ' + member.id + ': ' + a.text);
  const s = await req('POST', '/login', {form: {email: member.email, password: a.json.password}});
  const pw = 'Zz!learner-' + member.id;
  const c = await req('POST', '/api/account/password', {cookie: s.cookie, json: {current: a.json.password, password: pw, confirm: pw}});
  return {cookie: c.cookie};
}

suite(async t => {
  await new Promise(r => ms.listen(MS_PORT, '127.0.0.1', r));
  t.expectConsole(/status of (403|409)/);
  try {
  await t.home();
  const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
  const ids = {};

  await t.step('not connected: the picker says what to set up', async () => {
    const r = await req('GET', '/api/sdc/onedrive/browse', {cookie: admin});
    if(r.status !== 409 || !/Setup → Connections → Microsoft 365/.test(r.json.message)) throw new Error(r.status + ' ' + r.text);
    return r.json.message;
  });
  await t.step('connected: the course-video folder lists its sub-folders and videos only; a folder outside it is refused', async () => {
    // A real two-second WEBM, recorded in the browser, is the file "in OneDrive".
    const b64 = await t.eval(async () => {
      const cv = document.createElement('canvas'); cv.width = 320; cv.height = 180; const g = cv.getContext('2d'); let f = 0;
      const timer = setInterval(() => { g.fillStyle = 'hsl(' + (f * 9 % 360) + ',70%,45%)'; g.fillRect(0, 0, 320, 180); f++; }, 40);
      const rec = new MediaRecorder(cv.captureStream(25), {mimeType: 'video/webm;codecs=vp8'}); const parts = []; rec.ondataavailable = e => parts.push(e.data);
      const stopped = new Promise(r => rec.onstop = r); rec.start(); await new Promise(r => setTimeout(r, 2200)); rec.stop(); await stopped; clearInterval(timer);
      const buf = new Uint8Array(await new Blob(parts, {type: 'video/webm'}).arrayBuffer()); let s = ''; for(let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(s);
    });
    video = Buffer.from(b64, 'base64'); items.VID1.size = video.length;
    const put = await req('PUT', '/api/connections/outlook', {cookie: admin, json: {enabled: true, config: {tenantId: 'zz-tenant', clientId: 'zz-client', userId: 'advisor@zz.test',
      oneDriveUser: 'learning@zz.test', oneDriveFolder: 'BOSS/Course Videos'}, secrets: {clientSecret: 'zz-secret'}}});
    if(put.status !== 200) throw new Error('connector ' + put.status + ' ' + put.text);
    const top = await req('GET', '/api/sdc/onedrive/browse', {cookie: admin});
    const names = (top.json.items || []).map(x => (x.folder ? '📁' : '🎬') + x.name);
    if(top.status !== 200 || names.join() !== '📁Module 1,🎬zz-intro-clip.webm') throw new Error(top.status + ' ' + JSON.stringify(top.json));
    const sub = await req('GET', '/api/sdc/onedrive/browse?item=SUB1', {cookie: admin});
    if(sub.json.items.map(x => x.name).join() !== 'zz-lesson-two.mp4,zz-phone-recording.mp4' || sub.json.parent !== 'ROOT1' || sub.json.here.crumbs.join() !== 'Module 1') throw new Error(JSON.stringify(sub.json));
    const out = await req('GET', '/api/sdc/onedrive/browse?item=OUT1', {cookie: admin});
    const outPlay = await req('GET', '/api/sdc/od/VOUT', {cookie: admin});
    if(out.status !== 403 || outPlay.status !== 403) throw new Error('outside ' + out.status + ' ' + outPlay.status);
    return names.join(', ') + '; PDF not offered; a folder and a file outside are refused';
  });
  await t.step('☁ Pick from OneDrive in the builder: attached, not uploaded, with its length read from the stream', async () => {
    const r = await t.eval(async () => {
      sdcHome(); sdcNewCourse();
      sdcDraftSet('title', 'ZZ OneDrive Course'); sdcDraftSet('description', 'ZZ A course whose video stays in OneDrive.');
      sdcStepTo(2);
      sdcLesSet(0, 0, 'title', '');
      sdcExpand(window._sdcDraft.modules[0].lessons[0].id);
      const button = [...document.querySelectorAll('.sdc-vup button')].some(b => /Pick from OneDrive/.test(b.textContent));
      sdcOdOpen(0, 0);
      for(let i = 0; i < 50 && !document.querySelector('.sdc-od-row button'); i++) await new Promise(r => setTimeout(r, 100));
      const rows = [...document.querySelectorAll('.sdc-od-row')].map(x => x.textContent.replace(/\s+/g, ' ').trim());
      [...document.querySelectorAll('.sdc-od-row button')].find(b => /Use this video/.test(b.textContent)).click();
      const l = window._sdcDraft.modules[0].lessons[0];
      for(let i = 0; i < 80 && !l.videoSeconds; i++) await new Promise(r => setTimeout(r, 100));
      return {button, rows, od: l.odItemId, name: l.videoName, seconds: l.videoSeconds, videoId: l.videoId || null, title: l.title,
        editor: (document.querySelector('.sdc-vup.has .who b') || {}).textContent || ''};
    });
    if(!r.button || r.od !== 'VID1' || r.videoId || !(r.seconds >= 2 && r.seconds <= 3) || r.title !== 'zz intro clip' || !/☁ zz-intro-clip\.webm/.test(r.editor)) throw new Error(JSON.stringify(r));
    return 'attached ' + r.name + ' (' + r.seconds + 's), nothing uploaded';
  });
  await t.step('published to one person: it plays in the page’s own player from OneDrive; others may not stream it; the OneDrive address never reaches a browser', async () => {
    const r = await t.eval(async () => {
      DB.team.push({id: 'ZO1', name: 'ZZ Learner One', email: 'zo1@zz.test', role: 'Relationship Manager', scope: 'own', status: 'Active', perms: {}},
                   {id: 'ZO2', name: 'ZZ Learner Two', email: 'zo2@zz.test', role: 'Relationship Manager', scope: 'own', status: 'Active', perms: {}});
      await save('team');
      sdcStepTo(3); sdcAccMode('selected'); sdcAccSearch('ZZ Learner One');
      document.querySelector('#sdcAccList input[value="ZO1"]').click();
      await sdcSaveCourse('Published');
      await new Promise(r => setTimeout(r, 900));
      const v = document.getElementById('sdcVideo');
      const meta = await new Promise(res => { if(v && v.readyState >= 1) return res(true); if(!v) return res(false); v.addEventListener('loadedmetadata', () => res(true), {once: true}); setTimeout(() => res(false), 8000); });
      return {src: v && v.getAttribute('src'), meta, duration: v ? v.duration : 0};
    });
    if(r.src !== '/api/sdc/od/VID1' || !r.meta) throw new Error(JSON.stringify(r));
    const o1 = await signInAs(admin, {id: 'ZO1', email: 'zo1@zz.test'}), o2 = await signInAs(admin, {id: 'ZO2', email: 'zo2@zz.test'});
    const part = await req('GET', '/api/sdc/od/VID1', {cookie: o1.cookie, headers: {Range: 'bytes=0-99'}});
    const whole = await req('GET', '/api/sdc/od/VID1', {cookie: o1.cookie});
    const no = await req('GET', '/api/sdc/od/VID1', {cookie: o2.cookie});
    const anon = await req('GET', '/api/sdc/od/VID1');
    const browseLearner = await req('GET', '/api/sdc/onedrive/browse', {cookie: o1.cookie});
    if(part.status !== 206 || part.bytes !== 100 || !/^bytes 0-99\//.test(part.headers['content-range'] || '') || whole.status !== 200 || whole.bytes !== video.length) throw new Error('stream ' + part.status + ' ' + part.bytes + ' ' + whole.status);
    if(no.status !== 403 || (anon.status !== 401 && anon.status !== 302) || browseLearner.status !== 403) throw new Error('access ' + no.status + ' ' + anon.status + ' ' + browseLearner.status);
    const leak = [part, whole, no].some(x => /\/dl\/|downloadUrl/.test(JSON.stringify(x.headers)));
    const lib = await req('GET', '/api/storage/sdcCourses', {cookie: o1.cookie});
    if(leak || /\/dl\/|downloadUrl/.test(lib.text)) throw new Error('the OneDrive download address reached a browser');
    return 'plays (' + Math.round(r.duration) + 's) from /api/sdc/od/VID1; learner 206 with a byte range, another employee 403; no OneDrive address sent';
  });
  await t.step('why a video does not play is said in words: HEVC is named, the recorded WEBM checks out', async () => {
    const bad = await req('GET', '/api/sdc/od/VHEV?check=1', {cookie: admin}), good = await req('GET', '/api/sdc/od/VID1?check=1', {cookie: admin});
    /* With ffmpeg on the server, BOSS makes an H.264 copy itself; without it, the manager is told to export one. */
    const said = bad.json.ok ? bad.json.warn : bad.json.problem;
    if(!/HEVC \(H\.265\)/.test(said || '') || !/H\.264/.test(said || '') || (bad.json.ok && !/copy/.test(said))) throw new Error(JSON.stringify(bad.json));
    if(!good.json.ok || !/WEBM/.test(good.json.container) || !good.json.ranges) throw new Error(JSON.stringify(good.json));
    return 'HEVC: “' + said.slice(0, 70) + '…”; WEBM fine, byte ranges through the redirect';
  });
  await t.step('a OneDrive download address that has expired is fetched again', async () => {
    const before = graphCalls.filter(p => /items\/VID1$/.test(p)).length;
    expireOnce = true;
    const r = await req('GET', '/api/sdc/od/VID1', {cookie: admin, headers: {Range: 'bytes=0-9'}});
    const after = graphCalls.filter(p => /items\/VID1$/.test(p)).length;
    if(r.status !== 206 || r.bytes !== 10 || after !== before + 1) throw new Error(r.status + ' ' + r.bytes + ' ' + before + '→' + after);
    return 'refused once, fetched again, played';
  });
  await t.step('quality chosen while watching: a 480p OneDrive video gets a 360p copy made here; the OneDrive file is only read', async () => {
    if(!hd.length) return 'skipped: no ffmpeg to make the sample';
    let q = null;
    for(let i = 0; i < 120; i++){ const r = await req('GET', '/api/sdc/od/VHD?qualities=1', {cookie: admin}); q = r.json; if(q && q.source && !q.pending.length) break; await new Promise(x => setTimeout(x, 700)); }
    if(!q || !q.can || q.ready.join() !== '360' || q.source.p !== 480) throw new Error(JSON.stringify(q));
    const part = await req('GET', '/api/sdc/od/VHD?q=360', {cookie: admin, headers: {Range: 'bytes=0-99'}});
    const small = await req('GET', '/api/sdc/od/VID1?qualities=1', {cookie: admin});
    if(part.status !== 206 || part.bytes !== 100 || part.headers['content-type'] !== 'video/mp4') throw new Error('copy ' + part.status + ' ' + part.headers['content-type']);
    if(!small.json.ok || small.json.ready.length) throw new Error('a 180-line video needs no copies: ' + small.text);
    return 'VHD 480p → 360p copy streams 206; the 180-line clip gets none';
  });
  } finally { ms.close(); }
});
