# nabetama.com

The source code for nabetama.com (Astro + Cloudflare Pages).

## Getting Started

```sh
git clone git@github.com:nabetama/nabetama.com.git
pnpm install
pnpm dev
```

The dev server starts on http://localhost:4321.

To write a new article, run:

```sh
pnpm write
```

This creates `src/content/posts/yyyy-MM-dd.mdx` (date in Asia/Tokyo). It refuses to overwrite an existing file.

### Frontmatter

| key | required | note |
| --- | --- | --- |
| `title` | yes | |
| `date` | yes | `"yyyy-MM-dd"` |
| `lastModDate` | | shown as 更新日, used for `article:modified_time` and sitemap `lastmod` |
| `description` | | meta description / list summary. If empty, the first ~120 chars of the body are used |
| `tags` | | `["日記"]` |
| `thumbnail` | | OGP image. If omitted, the first image in the body (or the site default) is used |
| `draft` | | `true` hides the post from production builds (still visible in `pnpm dev`) |

Static pages live in `src/content/pages/*.mdx` and are served at `/<file name>/`. Set `lang: en` for non-Japanese pages.

### Embedding X (Twitter) posts

Paste an X post URL on its own line in a post to render it as a lightweight card (upgraded lazily to the official embed when scrolled into view). Running `pnpm dev` or `pnpm build` fetches the post text via oEmbed and updates `src/content/tweets.json` — commit that file together with the article.

### Amazon product cards

Amazon product cards render purely with HTML and CSS (no `<script>`). Paste a Japanese Amazon product URL (`amazon.co.jp` / `www.amazon.co.jp` with `/dp/`, `/gp/product/`, `/gp/aw/d/`, or `/exec/obidos/ASIN/`) or a shortened URL (`link.amazon` — which redirects through `amzlinks.in` — `amzn.to`, or `amzn.asia`) on its own line in a post:

1. **When Creators API credentials (or a cached entry in `src/content/amazon-items.json`) are available**, the URL line is automatically rendered as an `<AmazonCard>` at build time without modifying the MDX source.
2. **When the API is unavailable or fetching fails during `pnpm dev`**, the standalone URL line in `src/content/posts/*.mdx` is automatically rewritten into an `<AmazonCard>` draft so you can fill in `title`, `image`, and `description`:

```mdx
<AmazonCard
  url="https://link.amazon/example"
  title=""
  image=""
  description=""
/>
```

- **Dev-only rewriting**: Source rewriting only runs during `pnpm dev` (never during `pnpm build` or when `CI` is set). In production builds without API access or cache, an unrewritten URL line stays a normal link and the build succeeds.
- **Lines left untouched**: Inline URLs, labeled links (`[title](url)`), links inside lists, blockquotes, frontmatter, or fenced/indented code blocks, and lines not separated by blank lines (or the start/end of the file or frontmatter end) are never rewritten.
- **Later API upgrade**: Once Creators API credentials become available (or a matching entry is cached in `src/content/amazon-items.json`), builds automatically replace `title`, `image`, `imageWidth`, `imageHeight`, `description`, and `asin` on `<AmazonCard>` elements with the API values while keeping `url` as written. If the API is unavailable, the card renders with the manually filled attributes (if `title` is empty, `url` is shown instead and a warning is logged in dev). Elements with an expression `url` (`url={...}`) or spread attributes (`{...props}`) are left untouched.

#### `<AmazonCard>` props

- `url` (required): Amazon product URL (kept as-is, including SiteStripe `https://link.amazon/...` links, affiliate `tag` URLs, or other shortened URLs)
- `title` (optional, recommended): Product title (falls back to `url` when empty)
- `image` (optional): Amazon-hosted product image URL (do not download or commit product images to the repository)
- `imageWidth` / `imageHeight` (optional): Image dimensions
- `description` (optional): Short product summary
- `asin` (optional): 10-character ASIN

#### Enabling Creators API fetching

When API credentials are not set, builds do not resolve shortened URLs over the network either (cached `shortUrls` and `items` entries in `src/content/amazon-items.json` are still used). Links that do not resolve to a product page (such as links to the Amazon homepage) remain normal links rather than becoming cards.

To enable automatic fetching:

1. Create an application and credentials in Amazon Associates Central for the **Creators API** (note: accounts need 10 qualifying sales in the trailing 30 days, and newly created credentials may return `AssociateNotEligible` for up to 48 hours).
2. Set the following four environment variables (locally in `.env.local`, or in Cloudflare Pages project settings with the secret encrypted):
   - `AMAZON_CREATORS_CREDENTIAL_ID`
   - `AMAZON_CREATORS_CREDENTIAL_SECRET`
   - `AMAZON_CREATORS_CREDENTIAL_VERSION`
   - `AMAZON_PARTNER_TAG`
3. Commit `src/content/amazon-items.json` alongside your articles. Only non-volatile metadata (title, short feature summary, image URL and dimensions) is stored — price, availability, and ratings are never fetched or saved. Cached entries older than 24 hours are refreshed on builds where credentials are configured.

## Structure

| path | role |
| --- | --- |
| `src/site.config.ts` | site name, URL, author, navigation, social links |
| `src/lib/posts.ts` | loading posts and deriving data (summary, reading time, OGP image, tags, related / adjacent posts) |
| `src/lib/structured-data.ts` | JSON-LD (WebSite, Person, BlogPosting, BreadcrumbList, CollectionPage) |
| `src/lib/date.ts`, `src/lib/text.ts` | date formatting (Asia/Tokyo), MDX → plain text |
| `src/lib/tweet-embed.ts`, `src/lib/tweet-cache.ts` | Sätteri mdast plugin for X post URLs and oEmbed JSON cache store |
| `src/lib/amazon-embed.ts`, `src/lib/amazon-api.ts`, `src/lib/amazon-cache.ts`, `src/lib/amazon-scaffold.ts` | Sätteri mdast plugin for Amazon URLs, Creators API client, JSON cache store, and dev-only `<AmazonCard>` draft scaffolder |
| `src/content/tweets.json` | cached X post text data committed alongside articles |
| `src/content/amazon-items.json` | cached Amazon product metadata and short-URL map committed alongside articles |
| `src/components/SEO.astro` | meta / OGP / Twitter card / JSON-LD in `<head>` |
| `src/components/mdx/` | components passed to MDX (`<Image>`, `<TweetCard>`, `<AmazonCard>`, lazy `img`, scrollable `table`) |
| `src/layouts/` | `BaseLayout` (all pages), `PostLayout`, `PageLayout`, `ListLayout` |

## E2E (動作確認)

```sh
pnpm e2e               # E2E build (E2E_FIXTURES=1) → preview → UI change detection → Playwright E2E → HTML report (~30 s)
pnpm e2e --skip-build  # reuse dist/ (must be an E2E build)
pnpm e2e --skip-build --update-baseline  # accept detected UI changes (e2e/ui-baseline.json)
pnpm e2e:dist          # static checks on the built dist/ only, no browser (a few seconds)
pnpm e2e:report        # re-render the report (e.g. after writing e2e-report/analysis.json)
```

Set `E2E_PORT` when the default port (4329) is in use; `pnpm e2e` refuses to start on a busy port.
The report is written to `e2e-report/index.html` (screenshots, steps, result, probable cause and fix suggestion for each test case).

The suite does not depend on real articles:

- **Fixture articles** in `e2e/fixtures/content/posts/` are built only when `E2E_FIXTURES=1`, at the same routes and with the same layout as real articles (`/posts/e2e-*/`, `/tags/e2e-*/`). They never appear in the top page, the archive, the tag list, the feed, or the sitemap. Their ids and tags start with `e2e-`. In the E2E build, X posts and Amazon items come only from caches (`e2e/fixtures/*.json`, then `src/content/*.json`), so the build makes no network requests (`pnpm e2e` and CI also set `ASTRO_TELEMETRY_DISABLED=1`).
- **The catalog article** (`e2e-catalog.mdx`) contains an example of every Markdown feature, body CSS rule, and MDX component the site supports. When you add support for new syntax or a new component, add an example there and a test for it.
- **Browser tests** (`e2e/tests/*.spec.ts`) open the fixture articles and one representative page per page type. `ui-inventory.spec.ts` checks that the elements recorded in `e2e/ui-baseline.json` are still present and visible (or hidden) at desktop and mobile widths.
- **Static checks** (`e2e/lib/dist-checks.mjs`, run by `dist.spec.ts` and `pnpm e2e:dist`) read every HTML file in `dist/` without a browser: one h1, image alt, meta tags, broken internal links, tag pages, previous/next and related posts, drafts, OG images. CI runs them on every pull request, including article-only changes.
In Claude Code, `/e2e-check` runs this, analyzes failures, and adds tests for UI / spec changes.
