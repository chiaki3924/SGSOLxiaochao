

const electron = require('electron');
const { ipcRenderer } = electron;
const nativeRemote = electron.remote;
const runtimeGlobalFallback = {};
const appPathCache = {};
let runtimeGlobalsLoaded = false;
let localScriptResponseCache = null;
let localScriptInjectCache = null;

function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

function rememberRuntimeGlobal(name, value) {
    if (typeof value !== 'undefined' && value !== null && value !== '') {
        runtimeGlobalFallback[name] = value;
    }
    return value;
}

function fetchRuntimeGlobal(name) {
    if (hasOwn(runtimeGlobalFallback, name)) return runtimeGlobalFallback[name];
    try {
        if (nativeRemote && typeof nativeRemote.getGlobal === 'function') {
            return rememberRuntimeGlobal(name, nativeRemote.getGlobal(name));
        }
        if (ipcRenderer && typeof ipcRenderer.sendSync === 'function') {
            return rememberRuntimeGlobal(name, ipcRenderer.sendSync('get-global-sync', name));
        }
    } catch (error) {
        console.warn('get-global-sync unavailable:', name, error);
    }
    return runtimeGlobalFallback[name];
}

function fetchAppPath(name) {
    if (hasOwn(appPathCache, name)) return appPathCache[name];
    try {
        if (nativeRemote && nativeRemote.app && typeof nativeRemote.app.getPath === 'function') {
            appPathCache[name] = nativeRemote.app.getPath(name);
            return appPathCache[name];
        }
        if (ipcRenderer && typeof ipcRenderer.sendSync === 'function') {
            appPathCache[name] = ipcRenderer.sendSync('get-app-path-sync', name);
            return appPathCache[name];
        }
    } catch (error) {
        console.warn('get app path failed:', name, error);
    }
    appPathCache[name] = '';
    return '';
}

const remote = {
    getGlobal: fetchRuntimeGlobal,
    app: {
        getPath: fetchAppPath
    }
};
//const shell = remote.require('shell');
//loadElectronFrame();
window.ChannelId = '';
window.PackageId = '';
//const fs = require('fs');
//const path = require('path');

//const scriptPath = remote.app.getPath('userData')
const { contextBridge } = require('electron');

// 使用 contextBridge 暴露 API 到渲染进程
// contextBridge.exposeInMainWorld('api', {
//     loadImage: (imgElementId, imagePath) => {
//         // 向主进程请求读取文件
//         ipcRenderer.invoke('load-image', imagePath).then(base64Image => {
//             const imageElement = document.getElementById(imgElementId);
//             imageElement.src = base64Image;
//         }).catch(err => {
//             console.error('Failed to load image:', err);
//         });
//     }
// });

function applyPackageSnapshotCompat(packageObj) {
    if (!packageObj || typeof packageObj !== 'object') return;
    runtimeGlobalFallback.Version = packageObj.version;
    runtimeGlobalFallback.IsTest = packageObj.IsTest;
    runtimeGlobalFallback.PackageId = packageObj.packageId;
    runtimeGlobalFallback.URLOffTest = packageObj.URLOffTest;
    runtimeGlobalFallback.URLLYTest = packageObj.URLLYTest;
    runtimeGlobalFallback.platform = packageObj.platform;
    runtimeGlobalFallback.AutoUpdaterURL = packageObj.AutoUpdaterURL;
    runtimeGlobalFallback.JumpURL = packageObj.JumpURL;
    runtimeGlobalFallback.FeedURL = packageObj.FeedURL;
    runtimeGlobalFallback.LoginURL = packageObj.LoginURL;
    runtimeGlobalFallback.IsDebug = packageObj.IsDebug;
    runtimeGlobalFallback.ChannelId = packageObj.ChannelId;
}

async function ensureRuntimeGlobalsCompat() {
    if (runtimeGlobalsLoaded) return;
    runtimeGlobalsLoaded = true;
    try {
        if (ipcRenderer && typeof ipcRenderer.invoke === 'function') {
            applyPackageSnapshotCompat(await ipcRenderer.invoke('get-package'));
        }
    } catch (error) {
        console.warn('get-package unavailable:', error);
    }
    window.ChannelId = getRemoteGlobalCompat('ChannelId', runtimeGlobalFallback.ChannelId);
    window.PackageId = getRemoteGlobalCompat('PackageId', runtimeGlobalFallback.PackageId);
}

async function loadElectronFrame() {
    await ensureRuntimeGlobalsCompat();
    initElectronFrame();
    ipcRenderer.send("checkForUpdate");
    // var h = document.documentElement.clientHeight;//获取页面可见高度
    // let wb = document.getElementById('wb');
    // let botView = document.getElementById('fixDiv2');
    // if (wb && botView) {
    //     wb.style.height = h - 80 + 'px'
    //     botView.style.top = h - 50 + 'px';
    // }
}

window.loadElectronFrame = loadElectronFrame;

ipcRenderer.on('local-script-updated', () => {
    localScriptResponseCache = null;
    localScriptInjectCache = null;
});

ipcRenderer.on('payment-authorized', (event, message) => {
    const webview = document.getElementById('wb');
    if (webview) webview.send('payment-authorized', message);
});

ipcRenderer.on('downloadProgress', (event, progressObj) => {
    const updateDiv = document.getElementById('updateDiv');
    if (!updateDiv) return;
    updateDiv.style.visibility = 'visible';
    const percent = progressObj.percent || 1;
    const updateTxt = document.getElementById('updateTxt');
    if (updateTxt) updateTxt.innerHTML = '文件下载中：' + percent.toFixed(2) + '%';
    const updateTxt2 = document.getElementById('updateTxt2');
    if (updateTxt2) updateTxt2.innerHTML = (progressObj.transferred / 1024 / 1024).toFixed(2) + 'M/' + (progressObj.total / 1024 / 1024).toFixed(2) + 'M';
});






ipcRenderer.on('enter-full-screen', (e, msg) => {
    const top = document.getElementById('topDiv');
    const bottom = document.getElementById('topBottmDiv');
    const wd = document.getElementById('wb');
    const wbContainer = document.getElementById('wbContainer');
    const full = msg == 1;
    if (top) top.style.visibility = full ? 'hidden' : 'visible';
    if (bottom) bottom.style.visibility = full ? 'hidden' : 'visible';
    if (wbContainer) {
        wbContainer.style.top = full ? '0px' : 'var(--bar-height, 30px)';
        wbContainer.style.bottom = full ? '0px' : '0px';
    }
    if (wd && !wbContainer) {
        wd.style.top = full ? '0px' : '30px';
        wd.style.bottom = full ? '0px' : (bottom ? '50px' : '0px');
    }
});

ipcRenderer.on('resize', (e, msg) => {
});


function getRemoteGlobalCompat(name, fallbackValue) {
    try {
        if (remote && typeof remote.getGlobal === 'function') {
            const value = remote.getGlobal(name);
            return typeof value === 'undefined' ? fallbackValue : value;
        }
    } catch (error) {
        console.warn('get remote global failed:', name, error);
    }
    return fallbackValue;
}

function getAppPathCompat(name) {
    try {
        if (remote && remote.app && typeof remote.app.getPath === 'function') {
            const value = remote.app.getPath(name);
            if (value) return value;
        }
    } catch (error) {
        console.warn('get app path failed:', name, error);
    }
    if (name === 'userData') {
        try {
            const path = require('path');
            const appData = process.env.APPDATA || '';
            if (appData) return path.join(appData, 'SGSOL');
        } catch (error) {
            console.warn('fallback userData path failed:', error);
        }
    }
    return '';
}

async function invokeCompat(channel, ...args) {
    try {
        if (ipcRenderer && typeof ipcRenderer.invoke === 'function') {
            return await ipcRenderer.invoke(channel, ...args);
        }
    } catch (error) {
        console.warn('ipc invoke failed:', channel, error);
    }
    return null;
}

function readLocalScriptFromDisk() {
    try {
        const fs = require('fs');
        const path = require('path');
        const userData = getAppPathCompat('userData');
        const candidates = [
            getRemoteGlobalCompat('scriptPath', ''),
            userData ? path.join(userData, '三国杀打小抄.js') : ''
        ].filter(Boolean);

        for (const filePath of candidates) {
            if (fs.existsSync(filePath)) {
                return fs.readFileSync(filePath, 'utf8');
            }
        }
    } catch (error) {
        console.warn('read local script from disk failed:', error);
    }
    return '';
}

async function readLocalScriptCompat() {
    if (localScriptResponseCache && localScriptResponseCache.success && localScriptResponseCache.data) {
        return localScriptResponseCache;
    }

    const asyncResponse = await invokeCompat('read-local-script');
    if (asyncResponse && asyncResponse.success && asyncResponse.data) {
        localScriptResponseCache = asyncResponse;
        return asyncResponse;
    }

    try {
        const syncResponse = ipcRenderer.sendSync && ipcRenderer.sendSync('read-local-script-sync');
        if (syncResponse && syncResponse.success && syncResponse.data) {
            localScriptResponseCache = syncResponse;
            return syncResponse;
        }
    } catch (error) {
        console.warn('sync read local script failed:', error);
    }

    const data = readLocalScriptFromDisk();
    if (data) {
        localScriptResponseCache = { success: true, data };
        return localScriptResponseCache;
    }
    return {
        success: false,
        error: asyncResponse && asyncResponse.error ? asyncResponse.error : 'local script not found'
    };
}

function getLocalScriptInjection(data) {
    if (localScriptInjectCache && localScriptInjectCache.data === data) {
        return localScriptInjectCache.code;
    }
    const escapedData = data.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');
    localScriptInjectCache = {
        data,
        code: `

            let script = document.createElement('script');
            script.type = 'text/javascript';
            let src = document.createTextNode(\`${escapedData}\`);
            script.appendChild(src);
            document.body.appendChild(script);
            void 0;
        `
    };
    return localScriptInjectCache.code;
}


// ===== DSH bridge fallback (dom-ready path) =====
function dshGetBridgeCode() {
    return String.raw`(function(){
        var FLAG = '__dshSystemContextBridgeV2';
        try { if (window[FLAG]) return 'already'; window[FLAG] = true; } catch (e) { return 'flag-error'; }
        function log(m) { try { console.info('[dsh-diag] fallback: ' + m); } catch (e) { } }
        var EXPOSE = "try{Laya.Browser.window.SystemContext=this}catch(e){}" +
            "try{var _dsh=document.createElement('i');_dsh.id='dsh-sc-ping';" +
            "document.body.appendChild(_dsh);document.body.removeChild(_dsh)}catch(e){}" +
            "/*dshSystemContextBridge*/";
        function patch(text) {
            try {
                if (typeof text !== 'string' || text.length < 500000 || text.indexOf('GAME_MIN_WIDTH') < 0) return text;
                if (text.indexOf('SystemContextBridge') >= 0) return text;
                var primary = 0;
                var out = text.replace(/updateGameAdaptation\s*\([^)]*\)\s*\{/g, function (all) { primary += 1; return all + EXPOSE; });
                var secondary = 0;
                var cm = text.match(/class\s+([A-Za-z_$][\w$]*)\s*\{\s*static\s+GAME_MIN_WIDTH/);
                if (cm) {
                    out = out.replace(/Laya\.Browser\.window\.GameContext\s*=\s*([A-Za-z_$][\w$]*)/g, function (all) { secondary += 1; return all + ',(function(){try{Laya.Browser.window.SystemContext=' + cm[1] + '}catch(e){}})()/*dshSystemContextBridge2*/'; });
                }
                log('bundle patched primary=' + primary + ' secondary=' + secondary + ' class=' + (cm && cm[1]));
                return out;
            } catch (e) { log('patch error ' + (e && e.message)); return text; }
        }
        function wrap() {
            var orig = window.addScript;
            if (typeof orig !== 'function' || orig.__dshWrapped) return false;
            var w = function (text) { return orig.call(this, patch(text)); };
            w.__dshWrapped = true;
            try { window.addScript = w; } catch (e) { log('assign failed ' + (e && e.message)); return false; }
            log('addScript bridge installed');
            return true;
        }
        if (wrap()) return 'installed';
        var n = 0;
        var t = setInterval(function () { n += 1; if (wrap()) { clearInterval(t); return; } if (n >= 12000) { clearInterval(t); log('bridge timeout'); } }, 5);
        return 'scheduled';
    })()`;
}
// ===== DSH bridge fallback end =====
// ===== DSH diagnostics (temporary, safe to remove) =====
function dshInstallPageErrorHooks(webview) {
    const code = `(function () {
        if (window.__dshDiagHooked) return 'hooked';
        window.__dshDiagHooked = true;
        window.addEventListener('error', function (e) {
            try { console.error('[dsh-diag] pageerror ' + ((e.error && e.error.stack) || e.message) + ' @' + location.href); } catch (_) { }
        });
        window.addEventListener('unhandledrejection', function (e) {
            try { console.error('[dsh-diag] unhandledrejection ' + ((e.reason && (e.reason.stack || e.reason.message)) || String(e.reason)) + ' @' + location.href); } catch (_) { }
        });
        return 'ok';
    })()`;
    webview.executeJavaScript(code).then((r) => console.info('[dsh-diag] error hooks ' + r)).catch((e) => console.info('[dsh-diag] error hooks failed ' + (e && e.message)));
}
function dshProbe(webview, tag) {
    const code = `(function () {
        try {
            var r = {
                href: location.href,
                Laya: typeof Laya,
                JSZipUtils: typeof JSZipUtils,
                CtrUtil: typeof CtrUtil,
                SystemContext: typeof SystemContext,
                SGSMODULE: Object.prototype.toString.call(window.SGSMODULE),
                XC: typeof window.XC,
                bgDiv: !!document.getElementById('bgDiv'),
                createIframe: !!document.getElementById('createIframe'),
                seatUI: !!document.getElementById('seatUI'),
                sgsModuleLen: (Object.prototype.toString.call(window.SGSMODULE) === '[object Array]') ? window.SGSMODULE.length : -1,
                resourceVersion: String(window.resourceVersion),
                mainVersion: String(window.mainVersion),
                GameEventDispatcher: typeof GameEventDispatcher,
                ServerProxy: typeof ServerProxy,
                ElectronBridge: typeof window.electron
            };
            try { r.Ofb = (typeof CtrUtil !== 'undefined' && CtrUtil && CtrUtil.Ctr) ? typeof CtrUtil.Ctr.Ofb_Dec : 'no-CtrUtil.Ctr'; } catch (e2) { r.Ofb = 'err:' + e2.message; }
            return JSON.stringify(r);
        } catch (e) { return 'probe-error ' + e.message; }
    })()`;
    webview.executeJavaScript(code).then((r) => console.info('[dsh-diag] probe ' + tag + ' ' + r)).catch((e) => console.info('[dsh-diag] probe ' + tag + ' failed ' + (e && e.message)));
}
function dshScheduleProbes(webview) {
    [0, 2000, 8000, 20000, 45000, 90000].forEach((delay) => setTimeout(() => {
        try { dshProbe(webview, delay + 'ms'); } catch (_) { }
    }, delay));
}
// ===== DSH diagnostics end =====
async function loadScript(webview) {
    const response = await readLocalScriptCompat();
    console.info('[dsh-diag] loadScript success=' + response.success + ' length=' + (response.data ? response.data.length : 0) + ' url=' + webview.getURL());
    // const videoPath = remote.getGlobal('videoPath'); // 你的视频文件路径

    if (response.success) {
        // const videoFilePath = 'myprotocol:/3.mp4'; // 替换为你实际的3.mp4路径


                try { webview.executeJavaScript(dshGetBridgeCode()).then(function (r) { console.info('[dsh-diag] bridge fallback ' + r); }).catch(function (e) { console.info('[dsh-diag] bridge fallback failed ' + (e && e.message)); }); } catch (e2) { }
        dshInstallPageErrorHooks(webview);
        dshScheduleProbes(webview);
        const result = webview.executeJavaScript(getLocalScriptInjection(response.data));
        if (result && typeof result.catch === 'function') {
            result.catch((error) => console.error('local script injection failed:', error));
        }
    } else {
        console.error(response.error);
        // 本地脚本文件不存在或读取失败，从远程获取
        webview.executeJavaScript(`
            var source = 'https://greasyfork.org/zh-CN/scripts/448004-%E4%B8%89%E5%9B%BD%E6%9D%80%E6%89%93%E5%B0%8F%E6%8A%84/code/inject.js';
            fetch(source).then(resp => resp.text())
            .then(data => {
                let script = document.createElement('script');
                script.type = 'text/javascript';
                let src = document.createTextNode(data);
                script.appendChild(src);
                document.body.appendChild(script);
            }).catch(error => {
                console.error('请求远程脚本失败:', error);
            });
        `);
    }
}

function displayTitlebar(info) {
    if (!info) return;
    const profile = document.getElementById('profile');
    const channel = document.getElementById('channel');
    const max = document.getElementById('max');
    if (profile) profile.title = profile.textContent = info.display;
    if (channel) channel.textContent = info.channel;
    if (max) {
        max.classList.toggle('maximized', info.maximized);
        max.title = info.maximized ? '向下还原' : '最大化';
        max.setAttribute('aria-label', max.title);
    }
}

function initElectronFrame() {
    ipcRenderer.on('xc-titlebar', (_event, info) => displayTitlebar(info));
    invokeCompat('xc-titlebar').then(displayTitlebar);
    const max = document.getElementById('max');
    if (max) max.addEventListener('click', () => ipcRenderer.send('window-max'));

    var min = document.getElementById('min');
    if (min) {
        min.addEventListener('click', () => {
            //发送最小化命令
            ipcRenderer.send('window-min');
        })
    }

    var close = document.getElementById('close');
    if (close) {
        close.addEventListener('click', () => {
            ipcRenderer.send('window-close');
        })
    }
    const feed = document.getElementById('eFeed');
    if (feed) feed.addEventListener('click', () => ipcRenderer.send('e-feed'));
    const office = document.getElementById('eOffice');
    if (office) office.addEventListener('click', () => ipcRenderer.send('e-office'));
    const chagre = document.getElementById('eChagre');
    if (chagre) {
        chagre.addEventListener('click', () => {
            const webview = document.getElementById('wb');
            if (!webview) return;
            webview.executeJavaScript("if(window.OpenPay){ window.OpenPay(); }");
        });
    }
    const clear = document.getElementById('eClear');
    if (clear) clear.addEventListener('click', () => ipcRenderer.send('e-clear'));
    const searchBtn = document.getElementById('eBtn');
    if (searchBtn) {
        searchBtn.addEventListener('click', () => {
            const input = document.getElementById('eInput');
            ipcRenderer.send('e-search', input ? input.value : '三国杀OL');
        });
    }
    const setting = document.getElementById('setting') || document.getElementById('icon') || document.getElementById('WDVerSion') || document.querySelector('#topDiv img');
    if (setting) {
        setting.style.webkitAppRegion = 'no-drag';
        setting.addEventListener('click', () => {
            ipcRenderer.send('show-context-menu');
        });
        setting.addEventListener('contextmenu', (event) => {
            event.preventDefault();
            ipcRenderer.send('show-context-menu');
        });
    }
    // let  menu = document.getElementById('cmenu');
    // if (menu) {
    //     setting.addEventListener('mouseover', () => {
    //         ipcRenderer.send('show-context-menu');
    //     })
    // }

    let webview = document.getElementById('wb');
    // let sidebar = document.getElementById('sidebar');
    // sidebar.addEventListener("dom-ready", function () {
    //     //alert(sidebar.src)
    //
    //     // ipcRenderer.on('onF6', (e, msg) => {
    //         sidebar.openDevTools({ mode: 'detach' })
    //     // })
    //     ipcRenderer.on('console-message-sidebar', (e, msg) => {
    //         console.warn(msg);
    //     });
    // })
    var loginURL = getRemoteGlobalCompat('LoginURL', []);
    var loginForm = Number(getRemoteGlobalCompat('PackageId', 1)) || 1;

    if (getRemoteGlobalCompat('IsTest', false)) {
        if (loginForm == 1 || loginForm == 2) {
            webview.src = getRemoteGlobalCompat('URLOffTest', '');
        } else {
            webview.src = getRemoteGlobalCompat('URLLYTest', '');
        }
    } else {
        let src = Array.isArray(loginURL) ? loginURL[loginForm - 1] : loginURL;
        if (src) {
            src += src.indexOf('?') !== -1 ? '&t=' + Math.floor(Date.now()) : '?t=' + Math.floor(Date.now());
            webview.src = src;
        }
    }
    //webview.src = 'http://10.225.11.80:8080'
    const msgList = {
        channel(packageId) {
            const url = Array.isArray(loginURL) ? loginURL[packageId - 1] : loginURL;
            if (url) webview.loadURL(url)
        },
        executeJS(str) {
            webview.executeJavaScript(str)
        },
        changeSize(wh) {

            let dimensions = wh.split('*');
            let width = dimensions[0];
            let height = dimensions[1];
            webview
              .executeJavaScript(
                `console.warn(wh);if(window.SystemContext){
                    window.SystemContext.GAME_MIN_WIDTH = '${width}'
                    window.SystemContext.GAME_MIN_HEIGHT = '${height}'
                  }`
              )
              .then(() => {
                  ipcRenderer.send('setBounds')
              })
        },
    }

    window.msgList = msgList
    ipcRenderer.on('rendererMsg', (e, msg, param) => {
        if (msgList[msg]) msgList[msg](param)
    })
    let isDeBug = getRemoteGlobalCompat('IsDebug', false);
    webview.setAttribute("IsDebug", isDeBug)
    if (!webview.__sgsolF6Bound) {
        webview.__sgsolF6Bound = true;
        ipcRenderer.on('onF6', (e, msg) => {
            webview.openDevTools({ mode: 'detach' })
        })
    }
    webview.addEventListener("dom-ready", function () {
        loadScript(webview);
        execute(webview);
        reportGuestAccount(webview);
    })
}

// 把登录页里「记住账号密码」存下的账号名报给主进程，作为账号簿里的显示名。
// 读的是游戏页面自己的 localStorage，所以每个 profile 各读各的，不会串号。
let lastReportedAccount = '';
function reportGuestAccount(webview) {
    const code = "(function(){try{" +
        "var keys=['sgsol.rememberedCredentials.v2','managerData','userInfo'];" +
        "for(var i=0;i<keys.length;i++){var raw=window.localStorage.getItem(keys[i]);if(!raw)continue;" +
        "var v=JSON.parse(raw);" +
        "if(Array.isArray(v)&&v.length&&v[0]&&v[0].account)return String(v[0].account);" +
        "if(v&&typeof v==='object'&&!Array.isArray(v)){var names=Object.keys(v);if(names.length)return String(names[0]);}" +
        "}}catch(e){}return '';})()";
    try {
        webview.executeJavaScript(code).then((account) => {
            const text = String(account || '').trim();
            if (!text || text === lastReportedAccount) return;
            lastReportedAccount = text;
            ipcRenderer.send('xc-account-hint', text);
        }).catch(() => { });
    } catch (error) { }
}

ipcRenderer.on('set-video-path', (event, url) => {
    const index = url.indexOf('?');
    if (index !== -1) {
        url = url.substring(0, index);
    }
    // 创建视频元素
    let webview = document.getElementById('wb');
        webview.executeJavaScript(`
        document.getElementById('sgsBgVideo').src = '${url}';
    `)
});

// ipcRenderer.on('set-title', (event, title) => {
//     document.title = title;
//     const WDVerTxt = document.getElementById('WDVerSion');
//     if (WDVerTxt) {
//         WDVerTxt.innerHTML = title;
//
//         WDVerTxt.addEventListener('contextmenu', (e) => {
//             e.preventDefault();
//             WDVerTxt.innerHTML = 'title';
//             //ipcRenderer.send('show-context-menu');
//         }, false);
//     }
// });



// ipcRenderer.on('context-menu-command', (event, command) => {
//     let element = document.getElementById('WDVerSion');
//     element.innerHTML = 'o444';
//
//     if (command === 'option1') {
//         // 执行 Option 1 的操作
//         element.innerHTML = 'o1';
//
//     } else if (command === 'option2') {
//         // 执行 Option 2 的操作
//         element.innerHTML = 'o2';
//     }
// });



function execute(webview) {
    console.log('dom-ready');
    const helperSource = String.raw`
(function () {
  window.WDVerSion = '1.0.0';
  console.info('--wd-- ', window.location);

  function query(selectors, root) {
    const scope = root || document;
    for (const selector of selectors) {
      const node = scope.querySelector(selector);
      if (node) return node;
    }
    return null;
  }

  function setNativeValue(input, value) {
    if (!input) return;
    const prototype = Object.getPrototypeOf(input);
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
    if (descriptor && descriptor.set) descriptor.set.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const LEGACY_STORE_KEY = 'managerData';
  const MODERN_STORE_KEY = 'sgsol.rememberedCredentials.v2';
  const USERINFO_STORE_KEY = 'userInfo';

  function normalizeCredentials(list) {
    const merged = [];
    const add = (account, password, updatedAt) => {
      account = String(account || '').trim();
      password = String(password || '');
      if (!account || !password) return;
      const old = merged.find((item) => item.account === account);
      if (old) {
        old.password = password;
        old.updatedAt = Math.max(old.updatedAt || 0, updatedAt || 0);
      } else {
        merged.push({ account, password, updatedAt: updatedAt || 0 });
      }
    };

    if (Array.isArray(list)) {
      list.forEach((item) => add(item && item.account, item && item.password, item && item.updatedAt));
    } else if (list && typeof list === 'object') {
      Object.keys(list).forEach((account) => add(account, list[account], 0));
    }
    return merged;
  }

  function readJsonStore(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (error) {
      console.warn(key + ' parse failed', error);
      return fallback;
    }
  }

  function getList() {
    return normalizeCredentials([
      ...normalizeCredentials(readJsonStore(LEGACY_STORE_KEY, [])),
      ...normalizeCredentials(readJsonStore(MODERN_STORE_KEY, [])),
      ...normalizeCredentials(readJsonStore(USERINFO_STORE_KEY, {}))
    ]).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  function saveList(list) {
    const normalized = normalizeCredentials(list).slice(0, 30);
    const legacyList = normalized.map(({ account, password }) => ({ account, password }));
    const modernList = normalized.map((item) => ({
      account: item.account,
      password: item.password,
      updatedAt: item.updatedAt || Date.now()
    }));
    const userInfo = {};
    normalized.forEach((item) => { userInfo[item.account] = item.password; });
    window.localStorage.setItem(LEGACY_STORE_KEY, JSON.stringify(legacyList));
    window.localStorage.setItem(MODERN_STORE_KEY, JSON.stringify(modernList));
    window.localStorage.setItem(USERINFO_STORE_KEY, JSON.stringify(userInfo));
  }

  function maskPassword(password) {
    if (!password) return '未保存密码';
    return '••••••••';
  }

  function bindRememberCheckbox() {
    const remember = query(['#SGS_login-remember', 'input[type="checkbox"][name*="remember"]']);
    if (!remember || remember.__sgsolBound) return;
    remember.__sgsolBound = true;
    remember.addEventListener('change', () => {
      if (remember.checked) window.localStorage.setItem('SGS_login-remember_checked', 'true');
      else window.localStorage.removeItem('SGS_login-remember_checked');
    });
    if (window.localStorage.getItem('SGS_login-remember_checked') === 'true') {
      if (!remember.checked) remember.click ? remember.click() : (remember.checked = true);
    } else {
      fetch('https://cas.dobest.cn/cas/logout?url=https%3A%2F%2Fweb.sanguosha.com%2Findex.html', {
        referrer: 'https://web.sanguosha.com/',
        referrerPolicy: 'strict-origin-when-cross-origin',
        method: 'GET',
        mode: 'no-cors',
        credentials: 'include'
      }).catch(() => console.log('logout skipped'));
    }
  }

  function enableLogin(proto, loginButton) {
    if (proto) {
      if (!proto.checked) proto.click ? proto.click() : (proto.checked = true);
      if (proto.parentNode && proto.parentNode.classList) proto.parentNode.classList.add('on');
    }
    if (loginButton) {
      loginButton.removeAttribute('disabled');
      loginButton.classList.remove('SGS_loginbtn-disable');
    }
  }

  function findLoginParts() {
    const account = query(['#SGS_login-account', 'input[name="account"]', 'input[name="username"]', 'input[type="text"]']);
    const password = query(['#SGS_login-password', 'input[type="password"]']);
    const proto = query(['#SGS_userProto', 'input[type="checkbox"][name*="proto"]', 'input[type="checkbox"][id*="Proto"]']);
    const nativeRemember = query(['#SGS_login-remember', 'input[type="checkbox"][name*="remember"]']);
    const loginButton = query(['#SGS_login-btn', 'button[type="submit"]', '.SGS_loginbtn', '.SGS_login-btn']);
    const form = query(['#SGS_login-form']) || (account && account.closest('form')) || (password && password.closest('form')) || document.body;
    return { account, password, proto, nativeRemember, loginButton, form };
  }

  function ensureStyle() {
    if (document.getElementById('sgsol-password-style')) return;
    const style = document.createElement('style');
    style.id = 'sgsol-password-style';
    style.textContent = [
      '#sgsol-credential-panel{position:fixed;z-index:2147483600;box-sizing:border-box;min-width:260px;max-height:248px;overflow:auto;background:rgba(20,16,13,.98);border:1px solid rgba(226,199,137,.72);box-shadow:0 10px 28px rgba(0,0,0,.45);font-family:Arial,"Microsoft YaHei",sans-serif;color:#e9dcc0}',
      '#sgsol-credential-panel.sgsol-hidden{display:none}',
      '.sgsol-credential-header{display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border-bottom:1px solid rgba(226,199,137,.22);font-size:13px;color:#cdbb93}',
      '.sgsol-credential-empty{padding:12px 10px;color:#9f9381;font-size:13px}',
      '.sgsol-credential-row{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center;padding:8px 10px;cursor:pointer;border-bottom:1px solid rgba(255,255,255,.05)}',
      '.sgsol-credential-row:hover,.sgsol-credential-row.sgsol-active{background:rgba(145,96,40,.36)}',
      '.sgsol-account-name{font-size:15px;line-height:20px;color:#f3ead5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.sgsol-account-pass{font-size:12px;line-height:16px;color:#a99d89;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.sgsol-delete{width:22px;height:22px;border:0;background:transparent;color:#b6aa96;font-size:18px;line-height:20px;cursor:pointer}',
      '.sgsol-delete:hover{color:#ffcf8a}',
      '.sgsol-save-line{position:fixed;z-index:2147483599;display:inline-flex;align-items:center;gap:6px;margin-left:0;color:#cfc4b2;font-size:15px;line-height:20px;cursor:pointer;vertical-align:middle;user-select:none;white-space:nowrap}',
      '.sgsol-save-line input{width:14px;height:14px;margin:0;accent-color:#c9984d;cursor:pointer}',
      '.sgsol-save-line:hover{color:#ead8b8}',
      '.sgsol-save-hint{margin-left:6px;color:#9f9381;font-size:12px}'
    ].join('');
    document.head.appendChild(style);
  }

  function mountPasswordManager() {
    bindRememberCheckbox();
    const parts = findLoginParts();
    if (!parts.account || !parts.password || !parts.form) return false;
    if (parts.account.__sgsolPasswordMounted) return true;
    parts.account.__sgsolPasswordMounted = true;

    ensureStyle();
    enableLogin(parts.proto, parts.loginButton);
    parts.account.spellcheck = false;
    parts.account.setAttribute('autocomplete', 'off');
    parts.password.setAttribute('autocomplete', 'off');

    let userlist = getList();
    let activeIndex = -1;
    let userWantsSave = false;
    let accountFilterKeyword = '';

    const panel = document.createElement('div');
    panel.id = 'sgsol-credential-panel';
    panel.className = 'sgsol-hidden';
    document.body.appendChild(panel);

    const saveLine = document.createElement('label');
    saveLine.className = 'sgsol-save-line';
    saveLine.innerHTML = '<input id="sgsol-save-current" type="checkbox"><span>记住账号密码</span><span class="sgsol-save-hint"></span>';
    const saveCheckbox = saveLine.querySelector('input');
    const saveHint = saveLine.querySelector('.sgsol-save-hint');

    const rememberAnchor = parts.nativeRemember && (parts.nativeRemember.closest('label') || parts.nativeRemember.parentElement || parts.nativeRemember);
    document.body.appendChild(saveLine);

    function setSaveHint(text) {
      saveHint.textContent = text || '';
      if (text) window.setTimeout(() => { if (saveHint.textContent === text) saveHint.textContent = ''; }, 1800);
    }

    function refreshRememberState() {
      const account = parts.account.value;
      const found = userlist.find((item) => item.account === account && item.password === parts.password.value);
      if (found) {
        saveCheckbox.checked = true;
        userWantsSave = false;
      } else if (!userWantsSave) {
        saveCheckbox.checked = false;
      }
    }

    function saveCredential() {
      const account = parts.account.value.trim();
      const password = parts.password.value;
      if (!account || !password) return false;
      const item = { account, password, updatedAt: Date.now() };
      const existing = userlist.findIndex((item) => item.account === account);
      if (existing >= 0) userlist[existing] = item;
      else userlist.unshift(item);
      saveList(userlist);
      renderPanel();
      saveCheckbox.checked = true;
      setSaveHint('已保存');
      return true;
    }

    function removeCredential(index) {
      const item = userlist[index];
      userlist.splice(index, 1);
      saveList(userlist);
      if (item && item.account === parts.account.value) {
        saveCheckbox.checked = false;
        userWantsSave = false;
      }
      renderPanel();
    }

    function fill(item) {
      if (!item) return;
      setNativeValue(parts.account, item.account || '');
      setNativeValue(parts.password, item.password || '');
      saveCheckbox.checked = true;
      userWantsSave = false;
      enableLogin(parts.proto, parts.loginButton);
      hidePanel();
    }

    function getFilteredList() {
      const keyword = accountFilterKeyword;
      if (!keyword) return userlist;
      return userlist.filter((item) => String(item.account || '').toLowerCase().includes(keyword));
    }

    let positionFrame = 0;
    function schedulePosition() {
      if (positionFrame) return;
      const raf = window.requestAnimationFrame || ((callback) => window.setTimeout(callback, 16));
      positionFrame = raf(() => {
        positionFrame = 0;
        positionPanel();
      });
    }

    function positionPanel() {
      const rect = parts.account.getBoundingClientRect();
      panel.style.left = Math.round(rect.left) + 'px';
      panel.style.top = Math.round(rect.bottom + 4) + 'px';
      panel.style.width = Math.round(rect.width) + 'px';
      positionSaveLine();
    }

    function positionSaveLine() {
      const lineWidth = saveLine.offsetWidth || 120;
      const lineHeight = saveLine.offsetHeight || 20;
      const gap = 18;
      let left;
      let top;

      if (parts.nativeRemember) {
        const nativeRect = parts.nativeRemember.getBoundingClientRect();
        const anchorRect = rememberAnchor ? rememberAnchor.getBoundingClientRect() : nativeRect;
        const accountRect = parts.account.getBoundingClientRect();
        const anchorLooksTooWide = anchorRect.width > Math.max(220, accountRect.width * 0.7);
        const anchorRight = anchorLooksTooWide ? nativeRect.right + 96 : anchorRect.right;
        left = anchorRight + gap;
        top = anchorRect.top + Math.max(0, (anchorRect.height - lineHeight) / 2);
      } else {
        const passRect = parts.password.getBoundingClientRect();
        left = passRect.left;
        top = passRect.bottom + 10;
      }

      left = Math.max(8, Math.min(left, window.innerWidth - lineWidth - 8));
      top = Math.max(8, Math.min(top, window.innerHeight - lineHeight - 8));
      saveLine.style.left = Math.round(left) + 'px';
      saveLine.style.top = Math.round(top) + 'px';
    }

    function renderPanel() {
      const list = getFilteredList();
      panel.innerHTML = '';
      const header = document.createElement('div');
      header.className = 'sgsol-credential-header';
      header.innerHTML = '<span>已保存账号</span><span>' + list.length + '</span>';
      panel.appendChild(header);
      if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'sgsol-credential-empty';
        empty.textContent = '暂无匹配账号';
        panel.appendChild(empty);
        return;
      }
      list.forEach((item, filteredIndex) => {
        const realIndex = userlist.indexOf(item);
        const row = document.createElement('div');
        row.className = 'sgsol-credential-row' + (filteredIndex === activeIndex ? ' sgsol-active' : '');
        row.dataset.index = String(realIndex);
        row.innerHTML = '<div><div class="sgsol-account-name"></div><div class="sgsol-account-pass"></div></div><button class="sgsol-delete" title="删除" type="button">×</button>';
        row.querySelector('.sgsol-account-name').textContent = item.account || '';
        row.querySelector('.sgsol-account-pass').textContent = maskPassword(item.password);
        panel.appendChild(row);
      });
    }

    function showPanel(filterByInput = false) {
      userlist = getList();
      accountFilterKeyword = filterByInput ? parts.account.value.trim().toLowerCase() : '';
      activeIndex = -1;
      positionPanel();
      renderPanel();
      panel.classList.remove('sgsol-hidden');
    }

    function hidePanel() {
      panel.classList.add('sgsol-hidden');
      activeIndex = -1;
    }

    function selectActive() {
      const rows = Array.from(panel.querySelectorAll('.sgsol-credential-row'));
      if (activeIndex < 0 || activeIndex >= rows.length) return false;
      fill(userlist[Number(rows[activeIndex].dataset.index)]);
      return true;
    }

    function setActiveIndex(nextIndex) {
      const rows = Array.from(panel.querySelectorAll('.sgsol-credential-row'));
      if (!rows.length) return;
      if (activeIndex >= 0 && rows[activeIndex]) rows[activeIndex].classList.remove('sgsol-active');
      activeIndex = Math.max(0, Math.min(rows.length - 1, nextIndex));
      if (rows[activeIndex]) rows[activeIndex].classList.add('sgsol-active');
    }

    panel.addEventListener('mousedown', (event) => event.preventDefault());
    panel.addEventListener('click', (event) => {
      const deleteButton = event.target.closest('.sgsol-delete');
      const row = event.target.closest('.sgsol-credential-row');
      if (!row) return;
      const index = Number(row.dataset.index);
      if (deleteButton) {
        removeCredential(index);
        event.stopPropagation();
        return;
      }
      fill(userlist[index]);
    });

    parts.account.addEventListener('focus', () => showPanel(false));
    parts.account.addEventListener('click', () => showPanel(false));
    parts.account.addEventListener('input', () => {
      refreshRememberState();
      showPanel(true);
    });
    parts.account.addEventListener('keydown', (event) => {
      const rows = Array.from(panel.querySelectorAll('.sgsol-credential-row'));
      if (panel.classList.contains('sgsol-hidden') || !rows.length) return;
      if (event.key === 'ArrowDown') {
        setActiveIndex(activeIndex + 1);
        event.preventDefault();
      } else if (event.key === 'ArrowUp') {
        setActiveIndex(activeIndex - 1);
        event.preventDefault();
      } else if (event.key === 'Enter' && selectActive()) {
        event.preventDefault();
      } else if (event.key === 'Escape') {
        hidePanel();
      }
    });

    parts.password.addEventListener('input', refreshRememberState);
    parts.password.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && saveCheckbox.checked) saveCredential();
    });

    saveCheckbox.addEventListener('change', () => {
      userWantsSave = saveCheckbox.checked;
      if (saveCheckbox.checked) setSaveHint('登录时保存');
    });

    if (parts.loginButton) {
      parts.loginButton.addEventListener('click', () => {
        if (saveCheckbox.checked) saveCredential();
      }, true);
    }

    document.addEventListener('mousedown', (event) => {
      if (event.target === parts.account || panel.contains(event.target)) return;
      hidePanel();
    });
    window.addEventListener('resize', schedulePosition);
    window.addEventListener('scroll', schedulePosition, true);

    refreshRememberState();
    positionPanel();
    console.log('网页式密码管理已加载');
    return true;
  }

  if (window.__sgsolPasswordManagerTimer) clearInterval(window.__sgsolPasswordManagerTimer);
  let tries = 0;
  window.__sgsolPasswordManagerTimer = setInterval(() => {
    tries += 1;
    if (mountPasswordManager() || tries > 80) clearInterval(window.__sgsolPasswordManagerTimer);
  }, 250);
  mountPasswordManager();
})();
`;
    webview.executeJavaScript(helperSource).catch((error) => {
        console.error('password manager injection failed:', error);
    });
}
