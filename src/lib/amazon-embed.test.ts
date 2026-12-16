// amazon-embed.ts の単体テスト。
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  amazonEmbedPlugin,
  amazonUrlOfParagraph,
  isAmazonShortHost,
  parseAmazonUrl,
  parseGetItemsResponse,
} from "./amazon-embed.ts";
import type { MdastContext, MdastNode } from "./tweet-embed.ts";

describe("parseAmazonUrl", () => {
  it("各形式の日本ストア URL から ASIN を大文字で取り出せる", () => {
    const cases: Array<[string, string]> = [
      ["https://www.amazon.co.jp/dp/B09B2SBHQK", "B09B2SBHQK"],
      ["https://amazon.co.jp/dp/b09b2sbhqk/", "B09B2SBHQK"],
      [
        "https://www.amazon.co.jp/%E5%95%86%E5%93%81%E5%90%8D/dp/B09B2SBHQK/ref=sr_1_1?tag=test-22",
        "B09B2SBHQK",
      ],
      [
        "https://www.amazon.co.jp/gp/product/B09B2SBHQK?tag=test-22",
        "B09B2SBHQK",
      ],
      ["http://www.amazon.co.jp/gp/aw/d/B09B2SBHQK/ref=mw_dp", "B09B2SBHQK"],
      [
        "https://www.amazon.co.jp/exec/obidos/ASIN/4873119030/nabetama-22/ref=nosim/",
        "4873119030",
      ],
    ];
    for (const [url, asin] of cases) {
      assert.deepEqual(parseAmazonUrl(url), { kind: "product", asin }, url);
    }
  });

  it("amzn.to / amzn.asia / link.amazon / amzlinks.in は短縮 URL として判定する", () => {
    assert.deepEqual(parseAmazonUrl("https://amzn.to/3abcDEF"), {
      kind: "short",
    });
    assert.deepEqual(parseAmazonUrl("https://amzn.asia/d/1234567"), {
      kind: "short",
    });
    assert.deepEqual(parseAmazonUrl("http://amzn.to/3abcDEF"), {
      kind: "short",
    });
    assert.deepEqual(parseAmazonUrl("https://link.amazon/dummyId01"), {
      kind: "short",
    });
    assert.deepEqual(parseAmazonUrl("https://amzlinks.in/dummyId01"), {
      kind: "short",
    });
    assert.equal(isAmazonShortHost("link.amazon"), true);
    assert.equal(isAmazonShortHost("amzlinks.in"), true);
    assert.equal(isAmazonShortHost("www.amazon.co.jp"), false);
  });

  it("対象外の URL や前後に文字・空白がある場合は null を返す", () => {
    const invalid = [
      "https://docs.aws.amazon.com/dp/B09B2SBHQK",
      "https://aws.amazon.com/dp/B09B2SBHQK",
      "https://www.amazon.co.jp/s?k=coffee",
      "https://www.amazon.com/dp/B09B2SBHQK",
      "https://www.amazon.co.jp/dp/B09B2SBHQ", // 9 桁
      "https://www.amazon.co.jp/dp/B09B2SBHQK1", // 11 桁
      "https://amzn.to/",
      "https://link.amazon/",
      "https://amzlinks.in/",
      "ftp://www.amazon.co.jp/dp/B09B2SBHQK",
      " https://www.amazon.co.jp/dp/B09B2SBHQK",
      "https://www.amazon.co.jp/dp/B09B2SBHQK ",
      "おすすめ https://www.amazon.co.jp/dp/B09B2SBHQK",
    ];
    for (const url of invalid) {
      assert.equal(parseAmazonUrl(url), null, url);
    }
  });
});

describe("amazonUrlOfParagraph", () => {
  const url = "https://www.amazon.co.jp/dp/B09B2SBHQK?tag=test-22";

  it("URL だけの段落 (link または text) から URL を返す", () => {
    const linkParagraph: MdastNode = {
      type: "paragraph",
      children: [
        { type: "link", url, children: [{ type: "text", value: url }] },
      ],
    };
    const textParagraph: MdastNode = {
      type: "paragraph",
      children: [{ type: "text", value: `  ${url}  ` }],
    };
    assert.equal(amazonUrlOfParagraph(linkParagraph, "root"), url);
    assert.equal(amazonUrlOfParagraph(textParagraph, "root"), url);

    const shortUrl = "https://link.amazon/dummyId01";
    const shortLinkParagraph: MdastNode = {
      type: "paragraph",
      children: [
        {
          type: "link",
          url: shortUrl,
          children: [{ type: "text", value: shortUrl }],
        },
      ],
    };
    const shortTextParagraph: MdastNode = {
      type: "paragraph",
      children: [{ type: "text", value: shortUrl }],
    };
    assert.equal(amazonUrlOfParagraph(shortLinkParagraph, "root"), shortUrl);
    assert.equal(amazonUrlOfParagraph(shortTextParagraph, "root"), shortUrl);
  });

  it("文中の URL・ラベル付きリンク・親が root でない段落・Amazon 以外の URL は null を返す", () => {
    const inlineUrl: MdastNode = {
      type: "paragraph",
      children: [
        { type: "text", value: "こちら " },
        { type: "link", url, children: [{ type: "text", value: url }] },
      ],
    };
    const labeledLink: MdastNode = {
      type: "paragraph",
      children: [
        { type: "link", url, children: [{ type: "text", value: "商品名" }] },
      ],
    };
    const linkParagraph: MdastNode = {
      type: "paragraph",
      children: [
        { type: "link", url, children: [{ type: "text", value: url }] },
      ],
    };
    const otherSite: MdastNode = {
      type: "paragraph",
      children: [
        {
          type: "link",
          url: "https://example.com/dp/B09B2SBHQK",
          children: [
            { type: "text", value: "https://example.com/dp/B09B2SBHQK" },
          ],
        },
      ],
    };
    assert.equal(amazonUrlOfParagraph(inlineUrl, "root"), null);
    assert.equal(amazonUrlOfParagraph(labeledLink, "root"), null);
    assert.equal(amazonUrlOfParagraph(linkParagraph, "listItem"), null);
    assert.equal(amazonUrlOfParagraph(linkParagraph, "blockquote"), null);
    assert.equal(amazonUrlOfParagraph(otherSite, "root"), null);
  });
});

describe("parseGetItemsResponse", () => {
  it("正常な応答から商品名・概要・画像を取り出し、価格などの項目は含めない", () => {
    const data = parseGetItemsResponse("B09B2SBHQK", {
      itemsResult: {
        items: [
          {
            asin: "B09B2SBHQK",
            itemInfo: {
              title: { displayValue: "  テスト  コーヒーミル  " },
              features: {
                displayValues: ["特徴その1", "特徴その2", "特徴その3"],
              },
            },
            images: {
              primary: {
                large: {
                  url: "https://m.media-amazon.com/images/I/example.jpg",
                  width: 500,
                  height: 400,
                },
              },
            },
            offersV2: {
              listings: [{ price: { amount: 9999 } }],
            },
          },
        ],
      },
    });

    assert.deepEqual(data, {
      asin: "B09B2SBHQK",
      title: "テスト コーヒーミル",
      description: "特徴その1 特徴その2",
      image: {
        url: "https://m.media-amazon.com/images/I/example.jpg",
        width: 500,
        height: 400,
      },
    });
    assert.equal("offersV2" in (data as object), false);
    assert.equal("price" in (data as object), false);
  });

  it("特徴が長い場合は 120 字以内に切り、特徴が無い場合も通る", () => {
    const longFeature = "あ".repeat(150);
    const longData = parseGetItemsResponse("B09B2SBHQK", {
      itemsResult: {
        items: [
          {
            asin: "B09B2SBHQK",
            itemInfo: {
              title: { displayValue: "長い特徴の商品" },
              features: { displayValues: [longFeature] },
            },
          },
        ],
      },
    });
    assert.equal(longData?.description?.length, 120);
    assert.ok(longData?.description?.endsWith("…"));

    const noFeatures = parseGetItemsResponse("B09B2SBHQK", {
      itemsResult: {
        items: [
          {
            asin: "B09B2SBHQK",
            itemInfo: { title: { displayValue: "特徴なし商品" } },
          },
        ],
      },
    });
    assert.deepEqual(noFeatures, {
      asin: "B09B2SBHQK",
      title: "特徴なし商品",
    });
  });

  it("Amazon の画像サーバー以外の画像 URL は捨てる", () => {
    const data = parseGetItemsResponse("B09B2SBHQK", {
      itemsResult: {
        items: [
          {
            asin: "B09B2SBHQK",
            itemInfo: { title: { displayValue: "外部画像商品" } },
            images: {
              primary: {
                large: {
                  url: "https://evil.example.com/image.jpg",
                  width: 500,
                  height: 500,
                },
              },
            },
          },
        ],
      },
    });
    assert.deepEqual(data, { asin: "B09B2SBHQK", title: "外部画像商品" });
  });

  it("商品名なし・エラー応答・想定外の形は null を返す", () => {
    assert.equal(parseGetItemsResponse("B09B2SBHQK", null), null);
    assert.equal(
      parseGetItemsResponse("B09B2SBHQK", { errors: [{ code: "NoResults" }] }),
      null,
    );
    assert.equal(
      parseGetItemsResponse("B09B2SBHQK", {
        itemsResult: {
          items: [
            { asin: "B09B2SBHQK", itemInfo: { title: { displayValue: " " } } },
          ],
        },
      }),
      null,
    );
  });
});

describe("amazonEmbedPlugin", () => {
  const url = "https://www.amazon.co.jp/dp/B09B2SBHQK?tag=nabetama-22";

  function makeCtx(parentType: string) {
    let replaced: MdastNode | undefined;
    const ctx: MdastContext = {
      parent: () => ({ type: parentType }),
      replaceNode: (_node, next) => {
        replaced = next;
      },
    };
    return { ctx, getReplaced: () => replaced };
  }

  it("取得できたら AmazonCard に置き換え、貼られた URL をそのまま保持する", async () => {
    const plugin = amazonEmbedPlugin({
      store: {
        async get() {
          return {
            asin: "B09B2SBHQK",
            title: "テスト商品",
            description: "商品の概要です",
            image: {
              url: "https://m.media-amazon.com/images/I/test.jpg",
              width: 500,
              height: 400,
            },
          };
        },
      },
    });
    const node: MdastNode = {
      type: "paragraph",
      children: [
        { type: "link", url, children: [{ type: "text", value: url }] },
      ],
    };
    const { ctx, getReplaced } = makeCtx("root");
    await plugin.paragraph(node, ctx);

    assert.deepEqual(getReplaced(), {
      type: "mdxJsxFlowElement",
      name: "AmazonCard",
      attributes: [
        { type: "mdxJsxAttribute", name: "url", value: url },
        { type: "mdxJsxAttribute", name: "asin", value: "B09B2SBHQK" },
        { type: "mdxJsxAttribute", name: "title", value: "テスト商品" },
        {
          type: "mdxJsxAttribute",
          name: "description",
          value: "商品の概要です",
        },
        {
          type: "mdxJsxAttribute",
          name: "image",
          value: "https://m.media-amazon.com/images/I/test.jpg",
        },
        { type: "mdxJsxAttribute", name: "imageWidth", value: "500" },
        { type: "mdxJsxAttribute", name: "imageHeight", value: "400" },
      ],
      children: [],
    });
  });

  it("取得失敗時は link 段落をそのまま残し、text 段落は link 段落に置き換える", async () => {
    const plugin = amazonEmbedPlugin({
      store: {
        async get() {
          return null;
        },
      },
    });

    const linkNode: MdastNode = {
      type: "paragraph",
      children: [
        { type: "link", url, children: [{ type: "text", value: url }] },
      ],
    };
    const linkCtx = makeCtx("root");
    await plugin.paragraph(linkNode, linkCtx.ctx);
    assert.equal(linkCtx.getReplaced(), undefined);

    const textNode: MdastNode = {
      type: "paragraph",
      children: [{ type: "text", value: url }],
    };
    const textCtx = makeCtx("root");
    await plugin.paragraph(textNode, textCtx.ctx);
    assert.deepEqual(textCtx.getReplaced(), {
      type: "paragraph",
      children: [
        { type: "link", url, children: [{ type: "text", value: url }] },
      ],
    });
  });

  it("変換条件に合わない段落では store.get を呼ばない", async () => {
    let called = 0;
    const plugin = amazonEmbedPlugin({
      store: {
        async get() {
          called++;
          return null;
        },
      },
    });
    const node: MdastNode = {
      type: "paragraph",
      children: [
        {
          type: "link",
          url,
          children: [{ type: "text", value: "ラベル付き" }],
        },
      ],
    };
    const { ctx } = makeCtx("root");
    await plugin.paragraph(node, ctx);
    assert.equal(called, 0);
  });
});
