import { buildTheme } from "@sanity/ui/theme";
import { isDeepStrictEqual } from "node:util";

// Sanity and @sanity/ui both build the default theme on startup. On mobile,
// mixing the same palette twice takes longer than downloading Studio itself.
// Only optimize the known ESM module in the Studio build. Keep custom themes,
// object identity within each theme and the development server unchanged.
export const studioThemePlugin = {
  name: "gallery-studio-default-colors",
  apply: "build" as const,
  enforce: "pre" as const,
  transform(source: string, id: string) {
    if (!id.replaceAll("\\", "/").endsWith("/@sanity/ui/dist/theme.mjs")) return null;
    const tokens = "const colorTheme = buildColorTheme(config),";
    const colors = "color: renderThemeColorSchemes(colorTheme, config),";
    if (!source.includes(tokens) || !source.includes(colors)) return null;
    const palette = buildTheme().v2?.color;
    if (!palette) return null;
    const json = JSON.stringify(palette);
    if (!isDeepStrictEqual(JSON.parse(json), palette)) return null;
    // Parse a fresh copy per invocation. Do not share mutable color objects
    // between the Studio root and embedded Sanity UI components.
    return {
      code: source
        .replace(tokens, "const colorTheme = config === undefined ? null : buildColorTheme(config),")
        .replace(colors, () =>
          `color: config === undefined ? JSON.parse(${JSON.stringify(json)}) : renderThemeColorSchemes(colorTheme, config),`),
      map: null,
    };
  },
};
