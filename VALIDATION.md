# Vela 0.4.9 验证记录

[官网](https://liyangalbert.github.io/Vela/) · [发布文件](https://github.com/LiyangAlbert/Vela/releases/tag/v0.4.9) · [上一版记录](https://github.com/LiyangAlbert/Vela/blob/8b5a31c09d1abc1e843e546ee68c706004951595/VALIDATION.md)

## 文件校验

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| Vela-Setup-0.4.9-x64.exe | 3,016,364 | `269a521fba891648eca4cf390958a4be31c470fc32d62b9e357c898f4ea349fc` |
| Vela-Web-0.4.9.html | 4,072,039 | `ae894f1f2d31c2cb402e09aafedd318e6462522f78624607c45f8b22dceae2a5` |

在 PowerShell 中运行 `Get-FileHash .\Vela-Setup-0.4.9-x64.exe -Algorithm SHA256`，对照上表或发布页的 `SHA256SUMS.txt`。安装包尚未进行 Authenticode 签名。校验值仅用于比对文件内容。

## 本版验证

- 使用 Go 1.26.12 和 NSIS 3.11 构建 Windows x64 安装包，检查安装器 CRC、用户权限、程序文件、许可、协议命令和卸载数据。
- 39 项 Node 测试、21 项 Go 顶层测试通过。Linux 和 Windows 目标的 `go vet` 通过。
- 在 Chromium 中使用模拟数据检查资源监控，覆盖八卡、单卡、混合型号、无 GPU、空闲、单项缺失和采样中断。检查了明暗主题、排序、同步游标、刷新后的选点保持和 14 组窗口尺寸。
- 检查官网与离线网页的启动链接、安装包、脚本策略和示例 ZIP。两个入口使用同一份安装包，离线网页内嵌安装包，禁用网络请求。
- 本版未在 Windows 真机执行安装、覆盖升级、卸载或浏览器唤起，也未连接真实 GPU 服务器。

## 如何复测

按[安装器说明](installer/README.md)构建工作台后，在 Linux 仓库根目录运行。后两项需非 root 用户、OpenSSH 服务端、`ssh-keygen`、Python Playwright 与 Chromium。

```sh
node --test tests/*.mjs
(cd native && go test -buildvcs=false -race ./...)
VELA_LOOPBACK_SSH=1 node tests/ssh_disconnect.mjs
VELA_LOOPBACK_SSH=1 python3 tests/focus_loopback.py
```

Windows 凭据测试请使用独立测试账户，在 `native/` 的 PowerShell 中设置 `$env:VELA_TEST_CREDENTIALS="1"`，再执行 `go test -buildvcs=false -run TestWinCredential -count=1 .`。安装和卸载测试见[安装器说明](installer/README.md)。
