import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BotRoomDetail, BotRoomId, BotRoomSummary } from "@t3tools/tasks-contracts/v1";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { readTasksWebAccess, subscribeTasksWebAccess } from "../../environmentApi.ts";
import { evieBotRoomsRpc } from "../../rpc/evieTasksRpc.ts";

interface RoomStoreEntry {
  rooms: ReadonlyArray<BotRoomSummary>;
  loaded: boolean;
  fetching: boolean;
  lastFetchedAt: number;
  retryCount: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
}

const RETRY_DELAYS_MS = [1_200, 3_000, 6_000, 12_000, 20_000] as const;
const FOCUS_REFRESH_STALE_MS = 15_000;
const MAX_CACHED_ROOM_DETAILS = 24;

const entriesByEnv = new Map<EnvironmentId, RoomStoreEntry>();
const detailCacheByKey = new Map<string, BotRoomDetail>();
const snapshotByEnvKey = new Map<string, ReadonlyArray<SidebarBotRoomEntry>>();
const EMPTY_SIDEBAR_ROOMS: ReadonlyArray<SidebarBotRoomEntry> = [];
const listeners = new Set<() => void>();

function roomDetailKey(environmentId: EnvironmentId, roomId: BotRoomId): string {
  return `${environmentId}:${roomId}`;
}

export function readCachedBotRooms(environmentId: EnvironmentId): ReadonlyArray<BotRoomSummary> {
  return entriesByEnv.get(environmentId)?.rooms ?? [];
}

export function readCachedBotRoomSummary(
  environmentId: EnvironmentId,
  roomId: BotRoomId,
): BotRoomSummary | null {
  return entriesByEnv.get(environmentId)?.rooms.find((room) => room.id === roomId) ?? null;
}

export function readCachedBotRoomDetail(
  environmentId: EnvironmentId,
  roomId: BotRoomId,
): BotRoomDetail | null {
  return detailCacheByKey.get(roomDetailKey(environmentId, roomId)) ?? null;
}

export function cacheBotRoomDetail(environmentId: EnvironmentId, detail: BotRoomDetail): void {
  const key = roomDetailKey(environmentId, detail.room.id);
  if (detailCacheByKey.has(key)) {
    detailCacheByKey.delete(key);
  } else if (detailCacheByKey.size >= MAX_CACHED_ROOM_DETAILS) {
    const oldest = detailCacheByKey.keys().next().value;
    if (oldest !== undefined) detailCacheByKey.delete(oldest);
  }
  detailCacheByKey.set(key, detail);
}

function emit(): void {
  snapshotByEnvKey.clear();
  for (const listener of listeners) {
    listener();
  }
}

function readRoomsForEnvKey(envKey: string): ReadonlyArray<SidebarBotRoomEntry> {
  if (!envKey) return EMPTY_SIDEBAR_ROOMS;
  const cached = snapshotByEnvKey.get(envKey);
  if (cached) return cached;
  const out: SidebarBotRoomEntry[] = [];
  for (const raw of envKey.split("\n")) {
    const envId = raw as EnvironmentId;
    const entry = entriesByEnv.get(envId);
    if (!entry) continue;
    for (const room of entry.rooms) {
      out.push({ environmentId: envId, room });
    }
  }
  snapshotByEnvKey.set(envKey, out);
  return out;
}

function getOrCreateEntry(environmentId: EnvironmentId): RoomStoreEntry {
  let entry = entriesByEnv.get(environmentId);
  if (!entry) {
    entry = {
      rooms: [],
      loaded: false,
      fetching: false,
      lastFetchedAt: 0,
      retryCount: 0,
      retryTimer: null,
    };
    entriesByEnv.set(environmentId, entry);
  }
  return entry;
}

function clearRetryTimer(entry: RoomStoreEntry): void {
  if (entry.retryTimer !== null) {
    clearTimeout(entry.retryTimer);
    entry.retryTimer = null;
  }
}

function fetchRoomsIfNeeded(environmentId: EnvironmentId, force = false): void {
  const access = readTasksWebAccess(environmentId);
  if (!access.canReadAgents) return;
  const entry = getOrCreateEntry(environmentId);
  if (entry.fetching) return;
  if (entry.loaded && !force) return;

  clearRetryTimer(entry);
  entry.fetching = true;
  void evieBotRoomsRpc
    .list(environmentId)
    .then((rooms) => {
      entry.rooms = rooms;
      entry.loaded = true;
      entry.fetching = false;
      entry.lastFetchedAt = Date.now();
      entry.retryCount = 0;
      emit();
    })
    .catch(() => {
      // Never lock `loaded = true` on transient remote/startup errors; retry with backoff.
      entry.fetching = false;
      const delay = RETRY_DELAYS_MS[entry.retryCount];
      if (delay !== undefined && typeof setTimeout === "function") {
        entry.retryCount += 1;
        entry.retryTimer = setTimeout(() => {
          entry.retryTimer = null;
          fetchRoomsIfNeeded(environmentId, false);
        }, delay);
      }
      emit();
    });
}

export function replaceBotRoomsInStore(
  environmentId: EnvironmentId,
  rooms: ReadonlyArray<BotRoomSummary>,
): void {
  const entry = getOrCreateEntry(environmentId);
  clearRetryTimer(entry);
  entry.rooms = rooms;
  entry.loaded = true;
  entry.fetching = false;
  entry.lastFetchedAt = Date.now();
  entry.retryCount = 0;
  emit();
}

export function upsertBotRoomInStore(environmentId: EnvironmentId, room: BotRoomSummary): void {
  const entry = getOrCreateEntry(environmentId);
  const exists = entry.rooms.some((r) => r.id === room.id);
  entry.rooms = exists
    ? entry.rooms.map((r) => (r.id === room.id ? room : r))
    : [room, ...entry.rooms];
  entry.loaded = true;
  const cachedDetail = detailCacheByKey.get(roomDetailKey(environmentId, room.id));
  if (cachedDetail) {
    detailCacheByKey.set(roomDetailKey(environmentId, room.id), { ...cachedDetail, room });
  }
  emit();
}

export function removeBotRoomFromStore(environmentId: EnvironmentId, roomId: BotRoomId): void {
  detailCacheByKey.delete(roomDetailKey(environmentId, roomId));
  const entry = getOrCreateEntry(environmentId);
  const next = entry.rooms.filter((r) => r.id !== roomId);
  if (next.length === entry.rooms.length) return;
  entry.rooms = next;
  emit();
}

export function invalidateBotRoomsStore(environmentId: EnvironmentId): void {
  const entry = getOrCreateEntry(environmentId);
  entry.retryCount = 0;
  fetchRoomsIfNeeded(environmentId, true);
}

export function resetBotRoomsStoreForTests(): void {
  for (const entry of entriesByEnv.values()) {
    clearRetryTimer(entry);
  }
  entriesByEnv.clear();
  detailCacheByKey.clear();
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export interface SidebarBotRoomEntry {
  readonly environmentId: EnvironmentId;
  readonly room: BotRoomSummary;
}

/**
 * Reactively reads Bot Rooms for all connected sidebar computer environment(s), retrying
 * transient startup/remote errors automatically and syncing live on every room mutation.
 */
export function useSidebarBotRooms(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlyArray<SidebarBotRoomEntry> {
  const envKey = environmentIds.join("\n");
  const getSnapshot = useCallback(() => readRoomsForEnvKey(envKey), [envKey]);
  const rooms = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const ensureAllLoaded = useCallback(
    (mode: "initial" | "access" | "focus" = "initial") => {
      if (!envKey) return;
      const now = Date.now();
      for (const raw of envKey.split("\n")) {
        const envId = raw as EnvironmentId;
        const entry = entriesByEnv.get(envId);
        if (mode !== "initial" && entry && !entry.loaded) {
          entry.retryCount = 0;
        }
        const staleOnFocus =
          mode === "focus" &&
          entry !== undefined &&
          entry.loaded &&
          now - entry.lastFetchedAt >= FOCUS_REFRESH_STALE_MS;
        fetchRoomsIfNeeded(envId, staleOnFocus);
      }
    },
    [envKey],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads Bot Rooms for connected environments and retries on capability unlock or window focus
  useEffect(() => {
    ensureAllLoaded("initial");
    const unsubAccess = subscribeTasksWebAccess(() => {
      ensureAllLoaded("access");
    });
    const onFocus = () => {
      ensureAllLoaded("focus");
    };
    window.addEventListener("focus", onFocus);
    return () => {
      unsubAccess();
      window.removeEventListener("focus", onFocus);
    };
  }, [ensureAllLoaded]);

  return rooms;
}
