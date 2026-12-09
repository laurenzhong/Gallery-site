# 性能审计与实验记录（2026-12-09）

生产基线：`master` @ `6969af8`。测量均在 Windows / Chrome 141、本机代理出口，绝对值偏高，相对结论有效。

## 现状测量

| 场景 | TTFB | FCP | LCP | 完全加载 | 传输 |
|---|---:|---:|---:|---:|---:|
| 桌面首页（1536×864） | 0.31–0.73s | 0.69s | 2.08s | 2.0s | 259KB |
| 移动首页（390×844，1.5Mbps/150ms，CPU 4×） | 0.35s | 1.02s | 2.53s | 12.3s | 259KB |
| 桌面 /journal | 0.10–0.33s | 0.36s | 0.64s | 0.72s | 50KB |

首页 HTML：383KB 原始 / 123.6KB gzip。内联样式 183KB = CSS 71.6KB + 字体声明 2.7KB + 自定义字体 base64 22.5KB + 图片 base64 86KB。
滚动 5 屏：19 张图、2.13MB，单张最大 500KB。
Hero：LCP 元素为 `queenstown-gallery-assets.b-cdn.net/cover-1600-….jpg`，225,884 B，TTFB 0.37s；renditions 分区只是兜底，未被请求。

## 已做的对照实验（全部回退）

| 实验 | 改动 | 结果 | 结论 |
|---|---|---|---|
| A | 86KB base64 图片外置为独立文件 | HTML −48%，首访 FCP 持平、传输 +66KB | 否 |
| C | 关键 CSS 拆分（规则级，24KB 内联） | DCL 快 300ms，但 LCP 劣化 620ms、传输 +46KB | 否 |
| D | 桌面 Hero 改 WebP q82 | 仅小 10.4%，PSNR 35.6dB（低于无损门槛） | 否 |

## 结论

1. 内联 CSS 是该站首访的最优解，拆分会推迟 Hero 绘制，LCP 反而变差。
2. Hero 在"视觉无损"标准下已接近体积下限，换编码最多省 10%。
3. 图片按 DPR 选档正确，滚动总量主要是"画质优先"的必然成本，压缩空间来自调度而非压缩。
4. 移动端 12.3s 的完全加载主要花在 **JS boot**：首页直接加载 `siteNavigation`（189KB）与 `gallery`（219KB），合计约 120KB gzip；`mapRoutes`（209KB）已不在首页脚本列表。

## 下一步（每项单独 A/B）

1. **JS boot 瘦身**：把首页不需要的模块从 `siteNavigation`/`gallery` 共享 chunk 中动态拆出，用 FCP/LCP/TBT/可交互时间验证。
2. **服务链路**：合并 3 个 Bunny 分区、Hero 分区预热、HTML `max-age=60 + SWR`。
3. **滚动调度**：限制同时加载张数、跳过快速滚动，测量首屏与滚动手感，不改单图质量。

## 约束

- 画质标准：视觉无差异优先（PSNR ≥ 38–40dB 且 1:1 无水眼差异）。
- 每项改动必须先做 A/B，未达标不提交。
- 生产发布流程：`gallery-dev` 分支 → 推送 master → Vercel 生产构建 → 正式域验收。

## 进展

### 第 2 项：服务链路（2026-12-09）

#### HTML 文档缓存：实验 E（Preview 通过，生产不成立，已回退）

尝试给静态文档加 `Cache-Control: public, max-age=60, stale-while-revalidate=60`。

A/B 方法：Vercel Preview 与生产 `www.queenstown.top` 同一轮对比，Chrome 158 /
1536×864 / 1.5Mbps / 150ms RTT / CPU 4×；每个 URL 先正常加载一次，再用普通导航
（不是强制刷新，强制刷新会绕过 HTTP 缓存）回到首页，各 3 轮取中位数。

| 指标 | 生产（`max-age=0`） | Preview（`max-age=60`） | 变化 |
|---|---:|---:|---:|
| 文档 TTFB | 152ms | 1ms | −151ms |
| 文档传输 | 300B（304） | 0B（浏览器缓存） | −300B |
| 导航完成 | 339ms | 170ms | −169ms |
| FCP | 404ms | 220ms | −184ms |
| LCP | 428ms | 360ms | −68ms |

Preview 数字成立的前提是刚部署、边缘缓存 `Age: 0`。生产验收时响应头已是
`max-age=60`，但 Vercel 边缘缓存条目的 `Age` 已增长到 114s；浏览器按
`max-age - Age` 判定文档立即过期，每次普通导航仍然发条件请求，实测
`transfer=300B`、TTFB 152ms，与基线一致。Vercel 的静态 HTML 会一直缓存到下次
部署，`Age` 持续增长，60 秒的 `max-age` 永远追不上；把 `max-age` 加到足够大
又会让部署后的旧文档（及其哈希资源）在浏览器里滞留更久。

结论：该写法在 Vercel 静态 HTML 上不可用，已回退 `vercel.json` 的改动。若以后
重启，需要把 HTML 放到能控制 `Age` 的函数/Edge 层，或给文档做版本化 URL；
A/B 时也必须把边缘 `Age` 纳入前置条件，不能只在刚部署的 Preview 上测。

#### Hero 预热：已采纳

`scripts/warm-home-hero.mjs`（`npm run warm:home`）：读取线上首页的两条 hero
`<link rel="preload" as="image">`，把 `imagesrcset` 的全部候选各请求两次，
报告 `MISS → HIT` 和 TTFB，任一条失败即退出非零。

生产实测（2026-12-09）：16 个 hero 候选中 12 个首次请求为 `MISS`，预热后全部
`HIT`；首轮 TTFB 0.17–2.37s，第二轮 0.16–1.27s。网络波动较大，该数据只用于
确认缓存状态，不作为带宽结论。

#### 剩余：合并 3 个 Bunny 分区

需要控制台权限，操作步骤、验证命令和合并后的代码切换点见
[cdn-consolidation.md](cdn-consolidation.md)；等分区合并验证通过后再切换
`photoDelivery.ts` 的域名常量。



