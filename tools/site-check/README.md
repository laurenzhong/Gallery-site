# 线上加载与显示测试

Safari 网页和 Windows Edge 使用同一套步骤和报告格式，并访问 `https://www.queenstown.top`。同一轮首页按页面顺序真实滚动，预加载会体现在后续区块的结果里。

## 启动电脑接收端

用 Node.js 20 或更新版本运行以下命令。结果目录应选在仓库之外。报告页只在这台电脑查看，配对码每次启动时重新生成。

```powershell
node tools/site-check/receiver.mjs D:/Gallery/.qa/iphone-site-check/results
```

打开 [电脑报告页](http://127.0.0.1:58137/)。iPhone 和电脑连同一个 Wi-Fi。在 iPhone Safari 新建无痕标签页，输入电脑页显示的 `/iphone` 地址和八位配对码，点「开始线上测速」。同一标签页会依次打开线上页面，再返回电脑接收地址提交报告。测试时保持 Safari 在前台，直到显示已回传。接收端重启时，使用新配对码重新发送。

## 电脑端

让接收端保持运行，在报告页点「开始电脑测速」。需要 Edge 和 Playwright。若 Playwright 由 Codex 提供，启动接收端前用 `GALLERY_CHECK_PLAYWRIGHT` 指向它的包目录。也可以在命令行启动同一测试。

```powershell
node tools/site-check/desktop.mjs D:/Gallery/.qa/iphone-site-check/results
```

## 读报告

- 导航阶段记录 DNS、连接、TLS、首字节及 HTML 下载完成。绘制时间取决于浏览器支持。
- 首页记录 Hero、精选相册、Landscape、Quiet Moments、横幅、City、Harbor 和页脚。此外记录 Archive 首批照片、Map 地图及瓦片、Balcony 开场照片。
- 区块行按进入视口计时。Hero 和其他入口首屏按导航计时。图片完成时间取解码后、浏览器有绘制机会的时点。
- 报告列出图片未就绪期间观测到的近黑或中性灰底色与时段。电脑测试可用开发者工具为每个区块截图。Safari 网页报告包含计时、视口数据和底色记录。
- 网页测速由 URL fragment 启动，常规访问时不会加载测速模块。配对码只留在电脑接收地址的会话存储内。报告在同一标签页返回电脑接收地址后提交。
