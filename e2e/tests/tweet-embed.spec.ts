import type { APIRequestContext, Page } from "@playwright/test";
import {
  expect,
  listPostLinks,
  MOBILE,
  snap,
  sources,
  step,
  test,
} from "./fixtures";

// ポストの埋め込みカードを含む記事を一覧から動的に探す。
// カードを含む記事が公開されるまでは skip になる。

const TWEET_SOURCES = [
  "src/lib/tweet-embed.ts",
  "src/lib/tweet-cache.ts",
  "src/components/mdx/TweetCard.astro",
  "src/components/mdx/index.ts",
  "astro.config.mjs",
] as const;

const FAKE_WIDGETS_JS = `
window.twttr = {
  ready(cb) {
    cb(window.twttr);
  },
  widgets: {
    createTweet(id, el) {
      const div = document.createElement("div");
      div.className = "twitter-tweet-rendered";
      div.dataset.fakeTweetId = id;
      div.textContent = "Embedded tweet " + id;
      el.appendChild(div);
      return Promise.resolve(div);
    },
  },
};
`;

/** ポストのカードを含む記事を新しい順に探す。 */
async function findPostWithTweetCard(page: Page, request: APIRequestContext) {
  await page.goto("/posts/");
  for (const { href } of await listPostLinks(page)) {
    const html = await (await request.get(href)).text();
    if (html.includes("data-tweet-card")) return href;
  }
  return null;
}

/** カードも手貼りの X 埋め込みも含まない記事を探す。 */
async function findPostWithoutTweet(page: Page, request: APIRequestContext) {
  await page.goto("/posts/");
  for (const { href } of await listPostLinks(page)) {
    const html = await (await request.get(href)).text();
    if (
      !html.includes("data-tweet-card") &&
      !html.includes("platform.twitter.com")
    ) {
      return href;
    }
  }
  return null;
}

test.describe("X ポストの埋め込みカード", () => {
  test(
    "ポストの URL だけの行が、本文・著者・日付・元ポストへのリンクを持つカードになる",
    sources(...TWEET_SOURCES),
    async ({ page, request }) => {
      const path = await findPostWithTweetCard(page, request);
      test.skip(!path, "ポストのカードを含む記事がない");

      await page.route("https://platform.twitter.com/**", (route) =>
        route.abort(),
      );
      await step(page, `${path} を開く`, () => page.goto(path as string));

      const card = page.locator("[data-tweet-card]").first();
      await expect(card).toBeVisible();
      await expect(card.locator("blockquote p")).not.toBeEmpty();
      await expect(card.locator("figcaption")).not.toBeEmpty();
      await expect(card.locator('a[href*="/status/"]')).toHaveCount(1);
      await expect(card.locator("time[datetime]")).toHaveCount(1);

      await step(page, "スマホ幅でもはみ出さないことを確認する", async () => {
        await page.setViewportSize(MOBILE.viewport);
        await card.scrollIntoViewIfNeeded();
        const box = await card.boundingBox();
        expect(box).not.toBeNull();
        expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
          MOBILE.viewport.width,
        );
      });
    },
  );

  test(
    "ページを開いただけでは X の JS を読み込まず、カードに近づくと 1 回だけ読み込んで公式の埋め込みに差し替える",
    sources(...TWEET_SOURCES),
    async ({ page, request }) => {
      const path = await findPostWithTweetCard(page, request);
      test.skip(!path, "ポストのカードを含む記事がない");

      let widgetRequests = 0;
      await page.route("https://platform.twitter.com/**", async (route) => {
        widgetRequests++;
        await route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: FAKE_WIDGETS_JS,
        });
      });

      await page.setViewportSize({ width: 1280, height: 100 });
      await step(page, `低いビューポートで ${path} を開く`, () =>
        page.goto(path as string),
      );

      const card = page.locator("[data-tweet-card]").first();
      const cardTop = await card.evaluate(
        (el) => el.getBoundingClientRect().top + window.scrollY,
      );
      if (cardTop > 100 + 800) {
        expect(widgetRequests, "画面外のカードで先に読み込まれている").toBe(0);
      }

      await step(page, "カードまでスクロールして差し替えを待つ", async () => {
        await card.scrollIntoViewIfNeeded();
        await expect(card).toHaveAttribute("data-tweet-state", "embedded");
      });

      expect(widgetRequests).toBe(1);
      await expect(
        card.locator("[data-tweet-embed] .twitter-tweet-rendered"),
      ).toBeVisible();
      await expect(card.locator("[data-tweet-fallback]")).toBeHidden();
      await snap(page, "公式埋め込みへ差し替わった状態");
    },
  );

  test(
    "ダークテーマで差し替えた公式埋め込みの iframe は color-scheme: light になる",
    sources(...TWEET_SOURCES),
    async ({ page, request }) => {
      const path = await findPostWithTweetCard(page, request);
      test.skip(!path, "ポストのカードを含む記事がない");

      await page.addInitScript(() => {
        localStorage.setItem("theme", "dark");
      });
      await page.route("https://platform.twitter.com/**", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: `
window.twttr = {
  ready(cb) {
    cb(window.twttr);
  },
  widgets: {
    createTweet(id, el) {
      const div = document.createElement("div");
      div.className = "twitter-tweet-rendered";
      const iframe = document.createElement("iframe");
      iframe.dataset.fakeTweetId = id;
      div.appendChild(iframe);
      el.appendChild(div);
      return Promise.resolve(div);
    },
  },
};
`,
        });
      });

      await step(page, `ダークテーマで ${path} を開く`, () =>
        page.goto(path as string),
      );
      const card = page.locator("[data-tweet-card]").first();
      await step(page, "カードまでスクロールして差し替えを待つ", async () => {
        await card.scrollIntoViewIfNeeded();
        await expect(card).toHaveAttribute("data-tweet-state", "embedded");
      });

      await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
      await expect(card.locator("[data-tweet-embed] iframe")).toHaveCSS(
        "color-scheme",
        "light",
      );
      await snap(page, "ダークテーマで公式埋め込みへ差し替わった状態");
    },
  );

  test(
    "X の JS を読み込めないときは、自前のカードのまま読める",
    sources(...TWEET_SOURCES),
    async ({ page, request, issues }) => {
      const path = await findPostWithTweetCard(page, request);
      test.skip(!path, "ポストのカードを含む記事がない");

      await page.route("https://platform.twitter.com/**", (route) =>
        route.abort(),
      );
      await step(page, `${path} を開いてカードまでスクロールする`, async () => {
        await page.goto(path as string);
        await page
          .locator("[data-tweet-card]")
          .first()
          .scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
      });

      const card = page.locator("[data-tweet-card]").first();
      await expect(card.locator("[data-tweet-fallback]")).toBeVisible();
      await expect(card).not.toHaveAttribute("data-tweet-state", "embedded");
      expect(issues.pageErrors).toEqual([]);
    },
  );

  test(
    "カードの無い記事では X の JS を読み込まない",
    sources(...TWEET_SOURCES),
    async ({ page, request }) => {
      const path = await findPostWithoutTweet(page, request);
      test.skip(!path, "X の埋め込みを含まない記事がない");

      let widgetRequests = 0;
      await page.route("https://platform.twitter.com/**", (route) => {
        widgetRequests++;
        return route.abort();
      });

      await step(
        page,
        `カードの無い記事 ${path} を開いて最下部までスクロールする`,
        async () => {
          await page.goto(path as string);
          await page.evaluate(() =>
            window.scrollTo(0, document.body.scrollHeight),
          );
          await page.waitForTimeout(200);
        },
      );

      expect(widgetRequests).toBe(0);
    },
  );
});

test.describe("X ポストの埋め込みカード (JS 無効)", () => {
  test.use({ javaScriptEnabled: false });

  test(
    "JS が無効でもカードが読める",
    sources(...TWEET_SOURCES),
    async ({ page, request }) => {
      const path = await findPostWithTweetCard(page, request);
      test.skip(!path, "ポストのカードを含む記事がない");

      await step(page, `JS 無効で ${path} を開く`, () =>
        page.goto(path as string),
      );
      const card = page.locator("[data-tweet-card]").first();
      await expect(card.locator("[data-tweet-fallback]")).toBeVisible();
      await expect(card.locator("blockquote p")).not.toBeEmpty();
      await expect(card.locator('a[href*="/status/"]')).toBeVisible();
    },
  );
});
