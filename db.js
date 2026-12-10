'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const { MongoClient } = require('mongodb');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const MONGODB_DB = process.env.MONGODB_DB || 'feedback_portal';

let client = null;
let database = null;
let collections = null;

async function connect(uri = MONGODB_URI, dbName = MONGODB_DB) {
  if (database && collections) return { client, db: database, col: collections };
  client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5000,
    maxPoolSize: 50,
    minPoolSize: 5
  });
  await client.connect();
  database = client.db(dbName);
  collections = {
    roster: database.collection('roster'),
    submissions: database.collection('submissions'),
    ratings: database.collection('ratings'),
    settings: database.collection('settings'),
    sessions: database.collection('sessions')
  };
  await ensureIndexes();
  return { client, db: database, col: collections };
}

async function ensureIndexes() {
  await Promise.all([
    collections.roster.createIndex({ prn: 1 }, { unique: true }),
    collections.roster.createIndex({ sem: 1 }),
    collections.submissions.createIndex({ prn: 1, course: 1 }, { unique: true }),
    collections.submissions.createIndex({ course: 1 }),
    collections.ratings.createIndex({ course: 1 }),
    collections.settings.createIndex({ k: 1 }, { unique: true }),
    collections.sessions.createIndex({ token: 1 }, { unique: true }),
    collections.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  ]);
  await collections.settings.updateOne(
    { k: 'schema_version' },
    { $setOnInsert: { k: 'schema_version', v: '3' } },
    { upsert: true }
  );
}

function col() {
  if (!collections) throw new Error('MongoDB not connected. Call connect() first.');
  return collections;
}

const hashCode = (code, saltHex) => crypto.scryptSync(code, Buffer.from(saltHex, 'hex'), 32);
const scrypt = promisify(crypto.scrypt);
const hashCodeAsync = (code, saltHex) => scrypt(code, Buffer.from(saltHex, 'hex'), 32);
const DEFAULT_PASSWORD = 'password';

function hashPasswordRecord(password = DEFAULT_PASSWORD) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, code_hash: hashCode(password, salt).toString('hex') };
}

async function hashPasswordRecordAsync(password = DEFAULT_PASSWORD) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, code_hash: (await hashCodeAsync(password, salt)).toString('hex') };
}

// Submissions enforces uniqueness on (prn, course); ratings uses a random hex _id (no ObjectId timestamp, no prn).
async function save(prn, course, answers, comment) {
  const { submissions, ratings } = col();
  await submissions.insertOne({ prn, course });
  await ratings.insertOne({
    _id: crypto.randomBytes(16).toString('hex'),
    course,
    answers,
    comment
  });
}

async function delAccount(prn) {
  const { submissions, roster } = col();
  await submissions.deleteMany({ prn });
  await roster.deleteOne({ prn });
}

// JSON snapshot of all collections. Keeps the 14 most recent copies.
async function backup() {
  await connect();
  const dir = process.env.BACKUP_DIR || path.join(__dirname, 'data', 'backups');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = path.join(dir, 'feedback-' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + '.json');
  const { roster, submissions, ratings, settings } = col();
  const payload = {
    exportedAt: new Date().toISOString(),
    roster: await roster.find({}).toArray(),
    submissions: await submissions.find({}).toArray(),
    ratings: await ratings.find({}).toArray(),
    settings: await settings.find({}).toArray()
  };
  fs.writeFileSync(f, JSON.stringify(payload, null, 2), { mode: 0o600 });
  const all = fs.readdirSync(dir).filter(x => /^feedback-.*\.json$/.test(x)).sort();
  while (all.length > 14) fs.unlinkSync(path.join(dir, all.shift()));
  return f;
}

async function close() {
  if (client) {
    await client.close();
    client = null;
    database = null;
    collections = null;
  }
}

module.exports = { connect, col, hashCode, hashCodeAsync, hashPasswordRecord, hashPasswordRecordAsync, DEFAULT_PASSWORD, save, delAccount, backup, close };
