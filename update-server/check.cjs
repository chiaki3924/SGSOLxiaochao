'use strict';

// 只在各自的临时目录创建合成文件，永远不读取部署数据，也不连接外部地址。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const tmp = path.resolve(os.tmpdir());
const work = fs.mkdtempSync(path.join(tmp, 'xc-update-check-'));
process.env.XC_UPDATE_DATA = path.join(work, '数据 目录');
const { createServer } = require('./server.cjs');
const server = createServer();

function cli(ok, ...args) {
  const ret = spawnSync(process.execPath, [path.join(__dirname, 'release.cjs'), ...args], {
    cwd: work, encoding: 'utf8', timeout: 15000
  });
  if (ret.error) throw ret.error;
  assert.equal(ret.status, ok ? 0 : 1, `${args[0]}: ${ret.stderr}`);
  return ret.stdout;
}
async function check() {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(url, status = 200, options = {}) {
    const res = await fetch(base + url, { redirect: 'error', signal: AbortSignal.timeout(5000), ...options });
    assert.equal(res.status, status, `${options.method || 'GET'} ${url}`);
    return res;
  }
  const read = async () => (await request('/manifest.json')).json();
  const js = Buffer.from('// 本地校验用脚本\n');
  const zip = Buffer.concat([Buffer.from('504b0506', 'hex'), Buffer.alloc(18)]);
  const notes = '更新下载说明\n<说明> & 校验';
  fs.writeFileSync(path.join(work, '测试 文件.js'), js);
  fs.writeFileSync(path.join(work, 'package.zip'), zip);
  fs.writeFileSync(path.join(work, '更新.txt'), notes);
  fs.writeFileSync(path.join(work, 'empty.js'), '');
  assert.match(await (await request('/')).text(), /暂无可下载/);
  assert.equal((await (await request('/healthz')).json()).version, null);
  await request('/manifest.json', 404);
  assert.equal((await request('/', 405, { method: 'POST' })).headers.get('allow'), 'GET, HEAD');
  await request('/server.cjs', 404);
  assert.ok(!fs.existsSync(process.env.XC_UPDATE_DATA));
  console.log('PASS  空目录、回环只读接口与健康检查');
  cli(false, 'publish', 'bad', 'package.zip');
  cli(false, 'publish', '1.0', 'empty.js');
  cli(false, 'publish', '1.0', '更新.txt');
  cli(false, 'publish', '1.0', 'package.zip', 'package.zip');
  cli(true, 'publish', '1.0', '测试 文件.js', 'package.zip', '--notes-file', '更新.txt');
  const first = await read();
  assert.equal(first.version, '1.0');
  assert.equal(first.notes, notes);
  assert.equal(first.files.length, 2);
  const page = await (await request('/')).text();
  assert.ok(page.includes('&lt;说明&gt; &amp; 校验'));
  assert.ok(!page.includes('测试 文件.js'));
  assert.equal((await request('/manifest.json')).headers.get('cache-control'), 'no-store');
  assert.deepEqual(await (await request('/releases/1.0/manifest.json')).json(), first);
  for (const url of ['/', '/manifest.json', '/healthz', '/releases/1.0/manifest.json', ...first.files.map(f => f.url)]) {
    const head = await request(url, 200, { method: 'HEAD' });
    assert.equal(await head.text(), '');
    const body = Buffer.from(await (await request(url)).arrayBuffer());
    assert.equal(Number(head.headers.get('content-length')), body.length);
  }
  for (const f of first.files) {
    const source = f.name.endsWith('.js') ? js : zip;
    assert.equal(f.bytes, source.length);
    assert.equal(f.sha256, createHash('sha256').update(source).digest('hex'));
    assert.equal(f.url, '/releases/1.0/' + f.name);
    assert.ok(page.includes(f.url) && page.includes(f.sha256));
    const response = await request(f.url);
    assert.match(response.headers.get('cache-control'), /immutable/);
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="xiaochao-1.0${path.extname(f.name)}"`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), source);
    await request(f.url, 304, { headers: { 'If-None-Match': response.headers.get('etag') } });
  }
  console.log('PASS  JS + ZIP 发布、中文说明、GET / HEAD、下载内容、SHA-256、ETag');
  cli(false, 'publish', '1.0', 'package.zip');
  cli(true, 'publish', 'v1.1-beta.2', 'package.zip', '--notes', '仅压缩包');
  assert.equal((await read()).files.length, 1);
  await request('/releases/v1.1-beta.2/xiaochao.js', 404);
  cli(true, 'publish', '20261212-01', '测试 文件.js');
  assert.equal((await read()).version, '20261212-01');
  cli(true, 'verify');
  cli(false, 'rollback', '99.99');
  assert.equal((await read()).version, '20261212-01');
  cli(true, 'rollback', '1.0');
  assert.deepEqual(await read(), first);
  assert.match(cli(true, 'list'), /当前 +1\.0 /);
  await request('/releases/20261212-01/xiaochao.js');
  console.log('PASS  单文件发布、拒绝重复版本、回滚、历史下载与实时生效');
  const damaged = path.join(process.env.XC_UPDATE_DATA, 'releases', 'v1.1-beta.2', 'xiaochao.zip');
  fs.writeFileSync(damaged, Buffer.alloc(zip.length));
  cli(false, 'verify', 'v1.1-beta.2');
  cli(false, 'rollback', 'v1.1-beta.2');
  assert.deepEqual(await read(), first);
  console.log('PASS  校验失败时阻止回滚，保留当前版本');
}
check().finally(async () => {
  if (server.listening) await new Promise(resolve => server.close(resolve));
  if (path.dirname(work) === tmp && path.basename(work).startsWith('xc-update-check-')) {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  }
}).catch(e => { console.error(e); process.exitCode = 1; });
