# Offline spelling in LoopCAT

Open **Spelling** from the workspace menu, the editor toolbar or **Language packs** in the QA panel. The catalogue lists dictionaries for the project first. Search by language or locale, such as `tr` or `en-GB`. Expand **Licence** to see the source and, after installation, the full notices.

## Install and choose a dictionary

1. If your project has a general language such as English, choose **Use for this project** on the appropriate variant. LoopCAT saves the choice with that project. You can change it later. The source and target codes used for translation memories stay the same.
2. Select **Download and install** on a connected build with a catalogue server, or **Install from file** and open a signed `.spellpack`. For an offline computer, transfer the file using **Save pack file** or the publisher’s download page. The extracted web ZIP works directly from `index.html`. Keep the dictionary file separate from the ZIP.
3. Wait for **Active**. If the dictionary is missing, choose **Later** to keep translating. Both spelling checks pause and QA says **Spelling not checked**. Existing checks and exports remain available.

Installed packs stay in the local browser or desktop profile. If storage is restricted, **Available for this session** means the pack must be imported again next time. Moving the web folder, clearing site data or changing profiles may also require reimport. A temporary dictionary does not grant access to projects if the browser blocks project storage.

Use **Refresh catalogue** or **Import catalogue** for a newer signed index, then **Update** to replace a dictionary. **Installed** filters the list to local packs. Removing a pack preserves project preferences and words. LoopCAT verifies each pack before activation. A failed download or verification leaves the previous working pack in place. A known withdrawal disables the affected pack. A signed file can still be imported offline when the last catalogue has expired. Use a current signed index for new downloads.

## Review a translation

Right-click an underlined word or place the caret in it and press **Shift+F10**. Select a suggestion and use normal editor undo if needed. On an editor without text highlighting, use the spelling count button. Protected tokens stay intact.

- **Ignore once** dismisses just this occurrence until the text changes or you leave the project.
- **Project dictionary** accepts a spelling for this project. The complete project list and chosen variant travel with each assignment, including single-file assignments. When you accept returned files, new project words merge automatically. Undoing a return preserves words already in the project or contributed by another accepted return.
- **Personal dictionary** accepts a spelling in this language across projects in this profile. Personal words, ignored occurrences and dictionary packs stay local. Keep a separate copy of important terms when using temporary storage.

Manage both word lists in **Spelling**. Remove an entry to resume checking it. Entries preserve case and accents.

Run **Check project spelling** or the usual **Run QA checks**. Spelling scans all translated targets, including hidden files. Other QA checks keep their usual scope. Select a warning to open its occurrence. Use **Next** and **Previous** to see every warning. Rerun a changed or cancelled scan for an up-to-date total. Spelling warnings are advisory. They never block final export or assignment return. Project reports and the Quality Passport show the total and up to 50 warnings. Anonymized reports omit the words and file names.

## Local build and verification

The current development release uses 127 signed packs covering 184 locale tags and 88 primary language subtags. The local staging area is `artifacts/spelling/`. Open `dictionaries.html` there to save a named file. That directory is generated separately from the app. A source-only checkout contains the signed starter index and public key, and needs matching pack files or a newly staged test catalogue for integration tests.

A hosted build looks for `./spelling/index.json` and `./spelling/packs/<sha256>.spellpack` by default. Serve the staged directory there, outside the app shell cache. For a separate publisher, set `LOOPCAT_SPELLING_SOURCE` to an HTTPS directory ending in a slash **before building** the desktop and web apps. Allow unauthenticated cross-origin GET requests for public data files, including requests from file and desktop origins. The build pins the path and the desktop network rule permits only the index and content-addressed dictionary GET requests. File and desktop builds without a configured publisher support local import. No public server or production key is configured in this checkout.

After staging packs, run `pnpm verify:spelling` and `pnpm verify:spelling:desktop`. The app uses the WebAssembly build in `hunspell-wasm@0.3.0` pinned in the lockfile. The renderer build embeds its engine bytes in a local worker. Only data files come from the publisher. See [the licence notices](hunspell-LICENSE.txt) and the publisher instructions in the source checkout at `docs/spelling-catalogue.md`.
