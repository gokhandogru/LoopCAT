# Generated fixtures only. Run node scripts/verify-generated-deliveries.cjs first.
$ErrorActionPreference="Stop"
$path=(Resolve-Path (Join-Path $PSScriptRoot '../test-artifacts/file-formats/generated/review.docx')).Path
$word=New-Object -ComObject Word.Application
try {
 $word.Visible=$false
 $word.AutomationSecurity=3
 $word.DisplayAlerts=0
 $doc=$word.Documents.Open($path,$false,$true,$false)
 try {
  $table=$doc.Tables.Item(1)
  if($table.Rows.Count -ne 5 -or $table.Columns.Count -ne 4){throw "Incorrect shape"}
  $expected=@("Çiçek & ay","مرحبا","","  İğde  ")
  for($i=0;$i -lt 4;$i++) {
    $text=$table.Cell(($i+2),2).Range.Text.TrimEnd([char]7,[char]13)
    if($text -cne $expected[$i]) {throw "Column mismatch $i [$text]"}
  }
  if($table.Cell(2,4).Range.Text -notmatch 'Review A' -or $table.Cell(3,4).Range.Text -notmatch 'Review B' -or $table.Cell(3,4).Range.Text -notmatch 'Check B') {throw "Review comment or QA mismatch"}
  "PASS native Word $($word.Version) generated bilingual review reopens with 4 columns, 5 rows, notes, QA, Arabic, blanks and exact spaces"
 } finally { $doc.Close(0) }
} finally {$word.Quit(0)}
