#!/usr/bin/env node
/* Fold the save journal into data.json, with the server STOPPED (15-12-2026).

   Since 15-12-2026 a save goes into data.json.journal.<n> beside data.json, and
   data.json is made whole again from time to time and on every clean stop. If the
   server was killed instead of stopped, the newest saves are only in the journal.
   Code from before the journal reads data.json alone, so before putting such code
   back, run this: it writes the journal's saves into data.json, exactly as the
   server would at its next start, and keeps the journals it used (renamed
   .folded-<time>) and a copy of the data.json it started from (.before-fold-<time>).

     node scripts/journal-fold.js /home/finowise-b2c/data/data.json            # report only
     node scripts/journal-fold.js /home/finowise-b2c/data/data.json --write    # fold
*/
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const file = process.argv[2];
const write = process.argv.includes('--write');
if (!file || !fs.existsSync(file)) { console.error('Usage: node scripts/journal-fold.js <data.json> [--write]'); process.exit(2); }
const HEAD = '{"journal":1,"base":"';
const dir = path.dirname(file), base = path.basename(file) + '.journal.';
const all = fs.readdirSync(dir).filter((f) => f.indexOf(base) === 0 && /^\d+$/.test(f.slice(base.length)))
  .map((f) => ({ n: Number(f.slice(base.length)), file: path.join(dir, f) })).sort((a, b) => a.n - b.n);
const buf = fs.readFileSync(file);
const hash = crypto.createHash('sha1').update(buf).digest('hex');
console.log('data.json: ' + (buf.length / 1e6).toFixed(1) + ' MB, sha1 ' + hash);
console.log('journals: ' + (all.length ? all.map((j) => path.basename(j.file) + ' (' + fs.statSync(j.file).size + ' bytes)').join(', ') : 'none'));
let from = -1;
for (let i = all.length - 1; i >= 0; i--) {
  const head = fs.readFileSync(all[i].file, 'utf8').split('\n')[0];
  if (head === HEAD + hash + '"}') { from = i; break; }
}
if (from < 0) { console.log(all.length ? 'No journal continues this data.json: nothing to fold (data.json stands as it is).' : 'Nothing to fold.'); process.exit(0); }
const store = JSON.parse(buf.toString('utf8'));
let applied = 0, skipped = 0;
const used = all.slice(from);
for (const j of used) {
  const lines = fs.readFileSync(j.file, 'utf8').split('\n');
  for (let l = 1; l < lines.length; l++) {
    if (!lines[l]) continue;
    let e; try { e = JSON.parse(lines[l]); } catch (err) { if (l === lines.length - 1) break; skipped++; continue; }
    const [op, k] = e;
    if (op === 's') { store[k] = e[2]; applied++; }
    else if (op === 'd') { delete store[k]; applied++; }
    else if (op === 'p' && typeof store[k] === 'string' && store[k].length === e[2]) { const c = store[k]; store[k] = c.slice(0, e[3]) + e[5] + c.slice(c.length - e[4]); applied++; }
    else { skipped++; console.log('  skipped (does not fit): ' + path.basename(j.file) + ' line ' + (l + 1) + ' ' + k); }
  }
}
console.log(applied + ' change(s) to fold' + (skipped ? ', ' + skipped + ' skipped' : '') + ' from ' + used.map((j) => path.basename(j.file)).join(', '));
if (!applied) { console.log('Nothing to write: data.json already holds everything.'); process.exit(0); }
if (!write) { console.log('Report only. Run again with --write (server stopped) to fold.'); process.exit(0); }
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
fs.copyFileSync(file, file + '.before-fold-' + stamp);
fs.writeFileSync(file + '.tmp', JSON.stringify(store));
JSON.parse(fs.readFileSync(file + '.tmp', 'utf8'));                 // it reads back
fs.renameSync(file + '.tmp', file);
all.forEach((j) => fs.renameSync(j.file, j.file + '.folded-' + stamp));
console.log('Folded. data.json now holds every save; journals kept as .folded-' + stamp + ', the earlier data.json as data.json.before-fold-' + stamp);
