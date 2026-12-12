# 小抄更新服务

供手动下载客户端更新，默认仅本机可访问。服务不会改动游戏文件，也不会让客户端自动更新。

## 启动

- Windows 便携包解压后双击 `start.cmd`。它优先使用包内 Node.js，已附带同版客户端增量包。
- 从源码运行需要 Node.js 22 或更高版本。在本目录执行 `node server.cjs`，无需安装依赖。首次使用时没有发布数据。
- 打开 <http://127.0.0.1:8790/> 查看下载页。按 Ctrl+C 停止服务。

## 发布和回退

在服务所在机器操作。Windows 可将 ZIP 或 JS 拖到 `publish.cmd`。以下命令在本目录运行，只有便携运行时时，将 `node` 换成 `./runtime/node.exe`。

```sh
node release.cjs publish 1.2.3 "客户端.zip" --notes "退出微端后合并覆盖"
node release.cjs list
node release.cjs verify
node release.cjs rollback 1.2.3
```

每次选择至多一个 ZIP 和一个 JS，发布后立即切换当前版本。版本号不能复用。回退前会校验文件，旧版文件仍可通过原链接下载。服务不会检查 ZIP 内部内容，发布前请检查包内文件和说明文字。

## 配置和检查

`HOST` 默认为 `127.0.0.1`，`PORT` 默认为 `8790`。服务和发布工具共用 `data/`，可用 `XC_UPDATE_DATA` 指定同一个绝对路径。迁移时一并复制数据目录。

- `/healthz` 查看服务状态。`/manifest.json` 列出当前版本、下载路径、字节数和 SHA-256，空站返回 404。
- `node check.cjs` 在临时目录中测试发布、下载、校验和回退，不读取已部署的数据。
- 服务没有访问控制。私有分发时保持回环监听，在反向代理上配置 HTTPS 和身份验证，限制全部下载路径。不要把服务目录直接设为静态站点。
