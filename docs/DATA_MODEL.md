# 课表数据与持久化模型

本文描述当前代码中的权威课表模型。类型定义以 `src/core/schedule/types.ts` 和 `src/core/storage/contracts.ts` 为准。

## ScheduleData

`ScheduleData` 是导入器、课表交集和持久化层之间的平台无关数据结构：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `version` | `1` | 数据结构版本 |
| `source` | `wakeup \| scutHtml \| scutPdf \| intersection` | 数据来源 |
| `importedAt` | `number` | 导入时间戳，单位为毫秒 |
| `table` | object | 学期、校区、周数、节数和显示配置 |
| `timeSlots` | `WakeupTimeSlot[]` | 节次与起止时间映射 |
| `courses` | `ScheduleCourse[]` | 去重后的课程定义 |
| `lessons` | `ScheduleLesson[]` | 具体上课实例 |
| `raw` | union | 导入源的兼容或诊断信息；QMS v2 不依赖它恢复业务字段 |

`table` 包含 `id`、`name`、`campus`、`school`、`maxWeek`、`nodes`、`startDate`、`showSat`、`showSun` 和 `timeTable`。

`raw.kind = 'wakeup'` 保存导入源数据，包括统一模型未覆盖的额外元数据；当前 WakeUp 导出优先使用它以提高 round-trip 保真度。非 WakeUp 来源可从统一模型生成基础 WakeUp 内容，但不能还原没有保留的源配置。

`raw.kind = 'scutHtml'` 当前只保存源 HTML 快照，代码中没有从持久化快照重新解析课表的入口。QMS v2、压缩 QMS、课表展示和课表交集均从规范化字段工作，不依赖 raw；raw 不是 QMS v2 round-trip 的必要数据。

## Course 与 Lesson

`ScheduleCourse` 包含 `id`、`tableId`、`name`、`color`、`credit` 和 `note`。

`ScheduleLesson` 包含：

- 稳定实例标识 `instanceId`；
- `courseId`、`tableId`；
- `day`、`startNode`、`endNode`；
- `startWeek`、`endWeek`、`weekStep`，其中 `weekStep = 2` 表示单双周；
- `ownTime`、`startTime`、`endTime`；
- `room`、`teacher` 和可选 `detailText`；
- 兼容字段 `type`、`level`。

同一课程可以有多个 Lesson；多周段会拆成多个 Lesson，多教师文本保留为导入源提供的合并字符串。

`scutPdf` 的 `raw` 只保存文件名、字节数、页数、PDF.js 版本、提取时间和布局/解析器版本。原始 PDF 字节和完整提取文本不得进入 `ScheduleData` 或课表库。

## SavedSchedule 与 ScheduleLibrary

`SavedSchedule` 在 `ScheduleData` 外增加用户管理字段：`id`、`name`、`source`、`themeId`、`timeSlotPresetId`、`semesterStartDate` 和 `createdAt`。

`semesterStartDate` 是每份课表第一教学周的周一。设置和 PDF 确认页只允许选择周一；新导入课表的非周一起始日期按同一自然周的周一对齐。已有课表不自动迁移，手动修改时先展示待确认的周一，保存后同步更新 `localStorage.semesterStartDate` 作为备用记录。原始 `ScheduleData.table.startDate` 不随手动设置改变。

课表库结构为：

```text
ScheduleLibrary
├── version: 1
├── activeScheduleId
└── schedules: SavedSchedule[]
```

`timeSlotPresetId` 当前允许 `builtIn`、`universityTown`、`wushan`、`international` 和 `union`。缺失或未知值会降级为 `builtIn`。

## PersistentStore

领域层通过 `PersistentStore` 契约访问持久化数据：

- `get`、`set`、`remove`；
- 串行化的原子 `update`；
- 每个 `PersistentKey` 显式声明 namespace、name、codec 和 schemaVersion。

Web、Android 和 iOS 默认使用 `SqlitePersistentStore`。Web 通过 `jeep-sqlite` 保存 SQLite 数据；原生平台通过 Capacitor SQLite。OpenHarmony 当前使用 `LocalStoragePersistentStore` 适配同一契约。SQLite 表为 `persistent_records` 与 `storage_migrations`，而不是把整个课表对象直接写入组件状态或页面代码。

存储初始化失败时，应用进入可见的只读/错误状态，不应静默丢弃数据或假装写入成功。

## 隐私约束

课表数据可能包含个人日程、教师和教室信息。公开 fixture 必须使用 `TEST-*` 合成标识；导出时可选择移除课程名、教师、教室和绑定时间表。进一步的数据处理说明见 [../PRIVACY.md](../PRIVACY.md)。
