#!/usr/bin/env node
/**
 * 多开验证器：用不同的 --user-data-dir 启动多份 SGSOL.exe。
 *
 * 原理：游戏主进程读环境变量 XC_PROFILE_DIR（见 app/main.js 顶部补丁），
 * 把它设为 userData 目录。两个实例各用一个目录，就等于两套独立登录状态。
 * 不能用 --user-data-dir：这版 Electron 10 的 Node 参数解析器会拒绝任何未知开关
 * （实测 --user-data-dir / --disable-gpu 都直接报 bad option 退出）。
 * 游戏主包也没有 requestSingleInstanceLock，所以第二个实例不会被顶掉。
 *
 * 注意：config.json / app-log.txt 走的是 app 目录（__dirname），所以两边共享，
 * 只有「登录态 + 缓存」是隔离的——这正是我们想要的行为。
 *
 * 用法：
 *   npm run multiopen                 # 起 2 个实例
 *   npm run multiopen -- --count=3    # 起 3 个
 *   npm run multiopen -- --dry        # 只打印命令，不启动
 *   npm run multiopen -- --exe="D:\path\SGSOL.exe" --base="D:\sgs-profiles"
 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function arg(name, fallback) {
    const hit = process.argv.find((item) => item.startsWith('--' + name + '='));
    return hit ? hit.slice(name.length + 3) : fallback;
}

const dry = process.argv.includes('--dry');
const muteExtra = process.argv.includes('--mute-extra');
const usePrimary = !process.argv.includes('--no-primary');
const count = Math.max(2, Number(arg('count', 2)) || 2);
const exe = arg('exe', process.env.XC_GAME_EXE || 'E:\\Program Files (x86)\\SGSOL\\SGSOL.exe');
const base = arg('base', process.env.XC_MULTI_BASE || path.join(process.env.APPDATA || os.homedir(), 'SGSOL-multi'));

if (!fs.existsSync(exe)) {
    console.error('[multiopen] 找不到游戏主程序：' + exe);
    console.error('            用 --exe="..." 或环境变量 XC_GAME_EXE 指定。');
    process.exit(1);
}

const appDir = path.join(path.dirname(exe), 'resources', 'app');
if (!fs.existsSync(path.join(appDir, 'bilibili.js'))) {
    console.warn('[multiopen] 警告：' + path.join(appDir, 'bilibili.js') + ' 不存在，小抄不会加载。');
}
const mainSource = fs.readFileSync(path.join(appDir, 'main.js'), 'utf8');
if (mainSource.indexOf('XC_PROFILE_DIR') < 0) {
    console.error('[multiopen] 主进程 main.js 还没有多开补丁（找不到 XC_PROFILE_DIR）。');
    console.error('            先跑 npm run ship:shell 把壳层补丁装进游戏目录。');
    process.exit(1);
}

// 第一个实例默认沿用默认 userData，也就是你原本已经登录的那个号；
// 后面的实例才用独立 profile，各自是全新未登录状态。
const slots = [];
let ordinal = 1;
if (usePrimary) {
    slots.push({ ordinal: ordinal++, profile: null, label: '主号' });
}
while (slots.length < count) {
    const n = ordinal++;
    slots.push({ ordinal: n, profile: path.join(base, 'profile-' + n), label: '账号' + n });
}

console.log('[multiopen] 主程序 ' + exe);
if (usePrimary) console.log('[multiopen] 主号沿用默认 userData（' + (process.env.APPDATA || '') + '\\SGSOL）');
console.log('[multiopen] 独立 profile 根目录 ' + base);

const started = [];
for (const slot of slots) {
    const { ordinal: index, profile, label } = slot;
    const env = { ...process.env, XC_PROFILE_LABEL: label };
    if (profile) {
        fs.mkdirSync(profile, { recursive: true });
        env.XC_PROFILE_DIR = profile;
        env.XC_WINDOW_OFFSET = String(Math.min(index, 6) * 32);
    }
    if (muteExtra && profile) env.XC_PROFILE_MUTE = '1';

    console.log('\n[multiopen] 实例 ' + index + ' · ' + label + (profile ? '  ' + profile : '  （沿用现有登录）'));

    if (dry) {
        console.log('  XC_PROFILE_LABEL="' + label + '"' +
            (profile ? ' XC_PROFILE_DIR="' + profile + '"' : '') +
            (muteExtra && profile ? ' XC_PROFILE_MUTE=1' : '') + ' "' + exe + '"');
        continue;
    }

    const child = spawn(exe, [], {
        cwd: path.dirname(exe),
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
        env
    });
    child.unref();
    started.push({ index, pid: child.pid, profile, label });
    console.log('  pid ' + child.pid);
}

if (dry) {
    console.log('\n[multiopen] --dry 模式，未启动任何进程。');
    process.exit(0);
}

console.log('\n[multiopen] 已启动 ' + started.length + ' 个实例。');
console.log('[multiopen] 接下来：');
console.log('  1. 主号窗口应该已经是登录状态；其它窗口各自登录另一个账号');
console.log('  2. 两边同时在线挂几分钟，确认不被踢（这是做标签页的前提）');
console.log('  3. 想给副窗口静音：加 --mute-extra');
console.log('  4. 全部退出后再重开，登录态会保留（profile 目录持久化）');
