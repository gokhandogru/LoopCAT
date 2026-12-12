function promptForOriginal(ui, type, files) {
  const { node, button, t, dialog, field, select, safeMetadata } = ui;
  return new Promise((resolve) => {
    const located = !files.length;
    const input = located
      ? node("input", { type: "file", accept: type === "tm" ? ".tmx" : ".tbx,.csv,.tsv,.txt,.xlsx" })
      : select(
          "Original resource file",
          files.map((file, index) => [
            file.id,
            index +
              1 +
              ". " +
              safeMetadata(file.fileName) +
              " · " +
              file.occurrences.length +
              " " +
              t("entries") +
              " · " +
              file.sha256.slice(0, 10)
          ]),
          files[0].id,
          { literalChoices: true }
        );
    const body = node(
      "div",
      { className: "resource-dialog-form" },
      node(
        "p",
        {},
        t(
          located
            ? "Only choose the original file used for this resource. Each source must match exactly one library entry."
            : "Choose the original file to update."
        )
      ),
      field(located ? "Locate original file" : "Original resource file", input),
      node(
        "p",
        {},
        t(
          "Existing entries only. New library entries stay in the library. Other languages and hidden sheets remain in the file."
        )
      ),
      located &&
        node(
          "p",
          {},
          t(
            "Only the selected language pair enters the library. The complete original travels with shared project packages."
          )
        )
    );
    let view,
      selected = null;
    const confirm = button(
      "Export updated copy",
      () => {
        selected = located ? input.files?.[0] : input.value;
        if (selected) view.close();
      },
      { className: "primary", disabled: located }
    );
    if (located)
      input.addEventListener("change", () => {
        confirm.disabled = !input.files?.length;
      });
    view = dialog(located ? "Original file unavailable" : "Update a copy of the original", body, [
      button("Cancel", () => view.close()),
      ...(located
        ? [
            button("Download recovery file", () => {
              selected = { recovery: true };
              view.close();
            })
          ]
        : []),
      confirm
    ]);
    view.addEventListener("close", () => resolve(selected), { once: true });
  });
}

function chooseOccurrences(ui, type, { entry, indices, rows }) {
  const { node, t, button, dialog } = ui;
  const source = type === "tm" ? "source" : "sourceTerm",
    target = type === "tm" ? "target" : "targetTerm";
  return new Promise((resolve) => {
    let boxes,
      view,
      selected = null;
    const apply = button(
      "Export updated copy",
      () => {
        selected = indices.filter((_, index) => boxes[index].checked);
        if (selected.length) view.close();
      },
      { className: "primary", disabled: true }
    );
    boxes = indices.map(() =>
      node("input", {
        type: "checkbox",
        onchange: () => {
          apply.disabled = !boxes.some((box) => box.checked);
        }
      })
    );
    const content = node(
      "div",
      { className: "resource-dialog-form" },
      node("p", {}, t("Choose which original occurrences to update.")),
      node("p", { "data-i18n-skip": true }, entry[source] + " → " + entry[target]),
      rows.map((row, index) => {
        const ordinal = row.originalLocation?.unit ?? row.originalLocation?.row ?? indices[index];
        return node(
          "label",
          {},
          boxes[index],
          " " + t("Original entry") + " " + (ordinal + 1) + " · ",
          node("span", { "data-i18n-skip": true }, row[source] + " → " + row[target])
        );
      })
    );
    view = dialog("Select occurrences", content, [
      button("Cancel", () => view.close()),
      button("Select all", () => {
        for (const box of boxes) box.checked = true;
        apply.disabled = false;
      }),
      apply
    ]);
    view.addEventListener("close", () => resolve(selected), { once: true });
  });
}

export async function updatedResourceCopy(ui, transfer, type, resource, entries) {
  try {
    const files = resource.originalFiles || [];
    const selected = await promptForOriginal(ui, type, files);
    if (!selected) return null;
    if (selected.recovery) return transfer.recoveryFile(type, resource, entries, "Original file unavailable");
    const options = { chooseOccurrences: (group) => chooseOccurrences(ui, type, group) };
    return await (files.length
      ? transfer.exportOriginal(type, resource, entries, selected, options)
      : transfer.exportLocatedOriginal(type, resource, entries, selected, options));
  } catch (error) {
    const choice = await ui.choose(
      "Update stopped. Your entries are unchanged.",
      error.message || "An original occurrence is missing or ambiguous.",
      [
        { label: "Download recovery file", value: "json", primary: true },
        { label: type === "tm" ? "TMX" : "TBX", value: "exchange" },
        { label: "Cancel", value: "cancel" }
      ]
    );
    if (choice === "json") return transfer.recoveryFile(type, resource, entries, error);
    if (choice === "exchange") return transfer.exportEntries(type, resource, entries);
    return null;
  }
}
