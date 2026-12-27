import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  FileCode2Icon,
  FileTextIcon,
  GlobeIcon,
  ImageIcon,
  SparklesIcon,
} from "lucide-react";
import { use, useMemo, useState } from "react";

import {
  BrowserPreviewOpenerContext,
  FileLinkOpenerContext,
} from "../../../../apps/web/src/components/files/fileLinkOpener.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { CrystallizeDialog } from "../crystallize/CrystallizeDialog.tsx";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import {
  computeHonestReceipt,
  parseDeliveryReceipt,
  type DeliveryArtifactItem,
  type HonestReceiptEvent,
} from "./honestReceipt.ts";

export function HonestReceiptBadge(props: { readonly events: ReadonlyArray<HonestReceiptEvent> }) {
  const isZh = useIsZhLocale();
  const summary = computeHonestReceipt(props.events);
  const toneClass =
    summary.glyph === "!"
      ? "border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300"
      : summary.glyph === "✓"
        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
        : "border-border/70 bg-muted/40 text-muted-foreground";

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            data-testid="evie-honest-receipt"
            data-glyph={summary.glyph}
            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${toneClass}`}
          >
            <span>{summary.glyph}</span>
          </span>
        }
      />
      <TooltipPopup side="top">{isZh ? summary.labelZh : summary.labelEn}</TooltipPopup>
    </Tooltip>
  );
}

function ArtifactChipIcon({ kind }: { readonly kind: DeliveryArtifactItem["kind"] }) {
  const className = "size-3 shrink-0 opacity-80";
  if (kind === "html") return <GlobeIcon aria-hidden className={className} />;
  if (kind === "image") return <ImageIcon aria-hidden className={className} />;
  if (kind === "code") return <FileCode2Icon aria-hidden className={className} />;
  return <FileTextIcon aria-hidden className={className} />;
}

/**
 * Structured "Show You the Tape" delivery receipt strip:
 * surfaces clickable artifact chips + collapsible verified / unverified / skipped evidence.
 */
export function DeliveryReceiptCard(props: {
  readonly markdown: string;
  readonly threadRef?: ScopedThreadRef | undefined;
  readonly className?: string | undefined;
}) {
  const isZh = useIsZhLocale();
  const openFileLink = use(FileLinkOpenerContext);
  const customBrowserOpener = use(BrowserPreviewOpenerContext);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const receipt = useMemo(() => parseDeliveryReceipt(props.markdown), [props.markdown]);
  if (!receipt.hasTape) return null;

  const cautionCount = receipt.unverifiedItems.length + receipt.skippedItems.length;
  const hasDetails = cautionCount > 0 || receipt.verifiedItems.length > 0;

  const handleOpenArtifact = (artifact: DeliveryArtifactItem) => {
    if (props.threadRef) {
      if (artifact.kind === "html" && customBrowserOpener !== null) {
        const url = artifact.path.startsWith("/") ? `file://${artifact.path}` : artifact.path;
        customBrowserOpener({
          threadRef: props.threadRef,
          url,
          filePath: artifact.path,
        });
        return;
      }
      openFileLink(props.threadRef, artifact.path, undefined);
      return;
    }
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(artifact.path).then(() => {
        toastManager.add({
          type: "info",
          title: zhEn(isZh, "已复制文件路径", "Copied file path"),
          description: artifact.path,
        });
      });
    }
  };

  return (
    <div
      data-testid="evie-delivery-receipt"
      data-has-cautions={cautionCount > 0 ? "true" : "false"}
      className={cn(
        "mt-2.5 rounded-xl border border-border/60 bg-muted/25 px-3 py-2 text-xs",
        props.className,
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
            cautionCount > 0
              ? "bg-amber-500/14 text-amber-700 dark:text-amber-300"
              : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
          )}
        >
          {cautionCount > 0 ? (
            <AlertTriangleIcon aria-hidden className="size-3" />
          ) : (
            <CheckCircle2Icon aria-hidden className="size-3" />
          )}
          <span>
            {cautionCount > 0
              ? zhEn(
                  isZh,
                  `交付回执 · ${cautionCount} 项待核实/跳过`,
                  `Receipt · ${cautionCount} caveat${cautionCount === 1 ? "" : "s"}`,
                )
              : zhEn(isZh, "交付回执 · 证据已附", "Receipt · Evidence attached")}
          </span>
        </span>

        {receipt.artifacts.map((artifact) => (
          <button
            key={artifact.path}
            type="button"
            data-testid="evie-delivery-receipt-artifact"
            aria-label={artifact.path}
            onClick={() => handleOpenArtifact(artifact)}
            className="inline-flex max-w-52 cursor-pointer items-center gap-1 rounded-full border border-border/65 bg-background/85 px-2 py-0.5 text-[11px] font-medium text-foreground/85 transition-colors hover:border-primary/40 hover:bg-accent/60 hover:text-foreground"
          >
            <ArtifactChipIcon kind={artifact.kind} />
            <span className="truncate">{artifact.label}</span>
          </button>
        ))}

        {hasDetails ? (
          <button
            type="button"
            data-testid="evie-delivery-receipt-toggle"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((prev) => !prev)}
            className="ml-auto inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            {detailsOpen ? (
              <ChevronDownIcon aria-hidden className="size-3" />
            ) : (
              <ChevronRightIcon aria-hidden className="size-3" />
            )}
            <span>
              {cautionCount > 0
                ? zhEn(isZh, `核验与跳过 (${cautionCount})`, `Caveats (${cautionCount})`)
                : zhEn(
                    isZh,
                    `已验证 (${receipt.verifiedItems.length})`,
                    `Verified (${receipt.verifiedItems.length})`,
                  )}
            </span>
          </button>
        ) : null}
      </div>

      {detailsOpen && hasDetails ? (
        <div
          data-testid="evie-delivery-receipt-details"
          className="mt-2 space-y-1.5 border-t border-border/50 pt-2 text-[11.5px] leading-relaxed"
        >
          {receipt.verifiedItems.length > 0 ? (
            <div className="space-y-0.5">
              <div className="text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                {zhEn(isZh, "已验证项", "Verified")}
              </div>
              <ul className="space-y-0.5 pl-3 text-foreground/85">
                {receipt.verifiedItems.map((item) => (
                  <li key={item} className="list-disc">
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {receipt.unverifiedItems.length > 0 ? (
            <div className="space-y-0.5">
              <div className="text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
                {zhEn(isZh, "未核实 / 假设项", "Unverified / Assumptions")}
              </div>
              <ul className="space-y-0.5 pl-3 text-foreground/85">
                {receipt.unverifiedItems.map((item) => (
                  <li key={item} className="list-disc">
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {receipt.skippedItems.length > 0 ? (
            <div className="space-y-0.5">
              <div className="text-[10.5px] font-medium text-muted-foreground">
                {zhEn(isZh, "跳过项及原因", "Skipped & Reasons")}
              </div>
              <ul className="space-y-0.5 pl-3 text-muted-foreground">
                {receipt.skippedItems.map((item) => (
                  <li key={item} className="list-disc">
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function SubagentCrystallizeButton(props: {
  readonly environmentId: EnvironmentId;
  readonly botName: string;
  readonly reportText: string;
  readonly threadId?: ThreadId | null;
}) {
  const isZh = useIsZhLocale();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        data-testid="bot-subagent-crystallize-btn"
        onClick={() => setOpen(true)}
      >
        <SparklesIcon aria-hidden className="mr-1 size-3 text-muted-foreground" />
        {zhEn(isZh, "沉淀", "Crystallize")}
      </Button>
      {open ? (
        <CrystallizeDialog
          environmentId={props.environmentId}
          initialTitle={props.botName}
          initialBody={props.reportText.slice(0, 2000)}
          initialQuote={props.reportText.slice(0, 220)}
          threadId={props.threadId ?? null}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
