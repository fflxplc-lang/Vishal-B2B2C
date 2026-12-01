/* MUTUAL FUNDS · MOTILAL OSWAL — "HOLDING — ALL ASSET" (25-11-2026).
   Motilal Oswal is a Mutual Funds platform too. Its Holding — All Asset report (one client: code /
   UCID / name, the report date, Asset Class · Invested Value · Current Value) comes in as the
   client's investor total per asset class; a later scheme-wise upload replaces that total by itself.
   The sub-broker's mobile is not put on the client. Synthetic clients only. */
const {suite} = require('../lib/harness');
suite(async t => {
  await t.home();
  await t.step('Mutual Funds · Motilal Oswal is on the upload matrix, also beside a saved platform list', async () => {
    const r = await t.eval(()=>{
      const a = !!maPlatforms().find(p=>p.id === 'mf-motilal-oswal');
      const was = DB.config.assetPlatforms;
      DB.config.assetPlatforms = [{id: 'mf-finowise', name: 'Finowise', product: 'MF'}, {id: 'other-zz-added', name: 'ZZ Added', product: 'Other'}];
      const ids = maPlatforms().map(p=>p.id);
      DB.config.assetPlatforms = was;
      return {a, b: ids.includes('mf-motilal-oswal') && ids.includes('other-zz-added') && ids[0] === 'mf-finowise', dup: ids.length !== new Set(ids).size};
    });
    if(!r.a || !r.b || r.dup) throw new Error(JSON.stringify(r));
    return 'shown, with the firm\'s own platforms kept first';
  });
  await t.step('the Client-Wise template is the All Asset report, and reads back', async () => {
    const r = await t.eval(async ()=>{
      const b = maClientTemplateBook(maPlatforms().find(p=>p.id === 'mf-motilal-oswal'), 'aum', {asOn: '2026-11-25'});
      const x = await maReadFile(new File([xlsxWrite(b.sheets)], b.file), 'aum', '', false);
      const h = x.rows[0] || {};
      return [b.layout, x.layout, x.rows.length, h.client_name, h.invested, h.current_value, h.level, h.as_of].join('|');
    });
    if(r !== 'mo_all_asset|mo_all_asset|1|Sample Client One|1139942.8|1334894.77|summary|2026-11-25') throw new Error(r);
    return r;
  });
  await t.step('uploaded for a client: one MF total at Invested → Current; the sub-broker\'s mobile stays off the client; schemes later replace the total', async () => {
    const r = await t.eval(async ()=>{
      const c = {id: 'CMS-ZZMF1', cmsName: 'ZZ MF ANITA', mobile: '9000000099', rmName: currentUser, createdAt: new Date().toISOString()}; initState('CMS', c); DB.clients.push(c); await save('clients');
      const rows = [[''], ['Holding--All Asset'], ['Client Equity Code/UCID/Name', 'ZZMF1/111/ZZ MF ANITA'], ['Partner Name', 'P1'], ['SB Name/Mobile No', '1 / P1 / SB/9811122233'],
        ['Report Generation Date', '2026-11-25'], [''], ['Asset Class', 'Invested Value', 'Current Value', 'Unrealised Gain/Loss', 'Unrealised Gain/Loss %', '% Of Portfolio'],
        ['MF', 100000, 125000, 25000, 25, ''], [''], ['Total', 100000, 125000, 25000, 25, '']];
      MA.picked = {'mf-motilal-oswal:aum': new File([xlsxWrite([{name: 'Data', rows}])], 'Holdings_AllAsset.xlsx')}; MA.result = null; MA.uploadType = 'platform'; MA.createClients = false;
      await maUploadAll(); closeModal(); maInvalidate();
      const held = () => maState().holdings.filter(h=>h._c.clientId === 'CMS-ZZMF1').map(h=>h.platform + '|' + h.product + '|' + h.security_name + '|' + h.invested + '|' + h.current_value);
      const first = held();
      const mobile = DB.clients.find(x=>x.id === 'CMS-ZZMF1').mobile;
      await maSaveManual('CMS-ZZMF1', 'Motilal Oswal', 'MF', 'aum', [{security_name: 'ZZ Flexi Cap Fund - Growth', invested: 60000, current_value: 80000}, {security_name: 'ZZ Liquid Fund', invested: 40000, current_value: 46000}], 'schemes');
      maInvalidate();
      return {first, mobile, after: held(), err: (MA.result.results.find(x=>!x.job.auto) || {}).error || ''};
    });
    if(r.err) throw new Error(r.err);
    if(r.first.join() !== 'Motilal Oswal|MF|All schemes (investor total)|100000|125000') throw new Error('first: ' + r.first.join(', '));
    if(r.mobile !== '9000000099') throw new Error('client mobile became ' + r.mobile);
    if(r.after.some(x=>/investor total/.test(x)) || r.after.length !== 2) throw new Error('after schemes: ' + r.after.join(', '));
    return r.first[0] + ' → then ' + r.after.length + ' schemes replace it';
  });
  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
