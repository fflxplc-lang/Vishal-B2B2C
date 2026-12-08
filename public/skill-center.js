/* =====================================================================
   SKILL DEVELOPMENT CENTER — the firm's video-first learning library.

   The route `skills` is for learning only (library and course); the
   builder and every management action are in Setup › Skill Development
   Center › Courses (renderSettingsSdcCourses). Originally one route with
   three faces:
     library   the courses this person has been given, as cards or rows,
               with search (title, tag, instructor), category pills,
               difficulty and status filters
     course    an overview banner, then the HTML5 video player beside the
               module / lesson playlist: thumbnails, durations, done /
               playing / unwatched / locked marks, Mark as Complete (and
               automatic completion when a video is watched to the end),
               Previous / Next, resuming where the learner stopped
     builder   + Add Course (or Edit): Basic info → Curriculum (upload a
               video straight into a lesson, or link one) → Access & Publish,
               with a live card preview the whole way

   Courses are videos with optional notes, takeaways and resources. There
   are no quizzes or tests.

   WHO SEES WHAT. Each course carries an access rule an admin or course
   manager sets (Access & Publish, or ⋯ › Manage Access): all employees and
   partners, employees only, partners only, or specific people. The server
   sends a learner only the published courses their rule lets in and will
   not stream a video from any other (skill-center-server.js). Admins and
   course managers see and manage everything, drafts included.

   Stores, read by loadAll() in index.html:
     sdcCourses   the courses, each with its modules and lessons
     sdcProgress  one row per person per course: lessons finished, the last
                  lesson, and where each video was left (userId owns it)
   VIDEOS come from the firm's video library: they are uploaded in Setup ›
   Import / Export & Backup › Import (to the private S3 bucket on AWS —
   lms-videos.js) and a lesson chooses one (lesson.lmsVideoId). The player
   asks the server for a short-lived signed link each time it opens a lesson;
   the server gives one only to somebody the course's access rule lets in.
   Thumbnails and covers are small images uploaded from the builder
   (/api/sdc/media/…, S3 on AWS). Styling is skill-center.css, scoped under .sdc.
   ===================================================================== */

const SDC_CATEGORIES = ['Technical', 'Communication', 'Leadership', 'Design', 'Compliance'];
const SDC_LEVELS = ['Beginner', 'Intermediate', 'Advanced'];
/* Lessons are videos first; a reading or a resource can sit beside them. */
const SDC_TYPES = {
  Video:    {label: 'Video',          icon: '▶'},
  Article:  {label: 'Reading',        icon: '📄'},
  Resource: {label: 'PDF / Resource', icon: '📎'},
};
const SDC_ACCESS = [
  /* Finowise BOSS has no partner platform (01-12-2026): "everyone" is every
     employee, and the employees-only / partners-only rules are not offered. */
  ['all',       'All employees',   'Everyone who signs in to BOSS.'],
  ['selected',  'Specific people', 'Only the people you pick below.'],
];
const SDC_COLORS = ['#164B5E', '#1E6B85', '#0E7490', '#047857', '#4D7C0F', '#B45309', '#F25C2A', '#BE185D', '#6D28D9', '#4338CA', '#334155'];
const SDC_ICONS = ['📈', '💬', '🧭', '🎨', '🛡️', '🧮', '📚', '🎯', '🤝', '💡', '🏦', '🧠', '📊', '🚀'];
const SDC_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'];
const SDC_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const SDC_VIDEO_MAX_MB = 1024;

/* ---------- reading the stores ---------- */
function sdcAll(){ return Array.isArray(DB.sdcCourses) ? DB.sdcCourses : []; }
function sdcCourses(){ return sdcAll().filter(c=>c && !c.deletedAt); }
function sdcCourse(id){ return sdcCourses().find(c=>c.id===id) || null; }
/* Who builds courses and decides who sees them: an admin, a company person
   with Manage Module Settings, or a partner on L7. The server holds the
   same rule (skill-center-server.js). */
function sdcMayManage(){
  if(typeof bossPartnerSide === 'function' && bossPartnerSide()) return false;
  return isAdmin() || (typeof canAdmin === 'function' && canAdmin('manageModuleSettings'));
}
function sdcAccessOf(c){
  const a = (c && c.access) || {};
  return {mode: SDC_ACCESS.some(x=>x[0]===a.mode) ? a.mode : 'all', users: Array.isArray(a.users) ? a.users : []};
}
/* Whether this person may open a course. The server has already left out
   the ones they may not; this keeps the page honest about it too. */
function sdcCanSee(c){
  if(!c || c.deletedAt) return false;
  // Managers see every course, drafts included, in Setup; in the Center itself
  // they see what is published, as everybody does.
  if(sdcMayManage()) return sdcInSetup() || c.status === 'Published';
  if(c.status !== 'Published') return false;
  const a = sdcAccessOf(c), u = me();
  const partner = typeof isPartnerMember === 'function' && isPartnerMember(u);
  if(a.mode === 'employees') return !partner;
  if(a.mode === 'partners') return partner;
  /* The server sends a learner a "specific people" course only when they
     are one of them, and leaves the list of names out (it is the manager's
     business): a course with no list here was given to this person. Reading
     the missing list as empty hid the course from exactly the people it was
     given to (found porting to Finowise BOSS, 01-12-2026). */
  if(a.mode === 'selected') return !(c.access && Array.isArray(c.access.users)) || a.users.indexOf(currentUser) >= 0;
  return true;
}
function sdcVisible(){ return sdcCourses().filter(sdcCanSee); }
function sdcAccessLabel(c){
  const a = sdcAccessOf(c);
  if(a.mode === 'selected') return a.users.length + (a.users.length === 1 ? ' person' : ' people');
  return {all: 'Everyone', employees: 'Everyone', partners: 'Everyone'}[a.mode];
}
function sdcType(l){ return SDC_TYPES[l && l.type] ? l.type : 'Article'; }
function sdcLessons(c){
  const out = [];
  (c && c.modules || []).forEach((m, mi)=>(m.lessons || []).forEach((l, li)=>out.push({l, m, mi, li})));
  return out;
}
function sdcStats(c){
  const ls = sdcLessons(c);
  return {modules: (c.modules || []).length, lessons: ls.length, videos: ls.filter(x=>sdcType(x.l)==='Video').length,
    minutes: ls.reduce((n, x)=>n + (Number(x.l.minutes) || 0), 0)};
}
function sdcDur(min){
  min = Math.round(Number(min) || 0);
  if(min < 60) return min + 'm';
  return Math.floor(min / 60) + 'h' + (min % 60 ? ' ' + (min % 60) + 'm' : '');
}
/* A video's length as the player shows it: 4:07, 1:02:30. */
function sdcClock(sec){
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}
function sdcLessonLen(l){ return l.videoSeconds ? sdcClock(l.videoSeconds) : sdcDur(l.minutes); }
function sdcMetaText(c){
  const s = sdcStats(c);
  return s.modules + ' Module' + (s.modules===1?'':'s') + ' • ' + s.lessons + ' Lesson' + (s.lessons===1?'':'s') + ' • ' + sdcDur(s.minutes);
}
/* A lesson's video: one chosen from the library (lmsVideoId), one kept in the firm's OneDrive (odItemId,
   08-12-2026), or — in older libraries — one uploaded straight into the lesson (videoId). */
function sdcHasVideo(l){ return !!(l && (l.lmsVideoId || l.odItemId || l.videoId)); }
function sdcMediaUrl(id){ return id ? '/api/sdc/media/' + encodeURIComponent(id) : ''; }
/* A video kept in OneDrive, streamed through BOSS (skill-center-server.js); the file never comes here. */
function sdcOdUrl(id){ return id ? '/api/sdc/od/' + encodeURIComponent(id) : ''; }
/* The picture a course shows: its own cover, else the first video's thumbnail. */
function sdcCoverUrl(c){
  if(c.coverId) return sdcMediaUrl(c.coverId);
  const v = sdcLessons(c).find(x=>x.l.posterId);
  return v ? sdcMediaUrl(v.l.posterId) : '';
}

/* ---------- progress, one row per person per course ---------- */
function sdcProgAll(){ return Array.isArray(DB.sdcProgress) ? DB.sdcProgress : (DB.sdcProgress = []); }
function sdcProg(courseId, create){
  const id = currentUser + '|' + courseId;
  let p = sdcProgAll().find(x=>x && x.id===id);
  if(!p && create){
    p = {id, userId: currentUser, courseId, done: {}, pos: {}, lastLessonId: '', startedAt: new Date().toISOString()};
    sdcProgAll().push(p);
  }
  return p || null;
}
function sdcIsDone(c, lessonId){ const p = sdcProg(c.id); return !!(p && p.done && p.done[lessonId]); }
function sdcPct(c){
  const ls = sdcLessons(c);
  if(!ls.length) return 0;
  const p = sdcProg(c.id);
  if(!p) return 0;
  return Math.round(100 * ls.filter(x=>p.done && p.done[x.l.id]).length / ls.length);
}
function sdcLearnState(c){
  const p = sdcProg(c.id), pct = sdcPct(c);
  if(pct >= 100) return 'Completed';
  if(p && (pct > 0 || p.lastLessonId)) return 'In Progress';
  return 'Not started';
}
/* A course set to unlock in order opens a lesson once every lesson before it is done. */
function sdcLocked(c, lessonId){
  if(!c.sequential) return false;
  const ls = sdcLessons(c);
  const i = ls.findIndex(x=>x.l.id===lessonId);
  return i > 0 && ls.slice(0, i).some(x=>!sdcIsDone(c, x.l.id));
}

/* ---------- small pieces ---------- */
function sdcHexRgb(hex){
  const h = String(hex || '#164B5E').replace('#', '');
  const n = parseInt(h.length===3 ? h.split('').map(x=>x+x).join('') : h, 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function sdcShade(hex, k){
  const [r, g, b] = sdcHexRgb(hex);
  const f = v => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
  return '#' + [f(r), f(g), f(b)].map(v=>v.toString(16).padStart(2, '0')).join('');
}
/* The course's colour, as the custom properties skill-center.css reads. */
function sdcVars(c){
  const col = (c && c.color) || SDC_COLORS[0];
  const [r, g, b] = sdcHexRgb(col);
  return `--c:${col};--c-2:${sdcShade(col, -0.35)};--c-soft:rgba(${r},${g},${b},.10);--c-line:rgba(${r},${g},${b},.24);--c-ink:${col}`;
}
function sdcInitials(name){ return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w=>w[0].toUpperCase()).join('') || '?'; }
function sdcLevelHtml(level){
  const n = Math.max(1, SDC_LEVELS.indexOf(level) + 1);
  return `<span class="sdc-level ${esc(level)}"><i>${[1,2,3].map(k=>`<b class="${k<=n?'on':''}"></b>`).join('')}</i>${esc(level || 'Beginner')}</span>`;
}
function sdcFmtBytes(n){
  n = Number(n) || 0;
  if(n >= 1073741824) return (n / 1073741824).toFixed(1) + ' GB';
  if(n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' KB';
}
const SDC_SVG = {
  search: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  grid: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  list: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/></svg>',
  chev: '<svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="m9 6 6 6-6 6"/></svg>',
  play: '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
  playSm: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
  side: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg>',
  upload: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 16V4M6 10l6-6 6 6"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>',
  lock: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M17 9h-1V7a4 4 0 0 0-8 0v2H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2Zm-7-2a2 2 0 0 1 4 0v2h-4Z"/></svg>',
  gear: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>',
  full: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  people: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/></svg>',
};
function sdcRing(pct){
  const r = 12, c = 2 * Math.PI * r, off = c * (1 - (pct || 0) / 100);
  return `<svg class="sdc-mod-ring" viewBox="0 0 30 30"><circle cx="15" cy="15" r="${r}" fill="none" stroke="var(--edge)" stroke-width="3"/>
    <circle cx="15" cy="15" r="${r}" fill="none" stroke="${pct>=100?'var(--ok)':'var(--c,var(--navy))'}" stroke-width="3" stroke-linecap="round"
      stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}" transform="rotate(-90 15 15)"/>
    <text x="15" y="18.5" text-anchor="middle" font-size="8.5" font-weight="700" fill="currentColor">${pct>=100?'✓':pct+'%'}</text></svg>`;
}
/* A lesson's notes: paragraphs, "## " headings, "- " bullets, "> " tips and **bold**. */
function sdcRich(text){
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const out = [];
  let list = null;
  String(text || '').split('\n').forEach(raw=>{
    const line = raw.trimEnd();
    if(/^\s*-\s+/.test(line)){ (list = list || []).push('<li>' + inline(line.replace(/^\s*-\s+/, '')) + '</li>'); return; }
    if(list){ out.push('<ul>' + list.join('') + '</ul>'); list = null; }
    if(!line.trim()) return;
    if(/^##\s+/.test(line)) out.push('<h3>' + inline(line.replace(/^##\s+/, '')) + '</h3>');
    else if(/^>\s?/.test(line)) out.push('<blockquote>' + inline(line.replace(/^>\s?/, '')) + '</blockquote>');
    else out.push('<p>' + inline(line) + '</p>');
  });
  if(list) out.push('<ul>' + list.join('') + '</ul>');
  return out.join('');
}

/* ---------- state ---------- */
/* TWO FACES. The Skill Development Center itself (route `skills`) is for
   learning only: browse, watch, track progress — no editing there, for
   anybody. Building and managing courses is Setup › Skill Development
   Center › Courses (renderSettingsSdcCourses). Each face keeps its own
   screen state, so building a course never moves the lesson somebody is
   watching. */
function sdcInSetup(){ return typeof currentView !== 'undefined' && currentView === 'settings' && typeof settingsTab !== 'undefined' && settingsTab === 'sdccourses'; }
function sdcManageHere(){ return sdcInSetup() && sdcMayManage(); }
function sdcState(){
  const k = sdcInSetup() ? '_sdcSetup' : '_sdc';
  if(!window[k]) window[k] = {mode: 'library', q: '', cat: 'All', level: '', status: 'All', layout: 'grid',
    courseId: null, lessonId: null, preview: false, side: true, open: {}, step: 1, expand: {}, uploads: {}, autoplay: false};
  return window[k];
}

/* =====================================================================
   THE ROUTE
   ===================================================================== */
function viewSkillCenter(){
  const S = sdcState();
  // navigate('skills', courseId) opens that course — if it is one they were given.
  if(window._sdcArg){ const id = window._sdcArg; window._sdcArg = null; if(sdcCourse(id) && sdcCanSee(sdcCourse(id))) sdcOpenState(id); }
  if(S.mode === 'builder' && window._sdcDraft) return `<div class="sdc">${sdcBuilderHtml()}</div>`;
  if(S.mode === 'course' && sdcCourse(S.courseId) && sdcCanSee(sdcCourse(S.courseId))){
    setTimeout(sdcWirePlayer, 0);
    return `<div class="sdc">${sdcCourseHtml(sdcCourse(S.courseId))}</div>`;
  }
  S.mode = 'library';
  return `<div class="sdc">${sdcLibraryHtml()}</div>`;
}
function sdcHome(){ const S = sdcState(); S.mode = 'library'; S.courseId = null; S.preview = false; window._sdcDraft = null; render(); }

/* =====================================================================
   LIBRARY
   ===================================================================== */
function sdcFiltered(){
  const S = sdcState(), q = S.q.trim().toLowerCase();
  return sdcVisible().filter(c=>{
    if(S.cat !== 'All' && c.category !== S.cat) return false;
    if(S.level && c.level !== S.level) return false;
    if(S.status === 'Published' && c.status !== 'Published') return false;
    if(S.status === 'Draft' && c.status !== 'Draft') return false;
    if(S.status === 'In Progress' && sdcLearnState(c) !== 'In Progress') return false;
    if(S.status === 'Completed' && sdcLearnState(c) !== 'Completed') return false;
    if(q){
      const hay = [c.title, c.subtitle, (c.tags || []).join(' '), c.instructor && c.instructor.name, c.category].join(' ').toLowerCase();
      if(!q.split(/\s+/).every(w=>hay.indexOf(w) >= 0)) return false;
    }
    return true;
  }).sort((a, b)=>{
    // What somebody is in the middle of comes first, then the newest.
    const w = c => sdcLearnState(c) === 'In Progress' ? 0 : 1;
    return w(a) - w(b) || String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
  });
}
function sdcLibraryHtml(){
  const S = sdcState();
  const all = sdcVisible();
  const pub = all.filter(c=>c.status==='Published');
  const inProg = pub.filter(c=>sdcLearnState(c)==='In Progress').length;
  const done = pub.filter(c=>sdcLearnState(c)==='Completed').length;
  const videos = pub.reduce((n, c)=>n + sdcStats(c).videos, 0);
  const count = k => all.filter(c=>k==='All' || c.category===k).length;
  const statuses = ['All', 'Published', 'Draft', 'In Progress', 'Completed'].filter(s=>sdcManageHere() || s !== 'Draft');
  return `
    <div class="sdc-head">
      <div><h1>Skill Development Center</h1><p>${sdcManageHere() ? 'Browse, manage, and learn structured skill courses.' : 'The courses assigned to you — watch, learn, and track your progress.'}</p></div>
      <div class="sdc-head-actions">
        <label class="sdc-search">${SDC_SVG.search}<input id="sdcSearch" type="search" placeholder="Search courses by title, tag, or instructor" value="${esc(S.q)}"
          oninput="sdcSearch(this.value)" aria-label="Search courses"></label>
        ${sdcManageHere() ? `<button class="sdc-btn primary" onclick="sdcNewCourse()">+ Add Course</button>` : ''}
      </div>
    </div>
    ${all.length ? `<div class="sdc-stats">
      <div class="sdc-stat"><b>${pub.length}</b><span>${sdcManageHere() ? 'Published courses' : 'Courses for you'}</span></div>
      <div class="sdc-stat"><b>${inProg}</b><span>In progress</span></div>
      <div class="sdc-stat"><b>${done}</b><span>Completed</span></div>
      <div class="sdc-stat"><b>${videos}</b><span>Video lessons</span></div>
    </div>` : ''}
    ${all.length ? `<div class="sdc-filters">
      <div class="sdc-pills" role="tablist">${['All'].concat(SDC_CATEGORIES).map(k=>`<button class="sdc-pill ${S.cat===k?'on':''}" role="tab" aria-selected="${S.cat===k}"
        onclick="sdcSet('cat','${k}')">${esc(k)}<span class="n">${count(k)}</span></button>`).join('')}</div>
      <div class="sdc-controls">
        <select class="sdc-select" aria-label="Difficulty" onchange="sdcSet('level', this.value)">
          <option value="">All levels</option>${SDC_LEVELS.map(l=>`<option ${S.level===l?'selected':''}>${l}</option>`).join('')}</select>
        <select class="sdc-select" aria-label="Status" onchange="sdcSet('status', this.value)">
          ${statuses.map(s=>`<option value="${s}" ${S.status===s?'selected':''}>${s==='All'?'All statuses':s}</option>`).join('')}</select>
        <div class="sdc-toggle" role="group" aria-label="Layout">
          <button class="${S.layout==='grid'?'on':''}" title="Grid view" aria-label="Grid view" onclick="sdcSet('layout','grid')">${SDC_SVG.grid}</button>
          <button class="${S.layout==='list'?'on':''}" title="List view" aria-label="List view" onclick="sdcSet('layout','list')">${SDC_SVG.list}</button>
        </div>
      </div>
    </div>` : ''}
    <div id="sdcResults">${sdcResultsHtml()}</div>
    ${sdcStandaloneHtml()}`;
}
/* VIDEOS NOT IN A COURSE, IN THE CENTER (02-12-2026). Reported: two YouTube videos added to the Video
   Library "not added in skill development center". A library video only appeared once a course lesson
   used it, and nothing said so. Now every library video no course uses is shown here, under Videos, to
   whoever its "Who can watch" lets in (the server lists only those), and plays at once. A video a course
   uses is watched inside that course, under the course's access rule, and is not repeated here. */
function sdcUsedVideoIds(){
  const used = new Set();
  sdcAll().forEach(c=>{ if(c && !c.deletedAt) (c.modules || []).forEach(m=>(m.lessons || []).forEach(l=>{ if(l && l.lmsVideoId) used.add(l.lmsVideoId); })); });
  return used;
}
function sdcStandaloneVideos(){
  const used = sdcUsedVideoIds(), q = String(sdcState().q || '').trim().toLowerCase();
  return sdcLibrary().videos.filter(v=>!used.has(v.id) && (!q || [v.title, v.category, v.description].join(' ').toLowerCase().indexOf(q) >= 0));
}
function sdcVideoThumb(v){
  if(v.kind === 'youtube' && v.youtubeId) return 'https://i.ytimg.com/vi/' + encodeURIComponent(v.youtubeId) + '/mqdefault.jpg';
  return v.posterId ? sdcMediaUrl(v.posterId) : '';
}
function sdcStandaloneHtml(){
  const list = sdcStandaloneVideos();
  if(!list.length) return '';
  return `<div class="sdc-vsec" id="sdcVideos">
    <div class="sdc-vsec-head"><h2>Videos</h2><p class="muted">Videos from the library that are not part of a course${sdcMayManage() ? ' — add one to a course in Setup › Skill Development Center › Courses' : ''}.</p></div>
    <div class="sdc-vgrid">${list.map(v=>{ const th = sdcVideoThumb(v); return `<button type="button" class="sdc-vcard" onclick="sdcWatchVideo('${esc(v.id)}')" data-video="${esc(v.id)}">
      <span class="sdc-vthumb">${th ? `<img src="${esc(th)}" alt="" loading="lazy">` : ''}<span class="sdc-vplay">${SDC_SVG.playSm || '▶'}</span>${v.durationSec ? `<span class="len">${esc(sdcClock(v.durationSec))}</span>` : ''}${v.kind === 'youtube' ? '<span class="yt">YouTube</span>' : ''}</span>
      <span class="sdc-vbody"><b>${esc(v.title)}</b>${v.category ? `<span class="muted">${esc(v.category)}</span>` : ''}${v.description ? `<span class="sdc-vdesc">${esc(v.description)}</span>` : ''}</span></button>`; }).join('')}</div></div>`;
}
async function sdcWatchVideo(id){
  const v = sdcLibrary().videos.find(x=>x.id === id);
  if(!v) return;
  if(v.kind === 'youtube' && v.youtubeId){
    openModal(esc(v.title), `<div class="sdc"><div class="sdc-player"><iframe src="https://www.youtube-nocookie.com/embed/${esc(v.youtubeId)}" title="${esc(v.title)}" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>
      ${v.description ? `<p class="small-note" style="margin-top:10px">${esc(v.description)}</p>` : ''}</div>`, `<button class="btn" onclick="closeModal()">Close</button>`, {wide: true});
    return;
  }
  openModal(esc(v.title), `<div class="sdc"><div class="sdc-player" id="sdcWatchBox"><div class="sdc-player-empty"><b>Loading the video…</b></div></div>
    ${v.description ? `<p class="small-note" style="margin-top:10px">${esc(v.description)}</p>` : ''}</div>`, `<button class="btn" onclick="closeModal()">Close</button>`, {wide: true});
  try {
    const url = await sdcSignedUrl(id);
    const box = document.getElementById('sdcWatchBox');
    if(box) box.innerHTML = `<video controls playsinline autoplay controlslist="nodownload" oncontextmenu="return false" src="${esc(url)}" ${v.posterId ? `poster="${esc(sdcMediaUrl(v.posterId))}"` : ''}></video>`;
  } catch(e){
    const box = document.getElementById('sdcWatchBox');
    if(box) box.innerHTML = `<div class="sdc-player-empty"><b>This video cannot be played</b><span>${esc(e.message)}</span></div>`;
  }
}
function sdcResultsHtml(){
  const S = sdcState(), list = sdcFiltered();
  if(!sdcVisible().length){
    return sdcMayManage()
      ? `<div class="sdc-empty"><div class="sdc-empty-art">🎬</div><h3>No published courses yet</h3>
          <p>Courses are built and published in <a href="javascript:void(0)" onclick="navigate('settings','sdccourses')">Setup › Skill Development Center › Courses</a>.</p></div>`
      : `<div class="sdc-empty"><div class="sdc-empty-art">🎓</div><h3>No courses assigned to you yet</h3>
          <p>When your admin gives you access to a course it appears here, ready to watch.</p></div>`;
  }
  if(!list.length){
    return `<div class="sdc-empty"><div class="sdc-empty-art">🔍</div><h3>No courses match</h3>
      <p>Nothing in the library fits ${S.q ? '“' + esc(S.q) + '” and ' : ''}these filters.</p>
      <button class="sdc-btn" onclick="sdcClearFilters()">Clear search and filters</button></div>`;
  }
  const head = `<p class="sdc-count">${list.length} course${list.length===1?'':'s'}</p>`;
  if(S.layout === 'list') return head + `<div class="sdc-list">${list.map(sdcRowHtml).join('')}</div>`;
  return head + `<div class="sdc-grid">${list.map(c=>sdcCardHtml(c)).join('')}</div>`;
}
function sdcMenuHtml(c){
  // The Center itself offers no course actions; they are in Setup › Courses.
  if(!sdcManageHere()) return '';
  const items = [['👁', 'Preview', `sdcOpen('${c.id}', true)`]];
  if(sdcManageHere()) items.unshift(['✏️', 'Edit', `sdcEdit('${c.id}')`], ['👥', 'Manage Access', `sdcManageAccess('${c.id}')`]);
  if(sdcManageHere()) items.push(['⧉', 'Duplicate', `sdcDuplicate('${c.id}')`], ['🗑', 'Delete', `sdcDelete('${c.id}')`, 'danger']);
  return `<details class="sdc-menu" onclick="event.stopPropagation()" ontoggle="sdcMenuToggle(this)"><summary aria-label="Course actions">⋯</summary>
    <div class="sdc-menu-list">${items.map(([i, l, fn, cls])=>`<button class="${cls||''}" onclick="event.stopPropagation(); this.closest('details').open=false; ${fn}">${i} ${l}</button>`).join('')}</div></details>`;
}
function sdcMenuToggle(el){ if(el.open) document.querySelectorAll('.sdc-menu[open]').forEach(d=>{ if(d !== el) d.open = false; }); }
function sdcActionHtml(c){
  const st = sdcLearnState(c), pct = sdcPct(c);
  if(c.status === 'Draft' && !sdcLessons(c).length && sdcManageHere()) return `<span style="flex:1"></span><button class="sdc-btn sm" onclick="event.stopPropagation(); sdcEdit('${c.id}')">Continue building</button>`;
  if(st === 'In Progress') return `<div class="sdc-progress"><div class="sdc-progress-top"><span>Progress</span><b>${pct}%</b></div>
    <div class="sdc-bar"><i style="width:${pct}%"></i></div></div><button class="sdc-btn sm primary" onclick="event.stopPropagation(); sdcOpen('${c.id}')">Resume</button>`;
  if(st === 'Completed' && sdcAssignOf(c) && !sdcInSetup()){
    const best = sdcAssignBest(c);
    if(best && best.passed) return `<span class="sdc-chip done">✓ Passed ${best.pct}%</span><span style="flex:1"></span><button class="sdc-btn sm" onclick="event.stopPropagation(); sdcOpen('${c.id}')">Open Course</button>`;
    if(sdcAssignLeft(c) === 0) return `<span class="sdc-chip">Assignment ${best ? best.pct + '%' : ''} · no attempts left</span><span style="flex:1"></span><button class="sdc-btn sm" onclick="event.stopPropagation(); sdcOpen('${c.id}')">Open Course</button>`;
    return `<span class="sdc-chip done">✓ Completed</span><span style="flex:1"></span><button class="sdc-btn sm primary" onclick="event.stopPropagation(); sdcAssignOpen('${c.id}')">Take Assignment</button>`;
  }
  if(st === 'Completed') return `<span class="sdc-chip done">✓ Completed</span><span style="flex:1"></span><button class="sdc-btn sm" onclick="event.stopPropagation(); sdcOpen('${c.id}')">Open Course</button>`;
  return `<span style="flex:1"></span><button class="sdc-btn sm primary" onclick="event.stopPropagation(); sdcOpen('${c.id}')">Start Learning</button>`;
}
function sdcCoverHtml(c, cls){
  const url = sdcCoverUrl(c), s = sdcStats(c);
  return `<div class="${cls || 'sdc-cover'} ${url ? 'has-img' : ''}">
    ${url ? `<img src="${esc(url)}" alt="" loading="lazy" onerror="this.remove()">` : `<div class="sdc-cover-icon">${esc(c.icon || '📚')}</div>`}
    ${s.videos ? `<span class="sdc-cover-play" aria-hidden="true">${SDC_SVG.play}</span><span class="sdc-cover-len">${SDC_SVG.playSm} ${s.videos} video${s.videos===1?'':'s'} · ${sdcDur(s.minutes)}</span>` : ''}
  </div>`;
}
function sdcCardHtml(c, opts){
  opts = opts || {};
  const ins = c.instructor || {};
  return `<article class="sdc-card" style="${sdcVars(c)}" tabindex="0" ${opts.preview ? '' : `onclick="sdcOpen('${c.id}')" onkeydown="if(event.key==='Enter') sdcOpen('${c.id}')"`}
      aria-label="${esc(c.title || 'Untitled course')}">
    <div class="sdc-cover-wrap">${sdcCoverHtml(c)}
      <div class="sdc-badges"><span class="sdc-chip">${esc(c.category || 'Technical')}</span>${c.status==='Draft' ? '<span class="sdc-chip draft">Draft</span>' : ''}
        ${sdcManageHere() ? `<span class="sdc-chip dark" title="Who can open it">${SDC_SVG.people} ${esc(sdcAccessLabel(c))}</span>` : ''}</div>
      ${opts.preview ? '' : sdcMenuHtml(c)}</div>
    <div class="sdc-body">
      <div>${sdcLevelHtml(c.level)}</div>
      <h3 class="sdc-title">${esc(c.title || 'Untitled course')}</h3>
      <p class="sdc-desc">${esc(c.subtitle || c.description || 'Add a short description so learners know what they will get out of it.')}</p>
      <div class="sdc-meta">${esc(sdcMetaText(c))}</div>
      ${ins.name ? `<div class="sdc-instructor"><span class="sdc-avatar">${esc(sdcInitials(ins.name))}</span>${esc(ins.name)}</div>` : ''}
      <div class="sdc-foot">${opts.preview ? `<span style="flex:1"></span><span class="sdc-btn sm primary">Start Learning</span>` : sdcActionHtml(c)}</div>
    </div>
  </article>`;
}
function sdcRowHtml(c){
  const st = sdcLearnState(c), pct = sdcPct(c);
  return `<div class="sdc-list-row" style="${sdcVars(c)}" onclick="sdcOpen('${c.id}')" tabindex="0" onkeydown="if(event.key==='Enter') sdcOpen('${c.id}')">
    ${sdcCoverHtml(c, 'sdc-thumb')}
    <div><h3 class="sdc-title">${esc(c.title)} ${c.status==='Draft' ? '<span class="sdc-chip draft">Draft</span>' : ''}</h3><p class="sdc-desc">${esc(c.subtitle || '')}</p></div>
    <div class="hide-sm"><div class="sdc-meta">${esc(c.category)} <span class="dot">•</span> ${sdcLevelHtml(c.level)}${sdcManageHere() ? ` <span class="dot">•</span> ${esc(sdcAccessLabel(c))}` : ''}</div>
      <div class="sdc-meta" style="margin-top:4px">${esc(sdcMetaText(c))}</div></div>
    <div class="hide-sm">${st==='Not started' ? `<span class="muted" style="font-size:12.5px">Not started</span>` : `<div class="sdc-progress"><div class="sdc-progress-top"><span>${st}</span><b>${pct}%</b></div><div class="sdc-bar"><i style="width:${pct}%"></i></div></div>`}</div>
    <div style="display:flex;gap:6px;align-items:center">${sdcMenuHtml(c)}</div>
  </div>`;
}
/* Search redraws only the results, so the box keeps its focus and caret. */
function sdcSearch(v){
  sdcState().q = v;
  const el = document.getElementById('sdcResults');
  if(el) el.innerHTML = sdcResultsHtml(); else render();
}
function sdcSet(k, v){ sdcState()[k] = v; render(); }
function sdcClearFilters(){ Object.assign(sdcState(), {q: '', cat: 'All', level: '', status: 'All'}); render(); }

/* =====================================================================
   COURSE: overview banner, video player, playlist
   ===================================================================== */
function sdcOpenState(id, preview){
  const S = sdcState(), c = sdcCourse(id);
  if(!c) return;
  S.mode = 'course'; S.courseId = id; S.preview = !!preview;
  const ls = sdcLessons(c), p = sdcProg(id);
  const resume = p && p.lastLessonId && ls.find(x=>x.l.id===p.lastLessonId);
  const firstOpen = ls.find(x=>!sdcIsDone(c, x.l.id) && !sdcLocked(c, x.l.id));
  S.lessonId = (resume || firstOpen || ls[0] || {l: {}}).l.id || null;
  S.open = {};
  const cur = ls.find(x=>x.l.id===S.lessonId);
  (c.modules || []).forEach((m, i)=>{ S.open[m.id] = cur ? cur.m.id === m.id : i === 0; });
}
function sdcOpen(id, preview){
  const c = sdcCourse(id);
  if(!c || !sdcCanSee(c)){ alert('That course has not been assigned to you.'); return; }
  sdcOpenState(id, preview);
  // From Setup a course opens there (as a preview); anywhere else, in the Center.
  if(typeof currentView !== 'undefined' && currentView !== 'skills' && !sdcInSetup()) navigate('skills');
  else render();
  try { window.scrollTo({top: 0}); } catch(e){}
}
function sdcCourseHtml(c){
  const S = sdcState(), ins = c.instructor || {}, pct = sdcPct(c), st = sdcLearnState(c);
  const ls = sdcLessons(c);
  const cur = ls.find(x=>x.l.id===S.lessonId) || ls[0];
  const cta = !ls.length ? '' : st === 'Not started' ? 'Start Course' : st === 'Completed' ? 'Watch Again' : 'Continue Learning';
  return `<div style="${sdcVars(c)}">
    ${S.preview ? `<div class="sdc-preview-bar"><span>👁 <b>Preview</b> — you are seeing this course as a learner would. Nothing you watch here is recorded.</span>
      <button class="sdc-btn sm" onclick="sdcOpen('${c.id}')">Exit preview</button></div>` : ''}
    <div class="sdc-backrow">
      <!-- 02-12-2026: back to where the course was opened from — the Center's courses, or Setup › Courses for a preview -->
      <button class="sdc-btn sm sdc-back" id="sdcBack" onclick="sdcHome()" title="${sdcInSetup() ? 'Back to Setup › Courses' : 'Back to all courses'}">← Back</button>
      <nav class="sdc-crumbs" aria-label="Breadcrumb"><a onclick="sdcHome()">Skill Development Center</a><span>›</span>
      <a onclick="sdcState().cat='${esc(c.category)}'; sdcHome()">${esc(c.category)}</a><span>›</span><b>${esc(c.title)}</b></nav></div>
    <section class="sdc-hero">
      <div class="sdc-hero-top"><span class="sdc-chip">${esc(c.icon || '📚')} ${esc(c.category)}</span><span class="sdc-chip">${esc(c.level || 'Beginner')}</span>
        ${c.status==='Draft' ? '<span class="sdc-chip draft">Draft</span>' : ''}${c.sequential ? `<span class="sdc-chip dark">${SDC_SVG.lock} Lessons unlock in order</span>` : ''}
        ${sdcManageHere() ? `<span class="sdc-chip dark">${SDC_SVG.people} ${esc(sdcAccessLabel(c))}</span>` : ''}</div>
      <h1>${esc(c.title)}</h1>
      <p>${esc(c.description || c.subtitle || '')}</p>
      <div class="sdc-hero-meta">
        ${ins.name ? `<div class="who"><span class="sdc-avatar lg">${esc(sdcInitials(ins.name))}</span><div><b>${esc(ins.name)}</b><span>${esc(ins.title || 'Instructor')}</span></div></div><span class="sep"></span>` : ''}
        <div><b>${esc(sdcMetaText(c))}</b></div><span class="sep"></span>
        <div>Last updated ${esc(fmtDate(c.updatedAt || c.createdAt))}</div>
      </div>
      <div class="sdc-hero-foot">
        <div class="sdc-hero-progress sdc-progress"><div class="sdc-progress-top"><span>${S.preview ? 'Your progress (not changed in preview)' : 'Your progress'}</span><b>${pct}%</b></div>
          <div class="sdc-bar lg"><i style="width:${pct}%"></i></div></div>
        ${cta ? `<button class="sdc-btn light" onclick="sdcContinue()">${cta} →</button>` : ''}
        ${sdcManageHere() ? `<button class="sdc-btn glass" onclick="sdcEdit('${c.id}')">✏️ Edit course</button><button class="sdc-btn glass" onclick="sdcManageAccess('${c.id}')">👥 Manage Access</button>` : ''}
      </div>
    </section>
    <div id="sdcAssignBanner">${sdcAssignBannerHtml(c)}</div>
    ${ls.length ? `<div class="sdc-learn ${S.side ? '' : 'no-side'}" id="sdcLearn">
      <div id="sdcViewer">${sdcViewerHtml(c, cur)}</div>
      ${sdcSyllabusHtml(c)}
    </div>` : `<div class="sdc-empty"><div class="sdc-empty-art">🎬</div><h3>No lessons yet</h3><p>This course has no videos yet.</p>
      ${sdcManageHere() ? `<button class="sdc-btn primary" onclick="sdcEdit('${c.id}', 2)">Add videos to the curriculum</button>` : ''}</div>`}
  </div>`;
}
function sdcContinue(){
  const S = sdcState(), c = sdcCourse(S.courseId);
  const ls = sdcLessons(c);
  const next = ls.find(x=>!sdcIsDone(c, x.l.id) && !sdcLocked(c, x.l.id)) || ls[0];
  if(next) sdcGo(next.l.id);
  setTimeout(()=>{ const el = document.getElementById('sdcViewer'); if(el) el.scrollIntoView({behavior: 'smooth', block: 'start'}); }, 30);
}
/* A lesson's small picture in the playlist: its thumbnail, or the course colour with its type. */
function sdcThumbHtml(l, extra){
  const poster = l.posterId ? sdcMediaUrl(l.posterId) : '';
  return `<span class="sdc-lthumb ${poster ? 'has-img' : ''}">${poster ? `<img src="${esc(poster)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
    <span class="ico">${sdcType(l)==='Video' ? SDC_SVG.playSm : (SDC_TYPES[sdcType(l)].icon)}</span>${extra || ''}</span>`;
}
function sdcSyllabusHtml(c){
  const S = sdcState(), ls = sdcLessons(c);
  const doneN = ls.filter(x=>sdcIsDone(c, x.l.id)).length;
  return `<aside class="sdc-syllabus" id="sdcSyllabus" aria-label="Course playlist">
    <div class="sdc-syl-head"><div><h3>Course content</h3><span>${doneN} of ${ls.length} lessons complete · ${sdcDur(sdcStats(c).minutes)}</span></div>
      <button class="sdc-ibtn" title="Hide course content" aria-label="Hide course content" onclick="sdcSet('side', false)">✕</button></div>
    <div class="sdc-syl-body">${(c.modules || []).map((m, mi)=>{
      const mls = m.lessons || [];
      const md = mls.filter(l=>sdcIsDone(c, l.id)).length;
      const mpct = mls.length ? Math.round(100 * md / mls.length) : 0;
      const open = !!S.open[m.id];
      return `<div class="sdc-mod ${open ? 'open' : ''}">
        <button class="sdc-mod-head" aria-expanded="${open}" onclick="sdcToggleModule('${m.id}')">${SDC_SVG.chev}
          <span class="t"><b>Module ${mi + 1}: ${esc(m.title || 'Untitled module')}</b><span>${mls.length} lesson${mls.length===1?'':'s'} • ${sdcDur(mls.reduce((n, l)=>n + (Number(l.minutes) || 0), 0))}</span></span>
          ${sdcRing(mpct)}</button>
        <div class="sdc-lessons">${mls.map(l=>{
          const done = sdcIsDone(c, l.id), active = l.id === S.lessonId, locked = !done && sdcLocked(c, l.id);
          const mark = done ? '<span class="sdc-lmark done" title="Completed">✓</span>' : locked ? `<span class="sdc-lmark lock" title="Locked">${SDC_SVG.lock}</span>` : '';
          return `<button class="sdc-les ${active ? 'active' : ''} ${locked ? 'locked' : ''} ${done ? 'is-done' : ''}" onclick="sdcGo('${l.id}')" aria-current="${active}">
            ${sdcThumbHtml(l, mark + `<span class="len">${esc(sdcLessonLen(l))}</span>`)}
            <span class="nm">${active ? '<small class="now">Now playing</small>' : ''}${esc(l.title || 'Untitled lesson')}<small>${esc(SDC_TYPES[sdcType(l)].label)}${done ? ' · Completed' : ''}</small></span></button>`;
        }).join('') || '<div class="muted" style="font-size:12.5px;padding:6px 14px">No lessons in this module yet.</div>'}</div>
      </div>`;
    }).join('')}</div>
  </aside>`;
}
function sdcToggleModule(id){ const S = sdcState(); S.open[id] = !S.open[id]; sdcRedrawSide(); }
/* The playlist redraws on its own, so a playing video is not interrupted. */
function sdcRedrawSide(){
  const S = sdcState(), c = sdcCourse(S.courseId);
  const el = document.getElementById('sdcSyllabus');
  if(!c || !el){ render(); return; }
  el.outerHTML = sdcSyllabusHtml(c);
}
function sdcGo(lessonId, autoplay){
  const S = sdcState(), c = sdcCourse(S.courseId);
  if(!c) return;
  sdcSavePos();
  S.lessonId = lessonId;
  S.autoplay = !!autoplay;
  const x = sdcLessons(c).find(y=>y.l.id===lessonId);
  if(x) S.open[x.m.id] = true;
  // Opening a lesson is where the learner is: remembered, unless previewing or locked.
  if(!S.preview && x && !(sdcLocked(c, lessonId) && !sdcManageHere())){
    const p = sdcProg(c.id, true);
    if(p.lastLessonId !== lessonId){ p.lastLessonId = lessonId; p.updatedAt = new Date().toISOString(); save('sdcProgress'); }
  }
  // Only the player and the playlist change: no jump back to the top of the page.
  const v = document.getElementById('sdcViewer');
  if(v && x){
    v.innerHTML = sdcViewerHtml(c, x);
    sdcRedrawSide();
    setTimeout(sdcWirePlayer, 0);
  } else render();
}
function sdcViewerHtml(c, x){
  const S = sdcState();
  if(!x) return '';
  const l = x.l, ls = sdcLessons(c), i = ls.findIndex(y=>y.l.id===l.id);
  const prev = ls[i - 1], next = ls[i + 1];
  const done = sdcIsDone(c, l.id), locked = !done && sdcLocked(c, l.id);
  const type = sdcType(l), t = SDC_TYPES[type];
  const head = `<div class="sdc-viewer-head"><div style="min-width:0">
      <div class="where">Module ${x.mi + 1} · Lesson ${x.li + 1} of ${(x.m.lessons || []).length}</div>
      <h2>${esc(l.title || 'Untitled lesson')}</h2>
      <div class="sdc-meta" style="margin-top:8px"><span class="sdc-type ${esc(type)}">${t.icon} ${esc(t.label)}</span><span>⏱ ${esc(sdcLessonLen(l))}</span>
        ${done ? '<span class="sdc-chip done">✓ Completed</span>' : ''}</div></div>
    ${S.side ? '' : `<button class="sdc-btn sm" onclick="sdcSet('side', true)">${SDC_SVG.side} Course content</button>`}</div>`;
  if(locked && !sdcManageHere()){
    return `<div class="sdc-viewer">${head}<div class="sdc-locked"><div class="ico">🔒</div><h3 style="margin:0 0 6px">This lesson is locked</h3>
      <p class="muted" style="margin:0 0 16px">Lessons in this course open in order. Finish the one before it to unlock it.</p>
      ${prev ? `<button class="sdc-btn primary" onclick="sdcGo('${prev.l.id}')">← Go to the previous lesson</button>` : ''}</div></div>`;
  }
  const lockNote = locked ? `<div class="sdc-preview-bar" style="margin-bottom:16px"><span>🔒 Locked for learners until the lessons before it are done — you can open it because you manage courses.</span></div>` : '';
  return `<div class="sdc-viewer" data-lesson="${esc(l.id)}">${head}
    ${type === 'Video' ? sdcPlayerHtml(c, l, next) : ''}
    <div class="sdc-viewer-body">${lockNote}
      ${l.summary && !l.body ? `<div class="sdc-rich"><p>${esc(l.summary)}</p></div>` : ''}
      ${l.body ? `<div class="sdc-rich">${sdcRich(l.body)}</div>` : ''}
      ${!l.body && !l.summary && type !== 'Video' ? `<p class="muted">No notes have been written for this lesson yet.</p>` : ''}
      ${(l.takeaways || []).length ? `<div class="sdc-callout"><h4>💡 Key takeaways</h4><ul>${l.takeaways.map(k=>`<li>${esc(k)}</li>`).join('')}</ul></div>` : ''}
      ${sdcResourcesHtml(c, l)}
    </div>
    <div class="sdc-viewer-foot">
      <button class="sdc-btn" ${prev ? `onclick="sdcGo('${prev.l.id}')"` : 'disabled'}>← Previous</button>
      ${S.preview ? `<span class="muted" style="font-size:12.5px">Preview — progress is not recorded</span>`
        : `<button class="sdc-btn sdc-done-btn ${done ? 'on' : ''}" onclick="sdcToggleDone('${l.id}')">${done ? '✓ Completed' : 'Mark as Complete'}</button>`}
      <button class="sdc-btn primary" ${next ? `onclick="sdcGo('${next.l.id}')"` : 'disabled'}>${next ? 'Next Lesson →' : 'Last lesson'}</button>
    </div></div>`;
}
/* The video, played here: an uploaded file or a hosted .mp4/.webm in the
   page's own HTML5 player; a YouTube link embedded; nothing yet, a clean
   placeholder that says so. */
/* YOUTUBE LESSONS KEEP THEIR PLACE (03-12-2026). Reported: "when we play the video it is refreshing and
   starts from the beginning". A colleague's save anywhere redraws the open page; that redraw already
   waits while an uploaded lesson video plays (mediaPlaying), but a YouTube player is another site's
   frame the page could not see into, so it was rebuilt mid-play and started again at 0:00.
   The player now reports its state and position (the YouTube embed's own message protocol,
   enablejsapi=1): while it is playing or buffering, background redraws wait exactly as for an uploaded
   video; and if the page is redrawn anyway (Mark as Complete, say) the new player starts where the
   old one was, playing if it was playing. Kept per lesson, for this tab only. */
const sdcYtState = {};   // lesson id → {t: seconds, state: YouTube player state}
function sdcYtSrc(ytId, lid){
  const k = sdcYtState[lid];
  const q = ['enablejsapi=1', 'rel=0', 'playsinline=1', 'origin=' + encodeURIComponent(location.origin)];
  if(k && k.t > 1) q.push('start=' + Math.floor(k.t));
  if(k && (k.state === 1 || k.state === 3)) q.push('autoplay=1');
  return 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(ytId) + '?' + q.join('&');
}
function sdcYtListen(f){
  try { f.contentWindow.postMessage(JSON.stringify({event: 'listening', id: f.dataset.lesson, channel: 'widget'}), '*'); } catch(e){}
}
function sdcYtMessage(e){
  if(!/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(String(e.origin || ''))) return;
  let d;
  try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch(x){ return; }
  if(!d || !/^(infoDelivery|initialDelivery|onStateChange)$/.test(d.event || '')) return;
  const f = [...document.querySelectorAll('iframe[data-sdc-yt]')].find(x=>x.contentWindow === e.source);
  if(!f) return;
  const k = sdcYtState[f.dataset.lesson] = sdcYtState[f.dataset.lesson] || {t: 0, state: -1};
  const info = d.info;
  if(typeof info === 'number' && d.event === 'onStateChange') k.state = info;
  if(info && typeof info === 'object'){
    if(typeof info.currentTime === 'number') k.t = info.currentTime;
    if(typeof info.playerState === 'number') k.state = info.playerState;
  }
}
window.addEventListener('message', sdcYtMessage);
/* Is a YouTube lesson on the page playing (1) or buffering (3)? */
function sdcYtPlaying(){
  const f = document.querySelector('#content iframe[data-sdc-yt]');
  if(!f) return false;
  const k = sdcYtState[f.dataset.lesson];
  return !!(k && (k.state === 1 || k.state === 3));
}
function sdcPlayerHtml(c, l, next){
  const url = String(l.videoUrl || '').trim();
  const poster = l.posterId ? sdcMediaUrl(l.posterId) : '';
  /* a YouTube video from the library (l.youtubeId, 02-12-2026), or a YouTube link typed on the lesson */
  const ytm = !sdcHasVideo(l) && url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{6,})/);
  const ytId = (l.youtubeId && /^[\w-]{6,}$/.test(l.youtubeId)) ? l.youtubeId : (ytm ? ytm[1] : '');
  if(ytId) return `<div class="sdc-player"><iframe data-sdc-yt="1" data-lesson="${esc(l.id)}" src="${esc(sdcYtSrc(ytId, l.id))}" title="${esc(l.title)}" onload="sdcYtListen(this)" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>`;
  /* A library video plays from a signed link the player fetches once it is
     drawn (sdcWirePlayer); one fetched in the last few hours is reused. */
  const lib = l.lmsVideoId ? sdcSignedCached(l.lmsVideoId) : '';
  const src = l.lmsVideoId ? lib : l.odItemId ? sdcOdUrl(l.odItemId) : l.videoId ? sdcMediaUrl(l.videoId) : (/^https?:\/\/.+\.(mp4|webm|ogv|ogg|mov)(\?.*)?$/i.test(url) ? url : '');
  if(!src && !l.lmsVideoId){
    return `<div class="sdc-player empty">${poster ? `<img class="poster" src="${esc(poster)}" alt="">` : ''}
      <div class="sdc-player-empty"><span class="play">${SDC_SVG.play}</span>
        <b>${url ? 'This lesson links to a video elsewhere' : 'Video coming soon'}</b>
        <span>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Open the video ↗</a>` : sdcMayManage() ? 'Choose it in Setup › Skill Development Center › Courses › Edit › Curriculum.' : 'The video for this lesson has not been uploaded yet.'}</span></div>
      <span class="sdc-vdur">${esc(sdcLessonLen(l))}</span></div>`;
  }
  return `<div class="sdc-player" id="sdcPlayer">
    <video id="sdcVideo" data-lesson="${esc(l.id)}" ${l.lmsVideoId ? `data-lmv="${esc(l.lmsVideoId)}"` : ''} controls playsinline preload="metadata" ${poster ? `poster="${esc(poster)}"` : ''}
      controlslist="nodownload nofullscreen" disablepictureinpicture ${src ? `src="${esc(src)}"` : ''} oncontextmenu="return false"></video>
    <span class="sdc-vdur" id="sdcVdur">${esc(sdcLessonLen(l))}</span>
    <div class="sdc-vtools" id="sdcVtools">
      <button type="button" class="sdc-vtool" id="sdcQBtn" title="Playback speed" aria-haspopup="menu" onclick="sdcQToggle(event)">${SDC_SVG.gear}<span class="sdc-qtag" id="sdcQTag" hidden></span></button>
      <button type="button" class="sdc-vtool" title="Full screen" onclick="sdcFull()">${SDC_SVG.full}</button>
    </div>
    <div class="sdc-qmenu" id="sdcQMenu" role="menu" hidden></div>
    <div class="sdc-ended" id="sdcEnded" hidden>
      <div class="sdc-ended-card"><div class="tick">✓</div><b>${sdcState().preview ? 'Finished (preview — not recorded)' : 'Lesson complete'}</b>
        ${next ? `<span>Up next · ${esc(next.l.title || 'Next lesson')}</span>` : '<span>That was the last lesson of the course.</span>'}
        <div class="acts">${next ? `<button class="sdc-btn light" onclick="sdcGo('${next.l.id}', true)">▶ Play next</button>` : ''}
          <button class="sdc-btn glass" onclick="sdcReplay()">↺ Replay</button></div></div></div>
  </div>`;
}
/* Wiring the player after it is drawn: resume where the learner stopped,
   mark the lesson complete once it is watched to the end (or 95% of it),
   and remember the position when they pause or move on. */
function sdcWirePlayer(){
  const v = document.getElementById('sdcVideo');
  if(!v || v._sdcWired) return;
  v._sdcWired = true;
  /* A library video: ask for its signed link now (the course's access rule
     is checked by the server), then the player carries on as for any file. */
  if(v.dataset.lmv && !v.getAttribute('src')){
    sdcSignedUrl(v.dataset.lmv).then(url=>{ if(document.body.contains(v)) v.src = url; }, e=>{
      const pl = document.getElementById('sdcPlayer');
      if(pl) pl.insertAdjacentHTML('beforeend', `<div class="sdc-player-empty"><b>This video cannot be played</b><span>${esc(e.message)}</span></div>`);
    });
  }
  const S = sdcState(), lid = v.dataset.lesson;
  const p = sdcProg(S.courseId);
  const c = sdcCourse(S.courseId), lesson = c && (sdcLessons(c).find(x=>x.l.id===lid) || {}).l;
  /* A file with no length in its header (a WEBM recorded in a browser)
     plays with an unknown duration; the length measured when it was
     uploaded stands in for it. */
  const length = () => (isFinite(v.duration) && v.duration > 0) ? v.duration : Number((lesson || {}).videoSeconds) || 0;
  /* A OneDrive video that will not play says why, in the player, instead of sitting at 0:00. */
  if(lesson && lesson.odItemId) v.addEventListener('error', ()=>sdcOdExplain(lesson.odItemId, document.getElementById('sdcPlayer')), {once: true});
  sdcSpeedWire(v);
  v.addEventListener('loadedmetadata', ()=>{
    const d = length();
    const badge = document.getElementById('sdcVdur');
    if(badge && d) badge.textContent = sdcClock(d);
    const at = p && p.pos && Number(p.pos[lid]);
    if(at && d && at < d - 5) { try { v.currentTime = at; } catch(e){} }
    if(S.autoplay){ S.autoplay = false; const pr = v.play(); if(pr && pr.catch) pr.catch(()=>{}); }
  });
  v.addEventListener('play', ()=>{ const pl = document.getElementById('sdcPlayer'); if(pl) pl.classList.add('playing'); const e = document.getElementById('sdcEnded'); if(e) e.hidden = true; });
  v.addEventListener('pause', ()=>sdcSavePos(true));
  v.addEventListener('timeupdate', ()=>{
    S._pos = {lid, t: v.currentTime};
    const d = length();
    if(d > 0 && v.currentTime / d >= 0.95) sdcAutoComplete(lid);
    // Near the end of a file whose length the browser never learned, the
    // closing screen comes when the measured length is reached.
    if(!isFinite(v.duration) && d > 0 && v.currentTime >= d - 0.25 && !v._sdcEndShown){ v._sdcEndShown = true; v.dispatchEvent(new Event('sdcend')); }
  });
  const onEnd = ()=>{
    sdcAutoComplete(lid);
    const pl = document.getElementById('sdcPlayer'); if(pl) pl.classList.remove('playing');
    const e = document.getElementById('sdcEnded'); if(e) e.hidden = false;
  };
  v.addEventListener('ended', onEnd);
  v.addEventListener('sdcend', onEnd);
}
/* ---- Playback speed, chosen while watching ----
   Done in the browser (nothing is made or kept on the server), remembered
   on this browser. Full screen is on the player itself, so the menu works
   there too. */
const SDC_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
function sdcPref(k, d){ try { const v = localStorage.getItem('sdc.' + k); return v == null ? d : v; } catch(e){ return d; } }
function sdcPrefSet(k, v){ try { localStorage.setItem('sdc.' + k, String(v)); } catch(e){} }
function sdcSpeedWire(v){
  const speed = Number(sdcPref('speed', 1));
  if(SDC_SPEEDS.includes(speed)) v.defaultPlaybackRate = v.playbackRate = speed;
  sdcSpeedTag(v);
  const pl = document.getElementById('sdcPlayer');
  let t = 0;
  const wake = ()=>{ if(!pl) return; pl.classList.add('awake'); clearTimeout(t); t = setTimeout(()=>pl.classList.remove('awake'), 2500); };
  if(pl){ pl.addEventListener('mousemove', wake); pl.addEventListener('touchstart', wake, {passive: true}); }
  v.addEventListener('dblclick', sdcFull);
}
function sdcSpeedTag(v){
  const tag = document.getElementById('sdcQTag');
  if(!tag) return;
  const r = v.playbackRate || 1;
  tag.textContent = r === 1 ? '' : r + '×'; tag.hidden = r === 1;
}
function sdcQDraw(v){
  const menu = document.getElementById('sdcQMenu');
  if(!menu || menu.hidden) return;
  const speed = v.playbackRate || 1;
  menu.innerHTML = '<div class="sdc-qhead">Speed</div><div class="sdc-qspeeds">' + SDC_SPEEDS.map(x=>`<button type="button" class="${Math.abs(x - speed) < 0.01 ? 'on' : ''}" onclick="sdcQSpeed(${x})">${x === 1 ? 'Normal' : x + '×'}</button>`).join('') + '</div>';
}
function sdcQToggle(ev){
  if(ev) ev.stopPropagation();
  const v = document.getElementById('sdcVideo'), menu = document.getElementById('sdcQMenu');
  if(!v || !menu) return;
  menu.hidden = !menu.hidden;
  if(!menu.hidden){
    sdcQDraw(v);
    const close = (e)=>{ if(menu.contains(e.target) || (e.target.closest && e.target.closest('#sdcQBtn'))) return; menu.hidden = true; document.removeEventListener('click', close, true); };
    setTimeout(()=>document.addEventListener('click', close, true), 0);
  }
}
function sdcQSpeed(x){
  const v = document.getElementById('sdcVideo');
  if(!v) return;
  v.defaultPlaybackRate = v.playbackRate = x;
  sdcPrefSet('speed', x);
  sdcSpeedTag(v); sdcQDraw(v);
}
function sdcFull(){
  const pl = document.getElementById('sdcPlayer'), v = document.getElementById('sdcVideo');
  if(!pl) return;
  const fs = document.fullscreenElement || document.webkitFullscreenElement;
  if(fs) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
  const go = pl.requestFullscreen || pl.webkitRequestFullscreen;
  if(go){ const pr = go.call(pl); if(pr && pr.catch) pr.catch(()=>{}); }
  else if(v && v.webkitEnterFullscreen) v.webkitEnterFullscreen();
}
function sdcReplay(){
  const v = document.getElementById('sdcVideo'), e = document.getElementById('sdcEnded');
  if(e) e.hidden = true;
  if(v){ v._sdcEndShown = false; v.currentTime = 0; const pr = v.play(); if(pr && pr.catch) pr.catch(()=>{}); }
}
/* Where the video was left, kept on the learner's progress row. */
function sdcSavePos(persist){
  const S = sdcState();
  if(S.preview || !S._pos || !S.courseId) return;
  const p = sdcProg(S.courseId, true);
  p.pos = p.pos || {};
  const t = Math.floor(S._pos.t || 0);
  if(p.pos[S._pos.lid] === t) return;
  p.pos[S._pos.lid] = t;
  if(persist) save('sdcProgress');
}
/* Watched to the end: complete, without stopping the video to redraw the page. */
async function sdcAutoComplete(lid){
  const S = sdcState(), c = sdcCourse(S.courseId);
  if(!c || S.preview || sdcIsDone(c, lid) || S._completing === lid) return;
  S._completing = lid;
  const p = sdcProg(c.id, true);
  p.done = p.done || {};
  p.done[lid] = new Date().toISOString();
  p.updatedAt = p.done[lid];
  const finishedNow = sdcPct(c) >= 100 && !p.completedAt;
  if(finishedNow) p.completedAt = p.updatedAt;
  await save('sdcProgress');
  S._completing = null;
  if(finishedNow) sdcAssignAfterComplete(c);
  const btn = document.querySelector('.sdc-done-btn');
  if(btn){ btn.classList.add('on'); btn.textContent = '✓ Completed'; }
  sdcRedrawSide();
  sdcRedrawHeroProgress(c);
}
function sdcRedrawHeroProgress(c){
  const pct = sdcPct(c);
  const b = document.querySelector('.sdc-hero-progress .sdc-progress-top b'), bar = document.querySelector('.sdc-hero-progress .sdc-bar > i');
  if(b) b.textContent = pct + '%';
  if(bar) bar.style.width = pct + '%';
}
function sdcResourcesHtml(c, l){
  const res = (l.resources || []).filter(r=>r && r.name);
  if(!res.length && !l.body && !(l.takeaways || []).length) return '';
  return `<div class="sdc-resources"><h4>Resources</h4>
    ${res.map(r=>{
      const ext = (String(r.kind || r.name.split('.').pop() || 'FILE')).slice(0, 4).toUpperCase();
      return `<div class="sdc-res"><span class="sdc-res-ico">${esc(ext)}</span><span class="sdc-res-name"><b>${esc(r.name)}</b><span>${esc(r.note || (r.url ? 'Link' : 'Not uploaded yet'))}</span></span>
        ${r.url ? `<a class="sdc-btn sm" href="${esc(r.url)}" target="_blank" rel="noopener">Open ↗</a>` : `<span class="sdc-chip draft">Not uploaded</span>`}</div>`;
    }).join('')}
    <div class="sdc-res"><span class="sdc-res-ico">TXT</span><span class="sdc-res-name"><b>Lesson notes — ${esc(l.title)}</b><span>The notes and takeaways of this lesson, to keep</span></span>
      <button class="sdc-btn sm" onclick="sdcDownloadNotes('${c.id}','${l.id}')">Download</button></div>
  </div>`;
}
function sdcDownloadNotes(courseId, lessonId){
  const c = sdcCourse(courseId), x = c && sdcLessons(c).find(y=>y.l.id===lessonId);
  if(!x) return;
  const l = x.l;
  const text = [c.title, 'Module ' + (x.mi + 1) + ': ' + (x.m.title || ''), 'Lesson: ' + l.title, '',
    (l.summary || ''), '', String(l.body || '').replace(/\*\*/g, ''), '',
    (l.takeaways || []).length ? 'Key takeaways:\n' + l.takeaways.map(k=>'- ' + k).join('\n') : ''].join('\n').replace(/\n{3,}/g, '\n\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], {type: 'text/plain'}));
  a.download = (l.title || 'lesson').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') + '-notes.txt';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
}
async function sdcToggleDone(lessonId){
  const S = sdcState(), c = sdcCourse(S.courseId);
  if(!c || S.preview) return;
  if(!sdcIsDone(c, lessonId) && sdcLocked(c, lessonId) && !sdcManageHere()){ alert('Finish the lessons before this one first.'); return; }
  const p = sdcProg(c.id, true);
  p.done = p.done || {};
  if(p.done[lessonId]) delete p.done[lessonId];
  else p.done[lessonId] = new Date().toISOString();
  p.lastLessonId = lessonId;
  p.updatedAt = new Date().toISOString();
  if(sdcPct(c) >= 100 && !p.completedAt) p.completedAt = p.updatedAt;
  if(sdcPct(c) < 100) delete p.completedAt;
  await save('sdcProgress');
  render();
  if(sdcPct(c) >= 100 && p.completedAt === p.updatedAt){
    if(sdcAssignOf(c) && !sdcAssignPassed(c)) sdcAssignAfterComplete(c);
    else setTimeout(()=>alert('🎉 Course complete: ' + c.title + '. Well done.'), 50);
  }
}

/* =====================================================================
   ACCESS — who may open a course. Used by the builder's last step and by
   ⋯ › Manage Access; the same editor, pointed at a different course.
   ===================================================================== */
function sdcPeople(){
  return (DB.team || []).filter(t=>t && t.id && !t.deletedAt && !t.directoryOnly && (typeof isMemberActive !== 'function' || isMemberActive(t)))
    .slice().sort((a, b)=>String(a.name || '').localeCompare(String(b.name || '')));
}
function sdcPersonKind(t){ return t.partnerPobId ? 'Partner' : t.partnerTeamOf ? 'Partner staff' : 'Employee'; }
function sdcPersonSub(t){
  if(t.partnerPobId) return 'Partner' + (t.partnerLevel ? ' · ' + t.partnerLevel : '');
  if(t.partnerTeamOf) return 'Partner staff' + (t.partnerStaffRole ? ' · ' + t.partnerStaffRole : '');
  return (t.designation || t.role || 'Employee') + (t.branch ? ' · ' + t.branch : '');
}
/* The access being edited: the builder's draft, or a copy for the modal. */
function sdcAccEdit(){ const S = sdcState(); return S.accTarget === 'draft' ? (window._sdcDraft.access = window._sdcDraft.access || {mode: 'all', users: []}) : window._sdcAcc; }
function sdcAccessEditorHtml(){
  const a = sdcAccEdit(), S = sdcState();
  a.users = Array.isArray(a.users) ? a.users : [];
  return `<div class="sdc-access" id="sdcAccEditor">
    <div class="sdc-acc-modes" role="radiogroup">${SDC_ACCESS.map(([k, l, d])=>`<label class="sdc-acc-mode ${a.mode===k?'on':''}">
      <input type="radio" name="sdcAccMode" value="${k}" ${a.mode===k?'checked':''} onchange="sdcAccMode('${k}')">
      <span><b>${esc(l)}</b><small>${esc(d)}</small></span></label>`).join('')}</div>
    ${a.mode === 'selected' ? `<div class="sdc-acc-pick">
      <div class="sdc-acc-bar"><label class="sdc-search sm">${SDC_SVG.search}<input id="sdcAccQ" type="search" placeholder="Search people by name, role or branch" value="${esc(S.accQ || '')}"
        oninput="sdcAccSearch(this.value)"></label>
        <select class="sdc-select" style="display:none" onchange="sdcAccKind(this.value)">${['All people', 'Employees', 'Partners'].map(o=>`<option ${(S.accKind||'All people')===o?'selected':''}>${o}</option>`).join('')}</select></div>
      <div class="sdc-acc-count"><b id="sdcAccN">${a.users.length}</b> selected · <a onclick="sdcAccAll(true)">Select all shown</a> · <a onclick="sdcAccAll(false)">Clear shown</a></div>
      <div class="sdc-acc-list" id="sdcAccList">${sdcAccListHtml()}</div></div>` : ''}
  </div>`;
}
function sdcAccShown(){
  const S = sdcState(), q = String(S.accQ || '').trim().toLowerCase(), kind = S.accKind || 'All people';
  return sdcPeople().filter(t=>{
    const k = sdcPersonKind(t);
    if(kind === 'Employees' && k !== 'Employee') return false;
    if(kind === 'Partners' && k === 'Employee') return false;
    return !q || [t.name, t.email, sdcPersonSub(t)].join(' ').toLowerCase().indexOf(q) >= 0;
  });
}
function sdcAccListHtml(){
  const a = sdcAccEdit(), shown = sdcAccShown();
  if(!shown.length) return `<div class="muted" style="padding:14px;font-size:13px">Nobody matches.</div>`;
  return shown.map(t=>`<label class="sdc-acc-person"><input type="checkbox" value="${esc(t.id)}" ${a.users.indexOf(t.id) >= 0 ? 'checked' : ''}
      onchange="sdcAccToggle('${esc(t.id)}', this.checked)">
    <span class="sdc-avatar" style="--c:${t.partnerPobId || t.partnerTeamOf ? '#B45309' : '#164B5E'}">${esc(sdcInitials(t.name))}</span>
    <span class="who"><b>${esc(t.name || '')}</b><small>${esc(sdcPersonSub(t))}</small></span>
    <span class="sdc-chip ${sdcPersonKind(t) === 'Employee' ? '' : 'draft'}">${esc(sdcPersonKind(t))}</span></label>`).join('');
}
/* The builder's summary and live card follow the access being chosen. */
function sdcAccSummary(){
  if(sdcState().accTarget !== 'draft' || !window._sdcDraft) return;
  const st = document.getElementById('sdcAccStat'); if(st) st.textContent = sdcAccessLabel(window._sdcDraft);
  sdcLive();
}
function sdcAccMode(k){
  const a = sdcAccEdit(); a.mode = k;
  if(sdcState().accTarget === 'draft') window._sdcDraft._dirty = true;
  const el = document.getElementById('sdcAccEditor');
  if(el) el.outerHTML = sdcAccessEditorHtml();
  sdcAccSummary();
}
function sdcAccSearch(v){ sdcState().accQ = v; const el = document.getElementById('sdcAccList'); if(el) el.innerHTML = sdcAccListHtml(); }
function sdcAccKind(v){ sdcState().accKind = v; const el = document.getElementById('sdcAccList'); if(el) el.innerHTML = sdcAccListHtml(); }
function sdcAccToggle(id, on){
  const a = sdcAccEdit();
  a.users = a.users.filter(x=>x !== id);
  if(on) a.users.push(id);
  if(sdcState().accTarget === 'draft') window._sdcDraft._dirty = true;
  const n = document.getElementById('sdcAccN'); if(n) n.textContent = a.users.length;
  sdcAccSummary();
}
function sdcAccAll(on){
  const a = sdcAccEdit(), ids = sdcAccShown().map(t=>t.id);
  a.users = a.users.filter(x=>ids.indexOf(x) < 0).concat(on ? ids : []);
  const el = document.getElementById('sdcAccList'); if(el) el.innerHTML = sdcAccListHtml();
  const n = document.getElementById('sdcAccN'); if(n) n.textContent = a.users.length;
  sdcAccSummary();
}
/* ⋯ › Manage Access. */
function sdcManageAccess(id){
  const c = sdcCourse(id);
  if(!c || !sdcMayManage()) return;
  const S = sdcState();
  S.accTarget = id; S.accQ = ''; S.accKind = 'All people';
  window._sdcAcc = JSON.parse(JSON.stringify(sdcAccessOf(c)));
  openModal('Manage Access — ' + (c.title || 'course'),
    `<p class="small-note" style="margin-top:0">Choose who can find and watch this course. Admins and course managers always see every course.${c.status === 'Draft' ? ' It is a <b>draft</b>: nobody else sees it until it is published.' : ''}</p>`
      + `<div class="sdc">${sdcAccessEditorHtml()}</div>`,
    `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" onclick="sdcSaveAccess('${esc(id)}')">Save access</button>`);
}
function sdcAccessProblem(a){ return a.mode === 'selected' && !a.users.length ? 'Pick at least one person, or choose another option.' : ''; }
async function sdcSaveAccess(id){
  const c = sdcCourse(id), a = window._sdcAcc;
  if(!c || !a) return;
  const bad = sdcAccessProblem(a);
  if(bad){ alert(bad); return; }
  const was = sdcAccessLabel(c);
  c.access = a.mode === 'selected' ? {mode: 'selected', users: a.users.slice()} : {mode: a.mode};
  c.updatedAt = new Date().toISOString(); c.updatedBy = currentUser;
  await save('sdcCourses');
  if(typeof logAudit === 'function') await logAudit('Skill Development', c.id, 'Course Access Changed', [{field: 'Who can open it', oldValue: was, newValue: sdcAccessLabel(c)}]);
  window._sdcAcc = null;
  closeModal(); render();
}

/* =====================================================================
   UPLOADS — a thumbnail or cover image, streamed to the server as it is
   (POST /api/sdc/media), with progress. Videos are not uploaded here: they
   come from the video library (Setup › Import), which also uses
   sdcProbeVideo below to take a thumbnail from each video it uploads.
   ===================================================================== */
function sdcUploadMedia(blob, kind, name, onProgress){
  return new Promise((resolve, reject)=>{
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/sdc/media?kind=' + encodeURIComponent(kind) + '&name=' + encodeURIComponent(name || ''));
    const h = typeof apiHeaders === 'function' ? apiHeaders() : {};
    Object.keys(h).forEach(k=>xhr.setRequestHeader(k, h[k]));
    xhr.setRequestHeader('Content-Type', blob.type || (kind === 'image' ? 'image/jpeg' : 'video/mp4'));
    if(xhr.upload && onProgress) xhr.upload.onprogress = e=>{ if(e.lengthComputable) onProgress(Math.round(100 * e.loaded / e.total)); };
    xhr.onload = ()=>{
      let r = {}; try { r = JSON.parse(xhr.responseText); } catch(e){}
      if(xhr.status >= 200 && xhr.status < 300 && r.ok) resolve(r); else reject(new Error(r.message || ('the server refused (' + xhr.status + ')')));
    };
    xhr.onerror = ()=>reject(new Error('the connection dropped'));
    xhr.send(blob);
  });
}
/* A video's length and a thumbnail from one of its frames, read in the
   browser before it is uploaded. A recording with no length in its header
   (as browsers write WEBM) is sought to the end to find it. */
function sdcProbeVideo(blob){
  return new Promise(resolve=>{
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    let done = false, seconds = 0;
    const finish = poster => { if(done) return; done = true; URL.revokeObjectURL(url); resolve({seconds, poster}); };
    const timer = setTimeout(()=>finish(null), 15000);
    const grab = () => {
      try {
        const w = Math.min(960, v.videoWidth || 640), h = Math.round(w * ((v.videoHeight || 360) / (v.videoWidth || 640)));
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(v, 0, 0, w, h);
        cv.toBlob(b=>{ clearTimeout(timer); finish(b); }, 'image/jpeg', 0.84);
      } catch(e){ clearTimeout(timer); finish(null); }
    };
    v.addEventListener('error', ()=>{ clearTimeout(timer); finish(null); });
    v.addEventListener('loadedmetadata', ()=>{
      const seekFrame = () => { v.addEventListener('seeked', grab, {once: true}); v.currentTime = Math.min(1, seconds / 3 || 0); };
      if(isFinite(v.duration) && v.duration > 0){ seconds = v.duration; seekFrame(); return; }
      v.addEventListener('durationchange', function once(){
        if(!isFinite(v.duration)) return;
        v.removeEventListener('durationchange', once);
        seconds = v.duration;
        v.addEventListener('seeked', ()=>seekFrame(), {once: true});
        v.currentTime = 0;
      });
      v.currentTime = 1e7;
    });
  });
}
async function sdcPickPoster(mi, li, input){
  const f = input.files && input.files[0]; input.value = '';
  if(!f) return;
  if(SDC_IMAGE_TYPES.indexOf(String(f.type).toLowerCase()) < 0){ alert('A thumbnail has to be a JPG, PNG or WEBP image.'); return; }
  try {
    const up = await sdcUploadMedia(f, 'image', f.name);
    const l = window._sdcDraft.modules[mi].lessons[li];
    l.posterId = up.id; l.posterCustom = true; window._sdcDraft._dirty = true; render();
  } catch(e){ alert('The thumbnail could not be uploaded: ' + e.message); }
}
async function sdcPickCover(input){
  const f = input.files && input.files[0]; input.value = '';
  if(!f) return;
  if(SDC_IMAGE_TYPES.indexOf(String(f.type).toLowerCase()) < 0){ alert('A cover has to be a JPG, PNG or WEBP image.'); return; }
  try { const up = await sdcUploadMedia(f, 'image', f.name); window._sdcDraft.coverId = up.id; window._sdcDraft._dirty = true; render(); }
  catch(e){ alert('The cover could not be uploaded: ' + e.message); }
}
/* ---- ☁ Pick from OneDrive: the course-video folder set in Setup → Connections → Microsoft 365 ---- */
const SDC_OD = {mi: 0, li: 0, item: '', data: null, busy: false, err: ''};
function sdcOdOpen(mi, li){
  Object.assign(SDC_OD, {mi, li, item: '', data: null, err: ''});
  openModal('Pick a video from OneDrive', '<div id="sdcOdBox">Opening OneDrive…</div>', '<button class="btn" onclick="closeModal()">Cancel</button>', {wide: true});
  sdcOdLoad('');
}
async function sdcOdLoad(item){
  SDC_OD.item = item || ''; SDC_OD.busy = true; sdcOdDraw();
  try {
    const r = await fetch('/api/sdc/onedrive/browse' + (item ? '?item=' + encodeURIComponent(item) : ''), {headers: apiHeaders()});
    const j = await r.json().catch(()=>({}));
    if(!r.ok || !j.ok) throw new Error(j.message || 'OneDrive could not be read.');
    SDC_OD.data = j; SDC_OD.err = '';
  } catch(e){ SDC_OD.err = e.message; SDC_OD.data = null; }
  SDC_OD.busy = false; sdcOdDraw();
}
function sdcOdDraw(){
  const box = document.getElementById('sdcOdBox'); if(!box) return;
  if(SDC_OD.busy && !SDC_OD.data){ box.innerHTML = '<div class="muted">Reading OneDrive…</div>'; return; }
  if(SDC_OD.err){ box.innerHTML = `<div class="sdc-od-err">${esc(SDC_OD.err)}</div>${sdcMayManage() ? '<div class="muted" style="margin-top:6px;font-size:12px">An administrator connects it in Setup → Connections → Microsoft 365 (Files.Read.All permission, the OneDrive user and the course-video folder).</div>' : ''}`; return; }
  const d = SDC_OD.data; if(!d) return;
  const crumbs = [`<a href="#" onclick="sdcOdLoad('');return false">${esc(d.folder)}</a>`].concat((d.here.crumbs || []).map(c=>esc(c)));
  const items = d.items || [];
  box.innerHTML = `<div class="sdc-od-crumbs">📁 ${crumbs.join(' › ')}${d.parent ? ` <a href="#" class="sdc-btn sm ghost" style="margin-left:8px" onclick="sdcOdLoad('${esc(d.parent)}');return false">↑ Up</a>` : ''}</div>
    ${items.length ? `<div class="sdc-od-list">${items.map(x=>x.folder
      ? `<div class="sdc-od-row"><span>📁 <a href="#" onclick="sdcOdLoad('${esc(x.id)}');return false"><b>${esc(x.name)}</b></a></span><span class="muted">${x.children == null ? '' : x.children + ' item' + (x.children === 1 ? '' : 's')}</span><span></span></div>`
      : `<div class="sdc-od-row"><span>🎬 ${esc(x.name)}</span><span class="muted">${esc(sdcFmtBytes(x.size))}${x.modified ? ' · ' + esc(new Date(x.modified).toLocaleDateString('en-IN')) : ''}</span><span><button class="sdc-btn sm primary" onclick="sdcOdPick('${esc(x.id)}')">Use this video</button></span></div>`).join('')}</div>`
      : '<div class="muted">No videos or folders here.</div>'}
    <div class="muted" style="margin-top:8px;font-size:12px">MP4 and WEBM play in every browser; MOV only in some. The file stays in OneDrive — BOSS streams it to whoever may see the course.</div>`;
}
async function sdcOdPick(id){
  const x = ((SDC_OD.data || {}).items || []).find(i=>i.id === id); if(!x) return;
  const d = window._sdcDraft, l = d && d.modules[SDC_OD.mi] && d.modules[SDC_OD.mi].lessons[SDC_OD.li];
  if(!l) return;
  ['videoId', 'videoMime', 'videoUrl', 'lmsVideoId', 'youtubeId', 'odCheck'].forEach(k=>delete l[k]);
  Object.assign(l, {type: 'Video', odItemId: x.id, odFolder: [SDC_OD.data.folder].concat(SDC_OD.data.here.crumbs || []).join(' / '), videoName: x.name, videoSize: x.size || 0, videoSeconds: 0});
  if(!l.title) l.title = String(x.name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  if(!l.posterCustom) delete l.posterId;
  d._dirty = true;
  closeModal(); render();
  sdcOdCheck(x.id).then(r=>{
    if(l.odItemId !== x.id) return;
    l.odCheck = {ok: !!r.ok, problem: r.problem || '', warn: r.warn || '', codec: r.codec || '', container: r.container || ''};
    if(!r.ok || r.warn){ d._dirty = true; if(sdcState().mode === 'builder') render(); }
  });
  /* Its length, read from the start of the stream (a course manager may play a file no saved course uses yet). */
  const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true; v.src = sdcOdUrl(x.id);
  const t = setTimeout(()=>{ v.removeAttribute('src'); v.load(); }, 15000);
  v.addEventListener('loadedmetadata', ()=>{ clearTimeout(t); if(isFinite(v.duration) && v.duration > 0 && l.odItemId === x.id){ l.videoSeconds = Math.round(v.duration); l.minutes = Math.max(1, Math.round(v.duration / 60)); d._dirty = true; if(sdcState().mode === 'builder') render(); } v.removeAttribute('src'); v.load(); }, {once: true});
}
async function sdcOdCheck(id){
  try { const r = await fetch(sdcOdUrl(id) + '?check=1', {headers: apiHeaders()}); return await r.json(); }
  catch(e){ return {ok: false, problem: 'BOSS could not reach the video: ' + e.message}; }
}
async function sdcOdExplain(id, box){
  if(!box) return;
  const r = await sdcOdCheck(id);
  const msg = r.problem || (r.ok ? 'The file looks playable (' + [r.container, r.codec].filter(Boolean).join(', ') + '), but this browser stopped. Try reloading the page, or another browser.' : 'The video could not be played.');
  const div = document.createElement('div');
  div.className = 'sdc-od-fail';
  div.innerHTML = '<b>This video could not be played.</b><span>' + esc(msg) + '</span>' + (r.warn ? '<span class="muted">' + esc(r.warn) + '</span>' : '')
    + (sdcMayManage() && r.name ? '<span class="muted">' + esc(r.name) + ' · ' + esc([r.container, r.codec, r.size ? sdcFmtBytes(r.size) : ''].filter(Boolean).join(' · ')) + '</span>' : '');
  box.appendChild(div);
}
function sdcRemoveVideo(mi, li){
  const l = window._sdcDraft.modules[mi].lessons[li];
  if(!confirm('Remove the video from "' + (l.title || 'this lesson') + '"? The lesson stays.')) return;
  ['lmsVideoId', 'videoId', 'videoName', 'videoSize', 'videoMime', 'videoSeconds', 'youtubeId', 'odItemId', 'odFolder', 'odCheck'].forEach(k=>delete l[k]);
  if(!l.posterCustom) delete l.posterId;
  window._sdcDraft._dirty = true; render();
}
function sdcUploadProgress(lid, pct){
  const bar = document.getElementById('sdcUpBar_' + lid), txt = document.getElementById('sdcUpTxt_' + lid);
  if(bar) bar.style.width = pct + '%';
  if(txt) txt.textContent = pct + '%';
}

/* =====================================================================
   BUILDER: Basic info → Curriculum → Access & Publish
   ===================================================================== */
function sdcBlank(){
  return {id: '', title: '', subtitle: '', description: '', category: 'Technical', level: 'Beginner',
    instructor: {name: (me() || {}).name || '', title: ''}, color: SDC_COLORS[0], icon: '📚', tags: [], sequential: false,
    status: 'Draft', access: {mode: 'all', users: []},
    modules: [{id: uid('SDM'), title: 'Module 1: Foundations', lessons: [sdcBlankLesson()]}]};
}
function sdcBlankLesson(type){ return {id: uid('SDL'), title: '', type: type || 'Video', minutes: 10, summary: ''}; }
function sdcNewCourse(){
  if(!sdcMayManage()){ alert('Only an admin, or someone with Manage Module Settings, can build courses.'); return; }
  if(!sdcInSetup()) navigate('settings', 'sdccourses');
  window._sdcDraft = sdcBlank();
  Object.assign(sdcState(), {mode: 'builder', step: 1, expand: {}, accTarget: 'draft', accQ: '', accKind: 'All people'});
  render();
}
function sdcEdit(id, step){
  if(!sdcMayManage()){ alert('Only an admin, or someone with Manage Module Settings, can edit courses.'); return; }
  const c = sdcCourse(id);
  if(!c) return;
  if(!sdcInSetup()) navigate('settings', 'sdccourses');
  window._sdcDraft = JSON.parse(JSON.stringify(c));
  window._sdcDraft.access = sdcAccessOf(c);
  Object.assign(sdcState(), {mode: 'builder', step: step || 1, expand: {}, accTarget: 'draft', accQ: '', accKind: 'All people'});
  render();
}
function sdcBuilderHtml(){
  const S = sdcState(), d = window._sdcDraft;
  S.accTarget = 'draft';
  const steps = [[1, 'Basic Info'], [2, 'Curriculum'], [3, 'Assignment'], [4, 'Access & Publish']];
  const busy = Object.keys(S.uploads || {}).length;
  return `<div class="sdc-builder">
    <nav class="sdc-crumbs"><a onclick="sdcCancelBuild()">Skill Development Center</a><span>›</span><b>${d.id ? 'Edit course' : 'New course'}</b></nav>
    <div class="sdc-head" style="margin-bottom:14px"><div><h1>${d.id ? 'Edit course' : 'Design a new course'}</h1>
      <p>${d.id ? 'Changes reach learners when you save.' : 'Four steps: the basics, the videos, the closing assignment, then who may watch it.'}</p></div>
      <div class="sdc-head-actions"><button class="sdc-btn ghost" onclick="sdcCancelBuild()">Cancel</button>
        <button class="sdc-btn" ${busy ? 'disabled title="Wait for the upload to finish"' : ''} onclick="sdcSaveCourse('Draft')">Save as Draft</button></div></div>
    <div class="sdc-steps" role="tablist">${steps.map(([n, l])=>`<button class="sdc-step ${S.step===n?'on':''} ${S.step>n?'done':''}" onclick="sdcStepTo(${n})">
      <span class="n">${S.step>n ? '✓' : n}</span>${l}</button>`).join('')}</div>
    <div class="sdc-build">
      <div>${S.step === 1 ? sdcStepBasics(d) : S.step === 2 ? sdcStepCurriculum(d) : S.step === 3 ? sdcStepAssignment(d) : sdcStepPublish(d)}</div>
      <div class="sdc-preview-col"><span class="label">Live card preview</span><div id="sdcLivePreview">${sdcCardHtml(d, {preview: true})}</div>
        <div class="sdc-stat"><span>Curriculum</span><b style="font-size:15px">${esc(sdcMetaText(d))}</b></div>
        <div class="sdc-stat"><span>Who can open it</span><b style="font-size:15px" id="sdcAccStat">${esc(sdcAccessLabel(d))}</b></div></div>
    </div>
  </div>`;
}
function sdcStepBasics(d){
  const f = (k, label, ph, req) => `<div class="sdc-field"><label>${label}${req ? ' <span class="req">*</span>' : ''}</label>
    <input value="${esc(d[k] || '')}" placeholder="${esc(ph)}" oninput="sdcDraftSet('${k}', this.value)"></div>`;
  return `<div class="sdc-panel"><h3>Basic info</h3><p class="muted">What the course is, who teaches it and how it looks in the library.</p>
    <div class="sdc-form">
      <div class="full">${f('title', 'Course title', 'e.g. Financial Planning Foundations', true)}</div>
      <div class="full">${f('subtitle', 'Subtitle', 'One line that sells it — shown on the card')}</div>
      <div class="sdc-field full"><label>Description</label><textarea rows="3" placeholder="What learners will be able to do by the end" oninput="sdcDraftSet('description', this.value)">${esc(d.description || '')}</textarea></div>
      <div class="sdc-field"><label>Category</label><select onchange="sdcDraftSet('category', this.value)">${SDC_CATEGORIES.map(c=>`<option ${d.category===c?'selected':''}>${c}</option>`).join('')}</select></div>
      <div class="sdc-field"><label>Difficulty level</label><select onchange="sdcDraftSet('level', this.value)">${SDC_LEVELS.map(c=>`<option ${d.level===c?'selected':''}>${c}</option>`).join('')}</select></div>
      <div class="sdc-field"><label>Instructor name</label><input value="${esc((d.instructor||{}).name || '')}" placeholder="Who teaches it" oninput="sdcDraftSet('instructor.name', this.value)"></div>
      <div class="sdc-field"><label>Instructor title</label><input value="${esc((d.instructor||{}).title || '')}" placeholder="e.g. Senior Wealth Advisor" oninput="sdcDraftSet('instructor.title', this.value)"></div>
      <div class="sdc-field full"><label>Tags</label><input value="${esc((d.tags || []).join(', '))}" placeholder="Comma separated, e.g. goals, SIP, onboarding" oninput="sdcDraftSet('tags', this.value)">
        <div class="hint">Tags are searchable from the library.</div></div>
      <div class="sdc-field full"><label>Cover image</label>
        <div class="sdc-cover-pick">${d.coverId ? `<img src="${esc(sdcMediaUrl(d.coverId))}" alt="">` : `<span class="muted">No cover uploaded — the first video's thumbnail, or the colour and icon below, are used.</span>`}
          <label class="sdc-btn sm">${d.coverId ? 'Replace' : 'Upload cover'}<input type="file" accept="image/jpeg,image/png,image/webp" hidden onchange="sdcPickCover(this)"></label>
          ${d.coverId ? `<button class="sdc-btn sm ghost" onclick="window._sdcDraft.coverId=''; window._sdcDraft._dirty=true; render()">Remove</button>` : ''}</div></div>
      <div class="sdc-field full"><label>Theme colour</label><div class="sdc-swatches">${SDC_COLORS.map(col=>`<button type="button" class="sdc-swatch ${d.color===col?'on':''}" style="background:${col}"
        aria-label="Colour ${col}" onclick="sdcDraftSet('color','${col}', true)"></button>`).join('')}</div></div>
      <div class="sdc-field full"><label>Cover icon</label><div class="sdc-icons">${SDC_ICONS.map(ic=>`<button type="button" class="sdc-icon-btn ${d.icon===ic?'on':''}"
        onclick="sdcDraftSet('icon','${ic}', true)">${ic}</button>`).join('')}</div></div>
      <div class="sdc-field full"><label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" style="width:auto" ${d.sequential?'checked':''}
        onchange="sdcDraftSet('sequential', this.checked)"> Lessons unlock in order (each opens when the one before it is complete)</label></div>
    </div>
    <div class="sdc-build-foot"><span></span><button class="sdc-btn primary" onclick="sdcStepTo(2)">Next: Curriculum →</button></div></div>`;
}
/* The video part of a video lesson's editor: upload, progress, the attached
   file with its thumbnail, or a link to a video hosted elsewhere. */
function sdcVideoEditorHtml(l, mi, li){
  const lib = sdcLibrary();
  const pick = `<div class="sdc-field"><label>Choose a video from the library</label>
      <select onchange="sdcChooseVideo(${mi}, ${li}, this.value)">
        <option value="">${lib.loading ? 'Loading the video library…' : lib.videos.length ? '— choose a video —' : 'No videos in the library yet'}</option>
        ${lib.videos.map(v=>`<option value="${esc(v.id)}" ${l.lmsVideoId === v.id ? 'selected' : ''}>${v.kind === 'youtube' ? '▶ YouTube · ' : ''}${esc(v.title)}${v.durationSec ? ' · ' + esc(sdcClock(v.durationSec)) : ''}${v.category ? ' · ' + esc(v.category) : ''}</option>`).join('')}
      </select>
      <small class="muted">Videos are uploaded in <a href="javascript:void(0)" onclick="navigate('settings','importback')">Setup › Import / Export &amp; Backup › Import</a>
        and kept in the firm's private storage. ${lib.error ? esc(lib.error) : ''}
        <a href="javascript:void(0)" onclick="sdcLibLoad(true)">Refresh the list</a></small></div>`;
  const odPick = `<div class="sdc-field" style="margin-top:10px"><label>…or play a video kept in OneDrive</label>
      <button class="sdc-btn sm" onclick="sdcOdOpen(${mi}, ${li})">☁ Pick from OneDrive</button>
      <small class="muted" style="margin-left:6px">the video stays in OneDrive and plays here — nothing is uploaded</small></div>`;
  if(l.odItemId) return `<div class="sdc-vup has">
      <span class="sdc-lthumb lg ${l.posterId ? 'has-img' : ''}">${l.posterId ? `<img src="${esc(sdcMediaUrl(l.posterId))}" alt="">` : ''}<span class="ico">${SDC_SVG.playSm}</span>
        ${l.videoSeconds ? `<span class="len">${esc(sdcClock(l.videoSeconds))}</span>` : ''}</span>
      <span class="who"><b>☁ ${esc(l.videoName || 'Video in OneDrive')}</b><small>${esc(['In OneDrive' + (l.odFolder ? ' · ' + l.odFolder : ''), l.videoSize ? sdcFmtBytes(l.videoSize) : '', l.videoSeconds ? sdcClock(l.videoSeconds) : '', l.odCheck && l.odCheck.codec && l.odCheck.codec !== 'unknown' ? l.odCheck.codec : ''].filter(Boolean).join(' · '))} · plays here, stays in OneDrive</small>
        ${l.odCheck && l.odCheck.problem ? `<span class="sdc-od-err" style="display:block;margin:4px 0">⚠ ${esc(l.odCheck.problem)}</span>` : l.odCheck && l.odCheck.warn ? `<span class="muted" style="display:block;margin:4px 0;font-size:12px">${esc(l.odCheck.warn)}</span>` : ''}
        <span class="acts"><button class="sdc-btn sm" onclick="sdcOdOpen(${mi}, ${li})">Pick another</button>
          <label class="sdc-btn sm">${l.posterCustom ? 'Replace thumbnail' : 'Upload thumbnail'}<input type="file" accept="image/jpeg,image/png,image/webp" hidden onchange="sdcPickPoster(${mi}, ${li}, this)"></label>
          <button class="sdc-btn sm ghost danger" onclick="sdcRemoveVideo(${mi}, ${li})">Remove</button></span></span></div>
    <div style="margin-top:10px">${pick}</div>`;
  if(sdcHasVideo(l)) return `<div class="sdc-vup has">
      <span class="sdc-lthumb lg ${l.posterId ? 'has-img' : ''}">${l.posterId ? `<img src="${esc(sdcMediaUrl(l.posterId))}" alt="">` : ''}<span class="ico">${SDC_SVG.playSm}</span>
        ${l.videoSeconds ? `<span class="len">${esc(sdcClock(l.videoSeconds))}</span>` : ''}</span>
      <span class="who"><b>${esc(l.videoName || 'Library video')}</b><small>${esc([l.videoSize ? sdcFmtBytes(l.videoSize) : '', l.videoSeconds ? sdcClock(l.videoSeconds) : '', (l.videoMime || '').replace('video/', '').toUpperCase()].filter(Boolean).join(' · '))}</small>
        <span class="acts"><label class="sdc-btn sm">${l.posterCustom ? 'Replace thumbnail' : 'Upload thumbnail'}<input type="file" accept="image/jpeg,image/png,image/webp" hidden onchange="sdcPickPoster(${mi}, ${li}, this)"></label>
          <button class="sdc-btn sm ghost danger" onclick="sdcRemoveVideo(${mi}, ${li})">Remove</button></span></span></div>
    <div style="margin-top:10px">${pick}${odPick}</div>`;
  return `<div class="sdc-vup">${pick}${odPick}
      <div class="sdc-field" style="margin-top:10px"><label>…or paste a video link</label>
        <div style="display:flex;gap:6px"><input id="sdcLink_${esc(l.id)}" value="${esc(l.videoUrl || '')}" placeholder="YouTube link, or an address ending .mp4 / .webm" style="flex:1">
        <button class="sdc-btn sm" onclick="sdcLesLinkSave('${esc(l.id)}', document.getElementById('sdcLink_${esc(l.id)}').value)">Use this link</button></div></div>
      <div class="sdc-field" style="margin-top:10px"><label>…or upload a video from this computer</label>
        <label class="sdc-btn sm">⬆ Upload video<input type="file" accept="video/mp4,video/webm,video/quicktime,video/x-m4v" hidden onchange="sdcLesUpload('${esc(l.id)}', this)"></label>
        ${S0().uploads[l.id] ? `<span class="muted" style="margin-left:8px">Uploading… ${S0().uploads[l.id].pct}%</span>` : ''}</div></div>`;
}
function S0(){ return sdcState(); }
/* ADD A LESSON'S VIDEO RIGHT WHERE THE LESSON IS (02-12-2026). Asked for in the course builder: "an option
   to add video link or upload video and this is mapped in skill development center". Beside "No video yet"
   the lesson offers Choose from library, Paste video link and Upload video. A YouTube link and an uploaded
   file go into the Video Library (so they are kept in one place, played from the firm's storage or YouTube,
   and guarded by the course's access rule) and are chosen for the lesson at once; a direct .mp4 / .webm
   address is kept on the lesson as before. Saved with the course, the lesson plays in the Center. */
function sdcVideoAddButtonsHtml(l){
  return `<span class="sdc-vadd">
    <button class="sdc-btn sm ghost" onclick="sdcExpand('${l.id}')" title="Pick a video already in the Video Library">📚 Choose from library</button>
    <button class="sdc-btn sm ghost" onclick="sdcLesLinkAsk('${l.id}')" title="A YouTube link, or an address ending .mp4 / .webm">🔗 Paste video link</button>
    <label class="sdc-btn sm ghost" title="MP4, WebM, MOV or M4V from this computer">⬆ Upload video<input type="file" accept="video/mp4,video/webm,video/quicktime,video/x-m4v" hidden onchange="sdcLesUpload('${l.id}', this)"></label>
    <button class="sdc-btn sm ghost" onclick="sdcOdPickFor('${l.id}')" title="A video that stays in the firm's OneDrive and plays here">☁ Pick from OneDrive</button></span>`;
}
/* The OneDrive picker opened from a lesson row, wherever the lesson sits now. */
function sdcOdPickFor(lid){ const f = sdcLesFind(lid); if(f) sdcOdOpen(f.mi, f.li);
}
/* where a lesson sits in the draft now (the curriculum can change while an upload runs) */
function sdcLesFind(lid){
  const d = window._sdcDraft; if(!d) return null;
  for(let mi = 0; mi < (d.modules || []).length; mi++){
    const li = (d.modules[mi].lessons || []).findIndex(x=>x && x.id === lid);
    if(li >= 0) return {mi, li, l: d.modules[mi].lessons[li]};
  }
  return null;
}
function sdcLesLinkAsk(lid){
  const f = sdcLesFind(lid); if(!f) return;
  openModal('Paste a video link', `<div class="field"><label>Video link</label>
      <input id="sdcLinkAsk" type="url" placeholder="https://www.youtube.com/watch?v=…  ·  https://youtu.be/…  ·  an address ending .mp4 / .webm" style="width:100%"></div>
    <p class="small-note">A YouTube link is added to the Video Library and plays in the lesson as YouTube's own player. A direct .mp4 / .webm address plays in the lesson's own player.</p>`,
    `<button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" id="sdcLinkAskGo" onclick="sdcLesLinkSave('${jsq(lid)}', document.getElementById('sdcLinkAsk').value)">Add to lesson</button>`);
  setTimeout(()=>{ const i = document.getElementById('sdcLinkAsk'); if(i) i.focus(); }, 30);
}
/* the link dialog, closed as done (no draft of it is kept to be offered again) */
function sdcLinkAskClose(){
  const ov = document.getElementById('overlay');
  if(!document.getElementById('sdcLinkAsk') || !(ov && ov.classList.contains('show'))) return;
  if(typeof draft !== 'undefined' && draft) draft.modalSaved = true;
  closeModal();
}
async function sdcLesLinkSave(lid, raw){
  const f = sdcLesFind(lid); if(!f) return;
  const url = String(raw || '').trim();
  const yt = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/.exec(url);
  if(yt){
    try {
      const r = await fetch('/api/lms/videos/link', {method: 'POST', credentials: 'same-origin', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()),
        body: JSON.stringify({url, title: f.l.title || 'Lesson video', category: (window._sdcDraft || {}).category || '', description: f.l.summary || ''})});
      const j = await r.json().catch(()=>({}));
      if(!r.ok || !j.ok) throw new Error(j.message || 'The link could not be added.');
      await sdcLibLoad(true);
      const at = sdcLesFind(lid); if(at) sdcChooseVideo(at.mi, at.li, j.video.id);
      sdcLinkAskClose();
      if(typeof toast === 'function') toast('YouTube video added to the lesson');
    } catch(e){ alert(e.message); }
    return;
  }
  if(/^https?:\/\/.+\.(mp4|webm|ogv|ogg|mov)(\?.*)?$/i.test(url)){
    f.l.videoUrl = url; f.l.type = 'Video';
    ['lmsVideoId', 'odItemId', 'odFolder', 'odCheck', 'youtubeId'].forEach(k=>delete f.l[k]);
    window._sdcDraft._dirty = true;
    sdcLinkAskClose();
    render();
    return;
  }
  alert('Paste a YouTube video link (youtube.com/watch?v=…, youtu.be/…) or a direct address ending .mp4 or .webm.');
}
async function sdcLesUpload(lid, input){
  const file = input && input.files && input.files[0];
  if(input) input.value = '';
  const f = sdcLesFind(lid); if(!f || !file) return;
  const S = sdcState();
  if(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v'].indexOf(file.type) < 0){ alert('Choose an MP4, WebM, MOV or M4V video.'); return; }
  if(file.size > 5 * 1024 * 1024 * 1024){ alert('A video can be at most 5 GB.'); return; }
  S.uploads[lid] = {pct: 0}; render();
  const bump = pct => { S.uploads[lid] = {pct}; const el = document.querySelector(`[data-up="${lid}"]`); if(el) el.textContent = pct + '%'; else render(); };
  try {
    const title = f.l.title || file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    let durationSec = null, posterId = '';
    try { const p = await sdcProbeVideo(file); if(p){ durationSec = p.seconds ? Math.round(p.seconds) : null; if(p.poster) posterId = (await sdcUploadMedia(p.poster, 'image', file.name + '.jpg')).id || ''; } } catch(e){}
    const call = async (method, url, body) => {
      const r = await fetch(url, {method, credentials: 'same-origin', headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: body ? JSON.stringify(body) : undefined});
      const j = await r.json().catch(()=>({})); if(!r.ok || j.ok === false) throw new Error(j.message || 'Request failed (' + r.status + ')'); return j;
    };
    const up = await call('POST', '/api/lms/videos/upload', {title, mime: file.type, size: file.size, name: file.name, category: (window._sdcDraft || {}).category || '', audience: 'all'});
    await new Promise((resolve, reject)=>{
      const x = new XMLHttpRequest();
      x.open(up.method || 'PUT', up.uploadUrl);
      Object.entries(up.headers || {}).forEach(([k, v])=>x.setRequestHeader(k, v));
      if(!up.direct) Object.entries(apiHeaders()).forEach(([k, v])=>{ if(!/content-type/i.test(k)) x.setRequestHeader(k, v); });
      x.upload.onprogress = e=>{ if(e.lengthComputable) bump(Math.round(e.loaded / e.total * 100)); };
      x.onload = ()=> (x.status >= 200 && x.status < 300) ? resolve() : reject(new Error('Upload failed (' + x.status + ')'));
      x.onerror = ()=>reject(new Error('Upload failed — check the connection and try again.'));
      x.send(file);
    });
    const done = await call('POST', '/api/lms/videos/' + encodeURIComponent(up.id) + '/complete', {durationSec, posterId});
    await sdcLibLoad(true);
    delete S.uploads[lid];
    const at = sdcLesFind(lid); if(at) sdcChooseVideo(at.mi, at.li, done.video.id);
    if(typeof toast === 'function') toast('Video uploaded and added to the lesson');
  } catch(e){
    delete S.uploads[lid]; render();
    alert('The video was not uploaded: ' + e.message);
  }
}
/* ---- the video library (Setup › Import), for the lesson picker ---- */
function sdcLibrary(){
  const L = window._sdcLib || (window._sdcLib = {videos: [], at: 0, loading: false, error: ''});
  if(!L.loading && Date.now() - L.at > 60000) sdcLibLoad();
  return L;
}
async function sdcLibLoad(force){
  const L = window._sdcLib || (window._sdcLib = {videos: [], at: 0, loading: false, error: ''});
  // One request at a time; a second caller waits for the one under way.
  if(L.loading) return L.pending;
  L.loading = true; L.at = Date.now();
  return (L.pending = sdcLibFetch(L, force));
}
async function sdcLibFetch(L, force){
  try {
    const r = await fetch('/api/lms/videos', {headers: apiHeaders(), credentials: 'same-origin'});
    const j = await r.json();
    if(!r.ok || j.ok === false) throw new Error(j.message || 'the video library did not load');
    L.videos = (j.videos || []).filter(v=>v.status === 'ready');
    L.error = '';
  } catch(e){ L.error = e.message; }
  finally {
    L.loading = false;
    /* the Center's library shows the videos not in a course, so it redraws once they are in (02-12-2026) */
    if(sdcState().mode === 'builder' || force || (typeof currentView !== 'undefined' && currentView === 'skills' && sdcState().mode !== 'course')) render();
  }
}
function sdcChooseVideo(mi, li, id){
  const l = window._sdcDraft && window._sdcDraft.modules[mi] && window._sdcDraft.modules[mi].lessons[li];
  if(!l) return;
  if(!id){ return; }
  const v = sdcLibrary().videos.find(x=>x.id === id);
  if(!v) return;
  Object.assign(l, {type: 'Video', lmsVideoId: v.id, videoName: v.title, videoSize: v.size || 0, videoMime: v.mime || '',
    videoSeconds: v.durationSec || 0});
  delete l.videoId; delete l.videoUrl; delete l.odItemId; delete l.odFolder; delete l.odCheck;
  /* a library entry that is a YouTube link plays as YouTube's own player in the lesson */
  if(v.kind === 'youtube' && v.youtubeId) l.youtubeId = v.youtubeId; else delete l.youtubeId;
  if(!l.posterCustom) l.posterId = v.posterId || '';
  if(v.durationSec) l.minutes = Math.max(1, Math.round(v.durationSec / 60));
  if(!l.title) l.title = v.title;
  if(!l.summary && v.description) l.summary = v.description;
  window._sdcDraft._dirty = true;
  render();
}
/* ---- signed playback links, asked for when a lesson opens ---- */
const _sdcSigned = {};
function sdcSignedCached(id){ const h = _sdcSigned[id]; return h && h.until > Date.now() ? h.url : ''; }
async function sdcSignedUrl(id){
  const hit = sdcSignedCached(id); if(hit) return hit;
  const r = await fetch('/api/lms/videos/' + encodeURIComponent(id) + '/play', {headers: apiHeaders(), credentials: 'same-origin'});
  let j = {}; try { j = await r.json(); } catch(e){}
  if(!r.ok || !j.url) throw new Error(j.message || 'The video is not available to you.');
  _sdcSigned[id] = {url: j.url, until: Date.now() + Math.max(60, (Number(j.expiresInSec) || 3600) - 600) * 1000};
  return j.url;
}
function sdcStepCurriculum(d){
  const S = sdcState(), s = sdcStats(d);
  const mods = d.modules || [];
  return `<div class="sdc-panel"><h3>Curriculum builder</h3><p class="muted">Modules hold lessons. Choose each lesson's video from the Video Library; open a lesson to add notes, takeaways and resources.</p>
    <div class="sdc-totals"><span><b>${s.modules}</b> modules</span><span><b>${s.lessons}</b> lessons</span><span><b>${s.videos}</b> videos</span><span><b>${sdcDur(s.minutes)}</b> total</span></div>
    ${mods.map((m, mi)=>`<div class="sdc-bmod">
      <div class="sdc-bmod-head"><span class="num">MODULE ${mi + 1}</span>
        <input value="${esc(m.title || '')}" placeholder="Module title" oninput="sdcModSet(${mi}, this.value)" aria-label="Module ${mi + 1} title">
        <button class="sdc-ibtn" title="Move up" ${mi===0?'disabled':''} onclick="sdcMoveModule(${mi}, -1)">↑</button>
        <button class="sdc-ibtn" title="Move down" ${mi===mods.length-1?'disabled':''} onclick="sdcMoveModule(${mi}, 1)">↓</button>
        <button class="sdc-ibtn danger" title="Delete module" onclick="sdcDelModule(${mi})">🗑</button></div>
      <div class="sdc-bles">${(m.lessons || []).map((l, li)=>`<div class="sdc-blesson">
        <div class="sdc-blesson-row"><span class="ix">${li + 1}</span>
          <input value="${esc(l.title || '')}" placeholder="Lesson title" oninput="sdcLesSet(${mi}, ${li}, 'title', this.value)" aria-label="Lesson title">
          <select onchange="sdcLesSet(${mi}, ${li}, 'type', this.value, true)" aria-label="Lesson type">${Object.keys(SDC_TYPES).map(t=>`<option value="${t}" ${sdcType(l)===t?'selected':''}>${SDC_TYPES[t].icon} ${SDC_TYPES[t].label}</option>`).join('')}</select>
          <input type="number" min="1" max="600" value="${esc(l.minutes || '')}" title="${l.videoSeconds ? 'Taken from the video' : 'Minutes'}" oninput="sdcLesSet(${mi}, ${li}, 'minutes', Number(this.value) || 0)" aria-label="Duration in minutes" ${l.videoSeconds ? 'disabled' : ''}>
          <span class="acts" style="display:flex;gap:2px">
            <button class="sdc-ibtn" title="${S.expand[l.id] ? 'Close' : 'Video, notes and resources'}" onclick="sdcExpand('${l.id}')">${S.expand[l.id] ? '▴' : '✎'}</button>
            <button class="sdc-ibtn" title="Move up" ${li===0?'disabled':''} onclick="sdcMoveLesson(${mi}, ${li}, -1)">↑</button>
            <button class="sdc-ibtn" title="Move down" ${li===m.lessons.length-1?'disabled':''} onclick="sdcMoveLesson(${mi}, ${li}, 1)">↓</button>
            <button class="sdc-ibtn danger" title="Delete lesson" onclick="sdcDelLesson(${mi}, ${li})">✕</button></span></div>
        ${sdcType(l) === 'Video' && !S.expand[l.id] ? `<div class="sdc-blesson-vid">${sdcHasVideo(l) ? `${l.odItemId ? '☁' : '🎬'} ${esc(l.videoName || 'Video attached')}${l.videoSeconds ? ' · ' + esc(sdcClock(l.videoSeconds)) : ''}` : l.videoUrl ? '🔗 Linked video' : S.uploads[l.id] ? 'Uploading… <b data-up="' + esc(l.id) + '">' + S.uploads[l.id].pct + '%</b>' : '<span class="muted">No video yet</span>'}
          ${sdcHasVideo(l) || l.videoUrl || S.uploads[l.id] ? `<button class="sdc-btn sm ghost" onclick="sdcExpand('${l.id}')">${S.uploads[l.id] ? 'Details' : 'Change'}</button>` : sdcVideoAddButtonsHtml(l)}</div>` : ''}
        ${S.expand[l.id] ? `<div class="sdc-blesson-more">
          ${sdcType(l) === 'Video' ? `<div class="full">${sdcVideoEditorHtml(l, mi, li)}</div>` : ''}
          <div class="sdc-field full"><label>Content summary</label><input value="${esc(l.summary || '')}" placeholder="What this lesson covers, in a sentence" oninput="sdcLesSet(${mi}, ${li}, 'summary', this.value)"></div>
          <div class="sdc-field full"><label>Notes (optional)</label><textarea rows="4" placeholder="## A heading&#10;A paragraph.&#10;- A bullet&#10;> A tip" oninput="sdcLesSet(${mi}, ${li}, 'body', this.value)">${esc(l.body || '')}</textarea>
            <div class="hint">## heading · - bullet · &gt; tip · **bold**</div></div>
          <div class="sdc-field"><label>Key takeaways</label><textarea rows="3" placeholder="One per line" oninput="sdcLesSet(${mi}, ${li}, 'takeaways', this.value)">${esc((l.takeaways || []).join('\n'))}</textarea></div>
          <div class="sdc-field"><label>Resources</label><textarea rows="3" placeholder="Name | link, one per line" oninput="sdcLesSet(${mi}, ${li}, 'resources', this.value)">${esc((l.resources || []).map(r=>r.name + (r.url ? ' | ' + r.url : '')).join('\n'))}</textarea></div>
        </div>` : ''}
      </div>`).join('')}
        <div class="sdc-add-row"><button class="sdc-dashed" onclick="sdcAddLesson(${mi})">+ Add lesson</button></div></div>
    </div>`).join('')}
    <button class="sdc-dashed" style="padding:12px" onclick="sdcAddModule()">+ Add module</button>
    <div class="sdc-build-foot"><button class="sdc-btn" onclick="sdcStepTo(1)">← Basic info</button><button class="sdc-btn primary" onclick="sdcStepTo(3)">Next: Assignment →</button></div></div>`;
}
function sdcPublishProblems(d){
  const out = [];
  if(!String(d.title || '').trim()) out.push('a title');
  if(!sdcLessons(d).length) out.push('at least one lesson');
  if(sdcLessons(d).some(x=>!String(x.l.title || '').trim())) out.push('a title on every lesson');
  if((d.modules || []).some(m=>!String(m.title || '').trim())) out.push('a title on every module');
  if(sdcAccessProblem(sdcAccessOf(d))) out.push('at least one person to give it to');
  sdcAssignProblems(d).forEach(x=>out.push(x));
  return out;
}
function sdcStepPublish(d){
  const S = sdcState(), s = sdcStats(d), probs = sdcPublishProblems(d);
  const noVideo = sdcLessons(d).filter(x=>sdcType(x.l)==='Video' && !sdcHasVideo(x.l) && !x.l.videoUrl).length;
  const checks = [
    ['Course has a title', !!String(d.title || '').trim()],
    ['Description written', !!String(d.description || d.subtitle || '').trim()],
    ['At least one module and lesson', s.lessons > 0],
    ['Every module and lesson is named', !sdcLessons(d).some(x=>!String(x.l.title || '').trim()) && !(d.modules || []).some(m=>!String(m.title || '').trim())],
    ['Every video lesson has its video', s.videos > 0 && !noVideo],
    ['Access chosen', !sdcAccessProblem(sdcAccessOf(d))],
  ];
  return `<div class="sdc-panel"><h3>Who can access this course</h3><p class="muted">Admins and course managers always see every course. Everybody else sees it only if this lets them in.</p>
    ${sdcAccessEditorHtml()}
  </div>
  <div class="sdc-panel" style="margin-top:16px"><h3>Preview &amp; publish</h3><p class="muted">One last look. A draft is seen only by course managers until you publish it.</p>
    <div class="sdc-summary"><div><b>${s.modules}</b><span>Modules</span></div><div><b>${s.videos}</b><span>Videos</span></div><div><b>${sdcDur(s.minutes)}</b><span>Estimated time</span></div></div>
    <ul class="sdc-check">${checks.map(([l, ok])=>`<li class="${ok ? '' : 'no'}"><span class="b">${ok ? '✓' : '•'}</span>${esc(l)}</li>`).join('')}</ul>
    <div class="sdc-outline">${(d.modules || []).map((m, mi)=>`<div class="m"><span>Module ${mi + 1}: ${esc(m.title || 'Untitled')}</span><span>${sdcDur((m.lessons||[]).reduce((n, l)=>n + (Number(l.minutes)||0), 0))}</span></div>
      ${(m.lessons || []).map(l=>`<div><span>${SDC_TYPES[sdcType(l)].icon} ${esc(l.title || 'Untitled lesson')}${sdcType(l)==='Video' && !sdcHasVideo(l) && !l.videoUrl ? ' <span class="sdc-chip draft">no video yet</span>' : ''}</span><span class="muted">${esc(sdcLessonLen(l))}</span></div>`).join('')}`).join('')}</div>
    ${probs.length ? `<div class="sdc-preview-bar"><span>To publish, the course still needs ${esc(probs.join(', '))}. You can save it as a draft meanwhile.</span></div>`
      : noVideo ? `<div class="sdc-preview-bar"><span>${noVideo} video lesson${noVideo===1?' has':'s have'} no video yet. Learners will see "Video coming soon" there until you upload ${noVideo===1?'it':'them'}.</span></div>` : ''}
    <div class="sdc-build-foot"><button class="sdc-btn" onclick="sdcStepTo(3)">← Assignment</button>
      <div style="display:flex;gap:8px"><button class="sdc-btn" onclick="sdcSaveCourse('Draft')">Save as Draft</button>
      <button class="sdc-btn accent" ${probs.length || Object.keys(S.uploads||{}).length ? 'disabled' : ''} onclick="sdcSaveCourse('Published')">${d.status==='Published' ? 'Save & keep published' : 'Publish course'}</button></div></div></div>`;
}
/* Typing updates the draft and the live card, without redrawing the form
   (which would take the caret out of the box being typed in). */
function sdcLive(){
  const el = document.getElementById('sdcLivePreview');
  if(el) el.innerHTML = sdcCardHtml(window._sdcDraft, {preview: true});
}
function sdcDraftSet(k, v, redraw){
  const d = window._sdcDraft;
  if(k === 'tags') d.tags = String(v).split(',').map(t=>t.trim()).filter(Boolean);
  else if(k.indexOf('instructor.') === 0){ d.instructor = d.instructor || {}; d.instructor[k.split('.')[1]] = v; }
  else d[k] = v;
  d._dirty = true;
  if(redraw) render(); else sdcLive();
}
function sdcModSet(mi, v){ window._sdcDraft.modules[mi].title = v; window._sdcDraft._dirty = true; }
function sdcLesSet(mi, li, k, v, redraw){
  const l = window._sdcDraft.modules[mi].lessons[li];
  if(k === 'takeaways') l.takeaways = String(v).split('\n').map(x=>x.trim()).filter(Boolean);
  else if(k === 'resources') l.resources = String(v).split('\n').map(x=>x.trim()).filter(Boolean).map(x=>{
    const [name, url] = x.split('|').map(y=>y.trim());
    return {name, url: /^https?:\/\//i.test(url || '') ? url : ''};
  });
  else l[k] = v;
  window._sdcDraft._dirty = true;
  if(redraw) render(); else if(k === 'minutes' || k === 'title') sdcLive();
}
function sdcExpand(id){ const S = sdcState(); S.expand[id] = !S.expand[id]; render(); }
function sdcAddModule(){
  const d = window._sdcDraft;
  d.modules.push({id: uid('SDM'), title: 'Module ' + (d.modules.length + 1), lessons: [sdcBlankLesson('Video')]});
  d._dirty = true; render();
}
function sdcDelModule(mi){
  const d = window._sdcDraft, m = d.modules[mi];
  if((m.lessons || []).length && !confirm('Delete "' + (m.title || 'this module') + '" and its ' + m.lessons.length + ' lesson(s)?')) return;
  d.modules.splice(mi, 1); d._dirty = true; render();
}
function sdcMoveModule(mi, dir){
  const a = window._sdcDraft.modules, j = mi + dir;
  if(j < 0 || j >= a.length) return;
  [a[mi], a[j]] = [a[j], a[mi]]; window._sdcDraft._dirty = true; render();
}
function sdcAddLesson(mi){ window._sdcDraft.modules[mi].lessons.push(sdcBlankLesson('Video')); window._sdcDraft._dirty = true; render(); }
function sdcDelLesson(mi, li){
  const l = window._sdcDraft.modules[mi].lessons[li];
  if((l.title || l.body || sdcHasVideo(l)) && !confirm('Delete the lesson "' + (l.title || 'untitled') + '"?')) return;
  window._sdcDraft.modules[mi].lessons.splice(li, 1); window._sdcDraft._dirty = true; render();
}
function sdcMoveLesson(mi, li, dir){
  const a = window._sdcDraft.modules[mi].lessons, j = li + dir;
  if(j < 0 || j >= a.length) return;
  [a[li], a[j]] = [a[j], a[li]]; window._sdcDraft._dirty = true; render();
}
function sdcStepTo(n){
  const S = sdcState(), d = window._sdcDraft;
  if(n > 1 && !String(d.title || '').trim()){ alert('Give the course a title first.'); S.step = 1; render(); return; }
  S.step = n; render();
  try { window.scrollTo({top: 0}); } catch(e){}
}
function sdcCancelBuild(){
  const d = window._sdcDraft;
  if(d && d._dirty && !confirm('Leave without saving? The changes made here will be lost.')) return;
  const S = sdcState();
  window._sdcDraft = null;
  // Back to the course list in Setup.
  sdcHome();
}
async function sdcSaveCourse(status){
  const d = window._sdcDraft, S = sdcState();
  if(!d) return;
  if(Object.keys(S.uploads || {}).length){ alert('Wait for the upload to finish first.'); return; }
  if(!String(d.title || '').trim()){ alert('Give the course a title first.'); S.step = 1; render(); return; }
  if(status === 'Published'){
    const probs = sdcPublishProblems(d);
    if(probs.length){ alert('To publish, the course still needs ' + probs.join(', ') + '.'); return; }
  }
  const at = new Date().toISOString(), isNew = !d.id;
  const was = isNew ? null : sdcCourse(d.id);
  const c = JSON.parse(JSON.stringify(d));
  delete c._dirty;
  const a = sdcAccessOf(c);
  c.access = a.mode === 'selected' ? {mode: 'selected', users: a.users.slice()} : {mode: a.mode};
  c.status = status;
  c.updatedAt = at; c.updatedBy = currentUser;
  if(isNew){ c.id = uid('SDC'); c.createdAt = at; c.createdBy = currentUser; }
  if(status === 'Published' && !c.publishedAt) c.publishedAt = at;
  DB.sdcCourses = sdcAll().filter(x=>x.id !== c.id).concat([c]);
  await save('sdcCourses');
  if(typeof logAudit === 'function'){
    await logAudit('Skill Development', c.id, isNew ? 'Course Created' : status === 'Published' && (!was || was.status !== 'Published') ? 'Course Published' : 'Course Updated',
      [{field: 'Course', oldValue: was ? was.title + ' (' + was.status + ', ' + sdcAccessLabel(was) + ')' : '', newValue: c.title + ' (' + status + ', ' + sdcAccessLabel(c) + ') · ' + sdcMetaText(c)}]);
  }
  window._sdcDraft = null;
  // Back to the course list in Setup, with the course just saved on it.
  S.mode = 'library'; S.courseId = null; S.justSaved = c.id;
  render();
}
async function sdcDuplicate(id){
  const c = sdcCourse(id);
  if(!c || !sdcMayManage()) return;
  const copy = JSON.parse(JSON.stringify(c)), at = new Date().toISOString();
  copy.id = uid('SDC'); copy.title = c.title + ' (Copy)'; copy.status = 'Draft';
  copy.createdAt = at; copy.updatedAt = at; copy.createdBy = currentUser; delete copy.publishedAt;
  // The copy shares the uploaded files; its modules and lessons get ids of their own.
  copy.modules = (copy.modules || []).map(m=>Object.assign(m, {id: uid('SDM'), lessons: (m.lessons || []).map(l=>Object.assign(l, {id: uid('SDL')}))}));
  DB.sdcCourses = sdcAll().concat([copy]);
  await save('sdcCourses');
  if(typeof logAudit === 'function') await logAudit('Skill Development', copy.id, 'Course Duplicated', [{field: 'From', oldValue: c.title, newValue: copy.title}]);
  render();
}
async function sdcDelete(id){
  const c = sdcCourse(id);
  if(!c || !sdcMayManage()) return;
  if(!confirm('Delete "' + c.title + '"? It leaves the library for everyone. Learners’ progress on it is kept.')) return;
  c.deletedAt = new Date().toISOString(); c.deletedBy = currentUser;
  await save('sdcCourses');
  if(typeof logAudit === 'function') await logAudit('Skill Development', c.id, 'Course Deleted', [{field: 'Course', oldValue: c.title, newValue: 'Deleted'}]);
  const S = sdcState();
  if(S.courseId === id) S.mode = 'library';
  render();
}
async function sdcSetStatus(id, status){
  const c = sdcCourse(id);
  if(!c || !sdcMayManage()) return;
  if(status === 'Published'){
    const probs = sdcPublishProblems(c);
    if(probs.length){ alert('To publish, the course still needs ' + probs.join(', ') + '.'); return; }
  }
  const was = c.status;
  c.status = status; c.updatedAt = new Date().toISOString(); c.updatedBy = currentUser;
  if(status === 'Published' && !c.publishedAt) c.publishedAt = c.updatedAt;
  await save('sdcCourses');
  if(typeof logAudit === 'function') await logAudit('Skill Development', c.id, status === 'Published' ? 'Course Published' : 'Course Unpublished', [{field: 'Status', oldValue: was, newValue: status}]);
  render();
}

/* =====================================================================
   SETUP › SKILL DEVELOPMENT CENTER › COURSES — where courses are built
   and managed. The builder, Manage Access and Preview all open here.
   ===================================================================== */
function renderSettingsSdcCourses(){
  if(!sdcMayManage()) return `<div class="section-title" style="margin-top:0">Skill Development Center — Courses</div>
    <div class="small-note">Only an admin or someone with Manage Module Settings manages courses.</div>`;
  const S = sdcState();
  if(S.mode === 'builder' && window._sdcDraft) return `<div class="sdc">${sdcBuilderHtml()}</div>`;
  if(S.mode === 'course' && sdcCourse(S.courseId)){
    setTimeout(sdcWirePlayer, 0);
    return `<div class="sdc">${sdcCourseHtml(sdcCourse(S.courseId))}</div>`;
  }
  S.mode = 'library';
  const q = String(S.q || '').trim().toLowerCase();
  const list = sdcCourses().filter(c=>(S.status === 'All' || !S.status || c.status === S.status)
      && (!q || [c.title, c.category, (c.instructor || {}).name, (c.tags || []).join(' ')].join(' ').toLowerCase().includes(q)))
    .sort((a, b)=>String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
  const all = sdcCourses();
  const learners = c => sdcProgAll().filter(p=>p && p.courseId === c.id && p.done && Object.keys(p.done).length).length;
  return `<div class="sdc">
    <div class="sdc-head">
      <div><h1>Skill Development Center — Courses</h1><p>Build courses, choose their videos, decide who may open them, and publish. Learners only browse and watch, in
        <a href="javascript:void(0)" onclick="navigate('skills')">the Skill Development Center</a>. Videos are uploaded in
        <a href="javascript:void(0)" onclick="navigate('settings','sdcvideos')">Video Library</a>.</p></div>
      <div class="sdc-head-actions">
        <label class="sdc-search">${SDC_SVG.search}<input type="search" placeholder="Search courses" value="${esc(S.q || '')}"
          oninput="sdcState().q=this.value;clearTimeout(window._sdcSQ);window._sdcSQ=setTimeout(render,250)" aria-label="Search courses"></label>
        <button class="sdc-btn primary" onclick="sdcNewCourse()">+ Add Course</button>
      </div>
    </div>
    <div class="sdc-stats">
      <div class="sdc-stat"><b>${all.filter(c=>c.status === 'Published').length}</b><span>Published</span></div>
      <div class="sdc-stat"><b>${all.filter(c=>c.status !== 'Published').length}</b><span>Drafts</span></div>
      <div class="sdc-stat"><b>${all.reduce((n, c)=>n + sdcStats(c).videos, 0)}</b><span>Video lessons</span></div>
      <div class="sdc-stat"><b>${all.reduce((n, c)=>n + sdcLessons(c).filter(x=>sdcType(x.l) === 'Video' && !sdcHasVideo(x.l) && !x.l.videoUrl).length, 0)}</b><span>Lessons still without a video</span></div>
    </div>
    <div style="display:flex;gap:8px;margin:6px 0 12px">${['All', 'Published', 'Draft'].map(st=>`<button class="sdc-pill ${(S.status || 'All') === st ? 'on' : ''}" onclick="sdcState().status='${st}';render()">${st}</button>`).join('')}</div>
    <div class="table-wrap"><table class="sdc-admin-table"><thead><tr><th>Course</th><th>Category</th><th>Level</th><th>Status</th><th>Who can open it</th>
      <th style="text-align:right">Lessons</th><th style="text-align:right">Learners</th><th>Updated</th><th></th></tr></thead><tbody>
      ${list.map(c=>{ const st = sdcStats(c); return `<tr${S.justSaved === c.id ? ' style="background:color-mix(in srgb,var(--accent,#c2410c) 8%,transparent)"' : ''}>
        <td><b>${esc(c.icon || '📚')} ${esc(c.title)}</b><div class="small-note" style="margin:0">${esc((c.instructor || {}).name || '')}</div></td>
        <td>${esc(c.category || '')}</td><td>${esc(c.level || '')}</td>
        <td>${c.status === 'Published' ? '<span class="badge ok">Published</span>' : '<span class="badge">Draft</span>'}</td>
        <td>${esc(sdcAccessLabel(c))}</td>
        <td style="text-align:right">${sdcLessons(c).length}<div class="small-note" style="margin:0">${st.videos} video${st.videos === 1 ? '' : 's'}</div></td>
        <td style="text-align:right">${learners(c)}</td>
        <td style="white-space:nowrap">${esc(fmtDate(c.updatedAt || c.createdAt))}</td>
        <td style="white-space:nowrap;font-size:12px">
          <a href="javascript:void(0)" class="cell-link" onclick="sdcEdit('${c.id}')">Edit</a>
          · <a href="javascript:void(0)" class="cell-link" onclick="sdcManageAccess('${c.id}')">Access</a>
          · <a href="javascript:void(0)" class="cell-link" onclick="sdcOpen('${c.id}', true)">Preview</a>
          · <a href="javascript:void(0)" class="cell-link" onclick="sdcSetStatus('${c.id}', '${c.status === 'Published' ? 'Draft' : 'Published'}')">${c.status === 'Published' ? 'Unpublish' : 'Publish'}</a>
          · <a href="javascript:void(0)" class="cell-link" onclick="sdcDuplicate('${c.id}')">Duplicate</a>
          · <a href="javascript:void(0)" class="cell-link" style="color:var(--danger)" onclick="sdcDelete('${c.id}')">Delete</a></td></tr>`; }).join('')}
    </tbody></table></div>
    ${list.length ? '' : '<div class="sdc-empty"><h3>No courses here</h3><p>Add one with “+ Add Course”.</p></div>'}
  </div>`;
}

/* =====================================================================
   THE STARTING LIBRARY — video courses written for this firm, so the
   Center opens with something to show. Seeded once, by an admin's
   session, only when the library has never been saved (a reset system
   stays empty). The videos themselves are uploaded by the firm.
   ===================================================================== */
async function sdcEnsureLibrary(){
  const admin = !!window.CRM_IS_ADMIN && !(typeof bossPartnerSide === 'function' && bossPartnerSide());
  if(!Array.isArray(DB.sdcCourses)){
    DB.sdcCourses = [];
    if(!admin || (DB.systemState && DB.systemState.resetAt)) return;
    DB.sdcCourses = sdcSampleCourses();
    await save('sdcCourses');
    return;
  }
  // Quizzes and exercises are gone (courses are video-first): quiz lessons
  // leave the library and an exercise becomes a reading, once.
  if(!admin) return;
  let changed = false;
  DB.sdcCourses.forEach(c=>(c.modules || []).forEach(m=>{
    const before = (m.lessons || []).length;
    m.lessons = (m.lessons || []).filter(l=>l && l.type !== 'Quiz');
    if(m.lessons.length !== before) changed = true;
    m.lessons.forEach(l=>{ if(l.quiz){ delete l.quiz; changed = true; } if(!SDC_TYPES[l.type]){ l.type = 'Article'; changed = true; } });
  }));
  if(changed) await save('sdcCourses');
}
function sdcSampleCourses(){
  const at = new Date().toISOString();
  const V = (title, minutes, more) => Object.assign({id: uid('SDL'), title, type: 'Video', minutes}, more || {});
  const R = (title, minutes, more) => Object.assign({id: uid('SDL'), title, type: 'Article', minutes}, more || {});
  const F = (title, minutes, more) => Object.assign({id: uid('SDL'), title, type: 'Resource', minutes}, more || {});
  const M = (title, lessons) => ({id: uid('SDM'), title, lessons});
  const base = (o) => Object.assign({id: uid('SDC'), status: 'Published', access: {mode: 'all'}, createdAt: at, updatedAt: at, publishedAt: at, createdBy: 'system', tags: []}, o);
  return [
    base({
      title: 'Financial Planning Foundations', icon: '📈', color: '#164B5E', category: 'Technical', level: 'Beginner', sequential: true,
      subtitle: 'From a client’s first conversation to a goal-based plan they understand and act on.',
      description: 'The working method behind every plan the firm writes: how to gather the facts that matter, turn goals into numbers, choose an allocation that fits the client’s risk profile, and present a plan that gets signed. Short videos with notes, ending with a full walkthrough of a real-looking client plan.',
      instructor: {name: 'Ananya Rao', title: 'Head of Financial Planning'}, tags: ['goals', 'cash flow', 'asset allocation', 'risk profile', 'SIP'],
      modules: [
        M('Foundations', [
          V('Why goal-based planning works', 8, {
            summary: 'Why a plan anchored to the client’s own goals outlasts one built around products.',
            body: '## The problem with product-first advice\nClients who buy products without a plan stop investing at the first market fall. They had no reason to stay.\n## What changes with goals\nWhen every rupee is tied to a goal the client named themselves — a daughter’s education, a house, retiring at 58 — the investment has a job. People keep doing things that have a job.\n- Goals turn a portfolio into a set of promises the client made to themselves\n- They give a natural review rhythm: are we on track for each goal?\n- They make risk a conversation about time, not about fear\n> Ask “what is this money for?” before you ask “how much can you invest?”',
            takeaways: ['Anchor every recommendation to a goal the client named', 'Goals create the reason to stay invested through volatility', 'Time to goal drives the risk you can take'],
            resources: [{name: 'Goal Planning Worksheet.pdf', kind: 'PDF', note: 'Use in the first meeting'}]}),
          V('The fact-find: what to ask, and why', 12, {
            summary: 'The minimum set of facts a plan needs, and how to collect them without an interrogation.',
            body: '## Four things every plan needs\n- **Cash flow**: what comes in each month, what goes out, and what is left\n- **Balance sheet**: what they own (and where), what they owe, at what rate\n- **Protection**: life and health cover against the family’s real needs\n- **Goals**: what, when, and how much in today’s money\n## Ask in the order people think\nStart with goals — it is the part clients enjoy. Cash flow and assets follow naturally once they see why you need them.\n> If a number is a guess, write it down as a guess. Precision you do not have is worse than an honest range.',
            takeaways: ['Cash flow, balance sheet, protection and goals — in that checklist', 'Start with goals; the numbers follow', 'Record guesses as ranges, not false precision']}),
          F('Fact-find checklist', 4, {
            summary: 'A one-page checklist to keep beside you in a first meeting.',
            body: '## Before the meeting\n- Send the FQ link a day ahead\n- Read the input sheet if it is back\n## In the meeting\n- Goals, in the client’s words\n- Monthly surplus, emergency fund, loans\n- Existing cover and nominees',
            resources: [{name: 'Fact-find Checklist.pdf', kind: 'PDF', note: 'Print-ready'}]}),
        ]),
        M('Core Skills', [
          V('Turning goals into numbers', 14, {
            summary: 'Inflating a goal to its future cost, and working back to the monthly SIP that funds it.',
            body: '## Three steps\n- Today’s cost of the goal, in today’s rupees\n- Inflate it to the year the client needs it (education inflation is often 8–10%, not 6%)\n- Work out the monthly investment that reaches it at a return suited to the time horizon\n## A worked example\nA ₹20 lakh education goal in 12 years, at 9% education inflation, costs about ₹56 lakh then. At an assumed 11% return, that needs roughly ₹21,000 a month starting today.\n> Show the client what waiting costs: the same goal started three years later needs about 60% more each month.',
            takeaways: ['Use the inflation rate of the goal, not general inflation', 'Return assumptions must match the horizon', 'The cost of delay is the most persuasive number in the plan'],
            resources: [{name: 'Goal Calculator.xlsx', kind: 'XLSX', note: 'Inflation and SIP calculator'}]}),
          V('Risk profiling that holds up', 10, {
            summary: 'Separating risk capacity from risk tolerance, and recording both.',
            body: '## Capacity and tolerance are different\n**Capacity** is how much loss the client’s finances can absorb — set by income stability, dependants, time to goal.\n**Tolerance** is how much loss they can live with emotionally — found through the ISEQ and conversation.\n## When they disagree\nRecommend to the lower of the two, and say why.',
            takeaways: ['Capacity is financial; tolerance is emotional', 'Recommend to the lower of the two', 'Re-profile after life events']}),
          V('Asset allocation by goal horizon', 12, {
            summary: 'A simple, defensible way to set equity, debt and gold weights per goal.',
            body: '## Horizon first\n- Under 3 years: mostly debt and liquid funds\n- 3 to 7 years: a balanced mix, gliding toward debt as the date nears\n- Over 7 years: equity-led, within the client’s risk profile\n> Allocate per goal, then roll the goals up into one portfolio view for the client.',
            takeaways: ['Allocation is set per goal, by time to goal', 'Glide to debt in the last three years', 'Present one consolidated view']}),
          V('Worked example: Rohit’s three goals', 15, {
            summary: 'Allocating an emergency fund, a graduation goal and retirement for one client, step by step.',
            body: '## The client\nRohit, 36, salaried, two children (4 and 7). Moderate risk tolerance, high capacity.\n## The goals\n- Emergency fund of ₹4 lakh — now\n- Elder child’s graduation — 11 years\n- Retirement at 58 — 22 years\n## What the video shows\nEach goal gets its own split and a one-line reason, then the three roll up into one portfolio.',
            takeaways: ['Different goals of the same client get different allocations', 'Every weight needs a one-line reason']}),
        ]),
        M('Practical Project', [
          F('Project brief: the Mehta family plan', 6, {
            summary: 'A complete client file to plan from end to end.',
            body: '## Your brief\nThe Mehtas have completed their FQ, ISEQ and input sheet. Build their plan in BOSS: goals, cash flow ladder, allocation and the execution plan.\n- Use the fact-find in the client file\n- Every goal needs a funded SIP or a lump sum\n- Note one risk the family has not considered',
            resources: [{name: 'Mehta Family — Client File.pdf', kind: 'PDF', note: 'Fact-find, FQ and ISEQ results'}]}),
          V('Presenting the plan', 12, {
            summary: 'How to walk a family through their plan so they sign it.',
            body: '## Structure the meeting\n- Remind them of their goals, in their words\n- Show where they stand today — honestly\n- Show the plan, one goal at a time\n- Agree the first three actions and dates\n> Finish with the action, not the summary.',
            takeaways: ['Lead with their goals, in their words', 'One goal at a time', 'Close on the first three actions']}),
          V('Walkthrough: the Mehta plan, finished', 14, {
            summary: 'The completed Mehta plan in BOSS, reviewed screen by screen.',
            takeaways: ['Every goal funded or flagged', 'The execution plan names dates and owners']}),
        ]),
      ]}),
    base({
      title: 'Consultative Client Conversations', icon: '💬', color: '#0E7490', category: 'Communication', level: 'Intermediate',
      subtitle: 'Listen first, ask better questions, and handle objections without pressure.',
      description: 'The conversation skills behind discovery calls, review meetings and difficult news — shown in short videos of the situations advisers meet every week.',
      instructor: {name: 'Rahul Menon', title: 'Client Experience Lead'}, tags: ['discovery', 'objections', 'listening', 'reviews'],
      modules: [
        M('Listening and discovery', [V('Active listening in practice', 12, {summary: 'Reflecting, summarising and the power of the pause.'}),
          V('Questions that open people up', 9, {summary: 'Open, probing and confirming questions — and when to use each.'}),
          V('A discovery call, start to finish', 18, {summary: 'A full 15-minute discovery call, with commentary.'})]),
        M('Objections and difficult moments', [V('The four common objections', 14, {summary: '“I need to think about it”, fees, past losses and “my cousin handles it”.'}),
          V('Delivering bad news in a review', 10, {summary: 'When a goal is off track: how to say it and what to offer.'})]),
      ]}),
    base({
      title: 'Leading High-Performance Advisory Teams', icon: '🧭', color: '#6D28D9', category: 'Leadership', level: 'Advanced',
      subtitle: 'Coaching, pipeline reviews and building a team that grows without you in every meeting.',
      description: 'For team leads and senior partners: setting expectations, running weekly pipeline reviews, coaching through call reviews, and growing new partners into independent advisers.',
      instructor: {name: 'Vikram Sethi', title: 'Regional Director'}, tags: ['coaching', 'pipeline', 'partners', 'team'],
      modules: [
        M('Setting the standard', [V('What good looks like', 10, {summary: 'Activity, conversion and client outcomes — the three numbers that matter.'}),
          V('Weekly pipeline reviews', 12, {summary: 'A 30-minute review format that finds stuck deals early.'})]),
        M('Coaching', [V('Coaching through call reviews', 16, {summary: 'Listening to a call together and giving one piece of feedback.'}),
          V('Growing new partners', 11, {summary: 'From shadowing to independent: the first 90 days.'})]),
        M('Leading through change', [V('Handling a down quarter', 9, {summary: 'Keeping morale and activity up when markets fall.'})]),
      ]}),
    base({
      title: 'Designing Client-Ready Reports', icon: '🎨', color: '#BE185D', category: 'Design', level: 'Beginner',
      subtitle: 'Make portfolio reviews and plans clear enough to understand at a glance.',
      description: 'Simple design rules for the documents clients actually read: layout, charts that tell the truth, and plain language for numbers.',
      instructor: {name: 'Meera Kapoor', title: 'Brand & Communications'}, tags: ['reports', 'charts', 'presentation'],
      modules: [
        M('Clarity first', [V('One page, one message', 7, {summary: 'Deciding what each page is for before designing it.'}),
          V('Charts that tell the truth', 11, {summary: 'Choosing the right chart and avoiding misleading axes.'})]),
        M('Putting it together', [R('Writing numbers in plain language', 8, {summary: '“Your SIP is on track to reach ₹56 lakh by 2038.”'}),
          V('A report redesigned', 15, {summary: 'One real review page, redesigned on screen.'})]),
      ]}),
    base({
      title: 'SEBI & AMFI Compliance Essentials', icon: '🛡️', color: '#B45309', category: 'Compliance', level: 'Intermediate',
      subtitle: 'The rules every distributor and adviser must follow, explained with examples.',
      description: 'KYC, suitability, disclosure, commissions and record keeping — what the regulations require and how BOSS helps you stay compliant.',
      instructor: {name: 'Sanjay Iyer', title: 'Compliance Officer'}, tags: ['SEBI', 'AMFI', 'KYC', 'ARN', 'EUIN', 'suitability'],
      modules: [
        M('The rules', [V('KYC and client onboarding', 10, {summary: 'What must be collected and verified before any transaction.'}),
          V('Suitability and risk disclosure', 12, {summary: 'Matching products to the risk profile — and documenting it.'}),
          R('ARN, EUIN and the code of conduct', 9, {summary: 'Keeping registrations current and what the code forbids.'})]),
        M('In practice', [V('Record keeping in BOSS', 8, {summary: 'Where approvals, consents and documents are kept and for how long.'})]),
      ]}),
    base({
      title: 'Mutual Fund Product Deep Dive', icon: '🧮', color: '#4338CA', category: 'Technical', level: 'Advanced', status: 'Draft', publishedAt: undefined,
      access: {mode: 'employees'},
      subtitle: 'Categories, costs, taxation and how to compare schemes properly.',
      description: 'A draft course being prepared by the research desk.',
      instructor: {name: 'Research Desk', title: 'Product Research'}, tags: ['mutual funds', 'taxation', 'TER'],
      modules: [M('Scheme categories', [V('SEBI categorisation explained', 12, {summary: 'The 36 categories and what each may hold.'})]),
        M('Comparing schemes', [])]}),
  ];
}


/* =====================================================================
   THE COURSE ASSIGNMENT — a short test at the end of a course.

   Built in Setup › Skill Development Center › Courses › Edit › Assignment
   (course.assignment): a title, instructions, a pass mark, how many
   attempts, and questions — one answer, several answers, true / false, or
   a short written answer (scored by keywords, or kept for review). It
   opens by itself when a learner finishes every lesson (100%), and from the
   course page and the library card until it is passed. The server grades
   it (it never sends the answers to a learner's page) and keeps the result
   in sdcResults, which Learning Analytics and the person's profile read.
   ===================================================================== */
const SDC_QTYPES = {single: 'One answer', multi: 'Several answers', truefalse: 'True / False', text: 'Short written answer'};
function sdcAssignOf(c){ const a = c && c.assignment; return a && a.enabled && (a.questions || []).length ? a : null; }
function sdcResultsAll(){ return (Array.isArray(DB.sdcResults) ? DB.sdcResults : []).filter(r=>r && !r.deletedAt); }
function sdcMyResults(c){ return sdcResultsAll().filter(r=>r.userId === currentUser && r.courseId === c.id).sort((a, b)=>(a.attempt || 0) - (b.attempt || 0)); }
function sdcAssignPassed(c){ return sdcMyResults(c).some(r=>r.passed); }
function sdcAssignBest(c){ return sdcMyResults(c).reduce((b, r)=>(!b || r.pct > b.pct || (r.passed && !b.passed)) ? r : b, null); }
function sdcAssignLeft(c){ const a = sdcAssignOf(c); const max = a ? Number(a.maxAttempts) || 0 : 0; return max ? Math.max(0, max - sdcMyResults(c).length) : null; }
function sdcAssignBannerHtml(c){
  const a = sdcAssignOf(c);
  if(!a) return '';
  const pct = sdcPct(c), best = sdcAssignBest(c), left = sdcAssignLeft(c), preview = sdcState().preview;
  const meta = `${(a.questions || []).length} question${(a.questions || []).length === 1 ? '' : 's'} · pass mark ${Number(a.passPct) || 0}% · ${Number(a.maxAttempts) ? a.maxAttempts + ' attempt' + (a.maxAttempts == 1 ? '' : 's') : 'unlimited attempts'}`;
  let state, action = '';
  if(preview) state = 'Learners take it once they finish every lesson.';
  else if(best && best.passed) state = `✓ Passed with ${best.pct}% on attempt ${best.attempt} (${esc(fmtDate(best.submittedAt))}).`;
  else if(pct < 100) state = `Opens when you finish every lesson — you are at ${pct}%.`;
  else if(left === 0) state = `No attempts left. Best score ${best ? best.pct : 0}% (pass mark ${Number(a.passPct) || 0}%).`;
  else { state = best ? `Last score ${best.pct}% — ${left === null ? 'try again' : left + ' attempt' + (left === 1 ? '' : 's') + ' left'}.` : 'You have finished the course — the assignment is open.';
    action = `<button class="sdc-btn primary" onclick="sdcAssignOpen('${c.id}')">${best ? 'Try Again' : 'Take Assignment'}</button>`; }
  return `<div class="sdc-panel sdc-assign-banner" style="display:flex;align-items:center;gap:14px;margin:14px 0">
    <div style="font-size:28px">📝</div>
    <div style="flex:1"><b>${esc(a.title || 'Course assignment')}</b><div class="muted" style="font-size:13px">${esc(meta)}</div>
      <div style="font-size:13px;margin-top:2px">${state}</div></div>${action}</div>`;
}
function sdcAssignAfterComplete(c){
  if(!sdcAssignOf(c) || sdcAssignPassed(c) || sdcAssignLeft(c) === 0) return;
  const b = document.getElementById('sdcAssignBanner'); if(b) b.innerHTML = sdcAssignBannerHtml(c);
  setTimeout(()=>sdcAssignOpen(c.id, true), 900);
}
function sdcAssignOpen(courseId, justFinished){
  const c = sdcCourse(courseId), a = sdcAssignOf(c);
  if(!a) return;
  if(sdcPct(c) < 100){ alert('The assignment opens once you have finished every lesson of the course.'); return; }
  if(sdcAssignPassed(c)){ alert('You have already passed this assignment.'); return; }
  if(sdcAssignLeft(c) === 0){ alert('You have used every attempt at this assignment.'); return; }
  window._sdcAsgRun = {courseId, startedAt: new Date().toISOString(), i: -1, answers: {}, justFinished: !!justFinished};
  sdcAsgDraw();
}
/* One question at a time: an intro, then each question with a progress
   bar and dots, Previous / Next, and Submit on the last. Answers are kept
   as they are given, so going back shows them. */
function sdcAsgRunCourse(){ const r = window._sdcAsgRun; const c = r && sdcCourse(r.courseId); return {r, c, a: c && sdcAssignOf(c)}; }
function sdcAsgAnswered(q, v){ return !(v === undefined || v === '' || (Array.isArray(v) && !v.length)); }
function sdcAsgDraw(){
  const {r, c, a} = sdcAsgRunCourse(); if(!a) return;
  const qs = a.questions || [], n = qs.length, left = sdcAssignLeft(c);
  const title = '📝 ' + (a.title || 'Course assignment');
  if(r.i < 0){
    openModal(title, `<div class="sdc-asg">
      ${r.justFinished ? `<div class="sdc-asg-done">🎉 <b>Course complete.</b> One last step: this short assignment.</div>` : ''}
      <div class="sdc-asg-course">${esc(c.title)}</div>
      ${a.instructions ? `<p class="sdc-asg-intro">${esc(a.instructions)}</p>` : ''}
      <div class="sdc-asg-facts">
        <div><b>${n}</b><span>question${n === 1 ? '' : 's'}</span></div>
        <div><b>${Number(a.passPct) || 0}%</b><span>to pass</span></div>
        <div><b>${left === null ? '∞' : left}</b><span>attempt${left === 1 ? '' : 's'} left</span></div>
      </div>
      <p class="sdc-asg-note">One question at a time — you can go back before you submit. Your result goes on your profile under Learning Analytics.</p></div>`,
      `<button class="btn" onclick="closeModal()">Later</button><button class="btn primary" id="sdcAsgStart" onclick="sdcAsgGo(0)">Start →</button>`);
    return;
  }
  const q = qs[r.i], v = r.answers[q.id];
  const done = qs.filter(x=>sdcAsgAnswered(x, r.answers[x.id])).length;
  const opt = (type, val, label, on) => `<label class="sdc-asg-opt ${on ? 'on' : ''}"><input type="${type}" name="sdcq_${esc(q.id)}" value="${esc(val)}" ${on ? 'checked' : ''}
      onchange="sdcAsgPick('${esc(q.id)}', this)"><span class="mark"></span><span>${esc(label)}</span></label>`;
  let body = '';
  if(q.type === 'single') body = (q.options || []).map(o=>opt('radio', o.id, o.text, String(v) === o.id)).join('');
  else if(q.type === 'multi') body = `<div class="sdc-asg-hint">Choose every right answer.</div>` + (q.options || []).map(o=>opt('checkbox', o.id, o.text, (v || []).includes(o.id))).join('');
  else if(q.type === 'truefalse') body = `<div class="sdc-asg-tf">${opt('radio', 'true', 'True', v === 'true')}${opt('radio', 'false', 'False', v === 'false')}</div>`;
  else body = `<textarea class="sdc-asg-text" name="sdcq_${esc(q.id)}" rows="4" placeholder="Type your answer" oninput="sdcAsgPick('${esc(q.id)}', this)">${esc(v || '')}</textarea>`;
  const last = r.i === n - 1;
  openModal(title, `<div class="sdc-asg">
      <div class="sdc-asg-top"><span>Question <b>${r.i + 1}</b> of ${n}</span><span>${done} answered</span></div>
      <div class="sdc-asg-bar"><i style="width:${Math.round(100 * (r.i + 1) / n)}%"></i></div>
      <div class="sdc-asg-dots">${qs.map((x, k)=>`<button class="${k === r.i ? 'now' : ''} ${sdcAsgAnswered(x, r.answers[x.id]) ? 'ans' : ''}" onclick="sdcAsgGo(${k})" aria-label="Question ${k + 1}">${k + 1}</button>`).join('')}</div>
      <div class="sdc-asg-q"><div class="sdc-asg-type">${esc(SDC_QTYPES[q.type] || '')} · ${Number(q.points) || 1} mark${(Number(q.points) || 1) === 1 ? '' : 's'}</div>
        <h3>${esc(q.text || '')}</h3>
        <form id="sdcAsgForm" data-q="${esc(q.id)}" onsubmit="return false">${body}</form></div></div>`,
    `<button class="btn" ${r.i === 0 ? 'disabled' : ''} onclick="sdcAsgGo(${r.i - 1})">← Previous</button>
     ${last ? `<button class="btn primary" id="sdcAsgSubmit" onclick="sdcAssignSubmit()">Submit Answers</button>`
       : `<button class="btn primary" id="sdcAsgNext" onclick="sdcAsgGo(${r.i + 1})">Next →</button>`}`);
}
function sdcAsgPick(qid, el){
  const {r, a} = sdcAsgRunCourse(); if(!a) return;
  const q = (a.questions || []).find(x=>x.id === qid); if(!q) return;
  const form = document.getElementById('sdcAsgForm');
  if(q.type === 'multi') r.answers[qid] = [...form.querySelectorAll('input:checked')].map(e=>e.value);
  else if(q.type === 'text') r.answers[qid] = el.value;
  else r.answers[qid] = el.value;
  if(q.type !== 'text'){ form.querySelectorAll('.sdc-asg-opt').forEach(l=>l.classList.toggle('on', !!l.querySelector('input').checked)); }
  const dot = document.querySelectorAll('.sdc-asg-dots button')[r.i];
  if(dot) dot.classList.toggle('ans', sdcAsgAnswered(q, r.answers[qid]));
}
function sdcAsgGo(i){
  const {r, a} = sdcAsgRunCourse(); if(!a) return;
  r.i = Math.max(0, Math.min((a.questions || []).length - 1, i));
  sdcAsgDraw();
}
async function sdcAssignSubmit(){
  const {r: run, c, a} = sdcAsgRunCourse(); if(!a) return;
  const answers = {}; let blank = 0;
  (a.questions || []).forEach(x=>{
    const v = run.answers[x.id];
    if(sdcAsgAnswered(x, v)) answers[x.id] = v; else blank++;
  });
  if(blank && !confirm(blank + ' question(s) are not answered. Submit anyway?')) return;
  const btn = document.getElementById('sdcAsgSubmit'); if(btn){ btn.disabled = true; btn.textContent = 'Submitting…'; }
  let j = {};
  try {
    const resp = await fetch('/api/sdc/assignment/' + encodeURIComponent(c.id), {method: 'POST', credentials: 'same-origin',
      headers: Object.assign({'Content-Type': 'application/json'}, apiHeaders()), body: JSON.stringify({answers, startedAt: run.startedAt})});
    j = await resp.json().catch(()=>({}));
    if(!resp.ok || !j.ok) throw new Error(j.message || j.error || 'The assignment was not saved.');
  } catch(e){ if(btn){ btn.disabled = false; btn.textContent = 'Submit Answers'; } alert(e.message); return; }
  const res = j.result;
  const keep = Object.assign({}, res); delete keep.feedback; delete keep.attemptsLeft; delete keep.revealed;
  DB.sdcResults = (Array.isArray(DB.sdcResults) ? DB.sdcResults : []).filter(x=>x.id !== keep.id).concat([keep]);
  window._sdcAsgRun = null;
  const byQ = new Map((a.questions || []).map(x=>[x.id, x]));
  const optText = (x, ids) => (ids || []).map(id=>((x.options || []).find(o=>o.id === id) || {}).text || id).join(', ');
  const R = 34, C = 2 * Math.PI * R, dash = (C * res.pct / 100).toFixed(1);
  openModal((res.passed ? '✅ Passed — ' : '📝 Result — ') + (a.title || 'Course assignment'), `<div class="sdc-asg">
    <div class="sdc-asg-score ${res.passed ? 'pass' : 'fail'}">
      <svg viewBox="0 0 84 84" width="92" height="92" role="img" aria-label="Score ${res.pct}%"><circle cx="42" cy="42" r="${R}" class="trk"/>
        <circle cx="42" cy="42" r="${R}" class="val" stroke-dasharray="${dash} ${C.toFixed(1)}" transform="rotate(-90 42 42)"/>
        <text x="42" y="47" text-anchor="middle">${res.pct}%</text></svg>
      <div><b>${res.passed ? 'You passed.' : 'Not passed this time.'}</b>
        <div>${res.earned} of ${res.max} marks · pass mark ${res.passPct}% · attempt ${res.attempt}${res.attemptsLeft === null ? '' : ' · ' + res.attemptsLeft + ' left'}</div>
        ${res.pending ? `<div>${res.pending} written answer(s) kept for review</div>` : ''}
        <div class="muted">Saved on your profile under Learning Analytics.</div></div></div>
    ${(res.feedback || []).map((f, i)=>{ const x = byQ.get(f.qid) || {}; return `<div class="sdc-asg-fb ${f.correct === true ? 'ok' : f.correct === false ? 'no' : 'rev'}">
      <span class="ico">${f.correct === true ? '✓' : f.correct === false ? '✕' : '…'}</span>
      <div><div><b>${i + 1}.</b> ${esc(x.text || '')}</div>
      ${f.answer !== undefined ? `<div class="muted">Answer: ${esc(x.type === 'truefalse' ? (f.answer ? 'True' : 'False') : x.type === 'text' ? [].concat(f.answer).join(', ') : optText(x, f.answer))}</div>` : ''}
      ${f.explanation ? `<div class="muted">${esc(f.explanation)}</div>` : ''}</div></div>`; }).join('')}
    ${!res.revealed && !res.passed ? '<p class="sdc-asg-note">The right answers are shown once you pass or have used every attempt.</p>' : ''}</div>`,
  `<button class="btn" onclick="closeModal();render()">Close</button>${!res.passed && res.attemptsLeft !== 0 ? `<button class="btn primary" onclick="closeModal();sdcAssignOpen('${c.id}')">Try Again</button>` : ''}`);
  const b = document.getElementById('sdcAssignBanner'); if(b) b.innerHTML = sdcAssignBannerHtml(c);
}

/* ---- the builder's Assignment step ---- */
function sdcAsg(){ const d = window._sdcDraft; if(!d.assignment) d.assignment = {enabled: false, title: '', instructions: '', passPct: 70, maxAttempts: 3, questions: []}; return d.assignment; }
function sdcAssignProblems(d){
  const a = d.assignment;
  if(!a || !a.enabled) return [];
  const out = [];
  if(!(a.questions || []).length) out.push('at least one assignment question');
  // Something has to be markable, or every attempt would pass on nothing.
  else if(!(a.questions || []).some(q=>q.type !== 'text' || (q.keywords || []).length)) out.push('one question that can be marked (a choice, true / false, or a written answer with keywords)');
  (a.questions || []).forEach((q, i)=>{
    if(!String(q.text || '').trim()) out.push('the text of assignment question ' + (i + 1));
    if((q.type === 'single' || q.type === 'multi') && ((q.options || []).filter(o=>String(o.text || '').trim()).length < 2)) out.push('two or more options on question ' + (i + 1));
    if((q.type === 'single' || q.type === 'multi') && !(q.correct || []).length) out.push('the right answer on question ' + (i + 1));
  });
  return out;
}
function sdcAsgSet(k, v, redraw){ const a = sdcAsg(); a[k] = v; window._sdcDraft._dirty = true; if(redraw) render(); }
function sdcQ(qi){ return sdcAsg().questions[qi]; }
function sdcQAdd(type){
  const q = {id: uid('SDQ'), type, text: '', points: 1, explanation: ''};
  if(type === 'single' || type === 'multi') { q.options = [{id: uid('SDO'), text: ''}, {id: uid('SDO'), text: ''}]; q.correct = []; }
  if(type === 'truefalse') q.answer = true;
  if(type === 'text') q.keywords = [];
  sdcAsg().questions.push(q); sdcAsg().enabled = true; window._sdcDraft._dirty = true; render();
}
function sdcQSet(qi, k, v, redraw){ const q = sdcQ(qi); q[k] = v; window._sdcDraft._dirty = true; if(redraw) render(); }
function sdcQDel(qi){ if(!confirm('Remove question ' + (qi + 1) + '?')) return; sdcAsg().questions.splice(qi, 1); window._sdcDraft._dirty = true; render(); }
function sdcQMove(qi, dir){ const qs = sdcAsg().questions, j = qi + dir; if(j < 0 || j >= qs.length) return; [qs[qi], qs[j]] = [qs[j], qs[qi]]; window._sdcDraft._dirty = true; render(); }
function sdcOptAdd(qi){ sdcQ(qi).options.push({id: uid('SDO'), text: ''}); window._sdcDraft._dirty = true; render(); }
function sdcOptDel(qi, oi){ const q = sdcQ(qi); const o = q.options[oi]; q.options.splice(oi, 1); q.correct = (q.correct || []).filter(x=>x !== o.id); window._sdcDraft._dirty = true; render(); }
function sdcOptSet(qi, oi, v){ sdcQ(qi).options[oi].text = v; window._sdcDraft._dirty = true; }
function sdcOptCorrect(qi, oid, on){
  const q = sdcQ(qi);
  if(q.type === 'single') q.correct = on ? [oid] : [];
  else { q.correct = (q.correct || []).filter(x=>x !== oid); if(on) q.correct.push(oid); }
  window._sdcDraft._dirty = true;
}
function sdcStepAssignment(d){
  const a = sdcAsg();
  const qHtml = (q, qi)=>`<div class="sdc-panel" style="margin:10px 0;padding:12px">
    <div style="display:flex;gap:8px;align-items:center">
      <b style="min-width:26px">Q${qi + 1}</b><span class="sdc-chip">${esc(SDC_QTYPES[q.type] || q.type)}</span>
      <span style="flex:1"></span>
      <label class="muted" style="font-size:12px">Marks <input type="number" min="1" max="20" value="${Number(q.points) || 1}" style="width:60px" oninput="sdcQSet(${qi},'points',Number(this.value)||1)"></label>
      <button class="sdc-btn sm ghost" onclick="sdcQMove(${qi},-1)" title="Up">↑</button><button class="sdc-btn sm ghost" onclick="sdcQMove(${qi},1)" title="Down">↓</button>
      <button class="sdc-btn sm ghost danger" onclick="sdcQDel(${qi})">Remove</button></div>
    <div class="sdc-field" style="margin-top:8px"><label>Question</label><input value="${esc(q.text || '')}" placeholder="Ask something the course taught" oninput="sdcQSet(${qi},'text',this.value)"></div>
    ${q.type === 'single' || q.type === 'multi' ? `<div class="sdc-field"><label>Options — tick ${q.type === 'single' ? 'the right one' : 'every right one'}</label>
      ${(q.options || []).map((o, oi)=>`<div style="display:flex;gap:8px;align-items:center;margin:4px 0">
        <input type="${q.type === 'single' ? 'radio' : 'checkbox'}" name="sdcqc_${esc(q.id)}" ${(q.correct || []).includes(o.id) ? 'checked' : ''} onchange="sdcOptCorrect(${qi},'${esc(o.id)}',this.checked)" title="Right answer">
        <input style="flex:1" value="${esc(o.text || '')}" placeholder="Option ${oi + 1}" oninput="sdcOptSet(${qi},${oi},this.value)">
        ${(q.options || []).length > 2 ? `<button class="sdc-btn sm ghost danger" onclick="sdcOptDel(${qi},${oi})">✕</button>` : ''}</div>`).join('')}
      <button class="sdc-btn sm" onclick="sdcOptAdd(${qi})">+ Option</button></div>` : ''}
    ${q.type === 'truefalse' ? `<div class="sdc-field"><label>The statement is</label><select onchange="sdcQSet(${qi},'answer',this.value==='true')">
      <option value="true" ${q.answer ? 'selected' : ''}>True</option><option value="false" ${!q.answer ? 'selected' : ''}>False</option></select></div>` : ''}
    ${q.type === 'text' ? `<div class="sdc-field"><label>Keywords a right answer must contain (comma separated — leave empty to keep answers for review, unscored)</label>
      <input value="${esc((q.keywords || []).join(', '))}" placeholder="e.g. risk profile, time horizon" oninput="sdcQSet(${qi},'keywords',this.value.split(',').map(x=>x.trim()).filter(Boolean))"></div>` : ''}
    <div class="sdc-field"><label>Explanation shown after submitting (optional)</label><input value="${esc(q.explanation || '')}" oninput="sdcQSet(${qi},'explanation',this.value)"></div>
  </div>`;
  return `<div class="sdc-panel"><h3>Assignment</h3><p class="muted">A short assignment that opens by itself when a learner finishes every lesson.
      The result — score, pass or fail, attempts — is kept on their profile under Learning Analytics.</p>
    <label style="display:flex;gap:8px;align-items:center;margin:8px 0"><input type="checkbox" ${a.enabled ? 'checked' : ''} onchange="sdcAsgSet('enabled',this.checked,true)"> <b>End this course with an assignment</b></label>
    ${a.enabled ? `
    <div style="display:grid;grid-template-columns:2fr 1fr 1fr;gap:10px">
      <div class="sdc-field"><label>Title</label><input value="${esc(a.title || '')}" placeholder="e.g. Financial Planning — check your understanding" oninput="sdcAsgSet('title',this.value)"></div>
      <div class="sdc-field"><label>Pass mark (%)</label><input type="number" min="0" max="100" value="${Number(a.passPct) || 0}" oninput="sdcAsgSet('passPct',Math.min(100,Math.max(0,Number(this.value)||0)))"></div>
      <div class="sdc-field"><label>Attempts (0 = unlimited)</label><input type="number" min="0" max="20" value="${Number(a.maxAttempts) || 0}" oninput="sdcAsgSet('maxAttempts',Math.max(0,Number(this.value)||0))"></div>
    </div>
    <div class="sdc-field"><label>Instructions</label><textarea rows="2" oninput="sdcAsgSet('instructions',this.value)" placeholder="What the learner should know before starting">${esc(a.instructions || '')}</textarea></div>
    ${(a.questions || []).map(qHtml).join('') || '<p class="muted">No questions yet.</p>'}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">${Object.keys(SDC_QTYPES).map(t=>`<button class="sdc-btn sm" onclick="sdcQAdd('${t}')">+ ${esc(SDC_QTYPES[t])}</button>`).join('')}</div>
    ${sdcAssignProblems(window._sdcDraft).length ? `<p class="muted" style="margin-top:10px">Still needed before publishing: ${esc(sdcAssignProblems(window._sdcDraft).join(', '))}.</p>` : ''}` : ''}
    <div class="sdc-build-foot"><button class="sdc-btn" onclick="sdcStepTo(2)">← Curriculum</button><button class="sdc-btn primary" onclick="sdcStepTo(4)">Next: Access & Publish →</button></div>
  </div>`;
}

/* =====================================================================
   LEARNING ANALYTICS — what each person has learned: courses given to
   them, progress, completions, learning time, and assignment results.
   One card (sdcAnalyticsCardHtml) used on the person's profile and in the
   Learning Analytics sub-module (route sdcanalytics), which adds the team
   and course views for managers.
   ===================================================================== */
function sdcGivenTo(c, t){
  if(!c || c.deletedAt || c.status !== 'Published' || !t) return false;
  const a = sdcAccessOf(c), partner = !!(t.partnerPobId || t.partnerTeamOf);
  if(a.mode === 'employees') return !partner;
  if(a.mode === 'partners') return partner;
  if(a.mode === 'selected') return a.users.indexOf(t.id) >= 0;
  return true;
}
function sdcMemberStats(t){
  const prog = sdcProgAll().filter(p=>p && p.userId === t.id && !p.deletedAt);
  const results = sdcResultsAll().filter(r=>r.userId === t.id);
  const ids = new Set(prog.map(p=>p.courseId).concat(results.map(r=>r.courseId)));
  sdcCourses().filter(c=>sdcGivenTo(c, t)).forEach(c=>ids.add(c.id));
  const rows = [...ids].map(cid=>{
    const c = sdcCourse(cid), p = prog.find(x=>x.courseId === cid);
    const rs = results.filter(r=>r.courseId === cid).sort((a, b)=>(a.attempt || 0) - (b.attempt || 0));
    const lessons = c ? sdcLessons(c) : [];
    const done = p && p.done ? lessons.filter(x=>p.done[x.l.id]) : [];
    const pct = lessons.length ? Math.round(100 * done.length / lessons.length) : (p && p.completedAt ? 100 : 0);
    const secs = done.reduce((n, x)=>n + (Number(x.l.videoSeconds) || (Number(x.l.minutes) || 0) * 60), 0);
    const best = rs.reduce((b, r)=>(!b || r.pct > b.pct || (r.passed && !b.passed)) ? r : b, null);
    const a = c && sdcAssignOf(c);
    let asg = 'No assignment';
    if(best && best.passed) asg = 'Passed';
    else if(best) asg = (a && Number(a.maxAttempts) && rs.length >= Number(a.maxAttempts)) ? 'Failed' : 'Not passed yet';
    else if(a) asg = pct >= 100 ? 'Due' : 'After the course';
    return {cid, title: c ? c.title : (rs[0] && rs[0].courseTitle) || 'A course no longer in the library', category: c ? c.category : (rs[0] && rs[0].category) || '',
      pct, started: !!(p && p.done && Object.keys(p.done).length), completedAt: p && p.completedAt, lastAt: (p && p.updatedAt) || (rs.length && rs[rs.length - 1].submittedAt) || '',
      secs, attempts: rs.length, best, asg, results: rs};
  }).sort((a, b)=>String(b.lastAt || '').localeCompare(String(a.lastAt || '')));
  const taken = rows.filter(r=>r.attempts);
  return {rows, assigned: rows.length, started: rows.filter(r=>r.started).length, completed: rows.filter(r=>r.pct >= 100).length,
    inProgress: rows.filter(r=>r.started && r.pct < 100).length, secs: rows.reduce((n, r)=>n + r.secs, 0),
    taken: taken.length, passed: rows.filter(r=>r.asg === 'Passed').length,
    avg: taken.length ? Math.round(taken.reduce((n, r)=>n + r.best.pct, 0) / taken.length) : null,
    last: rows.map(r=>r.lastAt).filter(Boolean).sort().pop() || ''};
}
function sdcHours(secs){ secs = Math.round(secs || 0); if(secs > 0 && secs < 60) return secs + 's'; const h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60); return h ? h + 'h ' + m + 'm' : m + 'm'; }
function sdcAsgBadge(r){
  const cls = r.asg === 'Passed' ? 'good' : r.asg === 'Failed' ? 'critical' : r.asg === 'Due' || r.asg === 'Not passed yet' ? 'warning' : 'none';
  const ico = {good: '✓', critical: '✕', warning: '!', none: '–'}[cls];
  return `<span class="sdc-an-status ${cls}"><i>${ico}</i>${esc(r.asg)}${r.best ? ' · ' + r.best.pct + '%' : ''}</span>`;
}

/* ---- charts: inline SVG, no library (the page loads none). Colours are
   roles in skill-center.css (.sdc-an): --an-1 blue, --an-2 orange, --an-3
   aqua, validated for both themes; status colours only with an icon and a
   word. Every mark has a tooltip (data-tip); every chart has its numbers
   in words beside it or a table below. ---- */
function sdcTipWire(){
  if(window._sdcTipWired) return; window._sdcTipWired = true;
  let tip = null;
  const show = (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if(!t || !t.closest('.sdc-an')){ if(tip) tip.style.display = 'none'; return; }
    if(!tip){ tip = document.createElement('div'); tip.className = 'sdc-an-tip'; document.body.appendChild(tip); }
    tip.innerHTML = t.getAttribute('data-tip'); tip.style.display = 'block';
    const x = Math.min(window.innerWidth - tip.offsetWidth - 12, e.clientX + 14), y = Math.max(8, e.clientY - tip.offsetHeight - 12);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  };
  document.addEventListener('mousemove', show, true);
  document.addEventListener('scroll', ()=>{ if(tip) tip.style.display = 'none'; }, true);
}
const sdcTipText = (html) => esc(html).replace(/&lt;(\/?)b&gt;/g, '<$1b>').replace(/&lt;br&gt;/g, '<br>');
function sdcDonut(parts, centre, sub){
  const total = parts.reduce((n, p)=>n + p.v, 0);
  const R = 52, W = 14, C = 2 * Math.PI * R, gap = total && parts.filter(p=>p.v).length > 1 ? 2.5 : 0;
  let at = 0;
  const arcs = parts.filter(p=>p.v).map(p=>{
    const len = Math.max(0, C * p.v / total - gap), off = -at; at += C * p.v / total;
    return `<circle cx="70" cy="70" r="${R}" fill="none" stroke="var(${p.c})" stroke-width="${W}" stroke-linecap="butt"
      stroke-dasharray="${len.toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}" transform="rotate(-90 70 70)"
      data-tip="${sdcTipText('<b>' + p.l + '</b><br>' + p.v + ' · ' + Math.round(100 * p.v / total) + '%')}" class="sdc-an-hit"/>`;
  }).join('');
  return `<div class="sdc-an-donut">
    <svg viewBox="0 0 140 140" role="img" aria-label="${esc(parts.map(p=>p.l + ' ' + p.v).join(', '))}">
      <circle cx="70" cy="70" r="${R}" fill="none" class="trk" stroke-width="${W}"/>${arcs}
      <text x="70" y="70" text-anchor="middle" class="big">${esc(centre)}</text><text x="70" y="88" text-anchor="middle" class="sm">${esc(sub)}</text></svg>
    <ul class="sdc-an-legend">${parts.map(p=>`<li><span class="sw" style="background:var(${p.c})"></span>${esc(p.l)}<b>${p.v}</b></li>`).join('')}</ul></div>`;
}
/* Horizontal bars, one hue (a magnitude per row); an optional marker line
   (the pass mark). Values are written at the end of each bar. */
function sdcBars(rows, opts){
  const o = opts || {}, max = o.max || Math.max(1, ...rows.map(r=>r.v));
  if(!rows.length) return `<div class="sdc-an-empty">${esc(o.empty || 'Nothing to show yet.')}</div>`;
  return `<div class="sdc-an-bars">${rows.map(r=>`<div class="row" data-tip="${sdcTipText('<b>' + r.l + '</b><br>' + (r.tip || (r.v + (o.unit || ''))))}">
      <span class="lbl" title="${esc(r.l)}">${esc(r.l)}</span>
      <span class="track">${o.mark !== undefined ? `<i class="mark" style="left:${(100 * o.mark / max).toFixed(1)}%" title="${esc(o.markLabel || '')}"></i>` : ''}
        <i class="fill" style="width:${Math.max(r.v ? 1.5 : 0, 100 * r.v / max).toFixed(1)}%;background:var(${r.c || o.c || '--an-1'})"></i></span>
      <span class="val">${esc(r.txt !== undefined ? r.txt : r.v + (o.unit || ''))}</span></div>`).join('')}
    ${o.mark !== undefined ? `<div class="sdc-an-note"><i class="mk"></i>${esc(o.markLabel || '')}</div>` : ''}</div>`;
}
/* Learning activity per week, last 12 weeks: lessons finished (area +
   line, one series) with a hover column per week. */
function sdcActivity(peopleIds){
  const ids = new Set(peopleIds);
  const weekStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const now = weekStart(new Date()), weeks = [];
  for(let k = 11; k >= 0; k--){ const w = new Date(now); w.setDate(w.getDate() - 7 * k); weeks.push({t: w.getTime(), n: 0, a: 0}); }
  const slot = (iso) => { const t = weekStart(iso).getTime(); return weeks.find(w=>w.t === t); };
  sdcProgAll().filter(p=>p && ids.has(p.userId)).forEach(p=>Object.values(p.done || {}).forEach(iso=>{ const w = iso && slot(iso); if(w) w.n++; }));
  sdcResultsAll().filter(r=>ids.has(r.userId)).forEach(r=>{ const w = r.submittedAt && slot(r.submittedAt); if(w) w.a++; });
  // Drawn at about the size it is shown (the wide panel), so text stays text-sized.
  const W = 1100, H = 230, L = 34, B = 26, T = 12, max = Math.max(4, ...weeks.map(w=>w.n));
  const step = (W - L - 10) / (weeks.length - 1);
  const x = (i) => L + i * step, y = (v) => T + (H - T - B) * (1 - v / max);
  const pts = weeks.map((w, i)=>[x(i), y(w.n)]);
  const line = pts.map((p, i)=>(i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const area = line + ` L ${x(weeks.length - 1).toFixed(1)} ${y(0)} L ${x(0)} ${y(0)} Z`;
  const ticks = [0, Math.round(max / 2), max];
  const fmt = (t) => new Date(t).toLocaleDateString('en-IN', {day: 'numeric', month: 'short'});
  const total = weeks.reduce((n, w)=>n + w.n, 0);
  return `<svg class="sdc-an-line" viewBox="0 0 ${W} ${H}" role="img" aria-label="Lessons finished per week, last 12 weeks: ${total} in all">
    ${ticks.map(v=>`<line x1="${L}" x2="${W - 10}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="ax">${v}</text>`).join('')}
    <path d="${area}" class="area"/><path d="${line}" class="ln"/>
    ${weeks.map((w, i)=>i % 2 === 0 || i === weeks.length - 1 ? `<text x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === weeks.length - 1 ? 'end' : 'middle'}" class="ax">${fmt(w.t)}</text>` : '').join('')}
    ${pts.map((p, i)=>weeks[i].n ? `<circle cx="${p[0]}" cy="${p[1]}" r="4.5" class="dot"/>` : '').join('')}
    ${weeks.map((w, i)=>`<rect x="${(x(i) - step / 2).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${H - T - B}" class="col"
      data-tip="${sdcTipText('<b>Week of ' + fmt(w.t) + '</b><br>' + w.n + ' lesson' + (w.n === 1 ? '' : 's') + ' finished<br>' + w.a + ' assignment' + (w.a === 1 ? '' : 's') + ' submitted')}"/>`).join('')}
  </svg>`;
}
function sdcTile(n, l, sub, accent){
  return `<div class="sdc-an-tile"${accent ? ` style="--tile:var(${accent})"` : ''}><span class="l">${esc(l)}</span><b>${esc(String(n))}</b>${sub ? `<span class="s">${sub}</span>` : ''}</div>`;
}
function sdcCourseList(st){
  if(!st.rows.length) return `<div class="sdc-an-empty">No courses yet.</div>`;
  return `<div class="sdc-an-courses">${st.rows.map(r=>`<div class="sdc-an-course">
      <div class="top"><div><b>${esc(r.title)}</b><span>${esc(r.category || '')}</span></div>${sdcAsgBadge(r)}</div>
      <div class="prog" data-tip="${sdcTipText('<b>' + r.title + '</b><br>' + r.pct + '% complete' + (r.completedAt ? '<br>Completed ' + fmtDate(r.completedAt) : ''))}"><i style="width:${r.pct}%"></i></div>
      <div class="meta"><span>${r.pct}% complete</span><span>${r.completedAt ? 'Completed ' + esc(fmtDate(r.completedAt)) : r.lastAt ? 'Last active ' + esc(fmtDate(r.lastAt)) : 'Not started'}</span>
        <span>${r.attempts ? r.attempts + ' attempt' + (r.attempts === 1 ? '' : 's') : ''}</span></div></div>`).join('')}</div>`;
}
/* One person's analytics: their tiles, a progress donut, their scores per
   course, their weekly activity, and every course. On profiles and in the
   sub-module. */
function sdcAnalyticsCardHtml(memberId, opts){
  const o = opts || {};
  const t = (DB.team || []).find(x=>x.id === memberId);
  if(!t) return '';
  setTimeout(sdcTipWire, 0);
  const st = sdcMemberStats(t);
  const scored = st.rows.filter(r=>r.best);
  return `<div class="sdc-an ${o.bare ? 'bare' : 'card'}" style="${o.bare ? '' : 'margin-top:14px'}">
    ${o.noTitle ? '' : `<div class="sdc-an-head"><div><h2>🎓 Learning Analytics</h2><p>Courses, progress and assignment results${t.id === currentUser ? '' : ' for ' + esc(t.name)}.</p></div></div>`}
    <div class="sdc-an-tiles">
      ${sdcTile(st.completed + ' / ' + st.assigned, 'Courses completed', st.inProgress ? st.inProgress + ' in progress' : '', '--an-1')}
      ${sdcTile(st.taken ? st.passed + ' / ' + st.taken : '—', 'Assignments passed', st.taken ? Math.round(100 * st.passed / st.taken) + '% pass rate' : 'none taken yet', '--an-3')}
      ${sdcTile(st.avg === null ? '—' : st.avg + '%', 'Average score', scored.length ? 'best attempt per course' : '', '--an-2')}
      ${sdcTile(sdcHours(st.secs), 'Learning time', 'videos and readings finished')}
    </div>
    <div class="sdc-an-grid ${o.compact ? 'compact' : ''}">
      <section class="sdc-an-panel"><h3>Course progress</h3>${sdcDonut([
        {l: 'Completed', v: st.completed, c: '--an-1'}, {l: 'In progress', v: st.inProgress, c: '--an-2'},
        {l: 'Not started', v: Math.max(0, st.assigned - st.completed - st.inProgress), c: '--an-0'}], st.assigned ? Math.round(100 * st.completed / st.assigned) + '%' : '—', 'completed')}</section>
      <section class="sdc-an-panel"><h3>Assignment scores</h3>${sdcBars(scored.map(r=>({l: r.title, v: r.best.pct, txt: r.best.pct + '%',
        tip: r.best.pct + '% · ' + (r.best.passed ? 'passed' : 'not passed') + ' · ' + r.attempts + ' attempt' + (r.attempts === 1 ? '' : 's')})),
        {max: 100, mark: scored.length ? Math.round(scored.reduce((n, r)=>n + (r.best.passPct || 0), 0) / scored.length) : undefined, markLabel: 'Pass mark', empty: 'No assignment taken yet.'})}</section>
      ${o.compact ? '' : `<section class="sdc-an-panel wide"><h3>Learning activity <span>lessons finished per week · last 12 weeks</span></h3>${sdcActivity([t.id])}</section>`}
    </div>
    <section class="sdc-an-panel"><h3>Courses</h3>${sdcCourseList(st)}</section>
  </div>`;
}
/* Whom this viewer's analytics covers: everybody for a course manager; for
   anybody else, themselves and — on team or branch scope — the people below
   them they may see (the server sends only the results in their reach). */
function sdcAnalyticsPeople(){
  const meM = me();
  return (DB.team || []).filter(t=>t && t.id && !t.deletedAt && !t.directoryOnly).filter(t=>{
    if(t.id === currentUser) return true;
    if(sdcMayManage()) return true;
    if(!meM || scopeParts(meM.scope).join() === 'own') return false;
    return typeof maySeeMember === 'function' ? maySeeMember(t) : false;
  });
}
function viewSdcAnalytics(){
  setTimeout(sdcTipWire, 0);
  const F = window._sdcAF || (window._sdcAF = {q: '', kind: 'All', course: '', open: '', tab: ''});
  const people = sdcAnalyticsPeople();
  const others = people.filter(t=>t.id !== currentUser);
  const tab = others.length ? (F.tab || 'team') : 'mine';
  const tabs = others.length ? `<div class="sdc-an-tabs">${[['team', '👥 Team'], ['courses', '📚 Courses'], ['mine', '🎓 My learning']].map(([k, l])=>`<button class="${tab === k ? 'on' : ''}" onclick="window._sdcAF.tab='${k}';render()">${l}</button>`).join('')}</div>` : '';
  const head = `<div class="sdc-an-head"><div><h2>Learning Analytics</h2><p>${others.length ? (sdcMayManage() ? 'Everybody’s learning' : 'Your learning and your team’s') : 'Your courses, progress and assignment results'} — completions, scores and activity.</p></div>${tabs}</div>`;
  if(tab === 'mine') return `<div class="sdc-an sdc-an-page">${head}${sdcAnalyticsCardHtml(currentUser, {noTitle: true, bare: true})}</div>`;
  const q = F.q.trim().toLowerCase();
  const isPartner = (t) => !!(t.partnerPobId || t.partnerTeamOf);
  const list = others.filter(t=>(F.kind === 'All' || (F.kind === 'Partners') === isPartner(t)) && (!q || String(t.name || '').toLowerCase().includes(q)))
    .map(t=>({t, st: sdcMemberStats(t)})).filter(x=>!F.course || x.st.rows.some(r=>r.cid === F.course))
    .sort((a, b)=>(b.st.completed - a.st.completed) || String(b.st.last || '').localeCompare(String(a.st.last || '')) || String(a.t.name).localeCompare(String(b.t.name)));
  const S = list.map(x=>x.st), sum = (f) => S.reduce((n, s)=>n + f(s), 0);
  const scored = S.filter(s=>s.avg !== null);
  const courses = sdcCourses().filter(c=>c.status === 'Published');
  const courseRows = courses.map(c=>{
    const rs = list.map(x=>x.st.rows.find(r=>r.cid === c.id)).filter(Boolean), taken = rs.filter(r=>r.attempts);
    return {c, given: rs.length, started: rs.filter(r=>r.started).length, done: rs.filter(r=>r.pct >= 100).length, taken: taken.length,
      passed: rs.filter(r=>r.asg === 'Passed').length, failed: rs.filter(r=>r.asg === 'Failed').length, pending: rs.filter(r=>r.asg === 'Not passed yet' || r.asg === 'Due').length,
      avg: taken.length ? Math.round(taken.reduce((n, r)=>n + r.best.pct, 0) / taken.length) : null};
  });
  const filters = `<div class="sdc-an-filters">
      <label class="sdc-an-search"><span>⌕</span><input placeholder="Search a person" value="${esc(F.q)}" oninput="window._sdcAF.q=this.value;clearTimeout(window._sdcAT);window._sdcAT=setTimeout(render,250)"></label>
      <div class="sdc-an-seg" style="display:none">${['All', 'Employees', 'Partners'].map(k=>`<button class="${F.kind === k ? 'on' : ''}" onclick="window._sdcAF.kind='${k}';render()">${k}</button>`).join('')}</div>
      <select class="sdc-an-select" onchange="window._sdcAF.course=this.value;render()"><option value="">Every course</option>${courses.map(c=>`<option value="${esc(c.id)}" ${F.course === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select>
      <span class="sdc-an-count">${list.length} ${list.length === 1 ? 'person' : 'people'}</span></div>`;
  const tiles = `<div class="sdc-an-tiles">
      ${sdcTile(list.filter(x=>x.st.started).length + ' / ' + list.length, 'People learning', 'started at least one course', '--an-1')}
      ${sdcTile(sum(s=>s.completed), 'Course completions', sum(s=>s.inProgress) + ' in progress', '--an-1')}
      ${sdcTile(sum(s=>s.taken) ? Math.round(100 * sum(s=>s.passed) / sum(s=>s.taken)) + '%' : '—', 'Assignment pass rate', sum(s=>s.passed) + ' passed of ' + sum(s=>s.taken) + ' taken', '--an-3')}
      ${sdcTile(scored.length ? Math.round(scored.reduce((n, s)=>n + s.avg, 0) / scored.length) + '%' : '—', 'Average score', 'across people with a result', '--an-2')}
      ${sdcTile(sdcHours(sum(s=>s.secs)), 'Learning time', 'all people together')}
    </div>`;
  if(tab === 'courses'){
    return `<div class="sdc-an sdc-an-page">${head}${filters}${tiles}
      <div class="sdc-an-grid">
        <section class="sdc-an-panel"><h3>Completion rate by course</h3>${sdcBars(courseRows.filter(r=>r.given).map(r=>({l: r.c.title, v: Math.round(100 * r.done / r.given), txt: Math.round(100 * r.done / r.given) + '%',
          tip: r.done + ' of ' + r.given + ' completed · ' + r.started + ' started'})), {max: 100, empty: 'No course has been given to anybody yet.'})}</section>
        <section class="sdc-an-panel"><h3>Average assignment score by course</h3>${sdcBars(courseRows.filter(r=>r.taken).map(r=>({l: r.c.title, v: r.avg, txt: r.avg + '%', c: '--an-2',
          tip: r.avg + '% average · ' + r.passed + ' passed of ' + r.taken})), {max: 100, empty: 'No assignment taken yet.'})}</section>
        <section class="sdc-an-panel wide"><h3>Assignment outcomes <span>per course</span></h3>${courseRows.filter(r=>r.taken).length ? `<div class="sdc-an-stack">
          ${courseRows.filter(r=>r.taken).map(r=>{ const tot = r.passed + r.failed + r.pending || 1; const seg = (n, cls, l) => n ? `<i class="${cls}" style="width:${(100 * n / tot).toFixed(1)}%" data-tip="${sdcTipText('<b>' + r.c.title + '</b><br>' + l + ': ' + n)}"></i>` : '';
            return `<div class="row"><span class="lbl">${esc(r.c.title)}</span><span class="bar">${seg(r.passed, 'good', 'Passed')}${seg(r.pending, 'warning', 'Not passed yet')}${seg(r.failed, 'critical', 'Failed')}</span>
              <span class="val">✓ ${r.passed} · ! ${r.pending} · ✕ ${r.failed}</span></div>`; }).join('')}
          <ul class="sdc-an-legend inline"><li><span class="sw st-good"></span>✓ Passed</li><li><span class="sw st-warning"></span>! Not passed yet</li><li><span class="sw st-critical"></span>✕ Failed (no attempts left)</li></ul></div>` : '<div class="sdc-an-empty">No assignment taken yet.</div>'}</section>
      </div>
      <section class="sdc-an-panel"><h3>Every course</h3><div class="table-wrap"><table class="sdc-an-table"><thead><tr><th>Course</th><th class="n">Given to</th><th class="n">Started</th><th class="n">Completed</th><th class="n">Completion</th><th class="n">Pass rate</th><th class="n">Average score</th></tr></thead><tbody>
        ${courseRows.map(r=>`<tr><td><b>${esc(r.c.title)}</b><span class="sub">${esc(r.c.category || '')}${sdcAssignOf(r.c) ? ' · 📝 assignment' : ''}</span></td>
          <td class="n">${r.given}</td><td class="n">${r.started}</td><td class="n">${r.done}</td><td class="n">${r.given ? Math.round(100 * r.done / r.given) + '%' : '—'}</td>
          <td class="n">${r.taken ? Math.round(100 * r.passed / r.taken) + '%' : '—'}</td><td class="n">${r.avg === null ? '—' : r.avg + '%'}</td></tr>`).join('')}
      </tbody></table></div></section></div>`;
  }
  const top = list.filter(x=>x.st.completed || x.st.started).slice(0, 8);
  return `<div class="sdc-an sdc-an-page">${head}${filters}${tiles}
    <div class="sdc-an-grid">
      <section class="sdc-an-panel"><h3>Course progress <span>all courses given to these people</span></h3>${sdcDonut([
        {l: 'Completed', v: sum(s=>s.completed), c: '--an-1'}, {l: 'In progress', v: sum(s=>s.inProgress), c: '--an-2'},
        {l: 'Not started', v: Math.max(0, sum(s=>s.assigned) - sum(s=>s.completed) - sum(s=>s.inProgress)), c: '--an-0'}],
        sum(s=>s.assigned) ? Math.round(100 * sum(s=>s.completed) / sum(s=>s.assigned)) + '%' : '—', 'completed')}</section>
      <section class="sdc-an-panel"><h3>Top learners <span>courses completed</span></h3>${sdcBars(top.map(x=>({l: x.t.name, v: x.st.completed,
        tip: x.st.completed + ' completed · ' + x.st.inProgress + ' in progress' + (x.st.avg !== null ? ' · average score ' + x.st.avg + '%' : '')})), {empty: 'Nobody has started a course yet.'})}</section>
      <section class="sdc-an-panel wide"><h3>Learning activity <span>lessons finished per week · last 12 weeks</span></h3>${sdcActivity(list.map(x=>x.t.id))}</section>
    </div>
    <section class="sdc-an-panel"><h3>People <span>click a person for their full analytics</span></h3>
      <div class="table-wrap"><table class="sdc-an-table" id="sdcAnalyticsPeople"><thead><tr><th>Person</th><th>Type</th><th>Courses completed</th><th class="n">Assignments passed</th><th class="n">Average score</th><th class="n">Learning time</th><th>Last activity</th></tr></thead><tbody>
        ${list.map(({t, st})=>`<tr class="click ${F.open === t.id ? 'open' : ''}" onclick="window._sdcAF.open=window._sdcAF.open==='${esc(t.id)}'?'':'${esc(t.id)}';render()">
          <td><span class="sdc-an-person"><span class="av">${esc(sdcInitials(t.name))}</span><b>${esc(t.name)}</b></span></td>
          <td><span class="sdc-an-kind ${isPartner(t) ? 'p' : 'e'}">${t.partnerPobId ? 'Partner' + (t.partnerLevel ? ' ' + esc(t.partnerLevel) : '') : t.partnerTeamOf ? 'Partner staff' : 'Employee'}</span></td>
          <td><span class="sdc-an-mini" data-tip="${sdcTipText('<b>' + t.name + '</b><br>' + st.completed + ' of ' + st.assigned + ' courses completed')}"><i style="width:${st.assigned ? Math.round(100 * st.completed / st.assigned) : 0}%"></i></span> ${st.completed} / ${st.assigned}</td>
          <td class="n">${st.passed} / ${st.taken}</td><td class="n">${st.avg === null ? '—' : st.avg + '%'}</td>
          <td class="n">${sdcHours(st.secs)}</td><td>${st.last ? esc(fmtDate(st.last)) : '—'}</td></tr>
          ${F.open === t.id ? `<tr class="detail"><td colspan="7">${sdcAnalyticsCardHtml(t.id, {bare: true, compact: true})}</td></tr>` : ''}`).join('')}
      </tbody></table></div></section></div>`;
}
