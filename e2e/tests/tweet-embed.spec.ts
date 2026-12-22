import {
  CATALOG,
  expect,
  FIXTURE_NEWER,
  MOBILE,
  snap,
  sources,
  step,
  test,
} from "./fixtures";

// カタログ記事には、URL だけの行から変換したカード (e2e/fixtures/tweets.json の作り物のポスト) と
// 手書きの <TweetCard> が 1 つずつ、ページの先頭から 1000px より下にある。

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

test.describe("X ポストの埋め込みカード", () => {
  test(
    "ポストの URL だけの行が、本文・著者・日付・元ポストへのリンクを持つカードになる",
    sources(...TWEET_SOURCES),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));

      const cards = page.locator("[data-tweet-card]");
      await expect(cards).toHaveCount(2);
      const card = cards.first();
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute(
        "data-tweet-id",
        "1700000000000000000",
      );
      await expect(card.locator("blockquote p")).toHaveText(
        /^これは E2E テスト用の作り物のポストです。/,
      );
      await expect(card.locator("figcaption")).toContainText(
        "E2E Fixture (@e2e_fixture)",
      );
      await expect(card.locator('a[href*="/status/"]')).toHaveAttribute(
        "href",
        "https://x.com/e2e_fixture/status/1700000000000000000",
      );
      await expect(card.locator("time[datetime]")).toHaveCount(1);
      // 手書きの <TweetCard> も同じカードになる
      await expect(cards.nth(1).locator("blockquote p")).toHaveText(
        "手書きの TweetCard の本文。",
      );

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
    async ({ page }) => {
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
      await step(page, `低いビューポートで ${CATALOG} を開く`, () =>
        page.goto(CATALOG),
      );

      const card = page.locator("[data-tweet-card]").first();
      const cardTop = await card.evaluate(
        (el) => el.getBoundingClientRect().top + window.scrollY,
      );
      // 読み込みはカードが画面の 800px 手前に来たとき。カードはそれより下に置いてある
      expect(cardTop, "カードがページの上の方にある").toBeGreaterThan(
        100 + 800,
      );
      await page.waitForLoadState("networkidle");
      expect(widgetRequests, "画面外のカードで先に読み込まれている").toBe(0);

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
    async ({ page }) => {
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

      await step(page, `ダークテーマで ${CATALOG} を開く`, () =>
        page.goto(CATALOG),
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
    async ({ page, issues }) => {
      await page.route("https://platform.twitter.com/**", (route) =>
        route.abort(),
      );
      await step(
        page,
        `${CATALOG} を開いてカードまでスクロールする`,
        async () => {
          await page.goto(CATALOG);
          await page
            .locator("[data-tweet-card]")
            .first()
            .scrollIntoViewIfNeeded();
          await page.waitForTimeout(200);
        },
      );

      const card = page.locator("[data-tweet-card]").first();
      await expect(card.locator("[data-tweet-fallback]")).toBeVisible();
      await expect(card).not.toHaveAttribute("data-tweet-state", "embedded");
      expect(issues.pageErrors).toEqual([]);
    },
  );

  test(
    "カードの無い記事では X の JS を読み込まない",
    sources(...TWEET_SOURCES),
    async ({ page }) => {
      let widgetRequests = 0;
      await page.route("https://platform.twitter.com/**", (route) => {
        widgetRequests++;
        return route.abort();
      });

      await step(
        page,
        `カードの無い記事 ${FIXTURE_NEWER} を開いて最下部までスクロールする`,
        async () => {
          await page.goto(FIXTURE_NEWER);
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
    async ({ page }) => {
      await step(page, `JS 無効で ${CATALOG} を開く`, () => page.goto(CATALOG));
      const card = page.locator("[data-tweet-card]").first();
      await expect(card.locator("[data-tweet-fallback]")).toBeVisible();
      await expect(card.locator("blockquote p")).not.toBeEmpty();
      await expect(card.locator('a[href*="/status/"]')).toBeVisible();
    },
  );
});
