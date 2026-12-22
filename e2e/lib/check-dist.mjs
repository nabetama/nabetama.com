#!/usr/bin/env node
// dist/ に対して静的チェック (dist-checks.mjs の D1〜D13) をすべて実行する。ブラウザは使わない。
// 問題があればチェックごとに表示し、終了コード 1 で終わる。
//
//   node e2e/lib/check-dist.mjs                 リポジトリの dist/ を見る (pnpm e2e:dist)
//   node e2e/lib/check-dist.mjs --dist <dir>    別の場所のビルド結果を見る
import { resolve } from "node:path";
import { CHECKS, loadSite, runCheck } from "./dist-checks.mjs";

const started = performance.now();
const i = process.argv.indexOf("--dist");
const dist = i === -1 ? undefined : resolve(process.argv[i + 1]);

let site;
try {
  site = loadSite({ dist });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

let failed = 0;
for (const check of CHECKS) {
  const problems = runCheck(check, site);
  console.log(`${problems.length ? "✘" : "✔"} ${check.id} ${check.title}`);
  for (const p of problems) console.log(`    ${p}`);
  if (problems.length) failed++;
}

const seconds = ((performance.now() - started) / 1000).toFixed(2);
console.log(
  `\n${site.pages.size} ページ・${CHECKS.length} チェック、${failed} 件のチェックで問題あり (${seconds} 秒)`,
);
process.exit(failed ? 1 : 0);
