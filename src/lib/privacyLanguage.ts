export type NoticeLanguage = "en" | "zh";

export function privacyLanguage(query: URLSearchParams, preferred: string): NoticeLanguage {
  const requested = query.get("lang");
  if (requested === "en" || requested === "zh") return requested;
  return preferred.startsWith("zh") ? "zh" : "en";
}
