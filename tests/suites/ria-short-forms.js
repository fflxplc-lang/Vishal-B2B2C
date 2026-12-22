/* SHORT FORMS COME WITH THEIR LONG FORMS (11-12-2026).

   The firm asked that a short form in a RIA AI answer always comes with
   its long form: "CMS (Client Management System)". Every answer goes
   through aiFormat, so the first use of each short form in an answer is
   spelled out there — once, never where the answer already spells it out,
   never inside a table, a heading, a file name or a link. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.step('the first use is spelled out, once', async () => {
    const r = await t.eval(()=>riaExpandShort('A lead converted in LMS becomes a client in CMS; CMS and RMS then read it. Your SIP and KYC.'));
    const want = 'A lead converted in LMS (Lead Management System) becomes a client in CMS (Client Management System); CMS and RMS (Review Management System) then read it. Your SIP (Systematic Investment Plan) and KYC (Know Your Customer).';
    if(r !== want) throw new Error(r);
    return 'LMS, CMS, RMS, SIP, KYC each spelled out at first use only';
  });
  await t.step('already spelled out, or in a table, heading, file name or link: left alone', async () => {
    const cases = ['**CMS — Client Management System**\nCMS keeps every client.', 'DWT (Daily Working Tracker) khol diya hai.',
      '| SIP | AUM |\n|---|---|', '## SIP book', 'See Value_Matrix_CMS.pdf or https://example.com/LMS', 'EPF, FD-2 and CMS-1'];
    const r = await t.eval(c=>c.map(x=>riaExpandShort(x) === x), cases);
    const bad = cases.filter((c, i)=>!r[i]);
    if(bad.length) throw new Error('changed: ' + JSON.stringify(bad));
    return cases.length + ' cases unchanged';
  });
  await t.step('a RIA answer on the page shows the long form', async () => {
    const r = await t.eval(()=>{ const h = aiFormat('Open DST to see service tasks.'); return h; });
    if(!/DST \(Daily Service Tracker\)/.test(r)) throw new Error(r);
    return 'DST (Daily Service Tracker)';
  });
});
