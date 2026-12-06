/* SKILL DEVELOPMENT CENTER — VIDEO QUALITY CHOSEN AT WATCH TIME.

   Like YouTube, a learner picks the quality while watching (Auto, the
   original, 720p, 480p, 360p). The original is never changed: it is only
   read, and smaller copies are made from it in the background with ffmpeg,
   kept here under the media folder (renditions/). A copy that would be no
   smaller than the original is not kept. A video in a format most browsers
   cannot play (HEVC / H.265 from a phone) also gets a copy at its own size in
   H.264, so it plays everywhere.

   One copy is made at a time, at low CPU priority, so the server stays
   responsive. CRM_SDC_QUALITIES=off turns it off; without ffmpeg on the
   server only the original is offered (the deploy script installs ffmpeg). */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const LADDER = [1080, 720, 480, 360];
const RATE = { 1080: '4000k', 720: '2200k', 480: '1000k', 360: '600k' };

function create({ dir, log }) {
  log = log || ((...a) => console.error(...a));
  const FFMPEG = process.env.CRM_FFMPEG || 'ffmpeg';
  const FFPROBE = process.env.CRM_FFPROBE || 'ffprobe';
  const off = /^(off|0|no|false)$/i.test(String(process.env.CRM_SDC_QUALITIES || ''));
  let can = false;
  if (!off) {
    try { can = spawnSync(FFMPEG, ['-version'], { timeout: 5000 }).status === 0 && spawnSync(FFPROBE, ['-version'], { timeout: 5000 }).status === 0; } catch (e) { can = false; }
    if (can) { try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { log('Video quality folder:', e.message); can = false; } }
  }

  const safe = (key) => String(key).replace(/[^A-Za-z0-9!_.-]/g, '_').slice(0, 220);
  const statePath = (key) => path.join(dir, safe(key) + '.json');
  const copyPath = (key, p) => path.join(dir, safe(key) + '-' + p + '.mp4');
  function readState(key) { try { return JSON.parse(fs.readFileSync(statePath(key), 'utf8')); } catch (e) { return null; } }
  function writeState(key, s) { try { fs.writeFileSync(statePath(key), JSON.stringify(s)); } catch (e) { log('Video quality state:', e.message); } }
  function forget(key) {
    LADDER.forEach((p) => { try { fs.unlinkSync(copyPath(key, p)); } catch (e) { /* none */ } });
    try { fs.unlinkSync(statePath(key)); } catch (e) { /* none */ }
  }

  function run(cmd, args, max) {
    return new Promise((resolve) => {
      let child, out = '', err = '';
      try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return resolve({ code: -1, out, err: e.message }); }
      try { os.setPriority(child.pid, 15); } catch (e) { /* not allowed: fine */ }
      const timer = setTimeout(() => child.kill('SIGKILL'), max);
      child.stdout.on('data', (d) => { if (out.length < 200000) out += d; });
      child.stderr.on('data', (d) => { if (err.length < 20000) err += d; });
      child.on('error', (e) => { err += e.message; });
      child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
    });
  }
  async function probe(input) {
    const r = await run(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,codec_name', '-of', 'json', input], 120000);
    let s = null; try { s = (JSON.parse(r.out).streams || [])[0]; } catch (e) { /* not json */ }
    if (!s || !s.width || !s.height) throw new Error('the video could not be read' + (r.err ? ': ' + r.err.trim().split('\n').pop().slice(0, 160) : ''));
    return { w: s.width, h: s.height, codec: String(s.codec_name || '') };
  }

  /* One copy at a time, whichever video asked first. */
  const queue = [];
  const busy = new Map();
  let running = false;
  function enqueue(key, job) {
    if (busy.has(key)) return;
    busy.set(key, true);
    queue.push({ key, job });
    pump();
  }
  async function pump() {
    if (running) return;
    const next = queue.shift();
    if (!next) return;
    running = true;
    try { await next.job(); } catch (e) { log('Video quality:', next.key, e.message); }
    busy.delete(next.key); running = false;
    pump();
  }

  /* src() is asked again before each copy: a OneDrive download address lasts about an hour, a long video's copies longer. */
  async function make(key, version, src, size) {
    let s = readState(key);
    if (!s || s.version !== version) { forget(key); s = { version, ready: [], skipped: [], at: new Date().toISOString() }; }
    try {
      const v = await probe((await src()).input);
      const short = Math.min(v.w, v.h), landscape = v.w >= v.h;
      const playable = /^(h264|vp8|vp9|av1)$/.test(v.codec);
      s.p = short; s.codec = v.codec;
      /* Smallest first: the copy a slow connection needs is ready soonest. */
      const want = LADDER.filter((p) => p < short - 20).reverse();
      if (!playable) { const own = LADDER.find((p) => p <= short + 20) || short; if (!want.includes(own)) want.push(own); s.compat = own; }
      s.pending = want.filter((p) => !s.ready.includes(p) && !s.skipped.includes(p));
      delete s.failed;
      writeState(key, s);
      for (const p of s.pending.slice()) {
        const out = copyPath(key, p), tmp = out + '.part.mp4';
        const input = (await src()).input;
        const r = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0?',
          '-vf', landscape ? 'scale=-2:' + p : 'scale=' + p + ':-2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26',
          '-maxrate', RATE[p] || '2200k', '-bufsize', (parseInt(RATE[p] || '2200', 10) * 2) + 'k', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', tmp], 2 * 3600 * 1000);
        s.pending = s.pending.filter((x) => x !== p);
        let got = 0; try { got = fs.statSync(tmp).size; } catch (e) { /* none */ }
        if (r.code !== 0 || !got) {
          try { fs.unlinkSync(tmp); } catch (e) { /* none */ }
          s.failed = 'ffmpeg could not make the ' + p + 'p copy' + (r.err ? ': ' + r.err.trim().split('\n').pop().slice(0, 160) : '');
        } else if (p !== s.compat && size && got >= size * 0.95) {
          /* No smaller than the original: offering it would save nobody anything. */
          fs.unlinkSync(tmp); s.skipped.push(p);
        } else {
          fs.renameSync(tmp, out); s.ready.push(p);
        }
        writeState(key, s);
      }
    } catch (e) {
      s.failed = e.message; s.pending = []; writeState(key, s);
    }
  }

  /* What a video offers now; the copies still missing are started. src() answers { input, version, size }. */
  async function status(key, src) {
    if (!can) return { ok: true, can: false, ready: [], pending: [], why: off ? 'Quality choice is switched off on this server.' : 'ffmpeg is not installed on the server, so only the original is offered.' };
    const { version, size } = await src();
    let s = readState(key);
    if (!s || s.version !== version || (!busy.has(key) && (s.pending || []).length)) {
      if (s && s.version !== version) forget(key);
      enqueue(key, () => make(key, version, src, size));
      s = (s && s.version === version) ? s : { version, ready: [], skipped: [] };
    }
    const ready = (s.ready || []).filter((p) => fs.existsSync(copyPath(key, p))).sort((a, b) => b - a);
    return { ok: true, can: true, source: s.p ? { p: s.p, codec: s.codec, playable: !s.compat } : null, ready,
      pending: busy.has(key) ? (s.pending && s.pending.length ? s.pending : ['…']) : [], compat: s.compat || null, failed: s.failed || null };
  }
  /* The file of a ready copy, or null. */
  function file(key, p) {
    p = Number(p);
    if (!can || !LADDER.includes(p)) return null;
    const f = copyPath(key, p);
    return fs.existsSync(f) ? f : null;
  }
  return { can, status, file, LADDER };
}

module.exports = { create, LADDER };
