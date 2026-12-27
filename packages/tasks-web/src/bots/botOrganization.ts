import { useSyncExternalStore } from "react";
import * as Schema from "effect/Schema";
import {
  getLocalStorageItem,
  setLocalStorageItem,
} from "../../../../apps/web/src/hooks/useLocalStorage.ts";

export const BOTS_ORGANIZATION_STORAGE_KEY = "evie:bots-organization:v1";

export interface BotGroup {
  readonly id: string;
  readonly name: string;
  readonly collapsed: boolean;
  readonly botKeys: ReadonlyArray<string>;
}

export interface BotOrganizationState {
  readonly pinnedKeys: ReadonlyArray<string>;
  readonly groups: ReadonlyArray<BotGroup>;
}

const BotGroupSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  collapsed: Schema.Boolean,
  botKeys: Schema.Array(Schema.String),
});

const BotOrganizationSchema = Schema.Struct({
  pinnedKeys: Schema.Array(Schema.String),
  groups: Schema.Array(BotGroupSchema),
});

export const EMPTY_BOT_ORGANIZATION: BotOrganizationState = {
  pinnedKeys: [],
  groups: [],
};

function readStoredOrganization(): BotOrganizationState {
  if (typeof window === "undefined") return EMPTY_BOT_ORGANIZATION;
  try {
    return (
      getLocalStorageItem(BOTS_ORGANIZATION_STORAGE_KEY, BotOrganizationSchema) ??
      EMPTY_BOT_ORGANIZATION
    );
  } catch {
    return EMPTY_BOT_ORGANIZATION;
  }
}

function writeStoredOrganization(state: BotOrganizationState): void {
  if (typeof window === "undefined") return;
  try {
    setLocalStorageItem(BOTS_ORGANIZATION_STORAGE_KEY, state, BotOrganizationSchema);
  } catch {
    // Storage quota or private browsing errors should never break sidebar interaction.
  }
}

const organizationStore = (() => {
  const listeners = new Set<() => void>();
  let snapshot: BotOrganizationState | null = null;
  let detach: (() => void) | null = null;

  const notify = () => {
    snapshot = null;
    for (const listener of listeners) listener();
  };

  const attach = () => {
    if (typeof window === "undefined") return () => {};
    const onStorage = (event: StorageEvent) => {
      if (event.key === BOTS_ORGANIZATION_STORAGE_KEY) notify();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  };

  const get = (): BotOrganizationState => {
    snapshot ??= readStoredOrganization();
    return snapshot;
  };

  const update = (updater: (current: BotOrganizationState) => BotOrganizationState) => {
    const current = get();
    const next = updater(current);
    if (next === current) return;
    writeStoredOrganization(next);
    snapshot = next;
    for (const listener of listeners) listener();
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      detach ??= attach();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          detach?.();
          detach = null;
        }
      };
    },
    get,
    update,
    resetForTests: () => {
      snapshot = null;
      for (const listener of listeners) listener();
    },
  };
})();

export function useBotOrganization(): BotOrganizationState {
  return useSyncExternalStore(
    organizationStore.subscribe,
    organizationStore.get,
    () => EMPTY_BOT_ORGANIZATION,
  );
}

export function updateBotOrganization(
  updater: (current: BotOrganizationState) => BotOrganizationState,
): void {
  organizationStore.update(updater);
}

export function resetBotOrganizationCacheForTests(): void {
  organizationStore.resetForTests();
}

export function botRoomOrderKey(environmentId: string, roomId: string): string {
  return `room:${environmentId}\t${roomId}`;
}

export function togglePinBot(state: BotOrganizationState, botKey: string): BotOrganizationState {
  const isPinned = state.pinnedKeys.includes(botKey);
  return {
    ...state,
    pinnedKeys: isPinned
      ? state.pinnedKeys.filter((key) => key !== botKey)
      : [...state.pinnedKeys, botKey],
  };
}

export function partitionRooms<T>(
  rooms: ReadonlyArray<T>,
  keyOf: (room: T) => string,
  state: BotOrganizationState,
): {
  readonly pinned: ReadonlyArray<T>;
  readonly unpinned: ReadonlyArray<T>;
} {
  const byKey = new Map<string, T>();
  for (const room of rooms) byKey.set(keyOf(room), room);
  const pinnedSet = new Set<string>();
  const pinned: T[] = [];
  for (const key of state.pinnedKeys) {
    const room = byKey.get(key);
    if (room !== undefined) {
      pinned.push(room);
      pinnedSet.add(key);
    }
  }
  const unpinned = rooms.filter((room) => !pinnedSet.has(keyOf(room)));
  return { pinned, unpinned };
}

export type PinnedStageEntry<TBot, TRoom> =
  | { readonly kind: "bot"; readonly key: string; readonly item: TBot }
  | { readonly kind: "room"; readonly key: string; readonly item: TRoom };

/** Merges pinned Bots and pinned Bot Rooms in the user's exact `pinnedKeys` order. */
export function mergePinnedStageEntries<TBot, TRoom>(
  pinnedBots: ReadonlyArray<TBot>,
  pinnedRooms: ReadonlyArray<TRoom>,
  botKeyOf: (bot: TBot) => string,
  roomKeyOf: (room: TRoom) => string,
  state: BotOrganizationState,
): ReadonlyArray<PinnedStageEntry<TBot, TRoom>> {
  const botsByKey = new Map(pinnedBots.map((item) => [botKeyOf(item), item]));
  const roomsByKey = new Map(pinnedRooms.map((item) => [roomKeyOf(item), item]));
  const out: Array<PinnedStageEntry<TBot, TRoom>> = [];
  const emitted = new Set<string>();
  for (const key of state.pinnedKeys) {
    const bot = botsByKey.get(key);
    if (bot !== undefined) {
      out.push({ kind: "bot", key, item: bot });
      emitted.add(key);
      continue;
    }
    const room = roomsByKey.get(key);
    if (room !== undefined) {
      out.push({ kind: "room", key, item: room });
      emitted.add(key);
    }
  }
  for (const [key, item] of botsByKey) {
    if (!emitted.has(key)) out.push({ kind: "bot", key, item });
  }
  for (const [key, item] of roomsByKey) {
    if (!emitted.has(key)) out.push({ kind: "room", key, item });
  }
  return out;
}

export function reorderOrderedKeys(
  order: ReadonlyArray<string>,
  allKeys: ReadonlyArray<string>,
  activeKey: string,
  overKey: string,
): ReadonlyArray<string> {
  if (activeKey === overKey) return order;
  const known = new Set(allKeys);
  const current = [
    ...order.filter((key) => known.has(key)),
    ...allKeys.filter((key) => !order.includes(key)),
  ];
  const from = current.indexOf(activeKey);
  const to = current.indexOf(overKey);
  if (from < 0 || to < 0 || from === to) return order;
  const next = [...current];
  next.splice(from, 1);
  next.splice(to, 0, activeKey);
  return next;
}

export type SidebarBotListEntry<TBot, TRoom> =
  | { readonly kind: "bot"; readonly key: string; readonly item: TBot }
  | { readonly kind: "room"; readonly key: string; readonly item: TRoom };

/**
 * Merges unpinned Bot Rooms and unpinned Bots into a single unified orderable list so rooms can be
 * dragged freely above, between, or below Bots. Entries already recorded in `order` keep their
 * exact interleaved positions; unranked rooms default to the top and unranked bots follow after.
 */
export function mergeSidebarBotAndRoomEntries<TBot, TRoom>(
  rooms: ReadonlyArray<TRoom>,
  bots: ReadonlyArray<TBot>,
  roomKeyOf: (room: TRoom) => string,
  botKeyOf: (bot: TBot) => string,
  order: ReadonlyArray<string>,
): ReadonlyArray<SidebarBotListEntry<TBot, TRoom>> {
  const ranks = new Map(order.map((key, index) => [key, index]));
  const combined: Array<{
    readonly entry: SidebarBotListEntry<TBot, TRoom>;
    readonly rank: number;
    readonly index: number;
  }> = [];

  let index = 0;
  for (const room of rooms) {
    const key = roomKeyOf(room);
    combined.push({
      entry: { kind: "room", key, item: room },
      rank: ranks.get(key) ?? -1,
      index: index++,
    });
  }
  for (const bot of bots) {
    const key = botKeyOf(bot);
    combined.push({
      entry: { kind: "bot", key, item: bot },
      rank: ranks.get(key) ?? Number.POSITIVE_INFINITY,
      index: index++,
    });
  }

  return combined
    .toSorted((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ entry }) => entry);
}

/**
 * Moves `activeKey` to `overKey`'s slot across the unified Bots + Rooms list for the currently
 * visible machine(s), while keeping saved order keys for other machines or pinned/grouped items
 * untouched.
 */
export function reorderSidebarBotsAndRooms(input: {
  readonly order: ReadonlyArray<string>;
  readonly currentOrderedKeys: ReadonlyArray<string>;
  readonly activeKey: string;
  readonly overKey: string;
}): ReadonlyArray<string> {
  const { order, currentOrderedKeys, activeKey, overKey } = input;
  if (activeKey === overKey) return order;
  const from = currentOrderedKeys.indexOf(activeKey);
  const to = currentOrderedKeys.indexOf(overKey);
  if (from < 0 || to < 0 || from === to) return order;

  const nextVisible = [...currentOrderedKeys];
  nextVisible.splice(from, 1);
  nextVisible.splice(to, 0, activeKey);

  const visibleSet = new Set(currentOrderedKeys);
  const preservedOther = order.filter((key) => !visibleSet.has(key));
  return [...preservedOther, ...nextVisible];
}

export function reorderPinnedBots(
  state: BotOrganizationState,
  activeKey: string,
  overKey: string,
): BotOrganizationState {
  if (activeKey === overKey) return state;
  const from = state.pinnedKeys.indexOf(activeKey);
  const to = state.pinnedKeys.indexOf(overKey);
  if (from < 0 || to < 0 || from === to) return state;
  const nextPinned = [...state.pinnedKeys];
  nextPinned.splice(from, 1);
  nextPinned.splice(to, 0, activeKey);
  return { ...state, pinnedKeys: nextPinned };
}

export function reorderBotInGroup(
  state: BotOrganizationState,
  groupId: string,
  activeKey: string,
  overKey: string,
): BotOrganizationState {
  if (activeKey === overKey) return state;
  let changed = false;
  const nextGroups = state.groups.map((group) => {
    if (group.id !== groupId) return group;
    const from = group.botKeys.indexOf(activeKey);
    const to = group.botKeys.indexOf(overKey);
    if (from < 0 || to < 0 || from === to) return group;
    const nextKeys = [...group.botKeys];
    nextKeys.splice(from, 1);
    nextKeys.splice(to, 0, activeKey);
    changed = true;
    return { ...group, botKeys: nextKeys };
  });
  return changed ? { ...state, groups: nextGroups } : state;
}

export function createBotGroup(
  state: BotOrganizationState,
  name: string,
  options?: { readonly id?: string; readonly initialBotKey?: string },
): BotOrganizationState {
  const trimmed = name.trim();
  if (trimmed.length === 0) return state;
  const id =
    options?.id ?? `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const initialBotKey = options?.initialBotKey;
  const groups = state.groups.map((group) =>
    initialBotKey && group.botKeys.includes(initialBotKey)
      ? { ...group, botKeys: group.botKeys.filter((key) => key !== initialBotKey) }
      : group,
  );
  return {
    ...state,
    groups: [
      ...groups,
      {
        id,
        name: trimmed,
        collapsed: false,
        botKeys: initialBotKey ? [initialBotKey] : [],
      },
    ],
  };
}

export function renameBotGroup(
  state: BotOrganizationState,
  groupId: string,
  name: string,
): BotOrganizationState {
  const trimmed = name.trim();
  if (trimmed.length === 0) return state;
  return {
    ...state,
    groups: state.groups.map((group) =>
      group.id === groupId ? { ...group, name: trimmed } : group,
    ),
  };
}

export function deleteBotGroup(state: BotOrganizationState, groupId: string): BotOrganizationState {
  return {
    ...state,
    groups: state.groups.filter((group) => group.id !== groupId),
  };
}

export function toggleBotGroupCollapsed(
  state: BotOrganizationState,
  groupId: string,
): BotOrganizationState {
  return {
    ...state,
    groups: state.groups.map((group) =>
      group.id === groupId ? { ...group, collapsed: !group.collapsed } : group,
    ),
  };
}

export function assignBotToGroup(
  state: BotOrganizationState,
  botKey: string,
  groupId: string | null,
): BotOrganizationState {
  return {
    ...state,
    groups: state.groups.map((group) => {
      const filtered = group.botKeys.filter((key) => key !== botKey);
      if (groupId !== null && group.id === groupId) {
        return { ...group, collapsed: false, botKeys: [...filtered, botKey] };
      }
      return filtered.length === group.botKeys.length ? group : { ...group, botKeys: filtered };
    }),
  };
}

export function botGroupIdOf(state: BotOrganizationState, botKey: string): string | null {
  return state.groups.find((group) => group.botKeys.includes(botKey))?.id ?? null;
}

export function botGroupNameOf(state: BotOrganizationState, botKey: string): string | null {
  return state.groups.find((group) => group.botKeys.includes(botKey))?.name ?? null;
}

export interface PartitionedBots<T> {
  readonly pinned: ReadonlyArray<T>;
  readonly groups: ReadonlyArray<{
    readonly group: BotGroup;
    readonly items: ReadonlyArray<T>;
  }>;
  readonly ungrouped: ReadonlyArray<T>;
}

/**
 * Partitions bots into the centered Pinned stage, custom collapsible groups, and ungrouped rows.
 * Pinned bots appear exclusively in the Pinned stage while preserving their group membership if unpinned later.
 */
export function partitionBots<T>(
  items: ReadonlyArray<T>,
  keyOf: (item: T) => string,
  state: BotOrganizationState,
): PartitionedBots<T> {
  const byKey = new Map(items.map((item) => [keyOf(item), item]));
  const pinnedSet = new Set<string>();
  const pinned: Array<T> = [];
  for (const key of state.pinnedKeys) {
    const item = byKey.get(key);
    if (item && !pinnedSet.has(key)) {
      pinnedSet.add(key);
      pinned.push(item);
    }
  }

  const assignedSet = new Set<string>();
  const groups = state.groups.map((group) => {
    const groupItems: Array<T> = [];
    for (const key of group.botKeys) {
      if (pinnedSet.has(key) || assignedSet.has(key)) continue;
      const item = byKey.get(key);
      if (item) {
        assignedSet.add(key);
        groupItems.push(item);
      }
    }
    return { group, items: groupItems };
  });

  const ungrouped = items.filter((item) => {
    const key = keyOf(item);
    return !pinnedSet.has(key) && !assignedSet.has(key);
  });

  return { pinned, groups, ungrouped };
}
