export function previewRule(asset: string, bytes: string): string;
export function homePreviewSheet(
  previews: Record<string, string>,
): { fileName: string; source: string } | undefined;
