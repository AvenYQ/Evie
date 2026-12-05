import { defineRule, type ESTree } from "@oxlint/plugins";
import * as Option from "effect/Option";

import { getPropertyName, isIdentifier, unwrapExpression } from "../utils.ts";

const EVIE_BROWSER_TEST_FILE_PATTERN = /\.evie\.browser\.test\.[cm]?[jt]sx?$/u;
const STYLESHEET_IMPORT_PATTERN = /\.css(?:$|\?)/u;
const FORBIDDEN_TOP_LEVEL_CALLS = new Set([
  "initializeGT",
  "initializeI18n",
  "resetBotOrganizationCacheForTests",
  "setSidebarCompactForTests",
]);
const STORAGE_OBJECTS = new Set(["localStorage", "sessionStorage"]);
const GLOBAL_OBJECTS = new Set(["globalThis", "self", "window"]);

const STYLESHEET_MESSAGE =
  "Avoid top-level `.css` imports in shared `*.evie.browser.test` files; keep global stylesheet specs under `apps/web/src/weft/` so component tests stay isolated.";

const SIDE_EFFECT_CALL_MESSAGE =
  "Avoid module top-level side effects in `*.evie.browser.test` files (`test/browserSetup.ts` already calls `initializeI18n()` and clears storage; put per-test state inside `it` or `beforeEach`).";

interface RuleOptions {
  readonly allowStylesheetImports?: boolean;
}

const isAllowedStylesheetImport = (options: unknown): boolean =>
  typeof options === "object" &&
  options !== null &&
  "allowStylesheetImports" in options &&
  (options as RuleOptions).allowStylesheetImports === true;

const unwrapTopLevelCall = (node: ESTree.Expression): Option.Option<ESTree.CallExpression> => {
  const inner = node.type === "AwaitExpression" ? node.argument : node;
  const unwrapped = unwrapExpression(inner);
  return Option.isSome(unwrapped) && unwrapped.value.type === "CallExpression"
    ? Option.some(unwrapped.value)
    : Option.none();
};

const isForbiddenTopLevelCall = (call: ESTree.CallExpression): boolean => {
  const callee = unwrapExpression(call.callee);
  if (Option.isNone(callee)) return false;
  if (callee.value.type === "Identifier") {
    return FORBIDDEN_TOP_LEVEL_CALLS.has(callee.value.name);
  }
  if (callee.value.type !== "MemberExpression") return false;
  const obj = unwrapExpression(callee.value.object);
  if (Option.isNone(obj)) return false;
  if (obj.value.type === "Identifier" && STORAGE_OBJECTS.has(obj.value.name)) {
    return true;
  }
  if (obj.value.type === "MemberExpression") {
    const root = unwrapExpression(obj.value.object);
    const prop = getPropertyName(obj.value.property);
    if (
      Option.isSome(prop) &&
      STORAGE_OBJECTS.has(prop.value) &&
      Array.from(GLOBAL_OBJECTS).some((name) => isIdentifier(root, name))
    ) {
      return true;
    }
  }
  return false;
};

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow top-level global side effects and unapproved global stylesheet imports in *.evie.browser.test files.",
    },
    schema: [
      {
        type: "object",
        properties: {
          allowStylesheetImports: { type: "boolean" },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    if (!EVIE_BROWSER_TEST_FILE_PATTERN.test(context.filename)) return {};
    const allowStylesheets = isAllowedStylesheetImport(context.options[0]);

    return {
      Program(program) {
        for (const statement of program.body) {
          if (
            !allowStylesheets &&
            statement.type === "ImportDeclaration" &&
            typeof statement.source.value === "string" &&
            STYLESHEET_IMPORT_PATTERN.test(statement.source.value)
          ) {
            context.report({ node: statement.source, message: STYLESHEET_MESSAGE });
            continue;
          }
          if (statement.type !== "ExpressionStatement") continue;
          const call = unwrapTopLevelCall(statement.expression);
          if (Option.isSome(call) && isForbiddenTopLevelCall(call.value)) {
            context.report({ node: call.value.callee, message: SIDE_EFFECT_CALL_MESSAGE });
          }
        }
      },
    };
  },
});
