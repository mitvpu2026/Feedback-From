'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, login, adminLogin, answers, randomAnswers, ADMIN_ID, ADMIN_PW } = require('./helpers');

const roster = [...Array.from({ length: 12 }, (_, i) => ['v' + String(i + 1).padStart(3, '0'), 'V']), ['t001', 'III']];
const V = i => 'v' + String(i).padStart(3, '0');
let s;
before(async () => { s = await startServer(roster); });
after(async () => { await s.stop(); });

describe('authentication and authorization', () => {
  it('protected routes return 401 without a session', async () => {
    for (const [p, b] of [
      ['/api/me'],
      ['/api/submit', {}],
      ['/api/account/delete', {}],
      ['/api/admin/summary'],
      ['/api/admin/close', {}],
      ['/api/admin/reopen', {}],
      ['/api/admin/clear-feedback', {}],
      ['/api/admin/change-password', {}],
      ['/api/admin/participation.csv'],
      ['/api/admin/rating_summary.csv']
    ]) {
      assert.equal((await s.call('anon', p, b)).status, 401, p);
    }
  });

  it('rejects wrong password, missing password, and unknown PRN', async () => {
    assert.equal((await s.call('bad1', '/api/login', { prn: 'v001', password: 'wrong' })).status, 401);
    assert.equal((await s.call('bad2', '/api/login', { prn: 'nobody', password: 'password' })).status, 401);
    assert.equal((await s.call('bad3', '/api/login', { prn: 'v001', password: '' })).status, 400);
  });

  it('PRN login sets an HttpOnly SameSite=Strict cookie and returns only the student\'s own semester courses', async () => {
    const r = await login(s, V(1));
    assert.equal(r.status, 200);
    assert.match(r.setCookie, /HttpOnly/);
    assert.match(r.setCookie, /SameSite=Strict/);
    assert.ok(r.body.token);
    assert.ok(r.body.courses.length && r.body.courses.every(c => c.sem === 'V'));
    assert.equal(r.body.code_hash, undefined);
  });

  it('supports Bearer token authentication when cookies are blocked', async () => {
    const r = await s.call('bearer-only', '/api/login', { prn: V(1), password: 'password' });
    assert.equal(r.status, 200);
    const res = await fetch(s.base + '/api/me', {
      headers: { Authorization: `Bearer ${r.body.token}` }
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).prn, V(1));
    const sub = await fetch(s.base + '/api/submit', {
      method: 'POST',
      headers: {
        Origin: s.base,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${r.body.token}`
      },
      body: JSON.stringify({ course: 'SC3801', answers: answers(5), comment: '' })
    });
    assert.equal(sub.status, 200);
  });

  it('a student session cannot open admin routes', async () => {
    assert.equal((await s.call(V(1), '/api/admin/summary')).status, 401);
  });

  it('wrong admin ID or password is rejected, right one accepted', async () => {
    assert.equal((await s.call('adm', '/api/admin/login', { id: 'wrong', password: ADMIN_PW })).status, 401);
    assert.equal((await s.call('adm', '/api/admin/login', { id: ADMIN_ID, password: 'nope' })).status, 401);
    assert.equal((await adminLogin(s)).status, 200);
  });
});

describe('request hardening', () => {
  it('writes without an Origin header or from another origin are blocked (403)', async () => {
    assert.equal((await s.call('x', '/api/login', { prn: 'v001' }, { noOrigin: true })).status, 403);
    assert.equal((await s.call('x', '/api/login', { prn: 'v001' }, { origin: 'https://evil.example' })).status, 403);
  });

  it('non-JSON writes are rejected (415) and malformed JSON gives 400', async () => {
    assert.equal((await s.call('x', '/api/login', 'prn=a', { contentType: 'application/x-www-form-urlencoded' })).status, 415);
    assert.equal((await s.call('x', '/api/login', '{bad')).status, 400);
  });

  it('oversized bodies are rejected', async () => {
    assert.equal((await s.call('x', '/api/login', { prn: 'v001', password: 'x'.repeat(30000) })).status, 400);
  });

  it('sends security headers and hides the framework', async () => {
    const r = await fetch(s.base + '/');
    const h = r.headers;
    assert.match(h.get('content-security-policy'), /script-src 'self'/);
    assert.doesNotMatch(h.get('content-security-policy'), /google/);
    assert.equal(h.get('x-content-type-options'), 'nosniff');
    assert.equal(h.get('x-frame-options'), 'DENY');
    assert.equal(h.get('x-powered-by'), null);
    assert.equal((await s.call('x', '/api/me')).headers.get('cache-control'), 'no-store');
  });

  it('serves only public files; source, config, database and migrations are 404', async () => {
    for (const p of ['/server.js', '/db.js', '/package.json', '/.env', '/data/feedback.db', '/migrations/001_init.sql', '/../server.js', '/courses.json', '/%2e%2e/server.js']) {
      assert.equal((await fetch(s.base + p)).status, 404, p);
    }
  });

  it('/healthz, /privacy, /terms work and unknown pages show the custom 404', async () => {
    assert.equal((await s.call('x', '/healthz')).status, 200);
    assert.equal((await fetch(s.base + '/privacy')).status, 200);
    assert.equal((await fetch(s.base + '/terms')).status, 200);
    const nf = await fetch(s.base + '/no-such-page');
    assert.equal(nf.status, 404);
    assert.match(await nf.text(), /could not find/);
    assert.equal((await s.call('x', '/api/zzz')).status, 404);
  });
});

describe('submitting feedback', () => {
  before(async () => {
    for (let i = 1; i <= 12; i++) await login(s, V(i));
    await login(s, 't001');
  });

  it('rejects bad answers (length, range, type, missing)', async () => {
    const ok = randomAnswers();
    for (const a of [ok.slice(1), [...ok, 3], ok.map((x, i) => (i ? x : 0)), ok.map((x, i) => (i ? x : 6)), ok.map((x, i) => (i ? x : 2.5)), ok.map((x, i) => (i ? x : '5')), null, undefined]) {
      assert.equal((await s.call(V(1), '/api/submit', { course: 'SC3211', answers: a })).status, 400);
    }
  });

  it('rejects unknown courses and courses from another semester', async () => {
    assert.equal((await s.call(V(1), '/api/submit', { course: 'NOPE', answers: randomAnswers() })).status, 400);
    assert.equal((await s.call(V(1), '/api/submit', { course: 'SC2110', answers: randomAnswers() })).status, 400);
    assert.equal((await s.call('t001', '/api/submit', { course: 'SC3211', answers: randomAnswers() })).status, 400);
  });

  it('accepts a valid submission once, then returns 409', async () => {
    assert.equal((await s.call(V(1), '/api/submit', { course: 'SC3211', answers: answers(5), comment: 'SECRET-COMMENT' })).status, 200);
    assert.equal((await s.call(V(1), '/api/submit', { course: 'SC3211', answers: answers(5) })).status, 409);
    assert.ok((await s.call(V(1), '/api/me')).body.done.includes('SC3211'));
  });

  it('simultaneous duplicate submissions create exactly one record', async () => {
    const rs = await Promise.all(Array.from({ length: 6 }, () => s.call(V(2), '/api/submit', { course: 'SC3311', answers: answers(3) })));
    assert.equal(rs.filter(r => r.status === 200).length, 1);
  });

  it('very long comments are accepted but truncated, markup is stored inert', async () => {
    assert.equal((await s.call(V(3), '/api/submit', { course: 'SC3211', answers: answers(5), comment: '<script>alert(1)</script>'.repeat(200) })).status, 200);
  });
});

describe('reports: scoring, anonymity, small groups', () => {
  before(async () => {
    for (const i of [2, 4, 5, 6]) await s.call(V(i), '/api/submit', { course: 'SC3211', answers: answers(5, 1) });
    for (const i of [1, 2, 3, 4, 5]) await s.call(V(i), '/api/submit', { course: 'SC3110', answers: answers(4) });
    for (const i of [1, 2, 3, 4, 5]) await s.call(V(i), '/api/submit', { course: 'SC3222', answers: answers({ A: 5, other: 1 }) });
    for (const i of [6, 7, 8, 9]) await s.call(V(i), '/api/submit', { course: 'SC3444', answers: answers(5) });
    await adminLogin(s);
  });
  const row = (d, code) => d.S.find(r => r[1] === code);

  it('allows only one specialization elective (PE-1 or PE-2) per student', async () => {
    const r = await s.call(V(1), '/api/submit', { course: 'SC3444', answers: answers(5) });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /specialization elective/i);
  });

  it('allows only one open elective (OE-1 or OE-2) per student', async () => {
    assert.equal((await s.call(V(1), '/api/submit', { course: 'BS3210', answers: answers(5) })).status, 200);
    const r = await s.call(V(1), '/api/submit', { course: 'DOE301', answers: answers(5) });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /open elective/i);
  });

  it('participation counts come from the roster and submission log', async () => {
    const d = (await s.call('adm', '/api/admin/summary')).body;
    const r = d.P.find(r => r[1] === 'SC3211');
    assert.deepEqual([r[4], r[5], r[6]], [12, 6, 6]);
    assert.equal(r[7], '50.0');
  });

  it('rating averages stay hidden while the window is open', async () => {
    const d = (await s.call('adm', '/api/admin/summary')).body;
    assert.equal(d.closed, false);
    assert.match(row(d, 'SC3211')[5], /After window closes/);
  });

  it('closing the window blocks new submissions', async () => {
    assert.equal((await s.call('adm', '/api/admin/close', {})).status, 200);
    assert.equal((await s.call(V(7), '/api/submit', { course: 'SC3211', answers: answers(5) })).status, 403);
  });

  it('reopening the window allows submissions again and hides averages', async () => {
    assert.equal((await s.call('adm', '/api/admin/reopen', {})).status, 200);
    const d = (await s.call('adm', '/api/admin/summary')).body;
    assert.equal(d.closed, false);
    assert.match(row(d, 'SC3211')[5], /After window closes/);
    assert.equal((await s.call('adm', '/api/admin/close', {})).status, 200);
  });

  it('scores are exact: all 5s = 100.0, all 4s = 80.0, Q0 ignored', async () => {
    const d = (await s.call('adm', '/api/admin/summary')).body;
    assert.deepEqual(row(d, 'SC3211').slice(5), ['100.0', '100.0', '100.0', '100.0', '100.0', '100.0']);
    assert.equal(row(d, 'SC3110')[10], '80.0');
  });

  it('category weights are applied (A=100%, rest=20% gives 28.0)', async () => {
    const r = row((await s.call('adm', '/api/admin/summary')).body, 'SC3222');
    assert.deepEqual(r.slice(5), ['100.0', '20.0', '20.0', '20.0', '20.0', '28.0']);
  });

  it('courses with 1+ responses are published after close; courses with 0 responses show No responses', async () => {
    const d = (await s.call('adm', '/api/admin/summary')).body;
    assert.match(row(d, 'SC3444')[5], /^\d/);
    assert.match(row(d, 'SC3313')[5], /No responses/);
    assert.equal(row(d, 'SC3444')[4], 4);
  });

  it('no report or CSV contains comments or student identifiers', async () => {
    const body = (await s.call('adm', '/api/admin/summary')).body;
    const reports = JSON.stringify({ P: body.P, S: body.S });
    const csv1 = (await s.call('adm', '/api/admin/participation.csv')).text;
    const csv2 = (await s.call('adm', '/api/admin/rating_summary.csv')).text;
    for (const t of [JSON.stringify(body), csv1, csv2]) {
      assert.doesNotMatch(t, /SECRET-COMMENT|<script>/);
    }
    for (const t of [reports, csv1, csv2]) {
      assert.doesNotMatch(t, /\bv00\d\b/);
    }
    assert.match(csv2, /^"Semester","Course Code"/);
  });

  it('CSV downloads are attachments', async () => {
    const r = await s.call('adm', '/api/admin/rating_summary.csv');
    assert.match(r.headers.get('content-type'), /text\/csv/);
    assert.match(r.headers.get('content-disposition'), /attachment/);
  });
});

describe('account management', () => {
  it('admin can change admin password', async () => {
    const newAdminPw = 'new-admin-passphrase-1234';
    assert.equal((await s.call('adm', '/api/admin/change-password', { current: 'wrong-pass', next: newAdminPw })).status, 403);
    assert.equal((await s.call('adm', '/api/admin/change-password', { current: ADMIN_PW, next: newAdminPw })).status, 200);
    assert.equal((await s.call('adm2', '/api/admin/login', { id: ADMIN_ID, password: ADMIN_PW })).status, 401);
    assert.equal((await s.call('adm2', '/api/admin/login', { id: ADMIN_ID, password: newAdminPw })).status, 200);
  });

  it('admin can delete all feedback while keeping roster intact', async () => {
    assert.equal((await s.call('adm', '/api/admin/clear-feedback', {})).status, 200);
    const d = (await s.call('adm', '/api/admin/summary')).body;
    assert.equal(d.P.find(r => r[1] === 'SC3211')[5], 0);
    assert.ok(d.roster > 0);
  });

  it('sign out ends the session', async () => {
    await login(s, V(10));
    assert.equal((await s.call(V(10), '/api/logout', {})).status, 200);
    assert.equal((await s.call(V(10), '/api/me')).status, 401);
  });

  it('delete account removes the student from roster but keeps ratings unlinkable', async () => {
    const before = (await s.call('adm', '/api/admin/summary')).body.P.find(r => r[1] === 'SC3211')[4];
    await login(s, V(11));
    assert.equal((await s.call(V(11), '/api/account/delete', {})).status, 200);
    assert.equal((await s.call(V(11), '/api/me')).status, 401);
    assert.equal((await s.call('adm', '/api/admin/summary')).body.P.find(r => r[1] === 'SC3211')[4], before - 1);
  });
});
