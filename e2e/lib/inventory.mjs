// UI インベントリ: ビルド済みサイトの代表ページを開いて、ページテンプレート (src/pages/ のファイル) ごとに
// 「どの UI 要素が PC 幅・スマホ幅で見えるか」を記録する。
// ベースライン (e2e/ui-baseline.json) と比べて UI の追加・削除を検知する。
// ベースラインの要素が見えることは e2e/tests/ui-inventory.spec.ts が確かめる。
import { execFileSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { chromium } from "@playwright/test";
import { collectUi, isActuallyVisible } from "./dom.mjs";

export const ROOT = new URL("../../", import.meta.url).pathname;
const PAGES_DIR = join(ROOT, "src/pages");
export const BASELINE_PATH = join(ROOT, "e2e/ui-baseline.json");

export const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  mobile: {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  },
};

/**
 * テンプレートごとに開く代表ページ。記事・タグは E2E 専用のフィクスチャ (e2e/fixtures/) を開くので、
 * 実記事を足しても結果は変わらない。src/pages/ にページを足したら、ここに代表ページを足す。
 */
export const REPRESENTATIVES = {
  "src/pages/index.astro": "/",
  "src/pages/posts/index.astro": "/posts/",
  "src/pages/posts/[...slug].astro": "/posts/e2e-catalog/",
  "src/pages/tags/index.astro": "/tags/",
  "src/pages/tags/[tag].astro": "/tags/e2e-common/",
  "src/pages/[page].astro": "/about/",
  "src/pages/404.astro": "/__e2e-not-found__/",
  "src/pages/feed.xml.ts": "/feed.xml",
  "src/pages/og/posts/[slug].png.ts": "/og/posts/e2e-newer.png",
};

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** src/pages/ のテンプレートと、その代表ページ。代表ページが決まっていないテンプレートがあればエラー。 */
export function discoverTemplates() {
  const files = walk(PAGES_DIR)
    .filter((f) => /\.(astro|md|mdx|ts|js)$/.test(f))
    .map((f) => `src/pages/${relative(PAGES_DIR, f)}`)
    .sort();
  const missing = files.filter((f) => !(f in REPRESENTATIVES));
  if (missing.length) {
    throw new Error(
      `代表ページが決まっていないテンプレートがある: ${missing.join(", ")}。e2e/lib/inventory.mjs の REPRESENTATIVES に足す。`,
    );
  }
  return files.map((file) => {
    const rel = file.replace(/^src\/pages\//, "");
    const isEndpoint = /\.(ts|js)$/.test(rel);
    let route = `/${rel.replace(/\.(astro|md|mdx|ts|js)$/, "")}`;
    if (!isEndpoint)
      route = `${route.replace(/(^|\/)index$/, "")}/`.replace(/\/+$/, "/");
    return {
      file,
      route,
      path: REPRESENTATIVES[file],
      kind: isEndpoint
        ? "endpoint"
        : rel === "404.astro"
          ? "not-found"
          : "page",
    };
  });
}

/** @param {{baseURL: string}} opts */
export async function collectInventory({ baseURL }) {
  const templates = discoverTemplates();
  const browser = await chromium.launch();
  const result = {
    generatedAt: new Date().toISOString(),
    commit: gitHead(),
    templates: {},
  };
  try {
    for (const [vpName, vp] of Object.entries(VIEWPORTS)) {
      const context = await browser.newContext({ ...vp, locale: "ja-JP" });
      await context.addInitScript(
        `window.__e2eIsVisible = ${isActuallyVisible.toString()};`,
      );
      // 画像・フォントと外部への通信は UI の収集に要らない
      const origin = new URL(baseURL).origin;
      await context.route(
        (url) =>
          url.origin !== origin ||
          /\.(png|jpe?g|gif|webp|avif|svg|woff2?)$/.test(url.pathname),
        (r) => r.abort(),
      );
      await runPool(templates, 6, async (t) => {
        result.templates[t.file] ??= {
          file: t.file,
          route: t.route,
          path: t.path,
          kind: t.kind,
          status: null,
          head: [],
          elements: {},
        };
        const entry = result.templates[t.file];
        const url = new URL(t.path, baseURL).href;
        if (t.kind === "endpoint") {
          if (vpName !== "desktop") return;
          const res = await context.request.get(url);
          entry.status = res.status();
          entry.contentType = res.headers()["content-type"] ?? "";
          return;
        }
        const page = await context.newPage();
        try {
          // UI はページ自身の DOM から集めるため、load イベントは待たない
          const res = await page.goto(url, { waitUntil: "domcontentloaded" });
          entry.status ??= res?.status() ?? null;
          const ui = await page.evaluate(collectUi);
          entry.head = [...new Set([...entry.head, ...ui.head])].sort();
          for (const item of ui.items) {
            entry.elements[item.key] ??= { ...item, viewports: {} };
            entry.elements[item.key].viewports[vpName] = item.visible;
          }
        } finally {
          await page.close();
        }
      });
      await context.close();
    }
  } finally {
    await browser.close();
  }
  for (const t of Object.values(result.templates)) {
    for (const el of Object.values(t.elements)) {
      el.viewports.desktop ??= false;
      el.viewports.mobile ??= false;
      delete el.visible;
    }
    t.elements = Object.fromEntries(
      Object.entries(t.elements).sort(([a], [b]) => a.localeCompare(b)),
    );
  }
  result.templates = Object.fromEntries(
    Object.entries(result.templates).sort(([a], [b]) => a.localeCompare(b)),
  );
  return result;
}

async function runPool(items, size, fn) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(size, queue.length) }, async () => {
      while (queue.length) await fn(queue.shift());
    }),
  );
}

function gitHead() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

export function loadBaseline() {
  return existsSync(BASELINE_PATH)
    ? JSON.parse(readFileSync(BASELINE_PATH, "utf8"))
    : null;
}

export function saveBaseline(inv) {
  writeFileSync(
    BASELINE_PATH,
    `${JSON.stringify(stripVolatile(inv), null, 2)}\n`,
  );
}

/** ベースラインには実行ごとに変わる値 (収集日時) を入れない。 */
function stripVolatile(inv) {
  const templates = {};
  for (const [file, t] of Object.entries(inv.templates)) {
    const elements = {};
    for (const [key, el] of Object.entries(t.elements)) {
      elements[key] = {
        type: el.type,
        region: el.region,
        tag: el.tag,
        selector: el.selector,
        text: el.text,
        linkKind: el.linkKind,
        href: el.href,
        ariaExpanded: el.ariaExpanded,
        viewports: {
          desktop: el.viewports.desktop,
          mobile: el.viewports.mobile,
        },
      };
    }
    templates[file] = {
      file,
      route: t.route,
      path: t.path,
      kind: t.kind,
      status: t.status,
      head: t.head,
      elements,
    };
  }
  return { commit: inv.commit, updatedAt: inv.generatedAt, templates };
}

/** ベースラインとの差分。 */
export function diffInventory(baseline, current) {
  const diff = {
    baselineCommit: baseline?.commit ?? null,
    baselineUpdatedAt: baseline?.updatedAt ?? null,
    hasBaseline: !!baseline,
    addedTemplates: [],
    removedTemplates: [],
    changes: [],
  };
  if (!baseline) return diff;
  const b = baseline.templates;
  const c = current.templates;
  for (const file of Object.keys(c))
    if (!b[file]) diff.addedTemplates.push({ file, route: c[file].route });
  for (const file of Object.keys(b))
    if (!c[file]) diff.removedTemplates.push({ file, route: b[file].route });
  for (const file of Object.keys(c)) {
    if (!b[file]) continue;
    const bt = b[file];
    const ct = c[file];
    const added = [];
    const removed = [];
    const visibility = [];
    for (const key of Object.keys(ct.elements)) {
      if (!bt.elements[key]) added.push(key);
      else {
        for (const vp of ["desktop", "mobile"]) {
          const before = bt.elements[key].viewports[vp];
          const after = ct.elements[key].viewports[vp];
          if (before !== after) {
            visibility.push({
              key,
              viewport: vp,
              before,
              after,
              references: findReferences(bt.elements[key]),
            });
          }
        }
      }
    }
    for (const key of Object.keys(bt.elements))
      if (!ct.elements[key]) removed.push(key);
    const headAdded = ct.head.filter((h) => !bt.head.includes(h));
    const headRemoved = bt.head.filter((h) => !ct.head.includes(h));
    const statusChanged =
      bt.status !== ct.status ? { before: bt.status, after: ct.status } : null;
    if (
      added.length ||
      removed.length ||
      visibility.length ||
      headAdded.length ||
      headRemoved.length ||
      statusChanged
    ) {
      diff.changes.push({
        file,
        route: ct.route,
        added,
        removed: removed.map((key) => ({
          key,
          references: findReferences(bt.elements[key]),
        })),
        visibility,
        headAdded,
        headRemoved,
        statusChanged,
      });
    }
  }
  diff.changeCount =
    diff.addedTemplates.length +
    diff.removedTemplates.length +
    diff.changes.reduce(
      (n, ch) =>
        n +
        ch.added.length +
        ch.removed.length +
        ch.visibility.length +
        ch.headAdded.length +
        ch.headRemoved.length +
        (ch.statusChanged ? 1 : 0),
      0,
    );
  return diff;
}

/** 削除された要素を参照している手書きテストの行を探す。 */
function findReferences(el) {
  const needles = [];
  const idMatch = el.selector.match(/#([\w-]+)/);
  if (idMatch) needles.push(`#${idMatch[1]}`);
  const aria = el.selector.match(/aria-label="([^"]+)"/);
  if (aria) needles.push(aria[1]);
  if (el.text) needles.push(`"${el.text}"`);
  if (el.href && el.linkKind === "internal") needles.push(`"${el.href}"`);
  const refs = [];
  const dir = join(ROOT, "e2e/tests");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".spec.ts"))) {
    const lines = readFileSync(join(dir, f), "utf8").split("\n");
    lines.forEach((line, i) => {
      if (needles.some((n) => line.includes(n)))
        refs.push(`e2e/tests/${f}:${i + 1}`);
    });
  }
  return refs;
}

/** ベースライン以降に変更されたソース (コミット済み + 作業ツリー)。 */
export function changedSourcesSince(commit) {
  const files = new Set();
  const run = (args) => {
    try {
      return execFileSync("git", args, { cwd: ROOT })
        .toString()
        .split("\n")
        .filter(Boolean);
    } catch {
      return [];
    }
  };
  if (commit)
    for (const f of run([
      "diff",
      "--name-only",
      commit,
      "--",
      "src",
      "public",
      "astro.config.mjs",
    ]))
      files.add(f);
  for (const line of run([
    "status",
    "--porcelain",
    "--",
    "src",
    "public",
    "astro.config.mjs",
  ]))
    files.add(line.slice(3));
  return [...files].sort();
}
