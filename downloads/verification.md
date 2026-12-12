# LoopCAT 0.0.4-dev.20261212.1 release verification

Published on 12 December 2026 as a development preview.

- [GitHub prerelease, all twelve files and checksums](https://github.com/gokhandogru/LoopCAT/releases/tag/preview-0.0.4-dev.20261212.1)
- [All-platform workflow](https://github.com/gokhandogru/LoopCAT/actions/runs/49032516081)
- [Package sizes, direct links and SHA-256 digests](latest-release.json)
- [Release notes and upgrade guidance](../docs/releases/0.0.4-dev.20261212.1.md)
- [Public downloads website](https://loopcat-downloads.gokhan-dogru.chatgpt.site)

## Source and builds

The [tagged source](https://github.com/gokhandogru/LoopCAT/commit/766131054020d221ed11f6072fa84a555cbe16dd) is `766131054020d221ed11f6072fa84a555cbe16dd`. The build ID is `0.0.4-dev.20261212.1+source.cf1a63a797e1`, derived from source fingerprint `cf1a63a797e180e7a531e6d25293e545456188b23f7825f4dac2f40b69566409`. Download-only changes to this directory preserve the packaged source.

All seven jobs passed. The builds cover Windows installer and portable editions, universal macOS, Linux x64 and the static web application. The two Mac launch jobs unpacked the distributed archive and launched it on Apple Silicon and Intel. The final job checked the combined release bundle.

The Windows and web receipts matched the source snapshot and ZIP contents. Downloaded platform artifacts passed their SHA-256 lists and the all-platform layout check. The Linux ZIP contains the original AppImage and DEB. A separate readback checked both hashes, CRCs and the AppImage executable bit.

## Publication checks

GitHub reported the expected sizes and SHA-256 digests for all ten application packages, the macOS guide and the checksum list. Anonymous HTTP checks confirmed all twelve files and byte counts. The public checksum list was downloaded and hashed. The three ZIP mirrors in this directory match the corresponding release files.

The existing public downloads site was updated to version 14. Browser checks covered the ten package choices, matching checksum links, both Mac chip options, the live GitHub feed and the fallback snapshot. Checks also covered the news and gallery, narrow screens and the English and Arabic manual links. No installer clicks were counted by the browser checks.

## Scope and limitations

During preparation the version check caught a missing unsigned-preview label. The TMX and assignment workflows also exposed a contrast issue when buttons changed state. The final source corrects the label and switches the button background and text together. The original checks remain in place.

Windows builds are unsigned. The universal macOS build uses an ad-hoc signature without Developer ID signing or notarization. This preview requires separately supplied signed dictionaries for spelling checks. Back up the workspace before updating and review final files in their target applications. See [file recovery](../docs/file-recovery.md) and [the preservation review](../docs/file-preservation-review-2026-12-12.md).

---

# LoopCAT 0.0.4-dev.20261210.1 release verification

Verified and published on 10 December 2026.

- [GitHub prerelease and all twelve assets](https://github.com/gokhandogru/LoopCAT/releases/tag/preview-0.0.4-dev.20261210.1)
- [Successful all-platform workflow](https://github.com/gokhandogru/LoopCAT/actions/runs/48497408137)
- [Release manifest with sizes, SHA-256 hashes and direct URLs](latest-release.json)
- [Public downloads website](https://loopcat-downloads.gokhan-dogru.chatgpt.site/)

## Source and download verification

The release tag and application builds use commit `bc286070ded75ebac7ddc09a47c3a933a32ff12a`. The source fingerprint is `37638999c7ed4f177a48b7c976b8771f39157b67dd6e97382395ed1a5733bffd`, giving build ID `0.0.4-dev.20261210.1+source.37638999c7ed`. Later download-only commits do not change this packaged source snapshot.

The release contains ten application packages: Windows installer and portable EXE/ZIP, universal macOS DMG/ZIP, Linux x64 AppImage/DEB and a ZIP containing both, and the web ZIP. The Mac installation guide and combined checksum file bring the total to twelve assets.

Downloaded CI artifacts passed checksum and all-platform artifact validation. Windows and web build receipts matched the exact committed source identity. The Linux ZIP was decoded and checked against the original AppImage and DEB hashes, including CRC and executable Unix permissions for the AppImage. All twelve uploaded files matched GitHub's stored SHA-256 digests and byte sizes. Anonymous requests returned HTTP 200 with the expected content length for every public file; the public checksum file was downloaded and hashed. The published binary files were not all downloaded a second time. Repository ZIP mirrors pass `verify-repository-downloads.cjs`.

## Platform and repair verification

All seven workflow jobs passed: Windows, macOS, Linux, static web, Apple Silicon launch, Intel Mac launch and combined release-bundle verification. Native jobs exercised quality gates, browser workflows, file formats, Exchange, accessibility, Resources, packaged launch, artifact integrity, Electron fuses and checksums. Both Mac launch checks used the exact distributed universal archive.

The first Windows attempt failed the Resources Save and next result-page-boundary check. A single retry of the failed job passed using the same source commit and unchanged test assertions. This intermittent check also appeared in an earlier release; the retry does not establish that its timing sensitivity is resolved.

This release preserves the DeepL desktop integration and addresses F1–F5 from the December 10 review: asynchronous project/export isolation, complete exact-source TM retrieval, nested OpenDocument reconstruction, undo/redo ordering and terminal autosave failures. Local validation passed 2,241 unit tests, 485 release behavioral checks, nine Edge browser suites and 12 native-export integrity checks. See the [release notes](../docs/releases/0.0.4-dev.20261210.1.md) and [codebase review](../docs/codebase-review-2026-12-10.md). The remaining architectural findings are follow-up work.

## Website verification

The existing public website's live GitHub feed picked up the published December 10 preview without a Site deployment. Postpublication browser checks used the actual anonymous release API and public page: the version badge, latest release news, all ten package choices and matching checksum links showed the new release. Both Mac chip choices resolved to the universal packages through the installation-guide flow. No installer downloads or download-counter updates were triggered. No page errors or mobile horizontal overflow were observed. Hosting-only Cloudflare challenge submissions were blocked separately.

Bundled fallback, older saved cache and cache-expiry behavior were also checked. A fresh saved feed can remain cached for up to ten minutes; the unchanged bundled fallback still points to December 1 when no newer cached or live feed is available. The static caption also still says December 1.

No new Sites version was deployed. Automatic approval review rejected the live repository credential transfer through the documented hidden-input helper, including after explicit user approval. The credential was not written to files or command arguments. A bounded offline caption patch and a replacement bundled snapshot based on the actual twelve published assets were prepared locally, but remain unapplied and undeployed. The live feed makes the new downloads available; updating the static caption and offline fallback remains outstanding.

## Qualification limits

This remains a development preview. Windows packages are unsigned; macOS uses ad-hoc signatures without Developer ID signing or notarization. Existing production signing requirements were not changed. Passing these checks does not establish that every workflow is bug-free or that native document interoperability is qualified in every office application.

---

# LoopCAT 0.0.4-dev.20261201.1 release verification

Verified and published on 1 December 2026.

- [GitHub prerelease and all twelve assets](https://github.com/gokhandogru/LoopCAT/releases/tag/preview-0.0.4-dev.20261201.1)
- [Successful all-platform workflow](https://github.com/gokhandogru/LoopCAT/actions/runs/46748400564)
- [Release manifest with sizes, SHA-256 hashes and direct URLs](latest-release.json)
- [Public downloads website](https://loopcat-downloads.gokhan-dogru.chatgpt.site/)

## Source and download verification

The release tag and application builds use commit `df9460b6dbc2cb96ad536c2806eebf4ad4919fc1`. The source fingerprint is `d795d22747dcfd49c8f6dd5a09ef9862853042e5b6d3340f5ad2b7fa0849f4b5`, giving build ID `0.0.4-dev.20261201.1+source.d795d22747dc`. Later download-only commits do not change this packaged source snapshot.

The release contains ten application packages: Windows installer and portable EXE/ZIP, universal macOS DMG/ZIP, Linux x64 AppImage/DEB and a ZIP containing both, and the web ZIP. The Mac installation guide and combined checksum file bring the total to twelve assets.

Downloaded CI artifacts passed checksum and all-platform artifact validation. Windows and web build receipts matched the committed source identity. The Linux ZIP was decoded and checked against the original AppImage and DEB hashes, including CRC and executable Unix permissions for the AppImage. All twelve uploaded files matched GitHub’s stored SHA-256 digests and byte sizes. Anonymous requests returned HTTP 200 with the expected content length for every public file; the public checksum file was downloaded and hashed. The published binary files were not all downloaded a second time. Repository ZIP mirrors pass verify-repository-downloads.cjs.

## Platform and repair verification

All seven workflow jobs passed: Windows, macOS, Linux, static web, Apple Silicon launch, Intel Mac launch and combined release-bundle verification. Native jobs exercised quality gates, browser workflows, file formats, Exchange, accessibility, Resources, packaged launch, artifact integrity, Electron fuses and checksums. Both Mac launch checks used the exact distributed universal archive. Firefox and WebKit resource workflows passed.

This release addresses all 14 reviewed findings in workspace freshness, project-session ordering, asynchronous AI/TM ownership and cancellation, protected credentials, native HTML/XLIFF export, regex filtering and lookup/history performance. Local validation passed 2,121 unit tests, 480 release behavioral regressions and nine Electron browser suites. See the [release notes](../docs/releases/0.0.4-dev.20261201.1.md) and [detailed repair record](../docs/codebase-repair-2026-12-01.md).

## Website verification

Sites version 12 was published from source commit `bf64644b9b0ae0b9a4a72f0ed5745351f20421de`. The public downloads website includes the December 1 preview, all twelve verified release assets, updated release news and the established installation guidance. Public access, tutorials, manuals and download counters remain in place.

Browser checks against the published website passed all ten package choices (four Windows, two macOS, three Linux and one web), both Mac chip selections, bundled-release fallback, an older saved cache and a mocked live-feed refresh using the published release metadata. Desktop and mobile preview screenshots were inspected; mobile navigation and overflow checks passed. No installer downloads or counter updates were triggered. Hosting-only Cloudflare challenge submissions were blocked and recorded separately from application actions.

## Qualification limits

This remains a development preview. Windows packages are unsigned; macOS uses ad-hoc signatures without Developer ID signing or notarization. Existing production signing requirements were not changed. Passing these checks does not establish that every workflow is bug-free. Native XLIFF reconstruction remains synchronous; the repair removes repeated scanning rather than all export latency.

---

# LoopCAT 0.0.4-dev.20261130.2 release verification

Verified and published on 30 November 2026.

- [GitHub prerelease and all twelve assets](https://github.com/gokhandogru/LoopCAT/releases/tag/preview-0.0.4-dev.20261130.2)
- [Successful all-platform workflow](https://github.com/gokhandogru/LoopCAT/actions/runs/46464008629)
- [Release manifest with sizes, SHA-256 hashes and direct URLs](latest-release.json)
- [Public downloads website](https://loopcat-downloads.gokhan-dogru.chatgpt.site/)

## Source and download verification

The release tag and all application builds use commit `661f433b23d92d4372de24fc0136d048b852a4ab`. The source fingerprint is `3d142ec542d25cdb9c4eacf885f842d0b643f9c3e52d24d21f302a6bfbdf5917`, giving build ID `0.0.4-dev.20261130.2+source.3d142ec542d2`. Later download-only commits do not change this packaged source snapshot.

The release contains ten application packages: Windows installer and portable EXE/ZIP, universal macOS DMG/ZIP, Linux x64 AppImage/DEB and a ZIP containing both, and the web ZIP. The Mac installation guide and combined checksum file bring the total to twelve assets.

Downloaded CI artifacts passed local checksum and all-platform artifact validation. Windows/web build receipts matched the exact source identity and repository mirror bytes. The Linux wrapper's decoded AppImage and DEB matched their original hashes, and the AppImage retains executable permissions. All twelve uploaded assets matched GitHub's stored SHA-256 digests and byte sizes; anonymous requests to every public download returned HTTP 200 with the expected content length. The public checksum file was downloaded and matched the prepared bytes. The release tag points to the recorded source commit. Repository ZIP mirrors pass `verify-repository-downloads.cjs`.

## Platform verification

All seven workflow jobs passed: Windows, macOS, Linux, static web, Apple Silicon launch, Intel Mac launch and combined release-bundle verification. The unit suite passed all 1,863 tests. Release checks also cover browser workflows, file formats, Exchange, accessibility, Resources, native window lifecycle, packaged launch, artifact integrity, Electron fuses and platform checksums. Windows translation-package, returned-work and resource-recovery checks passed. Firefox and WebKit Resources checks passed in the static-web job. Both native Mac launch checks used the exact distributed universal archive.

## Tutorial invitation verification

Fourteen focused invitation and locale tests passed. Production renderer verification confirmed that test-harness markers are excluded. The built web package contains the published Google Form URL. Tests of both registered desktop external-link handlers accepted that exact URL and rejected eleven altered or unrelated URL variants; OS-level browser launching was stubbed in that handler test.

Browser checks of the corresponding hosted-app preview confirmed no invitation on the first session, a nonmodal invitation on the second, **Not now** persisting across reload, focus returning to **New project**, and the permanent **Workspace → Tutorials and feedback** link opening the live form. Local policy tests cover 30-day postponement and permanent suppression on the device. Downloads and app use remain available without registration; the form link contains no translation content.

## Qualification limits

This remains a development preview. Windows packages are unsigned; macOS uses ad-hoc signatures without Developer ID signing or notarization. Passing automated checks does not establish that every workflow is bug-free. The previously recorded large-resource cold-load performance target remains open; this release did not repeat that benchmark.

---

# Historical verification: 0.0.4-dev.20261130.1

Verified and published on 30 November 2026.

- [GitHub prerelease and all twelve assets](https://github.com/gokhandogru/LoopCAT/releases/tag/preview-0.0.4-dev.20261130.1)
- [Successful all-platform workflow](https://github.com/gokhandogru/LoopCAT/actions/runs/46414806055)
- [Release manifest with sizes, SHA-256 hashes and direct URLs](latest-release.json)
- [Public downloads website](https://loopcat-downloads.gokhan-dogru.chatgpt.site/)

## Source and download verification

The release tag and all application builds use commit `d652c4bfe3ff752505281e816391ab9d3fd42600`. The source fingerprint is `db3cc4d245f8ce958b8b6f31b575497aad4a927fe4d7004cb90d085e3787608f`, giving build ID `0.0.4-dev.20261130.1+source.db3cc4d245f8`. Download-only commits do not change this packaged source snapshot.

The release contains ten application packages: Windows installer and portable EXE/ZIP, universal macOS DMG/ZIP, Linux x64 AppImage/DEB and a ZIP containing both, and the web ZIP. The Mac installation guide and combined checksum file bring the total to twelve assets.

Downloaded CI artifacts passed local checksum and all-platform artifact validation. Windows/web build receipts matched the exact source identity and repository mirror bytes. The Linux wrapper's extracted AppImage and DEB matched their original hashes. All twelve uploaded assets matched GitHub's stored SHA-256 digests and byte sizes; anonymous requests to every public download returned HTTP 200 with the expected content length. The release tag points to the recorded source commit. Repository ZIP mirrors pass `verify-repository-downloads.cjs`.

## Platform and translation-package verification

All seven workflow jobs passed: Windows, macOS, Linux, static web, Apple Silicon launch, Intel Mac launch and combined release-bundle verification. The unit suite passed all 1,853 tests. Release checks also cover browser workflows, file formats, Exchange, accessibility, Resources, native window lifecycle, packaged launch, artifact integrity, Electron fuses and platform checksums.

The final Windows build passed the translation-package journey across three isolated profiles and three completed-file batches. Evidence includes conflict resolution, duplicate-return protection, owner review, term proposals, canceled/failed exports, restart recovery, keyboard access, narrow RTL layout and 23 UI states with no reported UX failures. The workflow retains the `Translation-packages-evidence` artifact.

TM and TB lookups passed after same-profile and isolated-profile import, reopening, repair and restart. Exact TM matches scored 100, fuzzy matches scored 73, terminology and QA matches were present, disabled resources were excluded, and packaged TM/TB snapshots stayed read-only. Editor suggestions were checked as well as the lookup APIs.

The first Windows attempt timed out at the Resources Save and next page-boundary check. The complete local Resources journey passed, and a single retry passed the Windows job without changing source. Earlier release preparation corrected outdated schema fixtures, preserved ordinary explicit Save to TM behavior while enforcing assignment review eligibility, and preserved scoped terminology graph links in shared package conversion.

## Website verification

Sites version 9 was published from commit `915f8925c994129b3f5a391e9404ac9958ca68d1`. Its bundled release feed includes all current assets. The page now describes assignments, completed-file returns, review and index recovery; the English online manual includes the package workflow. Existing public access, counters, other manuals and earlier news remain available. The downloadable Word guide retains its stated September date.

Browser checks verified all ten package selections against the November 30 release. Both Mac chip choices resolved to the universal DMG and ZIP through the guide-first dialog. The updated screenshot and manual loaded on the published website, its release badge and primary download showed the new version, and the inspected desktop viewport had no horizontal overflow. Desktop and narrower preview layouts were visually inspected. JavaScript syntax checks and the Worker build passed.

## Qualification and performance limits

This is a development preview. Windows is unsigned; macOS uses ad-hoc signatures without Developer ID signing or notarization. Passing automated checks does not establish that every workflow is bug-free.

The local 100,000-entry Resources benchmark measured a 4,806 ms cold query against a 2,000 ms target, a 1 ms warm query, a 153 ms search and a 33 ms maximum timer gap. The optional cold-load performance target was missed and remains open; it is not reported as release-qualified performance.

---

# Historical verification: 0.0.4-dev.20261127.1

Verified and published on 27 November 2026.

- [GitHub prerelease and all eleven files](https://github.com/gokhandogru/LoopCAT/releases/tag/preview-0.0.4-dev.20261127.1)
- [Successful all-platform workflow](https://github.com/gokhandogru/LoopCAT/actions/runs/46014416062)
- [Release manifest with sizes and SHA-256 hashes](latest-release.json)
- [Public downloads website](https://loopcat-downloads.gokhan-dogru.chatgpt.site/)

## Source and download verification

The release tag and all nine application packages use source commit `5942ea519e235a86ed854cdd0ead0c506a281c08`, with source fingerprint `77b78b75fb3a275df633151d1150b449bb57933a1c036c310aa10182e39db941`. Later download-only commits do not change packaged application code.

Windows installer and portable EXE/ZIP, universal macOS DMG/ZIP, Linux x64 AppImage/DEB and the web ZIP are published, alongside the Mac installation guide and combined checksums. All eleven public assets were downloaded in full and independently checked against their expected SHA-256 hashes and byte sizes. Repository ZIP mirrors and their receipts pass `verify-repository-downloads.cjs`.

## Platform and workflow verification

All seven jobs passed: Windows, macOS, Linux, static web, Apple Silicon launch, Intel Mac launch and the combined release bundle. Quality checks include 1,771 tests, browser and file-format workflows, Exchange, accessibility, Resources, native lifecycle, packaged launch, artifact integrity, Electron fuses and checksums. Both Mac architectures and universal signatures were verified.

The release adds project sorting and audiovisual translation for SRT, WebVTT and SBV. Browser coverage exercises local video, live translation captions and subtitle timing. The release checks also corrected the offline test server's asset list and synchronized a Resources test with the save-completion state before opening the add-entry dialog.

## Website verification

The website update was built from Sites source commit `3302ffe00c09aa3ded81d62f6e96d46c322b6a35`. Its bundled release feed contains all current downloads; the page describes project sorting and subtitle editing and announces Gokhan Dogru's GenAI in Localization presentation. Existing public access, download counters and manuals are preserved.

Desktop and 390-pixel mobile checks passed for all nine package choices, both Mac chip options, the guide dialog and the fallback release feed with GitHub unavailable. No page errors, serious/critical automated accessibility violations or horizontal overflow were found. Desktop and mobile screenshots were inspected.

This remains a development preview: Windows is unsigned and macOS is ad-hoc signed without notarization. Passing automated checks does not establish that every workflow is bug-free.

---

# Historical verification: 0.0.4-dev.20261122.1

Verified and published on 22 November 2026.

- [GitHub prerelease](https://github.com/gokhandogru/LoopCAT/releases/tag/preview-0.0.4-dev.20261122.1)
- [Public downloads website](https://loopcat-downloads.gokhan-dogru.chatgpt.site/)
- [Release manifest: files, byte sizes, SHA-256 hashes and URLs](latest-release.json)
- [Successful all-platform workflow](https://github.com/gokhandogru/LoopCAT/actions/runs/44999817698)

## Source and downloads

All nine application packages were built from commit `c192ec11510f4cef161e21e70f027cd61d2cce84`. The release tag points to that revision. Later download-documentation commits do not change the packaged application code.

Available packages: Windows installer EXE/ZIP and portable EXE/ZIP; universal macOS DMG/ZIP for Apple Silicon and Intel; Linux x64 AppImage/DEB; and web ZIP. The release also includes the current Mac installation guide and `SHA256SUMS.txt`.

The combined CI bundle passed its artifact and checksum checks. All 11 public assets matched GitHub's stored digests and byte sizes, and each asset was downloaded in full and independently hashed. The combined published checksum list covers all nine application packages and the installation guide. The web build receipt matches the tagged source revision.

## Platform verification

All seven jobs passed: Windows, macOS, Linux, static web, Apple Silicon launch, Intel Mac launch, and the combined release bundle. Native checks include 1,760 unit tests, static quality gates, all nine browser suites, Exchange and file-format workflows, automated accessibility, Resources workflows and native window lifecycle, packaged launch, artifact integrity, Electron fuses and checksums. Firefox and WebKit Resources checks passed in the web job. Universal Mac signatures and both architectures were verified.

The release checks exposed and corrected two issues: the browser runner now tests the workspace at a full desktop viewport and waits for nested menu panels before checking keyboard focus; the status filter now has enough space for Catalan labels in the macOS system font. All 60 native Mac locale/font/viewport/theme combinations passed after the width correction.

XLIFF and Statistics verification includes 63 bilingual interchange checks, XLIFF schema validation, native/split word-count agreement for individual files, selected files and project scope, and upgrading an existing import while preserving an edited translation and its archived version. See the [release notes](../docs/releases/0.0.4-dev.20261122.1.md).

## Download website

Sites version 7 was published from source commit `830cabb5b2566f9670d44ae013af334187a4ce66`, preserving the public audience and download counter. The page now describes the modern workspace, XLIFF and Statistics improvements, shows the updated editor, and serves matching English and Arabic online manuals.

Chrome checks at desktop and 390-pixel mobile widths verified all nine package choices against this release. Both Mac package formats and Apple Silicon/Intel choices resolved correctly through the guide-before-download dialog. The bundled release snapshot worked with the GitHub feed unavailable. Local assets, checksum links, installation guide and manual navigation were checked. No JavaScript page errors, serious/critical automated accessibility violations or mobile horizontal overflow were found. Desktop and mobile screenshots were inspected.

## Qualification limits

This remains a development preview. Windows is unsigned; macOS is ad-hoc signed, without Developer ID signing or notarization. Native InDesign rendering remains unverified. Automated checks do not establish that every workflow is bug-free or replace the remaining production qualification checks.

---

## Historical November 15 verification

# LoopCAT 0.0.4-dev.20261115.1 release verification

Verified and published on 15 November 2026.

- [GitHub prerelease](https://github.com/gokhandogru/LoopCAT/releases/tag/preview-0.0.4-dev.20261115.1)
- [Public downloads website](https://loopcat-downloads.gokhan-dogru.chatgpt.site)
- [Release manifest: filenames, byte sizes, SHA-256 hashes and URLs](latest-release.json)
- [Successful all-platform workflow](https://github.com/gokhandogru/LoopCAT/actions/runs/43723356019)

## Source and downloadable files

All packages were built from commit `e5d1f43e6b7a7eb574c40e0e397a7a22a1c95db8`. The release tag points to that exact revision. Later download-documentation commits do not change the packaged application source.

Nine application packages are available: Windows installer EXE/ZIP and portable EXE/ZIP; universal macOS DMG/ZIP for Apple Silicon and Intel; Linux x64 AppImage/DEB; and the web ZIP. The release also includes the Mac installation guide and `SHA256SUMS.txt`.

The combined CI bundle passed its artifact rules and nine package checksums. All 11 uploaded assets matched GitHub's stored SHA-256 digests and sizes. Every public download was then fetched in full and independently hashed: all 11 matched, including the checksum file and installation guide. The web build receipt also matched the release source commit and ZIP hash.

## Platform and format checks

All seven release jobs passed: Windows, macOS, Linux, static web, Apple Silicon launch, Intel Mac launch, and combined-bundle verification. Desktop jobs included static quality gates, 1,730 unit tests, the nine browser suites, Exchange, file-format and Office/DTP checks, automated accessibility, Resources workflows/native window lifecycle, packaged launch, artifact integrity, Electron fuses and checksums. Universal Mac archive signatures and both architectures were verified. Firefox and WebKit Resources checks passed in the web job.

Release preparation corrected the Resources tablist/status accessibility structure and synchronized platform-specific test inputs. The artifact verifier now checks the current navigation guard while the behavioral desktop-wrapper tests continue to reject non-shell navigation.

Native Word, Excel and PowerPoint fixture evidence and the IDML structural checks are documented in the [Office/DTP report](../docs/office-dtp-formatting-2026-11-15.md). The broader coverage and exclusions are in the [file-format review](../docs/file-format-review-2026-11-15.md).

## Website review

Sites version 6 was published from source commit `dc454c0621ac9c0bf77fa0376beac2d529147e22`, preserving its public audience. The live site was tested in Chrome at desktop and 390-pixel mobile widths, with the GitHub live feed deliberately unavailable to verify the bundled fallback.

All nine package choices selected the November 15 release. Both Mac chip choices resolved to universal packages, and the guide-before-download flow worked. Checksum links, English/Arabic manuals, the Mac guide, release data and scripts returned successful responses. No JavaScript page errors, serious/critical automated accessibility violations or mobile horizontal overflow were found. Desktop and mobile screenshots were inspected.

## Qualification limits

This remains a development preview. Windows is unsigned; macOS is ad-hoc signed but not Developer ID-signed or notarized. Native InDesign rendering remains unverified. Longer translations can wrap or overset, and older ambiguous rich-text projects may require reimport. The Resources two-second cold-load target remains unmet on the reference Windows machine. Automated checks do not replace every manual accessibility, native Safari or production clean-machine qualification check.

The versioned November 6 binary files and `release.json` retained in this directory are historical mirrors. Use `latest-release.json` and the linked GitHub release for current downloads.

---

## Historical November 6 verification

# LoopCAT 0.0.4-dev.20261106.1 download verification

The [desktop release workflow](https://github.com/gokhandogru/LoopCAT/actions/runs/42229298416) built the unsigned development preview from commit `fdcd3d2900e76f010bfa15917a1a4f19c7d7ec0c`. The Windows, macOS, Linux, web, and combined bundle jobs passed. The web job passed on its second attempt after Chrome timed out during startup on the first runner.

Windows also ran the confirmed-segment TM regression using the XLIFF example from issue #10. Updating the active document added five translations. Running the update again found all five in the TM. The project-wide update included the second document.

The [repository manifest](release.json) records the source fingerprint, sizes, and SHA-256 hashes for the web, Windows installer, and Windows portable ZIPs. Each mirror is a byte-for-byte copy of its release asset. Each platform download was checked against its build checksum. The Linux ZIP was extracted and both files were checked against the original AppImage and DEB.

The [GitHub prerelease](https://github.com/gokhandogru/LoopCAT/releases/tag/preview-0.0.4-dev.20261106.1) includes all ten packages and their SHA-256 checksum list. See the [release notes](../docs/releases/0.0.4-dev.20261106.1.md) for installation details and preview status.
