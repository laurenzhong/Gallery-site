# Bunny CDN 三分区合并操作手册

> 状态：2026-12-10 已实施并验证。四个 Edge Rule 已加到 `queenstown-gallery`
> （ID 7136317），代码已切到单域名并在生产验证；旧分区保留用于回滚。

审计文档第 2 项「服务链路」的第一部分。目标是把三个 Pull Zone 合并成一个
`queenstown-gallery.b-cdn.net`，让首页只对一个图片域名做 DNS + TLS + HTTP/2
握手，同时保留现有路径和缓存行为。

本手册需要 Bunny 控制台（或 Account API Key）权限；仓库侧只做 URL 常量切换。

## 1. 现状

| 用途 | 域名 | Pull Zone ID | 源站 | 观察到的缓存 |
|---|---|---:|---|---|
| 已发布照片、版本化打印件 | `queenstown-gallery.b-cdn.net` | 7136317 | Bunny Storage `SG-630` | `Cache-Control: public, max-age=2592000` |
| 构建产物封面、打印件 | `queenstown-gallery-assets.b-cdn.net` | 7136411 | `https://www.queenstown.top`（Vercel） | 静态文件 `max-age=31536000, immutable` |
| Sanity 按需 rendition | `queenstown-gallery-renditions.b-cdn.net` | 7136382 | `https://cdn.sanity.io` | `s-maxage=2592000` |

代码里的三个来源在 `src/lib/photoDelivery.ts`：

```ts
export const photoCdnBase = "https://queenstown-gallery.b-cdn.net";
const mediaBase = "https://queenstown-gallery-renditions.b-cdn.net/";
const liveAssets = "https://queenstown-gallery-assets.b-cdn.net/";
```

路径约定（合并后必须保持不变）：

| 请求路径 | 现有来源 | 合并后源站 |
|---|---|---|
| `/release-*/assets/*` | Storage | Storage（默认） |
| `/assets/*` | Storage | Storage（默认） |
| `/cover-*` | Vercel 的 `/assets/cover-*` | Vercel |
| `/prints-v1/*` | Vercel 的 `/assets/prints-v1/*` | Vercel |
| `/gallery-media/*?w=...` | Sanity 的 `/images/zj2ik922/production/*` | Sanity |

## 2. 控制台操作（约 15 分钟）

先不要删除旧分区；合并验证完成前，它们是回滚路径。

1. 打开 **CDN → Pull Zones → queenstown-gallery**（ID 7136317），确认主源站仍是
   Storage `queenstown-gallery`。
2. 进入 **Edge Rules**，新建四条 `Change Origin URL` 规则，顺序如下：
   - 条件 `Request URL` = `https://queenstown-gallery.b-cdn.net/gallery-media/*`；
     Origin URL = `https://cdn.sanity.io/images/zj2ik922/production/%{Path.1-}`。
   - 条件 `Request URL` = `https://queenstown-gallery.b-cdn.net/prints-v1/*`；
     Origin URL = `https://www.queenstown.top/assets/%{Path.0-}`。
   - 条件 `Request URL` = `https://queenstown-gallery.b-cdn.net/cover-*`；
     Origin URL = `https://www.queenstown.top/assets/%{Path.0}`。
   - 条件 `Request URL` = `https://queenstown-gallery.b-cdn.net/about-*`；
     Origin URL = `https://www.queenstown.top/assets/%{Path.0}`。
3. 为这四类路径分别加 **Custom Cache Time**（Edge Rules 的另一个 action）：
   - `/cover-*`、`/prints-v1/*`、`/about-*`：1 年（内容哈希文件名）。
   - `/gallery-media/*`：30 天，与现 renditions 分区一致。
4. 在该分区 **Response Headers** 中补充 `Access-Control-Allow-Origin: *`，
   与原 assets / renditions 分区保持一致。
5. 关闭该分区的 “Ignore Query String”（默认应为关闭），否则
   `/gallery-media/...?w=1200&q=84` 会丢参数。
6. 保存后按下一节逐条验证，全部通过再切换代码。

> 条件语法使用 Bunny 的路径通配符，`%{Path.1-}` 等变量说明见
> [Dynamic Variables](https://bunny.net/docs/cdn/edge-rules/dynamic-variables)。
> 若控制台版本的规则不支持 `%{Path}` 展开，改用三条独立的 Pull Zone 级
> “Origin URL + Path Rewrite” 规则，效果相同。

## 3. 验证

每条 URL 连续请求两次，第二次应出现 `CDN-Cache: HIT`，且内容类型正确：

```powershell
curl.exe -sS -o NUL -D - https://queenstown-gallery.b-cdn.net/cover-1600-9e5030c22cb8.jpg
curl.exe -sS -o NUL -D - https://queenstown-gallery.b-cdn.net/prints-v1/8eb59aa01d3c2d46d70be03ff2fc2a971b82122e-6048x4032.jpg/1600.jpg
curl.exe -sS -o NUL -D - "https://queenstown-gallery.b-cdn.net/gallery-media/31895c640a744fffaf18d9628d324ee2245ae5da-6048x4032.jpg?w=1200&q=84&auto=format&fit=max"
curl.exe -sS -o NUL -D - https://queenstown-gallery.b-cdn.net/assets/cover-1200-1b1c5c00a1f4.jpg
```

再用项目脚本做字节校验（manifest 里是 Storage 路径，不覆盖前两类，但能确认
默认源站没被规则误伤）：

```bash
npm run warm:home -- --dry-run
node scripts/warm-gallery-images.mjs
```

## 4. 切换代码

验证通过后，只需要改 `src/lib/photoDelivery.ts` 的三个常量和前缀表：

```ts
export const photoCdnBase = "https://queenstown-gallery.b-cdn.net";
const mediaBase = photoCdnBase + "/gallery-media/";
const liveAssets = photoCdnBase + "/";
export const deliveryPrefixes: [string, string][] = [
  [photoCdnBase + "/" + edition + "/assets/", "/assets/"],
  [photoCdnBase + "/assets/", "/assets/"],
  [mediaBase, "/gallery-media/"],
  [liveAssets, "/assets/"],
];
```

`retryCdnPhoto()` 依赖前缀表把 CDN URL 还原成站内路径，`mediaBase` 必须排在
`liveAssets` 之前，否则 `/gallery-media/...` 会被错误还原成 `/assets/...`。

构建后先在 Vercel Preview 检查首页 Hero 和任意灯箱照片，再按
`docs/performance-audit-2026-12-09.md` 的流程发布。

## 5. 回滚

- 代码回滚：把三个常量恢复为三个域名，重新部署即可；旧分区仍在。
- CDN 回滚：删除新增的四条 Edge Rule，`queenstown-gallery` 回到纯 Storage 源站。
- 确认新链路稳定运行一周后，再考虑暂停或删除
  `queenstown-gallery-assets` / `queenstown-gallery-renditions`。

## 6. 实施记录（2026-12-10）

通过 Bunny Account API 在 `queenstown-gallery` 上创建了四条 `Origin URL`
（ActionType 2）规则，均为 `Enabled`：

| 路径 | 源站 |
|---|---|
| `/gallery-media/*` | `https://cdn.sanity.io/images/zj2ik922/production/%{Path.1-}` |
| `/prints-v1/*` | `https://www.queenstown.top/assets/%{Path.0-}` |
| `/cover-*` | `https://www.queenstown.top/assets/%{Path.0}` |
| `/about-*` | `https://www.queenstown.top/assets/%{Path.0}` |

验证结果：

- 四条路径均在浏览器里加载成功：`gallery-media` 1200px、根 cover 1600px、
  根 prints 1600px、Storage print 2340px AVIF。
- 未被规则覆盖的 Storage 路径（`/assets/*`、`/release-*/assets/*`）仍返回
  `CDN-StorageServer`，没有误路由。
- 代码切换提交 `9583865` 已上线；生产首页 24 张图片全部来自
  `queenstown-gallery.b-cdn.net`，0 失败；`/about` 同样 0 失败。
- 旧分区 `queenstown-gallery-assets` / `queenstown-gallery-renditions` 保持启用，
  作为一周回滚窗口。

