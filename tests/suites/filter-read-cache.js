/* WHAT A PERSON IS SENT OF A STORE IS WORKED OUT ONCE PER VERSION (15-12-2026).

   A non-admin's read of a store (clients, tasks…) used to parse the whole
   stored text and filter it again on every read — the largest single cost
   on the live server. access.filterRead now keeps the parse once per
   version and the answer per person per version. This checks it is worked
   out once, and that the kept answer never reaches the wrong person, nor
   outlives a change to the store, to the team (scope, reporting line) or to
   what the answer depends on. Runs without the browser. */
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const access = require(path.join(ROOT, 'access'));

const fails = [];
const step = (name, fn) => {
  try { const n = fn(); console.log('ok    ' + name + (n ? '  — ' + n : '')); }
  catch(e){ fails.push(name + ' — ' + e.message); console.log('FAIL  ' + name + ' — ' + e.message); }
};

const store = {};
const put = (k, v) => { store[k] = JSON.stringify(v); };
const team = [
  {id: 'ZZ-M1', email: 'zz1@perf.test', name: 'ZZ One',   role: 'RM', scope: 'own',  branch: 'ZZ North'},
  {id: 'ZZ-M2', email: 'zz2@perf.test', name: 'ZZ Two',   role: 'RM', scope: 'own',  branch: 'ZZ North'},
  {id: 'ZZ-M3', email: 'zz3@perf.test', name: 'ZZ Three', role: 'RM', scope: 'team', branch: 'ZZ South'},
];
put('team', team);
put('settings', {}); put('config', {});
put('leads', []);
const clients = [];
for(let i = 0; i < 300; i++) clients.push({id: 'ZZ-C' + i, name: 'ZZ Client ' + i, rmName: ['ZZ-M1', 'ZZ-M2', 'ZZ-M3'][i % 3], branch: i % 3 === 2 ? 'ZZ South' : 'ZZ North'});
put('clients', clients);

const A = access.make({storeText: (k) => store[k]});
const u1 = {email: 'zz1@perf.test', role: 'user'}, u2 = {email: 'zz2@perf.test', role: 'user'}, u3 = {email: 'zz3@perf.test', role: 'user'};
const ids = (text) => JSON.parse(text).map((c) => c.id);

/* count the whole-store parses filterRead makes */
let parses = 0;
const realParse = JSON.parse;
JSON.parse = function(t){ if(typeof t === 'string' && t.length > 10000 && t.indexOf('"ZZ-C0"') >= 0) parses++; return realParse.apply(this, arguments); };

step('ten reads of an unchanged store by one person parse it at most once', () => {
  parses = 0;
  let out;
  for(let i = 0; i < 10; i++) out = A.filterRead(u1, 'clients', store.clients);
  if(parses > 1) throw new Error('parsed ' + parses + ' times for 10 reads');
  const got = ids(out);
  if(got.length !== 100 || got.some((id) => Number(id.slice(4)) % 3 !== 0)) throw new Error('wrong rows: ' + got.length);
  return parses + ' parse, 100 own clients';
});

step('two people with the same scope each get their own rows', () => {
  const a = ids(A.filterRead(u1, 'clients', store.clients)), b = ids(A.filterRead(u2, 'clients', store.clients));
  if(a.some((id) => b.indexOf(id) >= 0)) throw new Error('ZZ One and ZZ Two were sent the same clients');
  if(b.length !== 100 || b.some((id) => Number(id.slice(4)) % 3 !== 1)) throw new Error('ZZ Two got the wrong rows');
  return '100 and 100, none shared';
});

step('a changed store is read afresh, not answered from what was kept', () => {
  clients[1] = Object.assign({}, clients[1], {rmName: 'ZZ-M1'});    // moved from ZZ Two to ZZ One
  put('clients', clients);
  const a = ids(A.filterRead(u1, 'clients', store.clients)), b = ids(A.filterRead(u2, 'clients', store.clients));
  if(a.indexOf('ZZ-C1') < 0) throw new Error('ZZ One does not see the client moved to them');
  if(b.indexOf('ZZ-C1') >= 0) throw new Error('ZZ Two still sees the client moved away from them');
  return 'the move shows for both';
});

step('a change of reporting line reaches the team scope at once', () => {
  const before = ids(A.filterRead(u3, 'clients', store.clients));
  if(before.indexOf('ZZ-C0') >= 0) throw new Error('ZZ Three saw ZZ One\'s client before the change');
  team[0] = Object.assign({}, team[0], {parentUserId: 'ZZ-M3'});    // ZZ One now reports to ZZ Three
  put('team', team);
  const after = ids(A.filterRead(u3, 'clients', store.clients));
  if(after.indexOf('ZZ-C0') < 0) throw new Error('ZZ Three does not see their new report\'s client');
  return before.length + ' → ' + after.length + ' clients';
});

step('a narrowed scope takes effect at once', () => {
  team[2] = Object.assign({}, team[2], {scope: 'own'});
  put('team', team);
  const got = ids(A.filterRead(u3, 'clients', store.clients));
  if(got.indexOf('ZZ-C0') >= 0) throw new Error('ZZ Three still sees ZZ One\'s client after losing team scope');
  return got.length + ' own clients';
});

step('a text that is not the stored one (a tail) is filtered as it is, not answered from the cache', () => {
  const part = JSON.stringify(clients.slice(0, 6));
  const got = ids(A.filterRead(u2, 'clients', part));
  if(got.join(',') !== 'ZZ-C4') throw new Error('got ' + got.join(','));
  return 'ZZ-C4 only';
});

JSON.parse = realParse;
if(fails.length){ console.log('\n' + fails.length + ' PROBLEM(S):\n' + fails.join('\n')); process.exitCode = 1; }
else console.log('\nALL CLEAN');
