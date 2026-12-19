# V5.9.6 验证记录

本地测试，非线上部署。测试数据库为发布包示例数据和人工构造的 QA 任务，不包含用户线上数据。

| 测试 | 通过断言数 |
|---|---:|
| qa_v596_ui.py：双设备 UI、自动上传/接收、手动反馈、备份隔离、AI 导入、设备状态、离线、首次合并、布局 | 28 |
| qa_v596_sync_browser.py：三方合并、冲突保护、重开、体验日志 | 24 |
| qa_sync_api.mjs：鉴权、CAS、历史、异常保护 | 30 |
| qa_v596_device_api.mjs：设备确认、来源、任务变化统计 | 12 |
| qa_cloud_api.mjs：历史备份 API | 21 |
| qa_v596_redirect.cjs：HTTP 重定向、5.9.5 → 5.9.6 缓存升级、离线、修复、API 不缓存 | 30 |
| qa_v596_regression.py：任务库、首页、设置、手势及尺寸回归 | 57 |
| qa_v596_seed.py：首次启动、种子、旧数据保护、发布哈希 | 23 |

合计 225 条通过断言（包含重叠回归场景，并非 225 个独立端到端用例）。浏览器 UI 使用 Chromium 两个隔离上下文，通过桥接请求真实 Node 模拟 Worker，localStorage/IndexedDB 以模拟存储实现；直接浏览器访问本地 HTTP 被运行环境策略阻止（ERR_BLOCKED_BY_ADMINISTRATOR）。Service Worker 测试使用真实 HTTP Fetch 和模拟 CacheStorage/FetchEvent，未在真实手机浏览器注册。实际 Cloudflare、Windows 更新脚本、真实 Android/iOS 和用户线上数据尚未验证。

关键验证：449 条初始任务，历史备份仍为 449 条时，新增任务自动上传到 450，另一设备立即同步收到；反向新增在前台轮询中自动接收；AI JSON 导入自动同步；离线新增恢复网络后接收；同一任务冲突保留两份原始数据；首次连接两边独有任务均保留；同步时备份操作忙会排队；手动无变化明确反馈；已连接首页 320×568、390×844、844×390 不遮挡导航。

缓存验证曾遇到 Node Response.clone 的已消费流问题；将网络响应及已验证 HTML 改为一次读取字节、构建独立响应，模拟 CacheStorage 按字节保存非重定向响应，最终连续两次通过完整 30 条断言。保持原缓存指针、版本校验及 API 排除策略。真实浏览器更新仍需确认。

V5.9.5 的 wrangler.jsonc、Worker 名称、KV/DO 绑定、迁移标签、DB_KEY、CLOUD_KEY、同步基线 IndexedDB 名称保持兼容。无新增服务资源。新设备信息仅通过认证同步 API 传输。
