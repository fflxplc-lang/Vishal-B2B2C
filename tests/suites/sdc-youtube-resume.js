/* SKILL CENTER — A YOUTUBE LESSON KEEPS PLAYING (03-12-2026).
   Reported: "when we play the video it is refreshing and starts from the beginning".
   A colleague's save redraws the open page. An uploaded video already held that redraw back;
   a YouTube player could not be seen into, so it was rebuilt and restarted at 0:00.
   Here the player's own messages (as YouTube sends them) are replayed into the page. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.step('a playing YouTube lesson holds back background redraws', async () => {
    const r = await t.eval(async () => {
      const c = sdcCourses().find(x => sdcLessons(x).some(y => (y.l.type || 'Video') === 'Video'));
      const lesson = sdcLessons(c).find(y => (y.l.type || 'Video') === 'Video').l;
      lesson.youtubeId = 'zzTestVid01';
      navigate('skills'); sdcOpen(c.id); await new Promise(z => setTimeout(z, 100));
      sdcGo(lesson.id); await new Promise(z => setTimeout(z, 200));
      const f = document.querySelector('#content iframe[data-sdc-yt]');
      if(!f) return {iframe: false};
      const src0 = f.getAttribute('src');
      const say = (info, event) => sdcYtMessage({origin: 'https://www.youtube-nocookie.com', source: f.contentWindow,
        data: JSON.stringify({event: event || 'infoDelivery', info})});
      // a stranger's message is ignored
      sdcYtMessage({origin: 'https://evil.example', source: f.contentWindow, data: JSON.stringify({event: 'infoDelivery', info: {playerState: 1}})});
      const strangerIgnored = !mediaPlaying();
      say({playerState: 1, currentTime: 125.4});
      const busy = mediaPlaying() && liveBusy();
      liveDraw();                                   // what a colleague's save does
      await new Promise(z => setTimeout(z, 100));
      const same = document.querySelector('#content iframe[data-sdc-yt]') === f;
      // a redraw the person causes themselves starts the new player where the old one was
      render(); await new Promise(z => setTimeout(z, 100));
      const f2 = document.querySelector('#content iframe[data-sdc-yt]');
      const src2 = f2 ? f2.getAttribute('src') : '';
      // paused: redraws are free again, and the next player waits at the same place
      sdcYtMessage({origin: 'https://www.youtube-nocookie.com', source: f2.contentWindow, data: JSON.stringify({event: 'onStateChange', info: 2})});
      const pausedFree = !mediaPlaying();
      render(); await new Promise(z => setTimeout(z, 50));
      const src3 = document.querySelector('#content iframe[data-sdc-yt]').getAttribute('src');
      live.pendingDraw = false;
      return {iframe: true, src0, strangerIgnored, busy, same, src2, pausedFree, src3};
    });
    if(!r.iframe) throw new Error('no YouTube player drawn');
    if(!/enablejsapi=1/.test(r.src0)) throw new Error('the player is not asked to report its state: ' + r.src0);
    if(!r.strangerIgnored) throw new Error('a message from another site was believed');
    if(!r.busy) throw new Error('playing, but the page does not count as busy');
    if(!r.same) throw new Error('a background redraw rebuilt the player');
    if(!/start=125/.test(r.src2) || !/autoplay=1/.test(r.src2)) throw new Error('after a redraw: ' + r.src2);
    if(!r.pausedFree) throw new Error('paused, but redraws still held');
    if(!/start=125/.test(r.src3) || /autoplay=1/.test(r.src3)) throw new Error('paused redraw: ' + r.src3);
    return 'playing → redraw held, same player; forced redraw resumes at 2:05 playing; paused → resumes at 2:05 paused';
  });
});
