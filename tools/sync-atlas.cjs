#!/usr/bin/env node
'use strict';
// 可选的独立同步入口；微端本身复用已有的配置请求，不会运行这个程序。
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { readAtlasTables } = require('./decode-config.cjs');
const { createSandbox } = require('./lib/xc-sandbox.cjs');
const { take } = require('./preview-panel.cjs');
const { standalone } = require('./season-atlas.cjs');
const source = 'https://web.sanguosha.com/220/h5_2/res/config/Config_w.sgs';
const output = path.resolve(__dirname, '../dist/山河图赛季图鉴.html');
const merge = new Function(take('xcAtlasMerge','xcAtlasRounds') + '\nreturn xcAtlasMerge;')();

async function synchronize(previous, wasmPath, request = fetch) {
  const headers = {};
  const reusable = previous?.format === 2;
  if (reusable && previous.serverDate && Number.isFinite(Date.parse(previous.serverDate))) {
    headers['If-Modified-Since'] = new Date(previous.serverDate).toUTCString();
  }
  const response = await request(source, {headers, redirect:'error', credentials:'omit', signal:AbortSignal.timeout(30000)});
  if (response.status === 304 && reusable) return merge(previous, previous);
  if (response.status !== 200) throw new Error('官方配置请求返回 HTTP ' + response.status);
  const limit = 24 * 1024 * 1024;
  const parts = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('官方配置大小异常');
    parts.push(chunk);
  }
  const bytes = Buffer.concat(parts);
  if (bytes.readUInt32LE(0) !== 0x04034b50) throw new Error('官方配置格式异常');
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (reusable && previous.sha256 === hash) return merge(previous, previous);
  const files = await readAtlasTables(bytes, wasmPath);
  const { R, B9 } = createSandbox({files});
  const build = new Function(take('xcBuildAtlas') + '\nreturn xcBuildAtlas;')();
  const serverDate = response.headers.get('last-modified');
  const version = serverDate && Number.isFinite(Date.parse(serverDate)) ? new Date(serverDate).toISOString().slice(0,10) : hash.slice(0,12);
  return merge(previous, {...build(R,B9,version), sha256:hash, serverDate});
}

async function main() {
  const wasmPath = process.argv[2] || process.env.XC_AESRESC;
  if (!wasmPath || !fs.existsSync(wasmPath)) throw new Error('请通过参数或 XC_AESRESC 指定已有的本地 aesresc 文件');
  let previous = null;
  if (fs.existsSync(output)) {
    const html = fs.readFileSync(output,'utf8');
    const payload = html.match(/<script type="application\/json" id="catalog">([^<]*)<\/script>/);
    if (!payload) throw new Error('目标不是图鉴导出文件，停止覆盖');
    previous = JSON.parse(payload[1]);
    if (previous.schema !== 1 || !Array.isArray(previous.seasons) || !previous.seasons.length) throw new Error('已有图鉴版本不兼容，停止覆盖');
  }
  const data = await synchronize(previous, wasmPath);
  const page = standalone(data);
  fs.mkdirSync(path.dirname(output),{recursive:true});
  const tmp = output + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(tmp,page,{flag:'wx'});
  // output 固定在工具所属工作区的 dist；临时文件同目录、唯一命名，完整写入后才替换。
  if (path.dirname(tmp) !== path.resolve(__dirname,'../dist') || path.basename(output) !== '山河图赛季图鉴.html') throw new Error('输出目录异常');
  fs.renameSync(tmp,output);
  console.log(data === previous ? '配置未变' : '已同步', data.version, '·', data.seasons.filter(s=>s.id && !s.archived).length, '个主题 ·', output);
}
if (require.main === module) main().catch(error=>{
  console.error('图鉴未更新，保留原文件：' + error.message);
  process.exitCode = 1;
});
module.exports = { synchronize };
