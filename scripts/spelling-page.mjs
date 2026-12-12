// Optional static, script-free download page for a local folder or HTTPS host.
import path from "node:path";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { SPELLING_ROOT } from "../src/features/spelling/catalog-seed.js";
import { verifyStagedSpellingRelease } from "./spelling-publish.mjs";

const escape = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export function spellingPage(catalog) {
  const rows = [...catalog.releases]
    .sort((a, b) => a.title.localeCompare(b.title, "en"))
    .map((item) => {
      const { id, version, bytes, sha256 } = item;
      return `<tr>
      <th scope="row"><a href="packs/${sha256}.spellpack" download="${id}-${version}.spellpack">${escape(item.title)}</a>
      <small>${escape(item.locales.join(", "))}</small></th>
      <td>${version}<small>${(bytes / 1048576).toFixed(2)} MiB</small></td>
      <td>${escape(item.license)}<small><a href="${escape(item.source)}" rel="noreferrer">Source</a></small>
        <details><summary>SHA-256</summary><code>${sha256}</code></details></td>
      </tr>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>LoopCAT offline dictionaries</title>
<style>
:root{color-scheme:light dark;font:100%/1.5 system-ui,sans-serif}
body{max-width:64rem;margin:3rem auto;padding:0 1rem}
a{color:light-dark(#065c65,#82e8d2);text-underline-offset:.2em}
table{width:100%;text-align:left;border-collapse:collapse;table-layout:fixed}
th,td{padding:1em .45em;border-bottom:1px solid #83838360;vertical-align:top;overflow-wrap:anywhere}
th:nth-child(2){width:20%}
small{display:block;font-weight:400;margin-top:.25em}
details{margin-top:.4em;font-size:.875em}
summary{cursor:pointer}
</style></head>
<body><main>
<h1>LoopCAT offline dictionaries</h1>
<p>Choose a language to save its dictionary. Open <strong>Spelling → Language packs → Install from file</strong> in LoopCAT and select the downloaded <code>.spellpack</code>. If your browser opens the file, use <strong>Save link as</strong> instead.</p>
<p>The catalogue contains ${catalog.releases.length} packs. Use your browser’s Find command to search for a language or locale. Each file includes its licence and notices.</p>
<p><a href="index.json" download="index.json">Download signed catalogue</a> · Revision ${catalog.sequence} · Valid until ${escape(catalog.expiresAt.slice(0, 10))} UTC. Signed packs can be verified offline independently.</p>
<table><thead><tr><th>Dictionary</th><th>Version</th><th>Licence and source</th></tr></thead>
<tbody>${rows}</tbody></table>
</main></body></html>\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [directory, root = SPELLING_ROOT] = process.argv.slice(2);
  if (!directory) throw new Error("Specify a directory containing a verified spelling release.");
  const catalog = await verifyStagedSpellingRelease(directory, root);
  await writeFile(path.join(directory, "dictionaries.html"), spellingPage(catalog), { flag: "wx" });
  console.log("Created download page for " + catalog.releases.length + " dictionaries.");
}
