import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/no-bare-effect-import");

describe("t3code/no-bare-effect-import", () => {
  rule.valid(
    "allows subpath namespace imports from effect/*",
    `
      import * as Effect from "effect/Effect";
      import * as Schema from "effect/Schema";

      export const Str = Schema.String;
      export const ok = Effect.void;
    `,
  );

  rule.invalid(
    "reports named import from bare effect package",
    `import { Effect, Schema } from "effect";`,
    (output) => {
      assert.match(output, /subpaths/);
    },
  );

  rule.invalid(
    "reports type import or re-export from bare effect package",
    `export { Schema } from "effect";`,
  );
});
