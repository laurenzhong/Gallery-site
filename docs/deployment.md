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

## Vercel Environment Variables

Set the public frontend variables:

```text
VITE_SANITY_PROJECT_ID=zj2ik922
VITE_SANITY_DATASET=production
```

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

### Homepage HTML caching and hero warm-up

The static page routes (`/`, `/photography`, `/about`, `/privacy`, `/photos/*`)
send `Cache-Control: public, max-age=60, stale-while-revalidate=60`. A returning
visitor can reuse the document for one minute without a conditional request; the
edge keeps serving it while it refreshes. The trade-off is that a browser can
hold a document for up to two minutes across a deploy, so its hashed asset URLs
may briefly miss. Deploys are manual and infrequent, so the one-minute window is
accepted; shorten `max-age` in `vercel.json` if that changes.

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

Before pushing:

```bash
npm run lint
npm run build
npm run cms:status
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
