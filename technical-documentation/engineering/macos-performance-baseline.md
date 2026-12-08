# macOS 性能改造基线（第一阶段）

本记录对应 [MACOS_PERFORMANCE_PLAN.md](../../MACOS_PERFORMANCE_PLAN.md) 第 1 步。代码核查日期：2026-10-13。目标平台为 Apple Silicon、macOS 14 及以上；当前实现仍保留跨平台项目读取和既有预览路径。

**实现状态：行为、时间映射、现有优化与测量规格已整理。验收状态：实际性能、真实录制、桌面交互及视觉对比全部待测/待验收。** 本文没有执行基准工程、生成实测素材或宣称性能收益。文中的工程数量是固定测量规格，不是已经完成的录制或测试结果。

## 功能保留清单

后续阶段以以下行为为兼容契约。代码依据只说明现有实现位置，不能代替运行验收。

| 功能 | 必须保留的行为 | 主要代码依据（仓库相对路径） | 运行验收 |
|---|---|---|---|
| 录制 | 屏幕/窗口/区域选择；倒计时、开始、暂停、恢复、停止；系统声音、麦克风和摄像头开关及设备选择；权限拒绝、设备断开和异常反馈；停止后进入编辑器及录制素材保存 | `src/hooks/useScreenRecorder.ts`、`src/components/launch/LaunchWindow.tsx`、`electron/native/screencapturekit/` | 待验收 |
| 播放 | 播放/暂停、拖动和点击 seek、逐帧定位、跨片段连续播放、播放进度；暂停能查看裁剪区域，播放跳过裁剪区域；快速/完整/节能模式选择与持久化 | `src/components/ai-edition/VirtualPreview.tsx`、`TransportBar.tsx`、`src/lib/ai-edition/store/previewPerformance.ts` | 待验收 |
| 剪辑和效果 | 片段插入、分割、复制、删除、移动、重排、源入出点编辑；时间轴缩放、平移、选中和拖拽；裁剪、变速、缩放、注释和 Full Camera；跨片段效果拆分及相同属性区域合并 | `src/components/ai-edition/v4/V4Timeline.tsx`、`src/lib/ai-edition/store/useTimeline.ts`、`document/operations.ts`、`timeline/timelineMap.ts` | 待验收 |
| 字幕 | 转录、编辑字幕、词级时间、字幕样式和翻译；字幕通过片段映射跟随重排、裁剪；预览与导出使用对应时间位置 | `src/components/ai-edition/CaptionsPane.tsx`、`src/lib/ai-edition/captions/cues.ts`、`src/lib/captioning/`、`electron/ai-edition/caption-translate.ts` | 待验收 |
| 摄像头 | 录制摄像头、画中画布局/大小/外观、Full Camera 段及过渡；按活动片段所属素材匹配摄像头；旧工程 `startMs + offsetMs` 偏移 | `src/components/ai-edition/WebcamOverlay.tsx`、`PreviewCanvas.tsx`、`src/lib/ai-edition/timeline/playback-clock.ts`、`src/native/sceneDescription.ts` | 待验收 |
| 光标 | 录制光标遥测；光标位置、样式、大小、平滑及高亮等已有配置；预览和导出按源素材时间读取，裁剪/重排不串到其他素材 | `electron/native-bridge/cursor/recording/`、`src/components/ai-edition/CursorDomOverlay.tsx`、`src/native/sceneDescription.ts` | 待验收 |
| 音频 | 系统声音与麦克风录制、设备选择、混音及已有音量设置；片段边界、裁剪与变速保持对应声音；摄像头偏移与音视频同步语义保留 | `src/hooks/useScreenRecorder.ts`、`src/lib/audioMix.ts`、`src/lib/exporter/audioTimeStretch.ts`、`src/components/ai-edition/ExportDialog.tsx` | 待验收 |
| AI 编辑 | 聊天/流式响应、转录与工具操作；AI 与手动编辑使用同一项目文档和片段/效果操作；配置、取消和错误反馈保留 | `src/components/ai-edition/LeftPanel.tsx`、`electron/ai-edition/deep-agent/`、`electron/ai-edition/agent-tools.ts`、`src/lib/ai-edition/document/operations.ts` | 待验收 |
| 快捷键 | 可配置打开、播放/暂停、删除、复制、粘贴；固定撤销/重做、逐帧、时间轴平移/缩放及效果操作；文本输入时不误触编辑快捷键 | `src/lib/shortcuts.ts`、`src/components/ai-edition/NewEditorShell.tsx`、`src/lib/ai-edition/store/undo.ts` | 待验收 |
| 撤销重做和保存 | 现有操作粒度、连续手势一次撤销、最多 50 个 past 快照、编辑后清空 redo；项目隔离；保存/重新打开、迁移与素材重定位保留 | `src/lib/ai-edition/store/undo.ts`、`projectStore.ts`、`useEditorSettings.ts`、`electron/native-bridge/services/projectService.ts`、`electron/media/projectMediaRelinker.ts` | 待验收 |
| 导出 | MP4/GIF、分辨率、帧率、编码器、压缩与 GIF 设置；输出比例/尺寸；保存路径、进度、错误与资源清理；所有效果、摄像头及音频映射；预览模式不改变导出画质。保留取消入口，真实原生取消能力见下文现有缺口 | `src/components/ai-edition/ExportDialog.tsx`、`src/native/sceneDescription.ts`、`src/native/`、`src/lib/exporter/` | 待验收 |

工程格式继续以现有 TypeScript 文档为事实来源。不能因为采集、播放或渲染实现变化而重写源素材或改变旧项目的时间含义。有关迁移详见 [document-model.md](../architecture/document-model.md)。

现有缺口：新编辑器 `ExportDialog.tsx` 的 `cancelRef` 没有绑定真正的原生导出取消句柄，取消按钮/对话框关闭不能证明后台导出已停止。后续需补齐原生取消及异常清理；基线单列该行为，不将其写成已支持或已验收。

## 三种时间坐标的固定契约

权威实现为 `src/lib/ai-edition/timeline/timelineMap.ts`、`virtual-preview.ts`、`trim-mapping.ts` 与 `src/lib/ai-edition/document/timeline.ts`；架构说明见 [timeline-model.md](../architecture/timeline-model.md)。秒和毫秒必须显式转换，不能将时间轴毫秒直接当作源素材毫秒。

| 坐标 | 含义 | 使用者 |
|---|---|---|
| SOURCE 源素材时间 | 单个素材中的媒体位置；通过 `assetId` 标识素材，重复使用同一素材时还需要 `clipId` 消除歧义 | 解码器、摄像头同步、裁剪源范围、片段锚定效果 |
| RAW 编辑时间轴 | 文档片段的 `timelineStartSec/timelineEndSec`，也是标尺、播放头和手动 seek 的坐标；裁剪区域仍占据标尺空间 | 时间轴交互、效果编辑、当前播放头 |
| COMPRESSED 裁剪后播放时间 | `resolvePlaybackSegments` 从源范围中减去裁剪区，再将保留片段从 0 连续排列的派生坐标；不得写回原片段 | 派生场景片段、原生片段索引、导出帧序列 |

在原始片段 `c` 内，`SOURCE = c.sourceStartSec + (RAW - c.timelineStartSec)`，逆变换是相同偏移的逆运算。原始片段几何不烘焙变速：变速区域仍占用原来的 RAW 标尺范围，预览通过 `video.playbackRate` 加速穿过该范围（`timeline/speed.ts`）；浏览器支持的速率上限与离线导出的真实速率必须保持既有区别。

在一个保留段 `k` 内，`COMPRESSED = k.timelineStartSec + (SOURCE - k.sourceStartSec)`；该段回到 RAW 时，需要查找其原片段，再应用 RAW↔SOURCE 偏移。裁剪掉的源范围没有对应保留段，因此不能用“减去某个总裁剪长度”的全局公式处理多素材、重复素材或重排。

例如：单素材片段源范围 `[10, 20]`、RAW 范围 `[0, 10]`，裁掉 SOURCE `[13, 15]`（RAW `[3, 5]`），派生保留段为 SOURCE `[10, 13]`→COMPRESSED `[0, 3]`，SOURCE `[15, 20]`→COMPRESSED `[3, 8]`。SOURCE `16` 对应 RAW `6`、COMPRESSED `4`。暂停 seek 到 RAW `4` 仍显示 SOURCE `14`；播放经过 RAW `3` 时跳到 RAW `5`，不能压缩标尺或让播放头平滑穿过已裁区域。例中忽略采样/帧边界取整。

需保持的边界语义：

- `VirtualPreview.tsx` 保留 RAW clips 和派生 playback clips 两份列表，仅在媒体实际播放（`!video.paused`）时跳过裁剪；暂停与拖动 seek 使用原始片段，不强制移出裁剪区域。
- v7 裁剪的 `clipId` 只影响该片段；没有 `clipId` 的旧裁剪继续保持素材级意义（`trimAppliesToClip`），不能迁移后误剪重复素材的另一片段。
- 跨片段裁剪/效果按各片段 SOURCE 范围拆分；标尺把相邻同属性区域显示成一个 pill，删除和调整需要作用于整个可见组。
- 锚定效果的 SOURCE 范围和 `clipId` 是事实来源，`startMs/endMs` 是 RAW 派生缓存；重排后重新推导，缓存不能覆盖锚点。
- 摄像头位置为 `max(0, SOURCE - (startMs + offsetMs)/1000)`；暂停校正容忍值当前为 50ms，播放为 150ms。它们是现有实现参数，**不是本计划 40ms 音画同步目标的实测结果**。
- COMPRESSED 为裁剪后几何坐标；含变速的最终输出墙钟时长还需按速度积分，不能把 COMPRESSED 总长度直接作为实际导出时长或音频长度。

## 已存在的优化和剩余边界

| 已有机制 | 核查结果 | 后续应避免/关注 |
|---|---|---|
| 时间轴虚拟化 | `v4/V4Timeline.tsx` 的 `visibleClips` 按视口和波形 overscan 筛选 DOM；强制保留选中、拖拽片段及重排影响范围 | 不重复建设虚拟化；当前 `clips.flatMap` 仍全量扫描，第二阶段可优化查找而保留强制项 |
| 连续手势合并 | `projectStore.ts` 的 `setDocumentLive` 首次捕获快照、`commitLiveDocumentHistory` 提交一次；`useTimeline.ts` 在结束时提交；`useEditorSettings.ts` 的 live patch 留在临时层，结束时落文档/历史/磁盘 | 不把每次 pointer move 变成独立撤销；历史目前仍使用 `structuredClone` 快照，尚未变成可逆变更 |
| 播放时钟分离 | `timeline/playback-clock.ts` 使用 ref 与 `publish/subscribe`；`VirtualPreview.tsx` 写入时钟，`PreviewCanvas.tsx`、`WebcamOverlay.tsx`、`CursorDomOverlay.tsx` 等读取；外层 UI 与视觉更新分开 | 不把每帧位置重新贯穿整个 React 树；现有机制不是原生统一音视频时钟 |
| 延迟加载 | `src/App.tsx` 通过 `React.lazy` 加载编辑器、录制/辅助窗口、CLI 页面及快捷键设置；`projectStore.ts` 等动态加载 undo 和操作模块 | 不将已有分包计为本次新增收益；新模块遵循现有边界 |
| 已准备的查询索引 | `virtual-preview.ts` 的 `createVirtualTimelineIndex/createPlaybackIndex` 与 `timeline/interval-index.ts` 已将部分逐帧查询移出全量扫描；`speed.ts` 预准备速度区间 | 不假设整个时间轴已经索引化；逐个查找仍存在全量扫描的调用点 |
| Chromium 预览与模式 | `store/previewPerformance.ts` 三模式 `useNativeCompositor` 均为 `false`；完整/快速外层 UI 上限 60Hz，节能 30Hz；默认快速模式；`PreviewCanvas.tsx` 保留原生 overlay 分支 | RGBA→IPC 路径已经避开，不能计为新增优化；第三阶段验收前继续保留当前预览 |

上述结果来自静态代码阅读。实际 DOM 数量、CPU、丢帧、内存和加载耗时均待测。

## 固定基准工程

以不可变素材和工程清单（文件大小、SHA-256、媒体探测信息及项目文档校验和）标识基准，保留原工程副本。M1/16GB 与 M2/16GB 分别记录，不能把不同机器的前后结果混为一组。两个设备均限定 Apple Silicon、macOS 14+，系统补丁版本必须一致记录。

| 工程 ID | 固定规格 | 操作/目的 | 素材与工程状态 |
|---|---|---|---|
| `mac-long-4k60-v1` | 30 分钟、3840×2160、60fps 屏幕录制；1080p30 摄像头；系统声音+麦克风混音，48kHz；固定为 30 个连续 60 秒片段；60 个裁剪区（每片段源局部 10–12s、40–42s）；30 个缩放区（20–25s）、30 个变速区（30–35s，2×）、10 个 Full Camera 区（每第三片段 45–50s）、30 个注释区（50–55s）；字幕 360 条、每 5s 一条，固定文本和词级时间 | 长工程打开、持续播放、seek、效果调整、撤销/保存、导出与音画漂移 | 待制作/固定清单，待测 |
| `mac-many-clips-v1` | 使用同一素材，固定 3000 个源长度 0.6s 的片段，SOURCE 依次覆盖 30 分钟；300 个片段锚定裁剪区、600 个缩放区、300 个注释区、100 个 Full Camera 区、360 条字幕；片段和区域 ID 固定，初始顺序固定 | 缩放/平移、选中、跨视口拖拽、重排、区域调整与撤销，检验数据规模 | 待制作/固定清单，待测 |

先固定可播放的实际编码格式、码率、色彩和帧率探测值，再冻结清单；若某设备未能录得上述规格，记录偏差并创建另一个工程 ID，不能悄悄替换素材。大量片段工程区域分布、字幕内容与效果参数必须随项目文件一起冻结，前后使用同一版本。

测量场景固定如下：

1. 关闭工程后启动打包应用，打开基准，记录首个可操作状态及首帧；另开热缓存场景单独记录。
2. 快速、完整、节能模式分别播放同一个包含效果和摄像头的 60 秒窗口，记录逐帧及聚合指标；30 分钟同步/内存场景另外执行。
3. 在固定起点连续 seek/拖动 20 次，统一指针轨迹、采样频率与结束点；同组至少 3 轮；交互分别记录拖动反馈和松手定位。
4. 大量片段工程按固定视口缩放与片段 ID 执行平移、选择、拖拽重排、效果调整及撤销重做，冷/热缓存分组。
5. 导出相同工程和选项，分别记录首帧、完整文件可用时间、取消及资源释放；前后禁止换画质、帧率或素材。

这些步骤是待执行的验收方案。第一阶段默认不运行桌面操作、长时测试或视觉对比。

## 指标、采样口径与待测表

轻量记录必须默认关闭、样本数量有界、每事件不写磁盘；只在主动开启的测量会话中收集。没有实际数据的字段保持缺失并在报告中显示“待测”，不能以 0 冒充未知值。记录器数据不包含项目文本、聊天内容、媒体画面或路径。

| 指标 | 起止/单位与汇总口径 | 专项目标/比较规则 | 当前结果 |
|---|---|---|---|
| 拖动反馈 | seek 意图发出→对应帧更新预览；ms，P50/P95/max、样本数 | 快速模式 P95 ≤50ms | 待测 |
| 松手精确定位 | pointer release 的最终 seek→目标帧呈现；ms，P50/P95/max；取消请求另计 | P95 ≤150ms | 待测 |
| 解码耗时 | 实际解码开始→可供合成的帧；ms，P50/P95；标注浏览器/原生来源 | 单独记录，不能把浏览器 `seeked` 或 rAF 间隔当纯解码时间 | 待测 |
| 合成耗时 | 场景提交→合成结束；CPU 与 GPU 分开、标注计时边界；ms，P50/P95 | 单独记录；DOM 样式提交不能代表 GPU 完成 | 待测 |
| 呈现帧率/丢帧 | 计数器差值、播放区间秒数；presented/decoded/dropped、fps、百分比 | 快速模式目标 60fps，丢帧率 <1%；浏览器丢帧计数与视觉 tick 分开 | 待测 |
| 缓存 | 各缓存独立的 entries/bytes、hit/miss/eviction、上限、峰值 | 实际字节未知时标未知；不能将采样缓冲当媒体缓存 | 待测 |
| 队列/过期任务 | pending、峰值、取消/过期/完成数 | 有界；每个队列按实际组件记录 | 待测 |
| 内存 | renderer/main/native 进程 RSS、JS heap、GPU/媒体资源可获得值，MiB；打开/播放峰值/关闭后 | 分进程避免重复相加；关闭后固定 30s 采样，明确不可获取字段 | 待测 |
| 导出耗时 | 开始请求→成功文件可用；s；另计 prepare/render/write 与源时长/输出时长 | 相同画质不较基线退化；比值使用最终输出时长 | 待测 |
| 音画同步 | 对同一可见/可听标记比较时间，ms；开始/中间/结束及漂移趋势 | 30 分钟目标 ≤40ms，且无持续漂移 | 待测 |
| 打开/保存/关闭 | 请求→对应完成；ms、项目规模、冷/热缓存 | 第二阶段前后比较；异常/取消单列 | 待测 |

浏览器帧计数可能同时包含不可见状态的解码；必须注明窗口是否前台、遮挡和播放状态。API 不可用时标记不可用。性能记录本身的样本丢弃数、缓冲上限与启用区间必须一起报告，不能将有限采样误称整段覆盖。

### 轻量记录器使用与限制

记录器位于 `src/lib/ai-edition/perf/performanceBaseline.ts`，通过 `window.__performanceBaseline` 暴露手动入口。以下仅为示例，版本、设备、素材和尺寸须替换为实际值；`build: "packaged"` 是调用者记录的事实，不能把开发应用标成打包应用。`material` 仅填写工程 ID 与素材校验和，避免填写本地路径。

```js
window.__performanceBaseline.start({
  appVersion: "实际应用版本",
  commit: "实际 Git commit",
  build: "packaged",
  device: "实际 M1/M2 Mac 型号",
  os: "实际 macOS 版本与构建号",
  memoryGB: 16,
  material: "mac-long-4k60-v1 / 实际素材和项目校验和",
  previewWidth: 960,
  previewHeight: 540,
  previewMode: "performance",
  power: "接电 / 实际低电量模式",
  scenario: "固定场景 ID、轮次、冷/热缓存",
});
// 按已获授权的测量场景操作后，手动取样/读取，不开启后台轮询。
window.__performanceBaseline.sampleMemory();
const current = window.__performanceBaseline.snapshot();
const completedJson = JSON.stringify(window.__performanceBaseline.stop(), null, 2);
```

记录器默认关闭，不自动持久化、不发送网络请求、不启动内存轮询。每会话最多 64 个指标，每指标最多保留最近 2048 个样本；`count/sum/mean/min/max` 汇总已接纳的全程样本，分位数只描述最近样本窗口，需在结果中注明该区别。`recordedAt` 为会话开始的 UTC 时间；每指标 `overwrittenSamples` 为超过 2048 后被覆盖的样本数，会话 `metricLimitRejectedSamples` 为超过 64 个指标限额后被拒绝的样本数。无样本时不填虚假的数值。示例 JSON 只存在于内存，需要测量人员自行保存，不会自动写入文件。

当前埋点提供的是以下边界，不能扩张解释：seek 发出到 `seeked` 的浏览器定位完成延迟（不是对应帧已呈现，也不单独证明松手精确定位）；`requestVideoFrameCallback` 的 `processingDuration` 是浏览器提供的解码处理值；`getVideoPlaybackQuality` 提供帧计数；visual tick 只记录 CPU 回调/样式提交耗时，**不是 GPU 合成耗时**；波形缓存按实际可获取的计数记录；导出记录成功、失败及 `AbortError`，`AbortError` 统计不代表已有原生取消接口。

| 已接入指标名 | 具体口径 |
|---|---|
| `interaction.seekRequests/seekSuperseded` | 用户 seek effect 应用请求数/被新请求替换的未完成测量数；计数使用 `sum` |
| `interaction.seekToSeekedMs` | 最新请求应用至同素材且源位置在目标 ±50ms 内的 `seeked`；没有实际 seek 的 ≤10ms 请求不产生耗时样本；不含 effect 之前的输入/React 调度时间 |
| `preview.videoDecodeMs` | 主屏 video 的 `processingDuration × 1000`，不包含摄像头解码；API 或字段缺失时无样本 |
| `preview.videoDroppedFrames/videoTotalFrames` | 主屏 video 质量计数器增量；计数使用 `sum`，不是样本 `count`；采样覆盖区间的丢帧比为 dropped.sum/total.sum，分母为零时标未知 |
| `preview.visualSubmitCpuMs` | 现有视觉 rAF tick 的同步工作，包括时钟订阅者提交；不同操作场景须分会话测量，暂停 tick 不能混入播放验收 |
| `audioPeaks.cacheHit/cacheMiss/inFlightReuse` | 波形缓存查找命中/未中及进行中任务复用次数；计数使用 `sum`，并非用户操作次数 |
| `audioPeaks.cacheEntries/inFlight` | 查找和状态变化时的缓存条目/进行中任务数量，`max` 为采样峰值；未接入所有媒体缓存的字节和驱逐统计 |
| `nativeExport.successMs/failureMs/cancelledMs` | 原生导出函数调用至 Promise 完成/拒绝；取消只分类 `AbortError`，不包括保存对话框取消或调用前准备耗时 |
| `memory.renderer-js-heap-used.bytes/renderer-js-heap-total.bytes` | 手动 `sampleMemory()` 时的 Chromium JS heap，不能代表进程 RSS、原生或 GPU 内存 |

视频观察器在启停、切源、隐藏窗口时取消/重置采样，重新可见后建立新计数基线。遮挡与前台状态仍需人工记录。目标帧呈现延迟、GPU 完成、摄像头解码、全进程内存和完整资源释放没有自动埋点，保留专项待测；不以本阶段的局部数据替代这些验收。

`sampleMemory()` 只手动采样浏览器可获得的 JS heap，不能代替进程 RSS、原生缓冲或 GPU 内存；不可获得时保持未知。第一阶段没有为不可观察的 GPU 完成时间和整个 Chromium 解码管线编造计时。表中尚未具备真实采样边界的项目继续待测，后续阶段接入原生统计或专项测量。

## 打包测量元数据模板

每次测量生成一份会话记录，前后均使用打包应用。开发模式只用于逻辑检查，不能写入正式性能结果。

| 字段 | 必须记录的值 | 本次 |
|---|---|---|
| 会话身份 | session ID、客户端本地/UTC 开始时间、测量人员、基线/改造版本 | 待测 |
| 应用 | 应用版本、Git commit、dirty 状态、arm64 打包产物 SHA-256、Electron/Chromium、Rust/Swift 原生组件版本、启用开关 | 待测 |
| 设备与系统 | Mac 型号、芯片 M1/M2 具体型号、GPU 核心数、16GB RAM、macOS 完整版本/构建号、磁盘剩余空间 | 待测 |
| 电源与环境 | 接电/电池、电量、低电量模式、温度/节流状态（可获取时）、后台负载、屏幕刷新率、外接屏 | 待测 |
| 素材与项目 | 工程 ID/文档版本与 SHA-256、各媒体 SHA-256/大小/实际分辨率/帧率/编码/码率/色彩/音频规格、摄像头偏移、区域数量 | 待测 |
| 预览 | 模式、实际 renderer/native 路径、窗口/预览区域 CSS px、DPR、渲染像素尺寸、前台/遮挡状态、播放窗口 | 待测 |
| 场景 | 操作序列版本、冷/热缓存、轮次、每轮样本数、资源采样间隔、丢弃/不可获得样本 | 待测 |
| 导出 | 格式、编码器、是否硬件编码、分辨率、fps、质量/压缩、音频与 GIF 设置、输出时长、文件大小 | 待测 |
| 结果 | 原始有界样本或快照、聚合表、错误/取消事件、与同设备基线的差异 | 待测 |

## 阶段执行记录

| 项目 | 状态 |
|---|---|
| 完成内容 | 功能保留清单、三坐标契约、现有优化静态核查、基准工程规格、指标与元数据模板；默认关闭且有界的性能记录器与埋点 |
| 涉及模块 | 清单代码依据见上表；代码变更为 `perf/performanceBaseline.ts`、`perf/previewBaseline.ts`、`VirtualPreview.tsx`、`useAudioPeaks.ts`、`ExportDialog.tsx` 及相关测试 |
| 已运行检查 | 应用/测试双 TypeScript 检查、8 个变更 TypeScript 文件 Biome 检查、8 个相关测试文件共 77 测试通过、`git diff --check`；没有运行性能实测、桌面操作或视觉对比 |
| 实际指标 | 全部待测；无性能提升结论 |
| 未完成验收 | 制作并冻结基准素材/工程；打包应用的实测；真实录制和兼容性专项验收 |
| 下一步 | 可依计划开展第二阶段实现；第一阶段运行性能验收仍待用户主动要求，不以文档完成代替实测 |
