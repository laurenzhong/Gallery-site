import { cmsPublishedPagesQuery, sanityApiVersion, galleryReadQueryUrl, type CmsPageContent } from "./cmsQueries";

const projectId = import.meta.env.VITE_SANITY_PROJECT_ID;
const dataset = import.meta.env.VITE_SANITY_DATASET ?? "production";

export function isSanityConfigured() {
  return Boolean(projectId && dataset);
}

// Share concurrent reads only. Once settled, a new visit checks publication
// and visibility again, even if the last response failed.
const inFlight = new Map<string, Promise<unknown>>();

export function fetchCms<T>(query: string): Promise<T> {
  const active = inFlight.get(query);
  if (active) return active as Promise<T>;
  const request = readCms<T>(query).finally(() => inFlight.delete(query));
  inFlight.set(query, request);
  return request;
}

async function readCms<T>(query: string): Promise<T> {
  if (!isSanityConfigured()) throw new Error("Sanity is not configured");

  const url = import.meta.env.DEV
    ? new URL(`/sanity/v${sanityApiVersion}/data/query/${dataset}`, window.location.origin)
    : new URL(galleryReadQueryUrl(projectId, dataset, query), window.location.origin);
  url.searchParams.set("perspective", "published");
  url.searchParams.set("query", query);
  const post = url.href.length > (import.meta.env.DEV ? 7500 : 11264);
  if (post) url.searchParams.delete("query");
  try {
    const response = await window.fetch(url, post ? {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    } : undefined);
    if (response.ok) {
      const payload = (await response.json()) as { result: T };
      return payload.result;
    }
  } catch {
    // Fall through to the CDN client below.
  }

  try {
    // Keep the SDK's CDN fallback and retries off the successful read path.
    const { createClient } = await import("@sanity/client");
    return await createClient({ projectId, dataset, apiVersion: sanityApiVersion, perspective: "published", useCdn: true }).fetch<T>(query);
  } catch (error) {
    throw new Error(`Sanity request failed: ${error instanceof Error ? error.message : "unknown error"}`);
  }
}

export async function fetchPreloadedCms<T>(query: string): Promise<T> {
  if (import.meta.env.DEV || !projectId) {
    return fetchCms<T>(query);
  }

  // Match the URL and request mode used by the homepage's fetch preloads.
  const response = await window.fetch(galleryReadQueryUrl(projectId, dataset, query));
  if (!response.ok) throw new Error(`Sanity request failed (${response.status})`);
  const { result } = (await response.json()) as { result: T };
  return result;
}

export type PublishedPages = { pages: CmsPageContent[]; storyCoverIds: string[]; independentCoverIds?: string[] };
let publishedPageRequest: Promise<PublishedPages> | undefined;

export function fetchPublishedPages() {
  if (publishedPageRequest) return publishedPageRequest;
  const early = window.__galleryBalconyPages;
  delete window.__galleryBalconyPages;
  const read = () => fetchPreloadedCms<PublishedPages>(cmsPublishedPagesQuery);
  publishedPageRequest = (early ? early.then(result => result ?? read()) : read()).finally(() => {
    publishedPageRequest = undefined;
  });
  return publishedPageRequest;
}

export async function fetchPublishedPageContent() {
  return (await fetchPublishedPages()).pages;
}
