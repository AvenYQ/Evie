import { defineRule } from "@oxlint/plugins";

import { unwrapExpression } from "../utils.ts";
import * as Option from "effect/Option";

const MESSAGE =
  "Import GT translation markers (T, msg, useGT, useMessages, plural, select, part) directly from gt-react, gt-react-native, or gt-i18n. Re-exporting hides strings from gt generate and deletes their catalog keys.";

const GT_PACKAGES = new Set(["gt-react", "gt-react-native", "gt-i18n"]);

const SCANNED_GT_EXPORTS = new Set([
  "T",
  "Var",
  "Plural",
  "Num",
  "Currency",
  "DateTime",
  "RelativeTime",
  "msg",
  "useGT",
  "useMessages",
  "plural",
  "select",
  "part",
]);

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Forbid re-exporting GT translation markers through local modules.",
    },
  },
  create(context) {
    const gtLocalBindings = new Set<string>();

    return {
      ImportDeclaration(node) {
        if (node.importKind === "type" || !GT_PACKAGES.has(node.source.value)) return;
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportSpecifier" && specifier.importKind !== "type") {
            const importedName =
              specifier.imported.type === "Identifier"
                ? specifier.imported.name
                : specifier.imported.value;
            if (SCANNED_GT_EXPORTS.has(importedName)) {
              gtLocalBindings.add(specifier.local.name);
            }
          } else if (specifier.type === "ImportNamespaceSpecifier") {
            gtLocalBindings.add(specifier.local.name);
          }
        }
      },
      ExportAllDeclaration(node) {
        if (node.exportKind === "type") return;
        if (GT_PACKAGES.has(node.source.value)) {
          context.report({ node, message: MESSAGE });
        }
      },
      ExportNamedDeclaration(node) {
        if (node.exportKind === "type") return;
        if (node.source !== null && GT_PACKAGES.has(node.source.value)) {
          for (const specifier of node.specifiers) {
            if (specifier.exportKind === "type") continue;
            const localName =
              specifier.local.type === "Identifier" ? specifier.local.name : specifier.local.value;
            if (SCANNED_GT_EXPORTS.has(localName)) {
              context.report({ node: specifier, message: MESSAGE });
            }
          }
          return;
        }
        if (node.source === null) {
          for (const specifier of node.specifiers) {
            if (specifier.exportKind === "type") continue;
            if (
              specifier.local.type === "Identifier" &&
              gtLocalBindings.has(specifier.local.name)
            ) {
              context.report({ node: specifier, message: MESSAGE });
            }
          }
        }
        if (node.declaration?.type === "VariableDeclaration") {
          for (const declarator of node.declaration.declarations) {
            const init = unwrapExpression(declarator.init);
            if (
              Option.isSome(init) &&
              init.value.type === "Identifier" &&
              gtLocalBindings.has(init.value.name)
            ) {
              context.report({ node: declarator, message: MESSAGE });
            }
          }
        }
      },
      ExportDefaultDeclaration(node) {
        const decl = unwrapExpression(node.declaration);
        if (
          Option.isSome(decl) &&
          decl.value.type === "Identifier" &&
          gtLocalBindings.has(decl.value.name)
        ) {
          context.report({ node, message: MESSAGE });
        }
      },
    };
  },
});
