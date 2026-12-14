'use strict';
const { startServer, login, answers } = require('./helpers');
const N = +process.env.LOAD_N || 150;
const CONC = 25;
const pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
const timed = async fn => { const t = performance.now(); const r = await fn(); return [performance.now() - t, r]; };

(async () => {
  const prns = Array.from({ length: N }, (_, i) => 'load' + String(i).padStart(4, '0'));
  const s = await startServer(prns.map(p => [p, 'V']));
  const probes = [];
  let probing = true;
  (async () => {
    while (probing) {
      probes.push((await timed(() => s.call('probe', '/healthz')))[0]);
      await new Promise(r => setTimeout(r, 25));
    }
  })();

  const run = async (name, fn) => {
    const lat = [], fails = [];
    let i = 0;
    await Promise.all(Array.from({ length: CONC }, async () => {
      while (i < prns.length) {
        const p = prns[i++];
        const [ms, r] = await timed(() => fn(p));
        lat.push(ms);
        if (r.status !== 200) fails.push(r.status);
      }
    }));
    console.log(`${name.padEnd(8)} n=${lat.length}  p50=${pct(lat, .5).toFixed(0)}ms  p95=${pct(lat, .95).toFixed(0)}ms  max=${Math.max(...lat).toFixed(0)}ms  failures=${fails.length}`);
    return fails.length;
  };

  let bad = 0;
  bad += await run('login', p => login(s, p));
  bad += await run('submit', p => s.call(p, '/api/submit', { course: 'SC3211', answers: answers(4), comment: '' }));
  probing = false;
  await new Promise(r => setTimeout(r, 60));
  const hp95 = pct(probes, .95);
  console.log(`healthz  probes=${probes.length}  p95=${hp95.toFixed(0)}ms  max=${Math.max(...probes).toFixed(0)}ms  (event loop stays responsive if p95 < 250ms)`);
  await s.stop();
  if (bad || hp95 > 250) { console.error('LOAD TEST FAILED'); process.exit(1); }
  console.log('Load test passed.');
})();
