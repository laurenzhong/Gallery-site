import type { SlugOptions } from "sanity";

export const mapRouteSlugMaxLength = 96;

export const mapRouteSlugOptions = {
  source: "title",
  maxLength: mapRouteSlugMaxLength,
  async slugify(title, _type, { parent }) {
    const { routeSlugFromTitle } = await import("./components/MapRouteSlugInput");
    return routeSlugFromTitle(title, "_id" in parent ? parent._id : undefined);
  },
} satisfies SlugOptions;
