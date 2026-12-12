#!/usr/bin/env node
'use strict';
// 从本地公开配置生成无网络依赖的单页图鉴。浏览器和微端使用相同的构表及查询代码。
const fs = require('node:fs');
const path = require('node:path');
const { createSandbox, DEFAULT_CFG_DIR } = require('./lib/xc-sandbox.cjs');
const { take, slice, build } = require('./preview-panel.cjs');

function assemble(cfgDir = DEFAULT_CFG_DIR, version = '') {
  const { R, B9 } = createSandbox({cfgDir});
  const make = new Function(take('xcBuildAtlas') + '\nreturn xcBuildAtlas;')();
  return make(R, B9, version);
}

function standalone(data) {
  const ui = slice('    const D8 = String.raw' + String.fromCharCode(96), '    ((window["XC"] = new EventTarget()');
  const code = take('xcAtlasPage','xcAtlasView','xcAtlasPlan','xcAtlasRounds','xcAtlasMatches');
  return new Function(ui + '\n' + code + '\nreturn xcAtlasPage;')()(data);
}

if (require.main === module) {
  const args = process.argv.slice(2), panel = args.includes('--panel');
  const [cfgDir, output] = args.filter(arg => !arg.startsWith('--'));
  const version = args.find(arg => arg.startsWith('--version='))?.slice(10) || '';
  const file = path.resolve(output || path.join(__dirname, '..', 'dist', panel ? '山河图浮窗预览.html' : '山河图赛季图鉴-本地.html'));
  if (path.extname(file).toLowerCase() !== '.html') throw new Error('输出文件应为 HTML');
  const data = assemble(cfgDir, version);
  const html = panel ? build(data) : standalone(data);
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file, html, 'utf8');
  console.table(data.seasons.map(s => ({主题:s.name, 开放期:s.rounds.length, 关卡地点:s.cities.length, 奇遇:s.adventures.length, 战斗:s.fights.length, 节点:s.tree.length})));
  console.log('已导出', file);
}
module.exports = { assemble, standalone };
