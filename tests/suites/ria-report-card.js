/* RIA AI — A BUILT REPORT STAYS WITH THE ANSWER THAT BUILT IT (30-11-2026).

   Seen live: "review report" built the CRM's Reviews report with 0 records,
   and its card ("Reviews report · 0 record(s) … XLSX | CSV | PDF | DOCX |
   Change it") then sat under every later answer — a client search, Total
   AUM, the quick-action pills — because it was kept for the whole panel.

   Steps:
     1. "review report" with no client in focus and no reviews: a plain
        answer saying nothing matched (and how to get a client's portfolio
        review); no report card, no download bar.
     2. the next question (a client search) shows no Reviews report card.
     3. a report with records keeps its card inside its own answer; after
        another question the card is still one, still there, not under the
        new answer — and its XLSX still downloads that report.
     4. "review report" with a client in focus who has holdings is that
        client's portfolio review (the Executive Diagnostic), not the RMS
        Reviews list — the report builder is not asked.
     5. Clear leaves no card.

   The model is stubbed in the page (it only writes the report's
   specification); synthetic client (ZZ …). */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  const ask = async (q) => { await t.eval(async (q) => { const el = document.getElementById('aiInput'); if(el){ el.disabled = false; el.value = q; } ai.draft = q; await aiSend(); }, q); };
  const cards = () => t.eval(() => {
    const box = document.getElementById('aiTurns'), turns = [...box.querySelectorAll('.ai-turn')];
    const found = [...box.querySelectorAll('.ai-report')].map(el => ({title: (el.querySelector('b') || {}).textContent || '', turn: turns.indexOf(el.closest('.ai-turn')), loose: !el.closest('.ai-turn')}));
    return {found, turns: turns.length, last: (ai.turns[ai.turns.length - 1] || {}).content || ''};
  });

  await t.step('setup: a stubbed report writer, no reviews, a client with holdings', async () => {
    const r = await t.eval(async () => {
      window.__zzSpecs = []; window.__zzAsked = 0;
      window.aiAsk = async () => { window.__zzAsked++; return {ok: true, text: JSON.stringify(window.__zzSpecs.shift() || {ask: 'Which report?'})}; };
      /* this project's gateway answers only with a connector switched on: the stubbed model is that connector here */
      window.aiPickConnector = () => ({id: 'zz-stub', usable: true});
      DB.reviews = [];
      const c = {id: uid('CMS'), cmsName: 'ZZ Report Client', rmName: '', branch: 'Pune', dob: '1980-01-01', riskProfile: 'Moderate', createdAt: new Date().toISOString()};
      initState('CMS', c); DB.clients.push(c);
      DB.platformHoldings = (DB.platformHoldings || []).concat([{id: 'PFH-ZZR-1', clientId: c.id, platform: 'Finowise', schemeName: 'Quant Flexi Cap Gr Reg Plan', invested: 400000, current: 600000, purchaseDate: '2021-01-01'},
        {id: 'PFH-ZZR-2', clientId: c.id, platform: 'Finowise', schemeName: 'ICICI Pru Corp Bond Gr', invested: 200000, current: 230000, purchaseDate: '2021-01-01'}]);
      await save('clients'); await save('platformHoldings');
      aiCloseP(); navigate('dashboard'); ai.turns = []; aiClearDesk(); aiTogglePanel(); aiClearTurns();
      return {client: c.id, cols: Object.keys(AI_SOURCES.clients.cols).slice(0, 3)};
    });
    t.client = r.client; t.cols = r.cols;
    return 'model stubbed; 0 reviews; ZZ Report Client with 2 holdings';
  });

  await t.step('1. "review report" with 0 reviews: a plain answer, no card, no download bar', async () => {
    await t.eval(() => { window.__zzSpecs.push({title: 'Reviews report', source: 'reviews', cols: [], format: 'xlsx'}); });
    await ask('review report');
    const c = await cards();
    const turn = await t.eval(() => { const x = ai.turns[ai.turns.length - 1]; return {report: x.report || null}; });
    if(c.found.length || turn.report || !/Nothing matched, so there is nothing to download/.test(c.last) || !/portfolio review/.test(c.last)) throw new Error(JSON.stringify({c, turn}));
    return 'answer: "' + c.last.split('\n').slice(-2).join(' / ').slice(0, 160) + '"; no card';
  });

  await t.step('2. the next question (a client search) shows no Reviews report card', async () => {
    await ask('ZZ Report Client');
    const c = await cards();
    if(c.found.length) throw new Error('a report card is still showing: ' + JSON.stringify(c.found));
    return c.turns + ' turns drawn, no report card';
  });

  await t.step('3. a report with records keeps its card in its own answer, not under later answers; its download still works', async () => {
    await t.eval(async () => { aiClearTurns(); ai.activeClient = null; ai.subject = null; });
    await t.eval((cols) => { window.__zzSpecs.push({title: 'Clients report', source: 'clients', cols, format: 'xlsx'}); }, t.cols);
    await ask('clients report download');
    const a = await cards();
    if(a.found.length !== 1 || a.found[0].loose || a.found[0].turn !== a.turns - 1 || !/Clients report/.test(a.found[0].title)) throw new Error('first: ' + JSON.stringify(a));
    await ask('total aum');
    const b = await cards();
    if(b.found.length !== 1 || b.found[0].loose || b.found[0].turn !== a.found[0].turn || b.found[0].turn === b.turns - 1) throw new Error('after another question: ' + JSON.stringify(b));
    const dl = t.page.waitForEvent('download', {timeout: 20000});
    await t.eval(() => { const btn = [...document.querySelectorAll('#aiTurns .ai-report button')].find(x => x.textContent.trim() === 'XLSX'); btn.click(); });
    const d = await dl;
    if(!/^Clients_report_.*\.xlsx$/.test(d.suggestedFilename())) throw new Error('download: ' + d.suggestedFilename());
    return 'card in turn ' + a.found[0].turn + ' of ' + a.turns + '; after "total aum" still 1 card in turn ' + b.found[0].turn + ' of ' + b.turns + '; XLSX ' + d.suggestedFilename();
  });

  await t.step('4. "review report" for the client in focus is their portfolio review, not the Reviews list', async () => {
    await t.eval(async () => { aiClearTurns(); });
    const before = await t.eval(() => window.__zzAsked);
    await ask('ZZ Report Client ka review report');
    const r = await t.eval(() => { const x = ai.turns[ai.turns.length - 1]; return {content: x.content || '', files: x.upFiles ? Object.keys(x.upFiles) : [], asked: window.__zzAsked}; });
    const c = await cards();
    if(!/^\*\*📊 Diagnostics: ZZ Report Client\*\*/.test(r.content) || !/\*\*Summary:\*\*/.test(r.content) || r.files.join() !== 'research,pdf' || r.asked !== before || c.found.length)
      throw new Error(JSON.stringify({r: Object.assign(r, {content: r.content.slice(0, 400)}), c}));
    return r.content.split('\n')[0] + ' — workbook and Executive PDF; the report builder was not asked';
  });

  await t.step('5. Clear leaves no card', async () => {
    await t.eval((cols) => { window.__zzSpecs.push({title: 'Clients report', source: 'clients', cols, format: 'xlsx'}); }, t.cols);
    await ask('clients report download');
    await t.eval(() => aiClearTurns());
    const c = await cards();
    if(c.found.length) throw new Error(JSON.stringify(c));
    await t.eval(async (id) => { DB.platformHoldings = DB.platformHoldings.filter(h => !/^PFH-ZZR-/.test(h.id)); DB.clients = DB.clients.filter(x => x.id !== id); await save('platformHoldings'); await save('clients'); }, t.client);
    return 'no card after Clear';
  });
});
