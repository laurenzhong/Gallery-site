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
in place. Keep its dataset, create/update/delete events and document filter,
with drafts and versions disabled. Set the URL to
`https://queenstown-image-dispatch.3552219514.workers.dev/sanity`, use POST,
set the projection to `{_id, _type}`, and use the same signing secret as the
Worker. Leave the AI webhook alone. Do not add a second deploy webhook.

Signed posts dispatch the image workflow on `master` with a site refresh for
text-only edits too. Sanity should receive 202. A 503 means dispatch was not
confirmed. The Worker checks every hour at :12 and :42 and skips a tick if a
publish is pending. These checks refresh Vercel only on a changed release.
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
3. The local Codex alert checks GitHub's latest successful completion every
   half hour and warns after two hours. It depends on the host being online.
   The Worker and GitHub job run independently of that host.
4. Keep `GALLERY_IMAGE_DEPLOY_HOOK_URL` in GitHub Actions in sync with the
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

The repository includes a setup script:

```bash
npm run deploy:webhook
```

It creates or updates a Sanity webhook with this filter:

```groq
_type in ["photo", "story", "siteSettings", "category", "homepageLayout", "photobalconyLayout", "pageLayout", "pageContent", "siteCopy"]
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
