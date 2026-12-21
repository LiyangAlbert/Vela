# Vela 0.4.8 运行接口

把工作台的「项目说明」与本页一起交给模型。先核对路径、日志和源码，移除凭据、登录地址及敏感数据。

## 交付完整项目

ZIP 根目录放 `vela.json`、入口文件、完整源码、`requirements.txt` 和简短 README。说明改动、依赖、低成本验证方法、正式命令与预期产物。缺失的环境或数据请明确列出。保留原有划分、随机种子和评估口径。

```json
{
  "name": "训练自测",
  "command": "python3 -u train.py",
  "notes": "检查项目环境后运行，在输出目录查看 metrics.json 和 loss.png。"
}
```

- [清单](assets/vela.schema.json) 用 UTF-8，最多 16 KiB。版本名、单行 Bash 命令和说明分别限 128、2048、4096 字符。旧包可省略清单，运行前需核对推断出的命令。
- 使用单卷、未加密的普通 ZIP，文件名采用 UTF-8 相对路径。压缩包 ≤ 64 MiB，解压后 ≤ 128 MiB，单文件 ≤ 32 MiB，含目录最多 2048 项。
- 排除链接、密钥、`.env`、`.git`、`.vela`、虚拟环境和缓存。数据与权重另传。启动命令只运行程序，安装依赖或修改环境须另行确认。

## 任务如何运行

远程 Linux 需有 Bash、GNU 常用工具、`nohup`、`setsid` 和 `/proc`。初始化 Python 环境需 Python 3.8+ 和 venv，MVML 训练预设需 Python 3.10+。GPU 监控使用 `nvidia-smi`。

普通命令从项目根目录启动，部署命令从项目内的 `.vela/releases/<版本>/` 启动。各版本共享 SSH 账号权限和项目环境。代码通过环境变量读写文件，避免写死服务器路径。

| 变量 | 用途 |
| --- | --- |
| `VELA_PROJECT_ROOT` | 原项目的绝对路径。只读访问 `data/` 和已有的 `Index/`，后者由项目提供 |
| `VELA_JOB_ID` | 本次后台任务编号。命令、状态和日志保存在项目的 `.vela/jobs/<任务编号>/` |
| `VELA_OUTPUT_DIR` | 任务工作目录下 `outputs/<任务编号>/` 的绝对路径 |
| `PATH` | 优先使用项目绑定环境的 `bin/`。自动模式依次尝试项目 `.venv` 和系统 Python |
| `VIRTUAL_ENV` | 使用 venv 时指向该环境 |
| `CONDA_PREFIX`、`CONDA_DEFAULT_ENV` | 使用 Conda 时分别为环境路径和目录名。不会执行激活钩子 |
| `PYTHONPATH`、`MPLBACKEND` | 初始化后，普通任务的搜索路径包含 `.vela/runtime/`。绘图后端为 `Agg` |

每个后台任务独立执行，标准输入接到 `/dev/null`。逐行刷新进度，成功返回 0，失败返回非零并说明原因。命令和日志会留在服务器上，请勿写入凭据。

## 保存结果

在「运行环境」初始化后，可用以下代码验证接口。数值仅作示例，正式训练请写入实际指标。

```python
from vela_runtime import line_plot, output_path, save_metrics

loss = [0.72, 0.51, 0.36]
for epoch, value in enumerate(loss, 1):
    print(f"epoch={epoch} loss={value}", flush=True)
save_metrics({"loss": loss[-1], "epochs": len(loss)})
line_plot(loss, "loss.png")
output_path("summary.txt").write_text("OK", encoding="utf-8")
```

`output_path(name)` 接受单个文件名并返回 `Path`。`save_metrics(dict)` 写入 UTF-8 的 `metrics.json`，数值须有限。`line_plot(values, filename="plot.png")` 将非空有限数列绘成 PNG。安装 Matplotlib 后还可调用 `save_figure(fig, filename="figure.png", dpi=160)`。

未初始化时，用 `Path(os.environ.get("VELA_OUTPUT_DIR", "outputs"))` 定位输出目录，按需创建并直接写入文件。结果页可预览最多 256 KiB 的 `metrics.json`（48 个标量字段）及静态 PNG、JPEG、WebP（每张 ≤ 8 MiB，单边 ≤ 8192 像素，合计 ≤ 16,777,216 像素）。更大的文件请下载查看。

## 断连与恢复

工作台通过 `nohup` 和 `setsid` 启动后台任务。启动回执丢失时，先按原编号查记录，避免重复提交。重连同一主机、账号和项目后可查命令、目录、解释器、退出码与日志。交互终端可能随断连结束。主机重启、会话清理或资源限制也可能中止后台任务，需要恢复训练时请在代码中保存并加载检查点。
