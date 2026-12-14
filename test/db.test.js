'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');
const { startServer, login, adminLogin, answers, ROOT } = require('./helpers');

const prns = Array.from({ length: 6 }, (_, i) => 'v00' + (i + 1));
let s, client, db;

before(async () => {
  s = await startServer(prns.map(p => [p, 'V']));
  for (const p of prns) {
    await login(s, p);
    await s.call(p, '/api/submit', { course: 'SC3211', answers: answers(4), comment: 'note ' + p });
  }
  client = new MongoClient(s.mongoUri);
  await client.connect();
  db = client.db(s.dbName);
});

after(async () => {
  if (client) await client.close();
  await s.stop();
});

describe('schema and indexes', () => {
  it('creates all required collections and indexes including OTP TTL index', async () => {
    const names = (await db.listCollections().toArray()).map(c => c.name);
    for (const n of ['roster', 'submissions', 'ratings', 'settings', 'otps']) {
      assert.ok(names.includes(n), n);
    }
    const otpIndexes = await db.collection('otps').indexes();
    assert.ok(otpIndexes.some(ix => ix.key.expiresAt === 1 && ix.expireAfterSeconds === 0));
  });

  it('migrate script runs cleanly against MongoDB', () => {
    const out = execFileSync('node', [path.join(ROOT, 'migrate.js')], { env: s.env, cwd: s.dir }).toString();
    assert.match(out, /Schema version: 3/);
  });
});

describe('data integrity and anonymity', () => {
  it('ratings and submissions share no identity fields and ratings hold no timestamp', async () => {
    const rat = await db.collection('ratings').findOne({});
    const sub = await db.collection('submissions').findOne({});
    assert.deepEqual(Object.keys(rat).sort(), ['_id', 'answers', 'comment', 'course']);
    assert.deepEqual(Object.keys(sub).sort(), ['_id', 'course', 'prn']);
  });

  it('no PRN appears anywhere in the ratings collection', async () => {
    const docs = await db.collection('ratings').find({}, { projection: { _id: 1, course: 1, answers: 1 } }).toArray();
    const blob = JSON.stringify(docs);
    for (const p of prns) assert.ok(!blob.includes(p), p);
  });

  it('rating _ids are random 128-bit hex strings', async () => {
    const ids = (await db.collection('ratings').find({}, { projection: { _id: 1 } }).toArray()).map(r => r._id);
    assert.ok(ids.every(i => /^[0-9a-f]{32}$/.test(i)));
    assert.equal(new Set(ids).size, prns.length);
  });

  it('access codes in roster are stored only as salted hashes', async () => {
    const rows = await db.collection('roster').find({ prn: { $in: prns } }).toArray();
    assert.equal(rows.length, prns.length);
    for (const r of rows) {
      assert.match(r.code_hash, /^[0-9a-f]{64}$/);
      assert.ok(!r.code_hash.includes(s.creds[r.prn]));
      assert.match(r.salt, /^[0-9a-f]{32}$/);
    }
  });

  it('the database refuses a duplicate submission', async () => {
    await assert.rejects(
      () => db.collection('submissions').insertOne({ prn: 'v001', course: 'SC3211' }),
      err => err.code === 11000
    );
  });

  it('comments longer than 1000 characters are truncated', async () => {
    await login(s, 'v002');
    await s.call('v002', '/api/submit', { course: 'SC3311', answers: answers(3), comment: 'x'.repeat(5000) });
    const docs = await db.collection('ratings').find({}).toArray();
    const max = Math.max(...docs.map(r => r.comment.length));
    assert.equal(max, 1000);
  });

  it('deleting an account removes roster and submission docs but keeps the ratings', async () => {
    const r0 = await db.collection('ratings').countDocuments();
    await login(s, 'v003');
    assert.equal((await s.call('v003', '/api/account/delete', {})).status, 200);
    assert.equal(await db.collection('roster').countDocuments({ prn: 'v003' }), 0);
    assert.equal(await db.collection('submissions').countDocuments({ prn: 'v003' }), 0);
    assert.equal(await db.collection('ratings').countDocuments(), r0);
  });
});

describe('backups and seeding', () => {
  it('backup creates a JSON snapshot with matching counts', async () => {
    const out = execFileSync('node', [path.join(ROOT, 'backup.js')], { env: s.env, cwd: s.dir }).toString();
    const f = out.match(/Backup written: (.+)/)[1].trim();
    assert.ok(fs.existsSync(f));
    const snap = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const t of ['roster', 'submissions', 'ratings']) {
      assert.equal(snap[t].length, await db.collection(t).countDocuments(), t);
    }
  });

  it('seed data refuses to run in production', () => {
    const r = spawnSync('node', [path.join(ROOT, 'seed.js')], { env: { ...s.env, NODE_ENV: 'production' }, cwd: s.dir });
    assert.equal(r.status, 1);
    assert.match(r.stderr.toString(), /Refusing/);
  });

  it('seed creates demo students and enough ratings to publish', async () => {
    const r = spawnSync('node', [path.join(ROOT, 'seed.js'), '--responses'], { env: s.env, cwd: s.dir });
    assert.equal(r.status, 0, r.stderr.toString());
    const n = await db.collection('roster').countDocuments({ prn: /^demo-/ });
    assert.equal(n, 40);
    assert.ok((await db.collection('ratings').countDocuments({ course: 'SC3311' })) >= 5);
  });
});
