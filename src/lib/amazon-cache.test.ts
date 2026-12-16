// amazon-cache.ts の単体テスト。
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { AmazonApiClient } from "./amazon-api.ts";
import { createAmazonStore } from "./amazon-cache.ts";
import { amazonEmbedPlugin, type MdxJsxFlowNode } from "./amazon-embed.ts";
import type { MdastContext, MdastNode } from "./tweet-embed.ts";

function withTempDir(fn: (dir: string) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "amazon-cache-test-"));
    try {
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

const BASE_TIME = Date.parse("2026-12-16T00:00:00.000Z");

describe("createAmazonStore", () => {
  it(
    "キャッシュにあって 24 時間以内の ASIN では fetch も API も呼ばない",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "amazon-items.json");
      writeFileSync(
        cachePath,
        JSON.stringify({
          items: {
            B09B2SBHQK: {
              asin: "B09B2SBHQK",
              title: "キャッシュ済み商品",
              fetchedAt: "2026-12-15T12:00:00.000Z",
            },
          },
          shortUrls: {},
        }),
      );

      let apiCalls = 0;
      let fetchCalls = 0;
      const store = createAmazonStore({
        cachePath,
        now: () => BASE_TIME,
        api: {
          async getItem() {
            apiCalls++;
            throw new Error("should not call api");
          },
        },
        fetch: async () => {
          fetchCalls++;
          throw new Error("should not fetch");
        },
      });

      const data = await store.get("https://www.amazon.co.jp/dp/B09B2SBHQK");
      assert.equal(data?.title, "キャッシュ済み商品");
      assert.equal(apiCalls, 0);
      assert.equal(fetchCalls, 0);
    }),
  );

  it(
    "キャッシュに無い ASIN は API から取得して並べ替えて保存し、次は呼ばない",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "amazon-items.json");
      const requested: string[] = [];
      const api: AmazonApiClient = {
        async getItem(asin) {
          requested.push(asin);
          return {
            ok: true,
            data: { asin, title: `商品 ${asin}` },
          };
        },
      };

      const store = createAmazonStore({
        cachePath,
        api,
        now: () => BASE_TIME,
      });

      const b = await store.get("https://www.amazon.co.jp/dp/B000000002");
      const a = await store.get("https://www.amazon.co.jp/dp/B000000001");
      const bAgain = await store.get("https://www.amazon.co.jp/dp/B000000002");

      assert.equal(b?.title, "商品 B000000002");
      assert.equal(a?.title, "商品 B000000001");
      assert.equal(bAgain?.title, "商品 B000000002");
      assert.deepEqual(requested, ["B000000002", "B000000001"]);

      const saved = JSON.parse(readFileSync(cachePath, "utf8")) as {
        items: Record<string, unknown>;
        shortUrls: Record<string, string>;
      };
      assert.deepEqual(Object.keys(saved.items), ["B000000001", "B000000002"]);
    }),
  );

  it(
    "24 時間を過ぎたものはキーがあれば取り直し、失敗したら古いキャッシュを返す",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "amazon-items.json");
      writeFileSync(
        cachePath,
        JSON.stringify({
          items: {
            B000000001: {
              asin: "B000000001",
              title: "古いタイトル 1",
              fetchedAt: "2026-12-14T00:00:00.000Z",
            },
            B000000002: {
              asin: "B000000002",
              title: "古いタイトル 2",
              fetchedAt: "2026-12-14T00:00:00.000Z",
            },
          },
          shortUrls: {},
        }),
      );

      const warnings: string[] = [];
      const store = createAmazonStore({
        cachePath,
        now: () => BASE_TIME,
        warn: (msg) => warnings.push(msg),
        api: {
          async getItem(asin) {
            if (asin === "B000000001") {
              return {
                ok: true,
                data: { asin, title: "新しいタイトル 1" },
              };
            }
            return { ok: false, kind: "transient", status: 503 };
          },
        },
      });

      const refreshed = await store.get(
        "https://www.amazon.co.jp/dp/B000000001",
      );
      const fallback = await store.get(
        "https://www.amazon.co.jp/dp/B000000002",
      );
      assert.equal(refreshed?.title, "新しいタイトル 1");
      assert.equal(fallback?.title, "古いタイトル 2");
      assert.equal(warnings.length, 1);
    }),
  );

  it(
    "キーが無いときは新旧問わずキャッシュを返し、無ければ null で fetch を 1 回も呼ばない",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "amazon-items.json");
      writeFileSync(
        cachePath,
        JSON.stringify({
          items: {
            B000000001: {
              asin: "B000000001",
              title: "かなり古い商品",
              fetchedAt: "2020-01-01T00:00:00.000Z",
            },
          },
          shortUrls: {},
        }),
      );

      let fetchCalls = 0;
      const store = createAmazonStore({
        cachePath,
        now: () => BASE_TIME,
        fetch: async () => {
          fetchCalls++;
          throw new Error("should not fetch");
        },
      });

      assert.equal(
        (await store.get("https://www.amazon.co.jp/dp/B000000001"))?.title,
        "かなり古い商品",
      );
      assert.equal(
        await store.get("https://www.amazon.co.jp/dp/B000000099"),
        null,
      );
      assert.equal(await store.get("https://amzn.to/3abcDEF"), null);
      assert.equal(await store.get("https://link.amazon/dummyId01"), null);
      assert.equal(fetchCalls, 0);
    }),
  );

  it(
    "短縮 URL は Location を順にたどって ASIN を保存し、不正なリダイレクトは null を返す",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "amazon-items.json");
      let fetchCalls = 0;
      const warnings: string[] = [];

      const store = createAmazonStore({
        cachePath,
        now: () => BASE_TIME,
        warn: (msg) => warnings.push(msg),
        api: {
          async getItem(asin) {
            return { ok: true, data: { asin, title: `商品 ${asin}` } };
          },
        },
        fetch: async (input) => {
          fetchCalls++;
          const url = String(input);
          if (url === "https://amzn.to/good") {
            return new Response(null, {
              status: 302,
              headers: { location: "https://amzn.asia/d/hop2" },
            });
          }
          if (url === "https://amzn.asia/d/hop2") {
            return new Response(null, {
              status: 302,
              headers: {
                location: "https://www.amazon.co.jp/dp/B09B2SBHQK?tag=test-22",
              },
            });
          }
          if (url === "https://amzn.to/evil") {
            return new Response(null, {
              status: 302,
              headers: { location: "https://evil.example.com/dp/B09B2SBHQK" },
            });
          }
          if (url.startsWith("https://amzn.to/loop")) {
            return new Response(null, {
              status: 302,
              headers: { location: "https://amzn.to/loop-next" },
            });
          }
          if (url === "https://amzn.to/noloc") {
            return new Response(null, { status: 302 });
          }
          throw new Error("network error");
        },
      });

      const ok = await store.get("https://amzn.to/good");
      assert.equal(ok?.asin, "B09B2SBHQK");
      assert.equal(fetchCalls, 2);

      // 2 回目はキャッシュから解決するため fetch しない
      const okAgain = await store.get("https://amzn.to/good");
      assert.equal(okAgain?.asin, "B09B2SBHQK");
      assert.equal(fetchCalls, 2);

      // 不正なリダイレクト・上限超え・Location なし・通信エラーはすべて null
      assert.equal(await store.get("https://amzn.to/evil"), null);
      assert.equal(await store.get("https://amzn.to/loop"), null);
      assert.equal(await store.get("https://amzn.to/noloc"), null);
      assert.equal(await store.get("https://amzn.to/neterr"), null);
      assert.equal(warnings.length, 4);
    }),
  );

  it(
    "link.amazon は UA 付きで 2 段リダイレクトを解決し、amazon.co.jp 本体は fetch しない",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "amazon-items.json");
      const fetchedUrls: string[] = [];
      const fetchedInits: Array<RequestInit | undefined> = [];
      const warnings: string[] = [];

      const store = createAmazonStore({
        cachePath,
        now: () => BASE_TIME,
        warn: (msg) => warnings.push(msg),
        api: {
          async getItem(asin) {
            return { ok: true, data: { asin, title: `商品 ${asin}` } };
          },
        },
        fetch: async (input, init) => {
          const url = String(input);
          fetchedUrls.push(url);
          fetchedInits.push(init);

          const headers = new Headers(init?.headers);
          if (!headers.get("user-agent")) {
            return new Response(null, { status: 404 });
          }

          if (url === "https://link.amazon/dummyId01") {
            return new Response(null, {
              status: 302,
              headers: { location: "https://amzlinks.in/dummyId01" },
            });
          }
          if (url === "https://amzlinks.in/dummyId01") {
            return new Response(null, {
              status: 302,
              headers: {
                location:
                  "https://www.amazon.co.jp/Dummy-Product/dp/B000000000?tag=dummy-22",
              },
            });
          }
          throw new Error(`unexpected fetch: ${url}`);
        },
      });

      const first = await store.get("https://link.amazon/dummyId01");
      assert.deepEqual(first, {
        asin: "B000000000",
        title: "商品 B000000000",
      });
      assert.deepEqual(fetchedUrls, [
        "https://link.amazon/dummyId01",
        "https://amzlinks.in/dummyId01",
      ]);
      for (const init of fetchedInits) {
        assert.equal(init?.redirect, "manual");
        const ua = new Headers(init?.headers).get("user-agent");
        assert.ok(ua && ua.length > 0);
      }

      // 2 回目はキャッシュから解決するため fetch しない
      const second = await store.get("https://link.amazon/dummyId01");
      assert.equal(second?.asin, "B000000000");
      assert.equal(fetchedUrls.length, 2);
      assert.equal(warnings.length, 0);

      const saved = JSON.parse(readFileSync(cachePath, "utf8")) as {
        shortUrls: Record<string, string>;
      };
      assert.equal(
        saved.shortUrls["https://link.amazon/dummyId01"],
        "B000000000",
      );
    }),
  );

  it(
    "link.amazon の行き先がトップページなど商品ページ以外なら amazon.co.jp を fetch せず null を返す",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "amazon-items.json");
      writeFileSync(cachePath, JSON.stringify({ items: {}, shortUrls: {} }));
      const fetchedUrls: string[] = [];
      const warnings: string[] = [];

      const store = createAmazonStore({
        cachePath,
        now: () => BASE_TIME,
        warn: (msg) => warnings.push(msg),
        api: {
          async getItem() {
            throw new Error("should not call api");
          },
        },
        fetch: async (input, init) => {
          const url = String(input);
          fetchedUrls.push(url);
          if (!new Headers(init?.headers).get("user-agent")) {
            return new Response(null, { status: 404 });
          }
          if (url === "https://link.amazon/dummyTop01") {
            return new Response(null, {
              status: 302,
              headers: { location: "https://amzlinks.in/dummyTop01" },
            });
          }
          if (url === "https://amzlinks.in/dummyTop01") {
            return new Response(null, {
              status: 302,
              headers: {
                location: "https://www.amazon.co.jp?linkCode=dummy",
              },
            });
          }
          throw new Error(`unexpected fetch: ${url}`);
        },
      });

      assert.equal(await store.get("https://link.amazon/dummyTop01"), null);
      assert.deepEqual(fetchedUrls, [
        "https://link.amazon/dummyTop01",
        "https://amzlinks.in/dummyTop01",
      ]);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /商品ページへのリンクではありません/);

      const saved = JSON.parse(readFileSync(cachePath, "utf8")) as {
        shortUrls: Record<string, string>;
      };
      assert.deepEqual(saved.shortUrls, {});
    }),
  );

  it(
    "認証・資格エラーが出たら警告は 1 回だけで、以後 API を呼ばない",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "amazon-items.json");
      let apiCalls = 0;
      const warnings: string[] = [];

      const store = createAmazonStore({
        cachePath,
        warn: (msg) => warnings.push(msg),
        api: {
          async getItem() {
            apiCalls++;
            return {
              ok: false,
              kind: "auth",
              status: 403,
              code: "AssociateNotEligible",
            };
          },
        },
      });

      assert.equal(
        await store.get("https://www.amazon.co.jp/dp/B000000001"),
        null,
      );
      assert.equal(
        await store.get("https://www.amazon.co.jp/dp/B000000002"),
        null,
      );
      assert.equal(apiCalls, 1);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /48 時間/);
      assert.match(warnings[0], /10 件/);
    }),
  );

  it(
    "同じ ASIN を同時に get しても API 呼び出しは 1 回、空のキャッシュやファイル無しでも動く",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "empty.json");
      writeFileSync(cachePath, JSON.stringify({ items: {}, shortUrls: {} }));

      let apiCalls = 0;
      const store = createAmazonStore({
        cachePath,
        now: () => BASE_TIME,
        api: {
          async getItem(asin) {
            apiCalls++;
            await new Promise((r) => setTimeout(r, 10));
            return { ok: true, data: { asin, title: "同時取得商品" } };
          },
        },
      });

      const [a, b] = await Promise.all([
        store.get("https://www.amazon.co.jp/dp/B09B2SBHQK"),
        store.get("https://www.amazon.co.jp/dp/B09B2SBHQK?tag=other-22"),
      ]);
      assert.equal(a?.title, "同時取得商品");
      assert.equal(b?.title, "同時取得商品");
      assert.equal(apiCalls, 1);

      const missingPath = path.join(dir, "missing.json");
      const missingStore = createAmazonStore({ cachePath: missingPath });
      assert.equal(
        await missingStore.get("https://www.amazon.co.jp/dp/B09B2SBHQK"),
        null,
      );
    }),
  );

  it(
    "キー無しのストアをプラグインに渡したとき、手書きの AmazonCard (商品 URL・短縮 URL) で fetch を呼ばずノードも変えない",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "amazon-items.json");
      writeFileSync(cachePath, JSON.stringify({ items: {}, shortUrls: {} }));

      let fetchCalls = 0;
      const store = createAmazonStore({
        cachePath,
        now: () => BASE_TIME,
        fetch: async () => {
          fetchCalls++;
          throw new Error("should not fetch");
        },
      });
      const plugin = amazonEmbedPlugin({ store });

      const urls = [
        "https://www.amazon.co.jp/dp/B09B2SBHQK",
        "https://link.amazon/dummyId01",
      ];
      for (const url of urls) {
        let replaced: MdastNode | undefined;
        const ctx: MdastContext = {
          parent: () => ({ type: "root" }),
          replaceNode: (_node, next) => {
            replaced = next;
          },
        };
        const node: MdxJsxFlowNode = {
          type: "mdxJsxFlowElement",
          name: "AmazonCard",
          attributes: [
            { type: "mdxJsxAttribute", name: "url", value: url },
            { type: "mdxJsxAttribute", name: "title", value: "手書き商品名" },
          ],
          children: [],
        };
        await plugin.mdxJsxFlowElement(node, ctx);
        assert.equal(replaced, undefined);
      }
      assert.equal(fetchCalls, 0);
    }),
  );
});
