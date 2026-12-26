import type { EvieThreadRecapResult } from "@t3tools/shared/evieAssistContracts";
import { useLocale } from "gt-react";
import { HistoryIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import type { ExperimentalWebThreadAccessoryProps } from "../product/WebFeature";
import { fetchThreadRecap } from "./evieAssistClient";
import { useWeftMessages } from "./i18n";
import { saveCachedThreadRecap } from "./threadRecapStore";

export function ThreadRecapCard(props: ExperimentalWebThreadAccessoryProps) {
  const t = useWeftMessages();
  const locale = useLocale();
  const [recap, setRecap] = useState<EvieThreadRecapResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissedForThread, setDismissedForThread] = useState<string | null>(null);

  const threadKey = `${props.environmentId}:${props.threadId}`;
  if (dismissedForThread === threadKey) return null;

  const handleLoadRecap = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchThreadRecap(props.environmentId, {
        threadId: props.threadId,
        targetLocale: locale,
      });
      setRecap(res);
      saveCachedThreadRecap({
        environmentId: props.environmentId,
        threadId: props.threadId,
        locale,
        recap: res,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : t.recapTitle);
    } finally {
      setLoading(false);
    }
  };

  if (!recap && !loading && !error) {
    return (
      <div className="mx-auto flex max-w-3xl justify-end px-4 pt-1">
        <Button
          size="xs"
          variant="ghost-muted"
          data-testid="evie-thread-recap-trigger"
          onClick={() => void handleLoadRecap()}
        >
          <HistoryIcon className="mr-1 size-3" aria-hidden />
          {t.recapButton}
        </Button>
      </div>
    );
  }

  return (
    <div
      data-testid="evie-thread-recap-card"
      className="mx-auto my-2 max-w-3xl rounded-lg border border-border/70 bg-muted/30 px-3.5 py-2.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-foreground">
          <HistoryIcon className="size-3.5 text-foreground/75" aria-hidden />
          {t.recapTitle}
        </span>
        <Button
          size="xs"
          variant="ghost"
          aria-label={t.recapDismiss}
          onClick={() => {
            setRecap(null);
            setError(null);
            setDismissedForThread(threadKey);
          }}
        >
          <XIcon className="size-3.5" aria-hidden />
        </Button>
      </div>
      {loading ? (
        <p className="mt-1.5 text-muted-foreground">{t.recapLoading}</p>
      ) : error ? (
        <p className="mt-1.5 text-destructive">{error}</p>
      ) : recap ? (
        <div className="mt-1.5 space-y-1 text-foreground/90">
          {recap.summary ? (
            <p className="text-2xs font-medium text-foreground">{recap.summary}</p>
          ) : null}
          {recap.bullets.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4">
              {recap.bullets.map((bullet) => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
