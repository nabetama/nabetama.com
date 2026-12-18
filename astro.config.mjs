import { existsSync, readdirSync, readFileSync } from "node:fs";
import { satteri } from "@astrojs/markdown-satteri";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { createAmazonApi } from "./src/lib/amazon-api.ts";
import { createAmazonStore } from "./src/lib/amazon-cache.ts";
import { amazonEmbedPlugin } from "./src/lib/amazon-embed.ts";
import { createAmazonScaffolder } from "./src/lib/amazon-scaffold.ts";
import { E2E_FIXTURES } from "./src/lib/e2e-fixtures.ts";
import { createTweetStore } from "./src/lib/tweet-cache.ts";
import { tweetEmbedPlugin } from "./src/lib/tweet-embed.ts";
import { MIN_POSTS_FOR_INDEXED_TAG } from "./src/site.config.ts";

// E2E のビルドは API の認証情報を使わず、ネットワークにも出ない (下の createEmbedStores)
if (!E2E_FIXTURES && existsSync(".env.local")) {
  process.loadEnvFile(".env.local");
}

function createConfiguredAmazonApi() {
  const credentialId = process.env.AMAZON_CREATORS_CREDENTIAL_ID?.trim();
  const credentialSecret =
    process.env.AMAZON_CREATORS_CREDENTIAL_SECRET?.trim();
  const credentialVersion =
    process.env.AMAZON_CREATORS_CREDENTIAL_VERSION?.trim();
  const partnerTag = process.env.AMAZON_PARTNER_TAG?.trim();
  if (!credentialId || !credentialSecret || !credentialVersion || !partnerTag) {
    return undefined;
  }
  return createAmazonApi({
    credentials: {
      credentialId,
      credentialSecret,
      credentialVersion,
      partnerTag,
    },
  });
}

const TWEET_CACHE = "./src/content/tweets.json";
const AMAZON_CACHE = "./src/content/amazon-items.json";

/** 先に登録したストアから順に引き、最初に見つかった値を返す。 */
function firstHit(...stores) {
  return {
    async get(...args) {
      for (const store of stores) {
        const hit = await store.get(...args);
        if (hit) return hit;
      }
      return null;
    },
  };
}

/**
 * ポストと Amazon の情報を引くストア。
 * E2E のビルドでは、フィクスチャのキャッシュ (e2e/fixtures/) → 本物のキャッシュの順に引き、ネットワークには出ない。
 * キャッシュに無いポストは、取得に失敗したときと同じく普通のリンクのまま残る。
 */
function createEmbedStores() {
  if (!E2E_FIXTURES) {
    return {
      tweets: createTweetStore({ cachePath: TWEET_CACHE }),
      amazon: createAmazonStore({
        cachePath: AMAZON_CACHE,
        api: createConfiguredAmazonApi(),
      }),
    };
  }
  const offline = () => {
    throw new Error("E2E のビルドではネットワークに出ない");
  };
  return {
    tweets: firstHit(
      createTweetStore({
        cachePath: "./e2e/fixtures/tweets.json",
        fetch: offline,
        warn: () => {},
      }),
      createTweetStore({ cachePath: TWEET_CACHE, fetch: offline }),
    ),
    amazon: firstHit(
      createAmazonStore({ cachePath: "./e2e/fixtures/amazon-items.json" }),
      createAmazonStore({ cachePath: AMAZON_CACHE }),
    ),
  };
}

const SITE_URL = "https://nabetama.com";
const POSTS_DIR = "./src/content/posts";

/** 記事ファイルのフロントマター (draft の記事を除く)。 */
function readFrontmatters() {
  return readdirSync(POSTS_DIR)
    .filter((file) => file.endsWith(".mdx"))
    .map((file) => ({
      id: file.replace(/\.mdx$/, ""),
      fm: readFileSync(`${POSTS_DIR}/${file}`, "utf8").split("---")[1] ?? "",
    }))
    .filter(({ fm }) => !/^draft:\s*true/m.test(fm));
}

/** sitemap から外すタグページ (記事数が MIN_POSTS_FOR_INDEXED_TAG 未満のもの) の URL。 */
function thinTagUrls() {
  const counts = new Map();
  for (const { fm } of readFrontmatters()) {
    const line = fm.match(/^tags:\s*(\[.*\])\s*$/m)?.[1];
    for (const tag of line ? JSON.parse(line) : []) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return new Set(
    [...counts]
      .filter(([, n]) => n < MIN_POSTS_FOR_INDEXED_TAG)
      .map(([tag]) => new URL(`/tags/${tag}/`, SITE_URL).href),
  );
}

/**
 * sitemap の lastmod に使う、記事 URL ごとの最終更新日。
 * 設定ファイルからはコンテンツコレクションを読めないため、フロントマターの日付だけを直接読む。
 */
function postLastmods() {
  const map = new Map();
  for (const { id, fm } of readFrontmatters()) {
    const pick = (key) =>
      fm.match(new RegExp(`^${key}:\\s*["']?(\\d{4}-\\d{2}-\\d{2})`, "m"))?.[1];
    const date = pick("lastModDate") ?? pick("date");
    if (date) map.set(`${SITE_URL}/posts/${id}/`, date);
  }
  return map;
}

/** E2E 専用の記事とタグのページ。E2E のビルドでも sitemap には載せない。 */
const isFixtureUrl = (page) =>
  /^\/(posts|tags)\/e2e-/.test(new URL(page).pathname);

const embedStores = createEmbedStores();
const lastmods = postLastmods();
const thinTags = thinTagUrls();

let isDev = false;
const amazonScaffolder = createAmazonScaffolder({
  postsDir: POSTS_DIR,
  enabled: () => isDev && !process.env.CI,
});

export default defineConfig({
  site: SITE_URL,
  output: "static",
  // リンクにカーソルを合わせた時点で遷移先を先読みし、ページ遷移を速くする
  prefetch: { prefetchAll: true, defaultStrategy: "hover" },
  // CSS は約 10KB と小さいため HTML に埋め込み、描画を止めるリクエストを 1 本減らす
  build: { inlineStylesheets: "always" },
  // コメントの文字色が背景とのコントラスト比 4.5:1 を満たすテーマ (github-dark は約 3:1)
  // ポスト URL・Amazon 商品 URL だけの段落をカードに変換する mdast プラグインを Sätteri に渡す
  markdown: {
    shikiConfig: { theme: "github-dark-default" },
    processor: satteri({
      mdastPlugins: [
        tweetEmbedPlugin({ store: embedStores.tweets }),
        amazonEmbedPlugin({
          store: embedStores.amazon,
          onMissing: ({ url, fileURL }) =>
            amazonScaffolder.scaffold(fileURL, url),
        }),
      ],
    }),
  },
  integrations: [
    {
      name: "amazon-card-scaffold-mode",
      hooks: {
        "astro:config:setup"({ command }) {
          isDev = command === "dev";
        },
      },
    },
    mdx(),
    sitemap({
      filter: (page) => !thinTags.has(page) && !isFixtureUrl(page),
      serialize(item) {
        const lastmod = lastmods.get(item.url);
        return lastmod ? { ...item, lastmod } : item;
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
