#!/usr/bin/env node
/* PUT BACK CLIENT LINKS THAT WERE WIPED (19-11-2026).

   Until 19-11-2026 a client link had no id, and an RM sending any form
   saved back only the links they could see — every other RM's client links
   were deleted. This takes a backup's data.json and adds back, into the live
   data.json, every link the backup has and the live data does not (matched
   by token). Nothing else is touched: no link that is there is changed, no
   other store is read or written. A copy of the live file is kept beside it.

   Run with the app stopped (it holds the data in memory and would write
   over the file):

     systemctl stop finowise-b2c
     node scripts/restore-links.js /path/to/backup/data.json /home/finowise-b2c/data/data.json
     systemctl start finowise-b2c

   Add --dry-run to see what it would add without writing anything. */
'use strict';
const fs = require('fs'), crypto = require('crypto');

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const [backupPath, livePath] = args.filter((a) => a !== '--dry-run');
if (!backupPath || !livePath) {
  console.error('Usage: node scripts/restore-links.js <backup data.json> <live data.json> [--dry-run]');
  process.exit(2);
}
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const links = (store) => { try { const v = JSON.parse(store.docLinks || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };

const backup = read(backupPath), live = read(livePath);
const have = new Set(links(live).map((l) => l && l.token).filter(Boolean));
const missing = links(backup).filter((l) => l && l.token && !have.has(l.token));
missing.forEach((l) => { if (!l.id) l.id = 'DL-' + crypto.createHash('sha1').update('boss-link:' + l.token).digest('hex').slice(0, 16); l.history = (l.history || []).concat([{ at: new Date().toISOString(), what: 'Restored from a backup (removed by a save before 19-11-2026)' }]); });

console.log('Links in the backup: ' + links(backup).length + ' · in the live data: ' + links(live).length + ' · to put back: ' + missing.length);
missing.slice(0, 50).forEach((l) => console.log('  ' + l.token + '  ' + (l.type || '') + '  ' + (l.recordModule || '') + ' ' + (l.recordId || l.leadId || '') + (l.submittedAt ? '  (submitted ' + l.submittedAt + ')' : '')));
if (missing.length > 50) console.log('  …and ' + (missing.length - 50) + ' more');
if (dry || !missing.length) { console.log(dry ? 'Dry run: nothing written.' : 'Nothing to put back.'); process.exit(0); }

const copy = livePath + '.before-restore-links-' + Date.now();
fs.copyFileSync(livePath, copy);
live.docLinks = JSON.stringify(links(live).concat(missing));
const tmp = livePath + '.tmp-restore';
fs.writeFileSync(tmp, JSON.stringify(live));
fs.renameSync(tmp, livePath);
console.log('Put back ' + missing.length + ' link(s). The live file as it was is kept at ' + copy);
