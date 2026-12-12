#!/usr/bin/env node
'use strict';
// No game installation, data directory or HTTP service is involved in these checks.
const { take, build } = require('./preview-panel.cjs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const isMap = new Function(take('xcHasMap') + '\nreturn xcHasMap;')();
for (const [name, inGame, flag, expected] of [
  ['HallScene',false,false,false],['HallScene',true,true,false],['TableScene',false,true,false],
  ['GameScene',true,false,false],['RogueLikeBigMapScene',false,false,true],['RogueSmallMapScene',false,false,true],
  ['GameScene',true,true,true],['GameScene',false,true,false],['RogueLike1v1Scene',false,false,false]
]) assert.equal(isMap(name,inGame,flag),expected,name);
console.log('PASS  普通局、大厅、地图及切场景的入口条件');
const deck = new Function(take('Bk','Bl')+'\nreturn Bl;')();
for (let length=0;length<=10;length++) {
  for(let mask=0;mask<2**length;mask++) {
    const cards=Array.from({length},(_,i)=>({id:i+1,key:(mask & (1<<i))?i+1:0}));
    const top=deck(cards),bottom=deck(cards,'bottom');
    const known=cards.map(c=>c.key);
    assert.deepEqual([...top,...bottom].filter(Boolean),known.filter(Boolean));
    assert.deepEqual(top,known.slice(0,top.length));
    assert.deepEqual(bottom,known.slice(length-bottom.length));
    const unknown=known.indexOf(0);
    if (unknown!==-1) {
      assert(top.length>=unknown);
      assert(bottom.length>=length-known.lastIndexOf(0)-1);
    }
  }
}
console.log('PASS  2047 种牌堆排列的已知顺序、两端连续段和不重复约束');
const html=build();
new vm.Script(html.match(/<script>([\s\S]+)<\/script>/)[1]);
const shop=html.slice(html.indexOf('    const BJ = {'),html.indexOf('    const BS = Object["freeze"]'));
const root={children:[],dataset:{},set textContent(_){this.children=[];},appendChild(item){this.children.push(item);}};
const document={getElementById:()=>root,createElement:()=>({append(...items){this.children=items;}})};
const render=new Function('document',shop+'\nreturn Bh;')(document);
render();assert.equal(root.dataset.state,'idle');assert.equal(root.children.length,1);
render([{name:'测试条目',money:0}]);assert.equal(root.dataset.state,'ready');assert.equal(root.children[0].children[1].textContent,'0 铜');
render([]);assert.equal(root.dataset.state,'empty');assert.match(root.children[0].textContent,/暂无/);
render(null,'error');render();assert.equal(root.dataset.state,'error');assert.match(root.children[0].textContent,/不可用/);
console.log('PASS  集市等待、零价格、空数据和读取异常，预览脚本语法正常');
