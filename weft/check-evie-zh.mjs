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

// Guard against Bot Memory colliding with RAM ("内存").
const botMemoryKey = "59de0df1afe24ffb";
if (zh[botMemoryKey] !== "记忆") {
  console.error(
    `✗ Bot 记忆词条 (${botMemoryKey}) 期望为 "记忆"，实际为 ${JSON.stringify(zh[botMemoryKey])}`,
  );
  process.exit(1);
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
