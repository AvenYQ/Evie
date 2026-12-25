import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { SparklesIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { CrystallizeDialog } from "../crystallize/CrystallizeDialog.tsx";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import { computeHonestReceipt, type HonestReceiptEvent } from "./honestReceipt.ts";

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
