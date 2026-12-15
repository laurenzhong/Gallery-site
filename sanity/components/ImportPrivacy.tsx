import type { ImportOptions, MapVisibility } from "./importPolicy";

export function MapPrecision({ value, change }: { value: MapVisibility; change: (value: MapVisibility) => void }) {
  return (
    <label>网站地图精度
      <select value={value} onChange={(e) => change(e.target.value as MapVisibility)}>
        <option value="private">不在地图显示</option>
        <option value="approximate">近似区域 · 两位小数</option>
        <option value="exact">精确位置</option>
      </select>
    </label>
  );
}

export function ImportPrivacy({ options, setOptions, disabled, videoCount, generateStory, setGenerateStory,
  prompt, setPrompt }: {
  options: ImportOptions; setOptions: (next: ImportOptions) => void; disabled: boolean; videoCount: number;
  generateStory: boolean; setGenerateStory: (value: boolean) => void;
  prompt: string; setPrompt: (value: string) => void;
}) {
  return (
    <fieldset className="gallery-import-settings" disabled={disabled}>
      <legend>本批次的公开范围和处理方式</legend>
      <div className="gallery-import-row">
        <label>照片入库后
          <select value={options.isHidden ? "hidden" : "public"}
            onChange={(event) => setOptions({ ...options, isHidden: event.target.value === "hidden" })}>
            <option value="hidden">先隐藏，选片后再公开</option>
            <option value="public">允许网站展示</option>
          </select>
        </label>
        <MapPrecision value={options.visibility} change={(visibility) => setOptions({ ...options, visibility,
          aiLocation: visibility !== "exact" && options.aiLocation === "exact" ? "place" : options.aiLocation })} />
      </div>
      <small>设置控制网站展示。原文件和拍摄信息会存入 Sanity，原图可能含 GPS。敏感照片请先在本地移除定位信息。</small>
      {videoCount > 0 && (
        <label>
          <input type="checkbox" checked={options.audio}
            onChange={(event) => setOptions({ ...options, audio: event.target.checked })} />
          保留 {videoCount} 段实况视频的原声
          <small>{options.audio ? "请检查录音内容，视频文件将包含原声。" : "上传前会移除音轨，不影响本机原件。"}</small>
        </label>
      )}
      <label>
        <input type="checkbox" checked={options.aiEnabled}
          onChange={(event) => setOptions({ ...options, aiEnabled: event.target.checked, suggestLocations: event.target.checked })} />
        允许 AI 生成照片名称、说明、标签和封面焦点
      </label>
      {options.aiEnabled && <>
        <small>模型服务会收到照片缩略图、标题、拍摄参数和填写的提示词。请检查文字是否包含敏感信息。</small>
        <label>
          <input type="checkbox" checked={options.suggestLocations}
            onChange={event => setOptions({ ...options, suggestLocations: event.target.checked })} />
          为没有位置的照片自动生成定位建议
          <small>此项会额外调用模型，可能产生费用。仅发送去除元数据的缩略图。CMS 按拍摄时间比对已定位照片，不向模型发送参考照片或坐标。建议在「照片地图」确认后生效。</small>
        </label>
        <label>提供给 AI 的位置
          <select value={options.aiLocation} onChange={(event) =>
            setOptions({ ...options, aiLocation: event.target.value as ImportOptions["aiLocation"] })}>
            <option value="none">不提供位置</option>
            <option value="place">仅地点标签</option>
            {options.visibility === "exact" && <option value="exact">地点标签和具体拍摄点</option>}
          </select>
        </label>
        <label>
          <input type="checkbox" checked={generateStory} onChange={(event) => setGenerateStory(event.target.checked)} />
          每张照片生成一篇第一人称手记草稿
        </label>
        {generateStory && <label>手记提示词（可选）
          <textarea rows={3} maxLength={1000} value={prompt} onChange={(event) => setPrompt(event.target.value)}
            placeholder="例如，记下沿海徒步时等待光线的过程。草稿需在「手记」中审阅后发布。" />
        </label>}
      </>}
    </fieldset>
  );
}
