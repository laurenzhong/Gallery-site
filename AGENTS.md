# Gallery-site 发布前检查

- 新页面把专用代码、样式、数据和大图留在对应路由。按需加载的首屏入口登记在 `vite.config.ts` 的 `routeAssetPreloadPlugin`，并在 `scripts/route-budgets.mjs` 设置可解释的增量上限。先排查无关依赖和重复请求，再讨论调整上限。
- 新图走现有响应式图片流程。主图预加载要与实际选图一致。首页卡片、展览横幅要有对应预览，高清图按可见区域排队。保留 JPEG/WebP 回退和原图质量，换图、隐藏、慢网和加载失败时都要检查。
- 交付前按 [发布与性能检查](docs/performance-release.md) 运行 `npm run verify:release`，核查警告，按改动范围复查移动端和受影响页面。报告真实测试环境、未测项和剩余风险。没有真机时明确说明。
- 在 Windows 上自动启动本机 Chrome 或 Edge 时，保留启动器原有禁用项，将 `AutofillAiWalletPrivatePasses` 和 `AutofillAmbientAutofill` 合并到唯一的 `--disable-features` 参数，核对实际命令行。优先复用进程并隔离上下文。
- 检查和发布分开。未经明确授权，不上传图片、改线上配置、触发部署或推送发布分支。
