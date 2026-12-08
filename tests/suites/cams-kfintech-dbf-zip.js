/* CAMS & KFINTECH — .dbf, .txt AND .zip, LOCKED OR NOT (05-12-2026).

   The registrars send mailbacks as dBASE (.dbf) tables, pipe-delimited
   text, and zips of them, often locked with a password. Dropped on Setup ›
   Platform Import Mapping, each is opened and read like an Excel file:
     - CAMS WBR49 SIPs as a .dbf (dates YYYYMMDD) → SIPs, a ceased one not live,
     - KFintech AUM as pipe-delimited .txt inside a plain .zip → holdings,
     - CAMS AUM as a .dbf inside a ZipCrypto-locked .zip → refused without
       the password, refused with a wrong one, read with the right one.
   Synthetic files (tests/fixtures/rta). */
const fs = require('fs');
const path = require('path');
const {suite} = require('../lib/harness');
const DIR = path.join(__dirname, '..', 'fixtures', 'rta');
const file = n => ({name: n, mimeType: 'application/octet-stream', buffer: fs.readFileSync(path.join(DIR, n))});

suite(async t => {
  await t.home();
  const drop = async (names, password) => {
    await t.eval(async pw => { window._impMapSection = 'upload'; navigate('settings', 'importmaps'); await new Promise(z => setTimeout(z, 250));
      MA.createClients = true; MA.result = null; document.getElementById('maPdfPassword').value = pw || ''; }, password || '');
    await t.page.setInputFiles('#maRtaFiles', names.map(file));
    await t.page.waitForFunction(() => MA.result && MA.result.rta && !MA.busy, null, {timeout: 60000});
    return t.eval(() => { const r = MA.result.results.map(x => ({f: x.job.file.name, plat: x.job.platform.name, kind: x.job.kind, ok: !!x.ok, rows: x.created ? x.created.rowsCount : 0, err: x.error || ''})); closeModal(); maInvalidate(); return r; });
  };

  await t.step('the drop zone takes .dbf, .txt and .zip', async () => {
    const r = await t.eval(async () => { window._impMapSection = 'upload'; navigate('settings', 'importmaps'); await new Promise(z => setTimeout(z, 250));
      return document.getElementById('maRtaFiles').getAttribute('accept'); });
    if(!/\.dbf/.test(r) || !/\.zip/.test(r) || !/\.txt/.test(r)) throw new Error(r);
    return r;
  });

  await t.step('a locked .zip without its password, and with a wrong one, is refused and says why', async () => {
    const a = await drop(['CAMS_AUM_locked.zip']), b = await drop(['CAMS_AUM_locked.zip'], 'wrong-one');
    if(a.length !== 1 || a[0].ok || !/locked with a password/.test(a[0].err)) throw new Error('no password ' + JSON.stringify(a));
    if(b.length !== 1 || b[0].ok || !/password .* incorrect/.test(b[0].err)) throw new Error('wrong password ' + JSON.stringify(b));
    return a[0].err + ' / ' + b[0].err;
  });

  await t.step('.dbf SIPs, a .txt in a .zip and a .dbf in a locked .zip go in together', async () => {
    const r = await drop(['CAMS_WBR49_SIP.dbf', 'KFIN_AUM_mailback.zip', 'CAMS_AUM_locked.zip'], 'secret123');
    const st = await t.eval(() => { const s = maState();
      return {h: s.holdings.filter(x => /^(CAMS|KFintech)$/.test(x.platform)).map(x => x.platform + '|' + x.client_name + '|' + x.quantity + '|' + x.current_value + '|' + x.as_of),
        s: s.sips.filter(x => x.platform === 'CAMS').map(x => x.client_name + '|' + x.sip_amount + '|' + x.start_date + '|' + x.live)}; });
    const bad = [];
    const got = f => r.find(x => x.f === f);
    const sip = got('CAMS_WBR49_SIP.dbf'), kf = got('kfin_aum.txt'), cam = got('cams_aum.dbf');
    if(!sip || !sip.ok || sip.plat !== 'CAMS' || sip.kind !== 'sip' || sip.rows !== 2) bad.push('dbf SIP ' + JSON.stringify(sip));
    if(!kf || !kf.ok || kf.plat !== 'KFintech' || kf.kind !== 'aum' || kf.rows !== 1) bad.push('zip txt ' + JSON.stringify(kf));
    if(!cam || !cam.ok || cam.plat !== 'CAMS' || cam.kind !== 'aum' || cam.rows !== 2) bad.push('locked dbf ' + JSON.stringify(cam));
    ['CAMS|M V GOPINATH|1200.5|250000|2026-11-30', 'CAMS|R RAJAVASANTHAKUMARI|500|80000|2026-11-30', 'KFintech|SHIV KUMAR|1000|95500|2026-11-30']
      .forEach(w => { if(!st.h.includes(w)) bad.push('holding ' + w + ' not in ' + st.h.join(' ; ')); });
    if(!st.s.includes('M V GOPINATH|5000|2025-01-05|true') || !st.s.includes('K KAVITHA|3000|2024-01-10|false')) bad.push('sips ' + st.s.join(' ; '));
    if(bad.length) throw new Error(bad.join(' | '));
    return '2 SIPs from the .dbf, 1 KFintech holding from the zipped .txt, 2 CAMS holdings from the locked zip';
  });

  await t.step('a .dbf goes through Bulk Import’s reader too', async () => {
    const r = await t.eval(async b64 => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const w = await workbookSheets(new File([bin], 'x.dbf')); return w.kind + '|' + w.sheets[0].rows.length + '|' + w.sheets[0].rows[0].slice(0, 3).join(',') + '|' + w.sheets[0].rows[1][7]; },
      fs.readFileSync(path.join(DIR, 'CAMS_WBR49_SIP.dbf')).toString('base64'));
    if(r !== 'dbf|3|AMC_CODE,FOLIO_NO,PRODCODE|2025-01-05') throw new Error(r);
    return r;
  });

  await t.step('nothing went wrong on the page', async () => { if(t.errors.length) throw new Error(t.errors.join(' | ')); return 'ok'; });
});
