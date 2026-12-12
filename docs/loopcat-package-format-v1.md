# LoopCAT Project Package Format v1

LoopCAT project packages use the `.loopcat.zip` archive format by default, with `.loopcat.json` available for compatibility. Both carry the same project contract described below. They are the stable handoff format between browser storage, workspace folders, future cloud sync, and a future hosted LoopCAT backend.

## Goals

- Preserve a complete local translation project.
- Keep the format readable, versioned, and backend-compatible.
- Allow older CatHan packages to be imported and re-exported as LoopCAT.
- Keep secrets and browser-only handles out of packages.
- Make validation results explicit before import, export, sync, or handoff.

## Top-Level Object

### Translator productivity update

Project schema 11 and backup schema 12 retain named QA views, repetition settings, length budgets, review exports and revision-specific decisions. Project schemas 3 through 10 continue to open. An absent repetition setting means review before applying. The workspace manifest stays at version 1. Assignment and return packages continue to use their separate exchange contract.

Private backups keep attached screenshots. Shared project exports omit screenshots unless the sender chooses to include them. Original files for linked translation memories and termbases remain part of the project. Client delivery ZIPs contain only selected native translations.

An independent copy receives new segment identities. Rebind screenshots, per-segment limits and repetition links to those identities. Discard open Word review export identities on copy so a return can only be applied against its original project. Use a replacement restore for continuing an active review.

Named client templates are local preferences. Projects created with them store resolved resource links and project settings. No credentials or permission to share content with a translation provider travel with a template.

### Project fields

Required fields:

- `app`: Must be `"LoopCAT"` for new exports. Older `"CatHan"` packages may be imported as legacy packages.
- `type`: Must be `"project-package"`.
- `version`: Package contract version. Current value: `1`.
- `schemaVersion` is currently `11`. Import accepts project schemas `3` through `11`. Newer schemas require a newer LoopCAT build. This contract is independent of the workspace manifest and local database versions.
- `exportedAt`: ISO timestamp for package creation.
- `packageMetadata`: Metadata about the package and storage mode.
- `project`: Project metadata and settings.
- `segments`: Ordered segment records.

Optional fields:

- `resources`: Embedded translation memory and termbase entries.
- `resourceReferences`: Lightweight list of linked resources.
- `sourceAssets`: Source document availability and structure preservation summaries.
- `activityEvents`: Import, export, QA, AI, and editing activity records.
- `validationReports`: Validation output captured at export time.
- `assignmentRecords`: Assignment baselines, recipient bindings, returned-file decisions, term proposals, and merge/term receipts. Schema 9 includes this collection; older packages remain supported.

## Package Metadata

Required fields:

- `format`: Must be `"loopcat-project-package"`.
- `packageVersion`: Must match `version`.
- `contractVersion`: Must be `"loopcat-package-v1"`.
- `generator`: Human-readable generator name.
- `storageMode`: `"browser-cache"` or `"workspace-folder"`.

Workspace-folder saves may also add:

- `packagePath`
- `savedAt`

## Project

Required fields:

- `id`: Stable project ID.
- `workspaceId`: Stable workspace ID, local or cloud.
- `ownerId`: Stable owner/user ID, local or cloud.
- `name`
- `sourceLang`
- `targetLang`
- `creatorName`: Editable display name for the person or machine profile that created the project.
- `creatorOrigin`: Optional origin hint such as `manual`, `desktop-hostname`, `imported`, or `legacy`.
- `documents`: Array of source document manifest entries.
- `resourceLinks`: Array of linked TM/TB resources.
- `qaSettings`
- `aiSettings`
- `qualityProfile`
- `createdAt`
- `updatedAt`

`aiSettings` may include provider, model, source-sharing consent, context toggles, and style instructions. It must not include API keys, tokens, authorization headers, or other secrets.

`qualityProfile` may include the review standard, review depth, risk tolerance, terminology strictness, AI disclosure stance, audience, and tone used by the Quality Workbench and Quality Passport exports. It must not include client secrets, API keys, provider traces, or credentials.

Legacy packages may still contain `academicMetadata`; current LoopCAT builds ignore and strip that field during local saves, package exports, backups, and workspace writes.

## Source Reconstruction Metadata

Projects may include source-backed reconstruction metadata so target exports can rebuild the original file structure instead of producing simplified text.

Recommended project-level fields:

- `docxStructure`: Legacy single-DOCX reconstruction metadata.
- `docxStructures`: Map of document ID to DOCX reconstruction metadata for multi-file projects.
- `localizationStructures`: Map of document ID to localization reconstruction metadata.

`docxStructures` entries may include the original DOCX package encoded as `docxPackageBase64` plus Word text-part and paragraph metadata.

`localizationStructures` entries vary by format:

- XLIFF, HTML, and Android XML may store original source XML/HTML text in `source`. Imported XLIFF target-file export requires this `source` data so unit structure, XLIFF 2.x extensions, and untouched content are preserved. XLIFF structures also record `version` and `namespace`.
- JSON may store the parsed source object in `sourceJson`.
- YAML, Markdown, and iOS `.strings` may store original line arrays in `sourceLines`.
- PO/POT store original source lines for `msgstr` reconstruction, and SRT stores original source text plus per-cue timing metadata.
- CSV/TSV may store parsed rows and delimiter metadata. Rows are arrays of source-file cell text, so headers or cells named like `prompt`, `password`, `accessToken`, `fileHandle`, or `customEndpoint` remain document content rather than LoopCAT metadata.
- IDML may store the original package as `packageBase64` and the translated story paths in `storyPaths`.

When a localization structure is present, each segment for that document should also keep its segment-level reconstruction mapping, such as XLIFF unit indexes, PO `msgstr` line indexes, SRT cue timing, JSON paths, Markdown/YAML line ranges, delimited row indexes, HTML/XML element indexes, iOS strings line indexes, or IDML story/content indexes. XLIFF 2.x segments additionally keep file, unit, and segment indexes plus stable ids, group path, state, and effective `xml:space`. Delivery export is blocked when required mapping is missing because the app cannot safely place the translated target back into the original file shell.

These fields are allowed in portable project packages because they are required for local target-file reconstruction. They must still pass the privacy rules below and must never contain browser file handles, credentials, or runtime-only objects.

`sourceAssets` is a summary array generated at package export time. It should describe whether the original source/reconstruction data is available, but it is not the authoritative reconstruction data itself.

## Segments

Each segment should include:

- `id`
- `projectId`
- `documentId`
- `index`
- `documentIndex`
- `source`
- `target`
- `status`: `"empty"`, `"draft"`, or `"confirmed"` today; future statuses may be added.
- `createdAt`
- `updatedAt`

Recommended fields:

- `workspaceId`
- `ownerId`
- `documentName`
- `documentType`
- `reviewState`
- `reviewNote`
- `comment`
- `comments`
- `aiSuggestions`
- `revision`
- `tags`
- `structure`

Segment IDs must be unique inside a package. Segment `projectId` values should match `project.id`.

Structured `comments` may include optional `qualityDecision` metadata with `category` and `severity` fields. Current quality categories are `accuracy`, `terminology`, `fluency`, `style`, `locale`, `formatting`, `compliance`, and `review`; current severities are `low`, `medium`, `high`, and `critical`.

## Resources

Schema 6 includes six resource collections in both ZIP and JSON packages:

- `resources.resources`: linked TM and termbase definitions, with stable IDs.
- `resources.tmEntries`: translation pairs, linked by `resourceId`.
- `resources.tmContributions`: project and segment contributions to TM entries.
- `resources.terms`: bilingual terminology records.
- `resources.termConcepts`: shared terminology concepts.
- `resources.termDesignations`: language-specific terms belonging to those concepts.

Project links refer to these resources by `resourceId`; contribution and terminology relationships retain their IDs through export/import. Older packages with only TM entries and bilingual terms remain supported.

`resources.tmEntries` embeds TM entries used by the project.

Recommended TM entry fields:

- `id`
- `source`
- `target`
- `sourceLang`
- `targetLang`
- `languagePair`
- `tmName`
- `createdAt`
- `updatedAt`

`resources.terms` embeds termbase entries used by the project.

Recommended term fields:

- `id`
- `sourceTerm`
- `targetTerm`
- `sourceLang`
- `targetLang`
- `languagePair`
- `termBaseName`
- `createdAt`
- `updatedAt`

## Privacy Rules

Packages must not contain:

- OpenAI API keys
- provider API keys
- bearer tokens
- authorization headers
- provider prompt traces
- provider request or response IDs
- custom AI provider endpoints
- browser `FileSystemHandle` objects
- local-only runtime caches that cannot be serialized safely

Browser-only values, such as the optional OpenAI API key in LoopCAT's AI settings panel, must stay in browser storage and never be written into package JSON.

Derived local indexes, such as the persistent TM token index used for faster matching, are not package fields. They are rebuilt from embedded or imported TM entries after restore/import.

Local Trash and Undo/Redo have different portability rules:

- A single-project `.loopcat.json` package contains the active project state and does not include local Trash entries or the in-memory Undo/Redo command stack.
- The full browser-backup schema is version `12` and includes shared resource collections, their retained original files and sanitized `trashEntries`. The local IndexedDB schema is version `12`.
- The bounded Undo/Redo command stack is runtime-only and starts empty after an application restart or restore; durable segment history and Trash records remain available through their own data models.

Before packages and backups are written, LoopCAT defensively removes secret-shaped fields such as API keys, tokens, authorization headers, passwords, AI provider trace fields such as `prompt`, `promptTemplate`, `responseId`, `requestId`, `providerRequestId`, `providerResponseId`, and `customEndpoint`, plus browser-only handle fields such as `fileHandle`, `directoryHandle`, and `workspaceHandle` from exported project, segment, resource, and activity records. Original JSON source reconstruction data under `localizationStructures/<documentId>/sourceJson` is path-aware and preserves source-file keys with those names, including common software-localization keys such as `password`, `accessToken`, and `fileHandle`, because they are real file structure rather than LoopCAT metadata. A `sourceJson` object anywhere else is not treated as reconstruction data and must not bypass privacy stripping or validation. Delimited CSV/TSV reconstruction stores those words as row cell values and preserves them for the same reason. `apiKeyMode` is preserved because it records workflow preference, not a credential.

Project package import validates the complete package for secret-shaped fields, AI provider trace fields outside original JSON `localizationStructures/<documentId>/sourceJson` reconstruction data, and browser-only handle fields outside original JSON `localizationStructures/<documentId>/sourceJson` reconstruction data before writing records. Backup restore validates top-level store shapes, blocks secret-bearing, provider-trace-bearing, or handle-bearing restore files in the UI, and sanitizes records again at the storage layer before replacing local stores.

## Compatibility

LoopCAT v1 accepts:

- New packages with `app: "LoopCAT"` and `format: "loopcat-project-package"`.
- Legacy packages with `app: "CatHan"` for import only.
- Packages whose `schemaVersion` is within the supported range documented above. Workspace-folder recovery and sync listing skip packages from newer unsupported schemas instead of adding them to the manifest.

New whole-project exports use:

- `app: "LoopCAT"`
- `format: "loopcat-project-package"`
- `.loopcat.zip` by default, or `.loopcat.json` for the compatibility export.

## Validation Levels

- `errors`: The package should not be imported or synced.
- `warnings`: The package can be used, but important metadata or content is incomplete.
- `risky`: The package may expose workflow, privacy, or delivery risk.
- `simplified`: Some source structure may not be fully preserved.
- `skipped`: Expected optional content is missing.
- `preserved`: Positive confirmation of preserved content.

The validation report is advisory for exports and blocking for imports when `errors` is not empty.

## October 2026 file history extension

Schema 7 preserves document versions, archived source/target segments, file Trash and source-update receipts. Workspace backups use schema 8 and IndexedDB uses schema 9. Historical segments remain separate from live project scope; restoring a previous version creates a new head. Earlier package schemas remain importable.


### Exchange requirements (project schema 8; backup schema 9)

A project's optional `exchangeRequirements` lists the exact pack ID, version, SHA-256 digest, kind, required flag and optional non-negative priority. It carries no installation, credential or activation. The device binding is stripped on handoff and restore. Installed resources are independent of native linked termbases. The core IndexedDB schema stays at 9. See [LoopCAT Exchange](loopcat-exchange.md).

### December 2026 original files

Project schema 10 and backup schema 11 retain original input bytes. A newly imported document's reconstruction structure carries `originalFile` with its extension, size, SHA-256 digest, layout checksum, row count and initial fingerprint. Package formats reuse the original compressed payload. Other formats carry `bytesBase64`. A changed translation is reconstructed from the mapped rows. Unchanged delivery checks both the saved data and the original bytes. Readers continue to use legacy reconstruction data for older projects.

Each included resource can carry multiple `originalFiles`. Every file retains an independent SHA-256, filename, language pair, format, decoding and mapping choices, occurrence list and bytes. Ordered occurrences link to local entries. A missing link stays unresolved during copy and restore. The archive stores large assets as content-addressed parts and checks them when reassembling records.

Share only resources whose complete contents can go to the recipient. Other language pairs, hidden sheets and notes in an original travel with the file. The selected library view does not restrict those bytes. See the [recovery and sharing guide](file-recovery.md).

### November 2026 assignment extension (project schema 9, backup schema 10, database schema 11)

Dedicated `.loopcat-translation.zip` and `.loopcat-return.zip` archives use their own version-1 envelopes. They are dispatched and merged through the assignment workflow, never through whole-project replacement. See [Translation assignments and returns](translation-assignment-packages.md).

Whole-project packages and full replacement backups preserve `assignmentRecords` so a project moved to another device retains its immutable dispatch baselines and return deduplication. Importing a separate project copy or restoring a backup as copies drops those records and strips assignment bindings and segment approval provenance. Copied assignment resources become independent local resources; the original snapshots remain unchanged.

An owner assignment record's original translation package may contain genuine source JSON at `assignmentRecords/<record>/package/project/localizationStructures/<document>/sourceJson`. The same source-content exception used for the main project applies at this specific location and when that record is preserved inside project Trash. Credentials and handle-shaped metadata elsewhere are still stripped or rejected. Baseline and returned-file hashes must remain valid after backup sanitization.
