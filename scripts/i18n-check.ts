#!/usr/bin/env node
// Fails when a committed GT catalog drifts from the source: keys/values differ from `gt generate`,
// OR top-level JSON key order drifts from canonical `gt generate` order (which `gt generate --check`
// misses because `util.isDeepStrictEqual` ignores key order, causing cross-branch diff noise later).
// Needs no GT credentials or network.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import {
  compareCatalogAgainstSource,
  reorderCatalogToMatchSource,
} from "./lib/i18n-catalog-order.ts";

const GtConfig = Schema.Struct({
  defaultLocale: Schema.String,
  locales: Schema.Array(Schema.String),
  files: Schema.optional(
    Schema.Struct({
      gt: Schema.optional(
        Schema.Struct({
          output: Schema.optional(Schema.String),
        }),
      ),
    }),
  ),
});

const decodeJsonRecord = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeGtConfig = Schema.decodeUnknownEffect(GtConfig);
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const encodeJsonPretty = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

const APPS = ["apps/web", "apps/mobile", "apps/desktop"] as const;

export const checkCatalogs = Effect.fn("i18nCheck")(function* (
  apps: ReadonlyArray<string>,
  options: { readonly fixOrder?: boolean } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const fixOrder = options.fixOrder ?? false;
  let failed = false;
  let drifted = false;

  const check = Effect.fnUntraced(function* (app: string) {
    const appDir = path.join(root, app);
    if (!(yield* fs.exists(path.join(appDir, "node_modules/gt/bin/main.js")))) {
      failed = true;
      yield* Console.error(
        `${app}: GT CLI is missing. Install this app's dependencies before checking catalogs.`,
      );
      return;
    }

    const rawConfig = yield* decodeJsonRecord(
      yield* fs.readFileString(path.join(appDir, "gt.config.json")),
    );
    const config = yield* decodeGtConfig(rawConfig);
    const outputTemplate = config.files?.gt?.output;
    if (!outputTemplate) {
      failed = true;
      yield* Console.error(`${app}: gt.config.json is missing files.gt.output`);
      return;
    }

    yield* Effect.scoped(
      Effect.gen(function* () {
        const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "evie-i18n-check-" });
        const tempConfigPath = path.join(tempDir, "gt.config.json");
        yield* fs.writeFileString(
          tempConfigPath,
          yield* encodeJson({
            ...rawConfig,
            locales: [],
            files: {
              gt: {
                output: path.join(tempDir, "[locale].json"),
              },
            },
          }),
        );

        // The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
        const gt = yield* Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(
                "node",
                ["node_modules/gt/bin/main.js", "generate", "-c", tempConfigPath],
                { cwd: appDir },
              ),
            );
            const [output, exitCode] = yield* Effect.all(
              [Stream.mkString(Stream.decodeText(handle.all)), handle.exitCode],
              { concurrency: 2 },
            );
            return { output, exitCode };
          }),
        ).pipe(Effect.result);

        if (gt._tag === "Failure") {
          failed = true;
          yield* Console.error(`${app}: GT check did not complete: ${gt.failure.message}`);
          return;
        }
        if (gt.success.exitCode !== 0 || /skipped\s+\d+\s+source\s+file/i.test(gt.success.output)) {
          failed = true;
          yield* Console.error(`${app}: gt source scan failed\n${gt.success.output}`);
          return;
        }

        const generatedSourcePath = path.join(tempDir, `${config.defaultLocale}.json`);
        const expectedSource = yield* decodeJsonRecord(
          yield* fs.readFileString(generatedSourcePath),
        );

        const allLocales = [config.defaultLocale, ...config.locales];
        for (const locale of allLocales) {
          const relCatalogPath = outputTemplate.replace("[locale]", locale);
          const absCatalogPath = path.join(appDir, relCatalogPath);
          const displayPath = `${app}/${relCatalogPath}`;

          if (!(yield* fs.exists(absCatalogPath))) {
            failed = true;
            drifted = true;
            yield* Console.error(`${displayPath}: catalog file does not exist`);
            continue;
          }

          const actualCatalog = yield* decodeJsonRecord(yield* fs.readFileString(absCatalogPath));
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
            yield* fs.writeFileString(absCatalogPath, `${yield* encodeJsonPretty(reordered)}\n`);
            yield* Console.log(
              `${displayPath}: normalized key order to match canonical gt generate output.`,
            );
            continue;
          }

          failed = true;
          drifted = true;
          for (const issue of issues) {
            yield* Console.error(`${issue.file} [${issue.kind}]: ${issue.detail}`);
          }
        }
      }),
    );
  });
  yield* Effect.forEach(new Set(apps), check, { concurrency: "unbounded", discard: true });

  if (failed) {
    if (drifted) {
      yield* Console.error(
        "\nRun `vp run i18n:generate` in the app (or `node scripts/i18n-check.ts --fix-order` for key-order-only drift), then translate any new keys in every locale catalog.",
      );
    }
    yield* Effect.sync(() => (process.exitCode = 1));
  } else {
    yield* Console.log(
      `i18n catalogs and canonical key order match the source in ${apps.join(", ")}.`,
    );
  }
});

const command = Command.make(
  "i18n-check",
  {
    fixOrder: Flag.Boolean("fix-order").pipe(
      Flag.withDescription(
        "Rewrite catalogs with key-order-only drift to match canonical gt generate order.",
      ),
      Flag.withDefault(false),
    ),
    apps: Argument.Literals("app", APPS).pipe(
      Argument.withDescription("Apps to check. Defaults to all of them."),
      Argument.variadic(),
    ),
  },
  ({ apps, fixOrder }) => checkCatalogs(apps.length > 0 ? apps : APPS, { fixOrder }),
).pipe(
  Command.withDescription(
    "Check that committed GT catalogs and canonical key order match the source.",
  ),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
