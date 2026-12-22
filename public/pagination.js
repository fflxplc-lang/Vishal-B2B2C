/* =====================================================================
   PAGINATION — 15 RECORDS A PAGE, EVERYWHERE (30-11-2026)

   Every list of records BOSS draws as a table — in a module, a dashboard,
   Setup, a client's or lead's tabs, a dialog — shows at most 15 rows at a
   time, with ‹ Previous, the page numbers, Next ›, "Page n of N" and
   "16–30 of 142" under it.

   HOW, AND WHY THIS WAY. Every screen in BOSS draws its list from the
   records it holds, after its own search, filters, cards and sorting. So
   paging the drawn rows pages exactly what those produced, on every screen
   at once, without touching how any of them decides what to show — the
   business logic, permissions and links between records are what they were.
   A row on another page is hidden, not removed: a form inside a table still
   reads every one of its fields, "select all" still means every record the
   filters leave (it works from the records, not the rows), and an export
   still writes them all.

   STATE. Each table keeps its page while the screen redraws — after a
   record is added, edited or deleted the page stays, moved back only if it
   no longer exists. Typing in a search box or changing a filter starts the
   list from page 1. The table search that hides rows as you type
   (filterTable) is paged too: only the rows that match are counted.

   LEFT WHOLE: tables that are a layout, not a list — the review workbook,
   the planner sheets, form grids, the permissions matrix, the upload
   matrix, allocation documents, calendars and attendance grids, client
   pages outside BOSS — and any table marked data-nopage.
   ===================================================================== */
const PG_SIZE = 15;
/* BIG LISTS BUILD ONLY THEIR PAGE (01-12-2026). Measured on a firm-sized store
   (tests/perf/view-bench.js): LMS, CMS, RMS and DST built every record as a row —
   2,300 to 3,000 rows, 37,000 to 57,000 elements — and then hid all but 15.
   That was 0.65 s to 1.9 s for each draw of those pages, paid again after every
   save and every colleague's change. They now hand their filtered, sorted list
   to pgSlice, which keeps the page and returns only its 15 records; the pager
   counts the whole list and turns the page by redrawing. Search, filters,
   sorting, cards and "select all" still work on every record (select all reads
   the full list kept here, not the rows drawn). */
window._pgVirtual = window._pgVirtual || {};
window._pgFullIds = window._pgFullIds || {};
function pgViewKey(){ return (typeof currentView !== 'undefined' ? currentView : '') + ':' + (window._navArg || ''); }
function pgSlice(tableId, list, module){
  const key = pgViewKey() + '|p|' + tableId;
  list = list || [];
  if(module) window._pgFullIds[module] = {view: pgViewKey(), ids: list.map(r=>r && r.id).filter(Boolean)};
  if(list.length <= PG_SIZE){ delete window._pgVirtual[key]; return list; }
  const pages = Math.ceil(list.length / PG_SIZE);
  if(window._pg[key] === 'all'){ window._pgVirtual[key] = {total: list.length, page: 'all', pages, from: 0}; return list; }
  let page = Number(window._pg[key]) || 1;
  if(page > pages) page = pages;
  if(page < 1) page = 1;
  window._pg[key] = page;
  const from = (page - 1) * PG_SIZE;
  window._pgVirtual[key] = {total: list.length, page, pages, from};
  return list.slice(from, from + PG_SIZE);
}
/* Every record a big list's filters leave, for "select all" (null when the list is not one of them). */
function pgAllIds(module){
  const f = window._pgFullIds[module];
  return f && f.view === pgViewKey() ? f.ids.slice() : null;
}
const PG_SKIP = ['[data-nopage]', '#rrOverlay', '.fqx', '.public-wrap', '.xl-grid', '.xl-goals-table', '.cv-table', '.se-t', '.form-grid', '.form-rows',
  '.perm-table', '.ma-matrix', '.iseq-matrix', '.hmb-grid', '.alloc-bp-t', '.alloc-grand', '.alloc-doc-table', '.cpf-etable', '.cg-tbl', '.bp-how-tbl', '.ah-table',
  '.cal-grid', '.dwt-grid'].join(',');
window._pg = window._pg || {};
let pgBusy = false;

/* A row that only spells out the row above it (a full-width detail line) turns the page with it. */
function pgUnits(tbody){
  const rows = Array.from(tbody.children).filter(r=>r.tagName === 'TR');
  const width = Math.max(1, ...rows.slice(0, 20).map(r=>Array.from(r.children).reduce((n, c)=>n + (Number(c.getAttribute('colspan')) || 1), 0)));
  const units = [];
  rows.forEach(r=>{
    const cells = r.children;
    const attached = units.length && cells.length === 1 && (Number(cells[0].getAttribute('colspan')) || 1) >= width && width > 1 && !cells[0].classList.contains('empty');
    if(attached || r.hasAttribute('data-pg-attach')) units[units.length - 1].push(r);
    else units.push([r]);
  });
  return units;
}
function pgKey(table, i){
  const view = (typeof currentView !== 'undefined' ? currentView : '') + ':' + (window._navArg || '');
  const h3 = document.querySelector('#modalBody .modal-head h3');
  const where = table.closest('#modalBody') ? 'm:' + ((h3 && h3.getAttribute('data-title')) || '') : 'p';
  return view + '|' + where + '|' + (table.id || ('#' + i));
}
function pgApply(root){
  if(pgBusy) return;
  if(typeof inPublicMode === 'function' && inPublicMode()) return;
  pgBusy = true;
  try {
    const scope = root || document;
    const tables = Array.from(scope.querySelectorAll('#content table, #modalBody table'));
    tables.forEach((table, i)=>{
      const tbody = table.tBodies && table.tBodies[0];
      const old = table.__pgBar;
      if(!tbody || table.matches(PG_SKIP) || table.closest(PG_SKIP) || table.parentElement.closest('table')){ if(old) old.remove(); return; }
      const key0 = pgKey(table, i), virt = window._pgVirtual[key0];
      if(virt && !table.closest('#modalBody')){
        /* drawn a page at a time by its screen: nothing to hide, the bar counts the whole list */
        Array.from(tbody.children).forEach(r=>r.classList.remove('pg-hide'));
        const bar = old && old.isConnected ? old : document.createElement('div');
        bar.className = 'pg-bar';
        bar.setAttribute('data-pg', key0);
        pgFillBar(bar, pgBarHtml(virt.page, virt.pages, virt.total, virt.from, Math.min(virt.from + PG_SIZE, virt.total)), b=>pgGoVirtual(key0, pgTarget(b), table));
        if(!bar.isConnected){ const after = table.closest('.table-wrap') || table; after.parentNode.insertBefore(bar, after.nextSibling); }
        table.__pgBar = bar;
        return;
      }
      const units = pgUnits(tbody);
      /* rows the table's own search has hidden (filterTable sets display:none) are not counted */
      const shown = units.filter(u=>u[0].style.display !== 'none');
      const key = pgKey(table, i);
      if(shown.length <= PG_SIZE){
        units.forEach(u=>u.forEach(r=>r.classList.remove('pg-hide')));
        if(old) old.remove();
        table.__pgBar = null;
        return;
      }
      const pages = Math.ceil(shown.length / PG_SIZE);
      const all = window._pg[key] === 'all';
      let page = all ? 'all' : (Number(window._pg[key]) || 1);
      if(!all){ if(page > pages) page = pages; if(page < 1) page = 1; window._pg[key] = page; }
      const from = all ? 0 : (page - 1) * PG_SIZE, to = all ? shown.length : from + PG_SIZE;
      const on = new Set(shown.slice(from, to));
      units.forEach(u=>{ const vis = on.has(u); u.forEach(r=>r.classList.toggle('pg-hide', !vis)); });
      const bar = old && old.isConnected ? old : document.createElement('div');
      bar.className = 'pg-bar';
      bar.setAttribute('data-pg', key);
      pgFillBar(bar, pgBarHtml(page, pages, shown.length, from, Math.min(to, shown.length)), b=>pgGo(key, pgTarget(b), table));
      if(!bar.isConnected){
        const after = table.closest('.table-wrap') || table;
        after.parentNode.insertBefore(bar, after.nextSibling);
      }
      table.__pgBar = bar;
    });
  } finally { pgBusy = false; }
}
/* The bar's buttons, written only when they change (22-12-2026). "When we click on next page first time it is
   clickable but next time it is not": a page turn rewrote the buttons of a bar already on the page, and the
   watcher below took those new buttons for a redraw of the screen and paged again — which wrote them again, every
   frame, for as long as the screen stayed open. A press then landed on a button replaced between mouse-down and
   mouse-up, and no click happened. Now the same bar is left alone, and the watcher ignores changes inside a bar.
   One click handler per bar (on the bar, not on each button), so a bar reused across draws still goes to the
   table it belongs to now. */
function pgFillBar(bar, html, go){
  bar.__pgGo = go;
  if(bar.__pgHtml !== html){ bar.innerHTML = html; bar.__pgHtml = html; }
  if(!bar.__pgWired){
    bar.__pgWired = true;
    bar.addEventListener('click', e=>{
      const b = e.target && e.target.closest && e.target.closest('[data-go]');
      if(!b || !bar.contains(b) || b.disabled) return;
      e.preventDefault(); e.stopPropagation();
      if(typeof bar.__pgGo === 'function') bar.__pgGo(b);
    });
  }
}
/* "All" (09-12-2026): every record the filters leave, on one page; "15 per page" goes back to page 1. */
function pgTarget(b){ const g = b.getAttribute('data-go'); return g === 'all' ? 'all' : Number(g); }
function pgBarHtml(page, pages, total, from, to){
  if(page === 'all') return `<span class="pg-info">Showing <b>all ${total}</b></span>
    <button type="button" class="pg-all on" aria-pressed="true" disabled>All</button>
    <button type="button" class="pg-paged" data-go="1">${PG_SIZE} per page</button>`;
  const nums = [];
  const push = n => nums.push(n === page ? `<button type="button" class="pg-n on" aria-current="page" disabled>${n}</button>` : `<button type="button" class="pg-n" data-go="${n}">${n}</button>`);
  const win = new Set([1, pages, page - 1, page, page + 1].filter(n=>n >= 1 && n <= pages));
  let last = 0;
  [...win].sort((a, b)=>a - b).forEach(n=>{ if(n - last > 1) nums.push('<span class="pg-gap">…</span>'); push(n); last = n; });
  return `<button type="button" class="pg-prev" data-go="${page - 1}" ${page <= 1 ? 'disabled' : ''}>‹ Previous</button>
    <span class="pg-nums">${nums.join('')}</span>
    <button type="button" class="pg-next" data-go="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next ›</button>
    <button type="button" class="pg-all" data-go="all" title="Show all ${total} on one page">All</button>
    <span class="pg-info">Page <b>${page}</b> of <b>${pages}</b> · ${from + 1}–${to} of ${total}</span>`;
}
function pgGo(key, page, table){
  window._pg[key] = page;
  pgApply();
  const top = table && table.closest('.table-wrap') || table;
  if(top && top.getBoundingClientRect && top.getBoundingClientRect().top < 0 && top.scrollIntoView) top.scrollIntoView({block: 'start'});
}
function pgGoVirtual(key, page, table){
  window._pg[key] = page;
  const wrap = table && (table.closest('.table-wrap') || table);
  const top = wrap && wrap.getBoundingClientRect ? wrap.getBoundingClientRect().top : 0;
  if(typeof render === 'function') render();
  const t2 = table && table.id ? document.getElementById(table.id) : null;
  const w2 = t2 && (t2.closest('.table-wrap') || t2);
  if(w2 && top < 0 && w2.scrollIntoView) w2.scrollIntoView({block: 'start'});
}
/* A search typed or a filter changed: the lists on this screen start again from page 1. */
function pgResetHere(){
  const view = (typeof currentView !== 'undefined' ? currentView : '') + ':' + (window._navArg || '') + '|';
  // "All" stays chosen through a search or a filter: it still shows every record they leave
  Object.keys(window._pg).forEach(k=>{ if(k.indexOf(view) === 0 && window._pg[k] !== 'all') delete window._pg[k]; });
}
document.addEventListener('input', e=>{
  const t = e.target;
  if(!t || !t.matches) return;
  if(t.matches('input.search, input.list-search, input[type="search"], input[placeholder="Search"]')) pgResetHere();
}, true);
document.addEventListener('change', e=>{
  const t = e.target;
  if(!t || !t.matches || t.closest('table')) return;
  /* a filter on the screen — not a field of a record being edited (a dialog, a form's own f_ fields) */
  if(t.matches('select, input[type="date"], input[type="checkbox"]') && t.closest('#content') && !/^(f_|pend_|mae|cw_)/.test(t.id || '')) pgResetHere();
}, true);
/* the filter cards and chips, and the tabs, are filters too */
document.addEventListener('click', e=>{
  const t = e.target && e.target.closest && e.target.closest('.mkpi, .kpi[onclick], .quick-chip, .chip[onclick], .tab, .list-filter-chip');
  if(t && !t.closest('.pg-bar')) pgResetHere();
}, true);
/* The table search that hides rows as it is typed into: paged on what it leaves. */
(function(){
  const wrap = () => {
    if(typeof window.filterTable !== 'function' || window.filterTable.__pg) return false;
    const orig = window.filterTable;
    window.filterTable = function(id, q){ pgResetHere(); const r = orig.apply(this, arguments); pgApply(); return r; };
    window.filterTable.__pg = true;
    return true;
  };
  if(!wrap()) document.addEventListener('DOMContentLoaded', wrap);
})();
/* After every draw — a whole page, a dialog, a part of a screen redrawn on its own. */
(function(){
  let queued = false;
  const run = () => { queued = false; pgApply(); };
  const start = () => {
    const obs = new MutationObserver(muts=>{
      if(pgBusy || queued) return;
      /* a bar's own buttons changing, or a bar added or removed, is not a redraw of the screen */
      const inBar = n => n && n.nodeType === 1 && n.closest && n.closest('.pg-bar');
      if(muts.every(m=>inBar(m.target) || [...m.addedNodes, ...m.removedNodes].every(n=>n.nodeType !== 1 || (n.classList && n.classList.contains('pg-bar'))))) return;
      queued = true;
      (window.requestAnimationFrame || setTimeout)(run);
    });
    ['content', 'overlay', 'modalBody'].forEach(id=>{ const el = document.getElementById(id); if(el) obs.observe(el, {childList: true, subtree: true}); });
    if(!document.getElementById('content')) obs.observe(document.body, {childList: true, subtree: true});
    pgApply();
  };
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
(function(){
  const css = document.createElement('style');
  css.textContent = `tr.pg-hide{display:none!important}
.pg-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:10px 0 4px;font-size:13px}
.pg-bar button{border:1px solid var(--line);background:var(--card, #fff);color:var(--text);border-radius:8px;padding:5px 10px;font:inherit;font-size:12.5px;cursor:pointer;min-width:32px}
.pg-bar button:hover:not([disabled]){border-color:var(--accent, var(--info))}
.pg-bar button[disabled]{opacity:.45;cursor:default}
.pg-bar .pg-n.on,.pg-bar .pg-all.on{background:var(--navy, #164B5E);color:#fff;border-color:var(--navy, #164B5E);opacity:1}
.pg-bar .pg-nums{display:inline-flex;gap:4px;align-items:center}
.pg-bar .pg-gap{color:var(--muted);padding:0 2px}
.pg-bar .pg-info{margin-left:auto;color:var(--muted)}
@media print{.pg-bar{display:none}tr.pg-hide{display:table-row!important}}`;
  (document.head || document.documentElement).appendChild(css);
})();
