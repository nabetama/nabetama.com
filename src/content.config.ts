import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";
import { E2E_FIXTURES } from "./lib/e2e-fixtures.ts";

/** フロントマターの空文字 (`description: ""`) は未設定として扱う。 */
const optionalText = z
  .string()
  .nullish()
  .transform((v) => (v?.trim() ? v.trim() : undefined));

const postSchema = z.object({
  title: z.string(),
  date: z.coerce.date(),
  lastModDate: z.coerce.date().nullish(),
  description: optionalText,
  tags: z.array(z.string()).default([]),
  thumbnail: optionalText,
  /** true の記事は本番ビルドで一覧・フィード・ページのいずれにも出さない (開発サーバーでは表示する)。 */
  draft: z.boolean().default(false),
});

const posts = defineCollection({
  loader: glob({ pattern: "**/*.mdx", base: "./src/content/posts" }),
  schema: postSchema,
});

/** E2E テスト専用の記事。E2E_FIXTURES が立っていないときは何も読まない。 */
const e2ePosts = defineCollection({
  loader: E2E_FIXTURES
    ? glob({ pattern: "**/*.mdx", base: "./e2e/fixtures/content/posts" })
    : { name: "e2e-posts-disabled", load: async ({ store }) => store.clear() },
  schema: postSchema,
});

const pages = defineCollection({
  loader: glob({ pattern: "**/*.mdx", base: "./src/content/pages" }),
  schema: z.object({
    title: z.string(),
    description: optionalText,
    /** 本文の言語。省略時はサイトの言語 (ja)。 */
    lang: z.string().optional(),
  }),
});

export const collections = { posts, e2ePosts, pages };
