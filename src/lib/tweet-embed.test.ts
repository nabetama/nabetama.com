import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type MdastContext,
  type MdastNode,
  parseOEmbed,
  parseTweetUrl,
  tweetDate,
  tweetEmbedPlugin,
  tweetUrlOfParagraph,
} from "./tweet-embed.ts";

describe("parseTweetUrl", () => {
  it("変換対象のポスト URL から user と id を取り出せる", () => {
    const cases = [
      "https://x.com/nabetama/status/2131984526595502255",
      "https://twitter.com/nabetama/status/2131984526595502255",
      "http://www.x.com/nabetama/status/2131984526595502255/",
      "https://mobile.twitter.com/nabetama/statuses/2131984526595502255?s=20&t=abc",
      "https://x.com/nabetama/status/2131984526595502255/photo/1#top",
      "https://x.com/nabetama/status/2131984526595502255/video/1",
    ];
    for (const url of cases) {
      assert.deepEqual(parseTweetUrl(url), {
        user: "nabetama",
        id: "2131984526595502255",
      });
    }
  });

  it("ポスト以外の URL や前後に文字がある場合は null を返す", () => {
    const invalid = [
      "https://x.com/nabetama",
      "https://x.com/nabetama/status/abc",
      "https://example.com/nabetama/status/2131984526595502255",
      "見て https://x.com/nabetama/status/2131984526595502255",
      "https://x.com/nabetama/status/2131984526595502255 です",
      "https://x.com/toolongusername16/status/2131984526595502255",
    ];
    for (const url of invalid) {
      assert.equal(parseTweetUrl(url), null, url);
    }
  });
});

describe("tweetUrlOfParagraph", () => {
  const url = "https://x.com/nabetama/status/2131984526595502255";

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
    assert.equal(tweetUrlOfParagraph(linkParagraph, "root"), url);
    assert.equal(tweetUrlOfParagraph(textParagraph, "root"), url);
  });

  it("文中の URL・ラベル付きリンク・親が root でない段落・ポスト以外の URL は null を返す", () => {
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
        { type: "link", url, children: [{ type: "text", value: "ポスト" }] },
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
          url: "https://example.com",
          children: [{ type: "text", value: "https://example.com" }],
        },
      ],
    };
    assert.equal(tweetUrlOfParagraph(inlineUrl, "root"), null);
    assert.equal(tweetUrlOfParagraph(labeledLink, "root"), null);
    assert.equal(tweetUrlOfParagraph(linkParagraph, "listItem"), null);
    assert.equal(tweetUrlOfParagraph(linkParagraph, "blockquote"), null);
    assert.equal(tweetUrlOfParagraph(otherSite, "root"), null);
  });
});

describe("parseOEmbed", () => {
  it("oEmbed の応答から本文・著者・lang・url を取り出し、画像リンクを省いて文字参照を戻す", () => {
    const html =
      '<blockquote class="twitter-tweet"><p lang="ja" dir="ltr">Garmin 様からは 7&#39;00&quot; /km &amp; 2行目<br>走った <a href="https://twitter.com/hashtag/garmin?src=hash">#garmin</a> <a href="https://t.co/CWdHOGq6bR">pic.twitter.com/CWdHOGq6bR</a></p>&mdash; nabetama (@nabetama) <a href="https://twitter.com/nabetama/status/1713934041890824358">October 16, 2023</a></blockquote>';
    const data = parseOEmbed("1713934041890824358", {
      author_name: "nabetama",
      author_url: "https://twitter.com/nabetama",
      html,
    });
    assert.deepEqual(data, {
      url: "https://twitter.com/nabetama/status/1713934041890824358",
      authorName: "nabetama",
      authorHandle: "nabetama",
      text: "Garmin 様からは 7'00\" /km & 2行目\n走った #garmin",
      lang: "ja",
    });
  });

  it("html に <p> が無ければ null を返す", () => {
    const data = parseOEmbed("123", {
      author_name: "nabetama",
      author_url: "https://twitter.com/nabetama",
      html: "<blockquote>no paragraph</blockquote>",
    });
    assert.equal(data, null);
  });
});

describe("tweetDate", () => {
  it("Snowflake ID から投稿日時を計算し、古い ID は undefined を返す", () => {
    const date = tweetDate("2131984526595502255");
    assert.ok(date instanceof Date);
    assert.equal(date.getUTCFullYear(), 2026);
    assert.equal(date.getUTCMonth(), 11);
    assert.equal(tweetDate("20"), undefined);
  });
});

describe("tweetEmbedPlugin", () => {
  const url = "https://x.com/nabetama/status/2131984526595502255";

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

  it("取得できたら TweetCard の mdxJsxFlowElement に置き換える", async () => {
    const plugin = tweetEmbedPlugin({
      store: {
        async get() {
          return {
            url: "https://twitter.com/nabetama/status/2131984526595502255",
            authorName: "nabetama",
            authorHandle: "nabetama",
            text: "こんにちは",
            lang: "ja",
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
      name: "TweetCard",
      attributes: [
        {
          type: "mdxJsxAttribute",
          name: "id",
          value: "2131984526595502255",
        },
        {
          type: "mdxJsxAttribute",
          name: "url",
          value: "https://twitter.com/nabetama/status/2131984526595502255",
        },
        { type: "mdxJsxAttribute", name: "text", value: "こんにちは" },
        { type: "mdxJsxAttribute", name: "authorName", value: "nabetama" },
        { type: "mdxJsxAttribute", name: "authorHandle", value: "nabetama" },
        { type: "mdxJsxAttribute", name: "lang", value: "ja" },
      ],
      children: [],
    });
  });

  it("取得失敗時は link 段落をそのまま残し、text 段落は link 段落に置き換える", async () => {
    const plugin = tweetEmbedPlugin({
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
    const plugin = tweetEmbedPlugin({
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
        { type: "link", url, children: [{ type: "text", value: "ラベル" }] },
      ],
    };
    const { ctx } = makeCtx("root");
    await plugin.paragraph(node, ctx);
    assert.equal(called, 0);
  });
});
