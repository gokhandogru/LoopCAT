# Use only the freshly generated review in verify-productivity-review.cjs.
param([Parameter(Mandatory=$true)][string]$Directory)
$ErrorActionPreference="Stop"
$fixture=(Resolve-Path -LiteralPath (Join-Path $Directory "fixture.docx")).Path
$word=New-Object -ComObject Word.Application
try {
  $word.Visible=$false
  $word.AutomationSecurity=3
  $word.DisplayAlerts=0
  $doc=$word.Documents.Open($fixture,$false,$false,$false)
  try {
    if (!$doc.TrackRevisions -or $doc.ContentControls.Count -ne 6 -or $doc.Comments.Count -ne 1) {
      throw "Expected six controls, one open comment and active change tracking."
    }
    $target=$doc.ContentControls.Item(2)
    if (!$doc.ContentControls.Item(1).LockContents -or $target.LockContents) {throw "Incorrect editing permissions."}
    $range=$target.Range.Duplicate
    $range.End=$range.Start+5
    if ($range.Text -cne "First") {throw "Unexpected sample text."}
    $range.Text="Revised"
    $range=$target.Range.Duplicate
    $range.End=$range.Start+3
    $null=$doc.Comments.Add($range,"Word comment")
    $doc.SaveAs2((Join-Path $Directory "returned.docx"),12)
  } finally { $doc.Close(0) }
} finally { $word.Quit(0) }
