# SGSOLxiaochao · 三国杀 OL 小抄

Windows 微端扩展，包含对局浮窗、账号管理和山河图赛季图鉴。从[发行页](https://github.com/chiaki3924/SGSOLxiaochao/releases/latest)下载所需文件。

## 安装和回退

| 下载项 | 适用场景 |
| --- | --- |
| `patch` | 已有小抄微端，更新脚本、主进程、窗口页面、窗口逻辑和图标共 5 个文件。 |
| `app` | 需要完整的 `resources/app` 资源和运行依赖。仍需兼容的 Windows 微端。 |
| `atlas` | 解压后用浏览器打开离线图鉴，无需安装微端。 |
| `server` | 可选的 Windows x64 下载服务，内含同版增量包。 |

1. 退出所有微端窗口，备份安装目录中的 `resources/app`。如果只有 `app.asar`，请先确认版本兼容性。
2. 解压 `patch` 或 `app`，将其中的 `app` 合并到 `resources` 下的同名目录，保留其他文件。不要再套一层 `app`。
3. 重启微端。需要回退时退出微端并恢复备份。

在 **工具 → 山河图赛季图鉴** 中选择 **同步并打开**。再次点击可刷新资料，浏览器中的离线页面保留生成时的快照。战法树模拟方案只保存在本机浏览器，不消耗游戏图册。

## 开发

在仓库根目录使用 Node.js 22.22.2+（22.x）、24.15+（24.x）或 26+ 和 npm。

```sh
npm ci
npm test
npm run pack:release
```

- 日常修改 [小抄源码](src/bilibili.deobf.js)。[上游原版](src/bilibili.original.js)供对照。`npm run build` 将源码和 [桥接补丁](patch/systemcontext-bridge.js) 合成 `app/bilibili.js`，不写入游戏安装目录。
- [主进程](app/main.js) 管理窗口和账号。`npm test` 覆盖浮窗、账号、图鉴和[独立下载服务](update-server/README.md)。设置 `XC_CFG_DIR` 指向本地配置表后，可追加 `npm run verify-options` 与 `npm run probe:cards`。
- `npm run pack:release` 在 Windows 上生成 `dist/` 增量包。完整资源包还需匹配的微端 `app/node_modules/`，准备好后运行 `npm run build` 和 `node tools/pack-release.cjs`。仅 `ship`、`ship:shell` 等安装命令会写入游戏目录。
- 发行包随 GitHub Release 保存。用户配置、日志、证书、游戏数据和构建产物留在本地。
