#!/usr/bin/env node
/**
 * 离线验证：山河图事件 / 战斗面板渲染（含绝境难度）。
 *
 * 直接从 src/bilibili.deobf.js 里抽出真实函数源码，配上用 tools/decode-config.cjs
 * 解出来的官方配置跑一遍。表构建 + 函数抽取都放在 tools/lib/xc-sandbox.cjs，
 * 和 tools/dev.cjs 共用。
 *
 * 用法：
 *   node tools/verify-rogue-options.cjs [配置目录] [源码文件]
 *   默认使用 XC_CFG_DIR 或系统临时目录下的 sgsjson
 */
'use strict';

const path = require('path');
const { createSandbox, assertNoShadowing } = require('./lib/xc-sandbox.cjs');

const sb = createSandbox({
    cfgDir: process.argv[2],
    srcPath: process.argv[3] ? path.resolve(process.argv[3]) : undefined,
});

const R = sb.R;
const { render, api, tables, tV } = sb;
const { ym, generals: G } = tables;

const lines = (labels) => labels.map((l) => l.text).filter((t) => t !== '');
const printPanel = (labels) => {
    for (const line of lines(labels)) console.log('    | ' + line.replace(/\n/g, '\n    | '));
};

let failed = 0;
const fail = (msg) => { console.log('  !! ' + msg); failed++; };

// ---------------------------------------------------------------- 卡牌与战法映射
console.log('\n=== 卡牌与战法映射 ===');
const hasText = (value) => typeof value === 'string' && value.trim().length > 0;
const missingCards = R.Card.filter(({ id, cardid }) => {
    const card = tables.g[cardid];
    const item = tables.yZ[id];
    return !hasText(card?.name) || !hasText(item?.name) || !hasText(item?.desc);
});
const missingTactics = R.Tactics.filter(({ plot }) => {
    const item = tables.yZ[plot];
    return item?.type !== 2 || !hasText(item.name) || !hasText(item.desc);
});
console.log(`  卡牌 ${R.Card.length - missingCards.length}/${R.Card.length}，战法 ${R.Tactics.length - missingTactics.length}/${R.Tactics.length}`);
if (!R.Card.length || missingCards.length) fail('卡牌映射不完整，样例 ID: ' + missingCards.slice(0, 5).map((r) => r.id));
if (!R.Tactics.length || missingTactics.length) fail('战法映射不完整，样例 ID: ' + missingTactics.slice(0, 5).map((r) => r.plot));
// 样本来自当前官方配置，不从待测构表结果反推期望值。
for (const [id, expected] of [
    [4066, { name: '雷杀', type: 4, rType: 1700 }],
    [4068, { name: '火杀', type: 4, rType: 1600 }],
    [4142, { name: '小型连弩', type: 5, rType: 3101 }],
    [4153, { name: '钩镶', color: 3, number: 2, level: 2, money: 200, type: 6, rType: 3202 }],
    [2093, { name: '拂衣去·杀', type: 2, school: '3', level: 2, money: 300 }],
]) {
    for (const [field, value] of Object.entries(expected)) {
        const actual = tables.yZ[id]?.[field];
        if (actual !== value) fail(`物品 ${id}.${field} 预期 ${value}，实际 ${actual}`);
    }
}

// ---------------------------------------------------------------- 典型事件
const targets = [
    ['装备打造', 1651, ['钩镶', '同花色或同点数【闪】', '获得对方随机一张手牌', '50铜币']],
    ['装备打造', 1652, ['妖刀赤瞳', '黑色【杀】造成的伤害+1', '50铜币']],
    ['鹑衣方士', 1974, ['带走书卷', '空白残卷', '你失去装备牌后，随机弃一张牌', '50铜币'], ['臧霸', '武圣 怒斩']],
    ['疯癫之人', 1975, ['空白残卷', '道诡绘卷', '你的非锁定技触发后'], ['臧霸', '伏击的近卫']],
    ['第二章开头 墨庐(221) 首领事件', 10380057, ['谦逊', '顺手牵羊', '陆逊', '连营', '210铜币']],
    ['第三章开头 督城(321) 首领事件', 10380451, ['明哲', '海和尚', '雷击', '420铜币']],
    ['营地事件 1001', 1001, ['搭建营地']],
    ['首领事件池里另一个 10380058', 10380058, ['连营', '陆逊', '210铜币']],
];

for (const [title, id, required, forbidden = []] of targets) {
    const adv = R.Adventure.find((a) => String(a.ID) === String(id));
    console.log('\n=== ' + title + ' (event=' + id + ', 标题=' + (tables.xc[id] ?? '?') + ') ===');
    if (!adv) { fail('配置里没有这个 adventure'); continue; }
    const out = sb.panel(id);
    console.log('  面板内容:');
    printPanel(out);
    const text = lines(out).join('\n');
    if (!text.trim()) fail('面板为空');
    for (const token of required) if (!text.includes(token)) fail(`事件 ${id} 缺失「${token}」`);
    for (const token of forbidden) if (text.includes(token)) fail(`事件 ${id} 误显「${token}」`);
}

// ---------------------------------------------------------------- 全量回归
// 同时覆盖直连与 UniversalGroup 的实际候选，不把池编号当成事件编号。
const places = sb.atlas.seasons.flatMap(s => s.cities);
const referenced = new Set(places.flatMap(city => city.adventures.map(String)));
let empty = 0;
let emptyReachable = 0;
let camp = 0;
for (const a of R.Adventure) {
    const out = lines(sb.panel(a.ID));
    if (!out.length) {
        empty++;
        if (referenced.has(String(a.ID))) emptyReachable++;
    }
    if (render.zV(String(a.ID))) camp++;
}
console.log('\n=== 全量统计 ===');
console.log('  adventure 总数: ' + R.Adventure.length);
console.log('  渲染为空的: ' + empty + '（其中关卡真正会刷到的: ' + emptyReachable + '）');
console.log('  判定为营地(不画面板): ' + camp);
console.log('  Radv 条目数: ' + Object.keys(api.xAdv).length);
if (emptyReachable > 0) fail('有关卡会刷到的事件渲染为空');

// ---------------------------------------------------------------- 战斗面板技能
const levelFights = new Set(places.flatMap(city => city.fights.map(String)));

console.log('\n=== 战斗面板技能 ===');
let sampleFight = null;
for (const id of levelFights) {
    const row = ym[id];
    if (!row?.generals?.length) continue;
    if (row.generals.some((gen) => render.q1(gen, 1, 0)[1].length)) { sampleFight = id; break; }
}
if (sampleFight == null) {
    fail('关卡引用的战斗里找不到带特殊技能的怪物');
} else {
    for (const dif of [1, 21]) {
        sb.setContext({ difficulty: dif });
        console.log('  战斗 ' + sampleFight + '（难度 ' + dif + '）:');
        printPanel(sb.fightPanel(sampleFight));
    }
    sb.setContext({ difficulty: 1 });
}

let withSkill = 0;
let withSpecial = 0;
let badName = 0;
let unresolved = 0;
for (const id of levelFights) {
    for (const gen of ym[id]?.generals || []) {
        const [all, special] = render.q1(gen, 1, 0);
        if (all.length) withSkill++;
        if (special.length) withSpecial++;
        for (const n of all) if (!n || n === '无收录技能') badName++;
        for (const n of special) if (!sb.SPECIAL.includes(n)) badName++;
        const raw = String(gen.getspell || '').split(';').filter((id) => Number(id) > 0);
        if (raw.length && !all.length) unresolved++;
    }
}
console.log('  关卡战斗里的武将: 有技能 ' + withSkill + ' / 有特殊技能 ' + withSpecial);
console.log('  技能名异常: ' + badName + '，配置有 getspell 但一个技能名都解析不出来: ' + unresolved);
if (badName > 0) fail('技能名异常');
if (unresolved > 0) fail('存在有效技能 ID 但一个技能名都未解析出来');

// 有效种子加成超过已知血量上限时，界面只拆分展示，不推断新上限。
sb.setContext({ seedItem: [{ type: 1, attrType: 1, goal: 1, value: 2 }] });
const seededFight = lines(sb.fightPanel(3513)).join('\n');
if (!seededFight.includes('4血 +2（种子）') || seededFight.includes('6/4血')) fail('战斗 3513 全体 +2 血显示有误: ' + seededFight);
sb.setContext({ seedItem: [] });

// ---------------------------------------------------------------- 招募队友
console.log('\n=== 招募队友属性 ===');
const recruitOpts = [];
for (const a of R.Adventure) {
    for (const opt of api.xAdv[a.ID] ?? []) {
        const row = api.yv[String(opt.effect)];
        if (row && Number(row.gettype) === 3) recruitOpts.push({ event: a.ID, effect: opt.effect, getid: row.getid, option: opt.option });
    }
}
console.log('  招募类选项数: ' + recruitOpts.length);
if (!recruitOpts.length) {
    fail('配置里找不到 gettype=3 的招募选项');
} else {
    const first = recruitOpts[0];
    const gens = ym[first.getid]?.generals || [];
    console.log('  事件 ' + first.event + ' 选项「' + render.zOptionText(first.option) + '」→ 武将组 ' + first.getid + '（' + gens.map((x) => x.generalname).join('/') + '）');
    console.log('  面板内容:');
    printPanel(sb.panel(first.event));

    // 队友公式 vs 敌人公式：同一武将在同一难度下应当不同（队友不吃成长）
    sb.setContext({ difficulty: 21, accday: 30 });
    const ctx = render.cl();
    const gen = gens[0];
    const friend = render.cUF(gen, ctx);
    const enemy = render.cU(gen, ctx, render.cP(ym[first.getid], 0, ctx));
    console.log('  难度21/累计30天: 队友「' + friend + '」 vs 敌人「' + enemy + '」');
    if (friend === enemy) fail('队友与敌人属性一致，疑似仍走敌人公式');
    if (/\/(?!\d)/.test(friend) || /NaN|undefined/.test(friend)) fail('队友属性文案异常');

    // 种子加成：goal=10(队友) / 1(全体) 生效，goal=3(敌人) 不生效
    const base = render.cUF(gen, { ...ctx, seedItem: [] });
    const seedFriend = render.cUF(gen, { ...ctx, seedItem: [{ type: 1, attrType: 1, goal: 10, value: 2 }] });
    const seedAll = render.cUF(gen, { ...ctx, seedItem: [{ type: 1, attrType: 1, goal: 1, value: 2 }] });
    const seedEnemy = render.cUF(gen, { ...ctx, seedItem: [{ type: 1, attrType: 1, goal: 3, value: 2 }] });
    console.log('  种子: 无「' + base + '」 队友+2「' + seedFriend + '」 全体+2「' + seedAll + '」 敌人+2「' + seedEnemy + '」');
    if (seedFriend === base || seedAll === base) fail('队友/全体种子未生效');
    if (seedEnemy !== base) fail('敌人种子被错误计入队友');
    sb.setContext({ difficulty: 1, accday: 0 });
}

// ---------------------------------------------------------------- 绝境难度
console.log('\n=== 绝境难度 ===');

// 1) EXDifficultySelection 行能查到，且 bigDif 走配置里的 bdif
sb.setContext({ difficulty: 103, accday: 0 });
const exCtx = render.cl();
const exRow = exCtx.diffRow;
console.log('  难度103: 名称=' + (exRow?.sdifname ?? '?') + ' bigDif=' + exCtx.bigDif + ' desperate=' + exCtx.desperate);
if (!exRow) fail('Rdiff 里查不到绝境难度 103');
else {
    if (exRow.sdifname !== '绝境3') fail('绝境难度名称不对: ' + exRow.sdifname);
    if (!exCtx.desperate) fail('cl() 没有标记 desperate');
    if (Number(exRow.bdif) !== exCtx.bigDif) fail('bigDif 没有走绝境行的 bdif');
}
sb.setContext({ difficulty: 21 });
if (render.cl().bigDif !== 5) fail('普通难度 21 的 bigDif 应为 5');
if (render.cl().desperate) fail('普通难度被误判成绝境');
sb.setContext({ difficulty: 1 });

// 2) att_JJ* 追加属性：阈值,key,值，三段才生效；每个难度段只读对应那一个字段
const jjRow = () => ({ att_PT: 'hp,1', att_JJ1: '101,hp,1;104,hp,2;103,cardnum', att_JJ2: '111,hp,8', att_JJ3: '121,hp,64' });
const jj100 = render.cW(jjRow(), 3, 100);
const jj101 = render.cW(jjRow(), 3, 101);
const jj104 = render.cW(jjRow(), 3, 104);
const jj111 = render.cW(jjRow(), 3, 111);
const jj121 = render.cW(jjRow(), 3, 121);
console.log('  JJ 追加: 100→hp' + jj100.hp + ' 101→hp' + jj101.hp + ' 104→hp' + jj104.hp + ' 111→hp' + jj111.hp + ' 121→hp' + jj121.hp);
if (jj100.hp !== 1) fail('非绝境难度不该读到 att_JJ*');
if (jj101.hp !== 2) fail('att_JJ1 阈值 101 未生效');
if (jj104.hp !== 4) fail('att_JJ1 多档累加不对');
if (jj111.hp !== 9) fail('att_JJ2 未生效（基础 1 + JJ2 8，且不该叠加 JJ1）');
if (jj121.hp !== 65) fail('att_JJ3 未生效（基础 1 + JJ3 64，且不该叠加 JJ1/JJ2）');
if (jj104.cardnum !== undefined) fail('不足三段的 att_JJ 条目不该生效');

// 3) 真实配置：士卒 att_JJ1 = 101,hp,1;101,maxhp,1;104,hp,1;...
const sz = G.find((g) => g.generalname === '士卒' && g.att_JJ1);
if (!sz) fail('配置里找不到带 att_JJ1 的士卒');
else {
    const noJJ = render.cW({ ...sz, extraAttrCache: {} }, 3, 100);
    const withJJ = render.cW({ ...sz, extraAttrCache: {} }, 3, 104);
    console.log('  士卒(组 ' + sz.generalgroup + '): 不带JJ hp+' + (noJJ.hp || 0) + '/maxhp+' + (noJJ.maxhp || 0) + '，难度104 hp+' + (withJJ.hp || 0) + '/maxhp+' + (withJJ.maxhp || 0));
    if ((withJJ.hp || 0) - (noJJ.hp || 0) !== 2) fail('士卒 JJ 血量加成不对');
    if ((withJJ.maxhp || 0) - (noJJ.maxhp || 0) !== 2) fail('士卒 JJ 血量上限加成不对');
    // 队友公式同样吃 JJ
    sb.setContext({ difficulty: 103, accday: 0 });
    const f103 = render.cUF(sz, render.cl());
    sb.setContext({ difficulty: 104, accday: 0 });
    const f104 = render.cUF(sz, render.cl());
    console.log('  士卒 队友: 难度103「' + f103 + '」 难度104「' + f104 + '」');
    if (f103 === f104) fail('队友公式没有吃到 att_JJ* 追加');
    sb.setContext({ difficulty: 1, accday: 0 });
}

// 4) getspell_JJ* 合并
const ys = G.find((g) => g.generalname === '袁术' && g.getspell_JJ1);
if (!ys) fail('配置里找不到带 getspell_JJ1 的袁术');
else {
    const at = (d) => render.q1(ys, 3, d)[0];
    console.log('  袁术(组 ' + ys.generalgroup + '): 101' + JSON.stringify(at(101)) + ' 103' + JSON.stringify(at(103)) + ' 113' + JSON.stringify(at(113)) + ' 123' + JSON.stringify(at(123)));
    if (at(103).includes('乱常') === false) fail('getspell_JJ1 阈值 103 未生效');
    if (at(101).includes('乱常')) fail('getspell_JJ1 阈值 103 不该在 101 生效');
    if (!at(113).includes('乱常') || !at(123).includes('乱常')) fail('getspell_JJ2/JJ3 未生效');
}

// 5) 档位里的 "_id" 删除（所有难度都受影响，之前一直没生效）
const del = G.find((g) => g.generalname === '狂奔的马车' && /(^|;)_/.test(String(g.getspell_ZD || '')));
if (!del) fail('配置里找不到带删除标记的狂奔的马车');
else {
    const lo = render.q1(del, 1, 0)[0];
    const hi = render.q1(del, 2, 0)[0];
    console.log('  狂奔的马车(组 ' + del.generalgroup + '): bigDif1' + JSON.stringify(lo) + ' bigDif2' + JSON.stringify(hi));
    if (lo.includes('困奋') === false) fail('bigDif1 应保留基础技能 困奋');
    if (hi.includes('困奋')) fail('getspell_ZD 的 _255 删除没有生效');
    if (!hi.includes('扬武')) fail('getspell_ZD 的新增技能没有生效');
}

// 6) 绝境面板与普通面板确实不同
if (sampleFight != null) {
    sb.setContext({ difficulty: 21, accday: 0 });
    const normal = lines(sb.fightPanel(sampleFight));
    sb.setContext({ difficulty: 103, accday: 0 });
    const desperate = lines(sb.fightPanel(sampleFight));
    console.log('  战斗 ' + sampleFight + ' 难度21: ' + normal.join(' / '));
    console.log('  战斗 ' + sampleFight + ' 难度103: ' + desperate.join(' / '));
    if (normal.join('|') === desperate.join('|')) fail('绝境难度与普通难度渲染完全一致');
    sb.setContext({ difficulty: 1, accday: 0 });
}

// ---------------------------------------------------------------- 遮蔽检查
const shadowing = assertNoShadowing(sb.src, [
    'zOptionText', 'zOptionExtra', 'zV', 'zc', 'xF', 'cU', 'cI', 'cP', 'cl', 'cn', 'cSkillRows',
    'q1', 'cj', 'cK', 'cW', 'cjF', 'cKF', 'cUF',
    'xcBuildAtlas', 'xcAtlasRounds', 'xcAtlasFeed', 'xcAtlasMerge', 'xcAtlasView', 'xcAtlasMatches',
    'xcRogueItems', 'xcRogueOptions', 'xcAtlasTables', 'xcAtlasPull', 'xcAtlasConnect', 'xcAtlasPage', 'xcAtlasPlan',
]);
console.log('\n=== 同名函数遮蔽检查 ===');
if (shadowing.length) {
    for (const line of shadowing) console.log('  !! ' + line);
    failed += shadowing.length;
} else {
    console.log('  补丁涉及的函数名均无重复声明');
}

console.log('\n结果: ' + (failed ? '有 ' + failed + ' 项需要检查' : '全部通过'));
process.exit(failed ? 1 : 0);
