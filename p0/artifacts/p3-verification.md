# P3 验收记录 · 类浏览器、热更新工作台与线程/内存

> 验收环境：Arthas **4.3.6** · JDK **21.0.12.1** · Windows 11 · 演示 JVM `p0/demo-app/target/demo-app.jar`（PID 36784）· Tauri 2 调试版（rustc 1.100.1 GNU + GCC 16.2.0）
> 验证方式：真实桌面窗口 + WebView2 远程调试（CDP）操作页面并与真实 Arthas HTTP API 交互，逐项核对 DOM 文本、状态、等效命令与截图；全程控制台 **0 error / 0 exception**。

## 1. 交付模块

| 模块 | 文件 | 能力 |
| --- | --- | --- |
| P3 工具层 | `lib/p3.ts` | sc/sm/jad/dump/mc/retransform/redefine/reset/thread/memory/heapdump/vmoption 命令构建器与事件解析器（含 ANSI 清理） |
| 类浏览器 | `pages/ClassesPage.tsx` | `sc` 搜索（通配/完整类名、-d/-f/-E/-c/-n）、类概览（修饰符/父类/接口/CodeSource/ClassLoader 链/字段）、`sm -d` 方法签名列表、`jad --source-only` 反编译带行号与映射行高亮、复制源码 |
| 热更新工作台 | `pages/HotswapPage.tsx` | 4 步向导：选目标 → jad 反编译 + dump 备份 → mc 编译/应用路径 → 校验确认（输入类简名）并应用 retransform/redefine + 条目表（删除条目/清空全部/重新触发）+ reset 确认；路径自动规范化 |
| 线程与内存 | `pages/RuntimePage.tsx` | 线程（`thread -n/--state/-b/--all/id` 参数、状态统计、列表筛选、栈详情应用帧高亮、后台持续采样任务）；内存池（memory，固定顺序）；堆转储 heapdump（独立会话、最长 90s、--live）；VM 选项 vmoption（列表、筛选、修改确认、恢复刷新） |
| 导航 | `navigation.tsx`、`App.tsx` | classes / hotswap / runtime 三个 P3 页面由占位改为真实工作台 |

## 2. 真机验收结果

| 用例 | 操作 / 条件 | 实测结果 |
| --- | --- | --- |
| 类搜索 sc | 默认 `com.acme.demo.*` → 点击“搜索已加载类” | 执行 `sc -d -f com.acme.demo.*` 返回 **12 个类**（CreateOrderCmd、DemoApplication、HotfixTarget、InventoryClient、OrderMapper、OrderService 等）；选中 CreateOrderCmd 显示修饰符 `final,public`、ClassLoader `6bc7c054`、父类 `java.lang.Record, java.lang.Object`、CodeSource demo-app.jar、3 个字段 |
| 方法列表 sm | 选中 OrderService → 切到“方法”页签 | 执行 `sm -d com.acme.demo.OrderService` 返回 6 个方法（`<init>(InventoryClient, OrderMapper)`、`createOrder(Long,int)`、`createOrder(CreateOrderCmd)`、`round2(double)`、`failureCount()`、`serviceVersion()`），每条带 descriptor 与“反编译此方法”入口 |
| 反编译 jad | 选中 OrderService → 切到“反编译”页签 | 执行 `jad -c 6bc7c054 --source-only com.acme.demo.OrderService` 返回 63 行源码，按行号展示，17 行带 `/*行号*/` 映射高亮；提示“反编译结果仅供参考，编译以 mc 结果为准”；无错误 |
| 热更新步骤 1-2 | 热更新工作台 → 下一步 → 自动 jad | 显示 `jad --source-only com.acme.demo.HotfixTarget` 结果（HotfixTarget.message 返回 "probe-v1"）；默认 dump 目录 `arthas-output/dump` |
| 热更新备份 dump | 点击“备份当前字节码” | 执行 `dump -d arthas-output/dump com.acme.demo.HotfixTarget`，返回实际 .class 路径并出现在备份列表，可“用作应用路径” |
| 热更新编译 mc | 第 3 步 | 源码路径为空时给出校验错误；提供“填入反编译源码”辅助；仍走真实 `mc` 命令（需目标端可访问的 .java 路径），本轮未执行成功编译（无 .java 文件放置） |
| 热更新应用确认 | 第 4 步 → 点击“应用 retransform” | 确认弹窗列出目标类、ClassLoader、应用方式、将执行命令；输入错误类简名时“确认应用”禁用，输入 `HotfixTarget` 后启用；取消无副作用 |
| 热更新应用 retransform | 确认应用 | 路径反斜杠已规范化为正斜杠后执行成功：返回 `ids=1 · count=1`，横幅“retransform 已应用”，条目表出现 `1 | com.acme.demo.HotfixTarget | transformCount=1` |
| 热更新回滚链路 | 删除条目 → --classPattern 重新触发 → --deleteAll → 刷新 | 删除条目 #1 后条目表清空；重新触发返回 count=1；删除全部成功；刷新条目无报错 |
| 热更新重置 reset | 点击“停止并复位增强类” → 确认 | 先弹确认框说明影响所有客户端观测；确认后执行 `reset`，返回 `classCount=0 · methodCount=0 · cost=4ms`（此前已删除条目） |
| 线程 thread | 线程页签 → “查询线程” | 执行 `thread -n 10` 返回 10 个线程；状态统计“返回线程 10 / 等待 3 / 运行中 4 / 限时等待 3”；列表显示名称、#id、状态、CPU、daemon；点击 `main #1` 显示状态 WAITING、累计 468ms、5 帧调用栈，其中 1 个应用帧高亮 |
| 内存池 memory | 内存与堆页签 | 返回 10 个池：Heap、G1 Eden Space、G1 Survivor Space、G1 Old Gen；Non-Heap、Metaspace、Compressed Class Space、CodeHeap Non-NMethods/Profiled/Non-Profiled；Heap 显示 `46.8 MiB / 62.0 MiB / 3.84 GiB · 75.5%` |
| 堆转储 heapdump | 点击“执行堆转储”（默认 `arthas-output/heapdump-20261216.hprof`） | 使用独立会话 `init_session → async_exec → pull_results`，约 1.3s 完成，界面显示“堆转储已生成 · arthas-output/heapdump-20261216.hprof · --live=false”；产物 ~50MB 验收后已按可恢复方式清理 |
| VM 选项 vmoption | VM 选项页签 | 执行 `vmoption` 返回 13 项（HeapDumpBeforeFullGC/AfterFullGC/OnOutOfMemoryError、HeapDumpPath、G1PeriodicGCInterval 等），显示名称/当前值/来源/可写/修改按钮；筛选 PrintClassHistogram 后点修改，弹窗显示“旧值 false → 新值 true · vmoption PrintClassHistogram true”；取消不生效 |
| VM 选项修改 | 确认修改 PrintClassHistogram → false | 执行 `vmoption PrintClassHistogram true` 后列表刷新为 true、来源 MANAGEMENT；再次修改回 false，确认 JVM 状态恢复原样 |
| 1100×720 布局 | 视口 1100×720 查看三个 P3 页面 | Classes 单列 810px、Hotswap 步骤 2 列、Runtime 单列；scrollWidth 均 ≤ 1100，无横向溢出 |
| 关闭程序回归 | 通过侧栏关闭程序按钮确认 | 应用退出、8563 关闭、目标 demo JVM 存活；堆转储产物 ~50MB 与 C 盘 0 字节占位目录已清理，无残留进程/端口 |

## 3. 已截取的真机截图

- `p3-classes.png`（OrderService 反编译 + 行号高亮 + 类侧栏）
- `p3-hotswap.png`（热更新第 4 步：应用确认与 retransform 条目表）
- `p3-threads.png`（线程统计 + 线程列表 + main 调用栈）
- `p3-memory.png`（内存池 + 堆转储结果）
- `p3-vmoptions.png`（VM 选项列表）

## 4. 构建与自动校验

| 项目 | 结果 |
| --- | --- |
| 前端构建 `tsc --noEmit && vite build` | 通过；JS 约 593 KB（gzip 约 147 KB），CSS 约 116 KB |
| Tauri 调试构建 `tauri build --debug --no-bundle` | 退出码 0；`app/src-tauri/target/debug/arthas-studio.exe` 约 **205.6 MB**（debug，GNU 链接） |
| Rust 单测 `cargo test --lib` | **7 passed / 0 failed** |
| 全量验收 `node probe/verify.mjs`（P3 阶段） | **126 PASS / 0 FAIL**（P0 37 + P1 29 + P1.5 11 + P1.6 10 + P2 23 + P3 16）；P4 完成后累计 136 PASS |
| 演示 JAR | 使用离线重建的 `demo-app/target/demo-app.jar`（1,004,881 字节） |

## 5. 实测发现与范围边界

1. **Windows 路径反斜杠问题（已修复）**：`dump` 返回的路径是反斜杠形式（`E:\...\HotfixTarget.class`），直接传给 `retransform`/`redefine` 会报 `file does not exist`（反斜杠被 Arthas 参数解析吞掉）。前端在用作应用路径、预览与执行时统一通过 `normalizePath` 转换为正斜杠后成功。
2. **retransform 条目列表只在 `-l` 返回**：`apply` 返回 `ids=[n]`，而 `-l` 才返回 `retransformEntries`（含 `id/className/hashCode/transformCount`）；删除条目后条目表重新 `-l` 刷新。`--classPattern` 触发不会新建可列出的条目，需在应用阶段再 `retransform <class>` 才会生成条目。
3. **mc 命令需要目标 JVM 可访问的 .java 文件**：向导提供反编译源码填入与路径校验，但本轮真机验收未放置 .java 文件到目标端，因此“mc 成功编译新字节码 → retransform 生效新行为”的完整编辑链路未端到端验证；P0 已验证 `mc` 对 CompileProbe.java 的输出和 `redefine` no-op 成功。
4. **heapdump 产物**：`heapdump` 生成约 50MB 的 hprof 文件在目标进程工作目录下的 `arthas-output/`（非默认绝对路径），页面仅显示返回路径与提示；产物下载/打开未内置（需手工或操作系统的文件工具），验收后文件已清理。
5. **redefine 路径**：页面提供 redefine 标签与等效命令、输入类简名确认与高风险说明，并记录返回的 redefinedClasses/redefinitionCount；本轮未再次执行 redefine（P0 已用 no-op 验证成功），避免对演示 JVM 做不可恢复修改。
6. **范围**：P3 交付类浏览器（sc/sm/jad）、热更新工作台（jad/dump/mc 路径/retransform/redefine/reset 入口）、线程与内存（thread/memory/heapdump/vmoption）。类加载器独立页面、Monaco 编辑器与 Diff、JFR/Profiler、动态 Trace、vmtool/ognl/getstatic 专用页尚未做；相关命令仍可在终端执行。
