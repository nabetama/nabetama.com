import {
  CATALOG,
  expect,
  FIXTURE_NEWER,
  FIXTURE_OLDER,
  MOBILE,
  snap,
  sources,
  step,
  TAG_COMMON,
  test,
} from "./fixtures";

// 記事ページはカタログ記事 (e2e/fixtures/content/posts/e2e-catalog.mdx) で検証する。
// 実記事の中身・記事数に依存させないため、期待値は固定で書く。
const CATALOG_TITLE = "E2E カタログ記事";

test.describe("記事ページ", () => {
  test(
    "記事のタイトル・公開日・更新日・パンくずが表示される",
    sources(
      "src/layouts/PostLayout.astro",
      "src/pages/posts/[...slug].astro",
      "src/components/Breadcrumbs.astro",
      "src/lib/date.ts",
      "src/lib/posts.ts",
      "src/lib/e2e-fixtures.ts",
      "src/content.config.ts",
    ),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      await expect(page.locator("article header h1")).toHaveText(CATALOG_TITLE);
      const times = page.locator("article header time");
      await expect(times.first()).toHaveText("2020年01月02日");
      await expect(page.locator("article header")).toContainText(
        "更新: 2020年02月03日",
      );
      const crumbs = page.locator(
        "main nav[aria-label='パンくずリスト'] ol li",
      );
      await expect(crumbs).toHaveCount(3);
      await expect(crumbs.nth(0)).toHaveText("Home");
      await expect(crumbs.nth(1)).toHaveText("Archive");
      await expect(crumbs.last()).toHaveText(CATALOG_TITLE);
      await expect(crumbs.last().locator("[aria-current='page']")).toHaveCount(
        1,
      );
      await expect(page.locator("article header")).toContainText(
        /約\d+分で読めます/,
      );
      await expect(
        page.locator("article header ul[aria-label='タグ'] a"),
      ).toHaveText(["#e2e-catalog", "#e2e-common"]);
      await expect(page).toHaveTitle(`${CATALOG_TITLE} | nabetama.com`);
    },
  );

  test(
    "パンくずの Archive と「すべての記事を見る」で記事一覧に戻れる",
    sources("src/layouts/PostLayout.astro"),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      await step(page, "パンくずの Archive をクリックする", () =>
        page
          .locator("main nav[aria-label='パンくずリスト']")
          .getByRole("link", { name: "Archive" })
          .click(),
      );
      await expect(page).toHaveURL(/\/posts\/?$/);
      await step(page, `${CATALOG} に戻る`, () => page.goto(CATALOG));
      await step(page, "「すべての記事を見る」をクリックする", () =>
        page.getByRole("link", { name: "すべての記事を見る" }).click(),
      );
      await expect(page).toHaveURL(/\/posts\/?$/);
    },
  );

  test(
    "記事のタグからタグページに遷移でき、元の記事がそのタグページに載っている",
    sources("src/layouts/PostLayout.astro", "src/pages/tags/[tag].astro"),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      const tag = page.locator(`article header a[href="${TAG_COMMON}"]`);
      await expect(tag).toHaveText("#e2e-common");
      await step(page, "タグ「e2e-common」をクリックする", () => tag.click());
      await expect(page).toHaveURL(TAG_COMMON);
      await expect(page.locator("main h1")).toHaveText("e2e-common の記事");
      await expect(page.locator(`main a[href="${CATALOG}"]`)).toHaveCount(1);
    },
  );

  test(
    "記事内の画像に alt があり、同一オリジンの画像が読み込めている",
    sources(
      "src/components/mdx/Image.astro",
      "src/components/mdx/LazyImg.astro",
      "src/components/mdx/index.ts",
      "src/components/Prose.astro",
    ),
    async ({ page, baseURL }) => {
      await step(
        page,
        `${CATALOG} を開いて最下部までスクロールする`,
        async () => {
          await page.goto(CATALOG);
          await page.evaluate(() =>
            window.scrollTo(0, document.body.scrollHeight),
          );
          await page.waitForLoadState("networkidle");
        },
      );
      const origin = new URL(baseURL ?? "http://localhost").origin;
      const images = await page.locator("article .prose img").evaluateAll(
        (els, origin) =>
          (els as HTMLImageElement[]).map((img) => ({
            src: img.currentSrc || img.src,
            alt: img.getAttribute("alt"),
            sameOrigin: img.src.startsWith(origin),
            loaded: img.complete && img.naturalWidth > 0,
          })),
        origin,
      );
      // Markdown の画像・<Image>・生の img 2 つ・Amazon のカード 3 つ
      expect(images.length).toBe(7);
      expect(
        images.filter((i) => !i.alt).map((i) => i.src),
        "alt なし",
      ).toEqual([]);
      expect(
        images.filter((i) => i.sameOrigin).length,
        "同一オリジンの画像",
      ).toBe(4);
      expect(
        images.filter((i) => i.sameOrigin && !i.loaded).map((i) => i.src),
        "読み込み失敗",
      ).toEqual([]);
    },
  );
});

test.describe("記事本文の表示", () => {
  test(
    "Markdown の画像は遅延読み込みになり、表は表だけが横スクロールする",
    sources(
      "src/components/mdx/LazyImg.astro",
      "src/components/mdx/ScrollTable.astro",
      "src/components/mdx/index.ts",
    ),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      const markdownImage = page.locator(
        "article .prose img[src='/default_og_image.jpg']",
      );
      await expect(markdownImage.first()).toHaveAttribute("loading", "lazy");
      await expect(markdownImage.first()).toHaveAttribute("decoding", "async");
      const scroll = page.locator("article .prose .table-scroll");
      await expect(scroll.locator("> table")).toHaveCount(1);
      await expect(scroll).toHaveCSS("overflow-x", "auto");
      await expect(scroll).toHaveAttribute("role", "region");
    },
  );

  test(
    "スマホ幅で、列の多い表は表の中だけが横にスクロールする",
    sources("src/components/mdx/ScrollTable.astro", "src/styles/global.css"),
    async ({ page }) => {
      await page.setViewportSize(MOBILE.viewport);
      await step(page, `スマホ幅で ${CATALOG} を開く`, () =>
        page.goto(CATALOG),
      );
      const scroll = page.locator("article .prose .table-scroll");
      await scroll.scrollIntoViewIfNeeded();
      const { scrollWidth, clientWidth } = await scroll.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(scrollWidth, "表が画面幅に収まっている").toBeGreaterThan(
        clientWidth,
      );
    },
  );
});

test.describe("記事本文の見出しリンク・コードのコピー", () => {
  test(
    "見出しの # リンクがその見出しの id を指し、クリックで URL に反映される",
    sources(
      "src/components/mdx/Heading.astro",
      "src/components/mdx/H2.astro",
      "src/components/mdx/H3.astro",
      "src/components/mdx/index.ts",
    ),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      await expect(
        page.locator("article .prose h2[id] a.heading-anchor"),
      ).not.toHaveCount(0);
      await expect(
        page.locator("article .prose h3[id] a.heading-anchor"),
      ).not.toHaveCount(0);
      const heading = page.locator("article .prose h2[id]").first();
      const id = (await heading.getAttribute("id")) ?? "";
      const anchor = heading.locator("a.heading-anchor");
      await expect(anchor).toHaveAttribute("href", `#${id}`);
      await step(
        page,
        "見出しにカーソルを合わせて # をクリックする",
        async () => {
          await heading.hover();
          await anchor.click();
        },
      );
      await expect
        .poll(() => page.evaluate(() => decodeURIComponent(location.hash)))
        .toBe(`#${id}`);
    },
  );

  test(
    "コードブロックの「コピー」でコードがクリップボードに入る",
    sources("src/components/mdx/CodeBlock.astro"),
    async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      await expect(page.locator(".code-block")).toHaveCount(3);
      const block = page.locator(".code-block").first();
      await block.scrollIntoViewIfNeeded();
      const code = await block.locator("pre").innerText();
      expect(code).toContain("export function greet");
      await step(page, "コードブロックの「コピー」をクリックする", async () => {
        await block.hover();
        await block.locator("button.copy-code").click();
      });
      await expect(block.locator("button.copy-code")).toHaveText(
        "コピーしました",
      );
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        code,
      );
    },
  );
});

test.describe("記事ページの目次 (PC)", () => {
  test(
    "目次の項目数が本文の h2/h3 見出し数と一致し、クリックで見出しへ移動する",
    sources(
      "src/components/post/TableOfContents.astro",
      "src/layouts/PostLayout.astro",
    ),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      const toc = page.locator("aside nav[aria-label='目次']");
      await expect(toc).toBeVisible();
      const links = toc.locator("a.toc-link");
      const headingCount = await page
        .locator("article .prose h2[id], article .prose h3[id]")
        .count();
      expect(headingCount).toBeGreaterThan(2);
      await expect(links).toHaveCount(headingCount);

      // 脚注の見出し (Footnotes, id="footnote-label") は sr-only で画面に出ないため、移動先の確認から外す。
      // 目次に見えない見出しが載ることは残課題 (カタログ記事で見つかった)。
      const last = toc
        .locator("a.toc-link:not([data-slug='footnote-label'])")
        .last();
      const slug = (await last.getAttribute("data-slug")) ?? "";
      await step(
        page,
        `目次の最後の項目「${await last.textContent()}」をクリックする`,
        async () => {
          await last.click();
          await expect
            .poll(() => page.evaluate(() => decodeURIComponent(location.hash)))
            .toBe(`#${slug}`);
          await expect(page.locator(`[id="${slug}"]`)).toBeInViewport();
        },
      );
    },
  );

  test(
    "スクロール位置に応じて目次の現在位置がハイライトされる",
    sources("src/components/post/TableOfContents.astro"),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      const first = page.locator("aside a.toc-link").first();
      const slug = (await first.getAttribute("data-slug")) ?? "";
      await step(page, "最初の見出しまでスクロールする", async () => {
        // 目次スクリプトは IntersectionObserver の rootMargin "-80px 0px -80% 0px" で
        // 画面上端から 80px〜(高さの 20%) の帯に入った見出しをハイライトする。見出しを上端 120px に置く。
        await page.locator(`[id="${slug}"]`).evaluate((el) => {
          window.scrollTo({
            top: el.getBoundingClientRect().top + window.scrollY - 120,
            behavior: "instant",
          });
        });
        await expect(first).toHaveAttribute("aria-current", "location");
      });
    },
  );

  test(
    "見出しのない記事には目次が出ない",
    sources(
      "src/components/post/TableOfContents.astro",
      "src/components/post/MobileToc.astro",
      "src/layouts/PostLayout.astro",
    ),
    async ({ page }) => {
      await step(page, `${FIXTURE_NEWER} を開く`, () =>
        page.goto(FIXTURE_NEWER),
      );
      await expect(page.locator("a.toc-link")).toHaveCount(0);
      await expect(page.locator("#mobile-toc-toggle")).toHaveCount(0);
    },
  );
});

test.describe("記事ページの目次 (スマホ)", () => {
  test.use(MOBILE);

  test(
    "目次バーのボタンで目次が開き、項目をタップすると見出しへ移動して閉じる",
    sources(
      "src/components/post/MobileToc.astro",
      "src/layouts/PostLayout.astro",
    ),
    async ({ page }) => {
      await step(page, `スマホ幅で ${CATALOG} を開く`, () =>
        page.goto(CATALOG),
      );
      const toggle = page.locator("#mobile-toc-toggle");
      const dropdown = page.locator("#mobile-toc-dropdown");
      await expect(toggle).toBeVisible();
      await expect(page.locator("aside nav[aria-label='目次']")).toBeHidden();
      await step(page, "目次ボタンをタップする", async () => {
        await toggle.click();
        await expect(dropdown).toHaveCSS("opacity", "1");
      });
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      const item = dropdown.locator("a.mobile-toc-link").first();
      const slug = (await item.getAttribute("data-slug")) ?? "";
      await step(
        page,
        `目次の「${await item.textContent()}」をタップする`,
        async () => {
          await item.click();
          await expect(dropdown).toHaveCSS("opacity", "0");
        },
      );
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(page.locator(`[id="${slug}"]`)).toBeInViewport();
      await snap(page, "見出しへ移動した後");
    },
  );

  test(
    "目次の「ページトップへ」でページ先頭に戻る",
    sources(
      "src/components/post/MobileToc.astro",
      "src/layouts/PostLayout.astro",
    ),
    async ({ page }) => {
      await step(
        page,
        `スマホ幅で ${CATALOG} を開いて下までスクロールする`,
        async () => {
          await page.goto(CATALOG);
          await page.evaluate(() =>
            window.scrollTo(0, document.body.scrollHeight),
          );
        },
      );
      await step(
        page,
        "目次を開いて「ページトップへ」をタップする",
        async () => {
          await page.locator("#mobile-toc-toggle").click();
          await page.getByRole("link", { name: "ページトップへ" }).click();
          await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
        },
      );
    },
  );
});

test.describe("記事ページの前後の記事・関連記事・シェア", () => {
  test(
    "前の記事・次の記事が日付の並びで隣の記事を指す",
    sources(
      "src/components/post/PostNav.astro",
      "src/pages/posts/[...slug].astro",
      "src/lib/post-utils.ts",
    ),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      const nav = page.locator("nav[aria-label='前後の記事']");
      await expect(nav.locator("a[rel='prev']")).toHaveAttribute(
        "href",
        FIXTURE_OLDER,
      );
      await expect(nav.locator("a[rel='next']")).toHaveAttribute(
        "href",
        FIXTURE_NEWER,
      );
      await step(page, "「前の記事」をクリックする", () =>
        nav.locator("a[rel='prev']").click(),
      );
      await expect(page).toHaveURL(FIXTURE_OLDER);
      await expect(page.locator("article header h1")).toHaveText(
        "E2E 古い記事",
      );
    },
  );

  test(
    "最新の記事には「次の記事」がなく、最古の記事には「前の記事」がない",
    sources(
      "src/components/post/PostNav.astro",
      "src/pages/posts/[...slug].astro",
    ),
    async ({ page }) => {
      const nav = page.locator("nav[aria-label='前後の記事']");
      await step(page, `${FIXTURE_NEWER} を開く`, () =>
        page.goto(FIXTURE_NEWER),
      );
      await expect(nav.locator("a[rel='next']")).toHaveCount(0);
      await expect(nav.locator("a[rel='prev']")).toHaveAttribute(
        "href",
        CATALOG,
      );
      await step(page, `${FIXTURE_OLDER} を開く`, () =>
        page.goto(FIXTURE_OLDER),
      );
      await expect(nav.locator("a[rel='prev']")).toHaveCount(0);
      await expect(nav.locator("a[rel='next']")).toHaveAttribute(
        "href",
        CATALOG,
      );
    },
  );

  test(
    "関連する記事は自分以外で、共通のタグを持つ記事だけが載る",
    sources(
      "src/layouts/PostLayout.astro",
      "src/pages/posts/[...slug].astro",
      "src/lib/post-utils.ts",
    ),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      const related = page.locator(
        "section[aria-labelledby='related-heading'] article a",
      );
      // e2e-newer は e2e-common を共有し、e2e-older は共通のタグを持たない
      await expect(related).toHaveCount(1);
      await expect(related).toHaveAttribute("href", FIXTURE_NEWER);
      await step(page, `${FIXTURE_OLDER} を開く`, () =>
        page.goto(FIXTURE_OLDER),
      );
      await expect(page.locator("#related-heading")).toHaveCount(0);
    },
  );

  test(
    "シェアのリンクが記事の URL とタイトルを含む",
    sources("src/components/post/ShareLinks.astro"),
    async ({ page }) => {
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      const url = `https://nabetama.com${CATALOG}`;
      const x = page.getByRole("link", { name: "ポスト", exact: true });
      const href = new URL((await x.getAttribute("href")) ?? "");
      expect(href.hostname).toBe("x.com");
      expect(href.searchParams.get("url")).toBe(url);
      expect(href.searchParams.get("text")).toBe(CATALOG_TITLE);
      await expect(
        page.getByRole("link", { name: /はてなブックマーク/ }),
      ).toHaveAttribute(
        "href",
        `https://b.hatena.ne.jp/entry/s/${url.replace("https://", "")}`,
      );
    },
  );

  test(
    "「URL をコピー」で記事の URL がクリップボードに入る",
    sources("src/components/post/ShareLinks.astro"),
    async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await step(page, `${CATALOG} を開く`, () => page.goto(CATALOG));
      const button = page.getByRole("button", { name: "URL をコピー" });
      await step(page, "「URL をコピー」をクリックする", () => button.click());
      await expect(
        page.getByRole("button", { name: "コピーしました" }),
      ).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        `https://nabetama.com${CATALOG}`,
      );
    },
  );
});
