/* THE RIA AI TEST BOOK LOADS, AND RIA AI READS IT AS THE TEST PLAN SAYS.

   scripts/ria-test-data.js is what a person runs against a test instance
   before following docs/RIA-AI-TEST-PLAN.md. This loads it the same way (the
   script's own sign-in and row patches), then checks the figures the plan
   quotes: the book total, each RM's share of it, the Kapoor family analysis,
   the Iyer suitability flags, an RM refused another RM's client, and that
   --remove takes every QA- record out again and leaves the rest alone. */
const http = require('http');
const path = require('path');
const fs = require('fs');
const {spawn} = require('child_process');
const {suite, PORT, BASE} = require('../lib/harness');

const ROOT = path.join(__dirname, '..', '..');
const PY = process.env.CRM_RIA_PYTHON || (fs.existsSync(path.join(ROOT, 'ria/.venv/bin/python')) ? path.join(ROOT, 'ria/.venv/bin/python') : 'python3');
const pack = require(path.join(ROOT, 'scripts', 'ria-test-data.js'));

function req(method, p, opts){
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const headers = Object.assign({Host: 'localhost:' + PORT}, opts.headers || {});
    let body = null;
    if(opts.json !== undefined){ body = JSON.stringify(opts.json); headers['Content-Type'] = 'application/json'; }
    if(opts.form){ body = new URLSearchParams(opts.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    if(opts.cookie) headers.Cookie = opts.cookie;
    if(body !== null) headers['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({host: '127.0.0.1', port: PORT, method, path: p, headers, timeout: 180000}, res => {
      let data = ''; res.on('data', d => data += d);
      res.on('end', () => {
        const set = [].concat(res.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith('finowise_session='));
        let json = null; try { json = JSON.parse(data); } catch(e) {}
        resolve({status: res.statusCode, json, text: data, cookie: set || opts.cookie || ''});
      });
    });
    r.on('error', reject);
    if(body !== null) r.write(body);
    r.end();
  });
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1;
const L = n => Math.round(n).toLocaleString('en-IN');

suite(async t => {
  const mock = spawn(PY, ['-m', 'ria.tests.mock_market', String(PORT + 311), String(PORT + 317), String(PORT + 318)], {cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit']});
  await new Promise((resolve, reject) => {
    let buf = '';
    mock.stdout.on('data', d => { buf += d; if(/"mock": "ready"/.test(buf)) resolve(); });
    mock.on('exit', c => reject(new Error('mock feed exited ' + c)));
    setTimeout(() => reject(new Error('mock feed did not start')), 30000);
  });
  try {
    await t.page.goto('about:blank');           // the suite's own tab would save back the lists it loaded
    const ds = pack.buildDataset(new Date());
    const exp = pack.expectedFigures(ds);
    const admin = (await req('POST', '/login', {form: {email: 'test@finowise.test', password: 'testpassword1'}})).cookie;
    const advise = (question, who, extra) => req('POST', '/api/ria/advise', {cookie: who || admin, json: Object.assign({question}, extra || {})});
    const get = async key => JSON.parse((await req('GET', '/api/storage/' + key, {cookie: admin})).json?.value || '[]');
    let conn, before = '';

    await t.step('a record that is not test data is on the instance before loading', async () => {
      const r = await req('PUT', '/api/storage/clients', {cookie: admin, json: {value: JSON.stringify([{id: 'CMS-REAL1', cmsName: 'ZZ Someone Real', rmName: 'nobody'}])}});
      if(r.status !== 200) throw new Error('HTTP ' + r.status + ' ' + r.text);
      return 'one non-QA client present';
    });

    await t.step('the script signs in and loads the book through row patches', async () => {
      conn = await pack.connect(BASE, 'test@finowise.test', 'testpassword1');
      const out = await pack.seed(conn, ds);
      const bad = pack.STORES.filter(k => out[k].added !== ds.stores[k].length);
      if(bad.length) throw new Error('not all added: ' + JSON.stringify(out));
      const others = (await get('clients')).filter(c => !c.id.startsWith('QA-')).map(c => c.id).sort().join(',');
      if(others.indexOf('CMS-REAL1') < 0) throw new Error('loading the book removed the existing client');
      before = others;
      const again = await pack.seed(conn, ds);       // running it twice updates, never duplicates
      const qa = (await get('clients')).filter(c => c.id.startsWith('QA-')).length;
      if(pack.STORES.some(k => again[k].added) || qa !== ds.stores.clients.length) throw new Error('second run duplicated: ' + qa + ' QA clients');
      return pack.STORES.map(k => k + ' ' + ds.stores[k].length).join(', ') + '; a second run only updates';
    });

    await t.step('the book total and each RM\'s share are the figures the plan quotes', async () => {
      const r = await req('GET', '/api/ai/aum', {cookie: admin});
      if(r.status !== 200 || !r.json.ok) throw new Error('HTTP ' + r.status + ' ' + r.text.slice(0, 300));
      if(!near(r.json.total, exp.total)) throw new Error('book ' + r.json.total + ' vs expected ' + exp.total);
      return 'Live AUM ₹' + L(r.json.total) + ' = expected; RM1 ₹' + L(exp.rm1.aum) + ', RM2 ₹' + L(exp.rm2.aum);
    });

    const ids = {};
    await t.step('sign-ins for the three test team members; each RM\'s AUM is only their own clients', async () => {
      for(const m of ['QA-RM1', 'QA-RM2', 'QA-APR']){
        const email = ds.stores.team.find(x => x.id === m).email;
        const a = await req('POST', '/api/users/sync', {cookie: admin, json: {memberId: m, email}});
        if(!a.json || !a.json.ok) throw new Error('account for ' + m + ': ' + a.status + ' ' + a.text);
        const s = await req('POST', '/login', {form: {email, password: a.json.password}});
        ids[m] = (await req('POST', '/api/account/password', {cookie: s.cookie, json: {current: a.json.password, password: 'Qa!pack-7-' + m, confirm: 'Qa!pack-7-' + m}})).cookie;
      }
      const r1 = (await req('GET', '/api/ai/aum', {cookie: ids['QA-RM1']})).json;
      const r2 = (await req('GET', '/api/ai/aum', {cookie: ids['QA-RM2']})).json;
      if(!r1 || !near(r1.total, exp.rm1.aum)) throw new Error('RM1 ' + JSON.stringify(r1 && {t: r1.total, s: r1.scope}) + ' vs ' + exp.rm1.aum);
      if(!r2 || !near(r2.total, exp.rm2.aum)) throw new Error('RM2 ' + JSON.stringify(r2 && {t: r2.total, s: r2.scope}) + ' vs ' + exp.rm2.aum);
      return 'QA Meera Rao ₹' + L(r1.total) + ', QA Arjun Sethi ₹' + L(r2.total);
    });

    await t.step('the Kapoor family: three members, Quant Multi Asset to switch, a health score', async () => {
      const r = await advise('Analyze the entire family investment portfolio', admin, {clientId: 'QA-C01'});
      if(r.status !== 200) throw new Error(r.status + ' ' + r.text.slice(0, 300));
      const j = r.json;
      if(!j.client || j.client.scope !== 'family' || j.client.members.length !== 3) throw new Error('family ' + JSON.stringify(j.client));
      const recs = (j.blocks.find(b => b.type === 'recs') || {}).items || [];
      const quant = recs.find(x => /^Quant Multi Asset/.test(x.product));
      if(!quant || quant.action !== 'SWITCH') throw new Error('Quant ' + JSON.stringify(quant && quant.action) + ' among ' + recs.map(x => x.product + ':' + x.action).join(' | '));
      if(/9000000101|QAKPR0101A|qa\.rohan@/.test(r.text)) throw new Error('personal data in the answer');
      const h = (await advise('What is the current financial health of this client?', admin, {clientId: 'QA-C01'})).json;
      if(!/score \d+\/100/.test(h.answer || '')) throw new Error('health: ' + (h.answer || '').slice(0, 200));
      return recs.length + ' recommendations (' + recs.map(x => x.action).join(', ') + '); health: ' + h.answer.match(/score \d+\/100/)[0];
    });

    await t.step('the Iyer family: the funds the firm does not recommend are flagged', async () => {
      const r = await advise('Analyze the entire family investment portfolio', admin, {clientId: 'QA-C04'});
      if(r.status !== 200) throw new Error(r.status + ' ' + r.text.slice(0, 300));
      const recs = (r.json.blocks.find(b => b.type === 'recs') || {}).items || [];
      const sw = recs.filter(x => x.action === 'SWITCH').map(x => x.product);
      const want = [/^UTI Low Duration/, /^Axis Short Term/];
      const missed = want.filter(rx => !sw.some(p => rx.test(p)));
      if(missed.length) throw new Error('not switched: ' + missed.join(', ') + ' — got ' + recs.map(x => x.product + ':' + x.action).join(' | '));
      return 'switch: ' + sw.join('; ');
    });

    await t.step('an RM is refused another RM\'s client; the approver sees both', async () => {
      const own = await advise('Analyze this portfolio', ids['QA-RM1'], {clientId: 'QA-C08'});
      if(own.status !== 200 || !own.json.client) throw new Error('own client ' + own.status + ' ' + own.text.slice(0, 200));
      const other = await advise('Analyze this portfolio', ids['QA-RM1'], {clientId: 'QA-C10'});
      if(other.status === 200 && other.json && other.json.client) throw new Error('QA Meera Rao was given QA Vikram Malhotra');
      const apr = await advise('Analyze this portfolio', ids['QA-APR'], {clientId: 'QA-C10'});
      if(apr.status !== 200 || !apr.json.client) throw new Error('approver ' + apr.status + ' ' + apr.text.slice(0, 200));
      return 'RM1 → own client ok, Malhotra refused (' + other.status + '); approver ok';
    });

    await t.step('--remove takes out every QA- record and nothing else', async () => {
      const out = await pack.remove(conn);
      for(const k of pack.STORES){
        const left = (await get(k)).filter(r => String(r.id).startsWith('QA-'));
        if(left.length) throw new Error(k + ': ' + left.length + ' QA- rows left');
      }
      const after = (await get('clients')).map(c => c.id).sort().join(',');
      if(after !== before) throw new Error('clients after removal: ' + after + ' (before loading: ' + before + ')');
      return Object.values(out).reduce((a, b) => a + b, 0) + ' records removed; the other clients stay';
    });

    await t.step('the upload files are written and the workbooks open', async () => {
      const dir = path.join(__dirname, '..', '.work', 'ria-pack-files-' + PORT);
      const files = pack.writeFiles(dir, ds);
      if(files.length !== 7) throw new Error(files.join(','));
      const zip = fs.readFileSync(path.join(dir, '01-clients-bulk-import.xlsx'));
      if(zip.slice(0, 2).toString() !== 'PK') throw new Error('not a workbook');
      return files.length + ' files';
    });
  } finally { mock.kill(); }
});
