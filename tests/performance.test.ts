import { expect, test } from "bun:test";
import {
  liveWallpaperFrameUrl,
  mediaFileUrl,
  setMediaServerToken,
  ytmStreamUrl,
} from "../src/api";

test("encodes blur and etag query parameters for zero-preflight live capture", () => {
  setMediaServerToken("");
  expect(liveWallpaperFrameUrl(0, 123, 14)).toBe("");
  expect(liveWallpaperFrameUrl(9100, 100, 14.4)).toBe(
    "http://127.0.0.1:9100/live-wallpaper/frame?t=100&blur=14"
  );
  expect(liveWallpaperFrameUrl(9100, 101, 8, '"0011223344556677"')).toBe(
    "http://127.0.0.1:9100/live-wallpaper/frame?t=101&blur=8&etag=%220011223344556677%22"
  );
});

test("appends ephemeral media server token when configured", () => {
  setMediaServerToken("abc_123");
  expect(mediaFileUrl(9100, "C:\\Music\\song.mp3")).toBe(
    "http://127.0.0.1:9100/file?path=C%3A%5CMusic%5Csong.mp3&token=abc_123"
  );
  expect(ytmStreamUrl(9100, "vid99")).toBe(
    "http://127.0.0.1:9100/ytm-stream/vid99?token=abc_123"
  );
  expect(liveWallpaperFrameUrl(9100, 50, 10, null)).toBe(
    "http://127.0.0.1:9100/live-wallpaper/frame?t=50&blur=10&token=abc_123"
  );
  setMediaServerToken("");
});
