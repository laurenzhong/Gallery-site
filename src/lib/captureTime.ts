// Keep the camera's calendar date, even when the computer uses another zone.
export function normalizeCaptureTime(raw: unknown) {
  const match = typeof raw === "string" && /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/.exec(raw.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const value = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
  const utc = new Date(value + "Z");
  return !Number.isNaN(utc.getTime()) && utc.toISOString().startsWith(value) && year !== "0000" ? value : null;
}

export function captureDate(tags: Record<string, unknown>) {
  for (const field of ["DateTimeOriginal", "CreateDate", "ModifyDate"]) {
    const raw = tags[field];
    const dateOnly = typeof raw === "string" && /^\d{4}[:-]\d{2}[:-]\d{2}$/.test(raw.trim());
    const time = normalizeCaptureTime(dateOnly ? `${String(raw).trim()}T00:00:00` : raw);
    if (time) return time.slice(0, 10);
  }
}
