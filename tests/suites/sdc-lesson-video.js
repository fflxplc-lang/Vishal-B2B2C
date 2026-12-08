/* A LESSON'S VIDEO, ADDED IN THE COURSE BUILDER (02-12-2026).

   Beside "No video yet" a lesson offers Choose from library, Paste video link
   and Upload video. A YouTube link and an uploaded file go into the Video
   Library and are chosen for the lesson; saved and published, the course plays
   them in the Skill Development Center. Synthetic data. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  t.expectConsole(/ERR_TUNNEL_CONNECTION_FAILED|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_PROXY_CONNECTION_FAILED/);

  await t.step('a new course: an empty video lesson offers library, link and upload', async () => {
    const r = await t.eval(async ()=>{
      navigate('settings', 'sdccourses'); await new Promise(z=>setTimeout(z, 300));
      sdcNewCourse(); await new Promise(z=>setTimeout(z, 200));
      const d = window._sdcDraft;
      d.title = 'ZZ Lesson Video Course'; d.category = 'Technical';
      if(!(d.modules || []).length) d.modules = [{id: uid('SDM'), title: 'One', lessons: []}];
      d.modules[0].lessons = [{id: 'ZZL1', title: 'ZZ Link lesson', type: 'Video', minutes: 5}, {id: 'ZZL2', title: 'ZZ Upload lesson', type: 'Video', minutes: 5}];
      sdcStepTo(2); await new Promise(z=>setTimeout(z, 200));
      const row = [...document.querySelectorAll('.sdc-blesson-vid')][0];
      return {buttons: row ? [...row.querySelectorAll('.sdc-btn')].map(b=>b.textContent.trim()) : []};
    });
    if(!r.buttons.some(x=>/Choose from library/.test(x)) || !r.buttons.some(x=>/Paste video link/.test(x)) || !r.buttons.some(x=>/Upload video/.test(x))) throw new Error(JSON.stringify(r));
    return r.buttons.join(' · ');
  });

  await t.step('Paste video link with a YouTube link puts it in the library and on the lesson', async () => {
    const r = await t.eval(async ()=>{
      sdcLesLinkAsk('ZZL1'); await new Promise(z=>setTimeout(z, 100));
      document.getElementById('sdcLinkAsk').value = 'https://www.youtube.com/watch?v=ZZvideo1234&t=3s';
      await sdcLesLinkSave('ZZL1', document.getElementById('sdcLinkAsk').value); await new Promise(z=>setTimeout(z, 200));
      const l = sdcLesFind('ZZL1').l;
      const lib = await (await fetch('/api/lms/videos', {headers: apiHeaders()})).json();
      return {l: {yt: l.youtubeId, id: l.lmsVideoId}, inLib: lib.videos.some(v=>v.id === l.lmsVideoId && v.kind === 'youtube'), modalOpen: document.getElementById('overlay').classList.contains('show')};
    });
    if(r.l.yt !== 'ZZvideo1234' || !r.inLib || r.modalOpen) throw new Error(JSON.stringify(r));
    return 'lesson → YouTube ' + r.l.yt + ', in the library';
  });

  await t.step('Upload video sends the file to the library and puts it on the lesson', async () => {
    const r = await t.eval(async ()=>{
      const file = new File([new Uint8Array(4096)], 'zz-upload.mp4', {type: 'video/mp4'});
      await sdcLesUpload('ZZL2', {files: [file], value: ''}); await new Promise(z=>setTimeout(z, 300));
      const l = sdcLesFind('ZZL2').l;
      const lib = await (await fetch('/api/lms/videos', {headers: apiHeaders()})).json();
      const v = lib.videos.find(x=>x.id === l.lmsVideoId);
      return {id: l.lmsVideoId, name: l.videoName, v: v && {status: v.status, size: v.size, mime: v.mime}, busy: Object.keys(sdcState().uploads).length};
    });
    if(!r.id || !r.v || r.v.status !== 'ready' || r.v.size !== 4096 || r.v.mime !== 'video/mp4' || r.busy) throw new Error(JSON.stringify(r));
    return 'uploaded (' + r.v.size + ' bytes) and chosen for the lesson: ' + r.name;
  });

  await t.step('published, the course plays both lessons in the Skill Development Center', async () => {
    const r = await t.eval(async ()=>{
      await sdcSaveCourse('Published'); await new Promise(z=>setTimeout(z, 300));
      const c = sdcCourses().find(x=>x.title === 'ZZ Lesson Video Course');
      navigate('skills'); await new Promise(z=>setTimeout(z, 200));
      sdcOpen(c.id); await new Promise(z=>setTimeout(z, 300));
      sdcGo('ZZL1'); await new Promise(z=>setTimeout(z, 200));
      const yt = (document.querySelector('.sdc-player iframe') || {}).src || '';
      sdcGo('ZZL2'); await new Promise(z=>setTimeout(z, 300));
      const vid = document.getElementById('sdcVideo');
      const out = {status: c.status, yt, video: !!vid, lmv: vid ? vid.dataset.lmv : ''};
      /* Back (02-12-2026) returns from the course to the list of courses */
      const back = document.getElementById('sdcBack');
      out.back = !!back;
      if(back){ back.click(); await new Promise(z=>setTimeout(z, 200)); }
      out.after = sdcState().mode; out.list = !!document.querySelector('.sdc-grid, .sdc-list, .sdc-empty');
      return out;
    });
    if(!r.back || r.after !== 'library' || !r.list) throw new Error('Back: ' + JSON.stringify(r));
    if(r.status !== 'Published' || !/youtube-nocookie\.com\/embed\/ZZvideo1234/.test(r.yt) || !r.video || !r.lmv) throw new Error(JSON.stringify(r));
    return 'YouTube lesson embedded; uploaded lesson in the page\'s own player; ← Back returns to the courses';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
