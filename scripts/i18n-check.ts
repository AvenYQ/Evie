#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot CI check; synchronous Node APIs keep it small.
// Fails when a committed GT catalog drifts from the source: keys/values differ from `gt generate`,
// OR top-level JSON key order drifts from canonical `gt generate` order (which `gt generate --check`
// misses because `util.isDeepStrictEqual` ignores key order, causing cross-branch diff noise later).
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import {
  compareCatalogAgainstSource,
  reorderCatalogToMatchSource,
} from "./lib/i18n-catalog-order.ts";

interface GtConfig {
  readonly defaultLocale: string;
  readonly locales: ReadonlyArray<string>;
  readonly files?: {
    readonly gt?: {
      readonly output?: string;
    };
  };
}

const APPS = ["apps/web", "apps/mobile", "apps/desktop"] as const;
const root = NodePath.resolve(import.meta.dirname, "..");
const fixOrder = process.argv.includes("--fix-order");
let failed = false;
let drifted = false;

const gtCliExists = (cwd: string) =>
  Effect.runPromise(
    FileSystem.FileSystem.use((fs) =>
      fs.exists(NodePath.join(cwd, "node_modules/gt/bin/main.js")),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

for (const app of APPS) {
  const appDir = NodePath.join(root, app);
  if (!(await gtCliExists(appDir))) {
    failed = true;
    console.error(
      `${app}: GT CLI is missing. Install this app's dependencies before checking catalogs.`,
    );
    continue;
  }
  const gtConfigPath = NodePath.join(appDir, "gt.config.json");
  const config = JSON.parse(NodeFS.readFileSync(gtConfigPath, "utf8")) as GtConfig;
  const outputTemplate = config.files?.gt?.output;
  if (!outputTemplate) {
    failed = true;
    console.error(`${app}: gt.config.json is missing files.gt.output`);
    continue;
  }

  const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "evie-i18n-check-"));
  try {
    const tempConfigPath = NodePath.join(tempDir, "gt.config.json");
    NodeFS.writeFileSync(
      tempConfigPath,
      JSON.stringify({
        ...config,
        locales: [],
        files: {
          gt: {
            output: NodePath.join(tempDir, "[locale].json"),
          },
        },
      }),
    );

    // The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
    const gt = NodeChildProcess.spawnSync(
      process.execPath,
      ["node_modules/gt/bin/main.js", "generate", "-c", tempConfigPath],
      { cwd: appDir, encoding: "utf8" },
    );
    const combinedOutput = `${gt.stdout}${gt.stderr}`;
    if (gt.status !== 0 || /skipped\s+\d+\s+source\s+file/i.test(combinedOutput)) {
      failed = true;
      console.error(`${app}: gt source scan failed\n${combinedOutput}`);
      continue;
    }

    const generatedSourcePath = NodePath.join(tempDir, `${config.defaultLocale}.json`);
    const expectedSource = JSON.parse(NodeFS.readFileSync(generatedSourcePath, "utf8")) as Record<
      string,
      unknown
    >;

    const allLocales = [config.defaultLocale, ...config.locales];
    for (const locale of allLocales) {
      const relCatalogPath = outputTemplate.replace("[locale]", locale);
      const absCatalogPath = NodePath.join(appDir, relCatalogPath);
      const displayPath = `${app}/${relCatalogPath}`;

      if (!NodeFS.existsSync(absCatalogPath)) {
        failed = true;
        drifted = true;
        console.error(`${displayPath}: catalog file does not exist`);
        continue;
      }

      const rawText = NodeFS.readFileSync(absCatalogPath, "utf8");
      const actualCatalog = JSON.parse(rawText) as Record<string, unknown>;
      const issues = compareCatalogAgainstSource({
        file: displayPath,
        isDefaultLocale: locale === config.defaultLocale,
        expectedSource,
        actualCatalog,
      });

      if (issues.length === 0) continue;

      const onlyOrderDrift = issues.every((issue) => issue.kind === "order-drift");
      if (fixOrder && onlyOrderDrift) {
        const reordered = reorderCatalogToMatchSource(expectedSource, actualCatalog);
        NodeFS.writeFileSync(absCatalogPath, `${JSON.stringify(reordered, null, 2)}\n`);
        console.log(`${displayPath}: normalized key order to match canonical gt generate output.`);
        continue;
      }

      failed = true;
      drifted = true;
      for (const issue of issues) {
        console.error(`${issue.file} [${issue.kind}]: ${issue.detail}`);
      }
    }
  } finally {
    NodeFS.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (failed) {
  if (drifted) {
    console.error(
      "\nRun `vp run i18n:generate` in the app (or `node scripts/i18n-check.ts --fix-order` for key-order-only drift), then translate any new keys in every locale catalog.",
    );
  }
  process.exitCode = 1;
} else {
  console.log(`i18n catalogs and canonical key order match the source in ${APPS.join(", ")}.`);
}
