import {
  AuthEnvironmentMaintainScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { assert, describe, it } from "@effect/vitest";

import { requiredScopeForRpcMethod } from "./RpcAuthorization.ts";

describe("requiredScopeForRpcMethod", () => {
  it("feature 登记了核心方法名，也不能改掉核心方法的 scope", () => {
    const contributedScopes = new Map([
      [WS_METHODS.serverGetConfig, AuthEnvironmentMaintainScope],
      [WS_METHODS.projectsMutate, AuthOrchestrationReadScope],
    ]);

    assert.strictEqual(
      requiredScopeForRpcMethod(WS_METHODS.serverGetConfig, contributedScopes),
      AuthOrchestrationReadScope,
    );
    assert.strictEqual(
      requiredScopeForRpcMethod(WS_METHODS.projectsMutate, contributedScopes),
      AuthOrchestrationOperateScope,
    );
  });

  it("非核心方法用 feature 贡献的 scope", () => {
    const contributedScopes = new Map([["evie.test.read", AuthOrchestrationReadScope]]);

    assert.strictEqual(
      requiredScopeForRpcMethod("evie.test.read", contributedScopes),
      AuthOrchestrationReadScope,
    );
  });

  it("既不是核心方法也没有贡献 scope 时报错", () => {
    assert.throws(
      () => requiredScopeForRpcMethod("evie.test.unknown"),
      /has no declared authorization scope/,
    );
  });
});
