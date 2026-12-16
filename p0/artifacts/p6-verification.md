# P6 验收记录 · 运行时配置、类加载器与表达式、工具箱

> 验收环境：Arthas **4.3.6** · JDK **21.0.12.1** · Windows 11 · 演示 JVM `p0/demo-app/target/demo-app.jar`（PID 11280）· Tauri 2 调试版（rustc 1.100.1 GNU + GCC 16.2.0）
> 验证方式：真实桌面窗口 + WebView2 远程调试（CDP）操作页面并与真实 Arthas HTTP API 交互；全程控制台 **0 error / 0 exception**。

## 1. 交付模块

| 模块 | 文件 | 能力 |
| --- | --- | --- |
| P6 工具层 | `lib/p6.ts` | sysprop/sysenv/logger/options/mbean/perfcounter/classloader/vmtool/ognl/getstatic/base64/cat/tee/grep 命令构建与事件解析；敏感键识别、unsafe 高风险识别 |
| 运行时配置 | `pages/ConfigPage.tsx` | 6 页签：系统属性（筛选、敏感值遮蔽/显示、复制）、环境变量（只读、密钥遮蔽）、日志级别（列表 + 级别修改确认 6 档）、全局开关（options 列表 + 修改确认 + unsafe 高风险警告 + 变更前后值）、MBean（ObjectName 查询 + 属性表 + 复制）、PerfCounter（-d 开关 + 平台参数提示） |
| 类加载器与表达式 | `pages/ClassLoaderPage.tsx` | ClassLoader：-l 列表 / -t 继承树 / -c URLs / -a 实例统计；vmtool：7 种 action（危险动作 forceGc/interruptThread 二次确认、重型 heapAnalyze/referenceAnalyze 提示）；OGNL：表达式编辑器 + 示例下拉 + 风险提示 + 对象树；getstatic：类/字段/表达式 + 对象树 |
| 工具箱 | `pages/ToolboxPage.tsx` | base64 编解码（-i/-o）、cat（--encoding）、echo + tee 管道（附 0 字节说明）、grep（-i/-v/-n/-c/-e/-C + 前置管道）、pwd、history、help 命令索引（筛选）；输出复制与耗时显示 |
| 导航 | `navigation.tsx`、`App.tsx` | 新增“配置与扩展”分组（运行时配置、类加载器与表达式）；“工作区”加入工具箱 |

## 2. 真机验收结果

| 用例 | 操作 / 条件 | 实测结果 |
| --- | --- | --- |
| 导航与页面 | 启动 → 选择 demo JVM → 侧栏 | 新增 3 个页面（运行时配置、类加载器与表达式、工具箱），导航共 16 个实现页面，无占位 |
| sysprop | 运行时配置 → 系统属性 → 读取 | 返回 **52 个系统属性**；筛选 `java.version` 得到 `java.version 21.0.12.1`、`java.version.date 2026-08-18` |
| sysenv | 切到环境变量 → 读取 | 返回 **80 个环境变量**；疑似密钥默认遮蔽（1 项显示 `••••••••`）；可切换“显示敏感值” |
| logger | 日志级别 → 读取 logger → 改级别 DEBUG 确认 → 再改回 INFO | 返回 ROOT logger（INFO/INFO/CONSOLE/6bc7c054）；确认弹窗展示旧级别→目标级别与等效命令；修改后列表为 DEBUG，再改回 INFO 恢复原样 |
| options | 全局开关 → 读取 options | 返回 **12 个开关**；`unsafe` 标记“高风险”；修改 `json-format` false→true 确认弹窗显示前后值与等效命令，执行后列表为 true 且“最近一次变更 json-format false → true”；改回 false 恢复 |
| MBean | MBean 页签 → 查询 `com.acme:type=OrderStats` | 返回 1 个 MBean、4 个属性（FailureCount、LastLatencyMs、ServiceVersion、ProcessedCount）与复制按钮 |
| PerfCounter | 读取计数器 | 真实返回 JDK 9+ 参数提示错误（`--add-opens java.base/jdk.internal.perf=ALL-UNNAMED …`）；界面同时展示错误与参数说明，不伪造数据 |
| ClassLoader 列表 | 类加载器与表达式 → -l 列表 → 查询 | 返回 **6 个 ClassLoader**（BootstrapClassLoader 4181 类、DynamicClassLoader、ArthasClassloader、AppClassLoader 558 类等），按 hash 徽章/名称/类数展示 |
| ClassLoader 继承树 / URLs | -t 继承树；-c 6bc7c054 的 URLs | 继承树展示层级；URLs 返回 2 条（demo-app 目录、arthas-agent.jar） |
| vmtool getInstances | 默认 `com.acme.demo.OrderService`，limit 3 | 返回对象树：`@OrderService[](1) → com.acme.demo.OrderService@fd3e5df` |
| vmtool 危险动作确认 | 动作切到 forceGc | 按钮变为红色，说明“高危操作…”；点击后弹确认框（将触发 Full GC 可能停顿）与等效命令；取消无副作用 |
| OGNL | 默认 `@java.lang.System@getProperty("java.version")` | 显示表达式安全警告与等效命令；执行返回对象树 `@String(1) → 21.0.12.1` |
| getstatic | 默认 `com.acme.demo.OrderService SERVICE_VERSION` | 返回对象树 `@String(1) → 1.0.0`，标题“结果 · SERVICE_VERSION” |
| 工具箱 pwd | pwd → 读取工作目录 | 返回目标 JVM 工作目录 `...\p0\demo-app` |
| 工具箱 history | history → 读取命令历史 | 返回 **166 条**历史，列表显示最近命令（version/session/dashboard…） |
| 工具箱 help | help → 读取命令索引 | 返回 **47 条**命令及摘要，可筛选；提示静态补齐命令见命令目录 |
| 工具箱 echo | echo → 执行 | 输出 `hello-arthas` |
| 工具箱 grep | `sysprop | grep 'java.version'` | 显示等效命令并执行；实测 HTTP exec 下仅返回结构化事件、无独立文本 content，界面如实提示（与 P0 结论一致） |
| 工具箱 tee 说明 | echo / tee 页签 | 表单与等效命令正常展示，明确标注“经 HTTP exec 时 tee 目标文件可能为 0 字节”的 P0 事实 |
| 1100×720 布局 | 视口 1100×720 查看运行时配置与工具箱 | scrollWidth ≤ 1100，无横向溢出；工具箱输出区单列 810px |

## 3. 已截取的真机截图

- `p6-config.png`（运行时配置：环境变量与页签）
- `p6-config-mbean.png`（MBean 属性表）
- `p6-classloader.png`（类加载器与表达式：getstatic 结果 / ClassLoader 页签）
- `p6-toolbox.png`（工具箱：grep 表单与输出）

## 4. 构建与自动校验

| 项目 | 结果 |
| --- | --- |
| 前端构建 `tsc --noEmit && vite build` | 通过；JS 约 683 KB（gzip 约 166 KB），CSS 约 120 KB |
| Tauri 调试构建 `tauri build --debug --no-bundle` | 退出码 0；`app/src-tauri/target/debug/arthas-studio.exe` 约 **206.1 MB**（debug，GNU 链接） |
| Rust 单测 `cargo test --lib` | **9 passed / 0 failed** |
| 全量验收 `node probe/verify.mjs` | **160 PASS / 0 FAIL**（P0 37 + P1 29 + P1.5 11 + P1.6 10 + P2 23 + P3 16 + P4 10 + P5 10 + P6 14） |
| release + NSIS 重建（含 P6） | release exe **20.95 MB**；`Arthas Studio_0.1.0_x64-setup.exe` **4.29 MB**（P7 重建后，SHA256 `FB146FC8EA73D7B20FDFB7056D0A50736EE2B80D1381AF7B725A4F98FE8BD06B`），已复制到 `artifacts/release/` |
| 54 条命令 GUI 覆盖 | 有专用界面/构建器：**44 条**；仍终端-only/无入口：**10 条**（`classloader-metaspace`、`auth`、`quit`、`plaintext`、`wc`、`jobs`、`kill`、`fg`、`bg`、`keymap`，其中 8 条 P0 已证实经 HTTP API 不可用或仅 TTY） |

## 5. 已知边界

1. **真正经 HTTP 不可用的命令仍未做 GUI**：`jobs / kill / fg / bg / quit / plaintext / wc / keymap`（P0 已证实）；其中 `wc / plaintext` 的管道形式在终端可用，界面只在工具箱中说明。另有 `classloader-metaspace`（JDK 依赖，未做表单）与 `auth`（Basic Auth 未测）无专用界面。
2. **perfcounter 需要目标 JVM 启动参数**：当前演示 JVM 返回 JDK 9+ 提示；页面如实显示错误与所需参数，未伪造计数器。
3. **tee / grep 经 HTTP exec 的管道限制**：tee 目标文件 0 字节、grep 不返回独立文本 content（P0 记录），界面已提示，不假装成功。
4. **classloader-metaspace / `classloader --url-classes` / `--load` / `-r` 资源查找** 未单独做表单；classloader 页交付 list/tree/urls/stats 四个核心模式。
5. **auth**（认证）未做表单，P0 已注明 Basic Auth 密码实例未测；`mbean -i/-n` 实时监控与 `-m` 元数据未做表单。
6. **控件精度**：logger/options 修改走“确认弹窗 + 执行 + 刷新列表”，没有事务回滚；options 的 `unsafe` 仅在文案与红色确认按钮提示，无输入类名二次确认。
7. **C 盘**：应用自身 `dev.arthasstudio.desktop` 占位目录测试后已清理；`AppData\Local\tauri` 目录联接仍指向 E 盘缓存（见 P5）。
