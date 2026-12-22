/* "VIEW RESULT" FOR AN FQ ANSWERED THROUGH BOSS (09-12-2026). Asked for with two screenshots: a website
   attempt has "View result", which opens the full report (score ring, band, life stage, radar, the
   areas, the analysis); an FQ sent from BOSS had only Guide, Report, Open and Delete.
   - an answered BOSS FQ row in Forms › FQ Assessments has View result
   - it opens the same report (fqaResultBodyHtml) with the score and band the row shows, then every
     question and answer
   - the Guide offers it too; a row not yet answered does not
   Synthetic data only. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let tok = null;

  await t.step('a lead with an FQ answered through its BOSS link, and one still waiting', async () => {
    const r = await t.eval(async ()=>{
      const type = fqStageKeys()[0];
      const lead = {id: uid('L'), firstName: 'ZZ Fq', lastName: 'Boss Result', mobile: '9000000001', assignedTo: currentUser, createdAt: new Date().toISOString()};
      DB.leads.push(lead); await save('leads');
      const a = uid('TK'), b = uid('TK'), at = new Date().toISOString();
      DB.docLinks.push(
        {id: uid('DL'), token: a, type, recordModule: 'LMS', recordId: lead.id, leadId: lead.id, sharedBy: currentUser, createdAt: at},
        {id: uid('DL'), token: b, type, recordModule: 'LMS', recordId: lead.id, leadId: lead.id, sharedBy: currentUser, createdAt: at});
      await save('docLinks');
      const answers = {fq_name: 'ZZ Fq Boss Result'};
      fqQuestionFields(type).forEach(q=>{ answers[q.k] = q.opts[q.opts.length - 1]; });
      const sc = computeFQScore(answers, type);
      DB.docSubmissions.push({id: uid('SUB'), token: a, type, recordModule: 'LMS', recordId: lead.id, answers,
        score: sc.score, maxScore: sc.max, sections: sc.sections, category: sc.category, submittedAt: at, submittedBy: 'Client'});
      await save('docSubmissions');
      return {a, b, qs: fqQuestionFields(type).length};
    });
    tok = r;
    return r.qs + ' questions answered on one link; the other not yet';
  });

  await t.step('the answered row has View result; the waiting one does not', async () => {
    const r = await t.eval(async (a)=>{
      navigate('fqtests'); await new Promise(z=>setTimeout(z, 500));
      const btns = tr => tr ? [...tr.querySelectorAll('button')].map(b=>b.textContent.trim()) : null;
      return {done: btns(document.querySelector(`tr[data-fm="${a.a}"]`)), wait: btns(document.querySelector(`tr[data-fm="${a.b}"]`))};
    }, tok);
    if(!r.done) throw new Error('the answered row is not listed');
    if(!r.done.includes('View result')) throw new Error('answered row buttons: ' + r.done.join(', '));
    if(r.wait && r.wait.includes('View result')) throw new Error('a row not yet answered offers View result');
    return r.done.join(' · ');
  });

  await t.step('View result opens the report the client saw, then every question and answer', async () => {
    const r = await t.eval(async (a)=>{
      const btn = [...document.querySelector(`tr[data-fm="${a.a}"]`).querySelectorAll('button')].find(b=>b.textContent.trim() === 'View result');
      btn.click(); await new Promise(z=>setTimeout(z, 300));
      const box = document.getElementById('fqResult');
      const out = {open: !!box, title: (document.querySelector('#modalBody .modal-head h3') || {}).textContent || '',
        report: !!(box && box.querySelector('.fx-res .fx-ring')), band: ((box && box.querySelector('.fx-band')) || {}).textContent || '',
        rows: box ? box.querySelectorAll('#fqResultAnswers tbody tr').length : 0,
        cat: DB.docSubmissions.find(s=>s.token === a.a).category,
        foot: [...document.querySelectorAll('#modalBody button')].map(b=>b.textContent.trim())};
      closeModal();
      return out;
    }, tok);
    if(!r.open) throw new Error('nothing opened');
    if(!/FQ result — ZZ Fq Boss Result/.test(r.title)) throw new Error('title: ' + r.title);
    if(!r.report) throw new Error('the report (score ring) is not drawn');
    if(r.band.trim() !== String(r.cat).trim()) throw new Error('band "' + r.band + '" is not the stored "' + r.cat + '"');
    if(r.rows !== tok.qs) throw new Error(r.rows + ' answer rows for ' + tok.qs + ' questions');
    if(!r.foot.some(x=>/Download report/.test(x))) throw new Error('no Download report: ' + r.foot.join(', '));
    return 'report with band ' + r.band + '; ' + r.rows + ' answers';
  });

  await t.step('the Guide offers View result too', async () => {
    const r = await t.eval(async (a)=>{
      openFqAnswers(a.a); await new Promise(z=>setTimeout(z, 200));
      const b = [...document.querySelectorAll('#modalBody button')].find(x=>x.textContent.trim() === 'View result');
      if(b) b.click(); await new Promise(z=>setTimeout(z, 200));
      const ok = !!b && !!document.getElementById('fqResult');
      closeModal();
      return ok;
    }, tok);
    if(!r) throw new Error('the Guide has no View result, or it did not open the result');
    return 'Guide → View result';
  });
});
