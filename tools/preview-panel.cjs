#!/usr/bin/env node
'use strict';
// Offline view of the real panel. No webview, account store, or network requests.
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const walk = require('acorn-walk');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/bilibili.deobf.js'), 'utf8').replace(/\r\n/g, '\n');
const ast = acorn.parse(source, { ecmaVersion: 2022 });
const functions = new Map();
walk.simple(ast, { FunctionDeclaration(n) {
  const id = n.id.name;
  if (!functions.has(id)) functions.set(id, []);
  functions.get(id).push(source.slice(n.start, n.end));
}});
function take(...names) {
  return names.map(name => {
    const found = functions.get(name);
    if (found?.length !== 1) throw new Error('函数名缺失或不唯一 ' + name);
    return found[0];
  }).join('\n');
}
function slice(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error('缺少模板边界 ' + start);
  return source.slice(a, b);
}
function build(atlas = null) {
  const ui = slice('    const D8 = String.raw`', '    ((window["XC"] = new EventTarget()');
  const logic = [ui,
    take('xcBuildAtlas','xcAtlasFeed','xcAtlasMerge','xcAtlasRounds','xcAtlasPlan','xcAtlasView','xcAtlasMatches','xcAtlasConnect','xcAtlasPage'),
    slice('    const o9 = "250px"', '    function oW(uW) {'),
    slice('    const BJ = {', '    let Bv = {'),
    slice('    const BS = Object["freeze"]', '    const Bz = {'),
    take('pI','pl','pX','pf','pA','pK','pj','pP','pU','pi','ol','of', 'o4','xcSyncPanelMode','xcHasMap','xcMountPanel',
      'Bk','Bl','BP','Ev','Eh','EQ','EZ','D1','D0','yi','yg','yY','dR')
  ].join('\n');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'"><title>小抄浮窗 · 交互预览</title><style>
html,body{margin:0;min-height:100%;color-scheme:dark}body{background:radial-gradient(ellipse at 68% 38%,#302b40,#14121d 65%);color:#f5f2fa;font:15px/1.7 system-ui,'Microsoft YaHei UI',sans-serif;min-height:100vh}
#preview{position:absolute;left:clamp(20px,10vw,210px);top:clamp(20px,15vh,180px);width:min(405px,42vw);box-sizing:border-box}#preview h1{font-size:clamp(28px,4vw,58px);font-weight:620;line-height:1.24;margin:20px 0 16px;letter-spacing:.04em}#preview p{max-width:26em;color:#c6bfd5;margin:8px 0 22px}#preview small{font-size:13px;letter-spacing:.14em;color:#f0d49a}#preview button{display:inline-flex;align-items:center;gap:8px;background:#2a2637;border:1px solid #514962;color:#e1daed;cursor:pointer;font:inherit;border-radius:6px;padding:7px 14px;margin:0 6px 8px 0}#preview button[aria-pressed=true]{background:#f0d49a;border-color:#f0d49a;color:#251f2d}#preview button:hover{box-shadow:0 0 0 1px #f0d49a}#preview output{display:block;font-size:14px;color:#d1c7e4;margin-top:13px}#preview .sample{color:#a99eba;font-size:13px;border-top:1px solid #4b435a;margin-top:28px;padding-top:14px}#preview svg{vertical-align:middle;margin-right:8px}#preview button:focus-visible{outline:2px solid #fff;outline-offset:3px}
@media(max-width:720px){#preview{top:12px;left:14px;width:calc(100vw - 28px)}#preview h1,#preview small,#preview p,#preview output{display:none}#preview button{font-size:13px;margin:0 3px 4px 0;padding:5px 8px}}
</style></head><body><aside id="preview"><small><svg width="22" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 2v20M2 8h4M2 16h4M12 8h5M12 12h4"/></svg>三国杀 OL　/　小抄</small><h1>对局浮窗</h1><p>切换场景，查看同一块浮窗如何随牌局变化。点花色查明细，点弃牌栏切换排序，拖动顶栏可移动面板。</p><div><button id="normal">普通牌局</button><button id="map">山河图</button><button id="empty">空牌堆</button><button id="lobby">大厅</button></div><output id="feedback" aria-live="polite"></output><p class="sample">离线演示使用模拟数据。游戏指令、外部链接和账号服务均未连接，操作不会影响实际牌局。</p></aside>
<script>'use strict';
const J=()=>{},E=J, V=(el,ev,fn,opt)=>el.addEventListener(ev,fn,opt),oI=J,Q1=J,pF=J,pb=J,px=J,pa=J,QJ=J,EJ=J,Z9=J,Zv=J;
let p2,o6=0,o7=0,o8=false;
const td={padding:0,discardSortMode:'time'},tT={closeIframe:false},Hg={gamescene:{},scene:{SceneName:'GameScene'}},tL={size:4,isShanHeTu:false};
const yI=['','suit-heart','suit-diamond','suit-spade','suit-club'],t5=D1,Bz={},ta={key:1},tz={turn:1,round:1};
const t3=[null,...[['杀',3,7,1],['闪',1,2,1],['桃',2,12,1],['无懈',4,13,2],['酒',3,9,1],['火杀',1,10,1],['顺手',3,3,2],['雷杀',4,6,1],['闪',2,11,1],['桃',1,4,1],['决斗',3,1,2],['过拆',4,12,2],['杀',4,5,1]].map(([name,color,number,type])=>({name,color,number,type}))];
const toCards=ids=>ids.map(id=>({id,key:id,turn:1,round:1}));let pile=[],discard=[];function tw(_,zone){this.cards=zone===1?pile:discard}
const dq=[3,4,1,2];
const $=id=>document.getElementById(id);const tq={query:new Set(),matches(v,kind,k){return kind==='name'?v.name===k:kind==='number'?v.number===k:(k<5?v.color===k:v.name.endsWith('杀')&&(v.color<3)===(k===5))},queryone(kind,k){const rows=t3.map((v,i)=>v&&this.matches(v,kind,k)?i:null).filter(Boolean);EZ($('cardTypeDetail'),rows)}};
${logic}
function LB(){Bh();xcSyncPanelMode()}
function pY(){ $('toggle-me').onclick=()=>{if(!o8)ob(!tT.closeIframe)};const inputs=['recentCardSwitch','deckRecordSwitch','cardLabelSwitch','autoTaskSwitch','autoTaskSkipDailyWuJiangSwitch','autoTaskSkipDiJiaQuanSwitch','rogueCitySwitch','rogueImpactSwitch'];for(const id of inputs)$(id).checked=true;function sync(){td.autoTaskSwitch=$('autoTaskSwitch').checked;of()}sync();$('autoTaskSwitch').onchange=sync;}
const sessionKey='xc-preview-only-';window.XC={iframe:D8,localGet(k,d){try{return localStorage.getItem(sessionKey+k)||d}catch{return d}},localSet(k,v){try{localStorage.setItem(sessionKey+k,v)}catch{}}};
const yV=()=>null,yc=()=>false;
pI();
const previewAtlas=$('createIframe').xcAtlas;
previewAtlas.data=${JSON.stringify(atlas).replace(/</g,'\\u003c')};
previewAtlas.status=previewAtlas.data?'snapshot':'error';
const demoCards=[['spade',3],['heart',1],['club',4],['diamond',2],['hongsha',5],['heisha',6]].map(([id,k])=>[id,t3.filter(v=>v&&tq.matches(v,'color',k)).length]);
for(const key of [...new Set(t3.slice(1).map(c=>c.name)),...[...new Set(t3.slice(1).map(c=>c.number))].sort((a,b)=>a-b)]){
 const kind=typeof key==='number'?'number':'name';const arr=t3.filter(c=>c&&tq.matches(c,kind,key));
 const btn=document.createElement('button');btn.className='cardType active';btn.textContent=(kind==='number'?yg(key):key)+' ×'+arr.length;
 btn.onclick=()=>tq.queryone(kind,key);$('type'+(kind==='number'?4:arr[0].type)).appendChild(btn);
}
$('nickName').textContent='昵称　听雨';$('uuid').textContent='编号　18032';$('guildName').textContent='公会　兰亭';$('guildID').textContent='公会编号　1206';
function sample(name){
 const map=name==='map',game=name!=='lobby',empty=name==='empty';
 Hg.scene.SceneName=game?'GameScene':'HallScene';Hg.gamescene=game?{}:null;tL.isShanHeTu=map;
 if(tT.closeIframe)ob(false);
 pU();$('phrase').innerText=map?'准备阶段 (1)':'出牌阶段 (4)';$('sha').innerText='剩余：1';
 pile=toCards(empty?Array(36).fill(0):[1,2,3,0,0,0,0,0,4,5]);discard=empty?[]:toCards([6,7,8,9,11]);Eh();
 for(const [id,n] of demoCards){$(id).textContent=n;$(id).className='cardType active';$(id).setAttribute('aria-pressed','false')}
 $('cardTypeDetail').textContent='';
 for(const [id,who,ids] of [['1','一号位',[10,12]],['2','二号位',[3]]]){const seat=$(id);seat.style.setProperty('--No-content',JSON.stringify(who));seat.textContent='';if(!empty&&game)for(const value of ids){const card=EQ(value);card.disabled=false;seat.appendChild(card)}}
 if(map){Bh([{name:'急中生智',money:180,level:2},{name:'连营',money:240,level:3},{name:'顺手牵羊',money:90,level:1}]);$('xc-tab-map').click()}
 else if(name==='empty')$('xc-tab-cards').click();
 for(const id of ['normal','map','empty','lobby'])$(id).setAttribute('aria-pressed',String(id===name));
 $('feedback').textContent=map?'山河图入口已出现。返回普通牌局可收起。':name==='lobby'?'大厅只保留日常入口。':empty?'空牌区收成单行，保留顺序和统计。':'普通牌局可直接切换卡牌、配置和工具。';
}
for(const id of ['normal','map','empty','lobby'])$(id).onclick=()=>sample(id);
$('createIframe').addEventListener('click',event=>{const target=event.target.closest('.calRes,.interface-dialog-btn,#openStore');if(target){event.preventDefault();event.stopPropagation();$('feedback').textContent='「'+target.innerText.trim().split('\\n')[0]+'」需要游戏环境，离线预览不执行。'}},true);
const isSmall=innerWidth<=720;if(isSmall){$('createIframe').style.right=Math.max(4,(innerWidth-250)/2)+'px';$('createIframe').style.top='90px';oO($('createIframe'),Math.min(innerHeight-98,480))}else{$('createIframe').style.top=Math.max(12,(innerHeight-480)/2)+'px';$('createIframe').style.right=Math.max(16,innerWidth*.25-125)+'px';oO($('createIframe'),480)}
sample('normal');
</script></body></html>`;
}
if (require.main === module) {
  const file = path.resolve(process.argv[2] || path.join(root, 'dist', '小抄浮窗预览.html'));
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file, build());
  console.log('已生成离线浮窗预览', file);
}
module.exports = { build, take, slice };
