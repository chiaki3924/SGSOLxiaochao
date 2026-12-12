#!/usr/bin/env node
/**
 * 小抄开发台：查数据 / 实时预览 / 一键发布。
 *
 *   node tools/dev.cjs query <kind> <arg> [--dif=103] [--day=30] [--chapter=2] [--json]
 *   node tools/dev.cjs serve [--port=7788]
 *   node tools/dev.cjs ship [--yes]
 *
 * kind:
 *   event <事件ID>        奇遇/首领事件：真实选项表 + 面板渲染结果
 *   fight <战斗ID>        战斗：怪物属性/技能 + 面板渲染结果
 *   general <名字|组ID>   武将：全档位字段 + 当前难度下的属性/技能
 *   diff <难度ID|all>     难度行（含绝境 EXDifficultySelection）
 *   spell <ID|名字>       技能表
 *   city <城ID|名字>       关卡/章节：这一城会刷哪些事件
 *   search <关键字>        跨事件/战斗/武将/技能搜关键字
 *
 * 所有面板文案都是 src/bilibili.deobf.js 里真实函数跑出来的，改完源码存盘即可在
 * serve 模式里看到效果，不用开游戏。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');
const { createSandbox, DEFAULT_CFG_DIR, DEFAULT_SRC } = require('./lib/xc-sandbox.cjs');

const ROOT = path.join(__dirname, '..');
const SRC = DEFAULT_SRC;
const OUT = path.join(ROOT, 'app', 'bilibili.js');
const GAME_APP = process.env.XC_GAME_APP || 'E:/Program Files (x86)/SGSOL/resources/app';

const SEED_PRESETS = {
    none: [],
    friend: [{ type: 1, attrType: 1, goal: 10, value: 2 }],
    all: [{ type: 1, attrType: 1, goal: 1, value: 2 }],
    enemy: [{ type: 1, attrType: 1, goal: 3, value: 2 }],
};

let state = { sb: null, error: null, mtime: 0, loadedAt: 0, verify: null };

function loadSandbox() {
    const mtime = fs.statSync(SRC).mtimeMs;
    try {
        const sb = createSandbox({ srcPath: SRC });
        state = { sb, error: null, mtime, loadedAt: Date.now(), verify: state.verify };
    } catch (e) {
        state = { sb: null, error: String(e && e.message || e), mtime, loadedAt: Date.now(), verify: state.verify };
    }
    return state;
}

function getSandbox() {
    if (!state.sb && !state.error) loadSandbox();
    if (!state.sb) throw new Error('沙箱加载失败: ' + state.error);
    return state.sb;
}

function applyContext(sb, ctx = {}) {
    const patch = {};
    if (ctx.difficulty != null && ctx.difficulty !== '') patch.difficulty = Number(ctx.difficulty) || 0;
    if (ctx.accday != null && ctx.accday !== '') patch.accday = Number(ctx.accday) || 0;
    if (ctx.chapterId != null && ctx.chapterId !== '') patch.chapterId = Number(ctx.chapterId) || 0;
    if (ctx.passChapter != null && ctx.passChapter !== '') patch.passChapter = Number(ctx.passChapter) || 0;
    if (ctx.seasonId != null && ctx.seasonId !== '') patch.seasonId = Number(ctx.seasonId) || 0;
    if (ctx.seed != null) patch.seedItem = SEED_PRESETS[ctx.seed] || [];
    sb.setContext(patch);
}

const panelLines = (labels) => labels.map((l) => ({ text: l.text || '', color: l.color || '#C4A7E7', bold: !!l.bold, fontSize: l.fontSize || 15 }));

// ------------------------------------------------------------------ 查询
function levelsReferencing(sb, id, cat) {
    const field = cat === 'adventures' ? 'eventadv' : 'eventfight';
    const direct = new Set(sb.R.Level.filter(lv => String(lv[field] || '').split(/[;,]/).map(Number).includes(Number(id))).map(lv => lv.cityID));
    return sb.atlas.seasons.flatMap(s => s.cities.filter(c => c[cat].includes(Number(id))).map(c => ({
        seasonID: s.id, cityID: c.id, cityname: c.name, key: direct.has(c.id) ? field : 'UniversalGroup',
    })));
}

function qEvent(sb, id) {
    const row = (sb.R.Adventure || []).find((a) => String(a.ID) === String(id));
    if (!row) return { kind: 'event', error: '配置里没有事件 ' + id };
    const options = (sb.api.xAdv[id] || []).map((o) => {
        const choose = sb.api.yv[String(o.effect)] || null;
        return {
            index: o.index,
            option: o.option,
            optionText: sb.render.zOptionText(o.option),
            effect: o.effect,
            effecttext: o.effecttext,
            effectvalue: o.effectvalue,
            gettype: choose ? Number(choose.gettype) : null,
            getid: choose ? choose.getid : null,
            get: choose ? choose.get : null,
            lost: choose ? choose.lost : null,
        };
    });
    return {
        kind: 'event',
        id: String(id),
        title: sb.tables.xc[id] ?? null,
        camp: !!sb.render.zV(String(id)),
        row,
        options,
        panel: panelLines(sb.panel(id)),
        usedBy: levelsReferencing(sb, id, 'adventures'),
    };
}

function qFight(sb, id) {
    const row = sb.tables.ym[id];
    if (!row) return { kind: 'fight', error: '配置里没有战斗 ' + id };
    return {
        kind: 'fight',
        id: String(id),
        name: row.name,
        text: row.text,
        iselite: row.iselite,
        Ggroup: row.Ggroup,
        generals: (row.generals || []).map((g) => ({ name: g.generalname, group: g.generalgroup, hide: g.hide, startChapter: g.startChapter })),
        get: row.get,
        panel: panelLines(sb.fightPanel(id)),
        usedBy: levelsReferencing(sb, id, 'fights'),
    };
}

function generalReport(sb, g) {
    const ctx = sb.render.cl();
    const fakeRow = { generals: [g], baseGenerals: [g] };
    const rate = sb.render.cP(fakeRow, 0, ctx);
    const tiers = ['getspell_PT', 'getspell_ZD', 'getspell_KN', 'getspell_EM', 'getspell_LY', 'getspell_JJ1', 'getspell_JJ2', 'getspell_JJ3'];
    const attrs = ['att_PT', 'att_ZD', 'att_KN', 'att_EM', 'att_LY', 'att_JJ1', 'att_JJ2', 'att_JJ3'];
    const [all, special] = sb.render.q1(g, ctx.bigDif, ctx.difficulty);
    return {
        name: g.generalname,
        group: g.generalgroup,
        generalID: g.generalID,
        startChapter: g.startChapter,
        base: { hp: g.hp, maxhp: g.maxhp, cardnum: g.cardnum, draw: g.draw, exshatimes: g.exshatimes, armor: g.armor, getarmor: g.getarmor, otherad: g.otherad },
        getspell: g.getspell,
        tiers: Object.fromEntries(tiers.filter((k) => g[k] != null && g[k] !== '').map((k) => [k, g[k]])),
        attrs: Object.fromEntries(attrs.filter((k) => g[k] != null && g[k] !== '').map((k) => [k, g[k]])),
        ctx: { difficulty: ctx.difficulty, bigDif: ctx.bigDif, desperate: ctx.desperate },
        enemy: sb.render.cU(g, ctx, rate),
        friend: sb.render.cUF(g, ctx),
        skills: all,
        specialSkills: special,
    };
}

function qGeneral(sb, q) {
    const key = String(q);
    const list = sb.tables.generals.filter((g) => g.generalname === key || String(g.generalgroup) === key);
    const hits = list.length ? list : sb.tables.generals.filter((g) => String(g.generalname).includes(key));
    if (!hits.length) return { kind: 'general', error: '找不到武将 ' + key };
    return { kind: 'general', query: key, count: hits.length, rows: hits.slice(0, 40).map((g) => generalReport(sb, g)) };
}

function qDiff(sb, id) {
    const all = [...(sb.R.DifficultySelection || []), ...(sb.R.EXDifficultySelection || [])];
    if (String(id) === 'all' || id == null) {
        return {
            kind: 'diff',
            list: all.filter((r) => String(r.seasonID) === String(sb.tV.seasonId)).map((r) => ({
                difID: r.difID, sdifname: r.sdifname, bdif: r.bdif, bdifname: r.bdifname, desperate: r.difID > 100,
            })),
        };
    }
    const rows = all.filter((r) => String(r.difID) === String(id));
    if (!rows.length) return { kind: 'diff', error: '配置里没有难度 ' + id };
    sb.setContext({ difficulty: Number(id) });
    const ctx = sb.render.cl();
    return { kind: 'diff', difID: Number(id), rows, ctx: { bigDif: ctx.bigDif, desperate: ctx.desperate, diffRow: ctx.diffRow, growRow: ctx.growRow, diffGrowRow: ctx.diffGrowRow } };
}

function qSpell(sb, q) {
    const key = String(q);
    const dict = sb.B9.spellDict;
    const hits = Object.values(dict).filter((s) => String(s.spellid) === key || String(s.name) === key || String(s.name).includes(key));
    if (!hits.length) return { kind: 'spell', error: '技能表里找不到 ' + key };
    return { kind: 'spell', count: hits.length, rows: hits.slice(0, 40) };
}

function qCity(sb, q) {
    const key = String(q);
    const levels = (sb.R.Level || []).filter((lv) => String(lv.cityID) === key || String(lv.cityname || '').includes(key));
    if (!levels.length) return { kind: 'city', error: '找不到城 ' + key };
    const out = levels.slice(0, 30).map((lv) => {
        const events = {};
        for (const k of ['eventadv', 'eventfight', 'universalfight']) {
            if (!lv[k]) continue;
            events[k] = String(lv[k]).split(/[;,]/).filter(Boolean).map((x) => x.trim());
        }
        const season = sb.atlas.seasons.find(s => s.cities.some(c => c.id === lv.cityID));
        const city = season?.cities.find(c => c.id === lv.cityID);
        return { cityID: lv.cityID, cityname: lv.cityname || city?.name, scene: lv.scene, events,
            seasonID: season?.id, chapter: city?.title, candidates: { adventures: city?.adventures || [], fights: city?.fights || [] } };
    });
    return { kind: 'city', count: levels.length, rows: out };
}

function qSearch(sb, q) {
    const key = String(q);
    const ev = (sb.R.Adventure || []).filter((a) => JSON.stringify(a).includes(key)).slice(0, 20)
        .map((a) => ({ type: 'event', id: a.ID, title: sb.tables.xc[a.ID] ?? null }));
    const fi = (sb.R.Fight || []).filter((f) => JSON.stringify(f).includes(key)).slice(0, 20)
        .map((f) => ({ type: 'fight', id: f.fightID, name: sb.tables.ym[f.fightID]?.name ?? null }));
    const ge = sb.tables.generals.filter((g) => String(g.generalname).includes(key)).slice(0, 20)
        .map((g) => ({ type: 'general', id: g.generalgroup, name: g.generalname }));
    const sp = Object.values(sb.B9.spellDict).filter((s) => String(s.name).includes(key)).slice(0, 20)
        .map((s) => ({ type: 'spell', id: s.spellid, name: s.name }));
    return { kind: 'search', query: key, hits: [...ev, ...fi, ...ge, ...sp] };
}

const QUERIES = { event: qEvent, fight: qFight, general: qGeneral, diff: qDiff, spell: qSpell, city: qCity, search: qSearch };

// ------------------------------------------------------------------ 文本输出
function fmt(res) {
    const L = [];
    if (res.error) return '!! ' + res.error;
    if (res.kind === 'event') {
        L.push('事件 ' + res.id + ' 「' + (res.title ?? '?') + '」' + (res.camp ? '（判定为营地，不画面板）' : ''));
        L.push('选项:');
        for (const o of res.options) {
            L.push('  [' + o.index + '] ' + o.optionText + '  effect=' + o.effect
                + (o.gettype != null ? '  gettype=' + o.gettype + ' getid=' + o.getid + ' get=' + o.get : '')
                + (o.effectvalue ? '  value=' + o.effectvalue : ''));
        }
        L.push('面板:');
        for (const p of res.panel) L.push('  | ' + p.text.replace(/\n/g, '\n  | '));
        if (res.usedBy.length) L.push('关卡引用: ' + res.usedBy.map((u) => u.cityID + '(' + (u.cityname || '') + ')/' + u.key).join(', '));
    } else if (res.kind === 'fight') {
        L.push('战斗 ' + res.id + ' 「' + (res.name ?? '?') + '」 elite=' + res.iselite + ' 组=' + res.Ggroup);
        L.push('武将: ' + res.generals.map((g) => g.name + '(' + g.group + ')').join(' / '));
        L.push('面板:');
        for (const p of res.panel) L.push('  | ' + p.text.replace(/\n/g, '\n  | '));
        if (res.usedBy.length) L.push('关卡引用: ' + res.usedBy.map((u) => u.cityID + '(' + (u.cityname || '') + ')/' + u.key).join(', '));
    } else if (res.kind === 'general') {
        L.push('武将查询 ' + res.query + '：命中 ' + res.count + ' 行');
        for (const g of res.rows) {
            L.push('— ' + g.name + ' 组=' + g.group + ' 难度' + g.ctx.difficulty + '(bigDif ' + g.ctx.bigDif + (g.ctx.desperate ? ' 绝境' : '') + ')');
            L.push('  基础: ' + JSON.stringify(g.base));
            L.push('  敌人: ' + g.enemy + '   队友: ' + g.friend);
            L.push('  技能: ' + g.skills.join(' ') + (g.specialSkills.length ? '   特殊: ' + g.specialSkills.join(' ') : ''));
            if (Object.keys(g.tiers).length) L.push('  技能档位: ' + JSON.stringify(g.tiers));
            if (Object.keys(g.attrs).length) L.push('  属性档位: ' + JSON.stringify(g.attrs));
        }
    } else if (res.kind === 'diff') {
        if (res.list) {
            for (const r of res.list) L.push('  ' + r.difID + '  ' + (r.sdifname || '') + '  bdif=' + r.bdif + (r.desperate ? '  [绝境]' : ''));
        } else {
            for (const r of res.rows) L.push('难度 ' + r.difID + ' 季节' + r.seasonID + ': ' + JSON.stringify(r));
            L.push('上下文: bigDif=' + res.ctx.bigDif + ' 绝境=' + res.ctx.desperate);
        }
    } else if (res.kind === 'spell') {
        for (const s of res.rows) L.push(s.spellid + '  ' + s.name + '  ' + (s.desc || ''));
    } else if (res.kind === 'city') {
        for (const c of res.rows) {
            L.push(`S${c.seasonID} ${c.chapter || ''} ${c.cityID} ${c.cityname || ''}`);
            L.push('  候选奇遇: ' + c.candidates.adventures.join(', '));
            L.push('  候选战斗: ' + c.candidates.fights.join(', '));
        }
    } else if (res.kind === 'search') {
        for (const h of res.hits) L.push('  ' + h.type + ' ' + h.id + ' ' + (h.title || h.name || ''));
        if (!res.hits.length) L.push('  （无命中）');
    }
    return L.join('\n');
}

// ------------------------------------------------------------------ CLI
function parseArgs(argv) {
    const flags = {};
    const rest = [];
    for (const a of argv) {
        const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
        if (m) flags[m[1]] = m[2] === undefined ? true : m[2];
        else rest.push(a);
    }
    return { flags, rest };
}

function cmdQuery(argv) {
    const { flags, rest } = parseArgs(argv);
    const [kind, arg] = rest;
    if (!kind || !QUERIES[kind]) {
        console.log('用法: node tools/dev.cjs query <event|fight|general|diff|spell|city|search> <参数> [--dif=] [--day=] [--chapter=] [--pass=] [--season=] [--seed=none|friend|all|enemy] [--json]');
        process.exit(1);
    }
    const sb = getSandbox();
    applyContext(sb, {
        difficulty: flags.dif, accday: flags.day, chapterId: flags.chapter,
        passChapter: flags.pass, seasonId: flags.season, seed: flags.seed,
    });
    const res = QUERIES[kind](sb, arg);
    console.log(flags.json ? JSON.stringify(res, null, 2) : fmt(res));
}

function runNode(args) {
    const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' });
    return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

function gameRunning() {
    if (process.platform !== 'win32') return false;
    const r = spawnSync('tasklist', [], { encoding: 'utf8' });
    return /sgsol/i.test(r.stdout || '');
}

function cmdShip(argv) {
    const { flags } = parseArgs(argv);
    console.log('[ship] 1/4 离线验证');
    const v = runNode([path.join('tools', 'verify-rogue-options.cjs')]);
    if (v.code !== 0) { console.log(v.out); console.log('[ship] 验证未通过，中止'); process.exit(1); }
    console.log('  通过');

    console.log('[ship] 2/4 生成 app/bilibili.js');
    const b = runNode([path.join('patch', 'apply-bridge.js'), path.join('src', 'bilibili.deobf.js'), path.join('app', 'bilibili.js')]);
    console.log(b.out.trim());
    if (b.code !== 0) { console.log('[ship] 生成失败，中止'); process.exit(1); }

    console.log('[ship] 3/4 检查游戏进程');
    if (gameRunning() && !flags.yes) {
        console.log('[ship] 游戏正在运行，覆盖后需要重启才生效；确认请加 --yes');
        process.exit(1);
    }

    console.log('[ship] 4/4 备份并安装到 ' + GAME_APP);
    const target = path.join(GAME_APP, 'bilibili.js');
    if (!fs.existsSync(target)) { console.log('[ship] 找不到 ' + target + '，用 XC_GAME_APP 指定目录'); process.exit(1); }
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const backup = target + '.bak-' + stamp;
    fs.copyFileSync(target, backup);
    fs.copyFileSync(OUT, target);
    console.log('  备份: ' + backup);
    console.log('  已安装: ' + target + ' (' + fs.statSync(target).size + ' 字节)');
    console.log('[ship] 完成，重启游戏生效');
}

// ------------------------------------------------------------------ serve
const PAGE = `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>小抄开发台</title>
<style>
:root{color-scheme:dark}
body{margin:0;background:#14101c;color:#e8e0f5;font:14px/1.5 "Microsoft YaHei",system-ui,sans-serif}
header{display:flex;gap:12px;align-items:center;padding:10px 16px;background:#1e1829;border-bottom:1px solid #33294a}
header b{color:#C4A7E7}
#status{font-size:12px;color:#9a8fb0;flex:1}
#status.err{color:#f04155}
main{display:grid;grid-template-columns:300px 1fr;gap:0;height:calc(100vh - 49px)}
#side{border-right:1px solid #33294a;padding:12px;overflow:auto}
#main{padding:12px 16px;overflow:auto}
label{display:block;margin:8px 0 2px;font-size:12px;color:#9a8fb0}
input,select,button{background:#221a30;color:#e8e0f5;border:1px solid #3d3157;border-radius:4px;padding:5px 8px;font:inherit}
input{width:100%;box-sizing:border-box}
button{cursor:pointer;margin:6px 4px 0 0}
button:hover{border-color:#C4A7E7}
#panel{background:#1b1526;border:1px solid #33294a;border-radius:6px;padding:12px 16px;margin:8px 0 16px;min-height:60px}
#panel div{white-space:pre-wrap}
pre{background:#1b1526;border:1px solid #33294a;border-radius:6px;padding:12px;overflow:auto;max-height:40vh;font-size:12px}
table{border-collapse:collapse;width:100%;font-size:12px;margin-bottom:16px}
th,td{border:1px solid #33294a;padding:4px 6px;text-align:left}
th{color:#C4A7E7}
h3{margin:16px 0 6px;color:#C4A7E7;font-size:14px}
</style></head><body>
<header><b>小抄开发台</b><span id="status">加载中…</span>
<button onclick="reload()">重载源码</button><button onclick="verify()">跑验证</button><button onclick="build()">生成 app/bilibili.js</button></header>
<main><div id="side">
<label>难度 difID（1-25 普通，101-129 绝境）</label><input id="dif" type="number" value="1" list="difs"><datalist id="difs"></datalist>
<label>累计天数 accday</label><input id="day" type="number" value="0">
<label>当前城 chapterId</label><input id="chapter" type="number" value="2">
<label>已通章节 passChapter</label><input id="pass" type="number" value="1">
<label>赛季 seasonId</label><input id="season" type="number" value="3">
<label>种子加成</label><select id="seed"><option value="none">无</option><option value="friend">队友+2血</option><option value="all">全体+2血</option><option value="enemy">敌人+2血</option></select>
<label>查询类型</label><select id="kind"><option>event</option><option>fight</option><option>general</option><option>diff</option><option>spell</option><option>city</option><option>search</option></select>
<label>参数（事件ID / 战斗ID / 武将名 / 难度ID / 关键字）</label><input id="q" value="10380057">
<button onclick="run()">查询</button>
<div id="hits"></div>
</div><div id="main"><div id="out">左边填好点「查询」。</div></div></main>
<script>
const $=(id)=>document.getElementById(id);
const ctx=()=>({difficulty:$('dif').value,accday:$('day').value,chapterId:$('chapter').value,passChapter:$('pass').value,seasonId:$('season').value,seed:$('seed').value});
async function api(p,opt){const r=await fetch(p,opt);return r.json();}
async function status(){const s=await api('/api/status');const el=$('status');
 el.className=s.error?'err':'';el.textContent=(s.error?('源码加载失败: '+s.error):('源码 OK · 配置 '+s.cfgDir+' · 事件 '+s.counts.events+' / 战斗 '+s.counts.fights+' / 武将 '+s.counts.generals))+(s.verify?(' · 验证: '+(s.verify.ok?'通过':'未通过')):'');
 const dl=$('difs');dl.innerHTML=s.difs.map(d=>'<option value="'+d+'">').join('');}
async function run(){const k=$('kind').value,q=$('q').value;
 await api('/api/context',{method:'POST',body:JSON.stringify(ctx())});
 const r=await api('/api/query?kind='+k+'&q='+encodeURIComponent(q));
 if(r.error){$('out').innerHTML='<pre>'+r.error+'</pre>';return;}
 let h='';
 if(r.panel){h+='<h3>面板预览（'+r.panel.length+' 行）</h3><div id="panel">'+r.panel.map(p=>'<div style="color:'+p.color+';font-size:'+p.fontSize+'px;font-weight:'+(p.bold?700:400)+'">'+p.text.replace(/</g,'&lt;')+'</div>').join('')+'</div>';}
 if(r.options){h+='<h3>真实选项表</h3><table><tr><th>#</th><th>选项</th><th>effect</th><th>gettype</th><th>getid</th><th>get</th><th>value</th></tr>'+r.options.map(o=>'<tr><td>'+o.index+'</td><td>'+o.optionText+'</td><td>'+o.effect+'</td><td>'+(o.gettype??'')+'</td><td>'+(o.getid??'')+'</td><td>'+(o.get??'')+'</td><td>'+(o.effectvalue??'')+'</td></tr>').join('')+'</table>';}
 if(r.rows&&r.kind==='general'){h+='<h3>武将（'+r.count+' 行）</h3><table><tr><th>名字</th><th>组</th><th>敌人</th><th>队友</th><th>技能</th><th>特殊</th></tr>'+r.rows.map(g=>'<tr><td>'+g.name+'</td><td>'+g.group+'</td><td>'+g.enemy+'</td><td>'+g.friend+'</td><td>'+g.skills.join(' ')+'</td><td>'+g.specialSkills.join(' ')+'</td></tr>').join('')+'</table>';}
 if(r.hits){h+='<h3>命中</h3><table><tr><th>类型</th><th>ID</th><th>名字</th></tr>'+r.hits.map(x=>'<tr><td>'+x.type+'</td><td>'+x.id+'</td><td>'+(x.title||x.name||'')+'</td></tr>').join('')+'</table>';}
 h+='<h3>原始数据</h3><pre>'+JSON.stringify(r,null,2).replace(/</g,'&lt;')+'</pre>';
 $('out').innerHTML=h;}
async function reload(){await api('/api/reload',{method:'POST'});await status();}
async function verify(){const r=await api('/api/verify',{method:'POST'});$('out').innerHTML='<h3>验证输出</h3><pre>'+r.out.replace(/</g,'&lt;')+'</pre>';await status();}
async function build(){const r=await api('/api/build',{method:'POST'});$('out').innerHTML='<h3>生成结果</h3><pre>'+r.out.replace(/</g,'&lt;')+'</pre>';}
status();
</script></body></html>`;

function readBody(req) {
    return new Promise((resolve) => {
        let data = '';
        req.on('data', (c) => { data += c; });
        req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
    });
}

function cmdServe(argv) {
    const { flags } = parseArgs(argv);
    const port = Number(flags.port) || 7788;
    loadSandbox();

    let timer = null;
    try {
        fs.watch(SRC, () => {
            clearTimeout(timer);
            timer = setTimeout(() => { loadSandbox(); console.log('[dev] 源码变更，已重载' + (state.error ? '（失败: ' + state.error + '）' : '')); }, 300);
        });
    } catch (e) {
        console.log('[dev] 文件监听失败: ' + e.message);
    }

    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const send = (obj, code = 200) => {
            res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(obj));
        };
        try {
            if (url.pathname === '/') {
                res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
                return res.end(PAGE);
            }
            if (url.pathname === '/api/status') {
                const sb = state.sb;
                return send({
                    error: state.error,
                    cfgDir: DEFAULT_CFG_DIR,
                    mtime: state.mtime,
                    verify: state.verify,
                    counts: sb ? { events: (sb.R.Adventure || []).length, fights: (sb.R.Fight || []).length, generals: sb.tables.generals.length } : {},
                    difs: sb ? [...new Set([...(sb.R.DifficultySelection || []), ...(sb.R.EXDifficultySelection || [])].map((r) => r.difID))].sort((a, b) => a - b) : [],
                });
            }
            if (url.pathname === '/api/context' && req.method === 'POST') {
                applyContext(getSandbox(), await readBody(req));
                return send({ ok: true, ctx: { ...getSandbox().tV } });
            }
            if (url.pathname === '/api/query') {
                const kind = url.searchParams.get('kind');
                const q = url.searchParams.get('q');
                if (!QUERIES[kind]) return send({ error: '未知查询类型 ' + kind }, 400);
                return send(QUERIES[kind](getSandbox(), q));
            }
            if (url.pathname === '/api/reload' && req.method === 'POST') {
                loadSandbox();
                return send({ ok: !state.error, error: state.error });
            }
            if (url.pathname === '/api/verify' && req.method === 'POST') {
                const r = runNode([path.join('tools', 'verify-rogue-options.cjs')]);
                state.verify = { ok: r.code === 0, at: new Date().toISOString() };
                return send({ ok: r.code === 0, out: r.out });
            }
            if (url.pathname === '/api/build' && req.method === 'POST') {
                const r = runNode([path.join('patch', 'apply-bridge.js'), path.join('src', 'bilibili.deobf.js'), path.join('app', 'bilibili.js')]);
                return send({ ok: r.code === 0, out: r.out });
            }
            send({ error: 'not found' }, 404);
        } catch (e) {
            send({ error: String(e && e.message || e) }, 500);
        }
    });
    server.listen(port, '127.0.0.1', () => {
        console.log('[dev] http://127.0.0.1:' + port + '  （改 src/bilibili.deobf.js 存盘自动重载）');
    });
}

// ------------------------------------------------------------------ main
const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'query') cmdQuery(rest);
else if (cmd === 'serve') cmdServe(rest);
else if (cmd === 'ship') cmdShip(rest);
else {
    console.log('用法:\n  node tools/dev.cjs query <event|fight|general|diff|spell|city|search> <参数> [--dif=] [--day=] [--chapter=] [--seed=] [--json]\n  node tools/dev.cjs serve [--port=7788]\n  node tools/dev.cjs ship [--yes]');
    process.exit(cmd ? 1 : 0);
}
