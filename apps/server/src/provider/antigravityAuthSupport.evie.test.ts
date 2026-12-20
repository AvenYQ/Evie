import { describe, expect, it } from "@effect/vitest";

import {
  antigravityUsageEnvironment,
  buildAntigravityAcpSpawnInput,
  type AntigravityProfile,
} from "./antigravityAuthSupport.ts";

describe("Evie Antigravity file token storage", () => {
  const profile: AntigravityProfile = {
    platform: "darwin",
    geminiHome: "/evie/userdata/providers/antigravity/profile",
    acpDirectory: "/evie/userdata/providers/antigravity/profile/antigravity-acp",
    tokenPath: "/evie/userdata/providers/antigravity/profile/antigravity-acp/acp_token.json",
    browserCommand: "managed-browser-helper",
  };

  it("forces file token storage for personal Google sign-in and usage probes so macOS skips the shared keychain", () => {
    const baseEnv = {
      HOME: "/Users/dev",
      PATH: "/usr/bin",
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "0",
    };

    const personalSpawn = buildAntigravityAcpSpawnInput({
      installation: { executablePath: "/usr/bin/agy" },
      profile,
      cwd: "/project",
      baseEnv,
      auth: { authMethod: "oauth-personal", apiKey: "", gcpProject: "", gcpLocation: "" },
    });
    expect(
      personalSpawn.env?.AGY_CLI_FORCE_FILE_TOKEN_STORAGE,
      "Restore AGY_CLI_FORCE_FILE_TOKEN_STORAGE='1' in antigravityEnvironment() so macOS agy writes antigravity-oauth-token instead of Login Keychain.",
    ).toBe("1");

    const usageEnv = antigravityUsageEnvironment("darwin", baseEnv, "/evie/usage-home", undefined);
    expect(
      usageEnv.AGY_CLI_FORCE_FILE_TOKEN_STORAGE,
      "Restore AGY_CLI_FORCE_FILE_TOKEN_STORAGE='1' in antigravityUsageEnvironment() so `agy usage --json` reads the copied token file instead of Login Keychain.",
    ).toBe("1");

    const businessSpawn = buildAntigravityAcpSpawnInput({
      installation: { executablePath: "/usr/bin/agy" },
      profile,
      cwd: "/project",
      baseEnv,
      auth: {
        authMethod: "oauth-business",
        apiKey: "",
        gcpProject: "proj",
        gcpLocation: "us-central1",
      },
    });
    expect(
      businessSpawn.env?.AGY_CLI_FORCE_FILE_TOKEN_STORAGE,
      "Keep AGY_CLI_FORCE_FILE_TOKEN_STORAGE in removedEnvironmentKeys so ambient overrides cannot leak into other auth methods.",
    ).toBeUndefined();
  });
});
