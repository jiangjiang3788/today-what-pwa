# V5.9.5 验收报告

## 范围
5.9.4 增量：SQLite Durable Object 强一致同步、前台自动检查/上传、三方合并、冲突保护、体验记录。原 Service Worker 文件保持字节一致，原 449 条公开示例数据保持字节一致。首页、任务库导航及布局不重构。

## 本地验证（194 项断言）
- 同步 API：30（Node，模拟 Durable Object 事务存储）：鉴权、版本 CAS、并发写入、历史保留、失败回滚。
- 手动备份 API：21（Node，模拟 KV）：鉴权、历史、错误保护。
- 两设备交互：24（Chromium 实际 DOM，两个独立页面，HTTP bridge 到 Node 服务，localStorage/IndexedDB 模拟）：首次上传/下载、离线不同任务合并、删除与修改冲突、首次不同数据保护、无变化不写、同任务冲突与两份云端备份、搜索离开/返回模拟、体验记录同步、暂停记录、模拟重开。
- 缓存与重定向：39（真实 HTTP 308/gzip/Fetch Response，模拟 CacheStorage 与 FetchEvent）：旧版故障复现、5.9.1/5.9.4 升级、离线恢复、API 不被拦截。
- 初始数据与旧库：23（Chromium DOM，模拟 localStorage）：新库、旧库、空库、损坏库、隐私、版本哈希。
- 原功能回归：57（Chromium DOM）：首页、列表、滑动、完成、编辑、管理、设置、不同视口。

对应 QA_V5.9.5_*.log；测试脚本位于 tests/。真实浏览器访问本地 HTTP 被运行环境阻止（ERR_BLOCKED_BY_ADMINISTRATOR），所以没有把模拟存储/Service Worker 测试描述为真实浏览器持久化验收。

## 尚未验收与限制
- 真实 Cloudflare Workers / Durable Objects / KV 的部署、密钥绑定、事务、真实多设备跨网络同步。
- 真机 Android AG、iOS PWA 的 visibilitychange/pagehide 行为、外部 App 跳转与返回。离开时间仅为观察到的离开时长；强杀或系统不发事件会缺失。
- 浏览器真实 IndexedDB 容量与持久性、长时间大量日志、真实离线重启。同步上限 4 MiB；后续应按日志增量迁移，当前不自动删除记录。
- 首次已有两份不同个人数据时需人工选主库；两份备份保留。冲突以记录为单位而非字段，保守处理，不用时间戳自动覆盖。
- 不保证应用关闭时后台同步；下次前台继续。部署后按 README_FIRST.md 真机验收，不宣称线上已完成。
