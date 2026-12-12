// Runs the game's own AES-CFB wasm (libs/min/aesresc) to decrypt .sgs config payloads.
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

const ID_OFFSET = -8;
const ARRAYBUFFER_ID = 0;
const ARRAYBUFFERVIEW = 1 << 0;
const ARRAY = 1 << 1;
const STATICARRAY = 1 << 2;
const VAL_ALIGN_OFFSET = 6;
const ARRAYBUFFERVIEW_DATASTART_OFFSET = 4;
const ARRAYBUFFERVIEW_DATALENGTH_OFFSET = 8;
const ARRAY_LENGTH_OFFSET = 12;
const ARRAYBUFFERVIEW_SIZE = 12;
const ARRAY_SIZE = 16;
const SIZE_OFFSET = -4;
const VAL_SIGNED = 1 << 11;
const VAL_FLOAT = 1 << 12;
const VAL_MANAGED = 1 << 14;
const ARRAYBUFFERVIEW_BUFFER_OFFSET = 0;

class Ctr {
  constructor(instance, memory) {
    this.instance = instance.exports;
    this.buffer = memory.buffer;
    this.meBuffer = new Uint32Array(this.instance.memory.buffer);
  }
  getInfo(id) {
    const U32 = this.meBuffer;
    const rttiBase = this.instance['__rtti_base'] || ~0;
    const count = U32[rttiBase >>> 2];
    id >>>= 0;
    return U32[(rttiBase + 4 >>> 2) + id * 2];
  }
  getArrayInfo(id) { return this.getInfo(id); }
  getValueAlign(info) { return 31 - Math.clz32((info >>> VAL_ALIGN_OFFSET) & 31); }
  getView(alignLog2, signed, float) {
    const buffer = this.buffer;
    if (float) {
      if (alignLog2 === 2) return new Float32Array(buffer);
      if (alignLog2 === 3) return new Float64Array(buffer);
    } else {
      if (alignLog2 === 0) return new (signed ? Int8Array : Uint8Array)(buffer);
      if (alignLog2 === 1) return new (signed ? Int16Array : Uint16Array)(buffer);
      if (alignLog2 === 2) return new (signed ? Int32Array : Uint32Array)(buffer);
      if (alignLog2 === 3) return new (signed ? BigInt64Array : BigUint64Array)(buffer);
    }
    throw new Error('bad view');
  }
  __getArrayView(arr) {
    const U32 = this.meBuffer;
    const id = U32[(arr + ID_OFFSET) >>> 2];
    const info = this.getArrayInfo(id);
    const align = this.getValueAlign(info);
    let buf = info & STATICARRAY ? arr : U32[(arr + ARRAYBUFFERVIEW_DATASTART_OFFSET) >>> 2];
    const length = info & ARRAY ? U32[(arr + ARRAY_LENGTH_OFFSET) >>> 2] : U32[(buf + SIZE_OFFSET) >>> 2] >>> align;
    return this.getView(align, info & VAL_SIGNED, info & VAL_FLOAT).subarray((buf >>>= align), buf + length);
  }
  __getArray(arr) {
    const input = this.__getArrayView(arr);
    const len = input.length;
    const out = new Array(len);
    for (let i = 0; i < len; i++) out[i] = input[i];
    return out;
  }
  __newArray(id, values) {
    const new_ = this.instance['__new'];
    const retain = this.instance['__retain'];
    const info = this.getArrayInfo(id);
    const align = this.getValueAlign(info);
    const length = values.length;
    const buf = new_(length << align, info & STATICARRAY ? id : ARRAYBUFFER_ID);
    let result;
    if (info & STATICARRAY) result = buf;
    else {
      const arr = new_(info & ARRAY ? ARRAY_SIZE : ARRAYBUFFERVIEW_SIZE, id);
      const U32 = this.meBuffer;
      U32[(arr + ARRAYBUFFERVIEW_BUFFER_OFFSET) >>> 2] = retain(buf);
      U32[(arr + ARRAYBUFFERVIEW_DATASTART_OFFSET) >>> 2] = buf;
      U32[(arr + ARRAYBUFFERVIEW_DATALENGTH_OFFSET) >>> 2] = length << align;
      if (info & ARRAY) U32[(arr + ARRAY_LENGTH_OFFSET) >>> 2] = length;
      result = arr;
    }
    const view = this.getView(align, info & VAL_SIGNED, info & VAL_FLOAT);
    if (info & VAL_MANAGED) {
      for (let i = 0; i < length; ++i) view[(buf >>> align) + i] = retain(values[i]);
    } else view.set(values, buf >>> align);
    return result;
  }
  ofbDec(data) {
    const len = data.byteLength;
    const count = 16 - (len % 16);
    const padded = new Uint8Array(len + count);
    padded.set(new Uint8Array(data));
    const arrPtr = this.instance.__retain(this.__newArray(this.instance.Uint8Array_ID, padded));
    const constru = this.instance['CFBDecryptor#constructor'](0, [0], [0], 16);
    const start = this.instance['CFBDecryptor#decrypt'](constru, arrPtr);
    this.instance.__release(arrPtr);
    const arry = this.__getArray(start);
    this.instance.__release(start);
    return Buffer.from(arry.slice(0, len));
  }
}

async function loadCtr(wasmPath) {
  const memory = new WebAssembly.Memory({ initial: 256, maximum: 256 });
  const env = { memory, STACKTOP: 0, abort() {}, seed: Date.now };
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(wasmPath), { env });
  return new Ctr(instance, memory);
}

function readZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('no EOCD');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('bad CD');
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    entries.push({ name, method, compSize, localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readEntryData(buf, e) {
  const off = e.localOff;
  if (buf.readUInt32LE(off) !== 0x04034b50) throw new Error('bad local header');
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const start = off + 30 + nameLen + extraLen;
  const raw = buf.subarray(start, start + e.compSize);
  if (e.method === 0) return raw;
  if (e.method === 8) return zlib.inflateRawSync(raw);
  throw new Error('unsupported method ' + e.method);
}

// 离线图鉴只需要三张表。任何一张缺失或损坏都应中止，而不能发布残缺快照。
async function readAtlasTables(zipBuf, wasmPath) {
  const entries = readZipEntries(zipBuf);
  const ctr = await loadCtr(wasmPath);
  const files = {};
  for (const name of ['hd_roguelike', 'cha_spell', 'sys_playcard']) {
    const entry = entries.find(e => e.name === name + '.sgs');
    if (!entry) throw new Error('配置缺少 ' + name);
    const data = readEntryData(zipBuf, entry);
    const decoded = ctr.ofbDec(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    files[name] = JSON.parse(zlib.gunzipSync(decoded, {maxOutputLength: 32 * 1024 * 1024}).toString('utf8'));
  }
  return files;
}
module.exports = { readAtlasTables };

if (require.main === module) (async () => {
  const [zipPath, wasmPath, outDir, ...only] = process.argv.slice(2);
  const ctr = await loadCtr(wasmPath);
  const zipBuf = fs.readFileSync(zipPath);
  const entries = readZipEntries(zipBuf);
  if (outDir) fs.mkdirSync(outDir, { recursive: true });
  for (const e of entries) {
    if (only.length && !only.includes(e.name)) continue;
    const data = readEntryData(zipBuf, e);
    try {
      const dec = ctr.ofbDec(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      const json = JSON.parse(zlib.gunzipSync(dec).toString('utf8'));
      if (outDir) fs.writeFileSync(path.join(outDir, e.name.replace(/\.sgs$/, '.json')), JSON.stringify(json));
      console.log('ok', e.name, Object.keys(json).slice(0, 8).join(','));
    } catch (err) {
      console.log('!! fail', e.name, err.message);
    }
  }
})();
