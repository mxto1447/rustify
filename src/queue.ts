import type { TrackInfo } from "./types";

/**
 * Cross-source "up next" queue managed by Rustify itself. Tracks queued here always
 * play before the current context (playlist, album, radio or local folder) continues.
 */
export interface UserQueueItem {
  uid: string;
  track: TrackInfo;
}

const STORAGE_KEY = "rustify_user_queue_v1";
const MAX_ITEMS = 500;

let uidCounter = 0;
export function makeQueueUid(track: TrackInfo): string {
  uidCounter = (uidCounter + 1) % 1_000_000;
  return `${track.source}:${track.id}:${Date.now().toString(36)}${uidCounter.toString(36)}`;
}

export function enqueue(queue: UserQueueItem[], tracks: TrackInfo[]): UserQueueItem[] {
  const added = tracks.map((track) => ({ uid: makeQueueUid(track), track }));
  return [...queue, ...added].slice(0, MAX_ITEMS);
}

export function enqueueNext(queue: UserQueueItem[], tracks: TrackInfo[]): UserQueueItem[] {
  const added = tracks.map((track) => ({ uid: makeQueueUid(track), track }));
  return [...added, ...queue].slice(0, MAX_ITEMS);
}

export function removeQueueItem(queue: UserQueueItem[], uid: string): UserQueueItem[] {
  return queue.filter((item) => item.uid !== uid);
}

export function moveQueueItem(queue: UserQueueItem[], from: number, to: number): UserQueueItem[] {
  if (from === to || from < 0 || to < 0 || from >= queue.length || to >= queue.length) {
    return queue;
  }
  const next = [...queue];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function dequeue(queue: UserQueueItem[]): [TrackInfo | null, UserQueueItem[]] {
  if (queue.length === 0) return [null, queue];
  return [queue[0].track, queue.slice(1)];
}

/** Picks the next index of a context list, never repeating the current track when shuffling. */
export function pickNextIndex(
  length: number,
  currentIdx: number,
  shuffle: boolean,
  wrap: boolean,
  random: () => number = Math.random
): number {
  if (length <= 0) return -1;
  if (shuffle && length > 1) {
    const candidates: number[] = [];
    for (let i = 0; i < length; i++) if (i !== currentIdx) candidates.push(i);
    return candidates[Math.floor(random() * candidates.length)] ?? -1;
  }
  if (currentIdx + 1 < length) return currentIdx + 1;
  return wrap ? 0 : -1;
}

export function loadUserQueue(): UserQueueItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as UserQueueItem[];
    return Array.isArray(parsed)
      ? parsed.filter((it) => it && typeof it.uid === "string" && it.track?.id).slice(0, MAX_ITEMS)
      : [];
  } catch {
    return [];
  }
}

export function saveUserQueue(queue: UserQueueItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(queue.slice(0, MAX_ITEMS)));
  } catch {
    // storage full or unavailable
  }
}
