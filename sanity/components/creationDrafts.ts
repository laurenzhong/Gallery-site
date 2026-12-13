export type Proposal = {
  title: string;
  english?: string;
  excerpt: string;
  cover: string;
  model?: string;
  body?: string[];
  photos?: string[];
  chapters?: { _key: string; title: string; frames: string[] }[];
};
export type CreationJob = {
  _id: string;
  _rev: string;
  _updatedAt: string;
  runId: string;
  status: string;
  mode: "story" | "exhibition";
  prompt: string;
  ids: string[];
  revisions?: string[];
  proposal?: string;
  target?: string;
};
export type Candidate = {
  _id: string;
  _rev: string;
  title: string;
  src: string;
  hash: string;
  date?: string;
  time?: string;
  place?: string;
  subjects?: string[];
  conditions?: string[];
  caption?: string;
  rating?: number;
};
export function creationExpired(item: { status: string; _updatedAt: string }, now = Date.now()) {
  return ["queued", "processing"].includes(item.status) && now - Date.parse(item._updatedAt) > 180000;
}
export function remainingCandidates(catalog: Candidate[], ids: string[], ranked: Candidate[]) {
  const selected = new Set(catalog.filter(p => ids.includes(p._id)).map(p => p.hash));
  return ranked.filter(p => !selected.has(p.hash));
}
export function rankCandidates(catalog: Candidate[], theme: string) {
  const words = theme
    .toLowerCase()
    .split(/[\s,，。；]+/)
    .filter(Boolean);
  const score = (p: Candidate) => {
    const hay = [p.title, p.place, p.caption, ...(p.subjects || []), ...(p.conditions || [])]
      .join(" ")
      .toLowerCase();
    return words.filter(w => hay.includes(w)).length * 10 + (p.rating || 0);
  };
  const seen = new Set<string>();
  return catalog
    .slice()
    .sort((a, b) => score(b) - score(a))
    .filter(p => {
      if (!p.hash || seen.has(p.hash)) return false;
      seen.add(p.hash);
      return true;
    });
}

const ref = (id: string, key?: string) => ({ _type: "reference", _ref: id, ...(key ? { _key: key } : {}) });
export function makeStory(job: CreationJob, p: Proposal) {
  if (!p.body?.length || !job.ids.includes(p.cover)) throw Error("手记内容不完整。");
  const id = "series-" + job.runId;
  return {
    _id: "drafts." + id,
    _type: "story",
    title: p.title,
    excerpt: p.excerpt,
    slug: { _type: "slug", current: id },
    coverPhoto: ref(p.cover),
    relatedPhotos: job.ids.filter(v => v !== p.cover).map((v, i) => ref(v, "p" + i)),
    body: p.body.map((text, i) => ({
      _type: "block",
      _key: "b" + i,
      style: "normal",
      markDefs: [],
      children: [{ _type: "span", _key: "t" + i, text, marks: [] }],
    })),
    aiGenerated: true,
    aiModel: p.model,
    sourcePhoto: ref(p.cover),
    isHidden: false,
    independent: false,
  };
}
export function makeEdition(job: CreationJob, p: Proposal) {
  if (!p.chapters?.length || !job.ids.includes(p.cover)) throw Error("展览内容不完整。");
  const id = "show-" + job.runId;
  const used = new Set<string>();
  return {
    _type: "exhibitionEdition",
    _key: id,
    id,
    name: p.title,
    title: p.english,
    introduction: p.excerpt,
    sound: "surf",
    isHidden: true,
    cover: ref(p.cover),
    chapters: p.chapters.map((c, i) => ({
      _type: "exhibitionChapter",
      _key: "c" + i,
      title: c.title,
      frames: c.frames.map((v, k) => {
        if (!job.ids.includes(v) || used.has(v)) throw Error("展览选片重复或已变化。");
        used.add(v);
        return ref(v, "f" + i + "-" + k);
      }),
    })),
  };
}
