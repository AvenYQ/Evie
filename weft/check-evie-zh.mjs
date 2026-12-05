#!/usr/bin/env node
// Checks that Bot & Evie UI strings extracted into en.json have Chinese translations in zh.json
// and that Bot Memory never regresses to "内存" (computer RAM).
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const REPO = NodePath.resolve(import.meta.dirname, "..");
const en = JSON.parse(
  NodeFS.readFileSync(NodePath.join(REPO, "apps/web/src/i18n/translations/en.json"), "utf8"),
);
const zh = JSON.parse(
  NodeFS.readFileSync(NodePath.join(REPO, "apps/web/src/i18n/translations/zh.json"), "utf8"),
);

const ALLOW_ENGLISH = new Set(["Bot", "Bots", "Chats", "Evie", "PR", "Workers", "OK"]);

const botsDir = NodePath.join(REPO, "packages/tasks-web/src/bots");
const files = [NodePath.join(REPO, "packages/tasks-web/src/feature.tsx")];
function walk(dir) {
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.includes(".test.")) files.push(full);
  }
}
walk(botsDir);
const corpus = files.map((file) => NodeFS.readFileSync(file, "utf8")).join("\n");

// Extract literal strings inside gt`...`, gt("..."), or msg("...") in bots/feature files.
const usedLiterals = new Set();
for (const match of corpus.matchAll(/(?:gt|msg)(?:\([^)]*\))?`([^`$]+)`/g)) {
  usedLiterals.add(match[1]);
}
for (const match of corpus.matchAll(/(?:gt|msg)\(\s*"([^"]+)"\s*\)/g)) {
  usedLiterals.add(match[1]);
}

const untranslated = [];
for (const [key, value] of Object.entries(en)) {
  if (typeof value !== "string") continue;
  if (!usedLiterals.has(value) || ALLOW_ENGLISH.has(value)) continue;
  if (!/[a-zA-Z]{2,}/.test(value)) continue;
  if (zh[key] === value || typeof zh[key] !== "string" || zh[key].trim() === "") {
    untranslated.push({ key, value });
  }
}

// Guard against semantic mistranslations in Bot UI (Memory -> 内存, Private -> 私有, Sandbox).
const requiredTranslations = [
  ["59de0df1afe24ffb", "记忆", "Bot 记忆词条"],
  ["5e326ef169cbb303", "专属", "Bot 专属工作区标签"],
  ["0e8c103ab0b4ba0b", "通用沙盒（不绑定项目）", "Bot 通用沙盒选项"],
];
for (const [key, expected, label] of requiredTranslations) {
  if (zh[key] !== expected) {
    console.error(
      `✗ ${label} (${key}) 期望为 ${JSON.stringify(expected)}，实际为 ${JSON.stringify(zh[key])}`,
    );
    process.exit(1);
  }
}

if (untranslated.length > 0) {
  console.error(
    `✗ 检测到 ${untranslated.length} 条 Bot 界面中文漏翻（apps/web/src/i18n/translations/zh.json）：`,
  );
  for (const item of untranslated.slice(0, 30)) {
    console.error(`  - ${item.key}: ${JSON.stringify(item.value)}`);
  }
  process.exit(1);
}

console.log(
  `✓ check-evie-zh: ${usedLiterals.size} 条 Bot 词条中文翻译完整，记忆词条无「内存」错译。`,
);
