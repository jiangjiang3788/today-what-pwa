# V5.6 跨端兼容与导入修复验收

## 范围与根因

- V5.5 的手动更新设计会让电脑、手机、主屏幕独立 PWA 各自保留不同缓存版本。原来 HTML、CSS、JS 分开获取，存在版本错配窗口；未获得线上地址或手机的实际版本、系统版本、错误信息，不能认定这是用户现场问题的唯一原因。
- CSS 多轮覆盖留下了浏览器默认控件、动态视口、安全区、字号自适应、字段名称与取值层级不一致的问题。修复相关共用规则、移除依赖 `:has` 的条件行与标题平衡换行；不声称已完全清理历史 CSS。
- 导入原依赖隐藏的文件 input、程序触发 click、File.text() 和 MIME/扩展名过滤；文件读取错误提示不持久，存储失败仍可能提示成功。改为可直接点击的原生文件控件、UTF-8 FileReader、文件与粘贴两路、持久错误、可重试、保存成功才提交新数据库。
- 原数据库不可解析时不再默默覆盖。仅经明确的完整备份恢复确认后可替换无法读取的原数据，建议先导出原始本地数据。

## 发布方式

- 数据版本仍为 5，localStorage 主键 `today_what_db_v5` 不变；应用版本 5.6.0。无内置云同步，不上传用户数据库。
- `index.html` 是自包含的发布文件，内含同批次 CSS 与 JS，避免拆分资源混版。源码依然位于 `src/index.template.html`、`css/app.css`、`js/v5.js`、`js/app.js`。修改源码后运行 `python build_release.py` 重新生成 index.html 与 release.json；已经生成的 ZIP 可直接部署，不需要安装或编译。
- 新 Service Worker 兼容旧缓存的指针/文件路径。验证 release.json 中 indexSha256，再提交新缓存指针；失败保留旧缓存。普通启动保持离线优先，用户主动检查更新才下载新版。`?repair=1` 是新 worker 支持的明确在线重新暂存入口，不清除本地数据；尚未激活新 worker 时可能不起作用。
- Cloudflare Pages 的 _headers 对 index、源码、SW、release 文件指定重新验证或不缓存。应用与版本页可查看实际运行版本和本地缓存版本。

## 产品调整

- 探索外部搜索为单一输入框 + 抖音、小红书、知乎、B站、浏览器。点击平台直接使用当前关键词，回车走用户选择的浏览器搜索引擎；极窄屏幕允许平台按钮在下一行。不改变内部搜索、类别、三种内容视图。保留原有优先 App/网页设置以及网页备用链接。第三方 App deep link 并未经过真机实测。
- 统一字段标签的字号、色彩、字重，避免标签比取值更弱。单选仍有选择标记；不以加粗所有取值建立层级。不同系统字体、原生文件选择器与系统安全区仍允许合理差异。

## 实际测试

| 测试 | 结果 |
| --- | --- |
| Chromium 小数据原功能回归 | 53 条断言通过 |
| Chromium 447 条有效任务、28 分类、80 对象大数据回归 | 51 条断言通过 |
| Chromium iPhone 13 UA、触摸和尺寸模拟，原生文件控件的自动化文件注入 | 42 条断言通过 |
| Node 模拟 CacheStorage、Service Worker 事件、Fetch 和 hash 校验 | 12 条断言通过 |
| JS 语法、发布文件 hash、ZIP 完整性 | 通过 |

以上 158 条为断言总数（包含重复的布局及回归检查），不是独立功能数。详见 `QA_V5.6_*.log`、`tests/qa_v56_*.py`、`tests/qa_v56_worker.cjs`。

具体覆盖：5个平台网页 URL 与 UTF-8 编码（拦截打开动作，不联网验证第三方页面）；外部关键词不影响本地筛选；320/375/390/430/900 宽度控件边界与筛选确认按钮位置；449 条合成任务（447 条有效、2 条删除）JSON 文件（约 209 KB、UTF-8 BOM）恢复；格式无效提示、相同文件名重试、粘贴 JSON 代码块、恢复确认取消；模拟 QuotaExceededError 保留持久化旧数据、失败后重试；旧缓存保留、发布 hash 不匹配拒绝切换、成功切换、模拟离线冷启动与失败修复回退。

## 未验收与现场排查

- 当前环境无 WebKit 可执行文件，安装 WebKit 因下载域名 DNS 不可用而失败。浏览器访问本地 HTTP 站点返回 ERR_BLOCKED_BY_ADMINISTRATOR，因此没有真实 HTTPS 或 Service Worker 浏览器端冷启动测试。上面 worker 测试是模拟，不等于 iPhone Safari 或 Cloudflare 实际验证。
- 没有用户的线上 URL、真实 iOS 版本、手机截图/报错或真实备份文件。本轮不声称已复现现场原因或已解决所有 Safari 差异。
- 先在原生产 URL 的电脑端与 iPhone Safari/主屏幕 PWA 中分别检查更新，核对“我的 → 应用与版本”显示运行版本及缓存版本 5.6.0。不要先清除网站数据或删除主屏幕应用。
- 电脑导出 JSON，手机存到“文件 → 我的 iPhone”本地文件夹，再从实际要使用的网页或独立 PWA 中导入。如果是已有数据库，先导出手机自身备份并按需求合并；空数据库可选择恢复完整备份。系统文件选择器可能受 iCloud 或第三方文件供应商影响，本机文件或粘贴 JSON 可作为替代。验证预览数量、保存后重新启动及断网冷启动。
- iOS 独立主屏幕 Web App 可与普通 Safari 使用独立的存储，两个设备不自动同步。正式验收仍需分别测试。

参考：MDN text-size-adjust https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/text-size-adjust ; Cloudflare Pages headers https://developers.cloudflare.com/pages/configuration/headers/ ; Apple WWDC23 Web Apps https://developer.apple.com/videos/play/wwdc2023/10120/ ; WebKit 文件选择器问题 306211 https://bugs.webkit.org/show_bug.cgi?id=306211 （只是已报道案例，不代表用户命中同一问题）。
