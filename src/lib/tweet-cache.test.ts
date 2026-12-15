import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createTweetStore } from "./tweet-cache.ts";

function withTempDir(fn: (dir: string) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tweet-cache-test-"));
    try {
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

function oembedResponse(text: string) {
  return new Response(
    JSON.stringify({
      author_name: "nabetama",
      author_url: "https://twitter.com/nabetama",
      html: `<blockquote class="twitter-tweet"><p lang="ja">${text}</p></blockquote>`,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("createTweetStore", () => {
  it(
    "キャッシュにある ID では fetch を 1 回も呼ばない",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "tweets.json");
      writeFileSync(
        cachePath,
        JSON.stringify({
          "100": {
            url: "https://twitter.com/nabetama/status/100",
            authorName: "nabetama",
            authorHandle: "nabetama",
            text: "キャッシュ済み",
          },
        }),
      );

      let fetchCalls = 0;
      const store = createTweetStore({
        cachePath,
        fetch: async () => {
          fetchCalls++;
          throw new Error("should not fetch");
        },
      });

      const data = await store.get("100", "nabetama");
      assert.equal(data?.text, "キャッシュ済み");
      assert.equal(fetchCalls, 0);
    }),
  );

  it(
    "無い ID は oEmbed から取得してファイルに保存し、次回以降は fetch しない",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "tweets.json");
      const requestedUrls: string[] = [];

      const store = createTweetStore({
        cachePath,
        fetch: async (input) => {
          const url = String(input);
          requestedUrls.push(url);
          const id = url.includes("200") ? "200" : "100";
          return oembedResponse(`本文 ${id}`);
        },
      });

      const second = await store.get("200", "nabetama");
      const first = await store.get("100", "nabetama");
      const again = await store.get("200", "nabetama");

      assert.equal(second?.text, "本文 200");
      assert.equal(first?.text, "本文 100");
      assert.equal(again?.text, "本文 200");
      assert.equal(requestedUrls.length, 2);
      assert.match(
        requestedUrls[0],
        /^https:\/\/publish\.twitter\.com\/oembed\?/,
      );
      assert.match(requestedUrls[0], /omit_script=true/);

      const savedText = readFileSync(cachePath, "utf8");
      assert.ok(savedText.endsWith("\n"));
      assert.deepEqual(Object.keys(JSON.parse(savedText)), ["100", "200"]);

      let reloadedFetchCalls = 0;
      const reloaded = createTweetStore({
        cachePath,
        fetch: async () => {
          reloadedFetchCalls++;
          throw new Error("should not fetch");
        },
      });
      assert.equal((await reloaded.get("100", "nabetama"))?.text, "本文 100");
      assert.equal(reloadedFetchCalls, 0);
    }),
  );

  it(
    "同じ ID を同時に 2 回 get しても fetch は 1 回だけ",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "tweets.json");
      let fetchCalls = 0;
      const store = createTweetStore({
        cachePath,
        fetch: async () => {
          fetchCalls++;
          await new Promise((r) => setTimeout(r, 10));
          return oembedResponse("同時取得");
        },
      });

      const [a, b] = await Promise.all([
        store.get("300", "nabetama"),
        store.get("300", "nabetama"),
      ]);
      assert.equal(a?.text, "同時取得");
      assert.equal(b?.text, "同時取得");
      assert.equal(fetchCalls, 1);
    }),
  );

  it(
    "取得失敗時は null を返して警告を 1 回だけ出し、ファイルに書かず再取得しない",
    withTempDir(async (dir) => {
      const cachePath = path.join(dir, "tweets.json");
      const scenarios: Array<{
        id: string;
        fetch: typeof globalThis.fetch;
      }> = [
        {
          id: "401",
          fetch: async () => {
            throw new Error("network error");
          },
        },
        {
          id: "404",
          fetch: async () => new Response("Not Found", { status: 404 }),
        },
        {
          id: "422",
          fetch: async () =>
            new Response(
              JSON.stringify({
                author_name: "nabetama",
                author_url: "https://twitter.com/nabetama",
                html: "<blockquote>no p</blockquote>",
              }),
              { status: 200 },
            ),
        },
      ];

      for (const scenario of scenarios) {
        let fetchCalls = 0;
        const warnings: string[] = [];
        const store = createTweetStore({
          cachePath,
          fetch: async (input, init) => {
            fetchCalls++;
            return scenario.fetch(input, init);
          },
          warn: (msg) => warnings.push(msg),
        });

        assert.equal(await store.get(scenario.id, "nabetama"), null);
        assert.equal(await store.get(scenario.id, "nabetama"), null);
        assert.equal(fetchCalls, 1);
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /^\[tweet-embed\]/);
      }

      assert.throws(() => readFileSync(cachePath, "utf8"));
    }),
  );
});
