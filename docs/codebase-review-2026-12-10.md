# LoopCAT architecture and codebase review

Reviewed on 10 December 2026. Scope: the repository working tree based on commit `f345656`, including the existing uncommitted DeepL changes.

**Review baseline:** the findings and verification below describe the code before the December 10 repairs. F1–F5 and the small OpenXML lookup improvement are now implemented and covered in the [December 10 release note](releases/0.0.4-dev.20261210.1.md); broader P2 architectural work remains follow-up scope. Source links point to the current repository files, which may now contain the fixes. Reproduction scripts and logs are retained as local review evidence and are not published repository assets.

LoopCAT has a substantial foundation: offline operation, transactional storage, recovery checkpoints, ownership fencing, protected credentials, isolated workers, modular controllers, and extensive tests. Its fundamental weakness is that important guarantees are still implemented differently in different workflows. A controller can bypass project-operation guards, a search can lose its completeness metadata, and a user action can span several commits while appearing atomic.

The recommended direction is to consolidate these guarantees in a few explicit application and domain boundaries. Preserve the existing application and improve it incrementally. The highest-value work is operation ownership, trustworthy translation output, consistent persistence outcomes, and behavioral verification of those boundaries.

## Scope and evidence

The review combined parallel source inspection of architecture and UI orchestration, persistence and recovery, formats and resources, and desktop security and AI. It traced critical workflows, ran the existing checks, and added isolated reproductions. It is a broad, risk-focused review, not a claim that every line or every supported format has been exhaustively verified.

The inventory contains 414 first-party JavaScript runtime/configuration files outside vendor, scripts, and unit-test directories, totaling approximately 95,014 lines including comments and blanks. There are 271 feature JavaScript files, 312 unit-test files, and 92 script files. Generated distribution copies and the 64,937-line vendored package-exchange module were not treated as independently maintained application code. Inventory (local review evidence: `metrics.json`).

Application source files were not edited. New files are this report and review evidence; the renderer cache was rebuilt for verification. The existing dirty working tree was preserved. Reproductions use synthetic data, isolated databases or browser contexts, and mocked credentials/transports.

Priority means implementation urgency for this product, not an exploit severity score. **P1** findings threaten translation correctness, save/history integrity, or session isolation and should precede production qualification. **P2** findings concern atomicity, release reliability, scaling, and maintenance. Structural risks are distinguished from reproduced behavior.

| ID | Priority | Finding | Evidence level |
| --- | --- | --- | --- |
| F1 | P1 | Async work can publish into or export the wrong project | Production callback reproductions |
| F2 | P1 | Truncated TM candidates can produce false complete 100 percent matches | Production search/scoring reproduction |
| F3 | P1 | Nested OpenDocument translations can disappear on export | Real DOM and ZIP round trip |
| F4 | P1 | Pending undo can resurrect stale redo after a new edit | Production command bus reproduction |
| F5 | P1 | Permanent save conflicts enter an endless retry and copy loop | Production autosave and storage reproduction |
| F6 | P2 | Credential rollback restores references but not native secrets | Production service fault injection |
| F7 | P2 | Failed resource duplication publishes an empty resource | Production repository fault injection |
| F8 | P2 | Composition and permissive types leave boundaries too easy to bypass | Source and compiler inventory |
| F9 | P2 | Large project aggregates amplify writes and centralize domain policy | Storage and project implementation trace |
| F10 | P2 | Worker use and pagination do not consistently bound total work | Source trace and operation-count experiment |
| F11 | P2 | Verification is partly tied to source spelling and runs late in repository CI | Build, test and workflow inspection |
| F12 | P2 | Offline updates can mix releases or strand older clients | Actual service worker in a lifecycle model |
| F13 | P2 | Provider capabilities and trust policy have multiple independent owners | Cross-platform implementation trace |

## F1 Async operations need one project ownership contract

**Observed behavior.** The `refreshFileLifecycle` callback checks the current project before its first read, then publishes project and segment records after awaits without checking whether the session changed. One controlled interleaving replaced project B with project A. Another left the current project as B while its segment array contained A's records. The callback is used after file mutations and when undoing file deletion. [Composition callback](../src/app/application-composition.js).

The same class of failure reaches delivery. Bilingual DOCX export validates A and starts QA on A, then reads the live project and segments again after asynchronous QA. In the reproduction, navigation during that wait caused it to build B and publish A's QA findings into the current session. [Export workflow](../src/features/import-export/delivery-export-controller.js). Undo/redo refresh also checks project identity before an awaited segment read and publishes afterward without another check. [History controller](../src/app/application-command-history-controller.js).

These are deterministic tests of actual production callback bodies with controlled scheduling. They demonstrate incorrect in-memory publication and export selection; they do not establish persistent cross-project database corruption. Version and ownership checks may reject subsequent stale writes.

**Why it is architectural.** The code already has a good project-operation registry with generation tokens, cancellation, and committed-write draining. The main project-open flow uses it carefully. Safety depends on each author remembering to apply it to every new asynchronous path. [Existing operation registry](../src/features/editor/project-operation.js).

**Proposed change.** Make an operation context mandatory at the application-service boundary. It should capture project ID, session generation, expected record versions, cancellation, and activity ownership. Read all records for an export into an immutable snapshot, validate that snapshot, and build from it. Explicitly decide whether an export continues for its captured project after navigation or cancels; both policies can be correct if applied consistently. Publish UI state only when the operation still owns the session, and publish related project/segment changes together.

**Acceptance.** Navigate A to B and A to B to A at every asynchronous boundary of file refresh, undo, source update, import, QA, and export. No operation may publish records or findings into a later session. An export must use the same project and record revision for validation, content, filename, and activity receipt. Runnable reproduction (local review evidence: `reproduce-navigation-race.cjs`) and results (local review evidence: `navigation-race.json`).

## F2 TM certainty must describe the entire relevant search

**Observed behavior.** With 601 exact-source units for “Save”, where the first 600 use “Kaydet” and the last uses “Sakla”, candidate retrieval returns only 600. Scoring those candidates returns “Kaydet”, score 100, `searchComplete: true`. Scoring the full set returns both targets at 99 because the source has conflicting translations. The retrieval limit therefore removes evidence needed by the certainty policy. [Candidate truncation](../tm.js), [batch truncation](../tm.js), [ambiguity and completeness scoring](../linguistic-core.js).

This matters beyond ranking: current 100-percent-threshold pretranslation checks score and `safeToApply`, without requiring retrieval completeness, so it can apply this bounded result. [Pretranslation decision](../src/features/editor/tm-pretranslation-controller.js). Context-distinct imported TM units make this input possible; it is not necessary to assume 601 entirely identical database records. The reproduction executes production retrieval/scoring with mocked storage/index reads rather than a populated IndexedDB.

**Proposed change.** Return a typed search result containing candidates, completeness, truncation reason, and exact-match ambiguity information. Query the complete exact-source equivalence group, or maintain a versioned summary of its distinct targets and contextual variants. Use candidate limits for fuzzy suggestions without allowing the cap to establish certainty. Carry completeness through workers, scoring, pretranslation, analysis, and presentation.

**Acceptance.** Put a conflicting target immediately beyond every retrieval cap. A result may qualify for automatic application only if the relevant ambiguity check is complete. Compare bounded retrieval against an exhaustive oracle across duplicates, context variants, multiple memories, resource changes, and batch searches. Keep a separate distinction between “top suggestions found” and “safe automatic application”. Reproduction and results (local review evidence: `formats-results.json`).

## F3 Format mappings must have unambiguous ownership of nested content

**Observed behavior.** OpenDocument extraction selects a parent paragraph and a nested footnote paragraph as separate editable units. The parent's serialized content also includes the footnote. Export replaces the parent first, detaching the original child node. Updating the cached child reference then changes a detached node, leaving the original footnote text in the exported document. [Extraction](../localization.js) and [reconstruction](../localization.js).

In a synthetic ODT round trip, parent “Outer” was changed to “DIS” and footnote “Inner” to “IC”. The resulting `content.xml` contained “DIS” and the untranslated “Inner”. Invalid mapping indexes are also silently skipped in this reconstruction path, while the nearby OpenXML builder rejects missing or duplicate mappings.

**Proposed change.** Define a format-neutral mapping invariant: every translatable unit owns a non-overlapping text range or an explicit subtree slot. Nested independent units should appear as stable protected placeholders in their parent. Validate every mapping before output, and reject missing, duplicate, or inconsistent mappings. Replacing children before parents alone is insufficient if the parent target embeds stale child markup.

Start with the OpenDocument adapter, then reuse the mapping validator across other XML containers. Preserve original bytes and immutable structural metadata separately from user target text. Avoid broad parser rewrites until fixtures demonstrate the exact preservation contract.

**Acceptance.** Parent and child translations both survive footnotes, annotations, nested text boxes, and tables; protected tags remain valid; deliberately broken mappings fail before delivery. Reopen exported fixtures in the relevant office application as a separate interoperability gate. The current reproduction used real DOM/ZIP behavior in headless Edge, not LibreOffice or Word qualification. Probe (local review evidence: `formats-repros.cjs`) and result (local review evidence: `formats-results.json`).

## F4 History operations need ordering and branch identity

**Observed behavior.** Undo removes an entry, awaits its command, then pushes a redo entry. A new edit during that await clears redo, but the older undo later inserts its stale redo entry anyway. The reproduction starts undo of B to A, applies new edit C while undo waits, then completes undo. C remains visible, but redo is enabled and restores B over C. [Command bus](../src/commands/command-bus.js) and [undo store](../src/commands/undo-store.js).

The test uses the real bus/store with command functions simulating the production controller's mutate-before-await ordering. It is not a full keyboard/browser reproduction. Existing UI routes can invoke asynchronous history operations, and button state alone does not serialize them.

**Proposed change.** Order execute, undo, redo, and externally recorded typing transactions per project. Give history an explicit generation or branch ID so a pending result cannot resurrect redo on a newer branch. Handle failed commands against the same branch. Coordinate this with F1 rather than introducing a second competing session owner.

Do not hold a project lock while an AI/network request runs. Capture and compute outside the mutation queue; serialize the short commit/history-publication phase and validate its versions.

**Acceptance.** Deferred undo followed by typing never exposes stale redo; simultaneous undo calls preserve stack order; failures restore the correct branch; navigation prevents stale history refresh. Include `recordApplied`, not only `execute`, in the test matrix. Probe (local review evidence: `persistence-command-order.cjs`) and result (local review evidence: `persistence-command-order.json`).

## F5 Conflicts are a save state rather than a retryable exception

**Observed behavior.** Autosave requeues every failure after two seconds. A stale record produces `StorageConflictError`, and storage preserves a new complete conflict copy on every attempt. Four automatic attempts for one unchanged stale draft produced four conflict copies, one pending save, and another retry scheduled. The newer durable target was correctly preserved. [Autosave retry](../src/features/editor/autosave-service.js), [version conflict](../storage.js), [conflict preservation](../storage.js).

Retrying the same rejected version cannot resolve this conflict. Repeated preservation can consume more storage precisely when recovery needs space. Existing journal compaction does not deduplicate these conflict records.

**Proposed change.** Give persistence typed outcomes: transient failure, version conflict, lost ownership, quota exhausted, validation failure, and cancellation. Retry only transient outcomes with bounded exponential delay. Preserve one recovery record per record/version/draft identity; pause the save obligation and expose compare, reacquire/retry, and export actions. A newer draft should update the preserved recovery state. Never automatically overwrite the durable winner.

**Acceptance.** One conflict followed by 100 timer ticks creates one recovery record and no automatic repeat attempts. Transient errors still recover automatically. Quota and ownership failures retain the draft without accumulating duplicate work. Probe (local review evidence: `persistence-conflict-retry.cjs`) and result (local review evidence: `persistence-conflict-retry.json`).

## F6 Credential changes need a commit protocol across stores

**Observed behavior.** The native vault uses a deterministic scope-derived reference and overwrites the secret behind it. The renderer saves the native secret first, then browser references. If the browser write fails, rollback restores the old reference but cannot restore the secret already replaced behind that same reference. The reproduction reports a save error and restores the reference, yet the next native request uses the replacement key. [Native vault](../desktop/protected-credentials.cjs) and [renderer save/rollback](../src/features/ai/ai-credential-storage-service.js).

Multi-key settings saves span project storage and two credential changes, which compounds the partial-commit problem. Configuration assembly also initiates credential persistence and suppresses its rejection, making the timing less explicit. [Settings sequence](../src/features/ai/ai-settings-persistence-controller.js) and [runtime configuration](../src/features/ai/ai-runtime-settings-service.js).

**Proposed change.** Create a new opaque credential version without overwriting the old one; persist the new reference/settings; acknowledge commit; retire the previous version afterward. Stage all keys for a settings change before selecting the new references. On interruption, retain a usable old version or explicitly reconcile the partial commit. Keep configuration assembly pure and make persistence an awaited operation.

**Acceptance.** Inject failure after every native/browser/project boundary, including rotation, deletion, second-key failure, and restart. A failed operation must not silently change which credential a retained reference resolves to. This is a consistency defect, not evidence that plaintext keys leaked. The reproduction used synthetic keys and mock encryption/fetch. Probe (local review evidence: `security-credential-rollback.cjs`) and result (local review evidence: `security-credential-rollback.json`).

## F7 Resource duplication must publish a complete snapshot

**Observed behavior.** Duplication commits a visible resource header before copying its entries. A failure during the second write leaves “Main copy” in the catalog with zero copied entries even though the operation rejected. The source remains intact. Termbase duplication also reads related concepts, designations, and terms separately, permitting a mixed-time snapshot if another editor changes them. [Duplication](../project.js).

**Proposed change.** Snapshot the source resource graph coherently, prepare the duplicate, and publish its header plus entries in one transaction with version guards. For large resources, stage chunks invisibly and publish a single ready marker after verification. An interrupted staged copy must be resumable or removable.

**Acceptance.** Failure at every stage leaves a complete published copy or no published copy. Concurrent source changes yield a coherent snapshot or explicit retry. The catalog cannot mistake an unfinished copy for a usable resource. Probe (local review evidence: `persistence-duplicate-resource.cjs`) and result (local review evidence: `persistence-duplicate-resource.json`).

## F8 Module extraction has outpaced ownership and static contracts

`application-composition.js` is 6,951 lines, contains 158 calls through `appRuntime.featureFactories`, and performs 381 `document.querySelector` calls. Bootstrap has 198 import declarations. These counts are symptoms rather than defects by themselves: composition legitimately connects many features. The problem is that the composition file also implements operations such as file refresh, snapshot saves, and source preparation while sharing mutable session access with hundreds of injected adapters. F1 demonstrates the resulting bypass of an existing safety boundary. [Composition](../src/app/application-composition.js) and [runtime factory registry](../src/app/bootstrap.js).

There are useful runtime validations and real behavior tests. Static contracts remain weak at central seams: `Window.CatHan` and the desktop bridge are `Record<string, any>`, strictness and `noImplicitAny` are disabled, and many public controller ports use `any`. Some root files are followed through imports, so the compiler coverage is broader than the explicit include list; other major compatibility modules and desktop code are outside the inspected program. [Global declarations](../src/types/global.d.ts), [configuration](../tsconfig.json) and actual compiler files (local review evidence: `typecheck-files.log`).

The import verifier bans test-only imports and imports of legacy `app.js`; it does not enforce feature boundaries, domain/UI direction, or access to the compatibility global. [Verifier](../scripts/verify-import-boundaries.cjs).

**Proposed change.** Create feature-level composition modules and narrow public ports for ProjectSession, ProjectOperation, DocumentSnapshot, RepositoryCommand, SearchResult, and ProviderTransport. Move operational behavior out of composition into application services. Introduce strict TypeScript or strict JSDoc islands one vertical feature at a time; JavaScript files need not all be renamed. Replace `any` at public boundaries with explicit records and `unknown` plus validation for external inputs. TypeScript's strictness options support such incremental tightening. [TypeScript guidance](https://www.typescriptlang.org/docs/handbook/2/basic-types).

Add dependency rules that reject access to another feature's internal controllers and new compatibility-global access outside explicit adapters. Prove the rules reject negative fixtures. Avoid another layer of tiny factories or a generic dependency-injection container: the goal is fewer owners and clearer guarantees.

**Acceptance.** One complete feature compiles strictly without public-port `any`; application composition contains wiring, not asynchronous business workflows; a feature's tests can instantiate its public service without reconstructing the whole runtime. A new operation cannot omit project ownership or a repository result's failure classification.

## F9 Persistence needs smaller aggregates and explicit domain command plans

Two design pressures are converging in storage.

First, immutable source packages remain inside mutable project records. DOCX source bytes are retained as base64, document structures are attached to the project, and metadata updates spread the full project. Storage clones mutations and journals complete before/after records. Checkpoints can externalize assets, but the authoritative aggregate still carries them. A small project setting change can therefore copy and journal large source payloads. This is structural write amplification, not a measured latency claim. [Source bytes](../docx.js), [project update](../project.js), [journal writes](../storage.js).

Second, the central mutation boundary handles assignment ownership, immutable-source rules, submission state, resource protection, historical versions, optimistic concurrency, catalog updates, resource generations, journaling, and notification. Every mutation includes several shared stores in its readwrite scope, while per-record processing repeats project/assignment/resource lookups. A single context-wide queue and broadly overlapping transactions couple unrelated work. [Mutation scope](../storage.js) and [policy reads](../storage.js). IndexedDB transaction scope affects concurrency; minimizing unnecessary overlap is meaningful. [MDN guidance](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB).

**Proposed change.** Separate project metadata, document metadata, immutable source assets, and segment records. Reference content-addressed assets in authoritative records as well as backups. Introduce explicit domain command plans containing required stores, expected versions, policy inputs, changes, and receipts. Prepare outside the transaction; recheck versions, fencing, and invariants inside it. Cache repeated policy reads within the transaction. Preserve atomic publication for imports and assignments, using staging where necessary.

Narrower transaction scopes alone will not create independent commits while all mutations share the queue, journal, and `appMeta` generation updates. Prioritize smaller records, repeated-read elimination, and bounded operations; change ordering and generation design only when measurements justify it.

Migrate assets with dual reads: new records use asset IDs; old records remain readable; hashes and export/restore equivalence are verified before compaction. Retain the proven journal/checkpoint design. Changing the database engine should follow measurements that demonstrate a limit this work cannot resolve.

**Acceptance.** Renaming a project with a large source document writes data proportional to metadata size. Policy reads scale with affected projects/resources rather than segment count. Record queue delay, transaction duration, oldest pending draft age, bytes journaled, and checkpoint lock duration. Benchmark foreground saves during large resource work while preserving existing fencing, cancellation, and rollback tests.

## F10 Bound work throughout the pipeline

**Measured algorithmic issue.** Generic OpenXML export repeatedly calls `items.find` inside a depth-sort comparator and again during reconstruction. Instrumented synthetic exports of 1,000, 2,000, and 4,000 paragraphs performed 1,500,499, 6,000,999, and 24,001,999 item comparisons. The approximately fourfold work for doubling input demonstrates quadratic behavior. [Lookup loop](../localization.js) and experiment (local review evidence: `formats-openxml-scaling.json`). Recorded timings include instrumentation overhead and are not release performance limits.

**Broader design issue.** Archive decompression is already routed through a worker in production, an important mitigation. Full uncompressed entry maps still return to the renderer for DOM parsing, reconstruction, and source-package handling. Resource pagination also loads the complete resource through `getAll`, then filters and sorts it in a worker before slicing a page. Worker isolation improves responsiveness but does not bound total heap, transfer volume, or cold-read cost. [Resource snapshot](../src/features/resources/resource-query-worker-runtime.js) and [selection/pagination](../src/features/resources/resource-query-core.js).

**Proposed change.** Immediately precompute an item-index map and node depths for OpenXML reconstruction. Next, define memory, cancellation-latency, and foreground-task budgets at import/export/resource boundaries. Use indexed cursor pagination for common resource sort/filter paths, with explicitly versioned ordering semantics. Current locale-sensitive numeric collation cannot simply be replaced by raw IndexedDB string ordering; retain a separate cancellable path for sorts that cannot be indexed equivalently. Represent expensive full-library searches explicitly and stream results with progress. Keep parsing/reconstruction in a worker where feasible, or yield bounded chunks when DOM requirements prevent that. Transfer compact records or buffers rather than whole inflated archives repeatedly.

**Acceptance.** Doubling document size should not quadruple lookup work. A resource's first page should not require retaining the entire library for ordinary indexed views. Test cancellation and peak memory with realistically large documents, multilingual TMs, long histories, and several resource windows. Preserve format fidelity and atomic publication while changing performance behavior.

## F11 Verification should enforce outcomes and run before release

The existing suite is substantial and useful: all 2,144 unit tests passed, including concurrency and reliability cases. The new defects demonstrate gaps in cross-component schedules and format/search invariants, not an absence of testing.

However, `verify-release.cjs` is 29,496 lines with 3,186 `assertIncludes` call sites. It checks many literal implementation snippets, factory names, and test names. This couples verification to source spelling, adds maintenance cost, and can leave an incorrect execution schedule undetected. The build also injects a workflow driver into the composition closure and removes test branches for production. Such characterization tests are useful during extraction, but differ from running an unmodified production artifact. [Literal assertions](../scripts/verify-release.cjs) and [build transformation](../scripts/build-renderer.cjs).

The two repository-defined workflows run manually or for release tags; neither declares a pull-request trigger. External CI and branch protection were not inspected, so this is specifically a repository configuration finding. [Desktop workflow](../.github/workflows/desktop-release.yml) and [Linux workflow](../.github/workflows/linux-release.yml).

A concrete integration omission is present in the current DeepL work: the eager provider graph imports `deepl-provider-adapter.js`, but the browser runner's handwritten dependency allowlist omits it. The reused server returned HTTP 403 for that import. Regression's module therefore never starts and the runner eventually reports only “Running...”. This is a test-runner integration defect, not evidence that the built product cannot load DeepL. [Runner dependency list](../scripts/browser-runner-electron.cjs) and diagnostic (local review evidence: `regression-edge-diagnostic.log`).

With that single file allowed only in a diagnostic harness, Regression reaches an assertion labeled as a Groq provider check. The composite assertion also requires Cohere to immediately follow Anthropic in the provider list; DeepL now sits between them. The stale adjacency expectation is sufficient to fail the test and does not establish a Groq transport failure. [Assertion](../regression-test.html) and [registry ordering](../ai.js). Separate transport assertions from intentional UI-order assertions so failures identify the actual contract.

**Proposed change.** Add a fast pull-request workflow for the existing static/unit checks and a small set of production-artifact behavior tests. Derive test asset permissions from the relevant dependency graph or manifest, and fail immediately on missing module requests. Add a deterministic scheduler/fault-injection harness around the actual public application services. Test invariants with an exhaustive TM oracle, nested-format fixtures, interrupted multi-store operations, navigation at awaits, and failure after each credential phase. Gradually replace literal source assertions with typed interfaces, AST dependency rules, executable behavior, and manifest validation. Retain valuable release provenance, signing, packaging, and platform qualification checks separately.

**Acceptance.** A harmless internal rename does not require updating large assertion blocks. Deliberately broken session guards, missing completeness propagation, and changed commit order fail behavior tests. Every proposed fix here has a regression that fails on the reviewed code. The built production artifact is exercised without injecting privileged access into its composition closure.

## F12 Offline releases need immutable caches and client version coordination

**Observed in a lifecycle model.** Cache identity is manually derived from app version and a static revision string. Installation writes directly into that cache. If a changed worker or imported asset manifest triggers installation without changing cache identity, and one asset fetch fails, the active cache can contain a new index and old application code even though installation rejects. Changing application bytes alone does not necessarily trigger worker installation. [Cache identity and install](../service-worker.js).

When identity changes, activation deletes every prior LoopCAT cache and claims clients. Only the activating tab performs the save/reload flow. Another open tab can retain the old application code, then fail to load an old content-hashed lazy module offline because its release cache has been deleted. [Activation](../service-worker.js), [tab activation flow](../src/features/update/update-controller.js), [hashed chunks](../scripts/build-renderer.cjs).

The evidence executes the actual service worker against a deterministic CacheStorage model; it is not a full browser upgrade test. The second case assumes the old tab had not imported that lazy feature already. The normal service-worker waiting lifecycle exists partly to avoid mixed client versions; `skipWaiting` changes that assumption. [Lifecycle guidance](https://web.dev/articles/service-worker-lifecycle).

**Proposed change.** Derive a release identity from generated asset contents; populate a new immutable cache; publish only after completeness/integrity validation. Keep previous caches while clients use them, or coordinate an all-client save/reload handshake before retiring a release. Include the release ID in diagnostics. Do not equate project ownership broadcasts with release coordination.

**Acceptance.** Test two open tabs, an unvisited lazy feature, offline activation, interrupted asset download, unchanged package version with rebuilt assets, and restart during activation. An unsuccessful install must not alter assets serving the active release. Probe (local review evidence: `security-offline-cache.cjs`) and results (local review evidence: `security-offline-cache.json`).

## F13 Provider policy should have one declarative owner

Provider defaults, URL normalization, API-key requirements, external-processing classification, desktop endpoint restrictions, browser CSP, and lazy capability tables live in separate places. The adapter contract describes only a small portion of this information. Adding a provider requires synchronized edits across these owners. Browser CSP grants whole provider hosts where desktop policy restricts specific paths, illustrating a difference in enforcement precision rather than a demonstrated exfiltration exploit. [AI policy](../ai.js), [desktop policy](../desktop/main.cjs), [browser CSP](../index.html), [capabilities](../src/ai/providers/install-lazy-provider-adapters.js).

**Proposed change.** Introduce a versioned `ProviderDefinition`: identity, supported operations, approved origins/paths/methods, auth mechanism, limits, and external-processing classification. Generate what can be generated, including policy tables and UI capabilities. Enforce path/method constraints in transport where CSP cannot express the same policy. Keep request/response serialization in provider adapters. Use the same positive and negative URL/operation matrix across browser and desktop transports. Pass explicit credential handles rather than discovering them in arbitrary headers.

A lower-priority product decision concerns consent. The project checkbox sounds like a project-wide source-sharing permission, while hosted Command Centre actions can proceed through per-action consent even when it is off. README explicitly documents this OR behavior, so it is not classified here as unauthorized sending. If projects need a hard confidentiality restriction, model `blocked` separately from `ask`, and approve an immutable request plan describing destination and included context. [Checkbox](../index.html) and [documented policy](../README.md).

**Acceptance.** Adding a provider requires no parallel handwritten endpoint or capability lists; one policy definition drives those surfaces. Provider serialization, UI localization, and platform-specific integration may still require changes. The same forbidden operation is rejected on both platforms. Action-time consent remains explicit, and the UI clearly distinguishes a prohibition from a request for confirmation.

## Proposed architecture and implementation order

Keep one application with explicit feature boundaries. The following separates ownership without requiring a new UI framework or service deployment model:

```mermaid
flowchart TD
  UI[Editor and feature views] --> AS[Application services]
  AS --> OC[Project operation context and history ordering]
  AS --> DS[Domain services and validated snapshots]
  DS --> CP[Domain command plans]
  CP --> TX[Atomic persistence kernel]
  TX --> DB[Metadata and segment stores]
  TX --> IM[Immutable source assets]
  AS --> JOB[Bounded worker jobs]
  AS --> PR[Provider request plans]
  PR --> PT[Transport and credential boundary]
```

The operation context controls ownership and publication. Domain services define meaning: whether a match is complete, which content belongs to a translation unit, and what constitutes a complete resource copy. The persistence kernel retains transaction, journal, fencing, and version guarantees. Platform adapters own external effects.

| Stage | Concrete work | Completion gate | Relative effort |
| --- | --- | --- | --- |
| 1 Correctness | F1 through F5, including minimal typed save outcomes, plus the small OpenXML lookup fix | Reproductions converted to failing-then-passing behavior tests; no stale publication, false certainty, lost nested translation, stale redo, or repeat conflict loop | Several focused changes; highest urgency |
| 2 Atomic user actions | F6 and F7; extend typed save outcomes and operation/history contracts | Failure after every phase leaves an explicit recoverable state; no falsely restored key or visible partial copy | Medium; crosses existing stores/processes |
| 3 Enforced feature boundaries | Extract one vertical feature, strict public ports, dependency rules, pull-request checks | First strict feature has no public `any`; negative architecture fixtures fail; production behavior checks run automatically | Medium; expand only after proving the pattern |
| 4 Storage and scale | Asset references, transaction plans, policy-read reuse, resource queries, worker budgets | Write amplification and foreground save latency measured and reduced without recovery/fidelity regression | Larger; requires migration and benchmarks |
| 5 Release and provider consistency | Immutable offline releases, client coordination, provider definitions | Multi-tab offline upgrade matrix and common transport-policy matrix pass | Medium; independent of the storage migration |

Treat F12 as a release gate before distributing the next hosted offline update; it can proceed in parallel and must not wait for stage 4. Use the existing project-operation registry, storage kernel, format adapters, and focused controllers as the starting points. Measure improvements in correctness, write volume, operation latency, and boundary enforcement. File count or shorter composition alone is not a success criterion.

## Verification results and limits

| Check | Result |
| --- | --- |
| Unit suite | 2,144 passed; no failures or skips |
| ESLint using installed executable | Passed |
| TypeScript project check using installed executable | Passed |
| Import-boundary verifier | Passed |
| Release-contract verifier | Passed; its output reports 483 reviewed-contract tests |
| Production and test renderer build | Passed |
| Renderer contract | Passed; reported production graph 11,561,733 bytes across 70 modules, not a startup-transfer measurement |
| Targeted review probes | Navigation/export, history, conflict retry, duplication, credential rollback, TM certainty, nested ODT, cache lifecycle, and OpenXML work-count cases reproduced |
| Electron browser suite | Could not start its renderer in this host; GPU/renderer launch failure, not an application test assertion |
| Edge browser-suite fallback using the unmodified runner allowlist | Reliability, Security policy, Offline shell, and Smoke passed; Regression timed out because the DeepL adapter import received HTTP 403 from the test server; remaining suites were not reached |
| Isolated Edge diagnostics with only DeepL added to the review harness allowlist | Regression ran and failed its stale provider-adjacency assertion; Workspace storage and Package round trip passed. Large project produced no assertion result before the diagnostic time limit; App workflow was not run. Repository test sources and their assertions were unchanged |

`pnpm lint` and `pnpm typecheck` attempted an environment-driven dependency reinstall and aborted because module-directory replacement required a TTY. The checks were rerun successfully through the installed executables without changing dependencies. This is recorded as a tool-environment issue, not a product defect.

Reproduction scripts, raw results and browser diagnostics remain in the local, unpublished `reports/codebase-review-2026-12-10/` evidence directory. At the review baseline, the full browser suite was not passing; the subsequent repair validation is recorded in the release note linked above. The additional legacy TM-import probe demonstrates inconsistent identity semantics, but the associated project import control was not found in the current HTML; it is therefore retained as supporting evidence rather than presented as a confirmed visible-UI data-loss finding.

Native Office/LibreOffice interoperability, packaged releases on all operating systems, live paid AI requests, external branch-protection configuration, dependency vulnerability scanning, and real crash/power-loss testing were not performed. The scope and limitations of each synthetic reproduction are recorded with its finding. Existing protections materially reduce risk: transactional journals, optimistic versions, ownership fencing, verified checkpoints, sandboxed renderers, endpoint restrictions, encrypted credentials, and data-only Exchange packs should remain intact throughout the changes.
