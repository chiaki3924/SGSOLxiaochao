'use strict';
/**
 * 移动事件回放沙箱（场景版）：把 src/bilibili.deobf.js 里的真实 `ua()`（游戏事件总处理）
 * 与牌堆推演模型一起抠出来，喂合成的 PubGsCMoveCard 消息，
 * 观察「放牌堆底 / 从牌堆底摸」在模型里留下什么。
 *
 * 每个场景都从「全新牌堆」开始。异常、断言失败、控制台告警及未命中场景均以非零状态退出。
 *
 * 用法：
 *   node tools/move-replay-probe.cjs            # 跑全部场景
 *   node tools/move-replay-probe.cjs 名字前缀   # 只跑匹配的场景
 */

const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const acorn = require('acorn');
const eslintScope = require('eslint-scope');

const SRC = path.join(__dirname, '..', 'src', 'bilibili.deobf.js');
const { DEFAULT_CFG_DIR: CFG } = require('./lib/xc-sandbox.cjs');

const src = fs.readFileSync(SRC, 'utf8');
const ast = acorn.parse(src, { ecmaVersion: 2022, sourceType: 'script', ranges: true });

function find(pred) {
    let hit = null;
    (function walk(node) {
        if (hit || !node || typeof node.type !== 'string') return;
        if (pred(node)) { hit = node; return; }
        for (const k in node) {
            if (k === 'type' || k === 'start' || k === 'end') continue;
            const v = node[k];
            if (Array.isArray(v)) v.forEach(walk);
            else if (v && typeof v === 'object') walk(v);
        }
    })(ast);
    return hit;
}

const fnNode = (name) => find((n) => n.type === 'FunctionDeclaration' && n.id && n.id.name === name);
const classByVar = (name) => {
    const n = find((x) => x.type === 'VariableDeclaration' && x.declarations.some((d) => d.id && d.id.name === name && d.init && d.init.type === 'ClassExpression'));
    return src.slice(n.start, n.end).replace(/;?$/, ';');
};

const FUNCS = [
    'tR', 'tp', 'dR',
    'OX', 'Ok', 'OL', 'OM', 'Ot', 'Od', 'Oq', 'OR', 'Op', 'Oo', 'Oz',
    'OB', 'OO', 'OE', 'On', 'OnAll', 'Oa', 'Ou', 'Ox', 'Oe', 'Ow', 'OF', 'Ob', 'Or', 'OW',
    'O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8', 'O9', 'OD', 'OG', 'OJ', 'OQ', 'OS', 'OZ',
    'Oh', 'Ov',
    'Bk', 'Bl', 'BM', 'Bt', 'Bc', 'BO', 'BB', 'BE', 'Bj', 'BP', 'BX',
    'ua',
];

const parts = [];
parts.push('var t7 = 0x0, t8 = 0xff00, t9 = 0xff02;');
parts.push('var Dv, Dm, DN, DC, DG, DT, DH;');
parts.push('var DQ = function (o, k, v) { Object.defineProperty(o, k, { enumerable: true, configurable: true, writable: true, value: v }); return v; };');
parts.push('var DZ = function (o, k, v) { DQ(o, typeof k !== "symbol" ? k + "" : k, v); return v; };');
parts.push('var BS = ["time","suit-type-number","type-suit-number","number-suit-type"];');
parts.push('var Bd = { time: "time" };');
parts.push('var dq = [0, 1, 2, 3];');
parts.push('var OV = new Map(); var Oc = 0; var tP = 0; var tF = new Map(); var tW = new Map();');
parts.push('var Om = 0x169, ON = 0x1, OC = 0x2;');
parts.push(classByVar('to'));
parts.push(src.slice(src.indexOf('(DZ(to, Dv, NaN)'), src.indexOf('let ta = to;')).replace(/,\s*$/, '') + ';');
parts.push('var ta = to;');
parts.push(classByVar('te').replace(/const te =/, 'const tex ='));
parts.push(src.slice(src.indexOf('(DZ(te, DG, {'), src.indexOf('let tw = te;')).replace(/\bDZ\(te,/g, 'DZ(tex,').replace(/,\s*$/, '') + ';');
parts.push('var tw = tex;');
for (const name of FUNCS) {
    const node = fnNode(name);
    if (!node) throw new Error('找不到回放函数 ' + name);
    parts.push(src.slice(node.start, node.end));
}
parts.push('globalThis.__probe = { ua: ua, ta: ta, tw: tw, Bl: Bl, Bk: Bk };');
const code = parts.join('\n\n');
if (process.env.XC_BUNDLE) {
    fs.writeFileSync(path.join(__dirname, '.move-replay-bundle.js'), code);
    console.log('bundle → tools/.move-replay-bundle.js');
}

function findUnresolved(codeText) {
    const a = acorn.parse(codeText, { ecmaVersion: 2022, sourceType: 'script', ranges: true });
    const m = eslintScope.analyze(a, { ecmaVersion: 2022, nodejsScope: true, ignoreEval: true });
    const out = new Set();
    for (const scope of m.scopes) for (const ref of scope.through) out.add(ref.identifier.name);
    return [...out];
}
const unresolved = findUnresolved(code);

const cardCfg = JSON.parse(fs.readFileSync(path.join(CFG, 'sys_playcard.json'), 'utf8'));
const abbr = new Map((cardCfg.abbreviation || []).filter((r) => r && r.Short).map((r) => [r.Short, r.Long]));
const t3 = (cardCfg.GamePlayCards.card || []).map((row) => {
    const o = {}; for (const k in row) o[abbr.get(k) || k] = row[k];
    return o;
}).reduce((acc, r) => {
    acc[r.id] = { id: r.id, name: r.name, ncn: r.name, color: Number(r.color) || 0, number: Number(r.number) || 0, type: Number(r.type) || 0, spellId: Number(r.spellId) || 0 };
    return acc;
}, []);

const errors = [];
const sandbox = {
    console: {
        log: (...a) => console.log(...a), info() {}, debug() {},
        warn(...a) { errors.push('warn ' + a.join(' ')); },
        error(...a) { errors.push(a.map((x) => (x && x.stack) ? x.stack.split('\n').slice(0, 4).join('\n') : String(x)).join(' ')); },
    },
    document: {
        createElement() {
            return { dataset: {}, style: {}, classList: { add() {}, remove() {}, contains() { return false; } }, children: [], innerHTML: '', appendChild() {}, insertAdjacentHTML() {}, insertAdjacentElement() {}, remove() {}, querySelectorAll() { return []; } };
        },
        getElementById() { return null; },
    },
    requestAnimationFrame(fn) { return fn(); },
    setTimeout(fn) { return 0; }, clearTimeout() {},
    localStorage: { getItem() { return null; }, setItem() {} },
    navigator: { userAgent: 'node' },
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    J: () => '',
    t3, ag: t3, aY: { cardDict: t3, spellDict: [] },
    tq: { query: new Set(), counter() {}, draw() {}, add() {}, plot() {} },
    tz: { turn: 1, round: 1, phase: 1, spellSpace: {}, isGameStart: true, isPassed: false, record() {}, currentID: 0, myID: 0 },
    tL: { myID: 0, mySeats: [0], getOrder() { return 0; }, name() { return 'P'; }, dealCard() {}, setGeneral() {}, isGuoZhan: false },
    td: { deckRecordSwitch: true, cardLabelSwitch: false, blockKillEffectSwitch: false, discardSortMode: 'time' },
    Hg: { mark() {}, get() { return null; }, gamescene: null },
    XC: { RAND: 0xff01 },
    tc: { delay() {} },
    yd: { start() { return {}; }, end() {} },
    tT: {},
    t2: { markSpell: {}, cardDict: {}, spellDict: [] },
    uo: new Map(),
    t5: () => '', u0: {}, ud: () => null, zs: () => {}, uE: () => ({ g: 0, l: 0 }), BC: () => 0, Eb: () => {}, Er: () => {}, tg: () => {}, Sa: () => {}, ti: () => {}, O6: () => {},
};
const builtin = new Set(['Array', 'Boolean', 'Date', 'Infinity', 'JSON', 'Math', 'Number', 'Object', 'Set', 'Map', 'String', 'console', 'document', 'isNaN', 'localStorage', 'atob', 'undefined', 'parseInt', 'parseFloat', 'RegExp', 'Symbol', 'Promise', 'Error', 'TypeError', 'requestAnimationFrame', 'window', 'globalThis', 'setTimeout', 'clearTimeout', 'navigator', 'NaN']);
for (const name of unresolved) {
    if (name in sandbox || builtin.has(name)) continue;
    sandbox[name] = function STUB() { return undefined; };
}
sandbox.PUERTS_JS_RESOURCES = undefined;
sandbox.e0 = undefined;
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
try {
    vm.runInContext(code, sandbox, { filename: 'move-replay.js' });
} catch (e) {
    console.error('加载失败：' + e.message);
    console.error((e.stack || '').split('\n').slice(0, 6).join('\n'));
    process.exit(1);
}
const { ua, tw, Bl } = sandbox.__probe;

// 关键函数埋点（同名全局在运行期包一层）
const trace = [];
const TRACE_ON = !!process.env.XC_TRACE;
if (TRACE_ON) {
    for (const name of ['OZ', 'OS', 'OR', 'On', 'OnAll', 'Oa', 'OL', 'Ox', 'Oq']) {
        const orig = sandbox[name];
        if (typeof orig !== 'function') { trace.push('!! ' + name + ' 不是函数'); continue; }
        sandbox[name] = new Proxy(orig, {
            apply(target, thisArg, args) {
                const out = Reflect.apply(target, thisArg, args);
                trace.push(name + '(' + args.map((a) => (Array.isArray(a) ? '[' + a.length + ']' : (a && typeof a === 'object') ? 'obj' : String(a))).join(',') + ') → '
                    + (Array.isArray(out) ? '[' + out.length + ']' : out === null ? 'null' : typeof out));
                return out;
            },
        });
    }
}

// ---- 运行辅助 ----
const allIds = t3.filter(Boolean).map((c) => c.id).filter((x) => x > 0).slice(0, 108);
const ids = (a, b) => allIds.slice(a, b);
let deck;
const reset = (size = allIds.length) => {
    tw.init(allIds.slice(0, size), '1-255');
    deck = new tw(0xff, 0x1);
};
const dump = () => deck.cards.map((n) => (n.key > 0 ? n.id : n.key === 0 ? 0 : 'g' + n.key));
const emit = (o) => ua(Object.assign({ protoName: 'Protocol', SrcSeatID: 0, CardIDs: [] }, o));
// VM 返回的数组原型来自另一上下文，转换后检查完整列表，不能只比对打印出的前 8 张。
function expectDeck(size, top = [], bottom = [], hand = []) {
    const actual = {
        size: deck.cards.length,
        top: Array.from(Bl(deck.cards, 'top')),
        bottom: Array.from(Bl(deck.cards, 'bottom')),
        hand: Array.from(tw.shoupai(1)),
    };
    assert.deepStrictEqual(actual, { size, top, bottom, hand });
}
const view = (label) => {
    console.log('\n' + label);
    console.log('  牌堆 ' + deck.cards.length + ' 张，末尾 8: ' + dump().slice(-8).join(','));
    console.log('  堆顶面板: [' + Bl(deck.cards, 'top').slice(0, 8).join(',') + ']');
    console.log('  堆底面板: [' + Bl(deck.cards, 'bottom').join(',') + ']');
    console.log('  1号手牌: [' + tw.shoupai(1).join(',') + ']');
};

const only = process.argv[2];
const cases = [];
const test = (name, fn) => { if (!only || name.startsWith(only)) cases.push({ name, fn }); };

// 发牌：牌堆顶 → 座位 1
const deal = (n) => emit({ ClassName: 'PubGsCMoveCard', SpellID: 0, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 5, ToID: 1, CardCount: n, CardIDs: ids(0, n), MoveType: 1 });

// ---------------- 场景 1：从牌堆底摸牌（寸目） ----------------
test('1.底摸-带牌号', () => {
    reset();
    // 先让 3 张已知牌落到堆底：观星抬 3 张再全放堆底
    const g = ids(0, 3);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, CardCount: 3, CardIDs: g, MoveType: 6 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 8, FromID: 0, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 3, CardIDs: g, MoveType: 15 });
    view('准备：堆底已知 ' + g.join(','));
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 816, FromZone: 1, FromID: 255, FromPosition: 0, ToZone: 5, ToID: 1, CardCount: 1, CardIDs: [g[2]], MoveType: 1 });
    view('寸目从堆底摸 1 张（消息带 CardIDs=[' + g[2] + ']）');
    expectDeck(107, [], ids(0, 2), [g[2]]);
});

test('1b.底摸-不带牌号', () => {
    reset();
    const g = ids(0, 3);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, CardCount: 3, CardIDs: g, MoveType: 6 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 8, FromID: 0, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 3, CardIDs: g, MoveType: 15 });
    view('准备：堆底已知 ' + g.join(','));
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 816, FromZone: 1, FromID: 255, FromPosition: 0, ToZone: 5, ToID: 1, CardCount: 1, MoveType: 1 });
    view('寸目从堆底摸 1 张（消息不带 CardIDs）');
    expectDeck(107, [], ids(0, 2), [g[2]]);
});

test('1c.顶摸-对照', () => {
    reset();
    const g = ids(0, 3);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, CardCount: 3, CardIDs: g, MoveType: 6 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 8, FromID: 0, ToZone: 1, ToID: 255, ToPosition: 65280, CardCount: 3, CardIDs: g, MoveType: 15 });
    view('准备：堆顶已知 ' + g.join(','));
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 0, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 5, ToID: 1, CardCount: 1, MoveType: 1 });
    view('普通从堆顶摸 1 张');
    expectDeck(107, [g[1], g[0]], [], [g[2]]);
});

// ---------------- 场景 2：各种「放堆底」 ----------------
test('2.观星放堆底', () => {
    reset();
    const g = ids(0, 5);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, CardCount: 5, CardIDs: g, MoveType: 6 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 8, FromID: 0, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 4, CardIDs: [g[1], g[2], g[3], g[4]], MoveType: 15 });
    view('观星 4 张放堆底（' + [g[1], g[2], g[3], g[4]].join(',') + '），1 张留顶未处理');
    expectDeck(107, [], ids(1, 5));
});

test('2b.手牌放堆底', () => {
    reset();
    deal(4);
    view('发 4 张');
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 3776, FromZone: 5, FromID: 1, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 2, CardIDs: [ids(0, 4)[0], ids(0, 4)[1]], MoveType: 15 });
    view('兴作式：手牌 2 张换进堆底');
    expectDeck(106, [], ids(0, 2), ids(2, 4));
});

test('2c.弃牌堆放堆底-无牌号', () => {
    reset();
    deal(4);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 0, FromZone: 5, FromID: 1, ToZone: 2, ToID: 255, CardCount: 1, CardIDs: [ids(0, 4)[0]], MoveType: 4 });
    view('1 张进弃牌堆（' + ids(0, 4)[0] + '）');
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 3543, FromZone: 2, FromID: 255, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 1, MoveType: 15 });
    view('思泣把弃牌放堆底（不带 CardIDs）');
    expectDeck(105, [], ids(0, 1), ids(1, 4));
});

test('2d.弃牌堆放堆底-带牌号', () => {
    reset();
    deal(4);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 0, FromZone: 5, FromID: 1, ToZone: 2, ToID: 255, CardCount: 1, CardIDs: [ids(0, 4)[0]], MoveType: 4 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 3543, FromZone: 2, FromID: 255, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 1, CardIDs: [ids(0, 4)[0]], MoveType: 15 });
    view('思泣把弃牌放堆底（带 CardIDs，ToPosition=0）');
    expectDeck(105, [], ids(0, 1), ids(1, 4));
});

test('2e.弃牌堆放堆底-needless', () => {
    reset();
    deal(4);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 0, FromZone: 5, FromID: 1, ToZone: 2, ToID: 255, CardCount: 1, CardIDs: [ids(0, 4)[0]], MoveType: 4 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 3543, FromZone: 2, FromID: 255, ToZone: 1, ToID: 255, ToPosition: 65282, CardCount: 1, CardIDs: [ids(0, 4)[0]], MoveType: 15 });
    view('思泣（ToPosition=needless=65282，真实抓包里见到的形态）');
    expectDeck(105, [], ids(0, 1), ids(1, 4));
});

// ---- 恂恂类：自己发动（明牌）vs 别人发动（未知）----
test('11a.恂恂-自己发动-带牌号', () => {
    reset();
    const g = ids(0, 4);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 725, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, ToZoneParam: 725, CardCount: 4, CardIDs: g, MoveType: 6, SrcSeatID: 0 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 725, FromZone: 8, FromID: 0, FromZoneParam: 725, ToZone: 1, ToID: 255, ToPosition: 65280, CardCount: 2, CardIDs: [g[1], g[0]], MoveType: 15, SrcSeatID: 0 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 725, FromZone: 8, FromID: 0, FromZoneParam: 725, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 2, CardIDs: [g[2], g[3]], MoveType: 15, SrcSeatID: 0 });
    view('自己发动恂恂：2 张回堆顶、2 张放堆底（消息带牌号）');
    expectDeck(108, ids(0, 2), ids(2, 4));
});

test('11b.恂恂-自己发动-只给张数', () => {
    reset();
    const g = ids(0, 4);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 725, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, ToZoneParam: 725, CardCount: 4, CardIDs: g, MoveType: 6, SrcSeatID: 0 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 725, FromZone: 8, FromID: 0, FromZoneParam: 725, ToZone: 1, ToID: 255, ToPosition: 65280, CardCount: 2, MoveType: 15, SrcSeatID: 0 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 725, FromZone: 8, FromID: 0, FromZoneParam: 725, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 2, MoveType: 15, SrcSeatID: 0 });
    view('自己发动恂恂，但消息只给张数（4 张里 2 上 2 下，无格子序列）');
    expectDeck(108);
});

test('11c.恂恂-别人发动', () => {
    reset();
    const g = ids(0, 4);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 725, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, ToZoneParam: 725, CardCount: 4, MoveType: 6, SrcSeatID: 2 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 725, FromZone: 8, FromID: 0, FromZoneParam: 725, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 4, MoveType: 15, SrcSeatID: 2 });
    view('2 号发动恂恂，全部放堆底（对自己是未知牌，只有张数）');
    expectDeck(108);
});

test('3.无牌号放堆底-count', () => {
    reset();
    deal(4);
    // 先给 2 号发两张未知牌；只给 1 号发牌会触发模型的缺牌补偿，而非正常隐藏移牌。
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 0, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 5, ToID: 2, CardCount: 2, MoveType: 1 });
    assert.equal(new tw(2, 5).cards.length, 2, '2 号应先持有两张未知牌');
    // 别的玩家的隐藏移牌：只有张数没有牌号
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 0, FromZone: 5, FromID: 2, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 2, MoveType: 15 });
    view('2 号 2 张牌进堆底（只知张数，不知牌号）');
    expectDeck(104, [], [], ids(0, 4));
    assert.equal(new tw(2, 5).cards.length, 0, '2 号移牌后手牌应为空');
});

// ---------------- 场景 4：镜花式，武将牌上的已知牌 → 堆底（不带牌号）----------------
test('4.镜花-武将牌上放堆底-无牌号', () => {
    reset();
    const m = ids(0, 2);
    // 先让这两张牌"上武将牌"（技能区 8），牌堆顶两张明置
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 3639, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, ToZoneParam: 3639, CardCount: 2, CardIDs: m, MoveType: 6 });
    view('镜花牌上武将牌 ' + m.join(','));
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 3639, FromZone: 8, FromID: 0, FromZoneParam: 3639, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 2, MoveType: 15 });
    view('镜花：武将牌上 2 张置入堆底（消息不带 CardIDs）');
    expectDeck(108, [], ids(0, 2));
});

test('4b.镜花-武将牌上放堆底-带牌号', () => {
    reset();
    const m = ids(0, 2);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 3639, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, ToZoneParam: 3639, CardCount: 2, CardIDs: m, MoveType: 6 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 3639, FromZone: 8, FromID: 0, FromZoneParam: 3639, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 2, CardIDs: m, MoveType: 15 });
    view('镜花：武将牌上 2 张置入堆底（带 CardIDs）');
    expectDeck(108, [], ids(0, 2));
});

// ---------------- 场景 5：兴作式，从堆底拿 3 张到临时区 ----------------
test('5.兴作-从堆底拿3张', () => {
    reset();
    // 先让 4 张已知牌落到堆底
    const g = ids(0, 4);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, CardCount: 4, CardIDs: g, MoveType: 6 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 8, FromID: 0, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 4, CardIDs: g, MoveType: 15 });
    view('准备：堆底已知 ' + g.join(','));
    // 兴作：观看牌堆底三张（消息 FromPosition=needless，参考实现按底处理）
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 3776, FromZone: 1, FromID: 255, FromPosition: 65282, ToZone: 10, ToID: 0, CardCount: 3, MoveType: 6 });
    view('兴作把牌堆底 3 张拿到临时区（FromPosition=needless）');
    expectDeck(105, [], ids(0, 1));
});

// ---------------- 场景 6：精策式，堆顶 1 张 → 武将牌上 → 堆底 ----------------
test('6.精策-顶三张', () => {
    reset();
    const g = ids(0, 3);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 21098, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, ToZoneParam: 21098, CardCount: 3, CardIDs: g, MoveType: 6 });
    view('精策：堆顶 3 张上武将牌 ' + g.join(','));
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 21098, FromZone: 8, FromID: 0, FromZoneParam: 21098, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 1, CardIDs: [g[0]], MoveType: 15 });
    view('精策：其中 1 张置入堆底（带牌号）');
    expectDeck(106, [], ids(0, 1));
});

// 按真实移牌消息建立短牌堆，不直接改写模型数组。顶插会翻转消息顺序，底插保持原序。
function smallDeck(topCount, bottomCount) {
    reset(6);
    const known = ids(0, topCount + bottomCount);
    const top = known.slice(0, topCount);
    const bottom = known.slice(topCount);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, CardCount: known.length, CardIDs: known, MoveType: 6 });
    for (const [position, cards] of [[65280, top.slice().reverse()], [0, bottom]]) {
        if (!cards.length) continue;
        emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 8, FromID: 0, ToZone: 1, ToID: 255, ToPosition: position, CardCount: cards.length, CardIDs: cards, MoveType: 15 });
    }
    view('剩余 6 张牌堆，堆顶 ' + topCount + ' 张、堆底 ' + bottomCount + ' 张已知');
    assert.deepStrictEqual(Array.from(dump()), [...top, ...Array(6 - known.length).fill(0), ...bottom], '牌堆模型顺序异常');
    if (known.length < 6) {
        expectDeck(6, top, bottom);
    } else {
        // 全已知时只要求两个面板按序合起来恰为整堆，不指定分区点。
        const shown = [...Bl(deck.cards, 'top'), ...Bl(deck.cards, 'bottom')];
        assert.deepStrictEqual(shown, known, '全已知牌应按序出现一次');
    }
}

for (const n of [3, 4, 5]) {
    test('7.小牌堆-堆顶' + n + '张', () => smallDeck(n, 0));
    test('7.小牌堆-堆底' + n + '张', () => smallDeck(0, n));
}
for (const [top, bottom] of [[2, 2], [4, 1], [1, 4], [3, 3]]) {
    test('7.小牌堆-混合顶' + top + '底' + bottom, () => smallDeck(top, bottom));
}

test('8.观星-顶底混合', () => {
    reset();
    const g = ids(0, 5);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 1, FromID: 255, FromPosition: 65280, ToZone: 8, ToID: 0, CardCount: 5, CardIDs: g, MoveType: 6 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 8, FromID: 0, ToZone: 1, ToID: 255, ToPosition: 65280, CardCount: 2, CardIDs: [g[1], g[0]], MoveType: 15 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 35, FromZone: 8, FromID: 0, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 3, CardIDs: [g[2], g[3], g[4]], MoveType: 15 });
    view('观星 2 张回堆顶（' + [g[1], g[0]].join(',') + '）+ 3 张放堆底（' + [g[2], g[3], g[4]].join(',') + '）');
    expectDeck(108, ids(0, 2), ids(2, 5));
});

test('9.纵玄-洗回堆顶', () => {
    reset();
    deal(5);
    const h = ids(0, 5);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 0, FromZone: 5, FromID: 1, ToZone: 2, ToID: 255, CardCount: 3, CardIDs: [h[0], h[1], h[2]], MoveType: 4 });
    view('1 号弃 3 张进弃牌堆（' + [h[0], h[1], h[2]].join(',') + '）');
    // 纵玄：弃牌堆放回牌堆顶，消息 ToPosition 给的是 0（看着像堆底）
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 452, FromZone: 2, FromID: 255, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 2, CardIDs: [h[1], h[0]], MoveType: 15 });
    view('纵玄(452) ToPosition=0 放回 2 张（' + [h[1], h[0]].join(',') + '）→ 应在堆顶');
    expectDeck(105, ids(0, 2), [], ids(3, 5));
});

test('10.震寰-洗回堆顶', () => {
    reset();
    deal(6);
    const h = ids(0, 6);
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 0, FromZone: 5, FromID: 1, ToZone: 2, ToID: 255, CardCount: 3, CardIDs: [h[0], h[1], h[2]], MoveType: 4 });
    emit({ ClassName: 'PubGsCMoveCard', SpellID: 7180, FromZone: 2, FromID: 255, ToZone: 1, ToID: 255, ToPosition: 0, CardCount: 3, CardIDs: [h[2], h[1], h[0]], MoveType: 15 });
    view('震寰(7180) ToPosition=0 洗回 3 张 → 应在堆顶');
    expectDeck(105, ids(0, 3), [], ids(3, 6));
});

let failed = 0;
if (!cases.length) {
    console.error('!! 未匹配任何场景：' + only);
    process.exitCode = 1;
}
for (const c of cases) {
    console.log('\n================ ' + c.name + ' ================');
    let error;
    try { c.fn(); } catch (e) { error = e; }
    if (error || errors.length) {
        failed++;
        console.error('!! 场景失败：' + c.name);
        if (error) console.error(error.stack || error);
        if (errors.length) console.error('捕获的 console 告警或错误：\n' + errors.splice(0).join('\n'));
    }
}
if (TRACE_ON) { console.log('\n埋点：'); console.log(trace.join('\n')); }
console.log('\n回放结果：' + (cases.length - failed) + '/' + cases.length + ' 通过，' + failed + ' 失败');
if (failed) process.exitCode = 1;
