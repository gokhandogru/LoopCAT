// Pin source checkouts and preserve their data notices. The generated unsigned
// review is a separate step from the operator's release-signing command.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { debian, readDebianDictionaries } from "./spelling-debian.mjs";
import { libreOfficeNotices, supplements, debianLocales, licenseFiles } from "./spelling-rights.mjs";
export const sources = {
  lib: { url: "https://github.com/LibreOffice/dictionaries", ref: "79195b017e6d70151337856c59e7d13d311d6630" },
  woo: { url: "https://github.com/wooorm/dictionaries", ref: "8cfea406b505e4d7df52d5a19bce525df98c54ab" }
};
const hash = (data) => createHash("sha256").update(data).digest("hex");
const lib = ".cache/spelling-lib";
const woo = ".cache/spelling-woo";
function loadSources(fetch) {
  for (const [name, { url, ref }] of Object.entries(sources)) {
    const dir = ".cache/spelling-" + name;
    const run = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
    if (fetch && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      run("init", "--quiet");
      run("config", "core.autocrlf", "false");
      run("fetch", "--depth=1", "--no-tags", url, ref);
      run("checkout", "--detach", "--quiet", ref);
    }
    if (run("rev-parse", "HEAD") !== ref || run("status", "--porcelain"))
      throw new Error("Missing or modified dictionary source " + name);
  }
}
function localesFor(folder, name) {
  const file = path.join(lib, folder, "dictionaries.xcu");
  const xcu = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  for (const node of xcu.split("</node>")) {
    if (!node.includes(name + ".aff") || !node.includes("DICT_SPELL")) continue;
    const content = node.match(/oor:name="Locales"[^>]*>[\s\S]*?<value>([\s\S]*?)<\/value>/)?.[1];
    if (content)
      return [
        ...new Set(
          content
            .replace(/<[^>]+>/g, " ")
            .trim()
            .split(/\s+/)
            .map((locale) => Intl.getCanonicalLocales(locale.replaceAll("_", "-"))[0])
        )
      ];
  }
  return [];
}
const starter = new Set(["en_US", "en_GB", "ar", "tr_TR", "es_ES", "ca"]);
const known = {
  tr_TR: ["MPL-2.0", ["README.txt", "LICENSE"]],
  ar: ["GPL-2.0+ OR LGPL-2.1+ OR MPL-1.1+", ["AUTHORS.txt", "README_ar.txt", "COPYING.txt", "../es/MPL-1.1.txt"]],
  ca: ["LGPL-2.1+ OR GPL-2.0+", ["README_ca.txt", "../es/LGPLv2.1.txt"]],
  es: ["GPL-3.0+ OR LGPL-3.0+ OR MPL-1.1+", ["README_hunspell_es.txt", "LICENSE.md", "MPL-1.1.txt"]]
};
function rights(folder, name) {
  if (folder === "en") {
    const british = name === "en_GB" || name === "en_ZA";
    return [
      british ? "LGPL" : "SCOWL and Ispell notices",
      ["README_" + name + ".txt", ...(british ? ["../es/LGPLv2.1.txt"] : [])]
    ];
  }
  return known[folder] || libreOfficeNotices[folder];
}
function encodedNotice(file) {
  const bytes = fs.readFileSync(file);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
function titleFor(locales) {
  return new Intl.DisplayNames("en", { type: "language" }).of(locales[0]);
}
function prepare(input, output) {
  const { id, version, locales, title, license, source, aff, dic, credits } = input;
  const dir = path.join(output, id);
  fs.mkdirSync(dir, { recursive: true });
  const paths = { aff, dic, notices: path.join(dir, "notices.txt") };
  const encoding = fs
    .readFileSync(aff)
    .toString("latin1")
    .match(/^SET\s+([-\w]+)/im)?.[1];
  let note = "";
  if (encoding && /^ISO8859-(1|2|7|15)$/i.test(encoding)) {
    // Both Indonesian inputs are valid UTF-8 despite the legacy SET line.
    const decoder = new TextDecoder(id === "id-id" ? "UTF-8" : encoding, { fatal: true });
    for (const [key, file] of Object.entries({ aff, dic })) {
      const raw = fs.readFileSync(file);
      if (id !== "id-id" && encoding === "ISO8859-1" && raw.some((b) => b >= 128 && b <= 159))
        throw new Error("Ambiguous encoding for " + id);
      let converted = decoder.decode(raw);
      if (key === "aff") converted = converted.replace(/^SET\s+[-\w]+/im, "SET UTF-8");
      paths[key] = path.join(dir, "dictionary." + key);
      fs.writeFileSync(paths[key], converted);
    }
    note =
      id === "id-id"
        ? "LoopCAT corrected the SET declaration to UTF-8 on 2026-12-12."
        : "LoopCAT converted the dictionary and affix rules from " +
          encoding +
          " to UTF-8 and updated the SET declaration on 2026-12-12.";
  }
  const text = [
    title,
    source,
    license,
    note,
    ...credits.map((file) => path.basename(file) + "\n\n" + encodedNotice(file))
  ]
    .filter(Boolean)
    .join("\n\n");
  fs.writeFileSync(paths.notices, text);
  const checksums = Object.fromEntries(Object.entries(paths).map(([k, file]) => [k, hash(fs.readFileSync(file))]));
  return { id, version, title, locales, license, source, paths, checksums };
}

export function prepareInventory(output, preview = false) {
  const packs = [];
  const excluded = [];
  fs.mkdirSync(output, { recursive: true });
  for (const aff of fs.globSync(lib + "/**/*.aff").sort()) {
    const folder = path.relative(lib, aff).split(path.sep)[0];
    const name = path.basename(aff, ".aff");
    if (preview && !starter.has(name)) continue;
    if (name === "hu_HU") {
      excluded.push({
        source: "lib",
        name,
        reason: "Mixed legacy flags in UTF-8 rules. Use the UTF-8 Hungarian release from wooorm."
      });
      continue;
    }
    const notice = rights(folder, name);
    if (!notice) {
      excluded.push({
        source: "lib",
        name,
        reason: "No dictionary-specific redistribution notice in the pinned source."
      });
      continue;
    }
    const locales = localesFor(folder, name);
    if (!locales.length) {
      excluded.push({ source: "lib", name, reason: "Missing declared locales" });
      continue;
    }
    const [license, files] = notice;
    const title =
      name === "ar"
        ? "Arabic"
        : name === "ca"
          ? "Catalan"
          : name === "ca-valencia"
            ? "Valencian"
            : name === "nl_NL"
              ? "Dutch"
              : titleFor(locales) + (folder === "de" ? " (extended)" : "");
    const id = name.toLowerCase().replaceAll("_", "-");
    const source = sources.lib.url + "/tree/" + sources.lib.ref + "/" + folder;
    const credits = files.map((file) => path.join(lib, folder, file));
    packs.push(
      prepare(
        { id, version: "1.0.0", title, locales, license, source, aff, dic: aff.replace(/\.aff$/, ".dic"), credits },
        output
      )
    );
  }
  if (!preview) {
    for (const name of [...supplements, "hu"]) {
      if (name === "tlh") {
        excluded.push({
          source: "woo",
          name,
          reason: "Private-use glyphs are outside the editor tokenizer. Use the Latin Klingon release."
        });
        continue;
      }
      const prefix = path.join(woo, "dictionaries", name);
      const { license } = JSON.parse(fs.readFileSync(path.join(prefix, "package.json"), "utf8"));
      const id = name.toLowerCase();
      const locales = Intl.getCanonicalLocales(name);
      const source = sources.woo.url + "/tree/" + sources.woo.ref + "/dictionaries/" + name;
      const credits = [path.join(prefix, "license"), path.join(prefix, "readme.md"), ...licenseFiles(license)];
      const title = titleFor(locales) + (name === "el-polyton" ? " (polytonic)" : "");
      packs.push(
        prepare(
          {
            id,
            version: "1.0.0",
            title,
            locales,
            license,
            source,
            aff: path.join(prefix, "index.aff"),
            dic: path.join(prefix, "index.dic"),
            credits
          },
          output
        )
      );
    }
    for (const [name, [locale, license, variant]] of Object.entries(debianLocales)) {
      const prefix = path.join(".cache/spelling-debian", name);
      const file = fs.readdirSync(prefix).find((file) => file.endsWith(".aff"));
      const aff = path.join(prefix, file);
      const id = name.replace(/^(hunspell|myspell)-/, "");
      const locales = locale === "fr-FR" ? localesFor("fr_FR", "fr") : Intl.getCanonicalLocales(locale);
      const source = "https://deb.debian.org/debian/" + debian.find((row) => row[0] === name)[2];
      const credits = [path.join(prefix, "copyright"), ...licenseFiles(license)];
      const title = titleFor(locales) + (variant ? " (" + variant + ")" : "");
      packs.push(
        prepare(
          { id, version: "1.0.0", title, locales, license, source, aff, dic: aff.replace(/\.aff$/, ".dic"), credits },
          output
        )
      );
    }
    // Keep an explicit disposition for mirrored or repackaged sources as well.
    for (const name of fs.readdirSync(path.join(woo, "dictionaries")).sort()) {
      if (name !== "hu" && !supplements.includes(name))
        excluded.push({
          source: "woo",
          name,
          reason: "Covered by the upstream locale or variant already selected from LibreOffice or Debian."
        });
    }
    for (const [name] of debian) {
      if (!debianLocales[name])
        excluded.push({
          source: "deb",
          name,
          reason: "Covered by the upstream locale or variant already selected from LibreOffice or wooorm."
        });
    }
  }
  const issued = Date.now();
  const review = {
    sequence: preview ? 1 : 2,
    issuedAt: new Date(issued).toISOString(),
    expiresAt: new Date(issued + 89 * 86400000).toISOString(),
    revoked: [],
    revokedKeys: [],
    packs
  };
  fs.writeFileSync(path.join(output, "review.json"), JSON.stringify(review, null, 2));
  fs.writeFileSync(path.join(output, "excluded.json"), JSON.stringify(excluded, null, 2));
  console.log(packs.length, "prepared,", excluded.length, "alternative or excluded sources.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadSources(process.argv.includes("--fetch"));
  if (process.argv.includes("--fetch")) readDebianDictionaries();
  prepareInventory(process.argv[2] || ".cache/spelling-review", process.argv.includes("--starter"));
}
