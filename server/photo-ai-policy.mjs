// The website's map setting and consent to send information to a model are
// independent. Never include the raw EXIF location string or coordinates.
export function aiContext(photo) {
  const { geo, location: _location, place, spot, pending, ...context } = photo;
  const level = photo.aiLocation ?? "place";
  const draftLevel = pending ? pending.aiLocation ?? "place" : level;
  const permitted = value => ["place", "exact"].includes(value);
  if (photo.aiEnabled === false || pending?.aiEnabled === false || !permitted(level) || !permitted(draftLevel)) return context;
  const exact = level === "exact" && geo?.visibility === "exact" &&
    (!pending || (draftLevel === "exact" && pending.geo?.visibility === "exact"));
  return {
    ...context, place,
    ...(exact ? { spot } : {}),
  };
}

export function photoChanges(original, current, result) {
  const locks = current.aiLocks ?? {};
  const changes = {};
  if (!locks.tags) {
    const merge = (field, limit) => {
      const live = current[field] ?? [];
      // A tag explicitly removed while inference ran must stay removed.
      const removed = new Set((original[field] ?? []).filter(value => !live.includes(value)));
      const additions = (result[field] ?? []).map(item => item.value).filter(value => !removed.has(value));
      return [...new Set([...live, ...additions])].slice(0, limit);
    };
    changes.subjects = merge("subjects", 5);
    changes.conditions = merge("conditions", 4);
    if (!current.primarySubject && current.primarySubject === original.primarySubject &&
        result.primarySubject && changes.subjects.includes(result.primarySubject)) {
      changes.primarySubject = result.primarySubject;
    }
  }
  const basename = String(current.sourceFilename || "").replace(/\.[^.]+$/, "");
  for (const key of ["title", "altText", "caption"]) {
    if (locks[key] || !result[key] || original[key] !== current[key]) continue;
    if (!current[key] || (key !== "caption" && current[key] === basename)) changes[key] = result[key];
  }
  return changes;
}
