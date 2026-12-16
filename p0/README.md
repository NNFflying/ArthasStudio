# Arthas Studio · P0 协议基座 + P1 实时监控与内嵌终端

> 所属规划：[`../arthas-gui-plan.md`](../arthas-gui-plan.md) · [`../arthas-gui-blueprint.html`](../arthas-gui-blueprint.html)
> **P0 目标**：用真实 demo JVM 对 Arthas 4.3.6 的 **54 条官方命令** 做 HTTP 协议探测，产出能力矩阵与原始夹具，并交付可点击的 App Shell、设计 Token 与 Tauri 2 脚手架。
> **P1 目标**：把桌面端从静态外壳升级为可用的 Arthas GUI——Rust 直连 HTTP API、真实连接管理、实时 JVM 监控图表（堆/非堆/内存池/线程/GC）与内嵌 Arthas 终端（同步 exec + 流式观测会话）。
> **P1.5 补充**：启动时图形化选择正在运行的 Java 进程并自动 Attach 后直接监控；进入工作台后可随时手动切换其他运行中的 JVM。
> **P1.6 补充**：内存池固定顺序（Eden → Survivor → Old → Metaspace）并支持条形/柱状图切换；侧栏新增“关闭程序”按钮，确认后停止 Arthas 并退出软件。
> **P2 交付**：watch / trace+stack / tt / line 专用观测工作台与多会话任务中心（每个任务独立 Arthas 会话，离开页面不中断）。
> **P3 交付**：类浏览器（sc/sm/jad）、热更新工作台（jad/dump/mc 提交/retransform/redefine 确认/条目回滚/reset）、线程与内存（thread/memory/heapdump/vmoption）。
> **P4 交付**：性能分析页——JFR 记录管理（start/status/dump/stop、活跃记录表、arthas-output 产物经 Rust 后端下载）与 Profiler（参数表单、状态、collapsed 内置火焰图 / Markdown 热点解析；Windows 平台限制如实展示）。
> **P5 交付（发布工程化）**：`arthas-boot.jar` 打包为 Tauri 资源并由后端优先从 `resources/` 查找；release 构建（20.92 MB）与 NSIS 安装包（4.25 MB）构建、静默安装/卸载、已安装应用真机自动附加验证。
> **P6 交付（补齐剩余命令）**：运行时配置页（sysprop / sysenv / logger / options / mbean / perfcounter）、类加载器与表达式页（classloader / vmtool / ognl / getstatic）、工具箱页（base64 / cat / echo / tee / grep / pwd / history / help）。
> **P7 补充**：堆内存趋势图叠加 GC 事件竖向标记（橙色虚线 + `GC` 标签，多次为 `GC×N`），悬停显示“GC 事件 +N 次 · +M ms”与收集器明细，图例显示“GC N 处”。

## P1 结果一览（本轮新增）

| 项目 | 结果 |
| --- | --- |
| 真实连接 | Rust Tauri command `arthas_post` 直连 `POST /api`（std TcpStream，支持超时、Content-Length、chunked、16 MiB 上限；`cargo test --lib` **5/5**） |
| 连接管理 | 启动自动探测 `version` + `session`；顶栏/侧栏/页面同步状态；连接弹窗支持改地址、错误提示、断开/重连；采样连续失败自动重探 |
| 启动 JVM 选择器（P1.5） | 启动自动弹出图形化进程列表（本机 `jps -lm`，过滤 `Jps` 与 `arthas-boot` 自身）；选中后自动启动 `arthas-boot --attach-only`（或复用同一 PID 已有 Arthas）、等待 HTTP 就绪、建立连接并直接进入实时监控 |
| 进入后手动切换（P1.5） | 侧栏目标卡 / 实时监控“选择 JVM” / 终端顶栏“选择 JVM” / 连接弹窗“选择运行中的 JVM”均可打开选择器；当前目标置顶标记“当前连接”，其他进程“切换并监控”；切换时先在新空闲端口附加新目标，成功后才停止本应用托管的旧附加（如 8563 → 8564），失败时保留当前连接；不结束目标 Java 进程；正常关窗自动停止托管附加 |
| 实时监控 | 默认 1s 轮询 `dashboard -n 1 -i 500`（可切 1/2/3s、暂停/继续/立即采样）；堆/已提交面积图（叠加 GC 事件橙色竖线标记，悬停显示增量/收集器明细）、线程趋势图、内存池条带、线程状态分布、最忙线程表、GC 与运行时信息 |
| 内存池视图（P1.6） | 顺序固定 Eden → Survivor(S1/S2) → Old → Metaspace → Compressed Class Space → CodeHeap/CodeCache；支持「条形 / 柱状图」切换并记住偏好；柱状图显示使用率、已用 MiB 与悬停完整信息 |
| 关闭程序（P1.6） | 侧栏底部「关闭程序」按钮 → 确认后断开并停止当前连接的 Arthas（含外部手动 Attach）及本应用托管实例、清理附加进程并退出软件；不结束目标 Java 进程 |
| 方法观测（P2） | 查询构建器（类/方法/条件/观察表达式/变量 Chips/事件点/高级参数）→ 独立会话运行 watch；实时调用流、对象树、耗时直方图与 min/avg/P95/max、异常/耗时/关键字筛选、JSON/CSV 导出 |
| 链路分析（P2） | Trace 模式调用树（异常节点红色标记、throw 标记）+ 热点聚合 Top；Stack 模式按线程分组、应用帧高亮、复制调用栈与 JSON 导出 |
| 时空隧道（P2） | tt -t 录制 → 记录表（INDEX/时间/耗时/RET/对象/方法）→ 详情（tt -i）→ 观察表达式（tt -w，对象树）→ 重放确认（ThreadLocal 提示、replay-times/interval）→ 删除单条 / 清空全部 |
| 源码行探针（P2） | line --list-lines 发现可插桩行 → 方法签名分组与行号 Chips 多选 → 表达式/条件/展开层级/--stack → 命中流与对象树 |
| 任务中心（P2） | 活动/历史页签、汇总卡、后台任务持续运行、查看结果、停止、全部停止、移除/清理历史；顶栏显示活动任务数 |
| 类浏览器（P3） | `sc` 搜索（通配/完整类名、-d/-f/-E/-c/-n）→ 类概览（父类/接口/CodeSource/ClassLoader/字段）；`sm -d` 方法签名列表；`jad --source-only` 反编译按行号展示并高亮映射行、复制源码 |
| 热更新工作台（P3） | 4 步向导：选目标 → 反编译 + dump 备份 → mc 编译/应用路径 → 校验确认（输入类简名）并应用 retransform/redefine；retransform 条目表支持删除、--deleteAll、--classPattern 重新触发；reset 二次确认；Windows 路径自动转正斜杠 |
| 线程与内存（P3） | 线程（`thread -n/--state/-b/--all/id`、状态统计、列表筛选、栈详情应用帧高亮、后台持续采样）；内存池（memory 固定顺序）；堆转储 heapdump（独立会话、最长 90s、--live）；VM 选项 vmoption（列表/筛选/修改确认） |
| 性能分析（P4） | JFR：start（名称/时长/输出/延迟/配置/maxage/maxsize/dumponexit）、dump、stop、活跃记录表与 jfr 输出解析、`arthas-output/` 文件经 Rust `arthas_get_artifact` 下载；Profiler：事件/间隔/时长/格式（8 种）/输出文件/-I/-X/-t/--all-user/--norm/-s/--total、启动/停止生成报告/检查状态、collapsed 内置火焰图（Total/Self/占比热力条）、md 热点表、平台不支持时的真实错误提示 |
| 发布工程化（P5） | `arthas-boot.jar` 打入 `src-tauri/resources/` 并在 `bundle.resources` 声明；后端优先从 exe 同目录 `resources/` 查找 jar；release 构建 20.95 MB、NSIS 安装包 4.29 MB（含 P6/P7 页面，SHA256 `FB146FC8…8BD06B`）；已验证静默安装/卸载与安装后自动附加 JVM |
| 运行时配置（P6） | sysprop（筛选/敏感值遮蔽）、sysenv（只读/密钥遮蔽）、logger（列表 + 6 档级别修改确认）、options（12 项 + 修改确认 + unsafe 高风险警告）、mbean（ObjectName 查询 + 属性表）、perfcounter（-d + JDK 参数提示） |
| 类加载器与表达式（P6） | classloader（-l/-t/-c URLs/-a）、vmtool（7 种 action，forceGc/interruptThread 二次确认）、OGNL（表达式/示例/风险提示/对象树）、getstatic（类/字段/表达式/对象树） |
| 工具箱（P6） | base64（编解码 -i/-o）、cat（--encoding）、echo / tee 管道（附 0 字节说明）、grep（-i/-v/-n/-c/-e/-C + 管道）、pwd、history、help 命令索引 |
| 内嵌 Arthas 终端 | 同步命令走 `exec` 并按事件类型结构化渲染（version/memory/jvm/dashboard/thread/trace/watch/stack/monitor/tt/jad/sc/sysprop…）；原始事件可展开 |
| 流式观测会话 | `watch` / `trace` / `stack` / `monitor` / `tt -t` / 无 `-n` 的 `dashboard` 自动 `init_session → async_exec → pull_results`；可停止（实测约 0.3–0.4s 收敛）、异常时 interrupt + close 清理 |
| 终端交互 | 命令历史（↑/↓）、快捷命令、watch/trace 示例、复制命令、Ctrl+L 清屏、本地 `clear/cls`、事件计数与耗时 |
| 真机验证 | Tauri 2 调试窗口 + WebView2 CDP 实测：浅/深主题、1100×720 窄窗无横向溢出、启动选择/手动切换/关闭清理、0 console error；截图见 `artifacts/p1-*.png` |
| 自动校验 | `node probe/verify.mjs` → **165 PASS / 0 FAIL** |
| 验收记录 | [artifacts/p1-verification.md](artifacts/p1-verification.md)（P1/P1.5/P1.6）+ [p2](artifacts/p2-verification.md)（P2）+ [p3](artifacts/p3-verification.md)（P3）+ [p4](artifacts/p4-verification.md)（P4）+ [p5](artifacts/p5-verification.md)（P5 发布工程化）+ [p6](artifacts/p6-verification.md)（P6 配置/类加载器/工具箱）+ [p7](artifacts/p7-verification.md)（P7 GC 事件标记） |
| 安装包 | [artifacts/release/Arthas Studio_0.1.0_x64-setup.exe](artifacts/release/Arthas%20Studio_0.1.0_x64-setup.exe)（4.25 MB，NSIS x64） |

**如何运行 P1（在 `p0/` 目录执行）**

```powershell
# 1) 启动演示 JVM（日志出现 DEMO_READY pid=...，记下 PID）
java -jar demo-app/target/demo-app.jar

# 2) 启动桌面端（脚本会自动设置 E 盘 JDK、arthas-boot.jar、MinGW 运行时，并把 WebView2 数据留在 E 盘）
powershell -ExecutionPolicy Bypass -File app/scripts/run-debug.ps1
```

- 软件启动后会弹出 **“选择正在运行的 Java 进程”**：列表来自本机 `jps -lm`；选择 `demo-app.jar` 并点击“监控此进程”，桌面端会自动 `arthas-boot --attach-only`、等待 HTTP API 就绪、连接并直接进入实时监控（首次约 5–8 秒）。
- 如果同一 PID 已经有手动启动的 Arthas（例如 `java -jar tools/arthas-boot.jar --attach-only --http-port 8563 --telnet-port 3658 <pid>`），桌面端会探测并复用该实例（`reused=true`），关闭应用时也不会停止非本应用托管的 Arthas。
- 进入后随时切换目标：点击侧栏顶部的目标卡、实时监控页的“选择 JVM”、终端顶栏的“选择 JVM”，或连接弹窗里的“选择运行中的 JVM”；选择另一个进程后会在下一个空闲端口先附加新目标，成功后才停止由本应用启动的旧附加（切换后端口可能是 8564 等，不会结束任何目标 Java 进程）；若新目标附加失败，当前连接保持可用并在选择器中显示错误原因。正常关闭窗口时，应用会自动停止自己托管的 Arthas（释放端口），目标 Java 进程保持运行。
- 手动连接已有 Arthas：选择器底部“手动连接已有 Arthas”或顶栏连接胶囊，默认地址 `http://127.0.0.1:8563`。
- 进入“实时监控”查看真实 dashboard 图表；内存池卡右上角可在「条形 / 柱状图」之间切换（偏好保存在本地），顺序固定为 Eden → Survivor(S1/S2) → Old → Metaspace → Compressed Class Space → CodeHeap/CodeCache（G1 只返回一个 Survivor 池时显示一根 Survivor 柱）。进入“Arthas 终端”可直接输入任意命令，或点击“watch 示例 / trace 示例”。
- 侧栏底部「关闭程序」：确认后发送 `stop` 断开并停止当前连接的 Arthas（包括手动外部 Attach）与本应用托管实例、清理附加进程并退出软件；不会结束目标 Java 进程。注意与窗口 X 的区别：窗口 X 只停止本应用托管的 Arthas，外部手动 Attach 会保留。
- P4 性能分析：侧栏「性能分析」→「JFR 记录」可 start/dump/stop 录制并下载 `arthas-output/` 下的 .jfr（经 Rust `arthas_get_artifact`，仅支持该目录下单层文件）；「Profiler」在 Linux/macOS 目标可采集并在 collapsed 格式下渲染内置火焰图，Windows 目标会如实显示 AsyncProfiler 不支持提示。
- P6 补齐页面：侧栏「运行时配置」查看/修改 sysprop、sysenv（敏感值默认遮蔽）、logger 级别、options 全局开关（unsafe 标记高风险）、mbean 属性与 perfcounter；「类加载器与表达式」查看 classloader 列表/继承树/URLs、执行 vmtool（forceGc/interruptThread 二次确认）、OGNL 与 getstatic；「工具箱」提供 base64、cat、echo/tee、grep、pwd、history、help 表单。
- P2 观测工作台：侧栏「方法观测 / 链路分析 / 时空隧道 / 源码行探针」均带默认 P0 演示示例（`com.acme.demo.OrderService.createOrder`），点击启动即可；每个任务使用独立 Arthas 会话（`init_session → async_exec → pull_results`），离开页面不中断，可在「任务中心」或顶栏“任务 N”查看/停止；无 `-n` 时由桌面端 TTL（约 5 分钟）自动停止。TT 的记录详情/观察/删除/清空使用同步 exec，重放为变更操作会二次确认；实测 Arthas 4.3.6 的 trace 不支持 `-x`，Trace 构建器已移除该字段。
- 重建桌面端（E 盘工具链，debug）：`npm --prefix app run tauri -- build --debug --no-bundle`（需先设置 `CARGO_HOME` / `RUSTUP_HOME` 与 PATH，见 4.3）。
- **发布构建（release + 安装包）**：

  ```powershell
  # release 可执行文件（约 20.9 MB，含 resources/arthas-boot.jar）
  npm --prefix app run tauri -- build --no-bundle

  # NSIS 安装包（约 4.25 MB）
  npm --prefix app run tauri -- build --bundles nsis
  # 产物：p0/app/src-tauri/target/release/bundle/nsis/Arthas Studio_0.1.0_x64-setup.exe
  # 交付副本：p0/artifacts/release/
  ```

  安装包可静默安装验证：`"Arthas Studio_0.1.0_x64-setup.exe" /S /D=E:\path\Arthas Studio`；卸载 `uninstall.exe /S`。安装后无需手动放置 `arthas-boot.jar`（已随 `resources/` 打包），但仍需目标机安装 JDK（`jps`/`java`）与 WebView2 Runtime。
- **P1/P1.5 边界**：只验证 debug + `--no-bundle`（GNU 工具链）；JVM 发现依赖本机 JDK 的 `jps`/`java`（查找顺序：`ARTHAS_STUDIO_JAVA_HOME` → `JAVA_HOME` → `PATH` → `E:\MyDevelopTool\jdk\<版本>\bin`；`run-debug.ps1` 已自动设置；`jps` 仅能发现当前用户有权限读取的本机 JVM，G1 仅返回单个 Survivor 池），`arthas-boot.jar` 可用 `ARTHAS_STUDIO_BOOT_JAR` 覆盖或保留在 `p0/tools/`；「关闭程序」按钮会停止当前连接的 Arthas（含外部 Attach），而窗口 X 仅停止本应用托管实例；Profiler 在当前 Windows 目标不可用（AsyncProfiler 仅支持 Linux/Mac），需在 Linux/macOS 目标复测真实采集与火焰图；JFR 录制到期后 dump/stop 会返回真实错误；perfcounter 需要目标 JVM 启动参数；tee/grep 经 HTTP exec 的管道限制（0 字节/无文本）已在工具箱标注；强制结束应用进程/崩溃不会触发退出清理，可能残留托管 Arthas（重新选择同一进程可复用，或手动 stop）；HTTP 终端不是 PTY/TTY（`cls/keymap/jobs/kill/fg/bg/quit/plaintext/wc` 等限制仍在）；Basic Auth / HTTPS 未实现；同一时刻只托管一个自动附加实例、只允许一个流式观测会话；采样历史保存在内存（最多 180 点）；`run-debug.ps1` 会把约 36 MB 的 WebView2 实际数据放在 E 盘，但 Tauri/WebView2 仍会在 `C:\Users\<用户>\AppData\Local\dev.arthasstudio.desktop` 创建一个 0 字节占位目录（本次测试后已清理）。完整列表见验收记录第 5、6 节。

## 1. P0 结果一览

| 项目 | 结果 |
| --- | --- |
| 官方命令覆盖 | **54 / 54** 均有探针记录（共 **80** 条记录） |
| 其中 help 动态列出 | **47** 条，含 `help <cmd>` 的 usage/options/arguments schema |
| 静态补齐（help 未列出） | **7** 条：`quit`、`plaintext`、`wc`、`jobs`、`kill`、`fg`、`bg` |
| HTTP API 动作 | **7 / 7 全部通过**：exec、init_session、join_session、async_exec、pull_results、interrupt_job、close_session |
| 原生结构化事件 | **40** 条命令直接返回 JSON 事件（不是纯文本） |
| 需要后续处理 | **12** 项：HTTP 不可用/TTY 专用 **7**、需客户端实现 **3**、目标环境受限/待复测 **2** |
| 探针环境 | Arthas **4.3.6** · JDK **21.0.12.1** · Windows 11 · 本地 Attach（`arthas-boot --attach-only --http-port 8563`） |
| 自动校验（P0–P7） | `node probe/verify.mjs` → **165 PASS / 0 FAIL** |
| Tauri 桌面验证 | GNU debug 构建通过（rustc 1.100.1 + GCC 16.2.0），真实窗口已启动并渲染（[tauri-window.png](artifacts/tauri-window.png)） |
| 前端构建 | `tsc --noEmit && vite build` 通过；产物 `app/dist/` 支持通过 `file://` 直接离线打开 |

机器可读结论：[artifacts/capability-matrix.json](artifacts/capability-matrix.json) · 人读摘要：[artifacts/capability-summary.md](artifacts/capability-summary.md)

## 2. 关键发现（影响 P1 设计）

1. **help 只列出 47 条命令。** `help` 返回结构化 `commands`（name/summary），但参数详情要 `help <cmd>` 才有（`detailCommand`：usage/arguments/options/description）。命令目录必须把 `help` 动态结果与静态补齐清单合并。
2. **jobs / kill / fg / bg / quit 经 HTTP API 不可执行。** `exec` 返回 `state=FAILED`：`<cmd>: command not found`；`plaintext` / `wc` 直接执行同样不存在。P1 需决定用 TTY/WebSocket 终端补足，或调整功能承诺。
3. **cls / keymap 仅支持 TTY。** HTTP exec 返回 status -1：`only support tty session`。GUI 应在客户端实现清屏与快捷键页。
4. **plaintext / wc / tee 在结构化路径下不可靠。** `tee` 管道返回 echo 事件但目标文件为 **0 字节**；`wc` 管道仍返回完整 sysprop 事件（52 项），没有行数统计。应由客户端实现，或明确标为 TTY 能力。
5. **多数核心命令有原生结构化事件。** 例如 `trace` 返回 `root` 调用树（children/totalCost/minCost/maxCost/times），`monitor` 返回 `monitorDataList`，`tt` 返回 `timeFragmentList` / `timeFragment`，`line` 返回 `line-list` 与 `line` 事件，`dashboard` 返回 `gcInfos/memoryInfo/runtimeInfo/threads`，`thread` 返回 `busyThreads[].stackTrace`。渲染器可以直接按事件类型建模，不需要解析终端表格。
6. **watch / ognl / vmtool / getstatic 是"结构化外壳 + 文本值"。** watch 事件含 `accessPoint/cost/className/methodName/ts`，但 `value` 是 OGNL 美化文本；开启 `options json-format true` 后 `value` 仍是**字符串**（内容变成 JSON 文本），需要 `JSON.parse` 或文本解析。详见 [artifacts/json-format-experiment.json](artifacts/json-format-experiment.json)。
7. **JFR 与热更新链路可用，但 ID 必须动态解析。** 本次 JFR recording id 为 **2**（不是 1），start/status/dump/stop 全成功并生成 .jfr；`retransform` 完成 apply → list → delete → trigger → deleteAll；`redefine` 用相同字节码 no-op 成功；TT 完成录制/查看/观察表达式/删除/清空。
8. **两个当前环境限制。** `profiler` 在 Windows 目标报 `Current OS do not support AsyncProfiler, Only support Linux/Mac.`；`perfcounter` 在 JDK 21/Windows 上提示需要 add-opens/add-exports，探针已按文档给 JVM 传入 4 个参数后仍报同一错误，需在 Linux/JDK 17 复测或查源码。两者都要求 GUI 按目标环境预检。
9. **清理与连接控制已验证。** TT 有删除/清空记录；`stop` 执行后 HTTP 连接断开且 8563 不再可达（符合预期）；options 的 json-format 实验已恢复为 false；堆转储产物约 **49.6 MB**，记录元数据后已删除，不占用工作区。
10. **Basic Auth 待 P1 验证。** 本地无密码配置下：`auth` 无参数返回 `statusCode 0 / Authentication result: false, Need authentication: false`；错误密码返回 `statusCode 1`。带密码实例的 HTTP Basic Auth 尚未实测。

## 3. 目录结构

```
p0/
├─ README.md                       ← 本文件
├─ demo-app/                       ← 演示 JVM 应用（Maven，JDK 21，shaded jar 约 1 MB）
│  ├─ pom.xml
│  ├─ src/main/java/com/acme/demo/ ← OrderService / InventoryClient / OrderMapper / MBean / HotfixTarget 等
│  └─ target/demo-app.jar          ← 已构建产物
├─ tools/                          ← arthas-boot.jar（148 KB）、math-game.jar（4 KB，备用）
├─ probe/                          ← 探针与矩阵工具
│  ├─ lib/arthas-client.mjs        ← 7 个 HTTP API 动作封装
│  ├─ manifest.mjs                 ← 54 条命令的中文名、分组、风险、阶段
│  ├─ CompileProbe.java            ← 供 mc 命令编译的样例源码
│  ├─ run-probe.mjs                ← 端到端探针（启动 demo → Attach → API 自检 → 54 命令 → stop → 清理）
│  ├─ build-matrix.mjs             ← 由原始结果生成能力矩阵、摘要与前端数据副本
│  └─ verify.mjs                   ← 验收一致性校验（P0 37 + P1 29 + P1.5 11 + P1.6 10 + P2 23 + P3 16 + P4 10 + P5 10 + P6 14 + P7 5 = 165 项）
├─ artifacts/                      ← 探针证据（共约 1.3 MB / 124 个文件）
│  ├─ capability-matrix.json       ← 权威能力矩阵
│  ├─ capability-summary.md        ← 54 行对照表 + 发现
│  ├─ api-actions.json             ← 7 个 HTTP API 动作实测记录
│  ├─ json-format-experiment.json  ← watch value 在 json-format 开关下的形态
│  ├─ run-summary.json             ← 环境/生命周期/逐命令摘要
│  ├─ p1-verification.md           ← P1/P1.5/P1.6 真机验收记录
│  ├─ p2-verification.md           ← P2 观测工作台与任务中心真机验收记录
│  ├─ p3-verification.md           ← P3 类浏览器/热更新/线程与内存真机验收记录
│  ├─ p4-verification.md           ← P4 JFR/Profiler 真机验收记录
│  ├─ p5-verification.md           ← P5 发布工程化真机验收记录
│  ├─ p6-verification.md           ← P6 运行时配置/类加载器与表达式/工具箱真机验收记录
│  ├─ p7-verification.md           ← P7 堆内存趋势 GC 事件标记验收记录
│  ├─ p7-gc-marker.png             ← GC 标记真机截图（浅/深主题）
│  ├─ release/                     ← NSIS 安装包交付副本（Arthas Studio_0.1.0_x64-setup.exe）
│  ├─ p1-*.png                     ← P1 真机截图（实时监控浅/深/窄窗、终端、trace、连接弹窗、断线引导）
│  ├─ raw/commands/<cmd>.json      ← 54 份逐命令原始请求/响应夹具（含 async session pulls）
│  ├─ raw/help/_schema.json 等     ← 47 条命令 help 元数据原样数据
│  ├─ raw/help.json                ← help 命令完整响应
│  ├─ tmp/                         ← mc/dump/profiler/JFR 等探针临时产物（体积很小）
│  └─ run/                         ← 最新一次运行的 demo/attach 日志与 pid 记录
└─ app/                            ← 前端外壳 + Tauri 2 Rust 脚手架
   ├─ package.json / vite.config.ts / tsconfig.json / index.html
   ├─ src/
   │  ├─ App.tsx                   ← 外壳、路由状态、主题、命令面板、Toast
   │  ├─ navigation.tsx            ← 侧栏页面与占位工作台元数据
   │  ├─ types.ts                  ← capability-matrix 类型
   │  ├─ lib/matrix.ts             ← 数据助手、风险/结论样式映射
   │  ├─ lib/arthas.ts             ← Tauri IPC 传输层（exec + init/async/pull/interrupt/close）
   │  ├─ lib/format.ts             ← 容量/耗时/GC/内存池/线程状态格式化
   │  ├─ lib/observation.ts        ← P2 观测命令构建、OGNL 解析、统计与导出
   │  ├─ lib/p3.ts                 ← P3 sc/sm/jad/dump/mc/retransform/redefine/reset/thread/memory/heapdump/vmoption 解析
   │  ├─ lib/p4.ts                 ← P4 JFR/Profiler 命令构建、输出解析、火焰树与 Markdown 热点
   │  ├─ lib/p6.ts                 ← P6 配置/类加载器/表达式/工具箱命令构建与事件解析
   │  ├─ state/ConnectionContext.tsx ← 连接状态、自动探测、重连、断线重探
   │  ├─ state/LiveContext.tsx     ← dashboard 轮询、采样历史与事件解析
   │  ├─ state/JvmPickerContext.tsx ← 启动/手动切换 JVM 选择器状态、自动 Attach 与刷新
   │  ├─ components/               ← Sidebar、Topbar、CommandDrawer、CommandPalette、ConnectionForm、ConnectionDialog、JvmPickerDialog、CloseAppDialog、TimeSeriesChart
   │  ├─ pages/                    ← LivePage、ConsolePage、WatchPage、TracePage、TtPage、LinePage、TasksPage、ClassesPage、HotswapPage、RuntimePage、ProfilerPage、ConfigPage、ClassLoaderPage、ToolboxPage、OverviewPage、CatalogPage、PlaceholderPage
   │  ├─ styles/tokens.css         ← 设计 Token（浅/深主题）
   │  ├─ styles/app.css            ← 布局与组件样式
   │  └─ data/capability-matrix.json ← 构建时数据副本（由 build-matrix 同步）
   ├─ dist/                        ← 已构建静态产物（可离线双击打开）
   ├─ src-tauri/resources/arthas-boot.jar ← 打包进安装包的 Arthas launcher（后端优先从此处查找）
   ├─ scripts/gen_icon_source.py   ← 纯标准库生成 1024×1024 图标源图
   └─ src-tauri/                   ← Tauri 2 配置、capabilities、Cargo 工程与 icons/
```

## 4. 如何查看 / 运行

### 4.1 直接查看 P0 App Shell（无需启动后端）

- **离线直接打开**：双击或浏览器打开 [`app/dist/index.html`](app/dist/index.html)。构建使用相对资源路径（`base: './'`），已验证 `file://` 打开时页面与 54 条命令目录均正常、控制台 0 error；Google Fonts 加载失败时会自动回退到系统中文字体。
- **开发预览**：

  ```powershell
  npm --prefix app install
  npm --prefix app run dev          # http://127.0.0.1:1420
  # 或预览已构建产物
  npm --prefix app run preview      # http://127.0.0.1:4173
  ```

已通过浏览器实测（1280×720 视口）：

- 协议基线页加载，侧栏完整显示无滚动条、无横向溢出；控制台 0 error；
- 命令目录 54 行；筛选"HTTP 不可用"= 5 行、"观测诊断与性能"= 8 行、搜索 `retransform`= 1 行，清空恢复 54 行；
- 点击 `watch` 行打开详情抽屉，显示结论、等效命令、探针记录、Help 元数据与夹具路径；Esc 关闭；
- `Ctrl/Cmd + K` 打开命令面板，输入 `watch` + ↓ + Enter 可打开命令详情；
- 方法观测占位页显示 P2 说明与基于 P0 事实的命令卡片（不伪造未实现界面）；
- 浅色 / 深色主题切换生效；侧栏折叠/展开生效；偏好写入 localStorage；
- 详情抽屉“复制等效命令”写入剪贴板成功并显示“已复制等效命令”Toast。

### 4.2 重跑协议探针（可选，约 25 秒）

前置：JDK 21（`java` 在 PATH 或设 `JAVA_EXE`）、Maven 3.9、Node.js 24+、端口 **8563** 空闲。首次 Attach 需要 `~/.arthas/lib/4.3.6/arthas`（本机已缓存；换机器时联网会自动下载）。

```powershell
# 1) 构建演示应用（修改 demo-app 后）
$env:JAVA_HOME = 'E:\MyDevelopTool\jdk\jdk21.0.12'
mvn -q -DskipTests -f demo-app/pom.xml package

# 2) 端到端探针：启动 demo JVM → arthas-boot --attach-only → 7 动作 → 54 命令 → stop → 清理
node probe/run-probe.mjs

# 3) 生成能力矩阵、摘要与前端数据副本
node probe/build-matrix.mjs

# 4) 重建前端并做验收一致性校验
npm --prefix app run build
node probe/verify.mjs
```

探针安全说明（仅用于一次性演示 JVM）：

- 会启动 `demo-app/target/demo-app.jar` 子进程并 Attach，结束时 `stop` Arthas 并终止演示进程；
- 观测命令使用独立会话（`init_session → async_exec → pull_results`），带 `-n` 或捕获 2 个周期后 `interrupt_job`；
- `options json-format` 临时置 true 后恢复 false；`tt` 使用 `-n 3` 并删除/清空；`retransform` 删除条目并 `--deleteAll`；`redefine` 只对 `HotfixTarget.class` 做相同字节码 no-op；
- `heapdump` 生成的约 49.6 MB 文件记录元数据后自动删除；
- 探针修改演示应用无关的外部环境；重新运行前请确认 8563 没有被其他 Arthas 占用（脚本会直接报错退出）。

### 4.3 Tauri 2 桌面端（GNU 工具链，已编译并在真实窗口验证）

`src-tauri/` 按 Tauri 2 生成：`Cargo.toml`、`build.rs`、`src/main.rs`、`src/lib.rs`、`tauri.conf.json`（窗口 1440×900、min 1100×720、CSP、beforeDevCommand/前端 dist 配置）、`capabilities/default.json` 与完整 icons 集。`@tauri-apps/cli 2.13.1` 已识别 App 配置（CSP / frontendDist / devUrl / React / Vite / WebView2）。

**工具链位置（全部在 E 盘，遵循“不装 C 盘”的要求）**

| 组件 | 位置 / 版本 | 说明 |
| --- | --- | --- |
| Rust | `E:\MyDevelopTool\rust` · rustc/cargo **1.100.1** · `stable-x86_64-pc-windows-gnu` | CARGO_HOME=`E:\MyDevelopTool\rust\.cargo`，RUSTUP_HOME=`E:\MyDevelopTool\rust\.rustup`（已写入用户环境变量）；crates 镜像 rsproxy.cn 写入 `...\.cargo\config.toml` |
| MinGW-w64 | `E:\MyDevelopTool\msys2\msys64\mingw64` · GCC **16.2.0** · GNU windres 2.47 | 便携 MSYS2，pacman 镜像为 ISCAS/Aliyun；`...\mingw64\bin` 已加入用户 PATH |
| WebView2 运行数据（测试时） | `E:\MyDevelopTool\cache\webview2\arthas-studio` | 启动时用 `WEBVIEW2_USER_DATA_FOLDER` + `LOCALAPPDATA` 重定向到 E 盘，避免写 C 盘用户目录 |

**为什么用 GNU 而不是 VS Build Tools**：你要求“不要装 C 盘”。VS Build Tools 官方安装器会强制把 VS Installer 引擎及部分 SDK 写入 `C:\Program Files (x86)\Microsoft Visual Studio` 等 C 盘路径，无法满足要求；最初一次误启动的 winget 安装（进程 + C 盘残留）已被提权终止并彻底清理，当前 C 盘无 Visual Studio / `.cargo` / `.rustup` / WebView2 数据残留。最终采用全 E 盘的 **Rust GNU + 便携 MSYS2 MinGW-w64** 方案，它不是 Tauri 官方首推的 MSVC 组合，但已实际编译并运行成功。

**已执行的构建与验证**

```powershell
$env:CARGO_HOME = 'E:\MyDevelopTool\rust\.cargo'
$env:RUSTUP_HOME = 'E:\MyDevelopTool\rust\.rustup'
$env:PATH = 'E:\MyDevelopTool\rust\.cargo\bin;E:\MyDevelopTool\msys2\msys64\mingw64\bin;' + $env:PATH
npm --prefix app run tauri -- build --debug --no-bundle
```

- 结果：`tauri build --debug --no-bundle` 退出码 0；377 个 crate 编译并链接成功，产物 `app/src-tauri/target/debug/arthas-studio.exe`（约 **201 MB** debug 构建）。
- 关键调整：`Cargo.toml` 的 `crate-type` 由 `["staticlib", "cdylib", "rlib"]` 改为 `["rlib"]`（桌面端只需 bin 链接）；否则 GNU ld 在链接 `arthas_studio_lib.dll` 时报 `error: export ordinal too large: 88782`。以后接入移动端或改用 MSVC 时再恢复。
- 运行验证：启动 exe，窗口标题 **Arthas Studio**、响应正常，渲染出协议基线页（KPI、API 动作、发现、分布、侧栏）；截图保存在 [artifacts/tauri-window.png](artifacts/tauri-window.png)。运行时需让 `E:\MyDevelopTool\msys2\msys64\mingw64\bin` 在 PATH 中（GNU 运行时 DLL 位于该目录）；本次同时用 `WEBVIEW2_USER_DATA_FOLDER=E:\MyDevelopTool\cache\webview2\arthas-studio`、`LOCALAPPDATA=E:\MyDevelopTool\cache\LocalAppData` 将 WebView2 数据留在 E 盘。

**未验证 / 限制**

- debug 与 **release + NSIS** 均已验证（release 20.92 MB / 安装包 4.25 MB，静默安装与卸载通过）；**MSI（WiX）未构建**，安装器未做代码签名，SmartScreen 可能提示未知发布者。
- GNU 工具链不是 Tauri Windows 官方首推（官方为 MSVC）；`tauri dev`、release 优化构建与移动端尚未验证。
- 双击 exe 直接运行时，WebView2 运行数据默认会写入 `%LOCALAPPDATA%\dev.arthasstudio.desktop`（普通应用运行时数据，非安装）；本次测试数据目录放在 E 盘，C 盘占位目录已清理。Tauri bundler 首次构建 NSIS 会把工具解压到 `%LOCALAPPDATA%\tauri`（约 6.9 MB）；本轮已移动到 `E:\MyDevelopTool\cache\tauri` 并仅保留指向 E 盘的目录联接，后续构建不再新增 C 盘数据。

## 5. 能力矩阵怎么读

每条命令包含：`zh / group / risk / phase`（来自 P0 规划清单）、`help`（help <cmd> 原样 schema）、`probes[]`（每条探针的 transport/command/outcome/resultTypes/statusCode/error/耗时等）、`verdict / renderer / notes`、`fixture` 路径。

| verdict | 含义 | 数量 | 处理建议 |
| --- | --- | --- | --- |
| `structured` | 至少一条 ok/stopped 探针捕获到原生 JSON 事件 | 40 | 直接按事件类型构建渲染器 |
| `status-only` | 成功但只有 status/message（当前为 auth 本地无密码行为） | 1 | 以状态反馈为主 |
| `terminal-control` | 连接/服务端级控制（stop） | 1 | 高危确认 + 断线处理 |
| `not-available-via-http` | help 未列出且 HTTP exec 返回 command not found | 5 | 仅终端能力；P1 决定是否补 TTY 通道 |
| `tty-only` | HTTP 接口报 only support tty session | 2 | GUI 客户端实现（清屏/快捷键） |
| `client-side-required` | 管道/直接调用表明必须客户端实现 | 2 | 客户端实现（行数统计/去 ANSI） |
| `side-effect-not-observed` | 输出正常但 tee 文件副作用未生效 | 1 | 客户端导出文件 |
| `target-limited` | 当前目标 OS 不支持（profiler / Windows） | 1 | 按目标 OS 预检 + Linux 复测 |
| `needs-jvm-flags` | 需 JVM 参数且当前测试仍报错（perfcounter） | 1 | 换环境/查源码复测 |

其他重要字段：

- **transport**：`exec`（同步一次性执行）或 `async_session`（`init_session → async_exec → pull_results`，停止/关闭会话）；
- **contentTypes**：去掉 `status/message/welcome/input_status/command/enhancer/row_affect` 等控制事件后的业务事件类型；
- **enhancer**：字节码增强结果（`listenerId/classCount/methodCount/success`），GUI 活动任务可见性的数据来源；
- **outcome**：`ok` / `stopped-after-capture`（持续流被 interrupt_job 停止）/ `command-error` / `transport-error` / `skipped`。

## 6. P0 验收对照

| 退出标准（来自规划 P0） | 状态 | 证据 |
| --- | --- | --- |
| 对 demo JVM 跑通 7 个 HTTP action | ✅ | [api-actions.json](artifacts/api-actions.json)；`verify.mjs` 校验 join_session 新 consumer 拉到 dashboard、interrupt_job 成功 |
| 54 条命令样本入库 | ✅ | 54 份 `artifacts/raw/commands/<cmd>.json`，80 条记录；`verify.mjs` 校验 54/54 唯一且各有 ≥1 探针 |
| capability-matrix.json + fixtures | ✅ | `artifacts/capability-matrix.json`、`artifacts/capability-summary.md`、`artifacts/raw/help/*` |
| 解析器接口与设计 Token | ◐ | 设计 Token 完成（`src/styles/tokens.css`，浅/深主题）；解析器接口已通过矩阵的 resultTypes/verdict 语义固化，具体 React 渲染器在 P2 实现 |
| Tauri + React 脚手架、App Shell 可点击 | ✅ | React/Vite App Shell、54 命令目录、详情抽屉、命令面板、占位页已构建并浏览器实测；Tauri 2 脚手架完整，使用 E 盘 Rust GNU + MinGW 工具链完成 debug 编译（`tauri build --debug --no-bundle`），真实窗口已启动并渲染（[tauri-window.png](artifacts/tauri-window.png)）。release 打包未做 |

## 7. 未完成 / 未验证事项（诚实清单）

- **Tauri release 打包未验证**：当前只验证 debug + `--no-bundle`（GNU 工具链）；MSI/NSIS 安装包、release 优化构建与 `tauri dev` 未运行；GNU 为替代方案，官方 MSVC 组合与移动端未验证。
- **Basic Auth**：未对带密码配置的 Arthas 实例验证 HTTP Basic Authorization；仅测试了本地无密码 + `auth` 命令行为。
- **跨平台**：只在 Windows 11 + JDK 21 上探测；profiler、perfcounter 必须在 Linux/JDK 17 环境复测（P1/P4）。
- **动态 Trace（listenerId 下钻）**、MCP、Tunnel、外部命令 SPI 未在 P0 探针范围内覆盖（属于后续阶段/可选接入）。
- **窄视口**：前端响应式 CSS 已写（≤980 / ≤820 / ≤640 断点），但浏览器实测只覆盖了 1280×720；尚未做移动/窄窗口逐屏截图。

## 8. 建议的 P1 下一步（按已确认的产品方向）

产品方向已确认：**把 Arthas 终端封装进 GUI，同时把 JVM/方法数据做成类似 VisualVM 的实时图表**，而不是只做静态查看器。建议 P1 首切片：

1. **真实连接与实时 JVM 监控**：连接中心（本地 Attach demo-app 或选择 JVM；远程 HTTP API）；总览页通过后台会话轮询/流式 `dashboard -i 2000`，解析 `dashboard` 事件绘制堆/非堆/GC/线程/CPU 实时曲线与 KPI；线程页（`thread -n / -b`）实时表 + 栈抽屉；JVM 信息页（`jvm` / `memory` / `sysprop`）。
2. **内嵌 Arthas 终端**：命令输入/输出块 + 原始 ANSI 视图；通过 Rust 后端代理 HTTP API（规避 CORS，支持 Basic Auth），先支持 `exec` 单次命令，随后接入 session 池的 `async_exec + pull_results + interrupt_job` 支持 watch/trace/monitor/dashboard 持续流。
3. **方法观测可视化**：Watch 实时命中流/对象树、Trace 调用树、Monitor 周期曲线、TT 列表；依据 P0 夹具的 `watch/trace/monitor/tt` 事件 schema 实现，处理 `watch.value` 的 OGNL/JSON 字符串解析。
4. **打包与遗留项**：评估 release 构建与安装包（MSVC 或验证 GNU 打包）；Basic Auth 密码实例测试；perfcounter / profiler 在 Linux 目标复测；补窄视口验收。

`jobs/kill/fg/bg/quit/cls/keymap/plaintext/wc/tee` 的 HTTP 不可用/客户端实现结论保持不变：P1 先不依赖它们，GUI 托管任务用 `interrupt_job` 停止。

## 9. 备注

- `tools/math-game.jar` 已下载但当前探针脚本未使用（演示应用已覆盖异常、重载、慢调用、日志、MBean、热点类等场景），保留供后续对照与教程用例。
- 本次探针只读为主；对演示 JVM 的状态性操作（json-format、TT、retransform、redefine no-op、stop）都在脚本内闭环清理或仅作用于一次性演示进程。
