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

Amazon product cards render purely with HTML and CSS (no `<script>`). There are two ways to embed them; manual `<AmazonCard>` is the primary approach because Creators API access requires qualifying Associate sales.

#### Manual usage (recommended, no API required)

```mdx
<AmazonCard
  url="https://www.amazon.co.jp/dp/B000000000?tag=your-tag-22"
  title="Product Name"
  image="https://m.media-amazon.com/images/I/example.jpg"
  description="Short summary of the product."
/>
```

- `url` (required): Amazon product URL (kept as-is, including affiliate `tag` or shortened URL)
- `title` (required): Product title
- `image` (optional): Amazon-hosted product image URL (do not download or commit product images to the repository)
- `imageWidth` / `imageHeight` (optional): Image dimensions
- `description` (optional): Short product summary
- `asin` (optional): 10-character ASIN

#### Automatic conversion (optional, via Creators API)

Pasting a Japanese Amazon product URL (`amazon.co.jp` / `www.amazon.co.jp` with `/dp/`, `/gp/product/`, `/gp/aw/d/`, or `/exec/obidos/ASIN/`, or a shortened `amzn.to` / `amzn.asia` URL) on its own line in a top-level paragraph converts it into an `<AmazonCard>` at build time. Inline links, labeled links (`[title](url)`), and links inside lists or blockquotes are left untouched. When API credentials are not set or fetching fails, the build succeeds and the URL remains a normal link.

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
| `src/lib/amazon-embed.ts`, `src/lib/amazon-api.ts`, `src/lib/amazon-cache.ts` | Sätteri mdast plugin for Amazon URLs, Creators API client, and JSON cache store |
| `src/content/tweets.json` | cached X post text data committed alongside articles |
| `src/content/amazon-items.json` | cached Amazon product metadata and short-URL map committed alongside articles |
| `src/components/SEO.astro` | meta / OGP / Twitter card / JSON-LD in `<head>` |
| `src/components/mdx/` | components passed to MDX (`<Image>`, `<TweetCard>`, `<AmazonCard>`, lazy `img`, scrollable `table`) |
| `src/layouts/` | `BaseLayout` (all pages), `PostLayout`, `PageLayout`, `ListLayout` |

## E2E (動作確認)

```sh
pnpm e2e               # build → preview → UI change detection → Playwright E2E → HTML report
pnpm e2e --skip-build  # reuse dist/
pnpm e2e --skip-build --update-baseline  # accept detected UI changes (e2e/ui-baseline.json)
pnpm e2e:report        # re-render the report (e.g. after writing e2e-report/analysis.json)
```

The report is written to `e2e-report/index.html` (screenshots, steps, result, probable cause and fix suggestion for each test case).
Tests are in `e2e/tests/`; `e2e/tests/generated/` is regenerated from the UI inventory on every run.
In Claude Code, `/e2e-check` runs this, analyzes failures, and adds tests for UI / spec changes.
