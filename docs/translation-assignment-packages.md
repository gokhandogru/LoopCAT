# Translation assignments and return packages

This workflow exchanges files between independent LoopCAT installations through email or a shared folder. It is separate from **Export project**, which remains a whole-project portability and backup action. LoopCAT's assignment archives do not implement Trados `.sdlppx` or `.sdlrpx` compatibility.

## Owner workflow

Open **Translation packages** in a project, select the files to assign, and enter the translator's name, instructions, optional due date, and review policy. One active translator assignment is allowed per file and target language. Explicit reassignment supersedes the earlier dispatch for the selected files; it does not withdraw an archive already sent.

The owner overview puts pending returns and term decisions ahead of assignment history. In setup, **Select unassigned files** skips files already assigned. **Prepare package** becomes available after the translator, files, and any required reassignment choice are in place.

Resource selection initially includes lookup-enabled TMs, the main TM destination, and TBs enabled for lookup, QA, or term contribution. Additional linked inactive resources can be selected without enabling their lookup or QA settings. Projects with older name-based links include their active resources automatically. The preview lists the filenames, segment counts, and resources. Expand **Package size** to calculate the approximate uncompressed size.

Save the `.loopcat-translation.zip` archive and send it using your normal file-sharing method. Translator names are workflow labels, not verified accounts or digital signatures.

LoopCAT records a successful export after the file write and verification succeed. When the browser can only request a download, check the downloaded archive and choose **Mark package saved** to acknowledge it. A canceled picker, failed write, or failed verification leaves the assignment prepared for retry. An unexported prepared assignment can also be canceled, releasing its files and restoring any assignments it temporarily superseded.

## Package compatibility

New assignments use shared package schema 2 for LoopCAT and LoopCAT Pro. LoopCAT continues to save `.loopcat-translation.zip` and `.loopcat-return.zip` files; the filename extensions have not changed. Open either through **Open translation or return package**. Earlier LoopCAT version 1 archives remain readable.

Supported Pro assignments open in the same isolated translator workspace. Each file retains its original reconstruction engine and mapping, so native target export and completed-file returns use the source application's document structure. LoopCAT validates required capabilities and engine versions before opening a package. A package needing an unsupported engine or version is rejected with an update message. Reconstruction engines are bundled with the app; an archive cannot supply executable code.

Whole-project continuation and replacement backups retain these mappings and package identity. Importing an independent copy removes the original assignment authority while retaining native reconstruction data, allowing independent target export and a new assignment. Schema 2 is the exchange format version; it does not change the finalized-file batch workflow described below.

## Translator workflow

Import the translation package to open a separate assignment workspace. Only assigned files and their source reconstruction data are supplied. The source text, source structure, file scope, and supplied resource settings are protected from editing.

Supplied TM/TB content is an isolated, read-only snapshot. A separate working TM receives the translator's translation contributions. Resource IDs and local names are isolated so a same-named existing TM or TB cannot be mistaken for a supplied snapshot. Lookup order, penalties, and QA policies are preserved. TM entries use the project's language pair; termbase concepts retain their linked multilingual designations.

The assignment overview shows the translator's instructions, due date, and confirmation progress for each file. **Select ready files** picks completed files for the next batch. Other files can return later. Preparing a return freezes the selected files for this revision. Select a finalized file to export its saved work again. Corrections require a new assignment revision.

For a contribution-enabled supplied TB, add new term proposals. Proposals travel with their originating file. This workflow does not send edits or deletions to existing supplied terms.

## Receiving and merging work

Import a `.loopcat-return.zip` archive into the owner's installation. LoopCAT checks assignment identity, revision, dispatch identity, source version, file/segment scope, and the immutable baseline before staging work for review. Importing a return does not replace the project.

The merge compares three versions: the dispatched baseline, the owner's current segment, and the returned segment. Unchanged local content can receive the translator's changes; unchanged returned content preserves local changes; identical changes are accepted once. Different changes to the same editable content require an explicit choice. Current source replacement or resegmentation blocks the old dispatch; renaming a file alone does not invalidate it.

Review the sent baseline, current project, and returned work together. Choose a resolution for each conflict, then select **Refresh preview with resolutions**. Choices and manual text carry across pages. Expand the changes to inspect individual targets before accepting. The final transaction checks that the reviewed project, segments, and resources still match. It applies accepted segment updates and their receipt together. Reimporting the same return cannot duplicate or revive an earlier decision. Superseded or otherwise ineligible returns can be retained for inspection but cannot overwrite the current assignment.

The default **Needs review** policy records accepted translations as needing owner review and does not immediately write them into the owner's main TM. Owner confirmation applies to the current target, including any owner correction. An explicitly trusted assignment can contribute accepted translations at merge time.

Target files containing translations that need review can be exported after a warning, provided structural checks pass. Export preserves review status and does not contribute to the main TM.

Term approval is a separate decision from translation acceptance. The owner chooses a compatible destination TB and approves or rejects each new proposal. An already present term is reused rather than duplicated; proposal provenance and notes remain available in the assignment record. Existing terms are not silently overwritten.

Accepted operations have durable receipts. Undo checks that the affected work still matches what the operation wrote; later edits are preserved. TM entries or terms used by another accepted contribution are retained.

## Portability and recovery

If a previous import reported **Work was saved. Resource indexes need repair**, open the saved translator assignment in the same LoopCAT profile. Choose **Translation packages → Maintenance → Repair resource indexes**. Wait for **Resource indexes are ready** before checking matches. Repair rebuilds the local lookup indexes and preserves the assignment, translations, and supplied resources.

The local database uses schema 12, whole-project packages use schema 11 and backups use schema 12. Full replacement restores and normal whole-project handoffs preserve assignment state, immutable baselines and receipts. Earlier package and backup schemas remain accepted. Keep a verified pre-upgrade backup because an older installation can reject newer files.

Update both clients before sending new assignments. Each dispatch includes the selected spelling variant and the full project word list, even for one assigned file. Check that list before sharing. Personal words and language packs stay on the sender’s device. See [offline spelling](spelling.md).

An assignment that supplies a resource with original files declares `resources.originals.v1` in its required capabilities. Both clients must understand the feature. An older reader that cannot preserve those files must decline the dispatch before importing it. Keep the existing dispatch and return files for assignments already in progress.

The sender shares each supplied resource's complete original files, including unselected languages, notes and hidden sheets. Review the file list and sizes before sending. The recipient's working resources stay read-only. Exclude a resource from the assignment if its full contents cannot be shared. There is no separate legacy bundle.

An independent project copy has no authority to receive or submit work for the original assignment. Copy imports and copy restores therefore drop assignment records and bindings and remove inherited assignment review provenance. Their copied resource snapshots become ordinary independent local resources.

Moving an entire assignment workspace to Trash preserves its assignment records in the Trash payload; restoring it restores those records. Permanent project deletion removes its assignment records. These whole-project actions do not enable source changes within an active assignment.

Assignment archives retain required source reconstruction data and pass the existing portable-data sanitizer. Ordinary metadata credentials and local handles are excluded; real source JSON keys such as `password` and `fileHandle` are preserved inside the documented source reconstruction paths. Hashes detect inconsistent content; they do not authenticate an external sender.

## Current scope and verification

The current workflow supports offline file assignments, completed-file return batches, active-resource snapshots, new-term proposals, three-way merge review, and guarded undo. It does not provide a live shared TM/TB server, online accounts, in-app delivery, arbitrary project editing by recipients, or automatic reconciliation of a changed source file.

Automated checks cover independent translator profiles, conflict and stale-preview protection, source changes, duplicate returns, superseded assignments, transactional failure, deferred/trusted TM updates, term approval, undo, source reconstruction preservation, resource isolation, backup replacement, copy isolation, and older-schema compatibility. Browser and packaged-application qualification are separate checks.

New interface messages enter the standard source catalog and locale synchronization workflow. Existing translations are preserved, and added messages receive translations and placeholder checks in the bundled locales. The runtime supports English fallback, while the release validator still requires complete locale coverage.

Shared-format regression tests additionally cover a Pro HTML assignment with inline formatting and nontranslatable content, native target export, completed-file return validation, same-package reopening, backup restoration, independent-copy export and reassignment. A LoopCAT owner fixture accepts a Pro-shaped return under the default review policy and deduplicates retransmission. Worker tests cover cancellation, retry, failed message delivery and failed destination writes. These tests do not establish compatibility with every document produced by every Pro version.

### Qualification evidence

The implementation was qualified locally on 28 November 2026:

| Check                           | Result                                                                                                                                                                                                                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full unit suite                 | 1,840 tests passed, with zero failures or skips. Coverage includes contracts, atomic saves, stale guards, read-only resources, older resource links, copies, recovery, merge undo, and concurrent TM edits.                                                                                         |
| `pnpm verify:assignments`       | Three isolated production-renderer profiles; three completed-file batches; conflict resolution; duplicate return; default and trusted review; automatic TM contributions; separate term approval; canceled/failed exports; explicit download acknowledgment; restart; accessibility and narrow RTL. |
| Package dialog UX               | 23 rendered states across desktop and narrow screens, including dark mode and Arabic at 320 and 390 CSS pixels. The journey checks button and text bounds, tab order in both directions, Escape, and focus restoration from both entry points. Automated accessibility checks run on 22 states.     |
| Large reviews and history       | 16 conflicts render in pages of 10 and 6 with manual choices preserved. Opening the 61-change disclosure renders its first 50 changes on demand. A history fixture with 200 extra receipts mounts 32 dialog elements while collapsed and 167 on its first expanded page.                            |
| `pnpm verify:tm-bulk-update`    | Existing bulk contribution workflow, repeat-run deduplication, project scope, accessibility, and RTL checks passed.                                                                                                                                                                                 |
| `pnpm verify:office-formatting` | Portable Office/DTP reconstruction and formatting checks passed. The assignment journey additionally verified DOCX and JSON delivery and XLIFF return handling.                                                                                                                                     |
| Renderer and code checks        | Production/test builds, renderer contract, import boundaries, ESLint, TypeScript, Prettier, and Stylelint passed.                                                                                                                                                                                   |
| Localization                    | Source and compiled catalogs validated for English, Turkish, Catalan, Spanish, and Arabic.                                                                                                                                                                                                          |
| Representative size             | One 1,000-segment file with 5,000 active TM entries produced a 1.34 MiB serialized package. Building, validating, isolating, and merging it took 2.72 seconds in the starting run and a median of 2.27 seconds across three runs after the changes. These are local observations for this fixture.  |

The reproducible assignment script is `scripts/verify-assignment-workflow.cjs`. Its `output/assignment-verification/` directory contains the handoff results in `report.json`, per-screen measurements in `ux-report.json`, screenshots, and exchanged archives. The local qualification covers the Windows Electron renderer. Signing, distribution, and platform-specific release testing follow the normal release process.

To reproduce the large-index regression check, build the renderer and run `node scripts/verify-assignment-workflow.cjs --large-resource-index`. It seeds 150,000 existing TM index rows in an isolated owner profile before opening the owner's translation package in that profile. The check exercises the imported resource links and the translator's index repair action.

On 29 November 2026, a separate storage regression opened a 316-segment assignment with 130,000 pre-existing rows in each of the TM and terminology indexes. The import completed on the normal JavaScript stack, preserved the original resource entries, and produced clean indexes. Repairing the indexes again and reopening the same package also passed.
