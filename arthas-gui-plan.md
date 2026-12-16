# Arthas Studio — Arthas GUI 产品规划

> 规划基线：[Arthas 官方文档](https://arthas.aliyun.com/doc/)（页面显示 v4.3.6，资料核对日期 2026-12-16）
> 配套可视化蓝图：[arthas-gui-blueprint.html](./arthas-gui-blueprint.html)

## 1. 产品定位

**一句话定位：** 把 Arthas 的全部诊断能力收进一个现代桌面工作台——高频动作有结构化界面，长尾能力有原生命令台兜底，屏幕上永远能看到“我正在对哪个 JVM 执行什么命令”。

**暂定名：** Arthas Studio（桌面端，不替代 Arthas 服务端）。

**三条产品原则**

1. **命令行是唯一事实源。** 每个可视化表单都实时生成并展示等效 Arthas 命令；可一键复制或在命令台打开。GUI 不重写诊断逻辑，只做参数组装、会话编排、结果解析和可视化。
2. **100% 覆盖 = 54 个官方命令 + 所有运行机制。** 覆盖范围不仅是 JVM/类/方法诊断命令，还包括管道（grep / plaintext / wc）、后台任务（jobs / kill / fg / bg）、批处理、全局 options、鉴权、HTTP API、Tunnel / Web Console、MCP（实验性）、外部命令（SPI）。长尾命令在命令台与“命令目录”中原样可用，不会因为界面没做表单而消失。
3. **生产环境先讲安全，再讲效率。** 观测类命令会做字节码增强、部分命令会改运行时状态或写文件。GUI 必须显式呈现风险、默认限额、全局活动指示、可审计、可停止、可复位。

**非目标（首版不做）**

- 不实现自研字节码增强引擎、不替代 Arthas 的 attach/agent 机制。
- 不承诺每个命令都有完全结构化的专用表单——是否结构化由“协议探针”实测结果决定，没有结构化结果的命令使用文本解析 + 原始终端。
- 不在首版内置完整 JFR 分析器（生成并下载 .jfr，交给 JDK Mission Control 等工具）。

---

## 2. 官方能力盘点（规划依据）

### 2.1 能力面

| 能力面 | 官方文档中的事实 | 对 GUI 的要求 |
| --- | --- | --- |
| 命令清单 | 官方命令列表共 **54 个唯一命令**（JVM 运行、类/字节码、观测诊断、性能分析、会话安全、管道/后台任务、基础工具）；另有外部命令 SPI 机制 | 建立 1:1 覆盖矩阵，每条命令有归属入口；命令目录动态合并 `help` 返回的外部命令 |
| 接入方式 | 本地 `arthas-boot.jar`（支持 `--attach-only`、`--http-port` 等）、`as.sh`、Java Agent、Spring Boot Starter；HTTP 端口默认 8563；Web Console 在 8563；Tunnel Server 使用 8080 / 7777 | 连接中心统一管理：本地 Attach、远程 HTTP API、Tunnel（研究项）、Web Console 兜底 |
| HTTP API | `POST /api`，7 个 action：`exec`、`async_exec`、`interrupt_job`、`pull_results`、`init_session`、`join_session`、`close_session`；支持 Basic Authorization；响应为 JSON | 任务编排的核心协议；长轮询拉取结果；处理 `input_status`（ALLOW_INPUT / ALLOW_INTERRUPT / DISABLED） |
| 认证 | 默认用户名 `arthas`；HTTP API 推荐 Basic Authorization Header；本地连接默认不鉴权（`localConnectionNonAuth=true`）；Tunnel server 无专门权限管理 | 凭据放系统钥匙串；远程连接走 Header，不用 URL 明文传密码；Tunnel 只做受信网络接入 |
| 异步任务 | `&` 后台执行、`>` / `>>` 重定向、`jobs` / `kill` / `fg` / `bg`；默认超时 1 天（`job-timeout`）；最多 8 个重定向后台命令 | 区分两类任务：GUI 托管任务（独立会话）与服务端后台 Job（jobs 管理），不要混为一谈 |
| 批处理 | `.as` 脚本每行一条命令；dashboard / watch / trace / monitor / stack 必须指定 `-n` 否则无法结束 | 脚本编辑器静态检查缺 `-n` 的命令，运行时可设超时和遇错停止 |
| 扩展 | 外部 command jar 在 Arthas 服务端启动时加载；支持 `arthas.commandLocations` / `--command-locations` | 外部命令无法预知参数 schema → 命令目录用 `help` 发现，提供“通用命令表单 + 终端” |
| MCP（实验性） | 独立 MCP 端点（如 `/mcp`，默认 8563）、Bearer 认证、33 个工具；额外提供 `viewfile`、`upload_file` | 可选增强通道：用于远程文件上传/查看（热更新工作台 P4 可选）；不作为首版依赖 |
| 产物访问 | `arthas-output/` 目录可通过 `http://host:8563/arthas-output/` 访问；JFR、heapdump、profiler 默认输出到这里 | 产物中心统一列出、下载、解析；非默认路径只做提示，不假设可读 |

### 2.2 文档中必须尊重的硬约束

| 约束 | 文档依据 | GUI 设计对策 |
| --- | --- | --- |
| watch / trace / stack / monitor / tt / line 通过字节码增强实现，有性能开销，用完需 `stop` 或 `reset` | 命令列表、各命令页 | 默认 `-n` 限额 + TTL；全局“增强任务运行中”指示；停止全部 + `reset` 引导 |
| `tt` 把调用现场保存在 Map 中，默认 100 条，退出 Arthas 不会自动清缓存，可能 OOM | tt 文档 | 页面常驻记录条数；提供“删除指定记录（`tt -d -i <index>`）”与“清空（`tt --delete-all`）”；任务结束提醒清理 |
| `tt -p` 重放由 Arthas 内部线程发起，会丢失原线程 ThreadLocal，且会真实执行一次调用 | tt 文档 | 重放划为“变更”风险，二次确认并提示 ThreadLocal 丢失 |
| `redefine` 不能增删字段/方法，原类不可恢复，`reset` 无效，且与 watch/trace/jad/tt 冲突 | redefine 文档 | 热更新工作台默认推荐 `retransform`；redefine 单独分级提示与确认 |
| `retransform` 条目会持续生效；彻底消除影响需删除条目并重新触发 | retransform 文档 | 条目列表可删除（`-d`）、清空（`--deleteAll`）、重新触发（`--classPattern`）；提供回滚向导 |
| `redefine` / `retransform` / `mc` 需要目标机上的文件路径（.class/.java） | mc、redefine、retransform 文档 | 本地 Attach 用托管工作目录；远程场景需额外上传通道（MCP upload_file / SSH / 手工放置），没有通道时只接受“目标端路径”输入 |
| HTTP API 消费者 5 分钟超时，需要 `join_session`；`exec` 长任务会挂到超时 | Http API 文档 | 每个流式任务走 `init_session → async_exec → pull_results` 循环；超时自动 `join_session` 续接 |
| 远程连接默认只监听 127.0.0.1 | Web Console 文档 | 连接中心明确提示“远程需显式监听 / 端口转发 / Tunnel”，并给出诊断信息 |
| profiler 内置 async-profiler 4.6，文档列出的原生库为 Linux x64/arm64、macOS x64/arm64 | profiler 文档 | 根据目标 JVM 的 `os.name` 提示兼容性；不支持时展示原始错误并引导命令台 |
| `classloader-metaspace` 依赖 JFR，JDK 不支持 JFR 时不注册该命令；`jfr` 需 JDK 8u262+ | classloader-metaspace、jfr 文档 | 连接后拉取 `help` 做能力发现，不可用命令置灰并说明原因 |
| `perfcounter` 在 JDK 9+ 可能需要额外的 `--add-opens` / `--add-exports` 启动参数 | perfcounter 文档 | 结果为空时展示配置提示，而不是只显示“无数据” |
| `options unsafe=true` 可能导致 JVM 崩溃 | options 文档 | 放到高危等级，需解锁 + 输入确认 |
| Tunnel server 不建议暴露公网，管理页面无安全拦截 | Tunnel 文档 | 只连接用户明确配置的受信 Tunnel；危险操作仍由本地安全护栏拦截 |

---

## 3. 产品形态与核心体验

**推荐形态：Tauri 2 桌面应用**（Rust 核心 + React/TypeScript 前端）。理由：

- 本地 Attach 需要枚举本机 Java 进程、拉起 `arthas-boot.jar --attach-only`、检查端口并管理子进程；原生层做更稳。
- 凭据可放操作系统钥匙串；原生 HTTP 客户端不受浏览器 CORS 限制，可直接访问 `http://host:8563/api`。
- 安装包小、内存占用低于 Electron；同一套前端也可外挂一个本地 BFF 变成 Web 版（备选方案）。

**核心体验原则**

- **一个目标上下文贯穿全局。** 顶栏始终显示当前 JVM（应用名、PID、host:port、连接状态）；类加载器 Hash 是可选全局上下文 Chip，被 watch/trace/sc/jad 等命令复用。
- **左边导航、顶部页签、右侧抽屉。** 侧栏是稳定地图；页签承载工作现场（可从类浏览器直接打开 “jad: OrderService”）；抽屉放详情（线程栈、调用详情、任务配置），不打断主视图。
- **结构化优先，终端兜底。** 每个页面都有“等效命令”入口；`⌘K` 命令面板可直达任意命令、页面或已加载类。
- **流式结果有生命。** 观测页面明确展示：监听状态、命中次数、已运行时间、自动停止倒计时、停止按钮、导出；离开页面任务不中断，回到任务中心可见。
- **危险动作不藏在一次点击里。** 预览、确认、审计三步；顶栏全局显示活动增强任务数量。

---

## 4. 信息架构

```
Arthas Studio
├─ 连接中心（首次进入 / 切换目标）
├─ 总览 Dashboard
├─ 在线诊断
│  ├─ 方法观测 watch
│  ├─ 链路分析 trace / stack
│  ├─ 方法监控 monitor
│  ├─ 时空隧道 tt
│  └─ 源码行探针 line
├─ 类与字节码
│  ├─ 类浏览器 sc / sm / jad
│  ├─ 类加载器 classloader / classloader-metaspace
│  ├─ 热更新工作台 mc / redefine / retransform / reset
│  └─ 转储产物 dump / heapdump / JFR / profiler 文件
├─ JVM 与性能
│  ├─ 线程 thread
│  ├─ 内存与堆 memory / heapdump
│  ├─ 性能分析 profiler
│  ├─ JFR jfr
│  ├─ 运行时配置 sysprop / sysenv / vmoption / logger / mbean / options / perfcounter
│  └─ 对象与表达式 vmtool / ognl / getstatic
├─ 工作区
│  ├─ 任务中心（GUI 任务 + 服务端 jobs / kill / fg / bg）
│  └─ 命令台（命令块 + 原生终端 + 批量脚本 + 命令目录 / help / history / keymap）
└─ 设置（连接、安全策略、外观、快捷键、审计、关于）
```

**页面清单与职责**

| 页面 | 主要命令 | 页面核心内容 |
| --- | --- | --- |
| 连接中心 | version、session、auth | 本地 JVM 发现与 Attach、远程 HTTP 连接、Tunnel / Web Console 入口、历史连接、错误诊断 |
| 总览 | dashboard、jvm、memory | 堆/非堆/线程/GC 实时图表、Runtime 摘要、快捷诊断、活动任务、Top 线程 |
| 方法观测 | watch | 参数构建器、事件点开关、实时调用流、对象树、耗时分布、导出 |
| 链路分析 | trace、stack | 调用树耗时占比、聚合热点、异常标记、调用栈分组与源码帧高亮、动态 Trace（后续） |
| 方法监控 | monitor | 周期指标折线、成功/失败/RT/失败率表格、阈值高亮 |
| 时空隧道 | tt | 录制列表、条件检索、详情抽屉、观察表达式、重放、删除/清空 |
| 源码行探针 | line | 可插桩行发现、行号选择、入参/局部变量/表达式结果、可选线程栈 |
| 类浏览器 | sc、sm、jad | 类搜索、类元数据、字段/方法签名、反编译代码阅读、操作联动 |
| 类加载器 | classloader、classloader-metaspace | 实例统计、继承树、URLs、资源查找、URL-类分布、Metaspace 统计 |
| 热更新工作台 | mc、redefine、retransform、reset | 反编译 → 编辑/上传 → 编译 → 校验 → 应用 → 验证 → 回滚/条目管理 |
| 线程 | thread | 状态概览、最忙线程、阻塞检测、线程表、栈抽屉、导出、中断线程（高危） |
| 内存与堆 | memory、heapdump、vmtool | 内存池条带图、堆转储、产物下载、heapAnalyze / referenceAnalyze（vmtool） |
| 性能分析 | profiler | 采集配置、运行状态、火焰图/调用树/Markdown 报告、历史报告与文件下载 |
| JFR | jfr | 记录列表、start/status/dump/stop、下载 .jfr 与 JMC 提示 |
| 运行时配置 | sysprop、sysenv、vmoption、logger、mbean、options、perfcounter | 分页签表格；可编辑项带旧值→新值确认；敏感值遮蔽 |
| 对象与表达式 | vmtool、ognl、getstatic | 动作选择器、表达式编辑器、ClassLoader 选择、结果树、示例库、危险确认 |
| 任务中心 | jobs、kill、fg、bg | GUI 任务卡片、服务端 Job 列表、停止/挂起/转前台、TTL、历史与审计 |
| 命令台 | 全部命令 + 管道 | 结构化命令块、原生终端、批量脚本、命令目录、命令帮助、历史、工具箱（base64/cat/tee/grep/wc 等） |
| 设置 | options 等 | 只读模式、风险确认策略、默认参数模板、主题/密度/字号、快捷键、审计、关于 |

---

## 5. 全命令覆盖矩阵（54 条）

> 风险等级：**只读**（不改目标状态）、**观测**（字节码增强/持续采样，有开销，需要停止/清理）、**变更**（修改运行时、写文件或触发重型动作）、**高危**（难恢复或服务级影响，需强确认）。阶段表示“专用可视化界面”的交付阶段；**从 P1 起，全部命令都可以在命令台原样执行**。

### 5.1 JVM 运行与配置（14 条）

| 命令 | 底层能力 | GUI 入口与交互 | 风险 | 阶段 |
| --- | --- | --- | --- | --- |
| `dashboard` | 实时数据面板（线程、内存、GC、Runtime），`-i` / `-n` | 总览页自动刷新（默认 2s），解析为图表与表格；统计由前端累积 | 只读 | P1 |
| `jvm` | JVM 运行时、类加载、编译、GC、内存摘要 | 总览头部 +「JVM 信息」抽屉，分组卡片展示 | 只读 | P1 |
| `memory` | 堆/非堆/内存池使用量 | 总览内存卡片 + 内存页条带图，按池分组 | 只读 | P1 |
| `thread` | 线程列表、`-n` 最忙、`-b` 阻塞、`-i` 采样间隔、指定线程栈 | 线程页：状态汇总、Top CPU、线程表、栈抽屉；支持 `--all` | 只读 | P1 |
| `heapdump` | 堆转储；`--live`；输出 hprof | 内存页表单：默认输出到 `arthas-output/`，进度与日志，产物下载 | 变更（重型） | P3 |
| `perfcounter` | Perf Counter；`-d` 详细列 | 运行时配置页签：可搜索表格；JDK9+ 无数据时显示启动参数提示 | 只读 | P3 |
| `sysprop` | 查看/修改系统属性 | 运行时配置页签：表格内联编辑，旧值→新值确认 | 变更 | P3 |
| `sysenv` | 查看环境变量 | 运行时配置页签：只读表格，默认遮蔽疑似密钥 | 只读 | P3 |
| `vmoption` | 查看/修改 VM 诊断参数 | 运行时配置页签：仅 WRITEABLE 项可编辑，确认后展示前后值 | 变更 | P3 |
| `logger` | 查看 logger、修改级别 | 运行时配置页签：logger 表、级别徽章、级别变更确认 | 变更 | P3 |
| `mbean` | 查看/监控 MBean 属性、元信息；`-i` / `-n` | 运行时配置页签：ObjectName 树、属性表、实时数值曲线 | 只读 | P3 |
| `vmtool` | getInstances、forceGc、heapAnalyze、referenceAnalyze、interruptThread、mallocTrim、mallocStats 等 | 对象与表达式页 vmtool 页签：按 action 动态表单；forceGc/interruptThread 高危确认；heapAnalyze 长任务可取消 | 变更/高危 | P3 |
| `getstatic` | 查看类静态字段（可带 OGNL 遍历） | 对象与表达式页 / 类浏览器字段快捷操作 | 只读 | P3 |
| `ognl` | 执行 OGNL 表达式，指定 ClassLoader、展开层级 | OGNL Lab：Monaco 编辑器、示例库、结果树、全局风险提示与审计 | 变更/高危 | P3 |

### 5.2 类与字节码（9 条）

| 命令 | 底层能力 | GUI 入口与交互 | 风险 | 阶段 |
| --- | --- | --- | --- | --- |
| `classloader` | 实例统计、继承树、URLs、资源查找、加载类、URL-类分布 | 类加载器页：树视图 + URLs + 资源查找 + `--url-classes` 分析；选中后可设为全局上下文 | 只读（load 为变更） | P3 |
| `classloader-metaspace` | 按 ClassLoader 统计 metaspace（JFR 采样） | 类加载器页「Metaspace」页签：duration/period/limit/verbose；不可用时说明依赖 JFR | 只读 | P3 |
| `sc` | 搜索已加载类及元数据、字段 | 类浏览器左栏搜索；`-d`、`-f`、`-E`、`-c`、`-x`、`-n` 可配置 | 只读 | P3 |
| `sm` | 搜索类的方法信息 | 类浏览器「方法」页签；`-d` 详情抽屉 | 只读 | P3 |
| `jad` | 反编译已加载类/方法；`--source-only`、`--lineNumber` | 类浏览器「反编译」页签：Java 高亮、按方法过滤、复制/下载、进入热更新 | 只读 | P3 |
| `dump` | 将已加载类字节码导出到目录 | 类浏览器批量导出 / 转储产物页：目标目录输入、导出结果列表与说明 | 变更 | P3 |
| `mc` | 内存编译 .java → .class（指定 ClassLoader、输出目录） | 热更新工作台第 4 步：编译诊断、产物路径；远程文件通过路径或上传通道 | 变更 | P3 |
| `redefine` | 加载外部 .class 重定义类（限制多、难恢复） | 热更新工作台备选路径：红色警示、与 watch/trace 冲突提示、输入类名确认 | 高危 | P3 |
| `retransform` | 加载 .class 重新转换；条目管理 `-l` / `-d` / `--deleteAll` / `--classPattern` | 热更新默认路径 + 条目管理表 + 一键还原向导 | 高危 | P3 |

### 5.3 观测诊断与性能（8 条）

| 命令 | 底层能力 | GUI 入口与交互 | 风险 | 阶段 |
| --- | --- | --- | --- | --- |
| `watch` | 观察入参、返回值、异常、target；`-b/-e/-s/-f`、`-x`、`-n`、条件表达式、`-E`、`-c` | 方法观测页：类/方法自动补全、观察表达式模板与变量提示、实时命中流、对象树、耗时统计与导出 | 观测 | P2 |
| `trace` | 方法内部调用路径与各节点耗时；`#cost` 过滤、`--skipJDKMethod`、`-n`、`-v`、`--exclude-class-pattern` | 链路分析 Trace 模式：调用树耗时条、异常节点、聚合热点 Top、慢调用散点；动态 Trace（验证后开放） | 观测 | P2 |
| `stack` | 输出方法被调用的调用路径；条件过滤、`-n` | 链路分析 Stack 模式：按线程/调用点分组的栈树，应用帧与 JDK 帧分色，复制/导出 | 观测 | P2 |
| `monitor` | 周期监控调用次数、成功/失败、平均 RT、失败率；`-c` 周期、`-b` | 方法监控页：周期折线图 + 数据表 + 阈值高亮（失败率/RT） | 观测 | P2 |
| `tt` | 记录调用现场、检索、查看、观察表达式、重放、删除/清空 | 时空隧道页：录制配置、记录表、详情抽屉、重放（变更确认）、清理入口与条数提示 | 观测（重放为变更） | P2 |
| `line` | 指定源码行探针：入参、局部变量、表达式结果、可选线程栈；`--list-lines` | 源码行探针页：发现可插桩行号 → 选行 → 配置表达式 → 命中流；无调试信息时提示 | 观测 | P2 |
| `profiler` | async-profiler：start/status/stop 等；事件、间隔、时长、输出格式（html/flamegraph/tree/flat/traces/collapsed/jfr/md） | 性能分析页：配置表单、采样状态、内置火焰图/调用树、Markdown 报告、文件下载、历史 | 观测（采样开销） | P4 |
| `jfr` | 动态开启/关闭 JFR 记录：start/status/dump/stop | JFR 页：记录表、启动表单、dump/stop、.jfr 下载与 JMC 打开提示 | 观测（写文件） | P4 |

### 5.4 会话、任务与命令台（23 条命令 + 2 项机制）

| 项目 | 底层能力 | GUI 入口与交互 | 风险 | 阶段 |
| --- | --- | --- | --- | --- |
| `auth` | 验证会话身份 | 连接向导：用户名/密码（Basic Auth），连接测试；不在日志出现密码 | 只读 | P1 |
| `options` | 查看/设置全局开关（unsafe、job-timeout、json-format、save-result 等） | 运行时配置页「Options」页签：开关 + 说明 + 默认值；unsafe 高危锁定 | 变更/高危 | P3 |
| `session` | 当前会话信息（JAVA_PID、SESSION_ID、AGENT_ID 等） | 连接信息卡 / 关于页；解析并显示 Tunnel 状态 | 只读 | P1 |
| `version` | Arthas 版本 | 连接信息、页脚、关于页；决定命令可用性基线 | 只读 | P1 |
| `reset` | 还原全部/匹配的增强类 | 任务中心「停止并复位」；类浏览器/热更新入口；需确认并列出活动任务 | 变更 | P3 |
| `stop` | 关闭 Arthas 服务端（所有客户端退出，服务端停止时重置增强类） | 连接菜单最底层危险操作：输入目标 PID/应用名确认，解释影响 | 高危 | P1（带护栏） |
| `quit` | 退出当前客户端 | 关闭当前 GUI 会话/页签，不停止服务端；与 stop 明确区分 | 会话 | P1 |
| `grep` | 管道过滤 | 命令台原样支持；结果工具栏过滤器；工具箱“过滤上次输出” | 只读 | P4 |
| `plaintext` | 去除 ANSI 颜色 | 复制/导出默认给纯文本；工具箱切换 | 只读 | P4 |
| `wc` | 统计行数 | 命令台管道 + 结果统计条（行数/命中数） | 只读 | P4 |
| `jobs` | 列出后台任务 | 任务中心「服务端 Job」页签：JOB ID、状态、命令、执行次数、超时时间 | 只读 | P4 |
| `kill` | 强制终止后台任务 | 服务端 Job 行操作：终止（确认） | 变更 | P4 |
| `fg` | 将后台任务拉到前台 | 服务端 Job 行操作：转到命令台查看（提示会占用当前会话） | 变更 | P4 |
| `bg` | 将暂停任务放回后台 | 服务端 Job 行操作（适用于 Ctrl+Z 暂停的任务） | 变更 | P4 |
| `base64` | Base64 编解码 | 工具箱：编码/解码目标机文件路径，命令台原样支持 | 只读 | P4 |
| `cat` | 打印目标机文件 | 命令台；产物查看器（文本文件预览）；工具箱 | 只读 | P4 |
| `cls` | 清屏 | 命令台清屏按钮 / 快捷键 | 只读（界面） | P1 |
| `echo` | 打印参数 | 命令台原样支持 | 只读 | P1 |
| `help` | 命令帮助 | 命令目录数据源：连接后拉取，生成命令卡片与帮助抽屉 | 只读 | P1 |
| `history` | 命令历史 | 命令台历史面板、上下键补全、会话历史与本地历史合并 | 只读 | P1 |
| `keymap` | 快捷键列表/自定义 | 设置·快捷键页签；命令台按键映射说明 | 只读 | P4 |
| `pwd` | 当前工作目录 | 命令台状态栏（当前目录），文件路径输入提示 | 只读 | P1 |
| `tee` | 复制输入到输出与文件 | 命令台“同时保存到文件”开关 / 工具箱 | 变更 | P4 |
| 批处理（机制） | `.as` 批处理脚本 | 命令台「批量」页签：Monaco 脚本、缺 `-n` 静态检查、顺序执行、超时、遇错停止、报告导出 | 变更 | P4 |
| 外部命令（SPI） | 启动时加载自定义命令 | 命令目录动态发现 + 通用命令表单（参数来自 `help`） + 命令台；风险未知默认按变更确认 | 未知 | P4 |

**覆盖核对**

- 5.1（14）+ 5.2（9）+ 5.3（8）+ 5.4（23）= **54 条唯一命令**。批处理与外部命令属于机制，不计入 54 条。
- 按官方命令列表逐项分类：JVM 运行与配置 14；类与字节码 9；观测诊断与性能 8（watch, trace, stack, monitor, tt, line, profiler, jfr）；会话与安全 7（auth, options, session, version, reset, stop, quit）；管道与后台任务 7（grep, plaintext, wc, jobs, kill, fg, bg）；基础工具 9（base64, cat, cls, echo, help, history, keymap, pwd, tee）。合计 14 + 9 + 8 + 7 + 7 + 9 = 54。

---

## 6. 关键页面设计

### 6.1 连接中心

- **本地 JVM 页签：** 列出本机 Java 进程（PID、主类、启动用户、JDK、参数摘要），支持搜索与刷新。点击「Attach」打开配置浮层：Arthas Home / arthas-boot.jar 路径、HTTP 端口（默认 8563，可选“自动选择空闲端口”）、可关闭 Telnet 端口（`--telnet-port -1`）、可选认证、`--attach-only` 参数；执行后展示步骤进度与日志，自动探测 HTTP 就绪并调用 `version` / `help` / `session`。
- **远程连接页签：** URL（如 `http://10.0.3.18:8563`）、用户名/密码或“无认证”、连接测试、备注名、保存；凭据入系统钥匙串。失败时按状态给出可操作提示：401 → 鉴权；timeout → 检查监听地址/防火墙；404/非 Arthas → 路径错误；HTTP 明文 → 提示传输未加密风险（原生客户端无 CORS 限制）。
- **Tunnel / Web Console 页签：** Tunnel server 地址 + agentId，可读取管理端 `/actuator/arthas` 展示已注册 Agent（若开启）。P4 之前，Tunnel 的原生 HTTP 代理需先验证；未验证前提供受控 WebView 打开官方 Web Console 作为兜底，不宣称完整结构化支持。
- **最近连接：** 卡片列表（名称、URL、版本、最近使用、置顶/删除）。
- **本地 Attach 可行性：** `arthas-boot.jar` 支持 `--attach-only`、`--http-port`、`--telnet-port -1` 等参数；若目标机已有 Arthas，则直接复用端口连接。启动用户需与目标 JVM 用户一致（权限失败给指引）。

### 6.2 总览 Dashboard

- 数据源：`dashboard`（独立会话流，前端累积时间序列）+ `jvm` 快照 + `thread` 快照。
- 顶部状态条：应用名、PID、host:port、JVM 版本、GC、运行时长、连接质量。
- 指标区：堆使用（used/max + 迷你趋势）、非堆、活跃线程与峰值、进程 CPU（带上升/下降对比）。
- 主图：堆/非堆内存趋势（area chart，支持图例开关、时间窗 5m/15m/1h、hover 十字线）；右侧“快捷诊断”（6 个动作卡：方法观测、链路分析、类反编译、火焰图、线程栈、堆转储）与“活动任务”摘要（直接停止）。
- 底部：最忙线程 Top 5（CPU%、状态、名称），点击进入线程页对应线程栈抽屉。
- 所有图表数据来自当前会话的采样帧；断线后暂停并显示“重连中”，不保留伪实时数据。

### 6.3 方法观测 Watch

- **查询构建器：** 类名（通配/正则切换；联想来自已加载类）、方法名（联想来自 `sm`）、条件表达式、观察表达式（默认 `{params, target, returnObj}`，变量 Chips：`params` `returnObj` `throwExp` `target` `clazz` `method` `loader` `#cost`）。事件点开关（-b 调用前 / -e 异常后 / -s 返回后 / -f 结束后，默认 -f）；高阶参数折叠：`-x` 1–4、`-n`（默认 20）、`-c` ClassLoader、`-m` maxMatch、`-E`、`-v`。
- **启动前校验：** 类与方法不能为空；清空 `-n` 时显示黄色提示“无次数限制，将按 TTL 自动停止”；实时显示等效命令。
- **运行态工具栏：** 脉冲“监听中”、命中计数、运行时长、TTL 倒计时、停止/清空/导出。
- **结果区：** 左列调用卡片流（时间、耗时、线程、location、事件徽章）；点击展开对象树（类型标签、数组/Map/POJO 节点、异常堆栈、复制路径/值、展开到指定深度）。右列统计（命中/失败、min/avg/P95/max、耗时直方图）与命中筛选（仅异常、耗时阈值、关键字）。
- **性能策略：** 列表虚拟化；默认保留内存中最近 2,000 条，完整结果可导出；避免无限 DOM 增长。

### 6.4 链路分析（Trace / Stack）

- 共用类/方法/条件选择器。
- **Trace：** 次数 `-n`（默认 10）、`#cost > N` 快捷阈值、`--skipJDKMethod`、`-v`、`--exclude-class-pattern`、`-c`、`-m`、`-E`。结果按调用分组渲染调用树：每个节点有名称、源码行号、耗时与比例条、异常标记；跨调用聚合“热点节点 Top”（总耗时、self 耗时、调用次数、异常次数）；慢调用按总耗时降序并支持散点/分布小图；导出 JSON/CSV 或折叠 JSON。
- **Stack：** 次数、条件、`-c`、`-m`；结果按线程/调用路径分组为可折叠栈列表，应用包（非 `java.` / `jdk.` / `sun.` / Arthas 包）高亮，支持复制单条栈与导出全部。
- **动态 Trace（P2 验证后）：** 命中节点旁可“下钻”，通过对已返回的 listenerId 追加增强来继续跟踪子调用；若目标版本不支持则隐藏入口。

### 6.5 时空隧道 TT

- **录制：** `tt -t <class> <method> [condition]`，含 `-n`（默认 20，强烈建议）、`-c`、`-m`、`-E`；命中行解析为 INDEX / TIMESTAMP / COST / IS-RET / IS-EXP / OBJECT / CLASS / METHOD。
- **记录管理：** 列表顶部常驻提示“TT 保留对象引用，默认最多 100 条，完成后请清理”和当前记录数。行操作：查看详情（`tt -i <index>` 详情解析）、应用观察表达式（`tt -w <expr> -i <index> -x <1-4>`）、重放（`tt -i <index> -p`，可设 `--replay-times` 与 `--replay-interval`；确认弹窗解释 ThreadLocal 丢失）、删除记录（`tt -d -i <index>`）、清空全部（`tt --delete-all`，高危确认）。
- **检索：** `tt -l` 与 `-s 'method.name=="x"' ` 筛选；结果解析失败时展示原始文本并可在终端打开。

### 6.6 源码行探针 Line

- 流程：选类/方法 →「列出可插桩行号」（`line --list-lines --class ... --method ... [--desc ...]`）→ 行号芯片（若有反编译源码则显示带行号的代码并标记可选行）→ 选择一行或多行（`--line 51,57`）→ 配置表达式（默认 `{params, localVarMap}`）、条件、`-n`（默认 10）、`-x`、`-M`、`--stack`、`--stack-depth`（≤256）、`-c`、`-m` → 启动流。
- 结果：每条命中显示线程、从方法入口到当前行的 `#cost`、行号、表达式对象树；局部变量表单独成卡（名称/类型/值）；无 LocalVariableTable 时提示 `localVarMap` 可能为空。
- 官方说明第一版 `--line` 只支持精确行号列表（不支持 51-57 区间），UI 不提供区间语法。

### 6.7 类浏览器与类加载器

- **类浏览器 `sc / sm / jad`：**
  - 左栏：搜索框 + 通配/正则切换 + ClassLoader 过滤 + 结果列表（类名、loader hash 徽章）；`-d` 元数据与 `-f` 字段在「概览」页签；`-n` 控制最大结果数。
  - 右栏页签：概览 / 方法（`sm -d`：签名、修饰符、注解、返回、异常）/ 反编译（Monaco Java 只读视图，`--lineNumber`、方法过滤、`--source-only`，显示 ClassLoader 与 Location）。
  - 操作联动：类级（Watch、Trace、Monitor、TT 录制、Line 探针、Dump、GetStatic、Vmtool getInstances、打开热更新）；方法级（预填方法名直接打开对应工作台）。
  - 反编译结果带语法错误是官方说明过的可能情况：只用于阅读与热更新草稿，界面明确标注“反编译结果仅供参考，编译以 mc 结果为准”。
- **类加载器：**
  - 页签：实例统计、继承树（`-t` 树形渲染）、URLs（`-c <hash>` / `--classLoaderClass`）、资源查找（`-r`）、类加载、URL-类分布（`--url-classes` + `--details` + `--jar/--class` + `-n`）、Metaspace（`classloader-metaspace`：`-c`/`--classLoaderClass`、`--duration`、`--period`、`--limit`、`--verbose`）。
  - 点击“设为上下文”把 ClassLoader Hash 固定到顶栏，后续命令默认带 `-c`；可随时清除。
  - Metaspace 采样说明：统计的是 metaspace/class metadata，不是堆对象 retained size；JFR 不可用时展示原因。

### 6.8 热更新工作台（发布向导）

用 6 步向导呈现字节码变更全过程，避免把高危命令做成一个按钮：

1. **选目标：** 选择已加载类 + ClassLoader（来自 sc）；展示来源 jar 与当前类 hash。
2. **备份与反编译：** 执行 `jad --source-only`，展示原始源码；记录原始 class 位置；“保存备份”加入审计。
3. **编辑：** Monaco Java 编辑器 + 本地草稿自动保存 + 与原源码 Diff；提示“运行中的旧栈帧可能不会立即生效”。
4. **编译：** 调用 `mc`（指定输出目录与 ClassLoader）；或使用本地已编译 `.class`。上传能力分阶段：本地 Attach 直接使用托管工作目录；远程场景优先接 MCP `upload_file` 或 SSH/SFTP 通道，未配置时仅支持填写目标端已有路径。编译失败展示完整诊断与原文。
5. **校验与确认：** 自动检查：类名一致、不允许增删字段/方法（redefine 限制）、提示 redefine 与 watch/trace/jad/tt 冲突、`reset` 对 redefine 无效；默认选择 `retransform`。确认方式：展示“目标类 + ClassLoader + 应用方式 + 将执行命令”，要求输入类简名确认。
6. **应用、验证与回滚：** 执行 `retransform <class>`（或 `redefine -c <hash> <class>`）→ 用 `jad` / 观察行为验证 → 写入审计。回滚：retransform 先 `retransform -l` 查看条目 → `retransform -d <id>`（或 `--deleteAll`）→ `retransform --classPattern <class>` 重新触发；redefine 回滚需重新加载原始字节码并说明不可依赖 reset。

### 6.9 线程、内存与堆、JFR、Profiler

- **线程：** 状态汇总（RUNNABLE / BLOCKED / WAITING / TIMED_WAITING / 其他 + 死锁数来自 jvm），自动刷新（2s/5s/关闭），`thread -n N` 最忙线程、`thread -b` 阻塞检测、按状态/名称/守护线程筛选；点击行打开栈抽屉（`thread <id>`），区分应用帧与 JDK 帧；导出全部线程栈。`vmtool interruptThread` 放在抽屉高危区并二次确认。
- **内存与堆：** 内存池使用条（used/available/max），按 heap / nonheap 分组；堆转储表单（`--live`、输出路径默认 `arthas-output/heapdump-<时间>.hprof`）显示重型操作说明（可能 STW、占磁盘），完成后加入产物列表，通过 8563 的 `arthas-output/` 下载。vmtool 的 `heapAnalyze` / `referenceAnalyze` 以表格/占比条呈现，提示会遍历堆、高负载慎用，可停止并设置足够超时。
- **JFR：** 解析 `jfr status` 记录表（recording id、name、duration、state）；启动表单（`jfr start`：`-n`、`--duration`、`-dumponexit`、`-d` 延迟、`-s` 配置、`-f` 输出、`--maxage`、`--maxsize`）→ dump / stop → 下载 `.jfr`；提示 JDK 8u262+ 要求与 JMC 查看方式。
- **Profiler：** 启动表单（事件预设 + 可输入自定义事件；间隔 `-i`；时长 `-d`；格式 `-o/--format`：flamegraph/html/flat/traces/collapsed/tree/jfr/md；输出文件默认 `arthas-output/profiler-<时间>.html`；高级折叠项：threads、all-user、norm、clock、signal、features 等 async-profiler 对齐参数）；运行卡片显示 event、已采样时长、状态（`profiler status`）、内存占用（`profiler meminfo`）；停止后生成产物。结果视图：优先解析 collapsed/tree 数据绘制内置交互式火焰图（搜索、缩放、hover 显示 self/total、点击聚焦），同时保留打开/下载原始 HTML 或 JFR；Markdown 报告以文档视图展示 Top N 热点。历史报告本地记录元数据与文件路径。
- **产物中心：** 汇总 profiler/JFR/heapdump/dump 产物：名称、类型、来源任务、时间；下载通过 `http://host:8563/arthas-output/<file>`；非默认输出目录只显示服务端路径与复制按钮，不假装可下载。

### 6.10 运行时配置（分页签）

- **sysprop：** 搜索、排序、内联编辑；修改前展示旧值→新值；提示多数属性启动后修改不一定生效。
- **sysenv：** 只读，按 key 搜索；疑似密钥（key 匹配 password/token/secret/key/credential）默认显示为 `••••••••`，可显式“显示全部”；导出默认脱敏。
- **vmoption：** KEY / VALUE / ORIGIN / WRITEABLE；不可写项禁用编辑；修改带确认与前后对比。
- **logger：** logger 列表（name、class、classLoaderHash、level、effectiveLevel、appenders）；级别切换（TRACE/DEBUG/INFO/WARN/ERROR/OFF）确认；提示受日志实现支持情况影响。
- **mbean：** ObjectName 树/搜索（支持通配）；属性表；元信息（`-m`）；实时监控开关（`-i` 间隔、`-n` 次数），数值型属性画小曲线。
- **options：** 所有全局开关（unsafe、dump、batch-re-transform、json-format、object-size-limit、disable-sub-class、support-default-method、save-result、job-timeout、print-parent-fields、verbose、strict 等），带中文说明、默认值、风险标签；`unsafe` 高危锁定；`job-timeout` 与 GUI 默认 TTL 相互独立，界面明确提示。
- **perfcounter：** 表格（Name/Value），`-d` 展开 Variability/Units。

### 6.11 对象与表达式（vmtool / ognl / getstatic）

- **vmtool：** action 选择器控制表单字段：`getInstances`（className、`--limit` 默认 10、`-x`、`--express`、ClassLoader）、`forceGc`（高危确认）、`heapAnalyze`（classNum、objectNum）、`referenceAnalyze`（className、objectNum、backtraceNum、ClassLoader）、`interruptThread`（线程 id，高危，提示来自 thread 命令）、`mallocTrim` / `mallocStats`（仅 glibc 目标，提示 Linux only）。结果对象树 + 原始输出切换。
- **OGNL Lab：** Monaco 表达式编辑器（语法括号提示）、ClassLoader 选择、`-x` 展开层级、示例库（获取静态字段、调用静态方法、集合筛选/投影、复杂表达式模板）、执行结果树；顶部固定风险提示“OGNL 可调用方法并修改状态”；所有执行写入审计。
- **getstatic：** 类名 + 字段名 + 可选 OGNL 遍历表达式；结果结构树。

### 6.12 任务中心

- **GUI 任务（独立会话）：** 每个流式/长命令由 Task Orchestrator 分配独立 Arthas 会话（`init_session → async_exec → pull_results` 循环），卡片显示：名称、等效命令、状态（启动中/监听中/已停止/异常）、命中次数、运行时长、TTL 倒计时；操作：查看结果（跳到对应页签）、停止（`interrupt_job`）、关闭会话。任务结束进入历史。
- **服务端后台 Job：** 管理用户在命令台用 `&` 启动的 job（`jobs` 解析）：JOB ID、状态（Running/Stopped）、命令、执行计数、开始时间、超时时间、所属会话；操作 `kill`（确认）、`fg` / `bg`（提示前台/后台语义与当前会话占用）。重定向输出文件只显示用户启动时提供的路径，查看用 `cat` 或下载（若位于 arthas-output）。
- **全局保护：** 顶栏“活动任务 N”；“全部停止”批量 `interrupt_job` + 关闭会话；另有“停止并复位增强类（reset）”独立按钮，二次确认并先提示 reset 会影响所有客户端正在进行的观测。
- **历史与审计：** 本地 SQLite 保存：时间、目标、页面、等效命令、风险等级、操作者（本机）、结果状态、耗时、输出摘要/文件链接；支持搜索与导出。

### 6.13 命令台、批量脚本与命令目录

- **结构化命令块（默认）：** 输出按命令分块：每条命令一个可折叠块，头部显示命令、状态、耗时、等效风险徽章；输出在“美化 / 原始 ANSI”间切换。支持命令历史（上下键）、本地补全（命令名、选项、已加载类、方法名、ClassLoader hash）；`Ctrl+C` 映射 `interrupt_job`；`Ctrl+L` 清屏；流式输出实时追加。
- **原生终端模式：** xterm.js 呈现真实 ANSI 颜色与交互体验；退出码/状态提示；管道与重定向原样透传。用于排障兜底和验证原生命令输出。
- **批量脚本：** Monaco `.as` 编辑器；静态检查：dashboard / watch / trace / monitor / stack / line 等持续命令是否需要 `-n`；每行风险预检（发现 stop/redefine/retransform/options unsafe 等弹出摘要）；逐条在专用会话顺序执行，每条可设超时，支持“遇错停止”；导出完整运行报告。导入/导出 `.as`。
- **命令目录：** 数据来自连接后的 `help` + 官方 54 条元数据 + 外部命令。每条含：名称、摘要、分类、风险、等效入口（“打开表单” / “在命令台打开”）、官方文档链接。可搜索、按分类筛选；这是“全功能覆盖”的可视证明。
- **工具箱：** 以表单承载容易被忽略的基础能力：Base64 编解码（目标机文件路径）、cat 文本查看、输出过滤（grep）、行数统计（wc）、去色（plaintext）、tee 保存输出、keymap 说明、pwd 显示。全部同时展示等效命令。

---

## 7. 视觉与交互规范

### 7.1 设计方向

- **关键词：** 平静、可信、精密、低噪声。数据密度服务于诊断，不靠装饰抢注意力。
- **主题：** 深色与浅色双主题，默认跟随系统；核心画布不使用纯黑/纯白；深色使用深蓝灰（非纯黑）+ 青绿色强调色；浅色使用冷灰画布 + 白色卡片 + 深海军蓝侧栏。
- **颜色角色：**
  - 主色 Accent：青绿（如 `#0D9488` / 深色 `#2DD4BF`）用于主按钮、活动状态、选中态。
  - 语义色：成功/健康 `#10B981`、警告/增强 `#F59E0B`、危险/异常 `#E11D48`（浅色可调 `#D1495B`）、信息 `#3B82F6`。
  - 风险徽章固定：只读=中性灰蓝、观测=琥珀、变更=橙色、高危=玫红；颜色 + 文案 + 图标三重编码，不做纯色依赖。
  - 图表色板：青绿、天蓝、琥珀、紫罗兰、玫红，低饱和、无渐变。
- **字体：** UI 使用 Outfit + 中文回退（PingFang SC / Microsoft YaHei UI）；代码、表达式、数字使用 JetBrains Mono。字号：正文 13–14px，辅助 12px，页面标题 20–24px，模块标题 15–16px；行高 1.45–1.6。数字使用等宽字体与 tabular-nums。
- **栅格与间距：** 4/8/12/16/24/32 间距阶；主内容最大宽度 1600px 居中，页面左右 24px；12 列栅格（gap 16px）。侧栏 244px（可折叠为 64px 图标栏）；顶栏 56px；工作区页签栏 38px；右抽屉 380–440px（默认覆盖式，可切换挤压式）。控件高度：输入 32/36px、主按钮 36px、表格舒适行高 44px / 紧凑 36px。
- **形状与层次：** 卡片圆角 12px（大面板 16px），控件 8px，标签 6px 或全圆；1px 低对比边框 + 很轻的扩散阴影；禁止玻璃拟态、霓虹发光、蓝紫渐变。
- **动效：** 120–180ms ease-out，用于页签切换、抽屉、列表新增高亮、状态点呼吸（仅“监听中”）；尊重 `prefers-reduced-motion`。

### 7.2 关键组件

- **App Shell：** Sidebar + Topbar（连接上下文 + 全局命令输入/⌘K + 活动任务 + 主题）+ 工作区页签 + 内容区 + Toast/Drawer 容器。
- **CommandPalette（⌘K）：** 搜索页面、命令、已加载类、最近操作；回车打开页面或向命令台插入命令；支持“仅粘贴不执行”。
- **CommandPreview：** 等宽字体、语法着色、复制按钮、“在命令台打开”；始终伴随结构化表单。
- **QueryBuilder：** 类/方法组合选择器（支持手输通配/正则）；条件/表达式编辑器（Monaco，带变量提示、括号匹配、历史模板下拉）；参数区“基础 / 高级”两层，避免一次暴露全部选项。
- **StreamToolbar：** 状态点 + 命中计数 + 运行时间 + TTL + 停止/清空/导出；固定吸顶。
- **ObjectTreeViewer：** 类型标签（@Integer、@String、@ArrayList、@HashMap、异常对象）、按层展开、懒加载大集合、复制值/路径、搜索节点、超长字符串截断并可展开。
- **ResultGrid：** TanStack Table + Virtual；列宽可调、列显隐、排序、快速筛选、行详情抽屉、导出当前视图。
- **CodeViewer / DiffViewer：** Monaco 只读与编辑模式；反编译源码与热更新 Diff 并排。
- **CallTree & FlameGraph：** 比例条 + 异常标记；火焰图支持搜索、放大聚焦、hover 显示 Self/Total/Samples、点击返回上级。
- **ConfirmSheet：** 统一风险确认组件：动作标题、目标、等效命令、影响说明、回滚方式、确认方式（点击/输入目标名/勾选声明）；高风险按钮不放在默认焦点。
- **状态：** Skeleton、空状态（含引导动作）、错误（原始错误 + 等效命令 + 修复建议）、断线遮罩、无权限、命令不可用（说明版本/JFR/OS 依赖）。
- **无障碍：** 完整键盘导航、焦点陷阱与 Esc 关闭、可见焦点环、对比度 WCAG AA、图表提供数据表切换、颜色不作为唯一信息载体。

### 7.3 响应式

- 桌面优先：最小支持 1180×760；1440×900 为设计基准；1920 宽屏内容可放宽。
- 小于 1280：侧栏自动折叠为图标栏，右抽屉改为覆盖层；数据表隐藏次要列。
- 不将桌面工作台强行压缩为手机表单；窄窗口只保证可用（侧栏抽屉化、单列卡片）。

---

## 8. 技术架构

### 8.1 推荐技术栈

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 桌面壳 | **Tauri 2** | 原生进程管理、钥匙串、文件读写、较小体积；备选 Electron（团队纯 TS 时更省心） |
| 前端 | React 18+ + TypeScript + Vite | 组件化；严格类型契约（Result Adapter 输出类型） |
| 样式/组件 | Tailwind CSS + CSS Variables + Radix UI primitives（或自研无样式组件） | 自定义设计系统，避免通用后台模板感 |
| 状态/数据 | Zustand + TanStack Query + TanStack Virtual | UI 状态与服务器状态分离；大表虚拟化 |
| 编辑器/终端 | Monaco Editor + xterm.js | OGNL/Java/脚本编辑；原生终端 |
| 图表 | ECharts（懒加载） + 自研 SVG/Canvas 调用树与火焰图 | 指标图与火焰图 |
| 后端核心 | Rust（tokio + reqwest + serde + rusqlite + keyring） | 连接、会话池、长轮询、持久化、密钥库 |
| 测试 | Vitest + Playwright（E2E/视觉回归） + Rust 单元测试 + 协议探针 | 对真实 demo JVM 做契约测试 |

### 8.2 逻辑架构

```mermaid
flowchart LR
  subgraph UI[渲染层 · React / Tauri WebView]
    S[App Shell / 页签 / 命令面板]
    P[工作台页面与结果渲染器]
  end
  subgraph CORE[应用核心 · Rust]
    TM[ConnectionManager]
    AM[LocalAttachManager]
    SP[SessionPool / TaskOrchestrator]
    AC[ArthasHttpClient]
    RA[ResultAdapter Registry]
    SG[SafetyGuard / Audit]
    AS[ArtifactService]
    DB[(SQLite 历史与配置)]
  end
  subgraph TARGET[被诊断目标]
    J[JVM 内的 Arthas HTTP :8563]
    J2[JVM 本机进程 / arthas-boot]
  end
  UI <-->|Tauri commands / events| CORE
  TM --> AM --> J2
  TM --> AC
  SP --> AC
  AC -->|POST /api JSON + 长轮询| J
  AC --> RA --> P
  SG --> SP
  AS --> J
  CORE --> DB
```

**模块职责**

1. **ConnectionManager / Connection Profiles：** 连接配置（本地/远程）、状态机（disconnected → connecting → connected → reconnecting → error）、健康检查、能力探测（`version`、`help`、`session`）。密码只存钥匙串；配置存 SQLite，不含明文密码。
2. **LocalAttachManager：** 发现本机 JVM（优先 `jps` / JDK 工具，回退系统进程枚举）；管理 Java 运行时路径（JAVA_HOME、用户指定、运行中进程路径）；以参数数组方式启动 `java -jar arthas-boot.jar --attach-only --http-port <port> ... <pid>`（禁止 shell 字符串拼接）；解析输出就绪日志并探测 HTTP 端口；支持“接管已存在的 Arthas 端口”；退出时清理自己启动的附加进程（不误杀目标 JVM）。
3. **ArthasHttpClient：** 封装 7 个 API action；统一 JSON 编解码、Basic Auth、超时、错误映射；长轮询 `pull_results` 带退避；日志脱敏。
4. **SessionPool / TaskOrchestrator：**
   - 每个“活动任务”绑定一个独立 Arthas 会话：`init_session` → `async_exec` → `pull_results` 循环；`input_status` 更新任务状态；停止 = `interrupt_job`；关闭 = `close_session`。
   - 消费者 5 分钟超时：检测过期或拉取失败时自动 `join_session` 重新续接（保持会话 ID，不重复执行命令）。
   - 命令台使用单独交互会话；同一时刻只有一个前台命令，输入区根据 `ALLOW_INPUT / ALLOW_INTERRUPT` 启用/禁用。
   - 本地重连：连接断开后标记所有任务为“中断”，不自动重放任何会改变状态的命令；只读流可由用户手动恢复。
5. **ResultAdapter Registry：** 输入是 HTTP API 返回的 `results` 事件（`command`、`enhancer`、`status`、`input_status`、`watch` 等结构化类型或纯文本块）。适配器优先级：原生结构化 JSON > 文本解析（表格/树/ANSI 清洗）> 原始终端。每个适配器输出统一领域模型（如 `WatchHit`、`TraceInvocation`、`ThreadRow`、`MonitorCycle`）。**注册表带能力矩阵**：命令 × 支持的渲染级别 × 已验证版本。
6. **SafetyGuard：** 命令风险元数据；表单/批量脚本/命令台共享；只读模式拦截；确认策略；审计写入（时间、目标、命令、风险、结果摘要、耗时）。
7. **ArtifactService：** 从 `http://host:8563/arthas-output/` 拉取文件（带鉴权），流式落盘到本地产物目录；索引元数据；远程非默认路径只记录不可下载。
8. **Storage：** SQLite 保存连接配置（无密码）、命令历史、表达式模板、任务历史、产物索引、审计；界面偏好存 Tauri Store/本地配置。

### 8.3 关键数据流：Watch 任务

1. 表单校验 → 生成规范命令 → SafetyGuard 标注风险与 TTL。
2. `init_session` 获取 `sessionId/consumerId`。
3. `async_exec` 提交命令 → 收到 `jobId` 与 `SCHEDULED`。
4. 后台循环 `pull_results`（HTTP 长轮询）：持续收到 `enhancer`、`watch`、`status` 等结果；保持 UI 心跳；前端批量合帧（50–100ms）避免高频渲染抖动。
5. 达到 `-n`、用户点击停止或 TTL 到达：`interrupt_job`（若未终止）→ 等待 `status` → `close_session`（或保留会话供回顾，默认关闭）。
6. SafetyGuard 记录审计；若该任务做过增强，任务中心显示“已停止，建议复位增强类”入口（不自动执行 reset）。

### 8.4 协议探针（Phase 0 的第一件事）

官方 Http API 文档只明确了部分特殊结果类型；不同命令的 JSON 结构、版本差异、文本输出形态需要以实测为准。因此 Phase 0 先交付一个 **协议探针工具**：

- 在本地启动 math-game + 自建 demo Spring Boot 应用（覆盖异常、重载、慢方法、多 ClassLoader 场景），JDK 8 / 17 / 21 各一轮，Arthas 4.3.6（并抽查 3.x 最近版本）。
- 对 54 条命令 + 关键参数组合执行，记录原始 HTTP 响应、结果类型、字段、分页/流式特征、错误码。
- 产出 `capability-matrix.json`（命令 → 结构化/文本/不可用 → 解析器）与样本夹具（fixtures），后续 UI 与适配器以它为准，避免“按想象写解析器”。
- 同步验证：`pull_results` 超时行为、`join_session` 续接、`interrupt_job` 对 watch/trace/monitor/dashboard 的停止语义、TTL 多任务并行（至少 5 个会话）。

### 8.5 接入方式与边界

| 接入方式 | 首版支持 | 说明 |
| --- | --- | --- |
| 本地 Attach（arthas-boot `--attach-only`） | 是（P1） | 需要目标机有可用 JDK 与 arthas-boot.jar；由用户配置路径，可从官方渠道下载并校验 |
| 直连远程 HTTP API | 是（P1） | 对端需监听可达地址（建议经内网/SSH 转发/网关）；Windows 客户端原生请求无 CORS 问题 |
| 远程 SSH 拉取/端口转发 | P4 可选 | 可在设置中配置 SSH 隧道（依赖系统 ssh 或内嵌库）；未实现前仅文档指引 |
| Tunnel Server | P3/P4 研究 + 兜底 | 官方 Tunnel 面向 Web Console 的 WebSocket 代理，通用 HTTP 代理需协议验证；未验证前提供受控 WebView 打开 Web Console，不宣称结构化支持 |
| Web Console | 兜底 | 连接失败/未适配时在应用内嵌打开 `http://host:8563/` |
| MCP（实验性） | P4 可选 | 仅用于增强（如 upload_file/viewfile）；不作为主链路依赖，需 Bearer Token 配置 |

---

## 9. 安全与生产护栏

### 9.1 风险分级与确认

| 等级 | 典型命令/动作 | 默认策略 |
| --- | --- | --- |
| L0 只读 | dashboard、jvm、memory、thread、sc、sm、jad、sysenv、getstatic、mbean、perfcounter、help、version、session 等 | 直接执行；只读模式下唯一允许的等级 |
| L1 观测增强 | watch、trace、stack、monitor、tt、line、profiler、jfr | 默认 `-n` 限额（watch 20 / trace 10 / monitor 明确周期 / tt 20 / line 10）；默认 TTL 10 分钟；活动任务全局可见；支持一键停止 |
| L2 变更/重型 | sysprop 写、vmoption 写、logger 级别、options 非 unsafe 项、heapdump、mc、dump、tt 重放、tt 删除、kill/fg/bg、tee、vmtool forceGc/heapAnalyze/mallocTrim、OGNL 执行、reset | ConfirmSheet：展示目标、等效命令、影响、回滚说明；默认焦点为取消 |
| L3 高危 | stop、redefine、retransform（应用/删除全部）、options unsafe=true、vmtool interruptThread、任意外部命令/未知风险命令 | 默认在设置中锁定；需解锁并输入目标名（类简名 / 应用名+PID / `UNSAFE`）确认；全部审计 |

### 9.2 具体保护

- **只读模式：** 设置中的全局开关。开启后禁用/拦截 L1 以上命令；命令台按首 token 解析命令名并校验（管道按段检查）；外部命令视为未知风险并拦截；仅允许白名单只读命令与管道辅助命令（grep/plaintext/wc）。
- **默认限额：** 设置提供模板：默认 `-n`、TTL、最大内存行数（默认 2,000 行/任务）、是否禁止空 `-n`（默认允许但强警告 + TTL）。批量脚本中持续命令缺少 `-n` 时禁止启动或要求显式豁免。
- **活动增强透明化：** 顶栏 Activity 指示（N 个观测任务）；任务中心列出所有增强型任务；提供“停止全部”与“停止并 reset”；断开连接/切换目标前若有活动任务，弹出总结确认（列出任务与增强类），不静默遗留。
- **敏感信息：** 密码仅进钥匙串，不落日志/localStorage；HTTP Authorization 头在日志中打码；sysenv/ognl 结果中的疑似密钥默认遮蔽；导出的审计与报告支持脱敏（默认不含响应正文中的敏感值）。
- **网络：** 本地默认 127.0.0.1；远程 HTTP 明文连接显示醒目标识（建议内网/隧道/反向代理 TLS）；TLS 证书错误不静默跳过。
- **隔离：** 不通过 shell 拼接执行命令；启动子进程使用参数数组；WebView 禁止加载远程任意脚本（严格 CSP）；打开官方文档用外部浏览器。
- **停止语义清晰：** “断开连接”仅关闭 GUI 会话（`close_session`/关闭页签）；`quit` 退出当前客户端；`stop` 关闭 Arthas 服务端并影响所有客户端——三者在 UI 中名称、文案、确认级别完全不同。

---

## 10. 里程碑与排期（建议 2 名工程师，约 9–11 周）

| 阶段 | 时间盒 | 主题 | 交付物 | 退出标准 |
| --- | --- | --- | --- | --- |
| **P0 协议探针与设计基座** | 3–4 天 | 先验证，再开工 | `capability-matrix.json`、解析器接口与 fixtures、Tauri+React 脚手架、设计 Token、App Shell 静态骨架 | 对 demo JVM 跑通 7 个 HTTP action；54 命令样本入库；可点击外壳 |
| **P1 MVP：连得上、看得清** | 1.5–2 周 | 连接 + 命令台 + 总览 | 连接中心（本地 Attach + 远程 HTTP）、命令目录（来自 help）、命令台（结构化块 + xterm 原生）、总览（dashboard/jvm/memory/thread 摘要）、版本/会话/鉴权、quit/stop 护栏 | 本地与远程均可连接；任意命令可在命令台执行；Dashboard 图表实时更新并断线可恢复 |
| **P2 核心诊断** | 2–3 周 | 6 个观测命令 + 任务中心 | Watch、Trace/Stack、Monitor、TT、Line 专用界面；SessionPool/TaskOrchestrator；结果渲染器（对象树、调用树、指标图）；SafetyGuard V1、只读模式、审计、导出 | 同时运行至少 5 个观测任务 30 分钟稳定；停止/TTL/续接正确；所有观测命令不再需要手敲命令即可完成 |
| **P3 类与运行时** | 2–3 周 | 覆盖剩余命令的专用界面 | 类浏览器 sc/sm/jad、类加载器（含 metaspace）、热更新工作台 mc/redefine/retransform + 条目/回滚、线程页完整版、内存堆转储、运行时配置 6 页签、对象与表达式（vmtool/ognl/getstatic）、产物中心、reset/dump/stop 完整护栏 | 覆盖矩阵中除 P4 命令外全部有专用界面；热更新全流程可演练并回滚；L2/L3 确认与审计通过测试 |
| **P4 性能与硬化** | 2 周 | Profiler/JFR、批处理、收尾 | Profiler 采集 + 内置火焰图/调用树/Markdown、JFR、服务端 jobs 面板、批量脚本器、命令工具箱（base64/cat/tee/grep/wc/plaintext）、外部命令目录、MCP 可选接入（upload_file/viewfile）、Tunnel 研究与 WebView 兜底、i18n/无障碍/视觉回归/打包签名/自动更新/文档 | 验收清单全部通过；54 命令覆盖自动化测试绿灯；三端安装包可安装 |

**排期假设：** 设计系统与前端组件由 1 人主导，Rust 核心与协议/连接由 1 人主导；Profiler 火焰图渲染与热更新工作台是最大不确定项，若需 1 人独立做可各加 3–5 天。UI 视觉稿与交互原型可在 P0 并行产出。

---

## 11. 验收标准与测试策略

### 11.1 功能验收

- **覆盖验收：** 自动化脚本枚举官方 54 条命令，确认每条在命令目录存在、可在命令台执行（或在不支持时说明原因）、且按阶段具有专用界面入口；外部命令能被 `help` 发现并展示。
- **协议验收：** 7 个 HTTP action 全链路覆盖；消费者超时后自动续接；`interrupt_job` 能停止各流式命令；断线/重连不产生重复执行或假成功。
- **连接验收：** Windows/macOS/Linux 客户端本机 Attach 演示应用；远程 HTTP（含密码）连接；认证失败、端口不可达、非 Arthas 端口、只读模式等错误路径有明确提示。
- **热更新验收：** 在演示应用上完成一次 retransform 热更新并回滚；redefine 的限制提示与强确认生效；未配置远程上传通道时不出现“假上传”。
- **安全验收：** L2/L3 动作没有任何单次无障碍点击即可触发的路径；只读模式下命令台、批量脚本、表单全部拦截 L1+；审计日志完整可导出；日志与导出不包含明文密码。
- **TT 清理验收：** 页面记录数可见；删除/清空路径可用；关闭任务前有清理引导。

### 11.2 体验与性能验收

- 视觉回归：1440×900（基准）、1920×1080、1280×800、1180×760；浅/深主题；关键页面首屏内能看到核心状态与主操作；无横向溢出与重叠。
- 性能：单个任务 50,000 条命中（压测样本）下 UI 不冻结；输入 ≤100ms 响应；长列表滚动流畅；内存中结果行有上限并可导出完整数据；流式结果合帧渲染。
- 可访问性：关键流程可纯键盘完成；焦点可见；对比度 AA；状态不只用颜色表达；图表可切换数据表。
- 稳定性：5 个以上并发任务连续 30 分钟无断流/泄漏；断网后恢复不崩；关闭应用不误杀目标 JVM；退出时清理自己启动的子进程并关闭 GUI 会话（不调用 stop，除非用户明确选择）。

### 11.3 测试层次

- Rust 单元测试：命令构造与转义、风险分类、会话状态机、长轮询续接。
- 契约测试：协议探针 fixtures 回放（不依赖真实 JVM 的 CI 测试）+ 每日/发版前真实 demo JVM 集成测试。
- 前端组件测试（Vitest）与端到端（Playwright，连接本地真实 demo 应用：连接 → Watch → 命中 → 停止 → 复位）。
- 手工验收清单：覆盖矩阵逐条勾选，重点验收 L3 动作与跨平台差异（profiler 原生库、perfcounter JDK9、JFR 依赖）。

---

## 12. 待确认的产品决策

这些决策会影响实现顺序与工作量，建议在 P0 启动前确认；括号内是推荐项。

1. **产品形态与技术栈：** Tauri 2 桌面（推荐） / Electron / 纯本地 Web 应用（浏览器 + 本地服务）。
2. **首版系统优先级：** Windows 优先（推荐，当前工作环境为 win32）+ macOS/Linux 对齐 / 三端同时首发。
3. **远程接入范围：** 直连 Arthas HTTP API（推荐首版） / 需要内置 SSH 连接与端口转发 / 必须原生支持 Tunnel Server（需先做协议验证）。
4. **本地 Attach 的交付方式：** 应用内置/自动下载 arthas-boot.jar 并管理版本（推荐） / 仅让用户选择本地 jar 路径。
5. **默认视觉主题：** 跟随系统，浅色与深色都精修（推荐） / 深色优先 / 浅色优先。
6. **热更新远程文件通道：** 首版只允许填写目标端路径（最稳） / 接入 SSH-SFTP / 依赖启用 MCP `upload_file`（需目标端额外配置）。
7. **语言：** 简体中文首发，预留 i18n（推荐） / 中英双语首发。

---

## 13. 参考资料（均来自官方站点）

- 文档首页 / 简介：https://arthas.aliyun.com/doc/
- 命令列表：https://arthas.aliyun.com/doc/commands.html
- 表达式核心变量：https://arthas.aliyun.com/doc/advice-class.html
- 快速入门：https://arthas.aliyun.com/doc/quick-start.html
- 安装说明：https://arthas.aliyun.com/doc/install-detail.html
- Http API：https://arthas.aliyun.com/doc/http-api.html
- Web Console：https://arthas.aliyun.com/doc/web-console.html
- Arthas Tunnel：https://arthas.aliyun.com/doc/tunnel.html
- Arthas MCP Server：https://arthas.aliyun.com/doc/mcp-server.html
- Arthas 后台异步任务：https://arthas.aliyun.com/doc/async.html
- 批处理功能：https://arthas.aliyun.com/doc/batch-support.html
- 鉴权 auth：https://arthas.aliyun.com/doc/auth.html
- Arthas Properties：https://arthas.aliyun.com/doc/arthas-properties.html
- 加载外部命令：https://arthas.aliyun.com/doc/external-command.html
- 以 Java Agent 方式启动：https://arthas.aliyun.com/doc/agent.html
- watch / trace / tt / line / profiler / jfr / vmtool / classloader / classloader-metaspace / heapdump / redefine / retransform / options 等单命令页（`https://arthas.aliyun.com/doc/<command>.html`）。

> 注：本文档中的命令计数与限制说明基于 2026-12-16 读取到的官方文档（站点显示 v4.3.6）；实施前在 P0 协议探针阶段再次核对目标 Arthas 版本差异。
