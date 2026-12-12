# Offline spelling preview

LoopCAT now uses local Hunspell dictionaries for live target editing and project-wide QA. Download a dictionary from a configured catalogue or import a signed file. The same file can be reused offline in the web ZIP and desktop builds. See [installation and recovery](../spelling.md).

- Open **Spelling** to choose a project variant or manage your personal and project word lists.
- Right-click an underlined word or press **Shift+F10** for suggestions, **Ignore once** and both dictionaries.
- **Check project spelling** includes translated targets hidden by document filters. Warnings are advisory. Project reports show the total and label shortened lists.
- Every new assignment carries the selected variant and all project words. When you accept returned files, new project words merge and are covered by return undo. Personal words stay on your device.

## Compatibility

Use a spelling-aware build on both sides of a new assignment. Older assignments remain readable. The [shared package adapter notes](../../src/vendor/package-exchange-PROVENANCE.md) describe the upstream patch. Previously installed browser or operating system dictionaries and their personal words are separate from LoopCAT’s spelling lists.

The preview catalogue is signed for local testing. The [catalogue guide](../spelling-catalogue.md) records coverage, exclusions and the production signing procedure.
