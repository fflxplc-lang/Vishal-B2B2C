/* A DATE OF BIRTH IS TYPED AND SHOWN DD-MM-YYYY (25-11-2026).

   A browser's date box shows the computer's own order — mm/dd/yyyy on an
   English (US) machine. Each date-of-birth box now has a DD-MM-YYYY box in
   front of it; the hidden date box still holds YYYY-MM-DD, so what is saved
   is unchanged. Profiles show a date of birth as DD-MM-YYYY. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();

  await t.step('the lead form: typed 25111990 reads 25-11-1990 and is saved as 1990-11-25', async () => {
    const r = await t.eval(async ()=>{
      const lid = uid('LD');
      DB.leads.push({id: lid, name: 'ZZ Dob Form', mobile: '9876509912', assignedTo: currentUser, createdAt: new Date().toISOString()});
      await save('leads');
      openLeadForm(lid);
      await new Promise(z=>setTimeout(z, 300));
      const orig = document.getElementById('f_dob');
      const twin = document.getElementById('f_dob__dmy');
      if(!orig || !twin) return {missing: !orig ? 'f_dob' : 'f_dob__dmy'};
      const out = {placeholder: twin.placeholder, origHidden: getComputedStyle(orig).display === 'none'};
      twin.focus();
      twin.value = '25111990'; twin.dispatchEvent(new Event('input', {bubbles: true}));
      out.shown = twin.value; out.stored = orig.value;
      out.read = readFields(moduleFieldsVisible('LMS')).dob;
      twin.blur();
      orig.value = '2001-02-03'; out.prefilled = twin.value;
      twin.value = '31-02-1990'; twin.dispatchEvent(new Event('input', {bubbles: true})); twin.dispatchEvent(new Event('blur'));
      out.badStored = orig.value;
      out.badError = ((twin.closest('.field') || document).querySelector('.field-error') || {}).textContent || '';
      twin.value = '05-06-2999'; twin.dispatchEvent(new Event('input', {bubbles: true})); twin.dispatchEvent(new Event('blur'));
      out.futureStored = orig.value;
      closeModal();
      return out;
    });
    const bad = [];
    if(r.missing) throw new Error('no ' + r.missing + ' on the lead form');
    if(r.placeholder !== 'DD-MM-YYYY' || !r.origHidden) bad.push('box ' + JSON.stringify(r));
    if(r.shown !== '25-11-1990' || r.stored !== '1990-11-25' || r.read !== '1990-11-25') bad.push('typed → ' + r.shown + ' / ' + r.stored + ' / save reads ' + r.read);
    if(r.prefilled !== '03-02-2001') bad.push('prefill shows ' + r.prefilled);
    if(r.badStored !== '' || !/DD-MM-YYYY/.test(r.badError)) bad.push('31-02 → stored "' + r.badStored + '", said "' + r.badError + '"');
    if(r.futureStored !== '') bad.push('future stored ' + r.futureStored);
    if(bad.length) throw new Error(bad.join(' | '));
    return '25111990 → 25-11-1990 (saved 1990-11-25); prefill 2001-02-03 → 03-02-2001; 31-02-1990 refused; a future year refused';
  });

  await t.step('a lead\'s profile shows the date of birth as 25-11-1990', async () => {
    const r = await t.eval(async ()=>{
      const id = uid('LD');
      DB.leads.push({id, name: 'ZZ Dob Lead', mobile: '9876509911', dob: '1990-11-25', assignedTo: currentUser, createdAt: new Date().toISOString()});
      await save('leads');
      navigate('lms', id); await new Promise(z=>setTimeout(z, 400));
      const text = document.body.innerText;
      return {dmy: /25-11-1990/.test(text), helper: fmtDob('1990-11-25'), other: fmtDate('2026-11-25')};
    });
    if(!r.dmy || r.helper !== '25-11-1990') throw new Error(JSON.stringify(r));
    return 'profile shows 25-11-1990; other dates keep the firm format (' + r.other + ')';
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
