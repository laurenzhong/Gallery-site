import { latestPublication, readPublication } from "../src/lib/publicationActivity.ts";
import { storyPublicationIndex, storyPublicationRow } from "../src/lib/storyPublication.ts";

const affectsPublication = new Set(["photo", "story", "category", "siteSettings", "pageContent", "homepageLayout", "photobalconyLayout"]);

function instance(env) {
  const namespace = env.GALLERY_UPDATE;
  return namespace.get(namespace.idFromName("zj2ik922/production"));
}

export async function recordPublication(env, event, signedAt, transactionTime) {
  if (!affectsPublication.has(event?._type) || !event._id || /^(drafts|versions)\./.test(event._id)) return;
  // A delete has no after()._updatedAt. A delivery retried tomorrow still
  // belongs to the original transaction, not to the new signature's date.
  const transaction = /^\d{13}$/.test(transactionTime) ? Number(transactionTime) : Date.parse(transactionTime);
  const projected = Date.parse(event.changedAt);
  const at = [transaction, projected, signedAt].find(t => t > 0 && t <= signedAt + 1000);
  const response = await instance(env).fetch("https://internal/event", {
    method: "POST", body: JSON.stringify({ ...event, at }),
  });
  if (!response.ok) throw new Error("Publication date not recorded");
}

export async function publicationResponse(env) {
  try {
    return await instance(env).fetch("https://internal/date");
  } catch {
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

function wasOrIsPublic(event, context) {
  return [event.before, event.after].some(item => {
    if (!item) return false;
    if (event._type === "photo") return item.visible === true;
    if (event._type !== "story") return false;
    return storyPublicationRow({ ...item, id: event._id, title: item.hasTitle ? "present" : "" }, context, event.at).visible;
  });
}

async function membership(ids) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(ids.sort())));
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}

// A snapshot alone loses deletes. Keep the highest observed public event time,
// plus a membership digest for indirect changes such as hiding a category.
export async function publicationState(snapshot, previous, event, now) {
  const { rows, context } = storyPublicationIndex(snapshot, true, now);
  const stories = rows.filter(row => row.visible);
  const photos = snapshot.photos.filter(photo => photo.src && photo.filename);
  const photoIds = photos.map(p => p.id);
  const ids = [...photoIds, ...stories.map(s => s.id)];
  const members = await membership(ids);
  // Compare at the old snapshot's time: a scheduled story becoming visible
  // between reads is not a change made by an unrelated settings transaction.
  const indirect = event && event._type !== "photo" && event._type !== "story";
  let visibilityChanged = false;
  if (event && previous && members !== previous.members && (indirect || event.before === undefined)) {
    const earlier = stories.filter(s => !s.publishedAt || Date.parse(s.publishedAt) <= previous.checkedAt);
    visibilityChanged = previous.members !== await membership([...photoIds, ...earlier.map(s => s.id)]);
  }
  const changed = event && (wasOrIsPublic(event, context) || visibilityChanged ||
    // Also support the original {_id, _type} projection during rollout.
    (event.before === undefined && ids.includes(event._id)));
  const latest = Math.max(previous?.latest ?? 0, latestPublication(photos, stories, now), changed ? event.at : 0);
  // Scheduled stories can go live without a second CMS event.
  let refreshAt = now + 3600_000;
  for (const row of rows) {
    const at = Date.parse(row.publishedAt);
    if (row.status === "scheduled" && at > now) refreshAt = Math.min(refreshAt, at);
  }
  return { latest, members, refreshAt, checkedAt: now };
}

export class GalleryUpdate {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async fetch(request) {
    const event = request.method === "POST" ? await request.json() : null;
    // Serialise the read and write across cold starts and simultaneous events.
    return this.ctx.blockConcurrencyWhile(async () => {
      const previous = await this.ctx.storage.get("publication");
      let state = previous;
      if (event || !previous || previous.refreshAt <= Date.now()) {
        const snapshot = await readPublication("zj2ik922", "production").catch(error => {
          if (event || !previous) throw error;
          return null;
        });
        if (snapshot) {
          state = await publicationState(snapshot, previous, event, Date.now());
          await this.ctx.storage.put("publication", state);
        }
      }
      if (event) return new Response(null, { status: 204 });
      return Response.json({ updatedAt: state.latest ? new Date(state.latest).toISOString() : null },
        { headers: { "Cache-Control": "no-store" } });
    });
  }
}
