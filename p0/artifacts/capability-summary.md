# P0 协议探针摘要 · Arthas Studio

- 生成时间：2026-12-16T03:54:27.478Z
- 基线：Arthas 4.3.6 · JDK 21 / Windows 11 / local attach via arthas-boot --attach-only
- 官方命令总数：**54**（help 动态列出 47，静态补齐 7）
- 探针记录：80 条（每条命令至少 1 条）；至少有一条 ok/stopped 探针的命令：44/54；stop 按预期断开（计入连接控制验证）
- 原生结构化事件命令：40；HTTP 不可用/TTY 专用：7；需客户端实现：3；目标环境受限/待复测：2

## 关键发现
- **[F01 · fact] help 只列出 47 条命令，缺少 7 条终端/管道级命令** — help 返回 47 条命令的结构化元数据；54 条官方命令中，quit、plaintext、wc、jobs、kill、fg、bg 不在 help 列表中。命令目录必须把 help 动态结果（含外部命令）与静态补齐清单合并。
- **[F02 · limitation] jobs / kill / fg / bg / quit 无法经 HTTP API 执行** — 这 5 条命令通过 exec 调用返回 state=FAILED、message="Exec command failed:java.lang.IllegalArgumentException: <cmd>: command not found"；plaintext、wc 直接调用也同样 command not found。GUI 的托管任务用会话池 + interrupt_job 停止，命令台的原生终端能力需 P1 另行验证 TTY/WebSocket 通道。
- **[F03 · limitation] cls 与 keymap 仅支持 TTY 会话** — HTTP exec 返回 status -1：Command cls/keymap is only support tty session。GUI 应在客户端实现清屏与快捷键说明，不依赖服务端命令。
- **[F04 · limitation] plaintext / wc / tee 在 HTTP 结构化路径下不可靠** — plaintext 与 wc 直接执行报 command not found；作为管道时 plaintext/wc 不改变结构化事件（wc 仍返回完整 sysprop 事件）。tee 的管道输出正常但文件大小为 0 字节。三者均应由客户端实现或标注为 TTY 能力。
- **[F05 · fact] 原生结构化事件覆盖 40 条命令** — 多数核心命令直接返回 JSON 事件而非纯文本。重点：dashboard（gcInfos/memoryInfo/runtimeInfo/threads）、thread（busyThreads/stackTrace）、trace（root 调用树 + nodeCount）、stack（stackTrace 数组）、monitor（monitorDataList）、tt（timeFragmentList / timeFragment）、line（line-list.lines / line 事件）、jfr、sc（classInfo）、dump（dumpedClasses）、retransform（retransformEntries，含 bytes 原始数组需裁剪）。
- **[F06 · fact] watch / ognl / vmtool / getstatic 的事件是"结构化外壳 + 文本值"** — watch 事件有 accessPoint/cost/className/methodName/ts 等字段，但 value 是 OGNL 美化文本；json-format 实验（options json-format true）后 value 仍是字符串（类型=string），需要 JSON.parse 或文本解析。ognl.value、vmtool.value、getstatic.field 同为 OGNL 文本。
- **[F07 · fact] HTTP API 7 个动作全部验证通过** — exec、init_session、join_session、async_exec、pull_results、interrupt_job、close_session 全部成功（allOk=true）。其中 pull_results 用 join_session 返回的新 consumer 拉取到了 dashboard 事件，证明多人/多消费者共享会话可用；interrupt_job 成功中断持续命令。
- **[F08 · limitation] 当前 Windows 目标上的两个环境限制：profiler 与 perfcounter** — profiler 在该 Windows 目标上返回 "Current OS do not support AsyncProfiler, Only support Linux/Mac."，未产生输出；perfcounter 在 JDK 21 上提示需要 add-opens/add-exports，探针按文档加了 4 个 JVM 参数后仍报同一错误。两者需在 Linux 目标/JDK17 复测，GUI 必须按目标环境预检。
- **[F09 · fact] JFR 与热更新链路在 JDK 21 上可用，且记录号/条目 ID 必须动态解析** — JFR recording id 本次为 2（非固定 1），start/status/dump/stop 成功并生成文件（jfrDumpExists=true）。retransform 完成 apply→list→delete→trigger→deleteAll；redefine 原样字节码 no-op 成功；TT 完成 record→list→inspect→watch-expression→delete-one→delete-all。
- **[F10 · fact] 本地默认未鉴权；auth 行为已采样** — auth 无参数返回 statusCode 0 / "Authentication result: false, Need authentication: false"；错误密码返回 statusCode 1。HTTP API Basic Auth 需在带密码配置的实例另行验证（P1）。stop 执行后连接断开且 8563 不再可达，符合预期。

## HTTP API 7 动作

| Action | 结果 | 说明 |
| --- | --- | --- |
| exec | 通过 | 同步执行 version，返回 state=SUCCEEDED |
| init_session | 通过 | 创建独立会话，返回 sessionId/consumerId |
| join_session | 通过 | 加入同一会话，分配新的 consumerId |
| async_exec | 通过 | 提交 dashboard -i 400 -n 50，返回 SCHEDULED + jobId |
| pull_results | 通过 | 使用 join_session 得到的新 consumer 长轮询拉取到 dashboard 事件 |
| interrupt_job | 通过 | 中断 dashboard 任务，返回 SUCCEEDED |
| close_session | 通过 | 关闭会话，返回 SUCCEEDED |

## 54 条命令逐项结果

| 命令 | 中文 | 分组 | 风险 | 阶段 | help | 结论 | 主要结果类型 | 探针数 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| dashboard | 实时数据面板 | JVM 运行与配置 | 只读 | P1 | 是 | 结构化事件 | dashboard | 1 |  |
| jvm | JVM 运行时信息 | JVM 运行与配置 | 只读 | P1 | 是 | 结构化事件 | jvm | 1 |  |
| memory | 内存与内存池 | JVM 运行与配置 | 只读 | P1 | 是 | 结构化事件 | memory | 1 |  |
| thread | 线程与线程栈 | JVM 运行与配置 | 只读 | P1 | 是 | 结构化事件 | thread | 1 |  |
| heapdump | 堆转储 | JVM 运行与配置 | 变更 | P3 | 是 | 结构化事件 | heapdump | 1 |  |
| perfcounter | 性能计数器 | JVM 运行与配置 | 只读 | P3 | 是 | 需 JVM 参数/待复测 | — | 1 | JDK 21 + Windows 11 返回提示：需在启动参数加入 add-opens/add-exports。 |
| sysprop | 系统属性 | JVM 运行与配置 | 变更 | P3 | 是 | 结构化事件 | sysprop | 1 |  |
| sysenv | 环境变量 | JVM 运行与配置 | 只读 | P3 | 是 | 结构化事件 | sysenv | 1 |  |
| vmoption | VM 诊断参数 | JVM 运行与配置 | 变更 | P3 | 是 | 结构化事件 | vmoption | 1 |  |
| logger | Logger 与级别 | JVM 运行与配置 | 变更 | P3 | 是 | 结构化事件 | logger | 1 |  |
| mbean | MBean 属性 | JVM 运行与配置 | 只读 | P3 | 是 | 结构化事件 | mbean | 1 |  |
| vmtool | JVMTI 对象工具 | JVM 运行与配置 | 变更 | P3 | 是 | 结构化事件 | vmtool | 1 | getInstances 返回 value 字段为 OGNL 美化文本；actions 列表见 help（getInstances/forceGc/heapAnalyze/referenceAnalyze/interruptThread/mallocTrim/mallocStats）。 |
| getstatic | 静态字段 | JVM 运行与配置 | 只读 | P3 | 是 | 结构化事件 | getstatic | 1 |  |
| ognl | OGNL 表达式 | JVM 运行与配置 | 变更 | P3 | 是 | 结构化事件 | ognl | 1 | 返回 value 字段为 OGNL 美化文本（如 @String[21.0.12.1]），需要解析/美化组件。 |
| classloader | ClassLoader 信息 | 类与字节码 | 只读 | P3 | 是 | 结构化事件 | classloader | 3 |  |
| classloader-metaspace | ClassLoader Metaspace 统计 | 类与字节码 | 只读 | P3 | 是 | 结构化事件 | classloader-metaspace | 1 |  |
| sc | 搜索已加载类 | 类与字节码 | 只读 | P3 | 是 | 结构化事件 | sc | 2 |  |
| sm | 搜索类方法 | 类与字节码 | 只读 | P3 | 是 | 结构化事件 | sm | 1 |  |
| jad | 反编译类源码 | 类与字节码 | 只读 | P3 | 是 | 结构化事件 | jad | 1 | 返回 source 文本与 mappings（反编译行号 ↔ 源行号）；代码高亮与只读展示由前端完成。 |
| dump | 导出类字节码 | 类与字节码 | 变更 | P3 | 是 | 结构化事件 | dump | 1 | dumpedClasses 返回 classLoaderHash/classloader/location 等；本次用于 retransform/redefine 的 HotfixTarget.class 路径来自此结果。 |
| mc | 内存编译 Java | 类与字节码 | 变更 | P3 | 是 | 结构化事件 | mc | 1 | 编译 CompileProbe.java 成功，files 返回输出 .class 路径；产物存在于临时目录。 |
| redefine | 重定义类字节码 | 类与字节码 | 高危 | P3 | 是 | 结构化事件 | redefine | 1 | 用已 dump 的 HotfixTarget.class 原样字节码做 no-op redefine，返回 redefinedClasses:[com.acme.demo.HotfixTarget]；之后 version 仍正常。 |
| retransform | 重新转换类字节码 | 类与字节码 | 高危 | P3 | 是 | 结构化事件 | retransform | 5 | 完整链路成功：apply（返回 ids:[1]）→ retransform -l → 删除条目 → --classPattern 触发 → --deleteAll。 |
| watch | 方法调用观测 | 观测诊断与性能 | 观测 | P2 | 是 | 结构化事件 | watch | 1 | watch 事件含 accessPoint/cost/className/methodName/ts 等结构化字段；value 为 OGNL 美化文本（非 JSON 对象）。 |
| trace | 方法内部链路耗时 | 观测诊断与性能 | 观测 | P2 | 是 | 结构化事件 | trace | 1 |  |
| stack | 方法调用栈 | 观测诊断与性能 | 观测 | P2 | 是 | 结构化事件 | stack | 1 |  |
| monitor | 方法周期监控 | 观测诊断与性能 | 观测 | P2 | 是 | 结构化事件 | monitor | 1 | two-cycles: 持续流命令，捕获 2 个内容事件后通过 interrupt_job 停止（符合采集策略）。 |
| tt | 时空隧道 | 观测诊断与性能 | 观测 | P2 | 是 | 结构化事件 | tt | 6 | 录制/列表/查看/观察表达式/删除指定记录/清空全部均成功；录制返回 timeFragmentList（index/cost/params/returnObj/throwExp 等）。 |
| line | 源码行探针 | 观测诊断与性能 | 观测 | P2 | 是 | 结构化事件 | line-list, line | 2 | line --list-lines 返回 line-list（lines 数组、methodDesc、sourceFile）；line 探针命中 2 次并返回 2 条 line 事件。 |
| profiler | 性能采样与火焰图 | 观测诊断与性能 | 观测 | P4 | 是 | 目标环境受限 | — | 4 | 当前 Windows 目标 JVM 上 list/start/status/stop 均返回 AsyncProfiler error: Current OS do not support AsyncProfiler, Only support Linux/Mac。 |
| jfr | JFR 记录 | 观测诊断与性能 | 观测 | P4 | 是 | 结构化事件 | jfr | 4 | start/status/dump/stop 全成功；本次 recording id 从 start 输出动态解析为 2（不是固定 1）。 |
| auth | 会话鉴权 | 会话、安全与全局 | 只读 | P1 | 是 | 仅状态/消息 | — | 2 | 本地无密码配置：auth 无参数返回 statusCode 0, message: Authentication result: false, Need authentication: false。 |
| options | 全局开关 | 会话、安全与全局 | 变更 | P3 | 是 | 结构化事件 | options | 3 |  |
| session | 当前会话信息 | 会话、安全与全局 | 只读 | P1 | 是 | 结构化事件 | session | 1 |  |
| version | Arthas 版本 | 会话、安全与全局 | 只读 | P1 | 是 | 结构化事件 | version | 2 |  |
| reset | 复位增强类 | 会话、安全与全局 | 变更 | P3 | 是 | 结构化事件 | reset | 1 |  |
| stop | 停止 Arthas 服务端 | 会话、安全与全局 | 高危 | P1 | 是 | 连接控制 | — | 1 | 执行 stop 后 HTTP 连接立即断开（fetch failed），随后探测 8563 不可达（serverReachableAfterStop=false），符合 stop 关闭服务端的语义。 |
| quit | 退出当前客户端 | 会话、安全与全局 | 会话 | P1 | 否 | HTTP 不可用 | — | 1 | help 未列出；HTTP exec 返回 FAILED: ... quit: command not found。 |
| grep | 管道过滤 | 管道与后台任务 | 只读 | P4 | 是 | 结构化事件 | sysprop | 1 | grep 在 help 中且能过滤结构化事件：sysprop \| grep java 的 props 从 52 项缩减为 java.version 单项。 |
| plaintext | 去除 ANSI | 管道与后台任务 | 只读 | P4 | 否 | 客户端实现 | echo | 2 | help 未列出；直接执行返回 command not found。 |
| wc | 行数统计 | 管道与后台任务 | 只读 | P4 | 否 | 客户端实现 | sysprop | 2 | help 未列出；直接执行 wc -l 返回 command not found。 |
| jobs | 后台任务列表 | 管道与后台任务 | 只读 | P4 | 否 | HTTP 不可用 | — | 1 | help 未列出；HTTP exec 返回 FAILED: Exec command failed ... jobs: command not found。 |
| kill | 终止后台任务 | 管道与后台任务 | 变更 | P4 | 否 | HTTP 不可用 | — | 1 | help 未列出；HTTP exec 返回 FAILED: ... kill: command not found。 |
| fg | 任务转到前台 | 管道与后台任务 | 变更 | P4 | 否 | HTTP 不可用 | — | 1 | help 未列出；HTTP exec 返回 FAILED: ... fg: command not found。 |
| bg | 任务放回后台 | 管道与后台任务 | 变更 | P4 | 否 | HTTP 不可用 | — | 1 | help 未列出；HTTP exec 返回 FAILED: ... bg: command not found。 |
| base64 | Base64 编解码 | 命令台与基础工具 | 只读 | P4 | 是 | 结构化事件 | base64 | 2 |  |
| cat | 查看文件内容 | 命令台与基础工具 | 只读 | P4 | 是 | 结构化事件 | cat | 1 |  |
| cls | 清屏 | 命令台与基础工具 | 只读 | P1 | 是 | 仅 TTY | — | 1 | HTTP exec 返回 status -1: Command cls is only support tty session。 |
| echo | 输出文本 | 命令台与基础工具 | 只读 | P1 | 是 | 结构化事件 | echo | 1 |  |
| help | 命令帮助 | 命令台与基础工具 | 只读 | P1 | 是 | 结构化事件 | help | 1 | help 返回结构化 commands 数组（name/summary），但 arguments/options 为空；help <cmd> 才返回 detailCommand（usage/arguments/options/description）。 |
| history | 命令历史 | 命令台与基础工具 | 只读 | P1 | 是 | 结构化事件 | history | 1 |  |
| keymap | 快捷键列表 | 命令台与基础工具 | 只读 | P4 | 是 | 仅 TTY | — | 1 | HTTP exec 返回 status -1: Command keymap is only support tty session。 |
| pwd | 工作目录 | 命令台与基础工具 | 只读 | P1 | 是 | 结构化事件 | pwd | 1 |  |
| tee | 输出同时写文件 | 命令台与基础工具 | 变更 | P4 | 是 | 副作用未生效 | echo | 1 | help 未列出；管道 echo hello-tee \| tee <file> 返回 echo 事件，但目标文件大小为 0 字节（未写入）。 |

## 产物索引

- artifacts/capability-matrix.json：机器可读能力矩阵（54 条命令、探针记录、结论与备注）
- artifacts/capability-summary.md：本文件
- artifacts/api-actions.json：7 个 HTTP API 动作实测记录
- artifacts/json-format-experiment.json：watch 在 json-format 开关下的 value 形态实验
- artifacts/raw/commands/<cmd>.json：逐命令原始请求/响应夹具（含 async session 的 pulls）
- artifacts/raw/help/_schema.json 与 artifacts/raw/help/<cmd>.json：47 条命令的参数 schema 原样数据
- artifacts/run-summary.json：环境、生命周期与汇总

> 说明：探针在 Windows 11 + JDK 21 上运行，profiler 与 perfcounter 的目标环境限制不代表其他平台不可用；"HTTP 不可用" 指当前 Arthas 4.3.6 HTTP API 行为，需在 P1 决定 TTY/WebSocket 终端的补足方式。