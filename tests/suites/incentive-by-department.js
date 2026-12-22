/* INCENTIVE METHOD BY DEPARTMENT (10-12-2026). Asked: "the incentive model is connected with the department —
   not the Sales set from before; whichever department I choose for the user, map the incentive model according
   to the department." Each department carries Sales / Non-sales; a person in a department is paid as it says,
   whatever was set on the account before or their role; changing their department changes their method. And on
   Setup › Users & Access the Incentive column sits under its own header (it was under "Two-Factor"). Synthetic data. */
const {suite} = require('../lib/harness');

suite(async t => {
  await t.home();
  let ids;
  await t.step('two departments, a person in Sales who had "Sales" set on the account', async () => {
    ids = await t.eval(async () => {
      const mkD = name => { const id = deptAutoId(name); if(!deptById(id)) DB.config.departments = deptAll().concat([{id, name, active: true, createdAt: new Date().toISOString()}]); return id; };
      const sales = mkD('ZZ Sales Desk'), lead = mkD('ZZ Leadership');
      DB.config.incentive = Object.assign({}, DB.config.incentive, {model: 'ep', salesRoles: [defaultRole()], salesDepartments: [], departmentModels: {}});
      await save('config');
      const p = {id: uid('USR'), name: 'ZZ Shubh Dept', email: 'zz.shubh@example.com', role: defaultRole(), status: 'Active', branch: 'Varanasi',
        departments: [sales], department: 'ZZ Sales Desk', incentiveCategory: 'sales', documents: [], notes: [], perms: {}, adminFlags: {}, createdAt: new Date().toISOString()};
      DB.team = DB.team.filter(x => !/^ZZ /.test(x.name || '')).concat([p]);
      await save('team');
      return {p: p.id, sales, lead};
    });
    return 'ZZ Sales Desk, ZZ Leadership';
  });
  const cat = () => t.eval(id => ({c: incCategoryOf(id), why: incCategoryWhy(id)}), ids.p);

  await t.step('the department decides: Leadership set to Non-sales and the person moved there is Non-sales, whatever the account said', async () => {
    await t.eval(async ids => {
      await incSetDeptModel(ids.sales, 'sales'); await incSetDeptModel(ids.lead, 'nonSales');
      const p = DB.team.find(x => x.id === ids.p); p.departments = [ids.lead]; p.department = 'ZZ Leadership'; await save('team');
    }, ids);
    const r = await cat();
    if(r.c !== 'nonSales' || !/ZZ Leadership/.test(r.why)) throw new Error(JSON.stringify(r));
    return 'Non-sales — ' + r.why;
  });

  await t.step('moved back to the Sales department: Sales again; a department switched to Non-sales takes its people with it', async () => {
    await t.eval(async ids => { const p = DB.team.find(x => x.id === ids.p); p.departments = [ids.sales]; await save('team'); }, ids);
    const a = await cat();
    await t.eval(async ids => incSetDeptModel(ids.sales, 'nonSales'), ids);
    const b = await cat();
    if(a.c !== 'sales' || b.c !== 'nonSales') throw new Error(JSON.stringify({a, b}));
    await t.eval(async ids => incSetDeptModel(ids.sales, 'sales'), ids);
    return 'Sales, then Non-sales when the department was switched';
  });

  await t.step('in two departments, one of them Sales: Sales; in no department, the account and role rules still apply', async () => {
    const r = await t.eval(async ids => {
      const p = DB.team.find(x => x.id === ids.p);
      p.departments = [ids.lead, ids.sales]; const both = incCategoryOf(p);
      p.departments = []; p.incentiveCategory = 'nonSales'; const none = incCategoryOf(p);
      delete p.incentiveCategory; const role = incCategoryOf(p);
      p.departments = [ids.sales]; p.incentiveCategory = 'sales';
      return {both, none, role};
    }, ids);
    if(r.both !== 'sales' || r.none !== 'nonSales' || r.role !== 'sales') throw new Error(JSON.stringify(r));
    return JSON.stringify(r);
  });

  await t.step('Setup › HR › Incentive lists each department with its method', async () => {
    const r = await t.eval(async ids => {
      const html = renderSettingsIncentiveGrid();
      const box = document.createElement('div'); box.innerHTML = html;
      const sel = box.querySelector('#incDeptModels select[data-dept="' + ids.lead + '"]');
      return sel ? sel.value : null;
    }, ids);
    if(r !== 'nonSales') throw new Error('department picker: ' + r);
    return 'ZZ Leadership: Non-sales';
  });

  await t.step('Users & Access has no Incentive column any more; Two-Factor sits under its own header', async () => {
    const r = await t.eval(async ids => {
      const holder = document.createElement('div'); holder.innerHTML = renderSettingsUserManagement();
      const table = [...holder.querySelectorAll('table')].find(tb => /Two-Factor/i.test(tb.querySelector('thead') ? tb.querySelector('thead').innerText : ''));
      if(!table) return {err: 'no table'};
      const heads = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim().toLowerCase());
      const row = [...table.querySelectorAll('tbody tr')].find(tr => /ZZ Shubh Dept/.test(tr.textContent));
      if(!row) return {err: 'no row', heads};
      const tfa = row.children[heads.findIndex(h => /two-factor/.test(h))];
      return {heads, cells: row.children.length, picker: !!row.querySelector('.inc-method-pick'), tfa: tfa && tfa.textContent.replace(/\s+/g, ' ').trim()};
    }, ids);
    if(r.err) throw new Error(JSON.stringify(r));
    if(r.heads.some(h => /^incentive/.test(h)) || r.picker || r.cells !== r.heads.length) throw new Error(JSON.stringify(r));
    if(/sales/i.test(r.tfa || '')) throw new Error('the Two-Factor cell holds the method: ' + JSON.stringify(r));
    return r.heads.length + ' columns, no Incentive · Two-Factor: ' + r.tfa;
  });
});
