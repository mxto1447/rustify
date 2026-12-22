import type { HistoryEntry, TrackInfo } from "./types";

export interface TasteArtist {
  name: string;
  score: number;
  plays: number;
  seed: TrackInfo;
  cover_url: string | null;
}

export interface TasteProfile {
  artists: TasteArtist[];
  seeds: TrackInfo[];
  heardIds: Set<string>;
  heardKeys: Set<string>;
  totalPlays: number;
}

const HALF_LIFE_DAYS = 14;

export function normalizeKey(artist: string, title: string): string {
  const clean = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\(.*?\)|\[.*?\]/g, "")
      .replace(/\b(feat|ft)\.?\s.*$/g, "")
      .replace(/-\s*(official|lyric|audio|video|remaster).*$/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  return `${clean(primaryArtist(artist))}|${clean(title)}`;
}

export function primaryArtist(artist: string): string {
  return (artist || "").split(/,|&| x | feat\.? | ft\.? /i)[0]?.trim() || "";
}

/** Builds a recency-weighted taste profile from the listening history (newest plays weigh more). */
export function buildTasteProfile(
  history: HistoryEntry[],
  nowEpochSecs: number = Math.floor(Date.now() / 1000)
): TasteProfile {
  const artistMap = new Map<string, TasteArtist>();
  const trackScores = new Map<string, { track: TrackInfo; score: number }>();
  const heardIds = new Set<string>();
  const heardKeys = new Set<string>();

  for (const entry of history) {
    const tr = entry.track;
    if (!tr || !tr.title || tr.source === "radio" || tr.source === "smtc") continue;
    const ageDays = Math.max(0, (nowEpochSecs - (entry.played_at_epoch || nowEpochSecs)) / 86400);
    const weight = Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
    heardIds.add(tr.id);
    heardKeys.add(normalizeKey(tr.artist, tr.title));

    const artistName = primaryArtist(tr.artist);
    if (artistName) {
      const key = artistName.toLowerCase();
      const existing = artistMap.get(key);
      if (existing) {
        existing.score += weight;
        existing.plays += 1;
        if (!existing.cover_url && tr.cover_url) existing.cover_url = tr.cover_url;
      } else {
        artistMap.set(key, {
          name: artistName,
          score: weight,
          plays: 1,
          seed: tr,
          cover_url: tr.cover_url,
        });
      }
    }

    const tKey = `${tr.source}:${tr.id}`;
    const ts = trackScores.get(tKey);
    if (ts) ts.score += weight;
    else trackScores.set(tKey, { track: tr, score: weight });
  }

  const artists = [...artistMap.values()].sort((a, b) => b.score - a.score);
  // One seed per top artist keeps recommendations diverse instead of 3 seeds from the same act.
  const seeds: TrackInfo[] = [];
  const usedArtists = new Set<string>();
  const rankedTracks = [...trackScores.values()].sort((a, b) => b.score - a.score);
  for (const { track } of rankedTracks) {
    const a = primaryArtist(track.artist).toLowerCase();
    if (usedArtists.has(a)) continue;
    usedArtists.add(a);
    seeds.push(track);
    if (seeds.length >= 6) break;
  }

  return { artists, seeds, heardIds, heardKeys, totalPlays: history.length };
}

/**
 * Interleaves candidate lists round-robin, removing duplicates and tracks already heard,
 * and caps how many songs a single artist can contribute.
 */
export function mergeRecommendations(
  lists: TrackInfo[][],
  profile: Pick<TasteProfile, "heardIds" | "heardKeys">,
  limit = 24,
  maxPerArtist = 3
): TrackInfo[] {
  const out: TrackInfo[] = [];
  const seenKeys = new Set<string>();
  const perArtist = new Map<string, number>();
  const cursors = lists.map(() => 0);
  let progressed = true;
  while (out.length < limit && progressed) {
    progressed = false;
    for (let i = 0; i < lists.length && out.length < limit; i++) {
      const list = lists[i];
      while (cursors[i] < list.length) {
        const tr = list[cursors[i]++];
        progressed = true;
        if (!tr || !tr.id || !tr.title) continue;
        const key = normalizeKey(tr.artist, tr.title);
        if (profile.heardIds.has(tr.id) || profile.heardKeys.has(key) || seenKeys.has(key)) continue;
        const artistKey = primaryArtist(tr.artist).toLowerCase();
        const count = perArtist.get(artistKey) ?? 0;
        if (count >= maxPerArtist) continue;
        perArtist.set(artistKey, count + 1);
        seenKeys.add(key);
        out.push(tr);
        break;
      }
    }
  }
  return out;
}

export interface CachedRecommendations {
  created_at: number;
  signature: string;
  tracks: TrackInfo[];
}

const CACHE_KEY = "rustify_for_you_v1";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export function profileSignature(profile: TasteProfile): string {
  return profile.seeds.map((s) => `${s.source}:${s.id}`).join(",");
}

export function readRecommendationCache(signature: string): TrackInfo[] | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedRecommendations;
    if (parsed.signature !== signature) return null;
    if (Date.now() - parsed.created_at > CACHE_TTL_MS) return null;
    return Array.isArray(parsed.tracks) ? parsed.tracks : null;
  } catch {
    return null;
  }
}

export function writeRecommendationCache(signature: string, tracks: TrackInfo[]): void {
  try {
    const payload: CachedRecommendations = { created_at: Date.now(), signature, tracks };
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}
