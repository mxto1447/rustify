import { expect, test } from "bun:test";
import { hasSpotifySession } from "../src/session";

test("requires a running receiver and an authenticated Spotify Connect session", () => {
  expect(hasSpotifySession(null)).toBe(false);
  expect(hasSpotifySession({ running: false, paired: false })).toBe(false);
  expect(hasSpotifySession({ running: true, paired: false })).toBe(false);
  expect(hasSpotifySession({ running: false, paired: true })).toBe(false);
  expect(hasSpotifySession({ running: true, paired: true })).toBe(true);
});
