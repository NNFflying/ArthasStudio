# P5 验收记录 · 发布工程化（资源打包 / release 构建 / NSIS 安装包）

> 验收环境：Windows 11 · Tauri **2.13.1** · rustc **1.100.1** `stable-x86_64-pc-windows-gnu` + GCC 16.2.0 · Node 24 · JDK **21.0.12.1** · Arthas **4.3.6** · 演示 JVM `p0/demo-app/target/demo-app.jar`
> 目标：把应用从 debug 外壳提升为可分发的 release 产物，并把 `arthas-boot.jar` 打进资源，使安装后无需手动放置 jar 即可自动附加 JVM。

## 1. 本轮改动

| 改动 | 文件 | 说明 |
| --- | --- | --- |
| 资源打包 | `app/src-tauri/tauri.conf.json` | `bundle.resources = ["resources/arthas-boot.jar"]`；补充 `publisher / shortDescription / longDescription` 安装包元数据 |
| 资源文件 | `app/src-tauri/resources/arthas-boot.jar` | 从 `p0/tools/arthas-boot.jar` 复制（148,029 字节，SHA256 一致） |
| 后端查找顺序 | `app/src-tauri/src/lib.rs` | 新增 `find_boot_jar_beside()`：优先 `exe 同目录/resources/arthas-boot.jar`，其次同目录 `arthas-boot.jar`、`tools/arthas-boot.jar`、工程相对路径；仍支持 `ARTHAS_STUDIO_BOOT_JAR` 覆盖 |
| 单测 | `app/src-tauri/src/lib.rs` | 新增 `finds_boot_jar_in_resource_layout`，验证资源目录查找命中与缺失时不 panic |

## 2. 构建与安装包结果

| 项目 | 结果 |
| --- | --- |
| release 构建 `npm run tauri -- build --no-bundle` | 退出码 0，耗时约 3m09s；产物 `app/src-tauri/target/release/arthas-studio.exe` **20.92 MB**（debug 为 205.8 MB） |
| release 资源拷贝 | `target/release/resources/arthas-boot.jar` 存在（148,029 字节） |
| release 运行依赖 | `WebView2Loader.dll` 0.15 MB 与 exe 同目录 |
| NSIS 安装包 `npm run tauri -- build --bundles nsis` | 退出码 0；P6 完成后重建：`Arthas Studio_0.1.0_x64-setup.exe` **4.28 MB**，SHA256 `9C9B226836F9D372847AF55F79BDEA7336A88665229BFA0E0122D7B2E0208CFE`（含 P6/P7 页面，4.29 MB，SHA256 `FB146FC8EA73D7B20FDFB7056D0A50736EE2B80D1381AF7B725A4F98FE8BD06B`）；release exe **20.95 MB** |
| 安装包内容 | 静默安装到 `E:\MyDevelopTool\cache\install-verify\Arthas Studio`：`arthas-studio.exe`、`uninstall.exe`、`WebView2Loader.dll`、`resources\arthas-boot.jar` |
| 卸载 | `uninstall.exe /S` 退出码 0；安装目录被删除；`HKCU\...\Uninstall` 无残留 Arthas Studio 项 |
| Rust 单测 `cargo test --lib` | **9 passed / 0 failed** |
| 自动校验 `node probe/verify.mjs`（P5 阶段） | **146 PASS / 0 FAIL**（新增 P5 发布检查 10 项）；P6 完成后累计 **160 PASS / 0 FAIL** |

## 3. 真机验收

| 用例 | 操作 / 条件 | 实测结果 |
| --- | --- | --- |
| 独立部署副本启动 | 把 release 的 exe + WebView2Loader.dll + resources/arthas-boot.jar 复制到 `E:\MyDevelopTool\cache\publish-smoke`（**不复制 tools/ 目录**），双击启动（WebView2 数据与 LOCALAPPDATA 指向 E 盘） | 桌面窗口正常显示；启动 JVM 选择器列出本机 Java 进程（含 demo-app），并显示 JDK 路径 |
| 资源 jar 自动附加 | 在副本中选择 `demo-app.jar` | 未设置 `ARTHAS_STUDIO_BOOT_JAR`、同目录无 tools/ 的情况下，仍成功附加 Arthas 4.3.6（说明命中 `resources/arthas-boot.jar`）；约 6 秒后进入实时监控，4 个 KPI 正常、按 1s 采样、0 console error |
| release 页面完整性 | 打开侧栏“类浏览器”并搜索 `com.acme.demo.*` | 返回 **12 个类**，无错误；P1–P4 页面在 release 构建中均可用 |
| 已安装应用启动 | 用 NSIS 安装包静默安装后启动已安装 exe，选择新的 demo JVM | 自动附加成功，实时监控 4 个 KPI、目标 PID 正确；0 error |
| 关闭清理 | 通过侧栏“关闭程序”退出 | 应用退出、8563 关闭；随后结束演示 JVM；无 arthas-boot 残留、端口全部释放 |
| C 盘写入 | 安装、运行、卸载全过程后检查 | 应用自身数据：无 `C:\Users\<用户>\AppData\Local\dev.arthasstudio.desktop` 残留（测试后已清理）。**注意**：Tauri bundler 首次构建 NSIS 时会把 NSIS 工具解压到 `C:\Users\<用户>\AppData\Local\tauri`（约 6.9 MB）；本轮已把该目录移动到 `E:\MyDevelopTool\cache\tauri` 并只保留一个指向 E 盘的目录联接（0 字节链接，实际数据在 E 盘），后续构建不再新增 C 盘数据 |

## 4. 已截取的真机截图

- `p5-release-live.png`（release 构建的独立部署副本，通过资源内的 arthas-boot.jar 自动附加后的实时监控）

## 5. 已知边界与遗留

1. **GNU 工具链**：release 使用 `x86_64-pc-windows-gnu` + MinGW，非 Tauri 官方首推的 MSVC；安装包未做代码签名，Windows SmartScreen 可能提示未知发布者。
2. **仅 NSIS**：未构建 MSI（需要 WiX，且默认会写入 C 盘工具缓存）；`--bundles all` 未验证。安装包按用户级安装（NSIS 默认 `currentUser` 或 `both` 取决于模板），本轮静默安装使用 `/D` 指定 E 盘目录验证，未验证开始菜单/桌面快捷方式与升级覆盖安装。
3. **C 盘 Tauri 工具缓存**：`AppData\Local\tauri` 目录联接仍存在（指向 E 盘）。如需彻底无 C 盘条目，可在构建机设置 `LOCALAPPDATA` 指向 E 盘后再执行 `tauri build --bundles nsis`，或在 CI 中使用预置 NSIS 的镜像。
4. **运行依赖**：仍需目标机装有 JDK（`jps`/`java`）与 WebView2 Runtime；未把 JRE 打包进安装包。
5. **未做**：自动更新（updater）、签名与公证、多语言安装器界面、便携版 zip 打包脚本。
