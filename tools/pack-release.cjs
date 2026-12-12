#!/usr/bin/env node
'use strict';
// Windows 自带的 bsdtar 可直接按文件清单创建 ZIP，无需复制或遍历游戏安装目录。
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const patch = process.argv.includes('--patch');
const dry = process.argv.includes('--dry');
const files = patch
  ? ['bilibili.js', 'main.js', 'index_wd.html', 'script/electron_frame.js', 'res/0.png']
  : fs.readFileSync(path.join(__dirname, 'official-app-files.txt'), 'utf8').trim().split(/\r?\n/)
      .filter(name => !['.DS_Store', '.vscode/launch.json', 'README.md', 'mycer.pfx', 'mycert.pfx'].includes(name));

function checkFile(name) {
  assert(/^[\w./@-]+$/.test(name) && !name.split('/').some(part => !part || part.startsWith('.')), name);
  assert(!/(?:\.(?:log|pfx|pem|p12|key|jks|tmp)|(?:^|\/)(?:accounts|config)\.json)$/i.test(name), name);
  const file = path.join(root, name);
  assert.equal(fs.realpathSync(file), file, `路径包含链接 ${name}`);
  assert(fs.lstatSync(file).isFile(), name);
}

const entries = ['README.md', ...files.map(name => `app/${name}`)];
assert.equal(new Set(entries).size, entries.length);
entries.forEach(checkFile);
const date = new Date();
const stamp = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('');
const dir = path.join(root, 'dist');
const target = path.join(dir, `SGSOLxiaochao-${patch ? 'patch' : 'app'}-${stamp}.zip`);
console.log(`[pack] ${files.length} 个客户端文件和 README.md → ${target}`);
if (dry) process.exit(0);

fs.mkdirSync(dir, { recursive: true });
assert.equal(fs.realpathSync(dir), dir);
const temp = path.join(dir, `.stage-${randomUUID()}.zip`);
const tar = process.platform === 'win32' ? 'tar.exe' : 'bsdtar';
const run = args => execFileSync(tar, args, { cwd: root, encoding: 'utf8' });
try {
  run(['-acf', temp, ...entries]);
  const packed = run(['-tf', temp]).trim().split(/\r?\n/);
  assert.deepEqual(packed.sort(), entries.sort(), 'ZIP 文件清单不一致');
  const hash = createHash('sha256').update(fs.readFileSync(temp)).digest('hex');
  fs.renameSync(temp, target);
  console.log(`[pack] SHA-256 ${hash}`);
} finally {
  if (fs.existsSync(temp)) fs.unlinkSync(temp);
}
