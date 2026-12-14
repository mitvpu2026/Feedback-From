'use strict';
const http = require('http');
const dns = require('dns').promises;

const TARGET_HOST = process.env.UPSTREAM_HOST || 'app';
const TARGET_PORT = Number(process.env.UPSTREAM_PORT || 3000);
const LISTEN_PORT = Number(process.env.PORT || 80);

const agent = new http.Agent({ keepAlive: true, maxSockets: 256, maxFreeSockets: 64 });
let backends = [TARGET_HOST];
let idx = 0;

async function refreshBackends() {
  try {
    const addrs = await dns.lookup(TARGET_HOST, { all: true, family: 4 });
    if (addrs.length) backends = addrs.map(a => a.address);
  } catch { /* keep last known backends */ }
}
refreshBackends();
setInterval(refreshBackends, 5000).unref();

const server = http.createServer((req, res) => {
  const host = backends[idx++ % backends.length];
  const headers = { ...req.headers };
  const remoteIp = req.socket.remoteAddress || '';
  headers['x-forwarded-for'] = headers['x-forwarded-for'] ? `${headers['x-forwarded-for']}, ${remoteIp}` : remoteIp;
  headers['x-real-ip'] = headers['x-real-ip'] || remoteIp;
  headers['x-forwarded-proto'] = headers['x-forwarded-proto'] || 'http';

  const proxyReq = http.request({ host, port: TARGET_PORT, path: req.url, method: req.method, headers, agent }, proxyRes => {
    res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
    proxyRes.pipe(res);
  });
  proxyReq.setTimeout(30000, () => proxyReq.destroy(new Error('Upstream timeout')));
  proxyReq.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end('{"error":"Bad gateway."}');
  });
  req.pipe(proxyReq);
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.listen(LISTEN_PORT, () => console.log(`Load balancer listening on ${LISTEN_PORT} -> ${TARGET_HOST}:${TARGET_PORT}`));
