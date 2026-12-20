# Vela Windows installer

Vela installs under `%LOCALAPPDATA%\Programs\Vela` and registers a Start menu shortcut and a per-user uninstall entry. The final page offers to open Vela and create a desktop shortcut. Silent installation uses `/S` and skips both prompts. The installer and uninstaller only change the current user's files and HKCU registration. Both leave `%APPDATA%\Vela` intact so that server profiles and SSH host fingerprints survive updates or removal.

Passwords saved by explicit opt-in are kept in Windows Credential Manager. Updates and uninstall preserve them. Clear individual passwords in the connection dialog before uninstalling to remove the credentials.

## Launch and updates

The website can link to `vela://open`. Setup registers the `vela` scheme in `HKCU\Software\Classes` when available. Its command is always the quoted absolute path to Vela.exe followed by the literal argument `--open`. The handler forwards no URL, hostname, file or command. An existing third-party handler is left in place. Uninstall only removes Vela's own protocol values after checking ownership and the command.

Save changes and finish transfers before updating. Run the new setup directly over the previous installation. An interactive update or uninstall can request a graceful exit through `--shutdown-for-update` when the current installation has registered that capability. The user can decline. Silent mode leaves running instances alone. With 0.1.0, use Settings → Exit Vela first. Closing just the browser window can leave that release running for about four minutes. A locked executable prevents replacement and can be retried. Each replacement is staged under a unique temporary name and moved into place on the same volume. This provides per-file atomicity only. No process is terminated by name.

## Build

Start from the source root containing `web`, `native` and `installer`. Prepare the bundled Web UI, `dist/Vela.exe`, `dist/NOTICE.txt` and the supplied `assets/vela.ico`. Use a Go version compatible with `native/go.mod`, Node.js, npm and Python 3.

On Linux x86-64, run the following commands after building the application.

```sh
bash installer/build.sh
```

The script uses installed NSIS if available. Otherwise it fetches two pinned NSIS 3.11 packages from Debian, checks SHA-256 and unpacks them in the user cache. That fallback requires curl, sha256sum and dpkg-deb. Set `MAKENSIS` to select an installed compiler.

On Windows x64, install NSIS 3.11 or later. Run these commands in PowerShell to build the Web UI, the Windows application, then its installer.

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

Adjust the compiler path if needed. The output is `../out/Vela-Setup-0.4.8-x64.exe`. The setup uses the amd64 Unicode stub if available, with a Unicode x86 stub fallback for NSIS packages that ship only that runtime. The application payload always targets x64.

## Test

`verify.py` checks the unsigned installer's internal CRC, per-user execution manifest, exact app and notice contents, x64 architecture, language strings, constant launch command, upgrade marker and uninstaller instructions. Run it before Authenticode signing. In a disposable Windows user profile, `installer/smoke.ps1` exercises silent install, a simulated locked legacy upgrade, reinstall, file hashes, shortcuts, URL registration, preservation of settings and unrelated values, and removal. It stops if it finds a prior installation or shortcut. Test the interactive wizard separately, including launch from the finished setup, opening `vela://open` twice, declining and accepting an active update, and connecting to a disposable SSH host.
