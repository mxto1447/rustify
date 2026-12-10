import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function requireVersion(version) {
  if (!stableVersion.test(version)) {
    throw new Error(`Versión estable inválida: ${version}. Usa MAJOR.MINOR.PATCH.`);
  }
  return version;
}

export function versionFromTag(tag) {
  if (!tag?.startsWith("v")) {
    throw new Error(`Etiqueta inválida: ${tag}. Usa vMAJOR.MINOR.PATCH.`);
  }
  return requireVersion(tag.slice(1));
}

function packageSection(text, header, name) {
  const escapedHeader = header.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sections = text.match(new RegExp(`^${escapedHeader}[^\\r\\n]*\\r?\\n[\\s\\S]*?(?=^\\[|(?![\\s\\S]))`, "gm")) ?? [];
  const matches = name
    ? sections.filter((section) => new RegExp(`^name = "${name}"[ \\t]*\\r?$`, "m").test(section))
    : sections;
  if (matches.length !== 1) {
    throw new Error(`No se encontró exactamente una sección ${header} ${name ?? ""}.`);
  }
  const versions = [...matches[0].matchAll(/^version = "([^"]+)"[ \t]*\r?$/gm)];
  if (versions.length !== 1) {
    throw new Error(`No se encontró exactamente una versión en ${header} ${name ?? ""}.`);
  }
  return { section: matches[0], version: versions[0][1] };
}

export function loadVersionFiles(root) {
  const read = (file) => readFileSync(resolve(root, file), "utf8");
  const packageText = read("package.json");
  const lockText = read("package-lock.json");
  const tauriText = read("src-tauri/tauri.conf.json");
  const cargoText = read("src-tauri/Cargo.toml");
  const cargoLockText = read("src-tauri/Cargo.lock");
  const pkg = JSON.parse(packageText);
  const lock = JSON.parse(lockText);
  const tauri = JSON.parse(tauriText);
  if (pkg.name !== "rustify" || lock.name !== "rustify" || lock.packages?.[""]?.name !== "rustify") {
    throw new Error("Los archivos npm no describen el paquete rustify.");
  }
  const cargo = packageSection(cargoText, "[package]");
  const cargoLock = packageSection(cargoLockText, "[[package]]", "rustify");
  const versions = {
    "package.json": pkg.version,
    "package-lock.json": lock.version,
    "package-lock.json packages[\"\"]": lock.packages[""].version,
    "src-tauri/tauri.conf.json": tauri.version,
    "src-tauri/Cargo.toml": cargo.version,
    "src-tauri/Cargo.lock": cargoLock.version,
  };
  for (const [file, version] of Object.entries(versions)) {
    if (typeof version !== "string") throw new Error(`Falta la versión en ${file}.`);
    requireVersion(version);
  }
  return { pkg, lock, tauri, cargoText, cargoLockText, cargo, cargoLock, versions };
}

export function checkVersions(root, tag) {
  const { versions } = loadVersionFiles(root);
  const expected = tag === undefined ? versions["package.json"] : versionFromTag(tag);
  const mismatches = Object.entries(versions).filter(([, version]) => version !== expected);
  if (mismatches.length) {
    throw new Error(`Las versiones no coinciden con ${expected}: ${mismatches.map(([file, version]) => `${file}=${version}`).join(", ")}`);
  }
  return expected;
}

export function setVersions(root, version) {
  requireVersion(version);
  const files = loadVersionFiles(root);
  files.pkg.version = version;
  files.lock.version = version;
  files.lock.packages[""].version = version;
  files.tauri.version = version;
  const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
  const replaceSection = (text, section) =>
    text.replace(section.section, section.section.replace(/^version = "[^"]+"[ \t]*(?=\r?$)/m, `version = "${version}"`));
  const output = {
    "package.json": json(files.pkg),
    "package-lock.json": json(files.lock),
    "src-tauri/tauri.conf.json": json(files.tauri),
    "src-tauri/Cargo.toml": replaceSection(files.cargoText, files.cargo),
    "src-tauri/Cargo.lock": replaceSection(files.cargoLockText, files.cargoLock),
  };
  for (const [file, text] of Object.entries(output)) writeFileSync(resolve(root, file), text);
  checkVersions(root);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , command, argument, ...extra] = process.argv;
  try {
    if (extra.length || (command === "--set" && !argument) || (command !== "--set" && command !== "--check")) {
      throw new Error("Uso: bun run scripts/version.mjs --check [vX.Y.Z] | --set X.Y.Z");
    }
    if (command === "--set") {
      setVersions(process.cwd(), argument);
      console.log(`Versión actualizada a ${argument}.`);
    } else {
      console.log(`Versiones coherentes: ${checkVersions(process.cwd(), argument)}.`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
