# P1 验收记录 · 实时监控与内嵌 Arthas 终端

> 验收环境：Arthas **4.3.6** · JDK **21.0.12.1** · Windows 11 · 本地 Attach（`--attach-only --http-port 8563 --telnet-port 3658`）· 演示 JVM `p0/demo-app/target/demo-app.jar`
> 桌面端：Tauri 2 调试版 `app/src-tauri/target/debug/arthas-studio.exe`（rustc 1.100.1 `stable-x86_64-pc-windows-gnu` + GCC 16.2.0，`tauri build --debug --no-bundle` 退出码 0）
> 验证方式：真实桌面窗口 + WebView2 远程调试（CDP）逐项操作 DOM / 键盘 / 鼠标，并核对界面文本、截图与 HTTP 返回；除特别说明外，各轮测试浏览器控制台 **0 error / 0 exception**。

## 1. 构建与单元测试

| 项目 | 结果 |
| --- | --- |
| Rust 单元测试 `cargo test --lib` | **7 passed / 0 failed**：HTTP 客户端 5 项（base URL、Content-Length、chunked、非 2xx、无长度 EOF）+ JVM 发现 2 项（jps 解析与过滤、version/session 响应解析） |
| 前端 `tsc --noEmit && vite build` | 通过；`dist/assets/index-*.js` 约 433 KB（gzip 108 KB），CSS 约 75 KB |
| Tauri 调试构建 `tauri build --debug --no-bundle` | 退出码 0；产物 `app/src-tauri/target/debug/arthas-studio.exe` 约 **205.3 MB**（debug，GNU 链接） |
| @tauri-apps/api | ^2.13.0，与 Rust `tauri` 2.13.1 对齐（此前 2.1.0 会被 Tauri CLI 版本检查拒绝） |
| 全量验收脚本 `node probe/verify.mjs`（P1.6 阶段） | **87 PASS / 0 FAIL**（P0 37 项 + P1 29 项 + P1.5 11 项 + P1.6 10 项）；P4 完成后累计 136 PASS |

## 2. 实时监控（dashboard）真机验证

| 用例 | 操作 / 条件 | 实测结果 |
| --- | --- | --- |
| 自动连接与版本探测 | 启动 exe，本地 8563 已有 Arthas | 自动调用 `version` + `session`，顶栏/侧栏/页面显示“已连接 · Arthas 4.3.6”、`JVM · PID 18104`；控制台 0 error |
| 实时采样 | 默认 1s 间隔，执行 `dashboard -n 1 -i 500` | 单次约 0.5–0.8s；连续收到 38+ 帧；KPI、堆趋势、线程趋势、内存池、线程状态、最忙线程、GC、运行时信息均由真实事件渲染 |
| 图表悬停 | 鼠标移到堆趋势图中部 | 出现 tooltip：`15:54:47 · 已用堆 36.0 MiB · 已提交 62.0 MiB` |
| 暂停 / 继续 | 点击“暂停”等待 1.4s 后“继续采样” | 暂停时帧数保持 39 不变、状态“采样已暂停”；继续 1.7s 后增到 41 帧，状态“实时采样中” |
| 主题切换 | 点击顶栏主题按钮 | `data-theme` 切为 `dark`，图表/卡片/文字在深色下正常（见 `p1-live-dark-1440.png`）；切回 light 正常 |
| 最小宽度布局 | CDP 设备指标 1100×720 | `innerWidth=1100`、`scrollWidth=1090`，无横向滚动；KPI 2 列、主图表单列（见 `p1-live-1100.png`） |
| 连接设置弹窗 | 点击顶栏连接胶囊 | 弹窗显示当前地址、已连接状态与本地 Attach 步骤；表单 `id` 唯一（`duplicateIds=[]`） |
| 错误地址 | 在弹窗改为 `http://127.0.0.1:8564` 并连接 | 返回“连接失败 | 连接被拒绝：请确认目标 JVM 已启动 Arthas，且 http://127.0.0.1:8564 的 HTTP 端口可访问”；顶栏/页面/侧栏同步为失败状态 |
| 断开 / 重连 | 弹窗内点“断开”，再点“重新连接”；或失败后改回 8563 | 断开后回到未连接引导页；重连成功后恢复 4 个 KPI 并继续采样；0 error |
| 运行中断线自动重探 | 通过 HTTP API 执行 `stop` 停止 Arthas（demo JVM 存活，8563 关闭） | 连续采样失败后自动 `revalidate`，界面转为“连接失败”并展示引导页与错误原因（见 `p1-live-error.png`）；重新 Attach 同一 demo PID 后点击连接，恢复“已连接”与 4 个 KPI |

## 3. 内嵌 Arthas 终端真机验证

| 用例 | 输入命令 | 实测结果 |
| --- | --- | --- |
| 同步命令（version） | `version` | 完成（约 139 ms）→ 结构化显示 `Arthas 4.3.6`；可展开原始 exec 响应 |
| 未知命令 | `versiondashboard` | 失败（约 19–27 ms）→ 红色错误条显示 `java.lang.IllegalArgumentException: versiondashboard: command not found` |
| 内存快照 | `memory` | 完成（约 112 ms）→ Heap / Non-Heap 两张用量卡与进度条 |
| dashboard 同步模式 | `dashboard -n 1 -i 500` | 完成（约 521–546 ms）→ 摘要标签（堆/线程/GC）+ “在实时监控中查看 →”跳转链接 |
| trace 流式会话 | `trace -n 3 com.acme.demo.OrderService createOrder` | 自动进入流式会话，约 0.7–0.8s 完成；显示 enhancer、线程信息、调用树与耗时条（如 InventoryClient.reserve 60.8%、OrderMapper.insert 28.7%）；无 `?.?()` 空节点、无 Welcome 噪声 |
| watch 流式会话 | 示例命令（含 `-x 2 -n 3`） | 自动进入流式会话，约 0.4–0.6s 完成；显示 AtExceptionExit 27.14 ms、AtExit 35.15 ms 与 OGNL 对象文本；无 Welcome 噪声 |
| stack 流式会话 | `stack com.acme.demo.OrderService createOrder -n 1` | 约 0.2s 完成；显示线程名/daemon/优先级/时间戳与调用栈（无文件名显示 `Unknown Source`） |
| monitor 流式会话 | `monitor -c 3 com.acme.demo.OrderService createOrder -n 1` | 约 6.2s 完成；表格显示成功率 92.3%（24 成功 / 2 失败）、平均耗时 1.07s |
| 持续观测与停止 | 不带 `-n` 的 watch，运行约 1.3s 后点击“停止” | 运行中显示“流式会话运行中 · 已接收 N 个事件”与停止按钮，输入新命令被明确拒绝；点击停止后约 0.32–0.40s 收敛为“已停止”，提示观测会话已中断并关闭 |
| 历史与清屏 | ↑ / ↑ / ↓；清空按钮 | 依次回填上一条、上上条、下一条；清空后 blocks=0 并回到终端引导状态 |
| 原始事件保真 | 展开任意命令的“原始事件” | 显示完整 exec 响应或每次 pull_results 原始响应 JSON |
| 窄窗布局 | CDP 1100×720 下打开终端 | `docW=1100`、`docH=720`，无横向溢出，终端 shell 高 456px，输入栏完整可见（见 `p1-console-1100.png`） |

## 4. 已截取的真机截图

- 实时监控：`p1-live-1440.png`（浅色上半屏）、`p1-live-1440-lower.png`（浅色下半屏）、`p1-live-dark-1440.png`（深色）、`p1-live-1100.png`（1100×720）
- 内嵌终端：`p1-console-1440.png`（顶部命令块）、`p1-console-trace-1440.png`（trace 调用树）、`p1-console-1440-bottom.png`（watch/stack 区域）、`p1-console-dark-1440.png`（深色）、`p1-console-1100.png`（1100×720）
- 连接管理：`p1-connect-dialog.png`（连接弹窗）、`p1-live-error.png`（断线/失败引导页）

## 5. 实测发现与已知限制

1. **Arthas 4.3.6 `trace` 事件外层包装**：`root` 可能是线程级包装（`children[0]` 才是业务方法节点，`threadName/timestamp` 在包装层）。渲染器已兼容两种形态并按方法节点计算百分比；`nodeCount` 与展开节点一致。
2. **`watch` 的 AtExceptionExit cost 单位异常**：同一版本实测中偶发返回纳秒量级原始值（例如 `25948871.9193`，换算约 25.95 ms），多数情况返回毫秒值（如 27.14 ms、76.88 ms）。终端对 `AtExceptionExit` 且 `cost > 1,000,000` 按纳秒格式化，其余按毫秒格式化，并在 `title` 中保留原始值；这是针对实测异常的展示兼容，不代表协议保证。
3. **流式会话范围（P1）**：终端同一时刻只允许一个流式会话，用于 watch / trace / stack / monitor / `tt -t` / 无 `-n` 的 dashboard；停止流程为 `interrupt_job` + `close_session`。多任务并行管理、任务列表与重连恢复属于 P2 任务中心。
4. **终端是 HTTP API 终端，不是 PTY/TTY**：P0 已确认 `cls/keymap` 仅支持 TTY，`jobs/kill/fg/bg/quit` 与 `plaintext/wc` 经 HTTP 不可用；P1 在客户端本地实现 `clear/cls`、历史与事件结构化渲染，不宣称覆盖 TTY 专用能力。
5. **连接能力边界**：当前仅支持明文 `http://` 本机地址；Rust 客户端尚未支持 Basic Auth / HTTPS，密码实例与 TLS 未验证。浏览器直接预览受 CORS 限制无法连接，桌面端通过 Tauri IPC + Rust TCP 客户端直连。
6. **运行时与打包边界**：只验证 debug + `--no-bundle`（GNU 工具链），release 构建 / MSI / NSIS 安装包未验证；运行 exe 需要 MinGW `bin` 在 PATH。测试时通过 `WEBVIEW2_USER_DATA_FOLDER` 与 `LOCALAPPDATA` 将 WebView2 实际数据（约 36 MB）放在 E 盘；但 Tauri/WebView2 仍会在 `%LOCALAPPDATA%\dev.arthasstudio.desktop` 创建一个 0 字节占位目录（测试后已用可恢复方式清理），应用内数据目录配置与完全避免 C 盘占位目录仍待后续处理。
7. **采样历史**：实时历史保存在内存中（最多 180 个采样点，1s 间隔约 3 分钟），刷新或断开后清空；持久化历史与时序导出未在 P1 实现。
## 6. P1.5 补充验收 · 启动选择运行中的 JVM 与进入后手动切换

> 需求：启动软件时可以图形化选择正在运行的 Java 程序，选择后直接监控；进入后也可以手动切换其他运行中的 Java 进程。
> 实现：Rust 新增 `list_java_processes`（本机 `jps -lm` 解析并过滤 `Jps` 与 `arthas-boot` 自身）与 `attach_jvm`（探测/复用已有 Arthas，或自动选择空闲端口启动 `arthas-boot --attach-only` 并等待 HTTP API 就绪）；前端新增启动时自动弹出的 JVM 选择器，并接入侧栏、实时监控页、终端顶栏与连接弹窗。

| 用例 | 操作 / 条件 | 实测结果 |
| --- | --- | --- |
| 启动自动弹出选择器 | 启动 Tauri 桌面端，本地无 Arthas、两个 demo JVM 正在运行 | 自动打开“选择正在运行的 Java 进程”弹窗；列表来自本机 `jps -lm`（实测发现 8–9 个 Java 进程），`demo-app.jar` 排在前面；每行显示名称、PID、JAR/Main 标签与主类/参数；顶部显示 JDK 路径；支持“刷新列表” |
| 选择后直接监控 | 在启动选择器点击 `demo-app.jar`（PID 35200）的“监控此进程” | 显示“正在附加并连接 PID 35200…”并锁定关闭/其他按钮 → 自动执行 `arthas-boot --attach-only --http-port 8563 --telnet-port 3658` → 校验 `version/session` 成功（约 6.8s）→ 选择器自动关闭 → 实时监控立即显示 4 个 KPI 并持续采样；浏览器控制台 0 error |
| 进入后手动切换 | 先连接 PID 35200，再启动第二个 demo JVM（PID 33588）；从实时监控页“选择 JVM”打开选择器 | 当前 PID 35200 行置顶并标记“当前连接 / 继续监控”，其他行显示“切换并监控”；点击 PID 33588 后先在空闲端口 8564 附加新实例并等待就绪，成功后再停止 35200 的旧 8563 托管实例；连接切到 `http://127.0.0.1:8564`，目标卡变为 `JVM · PID 33588`、KPI 恢复；两个 demo JVM 均保持存活 |
| 切换失败安全性 | 保持连接到 PID 33588（8564），选择禁止 Attach 的测试 JVM（`-XX:+DisableAttachMechanism`，PID 35808） | 选择器报错“Arthas 附加进程提前退出（exit code: 1）”，进度提示消失并恢复可操作；顶部仍显示“当前已连接 · PID 33588 · http://127.0.0.1:8564”，背后 KPI 保持 4 项；关闭选择器后继续采样（已接收 10 帧），0 console error；当前连接未被破坏 |
| 终端内切换 | 在“Arthas 终端”页点击顶栏“选择 JVM”，从 PID 33588 切回 PID 35200 | 选择器关闭后终端提示符由 `[arthas@33588]$` 变为 `[arthas@35200]$`；执行 `version` 返回“完成 · Arthas 4.3.6”；返回实时监控后目标为 PID 35200 且 KPI 正常 |
| 手动切换入口 | 侧栏目标卡、实时监控页“选择 JVM”、终端顶栏“选择 JVM”、连接设置弹窗“选择运行中的 JVM” | 各入口均可打开选择器；Esc 可关闭；连接设置弹窗与选择器之间可互相切换，无叠加；无 console error |
| 复用已有 Arthas 实例 | 先手动 Attach `arthas-boot --attach-only --http-port 8563` 到 PID 35200，再启动桌面端 | 桌面端自动连上 8563，选择器显示“当前已连接 · PID 35200”，行按钮为“继续监控”；后端 `attach_jvm(35200)` 返回 `reused=true, httpPort=8563, telnetPort=null, launcherPid=null`，未重复启动附加进程 |
| 复用实例的生命周期 | 复用外部手动 Attach 的 Arthas 后正常关闭应用 | 应用退出后 8563 仍保持可用（不会停止非本应用托管的 Arthas）；随后手动对 8563 执行 `stop` 才关闭 |
| 托管实例的关闭清理 | 通过选择器由桌面端自动附加并连接后，正常关闭窗口（WM_CLOSE） | 应用约 1s 内退出，8563 自动关闭（向托管 Arthas 发送 `stop`），两个 demo JVM 均保持存活；窗口 `CloseRequested` 与 `RunEvent::Exit` 均执行幂等清理 |
| 选择器窄窗布局 | 1100×720 视口 | 弹窗 780×585，顶部 68px / 底部 652px，完整位于视口内，footer 操作可见，无横向溢出 |
| 列表过滤与容错 | 本机同时存在 IntelliJ 等 Java 进程、无主类信息的 JVM、残留 `arthas-boot` 进程 | 已过滤 `Jps` 与 `arthas-boot` 自身；无主类信息的 JVM 以“Java 进程”显示且排在末尾；未对用户其他 Java 进程执行附加；附加失败会以错误条保留在选择器中并允许重试/刷新 |

**P1.5 范围与边界**

- 进程发现依赖本机 JDK 的 `jps`/`java`：查找顺序为 `ARTHAS_STUDIO_JAVA_HOME` → `JAVA_HOME` → `PATH` → `E:\MyDevelopTool\jdk\<版本>\bin`；`run-debug.ps1` 已自动设置 E 盘 JDK 与 `arthas-boot.jar` 环境变量。
- `arthas-boot.jar` 查找顺序为 `ARTHAS_STUDIO_BOOT_JAR` → exe 同目录 tools/ → 工程相对路径 `p0/tools/arthas-boot.jar`；后续做安装包时应将 jar 作为 Tauri 资源一并打包。
- 自动附加优先复用已附加到同一 PID 的既有 Arthas（探测 8563–8575）；否则选择空闲 HTTP 端口（8563–8575）与 Telnet 端口（3658–3688）。首次附加通常落在 8563；切换目标时新实例先占用下一个空闲端口（如 8564）并等待就绪，成功后才停止由本应用托管的旧实例并释放旧端口；失败时保留当前连接与旧实例。应用同一时刻只托管一个自动附加实例，任何切换/关闭都不会结束目标 Java 进程。
- 附加过程约 5–8 秒，期间选择器显示进度并锁定操作；目标 JVM 禁止 Attach（已用 `-XX:+DisableAttachMechanism` 实测）、端口不可用或 `jps` 缺失时显示后端中文错误；附加/连接失败后前端会重新校验当前连接，避免界面与实际状态不一致。`jps` 无法读取主类的进程仍会列出但标记为“Java 进程”。
- 进程发现与清理边界：`jps` 只能看到当前用户有权限读取的本机 JVM（其他用户/容器内进程不可见）；JAR 路径含空格的 `jps` 解析已有 Rust 单测覆盖。正常关闭窗口会在 `CloseRequested`/`RunEvent::Exit` 停止托管 Arthas（目标失联时跳过 HTTP stop，实测正常关窗与目标已退出两种场景均在 1 秒内完成）；强制终止应用进程或应用崩溃不会触发清理，可能留下托管 Arthas，重新启动后选择同一 PID 会探测并复用，也可手动 `stop` 或重启目标进程。
## 7. P1.6 界面增强验收 · 内存池排序/柱状图与关闭程序

> 需求：内存池顺序改为 Eden → Survivor(S1/S2) → Old → Metaspace；增加柱状图视图切换；页面增加“关闭程序”按钮，确认后断开并停止 Arthas、清理附加进程并退出软件。

| 用例 | 操作 / 条件 | 实测结果 |
| --- | --- | --- |
| 条形视图顺序 | 连接 demo JVM（PID 29328，G1 GC）后查看“内存池” | 堆内存池顺序固定为 **G1 Eden Space → G1 Survivor Space → G1 Old Gen**；非堆内存池为 **Metaspace → Compressed Class Space → CodeHeap Non-NMethods → CodeHeap Profiled NMethods → CodeHeap Non-Profiled NMethods**（5 个非堆池全部展示）；此前因按事件原始顺序/按已用大小排序造成的 Survivor 排在 Eden 前等问题已消除。G1 仅返回单个 `g1_survivor_space`；若目标 JVM 同时返回 S1、S2 两个池，会按 S1 → S2 排序 |
| 柱状图视图切换 | 点击内存池卡右上角「柱状图」 | 切换为竖向柱状图：堆/非堆两组共 8 根柱，柱高=使用率（实测 Eden 33.3%、Survivor 99.3%、Old 49.3%；Meta 98.7%、Class 94.6%、Code N 47.8%、Code P 99.8%、Code NP 66.8%），柱顶百分比、底部短名与已用 MiB，悬停 title 给出完整池名/已用/已提交/使用率；按钮 aria-pressed 正确，偏好写入 localStorage（`arthas-studio-pool-view` = chart/bars），切回「条形」恢复有序列表 |
| 柱状图窄窗 | 1100×720 视口查看柱状图卡 | 无横向溢出（innerWidth=1100，scrollWidth=1090），内存池卡 810×400，8 根柱全部可见（p1-pools-bar-chart-1100.png） |
| 关闭程序按钮（托管附加） | 通过启动选择器自动附加并连接到 PID 29328 后，点击侧栏底部「关闭程序」 | 弹出确认框，列出“断开当前连接（Arthas 4.3.6 · PID 29328 · http://127.0.0.1:8563）/ 停止 Arthas 服务 / 关闭软件”，说明不会结束目标 Java 进程；点击“取消”或按 Esc 不产生副作用（仍保持连接） |
| 确认断开并关闭（托管） | 再次点击「关闭程序」→「断开并关闭」 | 应用退出（APP_ALIVE=False）；8563 端口关闭；无 arthas-boot 残留（ARTHAS_BOOT_COUNT=0）；目标 demo JVM 保持存活 |
| 关闭程序按钮（外部手动 Attach） | 先手动 `arthas-boot --attach-only --http-port 8563` 附加 PID 29328，再启动应用自动连接；点击「关闭程序」→「断开并关闭」 | 应用退出；外部手动 Attach 的 8563 服务同样被 stop（端口关闭，手动 attach 启动器退出，ARTHAS_BOOT_COUNT=0），目标 demo JVM 仍存活 |
| 视觉检查 | 浅色/深色/1100×720 | 更新 `p1-live-1440.png`（新顺序 + 视图切换 + 侧栏关闭按钮）、`p1-live-dark-1440.png`；新增 `p1-pools-bar-chart.png`、`p1-pools-bar-chart-1100.png`；侧栏「关闭程序」按钮在展开/折叠状态均可见（折叠时仅显示电源图标）；0 console error |

**P1.6 范围说明**

- 内存池柱状图纵轴为“使用率（已用 / 已提交）”，与条形视图一致；具体已用/已提交 MiB 在柱底与 tooltip 中给出。不会为未返回的池伪造数据（例如 G1 只返回单个 Survivor 池，因此只画一根 Survivor 柱）。
- **「关闭程序」按钮**会停止当前连接的 Arthas（包括手动外部 Attach）以及本应用托管的附加实例，然后退出软件；**普通点击窗口 X 关闭时**仍只停止本应用托管实例、保留外部 Arthas（与第 6 节一致）。
- 以上两种关闭方式都不会结束目标 Java 进程，也不会删除应用配置或数据；强制杀进程/崩溃不触发清理的边界仍适用。


