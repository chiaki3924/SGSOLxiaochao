// Modules to control application life and create native browser window
const { app, BrowserWindow, ipcMain, shell, dialog, globalShortcut, Menu, systemPreferences } = require('electron')
const { crashReporter, session  } = require('electron')
let autoUpdater = null;
let autoUpdaterLoadError = null;
let updateHandleInitialized = false;

const fs = require('fs');
const https = require('https');
const http = require('http');
const path = require('path')
const { pathToFileURL } = require('url')
const os = require('os')
const { spawn } = require('child_process')


const steamAppID = 4209770;
let mainWindow;

// ===== 多开支持（XC_PROFILE_DIR）=====
// 这版 Electron 的 Node 参数解析器会拒绝任何未知开关（--user-data-dir 直接报 bad option），
// 所以改用环境变量指定 userData：每个实例一份 cookie / IndexedDB / 缓存，登录状态互不影响。
// 不设该变量时行为与原版完全一致。
const xcPrimaryUserData = app.getPath('userData');
const xcProfileDir = String(process.env.XC_PROFILE_DIR || '').trim();
if (xcProfileDir) {
    try {
        const resolved = path.resolve(xcProfileDir);
        fs.mkdirSync(resolved, { recursive: true });
        app.setPath('userData', resolved);
        console.log('[multiopen] userData -> ' + resolved);
    } catch (error) {
        console.error('[multiopen] 设置 userData 失败：' + (error && error.message));
    }
}

// 窗口标题后缀，多开时用来在 Alt+Tab / 任务栏里区分是哪个号。
const xcProfileLabel = String(process.env.XC_PROFILE_LABEL || '').trim();

// 副窗口静音：只静音游戏 webview，不影响壳页面自己的提示音。
if (String(process.env.XC_PROFILE_MUTE || '') === '1') {
    app.on('web-contents-created', (_event, contents) => {
        try {
            if (contents.getType() === 'webview') contents.setAudioMuted(true);
        } catch (_error) { }
    });
}

// Codex migration state from app_old.
// asar 发行时应用目录只读：配置/日志写到 userData；普通目录运行保持原行为。
const isAsarApp = (() => {
    try {
        return /[\\/]app\.asar(?:$|[\\/])/.test(String(app.getAppPath() || '') + path.sep);
    } catch (error) {
        return false;
    }
})();
let dataRoot = __dirname;
if (isAsarApp) {
    try {
        dataRoot = app.getPath('userData');
    } catch (error) {
        dataRoot = __dirname;
    }
}
const configPath = path.join(dataRoot, 'config.json');
const scriptPath = path.join(__dirname, 'bilibili.js');
const logFilePath = path.join(dataRoot, 'app-log.txt');
const config = createJsonConfig(configPath);
global.config = config;
global.scriptPath = scriptPath;
global.configPath = configPath;
const localScriptCache = {
    mtimeMs: -1,
    size: -1,
    data: ''
};
// ===== DSH diagnostics (temporary, safe to remove) =====
let dshDiagLogPath = '';
function dshDiag(...parts) {
    try {
        if (!dshDiagLogPath) dshDiagLogPath = path.join(app.getPath('userData'), 'dsh-diag.log');
        const text = parts.map((part) => {
            if (typeof part === 'string') return part;
            try { return JSON.stringify(part); } catch (_) { return String(part); }
        }).join(' ');
        fs.appendFileSync(dshDiagLogPath, '[' + new Date().toISOString() + '] ' + text + '\n', 'utf8');
    } catch (_) { }
}
dshDiag('--- main boot ---', { appPath: app.getAppPath(), resourcesPath: process.resourcesPath, electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node });
app.on('web-contents-created', (event, wc) => {
    try {
        dshDiag('web-contents-created', { type: wc.getType(), id: wc.id });
        wc.on('console-message', (e, level, message, line, sourceId) => dshDiag('console', { level, message, line, sourceId }));
        wc.on('dom-ready', () => dshDiag('dom-ready', { url: wc.getURL() }));
        wc.on('did-finish-load', () => dshDiag('did-finish-load', { url: wc.getURL() }));
        wc.on('did-navigate', (e, url) => dshDiag('did-navigate', { url }));
        wc.on('did-fail-load', (e, code, desc, url) => dshDiag('did-fail-load', { code, desc, url }));
        wc.on('preload-error', (e, preloadPath, error) => dshDiag('preload-error', { preloadPath, error: String(error) }));
        wc.on('render-process-gone', (e, details) => dshDiag('render-process-gone', details));
    } catch (error) {
        dshDiag('hook error', String(error && error.message));
    }
});
// ===== DSH diagnostics end =====
let interceptor = null;
try {
    interceptor = require('./interceptor');
} catch (error) {
    console.error('interceptor load failed:', error);
}
const isWin7 = os.release().startsWith('6.1');
// win7 下关闭硬件加速
if (isWin7) {
    //app.disableHardwareAcceleration();    // 关闭硬件加速
    //app.getGPUFeatureStatus()
    //app.commandLine.appendSwitch('disable-gpu')
}

//app.commandLine.appendSwitch("--disable-http-cache");
app.commandLine.appendSwitch("--no-sandbox");
app.commandLine.appendSwitch("--enable-webgl");
app.commandLine.appendSwitch('ignore-gpu-blacklist');

var package = require("./package.json");
global.Version = package.version;
global.IsTest = package.IsTest;
global.PackageId = package.packageId;
global.URLOffTest = package.URLOffTest;
global.URLLYTest = package.URLLYTest;
global.platform = package.platform;

global.AutoUpdaterURL = package.AutoUpdaterURL;
global.JumpURL = package.JumpURL;
global.FeedURL = package.FeedURL;
global.LoginURL = package.LoginURL;
global.IsDebug = package.IsDebug;
global.ChannelId = package.ChannelId;

let steamworks = null;
if (global.platform == 1) {
    try {
        steamworks = require('steamworks.js');
        let relaunch = steamworks.restartAppIfNecessary(steamAppID);
        if (relaunch) {
            app.quit();
        } else {
            client = steamworks.init(steamAppID);
            if (client) {
                console.log('Steam init success');
            } else {
                console.error('Steam init failed');
                app.quit();
            }
        }
    } catch (error) {
        console.error('Steamworks init failed:', error);
        app.quit();
    }
}

if (process.platform == 'darwin') {
    console.log('mac');
    app.dock.hide();
}

if (process.platform == 'win32') {
    console.log('win');
    if (global.platform == 1) {
        //const greenworks = require('./greenworks/greenworks');
    }
}

function loadWindow() {
    if (global.platform == 0) {
        createWindow();
    } else if (global.platform == 1) {
        createWindow();
        setupPaymentCallback();
    }
}


async function createWindow() {
    await initConfig();
    global.PackageId = config.get('packageId', package.packageId);
    try {
        if (!registerSelfAccount()) { app.quit(); return; }
        watchFocusRequests();
    } catch (error) {
        console.error('account book init failed:', error);
    }

    // Create the browser window.
    console.log("createWindow");
    mainWindow = new BrowserWindow({
        width: config.get('width', 1400),
        height: config.get('height', 820),
        frame: false,
        resizable: true,
        titleBarStyle: 'customButtonOnHover',
        webPreferences: {
            webviewTag: true,
            nodeIntegration: true,
            webSecurity: false,
            contextIsolation: false,  //12之后需要设置
            enableRemoteModule: true,
            nativeWindowOpen: true, //是否使用原生的window.open()
            plugins: true, //是否支持插件
            sandbox: true, //沙盒选项,这个很重要
            imageAnimationPolicy: 'always',
            allowRunningInsecureContent: true,
            allowDisplayingInsecureContent: true,
            preload: path.join(app.getAppPath(), './script/electron_frame.js')
            //allowRunningInsecureContent: true,
            // allowDisplayingInsecureContent :true
        }
    })
    if (interceptor) {
        try {
            await interceptor(mainWindow);
        } catch (error) {
            console.error('interceptor init failed:', error);
        }
    }
    mainWindow.on('page-title-updated', event => event.preventDefault());
    mainWindow.webContents.on('did-finish-load', refreshTitlebar);
    mainWindow.on('focus', refreshTitlebar);
    mainWindow.on('maximize', refreshTitlebar);
    mainWindow.on('unmaximize', refreshTitlebar);
    const xcWindowOffset = Number(process.env.XC_WINDOW_OFFSET || 0);
    if (xcWindowOffset) {
        try {
            const [wx, wy] = mainWindow.getPosition();
            mainWindow.setPosition(wx + xcWindowOffset, wy + xcWindowOffset);
        } catch (error) { }
    }
    mainWindow.loadFile('./index_wd.html');
    if (config.get('firstTime', true) === true || config.get('firstTimeAnnouncementSeen', false) !== true) {
        firstTimeAnnouncement(mainWindow);
    }
    scheduleScriptUpdate();
    //mainWindow.loadURL('https://web.sanguosha.com/test_h5.html');

    mainWindow.setMenu(null);
    // let devtools = new BrowserWindow();
    // mainWindow.webContents.setDevToolsWebContents(devtools.webContents)
    // mainWindow.webContents.openDevTools({ mode: 'detach' })

    // Emitted when the window is closed.
    mainWindow.on('closed', function () {
        // Dereference the window object, usually you would store windows
        // in an array if your app supports multi windows, this is the time
        // when you should delete the corresponding element.
        console.log("closed1")
        mainWindow = null
    })

    mainWindow.webContents.on('crashed', function () {
        console.log("crashed");
        //crashReporter.addExtraParameter("whlie", "main");
    })

    mainWindow.webContents.on('resize', function () {
        console.log("win resize");

        mainWindow.webContents.send('resize', 1);
        //crashReporter.addExtraParameter("whlie", "main");
    })

    mainWindow.on('enter-full-screen', function () {
        console.log("enter");
        mainWindow.webContents.send('enter-full-screen', 1);
    });

    mainWindow.on('leave-full-screen', function () {
        console.log("leave");
        mainWindow.webContents.send('enter-full-screen', 0);
    });


    const ret = globalShortcut.register('F11', () => {
        if (mainWindow.isFullScreen()) {
            mainWindow.setFullScreen(false);
        } else {
            mainWindow.setFullScreen(true);
        }
    })

    globalShortcut.register('F6', () => {
        let devtools = new BrowserWindow();
        mainWindow.webContents.setDevToolsWebContents(devtools.webContents)
        mainWindow.webContents.openDevTools({ mode: 'detach' })

        mainWindow.webContents.send('onF6', 1);
    })
    if (global.platform == 0) {
        updateHandle();
    }
}

function initEvent() {
    //require('./script/ipc_main');
    //require('./script/electron_frame.js');
    ipcMain.handle('get-steam-id', (event) => {
        const steamId = client.localplayer.getSteamId();
        console.log(`steamid "${steamId.steamId64}" `);
        return steamId.steamId64; // 返回 64 位 Steam ID
    });

    // 示例：处理解锁成就的请求
    ipcMain.handle('activate-achievement', (event, achievementName) => {
        if (client.achievement.activate(achievementName)) {
            console.log(`成就 "${achievementName}" 已解锁！`);
            return true;
        }
        return false;
    });

    ipcMain.handle('get-user-language', (event) => {
        const lan = client.apps.currentGameLanguage();
        let sxLan = 'en';
        switch (lan) {
            case "schinese":
                sxLan = "zh-CN"
                break;
            case "tchinese":
                sxLan = "zh-TW"
                break;
            case "japanese":
                sxLan = "ja"
                break;
            default:
                sxLan = "en"
                break;
        }
        return sxLan;
    });

    ipcMain.handle('get-package', () => getPackageSnapshot());
}
initEvent();

// Codex migration IPC shims used by the app_old preload script.
ipcMain.on('get-global-sync', (event, name) => {
    event.returnValue = getRuntimeGlobal(name);
});

ipcMain.on('get-app-path-sync', (event, name) => {
    try {
        event.returnValue = app.getPath(name);
    } catch (error) {
        event.returnValue = '';
    }
});

ipcMain.handle('read-local-script', async () => readLocalScriptCached());

ipcMain.on('read-local-script-sync', (event) => {
    event.returnValue = readLocalScriptCached();
});

ipcMain.on('show-context-menu', (event) => {
    createContextMenu().popup(BrowserWindow.fromWebContents(event.sender));
});

ipcMain.handle('has-open-handler', () => true);

ipcMain.handle('open-window', (event, url) => {
    return openXcWindow(url);
});

ipcMain.on('setBounds', () => {
    if (!mainWindow) return;
    mainWindow.setBounds({
        width: config.get('width', 1400),
        height: config.get('height', 820)
    });
});

ipcMain.handle('get-userlist', () => config.get('userlist', []));
ipcMain.handle('save-userlist', (event, userlist) => {
    config.set('userlist', Array.isArray(userlist) ? userlist : []);
});

//initCrash();

function initCrash() {
    console.log("crashReporter.start");
    console.log(app.getPath('crashDumps'))
    crashReporter.start({
        productName: 'Lyf',
        companyName: 'Yoka',
        submitURL: 'http://127.0.0.1:1127/post',
        uploadToServer: false,
        compress: false
    })
    global.globle_name = "1";
    //crashReporter.addExtraParameter("whlie","global");
    crashReporter.addExtraParameter("whlie", global.globle_name);
}

function setupPaymentCallback() {
    // 注册微交易授权响应回调
    console.log('Steam init setupPaymentCallback');
    const microTxnHandler = client.callback.register(
        client.callback.SteamCallback.MicroTxnAuthorizationResponse,
        (response) => {
            console.log(`MicroTxn Response - OrderID: ${response.orderId}, Authorized: ${response.authorized}`);

            if (response.authorized) {
                // 支付成功！通知渲染进程或直接通知游戏服务器
                mainWindow.webContents.send('payment-authorized', { orderId: response.orderId });
            } else {
                // 支付失败或取消
                mainWindow.webContents.send('payment-failed');
            }
        }
    );
}

ipcMain.on('main-render', (event) => {
    mainWindow.webContents.send('list', 'Main进程主动发送的消息');
})

ipcMain.on('PERMISSION_REQUEST', async (event, arg) => {

    console.log('#######:' + JSON.stringify(arg));

    const type = arg.type;

    const res = await systemPreferences.getMediaAccessStatus(type);

    event.returnValue = res;
    console.log('#######111:' + JSON.stringify(res));
});

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
dshDiag('app ready hook registered');
app.on('ready', loadWindow)

// Quit when all windows are closed.
app.on('window-all-closed', function () {
    // On macOS it is common for applications and their menu bar
    // to stay active until the user quits explicitly with Cmd + Q
    if (process.platform !== 'darwin') app.quit()
    console.log("quit");
})

app.on('resize', function () {
    console.log("win resize");

    mainWindow.webContents.send('resize', 1);
})

app.on('activate', function () {
    console.log("activate")
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (mainWindow === null) loadWindow()
})

app.on('web-contents-created', (e, webContents) => {
    webContents.on('new-window', (event, url) => {
        event.preventDefault();
        shell.openExternal(url);
    });
});

async function openXcWindow(url) {
    const value = String(url || '');
    if (!value.startsWith('data:text/html')) return false;

    try {
        const commaIndex = value.indexOf(',');
        const html = commaIndex >= 0 ? decodeURIComponent(value.slice(commaIndex + 1)) : '';
        if (!html) return false;

        const base = path.resolve(app.getPath('userData'));
        const atlas = html.startsWith('<!doctype html><!--xc-shanhe-atlas-->');
        const filePath = path.join(base, atlas ? 'shanhe-atlas.html' : 'external-open.html');
        if (atlas) {
            // 图鉴有数 MB。写完整再替换，避免浏览器刷新看到半份配置。
            const temp = path.join(base, 'shanhe-atlas-' + process.pid + '-' + require('crypto').randomBytes(8).toString('hex') + '.tmp');
            if (path.dirname(temp) !== base || path.dirname(filePath) !== base || path.basename(filePath) !== 'shanhe-atlas.html') return false;
            await fs.promises.writeFile(temp, html, { encoding: 'utf8', flag: 'wx' });
            await fs.promises.rename(temp, filePath);
        } else {
            await fs.promises.writeFile(filePath, html, 'utf8');
        }
        await shell.openExternal(pathToFileURL(filePath).toString());
        return true;
    } catch (error) {
        console.error('open xc window failed:', error);
        return false;
    }
}

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.

function loadAutoUpdaterCompat() {
    if (autoUpdater) return autoUpdater;
    if (autoUpdaterLoadError) return null;

    const nodeMajor = Number(String(process.versions && process.versions.node || '0').split('.')[0]);
    if (nodeMajor && nodeMajor < 14) {
        autoUpdaterLoadError = new Error('electron-updater requires fs/promises, current Node is ' + process.versions.node);
        console.warn('electron-updater disabled for this runtime:', autoUpdaterLoadError.message);
        return null;
    }

    try {
        require('fs/promises');
        autoUpdater = require("electron-updater").autoUpdater;
        return autoUpdater;
    } catch (error) {
        autoUpdaterLoadError = error;
        console.warn('electron-updater disabled for this runtime:', error.message);
        return null;
    }
}

// 检测更新，在你想要检查更新的时候执行，renderer事件触发后的操作自行编写
function updateHandle() {
    if (updateHandleInitialized) return;
    updateHandleInitialized = true;
    // asar 发行版禁用自动更新：否则官方更新会把本包（含修复版小抄）覆盖回官方 asar。
    if (isAsarApp) {
        ipcMain.on("checkForUpdate", () => {
            console.log('asar release: auto update disabled');
        });
        return;
    }

    const updater = loadAutoUpdaterCompat();
    if (!updater) {
        ipcMain.on("checkForUpdate", () => {
            const reason = autoUpdaterLoadError ? autoUpdaterLoadError.message : 'unknown reason';
            console.log('autoUpdater unavailable, skip update check:', reason);
        });
        mainWindow.once('focus', () => mainWindow.flashFrame(false));
        return;
    }

    let message = {
        error: '检查更新出错',
        checking: '正在检查更新……',
        updateAva: '检测到新版本，正在下载……',
        updateNotAva: '现在使用的就是最新版本，不用更新',
    };

    let uploadUrl = global.AutoUpdaterURL[global.PackageId - 1];

    updater.setFeedURL(uploadUrl);
    updater.on('error', function (error) {
        sendUpdateMessage(message.error)
    });
    updater.on('checking-for-update', function () {
        sendUpdateMessage(message.checking)
    });
    updater.on('update-available', function (info) {
        //sendUpdateMessage(message.updateAva)
    });
    updater.on('update-not-available', function (info) {
        sendUpdateMessage(message.updateNotAva)
    });

    // 更新下载进度事件
    updater.on('download-progress', function (progressObj) {
        mainWindow.webContents.send('downloadProgress', progressObj)
    })
    updater.on('update-downloaded', function (event, releaseNotes, releaseName, releaseDate, updateUrl, quitAndUpdate) {
        updater.quitAndInstall();
        // ipcMain.on('isUpdateNow', (e, arg) => {
        //     console.log(arguments);
        //     console.log("开始更新");
        //     //some code here to handle event
        //     autoUpdater.quitAndInstall();
        // });
        //mainWindow.webContents.send('isUpdateNow')
    })
    ipcMain.on("checkForUpdate", () => {
        //执行自动更新检查
        updater.checkForUpdates();
        // mainWindow.webContents.send('downloadProgress', { "bytesPerSecoend": 111, "delta": 11, "percent": 2, "total": 30, "transferred": 32 })
    })

    mainWindow.once('focus', () => mainWindow.flashFrame(false))
}

// 通过main进程发送事件给renderer进程，提示更新信息
function sendUpdateMessage(text) {
    mainWindow.webContents.send('message', text)
}

//接收最小化命令
ipcMain.on('window-min', function () {
    mainWindow.minimize();
})
//接收最大化命令
ipcMain.on('window-max', function () {
    if (mainWindow.isMaximized()) {
        mainWindow.restore();
    } else {
        mainWindow.maximize();
    }
})
//接收关闭命令
ipcMain.on('window-close', function () {
    dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: '提示',
        message: '是否确定退出游戏',
        buttons: ['ok', 'cancel']
    }).then((index) => {
        if (index.response == 0) {
            mainWindow.close();
        }
    })
})

ipcMain.on('e-feed', (event) => {
    console.log("e-feed");
    let url = global.FeedURL[global.PackageId - 1];
    shell.openExternal(url);
    // process.crash();
})

ipcMain.on('e-clear', (event) => {
    console.log("e-clear");
    session.defaultSession.clearCache();
    // process.crash();
})

ipcMain.on('e-office', (event) => {
    let url = global.JumpURL[global.PackageId - 1];
    shell.openExternal(url);
})

ipcMain.on('e-search', (event, msg) => {
    console.log("e-search" + msg);
    shell.openExternal("https://www.baidu.com/s?wd=" + msg);
})

ipcMain.handle('pc_2_flashWindow', (event, str) => {
    console.log('pc_2_flashWindow', str);
    mainWindow.flashFrame(true)
});


// Codex migration helpers from app_old, adapted for the newer official app.
// 共享配置和账号簿使用同一套同步事务。临界区只做本地短操作，绝不跨越对话框或 await。
// 每个锁目录中只有一个带随机后缀的持有者标记，崩溃恢复时只清理已确认退出的持有者。
function withJsonLock(file, action) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const dir = file + '.lock';
    const owner = path.join(dir, process.pid + '-' + require('crypto').randomBytes(8).toString('hex'));
    const sleep = new Int32Array(new SharedArrayBuffer(4));
    const deadline = Date.now() + 1200;
    for (;;) {
        try {
            fs.mkdirSync(dir);
            try { fs.writeFileSync(owner, '', { flag: 'wx' }); }
            catch (err) { try { fs.rmdirSync(dir); } catch (_) { } throw err; }
            break;
        } catch (err) {
            if (err.code !== 'EEXIST') throw err;
            if (Date.now() > deadline) throw new Error('其他窗口正在保存，请稍后重试');
            try {
                const names = fs.readdirSync(dir);
                const match = names.length === 1 && /^(\d+)-[a-f0-9]{16}$/.exec(names[0]);
                if (match && !isProcessAlive(Number(match[1]))) {
                    fs.unlinkSync(path.join(dir, names[0]));
                    fs.rmdirSync(dir);
                } else if (!names.length && Date.now() - fs.statSync(dir).mtimeMs > 30000) {
                    fs.rmdirSync(dir);
                }
            } catch (_) { /* 另一实例正在获取或释放锁 */ }
            Atomics.wait(sleep, 0, 0, 8);
        }
    }
    try { return action(); }
    finally {
        try { fs.unlinkSync(owner); fs.rmdirSync(dir); }
        catch (err) { console.error('release lock failed:', err); }
    }
}

function isProcessAlive(pid) {
    if (!Number.isSafeInteger(pid) || pid < 1) return false;
    try { process.kill(pid, 0); return true; }
    catch (err) { return err.code !== 'ESRCH'; } // 无权限查询时宁可保留，不冒险清理。
}

function readSharedJson(file, fallback) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (error) {
        if (error.code === 'ENOENT') return fallback;
        throw error;
    }
    const value = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('本地配置格式异常');
    return value;
}

function writeSharedJson(file, value) {
    const temp = file + '.' + process.pid + '.' + require('crypto').randomBytes(8).toString('hex') + '.tmp';
    try {
        fs.writeFileSync(temp, JSON.stringify(value, null, 2), { flag: 'wx', encoding: 'utf8' });
        fs.renameSync(temp, file);
    } catch (error) {
        if (error.code !== 'EEXIST') { try { fs.unlinkSync(temp); } catch (_) { } }
        throw error;
    }
}

function createJsonConfig(filePath) {
    function readStore() {
        try { return readSharedJson(filePath, {}); }
        catch (error) { console.error('config read failed:', error); return {}; }
    }
    function update(values, defaultsOnly) {
        withJsonLock(filePath, () => {
            const store = readSharedJson(filePath, {});
            let changed = false;
            Object.keys(values).forEach((key) => {
                if (!defaultsOnly || !Object.prototype.hasOwnProperty.call(store, key)) {
                    store[key] = values[key];
                    changed = true;
                }
            });
            if (changed) writeSharedJson(filePath, store);
        });
    }
    return {
        get(key, fallback) {
            const store = readStore();
            return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : fallback;
        },
        set(key, value) { update({ [key]: value }); },
        setMany(values) { update(values); },
        has(key) { return Object.prototype.hasOwnProperty.call(readStore(), key); },
        ensureDefaults(defaults) {
            try { update(defaults, true); }
            catch (error) { console.error('config defaults not saved:', error); }
        }
    };
}

function saveWindowSettings(window, values) {
    try { config.setMany(values); return true; }
    catch (error) {
        console.error('save settings failed:', error);
        dialog.showMessageBox(window, { type: 'error', message: '设置未保存，请检查本地配置或稍后重试。', buttons: ['知道了'] });
        return false;
    }
}

function readLocalScriptCached() {
    try {
        if (!fs.existsSync(scriptPath)) {
            localScriptCache.mtimeMs = -1;
            localScriptCache.size = -1;
            localScriptCache.data = '';
            dshDiag('local script missing', scriptPath);
            return { success: false, error: 'local script not found' };
        }
        const stat = fs.statSync(scriptPath);
        dshDiag('read-local-script', { mtimeMs: stat.mtimeMs, size: stat.size });
        if (
            localScriptCache.data &&
            localScriptCache.mtimeMs === stat.mtimeMs &&
            localScriptCache.size === stat.size
        ) {
            return { success: true, data: localScriptCache.data };
        }
        localScriptCache.mtimeMs = stat.mtimeMs;
        localScriptCache.size = stat.size;
        localScriptCache.data = fs.readFileSync(scriptPath, 'utf8');
        return { success: true, data: localScriptCache.data };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

function clearLocalScriptCache() {
    localScriptCache.mtimeMs = -1;
    localScriptCache.size = -1;
    localScriptCache.data = '';
}

function getPackageSnapshot() {
    return {
        ...package,
        packageId: global.PackageId,
        IsDebug: package.IsDebug,
        IsTest: package.IsTest,
        LoginURL: package.LoginURL,
        ADLoginURL: package.ADLoginURL,
        AutoUpdaterURL: package.AutoUpdaterURL,
        JumpURL: package.JumpURL,
        FeedURL: package.FeedURL,
        ChannelId: package.ChannelId,
        URLLYTest: package.URLLYTest,
        URLOffTest: package.URLOffTest,
        platform: package.platform
    };
}

function getRuntimeGlobal(name) {
    switch (name) {
        case 'PackageId': return global.PackageId;
        case 'Version': return package.version;
        case 'IsTest': return package.IsTest;
        case 'IsDebug': return package.IsDebug;
        case 'LoginURL': return package.LoginURL;
        case 'AutoUpdaterURL': return package.AutoUpdaterURL;
        case 'JumpURL': return package.JumpURL;
        case 'FeedURL': return package.FeedURL;
        case 'ChannelId': return package.ChannelId;
        case 'URLLYTest': return package.URLLYTest;
        case 'URLOffTest': return package.URLOffTest;
        case 'platform': return package.platform;
        case 'scriptPath': return scriptPath;
        case 'configPath': return configPath;
        default: return global[name];
    }
}

function logMessage(message) {
    try {
        fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
        fs.appendFileSync(logFilePath, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
    } catch (error) {
        console.error('log write failed:', error);
    }
}

function changePackage(window, isSave = false) {
    dialog.showMessageBox(window, {
        type: 'warning',
        title: '提示',
        message: '修改默认游戏大区，页面将刷新',
        buttons: ['OL', '4399', '快玩', '百度', 'cancel']
    }).then((data) => {
        const map = [1, 3, 5, 9];
        const packageId = map[data.response];
        if (!packageId) return;
        if (isSave && !saveWindowSettings(window, { packageId })) return;
        global.PackageId = packageId;
        window.webContents.send('rendererMsg', 'channel', packageId);
        refreshTitlebar();
    });
}

function changeChannel(window, isSave = false) {
    changePackage(window, isSave);
}

function resize(window) {
    dialog.showMessageBox(window, {
        type: 'warning',
        title: '提示',
        message: '修改分辨率，并默认下次打开微端时使用该分辨率',
        buttons: ['1500*820', '1340*700', '1400*820', 'cancel']
    }).then((data) => {
        const sizes = [
            { width: 1500, height: 820 },
            { width: 1340, height: 700 },
            { width: 1400, height: 820 }
        ];
        const size = sizes[data.response];
        if (!size) return;
        if (!saveWindowSettings(window, size)) return;
        window.setBounds(size);
    });
}

function firstTimeAnnouncement(window, manual = false) {
    if (!window) return;
    dialog.showMessageBox(window, {
        type: 'warning',
        title: '三国杀打小抄微端说明',
        message: '本微端在官方微端基础上恢复以下功能：\n' +
            '1. 三国杀打小抄脚本注入与自动更新\n' +
            '2. 多大区切换和默认大区保存\n' +
            '3. 账号密码本地记住与快速填充\n' +
            '4. 自定义背景/动态背景\n' +
            '5. 分辨率保存、全屏适配、右键/左上角功能菜单\n\n' +
            '账号密码只保存在本机网页登录页 localStorage 中，请勿在公共电脑使用“记住账号密码”。',
        buttons: manual ? ['ok'] : ['我知道了', '退出']
    }).then((index) => {
        if (manual || index.response === 0) {
            saveWindowSettings(window, { firstTime: false, firstTimeAnnouncementSeen: true });
        } else if (index.response === 1) {
            window.close();
        }
    });
}

function multiInstanceBase() {
    return path.resolve(process.env.XC_MULTI_BASE || path.join(app.getPath('appData'), 'SGSOL-multi'));
}

function nextProfileSlot() {
    const base = multiInstanceBase();
    fs.mkdirSync(base, { recursive: true });
    let index = 1;
    for (const name of fs.readdirSync(base).concat(readAccountsFile().accounts.map(item => item.id))) {
        const hit = /^profile-(\d+)$/.exec(name);
        if (hit && Number.isSafeInteger(Number(hit[1]))) index = Math.max(index, Number(hit[1]));
    }
    // 不能用 recursive 创建最后一级：它会让并发分配的两个窗口都拿到同一个目录。
    for (;;) {
        const dir = path.join(base, 'profile-' + (++index));
        try { fs.mkdirSync(dir); return { index, dir }; }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
}

let xcAccountId = '';
let xcFocusTimer = null;

function accountsFilePath() {
    return path.join(multiInstanceBase(), 'accounts.json');
}

function readAccountsFile() {
    const book = readSharedJson(accountsFilePath(), { version: 1, accounts: [] });
    const ids = new Set();
    if (book.version !== 1 || !Array.isArray(book.accounts)) throw new Error('账号簿格式异常，已保留原文件');
    for (const entry of book.accounts) {
        if (!entry || typeof entry.id !== 'string' || !entry.id || ids.has(entry.id)) throw new Error('账号记录异常，已保留原文件');
        ids.add(entry.id);
        migrateAccountEntry(entry);
    }
    return book;
}

function editAccountBook(change) {
    const file = accountsFilePath();
    return withJsonLock(file, () => {
        const book = readAccountsFile();
        const result = change(book);
        if (result !== false) writeSharedJson(file, book);
        return result;
    });
}

function migrateAccountEntry(entry) {
    if (!entry.label || entry.label === entry.account) entry.label = defaultLabelFor(entry.id);
    if (typeof entry.note !== 'string') entry.note = '';
    if (typeof entry.account !== 'string') entry.account = '';
}

function accountDisplayName(entry) {
    return entry && (entry.note.trim() || entry.label || defaultLabelFor(entry.id));
}

function selfAccountId() {
    return xcProfileDir ? path.basename(path.resolve(xcProfileDir)) : 'primary';
}

function defaultLabelFor(id) {
    if (id === 'primary') return '主号';
    const hit = /^profile-(\d+)$/.exec(id);
    return hit ? '账号' + hit[1] : id;
}

function accountProfileDir(entry) {
    if (!entry || entry.id === 'primary') return '';
    return entry.dir || path.join(multiInstanceBase(), entry.id);
}

function accountRunning(entry) {
    return Boolean(entry && (entry.id === selfAccountId() || isProcessAlive(entry.pid)));
}

function maskAccount(account) {
    const text = String(account || '').trim();
    if (!text) return '';
    if (text.length <= 2) return '***';
    if (text.length <= 5) return text[0] + '***' + text.slice(-1);
    return text.slice(0, 3) + '***' + text.slice(-2);
}

function registerSelfAccount() {
    const id = selfAccountId();
    const registered = editAccountBook(book => {
        let entry = book.accounts.find(item => item.id === id);
        if (!entry) {
            entry = { id, label: defaultLabelFor(id), note: '', dir: '', account: '', createdAt: Date.now() };
            book.accounts.push(entry);
        }
        if (isProcessAlive(entry.removingPid)) return false;
        if (entry.pid !== process.pid && isProcessAlive(entry.pid)) {
            requestAccountFocus(entry);
            return false;
        }
        entry.dir = xcProfileDir ? path.resolve(xcProfileDir) : '';
        entry.pid = process.pid;
        entry.openedAt = Date.now();
        delete entry.closedAt;
        return true;
    });
    if (!registered) return false;
    xcAccountId = id;
    return true;
}

function patchSelfAccount(patch) {
    if (!xcAccountId) return;
    editAccountBook(book => {
        const entry = book.accounts.find(item => item.id === xcAccountId);
        if (!entry || entry.pid !== process.pid || Object.keys(patch).every(key => entry[key] === patch[key])) return false;
        Object.assign(entry, patch);
    });
}

function markSelfClosed() {
    if (xcFocusTimer) clearInterval(xcFocusTimer);
    try { patchSelfAccount({ pid: 0, closedAt: Date.now() }); }
    catch (error) { console.error('account status not saved:', error); }
}

function focusMarkerPath(entry) {
    // 在覆盖 userData 之前记录主号目录。副号请求主号时不能回退到副号自己的目录。
    return path.join(accountProfileDir(entry) || xcPrimaryUserData, '.xc-focus');
}

function requestAccountFocus(entry) {
    fs.writeFileSync(focusMarkerPath(entry), String(Date.now()), 'utf8');
}

function watchFocusRequests() {
    if (xcFocusTimer) return;
    const marker = path.join(app.getPath('userData'), '.xc-focus');
    xcFocusTimer = setInterval(() => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        try {
            if (!fs.existsSync(marker)) return;
            fs.unlinkSync(marker);
            focusMainWindow();
        } catch (error) { console.error('window focus failed:', error); }
    }, 700);
    if (xcFocusTimer.unref) xcFocusTimer.unref();
}

function titlebarInfo() {
    let display = xcProfileLabel || defaultLabelFor(selfAccountId());
    try {
        const entry = readAccountsFile().accounts.find(item => item.id === selfAccountId());
        if (entry) display = accountDisplayName(entry);
    } catch (_) { /* 账号簿不可读时保留窗口默认名 */ }
    const channel = ['OL', 'OL', '4399', '4399', '快玩', '快玩', '飞火', '飞火', '百度', '百度', '2345', '2345', 'CPS', 'CPS', 'TapTap', 'TapTap'][global.PackageId - 1];
    return { display, channel: channel || '大区 ' + global.PackageId, maximized: Boolean(mainWindow && mainWindow.isMaximized()) };
}

function refreshTitlebar() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const info = titlebarInfo();
    mainWindow.setTitle('三国杀 · ' + info.display + ' · ' + info.channel);
    mainWindow.webContents.send('xc-titlebar', info);
}

ipcMain.handle('xc-titlebar', titlebarInfo);

function spawnInstance(options) {
    const env = { ...process.env };
    if (options && options.dir) {
        env.XC_PROFILE_DIR = options.dir;
        env.XC_PROFILE_LABEL = options.label || '';
        const hit = /(\d+)$/.exec(path.basename(options.dir));
        env.XC_WINDOW_OFFSET = String(Math.min(hit ? Number(hit[1]) : 2, 6) * 32);
    } else {
        delete env.XC_PROFILE_DIR;
        delete env.XC_PROFILE_LABEL;
        delete env.XC_WINDOW_OFFSET;
        delete env.XC_PROFILE_MUTE;
    }
    delete env.NODE_OPTIONS;
    delete env.ELECTRON_RUN_AS_NODE;
    try {
        const child = spawn(process.execPath, [], {
            cwd: path.dirname(process.execPath),
            detached: true,
            stdio: 'ignore',
            env
        });
        child.on('error', (error) => {
            dialog.showMessageBox(mainWindow, {
                type: 'error', title: '多开失败',
                message: String(error && error.message), buttons: ['ok']
            });
        });
        child.unref();
        logMessage('spawn instance: ' + (options && options.dir ? options.dir : 'primary'));
        return child.pid || false;
    } catch (error) {
        dialog.showMessageBox(mainWindow, {
            type: 'error', title: '多开失败',
            message: String(error && error.message), buttons: ['ok']
        });
        return false;
    }
}

// 菜单里的「多开一个窗口」：起一个独立 userData 的新实例。
function openNewInstance() {
    try {
        const slot = nextProfileSlot();
        return spawnInstance({ dir: slot.dir, label: '账号' + slot.index });
    } catch (error) {
        dialog.showMessageBox(mainWindow, { type: 'error', title: '多开失败', message: '无法创建独立窗口，请检查账号簿和目录权限。', buttons: ['知道了'] });
        return false;
    }
}

function focusMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    if (xcAccountsWindow && !xcAccountsWindow.isDestroyed()) xcAccountsWindow.focus();
}

function openAccount(id) {
    // 菜单可能已打开许久，在事务中重新判断，启动后立即登记 PID，避免连续点击打开相同实例。
    return withJsonLock(accountsFilePath(), () => {
        const book = readAccountsFile();
        const entry = book.accounts.find(item => item.id === id);
        if (!entry) return { ok: false, error: '记录已移除，请刷新' };
        if (isProcessAlive(entry.removingPid)) return { ok: false, error: '账号正在清理，请稍后重试' };
        if (entry.id === selfAccountId()) focusMainWindow();
        else if (accountRunning(entry)) requestAccountFocus(entry);
        else {
            const pid = spawnInstance({ dir: accountProfileDir(entry), label: accountDisplayName(entry) });
            if (!pid) return { ok: false, error: '窗口启动失败，请重试' };
            entry.pid = pid;
            entry.openedAt = Date.now();
            delete entry.closedAt;
            try { writeSharedJson(accountsFilePath(), book); }
            catch (error) { return { ok: false, error: '已请求启动，但状态未保存，请刷新' }; }
            return { ok: true, action: 'start' };
        }
        return { ok: true, action: 'focus' };
    });
}

ipcMain.on('xc-account-hint', (event, account) => {
    const text = String(account || '').trim().slice(0, 40);
    if (!text || !xcAccountId) return;
    try { patchSelfAccount({ account: text }); }
    catch (error) { console.error('account hint not saved:', error); }
});

app.on('will-quit', markSelfClosed);

function accountsMenuItems() {
    let accounts;
    try { accounts = accountListPayload(); }
    catch (error) { return [{ label: '账号簿读取失败', enabled: false }]; }
    if (!accounts.length) return [{ label: '（还没有用过的账号）', enabled: false }];
    return accounts.map(entry => ({
        label: (entry.running ? '● ' : '○ ') + entry.display + (entry.masked ? '  ' + entry.masked : '') + (entry.self ? '  （本窗口）' : ''),
        click() {
            try {
                const result = openAccount(entry.id);
                if (!result.ok) throw new Error(result.error);
            } catch (error) {
                dialog.showMessageBox(mainWindow, { type: 'warning', message: '无法切换窗口，请刷新账号列表后重试。', buttons: ['知道了'] });
            }
        }
    }));
}

// ===== 账号管理窗口（备注 / 删除）=====
let xcAccountsWindow = null;

const ACCOUNTS_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>账号管理</title>
<style>
:root { color-scheme:dark; --bg:#1e1b2a; --panel:#282436; --text:#f3eff9; --muted:#b9b0c9; --gold:#f0d49a; --violet:#c6b0ec; --line:#403a50; --ok:#93dfbd; --danger:#ffa69f; }
* { box-sizing:border-box }
[hidden] { display:none !important }
body { margin:0; height:100vh; background:var(--bg); color:var(--text); font:13px/1.5 'Microsoft YaHei UI','PingFang SC',sans-serif; user-select:none; display:flex; flex-direction:column }
header,footer,.row-main,.name-line,.actions,.editor,.extra { display:flex; align-items:center; gap:8px }
header { padding:13px 16px 12px; flex:none }
h1 { margin:0; color:var(--gold); font:600 19px/1.4 'Songti SC',SimSun,serif; letter-spacing:1px }
#count { font-size:12px; color:var(--muted) }
button,input { font:inherit; color:inherit; border:1px solid transparent; border-radius:5px; min-height:30px; transition:background .13s,border-color .13s,color .13s,transform .1s }
button { cursor:pointer; background:transparent; color:var(--muted); white-space:nowrap; padding:3px 9px }
button:hover:not(:disabled) { background:#423a55; color:var(--text) }
button:active:not(:disabled) { transform:translateY(1px) }
button:focus,input:focus { outline:2px solid var(--violet); outline-offset:1px }
button:focus:not(:focus-visible) { outline:none }
button:disabled { opacity:.62; cursor:default }
#new,.save { color:var(--gold); background:#3b322c; border-color:#806949; font-weight:600 }
#new { margin-left:auto; display:flex; align-items:center; gap:6px; padding:4px 11px }
#new:hover,.save:hover:not(:disabled) { background:#514030; color:#ffebbc; border-color:var(--gold) }
#list { margin:0 10px; padding:0 5px; min-height:0; flex:1; overflow-y:auto; overflow-x:hidden; animation:reveal .16s ease-out }
#list::-webkit-scrollbar { width:6px }
#list::-webkit-scrollbar-thumb { background:#60566e; border-radius:5px }
.row { padding:10px 10px 10px 12px; border-bottom:1px solid var(--line); transition:background .12s }
.row:last-child,.row.self { border-bottom-color:transparent }
.row.self { background:var(--panel); border-radius:6px; box-shadow:inset 3px 0 var(--gold); margin-bottom:2px }
.row:not(.self):hover,.row.editing,.row.expanded { background:#262233 }
.badge { color:var(--violet); width:32px; height:32px; flex:none; display:grid; place-items:center; border:1px solid #50465f; border-radius:50%; background:#302a40; font:600 13px 'Segoe UI',sans-serif; font-variant-numeric:tabular-nums }
.self .badge { background:#3f352e; border-color:#8c7352; color:var(--gold) }
.details { min-width:0; flex:1; margin-left:3px }
.name { font-size:14px; font-weight:600; flex:0 1 auto; max-width:100% }
.name,.meta { overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
.meta { font-size:12px; line-height:18px; margin-top:2px; color:var(--muted); font-variant-numeric:tabular-nums }
.state { font-size:12px; white-space:nowrap; flex:none; color:var(--muted) }
.state::before { content:''; display:inline-block; width:6px; height:6px; border:1px solid currentColor; border-radius:50%; margin:0 5px 1px 0; box-sizing:border-box }
.state.live { color:var(--ok) }
.self .state,.self .name { color:var(--gold) }
.state.live::before { background:currentColor }
.actions { gap:3px; flex:none }
.open,#close { border-color:#534962; color:var(--violet); padding:3px 13px }
.open.running { background:#3b324f; border-color:#76628d; color:#e4d2ff }
.more { width:30px; display:grid; place-items:center; padding:0 }
.more[aria-expanded=true] { color:var(--text); background:#433a54 }
.extra,.editor { margin-top:9px; animation:reveal .13s ease-out }
.extra { justify-content:flex-end; padding-top:6px; border-top:1px solid var(--line) }
.danger { color:var(--danger); border:1px solid #6f4652 }
.danger:hover:not(:disabled) { background:#542e39; color:#ffd7d4 }
input { user-select:text; min-width:0; flex:1; padding:4px 8px; background:#171420; border-color:#655975 }
input::placeholder { color:var(--muted) }
.note-state { color:var(--gold); font-size:12px; margin-top:5px; overflow-wrap:anywhere }
footer { flex:none; padding:10px 16px; border-top:1px solid var(--line) }
#msg { min-width:0; flex:1; color:var(--muted); font-size:12px; overflow-wrap:anywhere }
#msg.err,.note-state.err { color:var(--danger) }
#msg.done,.note-state.done { color:var(--ok) }
#close { color:var(--text); background:var(--panel) }
.empty { margin:30px 0; text-align:center; color:var(--muted) }
@keyframes reveal { from { transform:translateY(-3px); opacity:.4 } to { transform:none; opacity:1 } }
@media(max-width:420px) { .badge { display:none } .details { margin-left:0 } .row { padding:9px } header,footer { padding:9px 12px } .actions { gap:0 } #list { margin:0 4px } .open,.edit { padding:3px 7px } }
@media(max-width:345px) { .row-main { flex-wrap:wrap; gap:5px } .details { flex-basis:100% } .actions { margin-left:auto } .editor { flex-wrap:wrap; gap:4px } .editor input { flex-basis:100% } .save { margin-left:auto } footer,header { flex-wrap:wrap; gap:4px } #new { padding:3px 6px } }
@media(prefers-reduced-motion:reduce) { * { transition:none!important; animation:none!important } }
</style>
</head>
<body>
<header><h1>账号管理</h1><span id="count"></span><button id="new"><svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v12M2 8h12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>新开窗口</button></header>
<main id="list" aria-label="已保存的账号"></main>
<footer><span id="msg" role="status" aria-live="polite"></span><button id="refresh">刷新</button><button id="close">关闭</button></footer>
<template id="row-template">
<section class="row">
  <div class="row-main">
    <span class="badge" aria-hidden="true"></span>
    <div class="details"><div class="name-line"><span class="name"></span><span class="state"></span></div><div class="meta"></div></div>
    <div class="actions"><button class="open"></button><button class="edit" aria-expanded="false">编辑</button><button class="more" aria-expanded="false" title="更多"><svg width="18" height="16" viewBox="0 0 18 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.5"/><circle cx="9" cy="8" r="1.5"/><circle cx="15" cy="8" r="1.5"/></svg></button></div>
  </div>
  <div class="editor" hidden><input type="text" maxlength="24" autocomplete="off" spellcheck="false"><button class="save">保存</button><button class="cancel">取消</button></div>
  <div class="extra" hidden><button class="danger">删除记录…</button></div>
  <div class="note-state" hidden></div>
</section>
</template>
<script>
const { ipcRenderer } = require('electron');
const $ = id => document.getElementById(id);
const list = $('list');
const rows = new Map();
let pending = 0;
let focusedMore = null;
let sequence = 0;
let applied = 0;
function message(text, type) {
    $('msg').textContent = text;
    $('msg').className = type || '';
}
function dirty(row) { return row.editing && row.input.value !== row.base; }
function summary() {
    const count = Array.from(rows.values()).filter(dirty).length;
    message(count ? count + ' 条备注未保存' : '备注留空可恢复默认名称');
}
function feedback(row, text, type) {
    const changed = row.hint.textContent !== text || row.hint.hidden;
    row.hint.textContent = text;
    row.hint.hidden = !text;
    row.hint.className = 'note-state ' + (type || '');
    if (changed && text && row.editing) {
        // 仅在提示首次显示或内容变化时移动列表，不随每次按键重复滚动。
        requestAnimationFrame(() => {
            if (!row.editing || row.hint.hidden || !row.el.isConnected) return;
            const view = list.getBoundingClientRect();
            const hint = row.hint.getBoundingClientRect();
            const editor = row.editor.getBoundingClientRect();
            if (hint.bottom > view.bottom - 6 && editor.top < view.bottom && editor.bottom > view.top) {
                list.scrollTop += Math.ceil(hint.bottom - view.bottom + 6);
            }
        });
    }
}
function more(row, open) {
    if (open && focusedMore && focusedMore !== row) more(focusedMore, false);
    row.extra.hidden = !open;
    row.el.classList.toggle('expanded', open);
    row.more.setAttribute('aria-expanded', String(open));
    focusedMore = open ? row : null;
    if (open) row.extra.scrollIntoView({ block:'nearest' });
}
function edit(row, open) {
    if (row.busy) return;
    if (open && row.editing) { row.input.focus(); return; }
    if (!open && dirty(row) && !window.confirm('放弃这条尚未保存的备注？')) return;
    row.editing = open;
    row.editor.hidden = !open;
    row.edit.setAttribute('aria-expanded', String(open));
    row.el.classList.toggle('editing', open);
    row.base = row.item.note;
    row.input.value = row.base;
    row.save.disabled = true;
    row.more.disabled = open;
    feedback(row, '');
    if (open) {
        more(row, false);
        row.editor.scrollIntoView({ block:'nearest' });
        row.input.focus(); row.input.select();
    } else row.edit.focus();
    summary();
}
function updateRow(row, item) {
    row.item = item;
    row.el.dataset.id = item.id;
    row.el.classList.toggle('self', item.self);
    row.badge.textContent = item.id === 'primary' ? '主' : item.id.replace(/^profile-/, '').slice(-2).padStart(2, '0');
    row.name.textContent = item.display;
    row.name.title = item.display;
    row.state.textContent = item.self ? '本窗口' : item.running ? '运行中' : '未运行';
    row.state.classList.toggle('live', item.running);
    row.meta.textContent = [item.note ? item.label : '', item.masked || '未识别登录账号'].filter(Boolean).join(' · ');
    row.open.textContent = item.running ? '切换' : '启动';
    row.open.hidden = row.more.hidden = item.self;
    row.open.classList.toggle('running', item.running);
    row.input.placeholder = '留空恢复「' + item.label + '」';
    row.input.setAttribute('aria-label', item.display + '的备注');
    row.more.setAttribute('aria-label', item.display + '的更多操作');
    row.edit.title = '编辑「' + item.display + '」的备注';
}
function render(accounts, version) {
    if (version < applied) return;
    applied = version;
    const ids = new Set(accounts.map(item => item.id));
    const empty = list.querySelector('.empty');
    if (empty) empty.remove();
    for (const [id,row] of rows) {
        if (ids.has(id)) continue;
        if (dirty(row) || row.busy) { feedback(row,'记录已移除，请复制未保存的内容后取消编辑','err'); continue; }
        row.el.remove(); rows.delete(id);
    }
    for (const item of accounts) {
        let row = rows.get(item.id);
        if (!row) {
            row = buildRow();
            rows.set(item.id, row);
            if (item.self) list.prepend(row.el); else list.append(row.el);
        }
        updateRow(row, item);
    }
    $('count').textContent = accounts.length + ' 个账号';
    if (!rows.size) {
        const note = document.createElement('p'); note.className = 'empty'; note.textContent = '暂无账号记录'; list.append(note);
    }
}
async function invoke(channel, payload, button) {
    const version = ++sequence;
    pending++;
    button.disabled = true;
    try {
        const result = await ipcRenderer.invoke(channel, payload);
        if (Array.isArray(result)) { render(result,version); return { ok:true }; }
        if (result && result.accounts) render(result.accounts,version);
        return result || { ok:false, error:'未收到结果，请重试' };
    } catch (error) { return { ok:false, error:'操作失败，请稍后重试' }; }
    finally { pending--; button.disabled = false; }
}
async function load() {
    const result = await invoke('accounts:list', {}, $('refresh'));
    if (result.ok) summary(); else message(result.error, 'err');
}
function buildRow() {
    const el = $('row-template').content.firstElementChild.cloneNode(true);
    const row = { el, busy:false, editing:false, hint:el.querySelector('.note-state'), input:el.querySelector('input') };
    for (const key of ['badge','name','state','meta','open','edit','more','editor','save','cancel','extra','danger']) row[key] = el.querySelector('.'+key);
    row.edit.onclick = () => edit(row,true);
    row.cancel.onclick = () => edit(row,false);
    row.more.onclick = () => more(row,row.extra.hidden);
    row.input.oninput = () => {
        row.save.disabled = !dirty(row);
        feedback(row, dirty(row) ? '未保存' : '');
        summary();
    };
    row.input.onkeydown = event => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter') row.save.click();
        if (event.key === 'Escape') row.cancel.click();
    };
    row.save.onclick = async () => {
        if (row.busy || !dirty(row)) return;
        row.busy = row.cancel.disabled = row.input.readOnly = true;
        feedback(row, '正在保存…');
        const note = row.input.value;
        const result = await invoke('accounts:set-note', { id:row.item.id, note, expectedNote:row.base }, row.save);
        row.busy = row.cancel.disabled = row.input.readOnly = false;
        if (!result.ok || row.item.note !== note.trim()) {
            if (result.conflict) row.base = row.item.note;
            feedback(row, result.error || '备注已变更，请核对后重试', 'err');
            message('备注未保存，已保留输入', 'err'); row.input.focus(); return;
        }
        row.base = note;
        edit(row,false);
        feedback(row,'已保存','done');
        if (!Array.from(rows.values()).some(dirty)) message('已保存备注', 'done');
    };
    row.danger.onclick = async () => {
        if (row.editing || row.busy) return;
        row.busy = row.edit.disabled = true;
        const result = await invoke('accounts:delete', { id:row.item.id }, row.danger);
        row.busy = row.edit.disabled = false;
        more(row,false);
        if (result.cancelled) { row.more.focus(); summary(); return; }
        if (result.ok) {
            rows.delete(row.item.id); el.remove();
            message(result.removeData ? '记录已删除，数据已移入回收站' : '记录已删除，登录数据保留', 'done');
        } else message(result.error,'err');
    };
    row.open.onclick = () => launch(row.open, row.item.id);
    return row;
}
async function launch(button, id) {
    const result = await invoke(id ? 'accounts:open' : 'accounts:new', { id }, button);
    if (!result.ok) { message(result.error || '未能启动窗口', 'err'); return; }
    message(result.action === 'start' ? '已请求启动窗口' : '已请求切换窗口','done');
    if (result.action === 'start') setTimeout(load, 1000);
}
$('refresh').onclick = load;
$('new').onclick = () => launch($('new'));
$('close').onclick = () => window.close();
document.addEventListener('click', event => {
    if (focusedMore && !focusedMore.more.contains(event.target) && !focusedMore.extra.contains(event.target)) more(focusedMore,false);
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && focusedMore) { focusedMore.more.focus(); more(focusedMore,false); }
});
window.onbeforeunload = event => {
    if (!pending && !Array.from(rows.values()).some(dirty)) return;
    if (pending) message('正在处理，请稍后关闭');
    if (pending || !ipcRenderer.sendSync('accounts:can-close', false)) { event.preventDefault(); event.returnValue = false; }
};
load();
</script>
</body></html>
`;

function openAccountManager() {
    if (xcAccountsWindow && !xcAccountsWindow.isDestroyed()) {
        xcAccountsWindow.show();
        xcAccountsWindow.focus();
        return;
    }
    xcAccountsWindow = new BrowserWindow({
        width: 520,
        height: 460,
        useContentSize: true,
        minWidth: 320,
        minHeight: 265,
        parent: mainWindow || undefined,
        modal: Boolean(mainWindow),
        resizable: true,
        minimizable: false,
        maximizable: false,
        title: '账号管理',
        autoHideMenuBar: true,
        backgroundColor: '#1e1b2a',
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            devTools: false
        }
    });
    xcAccountsWindow.setMenu(null);
    // 账号管理页内联成 data URL，不额外落地文件，保证 resources/app 的文件集合与官方一致。
    // 如果本地临时放了 script/accounts.html（调试用），优先用它，方便改样式不用重打包。
    const accountPage = path.join(__dirname, 'script', 'accounts.html');
    if (fs.existsSync(accountPage)) {
        xcAccountsWindow.loadFile(accountPage);
    } else {
        xcAccountsWindow.loadURL('data:text/html;charset=utf-8;base64,' +
            Buffer.from(ACCOUNTS_HTML, 'utf8').toString('base64'));
    }
    xcAccountsWindow.on('closed', () => { xcAccountsWindow = null; });
}

function accountListPayload() {
    const self = selfAccountId();
    return readAccountsFile().accounts
        .sort((a, b) => Number(b.id === self) - Number(a.id === self) || (b.openedAt || 0) - (a.openedAt || 0))
        .map(entry => ({
            id: entry.id, display: accountDisplayName(entry), note: entry.note, label: entry.label,
            masked: maskAccount(entry.account), running: accountRunning(entry), self: entry.id === self
        }));
}

function requireAvailableAccount(book, id) {
    const entry = book.accounts.find(item => item.id === id);
    if (!entry) throw new Error('记录已移除，请刷新列表');
    if (isProcessAlive(entry.removingPid)) throw new Error('账号正在清理，请稍后重试');
    return entry;
}

function accountOperation(handler) {
    return async (event, payload) => {
        try {
            if (!xcAccountsWindow || xcAccountsWindow.isDestroyed() || event.sender !== xcAccountsWindow.webContents) {
                return { ok: false, error: '请从账号管理窗口操作' };
            }
            return await handler(payload || {});
        } catch (error) {
            console.error('account operation failed:', error);
            const message = error.code || error instanceof SyntaxError ? '账号簿读写失败，请检查文件和权限后重试' : error.message;
            return { ok: false, error: message || '操作失败，请重试' };
        }
    };
}

ipcMain.handle('accounts:list', accountOperation(() => accountListPayload()));
ipcMain.handle('accounts:open', accountOperation(({ id }) => openAccount(id)));
ipcMain.handle('accounts:new', accountOperation(() => ({ ok: Boolean(openNewInstance()), action: 'start' })));
ipcMain.handle('accounts:set-note', accountOperation(({ id, note, expectedNote }) => {
    const next = String(note || '').trim().slice(0, 24);
    const saved = editAccountBook(book => {
        const entry = requireAvailableAccount(book, id);
        if (expectedNote !== undefined && expectedNote !== entry.note && next !== entry.note) return false;
        entry.note = next;
        return true;
    });
    if (!saved) return { ok: false, conflict: true, error: '其他窗口已修改备注。请核对新名称后再保存。', accounts: accountListPayload() };
    if (id === selfAccountId()) refreshTitlebar();
    return { ok: true, accounts: accountListPayload() };
}));

// Electron 10 的旧接口返回布尔值；新版接口返回 Promise。均不可退回永久删除。
function trashableProfile(entry) {
    if (accountRunning(entry) || !/^profile-\d+$/.test(entry.id)) return '';
    if (typeof shell.trashItem !== 'function' && typeof shell.moveItemToTrash !== 'function') return '';
    const dir = path.resolve(accountProfileDir(entry));
    if (dir !== path.join(multiInstanceBase(), entry.id) || dir === xcPrimaryUserData || dir === app.getPath('userData')) return '';
    try {
        const stat = fs.lstatSync(dir);
        return stat.isDirectory() && !stat.isSymbolicLink() ? dir : '';
    } catch (error) { return ''; }
}

async function deleteAccount({ id }) {
    if (!id || id === selfAccountId()) return { ok: false, error: '不能删除本窗口的记录' };
    const entry = requireAvailableAccount(readAccountsFile(), id);
    const wasRunning = accountRunning(entry);
    const dir = trashableProfile(entry);
    const buttons = ['取消', '只删记录'];
    if (dir) buttons.push('同时移入回收站');
    const detail = dir ? '只删记录会保留本地登录数据。选择「同时移入回收站」还会移走该账号的登录数据和缓存。'
        : (wasRunning ? '窗口仍在运行，仅可移除记录，登录数据保留。' : '此账号仅可移除记录，登录数据保留。');
    const answer = await dialog.showMessageBox(xcAccountsWindow, {
        type: 'warning', title: '删除账号记录', message: '移除「' + accountDisplayName(entry) + '」？',
        detail, buttons, defaultId: 0, cancelId: 0, noLink: true
    });
    if (answer.response !== 1 && !(answer.response === 2 && dir)) return { ok: false, cancelled: true };
    const removeData = answer.response === 2;
    // 不在用户确认期间占用锁。重新读、比较目标身份和进程；只允许处理刚才确认过的记录。
    editAccountBook(book => {
        const current = requireAvailableAccount(book, id);
        if (current.id === selfAccountId() || accountRunning(current) !== wasRunning ||
            ['dir', 'pid', 'openedAt', 'createdAt', 'account', 'label', 'note'].some(key => current[key] !== entry[key]) ||
            (removeData && trashableProfile(current) !== dir)) {
            throw new Error('账号状态已改变，未删除。请刷新后重试。');
        }
        if (removeData) current.removingPid = process.pid;
        else book.accounts.splice(book.accounts.indexOf(current), 1);
    });
    if (removeData) {
        // 持久化短期占用，阻止其他实例在异步回收期间再次启动这个目录。失败时保留账号记录。
        let moved = false;
        try {
            if (typeof shell.trashItem === 'function') moved = (await shell.trashItem(dir)) !== false;
            else if (typeof shell.moveItemToTrash === 'function') moved = shell.moveItemToTrash(dir) === true;
        } catch (error) { console.error('profile recycle failed:', error); }
        try {
            editAccountBook(book => {
                const current = book.accounts.find(item => item.id === id);
                if (!current || current.removingPid !== process.pid) throw new Error('账号已变更');
                if (moved) book.accounts.splice(book.accounts.indexOf(current), 1);
                else delete current.removingPid;
            });
        } catch (error) {
            return { ok: false, error: moved ? '数据已移入回收站，但记录未移除。请刷新后重试。' : '未能完成清理，请重新打开账号管理。' };
        }
        if (!moved) return { ok: false, error: '无法移入回收站，已保留账号记录和数据' };
    }
    return { ok: true, accounts: accountListPayload(), removeData };
}

ipcMain.handle('accounts:delete', accountOperation(deleteAccount));
ipcMain.on('accounts:can-close', (event, busy) => {
    event.returnValue = Boolean(!busy && xcAccountsWindow && !xcAccountsWindow.isDestroyed() && event.sender === xcAccountsWindow.webContents &&
        dialog.showMessageBoxSync(xcAccountsWindow, {
            type: 'question', title: '账号管理', message: '仍有备注未保存，确定放弃更改？',
            buttons: ['继续编辑', '放弃并关闭'], defaultId: 0, cancelId: 0, noLink: true
        }) === 1);
});

function createContextMenu() {
    return Menu.buildFromTemplate([
        { label: '切换游戏大区', click: () => changeChannel(mainWindow, false) },
        { label: '选择默认游戏大区', click: () => changePackage(mainWindow, true) },
        { label: '修改分辨率', click: () => resize(mainWindow) },
        { type: 'separator' },
        { label: '多开一个窗口', click: () => openNewInstance() },
        { label: '已保存的账号', submenu: accountsMenuItems() },
        { label: '管理账号（备注 / 删除）…', click: () => openAccountManager() },
        { type: 'separator' },
        { label: '查看微端说明', click: () => firstTimeAnnouncement(mainWindow, true) },
        { label: '查看说明文档', click: () => shell.openExternal('https://docs.qq.com/doc/DWm9RRXRwU1B3b1lR') },
        { label: '删除本地脚本后重启', click: () => clearCache() },
        { label: '支持作者', click: () => shell.openExternal('https://afdian.net/a/yimadaO_o') }
    ]);
}

function clearCache() {
    try {
        if (fs.existsSync(scriptPath)) fs.unlinkSync(scriptPath);
        clearLocalScriptCache();
    } catch (error) {
        console.error('clear local script failed:', error);
    }
    dialog.showMessageBox(mainWindow, { type: 'warning', title: '本地脚本已删除', message: '请重启微端，脚本将重新下载。', buttons: ['ok'] }).then(() => mainWindow && mainWindow.close());
}

function downloadFile(url, localFilePath, redirectCount = 0) {
    return new Promise((resolve, reject) => {
        if (!url) {
            reject(new Error('scriptUrl is empty'));
            return;
        }
        fs.mkdirSync(path.dirname(localFilePath), { recursive: true });
        const file = fs.createWriteStream(localFilePath);
        const lib = url.startsWith('http://') ? http : https;
        const request = lib.get(url, (response) => {
            if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location && redirectCount < 5) {
                file.close(() => fs.unlink(localFilePath, () => {}));
                const nextUrl = new URL(response.headers.location, url).toString();
                downloadFile(nextUrl, localFilePath, redirectCount + 1).then(resolve).catch(reject);
                return;
            }
            if (response.statusCode !== 200) {
                file.close(() => fs.unlink(localFilePath, () => {}));
                reject(new Error(`Failed to get '${url}' (${response.statusCode})`));
                return;
            }
            response.pipe(file);
            file.on('finish', () => file.close(resolve));
        });
        request.on('error', (error) => {
            file.close(() => fs.unlink(localFilePath, () => {}));
            reject(error);
        });
    });
}

function readVersionFromScript(filePath) {
    return new Promise((resolve, reject) => {
        fs.readFile(filePath, 'utf8', (error, data) => {
            if (error) {
                reject(error);
                return;
            }
            const versionMatch = data.match(/@version\s+([\d.]+)/);
            resolve(versionMatch ? versionMatch[1] : '0');
        });
    });
}

function checkCompletenessFromScript(filePath) {
    return new Promise((resolve, reject) => {
        fs.readFile(filePath, 'utf8', (error, data) => {
            if (error) {
                reject(error);
                return;
            }
            resolve(data.trim().length > 0 && (data.includes('@version') || data.includes('console.info') || data.includes('三国杀')));
        });
    });
}

async function checkAndUpdateScript() {
    const url = config.get('scriptUrl', '127.0.0.1');
    const localScriptExists = fs.existsSync(scriptPath);
    try {
        if (!localScriptExists) {
            await downloadFile(url, scriptPath);
            const complete = await checkCompletenessFromScript(scriptPath);
            if (!complete) {
                fs.unlinkSync(scriptPath);
                clearLocalScriptCache();
                return;
            }
            clearLocalScriptCache();
            notifyLocalScriptUpdated();
            return;
        }
        await downloadFile(url, tempScriptPath);
        const remoteVersion = await readVersionFromScript(tempScriptPath);
        const localVersion = await readVersionFromScript(scriptPath);
        if (remoteVersion !== localVersion) {
            const complete = await checkCompletenessFromScript(tempScriptPath);
            if (complete) {
                fs.renameSync(tempScriptPath, scriptPath);
                clearLocalScriptCache();
                notifyLocalScriptUpdated();
                if (mainWindow) dialog.showMessageBox(mainWindow, { type: 'info', title: '脚本已更新', message: `脚本已更新到版本 ${remoteVersion}`, buttons: ['ok'] });
            } else if (fs.existsSync(tempScriptPath)) {
                fs.unlinkSync(tempScriptPath);
            }
        } else if (fs.existsSync(tempScriptPath)) {
            fs.unlinkSync(tempScriptPath);
        }
    } catch (error) {
        console.error('Error checking or updating script:', error);
        dshDiag('script update failed', String(error && (error.message || error)));
        if (fs.existsSync(tempScriptPath)) {
            try { fs.unlinkSync(tempScriptPath); } catch (_) {}
        }
        if (!localScriptExists && mainWindow) {
            dialog.showMessageBox(mainWindow, { type: 'warning', title: '脚本下载失败', message: '脚本下载失败，可以先使用微端，稍后重启再试。\n' + error.toString(), buttons: ['ok'] });
        }
    }
}

function notifyLocalScriptUpdated() {
    if (mainWindow && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('local-script-updated');
    }
}

function scheduleScriptUpdate() {
    const run = () => checkAndUpdateScript().catch((error) => {
        console.error('script update failed:', error);
    });
    if (!fs.existsSync(scriptPath)) {
        run();
        return;
    }
    const delayMs = 3000;
    if (
        mainWindow &&
        mainWindow.webContents &&
        typeof mainWindow.webContents.isLoading === 'function' &&
        mainWindow.webContents.isLoading()
    ) {
        mainWindow.webContents.once('did-finish-load', () => setTimeout(run, delayMs));
    } else {
        setTimeout(run, delayMs);
    }
}

async function initConfig() {
    config.ensureDefaults({
        packageId: package.packageId || 1,
        width: 1400,
        height: 820,
        firstTime: true,
        firstTimeAnnouncementSeen: false,
        scriptUrl: '127.0.0.1'
    });
    global.config = config;
    global.PackageId = config.get('packageId', package.packageId);
    logMessage('Application started');
}
if (steamworks && typeof steamworks.electronEnableSteamOverlay === 'function') {
    try {
        steamworks.electronEnableSteamOverlay();
    } catch (error) {
        console.error('Steam overlay setup failed:', error);
    }
}


