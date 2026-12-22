import { describe, expect, test } from "bun:test";
import { dequeue, enqueue, enqueueNext, moveQueueItem, pickNextIndex, removeQueueItem } from "../src/queue";
import { buildTasteProfile, mergeRecommendations, normalizeKey } from "../src/recommendations";
import type { HistoryEntry, TrackInfo } from "../src/types";

const t = (id: string, artist: string, title: string, source = "youtube"): TrackInfo => ({
  id,
  uri: `${source}:${id}`,
  title,
  artist,
  album: "",
  duration_ms: 1000,
  cover_url: null,
  source,
  local_path: null,
  explicit: false,
});

describe("user queue", () => {
  test("play-next items go before regular queued items and dequeue in order", () => {
    let q = enqueue([], [t("a", "A", "1"), t("b", "B", "2")]);
    q = enqueueNext(q, [t("n", "N", "next")]);
    expect(q.map((i) => i.track.id)).toEqual(["n", "a", "b"]);
    const [first, rest] = dequeue(q);
    expect(first?.id).toBe("n");
    expect(rest.map((i) => i.track.id)).toEqual(["a", "b"]);
  });

  test("move and remove operate by position and uid", () => {
    const q = enqueue([], [t("a", "A", "1"), t("b", "B", "2"), t("c", "C", "3")]);
    expect(moveQueueItem(q, 2, 0).map((i) => i.track.id)).toEqual(["c", "a", "b"]);
    expect(moveQueueItem(q, 5, 0)).toBe(q);
    expect(removeQueueItem(q, q[1].uid).map((i) => i.track.id)).toEqual(["a", "c"]);
  });

  test("shuffle never picks the current track and sequential wraps only when asked", () => {
    for (let i = 0; i < 50; i++) {
      expect(pickNextIndex(3, 1, true, false)).not.toBe(1);
    }
    expect(pickNextIndex(3, 2, false, false)).toBe(-1);
    expect(pickNextIndex(3, 2, false, true)).toBe(0);
    expect(pickNextIndex(1, 0, true, false)).toBe(-1);
  });
});

describe("recommendations", () => {
  const now = 1_800_000_000;
  const history: HistoryEntry[] = [
    { track: t("1", "Daft Punk", "One More Time"), played_at_epoch: now - 60 },
    { track: t("2", "Daft Punk, Pharrell", "Get Lucky"), played_at_epoch: now - 120 },
    { track: t("3", "M83", "Midnight City"), played_at_epoch: now - 86400 * 60 },
    { track: t("r", "Radio", "Live", "radio"), played_at_epoch: now },
  ];

  test("recent artists rank first, radio is ignored and seeds are one per artist", () => {
    const profile = buildTasteProfile(history, now);
    expect(profile.artists[0].name).toBe("Daft Punk");
    expect(profile.artists[0].plays).toBe(2);
    expect(profile.artists.some((a) => a.name === "Radio")).toBe(false);
    expect(profile.seeds.map((s) => s.artist.split(",")[0])).toEqual(["Daft Punk", "M83"]);
  });

  test("merge removes heard songs, duplicates across seeds and caps per artist", () => {
    const profile = buildTasteProfile(history, now);
    const listA = [
      t("1", "Daft Punk", "One More Time"),
      t("x1", "Justice", "D.A.N.C.E."),
      t("x2", "Justice", "Genesis"),
      t("x3", "Justice", "Stress"),
    ];
    const listB = [t("dup", "Justice", "D.A.N.C.E. (Official Video)"), t("y1", "Air", "La Femme d'Argent")];
    const merged = mergeRecommendations([listA, listB], profile, 10, 2);
    expect(merged.map((m) => m.id)).toEqual(["x1", "y1", "x2"]);
  });

  test("normalizeKey ignores decorations and featured artists", () => {
    expect(normalizeKey("Daft Punk feat. Pharrell", "Get Lucky (Radio Edit)")).toBe(
      normalizeKey("Daft Punk", "Get Lucky")
    );
  });
});
