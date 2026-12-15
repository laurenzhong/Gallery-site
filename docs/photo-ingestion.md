# Photo Ingestion

把新照片从本地文件夹或 Sanity Studio → AI 处理 → 照片库 → 网站可见的标准流程。

## 一张照片的生命周期

```
本地文件夹           Sanity 文档                网站
gallery-site/       photo.queenstown-dsc-NNNN  /photobalcony
Queenstown/  --->   isHidden=true 选片后公开  --->  /journal
DSC_NNNN.JPG        sourceFilename=DSC_NNNN.JPG    /...
                    subjects=[mountain, landscape]
                    conditions=[sunset]
                    place=麦理浩径
                    spot=破边洲
                    category=Queenstown (legacy, optional)
                    aiEnabled=false，授权后可启用
                    sortOrder=9000+NNN
                    dimensions={w,h}
```

新导入的照片默认从网站隐藏，不在地图显示，也不会启动 AI。需要公开时可在导入前开启，或从「查看本批照片」选片后公开。这些选项控制网站展示，原件和拍摄信息仍会存入 Sanity。敏感照片请先在本机移除定位信息。AI 处理按需启用，生成的手记只存为草稿。

## 从 iPhone 网页导入实况

1. 在 iPhone「照片」里打开一张实况照片，点「…」→「存储为视频」。原来的实况照片仍留在相册中。
2. 用 Safari 登录 CMS，进入「照片库 → 导入照片」，点「选择实况视频」，选择刚生成的 MOV 或 MP4。无需安装 Gallery 上传端，也不用另选封面。
3. 默认封面取视频中间帧。如需更换，展开「预览和选封面」，拖动滑杆后点「应用封面」。默认在上传前移除音轨。若勾选「保留原声」，请先试听并检查录音内容。
4. 点「导入」后，在「全部照片」中查看这条记录。允许网站展示后可打开大图，点「Live」播放。重复导入同一份处理后的视频会跳过已有记录，改选封面请在导入前完成。

浏览器逐段处理视频，每段最多 15 秒、64 MB，输入分辨率上限为 4K。第一次选视频时会加载本地转码工具，建议使用 Wi-Fi 并保持页面打开。封面清晰度取决于视频画面，可能与「照片」中的关键照片不同。部分浏览器无法播放本地预览时，仍可按时间选择封面。

CMS 使用当前登录账号直接上传 JPEG 和 MP4，收到两份资源的确认后才写入一条照片记录。只选普通照片时不会加载转码工具。原生上传端和它的设备授权流程仍可单独使用。

### 中断和恢复

- 浏览器通过 IndexedDB 暂存待处理文件。暂停时会等待已开始的上传结束，未开始的文件保留在队列。存储不可用时，页面提示保持当前标签页打开。
- 重新打开同一浏览器的导入页，已开始的新版批次会尝试恢复。手动暂停的批次、未提交的队列及旧版队列需要再次点击导入。后台运行期间 iOS 可能暂停传输。
- 恢复以文件为单位，已确认的资产可复用，单个文件在传输中断时需要重新发送。部分失败可选「只重试失败的项目」，无需重新上传成功文件。点击「清空本机队列」前请核对待处理文件。

## 本地文件存放

约定：

```
gallery-site/<分类文件夹>/DSC_NNNN.JPG
```

- 文件夹名可以继续作为旧版 `category` 的兼容值，但不再代表照片主体或新的地点筛选
- 文件名建议保持相机原始 `DSC_NNNN.JPG` 格式（用于自动生成 `sortOrder = 9000 + NNN`）
- 嵌套子目录都会被扫到（递归）

可行的分类文件夹示例（项目根已有的）：

- 山野 / 建筑 / 日出日落 / 森林 / 河流 / 海洋 / 石塘度假区 / 花朵

## 上传流程

### 1. 准备

```bash
# 第一次或环境变更后
npm run cms:login                          # 浏览器登录 Sanity 账号
```

确认 `.env.local` 里有：

```env
SANITY_STUDIO_PROJECT_ID=...
SANITY_STUDIO_DATASET=production
SANITY_WRITE_TOKEN=...                     # 必须，发 token：sanity.io/manage -> API -> Tokens
```

注意：`SANITY_WRITE_TOKEN` 是 **write** 权限 token，不要 commit。在 Sanity 控制台 `Settings -> API -> Tokens -> Add API token`，选 `Editor` 权限。

### 2. Dry-run 先校验

```bash
npm run cms:upload-photos -- --dry-run --source .\海洋
```

输出会显示：

- `[5.7MB] DSC_5114.JPG -> would-create`
- `[3.5MB] DSC_0264.JPG -> exists existing=photo-dsc_0264-xxx`（脚本按 `sourceFilename` 去重）

### 3. 真传

```bash
npm run cms:upload-photos -- --source .\海洋 --concurrency 4
```

可调参数：

| 参数 | 说明 |
| --- | --- |
| `--source <dir>` | 必填（或单分类时自动选）。可传绝对或相对路径。 |
| `--concurrency N` | 并发上传数（默认 4；网络不好可降为 2） |
| `--limit N` | 只上传前 N 张（首次可先 `--limit 2` 试一张小图确认） |
| `--publish` | 提交时允许网站展示。不传则默认隐藏。 |
| `--subjects a,b` | 兼容旧命令；新 Studio 流程由 AI 写入主体标签 |
| `--conditions a,b` | 兼容旧命令；新 Studio 流程由 AI 写入时间 / 天气 |
| `--classify` | 上传完成后立即调用视觉模型生成 AI 分类建议（需要 `OPENAI_API_KEY`） |
| `--sort-offset N` | 默认 `100`。DSC 文件号会叠加成 `sortOrder`。新分类推荐 9000+ 避免和老数据穿插 |

> 命令行导入默认隐藏、关闭 AI 和地图展示。仅在提供 `--classify` 时授权并启动分类，模型不接收 GPS 字段。

### 4. 回填 dimensions

新上传的照片 `dimensions.width/height` 会是 `null`。`upload-photos` 写时为节省本地内存不复读取（流式直接到 Sanity）。上传完跑一次回填：

```bash
npm run cms:backfill-dimensions
```

会从 `image.asset.metadata.dimensions` 读真实尺寸，写回 `photo.dimensions` 字段。

### 5. 在 Studio 中批量导入

也可以直接在在线 Studio 中完成批量导入，不需要运行命令行：

1. 打开 **照片库 → 导入照片**。
2. 将多张照片拖入导入区域，或点击选择文件。
3. 可选填写本批次的宽泛地点，例如“麦理浩径”。
4. 可选填写具体拍摄点，例如“破边洲”。
5. 选择网站可见性和精确、近似或不显示位置。地图面板单独上传时先选地图位置，再选择是否改用图片 GPS，确认位置后才上传。
6. 需要时允许 AI 处理照片，可选不提供位置、仅提供地点标签或在精确位置模式下同时提供具体拍摄点。勾选生成手记时每张图会生成一篇草稿。
7. 检查系统读取到的拍摄信息和文件总量，点击导入。

散图导入按原图内容在照片库内去重。重新选择同一张图或重试已保存的导入项，只保留一条照片记录。待导入队列上方会列出同名文件。内容不同的照片可分别保留，也可在队列中移除。文件夹导入在目标相册内去重，其他相册可以复用同一图片资源。

新散图的分享地址由文件名和原图内容摘要组成，例如 `/photos/dsc001-<内容摘要>`。已有照片继续使用原分享地址。启用后 AI 在后台生成照片文字、标签和可选手记草稿。处理失败时照片仍保留在照片库，可从照片库或任务中心重试 AI。没有 EXIF 的字段可以在照片文档中手动补充。

#### 在照片地图上找拍摄点

打开「地图 → 照片地图」。地图上方只有一个搜索框。输入时只匹配图库，按回车或点击按钮后才发起搜索。

1. 在「已有照片」勾选一张或多张，输入一个公共地名，如「破边洲」，点「找拍摄点」。AI 会逐张看图，结合地名判断画面是否相符。隐藏、位置设为私有、关闭 AI 或缺少可用图片的照片会跳过。
2. 查看每张照片的画面线索和候选机位对应的照片编号。地图上的「地标」表示被拍摄的对象，「候选机位」表示可能站立的位置。观景点来自地图核对，图库参考点来自附近有可靠位置的照片。证据不足时可在地图上手动选点。
3. 点候选机位预览蓝色图钉，点击已选照片切换，拖动图钉可单独调整。选择其他候选可为另一组照片补充机位。修改勾选会重置本次看图搜索，请先核对已选点的照片和公开精度再保存。未选点的照片保持原状。

没有勾选照片时，输入地名可以直接搜地图，输入拍摄场景或行程描述可以用 AI 查图库。搜索框也会按照片名或相册名筛选列表。地图地名由 Photon 提供，数据来自 [OpenStreetMap](https://www.openstreetmap.org/copyright)，无结果或服务异常时改查维基百科。

只有提交看图搜索或描述搜索时才会调用模型，可能产生费用。看图搜索发送输入的文字和所选照片去除元数据后的缩略图，每组最多六张，更多照片自动分组。请勿输入私人信息。

#### 给缺少 GPS 的照片补位置

- **新照片**在「照片库 → 导入照片」开启 AI 时，默认勾选「为没有位置的照片自动生成定位建议」，可单独取消。等整批照片入库后，CMS 才能一起参考同批次的 GPS。请保持页面打开，直到定位建议进度结束。
- **已有照片**在「地图 → 照片地图 → 未定位」中，勾选照片，或按相册、名称筛选后为当前列表生成建议。隐藏照片需先勾选「包含隐藏照片」。导入时中断的识别也可在这里重试。已关闭 AI 的照片会跳过。
- **边生成边核对**时，打开「待确认」。每条建议完成后就会显示。可以在同一照片地图里切换筛选，也可以保留生成任务的标签页，在另一标签页打开地图。缺少可靠线索的照片留在「未定位」。
- **批量确认**时，勾选多张或点「全选当前」。之后生成的建议不会自动勾选。点击已选照片切换预览，对照参考照片、拍摄时间和推荐理由。拖动图钉或搜索地点只调整当前照片，切换预览会保留其他已选照片的调整。核对网站地图精度后一次保存，每张使用自己的位置。若有照片写入失败，保留勾选以便重试。

定位会额外调用视觉模型，可能产生费用。仅将去除元数据的目标缩略图发送给模型。具体匹配方法见[定位建议](ai-photo-processing.md#定位建议)。

「照片地图」里手动选点默认使用精确位置，已有的近似或不显示设置会保留。精确位置按选点显示，近似区域把经纬度各自四舍五入到两位小数，标记可能偏移数百米。保存位置不会取消照片隐藏。

### 6. 照片库与网站使用

进 `npm run cms:dev`：

1. **照片库 → 全部照片**，使用主体标签、时间 / 天气或地点多选筛选结果。
2. 检查 AI 标题、标签、说明和手记，需要时直接编辑照片或手记。
3. 需要进入网站时，将照片加入 **页面内容 → 首页**、**页面内容 → 影像阳台** 或其他公开模块。
4. 照片必须未隐藏且被公开页面使用，关联手记才会显示在网站。
5. 地点标签用于筛选；具体拍摄点用于照片标题和手记叙述。

未被公开页面使用的照片仍保留在 Sanity 和照片库中，但不会出现在网站页面或其手记列表中。

### 7. AI 处理

AI 处理同时完成主体标签、时间 / 天气、标题、替代文本、图片说明和可选手记。服务端任务的输入输出、状态和重试规则见 [ai-photo-processing.md](ai-photo-processing.md)。先在 `.env.local` 配置服务端密钥：

```env
OPENAI_API_KEY=...
OPENAI_VISION_MODEL=gpt-4o-mini
OPENAI_BASE_URL=https://api.openai.com
# 也可以直接配置完整的 Responses endpoint：
# OPENAI_API_ENDPOINT=https://api.openai.com/v1/responses
# 如果当前网络需要单独的代理：
# OPENAI_HTTPS_PROXY=http://127.0.0.1:7897
```

先用一张照片做 dry-run：

```bash
npm run cms:classify-photos -- --dry-run --limit 1
```

`--dry-run` 只调用模型并生成报告，不会写入照片文档。确认模型输出后，去掉 `--dry-run` 才会写入正式主体 / 条件标签和 `aiClassification`。Studio 导入流程使用同一套服务端处理规则。

确认输出后再写入 Sanity：

```bash
npm run cms:classify-photos -- --limit 20
```

脚本保留原有可见性，跳过关闭 AI 的照片、草稿和正在运行的任务，并保护锁定字段。旧照片尚无 AI 开关时仍允许使用命令行分类。手记是否显示由照片的公开状态和页面使用情况决定。打开 **照片库 → 全部照片** 即可查看和修正结果。

可用参数：

| 参数 | 说明 |
| --- | --- |
| `--dry-run` | 只调用模型并生成报告，不写入 Sanity |
| `--limit N` | 只处理前 N 张照片 |
| `--ids id1,id2` | 只处理指定照片文档 |
| `--force` | 重新分析已完成的照片，仍跳过未授权或尚在处理的任务。 |
| `--concurrency N` | 并发数，范围 1–4，默认 2 |

### 8. 部署到生产

```bash
npm run deploy:trigger     # 触发 Vercel rebuild
```

日常在 Studio 发布时，Sanity 会通过 [Cloudflare Worker](auto-deploy.md#image-dispatcher)
触发图片流水线并刷新网站。上面的手动命令只刷新网站，不会生成图片。
需要补跑图片任务时，在 GitHub Actions 中运行 `Publish gallery images to Bunny`。
如需同时刷新网站，勾选 `Refresh the site`。不要重复添加直连 Vercel 的 webhook。

AI 处理 webhook 需要单独配置一次：

```bash
npm run deploy:ai-webhook
```

它会把照片进入 `aiClassification.status = queued` 后的任务发送到 `/api/photo-ai`。任务在服务端继续执行，关闭 Studio 页面不会取消已经排队的照片。

## 脚本清单

| 脚本 | 入口 |
| --- | --- |
| 上传 | `npm run cms:upload-photos -- --source <dir>` |
| AI 分类建议 | `npm run cms:classify-photos -- --limit <N>` |
| 回填 dimensions | `npm run cms:backfill-dimensions` |
| Studio 本地 | `npm run cms:dev` |
| Studio 在线 build | `npm run cms:build` |
| 部署 Studio | `npm run cms:deploy` |
| 状态检查 | `npm run cms:status` |
| AI webhook | `npm run deploy:ai-webhook` |

## 常见问题

### Q: 误传了，怎么撤回？
A: Sanity 没有批量 undo。建议在 Sanity Studio 里手删文档，已上传到 CDN 的 `image-xxx-...` asset 会保留（占存储但不展示）。清 asset 用 `npx sanity assets delete -y --id image-xxx` 或在 Studio asset 库手工操作。

### Q: 同名文件覆盖？
A: 不会，脚本按 `sourceFilename` 跳过。如果想替换图片资产，用 `--publish` 重新跑也只会新建文档；需要先在 Studio 删原文档。原 asset 仍在 CDN。

### Q: 跑一半断了怎么办？
A: 直接重跑。已经入库的会按 `sourceFilename` 跳过，剩下继续传。

### Q: 上传时网络卡住？
A: 脚本走 `https://127.0.0.1:7897` 系统代理（PowerShell 默认使用，Node fetch 通过 `undici ProxyAgent` 也使用）。如果你的代理地址不一样，设 `HTTPS_PROXY=http://host:port` 环境变量后再跑。

### Q: 我想加新的主体标签怎么做？
A: 在 `sanity/photoTaxonomy.ts` 中增加一项 `photoSubjectOptions`，然后重新构建 Studio。主体标签用于描述画面元素；地点、日出日落和首页专题分别填写地点、`conditions` 和页面内容，不要继续创建组合分类。

## 关键文件参考

- 通用上传脚本：`scripts/upload-photos.mjs`
- 回填脚本：`scripts/backfill-photo-dimensions.mjs`
- 旧版本 `cms:upload-assets`：scripts/upload-sanity-assets.mjs（按 manifest 上传到已有 photo 文档的 `image.asset`，配合 `cms:seed` 用）
- Studio schema：`sanity/schemaTypes/photo.ts`
- Studio 结构：`sanity/structure.ts`
