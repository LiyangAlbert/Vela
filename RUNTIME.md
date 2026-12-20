# Vela 0.4.8 运行接口

通过「运行环境」初始化后，项目内会有一个可直接导入的 Python 模块。任务由 SSH 工作流启动，服务器无需额外的 Web 服务或开放新端口。不要向大模型提供本机服务的令牌、私钥、密码、登录地址或 SSH 配置。

## 项目结构

| 位置 | 约定 |
| --- | --- |
| `data/`、`Index/` | 通过项目根目录定位数据与原有划分。请按只读方式使用。初始化仅创建 data，Index 由项目提供 |
| `.venv/` | 该项目的 Python 环境，所有版本共用。依赖变更须由用户确认 |
| `.vela/runtime/vela_runtime.py` | 标准库运行接口。若未完成初始化，不应假定该模块存在 |
| `.vela/releases/<版本>/` | 完整代码包发布目录。部署任务从该目录启动 |
| `.vela/jobs/<任务编号>/` | 任务命令、状态与日志。不要在命令中写入凭据 |
| `outputs/<任务编号>/` | 当前工作目录下独立的输出目录。普通命令的工作目录是项目根目录，部署命令的工作目录是发布目录 |

## 任务变量

| 变量 | 取值 |
| --- | --- |
| `VELA_PROJECT_ROOT` | 连接设置中的项目根目录 |
| `VELA_OUTPUT_DIR` | 本次任务独立输出目录的绝对路径 |
| `VELA_JOB_ID` | 本次后台任务标识 |
| `MPLBACKEND` | Agg，使用非交互式绘图 |
| `PATH` | 选定的环境 bin 目录优先。自动模式依次选择项目 .venv 和服务器默认 Python |
| `VIRTUAL_ENV` | 运行 venv 时设置为对应环境目录 |
| `CONDA_PREFIX`、`CONDA_DEFAULT_ENV` | 绑定 Conda 时设置为环境目录和目录名。不会加载 activate.d 脚本 |
| `PYTHONPATH` | 安装运行库后，普通任务自动包含项目运行库目录 |

说明中附带的绝对路径供核对上下文与诊断，提交的代码要使用环境变量定位数据与结果。历史任务记录启动环境及工作目录，重新运行时请核对当前解释器。

初始化任务使用系统模式。原生终端保留账户自身的环境，使用「项目环境」可启动单独的调试终端。任务内建议先复用原有数据索引、随机种子和评估口径，日志中说明数据集与划分。

## 可运行的最小例子

下例只演示接口。真实项目请替换为实际计算的指标。

```python
from pathlib import Path
import os
from vela_runtime import line_plot, save_metrics, output_path

root = Path(os.environ["VELA_PROJECT_ROOT"])
loss = [0.72, 0.51, 0.36]
for epoch, value in enumerate(loss, start=1):
    print(f"epoch={epoch} loss={value}", flush=True)
save_metrics({"loss": loss[-1], "epochs": len(loss)})
line_plot(loss, "loss.png")
output_path("summary.txt").write_text("interface check", encoding="utf-8")
```

- `output_path(name)` 接受单个文件名并返回 pathlib.Path。
- `save_metrics(mapping)` 写入 UTF-8 的 metrics.json。推荐顶层使用清晰的数值字段，禁止 NaN 和无穷大。
- `line_plot(values, filename="plot.png")` 接受有限数值序列，使用标准库生成 PNG。
- `save_figure(fig, filename="figure.png", dpi=160)` 接收 Matplotlib Figure，要求先安装 Matplotlib。
- 尚未初始化时，使用 `Path(os.environ.get("VELA_OUTPUT_DIR", "outputs"))` 并创建需要的目录。运行成功返回 0，异常返回非零退出码，及时刷新输出。
- 结果页直接读取本次输出目录。metrics.json 预览上限为 256 KiB，最多展示 48 个标量字段。静态 PNG、JPEG、WebP 预览上限为 8 MiB，单边不超过 8192 像素，总计不超过 16777216 像素。大文件请单独下载。

## 交付 ZIP

根目录提供 UTF-8 的 vela.json、完整可运行的入口、源码、README 和依赖清单。参见 [模型交付清单](assets/vela.schema.json)。清单是给模型的推荐严格格式，工作台也兼容没有清单的旧代码包。清单文件最大为 16 KiB。程序命令作为一行 Bash 指令供用户审核，不在启动命令内安装系统软件。大数据和权重单独传输。

## 后台任务与断连

通过工作台、专注模式或部署执行的后台任务，使用 nohup 与 setsid 运行独立 Bash 进程。标准输入连接到 /dev/null，标准输出和错误流写入项目下的 .vela/jobs/<任务编号>/log。需要确认输入的程序请在交互终端调试。任务发布启动记录后才会显示为已启动。启动回执丢失时，连接器只按原编号检查记录，避免重复执行。

客户端按账号、主机指纹和项目目录隔离上次任务编号与页面偏好。重新连接后从服务器读取命令、工作目录、解释器、退出码和日志。应用不会保存训练内存或自动恢复检查点。服务器重启、作业调度策略、资源限制、注销清理或用户主动停止均可能中止进程。需要跨重启恢复训练时，项目代码应自行写入并加载检查点。
