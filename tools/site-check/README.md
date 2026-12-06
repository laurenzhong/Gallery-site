# 线上加载与显示测试

使用同一套步骤和报告格式。iPhone 客户端直接用 WKWebView 打开 `https://www.queenstown.top`。Windows 端直接用 Edge 打开同一网站。每轮开启一个临时浏览会话，各页面之间可以复用本轮缓存。同一轮首页按页面顺序真实滚动，预加载会体现在后续区块的结果里。

## 启动电脑接收端

用 Node.js 20 或更新版本运行以下命令。结果目录应选在仓库之外。报告页只在这台电脑查看，配对码每次启动时重新生成。

```powershell
node tools/site-check/receiver.mjs D:/Gallery/.qa/iphone-site-check/results
```

打开 [电脑报告页](http://127.0.0.1:58137/)。从页面读取电脑的 Wi-Fi 地址和八位配对码。iPhone 与电脑连同一个 Wi-Fi，打开「Gallery 测速」，填写地址和配对码、允许本地网络访问，点「开始测试」。保留应用在前台。回传失败时，应用保存报告，在重新激活时尝试发送，也可按「发送上次报告」。

到 GitHub Actions 的 **Build Gallery iPhone site check** 下载 IPA。iOS 18 或更新版本可使用现有 [IPA 签名流程](../../ios/README.md)安装。签名安装后才可进行实机测量。

## 电脑端

让接收端保持运行，在报告页点「开始电脑测速」。需要 Edge 和 Playwright。若 Playwright 由 Codex 提供，启动接收端前用 `GALLERY_CHECK_PLAYWRIGHT` 指向它的包目录。也可以在命令行启动同一测试。

```powershell
node tools/site-check/desktop.mjs D:/Gallery/.qa/iphone-site-check/results
```

## 读报告

- 导航阶段记录 DNS、连接、TLS、首字节及 HTML 下载完成。绘制时间取决于浏览器支持。
- 首页记录 Hero、精选相册、Landscape、Quiet Moments、横幅、City、Harbor 和页脚。此外记录 Archive 首批照片、Map 地图及瓦片、Balcony 开场照片。
- 区块行按进入视口计时。Hero 和其他入口首屏按导航计时。图片完成时间取解码后、浏览器有绘制机会的时点。
- 每个区块保留完成或超时画面，加载较慢时再记录刚进入及加载中画面。报告列出图片未就绪期间观测到的近黑或中性灰底色与时段。用前后截图核对动态占位和固定设计背景。
- iPhone 结果来自应用内的 WKWebView。Safari 本身的缓存、交互和地址栏高度可能不同。报告给出实际视口尺寸。
