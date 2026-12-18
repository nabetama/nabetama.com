/**
 * E2E テスト専用の記事 (フィクスチャ) を出すかどうか。`E2E_FIXTURES=1 pnpm build` のときだけ true。
 * フィクスチャは e2e/fixtures/ にあり、id とタグ名は必ず `e2e-` で始める。
 * content.config.ts・posts.ts・astro.config.mjs はこの値だけを見る。
 */
export const E2E_FIXTURES = process.env.E2E_FIXTURES === "1";
