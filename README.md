# Vela

面向远程实验的 Windows 工作台。通过 SSH 连接 Linux 服务器，管理项目、部署代码，断开后可重连查看后台任务与结果。

[Vela 官网](https://liyangalbert.github.io/Vela/) · [离线网页](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.9/Vela-Web-0.4.9.html) · [Windows 安装包](https://github.com/LiyangAlbert/Vela/releases/download/v0.4.9/Vela-Setup-0.4.9-x64.exe) · [运行接口](RUNTIME.md) · [文件校验](VALIDATION.md)

## 首次连接

1. 在 Windows 10 / 11 x64 打开官网或离线 HTML，选择「安装与更新」。安装包尚未签名，请核对来源与校验值。从旧版升级时，保存编辑、结束传输并退出 Vela，再运行安装包。
2. 点击「打开工作台」，允许浏览器唤起 Vela，也可从开始菜单启动。SSH 和文件传输由本机工作台处理，远端启用 SSH 与 SFTP 即可连接，无需安装 Vela。
3. 添加低权限账号，向管理员核对主机指纹。选择可写的项目目录，在「运行环境」绑定 venv 或 Conda。训练多视图模型可选「MVML 训练」预设。

## 部署与调试

- **交付**　点击「复制项目说明」，检查目录、解释器和依赖后发给模型。请模型按规范返回完整 ZIP。
- **运行**　把 ZIP 拖入工作台的「模型协作」，审核源码和启动命令，按需安装依赖，再点「部署并运行」。可先试用 [CPU 示例](assets/Vela-Quickstart.zip) 或 [MVML 示例](examples/mvml/)。
- **反馈**　确认服务器已启动后台任务后即可断开。重连同一项目，在「运行记录」查看日志、指标和图表，点击「复制反馈」。
- **监控**　在「资源监控」查看多卡负载，展开设备后移动鼠标或按方向键，可对照同一时刻的 GPU 利用率和显存占用。
- **调试**　在「文件与代码」保存修改，用「项目终端」交互调试。需要断开后继续运行时，在「专注模式」按 `Ctrl + Enter` 提交后台任务。

「记住密码」使用当前用户的 Windows 凭据管理器。升级和卸载会保留凭据，如需移除请先在连接窗口清除。

## 构建

仅更新网页时，安装 Node.js 22+，将同版安装包放入仓库上一级的 `out/` 目录，在仓库根目录执行以下命令。

```sh
npm ci
(cd portal && node build.mjs && node check.mjs)
```

静态网页生成在 `portal/dist/`，单文件网页生成在 `../out/`。工作台和安装包的构建步骤见[安装器说明](installer/README.md)。
