# 课表导入策略

导入流程遵循“平台访问、纯解析、统一模型、显式保存”四层边界。

## 数据流

```text
用户选择来源
→ 平台适配层读取文件或访问目标站点
→ core 导入器解析为 ScheduleData
→ UI 展示预览、主题与学期设置
→ ScheduleRepository 写入 PersistentStore
```

页面组件不直接解析大型文件、管理 Cookie 或操作 SQLite。

## 支持来源

### WakeUp 文件

`importWakeup.ts` 解析 WakeUp 多段 JSON 文本，保留兼容 raw 数据并转换为统一的 Course、Lesson 和时间表结构。`wakeup` raw 包含统一模型未覆盖的额外元数据，当前 WakeUp 导出优先使用它以提高保真度；非 WakeUp 来源可从统一模型合成基础 WakeUp 内容，但不能还原没有保留的源配置。

### 教务 HTML

`importScutHtml.ts` 从完整课表周视图读取课程、单双周、多周段、教师、教室、学分和教学班详情。原生教务访问由 `scutJwAccess.ts` 与平台浏览器能力负责；解析器只接收 HTML 字符串。

`scutHtml` raw 保存源 HTML 快照；当前代码没有从已持久化 raw HTML 重新解析课表的入口。

自动教务导入目前是 Android 独占能力。校园网入口使用 HTTP，WebVPN 入口使用 HTTPS；对已知校园网入口的兼容不代表其他网络目标可以任意使用明文 HTTP。iOS 和 HarmonyOS 在具备相应的平台会话能力前不宣称支持同等自动导入。

公开回归测试只使用 `tests/fixtures/public/scutSchedule.synthetic.html`。不得从真实教务页面复制数据到仓库。

### PDF

`importScutPdf.ts` 使用 PDF.js 提取文本并区分单页 v1 与连续打印 v2 版式。Android 包内置 PDF.js 的 CMap 和标准字体资源，供离线识别使用。`mapScutSchedulePdf.ts` 把完整合约映射为来源为 `scutPdf` 的 `ScheduleData`；课程字段缺失、周次/节次无效或同名课程学分冲突时整体拒绝，不生成部分课表。支持的横向 A4 文本版式与拒绝边界见 [SCUT_PDF_LAYOUT.md](SCUT_PDF_LAYOUT.md)。

公开 PDF fixture 由 `npm run build:scut-pdf-fixtures` 使用 Node 内置能力生成，只包含 `TEST-*` 数据。不得提交真实学生 PDF、视觉遮盖后的 PDF 或其提取 JSON。

PDF 映射结果的 raw 数据只保留文件名、大小、页数和提取/解析版本等诊断元数据，不保存原始 PDF 或完整页面文本。非 WakeUp 来源继续通过统一模型生成 WakeUp 兼容导出。

PDF 导入页先生成仅驻留内存的待确认课表，展示课程数、上课安排数、课程名称、周次/节次、教师、教室和可行动警告；用户确认课表名称、学期开始日期、主题与时间表预设后，才通过统一仓储保存并设为活动课表。重新选择的文件若解析失败，必须清除上一份待确认状态，避免误保存旧结果。

完整抽取 JSON 只在开发构建中作为本地诊断工具提供，并明确提示其中可能包含完整课表数据；生产构建不得暴露该入口。

### QMS

`importQms.ts` 校验 v1/v2 后恢复统一模型。QMS v2 与压缩 QMS 从统一的 table、timeSlots、courses 和 lessons 字段恢复课表，不依赖 raw；格式见 [QMS_FORMAT.md](QMS_FORMAT.md)。

### 课表交集

交集结果由 `intersection.ts` 从已保存课表计算，不经过外部网络。其 `source` 为 `intersection`，空闲段使用专用课程类型生成。

## Cookie 与网络边界

- 只有用户主动发起教务导入时才访问所选目标。
- Cookie 只用于该目标会话，不写入日志、fixture、错误消息或持久化导出。
- Web 平台不伪装支持受原生会话能力限制的教务抓取。
- 目标站点响应在进入 core 前视为不可信输入，必须校验并限制错误展示内容。

## 保存策略

解析成功不等于自动覆盖现有课表。UI 应允许用户确认名称、学期开始日期、主题和时间表预设，再通过仓储层保存并决定是否设为活动课表。
