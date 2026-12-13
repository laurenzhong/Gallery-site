export type SiteBuild = { builtAt: string; production: boolean; images: number; stories: number; pages: number };
export type Step = { state: string; started?: string; ended?: string };
export type Workflow = Step & { created?: string; cms: boolean; images?: Step; refresh?: Step };

const states: Record<string, string> = {
  queued: "排队中", requested: "已排队", waiting: "等待中", pending: "等待中", in_progress: "处理中",
  success: "成功", failure: "失败", cancelled: "已取消", timed_out: "超时", action_required: "等待人工处理",
  skipped: "已跳过", neutral: "未判定", stale: "已过期", startup_failure: "启动失败",
};
export function stepLabel(step?: Step) {
  return step && Object.hasOwn(states, step.state) ? states[step.state] : "未获取步骤状态";
}
export function validBuild(value?: Partial<SiteBuild>): value is SiteBuild {
  return !!value && typeof value.builtAt === "string" && Number.isFinite(Date.parse(value.builtAt)) &&
    typeof value.production === "boolean" && [value.images, value.pages, value.stories].every(n =>
      typeof n === "number" && Number.isSafeInteger(n) && n >= 0);
}

export function buildStatus(build: SiteBuild | undefined, latest: string | undefined, visible: number, cms?: Workflow) {
  if (!build) return "当前站点未提供可验证的构建记录，无法判断刷新是否生效。";
  if (!build.production) return "当前为本地或预览构建，无法据此确认线上状态。";
  const content = Date.parse(latest ?? ""), built = Date.parse(build.builtAt);
  const requested = cms?.refresh?.state === "success" ? Date.parse(cms.refresh.ended ?? "") : NaN;
  const notes = [];
  if (requested > built) notes.push("最近的 CMS 刷新请求已成功，尚未看到之后的线上构建。");
  else if (content > built) notes.push("已发布内容比静态构建新，静态页面可能尚未更新。");
  else if (!Number.isFinite(content)) notes.push("缺少内容时间，无法比较更新进度。");
  else notes.push("线上构建时间已覆盖最近的内容写入。");
  if (build.stories !== visible) notes.push("站点地图含 " + build.stories + " 篇手记，当前可见 " + visible + " 篇，请核对。");
  return notes.join("");
}
