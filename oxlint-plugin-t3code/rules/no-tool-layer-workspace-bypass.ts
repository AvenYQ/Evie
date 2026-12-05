import { defineRule, type ESTree } from "@oxlint/plugins";
import * as Option from "effect/Option";

import { getPropertyName, isIdentifier, unwrapExpression } from "../utils.ts";

const DIRECT_TABLE_MESSAGE =
  "Do not query or mutate `bot_private_workspaces` in the tool layer; delegate workspace persistence and visibility to `BotWorkspaceService`.";

const STORE_BYPASS_MESSAGE =
  "Do not call `ProjectStoreV2` lookup methods inside `bot_*` tool handlers; delegate workspace resolution and existence checks to `BotWorkspaceService` or `TaskToolContextResolver`.";

const FORBIDDEN_STORE_METHODS = new Set(["findActiveByWorkspaceRoot", "get", "getShell"]);
const PROJECT_STORE_IDENTIFIERS = new Set(["projects", "projectStore"]);

const isInsideBotToolSwitchCase = (node: ESTree.Node): boolean => {
  let current: ESTree.Node | null | undefined = node.parent;
  while (current) {
    if (
      current.type === "SwitchCase" &&
      current.test?.type === "Literal" &&
      typeof current.test.value === "string" &&
      current.test.value.startsWith("bot_")
    ) {
      return true;
    }
    current = current.parent;
  }
  return false;
};

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid tool-layer handlers from bypassing BotWorkspaceService via direct bot_private_workspaces SQL or ProjectStoreV2 lookups.",
    },
  },
  create(context) {
    return {
      Literal(node) {
        if (typeof node.value === "string" && node.value.includes("bot_private_workspaces")) {
          context.report({ node, message: DIRECT_TABLE_MESSAGE });
        }
      },
      TemplateElement(node) {
        if (node.value.raw.includes("bot_private_workspaces")) {
          context.report({ node, message: DIRECT_TABLE_MESSAGE });
        }
      },
      CallExpression(node) {
        if (!isInsideBotToolSwitchCase(node)) return;
        const callee = unwrapExpression(node.callee);
        if (Option.isNone(callee) || callee.value.type !== "MemberExpression") return;
        const prop = getPropertyName(callee.value.property);
        if (Option.isNone(prop) || !FORBIDDEN_STORE_METHODS.has(prop.value)) return;
        const obj = unwrapExpression(callee.value.object);
        for (const storeId of PROJECT_STORE_IDENTIFIERS) {
          if (isIdentifier(obj, storeId)) {
            context.report({ node: node.callee, message: STORE_BYPASS_MESSAGE });
            return;
          }
        }
      },
    };
  },
});
