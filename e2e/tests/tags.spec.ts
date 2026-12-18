import {
  CATALOG,
  expect,
  FIXTURE_NEWER,
  FIXTURE_OLDER,
  isSortedDesc,
  listPostLinks,
  sources,
  step,
  TAG_COMMON,
  TAG_SINGLE,
  test,
} from "./fixtures";

// 全タグページの不変条件 (200・記事が 1 件以上・一覧の記事数との一致・載っている記事がそのタグを持つ・
// 記事数による noindex と sitemap) は dist.spec.ts (D6・D7) がブラウザを使わずに確かめる。
// ここでは一覧と、フィクスチャのタグページを開いて表示を確かめる。

test.describe("タグページ", () => {
  test(
    "タグページの見出し・タイトルがタグ名で、記事が日付の新しい順に並び、パンくずにタグ一覧へのリンクがある",
    sources("src/pages/tags/[tag].astro", "src/layouts/ListLayout.astro"),
    async ({ page }) => {
      await step(page, `${TAG_COMMON} を開く`, () => page.goto(TAG_COMMON));
      await expect(page.locator("main h1")).toHaveText("e2e-common の記事");
      await expect(page).toHaveTitle("e2e-common の記事 | nabetama.com");
      await expect(page.locator("main")).toContainText("2 件の記事");
      const links = await listPostLinks(page);
      // draft の e2e-draft は載らない
      expect(links.map((l) => l.href)).toEqual([FIXTURE_NEWER, CATALOG]);
      expect(isSortedDesc(links.map((l) => l.date))).toBe(true);
      await expect(
        page.locator("main nav[aria-label='パンくずリスト'] a[href='/tags/']"),
      ).toBeVisible();
    },
  );
});

test.describe("タグ一覧", () => {
  test(
    "タグ一覧が記事数の多い順に並び、パンくずの末尾が Tags で、E2E 専用のタグが載らない",
    sources("src/pages/tags/index.astro", "src/components/TagLink.astro"),
    async ({ page }) => {
      await step(page, "/tags/ を開く", () => page.goto("/tags/"));
      await expect(page.locator("main h1")).toHaveText("Tags");
      const tags = await page
        .locator('main a[href^="/tags/"]')
        .evaluateAll((els) =>
          els.map((el) => ({
            href: el.getAttribute("href") ?? "",
            count: Number(el.querySelector("span:last-child")?.textContent),
          })),
        );
      expect(tags.length).toBeGreaterThan(0);
      const counts = tags.map((t) => t.count);
      expect(
        [...counts].sort((a, b) => b - a),
        "記事数の多い順に並んでいる",
      ).toEqual(counts);
      expect(
        tags.filter((t) => t.href.startsWith("/tags/e2e-")).map((t) => t.href),
        "E2E 専用のタグ",
      ).toEqual([]);
      await expect(
        page.locator("main nav[aria-label='パンくずリスト'] li").last(),
      ).toHaveText("Tags");
    },
  );
});

test.describe("タグページの検索エンジン向け設定", () => {
  test(
    "記事が 1 件のタグページは noindex になり、2 件以上のタグページは noindex にならない",
    sources(
      "src/pages/tags/[tag].astro",
      "src/layouts/ListLayout.astro",
      "src/site.config.ts",
    ),
    async ({ page }) => {
      const noindex = page.locator('meta[name="robots"][content*="noindex"]');
      await step(page, `記事 1 件の ${TAG_SINGLE} を開く`, () =>
        page.goto(TAG_SINGLE),
      );
      expect((await listPostLinks(page)).map((l) => l.href)).toEqual([
        FIXTURE_OLDER,
      ]);
      await expect(noindex).toHaveCount(1);
      await step(page, `記事 2 件の ${TAG_COMMON} を開く`, () =>
        page.goto(TAG_COMMON),
      );
      await expect(noindex).toHaveCount(0);
    },
  );
});
