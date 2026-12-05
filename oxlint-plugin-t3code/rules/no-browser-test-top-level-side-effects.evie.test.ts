import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const strictRule = createOxlintRuleHarness("t3code/no-browser-test-top-level-side-effects", {
  filename: "SidebarBotsSection.evie.browser.test.tsx",
});

const weftStylesheetRule = createOxlintRuleHarness(
  "t3code/no-browser-test-top-level-side-effects",
  {
    filename: "sidebarRowUnification.evie.browser.test.tsx",
    ruleOptions: [{ allowStylesheetImports: true }],
  },
);

describe("t3code/no-browser-test-top-level-side-effects", () => {
  strictRule.valid(
    "allows scoped per-test setup inside describe/it blocks",
    `
      import { describe, it } from "vite-plus/test";
      describe("Bots sidebar", () => {
        it("cleans up per test", () => {
          window.localStorage.setItem("k", "v");
        });
      });
    `,
  );

  strictRule.invalid(
    "reports top-level initializeI18n() calls in *.evie.browser.test.tsx",
    `
      import { initializeI18n } from "../i18n/initializeI18n";
      initializeI18n();
    `,
    (output) => {
      assert.match(output, /browserSetup\.ts/);
    },
  );

  strictRule.invalid(
    "reports top-level CSS imports in shared component *.evie.browser.test.tsx",
    `
      import "../index.css";
      export const x = 1;
    `,
    (output) => {
      assert.match(output, /\.css/);
    },
  );

  weftStylesheetRule.valid(
    "allows CSS imports in dedicated weft stylesheet specs when allowStylesheetImports is true",
    `
      import "../index.css";
      export const x = 1;
    `,
  );
});
