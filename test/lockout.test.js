'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, login, adminLogin } = require('./helpers');

let s;
before(async () => { s = await startServer([['v001', 'V'], ['v002', 'V']]); });
after(async () => { await s.stop(); });

describe('brute-force protection', () => {
  it('locks OTP requests for an email after 5 requests', async () => {
    let last;
    for (let i = 0; i < 6; i++) {
      last = (await s.call('x', '/api/login/request-otp', {
        email: 'v001@example.com',
        prn: 'v001',
        name: 'Test Student',
        sem: 'V'
      })).status;
    }
    assert.equal(last, 429);
  });

  it('other students are not affected by one email being locked', async () => {
    assert.equal((await login(s, 'v002')).status, 200);
  });

  it('locks OTP verification after 5 wrong attempts', async () => {
    const r = await s.call('v003', '/api/login/request-otp', {
      email: 'v003@example.com',
      prn: 'v003',
      name: 'Third Student',
      sem: 'V'
    });
    assert.equal(r.status, 200);
    let last;
    for (let i = 0; i < 6; i++) {
      last = (await s.call('v003', '/api/login/verify-otp', { email: 'v003@example.com', otp: '000000' })).status;
    }
    assert.equal(last, 401);
    assert.equal((await s.call('v003', '/api/login/verify-otp', { email: 'v003@example.com', otp: r.body.devOtp })).status, 401);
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
