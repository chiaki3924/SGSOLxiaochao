const { ipcRenderer, contextBridge } = require('electron');

// ============================================================================
// DSH 兼容桥（临时补丁）
// 游戏 2026-11-17 更新（mainVersion 2026111702）后不再把 SystemContext 暴露到 window，
// 导致「新小抄」初始化一直等这个全局、120 秒超时后整体失效（界面完全不出现）。
//
// 做法：在游戏主包 sgsGame_a.sgs 执行前改写它的文本，在 SystemContext 类的
// updateGameAdaptation() 静态方法体开头注入一句：
//     try { Laya.Browser.window.SystemContext = this } catch (e) {}
// （静态方法里 this 就是该类，不依赖压缩后的类名；该方法是游戏初始化适配时必被调用），
// 并追加/移除一个占位 DOM 节点，触发小抄用于等待的 MutationObserver 重新检查。
//
// 移除本段代码即可恢复原状。
// ============================================================================
(function installDshGameBundleBridge() {
    var BRIDGE_FLAG = '__dshSystemContextBridgeV2';
    try {
        if (window[BRIDGE_FLAG]) return;
        window[BRIDGE_FLAG] = true;
    } catch (error) {
        return;
    }

    function log(message) {
        try { console.info('[dsh-diag] ' + message); } catch (error) { }
    }

    var EXPOSE_SNIPPET = "try{Laya.Browser.window.SystemContext=this}catch(e){}" +
        "try{var _dsh=document.createElement('i');_dsh.id='dsh-sc-ping';" +
        "document.body.appendChild(_dsh);document.body.removeChild(_dsh)}catch(e){}" +
        "/*dshSystemContextBridge*/";

    function patchGameBundle(text) {
        try {
            if (typeof text !== 'string' || text.length < 500000) return text;
            if (text.indexOf('GAME_MIN_WIDTH') < 0) return text;
            if (text.indexOf('SystemContextBridge') >= 0) return text;

            var primary = 0;
            var patched = text.replace(/updateGameAdaptation\s*\([^)]*\)\s*\{/g, function (all) {
                primary += 1;
                return all + EXPOSE_SNIPPET;
            });

            var secondary = 0;
            var className = (text.match(/class\s+([A-Za-z_$][\w$]*)\s*\{\s*static\s+GAME_MIN_WIDTH/) || [])[1];
            if (className) {
                patched = patched.replace(/Laya\.Browser\.window\.GameContext\s*=\s*([A-Za-z_$][\w$]*)/g, function (all) {
                    secondary += 1;
                    return all + ',(function(){try{Laya.Browser.window.SystemContext=' + className + '}catch(e){}})()/*dshSystemContextBridge2*/';
                });
            }

            log('game bundle patched primary=' + primary + ' secondary=' + secondary + ' class=' + className + ' length=' + patched.length);
            return patched;
        } catch (error) {
            log('game bundle patch failed: ' + (error && error.message));
            return text;
        }
    }

    function wrapAddScript() {
        var original = window.addScript;
        if (typeof original !== 'function' || original.__dshWrapped) return false;
        var wrapped = function (text) {
            return original.call(this, patchGameBundle(text));
        };
        wrapped.__dshWrapped = true;
        try {
            window.addScript = wrapped;
        } catch (error) {
            log('addScript assign failed: ' + (error && error.message));
            return false;
        }
        log('addScript bridge installed');
        return true;
    }

    if (wrapAddScript()) return;
    var tries = 0;
    var timer = setInterval(function () {
        tries += 1;
        if (wrapAddScript()) {
            clearInterval(timer);
            return;
        }
        if (tries >= 12000) {
            clearInterval(timer);
            log('addScript bridge timeout');
        }
    }, 5);
})();

async function GetSteamId(){
    const steamId =  await ipcRenderer.invoke('get-steam-id');
    console.log('你的 Steam ID 是:', steamId);
    return steamId;
}

var isSteam = false;

const api = {
    WDVerSion: "1.0.0",
    isSteam: isSteam,
    GetSteamId: GetSteamId,
    hasOpenHandler: () => {
        return ipcRenderer.invoke('has-open-handler').catch(() => false);
    },
    openWindow: (url) => {
        return ipcRenderer.invoke('open-window', url).catch(() => false);
    },
    invoke: (channel, data) => {
        return ipcRenderer.invoke(channel, data);
    },
    onMessageFromMain: (channel ,callback) => {
        ipcRenderer.on(channel,(event, ...args) => {
            callback(event, ...args);
        });
    },
};

function exposeApi() {
    if (process.contextIsolated && contextBridge) {
        contextBridge.exposeInMainWorld('WEIDUAN', true);
        contextBridge.exposeInMainWorld('electron', api);
        return;
    }
    window.WEIDUAN = true;
    window.electron = api;
}

exposeApi();
