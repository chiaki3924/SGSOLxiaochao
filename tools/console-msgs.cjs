/* console-msgs.cjs — 提取 src/bilibili.deobf.js 里所有 console 日志文案（去重） */
"use strict";
const fs = require("fs");
const path = require("path");

const s = fs.readFileSync(path.join(__dirname, "..", "src", "bilibili.deobf.js"), "utf8");
console.log("lines", s.split("\n").length, "chars", s.length);
// collect console.<x>( first string arg ) occurrences
const re = /console\s*\[\s*["'](log|info|warn|error|debug)["']\s*\]\s*\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/g;
const msgs = [];
let m;
while ((m = re.exec(s))) { msgs.push(m[2] ?? m[3]); }
// also console.log(...) form
const re2 = /console\.(log|info|warn|error|debug)\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/g;
while ((m = re2.exec(s))) { msgs.push(m[2] ?? m[3]); }
const uniq = [...new Set(msgs)].map(x => { try { return JSON.parse('"'+x+'"'); } catch { return x; } });
console.log("total distinct console msg:", uniq.length);
uniq.forEach((x,i)=>{ if (x.length>0) console.log(`${i}\t${x}`); });
