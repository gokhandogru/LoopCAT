export function createUi({ document, translate, status }) {
  const t = translate;
  function el(tag, text = "", cls = "") {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== "") node.textContent = text;
    return node;
  }
  function button(label, fn, primary = false) {
    const b = el("button", t(label), primary ? "primary" : "");
    b.type = "button";
    b.addEventListener("click", async (event) => {
      if (b.disabled) return;
      b.disabled = true;
      const panel = b.closest("dialog");
      const feedback = panel?.querySelector(".pt-error");
      if (feedback) feedback.textContent = "";
      try {
        await fn(event);
      } catch (e) {
        if (e.name === "AbortError") return;
        if (feedback && panel.open) feedback.textContent = t(e.message);
        else status(t(e.message), "dirty");
      } finally {
        b.disabled = false;
      }
    });
    return b;
  }
  /** @param {any} label @param {any} [value] @param {string} [type] */
  function input(label, value = "", type = "text") {
    const node = el("input");
    node.type = type;
    node.setAttribute("aria-label", t(label));
    if (type === "checkbox") node.checked = !!value;
    else if (type !== "file") node.value = value;
    node.placeholder = t(label);
    return node;
  }
  function select(label, choices, value) {
    const node = el("select");
    node.setAttribute("aria-label", t(label));
    for (const [id, name] of choices) {
      const o = el("option", t(name));
      o.value = id;
      node.append(o);
    }
    if (value !== undefined) node.value = value;
    return node;
  }
  function row(...children) {
    const out = el("div", "", "pt-row");
    out.append(...children);
    return out;
  }
  function dialog(title) {
    const root = el("dialog", "", "pt-dialog");
    root.setAttribute("aria-label", t(title));
    const cancel = new AbortController();
    const close = () => root.close();
    const error = el("div", "", "pt-error");
    error.setAttribute("role", "alert");
    const header = el("header");
    const actions = el("footer");
    const body = el("div", "", "pt-body");
    const tools = el("div", "", "pt-tools");
    header.append(el("h2", t(title)), button("Close", close));
    root.append(header, tools, error, body, actions);
    document.body.append(root);
    root.addEventListener(
      "close",
      () => {
        cancel.abort();
        root.remove();
      },
      { once: true }
    );
    root.showModal();
    return { root, body, tools, actions, close, signal: cancel.signal, error };
  }
  function paged(panel, items, render) {
    let page = 0;
    const draw = () => {
      const limit = 50;
      const count = Math.ceil(items.length / limit);
      panel.body.replaceChildren();
      if (count > 1) {
        const prev = button("Previous page", () => {
          page--;
          draw();
        });
        const next = button("Next page", () => {
          page++;
          draw();
        });
        prev.disabled = !page;
        next.disabled = page + 1 >= count;
        panel.body.append(row(prev, el("span", page + 1 + " / " + count), next));
      }
      for (const item of items.slice(page * limit, (page + 1) * limit)) panel.body.append(render(item));
      panel.body.scrollTop = 0;
    };
    draw();
  }
  return { el, t, button, input, select, row, dialog, paged };
}
