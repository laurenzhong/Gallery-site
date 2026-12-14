# About 签名照片赠礼

访客在独立 About 页输入自己的地址。每次申请最多寄一封，照片来自站长选定的已发布作品。页面、邮件和附件均不包含追踪像素或订阅入口。访客无需登录，回复发往 Ethan 本人的 Gmail。

## 安全默认值

生产以外的 API、缺少配置、存储不可用、清单关闭或没有合格成品时，状态接口返回 `{"enabled":false}`，About 保持原样。只有正式域名同源提交、Vercel 的生产环境、后台开关、可用私有存储及有效作品同时满足时，才会调用 Gmail。不要在开发、预览或测试环境注入真实发信凭证。运行测试不会发信。

### 独立的 Gmail 客户端

1. 在专用 Google Cloud 项目启用 Gmail API。OAuth 应用使用桌面客户端，测试用户只加发件人本人。Gmail 权限限于 `gmail.send`，另用 `openid` 和 `userinfo.email` 核对邮箱。程序不会申请读取收件箱、联系人或删除邮件的权限。
2. 将 Google 下载的桌面 JSON 放在项目外的个人目录。运行 `npm run gift:authorize -- "桌面客户端 JSON 的绝对路径"`。十分钟内在本机打开终端打印的回环链接。确认应用和发信账号正确后，勾选「代表您发送电子邮件」，再点击「继续」。授权使用随机端口、state 和 PKCE，验证 Google 返回的邮箱与发件人一致。回环服务器只监听 127.0.0.1，授权成功后自动退出。漏选时请用本地提示页里的「重新打开 Google 授权页」创建新会话。不要在浏览器里后退重复提交旧页面。若端口已关闭，重新运行授权命令。
3. 仅验证成功时才在用户目录（Windows 上为 `%LOCALAPPDATA%\Queenstown\photo-gift`）写入新的 `gmail-时间戳.env`。它包含 `GMAIL_CLIENT_ID`、`GMAIL_CLIENT_SECRET` 与 `GMAIL_REFRESH_TOKEN`，只交给服务器密钥管理。授权文件、刷新令牌和下载的客户端均不得进 Git、日志、公共变量、Studio 或网页。不要在聊天里展示。
4. 外部应用处于 Testing 时，此授权的刷新令牌一般七天过期。公开上线前需核对 [Google 的有效期说明](https://developers.google.com/identity/protocols/oauth2#expiration)、发布状态与适用验证要求，完成长期授权。遇到失效，接口会尝试设置全局暂停。重新授权并更换服务器凭证后，再由管理员恢复。

## 作品管理和生成

在 Sanity「页面内容 → 网站设置 → 关于页 → 照片赠礼」选 1 至 12 张愿意赠送的公开作品。可单独控制启用、短笺、提问及英文附件名。内容在公开数据集中可读，请勿填任何访客或密钥信息。小预览只示意落款位置。需查看真实签名时，用本地校样命令。

```sh
npm run gift:preview -- source.jpg .qa/proof-01
npm run gift:preview -- source.jpg .qa/proof-02 letter.json
```

校样目录须是新的或没有同名文件。可选 JSON 字段为 `id`、`title`、`alt`、`note`、`question`、`filename`。输出 JPEG、长边至多 900 px 的内嵌预览与带虚拟收件地址的 EML，校样全程离线。请使用有权处理的照片，校样文件不要放进 public。仅本机离线校样可从被 Git 忽略的 `server/assets/ethan/` 读取 `Ethan-Black.svg` 和 `Ethan-Small.svg`，也可在进程内提供下表的两个签名变量。

启用并发布清单后，下一次生产构建的 `gift:prepare` 会从 Sanity 拉取合格图片，按原比例在暖白底右下角落款。移除 EXIF、GPS 等元数据，成品长边不超过 3000 px，压缩至 2 MB 内。签名文件仅供构建使用。成品在私有 `dist-ssr/photo-gifts/` 内，由 Vercel 的 `includeFiles` 随函数打包，不进浏览器的 dist。失败的图片跳过，日志打印准备数量。更换图片或增加作品后须重建才可用。关闭、下架或更改照片后的旧成品无法通过发信前的实时查询。仅修改短笺可以直接使用最新发布文案。

## 生产环境与限流

在 Vercel 的 Production 中设置以下服务端变量。部署、发布和向真实地址试寄需要分别取得授权。禁止把生产密钥配到 Preview 或客户端。

| 配置 | 用途 |
| --- | --- |
| `PHOTO_GIFT_SIGNATURE`、`PHOTO_GIFT_SIGNATURE_SMALL` | 分别为正图和小预览的透明矢量签名。原始 SVG 各不超过 32 KiB，只使用内嵌几何形状。先用 gzip 压缩，再用标准 Base64 编码为无换行单行，作为私密变量保存。 |
| `PHOTO_GIFT_ENABLED=1` | 允许构建签名图和启用正式接口。先配置并验证两份签名，否则构建会失败。还需 CMS 开关及 Vercel 系统环境变量 `VERCEL_ENV=production`。 |
| 上述三个 `GMAIL_*` | 用于 OAuth 刷新和当天的发信。 |
| `PHOTO_GIFT_HMAC_KEY` | 单独生成并持久保管的至少 32 字节强随机密钥。替换前先迁移停发名单，否则旧摘要不再匹配。 |
| `PHOTO_GIFT_RECORD_KEY` | 单独生成 32 个随机字节，按标准 Base64 编码。启用新收件邮箱的 AES-256-GCM 加密存储。须和 HMAC 密钥分开保管，旧记录到期前不得直接更换。未设置时延续原有仅存校验值的寄送流程。 |
| `PHOTO_GIFT_OWNER_ID` | 唯一获准管理赠礼的 Sanity 项目成员 `id`，使用项目成员列表中个人管理员的 ID。不要填邮箱、全局 `sanityUserId` 或机器人账号。 |
| `UPSTASH_REDIS_REST_URL` 和 `UPSTASH_REDIS_REST_TOKEN` | 独立、私有、支持 EVAL 的持久 Redis REST 库。已配置 Vercel KV 的环境也可使用 `KV_REST_API_URL` 和 `KV_REST_API_TOKEN`。禁止驱逐未过期的键。 |
| `VITE_SANITY_PROJECT_ID`、`VITE_SANITY_DATASET` | 沿用现有公开配置，构建与函数环境必须指向同一内容源。 |

试运行上限为每个邮箱 30 天一次，每个来源网络每滚动小时最多提交 5 次（IPv6 按 /64），全站以北京时间每天最多 30 次发送尝试。它们独立于 Gmail 自身上限。使用单独域的 HMAC 摘要，Gmail 点号与加号别名统一计算。记录最多保留 90 天，IP 摘要按一小时窗口失效。停发摘要单独保存至恢复或服务结束，结束时由站主按授权处理。Gmail 已发送邮件与往来回信仍由本人邮箱管理。

`GET /api/photo-gift` 仅返回可用状态，`POST` 只接受 `{"email":"visitor@example.org"}`。服务器原子占位，随机选取合格作品，尽可能避开最近一张。发信前再次检查公开状态、停发与总量上限。Gmail 接受后开始冷却，停发和已领取走一致的反馈。超时或服务异常导致结果不确定时保留待核对记录，不自动重发。Gmail 接受并不保证到达收件箱。

## 维护与核对

登录 [Studio → 赠礼记录](https://www.queenstown.top/studio/gifts)。仅站主的个人管理员身份有效。使用 Sanity Cookie 登录时，私有工具可能会要求再登录一次以核对身份。每次列表、查看、停发和恢复操作都通过本站服务端验证 Sanity 会话、当前项目的管理员角色及指定成员 ID。没有提供导出或向收件人发送邮件的操作。

列表每页 20 条、默认隐藏完整邮箱。点击查看后，单条明文只在详情窗口中显示，关闭或切换标签页后清除。停发和恢复按同一邮箱的校验值生效。恢复不会解除 30 天冷却，也不会主动补寄。「已寄出」只代表 Gmail 接受请求。结果不确定的请求单独显示，先核对原信再决定是否用下面的命令确认。时间使用北京时间。

每笔明细独立设置过期时间，最多 90 天。Redis 中保存单独加密的地址、邮箱校验值、请求 ID、状态、时间和作品编号。按作品累计的成功次数不含收件人信息。今日数量按发送请求时间统计，不含失败和待核对。停发名单只保留校验值，独立于明细过期时间。访客信息不进入公开 Sanity 数据集或网页分析。

### 首次升级

先核对隐私告知、部署变量和正式域名。部署并等旧版在途发送结束后，在只提供 Redis 连接配置的受信环境运行 `node scripts/index-photo-gift-history.mjs --check`，再用 `--apply` 建立仍有效的历史索引。操作只读原有寄送记录，不延长保留期，不会发信。同一请求只计一次。旧系统仅保存最近一笔已寄出和未决请求，无法补回更早已覆盖或过期的明细。早期地址未存储，站主可通过「在 Gmail 查看原信」按邮件编号搜索已发送邮件。若 Gmail 重写了编号，可按日期和主题「送你一张照片」核对。网站没有读信权限。

### 命令行管理

使用已授权的私有运行环境或项目忽略的本地 `.env.local`，仅向维护命令提供 Redis 和 HMAC 配置。地址由交互提示输入，不要放在命令参数中。命令不会发送邮件。

| 命令 | 作用 |
| --- | --- |
| `npm run gift:admin -- pause` / `resume` | 立即暂停或恢复，其他开关依然生效。 |
| `npm run gift:admin -- stop` / `allow` | 收到本人停发或恢复请求后登记。仅发送权限不会自动读取回复。 |
| `npm run gift:admin -- inspect` | 核对处理状态、请求 ID、时间及作品编号。 |
| `npm run gift:admin -- confirm-sent` / `confirm-failed` | 至少等待两分钟。按命令提示在 Gmail 已发送中核查对应 Message-ID 和时间，确定结果后输入请求 ID。前者记为已发，后者仅允许重新申请。仍有疑问时保留待核对。 |

## 上线检查

- 在有项目公开配置的干净工作树运行 `npm run verify:release`。用 `node --test server/photo-gift*.test.mjs src/components/PhotoGift.test.mjs` 做单项回归。检查构建后的 About 冷启动、窄屏、键盘、关闭和失败状态。邮箱、信息按钮和「寄给我」始终同一行。除明确的操作反馈外，输入线下方不显示固定说明。
- 给隔离 Redis 测试库设置 `PHOTO_GIFT_TEST_REDIS_REST_URL` 和 `PHOTO_GIFT_TEST_REDIS_REST_TOKEN`，运行 `node scripts/check-photo-gift-store.mjs --check-isolated`。脚本使用随机命名空间和模拟地址，检查并发、停发、过期与暂停恢复，测试键自动过期。不会连接 Gmail。
- 核查正式域名、转发 IP 和发件环境，检查制品没有公开签名源文件或凭证。检查生产构建日志的 `Prepared` 数量和发布清单一致。正式站点的 `GET /api/photo-gift` 应返回可用，预览地址保持关闭。可用状态最多在单个实例中缓存 15 秒。实际寄送会重新核对作品、暂停状态和当天名额。
- 获准后只向指定邮箱做一次真实试寄，确认发件人、回复地址、垃圾箱、预览和附件。在确认验收、持久授权和发布许可之前保持入口关闭。
