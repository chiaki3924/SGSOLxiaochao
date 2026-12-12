#!/usr/bin/env node
/**
 * 壳层补丁安装器：把仓库里改过的 Electron 壳层文件同步进游戏目录。
 *
 * 与 `npm run ship` 的区别：
 *   ship       只装 bilibili.js（小抄本体），游戏更新不会覆盖它
 *   ship:shell 装 main.js / index_wd.html / script/*（壳层），游戏更新会覆盖，需要重装
 *
 * 用法：
 *   node tools/ship-shell.cjs              # 安装，游戏在跑则拒绝
 *   node tools/ship-shell.cjs --yes        # 游戏在跑也装（重启生效）
 *   node tools/ship-shell.cjs --dry        # 只列出会做什么
 *   node tools/ship-shell.cjs --restore    # 从最近一次备份回滚
 */
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const SOURCE_APP = path.join(REPO, 'app');
const GAME_APP = path.resolve(process.env.XC_GAME_APP || 'E:\\Program Files (x86)\\SGSOL\\resources\\app');
const FILES = [
    'main.js',
    'index_wd.html',
    'script/electron_frame.js',
    'script/electron_renderer.js',
    'res/0.png'
];
const dry = process.argv.includes('--dry');
const restore = process.argv.includes('--restore');
const force = process.argv.includes('--yes');

function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function gameRunning() {
    try {
        const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq SGSOL.exe', '/NH'], { encoding: 'utf8' });
        return /SGSOL\.exe/i.test(out);
    } catch (_) {
        return false;
    }
}

function checkSyntax(file) {
    try {
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
        return null;
    } catch (error) {
        return String((error.stderr || error.message) || error).trim().split('\n')[0];
    }
}

if (!fs.existsSync(GAME_APP)) {
    console.error('[ship:shell] 找不到游戏 app 目录：' + GAME_APP);
    console.error('            用环境变量 XC_GAME_APP 指定。');
    process.exit(1);
}

if (restore) {
    const candidates = FILES.flatMap((rel) => {
        const dir = path.dirname(path.join(GAME_APP, rel));
        const base = path.basename(rel);
        try {
            return fs.readdirSync(dir)
                .filter((name) => name.startsWith(base + '.bak-'))
                .map((name) => path.join(dir, name));
        } catch (_) {
            return [];
        }
    });
    if (!candidates.length) {
        console.log('[ship:shell] 没找到任何备份。');
        process.exit(0);
    }
    const latest = candidates.sort((a, b) => a.localeCompare(b)).pop();
    console.log('[ship:shell] 可用备份（最新的一个会被用于回滚）：');
    candidates.sort().forEach((file) => console.log('  ' + path.relative(GAME_APP, file)));
    const targetName = path.basename(latest).replace(/\.bak-\d+$/, '');
    const target = path.join(path.dirname(latest), targetName);
    console.log('\n[ship:shell] 回滚 ' + path.relative(GAME_APP, target) + ' <- ' + path.basename(latest));
    if (!dry) fs.copyFileSync(latest, target);
    console.log('[ship:shell] 完成，重启游戏生效。');
    process.exit(0);
}

console.log('[ship:shell] 目标 ' + GAME_APP);
if (gameRunning() && !force && !dry) {
    console.error('[ship:shell] 游戏正在运行，装完要重启才生效；确认请加 --yes');
    process.exit(1);
}

const plan = [];
for (const rel of FILES) {
    const src = path.join(SOURCE_APP, rel);
    const dst = path.join(GAME_APP, rel);
    if (!fs.existsSync(src)) {
        plan.push({ rel, action: 'skip', reason: '仓库里没有这个文件' });
        continue;
    }
    if (!fs.existsSync(dst)) {
        plan.push({ rel, action: 'add' });
        continue;
    }
    const same = Buffer.compare(fs.readFileSync(src), fs.readFileSync(dst)) === 0;
    plan.push({ rel, action: same ? 'same' : 'update' });
}

let failed = false;
for (const item of plan) {
    if (item.action === 'skip' || item.action === 'same') {
        console.log('  ' + item.action.padEnd(6) + ' ' + item.rel + (item.reason ? '  (' + item.reason + ')' : ''));
        continue;
    }
    const src = path.join(SOURCE_APP, item.rel);
    const dst = path.join(GAME_APP, item.rel);
    if (item.rel.endsWith('.js')) {
        const syntaxError = checkSyntax(src);
        if (syntaxError) {
            console.error('  FAIL   ' + item.rel + '  语法错误：' + syntaxError);
            failed = true;
            continue;
        }
    }
    console.log('  ' + item.action.padEnd(6) + ' ' + item.rel);
    if (dry) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (fs.existsSync(dst)) {
        fs.copyFileSync(dst, dst + '.bak-' + stamp());
    }
    fs.copyFileSync(src, dst);
}

if (failed) {
    console.error('\n[ship:shell] 有文件未通过检查，已跳过，其余已处理。');
    process.exit(1);
}
if (dry) {
    console.log('\n[ship:shell] --dry 模式，未写入任何文件。');
    process.exit(0);
}
console.log('\n[ship:shell] 完成，重启游戏生效。回滚：node tools/ship-shell.cjs --restore');
