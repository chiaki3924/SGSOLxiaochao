'use strict';

const fs = require('node:fs');
const http = require('node:http');
const { pipeline } = require('node:stream/promises');
const store = require('./store.cjs');
const render = require('./page.cjs');

const json = 'application/json; charset=utf-8';
const html = 'text/html; charset=utf-8';
const immutable = 'public, max-age=31536000, immutable';
const route = /^\/releases\/([a-z0-9.-]{1,64})\/(manifest\.json|xiaochao\.(?:zip|js))$/;

async function handle(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const head = req.method === 'HEAD';
  function send(status, body, type = json) {
    const text = type === json ? JSON.stringify(body, null, 2) + '\n' : body;
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(text) });
    res.end(head ? undefined : text);
  }
  const missing = () => send(404, { error: 'not_found' });
  if (req.method !== 'GET' && !head) {
    res.setHeader('Allow', 'GET, HEAD');
    return send(405, { error: 'method_not_allowed' });
  }
  const pathname = req.url.split('?', 1)[0];
  if (pathname === '/' || pathname === '/manifest.json' || pathname === '/healthz') {
    const release = store.current();
    if (pathname === '/healthz') return send(200, { ok: true, version: release?.version || null });
    if (pathname === '/') return send(200, render(release), html);
    return release ? send(200, release) : send(404, { error: 'no_release' });
  }
  const match = route.exec(pathname);
  if (!match) return missing();
  const [, version, name] = match;
  try { store.checkVersion(version); } catch { return missing(); }
  let release;
  try { release = store.readVersion(version); }
  catch (e) { if (e.code === 'ENOENT') return missing(); throw e; }
  if (name === 'manifest.json') {
    res.setHeader('Cache-Control', immutable);
    return send(200, release);
  }
  const file = release.files.find(f => f.name === name);
  if (!file) return missing();
  const etag = `"${file.sha256}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', immutable);
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304);
    return res.end();
  }
  res.writeHead(200, {
    'Content-Type': name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream',
    'Content-Disposition': `attachment; filename="xiaochao-${version}${name.slice(8)}"`,
    'Content-Length': file.bytes
  });
  if (head) return res.end();
  await pipeline(fs.createReadStream(store.filePath(version, name)), res);
}
function createServer() {
  return http.createServer((req, res) => {
    handle(req, res).catch(err => {
      if (res.destroyed) return;
      console.error('读取发布数据失败，', err.message);
      if (res.headersSent) return res.destroy();
      res.writeHead(503, { 'Content-Type': json, 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : '{"error":"release_unavailable"}\n');
    });
  });
}
if (require.main === module) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 8790);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('PORT 应为 1 至 65535 之间的端口号');
    process.exitCode = 1;
  } else {
    const server = createServer();
    server.on('error', err => {
      console.error('启动失败，请检查监听地址与端口。', err.message);
      process.exitCode = 1;
    });
    server.listen(port, host, () => {
      console.log(`小抄更新服务已启动  http://${host.includes(':') ? `[${host}]` : host}:${port}/`);
      console.log('发布数据目录  ' + store.root);
      console.log('按 Ctrl+C 停止。发布或回滚后无需重启。');
    });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
  }
}
module.exports = { createServer };
