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
4. 移动端 12.3s 的完全加载与 2.13MB 图片在 1.5Mbps 下的传输时间（≈11.4s）吻合；
   实测 JS boot 的 TBT 约 100ms（见第 1 项），不是主要成本。首页仍会加载
   `siteNavigation`（189KB）与 `gallery`（219KB，合计约 120KB gzip），但继续拆分
   对 FCP/LCP/TBT 没有可见影响。`mapRoutes`（209KB）已不在首页脚本列表。

## 下一步（每项单独 A/B）

1. **JS boot 瘦身**：把首页不需要的模块从 `siteNavigation`/`gallery` 共享 chunk 中动态拆出，用 FCP/LCP/TBT/可交互时间验证。
2. **服务链路**：合并 3 个 Bunny 分区、Hero 分区预热、HTML `max-age=60 + SWR`。
3. **滚动调度**：限制同时加载张数、跳过快速滚动，测量首屏与滚动手感，不改单图质量。

## 约束

- 画质标准：视觉无差异优先（PSNR ≥ 38–40dB 且 1:1 无水眼差异）。
- 每项改动必须先做 A/B，未达标不提交。
- 生产发布流程：`gallery-dev` 分支 → 推送 master → Vercel 生产构建 → 正式域验收。

## 进展

### 第 1 项：JS boot 瘦身（2026-12-10，无收益，已回退）

先尝试唯一可安全拆出的部分：把 `AdvancedPhotoLightbox`（连带 `LivePhotoPlayer`、
`lightboxPilot`）改为 `React.lazy`，并在页面空闲时预取。初始 gallery chunk
220,063 → 207,806 B（gzip 60,914 → 58,034 B，−2.9KB gzip），灯箱 chunk 11,096 B
改为空闲加载。

本地两份完整构建 A/B，390×844 / DPR 2，1.5Mbps / 150ms / CPU 4×，Chrome 158：

| 指标 | 基线 | 候选 |
|---|---:|---:|
| FCP | 1212ms | 1180ms |
| LCP | 1640ms | 1680ms |
| TBT | 107ms | 102ms |
| 首屏 script 请求 | 8 | 12 |
| load | 11.7s | 11.8s |

结论：启动 JS 的 TBT 只有约 100ms，FCP/LCP/TBT 的差异都在噪声内。首页“完全加载”
约 12s，与 2.13MB 图片在 1.5Mbps 下的传输时间（≈11.4s）吻合，主要成本是图片字节，
不是 JS boot。再拆 10–20KB 的模块不会改变指标，实验已回退。

这也修正了本文件“结论 4”的归因：移动端 12.3s 不是 JS boot 造成的。要让 JS 方向
产生可见收益，需要延迟 hydration 一类的大改动，但收益仍会被图片传输盖住。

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

#### 合并 3 个 Bunny 分区：已完成（2026-12-10）

`queenstown-gallery`（7136317）上新增四条 `Origin URL` Edge Rule：
`/gallery-media/*` → Sanity、`/prints-v1/*` → Vercel、`/cover-*` → Vercel、
`/about-*` → Vercel；Storage 路径保持默认源站。代码已切到单域名
（提交 `9583865`），生产首页、`/about` 和照片页的图片全部来自
`queenstown-gallery.b-cdn.net`，0 失败；浏览器实测四条路径尺寸正确。

详细规则、验证命令和回滚步骤见 [cdn-consolidation.md](cdn-consolidation.md)。
旧的两个分区保留一周作为回滚窗口。


### 第 3 项：滚动调度（2026-12-09，本地 A/B 通过）

改动 `src/lib/homepagePhotos.ts`：

- 记录每张照片进入视口的时间 `visibleSince`。
- 滚动进行中（最后一次 `scroll` 在 160ms 内）时，新照片需持续可见 ≥220ms 才占用
  加载槽；只闪过视口、没有停留的照片直接跳过。
- 滚动停止 160ms 后重新调度，停下的位置不会因为跳过而迟迟不加载。
- 未滚动时（首屏）不启用停留门槛，行为和原来一致；慢速滚动时照片停留通常超过
  220ms，也不会被跳过。

A/B 方法：除该文件外完全相同的两份生产构建，本地静态服务分别跑在 5101/5102；
Chrome 158，390×844 / DPR 2，1.5Mbps / 150ms / CPU 4×。先等首屏加载 1.5s，再做
5 次 760px 快速滚动（间隔 55ms），记录滚动期间到停稳后的图片请求、字节和最终视口
完成时间，基线/候选交替各 6 轮取中位数。

| 指标 | 基线 | 候选 | 变化 |
|---|---:|---:|---:|
| 首屏图片请求 / 字节 | 10 / 1.09MB | 10 / 1.09MB | 一致 |
| 快滚旅程请求 | 15 | 12 | −3 |
| 快滚旅程字节 | 474KB | 328KB | −146KB（−31%） |
| 最终视口完成（中位） | 4.1s | 3.5s | −0.6s |
| 慢滚（5×380px / 420ms） | 16 / 949KB | 16 / 949KB | 一致 |

结论：快滚时跳过 4 张只闪过的照片，省 146KB；空出的槽位留给停下的照片，最终视口
反而早约 0.6s 完成。首屏与慢速滚动没有变化，单图质量未改。

### 图片传输：首页 AVIF（2026-12-10，已上线）

在原有 Stack / Squares 的 AVIF 基础上，把首页的 Landscape、City、Harbor 轮播、
横幅和特色卡片也纳入 AVIF 生成：`homePrintPreviews` 现在覆盖这些 section 的资源，
宽度 240–2340；SSR 标记、React 的 `homeFormatSrcSet()` 和 `DocumentPrintFormats`
context 共用同一份 formats 映射，所以首屏 handoff 和 hydration 后都选 AVIF。

初版（`d0c5d0b`）直接用 Sanity 的 q82 AVIF，实测对源图 PSNR 只有 35.7–36.4dB，
低于原 JPEG 的 36.7–38.6dB，等于用画质换体积。`5e9ded8` 改为从 Sanity **q96 JPEG**
源本地编码 **quality 70 AVIF**，以保住审计的 38–40dB 门槛。

质量对照（960px，PSNR 对 Sanity q96 参考图）：

| 资源 | JPEG | AVIF q70 | 体积变化 | JPEG PSNR | AVIF PSNR |
|---|---:|---:|---:|---:|---:|
| 098aba… | 317,208B | 167,395B | −47% | 38.65dB | 40.17dB |
| 46cb4b… | 272,154B | 151,478B | −44% | 36.67dB | 41.51dB |
| 1107fb… | 238,512B | 138,065B | −42% | 38.12dB | 40.33dB |

三个样本的 AVIF 反而比原 JPEG 更接近源图；1:1 裁切肉眼对照未见差异。

生产传输（移动 390×844 / DPR 2，滚动 5 屏）：

| 指标 | 改前 | AVIF q63 | AVIF q70 |
|---|---:|---:|---:|
| CDN 图片字节 | 2.51MB | 1.11MB | 1.84MB（−27%） |
| 页面图片总字节（含站内） | 2.78MB | 1.94MB | 2.12MB（−24%） |
| LCP | 2.53s | 1.46s | 1.51–1.77s |
| FCP | 1.02s | 1.16–1.41s | 1.17–1.34s |
| 首屏 HTML（gzip） | 123.6KB | 243KB | 243KB |

q70 比 q63 多约 0.3–0.4MB 图片字节，换来 AVIF PSNR 从 35.7–36.4dB 提升到
40.2–41.5dB；仍然明显快于改前。

代价与后续：

- HTML 因为内联 formats 和 AVIF srcset 增大到 587KB 原始 / 243KB gzip，FCP 略退。
  下一步可把 formats 映射移出 HTML（按需 JSON）或减少每张图的候选宽度。
- hydration 阶段同一批特色卡片/横幅会先从站内 `/assets/...` 再切到 CDN，产生约
  0.56MB 重复请求；页面总字节仍低于改前，但值得单独修。
- Vercel 构建因为生成约 476 个 AVIF，部署耗时已到 20 分钟左右；后续可对 AVIF 输出做缓存。
- 灯箱和 Archive 仍走原 JPEG/WebP 路径，本轮只动首页首访负载。




