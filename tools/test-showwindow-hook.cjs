#!/usr/bin/env node
/**
 * 离线回归测试：验证「小抄如何定位 GameEventDispatcher 的弹窗打开方法」。
 *
 * 背景：
 *   小抄 v1.5.12 靠“方法源码里包含某个特征字符串”来定位弹窗打开方法（ShowWindow），
 *   再包一层以便在窗口打开后执行自动处理（选将、取消手气卡等）。
 *   2026-11-17 游戏更新把该方法里的 console.warn("弹窗被功能关闭拦截") 改成了
 *   console.warn("[WINDOW_BLOCKED]")，旧特征串不再命中 -> 自动选将/取消手气卡全部失效。
 *
 * 用法：
 *   node tools/test-showwindow-hook.cjs [游戏主包路径]
 *   默认读环境变量 XC_GAME_BUNDLE；找不到则跳过（退出码 0，但会提示）。
 */
'use strict';

const fs = require('fs');

function fail(msg) {
    console.error('[test] ✘ ' + msg);
    process.exit(1);
}

const bundlePath = process.argv[2] || process.env.XC_GAME_BUNDLE;
if (!bundlePath || !fs.existsSync(bundlePath)) {
    console.log('[test] 跳过：未提供游戏主包（参数或 XC_GAME_BUNDLE）');
    process.exit(0);
}

const bundle = fs.readFileSync(bundlePath, 'utf8');

// 1) 从主包里截出弹窗打开方法 A(t,...i){...} 的源码
function extractMethodSource(name, anchor) {
    const at = anchor ? bundle.indexOf(anchor) : -1;
    if (at < 0) return null;
    const start = bundle.indexOf(name + '(', at);
    if (start < 0) return null;
    // 找到方法体结束（简单括号配平）
    let i = bundle.indexOf('{', start);
    let depth = 0;
    for (let p = i; p < bundle.length; p++) {
        const c = bundle[p];
        if (c === '{') depth++;
        else if (c === '}') {
            depth--;
            if (depth === 0) return bundle.slice(start, p + 1);
        }
    }
    return null;
}

const aSource = extractMethodSource('A', 'windowNameList=[];get RecordWinNames');
if (!aSource) fail('没能从主包截出弹窗打开方法 A()，主包结构可能又变了');

console.log('[test] 方法源码片段: ' + aSource.slice(0, 90).replace(/\n/g, ' '));

// 2) 被复刻的小抄匹配逻辑（uX + caller.method）
function uX(source, marker) {
    if (marker instanceof RegExp) return marker.test(source);
    if (Array.isArray(marker)) return marker.every((m) => source.includes(m));
    return source.includes(marker);
}

const LEGACY_MARKER = '弹窗被功能关闭拦截';
const FIXED_MARKER = /WINDOW_BLOCKED|弹窗被功能关闭拦截/;

const legacyHit = uX(aSource, LEGACY_MARKER);
const fixedHit = uX(aSource, FIXED_MARKER);
console.log('[test] 旧特征串命中: ' + legacyHit + '（应为 false，复现 2026-11-17 回归）');
console.log('[test] 新特征串命中: ' + fixedHit + '（应为 true）');

if (legacyHit) console.log('[test] 提示：旧特征串仍命中，游戏可能又改回中文日志了（不影响新规则）');
if (!fixedHit) fail('新特征串没有命中当前主包，需要按主包里的实际日志重新调整匹配规则');

// 3) 模拟 caller.method 的三参定位：返回真实方法名
const realA = eval('({' + aSource + '}).A');
const fake = {
    proto: {
        ShowTextPrompt(t) { return t; },
        A: realA,
        CloseWindow(t) { return t; },
    },
};
const names = Object.getOwnPropertyNames(fake.proto);
const found = names.find((n) => n !== 'constructor' && uX(String(fake.proto[n]), FIXED_MARKER));
if (found !== 'A') fail('定位结果不是 A，而是 ' + found);

console.log('[test] 定位结果: ' + found + ' ✔');
console.log('[test] 全部通过');
