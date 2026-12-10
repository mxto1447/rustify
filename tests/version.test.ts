import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkVersions, setVersions, versionFromTag } from "../scripts/version.mjs";
import { releaseNotes } from "../scripts/release-notes.mjs";

const fixtures: string[] = [];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "rustify-version-"));
  fixtures.push(root);
  mkdirSync(join(root, "src-tauri"));
  const write = (file: string, value: string) => writeFileSync(join(root, file), value);
  write("package.json", JSON.stringify({ name: "rustify", version: "1.0.0" }));
  write("package-lock.json", JSON.stringify({ name: "rustify", version: "1.0.0", packages: { "": { name: "rustify", version: "1.0.0" } } }));
  write("src-tauri/tauri.conf.json", JSON.stringify({ version: "1.0.0" }));
  write("src-tauri/Cargo.toml", '[package]\r\nname = "rustify"\r\nversion = "1.0.0"\r\n\r\n[dependencies]\r\nother = "2"\r\n');
  write("src-tauri/Cargo.lock", '[[package]]\nname = "other"\nversion = "3.0.0"\n\n[[package]]\nname = "rustify"\nversion = "1.0.0"\ndependencies = [\n "other",\n]\n');
  return root;
}

afterEach(() => {
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true });
});

test("checks all versions against the release tag", () => {
  const root = fixture();
  expect(checkVersions(root, "v1.0.0")).toBe("1.0.0");
  expect(() => checkVersions(root, "v1.0.1")).toThrow("no coinciden");
  writeFileSync(join(root, "src-tauri/tauri.conf.json"), '{"version":"1.0.1"}');
  expect(() => checkVersions(root)).toThrow("tauri.conf.json=1.0.1");
});

test("updates only the project versions and preserves other Cargo entries", () => {
  const root = fixture();
  setVersions(root, "1.2.3");
  expect(checkVersions(root, "v1.2.3")).toBe("1.2.3");
  expect(readFileSync(join(root, "src-tauri/Cargo.toml"), "utf8")).toContain('version = "1.2.3"\r\n\r\n[dependencies]');
  expect(readFileSync(join(root, "src-tauri/Cargo.lock"), "utf8")).toContain('name = "other"\nversion = "3.0.0"');
  expect(readFileSync(join(root, "src-tauri/Cargo.lock"), "utf8")).toContain('name = "rustify"\nversion = "1.2.3"\ndependencies');
});

test("rejects invalid versions and ambiguous Cargo entries before writing", () => {
  const root = fixture();
  const manifest = join(root, "src-tauri/Cargo.toml");
  const before = readFileSync(manifest, "utf8");
  for (const version of ["v1.0.0", "01.0.0", "1.0", "1.0.0-beta.1", "1.0.0+build"]) {
    expect(() => setVersions(root, version)).toThrow();
  }
  expect(() => versionFromTag("1.0.0")).toThrow();
  expect(readFileSync(manifest, "utf8")).toBe(before);
  writeFileSync(manifest, before.replace('version = "1.0.0"', 'version = "1.0.0"\r\nversion = "2.0.0"'));
  expect(() => setVersions(root, "1.2.3")).toThrow("exactamente una versión");
  expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version).toBe("1.0.0");
});

test("extracts exactly the release notes for the tag", () => {
  const changelog = "# Cambios\n\n## [1.1.0]\n\nNuevo.\n\n## [1.0.0]\n\nAnterior.\n";
  expect(releaseNotes(changelog, "v1.0.0")).toBe("## [1.0.0]\n\nAnterior.\n");
  expect(() => releaseNotes(changelog, "v2.0.0")).toThrow("única sección");
  expect(() => releaseNotes("## [1.0.0]\n\n## [1.0.0]\nA", "v1.0.0")).toThrow("única sección");
  expect(() => releaseNotes("## [1.0.0]\n", "v1.0.0")).toThrow("vacías");
});
