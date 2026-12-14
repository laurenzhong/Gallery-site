# Auto Deploy From Sanity

This project can rebuild automatically when CMS content changes.

The browser reads published Sanity content directly, so ordinary photo and
story edits can appear after a page refresh. A Vercel rebuild is still useful
because it refreshes:

- `public/sitemap.xml`
- `public/robots.txt`
- the static fallback data baked into the JS bundle

## Image dispatcher

Deploy the standalone Worker with `wrangler deploy -c cloudflare/image-dispatch.toml`.
Keep `GALLERY_ACTIONS_TOKEN` (only Gallery-site, Actions read/write) and
`SANITY_WEBHOOK_SECRET` in Worker secrets. Rotate the GitHub token before expiry.
The Worker needs no Bunny, Sanity API, or Vercel credentials.

After testing dispatch, edit the existing Sanity production rebuild webhook
in place. Keep its dataset, create/update/delete events and existing document
types, with drafts and versions disabled. Verify that the live filter also
includes `exhibitionProgram`, `lightClockSettings`, `yearbookSettings`,
`archiveSettings` and `atlasSettings`. A repository update cannot change the
live webhook filter. Set the URL to
`https://queenstown-image-dispatch.3552219514.workers.dev/sanity`, use POST,
set the projection to [publication-event.groq](../cloudflare/publication-event.groq), and use the same signing secret as the
Worker. Leave the AI webhook alone. Do not add a second deploy webhook.

### Footer publication date

The production footer reads `/gallery-update.json` as it comes into view.
The Vercel route forwards this read to the existing dispatcher. The response
contains only `updatedAt`, an ISO timestamp or null. The footer shows its
calendar date in Asia/Shanghai. Edits on the same day share a displayed date.

Use this order when rolling out the change with approval.

1. Deploy the dispatcher from the repository root using the config above.
   Keep the `GALLERY_UPDATE` Durable Object binding, SQLite migration and
   existing secrets. The Worker only reads published Sanity data.
2. Read `https://queenstown-image-dispatch.3552219514.workers.dev/gallery-update.json`
   to initialise the record from the current published catalogue. Previous
   deletions cannot be reconstructed from remaining works.
3. Update the **existing** production document webhook projection as above.
   Keep the published-only scope, filter, three operations and signing secret.
   The before/after fields let a delete, unpublish or hide count even when the
   work has already disappeared from the latest catalogue. Do not include
   titles, story bodies or assets in the payload.
4. Publish the site and compare its `/gallery-update.json` with the Worker.
   On the next authorised CMS change check the delivery log for HTTP 202 and
   confirm the timestamp. Retry failed deliveries using Sanity's message log.
   Exercise destructive scenarios locally with
   `node --test cloudflare/gallery-update.test.mjs cloudflare/image-dispatch.test.mjs src/lib/galleryUpdate.test.mjs`.

The record keeps the latest public change, a digest of visible IDs and
recheck times. Photo visibility and Journal cover placement follow the
published catalogue. Scheduled stories are rechecked when due. A change to
an unrelated setting or a rebuild does not count. Automated edits to a
published work also update its Sanity modification time. Static previews and
the Vite dev server use the current public catalogue only. A direct deploy
hook bypasses event recording and cannot preserve new deletion times.

Signed posts dispatch the image workflow on `master` with a site refresh for
text-only edits too. Sanity should receive 202. A 503 means dispatch was not
confirmed. The Worker checks once a day at 03:00 Beijing time (19:00 UTC)
and skips the check if a publish is queued or running. The daily check
refreshes Vercel only when the release changes.
Both paths appear as `workflow_dispatch` events titled `Gallery images / sanity`
or `Gallery images / cloudflare`. Check successful completion times for
freshness. An unchanged release legitimately leaves `current.json` untouched.

### Production checks

1. Open the delivery log for **Gallery images and production refresh** in
   Sanity after a publication. Check for HTTP 202, then follow the matching
   `Gallery images / sanity` run on GitHub to its Vercel refresh step.
2. Check for `Gallery images / cloudflare` in the workflow history. Cloudflare
   uses the GitHub dispatch API. Filtering for GitHub's native `schedule` event
   will not show these runs. If runs stop, check the Worker's scheduled events,
   token expiration, and the repository variable `GALLERY_IMAGE_PIPELINE_ENABLED`.
3. Keep `GALLERY_IMAGE_DEPLOY_HOOK_URL` in GitHub Actions in sync with the
   `Gallery image refresh` Vercel hook on `master`. A failed refresh can be
   retried using the manual workflow's **Refresh the site** input.

## Direct deploy fallback

To roll back, edit the same webhook to point directly at the current Vercel
deploy hook, remove its signing secret and restore the original projection.
The following setup instructions apply only to that direct route.

```text
Publish in Sanity Studio
-> Sanity webhook fires
-> Vercel Deploy Hook receives a POST
-> Vercel rebuilds gallery-site from GitHub master
-> www.queenstown.top receives the fresh sitemap and fallback data
```

Important: the deploy hook rebuilds the code that is already on GitHub
`master`. Code, styles, local scripts, and local image files must still be
committed and pushed. The webhook only rebuilds; it does not upload local
workspace changes.

## Create The Vercel Deploy Hook

1. Open the Vercel dashboard.
2. Select the `gallery-site` project.
3. Go to `Settings -> Git -> Deploy Hooks`.
4. Create a hook:
   - Name: `Gallery image refresh`
   - Branch: `master`
5. Copy the generated URL.

Store it in `.env.local`:

```env
VERCEL_DEPLOY_HOOK_URL=https://api.vercel.com/v1/integrations/deploy/prj_xxx/yyyyyy
```

Test it manually:

```bash
npm run deploy:trigger
```

## Create Or Update The Sanity Webhook

The following fallback script can replace a webhook. Do not run it to
check an existing dispatcher or to update its filter.

```bash
npm run deploy:webhook
```

It creates or updates a Sanity webhook with this filter:

```groq
_type in ["photo", "story", "siteSettings", "category", "homepageLayout", "photobalconyLayout", "pageLayout", "pageContent", "siteCopy", "exhibitionProgram", "lightClockSettings", "yearbookSettings", "archiveSettings", "atlasSettings"]
```

The webhook posts to `VERCEL_DEPLOY_HOOK_URL` whenever one of those documents is
created, updated, or deleted.

## Verify

1. Publish a small edit in Sanity Studio.
2. Open the Sanity webhook's recent deliveries and confirm it returned a
   successful HTTP status.
3. Open Vercel deployments and confirm a new production deployment appears.
4. After it finishes, check:

```text
https://www.queenstown.top/sitemap.xml
```

## Troubleshooting

- If no Vercel deployment appears, check Sanity webhook delivery logs first.
- If Vercel deploys an older UI, make sure the latest code is committed and
  pushed to GitHub `master`.
- If `npm run deploy:trigger` fails, confirm `VERCEL_DEPLOY_HOOK_URL` is present
  in `.env.local`.
- If `npm run deploy:webhook` fails, confirm `SANITY_WRITE_TOKEN` has permission
  to manage webhooks.
