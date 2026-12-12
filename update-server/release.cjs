'use strict';

const fs = require('node:fs');
const { createInterface } = require('node:readline/promises');
const store = require('./store.cjs');

const help = `在服务器本地运行，发布只复制明确指定的文件。
  node release.cjs publish 1.2.3 "完整包.zip" "脚本.js" --notes "更新说明"
  node release.cjs publish 1.2.4 "完整包.zip" --notes-file "说明.txt"
  node release.cjs list
  node release.cjs verify [版本号]
  node release.cjs rollback 1.2.3
文件可单独发布或一起发布。版本不能覆盖，回滚不删除任何文件。`;

async function drag(files) {
  if (!files.length || files.length > 2) throw new Error('请将已检查的 JS 或 ZIP 文件拖到 publish.cmd 上，最多各一个');
  const term = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('将公开以下文件，请确认内容适合分发。\n' + files.join('\n'));
    const version = store.checkVersion((await term.question('新版本号（如 1.2.3）> ')).trim());
    const notes = await term.question('更新说明（可留空）> ');
    if ((await term.question('确认公开并设为当前版本？输入 Y 确认 > ')).trim().toUpperCase() !== 'Y') {
      console.log('已取消发布。');
      return;
    }
    return await store.publish(version, files, notes);
  } finally { term.close(); }
}

async function run([action, ...args]) {
  if (action === 'drag') return drag(args);
  if (action === 'publish') {
    const version = args.shift();
    const inputs = [];
    let notes;
    while (args.length) {
      const arg = args.shift();
      if (arg === '--notes' || arg === '--notes-file') {
        if (notes !== undefined || !args.length) throw new Error('请给出一份说明文字或一个 UTF-8 说明文件');
        const value = args.shift();
        if (arg === '--notes-file') {
          const st = fs.lstatSync(value);
          if (!st.isFile() || st.size > 32768 || !/\.(txt|md)$/i.test(value)) throw new Error('说明文件应为 32 KiB 以内的 .txt 或 .md');
          notes = fs.readFileSync(value, 'utf8').replace(/^\uFEFF/, '').trim();
        } else notes = value;
      } else if (arg.startsWith('--')) throw new Error('未知选项 ' + arg);
      else inputs.push(arg);
    }
    return store.publish(version, inputs, notes);
  }
  if (action === 'rollback' && args.length === 1) return store.rollback(args[0]);
  if (action === 'verify' && args.length <= 1) {
    const version = args[0] || store.current()?.version;
    if (!version) throw new Error('还没有当前版本');
    const release = await store.verify(version);
    console.log('SHA-256 和字节数校验通过。');
    return release;
  }
  if (action === 'list' && !args.length) {
    const current = store.current();
    const versions = store.versions();
    console.log('数据目录 ' + store.root);
    if (!versions.length) console.log('暂未发布任何版本。');
    for (const version of versions) {
      const item = store.readVersion(version);
      console.log(`${version === current?.version ? '当前' : '历史'}  ${version}  ${item.publishedAt}  ${item.files.map(f => f.name).join('  ')}`);
    }
    return;
  }
  if (!action || action === '--help' || action === 'help') return console.log(help);
  throw new Error(help);
}
run(process.argv.slice(2)).then(m => {
  if (m) console.log(JSON.stringify(m, null, 2));
}).catch(err => {
  console.error('操作失败，' + err.message);
  process.exitCode = 1;
});
