#!/usr/bin/env node
/**
 * 离线验证 patch/systemcontext-bridge.js 是否仍能命中当前游戏主包。
 *
 * 用法：
 *   node patch/verify-bridge.js [游戏主包路径]
 *
 *   游戏主包 = 解包后的 sgsGame_a.sgs（24MB 单文件 JS）。获取方式：
 *     - 直接下载：https://web.sanguosha.com/220/h5_2/sgsGame_a.sgs（zip，解出里面的 sgsGame_a.sgs）
 *     - 或本机缓存：%APPDATA%\SGSOL\Cache 里的 f_* 文件（zip 响应体）
 *
 *   不传参数时，默认读取环境变量 XC_GAME_BUNDLE。
 *
 * 验证内容：
 *   1. 文本路径（addScript）：注入后文本含标记、且 node --check 通过；
 *   2. 字节路径（fflate.unzipSync）：注入后字节含标记、UTF-8 解码后 node --check 通过；
 *   3. 幂等性：二次调用不重复注入。
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const HERE = __dirname;
const MARK = 'xcSystemContextBridge';

function checkSyntax(file, label) {
    const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (r.status !== 0) {
        console.error(`[verify] ${label} 语法校验失败：\n` + (r.stderr || ''));
        return false;
    }
    console.log(`[verify] ${label} node --check 通过`);
    return true;
}

function buildSandbox() {
    const captured = { text: null };
    const sandbox = {
        window: {
            addScript: function (t) { captured.text = t; },
            fflate: {
                unzipSync: function () { return { 'sgsGame_a.sgs': captured.entryBytes }; },
            },
        },
        document: {
            createElement: function () { return { id: '' }; },
            body: { appendChild: function () { }, removeChild: function () { } },
        },
        console: console,
        Uint8Array: Uint8Array,
        ArrayBuffer: ArrayBuffer,
        Object: Object,
        Math: Math,
        String: String,
        RegExp: RegExp,
        setTimeout: function () { return 0; },
        setInterval: function () { return 0; },
        clearInterval: function () { },
        clearTimeout: function () { },
        captured: captured,
    };
    sandbox.window.window = sandbox.window;
    return sandbox;
}

function main() {
    const bundlePath = process.argv[2] || process.env.XC_GAME_BUNDLE;
    if (!bundlePath || !fs.existsSync(bundlePath)) {
        console.error('找不到游戏主包：请传参数或设置 XC_GAME_BUNDLE');
        console.error('  例: node patch/verify-bridge.js D:/tmp/sgsGame_a.sgs');
        process.exit(2);
    }

    const snippet = fs.readFileSync(path.join(HERE, 'systemcontext-bridge.js'), 'utf8');
    const bundleBuf = fs.readFileSync(bundlePath);
    const bundleText = bundleBuf.toString('utf8');
    console.log('[verify] 主包: ' + bundlePath + ' (' + bundleBuf.length + ' 字节)');

    // 由于主包是 JS，直接用文本做字节路径的“假 fflate 输入”
    const bytes = new Uint8Array(Buffer.from(bundleText, 'utf8'));

    const sandbox = buildSandbox();
    sandbox.captured.entryBytes = bytes;
    vm.createContext(sandbox);
    vm.runInContext(snippet, sandbox, { filename: 'systemcontext-bridge.js' });

    // 1) 字节路径
    const unzipped = sandbox.window.fflate.unzipSync();
    const patchedBytes = unzipped['sgsGame_a.sgs'];
    const byteText = Buffer.from(patchedBytes).toString('utf8');
    const bytesOk = byteText.includes(MARK);
    console.log('[verify] 字节路径注入: ' + (bytesOk ? 'OK' : '失败'));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xc-bridge-'));
    const byteFile = path.join(tmp, 'sgsGame_a.byte-patched.js');
    fs.writeFileSync(byteFile, byteText, 'utf8');
    const byteSyntax = checkSyntax(byteFile, '字节路径产物');

    // 2) 文本路径
    sandbox.window.addScript(bundleText);
    const patchedText = sandbox.captured.text || '';
    const textOk = patchedText.includes(MARK);
    console.log('[verify] 文本路径注入: ' + (textOk ? 'OK' : '失败'));
    const textFile = path.join(tmp, 'sgsGame_a.text-patched.js');
    fs.writeFileSync(textFile, patchedText, 'utf8');
    const textSyntax = checkSyntax(textFile, '文本路径产物');

    // 3) 幂等性
    sandbox.window.addScript(bundleText);
    const again = sandbox.captured.text || '';
    const idempotent = again === patchedText;
    console.log('[verify] 幂等性: ' + (idempotent ? 'OK（二次调用输出一致）' : '失败（重复注入）'));

    const ok = bytesOk && textOk && byteSyntax && textSyntax && idempotent;
    console.log(ok ? '\n[verify] 全部通过 ✔' : '\n[verify] 存在失败项 ✘');
    process.exit(ok ? 0 : 1);
}

main();
