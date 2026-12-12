#!/usr/bin/env node
'use strict';
// 仅使用本地公开数据或测试样本。微端窗口和系统浏览器调用均走替身。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {take,slice} = require('./preview-panel.cjs');
const {assemble} = require('./season-atlas.cjs');
const {DEFAULT_CFG_DIR} = require('./lib/xc-sandbox.cjs');
const get = name => new Function(take(name) + '\nreturn '+name+';')();
const plan = get('xcAtlasPlan'), items = get('xcRogueItems'), match = get('xcAtlasMatches');
const memory = new Map();
const store = () => ({setItem:(k,v)=>memory.set(k,v), getItem:k=>memory.get(k), removeItem:k=>memory.delete(k)});
const node = (id, cost, pre=[], conditions=[]) => ({id,plot:2000+id,cost,pre,conditions});
const nodes = [node(1,6),node(2,3,[1]),node(3,5,[1]),node(4,12,[2,3]),node(5,6,[],[3]),node(6,10,[10]),node(7,8,[8]),node(8,8,[7])];
let p = plan(nodes,'one',store);
assert(!p.add(4));assert(!p.add(5));assert.equal(p.path(6),null);assert.equal(p.path(7),null);
assert.deepEqual(p.path(4),{ids:[1,2,3,4],cost:26});assert(p.add(1));assert(!p.add(1));assert(p.add(2));assert(!p.add(4));
assert.equal(p.path(4).cost,17);assert(p.add(4,true));assert.equal(p.cost,26);assert(p.add(5));
assert.equal(plan(nodes,'two',store).count,0);p=plan(nodes,'one',store);assert.equal(p.cost,32);
assert(p.remove(3));assert.equal(p.cost,9);assert.equal(p.count,2);assert(p.undo());assert.equal(p.cost,32);
assert(p.reset());assert.equal(p.cost,0);assert.equal(plan(nodes,'one',store).count,0);assert(p.undo());
const changed = nodes.map(n=>n.id===3 ? {...n,plot:3100} : n);
const migrated = plan(changed,'one',store);assert.equal(migrated.count,2);assert.equal(migrated.cost,9);assert.match(migrated.warning,/配置有变/);
const quota = plan(nodes,'quota',()=>{throw Error('forbidden')});assert(quota.add(4,true));assert.equal(quota.cost,26);assert.match(quota.warning,/仅本页/);
console.log('PASS  多前置、显隐条件、共享路径计费、依赖退回、撤销、重置、跨季隔离及保存失败');
const base = {Tactics:[{plot:2001,plotname:'甲·一',plotdesc:'摸一张牌',level:2}],Spell:[{id:3011,spellid:123,level:2}],Card:[]};
const before=items(base,{123:{name:'旧技能'}},[]);
const after=items({...base,Tactics:[{...base.Tactics[0],plotname:'甲·二',plotdesc:'摸两张牌',level:4}],Spell:[{id:3022,spellid:124,level:3}]},{124:{name:'新技能',desc:'出牌阶段'}},[]);
assert.equal(before[3011].name,'旧技能');assert(!after[3011]);assert.equal(after[3022].name,'新技能');assert.equal(after[3022].level,3);
assert.equal(after[2001].name,'甲·二');assert.equal(after[2001].desc,'摸两张牌');assert.equal(after[2001].level,4);
assert(match('tactics',{...after[2001],quality:'传说'},'甲二 传说 两张'));
console.log('PASS  启动与点击同步共用映射，战法原名、品质、效果及技能增删');

async function verify() {
  const testFiles = new Map();
  const src=fs.readFileSync(path.resolve(__dirname,'../app/main.js'),'utf8');
  const begin=src.indexOf('async function openXcWindow(url)'), end=src.indexOf('// In this file you can include',begin);
  assert(begin>=0 && end>begin);
  const baseDir=path.resolve('模拟浏览器 临时目录');
  const mock={promises:{writeFile:async (file,text)=>testFiles.set(file,text),rename:async (file,target)=>{assert.equal(path.dirname(file),baseDir);testFiles.set(target,testFiles.get(file));testFiles.delete(file);}}};
  const shell={openExternal:async url=>{shell.url=url;}};
  const open=new Function('app','shell','fs','path','pathToFileURL','require','console',src.slice(begin,end)+'\nreturn openXcWindow;')({getPath:()=>baseDir},shell,mock,path,pathToFileURL,require,{error(){}});
  const target=path.join(baseDir,'shanhe-atlas.html');
  const asURL=html=>'data:text/html;charset=utf-8,'+encodeURIComponent(html);
  assert.equal(await open('file:///ignore'),false);assert(await open(asURL('other')));
  assert.equal(testFiles.get(path.join(baseDir,'external-open.html')),'other');
  const dir=process.argv[2]||DEFAULT_CFG_DIR;
  if (!fs.existsSync(path.join(dir,'hd_roguelike.json'))) {assert(!process.argv[2]&&!process.env.XC_CFG_DIR);console.log('SKIP  缺少本地三表');return;}
  const data=assemble(dir,'start'), s=data.seasons.find(s=>s.id===3);
  const xy=s.tree.slice(0,11).map(n=>[n.layer,n.col,n.name]);
  assert.deepEqual(xy,[[1,1,'卧薪尝胆'],[1,5,'传承'],[2,2,'甚贤'],[2,3,'追姬'],[3,1,'烈刃'],[3,4,'困奋'],[3,5,'反间'],[4,2,'及时雨'],[4,4,'颂词'],[5,1,'天辩'],[5,3,'守财奴Ⅱ']]);
  for (const theme of data.seasons.filter(s=>s.tree.length)) {
    const model=plan(theme.tree,'test-'+theme.id,store);
    for (const n of theme.tree) assert(model.path(n.id), '依赖缺失或循环 '+theme.id+'/'+n.id);
    assert.equal(new Set(theme.tree.map(n=>[n.layer,n.col].join(','))).size,theme.tree.length);
  }
  const files=Object.fromEntries(['hd_roguelike','cha_spell','sys_playcard'].map(k=>[k+'.sgs',JSON.parse(fs.readFileSync(path.join(dir,k+'.json'),'utf8'))]));
  const root=files['hd_roguelike.sgs'].Root, spell=root.Spell.find(r=>r.id===3144);
  const tactic=root.Tactics.find(r=>r.plot===2127);
  Object.assign(tactic,{level:4,plotname:'甲·修订',plotdesc:'新效果'});
  spell.level=4;
  const dropped=root.Spell.find(r=>r.id!==spell.id);root.Spell=root.Spell.filter(r=>r!==dropped);
  root.Spell.push({id:399991,spellid:123456,level:3,seasonID:'3'});
  files['cha_spell.sgs'].GameSpells.spell.push({a:123456,c:'技能新例',o:'效果新例'});
  const ui=slice('    const D8 = String.raw' + String.fromCharCode(96),'    ((window["XC"] = new EventTarget()');
  const logic=take('xcRogueItems','xcRogueOptions','xcAtlasTables','xcAtlasPull','xcAtlasFeed','xcBuildAtlas','xcAtlasMerge','xcAtlasRounds','xcAtlasPage','xcAtlasView','xcAtlasPlan','xcAtlasMatches','xcAtlasConnect');
  let pulls=0,decodes=0,opens=0,errors=0,online=true;
  const request=async (url,opts)=>{
    pulls++;assert.equal(url,'https://web.sanguosha.com/220/h5_2/res/config/Config_w.sgs');
    assert.equal(opts.credentials,'omit');assert.equal(opts.cache,'no-cache');assert.equal(opts.redirect,'error');
    if(!online) throw Error('offline');return new Response(Buffer.from([80,75,3,4,5]),{headers:{'last-modified':'Fri, 11 Dec 2026 10:32:08 GMT'}});
  };
  const decode=async (archive,keys)=>{decodes++;assert.deepEqual(keys,['hd_roguelike','cha_spell','sys_playcard']);return files;};
  const browser={XC:{isWeiduanEnvironment:()=>true,openMicroClientHtmlWindow(html){opens++;return open(asURL(html));}}};
  const Ri={Rplot:before};
  const {feed,connect}=new Function('window','Ri','fetch','JSZip','yo',ui+'\n'+logic+'\nreturn {feed:xcAtlasFeed,connect:xcAtlasConnect};')(browser,Ri,request,{loadAsync:b=>b},decode);
  let saved=data;
  const index=feed(()=>saved,(_key,value)=>{saved=value;return true;});
  const entries=['工具','山河图'].map(text=>{const span={textContent:text};return {querySelector:()=>span,onclick:()=>errors++};});
  connect({isConnected:true,querySelectorAll:()=>entries},index);
  await Promise.all(entries.map(entry=>entry.onclick()));
  assert.equal(errors,0);assert.equal(opens,1);assert.equal(pulls,1);assert.equal(decodes,1);assert.equal(index.status,'ready');
  assert.equal(shell.url,pathToFileURL(target).toString());assert.equal(testFiles.get(path.join(baseDir,'external-open.html')),'other');
  const html=testFiles.get(target);
  assert(html.startsWith('<!doctype html><!--xc-shanhe-atlas-->'));assert(!html.includes('fetch('));
  const snapshot=JSON.parse(html.match(/<script type="application\/json" id="catalog">([^<]*)<\/script>/)[1]);
  const current=snapshot.seasons.find(s=>s.id===3);
  assert.equal(current.tree[0].name,'甲·修订');assert.equal(current.tree[0].desc,'新效果');assert.equal(current.tree[0].quality,'传说');
  assert.equal(current.tree.find(n=>n.plot===3144).quality,'传说');assert.equal(current.skills.find(n=>n.id===399991).name,'技能新例');
  assert(!current.skills.some(n=>n.id===dropped.id));assert(!snapshot.seasons.find(s=>s.id===2).skills.some(n=>n.id===399991));
  assert.equal(Ri.Rplot[2127].name,'甲·修订');assert.equal(Ri.Rplot[dropped.id],undefined);
  await entries[1].onclick();assert.equal(opens,2);assert.equal(pulls,2);assert.equal(decodes,1);
  online=false;await entries[0].onclick();assert.equal(index.status,'offline');assert.equal(opens,3);assert(testFiles.get(target).includes("status:'offline'"));
  shell.openExternal=()=>Promise.reject(Error('blocked'));await entries[1].onclick();assert.equal(errors,1);assert(entries.every(e=>!e.disabled));
  console.log('PASS  截图五行逐点、全主题路径、同版本更新、并发点击、指纹、断网、两入口到浏览器桥、打开失败回退');
}
verify().catch(err=>{console.error(err);process.exitCode=1;});
