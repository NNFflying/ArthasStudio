# P2 验收记录 · 观测工作台与任务中心

> 验收环境：Arthas **4.3.6** · JDK **21.0.12.1** · Windows 11 · 演示 JVM `p0/demo-app/target/demo-app.jar`（PID 28008）· Tauri 2 调试版（rustc 1.100.1 GNU + GCC 16.2.0）
> 验证方式：真实桌面窗口 + WebView2 远程调试（CDP）操作递归与真实 HTTP API，逐项核对 DOM 文本、状态、命令预览与截图；全程控制台 **0 error / 0 exception**。

## 1. 交付模块

| 模块 | 文件 | 能力 |
| --- | --- | --- |
| 任务编排 Context | `state/TaskContext.tsx` | 每个任务独立 `init_session → async_exec → pull_results`，支持 TTL、interrupt_job + close_session 清理、错误 ANSI 去除；最多保留 60 个任务/每任务 2000 事件 |
| 观测工具层 | `lib/observation.ts` | watch/trace/stack/monitor/tt/line 命令构建器、OGNL 文本解析器、耗时统计与导出（JSON/CSV） |
| 共享组件 | `components/ObjectTreeViewer.tsx`、`components/StreamToolbar.tsx` | 可折叠对象树（复制节点值）、流式任务工具栏（脉冲状态/命中数/耗时/TTL/停止/清空） |
| 方法观测 | `pages/WatchPage.tsx` | 查询构建器（类/方法/条件/表达式/变量 Chips/事件点/高级参数）、实时调用流、对象树、耗时直方图、P95、筛选、JSON/CSV 导出、本页任务切换 |
| 链路分析 | `pages/TracePage.tsx` | Trace/Stack 模式；Trace 调用树（线程包装兼容、异常节点红色标记、热点聚合 Top）；Stack 按线程分组、应用帧高亮、复制/导出 |
| 时空隧道 | `pages/TtPage.tsx` | tt -t 录制、记录表（INDEX/时间/耗时/RET/对象/方法）、tt -i 详情、tt -w 观察表达式（对象树）、重放确认（ThreadLocal 与真实执行提示、replay-times/interval）、tt -d 删除、tt --delete-all 确认、tt -l 提示 |
| 源码行探针 | `pages/LinePage.tsx` | line --list-lines 发现、方法签名分组、行号 Chips 多选（精确行号）、表达式/条件/展开层级/栈开关、命中列表与对象树 |
| 任务中心 | `pages/TasksPage.tsx` | 活动/历史页签、汇总卡、后台任务持续运行、停止/全部停止、移除/清理历史、查看结果跳转 |
| 导航与顶栏 | `navigation.tsx`、`Topbar.tsx`、`App.tsx` | 5 个 P2 页面由占位改为真实工作台；顶栏显示活动任务数并可跳转任务中心 |

## 2. 真机验收结果

| 用例 | 操作 / 条件 | 实测结果 |
| --- | --- | --- |
| 方法观测 Watch 启动与命中 | 默认示例 `com.acme.demo.OrderService.createOrder`，事件点 -f，`-x 2 -n 20` | 生成等效命令 `watch -f com.acme.demo.OrderService createOrder '{params, returnObj, throwExp}' -x 2 -n 20`；启动后约 0.9s 内收到 4 条命中，最终 20 条完成；状态“监听中 → 已完成”；命中/异常/最小/平均/P95/最大 = 20/2/44.06ms/50.16ms/77.59ms/78.18ms；12 根直方图柱；对象树显示 8 行（params/returnObj/throwExp）；顶栏“任务 1” |
| Watch 无 -n 提示 | 清空次数输入框 | 命令不含 `-n`；显示黄色提示“未填写 -n：无次数限制，将由桌面端 TTL（5 分钟）自动停止”；启动后任务显示 TTL 300s 倒计时 |
| 链路 Trace 调用树 | 默认示例，`trace -n 10 com.acme.demo.OrderService createOrder` | 约 3s 后已完成 10 次调用（异常 1、最慢 78.84ms、热点 12）；选中调用展示 16 个节点（OrderService.createOrder → CreateOrderCmd.skuId():23 … → OrderMapper.insert():33 等）；异常调用卡片带红色左边框，调用树含 `throw` 标记 1 个；热点 Top 首行 OrderService.createOrder() 总耗时 458.95ms / self 458.95ms / 9 次 |
| Trace 参数兼容性 | 在真实 JVM 对比多组参数 | 实测 **Arthas 4.3.6 的 trace 不接受 `-x`**：`trace -n 3 -x 1 …` 返回 `No class or method is affected`（`classCount=0`），而 `trace -n 3 …` 正常。已从 Trace 构建器移除 `-x` 并补充失败时的可操作提示（reset/sc 建议）；watch/stack/line 的 `-x` 实测正常保留 |
| Stack 调用栈 | 切到 Stack 模式，`stack -n 5 com.acme.demo.OrderService createOrder` | 约 2.6s 后已完成 5 个调用栈、2 个线程；每条显示线程名/daemon/prio/时间戳/3 帧与“复制调用栈”；应用帧（OrderService.createOrder、DemoApplication.lambda$main$0）高亮，JDK 帧（java.lang.Thread.run）普通显示；高亮应用帧共 10 个 |
| TT 录制 | 默认 `tt -t -n 10 com.acme.demo.OrderService createOrder` | 录制完成；记录表显示行（如 index 1012、时间、47.31ms、RET、对象 0x638b9693、OrderService.createOrder、详情/重放/删除按钮） |
| TT 详情与观察表达式 | 点击首行“详情”，再点击“执行观察” | 详情通过 `tt -i 1012` 返回 params（orderNo/quantity/skuId）、returnObj、throwExp 三块；`tt -w '{params, returnObj, throwExp}' -x 2 -i 1012` 返回对象树（@ArrayList(3) → params/返回对象/异常 共 8 行）且无错误 |
| TT 重放与清空确认 | 点击“重放”/“清空全部记录”后取消 | 重放弹窗明确提示 ThreadLocal 丢失与“真实执行一次方法调用”，显示等效命令 `tt -i 1012 -p` 与 replay-times/interval；清空弹窗提示 `tt --delete-all` 不可撤销；均支持取消且无副作用 |
| 源码行探针 Line | 填入 `com.acme.demo.OrderService`/`createOrder` → 点击“列出可插桩行” | 调用 `line --list-lines --class … --method …` 返回 2 个方法签名（12 行 + 2 行，共 14 个可插桩行）；切换签名显示 23–35 行号 Chips；勾选第 34 行后按钮可用，等效命令 `line --class … --method … --line 34 --express '{params, localVarMap}' -n 10 -x 2` |
| Line 探针启动与命中 | 点击“启动行探针” | 启动后约 2s 内收到命中（11 条）；列表显示 #11 / L34 / 47.41ms / order-worker-2 / 时间戳；详情对象树 11 行，原始 value 含 params 与 localVarMap |
| 任务中心 | 启动无 -n 的 watch（TTL 300s）后离开页面进入任务中心 | 活动任务 1 个：卡片显示监听中、命中数、TTL 300s、job #、PID、查看结果/停止；后台任务离开页面后继续运行 |
| 全部停止 | 点击“全部停止” | 向对应会话发送 interrupt_job 并 close_session；对运行中的 watch 切换为“已停止”，可“移除”；汇总卡运行中任务回到 0；历史页显示已完成任务（含 trace/watch/stack 等），错误信息去除 ANSI |
| 错误信息清理 | 查看历史中失败任务（No class or method is affected） | 任务中心错误文本不含 `\u001b[…m` 转义序列 |
| 1100×720 布局 | 视口 1100×720 查看 Watch 工作台 | `innerWidth=1100`、`scrollWidth=1090` 无横向溢出；单列布局正常（表单单列、结果区单列） |
| 关闭程序回归 | 点击侧栏“关闭程序”并确认 | 应用退出，8563 端口关闭，目标 demo JVM 保持存活；无残留进程或端口 |

## 3. 已截取的真机截图

- `p2-trace.png`（Trace 调用树 + 热点聚合，选中普通调用）
- `p2-stack.png`（Stack 按线程分组调用栈，应用帧高亮）
- `p2-tt.png`（TT 录制记录表 + 详情 + 观察表达式对象树）
- `p2-line.png`（Line 可插桩行选择 + 命中流 + 对象树）
- `p2-tasks.png`（任务中心活动/历史与汇总卡）

## 4. 构建与自动校验

| 项目 | 结果 |
| --- | --- |
| 前端构建 `tsc --noEmit && vite build` | 通过；JS 约 515 KB（gzip 约 131 KB），CSS 约 102 KB |
| Tauri 调试构建 `tauri build --debug --no-bundle` | 退出码 0；`app/src-tauri/target/debug/arthas-studio.exe` 约 **205.6 MB**（debug，GNU 链接） |
| Rust 单测 `cargo test --lib` | **7 passed / 0 failed** |
| 全量验收 `node probe/verify.mjs`（P2 阶段） | **110 PASS / 0 FAIL**（P0 37 + P1 29 + P1.5 11 + P1.6 10 + P2 23）；P4 完成后累计 136 PASS |
| 演示 JAR | 本轮工作区 `demo-app/target/demo-app.jar` 曾被清理，已用 Maven 离线重建（1,004,881 字节）并用于真机验收 |

## 5. 实测发现与范围边界

1. **trace 没有 `-x` 展开选项**：P0 的 help trace 元数据也表明 trace 只支持 `-n/-c/-m/-E/-v/--skipJDKMethod/--exclude-class-pattern/-p/-L/--listenerId/--timeout`；实测传入 `-x` 会报 `No class or method is affected`。Trace 构建器已移除该字段，并在失败时展示可操作提示。
2. **trace 事件外层 thread 包装**：与 P1 结论一致，`root.children[0]` 才是方法节点；渲染与热点聚合已按此解析，同时兼容直接的 method 根。
3. **watch 的 AtExceptionExit cost 单位异常**：实测偶尔返回纳秒量级原值，P2 统计与卡片沿用 P1 兼容逻辑（>1,000,000 按纳秒格式化），原始值保留在 tooltip。
4. **TT 列表/删除/清空通过同步 exec 执行**：`tt -l / tt -i / tt -w / tt -d / tt --delete-all` 使用 `exec`；`tt -t` 录制走独立流式会话；重放 `tt -i <index> -p` 属于变更操作，统一弹窗确认并说明 ThreadLocal 丢失。
5. **服务端后台 Job**：`jobs / kill / fg / bg` 经 HTTP API 不可用（P0 已证实），任务中心当前只管理 GUI 独立会话任务，不伪造服务端 Job 管理；相关说明显示在任务中心底部。
6. **TT 录制计数**：当录制事件为 `timeFragmentList` 时每次事件可携带 1 条记录，任务中心命中数以 `tt` 事件数计；行表显示最近批次记录。
7. **Scope**：P2 交付 watch / trace+stack / tt / line 与任务中心；monitor 尚未做专用页面（可在终端流式运行）；动态 Trace 下钻、TT 检索筛选（`tt -s`）、Monaco 编辑器、SQLite 审计未在本轮实现。
