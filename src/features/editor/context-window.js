import { blockRows } from "./context-layout.js";

// Fenwick tree of measured row heights. Most rows aren't mounted yet. Their
// estimates are replaced as they scroll into view without moving the anchor.
export function heightIndex(count, estimate = 88) {
  const sums = new Float64Array(count + 1);
  const known = new Map();
  function offset(end) {
    let value = end * estimate;
    for (let cursor = end; cursor > 0; cursor -= cursor & -cursor) value += sums[cursor];
    return value;
  }
  return {
    offset,
    measure(index, height) {
      if (!(height > 0) || index < 0 || index >= count) return;
      const delta = height - (known.get(index) || estimate);
      if (!delta) return;
      known.set(index, height);
      for (let cursor = index + 1; cursor <= count; cursor += cursor & -cursor) sums[cursor] += delta;
    },
    locate(position) {
      let low = 0,
        high = count;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (offset(mid + 1) <= position) low = mid + 1;
        else high = mid;
      }
      return Math.min(low, count - 1);
    }
  };
}

export function createContextWindow(viewport, renderBlock) {
  const doc = viewport.ownerDocument;
  const content = doc.createElement("div");
  viewport.append(content);
  let rows = [],
    selected = "",
    positions = new Map(),
    heights = heightIndex(0);
  let first = -1,
    last = -1,
    frame = 0,
    width = 0;
  function paint(force = false) {
    if (!rows.length || !viewport.clientHeight) return;
    const top = viewport.scrollTop;
    const anchor = Math.max(0, heights.locate(top));
    const begin = Math.max(0, anchor - 4);
    const end = Math.min(rows.length, 6 + heights.locate(top + viewport.clientHeight));
    if (!force && begin === first && end === last) return;
    first = begin;
    last = end;
    const focused = viewport.contains(doc.activeElement) ? doc.activeElement.dataset?.contextRow : null;
    const offset = top - heights.offset(anchor);
    const visible = [];
    for (let index = begin; index < end; index++) visible.push(renderBlock(rows[index], selected));
    content.style.paddingBlockStart = heights.offset(begin) + "px";
    content.style.paddingBlockEnd = heights.offset(rows.length) - heights.offset(end) + "px";
    content.replaceChildren(...visible);
    visible.forEach((element, index) => heights.measure(begin + index, element.getBoundingClientRect().height));
    viewport.scrollTop = heights.offset(anchor) + offset;
    if (focused) {
      const replacement = Array.from(content.querySelectorAll("[data-context-row]")).find(
        (item) => item.dataset.contextRow === focused
      );
      (replacement || viewport).focus({ preventScroll: true });
    }
  }
  function show(id, focus = false) {
    const index = positions.get(id);
    selected = id;
    if (index === undefined) return paint(true);
    if (focus || first === -1) {
      content.style.paddingBlockEnd = heights.offset(rows.length) + "px";
      viewport.scrollTop = Math.max(0, heights.offset(index) - viewport.clientHeight / 3);
    }
    paint(true);
    if (focus) {
      const element = content.querySelector('[aria-current="true"]');
      const current = element?.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      if (current && (current.top < bounds.top || current.bottom > bounds.bottom)) {
        viewport.scrollTop += current.top - bounds.top;
      }
      if (current && (current.left < bounds.left || current.right > bounds.right)) {
        element.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }
  }
  viewport.addEventListener(
    "scroll",
    () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          paint();
        });
    },
    { passive: true }
  );
  const observer = new ResizeObserver(() => {
    if (!viewport.clientWidth || !rows.length) return;
    if (width !== viewport.clientWidth) {
      width = viewport.clientWidth;
      heights = heightIndex(rows.length);
      show(selected, true);
    } else paint();
  });
  observer.observe(viewport);
  return {
    set(blocks, activeId) {
      rows = blocks;
      positions = new Map();
      rows.forEach((block, index) => {
        for (const row of blockRows(block)) if (!positions.has(row.id)) positions.set(row.id, index);
      });
      first = last = -1;
      heights = heightIndex(rows.length);
      if (!rows.length) {
        content.removeAttribute("style");
        content.replaceChildren();
        return;
      }
      show(activeId, true);
    },
    show,
    refresh() {
      paint(true);
    }
  };
}
