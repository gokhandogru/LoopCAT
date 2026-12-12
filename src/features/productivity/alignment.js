// An order-preserving alignment with a bounded search band. The cost is a
// ranking heuristic, never permission to add a pair to a memory.
const moves = [
  [1, 1],
  [1, 2],
  [2, 1],
  [1, 0],
  [0, 1]
];
const anchors = (s) => (s.match(/\p{N}+|%[a-z]|\{\w+\}/gu) || []).join("|");
function pairCost(a, b, ratio) {
  if (!a || !b) return 1.15;
  const length = Math.abs(Math.log((a.length * ratio + 3) / (b.length + 3)));
  const numbers = anchors(a) === anchors(b) ? 0 : 1.55;
  const punctuation = /[.!?。؟！]$/u.test(a) === /[.!?。؟！]$/u.test(b) ? 0 : 0.28;
  return length + numbers + punctuation;
}
function item(source, target, cost) {
  return {
    source,
    target,
    accepted: false,
    confidence: source && target ? Math.max(1, Math.round(98 * Math.exp(-cost))) : 0
  };
}
export function align(source, target) {
  const n = source.length,
    m = target.length;
  if (!n || !m) return [...source.map((a) => item(a, "", 1)), ...target.map((b) => item("", b, 1))];
  const size = (rows) => rows.reduce((total, row) => total + row.length, 0);
  const ratio = (size(target) + 1) / (size(source) + 1);
  // Successive bands overlap even when one side has many more paragraphs.
  const radius = 18 + Math.ceil(m / n);
  const start = (i) => Math.max(0, Math.round((i * m) / n) - radius);
  const steps = [];
  let previous = new Float64Array(0),
    older = new Float64Array(0);
  for (let i = 0; i <= n; i++) {
    const min = start(i),
      max = Math.min(m, Math.round((i * m) / n) + radius);
    const current = new Float64Array(max - min + 1).fill(Infinity);
    const path = new Uint8Array(current.length);
    for (let j = min; j <= max; j++) {
      if (!i && !j) {
        current[0] = 0;
        continue;
      }
      for (let k = 0; k < moves.length; k++) {
        const [di, dj] = moves[k];
        if (i < di || j < dj) continue;
        const before = (di === 0 ? current : di === 1 ? previous : older)[j - dj - start(i - di)];
        if (!Number.isFinite(before)) continue;
        const a = di === 2 ? source[i - 2] + " " + source[i - 1] : di ? source[i - 1] : "";
        const b = dj === 2 ? target[j - 2] + " " + target[j - 1] : dj ? target[j - 1] : "";
        // An identical number anchors a pair. Prefer a reviewable orphan over
        // absorbing a separate, unnumbered paragraph into that pair.
        const anchorPenalty = di + dj > 2 && anchors(a) && anchors(a) === anchors(b) ? 1 : 0;
        const score = before + pairCost(a, b, ratio) + (di + dj > 2 ? 0.48 : 0) + anchorPenalty;
        if (score < current[j - min]) {
          current[j - min] = score;
          path[j - min] = k;
        }
      }
    }
    steps.push(path);
    older = previous;
    previous = current;
  }
  const pairs = [];
  for (let i = n, j = m; i || j;) {
    const [di, dj] = moves[steps[i][j - start(i)]];
    const a = source.slice(i - di, i).join(" "),
      b = target.slice(j - dj, j).join(" ");
    pairs.push(item(a, b, pairCost(a, b, ratio) + (di + dj > 2 ? 0.48 : 0)));
    i -= di;
    j -= dj;
  }
  return pairs.reverse();
}

export function linkRows(rows, index, action, side = "target", offset = 0) {
  const current = rows[index],
    next = rows[index + 1];
  if (!current) throw Error("No row selected.");
  const a = { ...current, accepted: false, confidence: 0 };
  const b = { ...next, accepted: false, confidence: 0 };
  switch (action) {
    case "unlink":
      if (!a.source || !a.target) return;
      rows.splice(index, 1, item(a.source, "", 1), item("", a.target, 1));
      break;
    case "join":
      if (!next) return;
      for (const field of ["source", "target"]) {
        const left = a[field],
          right = b[field];
        const needsSpace = left && right && !/\s$/u.test(left) && !/^\s/u.test(right);
        a[field] = left + (needsSpace ? " " : "") + right;
      }
      rows.splice(index, 2, a);
      break;
    case "split": {
      if (offset <= 0 || offset >= a[side].length) throw Error("Place the cursor inside the text to split.");
      const part = item("", "", 1);
      part[side] = a[side].slice(offset);
      a[side] = a[side].slice(0, offset);
      rows.splice(index, 1, a, part);
      break;
    }
    case "shift":
      if (!next) return;
      [a[side], b[side]] = [b[side], a[side]];
      rows.splice(index, 2, ...[a, b].filter((r) => r.source || r.target));
      break;
  }
}
export function acceptedEntries(rows, p) {
  const approved = rows.filter((pair) => pair.accepted && pair.source.trim() && pair.target.trim());
  if (!approved.length) throw Error("Approve at least one pair.");
  return approved.map(({ source, target }) => ({
    source,
    target,
    sourceLang: p.sourceLang,
    targetLang: p.targetLang,
    projectName: "LoopCAT alignment"
  }));
}
