/* CIF CHANGES 18-11-2026: ANOTHER BANK ACCOUNT, AND THE NOMINEE'S RELATION FROM A LIST.

   On the client's own CIF link:
     · Bank Details ends with "+ Add Bank Account"; nothing is asked until it
       is pressed; each added row's IFSC fills that row's bank and branch;
     · the nominee's Relation is a dropdown;
   what is filled comes back onto the client; a relation typed before the
   change ("FATHER") is still there, chosen; and the firm's own CIF was
   changed once, with every key kept. */
const http = require('http');
const {suite} = require('../lib/harness');

const LOOKUP_PORT = Number(process.env.BOSS_PORT || 3000) + 252;
const lookups = http.createServer((req, res) => {
  const ifsc = /^\/ifsc\/([A-Z0-9]{11})$/.exec(req.url);
  res.setHeader('Content-Type', 'application/json');
  if(ifsc && ifsc[1] === 'ICIC0000123') return res.end(JSON.stringify({BANK: 'ICICI Bank', BRANCH: 'Lanka, Varanasi', CITY: 'Varanasi', STATE: 'Uttar Pradesh', IFSC: 'ICIC0000123'}));
  res.statusCode = 404; res.end('"Not Found"');
});

suite(async t => {
  await new Promise(r => lookups.listen(LOOKUP_PORT, '127.0.0.1', r));
  await t.home();
  let tok, cid;

  await t.step('the firm\'s own CIF got both changes, once, with its keys unchanged', async () => {
    const r = await t.eval(()=>{
      const cif = DB.config.formTemplates.CIF, ks = cif.map(f=>f.k);
      const nom = cif.find(f=>f.k === 'cif_nominees'), rel = (nom.cols || []).find(c=>c.k === 'relation');
      const ob = cif.find(f=>f.k === 'cif_otherBanks');
      return {after: ks.indexOf('cif_otherBanks') > ks.indexOf('cif_accountNumber') && ks.indexOf('cif_otherBanks') < ks.indexOf('cif_sec4'),
        rel: rel && rel.t, opts: rel && (rel.opts || []).length, cols: ob && ob.cols.map(c=>c.k).join(','), min: ob && ob.minRows,
        keys: ['cif_ifsc', 'cif_bankName', 'cif_bankBranch', 'cif_accountNumber', 'cif_nominees'].every(k=>ks.includes(k)), at: !!DB.config.cifBanksNomineeAt};
    });
    if(!r.after || r.rel !== 'select' || r.opts < 10 || r.cols !== 'ifsc,bankName,bankBranch,accountNumber,accountType' || r.min !== 0 || !r.keys || !r.at) throw new Error(JSON.stringify(r));
    return 'Other Bank Accounts after the bank details; Relation a list of ' + r.opts;
  });

  await t.step('a relation typed before the change is still chosen; an unusual one is kept as it was', async () => {
    const r = await t.eval(()=>{
      const c = {k: 'relation', t: 'select', opts: NOMINEE_RELATIONS};
      const pick = v => { const d = document.createElement('div'); d.innerHTML = formTableSelectHtml(c, 'zz', v); return d.querySelector('select').selectedOptions[0].value; };
      return {father: pick('FATHER'), mother: pick('mother'), odd: pick('Godfather'), none: pick('')};
    });
    if(r.father !== 'Father' || r.mother !== 'Mother' || r.odd !== 'Godfather' || r.none !== '') throw new Error(JSON.stringify(r));
    return 'FATHER → Father · mother → Mother · Godfather kept';
  });

  await t.step('a client\'s CIF link', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Banks Client', rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      return {cid: c.id, tok: await createDocLink(null, 'CIF', {recordModule: 'CMS', recordId: c.id})};
    });
    tok = r.tok; cid = r.cid;
    if(!tok) throw new Error('no link');
    return 'made';
  });

  let p, ctx;
  await t.step('opened by the client: no extra bank row until asked; "+ Add Bank Account" adds one; its IFSC fills its bank and branch', async () => {
    ctx = await t.page.context().browser().newContext();
    p = await ctx.newPage();
    p.on('pageerror', e => t.errors.push('CLIENT PAGEERROR: ' + e.message));
    await p.goto(t.url('/?doc=' + encodeURIComponent(tok)), {waitUntil: 'domcontentloaded'});
    await p.waitForTimeout(2500);
    const before = await p.evaluate(()=>({rows: document.querySelectorAll('[data-formtable="cif_otherBanks"] tbody tr').length,
      btn: [...document.querySelectorAll('button')].some(b=>/\+ Add Bank Account/.test(b.textContent))}));
    if(before.rows !== 0 || !before.btn) throw new Error('before: ' + JSON.stringify(before));
    await p.click('button:has-text("+ Add Bank Account")');
    await p.waitForTimeout(400);
    await p.fill('#f_cif_otherBanks_r0_ifsc', 'icic0000123');
    await p.waitForTimeout(1200);
    await p.fill('#f_cif_otherBanks_r0_accountNumber', '000123456789');
    await p.selectOption('#f_cif_otherBanks_r0_accountType', 'Savings');
    const row = await p.evaluate(()=>['ifsc', 'bankName', 'bankBranch', 'accountNumber', 'accountType'].map(k=>document.getElementById('f_cif_otherBanks_r0_' + k).value));
    if(row.join('|') !== 'ICIC0000123|ICICI Bank|Lanka, Varanasi|000123456789|Savings') throw new Error(row.join('|'));
    return row.join(' · ');
  });

  await t.step('the nominee\'s Relation is a dropdown; the answers read back with the extra bank and the relation', async () => {
    const ans = await p.evaluate(()=>{
      const sel = document.getElementById('f_cif_nominees_r0_relation');
      return {tag: sel && sel.tagName, n: sel ? sel.options.length : 0};
    });
    if(ans.tag !== 'SELECT' || ans.n < 10) throw new Error(JSON.stringify(ans));
    await p.fill('#f_cif_nominees_r0_name', 'ZZ Ashton');
    await p.selectOption('#f_cif_nominees_r0_relation', 'Father');
    await p.fill('#f_cif_nominees_r0_share', '100');
    const read = await p.evaluate(()=>{ const a = readFormAnswers(window._formRenderFields || []); return {banks: a.cif_otherBanks, nom: a.cif_nominees}; });
    await ctx.close();
    if(!read.banks || read.banks.length !== 1 || read.banks[0].bankName !== 'ICICI Bank') throw new Error('banks: ' + JSON.stringify(read.banks));
    if(!read.nom || read.nom[0].relation !== 'Father') throw new Error('nominees: ' + JSON.stringify(read.nom));
    const back = await t.eval(async ({tok, cid, banks, nom})=>{
      const link = (DB.docLinks || []).find(l=>l.token === tok);
      await applyFormAnswersToRecord(link, {cif_name: 'ZZ Banks Client', cif_otherBanks: banks, cif_nominees: nom}, 'CIF');
      const c = DB.clients.find(x=>x.id === cid);
      return ((c.formData || {}).CIF) || {};
    }, {tok, cid, banks: read.banks, nom: read.nom});
    if(!back.cif_otherBanks || back.cif_otherBanks[0].accountNumber !== '000123456789' || back.cif_nominees[0].relation !== 'Father') throw new Error(JSON.stringify(back).slice(0, 400));
    return 'Relation: a list of ' + ans.n + ' choices; the extra ICICI account and "Father" kept on the client';
  });

  await t.step('in the form builder, the nominee table keeps its column keys and the Relation list', async () => {
    const r = await t.eval(()=>{
      const cif = DB.config.formTemplates.CIF, nom = cif.find(f=>f.k === 'cif_nominees');
      window._ffExisting = nom;
      const ta = document.createElement('textarea'); ta.id = 'zzCols';
      ta.value = nom.cols.map(c=>c.l + (c.t === 'number' ? ' | number' : c.t === 'select' ? ' | select: ' + (c.opts || []).join(', ') : '')).join('\n');
      return ta.value.split('\n')[1];
    });
    if(!/^Relation \| select: Spouse, Father/.test(r)) throw new Error(r);
    return '"' + r.slice(0, 50) + '…"';
  });

  await t.step('nothing went wrong on the page', async () => {
    lookups.close();
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
