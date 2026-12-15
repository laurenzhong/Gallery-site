// Keep the camera's calendar date, even when the computer uses another zone.
export function normalizeCaptureTime(raw) {
  const match = typeof raw === "string" && /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/.exec(raw.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const value = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
  const utc = new Date(value + "Z");
  return !Number.isNaN(utc.getTime()) && utc.toISOString().startsWith(value) && year !== "0000" ? value : null;
}

export function validCoordinate(latitude, longitude) {
  return typeof latitude === "number" && Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    typeof longitude === "number" && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

export function parseLocation(value) {
  if (typeof value !== "string") return;
  const match = value.match(/(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)/);
  if (!match) return undefined;
  const first = Number(match[1]);
  const second = Number(match[2]);
  if (validCoordinate(first, second)) return [first, second];
  if (validCoordinate(second, first)) return [second, first];
  return undefined;
}

export function photoCoordinate({ geo, location }) {
  if (typeof geo?.longitude === "number" && validCoordinate(geo.latitude, geo.longitude)) return [geo.latitude, geo.longitude];
  return parseLocation(location);
}
