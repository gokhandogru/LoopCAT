# LoopCAT spelling catalogue

LoopCAT uses a small signed catalogue and individually signed, portable Hunspell files. The application can verify a pack without downloading a catalogue. It never needs a translation, a word list or a project identifier for a download.

## Local evaluation set

The development snapshot is revision 2. Its 127 packs cover 184 distinct declared locale tags and 88 primary language subtags. The local pack files total 88,196,575 bytes. They are separate from the renderer, desktop and web ZIP builds.

Open `artifacts/spelling/dictionaries.html` in a browser to find a language and save a named pack. In LoopCAT, choose **Spelling → Language packs → Install from file**. The language page and binary artifacts are local release outputs excluded from Git. The app’s [public verification key and signed inventory](../src/features/spelling/catalog-seed.js) are tracked. A fresh checkout needs either the matching files from this local release or a newly signed development set and its matching public seed.

The snapshot expires on 11 March 2027 at 09:57 UTC for new downloads. Refresh or import a newer signed catalogue by then. Already verified packs and local file imports work indefinitely unless a known withdrawal applies. A device that has been offline cannot learn about a new withdrawal until it receives an updated catalogue or application.

**This snapshot is for development.** Both disposable signing key files were removed after their public identities were checked against this release. The embedded public key still verifies every pack. Bootstrap a separately controlled production trust root, re-sign the qualified files and bundle the corresponding public snapshot before distribution. Keep private keys outside the checkout, binaries, downloads, CI output and published release folders. No online publisher or production keys are configured by these scripts.

## Inventory and eligibility

The [inventory script](../scripts/spelling-inventory.mjs) pins [LibreOffice dictionaries](https://github.com/LibreOffice/dictionaries/tree/79195b017e6d70151337856c59e7d13d311d6630) and [wooorm dictionaries](https://github.com/wooorm/dictionaries/tree/8cfea406b505e4d7df52d5a19bce525df98c54ab). The [Debian lock](../scripts/spelling-debian-lock.json) records exact archive locations, versions and SHA-256 digests. The [notice mapping](../scripts/spelling-rights.mjs) records the source files used to assemble each pack’s licence and attribution text. The release reviewer should confirm the elected terms, modifications, corresponding source availability and any additional obligations before publishing.

The first scan covered 267 candidate records. The review retained 127 distinct choices and recorded 140 other dispositions in `excluded.json` alongside the review.

- 135 sources cover a locale or variant already selected from another collection. We retain distinct regional alternatives, German standard and extended dictionaries, and the French spelling reforms.
- The LibreOffice Hungarian files mix legacy flag bytes and UTF-8. The wooorm version passed the engine test.
- The private-use Klingon script falls outside the editor’s word tokenizer. Latin-script Klingon passed.
- The pinned Odia, Punjabi and Sanskrit sources lack a dictionary-specific redistribution notice in this inventory. They remain pending evidence.

The build converts supported ISO encodings to UTF-8 and fixes an inaccurate Indonesian encoding declaration. The notices identify these changes. Every candidate must supply a Hunspell affix file, dictionary, notices, provenance, locale mapping and a stable version. Add future submissions to the same review with the source pinned, checksummed and attributed. Revisit omissions whenever sources change. A prepared candidate is eligible only after notice review and the engine check.

## Prepare and qualify

Use the repository’s Node toolchain with the pinned Hunspell dependency installed. Inventory retrieval uses Git and curl. Linux needs `bsdtar` for Debian data extraction. macOS and Windows use the system libarchive tar. No Debian package is installed or executed.

```sh
node scripts/spelling-inventory.mjs .cache/spelling-review --fetch
node scripts/spelling-check.mjs .cache/spelling-review/review.json
node --test tests/unit/spelling-distribution.test.cjs
```

On an already populated, trusted checkout, omit `--fetch` to reuse the source cache. The normal fetch path checks the two Git revisions and worktrees and the SHA-256 of every selected Debian archive. Inspect `review.json`, `excluded.json`, the generated notice files and `review.json.checks.json`. Keep them with the release evidence. Re-run the checks after any change.

Each isolated engine process validates the file hashes and UTF-8 data, opens the dictionary with the same WASM module as the app and checks a positive and negative word. Korean and Ukrainian use a negative form in their own scripts. US and UK English, Arabic, Catalan, Spanish and Turkish also check known misspellings and expected corrections. These tests establish technical compatibility. Full linguistic review across every language remains separate.

## Sign and verify

Use two distinct Ed25519 PEM private keys. The catalogue key signs the index and delegates pack signing to the second key. The offline verification chain is the root public key, signer certificate, signed manifest, compressed data digest, then the three component lengths and SHA-256 hashes. The gzip payload contains exactly the affix data, word list and notices. No executable files, URLs for additional components or archive paths are interpreted.

For an initial release, choose an unused output directory and public seed path. Set the environment variables below to the paths of protected private keys.

```sh
node scripts/spelling-publish.mjs stage .cache/spelling-review/review.json "$CATALOGUE_KEY" "$PACK_KEY" .cache/spelling-stage .cache/spelling-public-seed.js
node scripts/spelling-publish.mjs verify .cache/spelling-stage "$TRUSTED_PUBLIC_KEY"
node scripts/spelling-page.mjs .cache/spelling-stage "$TRUSTED_PUBLIC_KEY"
node scripts/spelling-evidence.mjs .cache/spelling-review/review.json .cache/spelling-stage "$TRUSTED_PUBLIC_KEY"
```

The verify and page commands expect the independently checked base64 root public key. Compare it with the key in the generated seed. For a new trust root, replace `src/features/spelling/catalog-seed.js` with that public seed, rebuild the application and exercise offline installation before release. The page command is optional. It verifies all files again and writes a script-free HTML download list.

The evidence command compares each signed pack with its qualified inputs, then writes `qualification.json` in the staging directory. Retain this operator record alongside the source review. It includes the catalogue digest, exact source pins, engine checks, input hashes, test samples and exclusions. Clients rely only on signed data. The local evaluation record is in `artifacts/spelling/qualification.json`.

For subsequent updates under the same root, increase the catalogue sequence and set current issue and expiry times in the reviewed JSON. The generated sequence and version values are initial defaults. Supply the previous verified catalogue’s `checkpoint` as `review.prior` to enforce history at staging time. Increment a dictionary’s three-part version whenever its signed bytes change, including signer or notice changes. Preserve identical bytes for unchanged versions. Re-run qualification, stage in a fresh directory, verify and retain the evidence. No renderer rebuild is needed for routine releases under the existing root.

To withdraw a pack, remove its release entry and add its full file digest to `revoked`. To withdraw a signer, remove affected releases and add its public-key SHA-256 to `revokedKeys`. Carry all withdrawals into subsequent releases. Sign affected replacements with a new key and new versions. Root replacement requires an application trust update.

## Host and recover

Serve the bytes under the configured spelling directory. Publish `packs/<sha256>.spellpack` first and replace `index.json` last. Hosted builds can use the sibling `spelling/` directory on the same origin. A dedicated HTTPS host should allow unauthenticated GET requests from the supported app origins and avoid redirects. Serve pack files as binary attachments without applying a second compression layer. Use immutable caching for digest paths and revalidation for the catalogue.

Keep the previous valid files available until replacement checks complete. A failed stage leaves no signed index for that directory. A failed client update leaves the earlier working pack in place. Restore a withdrawn or broken catalogue through a **higher sequence** correcting the affected release. Replaying a lower or conflicting sequence fails verification. A correction cannot undo a withdrawal already known to a device.

The app caps the index at 2 MiB, the signed file at 48 MiB, the manifest at 32 KiB, total unpacked data at 128 MiB and notices at 4 MiB. It enforces those bounds while reading. Verify that every supported browser can import the signed pack offline, and test fresh download, cancellation, update failure, offline restart, storage denial, tampered files and a known withdrawal before making a new catalogue public.
