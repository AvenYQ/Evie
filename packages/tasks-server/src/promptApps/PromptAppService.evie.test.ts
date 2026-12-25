import { expect, it } from "@effect/vitest";
import { ProjectId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { createTempBotDir, makeBotWorkspaceHarness } from "../bots/BotWorkspaceService.testkit.ts";
import {
  PromptAppService,
  PromptAppServiceLive,
  parsePromptAppMarkdown,
  renderPromptAppTemplate,
  serializePromptAppMarkdown,
} from "./PromptAppService.ts";

it("round-trips Prompt App Markdown frontmatter and renders {{variables}}", () => {
  const md = serializePromptAppMarkdown({
    name: "PR Review Checklist",
    description: "Structured diff review",
    mode: "draft",
    botId: null,
    fields: [
      { name: "scope", label: "Scope", type: "text", required: true },
      {
        name: "focus",
        label: "Focus",
        type: "select",
        options: ["security", "perf"],
        defaultValue: "perf",
      },
    ],
    template: "Review {{scope}} with primary focus on {{focus}}.",
  });

  const parsed = parsePromptAppMarkdown({
    id: "pr-review",
    raw: md,
    scope: "global",
    projectId: null,
    filePath: "/tmp/pr-review.md",
    updatedAt: "2026-12-25T00:00:00.000Z",
  });
  expect(parsed.name).toBe("PR Review Checklist");
  expect(parsed.fields).toHaveLength(2);

  const rendered = renderPromptAppTemplate(parsed, { scope: "Bot Rooms" });
  expect(rendered.missingRequired).toEqual([]);
  expect(rendered.rendered).toBe("Review Bot Rooms with primary focus on perf.");

  const missing = renderPromptAppTemplate(parsed, {});
  expect(missing.missingRequired).toEqual(["scope"]);
});

it.effect("reads, writes, renders, and deletes global and project Prompt Apps safely on disk", () =>
  Effect.gen(function* () {
    const projectRoot = createTempBotDir("evie-prompt-app-proj-");
    const projectId = ProjectId.make("proj-pa-1");
    const harness = makeBotWorkspaceHarness({
      mode: "both",
      seedProjects: [{ id: projectId, title: "Demo Project", workspaceRoot: projectRoot }],
    });
    const layer = PromptAppServiceLive.pipe(Layer.provideMerge(harness.layer));

    yield* Effect.gen(function* () {
      const apps = yield* PromptAppService;

      const globalSaved = yield* apps.save({
        id: "release-notes",
        scope: "global",
        name: TrimmedNonEmptyString.make("Release Notes"),
        description: "Draft changelog",
        mode: "draft",
        fields: [{ name: "version", label: "Version", type: "text", required: true }],
        template: TrimmedNonEmptyString.make("Draft release notes for {{version}}"),
      });
      expect(globalSaved.scope).toBe("global");

      const projectSaved = yield* apps.save({
        id: "bug-triage",
        scope: "project",
        projectId,
        name: TrimmedNonEmptyString.make("Bug Triage"),
        description: "Triage issue",
        mode: "draft",
        fields: [{ name: "symptom", label: "Symptom", type: "textarea", required: true }],
        template: TrimmedNonEmptyString.make("Investigate symptom: {{symptom}}"),
      });
      expect(projectSaved.scope).toBe("project");
      expect(projectSaved.filePath).toContain(".evie/prompt-apps/bug-triage.md");

      const all = yield* apps.list({ projectId });
      expect(all.map((a) => a.id).toSorted()).toEqual(["bug-triage", "release-notes"]);

      const rendered = yield* apps.render({
        id: TrimmedNonEmptyString.make("release-notes"),
        scope: "global",
        values: { version: "v1.4.0" },
      });
      expect(rendered.rendered).toBe("Draft release notes for v1.4.0");

      yield* apps.remove({
        id: TrimmedNonEmptyString.make("release-notes"),
        scope: "global",
      });
      const afterDelete = yield* apps.list({ projectId });
      expect(afterDelete.map((a) => a.id)).toEqual(["bug-triage"]);
    }).pipe(Effect.provide(layer));
  }),
);
