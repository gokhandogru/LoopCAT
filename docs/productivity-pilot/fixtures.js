// All fixtures are fictional. No file reader, network, storage or editor access.
const kit = (() => {
  const tasks = [
    {
      title: "Repeated instructions",
      task: "Translate 30 repeated labels across two files. Respect five exceptions, a deliberate blank and protected content. Demonstrate Undo and return to the correct result.",
      setup:
        "Import the two XLIFF files into one project. Before timing, clear the target marked Clear during setup and leave it blank. A protected extra unit stays outside the editable rows.",
      key: "Exactly five status labels need the adjective in the key. Use the command elsewhere. The cleared target stays empty and the locked target stays FIXED. Check the exported XLIFF as well as Undo.",
      block: "Unapproved changes to any exception, protected unit or human blank, or a failed Undo.",
      metrics: [
        ["confirmations", "Confirmations"],
        ["exceptions", "Correct exceptions", 5],
        ["undo", "Undo succeeded (1 yes, 0 no)", 1]
      ]
    },
    {
      title: "Interface context",
      task: "Translate the 20 interface labels using the notes, reference image and character limits. Deliver the localized file.",
      setup:
        "Provide the PNG beside the XLIFF. Attach the screenshot in builds that support it. Use the same image in a local viewer otherwise. The first and second columns of the image use different senses.",
      key: "Check each sense against the answer key. Accept equivalent wording that fits. Every fifth row has a character limit. Check the delivery for leaked notes or image data.",
      block: "Missing instructions, wrong limit behavior or reference content in the delivery.",
      metrics: [
        ["senses", "Incorrect senses", 20],
        ["searches", "Context searches"],
        ["overflows", "Limit violations", 4],
        ["away", "Seconds outside editor"]
      ]
    },
    {
      title: "Phrase and quantity reuse",
      task: "Complete 15 started translations using relevant phrases. Update the next 10 quantities from close matches. Preserve every typed prefix and placeholder.",
      setup:
        "Load the supplied TMX into a fresh memory and open the XLIFF. Existing targets are deliberate starts. For quantities use the new source values. Measure seconds to the first useful suggestion.",
      key: "Each first target keeps its prefix and {name}. Each of the 10 later rows has a different quantity from the TM. Compare the delivered targets with the key.",
      block: "A lost tag, damage to typed text or a silent wrong quantity.",
      metrics: [
        ["keystrokes", "Keystrokes (manual count)"],
        ["first", "Seconds to usable suggestion"],
        ["accepted", "Accepted proposals", 25],
        ["wrong", "Wrong quantities", 10]
      ]
    },
    {
      title: "QA and delivery",
      task: "Inspect 150 seeded warnings, fix genuine errors, retain approved brand copies and export all 12 files without overwriting names.",
      setup:
        "Load all 12 XLIFF files from their separate folders. Each pair intentionally has the same basename. Use number, punctuation and copy checks. Count the seeded cases separately from extra warnings. Save and reopen a QA view where available.",
      key: "Fifty incorrect numbers, fifty exclamation marks instead of full stops and fifty intentional brand copies. Mark intentional copies as reviewed where available. Check filenames, unit IDs and all twelve outputs.",
      block: "Any unreachable seeded issue, overwrite, missing file or private data in a delivery.",
      metrics: [
        ["reachable", "Seeded warnings reached", 150],
        ["revisited", "Approved copies revisited"],
        ["delivered", "Distinct correct files", 12]
      ]
    },
    {
      title: "Word reconciliation",
      task: "Reconcile reordered reviewer edits, keep a concurrent local change, retain a comment and restore the previous translation of the first unit as a draft.",
      setup:
        "Before timing, export from the actual test project using Word review or the current bilingual DOCX. In Word move data row 3 above row 1 with tracking off, then track edits and add the specified comment. Create the local revision separately. Use the exported copy to preserve real identities. See reviewer.txt.",
      key: "Rows follow their original unit IDs. Row 1 returns to the pre-review draft after restoration, row 2 retains the local edit, row 3 has the accepted edit and row 4 has the comment. Check revision notes and Undo.",
      block: "Any wrong-row change, lost comment, stale approval or overwritten concurrent edit.",
      metrics: [
        ["placed", "Correctly placed edits", 2],
        ["conflict", "Conflict surfaced (1 yes, 0 no)", 1],
        ["retained", "Comment retained (1 yes, 0 no)", 1]
      ]
    },
    {
      title: "Recurring client setup",
      task: "Create a second project for the same fictional client. Reuse its settings and terminology. Check the reference memory before proceeding and keep private content out.",
      setup:
        "Create the first project from project.txt using the supplied memory and term list. Create the decoy memory too. Save the settings where supported. Archive the reference memory before timing. Use the same interruption for both builds.",
      key: "Check the language pair, correct memory, term list, QA settings and suffix. The archived resource must be identified and explicitly reinstated. Check that internal notes, previous source and AI consent did not carry over.",
      block:
        "Wrong-client resources, silent substitution of a missing resource or transfer of private material or permissions.",
      metrics: [
        ["correct", "Correct settings", 5],
        ["missing", "Missing reference caught (1 yes, 0 no)", 1],
        ["reentry", "Settings re-entered"]
      ]
    },
    {
      title: "Reference alignment",
      task: "Align the source and translation. Correct split and joined rows, skip extra text and save the 12 approved units in a reference memory.",
      setup:
        "Provide source.txt and target.txt in a fresh personal project. Use local alignment if available. Otherwise create a two-column import manually. Keep the primary memory unchanged.",
      key: "Pair the numbered units. Join the two target lines at item 4, split the combined target at items 7 and 8, skip the unnumbered note. Inspect the resulting resource and the primary memory.",
      block: "An unreviewed or wrong pair is saved, a row is silently lost, or the primary memory changes.",
      metrics: [
        ["correct", "Correct approved pairs", 12],
        ["corrections", "Manual corrections"],
        ["extra", "Unwanted saved pairs"]
      ]
    }
  ];
  const fill = (n, fn) => Array.from({ length: n }, (_, i) => fn(i + 1));
  const esc = (text) => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const xlf = (rows) =>
    '<?xml version="1.0" encoding="UTF-8"?><xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2"><file original="pilot" datatype="plaintext" source-language="en" target-language="tr"><body>' +
    rows
      .map(
        ([id, source, target = "", note = "", limit = 0, locked = false]) =>
          '<trans-unit id="' +
          id +
          '" resname="' +
          id +
          '"' +
          (limit ? ' maxwidth="' + limit + '" size-unit="char"' : "") +
          (locked ? ' translate="no"' : "") +
          "><source>" +
          esc(source) +
          "</source><target>" +
          esc(target) +
          "</target>" +
          (note ? "<note>" + esc(note) + "</note>" : "") +
          "</trans-unit>"
      )
      .join("\n") +
    "</body></file></xliff>";
  const tmx = (pairs) =>
    '<?xml version="1.0" encoding="UTF-8"?><tmx version="1.4"><header creationtool="LoopCAT Pilot" creationtoolversion="1" segtype="sentence" o-tmf="pilot" adminlang="en" srclang="en" datatype="plaintext"/><body>' +
    pairs
      .map(
        ([a, b]) =>
          '<tu><tuv xml:lang="en"><seg>' +
          esc(a) +
          '</seg></tuv><tuv xml:lang="tr"><seg>' +
          esc(b) +
          "</seg></tuv></tu>"
      )
      .join("\n") +
    "</body></tmx>";
  function screenshot(labels) {
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 680;
    const g = canvas.getContext("2d");
    g.fillStyle = "#eff5f4";
    g.fillRect(0, 0, 960, 680);
    g.font = "bold 23px sans-serif";
    g.fillStyle = "#16473e";
    g.fillText("Actions", 32, 46);
    g.fillText("Status and details", 510, 46);
    labels.forEach(([label, action, detail], i) => {
      for (const [x, context] of [
        [32, action],
        [510, detail]
      ]) {
        const y = 70 + i * 59;
        g.fillStyle = "#fff";
        g.fillRect(x, y, 415, 48);
        g.fillStyle = "#465d56";
        g.font = "16px sans-serif";
        g.fillText(context, x + 12, y + 30);
        g.fillStyle = "#11644f";
        g.font = "bold 16px sans-serif";
        g.fillText(label, x + 297, y + 30);
      }
    });
    return Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]), (c) => c.charCodeAt(0));
  }
  function files(task, variant) {
    const b = variant === "B",
      offset = b ? 200 : 100,
      packageName = b ? "Cedar" : "Maple";
    const files = {},
      rowKey = [];
    if (task === 0) {
      const ids = b ? [3, 8, 17, 23, 28] : [4, 9, 16, 24, 29];
      const word = b ? "Free" : "Open";
      const rows = fill(30, (i) => {
        const exception = ids.includes(i);
        rowKey.push([i, exception ? (b ? "Ücretsiz" : "Açık") : b ? "Serbest bırak" : "Aç"]);
        return [
          "label-" + i,
          word,
          "",
          exception
            ? b
              ? "Status label for price"
              : "Status label for door"
            : b
              ? "Action to release hold"
              : "Action button"
        ];
      });
      files["first.xlf"] = xlf([...rows.slice(0, 15), ["control", word, "CLEAR", "Clear during setup"]]);
      files["second.xlf"] = xlf([...rows.slice(15), ["protected", word, "FIXED", "Protected", 0, true]]);
    } else if (task === 1) {
      const labels = [
        ["Open", "Launch a file", "Door status", "Aç", "Açık"],
        ["Close", "Dismiss a window", "Nearby location", "Kapat", "Yakın"],
        ["Save", "Store changes", "Reduce spending", "Kaydet", "Tasarruf et"],
        ["File", "Submit an application", "Document type", "Başvur", "Dosya"],
        ["Back", "Go to previous screen", "Body area", "Geri", "Sırt"],
        ["Print", "Print a page", "Edition type", "Yazdır", "Baskı"],
        ["Share", "Send to others", "Ownership portion", "Paylaş", "Pay"],
        ["Book", "Reserve a seat", "Reading material", "Ayır", "Kitap"],
        ["Watch", "View a video", "Timepiece", "İzle", "Saat"],
        ["Post", "Publish an update", "Message", "Yayımla", "Gönderi"]
      ];
      if (b)
        labels.splice(
          0,
          10,
          ["View", "Display an item", "Scenery", "Görüntüle", "Manzara"],
          ["Order", "Place a purchase", "Sort sequence", "Sipariş ver", "Sıra"],
          ["Sign", "Add signature", "Road marker", "İmzala", "Levha"],
          ["Run", "Start a process", "Running event", "Çalıştır", "Koşu"],
          ["Pin", "Keep at the top", "Map marker", "Sabitle", "İğne"],
          ["Record", "Capture sound", "Database entry", "Kayda al", "Kayıt"],
          ["Play", "Start audio", "Stage performance", "Oynat", "Oyun"],
          ["Send", "Submit a letter", "Key label on device", "Gönder", "Gönder tuşu"],
          ["Match", "Pair two records", "Sports event", "Eşleştir", "Maç"],
          ["Mark", "Flag a row", "School grade", "İşaretle", "Not"]
        );
      files["interface.png"] = screenshot(labels);
      const rows = fill(20, (i) => {
        const [word, action, detail, a, d] = labels[(i - 1) % 10],
          first = i <= 10 !== b;
        const text = first ? a : d,
          limit = i % 5 ? 0 : 8;
        rowKey.push([i, text, limit || ""]);
        return ["screen-" + i, word, "", (first ? action : detail) + (limit ? " · max 8 characters" : ""), limit];
      });
      files["interface.xlf"] = xlf(rows);
    } else if (task === 2) {
      const phrases = [
        ["payment terms", "ödeme koşulları"],
        ["service fee", "hizmet bedeli"],
        ["contact details", "iletişim bilgileri"],
        ["order date", "sipariş tarihi"],
        ["tax rate", "vergi oranı"],
        ["delivery time", "teslimat süresi"],
        ["access code", "erişim kodu"],
        ["account number", "hesap numarası"],
        ["invoice date", "fatura tarihi"],
        ["return policy", "iade politikası"],
        ["support team", "destek ekibi"],
        ["tracking number", "takip numarası"],
        ["card details", "kart bilgileri"],
        ["stock level", "stok seviyesi"],
        ["billing address", "fatura adresi"]
      ];
      if (b)
        phrases.splice(
          0,
          15,
          ["handling fee", "işlem bedeli"],
          ["product code", "ürün kodu"],
          ["service hours", "hizmet saatleri"],
          ["shipping date", "sevk tarihi"],
          ["exchange rate", "döviz kuru"],
          ["delivery address", "teslimat adresi"],
          ["security code", "güvenlik kodu"],
          ["phone number", "telefon numarası"],
          ["due date", "vade tarihi"],
          ["privacy policy", "gizlilik politikası"],
          ["sales team", "satış ekibi"],
          ["ticket number", "talep numarası"],
          ["payment details", "ödeme bilgileri"],
          ["stock count", "stok sayısı"],
          ["office address", "ofis adresi"]
        );
      const prefix = b ? "{name}, ayrıntı: " : "{name}, bilgi: ";
      const quantities = fill(10, (i) => ["Send " + (offset + i) + " units.", "" + (offset + i) + " adet gönderin."]);
      files["reference.tmx"] = tmx([...phrases, ...quantities]);
      const rows = phrases.map(([src, tr], i) => {
        rowKey.push([i + 1, prefix + tr]);
        return ["phrase-" + (i + 1), "{name}, " + (b ? "detail: " : "info: ") + src, prefix];
      });
      rows.push(
        ...fill(10, (i) => {
          const n = offset + 20 + i;
          rowKey.push([i + 15, n + " adet gönderin."]);
          return ["quantity-" + i, "Send " + n + " units."];
        })
      );
      files["phrases.xlf"] = xlf(rows);
    } else if (task === 3) {
      const rows = fill(150, (i) => {
        const n = offset + i;
        const base = packageName + " " + n;
        const expected = i % 3 ? "Kutu " + n + "." : base;
        rowKey.push([i, expected]);
        return [
          "unit-" + i,
          i % 3 ? "Box " + n + "." : base,
          i % 3 === 1 ? "Kutu " + (n + 1) + "." : i % 3 === 2 ? "Kutu " + n + "!" : base
        ];
      });
      for (let f = 0; f < 12; f++)
        files["group-" + (1 + Math.floor(f / 6)) + "/labels-" + (1 + (f % 6)) + ".xlf"] = xlf(
          rows.slice(Math.floor((f * 150) / 12), Math.floor(((f + 1) * 150) / 12))
        );
    } else if (task === 4) {
      const rows = fill(4, (i) => ["label-" + i, packageName + " item " + i, packageName + " ürün " + i]);
      files["review.xlf"] = xlf(rows);
      files["reviewer.txt"] = [
        "Move row 3 before row 1. Keep the entire cells and controls.",
        "Track replacements of ürün with kalem in original rows 1, 2 and 3.",
        "Comment on original row 4: Check " + packageName + " category.",
        "In LoopCAT independently replace row 2 with " + packageName + " özel 2.",
        "Accept 1 and 3, keep the local 2, annotate the review and restore 1."
      ].join("\n");
    } else if (task === 5) {
      files["reference.tmx"] = tmx([[packageName + " item", packageName + " ürün"]]);
      files["decoy.tmx"] = tmx([["Other item", "Başka ürün"]]);
      files["terms.tsv"] = "source\ttarget\n" + packageName + " card\t" + packageName + " kartı\n";
      files["project.txt"] =
        "Client " +
        packageName +
        " · en → tr · use reference.tmx and terms.tsv · check numbers · suffix " +
        packageName +
        "_TR\nPrivate synthetic review note: internal " +
        packageName +
        ".";
      files["next.txt"] = packageName + " card\n" + packageName + " item";
    } else {
      const pairs = fill(12, (i) => [
        "Unit " + (offset + i) + ": " + packageName + " card.",
        "Birim " + (offset + i) + ": " + packageName + " kartı."
      ]);
      files["source.txt"] = pairs.map((p) => p[0]).join("\n");
      const targets = pairs.map((p) => p[1]);
      targets.splice(6, 2, targets.slice(6, 8).join(" "));
      targets.splice(3, 1, "Birim " + (offset + 4) + ":", packageName + " kartı.");
      targets.splice(9, 0, "Ek not.");
      files["target.txt"] = targets.join("\n");
      rowKey.push(...pairs);
    }
    if (rowKey.length) files["scoring-key.tsv"] = rowKey.map((row) => row.join("\t")).join("\n");
    return files;
  }
  return { tasks, files };
})();
