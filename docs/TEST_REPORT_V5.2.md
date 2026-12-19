# V5.2.0 体验重构测试记录

## 实际测试

- Node `--check`：app.js、v5.js、sw.js 均通过；HTML ID 无重复。
- Chromium 390×844 移动视口，使用实际工程 HTML/CSS/JS 和内存 localStorage 替身，使用独立的 6 条合成任务、2 个任务组、2 个分类、1 个收藏对象。验证首页不呈现旧提醒，独立搜索和选择对象入口，选择后搜索词按对象更新，场景范围及匹配数量，任务库关键词搜索/关闭、分组过滤、重置、标签复选、双击标题编辑、取消、只填标题新增、开始/停止计时、完成记录、对象体验弹窗、对象双击编辑。旧提醒保持，新增记录和任务正常写入存储替身；无 JS pageerror。人工检查首页、任务库、筛选、编辑、探索、设置页面的移动截图。
- 原有 V5 数据结构、存储键 `today_what_db_v5`、Service Worker 缓存切换机制未更改；发布标签更新为 5.2.0，manifest id、scope 和启动路径不变。

## 限制

- 本次 ZIP 仅包含应用工程，并没有用户实际数据库；没有对个人 449 条真实任务进行回归。示例截图为合成数据，不代表真实用户内容。
- 浏览器管理策略禁止 file:// 与本地站点导航，采用实际代码注入进行界面和交互验证；尚未进行真实 HTTPS 部署、PWA 安装、离线冷启动、真实缓存升级、iOS/Android 双击手势、外部 App 唤起和跨进程存储持久性验收。不能将模拟测试当作真机通过。
- 任务组、精力等仍沿用既有单选匹配；标签支持任一项多选，编辑中的地点、屏幕、人物继续支持多值。没有改变数据模型或删除已有字段。任务库时长按区间匹配；首页场景的累计时长上限保持原有含义。

## 设计参考

- Todoist Quick Add: https://www.todoist.com/help/todoist/features/use-task-quick-add-in-todoist-va4Lhpzz
- Things 标签: https://culturedcode.com/things/support/articles/2803581/
- Apple 提醒事项标签: https://support.apple.com/guide/iphone/tag-items-iph474a6685c/27/ios/27
