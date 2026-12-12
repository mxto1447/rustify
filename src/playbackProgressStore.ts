import { useSyncExternalStore } from "react";

let currentProgressMs = 0;
const listeners = new Set<() => void>();

export function getPlaybackProgressMs(): number {
  return currentProgressMs;
}

export function setPlaybackProgressMs(ms: number): void {
  const normalized = Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
  if (normalized === currentProgressMs) return;
  currentProgressMs = normalized;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePlaybackProgress(): number {
  return useSyncExternalStore(subscribe, getPlaybackProgressMs, getPlaybackProgressMs);
}
