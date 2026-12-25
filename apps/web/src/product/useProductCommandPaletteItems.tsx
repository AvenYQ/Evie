import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { CompassIcon } from "lucide-react";

import { type CommandPaletteActionItem, ITEM_ICON_CLASS } from "~/components/CommandPalette.logic";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useThreadRouteTarget } from "~/hooks/useThreadRouteTarget";
import { useRightPanelStore } from "~/rightPanelStore";
import type { ThreadRouteTarget } from "~/threadRoutes";
import { WEB_PRODUCT } from "./productEntry";
import { useShownProductRightPanelSurfaces } from "./ProductSlots";
import { useEvieExtraCommandPaletteItems } from "../weft/evieCommandPaletteItems";

/** The chat whose panel opens: a saved thread, or a new thread's draft, as the panel menu does. */
function chatRef(target: ThreadRouteTarget): ScopedThreadRef | null {
  if (target.kind !== "draft") return target.threadRef;
  const draft = useComposerDraftStore.getState().getDraftSession(target.draftId);
  return draft ? (draft.promotedTo ?? scopeThreadRef(draft.environmentId, draft.threadId)) : null;
}

/**
 * Command palette items contributed by registered web features:
 * - top-level feature navigation routes (e.g. Tasks `/tasks`, Workers `/workers`)
 * - right-panel feature surfaces beside the active thread (e.g. Tasks / My tasks / Worker tasks)
 */
export function useProductCommandPaletteItems(): CommandPaletteActionItem[] {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const target = useThreadRouteTarget();
  const surfaces = useShownProductRightPanelSurfaces();

  const navigationItems: CommandPaletteActionItem[] = WEB_PRODUCT.navigation.map((item) => {
    const label = m(item.label);
    const Icon = item.icon ?? CompassIcon;
    return {
      kind: "action",
      value: `action:product-nav:${item.id}`,
      searchTerms: [label, item.id, item.path, "open"],
      title: gt`Open ${{ label }}`,
      icon: <Icon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/$", params: { _splat: item.path.slice(1) } });
      },
    };
  });

  const panelSurfaceItems: CommandPaletteActionItem[] =
    target === null
      ? []
      : surfaces.map((surface) => {
          const label = m(surface.label);
          const Icon = surface.icon;
          return {
            kind: "action",
            value: `action:open-panel-surface:${surface.id}`,
            searchTerms: [label, "panel", "side panel", "open"],
            title: gt`Open ${{ label }} in the panel`,
            icon: <Icon className={ITEM_ICON_CLASS} />,
            run: async () => {
              const ref = chatRef(target);
              if (ref) useRightPanelStore.getState().openFeature(ref, surface.id);
            },
          };
        });

  const evieExtraItems = useEvieExtraCommandPaletteItems();

  return [...navigationItems, ...evieExtraItems, ...panelSurfaceItems];
}
