import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/no-gt-reexport", { filename: "fixture.tsx" });

describe("t3code/no-gt-reexport", () => {
  rule.valid(
    "allows direct GT imports used locally",
    `
      import { T, useGT, msg } from "gt-react";

      export const LABEL = msg("Settings");
      export function Example() {
        const gt = useGT();
        return <div aria-label={gt\`Close\`}><T>Hello</T></div>;
      }
    `,
  );

  rule.valid(
    "allows runtime-only m and onLocaleChange re-exports and type-only re-exports",
    `
      export { m, onLocaleChange } from "gt-i18n";
      export type { Msg } from "gt-i18n";
    `,
  );

  rule.invalid(
    "reports direct named re-export of useGT or T from gt-react",
    `export { T, useGT } from "gt-react";`,
    (output) => {
      assert.match(output, /hides strings from gt generate/);
    },
  );

  rule.invalid("reports star re-export from gt-i18n", `export * from "gt-i18n";`);

  rule.invalid(
    "reports local import then re-export or alias of msg",
    `
      import { msg } from "gt-i18n";
      export const sharedMsg = msg;
    `,
  );
});
