'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { connect, col, hashCode, newCode: gen, close } = require('./db');
const sems = new Set(require('./courses.json').map(c => c.sem));

const file = process.argv[2], reset = process.argv.includes('--reset');
if (!file) { console.error('Usage: node import-roster.js roster.csv [--reset]'); process.exit(1); }
const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
const header = (lines[0] || '').toLowerCase().replace(/\s+/g, '');
const hasElectives = header === 'prn,name,sem,pe,oe';
const hasName = header === 'prn,name,sem' || hasElectives;
if (!hasName && header !== 'prn,sem') {
  console.error('First line must be: prn,sem, prn,name,sem, or prn,name,sem,pe,oe');
  process.exit(1);
}

(async () => {
  await connect();
  const { roster } = col();
  const out = ['prn,sem,access_code'];
  let added = 0, skipped = 0, bad = 0;

  for (const l of lines.slice(1)) {
    const parts = l.split(',').map(x => x.trim());
    const prn = (parts[0] || '').toLowerCase();
    const name = hasName ? (parts[1] || '').replace(/\s+/g, ' ').slice(0, 80) : '';
    const s = (hasName ? parts[2] : parts[1]) || '';
    const pe = hasElectives && s === 'V' ? (parts[3] || '').toUpperCase() : '';
    const oe = hasElectives && s === 'V' ? (parts[4] || '').toUpperCase() : '';
    if (!/^[a-z0-9._@-]{3,40}$/.test(prn) || !sems.has(s)) { bad++; console.error('Skipped invalid row: ' + l); continue; }
    const existing = await roster.findOne({ prn }, { projection: { _id: 1 } });
    if (existing && !reset) { skipped++; continue; }
    const code = gen(), salt = crypto.randomBytes(16).toString('hex');
    await roster.updateOne(
      { prn },
      { $set: { prn, name, sem: s, ...(pe ? { pe } : {}), ...(oe ? { oe } : {}), salt, code_hash: hashCode(code, salt).toString('hex') } },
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
