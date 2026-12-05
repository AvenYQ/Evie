import { defineRule, type ESTree } from "@oxlint/plugins";
import * as Option from "effect/Option";

import { getPropertyName, unwrapExpression } from "../utils.ts";

const MESSAGE =
  "Derive Schema.TaggedError message from structured attributes only, never from this.cause or cause.message.";

const TAGGED_ERROR_NAMES = new Set(["TaggedError", "TaggedErrorClass"]);

const isTaggedErrorSuperClass = (superClass: unknown): boolean => {
  let current = unwrapExpression(superClass);
  while (Option.isSome(current) && current.value.type === "CallExpression") {
    current = unwrapExpression(current.value.callee);
  }
  if (Option.isNone(current)) return false;
  if (current.value.type === "Identifier") {
    return TAGGED_ERROR_NAMES.has(current.value.name);
  }
  if (current.value.type === "MemberExpression" && !current.value.computed) {
    const prop = getPropertyName(current.value.property);
    return Option.isSome(prop) && TAGGED_ERROR_NAMES.has(prop.value);
  }
  return false;
};

const isInsideTaggedErrorMessageGetter = (node: ESTree.Node): boolean => {
  for (let current = node.parent; current; current = current.parent) {
    if (
      current.type === "MethodDefinition" &&
      current.kind === "get" &&
      !current.computed &&
      Option.getOrUndefined(getPropertyName(current.key)) === "message"
    ) {
      const classNode = current.parent?.parent;
      if (
        (classNode?.type === "ClassDeclaration" || classNode?.type === "ClassExpression") &&
        isTaggedErrorSuperClass(classNode.superClass)
      ) {
        return true;
      }
    }
  }
  return false;
};

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Forbid reading this.cause inside Schema.TaggedError message getters.",
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (node.computed) return;
        const prop = getPropertyName(node.property);
        if (Option.isNone(prop) || prop.value !== "cause") return;
        const obj = unwrapExpression(node.object);
        if (Option.isNone(obj) || obj.value.type !== "ThisExpression") return;
        if (isInsideTaggedErrorMessageGetter(node)) {
          context.report({ node, message: MESSAGE });
        }
      },
      VariableDeclarator(node) {
        if (node.id.type !== "ObjectPattern") return;
        const init = unwrapExpression(node.init);
        if (Option.isNone(init) || init.value.type !== "ThisExpression") return;
        if (!isInsideTaggedErrorMessageGetter(node)) return;
        for (const prop of node.id.properties) {
          if (
            prop.type === "Property" &&
            !prop.computed &&
            Option.getOrUndefined(getPropertyName(prop.key)) === "cause"
          ) {
            context.report({ node: prop, message: MESSAGE });
          }
        }
      },
    };
  },
});
