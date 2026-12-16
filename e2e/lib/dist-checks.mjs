// ビルド後の dist/ の HTML を node で読み、全ページに対する不変条件 (D1〜D13) を確かめる。ブラウザは使わない。
//
// loadSite() が dist/ とフロントマターを 1 回だけ読み、CHECKS の各チェックはその結果だけを見る純粋な関数。
// コマンド (check-dist.mjs) と Playwright のテスト (tests/dist.spec.ts) は同じ CHECKS を回す。
// HTML の読み取りは正規表現と小さな自前の処理で行い、依存パッケージは使わない。
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MIN_POSTS_FOR_INDEXED_TAG,
  OG_IMAGE_SIZE,
  SITE,
} from "../../src/site.config.ts";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));

export const CONFIG = {
  origin: SITE.url,
  name: SITE.name,
  lang: SITE.lang,
  minPostsForIndexedTag: MIN_POSTS_FOR_INDEXED_TAG,
  ogImageSize: OG_IMAGE_SIZE,
};

/**
 * 実記事 (人が書く) がチェックに違反していても、記事は直さずに許す問題。理由を必ず書く。
 * check・path が同じで、内容に match を含む問題だけを許す。
 * 違反しなくなった項目は「許可リストに残っている」問題として報告するので、そのときは消す。
 * @type {{ check: string; path: string; match: string; reason: string }[]}
 */
export const ALLOWLIST = [
  {
    check: "D1",
    path: "/posts/2023-10-16/",
    match: "本文 (.prose) の中に h1",
    reason: "本文の見出しを # (h1) で書いている (5 個)",
  },
  {
    check: "D1",
    path: "/posts/2023-10-24/",
    match: "本文 (.prose) の中に h1",
    reason: "本文の見出しを # (h1) で書いている (1 個)",
  },
  {
    check: "D2",
    path: "/posts/2022-11-23/",
    match: "alt が空の img",
    reason: "imgur の画像 2 枚を alt なし (![](...)) で載せている",
  },
  {
    check: "D2",
    path: "/posts/2023-10-02/",
    match: "alt が空の img",
    reason: "imgur の画像 1 枚を alt なし (![](...)) で載せている",
  },
  {
    check: "D5",
    path: "/posts/2024-02-16/",
    match: "/image.jpg",
    reason:
      "コードブロックの中の例 (https://nabetama.com/image.jpg) を firstImageUrl が本文の最初の画像として拾い、og:image・twitter:image が存在しない画像を指す (実装の問題。この仕事では直さない)",
  },
];

// ---------------------------------------------------------------------------
// HTML の読み取り

const TAG_BODY = `((?:[^>"']|"[^"]*"|'[^']*')*)`;
const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
    const hex = e[1] === "x" || e[1] === "X";
    return String.fromCodePoint(
      Number.parseInt(e.slice(hex ? 2 : 1), hex ? 16 : 10),
    );
  });
}

function parseAttrs(s) {
  const attrs = {};
  for (const m of s.matchAll(
    /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g,
  )) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

/** コメントと script・style の中身を消す (タグ自体は src などを見るため残す)。 */
function strip(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      new RegExp(`<(script|style)\\b${TAG_BODY}>[\\s\\S]*?</\\1>`, "gi"),
      "<$1$2></$1>",
    );
}

/** name の開始タグ。start・end は開始タグの位置。 */
function findTags(html, name) {
  const re = new RegExp(`<${name}(?=[\\s/>])${TAG_BODY}>`, "gi");
  return [...html.matchAll(re)].map((m) => ({
    attrs: parseAttrs(m[1]),
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/** 開始タグ tag に対応する閉じタグまでの中身。 */
function inner(html, name, tag) {
  const re = new RegExp(`<(/?)${name}(?=[\\s/>])${TAG_BODY}>`, "gi");
  re.lastIndex = tag.end;
  let depth = 1;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0)
      return {
        start: tag.end,
        end: m.index,
        html: html.slice(tag.end, m.index),
      };
  }
  return { start: tag.end, end: html.length, html: html.slice(tag.end) };
}

function text(html) {
  return decodeEntities(html.replace(new RegExp(`<${TAG_BODY}>`, "g"), ""))
    .replace(/\s+/g, " ")
    .trim();
}

const hasClass = (tag, c) => (tag.attrs.class ?? "").split(/\s+/).includes(c);
const within = (tag, range) =>
  range !== null && tag.start >= range.start && tag.start < range.end;

function firstInner(html, name, pred) {
  const tag = findTags(html, name).find(pred);
  return tag ? inner(html, name, tag) : null;
}

function meta(html, key) {
  const tag = findTags(html, "meta").find(
    (t) => t.attrs.property === key || t.attrs.name === key,
  );
  return tag?.attrs.content;
}

const linkRel = (html, rel) =>
  findTags(html, "link").filter((t) =>
    (t.attrs.rel ?? "").split(/\s+/).includes(rel),
  );

const isNoindex = (html) => /\bnoindex\b/.test(meta(html, "robots") ?? "");

// ---------------------------------------------------------------------------
// URL とファイル

/** サイト内の URL のパス (デコード済み)。外部・アンカーだけなどは null。 */
function sitePath(site, ref, from = "/") {
  if (!ref || /^(#|mailto:|tel:|javascript:|data:)/i.test(ref)) return null;
  let url;
  try {
    url = new URL(ref, site.config.origin + from);
  } catch {
    return null;
  }
  if (url.origin !== site.config.origin) return null;
  try {
    return decodeURI(url.pathname).normalize("NFC");
  } catch {
    return url.pathname;
  }
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function existsInDist(site, path) {
  if (path.endsWith("/")) return site.files.has(`${path}index.html`);
  return site.files.has(path) || site.files.has(`${path}/index.html`);
}

const ARTICLE = /^\/posts\/([^/]+)\/$/;
const TAG_PAGE = /^\/tags\/([^/]+)\/$/;
const FIXTURE_URL = /\/(posts|tags)\/e2e-/;
const postPath = (id) => `/posts/${id}/`;
const tagPath = (tag) => `/tags/${tag}/`;

// ---------------------------------------------------------------------------
// サイトの読み込み

/** ファイルの位置からページのパス。a/index.html → /a/、404.html → /404/ */
function pagePathOf(file) {
  if (file === "/index.html") return "/";
  if (file.endsWith("/index.html")) return file.slice(0, -"index.html".length);
  return `${file.slice(0, -".html".length)}/`;
}

/**
 * チェックが見るサイトの情報を組み立てる。loadSite() と単体テストが使う。
 * pages はページのパス → HTML、files は dist の全ファイルの URL パス (/a/index.html)。
 */
export function buildSite({
  pages,
  files = [],
  sitemapXml = "",
  feedXml = "",
  content = {},
  pngSizes = {},
  config = CONFIG,
}) {
  const rawPages = new Map(
    Object.entries(pages).map(([p, html]) => [p.normalize("NFC"), html]),
  );
  const pageMap = new Map([...rawPages].map(([p, html]) => [p, strip(html)]));
  const fileSet = new Set([...files].map((f) => f.normalize("NFC")));
  for (const p of pageMap.keys()) {
    if (p === "/404/") fileSet.add("/404.html");
    else fileSet.add(`${p}index.html`);
  }
  const site = {
    config,
    pages: pageMap,
    /** script (JSON-LD など) やコメントを残した HTML。D4 のフィクスチャの漏れの検索に使う。 */
    rawPages,
    files: fileSet,
    feed: feedXml,
    sitemapUrls: [...sitemapXml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) =>
      decodeEntities(m[1].trim()),
    ),
    content: {
      posts: content.posts ?? [],
      fixtures: content.fixtures ?? [],
      pages: content.pages ?? [],
    },
    pngSizes: new Map(Object.entries(pngSizes)),
    views: new Map(),
  };
  site.sitemap = new Set(
    site.sitemapUrls.map((u) => sitePath(site, u)).filter((p) => p !== null),
  );
  return site;
}

/** ページごとに 1 回だけ読む部分 (本文の範囲・タグのリンク)。 */
function view(site, path) {
  const cached = site.views.get(path);
  if (cached) return cached;
  const html = site.pages.get(path) ?? "";
  const prose = firstInner(html, "div", (t) => hasClass(t, "prose"));
  const tags = [];
  for (const a of findTags(html, "a")) {
    if (within(a, prose)) continue;
    const tag = sitePath(site, a.attrs.href)?.match(TAG_PAGE)?.[1];
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  const v = { html, prose, tags };
  site.views.set(path, v);
  return v;
}

/** PostList (article.post-list-item) に並ぶ記事。並び順のまま。 */
function listedPosts(site, html) {
  return findTags(html, "article")
    .filter((t) => hasClass(t, "post-list-item"))
    .map((t) => {
      const body = inner(html, "article", t).html;
      const href = findTags(body, "a")
        .map((a) => sitePath(site, a.attrs.href))
        .find((p) => p && ARTICLE.test(p));
      const datetime = findTags(body, "time")[0]?.attrs.datetime ?? "";
      return { path: href ?? "", datetime };
    });
}

const articlePaths = (site) =>
  [...site.pages.keys()].filter((p) => ARTICLE.test(p));
const tagPagePaths = (site) =>
  [...site.pages.keys()].filter((p) => TAG_PAGE.test(p));
const fixtureIds = (site) =>
  new Set(site.content.fixtures.filter((p) => !p.draft).map((p) => p.id));
const isFixturePath = (path) => FIXTURE_URL.test(path);

export function pngSize(buf) {
  const sig = "89504e470d0a1a0a";
  if (buf.length < 24 || buf.subarray(0, 8).toString("hex") !== sig)
    return null;
  if (buf.subarray(12, 16).toString("latin1") !== "IHDR") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

export function parseFrontmatter(source) {
  const fm = source.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  const scalar = (key) =>
    fm
      .match(new RegExp(`^${key}:[ \\t]*(.*)$`, "m"))?.[1]
      .trim()
      .replace(/^(["'])(.*)\1$/, "$2");
  const quoted = (s) =>
    [...s.matchAll(/"([^"]*)"|'([^']*)'|([^,\s"'][^,]*)/g)].map((m) =>
      (m[1] ?? m[2] ?? m[3]).trim(),
    );
  const inline = fm.match(/^tags:[ \t]*\[(.*)\][ \t]*$/m)?.[1];
  const block = fm.match(/^tags:[ \t]*\r?\n((?:[ \t]+-.*\r?\n?)+)/m)?.[1];
  const tags =
    inline !== undefined
      ? quoted(inline)
      : block
        ? block.split(/\r?\n/).flatMap((l) => quoted(l.replace(/^\s*-\s*/, "")))
        : [];
  return {
    draft: scalar("draft") === "true",
    lang: scalar("lang") || undefined,
    tags,
  };
}

function readContent(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.mdx?$/.test(f))
    .sort()
    .map((f) => ({
      id: f.replace(/\.mdx?$/, ""),
      file: relative(ROOT, join(dir, f)).split(sep).join("/"),
      ...parseFrontmatter(readFileSync(join(dir, f), "utf8")),
    }));
}

function walk(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return walk(full, base);
    return [`/${relative(base, full).split(sep).join("/")}`];
  });
}

function readHead(file, bytes) {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(bytes);
    const n = readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

/** dist/ とフロントマター (src/content・e2e/fixtures) を読む。 */
export function loadSite({
  dist = join(ROOT, "dist"),
  root = ROOT,
  config = CONFIG,
} = {}) {
  if (!existsSync(join(dist, "index.html"))) {
    throw new Error(
      `${dist} にビルド結果が無い。先に E2E_FIXTURES=1 pnpm build を実行する`,
    );
  }
  const files = walk(dist);
  const read = (f) => readFileSync(join(dist, f), "utf8");
  const pages = {};
  for (const f of files.filter((f) => f.endsWith(".html")))
    pages[pagePathOf(f)] = read(f);
  const pngSizes = {};
  for (const f of files.filter((f) => f.endsWith(".png")))
    pngSizes[f] = pngSize(readHead(join(dist, f), 24));
  const sitemaps = files.filter((f) => /^\/sitemap-\d+\.xml$/.test(f));
  return buildSite({
    pages,
    files,
    sitemapXml: sitemaps.map(read).join("\n"),
    feedXml: files.includes("/feed.xml") ? read("/feed.xml") : "",
    content: {
      posts: readContent(join(root, "src/content/posts")),
      fixtures: readContent(join(root, "e2e/fixtures/content/posts")),
      pages: readContent(join(root, "src/content/pages")),
    },
    pngSizes,
    config,
  });
}

// ---------------------------------------------------------------------------
// チェック

/** @typedef {{ path: string; message: string }} Problem */

/**
 * @type {{ id: string; title: string; run: (site: ReturnType<typeof buildSite>) => Problem[] }[]}
 */
export const CHECKS = [
  {
    id: "D1",
    title: "h1 が 1 つ (記事は本文の外に 1 つ・本文の中に 0)",
    run(site) {
      const out = [];
      for (const path of site.pages.keys()) {
        const { html, prose } = view(site, path);
        const h1s = findTags(html, "h1");
        if (!ARTICLE.test(path)) {
          if (h1s.length !== 1)
            out.push({ path, message: `h1 が ${h1s.length} 個` });
          continue;
        }
        if (!prose) {
          out.push({ path, message: "本文 (.prose) が無い" });
          continue;
        }
        const inside = h1s.filter((t) => within(t, prose)).length;
        if (h1s.length - inside !== 1)
          out.push({
            path,
            message: `本文の外の h1 が ${h1s.length - inside} 個`,
          });
        if (inside > 0)
          out.push({
            path,
            message: `本文 (.prose) の中に h1 が ${inside} 個`,
          });
      }
      return out;
    },
  },
  {
    id: "D2",
    title: "img に空でない alt があり、同一オリジンの画像が dist にある",
    run(site) {
      const out = [];
      for (const [path, html] of site.pages) {
        for (const img of findTags(html, "img")) {
          const src = img.attrs.src ?? "";
          if (!img.attrs.alt?.trim())
            out.push({ path, message: `alt が空の img: ${src}` });
          const target = sitePath(site, src, path);
          if (target !== null && !existsInDist(site, target))
            out.push({ path, message: `img の画像が dist に無い: ${target}` });
        }
      }
      return out;
    },
  },
  {
    id: "D3",
    title: "head の title・description・canonical・OGP・lang・RSS",
    run(site) {
      const out = [];
      const { origin } = site.config;
      for (const [path, html] of site.pages) {
        const miss = (message) => out.push({ path, message });
        if (!text(firstInner(html, "title", () => true)?.html ?? ""))
          miss("title が空");
        if (!meta(html, "description")?.trim()) miss("meta description が空");
        const canonical = linkRel(html, "canonical")[0]?.attrs.href;
        const expected = origin + path;
        if (!canonical || sitePath(site, canonical) !== path)
          miss(`canonical が ${expected} でない: ${canonical}`);
        if (!meta(html, "og:title")?.trim()) miss("og:title が空");
        if (meta(html, "og:url") !== canonical)
          miss(`og:url が canonical と違う: ${meta(html, "og:url")}`);
        if (!/^https?:\/\//.test(meta(html, "og:image") ?? ""))
          miss(`og:image が http(s) の URL でない: ${meta(html, "og:image")}`);
        const lang = findTags(html, "html")[0]?.attrs.lang;
        if (!lang) miss("html の lang が無い");
        const rss = linkRel(html, "alternate").some(
          (t) => t.attrs.type === "application/rss+xml" && t.attrs.href,
        );
        if (!rss) miss("RSS の link[rel=alternate] が無い");
        if (ARTICLE.test(path)) {
          if (meta(html, "og:type") !== "article")
            miss(`og:type が article でない: ${meta(html, "og:type")}`);
          if (!meta(html, "article:published_time"))
            miss("article:published_time が無い");
        }
      }
      return out;
    },
  },
  {
    id: "D4",
    title:
      "sitemap の URL が dist にあり、フィクスチャが本物のページ・sitemap・フィードに出ない",
    run(site) {
      const out = [];
      for (const url of site.sitemapUrls) {
        const path = sitePath(site, url);
        if (path === null)
          out.push({ path: "sitemap", message: `サイト外の URL: ${url}` });
        else if (!existsInDist(site, path))
          out.push({ path: "sitemap", message: `dist に無い: ${path}` });
        else if (isFixturePath(path))
          out.push({ path: "sitemap", message: `フィクスチャの URL: ${path}` });
      }
      for (const m of site.feed.matchAll(/\/(?:posts|tags)\/e2e-[^\s"<&]*/g))
        out.push({ path: "feed.xml", message: `フィクスチャの URL: ${m[0]}` });
      // リンクに限らず、JSON-LD・link 要素・属性など HTML のどこかにフィクスチャの URL があれば漏れとみなす
      for (const [path, html] of site.rawPages) {
        if (isFixturePath(path)) continue;
        const found = new Set(
          [...html.matchAll(/\/(?:posts|tags)\/e2e-[^\s"'<>&?#)]*/g)].map(
            (m) => m[0],
          ),
        );
        for (const url of found)
          out.push({ path, message: `フィクスチャの URL: ${url}` });
      }
      const prefixed = (s) => s.startsWith("e2e-");
      for (const post of site.content.fixtures) {
        if (!prefixed(post.id))
          out.push({
            path: post.file,
            message: `フィクスチャの id が e2e- で始まらない: ${post.id}`,
          });
        for (const tag of post.tags.filter((t) => !prefixed(t)))
          out.push({
            path: post.file,
            message: `フィクスチャのタグが e2e- で始まらない: ${tag}`,
          });
      }
      for (const post of site.content.posts) {
        if (prefixed(post.id))
          out.push({
            path: post.file,
            message: `実記事の id が e2e- で始まる: ${post.id}`,
          });
        for (const tag of post.tags.filter(prefixed))
          out.push({
            path: post.file,
            message: `実記事のタグが e2e- で始まる: ${tag}`,
          });
      }
      return out;
    },
  },
  {
    id: "D5",
    title: "サイト内へのリンクと同一オリジンのリソースの参照先が dist にある",
    run(site) {
      const out = [];
      const anyTag = new RegExp(
        `<[a-z][a-z0-9-]*(?=[\\s/>])${TAG_BODY}>`,
        "gi",
      );
      for (const [path, html] of site.pages) {
        const broken = new Set();
        for (const m of html.matchAll(anyTag)) {
          const attrs = parseAttrs(m[1]);
          // canonical は自分の URL (404 では /404/ という仮の URL)。D3 が確かめる
          if ((attrs.rel ?? "").split(/\s+/).includes("canonical")) continue;
          const refs = [attrs.href, attrs.src];
          if (attrs.srcset)
            refs.push(
              ...attrs.srcset.split(",").map((s) => s.trim().split(/\s+/)[0]),
            );
          const key = attrs.property ?? attrs.name;
          if (key === "og:image" || key === "twitter:image")
            refs.push(attrs.content);
          for (const ref of refs) {
            const target = sitePath(site, ref, path);
            if (target !== null && !existsInDist(site, target))
              broken.add(target);
          }
        }
        for (const target of broken)
          out.push({ path, message: `参照先が dist に無い: ${target}` });
      }
      return out;
    },
  },
  {
    id: "D6",
    title:
      "タグページが /tags/ と一致し、新しい順で、記事数に応じて noindex・sitemap が決まる",
    run(site) {
      const out = [];
      const index = site.pages.get("/tags/");
      if (index === undefined)
        return [{ path: "/tags/", message: "ページが無い" }];
      const listed = new Map();
      for (const a of findTags(index, "a")) {
        const tag = sitePath(site, a.attrs.href)?.match(TAG_PAGE)?.[1];
        const count = inner(index, "a", a).html.match(
          /aria-label="(\d+) 件"/,
        )?.[1];
        if (tag && count) listed.set(tag, Number(count));
      }
      if (listed.size === 0)
        out.push({ path: "/tags/", message: "タグが 1 つも載っていない" });
      for (const tag of listed.keys())
        if (!site.pages.has(tagPath(tag)))
          out.push({
            path: "/tags/",
            message: `タグのページが無い: ${tagPath(tag)}`,
          });
      const fixtureTags = new Set(site.content.fixtures.flatMap((p) => p.tags));
      const { name, minPostsForIndexedTag: min } = site.config;
      for (const path of tagPagePaths(site)) {
        const tag = path.match(TAG_PAGE)[1];
        const fixture = fixtureTags.has(tag) || isFixturePath(path);
        const { html } = view(site, path);
        const posts = listedPosts(site, html);
        const problem = (message) => out.push({ path, message });
        if (posts.length === 0) problem("記事が 0 件");
        if (!fixture && !listed.has(tag)) problem("/tags/ に載っていない");
        if (!fixture && listed.has(tag) && listed.get(tag) !== posts.length)
          problem(
            `/tags/ の記事数 ${listed.get(tag)} とページの記事数 ${posts.length} が違う`,
          );
        const h1 = text(firstInner(html, "h1", () => true)?.html ?? "");
        if (h1 !== `${tag} の記事`)
          problem(`h1 が「${tag} の記事」でない: ${h1}`);
        const title = text(firstInner(html, "title", () => true)?.html ?? "");
        if (title !== `${tag} の記事 | ${name}`)
          problem(`title が「${tag} の記事 | ${name}」でない: ${title}`);
        posts.forEach((p, i) => {
          if (i > 0 && p.datetime > posts[i - 1].datetime)
            problem(
              `新しい順でない: ${posts[i - 1].path} (${posts[i - 1].datetime}) の後に ${p.path} (${p.datetime})`,
            );
        });
        const thin = posts.length < min;
        if (thin !== isNoindex(html))
          problem(
            `記事 ${posts.length} 件で noindex ${isNoindex(html) ? "が付いている" : "が無い"}`,
          );
        if (!fixture && thin === site.sitemap.has(path))
          problem(
            `記事 ${posts.length} 件で sitemap に${thin ? "ある" : "無い"}`,
          );
      }
      return out;
    },
  },
  {
    id: "D7",
    title:
      "記事のタグのページにその記事が載り、タグページの記事はそのタグを持つ",
    run(site) {
      const out = [];
      for (const path of articlePaths(site)) {
        for (const tag of view(site, path).tags) {
          const tagHtml = site.pages.get(tagPath(tag));
          if (tagHtml === undefined) continue; // リンク切れは D5
          if (!listedPosts(site, tagHtml).some((p) => p.path === path))
            out.push({ path, message: `タグ ${tag} のページに載っていない` });
        }
      }
      for (const path of tagPagePaths(site)) {
        const tag = path.match(TAG_PAGE)[1];
        for (const post of listedPosts(site, site.pages.get(path))) {
          if (!site.pages.has(post.path)) continue; // リンク切れは D5
          if (!view(site, post.path).tags.includes(tag))
            out.push({
              path,
              message: `${post.path} はタグ ${tag} を持たない`,
            });
        }
      }
      return out;
    },
  },
  {
    id: "D8",
    title: "前後の記事 (rel=prev / rel=next) が記事一覧の隣を指す",
    run(site) {
      const out = [];
      const index = site.pages.get("/posts/");
      if (index === undefined)
        return [{ path: "/posts/", message: "ページが無い" }];
      const real = listedPosts(site, index).map((p) => p.path);
      const fixtures = fixtureIds(site);
      const published = (path) =>
        meta(view(site, path).html, "article:published_time") ?? "";
      const fixtureOrder = articlePaths(site)
        .filter((p) => fixtures.has(p.match(ARTICLE)[1]))
        .sort(
          (a, b) =>
            published(b).localeCompare(published(a)) || b.localeCompare(a),
        );
      for (const path of articlePaths(site)) {
        if (!fixtures.has(path.match(ARTICLE)[1]) && !real.includes(path))
          out.push({ path, message: "/posts/ に載っていない" });
      }
      for (const order of [real, fixtureOrder]) {
        order.forEach((path, i) => {
          const html = site.pages.get(path);
          if (html === undefined) return; // リンク切れは D5
          const rel = (r) => {
            const a = findTags(html, "a").find((t) =>
              (t.attrs.rel ?? "").split(/\s+/).includes(r),
            );
            return a ? sitePath(site, a.attrs.href, path) : undefined;
          };
          const expect = { prev: order[i + 1], next: order[i - 1] };
          for (const r of ["prev", "next"]) {
            if (rel(r) !== expect[r])
              out.push({
                path,
                message: `rel=${r} が ${expect[r] ?? "無し"} でなく ${rel(r) ?? "無し"}`,
              });
          }
        });
      }
      return out;
    },
  },
  {
    id: "D9",
    title: "関連記事は 3 件以下で、自分を含まず、共通のタグを持つ",
    run(site) {
      const out = [];
      for (const path of articlePaths(site)) {
        const { html, tags } = view(site, path);
        const section = firstInner(
          html,
          "section",
          (t) => t.attrs["aria-labelledby"] === "related-heading",
        );
        if (!section) continue;
        const related = listedPosts(site, section.html).map((p) => p.path);
        if (related.length > 3)
          out.push({ path, message: `関連記事が ${related.length} 件` });
        for (const r of related) {
          if (r === path)
            out.push({ path, message: "関連記事に自分が含まれる" });
          else if (
            site.pages.has(r) &&
            !view(site, r).tags.some((t) => tags.includes(t))
          )
            out.push({ path, message: `関連記事 ${r} と共通のタグが無い` });
        }
      }
      return out;
    },
  },
  {
    id: "D10",
    title: "draft の記事がページ・sitemap・フィードに無い",
    run(site) {
      const out = [];
      const drafts = [...site.content.posts, ...site.content.fixtures].filter(
        (p) => p.draft,
      );
      for (const { id, file } of drafts) {
        const path = postPath(id);
        if (site.pages.has(path))
          out.push({ path: file, message: `ページがある: ${path}` });
        if (site.sitemap.has(path))
          out.push({ path: file, message: `sitemap にある: ${path}` });
        if (site.feed.includes(site.config.origin + path))
          out.push({ path: file, message: `フィードにある: ${path}` });
      }
      return out;
    },
  },
  {
    id: "D11",
    title: "生成した OGP 画像 (/og/posts/) が dist にあり 1200×630 の PNG",
    run(site) {
      const out = [];
      const { width, height } = site.config.ogImageSize;
      for (const path of articlePaths(site)) {
        const image = sitePath(site, meta(view(site, path).html, "og:image"));
        if (!image?.startsWith("/og/posts/")) continue;
        if (!site.pngSizes.has(image)) {
          out.push({
            path,
            message: `og:image の PNG が dist に無い: ${image}`,
          });
          continue;
        }
        const size = site.pngSizes.get(image);
        if (size?.width !== width || size?.height !== height)
          out.push({
            path,
            message: `${image} が ${width}×${height} の PNG でない: ${size ? `${size.width}×${size.height}` : "PNG として読めない"}`,
          });
      }
      return out;
    },
  },
  {
    id: "D12",
    title: "固定ページの lang・h1・パンくず・本文",
    run(site) {
      const out = [];
      for (const { id, lang = site.config.lang } of site.content.pages) {
        const path = `/${id}/`;
        if (!site.pages.has(path)) {
          out.push({ path, message: "ページが無い" });
          continue;
        }
        const { html, prose } = view(site, path);
        const problem = (message) => out.push({ path, message });
        const actual = findTags(html, "html")[0]?.attrs.lang;
        if (actual !== lang)
          problem(`html の lang が ${lang} でない: ${actual}`);
        const h1 = text(firstInner(html, "h1", () => true)?.html ?? "");
        if (!h1) problem("h1 が無い");
        const crumbs = firstInner(
          html,
          "nav",
          (t) => t.attrs["aria-label"] === "パンくずリスト",
        );
        const items = crumbs ? findTags(crumbs.html, "li") : [];
        const last = items.length
          ? text(inner(crumbs.html, "li", items.at(-1)).html)
          : "";
        if (last !== h1) problem(`パンくずの末尾が h1 (${h1}) でない: ${last}`);
        if (!prose || !text(prose.html)) problem("本文 (.prose) が空");
      }
      return out;
    },
  },
  {
    id: "D13",
    title: "目次のリンクが本文の h2[id]・h3[id] と一致する",
    run(site) {
      const out = [];
      for (const path of articlePaths(site)) {
        const { html, prose } = view(site, path);
        if (!prose) continue; // D1 が報告する
        const headings = [
          ...prose.html.matchAll(
            new RegExp(`<h[23](?=[\\s/>])${TAG_BODY}>`, "gi"),
          ),
        ]
          .map((m) => parseAttrs(m[1]).id)
          .filter(Boolean);
        for (const [label, linkClass] of [
          ["目次", "toc-link"],
          ["目次 (スマホ)", "mobile-toc-link"],
        ]) {
          const nav = firstInner(
            html,
            "nav",
            (t) => t.attrs["aria-label"] === label,
          );
          if (!nav) {
            if (headings.length > 0)
              out.push({
                path,
                message: `見出しが ${headings.length} 個あるのに「${label}」が無い`,
              });
            continue;
          }
          const links = findTags(nav.html, "a")
            .filter((a) => hasClass(a, linkClass))
            .map((a) => safeDecode((a.attrs.href ?? "").replace(/^#/, "")));
          if (links.join("\n") === headings.join("\n")) continue;
          const missing = headings.filter((h) => !links.includes(h));
          const extra = links.filter((l) => !headings.includes(l));
          const detail =
            missing.length || extra.length
              ? `目次に無い見出し: ${missing.join(", ") || "なし"} / 本文に無いリンク: ${extra.join(", ") || "なし"}`
              : "並び順が違う";
          out.push({
            path,
            message: `「${label}」のリンク ${links.length} 件が本文の h2[id]・h3[id] ${headings.length} 個と一致しない (${detail})`,
          });
        }
      }
      return out;
    },
  },
];

/** チェックを実行し、許可リストを除いた問題を「パス: 内容」の形で返す。 */
export function runCheck(check, site, allowlist = ALLOWLIST) {
  const allowed = allowlist.filter((a) => a.check === check.id);
  const matches = (a, p) => a.path === p.path && p.message.includes(a.match);
  const problems = check.run(site);
  const out = problems
    .filter((p) => !allowed.some((a) => matches(a, p)))
    .map((p) => `${p.path}: ${p.message}`);
  for (const a of allowed) {
    if (!problems.some((p) => matches(a, p)))
      out.push(
        `${a.path}: 許可リストにあるが違反していない (理由: ${a.reason})。許可リストから消す`,
      );
  }
  return out;
}
