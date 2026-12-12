#!/usr/bin/env node
/**
 * 极简 ASAR 打包/查看工具（无第三方依赖）。
 *
 * 用法：
 *   node tools/asar.cjs list <app.asar>
 *   node tools/asar.cjs extract <app.asar> <输出目录>
 *   node tools/asar.cjs pack <源目录> <输出.app.asar>
 *
 * 说明：
 *   - 只实现 ASAR v1 格式（Electron 全版本兼容）：8 字节尺寸头 + JSON 头 + 文件数据。
 *   - 打包时跳过 .git/.vscode/__pycache__、*.log、.DS_Store、Thumbs.db；
 *     可通过 --exclude=a,b 追加排除项；--include-config 可把 config.json 打进包（默认不打）。
 *   - 文件偏移按 4 字节对齐（与 @electron/asar 行为一致），便于 Electron 读取。
 */
'use strict';

const fs = require('fs');
const path = require('path');

function align4(n) {
    return (n + 3) & ~3;
}

function serializePickleString(json) {
    const jsonBuf = Buffer.from(json, 'utf8');
    const headerSize = 4 + align4(jsonBuf.length);
    const buf = Buffer.alloc(4 + headerSize);
    buf.writeUInt32LE(headerSize, 0);
    buf.writeUInt32LE(jsonBuf.length, 4);
    jsonBuf.copy(buf, 8);
    return buf;
}

function sizeHeader(headerBufLen) {
    const buf = Buffer.alloc(8);
    buf.writeUInt32LE(4, 0);
    buf.writeUInt32LE(headerBufLen, 4);
    return buf;
}

const DEFAULT_SKIP_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'app-log.txt']);
const DEFAULT_SKIP_DIRS = new Set(['.git', '.vscode', '__pycache__', 'node_modules/.cache']);

function collect(srcDir, opts) {
    const files = [];
    (function walk(dir, rel) {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const relPath = rel ? rel + '/' + ent.name : ent.name;
            const absPath = path.join(dir, ent.name);
            if (ent.isDirectory()) {
                if (DEFAULT_SKIP_DIRS.has(relPath) || DEFAULT_SKIP_DIRS.has(ent.name)) continue;
                walk(absPath, relPath);
            } else if (ent.isFile()) {
                if (DEFAULT_SKIP_NAMES.has(ent.name)) continue;
                if (/\.(?:log|pfx|p12|pem|key|jks)$/i.test(ent.name)) continue;
                if (/\.bak-/.test(ent.name)) continue;
                if (opts.excludes.has(relPath) || opts.excludes.has(ent.name)) continue;
                if (relPath === 'config.json' && !opts.includeConfig) continue;
                const st = fs.statSync(absPath);
                files.push({ rel: relPath, abs: absPath, size: st.size });
            }
        }
    })(srcDir, '');
    return files;
}

function buildHeader(files) {
    // ASAR 头里的 offset 是相对“数据段起点”的偏移（Electron 读取时再加 8+header 长度）。
    // header 长度不影响 offset，但为了兼容旧版字符串偏移，这里统一写字符串。
    let offset = 0;
    const headerObj = { files: {} };
    for (const f of files) {
        const parts = f.rel.split('/');
        let node = headerObj;
        for (let p = 0; p < parts.length - 1; p++) {
            node.files[parts[p]] = node.files[parts[p]] || { files: {} };
            node = node.files[parts[p]];
        }
        node.files[parts[parts.length - 1]] = { size: f.size, offset: String(offset) };
        offset += f.size;
    }
    const headerBuf = serializePickleString(JSON.stringify(headerObj));
    return { headerObj, headerBuf };
}

function pack(srcDir, outFile, opts) {
    const files = collect(srcDir, opts);
    const resolved = files.map((f) => ({ ...f, abs: path.resolve(f.abs) }));
    const built = buildHeader(resolved);
    const sizeBuf = sizeHeader(built.headerBuf.length);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    const out = fs.openSync(outFile, 'w');
    fs.writeSync(out, sizeBuf, 0, sizeBuf.length);
    fs.writeSync(out, built.headerBuf, 0, built.headerBuf.length);
    for (const f of resolved) {
        const data = fs.readFileSync(f.abs);
        if (data.length !== f.size) throw new Error('文件在打包过程中变化: ' + f.rel);
        fs.writeSync(out, data, 0, data.length);
    }
    fs.closeSync(out);
    return { count: resolved.length, size: fs.statSync(outFile).size };
}

function readHeader(file) {
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(8);
    fs.readSync(fd, head, 0, 8, 0);
    const payloadSize = head.readUInt32LE(0);
    const headerBufLen = head.readUInt32LE(4);
    const hbuf = Buffer.alloc(headerBufLen);
    fs.readSync(fd, hbuf, 0, headerBufLen, 8);
    const headerSize = hbuf.readUInt32LE(0);
    const rawLen = hbuf.readUInt32LE(4);
    const json = hbuf.slice(8, 8 + rawLen).toString('utf8');
    fs.closeSync(fd);
    return { payloadSize, headerBufLen, headerSize, rawLen, json, baseOffset: 8 + headerBufLen };
}

function list(file) {
    const h = readHeader(file);
    const header = JSON.parse(h.json);
    const rows = [];
    (function walk(node, rel) {
        for (const [name, val] of Object.entries(node.files || {})) {
            const p = rel ? rel + '/' + name : name;
            if (val.files) walk(val, p);
            else rows.push({ path: p, size: val.size, offset: val.offset });
        }
    })(header, '');
    return { header, rows, meta: h };
}

function extract(file, outDir) {
    const { rows, meta } = list(file);
    const fd = fs.openSync(file, 'r');
    let done = 0;
    for (const r of rows) {
        if (r.offset === undefined || r.offset === null || Number.isNaN(Number(r.offset))) continue; // unpacked
        const abs = path.join(outDir, r.path);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        const buf = Buffer.alloc(r.size);
        fs.readSync(fd, buf, 0, r.size, meta.baseOffset + Number(r.offset));
        fs.writeFileSync(abs, buf);
        done += 1;
    }
    fs.closeSync(fd);
    return done;
}

function main() {
    const cmd = process.argv[2];
    if (cmd === 'list') {
        const { rows, meta } = list(process.argv[3]);
        for (const r of rows) console.log(String(r.size).padStart(10), r.path);
        console.log('---');
        console.log('files=' + rows.length, 'headerBufLen=' + meta.headerBufLen, 'headerSize=' + meta.headerSize, 'baseOffset=' + meta.baseOffset);
    } else if (cmd === 'extract') {
        const n = extract(process.argv[3], process.argv[4]);
        console.log('extracted ' + n + ' files to ' + process.argv[4]);
    } else if (cmd === 'pack') {
        const excludes = new Set();
        (process.argv.slice(5) || []).forEach((a) => {
            if (a.startsWith('--exclude=')) a.slice('--exclude='.length).split(',').filter(Boolean).forEach((x) => excludes.add(x));
        });
        const includeConfig = process.argv.includes('--include-config');
        const r = pack(process.argv[3], process.argv[4], { excludes, includeConfig });
        console.log('packed ' + r.count + ' files -> ' + process.argv[4] + ' (' + r.size + ' bytes)');
    } else {
        console.error('usage: node tools/asar.cjs list|extract|pack ...');
        process.exit(2);
    }
}

main();
