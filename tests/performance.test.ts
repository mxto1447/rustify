import { expect, test } from "bun:test";
import { liveWallpaperFrameUrl } from "../src/api";

test("encodes blur and etag query parameters for zero-preflight live capture", () => {
  expect(liveWallpaperFrameUrl(0, 123, 14)).toBe("");
  expect(liveWallpaperFrameUrl(9100, 100, 14.4)).toBe(
    "http://127.0.0.1:9100/live-wallpaper/frame?t=100&blur=14"
  );
  expect(liveWallpaperFrameUrl(9100, 101, 8, '"0011223344556677"')).toBe(
    "http://127.0.0.1:9100/live-wallpaper/frame?t=101&blur=8&etag=%220011223344556677%22"
  );
});
