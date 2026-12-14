'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { connect, col, hashCode, newCode: gen, close } = require('./db');
const sems = new Set(require('./courses.json').map(c => c.sem));

const file = process.argv[2], reset = process.argv.includes('--reset');
if (!file) { console.error('Usage: node import-roster.js roster.csv [--reset]'); process.exit(1); }
const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
const cols = (lines[0] || '').split(',').map(h => h.trim());
const colsLower = cols.map(h => h.toLowerCase());
const prnIdx = colsLower.indexOf('prn');
const semIdx = colsLower.indexOf('sem');
const nameIdx = colsLower.indexOf('name');
if (prnIdx < 0 || semIdx < 0) {
  console.error('First line must include prn and sem columns (e.g. prn,name,sem)');
  process.exit(1);
}

(async () => {
  await connect();
  const { roster } = col();
  const out = ['prn,sem,access_code'];
  let added = 0, skipped = 0, bad = 0;

  for (const l of lines.slice(1)) {
    const parts = l.split(',').map(x => x.trim());
    const row = Object.fromEntries(cols.map((k, i) => [k, parts[i] || '']));
    const prn = (parts[prnIdx] || '').toLowerCase();
    const name = nameIdx >= 0 ? (parts[nameIdx] || '').replace(/\s+/g, ' ').slice(0, 80) : '';
    const s = (parts[semIdx] || '').toUpperCase();
    if (!/^[a-z0-9._@-]{3,40}$/.test(prn) || !sems.has(s)) { bad++; console.error('Skipped invalid row: ' + l); continue; }
    const existing = await roster.findOne({ prn }, { projection: { _id: 1 } });
    if (existing && !reset) { skipped++; continue; }
    const code = gen(), salt = crypto.randomBytes(16).toString('hex');
    const doc = { prn, name, sem: s, salt, code_hash: hashCode(code, salt).toString('hex') };
    if (row.div) doc.div = row.div;
    if (row.batch) doc.batch = row.batch;
    if (row.pe) doc.pe = row.pe;
    if (row.oe) doc.oe = row.oe;
    if (row.courses) doc.courses = row.courses.split('|').map(x => x.trim()).filter(Boolean);
    if (row.excludeCourses) doc.excludeCourses = row.excludeCourses.split('|').map(x => x.trim()).filter(Boolean);
    await roster.updateOne(
      { prn },
      { $set: doc },
      { upsert: true }
    );
    out.push(`${prn},${s},${code}`);
    added++;
  }

  const outFile = `credentials-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.csv`;
  fs.writeFileSync(outFile, out.join('\n') + '\n', { mode: 0o600 });
  console.log(`Added/reset ${added}, skipped existing ${skipped}, invalid ${bad}. Credentials: ${outFile}\nShare each code privately, then delete this file.`);
  await close();
})().catch(err => { console.error(err.message); process.exit(1); });
