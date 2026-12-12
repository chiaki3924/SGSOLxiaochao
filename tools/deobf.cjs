/* deobf.cjs — 对 src/bilibili.original.js 做 jsjiami.com.v7 字符串数组内联（解混淆）
 * 输入只读，绝不修改原文件。
 * 输出：src/bilibili.deobf.raw.js（未格式化，语义等价）+ src/deobf-stats.json（统计与自检）
 *
 * 用法（在仓库根目录）：
 *   npm i
 *   npm run deobf      # 重新生成 src/bilibili.deobf.raw.js
 *   npm run beautify   # 由 raw 生成只用于对照的 src/bilibili.upstream.js
 *
 * 手工维护的 src/bilibili.deobf.js 与上游对照文件分开保存。
 *
 * Strategy
 *  - extract J (decoder) + D (array) + the rotation IIFE
 *  - replicate the rotation IIFE in a vm sandbox (push/shift until checksum 0x45575)
 *  - build index -> string map (index = hexArg - 0x8e)
 *  - rewrite the array literal into its FINAL (rotated) order, so J() dynamic
 *    lookups stay correct, and drop the now-useless rotation IIFE
 *  - replace every `<alias>(0xHEX)` call with the decoded string literal,
 *    using eslint-scope resolution so same-named variables of the embedded
 *    crypto library are never touched
 *  - keep J / D / array definitions for dynamic-index compatibility
 *  - verify the result parses and that J() resolves the used indices identically
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const acorn = require("acorn");
const walk = require("acorn-walk");
const eslintScope = require("eslint-scope");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src", "bilibili.original.js");
const OUT = path.join(ROOT, "src", "bilibili.deobf.raw.js");
const STATS = path.join(ROOT, "src", "deobf-stats.json");
const OFFSET = 0x8e;

const src = fs.readFileSync(SRC, "utf8");
const stats = { srcBytes: Buffer.byteLength(src), srcChars: src.length, decoderOffset: "0x8e" };

// ---------------- 1. parse + scope analysis ----------------
const PARSE_OPTS = {
  ecmaVersion: "latest",
  sourceType: "script",
  allowReturnOutsideFunction: true,
  allowAwaitOutsideFunction: true,
  ranges: true,
};
const ast = acorn.parse(src, PARSE_OPTS);
console.time("scope");
const scopeManager = eslintScope.analyze(ast, {
  ecmaVersion: 2022,
  sourceType: "script",
  optimistic: true,
  ignoreEval: true,
});
console.timeEnd("scope");
const refByNode = new Map();
for (const scope of scopeManager.scopes) {
  for (const ref of scope.references) refByNode.set(ref.identifier, ref);
}

// ---------------- 2. locate J / D + alias declarations ----------------
let fnJ = null, fnD = null;
walk.full(ast, (node) => {
  if (node.type === "FunctionDeclaration" && node.id) {
    if (node.id.name === "J" && node.params.length === 2) { if (fnJ) stats.dupJ = (stats.dupJ || 0) + 1; else fnJ = node; }
    if (node.id.name === "D" && node.params.length === 0) { if (fnD) stats.dupD = (stats.dupD || 0) + 1; else fnD = node; }
  }
});
if (!fnJ || !fnD) throw new Error("decoder functions J/D not found");

// every `const X = J` declaration (the name may collide with other locals of the embedded library)
const aliasDecls = new Set();   // VariableDeclarator nodes
const aliasNames = new Set();
walk.full(ast, (node) => {
  if (node.type === "VariableDeclarator" && node.id.type === "Identifier" &&
      node.init && node.init.type === "Identifier" && node.init.name === "J") {
    aliasDecls.add(node);
    aliasNames.add(node.id.name);
  }
});
stats.aliasCount = aliasDecls.size;
stats.aliasNames = aliasNames.size;
// note: some alias names are also used by unrelated locals; resolution below decides

// ---------------- 3. array literal + rotation IIFE ----------------
const Jsrc = src.slice(fnJ.start, fnJ.end);
const Dsrc = src.slice(fnD.start, fnD.end);

let arrNode = null;
walk.full(fnD, (node) => {
  if (!arrNode && node.type === "VariableDeclarator" && node.id.type === "Identifier" &&
      node.init && node.init.type === "ArrayExpression") arrNode = node.init;
});
if (!arrNode) throw new Error("string array literal not found inside D");
stats.arrayLiteralLength = arrNode.elements.length;
if (!arrNode.elements.every((e) => e && e.type === "Literal" && typeof e.value === "string")) {
  throw new Error("array literal contains non-string elements");
}

let rotCall = null;
walk.full(ast, (node) => {
  if (rotCall) return;
  if (node.type !== "CallExpression" || node.callee.type !== "FunctionExpression") return;
  if (node.callee.params.length !== 2 || node.arguments.length !== 2) return;
  const [a0, a1] = node.arguments;
  if (a0.type === "Identifier" && a0.name === "D" && a1.type === "Literal" && typeof a1.value === "number") rotCall = node;
});
if (!rotCall) throw new Error("rotation IIFE not found");
stats.rotationCheckValue = rotCall.arguments[1].value;

const ctx = vm.createContext({ console });
vm.runInContext(`${Jsrc}\n${Dsrc}\n`, ctx, { filename: "decoder.js" });
const originalArr = vm.runInContext("D()", ctx).slice();
const iifeSrc = src.slice(rotCall.start, rotCall.end);
const probeSrc = `(() => {
  const op = Array.prototype.push;
  let n = 0;
  Array.prototype.push = function (...a) { n++; return op.apply(this, a); };
  try { ${iifeSrc}; } finally { Array.prototype.push = op; }
  return n;
})()`;
stats.rotationIterations = new vm.Script(probeSrc, { filename: "rotation.js" }).runInContext(ctx);
const arr = vm.runInContext("D()", ctx).slice();
stats.arrayLength = arr.length;
if (arr.length !== originalArr.length) throw new Error("rotation changed array length");
stats.arrayReordered = JSON.stringify(arr) !== JSON.stringify(originalArr);
stats.decodeSamples = {};
for (const hex of [0x5e4, 0x564, 0x822]) stats.decodeSamples["0x" + hex.toString(16)] = arr[hex - OFFSET];

// ---------------- 4. plan replacements ----------------
const iifeRange = { start: rotCall.start, end: rotCall.end };
const replacements = [];

// 4a. array literal -> final rotated order (keeps J() dynamic lookups correct)
const arrayText = "[\n" + arr.map((s) => "  " + JSON.stringify(s)).join(",\n") + ",\n]";
replacements.push({ start: arrNode.start, end: arrNode.end, text: arrayText, kind: "array-reorder" });

// 4b. drop rotation IIFE
replacements.push({
  start: iifeRange.start, end: iifeRange.end,
  text: "void 0 /* [deobf] jsjiami rotation IIFE removed: string array is stored in final decoded order */",
  kind: "iife-removed",
});

// 4c. inline `<alias>(0xHEX)` calls, resolved through the scope manager
let callsSeen = 0, resolvedAliasCalls = 0, replaced = 0, dynamic = 0, extraArgs = 0, inIife = 0;
let unresolvedAliasCalls = 0;
const dynamicSamples = [], aliasUsed = new Set(), hexUsed = [];
walk.full(ast, (node) => {
  if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return;
  const name = node.callee.name;
  if (name !== "J" && !aliasNames.has(name)) return;
  const ref = refByNode.get(node.callee);
  let isDecoder = name === "J";
  if (!isDecoder && ref && ref.resolved) {
    const def = ref.resolved.defs[0] && ref.resolved.defs[0].node;
    isDecoder = !!(def && def.type === "VariableDeclarator" && def.init &&
      def.init.type === "Identifier" && def.init.name === "J");
  }
  if (!isDecoder) return;               // same-named unrelated local, leave it
  resolvedAliasCalls++;
  if (ref && ref.resolved) aliasUsed.add(name);
  const insideIife = node.start >= iifeRange.start && node.end <= iifeRange.end;
  if (insideIife) inIife++;
  const a0 = node.arguments[0];
  const singleLiteral = node.arguments.length === 1 && a0 && a0.type === "Literal" &&
    typeof a0.value === "number" && /^0x/i.test(a0.raw || "");
  if (!singleLiteral) {
    dynamic++;
    if (dynamicSamples.length < 12) dynamicSamples.push(src.slice(node.start, node.end).slice(0, 80));
    return;
  }
  if (node.arguments.length > 1) extraArgs++;
  callsSeen++;
  const value = arr[a0.value - OFFSET];
  hexUsed.push(a0.value);
  if (typeof value !== "string") { stats.undecodable = (stats.undecodable || 0) + 1; return; }
  if (insideIife) return;
  replacements.push({ start: node.start, end: node.end, text: JSON.stringify(value), kind: "string" });
  replaced++;
});
stats.callsResolvingToDecoder = resolvedAliasCalls;
stats.callsSeen = callsSeen;
stats.callsInRotationIife = inIife;
stats.callsReplaced = replaced;
stats.dynamicCalls = dynamic;
stats.dynamicSamples = dynamicSamples;
stats.callsWithExtraArgs = extraArgs;
stats.distinctAliasesUsed = aliasUsed.size;
stats.distinctHexArgs = new Set(hexUsed).size;
if (hexUsed.length) {
  stats.minHexArg = "0x" + Math.min(...hexUsed).toString(16);
  stats.maxHexArg = "0x" + Math.max(...hexUsed).toString(16);
}

// ---------------- 5. apply ----------------
replacements.sort((a, b) => b.start - a.start);
let out = src, prevStart = Infinity;
for (const r of replacements) {
  if (r.end > prevStart) throw new Error("overlapping replacement " + JSON.stringify(r));
  prevStart = r.start;
  out = out.slice(0, r.start) + r.text + out.slice(r.end);
}
stats.outputChars = out.length;
stats.outputBytes = Buffer.byteLength(out);

// ---------------- 6. verify ----------------
stats.parseOk = true; stats.parseError = null;
let ast2 = null;
try {
  ast2 = acorn.parse(out, PARSE_OPTS);
} catch (e) { stats.parseOk = false; stats.parseError = String(e); }
stats.keptDecoderJ = /function\s+J\s*\(/.test(out);
stats.keptDecoderD = /function\s+D\s*\(\)/.test(out);
stats.keptArrayLiteral = out.includes("const yvW = [");
stats.rotationIifeRemoved = !out.includes(")(D, 0x45575)");

try {
  let j2 = null, d2 = null;
  walk.full(ast2, (n) => {
    if (n.type === "FunctionDeclaration" && n.id && n.id.name === "J" && n.params.length === 2) j2 = j2 || n;
    if (n.type === "FunctionDeclaration" && n.id && n.id.name === "D" && n.params.length === 0) d2 = d2 || n;
  });
  const ctx2 = vm.createContext({});
  vm.runInContext(`${out.slice(j2.start, j2.end)}\n${out.slice(d2.start, d2.end)}\n`, ctx2);
  const arr2 = vm.runInContext("D()", ctx2);
  stats.outputArrayLength = arr2.length;
  stats.outputArrayMatchesRotated = JSON.stringify(arr2) === JSON.stringify(arr);
  vm.runInContext(`globalThis.__J = J; globalThis.__hexes = ${JSON.stringify(hexUsed)};`, ctx2);
  const vals = vm.runInContext("__hexes.map((h) => { try { return __J(h); } catch (e) { return null; } })", ctx2);
  let mismatches = 0, missing = 0;
  for (let i = 0; i < hexUsed.length; i++) {
    const expected = arr[hexUsed[i] - OFFSET];
    if (vals[i] === undefined || vals[i] === null) missing++;
    else if (vals[i] !== expected) mismatches++;
  }
  stats.outputJCheck = { checked: hexUsed.length, mismatches, missing };
} catch (e) {
  stats.outputSelfCheckError = String(e);
}

// leftover literal decoder calls (outside string contents, coarse check)
const aliasAlt = [...aliasNames].join("|");
const leftoverRe = new RegExp("\\b(?:" + aliasAlt + "|J)\\s*\\(\\s*0x[0-9a-fA-F]+\\s*,?\\s*\\)", "g");
stats.leftoverLiteralCalls = (out.match(leftoverRe) || []).length;

fs.writeFileSync(OUT, out, "utf8");
fs.writeFileSync(STATS, JSON.stringify(stats, null, 2), "utf8");
console.log(JSON.stringify(stats, null, 2));
