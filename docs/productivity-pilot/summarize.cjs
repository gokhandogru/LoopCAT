// Optional local aggregation. Read numeric reports only, never raw project files.
const fs = require("node:fs");
function summarize(reports) {
  const groups = new Map();
  function requireValid(valid) {
    if (!valid) throw Error("Invalid pilot report. Use unmodified count exports.");
  }
  for (const { schema, group, schedule, trials } of reports) {
    requireValid(schema === 1 && ["document", "ui", "review"].includes(group) && [1, 2, 3, 4].includes(schedule));
    requireValid(Array.isArray(trials) && trials.length > 0 && trials.length <= 14);
    for (let i = 0; i < 14; i += 2) {
      const task = i / 2 + 1;
      const key = group + " " + task;
      if (!groups.has(key)) groups.set(key, { group, task, blocked: 0, incomplete: 0, pairs: [] });
      const data = groups.get(key),
        pair = trials.slice(i, i + 2);
      for (const row of pair) {
        requireValid(
          row.task === task && ["current", "preview"].includes(row.build) && ["A", "B"].includes(row.variant)
        );
        requireValid(["pass", "blocked", "incomplete"].includes(row.outcome));
        requireValid(
          ["elapsedMs", "errors", "actions"].every((name) => Number.isSafeInteger(row[name]) && row[name] >= 0)
        );
      }
      if (pair.length === 2) requireValid(pair[0].build !== pair[1].build && pair[0].variant !== pair[1].variant);
      if (pair.some((t) => t.outcome === "blocked")) data.blocked++;
      if (pair.length < 2 || pair.some((t) => t.outcome === "incomplete")) data.incomplete++;
      if (pair.length === 2 && pair.every((t) => t.outcome === "pass"))
        data.pairs.push(Object.fromEntries(pair.map((t) => [t.build, t])));
    }
  }
  return [...groups.values()].map(({ group, task, blocked, incomplete, pairs }) => {
    function median(build, key, scale = 1) {
      if (!pairs.length) return null;
      const values = pairs.map((p) => p[build][key]).sort((a, b) => a - b),
        mid = Math.floor(values.length / 2);
      return (values[mid] + values[Math.floor((values.length - 1) / 2)]) / (2 * scale);
    }
    const currentSec = median("current", "elapsedMs", 1000),
      previewSec = median("preview", "elapsedMs", 1000);
    const worse = pairs.filter((p) => p.preview.errors > p.current.errors).length;
    return {
      group,
      task,
      pairs: pairs.length,
      blocked,
      incomplete,
      currentSec,
      previewSec,
      currentActions: median("current", "actions"),
      previewActions: median("preview", "actions"),
      currentErrors: median("current", "errors"),
      previewErrors: median("preview", "errors"),
      worse,
      decision: blocked ? "BLOCK" : incomplete || worse || !pairs.length || previewSec >= currentSec ? "HOLD" : "REVIEW"
    };
  });
}
if (require.main === module) {
  try {
    if (!process.argv[2]) throw Error();
    console.table(summarize(process.argv.slice(2).map((file) => JSON.parse(fs.readFileSync(file, "utf8")))));
  } catch {
    console.error("Use unmodified local pilot count reports.");
    process.exitCode = 1;
  }
}
module.exports = summarize;
