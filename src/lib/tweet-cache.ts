import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseOEmbed, type TweetData, type TweetStore } from "./tweet-embed.ts";

export interface TweetStoreOptions {
  cachePath: string;
  fetch?: typeof globalThis.fetch;
  warn?: (message: string) => void;
}

const OEMBED_TIMEOUT_MS = 5000;

/**
 * ポストの oEmbed データを JSON ファイルにキャッシュするストアを作る。
 * キャッシュ済みの ID はネットワークにアクセスせず、取得失敗時は警告を 1 回だけ出して null を返す。
 */
export function createTweetStore({
  cachePath,
  fetch = globalThis.fetch,
  warn = console.warn,
}: TweetStoreOptions): TweetStore {
  const cache = new Map<string, TweetData>();
  const inflight = new Map<string, Promise<TweetData | null>>();
  const failed = new Set<string>();

  if (existsSync(cachePath)) {
    const raw = readFileSync(cachePath, "utf8").trim();
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, TweetData>;
      for (const [id, data] of Object.entries(parsed)) {
        cache.set(id, data);
      }
    }
  }

  function saveCache() {
    const sorted: Record<string, TweetData> = {};
    for (const id of [...cache.keys()].sort()) {
      const entry = cache.get(id);
      if (entry) sorted[id] = entry;
    }
    mkdirSync(path.dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, `${JSON.stringify(sorted, null, 2)}\n`, "utf8");
  }

  function recordFailure(id: string, reason: string): null {
    if (!failed.has(id)) {
      failed.add(id);
      warn(`[tweet-embed] ${id} の取得に失敗しました (${reason})`);
    }
    return null;
  }

  async function fetchOne(id: string, user: string): Promise<TweetData | null> {
    const tweetUrl = `https://twitter.com/${user}/status/${id}`;
    const endpoint = `https://publish.twitter.com/oembed?url=${encodeURIComponent(tweetUrl)}&omit_script=true&dnt=true`;

    let res: Response;
    try {
      res = await fetch(endpoint, {
        signal: AbortSignal.timeout(OEMBED_TIMEOUT_MS),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return recordFailure(id, message);
    }

    if (!res.ok) {
      return recordFailure(id, `HTTP ${res.status}`);
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return recordFailure(id, message);
    }

    const data = parseOEmbed(id, json);
    if (!data) {
      return recordFailure(id, "応答から本文を取り出せませんでした");
    }

    cache.set(id, data);
    saveCache();
    return data;
  }

  return {
    async get(id: string, user: string): Promise<TweetData | null> {
      const cached = cache.get(id);
      if (cached) return cached;
      if (failed.has(id)) return null;

      const existing = inflight.get(id);
      if (existing) return existing;

      const promise = fetchOne(id, user).finally(() => {
        inflight.delete(id);
      });
      inflight.set(id, promise);
      return promise;
    },
  };
}
