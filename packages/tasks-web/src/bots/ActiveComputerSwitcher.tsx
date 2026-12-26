import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useLocation, useNavigate } from "@tanstack/react-router";

import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";
import { useSidebarComputerSelection } from "../../../../apps/web/src/sidebarComputers/sidebarComputerSelection.ts";
import {
  useSidebarComputers,
  type SidebarComputer,
} from "../../../../apps/web/src/sidebarComputers/useSidebarComputers.ts";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";

function readSearchEnvironment(search: Record<string, unknown> | undefined): EnvironmentId | null {
  const value = search?.environment;
  return typeof value === "string" && value.length > 0 ? EnvironmentId.make(value) : null;
}

/**
 * Resolves the active computer for Evie feature pages (`/rooms`, `/prompt-apps`) by honoring:
 * 1. Explicit `?environment=<id>` in the URL (when present and valid),
 * 2. The computer currently focused in the sidebar,
 * 3. Fallback to this computer (`primaryEnvId`).
 */
export function useActiveFeatureEnvironment(splat: "rooms" | "prompt-apps") {
  const navigate = useNavigate();
  const search = useLocation({
    select: (location) => location.search as Record<string, unknown> | undefined,
  });
  const primaryEnvId = usePrimaryEnvironmentId();
  const selection = useSidebarComputerSelection();
  const computers = useSidebarComputers(selection.computerIds);

  const searchEnvId = readSearchEnvironment(search);
  const validSearchEnv =
    searchEnvId !== null &&
    (selection.computerIds.length === 0 || selection.computerIds.includes(searchEnvId))
      ? searchEnvId
      : null;

  const sidebarEnv =
    selection.shown && selection.choice !== "all" ? selection.choice : primaryEnvId;
  const activeEnvId = validSearchEnv ?? sidebarEnv ?? primaryEnvId;
  const activeComputer = computers.find((c) => c.environmentId === activeEnvId) ?? null;

  const setEnvironment = (nextEnvId: EnvironmentId) => {
    void navigate({
      to: "/$",
      params: { _splat: splat },
      search: { environment: nextEnvId } as never,
      replace: true,
    });
  };

  return {
    activeEnvId,
    activeComputer,
    computers,
    setEnvironment,
  };
}

export function ComputerSwitcherPill({
  computers,
  activeEnvId,
  onChange,
}: {
  readonly computers: ReadonlyArray<SidebarComputer>;
  readonly activeEnvId: EnvironmentId;
  readonly onChange: (nextEnvId: EnvironmentId) => void;
}) {
  const isZh = useIsZhLocale();
  if (computers.length < 2) return null;

  return (
    <div
      role="tablist"
      aria-label={zhEn(isZh, "切换设备", "Switch computer")}
      data-testid="feature-computer-switcher"
      className="inline-flex items-center gap-0.5 rounded-lg border border-border/70 bg-muted/45 p-0.5 [-webkit-app-region:no-drag]"
    >
      {computers.map((computer) => {
        const selected = computer.environmentId === activeEnvId;
        const offline = computer.status === "offline";
        return (
          <button
            key={computer.environmentId}
            type="button"
            role="tab"
            aria-selected={selected}
            data-testid={`feature-computer-tab-${computer.environmentId}`}
            onClick={() => onChange(computer.environmentId)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
              selected
                ? "bg-background text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <span
              aria-hidden
              className={`size-1.5 rounded-full ${
                offline
                  ? "bg-muted-foreground/40"
                  : computer.status === "online"
                    ? "bg-emerald-500"
                    : "bg-amber-500"
              }`}
            />
            <span className="max-w-28 truncate">{computer.name}</span>
          </button>
        );
      })}
    </div>
  );
}
