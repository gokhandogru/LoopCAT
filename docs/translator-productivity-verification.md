# Classic translator productivity verification

12 December 2026 · Windows x64 · local development preview

Use the [workflow guide](translator-productivity.md) to try the changes. These results cover generated data and temporary profiles. They do not measure translator time savings.

## Behavior checked

| Area | Evidence from this implementation |
| --- | --- |
| Human decisions and propagation | Exact repeats, intentional differences, changed context, locked and deliberately empty targets, stale selections, failed commits and Undo. The command history keeps segment identities across batches of up to 10,000 rows. |
| Reading and localization | A 10,000-row reading test, two-way navigation and live drafts. Structured Word, Excel, PowerPoint and isolated HTML examples, keyboard pin adjustment, byte and character checks and a narrow RTL layout. Preview triggered no network requests in the fixture. |
| Memory reuse | Unsafe matches and forbidden terms, deliberate blanks in TM and AI workflows, adapted codes, short phrases, selected concordance insertions, ambiguous substitutions, canceled queries and cache invalidation. |
| QA, delivery and setup | The production renderer created a project, imported two files, applied repetitions as drafts, undid and redid them, saved a QA view and verified a ZIP. It created a reference memory from approved alignment pairs and resolved it in a second project created from a template. A separate test used 12 colliding filenames, checked output hashes and exercised desktop folder writes. |
| Revision | A generated review document went through installed Microsoft Word and back. The test exercised tracked decisions, comments, notes, draft restoration, Undo and Redo and a stale preview. A review is tied to its originating project. |
| Exchange and recovery | Round trips in both Classic–Pro directions, assignment preparation and return, failed saves, restart and index repair, portable projects and workspace backups. Word and SRT, VTT and SBV fixtures cover both generations of original mappings, altered source text and corrupted bytes. |
| Compatibility | The format suite exercised 57 document routes plus resources. The browser runner passed its workflow, storage, package and large-project checks. Firefox and WebKit resource editor checks passed, including draft recovery. The Arabic audit passed 98 captures and 11 functional checks. |

## Translation memory measurements

The scale script seeded 100,000 synthetic English–Turkish entries and an exact phrase index in IndexedDB. It used the real import path for the last row and metadata. Unrelated fuzzy tokens were omitted. The first read used a fresh renderer over an existing disk index. Repeat figures are medians of three runs. Process startup, building indexes and importing a full client memory are outside these numbers.

| Operation | First read | Repeat |
| --- | ---: | ---: |
| Phrase lookup | 40.5 ms | 3.2 ms |
| First 50 concordance results | 12.0 ms | 5.6 ms |
| Rare target near the end | 3,067 ms | 51.9 ms |
| No matching text | 4,769.5 ms | 46.3 ms |

Cancellation took 13.4 ms in the no-match test. An exhaustive first read remains slower than two seconds. A bounded, generation-checked cache speeds repeat searches. A changed memory or an oversized result set can require scanning again. The separate resource editor uses a worker with its own performance test. In the full production renderer, the 100,000-entry first page took 4,065 ms, the next page 1 ms and a full-resource search 186 ms. The longest main-thread timer gap was 17 ms. **The two-second cold-load release gate remains open.** Three fresh workers over the same already seeded store took 1,688–1,892 ms under lighter load. Those measurements cannot substitute for the full check. Run benchmarks without simultaneous builds to reduce contention.

## Release checklist

1. Save a verified backup before upgrading. Keep the old installation and a separate test profile available. Project packages use schema 11 and backups use schema 12. Use compatible assignment readers at both ends. Follow the [recovery procedure](file-recovery.md) for a rollback.
2. Repeat the commands in the [guide](translator-productivity.md) on the intended release build. Include `pnpm run verify:assignments`, `pnpm run verify:arabic` and `pnpm run verify:resources --performance-gate`. Review timing outliers separately from correctness failures.
3. Check native layout with representative client documents. Office preview is structured. Pixel widths and alignment confidence are estimates. Check formatting, fonts, pagination and metadata in the receiving application. Keep reference image sharing opt-in.
4. Run the [seven paired pilot tasks](productivity-pilot/README.md) with consenting translators. Stop on lost work, incorrect reuse, unintended disclosure, unsafe delivery or an unresolved critical defect. Verify the actual deliverables before making speed claims.
5. Qualify, sign and distribute a single build only after reviewing the evidence. Local previews carry the checkout version. Use the build identity in the local receipt to distinguish previews from published builds.
