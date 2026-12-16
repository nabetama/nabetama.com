import { randomBytes } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

interface SourceLine {
  content: string;
  eol: string;
}

const FRONTMATTER_DELIMITER_RE = /^---[ \t]*$/;
const BLANK_LINE_RE = /^[ \t]*$/;
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

function splitLines(source: string): SourceLine[] {
  const lines: SourceLine[] = [];
  let start = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === "\r" || ch === "\n") {
      const eol = ch === "\r" && source[i + 1] === "\n" ? "\r\n" : ch;
      lines.push({ content: source.slice(start, i), eol });
      i += eol.length - 1;
      start = i + 1;
    }
  }
  if (start < source.length) {
    lines.push({ content: source.slice(start), eol: "" });
  }
  return lines;
}

function findFrontmatterEnd(lines: readonly SourceLine[]): number {
  if (lines.length === 0 || !FRONTMATTER_DELIMITER_RE.test(lines[0].content)) {
    return -1;
  }
  for (let i = 1; i < lines.length; i++) {
    if (FRONTMATTER_DELIMITER_RE.test(lines[i].content)) {
      return i;
    }
  }
  return -1;
}

function detectDefaultEol(lines: readonly SourceLine[]): string {
  for (const line of lines) {
    if (line.eol) return line.eol;
  }
  return "\n";
}

function isUnsafeAttributeUrl(url: string): boolean {
  return !url || /["\r\n\s<>]/.test(url);
}

function formatAmazonCardDraft(url: string, eol: string): string {
  return [
    "<AmazonCard",
    `  url="${url}"`,
    '  title=""',
    '  image=""',
    '  description=""',
    "/>",
  ].join(eol);
}

function isBoundaryBefore(
  lines: readonly SourceLine[],
  index: number,
  frontmatterEnd: number,
): boolean {
  if (index === 0) return true;
  if (frontmatterEnd >= 0 && index - 1 === frontmatterEnd) return true;
  return BLANK_LINE_RE.test(lines[index - 1].content);
}

function isBoundaryAfter(lines: readonly SourceLine[], index: number): boolean {
  if (index === lines.length - 1) return true;
  return BLANK_LINE_RE.test(lines[index + 1].content);
}

/**
 * MDX ソース中の「指定された Amazon URL だけの独立した行」を
 * `<AmazonCard />` の下書きに置き換える。
 * フロントマター・フェンス付きコードブロック・インデント行・前後が空行でない行は触らない。
 */
export function scaffoldAmazonUrlLines(
  source: string,
  url: string,
): { text: string; count: number } {
  if (!source || isUnsafeAttributeUrl(url)) {
    return { text: source, count: 0 };
  }

  const lines = splitLines(source);
  const frontmatterEnd = findFrontmatterEnd(lines);
  const defaultEol = detectDefaultEol(lines);

  let fenceChar: "`" | "~" | null = null;
  let fenceLength = 0;
  let count = 0;
  const output: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (frontmatterEnd >= 0 && i <= frontmatterEnd) {
      output.push(line.content + line.eol);
      continue;
    }

    if (fenceChar !== null) {
      const closeRe = new RegExp(
        `^ {0,3}${fenceChar}{${fenceLength},}[ \\t]*$`,
      );
      if (closeRe.test(line.content)) {
        fenceChar = null;
        fenceLength = 0;
      }
      output.push(line.content + line.eol);
      continue;
    }

    const fenceOpen = line.content.match(FENCE_OPEN_RE);
    if (fenceOpen) {
      const marker = fenceOpen[1];
      const info = fenceOpen[2];
      if (marker[0] === "~" || !info.includes("`")) {
        fenceChar = marker[0] as "`" | "~";
        fenceLength = marker.length;
        output.push(line.content + line.eol);
        continue;
      }
    }

    const leading = line.content.match(/^[ \t]*/)?.[0] ?? "";
    const isIndentedCode = leading.includes("\t") || leading.length >= 4;
    const trimmed = line.content.replace(/^[ \t]+|[ \t]+$/g, "");
    if (
      !isIndentedCode &&
      trimmed === url &&
      isBoundaryBefore(lines, i, frontmatterEnd) &&
      isBoundaryAfter(lines, i)
    ) {
      const eol = line.eol || defaultEol;
      output.push(formatAmazonCardDraft(url, eol) + line.eol);
      count++;
      continue;
    }

    output.push(line.content + line.eol);
  }

  if (count === 0) {
    return { text: source, count: 0 };
  }

  return { text: output.join(""), count };
}

export interface AmazonScaffolderFs {
  readFile(filePath: string, encoding: "utf8"): Promise<string>;
  writeFile(filePath: string, data: string, encoding: "utf8"): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  unlink(filePath: string): Promise<void>;
}

export interface AmazonScaffolderOptions {
  postsDir: string;
  enabled: () => boolean;
  log?: (message: string) => void;
  warn?: (message: string) => void;
  fs?: AmazonScaffolderFs;
}

export interface AmazonScaffolder {
  scaffold(fileURL: URL | undefined, url: string): Promise<void>;
}

const DEFAULT_FS: AmazonScaffolderFs = {
  readFile: (filePath, encoding) => readFile(filePath, encoding),
  writeFile: (filePath, data, encoding) => writeFile(filePath, data, encoding),
  rename: (oldPath, newPath) => rename(oldPath, newPath),
  unlink: (filePath) => unlink(filePath),
};

/**
 * dev 中に API で取得できなかった Amazon URL 行を `<AmazonCard />` の下書きへ
 * 安全に書き換える scaffolder を作る。
 */
export function createAmazonScaffolder({
  postsDir,
  enabled,
  log = console.info,
  warn = console.warn,
  fs = DEFAULT_FS,
}: AmazonScaffolderOptions): AmazonScaffolder {
  const resolvedPostsDir = path.resolve(postsDir);
  const queues = new Map<string, Promise<void>>();

  async function rewriteFile(
    filePath: string,
    fileName: string,
    url: string,
  ): Promise<void> {
    if (!enabled()) return;

    let tmpPath: string | undefined;
    try {
      const current = await fs.readFile(filePath, "utf8");
      const { text, count } = scaffoldAmazonUrlLines(current, url);
      if (count === 0) return;

      const suffix = randomBytes(6).toString("hex");
      tmpPath = path.join(
        resolvedPostsDir,
        `.${fileName}.${process.pid}.${suffix}.tmp`,
      );
      await fs.writeFile(tmpPath, text, "utf8");
      await fs.rename(tmpPath, filePath);
      tmpPath = undefined;

      log(
        `[amazon-embed] ${fileName} の ${url} を AmazonCard の下書きに置き換えました`,
      );
    } catch (error) {
      if (tmpPath) {
        await fs.unlink(tmpPath).catch(() => {});
      }
      const reason = error instanceof Error ? error.message : String(error);
      warn(`[amazon-embed] ${fileName} の書き換えに失敗しました (${reason})`);
    }
  }

  return {
    async scaffold(fileURL: URL | undefined, url: string): Promise<void> {
      if (!enabled()) return;
      if (fileURL?.protocol !== "file:") return;

      let filePath: string;
      try {
        filePath = path.resolve(fileURLToPath(fileURL));
      } catch {
        return;
      }

      if (path.dirname(filePath) !== resolvedPostsDir) return;
      const fileName = path.basename(filePath);
      if (!fileName.endsWith(".mdx")) return;

      const prev = queues.get(filePath) ?? Promise.resolve();
      const next = prev.then(() => rewriteFile(filePath, fileName, url));
      const settled = next.catch(() => {});
      queues.set(filePath, settled);

      try {
        await next;
      } finally {
        if (queues.get(filePath) === settled) {
          queues.delete(filePath);
        }
      }
    },
  };
}
