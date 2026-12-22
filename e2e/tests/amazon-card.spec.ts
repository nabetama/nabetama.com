import type { Locator } from "@playwright/test";
import { CATALOG, expect, MOBILE, sources, step, test } from "./fixtures";

// カタログ記事の Amazon 商品カード。上から順に
// (a) 商品 URL だけの行 (自動変換。e2e/fixtures/amazon-items.json に画像・説明あり)
// (b) 短縮 URL だけの行 (フィクスチャの shortUrls で (a) と同じ商品に解決)
// (c) 手書き・画像あり (d) 手書き・画像なし (e) 手書き・title が空
// 手書きの url はキャッシュに無い ASIN なので、書いた値のまま表示される。

const AMAZON_SOURCES = [
  "src/lib/amazon-embed.ts",
  "src/lib/amazon-api.ts",
  "src/lib/amazon-cache.ts",
  "src/components/mdx/AmazonCard.astro",
  "src/components/mdx/index.ts",
  "astro.config.mjs",
] as const;

const FIXTURE_IMAGE = "https://m.media-amazon.com/images/I/e2e-fixture.jpg";

const CARDS = [
  {
    name: "(a) 商品 URL の行",
    href: "https://www.amazon.co.jp/dp/E2E0000001",
    title: "E2E テスト用の作り物の商品",
    image: { width: "500", height: "500" },
    description: true,
  },
  {
    name: "(b) 短縮 URL の行",
    href: "https://amzn.to/e2e-fixture",
    title: "E2E テスト用の作り物の商品",
    image: { width: "500", height: "500" },
    description: true,
  },
  {
    name: "(c) 手書き・画像あり",
    href: "https://www.amazon.co.jp/dp/E2E0000002",
    title: "手書きの商品カード (画像あり)",
    image: { width: "300", height: "200" },
    description: true,
  },
  {
    name: "(d) 手書き・画像なし",
    href: "https://www.amazon.co.jp/dp/E2E0000003",
    title: "手書きの商品カード (画像なし)",
    image: null,
    description: false,
  },
  {
    name: "(e) 手書き・title が空",
    href: "https://www.amazon.co.jp/dp/E2E0000004",
    // title が空なら URL を折り返して表示する
    title: "https://www.amazon.co.jp/dp/E2E0000004",
    image: null,
    description: false,
  },
] as const;

async function expectCardContent(card: Locator, c: (typeof CARDS)[number]) {
  const link = card.locator("a");
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute("href", c.href);
  const rel = ((await link.getAttribute("rel")) ?? "").split(/\s+/);
  expect(rel).toEqual(
    expect.arrayContaining(["sponsored", "nofollow", "noopener"]),
  );
  await expect(card.locator("p").first()).toHaveText(c.title);
  await expect(card.locator("script")).toHaveCount(0);
}

test.describe("Amazon 商品カード", () => {
  test(
    "自動変換・手書きの各カードがリンク・画像属性・説明・幅の条件を満たし、script を含まない",
    sources(...AMAZON_SOURCES),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      const cards = page.locator("[data-amazon-card]");
      await expect(cards).toHaveCount(CARDS.length);
      const proseBox = await page.locator("article .prose").boundingBox();

      for (const [i, c] of CARDS.entries()) {
        await test.step(c.name, async () => {
          const card = cards.nth(i);
          await expect(card).toBeVisible();
          await expectCardContent(card, c);

          const img = card.locator("img");
          if (c.image) {
            await expect(img).toHaveCount(1);
            await expect(img).toHaveAttribute("src", FIXTURE_IMAGE);
            await expect(img).toHaveAttribute("alt", c.title);
            await expect(img).toHaveAttribute("loading", "lazy");
            await expect(img).toHaveAttribute("width", c.image.width);
            await expect(img).toHaveAttribute("height", c.image.height);
          } else {
            await expect(img, "画像なしのカードに img がある").toHaveCount(0);
          }
          // 説明があるカードは、タイトル・説明・「Amazon.co.jp で見る」の 3 段落
          await expect(card.locator("p")).toHaveCount(c.description ? 3 : 2);

          const box = await card.boundingBox();
          expect(box?.width ?? Infinity).toBeLessThan(proseBox?.width ?? 0);
        });
      }
    },
  );

  test(
    "title が空のカードでは、長い URL が折り返されてカードに収まる",
    sources("src/components/mdx/AmazonCard.astro"),
    async ({ page }) => {
      await page.setViewportSize(MOBILE.viewport);
      await step(page, `スマホ幅で ${CATALOG} を開く`, () =>
        page.goto(CATALOG),
      );
      const card = page.locator("[data-amazon-card]").nth(4);
      await card.scrollIntoViewIfNeeded();
      const title = card.locator("p").first();
      await expect(title).toHaveClass(/break-all/);
      const fits = await title.evaluate(
        (el) => el.scrollWidth <= el.clientWidth,
      );
      expect(fits, "URL がカードからはみ出している").toBe(true);
    },
  );

  test(
    "スマホ幅でどのカードも画面からはみ出さない",
    sources(...AMAZON_SOURCES),
    async ({ page }) => {
      await page.setViewportSize(MOBILE.viewport);
      await step(page, `スマホ幅で ${CATALOG} を開く`, () =>
        page.goto(CATALOG),
      );
      const overflow: string[] = [];
      for (const [i, c] of CARDS.entries()) {
        const card = page.locator("[data-amazon-card]").nth(i);
        await card.scrollIntoViewIfNeeded();
        const box = await card.boundingBox();
        if (!box || box.x < 0 || box.x + box.width > MOBILE.viewport.width) {
          overflow.push(`${c.name}: ${JSON.stringify(box)}`);
        }
      }
      expect(overflow).toEqual([]);
    },
  );
});

test.describe("Amazon 商品カード (JS 無効)", () => {
  test.use({ javaScriptEnabled: false });

  test(
    "JS が無効でも Amazon 商品カードが読める",
    sources(...AMAZON_SOURCES),
    async ({ page }) => {
      await step(page, `JS 無効で ${CATALOG} を開く`, () => page.goto(CATALOG));
      const cards = page.locator("[data-amazon-card]");
      await expect(cards).toHaveCount(CARDS.length);
      for (const [i, c] of CARDS.entries()) {
        await expect(cards.nth(i)).toBeVisible();
        await expectCardContent(cards.nth(i), c);
      }
    },
  );
});
