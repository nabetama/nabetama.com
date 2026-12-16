// amazon-api.ts の単体テスト。
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type AmazonCredentials,
  buildGetItemsRequest,
  buildTokenRequest,
  createAmazonApi,
} from "./amazon-api.ts";

const CREDS_V3: AmazonCredentials = {
  credentialId: "test-id-v3",
  credentialSecret: "test-secret-v3-xyz",
  credentialVersion: "3.3",
  partnerTag: "testtag-22",
};

const CREDS_V2: AmazonCredentials = {
  credentialId: "test-id-v2",
  credentialSecret: "test-secret-v2-xyz",
  credentialVersion: "2.3",
  partnerTag: "testtag-22",
};

function okItemResponse(asin: string, title = "テスト商品") {
  return new Response(
    JSON.stringify({
      itemsResult: {
        items: [
          {
            asin,
            itemInfo: {
              title: { displayValue: title },
              features: { displayValues: ["特徴 A"] },
            },
            images: {
              primary: {
                large: {
                  url: "https://m.media-amazon.com/images/I/test.jpg",
                  width: 500,
                  height: 500,
                },
              },
            },
          },
        ],
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("buildTokenRequest", () => {
  it("バージョン 3.3 のトークン要求を LwA 形式で組み立てる", () => {
    const req = buildTokenRequest(CREDS_V3);
    assert.ok(req);
    assert.equal(req.url, "https://api.amazon.co.jp/auth/o2/token");
    assert.equal(req.method, "POST");
    assert.equal(
      req.headers["Content-Type"],
      "application/x-www-form-urlencoded;charset=UTF-8",
    );
    assert.equal(req.headers.Authorization, undefined);
    const params = new URLSearchParams(req.body);
    assert.equal(params.get("grant_type"), "client_credentials");
    assert.equal(params.get("client_id"), "test-id-v3");
    assert.equal(params.get("client_secret"), "test-secret-v3-xyz");
    assert.equal(params.get("scope"), "creatorsapi::default");
  });

  it("バージョン 2.3 のトークン要求を Cognito Basic 認証形式で組み立てる", () => {
    const req = buildTokenRequest(CREDS_V2);
    assert.ok(req);
    assert.equal(
      req.url,
      "https://creatorsapi.auth.us-west-2.amazoncognito.com/oauth2/token",
    );
    const expectedBasic = Buffer.from(
      "test-id-v2:test-secret-v2-xyz",
      "utf8",
    ).toString("base64");
    assert.equal(req.headers.Authorization, `Basic ${expectedBasic}`);
    assert.equal(
      req.headers["Content-Type"],
      "application/x-www-form-urlencoded",
    );
    const params = new URLSearchParams(req.body);
    assert.equal(params.get("grant_type"), "client_credentials");
    assert.equal(params.get("scope"), "creatorsapi/default");
  });

  it("未対応のバージョンは null を返す", () => {
    assert.equal(
      buildTokenRequest({ ...CREDS_V3, credentialVersion: "1.0" }),
      null,
    );
  });
});

describe("buildGetItemsRequest", () => {
  it("GetItems の要求が期待どおりで、offers 系リソースを含まない", () => {
    const reqV3 = buildGetItemsRequest({
      asin: "b09b2sbhqk",
      accessToken: "test-token-value",
      credentialVersion: "3.3",
      partnerTag: "testtag-22",
    });
    assert.equal(reqV3.url, "https://creatorsapi.amazon/catalog/v1/getItems");
    assert.equal(reqV3.headers["x-marketplace"], "www.amazon.co.jp");
    assert.equal(reqV3.headers.Authorization, "Bearer test-token-value");
    const parsed = JSON.parse(reqV3.body) as {
      itemIds: string[];
      itemIdType: string;
      marketplace: string;
      partnerTag: string;
      resources: string[];
    };
    assert.deepEqual(parsed.itemIds, ["B09B2SBHQK"]);
    assert.equal(parsed.itemIdType, "ASIN");
    assert.equal(parsed.marketplace, "www.amazon.co.jp");
    assert.equal(parsed.partnerTag, "testtag-22");
    assert.deepEqual(parsed.resources, [
      "itemInfo.title",
      "itemInfo.features",
      "images.primary.large",
    ]);
    assert.equal(
      parsed.resources.some((r) => /offer/i.test(r)),
      false,
    );

    const reqV2 = buildGetItemsRequest({
      asin: "B09B2SBHQK",
      accessToken: "test-token-value",
      credentialVersion: "2.3",
      partnerTag: "testtag-22",
    });
    assert.equal(
      reqV2.headers.Authorization,
      "Bearer test-token-value, Version 2.3",
    );
  });
});

describe("createAmazonApi", () => {
  it("トークンは期限内なら使い回し、期限切れで取り直す", async () => {
    let currentMs = 1_000_000;
    let tokenCalls = 0;
    let itemCalls = 0;
    const sleeps: number[] = [];

    const api = createAmazonApi({
      credentials: CREDS_V3,
      now: () => currentMs,
      sleep: async (ms) => {
        sleeps.push(ms);
        currentMs += ms;
      },
      minIntervalMs: 1000,
      fetch: async (input) => {
        const url = String(input);
        if (url.includes("/auth/o2/token")) {
          tokenCalls++;
          return new Response(
            JSON.stringify({
              access_token: `test-token-${tokenCalls}`,
              expires_in: 3600,
            }),
            { status: 200 },
          );
        }
        itemCalls++;
        return okItemResponse("B09B2SBHQK", `商品 ${itemCalls}`);
      },
    });

    const first = await api.getItem("B09B2SBHQK");
    assert.equal(first.ok, true);
    assert.equal(tokenCalls, 1);

    // 期限内 (10 秒後) はトークンを使い回す
    currentMs += 10_000;
    const second = await api.getItem("B09B2SBHQK");
    assert.equal(second.ok, true);
    assert.equal(tokenCalls, 1);

    // 期限切れ (3600 秒後) は取り直す
    currentMs += 3_600_000;
    const third = await api.getItem("B09B2SBHQK");
    assert.equal(third.ok, true);
    assert.equal(tokenCalls, 2);
    assert.equal(itemCalls, 3);
  });

  it("401/403 と資格エラーは auth、429/5xx/通信エラーは transient として返し、シークレットを含めない", async () => {
    const cases: Array<{
      label: string;
      itemResponse: () => Promise<Response>;
      expectedKind: "auth" | "transient";
    }> = [
      {
        label: "403 AssociateNotEligible",
        itemResponse: async () =>
          new Response(
            JSON.stringify({
              type: "AccessDeniedException",
              code: "AssociateNotEligible",
              message: `secret leak test-secret-v3-xyz test-token-secret`,
            }),
            { status: 403 },
          ),
        expectedKind: "auth",
      },
      {
        label: "401 Unauthorized",
        itemResponse: async () =>
          new Response(JSON.stringify({ code: "UnauthorizedException" }), {
            status: 401,
          }),
        expectedKind: "auth",
      },
      {
        label: "429 TooManyRequests",
        itemResponse: async () =>
          new Response(JSON.stringify({ code: "TooManyRequests" }), {
            status: 429,
          }),
        expectedKind: "transient",
      },
      {
        label: "503 ServiceUnavailable",
        itemResponse: async () => new Response("unavailable", { status: 503 }),
        expectedKind: "transient",
      },
      {
        label: "network timeout",
        itemResponse: async () => {
          throw new Error("timeout with test-secret-v3-xyz test-token-secret");
        },
        expectedKind: "transient",
      },
    ];

    for (const c of cases) {
      const api = createAmazonApi({
        credentials: CREDS_V3,
        sleep: async () => undefined,
        minIntervalMs: 0,
        fetch: async (input) => {
          if (String(input).includes("/auth/o2/token")) {
            return new Response(
              JSON.stringify({
                access_token: "test-token-secret",
                expires_in: 3600,
              }),
              { status: 200 },
            );
          }
          return c.itemResponse();
        },
      });

      const res = await api.getItem("B09B2SBHQK");
      assert.equal(res.ok, false, c.label);
      if (!res.ok) {
        assert.equal(res.kind, c.expectedKind, c.label);
        const serialized = JSON.stringify(res);
        assert.equal(serialized.includes("test-secret-v3-xyz"), false);
        assert.equal(serialized.includes("test-token-secret"), false);
      }
    }
  });
});
