/* SKILL DEVELOPMENT CENTER — A YOUTUBE LINK IN THE VIDEO LIBRARY (02-12-2026).

   Setup › Skill Development Center › Video Library takes a YouTube link as
   well as an uploaded file: it is listed with a YouTube badge, offered in a
   lesson's video picker, and plays in the lesson as YouTube's own player.
   A link that is not YouTube is refused. Synthetic data; nothing is fetched
   from YouTube. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  /* the test machine has no internet: YouTube's thumbnail and player cannot load here (they do on the real site) */
  t.expectConsole(/ERR_TUNNEL_CONNECTION_FAILED|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_PROXY_CONNECTION_FAILED/);
  let vid;

  await t.step('a link that is not a YouTube video is refused, with a message', async () => {
    t.expectConsole(/status of 400/);                       // the server's refusal, asked for on purpose
    const r = await t.eval(async ()=>{
      navigate('settings', 'sdcvideos'); await new Promise(z=>setTimeout(z, 300));
      document.getElementById('lmsUpYt').value = 'https://example.com/not-a-video';
      document.getElementById('lmsUpTitle').value = 'ZZ Not YouTube';
      await lmsAddYoutube(); await new Promise(z=>setTimeout(z, 200));
      const status = document.getElementById('lmsUpStatus').textContent;
      const api = await fetch('/api/lms/videos/link', {method: 'POST', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({title: 'x', url: 'https://vimeo.com/123'})});
      return {status, api: api.status};
    });
    if(!/YouTube video link/.test(r.status) || r.api !== 400) throw new Error(JSON.stringify(r));
    return 'refused on the page and by the server (400)';
  });

  await t.step('a YouTube link is added: listed with a YouTube badge, ready at once', async () => {
    const r = await t.eval(async ()=>{
      document.getElementById('lmsUpYt').value = 'https://youtu.be/dQw4w9WgXcQ?si=zz';
      document.getElementById('lmsUpTitle').value = 'ZZ YouTube Lesson';
      document.getElementById('lmsUpCat').value = 'ZZ Basics';
      await lmsAddYoutube(); await new Promise(z=>setTimeout(z, 500));
      const list = await (await fetch('/api/lms/videos', {headers: apiHeaders()})).json();
      const v = list.videos.find(x=>x.title === 'ZZ YouTube Lesson');
      const row = [...document.querySelectorAll('#lmsUpList tr')].find(tr=>/ZZ YouTube Lesson/.test(tr.textContent));
      return {v, status: document.getElementById('lmsUpStatus').textContent, badge: row ? row.textContent : ''};
    });
    if(!r.v || r.v.kind !== 'youtube' || r.v.youtubeId !== 'dQw4w9WgXcQ' || r.v.status !== 'ready' || r.v.size) throw new Error('record: ' + JSON.stringify(r.v));
    if(!/YouTube/.test(r.badge) || !/is added/.test(r.status)) throw new Error('list: ' + JSON.stringify(r));
    vid = r.v.id;
    return r.v.id + ' · ' + r.v.url;
  });

  await t.step('not yet in a course, it is shown in the Skill Development Center under Videos and plays there', async () => {
    const r = await t.eval(async (vid)=>{
      navigate('settings', 'sdcvideos'); await new Promise(z=>setTimeout(z, 500));
      const usage = ([...document.querySelectorAll('#lmsUpList tr')].find(tr=>/ZZ YouTube Lesson/.test(tr.textContent)) || {}).textContent || '';
      window._sdcLib = null; navigate('skills'); await new Promise(z=>setTimeout(z, 800));
      const card = document.querySelector(`.sdc-vcard[data-video="${vid}"]`);
      const sec = (document.getElementById('sdcVideos') || {}).innerText || '';
      if(!card) return {usage, sec, card: false};
      card.click(); await new Promise(z=>setTimeout(z, 200));
      const frame = document.querySelector('#modalBody iframe');
      const src = frame ? frame.getAttribute('src') : '';
      closeModal();
      return {usage, sec, card: true, src, thumb: (card.querySelector('img') || {}).src || ''};
    }, vid);
    if(!/Not in a course/.test(r.usage)) throw new Error('Setup does not say where it is watched: ' + r.usage);
    if(!r.card || !/Videos/.test(r.sec) || !/ZZ YouTube Lesson/.test(r.sec)) throw new Error('not in the Center: ' + JSON.stringify(r));
    if(r.src !== 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' || !/i\.ytimg\.com\/vi\/dQw4w9WgXcQ/.test(r.thumb)) throw new Error('player / thumbnail: ' + JSON.stringify(r));
    return 'Center › Videos shows it with its YouTube thumbnail and plays ' + r.src;
  });

  await t.step('a lesson that chooses it plays it as YouTube\'s player; play answers with the embed', async () => {
    const r = await t.eval(async (vid)=>{
      const lib = sdcLibrary(); await sdcLibLoad(true);
      const picked = sdcLibrary().videos.find(v=>v.id === vid);
      /* a draft course with one video lesson, the video chosen the way the picker does it */
      window._sdcDraft = {modules: [{lessons: [{id: uid('SDL'), title: '', type: 'Video'}]}]};
      sdcChooseVideo(0, 0, vid);
      const les = window._sdcDraft.modules[0].lessons[0];
      const c = {id: uid('SDC'), title: 'ZZ YouTube Course', status: 'Published', access: {mode: 'all'}, category: 'Technical', level: 'Beginner',
        modules: [{id: uid('SDM'), title: 'One', lessons: [les]}], createdAt: new Date().toISOString()};
      DB.sdcCourses = sdcAll().concat([c]); await save('sdcCourses');
      navigate('skills'); await new Promise(z=>setTimeout(z, 200));
      sdcOpen(c.id); await new Promise(z=>setTimeout(z, 300));
      const frame = document.querySelector('.sdc-player iframe');
      const play = await (await fetch('/api/lms/videos/' + vid + '/play', {headers: apiHeaders()})).json();
      const stream = (await fetch('/api/lms/videos/' + vid + '/stream', {headers: apiHeaders()})).status;
      return {picked: !!picked, les: {id: les.lmsVideoId, yt: les.youtubeId, name: les.videoName, title: les.title}, src: frame ? frame.getAttribute('src') : '', video: !!document.getElementById('sdcVideo'), play, stream};
    }, vid);
    if(!r.picked || r.les.yt !== 'dQw4w9WgXcQ' || r.les.id !== vid || r.les.title !== 'ZZ YouTube Lesson') throw new Error('lesson: ' + JSON.stringify(r.les));
    /* since 03-12-2026 the lesson player asks YouTube to report its state (enablejsapi) so a redraw does not restart it */
    if(!/^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/.test(r.src) || !/enablejsapi=1/.test(r.src) || r.video) throw new Error('player: ' + JSON.stringify(r));
    if(r.play.kind !== 'youtube' || r.play.youtubeId !== 'dQw4w9WgXcQ' || r.stream !== 404) throw new Error('server: ' + JSON.stringify(r));
    const after = await t.eval(async (vid)=>{ navigate('skills'); sdcHome && sdcHome(); await new Promise(z=>setTimeout(z, 300)); return !!document.querySelector(`.sdc-vcard[data-video="${vid}"]`); }, vid);
    if(after) throw new Error('once a course uses it, it should be watched in the course, not repeated under Videos');
    return 'embedded ' + r.src + '; play answers youtube; no file to stream';
  });

  await t.step('deleting the YouTube entry takes it out of the library', async () => {
    const n = await t.eval(async (vid)=>{
      const d = await fetch('/api/lms/videos/' + vid, {method: 'DELETE', headers: apiHeaders()});
      const list = await (await fetch('/api/lms/videos', {headers: apiHeaders()})).json();
      return d.status + ':' + list.videos.filter(x=>x.id === vid).length;
    }, vid);
    if(n !== '200:0') throw new Error(n);
    return 'deleted';
  });

  await t.step('nothing went wrong on the page', async () => {
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
