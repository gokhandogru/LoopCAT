# LoopCAT 0.0.4-dev.20261130.2 Downloads

The [November 30 tutorials and feedback preview](https://github.com/gokhandogru/LoopCAT/releases/tag/preview-0.0.4-dev.20261130.2) adds optional invitations to free live tutorials in English and a short feedback form. Registration is optional, tutorial invitations will be sent manually, and the in-app invitation can be postponed or dismissed permanently on that device. Open **Workspace → Tutorials and feedback** whenever you want to return to the form.

Download Windows installer/portable, universal macOS DMG/ZIP for Apple Silicon and Intel, Linux x64 AppImage/DEB or their combined ZIP, and the web ZIP from that release. Its `SHA256SUMS.txt` covers all ten application packages and the Mac installation guide. The [current release manifest](latest-release.json) lists all twelve assets, including the checksum file, with byte sizes, SHA-256 hashes and direct URLs.

[Release notes](../docs/releases/0.0.4-dev.20261130.2.md) · [Verification report](verification.md) · [Downloads website](https://loopcat-downloads.gokhan-dogru.chatgpt.site)

The three ZIPs below are matching Windows/web mirrors, refreshed from the same CI source revision.

This is an **unsigned development preview**, not a signed or production-qualified release.

Build: `0.0.4-dev.20261130.2+source.3d142ec542d2`

Base commit: `661f433b23d92d4372de24fc0136d048b852a4ab`

Source snapshot SHA-256: `3d142ec542d25cdb9c4eacf885f842d0b643f9c3e52d24d21f302a6bfbdf5917`

All three ZIPs were built from the same fingerprinted source snapshot rooted at the base commit. Each ZIP contains `build-info.json`; the desktop application also embeds it inside `resources/app.asar`. The [release manifest](./release.json) records the complete source fingerprint and ZIP hashes. A later download-only commit may publish these artifacts without changing their source snapshot.

| Download | File |
| --- | --- |
| Web application | [`LoopCAT.Web.0.0.4-dev.20261130.2.zip`](./LoopCAT.Web.0.0.4-dev.20261130.2.zip) |
| Windows installer | [`LoopCAT.Windows.Setup.0.0.4-dev.20261130.2.zip`](./LoopCAT.Windows.Setup.0.0.4-dev.20261130.2.zip) |
| Windows portable application | [`LoopCAT.0.0.4-dev.20261130.2.Portable.zip`](./LoopCAT.0.0.4-dev.20261130.2.Portable.zip) |
| SHA-256 checksums | [`LoopCAT.0.0.4-dev.20261130.2.SHA256SUMS.txt`](./LoopCAT.0.0.4-dev.20261130.2.SHA256SUMS.txt) |

The Windows installer and portable application are unsigned. Windows may show an unknown-publisher or SmartScreen warning. Verify these ZIP files against the checksum list in this directory and proceed only if you trust the [LoopCAT repository](https://github.com/gokhandogru/LoopCAT).

For macOS and Linux packages, use the [matching all-platform release](https://github.com/gokhandogru/LoopCAT/releases/tag/preview-0.0.4-dev.20261130.2).

**macOS: read before opening.** Save [LoopCAT-macOS-INSTALL.txt](./LoopCAT-macOS-INSTALL.txt) beside your download, or read the [full installation guide](../docs/macos-installation.md). Check the Mac package's architecture: older previews are ARM64-only, while explicitly labelled universal packages support Apple Silicon and Intel. Development previews are not Developer ID-signed or notarized. The guide covers checksum verification, **Privacy & Security → Open Anyway**, and troubleshooting older bundles with an invalid signature.

The older `draft-0.0.3` tag points to July commit `6f9754d`. Its historical assets are not this preview; do not mix ZIPs or checksum lists. Prior untagged 0.0.3 mirror files have been superseded here without changing that historical tag.

For installation and checksum instructions, see the [main README](../README.md). The authoritative release notes are [LoopCAT 0.0.4-dev.20261130.2](../docs/releases/0.0.4-dev.20261130.2.md). After preparing downloads, run `pnpm run verify:repository-downloads` to detect changed sources, mixed builds, modified ZIPs, incorrect checksums, or leftover older downloads.
