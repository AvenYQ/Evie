import { useNavigate } from "@tanstack/react-router";
import { CameraIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { isElectron } from "../env";
import { useClientSettings } from "../hooks/useSettings";
import { useWeftMessages } from "./i18n";

const SNAPSHOTS_TIP_DISMISSED_KEY = "evie:snapshots-tip-dismissed:v1";

function readDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SNAPSHOTS_TIP_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(value: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (value) window.localStorage.setItem(SNAPSHOTS_TIP_DISMISSED_KEY, "1");
    else window.localStorage.removeItem(SNAPSHOTS_TIP_DISMISSED_KEY);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export function SnapShotsTipCard() {
  const t = useWeftMessages();
  const navigate = useNavigate();
  const clientSettings = useClientSettings();
  const [dismissed, setDismissed] = useState(readDismissed);

  if (!isElectron || clientSettings.snapShotEnabled || dismissed) {
    return null;
  }

  return (
    <div
      data-testid="evie-snapshots-tip"
      className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/35 px-3.5 py-2 text-xs text-muted-foreground"
    >
      <div className="flex min-w-0 items-center gap-2">
        <CameraIcon className="size-3.5 shrink-0 text-foreground/75" aria-hidden />
        <span className="truncate text-foreground/85">{t.snapShotsTipBody}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            void navigate({ to: "/settings/snap-shot" });
          }}
        >
          {t.snapShotsTipAction}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          aria-label={t.snapShotsTipDismiss}
          onClick={() => {
            writeDismissed(true);
            setDismissed(true);
          }}
        >
          <XIcon className="size-3.5" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
