import { align, linkRows, acceptedEntries } from "./alignment.js";

const pick = (data, keys) => Object.fromEntries(keys.filter((k) => data?.[k] !== undefined).map((k) => [k, data[k]]));
export function clientTemplate(p, name, suffix) {
  if (p.assignmentContext) throw Error("Use a personal project for this action.");
  return {
    name,
    sourceLang: p.sourceLang,
    targetLang: p.targetLang,
    activeTermBaseId: p.activeTermBaseId,
    resourceLinks: (p.resourceLinks || []).map((link) =>
      pick(link, ["resourceId", "type", "role", "priority", "lookup", "qa", "penalty", "contribute", "name"])
    ),
    qualityProfile: pick(p.qualityProfile, [
      "standard",
      "reviewDepth",
      "riskTolerance",
      "terminologyStrictness",
      "tone",
      "audience"
    ]),
    qaSettings: Object.fromEntries(
      Object.entries(p.qaSettings || {}).filter(([, v]) => typeof v === "boolean" || typeof v === "number")
    ),
    savedViews: (p.savedViews || []).map((v) => ({
      name: v.name,
      group: v.group,
      scope: v.scope,
      issue: ["type", "severity"].includes(v.group) ? v.issue : "",
      filters: pick(v.filters, ["status", "reviewState", "scope", "aiState", "caseSensitive", "regex"])
    })),
    contextLimits: { defaults: pick(p.contextLimits?.defaults, ["characters", "bytes", "pixels", "font"]) },
    repetitionMode: p.repetitionMode || "review",
    deliverySuffix: suffix
  };
}
export function resolveLinks(template, resources) {
  const available = new Map(resources.map((r) => [r.id, r]));
  return template.resourceLinks.map((link) => {
    const current = available.get(link.resourceId);
    if (
      !current ||
      current.archived ||
      link.type !== current.type ||
      current.readOnly ||
      (link.type === "tm"
        ? current.sourceLang !== template.sourceLang || current.targetLang !== template.targetLang
        : ![template.sourceLang, template.targetLang].every((lang) =>
            (current.languages || [current.sourceLang, current.targetLang]).includes(lang)
          ))
    )
      return { ...link, missing: true };
    return { ...link, name: current.name, cachedName: current.name };
  });
}
export function installClientTools(host, ui) {
  const { document, session, localStorage, window, status } = host;
  const { el, row, button, select, input, dialog, t } = ui;
  const store = "loopcat.personal.client-templates.v1";
  const read = () => JSON.parse(localStorage.getItem(store) || "[]");
  const write = (data) => localStorage.setItem(store, JSON.stringify(data));
  function templates(canSave) {
    const p = session.getProject();
    const panel = dialog("Client templates");
    const list = read();
    const menu = select("Client template", [["", "Choose a template"], ...list.map((v, i) => [String(i), v.name])]);
    const title = input("New project name");
    const create = button(
      "Create project",
      async () => {
        const v = list[menu.value];
        const links = resolveLinks(v, await host.listResources());
        if (links.some((link) => link.missing)) throw Error("Resolve missing resources first.");
        if (!title.value.trim()) throw Error("Enter a name.");
        const project = await host.createProject({
          name: title.value.trim(),
          sourceLang: v.sourceLang,
          targetLang: v.targetLang,
          resourcePlan: { configured: true, resourceLinks: links, activeTermBaseId: v.activeTermBaseId },
          productivityTemplate: clientTemplate({ ...v, resourceLinks: links }, v.name, v.deliverySuffix)
        });
        panel.close();
        await host.openCreatedProject(project.id);
      },
      true
    );
    create.disabled = true;
    const remove = button("Delete template", () => {
      if (!list[menu.value] || !window.confirm(t("Delete template") + " · " + list[menu.value].name + "?")) return;
      write(list.filter((_, i) => String(i) !== menu.value));
      panel.close();
      templates(canSave);
    });
    panel.tools.append(menu, title, remove);
    panel.actions.append(create);
    panel.body.append(el("p", t("Save a client template from a personal project.")));
    menu.onchange = async () => {
      const v = list[menu.value];
      create.disabled = true;
      panel.body.replaceChildren();
      if (!v) return;
      const resources = await host.listResources();
      if (v !== list[menu.value]) return;
      panel.body.append(el("h3", v.name + " · " + v.sourceLang + " → " + v.targetLang));
      const links = resolveLinks(v, resources);
      for (const link of links)
        panel.body.append(el("p", (link.missing ? t("Missing resource") + " · " : "") + link.name + " · " + link.role));
      create.disabled = links.some((link) => link.missing);
    };
    if (canSave && p && !p.assignmentContext) {
      const name = input("Template name");
      const suffix = input("Delivery suffix", p.deliverySuffix || p.targetLang);
      panel.tools.append(
        row(
          name,
          suffix,
          button("Save client template", async () => {
            const key = name.value.trim();
            if (!key) throw Error("Enter a name.");
            if (list.some((v) => v.name === key) && !window.confirm(t("Replace template?"))) return;
            if (!suffix.value.trim() || suffix.value.length > 48) throw Error("Invalid filename.");
            const data = clientTemplate(p, key, suffix.value.trim());
            await host.saveProject({ ...p, deliverySuffix: data.deliverySuffix });
            write([...list.filter((v) => v.name !== key), data]);
            panel.close();
            templates(true);
          })
        )
      );
    }
  }

  function alignment() {
    const p = session.getProject();
    if (!p || p.assignmentContext) throw Error("Use a personal project for this action.");
    const panel = dialog("Align documents");
    const a = input("Source document", "", "file"),
      b = input("Translated document", "", "file");
    const name = input("Reference memory", p.name + " · " + t("Alignment"));
    const count = el("strong");
    let rows = [],
      page = 0;
    const valid = (s) => s.source.trim() && s.target.trim();
    const update = () =>
      (count.textContent =
        t("Approved") + " " + rows.filter((r) => r.accepted && valid(r)).length + " / " + rows.length);
    const parse = async (file, sl, tl) => {
      const result = await host.parse(file, sl, tl);
      const lines = result.map((s) => (typeof s === "string" ? s : s.source || s.text || "")).filter((s) => s.trim());
      if (!lines.length) throw Error("No segments in this scope.");
      return lines;
    };
    const prepare = button(
      "Align documents",
      async () => {
        const left = a.files[0],
          right = b.files[0];
        if (!left || !right) throw Error("Select files.");
        if (rows.some((r) => r.accepted) && !window.confirm(t("Clear approvals and realign?"))) return;
        const source = await parse(left, p.sourceLang, p.targetLang);
        panel.signal.throwIfAborted();
        if (left !== a.files[0] || right !== b.files[0]) return;
        const target = await parse(right, p.targetLang, p.sourceLang);
        panel.signal.throwIfAborted();
        if (left !== a.files[0] || right !== b.files[0] || session.getProject()?.id !== p.id) return;
        rows = align(source, target);
        page = 0;
        render();
      },
      true
    );
    panel.tools.append(
      row(el("strong", t("Source") + " · " + p.sourceLang), a),
      row(el("strong", t("Target") + " · " + p.targetLang), b),
      prepare
    );
    panel.body.append(el("p", t("Review the proposed pairs. Only approved pairs enter the reference memory.")));
    function render() {
      const size = 25,
        total = Math.ceil(rows.length / size);
      page = Math.max(0, Math.min(page, total - 1));
      const visible = rows.slice(page * size, (page + 1) * size);
      panel.body.replaceChildren();
      const prev = button("Previous page", () => {
        page--;
        render();
      });
      const next = button("Next page", () => {
        page++;
        render();
      });
      prev.disabled = !page;
      next.disabled = page + 1 >= total;
      panel.body.append(
        row(
          prev,
          el("span", page + 1 + " / " + total),
          next,
          button("Approve visible pairs", () => {
            for (const r of visible) r.accepted = !!valid(r);
            render();
          }),
          button("Realign", () => {
            if (rows.some((r) => r.accepted) && !window.confirm(t("Clear approvals and realign?"))) return;
            rows = align(rows.map((r) => r.source).filter(Boolean), rows.map((r) => r.target).filter(Boolean));
            render();
          })
        )
      );
      for (const [j, pair] of visible.entries()) {
        const index = page * size + j;
        const item = el("article", "", "pt-item");
        const box = input("Approved", pair.accepted, "checkbox");
        box.disabled = !valid(pair);
        box.onchange = () => {
          pair.accepted = box.checked;
          update();
        };
        const tools = row(
          box,
          el("strong", String(index + 1)),
          el("small", pair.confidence ? t("Confidence") + " " + pair.confidence + "%" : t("Manual review"))
        );
        const text = row();
        for (const [field, caption] of [
          ["source", "Source"],
          ["target", "Target"]
        ]) {
          const area = el("textarea");
          area.value = pair[field];
          area.setAttribute("aria-label", t(caption));
          area.dir = "auto";
          area.oninput = () => {
            pair[field] = area.value;
            pair.accepted = box.checked = false;
            box.disabled = !valid(pair);
            pair.confidence = 0;
            tools.querySelector("small").textContent = t("Manual review");
            update();
          };
          text.append(area);
          tools.append(
            button(field === "source" ? "Split source" : "Split target", () => {
              linkRows(rows, index, "split", field, area.selectionStart);
              render();
            })
          );
        }
        tools.append(
          button("Unlink", () => {
            linkRows(rows, index, "unlink");
            render();
          }),
          button("Join next", () => {
            linkRows(rows, index, "join");
            render();
          }),
          button("Swap targets", () => {
            linkRows(rows, index, "shift");
            render();
          })
        );
        item.append(tools, text);
        panel.body.append(item);
      }
      update();
      panel.actions.replaceChildren(
        count,
        name,
        button("Export TMX", () => output(false)),
        button("Create reference TM", () => output(true), true)
      );
    }
    function clear() {
      rows = [];
      panel.body.replaceChildren();
      panel.actions.replaceChildren();
    }
    a.onchange = b.onchange = clear;
    async function output(importMemory) {
      const entries = acceptedEntries(rows, p);
      const title = name.value.trim();
      if (!title) throw Error("Enter a name.");
      if (session.getProject()?.id !== p.id) throw Error("Project changed.");
      const text = host.buildTmx(entries, { sourceLang: p.sourceLang, targetLang: p.targetLang, tmName: title });
      if (!importMemory) return host.download("alignment.tmx", text, "application/xml");
      const file = new File([text], "alignment.tmx", { type: "application/xml" });
      const result = await host.transfer.importFile(file, {
        type: "tm",
        name: title,
        sourceLang: p.sourceLang,
        targetLang: p.targetLang,
        projectName: "LoopCAT alignment"
      });
      if (result.invalid || result.cancelled || !result.imported)
        throw Error("Check the imported resource before linking it.");
      const latest = session.getProject();
      if (latest?.id !== p.id) throw Error("Project changed.");
      const link = {
        resourceId: result.resource.id,
        name: result.resource.name,
        type: "tm",
        role: "reference",
        lookup: true,
        priority: latest.resourceLinks.length,
        penalty: 0
      };
      await host.saveProject({ ...latest, resourceLinks: [...latest.resourceLinks, link] });
      status(t("Reference memory created") + " · " + result.imported, "saved");
      panel.close();
    }
  }
  const clientBtn = button("Client templates", () => templates(false));
  clientBtn.id = "clientTemplatesBtn";
  document.querySelector("#newProjectBtn").after(clientBtn);
  const alignBtn = button("Align documents", alignment);
  alignBtn.id = "alignDocumentsBtn";
  document.querySelector("#projectSettingsBtn").after(
    button("Client templates", () => templates(true)),
    alignBtn
  );
}
