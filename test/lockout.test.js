'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, login, adminLogin } = require('./helpers');

let s;
before(async () => { s = await startServer([['v001', 'V'], ['v002', 'V']]); });
after(async () => { await s.stop(); });

describe('brute-force protection', () => {
  it('locks student login for a PRN after 5 wrong passwords', async () => {
    let last;
    for (let i = 0; i < 6; i++) {
      last = (await s.call('x', '/api/login', { prn: 'v001', password: 'wrong' })).status;
    }
    assert.equal(last, 429);
    assert.equal((await login(s, 'v001')).status, 429);
  });

  it('other students are not affected by one PRN being locked', async () => {
    assert.equal((await login(s, 'v002')).status, 200);
  });

  it('admin login locks after 5 wrong passwords, even for the right one', async () => {
    let last;
    for (let i = 0; i < 6; i++) {
      last = (await s.call('a2', '/api/admin/login', { id: 'admin', password: 'wrong-password-x' })).status;
    }
    assert.equal(last, 429);
    assert.equal((await adminLogin(s)).status, 429);
  });
});
