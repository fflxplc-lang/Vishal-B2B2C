/* SKILL DEVELOPMENT CENTER — QUALITY AND SPEED CHOSEN WHILE WATCHING.

     1. an uploaded 720p video gets smaller copies (480p, 360p) made in the
        background with ffmpeg; the original file is left exactly as it was
     2. a copy is streamed with byte ranges, really is 360 lines high, and is
        refused to anyone the course was not given to
     3. in the player, ⚙ opens Quality (Auto, Original, 480p, 360p) and Speed;
        picking 360p swaps the video in place and keeps the position; the
        choice and the speed are remembered when the lesson is opened again
     4. Auto on a slow connection plays the 360p copy
     5. a phone video in HEVC (H.265), which this browser cannot play, gets an
        H.264 copy at its own size, and the player plays that copy instead
   Videos are made for the test with ffmpeg (synthetic test patterns). */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const {execFileSync} = require('child_process');
const {suite, PORT} = require('../lib/harness');

function req(method, p, opts){
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const headers = Object.assign({Host: 'localhost:' + PORT}, opts.headers || {});
    let body = null;
    if(opts.json !== undefined){ body = JSON.stringify(opts.json); headers['Content-Type'] = 'application/json'; }
    if(opts.form){ body = new URLSearchParams(opts.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    if(opts.raw){ body = opts.raw; }
    if(opts.cookie) headers.Cookie = opts.cookie;
    if(body !== null) headers['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({host: '127.0.0.1', port: PORT, method, path: p, headers}, res => {
      const chunks = []; res.on('data', d => chunks.push(d));
      res.on('end', () => { const buf = Buffer.concat(chunks), data = buf.toString();
        const set = [].concat(res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('finowise_session='));
        let json = null; try { json = JSON.parse(data); } catch(e) {}
        resolve({status: res.statusCode, headers: res.headers, json, text: data, buf, bytes: buf.length, cookie: set || opts.cookie || ''}); });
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'boss-quality-'));
function makeVideo(name, args){
  const out = path.join(TMP, name);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args, out], {timeout: 120000});
  return out;
}
function height(buf){
  const f = path.join(TMP, 'probe-' + crypto.randomBytes(4).toString('hex') + '.mp4');
  fs.writeFileSync(f, buf);
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=height,codec_name', '-of', 'json', f]).toString());
  return j.streams[0];
}
async function waitReady(cookie, url, ms){
  const until = Date.now() + ms;
  let r;
  do { r = await req('GET', url + '?qualities=1', {cookie}); if(r.json && r.json.ok && !r.json.pending.length && r.json.source) return r.json; await new Promise(x => setTimeout(x, 700)); } while(Date.now() < until);
  throw new Error('copies not ready: ' + (r && r.text));
}

suite(async t => {
  await t.home();
  const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
  const ids = {};
  const hasX265 = /libx265/.test(execFileSync('ffmpeg', ['-hide_banner', '-encoders']).toString());

  await t.step('an uploaded 720p video gets 480p and 360p copies made beside it; the original is untouched', async () => {
    const src = makeVideo('zz-720.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
      '-t', '4', '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart']);
    const orig = fs.readFileSync(src);
    const up = await req('POST', '/api/sdc/media?kind=video&name=zz-720.mp4', {cookie: admin, raw: orig, headers: {'Content-Type': 'video/mp4'}});
    if(!up.json || !up.json.ok) throw new Error('upload ' + up.status + ' ' + up.text);
    ids.v = up.json.id;
    const q = await waitReady(admin, '/api/sdc/media/' + ids.v, 90000);
    const back = await req('GET', '/api/sdc/media/' + ids.v, {cookie: admin});
    const same = crypto.createHash('sha1').update(back.buf).digest('hex') === crypto.createHash('sha1').update(orig).digest('hex');
    if(q.ready.join() !== '480,360' || q.source.p !== 720 || !q.source.playable || !same) throw new Error(JSON.stringify(q) + ' same=' + same);
    return 'source 720p; ready ' + q.ready.map(p => p + 'p').join(', ') + '; the original is byte-for-byte the uploaded file';
  });

  await t.step('the course is given to one person: the 360p copy streams with byte ranges, is 360 lines high, and nobody else may fetch it', async () => {
    await t.eval(async (vid) => {
      DB.team.push({id: 'ZQ1', name: 'ZZ Watcher One', email: 'zq1@zz.test', role: 'Relationship Manager', scope: 'own', status: 'Active', perms: {}},
                   {id: 'ZQ2', name: 'ZZ Watcher Two', email: 'zq2@zz.test', role: 'Relationship Manager', scope: 'own', status: 'Active', perms: {}});
      await save('team');
      try { localStorage.removeItem('sdc.quality'); localStorage.removeItem('sdc.speed'); } catch(e) {}
      navigate('skills'); await new Promise(r => setTimeout(r, 200));
      sdcHome(); sdcNewCourse();
      sdcDraftSet('title', 'ZZ Quality Course'); sdcDraftSet('description', 'ZZ A course to try quality and speed.');
      sdcStepTo(2);
      Object.assign(window._sdcDraft.modules[0].lessons[0], {title: 'ZZ Pattern', type: 'Video', videoId: vid, videoName: 'zz-720.mp4', videoSeconds: 4, minutes: 1});
      sdcStepTo(3); sdcAccMode('selected'); sdcAccSearch('ZZ Watcher One');
      document.querySelector('#sdcAccList input[value="ZQ1"]').click();
      await sdcSaveCourse('Published');
    }, ids.v);
    const q1 = await signInAs(admin, {id: 'ZQ1', email: 'zq1@zz.test'}), q2 = await signInAs(admin, {id: 'ZQ2', email: 'zq2@zz.test'});
    const part = await req('GET', '/api/sdc/media/' + ids.v + '?q=360', {cookie: q1.cookie, headers: {Range: 'bytes=0-99'}});
    const whole = await req('GET', '/api/sdc/media/' + ids.v + '?q=360', {cookie: q1.cookie});
    const orig = await req('GET', '/api/sdc/media/' + ids.v, {cookie: q1.cookie});
    const no = await req('GET', '/api/sdc/media/' + ids.v + '?q=360', {cookie: q2.cookie});
    const noList = await req('GET', '/api/sdc/media/' + ids.v + '?qualities=1', {cookie: q2.cookie});
    const missing = await req('GET', '/api/sdc/media/' + ids.v + '?q=1080', {cookie: q1.cookie, headers: {Range: 'bytes=0-9'}});
    const s = height(whole.buf);
    if(part.status !== 206 || part.bytes !== 100 || part.headers['content-type'] !== 'video/mp4') throw new Error('range ' + part.status + ' ' + part.headers['content-type']);
    if(s.height !== 360 || s.codec_name !== 'h264' || whole.bytes >= orig.bytes) throw new Error('copy ' + JSON.stringify(s) + ' ' + whole.bytes + '/' + orig.bytes);
    if(no.status !== 403 || noList.status !== 403) throw new Error('access ' + no.status + ' ' + noList.status);
    if(missing.status !== 206 || missing.bytes !== 10) throw new Error('a copy that does not exist should fall back to the original: ' + missing.status);
    return '206 video/mp4; H.264 360 lines, ' + Math.round(whole.bytes / 1024) + ' KB vs ' + Math.round(orig.bytes / 1024) + ' KB original; the other employee 403';
  });

  await t.step('⚙ in the player: Quality and Speed; 360p swaps in place at the same moment; both are remembered', async () => {
    const r = await t.eval(async () => {
      await new Promise(r => setTimeout(r, 900));
      let v = document.getElementById('sdcVideo');
      const loaded = (el) => new Promise(res => { if(el.readyState >= 1) return res(true); el.addEventListener('loadedmetadata', () => res(true), {once: true}); setTimeout(() => res(false), 8000); });
      await loaded(v);
      for(let i = 0; i < 40 && !(v._q && v._q.ready.length); i++) await new Promise(r => setTimeout(r, 200));
      const controls = v.getAttribute('controlslist');
      sdcQToggle();
      const menu = document.getElementById('sdcQMenu');
      const rows = [...menu.querySelectorAll('.sdc-qrow')].map(b => b.textContent.replace(/\s+/g, ' ').trim());
      const speeds = [...menu.querySelectorAll('.sdc-qspeeds button')].map(b => b.textContent);
      v.muted = true; v.currentTime = 2;
      await new Promise(r => setTimeout(r, 400));
      [...menu.querySelectorAll('.sdc-qrow')].find(b => /^✓?\s*360p/.test(b.textContent.trim())).click();
      await loaded(v); await new Promise(r => setTimeout(r, 400));
      const after = {src: v.getAttribute('src') || v.src, h: v.videoHeight, t: v.currentTime, tag: document.getElementById('sdcQTag').textContent};
      [...document.querySelectorAll('#sdcQMenu .sdc-qspeeds button')].find(b => b.textContent === '1.5×').click();
      const rate = v.playbackRate;
      const stored = {q: localStorage.getItem('sdc.quality'), s: localStorage.getItem('sdc.speed')};
      // The lesson opened again: a new player.
      render(); await new Promise(r => setTimeout(r, 600));
      v = document.getElementById('sdcVideo');
      for(let i = 0; i < 40 && !(v._q && v._q.cur !== 'orig'); i++) await new Promise(r => setTimeout(r, 200));
      await loaded(v);
      return {controls, rows, speeds, after, rate, stored, again: {src: v.src, h: v.videoHeight, rate: v.playbackRate}};
    });
    if(!/nofullscreen/.test(r.controls)) throw new Error('fullscreen should be the player’s own: ' + r.controls);
    if(!/^✓Auto(Original · 720p|480p|360p)\|Original · 720p\|480p\|360p$/.test(r.rows.join('|'))) throw new Error('rows ' + JSON.stringify(r.rows));
    if(r.speeds.join() !== '0.5×,0.75×,Normal,1.25×,1.5×,1.75×,2×') throw new Error('speeds ' + r.speeds.join());
    if(!/\?q=360$/.test(r.after.src) || r.after.h !== 360 || Math.abs(r.after.t - 2) > 0.6 || r.after.tag !== '360p') throw new Error('switch ' + JSON.stringify(r.after));
    if(r.rate !== 1.5 || r.stored.q !== '360' || r.stored.s !== '1.5') throw new Error('speed ' + JSON.stringify(r));
    if(!/\?q=360$/.test(r.again.src) || r.again.h !== 360 || r.again.rate !== 1.5) throw new Error('remembered ' + JSON.stringify(r.again));
    return 'menu: ' + r.rows.join(' / ') + '; 360p at ' + r.after.t.toFixed(1) + 's; 1.5× and 360p kept on reopening';
  });

  await t.step('Auto on a slow connection plays the 360p copy', async () => {
    const r = await t.eval(async () => {
      localStorage.setItem('sdc.quality', 'auto');
      Object.defineProperty(navigator, 'connection', {configurable: true, get: () => ({downlink: 0.8, saveData: false})});
      render(); await new Promise(r => setTimeout(r, 600));
      const v = document.getElementById('sdcVideo');
      for(let i = 0; i < 40 && !(v._q && v._q.ready.length); i++) await new Promise(r => setTimeout(r, 200));
      await new Promise(r => setTimeout(r, 300));
      sdcQToggle();
      const auto = (document.querySelector('#sdcQMenu .sdc-qrow.on') || {}).textContent || '';
      delete navigator.connection;
      return {src: v.src, auto: auto.replace(/\s+/g, ' ').trim()};
    });
    if(!/\?q=360$/.test(r.src) || r.auto !== '✓Auto360p') throw new Error(JSON.stringify(r));
    if(process.env.BOSS_SHOT) await t.page.locator('#sdcPlayer').screenshot({path: process.env.BOSS_SHOT});
    return 'downlink 0.8 Mbps → ' + r.auto.replace('✓', '');
  });

  await t.step('an HEVC (H.265) phone video gets an H.264 copy at its own size, and the player plays the copy', async () => {
    if(!hasX265) return 'skipped: this ffmpeg has no HEVC encoder to make the sample';
    const src = makeVideo('zz-hevc.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-t', '3', '-c:v', 'libx265', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', '-x265-params', 'log-level=error', '-movflags', '+faststart']);
    const up = await req('POST', '/api/sdc/media?kind=video&name=zz-hevc.mp4', {cookie: admin, raw: fs.readFileSync(src), headers: {'Content-Type': 'video/mp4'}});
    ids.h = up.json.id;
    const q = await waitReady(admin, '/api/sdc/media/' + ids.h, 90000);
    if(q.source.playable !== false || q.ready.join() !== '360' || q.compat !== 360) throw new Error(JSON.stringify(q));
    const r = await t.eval(async (vid) => {
      const c = sdcCourses().find(x => x.title === 'ZZ Quality Course');
      c.modules[0].lessons.push({id: 'ZZHEVC', title: 'ZZ Phone Clip', type: 'Video', videoId: vid, videoName: 'zz-hevc.mp4', videoSeconds: 3, minutes: 1});
      await save('sdcCourses');
      const native = document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"');
      sdcGo('ZZHEVC'); await new Promise(r => setTimeout(r, 600));
      const v = document.getElementById('sdcVideo');
      for(let i = 0; i < 60 && !(v.readyState >= 1 && v.videoHeight); i++) await new Promise(r => setTimeout(r, 200));
      return {native, src: v.src, h: v.videoHeight, fail: !!document.querySelector('#sdcPlayer .sdc-od-fail')};
    }, ids.h);
    if(r.fail || !r.h) throw new Error(JSON.stringify(r));
    if(!r.native && !/\?q=360$/.test(r.src)) throw new Error('this browser cannot play HEVC, so the copy should be playing: ' + JSON.stringify(r));
    return 'HEVC original (' + (r.native ? 'this browser can play it' : 'this browser cannot play it') + ') → plays ' + (/\?q=/.test(r.src) ? 'the H.264 copy' : 'the original') + ', ' + r.h + ' lines';
  });
  fs.rmSync(TMP, {recursive: true, force: true});
});
