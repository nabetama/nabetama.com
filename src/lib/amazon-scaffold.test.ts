// amazon-scaffold.ts の単体テスト。
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import {
  createAmazonScaffolder,
  scaffoldAmazonUrlLines,
} from "./amazon-scaffold.ts";

const URL_1 = "https://link.amazon/dummyId01";
const URL_2 = "https://www.amazon.co.jp/dp/B000000001";

describe("scaffoldAmazonUrlLines", () => {
  it("空行で挟まれた URL の行だけを AmazonCard の下書きに置き換える", () => {
    const source = [
      "---",
      'title: "テスト記事"',
      'date: "2026-01-01"',
      "---",
      "",
      "導入文です。",
      "",
      URL_1,
      "",
      "結びの文です。",
      "",
    ].join("\n");

    const result = scaffoldAmazonUrlLines(source, URL_1);
    assert.equal(result.count, 1);
    assert.equal(
      result.text,
      [
        "---",
        'title: "テスト記事"',
        'date: "2026-01-01"',
        "---",
        "",
        "導入文です。",
        "",
        "<AmazonCard",
        `  url="${URL_1}"`,
        '  title=""',
        '  image=""',
        '  description=""',
        "/>",
        "",
        "結びの文です。",
        "",
      ].join("\n"),
    );
  });

  it("フロントマター直後やファイル先頭・末尾の URL 行も置き換える", () => {
    const afterFrontmatter = [
      "---",
      'title: "テスト"',
      "---",
      URL_1,
      "",
      "本文",
    ].join("\n");
    const r1 = scaffoldAmazonUrlLines(afterFrontmatter, URL_1);
    assert.equal(r1.count, 1);
    assert.ok(r1.text.includes(`---\n<AmazonCard\n  url="${URL_1}"`));

    const onlyUrl = URL_1;
    const r2 = scaffoldAmazonUrlLines(onlyUrl, URL_1);
    assert.equal(r2.count, 1);
    assert.equal(
      r2.text,
      [
        "<AmazonCard",
        `  url="${URL_1}"`,
        '  title=""',
        '  image=""',
        '  description=""',
        "/>",
      ].join("\n"),
    );
  });

  it("フェンス付きコードブロック (``` と ~~~) の中は書き換えない", () => {
    const source = [
      "```",
      "",
      URL_1,
      "",
      "```",
      "",
      "~~~~mdx",
      "",
      URL_1,
      "",
      "~~~",
      URL_1,
      "~~~~",
      "",
      URL_1,
      "",
    ].join("\n");

    const result = scaffoldAmazonUrlLines(source, URL_1);
    assert.equal(result.count, 1);
    assert.equal(
      result.text,
      [
        "```",
        "",
        URL_1,
        "",
        "```",
        "",
        "~~~~mdx",
        "",
        URL_1,
        "",
        "~~~",
        URL_1,
        "~~~~",
        "",
        "<AmazonCard",
        `  url="${URL_1}"`,
        '  title=""',
        '  image=""',
        '  description=""',
        "/>",
        "",
      ].join("\n"),
    );
  });

  it("フロントマターの中は書き換えない", () => {
    const source = [
      "---",
      'title: "テスト"',
      "note: |",
      "",
      URL_1,
      "",
      "---",
      "",
      "本文のみ",
      "",
    ].join("\n");

    const result = scaffoldAmazonUrlLines(source, URL_1);
    assert.equal(result.count, 0);
    assert.equal(result.text, source);
  });

  it("文中の URL・リスト・引用・インデントコード・自動リンク記法は書き換えない", () => {
    const source = [
      `おすすめは ${URL_1} です。`,
      "",
      `- ${URL_1}`,
      "",
      `> ${URL_1}`,
      "",
      `    ${URL_1}`,
      "",
      `\t${URL_1}`,
      "",
      `<${URL_1}>`,
      "",
      `[${URL_1}](${URL_1})`,
      "",
    ].join("\n");

    const result = scaffoldAmazonUrlLines(source, URL_1);
    assert.equal(result.count, 0);
    assert.equal(result.text, source);
  });

  it("前後が空行でない行は書き換えない", () => {
    const source = [
      "前の行",
      URL_1,
      "",
      URL_1,
      "次の行",
      "",
      URL_1,
      URL_1,
      "",
    ].join("\n");

    const result = scaffoldAmazonUrlLines(source, URL_1);
    assert.equal(result.count, 0);
    assert.equal(result.text, source);
  });

  it("同じ URL が複数行ある場合は条件を満たす行をすべて置き換える", () => {
    const source = [URL_1, "", "間", "", URL_1, ""].join("\n");
    const result = scaffoldAmazonUrlLines(source, URL_1);
    assert.equal(result.count, 2);
    const expectedCard = [
      "<AmazonCard",
      `  url="${URL_1}"`,
      '  title=""',
      '  image=""',
      '  description=""',
      "/>",
    ].join("\n");
    assert.equal(
      result.text,
      [expectedCard, "", "間", "", expectedCard, ""].join("\n"),
    );
  });

  it("CRLF のファイルでは下書きの各行も CRLF を保ち、他行を 1 バイトも変えない", () => {
    const source = [
      "---",
      'title: "CRLF"',
      "---",
      "",
      URL_1,
      "",
      "おわり",
    ].join("\r\n");
    const result = scaffoldAmazonUrlLines(source, URL_1);
    assert.equal(result.count, 1);
    assert.equal(
      result.text,
      [
        "---",
        'title: "CRLF"',
        "---",
        "",
        "<AmazonCard",
        `  url="${URL_1}"`,
        '  title=""',
        '  image=""',
        '  description=""',
        "/>",
        "",
        "おわり",
      ].join("\r\n"),
    );
  });

  it("行頭 3 スペース以内と行末空白は許容して置き換える", () => {
    const source = `   ${URL_1}   \n`;
    const result = scaffoldAmazonUrlLines(source, URL_1);
    assert.equal(result.count, 1);
    assert.equal(
      result.text,
      [
        "<AmazonCard",
        `  url="${URL_1}"`,
        '  title=""',
        '  image=""',
        '  description=""',
        "/>",
        "",
      ].join("\n"),
    );
  });

  it("該当なし、または属性値を壊す URL なら元の文字列のまま返す", () => {
    const source = `本文\n\n${URL_2}\n`;
    assert.deepEqual(scaffoldAmazonUrlLines(source, URL_1), {
      text: source,
      count: 0,
    });
    assert.deepEqual(
      scaffoldAmazonUrlLines(
        'https://link.amazon/a"b\n',
        'https://link.amazon/a"b',
      ),
      {
        text: 'https://link.amazon/a"b\n',
        count: 0,
      },
    );
  });
});

describe("createAmazonScaffolder", () => {
  async function withTempDir(fn: (dir: string) => Promise<void>) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "amazon-scaffold-test-"));
    try {
      await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it("enabled が false ならファイルを書き換えない", async () => {
    await withTempDir(async (dir) => {
      const postPath = path.join(dir, "sample.mdx");
      const initial = `${URL_1}\n`;
      await writeFile(postPath, initial, "utf8");

      const logs: string[] = [];
      const scaffolder = createAmazonScaffolder({
        postsDir: dir,
        enabled: () => false,
        log: (m) => logs.push(m),
      });
      await scaffolder.scaffold(pathToFileURL(postPath), URL_1);

      assert.equal(await readFile(postPath, "utf8"), initial);
      assert.deepEqual(logs, []);
    });
  });

  it("postsDir の外やサブディレクトリ、.mdx 以外は書き換えない", async () => {
    await withTempDir(async (dir) => {
      const postsDir = path.join(dir, "posts");
      const subDir = path.join(postsDir, "nested");
      await mkdir(subDir, { recursive: true });

      const outsidePath = path.join(dir, "outside.mdx");
      const nestedPath = path.join(subDir, "nested.mdx");
      const mdPath = path.join(postsDir, "note.md");
      const initial = `${URL_1}\n`;
      await writeFile(outsidePath, initial, "utf8");
      await writeFile(nestedPath, initial, "utf8");
      await writeFile(mdPath, initial, "utf8");

      const scaffolder = createAmazonScaffolder({
        postsDir,
        enabled: () => true,
        log: () => {},
      });

      await scaffolder.scaffold(pathToFileURL(outsidePath), URL_1);
      await scaffolder.scaffold(pathToFileURL(nestedPath), URL_1);
      await scaffolder.scaffold(pathToFileURL(mdPath), URL_1);
      await scaffolder.scaffold(undefined, URL_1);

      assert.equal(await readFile(outsidePath, "utf8"), initial);
      assert.equal(await readFile(nestedPath, "utf8"), initial);
      assert.equal(await readFile(mdPath, "utf8"), initial);
    });
  });

  it("呼ぶ前にファイルが変わっていても、読み直した中身の対象行だけを置き換える", async () => {
    await withTempDir(async (dir) => {
      const postPath = path.join(dir, "post.mdx");
      await writeFile(postPath, `最初の文\n\n${URL_1}\n`, "utf8");

      const logs: string[] = [];
      const scaffolder = createAmazonScaffolder({
        postsDir: dir,
        enabled: () => true,
        log: (m) => logs.push(m),
      });

      // 呼び出し前にユーザーが追記した状況を模擬する
      await writeFile(postPath, `追記した文\n\n${URL_1}\n\n末尾\n`, "utf8");

      await scaffolder.scaffold(pathToFileURL(postPath), URL_1);

      const updated = await readFile(postPath, "utf8");
      assert.equal(
        updated,
        [
          "追記した文",
          "",
          "<AmazonCard",
          `  url="${URL_1}"`,
          '  title=""',
          '  image=""',
          '  description=""',
          "/>",
          "",
          "末尾",
          "",
        ].join("\n"),
      );
      assert.deepEqual(logs, [
        `[amazon-embed] post.mdx の ${URL_1} を AmazonCard の下書きに置き換えました`,
      ]);
    });
  });

  it("同じファイルに並行で複数回呼んでも壊れず一時ファイルが残らず、2 回目の同一 URL は書かない", async () => {
    await withTempDir(async (dir) => {
      const postPath = path.join(dir, "multi.mdx");
      await writeFile(postPath, `${URL_1}\n\n${URL_2}\n`, "utf8");

      const logs: string[] = [];
      const scaffolder = createAmazonScaffolder({
        postsDir: dir,
        enabled: () => true,
        log: (m) => logs.push(m),
      });

      const fileURL = pathToFileURL(postPath);
      await Promise.all([
        scaffolder.scaffold(fileURL, URL_1),
        scaffolder.scaffold(fileURL, URL_2),
        scaffolder.scaffold(fileURL, URL_1),
      ]);

      const updated = await readFile(postPath, "utf8");
      assert.equal(
        updated,
        [
          "<AmazonCard",
          `  url="${URL_1}"`,
          '  title=""',
          '  image=""',
          '  description=""',
          "/>",
          "",
          "<AmazonCard",
          `  url="${URL_2}"`,
          '  title=""',
          '  image=""',
          '  description=""',
          "/>",
          "",
        ].join("\n"),
      );

      // 2 回目の呼び出しでは書き込まれない
      let writes = 0;
      const scaffolder2 = createAmazonScaffolder({
        postsDir: dir,
        enabled: () => true,
        log: (m) => logs.push(m),
        fs: {
          readFile: (p, enc) => readFile(p, enc),
          writeFile: async (p, data, enc) => {
            writes++;
            await writeFile(p, data, enc);
          },
          rename: async () => {
            writes++;
          },
          unlink: async () => {},
        },
      });
      await scaffolder2.scaffold(fileURL, URL_1);
      assert.equal(writes, 0);

      // 一時ファイルが残っていないこと
      assert.deepEqual(await readdir(dir), ["multi.mdx"]);
      assert.equal(logs.length, 2);
    });
  });

  it("rename に失敗しても一時ファイルを削除して警告を 1 行出し、例外を投げない", async () => {
    await withTempDir(async (dir) => {
      const postPath = path.join(dir, "fail.mdx");
      const initial = `${URL_1}\n`;
      await writeFile(postPath, initial, "utf8");

      const warnings: string[] = [];
      const scaffolder = createAmazonScaffolder({
        postsDir: dir,
        enabled: () => true,
        log: () => {},
        warn: (m) => warnings.push(m),
        fs: {
          readFile: (p, enc) => readFile(p, enc),
          writeFile: (p, data, enc) => writeFile(p, data, enc),
          rename: async () => {
            throw new Error("disk full");
          },
          unlink: (p) => rm(p),
        },
      });

      await scaffolder.scaffold(pathToFileURL(postPath), URL_1);

      assert.equal(await readFile(postPath, "utf8"), initial);
      assert.deepEqual(await readdir(dir), ["fail.mdx"]);
      assert.equal(warnings.length, 1);
      assert.ok(warnings[0].includes("fail.mdx"));
      assert.ok(warnings[0].includes("disk full"));
    });
  });
});
