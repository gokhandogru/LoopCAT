// Read pinned Debian data archives only. No package is installed or executed.
// Windows tar.exe and macOS tar use libarchive. Linux needs bsdtar.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
export const debian = JSON.parse(fs.readFileSync(new URL("./spelling-debian-lock.json", import.meta.url), "utf8"));
const directory = ".cache/spelling-debian";
export const independent = new Set([
  "myspell-tl",
  "hunspell-dz",
  "hunspell-eu",
  "hunspell-fr-classical",
  "hunspell-fr-comprehensive",
  "hunspell-fr-revised",
  "hunspell-kk",
  "hunspell-ml",
  "hunspell-de-at",
  "hunspell-de-ch",
  "hunspell-de-de",
  "hunspell-uz",
  "hunspell-gug",
  "hunspell-he"
]);
function tar(args, input) {
  return execFileSync(process.platform === "linux" ? "bsdtar" : "tar", args, { input, maxBuffer: 160 * 1024 * 1024 });
}
export function readDebianDictionaries() {
  fs.mkdirSync(directory, { recursive: true });
  for (const [name, , filename, hash] of debian) {
    if (!independent.has(name)) continue;
    const dest = path.join(directory, name);
    fs.mkdirSync(dest, { recursive: true });
    const archive = dest + ".deb";
    if (!fs.existsSync(archive)) {
      const data = execFileSync(
        "curl",
        [
          "--fail",
          "--silent",
          "--show-error",
          "--retry",
          "2",
          "--max-time",
          "60",
          "https://deb.debian.org/debian/" + filename
        ],
        { maxBuffer: 24 * 1024 * 1024 }
      );
      if (createHash("sha256").update(data).digest("hex") !== hash) throw new Error("Debian file changed: " + name);
      fs.writeFileSync(archive, data);
    }
    const raw = fs.readFileSync(archive);
    if (createHash("sha256").update(raw).digest("hex") !== hash) throw new Error("Invalid Debian checksum: " + name);
    const nested = tar(["-tf", "-"], raw)
      .toString()
      .split(/\r?\n/)
      .find((file) => /^data\.tar\.(xz|gz|zst)$/.test(file));
    if (!nested) throw new Error("Unrecognized package layout " + name);
    const data = tar(["-xOf", "-", nested], raw);
    const paths = tar(["-tf", "-"], data).toString().split(/\r?\n/);
    const approved = paths.filter((file) =>
      /^\.\/usr\/share\/(?:(?:hunspell|myspell\/dicts)\/[A-Za-z0-9._-]+\.(?:aff|dic)|doc\/[a-z0-9-]+\/copyright)$/.test(
        file
      )
    );
    for (const file of approved) {
      const target = path.join(dest, path.basename(file));
      const bytes = tar(["-xOf", "-", file], data);
      if (bytes.length) fs.writeFileSync(target, bytes);
    }
    console.log(name, fs.readdirSync(dest).join(", "));
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) readDebianDictionaries();
