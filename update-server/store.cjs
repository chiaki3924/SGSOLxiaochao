'use strict';

// 版本目录只写一次。服务只读取明确列入版本清单的文件。
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const data = process.env.XC_UPDATE_DATA;
if (data && !path.isAbsolute(data)) throw new Error('XC_UPDATE_DATA 必须是绝对路径');
const root = path.resolve(data || path.join(__dirname, 'data'));
const releases = path.join(root, 'releases');
const pointer = path.join(root, 'current.json');
const versionRE = /^v?[0-9]+(?:\.[0-9]+)*(?:-[a-z0-9]+(?:[.-][a-z0-9]+)*)?$/;
const names = ['xiaochao.zip', 'xiaochao.js'];

function checkVersion(version) {
  if (typeof version !== 'string' || version.length > 64 || !versionRE.test(version)) {
    throw new Error('版本号格式应为 1.2.3、v1.2.3-beta.1 或 20261212-01 等，最多 64 个字符');
  }
  return version;
}
function entry(file, directory = false) {
  const stat = fs.lstatSync(file);
  if (!(directory ? stat.isDirectory() : stat.isFile())) throw new Error('需要真实的常规文件或目录，不能使用链接');
  return stat;
}
function readJson(file) {
  if (entry(file).size > 65536) throw new Error('清单文件过大');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o644 });
}
function filePath(version, name) {
  if (!names.includes(name)) throw new Error('未知的发布文件');
  return path.join(releases, checkVersion(version), name);
}
function readVersion(version) {
  const dir = path.join(releases, checkVersion(version));
  entry(root, true);
  entry(releases, true);
  entry(dir, true);
  const m = readJson(path.join(dir, 'manifest.json'));
  if (m.schema !== 1 || m.version !== version || typeof m.notes !== 'string' || m.notes.length > 8000 ||
      typeof m.publishedAt !== 'string' || new Date(m.publishedAt).toISOString() !== m.publishedAt ||
      !Array.isArray(m.files) || !m.files.length || m.files.length > 2) throw new Error('版本清单无效');
  const seen = new Set();
  const files = m.files.map(({ name, bytes, sha256, url }) => {
    if (!names.includes(name) || seen.has(name) || url !== `/releases/${version}/${name}` ||
        !Number.isSafeInteger(bytes) || bytes <= 0 || entry(filePath(version, name)).size !== bytes ||
        typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('版本文件与清单不一致');
    seen.add(name);
    return { name, bytes, sha256, url };
  });
  return { schema: 1, version, publishedAt: m.publishedAt, notes: m.notes, files };
}
function current() {
  let ref;
  try { ref = readJson(pointer); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  return readVersion(ref.version);
}
function versions() {
  if (!fs.existsSync(releases)) return [];
  entry(root, true);
  entry(releases, true);
  return fs.readdirSync(releases, { withFileTypes: true })
    .filter(item => item.isDirectory() && versionRE.test(item.name)).map(item => item.name).sort();
}
async function digest(file) {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), new Writable({
    write(chunk, _encoding, done) { hash.update(chunk); done(); }
  }));
  return hash.digest('hex');
}
async function verify(version) {
  const manifest = readVersion(version);
  for (const file of manifest.files) {
    if (await digest(filePath(version, file.name)) !== file.sha256) throw new Error(`${version} 的 ${file.name} 校验失败`);
  }
  return manifest;
}
function activate(version) {
  const temp = path.join(root, `.current-${randomUUID()}.tmp`);
  writeJson(temp, { version });
  try { fs.renameSync(temp, pointer); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
async function rollback(version) {
  const manifest = await verify(version);
  activate(version);
  return manifest;
}
async function publish(version, inputs, notes = '') {
  checkVersion(version);
  if (!inputs.length || inputs.length > 2) throw new Error('请指定 1 个 .zip 和/或 1 个 .js 文件');
  if (typeof notes !== 'string' || notes.length > 8000) throw new Error('更新说明最多 8000 个字符');
  const inputMap = new Map();
  for (const file of inputs) {
    const ext = path.extname(file).toLowerCase();
    const name = 'xiaochao' + ext;
    if (!names.includes(name) || inputMap.has(name)) throw new Error('仅接受 .js 或 .zip，每类最多一个');
    if (entry(file).size <= 0) throw new Error('不能发布空文件');
    inputMap.set(name, file);
  }
  fs.mkdirSync(root, { recursive: true });
  entry(root, true);
  fs.mkdirSync(releases, { recursive: true });
  entry(releases, true);
  const destination = path.join(releases, version);
  if (fs.existsSync(destination)) throw new Error('版本已存在，不能覆盖。请更换版本号或使用 rollback');
  const stage = fs.mkdtempSync(path.join(releases, '.publish-'));
  let installed = false;
  try {
    const files = [];
    for (const name of names) {
      if (!inputMap.has(name)) continue;
      const copy = path.join(stage, name);
      fs.copyFileSync(inputMap.get(name), copy, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(copy, 0o644);
      const bytes = entry(copy).size;
      if (bytes <= 0) throw new Error('不能发布空文件');
      files.push({ name, bytes, sha256: await digest(copy), url: `/releases/${version}/${name}` });
    }
    const manifest = { schema: 1, version, publishedAt: new Date().toISOString(), notes, files };
    writeJson(path.join(stage, 'manifest.json'), manifest);
    fs.chmodSync(stage, 0o755);
    fs.renameSync(stage, destination);
    installed = true;
    activate(version);
    return manifest;
  } finally {
    // 只移除本次 mkdtemp 创建、尚未提交的暂存目录。绝不删除已发布版本。
    if (!installed && path.dirname(stage) === releases && path.basename(stage).startsWith('.publish-')) {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  }
}
module.exports = { root, current, readVersion, filePath, versions, publish, verify, rollback, checkVersion };
