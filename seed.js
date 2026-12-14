'use strict';
if (process.env.NODE_ENV === 'production') { console.error('Refusing to seed in production.'); process.exit(1); }
const crypto = require('crypto');
const { connect, col, hashCode, newCode, save, close } = require('./db');
const COURSES = require('./courses.json');

(async () => {
  await connect();
  const { roster } = col();
  const out = [];
  const students = { III: [], V: [] };
  for (const sem of ['III', 'V']) {
    for (let i = 1; i <= 20; i++) {
      const prn = `demo-${sem.toLowerCase()}-${String(i).padStart(2, '0')}`;
      const code = newCode();
      const salt = crypto.randomBytes(16).toString('hex');
      const res = await roster.updateOne(
        { prn },
        { $setOnInsert: { prn, name: '', sem, salt, code_hash: hashCode(code, salt).toString('hex') } },
        { upsert: true }
      );
      if (res.upsertedCount) out.push({ prn, sem, code });
      students[sem].push(prn);
    }
  }
  let rated = 0;
  if (process.argv.includes('--responses')) {
    for (const c of COURSES) {
      for (const prn of students[c.sem].slice(0, 8)) {
        try {
          await save(prn, c.code, Array.from({ length: 21 }, () => 1 + crypto.randomInt(5)), '');
          rated++;
        } catch (e) { /* already submitted */ }
      }
    }
  }
  console.table(out.slice(0, 5));
  console.log(`New demo students: ${out.length} (first 5 shown). Demo ratings added: ${rated}.`);
  await close();
})().catch(err => { console.error(err.message); process.exit(1); });
