import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EvieThreadResourcesResult } from "@t3tools/shared/evieAssistContracts";
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileCodeIcon,
  GlobeIcon,
  PaperclipIcon,
  RefreshCwIcon,
  ServerIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { useRightPanelStore } from "../rightPanelStore";
import type { ExperimentalWebRightPanelSurfaceProps } from "../product/WebFeature";
import { fetchThreadResources } from "./evieAssistClient";
import { useWeftMessages } from "./i18n";

export default function ThreadResourcesPanel(props: ExperimentalWebRightPanelSurfaceProps) {
  const t = useWeftMessages();
  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly data: EvieThreadResourcesResult;
  } | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);

  const fetchKey = `${props.environmentId}:${props.threadId}:${reloadSeq}`;
  const data = loaded?.key === fetchKey ? loaded.data : null;
  const loading = data === null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetches server-side thread resource extraction when the inspected thread or manual refresh key changes.
  useEffect(() => {
    let active = true;
    void fetchThreadResources(props.environmentId, { threadId: props.threadId })
      .then((res) => {
        if (!active) return;
        setLoaded({ key: fetchKey, data: res });
      })
      .catch(() => {
        if (!active) return;
        setLoaded({ key: fetchKey, data: { files: [], urls: [], attachments: [] } });
      });
    return () => {
      active = false;
    };
  }, [fetchKey, props.environmentId, props.threadId]);

  const modifiedFiles = data?.files ?? [];
  const localUrls = (data?.urls ?? []).filter((entry) => entry.kind === "local");
  const webSources = (data?.urls ?? []).filter((entry) => entry.kind === "web");
  const attachments = data?.attachments ?? [];
  const totalCount =
    modifiedFiles.length + localUrls.length + webSources.length + attachments.length;

  const openDiff = () => {
    useRightPanelStore.getState().open(scopeThreadRef(props.environmentId, props.threadId), "diff");
  };

  const copyPath = (filePath: string) => {
    void navigator.clipboard?.writeText(filePath);
    setCopiedPath(filePath);
    window.setTimeout(() => {
      setCopiedPath((prev) => (prev === filePath ? null : prev));
    }, 1500);
  };

  return (
    <div
      data-testid="evie-thread-resources-panel"
      className="flex h-full flex-col overflow-hidden bg-background text-foreground"
    >
      <div className="flex items-center justify-between border-b border-border/60 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-foreground">{t.resourcesPanelTitle}</span>
          {totalCount > 0 ? (
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
              {totalCount}
            </span>
          ) : null}
        </div>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => setReloadSeq((n) => n + 1)}
          disabled={loading}
        >
          <RefreshCwIcon className="mr-1 size-3" aria-hidden />
          {t.resourcesRefresh}
        </Button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
        {loading ? (
          <p className="text-xs text-muted-foreground">{t.resourcesLoading}</p>
        ) : totalCount === 0 ? (
          <div className="rounded-lg border border-dashed border-border/70 p-4 text-center text-xs text-muted-foreground">
            {t.resourcesEmpty}
          </div>
        ) : (
          <>
            {modifiedFiles.length > 0 ? (
              <section className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                    <FileCodeIcon className="size-3.5" aria-hidden />
                    {t.resourcesModifiedFiles} ({modifiedFiles.length})
                  </h3>
                  <Button size="xs" variant="ghost" onClick={openDiff}>
                    {t.resourcesOpenDiff}
                  </Button>
                </div>
                <ul className="space-y-1">
                  {modifiedFiles.map((file) => (
                    <li
                      key={file.path}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-card/40 px-2.5 py-1.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={openDiff}
                        className="min-w-0 flex-1 truncate text-left font-mono text-2xs text-foreground hover:underline"
                      >
                        {file.path}
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {file.additions !== undefined || file.deletions !== undefined ? (
                          <span className="font-mono text-3xs text-muted-foreground">
                            <span className="text-diff-addition">+{file.additions ?? 0}</span>{" "}
                            <span className="text-diff-deletion">-{file.deletions ?? 0}</span>
                          </span>
                        ) : null}
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={t.resourcesCopyPath}
                          onClick={() => copyPath(file.path)}
                        >
                          {copiedPath === file.path ? (
                            <CheckIcon className="size-3 text-diff-addition" aria-hidden />
                          ) : (
                            <CopyIcon className="size-3" aria-hidden />
                          )}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {localUrls.length > 0 ? (
              <section className="space-y-1.5">
                <h3 className="flex items-center gap-1.5 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                  <ServerIcon className="size-3.5" aria-hidden />
                  {t.resourcesLocalUrls} ({localUrls.length})
                </h3>
                <ul className="space-y-1">
                  {localUrls.map((item) => (
                    <li
                      key={item.url}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-card/40 px-2.5 py-1.5 text-xs"
                    >
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="min-w-0 flex-1 truncate font-mono text-2xs text-foreground hover:underline"
                      >
                        {item.url}
                      </a>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
                      >
                        {t.resourcesOpenUrl}
                        <ExternalLinkIcon className="size-3" aria-hidden />
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {webSources.length > 0 ? (
              <section className="space-y-1.5">
                <h3 className="flex items-center gap-1.5 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                  <GlobeIcon className="size-3.5" aria-hidden />
                  {t.resourcesWebSources} ({webSources.length})
                </h3>
                <ul className="space-y-1">
                  {webSources.map((source) => (
                    <li
                      key={source.url}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-card/40 px-2.5 py-1.5 text-xs"
                    >
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noreferrer"
                        className="min-w-0 flex-1 truncate text-2xs text-foreground hover:underline"
                      >
                        {source.label ?? source.url}
                      </a>
                      <ExternalLinkIcon
                        className="size-3 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {attachments.length > 0 ? (
              <section className="space-y-1.5">
                <h3 className="flex items-center gap-1.5 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                  <PaperclipIcon className="size-3.5" aria-hidden />
                  {t.resourcesAttachments} ({attachments.length})
                </h3>
                <ul className="space-y-1">
                  {attachments.map((att) => (
                    <li
                      key={att.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-card/40 px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate text-2xs text-foreground">{att.name}</span>
                      {att.mimeType ? (
                        <span className="shrink-0 font-mono text-3xs text-muted-foreground">
                          {att.mimeType}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
