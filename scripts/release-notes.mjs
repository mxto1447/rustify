import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { versionFromTag } from "./version.mjs";

export function releaseNotes(changelog, tag) {
  const version = versionFromTag(tag);
  const sections = changelog.split(/^## /m).slice(1);
  const matches = sections.filter((section) => section.split(/\r?\n/, 1)[0].trim() === `[${version}]`);
  if (matches.length !== 1) throw new Error(`Se necesita una única sección ## [${version}] en CHANGELOG.md.`);
  const body = matches[0].trim();
  if (!body.slice(`[${version}]`.length).trim()) throw new Error(`Las notas de ${version} están vacías.`);
  return `## ${body}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [, , tag, output, ...extra] = process.argv;
    if (!tag || !output || extra.length) throw new Error("Uso: bun run scripts/release-notes.mjs vX.Y.Z archivo-de-salida");
    writeFileSync(output, releaseNotes(readFileSync("CHANGELOG.md", "utf8"), tag));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
