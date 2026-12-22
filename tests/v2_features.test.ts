import { expect, test } from "bun:test";
import QRCode from "qrcode";
import { api, formatMs } from "../src/api";

test("generates QR code matrix offline for LAN Jam URLs", () => {
  const qr = QRCode.create("http://192.168.1.42:14280/?code=RUST-AB12", {
    errorCorrectionLevel: "M",
  });
  expect(qr.modules.size).toBeGreaterThan(20);
  expect(qr.modules.data.length).toBe(qr.modules.size * qr.modules.size);
});

test("exposes v2.2.0 bootstrap defaults and formats track durations", async () => {
  expect(formatMs(0)).toBe("0:00");
  expect(formatMs(Infinity)).toBe("0:00");
  expect(formatMs(125_000)).toBe("2:05");
  const info = await api.getBootstrapInfo();
  expect(info.current_version).toBe("2.2.0");
  expect(info.settings.crossfade_secs).toBe(0);
  expect(info.settings.normalize_volume).toBe(false);
  expect(info.settings.lyrics_font_scale).toBe(1);
});
