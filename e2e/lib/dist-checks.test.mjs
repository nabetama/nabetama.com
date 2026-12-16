import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildSite,
  CHECKS,
  parseFrontmatter,
  pngSize,
  runCheck,
} from "./dist-checks.mjs";

// 小さな正しいサイト (記事 a・b・c、タグ x・y・z、固定ページ about) を組み立て、
// 1 か所だけ壊したときに対応するチェックが問題を報告することを確かめる。

const ORIGIN = "https://nabetama.com";

function doc(
  path,
  {
    body = "",
    head = "",
    lang = "ja",
    title = "T",
    published,
    ogImage = `${ORIGIN}/default_og_image.jpg`,
    noindex = false,
  } = {},
) {
  const url = ORIGIN + encodeURI(path);
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="UTF-8">
<title>${title} | nabetama.com</title>
<meta name="description" content="説明">
<link rel="canonical" href="${url}">
${noindex ? '<meta name="robots" content="noindex, follow">' : ""}
<meta property="og:type" content="${published ? "article" : "website"}">
<meta property="og:title" content="${title}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${ogImage}">
${published ? `<meta property="article:published_time" content="${published}T00:00:00.000Z">` : ""}
<link rel="alternate" type="application/rss+xml" title="nabetama.com" href="/feed.xml">
${head}</head><body>${body}</body></html>`;
}

const postList = (posts) =>
  `<ul>${posts
    .map(
      (p) =>
        `<li><article class="post-list-item"><time datetime="${p.date}">${p.date}</time><h3><a href="/posts/${p.id}/">${p.id}</a></h3></article></li>`,
    )
    .join("")}</ul>`;

const toc = (label, cls, slugs) =>
  `<nav aria-label="${label}">${slugs.map((s) => `<a href="#${s}" class="${cls} pl-3" data-slug="${s}">${s}</a>`).join("")}</nav>`;

const POSTS = {
  a: { date: "2020-01-03", tags: ["x", "y"] },
  b: { date: "2020-01-02", tags: ["x"] },
  c: { date: "2020-01-01", tags: ["y", "z"] },
};

function article(
  id,
  {
    date = POSTS[id]?.date ?? "2020-01-01",
    tags = POSTS[id]?.tags ?? [],
    prose = "<p>本文</p>",
    prev,
    next,
    related = [],
    headings = [],
    ogImage,
  } = {},
) {
  const tagLinks = tags.map((t) => `<a href="/tags/${t}/">#${t}</a>`).join("");
  const nav = [
    prev && `<a href="/posts/${prev}/" rel="prev">前の記事</a>`,
    next && `<a href="/posts/${next}/" rel="next">次の記事</a>`,
  ].join("");
  const rel = related.length
    ? `<section aria-labelledby="related-heading"><h2 id="related-heading">関連する記事</h2>${postList(related.map((r) => ({ id: r, date: POSTS[r]?.date })))}</section>`
    : "";
  const tocs = headings.length
    ? toc("目次", "toc-link", headings) +
      toc("目次 (スマホ)", "mobile-toc-link", headings)
    : "";
  return doc(`/posts/${id}/`, {
    title: id,
    published: date,
    ogImage,
    body: `<main>${tocs}<article><header><h1>${id}</h1>${tagLinks}</header>
<div class="prose prose-gray">${prose}</div>
<nav aria-label="前後の記事">${nav}</nav>${rel}</article></main>`,
  });
}

function tagPage(tag, ids, { noindex = ids.length < 2 } = {}) {
  return doc(`/tags/${tag}/`, {
    title: `${tag} の記事`,
    noindex,
    body: `<h1>${tag} の記事</h1>${postList(ids.map((id) => ({ id, date: POSTS[id].date })))}`,
  });
}

const tagLink = (tag, n) =>
  `<a href="/tags/${tag}/"><span>#${tag}</span><span aria-label="${n} 件">${n}</span></a>`;

function basePages() {
  return {
    "/": doc("/", { body: "<h1>nabetama.com</h1>" }),
    "/posts/": doc("/posts/", {
      title: "Archive",
      body: `<h1>Archive</h1>${postList(["a", "b", "c"].map((id) => ({ id, date: POSTS[id].date })))}`,
    }),
    "/tags/": doc("/tags/", {
      title: "Tags",
      body: `<h1>Tags</h1>${tagLink("x", 2)}${tagLink("y", 2)}${tagLink("z", 1)}`,
    }),
    "/tags/x/": tagPage("x", ["a", "b"]),
    "/tags/y/": tagPage("y", ["a", "c"]),
    "/tags/z/": tagPage("z", ["c"]),
    "/posts/a/": article("a", {
      prev: "b",
      related: ["b", "c"],
      headings: ["s1", "s2"],
      prose:
        '<h2 id="s1">s1</h2><p>本文</p><h3 id="s2">s2</h3><h4 id="s3">s3</h4>',
      ogImage: `${ORIGIN}/og/posts/a.png`,
    }),
    "/posts/b/": article("b", { prev: "c", next: "a", related: ["a"] }),
    "/posts/c/": article("c", { next: "b", related: ["a"] }),
    "/about/": doc("/about/", {
      title: "About",
      body: `<nav aria-label="パンくずリスト"><ol><li><a href="/">Home</a></li><li><span aria-current="page">About</span></li></ol></nav>
<h1>About</h1><div class="prose"><p>自己紹介</p></div>`,
    }),
  };
}

const SITEMAP = [
  "/",
  "/posts/",
  "/tags/",
  "/posts/a/",
  "/posts/b/",
  "/posts/c/",
  "/tags/x/",
  "/tags/y/",
  "/about/",
];

function site({
  pages = {},
  drop = [],
  sitemap = SITEMAP,
  feed = ["a", "b", "c"],
  posts = [],
  fixtures = [],
  pngSizes = { "/og/posts/a.png": { width: 1200, height: 630 } },
  files = [],
} = {}) {
  const all = { ...basePages(), ...pages };
  for (const p of drop) delete all[p];
  return buildSite({
    pages: all,
    files: [
      "/feed.xml",
      "/default_og_image.jpg",
      ...Object.keys(pngSizes),
      ...files,
    ],
    sitemapXml: `<urlset>${sitemap.map((p) => `<url><loc>${ORIGIN}${encodeURI(p)}</loc></url>`).join("")}</urlset>`,
    feedXml: `<rss>${feed.map((id) => `<item><link>${ORIGIN}/posts/${id}/</link></item>`).join("")}</rss>`,
    content: {
      posts: [
        ...Object.entries(POSTS).map(([id, p]) => ({
          id,
          file: `src/content/posts/${id}.mdx`,
          draft: false,
          tags: p.tags,
        })),
        { id: "d", file: "src/content/posts/d.mdx", draft: true, tags: ["x"] },
        ...posts,
      ],
      fixtures,
      pages: [{ id: "about", file: "src/content/pages/about.mdx", tags: [] }],
    },
    pngSizes,
  });
}

const problems = (id, s, allowlist = []) =>
  runCheck(
    CHECKS.find((c) => c.id === id),
    s,
    allowlist,
  );

/** 問題が 1 件以上あり、どれかが pattern に合う。 */
function assertProblem(id, s, pattern) {
  const found = problems(id, s);
  assert.ok(
    found.some((p) => pattern.test(p)),
    `${id} が ${pattern} を報告しない: ${JSON.stringify(found)}`,
  );
}

describe("正しいサイトでは問題が無い", () => {
  for (const check of CHECKS) {
    test(check.id, () => assert.deepEqual(problems(check.id, site()), []));
  }
});

describe("壊れたサイトの問題を報告する", () => {
  test("D1 本文の外の h1 が 1 つでない・本文に h1 がある・記事以外で h1 が 1 つでない", () => {
    assertProblem(
      "D1",
      site({
        pages: {
          "/posts/b/": article("b", {
            prev: "c",
            next: "a",
            related: ["a"],
            prose: "<h1>本文の h1</h1>",
          }),
        },
      }),
      /^\/posts\/b\/: 本文 \(\.prose\) の中に h1 が 1 個/,
    );
    assertProblem(
      "D1",
      site({ pages: { "/": doc("/", { body: "<h1>a</h1><h1>b</h1>" }) } }),
      /^\/: h1 が 2 個/,
    );
    assertProblem(
      "D1",
      site({
        pages: {
          "/posts/c/": article("c", { next: "b", related: ["a"] }).replace(
            /<h1>c<\/h1>/,
            "",
          ),
        },
      }),
      /^\/posts\/c\/: 本文の外の h1 が 0 個/,
    );
  });

  test("D1 script の中の <h1> は数えない", () => {
    const s = site({
      pages: {
        "/": doc("/", {
          body: '<h1>a</h1><script>document.body.innerHTML = "<h1>x</h1>"</script>',
        }),
      },
    });
    assert.deepEqual(problems("D1", s), []);
  });

  test("D2 alt が空・同一オリジンの画像が無い", () => {
    const s = site({
      pages: {
        "/posts/b/": article("b", {
          prev: "c",
          next: "a",
          related: ["a"],
          prose:
            '<img src="https://i.example.com/x.png" alt=""><img src="/missing.png" alt="画像">',
        }),
      },
    });
    assertProblem(
      "D2",
      s,
      /^\/posts\/b\/: alt が空の img: https:\/\/i\.example\.com\/x\.png$/,
    );
    assertProblem(
      "D2",
      s,
      /^\/posts\/b\/: img の画像が dist に無い: \/missing\.png$/,
    );
  });

  test("D3 description が空・canonical が違う・記事の og:type", () => {
    const about = basePages()["/about/"];
    assertProblem(
      "D3",
      site({
        pages: { "/about/": about.replace('content="説明"', 'content=" "') },
      }),
      /^\/about\/: meta description が空/,
    );
    assertProblem(
      "D3",
      site({
        pages: {
          "/about/": about.replaceAll(`${ORIGIN}/about/`, `${ORIGIN}/`),
        },
      }),
      /^\/about\/: canonical が https:\/\/nabetama\.com\/about\/ でない/,
    );
    assertProblem(
      "D3",
      site({
        pages: {
          "/posts/b/": article("b", {
            prev: "c",
            next: "a",
            related: ["a"],
          }).replace('content="article"', 'content="website"'),
        },
      }),
      /^\/posts\/b\/: og:type が article でない/,
    );
  });

  test("D4 sitemap の URL が無い・フィクスチャが sitemap・フィード・本物のページに出る・e2e- の規約", () => {
    assertProblem(
      "D4",
      site({ sitemap: [...SITEMAP, "/gone/"] }),
      /^sitemap: dist に無い: \/gone\/$/,
    );
    const fixtures = [
      {
        id: "e2e-one",
        file: "e2e/fixtures/content/posts/e2e-one.mdx",
        draft: false,
        tags: ["e2e-t"],
      },
    ];
    const withFixture = {
      "/posts/e2e-one/": article("e2e-one", { tags: ["e2e-t"] }),
      "/tags/e2e-t/": doc("/tags/e2e-t/", { body: `<h1>e2e-t の記事</h1>` }),
    };
    assertProblem(
      "D4",
      site({
        pages: withFixture,
        fixtures,
        sitemap: [...SITEMAP, "/posts/e2e-one/"],
      }),
      /^sitemap: フィクスチャの URL: \/posts\/e2e-one\/$/,
    );
    assertProblem(
      "D4",
      site({ pages: withFixture, fixtures, feed: ["a", "e2e-one"] }),
      /^feed\.xml: フィクスチャの URL/,
    );
    assertProblem(
      "D4",
      site({
        pages: {
          ...withFixture,
          "/": doc("/", { body: '<h1>t</h1><a href="/posts/e2e-one/">x</a>' }),
        },
        fixtures,
      }),
      /^\/: フィクスチャの URL: \/posts\/e2e-one\/$/,
    );
    // リンク以外 (JSON-LD・link 要素) に入ったフィクスチャの URL も漏れとして見つける
    assertProblem(
      "D4",
      site({
        pages: {
          ...withFixture,
          "/posts/": doc("/posts/", {
            body: '<h1>t</h1><script type="application/ld+json">{"url":"https://nabetama.com/posts/e2e-one/"}</script>',
          }),
        },
        fixtures,
      }),
      /^\/posts\/: フィクスチャの URL: \/posts\/e2e-one\/$/,
    );
    assertProblem(
      "D4",
      site({
        pages: {
          ...withFixture,
          "/": doc("/", {
            body: '<h1>t</h1><link rel="prefetch" href="/tags/e2e-t/">',
          }),
        },
        fixtures,
      }),
      /^\/: フィクスチャの URL: \/tags\/e2e-t\/$/,
    );
    assertProblem(
      "D4",
      site({
        fixtures: [
          {
            id: "catalog",
            file: "e2e/fixtures/content/posts/catalog.mdx",
            draft: false,
            tags: ["common"],
          },
        ],
      }),
      /フィクスチャの id が e2e- で始まらない: catalog/,
    );
    assertProblem(
      "D4",
      site({
        posts: [
          {
            id: "e2e-real",
            file: "src/content/posts/e2e-real.mdx",
            draft: true,
            tags: ["e2e-x"],
          },
        ],
      }),
      /実記事のタグが e2e- で始まる: e2e-x/,
    );
  });

  test("D5 サイト内のリンク・リソースの参照先が無い。外部とアンカーは見ない", () => {
    const s = site({
      pages: {
        "/": doc("/", {
          body: '<h1>t</h1><a href="/nowhere/">x</a><a href="#top">t</a><a href="https://example.com/x">e</a><img alt="a" srcset="/s1.png 1x, /s2.png 2x" src="/s1.png">',
          head: '<script src="/_astro/app.js"></script>',
        }),
      },
      files: ["/s1.png"],
    });
    assert.deepEqual(problems("D5", s).sort(), [
      "/: 参照先が dist に無い: /_astro/app.js",
      "/: 参照先が dist に無い: /nowhere/",
      "/: 参照先が dist に無い: /s2.png",
    ]);
  });

  test("D5 パーセントエンコードされた日本語のパスを dist のファイル名と照合する", () => {
    const s = site({
      pages: {
        "/": doc("/", {
          body: `<h1>t</h1><a href="${encodeURI("/tags/日記/")}">日記</a>`,
        }),
        "/tags/日記/": tagPage("日記", ["a", "b"]),
      },
    });
    assert.deepEqual(problems("D5", s), []);
  });

  test("D6 記事数の不一致・新しい順でない・noindex と sitemap の不一致・/tags/ に無いタグ", () => {
    assertProblem(
      "D6",
      site({ pages: { "/tags/x/": tagPage("x", ["a"], { noindex: false }) } }),
      /^\/tags\/x\/: \/tags\/ の記事数 2 とページの記事数 1 が違う/,
    );
    assertProblem(
      "D6",
      site({ pages: { "/tags/x/": tagPage("x", ["b", "a"]) } }),
      /^\/tags\/x\/: 新しい順でない/,
    );
    assertProblem(
      "D6",
      site({ pages: { "/tags/z/": tagPage("z", ["c"], { noindex: false }) } }),
      /^\/tags\/z\/: 記事 1 件で noindex が無い/,
    );
    assertProblem(
      "D6",
      site({ sitemap: [...SITEMAP, "/tags/z/"] }),
      /^\/tags\/z\/: 記事 1 件で sitemap にある/,
    );
    assertProblem(
      "D6",
      site({ sitemap: SITEMAP.filter((p) => p !== "/tags/x/") }),
      /^\/tags\/x\/: 記事 2 件で sitemap に無い/,
    );
    assertProblem(
      "D6",
      site({ pages: { "/tags/w/": tagPage("w", ["a"]) } }),
      /^\/tags\/w\/: \/tags\/ に載っていない/,
    );
    assertProblem(
      "D6",
      site({ drop: ["/tags/z/"] }),
      /^\/tags\/: タグのページが無い: \/tags\/z\/$/,
    );
    assertProblem(
      "D6",
      site({
        pages: {
          "/tags/x/": tagPage("x", ["a", "b"]).replace(
            "<h1>x の記事</h1>",
            "<h1>x</h1>",
          ),
        },
      }),
      /^\/tags\/x\/: h1 が「x の記事」でない: x$/,
    );
  });

  test("D6 フィクスチャのタグは sitemap の条件だけ対象外", () => {
    const fixtures = [
      { id: "e2e-one", file: "f.mdx", draft: false, tags: ["e2e-t"] },
    ];
    const withTag = (noindex) =>
      site({
        fixtures,
        pages: {
          "/posts/e2e-one/": article("e2e-one", { tags: ["e2e-t"] }),
          "/tags/e2e-t/": doc("/tags/e2e-t/", {
            title: "e2e-t の記事",
            noindex,
            body: `<h1>e2e-t の記事</h1>${postList([{ id: "e2e-one", date: "2020-01-01" }])}`,
          }),
        },
      });
    assert.deepEqual(problems("D6", withTag(true)), []);
    assertProblem(
      "D6",
      withTag(false),
      /^\/tags\/e2e-t\/: 記事 1 件で noindex が無い/,
    );
  });

  test("D7 記事がタグのページに載っていない・タグページの記事がそのタグを持たない", () => {
    assertProblem(
      "D7",
      site({ pages: { "/tags/y/": tagPage("y", ["a"], { noindex: false }) } }),
      /^\/posts\/c\/: タグ y のページに載っていない$/,
    );
    assertProblem(
      "D7",
      site({ pages: { "/tags/z/": tagPage("z", ["b"]) } }),
      /^\/tags\/z\/: \/posts\/b\/ はタグ z を持たない$/,
    );
  });

  test("D7 本文の中のタグページへのリンクは記事のタグとして扱わない", () => {
    const s = site({
      pages: {
        "/posts/b/": article("b", {
          prev: "c",
          next: "a",
          related: ["a"],
          prose: '<a href="/tags/z/">z の記事</a>',
        }),
      },
    });
    assert.deepEqual(problems("D7", s), []);
  });

  test("D8 rel=prev / rel=next が一覧の隣でない・先頭に next がある", () => {
    assertProblem(
      "D8",
      site({
        pages: {
          "/posts/b/": article("b", { prev: "a", next: "a", related: ["a"] }),
        },
      }),
      /^\/posts\/b\/: rel=prev が \/posts\/c\/ でなく \/posts\/a\/$/,
    );
    assertProblem(
      "D8",
      site({
        pages: {
          "/posts/a/": article("a", { prev: "b", next: "c", related: ["b"] }),
        },
      }),
      /^\/posts\/a\/: rel=next が 無し でなく \/posts\/c\/$/,
    );
  });

  test("D8 フィクスチャはフィクスチャの中だけで前後を決める", () => {
    const fixtures = ["e2e-new", "e2e-old"].map((id) => ({
      id,
      file: `${id}.mdx`,
      draft: false,
      tags: [],
    }));
    const pages = (oldNext) => ({
      "/posts/e2e-new/": article("e2e-new", {
        date: "2020-01-02",
        prev: "e2e-old",
      }),
      "/posts/e2e-old/": article("e2e-old", {
        date: "2020-01-01",
        next: oldNext,
      }),
    });
    assert.deepEqual(
      problems("D8", site({ fixtures, pages: pages("e2e-new") })),
      [],
    );
    assertProblem(
      "D8",
      site({ fixtures, pages: pages("a") }),
      /^\/posts\/e2e-old\/: rel=next が \/posts\/e2e-new\/ でなく \/posts\/a\/$/,
    );
  });

  test("D8 /posts/ に載っていない記事", () => {
    assertProblem(
      "D8",
      site({ pages: { "/posts/x9/": article("x9") } }),
      /^\/posts\/x9\/: \/posts\/ に載っていない$/,
    );
  });

  test("D9 関連記事が 4 件以上・自分を含む・共通のタグが無い", () => {
    const withRelated = (related) =>
      site({
        pages: { "/posts/b/": article("b", { prev: "c", next: "a", related }) },
      });
    assertProblem(
      "D9",
      withRelated(["a", "a", "a", "a"]),
      /^\/posts\/b\/: 関連記事が 4 件$/,
    );
    assertProblem(
      "D9",
      withRelated(["b"]),
      /^\/posts\/b\/: 関連記事に自分が含まれる$/,
    );
    assertProblem(
      "D9",
      withRelated(["c"]),
      /^\/posts\/b\/: 関連記事 \/posts\/c\/ と共通のタグが無い$/,
    );
  });

  test("D10 draft の記事がページ・sitemap・フィードにある", () => {
    const s = site({
      pages: { "/posts/d/": article("d", { tags: [] }) },
      sitemap: [...SITEMAP, "/posts/d/"],
      feed: ["a", "d"],
    });
    assert.deepEqual(problems("D10", s), [
      "src/content/posts/d.mdx: ページがある: /posts/d/",
      "src/content/posts/d.mdx: sitemap にある: /posts/d/",
      "src/content/posts/d.mdx: フィードにある: /posts/d/",
    ]);
  });

  test("D11 生成した OGP 画像が無い・大きさが違う", () => {
    assertProblem(
      "D11",
      site({ pngSizes: { "/og/posts/a.png": { width: 1200, height: 600 } } }),
      /^\/posts\/a\/: \/og\/posts\/a\.png が 1200×630 の PNG でない: 1200×600$/,
    );
    assertProblem(
      "D11",
      site({ pngSizes: {}, files: [] }),
      /^\/posts\/a\/: og:image の PNG が dist に無い: \/og\/posts\/a\.png$/,
    );
  });

  test("D12 固定ページの lang・パンくずの末尾・本文", () => {
    const about = basePages()["/about/"];
    assertProblem(
      "D12",
      site({ pages: { "/about/": about.replace('lang="ja"', 'lang="en"') } }),
      /^\/about\/: html の lang が ja でない: en$/,
    );
    assertProblem(
      "D12",
      site({
        pages: {
          "/about/": about.replace(
            '<span aria-current="page">About</span>',
            "<span>Home</span>",
          ),
        },
      }),
      /^\/about\/: パンくずの末尾が h1 \(About\) でない: Home$/,
    );
    assertProblem(
      "D12",
      site({ pages: { "/about/": about.replace("<p>自己紹介</p>", "") } }),
      /^\/about\/: 本文 \(\.prose\) が空$/,
    );
    assertProblem(
      "D12",
      site({ drop: ["/about/"] }),
      /^\/about\/: ページが無い$/,
    );
  });

  test("D13 目次のリンクが本文の見出しと一致しない・見出しがあるのに目次が無い", () => {
    const a = basePages()["/posts/a/"];
    assertProblem(
      "D13",
      site({
        pages: {
          "/posts/a/": a.replace(
            /<a href="#s2" class="toc-link[^>]*>s2<\/a>/,
            "",
          ),
        },
      }),
      /^\/posts\/a\/: 「目次」のリンク 1 件が本文の h2\[id\]・h3\[id\] 2 個と一致しない \(目次に無い見出し: s2/,
    );
    assertProblem(
      "D13",
      site({
        pages: {
          "/posts/b/": article("b", {
            prev: "c",
            next: "a",
            related: ["a"],
            prose: '<h2 id="only">only</h2>',
          }),
        },
      }),
      /^\/posts\/b\/: 見出しが 1 個あるのに「目次」が無い$/,
    );
  });
});

describe("許可リスト", () => {
  const broken = () =>
    site({
      pages: {
        "/posts/b/": article("b", {
          prev: "c",
          next: "a",
          related: ["a"],
          prose: "<h1>x</h1>",
        }),
      },
    });

  test("check・path・match が合う問題を除く", () => {
    const allow = [
      {
        check: "D1",
        path: "/posts/b/",
        match: "本文 (.prose) の中に h1",
        reason: "r",
      },
    ];
    assert.deepEqual(problems("D1", broken(), allow), []);
  });

  test("match が合わない問題は除かない", () => {
    const allow = [
      { check: "D1", path: "/posts/b/", match: "別の問題", reason: "r" },
    ];
    assert.equal(problems("D1", broken(), allow).length, 2);
  });

  test("違反しなくなった項目を報告する", () => {
    const allow = [
      { check: "D1", path: "/posts/b/", match: "h1", reason: "r" },
    ];
    assert.match(
      problems("D1", site(), allow)[0],
      /^\/posts\/b\/: 許可リストにあるが違反していない/,
    );
  });
});

describe("pngSize", () => {
  test("PNG の IHDR から幅と高さを読む", () => {
    const buf = Buffer.alloc(24);
    Buffer.from("89504e470d0a1a0a", "hex").copy(buf, 0);
    buf.writeUInt32BE(13, 8);
    buf.write("IHDR", 12, "latin1");
    buf.writeUInt32BE(1200, 16);
    buf.writeUInt32BE(630, 20);
    assert.deepEqual(pngSize(buf), { width: 1200, height: 630 });
  });

  test("PNG でなければ null", () => {
    assert.equal(pngSize(Buffer.from("<html>not a png at all</html>")), null);
  });
});

describe("parseFrontmatter", () => {
  test("draft・lang・インラインのタグ", () => {
    assert.deepEqual(
      parseFrontmatter(
        '---\ntitle: "x"\ndraft: true\nlang: en\ntags: ["a", "b c"]\n---\n\n本文',
      ),
      { draft: true, lang: "en", tags: ["a", "b c"] },
    );
  });

  test("リスト形式のタグ・draft と lang が無い", () => {
    assert.deepEqual(
      parseFrontmatter("---\ntitle: x\ntags:\n  - a\n  - 'b'\n---\n"),
      {
        draft: false,
        lang: undefined,
        tags: ["a", "b"],
      },
    );
  });

  test("tags: [] は空", () => {
    assert.deepEqual(parseFrontmatter("---\ntags: []\n---\n").tags, []);
  });
});
