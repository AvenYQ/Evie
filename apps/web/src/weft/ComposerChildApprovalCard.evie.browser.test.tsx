import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import "./weft.css";

import { initializeI18n } from "../i18n/initializeI18n";
import type { PendingApproval } from "../session-logic";
import { render } from "../../test/render";
import { ComposerApprovalCard } from "./ComposerApprovalCard";
import { ComposerChildApprovalCard } from "./ComposerChildApprovalCard";

initializeI18n();

const parentApproval: PendingApproval = {
  requestId: RuntimeRequestId.make("req-parent"),
  requestKind: "command",
  createdAt: "2026-12-05T11:45:00.000Z",
  detail: "pnpm --filter t3-code-web exec vp test run",
  reason: "运行当前会话的回归验证命令。",
  responseCapability: "live",
  options: [
    { decision: "accept", label: "Allow once" },
    { decision: "acceptForSession", label: "Allow for this session" },
    { decision: "decline", label: "Deny" },
  ],
};

const childEntryPrimary: ChildThreadApproval = {
  thread: {
    environmentId: EnvironmentId.make("mac-mini-env"),
    threadId: ThreadId.make("child-publish-thread"),
  },
  title: "Merge Bot polish + mobile fix and publish Evie nightly release on Mac mini",
  approval: {
    requestId: RuntimeRequestId.make("req-child-1"),
    requestKind: "command",
    createdAt: "2026-12-05T11:45:26.000Z",
    detail: "./weft/publish.sh --no-sync",
    reason: "子智能体需要在宿主机执行发版门禁、打包并推送到 GitHub Releases。",
    responseCapability: "live",
    options: [
      { decision: "accept", label: "Allow once" },
      { decision: "acceptForSession", label: "Allow for this session" },
      { decision: "decline", label: "Deny" },
    ],
  },
};

const childEntrySecondary: ChildThreadApproval = {
  thread: {
    environmentId: EnvironmentId.make("mac-mini-env"),
    threadId: ThreadId.make("child-audit-thread"),
  },
  title: "历局·徐光启 · Evie 文本审计验证",
  approval: {
    requestId: RuntimeRequestId.make("req-child-2"),
    requestKind: "file-change",
    createdAt: "2026-12-05T11:46:00.000Z",
    detail: "apps/web/src/weft/ComposerChildApprovalCard.tsx",
    responseCapability: "live",
  },
};

it("renders subagent approval on the calm theme surface with distinct delegation header and outlined keycap in Chinese", async () => {
  await page.viewport(820, 820);
  document.documentElement.classList.add("dark");

  const onRespondChild = vi.fn(async () => undefined);
  const onOpenThread = vi.fn();
  const onSelectChild = vi.fn();

  try {
    await using screen = await render(
      <div
        style={{
          width: 760,
          ["--chat-composer-drawer-inset" as string]: "10px",
        }}
        className="flex flex-col gap-6 bg-background p-6 text-foreground"
      >
        <div className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">普通审批面板（对比基线）</p>
          <ComposerApprovalCard
            approval={parentApproval}
            remainingCount={0}
            isResponding={false}
            disabled
            onDeclineWithFeedback={vi.fn()}
            onRespondToApproval={vi.fn(async () => undefined)}
          />
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">子智能体审批面板（主题协调版）</p>
          <ComposerChildApprovalCard
            entry={childEntryPrimary}
            remainingCount={1}
            disabled={false}
            suppressShortcuts={false}
            onRespondToApproval={onRespondChild}
            onOpenThread={onOpenThread}
            switcher={{
              entries: [childEntryPrimary, childEntrySecondary],
              activeIndex: 0,
              onSelect: onSelectChild,
            }}
          />
        </div>
      </div>,
      { locale: "zh" },
    );

    const regularCard = screen.container.querySelector('[data-weft-approval-card="live"]');
    const childCard = screen.container.querySelector('[data-weft-child-approval-card="live"]');
    expect(regularCard?.getAttribute("data-composer-banner-surface")).toBe("attached");
    expect(childCard?.getAttribute("data-composer-banner-surface")).toBe("detached");
    expect(childCard?.querySelector("[data-weft-child-approval-dot]")).not.toBeNull();

    await expect.element(page.getByText("子智能体", { exact: true })).toBeVisible();
    await expect.element(page.getByText("允许该子智能体运行这个命令吗？")).toBeVisible();
    await expect.element(page.getByText("./weft/publish.sh --no-sync")).toBeVisible();
    await expect.element(page.getByText("后面还有 1 项")).toBeVisible();

    const childButtons = Array.from(
      childCard?.querySelectorAll("button[data-choice-index]") ?? [],
    ).map((btn) => btn.textContent);
    expect(childButtons).toEqual(["1允许本次", "2本会话中都允许", "3拒绝Esc"]);

    await screen.getByRole("button", { name: "查看子会话" }).click();
    expect(onOpenThread).toHaveBeenCalledWith(
      childEntryPrimary.thread.threadId,
      childEntryPrimary.thread.environmentId,
    );

    await screen.getByRole("button", { name: /历局·徐光启/ }).click();
    expect(onSelectChild).toHaveBeenCalledWith(1);

    await userEvent.keyboard("1");
    expect(onRespondChild).toHaveBeenCalledWith(childEntryPrimary.approval.requestId, "accept");
  } finally {
    document.documentElement.classList.remove("dark");
  }
});

it("suppresses digit shortcuts when a parent prompt owns focus and surfaces submission errors", async () => {
  const onRespond = vi
    .fn()
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Mac mini offline"))))
    .mockResolvedValueOnce(AsyncResult.success(undefined));

  await using screen = await render(
    <ComposerChildApprovalCard
      entry={childEntryPrimary}
      remainingCount={0}
      disabled={false}
      suppressShortcuts
      onRespondToApproval={onRespond}
    />,
    { locale: "en" },
  );

  await userEvent.keyboard("1");
  expect(onRespond).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "Allow once", exact: true }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Mac mini offline");

  await screen.getByRole("button", { name: "Allow once", exact: true }).click();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});
