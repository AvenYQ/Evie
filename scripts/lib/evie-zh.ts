// oxlint-disable effecttsgo/node-builtin-import -- Read-only Bot & Evie Chinese translation completeness guard.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface EvieZhUntranslatedItem {
  readonly key: string;
  readonly value: unknown;
}

export interface EvieZhReport {
  readonly checkedPlainCount: number;
  readonly checkedInterpolatedCount: number;
  readonly untranslated: ReadonlyArray<EvieZhUntranslatedItem>;
  readonly semanticErrors: ReadonlyArray<string>;
}

const ALLOW_ENGLISH = new Set(["Bot", "Bots", "Chats", "Evie", "PR", "Workers", "OK"]);

const REQUIRED_TRANSLATIONS: ReadonlyArray<readonly [string, string, string]> = [
  ["59de0df1afe24ffb", "记忆", "Bot 记忆词条"],
  ["5e326ef169cbb303", "专属", "Bot 专属工作区标签"],
  ["0e8c103ab0b4ba0b", "通用沙盒（不绑定项目）", "Bot 通用沙盒选项"],
];

const walkTsFiles = (dir: string, out: string[]): void => {
  if (!NodeFS.existsSync(dir)) return;
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) walkTsFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.includes(".test.")) out.push(full);
  }
};

const hasTranslatableWords = (text: string): boolean => {
  const trimmed = text.trim();
  return trimmed.length > 0 && !ALLOW_ENGLISH.has(trimmed) && /[a-zA-Z]{2,}/.test(trimmed);
};

// Parses `${{ varName }}` / `${{ varName: expr }}` templates into GT's array format:
// e.g. "Settings for ${{ name: bot.name }}" -> JSON.stringify(["Settings for ", ["name"]]).
const parseSimpleInterpolatedTemplate = (raw: string): string | null => {
  if (!raw.includes("${{")) return null;
  const parts: Array<string | readonly [string]> = [];
  let cursor = 0;
  const pattern = /\$\{\{\s*([a-zA-Z_$][\w$]*)\s*(?::[\s\S]*?)?\}\}/g;
  for (const match of raw.matchAll(pattern)) {
    const start = match.index ?? 0;
    const before = raw.slice(cursor, start);
    if (before.includes("${")) return null;
    if (before.length > 0) parts.push(before);
    const varName = match[1];
    if (!varName) return null;
    parts.push([varName]);
    cursor = start + match[0].length;
  }
  const tail = raw.slice(cursor);
  if (tail.includes("${")) return null;
  if (tail.length > 0) parts.push(tail);
  return parts.length > 0 ? JSON.stringify(parts) : null;
};

export const findEvieZhProblems = (repoRoot: string): EvieZhReport => {
  const en = JSON.parse(
    NodeFS.readFileSync(NodePath.join(repoRoot, "apps/web/src/i18n/translations/en.json"), "utf8"),
  ) as Record<string, unknown>;
  const zh = JSON.parse(
    NodeFS.readFileSync(NodePath.join(repoRoot, "apps/web/src/i18n/translations/zh.json"), "utf8"),
  ) as Record<string, unknown>;

  const files: string[] = [];
  const featureFile = NodePath.join(repoRoot, "packages/tasks-web/src/feature.tsx");
  if (NodeFS.existsSync(featureFile)) files.push(featureFile);
  walkTsFiles(NodePath.join(repoRoot, "packages/tasks-web/src/bots"), files);
  const corpus = files.map((file) => NodeFS.readFileSync(file, "utf8")).join("\n");

  const usedLiterals = new Set<string>();
  for (const match of corpus.matchAll(/(?:gt|msg)(?:\([^)]*\))?`([^`$]+)`/g)) {
    if (match[1]) usedLiterals.add(match[1]);
  }
  for (const match of corpus.matchAll(/(?:gt|msg)\(\s*"([^"]+)"\s*\)/g)) {
    if (match[1]) usedLiterals.add(match[1]);
  }
  for (const match of corpus.matchAll(/<T(?:\s[^>]*)?>([^<{]+)<\/T>/g)) {
    const text = (match[1] ?? "").replace(/\s+/g, " ").trim();
    if (text) usedLiterals.add(text);
  }

  const usedInterpolatedFingerprints = new Set<string>();
  for (const match of corpus.matchAll(/(?:gt|msg)(?:\([^)]*\))?`([^`]*\$\{[^`]*)`/g)) {
    const fp = parseSimpleInterpolatedTemplate(match[1] ?? "");
    if (fp !== null) usedInterpolatedFingerprints.add(fp);
  }

  const untranslated: EvieZhUntranslatedItem[] = [];
  for (const [key, value] of Object.entries(en)) {
    if (typeof value === "string") {
      if (!usedLiterals.has(value) || !hasTranslatableWords(value)) continue;
      const zhVal = zh[key];
      if (zhVal === value || typeof zhVal !== "string" || zhVal.trim() === "") {
        untranslated.push({ key, value });
      }
      continue;
    }
    if (Array.isArray(value)) {
      const enFp = JSON.stringify(value);
      if (!usedInterpolatedFingerprints.has(enFp)) continue;
      const staticStrings = value.filter(
        (part): part is string => typeof part === "string" && part.length > 0,
      );
      if (!staticStrings.some(hasTranslatableWords)) continue;
      const zhVal = zh[key];
      if (!Array.isArray(zhVal) || JSON.stringify(zhVal) === enFp) {
        untranslated.push({ key, value });
      }
    }
  }

  const semanticErrors: string[] = [];
  for (const [key, expected, label] of REQUIRED_TRANSLATIONS) {
    if (zh[key] !== expected) {
      semanticErrors.push(
        `${label} (${key}) 期望为 ${JSON.stringify(expected)}，实际为 ${JSON.stringify(zh[key])}`,
      );
    }
  }

  return {
    checkedPlainCount: usedLiterals.size,
    checkedInterpolatedCount: usedInterpolatedFingerprints.size,
    untranslated,
    semanticErrors,
  };
};
