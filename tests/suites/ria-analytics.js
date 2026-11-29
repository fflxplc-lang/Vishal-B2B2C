/* RIA AI — DATA ANALYSIS (public/ria.js, ria-bridge.js, ria/).

   · An administrator asks about BOSS data in plain words and gets the
     answer computed from the records — partner names resolved through the
     client, never a mobile number or PAN in what comes back;
   · uploads (CSV here) are read, cleaned, typed and kept with versions;
     a second upload of the same name is version 2 and is compared with
     version 1; forecasts are trained, kept and downloadable as reports;
   · somebody without “Use the RIA AI Assistant” is refused; with it, an RM
     on Own scope analyses only their own records, and only from modules
     their role may view;
   · only an administrator approves external sources or reads the log;
   · one chat behind the RIA AI button, no tabs: a data question typed in
     the chat is answered with its chart (and table view) in the
     conversation; a file attached with 📎 is read and then asked about;
     the ⋯ menu opens past analyses and files, and comes back to the chat. */
const http = require('http');
const {suite, PORT} = require('../lib/harness');

function req(method, path, opts){
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const headers = Object.assign({Host: 'localhost:' + PORT}, opts.headers || {});
    let body = null;
    if(opts.json !== undefined){ body = JSON.stringify(opts.json); headers['Content-Type'] = 'application/json'; }
    if(opts.form){ body = new URLSearchParams(opts.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    if(opts.raw !== undefined){ body = opts.raw; }
    if(opts.cookie) headers.Cookie = opts.cookie;
    if(body !== null) headers['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({host: '127.0.0.1', port: PORT, method, path, headers, timeout: 120000}, res => {
      let data = ''; res.on('data', d => data += d);
      res.on('end', () => {
        const set = [].concat(res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('finowise_session='));
        let json = null; try { json = JSON.parse(data); } catch(e) {}
        resolve({status: res.statusCode, json, text: data, headers: res.headers, cookie: set || opts.cookie || ''});
      });
    });
    r.on('error', reject);
    if(body !== null) r.write(body);
    r.end();
  });
}
const day = (i) => new Date(Date.UTC(2025, 0, 1) + i * 4 * 864e5).toISOString().slice(0, 10);

suite(async t => {
  const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
  const put = async (key, value) => {
    const r = await req('PUT', '/api/storage/' + key, {cookie: admin, json: {value: JSON.stringify(value)}});
    if(r.status !== 200) throw new Error(key + ' ' + r.status + ' ' + r.text);
  };
  const ask = (question, who, extra) => req('POST', '/api/ria/analyze', {cookie: who || admin, json: Object.assign({question}, extra || {})});
  const ids = {};

  await t.step('BOSS data: partners ranked by business, partner resolved through the client, no personal data', async () => {
    const team = JSON.parse((await req('GET', '/api/storage/team', {cookie: admin})).json?.value || '[]');
    team.push({id: 'ZRM', name: 'ZZ Riya RM', email: 'zrm@zz.test', role: 'Relationship Manager', scope: 'own', status: 'Active', perms: {}},
              {id: 'ZRM2', name: 'ZZ Other RM', email: 'zrm2@zz.test', role: 'Relationship Manager', scope: 'own', status: 'Active', perms: {}});
    await put('team', team);
    await put('pjOnboarding', [{id: 'ZPOB1', firstName: 'Alpha', lastName: 'Wealth', partnerCode: 'P001', mobile: '9000000001', createdAt: day(0)},
                               {id: 'ZPOB2', firstName: 'Beta', lastName: 'Advisors', partnerCode: 'P002', mobile: '9000000002', createdAt: day(0)}]);
    await put('clients', [
      {id: 'ZC1', cmsName: 'ZZ Client One', partnerPobId: 'ZPOB1', mobile: '9876543210', pan: 'ABCDE1234F', email: 'one@zz.test', rmName: 'ZRM', createdAt: day(0)},
      {id: 'ZC2', cmsName: 'ZZ Client Two', partnerPobId: 'ZPOB2', mobile: '9876543211', pan: 'ABCDE1234G', email: 'two@zz.test', rmName: 'ZRM2', createdAt: day(0)}]);
    const rows = [];
    for(let i = 0; i < 120; i++){
      const mine = i % 3 !== 0;                     // two in three are the first RM's, through the first partner's client
      rows.push({id: 'ZBE' + i, clientId: mine ? 'ZC1' : 'ZC2', createdBy: mine ? 'ZRM' : 'ZRM2', amount: String(10000 + i * 500),
        executionDate: day(i), loggedDate: day(i), productCategory: ['Equity', 'Debt', 'Hybrid'][i % 3], status: 'Executed', remarks: 'ok'});
    }
    await put('businessEntries', rows);
    await put('clientFeedback', [
      {id: 'ZF1', clientId: 'ZC1', rating: 5, comment: 'Excellent service and great returns, very happy', at: day(1), by: 'ZRM'},
      {id: 'ZF2', clientId: 'ZC1', rating: 2, comment: 'Redemption delayed for two weeks, still waiting', at: day(5), by: 'ZRM'},
      {id: 'ZF3', clientId: 'ZC2', rating: 1, comment: 'Hidden charges, bekar experience', at: day(9), by: 'ZRM2'},
      {id: 'ZF4', clientId: 'ZC2', rating: 4, comment: 'bahut accha advisor, thank you', at: day(12), by: 'ZRM2'}]);
    const st = await req('GET', '/api/ria/status', {cookie: admin});
    if(!st.json || !st.json.allowed || st.json.state !== 'ready') throw new Error('engine not ready: ' + st.text);
    const r = await ask('Which partners generated the highest business?');
    if(r.status !== 200) throw new Error(r.status + ' ' + r.text);
    const j = r.json;
    if(!j.resolved || j.resolved.dim !== 'Partner') throw new Error('grouped by ' + JSON.stringify(j.resolved));
    if(!/^Alpha Wealth leads/.test(j.answer)) throw new Error('answer: ' + j.answer);
    if(j.sources[0].kind !== 'internal' || j.sources[0].rows !== 120) throw new Error('sources ' + JSON.stringify(j.sources));
    if(/9876543210|ABCDE1234F|one@zz\.test|9000000001/.test(r.text)) throw new Error('personal data reached the result');
    const expected = rows.filter((x, i) => i % 3 !== 0).reduce((n, x) => n + Number(x.amount), 0);
    const share = (expected / rows.reduce((n, x) => n + Number(x.amount), 0) * 100).toFixed(1) + '%';
    if(j.answer.indexOf(share) < 0) throw new Error('share ' + share + ' not in: ' + j.answer);
    ids.run = j.id;
    return j.answer;
  });

  await t.step('trend, sentiment and a plain “cannot” when the data cannot answer', async () => {
    const tr = (await ask('How has business changed month by month?')).json;
    if(!tr.blocks.some(b => b.type === 'chart' && b.chart.kind === 'line')) throw new Error('no trend chart');
    const se = (await ask('Analyse client sentiment from feedback')).json;
    if(se.table !== 'Client feedback' || !/4 text/.test(se.answer)) throw new Error('sentiment: ' + se.table + ' / ' + se.answer);
    const ex = (await ask('Compare our business with external market data')).json;
    if(!ex.insufficient.some(x => /No external data source/.test(x))) throw new Error('external: ' + ex.answer);
    return se.answer.slice(0, 80) + '…';
  });

  await t.step('uploads: read, typed, versioned, compared; forecast kept as a model; reports download', async () => {
    let csv = 'Sales register\nDate,Branch,Amount,Notes\n';
    for(let i = 0; i < 300; i++){
      const d = new Date(Date.UTC(2023, 0, 1) + i * 2.4 * 864e5);
      csv += `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()},${['Varanasi', 'Lucknow', 'Patna'][i % 3]},"₹${(20000 + i * 150 + (i % 7) * 900).toLocaleString('en-IN')}",note ${i % 5}\n`;
    }
    const up = await req('POST', '/api/ria/datasets', {cookie: admin, raw: csv, headers: {'Content-Type': 'application/octet-stream', 'X-RIA-Filename': 'branch-sales.csv', 'X-RIA-Mime': 'text/csv'}});
    if(up.status !== 200) throw new Error('upload ' + up.status + ' ' + up.text);
    const types = up.json.tables[0].types;
    if(types.Date !== 'date' || types.Amount !== 'money' || types.Branch !== 'category') throw new Error('types ' + JSON.stringify(types));
    ids.ds = up.json.dataset.id;
    const f = (await ask('Forecast amount for the next 3 months', admin, {datasets: [ids.ds]})).json;
    if(!f.intents.includes('forecast') || !f.blocks.some(b => b.type === 'table' && b.title === 'Forecast')) throw new Error('forecast: ' + f.answer);
    const models = (await req('GET', '/api/ria/models', {cookie: admin})).json.models;
    if(!models.length) throw new Error('no model kept');
    const csv2 = csv.replace(/Patna/g, 'Gaya');
    const v2 = await req('POST', '/api/ria/datasets', {cookie: admin, raw: csv2, headers: {'Content-Type': 'application/octet-stream', 'X-RIA-Filename': 'branch-sales.csv'}});
    if(v2.json.dataset.id !== ids.ds || v2.json.dataset.latest !== 2 || !v2.json.changes) throw new Error('version 2: ' + v2.text.slice(0, 300));
    const rep = await req('GET', '/api/ria/runs/' + f.id + '/report.html', {cookie: admin});
    if(rep.status !== 200 || !/attachment/.test(rep.headers['content-disposition'] || '') || !/<svg/.test(rep.text)) throw new Error('report ' + rep.status);
    const tab = await req('GET', '/api/ria/runs/' + f.id + '/tables.csv', {cookie: admin});
    if(tab.status !== 200 || !/Likely low/.test(tab.text)) throw new Error('csv ' + tab.status);
    return `types read, v2 compared, model ${models[0].method}, report + CSV`;
  });

  await t.step('access: no flag → refused; with it, an RM on Own scope reads only their own records and modules', async () => {
    // The suite's own tab would save back the team list it loaded; park it while access is changed through the API.
    await t.page.goto('about:blank');
    const team = JSON.parse((await req('GET', '/api/storage/team', {cookie: admin})).json.value);
    const sign = async (id, email) => {
      const a = await req('POST', '/api/users/sync', {cookie: admin, json: {memberId: id, email}});
      if(!a.json || !a.json.ok) throw new Error('account for ' + id + ': ' + a.status + ' ' + a.text);
      const s = await req('POST', '/login', {form: {email, password: a.json.password}});
      return (await req('POST', '/api/account/password', {cookie: s.cookie, json: {current: a.json.password, password: 'Zz!ria-9' + id, confirm: 'Zz!ria-9' + id}})).cookie;
    };
    const rm = await sign('ZRM', 'zrm@zz.test');
    const refused = await ask('top partners by business', rm);
    if(refused.status !== 403) throw new Error('without the flag: ' + refused.status);
    const up = await req('POST', '/api/ria/datasets', {cookie: rm, raw: 'a,b\n1,2\n', headers: {'X-RIA-Filename': 'x.csv'}});
    if(up.status !== 403) throw new Error('upload without the flag: ' + up.status);
    const me = team.find(x => x.id === 'ZRM');
    me.adminFlags = {useAiAssistant: true};
    await put('team', team);
    const noModule = (await ask('top partners by business', rm)).json;
    if(!noModule.insufficient || !noModule.insufficient.length) throw new Error('read Business without the module: ' + noModule.answer);
    // A fresh copy: the server keeps the newer row over an edit made from a stale one.
    const team2 = JSON.parse((await req('GET', '/api/storage/team', {cookie: admin})).json.value);
    team2.find(x => x.id === 'ZRM').perms = {Business: {view: true}, CMS: {view: true}};
    await put('team', team2);
    const ownRes = await ask('top partners by business', rm), own = ownRes.json || {};
    if(!own.sources || !own.sources.length){
      const st = await req('GET', '/api/ria/status', {cookie: rm});
      const tm = JSON.parse((await req('GET', '/api/storage/team', {cookie: admin})).json.value).find(x => x.id === 'ZRM');
      throw new Error('RM analysis: ' + ownRes.status + ' ' + ownRes.text.slice(0, 120) + ' | status ' + st.text.slice(0, 300) + ' | member ' + JSON.stringify({perms: tm.perms, flags: tm.adminFlags}));
    }
    if(own.sources[0].rows !== 80) throw new Error('RM read ' + own.sources[0].rows + ' rows, expected their own 80');
    if(/Beta Advisors/.test(JSON.stringify(own.blocks))) throw new Error('another RM’s partner appears');
    const theirs = await req('GET', '/api/ria/datasets/' + ids.ds, {cookie: rm});
    if(theirs.status !== 403) throw new Error('RM opened the admin’s dataset: ' + theirs.status);
    const run = await req('GET', '/api/ria/runs/' + ids.run, {cookie: rm});
    if(run.status !== 403) throw new Error('RM opened the admin’s analysis: ' + run.status);
    const src = await req('POST', '/api/ria/sources', {cookie: rm, json: {name: 'x', url: 'https://example.com/x.csv'}});
    if(src.status !== 403) throw new Error('RM approved a source: ' + src.status);
    const log = await req('GET', '/api/ria/audit', {cookie: rm});
    if(log.status !== 403) throw new Error('RM read the log: ' + log.status);
    ids.rm = rm;
    return 'refused without the flag; 80 of 120 rows with it; no other dataset, run, source or log';
  });

  await t.step('sources are admin-approved, HTTPS only; the log records who did what without the data', async () => {
    const bad = await req('POST', '/api/ria/sources', {cookie: admin, json: {name: 'Plain', url: 'http://example.com/x.csv'}});
    if(bad.status !== 422 || !/https/.test(bad.json.error)) throw new Error('http source: ' + bad.status + ' ' + bad.text);
    const internalHost = await req('POST', '/api/ria/sources', {cookie: admin, json: {name: 'Local', url: 'https://127.0.0.1/x.csv'}});
    if(internalHost.status !== 422) throw new Error('internal address accepted: ' + internalHost.status);
    const rows = (await req('GET', '/api/ria/audit', {cookie: admin})).json.rows;
    const acts = new Set(rows.map(r => r.action));
    ['analyze', 'upload', 'download'].forEach(a => { if(!acts.has(a)) throw new Error('no ' + a + ' in the log'); });
    const rmRow = rows.find(r => r.action === 'analyze' && r.name === 'ZZ Riya RM' && r.internal && r.internal.businessEntries === 80);
    if(!rmRow) throw new Error('the RM’s analysis is not logged with its row count');
    if(/9876543210|ABCDE1234F/.test(JSON.stringify(rows))) throw new Error('personal data in the log');
    return rows.length + ' entries';
  });

  await t.step('one chat: a data question answered with a chart in the conversation, a file by 📎, the ⋯ menu and back', async () => {
    await t.home();
    const separate = await t.eval(() => NAV_GROUPS.some(g => (g.items || []).includes('ria')));
    if(separate) throw new Error('RIA analysis has a page of its own in the sidebar');
    await t.eval(() => aiTogglePanel());
    await t.page.waitForSelector('.ai-panel #aiInput:not([disabled])');
    if(await t.page.$('.ai-tabs')) throw new Error('the panel still has tabs');
    // A data question, typed in the chat.
    await t.page.fill('#aiInput', 'Show business performance for the last 24 months by product');
    await t.page.keyboard.press('Enter');
    await t.page.waitForSelector('.ai-turns .ria-turn .ria-answer-a', {timeout: 60000});
    const shown = await t.eval(() => ({answer: document.querySelector('.ria-turn .ria-answer-a').textContent, charts: document.querySelectorAll('.ria-turn .ria-chart svg').length,
      sources: (document.querySelector('.ria-turn .ria-sources') || {}).textContent || '', wide: document.querySelector('.ai-panel').classList.contains('wide'),
      asked: [...document.querySelectorAll('.ai-me .ai-bubble')].map(b => b.textContent)}));
    if(!shown.charts) throw new Error('no chart drawn: ' + shown.answer);
    if(!/BOSS data/.test(shown.sources)) throw new Error('data used not shown');
    if(!shown.wide) throw new Error('the panel did not widen for the chart');
    if(!shown.asked.includes('Show business performance for the last 24 months by product')) throw new Error('the question is not in the conversation');
    await t.page.click('.ria-turn .ria-chart .ria-chart-head button');
    if(!(await t.eval(() => !!document.querySelector('.ria-turn .ria-chart-body table')))) throw new Error('table view did not open');
    // A file, attached in the chat, then asked about.
    const fs = require('fs'), os = require('os'), path = require('path');
    const f = path.join(os.tmpdir(), 'ria-chat-' + PORT + '.csv');
    fs.writeFileSync(f, 'Month,Region,Sales\n' + Array.from({length: 24}, (_, i) => `${String(i % 12 + 1).padStart(2, '0')}/01/${2024 + Math.floor(i / 12)},${['North', 'South'][i % 2]},${1000 + i * 37}`).join('\n'));
    await t.page.setInputFiles('.ai-attach input[type=file]', f);
    await t.page.waitForSelector('.ria-turn .ria-ingest', {timeout: 30000});
    const chip = await t.eval(() => (document.getElementById('riaAttached') || {}).textContent || '');
    if(!/ria-chat/.test(chip)) throw new Error('the file is not attached: ' + chip);
    await t.page.click('.ria-turn .ria-ingest .ria-chip');
    await t.page.waitForFunction(() => document.querySelectorAll('.ai-turns .ria-turn .ria-answer-a').length >= 2, null, {timeout: 60000});
    const used = await t.eval(() => { const s = document.querySelectorAll('.ria-turn .ria-sources'); return s[s.length - 1].textContent; });
    if(!/Uploaded file/.test(used)) throw new Error('the follow-up did not use the file: ' + used);
    // The ⋯ menu: past analyses and files, each with a way back.
    await t.page.click('.ai-menu summary');
    await t.page.click('.ai-menu-list button:has-text("Past analyses")');
    await t.page.waitForFunction(() => document.querySelectorAll('.ria-body tbody tr').length >= 3, null, {timeout: 15000});
    await t.page.click('.ria-viewhead button');
    await t.page.waitForSelector('#aiInput');
    await t.page.click('.ai-menu summary');
    await t.page.click('.ai-menu-list button:has-text("My files")');
    await t.page.waitForFunction(() => /branch-sales/.test(document.querySelector('.ria-body').textContent), null, {timeout: 15000});
    await t.page.click('.ria-viewhead button');
    const back = await t.eval(() => document.querySelectorAll('.ai-turns .ria-turn').length);
    if(back < 3) throw new Error('the conversation was lost: ' + back + ' cards');
    try { fs.unlinkSync(f); } catch(e) {}
    return shown.charts + ' chart(s) in the chat; file attached and analysed; menu and back';
  });
});
