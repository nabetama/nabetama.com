// コミット済みの UI インベントリ (e2e/ui-baseline.json) に記録した要素が、代表ページでいまも同じように見えるかを確かめる。
// ベースラインはテンプレート (src/pages/ のファイル) ごとに、ヘッダー・フッター・ランドマーク・ボタンなどの要素と、
// PC 幅・スマホ幅で見えるかどうかを持つ。要素が消えた・見え方が変わったときは失敗する。
// 変更が意図どおりなら `pnpm e2e --skip-build --update-baseline` でベースラインを更新する。
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { isActuallyVisible } from "../lib/dom.mjs";
import { expect, MOBILE, sources, step, test } from "./fixtures";

type BaselineElement = {
  type: "interactive" | "structure" | "landmark";
  /** 要素が属する領域 (dom.mjs の collectUi が決める)。 */
  region: string;
  tag: string;
  selector: string;
  text: string;
  linkKind: string | null;
  href: string | null;
  ariaExpanded: boolean;
  viewports: { desktop: boolean; mobile: boolean };
};

type BaselineTemplate = {
  file: string;
  route: string;
  /** 巡回した代表ページ */
  path: string;
  kind: "page" | "not-found" | "endpoint";
  status: number | null;
  head: string[];
  elements: Record<string, BaselineElement>;
};

const baseline = JSON.parse(
  readFileSync(new URL("../ui-baseline.json", import.meta.url), "utf8"),
) as { templates: Record<string, BaselineTemplate> };

type Viewport = "desktop" | "mobile";
const VIEWPORT_NAMES: Record<Viewport, string> = {
  desktop: "PC 幅",
  mobile: "スマホ幅",
};

type VisibleWindow = { __e2eIsVisible: (el: Element) => boolean };

async function installVisibility(page: Page) {
  await page.addInitScript(
    `window.__e2eIsVisible = ${isActuallyVisible.toString()};`,
  );
}

function locate(page: Page, el: BaselineElement) {
  const loc = page.locator(el.selector);
  return el.text ? loc.filter({ hasText: el.text }) : loc;
}

/**
 * 要素が見つかる数と、そのうち見えるものがあるか。
 * インベントリ (dom.mjs の collectUi) と同じく、本文 (.prose) の中の要素は数えず、
 * 記録した領域 (main の中の aside にある目次は aside など) の要素だけを数える。
 */
async function inspect(page: Page, el: BaselineElement) {
  return locate(page, el).evaluateAll((all, el) => {
    const regionOf = (e: Element) => {
      const r = ["aside", "main", "header", "footer"].find((r) => e.closest(r));
      if (!r) return "body";
      return el.type === "landmark" && r === el.tag ? "body" : r;
    };
    const els = all.filter(
      (e) => !e.closest(".prose") && regionOf(e) === el.region,
    );
    return {
      count: els.length,
      visible: els.some((e) =>
        (window as unknown as VisibleWindow).__e2eIsVisible(e),
      ),
    };
  }, el);
}

function defineViewportTests(t: BaselineTemplate, viewport: Viewport) {
  const vpName = VIEWPORT_NAMES[viewport];
  const elements = Object.entries(t.elements);

  test(
    `記録した ${elements.length} 個の要素がそろい、${vpName}での見え方が変わっていない`,
    sources(t.file),
    async ({ page }) => {
      await installVisibility(page);
      await step(page, `${vpName}で ${t.path} を開く`, () => page.goto(t.path));
      const problems: string[] = [];
      for (const [key, el] of elements) {
        const { count, visible } = await inspect(page, el);
        const expected = el.viewports[viewport];
        if (count === 0) problems.push(`消えた: ${key}`);
        else if (visible !== expected)
          problems.push(
            `${expected ? "見えなくなった" : "見えるようになった"}: ${key}`,
          );
      }
      expect(problems, `${t.path} (${vpName}) のベースラインとの違い`).toEqual(
        [],
      );
    },
  );

  for (const [key, el] of elements) {
    if (!el.ariaExpanded || !el.viewports[viewport]) continue;
    test(
      `${key} を${vpName}でクリックすると aria-expanded が切り替わる`,
      sources(t.file),
      async ({ page }) => {
        await test.step(`${vpName}で ${t.path} を開く`, () =>
          page.goto(t.path));
        const target = locate(page, el).first();
        const before = await target.getAttribute("aria-expanded");
        await test.step(`${key} をクリックする`, () => target.click());
        await expect(target).not.toHaveAttribute("aria-expanded", before ?? "");
        await test.step("もう一度クリックして元に戻す", () => target.click());
        await expect(target).toHaveAttribute("aria-expanded", before ?? "");
      },
    );
  }
}

for (const t of Object.values(baseline.templates)) {
  test.describe(`[UI インベントリ] ${t.route} (${t.file})`, () => {
    if (t.kind === "endpoint") {
      test(
        `${t.path} が ${t.status} を返す`,
        sources(t.file),
        async ({ request }) => {
          expect((await request.get(t.path)).status()).toBe(t.status);
        },
      );
      return;
    }

    test(
      `${t.path} が ${t.status} を返し、記録した head 要素がそろっている`,
      sources(t.file),
      async ({ page }) => {
        const res = await step(page, `${t.path} を開く`, () =>
          page.goto(t.path),
        );
        expect(res?.status()).toBe(t.status);
        const missing: string[] = [];
        for (const h of t.head) {
          if ((await page.locator(`head ${h}`).count()) === 0) missing.push(h);
        }
        expect(missing, "head から消えた要素").toEqual([]);
      },
    );

    test.describe("PC 幅", () => defineViewportTests(t, "desktop"));
    test.describe("スマホ幅", () => {
      test.use(MOBILE);
      defineViewportTests(t, "mobile");
    });
  });
}
