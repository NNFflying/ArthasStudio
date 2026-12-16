# P7 验收记录 · 堆内存趋势图 GC 事件标记

> 验收环境：Arthas **4.3.6** · JDK **21.0.12.1** · Windows 11 · 演示 JVM `p0/demo-app/target/demo-app.jar`（PID 17220）· Tauri 2 调试版（GNU 工具链）
> 需求：在“堆内存趋势”图表中增加竖线或其他标识，标注该时间戳发生了什么 GC。

## 1. 实现方式

| 改动 | 文件 | 说明 |
| --- | --- | --- |
| 图表标记支持 | `components/TimeSeriesChart.tsx` | 新增 `ChartMarker`（index / label / detail / count / timeMs）与 `markers` 属性；在对应采样点的 x 位置绘制橙色虚线（`--chart-gc`，`4 3` 虚线）+ 顶部小三角 + “GC”标签（同区间多次为 `GC×N`）；悬停该采样点时 tooltip 增加“GC 事件 +N 次 · +M ms”与具体收集器明细（如 `G1 Old Generation +26ms`） |
| GC 标记推导 | `pages/LivePage.tsx` | 相邻两次 dashboard 采样比较 `gcCountTotal` / `gcTimeTotal` 与各收集器计数/耗时，在发生变化的采样点生成标记；通过 `markers={gcMarkers}` 传入堆趋势图 |
| 图例与说明 | `pages/LivePage.tsx` | 图例新增“GC N 处”虚线项；副标题追加“橙色虚线 = 该采样点检测到 GC” |
| 主题色 | `styles/tokens.css` | 浅色 `--chart-gc: #d97706`、深色 `#fbbf24`，与堆/已提交曲线颜色区分 |
| 样式 | `styles/app.css` | `.chart-marker` 标签描边保证可读性、`.chart-tip-gc` 提示行、`.chart-legend-gc` 图例虚线 |

**判定逻辑**：dashboard 的 `gcInfos[].collectionCount/collectionTime` 是累计值；两个采样点之间任一计数器增加，即认为该采样点区间发生了 GC，在该采样点 x 位置画线并标注增量。标记只针对检测到 GC 的采样点，不伪造没有发生的 GC。

## 2. 真机验收

| 用例 | 操作 / 条件 | 实测结果 |
| --- | --- | --- |
| 无 GC 时不显示标记 | 连接 demo JVM 后持续采样 13 帧（约 13 秒），期间演示应用未触发 GC | 图表 0 个 `.chart-marker`、图例不显示 GC 项、副标题无“橙色虚线”说明；KPI 显示 GC 累计 7 次（启动时产生） |
| 触发真实 GC 后出现标记 | 执行真实命令 `vmtool --action forceGc`，等待 3.5 秒新采样 | KPI 从“累计 GC 7 次 / 41 ms”变为“累计 GC 8 次 / 67 ms”；堆趋势图出现 **1 个**标记：顶部 “GC” 文本、橙色竖虚线（`stroke: var(--chart-gc)`、`stroke-dasharray: 4 3`、y 范围 18→296）、图例显示“GC 1 处”、副标题追加“橙色虚线 = 该采样点检测到 GC” |
| 悬停说明 | 鼠标移到标记 x 位置 | Tooltip 显示 `23:21:33 · 已用堆 17.6 MiB · 已提交 56.0 MiB · GC 事件 +1 次 · +26 ms · G1 Old Generation +26ms`，与 KPI 增量一致 |
| 多次 GC 标记 | 再次执行 `vmtool --action forceGc` 后等待采样 | 标记增至 **3 个**（期间又发生 2 次 GC），图例“GC 3 处”，KPI 累计 GC 10 次 / 92 ms；每条标记独立绘制在对应采样点 |
| 深色主题 | 切换深色主题 | 标记颜色变为 `rgb(251, 191, 36)`（`#fbbf24`），与堆曲线对比清晰 |
| 窄窗布局 | 1100×720 视口 | `scrollWidth=1090` 无横向溢出，SVG 宽 779px，3 个标记全部绘制 |
| 其他图表不受影响 | 线程趋势图 | `.live-grid-two .chart-marker` 数量为 0（未传入 markers），保持原样 |
| 回归 | 关闭程序按钮 | 应用退出、8563 关闭、目标 demo JVM 存活；进程/端口清理完成 |

## 3. 截图

- `p7-gc-marker.png`（浅色主题：堆趋势图上的橙色 GC 竖线 + GC 标签 + 图例“GC 1 处”）
- `p7-gc-marker-dark.png`（深色主题下的标记颜色）

## 4. 构建与自动校验

| 项目 | 结果 |
| --- | --- |
| 前端构建 `tsc --noEmit && vite build` | 通过 |
| Tauri 调试构建 `tauri build --debug --no-bundle` | 退出码 0 |
| 全量验收 `node probe/verify.mjs` | **165 PASS / 0 FAIL**（新增 P7 5 项） |

## 5. 说明与边界

1. **时间粒度**：标记定位在“检测到 GC 计数器变化的那个采样点”，精度受采样间隔限制（默认 1 秒；可选 2/3 秒）。若两次采样之间发生多次 GC，显示为同一采样点的一根线并标注 `GC×N`，无法给出每次 GC 的精确毫秒时间戳。
2. **信息粒度**：`dashboard` 只提供按收集器聚合的累计 count/time，没有单次 GC 的 cause/耗时明细；tooltip 展示本次采样区间的增量与发生变化的收集器，不推断原因（如 Allocation Failure）。
3. **启动前已发生的 GC**：连接后的第一个采样点没有“前一个点”可比较，因此不会为连接前发生的 GC 标线（KPI 仍显示累计值）。
4. **历史窗口**：标记与采样历史一致，最多 180 个采样点；刷新/断开连接后清空。
