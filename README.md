# Arthas Studio

> 把 Arthas 的全部诊断能力收进一个现代桌面工作台。

[![Build](https://img.shields.io/badge/build-Tauri%202-2bd4bf?style=flat-square)](https://tauri.app)
[![Platform](https://img.shields.io/badge/platform-Windows%2011-teal?style=flat-square)]()
[![Arthas](https://img.shields.io/badge/Arthas-4.3.6-0d9488?style=flat-square)](https://arthas.aliyun.com/doc/)
[![Release](https://img.shields.io/badge/release-0.1.0-blue?style=flat-square)](p0/artifacts/release/Arthas%20Studio_0.1.0_x64-setup.exe)

---

## 是什么

Arthas Studio 是一个开源桌面应用，用 **Tauri 2**（Rust + React/TS）把 Alibaba Arthas 的诊断能力封装为图形界面：

- **高频命令有结构化界面**：实时监控 dashboard、内嵌 Arthas 终端、`watch / trace / stack / monitor / tt / jad / sc` 等按事件类型渲染
- **专用观测工作台（P2）**：watch / trace+stack / tt / line 各自有查询构建器、调用树/对象树/记录表/重放确认、独立会话任务管理
- **类与字节码工作台（P3）**：类浏览器（sc/sm/jad）、热更新向导（mc/retransform/redefine/reset）、线程与内存（thread/memory/heapdump/vmoption）
- **性能分析（P4）**：JFR 记录管理（start/dump/stop、arthas-output 产物下载）、Profiler（参数表单、collapsed 火焰图/Markdown 热点解析）
- **发布工程化（P5）**：`arthas-boot.jar` 打包为 Tauri 资源、release 构建（20.9 MB）与 NSIS 安装包（4.25 MB）
- **真实数据驱动**：所有图表来自 Arthas HTTP API 事件，不生成模拟数据
- **JVM 图形化选择**：启动时自动发现本机 Java 进程，选中后自动 Attach 并直接监控；进入后可随时切换

## 截图

| 实时监控 | 内嵌终端 |
| --- | --- |
| ![实时监控](p0/artifacts/p1-live-1440.png) | ![内嵌终端](p0/artifacts/p1-console-1440.png) |

---

## 当前功能

### 连接管理

- 启动时自动弹出 **JVM 选择器**（本机 `jps -lm`，过滤 Jps 与 arthas-boot 自身）
- 选中进程后自动执行 `arthas-boot --attach-only`，等待 HTTP API 就绪，连接并直接进入监控
- 如果同一 PID 已有手动启动的 Arthas，会探测并复用（`reused=true`）
- 进入后可从 **侧栏目标卡 / 实时监控页 / 终端顶栏 / 连接弹窗** 随时切换目标
- 切换时先在新空闲端口附加新目标，成功后才停止旧托管实例；失败保留当前连接
- 顶栏/侧栏/页面同步连接状态；采样连续失败自动重探
- **关闭程序**按钮：确认后断开并停止当前 Arthas（含外部 Attach）、清理附加进程、退出软件

### 实时监控

- 默认 1s 轮询 `dashboard -n 1 -i 500`，可切 1/2/3 秒、暂停/继续/立即采样
- 堆/已提交面积图、线程趋势图
- 内存池：顺序固定 Eden → Survivor(S1/S2) → Old → Metaspace → Compressed Class Space → CodeHeap/CodeCache
- 内存池支持 **条形 / 柱状图**切换（偏好保存在 localStorage）
- 线程状态分布条带、最忙线程表
- GC 收集器累计次数/耗时、运行时信息（Java 版本/OS/CPU 核/运行时长）

### 方法观测工作台（P2）

- **查询构建器**：类名/方法名/条件表达式/观察表达式/变量 Chips/事件点/高级参数树
- **实时调用流**：推送式事件块、异常/耗时/关键字筛选、JSON/CSV 导出
- **对象树查看器**：watch 事件 `value` 的多级 OGNL 树展开
- **耗时直方图**与 min/avg/P95/max 统计

### 链路分析工作台（P2）

- **Trace 模式**：调用树按耗时条树渲染（异常节点红色标记）、热点聚合 Top
- **Stack 模式**：按线程分组展示、过滤、应用帧高亮、复制调用栈
- **顶栏流式工具条**：脉冲状态 + 事件计数 + 已运行时间 + 自动停止倒计时 + 停止按钮

### 时空隧道工作台（P2）

- **录制**：`tt -t` 录制调用现场 → **记录表**（INDEX/异常/耗时/RET/对象/方法）
- **详情查看**（`tt -i`）→ 对象树展开
- **观察表达式**（`tt -w`）独立会话流式运行
- **重放**（`tt -p`）二次确认（ThreadLocal 丢失提示、replay-times/interval）
- **删除单条 / 清空全部**

### 源码行探针工作台（P2）

- **`--list-lines`**：发现可插桩行 → 方法签名分组与行号 Chips 多选
- **表达式 / 条件 / 展开层级 / `--stack`**
- **命中流**：独立会话实时推送 + 对象树

### 任务中心（P2）

- **活动 / 历史**页签切换，**汇总卡**（运行中/异常/空闲/已停止）
- **后台任务持续运行**：离开页面不中断，可查看结果、停止、全部停止
- **移除 / 清理**历史任务，**顶栏活动任务数**实时显示
- **TTL 自动停止**：无 `-n` 的任务由桌面端约 5 分钟超时收敛

### 类浏览器（P3）

- **`sc` 搜索**：通配/完整类名、-d/-f/-E/-c/-n → 类概览（父类/接口/CodeSource/ClassLoader/字段）
- **`sm -d`**：方法签名列表
- **`jad --source-only`**：反编译按行号展示、高亮映射行、复制源码

### 热更新工作台（P3）

- **4 步向导**：选目标 → 反编译 + dump 备份 → mc 编译/应用路径 → 校验确认（输入类简名）并应用 retransform/redefine
- **retransform 条目表**：删除、--deleteAll、--classPattern 重新触发
- **reset** 二次确认；**Windows 路径**自动转正斜杠

### 线程与内存（P3）

- **线程**：`thread -n/--state/-b/--all/id`、状态统计、列表筛选、栈详情应用帧高亮、后台持续采样
- **内存池**：`memory` 固定顺序
- **堆转储**：`heapdump` 独立会话、最长 90s、--live
- **VM 选项**：`vmoption` 列表/筛选/修改确认

### 性能分析（P4）

- **JFR**：start（名称/时长/输出/延迟/配置/maxage/maxsize/dumponexit）、dump、stop、活跃记录表与 jfr 输出解析、`arthas-output/` 文件经 Rust `arthas_get_artifact` 下载
- **Profiler**：事件/间隔/时长/格式（8 种）/输出文件/-I/-X/-t/--all-user/--norm/-s/--total、启动/停止生成报告/检查状态、collapsed 内置火焰图（Total/Self/占比热力条）、md 热点表、平台不支持时的真实错误提示

### 内嵌 Arthas 终端

- 同步命令走 `exec`，按事件类型结构化渲染（version/memory/jvm/dashboard/thread/trace/watch/stack/monitor/tt/jad/sc/sysprop…）
- 流式观测会话（watch/trace/stack/monitor/tt -t/无 -n 的 dashboard）可随时停止（实测约 0.3–0.4s 收敛）
- 命令历史（↑/↓）、快捷命令、`watch / trace` 示例、复制命令、Ctrl+L 清屏、本地 `clear/cls`

### 协议基线（P0）

- 54 条官方命令全部有 HTTP 探针记录（80 条记录）
- 7 个 HTTP API 动作全部实测通过
- 40 条命令有原生结构化事件

---

## 技术栈

| 层 | 技术 | 说明 |
| --- | --- | --- |
| 桌面框架 | **Tauri 2** | Rust 后端 + WebView2 前端 |
| 前端 | **React 18 + TypeScript + Vite 6** | 组件库：lucide-react |
| 后端 | **Rust** | HTTP 客户端（std TcpStream）、JVM 发现（jps）、自动 Attach、产物下载 |
| 设计 Token | 浅/深主题 CSS Variables | `tokens.css` + `app.css` |
| 协议探针 | Node.js 24+ | `p0/probe/` 对 54 条命令做 HTTP 协议探测 |

---

## 项目结构

```
ArthasStudio/
├─ README.md                        ← 本文件
├─ arthas-gui-plan.md               ← 完整产品规划（54 命令矩阵、架构、P0–P5 路线）
├─ arthas-gui-blueprint.html        ← 可视化蓝图（4 个可切换界面预览）
└─ p0/                              ← P0–P5 实现
   ├─ README.md                     ← 全阶段详细说明（构建、验收、限制）
   ├─ demo-app/                     ← 演示 JVM 应用（Maven，JDK 21，shaded jar）
   ├─ tools/                        ← arthas-boot.jar（开发备用）
   ├─ probe/                        ← 协议探针与能力矩阵工具
   ├─ artifacts/                    ← 探针证据 + 各阶段验收记录 + release/
   └─ app/                          ← 前端 + Tauri 2
      ├─ src/
      │  ├─ App.tsx / navigation.mjs
      │  ├─ pages/
      │  │  ├─ LivePage             ← 实时监控 dashboard
      │  │  ├─ ConsolePage          ← 内嵌 Arthas 终端
      │  │  ├─ WatchPage             ← 方法观测工作台（P2）
      │  │  ├─ TracePage            ← 链路分析工作台（P2）
      │  │  ├─ TtPage                ← 时空隧道工作台（P2）
      │  │  ├─ LinePage             ← 源码行探针工作台（P2）
      │  │  ├─ TasksPage            ← 任务中心（P2）
      │  │  ├─ ClassesPage          ← 类浏览器（P3）
      │  │  ├─ HotswapPage          ← 热更新工作台（P3）
      │  │  ├─ RuntimePage          ← 线程与内存（P3）
      │  │  ├─ ProfilerPage         ← 性能分析（P4）
      │  │  ├─ OverviewPage         ← 协议基线
      │  │  ├─ CatalogPage          ← 54 命令目录
      │  │  └─ PlaceholderPage       ← 占位
      │  ├─ components/
      │  │  ├─ ObjectTreeViewer.tsx  ← watch/tt 对象树（P2）
      │  │  ├─ StreamToolbar.tsx     ← 流式任务工具条（P2）
      │  │  ├─ JvmPickerDialog.tsx   ← JVM 选择器
      │  │  ├─ ConnectionDialog.tsx  ← 连接弹窗
      │  │  ├─ TimeSeriesChart.tsx   ← 实时图表
      │  │  ├─ CloseAppDialog.tsx   ← 关闭程序弹窗
      │  │  └─ Sidebar / Topbar / CommandDrawer / CommandPalette / ConnectionForm
      │  ├─ state/
      │  │  ├─ TaskContext.tsx      ← 任务中心状态管理（P2）
      │  │  ├─ ConnectionContext.tsx
      │  │  ├─ LiveContext.tsx
      │  │  └─ JvmPickerContext.tsx
      │  ├─ lib/
      │  │  ├─ observation.ts       ← 观测命令构建器（P2）
      │  │  ├─ p3.ts                ← P3 命令构建器
      │  │  ├─ p4.ts                ← P4 命令构建器
      │  │  ├─ arthas.ts             ← IPC 传输层
      │  │  ├─ format.ts            ← 格式化工具
      │  │  └─ matrix.ts            ← 能力矩阵助手
      │  └─ styles/                 ← tokens.css（浅/深主题）、app.css
      ├─ scripts/run-debug.ps1       ← E 盘工具链启动脚本
      └─ src-tauri/                  ← Rust 后端
         ├─ src/lib.rs               ← HTTP 客户端、JVM 发现、自动 Attach、产物下载、关闭清理
         ├─ resources/               ← arthas-boot.jar（打包资源，P5）
         ├─ Cargo.toml               ← tauri 2 + serde
         └─ tauri.conf.json          ← 窗口 1440×900 / min 1100×720 / bundle.resources
```

---

## 构建

### 前置

- **JDK 8+**（用于 `jps` 进程发现与 `arthas-boot.jar` 附加；推荐 JDK 21）
- **Rust 1.77+**（CARGO_HOME / RUSTUP_HOME 可自定义）
- **MinGW-w64**（Tauri GNU 工具链；MSVC 亦可）
- **Node.js 18+**（Vite 构建）
- WebView2 运行时

### 运行调试版（Windows）

```powershell
# 1) 启动演示 JVM（或你的目标应用）
java -jar p0/demo-app/target/demo-app.jar

# 2) 启动桌面端（弹出 JVM 选择器，选择 demo-app.jar 后自动 Attach 并进入监控）
cd p0/app
powershell -ExecutionPolicy Bypass -File scripts/run-debug.ps1
```

### 重建桌面端（debug）

```powershell
$env:CARGO_HOME = 'E:\MyDevelopTool\rust\.cargo'
$env:RUSTUP_HOME = 'E:\MyDevelopTool\rust\.rustup'
$env:PATH = 'E:\MyDevelopTool\rust\.cargo\bin;E:\MyDevelopTool\msys2\msys64\mingw64\bin;' + $env:PATH
npm --prefix p0/app run tauri -- build --debug --no-bundle
```

### 发布构建（release + NSIS 安装包）

```powershell
npm --prefix p0/app run tauri -- build --no-bundle          # release 可执行文件（约 20.9 MB）
npm --prefix p0/app run tauri -- build --bundles nsis       # NSIS 安装包（4.25 MB）
# 产物：p0/app/src-tauri/target/release/bundle/nsis/Arthas Studio_0.1.0_x64-setup.exe
# 交付副本：p0/artifacts/release/
```

### 前端预览（无需 Tauri）

```powershell
npm --prefix p0/app install
npm --prefix p0/app run dev    # http://127.0.0.1:1420
```

### 协议探针

```powershell
cd p0
node probe/run-probe.mjs     # 端到端：54 命令 → stop → 清理
node probe/build-matrix.mjs  # 生成 capability-matrix.json
node probe/verify.mjs        # 146 PASS / 0 FAIL
```

---

## 已验证环境

Arthas 4.3.6 · JDK 21.0.12.1 · Windows 11 · 本地 Attach（`arthas-boot --attach-only --http-port 8563`）

更多见 [`p0/README.md`](p0/README.md) 与验收记录：
[`p1-verification.md`](p0/artifacts/p1-verification.md) · [`p2-verification.md`](p0/artifacts/p2-verification.md) · [`p3-verification.md`](p0/artifacts/p3-verification.md) · [`p4-verification.md`](p0/artifacts/p4-verification.md) · [`p5-verification.md`](p0/artifacts/p5-verification.md)

---

## 已知限制

- HTTP 终端不是 PTY/TTY：`cls / keymap / jobs / kill / fg / bg / quit / plaintext / wc` 等限制仍在
- Basic Auth / HTTPS 未实现
- `profiler` 在 Windows 目标报 AsyncProfiler 不支持；`perfcounter` 需 Linux/JDK 17 复测
- Arthas 4.3.6 的 trace 不支持 `-x`；P2 Trace 构建器已移除该字段
- `arthas_get_artifact` 仅支持 `arthas-output/` 目录下单层文件名
- 强制终止应用进程不会触发退出清理

---

## 路线图

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| **P0** | 协议探针 + 54 命令矩阵 + App Shell + Tauri 脚手架 | ✅ |
| **P1** | 真实连接、实时 JVM 监控图表、内嵌 Arthas 终端 | ✅ |
| **P1.5** | 启动 JVM 图形化选择、自动 Attach、进入后切换 | ✅ |
| **P1.6** | 内存池排序/柱状图切换、关闭程序按钮 | ✅ |
| **P2** | watch / trace+stack / tt / line 专用观测工作台；任务中心 | ✅ |
| **P3** | 类浏览器、热更新工作台、线程与内存专用界面 | ✅ |
| **P4** | 性能分析（JFR + Profiler） | ✅ |
| **P5** | 发布工程化（资源打包、release 构建、NSIS 安装包） | ✅ |

---

## License

MIT