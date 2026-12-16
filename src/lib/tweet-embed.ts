/** キャッシュに保存するポストのテキスト情報。 */
export interface TweetData {
  url: string;
  authorName: string;
  authorHandle: string;
  text: string;
  lang?: string;
}

/** ポスト ID からテキスト情報を取得するストア。 */
export interface TweetStore {
  get(id: string, user: string): Promise<TweetData | null>;
}

/** Sätteri の mdast プラグインが扱う最小限のノード型 (satteri に直接依存しないため自前で定義)。 */
export interface MdastNode {
  type: string;
  value?: string;
  url?: string;
  name?: string;
  attributes?: MdxJsxAttribute[];
  children?: MdastNode[];
}

export interface MdxJsxAttribute {
  type: "mdxJsxAttribute";
  name: string;
  value: string;
}

export interface MdastContext {
  readonly fileURL?: URL;
  parent(node: MdastNode): MdastNode | undefined;
  replaceNode(node: MdastNode, replacement: MdastNode): void;
}

const TWEET_HOST_RE = /^(?:(?:www|mobile)\.)?(?:x\.com|twitter\.com)$/i;
const TWEET_PATH_RE =
  /^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d+)(?:\/(?:photo|video)\/\d+)?\/?$/;

/** X (Twitter) のポスト URL から user と id を取り出す。対象外の URL は null。 */
export function parseTweetUrl(
  url: string,
): { id: string; user: string } | null {
  if (!url || url !== url.trim() || /\s/.test(url)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!TWEET_HOST_RE.test(parsed.hostname)) return null;
  const match = parsed.pathname.match(TWEET_PATH_RE);
  if (!match) return null;
  return { user: match[1], id: match[2] };
}

/**
 * 段落が「ポストの URL を 1 行だけ貼ったもの」であればその URL を返す。
 * 文中の URL・ラベル付きリンク・リストや引用の中は変換しないため null を返す。
 */
export function tweetUrlOfParagraph(
  paragraph: MdastNode,
  parentType?: string,
): string | null {
  if (parentType !== "root" || paragraph.type !== "paragraph") return null;
  const children = paragraph.children;
  if (children?.length !== 1) return null;

  const only = children[0];
  if (only.type === "link" && typeof only.url === "string") {
    const linkChildren = only.children;
    if (
      linkChildren?.length === 1 &&
      linkChildren[0].type === "text" &&
      linkChildren[0].value === only.url &&
      parseTweetUrl(only.url)
    ) {
      return only.url;
    }
    return null;
  }

  if (only.type === "text" && typeof only.value === "string") {
    const trimmed = only.value.trim();
    if (parseTweetUrl(trimmed)) return trimmed;
  }

  return null;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  apos: "'",
  mdash: "—",
};

/** HTML の文字参照 (名前付き・10進・16進の数値参照) を元の文字に戻す。 */
function decodeHtmlEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, entity: string) => {
      const lower = entity.toLowerCase();
      if (lower in NAMED_ENTITIES) return NAMED_ENTITIES[lower];
      if (lower.startsWith("#x")) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isNaN(code) ? match : String.fromCodePoint(code);
      }
      if (lower.startsWith("#")) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isNaN(code) ? match : String.fromCodePoint(code);
      }
      return match;
    },
  );
}

/**
 * 公式 oEmbed の応答 JSON からカード表示用のテキスト情報を取り出す。
 * 必要な項目が欠けているか本文の <p> が見つからない場合は null。
 */
export function parseOEmbed(id: string, json: unknown): TweetData | null {
  if (!json || typeof json !== "object") return null;
  const record = json as Record<string, unknown>;
  if (
    typeof record.author_name !== "string" ||
    typeof record.author_url !== "string" ||
    typeof record.html !== "string"
  ) {
    return null;
  }

  const authorName = record.author_name.trim();
  const authorHandle = record.author_url
    .replace(/\/+$/, "")
    .split("/")
    .pop()
    ?.trim();
  if (!authorName || !authorHandle) return null;

  const pMatch = record.html.match(/<p\b([^>]*)>([\s\S]*?)<\/p>/i);
  if (!pMatch) return null;

  const [, attrs, innerHtml] = pMatch;
  const langMatch = attrs.match(/\blang=(?:"([^"]+)"|'([^']+)')/i);
  const lang = langMatch?.[1] ?? langMatch?.[2];

  const text = decodeHtmlEntities(
    innerHtml
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<a\b[^>]*>[^<]*pic\.twitter\.com\/[^<]*<\/a>/gi, "")
      .replace(/<[^>]+>/g, ""),
  ).trim();

  if (!text) return null;

  const data: TweetData = {
    url: `https://twitter.com/${authorHandle}/status/${id}`,
    authorName,
    authorHandle,
    text,
  };
  if (lang) data.lang = lang;
  return data;
}

const TWITTER_EPOCH = 1288834974657n;
// Snowflake ID 導入 (2010-11-04T01:42:54.657Z) より前の連番 ID は時刻を持たないため除外する
const MIN_SNOWFLAKE_MS = Date.UTC(2010, 10, 4, 2);

/** ポストの Snowflake ID から投稿日時を計算する。Snowflake 導入前の古い ID は undefined。 */
export function tweetDate(id: string): Date | undefined {
  if (!/^\d+$/.test(id)) return undefined;
  const ms = Number((BigInt(id) >> 22n) + TWITTER_EPOCH);
  if (!Number.isFinite(ms) || ms < MIN_SNOWFLAKE_MS) return undefined;
  return new Date(ms);
}

/**
 * ポスト URL だけの段落を `<TweetCard />` に置き換える Sätteri の mdast プラグイン。
 * 取得に失敗した場合はビルドを落とさず通常のリンクのまま残す。
 */
export function tweetEmbedPlugin({ store }: { store: TweetStore }) {
  return {
    name: "tweet-embed",
    async paragraph(node: MdastNode, ctx: MdastContext) {
      const parent = ctx.parent(node);
      const url = tweetUrlOfParagraph(node, parent?.type);
      if (!url) return;
      const parsed = parseTweetUrl(url);
      if (!parsed) return;

      const data = await store.get(parsed.id, parsed.user);
      if (!data) {
        if (node.children?.[0]?.type === "text") {
          ctx.replaceNode(node, {
            type: "paragraph",
            children: [
              {
                type: "link",
                url,
                children: [{ type: "text", value: url }],
              },
            ],
          });
        }
        return;
      }

      const attributes: MdxJsxAttribute[] = [
        { type: "mdxJsxAttribute", name: "id", value: parsed.id },
        { type: "mdxJsxAttribute", name: "url", value: data.url },
        { type: "mdxJsxAttribute", name: "text", value: data.text },
        { type: "mdxJsxAttribute", name: "authorName", value: data.authorName },
        {
          type: "mdxJsxAttribute",
          name: "authorHandle",
          value: data.authorHandle,
        },
      ];
      if (data.lang) {
        attributes.push({
          type: "mdxJsxAttribute",
          name: "lang",
          value: data.lang,
        });
      }

      ctx.replaceNode(node, {
        type: "mdxJsxFlowElement",
        name: "TweetCard",
        attributes,
        children: [],
      });
    },
  };
}
