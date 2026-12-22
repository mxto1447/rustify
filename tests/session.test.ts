import { expect, test } from "bun:test";
import { hasSavedSpotifySetup, hasSpotifySession } from "../src/session";

test("saved credentials skip the login wizard even while Soloist is still starting", () => {
  const base = { soloistApiKey: "", spotifyConnected: false, builtinReady: false, soloistStatus: null };
  expect(hasSavedSpotifySetup(base)).toBe(false);
  expect(hasSavedSpotifySetup({ ...base, soloistApiKey: "  " })).toBe(false);
  expect(hasSavedSpotifySetup({ ...base, soloistApiKey: "key" })).toBe(true);
  expect(hasSavedSpotifySetup({ ...base, spotifyConnected: true })).toBe(true);
  expect(hasSavedSpotifySetup({ ...base, builtinReady: true })).toBe(true);
});

test("requires a running receiver and an authenticated Spotify Connect session", () => {
  expect(hasSpotifySession(null)).toBe(false);
  expect(hasSpotifySession({ running: false, paired: false })).toBe(false);
  expect(hasSpotifySession({ running: true, paired: false })).toBe(false);
  expect(hasSpotifySession({ running: false, paired: true })).toBe(false);
  expect(hasSpotifySession({ running: true, paired: true })).toBe(true);
});
