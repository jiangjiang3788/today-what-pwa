# V5.1.0 测试记录

此次改变界面层、条件范围和离线壳更新机制；不改变个人数据库格式、存储键和已有数据。

## 已验证
- Node 语法检查 app.js、v5.js、sw.js。
- Chromium 390×844 移动尺寸，以 HTML/CSS/JS 注入和内存 localStorage 替身运行实际 V5 数据副本。验证首页隐藏提醒与换页文字、任务问号、双击首页及任务库标题打开编辑、取消返回原页面、精力直选、日常191条/探索256条切换、任务库展开注释、设置直选与媒体地址保存、内容导入预览与推荐范围选择、忽略外部 AI 的个人偏好、写入本地存储替身；无 JS pageerror。截图人工检查。
- Node 模拟 Service Worker、Cache Storage 与网络：首次安装、离线导航及 JS/CSS 读取无网络请求、离线更新失败保留旧壳、单文件下载失败保留旧壳、成功更新切换缓存、同版本无重复下载、后续 worker 安装复用有效缓存。此为逻辑验证，不是真实 Service Worker 注册或手机离线测试。

## 尚未验证
Chromium 管理策略拒绝 localhost 导航（ERR_BLOCKED_BY_ADMINISTRATOR），无法执行真实 HTTP/HTTPS Service Worker 注册、缓存配额、断网重新启动、浏览器更新行为、跨进程持久化测试。iOS/Android 真实手势与 PWA 安装、外部 App 唤起也仍待真机验证。尚未部署实际网址。旧版个人数据需按正常备份流程保护；同站点、同浏览器升级无需重新导入。
