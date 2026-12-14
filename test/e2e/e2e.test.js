'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { startServer, ADMIN_ID, ADMIN_PW } = require('../helpers');

let s, browser;
const exe = process.env.CHROME_PATH || undefined;
before(async () => {
  s = await startServer(['a', 'b', 'c', 'd'].map(x => ['e2e-' + x, 'V']));
  browser = await chromium.launch({ executablePath: exe });
});
after(async () => {
  if (browser) await browser.close();
  await s.stop();
});

async function page(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, bypassCSP: true, ...opts });
  const pg = await ctx.newPage();
  pg.errors = [];
  pg.on('pageerror', e => pg.errors.push(e.message));
  pg.on('requestfailed', r => pg.errors.push('FAILED ' + r.url()));
  pg.on('response', r => { if (r.status() >= 500) pg.errors.push('5xx ' + r.url()); });
  return pg;
}

async function signIn(pg, prn) {
  await pg.goto(s.base);
  await pg.fill('#email', `${prn}@example.com`);
  await pg.fill('#prn', prn);
  await pg.fill('#name', 'Test Student');
  await pg.selectOption('#sem', 'V');
  await pg.click('#go1');
  await pg.waitForSelector('#otp');
  const noticeText = await pg.innerText('.notice');
  const m = noticeText.match(/Dev OTP:\s*(\d{6})/);
  assert.ok(m, 'Dev OTP should be shown in test mode');
  await pg.fill('#otp', m[1]);
  await pg.click('#go1');
  await pg.waitForSelector('.cl');
}

const fillAll = async pg => {
  for (let i = 0; i < 21; i++) await pg.check(`input[name=q${i}][value="${1 + (i % 5)}"]`, { force: true });
};

const axeScan = async (pg, label) => {
  await pg.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  const r = await pg.evaluate(() => axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }));
  const bad = r.violations.filter(v => ['serious', 'critical'].includes(v.impact));
  assert.equal(bad.length, 0, `${label}: ` + bad.map(v => `${v.id} (${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join('; ')})`).join(' | '));
};

describe('student flow', () => {
  it('validates the sign-in form and rejects a wrong OTP with a clear message', async () => {
    const pg = await page();
    await pg.goto(s.base);
    await pg.click('#go1');
    assert.match(await pg.innerText('#e1'), /valid email/);
    await pg.fill('#email', 'e2e-a@example.com');
    await pg.fill('#prn', 'e2e-a');
    await pg.fill('#name', 'Test Student');
    await pg.selectOption('#sem', 'V');
    await pg.click('#go1');
    await pg.waitForSelector('#otp');
    await pg.fill('#otp', '000000');
    await pg.click('#go1');
    await pg.waitForSelector('#e1:has-text("Invalid")');
    assert.deepEqual(pg.errors.filter(e => !/40[13]/.test(e)), []);
  });

  it('shows onboarding, flags unanswered questions, then submits and marks the course done', async () => {
    const pg = await page();
    await signIn(pg, 'e2e-b');
    assert.match(await pg.innerText('.steps'), /Pick a course/);
    await pg.click('button[data-c=SC3211]');
    await pg.waitForSelector('#sub');
    await pg.click('#sub');
    assert.match(await pg.innerText('#m'), /21 questions still unanswered/);
    assert.equal(await pg.locator('.qr.miss').count(), 21);
    await fillAll(pg);
    assert.match(await pg.innerText('#pt'), /21 of 21/);
    await pg.fill('#cm', 'e2e comment');
    assert.match(await pg.innerText('#cc'), /11 \/ 1000/);
    await pg.click('#sub');
    await pg.waitForSelector('.ok');
    assert.match(await pg.innerText('.ok'), /Cyber Security.*submitted/);
    assert.match(await pg.innerText('button[data-c=SC3211] .st'), /Submitted/);
    await pg.click('button[data-c=SC3211]');
    assert.match(await pg.innerText('#form'), /already submitted/);
    assert.deepEqual(pg.errors, []);
  });

  it('session survives a reload and sign out ends it', async () => {
    const pg = await page();
    await signIn(pg, 'e2e-c');
    await pg.reload();
    await pg.waitForSelector('.cl');
    await pg.click('#out');
    await pg.waitForSelector('#go1');
    await pg.reload();
    await pg.waitForSelector('#go1');
  });

  it('deletes the account from the UI after confirmation', async () => {
    const pg = await page();
    await signIn(pg, 'e2e-a');
    await pg.click('#del');
    await pg.waitForSelector('#dy');
    await pg.click('#dn');
    await pg.waitForSelector('.steps');
    await pg.click('#del');
    await pg.click('#dy');
    await pg.waitForSelector('#go1');
    assert.match(await pg.innerText('.notice'), /deleted/);
  });
});

describe('responsive layout', () => {
  for (const [name, w, h] of [['phone', 360, 740], ['tablet', 768, 1024]]) {
    it(`no horizontal scrolling on ${name}`, async () => {
      const pg = await page({ viewport: { width: w, height: h } });
      const overflow = async () => pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await pg.goto(s.base);
      assert.ok((await overflow()) <= 0, 'sign-in');
      await signIn(pg, 'e2e-d');
      assert.ok((await overflow()) <= 0, 'course list');
      await pg.click('button[data-c=SC3311]');
      await pg.waitForSelector('#sub');
      assert.ok((await overflow()) <= 0, 'rating form');
      const tap = await pg.evaluate(() => Math.min(...[...document.querySelectorAll('.sc span')].map(e => e.getBoundingClientRect().width)));
      assert.ok(tap >= 32, 'rating buttons at least 32px wide: ' + tap);
    });
  }
});

describe('accessibility (WCAG 2.1 AA, serious and critical issues)', () => {
  it('sign-in, course list, rating form', async () => {
    const pg = await page();
    await pg.goto(s.base);
    await axeScan(pg, 'sign-in');
    await signIn(pg, 'e2e-b');
    await axeScan(pg, 'course list');
    await pg.click('button[data-c=SC3311]');
    await pg.waitForSelector('#sub');
    await axeScan(pg, 'rating form');
    await pg.click('#sub');
    await axeScan(pg, 'rating form with errors');
  });

  it('admin screens and static pages', async () => {
    const pg = await page();
    await pg.goto(s.base);
    await pg.click('#tA');
    await axeScan(pg, 'admin sign-in');
    await pg.fill('#aid', ADMIN_ID);
    await pg.fill('#pw', ADMIN_PW);
    await pg.click('#go');
    await pg.waitForSelector('.who');
    await axeScan(pg, 'admin');
    for (const p of ['/privacy', '/terms', '/no-such-page']) {
      await pg.goto(s.base + p);
      await axeScan(pg, p);
    }
  });
});
