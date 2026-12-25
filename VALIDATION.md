# Vela 0.5.10 发布校验

[官网](https://liyangalbert.github.io/Vela/) · [发布文件](https://github.com/LiyangAlbert/Vela/releases/tag/v0.5.10) · [SHA-256 校验清单](https://github.com/LiyangAlbert/Vela/releases/download/v0.5.10/SHA256SUMS.txt)

本版简化文件树图标。标题、文本视图切换和相关菜单共用一条圆角分支线和两个圆点。保留 0.5.9 的布局、导航逻辑和文件读取策略。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| Vela-Setup-0.5.10-x64.exe | 3,169,444 | `c4e5825071f0dda1448e1813eb76acd5c64da17b95a680c482e0d3f83b1777c0` |
| Vela-Web-0.5.10.html | 4,279,076 | `44d907c10f7f095974107e9aa237b52d7f4384a6b9c1f8c8724f825d2a213ba5` |
| Vela-Files-0.5.10.html | 817,577 | `250d9059a373713d18207c1d21355297d54c3eeae503ea905ef594562f642be6` |

- Chromium 检查浅色与深色的 20 和 15 像素图标、侧栏开合与文本模式切换。通过文件树和导航回归测试及 155 项 Node 测试。
- 已核验安装器 CRC、内嵌网页、离线入口及原版程序逻辑的一致性。Windows x64 安装包未签名，未在 Windows 真机上试装。

# Vela 0.5.9 本地构建

Windows x64 安装包未签名。离线入口内含同一安装包。文件演示使用本地模拟数据。未在 Windows 真机或外部服务器上实测。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| Vela-Setup-0.5.9-x64.exe | 3,170,104 | `3cfc5ff764f0b9d7c35e009b5d22b731fbc46ad8db375c1e0567704c1ac18693` |
| Vela-Web-0.5.9.html | 4,279,746 | `e4465972c6b8df6ff3ec82dba87663a34e47350af045f5db21c645536b69b10d` |
| Vela-Files-0.5.9.html | 818,005 | `3c46cf3242d443082e92b06062373e34f3839f61c79191efab678b198c150bfc` |

## 文件树与打开速度

用 Chromium 深色列表视图对照两个版本的离线演示，窗口为 1410 × 920。每次网页与本地桥接程序的请求模拟约 120 毫秒延迟。表中记录 5 次测试的中位数，单位为毫秒。目录有 2,403 项，首页 140 项。计时从触发点击开始，不计实际鼠标按下到松开的提前读取时间。

| 操作 | 0.5.8 | 0.5.9 |
| --- | ---: | ---: |
| 重新展开侧栏 | 56.5 | 30.2 |
| 首次打开目录至可操作 | 255.8 | 198.7 |
| 6 秒内重进目录至可操作 | 139.4 | 44.3 |
| 模拟经过 7.25 秒后重进，列表可见 | 225.8 | 26.3 |
| 同上，列表可操作 | 225.8 | 204.3 |
| 双击示例项目的 train.py 至源码可见 | 308.4 | 186.6 |

将两个演示文件放到源码目录旁的 `out` 目录，安装 Playwright 与 Chromium 后，可执行 `python3 tests/nav_benchmark.py 0.5.8 0.5.9`。小文件打开由两次网页请求合并为一次。SFTP 仍需核对元数据并读取文件，实际速度取决于服务器响应、文件大小与网络延迟。

## 回归检查

- 155 项 Node 测试通过。Go 测试含本地 SFTP、编辑器预览、复制和目录批量读取延迟对照均通过，已运行 Linux 和 Windows 目标的 `go vet`。
- `tests/nav_browser.py` 验证悬停不读取、按下只读一次、松开才跳转、迟到响应、过期列表禁止交互、强制刷新和拖放目标。复测文件树、复制和移动、工作区、传输队列、后台任务、登录和工作台。
- 已验证安装器 CRC、x64 应用与内嵌脚本、网页资源和离线入口安装包一致性。

# Vela 0.5.8 本地构建

Windows x64 安装包未签名。离线入口内含同一安装包。文件演示使用模拟数据，不连接外部服务器。未在 Windows 真机或用户服务器实测。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| Vela-Setup-0.5.8-x64.exe | 3,168,107 | `e81433f416a2fd8ea3b9d4deaccde79cdb390a16de31c8726e0f445266d28b8a` |
| Vela-Web-0.5.8.html | 4,276,568 | `bb64d1f7e3bd5cfdc8cf34bc7b35edad3e1eba5abbd05a0c48dcfe17e184a4e4` |
| Vela-Files-0.5.8.html | 812,902 | `8205111340872bd46d4a400317d6fc29825f68e73ee22e1af3b0d2eb761e49a1` |

- **目录统计**　核验类型数量、普通文件字节、语言估计、隐藏项、链接及特殊文件。模拟仅含 7 个文件夹和 1 个符号链接的目录，显示 87.5% 与 12.5%，不显示 0 B。验证切换统计口径、选择类别、取消扫描、返回当前层、复制组成，以及统计时搜索不会被迟到的扫描结果覆盖。
- **视觉与交互**　Chromium 复测浅色和深色、文件树菜单、键盘定位、右侧信息栏开关和窄屏。额外检查列表与网格在 320 至 1440 像素宽度下的表现。在 1024、1140、1340 与 1520 像素宽度下核对双栏工具区、表头、首行及底栏的垂直位置。
- **回归**　153 项 Node 测试、Go 测试、Linux 和 Windows 目标静态检查通过。复测工作台、登录、后台任务、传输队列和文件操作，核验安装器 CRC、Windows 载荷、内嵌网页及离线入口。可运行 `node --test tests/file-composition.mjs` 检查组成统计。生成应用和演示后，用 Playwright 和 Chromium 运行 `tests/files_workspace.py`、`tests/tree_browser.py` 与 `tests/explorer_browser.py`。

# Vela 0.5.7 本地构建

Windows x64 安装包未签名。离线入口内含相同安装包，文件演示仅使用可重置的本地示例。未在 Windows 真机或用户服务器上实测。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| Vela-Setup-0.5.7-x64.exe | 3,160,578 | `f1ede2698d5d973927259b0a16250c76c0d5a7696fc74077ae77129975dc893a` |
| Vela-Web-0.5.7.html | 4,265,798 | `08097807e06d246d51fa1c4df4f5bf6ff5b7f5e8787bb5eb3c2ffa9b8f471588` |
| Vela-Files-0.5.7.html | 789,427 | `105749010309fd37bcd5a55d7f16afb38f93500070094448e4c0888fb1d22b9e` |

- **同页导航**　Chromium 验证分隔条、侧栏开关、层级选择、点击目录与文件定位、分支与路径复制、文件粘贴、长文件名、明暗两种主题和窄屏。加入粘贴后立即打开右键菜单的滚动事件回归测试。
- **首次展开**　在离线演示中预先加载根目录，构造 20 个子目录、48 个文件，每次接口调用模拟 80 毫秒延迟。分别重新加载页面 5 次，展开全部的中位耗时由 0.5.6 的 1,114 毫秒降至 283 毫秒，接口请求由 20 次降至 3 次。再次展开已缓存分支不发送请求。
- **SFTP**　本地 SSH/SFTP 回环模拟每次往返增加 12 毫秒延迟，读取 8 个同级小目录。3 次中位耗时由 606.7 毫秒降至 155.3 毫秒。测试仅反映此场景，多文件单目录仍需服务端枚举。在 `native` 目录执行 `VELA_TREE_LATENCY=1 go test -count=1 -v -run TestTree ./...` 可复测。
- **功能与构建**　149 项 Node 测试、Go 测试、Linux 与 Windows 目标静态检查通过。复测双栏、后台复制、传输队列、工作台与登录页，核验嵌入资源、安装包 CRC 与离线网页一致性。文件树单元测试可运行 `node --test tests/file-tree-model.mjs tests/tree-reader.mjs`。构建应用和演示后运行 `python3 tests/tree_browser.py` 与 `python3 tests/explorer_browser.py`。

# Vela 0.5.6 本地构建

Windows x64 安装包 `Vela-Setup-0.5.6-x64.exe` 共 3,151,517 字节，未签名。SHA-256 为 `99a50d80e1b99cff4af5eef62b4faaa7f92e1efdd3a8b5fdb22e8b5b94fac905`。离线入口 `Vela-Web-0.5.6.html` 内含同一安装包，网页 SHA-256 为 `b5ed68eaaf24017919bd5ca475db1fed8adf17c0ca997e0133248dedaeabc482`。

- **浏览与复制**　通过 Chromium 验证应用内文件树、按层展开、右键单独查看子目录、路径和分支复制、隐藏项切换、跳转定位与文件粘贴。测试使用本地模拟接口。另在独立演示中读取 Chromium 剪贴板，确认复制结果与文本视图逐字一致，完整保留长文件名，未读取文件正文。
- **显示与性能**　在列表、网格、双栏与文件树内复测宽度变化、中文名称和复合扩展名，覆盖浅色、深色和窄屏。模拟 3,400 个同级文件，确认最多显示 3,000 个子项，首尾和屏幕外条目可复制，并带清单不完整提示。层级、目录读取次数和隐藏项范围见 README。
- **回归与打包**　135 项 Node 测试、Go 测试、Linux 与 Windows 目标静态检查通过。复测文件删除、队列、后台复制、工作台和登录界面。核对了内嵌工作台资源、安装器 CRC、卸载程序及离线网页。未在 Windows 真机或用户服务器实测。
- **独立演示**　`Vela-Files-0.5.6.html` 的 SHA-256 为 `8ef1f0336abfaa92785f5a7f429238255b55737158869f0687d005940db0edf9`。操作仅影响内存中的示例数据，刷新即可还原。

在项目根目录运行 `node --test tests/file-name.mjs tests/file-tree-model.mjs`。使用 `npm run build` 和 `node tests/build-preview.mjs` 构建后，运行 `python3 tests/tree_browser.py` 及 `python3 tests/explorer_browser.py`。浏览器测试需要 Playwright 和 Chromium。

# Vela 0.5.5 本地构建

Windows x64 安装包 `Vela-Setup-0.5.5-x64.exe` 共 3,143,506 字节，未签名。SHA-256 为 `b03aa0b68d3ca013aed738f7fe61101da3739b2671266eee23c76269f32be277`。离线入口 `Vela-Web-0.5.5.html` 内含同一安装包，网页 SHA-256 为 `2a8f45cb78ac733a90795254a8954751c56d9d3b7888dfe61052f16a9f554869`。

- **递归删除**　在 Linux 回环 SSH/SFTP 中复现旧操作删除非空 `index` 失败。新操作通过 529 项分批测试，包含隐藏目录、中文路径、普通文件和符号链接。指向外部文件的链接和循环链接均只移除链接本身。对取消、目录变更、断线、重复提交、无 Python 和受限 SFTP 单独测试。用临时文件验证硬链接和挂载边界检查，挂载标识变化用测试替身模拟。
- **交互**　Chromium 连接模拟接口，覆盖工具栏、右键菜单和 Delete 键。验证清点、取消、确认后复核、部分失败后刷新、浅色和深色、窄屏、双栏和传输队列。独立演示 `Vela-Files-0.5.5.html` 的 SHA-256 为 `39f2dee3e9bc03a836d179c40bad371ad55c3a9635e171b79dbc51db702b058f`，仅操作内存中的示例文件。实测在演示中改名并删除嵌套的 `index`，同级 `train.py` 仍在。刷新演示即可重置。
- **回归与构建**　122 项 Node 测试、Go 测试、Linux 与 Windows 目标的 Go 静态检查通过。复测后台复制、断线重连、登录和工作台。已核对安装器 CRC、内嵌应用和脚本、卸载程序、离线网页内的安装包。未在 Windows 真机或用户服务器上测试。
- **复测**　构建后在项目根目录运行 `node --test tests/delete-plan.mjs`、`python3 tests/delete_helper.py` 和 `python3 tests/explorer_browser.py`。在 `native` 中运行 `VELA_COPY_INTEGRATION=1 go test -count=1 -v ./...`。浏览器测试需要 Playwright 和 Chromium。

删除为前台操作。确认后请保持连接并避免并发写入。停止和断线无法撤销已经执行的删除，若进度回执丢失，请先刷新。仅 SFTP 模式下部分挂载边界无法被可靠识别，切勿对包含其他挂载点的目录执行递归删除。

# Vela 0.5.4 本地构建

Windows x64 安装包 `Vela-Setup-0.5.4-x64.exe` 共 3,131,725 字节，未签名。SHA-256 为 `0cec9ea30c7701246e37190db1a0e60b202b94bf0f7aa891cba955e6020792b0`。离线入口 `Vela-Web-0.5.4.html` 内含同一安装包，网页 SHA-256 为 `b7d19190dc6dc94891d83719473d58d9b9641fb14ae33bb23cc7f41cfaf4950e`。

- **文件工作区**　在 Chromium 和模拟接口中验证双栏比较、交换路径、拖放、上传到目标栏、复制和移动、批量重命名预检以及冲突时不写入。另测 CSV 表格及原文切换、日志首尾、扩展名组合筛选、浅色与深色和窄窗口布局。列表缺失或已截断时停用目录比较。
- **回归与打包**　115 项 Node 测试、Go 测试与 Linux、Windows 目标静态检查通过。回环 SSH/SFTP 复测后台任务断开、重连和进度控制。核对安装器 CRC、内嵌应用、卸载程序以及离线入口内的安装包。没有在 Windows 真机或用户服务器上测试。
- **独立演示**　`Vela-Files-0.5.4.html` 的 SHA-256 为 `e53a3070dd9d4c0e13c09193ff2902d7047fd2451e14161dd5bfa0b16163f747`。示例目录仅存于内存，刷新即重置。该演示不连接服务器，无法验证远端性能。运行 `node tests/build-preview.mjs` 后，安装 Playwright 和 Chromium，可运行 `python3 tests/files_workspace.py` 复测演示。运行 `npm run build` 后可运行 `python3 tests/explorer_browser.py` 复测工作台。

# Vela 0.5.3 本地构建

Windows x64 安装包 `Vela-Setup-0.5.3-x64.exe` 共 3,111,332 字节，未签名。SHA-256 为 `060ce948508ed3975427c9366800364c42de2cc5a763bf55e3b8b0966eb63e3d`。离线入口 `Vela-Web-0.5.3.html` 共 4,200,138 字节，内含同一份安装包，网页 SHA-256 为 `c3fe3a2657d2efa70b1d49e8dba88555855a007363db94a226371e22395d0ce9`。

- **断开和重连**　在 Linux 回环 SSH/SFTP 测试中刻意放慢复制，断开 SSH 后经过 2 秒，已复制的数据从 512 KiB 增至 3 MiB。用新连接暂停、恢复并取消，52 个源文件全部保留。此测试只验证断开期间任务能继续执行。另行核对了复制、校验后移动和同盘直接移动的结果。
- **异常处理**　验证提交回执丢失、重复提交、目标同名、符号链接、排队和意外终止。后台进程被终止后，重连时显示中断，保留记录供核对。跨盘移动涉及分别保存目标和清理原件两个步骤，意外中断后请先检查两边的文件。
- **界面与构建**　通过 105 项 Node 测试、Go 测试和 Linux、Windows 目标的 Go 静态检查。使用 Chromium 和模拟接口验证重新打开工作台后恢复进度、保持暂停、查看完成结果与移除记录。复测文件管理、前台传输、登录和工作台。核对安装器 CRC、内嵌程序、工作台资源和离线网页中的安装包。

在 Linux 源码根目录运行 `python3 tests/background_copy.py`，安装 Playwright 和 Chromium 后运行 `python3 tests/background_browser.py`。在 `native` 目录运行 `VELA_COPY_INTEGRATION=1 go test -count=1 -v ./...` 复测回环传输。未在 Windows 真机或用户服务器测试。若远端系统会在注销时终止用户进程，或服务器重启，任务可能中断，Vela 不会自动重新提交。

# Vela 0.5.2 本地构建

Windows x64 安装包 `Vela-Setup-0.5.2-x64.exe` 共 3,079,824 字节，未签名。SHA-256 为 `99d7b65ab6943ce059a71b28b08bcedc8272888c9434ed51a1985852f015b5a1`。离线入口 `Vela-Web-0.5.2.html` 内含同一份安装包，网页 SHA-256 为 `b4e8c731ac8a40da79a151379625025d64cabb0aec6c141a75555e71dead3fd6`。

- **服务器内复制**　在 Linux 上用 Node 运行工作台的文件操作模块，通过 Go 桥接、回环 SSH/SFTP 和随安装包内嵌的临时程序，复制 527 个合成文件，共 6451.10 MiB。源目录与目标目录在同一文件系统。本次从启动 Node 到完成复制、逐字节校验、保存和退出共 27.75 秒。计时后再用独立程序逻辑逐个比较，527 个文件内容均相同。SFTP 请求与回复共 5,143 字节，用于路径和目录检查。该数字不含 SSH 控制消息、脚本和协议开销。运行耗时受文件系统、缓存、磁盘与网络时延影响。
- **跨盘与异常处理**　两个独立文件系统间测试了 527 个文件共 131.75 MiB 的复制、取消与校验后移动。另测同名冲突、拒绝执行、目录验证失败、源文件改写和断连。快速通道仅在启动检查期间允许回退。校验或保存时出错不会重新发起复制。
- **构建与交互**　94 项 Node 测试、Go 测试、Linux 和 Windows 目标静态检查通过。通过 Chromium 和模拟接口测试传输方式标记、暂停与恢复、传输队列、发布应答丢失和窄窗口。核对安装器 CRC、清单、许可、卸载程序、内嵌程序和网页、离线入口中的安装包。未在 Windows 真机或用户服务器上实测。

在 Linux 的 `native` 目录执行 `VELA_COPY_INTEGRATION=1 go test -run TestFastWeb -count=1 -v` 可复测跨盘路径。需 Node.js 22+、Python 3 和有至少 160 MiB 可用空间的 `/dev/shm`。另设 `VELA_COPY_LARGE=1` 可复测同一文件系统的 6.3 GiB 复制，请将 `TMPDIR` 指向可用空间至少 15 GiB 的临时目录。

# Vela 0.5.1 本地构建

Windows x64 安装包 `Vela-Setup-0.5.1-x64.exe` 共 3,067,483 字节，未签名。SHA-256 为 `4d8c8a3ac6f1f6b228fff65901412631c517c53b05f11bbe1cce68391bcfb1ec`。离线入口 `Vela-Web-0.5.1.html` 内含同一份安装包，网页 SHA-256 为 `f38681a86b9661c8072ac8cb9fdd622485aa7cab2d2e8202bb9b3a041f66c672`。

- **跨文件系统移动**　在两个独立文件系统的临时目录间，通过本地 SSH/SFTP 复现直接改名失败。验证保留原件、校验后移动、取消、目标冲突和复制中断。另以 5 MiB + 234 字节及 8 MiB 文件，验证目标发布后源文件发生等长、同秒改写时的复核行为。测试覆盖首尾和分块边界两侧的单字节改写。
- **回归测试**　87 项 Node 测试、Go 测试、Linux 与 Windows 目标的 Go 静态检查通过。使用 Chromium 和模拟 SFTP 复测剪切粘贴、跨盘对话框、重命名、多选、上传、下载与传输队列。核对安装器 CRC、清单、卸载程序、内嵌 JS/CSS 与离线网页中的安装包。
- **使用限制**　未在 Windows 真机或用户服务器上测试。SFTP 无法阻止其他程序并发改写，移动前请停止写入。跨文件系统的复制和清理无法作为单次原子操作完成。若中途断开，先核对两边的文件及其内容，再决定下一步。

# Vela 0.5.0 本地构建

Windows x64 安装包 `Vela-Setup-0.5.0-x64.exe` 共 3,046,099 字节，未签名。SHA-256 为 `dd9a476c32707619168a4641131ee16bc658eca529277e689121d885dd34f36f`。离线入口 `Vela-Web-0.5.0.html` 内含同一份安装包，网页 SHA-256 为 `ff5c88b6d036eb0efc17f793e4f7d61668c5e17c37a590182107c13b5fd29aa7`。

- **构建**　核对安装器 CRC、清单、许可、协议命令、卸载程序、内嵌 JS/CSS 及离线入口。Go 模块、单元测试、Linux 与 Windows 目标静态检查通过。
- **文件操作**　77 项 Node 测试通过。使用隔离的本地 SSH/SFTP 实测复制、移动、冲突、链接拒绝与取消清理。在 Chromium 中使用模拟 SFTP 测试 20,000 项目录的翻页、筛选与多选、中文路径、空目录、文件夹选择与拖放、剪贴板、本地保存和 ZIP 下载。另以 129 MiB 模拟数据验证浏览器临时磁盘下载，校验 ZIP 内容与 CRC。
- **界面**　11 组 Chromium 测试通过，包括文件管理、传输队列、工作台、终端、登录与凭据、模型协作、环境、命令、GPU 和资源监控。离线演示另行检查复制、移动、主题、编辑及 ZIP 下载。未在 Windows 真机安装，未用 Firefox 或用户的远程服务器实测。

安装 Python Playwright 及 Chromium 后，可以在项目根目录执行 `python3 tests/explorer_browser.py` 和 `python3 tests/queue_browser.py`。文件操作测试使用模拟数据。原生测试在 `native` 目录执行 `go test ./...`。

# Vela 0.4.12 本地构建

Windows x64 安装包 `Vela-Setup-0.4.12-x64.exe` 共 3,026,549 字节，未签名。SHA-256 为 `2a6337655b019d9ca632a130dc39f4f2cbb7a3938d9f246d8368d150d3475485`。官网与公开发行版未变更。

- 通过安装器结构、CRC、应用内嵌前端资源核对，47 项 Node 测试，Go 测试与 Linux、Windows 两个目标的 Go 静态检查。
- 使用构建后的前端和模拟 SFTP 响应，复测进度与估时、停止写入后隐藏估时、上传与下载同时进行、零字节文件、出错与复制路径、单项取消、44 项批量任务、分批显示及清空记录。另复测了深浅色、窄窗口布局、模型协作、资源监控、GPU 进程与工作台。
- 传输测试可运行 `node --test tests/transfer.mjs tests/transfer-stats.mjs`。安装 Python Playwright 和 Chromium 后可运行 `python3 tests/queue_browser.py`。未在 Windows 真机安装或使用真实服务器测量传输性能。

# Vela 0.4.11 本地构建

Windows x64 安装包 `Vela-Setup-0.4.11-x64.exe` 共 3,021,055 字节，未签名。SHA-256 为 `b16196afe40f09c16c8430b05f07d5af813b63774f6c4d00d3962d9a4c8d0a3d`。官网和已发布的安装包仍为原版。

- 通过安装包结构及嵌入资源校验、40 项 Node 测试、Go 测试和 Linux、Windows 两个目标的 Go 静态检查。
- Linux 采集测试使用模拟的 nvidia-smi 输出和本地临时进程，核对工作目录、长进程名、多卡映射、显存以及查询失败时的状态。
- 使用安装包内的前端资源与模拟 SSH 响应验证浏览器中的进程视图、多卡趋势、剪贴板和模型协作。未在 Windows 真机安装或连接实体 GPU。

复测进程视图时可执行 `node --test tests/gpu-processes.mjs`。安装 Python Playwright 和 Chromium 后可执行 `python3 tests/gpu_browser.py` 和 `python3 tests/monitor_browser.py`。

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
