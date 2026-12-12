'use strict';
/**
 * 山河图渲染沙箱：把 src/bilibili.deobf.js 里的真实函数抠出来，
 * 配上解密后的官方配置跑一遍，得到「小抄在游戏里会画出什么」。
 *
 * tools/verify-rogue-options.cjs（回归验证）和 tools/dev.cjs（数据速查 / 实时预览）
 * 共用这一份，避免两边各抄一套解析逻辑。
 *
 * 用法：
 *   const { createSandbox } = require('./lib/xc-sandbox.cjs');
 *   const sb = createSandbox();          // 使用 XC_CFG_DIR 或系统临时目录下的 sgsjson
 *   sb.setContext({ difficulty: 103, accday: 30, chapterId: 2 });
 *   sb.panel(10380057);                  // -> [{ text, color, bold, fontSize }, ...]
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_CFG_DIR = process.env.XC_CFG_DIR || path.join(require('node:os').tmpdir(), 'sgsjson');
const DEFAULT_SRC = path.join(__dirname, '..', '..', 'src', 'bilibili.deobf.js');

function extractBlock(src, startMarker) {
    const i = src.indexOf(startMarker);
    if (i < 0) throw new Error('源码里找不到: ' + startMarker);
    let depth = 0;
    let inStr = null;
    let esc = false;
    let started = false;
    for (let k = i; k < src.length; k++) {
        const c = src[k];
        if (inStr) {
            if (esc) { esc = false; continue; }
            if (c === '\\') { esc = true; continue; }
            if (c === inStr) inStr = null;
            continue;
        }
        if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
        if (c === '{') { depth++; started = true; }
        else if (c === '}') {
            depth--;
            if (started && depth === 0) return src.slice(i, k + 1);
        }
    }
    throw new Error('括号不匹配: ' + startMarker);
}

function extractFunction(src, name) {
    return extractBlock(src, 'function ' + name + '(');
}

function extractSlice(src, startMarker, endMarker) {
    const i = src.indexOf(startMarker);
    if (i < 0) throw new Error('源码里找不到: ' + startMarker);
    const j = src.indexOf(endMarker, i + startMarker.length);
    if (j < 0) throw new Error('源码里找不到结束标记: ' + endMarker);
    return src.slice(i, j);
}

// 同名函数在同一作用域里重复声明时，后面的会覆盖前面的（函数提升），
// 补丁里新加的函数一旦撞名就会静默失效，这里直接拦住。
function assertNoShadowing(source, names) {
    const acorn = require('acorn');
    const eslintScope = require('eslint-scope');
    const ast = acorn.parse(source, { ecmaVersion: 2022, sourceType: 'script', locations: true, ranges: true });
    const manager = eslintScope.analyze(ast, { ecmaVersion: 2022, nodejsScope: true, ignoreEval: true });
    const problems = [];
    for (const scope of manager.scopes) {
        for (const variable of scope.variables) {
            if (!names.includes(variable.name)) continue;
            if (variable.defs.length > 1) {
                problems.push(variable.name + ' 在作用域(起始行 ' + scope.block.loc.start.line + ')重复声明于行 '
                    + variable.defs.map((d) => d.name.loc.start.line).join(', '));
            }
        }
    }
    return problems;
}

function readJson(dir, name) {
    return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
}

function createSandbox(options = {}) {
    const cfgDir = options.cfgDir || DEFAULT_CFG_DIR;
    const srcPath = options.srcPath || DEFAULT_SRC;
    const src = fs.readFileSync(srcPath, 'utf8');

    const hd = options.files ? options.files.hd_roguelike : readJson(cfgDir, 'hd_roguelike.json');
    const spellCfg = options.files ? options.files.cha_spell : readJson(cfgDir, 'cha_spell.json');
    const cardCfg = options.files ? options.files.sys_playcard : readJson(cfgDir, 'sys_playcard.json');
    const J = () => '';
    const parse = new Function(['xcRogueItems','xcRogueOptions','xcAtlasTables'].map(name => extractFunction(src,name)).join('\n') + '\nreturn xcAtlasTables;')();
    const {root:R, api, tables} = parse({'hd_roguelike.sgs':hd, 'cha_spell.sgs':spellCfg, 'sys_playcard.sgs':cardCfg});
    const {y0,g,xB,xE,xV,generals,yZ,ym,xc,xO} = tables;

    const yk = (arr, key, fn) => {
        const out = {};
        for (const row of arr ?? []) {
            const season = row.seasonID;
            if (season == null) continue;
            (out[season] ||= {})[row[key]] = fn(row);
        }
        return out;
    };

    const log = [];
    const cw = (o) => {
        const label = { text: o.text || '', height: 18, ...o };
        log.push(label);
        return label;
    };
    const ce = new Function('const ' + extractBlock(src, 'ce = {') + '; return ce;')();
    const cF = () => ({ height: 5 });
    const L3 = () => null;
    const zz = () => '';
    const td = { rogueImpactSwitch: false };

    const tV = { seasonId: 3, difficulty: 1, passChapter: 1, chapterId: 2, accday: 0, seedItem: [] };

    const B9 = {
        Rfight: ym,
        Rchoose: api.yv,
        Radventure: xc,
        Radv: api.xAdv,
        Rplot: yZ,
        text: xB,
        spellDict: y0,
        Rcity: {},
        Rending: {},
        Rchapter: yk(R.Chapter, 'uniqueID', (r) => r.chaptername || r.cityName),
        RchapBoss: yk(R.Chapter, 'uniqueID', (r) => Number(r.bosslocation) || 0),
        // 绝境难度（EXDifficultySelection，difID 101-129）和普通难度共用一张表
        Rdiff: yk([...(R.DifficultySelection ?? []), ...(R.EXDifficultySelection ?? [])], 'difID', (r) => r),
        Rgrow: (R.EnemyGrowth ?? []).reduce((a, r) => { a[r.moon + '_' + r.diffnum] = r; return a; }, {}),
        RnumGrow: (R.EnemyNumGrowth ?? []).reduce((a, r) => { a[r.type + '_' + r.num] = r; return a; }, {}),
        RdiffGrow: (R.EnemyDiffGrowth ?? []).reduce((a, r) => { a[r.diffnum + '_' + r.chap] = r; return a; }, {}),
        RcurSeason: 3,
    };

    const render = new Function(
        'B9', 'cw', 'ce', 'cF', 'L3', 'zz', 'td', 'J', 'tV',
        [
            extractSlice(src, 'const cb = {', 'cr = ["att_PT", "att_ZD", "att_KN", "att_EM", "att_LY"];') + 'cr = ["att_PT", "att_ZD", "att_KN", "att_EM", "att_LY"];',
            extractFunction(src, 'cW'),
            extractFunction(src, 'cX'),
            extractFunction(src, 'ck'),
            extractFunction(src, 'cl'),
            extractFunction(src, 'cP'),
            extractFunction(src, 'cj'),
            extractFunction(src, 'cK'),
            extractFunction(src, 'cU'),
            extractFunction(src, 'cjF'),
            extractFunction(src, 'cKF'),
            extractFunction(src, 'cUF'),
            extractSlice(src, 'let Ls = [', 'function q1('),
            extractFunction(src, 'q1'),
            extractFunction(src, 'cn'),
            extractFunction(src, 'cSkillRows'),
            extractFunction(src, 'cI'),
            extractFunction(src, 'zB'),
            extractFunction(src, 'zOptionText'),
            extractFunction(src, 'zOptionExtra'),
            extractFunction(src, 'zV'),
            extractFunction(src, 'zc'),
            'return { zOptionText, zOptionExtra, zV, zc, zB, q1, cSkillRows, cn, cU, cUF, cK, cKF, cl, cP, cW };',
        ].join('\n\n')
    )(B9, cw, ce, cF, L3, zz, td, J, tV);

    const SPECIAL = new Function(extractSlice(src, 'let Ls = [', 'function q1(') + '\nreturn { Ls };')().Ls;

    const box = { addChild() {} };
    const snapshot = () => log.splice(0, log.length);
    let atlas;
    return {
        get atlas() {
            if (!atlas) {
                const make = new Function(extractFunction(src, 'xcBuildAtlas') + '\nreturn xcBuildAtlas;')();
                atlas = make(R, B9, '');
            }
            return atlas;
        },
        src,
        srcPath,
        cfgDir,
        R,
        B9,
        api,
        render,
        tV,
        SPECIAL,
        tables: { y0, g, xB, xE, xV, generals, yZ, ym, xc, xO },
        /** 覆盖运行上下文（难度 / 累计天数 / 章节 / 种子等） */
        setContext(patch = {}) {
            for (const k of Object.keys(patch)) {
                if (k === 'seedItem' && !Array.isArray(patch[k])) continue;
                tV[k] = patch[k];
            }
            return { ...tV };
        },
        /** 奇遇 / 首领事件面板 */
        panel(eventId) {
            snapshot();
            render.zc(String(eventId), box, 0);
            return snapshot();
        },
        /** 战斗面板 */
        fightPanel(fightId) {
            snapshot();
            render.zB({ ...ym[fightId], event: fightId }, box, 0);
            return snapshot();
        },
        /** 直接取某武将的属性文案 / 技能（走当前上下文） */
        generalInfo(general, mode = 'enemy', fightRow = null) {
            const ctx = render.cl();
            const rate = mode === 'enemy' ? render.cP(fightRow || { generals: [general], baseGenerals: [general] }, 0, ctx) : null;
            return {
                ctx,
                attr: mode === 'friend' ? render.cUF(general, ctx) : render.cU(general, ctx, rate),
                skills: render.q1(general, ctx.bigDif, ctx.difficulty),
            };
        },
    };
}

module.exports = {
    createSandbox,
    extractBlock,
    extractFunction,
    extractSlice,
    assertNoShadowing,
    DEFAULT_CFG_DIR,
    DEFAULT_SRC,
};
