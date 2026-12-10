import type { SoloistStatus } from "./types";

export function hasSpotifySession(status: Pick<SoloistStatus, "running" | "paired"> | null): boolean {
  return status?.running === true && status.paired === true;
}
