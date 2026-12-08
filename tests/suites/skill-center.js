/* SKILL DEVELOPMENT CENTER (public/skill-center.js, skill-center-server.js).

   Video-first courses with admin-controlled access:
   · the library opens with the sample courses — and no quizzes anywhere;
   · search, category, difficulty and status filters, grid and list;
   · a course opens to its banner, the HTML5 player and the playlist; the
     accordion folds; lessons unlock in order; Mark as Complete saves;
   · a video recorded in the browser is uploaded in Setup › Import (the
     video library — S3 on AWS, disk here), with its length and a thumbnail
     taken from the file; the builder chooses it for a lesson; it plays from a
     signed link in the page's own <video> and completes the lesson at the end;
   · per-course access: everyone / employees / partners / specific people,
     set from the builder and from ⋯ › Manage Access, and enforced by the
     server for the library and for the video files;
   · Duplicate and Delete; a learner's page sees only what was given to them.
   Ported to Finowise BOSS 01-12-2026: no partner platform here, so the
   access rules offered are everyone / specific people. */
const http = require('http');
const {suite, PORT} = require('../lib/harness');

function req(method, path, opts){
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const headers = Object.assign({Host: 'localhost:' + PORT}, opts.headers || {});
    let body = null;
    if(opts.json !== undefined){ body = JSON.stringify(opts.json); headers['Content-Type'] = 'application/json'; }
    if(opts.form){ body = new URLSearchParams(opts.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    if(opts.raw){ body = opts.raw; }
    if(opts.cookie) headers.Cookie = opts.cookie;
    if(body !== null) headers['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({host: '127.0.0.1', port: PORT, method, path, headers}, res => {
      const chunks = []; res.on('data', d => chunks.push(d));
      res.on('end', () => {
        const buf = Buffer.concat(chunks), data = buf.toString();
        const set = [].concat(res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('finowise_session='));
        let json = null; try { json = JSON.parse(data); } catch(e) {}
        resolve({status: res.statusCode, headers: res.headers, json, text: data, bytes: buf.length, cookie: set || opts.cookie || ''});
      });
    });
    r.on('error', reject);
    if(body !== null) r.write(body);
    r.end();
  });
}
async function signInAs(admin, member){
  const a = await req('POST', '/api/users/sync', {cookie: admin, json: {memberId: member.id, email: member.email}});
  if(!a.json || !a.json.ok) throw new Error('account for ' + member.id + ': ' + a.text);
  const s = await req('POST', '/login', {form: {email: member.email, password: a.json.password}});
  const pw = 'Zz!learner-' + member.id;
  const c = await req('POST', '/api/me/password', {cookie: s.cookie, json: {current: a.json.password, password: pw, confirm: pw}});
  return {cookie: c.cookie, password: pw};
}
const titles = v => (Array.isArray(v) ? v.map(c => c.title).sort() : []);
/* A playback link is our own /stream address on one machine, or a signed
   address on the storage server on AWS (BOSS_MYSQL + CRM_S3_BUCKET). */
async function getMedia(url, opts){
  if(!/^https?:\/\//.test(url)) return req('GET', url, opts);
  const r = await fetch(url, {headers: (opts && opts.headers) || {}});
  const buf = Buffer.from(await r.arrayBuffer());
  return {status: r.status, headers: Object.fromEntries(r.headers.entries()), bytes: buf.length};
}
const ON_S3 = !!process.env.CRM_S3_BUCKET;
const noQuery = u => String(u || '').split('?')[0];

suite(async t => {
  const ids = {};

  await t.step('the library opens with the sample video courses — and no quizzes anywhere', async () => {
    const r = await t.eval(async () => {
      navigate('skills'); await new Promise(r => setTimeout(r, 200));
      const all = sdcCourses();
      const fp = all.find(c => c.title === 'Financial Planning Foundations');
      const lessons = all.flatMap(c => sdcLessons(c).map(x => x.l));
      return {title: (document.querySelector('.sdc-head h1') || {}).textContent, cards: document.querySelectorAll('.sdc-card').length,
        published: all.filter(c => c.status === 'Published').length, drafts: all.filter(c => c.status === 'Draft').length,
        fp: fp && sdcMetaText(fp), types: Object.keys(SDC_TYPES).join(','), quizLessons: lessons.filter(l => l.type === 'Quiz' || l.quiz).length,
        quizFns: ['sdcQuizHtml', 'sdcQuizCheck', 'sdcQuizPick'].filter(f => typeof window[f] === 'function').length,
        videos: lessons.filter(l => l.type === 'Video').length, accessChips: document.querySelectorAll('.sdc-card .sdc-chip.dark').length,
        playMarks: document.querySelectorAll('.sdc-card .sdc-cover-len').length};
    });
    // An admin in the Center sees what learners see: the published courses, no drafts.
    if(r.title !== 'Skill Development Center' || r.cards !== 5 || r.published !== 5 || r.drafts !== 1) throw new Error(JSON.stringify(r));
    if(r.types !== 'Video,Article,Resource' || r.quizLessons || r.quizFns) throw new Error('quizzes remain: ' + JSON.stringify(r));
    if(!/^3 Modules • 10 Lessons • /.test(r.fp) || r.videos < 20 || r.accessChips !== 0 || r.playMarks !== 5) throw new Error(JSON.stringify(r));
    return r.cards + ' published cards, ' + r.videos + ' video lessons, types ' + r.types + '; no management chips in the Center';
  });

  await t.step('the Center has no editing for anybody — courses are managed in Setup › Skill Development Center › Courses', async () => {
    const r = await t.eval(async () => {
      navigate('skills'); await new Promise(r => setTimeout(r, 150));
      const c = sdcCourses().find(x => x.title === 'Financial Planning Foundations');
      const center = {add: !!document.querySelector('.sdc-head .sdc-btn.primary'),
        menu: [...new Set([...document.querySelectorAll('.sdc-menu-list button')].map(b => b.textContent.trim().replace(/^\S+\s/, '')))]};
      sdcOpen(c.id); await new Promise(r => setTimeout(r, 100));
      center.heroEdit = [...document.querySelectorAll('.sdc-hero .sdc-btn')].map(b => b.textContent.trim()).filter(t => /Edit|Access/.test(t));
      center.view = currentView;
      navigate('settings', 'sdccourses'); await new Promise(r => setTimeout(r, 150));
      const rows = document.querySelectorAll('.sdc-admin-table tbody tr').length;
      const actions = [...new Set([...document.querySelectorAll('.sdc-admin-table tbody tr:first-child a')].map(a => a.textContent.trim()))];
      const add = !!document.querySelector('.sdc-head .sdc-btn.primary');
      sdcEdit(c.id);
      const builderIn = currentView + '/' + settingsTab + '/' + (!!document.querySelector('.sdc-builder'));
      sdcCancelBuild();
      const back = !!document.querySelector('.sdc-admin-table');
      const centerStill = (window._sdc || {}).mode;
      return {center, rows, actions, add, builderIn, back, centerStill};
    });
    if(r.center.add || r.center.menu.length || r.center.heroEdit.length || r.center.view !== 'skills') throw new Error('center: ' + JSON.stringify(r.center));
    if(r.rows !== 6 || !r.add || r.actions.join('|') !== 'Edit|Access|Preview|Unpublish|Duplicate|Delete') throw new Error('setup: ' + JSON.stringify(r));
    if(r.builderIn !== 'settings/sdccourses/true' || !r.back || r.centerStill !== 'course') throw new Error('builder: ' + JSON.stringify(r));
    return 'Center: no Add Course, no ⋯ menu, no Edit on the course; Setup › Courses lists all 6 (drafts too) with Edit, Access, Preview, Publish, Duplicate, Delete; the builder opens in Setup';
  });

  await t.step('search by title, tag and instructor; category, level and status filters; grid and list', async () => {
    const r = await t.eval(async () => {
      navigate('skills'); sdcHome(); await new Promise(r => setTimeout(r, 100));
      const n = () => document.querySelectorAll('#sdcResults .sdc-card, #sdcResults .sdc-list-row').length;
      const out = {};
      const box = document.getElementById('sdcSearch');
      box.focus(); box.value = 'SEBI'; box.dispatchEvent(new Event('input', {bubbles: true}));
      out.byTitle = n(); out.focusKept = document.activeElement === box;
      box.value = 'pipeline'; box.dispatchEvent(new Event('input', {bubbles: true})); out.byTag = n();
      box.value = 'ananya'; box.dispatchEvent(new Event('input', {bubbles: true})); out.byInstructor = n();
      box.value = 'zzz nothing'; box.dispatchEvent(new Event('input', {bubbles: true})); out.empty = !!document.querySelector('#sdcResults .sdc-empty');
      sdcClearFilters();
      sdcSet('cat', 'Technical'); out.technical = n();
      sdcSet('cat', 'All'); sdcSet('level', 'Advanced'); out.advanced = n();
      sdcSet('level', ''); out.draftFilter = [...document.querySelectorAll('select option')].some(o => o.value === 'Draft' && o.closest('.sdc'));
      sdcSet('status', 'All'); sdcSet('layout', 'list'); out.rows = document.querySelectorAll('.sdc-list-row').length;
      sdcSet('layout', 'grid');
      return out;
    });
    const want = {byTitle: 1, focusKept: true, byTag: 1, byInstructor: 1, empty: true, technical: 1, advanced: 1, draftFilter: false, rows: 5};
    if(JSON.stringify(r) !== JSON.stringify(want)) throw new Error(JSON.stringify(r));
    return 'search keeps focus; Technical 1, Advanced 1 (the draft course is not in the Center); list shows 5 rows';
  });

  await t.step('a course opens to its banner, player and playlist; modules fold; lessons unlock in order; Mark as Complete saves', async () => {
    const r = await t.eval(async () => {
      const c = sdcCourses().find(x => x.title === 'Financial Planning Foundations');
      sdcOpen(c.id); await new Promise(r => setTimeout(r, 100));
      const out = {crumbs: (document.querySelector('.sdc-crumbs') || {}).textContent.replace(/\s*›\s*/g, ' › ').replace(/\s+/g, ' ').trim(),
        lesson: (document.querySelector('.sdc-viewer-head h2') || {}).textContent,
        player: !!document.querySelector('.sdc-player'), placeholder: !!document.querySelector('.sdc-player.empty'),
        thumbs: document.querySelectorAll('.sdc-mod.open .sdc-lthumb').length, now: !!document.querySelector('.sdc-les.active .now'),
        locked: document.querySelectorAll('.sdc-les.locked').length, openMods: document.querySelectorAll('.sdc-mod.open').length};
      const m2 = c.modules[1].id;
      sdcToggleModule(m2); out.afterOpen = document.querySelectorAll('.sdc-mod.open').length;
      sdcToggleModule(m2); out.afterClose = document.querySelectorAll('.sdc-mod.open').length;
      const first = c.modules[0].lessons[0], second = c.modules[0].lessons[1];
      await sdcToggleDone(first.id);
      const stored = (await sget('sdcProgress', [])).find(p => p.courseId === c.id && p.userId === currentUser);
      out.pct = sdcPct(c); out.unlocked = !sdcLocked(c, second.id); out.stored = !!(stored && stored.done[first.id]);
      document.querySelector('.sdc-viewer-foot .sdc-btn.primary').click();
      out.next = sdcState().lessonId === second.id;
      await sdcToggleDone(first.id);
      return out;
    });
    if(r.crumbs !== 'Skill Development Center › Technical › Financial Planning Foundations') throw new Error('crumbs: ' + r.crumbs);
    if(r.lesson !== 'Why goal-based planning works' || !r.player || !r.placeholder || r.thumbs !== 3 || !r.now) throw new Error(JSON.stringify(r));
    if(r.locked < 2 || r.openMods !== 1 || r.afterOpen !== 2 || r.afterClose !== 1) throw new Error(JSON.stringify(r));
    if(r.pct !== 10 || !r.unlocked || !r.stored || !r.next) throw new Error(JSON.stringify(r));
    return '"Video coming soon" until uploaded; playlist thumbnails and Now playing; accordion folds; complete → 10%, next unlocked';
  });

  await t.step('a video uploaded in Setup › Import is chosen for a lesson, with its length and thumbnail', async () => {
    const r = await t.eval(async () => {
      // A real two-second WEBM, recorded here from a canvas.
      const cv = document.createElement('canvas'); cv.width = 320; cv.height = 180;
      const g = cv.getContext('2d'); let f = 0;
      const timer = setInterval(() => { g.fillStyle = 'hsl(' + (f * 9 % 360) + ',70%,45%)'; g.fillRect(0, 0, 320, 180); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('ZZ ' + f++, 90, 105); }, 40);
      const rec = new MediaRecorder(cv.captureStream(25), {mimeType: 'video/webm;codecs=vp8'});
      const parts = []; rec.ondataavailable = e => parts.push(e.data);
      const stopped = new Promise(r => rec.onstop = r);
      rec.start(); await new Promise(r => setTimeout(r, 2200)); rec.stop(); await stopped; clearInterval(timer);
      const file = new File(parts, 'zz-intro-clip.webm', {type: 'video/webm'});
      // 1. The video library: Setup › Import, as an admin uploads one.
      navigate('settings', 'importback'); await new Promise(r => setTimeout(r, 300));
      const inp = document.getElementById('lmsUpFile');
      const dt = new DataTransfer(); dt.items.add(file); inp.files = dt.files; inp.dispatchEvent(new Event('change', {bubbles: true}));
      document.getElementById('lmsUpTitle').value = 'ZZ intro clip';
      await lmsSetupUpload();
      const status = document.getElementById('lmsUpStatus') ? document.getElementById('lmsUpStatus').textContent : '';
      const lib = (await lmsCall('GET', '/api/lms/videos')).videos.find(v => v.title === 'ZZ intro clip');
      // 2. The builder: no file upload in the lesson; the library instead.
      navigate('settings', 'sdccourses'); sdcHome(); sdcNewCourse();
      sdcDraftSet('title', 'ZZ Video Course'); sdcDraftSet('description', 'ZZ A course built around one library video.');
      sdcStepTo(2);
      sdcLesSet(0, 0, 'title', '');
      sdcExpand(window._sdcDraft.modules[0].lessons[0].id);
      await sdcLibLoad(true);
      const typeOptions = [...document.querySelectorAll('.sdc-blesson-row select option')].map(o => o.value);
      const hasDrop = !!document.querySelector('.sdc-vup input[type=file][accept^="video"]');
      const offered = [...document.querySelectorAll('.sdc-vup select option')].map(o => o.textContent);
      sdcChooseVideo(0, 0, lib.id);
      const l = window._sdcDraft.modules[0].lessons[0];
      return {status, lib, typeOptions, hasDrop, offered, lmv: l.lmsVideoId, posterId: l.posterId, seconds: l.videoSeconds, minutes: l.minutes,
        title: l.title, editor: (document.querySelector('.sdc-vup.has .who b') || {}).textContent || ''};
    });
    if(!r.lib || r.lib.status !== 'ready' || !/choose it for a lesson/.test(r.status)) throw new Error('library upload: ' + JSON.stringify(r));
    /* 02-12-2026: a lesson now offers an upload too (asked for); the file goes to the video library, so hasDrop is expected */
    if(r.typeOptions.indexOf('Quiz') >= 0 || r.typeOptions.join() !== 'Video,Article,Resource' || !r.hasDrop) throw new Error('builder: ' + JSON.stringify(r));
    if(!r.offered.some(o => /ZZ intro clip/.test(o))) throw new Error('not offered: ' + JSON.stringify(r.offered));
    if(r.lmv !== r.lib.id || !/^SDM-[0-9a-f]{32}$/.test(r.posterId || '') || r.posterId !== r.lib.posterId) throw new Error('chosen: ' + JSON.stringify(r));
    if(!(r.seconds >= 2 && r.seconds <= 3) || r.minutes !== 1 || r.title !== 'ZZ intro clip' || r.editor !== 'ZZ intro clip') throw new Error(JSON.stringify(r));
    ids.videoId = r.lmv; ids.posterId = r.posterId;
    return 'uploaded in Setup › Import (' + r.seconds + 's, thumbnail from a frame); the lesson takes it from the library (and offers its own upload, into the library)';
  });

  await t.step('the video plays from a signed link with byte ranges; thumbnails are served; videos cannot be uploaded into a lesson', async () => {
    const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
    ids.admin = admin;
    const play = await req('GET', '/api/lms/videos/' + ids.videoId + '/play', {cookie: admin});
    const url = play.json && play.json.url;
    const whole = await getMedia(url, {cookie: admin});
    const part = await getMedia(url, {cookie: admin, headers: {Range: 'bytes=0-99'}});
    const poster = await req('GET', '/api/sdc/media/' + ids.posterId, {cookie: admin});
    const intoLesson = await req('POST', '/api/sdc/media?kind=video', {cookie: admin, raw: 'x', headers: {'Content-Type': 'video/webm'}});
    const wrongType = await req('POST', '/api/sdc/media?kind=image', {cookie: admin, raw: 'not an image', headers: {'Content-Type': 'text/plain'}});
    const anon = await req('GET', '/api/lms/videos/' + ids.videoId + '/play');
    if(play.status !== 200 || !url || whole.status !== 200 || !/video\/webm/.test(whole.headers['content-type'] || '')) throw new Error('whole ' + play.status + ' ' + url + ' ' + JSON.stringify(whole.headers));
    if(part.status !== 206 || part.bytes !== 100 || !/^bytes 0-99\//.test(part.headers['content-range'] || '')) throw new Error('range ' + part.status + ' ' + part.headers['content-range']);
    if(poster.status !== 200 || poster.headers['content-type'] !== 'image/jpeg') throw new Error('poster ' + poster.status);
    if(intoLesson.status !== 400 || wrongType.status !== 415 || anon.status !== 401) throw new Error(JSON.stringify({intoLesson: intoLesson.status, wrongType: wrongType.status, anon: anon.status}));
    ids.url = url;
    return 'signed link answers video/webm and 206 for a range; JPEG thumbnail; a video into a lesson refused (400); text refused (415); signed-out refused (401)';
  });

  await t.step('the course is published to specific people and plays in the page’s own player, completing at the end', async () => {
    const r = await t.eval(async () => {
      DB.team.push({id: 'ZE1', name: 'ZZ Employee One', email: 'ze1@zz.test', role: 'Relationship Manager', scope: 'own', status: 'Active', perms: {}},
                   {id: 'ZE2', name: 'ZZ Employee Two', email: 'ze2@zz.test', role: 'Relationship Manager', scope: 'own', status: 'Active', perms: {}},
                   {id: 'ZP1', name: 'ZZ Person Three', email: 'zp1@zz.test', role: 'Relationship Manager', scope: 'own', status: 'Active', perms: {}});
      await save('team');
      sdcStepTo(4);
      const steps = [...document.querySelectorAll('.sdc-step')].map(b => b.textContent.replace(/^\s*[\d✓]\s*/, '').trim());
      const modes = [...document.querySelectorAll('.sdc-acc-mode input')].map(i => i.value);
      sdcAccMode('selected');
      const blocked = sdcPublishProblems(window._sdcDraft).join('|');
      sdcAccSearch('ZZ Employee One');
      const shown = document.querySelectorAll('#sdcAccList .sdc-acc-person').length;
      document.querySelector('#sdcAccList input[value="ZE1"]').click();
      sdcAccToggle(currentUser, true);
      await sdcSaveCourse('Published');
      const c = sdcCourses().find(x => x.title === 'ZZ Video Course');
      const listed = !!document.querySelector('.sdc-admin-table') && settingsTab === 'sdccourses';
      // Learners — and the admin — watch it in the Center.
      navigate('skills'); sdcOpen(c.id);
      // Let the redraw that follows a save land before taking hold of the player.
      await new Promise(r => setTimeout(r, 900));
      const v = document.getElementById('sdcVideo');
      const meta = await new Promise(res => { if(v.readyState >= 1) return res(true); v.addEventListener('loadedmetadata', () => res(true), {once: true}); setTimeout(() => res(false), 8000); });
      const poster = v.getAttribute('poster') || '';
      v.muted = true;
      // A browser-recorded WEBM has no length in its header: the player ends it at the length measured on upload.
      const ended = new Promise(res => { const ok = () => res(true); v.addEventListener('ended', ok, {once: true}); v.addEventListener('sdcend', ok, {once: true}); setTimeout(() => res(false), 15000); });
      await v.play();
      const playing = document.getElementById('sdcPlayer').classList.contains('playing');
      await save('sdcProgress'); await new Promise(r => setTimeout(r, 300));
      const survived = document.getElementById('sdcVideo') === v && !v.paused;
      const finished = await ended;
      await new Promise(r => setTimeout(r, 400));
      const lid = c.modules[0].lessons[0].id;
      const stored = (await sget('sdcProgress', [])).find(p => p.courseId === c.id && p.userId === currentUser);
      return {listed, steps, modes, blocked, shown, access: c.access, status: c.status, id: c.id, src: v.getAttribute('src'), poster, meta, playing, survived, finished,
        overlay: !document.getElementById('sdcEnded').hidden, done: sdcIsDone(c, lid), stored: !!(stored && stored.done[lid]),
        btn: (document.querySelector('.sdc-done-btn') || {}).textContent, playlistDone: !!document.querySelector('.sdc-les.is-done .sdc-lmark.done')};
    });
    if(r.steps.join('|') !== 'Basic Info|Curriculum|Assignment|Access & Publish' || r.modes.join() !== 'all,selected') throw new Error(JSON.stringify(r));
    if(!/person to give it to/.test(r.blocked) || r.shown !== 1) throw new Error('picker: ' + JSON.stringify(r));
    if(!r.listed || r.status !== 'Published' || r.access.mode !== 'selected' || r.access.users.indexOf('ZE1') < 0) throw new Error('saved: ' + JSON.stringify(r));
    if(noQuery(r.src) !== noQuery(ids.url) || r.poster !== '/api/sdc/media/' + ids.posterId || !r.meta || !r.playing || !r.survived) throw new Error('player: ' + JSON.stringify(r));
    if(!r.finished || !r.overlay || !r.done || !r.stored || !/Completed/.test(r.btn) || !r.playlistDone) throw new Error('completion: ' + JSON.stringify(r));
    ids.course = r.id;
    return 'Access & Publish step; given to ZZ Employee One; plays with its thumbnail, ends, completes itself and offers Replay';
  });

  await t.step('Access from Setup › Courses changes who can open a course', async () => {
    const r = await t.eval(async () => {
      navigate('settings', 'sdccourses'); sdcHome();
      const c = sdcCourses().find(x => x.title === 'Consultative Client Conversations');
      const row = [...document.querySelectorAll('.sdc-admin-table tbody tr')].find(e => e.textContent.includes('Consultative Client Conversations'));
      const items = [...row.querySelectorAll('a')].map(a => a.textContent.trim());
      sdcManageAccess(c.id);
      const modal = !!document.querySelector('#modalBody .sdc-acc-modes');
      /* Finowise BOSS has no partners: "Specific people" gives the course to ZP1 alone. */
      sdcAccMode('selected'); sdcAccToggle('ZP1', true);
      await sdcSaveAccess(c.id);
      const conv = sdcCourses().find(x => x.title === 'Consultative Client Conversations');
      const lead = sdcCourses().find(x => x.title === 'Leading High-Performance Advisory Teams');
      sdcManageAccess(lead.id); sdcAccMode('all'); await sdcSaveAccess(lead.id);
      const chip = [...document.querySelectorAll('.sdc-admin-table tbody tr')].find(e => e.textContent.includes('Consultative Client Conversations')).children[4].textContent.trim();
      return {items, modal, conv: conv.access.mode, lead: sdcAccessOf(sdcCourses().find(x => x.title === 'Leading High-Performance Advisory Teams')).mode, chip};
    });
    if(r.items.join('|') !== 'Edit|Access|Preview|Unpublish|Duplicate|Delete' || !r.modal) throw new Error(JSON.stringify(r));
    if(r.conv !== 'selected' || r.lead !== 'all' || !/1 person|Specific|ZZ/.test(r.chip)) throw new Error(JSON.stringify(r));
    return 'Setup row has Access; Conversations → one person (' + r.chip + '), Leadership → everyone';
  });

  await t.step('the server sends each person only the courses given to them, and guards the video files the same way', async () => {
    const admin = ids.admin;
    const e1 = await signInAs(admin, {id: 'ZE1', email: 'ze1@zz.test'});
    const e2 = await signInAs(admin, {id: 'ZE2', email: 'ze2@zz.test'});
    const p1 = await signInAs(admin, {id: 'ZP1', email: 'zp1@zz.test'});
    const lib = async who => titles(JSON.parse((await req('GET', '/api/storage/sdcCourses', {cookie: who.cookie || who})).json.value));
    const everyone = ['Designing Client-Ready Reports', 'Financial Planning Foundations', 'SEBI & AMFI Compliance Essentials'];
    const want = {
      e1: everyone.concat(['Leading High-Performance Advisory Teams', 'ZZ Video Course']).sort(),
      e2: everyone.concat(['Leading High-Performance Advisory Teams']).sort(),
      p1: everyone.concat(['Consultative Client Conversations', 'Leading High-Performance Advisory Teams']).sort(),
    };
    const got = {e1: await lib(e1), e2: await lib(e2), p1: await lib(p1)};
    if(JSON.stringify(got) !== JSON.stringify(want)) throw new Error(JSON.stringify(got));
    const all = await lib(admin);
    if(all.length !== 7 || all.indexOf('Mutual Fund Product Deep Dive') < 0) throw new Error('admin sees ' + all.length);
    // Who else was given a course is not handed to learners.
    const seenByE1 = JSON.parse((await req('GET', '/api/storage/sdcCourses', {cookie: e1.cookie})).json.value).find(c => c.title === 'ZZ Video Course');
    if(seenByE1.access.users) throw new Error('the people list reached a learner');
    const playAs = async (who) => { const p = await req('GET', '/api/lms/videos/' + ids.videoId + '/play', {cookie: who.cookie});
      if(p.status !== 200) return p.status; return (await getMedia(p.json.url, {cookie: who.cookie, headers: {Range: 'bytes=0-9'}})).status; };
    const media = {e1: await playAs(e1), e2: await playAs(e2), p1: await playAs(p1),
      /* Our own /stream checks the session; a signed S3 link is the session's
         answer already (E2 is refused it above), so it is not asked again. */
      e2stream: ON_S3 ? 404 : (await req('GET', ids.url, {cookie: e2.cookie})).status,
      p1poster: (await req('GET', '/api/sdc/media/' + ids.posterId, {cookie: p1.cookie})).status};
    if(media.e1 !== 206 || media.e2 !== 404 || media.p1 !== 404 || media.e2stream !== 404 || media.p1poster !== 403) throw new Error('media ' + JSON.stringify(media));
    // As a page would: saying which build it is (an outdated page is refused first).
    const gate = (await req('GET', '/api/health')).json.gate;
    const H = {'X-CRM-Build': gate, 'X-CRM-Stamped': '1'};
    const writes = {e1: (await req('PUT', '/api/storage/sdcCourses', {cookie: e1.cookie, headers: H, json: {value: '[]'}})).status,
      upload: (await req('POST', '/api/sdc/media?kind=video', {cookie: e1.cookie, raw: Buffer.from('x'), headers: {'Content-Type': 'video/webm'}})).status,
      ownProgress: (await req('PUT', '/api/storage/sdcProgress', {cookie: p1.cookie, headers: H, json: {patch: {kind: 'rows', adds: [{id: 'ZP1|x', userId: 'ZP1', courseId: 'x', done: {}}]}}})).status};
    if(writes.e1 !== 403 || writes.upload !== 403 || writes.ownProgress !== 200) throw new Error('writes ' + JSON.stringify(writes));
    ids.p1 = p1; ids.e1 = e1; ids.e2 = e2; ids.H = H;
    return 'E1 5, E2 4, partner 4 (each their own set), admin all 7; the course video plays for E1 only (the course rule, not the video\u2019s own audience); learners cannot save or upload';
  });

  await t.step('a course ends with an assignment: built in Setup, graded by the server, opened at 100%, kept in Learning Analytics', async () => {
    // 1. The admin adds an assignment to the course (Setup › Courses › Edit › Assignment).
    const built = await t.eval(async () => {
      const c = sdcCourses().find(x => x.title === 'ZZ Video Course');
      navigate('settings', 'sdccourses'); sdcEdit(c.id); sdcStepTo(3);
      const stepTitle = (document.querySelector('.sdc-panel h3') || {}).textContent;
      sdcAsgSet('enabled', true, true); sdcAsgSet('title', 'ZZ check'); sdcAsgSet('passPct', 60); sdcAsgSet('maxAttempts', 2);
      sdcQAdd('single'); sdcQSet(0, 'text', 'ZZ Which plan comes first?'); sdcOptSet(0, 0, 'The product'); sdcOptSet(0, 1, 'The goal');
      sdcOptCorrect(0, sdcQ(0).options[1].id, true);
      sdcQAdd('truefalse'); sdcQSet(1, 'text', 'ZZ Every client needs the same plan.'); sdcQSet(1, 'answer', false);
      sdcQAdd('text'); sdcQSet(2, 'text', 'ZZ What do you start from?'); sdcQSet(2, 'keywords', ['goal']);
      const blocked = sdcPublishProblems(window._sdcDraft).length;
      sdcStepTo(4); await sdcSaveCourse('Published');
      const saved = sdcCourses().find(x => x.title === 'ZZ Video Course');
      return {stepTitle, blocked, id: saved.id, lesson: saved.modules[0].lessons[0].id, q: saved.assignment.questions.map(q => q.id),
        right: saved.assignment.questions[0].correct[0], wrong: saved.assignment.questions[0].options[0].id};
    });
    if(built.stepTitle !== 'Assignment' || built.blocked) throw new Error('builder: ' + JSON.stringify(built));
    const H = ids.H, e1 = ids.e1, e2 = ids.e2;
    // 2. A learner's copy of the course carries the questions, never the answers.
    const seen = JSON.parse((await req('GET', '/api/storage/sdcCourses', {cookie: e1.cookie})).json.value).find(c => c.id === built.id);
    const leaked = JSON.stringify(seen.assignment).match(/"(correct|answer|keywords|explanation)"/);
    if(!seen.assignment || seen.assignment.questions.length !== 3 || leaked) throw new Error('learner copy: ' + JSON.stringify(seen.assignment));
    const post = (who, answers) => req('POST', '/api/sdc/assignment/' + built.id, {cookie: who.cookie, headers: H, json: {answers, startedAt: new Date(Date.now() - 60000).toISOString()}});
    const [q1, q2, q3] = built.q;
    const early = await post(e1, {});
    // 3. The learner finishes the course (their own progress row), then takes it.
    const prog = await req('PUT', '/api/storage/sdcProgress', {cookie: e1.cookie, headers: H, json: {patch: {kind: 'rows', adds: [{id: 'ZE1|' + built.id, userId: 'ZE1', courseId: built.id, done: {[built.lesson]: new Date().toISOString()}}]}}});
    const fail = await post(e1, {[q1]: built.wrong, [q2]: 'true', [q3]: 'the product'});
    const pass = await post(e1, {[q1]: built.right, [q2]: 'false', [q3]: 'I start from the client goal'});
    const again = await post(e1, {[q1]: built.right});
    const other = await post(e2, {[q1]: built.right});
    const forge = await req('PUT', '/api/storage/sdcResults', {cookie: e1.cookie, headers: H, json: {patch: {kind: 'rows', adds: [{id: 'SDR-forged', userId: 'ZE1', courseId: built.id, pct: 100, passed: true}]}}});
    const own = JSON.parse((await req('GET', '/api/storage/sdcResults', {cookie: e1.cookie})).json.value || '[]');
    const notMine = JSON.parse(((await req('GET', '/api/storage/sdcResults', {cookie: e2.cookie})).json || {}).value || '[]');
    const f = fail.json && fail.json.result, ps = pass.json && pass.json.result;
    const out = {early: early.status, prog: prog.status, fail: f && {pct: f.pct, passed: f.passed, left: f.attemptsLeft, revealed: f.revealed, answers: f.feedback.filter(x => x.answer !== undefined).length},
      pass: ps && {pct: ps.pct, passed: ps.passed, attempt: ps.attempt, revealed: ps.revealed, answers: ps.feedback.filter(x => x.answer !== undefined).length},
      again: again.status, other: other.status, forge: forge.status, own: own.map(r => r.userId + ':' + r.pct), notMine: notMine.filter(r => r.userId === 'ZE1').length,
      // A stored result keeps written answers only — never the options picked (managers read results).
      picksKept: own.some(r => r.answers && (q1 in r.answers || q2 in r.answers)), textKept: own.every(r => r.answers && q3 in r.answers)};
    if(out.early !== 409 || out.prog !== 200) throw new Error('gate: ' + JSON.stringify(out));
    if(!out.fail || out.fail.passed || out.fail.pct !== 0 || out.fail.left !== 1 || out.fail.revealed || out.fail.answers) throw new Error('fail: ' + JSON.stringify(out));
    if(!out.pass || !out.pass.passed || out.pass.pct !== 100 || out.pass.attempt !== 2 || !out.pass.revealed || out.pass.answers !== 3) throw new Error('pass: ' + JSON.stringify(out));
    if(out.again !== 409 || out.other !== 404 || out.forge !== 403 || out.own.join() !== 'ZE1:0,ZE1:100' || out.notMine) throw new Error('guards: ' + JSON.stringify(out));
    if(out.picksKept || !out.textKept) throw new Error('stored answers: ' + JSON.stringify(out));
    // 4. In the page: finishing the course opens the assignment by itself; the result lands in Learning Analytics and on the profile.
    const ui = await t.eval(async (b) => {
      window.confirm = () => true;
      // The admin here is a command-line account; link it to its team member as Team Members does.
      me().email = 'test@finowise.test'; await save('team');
      navigate('skills'); sdcOpen(b.id); await new Promise(r => setTimeout(r, 200));
      await sdcToggleDone(b.lesson);          // undo …
      await sdcToggleDone(b.lesson);          // … and finish again: 100%
      await new Promise(r => setTimeout(r, 1400));
      const title = (document.querySelector('.modal-head h3') || {}).textContent || '';
      // One question at a time: an intro, then Next through each, Submit on the last.
      const intro = !!document.getElementById('sdcAsgStart');
      const steps = [];
      let form = null;
      if(intro){
        document.getElementById('sdcAsgStart').click();
        const pick = (sel) => { const el = document.querySelector('#sdcAsgForm ' + sel); el.checked = true; el.dispatchEvent(new Event('change', {bubbles: true})); };
        steps.push([...document.querySelectorAll('.sdc-asg-top span')].map(x => x.textContent.trim()).join(' · '));
        form = document.getElementById('sdcAsgForm');
        pick(`input[value="${b.right}"]`); document.getElementById('sdcAsgNext').click();
        steps.push([...document.querySelectorAll('.sdc-asg-top span')].map(x => x.textContent.trim()).join(' · '));
        pick('input[value="false"]'); document.getElementById('sdcAsgNext').click();
        steps.push([...document.querySelectorAll('.sdc-asg-top span')].map(x => x.textContent.trim()).join(' · '));
        const ta = document.querySelector('#sdcAsgForm textarea'); ta.value = 'Always the goal'; ta.dispatchEvent(new Event('input', {bubbles: true}));
        steps.push('next on last: ' + !!document.getElementById('sdcAsgNext') + ', submit: ' + !!document.getElementById('sdcAsgSubmit'));
        await sdcAssignSubmit();
      }
      const result = (document.getElementById('modalBody') || {}).textContent || '';
      closeModal();
      await new Promise(r => setTimeout(r, 300));
      const banner = (document.getElementById('sdcAssignBanner') || {}).textContent || '';
      navigate('sdcanalytics'); await new Promise(r => setTimeout(r, 200));
      const table = document.getElementById('sdcAnalyticsPeople');
      const rowE1 = table && [...table.querySelectorAll('tbody tr')].find(tr => tr.textContent.includes('ZZ Employee One'));
      const analytics = {title: document.getElementById('pageTitle') && document.getElementById('pageTitle').textContent, e1: rowE1 ? rowE1.textContent.replace(/\s+/g, ' ').trim() : '',
        mine: (document.body.textContent.match(/My Learning/) || []).length, nav: !!document.querySelector('.nav-item[onclick*="sdcanalytics"]')};
      openUserProfile('ZE1');
      const card = (document.getElementById('userProfileCard') || {}).textContent || '';
      closeModal();
      navigate('profile'); await new Promise(r => setTimeout(r, 150));
      const myProfile = /Learning Analytics/.test(document.getElementById('content').textContent);
      return {title, opened: !!form, steps, result: /You passed/.test(result), banner, analytics, card: /Learning Analytics/.test(card) && /Passed · 100%/.test(card), myProfile};
    }, built);
    if(!/📝/.test(ui.title) || !ui.opened || ui.steps.join('|') !== 'Question 1 of 3 · 0 answered|Question 2 of 3 · 1 answered|Question 3 of 3 · 2 answered|next on last: false, submit: true' || !ui.result || !/Passed with 100%/.test(ui.banner)) throw new Error('page: ' + JSON.stringify(ui) + ' dialogs: ' + JSON.stringify((t.dialogs || []).slice(-3)));
    if(ui.analytics.title !== 'Learning Analytics' || !ui.analytics.nav || !/ZZ Employee One/.test(ui.analytics.e1) || !/1 \/ 1/.test(ui.analytics.e1) || !ui.card || !ui.myProfile) throw new Error('analytics: ' + JSON.stringify(ui));
    return 'answers never reach the learner; locked until 100%; 0% then 100% (answers shown only after passing); 3rd attempt, other people and forged results refused; opens by itself at 100%, one question at a time; in Learning Analytics and on both profiles';
  });

  await t.step('Duplicate makes a draft copy; Delete takes a course out of the library', async () => {
    const r = await t.eval(async () => {
      window.confirm = () => true;
      const c = sdcCourses().find(x => x.title === 'ZZ Video Course');
      await sdcDuplicate(c.id);
      const copy = sdcCourses().find(x => x.title === 'ZZ Video Course (Copy)');
      const sharesVideo = copy && copy.modules[0].lessons[0].lmsVideoId === c.modules[0].lessons[0].lmsVideoId && !!c.modules[0].lessons[0].lmsVideoId;
      const ownIds = copy && copy.modules[0].lessons[0].id !== c.modules[0].lessons[0].id;
      await sdcDelete(copy.id);
      return {copyDraft: copy && copy.status, sharesVideo, ownIds, gone: !sdcCourse(copy.id)};
    });
    if(r.copyDraft !== 'Draft' || !r.sharesVideo || !r.ownIds || !r.gone) throw new Error(JSON.stringify(r));
    return 'copy is a Draft sharing the uploaded video with ids of its own; delete hides it';
  });

  await t.step('a learner’s page shows only the courses given to them, with no Add Course and no access controls', async () => {
    const ctx = await t.page.context().browser().newContext();
    const pg = await ctx.newPage();
    await pg.goto(t.base + '/login', {waitUntil: 'domcontentloaded'});
    await pg.fill('#email', 'zp1@zz.test'); await pg.fill('#password', ids.p1.password);
    await Promise.all([pg.waitForNavigation({waitUntil: 'domcontentloaded'}), pg.click('button[type=submit]')]);
    await require('../lib/ready')(pg);
    const v = await pg.evaluate(async (vid) => { navigate('skills'); await new Promise(r => setTimeout(r, 200));
      return {open: pageOpenToMe('skills'), cards: [...document.querySelectorAll('.sdc-card .sdc-title')].map(e => e.textContent).sort(),
        drafts: document.querySelectorAll('.sdc-chip.draft').length, add: !!document.querySelector('.sdc-head .sdc-btn.primary'),
        accessChips: document.querySelectorAll('.sdc-card .sdc-chip.dark').length,
        menu: [...document.querySelectorAll('.sdc-menu-list button')].map(b => b.textContent.trim().replace(/^\S+\s/, '')).filter((x, i, a) => a.indexOf(x) === i),
        sub: (document.querySelector('.sdc-head p') || {}).textContent }; });
    await ctx.close();
    const want = ['Consultative Client Conversations', 'Designing Client-Ready Reports', 'Financial Planning Foundations', 'Leading High-Performance Advisory Teams', 'SEBI & AMFI Compliance Essentials'];
    if(!v.open || JSON.stringify(v.cards) !== JSON.stringify(want) || v.drafts || v.add || v.accessChips || v.menu.length) throw new Error('partner page: ' + JSON.stringify(v));
    return '5 courses (incl. the one given to them by name), no drafts, no Add Course, no course menu';
  });
});
