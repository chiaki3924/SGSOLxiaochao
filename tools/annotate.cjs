/* annotate.cjs — map hook sites to enclosing functions/modules */
"use strict";
const fs = require("fs");
const acorn = require("acorn");
const walk = require("acorn-walk");
const path = require("path");
const OUT = path.join(__dirname, "..", "analysis");

const s = fs.readFileSync(path.join(__dirname, "..", "src", "bilibili.deobf.js"), "utf8");
const lineOf = (off) => s.slice(0, off).split("\n").length;
const ast = acorn.parse(s, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, ranges: true });
const parent = new WeakMap();
walk.fullAncestor(ast, (node, st, ancestors) => {
  if (ancestors.length > 1) parent.set(node, ancestors[ancestors.length - 2]);
});

function propName(n) { if (!n) return null; if (n.type === "Identifier") return n.name; if (n.type === "Literal" && typeof n.value === "string") return n.value; return null; }
function text(n, max = 120) { if (!n) return ""; let t = s.slice(n.start, n.end).replace(/\s+/g, " ").trim(); return t.length > max ? t.slice(0, max) + "…" : t; }

// name of a function node (declaration id, assignment target, or IIFE)
function fnName(fn) {
  if (fn.id) return fn.id.name;
  const p = parent.get(fn);
  if (!p) return "(anon)";
  if (p.type === "VariableDeclarator" && p.init === fn) return propName(p.id) || "(anon)";
  if (p.type === "AssignmentExpression" && p.right === fn) {
    const l = p.left;
    return (l.type === "Identifier" ? l.name : text(l, 40)) || "(anon)";
  }
  if (p.type === "CallExpression" && p.callee === fn) return "IIFE";
  return "(anon)";
}
function chain(node) {
  const names = [];
  let n = parent.get(node);
  while (n) {
    if (n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression") names.push(fnName(n));
    n = parent.get(n);
  }
  return names;
}

// collect string literals that look like game class / window names inside the nearest enclosing function scope
function nearestFn(node) {
  let n = parent.get(node);
  while (n) { if (n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression") return n; n = parent.get(n); }
  return null;
}
function classNamesIn(fn) {
  if (!fn) return [];
  const names = new Set();
  walk.full(fn, (n) => {
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression") {
      const pn = propName(n.callee.property);
      if ((pn === "class" || pn === "get") && n.callee.object.type === "Identifier" && n.callee.object.name === "Hg") {
        const a0 = n.arguments[0];
        if (a0 && a0.type === "Literal" && typeof a0.value === "string") names.add((pn === "get" ? "Win:" : "") + a0.value);
      }
      if (pn === "getInstance" && n.callee.object.type === "MemberExpression") {
        const a0 = n.arguments[0];
        if (a0 && a0.type === "Literal" && typeof a0.value === "string") names.add("Laya:" + a0.value);
      }
    }
  });
  return Array.from(names);
}

const hooks = [];
walk.full(ast, (node) => {
  if (node.type !== "CallExpression") return;
  const cn = node.callee.type === "Identifier" ? node.callee.name : (node.callee.type === "MemberExpression" ? propName(node.callee.property) : null);
  if (cn !== "T3" && cn !== "ms") return;
  const target = node.arguments[0], prop = node.arguments[1];
  if (!target || !prop) return;
  const fn = nearestFn(node);
  hooks.push({
    line: lineOf(node.start), kind: cn, chain: chain(node).slice(0, 6), target: text(target, 120),
    prop: prop.type === "Literal" ? prop.value : text(prop, 50),
    classes: classNamesIn(fn).slice(0, 14),
    t3desc: text(node.arguments[2], 80),
  });
});
fs.writeFileSync(path.join(OUT, "hooks-annotated.json"), JSON.stringify(hooks, null, 1), "utf8");
fs.writeFileSync(path.join(OUT, "hooks-annotated.txt"), hooks.map((h) => `L${h.line} [${h.kind}] ${h.prop}  target=${h.target}\n    scope=${h.chain.join(" < ")}\n    classes=${h.classes.join(", ")}`).join("\n"), "utf8");

// enclosing-function context for interesting lines
const keyLines = [13877, 14184, 14357, 14471, 14679, 14960, 29900, 29990, 30711, 30728, 27241, 27413, 27600, 27721, 28864, 19108, 15081, 4973, 5329, 5317, 8240, 8340, 9735, 25361, 13171, 13133];
const fnByLine = [];
walk.full(ast, (n) => {
  if (n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression") {
    const st = lineOf(n.start), en = lineOf(n.end);
    if (en - st > 25) fnByLine.push({ name: fnName(n), start: st, end: en, params: n.params.length });
  }
});
fs.writeFileSync(path.join(OUT, "big-functions.txt"), fnByLine.sort((a, b) => (b.end - b.start) - (a.end - a.start)).map((f) => `${f.name}  L${f.start}-${f.end}  (${f.end - f.start} lines)`).join("\n"), "utf8");

for (const L of keyLines) {
  const fns = fnByLine.filter((f) => f.start <= L && f.end >= L).sort((a, b) => (a.end - a.start) - (b.end - b.start));
  console.log(`L${L}: ` + (fns.map((f) => `${f.name}@L${f.start}`).join(" < ") || "(top-level)"));
}
console.log("hooks annotated:", hooks.length);
