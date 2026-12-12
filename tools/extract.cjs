/* extract.cjs — 从 src/bilibili.deobf.js 提取分析产物（日志标签/hook/类名/监听器）到 analysis/ */
"use strict";
const fs = require("fs");
const acorn = require("acorn");
const walk = require("acorn-walk");
const path = require("path");

const OUTDIR = path.join(__dirname, "..", "analysis");
fs.mkdirSync(OUTDIR, { recursive: true });
const s = fs.readFileSync(path.join(__dirname, "..", "src", "bilibili.deobf.js"), "utf8");
const lineOf = (off) => s.slice(0, off).split("\n").length;
const ast = acorn.parse(s, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, ranges: true });

function propName(node) {
  if (!node) return null;
  if (node.type === "Identifier") return node.name;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  return null;
}
function objName(node) {
  if (!node) return null;
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression") return (objName(node.object) || "?") + "." + (propName(node.property) || "?");
  if (node.type === "ThisExpression") return "this";
  return node.type;
}
function textOf(node, max = 160) {
  if (!node) return "";
  let t = s.slice(node.start, node.end).replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}
function stringOf(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral") return node.quasis.map((q) => q.value.cooked).join("${...}");
  return null;
}

// ---------- console calls ----------
const consoleCalls = [];
walk.full(ast, (node) => {
  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return;
  if (objName(node.callee.object) !== "console") return;
  const method = propName(node.callee.property);
  if (!method) return;
  const msg = stringOf(node.arguments[0]);
  const tagMatch = msg ? msg.match(/^\s*(?:%c)?\s*(\[[^\]]{1,30}\])/) : null;
  consoleCalls.push({
    line: lineOf(node.start), method,
    tag: tagMatch ? tagMatch[1] : "",
    msg: msg ? msg.slice(0, 220) : "(non-literal) " + textOf(node.arguments[0] || node, 130),
    args: node.arguments.length,
  });
});
fs.writeFileSync(path.join(OUTDIR, "console.txt"), consoleCalls.map((c) => `L${c.line} [${c.method}]${c.tag ? " " + c.tag : ""} :: ${c.msg}`).join("\n"), "utf8");
const tagCount = {};
for (const c of consoleCalls) tagCount[c.tag || "(no-tag)"] = (tagCount[c.tag || "(no-tag)"] || 0) + 1;
fs.writeFileSync(path.join(OUTDIR, "console-tags.json"), JSON.stringify({ total: consoleCalls.length, tags: tagCount }, null, 2), "utf8");

// ---------- T3 / ms hook helpers ----------
function collectPatches(calleeName, label, propArgIndex, targetArgIndex) {
  const out = [];
  walk.full(ast, (node) => {
    if (node.type !== "CallExpression" || node.callee.type !== "Identifier" || node.callee.name !== calleeName) return;
    const target = node.arguments[targetArgIndex];
    const prop = node.arguments[propArgIndex];
    if (!target || !prop) return;
    const pn = stringOf(prop);
    out.push({
      line: lineOf(node.start), target: textOf(target, 140),
      prop: pn !== null ? pn : textOf(prop, 60),
      desc: textOf(node.arguments[propArgIndex + 1], 110),
    });
  });
  fs.writeFileSync(path.join(OUTDIR, label + ".txt"), out.map((o) => `L${o.line}  ${o.target}  .${o.prop}${o.desc ? "  DESC=" + o.desc : ""}`).join("\n"), "utf8");
  return out;
}
const t3 = collectPatches("T3", "hooks-T3", 1, 0);
const ms = collectPatches("ms", "hooks-ms", 1, 0);

// Object.defineProperty(target, prop, desc)
const directDP = [];
walk.full(ast, (node) => {
  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return;
  if (propName(node.callee.property) !== "defineProperty") return;
  if (objName(node.callee.object) !== "Object") return;
  const target = node.arguments[0], prop = node.arguments[1], desc = node.arguments[2];
  directDP.push({ line: lineOf(node.start), target: textOf(target, 140), prop: textOf(prop, 60), desc: textOf(desc, 110) });
});
fs.writeFileSync(path.join(OUTDIR, "hooks-defineProperty.txt"), directDP.map((o) => `L${o.line}  ${o.target}  .${o.prop}  DESC=${o.desc}`).join("\n"), "utf8");

// ---------- game class lookups ----------
const classNames = [];
walk.full(ast, (node) => {
  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return;
  if (propName(node.callee.property) === "getInstance" && objName(node.callee.object) === "Laya.ClassUtils") {
    classNames.push({ line: lineOf(node.start), kind: "Laya.ClassUtils.getInstance", name: stringOf(node.arguments[0]) });
  }
  if (propName(node.callee.property) === "class" && node.callee.object.type === "Identifier" && node.callee.object.name === "Hg") {
    classNames.push({ line: lineOf(node.start), kind: "Hg.class", name: stringOf(node.arguments[0]) });
  }
  if (propName(node.callee.property) === "get" && node.callee.object.type === "Identifier" && node.callee.object.name === "Hg") {
    classNames.push({ line: lineOf(node.start), kind: "Hg.get(window)", name: stringOf(node.arguments[0]) });
  }
});
const uniqClasses = {};
for (const c of classNames) (uniqClasses[(c.kind === "Hg.get(window)" ? "Win:" : "") + (c.name || "(dynamic)")] ||= []).push(c.line);
const sorted = Object.entries(uniqClasses).sort((a, b) => b[1].length - a[1].length);
fs.writeFileSync(path.join(OUTDIR, "game-classes.json"), JSON.stringify({ total: classNames.length, unique: Object.fromEntries(sorted) }, null, 2), "utf8");
fs.writeFileSync(path.join(OUTDIR, "game-classes.txt"), sorted.map(([n, ls]) => `${n}  (${ls.length})  L${ls.slice(0, 10).join(",")}`).join("\n"), "utf8");

// ---------- window globals assigned ----------
const globals = [];
walk.full(ast, (node) => {
  if (node.type !== "AssignmentExpression") return;
  const left = node.left;
  if (left.type !== "MemberExpression" || left.object.type !== "Identifier" || left.object.name !== "window") return;
  const pn = propName(left.property);
  if (!pn) return;
  globals.push({ line: lineOf(node.start), name: pn, value: textOf(node.right, 90) });
});
fs.writeFileSync(path.join(OUTDIR, "window-assign.txt"), globals.map((g) => `L${g.line} window.${g.name} = ${g.value}`).join("\n"), "utf8");

// ---------- listeners ----------
const listeners = [];
walk.full(ast, (node) => {
  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return;
  const pn = propName(node.callee.property);
  if (pn !== "addEventListener" && pn !== "on") return;
  listeners.push({ line: lineOf(node.start), target: textOf(node.callee.object, 60), method: pn, event: stringOf(node.arguments[0]) });
});
fs.writeFileSync(path.join(OUTDIR, "listeners.txt"), listeners.map((l) => `L${l.line} ${l.target}.${l.method}(${l.event})`).join("\n"), "utf8");

// ---------- console tag summary ----------
console.log(JSON.stringify({
  consoleCalls: consoleCalls.length, tagCount,
  t3: t3.length, ms: ms.length, directDefineProperty: directDP.length,
  classLookups: classNames.length, uniqueClassNames: sorted.length,
  windowAssignments: globals.length, listeners: listeners.length,
}, null, 2));
