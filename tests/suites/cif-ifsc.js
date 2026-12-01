/* THE CIF'S BANK DETAILS COME FROM THE IFSC (changes 16-11-2026, item 2).

   In the client's own CIF link the IFSC is the first box of Bank Details;
   typing a valid one fills the bank's name and branch from the RBI
   directory, both still editable; a wrong or unknown IFSC says so under
   the box; and what was filled is what the form keeps. */
const http = require('http');
const {suite} = require('../lib/harness');

const LOOKUP_PORT = Number(process.env.BOSS_PORT || 3000) + 252;
const lookups = http.createServer((req, res) => {
  const ifsc = /^\/ifsc\/([A-Z0-9]{11})$/.exec(req.url);
  res.setHeader('Content-Type', 'application/json');
  if(ifsc && ifsc[1] === 'HDFC0001234') return res.end(JSON.stringify({BANK: 'HDFC Bank', BRANCH: 'Sigra, Varanasi', CITY: 'Varanasi', STATE: 'Uttar Pradesh', IFSC: 'HDFC0001234', MICR: '221240002'}));
  res.statusCode = 404; res.end('"Not Found"');
});

suite(async t => {
  await new Promise(r => lookups.listen(LOOKUP_PORT, '127.0.0.1', r));
  await t.home();
  let tok;
  await t.step('a client\'s CIF link', async () => {
    tok = await t.eval(async ()=>{
      const c = {id: uid('CMS'), cmsName: 'ZZ Ifsc Client', rmName: currentUser, createdAt: new Date().toISOString(), createdBy: currentUser};
      initState('CMS', c); DB.clients.push(c); await save('clients');
      return createDocLink(null, 'CIF', {recordModule: 'CMS', recordId: c.id});
    });
    if(!tok) throw new Error('no link');
    return 'made';
  });

  let p, ctx;
  const box = label => p.evaluate(l=>{
    const f = [...document.querySelectorAll('.field')].find(x=>{ const lab = x.querySelector('label'); return lab && new RegExp('^\\s*' + l + '\\s*\\*?\\s*$', 'i').test(lab.textContent); });
    const el = f && f.querySelector('input, select, textarea');
    return el ? {id: el.id, value: el.value, note: ((f.querySelector('.lookup-note') || {}).innerText || '')} : null;
  }, label);

  await t.step('opened by the client: the IFSC is the first box of Bank Details, with Branch after the bank', async () => {
    ctx = await t.page.context().browser().newContext();
    p = await ctx.newPage();
    await p.goto(t.url('/?doc=' + encodeURIComponent(tok)), {waitUntil: 'domcontentloaded'});
    await p.waitForTimeout(2500);
    const order = await p.evaluate(()=>{
      const labels = [...document.querySelectorAll('.field label')].map(l=>l.textContent.replace(/\*/g, '').trim());
      const i = labels.indexOf('IFSC'), b = labels.indexOf('Bank Name'), br = labels.indexOf('Branch'), a = labels.indexOf('Account Number');
      return {i, b, br, a};
    });
    if(order.i < 0 || order.b < 0) throw new Error('no IFSC / Bank Name box: ' + JSON.stringify(order));
    if(!(order.i < order.b && order.b < order.br && order.br < order.a)) throw new Error('order is wrong: ' + JSON.stringify(order));
    return 'IFSC → Bank Name → Branch → Account Number';
  });

  await t.step('a valid IFSC fills the bank and the branch, and they stay editable', async () => {
    const i = await box('IFSC');
    await p.fill('#' + i.id, 'hdfc0001234');
    await p.waitForTimeout(1200);
    const bank = await box('Bank Name'), br = await box('Branch'), after = await box('IFSC');
    if(bank.value !== 'HDFC Bank' || br.value !== 'Sigra, Varanasi') throw new Error('not filled: ' + JSON.stringify({bank, br}));
    if(after.value !== 'HDFC0001234' || !/Found/.test(after.note)) throw new Error('IFSC box: ' + JSON.stringify(after));
    await p.fill('#' + br.id, 'Sigra Branch, Varanasi');
    const edited = await box('Branch');
    if(edited.value !== 'Sigra Branch, Varanasi') throw new Error('the branch could not be edited');
    return 'HDFC Bank · Sigra, Varanasi; branch then corrected by hand';
  });

  await t.step('an IFSC of the wrong shape, and one the directory does not know, say so', async () => {
    const i = await box('IFSC');
    await p.fill('#' + i.id, 'HDFC1234567');
    await p.waitForTimeout(400);
    const bad = await box('IFSC');
    await p.fill('#' + i.id, 'ABCD0999999');
    await p.waitForTimeout(1000);
    const unknown = await box('IFSC');
    const bank = await box('Bank Name');
    await ctx.close();
    if(!/not a valid IFSC/.test(bad.note)) throw new Error('wrong shape: ' + bad.note);
    if(!/not found/.test(unknown.note)) throw new Error('unknown: ' + unknown.note);
    if(bank.value !== 'HDFC Bank') throw new Error('an unknown IFSC cleared what was there: ' + bank.value);
    return '"' + bad.note.slice(0, 40) + '…" / "' + unknown.note.slice(0, 40) + '…"';
  });

  await t.step('the firm\'s own CIF was rearranged once, keys and answers unchanged', async () => {
    const r = await t.eval(()=>{ const cif = DB.config.formTemplates.CIF.map(f=>f.k);
      return {i: cif.indexOf('cif_ifsc'), b: cif.indexOf('cif_bankName'), br: cif.indexOf('cif_bankBranch'), at: !!DB.config.cifIfscFirstAt}; });
    if(!(r.i < r.b && r.b < r.br)) throw new Error(JSON.stringify(r));
    return 'IFSC, Bank Name, Branch';
  });

  await t.step('nothing went wrong on the page', async () => {
    lookups.close();
    if(t.errors.length) throw new Error(t.errors.join(' | '));
    return 'no page errors';
  });
});
