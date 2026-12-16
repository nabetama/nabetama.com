---
name: e2e-check
description: nabetama.com をローカルでビルドし、ビルドしたサイトに E2E テストを実行して、スクリーンショット付きの HTML レポート (テストケース・シナリオ名・実施した操作・成功/失敗・想定原因・修正提案) を出す。UI やページ仕様の変更を検知し、不足しているテストを追加する。「動作確認して」「E2E を回して」「画面が壊れていないか見て」「UI を変えたのでテストして」「レポートを出して」などの依頼や、src/ 配下を変更した後の確認で使う。
---

# e2e-check

E2E 用のローカルビルド (`E2E_FIXTURES=1`。E2E 専用の記事を含む) → preview サーバー → UI 変更検知 (代表ページ) → Playwright による E2E → HTML レポート、を `pnpm e2e` 1 コマンドで実行する。
この skill では、そのレポートを読んで失敗原因を調べ、UI・仕様の変更に合わせてテストを追加し、結果をユーザーに報告する。

## 構成

| パス                            | 役割                                                                                                                                          |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `e2e/run.mjs`                   | `pnpm e2e` の本体。ビルド・サーバー起動・UI 収集・テスト実行・レポート出力を順に行う                                                          |
| `e2e/fixtures/`                 | E2E 専用の記事 (`content/posts/`) とポスト・Amazon のキャッシュ。`E2E_FIXTURES=1` のビルドにだけ出る。id とタグは `e2e-` で始める               |
| `e2e/fixtures/content/posts/e2e-catalog.mdx` | カタログ記事。サイトが対応する記法・本文の CSS・MDX コンポーネントの例をすべて載せる                                              |
| `e2e/tests/*.spec.ts`           | シナリオテスト。`test.describe` の名前がレポートの「シナリオ」、`test` の名前が「テストケース」になる                                         |
| `e2e/tests/fixtures.ts`         | `test` / `step` / `snap` / `sources` などのヘルパーと、フィクスチャ・代表ページの定数 (`CATALOG`・`REPRESENTATIVE_PATHS` など)              |
| `e2e/tests/ui-inventory.spec.ts` | ベースラインの要素が代表ページで記録どおりに見える (見えない) ことを確かめる                                                                 |
| `e2e/tests/dist.spec.ts`        | dist の静的チェック (`e2e/lib/dist-checks.mjs`) をテストとして実行する。ブラウザは使わない                                                   |
| `e2e/ui-baseline.json`          | UI インベントリのベースライン。コミットして共有する                                                                                           |
| `e2e/lib/inventory.mjs`         | テンプレートごとの代表ページ (`REPRESENTATIVES`) を PC 幅・スマホ幅で開いて UI 要素を収集し、ベースラインと比較する                           |
| `e2e/lib/dist-checks.mjs`       | ビルド後の `dist/` の全ページに対する不変条件 (h1・alt・メタ・リンク切れ・タグ・前後の記事など)。`pnpm e2e:dist` で単体実行できる (数秒)     |
| `e2e/lib/check-coverage.mjs`    | 実装の変更に対して関連テスト (`sources()` で参照しているもの) が更新されているかの判定。`pnpm e2e:check`・Stop hook・pre-push hook・CI で使う |
| `e2e/lib/diagnose.mjs`          | エラーメッセージと変更ファイルから「想定原因」「修正提案」を作るルール                                                                        |
| `e2e-report/`                   | 出力先 (git 管理外)。`index.html` がレポート、`summary.md` が Markdown のサマリ                                                               |

## 手順

### 1. 実行する

```sh
pnpm e2e                    # E2E 用のビルドから全部 (約 30 秒)
pnpm e2e --skip-build       # dist/ が E2E 用にビルド済みで最新のとき
pnpm e2e -- --grep "記事ページ"   # 一部のシナリオだけ実行 (UI 検知は行われる)
pnpm e2e:dist               # dist の静的チェックだけ (ブラウザなし。数秒)
```

Bash の timeout は 600000 にする。テストが失敗すると終了コード 1 になるが、レポートは必ず出力される。
ポートが使用中なら始めずに止まるので、`E2E_PORT=<空いているポート>` を付けて実行する。
`--skip-build` は `E2E_FIXTURES=1` でビルドした dist でないと止まる (通常の `pnpm build` の dist にはフィクスチャが無い)。

### 2. 結果を読む

`e2e-report/summary.md` を Read する。HTML は大きいので直接読まない。

- **ビルド失敗**: `e2e-report/build.json` の `log` を読み、型エラー・フロントマターのスキーマ違反・MDX 構文エラーのどれかを特定する。
- **テスト失敗**: 3 へ。
- **UI 変更あり**: 4 へ。

### 3. 失敗したテストの原因を調べる

summary.md の想定原因はエラーメッセージに対するルールベースの推定なので、必ず裏付けを取る。

1. 失敗時の画面を見る。`e2e-report/results.json` の該当テストの `screenshots[].path` と `steps[].screenshots[].path` (`e2e-report/` からの相対パス) を Read で開く。
2. テストの `annotations` の `source` にある関連ソースと、`git diff main -- <そのファイル>` を読む。
3. 次の 3 つのどれかに分類する。
   - **実装の不具合**: 実装を直す案を出す。直すかどうかはユーザーに確認する (この skill の目的は動作確認なので、勝手に実装を変えない)。
   - **意図した変更にテストが追従していない**: テストを直す。
   - **環境要因** (外部サイトの画像、タイミング依存): テストの待ち方や検証範囲を直す。
4. 分析結果を `e2e-report/analysis.json` に書き、`pnpm e2e:report` でレポートを再生成する。レポートでは「Claude による分析」としてルールベースの推定の代わりに表示される。

```json
{
  "e2e/tests/post.spec.ts › 目次バーのボタンで目次が開き、項目をタップすると見出しへ移動して閉じる": {
    "cause": [
      "src/layouts/PostLayout.astro の close() が scrollIntoView の直後にドロップダウン (高さ約 370px) を閉じるため、スクロール中にページが詰まり見出しが画面上端より上に行き過ぎる"
    ],
    "fix": [
      "close() を先に呼び、ドロップダウンが閉じてから (transitionend 後に) scrollIntoView する"
    ]
  }
}
```

キーは summary.md の `###` 見出し (`<テストファイル> › <テストケース名>`) と同じ文字列にする。

### 4. UI・仕様の変更に合わせてテストを追加する

`pnpm e2e` は UI インベントリをベースラインと比べ、差分を summary.md の「UI 変更」とレポートの「UI 変更検知」に出す。
ベースラインにある要素が消えた・見え方が変わったときは `ui-inventory.spec.ts` が失敗する。追加された要素は、ベースラインを更新すると以後 `ui-inventory.spec.ts` が見え方と開閉を確かめる。ここではそれで確かめられない操作と仕様のテストを手で追加する。

1. 差分を見る: 要素追加・要素削除・表示変化 (PC 幅/スマホ幅で見える/見えないが変わった)・head 要素の増減・ページ追加/削除。
2. インベントリに出ない仕様変更も拾う: `pnpm e2e:check` で「関連する E2E テストが更新されていない実装ファイル」を出し、それぞれの `git diff main -- <ファイル>` を読んで、文言・件数 (`slice` の範囲)・並び順・フィルタ条件・スクリプトの挙動の変更を探す。テスト更新が不要と判断した変更は、コミットに `E2E-Not-Needed: <理由>` trailer を付ける (付けないと pre-push hook と CI で止まる)。
3. 変更ごとに次を判断してテストを追加・修正する。
   - 新しいボタン・開閉 UI → 操作した結果 (開く・閉じる・遷移・表示内容) を確かめるシナリオテスト
   - 新しいページ → そのページ固有の内容 (見出し・一覧の件数や順序・パンくず) のシナリオテスト
   - 文言・リンク先の変更 → それを参照している既存テストの更新 (要素削除・表示変化の行に、参照している手書きテストの `ファイル:行` が出る)
   - 要素・ページの削除 → 参照しているテストの削除または修正
4. 追加先は対象ページに対応する既存の spec (`home` / `navigation` / `archive` / `post` / `tags` / `static-pages` / `seo` / `quality` / `tweet-embed` / `amazon-card`)。どれにも当たらなければ新しい spec を作る。
   - 新しい記法・MDX コンポーネント・本文の CSS に対応したら、カタログ記事 (`e2e/fixtures/content/posts/e2e-catalog.mdx`) に例を足し、`post.spec.ts` などで検証する。
   - 全ページ・全記事に成り立つべき条件 (h1 の数・alt・リンク切れなど) は、ブラウザを使わず `e2e/lib/dist-checks.mjs` にチェックを足す (`dist-checks.test.mjs` に単体テストも足す)。
   - 新しいページテンプレート (`src/pages/`) を足したら、`e2e/lib/inventory.mjs` の `REPRESENTATIVES` に代表ページを足す (足さないと UI 収集がエラーで止まる)。
5. `pnpm e2e --skip-build` で追加したテストが通ることを確かめる。
6. 変更が意図どおりなら `pnpm e2e --skip-build --update-baseline` でベースラインを更新する。**意図しない変更 (不具合) ならベースラインを更新しない**。更新するまで差分は毎回表示される。

### テストの書き方

```ts
import { expect, MOBILE, snap, sources, step, test } from "./fixtures";

test.describe("シナリオ名 (例: ハンバーガーメニュー (スマホ))", () => {
  test.use(MOBILE); // スマホ幅のシナリオのみ

  test(
    "テストケース名 (何をすると何が起きるかを 1 文で)",
    sources("src/components/Header.astro"), // 失敗時に変更ファイルと突き合わせる関連ソース
    async ({ page }) => {
      await step(page, "/ を開く", () => page.goto("/")); // 操作 + 終了時のスクリーンショット
      await step(page, "ハンバーガーボタンをタップする", () =>
        page.locator("#menu-toggle").click(),
      );
      await expect(page.locator("#menu-toggle")).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      await snap(page, "メニューを開いた状態"); // 任意の時点のスクリーンショット
    },
  );
});
```

- 操作は必ず `step(page, "<日本語の操作>", ...)` で包む。レポートの「実施した操作」とスクリーンショットになる。
- `sources(...)` には検証対象の実装ファイルを書く。
- 実記事を一覧から探さない。記事ページの検証はフィクスチャ (`CATALOG`・`FIXTURE_NEWER`・`FIXTURE_OLDER`・`TAG_COMMON` など) を開き、期待値を固定で書く。足りない例はフィクスチャに足す。`test.skip` で「該当する記事が無ければ飛ばす」は書かない。
- トップや一覧など実記事が並ぶページで件数・順序を確かめるときは、固定値にせず一覧や RSS から取得して突き合わせる。実記事のページへ遷移した結果は URL と `article header h1` で確かめる (本文に h1 がある記事もあるため)。
- テスト中はローカルのプレビュー以外への通信を `fixtures.ts` が止めている。外部の応答が要るテストは `page.route` で個別に返す (`tweet-embed.spec.ts` の偽の widgets.js など)。
- 開閉メニューの「閉じている」は `toBeHidden` では判定できない (opacity:0 / max-height:0 の要素は Playwright では visible 扱い)。`toHaveCSS("opacity", "0")` か `aria-expanded` で判定する。
- 外部サイト (imgur など) のリソースは検証対象にしない (テスト中は読み込まれない)。

### 5. 報告する

ユーザーには次をまとめて伝える。

- 実行結果 (テスト数・成功・失敗・UI 変更の件数) とレポートのパス `e2e-report/index.html`
- 失敗ごとに: 分類 (実装の不具合 / テストの追従漏れ / 環境要因)、原因、修正案
- 追加・修正したテストと、ベースラインを更新したかどうか

ユーザーがレポートを見たいと言ったら `open e2e-report/index.html` を実行する。

## 原因推定ルールを増やす

同じ種類の失敗が繰り返し出て、ルールベースの推定が外れる場合は `e2e/lib/diagnose.mjs` の `RULES` にルールを追加する。上から順に評価し、最初に一致したルールだけを使う。expect のエラーには必ず `Timeout: 5000ms` と `waiting for locator` が含まれるので、これらの語では判定しない。
