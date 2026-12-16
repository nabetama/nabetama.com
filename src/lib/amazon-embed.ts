import type {
  MdastContext,
  MdastNode,
  MdxJsxAttribute,
} from "./tweet-embed.ts";

/** Amazon 商品画像のメタ情報 (URL とサイズのみ。画像自体は保存しない)。 */
export interface AmazonImage {
  url: string;
  width: number;
  height: number;
}

/** カード表示に使う Amazon 商品情報 (価格・在庫など変動する項目は含めない)。 */
export interface AmazonProductData {
  asin: string;
  title: string;
  description?: string;
  image?: AmazonImage;
}

/** Amazon の URL から商品情報を取得するストア。 */
export interface AmazonStore {
  get(url: string): Promise<AmazonProductData | null>;
}

/** URL 解析の結果。 */
export type ParsedAmazonUrl =
  | { kind: "product"; asin: string }
  | { kind: "short" };

const SHORT_HOSTS = new Set([
  "amzn.to",
  "amzn.asia",
  "link.amazon",
  "amzlinks.in",
]);
const PRODUCT_HOSTS = new Set(["www.amazon.co.jp", "amazon.co.jp"]);
const ASIN_PATH_RE =
  /^(?:(?:\/[^/]+)?\/dp\/|\/gp\/product\/|\/gp\/aw\/d\/|\/exec\/obidos\/ASIN\/)([A-Za-z0-9]{10})(?:\/|$)/i;
const ALLOWED_IMAGE_HOST_RE =
  /^(?:m\.media-amazon\.com|[a-z0-9-]+\.ssl-images-amazon\.com)$/i;
const MAX_DESCRIPTION_LENGTH = 120;

/** Amazon の短縮 URL ホストかどうか。 */
export function isAmazonShortHost(hostname: string): boolean {
  return SHORT_HOSTS.has(hostname.toLowerCase());
}

/** 対象の Amazon ホスト (日本ストアおよび短縮 URL) かどうか。 */
export function isAllowedAmazonHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return SHORT_HOSTS.has(lower) || PRODUCT_HOSTS.has(lower);
}

/** Amazon 公式の画像サーバーの HTTPS URL かどうか。 */
export function isAllowedAmazonImageUrl(url: string): boolean {
  if (!url || url !== url.trim() || /\s/.test(url)) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" && ALLOWED_IMAGE_HOST_RE.test(parsed.hostname)
  );
}

/** Amazon の商品 URL または短縮 URL を判定する。対象外は null。 */
export function parseAmazonUrl(url: string): ParsedAmazonUrl | null {
  if (!url || url !== url.trim() || /\s/.test(url)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  const host = parsed.hostname.toLowerCase();
  if (SHORT_HOSTS.has(host)) {
    return parsed.pathname.length > 1 ? { kind: "short" } : null;
  }
  if (!PRODUCT_HOSTS.has(host)) return null;

  const match = parsed.pathname.match(ASIN_PATH_RE);
  if (!match) return null;
  return { kind: "product", asin: match[1].toUpperCase() };
}

/**
 * 段落が「Amazon の URL を 1 行だけ貼ったもの」であればその URL を返す。
 * 文中の URL・ラベル付きリンク・リストや引用の中は変換しないため null を返す。
 */
export function amazonUrlOfParagraph(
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
      parseAmazonUrl(only.url)
    ) {
      return only.url;
    }
    return null;
  }

  if (only.type === "text" && typeof only.value === "string") {
    const trimmed = only.value.trim();
    if (parseAmazonUrl(trimmed)) return trimmed;
  }

  return null;
}

function summarizeFeatures(raw: unknown): string | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items = raw
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 2);
  if (items.length === 0) return undefined;

  const joined = items.join(" ");
  if (joined.length <= MAX_DESCRIPTION_LENGTH) return joined;
  return `${joined.slice(0, MAX_DESCRIPTION_LENGTH - 1)}…`;
}

/**
 * Creators API GetItems の応答 JSON からカード表示用の商品情報を取り出す。
 * 商品名が無い、または想定外の形であれば null。価格・在庫などの変動情報は取り出さない。
 */
export function parseGetItemsResponse(
  asin: string,
  json: unknown,
): AmazonProductData | null {
  if (!json || typeof json !== "object") return null;
  const root = json as Record<string, unknown>;
  const itemsResult = root.itemsResult;
  if (!itemsResult || typeof itemsResult !== "object") return null;
  const items = (itemsResult as Record<string, unknown>).items;
  if (!Array.isArray(items)) return null;

  const targetAsin = asin.toUpperCase();
  const matched = items.find(
    (item): item is Record<string, unknown> =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as Record<string, unknown>).asin === "string" &&
      ((item as Record<string, unknown>).asin as string).toUpperCase() ===
        targetAsin,
  );
  if (!matched) return null;

  const itemInfo = matched.itemInfo;
  if (!itemInfo || typeof itemInfo !== "object") return null;
  const titleObj = (itemInfo as Record<string, unknown>).title;
  if (!titleObj || typeof titleObj !== "object") return null;
  const rawTitle = (titleObj as Record<string, unknown>).displayValue;
  if (typeof rawTitle !== "string") return null;
  const title = rawTitle.replace(/\s+/g, " ").trim();
  if (!title) return null;

  const data: AmazonProductData = {
    asin: targetAsin,
    title,
  };

  const featuresObj = (itemInfo as Record<string, unknown>).features;
  if (featuresObj && typeof featuresObj === "object") {
    const description = summarizeFeatures(
      (featuresObj as Record<string, unknown>).displayValues,
    );
    if (description) data.description = description;
  }

  const images = matched.images;
  if (images && typeof images === "object") {
    const primary = (images as Record<string, unknown>).primary;
    if (primary && typeof primary === "object") {
      const large = (primary as Record<string, unknown>).large;
      if (large && typeof large === "object") {
        const rec = large as Record<string, unknown>;
        if (
          typeof rec.url === "string" &&
          isAllowedAmazonImageUrl(rec.url) &&
          typeof rec.width === "number" &&
          Number.isFinite(rec.width) &&
          rec.width > 0 &&
          typeof rec.height === "number" &&
          Number.isFinite(rec.height) &&
          rec.height > 0
        ) {
          data.image = {
            url: rec.url,
            width: Math.round(rec.width),
            height: Math.round(rec.height),
          };
        }
      }
    }
  }

  return data;
}

/** MDX JSX の属性 (式値やスプレッド属性も含む)。 */
export interface MdxJsxAnyAttribute {
  type: string;
  name?: string;
  value?: unknown;
}

/** 通常の mdxJsxAttribute (値は文字列または式など)。 */
export interface MdxJsxNamedAttribute {
  type: "mdxJsxAttribute";
  name: string;
  value?: unknown;
}

/** 手書きの MDX JSX 要素ノード。 */
export interface MdxJsxFlowNode extends Omit<MdastNode, "name" | "attributes"> {
  name?: string | null;
  attributes?: readonly MdxJsxAnyAttribute[];
}

const IMAGE_ATTR_NAMES = ["image", "imageWidth", "imageHeight"] as const;
const MANAGED_ATTR_NAMES = new Set<string>([
  "url",
  "asin",
  "title",
  "description",
  ...IMAGE_ATTR_NAMES,
]);

function isNamedJsxAttribute(
  attr: MdxJsxAnyAttribute,
): attr is MdxJsxNamedAttribute {
  return attr.type === "mdxJsxAttribute" && typeof attr.name === "string";
}

function buildAmazonCardAttributes(
  url: string,
  data: AmazonProductData,
  existing: readonly MdxJsxNamedAttribute[] = [],
): MdxJsxNamedAttribute[] {
  const existingByName = new Map(existing.map((attr) => [attr.name, attr]));
  const attributes: MdxJsxNamedAttribute[] = [
    existingByName.get("url") ?? {
      type: "mdxJsxAttribute",
      name: "url",
      value: url,
    },
    { type: "mdxJsxAttribute", name: "asin", value: data.asin },
    { type: "mdxJsxAttribute", name: "title", value: data.title },
  ];

  if (data.description) {
    attributes.push({
      type: "mdxJsxAttribute",
      name: "description",
      value: data.description,
    });
  } else {
    const existingDescription = existingByName.get("description");
    if (existingDescription) attributes.push(existingDescription);
  }

  if (data.image) {
    attributes.push(
      { type: "mdxJsxAttribute", name: "image", value: data.image.url },
      {
        type: "mdxJsxAttribute",
        name: "imageWidth",
        value: String(data.image.width),
      },
      {
        type: "mdxJsxAttribute",
        name: "imageHeight",
        value: String(data.image.height),
      },
    );
  } else {
    for (const name of IMAGE_ATTR_NAMES) {
      const existingAttr = existingByName.get(name);
      if (existingAttr) attributes.push(existingAttr);
    }
  }

  for (const attr of existing) {
    if (!MANAGED_ATTR_NAMES.has(attr.name)) {
      attributes.push(attr);
    }
  }

  return attributes;
}

function areAttributesEqual(
  prev: readonly MdxJsxNamedAttribute[],
  next: readonly MdxJsxNamedAttribute[],
): boolean {
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i].name !== next[i].name || prev[i].value !== next[i].value) {
      return false;
    }
  }
  return true;
}

export interface AmazonEmbedPluginOptions {
  store: AmazonStore;
  onMissing?: (info: {
    url: string;
    fileURL: URL | undefined;
  }) => void | Promise<void>;
}

/**
 * Amazon URL だけの段落を `<AmazonCard />` に置き換え、
 * 手書きの `<AmazonCard />` にもビルド時に API の値を反映する Sätteri の mdast プラグイン。
 * 取得に失敗した場合はビルドを落とさず元のノードを残す。
 */
export function amazonEmbedPlugin({
  store,
  onMissing,
}: AmazonEmbedPluginOptions) {
  return {
    name: "amazon-embed",
    async paragraph(node: MdastNode, ctx: MdastContext) {
      const parent = ctx.parent(node);
      const url = amazonUrlOfParagraph(node, parent?.type);
      if (!url) return;

      const data = await store.get(url);
      if (!data) {
        if (onMissing) {
          try {
            await onMissing({ url, fileURL: ctx.fileURL });
          } catch {
            // onMissing の失敗でビルドや dev を落とさない
          }
        }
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

      const attributes = buildAmazonCardAttributes(url, data);
      ctx.replaceNode(node, {
        type: "mdxJsxFlowElement",
        name: "AmazonCard",
        attributes: attributes as MdxJsxAttribute[],
        children: [],
      });
    },
    async mdxJsxFlowElement(node: MdxJsxFlowNode, ctx: MdastContext) {
      if (node.name !== "AmazonCard") return;
      const rawAttributes = node.attributes ?? [];
      if (!rawAttributes.every(isNamedJsxAttribute)) return;

      const urlAttr = rawAttributes.find((attr) => attr.name === "url");
      if (!urlAttr || typeof urlAttr.value !== "string") return;

      const url = urlAttr.value;
      if (!parseAmazonUrl(url)) return;

      const data = await store.get(url);
      if (!data) return;

      const attributes = buildAmazonCardAttributes(url, data, rawAttributes);
      if (areAttributesEqual(rawAttributes, attributes)) return;

      ctx.replaceNode(node as MdastNode, {
        type: "mdxJsxFlowElement",
        name: "AmazonCard",
        attributes: attributes as MdxJsxAttribute[],
        children: node.children ?? [],
      });
    },
  };
}
