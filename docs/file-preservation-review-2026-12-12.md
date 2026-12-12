# LoopCAT file preservation review · 12 December 2026

**Scope of the original review** — local preview. The reviewed examples have repeatable results. A slow cold load for large memories, the memory cost of near-limit projects and the unverified cases below remain release concerns. These local checks preceded the public preview builds.

[Recovery guide](file-recovery.md) · [Package contract](loopcat-package-format-v1.md) · [Assignments](translation-assignment-packages.md)

## What changes for a translator

- Newly imported documents retain the original file and checksums for both its bytes and the saved text locations. Unchanged delivery uses the exact input after verification. A legacy project without an original can only use the data it retained.
- For document edits, the writers preserve unaffected text, tags, attributes, cue timing and package parts where possible. Exact replacements were checked on the examples below. Complex HTML and XML edits can require reserialization. Changes to markup spelling or layout outside the tested cases still need inspection.
- Keep an intentional deletion separate from a missing translation. A target consisting only of spaces is meaningful. Where a delivery policy proposes to use source text for an untranslated row, inspect the preview before accepting. A recovery JSON always keeps the available text exactly, including blanks.
- **Export updated copy** changes the chosen occurrences in one original memory or glossary. Library export creates a new file from the entries in scope. Use the latter to include new entries or share a subset. Resolve ambiguous links explicitly. Older libraries can reconnect a matching original or export the available data.
- **Check the full originals before sharing.** Project packages include all available originals of linked resources. Assignments include the originals for supplied resources. Backups cover the entire workspace. A language or worksheet selection does not remove other languages, notes, formulas or hidden sheets from the attached file. Unrelated resources stay outside the project or assignment.
- Keep both clients current. Project writers emit schema 10 and support reading schemas 3–10. Full backups use schema 11. The local database version is 11. Shared assignment schema 2 requires `resources.originals.v1` when an original is attached. Older readers must decline a package they cannot preserve. There is no separate legacy file.
- A failed integrity check stops the affected delivery. Retain the last good export and use the offered recovery file for manual reconciliation. Cancellation stops without substituting a different format. Desktop delivery checks saved bytes. Browser confirmation means the download was requested.

## Results and scope

The initial file-format suite passed before the new assertions were added. It did not expose several losses, including a change to an unedited literal, incorrect language selection and loss of significant whitespace. During this review the multilingual TMX, Excel and JSON examples were used to distinguish placement errors from a successful reopen. A second reader identified lost leading and trailing spaces in generated XLIFF. The exporter now declares significant whitespace. Editing one word in an existing multiline block retains its authored whitespace policy.

The quality run passed 2,320 tests plus static checks. Release validation passed. Functional checks included browser projects, assignment returns, resource editing, Exchange, subtitles, project transfer, restoration, and native Office checks. The results below distinguish a passed test from remaining production qualification. No pass is inferred from another extension.

The source is a working copy based on `728bb2128f03e093a8426dcb50ff3f3c36e91722`, version `0.0.4-dev.20261210.1`, on Windows. The local checks used Node 24.22.3, pnpm 11.25.0, Electron 43.3.0 and Chrome 158.0.8127.108. CI uses the repository pnpm pin 11.0.7. The measurements use synthetic data in isolated profiles. No customer files were used.

### 57 document import and export routes

**Pass** applies to the common regression sequence. Each route uses two separate inputs. One contains *Hello* and *Keep*. The other repeats *Hello* at two locations. Paired files start with *Old* and *Stay*, then repeated *Old*. The expected rows are authored independently of the parser.

1. Verify the source and existing target lists, input checksum, exact unedited bytes and rejection of an incomplete mapping. Empty input must produce no phantom segments.
2. Edit one target to *İğde*, then both targets, with Arabic, a decomposed accent and an emoji in the second. In the repeated case change only the second occurrence to 128 copies of *İstanbul*. In every case save and reopen the project archive, export, reimport and make another unchanged copy.
3. Compare raw text or every uncompressed package part against the intended changes. The example-specific exceptions are Unicode escapes in Java properties, quotes for a YAML scalar and whitespace preservation attributes on edited Office text. Other tests cover necessary XLIFF state, target and whitespace declarations. ZIP compression can change after an edit.
4. Corrupt the retained checksum. Confirm refusal separately from recovery. Check that the selected recovery rows keep tabs, spaces and an intentionally empty translation and omit an unrelated document.

All 114 inputs and 171 edited archive cycles passed. This exercises the actual parsers, archive code and builders. Selected UI scenarios extend the checks to file selection, mapping, source updates, restart and delivery. Full repetition of every entry point with every vendor version, all language combinations and every limit remains unverified.

The independent checks use separate samples where native authorship is required. Microsoft Office authored and reopened all 14 Office variants, with VBA execution disabled. LibreOffice authored and reopened six OpenDocument variants. The comparison of unchanged renders in Word, Excel and PowerPoint found zero changed pixels for the three standard examples. Macro-enabled examples contain no executable VBA. No guarantee is made about signed or encrypted documents, embedded projects, fonts or overflow.

The first group of non-Office checks covered 111 outputs across 37 routes. It used 30 direct readers or compilers, four conversions and three syntax checks. The second group used Translate Toolkit 3.21.3, phply 1.2.6 and srt 3.5.3 on 42 of those same files. In the table, XML parsing tests structure, a conversion tests the converted data, and a fixture check only tests the specific example.

| # | Route | Input | Common checks | Additional reader or check | Still unverified or limited |
| ---: | --- | --- | --- | --- | --- |
| 1 | .docx | Source | Pass | Word 16.0 | Complex fields, revisions, font substitution and pagination |
| 2 | .docm | Source | Pass | Word 16.0 | Embedded VBA and signatures |
| 3 | .dotx | Source | Pass | Word 16.0 | Creating a fresh document from the template |
| 4 | .dotm | Source | Pass | Word 16.0 | VBA and new-document behavior |
| 5 | .xlsx | Source | Pass | Excel 16.0 | External data, named ranges and charts |
| 6 | .xlsm | Source | Pass | Excel 16.0 | VBA, signatures and external data |
| 7 | .xltx | Source | Pass | Excel 16.0 | Template instantiation and charts |
| 8 | .xltm | Source | Pass | Excel 16.0 | Template with VBA |
| 9 | .pptx | Source | Pass | PowerPoint 16.0 | Overflow after expansion and media playback |
| 10 | .pptm | Source | Pass | PowerPoint 16.0 | Embedded VBA and signatures |
| 11 | .ppsx | Source | Pass | PowerPoint 16.0 | Slide show playback |
| 12 | .ppsm | Source | Pass | PowerPoint 16.0 | VBA and slide show playback |
| 13 | .potx | Source | Pass | PowerPoint 16.0 | New deck from template |
| 14 | .potm | Source | Pass | PowerPoint 16.0 | VBA and new deck from template |
| 15 | .odt | Source | Pass | LibreOffice 26.2.2.2 | Linked objects, sections and page layout |
| 16 | .ott | Source | Pass | LibreOffice 26.2.2.2 | Style inheritance on instantiation |
| 17 | .ods | Source | Pass | LibreOffice 26.2.2.2 | Complex formula references and charts |
| 18 | .ots | Source | Pass | LibreOffice 26.2.2.2 | Named ranges on instantiation |
| 19 | .odp | Source | Pass | LibreOffice 26.2.2.2 | Clipping and animation playback |
| 20 | .otp | Source | Pass | LibreOffice 26.2.2.2 | Master layout on instantiation |
| 21 | .html | Source | Pass | Chrome DOMParser | Script-driven content and visual comparison |
| 22 | .htm | Source | Pass | Chrome DOMParser | Script-driven content and visual comparison |
| 23 | .xhtml | Source | Pass | Chrome DOMParser | Namespace-specific rendering |
| 24 | .md | Source | Pass | Marked token stream | Renderer-specific extensions |
| 25 | .markdown | Source | Pass | Marked token stream | Renderer-specific extensions |
| 26 | .tmx | Paired | Pass | Chrome DOMParser + Translate Toolkit tmxfile | Third-party CAT desktop import |
| 27 | .xlf | Paired | Pass | Chrome DOMParser + Translate Toolkit Xliff1File | Vendor modules and desktop CAT import |
| 28 | .xliff | Paired | Pass | Chrome DOMParser + Translate Toolkit Xliff2File | Vendor modules and desktop CAT import |
| 29 | .sdlxliff | Paired | Pass | Chrome DOMParser + Translate Toolkit Xliff1File | Real Trados Studio segmentation, notes and locks |
| 30 | .po | Paired | Pass | Fixture PO to MO adapter + Python gettext.GNUTranslations + Translate Toolkit pofile | GNU msgfmt and full plural catalogue |
| 31 | .pot | Paired | Pass | Fixture PO to MO adapter + Python gettext.GNUTranslations + Translate Toolkit pofile | Gettext template tooling |
| 32 | .ttx | Paired | Pass | Chrome DOMParser | TagEditor interoperability |
| 33 | .txml | Paired | Pass | Chrome DOMParser | Wordfast interoperability |
| 34 | .xini | Source | Pass | Chrome DOMParser | XINI application |
| 35 | .mif | Source | Pass | FrameMaker fixture string records | FrameMaker layout and broken links |
| 36 | .idml | Source | Pass | Python zipfile CRC, design map and ElementTree Story | InDesign story order, object anchors and overflow |
| 37 | .icml | Source | Pass | Chrome DOMParser | InCopy placement and style links |
| 38 | .dita | Source | Pass | Chrome DOMParser | DITA build and cross-references |
| 39 | .xml · General | Source | Pass | Chrome DOMParser | Domain schemas and external references |
| 40 | .xml · Android | Source | Pass | Chrome DOMParser + Translate Toolkit AndroidResourceFile | Android resource compilation |
| 41 | .dtd | Source | Pass | Python ElementTree internal entity expansion + Translate Toolkit dtdfile | External declarations, kept offline |
| 42 | .wix | Source | Pass | Chrome DOMParser | WiX build |
| 43 | .csv | Paired | Pass | Python csv.reader | Other dialects and legacy encodings |
| 44 | .tsv | Paired | Pass | Python csv.reader | Other dialects and legacy encodings |
| 45 | .txt | Source | Pass | fatal UTF-8 decoder and paragraph boundaries | All legacy encoding combinations |
| 46 | .json | Source | Pass | JSON.parse | Arbitrary application schemas |
| 47 | .yaml | Source | Pass | js-yaml safe scalar loader | All syntax variants and aliases |
| 48 | .yml | Source | Pass | js-yaml safe scalar loader | All syntax variants and aliases |
| 49 | .php | Source | Pass | PHP fixture scalar check + Translate Toolkit LaravelPHPFile | Execution excluded, application integration unverified |
| 50 | .properties | Source | Pass | java.util.Properties.load + Translate Toolkit javafile | Application-specific encoding conventions |
| 51 | .ts · Qt Linguist | Paired | Pass | Chrome DOMParser + Translate Toolkit tsfile | Qt Linguist and lrelease |
| 52 | .ts · TypeScript | Source | Pass | TypeScript compiler --noEmit and literal values | Bundler-specific syntax |
| 53 | .resx | Source | Pass | Chrome DOMParser + Translate Toolkit RESXFile | MSBuild and linked binary resources |
| 54 | .strings | Source | Pass | Apple strings fixture literals + Translate Toolkit stringsutf8file | Apple tooling and device display |
| 55 | .srt | Source | Pass | SRT timing adapter + Chrome native WebVTT + srt.parse | Native SRT player styling |
| 56 | .vtt | Source | Pass | Chrome native WebVTT | Cross-player cue layout |
| 57 | .sbv | Source | Pass | SBV timing adapter + Chrome native WebVTT | Direct SBV player |

### Six resource workflows

All six passed a separate service-level check with Python CSV, ElementTree or openpyxl 3.1.5. XlsxWriter 3.2.9 authored the workbook. For each input, the independent reader examined the original, the untouched copy, the changed copy, a fresh TMX or TBX and fresh CSV and TSV outputs. This produced 30 exports. Library tests also cover duplicates, disconnected originals, cancellation, retry and recovery. The independent checks use in-memory storage. The UI, packaging and rollback tests use separate persisted examples.

| # | Route | Cases verified on the examples | Remaining qualification |
| ---: | --- | --- | --- |
| 58 | TMX memory | Chosen language pair, IDs, additional language, timestamps, selective target, fresh TMX | More vendor inline dialects and large multilingual memories |
| 59 | TBX termbase | Concept and language identity, definitions, notes, status, fresh TBX | Other TBX dialects and vendor extensions |
| 60 | CSV termbase | BOM, quoted fields, embedded delimiters and line breaks, unchanged columns | More producer-specific encodings |
| 61 | TSV termbase | Tabs, quotes, status and notes, row placement | Escaping conventions outside the supported dialect |
| 62 | XLSX termbase | Original package, hidden sheet, formula, style, frozen panes and neighboring cells | Rich workbooks with external dependencies or signatures |
| 63 | Delimited TXT | UTF-16, custom separator, quoting, extra fields and changed target | Other separators and legacy code pages |

### Nine generated and transfer workflows

Generated reports and review files have no corresponding original-copy import. A translated DOCX requires an original Word package. A bilingual review is a separate generated document.

| # | Route | Verified examples | Remaining qualification |
| ---: | --- | --- | --- |
| 64 | Generated XLIFF | 1.2 and 2.2 preserve IDs, repeated segments, a blank and spaces in Translate Toolkit. 2.2 also passed the core schema. | Desktop CAT import and all extension modules |
| 65 | Target TXT | Scoped selection, incomplete-translation confirmation, exact whitespace and recovery checks | Recipient-specific line-ending requirements |
| 66 | Target DOCX | Word reopened the native original and edited package. Missing original is diagnosed. | Generated monolingual DOCX from arbitrary source formats is outside this route |
| 67 | Bilingual DOCX | Word and independent ZIP/XML checks verified ordered rows, Arabic, blanks, exact edge spaces, QA and notes across two documents | Reviewers’ custom Word templates and pagination |
| 68 | Project packages | Older reader boundary, checksum, linked originals, isolation, import as copy and renewed delivery | All historic released packages and simultaneous maximum-size inputs |
| 69 | Workspace backups | Legacy schema 5 restoration, new schema 11, damaged and future versions refused, independent copies and recovery of a newer edit | Full-volume and physical power-loss drills |
| 70 | Assignments | Both client directions, resource links and originals, read-only access, legacy HTML, conflicts, failed writes, reopens and repeat returns | All combinations of installed desktop versions and maximum-size packages |
| 71 | Exchange terminology | Private editing, scope, offline transfer, clean-profile handoff, activation, removal and restart | Full long-duration Exchange performance run did not complete |
| 72 | Reports | Report composition, normal and anonymized project output, Quality Passport, escaping, scoped data and failure handling | Every filter combination and external printed layout |

### Reliability, performance and release decisions

The live interoperability check ran the LoopCAT and LoopCAT Pro code against isolated IndexedDB and SQLite stores. It exercised both return directions, including the newer Pro HTML representation. The independent rollback check restored an older backup and brought newer archived edits back as copies. It reconciled one translation and verified the source checksums. The previous reader refused the new schemas without changing the saved translation.

| Workload | Observed result |
| --- | --- |
| 100,000 JSON rows | Parse 482 ms, retain 1,352 ms, package 3,252 ms, reopen 1,059 ms, edit 1,529 ms, peak 429 MiB |
| 100 MiB padded JSON with two rows | Retain 9.94 s, archive 24.47 s, reopen 14.22 s, peak 1,755 MiB. This isolates byte size from row count. |
| 100,000 memory entries | Cold first page 3.89 s in an isolated run and 6.41 s during other work. The last warm page took 1 ms, exact search 144 ms and maximum timer gap 17 ms. **The two-second cold target was missed.** |

The 50 MiB JSON and 100 MiB input boundary checks include one byte below, exactly at and one byte above the configured limits. A compatibility JSON export that is too large can switch to a complete ZIP. The project and resource picker checks use 100 MiB. The resource codec has its own 150 MiB cap. The assignment limit is 512 MiB. A codec cap does not raise an earlier input limit. Large heterogeneous files can use considerably more memory. Per-format near-limit stress and a matched before/after performance comparison are incomplete.

**Before broad deployment**, address cold loading and memory pressure, verify every remaining native case required by the recipient, then rerun the affected rows in clean installed builds. Block affected deliveries on unexplained differences, missing originals, incorrect placement, failed returns or an unreadable file. Keep an updated reader available during rollback. Restore the pre-upgrade backup separately, reconcile newer changes and verify them before replacing a live workspace. See the [recovery steps](file-recovery.md).

## Repeat the checks

Use disposable profiles and synthetic fixtures. Install the project dependencies and Playwright Chromium. Use an isolated Python environment with `translate-toolkit==3.21.3 phply==1.2.6 srt==3.5.3 openpyxl==3.1.5 XlsxWriter==3.2.9`. The external checks also require Java. For native runs use Windows, PowerShell, Word, Excel, PowerPoint and LibreOffice. The Pro run needs a prepared sibling LoopCAT Pro checkout or its path as an argument.

```powershell
pnpm run verify:quality
node scripts/verify-release.cjs
pnpm run verify:file-formats
node scripts/verify-format-consumers.cjs --require-all
python scripts/verify-localization-consumers.py
node scripts/verify-resource-consumers.cjs
node scripts/verify-generated-deliveries.cjs
node scripts/verify-xliff22-schema.cjs test-artifacts/file-formats/generated/generated-22.xlf
pwsh -NoProfile -STA -File scripts/verify-bilingual-word.ps1
pnpm run verify:office-formatting:native
pnpm run verify:office-variants-native
pnpm run verify:odf-native
pnpm run verify:resources
pnpm run verify:resource-native
pnpm run verify:resource-browsers
pnpm run verify:tm-bulk-update
node tests/resources-workspace/resource-original-workbook.browser.cjs
pnpm run verify:browser-runner
pnpm run verify:assignments
pnpm run verify:assignment-interop
pnpm run verify:exchange
pnpm run verify:subtitles
pnpm run verify:format-scale
```

Local runs write synthetic documents, checksums and timings under `test-artifacts/file-formats`. See `documents/results.json`, `consumers.json`, `localization-consumers.json`, `scale.json`, `office-variants-native.json`, `odf-native.json` and the separate `test-artifacts/office-formatting/native` directory. The [CI workflow](../.github/workflows/format-preservation.yml) adds pull request and weekly checks when integrated. Native Office, LibreOffice, two-client interoperation and signed release qualification remain separate jobs for equipped environments.
