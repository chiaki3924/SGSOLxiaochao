#!/usr/bin/env node
/**
 * 把 patch/systemcontext-bridge.js 幂等追加到任意版本的 bilibili.js 末尾。
 *
 * 用法：
 *   node patch/apply-bridge.js <bilibili.js> [输出文件]
 *   node patch/apply-bridge.js /path/to/bilibili.js /path/to/bilibili.patched.js
 *
 * 说明：
 *   - 只追加，不改动原有内容；已有补丁标记则跳过（可重复执行）。
 *   - 追加后调用 `node --check` 做语法校验。
 *   - 发布：把输出文件复制为微端安装目录 resources/app/bilibili.js；
 *           本仓库 app/ 是同一份客户端工作副本，可直接覆盖 app/bilibili.js。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const MARK = 'xcSystemContextBridge';
const HERE = __dirname;
const SNIPPET_FILE = path.join(HERE, 'systemcontext-bridge.js');

function main() {
    const input = process.argv[2];
    const output = process.argv[3] || input;
    if (!input) {
        console.error('用法: node patch/apply-bridge.js <bilibili.js> [输出文件]');
        process.exit(2);
    }
    if (!fs.existsSync(input)) {
        console.error('输入文件不存在: ' + input);
        process.exit(2);
    }
    if (!fs.existsSync(SNIPPET_FILE)) {
        console.error('补丁文件不存在: ' + SNIPPET_FILE);
        process.exit(2);
    }

    const src = fs.readFileSync(input, 'utf8');
    if (src.indexOf(MARK) >= 0) {
        console.log('[apply-bridge] 已含补丁，跳过: ' + input);
        if (output !== input) fs.writeFileSync(output, src, 'utf8');
        return;
    }

    const snippet = fs.readFileSync(SNIPPET_FILE, 'utf8');
    const dst = src.replace(/\s*$/, '') + '\n\n' + snippet.replace(/\s*$/, '') + '\n';
    fs.writeFileSync(output, dst, 'utf8');
    console.log('[apply-bridge] 已写入: ' + output + ' (' + src.length + ' -> ' + dst.length + ' 字符)');

    const check = spawnSync(process.execPath, ['--check', output], { encoding: 'utf8' });
    if (check.status !== 0) {
        console.error('[apply-bridge] 语法校验失败：\n' + (check.stderr || ''));
        process.exit(1);
    }
    console.log('[apply-bridge] node --check 通过');
}

main();
