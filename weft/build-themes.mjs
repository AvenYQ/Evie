#!/usr/bin/env node
// Compiles weft/themes/* into apps/server/src/product/evieBundledThemes.generated.json.
// Flags: --check (verify limits & sync), --install-user (write to ~/.evie/userdata/themes), --out <dir>.

import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const MAX_CSS_CHARS = 100_000;
const SCRIPT_DIR = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const REPO_DIR = NodePath.resolve(SCRIPT_DIR, "..");
const THEMES_SRC_DIR = NodePath.join(SCRIPT_DIR, "themes");
const PARTIALS_DIR = NodePath.join(THEMES_SRC_DIR, "partials");
const BUNDLED_MANIFEST_PATH = NodePath.join(
  REPO_DIR,
  "apps",
  "server",
  "src",
  "product",
  "evieBundledThemes.generated.json",
);

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const installUser = args.includes("--install-user");
const outIdx = args.indexOf("--out");
const outDir =
  outIdx !== -1 && args[outIdx + 1]
    ? NodePath.resolve(args[outIdx + 1])
    : installUser
      ? NodePath.join(NodeOS.homedir(), ".evie", "userdata", "themes")
      : null;

const entries = NodeFS.readdirSync(THEMES_SRC_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "partials")
  .map((entry) => entry.name)
  .sort();

if (!checkOnly && outDir !== null) {
  NodeFS.mkdirSync(outDir, { recursive: true });
}

let failed = false;
const bundled = [];

for (const id of entries) {
  const dir = NodePath.join(THEMES_SRC_DIR, id);
  const meta = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, "theme.json"), "utf8"));
  const { partials = [], ...themeBase } = meta;

  const chunks = [];
  const skinCss = NodeFS.readFileSync(NodePath.join(dir, "skin.css"), "utf8").trim();
  if (skinCss) chunks.push(skinCss);

  for (const partialName of partials) {
    const partialCss = NodeFS.readFileSync(
      NodePath.join(PARTIALS_DIR, `${partialName}.css`),
      "utf8",
    ).trim();
    if (partialCss) chunks.push(partialCss);
  }

  const css = `${chunks.join("\n\n")}\n`;
  if (css.length > MAX_CSS_CHARS) {
    console.error(`✗ ${id}: CSS length ${css.length} exceeds ${MAX_CSS_CHARS} char limit`);
    failed = true;
    continue;
  }

  const output = { ...themeBase, css };
  bundled.push({ id, ...output });

  if (!checkOnly && outDir !== null) {
    NodeFS.writeFileSync(
      NodePath.join(outDir, `${id}.json`),
      `${JSON.stringify(output, null, 2)}\n`,
      "utf8",
    );
  }
  const margin = MAX_CSS_CHARS - css.length;
  console.log(
    `✓ ${id} (${themeBase.name}): ${css.length.toLocaleString()} chars (headroom: ${margin.toLocaleString()})`,
  );
}

const serializedBundle = `${JSON.stringify(bundled, null, 2)}\n`;
if (checkOnly) {
  const currentBundle = NodeFS.existsSync(BUNDLED_MANIFEST_PATH)
    ? NodeFS.readFileSync(BUNDLED_MANIFEST_PATH, "utf8")
    : null;
  if (currentBundle !== serializedBundle) {
    console.error(
      `✗ Bundled theme manifest is out of date: ${NodePath.relative(REPO_DIR, BUNDLED_MANIFEST_PATH)}`,
    );
    console.error("  Run `node weft/build-themes.mjs` to regenerate it.");
    failed = true;
  }
} else if (!failed) {
  NodeFS.mkdirSync(NodePath.dirname(BUNDLED_MANIFEST_PATH), { recursive: true });
  NodeFS.writeFileSync(BUNDLED_MANIFEST_PATH, serializedBundle, "utf8");
  console.log(
    `✓ bundled ${bundled.length} themes into ${NodePath.relative(REPO_DIR, BUNDLED_MANIFEST_PATH)}`,
  );
}

if (failed) {
  process.exit(1);
}
