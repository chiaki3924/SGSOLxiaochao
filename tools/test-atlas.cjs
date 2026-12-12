#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { take, build } = require('./preview-panel.cjs');
const { standalone } = require('./season-atlas.cjs');
const { createSandbox, DEFAULT_CFG_DIR } = require('./lib/xc-sandbox.cjs');
const funcs = ['xcBuildAtlas','xcAtlasFeed','xcAtlasMerge','xcAtlasRounds','xcAtlasMatches'];
const {xcBuildAtlas:make, xcAtlasFeed:feed, xcAtlasMerge:merge, xcAtlasRounds:rounds, xcAtlasMatches:match} =
  new Function(take(...funcs) + `\nreturn {${funcs.join(',')}};`)();
const today = Date.parse('2026-12-12T12:00:00+08:00');
// 不依赖游戏安装的小样本：同名、同一 tfid、未知战斗引用、复开、空窗及选项触发战斗。
const root = {
  Season:[{seasonID:1,bigtitle:'甲'}, {seasonID:2,bigtitle:'乙'}],
  Roundid:[{roundid:3,useSeason:1,startTime:'20261212T100000',endTime:'20261216T235959'},
    {roundid:1,useSeason:1,startTime:'20260101T100000',endTime:'20260131T235959'},
    {roundid:2,useSeason:2,startTime:'20261001T100000',endTime:'20261130T235959'}],
  Chapter:[{seasonID:1,uniqueID:1,chapter:1,chaptername:'初见',location:'10;10',bosslocation:11},
    {seasonID:2,uniqueID:1,chapter:1,chaptername:'再会',location:'20'}],
  Level:[{cityID:10,cityname:'同名',universalfight:7},{cityID:11,eventadv:'101',eventfight:'202'},
    {cityID:20,cityname:'同名',eventadv:'102',eventfight:'203'}],
  Adventure:[{ID:101,chapname:'奇遇甲',text:999},{ID:102,chapname:'奇遇乙'},{ID:103,chapname:'无归属'}],
  Fight:[201,202,203,204].map(fightID => ({fightID})),
  UniversalGroup:[{fightID:7,premisegroup:101,fightgroup:201},{fightID:7,premisegroup:101,fightgroup:9999}],
  saijitianfu:[{seasonID:1,tfid:1,plot:200,preposition:'',cost:5,ceng:1,type:2},
    {seasonID:1,tfid:2,plot:201,preposition:'1',precondition:'1',cost:6,ceng:2,type:1,randomGroupTips:'随机开启'},
    {seasonID:2,tfid:1,plot:201,cost:10,ceng:1,type:3}]
};
const map = {
  Rplot:{200:{name:'甲战法',desc:'摸两张牌',type:2},201:{name:'乙技能',type:3}},
  Radv:{101:[{index:1,option:'战斗',effect:873}],102:[{index:1,option:'领取',effect:98}],103:[{index:1,option:'战斗',effect:873}]},
  Rchoose:{873:{fightID:204,generals:[]},98:{get:'50铜币'}},
  Rfight:Object.fromEntries(root.Fight.map(({fightID}) => [fightID,{fightID,name:'战斗'+fightID,generals:[]}])),
  text:{999:'世界<br/><font>山河</font>'}
};
const first = make(root,map,'v1',today);
const [s1,s2,other] = first.seasons;
assert.deepEqual(s1.cities.map(c=>c.id),[10,11]);
assert.equal(s1.cities[1].boss,true);
assert.deepEqual(s1.cities[0].adventures,[101]);
assert.deepEqual(s1.cities[0].fights,[201]);
assert.deepEqual(s1.fights.map(f=>f.id),[201,202,204]);
assert.deepEqual(s2.fights.map(f=>f.id),[203]);
assert.equal(s1.adventures[0].story,'世界\n山河');
assert.equal(other.adventures[0].id,103);
assert.equal(other.fights[0].id,204);
assert.equal(s1.tree[0].name,'甲战法');
assert.equal(s2.tree[0].name,'乙技能');
assert.deepEqual(s1.tree[1].pre,[1]);
assert.deepEqual(s1.tree[1].conditions,[1]);
assert.equal(s1.tree[1].random,'随机开启');
assert(match('adventures',s2.adventures[0],'领取 50铜币'));
assert(match('tree',s1.tree[0],'#1'));
assert(!match('tree',s1.tree[0],'#200'));
assert.equal(rounds(first.seasons,Date.parse('2026-12-12T01:59:59Z')).current,undefined);
assert.equal(rounds(first.seasons,Date.parse('2026-12-12T02:00:00Z')).current.id,3);
assert.equal(rounds(first.seasons,Date.parse('2026-12-16T15:59:59Z')).current.id,3);
assert.equal(rounds(first.seasons,Date.parse('2026-12-16T16:00:00Z')).current,undefined);
const winter = merge(null, first, Date.parse('2026-01-09T00:00Z'));
const second = make({...root,Season:[root.Season[0]]},map,'v2',today);
second.seasons[0].tree[0].name = '同主题新版';
const combined = merge(winter,second,today);
assert.equal(combined.observed,3);
assert.strictEqual(merge(combined,combined,today),combined);
assert.equal(combined.seasons.find(s=>s.archiveRound===1).tree[0].name,'甲战法');
assert.equal(combined.seasons.find(s=>s.id===2).archived,true);
assert.equal(combined.seasons[0].tree[0].name,'同主题新版');
assert(!combined.seasons.some(s=>s.archiveRound===2));
console.log('PASS  跨季隔离、事件池/选项战斗、前置条件、北京时间边界、复开和退场存档');

async function check() {
  let saved, writes = 0;
  const read = async key => {assert.equal(key,'shanhe-atlas:v1');return saved;};
  const write = async (key,index) => {assert.equal(key,'shanhe-atlas:v1');saved=structuredClone(index);writes++;return true;};
  const live = feed(read,write);
  await live.update(root,map,'v1');
  assert.equal(live.status,'ready');assert.equal(writes,1);
  const restored = feed(read,write);
  await restored.update(root,map,'v1');
  assert.equal(writes,1);
  await restored.update({},map,'v2');assert.equal(restored.status,'offline');
  assert.equal(restored.data.version,'v1');assert.equal(writes,1);
  await restored.update(root,map,'v2');assert.equal(saved.version,'v2');assert.equal(writes,2);
  const offline = feed(read,write);
  await offline.update(null);assert.equal(offline.status,'offline');assert.equal(offline.data.version,'v2');
  const broken = feed(()=>({schema:1,seasons:[{}]}),()=>{throw Error('quota');});
  await broken.update(null);assert.equal(broken.status,'error');
  await broken.update(root,map,'v3');assert.equal(broken.status,'memory');assert.equal(broken.data.version,'v3');
  const race = feed(read,write);
  await Promise.all([race.update(root,map,'v3'),race.update(root,map,'v4')]);
  assert.equal(race.data.version,'v4');assert.equal(writes,3);
  const html=standalone({...first,version:'</script><img src=x>'});
  assert(!html.includes('<img src=x>'));
  new vm.Script(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
  new vm.Script(build(first).match(/<script>([\s\S]+)<\/script>/)[1]);
  console.log('PASS  首次建表、同版复用、更新失败回退、损坏缓存、并发、离线导出转义');
  const {synchronize} = require('./sync-atlas.cjs');
  const previous = {...saved, serverDate:'Fri, 11 Dec 2026 10:32:08 GMT'};
  const unchanged = await synchronize(previous,null,async (url,options) => {
    assert.equal(url,'https://web.sanguosha.com/220/h5_2/res/config/Config_w.sgs');
    assert.equal(options.headers['If-Modified-Since'],previous.serverDate);
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    return new Response(null,{status:304});
  });
  assert.strictEqual(unchanged,previous);
  await assert.rejects(synchronize(previous,null,async()=>new Response(null,{status:503})),/503/);
  await assert.rejects(synchronize(previous,null,async()=>new Response('<html>error</html>')),/格式异常/);
  const bytes = Buffer.from([0x50,0x4b,0x03,0x04]);
  const same = {...previous, sha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex')};
  assert.strictEqual(await synchronize(same,null,async()=>new Response(bytes)),same);
  console.log('PASS  公开资源条件请求、相同指纹复用、异常响应回退');
  const cfgDir=process.argv[2] || DEFAULT_CFG_DIR;
  if (!fs.existsSync(path.join(cfgDir,'hd_roguelike.json')) && !process.argv[2] && !process.env.XC_CFG_DIR) {
    console.log('SKIP  未设置 XC_CFG_DIR 且本机无配置，跳过真实样本');return;
  }
  const {R,B9}=createSandbox({cfgDir});
  const data=make(R,B9,'real',today);
  const unique=cat=>new Set(data.seasons.flatMap(s=>s[cat].map(r=>r.id))).size;
  assert.equal(unique('adventures'),R.Adventure.length);
  assert.equal(unique('fights'),R.Fight.length);
  assert.equal(unique('cities'),R.Level.length);
  assert.equal(data.seasons.reduce((a,s)=>a+s.tree.length,0),R.saijitianfu.length);
  for (const s of data.seasons) {
    const tree = new Set(s.tree.map(n=>n.id)), battles = new Set(s.fights.map(f=>f.id));
    assert.equal(tree.size,s.tree.length);
    for(const n of s.tree) for(const id of [...n.pre,...n.conditions]) assert(tree.has(id),`S${s.id} 节点 ${n.id} 缺少 ${id}`);
    for (const adv of s.adventures) for (const opt of adv.options) if (opt.fight) assert(battles.has(opt.fight),`S${s.id} 事件 ${adv.id} 缺少 ${opt.fight}`);
  }
  const demon=data.seasons.find(s=>s.id===3);
  assert(demon.cities.find(c=>c.id===221).adventures.includes(10380057));
  assert(demon.cities.find(c=>c.id===121).adventures.includes(1701));
  assert(demon.cities.find(c=>c.id===121).fights.includes(2077));
  assert(match('adventures',demon.adventures.find(a=>a.id===10380057),'谦逊 陆逊 连营 210铜币'));
  assert(!data.seasons.find(s=>s.id===1).adventures.some(a=>a.id===10380057));
  assert.equal(demon.tree.find(n=>n.id===1).name,'卧薪尝胆');
  assert.doesNotMatch(JSON.stringify(data),/undefined|NaN/);
  console.log(`PASS  实际配置 ${R.Season.length} 主题、${R.Roundid.length} 期、${R.Level.length} 地点、${R.Adventure.length} 奇遇、${R.Fight.length} 战斗、${R.saijitianfu.length} 节点`);
}
check().catch(err=>{console.error(err);process.exitCode=1;});
