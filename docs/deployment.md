# Deployment

## Recommended Setup

Use GitHub for source control and Vercel for hosting.

```text
GitHub  -> code and history
Vercel  -> frontend deployment
Sanity  -> CMS content and image assets
```

## Vercel Settings

Vercel should detect this as a Vite project.

| Setting | Value |
| --- | --- |
| Framework Preset | Vite |
| Build Command | `npm run build` |
| Output Directory | `dist` |
| Install Command | `npm install` |

Before a release, run [the release checks](performance-release.md) using the
same content mode and image release as the deployment. Keep the hosted build
command as `npm run build` so the homepage and bundle checks in `postbuild`
also run on CMS-triggered rebuilds.

## Vercel Environment Variables

Set the public frontend variables:

```text
VITE_SANITY_PROJECT_ID=zj2ik922
VITE_SANITY_DATASET=production
```

### Published image pipeline

The **Publish gallery images to Bunny** GitHub Actions workflow prepares homepage,
Photobalcony, Archive, and lightbox variants from published Sanity assets. It
verifies new uploads in the public `queenstown-gallery` Storage zone, verifies
that the CDN can serve the release, then updates the active manifest. Code
deployments read one release manifest. EXIF inspection is part of the image job,
and the site build reads public archive metadata.

1. Configure `BUNNY_GALLERY_STORAGE_KEY` in GitHub Actions secrets with the
   password for the public `queenstown-gallery` Storage zone. The private
   originals archive uses a different key. Set the repository variable
   `GALLERY_IMAGE_PAGE_CONTENT_MODE=stable` only when the site's
   `VITE_PAGE_CONTENT_MODE` is `stable`.
2. Run the workflow once on `master`. For an initial run before merging, run
   `npm run images:build` locally and pass its output directory to
   `npm run images:publish -- <directory>` with the public Storage key in the
   environment. The new CDN namespace is `/gallery-images/v1/`, which uses the
   default Storage origin. Keep the legacy routes during the rollout.
3. Use the printed release ID as `GALLERY_IMAGE_RELEASE` for a Vercel Preview.
   Verify the homepage cover, Archive, Photobalcony, Journal and story covers,
   and a lightbox at desktop and mobile widths. Confirm that the build has no
   `dist/assets/prints-v1` and that responsive Sanity images work for new
   content and on CDN failures.
4. Set `GALLERY_IMAGE_RELEASE=latest` for production after Preview passes. For
   the first production deployment, disable **Use existing Build Cache** so
   Vercel drops the old encoded photo cache. The repository variable
   `GALLERY_IMAGE_PIPELINE_ENABLED=1` enables automated processing.
   Set `GALLERY_IMAGE_DEPLOY_HOOK_URL` in GitHub Actions to the production
   Vercel deploy hook for `master`. Configure [Cloudflare and Sanity](auto-deploy.md#image-dispatcher)
   to dispatch this workflow. Sanity publications refresh the site even if
   only text changed. The daily 03:00 Beijing time check refreshes the site
   only when the manifest changes.
   The workflow's **Refresh the site** input retries a metadata refresh.

On rollback, pin `GALLERY_IMAGE_RELEASE` to the previous verified ID and
redeploy. With no release selected, the site uses Sanity's responsive delivery.
New photos and missing renditions use Sanity until the new manifest reaches the
site. Stable image paths are immutable, so a changed encoding recipe for an
existing filename needs a new namespace version.

### Public photo delivery

Deploy the Worker with `wrangler deploy --config cloudflare/wrangler.toml`
before promoting a production build that uses it. The Worker serves the
`/gallery-v1/` route on `img.queenstown.top` and copies existing static photo
files into the R2 bucket as they are requested. Published Sanity image URLs
keep their rendition parameters and are cached at the edge. Studio previews
use their original image delivery. The public site retries failed CDN images
through the original website URLs, including responsive cover sources.

Once the site build is live, run `node scripts/warm-gallery-images.mjs` to
populate R2 and check the static photo bytes against the live build manifest.

### Homepage hero warm-up

Every deploy creates new content-hashed cover files, so the first visitor pays
the CDN pull from origin. After the deployment is healthy, run:

```bash
npm run warm:home
```

The script reads the live homepage, finds both hero `<link rel="preload"
as="image">` declarations, and requests every `imagesrcset` candidate twice. It
reports the edge-cache state (`MISS -> HIT`) and TTFB for each rendition, and
exits non-zero if a file fails. Use `--href-only` to fetch just the two primary
candidates, or `--dry-run` to list the URLs without fetching. Run it from a
network close to the audience so the same CDN point of presence is warmed.


Builds use the main site by default. Set `VITE_GALLERY_IMAGE_CDN=1` and rebuild
to opt in to the Worker. Clear the variable and redeploy to roll back the
public photo URLs.

### Sanity original photo archive

The [archive workflow](../.github/workflows/archive-sanity-originals.yml) checks the
production Sanity image inventory every 15 minutes and copies missing originals
to `raw-private/` in the Bunny Storage zone `queenstown-gallery-originals`.
Each copy is checked against the Sanity file size and SHA-1 before upload and
again after reading it back from Bunny. The upload also supplies a SHA-256
checksum to Bunny. The job keeps archived files when they are removed from Sanity.

Set the GitHub Actions secrets `SANITY_ORIGINALS_READ_TOKEN` to a Sanity Viewer
token and `BUNNY_ORIGINALS_STORAGE_KEY` to the read/write password for the private
Bunny Storage zone. Use **Run workflow** on `master` to check the archive
immediately. The run summary reports the checked, archived, already present,
and failed counts. A later run checks the full inventory again, including files
missed while a service was unavailable.

### Production map tiles

The map uses the configured provider first and keeps the built-in OSM/Esri
sources as a fallback. To use a different tile provider, set these public
variables in the Vercel Production environment:

```text
VITE_MAP_TILE_URL=https://tiles.example.com/{z}/{x}/{y}.png
VITE_MAP_TILE_ATTRIBUTION=© Map provider
VITE_MAP_TILE_MAX_NATIVE_ZOOM=18
```

Use a provider whose terms allow the site's expected traffic, and keep its
attribution visible. A provider URL is public data; it does not belong in a
secret variable. With these values blank, the site uses the built-in
OSM/Esri sources in production, preview, and local builds.

The public site reads Sanity without a token. The optional AI worker and iPhone Live Photo uploader use `SANITY_WRITE_TOKEN` on the server. Configure it as a server-side Vercel variable when enabling those features. See `ios/README.md` for uploader setup.

## Sanity CORS

After Vercel creates a production URL, add it to Sanity CORS:

```bash
npx sanity cors add https://your-vercel-domain.vercel.app --no-credentials
```

For Vercel Preview deployments, allow the project-specific deployment host
pattern so each new Preview URL can read published content:

```bash
npx sanity cors add "https://gallery-site-*.zjk159357s-projects.vercel.app" --no-credentials
```

If a custom domain is added later, add that too:

```bash
npx sanity cors add https://your-custom-domain.com --no-credentials
```

Current local development origins:

```text
http://127.0.0.1:5174
http://localhost:5174
http://127.0.0.1:3333
http://localhost:3333
```

## Git Safety

The repo ignores:

- `.env.local`
- `dist/`
- `dist-studio/`
- `public/photos/`
- `sanity/seed/generated/`
- the source photo category folders and `public/hero/`

This keeps local tokens, generated builds, source photos, synced public photos, and migration output out of Git. Upload source photos to Sanity, then deploy the public code repository with `VITE_SANITY_PROJECT_ID` and `VITE_SANITY_DATASET` configured. Production reads the published Sanity image assets.

## Production Verification

Before pushing, run the [release checks](performance-release.md).

```bash
npm run verify:release
```

Expected CMS status:

```text
photos: current Sanity dataset count
photosWithImages: same as photos
pageLayouts: 2
siteCopy: 1
Status: ready
```

After deploy, open the Vercel URL and confirm the site loads. The local dev-only `CMS · 73` badge does not appear in production builds.
