// Asked 21-12-2026: "in CIF when I choose Joint or Anyone or Survivor only two joint holders can be added — add
// one more". The joint-holder table allows three rows; a firm's saved CIF with the shipped limit of two is raised
// once, and a limit the firm set itself is left alone.
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('a CIF saved with the shipped limit of two is raised to three', async () => {
    const r = await t.eval(async ()=>{
      const cif = DB.config.formTemplates.CIF;
      const f = cif.find(x=>x && x.k === 'cif_joint');
      f.maxRows = 2; f.note = 'A joint holding may have up to two joint holders besides the first applicant.';
      delete DB.config.cifJoint3At;
      await migrateFormContent();
      return {max: f.maxRows, note: f.note, at: !!DB.config.cifJoint3At};
    });
    if(r.max !== 3 || !/three/.test(r.note) || !r.at) throw new Error(JSON.stringify(r));
    return 'maxRows ' + r.max;
  });
  await t.step('a limit the firm set itself stays as it is', async () => {
    const r = await t.eval(async ()=>{
      const f = DB.config.formTemplates.CIF.find(x=>x && x.k === 'cif_joint');
      f.maxRows = 1; delete DB.config.cifJoint3At;
      await migrateFormContent();
      const got = f.maxRows; f.maxRows = 3;
      return got;
    });
    if(r !== 1) throw new Error('changed to ' + r);
  });
  await t.step('Joint and Anyone or Survivor: + Add Joint Holder until the third one', async () => {
    const r = await t.eval(()=>{
      const f = DB.config.formTemplates.CIF.find(x=>x && x.k === 'cif_joint');
      const row = {name: 'ZZ Holder', pan: 'ZZPAN1234Z'};
      const two = formFieldHtml(f, [row, row], {}), three = formFieldHtml(f, [row, row, row], {});
      return {two: /\+ Add Joint Holder/.test(two), three: /\+ Add Joint Holder/.test(three), max: /3 joint holders of 3 — the maximum/.test(three)};
    });
    if(!r.two || r.three || !r.max) throw new Error(JSON.stringify(r));
    return 'two holders: Add offered; three: the maximum';
  });
});
