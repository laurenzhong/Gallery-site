type Data = Record<string, unknown>;
export function documentFields(doc: Data) {
  return Object.fromEntries(Object.entries(doc).filter(([k, v]) => !k.startsWith("_") && v !== undefined));
}
export function snapshot(id: string, source: Data, name: string) {
  const body = JSON.stringify(documentFields(source));
  if (
    !name.trim() ||
    typeof source._type !== "string" ||
    !source._rev ||
    (source._id !== id && source._id !== "drafts." + id)
  )
    throw Error("请先等待文档保存，再填写版本名称。");
  return {
    _id: "drafts.gallery-snapshot-" + crypto.randomUUID(),
    _type: "gallerySnapshot",
    sourceId: id,
    sourceType: source._type,
    sourceRev: source._rev,
    label: name.trim().slice(0, 64),
    body,
  };
}

export type Snapshot = ReturnType<typeof snapshot> & { _createdAt: string };
function references(input: unknown, ids: string[] = []) {
  if (Array.isArray(input)) input.forEach(item => references(item, ids));
  else if (input && typeof input === "object") {
    const ref = (input as Data)._ref;
    if (typeof ref === "string") ids.push(ref);
    else Object.values(input).forEach(child => references(child, ids));
  }
  return ids;
}
export function versionDiff(before: Data, after: Data) {
  const a = references(documentFields(before)),
    b = references(documentFields(after));
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => !k.startsWith("_"));
  const changes = (from: string[], to: string[]) =>
    from.filter((v, i) => from.slice(0, i + 1).filter(x => x === v).length > to.filter(x => x === v).length);
  const added = changes(b, a),
    removed = changes(a, b);
  const shared = (arr: string[], drop: string[]) => {
    const remaining = arr.slice();
    drop.forEach(id => remaining.splice(remaining.lastIndexOf(id), 1));
    return remaining;
  };
  const base = shared(a, removed);
  const moved = shared(b, added).filter((v, i) => base[i] !== v);
  return {
    added,
    removed,
    moved,
    fields: keys.filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k])),
  };
}
export function restoreFields(saved: Snapshot, id: string, current: Data) {
  if (saved.sourceType !== current._type || saved.sourceId !== id) throw Error("快照不属于当前文档。");
  const data = JSON.parse(saved.body);
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    !Object.keys(data).length ||
    Object.keys(data).some(k => !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(k)) ||
    data.pageKey !== current.pageKey
  )
    throw Error("无法识别快照或页面标识不匹配。");
  return { set: data as Data, unset: Object.keys(documentFields(current)).filter(k => !Object.hasOwn(data, k)) };
}
