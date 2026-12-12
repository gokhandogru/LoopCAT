// A small uncompressed ZIP writer for the fixed, generated file set.
function fixtureZip(files) {
  const local = [],
    central = [],
    encoder = new TextEncoder();
  const header = (size, sig) => {
    const view = new DataView(new ArrayBuffer(size));
    view.setUint32(0, sig, true);
    return view;
  };
  let offset = 0,
    directory = 0;
  for (const [name, source] of Object.entries(files)) {
    const path = encoder.encode(name),
      data = typeof source === "string" ? encoder.encode(source) : source;
    let crc = -1;
    for (const value of data) {
      crc ^= value;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const a = header(30, 0x04034b50),
      b = header(46, 0x02014b50);
    a.setUint16(4, 20, true);
    a.setUint16(6, 0x800, true);
    a.setUint16(12, 33, true);
    a.setUint32(14, ~crc, true);
    a.setUint32(18, data.length, true);
    a.setUint32(22, data.length, true);
    a.setUint16(26, path.length, true);
    b.setUint16(4, 20, true);
    new Uint8Array(b.buffer).set(new Uint8Array(a.buffer, 4), 6);
    b.setUint32(42, offset, true);
    local.push(a, path, data);
    central.push(b, path);
    offset += 30 + path.length + data.length;
    directory += 46 + path.length;
  }
  const end = header(22, 0x06054b50);
  for (const key of [8, 10]) end.setUint16(key, central.length / 2, true);
  end.setUint32(12, directory, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...central, end], { type: "application/zip" });
}
function download(name, blob) {
  const link = document.createElement("a");
  link.download = name;
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
const el = (id) => document.getElementById(id);
let schedule = 0,
  group = "",
  trials = [],
  interval = 0,
  started = null,
  elapsed = 0,
  fields = [];
const duration = () => elapsed + (started === null ? 0 : performance.now() - started);
function tick() {
  const time = duration();
  el("clock").textContent =
    String(Math.floor(time / 60000)).padStart(2, "0") + ":" + ((time % 60000) / 1000).toFixed(1).padStart(4, "0");
}
function pause() {
  elapsed = duration();
  started = null;
  clearInterval(interval);
  tick();
}
function trialAt(number) {
  const index = Math.floor(number / 2),
    pattern = (schedule - 1 + index) % 4,
    second = Boolean(number % 2);
  return {
    index,
    task: index + 1,
    build: Boolean(pattern % 2) === second ? "current" : "preview",
    variant: pattern < 2 !== second ? "A" : "B"
  };
}
function showTrial() {
  const next = trialAt(trials.length);
  const task = kit.tasks[next.index];
  el("step").textContent = "Trial " + (trials.length + 1) + " of 14 · Pair " + next.task + " of 7";
  el("build").textContent = (next.build === "current" ? "Current" : "Preview") + " · Set " + next.variant;
  el("title").textContent = task.title;
  el("task").textContent = task.task;
  el("setup").textContent = task.setup;
  el("key").textContent = task.key;
  el("blockers").textContent = "Mark as blocking if observed — " + task.block;
  el("counts").replaceChildren();
  fields = [["actions", "Total editor actions"], ["errors", "Remaining errors"], ...task.metrics];
  for (const [id, label, limit] of fields) {
    const wrapper = document.createElement("label"),
      control = document.createElement("input");
    control.type = "number";
    control.id = "count-" + id;
    control.min = "0";
    control.max = String(limit ?? 999999);
    control.step = "1";
    control.required = true;
    wrapper.textContent = label;
    wrapper.append(control);
    el("counts").append(wrapper);
  }
  el("trial").querySelector("details").open = false;
  el("start").disabled = false;
  el("start").textContent = "Start trial";
  el("stop").disabled = true;
  el("quality").value = "";
  el("score").hidden = true;
  el("fixture").disabled = false;
  elapsed = 0;
  tick();
  window.scrollTo(0, 0);
}
function report() {
  el("trial").hidden = true;
  el("report").hidden = false;
  el("results").replaceChildren();
  for (let i = 0; i < 7; i++) {
    const pair = trials.filter((r) => r.task === i + 1),
      tr = document.createElement("tr");
    const quality = pair.some((r) => r.outcome === "blocked")
      ? "Blocked"
      : pair.some((r) => r.outcome === "incomplete")
        ? "Incomplete"
        : pair.some((r) => r.errors)
          ? "Review errors"
          : "Checked";
    for (const text of [
      kit.tasks[i].title,
      ...["current", "preview"].map(
        (build) => (pair.find((r) => r.build === build).elapsedMs / 1000).toFixed(1) + " s"
      ),
      quality
    ]) {
      const cell = document.createElement("td");
      cell.textContent = text;
      tr.append(cell);
    }
    el("results").append(tr);
  }
  window.scrollTo(0, 0);
}
el("consent").onchange = () => {
  el("begin").disabled = !el("consent").checked;
};
el("begin").onclick = () => {
  if (!el("consent").checked) return;
  schedule = Number(el("order").value);
  group = el("group").value;
  el("intro").hidden = true;
  el("trial").hidden = false;
  el("controls").hidden = false;
  showTrial();
};
el("fixture").onclick = () => {
  const { index, task, variant } = trialAt(trials.length);
  download("synthetic-" + task + "-" + variant + ".zip", fixtureZip(kit.files(index, variant)));
};
el("start").onclick = () => {
  if (started !== null) {
    pause();
    el("start").textContent = "Resume";
    return;
  }
  started = performance.now();
  interval = setInterval(tick, 100);
  el("start").textContent = "Pause";
  el("stop").disabled = false;
  el("fixture").disabled = true;
};
el("stop").onclick = () => {
  pause();
  el("start").disabled = true;
  el("stop").disabled = true;
  el("score").hidden = false;
  el("count-actions").focus();
};
el("score").onsubmit = (event) => {
  event.preventDefault();
  if (started !== null || el("score").hidden || !el("score").reportValidity()) return;
  const { variant, task, build } = trialAt(trials.length);
  const values = Object.fromEntries(fields.map(([id]) => [id, el("count-" + id).valueAsNumber]));
  const outcome = el("quality").value;
  const forced =
    (task === 1 && (values.exceptions !== 5 || values.undo !== 1)) ||
    (task === 4 && (values.reachable !== 150 || values.delivered !== 12)) ||
    (task === 5 && (values.placed !== 2 || values.retained !== 1)) ||
    (task === 7 && (values.correct !== 12 || values.extra > 0));
  if (forced && outcome === "pass") {
    el("status").textContent =
      "Counts show an unmet quality check. Check the counts or mark this trial as blocked or incomplete.";
    el("quality").focus();
    return;
  }
  trials.push({ task, variant, build, elapsedMs: Math.round(elapsed), outcome, ...values });
  el("status").textContent = trials.length + " of 14 trials recorded in memory.";
  el("export").disabled = false;
  if (trials.length === 14) report();
  else showTrial();
};
el("export").onclick = () => {
  if (!trials.length) return;
  const data = { schema: 1, group, schedule, complete: trials.length === 14, trials };
  download("pilot-counts.json", new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
};
el("reset").onclick = () => {
  if (!confirm("Withdraw and erase every in-memory trial? Downloaded reports must be deleted separately.")) return;
  pause();
  trials = [];
  schedule = 0;
  group = "";
  fields = [];
  elapsed = 0;
  tick();
  for (const id of ["trial", "report", "controls", "score"]) el(id).hidden = true;
  for (const id of ["counts", "results", "status"]) el(id).replaceChildren();
  el("consent").checked = false;
  el("order").selectedIndex = 0;
  el("group").selectedIndex = 0;
  el("quality").value = "";
  el("begin").disabled = true;
  el("export").disabled = true;
  el("intro").hidden = false;
  el("consent").focus();
};
