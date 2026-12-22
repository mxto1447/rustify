import type { SoloistStatus } from "./types";

export function hasSpotifySession(status: Pick<SoloistStatus, "running" | "paired"> | null): boolean {
  return status?.running === true && status.paired === true;
}

/**
 * The login wizard must only appear on a true first run. Once any Spotify credential has been
 * saved (Soloist key, Web API tokens or librespot cache) Rustify restores it silently in the
 * background instead of asking the user to sign in again on every launch.
 */
export function hasSavedSpotifySetup(input: {
  soloistApiKey: string | null | undefined;
  spotifyConnected: boolean;
  builtinReady: boolean;
  soloistStatus: Pick<SoloistStatus, "running" | "paired"> | null;
}): boolean {
  return (
    Boolean(input.soloistApiKey && input.soloistApiKey.trim()) ||
    input.spotifyConnected ||
    input.builtinReady ||
    hasSpotifySession(input.soloistStatus)
  );
}
