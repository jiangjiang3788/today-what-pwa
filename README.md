# 今天干点啥 · PWA

这是由原来的单文件 HTML 版本拆分出的静态 PWA 工程。**不需要 Node、Vite 或打包步骤**，很适合直接放到 GitHub，再由 Cloudflare Pages 自动部署。

## 目录

```text
today-what-pwa/
├─ index.html
├─ css/
│  └─ app.css
├─ js/
│  └─ app.js
├─ icons/
│  ├─ icon-192.png
│  ├─ icon-512.png
│  ├─ maskable-512.png
│  └─ apple-touch-icon.png
├─ manifest.webmanifest
├─ sw.js
├─ _headers
└─ README.md
```

## 本地预览

Service Worker 不能直接在 `file://` 下正常工作。请在项目目录启动一个本地 HTTP 服务。

如果电脑有 Python：

```bash
python3 -m http.server 8080
```

Windows 也可能是：

```powershell
python -m http.server 8080
```

然后浏览器打开：

```text
http://localhost:8080
```

## 上传到 GitHub

在项目目录执行：

```bash
git init
git add .
git commit -m "Initial PWA version"
git branch -M main
git remote add origin https://github.com/你的用户名/你的仓库名.git
git push -u origin main
```

## Cloudflare Pages 部署

1. 进入 Cloudflare Dashboard。
2. 打开 **Workers & Pages**。
3. 创建 Pages 项目并连接 GitHub 仓库。
4. 这个项目没有真正的构建步骤：
   - Framework preset：`None`
   - Build command：`exit 0`（纯静态项目，无需真正构建）
   - Build output directory：`.`
5. 部署。

Cloudflare Pages 会提供 HTTPS，因此 PWA 的 Service Worker 可以正常工作。以后每次 `git push`，Cloudflare 都会自动重新部署。

## PWA 安装

- Android / Chrome：打开部署后的 HTTPS 网站，浏览器会提供“安装应用”或“添加到主屏幕”。
- iPhone / iPad：Safari 打开网站 → 分享 → “添加到主屏幕”。
- 桌面 Chrome / Edge：地址栏通常会出现安装入口。

## 数据说明

当前版本继续使用浏览器 `localStorage` 保存任务、历史记录和计时数据。因此：

- 同一台设备、同一浏览器里会保留数据。
- 换浏览器或换设备不会自动同步。
- 清除浏览器站点数据会清掉本地数据。
- App 自带 JSON 导入/导出，可用于手动备份和迁移。

PWA 主要解决“像 App 一样安装、独立窗口运行、离线打开”等问题；它本身不会把本地数据自动同步到云端。

## 更新 PWA 缓存

修改 `sw.js` 或静态资源后，如果想强制旧缓存失效，把 `CACHE_NAME` 从例如：

```js
const CACHE_NAME = 'today-what-v1';
```

改成：

```js
const CACHE_NAME = 'today-what-v2';
```

然后提交并推送。
