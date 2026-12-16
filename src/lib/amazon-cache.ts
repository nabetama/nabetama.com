import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AmazonApiClient } from "./amazon-api.ts";
import {
  type AmazonProductData,
  type AmazonStore,
  isAllowedAmazonHost,
  isAmazonShortHost,
  parseAmazonUrl,
} from "./amazon-embed.ts";

interface CachedAmazonItem extends AmazonProductData {
  fetchedAt: string;
}

interface AmazonCacheFile {
  items: Record<string, CachedAmazonItem>;
  shortUrls: Record<string, string>;
}

export interface AmazonStoreOptions {
  cachePath: string;
  api?: AmazonApiClient;
  fetch?: typeof globalThis.fetch;
  warn?: (message: string) => void;
  now?: () => number;
  maxAgeMs?: number;
}

const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SHORT_URL_TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 5;
const SHORT_URL_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function toProductData(item: CachedAmazonItem): AmazonProductData {
  const data: AmazonProductData = {
    asin: item.asin,
    title: item.title,
  };
  if (item.description) data.description = item.description;
  if (item.image) data.image = item.image;
  return data;
}

/**
 * Amazon の商品情報と短縮 URL の対応表を JSON ファイルにキャッシュするストアを作る。
 * api が渡されない場合は「キーなし」としてネットワークに一切アクセスせず、キャッシュのみを使う。
 */
export function createAmazonStore({
  cachePath,
  api,
  fetch = globalThis.fetch,
  warn = console.warn,
  now = Date.now,
  maxAgeMs = DEFAULT_MAX_AGE_MS,
}: AmazonStoreOptions): AmazonStore {
  const items = new Map<string, CachedAmazonItem>();
  const shortUrls = new Map<string, string>();
  const inflightItems = new Map<string, Promise<AmazonProductData | null>>();
  const inflightShort = new Map<string, Promise<string | null>>();
  const failedAsins = new Set<string>();
  const failedShortUrls = new Set<string>();
  let authDisabled = false;

  if (existsSync(cachePath)) {
    const raw = readFileSync(cachePath, "utf8").trim();
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AmazonCacheFile>;
      if (parsed.items && typeof parsed.items === "object") {
        for (const [asin, entry] of Object.entries(parsed.items)) {
          if (entry && typeof entry === "object") {
            items.set(asin.toUpperCase(), entry);
          }
        }
      }
      if (parsed.shortUrls && typeof parsed.shortUrls === "object") {
        for (const [shortUrl, asin] of Object.entries(parsed.shortUrls)) {
          if (typeof asin === "string") {
            shortUrls.set(shortUrl, asin.toUpperCase());
          }
        }
      }
    }
  }

  function saveCache() {
    const sortedItems: Record<string, CachedAmazonItem> = {};
    for (const asin of [...items.keys()].sort()) {
      const entry = items.get(asin);
      if (entry) sortedItems[asin] = entry;
    }
    const sortedShortUrls: Record<string, string> = {};
    for (const url of [...shortUrls.keys()].sort()) {
      const asin = shortUrls.get(url);
      if (asin) sortedShortUrls[url] = asin;
    }
    const payload: AmazonCacheFile = {
      items: sortedItems,
      shortUrls: sortedShortUrls,
    };
    mkdirSync(path.dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  }

  function warnShortFailure(url: string, reason: string): null {
    if (!failedShortUrls.has(url)) {
      failedShortUrls.add(url);
      warn(`[amazon-embed] 短縮 URL の解決に失敗しました (${reason})`);
    }
    return null;
  }

  async function resolveShortUrlUncached(
    shortUrl: string,
  ): Promise<string | null> {
    let current = shortUrl;
    for (let i = 0; i < MAX_REDIRECTS; i++) {
      let res: Response;
      try {
        res = await fetch(current, {
          redirect: "manual",
          headers: { "User-Agent": SHORT_URL_USER_AGENT },
          signal: AbortSignal.timeout(SHORT_URL_TIMEOUT_MS),
        });
      } catch {
        return warnShortFailure(shortUrl, "通信エラー");
      }

      if (res.status < 300 || res.status >= 400) {
        return warnShortFailure(shortUrl, `HTTP ${res.status}`);
      }

      const location = res.headers.get("location");
      if (!location) {
        return warnShortFailure(shortUrl, "Location ヘッダーがありません");
      }

      let nextUrl: URL;
      try {
        nextUrl = new URL(location, current);
      } catch {
        return warnShortFailure(shortUrl, "不正なリダイレクト先です");
      }

      if (
        (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") ||
        !isAllowedAmazonHost(nextUrl.hostname)
      ) {
        return warnShortFailure(shortUrl, "対象外ホストへのリダイレクトです");
      }

      const parsed = parseAmazonUrl(nextUrl.href);
      if (parsed?.kind === "product") {
        shortUrls.set(shortUrl, parsed.asin);
        saveCache();
        return parsed.asin;
      }

      if (!isAmazonShortHost(nextUrl.hostname)) {
        return warnShortFailure(shortUrl, "商品ページへのリンクではありません");
      }

      current = nextUrl.href;
    }

    return warnShortFailure(shortUrl, "リダイレクト回数が上限を超えました");
  }

  async function resolveShortUrl(shortUrl: string): Promise<string | null> {
    const mapped = shortUrls.get(shortUrl);
    if (mapped) return mapped;
    if (!api) return null;
    if (failedShortUrls.has(shortUrl)) return null;

    const existing = inflightShort.get(shortUrl);
    if (existing) return existing;

    const promise = resolveShortUrlUncached(shortUrl).finally(() => {
      inflightShort.delete(shortUrl);
    });
    inflightShort.set(shortUrl, promise);
    return promise;
  }

  function isFresh(entry: CachedAmazonItem): boolean {
    const fetchedMs = Date.parse(entry.fetchedAt);
    if (!Number.isFinite(fetchedMs)) return false;
    return now() - fetchedMs < maxAgeMs;
  }

  async function fetchItem(
    asin: string,
    fallback: CachedAmazonItem | undefined,
  ): Promise<AmazonProductData | null> {
    if (!api || authDisabled) {
      return fallback ? toProductData(fallback) : null;
    }

    const result = await api.getItem(asin);
    if (result.ok) {
      const entry: CachedAmazonItem = {
        ...result.data,
        fetchedAt: new Date(now()).toISOString(),
      };
      items.set(asin, entry);
      saveCache();
      return toProductData(entry);
    }

    const detail = [
      result.status ? `HTTP ${result.status}` : undefined,
      result.code,
    ]
      .filter(Boolean)
      .join(" / ");

    if (result.kind === "auth") {
      if (!authDisabled) {
        authDisabled = true;
        warn(
          `[amazon-embed] Creators API の認証または利用資格のエラーが発生しました (${detail || "auth"})。認証情報を作ってから最大 48 時間は利用できず、直近 30 日間の適格売上 10 件以上が必要です。以後の API 呼び出しをスキップします。`,
        );
      }
      return fallback ? toProductData(fallback) : null;
    }

    if (!failedAsins.has(asin)) {
      failedAsins.add(asin);
      warn(
        `[amazon-embed] ${asin} の取得に失敗しました (${detail || result.kind})`,
      );
    }
    return fallback ? toProductData(fallback) : null;
  }

  async function getByAsin(asin: string): Promise<AmazonProductData | null> {
    const cached = items.get(asin);
    if (cached && (!api || isFresh(cached))) {
      return toProductData(cached);
    }
    if (!api || authDisabled || failedAsins.has(asin)) {
      return cached ? toProductData(cached) : null;
    }

    const existing = inflightItems.get(asin);
    if (existing) return existing;

    const promise = fetchItem(asin, cached).finally(() => {
      inflightItems.delete(asin);
    });
    inflightItems.set(asin, promise);
    return promise;
  }

  return {
    async get(url: string): Promise<AmazonProductData | null> {
      const parsed = parseAmazonUrl(url);
      if (!parsed) return null;

      const asin =
        parsed.kind === "product" ? parsed.asin : await resolveShortUrl(url);
      if (!asin) return null;

      return getByAsin(asin);
    },
  };
}
