'use strict';
const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MongoClient } = require('mongodb');

const ROOT = path.join(__dirname, '..');
const ADMIN_ID = 'admin';
const ADMIN_PW = 'test-admin-passphrase';
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const { q: QS, cats: CATS } = require('../public/questions.json');

async function startServer(roster = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-'));
  const dbName = 'fb_test_' + crypto.randomBytes(6).toString('hex');
  const env = {
    ...process.env,
    ADMIN_ID,
    ADMIN_PASSWORD: ADMIN_PW,
    MONGODB_URI,
    MONGODB_DB: dbName,
    BACKUP_DIR: path.join(dir, 'backups'),
    PORT: '0',
    NODE_ENV: 'test'
  };

  let creds = {};
  if (roster.length) {
    fs.writeFileSync(path.join(dir, 'roster.csv'), 'prn,sem\n' + roster.map(r => r.join(',')).join('\n') + '\n');
    execFileSync('node', [path.join(ROOT, 'import-roster.js'), path.join(dir, 'roster.csv')], { cwd: dir, env, stdio: 'pipe' });
    const cf = fs.readdirSync(dir).find(f => f.startsWith('credentials-'));
    creds = Object.fromEntries(
      fs.readFileSync(path.join(dir, cf), 'utf8').trim().split('\n').slice(1).map(l => {
        const [p, , c] = l.split(',');
        return [p, c];
      })
    );
  }

  const proc = spawn('node', [path.join(ROOT, 'server.js')], { cwd: dir, env });
  const port = await new Promise((res, rej) => {
    let buf = '';
    proc.stdout.on('data', d => {
      buf += d;
      const m = buf.match(/running on port (\d+)/);
      if (m) res(+m[1]);
    });
    proc.stderr.on('data', d => { buf += d; });
    proc.on('exit', c => rej(new Error('server exited ' + c + ': ' + buf)));
    setTimeout(() => rej(new Error('server start timeout: ' + buf)), 15000);
  });

  const base = 'http://127.0.0.1:' + port;
  const jar = {};

  async function call(who, p, body, opt = {}) {
    const h = { 'Content-Type': opt.contentType || 'application/json' };
    if (!opt.noOrigin) h.Origin = opt.origin || base;
    if (jar[who]) h.Cookie = jar[who];
    const r = await fetch(base + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: h,
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body))
    });
    const sc = r.headers.get('set-cookie');
    if (sc) {
      const c = sc.split(';')[0];
      jar[who] = c.endsWith('=') ? undefined : c;
    }
    const text = await r.text();
    let json;
    try { json = JSON.parse(text); } catch { json = null; }
    return { status: r.status, body: json, text, headers: r.headers, setCookie: sc };
  }

  async function stop() {
    proc.kill();
    try {
      const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 3000 });
      await client.connect();
      await client.db(dbName).dropDatabase();
      await client.close();
    } catch { /* ignore cleanup error */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return { base, creds, call, stop, dir, env, jar, dbName, mongoUri: MONGODB_URI };
}

async function login(s, prn, sem = 'V', name = 'Test Student') {
  const email = `${prn}@example.com`;
  const reqRes = await s.call(prn, '/api/login/request-otp', { email, prn, name, sem });
  if (reqRes.status !== 200) return reqRes;
  return s.call(prn, '/api/login/verify-otp', { email, otp: reqRes.body.devOtp });
}

const adminLogin = s => s.call('adm', '/api/admin/login', { id: ADMIN_ID, password: ADMIN_PW });

const answers = (v, q0) => QS.map((q, i) => (i === 0 && q0 !== undefined ? q0 : (typeof v === 'object' ? (v[q[0]] ?? v.other) : v)));
const randomAnswers = () => QS.map(() => 1 + Math.floor(Math.random() * 5));

module.exports = { startServer, login, adminLogin, answers, randomAnswers, ADMIN_ID, ADMIN_PW, ROOT, QS, CATS };
