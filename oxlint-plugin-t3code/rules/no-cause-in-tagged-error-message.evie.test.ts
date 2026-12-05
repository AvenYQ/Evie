import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/no-cause-in-tagged-error-message");

describe("t3code/no-cause-in-tagged-error-message", () => {
  rule.valid(
    "allows message derived from structured attributes while keeping cause field",
    `
      import * as Schema from "effect/Schema";

      export class ConfigWriteError extends Schema.TaggedError<ConfigWriteError>()(
        "ConfigWriteError",
        {
          path: Schema.String,
          cause: Schema.Defect(),
        },
      ) {
        override get message(): string {
          return \`Failed to write config at \${this.path}.\`;
        }
      }
    `,
  );

  rule.valid(
    "allows reading this.cause outside get message()",
    `
      import * as Schema from "effect/Schema";

      export class ConfigWriteError extends Schema.TaggedError<ConfigWriteError>()(
        "ConfigWriteError",
        {
          cause: Schema.Defect(),
        },
      ) {
        override get message(): string {
          return "Failed to write config.";
        }
        unwrapCause(): unknown {
          return this.cause;
        }
      }
    `,
  );

  rule.invalid(
    "reports this.cause.message inside Schema.TaggedError get message()",
    `
      import * as Schema from "effect/Schema";

      export class ConfigWriteError extends Schema.TaggedError<ConfigWriteError>()(
        "ConfigWriteError",
        {
          path: Schema.String,
          cause: Schema.Defect(),
        },
      ) {
        override get message(): string {
          const detail = this.cause instanceof Error ? this.cause.message : String(this.cause);
          return \`Failed to write \${this.path}: \${detail}\`;
        }
      }
    `,
    (output) => {
      assert.match(output, /never from this\.cause or cause\.message/);
    },
  );

  rule.invalid(
    "reports destructuring cause from this inside Schema.TaggedError get message()",
    `
      import * as Schema from "effect/Schema";

      export class SyncError extends Schema.TaggedError<SyncError>()(
        "SyncError",
        { cause: Schema.Defect() },
      ) {
        override get message(): string {
          const { cause } = this;
          return String(cause);
        }
      }
    `,
  );
});
