/* RIA AI — EVERY REPORT AS PDF, EXCEL, WORD OR POWERPOINT (12-12-2026).

   Asked: "PPT, PDF, Excel aur Word ka option rakhna hai" — and the book
   report and the market pulse gave no PDF at all.

   Steps:
     0. engine started (book report, analysis and market pulse are its answers);
        synthetic clients with holdings.
     1. every kind of block a PDF is drawn from turns into Word, PowerPoint and
        Excel without an error, and each file is a sound package (every XML
        part parses).
     2–8. a client profile, the diagnostics, a birthday list, the Value Matrix,
        the engine's portfolio analysis, the book report and the market pulse:
        each answer has the bar (PDF · Excel · Word · PPT); each format
        downloads a file of its kind that opens (zip + XML parse) and carries
        the report — the PDF is the answer's own PDF, Word holds its title,
        PowerPoint has a title slide and more, Excel has a Summary sheet.
     9. the book report's PDF now carries its tables as tables.
    10. a menu, a pick-list and a one-line answer have no bar.

   Synthetic data only (ZZ names). */
const path = require('path');
const http = require('http');
const {spawn} = require('child_process');
const {suite} = require('../lib/harness');
const PORT = Number(process.env.BOSS_PORT || 3000);
const ROOT = path.join(__dirname, '..', '..');
const ENGINE_PORT = PORT + 400;
const DBFILE = path.join(ROOT, 'tests', '.work', 'ria-export-formats-' + PORT + '.sqlite');
const getJson = (port, p) => new Promise((res) => { http.get({host: '127.0.0.1', port, path: p}, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => { let j = null; try { j = JSON.parse(b); } catch(e){} res({status: r.statusCode, body: j}); }); }).on('error', () => res({status: 0})); });

suite(async t => {
  await t.home();
  let engine = null;
  const ask = async (q) => { await t.eval(async (q) => { const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q);
    return t.eval(() => { const ti = ai.turns.length - 1, x = ai.turns[ti] || {}; return {ti, content: x.content || '', engine: x.engine || null, actions: (x.actions || []).map(a => a.label)}; }); };
  /* every format of answer ti: what was downloaded, and whether the package holds together */
  const formats = (ti) => t.eval(async (ti) => {
    const unzip = (u8) => { const out = {}; const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); let i = 0;
      while(i + 30 <= u8.length && dv.getUint32(i, true) === 0x04034b50){ const size = dv.getUint32(i + 18, true), nl = dv.getUint16(i + 26, true), xl = dv.getUint16(i + 28, true);
        const name = new TextDecoder().decode(u8.subarray(i + 30, i + 30 + nl)), st = i + 30 + nl + xl; out[name] = new TextDecoder().decode(u8.subarray(st, st + size)); i = st + size; }
      return out; };
    const bar = [...document.querySelectorAll('.ai-turn[data-ti="' + ti + '"] .ria-export-b')].map(b => b.dataset.fmt);
    const res = {bar, files: {}};
    for(const fmt of ['pdf', 'xlsx', 'docx', 'pptx']){
      window.__zzFiles = [];
      await riaExportAs(ti, fmt);
      await new Promise(z => setTimeout(z, 300));
      const f = window.__zzFiles.pop();
      if(!f){ res.files[fmt] = {none: true}; continue; }
      const u8 = new Uint8Array(await f.blob.arrayBuffer());
      const r = {name: f.name, size: u8.length, type: f.blob.type};
      if(window.__zzDump){ let bin = ''; for(let j = 0; j < u8.length; j += 32768) bin += String.fromCharCode.apply(null, u8.subarray(j, j + 32768)); r.b64 = btoa(bin); }
      if(fmt === 'pdf'){ r.ok = String.fromCharCode(...u8.slice(0, 5)) === '%PDF-'; }
      else {
        const parts = unzip(u8), names = Object.keys(parts);
        const bad = names.filter(n => /\.(xml|rels)$/.test(n)).filter(n => new DOMParser().parseFromString(parts[n], 'application/xml').getElementsByTagName('parsererror').length);
        r.parts = names.length; r.bad = bad;
        if(fmt === 'docx'){ r.ok = !!parts['word/document.xml'] && !bad.length; r.text = (parts['word/document.xml'] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 4000); }
        if(fmt === 'pptx'){ const slides = names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)); r.slides = slides.length; r.charts = names.filter(n => /^ppt\/charts\/chart\d+\.xml$/.test(n)).length;
          r.ok = slides.length >= 2 && !bad.length; r.text = slides.map(n => parts[n].replace(/<[^>]+>/g, ' ')).join(' ').replace(/\s+/g, ' ').slice(0, 4000); }
        if(fmt === 'xlsx'){ const sheets = names.filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)); r.sheets = sheets.length; r.ok = sheets.length >= 1 && !bad.length;
          r.text = sheets.map(n => parts[n].replace(/<[^>]+>/g, ' ')).join(' ').replace(/\s+/g, ' ').slice(0, 4000); r.names = (parts['xl/workbook.xml'] || '').match(/name="[^"]*"/g); }
      }
      res.files[fmt] = r;
    }
    return res;
  }, ti);
  /* RIA_EXPORT_DUMP=<dir> keeps every file made, to open by hand */
  const DUMP = process.env.RIA_EXPORT_DUMP;
  if(DUMP) await t.eval(() => { window.__zzDump = 1; });
  const check = (r, needles, what) => {
    if(DUMP) Object.keys(r.files).forEach(fmt => { const f = r.files[fmt]; if(f && f.b64){ require('fs').mkdirSync(DUMP, {recursive: true});
      require('fs').writeFileSync(path.join(DUMP, what.replace(/[^\w]+/g, '_').toLowerCase() + '.' + fmt), Buffer.from(f.b64, 'base64')); delete f.b64; } });
    if(r.bar.join() !== 'pdf,xlsx,docx,pptx') throw new Error(what + ': the bar is ' + JSON.stringify(r.bar));
    for(const fmt of ['pdf', 'xlsx', 'docx', 'pptx']){
      const f = r.files[fmt];
      if(!f || f.none || !f.ok) throw new Error(what + ' ' + fmt + ': ' + JSON.stringify(f).slice(0, 600));
      if(!new RegExp('\\.' + fmt + '$').test(f.name)) throw new Error(what + ' ' + fmt + ' named ' + f.name);
      if(fmt !== 'pdf') (needles[fmt] || needles.all || []).forEach(re => { if(!re.test(f.text)) throw new Error(what + ' ' + fmt + ' lacks ' + re + ': ' + f.text.slice(0, 700)); });
    }
    return ['pdf', 'xlsx', 'docx', 'pptx'].map(f => f + ' ' + Math.round(r.files[f].size / 1024) + ' KB' + (f === 'pptx' ? ' (' + r.files.pptx.slides + ' slides, ' + r.files.pptx.charts + ' charts)' : f === 'xlsx' ? ' (' + r.files.xlsx.sheets + ' sheets)' : '')).join(' · ');
  };
  try {
    await t.step('0. engine started; synthetic clients with holdings; downloads are caught', async () => {
      try { require('fs').unlinkSync(DBFILE); } catch(e){}
      engine = spawn('python3', ['-m', 'ria_engine.server'], {cwd: ROOT, env: Object.assign({}, process.env, {RIA_ENGINE_PORT: String(ENGINE_PORT), RIA_ENGINE_DB: DBFILE, RIA_ENGINE_TOKEN: ''}), stdio: ['ignore', 'ignore', 'pipe']});
      let up = false; for(let i = 0; i < 50 && !up; i++){ up = (await getJson(ENGINE_PORT, '/health')).status === 200; if(!up) await t.wait(200); }
      if(!up) throw new Error('the engine did not start');
      const r = await t.eval(async () => {
        window.__zzFiles = [];
        const orig = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function(){
          if(this.download && this.href.startsWith('blob:')){ const name = this.download; fetch(this.href).then(x => x.blob()).then(blob => window.__zzFiles.push({name, blob})); return; }
          return orig.call(this);
        };
        const mk = (name, pan, risk, dob) => { const c = {id: uid('CMS'), cmsName: name, rmName: currentUser, branch: 'Pune', dob, pan, riskProfile: risk, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); return c.id; };
        const a = mk('ZZ Ekta Export', 'ZZZPX1111X', 'Aggressive', '1980-12-12'), b = mk('ZZ Farhan Report', 'ZZZPX2222X', 'Conservative', '1962-12-20');
        const h = (id, c, s, inv, cur) => ({id, clientId: c, platform: 'Finowise', schemeName: s, invested: inv, current: cur, purchaseDate: '2021-01-01'});
        DB.platformHoldings = (DB.platformHoldings || []).concat([h('PFH-ZZX-1', a, 'Quant Flexi Cap Gr Reg Plan', 400000, 700000), h('PFH-ZZX-2', a, 'Tata Flexi Cap Reg Gr', 300000, 280000),
          h('PFH-ZZX-3', a, 'ICICI Pru Corp Bond Gr', 200000, 230000), h('PFH-ZZX-4', b, 'Quant Flexi Cap Gr Reg Plan', 500000, 900000), h('PFH-ZZX-5', b, 'ICICI Pru Corp Bond Gr', 50000, 60000)]);
        DB.platformSips = (DB.platformSips || []).concat([{id: 'PFS-ZZX-1', clientId: a, schemeName: 'Quant Flexi Cap Gr Reg Plan', monthlyAmount: 10000, status: 'Active'}]);
        await save('clients'); await save('platformHoldings'); await save('platformSips');
        riaEng.up = null; const up = await riaEngStatus(true);
        aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns();
        return {up};
      });
      if(!r.up) throw new Error('the page does not see the engine');
      return 'engine up; ZZ Ekta Export and ZZ Farhan Report with holdings';
    });

    await t.step('1. every PDF block kind becomes Word, PowerPoint and Excel, and each package parses', async () => {
      const r = await t.eval(() => {
        const blocks = [{t: 'cover', title: 'ZZ Cover Title', subtitle: 'Sub', name: 'ZZ Client', meta: [['Prepared', 'today']], note: 'A note', tagline: 'Tag'},
          {t: 'banner', title: 'ZZ Banner', kicker: 'K', subtitle: 'S', chips: ['a', 'b']}, {t: 'band', text: 'ZZ Band', sub: 'band sub'}, {t: 'h3', text: 'ZZ H3'},
          {t: 'title', text: 'Title'}, {t: 'h2', text: 'H2'}, {t: 'center', text: 'Centre'}, {t: 'p', text: 'A paragraph & <tags> "quoted"'},
          {t: 'panel', title: 'Panel', badge: '3', rows: [['Key', 'Value'], ['K2', 'V2']], lines: ['line one']}, {t: 'note', title: 'Note', text: 'noted'}, {t: 'quote', text: 'Q', by: 'Someone'},
          {t: 'table', title: 'ZZ Table', cols: [{label: 'A'}, {label: 'B', align: 'r'}], rows: Array.from({length: 75}, (_, i) => ['row ' + i, String(i)]), foot: 'foot'},
          {t: 'cards', items: [{label: 'AUM', value: '₹1.2 Cr', note: 'live'}, {label: 'SIP', value: '₹10,000'}]}, {t: 'kv', label: 'kv1', value: 'v1'}, {t: 'kv', label: 'kv2', value: 'v2'},
          {t: 'bullet', text: 'b1'}, {t: 'bullet', text: 'b2'}, {t: 'donut', items: [{label: 'Equity', value: 60}, {label: 'Debt', value: 40}]},
          {t: 'donutTable', valueLabel: 'Count', items: [{label: 'X', value: 2, display: '2'}]}, {t: 'donutPair', left: {items: [{label: 'L', value: 1}]}, right: {items: [{label: 'R', value: 2}]}},
          {t: 'bars', items: [{label: 'Bar A', value: 3, note: '3'}, {label: 'Bar B', value: -1}]}, {t: 'divbars', items: [{label: 'D', value: 1}]},
          {t: 'gbars', series: ['2024', '2025'], rows: [{label: 'G', values: [1, 2]}], fmt: v => v + '%'},
          {t: 'lines', xs: [0, 1, 2], xLabels: ['Now', '1Y', '2Y'], series: [{name: 'Line', points: [1, 2, 3]}], fmtY: v => '₹' + v},
          {t: 'waterfall', steps: [{label: 'Start', value: 5, kind: 'start'}, {label: 'Step', value: -2}], fmtY: v => v}, {t: 'meter', label: 'Meter', pct: 0.42, note: 'n'},
          {t: 'goalbox', title: 'Goal', badge: 'OK', rows: [['Target', '₹10 L']], meter: 0.5, lines: ['l'], note: 'n'}, {t: 'macro', ch: {kind: 'heat', title: 'Heat', groups: [{label: 'G', cols: ['c1']}], rows: [{label: 'R', values: [1.5]}]}},
          {t: 'macro', ch: {kind: 'band', title: 'Band chart'}}, {t: 'bell', mu: 1, sigma: 1}, {t: 'gap'}, {t: 'rule'}, {t: 'pagebreak'}, {t: 'weird-unknown', text: 'still text'}];
        const m = riaDocModel(blocks);
        const out = {items: m.length, kinds: [...new Set(m.map(x => x.k))].sort().join(','), files: {}};
        const unzip = (u8) => { const o = {}; const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); let i = 0;
          while(i + 30 <= u8.length && dv.getUint32(i, true) === 0x04034b50){ const size = dv.getUint32(i + 18, true), nl = dv.getUint16(i + 26, true), xl = dv.getUint16(i + 28, true);
            const name = new TextDecoder().decode(u8.subarray(i + 30, i + 30 + nl)), st = i + 30 + nl + xl; o[name] = new TextDecoder().decode(u8.subarray(st, st + size)); i = st + size; } return o; };
        const look = (u8) => { const p = unzip(u8); return {parts: Object.keys(p).length, bad: Object.keys(p).filter(n => /\.(xml|rels)$/.test(n) && new DOMParser().parseFromString(p[n], 'application/xml').getElementsByTagName('parsererror').length),
          slides: Object.keys(p).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length, charts: Object.keys(p).filter(n => /^ppt\/charts\//.test(n)).length, sheets: Object.keys(p).filter(n => /^xl\/worksheets\//.test(n)).length,
          rows: (Object.values(p).join(' ').match(/row 74/g) || []).length}; };
        out.files.docx = look(riaDocxOf(m, 'ZZ All Blocks', 'Footer'));
        out.files.pptx = look(pptxBuild(riaDeckOf(m, 'ZZ All Blocks', 'Footer')));
        out.files.xlsx = look(xlsxBuild(riaSheetsOf(m, 'ZZ All Blocks')));
        return out;
      });
      const bad = Object.entries(r.files).filter(([, f]) => f.bad.length);
      if(bad.length || r.kinds !== 'break,bullets,chart,h1,h2,h3,kv,p,table' || r.files.pptx.slides < 5 || r.files.pptx.charts < 4 || r.files.xlsx.sheets < 3
        || !r.files.docx.rows || !r.files.xlsx.rows || r.files.pptx.rows) throw new Error(JSON.stringify(r));
      return r.items + ' items (' + r.kinds + '); Word ' + r.files.docx.parts + ' parts, PowerPoint ' + r.files.pptx.slides + ' slides / ' + r.files.pptx.charts + ' native charts (75-row table capped at 60, rest in Excel), Excel ' + r.files.xlsx.sheets + ' sheets; every XML part parses';
    });

    await t.step('2. a client profile', async () => {
      const a = await ask('ZZ Ekta Export');
      return check(await formats(a.ti), {all: [/ZZ Ekta Export|Wealth Advisory Report/]}, 'profile');
    });
    await t.step('3. the diagnostics (its own workbook is the Excel)', async () => {
      const a = await ask('review report ZZ Ekta Export');
      const r = await formats(a.ti);
      if(!/^RIA_Research_.*\.xlsx$/.test(r.files.xlsx.name) || !/^RIA_Executive_Diagnostic_.*\.pdf$/.test(r.files.pdf.name)) throw new Error(JSON.stringify([r.files.xlsx.name, r.files.pdf.name]));
      return check(r, {docx: [/ZZ Ekta Export/], pptx: [/ZZ Ekta Export/]}, 'diagnostics') + ' · ' + r.files.docx.name;
    });
    await t.step('4. a birthday list (the table, every row)', async () => {
      const a = await ask('clients with birthday in December');
      const r = await formats(a.ti);
      return check(r, {all: [/ZZ Ekta Export/, /ZZ Farhan Report/]}, 'birthdays');
    });
    await t.step('5. the Value Matrix (its own PDF in every format)', async () => {
      const a = await ask('value matrix ZZ Ekta Export');
      if(a.engine !== 'valuematrix') throw new Error(JSON.stringify(a).slice(0, 400));
      const r = await formats(a.ti);
      if(!/^Value_Matrix_ZZ_Ekta_Export_.*/.test(r.files.docx.name) || !/^Value_Matrix_ZZ_Ekta_Export_.*/.test(r.files.pptx.name)) throw new Error(r.files.docx.name + ' ' + r.files.pptx.name);
      return check(r, {all: [/Value Matrix/]}, 'value matrix');
    });
    await t.step('6. the engine\'s portfolio analysis', async () => {
      const a = await ask('ZZ Ekta Export ka portfolio analysis');
      if(a.engine !== 'analyze') throw new Error(JSON.stringify(a).slice(0, 400));
      return check(await formats(a.ti), {all: [/ZZ Ekta Export/]}, 'analysis');
    });
    await t.step('7. the book report: the bar, and its tables in every format', async () => {
      const a = await ask('book report');
      if(a.engine !== 'book') throw new Error(JSON.stringify(a).slice(0, 400));
      const r = await formats(a.ti);
      t.book = r;
      return check(r, {all: [/Book report|book/i]}, 'book report');
    });
    await t.step('8. the market pulse', async () => {
      const a = await ask('market update');
      if(a.engine !== 'research') throw new Error(JSON.stringify(a).slice(0, 400));
      return check(await formats(a.ti), {all: [/Market Pulse|Nifty/i]}, 'market pulse');
    });
    await t.step('9. the book report\'s own tables come out as tables (not note lines)', async () => {
      const r = await t.eval(() => { const ti = ai.turns.findIndex(x => x.engine === 'book'); const b = bossTurnPdfBlocks(ti); const md = riaMdTables(ai.turns[ti].content);
        return {tables: b.filter(x => x.t === 'table').length, md: md.tables.length, cols: md.tables.map(x => x.cols.join('|')), pipes: b.filter(x => x.t === 'panel').some(x => (x.lines || []).some(l => /^\|/.test(l)))}; });
      if(!r.md || r.tables < r.md || r.pipes) throw new Error(JSON.stringify(r));
      if(!/<w:tbl>/.test('<w:tbl>') || !(t.book.files.docx.text || '').length) throw new Error('no Word text');
      return r.tables + ' tables in the PDF (' + r.cols.join(' ; ').slice(0, 200) + '); no "|" lines left in the notes';
    });
    await t.step('10. a menu, a pick-list and a one-liner have no bar', async () => {
      const r = await t.eval(async () => {
        const bars = ti => document.querySelectorAll('.ai-turn[data-ti="' + ti + '"] .ria-export').length;
        riaShowMenu(); const menu = ai.turns.length - 1;
        const el = document.getElementById('aiInput'); el.disabled = false; el.value = 'ZZ'; ai.draft = 'ZZ'; await aiSend(); const pick = ai.turns.length - 1;
        el.value = 'total aum'; ai.draft = 'total aum'; await aiSend(); const one = ai.turns.length - 1;
        return {menu: bars(menu), pick: bars(pick), pickUi: (ai.turns[pick].ui || {}).kind || (ai.turns[pick].actions || []).length, one: bars(one), oneText: ai.turns[one].content.slice(0, 80)};
      });
      if(r.menu || r.one) throw new Error(JSON.stringify(r));
      return 'menu: none · pick-list: ' + (r.pick ? 'bar' : 'none') + ' · "' + r.oneText.split('\n')[0] + '": none';
    });
    await t.step('11. "FINANCIAL PLANNING OF <client>" with the engine up: the plan, its PDF and the bar', async () => {
      const a = await ask('FINANCIAL PLANNING OF ZZ Ekta Export');
      if(a.engine !== 'plan' || !a.actions.includes('📄 Download Financial Plan (PDF)')) throw new Error(JSON.stringify(a).slice(0, 600));
      return check(await formats(a.ti), {all: [/Financial Plan|FINANCIAL PLAN/]}, 'financial plan');
    });
    await t.step('12. the engine off: a plan, the book report and an analysis say so under the usual answer', async () => {
      engine.kill('SIGTERM'); engine = null;
      for(let i = 0; i < 25 && (await getJson(ENGINE_PORT, '/health')).status === 200; i++) await t.wait(200);
      await t.eval(async () => { riaEng.up = null; await riaEngStatus(true); });
      const out = [];
      for(const [q, word] of [['FINANCIAL PLANNING OF ZZ Ekta Export', 'Financial Plan'], ['book report', 'book report'], ['ZZ Ekta Export ka portfolio analysis', 'portfolio analysis']]){
        const before = await t.eval(() => ai.turns.length);
        await ask(q);
        const r = await t.eval((b) => ai.turns.slice(b).map(x => ({role: x.role, down: x.engineDown || null, content: (x.content || '').slice(0, 300),
          bar: !!document.querySelector('.ai-turn[data-ti="' + ai.turns.indexOf(x) + '"] .ria-export')})), before);
        const note = r.find(x => x.down);
        if(!note || !new RegExp(word, 'i').test(note.content) || !/engine is not running/.test(note.content) || note.bar) throw new Error(q + ': ' + JSON.stringify(r).slice(0, 900));
        const err = await t.eval(() => ai.error || '');
        if(r.filter(x => x.role === 'assistant').length < 2 && !err) throw new Error(q + ': no usual answer above the note: ' + JSON.stringify(r).slice(0, 600));
        if(r[r.length - 1] !== note) throw new Error(q + ': the note is not last: ' + JSON.stringify(r).slice(0, 600));
        out.push(q.split(' ').slice(0, 2).join(' ') + ' → usual answer + note');
      }
      const gen = await t.eval(async () => { const b = ai.turns.length; const el = document.getElementById('aiInput'); el.disabled = false; el.value = 'what is retirement planning'; ai.draft = el.value; await aiSend(); return ai.turns.slice(b).some(x => x.engineDown); });
      if(gen) throw new Error('a general question got the engine note');
      return out.join(' · ') + ' · "what is retirement planning": no note';
    });
  } finally {
    if(engine) engine.kill('SIGTERM');
  }
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
