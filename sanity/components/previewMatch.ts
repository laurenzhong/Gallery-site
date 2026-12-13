// Only resolve existing Studio fields. Never navigate to a path supplied by the iframe.
export function textPaths(doc: unknown, text: string) {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const target = norm(text);
  const matches: string[] = [];
  if (!target) return matches;
  function visit(value: unknown, path: string) {
    if (typeof value === "string" && norm(value) === target) matches.push(path);
    else if (Array.isArray(value))
      value.forEach((row, i) => {
        const key = typeof row?._key === "string" ? `_key==${JSON.stringify(row._key)}` : i;
        visit(row, `${path}[${key}]`);
      });
    else if (value && typeof value === "object")
      for (const [k, v] of Object.entries(value))
        if (/^[a-z][a-zA-Z0-9_]*$/.test(k) && !["pageKey", "id", "slotKey"].includes(k))
          visit(v, path ? path + "." + k : k);
  }
  visit(doc, "");
  return matches;
}
