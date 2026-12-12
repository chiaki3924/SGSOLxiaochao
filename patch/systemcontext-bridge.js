/* ============================================================================
 * 小抄兼容补丁（SystemContext 桥 / 附加在 bilibili.js 末尾）
 * ----------------------------------------------------------------------------
 * 背景：
 *   游戏 2026-11-17 更新（window.mainVersion = "2026111702"）后，游戏主包
 *   sgsGame_a.sgs 不再把 SystemContext 类暴露到 window。小抄 v1.5.12 的初始化
 *   ph() 会等待 [JSZipUtils / CtrUtil.Ctr.Ofb_Dec / SystemContext / #bgDiv]
 *   四个条件，等不到就 120 秒超时并整体放弃 -> 表现为「游戏正常、小抄完全不出现」。
 *
 * 本补丁的作用：
 *   不修改客户端任何文件。在游戏主包执行前，拦截它的代码文本/字节，在
 *   SystemContext 类的 static updateGameAdaptation() 方法体开头注入：
 *       Laya.Browser.window.SystemContext = this;
 *   （静态方法里 this 就是该类，不依赖压缩后的类名；该方法在游戏初始化适配时
 *    必被调用），从而把 SystemContext 重新挂回 window，恢复更新前的行为。
 *
 *   同时注入一个「DOM 探针节点」的增删，用于唤醒小抄 ph() 里基于
 *   MutationObserver 的重新检查（只挂全局不改 DOM 的话，它可能不会再查一次）。
 *
 * 拦截点（双保险）：
 *   1) window.fflate.unzipSync —— 游戏主包从 zip 解出后立即改写字节（最早）；
 *   2) window.addScript(text) —— 游戏主包以 <script> 内联执行前改写文本（兜底）。
 *   两条路径都是幂等的（文本里带 xcSystemContextBridge 标记就跳过）。
 *
 * 使用方式：
 *   追加到 bilibili.js 文件末尾即可（使用 patch/apply-bridge.js 可幂等追加）。
 *   移除本段即恢复原版脚本。
 *
 * 维护提示：
 *   若游戏更新后本补丁失效，先看 console 里 [xc-bridge] 日志：
 *     - "text patched primary=1" / "bytes patched count=1" 表示命中；
 *     - 若 primary=0 或一直没命中，游戏的加载方式/方法名可能变了，
 *       需要按新主包里的 SystemContext 类（搜 static GAME_MIN_WIDTH）与其
 *       必被调用的静态方法（搜 updateGameAdaptation / UpdateGameSize）调整正则。
 * ========================================================================== */
(function () {
    'use strict';

    var FLAG = '__xcSystemContextBridgeV1';
    try {
        if (window[FLAG]) return;
        window[FLAG] = true;
    } catch (e) {
        return;
    }

    var MARK = 'xcSystemContextBridge';
    // 与客户端桥共用同一识别串：任一方先打上补丁，另一方都会跳过，避免重复注入
    var DETECT_MARK = 'SystemContextBridge';
    var STATE = { hookedAddScript: false, hookedUnzip: false, textPatched: 0, bytesPatched: 0 };

    var SNIPPET =
        'try{Laya.Browser.window.SystemContext=this}catch(e){}' +
        'try{var _xc=document.createElement("i");_xc.id="xc-sc-ping";' +
        'document.body.appendChild(_xc);document.body.removeChild(_xc)}catch(e){}' +
        '/*' + MARK + '*/';

    var DEF_TEXT_RE = /updateGameAdaptation\s*\([^()]*\)\s*\{/g;
    var CLASS_TEXT_RE = /class\s+([A-Za-z_$][\w$]*)\s*\{\s*static\s+GAME_MIN_WIDTH/;
    var ANCHOR_TEXT_RE = /Laya\.Browser\.window\.GameContext\s*=\s*([A-Za-z_$][\w$]*)/g;

    function log(msg) {
        try { console.info('[xc-bridge] ' + msg); } catch (e) { }
    }

    /* ------------------------------ 文本路径 ------------------------------ */

    function patchText(text) {
        try {
            if (typeof text !== 'string' || text.length < 500000) return text;
            if (text.indexOf('GAME_MIN_WIDTH') < 0) return text;
            if (text.indexOf(DETECT_MARK) >= 0) return text;
            var count = 0;
            var out = text.replace(DEF_TEXT_RE, function (all) {
                count += 1;
                return all + SNIPPET;
            });
            var count2 = 0;
            var cls = CLASS_TEXT_RE.exec(text);
            if (cls) {
                out = out.replace(ANCHOR_TEXT_RE, function (all) {
                    count2 += 1;
                    return all + ',(function(){try{Laya.Browser.window.SystemContext=' + cls[1] + '}catch(e){}})()/*' + MARK + '2*/';
                });
            }
            if (count || count2) {
                STATE.textPatched += 1;
                log('text patched primary=' + count + ' secondary=' + count2 + ' length=' + out.length);
            }
            return out;
        } catch (e) {
            log('text patch failed: ' + (e && e.message));
            return text;
        }
    }

    /* ------------------------------ 字节路径 ------------------------------ */

    function asciiToBytes(str) {
        var arr = new Uint8Array(str.length);
        for (var i = 0; i < str.length; i++) arr[i] = str.charCodeAt(i) & 0xff;
        return arr;
    }

    function asciiSlice(bytes, start, len) {
        var s = '';
        var end = Math.min(bytes.length, start + len);
        for (var i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
        return s;
    }

    function asciiIndexOf(bytes, str, from) {
        if (!bytes || !bytes.length) return -1;
        var first = str.charCodeAt(0);
        var last = bytes.length - str.length;
        for (var i = from || 0; i <= last; i++) {
            if (bytes[i] !== first) continue;
            var ok = true;
            for (var j = 1; j < str.length; j++) {
                if (bytes[i + j] !== str.charCodeAt(j)) { ok = false; break; }
            }
            if (ok) return i;
        }
        return -1;
    }

    function toUint8(data) {
        if (!data) return null;
        if (data instanceof Uint8Array) return data;
        if (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer) return new Uint8Array(data);
        if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(data)) {
            return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        }
        return null;
    }

    function patchBytes(data) {
        try {
            var bytes = toUint8(data);
            if (!bytes || bytes.length < 500000) return data;
            if (asciiIndexOf(bytes, DETECT_MARK, 0) >= 0) return data;
            if (asciiIndexOf(bytes, 'GAME_MIN_WIDTH', 0) < 0) return data;
            var snippetBytes = asciiToBytes(SNIPPET);
            var chunks = [];
            var pos = 0;
            var searchFrom = 0;
            var count = 0;
            while (true) {
                var at = asciiIndexOf(bytes, 'updateGameAdaptation', searchFrom);
                if (at < 0) break;
                var head = asciiSlice(bytes, at, 220);
                var m = /^updateGameAdaptation\s*\([^()]*\)\s*\{/.exec(head);
                if (m) {
                    var insertAt = at + m[0].length;
                    chunks.push(bytes.subarray(pos, insertAt));
                    chunks.push(snippetBytes);
                    pos = insertAt;
                    count += 1;
                }
                searchFrom = at + 'updateGameAdaptation'.length;
            }
            if (!count) return data;
            chunks.push(bytes.subarray(pos));
            var total = 0;
            for (var i = 0; i < chunks.length; i++) total += chunks[i].length;
            var merged = new Uint8Array(total);
            var off = 0;
            for (var k = 0; k < chunks.length; k++) {
                merged.set(chunks[k], off);
                off += chunks[k].length;
            }
            STATE.bytesPatched += 1;
            log('bytes patched count=' + count + ' length=' + merged.length);
            return merged;
        } catch (e) {
            log('bytes patch failed: ' + (e && e.message));
            return data;
        }
    }

    /* ------------------------------ 挂钩子 ------------------------------ */

    function wrapAddScript() {
        var original = window.addScript;
        if (typeof original !== 'function' || original.__xcWrapped) return false;
        var wrapped = function (text) {
            return original.call(this, patchText(text));
        };
        wrapped.__xcWrapped = true;
        try {
            window.addScript = wrapped;
        } catch (e) {
            log('addScript assign failed: ' + (e && e.message));
            return false;
        }
        STATE.hookedAddScript = true;
        log('addScript hook installed');
        return true;
    }

    function wrapUnzip() {
        var f = window.fflate;
        if (!f || typeof f.unzipSync !== 'function' || f.unzipSync.__xcWrapped) return false;
        var original = f.unzipSync;
        var wrapped = function (data, opts) {
            var out = original.call(this, data, opts);
            try {
                if (out && typeof out === 'object') {
                    for (var key in out) {
                        if (!Object.prototype.hasOwnProperty.call(out, key)) continue;
                        var entry = out[key];
                        if (!entry || typeof entry.length !== 'number' || entry.length < 500000) continue;
                        var patched = patchBytes(entry);
                        if (patched !== entry) out[key] = patched;
                    }
                }
            } catch (e) {
                /* 忽略，交给 addScript 路径兜底 */
            }
            return out;
        };
        wrapped.__xcWrapped = true;
        try {
            f.unzipSync = wrapped;
        } catch (e) {
            log('fflate.unzipSync assign failed: ' + (e && e.message));
            return false;
        }
        STATE.hookedUnzip = true;
        log('fflate.unzipSync hook installed');
        return true;
    }

    function tryInstall() {
        var a = wrapAddScript();
        var b = wrapUnzip();
        return a && b;
    }

    tryInstall();
    if (!(STATE.hookedAddScript && STATE.hookedUnzip)) {
        var tries = 0;
        var timer = setInterval(function () {
            tries += 1;
            if (tryInstall() || tries >= 12000) {
                clearInterval(timer);
                if (tries >= 12000) log('hook install timeout');
            }
        }, 5);
    }

    /* ------------------------------ 看门狗 ------------------------------ */

    setTimeout(function () {
        try {
            if (typeof window.SystemContext !== 'undefined') {
                log('SystemContext ready (patched=' + STATE.textPatched + '/' + STATE.bytesPatched + ')');
                return;
            }
            log('WARN 30s 内未挂上 SystemContext：textPatched=' + STATE.textPatched
                + ' bytesPatched=' + STATE.bytesPatched
                + ' hookedAddScript=' + STATE.hookedAddScript
                + ' hookedUnzip=' + STATE.hookedUnzip
                + ' —— 游戏可能更换了加载方式，请按补丁头部注释排查');
        } catch (e) { }
    }, 30000);
})();
