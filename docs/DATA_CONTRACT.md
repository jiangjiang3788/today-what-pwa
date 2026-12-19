# V5 数据契约

## A. 外部 AI 新内容（推荐日常复制粘贴）

```json
{"format":"today-what-content-v1","tasks":[{"title":"用现有食材做一份简单小吃"}],"items":[{"name":"一本感兴趣的书"}]}
```

- `format` 建议填写；省略也支持，只要存在 `tasks` 或 `items` 数组。两个数组可以仅有一个。每条 task 必填非空 `title`；每个 item 必填非空 `name`。其他字段都可不写。
- task 白名单：`title`（行动）、`content`（原文支持的执行说明）、`category`（主题名称）、`kind`（行动方式）、`sourceUrl`（真实 http/https 来源）、`minutes`（原文明示数字，1–1440）、`note`（必要提醒）、`search`（可选对象，含 `topic`、`intent`）。空/无效 title 跳过并预览提示。
- item 白名单：`name`、`category`、`type`（book/hobby/method/work/topic/other）、`note`、`url`（真实 http/https 来源）。空/无效 name 跳过并提示。
- 行动方式统一为：休息、日常实践、运动、陪伴、欣赏、阅读、搜索、体验、制作、学习、思考、记录、整理、其他。未知/非枚举值归为其他；内容方向允许新名称。
- **不得替用户填** 精力、地点、人物、屏幕、偏好、体验、评分、完成、删除、时间戳、ID。软件对这些字段不采信；新任务默认待探索、可重复、精力/时长未设置、未完成。若手动选择有限任务组，则新任务为一次性。新对象默认进入个人收藏但偏好为待探索，体验为未知。明确的个人选择可后补。空分类不自动创建；已存在分类按名称匹配，同分类下完全同名任务/对象跳过，避免重复与覆盖。
- 解析 JSON 代码块或 JSON 文件，预览可取消选择具体内容、调整本批任务推荐范围、分配任务组。导入后可通过编辑任务/对象补充全部字段。不依赖任何模型。

## B. 按 ID 更新现有内容（可信 AI/人工维护）

```json
{"format":"today-what-task-patch-v1","updates":[{"id":"真实已有任务ID","title":"调整后的行动标题","search":{"topic":"历史","intent":"书籍推荐"}}]}
```

- `id` 必须来自实际导出的数据库；仅允许 `title`、`content`、`note`、`question`、`category`（名称）、`kind`、`sourceUrl`、`search`（topic/intent 或 null 移除搜索）。未提供字段不动；空 title 不接受。未知/重复 ID 或无可更新字段的项目跳过并提示。
- 不允许改变个人偏好、完成/删除状态、反馈、记录、计时、参与者、资源等。保留选择对象 action。只在确认预览后提交；不是普通帖子 AI 的格式。

## C. 完整数据库（备份、迁移、恢复）

`format: today-what-db-v5`, `version: 5`, `data` 对象，包含 groups、tasks、records、taskSignals、contextPresets、contextUsage、deletionLog、dailyMinutes、categories、items、itemExperiences、settings、energy、filters、lastTaskId、activeTimer、seenByContext。完整备份验证 ID 唯一，合并仅加新 ID（保留本地同 ID）；恢复显式确认并替换当前数据，停止导入的活动计时，建议先导出当前备份。

核心字段：
- tasks: id/title/content/note/question/sourceUrl；mode=once|repeat；groupId；energy、minutes、duration、screen、place、people；kind=行动方式、categoryId=内容方向、values=[滋养/发展]、tags；preference=daily|explore|hidden；actions=[]；resources=[]；image；weight；completedAt/deletedAt/createdAt/updatedAt；originalTitle/legacyKind。原来的七个生活价值方向保留在 tags。
- categories: id/name/preference；删分类时内容转为未分类；可手动把分类的偏好批量应用至任务。
- items: id/categoryId/name/type/note/url/preference/collected/experienced/source/createdAt/updatedAt。experienced 为 true/false/null，表示曾经接触或体验、未体验、未知；不要推断读完书或喜欢它。itemExperiences 是后续具体体验历史（itemId、itemName、taskId 可选、note、at）。
- actions: `{ "type":"search", "topic":"陶艺", "intent":"入门教程" }`；`{"type":"select","objectType":"hobby","experiencedOnly":true,"categoryId":null}`。select 支持 any/book/hobby/method/work/topic/other，已有对象不足时可手填或补记历史。未体验的通用候选可用于第一次体验；确认完成才形成体验与收藏。可选动作未配置时任务正常独立显示。
- records: 实际完成记录，note（兼容原 reflection）、taskId、groupId、itemId、snapshot、at；每次独立保存。taskSignals: opinion、not_done、skip、browse_back、delete、purge，note、reason（系统原因）、deleteReason（用户删除原因）、snapshot、at；普通划过无偏好推断。删除日志也保留 deleteReason。
- resources: {id,type,value,title,poster?}，type=image/video/link/text；图片与视频允许 HTTP(S) 或相对路径，视频封面可选，基础地址在 settings.mediaBaseUrl；视频点击播放而非强制自动播放。主图支持图片链接、相对路径、本地压缩上传。外链不进入离线缓存。

## 搜索适配

关键词 = 非空的主题 + 意图，可直接改词。电脑使用 HTTPS 网页；移动 auto 尝试已配置 app scheme，小红书官方协议，抖音仅 Android 尝试（社区验证），B站和知乎为社区方案；浏览器用用户设置的百度/必应/Google。无法确认 App 是否安装，也不能可靠判断是否进入目标搜索页；失败时显示网页链接和复制词，不自动反复重试。不公开个人数据库。

参考：小红书 DeepLink `https://pages.xiaohongshu.com/activity/deeplink`；Android 社区 `https://github.com/gotocape/no-feed-dis`；跨平台社区 `https://github.com/axs66/URL-Scheme`。这些协议仅为尽力适配，未在真实设备验收。
