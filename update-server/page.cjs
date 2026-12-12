'use strict';

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
function size(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KiB';
  return (bytes / 1024 ** 2).toFixed(2) + ' MiB';
}
function content(release) {
  if (!release) return `<div class="empty"><h1>暂无可下载的版本</h1><p>新版本发布后，下载链接和更新说明会出现在这里。</p><a href="/">刷新页面</a></div>`;
  const { version, publishedAt, notes, files } = release;
  const date = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', dateStyle: 'long', timeStyle: 'short', hourCycle: 'h23'
  }).format(new Date(publishedAt));
  return `<section class="hero"><div><p class="label">当前版本</p><h1>${version.startsWith('v') ? version : 'v' + version}</h1>
  <time datetime="${publishedAt}">${date} 发布 · 北京时间</time></div>
  <div class="actions">${files.map((file, i) => `<a class="${i === 0 ? 'primary' : 'secondary'}" href="${file.url}" download>
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>
  下载${file.name.endsWith('.zip') ? '压缩包 ZIP' : '脚本 JS'} <span>${size(file.bytes)}</span></a>`).join('')}</div></section>
  <section class="changes"><h2>更新说明</h2><p>${escapeHtml(notes.trim()) || '此版本未附更新说明。'}</p></section>
  <details><summary>核对文件大小与 SHA-256</summary><div>${files.map(f => `<p>${f.name.endsWith('.zip') ? '压缩包 ZIP' : '脚本 JS'}　${f.bytes.toLocaleString('zh-CN')} 字节</p><code>${f.sha256}</code>`).join('')}</div></details>
  <footer><span>下载后请按发布者的说明手动更新。</span><a href="/manifest.json">查看版本清单</a></footer>`;
}
module.exports = function render(release) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="dark"><title>小抄 · 版本下载</title>
  <style>
  *{box-sizing:border-box}body{margin:0;background:#181622;color:#f3edf9;font:16px/1.75 system-ui,"Microsoft YaHei UI","PingFang SC",sans-serif}
  main{max-width:916px;margin:0 auto;padding:clamp(34px,8vh,86px) 32px 40px}header,footer,header b,.actions a,.hero,summary{display:flex;align-items:center}
  header{gap:15px;color:#d5c4e4;border-bottom:1px solid #423a51;padding-bottom:20px}header b{gap:12px;font-size:20px;color:#ead5a0;letter-spacing:.08em}header b:after{content:"";height:19px;border-right:1px solid #655875;margin-left:5px}
  .hero,footer{justify-content:space-between;gap:28px}.hero{padding:50px 0}.hero>div:first-child{min-width:0}.actions{display:grid;gap:8px;min-width:264px}
  h1,h2,p{margin:0}h1{font:650 clamp(36px,5.6vw,58px)/1.25 system-ui,sans-serif;letter-spacing:-.025em;overflow-wrap:anywhere;margin:4px 0 10px;font-variant-numeric:tabular-nums}
  .label,h2{color:#ead5a0;font-weight:600}h2{font-size:18px;margin-bottom:10px}.label,time,footer{font-size:14px}time,footer{color:#bdb4ce}
  a{color:#d4b6f3;text-underline-offset:4px}a:hover{color:#f5e5ff}a:focus-visible,summary:focus-visible{outline:3px solid #c4a7e7;outline-offset:4px}
  .actions a{padding:11px 16px;gap:9px;font-weight:600;border-radius:8px;text-decoration:none;transition:filter .16s,transform .12s;font-size:16px;line-height:1.6}
  .actions span{margin-left:auto;font-size:14px;font-weight:500}.primary{background:#ead5a0;color:#261e2c}.primary:hover{color:#261e2c;filter:brightness(1.09)}.secondary{color:#e8daff;background:#30293f}.secondary:hover{background:#413452}.actions a:active{transform:translateY(2px)}
  .changes,details{border-top:1px solid #423a51}.changes{padding:28px 0 32px}.changes p{white-space:pre-wrap;overflow-wrap:anywhere;color:#e2dced}
  details{border-bottom:1px solid #423a51}summary{gap:10px;cursor:pointer;padding:17px 0;color:#ccbbdf;font-size:15px;list-style:none}summary::-webkit-details-marker{display:none}summary:before{content:"";width:7px;height:7px;margin:0 5px 0 2px;border:solid #c4a7e7;border-width:0 2px 2px 0;transform:rotate(-45deg);transition:transform .16s}details[open] summary:before{transform:rotate(45deg)}
  details:not([open])>div{display:none}details div{padding:0 0 12px}details p{font-size:14px}code{display:block;margin:5px 0 16px;overflow-wrap:anywhere;color:#cdbfdf;font:14px/1.65 Consolas,monospace;user-select:all}footer{flex-wrap:wrap;gap:10px;padding-top:21px}.empty{padding:56px 0}.empty h1{font-weight:600;font-size:30px;line-height:1.45}.empty p{margin:14px 0 20px;color:#cec3db}
  @media(max-width:670px){main{padding:28px 22px 36px}.hero{flex-direction:column;align-items:stretch;padding:30px 0;gap:22px}.actions{min-width:0}.actions a{padding:12px;flex-wrap:wrap}.changes{padding:22px 0}header{padding-bottom:15px}.empty{padding-top:36px}.empty h1{font-size:24px}}
  @media(prefers-reduced-motion:no-preference){.hero,.empty,details[open] div{animation:arrive .2s ease-out}@keyframes arrive{from{opacity:.6;transform:translateY(4px)}}}@media(prefers-reduced-motion:reduce){*{transition:none!important}}
  </style></head><body><main><header><b><svg width="27" height="30" viewBox="0 0 27 30" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none" aria-hidden="true"><rect x="3" y="4" width="19" height="23" rx="2"/><path d="M8 4v23M1 10h4M1 16h4M1 22h4M12 10h6M12 15h4M25 7v16"/></svg>小抄</b>版本下载</header>${content(release)}</main></body></html>`;
};
