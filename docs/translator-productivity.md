# Translator productivity in LoopCAT Classic

This update covers document translation, UI localization and revision. The workflows work locally in the editor. They do not require a cloud provider.

## Translate a repetition once

Confirm a segment and select **Review repetitions**. The first list covers the current file. Switch to **Entire project** to inspect other documents. Check the key, notes and neighboring text before using **Apply as drafts**. Review includes a reason for each excluded occurrence.

For example, translate the button *Open* as *Aç* and a status as *Açık*. In **Repetitions and consistency**, select **Conflicts only** and record **Keep different in this context** with a reason. A change to the text or relevant context reopens the decision.

Choose **Automatically fill safe repetitions** and **Save setting** only for projects where exact matches in the same context should be filled immediately. This mode stays within the current file. Drafts created this way need review. The translator's original confirmation is a separate command. Undo the batch once to remove the propagated drafts and retain the original. Undo history is session-local. A verified backup protects against a later loss of the workspace.

## Inspect context and reuse a phrase

Open **Info** to read the imported instructions alongside the current translation. Use the context controls to inspect nearby content, follow the document or select a linked image. A reading view works without a layout engine. Structured previews represent supported Word, spreadsheet, presentation and HTML content. A native application remains the final check for pagination, font substitution, wrapping and print layout. Use the existing subtitle controls for video work.

Search keys and source notes separately from editable reviewer comments. Character limits count graphemes. Byte limits use UTF-8. Pixel widths are estimates. Check client requirements before setting a project default. Screenshots are private by default and can be included at project export. Inspect every included image for client information.

Use **F4** for concordance. Choose the search side and translation memory. Select words in an example translation to insert only the useful portion. Whole-target replacement is a separate action. Phrase matches come from short complete translation memory units that match a span of the source. When a number has changed, compare the proposed replacement to the original. Ambiguous values stay available for human review.

## Check and deliver files

**QA workspace** supports file, project, filtered and explicitly selected segments. Check the count outside the current view before changing any rows. Save a named view to repeat a check. Group findings by file, category, severity or repeated cause. Changes to punctuation require reviewing the before and after text. Acknowledging a warning records a reason. Delivery still validates the original safety requirements.

On the project page select **Export translated files**. Confirm the file selection and names. **Check files** stages each native output. Resolve blocked files or explicitly select a smaller set. **Save ZIP** verifies the entry names and bytes. A browser without a file picker can request a download only. On desktop, **Save to folder** creates a fresh subfolder in the chosen directory.

The delivery contains the translated native files only. Native documents can retain their own source text, embedded content and metadata. Inspect those before sharing. A project package, by design, contains much more information, including supplied resource originals. See the [recovery guide](file-recovery.md).

## Exchange review edits

Use **Export for Word review** to issue an identifiable review copy. Preserve the table and review identifiers. Edit target cells and add comments. Return the document to the same project and compare the baseline, current draft and proposed edits. Select individual edits, review comments and make an explicit decision about conflicting changes. Accepted translations are drafts. Resolve comments or reopen them during revision. Restore an older translation as a new draft when needed.

An ordinary bilingual Word export has no trusted review baseline. Importing it as a new source document cannot reconcile earlier edits. Keep the original project and a full backup until review is complete. An independent project copy cannot accept returns addressed to the original project.

## Reuse a client's materials

Open **Client templates** in a personal project. Save a named template with the delivery suffix. Start another project from **Client templates** on the projects page. The preview resolves resource identities and flags missing resources. Templates stay on this installation. They omit search text, translations, comments, credentials and provider consent.

For an earlier source and translation, open **Align documents**. Choose the source on the left and translation on the right. Inspect confidence estimates and correct alignment using split, join, unlink and swap. Recheck all pairs after realignment. Approve only verified translations. Export the approved pairs as TMX or create a separate reference memory. Its generated TMX becomes the resource original. The two input documents remain outside the project.

## Verification and release

See the [verification record](translator-productivity-verification.md) for measured search times, known limits and the release checklist.

- `pnpm run verify:quality` runs static checks and the unit suite.
- `pnpm run verify:productivity` runs the integrated editor workflow, context and review checks, and offline pilot smoke tests.
- `pnpm run verify:productivity:native` exercises a tracked return through installed Microsoft Word.
- `pnpm run verify:productivity:scale` measures concordance and phrase retrieval on synthetic data in an isolated profile.
- `pnpm run verify:file-formats`, `pnpm run verify:browser-runner` and `pnpm run verify:assignment-interop` cover compatibility and fidelity.

Run the [translator pilot](productivity-pilot/README.md) with consenting participants before making any claim about productivity gains. The automated fixtures demonstrate behavior and cannot measure whether translators finish faster. Public release and signing are separate from implementation.
