import { defineRule } from "@oxlint/plugins";

const MESSAGE =
  'Import Effect modules as namespaces from their subpaths (e.g. `import * as Effect from "effect/Effect"`), never from bare "effect".';

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: 'Forbid importing or re-exporting from the bare "effect" barrel.',
    },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        if (node.source.value === "effect") {
          context.report({ node: node.source, message: MESSAGE });
        }
      },
      ExportAllDeclaration(node) {
        if (node.source.value === "effect") {
          context.report({ node: node.source, message: MESSAGE });
        }
      },
      ExportNamedDeclaration(node) {
        if (node.source?.value === "effect") {
          context.report({ node: node.source, message: MESSAGE });
        }
      },
    };
  },
});
