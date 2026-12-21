# Vela 0.4.8 验证记录

## GitHub Pages · r7

[官网](https://liyangalbert.github.io/Vela/)与[离线网页](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.8/Vela-Web-0.4.8-r7.html)使用五枚跟随主题的蓝色分层图标。检查了浅色与深色显示、手机与平板布局、离线部署预览。31 项 Node 测试通过。

单文件网页共 7,259,422 字节，[SHA-256](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.8/Vela-Web-0.4.8-r7.sha256) 为 `90b8a32f52e32ed9c8de0c4696fdbbceb6f1984740d8a369b21799a6b77aedbe`。Windows 安装包保持不变。

## 历史网页 r6

[官网](https://liyangalbert.github.io/Vela/)与[离线网页](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.8/Vela-Web-0.4.8-r6.html)内嵌五枚 SVG 图标。构建检查覆盖图标完整性、ID 唯一性和本地引用。

在 Chromium 中检查了浅色与深色主题、窄屏布局、三个功能预览入口和交付规范弹窗。31 项 Node 测试通过。

单文件网页共 7,262,668 字节，[SHA-256](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.8/Vela-Web-0.4.8-r6.sha256) 为 `ac9643fe4caac3ecadbc775a2679c9fa1a58d194f99488d20f19c861072b721c`。Windows 安装包保持不变。

## 历史网页 r5

[官网](https://liyangalbert.github.io/Vela/)与[离线网页](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.8/Vela-Web-0.4.8-r5.html)的层叠背景随主题重新绘制。首次打开跟随系统，手动选择后记住偏好。导航、启动按钮及资源卡片的图文间距随屏幕宽度调整。

在 Chromium 中验证了主题切换与刷新后的显示，检查了 320、390、721、801、1021 和 1363 像素宽度下的排版。31 项 Node 测试通过。在线和离线版本的脚本策略、示例 ZIP、安装包及 15 张预览图均通过校验。

单文件网页共 7,258,386 字节，[SHA-256](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.8/Vela-Web-0.4.8-r5.sha256) 为 `ad93f5964105696c9177b09c72e4f2d58fd8dcea27767badaba2c1b1690de208`。安装包仍为 0.4.8。

## 历史网页 r3

[离线网页](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.8/Vela-Web-0.4.8-r3.html)使用深蓝色背景，保留工作台唤起、界面预览、规范复制与示例下载。网页不再接收或解析用户 ZIP。项目导入在本机工作台进行。

单文件网页共 7,257,100 字节，[SHA-256](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.8/Vela-Web-0.4.8-r3.sha256) 为 `d7e424ebb6f81422b698073cd74be1586c3bc9ae26ac41a66f3824fc40b0e3bc`。安装包与原版一致。运行 `node portal/check.mjs` 可检查网页内容、脚本策略、安装包与预览资源。

## 历史网页 r2

[离线网页](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.8/Vela-Web-0.4.8-r2.html) 共 7,299,040 字节。[SHA-256](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.8/Vela-Web-0.4.8-r2.sha256) 为 `473f3830c21f16c8c5cec404c81953a783a044529ab6349a945585fe971d676a`。内嵌安装包沿用原版。

- 运行 `node portal/check.mjs` 核对在线版和单文件版的脚本策略、示例 ZIP、安装包和 15 张截图。31 项 Node 测试通过。
- 在 Chromium 预览环境检查主题切换、窄屏布局、预览翻页与放大、规范复制、示例检查和安装包下载。未在 Windows 真机复测安装、协议唤起或 SSH 连接。

## 原始发布

以下数据对应 [v0.4.8 原始文件](https://github.com/LiyangAlbert/Vela/releases/tag/v0.4.8)。自行构建的文件请单独校验。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| Vela-Setup-0.4.8-x64.exe | 3,014,568 | `b9a8aff9210d4e843f865030ff98c28ca918db5c5337d56d7493a52a1026305c` |
| Vela.exe | 7,941,632 | `3da0cca5098d1a207273b729f65d2cc0a2500897f550d17517a14ad8c8597813` |
| Vela-Web-0.4.8.html | 7,287,177 | `d4742bb1c2001d8cec09a06b274a6952ad83b31fde4119524f6678162e80598c` |

在下载目录用 PowerShell 执行 `Get-FileHash .\Vela-Setup-0.4.8-x64.exe -Algorithm SHA256`。安装包未做 Authenticode 签名，校验摘要不能证明发布者身份。

### 原版测试范围

- **构建**　Go 1.26.12 交叉编译，NSIS 3.11 打包。检查了安装器 CRC、用户权限、x64 主程序、许可文件、协议命令和卸载数据。原网页及离线 HTML 内嵌安装包与独立文件一致，CSP 脚本摘要和 15 张预览图通过检查。
- **回归**　31 项 Node 测试、21 项 Go 顶层测试（含竞态检测）和 8 个浏览器回归脚本通过。覆盖部署、环境、文件、Git、监控、专注模式和终端。Linux / Windows 目标的 `go vet` 及 `go mod verify` 通过。
- **登录**　使用回环 SSH、内存凭据库和模拟 RPC 测试保存、重连、更换、清除及异常回退，检查配置、响应和浏览器存储中的密码泄露风险。Chromium 检查了深浅主题、图标和 24 种登录布局组合。
- **断连**　在 Linux 回环 OpenSSH 上强制关闭连接器并重新登录，任务继续写入结果，命令只执行一次。并行任务测试核对了日志、环境和退出码，停止其中一项后另一项正常完成。

**未验证范围**　Windows 专用测试仅完成交叉编译。未在 Windows 真机测试凭据管理器、安装、覆盖升级、协议唤起、卸载及高对比度模式。未在 Firefox 复测，未连接用户服务器或在用户 GPU 上训练。

## 如何复测

按[安装器说明](installer/README.md)构建工作台后，在 Linux 仓库根目录运行。后两项需非 root 用户、OpenSSH 服务端、`ssh-keygen`、Python Playwright 与 Chromium。

```sh
node --test tests/*.mjs
(cd native && go test -buildvcs=false -race ./...)
VELA_LOOPBACK_SSH=1 node tests/ssh_disconnect.mjs
VELA_LOOPBACK_SSH=1 python3 tests/focus_loopback.py
```

Windows 凭据测试请使用独立测试账户，在 `native/` 的 PowerShell 中设置 `$env:VELA_TEST_CREDENTIALS="1"`，再执行 `go test -buildvcs=false -run TestWinCredential -count=1 .`。安装和卸载测试见[安装器说明](installer/README.md)。
