import type { APIRequestContext, Page } from "@playwright/test";
import { expect, listPostLinks, MOBILE, sources, step, test } from "./fixtures";

// Amazon 商品カードを含む記事を一覧から動的に探す。
// カードを含む記事が公開されるまでは skip になる。

const AMAZON_SOURCES = [
  "src/lib/amazon-embed.ts",
  "src/lib/amazon-api.ts",
  "src/lib/amazon-cache.ts",
  "src/components/mdx/AmazonCard.astro",
  "src/components/mdx/index.ts",
  "astro.config.mjs",
] as const;

const AMAZON_URL_RE =
  /^https?:\/\/(?:(?:www\.)?amazon\.co\.jp|amzn\.(?:to|asia)|link\.amazon|amzlinks\.in)\//i;

/** Amazon 商品カードを含む記事を新しい順に探す。 */
async function findPostWithAmazonCard(page: Page, request: APIRequestContext) {
  await page.goto("/posts/");
  for (const { href } of await listPostLinks(page)) {
    const html = await (await request.get(href)).text();
    if (html.includes("data-amazon-card")) return href;
  }
  return null;
}

test.describe("Amazon 商品カード", () => {
  test(
    "Amazon 商品カードがリンク・画像属性・幅の条件を満たし、script を含まない",
    sources(...AMAZON_SOURCES),
    async ({ page, request }) => {
      const path = await findPostWithAmazonCard(page, request);
      test.skip(!path, "Amazon 商品カードを含む記事がない");

      await step(page, `${path} を開く`, () => page.goto(path as string));

      const card = page.locator("[data-amazon-card]").first();
      await expect(card).toBeVisible();
      await expect(card.locator("script")).toHaveCount(0);

      const link = card.locator("a");
      await expect(link).toHaveCount(1);
      const href = await link.getAttribute("href");
      expect(href ?? "").toMatch(AMAZON_URL_RE);

      const rel = (await link.getAttribute("rel")) ?? "";
      const relTokens = rel.split(/\s+/);
      expect(relTokens).toContain("sponsored");
      expect(relTokens).toContain("nofollow");
      expect(relTokens).toContain("noopener");

      const title = card.locator("p").first();
      await expect(title).not.toBeEmpty();

      const img = card.locator("img");
      if ((await img.count()) > 0) {
        await expect(img.first()).toHaveAttribute("loading", "lazy");
        await expect(img.first()).toHaveAttribute("width", /^\d+$/);
        await expect(img.first()).toHaveAttribute("height", /^\d+$/);
      }

      const cardBox = await card.boundingBox();
      const proseBox = await page
        .locator("article .prose")
        .first()
        .boundingBox();
      expect(cardBox).not.toBeNull();
      expect(proseBox).not.toBeNull();
      expect(cardBox?.width ?? Infinity).toBeLessThan(proseBox?.width ?? 0);

      await step(page, "スマホ幅でもはみ出さないことを確認する", async () => {
        await page.setViewportSize(MOBILE.viewport);
        await card.scrollIntoViewIfNeeded();
        const mobileBox = await card.boundingBox();
        expect(mobileBox).not.toBeNull();
        expect(mobileBox?.x ?? -1).toBeGreaterThanOrEqual(0);
        expect(
          (mobileBox?.x ?? 0) + (mobileBox?.width ?? 0),
        ).toBeLessThanOrEqual(MOBILE.viewport.width);
      });
    },
  );
});

test.describe("Amazon 商品カード (JS 無効)", () => {
  test.use({ javaScriptEnabled: false });

  test(
    "JS が無効でも Amazon 商品カードが読める",
    sources(...AMAZON_SOURCES),
    async ({ page, request }) => {
      const path = await findPostWithAmazonCard(page, request);
      test.skip(!path, "Amazon 商品カードを含む記事がない");

      await step(page, `JS 無効で ${path} を開く`, () =>
        page.goto(path as string),
      );
      const card = page.locator("[data-amazon-card]").first();
      await expect(card).toBeVisible();
      await expect(card.locator("p").first()).not.toBeEmpty();
      await expect(card.locator("a")).toHaveCount(1);
      await expect(card.locator("script")).toHaveCount(0);
    },
  );
});
