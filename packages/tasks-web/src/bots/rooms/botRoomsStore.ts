import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BotRoomId, BotRoomSummary } from "@t3tools/tasks-contracts/v1";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { readTasksWebAccess, subscribeTasksWebAccess } from "../../environmentApi.ts";
import { evieBotRoomsRpc } from "../../rpc/evieTasksRpc.ts";

interface RoomStoreEntry {
  rooms: ReadonlyArray<BotRoomSummary>;
  loaded: boolean;
  fetching: boolean;
}

const entriesByEnv = new Map<EnvironmentId, RoomStoreEntry>();
const listeners = new Set<() => void>();
let snapshotVersion = 0;

function emit(): void {
  snapshotVersion += 1;
  for (const listener of listeners) {
    listener();
  }
}

function getOrCreateEntry(environmentId: EnvironmentId): RoomStoreEntry {
  let entry = entriesByEnv.get(environmentId);
  if (!entry) {
    entry = { rooms: [], loaded: false, fetching: false };
    entriesByEnv.set(environmentId, entry);
  }
  return entry;
}

function fetchRoomsIfNeeded(environmentId: EnvironmentId, force = false): void {
  const access = readTasksWebAccess(environmentId);
  if (!access.canReadAgents) return;
  const entry = getOrCreateEntry(environmentId);
  if (entry.fetching) return;
  if (entry.loaded && !force) return;

  entry.fetching = true;
  void evieBotRoomsRpc
    .list(environmentId)
    .then((rooms) => {
      entry.rooms = rooms;
      entry.loaded = true;
      entry.fetching = false;
      emit();
    })
    .catch(() => {
      entry.loaded = true;
      entry.fetching = false;
      emit();
    });
}

export function replaceBotRoomsInStore(
  environmentId: EnvironmentId,
  rooms: ReadonlyArray<BotRoomSummary>,
): void {
  const entry = getOrCreateEntry(environmentId);
  entry.rooms = rooms;
  entry.loaded = true;
  entry.fetching = false;
  emit();
}

export function upsertBotRoomInStore(environmentId: EnvironmentId, room: BotRoomSummary): void {
  const entry = getOrCreateEntry(environmentId);
  const exists = entry.rooms.some((r) => r.id === room.id);
  entry.rooms = exists
    ? entry.rooms.map((r) => (r.id === room.id ? room : r))
    : [room, ...entry.rooms];
  entry.loaded = true;
  emit();
}

export function removeBotRoomFromStore(environmentId: EnvironmentId, roomId: BotRoomId): void {
  const entry = getOrCreateEntry(environmentId);
  const next = entry.rooms.filter((r) => r.id !== roomId);
  if (next.length === entry.rooms.length) return;
  entry.rooms = next;
  emit();
}

export function invalidateBotRoomsStore(environmentId: EnvironmentId): void {
  fetchRoomsIfNeeded(environmentId, true);
}

export function resetBotRoomsStoreForTests(): void {
  entriesByEnv.clear();
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getVersion(): number {
  return snapshotVersion;
}

export interface SidebarBotRoomEntry {
  readonly environmentId: EnvironmentId;
  readonly room: BotRoomSummary;
}

/**
 * Reactively reads Bot Rooms for the visible sidebar computer environment(s), syncing live
 * whenever rooms are created, renamed, paused, or archived without any idle polling.
 */
export function useSidebarBotRooms(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlyArray<SidebarBotRoomEntry> {
  const envKey = environmentIds.join("\n");
  useSyncExternalStore(subscribe, getVersion, getVersion);

  const ensureAllLoaded = useCallback(() => {
    if (!envKey) return;
    for (const raw of envKey.split("\n")) {
      fetchRoomsIfNeeded(raw as EnvironmentId);
    }
  }, [envKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads Bot Rooms for mounted sidebar environments and refreshes once Tasks capability unlocks
  useEffect(() => {
    ensureAllLoaded();
    return subscribeTasksWebAccess(() => {
      ensureAllLoaded();
    });
  }, [ensureAllLoaded]);

  if (!envKey) return [];
  const out: SidebarBotRoomEntry[] = [];
  for (const raw of envKey.split("\n")) {
    const envId = raw as EnvironmentId;
    const entry = entriesByEnv.get(envId);
    if (!entry) continue;
    for (const room of entry.rooms) {
      out.push({ environmentId: envId, room });
    }
  }
  return out;
}
