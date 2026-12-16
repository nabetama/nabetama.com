import {
  type AmazonProductData,
  parseGetItemsResponse,
} from "./amazon-embed.ts";

/** Creators API の認証情報。 */
export interface AmazonCredentials {
  credentialId: string;
  credentialSecret: string;
  credentialVersion: string;
  partnerTag: string;
}

/** Creators API の取得結果。失敗時は種類・HTTP ステータス・短いエラーコードだけを返す。 */
export type AmazonApiResult =
  | { ok: true; data: AmazonProductData }
  | {
      ok: false;
      kind: "auth" | "transient" | "not_found";
      status?: number;
      code?: string;
    };

/** Creators API クライアント。 */
export interface AmazonApiClient {
  getItem(asin: string): Promise<AmazonApiResult>;
}

/** HTTP リクエストの仕様 (テストで固定入力から検証できるよう純粋な関数で組み立てる)。 */
export interface HttpRequestSpec {
  url: string;
  method: "POST";
  headers: Record<string, string>;
  body: string;
}

export interface CreateAmazonApiOptions {
  credentials: AmazonCredentials;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** 1 リクエストあたりの最小間隔 (Creators API の初期クォータ 1 TPS に合わせる)。 */
  minIntervalMs?: number;
  timeoutMs?: number;
}

const MARKETPLACE = "www.amazon.co.jp";
const GET_ITEMS_ENDPOINT = "https://creatorsapi.amazon/catalog/v1/getItems";
const GET_ITEMS_RESOURCES = [
  "itemInfo.title",
  "itemInfo.features",
  "images.primary.large",
] as const;

const TOKEN_ENDPOINTS: Record<string, string> = {
  "2.1": "https://creatorsapi.auth.us-east-1.amazoncognito.com/oauth2/token",
  "2.2": "https://creatorsapi.auth.eu-south-2.amazoncognito.com/oauth2/token",
  "2.3": "https://creatorsapi.auth.us-west-2.amazoncognito.com/oauth2/token",
  "3.1": "https://api.amazon.com/auth/o2/token",
  "3.2": "https://api.amazon.co.uk/auth/o2/token",
  "3.3": "https://api.amazon.co.jp/auth/o2/token",
};

const TOKEN_REFRESH_MARGIN_MS = 60_000;
const DEFAULT_MIN_INTERVAL_MS = 1100;
const DEFAULT_TIMEOUT_MS = 10_000;
const SAFE_ERROR_CODE_RE = /^[A-Za-z0-9._-]{1,64}$/;
const AUTH_ERROR_CODES = new Set([
  "AssociateNotEligible",
  "AccessDeniedException",
  "AccessDenied",
  "InvalidPartnerTag",
  "UnrecognizedClient",
  "UnauthorizedException",
  "invalid_client",
  "unauthorized_client",
]);

function isVersion2(version: string): boolean {
  return version.startsWith("2.");
}

function isVersion3(version: string): boolean {
  return version.startsWith("3.");
}

function resolveTokenEndpoint(version: string): string | null {
  if (version in TOKEN_ENDPOINTS) return TOKEN_ENDPOINTS[version];
  if (isVersion2(version)) return TOKEN_ENDPOINTS["2.3"];
  if (isVersion3(version)) return TOKEN_ENDPOINTS["3.3"];
  return null;
}

/** OAuth 2.0 トークン取得リクエストを組み立てる。未対応のバージョンなら null。 */
export function buildTokenRequest(
  credentials: AmazonCredentials,
): HttpRequestSpec | null {
  const version = credentials.credentialVersion.trim();
  const url = resolveTokenEndpoint(version);
  if (!url) return null;

  if (isVersion2(version)) {
    const basic = Buffer.from(
      `${credentials.credentialId}:${credentials.credentialSecret}`,
      "utf8",
    ).toString("base64");
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      scope: "creatorsapi/default",
    }).toString();
    return {
      url,
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    };
  }

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: credentials.credentialId,
    client_secret: credentials.credentialSecret,
    scope: "creatorsapi::default",
  }).toString();
  return {
    url,
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    },
    body,
  };
}

/** GetItems リクエストを組み立てる。価格・在庫などの offers 系は要求しない。 */
export function buildGetItemsRequest(params: {
  asin: string;
  accessToken: string;
  credentialVersion: string;
  partnerTag: string;
}): HttpRequestSpec {
  const version = params.credentialVersion.trim();
  const authorization = isVersion2(version)
    ? `Bearer ${params.accessToken}, Version ${version}`
    : `Bearer ${params.accessToken}`;

  return {
    url: GET_ITEMS_ENDPOINT,
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json; charset=UTF-8",
      "x-marketplace": MARKETPLACE,
    },
    body: JSON.stringify({
      itemIds: [params.asin.toUpperCase()],
      itemIdType: "ASIN",
      marketplace: MARKETPLACE,
      partnerTag: params.partnerTag,
      resources: [...GET_ITEMS_RESOURCES],
    }),
  };
}

/** 応答 JSON から安全な短いエラーコードだけを取り出す (本文や認証情報は漏らさない)。 */
function extractSafeErrorCode(json: unknown): string | undefined {
  if (!json || typeof json !== "object") return undefined;
  const rec = json as Record<string, unknown>;
  const candidates: unknown[] = [rec.code, rec.type, rec.error];
  if (Array.isArray(rec.errors) && rec.errors.length > 0) {
    const first = rec.errors[0];
    if (first && typeof first === "object") {
      candidates.push((first as Record<string, unknown>).code);
    }
  }
  for (const value of candidates) {
    if (typeof value === "string" && SAFE_ERROR_CODE_RE.test(value)) {
      return value;
    }
  }
  return undefined;
}

async function readJsonSafely(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

/**
 * Amazon Creators API のクライアントを作る。
 * アクセストークンはメモリにだけ保持し、呼び出しは 1 件ずつ間隔を空けて直列実行する。
 */
export function createAmazonApi({
  credentials,
  fetch = globalThis.fetch,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: CreateAmazonApiOptions): AmazonApiClient {
  let cachedToken: { token: string; expiresAt: number } | null = null;
  let lastRequestAt = -Infinity;
  let queue: Promise<void> = Promise.resolve();

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function waitRateLimit() {
    const elapsed = now() - lastRequestAt;
    if (elapsed < minIntervalMs) {
      await sleep(minIntervalMs - elapsed);
    }
    lastRequestAt = now();
  }

  async function getAccessToken(): Promise<
    | { ok: true; token: string }
    | { ok: false; kind: "auth" | "transient"; status?: number; code?: string }
  > {
    if (
      cachedToken &&
      now() < cachedToken.expiresAt - TOKEN_REFRESH_MARGIN_MS
    ) {
      return { ok: true, token: cachedToken.token };
    }

    const req = buildTokenRequest(credentials);
    if (!req) {
      return { ok: false, kind: "auth", code: "UnsupportedCredentialVersion" };
    }

    let res: Response;
    try {
      res = await fetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { ok: false, kind: "transient", code: "NetworkError" };
    }

    const json = await readJsonSafely(res);
    if (!res.ok) {
      const code = extractSafeErrorCode(json);
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return { ok: false, kind: "auth", status: res.status, code };
      }
      return { ok: false, kind: "transient", status: res.status, code };
    }

    if (!json || typeof json !== "object") {
      return { ok: false, kind: "transient", status: res.status };
    }
    const rec = json as Record<string, unknown>;
    const accessToken =
      typeof rec.access_token === "string" && rec.access_token
        ? rec.access_token
        : null;
    if (!accessToken) {
      return { ok: false, kind: "transient", status: res.status };
    }
    const expiresInSec =
      typeof rec.expires_in === "number" &&
      Number.isFinite(rec.expires_in) &&
      rec.expires_in > 0
        ? rec.expires_in
        : 3600;

    cachedToken = {
      token: accessToken,
      expiresAt: now() + expiresInSec * 1000,
    };
    return { ok: true, token: accessToken };
  }

  async function getItemInternal(asin: string): Promise<AmazonApiResult> {
    const tokenRes = await getAccessToken();
    if (!tokenRes.ok) return tokenRes;

    await waitRateLimit();

    const req = buildGetItemsRequest({
      asin,
      accessToken: tokenRes.token,
      credentialVersion: credentials.credentialVersion,
      partnerTag: credentials.partnerTag,
    });

    let res: Response;
    try {
      res = await fetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { ok: false, kind: "transient", code: "NetworkError" };
    }

    const json = await readJsonSafely(res);
    if (!res.ok) {
      const code = extractSafeErrorCode(json);
      if (
        res.status === 401 ||
        res.status === 403 ||
        (code && AUTH_ERROR_CODES.has(code))
      ) {
        if (res.status === 401) cachedToken = null;
        return { ok: false, kind: "auth", status: res.status, code };
      }
      return { ok: false, kind: "transient", status: res.status, code };
    }

    const data = parseGetItemsResponse(asin, json);
    if (!data) {
      const code = extractSafeErrorCode(json);
      if (code && AUTH_ERROR_CODES.has(code)) {
        return { ok: false, kind: "auth", status: res.status, code };
      }
      return { ok: false, kind: "not_found", status: res.status, code };
    }

    return { ok: true, data };
  }

  return {
    getItem(asin: string): Promise<AmazonApiResult> {
      return enqueue(() => getItemInternal(asin));
    },
  };
}
