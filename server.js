'use strict';
const express = require('express');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { connect, col, hashCodeAsync, hashPasswordRecordAsync, DEFAULT_PASSWORD, save, backup } = require('./db');
const COURSES = require('./courses.json');
const { cats: CATS, q: QS } = require('./public/questions.json');

const PROD = process.env.NODE_ENV === 'production';
const ADMIN_ID = (process.env.ADMIN_ID || 'admin').trim().toLowerCase();
const ADMIN_PW = process.env.ADMIN_PASSWORD || '';
if (ADMIN_PW.length < 12) { console.error('Set ADMIN_PASSWORD (at least 12 characters).'); process.exit(1); }
const MIN = 1, NQ = QS.length, WIN = 15 * 60e3;
const catIdx = Object.fromEntries(CATS.map(c => [c.k, QS.map((q, i) => q[0] === c.k ? i : -1).filter(i => i >= 0)]));

const log = o => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', 1);

/* ---------- headers ---------- */
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin'
  });
  if (PROD) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/')) return next();
  const t = process.hrtime.bigint();
  res.on('finish', () => log({ m: req.method, p: req.path, s: res.statusCode, ms: Number((process.hrtime.bigint() - t) / 1000000n) }));
  next();
});
const ALLOWED_ORIGINS = new Set(
  (process.env.CORS_ORIGIN || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean)
);
app.use((req, res, next) => {
  const o = req.headers.origin;
  if (o && ALLOWED_ORIGINS.has(o)) {
    res.set({
      'Access-Control-Allow-Origin': o,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Vary': 'Origin'
    });
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  try {
    if (!o || (new URL(o).host !== req.headers.host && !ALLOWED_ORIGINS.has(o))) {
      return res.status(403).json({ error: 'Forbidden.' });
    }
  } catch (e) { return res.status(403).json({ error: 'Forbidden.' }); }
  if (!req.is('application/json')) return res.status(415).json({ error: 'Unsupported.' });
  next();
});
app.use(express.json({ limit: '20kb' }));
app.use('/api', (req, res, next) => {
  bump('api:' + req.ip);
  if (over('api:' + req.ip, 10000)) return res.status(429).json({ error: 'Too many requests. Please wait a few minutes.' });
  next();
});

/* ---------- rate limiting (in memory) ---------- */
const bucket = new Map();
const bump = (k, win = WIN) => { const t = Date.now(); let e = bucket.get(k); if (!e || e.r < t) { e = { n: 0, r: t + win }; bucket.set(k, e); } e.n++; };
const over = (k, max) => { const e = bucket.get(k); return !!e && e.r > Date.now() && e.n >= max; };

/* ---------- sessions ---------- */
const sessions = new Map();
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(s => s.trim().split('=')).filter(a => a[0]).map(([k, ...v]) => [k, v.join('=')]));
const sameSite = ALLOWED_ORIGINS.size > 0 ? (PROD ? 'None' : 'Lax') : 'Strict';
const setCookie = (res, name, val, ms) => res.append('Set-Cookie', `${name}=${val}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${Math.floor(ms / 1000)}${PROD || sameSite === 'None' ? '; Secure' : ''}`);
async function start(req, res, name, data, idle) {
  const old = tokenFromReq(req, name);
  if (old) { sessions.delete(old); await col().sessions.deleteOne({ token: old }).catch(() => {}); }
  const t = crypto.randomBytes(32).toString('hex'), now = Date.now();
  const s = { ...data, name, idle, exp: now + idle, abs: now + 8 * 3600e3 };
  sessions.set(t, s);
  await col().sessions.insertOne({ token: t, ...s, expiresAt: new Date(s.abs) });
  setCookie(res, name, t, idle);
  return t;
}
function tokenFromReq(req, name) {
  const hdr = req.headers.authorization || '';
  if (hdr.startsWith('Bearer ')) return hdr.slice(7).trim();
  return cookies(req)[name];
}
function end(req, res, name) {
  const t = tokenFromReq(req, name);
  if (t) { sessions.delete(t); col().sessions.deleteOne({ token: t }).catch(() => {}); }
  setCookie(res, name, '', 0);
}
const auth = name => ah(async (req, res, next) => {
  const t = tokenFromReq(req, name), now = Date.now();
  let s = t && sessions.get(t);
  if (!s && t) {
    s = await col().sessions.findOne({ token: t });
    if (s) sessions.set(t, s);
  }
  if (!s || s.name !== name || s.exp < now || s.abs < now) {
    if (t) { sessions.delete(t); col().sessions.deleteOne({ token: t }).catch(() => {}); }
    return res.status(401).json({ error: 'Please sign in.' });
  }
  s.exp = now + s.idle;
  col().sessions.updateOne({ token: t }, { $set: { exp: s.exp } }).catch(() => {});
  req.user = s; req.token = t; next();
});
setInterval(() => {
  const t = Date.now();
  for (const [k, s] of sessions) if (s.exp < t || s.abs < t) sessions.delete(k);
  for (const [k, e] of bucket) if (e.r < t) bucket.delete(k);
}, 60e3).unref();

const getSetting = async k => ((await col().settings.findOne({ k })) || {}).v;
const sha = s => crypto.createHash('sha256').update(String(s)).digest();

async function getAdminAuth() {
  const { settings } = col();
  const doc = await settings.findOne({ k: 'admin_auth' });
  if (doc && doc.salt && doc.hash) return doc;
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await hashCodeAsync(ADMIN_PW, salt)).toString('hex');
  await settings.updateOne(
    { k: 'admin_auth' },
    { $setOnInsert: { k: 'admin_auth', id: ADMIN_ID, salt, hash } },
    { upsert: true }
  );
  return settings.findOne({ k: 'admin_auth' });
}

/* ---------- student ---------- */
function studentCourses(u) {
  const div = u.div || '';
  const batch = u.batch || '';
  const only = Array.isArray(u.courses) && u.courses.length ? new Set(u.courses) : null;
  const exclude = Array.isArray(u.excludeCourses) && u.excludeCourses.length ? new Set(u.excludeCourses) : null;
  return COURSES.filter(c => {
    if (c.sem !== u.sem) return false;
    if (only) return only.has(c.code);
    if (exclude && exclude.has(c.code)) return false;
    if (c.div && div && c.div !== div) return false;
    if (c.groups && div && batch && !c.groups.includes(`${div}:${batch}`)) return false;
    if (u.sem === 'CSE-V') {
      if (c.electiveGroup === 'PE' && u.pe) return c.code === u.pe;
      if (c.electiveGroup === 'OE' && u.oe) return c.code === u.oe;
    }
    return true;
  });
}

async function me(u) {
  const subs = await col().submissions.find({ prn: u.prn }, { projection: { course: 1 } }).toArray();
  return {
    prn: u.prn,
    name: u.name || '',
    sem: u.sem,
    courses: studentCourses(u),
    done: subs.map(r => r.course),
    closed: (await getSetting('closed')) === '1'
  };
}

const DUMMY_SALT = crypto.randomBytes(16).toString('hex');

app.post('/api/login', ah(async (req, res) => {
  const prn = String(req.body?.prn || '').trim().toLowerCase().slice(0, 40);
  const pw = String(req.body?.password || '').slice(0, 128);

  if (over('ip:' + req.ip, 2000) || (prn && over('prn:' + prn, 5))) {
    return res.status(429).json({ error: 'Too many login attempts. Try again in 15 minutes.' });
  }
  if (!/^[a-z0-9._@-]{3,40}$/i.test(prn) || !pw) {
    return res.status(400).json({ error: 'Enter a valid PRN and password.' });
  }

  const row = await col().roster.findOne({ prn });
  const hasHash = Boolean(row && row.salt && row.code_hash);
  const actual = await hashCodeAsync(pw, hasHash ? row.salt : DUMMY_SALT);
  const expected = hasHash ? Buffer.from(row.code_hash, 'hex') : Buffer.alloc(32);
  const ok = hasHash && actual.length === expected.length && crypto.timingSafeEqual(actual, expected);

  if (!ok) {
    bump('ip:' + req.ip);
    bump('prn:' + prn);
    return res.status(401).json({ error: 'Invalid PRN or password.' });
  }

  const userSession = {
    prn: row.prn,
    name: row.name || '',
    sem: row.sem,
    div: row.div || '',
    batch: row.batch || '',
    pe: row.pe || '',
    oe: row.oe || '',
    courses: Array.isArray(row.courses) ? row.courses : [],
    excludeCourses: Array.isArray(row.excludeCourses) ? row.excludeCourses : []
  };
  const t = await start(req, res, 'sid', userSession, 60 * 60e3);
  res.json({ ...(await me(userSession)), token: t });
}));

app.post('/api/logout', (req, res) => { end(req, res, 'sid'); res.json({ ok: true }); });

app.get('/api/me', auth('sid'), ah(async (req, res) => res.json(await me(req.user))));

app.post('/api/submit', auth('sid'), ah(async (req, res) => {
  if ((await getSetting('closed')) === '1') return res.status(403).json({ error: 'The feedback window is closed.' });
  const { course, answers, comment } = req.body || {};
  const c = studentCourses(req.user).find(c => c.code === course);
  if (!c) return res.status(400).json({ error: 'Invalid course.' });
  if (!Array.isArray(answers) || answers.length !== NQ || !answers.every(a => Number.isInteger(a) && a >= 1 && a <= 5))
    return res.status(400).json({ error: 'Answer all questions with a rating from 1 to 5.' });
  if (c.electiveGroup) {
    const groupCodes = COURSES.filter(x => x.sem === req.user.sem && x.electiveGroup === c.electiveGroup).map(x => x.code);
    const already = await col().submissions.findOne({ prn: req.user.prn, course: { $in: groupCodes } });
    if (already) {
      return res.status(409).json({
        error: already.course === c.code
          ? 'You have already submitted feedback for this course.'
          : `You have already submitted feedback for your ${c.electiveGroup === 'OE' ? 'open' : 'specialization'} elective.`
      });
    }
  }
  try {
    await save(req.user.prn, c.code, answers, typeof comment === 'string' ? comment.trim().slice(0, 1000) : '');
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ error: 'You have already submitted feedback for this course.' });
    throw e;
  }
  res.json({ ok: true });
}));

/* ---------- admin: aggregates only ---------- */
const f1 = x => x.toFixed(1);
async function summary() {
  const { roster, submissions, ratings } = col();
  const closed = (await getSetting('closed')) === '1';

  const [totRows, filledRows, ratingDocs, rosterDocs, subDocs] = await Promise.all([
    roster.aggregate([{ $group: { _id: '$sem', n: { $sum: 1 } } }]).toArray(),
    submissions.aggregate([{ $group: { _id: '$course', n: { $sum: 1 } } }]).toArray(),
    ratings.find({}, { projection: { course: 1, answers: 1 } }).toArray(),
    roster.find({}, { projection: { prn: 1, name: 1, sem: 1, div: 1, batch: 1, pe: 1, oe: 1, courses: 1, excludeCourses: 1 } }).sort({ sem: 1, prn: 1 }).toArray(),
    submissions.find({}, { projection: { prn: 1 } }).toArray()
  ]);

  const tot = Object.fromEntries(totRows.map(r => [r._id, r.n]));
  const filled = Object.fromEntries(filledRows.map(r => [r._id, r.n]));
  const byCourse = {};
  for (const r of ratingDocs) (byCourse[r.course] ||= []).push(Array.isArray(r.answers) ? r.answers : JSON.parse(r.answers));

  const courseRosterCount = {};
  for (const r of rosterDocs) {
    for (const sc of studentCourses(r)) {
      const key = `${sc.sem}|${sc.code}`;
      courseRosterCount[key] = (courseRosterCount[key] || 0) + 1;
    }
  }

  const P = [['Semester', 'Course Code', 'Course', 'Instructor', 'Total Students', 'Filled', 'Pending', 'Fill %']];
  const S = [['Semester', 'Course Code', 'Course', 'Instructor', 'Responses', ...CATS.map(c => `${c.k} ${c.name} %`), 'Overall % (weighted)']];
  for (const c of COURSES) {
    const t = courseRosterCount[`${c.sem}|${c.code}`] ?? (tot[c.sem] || 0), f = filled[c.code] || 0, R = byCourse[c.code] || [], n = R.length;
    P.push([c.sem, c.code, c.title, c.instructor, t, f, Math.max(t - f, 0), t ? f1(f / t * 100) : '0.0']);
    const hide = !closed ? 'After window closes' : n < MIN ? 'No responses' : null;
    if (hide) { S.push([c.sem, c.code, c.title, c.instructor, n, ...CATS.map(() => hide), hide]); continue; }
    let overall = 0;
    const cell = CATS.map(k => {
      const ix = catIdx[k.k];
      const mean = R.reduce((s, r) => s + ix.reduce((a, i) => a + r[i], 0), 0) / (n * ix.length);
      overall += k.w * mean / 5;
      return f1(mean / 5 * 100);
    });
    S.push([c.sem, c.code, c.title, c.instructor, n, ...cell, f1(overall)]);
  }

  const courseCnt = {};
  const semGroups = {};
  for (const c of COURSES) {
    if (c.electiveGroup) (semGroups[c.sem] ||= new Set()).add(c.electiveGroup);
    else courseCnt[c.sem] = (courseCnt[c.sem] || 0) + 1;
  }
  for (const [sem, gs] of Object.entries(semGroups)) courseCnt[sem] = (courseCnt[sem] || 0) + gs.size;
  const subCounts = {}; for (const s of subDocs) subCounts[s.prn] = (subCounts[s.prn] || 0) + 1;
  const students = rosterDocs.map(r => {
    const submitted = subCounts[r.prn] || 0;
    const totalCourses = r.sem.startsWith('CSE-') ? studentCourses(r).length : (courseCnt[r.sem] || 0);
    const status = submitted >= totalCourses && totalCourses > 0 ? 'Completed' : submitted > 0 ? 'In progress' : 'Not started';
    return [r.prn, r.name || '\u2014', r.sem, `${submitted} / ${totalCourses}`, status];
  });
  const ST = [['PRN', 'Name', 'Semester', 'Submitted', 'Status'], ...students];
  return { adminId: ADMIN_ID, closed, min: MIN, roster: Object.values(tot).reduce((a, b) => a + b, 0), P, S, ST };
}

app.post('/api/admin/login', ah(async (req, res) => {
  if (over('adm:' + req.ip, 5) || over('adm:all', 30)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const id = String(req.body.id || '').trim().toLowerCase();
  const pw = String(req.body.password || '');
  const adm = await getAdminAuth();
  const idOk = id.length > 0 && crypto.timingSafeEqual(sha(id), sha(ADMIN_ID));
  const pwHash = await hashCodeAsync(pw.slice(0, 128), adm.salt);
  const expected = Buffer.from(adm.hash, 'hex');
  const pwOk = pwHash.length === expected.length && crypto.timingSafeEqual(pwHash, expected);
  if (!idOk || !pwOk) {
    bump('adm:' + req.ip); bump('adm:all'); log({ event: 'admin_login', ok: false });
    return res.status(401).json({ error: 'Invalid admin ID or password.' });
  }
  const t = await start(req, res, 'asid', { admin: true, id: ADMIN_ID }, 20 * 60e3);
  log({ event: 'admin_login', ok: true });
  res.json({ ok: true, token: t });
}));

app.post('/api/admin/change-password', auth('asid'), ah(async (req, res) => {
  const cur = String(req.body.current || '');
  const nw = String(req.body.next || '');
  if (!cur) return res.status(400).json({ error: 'Enter your current password.' });
  if (nw.length < 12 || nw.length > 128) return res.status(400).json({ error: 'New password must be 12 to 128 characters.' });
  if (nw === cur) return res.status(400).json({ error: 'New password must be different from the current password.' });

  const adm = await getAdminAuth();
  const curHash = await hashCodeAsync(cur.slice(0, 128), adm.salt);
  const expected = Buffer.from(adm.hash, 'hex');
  if (curHash.length !== expected.length || !crypto.timingSafeEqual(curHash, expected)) {
    return res.status(403).json({ error: 'Current password is incorrect.' });
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await hashCodeAsync(nw, salt)).toString('hex');
  await col().settings.updateOne({ k: 'admin_auth' }, { $set: { id: ADMIN_ID, salt, hash } }, { upsert: true });
  for (const [k, s] of sessions) if (s.name === 'asid' && k !== req.token) sessions.delete(k);
  await col().sessions.deleteMany({ name: 'asid', token: { $ne: req.token } });
  log({ event: 'admin_password_changed' });
  res.json({ ok: true });
}));

app.post('/api/admin/logout', (req, res) => { end(req, res, 'asid'); res.json({ ok: true }); });
app.get('/api/admin/summary', auth('asid'), ah(async (req, res) => res.json(await summary())));

app.post('/api/admin/close', auth('asid'), ah(async (req, res) => {
  await col().settings.updateOne({ k: 'closed' }, { $set: { k: 'closed', v: '1' } }, { upsert: true });
  log({ event: 'window_closed' });
  res.json({ ok: true });
}));

app.post('/api/admin/reopen', auth('asid'), ah(async (req, res) => {
  await col().settings.updateOne({ k: 'closed' }, { $set: { k: 'closed', v: '0' } }, { upsert: true });
  log({ event: 'window_reopened' });
  res.json({ ok: true });
}));

app.post('/api/admin/clear-feedback', auth('asid'), ah(async (req, res) => {
  const { submissions, ratings } = col();
  await Promise.all([submissions.deleteMany({}), ratings.deleteMany({})]);
  log({ event: 'admin_feedback_cleared' });
  res.json({ ok: true });
}));

const csvCell = v => { v = String(v); if (/^[=+@]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; };
const sendCsv = (res, name, T) => { res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` }); res.send(T.map(r => r.map(csvCell).join(',')).join('\r\n')); };
const filterSem = (T, colIdx, sem) => sem ? [T[0], ...T.slice(1).filter(r => r[colIdx] === sem)] : T;
const semParam = req => { const s = String(req.query.sem || '').trim().toUpperCase(); return COURSES.some(c => c.sem === s) ? s : ''; };

app.get('/api/admin/participation.csv', auth('asid'), ah(async (req, res) => { const s = semParam(req); sendCsv(res, s ? `participation-sem-${s}.csv` : 'participation.csv', filterSem((await summary()).P, 0, s)); }));
app.get('/api/admin/rating_summary.csv', auth('asid'), ah(async (req, res) => { const s = semParam(req); sendCsv(res, s ? `rating_summary-sem-${s}.csv` : 'rating_summary.csv', filterSem((await summary()).S, 0, s)); }));
app.get('/api/admin/students.csv', auth('asid'), ah(async (req, res) => { const s = semParam(req); sendCsv(res, s ? `students-sem-${s}.csv` : 'students.csv', filterSem((await summary()).ST, 2, s)); }));

/* ---------- static + errors ---------- */
app.get('/healthz', ah(async (req, res) => {
  try { await col().settings.findOne({}); res.json({ ok: true }); }
  catch (e) { res.status(503).json({ ok: false }); }
}));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use(express.static(path.join(__dirname, 'public'), { dotfiles: 'ignore', index: 'index.html', extensions: ['html'] }));
app.use((req, res) => res.status(404).sendFile(path.join(__dirname, 'public', '404.html')));
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') return res.status(400).json({ error: 'Bad request.' });
  const id = crypto.randomBytes(4).toString('hex');
  console.error(JSON.stringify({ ref: id, time: new Date().toISOString(), method: req.method, path: req.path, error: err.message }));
  res.status(500).json({ error: `Something went wrong on our side (ref ${id}). Please try again, or tell the department office this reference.` });
});
process.on('unhandledRejection', e => console.error(JSON.stringify({ unhandled: String(e && e.message || e) })));

async function seedRosterCsv(settingKey, filename) {
  const { settings, roster } = col();
  if ((await settings.findOne({ k: settingKey }))?.v === '1') return;
  const csvPath = path.join(__dirname, filename);
  if (!fs.existsSync(csvPath)) return;
  const rawLines = fs.readFileSync(csvPath, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (rawLines.length < 2) return;
  const cols = rawLines[0].split(',').map(h => h.trim());
  const lines = rawLines.slice(1);
  for (const l of lines) {
    const parts = l.split(',').map(x => x.trim());
    const row = Object.fromEntries(cols.map((k, i) => [k, parts[i] || '']));
    const prn = (row.prn || '').toLowerCase();
    const name = (row.name || '').replace(/\s+/g, ' ').slice(0, 80);
    const sem = (row.sem || '').toUpperCase();
    if (!prn || !sem) continue;
    const { salt, code_hash } = await hashPasswordRecordAsync(DEFAULT_PASSWORD);
    const extra = {};
    if (row.div) extra.div = row.div;
    if (row.batch) extra.batch = row.batch;
    if (sem === 'CSE-V' && row.pe) extra.pe = row.pe.toUpperCase();
    if (sem === 'CSE-V' && row.oe) extra.oe = row.oe.toUpperCase();
    if (row.courses) extra.courses = row.courses.split('|').map(s => s.trim()).filter(Boolean);
    if (row.excludeCourses) extra.excludeCourses = row.excludeCourses.split('|').map(s => s.trim()).filter(Boolean);
    const insertDoc = { prn, name, salt, code_hash };
    if (sem.startsWith('CSE-')) extra.sem = sem;
    else insertDoc.sem = sem;
    await roster.updateOne(
      { prn },
      {
        $setOnInsert: insertDoc,
        ...(Object.keys(extra).length ? { $set: extra } : {})
      },
      { upsert: true }
    );
  }
  await settings.updateOne({ k: settingKey }, { $set: { k: settingKey, v: '1' } }, { upsert: true });
  log({ event: settingKey, count: lines.length });
}

async function backfillEmptyPasswords() {
  const { roster } = col();
  const missing = await roster.find({ $or: [{ code_hash: '' }, { code_hash: { $exists: false } }] }, { projection: { prn: 1 } }).toArray();
  for (const r of missing) {
    const { salt, code_hash } = await hashPasswordRecordAsync(DEFAULT_PASSWORD);
    await roster.updateOne({ prn: r.prn }, { $set: { salt, code_hash } });
  }
  if (missing.length) log({ event: 'roster_passwords_backfilled', count: missing.length });
}

async function seedDefaultRoster() {
  if (process.env.NODE_ENV === 'test') return;
  await seedRosterCsv('sem3_roster_imported', 'roster-sem3.csv');
  await seedRosterCsv('sem5_roster_imported', 'roster-sem5.csv');
  await seedRosterCsv('ece_sem3_roster_imported', 'roster-ece-sem3.csv');
  await seedRosterCsv('cse_sem1_v2_imported', 'roster-cse-sem1.csv');
  await seedRosterCsv('cse_sem3_v2_imported', 'roster-cse-sem3.csv');
  await seedRosterCsv('cse_sem5_v2_imported', 'roster-cse-sem5.csv');
  await seedRosterCsv('cse_sem7_v2_imported', 'roster-cse-sem7.csv');
  await backfillEmptyPasswords();
}

connect().then(async () => {
  await seedDefaultRoster();
  backup().catch(e => console.error('Backup failed: ' + e.message));
  setInterval(() => backup().catch(e => console.error('Backup failed: ' + e.message)), 24 * 3600e3).unref();
  const port = process.env.PORT === undefined ? 3000 : +process.env.PORT;
  const srv = app.listen(port, () => console.log('Feedback portal running on port ' + srv.address().port));
}).catch(err => {
  console.error('Failed to connect to MongoDB:', err.message);
  process.exit(1);
});
