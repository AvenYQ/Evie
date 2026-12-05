import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/no-tool-layer-workspace-bypass");

describe("t3code/no-tool-layer-workspace-bypass", () => {
  rule.valid(
    "allows delegating bot workspace operations to BotWorkspaceService and non-bot instructions lookup",
    `
      export function handle(name: string, projects: { getShell: (id: string) => unknown }, botWorkspaces: { createWorkspace: (input: unknown) => unknown }) {
        const instructionsProject = (id: string) => projects.getShell(id);
        switch (name) {
          case "instructions_get":
            return instructionsProject("proj-1");
          case "bot_create":
            return botWorkspaces.createWorkspace({ name: "Atlas" });
          default:
            return null;
        }
      }
    `,
  );

  rule.invalid(
    "reports calling projects.getShell inside a bot_* switch branch",
    `
      export function handle(name: string, projects: { getShell: (id: string) => unknown }) {
        switch (name) {
          case "bot_workspace_visibility":
            return projects.getShell("proj-1");
          default:
            return null;
        }
      }
    `,
    (output) => {
      assert.match(output, /BotWorkspaceService/);
    },
  );

  rule.invalid(
    "reports direct SQL or string access to bot_private_workspaces in tools",
    `
      export const query = \`INSERT INTO bot_private_workspaces (project_id) VALUES ('p1')\`;
    `,
    (output) => {
      assert.match(output, /bot_private_workspaces/);
    },
  );
});
