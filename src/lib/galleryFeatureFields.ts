export type Fields = Record<string, unknown>;
export const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
export const objects = (value: unknown) => list(value).filter((item): item is Fields => !!item && typeof item === "object");
export const text = (value: unknown, fallback = "") => typeof value === "string" && value.trim() || fallback;
export const photoHash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{40}$/.test(value) ? value : undefined;
export const hashes = (value: unknown) => [...new Set(list(value).flatMap(item => photoHash(item) ?? []))];
