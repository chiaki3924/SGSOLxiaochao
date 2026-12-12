#!/usr/bin/env node
'use strict';
// node tools/test-account-shell.cjs
// 只提取本地函数，不启动 Electron、不读 userData。并发实测可用：
// node tools/test-account-shell.cjs --stress <专用测试目录>（仅在新建子目录中写入虚构记录）。
const assert = require('assert');
const vm = require('vm');
const path = require('path');
const fs = require('fs');
const { Worker, isMainThread, workerData } = require('worker_threads');
const src = fs.readFileSync(path.join(__dirname, '../app/main.js'), 'utf8');
function between(start, end) {
    const a = src.indexOf(start), b = src.indexOf(end, a + start.length);
    assert(a >= 0 && b > a, 'missing source markers ' + start);
    return src.slice(a,b);
}
const code = [between('function withJsonLock(', 'function saveWindowSettings('),
    between('function multiInstanceBase(', 'function spawnInstance('),
    between('function openNewInstance(', '// ===== 账号管理窗口'),
    between('function accountListPayload(', 'function createContextMenu(')].join('\n');
const base = path.resolve('/simulated-account-book');
const primary = path.join(base, 'default');
const bookPath = path.join(base, 'accounts.json');
const alt = path.join(base, 'profile-2');
const target = path.join(base, 'profile-3');
const mockError = code => Object.assign(new Error(code), { code });
function memoryStore() {
    const dirs = new Set([base,primary,alt,target]);
    const files = new Map();
    const missing = key => { if (!files.has(key)) throw mockError('ENOENT'); };
    return {
        fail:false, files, dirs,
        existsSync: key => files.has(key) || dirs.has(key),
        mkdirSync(key, options) {
            if (dirs.has(key) && !(options && options.recursive)) throw mockError('EEXIST');
            dirs.add(key);
        },
        readdirSync(key) { return [...dirs,...files.keys()].filter(name => path.dirname(name) === key).map(name => path.basename(name)); },
        readFileSync(key) { missing(key); return files.get(key); },
        writeFileSync(key, text, options) {
            if (options && options.flag === 'wx' && files.has(key)) throw mockError('EEXIST');
            files.set(key, text);
        },
        renameSync(from,to) {
            if (this.fail) throw mockError('EIO');
            missing(from); files.set(to,files.get(from)); files.delete(from);
        },
        unlinkSync(key) { missing(key); files.delete(key); },
        rmdirSync(key, options) {
            assert(!options && key.endsWith('.lock'), '禁止永久删除账号目录');
            assert.deepStrictEqual(this.readdirSync(key), []); dirs.delete(key);
        },
        lstatSync(key) { return { isDirectory:()=>dirs.has(key), isSymbolicLink:()=>false }; }
    };
}
function instance(store,pid,dir,simulation) {
    const handlers = {}, listeners = {}, webContents = {};
    const test = simulation || { active:new Set([11,22]), calls:0, started:0 };
    const context = {
        fs:store, path, require: name => { assert.strictEqual(name, 'crypto'); return require('crypto'); },
        process:{ pid, env:{ XC_MULTI_BASE:base }, kill(id,signal){ assert.strictEqual(signal,0); if (!test.active.has(id)) throw mockError('ESRCH'); } },
        app:{ getPath:k => k === 'userData' ? dir || primary : base, on(){} },
        ipcMain:{ handle(key,fn){handlers[key]=fn;}, on(key,fn){listeners[key]=fn;} },
        mainWindow:{ isDestroyed:()=>false, isMaximized:()=>false, setTitle(t){ test.title=t; }, webContents:{ send(){} },isMinimized:()=>false,show(){},focus(){test.focused=true;} },
        xcAccountsWindow:{ webContents,isDestroyed:()=>false,focus(){} },
        dialog:{ async showMessageBox(win,options){ test.buttons=options.buttons; if(test.confirm)test.confirm();return {response:test.answer || 0}; }, showMessageBoxSync:()=>test.discard?1:0 },
        shell:{async trashItem(d){assert.strictEqual(d,target);test.calls++;if(test.duringTrash)test.duringTrash();if(test.failTrash)throw mockError('EIO');}},
        spawnInstance(){ test.started++;test.active.add(99);return 99; },
        xcPrimaryUserData:primary, xcProfileDir:dir, xcProfileLabel:'', global:{PackageId:1},
        setInterval(fn){test.watch=fn;return 1;},clearInterval(){},console:{error(){}},
    };
    vm.runInNewContext(code, context, { filename:'account-shell.js' });
    context.run = (action,payload) => handlers['accounts:'+action]({sender:webContents},payload);
    context.canClose = busy => {const event={sender:webContents}; listeners['accounts:can-close'](event,busy);return event.returnValue;};
    return context;
}
async function run() {
    const store = memoryStore();
    const sim = {active:new Set([11,22]), calls:0, started:0};
    const a=instance(store,11,'',sim), b=instance(store,22,alt,sim);
    const one=()=>JSON.parse(store.readFileSync(bookPath)).accounts;
    const item=id=>one().find(x=>x.id===id);
    assert(a.registerSelfAccount());assert(b.registerSelfAccount());
    a.patchSelfAccount({account:'13000000021'});
    b.patchSelfAccount({account:'123'});
    const aList=await a.run('list');assert(aList[0].self);assert.strictEqual(aList[0].masked,'130***21');assert(!('account' in aList[0]));assert(!('dir' in aList[0]));
    assert.strictEqual((await b.run('list'))[0].masked,'1***3');
    const configPath=path.join(base,'test-config.json');
    const ca=a.createJsonConfig(configPath),cb=b.createJsonConfig(configPath);
    ca.ensureDefaults({packageId:1,width:1400});cb.get('width');ca.set('packageId',3);cb.setMany({width:1340,height:700});
    assert.strictEqual(cb.get('packageId'),3);assert.strictEqual(ca.get('width'),1340);assert.strictEqual(ca.get('height'),700);
    assert((await a.run('set-note',{id:'primary',note:'白天'})).ok);assert(sim.title.includes('白天'));
    assert((await b.run('set-note',{id:'primary',expectedNote:'',note:'旧内容'})).conflict);assert.strictEqual(item('primary').note,'白天');
    b.patchSelfAccount({ account:'999' });assert.strictEqual(item('primary').note,'白天');
    assert(!a.canClose(false));sim.discard=true;assert(a.canClose(false));assert(!a.canClose(true));
    console.log('PASS 共享配置、两窗口独立更新、过期备注冲突、脱敏与关闭保护');
    a.watchFocusRequests();assert.strictEqual((await b.run('open',{id:'primary'})).action,'focus');
    assert(store.files.has(path.join(primary,'.xc-focus')));assert(!store.files.has(path.join(alt,'.xc-focus')));sim.watch();assert(sim.focused);
    assert.strictEqual((await a.run('open',{id:'profile-2'})).action,'focus');assert(store.files.has(path.join(alt,'.xc-focus')));
    assert.strictEqual(a.nextProfileSlot().index,4);assert.strictEqual(b.nextProfileSlot().index,5);
    b.markSelfClosed();assert.strictEqual(item('profile-2').pid,0);
    assert.strictEqual((await a.run('open',{id:'profile-2'})).action,'start');assert.strictEqual((await a.run('open',{id:'profile-2'})).action,'focus');assert.strictEqual(sim.started,1);
    console.log('PASS 双向激活、独立新目录、启动防重');
    const record = {id:'profile-3',dir:target,createdAt:6,pid:0,note:'备用'};
    a.editAccountBook(book=>book.accounts.push(record));
    const del=()=>a.run('delete',{id:'profile-3'});
    store.fail=true;sim.answer=2;
    assert(!(await a.run('set-note',{id:'primary',note:'失败'})).ok);assert.strictEqual(item('primary').note,'白天');
    assert(!(await del()).ok);assert.strictEqual(sim.calls,0);assert(item(record.id));
    sim.answer=1;assert(!(await del()).ok);assert(item(record.id));assert(!store.dirs.has(bookPath+'.lock'));assert(![...store.files.keys()].some(k=>k.endsWith('.tmp')));
    store.fail=false;sim.answer=2;
    sim.confirm=()=>a.editAccountBook(book=>{book.accounts.find(x=>x.id===record.id).pid=22;});
    assert(!(await del()).ok);assert.strictEqual(sim.calls,0);assert.strictEqual(item(record.id).pid,22);
    sim.confirm=null;assert(!(await del()).ok);assert.strictEqual(sim.buttons.length,2);
    a.editAccountBook(book=>{book.accounts.find(x=>x.id===record.id).pid=0;});
    sim.confirm=()=>a.editAccountBook(book=>{book.accounts.find(x=>x.id===record.id).createdAt++;});
    assert(!(await del()).ok);assert.strictEqual(sim.calls,0);sim.confirm=null;
    assert(!(await a.run('delete',{id:'primary'})).ok);
    const trash=a.shell.trashItem;delete a.shell.trashItem;
    assert(!(await del()).ok);assert.strictEqual(sim.buttons.length,2);assert(item(record.id));assert(store.dirs.has(target));
    a.shell.moveItemToTrash=()=>false;assert(!(await del()).ok);assert(item(record.id));assert(!item(record.id).removingPid);
    delete a.shell.moveItemToTrash;a.shell.trashItem=trash;sim.failTrash=true;
    assert(!(await del()).ok);assert(item(record.id));sim.failTrash=false;
    sim.duringTrash=()=>{sim.openWhileMoving=b.openAccount(record.id);};
    const removed=await del();assert(removed.ok&&removed.removeData);assert(!sim.openWhileMoving.ok);assert(!item(record.id));
    store.files.set(bookPath,'invalid');assert(!(await a.run('set-note',{id:'primary',note:'新'})).ok);assert.strictEqual(store.files.get(bookPath),'invalid');
    console.log('PASS 写入失败、目标重验、无回收站、回收失败保留、异步占用、自身保护、损坏数据不被覆盖');
    const html=between('const ACCOUNTS_HTML = `','`;\n\nfunction openAccountManager');
    new vm.Script(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
    assert(html.includes('row.input.value !== row.base') && html.includes('window.onbeforeunload'));
    console.log('PASS 账号渲染脚本语法');
}
async function stress(folder) {
    const parent=fs.realpathSync(folder);
    const dir=fs.mkdtempSync(path.join(parent,'synthetic-'));
    const workers=Array.from({length:5},(_,i)=>new Promise((resolve,reject)=>{
        const worker=new Worker(__filename,{ workerData:{dir,index:i} });
        worker.on('error',reject);worker.on('exit',code=>code?reject(Error('worker '+code)):resolve());
    }));
    await Promise.all(workers);
    const cfg=JSON.parse(fs.readFileSync(path.join(dir,'prefs.json'),'utf8'));
    const book=JSON.parse(fs.readFileSync(path.join(dir,'accounts.json'),'utf8'));
    for(let i=0;i<5;i++) { assert.strictEqual(cfg['test'+i],11);assert.strictEqual(book.accounts.find(x=>x.id==='test'+i).note,'11'); }
    assert.deepStrictEqual(fs.readdirSync(dir).sort(),['accounts.json','prefs.json']);
    console.log('PASS 5 个并发写入方 × 12 次账号与配置事务，全部保留，无残余锁 / 临时文件');
}
if (!isMainThread) {
    const {dir,index}=workerData;
    const ctx=instance(fs,process.pid,path.join(dir,'test'+index),{active:new Set([process.pid])});
    ctx.process.env.XC_MULTI_BASE=dir;
    const cfg=ctx.createJsonConfig(path.join(dir,'prefs.json'));
    ctx.registerSelfAccount();
    for (let round=0;round<12;round++){ cfg.set('test'+index,round);ctx.patchSelfAccount({note:String(round)}); }
} else {
    run().then(()=>process.argv[2]==='--stress'?stress(process.argv[3]):null).catch(err=>{console.error(err);process.exitCode=1;});
}
