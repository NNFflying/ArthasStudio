# Arthas Studio

> 一个现代化的 Alibaba Arthas 桌面 GUI —— 把 JVM 诊断的全部能力收进一个图形界面。

[![Download](https://img.shields.io/badge/Download-NSIS%20Installer-blue?style=for-the-badge)](https://github.com/NNFflying/ArthasStudio/releases/tag/release)
[![Version](https://img.shields.io/badge/version-0.1.0-teal?style=for-the-badge)]()
[![Platform](https://img.shields.io/badge/platform-Windows%2011-7dd3fc?style=for-the-badge)]()
[![License](https://img.shields.io/badge/license-MIT-green?style=for-the-badge)]()

---

## 这是什么

**Arthas Studio** 是一个 Windows 桌面应用，把 Alibaba Arthas 的诊断能力从命令行变成图形界面。你不需要记命令、不需要拼参数——打开软件、选一个 Java 进程、点击按钮，就能实时看到 JVM 的内存、线程、GC、调用链、方法观测和类信息。

### 解决什么问题？

Arthas 是一个强大的 Java 诊断工具，但它的全部交互都在命令行。下一次你想看堆内存使用趋势，你得记 `dashboard -n 1 -i 500`；下一次你想方法级别的耗时，你得拼 `trace -n 5 com.example.Service.doSomething`；下一次你想反编译一个类看源码，你得敲 `jad --source-only com.example.OrderService`。Arthas Studio 把这些命令变成按钮和图表，并且把所有观察结果结构化展示。

### 怎么用？

**三步开始：**

1. **下载安装包** → 双击安装
2. **启动软件** → 自动弹出 JVM 列表（本机所有 Java 进程自动发现）
3. **选择目标进程** → 点「监控此进程」→ 自动 Attach Arthas → 直接进入实时监控

---

## 功能总览

### 启动即用：一键选择 Java 进程

- 启动软件后自动弹出 **JVM 选择器**，列出本机所有正在运行的 Java 进程
- 点击任意进程名 → 自动启动 Arthas Attach → 等待 HTTP API 就绪 → 连接并直接进入监控
- 如果该进程已经有 Arthas 在运行，自动复用，不会重复附加
- 进入软件后可随时从 **侧栏目标卡 / 实时监控页 / 终端顶栏** 切换监控目标
- 切换目标时先在下一个空闲端口附加新进程，成功后才停止旧实例（失败保留当前连接）

### 远程服务器连接（HTTP 直连 / SSH 隧道）

- 连接设置提供两种方式：**本机 / 远程直连** 与 **SSH 隧道（远程服务器）**
- **远程直连**：填写 `http://服务器IP:8563`（远程 Arthas 需以 `--target-ip 0.0.0.0` 启动）；非本机访问时 Arthas 要求 Basic 鉴权，填写与启动参数 `--username` / `--password` 对应的用户名和密码即可
- **SSH 隧道**：填写 SSH 服务器、SSH 端口、用户名（私钥文件可选）与远程 Arthas HTTP 端口；基于系统 OpenSSH 客户端创建 `127.0.0.1` 本地端口转发后自动连接（需提前配置免密登录：私钥文件、ssh-agent 或 `~/.ssh/config`）
- 连接方式与隧道配置会自动保存，下次启动自动重连；关闭程序时只结束本应用建立的 SSH 隧道，不会向远程 Arthas 发送 `stop`

### 实时 JVM 监控（Dashboard）

| 指标 | 展示方式 |
| --- | --- |
| 堆内存 | 堆/已提交面积图 + 各内存池条带 |
| 非堆内存 | Metaspace / CodeCache / Compressed Class Space 条带 |
| 内存池视图 | **条形** 或 **柱状图**切换（偏好自动保存） |
| 线程 | 活跃线程数趋势图 + 状态分布条带 + 最忙线程表 |
| GC | 各收集器累计次数/耗时 |
| 运行时 | Java 版本 / OS / CPU 核数 / 运行时长 |

采样间隔可调（1/2/3 秒），支持暂停/继续/立即刷新。

### 方法观测（Watch）

- **查询构建器**：输入类名 + 方法名，选事件点（方法返回/抛出异常），选观察表达式（参数/返回值/异常/耗时）
- **实时调用流**：每次方法调用推送式展示，异常/耗时/关键字筛选
- **对象树**：watch 事件 `value` 的多级 OGNL 树展开（参数对象、返回值、异常堆栈完整可见）
- **耗时统计**：min / avg / P95 / max 直方图

### 链路分析（Trace + Stack）

- **Trace**：调用树按耗时渲染（最长分支在左、热点颜色标注），异常节点红色标记
- **Stack**：按线程分组展示完整调用栈，应用代码帧高亮，过滤系统帧
- 每条命中的调用树/调用栈可直接复制为文本或导出 JSON

### 时空隧道（Time Tunnel / TT）

- **录制**（`tt -t`）：录制方法调用的完整现场（参数、返回值、局部变量、耗时）
- **记录表**：INDEX / 异常 / 耗时 / RET / 对象 / 方法，一目了然
- **详情查看**（`tt -i`）：完整对象树展开
- **观察表达式**（`tt -w`）：独立会话流式运行，可设条件
- **重放**（`tt -p`）：二次确认 + ThreadLocal 丢失提示 + replay-times/interval
- **删除 / 清空**：单条删除或 `--delete-all` 一键清理

### 源码行探针（Line）

- **`-keys --list-lines`**：自动发现可插桩行号，按方法分组
- **选行 → 条件 → 表达式 → 启动**：像 debugger 一样精准
- **命中流**：实时推送命中事件 + 对象树

### 类浏览器（Classes）

- **`sc` 搜索**：通配/完整类名，支持 -d（详情）/-f（字段）/-E（精确）/-c（类加载器）
- **类概览**：父类 / 接口 / CodeSource / ClassLoader / 字段列表
- **`sm -d`**：方法签名列表
- **`jad --source-only`**：一键反编译源码，行号高亮映射，一键复制

### 热更新工作台（Hotswap）

- **4 步向导**：选目标类 → 反编译 + dump 备份 → mc 编译 .class → 校验确认 → retransform 应用
- **retransform 条目表**：实时查看已转换条目，支持删除、--deleteAll、按 pattern 重新触发
- **redefine**：相同字节码 no-op 支持，变更二次确认
- **reset** 二次确认，一键撤销增强

### 线程与内存（Runtime）

- **线程分析**（`thread`）：-n 模式 / -b 阻塞模式 / --state 状态统计 / 栈详情应用帧高亮 / 后台持续采样
- **堆转储**（`heapdump`）：独立会话，最长 90 秒，--live 选项
- **VM 选项**（`vmoption`）：列表/筛选/修改确认

### 性能分析（Profiler + JFR）

- **JFR**：start（名称/时长/输出路径/maxage/maxsize）/ dump / stop，活跃记录表，`arthas-output/` 文件一键下载
- **Profiler**：事件类型/间隔/时长/输出格式（8 种）/ -I/-X/--all-user/--norm/-s/--total，内置火焰图（collapsed 格式）+ Markdown 热点表
- 平台限制如实展示：Windows 上 AsyncProfiler 不支持时会给出明确提示

### 运行时配置（Config）

- **sysprop**：系统属性表，敏感值（密码/密钥）自动遮蔽
- **sysenv**：系统环境变量表，只读 + 密钥遮蔽
- **logger**：Logger 列表 + 6 档级别修改确认
- **options**：12 项全局选项，修改确认 + `unsafe` 高风险警告
- **mbean**：MBean ObjectName 查询 + 属性表
- **perfcounter**：性能计数器 + JDK 参数提示

### 类加载器与表达式（ClassLoader）

- **classloader**：-l/-t/-c URLs/-a，类加载器树展示
- **vmtool**：7 种 action（dumpheap / javap / getInstances 等），forceGc/interruptThread 二次确认
- **OGNL**：表达式输入 + 示例 + 风险提示 + 对象树输出
- **getstatic**：静态字段值查看 + 对象树

### 工具箱（Toolbox）

- **base64**：编码/解码（-i/-o 模式切换）
- **cat / echo / grep / tee**：管道工具，--encoding / -i / -v / -n
- **pwd / history / help**：基础命令 + 命令索引

### 任务中心（Tasks）

- **活动 / 历史**页签，**汇总卡**（运行中/异常/空闲/已停止）
- **多任务并行**：每个观测任务有独立 Arthas 会话，离开页面不中断
- **顶栏活动任务数**实时显示
- **TTL 自动停止**：无 `-n` 的任务约 5 分钟后自动收敛

### 内嵌 Arthas 终端

- 所有 54 条 Arthas 官方命令均可用
- 同步命令按事件类型结构化渲染（version/memory/jvm/dashboard/thread/trace/watch/stack/monitor/tt/jad/sc/sysprop…）
- 每条命令块可展开查看原始事件 JSON
- 命令历史（↑/↓）、快捷命令、`watch / trace` 示例、Ctrl+L 清屏

---

## 下载与安装

### Windows 安装包（NSIS）

- **文件**：`Arthas Studio_0.1.0_x64-setup.exe`（4.28 MB）
- **步骤**：双击 → 安装 → 从开始菜单或桌面快捷方式启动
- **系统要求**：Windows 10/11 + WebView2 运行时（Win11 自带）+ 本机 JDK 8+
- 安装包内置 `arthas-boot.jar`，无需单独下载 Arthas

### 静默安装

```powershell
# 安装到指定目录
"Arthas Studio_0.1.0_x64-setup.exe" /S /D=E:\ArthasStudio
# 静默卸载
"Arthas Studio_0.1.0_x64-setup.exe" /S /X
```

### 从源码构建

```powershell
git clone https://github.com/NNFflying/ArthasStudio.git
cd ArthasStudio
npm --prefix p0/app install
npm --prefix p0/app run tauri -- build --bundles nsis
# 产物：p0/app/src-tauri/target/release/bundle/nsis/Arthas Studio_0.1.0_x64-setup.exe
```

需要 Rust 1.77+、MinGW-w64（GNU 工具链）或 MSVC 工具链。

---

## 截图

| 实时监控 | 内嵌终端 |
| --- | --- |
| ![实时监控](p0/artifacts/p1-live-1440.png) | ![内嵌终端](p0/artifacts/p1-console-1440.png) |

---

## 已知限制

| 限制 | 说明 |
| --- | --- |
| HTTP 终端不是 TTY | `cls / keymap / jobs / kill / fg / bg / quit / plaintext / wc` 等 TTY 专用命令不可用 |
| HTTPS | 直连仅支持 HTTP（明文）；远程推荐 SSH 隧道加密转发，不支持 HTTPS 直连 |
| SSH 登录方式 | SSH 隧道使用系统 OpenSSH 客户端与免密登录（密钥 / ssh-agent / ssh config），不支持在应用内输入密码 |
| profiler 平台限制 | AsyncProfiler 仅支持 Linux/macOS，Windows 目标会展示错误提示 |
| perfcounter | JDK 21/Windows 上可能需额外 JVM 参数，Linux/JDK 17 复测中 |
| trace -x | Arthas 4.3.6 的 trace 不支持 `-x` 参数 |
| 产物下载路径 | `arthas_get_artifact` 仅支持 `arthas-output/` 目录下单层文件 |

---

## 技术架构

| 层 | 技术 |
| --- | --- |
| 桌面框架 | Tauri 2（Rust 后端 + WebView2 前端） |
| 前端 | React 18 + TypeScript + Vite 6 |
| 后端 | Rust（HTTP 客户端、JVM 进程发现、自动 Attach、SSH 隧道、产物下载） |
| 协议 | Arthas HTTP API（7 个 action：exec / init_session / async_exec / pull_results / interrupt_job / join_session / close_session） |
| 设计 | 浅色/深色主题 CSS Variables，响应式布局 |

---

## 项目结构

```
ArthasStudio/
├─ README.md                       ← 本文件
├─ arthas-gui-plan.md              ← 产品规划文档（54 命令能力矩阵、架构设计）
├─ arthas-gui-blueprint.html       ← 可视化蓝图（4 个界面预览切换）
└─ p0/                             ← 全阶段实现
   ├─ README.md                    ← 开发文档（构建、验收、限制）
   ├─ demo-app/                    ← 演示 JVM 应用（JDK 21，含 OrderService 等）
   ├─ tools/                       ← arthas-boot.jar（开发备用）
   ├─ probe/                       ← 54 命令 HTTP 协议探针 + 验收脚本
   ├─ artifacts/                   ← 各阶段验收记录 + release/ 安装包
   └─ app/                         ← 前端 + Tauri 2
      ├─ src/pages/                ← 17 个页面（实时监控/终端/观测工作台/类/热更新/运行时/性能/任务/工具…）
      ├─ src/components/            ← JVM 选择器、连接弹窗、对象树、图表、流式工具条…
      ├─ src/state/                 ← 连接/采样/任务 状态管理
      ├─ src/lib/                   ← 命令构建器、IPC 传输层、格式化工具
      └─ src-tauri/                 ← Rust HTTP 客户端 + JVM 发现 + 自动 Attach
```

---

## License

[MIT](https://opensource.org/licenses/MIT)
