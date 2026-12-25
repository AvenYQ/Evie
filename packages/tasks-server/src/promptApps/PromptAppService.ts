import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { ProjectId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  PROMPT_APPS_RPC_METHODS as M,
  PROMPT_APPS_RPC_NAMESPACE,
  PromptAppsRpcGroup,
  TaskAgentId,
  TaskError,
  type PromptApp,
  type PromptAppField,
  type PromptAppGetInput,
  type PromptAppListInput,
  type PromptAppRemoveInput,
  type PromptAppRenderInput,
  type PromptAppRenderResult,
  type PromptAppRunMode,
  type PromptAppSaveInput,
  type PromptAppScope,
} from "@t3tools/tasks-contracts/v1";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import {
  defineNamespacedRpcContribution,
  ProjectStoreV2,
  ServerConfig,
} from "../../../../apps/server/src/extensionApi.ts";

const GLOBAL_PROMPT_APPS_SUBDIR = "prompt-apps";
const PROJECT_PROMPT_APPS_SUBDIR = ".evie/prompt-apps";
const VALID_MODES = new Set<PromptAppRunMode>(["draft", "bot", "automation"]);
const VALID_FIELD_TYPES = new Set<PromptAppField["type"]>([
  "text",
  "textarea",
  "select",
  "number",
  "file",
]);

export function sanitizePromptAppId(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff_-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug.length > 0 ? slug : "prompt-app";
}

/**
 * Parses a Prompt App `.md` file whose YAML/JSON frontmatter block defines metadata and form fields.
 * Uses a deterministic JSON-in-frontmatter block (`fieldsJson:` or simple key-value headers) so no
 * external YAML parser dependency is required and round-trip serialization is lossless.
 */
export function parsePromptAppMarkdown(input: {
  readonly id: string;
  readonly raw: string;
  readonly scope: PromptAppScope;
  readonly projectId: ProjectId | null;
  readonly filePath: string;
  readonly updatedAt: string;
}): PromptApp {
  const normalized = input.raw.replace(/\r\n/g, "\n");
  let headerLines: string[] = [];
  let body = normalized;

  if (normalized.startsWith("---\n")) {
    const closeIdx = normalized.indexOf("\n---\n", 4);
    if (closeIdx >= 0) {
      headerLines = normalized.slice(4, closeIdx).split("\n");
      body = normalized.slice(closeIdx + 5).replace(/^\n+/, "");
    }
  }

  let name = input.id;
  let description = "";
  let icon: string | undefined;
  let mode: PromptAppRunMode = "draft";
  let botId: TaskAgentId | null = null;
  let fields: PromptAppField[] = [];

  for (const line of headerLines) {
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim();
    const rawVal = line.slice(colonIdx + 1).trim();
    const unquoted =
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
        ? rawVal.slice(1, -1)
        : rawVal;

    switch (key) {
      case "name":
        if (unquoted) name = unquoted;
        break;
      case "description":
        description = unquoted;
        break;
      case "icon":
        if (unquoted) icon = unquoted;
        break;
      case "mode":
        if (VALID_MODES.has(unquoted as PromptAppRunMode)) {
          mode = unquoted as PromptAppRunMode;
        }
        break;
      case "botId":
        if (unquoted && unquoted !== "null") {
          botId = TaskAgentId.make(unquoted);
        }
        break;
      case "fields":
        try {
          const parsed = JSON.parse(rawVal) as unknown;
          if (Array.isArray(parsed)) {
            fields = parsed.flatMap((item): PromptAppField[] => {
              if (!item || typeof item !== "object" || Array.isArray(item)) return [];
              const rec = item as Record<string, unknown>;
              const fname = typeof rec.name === "string" ? rec.name.trim() : "";
              const flabel = typeof rec.label === "string" ? rec.label.trim() : fname;
              const ftype =
                typeof rec.type === "string" &&
                VALID_FIELD_TYPES.has(rec.type as PromptAppField["type"])
                  ? (rec.type as PromptAppField["type"])
                  : "text";
              if (!/^[a-zA-Z_][a-zA-Z0-9_-]{0,47}$/.test(fname) || !flabel) return [];
              const options = Array.isArray(rec.options)
                ? rec.options
                    .filter(
                      (opt): opt is string => typeof opt === "string" && opt.trim().length > 0,
                    )
                    .map((opt) => TrimmedNonEmptyString.make(opt.trim()))
                : undefined;
              return [
                {
                  name: TrimmedNonEmptyString.make(fname),
                  label: TrimmedNonEmptyString.make(flabel),
                  type: ftype,
                  ...(rec.required === true ? { required: true } : {}),
                  ...(typeof rec.defaultValue === "string"
                    ? { defaultValue: rec.defaultValue }
                    : {}),
                  ...(typeof rec.placeholder === "string" ? { placeholder: rec.placeholder } : {}),
                  ...(options && options.length > 0 ? { options } : {}),
                },
              ];
            });
          }
        } catch {
          fields = [];
        }
        break;
    }
  }

  return {
    id: TrimmedNonEmptyString.make(input.id),
    name: TrimmedNonEmptyString.make(name),
    description,
    ...(icon ? { icon } : {}),
    scope: input.scope,
    projectId: input.projectId,
    filePath: TrimmedNonEmptyString.make(input.filePath),
    mode,
    botId,
    fields,
    template: body,
    updatedAt: input.updatedAt,
  };
}

export function serializePromptAppMarkdown(input: {
  readonly name: string;
  readonly description: string;
  readonly icon?: string | undefined;
  readonly mode: PromptAppRunMode;
  readonly botId?: string | null | undefined;
  readonly fields: ReadonlyArray<PromptAppField>;
  readonly template: string;
}): string {
  const lines: string[] = [
    "---",
    `name: ${JSON.stringify(input.name)}`,
    `description: ${JSON.stringify(input.description)}`,
    ...(input.icon ? [`icon: ${JSON.stringify(input.icon)}`] : []),
    `mode: ${input.mode}`,
    ...(input.botId ? [`botId: ${JSON.stringify(input.botId)}`] : []),
    `fields: ${JSON.stringify(input.fields)}`,
    "---",
    "",
    input.template.trimEnd(),
    "",
  ];
  return lines.join("\n");
}

/** Pure `{{var}}` renderer returning the filled prompt and any missing required field names. */
export function renderPromptAppTemplate(
  app: Pick<PromptApp, "fields" | "template" | "mode" | "botId">,
  values: Readonly<Record<string, string>>,
): PromptAppRenderResult {
  const missingRequired: string[] = [];
  const resolvedValues = new Map<string, string>();

  for (const field of app.fields) {
    const raw = values[field.name];
    const effective = raw !== undefined && raw.trim().length > 0 ? raw : (field.defaultValue ?? "");
    if (field.required && effective.trim().length === 0) {
      missingRequired.push(field.name);
    }
    resolvedValues.set(field.name, effective);
  }
  for (const [key, val] of Object.entries(values)) {
    if (!resolvedValues.has(key)) {
      resolvedValues.set(key, val);
    }
  }

  const rendered = app.template.replace(
    /\{\{\s*([a-zA-Z_][a-zA-Z0-9_-]*)\s*\}\}/g,
    (_m, key: string) => {
      return resolvedValues.get(key) ?? "";
    },
  );

  return {
    rendered: rendered.trim(),
    missingRequired,
    mode: app.mode,
    botId: app.botId ?? null,
  };
}

export interface PromptAppServiceShape {
  readonly list: (input: PromptAppListInput) => Effect.Effect<ReadonlyArray<PromptApp>, TaskError>;
  readonly get: (input: PromptAppGetInput) => Effect.Effect<PromptApp | null, TaskError>;
  readonly save: (input: PromptAppSaveInput) => Effect.Effect<PromptApp, TaskError>;
  readonly remove: (input: PromptAppRemoveInput) => Effect.Effect<void, TaskError>;
  readonly render: (input: PromptAppRenderInput) => Effect.Effect<PromptAppRenderResult, TaskError>;
}

export class PromptAppService extends Context.Service<PromptAppService, PromptAppServiceShape>()(
  "evie/PromptAppService",
) {}

const asError = (cause: unknown) =>
  cause instanceof TaskError
    ? cause
    : new TaskError({ message: "Evie couldn't read or write Prompt App files.", cause });

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const configOpt = yield* Effect.serviceOption(ServerConfig);
  const projectsOpt = yield* Effect.serviceOption(ProjectStoreV2);

  const resolveScopeDir = Effect.fn("PromptAppService.resolveScopeDir")(function* (
    scope: PromptAppScope,
    projectId: ProjectId | null | undefined,
  ) {
    if (scope === "global") {
      const baseDir = Option.isSome(configOpt) ? configOpt.value.baseDir : ".";
      return { dir: path.resolve(baseDir, GLOBAL_PROMPT_APPS_SUBDIR), projectId: null };
    }
    if (!projectId || Option.isNone(projectsOpt)) {
      return yield* new TaskError({
        message: "A project must be selected for project-scoped Prompt Apps.",
        code: "prompt_app_project_required",
      });
    }
    const shell = yield* projectsOpt.value
      .getShell(projectId)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    if (Option.isNone(shell)) {
      return yield* new TaskError({
        message: `Project '${projectId}' was not found.`,
        code: "prompt_app_project_not_found",
      });
    }
    return {
      dir: path.resolve(shell.value.workspaceRoot, PROJECT_PROMPT_APPS_SUBDIR),
      projectId,
    };
  });

  const safeAppPath = (dir: string, id: string) => {
    const cleanId = sanitizePromptAppId(id);
    const full = path.resolve(dir, `${cleanId}.md`);
    const rel = path.relative(dir, full);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      return null;
    }
    return { id: cleanId, full };
  };

  const readAppsFromDir = Effect.fn("PromptAppService.readAppsFromDir")(function* (
    dir: string,
    scope: PromptAppScope,
    projectId: ProjectId | null,
  ) {
    const exists = yield* fs.exists(dir).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return [] as ReadonlyArray<PromptApp>;
    const entries = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => []));
    const out: PromptApp[] = [];
    for (const name of entries) {
      if (!name.endsWith(".md")) continue;
      const id = name.slice(0, -3);
      const filePath = path.join(dir, name);
      const raw = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => undefined));
      if (raw === undefined) continue;
      const stat = yield* fs.stat(filePath).pipe(Effect.orElseSucceed(() => undefined));
      const mtime =
        stat && Option.isSome(stat.mtime)
          ? stat.mtime.value.toISOString()
          : new Date().toISOString();
      out.push(
        parsePromptAppMarkdown({
          id,
          raw,
          scope,
          projectId,
          filePath,
          updatedAt: mtime,
        }),
      );
    }
    return out.toSorted((a, b) => a.name.localeCompare(b.name));
  });

  const list: PromptAppServiceShape["list"] = Effect.fn("PromptAppService.list")(function* (input) {
    const globalTarget = yield* resolveScopeDir("global", null);
    const globalApps = yield* readAppsFromDir(globalTarget.dir, "global", null);
    if (!input.projectId) return globalApps;
    const projectTarget = yield* resolveScopeDir("project", input.projectId).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    if (!projectTarget) return globalApps;
    const projectApps = yield* readAppsFromDir(
      projectTarget.dir,
      "project",
      projectTarget.projectId,
    );
    return [...projectApps, ...globalApps];
  }, Effect.mapError(asError));

  const get: PromptAppServiceShape["get"] = Effect.fn("PromptAppService.get")(function* (input) {
    const target = yield* resolveScopeDir(input.scope, input.projectId);
    const resolved = safeAppPath(target.dir, input.id);
    if (!resolved) return null;
    const exists = yield* fs.exists(resolved.full).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return null;
    const raw = yield* fs.readFileString(resolved.full);
    const stat = yield* fs.stat(resolved.full).pipe(Effect.orElseSucceed(() => undefined));
    const mtime =
      stat && Option.isSome(stat.mtime) ? stat.mtime.value.toISOString() : new Date().toISOString();
    return parsePromptAppMarkdown({
      id: resolved.id,
      raw,
      scope: input.scope,
      projectId: target.projectId,
      filePath: resolved.full,
      updatedAt: mtime,
    });
  }, Effect.mapError(asError));

  const save: PromptAppServiceShape["save"] = Effect.fn("PromptAppService.save")(function* (input) {
    const target = yield* resolveScopeDir(input.scope, input.projectId);
    const resolved = safeAppPath(target.dir, input.id ?? input.name);
    if (!resolved) {
      return yield* new TaskError({ message: "Invalid Prompt App identifier." });
    }
    yield* fs.makeDirectory(target.dir, { recursive: true });
    const serialized = serializePromptAppMarkdown({
      name: input.name,
      description: input.description ?? "",
      icon: input.icon,
      mode: input.mode ?? "draft",
      botId: input.botId ?? null,
      fields: input.fields,
      template: input.template,
    });
    yield* fs.writeFileString(resolved.full, serialized);
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    return parsePromptAppMarkdown({
      id: resolved.id,
      raw: serialized,
      scope: input.scope,
      projectId: target.projectId,
      filePath: resolved.full,
      updatedAt,
    });
  }, Effect.mapError(asError));

  const remove: PromptAppServiceShape["remove"] = Effect.fn("PromptAppService.remove")(function* (
    input,
  ) {
    const target = yield* resolveScopeDir(input.scope, input.projectId);
    const resolved = safeAppPath(target.dir, input.id);
    if (!resolved) return;
    const exists = yield* fs.exists(resolved.full).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return;
    yield* fs.remove(resolved.full);
  }, Effect.mapError(asError));

  const render: PromptAppServiceShape["render"] = Effect.fn("PromptAppService.render")(function* (
    input,
  ) {
    const app = yield* get({
      id: input.id,
      scope: input.scope,
      projectId: input.projectId,
    });
    if (!app) {
      return yield* new TaskError({ message: `Prompt App '${input.id}' not found.` });
    }
    return renderPromptAppTemplate(app, input.values);
  }, Effect.mapError(asError));

  return { list, get, save, remove, render } satisfies PromptAppServiceShape;
});

export const PromptAppServiceLive = Layer.effect(PromptAppService, make);

export const PROMPT_APPS_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "evie-prompt-apps-rpc-v1",
  ownerId: "evie.tasks",
  version: 1,
  namespace: PROMPT_APPS_RPC_NAMESPACE,
  group: PromptAppsRpcGroup,
  requiredScopes: {
    [M.list]: AuthOrchestrationReadScope,
    [M.get]: AuthOrchestrationReadScope,
    [M.save]: AuthOrchestrationOperateScope,
    [M.remove]: AuthOrchestrationOperateScope,
    [M.render]: AuthOrchestrationReadScope,
  },
  handlers: () =>
    PromptAppsRpcGroup.toLayer(
      PromptAppsRpcGroup.of({
        [M.list]: (input) => Effect.flatMap(PromptAppService, (s) => s.list(input)),
        [M.get]: (input) => Effect.flatMap(PromptAppService, (s) => s.get(input)),
        [M.save]: (input) => Effect.flatMap(PromptAppService, (s) => s.save(input)),
        [M.remove]: (input) => Effect.flatMap(PromptAppService, (s) => s.remove(input)),
        [M.render]: (input) => Effect.flatMap(PromptAppService, (s) => s.render(input)),
      }),
    ),
});
