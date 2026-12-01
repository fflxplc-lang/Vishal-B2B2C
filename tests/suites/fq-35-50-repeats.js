/* FQ 35 TO 50 YEARS — THE THREE REPEATED QUESTIONS REPLACED (26-11-2026).
   Q2, Q5 and Q9 asked again, in other words, what Q18, Q6 and Q7 already ask. Each is replaced by an
   unused question from the firm's workbook in the same section. Numbers, sections and scoring are as
   they were; the other seventeen questions are untouched; the firm's saved copy changes once, and a
   question the firm itself reworded is left as it is. Synthetic data. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();

  await t.step('still 20 questions, Q1–Q20, same sections, 160 points; only Q2, Q5 and Q9 changed; no repeats left', async () => {
    const r = await t.eval(()=>{
      const q = fqStageContent('FQ_YOUNGMARRIED').filter(f=>!f.intro);
      const by = k => q.find(f=>f.k === k) || {};
      const norm = x => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '');
      const best = {}; q.forEach(f=>{ best[f.k] = f.opts[0]; });
      const old = Object.values(FQ_YM_REPEAT_FIX).map(norm);
      return {n: q.length, keys: q.every((f, i)=>f.k === 'fq_q' + (i + 1)), secs: ['fq_q2', 'fq_q5', 'fq_q9'].map(k=>by(k).section).join(','),
        q2: by('fq_q2').l, q5: by('fq_q5').l, q9: by('fq_q9').l, oldGone: !q.some(f=>old.indexOf(norm(f.l)) >= 0),
        uniq: new Set(q.map(f=>norm(f.l))).size, max: computeFQScore(best, 'FQ_YOUNGMARRIED').max,
        pts: q.every(f=>f.opts.map(o=>f.scores[o]).join() === '8,4,2,1'),
        q18: by('fq_q18').l, q6: by('fq_q6').l, q7: by('fq_q7').l};
    });
    if(r.n !== 20 || !r.keys || r.secs !== 'Awareness Index,Awareness Index,Clarity Index' || r.max !== 160 || !r.pts) throw new Error(JSON.stringify(r));
    if(!/net worth/.test(r.q2) || !/hot new investment trend/.test(r.q5) || !/F\.I\.R\.E\.\) magic number/.test(r.q9)) throw new Error('new: ' + [r.q2, r.q5, r.q9].join(' | '));
    if(!r.oldGone || r.uniq !== 20) throw new Error('repeats remain');
    if(!/primary focus/.test(r.q18) || !/family handle major money/.test(r.q6) || !/exact amount \(corpus\)/.test(r.q7)) throw new Error('the questions they repeated changed');
    return 'Q2 net worth · Q5 hot new trend · Q9 F.I.R.E. number · sections, numbers and 160 points as before';
  });

  await t.step('the firm\'s saved copy: Q2 and Q9 replaced once, keeping each question\'s points; a Q5 the firm reworded stays; nothing else moves', async () => {
    const r = await t.eval(async ()=>{
      const keep = JSON.parse(JSON.stringify(DB.config.formTemplates.FQ_YOUNGMARRIED));
      /* the copy as it was before: the repeated questions in place, with this firm's own points on Q2 */
      const form = withFieldIds(fqStageContent('FQ_YOUNGMARRIED'));
      const put = (k, l, opts, pts) => { const f = form.find(x=>x.k === k); f.l = l; f.opts = opts; f.scores = {}; opts.forEach((o, i)=>{ f.scores[o] = pts[i]; }); };
      put('fq_q2', FQ_YM_REPEAT_FIX.fq_q2, ['A2', 'B2', 'C2', 'D2'], [10, 6, 3, 0]);
      put('fq_q5', 'ZZ Our own question five?', ['A5', 'B5', 'C5', 'D5'], [8, 4, 2, 1]);
      put('fq_q9', FQ_YM_REPEAT_FIX.fq_q9, ['A9', 'B9', 'C9', 'D9'], [8, 4, 2, 1]);
      const others = JSON.stringify(form.filter(f=>['fq_q2', 'fq_q5', 'fq_q9'].indexOf(f.k) < 0));
      DB.config.formTemplates.FQ_YOUNGMARRIED = form; delete DB.config.fqYmRepeats2611At;
      const n = await migrateFqYmRepeats2611();
      const f = DB.config.formTemplates.FQ_YOUNGMARRIED, by = k => f.find(x=>x.k === k);
      const q2 = by('fq_q2'), q5 = by('fq_q5'), q9 = by('fq_q9');
      const again = await migrateFqYmRepeats2611();
      const out = {n, again, q2: q2.l, q2pts: q2.opts.map(o=>q2.scores[o]).join(), q2sec: q2.section, q5: q5.l, q9: q9.l, q9pts: q9.opts.map(o=>q9.scores[o]).join(),
        others: JSON.stringify(f.filter(x=>['fq_q2', 'fq_q5', 'fq_q9'].indexOf(x.k) < 0)) === others, len: f.length, flag: !!DB.config.fqYmRepeats2611At};
      DB.config.formTemplates.FQ_YOUNGMARRIED = keep; await save('config');
      return out;
    });
    if(r.n !== 2 || r.again !== 0 || !r.flag) throw new Error(JSON.stringify(r));
    if(!/net worth/.test(r.q2) || r.q2pts !== '10,6,3,0' || r.q2sec !== 'Awareness Index') throw new Error('Q2: ' + JSON.stringify(r));
    if(r.q5 !== 'ZZ Our own question five?') throw new Error('Q5 overwritten: ' + r.q5);
    if(!/magic number/.test(r.q9) || r.q9pts !== '8,4,2,1') throw new Error('Q9: ' + JSON.stringify(r));
    if(!r.others) throw new Error('other questions changed');
    return 'Q2 and Q9 replaced (Q2 keeps its own 10·6·3·0) · the firm\'s Q5 kept · the rest untouched · once only';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
