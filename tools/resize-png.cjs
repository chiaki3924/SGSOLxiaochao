#!/usr/bin/env node
/**
 * 纯 JS PNG 缩放器（无第三方依赖）。
 *
 * 为什么不用 sharp / ImageMagick / Python：这台机器上都没有可用的（或被执行策略拦住）。
 * 这里只做一件事：把 8bit RGBA/RGB 的非隔行 PNG 按面积平均缩到指定尺寸，
 * 用 alpha 预乘避免透明边缘发黑。
 *
 * 用法：
 *   node tools/resize-png.cjs <输入.png> <输出.png> <目标边长>
 *   node tools/resize-png.cjs in.png out.png 48 96     # 一次输出多个尺寸（后缀 @2x 等）
 */
'use strict';

const fs = require('fs');
const zlib = require('zlib');

const CRC_TABLE = (() => {
    const table = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c;
    }
    return table;
})();

function crc32(buffer) {
    let c = 0xffffffff;
    for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function readChunks(buffer) {
    if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG 文件');
    const chunks = [];
    let offset = 8;
    while (offset < buffer.length) {
        const length = buffer.readUInt32BE(offset);
        const type = buffer.toString('ascii', offset + 4, offset + 8);
        const data = buffer.subarray(offset + 8, offset + 8 + length);
        chunks.push({ type, data });
        offset += 12 + length;
        if (type === 'IEND') break;
    }
    return chunks;
}

function paeth(a, b, c) {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    return pb <= pc ? b : c;
}

function decode(buffer) {
    const chunks = readChunks(buffer);
    const ihdr = chunks.find((chunk) => chunk.type === 'IHDR');
    if (!ihdr) throw new Error('缺少 IHDR');
    const width = ihdr.data.readUInt32BE(0);
    const height = ihdr.data.readUInt32BE(4);
    const bitDepth = ihdr.data[8];
    const colorType = ihdr.data[9];
    const interlace = ihdr.data[12];
    if (bitDepth !== 8) throw new Error('只支持 8bit，当前 ' + bitDepth);
    if (interlace !== 0) throw new Error('不支持隔行扫描');
    const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
    if (!channels) throw new Error('只支持 RGBA(6) / RGB(2)，当前 colorType=' + colorType);

    const raw = zlib.inflateSync(Buffer.concat(chunks.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data)));
    const bpp = channels;
    const stride = width * bpp;
    const pixels = Buffer.alloc(width * height * 4);
    let previous = Buffer.alloc(stride);
    let offset = 0;
    for (let y = 0; y < height; y += 1) {
        const filter = raw[offset];
        offset += 1;
        const line = Buffer.from(raw.subarray(offset, offset + stride));
        offset += stride;
        for (let x = 0; x < stride; x += 1) {
            const left = x >= bpp ? line[x - bpp] : 0;
            const up = previous[x];
            const upLeft = x >= bpp ? previous[x - bpp] : 0;
            if (filter === 1) line[x] = (line[x] + left) & 0xff;
            else if (filter === 2) line[x] = (line[x] + up) & 0xff;
            else if (filter === 3) line[x] = (line[x] + ((left + up) >> 1)) & 0xff;
            else if (filter === 4) line[x] = (line[x] + paeth(left, up, upLeft)) & 0xff;
        }
        for (let x = 0; x < width; x += 1) {
            const source = x * bpp;
            const target = (y * width + x) * 4;
            pixels[target] = line[source];
            pixels[target + 1] = line[source + 1];
            pixels[target + 2] = line[source + 2];
            pixels[target + 3] = channels === 4 ? line[source + 3] : 255;
        }
        previous = line;
    }
    return { width, height, pixels };
}

function resize(image, size) {
    const { width, height, pixels } = image;
    const out = Buffer.alloc(size * size * 4);
    for (let dy = 0; dy < size; dy += 1) {
        const y0 = Math.floor((dy * height) / size);
        const y1 = Math.max(y0 + 1, Math.floor(((dy + 1) * height) / size));
        for (let dx = 0; dx < size; dx += 1) {
            const x0 = Math.floor((dx * width) / size);
            const x1 = Math.max(x0 + 1, Math.floor(((dx + 1) * width) / size));
            let r = 0, g = 0, b = 0, a = 0, count = 0;
            for (let y = y0; y < y1; y += 1) {
                for (let x = x0; x < x1; x += 1) {
                    const index = (y * width + x) * 4;
                    const alpha = pixels[index + 3] / 255;
                    r += pixels[index] * alpha;
                    g += pixels[index + 1] * alpha;
                    b += pixels[index + 2] * alpha;
                    a += pixels[index + 3];
                    count += 1;
                }
            }
            const target = (dy * size + dx) * 4;
            const alphaAverage = a / count;
            const scale = alphaAverage > 0 ? 255 / alphaAverage : 0;
            out[target] = Math.min(255, Math.round((r / count) * scale));
            out[target + 1] = Math.min(255, Math.round((g / count) * scale));
            out[target + 2] = Math.min(255, Math.round((b / count) * scale));
            out[target + 3] = Math.round(alphaAverage);
        }
    }
    return out;
}

function chunk(type, data) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([length, body, crc]);
}

function encode(size, pixels) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;
    const stride = size * 4;
    const raw = Buffer.alloc((stride + 1) * size);
    for (let y = 0; y < size; y += 1) {
        raw[y * (stride + 1)] = 0;
        pixels.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
    }
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
        chunk('IEND', Buffer.alloc(0))
    ]);
}

const args = process.argv.slice(2);
if (args.length < 3) {
    console.log('用法: node tools/resize-png.cjs <输入.png> <输出.png> <边长> [更多边长...]');
    process.exit(1);
}
const source = args[0];
const target = args[1];
const sizes = args.slice(2).map(Number).filter((n) => Number.isInteger(n) && n > 0);
if (!sizes.length) {
    console.error('边长必须是正整数');
    process.exit(1);
}

const image = decode(fs.readFileSync(source));
console.log('源图 ' + image.width + 'x' + image.height);
sizes.forEach((size, index) => {
    const output = index === 0 ? target : target.replace(/\.png$/i, '@' + size + 'x.png');
    const data = encode(size, resize(image, size));
    fs.writeFileSync(output, data);
    console.log('  -> ' + output + '  ' + size + 'x' + size + '  ' + data.length + ' 字节');
});
