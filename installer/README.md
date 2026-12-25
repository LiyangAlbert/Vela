# Windows 安装器

安装到当前用户的 `%LOCALAPPDATA%\Programs\Vela`，写入开始菜单和卸载项。静默安装使用 `/S`，跳过启动和桌面快捷方式提示。

- **升级与卸载**　先保存编辑、完成传输。交互安装可请求旧版正常退出，静默模式需自行退出。0.1.0 请从工作台设置退出。安装器按文件替换，遇到锁定时可重试。
- **数据保留**　配置和主机指纹保留在 `%APPDATA%\Vela`。如需删除 Windows 凭据管理器中的密码，请在卸载前从连接窗口清除。
- **网页唤起**　若 `vela` 协议可用，注册到 `HKCU\Software\Classes`。`vela://open` 仅以固定参数 `--open` 启动工作台，不转发网址、主机或命令。保留第三方注册项。

## 构建

从仓库根目录执行。需要 Node.js 22+、Go 1.26、Python 3 和 NSIS 3.11。产物位于 `../out/Vela-Setup-0.5.10-x64.exe`。

### Linux x64

```sh
npm ci
(cd native && go mod download && go mod verify)
npm run build
(cd native && GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags='-s -w -H=windowsgui' -o ../dist/Vela.exe .)
bash installer/build.sh
```

可用 `MAKENSIS` 指定编译器。缺少本地 NSIS 时，脚本使用 `curl`、`sha256sum` 和 `dpkg-deb` 下载并校验固定版本的 Debian 包。

### Windows x64 · PowerShell

按需调整 NSIS 路径。

```powershell
npm ci
Push-Location native
go mod download
Pop-Location
node build.mjs
Push-Location native
$env:CGO_ENABLED = '0'
$env:GOARCH = 'amd64'
go build -buildvcs=false -trimpath -ldflags '-s -w -H=windowsgui' -o ..\dist\Vela.exe .
Pop-Location
New-Item -ItemType Directory -Force ..\out | Out-Null
Push-Location installer
& "${env:ProgramFiles(x86)}\NSIS\makensis.exe" /WX /INPUTCHARSET UTF8 Vela.nsi
if ($LASTEXITCODE -ne 0) { throw 'NSIS build failed' }
python verify.py
Pop-Location
```

## 核验

签名前运行 `verify.py`，检查 CRC、用户权限、x64 文件、许可、协议命令及卸载指令。在没有旧版安装和快捷方式的独立 Windows 测试账户运行 `installer/smoke.ps1`，验证静默安装、文件锁定、重复安装、配置保留和卸载。另行检查安装向导、协议唤起、运行中升级和 SSH 登录。
