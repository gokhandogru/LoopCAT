# LoopCAT translator pilot

Open [index.html](index.html) directly in a modern browser. Keep the two JavaScript files and the stylesheet next to it. No server, account, installation or internet connection is needed. The seven task pairs use fictional English → Turkish material. This is a study kit. It contains no observations from people.

## Before the session

1. Invite only translators who work in this language pair. If running the proposed 8–12 person pilot, include document translators, localization specialists and reviewers. Participation is optional. Explain who will see the counts, where they will be kept and when they will be deleted. Obtain permission on the page before timing. A participant may decline, pause or withdraw at any point.
2. Use separate, empty test workspaces for the current and preview builds. Record build numbers separately for the study, without participant identifiers. Keep device, language settings, enabled QA checks and resource coverage equivalent. Turn off external AI and synchronization. Never open production profiles or client documents.
3. Within each practice area assign successive volunteers orders 1, 2, 3, 4, then repeat. For the first task these start with current A, preview A, current B and preview B respectively. The other build always uses the other set. The starting pattern rotates after each pair. The sets match workload and traps. They do not prove equal difficulty.
4. Demonstrate navigation on unrelated practice text first. An observer operates the page and counts actions. Do not record the screen, clipboard, typed characters, person, organization or file paths. Keep the page open. A reload loses the session.

## Run each pair

* Download and extract the trial ZIP into its own empty folder. The facilitator reads the setup and scoring disclosure. Keep scoring-key.tsv and reviewer.txt out of the translator’s project and delivery. A key gives example wording. Accept equivalent translations with the right meaning and constraints.
* Supply the task instruction and prepare the indicated files before pressing **Start trial**. Start from the same point in both builds. A current build lacking a shortcut may use ordinary manual editing, a local viewer, separate exports or manual reconciliation. The output requirements remain identical.
* Count each editor command, navigation, click or continuous typing burst as one action. Count a shortcut once. When asked for keystrokes, tally physical key presses separately without recording their content. Measure time outside the editor and time to the first useful suggestion manually in whole seconds. Time waiting for the application stays in the trial. Pause only for unrelated interruptions. Offer breaks between pairs.
* Stop when the translator says the output is ready. Count objective unresolved errors against the key. Inspect the exported artifact independently of what the grid displayed. A specified blocker takes precedence even if later corrected. Mark an unfinished or unverifiable attempt incomplete. For unobserved metrics on incomplete attempts enter zero and exclude that attempt from performance calculations.
* **Save trial and continue** retains the numeric row only in memory. Start each trial in a fresh project without previously learned translations, approved exceptions or answers.

| Pair | Preparation and scoring detail |
| --- | --- |
| 1 · Repetition | Two XLIFF files contain 30 repeated labels, including five exceptions, plus a protected control and a manually cleared control. Clear the marked target during setup. Inspect both controls after delivery and verify Undo. |
| 2 · Context | Use the PNG as a local visual reference. Check the notes and four 8-character limits in the XLIFF. Verify 20 senses. Do not include the image or private annotations in the output. |
| 3 · Reuse | Import the TMX in an empty memory. Check 15 partial translations and 10 new quantities. Count a suggestion as accepted only when used in the translation. |
| 4 · QA and delivery | Import from both folders to retain six duplicate basenames. Check all 150 seeded findings. Count 50 intentional copies separately. Verify 12 distinct outputs by their unit IDs, including the final warning. |
| 5 · Word | Prepare an actual review copy in the trial project. A generic prebuilt return would have the wrong export identity. Follow reviewer.txt using whole table rows with their controls intact. Keep the concurrent local edit. Use manual comparison for the current build. Check the first edit before restoring it, then check the draft and comment. If the editor cannot preserve identities, record the failure. |
| 6 · Client setup | Use project.txt as a setup card, never as the new source. Use next.txt for the second project. Simulate an unavailable memory by archiving it in the test profile. Check the language pair, intended reference, term list, QA settings and suffix. |
| 7 · Alignment | Review both text files. Check the split, joined and unmatched lines against the 12 approved pairs. Verify that only the separate reference memory was written. |

## Keep or discard

**Download anonymous counts** creates one local JSON file with a practice area, order, task and build codes, active milliseconds, numeric counts and outcome codes. No free text, absolute time, names or device information is included. Small groups can still be recognizable. Keep reports private and never publish raw rows. Use one final report per session. **Withdraw and erase session** forgets in-memory results. Remove any downloaded report and test workspaces separately if consent is withdrawn.

## Interpret results

Compare each task and practice area separately using only matched completed trials. Report individual paired observations privately, the number of incomplete attempts, all blocking incidents, and median completion times, actions and errors. A blocker stops advancement. Investigate missing data and changed error counts before drawing conclusions. A faster preview with no decline in quality can justify further testing. A small convenience sample does not establish a general percentage improvement.

Optionally, with Node installed, run the following command on approved local count reports. It prints a summary to the terminal without creating files. Use exactly one report per session. It cannot detect duplicate participants.

    node summarize.cjs report-1.json report-2.json

The repository-only smoke test exercises the page with networking disabled, reads the 14 generated archives with the real LoopCAT readers and checks both sets of 150 seeded warnings, consent, scoring, withdrawal and anonymous export. From the repository root run

    node docs/productivity-pilot/smoke.cjs
