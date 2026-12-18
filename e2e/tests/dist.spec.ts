import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { CHECKS, loadSite, runCheck } from "../lib/dist-checks.mjs";

// dist/ の静的チェック (e2e/lib/dist-checks.mjs の D1〜D13) を 1 チェック 1 テストで実行する。
// ブラウザを使わないので、fixtures.ts の test (page を使う自動フィクスチャがある) ではなく
// @playwright/test の test を直接使う。E2E_DIST でビルド結果の場所を変えられる (既定はリポジトリの dist/)。

/** チェックが守っている実装ファイル。e2e:check (check-coverage.mjs) はこの文字列を拾って対応付ける。 */
const SOURCES: Record<string, string[]> = {
  D1: [
    "src/layouts/PostLayout.astro",
    "src/layouts/PageLayout.astro",
    "src/layouts/ListLayout.astro",
    "src/components/Prose.astro",
    "src/pages/index.astro",
    "src/pages/404.astro",
  ],
  D2: [
    "src/components/mdx/Image.astro",
    "src/components/mdx/LazyImg.astro",
    "src/components/mdx/AmazonCard.astro",
    "src/components/mdx/index.ts",
  ],
  D3: [
    "src/layouts/BaseLayout.astro",
    "src/components/SEO.astro",
    "src/layouts/PostLayout.astro",
    "src/lib/posts.ts",
    "src/lib/text.ts",
    "src/site.config.ts",
  ],
  D4: [
    "src/lib/posts.ts",
    "src/lib/e2e-fixtures.ts",
    "src/content.config.ts",
    "astro.config.mjs",
    "src/pages/feed.xml.ts",
    "src/pages/index.astro",
    "src/pages/posts/index.astro",
    "src/pages/tags/index.astro",
  ],
  // ディレクトリの指定 (末尾が /) は、どのテストにも書かれていない新しいファイルをこの spec に結び付けるので、
  // 移行前のリンク切れのテスト (quality.spec の sources("src/pages/")) と同じ範囲にとどめる
  D5: ["src/pages/", "astro.config.mjs"],
  D6: [
    "src/pages/tags/[tag].astro",
    "src/pages/tags/index.astro",
    "src/components/TagLink.astro",
    "src/components/PostList.astro",
    "src/layouts/ListLayout.astro",
    "src/lib/post-utils.ts",
    "astro.config.mjs",
    "src/site.config.ts",
  ],
  D7: [
    "src/pages/tags/[tag].astro",
    "src/layouts/PostLayout.astro",
    "src/components/TagLink.astro",
    "src/lib/post-utils.ts",
  ],
  D8: [
    "src/pages/posts/[...slug].astro",
    "src/pages/posts/index.astro",
    "src/lib/post-utils.ts",
    "src/lib/posts.ts",
    "src/components/post/PostNav.astro",
  ],
  D9: [
    "src/pages/posts/[...slug].astro",
    "src/lib/post-utils.ts",
    "src/layouts/PostLayout.astro",
    "src/components/PostList.astro",
  ],
  D10: [
    "src/lib/posts.ts",
    "src/content.config.ts",
    "astro.config.mjs",
    "src/pages/feed.xml.ts",
    "src/pages/posts/[...slug].astro",
  ],
  D11: [
    "src/pages/og/posts/[slug].png.ts",
    "src/lib/og-image.ts",
    "src/lib/posts.ts",
    "src/site.config.ts",
  ],
  D12: [
    "src/pages/[page].astro",
    "src/layouts/PageLayout.astro",
    "src/components/Breadcrumbs.astro",
    "src/components/Prose.astro",
    "src/content.config.ts",
  ],
  D13: [
    "src/components/post/TableOfContents.astro",
    "src/components/post/MobileToc.astro",
    "src/layouts/PostLayout.astro",
    "src/components/mdx/Heading.astro",
    "src/components/mdx/H2.astro",
    "src/components/mdx/H3.astro",
  ],
};

const dist =
  process.env.E2E_DIST ??
  fileURLToPath(new URL("../../dist/", import.meta.url));
let site: ReturnType<typeof loadSite> | undefined;
const getSite = () => {
  site ??= loadSite({ dist });
  return site;
};

for (const check of CHECKS) {
  const files = SOURCES[check.id] ?? [];
  test(`${check.id} ${check.title}`, {
    annotation: files.map((f) => ({ type: "source", description: f })),
  }, () => {
    expect(files, `${check.id} の SOURCES が無い`).not.toEqual([]);
    expect(runCheck(check, getSite()), "問題 (パス: 内容)").toEqual([]);
  });
}
