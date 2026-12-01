/* WEBSITE FQ RESULTS — STORED, LISTED, AND SEEN IN FULL (26-11-2026).
   Everyone who takes the website's FQ test is a lead with the whole result: every attempt is kept,
   listed in Forms › FQ Assessments (a "Website" chip) and on the lead's Forms tab, and "View result"
   shows all of it — score, points, band, life stage, areas, every question and answer, the call
   request. Synthetic people only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  const post = (o) => t.eval(async a => {
    const res = await fetch('/api/public/website-lead', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(a)});
    DB.leads = await sget('leads', []);
    return res.status;
  }, o);
  const fq = (attemptId, score, ans) => ({score, band: score > 60 ? 'Wealth Builder' : 'Impulse Explorer', points: score * 2, max: 200, stage: 'FQ_YOUNG', stageLabel: 'Young & Single',
    attemptId, completedAt: new Date(Date.now() - (attemptId.endsWith('1') ? 86400000 : 0)).toISOString(),
    sections: [{name: 'Earning', score: 30, max: 50}, {name: 'Saving', score: 20, max: 50}],
    answers: ans.map((x, i)=>({pillar: i ? 'Save' : 'Earn', question: 'ZZ Question ' + (i + 1) + '?', answer: x, option: 'ABCD'[i % 4], points: i + 1}))});
  const base = {name: 'ZZ Web Visitor', mobile: '9876512301', email: 'zz.web@example.com', city: 'Varanasi', occupation: 'Engineer', referralName: 'ZZ Friend'};

  await t.step('two website tests by the same person are both kept on the lead — the first with its call request', async () => {
    const a = await post(Object.assign({}, base, {step: 'details', fq: fq('zzattempt0001', 42, ['Spend it', 'Some'])}));
    const b = await post(Object.assign({}, base, {step: 'call', consent: true, timePreference: 'any', note: 'Evenings please', fq: fq('zzattempt0001', 42, ['Spend it', 'Some'])}));
    const c = await post(Object.assign({}, base, {step: 'details', fq: fq('zzattempt0002', 71, ['Invest it', 'Most', 'Yes'])}));
    const r = await t.eval(()=>{
      const l = DB.leads.find(x=>x.mobile === '9876512301');
      return {n: websiteFqAttempts(l).length, scores: websiteFqAttempts(l).map(x=>x.score + ':' + (x.timePreference || '')), id: l.id};
    });
    if(a !== 200 || b !== 200 || c !== 200) throw new Error('posts: ' + [a, b, c].join(','));
    if(r.n !== 2 || r.scores.join() !== '71:Not chosen yet,42:Any Time') throw new Error(JSON.stringify(r));
    return 'attempts kept: ' + r.scores.join(' · ');
  });

  await t.step('Forms › FQ Assessments lists them as Website rows, with a chip and View result', async () => {
    const r = await t.eval(async ()=>{
      navigate('fqtests'); await new Promise(z=>setTimeout(z, 300));
      const chip = [...document.querySelectorAll('.quick-chip, .chip, button')].find(b=>/^🌐?\s*Website \(\d+\)/.test(b.textContent.trim()));
      if(chip) chip.click(); await new Promise(z=>setTimeout(z, 200));
      const rows = [...document.querySelectorAll('table[id^="fmTable_"] tbody tr')].filter(tr=>/ZZ Web Visitor/.test(tr.textContent));
      return {chip: chip ? chip.textContent.trim() : '', n: rows.length, view: rows.every(tr=>[...tr.querySelectorAll('button')].some(b=>b.textContent.trim() === 'View result')),
        box: rows.some(tr=>tr.querySelector('.fm-pick')), score: rows.map(tr=>tr.textContent.match(/(\d+) \/ 200/) && tr.textContent.match(/(\d+) \/ 200/)[1]).join(',')};
    });
    if(!/Website/.test(r.chip) || r.n !== 2 || !r.view || r.box) throw new Error(JSON.stringify(r));
    return r.chip + ' · 2 rows, each with View result (points ' + r.score + ' of 200)';
  });

  await t.step('View result shows the whole result: score, band, life stage, areas, every question and answer, the call request', async () => {
    const r = await t.eval(async ()=>{
      const l = DB.leads.find(x=>x.mobile === '9876512301');
      openWebsiteFqResult(l.id, 'zzattempt0001');
      const box = document.getElementById('wfqResult');
      const txt = box ? box.textContent.replace(/\s+/g, ' ') : '';
      const answers = document.querySelectorAll('#wfqAnswers tbody tr').length, areas = document.querySelectorAll('#wfqResult .fx-quad').length;
      const other = [...box.querySelectorAll('button')].some(b=>/71\/100/.test(b.textContent));
      /* BOSS's own FQ report (28-11-2026): ring, band, radar, area cards, analysis, action steps — and no appointment button inside BOSS */
      const boss = {ring: !!box.querySelector('.fx-res .fx-ring'), ringNum: (box.querySelector('.fx-ring .num') || {}).textContent, band: (box.querySelector('.fx-band') || {}).textContent,
        radar: !!box.querySelector('.fx-res-left svg polygon'), analysis: /Your lowest is Saving/.test(txt), steps: box.querySelectorAll('.fx-step').length,
        cta: !!box.querySelector('.fx-cta'), retake: !!box.querySelector('.fx-foot'), dl: [...document.querySelectorAll('#modalBody button')].some(b=>/Download report/.test(b.textContent))};
      closeModal();
      return {txt, answers, areas, other, boss};
    });
    const need = ['42/100', 'Impulse Explorer', '84 of 200 points', 'Young & Single', 'ZZ Question 1?', 'Spend it', 'Any Time', 'agreed to be contacted', 'Evenings please', 'Engineer', 'ZZ Friend', '9876512301'];
    const miss = need.filter(x=>r.txt.indexOf(x) < 0);
    if(miss.length) throw new Error('missing ' + miss.join(', ') + ' in: ' + r.txt.slice(0, 400));
    if(r.answers !== 2 || r.areas !== 2 || !r.other) throw new Error(JSON.stringify({answers: r.answers, areas: r.areas, other: r.other}));
    const B = r.boss;
    if(!B.ring || String(B.ringNum).trim() !== '42' || String(B.band).trim() !== 'Impulse Explorer' || !B.radar || !B.analysis || B.steps < 1 || B.cta || B.retake || !B.dl)
      throw new Error('not BOSS\'s FQ report: ' + JSON.stringify(B));
    return 'BOSS\'s FQ report (ring 42, band, radar, 2 area cards, analysis, ' + r.boss.steps + ' action steps) + call request, every answer, other attempt';
  });

  await t.step('Guide — as on BOSS\'s own FQ rows: score, category, section bars, next steps, every answer with points and the talking point', async () => {
    const r = await t.eval(async ()=>{
      navigate('fqtests'); await new Promise(z=>setTimeout(z, 300));
      const row = [...document.querySelectorAll('table[id^="fmTable_"] tbody tr')].find(tr=>/ZZ Web Visitor/.test(tr.textContent));
      const btns = row ? [...row.querySelectorAll('button')].map(b=>b.textContent.trim()) : [];
      const l = DB.leads.find(x=>x.mobile === '9876512301');
      openWebsiteFqGuide(l.id, 'zzattempt0001');
      const box = document.getElementById('wfqGuide');
      const txt = box ? box.textContent.replace(/\s+/g, ' ') : '';
      const qs = fqQuestionFields('FQ_YOUNG');
      const firstTip = qs[0] && Object.keys(qs[0].tips || {}).length;
      const out = {btns, score: /84 \/ 200/.test(txt), cat: (box.querySelector('.fqa-cat') || {}).textContent, bars: box.querySelectorAll('.fqa-bar').length,
        lowest: /Lowest: Saving/.test(txt), next: /What the firm would have them do next/.test(txt), rows: box.querySelectorAll('.fqa-guide-row').length, qn: qs.length,
        answered: [...box.querySelectorAll('.fqa-guide-row .qa')].filter(x=>!/not answered/.test(x.textContent)).length, tip: !!box.querySelector('.fqa-guide-row .tip'), firstTip: !!firstTip,
        foot: [...document.querySelectorAll('#modalBody button')].map(b=>b.textContent.trim()).join('|')};
      closeModal();
      return out;
    });
    if(!['Guide', 'Report', 'View result'].every(b=>r.btns.includes(b))) throw new Error('row buttons ' + r.btns.join(','));
    if(!r.score || r.cat !== 'Impulse Explorer' || r.bars !== 2 || !r.lowest || !r.next || r.rows !== r.qn || r.answered !== 2 || (r.firstTip && !r.tip) || !/Print the guide/.test(r.foot) || !/Download the detailed report/.test(r.foot))
      throw new Error(JSON.stringify(r));
    return 'Guide, Report and View result on the row; ' + r.bars + ' section bars, lowest named, next steps, ' + r.rows + ' questions (' + r.answered + ' answered)' + (r.tip ? ', talking points' : '');
  });

  await t.step('⬇ Download report gives the same FQ report document BOSS gives for its own assessment', async () => {
    const r = await t.eval(async ()=>{
      const l = DB.leads.find(x=>x.mobile === '9876512301');
      const real = window.downloadPdf; let got = null;
      window.downloadPdf = (blocks, name) => { got = {blocks, name}; };
      try { downloadWebsiteFqReport(l.id, 'zzattempt0001'); } finally { window.downloadPdf = real; }
      const text = got ? got.blocks.map(b=>[b.text, b.k, b.v].filter(Boolean).join(' ')).join(' | ') : '';
      return {name: got && got.name, title: /FQ Assessment Report/.test(text), score: /42 \/ 100/.test(text), band: /Impulse Explorer/.test(text), areas: /Earning/.test(text) && /Saving/.test(text)};
    });
    if(!r.name || !r.title || !r.score || !r.band || !r.areas) throw new Error(JSON.stringify(r));
    return r.name;
  });

  await t.step('the lead\'s Forms tab carries a Website FQ results card with each attempt', async () => {
    const r = await t.eval(async ()=>{
      const l = DB.leads.find(x=>x.mobile === '9876512301');
      window._leadTab = 'forms'; navigate('lms', l.id); await new Promise(z=>setTimeout(z, 300));
      const rows = document.querySelectorAll('tr[data-wfq]');
      return {n: rows.length, btn: [...rows].every(tr=>/View result/.test(tr.textContent))};
    });
    if(r.n !== 2 || !r.btn) throw new Error(JSON.stringify(r));
    return '2 attempts on the lead, each with View result';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
