# Preserve files and recover translations in LoopCAT

See the [translator productivity guide](translator-productivity.md) for multi-file client delivery, reference sharing and Word review recovery.

## Choose what you want to send

| Goal | Action | What travels |
| --- | --- | --- |
| Deliver a translated file | Select the document and its original format. For Word use Target DOCX. | The original file with the mapped edits. An unedited, newly imported file can be returned byte for byte. |
| Update a client's glossary or translation memory | Open Resources and choose **Export updated copy**. Select the original and the occurrences to change. | A copy of the complete original. Other languages, extra columns and hidden sheets stay in it. New library entries stay in the library. |
| Send only selected library data | Use the library's regular export with the required selection or filter. | Entries represented in the chosen exchange format. |
| Move a whole project | Export a project package and open it in an up-to-date LoopCAT installation. | Documents, linked resources and every available original for those resources. |
| Give work to a translator | Review the assignment's included resources and file list before sending. | Assigned files, the supplied read-only resources and their full originals. A return goes back to the original dispatch. |
| Preserve the entire workspace | Create a full backup and verify it before changing installations. | All projects, resources, originals and the workspace history included by the backup policy. |

**Review full contents before sharing.** Importing one worksheet or one language pair limits what appears in the library. A project or assignment can still disclose other languages, notes, formulas and hidden sheets in the original. Remove an unsuitable resource from the handoff or prepare a separate approved resource first.

## When delivery stops

```mermaid
flowchart TD
    Start[Select the affected document] --> Check{Can LoopCAT verify delivery?}
    Check -->|Yes| Save[Save a new copy]
    Save --> Open[Reopen it in the recipient application]
    Check -->|No| Keep[Keep the original and last good export]
    Keep --> Recover[Download recovery JSON]
    Recover --> Fix[Restore a matching source or repair the marked row]
    Fix --> Check
```

1. Leave the editor open. Check the validation report for the affected file, tags, encoding or location. Canceling a save leaves the file unwritten.
2. If the original-format export is blocked, accept the recovery download. Save the JSON in a private folder. The **.recovery.json** file contains the selected rows, IDs, languages, source, target and status. An empty target stays empty. The file indicates whether pending changes may be present. It omits original formatting and other project data.
3. For an older resource without an attached file, use **Locate original file** and choose the matching original. If several occurrences map to the same entry, select the ones you intend to change. If the mapping cannot be established, use **Download recovery file** or export the available entries as TMX or TBX.
4. Restore a verified backup into a separate profile or import a project as a copy. Compare each affected ID and source before moving translations from the recovery JSON. The JSON is a readable rescue copy for manual reconciliation. Keep it until the original-format document has reopened successfully.
5. Where a browser reports a download request, check the file in Downloads. Desktop verification checks the bytes written. Neither check detects page overflow, font substitution or vendor-specific import behavior.

## Updating and rolling back

Keep an untouched pre-upgrade backup. Project packages now use schema 11 and backups use schema 12. An older installation can reject a new file. Use a reader that understands that version, and update both clients before sending a new assignment with resource originals.

For a rollback, pause affected exports, retain the current workspace and save the latest translations. Test restoring the pre-upgrade backup separately. Reconcile later changes with the retained workspace or recovery file before replacing anything. A copied project is independent. Use a full replacement restore with the matching assignment history for continuing a live dispatch.

A compatibility JSON export over 50 MiB switches to the complete ZIP when the archive writer is available. If there is no complete delivery route, keep the workspace and make a recovery copy. Do not remove unselected sheets or detach resources merely to reduce the package size.
