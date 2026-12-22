export interface ImportedTrackRef {
  title: string;
  artist: string;
}

/** RFC 4180-ish CSV line splitter (handles quoted fields with commas and doubled quotes). */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [",", ";", "\t"]
    .map((d) => [d, firstLine.split(d).length] as const)
    .sort((a, b) => b[1] - a[1])[0][0];
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

const TITLE_HEADERS = ["track name", "title", "track", "song", "name", "nombre", "canción", "cancion"];
const ARTIST_HEADERS = ["artist name(s)", "artist name", "artist", "artists", "artista", "artistas"];

/** Reads Exportify, TuneMyMusic, Soundiiz or any CSV with title/artist columns. */
export function parseTrackCsv(text: string): ImportedTrackRef[] {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const titleIdx = TITLE_HEADERS.map((h) => header.indexOf(h)).find((i) => i >= 0) ?? -1;
  const artistIdx = ARTIST_HEADERS.map((h) => header.indexOf(h)).find((i) => i >= 0) ?? -1;
  if (titleIdx < 0) return [];
  return rows
    .slice(1)
    .map((r) => ({
      title: (r[titleIdx] ?? "").trim(),
      artist: artistIdx >= 0 ? (r[artistIdx] ?? "").split(/[;,]/).map((a) => a.trim()).filter(Boolean).join(", ") : "",
    }))
    .filter((t) => t.title.length > 0);
}
