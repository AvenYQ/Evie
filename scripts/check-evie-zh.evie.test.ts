// oxlint-disable effecttsgo/node-builtin-import -- File-based fixture tests for the Evie zh translation guard.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { assert, describe, it } from "@effect/vitest";

import { findEvieZhProblems } from "./lib/evie-zh.ts";

const repoRoot = NodePath.dirname(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)));

const makeZhFixture = (options: {
  readonly botSource: string;
  readonly en: Record<string, unknown>;
  readonly zh: Record<string, unknown>;
}) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "evie-zh-check-"));
  const i18nDir = NodePath.join(root, "apps/web/src/i18n/translations");
  const botsDir = NodePath.join(root, "packages/tasks-web/src/bots");
  NodeFS.mkdirSync(i18nDir, { recursive: true });
  NodeFS.mkdirSync(botsDir, { recursive: true });

  const baseRequiredZh = {
    "59de0df1afe24ffb": "记忆",
    "5e326ef169cbb303": "专属",
    "0e8c103ab0b4ba0b": "通用沙盒（不绑定项目）",
  };
  NodeFS.writeFileSync(NodePath.join(i18nDir, "en.json"), JSON.stringify(options.en));
  NodeFS.writeFileSync(
    NodePath.join(i18nDir, "zh.json"),
    JSON.stringify({ ...baseRequiredZh, ...options.zh }),
  );
  NodeFS.writeFileSync(NodePath.join(botsDir, "SampleBotView.tsx"), options.botSource);
  try {
    return findEvieZhProblems(root);
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};

describe("check-evie-zh", () => {
  it("当前仓库全绿：Bot 纯文本、<T> 与插值模板中文翻译完整", () => {
    const report = findEvieZhProblems(repoRoot);
    assert.deepStrictEqual(report.semanticErrors, []);
    assert.deepStrictEqual(report.untranslated, []);
    assert.isTrue(report.checkedInterpolatedCount > 0);
  });

  it("负例｜抓出未翻译的插值 gt 模板数组词条", () => {
    const report = makeZhFixture({
      botSource: "export const label = (gt: any, name: string) => gt`Settings for ${{ name }}`;",
      en: { k1: ["Settings for ", ["name"]] },
      zh: { k1: ["Settings for ", ["name"]] },
    });
    assert.deepStrictEqual(report.untranslated, [
      { key: "k1", value: ["Settings for ", ["name"]] },
    ]);
  });

  it("负例｜抓出未翻译的 <T> JSX 文案与 Memory->内存错译", () => {
    const report = makeZhFixture({
      botSource: "export const View = () => <T>Create private workspace</T>;",
      en: { k2: "Create private workspace" },
      zh: {
        k2: "Create private workspace",
        "59de0df1afe24ffb": "内存",
      },
    });
    assert.deepStrictEqual(report.untranslated, [{ key: "k2", value: "Create private workspace" }]);
    assert.strictEqual(report.semanticErrors.length, 1);
  });
});
