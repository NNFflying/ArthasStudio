# P4 验收记录 · JFR 记录管理与 Profiler 性能分析

> 验收环境：Arthas **4.3.6** · JDK **21.0.12.1** · Windows 11 · 演示 JVM `p0/demo-app/target/demo-app.jar`（PID 18736）· Tauri 2 调试版（rustc 1.100.1 GNU + GCC 16.2.0）
> 验证方式：真实桌面窗口 + WebView2 远程调试（CDP）操作页面并与真实 Arthas HTTP API 交互，逐项核对 DOM 文本、状态、等效命令与截图；全程控制台 **0 error / 0 exception**。

## 1. 交付模块

| 模块 | 文件 | 能力 |
| --- | --- | --- |
| P4 工具层 | `lib/p4.ts` | jfr start/dump/stop 命令构建与输出解析（Started recording N / Recording 表格 / Stop|Dump recording N + 输出路径）、profiler start/stop/status 命令构建、错误提取、collapsed 折叠栈解析与火焰树构建、Markdown 热点解析 |
| 性能分析页面 | `pages/ProfilerPage.tsx` | JFR 记录页签：start/dump/stop 模式切换、活跃记录表（ID/名称/时长/状态/填入 dump|stop）、jfr 输出、`arthas-output/` 静态产物下载；Profiler 页签：事件（cpu/wall/alloc/lock…）、采样间隔、时长、输出格式（html/flamegraph/flat/traces/collapsed/tree/jfr/md）、输出文件、-I/-X、-t/--all-user/--norm/-s/--total、启动/停止生成报告/检查状态；collapsed 内置火焰图（调用树热力条 + Total/Self/占比）、md 热点表格、文本输出与下载 |
| Rust 产物下载 | `src-tauri/src/lib.rs` `arthas_get_artifact` | 通过 Tauri IPC 用 std TcpStream GET `/arthas-output/<file>`，基线校验只允许 `arthas-output/` 下单层文件（防路径穿越）、base64 编码返回；`cargo test --lib` 新增 1 项单测（base64/path 校验/URL 编码） |
| 导航 | `navigation.tsx`、`App.tsx`、`TasksPage.tsx` | 性能分析页由占位改为真实页面；任务中心支持 profiler 类型任务 |

## 2. 真机验收结果

| 用例 | 操作 / 条件 | 实测结果 |
| --- | --- | --- |
| 性能分析页加载 | 启动应用 → 选择 `demo-app.jar` → 侧栏“性能分析” | 标题“性能分析”，非占位页；页签“JFR 记录 / Profiler”；默认 JFR 启动等效命令 `jfr start -n arthas-rec --duration 60s -f arthas-output/arthas-rec.jfr` |
| JFR 空状态 | 点击“刷新记录”（无活跃录制） | 执行 `jfr status`，显示真实错误文本 “No available recordings. Use jfr start to start a recording.”（作为提示而非崩溃） |
| JFR 启动录制 | 表单填名称 `p12-ui-rec`、20s→120s、输出 `arthas-output/p12-ui-rec.jfr`，点击“启动 JFR 录制” | 等效命令 `jfr start -n p12-ui-rec --duration 120s -f arthas-output/p12-ui-rec.jfr`；返回“已启动录制 #4 → arthas-output/p12-ui-rec.jfr”；活跃记录表出现 `4 | p12-ui-rec | PT2M | running`；form 的 recordingId 自动填入 4 |
| JFR dump 快照 | 点击记录行“填入 dump” → 将文件改为 `arthas-output/p12-ui-dump.jfr` → 点击“dump 快照” | 等效命令 `jfr dump -r 4 -f arthas-output/p12-ui-dump.jfr`；返回“已 dump 录制 4 → arthas-output/p12-ui-dump.jfr”；记录仍 running；jfr 输出面板显示最新输出 |
| JFR 产物下载 | 在“输出文件”填 `arthas-output/p12-ui-dump.jfr` → 点击“获取并下载 .jfr” | Rust `arthas_get_artifact` 返回真实字节（505 KB），界面显示“已下载 p12-ui-dump.jfr（505 KB）”；不再出现 WebView fetch CORS 失败 |
| 非法路径拒绝 | 输入 `../secret.jfr` → 获取并下载 | 前端提示“文件不在 arthas-output/ 目录下…”（后端路径校验同时拒绝穿越/子目录，Rust 单测覆盖） |
| JFR 停止录制 | 点击记录行“填入 stop” → 点击“停止录制” | 等效命令 `jfr stop -r 4`；返回“已停止录制 4 → E:/.../demo-app/arthas-output/20261216-213250.jfr”；记录表清空、状态提示无活跃录制；输出路径自动回填到下载输入框（绝对路径会提示非 arthas-output 目录不可 HTTP 下载，需复制路径在目标主机获取） |
| JFR 空状态/过期录制错误 | 20s 录制自然到期后再 dump/stop | 真实返回 “Recording has been closed, no content to write” / “state can not be closed/stopped”，界面按原样显示错误，不伪造成功 |
| Profiler 页签 | 切换到“Profiler” | 等效命令 `profiler start -e cpu -d 30 -t` 与 `profiler stop -o html -f arthas-output/profiler.html`；事件 datalist、格式下拉（8 种）、-I/-X、-t/--all-user/--norm/-s/--total 开关、标题完整 |
| Profiler 平台限制提示 | 点击“检查状态”“启动采集” | 真实执行 `profiler status` / `profiler start -e cpu -d 30 -t`，返回 “AsyncProfiler error: Current OS do not support AsyncProfiler, Only support Linux/Mac.”；界面同时显示真实错误与平台限制警告，不滚动假火焰图 |
| 内置火焰图解析 | 纯逻辑验证 collapsed 样本（100 samples：reserve 60 / insert 30 / round2 10） | 解析得到根 total=100、OrderService.createOrder total=100 self=0、三个子节点 total/self 分别 60/60、30/30、10/10（样本为单元测试输入，非真实采样） |
| 1100×720 布局 | 视口 1100×720 查看 Profiler 页签 | `scrollWidth=1090` 无横向溢出；p4-layout 单列 810px |
| 关闭程序回归 | 侧栏“关闭程序”确认 | 应用退出、8563 关闭、目标 demo JVM 保持存活；产物与进程已清理 |

## 3. 已截取的真机截图

- `p4-jfr.png`（JFR 记录管理：启动/停止/输出与下载面板）
- `p4-profiler.png`（Profiler 采集配置与平台限制提示）

## 4. 构建与自动校验

| 项目 | 结果 |
| --- | --- |
| 前端构建 `tsc --noEmit && vite build` | 通过；JS 约 608 KB（gzip 约 154 KB），CSS 约 115 KB |
| Tauri 调试构建 `tauri build --debug --no-bundle` | 退出码 0；`app/src-tauri/target/debug/arthas-studio.exe` 约 **205.8 MB**（debug，GNU 链接） |
| Rust 单测 `cargo test --lib` | **8 passed / 0 failed**（新增 base64/path 校验/URL 编码测试） |
| 全量验收 `node probe/verify.mjs` | **136 PASS / 0 FAIL**（P0 37 + P1 29 + P1.5 11 + P1.6 10 + P2 23 + P3 16 + P4 10） |

## 5. 实测发现与范围边界

1. **AsyncProfiler 在当前 Windows 目标不可用**：`profiler list/start/status/stop` 均返回 `Current OS do not support AsyncProfiler, Only support Linux/Mac.`。页面保留完整采集参数与报告解析逻辑，并在真实返回错误时如实展示；Linux/macOS 上的真实采集与火焰图渲染未在本轮验证。
2. **JFR 输出文本解析**：`jfr start` 返回 “Started recording N. The result will be written to: ...”，`jfr status` 返回 “Recording: recording=N name=... duration=PT20S (running)”，`jfr stop/dump` 返回 “Stop|Dump recording N, The result will be written to: ...”。录制受 `--duration` 自动关闭后再次 dump/stop 会返回真实错误，界面原样显示。
3. **JFR 录制文件路径**：`jfr start -f arthas-output/xxx.jfr` 在录制运行期间文件 0 字节，需先 `dump`/`stop`；`stop` 未指定 -f 时会写到目标进程工作目录的 `arthas-output/<时间戳>.jfr`（返回绝对路径）；仅 `arthas-output/` 下的文件可通过 Rust `arthas_get_artifact` 下载（Tauri WebView 直接 `fetch` 8563 会被 CSP/CORS 拦截）。
4. **Rust 产物下载**：`arthas_get_artifact` 只允许 `arthas-output/` 下单层文件（拒绝 `..`、子目录、盘符与其他目录），响应 base64 经 IPC 返回，前端转 Blob 触发浏览器下载；非 `arthas-output/` 路径提示复制路径在目标主机获取。
5. **内置火焰图渲染范围**：`profiler stop -o collapsed -f ...` 输出会解析为调用树热力条（Total/Self/占比），`-o md` 解析为热点表；`html/flamegraph/flat/traces/tree/jfr` 格式保留文本预览或提示用文件查看，未内置 SVG 火焰图绘制；因当前平台无法真实采集，火焰图只在逻辑层用样本验证。
6. **JAR 资源**：`arthas-boot.jar` 仍未打包进安装产物（当前依赖 `ARTHAS_STUDIO_BOOT_JAR` 或 `p0/tools/`）；release 构建与 MSI/NSIS 安装包仍未验证。
